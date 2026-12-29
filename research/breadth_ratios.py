"""Point-in-time HK valuation observations. A chart's sampling dates are not trading dates."""
from __future__ import annotations

from bisect import bisect_left
import datetime as dt
import json
import re

from . import breadth_history as history, breadth_store as cache, valuation
from .breadth_filings import temporary

SPANS = {"a": ("全部", 0), "t": ("近十年", 10), "f": ("近五年", 5), "d": ("近三年", 3)}
KINDS = {"b":"pb", "e":"pe"}


def tasks(members, listed, end, removed=None, *, signals=()):
    through = dt.date.fromisoformat(end)
    # Request a shorter window only when it can add dates. Recent listings
    # otherwise return identical 'all' data for every selection.
    removed = removed or {}
    for span,(_,years) in SPANS.items():
        first = through
        if years:
            try:
                first = through.replace(year=through.year-years)
            except ValueError:
                first = through.replace(year=through.year-years,day=28)
        index = bisect_left(signals,first.isoformat())
        observation = signals[index] if index<len(signals) else first.isoformat()
        for code in sorted(members,key=lambda x:x[::-1]):
            if not re.fullmatch(r"\d{5}",code) or temporary(code,members[code][0]):
                continue
            # The window must contain a signal before withdrawal. A span
            # covering only a weekend or a holiday contributes no valuation.
            # Always retain the full-history request.
            if years and removed.get(code,"9999")<=observation:
                continue
            start = listed.get(code)
            if start and (start>end or years and start>first.isoformat()):
                continue
            for kind in KINDS:
                yield "r"+span+kind+code


def download(feed, key, through):
    if not re.fullmatch(r"r[atfd][be]\d{5}",key):
        raise ValueError("估值代码有误")
    span = SPANS[key[1]][0]
    metric, code = KINDS[key[2]], key[3:]
    body = feed.get(valuation.hk_ratio_url(code,metric,span),"https://gushitong.baidu.com/")
    series = valuation.parse_hk_ratio(json.loads(body),code,metric,dt.date.fromisoformat(through),span=span,include_weekends=True)
    return {"end":through,"data":sorted(series.items())}


def collect(db, feed, members, listed, through, report, stop, *, removed=None, signals=(), closed=None):
    all_keys = list(tasks(members,listed,through,removed,signals=signals))
    present = {k for k, in db.execute("SELECT key FROM items WHERE key GLOB 'r[atfd][be]*'")}
    old = cache.read(db,"ratios") or {}
    # Closed windows can be reused. Refresh each security's densest source
    # and merge new observations instead of replacing the older series.
    if old.get("end")!=through:
        check = {key[2:]:key for key in all_keys}.values()
    else:
        check = old.get("pending",())
    # Write the new cutoff and the list of unfinished refreshes atomically.
    # Successful rows have their own cutoff even if the process stops between
    # a batch commit and its progress callback.
    force = set(old.get("retry",())) if old.get("end")==through else set()
    previous = set()
    for key in check:
        if key not in present:
            continue
        entry = cache.read(db,key)
        if entry.get("end")==through:
            continue
        code = key[3:]
        if closed and code in closed and entry.get("end","") >= (removed or {}).get(code,"9999"):
            # Never freeze a missing ratio, an earlier request failure or a pending repair.
            if (key not in old.get("pending",()) and key not in old.get("retry",())
                    and any(v is not None and d<=closed[code] for d,v in entry.get("data",()))):
                continue
        previous.add(key)
    previous.update(force & present)
    previous.intersection_update(all_keys)
    missing = [k for k in all_keys if k not in present or k in previous]
    with db:
        cache.save(db,"ratios",{"end":through,"pending":sorted(previous),"retry":sorted(force)})

    def merge(key,item):
        # Runs in the writer thread. Keep the actual database being updated
        # and its connection, even on a resumed or isolated import.
        if key in previous:
            values = dict(cache.read(db,key)["data"])
            for day,number in item["data"]:
                # A formerly absent observation can inform a new signal.
                # retain() still freezes every previously published date.
                if values.get(day) is None:
                    values[day] = number
            item["data"] = sorted(values.items())
        if key in force:
            # Commit completion in the same transaction as this chart so
            # an interruption in the progress callback won't download it again.
            force.remove(key)
            state = cache.read(db,"ratios")
            state["retry"] = sorted(force)
            cache.save(db,"ratios",state)
        return item

    def progress(n,errors):
        report(len(all_keys)-len(missing)+n,len(all_keys),errors)

    gaps = history.batch(db,missing,lambda key:download(feed,key,through),progress,stop,prepare=merge)
    with db:
        cache.save(db,"ratios",{"end":through,"pending":sorted(previous & gaps.keys()),
                                "retry":sorted(force & gaps.keys())})
        cache.save(db,"ratio-gaps",gaps)
    return gaps


MAX_AGE = 15


def align(series,signals,listed,notices=(),limit=MAX_AGE):
    """Keep actual dates. Never infer a prior trading day's value from a later chart point."""
    from bisect import bisect_right
    days = sorted(d for d in series if d>=listed)
    publications = sorted(notices)
    exact,prior,dates = [],[],[]
    for d in signals:
        exact.append(series.get(d) if d>=listed else None)
        j = bisect_right(days,d)-1
        prev = days[j] if j>=0 else None
        # An explicitly missing or negative observation supersedes a prior
        # positive value. Do not seek backward for a more favourable number.
        if prev and (dt.date.fromisoformat(d)-dt.date.fromisoformat(prev)).days>limit:
            prev = None
        # Only dates are known. A filing dated d is visible starting d+1.
        # Invalidate an older mark on the first day a report is usable, even
        # when its notice date is exactly the old observation date.
        if prev and prev<d and bisect_left(publications,prev)!=bisect_left(publications,d):
            prev = None
        prior.append(series.get(prev) if prev else None)
        dates.append(prev)
    return exact,prior,dates


def prior_index(db,previous,signals):
    from .breadth_hk_history import same_issues
    if previous is None or (cache.read(previous,"status") or {}).get("format")!=2:
        return set(),{}
    last = cache.read(previous,"calendar")["signals"]
    known = {d:k for k,d in enumerate(last)}
    matches = same_issues(cache.read(previous,"history"),cache.read(db,"history"))
    return matches,{j:known[d] for j,d in enumerate(signals) if d in known}


def retain(previous,code,kind,metric,overlap,exact,recent,dates):
    """Preserve published observations including missing or invalid values.
    A shorter chart or a correction received later must not change earlier ranks.
    """
    def copy(stored,values):
        for j,k in overlap.items():
            values[j] = stored[k] if stored else None
    copy(cache.read(previous,kind+code),exact)
    copy(cache.read(previous,"prior:"+kind+code),recent)
    copy((cache.read(previous,"asof:"+code) or {}).get(metric),dates)


def observations(inputs,code,kind,first,end,through):
    result = {}
    for span in SPANS:
        item = cache.read(inputs,"r"+span+kind+code)
        if item:
            for d,value in item["data"]:
                if first<=d<end and d<=through:
                    result[d] = value
    return result


def build(db,inputs,members,listed,signals,report,stop,*,current=None,removed=None,previous=None):
    from .breadth_hk_history import transfers
    links = transfers(cache.read(db,"history") or {})
    matches,overlap = prior_index(db,previous,signals)
    current = members if current is None else current
    removed = removed or {}
    n = len(members)
    totals = {"pb":0,"pe":0}
    active = {"pb":0,"pe":0}
    recent = {"pb":0,"pe":0}
    absent = {kind:set(current) for kind in KINDS}
    for i,code in enumerate(members):
        if stop():
            raise InterruptedError
        if i%80==0:
            db.commit()
            report(i,n)
        if code not in listed or temporary(code,members[code][0]):
            continue
        records = cache.read(db,"f"+code) or []
        dates,aliases = {},{}
        earlier_aliases = (cache.read(previous,"ratio-via:"+code) or {}) if code in matches else {}
        for kind,metric in KINDS.items():
            combined = observations(inputs,code,kind,listed[code],removed.get(code,"9999"),signals[-1])
            # A former GEM code can have no chart at all. Only a verified
            # one-to-one transfer can supply a chart, and only for the old
            # lifetime. A present chart (even null) always takes priority.
            via = None
            if not combined and code in links and code.startswith("08"):
                until,successor = links[code]
                if removed.get(code)==until:
                    combined = observations(inputs,successor,kind,listed[code],until,signals[-1])
                    if combined:
                        via = successor
            if not combined and code not in matches:
                continue
            notices = [max(r[field],r.get("seen","")) for r in records
                       for field in ("notice","provisional") if r.get(field)]
            exact,earlier,observed = align(combined,signals,listed[code],notices)
            if code in matches:
                retain(previous,code,kind,metric,overlap,exact,earlier,observed)
            if not combined and not any(d is not None for d in observed):
                continue
            if via or metric in earlier_aliases:
                sources = [via if d else None for d in observed]
                old = earlier_aliases.get(metric)
                if code in matches:
                    for j,k in overlap.items():
                        sources[j] = old[k] if old else None
                if any(sources):
                    aliases[metric] = sources
            cache.save(db,kind+code,exact)
            cache.save(db,"prior:"+kind+code,earlier)
            dates[metric] = observed
            if any(x is not None for x in earlier):
                totals[metric] += 1
                active[metric] += int(code in current)
                if code in current and earlier[-1] is not None:
                    recent[metric] += 1
                    absent[kind].discard(code)
        if dates:
            cache.save(db,"asof:"+code,dates)
        if aliases:
            cache.save(db,"ratio-via:"+code,aliases)
        elif code in links or earlier_aliases:
            db.execute("DELETE FROM items WHERE key=?",("ratio-via:"+code,))
    db.commit()
    report(n,n)
    if min(active.values())<.55*len(current) or min(recent.values())<.35*len(current):
        # Even a successful HTTP response can contain yesterday's chart.
        # Refresh only the densest window for the stale symbol and metric.
        best = {key[2:]:key for key in tasks(current,listed,signals[-1])}
        retry = [key for key in best.values() if key[3:] in absent[key[2]]]
        state = cache.read(inputs,"ratios") or {"end":signals[-1]}
        state["retry"] = sorted(retry)
        with inputs:
            cache.save(inputs,"ratios",state)
        raise ValueError("可核验的港股估值不足，下次同步将重试缺失项目")
    return dict(totals,active=active,recent=recent)
