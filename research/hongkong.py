"""HKEX calendar, delayed public quotes and chart adapters. HK quantities are shares."""
from __future__ import annotations

import datetime as dt
import json
import math
import time
import threading
from urllib.parse import urlencode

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


SECURITIES="https://datacenter.eastmoney.com/securities/api/data/v1/get?"
QUOTE_COLUMNS=",".join(k+"~01~SECURITY_CODE~QUOTE_"+k.upper() for k in ("f2","f12","f13","f23","f124"))


def matched_quote(row):
    """Read the attached *market* snapshot, never the date of a company filing."""
    if not isinstance(row,dict) or row.get("QUOTE_F13")!=128:
        return None
    code=row.get("SECURITY_CODE")
    if not isinstance(code,str) or row.get("SECUCODE")!=code+".HK" or row.get("QUOTE_F12")!=code:
        return None
    ts,price,pb=(optional(row.get(k)) if not isinstance(row.get(k),bool) else None
                 for k in ("QUOTE_F124","QUOTE_F2","QUOTE_F23"))
    if not ts or not 0<ts<4102444800 or not price or price<=0 or not pb or pb<=0:
        return None
    stamp=dt.datetime.fromtimestamp(ts,ZONE)
    return code,stamp.isoformat(),price,pb


def _multiples(codes,fetch):
    # This report has one row per listing. Fetch only the requested codes in a single batch.
    items=",".join('"'+k+'.HK"' for k in codes)
    query=urlencode(dict(reportName="RPT_HKF10_INFO_SECURITYINFO",columns="SECUCODE,SECURITY_CODE",
                         quoteColumns=QUOTE_COLUMNS,filter=f'(SECUCODE in ({items}))',sortColumns="SECURITY_CODE",
                         sortTypes="-1",pageSize=len(codes),pageNumber=1,source="WEB",client="WEB"))
    try:
        obj=json.loads(fetch(SECURITIES+query,timeout=2,compressed=True,referer="https://emweb.securities.eastmoney.com/"))
        if isinstance(obj,dict) and obj.get("success") is True:
            rows=obj["result"]["data"]
            if isinstance(rows,list) and len(rows)<=len(codes):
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
    matches={}
    for row in _multiples(requested,fetch):
        match=matched_quote(row)
        if match and match[0] in requested:
            code=match[0]
            matches[code]=match if code not in matches else None
    for match in matches.values():
        if not match:
            continue
        code,stamp,price,pb=match
        b=selected[code]
        if price!=b["last"] or stamp[:10]!=b["quote_at"][:10]:
            continue
        values=dict(pb=pb,valuation_at=stamp,valuation_source="东方财富")
        b.update(values)
        identity=(b["quote_at"],b["last"])
        with _lock:
            if _values.get(code,(None,))[0]==identity:
                _values[code]=(identity,now,values)
