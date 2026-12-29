"""Listed fund events. Keep the fund's dates separate from the exchange price change."""
from __future__ import annotations

from bisect import bisect_left, bisect_right
import datetime as dt
from decimal import Decimal, ROUND_HALF_UP
from functools import lru_cache
from html import unescape
import json
import math
import re
import time

from .publicfeed import day, read

URL = "https://fundf10.eastmoney.com/fhsp_{}.html"


def _cells(table):
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", table, re.S | re.I):
        cols = [re.sub(r"\s+", "", unescape(re.sub("<[^>]*>", "", s))) for s in
                re.findall(r"<t[dh]\b[^>]*>(.*?)</t[dh]>", row, re.S | re.I)]
        if cols:
            yield cols


def parse(code, page):
    title = re.search(r"<title>([^<]*)</title>", page, re.I)
    if not title or f"({code})" not in title[1] or "基金分红送配" not in title[1]:
        raise ValueError("基金分配页代码不符")
    tables = {}
    for table in re.findall(r"<table\b[^>]*>(.*?)</table>", page, re.S | re.I):
        rows = list(_cells(table))
        if rows and len(rows[0]) >= 2:
            tables[tuple(rows[0][1:])] = rows[1:]
    cash = tables.get(("权益登记日", "除息日", "每10份分红", "分红发放日"))
    units = tables.get(("拆分折算日", "拆分类型", "拆分折算比例"))
    if not cash or not units:
        raise ValueError("基金分配表结构改变")
    items = {}
    for cols in cash:
        if len(cols) == 1 and cols[0].startswith("暂无分红"):
            continue
        if len(cols) != 5 or not all(day(cols[i]) for i in (1, 2, 4)) or cols[1] > cols[2] or cols[4] < cols[2]:
            raise ValueError("基金分红日期异常")
        match = re.fullmatch(r"每10份派现金(\d+(?:\.\d+)?)元", cols[3])
        if not match or not 0 < float(match[1]) < 1e6 or ("息", cols[2]) in items:
            raise ValueError("基金分红数值异常")
        amount = float(match[1])
        items["息", cols[2]] = dict(kind="息", base=cols[2], record=cols[1], paid=cols[4],
                                   text=f"每 10 份派 {amount:.10g} 元", cash=amount/10)
    for cols in units:
        if len(cols) == 1 and cols[0].startswith("暂无拆分"):
            continue
        if len(cols) != 4 or not day(cols[1]) or cols[2] not in ("份额折算", "份额分拆", "份额合并"):
            raise ValueError("基金折算记录异常")
        match = re.fullmatch(r"1[:：](\d+(?:\.\d+)?)", cols[3])
        if not match or not 0 < float(match[1]) < 1e5 or ("折", cols[1]) in items:
            raise ValueError("基金折算比例异常")
        multiple = float(match[1])
        items["折", cols[1]] = dict(kind="拆" if cols[2] == "份额分拆" else "折", base=cols[1],
                                    text=f"1 份变为 {multiple:.10g} 份", multiple=multiple)
    return sorted(items.values(), key=lambda e: e["base"])


@lru_cache(maxsize=64)
def _plans(code, interval):
    if not re.fullmatch(r"[15][0-9]{5}", code):
        raise ValueError("场内基金代码不符")
    page = read(URL.format(code), "https://fundf10.eastmoney.com/", limit=260_000, timeout=4)
    return parse(code, page)


def calendar(code, asof):
    # The exchange history prefix and the latest chart share one disclosure page.
    plans = _plans(code, int(time.monotonic() // 900))
    return [r.copy() for r in plans if r["base"] <= asof]


def release():
    _plans.cache_clear()


def _candidates(dates, rule):
    # A split changes the next traded price. A fund NAV ex-date can differ from
    # the secondary-market ex-date (notably LOFs and listed money funds).
    date = rule["base"]
    first = bisect_left(dates, date) if "cash" in rule else bisect_right(dates, date)
    for i in range(first, min(len(dates), first+(2 if "cash" in rule else 1))):
        if i and (dt.date.fromisoformat(dates[i])-dt.date.fromisoformat(date)).days <= 10:
            yield i


def match(rows, plans, *, derived=()):
    """Match only observed reference changes. Never edit the published price from a plan."""
    dates = [b[0] for b in rows]
    results = {}
    for rule in plans:
        for i in _candidates(dates, rule):
            d, previous, ref = dates[i], rows[i-1][2], rows[i][5]
            if not ref or abs(previous-ref) < .0005:
                continue
            if "cash" in rule:
                ok = abs(previous-ref-rule["cash"]) <= .00101
            else:
                # A NAV-based official reference can differ from close / ratio.
                ok = abs(ref*rule["multiple"]/previous-1) < .03 and abs(rule["multiple"]-1) > .03
            if ok:
                results[d] = dict(rule, date=d, calculated=d in derived) if d not in results else None
                break
    return [v for v in results.values() if v]


def adjustments(payload, ticker):
    """Only accept the literal same-code Sina table. Never evaluate remote scripts."""
    pattern = rb"\s*var\s+"+ticker.encode()+rb"qfq\s*=\s*(\{.+\})\s*;?\s*"
    raw = re.fullmatch(pattern, payload.partition(b"/*")[0], re.S)
    if not raw:
        raise ValueError("基金复权代码不符")
    doc = json.loads(raw[1])
    data = doc.get("data") if isinstance(doc, dict) else None
    if not isinstance(data, list) or not 1 <= len(data) <= 2500 or doc.get("total") != len(data):
        raise ValueError("基金复权表不完整")
    levels = {}
    for r in data:
        d = day(r["d"])
        s, u = float(r["s"]), float(r["u"])
        if not d or d in levels or not 0 < s < 1e6 or not math.isfinite(u) or abs(u) > 1e6:
            raise ValueError("基金复权项无效")
        levels[d] = s, u
    if min(levels) != "1900-01-01":
        raise ValueError("基金初始复权项缺失")
    previous = levels.pop("1900-01-01")
    changes = {}
    for d, (s, u) in sorted(levels.items()):
        ratio, cash = previous[0]/s, (previous[1]-u)*s
        if not math.isclose(ratio, 1, rel_tol=1e-8) or abs(cash) > 1e-8:
            changes[d] = ratio, cash
        previous = s, u
    return changes


def references(rows, plans, changes):
    """Rebuild only the old three-decimal prefix. Stop if the sources disagree."""
    dates = [r[0] for r in rows]
    expected = {d:v for d,v in changes.items() if dates[0] < d <= dates[-1]}
    used = set()
    for rule in plans:
        if not dates[0] <= rule["base"] <= dates[-1]:
            continue
        candidates = list(_candidates(dates, rule))
        if not candidates:
            continue
        for i in candidates:
            d = dates[i]
            ratio, cash = expected.get(d, (1, 0))
            if (d in used or d not in expected or abs(rule.get("multiple", 1)-ratio) > .000051 or
                    abs(rule.get("cash", 0)-cash) > .00001):
                continue
            px = Decimal(str(rows[i-1][2]))/Decimal(str(ratio))-Decimal(str(cash))
            reference = float(px.quantize(Decimal(".001"), rounding=ROUND_HALF_UP))
            if not reference > 0:
                raise ValueError("早期折算价格无效")
            rows[i][5] = reference
            used.add(d)
            break
        else:
            raise ValueError("早期基金分配未能复核")
    if used != expected.keys():
        raise ValueError("早期基金折算未能复核")
    return used
