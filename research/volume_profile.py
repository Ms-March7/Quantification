"""Time-series context for one stock or ETF. Separate from cross-sectional ranks."""
from __future__ import annotations

import re
from bisect import bisect_left, bisect_right, insort
from functools import lru_cache
from statistics import fmean, median

from . import matcher
from .indicators import derive
from .price_volume import RULES, measure
from .rules import block_reason

LOOKBACK = 252
MINIMUM = 60
TERMS = (1, 5, 20)
LEVELS = ("low", "middle", "high")


def history_ranks(values):
    """Today's percentile against *prior* valid observations in the last 252 sessions."""
    sorted_values = []
    for i, value in enumerate(values):
        if i > LOOKBACK and (expired := values[i-LOOKBACK-1]) is not None:
            sorted_values.pop(bisect_left(sorted_values,expired))
        n = len(sorted_values)
        rank = None
        if value is not None:
            if n >= MINIMUM:
                rank = (bisect_left(sorted_values,value)+bisect_right(sorted_values,value))/(2*n)
            insort(sorted_values,value)
        yield rank,n


def level(rank):
    if rank is None:
        return None
    return "low" if rank <= .2 else "high" if rank >= .8 else "middle"


def events(code, market, bars, ranks, segment, term):
    """Within each level take the first non-overlapping window, even if later unpriced."""
    buckets = {k:[] for k in LEVELS}
    blocked = dict.fromkeys(LEVELS,0)
    free = dict.fromkeys(LEVELS,0)
    latest = {}
    for i in range(len(bars)-1-term):
        tier = level(ranks[i][0])
        if not tier or i < free[tier]:
            continue
        free[tier] = i+term
        entry = bars[i+1]
        end = bars[i+1+term]
        if segment[i] != segment[i+1+term] or (market == "cn" and (
                block_reason(code,entry.date,entry,"buy") or block_reason(code,end.date,end,"sell"))):
            blocked[tier] += 1
            continue
        ret = end.o*end.factor/(entry.o*entry.factor)-1
        buckets[tier].append(ret)
        latest[tier] = dict(signal=bars[i].date,entry=entry.date,exit=end.date,ret=ret)
    return {k:dict(n=len(v),mean=fmean(v) if v else None,median=median(v) if v else None,
                   positive=fmean(x>0 for x in v) if v else None,blocked=blocked[k],last=latest.get(k))
            for k,v in buckets.items()}


def calculate(code, raw, through, source="", warning="", sessions=()):
    market = matcher.market_of(code)
    clean, warning = matcher.closed_rows(raw,through,market,sessions,warning)
    bars = list(derive(clean,technical=False).values())
    # A missing exchange session is not a quiet trading day. Never bridge a known gap.
    extra = {r[0] for r in raw if r[6]==0}
    missing = sorted((set(sessions)|extra).difference(b.date for b in bars))
    segment = [bisect_right(missing,b.date) for b in bars]
    rows = {}
    for model, rule in RULES.items():
        # HFQ HK prices cannot be compared to a raw HKD amount/quantity average.
        if model=="quietvol" or market=="hk" and model in ("vwapedge","impact"):
            continue
        n = rule["window"]
        values = [measure(model,bars[i-n+1:i+1])
                  if i>=n-1 and segment[i-n+1]==segment[i] else None for i in range(len(bars))]
        ranks = list(history_ranks(values))
        rank, count = ranks[-1]
        rows[model] = dict(value=values[-1],rank=rank,count=count,level=level(rank),
                           series=[(b.date,v,p) for b,v,(p,_) in zip(bars[-126:],values[-126:],ranks[-126:])],
                           events={h:events(code,market,bars,ranks,segment,h) for h in TERMS})
    return dict(code=code,market=market,source=source,warning=warning,asOf=bars[-1].date,
                start=bars[0].date,count=len(bars),minimum=MINIMUM,lookback=LOOKBACK,rows=rows)


@lru_cache(maxsize=4)
def _profile(symbol, latest, revision, slot):
    raw, source, warning, sessions = matcher._history(symbol,latest,revision,slot)
    return calculate(symbol[2:],raw,latest,source,warning,sessions)


def profile(code):
    if not isinstance(code,str) or not re.fullmatch(r"(?:[01356][0-9]{5}|920[0-9]{3}|[0-9]{5})",code):
        raise ValueError("请选择沪深北股票、ETF 或港股")
    symbol = matcher.quotes.normalize(code)
    now = matcher.quotes.now()
    latest = matcher.cutoff(now,matcher.market_of(code))
    revision = matcher.DB.stat().st_mtime_ns if matcher.DB.is_file() else 0
    return _profile(symbol,latest,revision,int(now.timestamp())//300)
