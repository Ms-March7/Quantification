"""Public ETF observations. Secondary-market turnover never identifies the buyer."""
from __future__ import annotations

import datetime as dt
import json
import math
import threading
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal, InvalidOperation
from statistics import median

from . import instruments, quotes, tape

SH_REF = "https://www.sse.com.cn/market/funddata/volumn/etfvolumn/"
SZ_REF = "https://www.szse.cn/market/fund/volume/etf/index.html"
SH_DAY = ("https://query.sse.com.cn/commonQuery.do?isPagination=true&pageHelp.pageSize=10000"
          "&pageHelp.pageNo=1&pageHelp.beginPage=1&pageHelp.cacheSize=1&pageHelp.endPage=1"
          "&sqlId=COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L&STAT_DATE=")
SZ_HISTORY = ("https://www.szse.cn/api/report/ShowReport/data?SHOWTYPE=JSON"
              "&CATALOGID=scsj_fund_jjgm&jjlb=ETF&txtDm=")
SH_TICK = "https://yunhq.sse.com.cn:32042/v1/sh1/snap/"
SZ_TICK = "https://www.szse.cn/api/market/ssjjhq/getTimeData?marketId=1&code="
FAILURES = (OSError, ValueError, TypeError, LookupError, ArithmeticError, AttributeError)
_cache = OrderedDict()
_lock = threading.Lock()
_stripes = [threading.Lock() for _ in range(32)]
_io = threading.BoundedSemaphore(4)


def release():
    with _lock:
        _cache.clear()


def cached(key, seconds, request):
    """Bound both requests and storage. Missing responses never acquire a new quote time."""
    with _stripes[hash(key) % len(_stripes)]:
        with _lock:
            expiry, result = _cache.get(key, (0, None))
            if expiry > time.monotonic():
                _cache.move_to_end(key)
                return result
        try:
            with _io:
                result = request()
        except FAILURES:
            result = None
        ttl = min(seconds, 30) if not result else seconds
        if key[0] == "pulse" and result and result.get("gaps"):
            ttl = min(ttl, 45)
        with _lock:
            _cache[key] = (time.monotonic() + ttl, result)
            _cache.move_to_end(key)
            while len(_cache) > 128:
                _cache.popitem(last=False)
        return result


def validate(codes):
    known = instruments.directory()["funds"]
    if (not 1 <= len(codes) <= 16 or len(codes) != len(set(codes))
            or any(k not in known for k in codes)):
        raise ValueError("请选择 1 至 16 只不同的沪深 ETF")
    return codes


def exchange_dates(at):
    """Newest first. Intraday use only completed dates, with a buffer for delayed reports."""
    today = at.date()
    day = today if at.hour * 60 + at.minute >= 910 else today-dt.timedelta(days=1)
    dates = []
    while len(dates) < 7:
        if quotes.session(dt.datetime.combine(day, dt.time(10), tzinfo=quotes.CN)) != "休市日":
            dates.append(day.isoformat())
        day -= dt.timedelta(days=1)
    return dates


def share_count(value):
    # Both exchange reports are in 万份. Store whole shares, never 万元.
    try:
        n = Decimal(str(value).strip().replace(",", ""))*10_000
    except InvalidOperation as e:
        raise ValueError("无效份额") from e
    if not n.is_finite() or not 0 < n < 10**15 or n != n.to_integral_value():
        raise ValueError("无效份额")
    return int(n)


def parse_sh(payload, date):
    rows = payload.get("result") or []
    result = {}
    for row in rows:
        code = row["SEC_CODE"].strip()
        if row["STAT_DATE"] != date or code in result:
            raise ValueError("沪市份额日期或代码异常")
        try:
            result[code] = share_count(row["TOT_VOL"])
        except ValueError:
            continue
    return result


def parse_sz(payload, code, days):
    result = {}
    for row in payload[0]["data"]:
        date = row["size_date"]
        if row["fund_code"].strip() != code or date in result:
            raise ValueError("深市份额日期或代码异常")
        if date in days:
            try:
                result[date] = share_count(row["current_size"])
            except ValueError:
                continue
    return result


def read(url, referer):
    return json.loads(quotes.fetch(url, timeout=5, referer=referer, compressed=True))


def changes(dates, sizes):
    rows = []
    for i, d in enumerate(dates):
        n = sizes.get(d)
        if not n:
            continue
        prev = sizes.get(dates[i+1]) if i+1 < len(dates) else None
        rows.append(dict(date=d, shares=n, delta=n-prev if prev else None,
                         pct=n/prev-1 if prev else None))
    if not rows:
        return dict(rows=[], warning="交易所份额暂缺", five=None)
    idx = dates.index(rows[0]["date"])
    start = sizes.get(dates[idx+5]) if idx+5 < len(dates) else None
    return dict(rows=rows, five=rows[0]["shares"]-start if start else None,
                warning="最近一期尚缺" if idx else "")


def shares(codes):
    from . import etf_archive
    validate(codes)
    at = quotes.now()
    days = exchange_dates(at)
    stored = etf_archive.recent_units(codes,days)
    tasks = [("sh",d) for d in days if any(k[0]=="5" and d not in stored.get(k,{}) for k in codes)]
    tasks += [("sz",k) for k in codes if k[0]=="1" and len(stored.get(k,{}))<len(days)]

    def load(job):
        exchange, key = job
        if exchange == "sh":
            def query():
                return parse_sh(read(SH_DAY+key, SH_REF), key)
            return cached(job, 300 if key == days[0] else 6*3600, query) or {}
        def query():
            url = SZ_HISTORY+key+"&txtStart="+days[-1]+"&txtEnd="+days[0]
            return parse_sz(read(url, SZ_REF), key, days)
        return cached((*job, days[0]), 300, query) or {}

    with ThreadPoolExecutor(max_workers=3) as executor:
        data = dict(zip(tasks, executor.map(load, tasks)))
    table = {}
    for k in codes:
        source = ({d:rows[k] for (venue,d),rows in data.items() if venue=="sh" and k in rows}
                  if k[0]=="5" else data.get(("sz",k),{}))
        table[k] = changes(days,stored.get(k,{})|source)
    return dict(expected=days[0], table=table, checked=at.isoformat(timespec="seconds"))


def paired(code, stamp, price, iopv, resolution):
    price, iopv = quotes.number(price), quotes.number(iopv)
    if not price or not iopv:
        raise ValueError("无对应分钟的参考净值")
    return dict(code=code, stamp=stamp.replace(tzinfo=quotes.CN).isoformat(),
                price=price, iopv=iopv, premium=price/iopv-1, resolution=resolution)


def sh_reference(doc, code):
    stock, _, price, iopv = doc["snap"][:4]
    if doc["code"] != code or stock != code:
        raise ValueError("快照代码不符")
    stamp = dt.datetime.strptime(str(doc["date"])+str(doc["time"]).zfill(6), "%Y%m%d%H%M%S")
    return paired(code, stamp, price, iopv, "快照")


def sz_reference(doc, code):
    data = doc["data"]
    if data["code"] != code:
        raise ValueError("快照代码不符")
    at = dt.datetime.fromisoformat(data["marketTime"])
    prices = {r[0]: r[1] for r in data["picupdata"] if len(r) >= 2}
    for hm, iopv in sorted(data["piciopv"], key=lambda r: r[0], reverse=True):
        if hm not in prices or hm > min("15:00", at.strftime("%H:%M")):
            continue
        try:
            stamp = dt.datetime.combine(at.date(), dt.time.fromisoformat(hm))
            return paired(code, stamp, prices[hm], iopv, "同分钟")
        except (TypeError, ValueError):
            continue
    raise ValueError("没有同期参考净值")


def reference(code):
    validate([code])
    def load():
        if code[0] == "5":
            url = SH_TICK+code+"?select=code,name,last,iopv,volume,amount,prev_close"
            return sh_reference(read(url, "https://www.sse.com.cn/"), code)
        return sz_reference(read(SZ_TICK+code, "https://www.szse.cn/"), code)
    at = quotes.now()
    trading = quotes.session(at).startswith("常规")
    record = cached(("ref", code), (5 if code[0] == "5" else 20) if trading else 90, load)
    return dict(code=code, pair=record, clock=at.isoformat(timespec="seconds"), trading=trading)


def checkpoints():
    for start in (9*60+30, 13*60):
        for i in range(5, 121, 5):
            yield f"{(start+i)//60:02d}:{(start+i)%60:02d}"


def pulse_cutoff(at, date):
    if date < at.date().isoformat():
        return "15:00"
    now = at.strftime("%H:%M:%S")
    if now >= "15:00:30":
        return "15:00"
    return max((t for t in checkpoints() if t < now[:5]), default="")


def activity(days, at):
    """Compare only completed 5-minute buckets, against the same clock on earlier days."""
    ordered = sorted(days, key=lambda x: x["date"], reverse=True)[:5]
    if not ordered or len({x["date"] for x in ordered}) != len(ordered):
        raise ValueError("分时日期不完整")
    date = ordered[0]["date"]
    if date > at.date().isoformat():
        raise ValueError("分时时间异常")
    through = pulse_cutoff(at, date)
    grid = []
    times = list(checkpoints())
    for day in ordered:
        amounts = {r["time"]: r["amount"] for r in day["rows"] if r["time"] in times}
        prev = 0.
        slices = {}
        for t in times:
            value = amounts.get(t)
            if value is not None and prev is not None and math.isfinite(value) and value >= prev:
                slices[t] = (value-prev, value)
            prev = value
        grid.append(slices)
    result = []
    for t in times:
        if t not in grid[0] or t > through:
            continue
        current, total = grid[0][t]
        history = [p[t] for p in grid[1:] if t in p]
        baseline = median(p[0] for p in history) if len(history) >= 2 else None
        cumulative = median(p[1] for p in history) if len(history) >= 2 else None
        result.append(dict(time=t, amount=current, baseline=baseline, n=len(history),
                           multiple=current/baseline if baseline else None, total=total,
                           pace=total/cumulative if cumulative else None))
    expected = sum(t <= through for t in times)
    return dict(date=date, rows=result, history=[r["date"] for r in ordered[1:]], through=through,
                gaps=expected-len(result), sampled=at.isoformat(timespec="seconds"))


def pulse_sample(code, at):
    def load():
        k = quotes.normalize(code)
        data = tape.read_json(tape.FIVE_DAYS+k, k, timeout=5, compressed=True)
        # The cumulative amounts are already in CNY, independent of the volume unit.
        days = [tape.minutes(d) for d in data["data"] if isinstance(d, dict) and d.get("data")]
        current = activity(days, at)
        # Retain just the four earlier sets of 48 checkpoints, locally. No
        # second request, minute files on disk or history in the all-fund scan.
        times = set(checkpoints())
        current["earlier"] = sorted([
            dict(date=d["date"],rows=[dict(time=r["time"],amount=r["amount"])
                                      for r in d["rows"] if r["time"] in times])
            for d in days if d["date"] in current["history"]
        ], key=lambda item:item["date"], reverse=True)
        return current
    trading = quotes.session(at).startswith("常规")
    # Never let a pre-close entry hide a newly completed interval or closing auction.
    return cached(("pulse",code,at.date(),pulse_cutoff(at,at.date().isoformat())),
                  55 if trading else 300,load)


def replay(code):
    validate([code])
    at = quotes.now()
    sample = pulse_sample(code,at)
    if not sample:
        raise ValueError("近期分时暂缺，请稍后重试")
    earlier = sample["earlier"]
    # When looking back, only prior dates may contribute to that day's median.
    return dict(code=code,latest=sample["date"],
                days=[activity(earlier[i:],at) for i in range(len(earlier))])


def pulse(codes):
    validate(codes)
    at = quotes.now()
    def one(code):
        sample = pulse_sample(code,at)
        if sample:
            return {k:v for k,v in sample.items() if k!="earlier"}
        return None
    with ThreadPoolExecutor(max_workers=3) as executor:
        table = dict(zip(codes, executor.map(one, codes)))
    return dict(table=table, checked=at.isoformat(timespec="seconds"))
