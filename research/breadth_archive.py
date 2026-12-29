"""Build a dated, offline replay generation. No in-place migration of the live screen."""
from __future__ import annotations

from collections import Counter
from contextlib import ExitStack, closing
from datetime import date
import time

from . import (breadth_facts as facts, breadth_filings as filings, breadth_history as history, breadth_hk_history as hk,
               breadth_inputs as inputs, breadth_months as months, breadth_ratios as ratios,
               breadth_source as src, breadth_store as cache, breadth_tapes as tapes, sina_mainland,
               breadth_universe as universe, storage)

MODES = {"price":"量价与成交条件","available":"可核验财报","strict":"严格时点",
         "lagged":"滞后四季","revised":"含修订回看","disclosed":"公告与估值"}


class Status:
    def __init__(self,db,stats,notify,stop,feed):
        self.db,self.stats,self.notify,self.stop,self.feed = db,stats,notify,stop,feed
        self.last = 0
        self.base = stats.get("wire",0)

    def step(self,label,done=0,total=0):
        if self.stop():
            raise InterruptedError
        if done and done!=total and time.monotonic()-self.last<2:
            return
        self.last = time.monotonic()
        self.stats.update(ready=False,stage="archive",label=label,done=done,totalSteps=total,
                          progress=round(done*100/total,1) if total else 0,
                          wire=self.base+sum(self.feed.received.values()))
        with self.db:
            cache.save(self.db,"status",self.stats)
        self.notify(dict(self.stats))

    def group(self,label):
        return lambda key,n,total:self.step(label,n,total)


def directory(db,sheets,prior,feed,region,cal,draft,now):
    end = cal["through"]
    stats = dict(draft)
    if stats.get("format")==2:
        return stats,cache.read(db,"members")
    old = cache.read(prior,"status") if prior is not None else None
    if old and old.get("through")==end and old.get("ready"):
        listing = dict(members=cache.read(prior,"members"),date=old["date"])
    else:
        listing = src.universe(feed,region,end)
    members = listing["members"]
    stats.update(ready=False,region=region,version=cache.VERSION,format=2,archiveThrough=end,through=end,
                 date=listing["date"],checked=now.date().isoformat(),cutoff=src.through_date(region,now),
                 signals=cal["signals"],total=len(members),done=0,
                 boards=dict(Counter(v[1] for v in members.values())))
    with db:
        if draft and draft.get("version")!=cache.VERSION:
            db.execute("DELETE FROM items")
        cache.save(db,"calendar",cal)
        cache.save(db,"members",members)
        cache.save(db,"status",stats)
    return stats,members


def profiles(db,sheets,prior,feed,members,cal,progress):
    end,region = cal["through"],cal["region"]
    roster = cache.read(db,"history")
    facts = cache.read(db,"facts")
    if region=="cn" and roster:
        from . import breadth_risk
        if roster.get("shVersion")!=breadth_risk.SH_VERSION:
            # An interrupted build may still contain classifications made by
            # an older notice parser. Reuse prices, not those classifications.
            roster = None
            with db:
                db.execute("DELETE FROM items WHERE key GLOB 'schema:*'")
    if region=="hk" and facts and facts.get("releaseVersion")!=filings.RELEASE_VERSION:
        with db:
            db.execute("DELETE FROM items WHERE key GLOB 'schema:*' OR key='ratios-ready'")
    if (facts and roster and
            (region=="hk" and facts.get("releaseVersion")==filings.RELEASE_VERSION or
             region=="cn" and facts.get("events") and facts.get("cdr",[])==inputs.cdr_codes(members|roster["archive"]))):
        return roster
    stop,report = progress.stop,progress.group
    old = cache.read(prior,"history") if prior is not None else {}
    if region=="cn":
        values = inputs.cn_values(sheets,feed,cal["signals"],report("核对月末市值"),stop)
        if not roster:
            roster = inputs.cn_history(sheets,feed,cal,members,values,report("核对风险警示日期"),stop,old)
            with db:
                cache.save(db,"history",roster)
        terms = inputs.cn_statements(sheets,feed,end,report("核对历年财务报告"),stop)
        shares = inputs.cn_shares(sheets,feed,end,report("核对股本变更"),stop)
        symbols = members|roster["archive"]
        receipts = inputs.cn_receipts(sheets,feed,end,symbols,report("核对存托凭证报告"),stop)
        actions = inputs.cn_distributions(sheets,feed,end,report("核对送转和分红实施日"),stop)
        inputs.cn_pack(db,sheets,symbols,cal,values+terms+shares+receipts+actions,
                       lambda n,t:progress.step("整理历史财务和股本",n,t),stop,prior=prior)
    else:
        if not roster or "identities" not in roster:
            previous = prior is not None and cache.read(prior,"status")["through"]==end
            base = old if previous else filings.hk_history(feed,members,end)
            names = hk.inactive_names(sheets,feed,cal,report("核对港股发行身份"),stop)
            active,withdrawn,panels = hk.catalog(end)
            roster = hk.reconcile(members,base,end,active,names,withdrawn)
            hk.attach(roster,panels,stop)
            hk.transfer_names(roster,members)
            hk.continue_lots(roster,old,members,progress.stats["date"])
            with db:
                cache.save(db,"history",roster)
        from . import breadth_hk_statements as statements
        reports = inputs.hk_records(sheets,feed,end,report("读取港股财务报告"),stop)
        statements.collect(sheets,feed,roster,report("核对已除牌公司原始报表"),stop)
        announcements = inputs.releases(sheets,feed,end,report("核对披露易历年业绩公告"),stop)
        announcements += inputs.releases(sheets,feed,end,report("核对已除牌公司业绩公告"),stop,delisted=True)
        inputs.hk_pack(db,sheets,members|roster["archive"],cal,reports,announcements,
                       lambda n,t:progress.step("匹配报告期与公告",n,t),stop,current=members,history=roster,previous=prior)
    return roster


def price_coverage(db,sheets,region,symbols,stats):
    """Keep successful source rows. Retry stale or missing current codes after a failed gate."""
    current = cache.read(db,"members") or symbols
    present,latest = set(),set()
    for key,blob in db.execute("SELECT key,body FROM items WHERE key GLOB 'p[0-9]*'"):
        code = key[1:]
        if code in current:
            present.add(code)
            frames = cache.stock_frames(blob)
            if frames and frames[-1]:
                latest.add(code)
    if len(present)>=.80*stats["total"] and len(latest)>=.45*stats["total"]:
        return
    retry = current.keys()-(latest if len(latest)<.45*stats["total"] else present)
    # Nothing on the live screen is touched. When a host failed outright
    # its row is absent; retain a usable response from the other host.
    missing = set(cache.read(db,"quote-missing") or {})
    gaps = set(cache.read(db,"supplement-gaps") or {})
    stale = [k for k in retry if "q"+k not in missing
             and (region!="cn" or "sina:"+sina_mainland.symbol(k) not in gaps)]
    if region=="cn":
        with sheets:
            sheets.executemany("DELETE FROM items WHERE key=?",
                               [("sina:"+sina_mainland.symbol(k),) for k in stale])
    with db:
        db.executemany("DELETE FROM items WHERE key=?",[
            (prefix+k,) for k in retry for prefix in ("audit:","p","tail:","change:")])
        db.executemany("DELETE FROM items WHERE key=?",[("q"+k,) for k in stale])
        db.execute("DELETE FROM items WHERE key IN ('daily-ready','tapes','ratios-ready') OR key GLOB 'schema:*'")
    raise ValueError("可用历史日线过少，已保留正常数据，下次同步将重试缺失证券")


def prices(db,sheets,prior,feed,cal,symbols,roster,progress):
    stats,stop = progress.stats,progress.stop
    if cache.read(db,"tapes"):
        return
    region,end = cal["region"],cal["through"]
    if not cache.read(db,"daily-ready"):
        history.incremental(db,feed,prior,cal,symbols,roster,
                            lambda n,t,e:progress.step("补充最近交易日",n,t),stop)
        missing = history.quotes(db,feed,region,end,symbols,
                                 lambda n,t,e:progress.step("读取历史日线",n,t),stop)
        if region=="cn":
            incremental = prior is not None and cache.read(prior,"status").get("format")==2
            needed = {k:v for k,v in symbols.items() if needs_daily(db,k)} if incremental else symbols
            other = tapes.supplemental(sheets,feed,end,needed,
                                       lambda n,t,e:progress.step("交叉核对日线和除权参考价",n,t),stop)
            ex = tapes.actions.collect(sheets,feed,end,needed,roster,
                                       lambda n,t,e:progress.step("核对历次分红送转与股改",n,t),stop)
            stats["sourceErrors"] = dict(primary=len(missing),secondary=len(other),actions=len(ex))
            with db:
                cache.save(db,"supplement-gaps",other)
            stale = tapes.pending_actions(db,sheets,prior,cal,roster,needed,stop)
            if stale:
                with sheets:
                    for code in stale:
                        item = cache.read(sheets,"ex:"+code)
                        if item:
                            cache.save(sheets,"ex:"+code,dict(item,recheck=True))
                raise ValueError(f"{len(stale)} 只证券除权参考价待核对（{stale[0]}），已保存其余进度，请重试")
        else:
            stats["sourceErrors"] = dict(primary=len(missing))
        with db:
            cache.save(db,"quote-missing",missing)
            cache.save(db,"daily-ready",True)
    if region=="hk":
        gaps = tapes.hk_prices.collect(sheets,feed,cal,symbols,roster,
                                       lambda n,t:progress.step("交叉核对早期港股股价单位",n,t),stop)
        stats.setdefault("sourceErrors",{})["early"] = gaps
    audit = tapes.compact(db,sheets,cal,symbols,roster,lambda n,t:progress.step("整理量价与撮合价格",n,t),
                          stop,previous=prior)
    price_coverage(db,sheets,region,symbols,stats)
    if region=="hk":
        roster["transferAdjustments"] = tapes.hk_prices.transfer_adjustments(db,cal,roster,prior)
        audit["transferAdjustments"] = len(roster["transferAdjustments"])
    with db:
        if region=="hk":
            cache.save(db,"history",roster)
        cache.save(db,"tapes",audit)
    # Remove the redundant raw files only after the diagnostic checkpoint.
    # Free pages are reused by the monthly columns below.
    db.execute("DELETE FROM items WHERE key GLOB 'q[0-9]*'")
    db.commit()


def needs_daily(db,code):
    quote = cache.read(db,"q"+code)
    return not quote or not quote.get("delta") or quote.get("check")


def valuation_history(db,sheets,feed,cal,symbols,roster,progress,previous=None):
    if cal["region"]!="hk" or cache.read(db,"ratios-ready"):
        return
    current = cache.read(db,"members")
    # A delisted share with no tape or no verifiable lot cannot form a tradable observation.
    monitor = {k:v for k,v in symbols.items() if k in current or
               (k not in roster.get("ambiguous",()) and (v[2] or k in roster.get("lots",{})) and db.execute(
                "SELECT 1 FROM items WHERE key=?",("p"+k,)).fetchone())}
    closed = {k:q["closed"] for k in monitor.keys()-current.keys()
              if (q:=cache.read(db,"q"+k)) and q.get("closed")}
    gaps = ratios.collect(sheets,feed,monitor,roster["listed"],cal["through"],
                          lambda n,t,e:progress.step("读取港股 PE 与 PB 历史",n,t),progress.stop,
                          removed=roster.get("removed"),signals=cal["signals"],closed=closed)
    progress.stats.setdefault("sourceErrors",{})["ratios"] = len(gaps)
    coverage = ratios.build(db,sheets,monitor,roster["listed"],cal["signals"],
                            lambda n,t:progress.step("按观测日期对齐估值",n,t),progress.stop,
                            current=current,removed=roster.get("removed",{}),previous=previous)
    with db:
        cache.save(db,"ratios-ready",coverage)


def shrink(db):
    page = db.execute("PRAGMA page_size").fetchone()[0]
    n = db.execute("PRAGMA page_count").fetchone()[0]
    free = db.execute("PRAGMA freelist_count").fetchone()[0]
    if free>n*.12 and free*page>8*storage.MIB:
        storage.check_space(2*page*n)
        db.execute("VACUUM")


def prune(sheets,end,*,verify=False):
    """Drop only replaced input slices. A settled year's reports stay reusable."""
    keys = {key for key, in sheets.execute("SELECT key FROM items")}
    remove = set()
    groups = {}
    for key in keys:
        kind,_,suffix = key.partition(":")
        if kind in ("listing","names","calendar","hktraded","hkformer","withdrawn"):
            shadow = kind+":"+end
            if suffix<end and shadow in keys:
                remove.add(key)
        elif kind in ("filing","statement","cdr"):
            # Each year/statement is immutable after the reporting window.
            width = 3 if kind=="statement" else 2
            fields = key.split(":")
            if len(fields)==width+1 and fields[-1]<end:
                stem = ":".join(fields[:-1])
                if stem in keys or stem+":"+end in keys:
                    remove.add(key)
        elif kind in ("news","inactive","shares","distrib","value","alerts","hkcaps"):
            stamp,*category = suffix.split(":")
            d = date.fromisoformat(stamp)
            if stamp>end:
                continue
            period = (d.year if kind in ("shares","distrib","inactive") else
                      (d.year,(d.month-1)//3 if kind=="alerts" else d.month))
            groups.setdefault((kind,period,*category),[]).append(key)
    for group in groups.values():
        remove.update(sorted(group)[:-1])
    with sheets:
        for key in remove:
            sheets.execute("DELETE FROM items WHERE key=?",(key,))
            sheets.executemany("DELETE FROM items WHERE key=?",[(f"piece:{key}:{j}",) for j in range(10)])
        if verify:
            # Roll back old-period removal on a corrupt replacement.
            cache.verify_slices(sheets)


def storage_finish(db,sheets,region):
    try:
        prune(sheets,cache.read(db,"calendar")["through"],verify=True)
    except ValueError:
        # Rebuild derived columns from the repaired input next time.
        with db:
            db.execute("DELETE FROM items WHERE key IN ('facts','ratios-ready') OR key GLOB 'schema:*'")
        raise
    if region=="cn":
        with sheets:
            sheets.execute("DELETE FROM items WHERE key GLOB 'sina:*' AND key NOT IN ('sina:sh000001','sina:sh000300')")
    shrink(sheets)
    shrink(db)
    size = sum(x.execute("PRAGMA page_count").fetchone()[0]*x.execute("PRAGMA page_size").fetchone()[0]
               for x in (db,sheets))
    if size>cache.CAP[region]:
        raise ValueError("历史数据超过本机该市场的空间预算，保留原数据")


def create(region,feed,now,cal,draft,pending,notify,stop):
    with ExitStack() as context:
        def open_db(**kwargs):
            con = context.enter_context(closing(cache.connect(region,**kwargs)))
            con.execute("PRAGMA busy_timeout=45000")
            return con
        db = open_db(write=True,pending=pending)
        sheets = open_db(write=True,sources=True)
        prior = open_db() if pending else None
        if not cal:
            cal = cache.read(db,"calendar") or universe.saved_calendar(sheets,feed,region,draft["archiveThrough"],stop)
        if cal["region"]!=region or draft.get("archiveThrough",cal["through"])!=cal["through"]:
            raise ValueError("断点与市场日历不符")
        stats,members = directory(db,sheets,prior,feed,region,cal,draft,now)
        progress = Status(db,stats,notify,stop,feed)
        progress.step("检查历史名单与公告")
        roster = profiles(db,sheets,prior,feed,members,cal,progress)
        symbols = members|roster["archive"]
        stats["archive"] = len(roster["archive"])
        prices(db,sheets,prior,feed,cal,symbols,roster,progress)
        valuation_history(db,sheets,feed,cal,symbols,roster,progress,prior)
        months.build(db,cal,symbols,members,roster,
                     lambda key,n,t:progress.step("建立月度索引 · "+MODES[key],n,t),stop)
        progress.step("核对截面及本地用量")
        storage_finish(db,sheets,region)
        months.verify(db,cal,sorted(symbols))
        if db.execute("PRAGMA quick_check").fetchone()!=("ok",):
            raise ValueError("本地历史库完整性校验失败")
        stats["audit"] = cache.read(db,"tapes")
        stats["counts"] = {key:db.execute("SELECT count(*) FROM items WHERE key GLOB ?",
                                          (key+"[0-9]*",)).fetchone()[0] for key in "pbe"}
        stats["errors"] = len(symbols)-stats["counts"]["p"]
        stats["benchmarks"] = {"hs300":min(cal["benchmarks"]["hs300"]),"sh":cal["signals"][0]} if region=="cn" else {"hsi":cal["signals"][0]}
        progress.step("核对日线、财报与目录覆盖")
        stats.update(done=len(symbols),totalSteps=len(symbols),progress=100)
        stats.pop("label",None)
        facts.publish(db,stats,cal,members,lambda _:None)
        return stats
