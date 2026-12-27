"""Portfolio accounting summaries. Ratios in decimals. Costs are already in NAV."""
from __future__ import annotations

import datetime as dt
import math
from statistics import fmean, median, stdev


def path_stats(values, dates):
    total = values[-1]/values[0]-1
    # A complete loss ends the investment path. Flat zero marks afterwards
    # are not daily zero returns and cannot improve a risk-adjusted statistic.
    returns = [b/a-1 for a,b in zip(values,values[1:])] if min(values)>0 else []
    days = (dt.date.fromisoformat(dates[-1])-dt.date.fromisoformat(dates[0])).days
    annual = (1+total)**(365.2425/days)-1 if days>=30 else None
    risk = stdev(returns) if len(returns)>1 else None
    peak = values[0]
    last_peak = dates[0]
    worst,peak_date,low_date=0.0,dates[0],dates[0]
    for d,val in zip(dates,values):
        if val>=peak:
            last_peak,peak=d,val
        if val/peak-1<worst:
            worst,peak_date,low_date=val/peak-1,last_peak,d
    return dict(total=total,annual=annual,drawdown=worst,peak=peak_date,trough=low_date,
                volatility=risk*math.sqrt(252) if risk is not None else None,
                sharpe=fmean(returns)/risk*math.sqrt(252) if risk and days>=30 else None)


def describe(curve,closed,opened,counts,cost,turnover):
    dates = [r[0] for r in curve]
    nav = [r[1] for r in curve]
    benchmark = [r[2] for r in curve]
    stats = path_stats(nav,dates)
    ref = path_stats(benchmark,dates)
    wins = [t for t in closed if t["pnl"]>0]
    gain = sum(t["pnl"] for t in wins)
    loss = -sum(t["pnl"] for t in closed if t["pnl"]<0)
    stats.update(start=dates[0],end=dates[-1],sessions=len(dates),
                 trades=len(closed),open=len(opened),net=curve[-1][6],cash=curve[-1][7],
                 realized=round(sum(t["pnl"] for t in closed),2),floating=round(sum(t["pnl"] for t in opened),2),
                 avgReturn=fmean(t["ret"] for t in closed) if closed else None,
                 medianReturn=median(t["ret"] for t in closed) if closed else None,
                 win=len(wins)/len(closed) if closed else None,
                 profitFactor=gain/loss if loss else None,
                 holding=fmean(t["days"] for t in closed) if closed else None,
                 exposure=fmean(x[4] for x in curve),charges=round(sum(cost),2),
                 fees=dict(zip(("broker","transfer","tax","slip"),[round(x,2) for x in cost])),
                 traded=turnover,excess=stats["total"]-ref["total"],benchmark=ref,counts=dict(counts))
    monthly,yearly=[],[]
    for width,group in ((7,monthly),(4,yearly)):
        n=b=1.0
        for j,d in enumerate(dates):
            if j==len(dates)-1 or dates[j+1][:width]!=d[:width]:
                group.append([d[:width],nav[j]/n-1 if n else None,benchmark[j]/b-1])
                n,b=nav[j],benchmark[j]
    return stats,monthly,yearly
