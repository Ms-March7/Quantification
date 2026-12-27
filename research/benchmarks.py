"""Read-only index market data. Symbols always carry a market prefix, even in URLs."""
from __future__ import annotations

import csv
import datetime as dt
import json
import re
import time
import threading
from collections import OrderedDict
from functools import lru_cache
from urllib.error import HTTPError

from . import quotes, tape
from .paths import DATA

DAILY=("day","week","month")
_PAGE=1600
_SPAN=2230
_JOIN=6
_extend_lock=threading.Lock()
ASOF="2026-12-25"
# Keep only recent visible closes and the last few full end-of-day charts in RAM.
_sources={"cs":"中证指数","cn":"国证指数"}
_locks={source:threading.Lock() for source in _sources}
_history={source:OrderedDict() for source in _sources}
_cooldown={source:0 for source in _sources}


@lru_cache(maxsize=1)
def catalog():
    items={}
    with (DATA/"indices.csv").open(encoding="utf-8-sig",newline="") as f:
        for item in csv.DictReader(f):
            symbol=item["symbol"]
            if symbol in items or not re.fullmatch(r"(?:sh|sz|cn|bj)[0-9]{6}|cs[0-9H][0-9]{5}|hk[A-Z]{3,6}",symbol):
                raise ValueError("指数目录含重复或异常代码")
            mode={"cs":"daily","cn":"daily","hk":"hk","bj":"bj"}.get(symbol[:2],"cn")
            items[symbol]=dict(**item,mode=mode,closeOnly=symbol=="cs931723",funds=[])
    seen=set()
    with (DATA/"index-etfs.csv").open(encoding="utf-8-sig",newline="") as f:
        for row in csv.DictReader(f):
            code=row["code"]
            if code in seen or not re.fullmatch(r"[15][0-9]{5}",code) or row["symbol"] not in items:
                raise ValueError("ETF 归属或代码异常")
            seen.add(code)
            items[row["symbol"]]["funds"].append(dict(code=code,name=row["name"]))
    return items


def lookup(key):
    if not isinstance(key,str) or key not in catalog():
        raise ValueError("请从指数目录选择指数")
    return catalog()[key]


def live_symbols(keys):
    """Allow only registered tickers, never arbitrary strings in the quote URL."""
    if len(keys)>len(catalog()):
        raise ValueError("超过指数目录数量")
    return tuple(k for k in dict.fromkeys(keys) if lookup(k)["mode"]!="daily")


def board(key):
    item=lookup(key)
    live=tuple(k for k,r in catalog().items() if r["mode"]!="daily")
    # Only request funds of the selected benchmark, sharing one connection with the strip.
    return quotes.snapshot([e["code"] for e in item["funds"]],partial=True,indices=live)


def release():
    _daily.cache_clear()
    _older_page.cache_clear()
    _intraday.cache_clear()
    for source,lock in _locks.items():
        with lock:
            _history[source].clear()


def _csi(symbol,end,days=_SPAN):
    # The first point in this API can be the previous close carried to the requested start date.
    start=end-dt.timedelta(days=days)
    url=("https://www.csindex.com.cn/csindex-home/perf/index-perf?indexCode="+symbol[2:]+
         "&startDate="+start.strftime("%Y%m%d")+"&endDate="+end.strftime("%Y%m%d"))
    try:
        blob=quotes.fetch(url,timeout=5,compressed=True)
    except (TimeoutError,ConnectionResetError):
        blob=quotes.fetch(url,timeout=8,compressed=True)
    obj=json.loads(blob)
    if str(obj["code"])!="200" or not obj.get("data"):
        raise ValueError("暂无中证指数日线")
    records=[]
    close_only=lookup(symbol)["closeOnly"]
    for r in obj["data"]:
        if r["indexCode"]!=symbol[2:]:
            raise ValueError("中证指数代码不符")
        day=dt.datetime.strptime(r["tradeDate"],"%Y%m%d").date()
        if day<=start or day.weekday()>=5 or r.get("close") is None:
            continue
        if not close_only and any(r.get(k) is None for k in ("open","high","low")):
            continue
        if day>end:
            raise ValueError("指数交易日期异常")
        if r["close"]<=0 or not close_only and min(r["open"],r["low"])<=0:
            continue
        volume,amount=r.get("tradingVol"),r.get("tradingValue")
        if not volume or not amount:
            continue
        records.append([day.isoformat(),r.get("open"),r["close"],r.get("high"),r.get("low"),
                        quotes.number(volume)/100,{},None,quotes.number(amount)*10000])
    return records


def _cni(symbol,end,days=_SPAN):
    # CNI reports volume in millions of shares and turnover in CNY 100 million.
    start=end-dt.timedelta(days=days)
    url=("https://hq.cnindex.com.cn/market/market/getIndexDailyDataWithDataFormat?indexCode="+symbol[2:]+
         f"&startDate={start.isoformat()}&endDate={end.isoformat()}&frequency=day")
    result=json.loads(quotes.fetch(url,timeout=7,compressed=True))["data"]
    if result["indexCode"]!=symbol[2:]:
        raise ValueError("国证指数代码不符")
    cols=result["item"]
    records=[]
    for values in result["data"]:
        r=dict(zip(cols,values))
        day=dt.date.fromisoformat(r["timestamp"])
        if not start<=day<=end or day.weekday()>=5:
            continue
        if any(r.get(k) is None for k in ("open","high","low","close","amount","volume")):
            continue
        if not r["volume"] or not r["amount"]:
            continue
        records.append([day.isoformat(),r["open"],r["close"],r["high"],r["low"],
                        quotes.number(r["volume"])*10000,{},None,quotes.number(r["amount"])*10000])
    return sorted(records,key=lambda row:row[0])


def _daily_rows(records,hk=False,close_only=False):
    if close_only:
        rows=[]
        for r in records:
            if r[2]<=0 or rows and rows[-1]["time"]>=r[0]:
                raise ValueError("收盘序列异常")
            rows.append(dict(time=r[0],o=None,c=quotes.number(r[2]),h=None,l=None,v=r[5],a=None))
    else:
        rows=tape.candles(records,"day",{})
    if len(rows)!=len(records):
        raise ValueError("部分指数日线字段不完整")
    prev=None
    for r,raw in zip(rows,records):
        if len(raw)>8 and raw[8] not in ("","-","--",None):
            amount=quotes.number(raw[8])
            if amount or not r["v"]:
                r["a"]=round(amount*10000,2)
        # In HK index history the provider puts monetary turnover in the volume slot.
        if hk:
            r["v"]=0
        if prev:
            r["change"]=r["c"]/prev-1
        prev=r["c"]
    return rows


def _tencent_records(symbol,day,*,earlier=False):
    end=day.isoformat() if earlier else ""
    path="https://web.ifzq.gtimg.cn/appstock/app/"
    params=f"get?param={symbol},day,,{end},{_PAGE},"
    def read(service):
        return tape.read_json(path+service+"/"+params,symbol,compressed=True)["day"]
    try:
        records=read("newfqkline")
        if not records:
            raise ValueError("没有指数日线")
    except HTTPError as exc:
        if exc.code not in (500,501,502,503,504) or exc.headers and exc.headers.get("Retry-After"):
            raise
        records=read("fqkline")
    except (OSError,ValueError,LookupError,TypeError):
        records=read("fqkline")
    if not records or dt.date.fromisoformat(records[-1][0])>day:
        raise ValueError("没有可用的指数日线")
    return records


@lru_cache(maxsize=16)
def _daily(symbol,day,slot):
    records=_tencent_records(symbol,day)
    return _daily_rows(records,symbol.startswith("hk"),lookup(symbol)["closeOnly"]),"腾讯指数行情"


def _has_earlier(symbol,rows,end):
    if symbol[:2] in _sources:
        # Official data is requested in calendar windows. Allow for a holiday at the boundary.
        return len(rows)>=_JOIN and (end-dt.date.fromisoformat(rows[0]["time"])).days>=_SPAN-25
    return len(rows)>=_PAGE


def _seam(rows):
    return tuple(tuple(r[k] for k in ("time","o","h","l","c","v","a")) for r in rows[:_JOIN])


def _backoff(provider,exc):
    if isinstance(exc,HTTPError) and exc.code in (403,429,503):
        retry=exc.headers and exc.headers.get("Retry-After","")
        _cooldown[provider]=time.monotonic()+max(180,int(retry) if retry and retry.isdigit() else 0)


class _HistoryGap(ValueError):
    """Only the suffix after the last bad candle can be joined. Do not cache the gap."""
    def __init__(self,prefix):
        super().__init__("早期日线含异常记录")
        self.prefix=prefix


def _validated_tail(raw,symbol):
    hk=symbol.startswith("hk")
    close_only=lookup(symbol)["closeOnly"]
    try:
        return _daily_rows(raw,hk,close_only),True
    except (ValueError,TypeError,LookupError,OverflowError):
        # Never skip across a malformed day or fabricate its open/high/low.
        for i in range(len(raw)-1,-1,-1):
            try:
                _daily_rows([raw[i]],hk,close_only)
                if i+1<len(raw) and raw[i][0]>=raw[i+1][0]:
                    break
            except (ValueError,TypeError,LookupError,OverflowError):
                break
        else:
            raise
        return _daily_rows(raw[i+1:],hk,close_only),False


@lru_cache(maxsize=18)
def _older_page(symbol,seam):
    """Cache only validated prefixes. The overlapping dates and values identify a revision."""
    end=dt.date.fromisoformat(seam[-1][0])
    provider=symbol[:2]
    if provider in _sources:
        reader=_cni if provider=="cn" else _csi
        with _locks[provider]:
            if time.monotonic()<_cooldown[provider]:
                raise ValueError("指数源暂不可用")
            try:
                raw=reader(symbol,end,_SPAN)
            except HTTPError as exc:
                _backoff(provider,exc)
                raise
    else:
        if time.monotonic()<_cooldown.get("qt",0):
            raise ValueError("历史数据源暂不可用")
        try:
            raw=_tencent_records(symbol,end,earlier=True)
        except HTTPError as exc:
            _backoff("qt",exc)
            raise
    rows,intact=_validated_tail(raw,symbol)
    if len(rows)<len(seam) or _seam(rows[-len(seam):])!=seam:
        raise ValueError("早期日线交界处不一致")
    if not intact:
        raise _HistoryGap(rows[:-len(seam)])
    return rows[:-len(seam)],_has_earlier(symbol,rows,end)


def _extend(symbol,rows):
    # Serialize backfills, leaving normal quotes and the recent chart independent.
    # Each step must move the start date backwards. Never alter a cached current page.
    status="all"
    for _ in range(12):
        try:
            with _extend_lock:
                prefix,more=_older_page(symbol,_seam(rows))
        except _HistoryGap as exc:
            prefix,more,status=exc.prefix,False,"partial"
        except (OSError,ValueError,TypeError,LookupError,OverflowError):
            return rows,"partial"
        if not prefix:
            return rows,status
        first=dict(rows[0],change=rows[0]["c"]/prefix[-1]["c"]-1)
        rows=prefix+[first]+rows[1:]
        if not more:
            return rows,status
    return rows,"partial"


def close_book(symbol,rows):
    if len(rows)<2:
        return None
    r=rows[-1]
    return dict(index=True,code=symbol,name=lookup(symbol)["name"],quote_at=r["time"],closing=True,
                last=r["c"],prev=rows[-2]["c"],open=r["o"],high=r["h"],low=r["l"],volume=r["v"],
                amount=r["a"],flags=[],trading=False,delayed=False)


def _official(symbol,at,brief=False):
    """One request per visible code. Respect provider backoff and preserve last good dates."""
    provider=symbol[:2]
    reader=_cni if provider=="cn" else _csi
    with _locks[provider]:
        cache=_history[provider]
        key=(symbol,brief)
        old=cache.get(key)
        t=time.monotonic()
        if old and old[0]>t:
            cache.move_to_end(key)
            return old[1],""
        try:
            if t<_cooldown[provider]:
                raise ValueError("指数源暂不可用，请稍后刷新")
            data=reader(symbol,at.date(),25 if brief else _SPAN)
            rows=_daily_rows(data,close_only=lookup(symbol)["closeOnly"])
            if len(rows)<2 or old and rows[-1]["time"]<old[1][-1]["time"]:
                raise ValueError("指数收盘序列暂不完整")
        except (OSError,ValueError,TypeError,LookupError) as exc:
            _backoff(provider,exc)
            if old:
                return old[1],"更新失败 · 保留上次收盘"
            if isinstance(exc,HTTPError):
                raise ValueError(_sources[provider]+"行情暂不可用，请稍后重试") from None
            raise
        # During trading hours the previous close does not need a per-poll refresh.
        close=at.replace(hour=15,minute=0,second=0,microsecond=0)
        ttl=6*3600 if at.weekday()>=5 else max(600,(close-at).total_seconds()) if at<close else 900
        cache[symbol,True]=(t+ttl,rows[-2:])
        if not brief:
            cache[key]=(t+ttl,rows)
            cache.move_to_end(key)
            full=[k for k in cache if not k[1]]
            if len(full)>6:
                del cache[full[0]]
        return rows,""


def closing(symbol):
    if lookup(symbol)["mode"]!="daily":
        raise ValueError("该指数可读取盘中快照")
    rows,warning=_official(symbol,quotes.now(),brief=True)
    book=close_book(symbol,rows)
    if warning:
        book["flags"]=[warning]
    return book


@lru_cache(maxsize=12)
def _intraday(symbol,period,slot):
    hk=symbol.startswith("hk")
    if period=="line":
        frame,note=tape.minute_frame(symbol,index=True)
        for r in frame["rows"]:
            # Index points have no volume-weighted execution price.
            r["avg"]=None
            if hk:
                r["v"]=r["volume"]=None
        return dict(**frame,source="腾讯指数分时"+note)
    blob=tape.read_json(tape.INTRA+symbol+","+period+",,360",symbol)
    rows=tape.candles(blob[period],period,{})
    try:
        tape.cn_activity(rows,period,tape._cn_minutes(symbol,slot),1,index=True)
    except (OSError,ValueError,LookupError,TypeError,AttributeError):
        pass
    count=sum(r["a"] is not None for r in rows)
    return dict(rows=rows,date=rows[-1]["time"][:10],source="腾讯指数分钟行情",
                warning=f"成交额已核对 {count} / {len(rows)} 根" if count<len(rows) else "")


def chart(symbol,period,*,full=False):
    item=lookup(symbol)
    mode=item["mode"]
    now=quotes.now()
    trading=(quotes.hongkong.session(now) if mode=="hk" else quotes.session(now)).startswith("常规")
    if period in DAILY:
        warning=""
        if mode=="daily":
            rows,warning=_official(symbol,now)
            source=_sources[symbol[:2]]+" · 收盘数据"
        else:
            rows,source=_daily(symbol,now.date(),int(time.monotonic()//(30 if trading else 180)))
        history="recent" if _has_earlier(symbol,rows,now.date()) else "all"
        if full and history=="recent":
            rows,history=_extend(symbol,rows)
        start=rows[0]["time"]
        if mode=="hk":
            rows=[dict(r,v=None) for r in rows]
        ref=close_book(symbol,rows)
        if warning and ref:
            ref["flags"]=[warning]
        if period!="day":
            rows=tape.aggregate(rows,period)
        result=dict(rows=rows,date=rows[-1]["time"],source=source,reference=ref,warning=warning,
                    history=history,historyStart=start)
    elif period not in tape.PERIODS or mode=="daily" or mode in ("hk","bj") and period!="line":
        raise ValueError("该指数暂无此周期，可查看日、周或月 K")
    else:
        result=_intraday(symbol,period,int(time.monotonic()//(4 if period=="line" else 12)))
    return dict(**result,code=symbol,index=True,closeOnly=item["closeOnly"],period=period,basis="raw",received=now.isoformat(timespec="seconds"))
