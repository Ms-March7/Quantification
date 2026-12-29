"""On-demand chart history. Keep the recent response and studies independent."""
from __future__ import annotations

from collections import Counter, OrderedDict
from contextlib import closing
from functools import lru_cache, wraps
import http.client
import math
import sqlite3
import struct
import threading
import time
import zlib

from . import fund_actions

OVERLAP = 6
HK_PAGE = 640
ERRORS = (OSError, ValueError, TypeError, LookupError, ArithmeticError, http.client.HTTPException,
          EOFError, zlib.error, struct.error, sqlite3.Error)
_lock = threading.Lock()
_sent = 0.0


def _pages(limit):
    """Bound memory and let an incomplete page be retried without evicting other symbols."""
    def decorate(fetch):
        items, lock = OrderedDict(), threading.Lock()

        @wraps(fetch)
        def get(*key):
            with lock:
                if key in items:
                    items.move_to_end(key)
                    return items[key]
            result = fetch(*key)
            with lock:
                items[key] = result
                if len(items) > limit:
                    items.popitem(last=False)
            return result

        def discard(*key):
            with lock:
                items.pop(key, None)

        def clear():
            with lock:
                items.clear()

        get.discard, get.cache_clear = discard, clear
        return get
    return decorate


def release():
    _listed.cache_clear()
    _mainland.cache_clear()
    fund_actions.release()
    _hk_page.cache_clear()


@lru_cache(maxsize=2)
def _listed(region, revision):
    from . import breadth_store as store
    with closing(store.connect(region, timeout=.15)) as db:
        if not (store.read(db, "status") or {}).get("ready"):
            return {}
        current = store.read(db, "members") or {}
        dates = (store.read(db, "history") or {}).get("listed", {})
        return {k: dates[k] for k in current if dates.get(k)}


def listing(symbol):
    """Use the current issuer's verified start when the optional market library exists."""
    from . import breadth_store as store
    region = "hk" if symbol.startswith("hk") else "cn"
    if region == "cn" and symbol[2] in "15":
        return ""
    try:
        stamp = store.location(region).stat().st_mtime_ns
        return _listed(region, stamp).get(symbol[2:], "")
    except ERRORS:
        return ""


def market_days(symbol):
    """Use published session dates only, independently of a draft market update."""
    from . import breadth_store as store
    region = "hk" if symbol.startswith("hk") else "cn"
    try:
        if not store.location(region).is_file():
            return ()
        with closing(store.connect(region, timeout=.15)) as db:
            if not (store.read(db, "status") or {}).get("ready"):
                return ()
            return tuple(sorted(store.read(db, "calendar")["days"]))
    except ERRORS:
        return ()


def _local_path(code):
    """Recover reviewed ex-date references, never construct high/low or volume from the path."""
    from . import breadth_store as store
    try:
        with closing(store.connect("cn", timeout=.15)) as db:
            if not (store.read(db, "status") or {}).get("ready"):
                return {}
            cal = store.read(db, "calendar")
            days = [d for d in cal["days"] if d >= cal["signals"][0]]
            hit = db.execute("SELECT body FROM items WHERE key=?", ("p"+code,)).fetchone()
            return store.stock_path(hit[0], days) if hit else {}
    except ERRORS:
        return {}


def _local_input(key):
    from . import breadth_store as store
    try:
        with closing(store.connect("cn", sources=True, timeout=.15)) as db:
            return store.read(db, key)
    except ERRORS:
        return None


def _fund(code, end):
    # The legacy two-decimal fund feed creates spurious ex-dates. K2 gives
    # actual three-decimal prices, volume in units and turnover in yuan.
    from . import breadth_source, breadth_tapes, sina_mainland
    feed = breadth_source.Feed()
    symbol = ("sh" if code[0] == "5" else "sz")+code
    raw = sina_mainland.download(feed, symbol)
    rows, missing = [], False
    for d, o, c, h, l, _, units, value in sina_mainland.series(raw.encode("ascii"), symbol):
        if d > end:
            break
        if units == 0:
            continue
        if not breadth_tapes.valid_price(o,c,h,l) or not 0 < units < 1e15:
            raise ValueError("早期基金量价异常")
        hands = round(units/100, 2)
        amount = breadth_tapes.valid_amount(hands, value/10000, l, h) or None
        missing |= amount is None
        rows.append([d,o,c,h,l,rows[-1][2] if rows else None,hands,amount,None])
    if not rows:
        raise ValueError("未取得早期基金量价")
    if len(rows)>OVERLAP:
        url = "https://finance.sina.com.cn/realstock/company/"+symbol+"/qfq.js"
        levels = fund_actions.adjustments(feed.get(url), symbol)
        fund_actions.references(rows, fund_actions.calendar(code, end), levels)
    return rows, "新浪", missing


@_pages(6)
def _mainland(code, end, listed):
    """An earlier prefix never replaces the live end of a series."""
    if code[0] in "15":
        return _fund(code, end)

    from . import breadth_actions, breadth_history, breadth_source, breadth_tapes, sina_mainland
    feed = breadth_source.Feed()
    first = max("1990-01-01", listed)
    ticker = sina_mainland.symbol(code)
    primary, extra = [], []
    names = []
    try:
        primary = breadth_history.sohu(feed, code, end, listed=listed)
        if primary:
            names.append("搜狐")
    except ERRORS:
        pass
    try:
        raw = _local_input("sina:"+ticker) or sina_mainland.download(feed, ticker)
        extra = sina_mainland.series(raw.encode("ascii"), ticker)
        if extra:
            names.append("新浪")
    except ERRORS:
        pass
    if not extra and not primary:
        raise ValueError("早期日线暂不可用")
    days = {r[0] for r in primary} | {r[0] for r in extra}
    stats = Counter()
    rows = breadth_tapes.mainland(primary, extra, first, end+"~", days, stats, code=code)
    if not rows:
        raise ValueError("早期日线未能核实")
    path = _local_path(code)
    changes = _local_input("ex:"+code) or {}
    if changes.get("changes"):
        breadth_actions.reconcile(rows, changes["changes"], stats)
    missing = False
    for row in rows:
        key = row[0]
        known = path.get(key)
        if known:
            op, close, reference = known
            if abs(op-row[1]) > .005 or abs(close-row[2]) > .005:
                raise ValueError("早期成交价与本地数据不一致")
            row[5] = reference
        if not row[7]:
            row[7] = None
            missing = True
    served = {r[0] for r in rows}
    if any(first <= d <= end and d not in served for d in path):
        raise ValueError("早期日线有未核实的缺口")
    return rows, "、".join(names), missing


def _matches(a, b):
    return (a[0] == b[0] and a[1:5] == b[1:5] and abs(a[6]-b[6]) <= 1.01)


def mainland(symbol, recent, full):
    """Request older data only when the initial 2021 window can omit earlier trades."""
    first = recent[0][0]
    listed = listing(symbol)
    if (listed and first <= listed) or (not listed and first > "2021-03-31") or first <= "1990-01-01":
        return recent, "all", "", ""
    if not full:
        return recent, "recent", "", ""
    n = min(len(recent), OVERLAP)
    key = symbol[2:], recent[n-1][0], listed
    with _lock:
        prefix, origin, missing = _mainland(*key)
        if len(prefix) < n or not all(_matches(a, b) for a, b in zip(prefix[-n:], recent[:n])):
            _mainland.discard(*key)
            raise ValueError("早期日线与当前图表未能接续")
        rows = prefix[:-n] + recent
        state = "partial" if listed and rows[0][0] > listed else "all"
        if state == "partial":
            _mainland.discard(*key)
    return rows, state, origin if len(rows) > len(recent) else "", "部分早期成交额未核实" if missing else ""


def _pace():
    global _sent
    with _lock:
        due = max(_sent, time.monotonic())
        _sent = due+.32
    time.sleep(max(0, due-time.monotonic()))


def _signature(rows):
    return tuple(tuple(row[k] for k in ("time", "o", "c", "h", "l", "v")) for row in rows)


@_pages(32)
def _hk_page(symbol, basis, edge):
    from . import tape
    end = edge[-1][0]
    prefix = "https://web.ifzq.gtimg.cn/appstock/app/"
    adjusted = basis != "raw"
    endpoint = "hkfqkline" if adjusted else "fqkline"
    query = f"{symbol},day,,{end},{HK_PAGE},{basis if adjusted else ''}"
    _pace()
    data = tape.read_json(f"{prefix}{endpoint}/get?param={query}", symbol, timeout=6, compressed=True)
    raw = (data.get(basis+"day") if adjusted else None) or data.get("day") or []
    rows = tape.candles(raw, "day", {}, adjusted=adjusted)
    if (len(raw) != len(rows) or not len(edge) <= len(rows) <= HK_PAGE
            or _signature(rows[-len(edge):]) != edge or any(not math.isfinite(r["v"]) or r["v"] < 0 for r in rows)):
        raise ValueError("相邻港股日线日期、价格或成交量不同")
    activity = tape.hk_activity(raw)
    if not adjusted and len(rows) > len(edge) and not activity:
        try:
            _pace()
            activity = tape._hk_amounts(symbol, end)
        except ERRORS:
            activity = {}
    for r in rows:
        record = activity.get(r["time"])
        r["turn"] = None
        if record and abs(record[0]-r["v"]) < .01:
            r["a"], r["turn"] = record[1:]
    return rows


def hong_kong(symbol, basis, recent, full):
    """Overlap the same adjustment by six sessions. Stop at the current issue's listing."""
    listed = listing(symbol)
    rows = [r for r in recent if r["time"] >= listed] if listed else recent
    if not rows:
        raise ValueError("未取得该次上市后的港股日线")
    if (listed and rows[0]["time"] <= listed) or (not listed and len(rows) < HK_PAGE):
        return rows, "all"
    if not full:
        return rows, "recent"
    for _ in range(32):
        if len(rows) < OVERLAP:
            break
        key = symbol, basis, _signature(rows[:OVERLAP])
        try:
            page = _hk_page(*key)
        except ERRORS:
            break
        earlier = [b for b in page[:-OVERLAP] if b["time"] >= listed]
        rows = earlier + rows
        if listed and rows[0]["time"] <= listed or not listed and len(page) < HK_PAGE:
            return rows, "all"
        if not earlier or len(page) < HK_PAGE:
            _hk_page.discard(*key)
            break
    return rows, "partial"
