"""A-share post-close disclosures. Keep periods, ranked sides and investor categories distinct."""
from __future__ import annotations

import datetime as dt
import json
import math
import re
import time
from collections import Counter, OrderedDict, defaultdict
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPException
from threading import Lock
from urllib.parse import urlencode

from . import quotes

SOURCE = "https://data.eastmoney.com/stock/tradedetail.html"
API = "https://datacenter-web.eastmoney.com/api/data/v1/get?"
DETAIL = "RPT_DAILYBILLBOARD_DETAILSNEW"
BUY = "RPT_BILLBOARD_DAILYDETAILSBUY"
SELL = "RPT_BILLBOARD_DAILYDETAILSSELL"
COMMON = "TRADE_DATE,SECUCODE,SECURITY_CODE,TRADE_ID,"
DETAIL_COLUMNS = COMMON + ("SECURITY_TYPE_CODE,SECURITY_NAME_ABBR,EXPLANATION,CHANGE_RATE,"
                           "CLOSE_PRICE,BILLBOARD_BUY_AMT,BILLBOARD_SELL_AMT,BILLBOARD_NET_AMT")
SIDE_COLUMNS = COMMON + "OPERATEDEPT_CODE,OPERATEDEPT_NAME,"
INVALID = "龙虎榜数据格式有变，请稍后重试"
UNAVAILABLE = "龙虎榜数据源暂时不可用，请稍后重试"
_calendars, _boards = OrderedDict(), OrderedDict()
_lock = Lock()
_loads = [Lock() for _ in range(8)]


def _regressed(before, after):
    """A transient empty or narrower release must not erase a same-day snapshot."""
    if not before.get("rows"):
        return False
    if not after.get("rows") or after.get("missing") and not before.get("missing"):
        return True
    if after.get("incomplete", 0) and not before.get("incomplete") and len(after["rows"]) <= len(before["rows"]):
        return True
    return any(n and not after.get("markets", {}).get(k) for k, n in before.get("markets", {}).items())


def _cached(cache, key, load, *, limit, ttl, refresh=False):
    # Coalesce parallel page loads. Even explicit refreshes share a short cooldown.
    with _loads[hash(key) % len(_loads)]:
        return _read_cache(cache, key, load, limit, ttl, refresh)


def _read_cache(cache, key, load, limit, ttl, refresh):
    with _lock:
        saved = cache.get(key)
        if saved and cache is _boards and (saved[1].get("missing") or saved[1].get("incomplete")):
            ttl = min(ttl, 60)
        if refresh or saved and saved[2]:
            ttl = min(ttl, 15)
        if saved and time.monotonic() - saved[0] < ttl:
            cache.move_to_end(key)
            return saved[1], saved[2]
    stale = False
    try:
        value = load()
        if saved and cache is _boards and _regressed(saved[1], value):
            value, stale = saved[1], True
    except LookupError:
        if not saved:
            raise
        value, stale = saved[1], True
    with _lock:
        cache[key] = (time.monotonic(), value, stale)
        cache.move_to_end(key)
        if len(cache) > limit:
            cache.popitem(last=False)
    return value, stale


def _request(report, columns, condition, size, page, sort):
    query = dict(reportName=report, columns=columns, pageNumber=page, pageSize=size,
                 source="WEB", client="WEB", sortColumns=sort,
                 sortTypes=",".join("-1" for _ in sort.split(",")))
    if condition:
        query["filter"] = condition
    try:
        doc = json.loads(quotes.fetch(API + urlencode(query), timeout=6, compressed=True, referer=SOURCE))
    except (OSError, EOFError, HTTPException, ValueError) as exc:
        raise LookupError(UNAVAILABLE) from exc
    if not isinstance(doc, dict):
        raise LookupError(INVALID)
    if doc.get("code") == 9201 and doc.get("result") is None:
        return [], 0
    result = doc.get("result") if doc.get("success") is True else None
    rows = result.get("data") if isinstance(result, dict) else None
    if not isinstance(rows, list) or len(rows) > size or not all(isinstance(r, dict) for r in rows):
        raise LookupError(INVALID)
    count = result.get("count")
    if type(count) is not int or count < len(rows):
        raise LookupError(INVALID)
    return rows, count


def _stamp(row):
    value = row.get("TRADE_DATE")
    if isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}(?: 00:00:00)?", value):
        try:
            return dt.date.fromisoformat(value[:10]).isoformat()
        except ValueError:
            pass
    raise LookupError(INVALID)


def _dates(code):
    # The date column alone is small, and reflects actual releases including holidays.
    where = '(SECURITY_TYPE_CODE="058001001")' + (f'(SECURITY_CODE="{code}")' if code else "")
    rows, _ = _request(DETAIL, "TRADE_DATE", where, 12 if code else 500, 1, "TRADE_DATE")
    dates = sorted({_stamp(r) for r in rows}, reverse=True)
    if not code and not dates:
        raise LookupError(UNAVAILABLE)
    return dates[:7]


def _records(day, report):
    side = "BUY" if report == BUY else "SELL"
    columns = DETAIL_COLUMNS if report == DETAIL else SIDE_COLUMNS + side
    sort = "TRADE_ID" if report == DETAIL else "TRADE_ID," + side + ",OPERATEDEPT_CODE"
    # The provider silently caps a page at 500 rows, even for a larger pageSize.
    rows, size, expected = [], 500, None
    for page in range(1, 13):
        batch, count = _request(report, columns, f"(TRADE_DATE='{day}')", size, page, sort)
        if expected is not None and expected != count:
            break
        expected = count
        if any(_stamp(r) != day for r in batch):
            raise LookupError(INVALID)
        rows.extend(batch)
        if len(rows) == count:
            return rows
        if len(batch) < size or len(rows) > count:
            break
    raise LookupError("龙虎榜披露条目未取全，请稍后重试")


def _number(value):
    if value is None or value == "":
        return None
    try:
        num = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return num if math.isfinite(num) and abs(num) < 1e16 and not isinstance(value, bool) else None


def _key(row):
    # The same stock can have multiple differently scoped filings on a single date.
    identifier = str(row.get("TRADE_ID") or "")
    ticker = row.get("SECUCODE")
    if not identifier.isdigit() or not isinstance(ticker, str) or ticker.split(".")[0] != row.get("SECURITY_CODE"):
        raise LookupError(INVALID)
    return ticker, identifier


def _ranked(rows, side):
    groups = defaultdict(list)
    for item in rows:
        amount, name = _number(item.get(side)), item.get("OPERATEDEPT_NAME")
        if amount is None or amount < 0 or not isinstance(name, str) or not name.strip():
            continue
        office = str(item.get("OPERATEDEPT_CODE") or "")
        if not office.isdigit() or office in ("0", "99999") or not re.search(r"营业部|分公司|总部", name):
            office = ""
        groups[_key(item)].append(dict(name=name.strip(), amount=amount, id=office))
    for entries in groups.values():
        entries.sort(key=lambda entry: (-entry["amount"], entry["name"]))
    return groups


def _branches(rows):
    # Never add the opposite-side field from a buy/sell ranking. The same broker can
    # appear in both. A conflicting second single-day filing gets no aggregate vote.
    daily = [r for r in rows if r["period"] == "day" and r["kind"] == "seats"]
    counts = Counter(r["code"] for r in daily)
    offices = {}
    for item in daily:
        code = item["code"]
        if counts[code] != 1:
            continue
        for side in ("buy", "sell"):
            for seat in item[side + "ers"]:
                if not seat["id"]:
                    continue
                key = seat["id"], seat["name"]
                covered = offices.setdefault(key, {})
                record = covered.setdefault(code, dict(code=code, buy=None, sell=None))
                record[side] = seat["amount"]
    result = []
    for (identifier, name), covered in offices.items():
        details = list(covered.values())
        def total(side):
            values = [r[side] for r in details if r[side] is not None]
            return round(sum(values), 2) if values else None
        result.append(dict(id=identifier, name=name, count=len(details), stocks=details,
                           buy=total("buy"), sell=total("sell")))
    result.sort(key=lambda x: (-x["count"], -(x["buy"] or 0), x["name"]))
    return result, sum(n > 1 for n in counts.values())


def _combine(day, details, buys, sells):
    buy, sell = _ranked(buys, "BUY"), _ranked(sells, "SELL")
    grouped = {}
    for item in details:
        if not item.get("SECURITY_TYPE_CODE"):
            raise LookupError(INVALID)
        if item["SECURITY_TYPE_CODE"] != "058001001":
            continue  # A shares only. In particular, do not mix B shares or convertibles.
        key = _key(item)
        ticker, identifier = key
        code, name = item["SECURITY_CODE"], item.get("SECURITY_NAME_ABBR")
        reason = item.get("EXPLANATION")
        if not re.fullmatch(r"[0-9]{6}\.(SH|SZ|BJ)", ticker) or not isinstance(name, str) or not isinstance(reason, str):
            raise LookupError(INVALID)
        period = "multi" if re.search(r"连续|累计|期间|[两二三四五六七八九十\d]+个交易日内", reason) else "day"
        kind = "credit" if re.search("融资买入|融券卖出", reason) else "seats"
        buyers, sellers = buy.get(key, []), sell.get(key, [])
        if any(s["name"] in ("自然人", "其他自然人", "中小投资者", "机构投资者") for s in buyers + sellers):
            kind = "groups"
        bid, ask, net = (_number(item.get("BILLBOARD_" + field + "_AMT")) for field in ("BUY", "SELL", "NET"))
        if kind != "seats" or bid is None or ask is None:
            net = None
        # Multiple regulatory triggers may describe the same ranked transactions.
        # Merge matching totals in one scope while preserving every stated reason.
        window = re.search(r"([两二三四五六七八九十\d]+)个交易日", reason) if period == "multi" else None
        signature = (code, period, window[1] if window else "", kind, bid, ask, net)
        if signature in grouped:
            old = grouped[signature]
            if reason not in old["reasons"]:
                old["reasons"].append(reason)
            if len(buyers) + len(sellers) > len(old["buyers"]) + len(old["sellers"]):
                old.update(id=identifier, buyers=buyers, sellers=sellers)
            continue
        change = _number(item.get("CHANGE_RATE"))
        grouped[signature] = dict(code=code, market=ticker[-2:], id=identifier, name=name, period=period,
                                  reasons=[reason], kind=kind, close=_number(item.get("CLOSE_PRICE")),
                                  change=None if change is None else change / 100,
                                  buy=bid, sell=ask, net=net, buyers=buyers, sellers=sellers)
    rows = list(grouped.values())
    branches, excluded = _branches(rows)
    incomplete = sum(any(r[side] is not None and not r[side + "ers"] for side in ("buy", "sell")) for r in rows)
    markets = {market: len({r["code"] for r in rows if r["market"] == market}) for market in ("SH", "SZ", "BJ")}
    return dict(day=day, rows=rows, branches=branches, markets=markets, excluded=excluded,
                incomplete=incomplete, missing=[],
                fetched=quotes.now().isoformat(timespec="seconds"), source=SOURCE)


def _load(day):
    details = _records(day, DETAIL)
    if not details:
        return _combine(day, [], [], [])
    sides, missing = [], []
    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = [pool.submit(_records, day, report) for report in (BUY, SELL)]
        for label, task in zip(("买榜", "卖榜"), pending):
            try:
                sides.append(task.result())
            except LookupError:
                sides.append([])
                missing.append(label)
    result = _combine(day, details, *sides)
    result["missing"] = missing
    return result


def board(day="", code="", *, refresh=False):
    """Return a complete date's board. A direct stock link selects its last disclosure."""
    if not isinstance(code, str) or (code and not re.fullmatch(r"[0-9]{6}", code)):
        raise ValueError("请输入六位 A 股代码")
    today = quotes.now().date().isoformat()
    if not isinstance(day, str) or (day and not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", day)):
        raise ValueError("交易日格式应为 YYYY-MM-DD")
    if day:
        try:
            dt.date.fromisoformat(day)
        except ValueError:
            raise ValueError("交易日无效") from None
        if day > today:
            raise ValueError("交易日不能晚于今天")
    try:
        dates, stale = _cached(_calendars, "", lambda: _dates(""), limit=48, ttl=120, refresh=refresh)
    except LookupError:
        if not day:
            raise
        dates, stale = [], True
    if code and not day:
        history, old = _cached(_calendars, code, lambda: _dates(code), limit=48, ttl=120, refresh=refresh)
        stale = stale or old
        day = history[0] if history else ""
    day = day or dates[0]
    ttl = 120 if not dates or day >= dates[0] else 6 * 3600
    data, previous = _cached(_boards, day, lambda: _load(day), limit=7, ttl=ttl, refresh=refresh)
    return dict(data, dates=dates, today=today, stale=previous or stale, focus=code)
