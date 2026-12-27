"""Resumable, dated public inputs for long market replays.

Store a complete slice only after validation. In particular an empty annual
report search is different from a failed page. Never replace a published
snapshot with a partly refreshed one.
"""
from __future__ import annotations

import datetime as dt
import re
import time
from collections import defaultdict

from . import (breadth_facts as facts, breadth_filings as hk, breadth_history as history,
               breadth_source as src, breadth_store as cache, financials, fundamentals as fm,
               storage, valuation)

A_STOCKS = '(SECURITY_TYPE_CODE="058001001")(SECUCODE<"93")'
VALUE_START = "2018-01-01"
HK_RELEASES = "2007-06-01"


def materialize(db, feed, label, tasks, fetch, report, stop):
    """Cache each period independently. Skip verified periods on resume."""
    db.execute("PRAGMA busy_timeout=45000")
    jobs = dict(tasks)
    present = {k for k, in db.execute("SELECT key FROM items WHERE key GLOB ?",(label+":*",))}
    damaged = cache.incomplete(db,label)
    waiting = [k for k in jobs if k not in present or k in damaged]
    for i,key in enumerate(waiting):
        if stop():
            raise InterruptedError
        report(key,len(jobs)-len(waiting)+i,len(jobs))
        for attempt in range(3):
            obj,err = history.fetch_one(lambda k: fetch(feed,*jobs[k]),key)
            if not err:
                break
            if (err not in history.TRANSIENT and not err.startswith("HTTP 5")) or attempt==2:
                raise ValueError(f"未完成 {key}（{err}），已保留上次进度")
            time.sleep(1+attempt*2)
        storage.check_space(2*storage.MIB)
        with db:
            if isinstance(obj,Partition):
                if key in damaged:
                    db.executemany("DELETE FROM items WHERE key=?",[(f"piece:{key}:{d}",) for d in range(10)])
                for suffix,items in obj.slices.items():
                    cache.save(db,"piece:"+key+":"+suffix,items)
                obj = obj.summary
            cache.save(db,key,obj)
    report("",len(jobs),len(jobs))
    return list(jobs)


class Partition:
    """Partition by the final digit for bounded transposition to per-issuer packs."""
    def __init__(self, rows, **summary):
        self.slices = defaultdict(dict)
        for code,r in rows.items():
            self.slices[code[-1]][code] = r
        self.summary = dict(size=len(rows),**summary)


def releases(db, feed, end, report, stop, *, delisted=False):
    def get(feed,a,b,category):
        try:
            return list(hk.headlines(feed,a,b,category,delisted=delisted))
        except ValueError as exc:
            if str(exc)!="披露易结果不完整" or a==b:
                raise
            middle = a+(b-a)//2
            return get(feed,a,middle,category)+get(feed,middle+dt.timedelta(days=1),b,category)
    label = "inactive" if delisted else "news"
    periods = hk.months(HK_RELEASES,end)
    if delisted:
        # The exchange searches current and delisted stock codes separately.
        # A year of delisted results normally fits a single public response.
        first,last = map(dt.date.fromisoformat,(HK_RELEASES,end))
        periods = [(max(first,dt.date(y,1,1)),min(last,dt.date(y,12,31)))
                   for y in range(first.year,last.year+1)]
    jobs = [(f"{label}:{b}:{cat}",(a,b,cat)) for a,b in periods
            for cat in sorted(set(hk.CATEGORIES.values()))]
    return materialize(db,feed,label,jobs,get,report,stop)


def hk_period(feed,year,until):
    start = f"{year}-01-01"
    cols = ["SECUCODE","REPORT_DATE","REPORT_TYPE","START_DATE",*hk.FIELDS.values(),
            "OPERATE_INCOME","HOLDER_PROFIT"]
    rows = src.east(feed,"RPT_HKF10_FN_MAININDICATOR",cols,
                    f"(REPORT_DATE>='{start}')(REPORT_DATE<='{until}')","SECUCODE,REPORT_DATE,REPORT_TYPE",1000)
    stock = defaultdict(dict)
    for r in rows:
        sid = r["SECUCODE"]
        if not sid or len(sid)!=8 or not sid[:5].isdigit() or not sid.endswith(".HK"):
            continue
        code = sid[:5]
        end = financials._date(r["REPORT_DATE"])
        begin = financials._date(r["START_DATE"])
        kind = str(r["REPORT_TYPE"])[5:]
        if kind not in hk.CATEGORIES or not end or not begin or not begin<end or not start<=end<=until:
            continue
        if end in stock[code]:
            # A change of accounting year can produce both a quarterly and
            # annual filing on the same date. Keep a barrier so neither the
            # older report nor a guessed year-end ratio can leak through.
            other = stock[code][end][1]
            options = other if isinstance(other,list) else [other]
            if kind in options:
                raise ValueError("港股财务数据分页重复")
            stock[code][end] = [begin,[*options,kind]]+[None]*len(cols[4:])
        else:
            stock[code][end] = [begin,kind]+[financials._amount(r.get(c)) for c in cols[4:]]
    if len(stock)<200 and until[-5:]=="12-31":
        raise ValueError("港股年度财报过少")
    return Partition(stock)


def hk_records(db,feed,end,report,stop):
    # A year with unfinished reporting windows is refreshed with each new cutoff.
    jobs = []
    for year in range(int(HK_RELEASES[:4])-2,int(end[:4])+1):
        final = min(end,f"{year}-12-31")
        if year==int(end[:4]) and final[5:]<"03-31":
            continue
        stamp = ":"+end if (dt.date.fromisoformat(end)-dt.date.fromisoformat(final)).days<365 else ""
        jobs.append((f"filing:{year}"+stamp,(year,final)))
    return materialize(db,feed,"filing",jobs,hk_period,report,stop)


def cn_groups():
    yield "",fm.MAIN,fm.BASE_COLUMNS+list(fm.FLOW.values())
    for org,letter in valuation.BALANCE_TYPES.items():
        columns = valuation.BALANCE_COLUMNS+list(fm.BAL.values())
        if org=="通用":
            columns += list(fm.GENERAL.values())
        yield org,"RPT_F10_FINANCE_"+letter+"BALANCE",columns


def cn_code(feed,symbol):
    if re.fullmatch(r"[48]\d{5}\.BJ",symbol or ""):
        from .breadth_universe import bse_code
        return bse_code(feed,symbol[:6])
    return facts._cn_ticker(symbol)


def cn_period(feed,d,org,table,columns,through):
    recent = (dt.date.fromisoformat(through)-dt.date.fromisoformat(d)).days<125
    optional = (recent or org not in ("","通用") or d<"2002-01-01")
    rows = src.east(feed,table,columns,f"(REPORT_DATE='{d}')"+A_STOCKS,
                    size=5500,allow_empty=optional)
    found = {}
    kind = "balance" if org else "flows"
    for r in rows:
        code = cn_code(feed,r["SECUCODE"])
        if not code:
            continue
        if code in found or fm.date(r["REPORT_DATE"])!=d:
            raise ValueError("财务截面存在重复或错期")
        sector = org or r.get("ORG_TYPE")
        if sector not in valuation.BALANCE_TYPES:
            continue
        statement = fm._statement(r,sector,through,bool(org))
        if statement:
            found[code] = [statement.get(k) for k in facts._TABLES[kind]]
    if not optional and len(found)<750:
        raise ValueError("历史财报主表覆盖过低")
    return Partition(found,source=table,period=d,kind=kind)


def cn_statements(db,feed,end,report,stop):
    jobs = []
    for year in range(int(end[:4]),1989,-1):
        for quarter in reversed(fm.QUARTERS):
            d = f"{year}-{quarter}"
            if d>=end:
                continue
            stamp = ":"+end if (dt.date.fromisoformat(end)-dt.date.fromisoformat(d)).days<800 else ""
            for org,table,columns in cn_groups():
                key = "statement:"+d+":"+valuation.BALANCE_TYPES.get(org,"F")+stamp
                jobs.append((key,(d,org,table,columns,end)))
    return materialize(db,feed,"statement",jobs,cn_period,report,stop)


def equity(feed,first,last):
    cols = ["SECUCODE","END_DATE","NOTICE_DATE","TOTAL_SHARES"]
    query = f"(END_DATE>='{first}')(END_DATE<='{last}')"+A_STOCKS
    rows = src.east(feed,"RPT_F10_EH_EQUITY",cols,query,"SECUCODE,END_DATE,NOTICE_DATE",5000,
                    allow_empty=first<"2000-01-01" or first[:4]==last[:4] and last[5:]<"02-01")
    found = defaultdict(list)
    for r in rows:
        code = cn_code(feed,r["SECUCODE"])
        date,notice = fm.date(r["END_DATE"]),fm.date(r["NOTICE_DATE"])
        total = financials._amount(r["TOTAL_SHARES"])
        if code and date and notice and first<=date<=last and total and total>0:
            found[code].append([date,notice,total])
    return Partition(found,kind="shares")


def cn_shares(db,feed,end,report,stop):
    jobs = []
    for year in range(1990,int(end[:4])+1):
        first,last = f"{year}-01-01",min(f"{year}-12-31",end)
        jobs.append(("shares:"+last,(first,last)))
    return materialize(db,feed,"shares",jobs,equity,report,stop)


def distributions(feed,first,end):
    """Use implemented ex-dates, never proposed plans or subsequent share counts."""
    cols = ["SECUCODE","EX_DIVIDEND_DATE","NOTICE_DATE","ASSIGN_PROGRESS",
            "BONUS_IT_RATIO","PRETAX_BONUS_RMB","REPORT_DATE"]
    clause = f"(EX_DIVIDEND_DATE>='{first}')(EX_DIVIDEND_DATE<='{end}')"
    rows = src.east(feed,"RPT_SHAREBONUS_DET",cols,clause,"SECUCODE,EX_DIVIDEND_DATE,REPORT_DATE",
                    5000,allow_empty=True)
    changes = defaultdict(dict)
    seen = set()
    for r in rows:
        if r.get("ASSIGN_PROGRESS")!="实施分配":
            continue
        code = cn_code(feed,r["SECUCODE"])
        d,notice = fm.date(r.get("EX_DIVIDEND_DATE")),fm.date(r.get("NOTICE_DATE"))
        if not code or not d or not notice or not first<=d<=end or notice>=d:
            continue
        key = (code,d,fm.date(r.get("REPORT_DATE")))
        if key in seen:
            raise ValueError("分配实施记录重复")
        seen.add(key)
        units = financials._amount(r.get("BONUS_IT_RATIO")) or 0
        cash = financials._amount(r.get("PRETAX_BONUS_RMB")) or 0
        if units<0 or cash<0 or not (units or cash):
            continue
        event = changes[code].setdefault(d,[0,0.])
        event[0] += units
        event[1] += cash/10
    return Partition({k:[[d,*items[d]] for d in sorted(items)] for k,items in changes.items()},
                     kind="events")


def cn_distributions(db,feed,end,report,stop):
    jobs = []
    for year in range(1990,int(end[:4])+1):
        first,last = f"{year}-01-01",min(f"{year}-12-31",end)
        jobs.append(("distrib:"+last,(first,last)))
    return materialize(db,feed,"distrib",jobs,distributions,report,stop)


def cdr_codes(members):
    return sorted(k for k in members if re.fullmatch(r"689\d{3}",k))


def cdr_periods(feed,code,end):
    """Depositary receipts have a separate security type in the A-share tables."""
    symbol = code+".SH"
    clause = f'(SECUCODE="{symbol}")'
    record = dict(flows=[],balance=[],shares=[])
    for org,table,cols in cn_groups():
        if org not in ("","通用"):
            continue
        seen = set()
        for r in src.east(feed,table,cols,clause,"REPORT_DATE",1000,allow_empty=True):
            if r["SECUCODE"]!=symbol or r.get("REPORT_DATE") in seen:
                raise ValueError("存托凭证报表证券或报告期不符")
            seen.add(r["REPORT_DATE"])
            row = fm._statement(r,"通用",end,bool(org))
            if row:
                record["balance" if org else "flows"].append(row)
    cols = ["SECUCODE","END_DATE","NOTICE_DATE","TOTAL_SHARES"]
    for r in src.east(feed,"RPT_F10_EH_EQUITY",cols,clause,"END_DATE",1000,allow_empty=True):
        if r["SECUCODE"]!=symbol:
            raise ValueError("存托凭证股本与证券不符")
        date,notice = fm.date(r["END_DATE"]),fm.date(r["NOTICE_DATE"])
        total = financials._amount(r["TOTAL_SHARES"])
        if date and notice and max(date,notice)<=end and total and total>0:
            record["shares"].append([date,notice,total])
    return Partition({code:record},kind="cdr")


def cn_receipts(db,feed,end,members,report,stop):
    jobs = [("cdr:"+k+":"+end,(k,end)) for k in cdr_codes(members)]
    return materialize(db,feed,"cdr",jobs,cdr_periods,report,stop) if jobs else []


def valuation_sheet(feed,day):
    result,unmapped = {},[]
    for code,r in src.cn_valuation(feed,day,archive=True).items():
        translated = cn_code(feed,r["SECUCODE"])
        if not translated:
            if r["SECUCODE"].endswith(".BJ") and code.startswith(("4","8")):
                unmapped.append(code)
                continue
            raise ValueError("历史估值代码需核对")
        code = translated
        if code in result:
            raise ValueError("历史估值存在重复证券")
        price = fm._cap(r)
        ratios = [financials._amount(r.get(key)) for key in ("PE_TTM","PB_MRQ","PS_TTM","PCF_OCF_TTM")]
        result[code] = [str(r.get("SECURITY_NAME_ABBR") or "")[:48],r["SECUCODE"][-2:],
                        str(r.get("BOARD_NAME") or "")[:48],price,ratios]
    return Partition(result,day=day,unmapped=unmapped)


def cn_values(db,feed,signals,report,stop):
    jobs = [("value:"+d,(d,)) for d in signals if d>=VALUE_START]
    return materialize(db,feed,"value",jobs,valuation_sheet,report,stop)


def pieces(db,keys,suffix):
    for key in keys:
        data = cache.read(db,"piece:"+key+":"+suffix)
        if data:
            yield cache.read(db,key),data


def cn_restrictions(db,feed,end,report,stop,previous=None):
    from . import breadth_risk as risk
    old = previous.get("shEvents",{}) if (previous or {}).get("shVersion")==risk.SH_VERSION else {}
    events,lost = {},[]
    periods = list(risk.quarters(end,"1998-04-01"))
    for j,(a,b) in enumerate(reversed(periods)):
        if stop():
            raise InterruptedError
        report("风险公告 "+a,j,len(periods))
        key = "alerts:"+b
        page = cache.read(db,key)
        rows = page["rows"] if isinstance(page,dict) and page.get("version")==risk.SH_VERSION else None
        stored = rows is not None
        if rows is None and b in old and old[b]:
            rows = old[b]
        if rows is None:
            rows,err = history.fetch_one(lambda _:risk.notices(feed,a,b,stop),key)
            if err:
                lost.append(b)
                if len(lost)>=4:
                    break
                continue
        events[b] = rows
        if not stored:
            with db:
                cache.save(db,key,dict(version=risk.SH_VERSION,rows=rows))
    report("",len(events),len(periods))
    return events


def cn_history(db,feed,cal,members,keys,report,stop,previous=None):
    from . import breadth_risk as risk, breadth_universe as u
    end = cal["through"]
    listing = "listing:"+end
    details = cache.read(db,listing)
    if not details:
        details = u.fetch_retry(u.cn_listing,feed,members,end)
        with db:
            cache.save(db,listing,details)
    for code,(name,warning,exit_start,removed) in u.BSE_REMOVED.items():
        if removed<=end and code not in members:
            details["archive"][code] = [name,"BJ",100,""]
            details["removed"][code] = removed
    # Old listings sometimes disappear from the latest exchange downloads.
    # Dated valuation panels can still identify them on that specific day.
    sizes,observed,unmapped = {},defaultdict(list),{}
    for digit in "0123456789":
        for summary,values in pieces(db,keys,digit):
            d = summary["day"]
            sizes[d] = summary["size"]
            if summary.get("unmapped"):
                unmapped[d] = summary["unmapped"]
            for code,(name,venue,industry,_,_) in values.items():
                if code not in details["listed"]:
                    observed[code].append(d)
                if code not in members and code not in details["archive"]:
                    details["archive"][code] = [name,venue,100,industry]
    key = "names:"+end
    dates = cache.read(db,key)
    if not dates:
        dates = risk.shenzhen(feed,cal)
        if not dates[0]:
            raise ValueError("无法确认深市历史名称变更")
        with db:
            cache.save(db,key,dates)
    alerts = cn_restrictions(db,feed,end,report,stop,previous)
    periods,exits = dates
    verified = risk.load_sh_events()
    periods.update(risk.sh_periods(alerts,cal,confirmed=verified,listed=details["listed"]))
    details["shConfirmed"] = sum(d<=end for rows in verified.values() for d in rows)
    details["shVersion"] = risk.SH_VERSION
    for code,start in risk.BJ_FLAG.items():
        if start<=end:
            periods[code] = [[start,risk.FOREVER]]
    for code,(_,warning,exit_start,removed) in u.BSE_REMOVED.items():
        if warning<=end:
            periods[code] = [[warning,removed]]
        if exit_start<=end:
            exits[code] = exit_start
    exits.update({k:d for k,d in risk.EXIT.items() if d<=end})
    details.update(ipo=u.ipo_spans(details,cal),risk=periods,exits=exits,shEvents=alerts,sizes=sizes,
                   observed=dict(observed),unmapped=unmapped)
    return details


def bound_cn(record,first):
    """A reused ticker must not inherit reports or capital of a previous company."""
    if record is None or not first:
        return record
    return dict(record,
                shares=[r for r in record.get("shares",()) if min(r[:2])>=first],
                events=[r for r in record.get("events",()) if r[0]>=first],
                capitalHistory=[[d,[r for r in rows if min(r[:2])>=first],[e for e in events if e[0]>=first]]
                                for d,rows,events in record.get("capitalHistory",()) if d>=first],
                caps={d:v for d,v in record["caps"].items() if d>=first},
                quoted={d:v for d,v in record.get("quoted",{}).items() if d>=first},
                **{key:[r for r in record[key] if min(r["end"],r["notice"])>=first]
                   for key in facts._TABLES})


def carry_capital(record,previous,cutoff,captured,signals,has_events):
    """Freeze published month values (including holes) and version later capital revisions."""
    for key in ("caps","quoted"):
        old = previous.get(key,{})
        record[key] = ({d:v for d,v in old.items() if d<=cutoff and d in signals} |
                       {d:v for d,v in record[key].items() if d>cutoff})
    # A report with a later announcement, or an ex-day still to come, is a
    # normal addition. Only a change to information already visible on the
    # old tape needs a new revision. Preserve the actual disclosure dates.
    def past(row):
        return row[0]<=cutoff and row[1]<cutoff

    shares,events = record["shares"],record["events"]
    before = sorted([r for r in previous.get("shares",()) if past(r)]+[r for r in shares if not past(r)])
    prior_events = events
    if has_events:
        prior_events = sorted([r for r in previous.get("events",()) if r[0]<=cutoff]+
                              [r for r in events if r[0]>cutoff])
    versions = list(previous.get("capitalHistory",()))
    if shares!=before or events!=prior_events:
        # Keep the state before the first correction observed on any given day.
        if not versions or versions[-1][0]<captured:
            versions.append([captured,before,prior_events])
    if versions:
        record["capitalHistory"] = versions


def cn_pack(db,inputs,members,cal,queries,progress,stop,*,prior=None):
    """Transpose bounded slices. No panel of millions of dicts is kept in RAM."""
    from . import quotes
    end = cal["through"]
    old = cache.read(prior,"status") if prior is not None else None
    if old and old.get("version")!=2:
        old = None
    captured = max(end,quotes.now().date().isoformat())
    signals = set(cal.get("signals",()))
    has_events = bool(old and (cache.read(prior,"facts") or {}).get("events"))
    roster = cache.read(db,"history") or {}
    firsts = roster.get("listed",{})
    previous_firsts = (cache.read(prior,"history") or {}).get("listed",{}) if old else {}
    conflicts = set(roster.get("conflicts",()))
    companies = reports = 0
    for digit in "0123456789":
        if stop():
            raise InterruptedError
        progress(int(digit),10)
        stocks = {k:dict(caps={},shares=[],flows=[],balance=[],quoted={},events=[])
                  for k in members if k.endswith(digit)}
        for summary,rows in pieces(inputs,queries,digit):
            for code,data in rows.items():
                record = stocks.get(code)
                if record is None:
                    continue
                if "day" in summary:
                    day = summary["day"]
                    _,_,_,price,ratios = data
                    record["caps"][day] = price
                    if price and any(r is not None for r in ratios):
                        record["quoted"][day] = ratios
                elif summary["kind"]=="cdr":
                    for key,items in data.items():
                        if not record[key]:
                            record[key].extend(items)
                elif summary["kind"] in ("shares","events"):
                    record[summary["kind"]].extend(data)
                else:
                    kind = summary["kind"]
                    row = dict(zip(facts._TABLES[kind],data,strict=True))
                    record[kind].append(row)
        if old:
            prior_rows = facts.grouped(prior,"cn",stocks)
        else:
            prior_rows = ((k,None) for k in stocks)
        for code,previous in prior_rows:
            first = firsts.get(code)
            if old and previous_firsts.get(code)!=first:
                previous = None
            if code in conflicts:
                stocks[code] = bound_cn(stocks[code],first or "9999")
                previous = bound_cn(previous,first or "9999")
            record = stocks[code]
            record["shares"].sort()
            record["events"].sort()
            if previous:
                carry_capital(record,previous,old["through"],captured,signals,has_events)
            for kind in facts._TABLES:
                reports += len(record[kind])
                record[kind].sort(key=lambda r:r["end"])
                if previous:
                    record[kind] = fm.merge_versions(previous[kind],record[kind],captured,old["through"])
            companies += bool(record["flows"] and record["balance"])
        with db:
            for key,data in facts.group_cn(stocks).items():
                cache.save(db,key,data)
    if companies<.75*len(members):
        raise ValueError("可核对财务报表的公司过少")
    summary = dict(through=end,companies=companies,region="cn",reports=reports,cdr=cdr_codes(members),events=True,
                   fetched=quotes.now().isoformat(timespec="seconds"))
    with db:
        cache.save(db,"facts",summary)
    return summary


def hk_pack(db,inputs,members,cal,filings,news,progress,stop,*,current=None,history=None,previous=None):
    from . import breadth_hk_statements as statements, quotes
    current = members if current is None else current
    listed = (history or {}).get("listed",{})
    removed = (history or {}).get("removed",{})
    ambiguous = set((history or {}).get("ambiguous",()))
    reports = defaultdict(dict)
    for digit in "0123456789":
        for _,entries in pieces(inputs,filings,digit):
            for code,periods in entries.items():
                if code not in members or code in ambiguous:
                    continue
                for end,pack in periods.items():
                    if not listed.get(code,"")<=end<removed.get(code,"9999"):
                        continue
                    start,kind,*numbers = pack
                    shares = dict(zip([*hk.FIELDS,"sales","profit"],numbers,strict=True))
                    values = {}
                    for name in hk.FIELDS:
                        x = shares[name]
                        if x is None or name in ("growth","salesgrowth") or name in ("current","debt") and x<0:
                            continue
                        values[name] = x if name=="current" else x/100
                    reports[code][end] = dict(end=end,begin=start,kind=kind,values=values,
                                              comparison=numbers[-4:])
    if history is not None:
        statements.supplement(inputs,history,reports)
    for i,key in enumerate(news):
        if stop():
            raise InterruptedError
        if i%24==0:
            progress(i,len(news))
        cat = int(key.split(":")[2])
        for code,d,title,path in cache.read(inputs,key):
            if key.startswith("inactive:") and code in current:
                continue
            if not listed.get(code,"")<=d<removed.get(code,"9999"):
                continue
            earliest = (dt.date.fromisoformat(d)-dt.timedelta(days=215)).isoformat()
            for end,row in reports.get(code,{}).items():
                if not earliest<=end<d or d>=row.get("notice","9999"):
                    continue
                hk.link(row,d,cat,title,path,code)
    from .breadth_hk_history import same_issues
    old = cache.read(previous,"status") if previous is not None else None
    keep = (same_issues(cache.read(previous,"history"),history)
            if old and old.get("format")==2 and history else set())
    captured = quotes.now().date().isoformat()
    count = matched = active = revisions = derived = 0
    with db:
        # Rebuild the staging set atomically. A rejected filing must not
        # survive solely because an earlier interrupted pass matched it.
        db.execute("DELETE FROM items WHERE key GLOB 'f[0-9]*'")
        for code in sorted((keep | reports.keys()) & members.keys()):
            if stop():
                raise InterruptedError
            periods = reports.get(code,{})
            records = []
            for end,r in sorted(periods.items()):
                if not hk.finalize(r):
                    continue
                prior = periods.get(str(int(end[:4])-1)+end[4:])
                statements.return_on_equity(periods,r)
                if r.get("source")=="statements" and r["values"]:
                    derived += 1
                if (prior and prior["kind"]==r["kind"] and prior.get("notice","9999")<r["notice"]
                        and prior.get("basis")==r.get("basis") and prior.get("begin") and r.get("begin")
                        and prior["begin"][4:]==r["begin"][4:]):
                    for j,key in enumerate(("salesgrowth","growth")):
                        base = prior["comparison"][j+2]
                        value = r["comparison"][j]
                        if base and base>0 and value is not None:
                            r["values"][key] = value/100
                records.append({k:v for k,v in r.items() if k not in ("comparison","basis","equity")} |
                               ({"kind":"报告期重叠","values":{}} if isinstance(r["kind"],list) else {}))
            if code in keep:
                prior_reports = cache.read(previous,"f"+code) or []
                records = fm.merge_versions(prior_reports,records,captured,old["through"])
                revisions += sum(bool(item.get("seen")) for item in records)
            if records:
                cache.save(db,"f"+code,records)
                count += len(records)
                matched += 1
                active += int(code in current)
        if active<.55*len(current):
            raise ValueError("港股财报公告匹配不足")
        summary = dict(through=cal["through"],companies=matched,current=active,region="hk",reports=count,revisions=revisions,
                       delistedReleases=matched-active,statementReports=derived,releaseVersion=hk.RELEASE_VERSION,
                       fetched=quotes.now().isoformat(timespec="seconds"))
        cache.save(db,"facts",summary)
    return summary
