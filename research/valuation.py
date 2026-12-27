"""Read-only valuation history. Keep each ratio series on one provider's basis."""
from __future__ import annotations

import datetime as dt
import json
import math
from functools import lru_cache
from urllib.parse import urlencode

from . import financials, hongkong, quotes, tape

CN = dict(pe="PE_TTM", pe_static="PE_LAR", pb="PB_MRQ", ps="PS_TTM", pcf="PCF_OCF_TTM")
HK = dict(pe="市盈率(TTM)", pe_static="市盈率(静)", pb="市净率", pcf="市现率")
CN_LIMIT = 1300
HK_LIMIT = 850
INVALID = "估值历史与所选证券或指标不一致"


def valid(code, metric):
    return financials.valid(code) and isinstance(metric, str) and metric in (HK if len(code)==5 else CN)


def _number(value):
    n = hongkong.optional(value) if not isinstance(value, bool) else None
    return n if n is not None and abs(n)<1e12 else None


def _date(raw):
    if not isinstance(raw, str) or len(raw)!=10:
        raise ValueError(INVALID)
    day = dt.date.fromisoformat(raw)
    if raw!=day.isoformat():
        raise ValueError(INVALID)
    return day


def _packet(ticker, source, keys, rows):
    if not rows or not any(any(x is not None for x in row[2:]) for row in rows):
        raise ValueError("暂无匹配的估值历史")
    return dict(code=ticker.split(".")[0], ticker=ticker, source=source, keys=list(keys),
                rows=rows, fetched=quotes.now().isoformat(timespec="seconds"))


def _cn(ticker, through):
    fields = ["SECUCODE", "TRADE_DATE", "CLOSE_PRICE", *CN.values()]
    query = urlencode(dict(reportName="RPT_VALUEANALYSIS_DET", columns=",".join(fields),
                           filter=f'(SECUCODE="{ticker}")', sortColumns="TRADE_DATE", sortTypes="-1",
                           pageSize=CN_LIMIT, pageNumber=1, source="WEB", client="WEB"))
    data = json.loads(quotes.fetch("https://datacenter-web.eastmoney.com/api/data/v1/get?"+query, timeout=5,
                                   compressed=True, referer="https://data.eastmoney.com/"))
    result = data.get("result") if isinstance(data, dict) and data.get("success") is True else None
    records = result.get("data") if isinstance(result, dict) else None
    if not isinstance(records, list) or len(records)>CN_LIMIT:
        raise ValueError(INVALID)
    values = {}
    for r in records:
        if not isinstance(r, dict) or r.get("SECUCODE")!=ticker:
            raise ValueError(INVALID)
        stamp = r.get("TRADE_DATE")
        if not isinstance(stamp, str) or stamp[10:] not in ("", " 00:00:00"):
            raise ValueError(INVALID)
        day = _date(stamp[:10])
        if day>through or day.weekday()>=5:
            continue
        price = _number(r.get("CLOSE_PRICE"))
        if price is None or price<=0:
            continue
        if day in values:
            raise ValueError(INVALID)
        values[day] = [day.isoformat(), price, *(_number(r.get(key)) for key in CN.values())]
    return _packet(ticker, "东方财富", CN, [values[d] for d in sorted(values)])


@lru_cache(maxsize=8)
def _hk_prices(symbol, through, slot):
    # Use raw closes. No need to download earlier pages of turnover or corporate actions.
    url = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={symbol},day,,,{HK_LIMIT},"
    data = tape.read_json(url, symbol, timeout=4, compressed=True)
    raw = data.get("day")
    if not isinstance(raw, list) or len(raw)>HK_LIMIT or any(not isinstance(r, list) for r in raw):
        raise ValueError(INVALID)
    rows = tape.candles(raw, "day", {})
    return [(r["time"],r["c"]) for r in rows if r["time"]<=through.isoformat()
            and _date(r["time"]).weekday()<5 and math.isfinite(r["v"]) and r["v"]>0]


def _hk(ticker, key, through, slot):
    # Five years is downsampled by the publisher. Three years preserves daily resolution.
    code = ticker[:5]
    tag = HK[key]
    query = urlencode(dict(openapi=1, dspName="iphone", tn="tangram", client="app", query=tag,
                           code=code, word="", resource_id=51171, market="hk", tag=tag,
                           chart_select="近三年", industry_select="", skip_industry=1, finClientType="pc"))
    doc = json.loads(quotes.fetch("https://finance.baidu.com/opendata?"+query, timeout=4,
                                  compressed=True, referer="https://gushitong.baidu.com/"))
    if not isinstance(doc, dict) or doc.get("ResultCode")!=0 or not isinstance(doc.get("Result"), list):
        raise ValueError(INVALID)
    try:
        result, = doc["Result"]
        payload = result["DisplayData"]["resultData"]["tplData"]["result"]
        chart, = payload["chartInfo"]
        body = chart["body"]
        if (result["SrcID"]!=51171 or payload["code"]!=code or chart["header"]!=[tag]
                or payload["chartSelect"] not in ("近三年", "全部")
                or chart["dimensions"]!=["date", "curTagValue"] or not isinstance(body, list)
                or not 0<len(body)<=1100):
            raise ValueError(INVALID)
    except (LookupError, TypeError, ValueError) as exc:
        raise ValueError(INVALID) from exc
    lookup = {}
    for point in body:
        if not isinstance(point, list) or len(point)!=2:
            raise ValueError(INVALID)
        day = _date(point[0])
        if day>through or day.weekday()>=5:
            continue
        if point[0] in lookup:
            raise ValueError(INVALID)
        lookup[point[0]] = _number(point[1])
    if not lookup:
        raise ValueError(INVALID)
    # The feed repeats observations on closed days. Only match actual trading
    # dates, with no filling across suspensions, holidays or missing observations.
    start, end = min(lookup), max(lookup)
    prices = _hk_prices("hk"+code, through, slot)
    rows = [[d,price,lookup.get(d)] for d,price in prices if start<=d<=end]
    return _packet(ticker, "百度股市通", [key], rows)


@lru_cache(maxsize=16)
def _load(ticker, key, through, slot):
    if ticker.endswith(".HK"):
        return _hk(ticker, key, through, slot)
    return _cn(ticker, through)


def history(code, metric="pb"):
    if not valid(code, metric):
        raise ValueError("请选择支持的股票与估值指标")
    now = quotes.now().astimezone(hongkong.ZONE)
    today = now.date()
    hk = len(code)==5
    # Leave time for publication. Never rank an intraday price against past closes.
    cutoff = (1230 if hongkong.half_day(today) else 1630) if hk else 1530
    through = today if now.hour*100+now.minute>=cutoff else today-dt.timedelta(days=1)
    ticker = code+"."+quotes.normalize(code)[:2].upper()
    return _load(ticker, metric if hk else "all", through, int(now.timestamp()//1800))


def release():
    _load.cache_clear()
    _hk_prices.cache_clear()
