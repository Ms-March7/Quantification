"""Keep today's name flags separate from dated trading restrictions."""
from __future__ import annotations

from bisect import bisect_left
from collections import defaultdict
import calendar
import http.client
import json
from urllib.parse import urlencode
import datetime as dt
import re
import unicodedata
from xml.etree import ElementTree as ET
import zipfile

from . import breadth_source as src, cn_directory, rules

CHANGES = "https://www.szse.cn/api/report/ShowReport?SHOWTYPE=xlsx&CATALOGID=SSGSGMXX&TABKEY=tab2"
FOREVER = "9999-12-31"

# Manually verified public notices linked in data/sources/README.md. These are effective
# dates, never inferred from where a stock's price series happens to end.
BJ_FLAG = {"920023":"2026-04-30","920090":"2026-04-24","920575":"2026-05-06","920305":"2025-05-06"}
EXIT = {"600421":"2026-06-01","600599":"2026-06-01","600636":"2026-06-01","600696":"2026-06-01",
        "600193":"2026-06-08","600608":"2026-06-08","605081":"2026-06-08","688287":"2026-05-19",
        "920305":"2026-07-09"}


def marked(name):
    value = re.sub(r"\s+", "", unicodedata.normalize("NFKC",name).upper())
    return bool(re.match(r"^(?:XD|XR|DR)?(?:[SG]?\*?ST|退市)",value) or value.endswith("退"))


def intervals(changes, start, end):
    """Only a known effective date may *start* a historical restriction."""
    events = defaultdict(dict)
    for day,code,name in changes:
        if not re.fullmatch(r"[03]\d{5}",code) or not name or day>end:
            continue
        d = dt.date.fromisoformat(day).isoformat()
        events[code][d] = marked(name)
    return from_states(events,start)


def from_states(events, start):
    out = {}
    for code,events_for_code in events.items():
        active = None
        ranges = []
        for d,state in sorted(events_for_code.items()):
            if state and not active:
                active = d
            if not state and active:
                if d>start:
                    ranges.append([active,d])
                active = None
        if active:
            ranges.append([active,FOREVER])
        if ranges:
            out[code] = ranges
    return out


def shenzhen(feed, cal):
    try:
        rows = list(cn_directory.sz_sheet(feed.get(CHANGES),("变更日期","证券代码","变更后简称")))
        periods = intervals(rows,cal["signals"][0],cal["through"])
        if len(periods)>=20:
            exits = {code:day for day,code,name in rows if name.endswith("退")
                     and cal["signals"][0]<=day<=cal["through"] and code in periods}
            return periods,exits
    except (OSError,ValueError,TypeError,LookupError,zipfile.BadZipFile,ET.ParseError,EOFError,http.client.HTTPException):
        pass
    return {},{}


def exceptions(history):
    # IPO has a last unrestricted day. Delisting has a single unrestricted
    # opening session, then normal board limits and no further purchases.
    return history.get("ipo",{}) | {k:[d,None] for k,d in history.get("exits",{}).items()}


def warned(periods, code, day):
    if code in periods:
        return any(a<=day<b for a,b in periods[code])
    return rules.warned(code,day)


BULLETINS = "https://query.sse.com.cn/security/stock/queryCompanyBulletinNew.do?"
NOTICE_ERROR = (OSError, ValueError, KeyError, TypeError, AttributeError, http.client.HTTPException)


def change(title):
    """Ignore proposals, applications, risk reminders and other unconfirmed changes."""
    if re.search(r"申请|拟|可能|进展|提示|更正|补充|暂缓|不予|预告|审计|预计|说明|未能|不再|延期|暂不",title):
        return None
    if not re.search(r"停牌|复牌|风险警示的公告$",title):
        return None
    if "实施" in title:
        return True
    if "撤销" in title and "部分" not in title:
        return False
    return None


def observation(day, code, name, title):
    # An announcement of a suspension normally precedes the new name by one
    # trading day. An explicit resumption (without suspension) uses day zero.
    resumes = "复牌" in title and "停复牌" not in title and "停牌" not in title
    return [day,code,marked(name),change(title),int(not resumes)]


def notices(feed, first, last, stop):
    docs,seen,expected = [],0,None
    for page in range(1,9):
        if stop():
            raise InterruptedError
        opts = dict(START_DATE=first,END_DATE=last,SECURITY_CODE="",TITLE="风险警示",
                    BULLETIN_TYPE="",stockType="",isPagination="true")
        opts.update({"pageHelp.pageSize":100,"pageHelp.pageNo":page,"pageHelp.beginPage":page,
                     "pageHelp.endPage":page,"pageHelp.cacheSize":1})
        payload = feed.get(BULLETINS+urlencode(opts),"https://www.sse.com.cn/disclosure/listedinfo/announcement/")
        data = json.loads(payload)["pageHelp"]
        groups,total = data["data"],int(data["total"])
        expected = total if expected is None else expected
        if not 0<total<=800 or expected!=total or int(data["pageNo"])!=page or not groups:
            break
        for group in groups:
            for r in group:
                code,d,n,t = r.get("SECURITY_CODE"),r.get("SSEDATE"),r.get("SECURITY_NAME"),r.get("TITLE")
                if re.fullmatch(r"6[0-9]{5}",code or "") and first<=d<=last and n and t and "风险警示" in t:
                    docs.append(observation(d,code,n,t))
        seen += len(groups)  # The exchange counts bulletin groups, not individual titles.
        if seen==expected:
            return docs
    raise ValueError("沪市风险公告分页不完整")


def sh_periods(batches, cal):
    days = list(cal["days"])
    events = defaultdict(dict)
    for rows in batches.values():
        for d,code,old,new,offset in rows:
            events[code].setdefault(d,old)
            if new is not None:
                i = bisect_left(days,d)+offset
                if i<len(days):
                    events[code][days[i]] = new
    return from_states(events,cal["signals"][0])


def quarters(through):
    latest = dt.date.fromisoformat(through)
    n = latest.year*4+(latest.month-1)//3
    for q in range(n-9,n+1):
        y,month = q//4,3*(q%4)+1
        end = dt.date(y,month+2,calendar.monthrange(y,month+2)[1])
        yield dt.date(y,month,1).isoformat(),min(end,latest).isoformat()


def listings(feed, cal):
    days = list(cal["days"])
    first = days[max(0,days.index(cal["signals"][0])-6)]
    through = cal["through"]
    rows = src.east(feed,"RPTA_APP_IPOAPPLY",["SECUCODE","LISTING_DATE"],
                    f"(LISTING_DATE>='{first}')(LISTING_DATE<='{through}')")
    spans = {}
    for r in rows:
        sid,date = r["SECUCODE"],r["LISTING_DATE"][:10]
        if re.fullmatch(r"(?:6[0-9]{5}\.SH|[03][0-9]{5}\.SZ|920[0-9]{3}\.BJ)",sid) and date in days:
            end = min(len(days)-1,days.index(date)+(0 if sid.endswith(".BJ") else 4))
            spans[sid[:6]] = [date,days[end]]
    return spans


def collect(feed, cal, history, previous, save, stop):
    """Checkpoint each quarter. Reuse only complete batches with identical boundaries."""
    if "exits" not in history or not history.get("risk"):
        history["risk"],history["exits"] = shenzhen(feed,cal)
    history["exits"].update({k:d for k,d in EXIT.items() if cal["signals"][0]<=d<=cal["through"]})
    if cal["signals"][0]<"2026-12-26":
        history["risk"].update({k:[[d,"2026-12-26"]] for k,d in BJ_FLAG.items() if d<=cal["through"]})
    if "ipo" not in history:
        try:
            history["ipo"] = listings(feed,cal)
        except NOTICE_ERROR:
            history["ipo"] = {}
    old = previous.get("shEvents",{})
    batches = history.setdefault("shEvents",{})
    misses = 0
    for first,last in quarters(cal["through"]):
        if stop():
            raise InterruptedError
        if last not in batches:
            if last in old:
                batches[last] = old[last]
            else:
                try:
                    batches[last] = notices(feed,first,last,stop)
                except InterruptedError:
                    raise
                except NOTICE_ERROR:
                    misses += 1
                    if misses>=2:
                        break
                    continue
            save(first)
    history["risk"].update(sh_periods(batches,cal))
    save("")
