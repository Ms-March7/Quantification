"""Dated lookup tables. These never define the backtest universe."""
from __future__ import annotations

import csv
import json
import datetime as dt
import re
from functools import lru_cache

from .benchmarks import catalog
from .paths import DATA


def records(name):
    with (DATA/name).open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            if dt.date.fromisoformat(row["date"]).isoformat() != row["date"]:
                raise ValueError("目录日期无效")
            yield row


@lru_cache(maxsize=1)
def fund_products():
    data = json.loads((DATA / "fund-products.json").read_bytes())
    dt.date.fromisoformat(data["date"])
    if (not data["lof"] or len(set(data["day"])) != len(data["day"])
            or any(not re.fullmatch("[15][0-9]{5}", code) for code in [*data["lof"], *data["day"]])
            or any(len(row) != 2 or not all(isinstance(s, str) for s in row) for row in data["lof"].values())):
        raise ValueError("基金产品名录无效")
    return data


@lru_cache(maxsize=1)
def tables():
    funds, baskets = {}, {}
    dates = set()
    for row in records("etf-library.csv"):
        key = row["code"]
        if (not re.fullmatch("[15][0-9]{5}", key) or key in funds or not row["name"]
                or not row["manager"] or not row["kind"]):
            raise ValueError("ETF 目录含无效或重复代码")
        funds[key] = [row[k] for k in ("name", "kind", "manager", "reference")]
        dates.add(row["date"])
    if len(dates) != 1 or any(f["code"] not in funds for idx in catalog().values() for f in idx["funds"]):
        raise ValueError("请核对 ETF 目录日期和指数映射")
    raw = json.loads((DATA / "index-members.json").read_bytes())
    for symbol, group in raw["indices"].items():
        codes, date = group["codes"], group["date"]
        if (symbol not in catalog() or dt.date.fromisoformat(date).isoformat() != date
                or not codes or len(set(codes)) != len(codes)
                or not all(re.fullmatch("(?:[036][0-9]{5}|92[0-9]{4}|(?:900|20[01])[0-9]{3})", code) and
                           raw["names"].get(code) for code in codes)):
            raise ValueError("成分名单日期或代码错误")
        baskets[symbol] = dict(date=date, members={code: raw["names"][code] for code in codes})
    display = {key: dict(date=b["date"], size=len(b["members"])) for key, b in baskets.items()}
    products = fund_products()
    date = dates.pop()
    today = set(products["day"])
    # A separately refreshed ETF list must never inherit trading permissions
    # from an old snapshot. Keep the rest of the library operational.
    trading = {}
    if products["date"] == date and today <= funds.keys():
        trading = {code: "T+0" if code in today else "T+1" for code in funds}
    listed = {k: row[0] for k, row in products["lof"].items()}
    return dict(funds=funds, date=date, baskets=display, trading=trading, lof=listed), baskets


def directory():
    return tables()[0]


def constituents(symbol):
    group = tables()[1].get(symbol)
    if not group:
        raise ValueError("该指数暂未收录成分")
    return dict(symbol=symbol, **group)
