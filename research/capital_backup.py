"""Stockstar's public ten-day order-size table, with matching unadjusted prices."""
from __future__ import annotations

import datetime as dt
from html import unescape
import json
import re
import sqlite3
import zlib

from . import market
from .publicfeed import CN, day, number, read

PAGE = "https://stock.quote.stockstar.com/capital_{}.shtml"
KLINE = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={},day,{},{},{},"
HEADER = ["日期", "超大单净流入", "大单净流入", "中单净流入", "小单净流入"]
DETAIL = ["净额", "净占比"] * 4


def _text(html):
    return unescape(re.sub(r"<[^>]*>", "", html)).strip()


def _value(text, suffix):
    # Only accept the verified units. In particular, do not silently read 元 as 万.
    if not re.fullmatch(r"[+-]?[0-9]+(?:\.[0-9]{1,2})?" + suffix, text):
        return None
    n = number(text[:-1])
    if n is None or abs(n) > (1e10 if suffix == "万" else 100):
        return None
    return round(n * 10000) if suffix == "万" else n


def parse(code, source):
    """Accept a single matching company and a complete, correctly ordered table."""
    source = re.sub(r"<!--.*?-->|<script\b.*?</script>", "", source, flags=re.S | re.I)
    heading = re.search(r"<h1\b[^>]*>(.*?)</h1>", source, re.S | re.I)
    match = heading and re.fullmatch(r"(.{1,40}?)\(([0-9]{6})\)资金流向", _text(heading[1]))
    if not match or match[2] != code:
        raise LookupError("备源证券代码不符")
    tables = re.findall(r"<table\b[^>]*\bzjlx-table\b[^>]*>(.*?)</table>", source, re.S | re.I)
    if len(tables) != 1:
        raise LookupError("未找到备源资金成交明细")
    records = [[_text(cell) for cell in re.findall(r"<t[dh]\b[^>]*>(.*?)</t[dh]>", tr, re.S | re.I)]
               for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", tables[0], re.S | re.I)]
    if records[:2] != [HEADER, DETAIL]:
        raise LookupError("备源四档资金字段有变")
    today = dt.datetime.now(CN).date().isoformat()
    rows = {}
    for record in records[2:]:
        if len(record) != 9 or not day(record[0]) or record[0] > today:
            continue
        amounts = [_value(v, "万") for v in record[1::2]]
        ratios = [_value(v, "%") for v in record[2::2]]
        if None in amounts or None in ratios:
            continue
        # Four rounded amounts (±50 yuan each) and four percentages (±.005 pp)
        # should net to zero, allowing for the feed's floating-point truncation.
        if (abs(sum(amounts)) > 200 + sum(map(abs, amounts)) * 1e-6
                or abs(sum(ratios)) > .020001
                or any(a * p < 0 for a, p in zip(amounts, ratios))):
            continue
        huge, large, medium, small = amounts
        row = dict(date=record[0], main=huge + large, ratio=round(sum(ratios[:2]), 2),
                   small=small, medium=medium, large=large, huge=huge, close=None, change=None)
        if record[0] in rows and row != rows[record[0]]:
            raise LookupError("备源同日资金数据冲突")
        rows[record[0]] = row
    if not rows:
        raise LookupError("备源暂无有效四档资金数据")
    return dict(code=code, name=match[1], rows=[rows[k] for k in sorted(rows)[-10:]],
                source="证券之星", url=PAGE.format(code))


def _price(raw, reference):
    if len(raw) < 6:
        return None
    op, close, high, low = map(number, raw[1:5])
    if None in (op, close, high, low) or not 0 < low <= min(op, close) <= max(op, close) <= high:
        return None
    prev = number(reference)
    return close, round((close / prev - 1) * 100, 2) if prev and prev > 0 else None


def _local(code, dates):
    if not market.DB.is_file():
        return {}
    conn = market.connect()
    try:
        bars = market.get(conn, code)
    finally:
        conn.close()
    return {r[0]: price for r in bars if len(r) >= 7 and r[0] in dates and r[6] > 0
            and (price := _price(r, r[5]))}


def _recent(code, dates):
    symbol = ("sh" if code.startswith("6") else "sz") + code
    start, end = min(dates), max(dates)
    span = (dt.date.fromisoformat(end) - dt.date.fromisoformat(start)).days + 1
    # Two isolated missing dates can straddle a full window of cached prices.
    url = KLINE.format(symbol, start, end, min(120, max(10, span)))
    raw = json.loads(read(url, "https://gu.qq.com/", timeout=4, limit=64000))
    if not isinstance(raw, dict) or raw.get("code") != 0 or not isinstance(raw.get("data"), dict):
        return {}
    data = raw["data"].get(symbol)
    if not isinstance(data, dict) or not isinstance(data.get("day"), list):
        return {}
    # A daily close from the previous session is not a valid ex-rights
    # reference. Only the matching session's own quote can supply this field.
    quote = data["qt"].get(symbol) if isinstance(data.get("qt"), dict) else None
    if isinstance(quote, list) and len(quote) >= 3 and quote[2] != code:
        return {}
    if not isinstance(quote, list) or len(quote) < 31:
        quote = None
    result = {}
    for bar in data["day"]:
        if (not isinstance(bar, list) or len(bar) < 6 or day(bar[0]) not in dates
                or (number(bar[5]) or 0) <= 0):
            continue
        same = (quote and str(quote[30])[:8] == bar[0].replace("-", "")
                and number(quote[3]) == number(bar[2]))
        price = _price(bar, quote[4] if same else None)
        if price:
            if bar[0] in result and result[bar[0]] != price:
                raise LookupError("同日价格不一致")
            result[bar[0]] = price
    return result


def prices_for(code, dates):
    """Use unadjusted closes only. Leave returns blank without a genuine reference."""
    try:
        prices = _local(code, dates)
    except (ValueError, TypeError, OSError, LookupError, sqlite3.Error, EOFError, zlib.error):
        prices = {}
    sources = ["本地"] if prices else []
    if missing := dates - prices.keys():
        try:
            tail = _recent(code, missing)
        except (ValueError, TypeError, OSError, LookupError, zlib.error):
            tail = {}
        if tail:
            prices.update(tail)
            sources.append("腾讯")
    return prices, sources


def history(code):
    if not isinstance(code, str) or not re.fullmatch(r"(?:60[0-9]|68[89]|00[0-9]|30[01])[0-9]{3}", code):
        raise LookupError("备源仅支持沪深 A 股")
    try:
        data = parse(code, read(PAGE.format(code), "https://stock.quote.stockstar.com/",
                                timeout=5, limit=96000))
    except (ValueError, TypeError, OSError, LookupError, zlib.error) as exc:
        raise LookupError("证券之星资金明细暂不可用") from exc
    prices, sources = prices_for(code, {r["date"] for r in data["rows"]})
    for row in data["rows"]:
        row["close"], row["change"] = prices.get(row["date"], (None, None))
    note = "备源近 10 个交易日。主力净额和占比分别由超大单、大单的显示值相加，存在舍入差异。"
    if sources:
        note += "价格按日期匹配" + "及".join(sources) + "不复权日线。"
    if any(r["change"] is None for r in data["rows"]):
        note += "缺少同日价格或参考价时，相应项目留空。"
    return dict(data, note=note)
