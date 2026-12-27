"""Match HKEX results announcements to report periods. Never assume a publication lag."""
from __future__ import annotations

import calendar
from collections import defaultdict
import csv
from functools import lru_cache
import datetime as dt
import html
import json
import re
from urllib.parse import urlencode

from . import breadth_source as src, financials

SITE = "https://www1.hkexnews.hk"
RELEASE_VERSION = 2
CATEGORIES = {"年报":13300,"中报":13400,"一季报":13600,"三季报":13600}
FIELDS = dict(debt="DEBT_ASSET_RATIO", current="CURRENT_RATIO", roe="ROE_AVG", gross="GROSS_PROFIT_RATIO",
              margin="NET_PROFIT_RATIO", salesgrowth="OPERATE_INCOME_YOY", growth="HOLDER_PROFIT_YOY")
EXCLUDE = re.compile(r"\b(?:CORRIGENDUM|CLARIFICATION|DELAY\w*|POSTPON\w*|REVIS\w*|SUPPLEMENT\w*|"
                     r"FURTHER|CORRECTION|RESCHEDUL\w*|EXTENSION|PROFIT WARNING|BOARD MEETING|"
                     r"PROFIT ALERT|CANCELLATION|CANCELLED|DEFERR\w*|REPLACEMENT|UPDATE ON|"
                     r"EXPECTED DATE|EXTENSION OF TIME|CHANGE OF DATE)\b")
EN = ("","JANUARY","FEBRUARY","MARCH","APRIL","MAY","JUNE","JULY","AUGUST","SEPTEMBER","OCTOBER","NOVEMBER","DECEMBER")


def months(start, end):
    first, last = dt.date.fromisoformat(start), dt.date.fromisoformat(end)
    while first <= last:
        final = min(last,first.replace(day=calendar.monthrange(first.year,first.month)[1]))
        yield first, final
        first = final+dt.timedelta(days=1)


def headlines(feed, first, last, category, *, delisted=False):
    options = dict(sortDir=0,sortByOptions="DateTime",category=int(delisted),market="SEHK",stockId=-1,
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
        codes = re.split(r"(?i)<br\s*/?>",r["STOCK_CODE"])
        path = r["FILE_LINK"]
        if re.fullmatch(r"/listedco/listconews/(?:sehk|gem)/\d{4}/\d{4}/[a-zA-Z0-9_-]+\.pdf",path):
            for code in dict.fromkeys(x.strip() for x in codes):
                if re.fullmatch("[0-9]{5}",code):
                    yield code, day.isoformat(), r["TITLE"], path


def period_matches(title, end, kind, begin=None):
    """Match the actual reporting year and period. Never infer a date from release lag."""
    words = html.unescape(title).upper()
    text = " ".join(re.sub("[^A-Z0-9]+"," ",words).split())
    if (EXCLUDE.search(text) or kind not in CATEGORIES or
            not re.search(r"\b(?:RESULTS?|REPORT|STATEMENTS?|EARNINGS RELEASE)\b",text)):
        return False
    patterns = {"年报":r"(?:ANNUAL|FINAL|FULL YEAR)", "中报":r"(?:INTERIM|(?:FIRST )?HALF YEAR|H1|1H)",
                "一季报":r"(?:FIRST QUARTER(?:LY)?|1ST QUARTER(?:LY)?|Q1|1Q)",
                "三季报":r"(?:THIRD QUARTER(?:LY)?|3RD QUARTER(?:LY)?|Q3|3Q)"}
    identified = [k for k,p in patterns.items() if re.search(rf"\b{p}\b",text)]
    if identified and kind not in identified:
        return False
    if kind in ("一季报","三季报"):
        if (len(identified)>1 or re.search(r"\b(?:SECOND|FOURTH|2ND|4TH) QUARTER|\b(?:Q[24]|[24]Q)\b",text)
                or (kind=="一季报" and re.search(r"\b(?:NINE|9) MONTHS?\b",text))):
            return False
    d = dt.date.fromisoformat(end)
    month,year = EN[d.month],d.year
    name = rf"(?:{month}|{month[:3]})"
    day = rf"0?{d.day}(?:ST|ND|RD|TH)?"
    if re.search(rf"\b(?:{day} {name} {year}|{name} {day} {year}|{year} 0?{d.month} 0?{d.day})\b",text):
        return True
    if re.search(r"\b(?:"+"|".join(x[:3] for x in EN[1:])+r")[A-Z]*\b",text):
        return False
    span = re.search(r"\b(?:FY\s*)?(20\d{2})\s*[/–-]\s*((?:20)?\d{2})\b",words)
    if span:
        # A March year-end reports e.g. FY2024/25 Q1 during 2024.
        if not begin or identified!=[kind]:
            return False
        start = dt.date.fromisoformat(begin)
        months = {"年报":12,"中报":6,"一季报":3,"三季报":9}[kind]
        next_day = d+dt.timedelta(days=1)
        return (start.month>1 and start.day==next_day.day==1 and start.year==int(span[1])
                and span[2] in (str(start.year+1),str(start.year+1)[2:])
                and (next_day.year-start.year)*12+next_day.month-start.month==months
                and set(re.findall(r"20\d\d",words))<={str(start.year),str(start.year+1)})
    if not begin and end[5:]!={"年报":"12-31","中报":"06-30","一季报":"03-31","三季报":"09-30"}[kind]:
        return False
    if begin:
        start = dt.date.fromisoformat(begin)
        last = d+dt.timedelta(days=1)
        months = {"年报":12,"中报":6,"一季报":3,"三季报":9}[kind]
        if (start.day!=1 or last.day!=1 or
                (last.year-start.year)*12+last.month-start.month!=months):
            return False
    # HKEX's separate annual-results category also contains titles like "Results for 2024".
    if kind=="年报" and end[5:]=="12-31" and re.fullmatch(rf"(?:{year} RESULTS?|RESULTS? (?:FOR )?{year})",text):
        return True
    if kind in ("一季报","三季报") and (not begin or begin[5:]=="01-01"):
        q = "1" if kind=="一季报" else "3"
        if re.fullmatch(rf"EARNINGS RELEASE (?:{q}Q|Q{q})(?:20)?{year%100:02d}",text):
            return True
    return identified==[kind] and set(re.findall(r"\b20\d\d\b",text))=={str(year)}


def unaudited(title,kind):
    return (kind=="年报" and re.search(
        r"\b(?:UN[\s-]?(?:AUDITED|REVIEWED)|NOT (?:YET )?(?:AUDITED|AGREED|REVIEWED))\b",
        html.unescape(title).upper()) is not None)


def matches(title,end,kind,begin=None):
    return not unaudited(title,kind) and period_matches(title,end,kind,begin)


@lru_cache(maxsize=1)
def documented_dates():
    """Periods verified inside result PDFs whose filing title omits the date."""
    from .paths import DATA
    dates = {}
    with (DATA/"hk-results.csv").open(encoding="utf-8-sig",newline="") as handle:
        rows = csv.reader(handle)
        if next(rows,None)!=["code","notice","end","path","page"]:
            raise ValueError("港股业绩日期表头不符")
        for code,notice,end,path,page in rows:
            key = (code,notice,path)
            age = (dt.date.fromisoformat(notice)-dt.date.fromisoformat(end)).days
            if (key in dates or not re.fullmatch("[0-9]{5}",code) or not 0<age<=215 or int(page)<1
                    or not re.fullmatch(r"/listedco/listconews/(?:sehk|gem)/\d{4}/\d{4}/[a-zA-Z0-9_-]+\.pdf",path)):
                raise ValueError("港股业绩日期或出处无效")
            dates[key] = end
    return dates


def link(row,day,category,title,path,code=None):
    """Use the first verified release, retaining earlier unaudited annual barriers."""
    if day>=row.get("notice","9999"):
        return
    kinds = row["kind"] if isinstance(row["kind"],list) else [row["kind"]]
    stated = documented_dates().get((code,day,path)) if code else None
    for kind in kinds:
        if category!=CATEGORIES[kind]:
            continue
        if stated is not None:
            if row["end"]!=stated or EXCLUDE.search(html.unescape(title).upper()):
                continue
        elif not period_matches(title,row["end"],kind,row.get("begin")):
            continue
        if unaudited(title,kind):
            if day<row.get("provisional","9999"):
                row.update(provisional=day,provisionalPath=path)
        else:
            row.update(notice=day,path=path)
        return


def finalize(row):
    """A provisional release supersedes older data, but supplies no final amounts."""
    if "provisional" in row:
        if "notice" not in row:
            row.update(notice=row["provisional"],path=row["provisionalPath"],values={})
            row.pop("basis",None)
            if "comparison" in row:
                row["comparison"] = [None]*4
            if "raw" in row:
                row["raw"] = {}
        elif row["notice"]<=row["provisional"]:
            row.pop("provisional",None)
        row.pop("provisionalPath",None)
    return "notice" in row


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
                    link(r,day,cat,title,path,code)
    records = {}
    for code,items in table.items():
        reports = []
        for end,r in sorted(items.items()):
            if not finalize(r):
                continue
            prior = items.get(str(int(end[:4])-1)+end[4:])
            if (prior and prior["kind"]==r["kind"] and prior.get("notice","9999")<r["notice"]
                    and prior["begin"][4:]==r["begin"][4:]):
                for key,col in (("growth","HOLDER_PROFIT"),("salesgrowth","OPERATE_INCOME")):
                    base = financials._amount(prior["raw"].get(col))
                    val = financials._amount(r["raw"].get(col+"_YOY"))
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
