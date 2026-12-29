"""Small, optional index of implemented A-share distributions. No estimates from price gaps."""
from __future__ import annotations

import datetime as dt
from functools import lru_cache
import gzip
import json
import math
import os
import re
import shutil
import tempfile
import time
import zlib
import urllib.parse

from .market import ASOF,DB,connect,get,history_end,membership
from .paths import ACTIONS,LOCAL,checked_file,ensure_directory
from .quotes import fetch,normalize
from .storage import MIN_FREE

FILE=ACTIONS
COLUMNS=("SECURITY_CODE,EX_DIVIDEND_DATE,EQUITY_RECORD_DATE,NOTICE_DATE,REPORT_DATE,"
         "PRETAX_BONUS_RMB,BONUS_RATIO,IT_RATIO,BONUS_IT_RATIO,ASSIGN_PROGRESS")
START="2021-01-01"
CAP=512*1024


def date_of(text):
    try:
        return dt.date.fromisoformat(str(text)).isoformat()
    except ValueError:
        return None


def supplements(code,gaps):
    """Fill missing dates only. Never overwrite a distribution from the main source."""
    if not gaps or not re.fullmatch(r"[036]\d{5}|920\d{3}",code):
        return []
    url=f"https://vip.stock.finance.sina.com.cn/corp/go.php/vISSUE_ShareBonus/stockid/{code}.phtml"
    s=fetch(url).decode("gb18030","replace")
    found={}
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>",s,re.S|re.I):
        cells=" ".join(re.sub("<[^>]*>"," ",row).split()).split()
        if len(cells)<7 or not date_of(cells[0]):
            continue
        event=None
        if cells[4]=="实施" and cells[5] in gaps:
            try:
                event=event_of(dict(ASSIGN_PROGRESS="实施分配",NOTICE_DATE=cells[0],
                    BONUS_RATIO=cells[1],IT_RATIO=cells[2],PRETAX_BONUS_RMB=cells[3],
                    EX_DIVIDEND_DATE=cells[5],EQUITY_RECORD_DATE=cells[6]))
            except (ValueError,OverflowError):
                continue
        elif (len(cells)>=10 and cells[4] in gaps and date_of(cells[5])
              and cells[0]<=cells[5]<=cells[4] and all(re.fullmatch(r"\d{1,6}(?:\.\d{1,8})?",v)
                                                        and float(v)>0 for v in cells[1:3])):
            event=dict(date=cells[4],record=cells[5],announced=cells[0],kind="权",
                       text=f"10配{cells[1]}股 · 配股价 {cells[2]} 元",report=None)
        if event:
            event["source"]="sina"
            found.setdefault(event["date"],[]).append(event)
    return [events[0] for events in found.values() if len(events)==1]


def align_dates(prices,events,*,precision=2):
    """Map a distribution during suspension to the next bar, retaining its legal date."""
    pending=iter(sorted(events,key=lambda e:e["date"]))
    event=next(pending,None)
    result=[]
    previous=None
    for day,close,ref in prices:
        marked=len(result)
        pair=(previous,ref) if all(isinstance(v,(int,float)) and math.isfinite(v) and v>0
                                   for v in (previous,ref)) else None
        while event and event["date"]<=day:
            if previous or event["date"]==day:
                label=dict(event)
                if event["date"]!=day:
                    label["at"]=day
                if pair:
                    label.update(previousClose=previous,reference=ref)
                result.append(label)
            event=next(pending,None)
        if len(result)-marked>1:
            for label in result[marked:]:
                label["combined"]=True
        if pair and len(result)==marked and abs(previous-ref)>=.5*10**(-precision):
            text=f"参考价 {previous:.{precision}f} → {ref:.{precision}f}"
            result.append(dict(date=day,kind="参",text=text))
        previous=close
    return result


def fill_gaps(stocks,end=ASOF):
    if not DB.is_file():
        return False
    db=connect()
    complete=True
    try:
        for code,events in stocks.items():
            try:
                rows=get(db,code)
            except KeyError:
                complete=False
                continue
            dates=align_dates(((r[0],r[2],r[5]) for r in rows if r[0]<=end),events)
            gaps={e["date"] for e in dates if e["kind"]=="参"}
            if not gaps:
                continue
            time.sleep(.6)
            try:
                extra=supplements(code,gaps)
            except (ValueError,OSError):
                complete=False
                continue
            if gaps-{e["date"] for e in extra}:
                complete=False
            events.extend(extra)
            events.sort(key=lambda e:e["date"])
    finally:
        db.close()
    return complete


def event_of(item):
    if item.get("ASSIGN_PROGRESS")!="实施分配":
        return None
    ex,record,notice,report=(date_of(str(item.get(k))[:10]) for k in
        ("EX_DIVIDEND_DATE","EQUITY_RECORD_DATE","NOTICE_DATE","REPORT_DATE"))
    if not ex or record and record>ex or notice and notice>ex:
        return None
    cash,bonus,transfer,total=(float(item.get(k) or 0) for k in
        ("PRETAX_BONUS_RMB","BONUS_RATIO","IT_RATIO","BONUS_IT_RATIO"))
    if not all(math.isfinite(n) and n>=0 for n in (cash,bonus,transfer,total)):
        return None
    if total and not math.isclose(total,bonus+transfer):
        return None
    text="10"
    if bonus:
        text+=f"送{bonus:.10g}股"
    if transfer:
        text+=f"转{transfer:.10g}股"
    if cash:
        text+=f"派{cash:.10g}元"
    if len(text)==2:
        return None
    return dict(date=ex,kind="权" if bonus or transfer else "息",text=text,
                record=record,announced=notice,report=report)


def same_day(events):
    """Separate different reporting periods even when implemented on one ex-date."""
    if len(events)==1:
        return events[0]
    events=sorted(events,key=lambda r:r["report"] or "")
    descriptions=[(r["report"][:7]+"  " if r["report"] else "")+r["text"] for r in events]
    return dict(date=events[0]["date"],kind="权" if any(e["kind"]=="权" for e in events) else "息",
                text=" / ".join(descriptions),report=None,
                record=events[0]["record"] if len({e["record"] for e in events})==1 else None,
                announced=events[0]["announced"] if len({e["announced"] for e in events})==1 else None)


def query(codes,end,start=START):
    if (not codes or not all(re.fullmatch(r"[036]\d{5}|920\d{3}",c) for c in codes)
            or not date_of(start) or not date_of(end) or not "1990-01-01"<=start<=end):
        raise ValueError("无效的分红查询条件")
    symbols=",".join(f'"{c}"' for c in codes)
    f=(f"(SECURITY_CODE in ({symbols}))(EX_DIVIDEND_DATE>='{start}')"
       f"(EX_DIVIDEND_DATE<='{end}')")
    params=dict(reportName="RPT_SHAREBONUS_DET",columns=COLUMNS,filter=f,
                sortColumns="EX_DIVIDEND_DATE,SECURITY_CODE",sortTypes="-1,1",
                pageSize=500,source="WEB",client="WEB")
    results={code:{} for code in codes}
    count=0
    for page in range(1,11):
        params["pageNumber"]=page
        url="https://datacenter-web.eastmoney.com/api/data/v1/get?"+urllib.parse.urlencode(params)
        obj=json.loads(fetch(url))
        data=obj.get("result")
        if not data and obj.get("code")==9201 and page==1:
            return {code:[] for code in codes}
        if not obj.get("success") or not isinstance(data,dict):
            raise ValueError("分红送转数据源暂不可用")
        for row in data["data"]:
            count+=1
            event=event_of(row)
            if not event:
                continue
            code=row["SECURITY_CODE"]
            if code not in results or not start<=event["date"]<=end:
                raise ValueError("分红记录超出查询范围")
            dated=results[code].setdefault(event["date"],{})
            if event["report"] in dated and dated[event["report"]]!=event:
                raise ValueError("同期分红记录有冲突")
            dated[event["report"]]=event
        if page>=data["pages"]:
            if count!=data["count"]:
                raise ValueError("分红记录不完整")
            return {k:[same_day(list(events[d].values())) for d in sorted(events)] for k,events in results.items()}
    raise ValueError("分红记录超出单次读取范围")


@lru_cache(maxsize=1)
def _load(stamp):
    return read_index()


def read_index():
    if FILE.stat().st_size>CAP:
        raise ValueError("分红索引超出大小上限")
    if FILE==ACTIONS:
        checked_file(FILE)
    with gzip.open(FILE,"rb") as f:
        data=f.read(4*1024*1024+1)
    if len(data)>4*1024*1024:
        raise ValueError("分红索引展开后超过大小上限")
    obj=json.loads(data)
    if not date_of(obj["asof"]) or not isinstance(obj["stocks"],dict):
        raise ValueError("分红索引格式错误")
    return obj


def index():
    try:
        st=FILE.stat()
        return _load((st.st_mtime_ns,st.st_size))
    except (OSError,EOFError,ValueError,KeyError,TypeError,zlib.error):
        return {"asof":"","stocks":{}}


def local_events(code,end=ASOF):
    obj=index()
    events=obj["stocks"].get(code)
    return [e for e in events or () if e["date"]<=end],events is not None and obj["asof"]>=end


@lru_cache(maxsize=32)
def online(code,end,start):
    return query([code],end,start)[code]


def calendar(code,end=ASOF):
    key=normalize(code)[2:]
    data=index()
    if key not in data["stocks"]:
        return online(key,end,START)
    if end<=data["asof"]:
        return [e for e in data["stocks"][key] if e["date"]<=end]
    start=(dt.date.fromisoformat(data["asof"])+dt.timedelta(days=1)).isoformat()
    return data["stocks"][key]+online(key,end,start)


def coverage(end):
    doc=index()
    stocks=doc["stocks"]
    expected=set(membership())-{"hs300"}
    return dict(asof=doc["asof"],count=sum(len(items) for items in stocks.values() if isinstance(items,list)),
                ready=bool(doc.get("checked") and doc["asof"]>=end and expected<=stocks.keys()))


def _revision():
    try:
        st=FILE.stat()
        return st.st_mtime_ns,st.st_size
    except FileNotFoundError:
        return None


def collect():
    """Extend only to the committed daily cutoff, preserving the last verified index."""
    end=history_end()
    codes=sorted(set(membership())-{"hs300"})
    before=_revision()
    old=read_index() if before is not None else {"asof":"","stocks":{}}
    if old["asof"]>end:
        raise ValueError("分红索引日期晚于日线，已保留原索引")
    covered=all(c in old["stocks"] for c in codes)
    if old["asof"]==end and covered and (old.get("checked") or not DB.is_file()):
        return old
    stocks={c:list(old["stocks"][c]) if covered else [] for c in codes}
    start=(dt.date.fromisoformat(old["asof"])+dt.timedelta(days=1)).isoformat() if covered else START
    if start<=end:
        for i in range(0,len(codes),40):
            if i:
                time.sleep(.6)
            batch=codes[i:i+40]
            updates=query(batch,end,start)
            if set(updates)!=set(batch):
                raise ValueError("分红记录缺少部分股票，已保留原索引")
            for code,events in updates.items():
                if any(not start<=e["date"]<=end for e in events):
                    raise ValueError("分红记录日期超出更新区间")
                stocks[code].extend(events)
    if not any(stocks.values()):
        raise ValueError("没有分红记录，保留原索引")
    for events in stocks.values():
        dates=[e["date"] for e in events]
        if dates!=sorted(set(dates)) or any(not date_of(d) or d>end for d in dates):
            raise ValueError("分红日期异常，已保留原索引")
    checked=fill_gaps(stocks,end)
    if DB.is_file() and not checked:
        raise ValueError("分红记录与日线参考价未能核对完整，已保留原索引")
    obj=dict(asof=end,stocks=stocks,checked=checked)
    raw=json.dumps(obj,ensure_ascii=False,separators=(",",":")).encode()
    compressed=gzip.compress(raw,mtime=0)
    if FILE==ACTIONS:
        ensure_directory(LOCAL)
        checked_file(FILE)
    if len(compressed)>CAP or shutil.disk_usage(FILE.parent).free<MIN_FREE+CAP:
        raise RuntimeError("分红索引超出存储预算")
    with tempfile.NamedTemporaryFile(dir=FILE.parent,prefix="actions-",suffix=".tmp",delete=False) as f:
        try:
            f.write(compressed)
            f.close()
            if _revision()!=before or history_end()!=end:
                raise ValueError("日线或分红记录已更新，请重新核对")
            os.replace(f.name,FILE)
            _load.cache_clear()
            online.cache_clear()
        finally:
            if os.path.exists(f.name):
                os.unlink(f.name)
    return obj


if __name__=="__main__":
    obj=collect()
    print(obj["asof"],len(obj["stocks"]),"只股票",sum(map(len,obj["stocks"].values())),
          "条分派",FILE.stat().st_size,"字节")
