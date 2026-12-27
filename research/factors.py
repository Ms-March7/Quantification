"""Long-only ranking rules. Calendar boundaries, no use of future prices or survivorship filters."""
from __future__ import annotations

from functools import lru_cache
from math import fsum,sqrt

from .indicators import panel_for
from .rules import FACTORS,eligible
from .price_volume import RULES as VOLUME_RULES, measure


def review_days(days,model):
    """Review only completed exchange months. A user-selected end date is never a forced rebalance."""
    if model not in FACTORS:
        raise ValueError("未知选股因子")
    quarterly=model=="lowvol"
    return [d for d,nxt in zip(days,days[1:]) if d[:7]!=nxt[:7] and
            (not quarterly or d[5:7] in ("03","06","09","12"))]


def score(bars,model,window):
    """Use only observations through the signal close. Preserve the natural measurement units."""
    if not window or any(d not in bars for d in window):
        return None
    if model in VOLUME_RULES:
        return measure(model,[bars[d] for d in window])
    if model in ("momentum","reversal"):
        first,last=(bars[d] for d in window)
        return last.c*last.factor/(first.c*first.factor)-1
    if model=="high52":
        last=bars[window[-1]]
        return last.c*last.factor/max(bars[d].c*bars[d].factor for d in window)
    if model!="lowvol":
        raise ValueError("未知选股因子")
    returns=[bars[d].c/bars[d].ref-1 for d in window]
    avg=fsum(returns)/len(returns)
    return sqrt(252*fsum((v-avg)**2 for v in returns)/(len(returns)-1))


def prior_month(month,n):
    year,m=map(int,month.split("-"))
    y,r=divmod(year*12+m-1-n,12)
    return f"{y:04d}-{r+1:02d}"


def window_for(model, dates, i, month_end):
    d=dates[i]
    if model=="momentum":
        # At month m close form the portfolio for m+1. Skip m itself.
        return [month_end.get(prior_month(d[:7],k)) for k in (12,1)]
    if model=="reversal":
        return [month_end.get(prior_month(d[:7],1)),d]
    n=VOLUME_RULES[model]["window"] if model in VOLUME_RULES else 252
    return dates[i+1-n:i+1] if i+1>=n else []


def rank_at(panel,model,scope,d,window):
    ranked=[]
    for k,bars in panel.stocks.items():
        if not eligible(k,d,scope) or d not in bars:
            continue
        value=score(bars,model,window)
        if value is not None:
            ranked.append((k,value))
    low=model in ("lowvol","reversal") or VOLUME_RULES.get(model,{}).get("low")
    order=1 if low else -1
    ranked.sort(key=lambda pair:(order*round(pair[1],12),pair[0]))
    return ranked


def build(panel,model,scope):
    dates=list(panel.bench)
    pos={d:i for i,d in enumerate(dates)}
    month_end={d[:7]:d for d in dates}
    return {d:rank_at(panel,model,scope,d,window_for(model,dates,pos[d],month_end))
            for d in review_days(panel.days,model)}


@lru_cache(maxsize=12)
def rankings(model,scope):
    """Immutable by convention. The cost model and allowed slots do not change rankings."""
    return build(panel_for(model),model,scope)


def candidates(cfg,day):
    if not isinstance(day,str) or not cfg.start<=day<=cfg.end:
        raise ValueError("所选日期超出回测区间")
    p=panel_for(cfg.model)
    table=rankings(cfg.model,cfg.scope)
    dates=[d for d in table if cfg.start<=d<=day]
    if not dates:
        return dict(date=None,count=0,rows=[])
    d=dates[-1]
    rows=[]
    for rank,(k,value) in enumerate(table[d],1):
        b=p.stocks[k][d]
        rows.append(dict(code=k,rank=rank,score=value,close=b.c,change=b.change,
                         passed=rank<=cfg.slots,amount=b.amount))
    return dict(date=d,rows=rows,count=min(len(rows),cfg.slots))
