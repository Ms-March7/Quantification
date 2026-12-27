"""Reconcile a bounded set of legacy HK share denominations against raw day bars.

The two feeds can disagree on both the unit of a share and its price before
2006. Keep only co-observed trading dates up to the splice, verify an overlap,
and never add a date or trade from a future segment. See data/sources/README.md.
"""
from __future__ import annotations

from datetime import date, timedelta
from itertools import pairwise
import json
import math
import re
import time

from . import breadth_history as history, breadth_store as cache, sina_daily

ROOT = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param="
RAW = "hkraw:"
FIRST = "1998-06-01"
# Exact security IDs, not issuer names or a list of successful investments.
# At least 30 co-dated closes on materially different price scales.
ISSUES = {
    "00005":1088, "00059":172, "00200":1156, "00211":1256, "00228":3178,
    "00245":1245, "00273":429, "00286":118, "00292":1318, "00310":233,
    "00397":1214, "00412":1030, "00476":992, "00479":1009, "00557":256,
    "00577":1016, "00585":967, "00616":918, "00663":1259, "00673":1085,
    "00899":1309, "00943":1040, "00959":1118, "01051":1006, "01114":2245,
    "01166":424, "01222":1303, "01226":3271,
}


def until(code):
    return "2005-08-03" if code=="00005" else "2006-01-06"


def identity(code,roster):
    if (code not in ISSUES or code in roster.get("ambiguous",()) or code in roster.get("conflicts",{})
            or roster.get("issues",{}).get(code)!=ISSUES[code]):
        return None
    start = roster.get("listed",{}).get(code)
    if start and start<until(code)<roster.get("removed",{}).get(code,"9999"):
        return dict(code=code,issue=ISSUES[code],first=start,end=until(code))
    return None


def page(feed,code,end,limit):
    if not re.fullmatch(r"0\d{4}",code) or code not in ISSUES or not 1<=limit<=1600:
        raise ValueError("港股早期行情请求不合法")
    end = date.fromisoformat(end).isoformat()
    ticker = "hk"+code
    url = f"{ROOT}{ticker},day,,{end},{limit},"
    response = json.loads(feed.get(url,"https://gu.qq.com/"))
    if not isinstance(response,dict) or response.get("code")!=0:
        raise ValueError("港股历史接口未返回有效结果")
    payload = response.get("data")
    if not isinstance(payload,dict) or not isinstance(payload.get(ticker),dict):
        raise ValueError("港股历史与代码不符")
    rows = payload[ticker].get("day")
    if not isinstance(rows,list) or not rows or len(rows)>limit:
        raise ValueError("缺少港股不复权日线")
    accepted = []
    previous = ""
    for r in rows:
        if not isinstance(r,list) or len(r)<6:
            raise ValueError("港股日线字段不完整")
        d = date.fromisoformat(r[0]).isoformat()
        if not previous<d<=end:
            raise ValueError("港股日线日期错序")
        previous = d
        try:
            shares = float(r[5])
            if not 0<shares<1e15 or not shares.is_integer():
                continue
            o,c,h,l = map(float,r[1:5])
            if 0<l<=min(o,c)<=max(o,c)<=h<1e6:
                accepted.append([d,o,c,h,l,int(shares)])
        except (TypeError,ValueError,OverflowError):
            continue
    return accepted,rows[0][0] if len(rows)==limit else None


def collect(sheets,feed,cal,members,roster,report,stop):
    """Optional historical cross-check. Reuse each confirmed page across generations."""
    pending = []
    for code in sorted(ISSUES.keys() & members.keys()):
        meta = identity(code,roster)
        if not meta or cal["through"]<meta["end"]:
            continue
        item = cache.read(sheets,RAW+code) or {}
        if not item.get("rows") or any(item.get(k)!=v for k,v in meta.items()):
            pending.append(meta)
    missed = 0
    last = 0.
    for n,meta in enumerate(pending):
        code,end = meta["code"],meta["end"]
        first = max(FIRST,meta["first"])
        report(n,len(pending))
        rows = []
        for _ in range(2):
            if stop():
                raise InterruptedError
            while last and (left:=last+13-time.monotonic())>0:
                if stop():
                    raise InterruptedError
                time.sleep(min(.25,left))
            size = min(1600,(date.fromisoformat(end)-date.fromisoformat(first)).days+1)
            try:
                item,err = history.fetch_one(lambda k:page(feed,k,end,size),code)
            except RuntimeError:
                # Access restrictions end this optional stage. Never roll
                # back the primary historical feed or retry a blocked host.
                return missed+len(pending)-n
            last = time.monotonic()
            if err:
                missed += 1
                if missed>=3:
                    return missed+len(pending)-n-1
                break
            batch,oldest = item
            rows = [r for r in batch if r[0]>=first]+rows
            if not oldest or oldest<=first:
                if rows:
                    with sheets:
                        cache.save(sheets,RAW+code,dict(meta,rows=rows))
                else:
                    missed += 1
                break
            end = (date.fromisoformat(oldest)-timedelta(days=1)).isoformat()
        else:
            missed += 1
    if pending:
        report(len(pending),len(pending))
    return missed


# Trade dates bracketing verified corporate actions. Reference =
# (previous close * unit multiplier - capital distribution + subscription) / divisor.
# The corrected reference never replaces an actual opening or closing price.
TERMS = {
    ("01114","2000-04-10","2000-04-11"):(1,0,0,20),
    ("00557","2000-08-15","2000-08-16"):(1,0,0,3.59),
    ("00557","2000-10-03","2000-10-04"):(1,.95,0,1),
    ("00273","2003-01-02","2003-01-07"):(25,0,0,1),
    ("00577","2003-10-15","2005-01-31"):(250,0,2.5,3.5),
    # The secondary adjustment feed moves a day before the ex-date.
    ("00663","2003-10-08","2003-10-09"):(1,0,0,1),
    ("00663","2003-10-09","2003-10-10"):(1,0,13*.013,14),
}
# Older unit shifts with no verified issuer notice. Accept only if the
# primary-vs-independent conversion at the new OPEN confirms both price scales.
UNITS = {("00211","1998-06-22","1998-06-30"):10,
         ("00245","1998-11-06","1998-11-13"):1/40,
         ("00286","1998-12-04","1999-01-08"):10}


def apply_terms(code,bars,primary,stats):
    for before,bar in zip(bars,bars[1:]):
        key = code,before[0],bar[0]
        if key in TERMS:
            mult,paid,subscription,divisor = TERMS[key]
            value = (before[2]*mult-paid+subscription)/divisor
            label = "documentedUnits"
        elif key in UNITS:
            scale = (bar[1]/primary[bar[0]][1])/(before[2]/primary[before[0]][2])
            if not math.isclose(scale,UNITS[key],rel_tol=.002):
                stats["unitConflict"] += 1
                continue
            value = before[2]*UNITS[key]
            label = "jointUnits"
        else:
            continue
        ref = math.floor(value*1000+.5000001)/1000
        if ref>0 and bar[5]!=ref:
            bar[5] = ref
            stats[label] += 1


# Verified long suspensions with both a share consolidation and an offer.
# On these dates, simply chaining vendor factors uses two different share
# denominations. Each entry identifies ONE issue and a pair of adjacent bars:
# issue, last trade, resumption, last close, consolidation, subscribed per new
# share, subscription price in HKD and free shares per new share.
# 00928 consolidates again *after* the offer: terms expressed in final units.
# 00948 uses the issuer's stated HKD equivalent of USD 0.16.
# References and exact denominators: docs/execution-history.md.
RESUMPTIONS = {
    "00254":(1139,"2016-07-29","2022-03-10",0.142,10,1,.11,0),
    "00274":(2737,"2011-06-28","2016-05-26",0.087,2,2,.03,0),
    "00334":(1198,"2010-08-02","2015-06-25",0.202,10,2,.35,0),
    "00439":(314,"2008-09-22","2012-05-07",0.025,20,8,.10,5/7),
    "00456":(1216,"2003-12-16","2012-02-23",0.27,4,23/3,.12,2),
    "00627":(2695,"2008-09-17","2013-09-23",0.014,100,5,.15,2),
    "00689":(1066,"2003-03-04","2006-09-26",0.01,100,9/5,.06,0),
    "00865":(2815,"2009-11-26","2016-10-27",0.168,10,2,.13,0),
    "00928":(3322,"2008-07-29","2011-08-09",0.4,100,339/5,.10,0),
    "00948":(5842,"2014-06-27","2017-11-30",0.21,20,2/5,1.248,0),
    "01007":(6317,"2012-03-21","2018-07-06",1.68,2,1/5,.1025,0),
    "01076":(3099,"2008-12-12","2012-09-06",0.295,80,7,.5622,0),
    "01116":(3605,"2012-01-06","2018-11-21",0.123,2,4,.20,0),
    "01139":(922,"2006-09-26","2012-06-11",0.149,20,110,.13,0),
    "01175":(4545,"2009-07-28","2013-07-08",7.6,10,1,.74,0),
    "01220":(1172,"2006-07-14","2012-01-11",1.01,3,2/3,.133,0),
    "02309":(3446,"2014-12-04","2016-10-17",0.067,20,1/2,.08,0),
    "02326":(3442,"2008-10-17","2012-05-18",0.08,4,1/2,.192,0),
    "02336":(3313,"2008-12-01","2012-02-28",0.07,20,2,.20,0),
    "08148":(3460,"2007-03-21","2013-02-28",0.31,2,4,.15,0),
    "08173":(3141,"2017-03-17","2019-11-14",0.027,50,10/6,.19,0),
}


# Exchange rights and open offers. Same fields as RESUMPTIONS, with multiple
# independent events per issue. The third field is the first normal-counter
# trade after the ex-date (not necessarily the ex-date itself). For 00275
# in 2011, HKD 0.30 per later 10:1 consolidated share is 0.03 per old share.
# The vendor's factor can depend on the ex-day CLOSE. Never use that factor,
# open, or close to determine an adjustment at the opening auction here.
OFFERS = {
    "00155": ((1092,"2009-06-24","2009-06-25",0.154,1,0.5,0.08,0),),
    "00198": ((1024,"2005-04-28","2009-07-31",0.355,1,3,0.1,0),),  # ex 2009-06-25
    "00221": ((3224,"2015-08-19","2015-08-20",0.129,1,2.5,0.105,0),),
    "00275": (
        (131,"2009-02-10","2009-02-11",0.92,1,3,0.35,0),
        (131,"2011-03-10","2011-03-11",0.2,1,8,0.03,0),
        (131,"2015-06-17","2015-07-03",0.213,2,6,0.16,0),  # ex 2015-06-19
        (131,"2016-03-29","2016-04-14",0.034,10,8,0.25,0),  # ex 2016-03-31
    ),
    "00307": ((1136,"2013-03-01","2013-03-04",0.72,1,0.5,0.5,0),),
    "00449": ((5150,"2010-09-21","2010-09-22",5.73,1,0.5,1,0),),
    "00572": ((3307,"2020-07-02","2020-07-17",0.01,20,0.5,0.18,0),),  # ex 2020-07-06
    "00692": (
        (2392,"2010-11-16","2010-11-17",0.237,1,8,0.05,0),
        (2392,"2011-06-14","2011-06-15",0.31,1,22,0.05,0),
        (2392,"2012-07-03","2012-07-04",0.138,1,3.5,0.12,0),
    ),
    "00705": ((5053,"2015-10-12","2015-10-13",0.127,1,0.5,0.1,0),),
    "00706": ((1631,"2017-09-11","2017-09-12",0.09,1,0.75,0.067,0),),
    "00729": ((1098,"2020-01-24","2020-01-29",0.203,1,0.5,0.2,0),),
    "00801": ((3013,"2013-12-03","2013-12-04",0.83,1,0.5,0.5,0),),
    "00885": (
        (2982,"2010-01-08","2010-01-11",0.31,1,2.5,0.28,0),
        (2982,"2011-03-22","2011-03-23",0.229,1,8,0.125,0),
        (2982,"2013-02-07","2013-02-08",0.295,1,0.5,0.25,0),
    ),
    "00997": ((2613,"2021-02-18","2021-03-05",0.081,5,3,0.38,0),),  # ex 2021-02-22
    "01019": ((6059,"2015-04-08","2015-04-09",1.15,1,3,0.25,0),),
    "01174": (
        (1181,"2009-05-27","2009-05-29",0.93,1,0.5,0.6,0),
        (1181,"2014-11-19","2014-11-20",0.26,1,0.5,0.18,0),
    ),
    "01249": ((11078,"2014-10-20","2014-10-21",7.36,1,0.5,5.1,0),),
    "01639": ((3649,"2017-02-09","2017-02-10",0.68,1,0.25,0.55,0),),
    "02366": ((3612,"2012-01-09","2012-01-10",0.33,1,4,0.08,0),),
    "02868": ((3438,"2019-12-16","2019-12-17",2.5,1,0.5,1.87,0),),
    "08072": ((10540,"2017-10-18","2017-11-02",0.038,4,1.5,0.15,0),),  # ex 2017-10-20
    "08089": ((2509,"2020-06-18","2020-06-19",0.105,1,0.5,0.08,0),),
    "08108": (
        (2734,"2013-11-01","2013-11-04",0.228,1,4,0.1,0),
        (2734,"2016-07-07","2016-07-08",0.106,1,10,0.12,2),
    ),
    "08116": ((2701,"2014-12-11","2014-12-12",0.305,1,2,0.1,0),),
    "08165": (
        (3364,"2014-09-23","2014-09-24",0.079,1,0.5,0.05,0),
        (3364,"2017-01-17","2017-01-18",0.1,1,0.125,0.086,0),
    ),
    "08171": ((3366,"2010-06-04","2010-06-07",0.239,1,4,0.04,0),),
    "08192": (
        (3370,"2013-11-28","2013-11-29",0.124,1,0.5,0.07,0),
        (3370,"2015-02-18","2015-02-23",0.16,1,0.5,0.1,0),
        (3370,"2017-04-03","2017-04-05",0.37,1,0.5,0.3,0),
    ),
    "08202": ((3372,"2014-10-29","2014-11-13",0.239,10,25,0.215,0),),  # ex 2014-10-31
    "08212": (
        (3374,"2010-12-02","2010-12-17",0.045,10,3,0.2,0),  # ex 2010-12-06
        (3374,"2012-06-19","2012-06-20",0.158,1,5,0.138,0),
        (3374,"2014-08-11","2014-08-26",0.076,10,8,0.2,0),  # ex 2014-08-13
        (3374,"2015-06-11","2015-06-26",0.09,20,30,0.105,0),  # ex 2015-06-15
        (3374,"2017-05-16","2017-05-17",0.193,1,3,0.168,0),
    ),
    "08242": ((7313,"2015-11-13","2015-11-16",0.305,1,3,0.2,0),),
    "08265": ((6521,"2015-04-20","2015-04-21",1.15,1,0.5,0.7,0),),
    "08266": ((3394,"2011-05-11","2011-05-12",0.238,1,1,0.1,0),),
    "08272": ((3408,"2016-11-11","2016-11-28",0.081,2,9,0.13,0),),  # ex 2016-11-15
    "08351": (
        (5432,"2013-04-16","2013-04-17",0.27,1,0.3,0.11,0),
        (5432,"2014-02-11","2014-02-12",0.138,1,0.7,0.12,0),
    ),
}


def adjust_references(code,bars,roster,stats):
    """Use published terms only at a verified boundary of the same issue."""
    if (code not in RESUMPTIONS and code not in OFFERS
            or code in roster.get("ambiguous",()) or code in roster.get("conflicts",{})):
        return
    issue = roster.get("issues",{}).get(code)
    events = {row[2]:("offer",row) for row in OFFERS.get(code,())}
    if code in RESUMPTIONS:
        event = RESUMPTIONS[code]
        events[event[2]] = ("resumption",event)
    for before,bar in pairwise(bars):
        if bar[0] not in events:
            continue
        kind,row = events[bar[0]]
        expected,previous,_,price,mult,shares,subscription,bonus = row
        if issue!=expected:
            continue
        if before[0]!=previous or not math.isclose(before[2],price,abs_tol=.00001):
            stats[kind+"Conflict"] += 1
            continue
        value = (before[2]*mult+subscription*shares)/(1+shares+bonus)
        ref = math.floor(value*1000+.5000001)/1000
        if ref>0 and ref!=bar[5]:
            bar[5] = ref
            stats[kind+"References"] += 1


def transfer_adjustments(db,cal,roster,previous=None):
    """Handle a split/dividend between two tapes of the same issue.

    The successor's first bar has no previous close. Use only the change
    in its dated factors across the gap, never the move in market price.
    """
    from .breadth_hk_history import transfers
    days = [d for d in cal["days"] if d>=cal["signals"][0]]
    def path(code):
        row = db.execute("SELECT body FROM items WHERE key=?",("p"+code,)).fetchone()
        return cache.stock_path(row[0],days) if row else {}
    before = (cache.read(previous,"history") or {}) if previous is not None else {}
    saved = before.get("transferAdjustments",{})
    result = {}
    for old,(change,new) in transfers(roster).items():
        prior,later = path(old),path(new)
        if not prior or not later:
            continue
        a,b = max(prior),min(later)
        if not a<change<=b:
            raise ValueError("港股换码前后的交易日期重叠")
        event = saved.get(new)
        if (event and event[:3]==[old,a,b] and
                before.get("issues",{}).get(new)==roster["issues"][new]):
            result[new] = event
            continue
        q = cache.read(db,"q"+new) or {}
        rates = q.get("rates",()) if q.get("end")==cal["through"] else ()
        left = right = None
        for day,m in rates:
            if day>b:
                break
            if day<=a:
                left = m
            right = m
        if left and right and left!=right:
            result[new] = [old,a,b,right/left]
    return result


def reconcile(code,rows,rates,cal,roster,source,stats):
    meta = identity(code,roster)
    if meta and source and cal["through"]>=meta["end"] and all(source.get(k)==v for k,v in meta.items()):
        end = meta["end"]
        primary = {r[0]:r for r in rows if max(meta["first"],FIRST)<=r[0]<=end and r[0] in cal["days"]}
        joint = [r for r in source.get("rows",()) if r[0] in primary]
        if (len(joint)>=42 and all(l[0]<r[0] for l,r in zip(joint,joint[1:]))
                and all(abs(r[2]-primary[r[0]][2])<.00051 for r in joint[-12:])
                and sum(abs(r[2]/primary[r[0]][2]-1)>.1 for r in joint)>=30):
            stats["rawLegacy"] += len(joint)
            stats["unmatchedLegacy"] += len(primary)-len(joint)
            combined = joint+[r for r in rows if r[0]>end]
            result = sina_daily.adjust(combined,rates,cal,stats=stats,raw_before=end)
            apply_terms(code,result[:len(joint)],primary,stats)
            adjust_references(code,result,roster,stats)
            return result
        stats["rawRejected"] += 1
    result = sina_daily.adjust(rows,rates,cal,stats=stats)
    adjust_references(code,result,roster,stats)
    return result
