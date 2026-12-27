"""Dated HK trading identities. Public Webb-site data by David M. Webb (CC BY).
The checked-in reference contains dates and unit changes, never stock prices.
See data/sources/README.md for source, transformations and coverage.
"""
from __future__ import annotations

import csv
import datetime as dt
import re
from collections import defaultdict

from . import breadth_inputs as inputs, breadth_store as cache
from .paths import DATA

FIRST = "2008-12-31"
AS_OF = "2026-12-24"
COLUMNS = ["code","issue","first","last_trade","removed","observations","lot_changes"]


def reference(rows,end):
    """Read historical identities before joining present-day names, never by name alone."""
    active,withdrawn,panels = {},[],defaultdict(dict)
    for code,identity,first,last,removed,count,changes in rows:
        if (not re.fullmatch(r"0\d{4}",code) or not re.fullmatch(r"[1-9]\d{0,11}",identity)
                or bool(last)!=bool(removed) or not 0<=int(count)<=217):
            raise ValueError("港股交易单位表无效")
        issue = int(identity)
        if not first<=AS_OF or last and not first<=last<removed<=AS_OF:
            raise ValueError("历史身份日期不符")
        for d in (first,last,removed):
            if d and dt.date.fromisoformat(d).isoformat()!=d:
                raise ValueError("历史日期格式无效")
        if first>end:
            continue
        if removed and removed<=end:
            withdrawn.append((code,issue,first,last,removed,""))
        else:
            if code in active:
                raise ValueError("同日存在重复港股代码")
            active[code] = [issue,first]
        previous = ""
        for entry in changes.split("|") if changes else ():
            d,unit = entry.split("=")
            if (not max(FIRST,first)<=d<=AS_OF or (removed and d>=removed) or d<=previous
                    or dt.date.fromisoformat(d).isoformat()!=d or not 1<=int(unit)<=1_000_000):
                raise ValueError("港股手数变更无效")
            previous = d
            if d<=end:
                panels[d][code] = (issue,int(unit))
    # A secondary-to-primary listing can change the listing type without
    # changing either the legal issue or code. Keep only contiguous lives.
    for code,issue,first,last,removed,_ in sorted(withdrawn,key=lambda r:r[4],reverse=True):
        if active.get(code)==[issue,removed]:
            active[code] = [issue,first]
    return active,withdrawn,panels


def catalog(end):
    path = DATA/"hk-history.csv"
    with path.open(encoding="ascii",newline="") as file:
        rows = csv.reader(file)
        if next(rows,None)!=COLUMNS:
            raise ValueError("港股历史表列名不符")
        active,withdrawn,panels = reference(rows,end)
    if end>=AS_OF and (len(active)!=2764 or len(withdrawn)!=802 or len(panels)!=217):
        raise ValueError("港股历史表不完整")
    return active,withdrawn,panels


def inactive(feed):
    import json
    from .breadth_filings import SITE
    raw = json.loads(feed.get(SITE+"/ncms/script/eds/inactivestock_sehk_c.json").decode("utf-8-sig"))
    names = {r["c"]:r["n"].strip()[:48] for r in raw if re.fullmatch(r"0\d{4}",r.get("c","")) and r.get("n")}
    if len(names)<400:
        raise ValueError("披露易历史名单不完整")
    return names


def inactive_names(sheets,feed,cal,report,stop):
    key = "hkformer:"+cal["through"]
    inputs.materialize(sheets,feed,"hkformer",[(key,())],inactive,report,stop)
    return cache.read(sheets,key)


def same_issues(old,new):
    """Share histories only across an unambiguous listing with the same lower bound."""
    before = old.get("listed",{})
    earlier = old.get("issues",{})
    now = new.get("issues",{})
    blocked = set(old.get("ambiguous",())) | set(new.get("ambiguous",()))
    return {code for code,d in new.get("listed",{}).items() if d and code not in blocked
            and before.get(code)==d and earlier.get(code)==now.get(code)}


def reconcile(current,base,end,active_ids,names,removed_rows):
    """At most one life per code. Never borrow the lot or tape of an earlier issuer."""
    from .breadth_filings import temporary
    active_dates = dict(base["listed"])
    former = dict(base["archive"])
    withdrawn,removed,issues,unresolved = defaultdict(list),{},{},set()
    for code,issue,first,last,day,reason in removed_rows:
        if day<=end and not temporary(code,names.get(code,"")):
            withdrawn[code].append((day,issue,first,last,reason))
    changed = 0
    for code in current:
        if code in active_ids and active_dates.get(code,"")<=AS_OF:
            issue,first = active_ids[code]
            issues[code] = issue
            if active_dates.get(code,"")<first:
                active_dates[code] = first
                changed += 1
        for day,issue,first,last,reason in withdrawn.get(code,()):
            if issue!=issues.get(code) and day>active_dates.get(code,"9999"):
                # A new board/issuer has reused this number. Keep a strict left bound.
                active_dates[code] = day
                changed += 1
    added = 0
    ambiguous = []
    for code,terms in withdrawn.items():
        if code in current or code not in names:
            continue
        day,issue,first,last,reason = max(terms)
        known = active_dates.get(code)
        if known and known>last:
            unresolved.add(code)
            continue
        if code not in former:
            # The old board lot is filled from a dated, identity-matched market
            # sheet below. Never assign a made-up round lot to a delisted share.
            former[code] = [names[code],"GEM" if code.startswith("08") else "HK",None,""]
            added += 1
        elif known!=first:
            # The other feed may associate the number with an earlier GEM
            # listing or a different issuer. Only HKEX's inactive name and
            # dated trading units are safe. Do not join its financial sheets.
            former[code] = [names[code],former[code][1],None,""]
            ambiguous.append(code)
        active_dates[code] = max(first,known or "")
        removed[code] = day
        issues[code] = issue
    return dict(listed=active_dates,archive=former,removed=removed,issues=issues,ambiguous=ambiguous,
                identities=dict(added=added,withdrawals=len(removed),shifted=changed,
                                unmatched=len(unresolved),archivedIssues=sum(map(len,withdrawn.values()))))


def attach(history,panels,stop):
    """Keep only the most recent continuous identity. An unresolved conflict
    may not leak into a later factor lookback, announcement or fill.
    """
    firsts = history["listed"]
    removed = history["removed"]
    ids = history["issues"]
    lots,blocked = {},{}
    matched = conflicts = 0
    confirmed = {}
    for day,changes in sorted(panels.items()):
        if stop():
            raise InterruptedError
        for code,(issue,unit) in changes.items():
            if not firsts.get(code,"9999")<=day<removed.get(code,"9999") or code not in ids:
                continue
            if ids[code]!=issue:
                conflicts += 1
                blocked.setdefault(code,[]).append(day)
                lots.pop(code,None)
                confirmed.pop(code,None)
                continue
            confirmed.setdefault(code,day)
            if type(unit) is not int or not 1<=unit<=1_000_000:
                continue
            matched += 1
            events = lots.setdefault(code,[])
            if not events or unit!=events[-1][1]:
                events.append([day,unit])
    for code in blocked:
        firsts[code] = confirmed.get(code,"9999-12-31")
    history["lots"] = lots
    history["conflicts"] = blocked
    history["identities"].update(snapshots=len(panels),matches=matched,conflicts=conflicts,
                                  changes=sum(len(x)-1 for x in lots.values()),
                                  lots=len(lots),archivedLots=len(history["archive"].keys()&lots.keys()),
                                  referenceThrough=AS_OF)
    return history


def transfers(history):
    """Same security, different ticker. Exclude reuse, name matches and non-contiguous lives."""
    listed = history.get("listed",{})
    exits = history.get("removed",{})
    issues = history.get("issues",{})
    unsafe = set(history.get("ambiguous",())) | set(history.get("conflicts",{}))
    starts,ends = defaultdict(list),defaultdict(list)
    for code,issue in issues.items():
        if type(issue) is not int or issue<=0 or not listed.get(code):
            continue
        starts[issue,listed[code]].append(code)
        if code in exits and listed[code]<exits[code]:
            ends[issue,exits[code]].append(code)
    result = {}
    for key,old in ends.items():
        new = starts.get(key)
        if (len(old)==1 and new and len(new)==1 and old[0]!=new[0]
                and old[0] not in unsafe and new[0] not in unsafe
                and key[1]<exits.get(new[0],"9999")):
            result[old[0]] = (key[1],new[0])
    return result


def transfer_names(history,current):
    # HKEX's directory of inactive names is indexed by code. Another company
    # may previously have occupied the same GEM number. This is a display
    # alias only. Preserve each board, lot schedule and announcement boundary.
    pairs = transfers(history)
    archive = history["archive"]
    for code,(day,successor) in sorted(pairs.items(),key=lambda p:p[1][0],reverse=True):
        info = current.get(successor) or archive.get(successor)
        if info and code in archive:
            archive[code] = [info[0],*archive[code][1:]]
    history["identities"]["transfers"] = len(pairs)


def continue_lots(history,old,current,day):
    """After the reference date, keep each local observation from its own date."""
    from .breadth_filings import temporary
    lots = history["lots"]
    for code in same_issues(old,history):
        for d,v in old.get("lots",{}).get(code,()):
            if AS_OF<d<=day:
                lots.setdefault(code,[]).append([d,v])
    if day>AS_OF:
        for code,(name,_,unit,_) in current.items():
            if temporary(code,name):
                continue
            if (not history["listed"].get(code,"9999")<=day or
                    type(unit) is not int or not 1<=unit<=1_000_000):
                continue
            events = lots.setdefault(code,[])
            if not events or events[-1][0]<day and events[-1][1]!=unit:
                events.append([day,unit])
    history["identities"].update(changes=sum(len(x)-1 for x in lots.values()),lots=len(lots))
