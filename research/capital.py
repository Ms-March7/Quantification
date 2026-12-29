"""Eastmoney daily order-size flows for Shanghai and Shenzhen A shares."""
from __future__ import annotations

import json
import re

from . import capital_backup
from .publicfeed import Snapshots, day, number, read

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
    for line in raw.get("klines", []):
        pieces = line.split(",")
        if len(pieces) != 13 or not day(pieces[0]):
            continue
        # Yuan for amounts. Percentages are in percentage points, not ratios.
        main, small, medium, large, huge, ratio, *_, close, change = map(number, pieces[1:])
        if main is None or close is None or close <= 0:
            continue
        if None not in (large, huge) and abs(main - large - huge) > max(1, abs(main) * 1e-6):
            continue
        rows[pieces[0]] = dict(date=pieces[0], main=main, ratio=ratio, small=small, medium=medium,
                              large=large, huge=huge, close=close, change=change)
    if not rows:
        raise LookupError("尚无有效的资金数据")
    return dict(code=code, name=str(raw.get("name") or code)[:40], source="东方财富",
                url="https://data.eastmoney.com/zjlx/" + code + ".html", note="",
                rows=[rows[k] for k in sorted(rows)[-120:]])


def history(code):
    if not re.fullmatch(r"(?:60[0-9]|68[89]|00[0-9]|30[01])[0-9]{3}", code):
        raise ValueError("资金流向目前支持沪深 A 股")
    url = HISTORY.format(market=int(code.startswith("6")), code=code)
    def load():
        try:
            return parse(code, read(url, REFERER, limit=160_000, timeout=5))
        except (LookupError, OSError, ValueError, TypeError, AttributeError):
            # Return a complete alternative series. Do not silently splice
            # individual observations from sources with different precision.
            return capital_backup.history(code)
    return _cache.get(code, load)
