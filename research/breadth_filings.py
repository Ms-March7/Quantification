"""Match HKEX results announcements to report periods. Never assume a publication lag."""
from __future__ import annotations

import calendar
from collections import defaultdict
import datetime as dt
import html
import json
import re
from urllib.parse import urlencode

from . import breadth_source as src, financials

SITE = "https://www1.hkexnews.hk"
CATEGORIES = {"年报":13300,"中报":13400,"一季报":13600,"三季报":13600}
FIELDS = dict(debt="DEBT_ASSET_RATIO", current="CURRENT_RATIO", roe="ROE_AVG", gross="GROSS_PROFIT_RATIO",
              margin="NET_PROFIT_RATIO", salesgrowth="OPERATE_INCOME_YOY", growth="HOLDER_PROFIT_YOY")
EXCLUDE = re.compile(r"\b(?:CORRIGENDUM|CLARIFICATION|DELAY\w*|POSTPON\w*|REVIS\w*|SUPPLEMENT\w*|"
                     r"FURTHER|CORRECTION|RESCHEDUL\w*|EXTENSION|PROFIT WARNING|BOARD MEETING|"
                     r"PROFIT ALERT|CANCELLATION|CANCELLED|DEFERR\w*|REPLACEMENT)\b")
EN = ("","JANUARY","FEBRUARY","MARCH","APRIL","MAY","JUNE","JULY","AUGUST","SEPTEMBER","OCTOBER","NOVEMBER","DECEMBER")


def months(start, end):
    first, last = dt.date.fromisoformat(start), dt.date.fromisoformat(end)
    while first <= last:
        final = min(last,first.replace(day=calendar.monthrange(first.year,first.month)[1]))
        yield first, final
        first = final+dt.timedelta(days=1)


def headlines(feed, first, last, category):
    options = dict(sortDir=0,sortByOptions="DateTime",category=0,market="SEHK",stockId=-1,
                   documentType=-1,fromDate=first.strftime("%Y%m%d"),toDate=last.strftime("%Y%m%d"),
                   title="",searchType=1,t1code=10000,t2Gcode=3,t2code=category,rowRange=4000,lang="EN")
    raw = feed.get(SITE+"/search/titleSearchServlet.do?"+urlencode(options),
                   SITE+"/search/titlesearch.xhtml?lang=en")
    data = json.loads(raw)
    hits = json.loads(data["result"] or "[]")
    if (data["lang"]!="E" or data["recordCnt"]!=len(hits) or data.get("hasNextRow")
            or len(hits)>4000):
        raise ValueError("披露易结果不完整")
    for r in hits:
        day = dt.datetime.strptime(r["DATE_TIME"],"%d/%m/%Y %H:%M").date()
        if not first <= day <= last:
            raise ValueError("披露易返回了其他日期的公告")
        code = r["STOCK_CODE"].split("<",1)[0].strip()
        path = r["FILE_LINK"]
        if (re.fullmatch("[0-9]{5}",code) and
                re.fullmatch(r"/listedco/listconews/(?:sehk|gem)/\d{4}/\d{4}/[a-zA-Z0-9_-]+\.pdf",path)):
            yield code, day.isoformat(), r["TITLE"], path


def matches(title, end, kind):
    """Require an explicit matching date or reporting year + period. Reject amended notices."""
    text = " ".join(re.sub("[^A-Z0-9]+"," ",html.unescape(title).upper()).split())
    if EXCLUDE.search(text) or not re.search(r"\b(?:RESULTS?|REPORT|STATEMENTS?)\b",text):
        return False
    d = dt.date.fromisoformat(end)
    month,year = EN[d.month],d.year
    name = rf"(?:{month}|{month[:3]})"
    day = rf"0?{d.day}(?:ST|ND|RD|TH)?"
    if re.search(rf"\b(?:{day} {name} {year}|{name} {day} {year}|{year} 0?{d.month} 0?{d.day})\b",text):
        return True
    if re.search(r"\b(?:"+"|".join(x[:3] for x in EN[1:])+r")[A-Z]*\b",text):
        return False
    patterns = {"年报":r"(?:ANNUAL|FINAL|FULL YEAR)", "中报":r"(?:INTERIM|HALF YEAR)",
                "一季报":r"(?:FIRST QUARTER(?:LY)?|1ST QUARTER(?:LY)?|Q1)",
                "三季报":r"(?:THIRD QUARTER(?:LY)?|3RD QUARTER(?:LY)?|Q3)"}
    return (end[5:] == {"年报":"12-31","中报":"06-30","一季报":"03-31","三季报":"09-30"}[kind]
            and re.search(rf"\b{patterns[kind]}\b",text) is not None
            and set(re.findall(r"\b20\d\d\b",text))=={str(year)})


def hk_reports(feed, members, signals, progress):
    # Reports may precede the first screen by two quarters. Scan publications
    # once per exchange month, not once per symbol. Retain only matched links.
    first = dt.date.fromisoformat(signals[0])
    start = (first-dt.timedelta(days=730)).isoformat()
    cols = ["SECUCODE","REPORT_DATE","REPORT_TYPE","START_DATE",*FIELDS.values(),
            "OPERATE_INCOME","HOLDER_PROFIT"]
    rows = src.east(feed,"RPT_HKF10_FN_MAININDICATOR",cols,
                    f"(REPORT_DATE>='{start}')(REPORT_DATE<='{signals[-1]}')","SECUCODE,REPORT_DATE",500)
    table = defaultdict(dict)
    for r in rows:
        sid = r["SECUCODE"]
        key = sid[:5]
        if key not in members or sid != key+".HK":
            continue
        kind = str(r["REPORT_TYPE"])[5:]
        end = financials._date(r["REPORT_DATE"])
        begin = financials._date(r["START_DATE"])
        if kind not in CATEGORIES or not end or not begin or not begin<end<=signals[-1]:
            continue
        if end in table[key]:
            raise ValueError("同一证券的报告期重复")
        values = {}
        for name,col in FIELDS.items():
            x = financials._amount(r[col])
            if x is None:
                continue
            if name in ("growth","salesgrowth"):
                # Require a positive comparison base. Match the disclosed growth
                # to the previous period in the source rather than inferring it
                # from a signed vendor growth ratio.
                continue
            if name in ("current","debt") and x<0:
                continue
            values[name] = x if name=="current" else x/100
        table[key][end] = dict(end=end,kind=kind,begin=begin,values=values,raw=r)
    dates = list(months((first-dt.timedelta(days=640)).isoformat(),signals[-1]))
    total = len(dates)*3
    for j,(a,b) in enumerate(dates):
        for i,cat in enumerate(sorted(set(CATEGORIES.values()))):
            progress(f"核对披露易公告 {a:%Y-%m}",3*j+i,total)
            for code,day,title,path in headlines(feed,a,b,cat):
                for end,r in table.get(code,{}).items():
                    if cat!=CATEGORIES[r["kind"]] or not end<day:
                        continue
                    if (dt.date.fromisoformat(day)-dt.date.fromisoformat(end)).days>215:
                        continue
                    if matches(title,end,r["kind"]) and day<r.get("notice","9999"):
                        r.update(notice=day,path=path)
    records = {}
    for code,items in table.items():
        reports = []
        for end,r in sorted(items.items()):
            if "notice" not in r:
                continue
            prior = items.get(str(int(end[:4])-1)+end[4:])
            if (prior and prior["kind"]==r["kind"] and prior.get("notice","9999")<r["notice"]
                    and prior["begin"][4:]==r["begin"][4:]):
                for key,col in (("growth","HOLDER_PROFIT"),("salesgrowth","OPERATE_INCOME")):
                    base = financials._amount(prior["raw"][col])
                    val = financials._amount(r["raw"][col+"_YOY"])
                    if val is not None and base and base>0:
                        r["values"][key] = val/100
            reports.append({k:v for k,v in r.items() if k!="raw"})
        if reports:
            records[code] = reports
    return records


def temporary(code, name):
    # HKEX Stock Code Allocation Plan. These counter numbers may be reused.
    return (code.startswith("029") or "08551"<=code<="08600" or
            name.endswith(("股權","股权")))


def hk_history(feed, current, end):
    """Supplement history with inactive, non-reused HK codes. Not a historic index roster."""
    inactive = json.loads(feed.get(SITE+"/ncms/script/eds/inactivestock_sehk_c.json").decode("utf-8-sig"))
    ids = {r["c"] for r in inactive if re.fullmatch(r"0\d{4}",r.get("c",""))}
    columns = ["SECUCODE","SECURITY_NAME_ABBR","LISTING_DATE","BOARD","TRADE_UNIT"]
    seen, earlier = {}, {}
    for row in src.east(feed,"RPT_HKF10_INFO_SECURITYINFO",columns,"",size=500):
        sid = row.get("SECUCODE") or ""
        d = financials._date(row.get("LISTING_DATE"))
        if not re.fullmatch(r"0\d{4}\.HK",sid) or not d:
            continue
        code = sid[:5]
        if code in current:
            seen[code] = d
        elif code in ids and d<end and row["BOARD"] in ("主板","创业板"):
            qty = row.get("TRADE_UNIT")
            if type(qty) is int and 1<=qty<=1_000_000 and row.get("SECURITY_NAME_ABBR"):
                seen[code] = d
                earlier[code] = [str(row["SECURITY_NAME_ABBR"])[:48],
                                 "HK" if row["BOARD"]=="主板" else "GEM",qty,""]
    if len(seen.keys() & current.keys())<.8*len(current):
        raise ValueError("港股上市日期覆盖不足")
    return dict(listed=seen,archive=earlier)
