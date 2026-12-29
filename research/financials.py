"""Latest published metrics on demand. Not a point-in-time backtest input."""
from __future__ import annotations

import datetime as dt
import json
import math
import re
from functools import lru_cache
from urllib.parse import urlencode

from . import quotes
from .hongkong import optional

DETAIL_PERIODS = 52
BASE = "https://datacenter.eastmoney.com/securities/api/data/v1/get?"
CN = dict(revenue="TOTALOPERATEREVE", revenue_yoy="TOTALOPERATEREVETZ",
          profit="PARENTNETPROFIT", profit_yoy="PARENTNETPROFITTZ",
          recurring="KCFJCXSYJLR", recurring_yoy="KCFJCXSYJLRTZ",
          roe="ROEJQ", gross="XSMLL", net="XSJLL", debt="ZCFZL",
          eps="EPSJB", bps="BPS", cash_ps="MGJYXJJE", cash="NETCASH_OPERATE_PK",
          retained_ps="MGWFPLR", reserve_ps="MGZBGJ")
HK = dict(revenue="OPERATE_INCOME", revenue_yoy="OPERATE_INCOME_YOY",
          profit="HOLDER_PROFIT", profit_yoy="HOLDER_PROFIT_YOY",
          roe="ROE_AVG", gross="GROSS_PROFIT_RATIO", net="NET_PROFIT_RATIO", debt="DEBT_ASSET_RATIO",
          eps="BASIC_EPS", bps="BPS", cash_ps="PER_NETCASH_OPERATE", cash="NETCASH_OPERATE")
AMOUNTS = ("revenue", "profit", "recurring", "eps", "bps", "cash_ps", "cash", "retained_ps", "reserve_ps")
# The native income statement uses different item IDs for banks, insurers,
# securities firms and other issuers. The indicator table converts money to RMB.
HK_ITEMS = {"001003999":"revenue", "002003999":"revenue", "003003999":"revenue", "004001999":"revenue",
            "001025002":"profit", "002014002":"profit", "003015002":"profit", "004025002":"profit",
            **{f"00{i}027002":"eps" for i in range(1,5)}}


def _amount(value):
    if isinstance(value, bool):
        return None
    number = optional(value)
    return number if number is not None and abs(number) < 1e19 else None


def _date(value):
    try:
        return dt.date.fromisoformat(str(value)[:10]).isoformat()
    except ValueError:
        return None


def _query(ticker, report, columns, extra="", limit=13):
    query = urlencode(dict(reportName=report, columns=",".join(columns),
                           filter=f'(SECUCODE="{ticker}")'+extra,
                           sortColumns="REPORT_DATE", sortTypes="-1", pageSize=limit, pageNumber=1,
                           source="WEB", client="WEB"))
    raw = quotes.fetch(BASE+query, timeout=4, compressed=True, referer="https://emweb.eastmoney.com/")
    doc = json.loads(raw)
    result = doc.get("result") if isinstance(doc, dict) and doc.get("success") is True else None
    data = result.get("data") if isinstance(result, dict) else None
    if not isinstance(data, list):
        raise ValueError("未取得公开财务报表")
    return [x for x in data[:limit] if isinstance(x, dict) and x.get("SECUCODE")==ticker]


def _hk_income(ticker, limit=13):
    items = ",".join('"'+k+'"' for k in HK_ITEMS)
    rows = _query(ticker, "RPT_HKF10_FN_INCOME",
                  ["SECUCODE", "REPORT_DATE", "START_DATE", "CURRENCY_CODE",
                   "STD_ITEM_CODE", "AMOUNT", "YOY_RATIO"], f'(STD_ITEM_CODE in ({items}))', 3 * limit + 6)
    income = {}
    for row in rows:
        key = (_date(row.get("START_DATE")), _date(row.get("REPORT_DATE")))
        unit = str(row.get("CURRENCY_CODE") or "")
        item = HK_ITEMS.get(row.get("STD_ITEM_CODE"))
        if not all(key) or not re.fullmatch("[A-Z]{3}", unit) or not item:
            continue
        block = income.setdefault(key, {"currency":unit})
        v = _amount(row.get("AMOUNT"))
        if block["currency"]!=unit or (item in block and block[item]!=v):
            block["currency"] = None
        block[item] = v
        if item!="eps":
            block[item+"_yoy"] = _amount(row.get("YOY_RATIO"))
    return income


def _trailing(reports):
    """Flow totals only. Never sum overlapping YTD periods or mix currencies."""
    index = {r["end"]: r for r in reports if r["currency"]=="CNY"}
    for end, row in index.items():
        previous = str(int(end[:4])-1)
        annual = index.get(previous+"-12-31")
        base = index.get(previous+end[4:])
        for key in ("revenue", "cash", "profit", "recurring"):
            n = row.get(key)
            if end.endswith("-12-31"):
                total = n
            elif n is not None and annual and base and annual.get(key) is not None and base.get(key) is not None:
                total = n + annual[key] - base[key]
            else:
                continue
            if total is not None and math.isfinite(total):
                row[key+"_ttm"] = total


def parse(ticker, data, income, today, limit=13):
    hk = ticker.endswith(".HK")
    schema = HK if hk else CN
    records = {}
    for raw in data:
        if raw.get("SECUCODE")!=ticker:
            continue
        end = _date(raw.get("REPORT_DATE"))
        notice = _date(raw.get("NOTICE_DATE"))
        if not end or end > today or (notice and (notice > today or notice < end)):
            continue
        if hk:
            start = _date(raw.get("START_DATE"))
            if not start or start > end:
                continue
            native = income.get((start, end), {})
            currency = native.get("currency")
        else:
            if not notice or end[4:] not in ("-03-31", "-06-30", "-09-30", "-12-31"):
                continue
            start = end[:4]+"-01-01"
            currency = str(raw.get("CURRENCY") or "")
        if not currency or not re.fullmatch("[A-Z]{3}", currency):
            currency = None
        values = {key:_amount(raw.get(field)) for key,field in schema.items()
                  if currency or key not in AMOUNTS}
        if hk and currency:
            # Never label converted RMB values as USD or HKD. Even for CNY
            # keep supplemental amounts only when both sources reconcile.
            check = native.get("profit")
            if currency!="CNY" or not check or values.get("profit")!=check:
                values = {k:v for k,v in values.items() if k not in AMOUNTS}
            values.update({k:v for k,v in native.items() if k!="currency"})
        if not any(v is not None for v in values.values()):
            continue
        label = str(raw.get("REPORT_TYPE") or "")[:22]
        row = dict(start=start, end=end, announced=notice, label=label, currency=currency, **values)
        if end not in records or (notice or "") > (records[end]["announced"] or ""):
            records[end] = row
    reports = [records[k] for k in sorted(records,reverse=True)][:limit]
    if not hk:
        _trailing(reports)
    return reports


@lru_cache(maxsize=32)
def _load(ticker, today, hour, limit=13):
    hk = ticker.endswith(".HK")
    fields = ["SECUCODE","REPORT_DATE","REPORT_TYPE"]
    if hk:
        fields += ["START_DATE", *HK.values()]
    else:
        fields += ["NOTICE_DATE","CURRENCY",*CN.values()]
    data = _query(ticker, "RPT_HKF10_FN_MAININDICATOR" if hk else "RPT_F10_FINANCE_MAINFINADATA", fields, limit=limit)
    income = {}
    if hk and data:
        try:
            income = _hk_income(ticker, limit)
        except (OSError, ValueError, LookupError, TypeError):
            pass  # Only ratios are usable without a confirmed statement currency.
    reports = parse(ticker, data, income, today, limit)
    if not reports:
        raise ValueError("没有可核对的已披露报表")
    return dict(code=ticker.split(".")[0], ticker=ticker, reports=reports,
                source="东方财富", fetched=quotes.now().isoformat(timespec="seconds"))


def valid(code):
    return isinstance(code,str) and re.fullmatch(r"(?:[036][0-9]{5}|920[0-9]{3}|[0-9]{5})",code) is not None


def financials(code, *, expanded=False):
    if not valid(code):
        raise ValueError("财务报表仅支持沪深北股票和港股")
    ticker = code+"."+quotes.normalize(code)[:2].upper()
    now = quotes.now()
    return _load(ticker, now.date().isoformat(), now.hour, DETAIL_PERIODS if expanded else 13)
