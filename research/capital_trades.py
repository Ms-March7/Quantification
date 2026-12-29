"""Sina's per-trade distribution. Its largest bucket is not an Eastmoney order flow."""
from __future__ import annotations

import datetime as dt
import json
import re

from . import capital_backup, stocktree
from .capital_store import identify
from .publicfeed import CN, day, number, read

FEED = ("https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/"
        "MoneyFlow.ssl_qsfx_lscjfb?page=1&num=120&sort=opendate&asc=0&daima={}")


def parse(source):
    data = json.loads(source)
    if not isinstance(data, list) or not 0 < len(data) <= 120:
        raise LookupError("没有可核对的成交分档")
    today = dt.datetime.now(CN).date().isoformat()
    rows = {}
    for item in data:
        if not isinstance(item, dict):
            continue
        stamp = day(item.get("opendate"))
        if not stamp or stamp > today:
            continue
        trade = number(item.get("trade"))
        net = number(item.get("netamount"))
        parts = [number(item.get(f"r{i}_net")) for i in range(4)]
        gross = [number(item.get(f"r{i}")) for i in range(4)]
        if net is None or not trade or trade < 0 or None in parts or None in gross:
            continue
        if sum(gross) <= 0 or abs(sum(parts) - net) > .05:
            continue
        if any(g < 0 or abs(v) > g + .01 for g, v in zip(gross, parts)):
            continue
        # Preserve the source's four distinct per-trade buckets. The price in
        # this feed is a trade sample. It must never become an official close.
        row = dict(date=stamp, via="sina", main=parts[0], ratio=None, huge=parts[0],
                   large=parts[1], medium=parts[2], small=parts[3], net=net, sample=trade)
        if stamp in rows and row != rows[stamp]:
            raise LookupError("同日成交分档不一致")
        rows[stamp] = row
    if not rows:
        raise LookupError("未取得有效成交分档")
    return [rows[d] for d in sorted(rows)]


def history(code):
    if not re.fullmatch(r"(?:60[0-9]|68[89]|00[0-9]|30[01])[0-9]{3}", code):
        raise ValueError("成交分档仅支持沪深 A 股")
    label, link = identify(code, "sina")
    symbol = ("sh" if code.startswith("6") else "sz") + code
    rows = parse(read(FEED.format(symbol), link, limit=128_000, timeout=6))
    prices, sources = capital_backup.prices_for(code, {r["date"] for r in rows})
    # The response does not repeat the ticker. A price series for this ticker
    # is required to guard against obviously unrelated responses or redirects.
    paired = []
    for row in rows:
        row["close"], row["change"] = prices.get(row["date"], (None, None))
        trade = row.pop("sample")
        if row["close"]:
            paired.append(abs(trade / row["close"] - 1) <= .08)
    if not paired or sum(paired[-10:]) < .8 * len(paired[-10:]):
        raise LookupError("无法核对成交分档与本股价格")
    title = next((name for k, name, *_ in stocktree.directory()["stocks"] if k == code), code)
    note = "按单笔成交金额分档，特大单单独统计。各档合计为全部成交净额。"
    if sources:
        note += "收盘价按日期匹配" + "及".join(sources) + "不复权日线。"
    return dict(code=code, name=title, source=label, url=link, rows=rows, note=note)
