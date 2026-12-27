"""Quarterly statements and checked capitalization at decision closes.

The source publishes the current copy. Keep successive observed versions and
carry their dates, not a time series of backfilled vendor multiples.
"""
from __future__ import annotations

import argparse
from bisect import bisect_right
from collections import defaultdict
import datetime as dt
from functools import lru_cache
import gzip
import json
import math
import threading
import time
import zlib
from urllib.parse import urlencode

from . import financials, market, quotes, storage, themes, valuation
from .indicators import FIRST
from .paths import FUNDAMENTALS, LOCAL, checked_file, ensure_directory

LIMIT = 3 * 1024**2
MAX_RAW = 20 * 1024**2
MAIN = "RPT_F10_FINANCE_MAINFINADATA"
CAPS = "RPT_VALUEANALYSIS_DET"
FLOW = dict(profit="PARENTNETPROFIT", clean="KCFJCXSYJLR", revenue="TOTALOPERATEREVE",
            cash="NETCASH_OPERATE_PK", roe="ROEJQ", gross="XSMLL", margin="XSJLL")
BAL = dict(assets="TOTAL_ASSETS", liabilities="TOTAL_LIABILITIES")
GENERAL = dict(liquid="MONETARYFUNDS", current="TOTAL_CURRENT_ASSETS", due="TOTAL_CURRENT_LIAB")
BASE_COLUMNS = ["SECUCODE","REPORT_DATE","NOTICE_DATE","UPDATE_DATE","ORG_TYPE","CURRENCY"]
QUARTERS = ("03-31","06-30","09-30","12-31")
_INVALID = "财报与市值缓存格式异常，请重新同步"


def universe():
    return sorted(set(market.universe()) | {r["code"] for group in themes.watchlists().values() for r in group})


def calendar():
    db = market.connect()
    try:
        db.execute("BEGIN")
        end = market.history_end(db)
        days = [r[0] for r in market.get(db, "hs300") if FIRST <= r[0] <= end]
    finally:
        db.close()
    if not days or days[-1] != end:
        raise ValueError("日线与交易日历未对齐，请先更新日线")
    return [d for d, n in zip(days, days[1:]) if d[:7] != n[:7]] + [days[-1]]


def report_dates(end):
    return [f"{y}-{q}" for y in range(int(FIRST[:4])-2, int(end[:4])+1)
            for q in QUARTERS if f"{y}-{q}" <= end]


def date(raw):
    if not isinstance(raw,str) or (len(raw) != 10 and raw[10:] != " 00:00:00"):
        return None
    day = financials._date(raw)
    return day if day and day == raw[:10] else None


def ticker(code):
    return code + (".SH" if code.startswith("6") else ".SZ")


def _chunks(seq, size):
    for i in range(0,len(seq),size):
        yield seq[i:i+size]


def batches(codes, dates):
    # Limit both URL length and the number of matching rows. No silent truncation.
    for block in _chunks(dates, 54):
        for group in _chunks(codes, min(20, 480//len(block))):
            if group:
                yield group, block


def _query(name, columns, codes, dates):
    stamp = "TRADE_DATE" if name == CAPS else "REPORT_DATE"
    symbols = {ticker(code) for code in codes}
    condition = '(SECUCODE in (' + ','.join('"'+t+'"' for t in sorted(symbols)) + '))'
    condition += '('+stamp+' in (' + ','.join("'"+d+"'" for d in dates) + '))'
    query = urlencode(dict(reportName=name, columns=",".join(columns), filter=condition,
                           sortColumns=stamp, sortTypes="-1", pageSize=500, pageNumber=1,
                           source="WEB", client="WEB"))
    raw = quotes.fetch(financials.BASE+query, timeout=8, compressed=True,
                       referer="https://emweb.eastmoney.com/")
    doc = json.loads(raw)
    result = doc.get("result") if isinstance(doc,dict) and doc.get("success") is True else None
    rows = result.get("data") if isinstance(result,dict) else None
    if not isinstance(rows,list) or result.get("count") != len(rows) or len(rows)>500:
        raise ValueError("来源未完整返回本批财务数据")
    seen = set()
    for r in rows:
        if (not isinstance(r,dict) or r.get("SECUCODE") not in symbols
                or date(r.get(stamp)) not in dates):
            raise ValueError("来源返回了其他证券或日期")
        key = r["SECUCODE"], date(r[stamp])
        if key in seen:
            raise ValueError("来源同一证券同一期有多份数据，暂停更新")
        seen.add(key)
    return rows


def _statement(raw, org, today, balance):
    end, notice, updated = (date(raw.get(k)) for k in ("REPORT_DATE","NOTICE_DATE","UPDATE_DATE"))
    if (not end or end[5:] not in QUARTERS or not notice or not end<=notice<=today
            or raw.get("ORG_TYPE")!=org):
        return None
    row = dict(end=end, notice=notice, updated=updated if updated and updated<=today else None)
    # A broken / foreign-currency statement is a barrier, not permission to
    # silently reuse the previous quarter or substitute an issuer's parent accounts.
    if raw.get("CURRENCY")!="CNY":
        return row
    if balance:
        spec = BAL | (GENERAL if org=="通用" else {})
        equity = valuation._equity(raw)
        if equity:
            row["book"] = equity["equity"]
    else:
        spec = FLOW
    row.update({key:financials._amount(raw.get(field)) for key,field in spec.items()})
    return row


def _cap(raw):
    p, shares, amount = (financials._amount(raw.get(k)) for k in
                         ("CLOSE_PRICE","TOTAL_SHARES","TOTAL_MARKET_CAP"))
    if all(v is not None and v>0 for v in (p,shares,amount)) and math.isclose(
            p*shares, amount, abs_tol=1, rel_tol=1e-5):
        return [p, amount]
    return None


def share_history(code):
    """Inactive listings may disappear from the valuation feed. Respect both dates."""
    query = urlencode(dict(reportName="RPT_F10_EH_EQUITY",columns="SECUCODE,END_DATE,NOTICE_DATE,TOTAL_SHARES",
                           filter=f'(SECUCODE="{ticker(code)}")',sortColumns="END_DATE",sortTypes="-1",
                           pageSize=500,pageNumber=1,source="WEB",client="WEB"))
    result = json.loads(quotes.fetch(financials.BASE+query,timeout=8,compressed=True,
                                     referer="https://emweb.eastmoney.com/")).get("result") or {}
    rows = result.get("data")
    if not isinstance(rows,list) or len(rows)!=result.get("count"):
        raise ValueError("无法取得完整的历史股本记录")
    items = set()
    for row in rows:
        end = date(row.get("END_DATE"))
        notice = date(row.get("NOTICE_DATE"))
        n = financials._amount(row.get("TOTAL_SHARES"))
        if row.get("SECUCODE")!=ticker(code):
            raise ValueError("股本历史与证券代码不符")
        if end and notice and n and n>0:
            items.add((end,notice,n))
    return [list(r) for r in sorted(items)]


def inactive_shares(stocks, previous):
    for k,s in stocks.items():
        if not s["caps"]:
            s["shares"] = previous.get(k,{}).get("shares") or share_history(k)


def capital_evidence(record, day, close):
    pair = record["caps"].get(day)
    if pair:
        if math.isclose(pair[0],close,abs_tol=.0001):
            return pair[1],None,None
        return None,None,"总市值未核对"
    shares,resets = record.get("shares",()),record.get("resets",())
    for seen,prior,earlier in record.get("capitalAsOf",()):
        if day<=seen:
            shares,resets = prior,earlier
            break
    known = [(end,notice,n) for end,notice,n in shares
             if end<=day and notice<day]
    if not known:
        return None,None,"总市值未核对"
    end,notice,n = max(known)
    pos = bisect_right(resets,day)
    if pos and end<resets[pos-1]:
        return None,None,"除权后股本尚未核实"
    if any(x!=n for e,d,x in known if (e,d)==(end,notice)):
        return None,None,"总市值未核对"
    return close*n,dict(date=end,notice=notice,shares=n),None


def capital(record, day, close):
    return capital_evidence(record,day,close)[:2]


def merge_versions(old, rows, today, previous_cutoff=None):
    """Never infer that an unannounced correction was visible in the past."""
    by_end = defaultdict(list)
    for prior in old:
        by_end[prior["end"]].append(prior)
    for row in rows:
        prior = by_end[row["end"]]
        if prior:
            newest = prior[-1]
            same = {k:v for k,v in newest.items() if k!="seen"} == row
            if same:
                continue
            # A revised version observed after the first local capture is usable
            # no earlier than the date we actually saw it.
            row = dict(row, seen=today)
            if newest.get("seen")==today:
                prior.pop()
        elif previous_cutoff and row['notice']<=previous_cutoff:
            # A gap filled much later must not change prior strict snapshots.
            row = dict(row, seen=today)
        prior.append(row)
    return [r for d,versions in sorted(by_end.items()) for r in versions]


def _valid_number(v):
    return type(v) in (int,float) and abs(v)<1e20 and math.isfinite(v)


def _validate(doc):
    if not isinstance(doc,dict) or doc.get("format")!=1 or not date(doc.get("end")):
        raise ValueError(_INVALID)
    if not isinstance(doc.get("fetched"),str) or not date(doc["fetched"][:10]):
        raise ValueError(_INVALID)
    if len(doc["end"])!=10 or doc["end"]>doc["fetched"][:10]:
        raise ValueError(_INVALID)
    stocks = doc.get("stocks")
    if not isinstance(stocks,dict) or not stocks or len(stocks)>600:
        raise ValueError(_INVALID)
    for code,s in stocks.items():
        if not financials.valid(code) or len(code)!=6 or not isinstance(s,dict):
            raise ValueError(_INVALID)
        shares = s.get("shares",[])
        if not isinstance(shares,list) or any(not isinstance(r,list) or len(r)!=3 or not date(r[0]) or
                not date(r[1]) or not _valid_number(r[2]) or r[2]<=0 for r in shares):
            raise ValueError(_INVALID)
        caps = s.get("caps")
        if not isinstance(caps,dict):
            raise ValueError(_INVALID)
        for day,pair in caps.items():
            if (not date(day) or len(day)!=10 or day>doc["end"] or not isinstance(pair,list) or len(pair)!=2
                    or not all(_valid_number(x) and x>0 for x in pair)):
                raise ValueError(_INVALID)
        for name in ("balance","flows"):
            if not isinstance(s.get(name),list):
                raise ValueError(_INVALID)
            last = {}
            for r in s[name]:
                if not isinstance(r,dict) or not date(r.get("end")) or not date(r.get("notice")):
                    raise ValueError(_INVALID)
                if not r["end"]<=r["notice"]<=doc["fetched"][:10] or r["end"][5:] not in QUARTERS:
                    raise ValueError(_INVALID)
                key = r["end"]
                if key in last and (not r.get("seen") or r["seen"]<=last[key]):
                    raise ValueError(_INVALID)
                last[key] = r.get("seen") or ""
                for k,v in r.items():
                    if v is None:
                        continue
                    if k in ("notice","updated","seen","end"):
                        if not date(v) or len(v)!=10 or v>doc["fetched"][:10]:
                            raise ValueError(_INVALID)
                    elif not _valid_number(v):
                        raise ValueError(_INVALID)
    return doc


@lru_cache(maxsize=1)
def _read(path, stamp, size):
    if not 0<size<=LIMIT:
        raise ValueError(_INVALID)
    try:
        with gzip.open(path,"rb") as src:
            data = src.read(MAX_RAW+1)
    except (zlib.error,EOFError,gzip.BadGzipFile) as exc:
        raise ValueError(_INVALID) from exc
    if len(data)>MAX_RAW:
        raise ValueError(_INVALID)
    return _validate(json.loads(data))


def load():
    path = checked_file(FUNDAMENTALS)
    if not path.is_file():
        raise ValueError("请先同步财报与月末市值")
    info = path.stat()
    return _read(path,info.st_mtime_ns,info.st_size)


def summary(doc, size):
    stocks = doc["stocks"]
    return dict(ready=True,end=doc["end"],fetched=doc["fetched"],size=size,
                stocks=len(stocks),balances=sum(bool(s["balance"]) for s in stocks.values()),
                financials=sum(bool(s["flows"]) for s in stocks.values()),
                caps=sum(doc["end"] in s["caps"] for s in stocks.values()))


def available():
    try:
        return summary(load(),FUNDAMENTALS.stat().st_size)
    except (ValueError,OSError,EOFError,OverflowError,RecursionError):
        return dict(ready=False)

def collect(codes, sessions, old=None, progress=lambda *a:None):
    end = sessions[-1]
    stamp = quotes.now().isoformat(timespec="seconds")
    today = stamp[:10]
    dates = report_dates(end)
    previous = old.get("stocks",{}) if old else {}
    stocks = {code:dict(balance=[],flows=[],caps={}) for code in codes}
    sectors = defaultdict(list)

    def read(name,columns,stocks_in,dates_in,start,width,label):
        blocks = list(batches(stocks_in, dates_in))
        for i,(group,periods) in enumerate(blocks):
            progress(label,start+int(width*i/len(blocks)))
            for trial in range(2):
                try:
                    rows = _query(name,columns,group,periods)
                    break
                except (OSError,ValueError):
                    if trial:
                        raise
                    time.sleep(.5)
            for raw in rows:
                yield raw["SECUCODE"][:6],raw
            time.sleep(.08)

    grouped = defaultdict(list)
    for code,raw in read(MAIN,BASE_COLUMNS+list(FLOW.values()),codes,dates,0,30,"读取季度利润与现金流"):
        org = raw.get("ORG_TYPE")
        if org not in valuation.BALANCE_TYPES:
            continue
        r = _statement(raw, org, today, False)
        if r:
            stocks[code]["flows"].append(r)
            grouped[code].append((r["end"],org))
    for code,values in grouped.items():
        sectors[max(values)[1]].append(code)
    done = 0
    for org,group in sectors.items():
        columns = valuation.BALANCE_COLUMNS + list(BAL.values())
        if org=="通用":
            columns += list(GENERAL.values())
        name = "RPT_F10_FINANCE_"+valuation.BALANCE_TYPES[org]+"BALANCE"
        for code,raw in read(name,columns,sorted(group),dates,30+30*done//len(codes),
                             30*len(group)//len(codes),"核对普通股净资产与负债"):
            r = _statement(raw,org,today,True)
            if r:
                stocks[code]["balance"].append(r)
        done += len(group)

    columns = ["SECUCODE","TRADE_DATE","CLOSE_PRICE","TOTAL_SHARES","TOTAL_MARKET_CAP"]
    # Completed decision dates are frozen. Refresh the current cutoff and any
    # newly completed month, keeping just one non-month-end cross-section.
    existing = old.get("end") if old else None
    retained = {d for d in sessions if existing and d<existing and set(stocks)==set(previous)}
    for code,s in stocks.items():
        prev = previous.get(code,{})
        s["caps"] = {d:v for d,v in prev.get("caps",{}).items() if d in retained}
        for key in ("flows","balance"):
            s[key] = merge_versions(prev.get(key,[]),s[key],today,old['fetched'][:10] if prev else None)
    for code,raw in read(CAPS,columns,codes,[d for d in sessions if d not in retained],
                         60,38,"核对月末价格与总股本"):
        day = date(raw["TRADE_DATE"])
        cap = _cap(raw)
        if cap:
            stocks[code]["caps"][day] = cap
    inactive_shares(stocks,previous)
    progress("检查覆盖率",98)
    doc = _validate(dict(format=1,fetched=stamp,end=end,stocks=stocks))
    counts = summary(doc,0)
    # Reject a truncated feed instead of changing the sample silently.
    if (min(len(grouped),counts["financials"],counts["balances"],counts["caps"]) < .8*len(codes)
            or any(sum(day in s["caps"] for s in stocks.values())<.5*len(codes) for day in sessions)):
        raise ValueError("来源样本缺失过多，保留上次完整数据")
    return doc


def refresh(progress=lambda *a:None):
    sessions = calendar()
    if not available()["ready"] and FUNDAMENTALS.exists():
        raise ValueError("原财报文件无法核对，请先备份并移开损坏的文件")
    old = load() if FUNDAMENTALS.exists() else None
    doc = collect(universe(),sessions,old,progress)
    return save(doc)


def save(doc):
    raw = json.dumps(_validate(doc),ensure_ascii=False,separators=(",",":"),allow_nan=False).encode()
    data = gzip.compress(raw,compresslevel=6,mtime=0)
    if len(raw)>MAX_RAW or len(data)>LIMIT:
        raise ValueError("财报缓存超过 3 MiB，已保留原数据")
    if market.history_end()!=doc["end"]:
        raise ValueError("日线已更新，请重新同步")
    ensure_directory(LOCAL)
    storage.save_bytes(FUNDAMENTALS,data)
    _read.cache_clear()
    return summary(doc,len(data))


class Update:
    """One explicit user-requested sync. Existing data remains readable until commit."""
    def __init__(self):
        self.lock = threading.Lock()
        self.job = dict(running=False)
        self.last = -60.

    def status(self):
        with self.lock:
            return dict(self.job,**available())

    def _progress(self,label,pct):
        with self.lock:
            self.job.update(label=label,progress=pct)

    def _run(self):
        result = dict(error="同步中断，已保留原数据")
        try:
            refresh(self._progress)
            result = dict(progress=100,label="同步完成")
        except (ValueError,OSError,RuntimeError,ArithmeticError,LookupError,TypeError,EOFError):
            result = dict(error="财务数据未能完整核对，未替换原缓存。请检查来源和剩余空间后重试。")
        finally:
            with self.lock:
                self.job = dict(running=False,**result)

    def start(self):
        with self.lock:
            if not self.job["running"] and time.monotonic()-self.last>=30:
                self.last = time.monotonic()
                self.job = dict(running=True,progress=0,label="准备交易日历")
                threading.Thread(target=self._run,daemon=True).start()
        return self.status()


update = Update()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sync",action="store_true",help="手动同步公开报告与月末市值")
    args=parser.parse_args()
    print(refresh() if args.sync else available())


if __name__=="__main__":
    main()
