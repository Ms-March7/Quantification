"""Calendars, exchange rosters and lifetimes for the desktop market simulator."""
from __future__ import annotations

import datetime as dt
import json
import math
import re
import time
from bisect import bisect_left

from . import (breadth_history as history, breadth_source as src, breadth_store as cache,
               cn_directory, fundamentals, sina_daily, sina_mainland)

HK_FIRST = "1998-06-01"  # Earliest daily bar available in the HK stock feed.
BSE_FIRST = "2021-11-15"
HS300_FIRST = "2005-01-04"

# Listed under their unified 920 identifiers. See exchange notices in data/sources.
BSE_REMOVED = {
    "920305": ("云创数据","2025-05-06","2026-07-09","2026-07-30"),
    "920680": ("广道数字","2025-05-06","2025-12-11","2026-01-05"),
}


def validated_day(day):
    if len(day)!=10 or dt.date.fromisoformat(day).isoformat()!=day:
        raise ValueError("交易日期无效")
    return day


def closes(rows, *, hk=False):
    values = {}
    last = None
    for r in rows:
        d = validated_day(r[0])
        if last and d<=last:
            raise ValueError("基准日期错序")
        last = d
        v = round(float(r[2]),2)
        if not math.isfinite(v) or v<=0 or dt.date.fromisoformat(d).weekday()>4:
            raise ValueError("基准交易日价格无效")
        # Some index histories repeat a flat previous close on typhoon days.
        # A zero value in the volume field alone is not a reason to drop a day.
        if hk and float(r[5])==0 and len(set(map(float,r[1:5])))==1:
            continue
        values[d] = v
    return values


def fetch_retry(call,*args):
    for attempt in range(3):
        result,error = history.fetch_one(lambda _:call(*args),None)
        if not error:
            return result
        if not (error.startswith("HTTP 5") or error in history.TRANSIENT) or attempt==2:
            raise ValueError(f"无法读取历史日历或名单（{error}）")
        time.sleep(attempt+1)


def hsi_window(feed,start,end):
    url = ("https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?"
           f"param=hkHSI,day,{start},{end},680,")
    obj = json.loads(feed.get(url))
    if obj.get("code")!=0:
        raise ValueError("恒指历史暂不可用")
    days = closes(obj["data"]["hkHSI"]["day"],hk=True)
    if (any(not start<=day<=end for day in days)
            or len(days)<(dt.date.fromisoformat(end)-dt.date.fromisoformat(start)).days*.58-6):
        raise ValueError("恒指分页不完整")
    return days


def hk_sessions(feed,end,stop):
    if stop():
        raise InterruptedError
    series = sina_daily.series(feed.get(
        "https://finance.sina.com.cn/stock/hkstock/HSI/klc_kl.js"),"HSI")
    overlap = {r[0]:r[2] for r in series if r[0]<=end}
    if not overlap:
        raise ValueError("新浪恒指日线暂不可用，未更新港股库")
    # Check the most recent window first. When the close has not settled in
    # both feeds we can avoid downloading decades of unchanged index levels.
    parts = []
    for year in reversed(range(1998,int(end[:4])+1,2)):
        if stop():
            raise InterruptedError
        start = f"{year}-01-01"
        final = min(end,f"{year+1}-12-31")
        block = fetch_retry(hsi_window,feed,start,final)
        if not block:
            continue
        if not parts:
            left,right = max(block),max(overlap)
            if left!=right:
                raise ValueError(f"恒指收盘日期待齐，腾讯至 {left}，新浪至 {right}。稍后可再试。")
            if abs(block[left]-overlap[right])>.02:
                raise ValueError(f"{left} 恒指收盘点位不一致，未更新港股库")
        parts.append(block)
    days = {day:value for block in reversed(parts) for day,value in block.items()}
    first = min(overlap)
    gaps = set(overlap) ^ {k for k in days if k>=first}
    if gaps:
        raise ValueError(f"恒指交易日历有 {len(gaps)} 处差异，最早在 {min(gaps)}，未更新港股库")
    return days


def mainland_index(feed,symbol,end,db):
    key = "sina:"+symbol
    data = cache.read(db,key) if db is not None else None
    entries = sina_mainland.series(data.encode("ascii"),symbol) if data else []
    if db is None or not entries or entries[-1][0]<end:
        data = fetch_retry(sina_mainland.download,feed,symbol)
        entries = sina_mainland.series(data.encode("ascii"),symbol)
        if db is not None:
            with db:
                cache.save(db,key,data)
    return closes(r for r in entries if r[0]<=end and (symbol=="sh000001" or r[0]>=HS300_FIRST))


def calendar(feed,region,end,stop=lambda:False,*,db=None):
    """Use one continuous benchmark per experiment. Never join two index levels."""
    validated_day(end)
    if region=="cn":
        days = mainland_index(feed,"sh000001",end,db)
        hs300 = mainland_index(feed,"sh000300",end,db)
        if (not days or min(days)>"1991-01-01" or not hs300 or min(hs300)!=HS300_FIRST
                or set(hs300)!={k for k in days if k>=HS300_FIRST}):
            raise ValueError("沪深 300 与上证综指交易日历不一致")
        indices = {"hs300":hs300}
        first = min(days)
    elif region=="hk":
        days = hk_sessions(feed,end,stop)
        indices = {}
        first = HK_FIRST
    else:
        raise ValueError("请选择全 A 或全港")
    dates = [d for d in days if d>=first]
    if (len(dates)<5000 or (dt.date.fromisoformat(end)-dt.date.fromisoformat(dates[-1])).days>14
            or any((dt.date.fromisoformat(b)-dt.date.fromisoformat(a)).days>24
                   for a,b in zip(dates,dates[1:]))):
        raise ValueError("市场历史缺少一段交易日或未更新")
    return dict(days=days,signals=list({d[:7]:d for d in dates}.values()),
                through=dates[-1],benchmarks=indices,format=2,region=region)


def saved_calendar(db,feed,region,end,stop=lambda:False):
    key = "calendar:"+end
    cal = cache.read(db,key)
    if not cal:
        cal = calendar(feed,region,end,stop,db=db)
        with db:
            cache.save(db,key,cal)
    return dict(cal,region=region)


def bse_mapping(page):
    """Use the exchange's explicit mapping, never assume same last three digits."""
    mapping = {}
    for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>",page,re.I|re.S):
        cells = re.sub("<[^>]+>"," ",tr).split()
        if len(cells)<5:
            continue
        old,new = cells[-2:]
        if not (re.fullmatch(r"[48]\d{5}",old) and re.fullmatch(r"920\d{3}",new)):
            continue
        if old in mapping or new in mapping.values():
            raise ValueError("北交所代码重复")
        mapping[old] = new
    return mapping


def bse_code(feed,code):
    if not hasattr(feed,"bse_codes"):
        mapping = bse_mapping(feed.get("https://www.bse.cn/service/code_mapping.html").decode("utf-8"))
        if len(mapping)<220:
            raise ValueError("北交所新旧代码表不完整")
        feed.bse_codes = mapping
    return feed.bse_codes.get(code)


def cn_listing(feed,members,end):
    """Bounds from the exchange, including terminated listings, plus BSE IPO dates."""
    listed, removed, archive, inactive = {}, {}, {}, {}
    def entry(code,venue,name,first,last=None):
        if not re.fullmatch(r"(?:6\d{5}|[03]\d{5}|920\d{3})",code or ""):
            return
        start = validated_day(first)
        if last:
            until = validated_day(last)
            if start>=until:
                raise ValueError("退市日期早于上市")
            inactive[code] = [start,until,name,venue]
        else:
            listed[code] = start
    for dead in (False,True):
        url = cn_directory.SSE
        if dead:
            url = url.replace("2,4,5,7,8","3")
        raw = feed.get(url,"https://www.sse.com.cn/assortment/stock/list/share/")
        sh = json.loads(raw)["result"]
        for row in sh:
            code = row["A_STOCK_CODE"]
            if not re.fullmatch(r"6\d{5}",code or ""):
                continue
            name = row.get("COMPANY_ABBR") or row.get("FULL_NAME") or code
            first = dt.datetime.strptime(row["LIST_DATE"],"%Y%m%d").date().isoformat()
            last = dt.datetime.strptime(row["DELIST_DATE"],"%Y%m%d").date().isoformat() if dead else None
            entry(code,"SH",name,first,last)
        fields = ("A股代码","A股简称","A股上市日期")
        url = cn_directory.SZSE
        if dead:
            url = url.replace("1110&TABKEY=tab1","1793_ssgs&TABKEY=tab2")
            fields = ("证券代码","证券简称","上市日期","终止上市日期")
        for code,name,first,*last in cn_directory.sz_sheet(feed.get(url),fields):
            entry(code,"SZ",name,first,*last)
    bse = src.east(feed,"RPTA_APP_IPOAPPLY",["SECUCODE","SECURITY_NAME_ABBR","LISTING_DATE"],
                   '(SECUCODE>="920")(SECUCODE<"921")')
    for row in bse:
        day = fundamentals.date(row["LISTING_DATE"])
        if re.fullmatch(r"920\d{3}\.BJ",row["SECUCODE"]) and day:
            entry(row["SECUCODE"][:6],"BJ",row["SECURITY_NAME_ABBR"],max(day,BSE_FIRST))
    collisions = []
    for code,(start,until,name,venue) in inactive.items():
        if code in members:
            # Do not splice a previously withdrawn issuer into a reused code.
            collisions.append(code)
        elif start<=end:
            listed[code] = start
            removed[code] = until
            archive[code] = [str(name)[:48],venue,100,""]
    if len(archive)<260 or len(listed.keys() & members.keys())<.98*len(members):
        raise ValueError("历史上市或终止名单覆盖不足")
    return dict(listed=listed,removed=removed,archive=archive,conflicts=sorted(collisions))


def ipo_spans(history,cal):
    dates = list(cal["days"])
    spans = {}
    for code,start in history.get("listed",{}).items():
        j = bisect_left(dates,start)
        if j==len(dates) or dates[j]!=start or start==BSE_FIRST and code.startswith("920"):
            continue
        free = (code.startswith(("688","689")) or
                code.startswith("30") and start>="2020-08-24" or
                not code.startswith("920") and start>="2023-04-10")
        spans[code] = [start,dates[min(len(dates)-1,j+(4 if free else 0))]]
    return spans
