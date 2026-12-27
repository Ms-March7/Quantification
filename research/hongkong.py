"""HKEX calendar, delayed public quotes and chart adapters. HK quantities are shares."""
from __future__ import annotations

import datetime as dt
import json
import math
import time
import threading

ZONE=dt.timezone(dt.timedelta(hours=8))
# SEHK circulars CT/075/25 and CT/077/26. Half days end at noon before the closing auction.
HOLIDAYS={
    2026:{101,217,218,219,403,406,407,501,525,619,701,1001,1019,1225},
    2027:{101,208,209,326,329,405,513,609,701,916,1001,1008,1227},
}
HALF={2026:{216,1224,1231},2027:{205,1224,1231}}


def half_day(date):
    return date.month*100+date.day in HALF.get(date.year,())


def session(t):
    t=t.astimezone(ZONE)
    if t.weekday()>=5 or t.month*100+t.day in HOLIDAYS.get(t.year,()):
        return "休市日"
    hm=t.hour*100+t.minute
    if 930<=hm<1200 or (not half_day(t) and 1300<=hm<1600):
        return "常规连续竞价时段" if t.year in HOLIDAYS else "常规时段·节假日未核"
    return "非连续竞价时段"


def optional(v):
    try:
        n=float(v)
        return n if math.isfinite(n) else None
    except (ValueError,TypeError,OverflowError):
        return None


def quote(code,f,number):
    stamp=dt.datetime.strptime(f[30],"%Y/%m/%d %H:%M:%S").replace(tzinfo=ZONE)
    if len(f)<=37 or len(f)>75 and f[75] not in ("HKD",""):
        raise ValueError("仅支持港元报价")
    def at(i):
        n=optional(f[i]) if i<len(f) else None
        return n if n is not None and n>=0 else None
    volume=at(36) if at(36) is not None else at(6)
    amount=at(37)
    def multiple(i):
        return (optional(f[i]) or None) if len(f)>i else None
    # The HK schema has static PE at 39 and TTM at 57. Do not reuse mainland fields.
    # HK field 58 matched the published PB of 00700 and 00981. In the loss-making
    # samples it disagreed materially across providers. Require a second quote for those.
    def change(i):
        return optional(f[i]) if i<len(f) else None
    pe=multiple(57)
    pb=at(58) if pe is not None and pe>0 else None
    # Empty levels and zero-quantity placeholders are not exchange depth.
    return dict(code=code,name=f[1],last=number(f[3]),prev=number(f[4]),open=at(5),high=at(33),low=at(34),
                quote_at=stamp.isoformat(),size_unit="股",volume_unit="股",amt_unit="港元",currency="HKD",
                bids=[None]*5,asks=[None]*5,depth=False,volume=volume,amount=amount,volume_divisor=1,
                average=amount/volume if amount and volume else None,turnover=at(59),amplitude=at(43),
                market_cap=at(45),float_cap=at(44),ratio=at(50),pe=pe,pe_static=multiple(39),
                pb=pb or None,lot_size=at(60),shares=at(69) or None,float_shares=at(70) or None,
                dividend_yield=at(47),high52=at(48) or None,low52=at(49) or None,
                ret5=change(62),ret10=change(66),ret20=change(67),
                ret60=change(68),ret180=change(74),ytd=change(61))


_values={}
_lock=threading.Lock()


def release():
    with _lock:
        _values.clear()


def _multiples(codes,fetch):
    # The standard list response includes exchange, timestamp and trading date.
    url=("https://push2.eastmoney.com/api/qt/ulist.np/get?secids="+
         ",".join("116."+k for k in codes)+"&fltt=2&fields=f2,f3,f4,f5,f6,f7,f8,f9,f10,f12,f13,f14,"
         "f15,f16,f17,f18,f20,f21,f22,f23,f24,f25,f26,f33,f62,f115,f124,f126,f152,f297")
    try:
        obj=json.loads(fetch(url,timeout=1.8))
        rows=obj["data"]["diff"] if obj["rc"]==0 else []
        if isinstance(rows,list) and rows:
            return rows
    except (OSError,ValueError,LookupError,TypeError):
        pass
    return []


def valuations(books,fetch):
    """Store only the matched HK quote and valuation in memory. Never reuse across ticks."""
    selected={b["code"][2:]:b for b in books if b["code"].startswith("hk") and not b.get("pb")}
    if not selected:
        return
    requested=[]
    now=time.monotonic()
    with _lock:
        for code,b in selected.items():
            identity=(b["quote_at"],b["last"])
            record=_values.get(code)
            if record:
                key,until,values=record
                if key==identity and values:
                    b.update(values)
                    continue
                if not values and now<until:
                    continue
            if code not in _values and len(_values)>=512:
                del _values[next(iter(_values))]
            _values[code]=(identity,now+25,None)
            requested.append(code)
    if not requested:
        return
    for r in _multiples(requested,fetch):
        if not isinstance(r,dict) or r.get("f13")!=116 or r.get("f12") not in requested:
            continue
        code=r["f12"]
        b=selected[code]
        if str(r.get("f297"))!=b["quote_at"][:10].replace("-",""):
            continue
        ts=optional(r.get("f124"))
        pb=optional(r.get("f23"))
        if not pb or not ts or not 0<ts<4102444800 or optional(r.get("f2"))!=b["last"]:
            continue
        stamp=dt.datetime.fromtimestamp(ts,ZONE)
        if stamp.isoformat()[:10]!=b["quote_at"][:10]:
            continue
        values=dict(pb=pb,valuation_at=stamp.isoformat(),valuation_source="东方财富")
        b.update(values)
        identity=(b["quote_at"],b["last"])
        with _lock:
            if _values.get(code,(None,))[0]==identity:
                _values[code]=(identity,now,values)
