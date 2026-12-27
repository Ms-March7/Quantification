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
    fields = ["SECUCODE", "TRADE_DATE", "CLOSE_PRICE", "BOARD_NAME", "TOTAL_MARKET_CAP", "TOTAL_SHARES", *CN.values()]
    query = urlencode(dict(reportName="RPT_VALUEANALYSIS_DET", columns=",".join(fields),
                           filter=f'(SECUCODE="{ticker}")', sortColumns="TRADE_DATE", sortTypes="-1",
                           pageSize=CN_LIMIT, pageNumber=1, source="WEB", client="WEB"))
    data = json.loads(quotes.fetch("https://datacenter-web.eastmoney.com/api/data/v1/get?"+query, timeout=5,
                                   compressed=True, referer="https://data.eastmoney.com/"))
    result = data.get("result") if isinstance(data, dict) and data.get("success") is True else None
    records = result.get("data") if isinstance(result, dict) else None
    if not isinstance(records, list) or len(records)>CN_LIMIT:
        raise ValueError(INVALID)
    values, caps = {}, {}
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
        cap = financials._amount(r.get("TOTAL_MARKET_CAP"))
        shares = financials._amount(r.get("TOTAL_SHARES"))
        # All classes valued at the A-share close. Reject inconsistent units and stale share counts.
        if cap and cap>0 and shares and shares>0 and math.isclose(price*shares, cap, abs_tol=1, rel_tol=1e-5):
            caps[day] = cap
    days = sorted(values)
    packet = _packet(ticker, "东方财富", CN, [values[d] for d in days])
    packet["caps"] = [caps.get(d) for d in days]
    sector = str(records[0].get("BOARD_NAME") or "").rstrip("ⅠⅡⅢ")
    packet["sector"] = sector if sector in ("银行","证券","保险") else "通用"
    return packet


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


def hk_ratio_url(code, key, span="近三年"):
    # Five years is downsampled by the publisher. Three years preserves daily resolution.
    tag = HK[key]
    query = urlencode(dict(openapi=1, dspName="iphone", tn="tangram", client="app", query=tag,
                           code=code, word="", resource_id=51171, market="hk", tag=tag,
                           chart_select=span, industry_select="", skip_industry=1, finClientType="pc"))
    return "https://finance.baidu.com/opendata?"+query


def _hk(ticker, key, through, slot):
    code = ticker[:5]
    doc = json.loads(quotes.fetch(hk_ratio_url(code, key), timeout=4,
                                  compressed=True, referer="https://gushitong.baidu.com/"))
    lookup = parse_hk_ratio(doc, code, key, through)
    # Only match actual trading dates, never forward-fill across suspensions.
    start, end = min(lookup), max(lookup)
    prices = _hk_prices("hk"+code, through, slot)
    rows = [[d,price,lookup.get(d)] for d,price in prices if start<=d<=end]
    return _packet(ticker, "百度股市通", [key], rows)


def parse_hk_ratio(doc, code, key, through, *, span="近三年", include_weekends=False):
    tag = HK[key]
    if not isinstance(doc, dict) or doc.get("ResultCode")!=0 or not isinstance(doc.get("Result"), list):
        raise ValueError(INVALID)
    try:
        result, = doc["Result"]
        payload = result["DisplayData"]["resultData"]["tplData"]["result"]
        chart, = payload["chartInfo"]
        body = chart["body"]
        if (result["SrcID"]!=51171 or payload["code"]!=code or chart["header"]!=[tag]
                or payload["chartSelect"] not in (span, "全部")
                or chart["dimensions"]!=["date", "curTagValue"] or not isinstance(body, list) or not body):
            raise ValueError(INVALID)
    except (LookupError, TypeError, ValueError) as exc:
        raise ValueError(INVALID) from exc
    # The transport caps payload size. A dense multi-year chart can exceed
    # 1,100 rows; accept at most one validated value per eligible date.
    lookup = {}
    for point in body:
        if not isinstance(point, list) or len(point)!=2:
            raise ValueError(INVALID)
        day = _date(point[0])
        if day>through or not include_weekends and day.weekday()>=5:
            continue
        if point[0] in lookup:
            raise ValueError(INVALID)
        lookup[point[0]] = _number(point[1])
    if not lookup:
        raise ValueError(INVALID)
    return lookup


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
    _balances.cache_clear()

# Parent equity in the consolidated balance sheet can include preference shares
# and perpetuals. Do not substitute total equity, current shares or a restated BPS.
BALANCE_TYPES = {"通用":"G","银行":"B","证券":"S","保险":"I"}
BALANCE_COLUMNS = ["SECUCODE","REPORT_DATE","NOTICE_DATE","UPDATE_DATE","CURRENCY","ORG_TYPE",
                   "TOTAL_PARENT_EQUITY","OTHER_EQUITY_TOOL","PREFERRED_SHARES","PERPETUAL_BOND"]


def _equity(row):
    parent = financials._amount(row.get("TOTAL_PARENT_EQUITY"))
    if parent is None or row.get("CURRENCY")!="CNY":
        return None
    parts = []
    for col in ("OTHER_EQUITY_TOOL","PREFERRED_SHARES","PERPETUAL_BOND"):
        if col not in row:
            return None
        n = 0 if row[col] is None else financials._amount(row[col])
        if n is None or n<0:
            return None
        parts.append(n)
    other, pref, perpetual = parts
    # A missing total with reported components is ambiguous. They must not be deducted twice.
    if other+1 < pref+perpetual:
        return None
    return dict(parent=parent, other=other, equity=parent-other)


def _filings(ticker, rows, sector, today):
    reports = {}
    for row in rows:
        if row.get("SECUCODE")!=ticker or row.get("ORG_TYPE")!=sector:
            continue
        end, notice, updated = (financials._date(row.get(col)) for col in ("REPORT_DATE","NOTICE_DATE","UPDATE_DATE"))
        if (not end or not notice or end[4:] not in ("-03-31","-06-30","-09-30","-12-31")
                or not end<=notice<=today):
            continue
        record = dict(end=end, notice=notice, updated=updated)
        amounts = _equity(row)
        if amounts and updated and updated<=today:
            record.update(amounts)
        previous = reports.get(end)
        if previous and previous!=record:
            # Conflicting versions without a reliable as-filed copy leave a gap.
            record = dict(end=end, notice=min(notice,previous["notice"]), updated=None)
        reports[end] = record
    return sorted(reports.values(), key=lambda r:(r["notice"],r["end"]))


@lru_cache(maxsize=18)
def _balances(ticker, sector, today, slot):
    def fetch(group):
        report = "RPT_F10_FINANCE_"+BALANCE_TYPES[group]+"BALANCE"
        rows = financials._query(ticker,report,BALANCE_COLUMNS,limit=28)
        return _filings(ticker, rows, group, today)

    try:
        result = fetch(sector)
    except ValueError:
        result = []
    if not result:
        # Sector labels can change. Only retry when the issuer confirms another statement type.
        meta = financials._query(ticker,"RPT_F10_FINANCE_MAINFINADATA",["SECUCODE","ORG_TYPE","REPORT_DATE"],limit=1)
        group = meta[0].get("ORG_TYPE") if meta else None
        if group in BALANCE_TYPES and group!=sector:
            result = fetch(group)
    if not result:
        raise ValueError("无法核对资产负债表公告日")
    return result


def _align(rows, caps, reports):
    """Apply a filing on the next observed trading day, never on its fiscal period end."""
    values, indices = [], []
    selected, cursor = -1, 0
    for row, cap in zip(rows, caps, strict=True):
        day = row[0]
        while cursor<len(reports) and reports[cursor]["notice"]<day:
            if selected<0 or reports[cursor]["end"]>reports[selected]["end"]:
                selected = cursor
            cursor += 1
        item = reports[selected] if selected>=0 else {}
        equity = item.get("equity")
        value = None
        # The provider supplies today's copy, not necessarily the original. A later
        # update must not leak into earlier samples or silently roll back to an older report.
        if (cap is not None and cap>0 and equity and item.get("updated") and item["updated"]<day):
            value = _number(cap/equity)
        values.append(value)
        indices.append(selected)
    return dict(reports=reports, values=values, indices=indices)


def disclosed(code):
    if not valid(code, "pb") or len(code)!=6:
        raise ValueError("按公告日计算的市净率仅适用于沪深北股票")
    source = history(code, "pb")
    now = quotes.now().astimezone(hongkong.ZONE)
    reports = _balances(source["ticker"], source["sector"], now.date().isoformat(), now.hour)
    matched = _align(source["rows"],source["caps"],reports)
    if not any(v is not None for v in matched["values"]):
        raise ValueError("没有与公告匹配的估值数据")
    return dict(source,pbNotice=matched)
