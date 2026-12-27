"""Recover delisted HK companies from statement lines, never from today's ratios.

The public indicator table drops many past issuers on withdrawal. Its income
and balance tables still carry some of them. Keep the company boundary, period,
currency and individual line items until results announcements have been linked.
"""
from __future__ import annotations

import datetime as dt
import re
import time

from . import (breadth_filings as hk, breadth_history as history, breadth_source as src,
               breadth_store as cache, financials, storage)

BALANCE = ("总资产","总负债","流动资产合计","流动负债合计","股东权益","归属于母公司股东权益")
INCOME = ("营运收入","经营收入总额","毛利","除税后溢利","股东应占溢利")
FIELDS = ["SECUCODE","ORG_CODE","CURRENCY_CODE","ACCOUNT_STANDARD","REPORT_DATE",
          "REPORT_TYPE","STD_ITEM_CODE","ITEM_NAME","AMOUNT"]
FIRST = "2006-10-29"  # 215 days before the first possible matched announcement.


def boundaries(roster):
    """Only consider one known listing, delisting and issue per code."""
    blocked = set(roster.get("ambiguous",()))
    for code in sorted(roster["archive"].keys()-blocked):
        first = roster.get("listed",{}).get(code)
        last = roster.get("removed",{}).get(code)
        issue = roster.get("issues",{}).get(code)
        if first and last and issue and first<last and last>"2007-06-01" and re.fullmatch(r"[0-9]{5}",code):
            yield code,[first,last,issue]


def query(feed,codes,table,items):
    symbols = ",".join(f'"{k}.HK"' for k in codes)
    names = ",".join(f'"{item}"' for item in items)
    clause = f"(SECUCODE in ({symbols}))(REPORT_DATE>='{FIRST}')(ITEM_NAME in ({names}))"
    columns = FIELDS + (["START_DATE","YOY_RATIO"] if table=="INCOME" else [])
    return src.east(feed,"RPT_HKF10_FN_"+table,columns,clause,
                    "SECUCODE,REPORT_DATE,REPORT_TYPE,STD_ITEM_CODE",1000,allow_empty=True)


def fetch(feed,group):
    result = {code:dict(identity=window,periods={}) for code,window in group.items()}
    for table,items in (("BALANCE",BALANCE),("INCOME",INCOME)):
        for row in query(feed,group,table,items):
            symbol,name = row["SECUCODE"],row["ITEM_NAME"]
            code = symbol[:5]
            if code not in group or symbol!=code+".HK" or name not in items:
                raise ValueError("港股报表项目与请求不符")
            first,last,_ = group[code]
            end = financials._date(row["REPORT_DATE"])
            kind = row["REPORT_TYPE"]
            if kind not in hk.CATEGORIES or not end or not first<=end<last:
                continue
            periods = result[code]["periods"]
            org = row["ORG_CODE"]
            context = [org,row["CURRENCY_CODE"],row["ACCOUNT_STANDARD"]]
            r = periods.setdefault(end,dict(context=context,kinds=[],items={}))
            if kind not in r["kinds"]:
                r["kinds"].append(kind)
            if context!=r["context"] or not all(context) or name in r["items"]:
                r["conflict"] = True
            value = financials._amount(row["AMOUNT"])
            r["items"][name] = value
            if table=="INCOME":
                start = financials._date(row["START_DATE"])
                if not start or not start<end or r.setdefault("begin",start)!=start:
                    r["conflict"] = True
                if name in ("营运收入","经营收入总额","股东应占溢利"):
                    r["items"][name+"同比"] = financials._amount(row["YOY_RATIO"])
    return result


def collect(sheets,feed,roster,report,stop):
    """Resume by issue. A change to the listing boundaries invalidates its old slice."""
    sheets.execute("PRAGMA busy_timeout=45000")
    windows = dict(boundaries(roster))
    missing = [k for k,w in windows.items() if (cache.read(sheets,"formerHK:"+k) or {}).get("identity")!=w]
    total = len(windows)
    for i in range(0,len(missing),32):
        if stop():
            raise InterruptedError
        report("",total-len(missing)+i,total)
        group = {k:windows[k] for k in missing[i:i+32]}
        for attempt in range(3):
            rows,err = history.fetch_one(lambda g:fetch(feed,g),group)
            if not err:
                break
            if attempt==2 or err not in history.TRANSIENT and not err.startswith("HTTP 5"):
                raise ValueError(f"已除牌公司报表读取不完整（{err}），已保存进度")
            time.sleep(1+attempt*2)
        storage.check_space(2*storage.MIB)
        with sheets:
            for code,data in rows.items():
                cache.save(sheets,"formerHK:"+code,data)
    report("",total,total)
    return total

def ratio(items,numerator,denominator,*,signed=False):
    a,b = items.get(numerator),items.get(denominator)
    if a is not None and (signed or a>=0) and b and b>0:
        return a/b


def statement(end,row):
    kinds = row["kinds"]
    begin = row.get("begin")
    # Even an ambiguous filing must terminate the previous report's lifetime.
    if row.get("conflict") or len(kinds)!=1:
        return dict(end=end,begin=None,kind=kinds,values={},comparison=[None]*4)
    items = row["items"]
    sales = "营运收入" if "营运收入" in items else "经营收入总额"
    equity = items.get("股东权益",items.get("归属于母公司股东权益"))
    ratios = dict(debt=ratio(items,"总负债","总资产"),current=ratio(items,"流动资产合计","流动负债合计"))
    comparison = [None]*4
    if begin and not ("营运收入" in items and "经营收入总额" in items):
        if sales=="营运收入":
            ratios["gross"] = ratio(items,"毛利",sales,signed=True)
        ratios["margin"] = ratio(items,"除税后溢利",sales,signed=True)
        comparison = [items.get(sales+"同比"),items.get("股东应占溢利同比"),
                      items.get(sales),items.get("股东应占溢利")]
    return dict(end=end,begin=begin,kind=kinds[0],values={k:v for k,v in ratios.items() if v is not None},
                comparison=comparison,basis=[*row["context"],sales],equity=equity,source="statements")


def supplement(sheets,roster,reports):
    for code,identity in boundaries(roster):
        data = cache.read(sheets,"formerHK:"+code)
        if not data or data["identity"]!=identity:
            continue
        rows = data["periods"]
        if len({r["context"][0] for r in rows.values()})!=1:
            continue
        for end,row in rows.items():
            if identity[0]<=end<identity[1] and end not in reports[code]:
                reports[code][end] = statement(end,row)


def return_on_equity(periods,current):
    """Cumulative profit over average attributable equity. Both dates must be public."""
    if not current.get("basis") or not current.get("begin"):
        return
    year_end = (dt.date.fromisoformat(current["begin"])-dt.timedelta(days=1)).isoformat()
    base = periods.get(year_end)
    if (not base or base.get("basis")!=current["basis"] or base["kind"]!="年报"
            or base.get("notice","9999")>=current["notice"]):
        return
    start,end,profit = base["equity"],current["equity"],current["comparison"][3]
    if start and start>0 and end and end>0 and profit is not None:
        current["values"]["roe"] = 2*profit/(start+end)
