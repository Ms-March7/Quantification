"""User-initiated, resumable sync of the exchange ETF history."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from itertools import islice
import datetime as dt
import sqlite3
import struct
import threading
import time
from urllib.error import HTTPError

from . import breadth_source, etf_archive as archive, etf_history, fund_actions, quotes, storage

FIRST = "2016-12-30"
SPANS = ("1","3","5","all")
LOCK = threading.RLock()
STOP = threading.Event()
_next_daily = 0.0
STATE = dict(running=False,stage="",done=0,total=0,error="",received=0)
ACTIVE_ERRORS = archive.ERRORS+(sqlite3.Error,struct.error,EOFError)


class Paused(Exception):
    pass


def check():
    if STOP.is_set():
        raise Paused()


def progress(**kw):
    with LOCK:
        STATE.update(kw)


def status():
    with LOCK:
        state = STATE.copy()
    doc = dict(ready=False,days=[],bytes=0)
    if archive.location().is_file():
        try:
            with archive.connect() as db:
                info = archive.get(db,"status") or {}
                if info and info.get("version")!=archive.VERSION:
                    if not state["running"]:
                        state["error"] = "请更新 ETF 历史，已下载的份额将复用"
                    info = {}
                doc.update({k:v for k,v in info.items() if k!="quality"})
                if info:
                    doc["coverage"] = info["quality"][info["end"]]
                    doc["disclosed"] = {m:(db.execute(
                        "SELECT max(k) FROM etf WHERE k BETWEEN ? AND ?",(m+":0",m+":9")
                    ).fetchone()[0] or "")[3:] for m in ("sh","sz")}
                doc["bytes"] = archive.location().stat().st_size
        except ACTIVE_ERRORS:
            if not state["running"]:
                state["error"] = "本地 ETF 历史暂不可读，请检查存储"
    return dict(**doc,job=state,availableFrom=FIRST,limit=archive.CAP)


def window(days, span, previous):
    if span not in SPANS or not days:
        raise ValueError("请选择历史范围")
    if span=="all":
        earliest = FIRST
    else:
        end = dt.date.fromisoformat(days[-1])
        try:
            floor = end.replace(year=end.year-int(span))
        except ValueError:
            floor = dt.date(end.year-int(span),2,28)
        earliest = max(FIRST,floor.isoformat())
    first = min(earliest,previous or earliest)
    use = [d for d in days if d>=FIRST]
    left = next((i for i,d in enumerate(use) if d>=first),0)
    # Include one prior observation for the first net estimate. Reuse the
    # saved baseline exactly on subsequent refreshes.
    if not previous or first<previous:
        left = max(0,left-1)
    if len(use)-left<2:
        raise ValueError("交易日历不足两个交易日")
    return use[left:]


def batches(pool, fetch, keys):
    # Bound the outstanding queue. A pause or repeated failures must not leave
    # thousands of pending downloads to drain before the job can return.
    pending = iter(keys)
    while group := list(islice(pending,12)):
        yield from pool.map(fetch,group)


def receive(feed, db, keys, stage, fetch, save, *, workers=3, optional=False):
    if not keys:
        return []
    failed = []
    unavailable = threading.Event()
    def one(key):
        if STOP.is_set() or unavailable.is_set():
            return key,None
        try:
            return key,fetch(key)
        except archive.ERRORS as exc:
            if isinstance(exc,HTTPError) and exc.code in (401,403,429,501):
                unavailable.set()
            return key,None

    progress(stage=stage,done=0,total=len(keys))
    try:
        with ThreadPoolExecutor(max_workers=workers) as pool:
            for i,(key,result) in enumerate(batches(pool,one,keys),1):
                check()
                if result:
                    save(key,result)
                else:
                    failed.append(key)
                if i%10==0 or i==len(keys):
                    db.commit()
                    storage.check_space()
                progress(done=i,received=sum(feed.received.values()))
                if unavailable.is_set() or i>=12 and len(failed)>.4*i:
                    if optional:
                        break
                    raise ValueError(stage+"暂时不稳定，已保存进度，稍后可续传")
    finally:
        db.commit()
    return failed


def shares(feed, db, days, *, allow_pending=False):
    known = {k for k, in db.execute("SELECT k FROM etf WHERE k LIKE 'sh:%' OR k LIKE 'sz:%'")}
    need = [d for d in reversed(days) if "sz:"+d not in known]
    # Bound both the number of sessions and calendar width. Two distant
    # holes in the archive must not trigger a download of everything between.
    batches = []
    # For a single missing date, read the exact daily file once below.
    for day in (need if len(need)>1 else []):
        if (not batches or len(batches[-1])==16 or
                (dt.date.fromisoformat(batches[-1][0])-dt.date.fromisoformat(day)).days>24):
            batches.append([])
        batches[-1].append(day)
    def save_sz(key,workbook):
        high = max(map(len,workbook.values()))
        for day,rows in workbook.items():
            if rows and len(rows)>=high*.90:
                archive.put(db,"sz:"+day,rows)
                known.add("sz:"+day)

    receive(feed,db,batches,"深市份额",lambda batch:archive.sz_reports(feed,batch),save_sz,workers=2)
    needed = [(m,d) for d in reversed(days) for m in ("sh","sz") if m+":"+d not in known]
    def save(key,rows):
        if rows:
            m,d = key
            archive.put(db,m+":"+d,rows)
            known.add(m+":"+d)

    def fetch(key):
        return archive.read_report(feed,*key)
    gaps = receive(feed,db,needed,"沪深份额",fetch,save,workers=4)
    # Empty latest files are normal before the exchange publishes. A hole
    # inside history needs a retry and remains visible if it still fails.
    retry = [k for k in gaps if k[1]!=days[-1]]
    receive(feed,db,retry,"复核缺报",fetch,save,workers=2)
    available = [i for i,d in enumerate(days) if "sh:"+d in known and "sz:"+d in known]
    if len(available)<2:
        if allow_pending and available==[0]:
            return days[:1]
        raise ValueError("两市份额尚未配齐，已保留下载进度")
    return days[available[0]:available[-1]+1]


def splits(feed, db, days):
    years = sorted({int(d[:4]) for d in days})
    required = [y for y in years if y==years[-1] or archive.get(db,"split:"+str(y)) is None]
    progress(stage="核对折算",done=0,total=len(required))
    for i,year in enumerate(required,1):
        check()
        entries = archive.read_splits(feed,year)
        archive.put(db,"split:"+str(year),entries)
        db.commit()
        progress(done=i,received=sum(feed.received.values()))


def backfill(feed, db, days):
    """Some daily files contain prices but zero volume across an entire venue."""
    holes = {}
    calendar = {int(d.replace("-","")):d for d in days}
    for code in archive.universe():
        for key,close,amt,_ in archive.BAR.iter_unpack(archive.get(db,"px:"+code,True) or b""):
            if not amt and key in calendar:
                holes.setdefault(calendar[key],[]).append(code)
    tasks = [(day,tuple(codes[i:i+40])) for day,codes in sorted(holes.items()) for i in range(0,len(codes),40)]
    def fetch(key):
        date,keys = key
        return archive.dated_quotes(feed,keys,date,date)
    def save(key,lookup):
        for code,entries in lookup.items():
            raw = archive.get(db,"px:"+code,True)
            filled = archive.enrich(raw,entries)
            if filled!=raw:
                archive.put(db,"px:"+code,filled)
    receive(feed,db,tasks,"交叉核对成交额",fetch,save,workers=2,optional=True)


def review_gaps(feed, db, pending):
    """Check a month at a time, then only unresolved days against a second feed."""
    def save_dates(code,days,reference):
        raw = archive.get(db,"px:"+code,True) or b""
        for day in archive.bracketed_gaps(raw,reference,days):
            key = "gap:"+day
            archive.put(db,key,sorted({code}.union(archive.get(db,key) or [])))

    months = {}
    for day,codes in sorted(pending().items()):
        for code in sorted(codes):
            months.setdefault(day[:7],{}).setdefault(code,[]).append(day)
    tasks = []
    for entries in months.values():
        codes = list(entries)
        # A month of rows for delisted products may not be available.
        # Use small batches so one such product cannot hide the entire month.
        for i in range(0,len(codes),6):
            group = {c:entries[c] for c in codes[i:i+6]}
            days = [d for dates in group.values() for d in dates]
            lo,hi = map(dt.date.fromisoformat,(min(days),max(days)))
            pad = dt.timedelta(days=(45-(hi-lo).days)//2)
            tasks.append((group,(lo-pad).isoformat(),(hi+pad).isoformat()))

    def batch(task):
        group,start,end = task
        return archive.dated_quotes(feed,list(group),start,end,closes=True)
    def save_batch(task,quotes):
        for code,reference in quotes.items():
            save_dates(code,task[0][code],reference)

    receive(feed,db,tasks,"交叉核对缺价日",batch,save_batch,workers=1,optional=True)
    batches = {}
    for day,codes in sorted(pending().items()):
        for code in sorted(codes):
            groups = batches.setdefault(code,[])
            date = dt.date.fromisoformat(day)
            if not groups or (date-groups[-1][0]).days>730:
                groups.append([])
            groups[-1].append(date)
    tasks = [(code,days) for code,groups in batches.items() for days in groups]
    pad = dt.timedelta(days=30)

    def fetch(task):
        code,dates = task
        return archive.reference_closes(feed,code,dates[0]-pad,dates[-1]+pad)

    def save(task,reference):
        code,dates = task
        save_dates(code,[d.isoformat() for d in dates],reference)

    receive(feed,db,tasks,"核对历史无成交日",fetch,save,workers=2,optional=True)
    progress(stage="汇总全 A 和宽基",done=0,total=0)


def recent_bars(feed, db, candidates, first, end):
    """Catch up a few sessions in batches instead of downloading full histories."""
    tasks = [tuple(candidates[i:i+40]) for i in range(0,len(candidates),40)]
    def fetch(codes):
        return archive.dated_quotes(feed,codes,first,end)
    def save(codes,lookup):
        for code,entries in lookup.items():
            key = "px:"+code
            raw = archive.get(db,key,True) or b""
            filled = archive.enrich(raw,entries,append=True)
            if filled!=raw:
                archive.put(db,key,filled)
    receive(feed,db,tasks,"补充近期行情",fetch,save,workers=2)


def prices(feed, db, days, latest):
    funds = archive.universe()
    end,prior = [int(day.replace("-","")) for day in (days[-1],days[-2])]
    expected = archive.combine(db,days[-1])
    todo,short,recent = [],[],{}
    first = max(days[0],(dt.date.fromisoformat(days[-1])-dt.timedelta(days=45)).isoformat())
    floor = int(first.replace("-",""))
    after = {int(day.replace("-","")):nxt for day,nxt in zip(days,days[1:]) if day>=first}
    for code in sorted(funds):
        raw = archive.get(db,"px:"+code,True)
        last = archive.BAR.unpack_from(raw,-archive.BAR.size)[0] if raw else 0
        if not raw or (code in expected and last<floor):
            todo.append(code)
        elif last<end and code in expected:
            if last==prior and days[-1]==latest:
                short.append(code)
            else:
                recent.setdefault(after.get(last,first),[]).append(code)
    for begin,codes in recent.items():
        recent_bars(feed,db,codes,begin,days[-1])

    def save(code,raw):
        archive.put(db,"px:"+code,raw)
    def fetch(code):
        return archive.read_bars(feed,code)
    failed = receive(feed,db,todo,"ETF 日线",fetch,save)
    receive(feed,db,failed,"补充日线",fetch,save,workers=2)
    if days[-1]!=latest:
        return
    # The daily file can lag the exchange share bulletin by one evening.
    for code in todo+[k for batch in recent.values() for k in batch]:
        raw = archive.get(db,"px:"+code,True)
        if (not raw or archive.BAR.unpack_from(raw,-archive.BAR.size)[0]==prior) and code in expected:
            short.append(code)
    if not short:
        return
    progress(stage="核验收盘",done=0,total=len(short))
    missing = set(short)
    for i,records in enumerate(archive.close_batches(feed,short,latest),1):
        check()
        with db:
            for code,bar in records.items():
                prev = archive.get(db,"px:"+code,True)
                if not prev or archive.BAR.unpack_from(prev,-archive.BAR.size)[0]==prior:
                    save(code,(prev or b"")+bar)
                    missing.discard(code)
        progress(done=min(len(short),i*64),received=sum(feed.received.values()))
    if missing:
        recent_bars(feed,db,sorted(missing),latest,latest)


def daily_window(old, days):
    """Visible-page refresh. Never bootstrap a library or expand the user's history."""
    if not old.get("ready") or old.get("version")!=archive.VERSION:
        return []
    baseline = old["baseline"]
    selected = [d for d in days if d>=baseline]
    if not selected or selected[0]!=baseline or old["end"] not in selected:
        return []
    prior = selected.index(old["end"])
    if selected[1:prior+1]!=old["days"] or len(selected)-prior-1>5:
        return []
    return selected


def synchronize(span):
    feed = breadth_source.Feed()
    try:
        days = archive.calendar(quotes.now())
        check()
        automatic = span=="daily"
        if automatic and not archive.location().is_file():
            return
        with archive.connect(True) as db:
            old = archive.get(db,"status") or {}
            if automatic:
                selected = daily_window(old,days)
                if not selected:
                    progress(stage="请手动更新")
                    return
                if selected[-1]==old["end"]:
                    progress(stage="已核对")
                    return
                tail = selected[len(old["days"]):]
                # The saved close is a baseline, not another day to download.
                # One missing exchange is normal during evening publication.
                shares(feed,db,tail,allow_pending=True)
                check()
                for day in tail[1:]:
                    if not archive.combine(db,day):
                        selected = selected[:selected.index(day)]
                        break
                if selected[-1]==old["end"]:
                    if old.get("latest")!=days[-1]:
                        old.update(latest=days[-1])
                        with db:
                            archive.put(db,"status",old)
                    progress(stage="等份额披露")
                    return
            else:
                selected = shares(feed,db,window(days,span,old.get("baseline")))
            check()
            if (old.get("baseline")==selected[0] and old.get("end")==selected[-1] and
                    not old.get("missing") and old.get("directory")==archive.instruments.directory()["date"]
                    and old.get("version")==archive.VERSION
                    and old.get("summaryVersion")==etf_history.SUMMARY_VERSION
                    and archive.get(db,"names")=={k:list(v) for k,v in archive.universe().items()}
                    and old["quality"][old["end"]]["reported"]==old["quality"][old["end"]]["priced"]):
                old["latest"] = days[-1]
                old["updated"] = quotes.now().isoformat(timespec="seconds")
                with db:
                    archive.put(db,"status",old)
                progress(stage="已核对")
                return
            splits(feed,db,selected)
            check()
            prices(feed,db,selected,days[-1])
            backfill(feed,db,tail[1:] if automatic else selected)
            check()
            progress(stage="计算历史",done=0,total=len(selected)-1)
            def report(i,n):
                if i==n:
                    progress(stage="汇总全 A 和宽基",done=0,total=0)
                else:
                    progress(done=i,total=n)
            archive.build(db,selected,days[-1],check,report,actions=fund_actions.calendar,
                          summaries=etf_history.overviews,
                          review=lambda pending:review_gaps(feed,db,pending))
            progress(stage="已更新")
    except Paused:
        progress(stage="已暂停")
    except ACTIVE_ERRORS as exc:
        msg = "获取历史中断，已保存进度，稍后可续传"
        if isinstance(exc,ValueError) and str(exc) and any("\u4e00"<=c<="\u9fff" for c in str(exc)):
            msg = str(exc)[:80]
        elif isinstance(exc,sqlite3.Error):
            msg = "历史库写入失败，请检查可用空间和本地存储"
        progress(stage="待续传",error=msg)
    finally:
        progress(running=False,received=sum(feed.received.values()))


def job():
    with LOCK:
        return {"job":STATE.copy()}


def control(args):
    global _next_daily
    if not isinstance(args,dict) or set(args)-{"action","span"}:
        raise ValueError("请指定 ETF 历史操作")
    with LOCK:
        action = args.get("action")
        if action=="pause":
            STOP.set()
            if STATE["running"]:
                STATE["stage"] = "正在暂停"
        elif action in ("sync","daily"):
            automatic = action=="daily"
            if automatic:
                if "span" in args:
                    raise ValueError("日常更新不能改变历史范围")
                if (STATE["running"] or STOP.is_set() or not archive.location().is_file()
                        or time.monotonic()<_next_daily):
                    return {"job":STATE.copy()}
                span = "daily"
            else:
                span = args.get("span","1")
                if span not in SPANS:
                    raise ValueError("请选择历史范围")
            if not STATE["running"]:
                _next_daily = time.monotonic()+900
                STOP.clear()
                STATE.update(running=True,stage="交易日历",done=0,total=0,span=span,error="",received=0)
                threading.Thread(target=synchronize,args=(span,),daemon=True,name="etf-history").start()
        else:
            raise ValueError("未知 ETF 历史操作")
        return {"job":STATE.copy()}
