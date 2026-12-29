"""Download the original daily observations once. Validation and reduction are independent of HTTP."""
from __future__ import annotations

import datetime as dt
import http.client
import json
import re
import time
import urllib.error
from collections import Counter
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait

from . import breadth_source as src, breadth_store as cache, storage, sina_daily

CN_START = "1990-01-01"
TRANSIENT = ("TimeoutError","ConnectionResetError","URLError","RemoteDisconnected",
             "IncompleteRead","ConnectionAbortedError","JSONDecodeError","SSLEOFError")
NETWORK_ERRORS = (OSError, ValueError, KeyError, TypeError, IndexError, ArithmeticError, http.client.HTTPException)


def sohu(feed, code, end, start=CN_START, *, listed=None):
    if not re.fullmatch(r"(?:[036]\d{5}|920\d{3}|[48]\d{5}|zs_000(?:300|001))",code):
        raise ValueError("日线代码无效")
    key = code if code.startswith("zs_") else "cn_"+code
    a,b = (dt.date.fromisoformat(d).strftime("%Y%m%d") for d in (start,end))
    url = (f"https://q.stock.sohu.com/hisHq?code={key}&start={a}&end={b}"
           "&stat=0&order=A&period=d&rt=json")
    raw = feed.get(url)
    obj = json.loads(raw.decode("gb18030","replace"))
    if obj in ([],{}):
        return []
    if (not isinstance(obj,list) or len(obj)!=1 or not isinstance(obj[0],dict)
            or obj[0].get("code")!=key):
        raise ValueError("日线来源与证券不符")
    item = obj[0]
    if item.get("status")==2 and item.get("msg")==key+" non-existent":
        return []
    if item.get("status")!=0:
        raise ValueError("日线来源返回错误")
    rows = item.get("hq")
    if rows=={}:
        # A broken IPO-month source partition can hide years of later bars.
        # Ask again only for the independently dated, post-IPO interval.
        if listed and start<=listed<end:
            month = dt.date.fromisoformat(listed).replace(day=1)
            after = (month+dt.timedelta(days=32)).replace(day=1).isoformat()
            if after<=end:
                return sohu(feed,code,end,after)
        return []
    if not isinstance(rows,list):
        raise ValueError("日线格式无效")
    previous = ""
    for r in rows:
        if not isinstance(r,list) or len(r)<10 or not (previous<r[0] and start<=r[0]<=end):
            raise ValueError("行情日期错序或超出请求范围")
        previous = r[0]
    return rows


def daily(feed, region, code, asof, listed=None, *, transfer=False):
    if region=="cn":
        return dict(end=asof,rows=sohu(feed,code,asof,listed=listed))
    if region!="hk" or not re.fullmatch(r"\d{5}",code):
        raise ValueError("证券代码无效")
    url = "https://finance.sina.com.cn/stock/hkstock/"+code+"/"
    data = feed.get(url+"klc_kl.js").partition(b"/*")[0].strip()
    prices = sina_daily.series(data,code)
    if not prices:
        return dict(end=asof,rows=[])
    try:
        adjustments = feed.get(url+"qfq.js").partition(b"/*")[0].strip()
    except urllib.error.HTTPError as exc:
        if transfer and exc.code==404 and not (exc.headers and exc.headers.get("Retry-After")):
            return dict(end=asof,series=data.decode("ascii"),needsRates=True)
        raise
    rates = sina_daily.multipliers(adjustments,code)
    return dict(end=asof,series=data.decode("ascii"),rates=rates)


def fetch_one(call, key):
    try:
        return call(key),""
    except urllib.error.HTTPError as exc:
        if exc.code in (401,403,429,501) or exc.headers and exc.headers.get("Retry-After"):
            raise RuntimeError(f"来源限制访问（{exc.code}），已保存进度") from exc
        return None,f"HTTP {exc.code}"
    except InterruptedError:
        raise
    except NETWORK_ERRORS as exc:
        return None,type(exc).__name__


def batch(db, jobs, call, checkpoint, stop, *, workers=2, prepare=None):
    """Each host has its own throttle. Store only verified responses, including explicit empty lists."""
    jobs=list(jobs)
    failures, retry = {}, []
    streak=done=0
    latest=time.monotonic()
    def commit():
        storage.check_space(1024*1024)
        db.commit()
        checkpoint(done,dict(Counter(failures.values())))
    with ThreadPoolExecutor(max_workers=workers,thread_name_prefix="history") as pool:
        try:
            for second in (False,True):
                if second and not retry:
                    break
                streak=0
                pending={}
                queue=iter(retry if second else jobs)
                def submit():
                    if stop():
                        return
                    key=next(queue,None)
                    if key is not None:
                        pending[pool.submit(fetch_one,call,key)]=key
                for _ in range(workers):
                    submit()
                while pending:
                    completed,_=wait(pending,return_when=FIRST_COMPLETED)
                    for future in completed:
                        key=pending.pop(future)
                        row,error=future.result()
                        done+=int(not second)
                        if error:
                            failures[key]=error
                            temporary=error.startswith("HTTP 5") or error in TRANSIENT
                            if temporary and not second:
                                retry.append(key)
                            streak=streak+1 if temporary else 0
                            # A retry queue contains failures by construction.
                            # A run of invalid archives is not a host outage.
                            if streak>=5 and not second:
                                raise RuntimeError("行情源连续未响应，进度已保留")
                        else:
                            streak=0
                            failures.pop(key,None)
                            cache.save(db,key,prepare(key,row) if prepare else row)
                        if done%12==0 or time.monotonic()-latest>=5:
                            commit()
                            latest=time.monotonic()
                        submit()
        finally:
            commit()
    if stop():
        raise InterruptedError
    return failures


# Former counters with a missing rate file and an independently checked HK
# tape. Identity and the exact changeover date must also match the register.
# These are issue IDs, not tickers. See data/sources/README.md.
CHECKED_ISSUES = frozenset({
    2566, 2588, 3649, 4627, 9474, 9615, 10809, 10837, 10896, 11281,
    11402, 11425, 11691, 12308, 14124, 14130, 14566, 15873, 15947, 15971,
    16095, 16116, 16174, 16178, 18273, 19053, 19534, 19662, 19664, 20578,
    21381, 21444, 22089, 22091, 22274, 22283, 24299,
})


def prior_rates(roster):
    """Allow old prices to use rates of the *same security* on its new board."""
    from .breadth_hk_history import transfers
    return {k:pair for k,pair in transfers(roster).items()
            if roster["issues"][k] in CHECKED_ISSUES}


def migrated_rates(code,roster,pair,source):
    end,new = pair
    first = roster["listed"][code]
    rates = [(d,v) for d,v in (source or {}).get("rates",()) if d<end]
    if not rates or rates[0][0]>first:
        return []
    if code=="08261" and roster["issues"][code]==9615:
        # HKEX 2015/16 interim reports. First regular-counter prints after
        # the two subdivisions (2:1, 4:1). No second adjustment if revised.
        if first!="2012-07-06" or (end,new)!=("2018-02-05","01659"):
            return []
        if len(rates)==1:
            rates = [("1900-01-01",.125),("2015-06-09",.25),("2016-05-31",1.)]
        elif (len(rates)!=3 or not "2015-05-22"<rates[1][0]<="2015-06-09"
              or not "2016-05-16"<rates[2][0]<="2016-05-31"
              or any(abs(rates[i][1]/rates[i-1][1]-n)>.0001 for i,n in enumerate((2,4),1))):
            return []
    if code=="08068" and roster["issues"][code]==2588:
        # The pre-gap price unit is unconfirmed. Keep only the later segment.
        cut = "2007-01-08"
        if (end,new)!=("2016-08-01","00436") or rates[0][0]>cut:
            return []
        base = [v for d,v in rates if d<=cut][-1]
        rates = [(cut,base)]+[(d,v) for d,v in rates if d>cut]
    return rates


def complete_migrations(db,roster,links,failures,through):
    """Resolve only rate-file 404s. Never copy prices or create synthetic days."""
    # Include deferred rows from interrupted runs even if the new roster
    # no longer permits that transfer. Resolve the latest ticker first.
    pending = {k[1:] for k,blob in db.execute("SELECT key,body FROM items WHERE key GLOB 'q[0-9]*'")
               if cache.unpack(blob).get("needsRates")}
    with db:
        for code in sorted(pending,key=lambda k:links.get(k,("","")),reverse=True):
            key = "q"+code
            quote = cache.read(db,key)
            pair = links.get(code)
            source = cache.read(db,"q"+pair[1]) if pair else None
            rates = migrated_rates(code,roster,pair,source) if source and source.get("end")==through else []
            if not rates or quote.get("end")!=through:
                failures[key] = "未核实转板前复权因子"
                db.execute("DELETE FROM items WHERE key=?",(key,))
                continue
            quote.pop("needsRates")
            cache.save(db,key,dict(quote,rates=rates,rateSource=pair[1]))


def quotes(db, feed, region, through, members, report, stop):
    known={k[1:] for (k,) in db.execute("SELECT key FROM items WHERE key GLOB 'q[0-9]*'")}
    tasks=["q"+k for k in sorted(set(members)-known,key=lambda code:code[::-1])]
    total=len(members)
    def checkpoint(done, errors):
        report(total-len(tasks)+done,total,errors)
    roster = cache.read(db,"history") or {}
    listed = roster.get("listed",{})
    links = prior_rates(roster) if region=="hk" else {}
    def fetch(key):
        code = key[1:]
        if code in links:
            return daily(feed,region,code,through,listed.get(code),transfer=True)
        return daily(feed,region,code,through,listed.get(code))
    failures = batch(db,tasks,fetch,checkpoint,stop)
    if region=="hk":
        complete_migrations(db,roster,links,failures,through)
    return failures


def recent(feed,codes,start,end):
    """Small incremental mainland queries. Match by exchange code, never by response order."""
    if not 1<=len(codes)<=32 or not all(re.fullmatch(r"(?:[036]\d{5}|920\d{3})",k) for k in codes):
        raise ValueError("增量行情名单无效")
    ids = ",".join("cn_"+k for k in codes)
    a,b = (dt.date.fromisoformat(d).strftime("%Y%m%d") for d in (start,end))
    url = (f"https://q.stock.sohu.com/hisHq?code={ids}&start={a}&end={b}"
           "&stat=0&order=A&period=d&rt=json")
    records = json.loads(feed.get(url).decode("gb18030","replace"))
    if records in ([],{}):
        return {}
    data = {}
    for row in records:
        if not isinstance(row,dict):
            raise ValueError("增量行情格式无效")
        sid = row.get("code")
        if row.get("status")!=0 and not row.get("hq"):
            continue
        if not sid or sid[:3]!="cn_" or sid[3:] not in codes or sid[3:] in data or row["status"]!=0:
            raise ValueError("增量行情代码不匹配")
        rows = row["hq"]
        last = ""
        for r in rows:
            if len(r)<10 or not (last<r[0] and start<=r[0]<=end):
                raise ValueError("增量行情日期无效")
            last = r[0]
        data[sid[3:]] = rows
    return data


def same_tapes(previous,old,cal,roster):
    """An identical calendar prefix and a dated issuer match are both required."""
    if (not old or old.get("format")!=2 or old.get("region")!=cal["region"]
            or old["through"]>=cal["through"] or old["signals"][0]!=cal["signals"][0]
            or list(old["days"])!=[d for d in cal["days"] if d<=old["through"]]):
        return set()
    from . import breadth_hk_history
    earlier = cache.read(previous,"history") or {}
    excluded = set(earlier.get("conflicts",())) | set(roster.get("conflicts",()))
    return {k for k in breadth_hk_history.same_issues(earlier,roster)-excluded
            if roster.get("removed",{}).get(k,"9999")>old["through"]
            or roster["removed"][k]==earlier.get("removed",{}).get(k)}


def action_checks(db,codes,since,end,stop):
    """Also verify normal-looking bars on distribution or capital change dates.

    A stale reference can equal the prior close exactly. It cannot be detected
    by testing only the price move. Read one grouped metadata block at a time.
    """
    facts = cache.read(db,"facts") or {}
    if not facts.get("events") or facts.get("through",end)<end:
        return set(codes)
    groups = {}
    for k in codes:
        groups.setdefault(k[-2:],[]).append(k)
    required = set()
    for suffix,block in groups.items():
        if stop():
            raise InterruptedError
        items = cache.read(db,"g"+suffix) or {}
        for k in block:
            row = items.get(k)
            if not row:
                required.add(k)
                continue
            extra = row[3] if len(row)>3 else {}
            if any(since<r[0]<=end for field in ("events","shares") for r in extra.get(field,())):
                required.add(k)
    return required


def closed_hk(db, previous, old, cal, members, roster, stop):
    """Skip only final, verified tapes for the same inactive HK listing.

    The code, issue, listing bounds, final print and calendar prefix must all
    match. A transfer to another board can change the predecessor's adjustment
    history, so both legs still go through the normal source checks.
    """
    from . import breadth_hk_history as hk
    same = same_tapes(previous, old, cal, roster)
    closed = same.intersection(roster.get("archive",{}), members)
    if not closed:
        return
    for record in (roster, cache.read(previous,"history") or {}):
        moves = hk.transfers(record)
        closed.difference_update(moves, (code for _,code in moves.values()))
    closed.difference_update(k[1:] for k, in db.execute("SELECT key FROM items WHERE key GLOB 'q[0-9]*'"))
    if not closed:
        return
    days = [d for d in old["days"] if d >= old["signals"][0]]
    with db:
        for code, issue, first, last, removed, _ in hk.catalog(old["through"])[1]:
            if stop():
                raise InterruptedError
            if (code not in closed or roster.get("issues",{}).get(code)!=issue
                    or roster["listed"][code]!=first or roster.get("removed",{}).get(code)!=removed):
                continue
            audit = cache.read(previous,"audit:"+code) or {}
            if (not audit.get("sessions") or any(audit.get(k) for k in
                    ("missingRates","unmatchedLegacy","rawRejected","preserved","transferredRates"))):
                continue
            hit = previous.execute("SELECT body FROM items WHERE key=?",("p"+code,)).fetchone()
            if not hit:
                continue
            frames, path = cache.stock_data(hit[0],days)
            if (len(frames)!=len(old["signals"]) or len(path)!=audit["sessions"]
                    or min(path)<first or max(path)!=last):
                continue
            cache.save(db,"q"+code,dict(end=cal["through"],closed=last))


def incremental(db,feed,previous,cal,members,roster,report,stop):
    """Resume a new dated generation, reusing old prices only when identifiers are stable."""
    if previous is None:
        return
    old = cache.read(previous,"calendar")
    if cal["region"]=="hk":
        return closed_hk(db,previous,old,cal,members,roster,stop)
    if not old or old.get("format")!=2 or old["through"]>=cal["through"]:
        return
    next_days = [d for d in cal["days"] if d>old["through"]]
    unchanged = same_tapes(previous,old,cal,roster)
    if not next_days or len(next_days)>245 or not unchanged:
        return
    # Tail contains at least one full factor lookback, even around long halts.
    known = {k[1:] for k, in db.execute("SELECT key FROM items WHERE key GLOB 'q[0-9]*'")}
    reusable = {k[5:] for k, in previous.execute("SELECT key FROM items WHERE key GLOB 'tail:[0-9]*'")}
    pending = []
    with db:
        for code in sorted((members.keys() & reusable & unchanged)-known):
            if roster.get("removed",{}).get(code,"9999")<=next_days[0]:
                cache.save(db,"q"+code,dict(end=cal["through"],delta=old["through"],rows=[],inactive=True))
            else:
                pending.append(code)
    from . import breadth_tapes as tapes
    verify = action_checks(db,pending,old["through"],cal["through"],stop)
    width = min(32,3200//(1+len(next_days)))
    misses = 0
    for i in range(0,len(pending),width):
        if stop():
            raise InterruptedError
        report(i,len(pending),{})
        batch_codes = pending[i:i+width]
        items,error = fetch_one(lambda group:recent(feed,group,old["through"],next_days[-1]),batch_codes)
        if error:
            misses += 1
            if misses>=3:
                raise ValueError("连续多组增量报价不可用，进度已保留")
            continue
        misses = 0
        with db:
            for code,rows in items.items():
                tail = cache.read(previous,"tail:"+code)
                if not tail:
                    continue
                last = tail[-1]
                actual = tapes.vendor(rows,old["through"],"9999",cal["days"],Counter())
                overlap = actual.pop(old["through"],None)
                if overlap and (last[0]!=overlap[0] or any(
                        last[j] is not None and abs(last[j]-overlap[j])>.005 for j in (1,2,5))):
                    # A changed fill or ex-price at the boundary must also rebuild
                    # the old day. Run both providers through the normal checks.
                    continue
                check = code in verify or not overlap or list(actual)!=next_days
                close = last[2]
                for r in actual.values():
                    if (not r[7] or abs(r[5]-close)>.005 or abs(r[2]/close-1)>.30):
                        check = True
                    close = r[2]
                cache.save(db,"q"+code,dict(end=cal["through"],delta=old["through"],rows=rows,check=check))
