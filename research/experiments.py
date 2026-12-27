"""Comparable portfolios, one-factor changes, frozen-date reruns and a same-pool comparator."""
from __future__ import annotations

from dataclasses import replace
from functools import lru_cache
from statistics import fmean,median

from .backtest import run, setups
from .indicators import market, panel_for, MODELS
from .rules import MERGER,DELIST,FILTERS,Settings,eligible,block_reason,costs
from .performance import path_stats
from . import factors
from .rules import FACTORS


@lru_cache(maxsize=8)
def equal_hold(scope,start,end):
    """Equal allocation at first close. Fractional, gross, no rebalance. Unavailable slots stay cash."""
    m=panel_for()
    days=[d for d in m.days if start<=d<=end]
    both=[k for k in m.stocks if scope=="all" or (scope=="510100")==k.startswith("6")]
    curve=[0.]*len(days)
    for k in both:
        rows=m.stocks[k]
        first=rows.get(days[0])
        if not first or not eligible(k,days[0],scope):
            for i in range(len(days)):
                curve[i]+=1
            continue
        qty=1/first.c
        value=1.0
        for i,d in enumerate(days):
            if i:
                converted=False
                if k==MERGER[0] and d==MERGER[1]:
                    rows=m.stocks[MERGER[2]]
                    qty*=MERGER[3]
                    converted=True
                if k==DELIST[0] and d>=DELIST[1]:
                    value=0.0
                elif d in rows:
                    b=rows[d]
                    if not converted:
                        qty*=b.adjust
                    value=qty*b.c
            curve[i]+=value
    values=[v/len(both) for v in curve]
    return values,path_stats(values,days)


def events(cfg):
    """Overlapping signal study. Independent one-slot notionals, no capacity selection, no S exit."""
    panel=panel_for(cfg.model)
    days=[d for d in panel.days if cfg.start<=d<=cfg.end]
    waiting={}
    horizons=(1,5,10,20)
    samples={h:[] for h in horizons}
    counts={h:0 for h in horizons}
    for i,d in enumerate(days[:-1]):
        _,signals=setups(panel,cfg,d,i,waiting)
        for k,_,_ in signals:
            bars=panel.stocks[k]
            entry=bars.get(days[i+1])
            if block_reason(k,days[i+1],entry,"buy"):
                continue
            for n in horizons:
                if i+1+n>=len(days):
                    continue
                exit_day=days[i+1+n]
                final=bars.get(exit_day)
                if block_reason(k,exit_day,final,"sell"):
                    counts[n]+=1
                    continue
                value=cfg.capital/cfg.slots
                buy_cost=sum(costs(value,days[i+1],"buy",cfg))
                sale=value*(final.o*final.factor)/(entry.o*entry.factor)
                sell_cost=sum(costs(sale,exit_day,"sell",cfg))
                samples[n].append((sale-sell_cost)/(value+buy_cost)-1)
    return [dict(days=n,n=len(arr),unpriced=counts[n],avg=fmean(arr) if arr else None,
                 median=median(arr) if arr else None,positive=fmean(x>0 for x in arr) if arr else None)
            for n,arr in samples.items()]


def technical_plan(cfg):
    for key,name in FILTERS.items():
        yield "filters",name,replace(cfg,filters=key)
    for key,name in MODELS.items():
        yield "models",name,replace(cfg,model=key)
    for name,options in [
        ("紫柱 ≥ 3",{"activity":3}),("大牛线 ≥ 6",{"activity":6}),
        ("仅当日",{"window":1}),("G 后 5 日内",{"window":5}),("G 区间首次",{"window":0}),
        ("涨跌代替资金",{"flow":"change","floor":0}),("收盘在上半区",{"flow":"clv","floor":0}),
        ("压力分大于 30",{"flow":"pressure","floor":30}),("仅 S 退出",{"hold":0}),
        ("最长 5 日",{"hold":5}),("最长 10 日",{"hold":10}),("最长 40 日",{"hold":40}),
        ("无滑点",{"slip":0}),("滑点 10 bp",{"slip":10}),("滑点 20 bp",{"slip":20}),
    ]:
        yield "stress",name,replace(cfg,**options)
def plan(cfg):
    if cfg.model in FACTORS:
        for key,label in FACTORS.items():
            yield "models",label,replace(cfg,model=key)
        for k in (5,10,20):
            yield "stress",f"持仓 {k} 只",replace(cfg,slots=k)
        for n in (0,10,20):
            yield "stress",f"滑点 {n} bp",replace(cfg,slip=n)
    else:
        yield from technical_plan(cfg)
    for name,start,end in (("前段",cfg.start,min(cfg.end,"2024-12-31")),
                           ("后段",max(cfg.start,"2025-01-01"),cfg.end)):
        if start<end and sum(start<=d<=end for d in panel_for(cfg.model).days)>1:
            yield "split",name,replace(cfg,start=start,end=end)


def analyze(cfg):
    result=run(cfg)
    eq,stats=equal_hold(cfg.scope,cfg.start,cfg.end)
    result["equal"]=eq
    result["summary"]["equal"]=stats
    result["layers"]={} if cfg.model in FACTORS else layers(cfg)
    return result


def layers(cfg):
    """Sequential counts, without applying cash and capacity limits."""
    panel=panel_for(cfg.model)
    counts={"g":0,"ga":0,"gf":0,"all":0}
    for key in counts:
        params=replace(cfg,filters=key)
        waiting={}
        for i,d in enumerate(panel.days):
            if cfg.start<=d<=cfg.end:
                counts[key]+=len(setups(panel,params,d,i,waiting)[1])
    return counts


def candidates(cfg,day):
    if cfg.model in FACTORS:
        return factors.candidates(cfg,day)
    p=panel_for(cfg.model)
    if day<cfg.start or day>cfg.end:
        raise ValueError("所选日期超出回测区间")
    days=[d for d in p.days if cfg.start<=d<=day]
    if not days:
        raise ValueError("区间内没有已完成的交易日")
    waiting={}
    for i,d in enumerate(days):
        _,hits=setups(p,cfg,d,i,waiting)
    matched={k:(b,g) for k,b,g in hits}
    for k,b in p.signals[cfg.model][d]:
        if eligible(k,d,cfg.scope):
            matched.setdefault(k,(b,d))
    passed={k for k,_,_ in hits}
    return {"date":d,"count":len(passed),
            "rows":[dict(code=k,close=b.c,change=b.change,activity=b.activity,flow=b.score(cfg.flow),
                        anchor=g,passed=k in passed,amount=b.amount)
                    for k,(b,g) in sorted(matched.items(),key=lambda row:(row[0] not in passed,-row[1][0].amount,row[0]))]}


@lru_cache(maxsize=80)
def compact(cfg):
    """Keep only the daily NAV and diagnostics for repeated comparisons."""
    result=run(cfg)
    return result["summary"], [round(r[1],9) for r in result["curve"]]


def model_paths(cfg):
    """Same calendar, filter choices and costs. Only the trend rule changes."""
    m=panel_for(cfg.model) if cfg.model in FACTORS else market()
    days=[d for d in m.days if cfg.start<=d<=cfg.end]
    if len(days)<2:
        raise ValueError("区间内至少需要两个交易日")
    first=m.bench[days[0]].c
    paths={}
    for model in (FACTORS if cfg.model in FACTORS else MODELS):
        stats,nav=compact(replace(cfg,model=model))
        paths[model]={"nav":nav,**{k:stats[k] for k in ("total","annual","drawdown","win","sharpe",
                         "trades","open","exposure","charges","holding","net","excess","counts")}}
    return dict(days=days,benchmark=[round(m.bench[d].c/first,9) for d in days],models=paths)


def compare(cfg):
    if cfg.model not in FACTORS:
        market()  # Every technical rule is requested below.
    rows=[]
    for family,name,params in plan(cfg):
        stats,_=compact(params)
        rows.append(dict(group=family,label=name,settings=params.dump(),selected=params==cfg,
                         **{key:stats[key] for key in ("start","end","total","annual","drawdown","win",
                                                      "trades","sharpe","exposure","excess","charges")}))
    return dict(variants=rows,events=[] if cfg.model in FACTORS else events(cfg))
