"""Small, bounded local record of published daily flows. Never write intraday rows."""
from __future__ import annotations

import datetime as dt
import gzip
import json
import math
import re
from threading import RLock
import zlib

from .paths import CAPITAL, LOCAL, checked_file, ensure_directory
from .publicfeed import CN, day
from .storage import save_bytes

CAP = 1024 * 1024
RAW_CAP = 4 * CAP
LIMIT = 96
KEYS = ("date", "via", "main", "ratio", "huge", "large", "medium", "small", "close", "change", "net")
SOURCES = {
    "em": ("东方财富", "https://data.eastmoney.com/zjlx/{}.html"),
    "star": ("证券之星", "https://stock.quote.stockstar.com/capital_{}.shtml"),
    "sina": ("新浪财经", "https://finance.sina.com.cn/realstock/company/{}/nc.shtml"),
}
_lock = RLock()
_ERRORS = (OSError, ValueError, TypeError, KeyError, IndexError, EOFError, RuntimeError, OverflowError, zlib.error)


def identify(code, via):
    title, template = SOURCES[via]
    value = ("sh" if code.startswith("6") else "sz") + code if via == "sina" else code
    return title, template.format(value)


def _records():
    path = checked_file(CAPITAL)
    if not path.exists():
        return {}
    if path.stat().st_size > CAP:
        raise ValueError("资金缓存超过限制")
    with gzip.open(path, "rb") as src:
        raw = src.read(RAW_CAP + 1)
    if len(raw) > RAW_CAP:
        raise ValueError("资金缓存解压超限")
    data = json.loads(raw)
    if not isinstance(data, dict) or data.get("v") != 1:
        raise ValueError("资金缓存版本不匹配")
    items = data.get("items")
    if not isinstance(items, dict) or len(items) > LIMIT:
        raise ValueError("资金缓存目录损坏")
    return items


def _checked(row, series, today):
    if not isinstance(row, list) or len(row) != len(KEYS) or not day(row[0]) or row[0] > today:
        raise ValueError("日期无效")
    if row[1] not in (("sina",) if series == "trades" else ("em", "star")):
        raise ValueError("资金来源不匹配")
    if any(v is not None and (type(v) not in (int, float) or not math.isfinite(v) or abs(v) > 1e15)
           for v in row[2:]) or row[2] is None:
        raise ValueError("资金数值无效")
    item = dict(zip(KEYS, row))
    if item["close"] is not None and item["close"] <= 0:
        raise ValueError("收盘价无效")
    if series == "trades":
        parts = row[4:8]
        if None in parts or item["net"] is None or abs(sum(parts) - item["net"]) > .05 or row[2] != parts[0]:
            raise ValueError("分单不符")
    elif None not in row[4:6] and abs(row[2] - row[4] - row[5]) > max(1, abs(row[2]) * 1e-6):
        raise ValueError("主力净额不符")
    return item


def snapshot(code, series):
    """Always rebuild links from a fixed source table, never trust cached URLs."""
    try:
        with _lock:
            entry = _records().get(series + "/" + code)
        if not isinstance(entry, list) or len(entry) != 3:
            return None
        name, stamp, raw = entry
        if not isinstance(name, str) or not 0 < len(name) <= 40 or not isinstance(raw, list) or not 0 < len(raw) <= 120:
            return None
        now = dt.datetime.now(CN)
        if not isinstance(stamp, str) or not re.fullmatch(r"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d", stamp):
            return None
        if dt.datetime.fromisoformat(stamp).replace(tzinfo=CN) > now + dt.timedelta(minutes=5):
            return None
        rows = [_checked(row, series, now.date().isoformat()) for row in raw]
        if any(a["date"] >= b["date"] for a, b in zip(rows, rows[1:])) or rows[-1]["date"] > stamp[:10]:
            return None
        label, link = identify(code, rows[-1]["via"])
        return dict(code=code, name=name, rows=rows, source=label, url=link,
                    series=series, savedAt=stamp, note="")
    except _ERRORS:
        return None


def _encode(items):
    raw = json.dumps({"v": 1, "items": items}, ensure_ascii=False,
                     allow_nan=False, separators=(",", ":")).encode()
    return gzip.compress(raw, compresslevel=2, mtime=0) if len(raw) <= RAW_CAP else None


def save(doc, *, now=None):
    """A failed cache write must never make live figures disappear."""
    now = now or dt.datetime.now(CN)
    day_end = now.date().isoformat()
    today_closed = now.time() >= dt.time(15, 5)
    cutoff = [r for r in doc["rows"] if r["date"] < day_end or (r["date"] == day_end and today_closed)]
    if not cutoff:
        return False
    key = doc["series"] + "/" + doc["code"]
    rows = [[r.get(k) for k in KEYS] for r in cutoff[-120:]]
    try:
        for row in rows:
            _checked(row, doc["series"], day_end)
        if any(a[0] >= b[0] for a, b in zip(rows, rows[1:])):
            return False
        with _lock:
            items = _records()
            old = items.get(key)
            if old:
                if len(old) != 3 or not old[2] or old[2][-1][0] > rows[-1][0]:
                    return False
                if old[2] == rows or (len(old[2]) > len(rows) and rows[-1][0] == old[2][-1][0]):
                    return False
                del items[key]
            items[key] = [doc["name"][:40], now.strftime("%Y-%m-%d %H:%M:%S"), rows]
            while len(items) > LIMIT:
                del items[next(iter(items))]
            archive = _encode(items)
            while (not archive or len(archive) > CAP) and len(items) > 1:
                del items[next(iter(items))]
                archive = _encode(items)
            if not archive or len(archive) > CAP:
                return False
            ensure_directory(LOCAL)
            return save_bytes(CAPITAL, archive)
    except _ERRORS:
        return False
