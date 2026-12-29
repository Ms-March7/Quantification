"""Public fund shares and exchange-listed LOFs, separate from stock symbols."""
from __future__ import annotations

import datetime as dt
import json
import re
from concurrent.futures import ThreadPoolExecutor

from .instruments import directory as etfs, fund_products
from .publicfeed import CN, Snapshots, day, number, read

HOME = "https://fund.eastmoney.com/"
CODES = HOME + "js/fundcode_search.js"
DAILY = HOME + ("Data/Fund_JJJZ_Data.aspx?t=1&lx=1&letter=&gsid=&text=&sort=zdf,desc"
                "&page=1,50000&dt=&atfc=&onlySale=0")
RANK = (HOME + "data/rankhandler.aspx?op=ph&dt=kf&ft=all&rs=&gs=0&sc=dm&st=asc&sd=&ed="
        "&qdii=&tabSubtype=,,,,,&pi={}&pn={}&dx=1")
RANK_SIZE = 11_000
MAX_RANK_PAGES = 5
MONEY = ("https://api.fund.eastmoney.com/FundRank/GetHbRankList?intCompany=0&MinsgType="
         "&IsSale=0&strSortCol=SYL_1N&orderType=desc&pageIndex=1&pageSize=2000")
RECENT = "https://api.fund.eastmoney.com/f10/lsjz?fundCode={}&pageIndex=1&pageSize=20"
_CODE = re.compile(r"[0-9]{6}")
_catalog = Snapshots(1, 30 * 60, 24 * 3600)
_changes = Snapshots(MAX_RANK_PAGES, 30 * 60, 60 * 60)
_history = Snapshots(12, 20 * 60, 24 * 3600)
# Keep only compact directory rows and a few recently opened series in memory.
# The embedded data is read as JSON, never executed as JavaScript.


def _value(src, key, *, prop=False):
    pattern = (r"(?:[,{]\s*)" + re.escape(key) + r"\s*:\s*" if prop else
               r"\bvar\s+" + re.escape(key) + r"\s*=\s*")
    match = re.search(pattern, src)
    if match:
        return json.JSONDecoder().raw_decode(src, match.end())[0]
    return None


def _name_map(src):
    return {r[0]: (str(r[2]), str(r[3]), str(r[1])) for r in (_value(src, "r") or [])
            if isinstance(r, list) and len(r) >= 4 and _CODE.fullmatch(r[0])}


def _daily(src):
    dates = _value(src, "showday", prop=True)
    data = _value(src, "datas", prop=True)
    total = _value(src, "record", prop=True)
    if (not dates or len(dates) < 2 or not all(day(s) for s in dates[:2]) or dates[0] <= dates[1]
            or not data or total and len(data) != int(total)):
        raise LookupError("净值目录未完整返回")
    result = {}
    for row in data:
        if len(row) < 9 or not _CODE.fullmatch(row[0]):
            continue
        code, name, letters = row[:3]
        nav, total_nav, prior, prev_total, _, change = map(number, row[3:9])
        asof = dates[0]
        if nav is None:
            nav, total_nav, change, asof = prior, prev_total, None, dates[1]
        result[code] = (name, letters, nav, total_nav, change, asof if nav is not None else None)
    return dates[0], result


def _supplement(rows, source):
    """Only transfer a reported change for an identical share, day and NAV."""
    return _matching_changes(rows, _value(source, "datas", prop=True) or [])


def _matching_changes(rows, records):
    result = {}
    for item in records:
        if not isinstance(item, str):
            continue
        fields = item.split(",", 7)
        if len(fields) < 7:
            continue
        code = fields[0]
        row = rows.get(code)
        if not row or row[7] or row[5] is not None or not row[3] or not row[6]:
            continue
        if row[6] != fields[3] or row[3] != number(fields[4]):
            continue
        if row[4] is not None and row[4] != number(fields[5]):
            continue
        change = number(fields[6])
        if change is not None and change >= -100:
            result[code] = change
    return result


def _rank_page(rows, stamp, page):
    """Read a bounded code-ordered page. Never depend on a fund's position in the list."""
    def load():
        source = read(RANK.format(page, RANK_SIZE), HOME + "data/fundranking.html",
                      limit=3_000_000, timeout=13)
        records = _value(source, "datas", prop=True)
        total, index, pages = (_value(source, k, prop=True) for k in ("allRecords", "pageIndex", "allPages"))
        if not isinstance(records, list) or not records or len(records) > RANK_SIZE:
            raise LookupError("基金涨幅页无有效记录")
        if (total, index, pages) == (None, None, None) and page == 1 and len(records) < RANK_SIZE:
            total, index, pages = len(records), 1, 1
        if (any(type(n) is not int for n in (total, index, pages)) or index != page
                or not 1 <= page <= pages <= MAX_RANK_PAGES or (total+RANK_SIZE-1)//RANK_SIZE != pages
                or len(records) != min(RANK_SIZE, total-(page-1)*RANK_SIZE)):
            raise LookupError("基金涨幅分页数量不符")
        codes = [s.split(",", 1)[0] for s in records if isinstance(s, str)]
        if (len(codes) != len(records) or not all(_CODE.fullmatch(c) for c in codes)
                or any(a >= b for a,b in zip(codes,codes[1:]))):
            raise LookupError("基金涨幅页份额代码不符")
        return dict(stamp=stamp, values=_matching_changes(rows, records),
                    total=total, pages=pages, first=codes[0], last=codes[-1])

    # A timeout on one page must not discard another page or require downloading it again.
    return _changes.get((stamp, page), load)


def changes():
    doc = _catalog.get("public", _load)
    stamp = doc["fetched"]
    if not doc.get("supplement"):
        return dict(stamp=stamp, values={})
    rows = doc["otc"] | doc["lof"]
    if len(rows) <= RANK_SIZE:
        first = _rank_page(rows, stamp, 1)
        if first["pages"] == 1:
            return first
    # The public ranking currently spans two pages. Read the second while the first
    # loads, then use the published count. Keep at most two requests in flight.
    with ThreadPoolExecutor(max_workers=2, thread_name_prefix="fund-rank") as pool:
        jobs = {i: pool.submit(_rank_page, rows, stamp, i) for i in (1, 2)}
        result = {}
        for page in range(1, MAX_RANK_PAGES + 1):
            if page not in jobs:
                break
            try:
                part = jobs[page].result()
            except LookupError:
                continue
            result[page] = part
            if len(result) == 1:
                for i in range(3, part["pages"]+1):
                    jobs[i] = pool.submit(_rank_page, rows, stamp, i)
    if not result:
        raise LookupError("暂时无法核对基金涨幅")
    anchor = next(iter(result.values()))
    values, last = {}, ""
    complete = len(result) == anchor["pages"]
    for part in result.values():
        if part["total"] != anchor["total"] or part["first"] <= last or part.get("stale"):
            complete = False
            continue
        values.update(part["values"])
        last = part["last"]
    return dict(stamp=stamp, values=values, incomplete=not complete)


def _money(src):
    doc = json.loads(src)
    data = doc.get("Data")
    if doc.get("ErrCode") or not data or len(data) != doc.get("TotalCount"):
        raise LookupError("货币基金目录未完整返回")
    return {r["FCODE"]: (r["SHORTNAME"], r.get("ABBNAME", ""), number(r.get("DWJZ")),
                         number(r.get("LJJZ")), None, day(r.get("FSRQ")))
            for r in data if _CODE.fullmatch(r.get("FCODE", "")) and day(r.get("FSRQ"))}


def _build(names, values, yields):
    listed = fund_products()["lof"]
    excluded = etfs()["funds"]
    otc, lof = {}, {}
    for code in sorted(names.keys() | listed.keys() | values.keys() | yields.keys()):
        if code in excluded:
            continue
        label, kind, letters = names.get(code, ("", "", ""))
        # Money rankings also include placeholders for floating-NAV shares.
        # Never turn an empty per-10k entry into a replacement for a unit NAV.
        money = code in yields and "浮动" not in kind and (
            code not in values or any(v is not None for v in yields[code][2:4]))
        quote = yields[code] if money else values.get(code)
        # Only include shares with a daily record or a money-fund classification.
        # ETF feeders and ETF-FOFs are legitimate off-exchange shares.
        if code not in listed:
            if not quote and not kind.startswith("货币"):
                continue
            title = (label or (quote[0] if quote else "")).upper()
            if ("ETF" in title and "联接" not in title and "FOF" not in title
                    or "REIT" in kind.upper()):
                continue
        if not quote:
            money = kind.startswith("货币") and "浮动" not in kind + label
            quote = ("", "", None, None, None, None)
        name, abbr, nav, cum, change, date = quote
        label = label or name
        # Money funds use a separate yield series. Floating NAV money funds
        # appear in the ordinary daily feed and must retain their unit NAV.
        row = [label, kind or ("货币型" if money else "其他"), letters or abbr, nav, cum, change, date, money]
        if code in listed:
            short, manager = listed[code]
            row[0] = label or short
            lof[code] = row + [short, manager]
        elif label:
            otc[code] = row
    return otc, lof


def _load():
    def fetch(reader, url, ref, limit):
        return reader(read(url, ref, limit=limit, timeout=13))

    with ThreadPoolExecutor(max_workers=3, thread_name_prefix="fund-list") as pool:
        jobs = [pool.submit(fetch, *args) for args in [
            (_name_map, CODES, HOME, 7_000_000), (_daily, DAILY, HOME, 10_000_000),
            (_money, MONEY, HOME + "data/hbxfundranking.html", 1_500_000)]]
        data = []
        for job in jobs:
            try:
                data.append(job.result())
            except (LookupError, OSError, ValueError, TypeError, AttributeError):
                data.append(None)
    names, daily, money = data
    if not daily:
        raise LookupError("无法取得开放式基金净值目录")
    date, rows = daily
    otc, lof = _build(names or {}, rows, money or {})
    # The daily feed can advance its date hours before new NAVs are released.
    missing = sum(row[4] is None for row in rows.values())
    return dict(date=date, otc=otc, lof=lof, types=bool(names), money=bool(money),
                supplement=missing > len(rows) / 4)


def directory(kind):
    if kind not in {"otc", "lof"}:
        raise ValueError("请选择场外公募或场内 LOF")
    try:
        data = _catalog.get("public", _load)
    except LookupError:
        if kind != "lof":
            raise
        # The exchange list and prices are still usable even if NAVs are down.
        return dict(kind=kind, date=None, listed=fund_products()["date"], rows=_build({}, {}, {})[1],
                    stale=True, types=False, money=False, fetched=None)
    return {k: v for k, v in data.items() if k not in ("otc", "lof")} | dict(
        kind=kind, listed=fund_products()["date"] if kind == "lof" else None, rows=data[kind])


def _date_ms(value):
    n = number(value)
    if n is not None and 0 < n < 4_102_444_800_000:
        return dt.datetime.fromtimestamp(n / 1000, CN).date().isoformat()
    return None


def _pairs(data):
    result = {}
    for stamp, val in data or []:
        when = _date_ms(stamp)
        if when and number(val) is not None:
            result[when] = number(val)
    return result


def _event(value):
    """Blank numeric placeholders in a distribution field are not events."""
    text = str(value or "").strip()
    return "" if re.fullmatch(r"(?:0+(?:\.0+)?|--?|无|无分红|null|none)", text, re.I) else text[:120]


def _trend(code, source):
    if _value(source, "fS_code") != code:
        raise LookupError("基金代码不匹配")
    money = _value(source, "ishb") is True
    rows = {}
    if money:
        income = _pairs(_value(source, "Data_millionCopiesIncome"))
        annual = _pairs(_value(source, "Data_sevenDaysYearIncome"))
        for when in income.keys() | annual.keys():
            rows[when] = [income.get(when), annual.get(when), None, ""]
    else:
        cumulative = _pairs(_value(source, "Data_ACWorthTrend"))
        for rec in _value(source, "Data_netWorthTrend") or []:
            when = _date_ms(rec.get("x"))
            nav = number(rec.get("y"))
            if when and nav is not None and nav > 0:
                rows[when] = [nav, cumulative.get(when), number(rec.get("equityReturn")),
                              _event(rec.get("unitMoney"))]
    if not rows:
        raise LookupError("暂无净值趋势")
    return money, rows


def _recent(source, code=None):
    doc = json.loads(source)
    meta = doc.get("Data")
    if doc.get("ErrCode") or not meta or not meta.get("LSJZList"):
        raise LookupError("暂无近期披露")
    if code and meta.get("FCODE") and meta["FCODE"] != code:
        raise LookupError("近期披露份额代码不符")
    money = meta.get("FundType") == "005" and not meta.get("isNewType")
    records = {}
    for r in meta["LSJZList"]:
        if code and r.get("FCODE") and r["FCODE"] != code:
            raise LookupError("近期披露份额代码不符")
        when = day(r.get("FSRQ"))
        nav = number(r.get("DWJZ"))
        if not when or nav is None or (not money and nav <= 0):
            continue
        row = [nav, number(r.get("LJJZ")), None if money else number(r.get("JZZZL")),
               _event(r.get("FHSP")) or _event(r.get("FHFCZ"))]
        records[when] = (row, str(r.get("SGZT") or "")[:40], str(r.get("SHZT") or "")[:40])
    if not records:
        raise LookupError("暂无净值记录")
    return money, records


def _load_history(code):
    def trend():
        return _trend(code, read(HOME + "pingzhongdata/" + code + ".js", HOME + code + ".html",
                                 limit=3_000_000))

    def recent():
        return _recent(read(RECENT.format(code), "https://fundf10.eastmoney.com/", limit=125_000), code)

    with ThreadPoolExecutor(max_workers=2, thread_name_prefix="fund-chart") as pool:
        a, b = pool.submit(trend), pool.submit(recent)
        try:
            money, rows = a.result()
        except (LookupError, OSError, ValueError, TypeError, AttributeError):
            money, rows = None, {}
        try:
            is_money, records = b.result()
        except (LookupError, OSError, ValueError, TypeError, AttributeError):
            is_money, records = None, {}
    short = not rows
    if money is None:
        money = is_money
    if money != is_money:
        records = {}
    conflicts = []
    for when, (row, _, _) in records.items():
        if when in rows:
            old = rows[when]
            # Keep the newer disclosure intact after a correction. Never pair
            # a revised price with a different price's return or distribution.
            if any(a is not None and b is not None and a != b for a, b in zip(old[:2], row[:2])):
                conflicts.append(when)
            else:
                row = [v if v not in (None, "") else old[i] for i, v in enumerate(row)]
        rows[when] = row
    if not rows:
        raise LookupError("未取得该基金净值")
    last = max(rows)
    status = records[last][1:] if last in records else None
    return dict(code=code, money=money, short=short, status=status,
                recentUnavailable=not records, revised=sorted(conflicts),
                rows=[[when, *rows[when]] for when in sorted(rows)])


def history(code):
    if not _CODE.fullmatch(code):
        raise ValueError("基金代码应为六位数字")
    return _history.get(code, lambda: _load_history(code))
