"""Daily order flows and per-trade flows. The two measures never share a series."""
from __future__ import annotations

import datetime as dt
import json
import re

from . import capital_backup, capital_store, capital_trades
from .publicfeed import CN, Snapshots, day, number, read

REFERER = "https://data.eastmoney.com/zjlx/detail.html"
HISTORY = ("https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?"
           "lmt=120&klt=101&secid={market}.{code}&fields1=f1,f2,f3,f7&"
           "fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63")
_cache = Snapshots(64, 90, 6 * 3600)


def parse(code, source):
    raw = json.loads(source).get("data")
    if not raw or raw.get("code") != code or raw.get("market") != int(code.startswith("6")):
        raise LookupError("未取得该证券的资金流向")
    rows = {}
    today = dt.datetime.now(CN).date().isoformat()
    for line in raw.get("klines", []):
        if not isinstance(line, str):
            continue
        pieces = line.split(",")
        if len(pieces) != 13 or not day(pieces[0]) or pieces[0] > today:
            continue
        # Yuan for amounts. Percentages are in percentage points, not ratios.
        main, small, medium, large, huge, ratio, *_, close, change = map(number, pieces[1:])
        if main is None or close is None or close <= 0:
            continue
        if None not in (large, huge) and abs(main - large - huge) > max(1, abs(main) * 1e-6):
            continue
        item = dict(date=pieces[0], main=main, ratio=ratio, small=small, medium=medium,
                    large=large, huge=huge, close=close, change=change, via="em")
        if pieces[0] in rows and rows[pieces[0]] != item:
            raise LookupError("同一日期出现不同的资金记录")
        rows[pieces[0]] = item
    if not rows:
        raise LookupError("尚无有效的资金数据")
    return dict(code=code, name=str(raw.get("name") or code)[:40], source="东方财富",
                url="https://data.eastmoney.com/zjlx/" + code + ".html", note="",
                rows=[rows[k] for k in sorted(rows)[-120:]])


def _orders(code):
    url = HISTORY.format(market=int(code.startswith("6")), code=code)
    try:
        return parse(code, read(url, REFERER, limit=160_000, timeout=5))
    except (LookupError, OSError, ValueError, TypeError, AttributeError):
        fallback = capital_backup.history(code)
        for row in fallback["rows"]:
            row["via"] = "star"
        return fallback


def _equivalent(a, b):
    """Cross-check four amounts at the backup's 0.01 万 precision, plus price and ratio."""
    if a["date"] != b["date"] or a["via"] == "sina" or b["via"] == "sina":
        return False
    if a.get("close") and b.get("close") and abs(a["close"] - b["close"]) > .005:
        return False
    if a.get("ratio") is None or b.get("ratio") is None or abs(a["ratio"] - b["ratio"]) > .020001:
        return False
    for key in ("huge", "large", "medium", "small", "main"):
        if a.get(key) is None or b.get(key) is None:
            return False
        margin = 100 if key == "main" else 50
        if abs(a[key] - b[key]) > margin + max(abs(a[key]), abs(b[key])) * 1e-6:
            return False
    return True


def reconcile(saved, live):
    """Join adjacent observations only after validating the overlapping sessions.

    A different method, a conflicting revision or a gap keeps both series distinct.
    A short response does not erase a longer history with the same closing date.
    """
    if not saved or saved["code"] != live["code"] or saved["series"] != live["series"]:
        return live
    old, new = saved["rows"], live["rows"]
    if old[-1]["date"] > new[-1]["date"]:
        return dict(saved, offline=True, note="在线数据截止日更早，保留较新的本地记录。")
    protect = new[0]["via"] == "star" and any(r["via"] == "em" for r in old)
    if not protect and old[0]["date"] >= new[0]["date"] and len(new) >= len(old):
        return live
    start = max(old[0]["date"], new[0]["date"])
    prior = [row for row in old if row["date"] < start]
    earlier = [row for row in new if row["date"] < start]
    overlap = old[len(prior):]
    shared = [r for r in new if start <= r["date"] <= old[-1]["date"]]
    aligned = bool(shared) and [r["date"] for r in shared] == [r["date"] for r in overlap]
    same_feed = all(r["via"] == new[0]["via"] for r in overlap)
    checked = aligned and len(shared) >= 3 and all(_equivalent(a, b) for a, b in zip(overlap, shared))
    if not aligned or (not same_feed and not checked):
        if protect or len(old) > len(new):
            return dict(live, alternative=saved, separate=True)
        return live
    # Preserve the higher precision primary observations on a verified overlap.
    if checked and new[0]["via"] == "star":
        joined = earlier + old + new[len(earlier) + len(shared):]
        if len(shared) == len(new) and old[-1]["via"] == "em":
            return dict(saved, verified=True, note="已用证券之星逐日核对重合区间，保留东方财富原始精度。")
    else:
        joined = prior + new
    return dict(live, rows=joined[-120:], verified=checked and not same_feed)


def _cover(doc):
    spans = []
    for row in doc["rows"]:
        tag = row["via"]
        if not spans or tag != spans[-1]["via"]:
            name, url = capital_store.identify(doc["code"], tag)
            spans.append(dict(via=tag, source=name, url=url, start=row["date"]))
        spans[-1]["end"] = row["date"]
    return dict(doc, coverage=spans)


def history(code, *, series="orders", refresh=False):
    if not isinstance(code, str) or not re.fullmatch(r"(?:60[0-9]|68[89]|00[0-9]|30[01])[0-9]{3}", code):
        raise ValueError("资金流向目前支持沪深 A 股")
    if series not in ("orders", "trades"):
        raise ValueError("请选择订单或成交口径")

    def load():
        saved = capital_store.snapshot(code, series)
        try:
            current = capital_trades.history(code) if series == "trades" else _orders(code)
        except (LookupError, OSError, ValueError, TypeError, AttributeError):
            if not saved:
                raise LookupError("当前口径暂不可用")
            return _cover(dict(saved, offline=True, note="未获得新的数据，当前为本地历史。"))
        doc = reconcile(saved, dict(current, series=series))
        if doc.get("alternative"):
            doc["alternative"] = _cover(doc["alternative"])
        elif not doc.get("offline") and not doc.get("savedAt"):
            capital_store.save(doc)
        return _cover(doc)

    data = _cache.get((series, code), load, refresh=refresh)
    if data.get("offline"):
        return dict(data, stale=True, fetched=data["savedAt"])
    return data


def release():
    _cache.clear()
