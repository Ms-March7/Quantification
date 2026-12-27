"""Independent A-share ex-rights references, including distributions during trading halts."""
from __future__ import annotations

import datetime as dt
import json
import math
import re

from . import breadth_history as history, breadth_store as cache, sina_mainland


def jumps(payload,ticker,through):
    """Keep only same-series adjacent changes. Never store today's adjusted price as a fill."""
    if not re.fullmatch(r"(?:sh|sz|bj)\d{6}",ticker):
        raise ValueError("除权数据代码无效")
    pattern = rb"\s*var\s+"+ticker.encode()+rb"qfq\s*=\s*(\{.+\})\s*;?\s*"
    match = re.fullmatch(pattern,payload.partition(b"/*")[0],re.S)
    if not match:
        raise ValueError("除权文件与证券不符")
    obj = json.loads(match[1])
    if (not isinstance(obj,dict) or not isinstance(obj.get("data"),list) or
            not 1<=len(obj["data"])<=2000 or obj.get("total")!=len(obj["data"])):
        raise ValueError("除权文件记录数不符")
    levels = {}
    for item in obj["data"]:
        d = dt.date.fromisoformat(item["d"]).isoformat()
        x = float(item["f"])
        if not math.isfinite(x) or x<=0 or d in levels:
            raise ValueError("除权记录重复或异常")
        levels[d] = x
    if min(levels)!="1900-01-01":
        raise ValueError("缺少初始复权记录")
    previous = levels["1900-01-01"]
    changes = []
    for d,x in sorted(levels.items()):
        if d>through:
            break
        factor = x/previous
        if not math.isfinite(factor) or factor<=0:
            raise ValueError("除权比例无效")
        if not math.isclose(factor,1.,rel_tol=1e-9):
            changes.append([d,round(factor,12)])
        previous = x
    return changes


def download(feed,code,through):
    ticker = sina_mainland.symbol(code)
    url = "https://finance.sina.com.cn/realstock/company/"+ticker+"/qfq.js"
    return dict(through=through,changes=jumps(feed.get(url),ticker,through))


def collect(sheets,feed,through,members,roster,report,stop):
    """Recheck initial, irregular and known corporate-action tapes. Settled delistings are immutable."""
    listed = roster.get("listed",{})
    removed = roster.get("removed",{})
    keys = {}
    for code in sorted(members,key=lambda k:(listed.get(k,""),k)):
        end = min(through,removed.get(code,through))
        key = "ex:"+code
        item = cache.read(sheets,key)
        if not item or item.get("through","")<end or item.get("recheck"):
            keys[key] = end
    def notify(done,errors):
        report(len(members)-len(keys)+done,len(members),errors)
    return history.batch(sheets,keys,lambda k:download(feed,k[3:],keys[k]),notify,stop)


# A few early distribution records use a date before the actual adjustment.
# Match only the same issue and the observed independent change (see docs).
EX_SESSIONS = {
    ("000011","1993-07-16"):"1993-07-19",
    ("600699","1994-04-14"):"1994-04-18",
    **{(k,"1996-12-27"):"1996-12-30" for k in ("000409","000419","000430")},
}


def unmatched(code,events,known,listed,until):
    for d,units,cash in events:
        if not max(listed,"1993-04-07")<d<=until:
            continue
        if (code,d)==("600295","2001-07-11"):
            # cninfo 507659, part II: the distribution excludes publicly traded A shares.
            continue
        if d not in known and EX_SESSIONS.get((code,d)) not in known:
            yield d,units,cash


def reference(previous,ref,multiplier):
    """Repair a stale reference only. A distinct published ex-price takes precedence."""
    if not previous or not .001<=multiplier<=1000:
        return ref
    target = math.floor(previous*multiplier*100+.5000001)/100
    if target<=0:
        return ref
    if not ref:
        return target
    if abs(target-ref)<.005:
        return ref
    # Prior to the closing auction the last print and the closing price
    # occasionally differ. A near-match is only decisive for a large action.
    stale = abs(ref-previous)<=.005 or (
        abs(multiplier-1)>=.10 and abs(ref/previous-1)<=.015)
    if stale:
        return target
    return ref


def reconcile(rows,changes,stats,boundary=None):
    """Apply actions over (last trade, today], also on resumption and the first increment."""
    if not rows or not changes:
        return
    cursor = 0
    previous = boundary
    for bar in rows:
        day = bar[0]
        jump = 1.
        while cursor<len(changes) and changes[cursor][0]<=day:
            stamp,multiplier = changes[cursor]
            if previous and stamp>previous[0]:
                jump *= multiplier
            cursor += 1
        # Early Shanghai face-value conversions require separate unit checks.
        if previous and day>"1993-04-07" and jump!=1.:
            ref = reference(previous[2],bar[5],jump)
            if ref!=bar[5]:
                bar[5] = ref
                stats["exReferences"] += 1
            else:
                stats["exChecked"] += 1
        previous = bar
        if cursor==len(changes):
            return
