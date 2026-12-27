"""Keep today's name flags separate from dated trading restrictions."""
from __future__ import annotations

from bisect import bisect_left
from collections import defaultdict
import calendar
import csv
import http.client
import json
from urllib.parse import urlencode
import datetime as dt
import re
import unicodedata
from xml.etree import ElementTree as ET
import zipfile

from . import breadth_source as src, cn_directory, rules
from .paths import DATA

CHANGES = "https://www.szse.cn/api/report/ShowReport?SHOWTYPE=xlsx&CATALOGID=SSGSGMXX&TABKEY=tab2"
FOREVER = "9999-12-31"
SH_VERSION = 2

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
    result = dict(history.get("ipo",{}))
    for code,day in history.get("exits",{}).items():
        result[code] = [*result[code],day] if code in result else [day,None]
    return result


def warned(periods, code, day):
    if code in periods:
        return any(a<=day<b for a,b in periods[code])
    return rules.warned(code,day)


BULLETINS = "https://query.sse.com.cn/security/stock/queryCompanyBulletinNew.do?"
NOTICE_ERROR = (OSError, ValueError, KeyError, TypeError, AttributeError, http.client.HTTPException)


def debt_security(title):
    # Issuers often suspend a convertible bond and the stock together.
    # A warning explicitly targeting the stock still applies in that case.
    bond = re.search(r"公司债|债券|可转债|可交换债|债务融资工具",title)
    return bool(bond and not re.search(r"(?:股票|A股)[^债，。；]{0,34}风险警示",title))


def change(title):
    """Ignore proposals, applications, risk reminders and other unconfirmed changes."""
    if re.search(r"申请|拟|可能|进展|提示|更正|补充|暂缓|不予|预告|审计|预计|说明|未能|不再|延期|暂不",title):
        return None
    if debt_security(title) or not re.search(r"停牌|复牌|风险警示的公告$",title):
        return None
    if re.search("撤销|撤消|取消",title):
        # A restructuring warning can end while a financial or delisting
        # warning remains. “撤销退市风险警示及其他风险警示” ends both.
        issue = r"(?:财务类|规范类)?(?:退市|其他|其它)风险警示"
        applying = r"(?:仍)?(?:继续)?(?:将)?被?(?:叠加)?(?:实施|实行|予以)"
        if (re.search(r"(?:[及并暨但后]|同时|转为|仍|继续)"+applying+issue,title)
                or re.search(r"(?:转为|仍|继续)(?:存在|适用)?"+issue,title)
                or re.search(applying+issue+r"(?:并|同时|暨|及)(?:撤销|撤消|取消)",title)):
            return True
        return None if "部分" in title else False
    if "实施" in title or "实行" in title:
        return True
    return None


def observation(day, code, name, title):
    # An announcement of a suspension normally precedes the new name by one
    # trading day. An explicit resumption (without suspension) uses day zero.
    resumes = "复牌" in title and "停复牌" not in title and "停牌" not in title
    # SECURITY_NAME can be empty or even belong to a different issuer in a
    # bulletin group. An unmarked name is never a withdrawal notice.
    before = True if (name and marked(name)) or marked(title) else None
    return [day,code,before,change(title),int(not resumes)]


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
        if page==1 and total==0 and not groups and int(data["pageNo"])==1:
            return []
        if not 0<total<=800 or expected!=total or int(data["pageNo"])!=page or not groups:
            break
        for group in groups:
            for r in group:
                code,d,n,t = r.get("SECURITY_CODE"),r.get("SSEDATE"),r.get("SECURITY_NAME"),r.get("TITLE")
                if re.fullmatch(r"6[0-9]{5}",code or "") and d and first<=d<=last and t and "风险警示" in t and not debt_security(t):
                    docs.append(observation(d,code,n,t))
        seen += len(groups)  # The exchange counts bulletin groups, not individual titles.
        if seen==expected:
            return docs
    raise ValueError("沪市风险公告分页不完整")


def load_sh_events():
    """Dated public trading-name changes, with a book or filing locator per fact."""
    events = defaultdict(dict)
    with (DATA/"sh-risk.csv").open(encoding="utf-8-sig",newline="") as f:
        reader = csv.reader(f)
        if next(reader,None)!=["code","date","warned","source"]:
            raise ValueError("沪市风险日期表头不符")
        for code,d,flag,source in reader:
            if (not re.fullmatch(r"6\d{5}",code) or dt.date.fromisoformat(d).isoformat()!=d
                    or flag not in ("0","1") or not source or d in events[code]):
                raise ValueError("沪市风险状态记录异常")
            events[code][d] = flag=="1"
    return dict(events)


def sh_periods(batches, cal, *, confirmed=None, listed=None):
    days = list(cal["days"])
    events = defaultdict(dict)
    for rows in batches.values():
        for d,code,old,new,offset in rows:
            if old is not None:
                events[code].setdefault(d,old)
            if new is not None:
                i = bisect_left(days,d)
                # A dated filing supersedes its title's *estimate*, even when
                # the actual resumption is a day earlier or later.
                known = (confirmed or {}).get(code,{})
                if any(day in known for day in days[i:i+3]):
                    continue
                if i+offset<len(days):
                    events[code][days[i+offset]] = new
    # Exchange tables and filings provide the effective date, whereas
    # announcement titles only support a date estimate. Respect issuer boundaries.
    for code,rows in (confirmed or {}).items():
        for day,flag in rows.items():
            if day<=days[-1]:
                events[code][day] = flag
    for code,first in (listed or {}).items():
        if code in events and first:
            events[code] = {d:v for d,v in events[code].items() if d>=first}
    return from_states(events,cal["signals"][0])


def quarters(through, since=None):
    latest = dt.date.fromisoformat(through)
    n = latest.year*4+(latest.month-1)//3
    first = int(since[:4])*4+(int(since[5:7])-1)//3 if since else n-9
    for q in range(first,n+1):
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
    history["risk"].update({k:[[d,FOREVER]] for k,d in BJ_FLAG.items() if d<=cal["through"]})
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
