"""Build monthly point-in-time inputs without copying the full exchange files to disk."""
from __future__ import annotations

from collections import Counter
from contextlib import closing
import datetime as dt
import re

from . import breadth_filings as filings, breadth_source as src, breadth_store as cache
from . import fundamentals as fm, breadth_risk, quotes, storage, valuation


_DATES = ("end","notice","updated")
_TABLES = {"balance": (*_DATES, "book", *fm.BAL, *fm.GENERAL), "flows": (*_DATES, *fm.FLOW)}


def group_cn(records):
    """Small column lists avoid repeating field names 150,000 times; never round reports."""
    result = {}
    for code,r in records.items():
        item = [r["caps"]]
        for kind,columns in _TABLES.items():
            item.append([[row.get(col) for col in columns] for row in r[kind]])
        extra = {k:r[k] for k in ("shares","quoted","events","capitalHistory") if r.get(k)}
        for kind in _TABLES:
            seen = [[i,row["seen"]] for i,row in enumerate(r[kind]) if row.get("seen")]
            if seen:
                extra[kind+"Seen"] = seen
        if extra:
            item.append(extra)
        result.setdefault("g"+code[-2:],{})[code] = item
    return result


def restore_cn(item):
    if len(item) not in (3,4):
        raise ValueError("财报记录不完整")
    extra = item[3] if len(item)==4 else {}
    r = {"caps":item[0],**{k:extra[k] for k in ("shares","quoted","events","capitalHistory") if k in extra}}
    for (kind,columns),rows in zip(_TABLES.items(),item[1:3],strict=True):
        r[kind] = [dict(zip(columns,row,strict=True)) for row in rows]
        for i,day in extra.get(kind+"Seen",()):
            r[kind][i]["seen"] = day
    return r


def grouped(db, region, members):
    """Read one two-digit suffix at a time. All symbols remain visible, including missing reports."""
    groups = {}
    for code in members:
        groups.setdefault(code[-2:],[]).append(code)
    for group, codes in sorted(groups.items()):
        block = cache.read(db,"g"+group) or {} if region=="cn" else {}
        for k in codes:
            if region!="cn":
                yield k,cache.read(db,"f"+k)
                continue
            row = restore_cn(block[k]) if k in block else None
            if row:
                moves = cache.read(db,"change:"+k) or ()
                row["resets"] = share_resets(row.get("events",()),moves)
                if row.get("capitalHistory"):
                    row["capitalAsOf"] = [(date,shares,share_resets(events,moves))
                                          for date,shares,events in row["capitalHistory"]]
            yield k,row


def share_resets(events,moves):
    """An ex-day can invalidate a stale capital estimate. A verified cash payment alone cannot."""
    dates = {d for d,bonus,_ in events if bonus>0}
    cash = {d:c for d,bonus,c in events if not bonus and c>0}
    dates.update(d for d,drop in moves if d not in cash or abs(drop-cash[d])>.01001)
    return sorted(dates)


def write_facts(db, records, summary):
    storage.check_space(2*storage.MIB)
    db.execute("PRAGMA busy_timeout=45000")
    with db:
        if summary.get("region")=="cn":
            for key,block in group_cn(records).items():
                cache.save(db,key,block)
        else:
            for code,record in records.items():
                cache.save(db,"f"+code,record)
        cache.save(db,"facts",summary)


def hk_facts(db, feed, members, cal, progress):
    reports = filings.hk_reports(feed,members,cal["signals"],progress)
    result = {}
    start, end = cal["signals"][0],cal["through"]
    for k,rows in reports.items():
        earlier = [r for r in rows if r["notice"]<start]
        later = [r for r in rows if r["notice"]>=start]
        result[k] = earlier[-1:]+later
    matched = sum(bool(rows) for rows in result.values())
    if matched < .55*len(members):
        raise ValueError("港股财报公告匹配不足，请检查披露来源后继续")
    summary = dict(through=end,companies=matched,region="hk",reports=sum(map(len,result.values())),
                   fetched=quotes.now().isoformat(timespec="seconds"))
    write_facts(db,result,summary)
    return summary


def _cn_ticker(sid):
    return sid[:6] if re.fullmatch(r"(?:6[0-9]{5}\.SH|[03][0-9]{5}\.SZ|920\d{3}\.BJ)",sid or "") else ""


def cn_members(db, feed, members, cal, progress):
    """Presence on a historical valuation sheet defines the eligible list, not today's roster."""
    signals = cal["signals"]
    earlier, caps = {}, {}
    size = {}
    for i,day in enumerate(signals):
        progress(f"核对 {day} 沪深北名单",i,len(signals))
        values = src.cn_valuation(feed,day)
        for code,r in values.items():
            if not _cn_ticker(r["SECUCODE"]):
                raise ValueError("历史证券代码需核对")
            caps.setdefault(code,{})[day] = fm._cap(r)
            if code not in members:
                earlier[code] = [str(r["SECURITY_NAME_ABBR"])[:48],r["SECUCODE"][-2:],100,
                                 str(r.get("BOARD_NAME") or "")[:48]]
        size[day] = len(values)
    history = dict(archive=earlier,sizes=size)
    return history, caps


def financial_records(feed, caps, cal, progress):
    start = (dt.date.fromisoformat(cal["signals"][0])-dt.timedelta(days=925)).isoformat()
    end = cal["through"]
    quarters = [d for d in fm.report_dates(end) if d>=start and
                (dt.date.fromisoformat(end)-dt.date.fromisoformat(d)).days>=1]
    today = quotes.now().date().isoformat()
    stocks = {code:dict(caps=values,flows=[],balance=[]) for code,values in caps.items()}
    groups = [("",fm.MAIN,fm.BASE_COLUMNS+list(fm.FLOW.values()))]
    for org,letter in valuation.BALANCE_TYPES.items():
        fields = valuation.BALANCE_COLUMNS+list(fm.BAL.values())
        if org=="通用":
            fields += list(fm.GENERAL.values())
        groups.append((org,"RPT_F10_FINANCE_"+letter+"BALANCE",fields))
    for i,d in enumerate(quarters):
        dated = (dt.date.fromisoformat(end)-dt.date.fromisoformat(d)).days
        for j,(sector,table,cols) in enumerate(groups):
            progress(f"读取 {d} {sector or '盈利及现金流'}",i*len(groups)+j,len(quarters)*len(groups))
            try:
                rows = src.east(feed,table,cols,f"(REPORT_DATE='{d}')",size=5000)
            except ValueError as exc:
                # A just-completed period may not yet have any filed reports.
                if dated < 125 and str(exc)=="未取到完整的财报或估值分页" and (sector or dated<15):
                    continue
                raise
            seen = set()
            for r in rows:
                code = _cn_ticker(r["SECUCODE"])
                if code not in stocks:
                    continue
                if code in seen or fm.date(r["REPORT_DATE"])!=d:
                    raise ValueError("报表日期或分页重复")
                seen.add(code)
                org = sector or r.get("ORG_TYPE")
                if org not in valuation.BALANCE_TYPES:
                    continue
                report = fm._statement(r,org,today,bool(sector))
                if report:
                    stocks[code]["balance" if sector else "flows"].append(report)
            if (not sector or sector=="通用") and dated>=125 and len(seen)<.65*len(stocks):
                raise ValueError("主要财报截面覆盖不足")
    return stocks


def cn_facts(db, feed, members, cal, progress):
    history, caps = cn_members(db,feed,members,cal,progress)
    records = financial_records(feed,caps,cal,progress)
    matched = sum(bool(r["flows"] and r["balance"]) for r in records.values())
    if matched<.80*len(members):
        raise ValueError("A 股报表数量不足，已停止发布")
    summary = dict(through=cal["through"],companies=matched,region="cn",
                   reports=sum(len(x["flows"])+len(x["balance"]) for x in records.values()),
                   fetched=quotes.now().isoformat(timespec="seconds"))
    db.execute("PRAGMA busy_timeout=45000")
    with db:
        cache.save(db,"history",history)
    write_facts(db,records,summary)
    return summary


def collect(db, feed, stats, cal, members, notify, stop):
    latest = cache.read(db,"facts")
    if latest and latest["through"]==cal["through"] and cache.read(db,"history"):
        return latest

    def progress(label, n, total):
        if stop():
            raise InterruptedError("同步已暂停")
        notify(dict(stats,label=label,stage="finance",progress=round(n*100/total,1)))

    if stats["region"]=="cn":
        return cn_facts(db,feed,members,cal,progress)
    history = cache.read(db,"history")
    if not history:
        history = filings.hk_history(feed,members,cal["through"])
        with db:
            cache.save(db,"history",history)
    return hk_facts(db,feed,members|history["archive"],cal,progress)


def publish(db, stats, cal, members, notify):
    """Catalogued, requested and actually traded are different denominators."""
    details = cache.read(db,"facts")
    history = cache.read(db,"history")
    if not details or not history or details["through"]!=cal["through"]:
        raise ValueError("报表日期未对齐")
    counts = Counter(archiveTraded=0,archiveReports=0,archiveBoth=0)
    board_counts = Counter()
    from .breadth import board, hk_report
    symbols = members | history["archive"]
    days = [d for d in cal["days"] if d>=cal["signals"][0]]
    for code,record in grouped(db,stats["region"],symbols):
        raw = db.execute("SELECT body FROM items WHERE key=?",("p"+code,)).fetchone()
        if code not in members:
            month = bool(raw and any(cache.stock_frames(raw[0])[:-1]))
            filed = (bool(record and record["flows"] and record["balance"]) if stats["region"]=="cn"
                     else any(r.get("values") and r.get("notice") for r in (record or [])))
            counts["archiveTraded"] += int(month)
            counts["archiveReports"] += int(filed)
            counts["archiveBoth"] += int(month and filed)
            continue
        board_counts[board(code,members[code])] += 1
        if stats["region"]=="cn":
            if breadth_risk.marked(members[code][0]):
                counts["risk"] += 1
            if record and record["flows"] and record["balance"]:
                counts["reports"] += 1
        else:
            if hk_report(record,cal["through"]):
                counts["reports"] += 1
            if filings.temporary(code,members[code][0]):
                counts["temporary"] += 1
            elif history.get("listed",{}).get(code,"")>cal["through"]:
                counts["unlisted"] += 1
        if not raw:
            continue
        counts["tapes"] += 1
        frames,path = cache.stock_data(raw[0],days)
        if len(frames)!=len(cal["signals"]):
            raise ValueError("日线与截面数量不一致")
        if frames[-1] and cal["through"] in path:
            counts["traded"] += 1
            if stats["region"]=="hk":
                for key in ("b","e"):
                    vals = cache.read(db,key+code)
                    name = "pb" if key=="b" else "pe"
                    if vals and vals[-1] is not None:
                        counts[name] += 1
                    prior = cache.read(db,"prior:"+key+code) if cal.get("format")==2 else vals
                    counts[name+"Recent"] += int(bool(prior and prior[-1] is not None))
    if (counts["tapes"]<.8*len(members) or counts["traded"]<.45*len(members)
            or counts["reports"]<.50*len(members)):
        raise ValueError("可核验的成交或财报数据过少，请稍后继续同步")
    if stats["region"]=="cn":
        periods = history.get("risk",{})
        counts["datedRisk"] = len(periods)
        counts["shRisk"] = sum(k.startswith("6") for k in periods)
        counts["szRisk"] = sum(k.startswith(("0","3")) for k in periods)
        counts["shQuarters"] = len(history.get("shEvents",{}))
        counts["shConfirmed"] = history.get("shConfirmed",0)
        counts["ipo"] = len(history.get("ipo",{}))
    if cal.get("format")==2:
        counts["removed"] = len(history.get("removed",{}))
        counts["listing"] = len(symbols.keys() & history.get("listed",{}).keys())
        counts["observed"] = len(history.get("observed",{}))
        counts["unmapped"] = sum(len(a) for a in history.get("unmapped",{}).values())
        if stats["region"]=="hk":
            stats["identities"] = history.get("identities",{})
            stats["ratios"] = cache.read(db,"ratios-ready")
    stats.update(ready=True,stage="ready",total=len(members),boards=dict(board_counts),
                 finance=details,coverage=dict(counts),archive=len(history["archive"]),
                 fetched=quotes.now().isoformat(timespec="microseconds"))
    if cal.get("format")==2:
        stats["fingerprint"] = cache.fingerprint(db)
    with db:
        cache.save(db,"status",stats)
    notify(dict(stats))
