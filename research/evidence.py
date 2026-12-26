"""Measured and reported observations. This module is NEVER imported by the trading engine."""
from __future__ import annotations

import csv
from functools import lru_cache
from statistics import fmean
from .indicators import series, MODELS, FLOWS
from .market import DATA, membership
from .distributions import local_events,align_dates

PICTURE="https://u.thsi.cn/imgsrc/sns/674232b82d7fb3b03227068204c2707a_744_1121.png"
PICKS="https://www.sina.cn/news/detail/5324963662793743.html"
PICK_TABLE="https://wx1.sinaimg.cn/large/67a52ad2gy1ifhgpuk8frj20z10mjaqh.jpg"
RELAY="https://m.tgb.cn/a/2pJd2qW1TVC"
FLOW_URL="https://www.darkflow.work/stock/"


def records(file):
    with (DATA/"evidence"/(file+".csv")).open(encoding="utf-8-sig",newline="") as f:
        return list(csv.DictReader(f))


def confusion(observed):
    tp,fp,tn,fn=0,0,0,0
    for truth,pred in observed:
        if truth and pred:
            tp+=1
        elif pred:
            fp+=1
        elif truth:
            fn+=1
        else:
            tn+=1
    n=tp+fp+tn+fn
    tpr=tp/(tp+fn) if tp+fn else None
    tnr=tn/(tn+fp) if tn+fp else None
    balanced=None if tpr is None or tnr is None else (tpr+tnr)/2
    return dict(n=n,hits=tp+tn,positive=tp+fn,tp=tp,fp=fp,tn=tn,fn=fn,balanced=balanced)


def official():
    labels=records("chart")
    points=series("000829")
    cases=[]
    for r in labels:
        b=points[r["date"]]
        cases.append(dict(date=b.date,gs=r["gs"],purple=None if r["purple"]=="?" else int(r["purple"]),
                     flow={"+":1,"-":-1,"?":None}[r["flow"]],height=float(r["height"]) if r["height"] else None,
                     estimate=b.activity,pressure=b.pressure,close=b.c,
                     signals={m:b.signal(m) for m in MODELS}))
    pairs=[(r,points[r["date"]]) for r in cases]
    gs={m:dict(hits=sum(b.signal(m)==r["gs"] for r,b in pairs if r["gs"]),
               extra=sum(b.signal(m)!=r["gs"] for r,b in pairs if b.signal(m))) for m in MODELS}
    days=[r["date"] for r in cases]
    chart={"start":days[0],"end":days[-1],"points":cases,"gs":gs,"url":PICTURE}
    chart["purple"]=confusion((r["purple"]==1,b.activity>=3) for r,b in pairs if r["purple"] is not None)
    chart["volume"]=confusion((r["purple"]==1,b.relative>=1.5) for r,b in pairs if r["purple"] is not None)
    errors=[abs(r["height"]-b.activity) for r,b in pairs if r["height"] is not None]
    chart["heights"]=dict(n=len(errors),mae=fmean(errors),worst=max(errors))
    chart["flow"]={m:confusion((r["flow"]>0,b.score(m)>0) for r,b in pairs if r["flow"]) for m in FLOWS}
    return chart


def external_gs():
    rows=[]
    for r in records("reports")+records("picks"):
        k,d=r["code"],r["date"]
        bars=series(k)
        b=bars[d]
        dates=list(bars)
        prev=bars[dates[dates.index(d)-1]]
        q=r.get("quality","prior")
        group=q if q!="prior" else "check" if r.get("recommended","")>"2026-07-16" else "develop"
        rows.append(dict(code=k,date=d,name=r["name"],group=group,gs=r["gs"],
                         published=r["published"],recommended=r.get("recommended"),
                         source=r["source"],other=r.get("other_date"),prev=prev.date,
                         signals={m:b.signal(m) for m in MODELS},prior={m:prev.signal(m) for m in MODELS},
                         activity=b.activity,pressure=b.pressure,change=b.change))
    summary={}
    for group in ("develop","check","same_day","ambiguous","all"):
        subset=[r for r in rows if (r["group"]!="ambiguous" if group=="all" else r["group"]==group)]
        summary[group]=dict(n=len(subset),hits={m:sum(r["signals"][m]==r["gs"] for r in subset) for m in MODELS})
    return dict(rows=rows,groups=summary,table=PICK_TABLE)


def external_flow():
    result={}
    for name,file in (("discovery","flow_signs"),("validation","flow_validation")):
        pairs=[]
        seen=set()
        for r in records(file):
            k,d=r["code"],r["date"]
            if (k,d) in seen:
                raise ValueError(f"重复 {k}/{d}")
            seen.add((k,d))
            b=series(k)[d]
            pairs.append(dict(code=k,date=d,net=int(r["net"]),dark=int(r["dark"]),
                              visible=int(r["visible"]),pressure=b.pressure,
                              change=round(b.change,6),clv=b.clv))
        scores={m:confusion((r["net"]==1,r[m]>0) for r in pairs) for m in FLOWS}
        scores["symbols"]=len({r["code"] for r in pairs})
        scores["rows"]=sorted(pairs,key=lambda r:(r["date"],r["code"]),reverse=True)
        result[name]=scores
    result["coverage"]=records("coverage")
    return result


@lru_cache(maxsize=1)
def evidence():
    return dict(chart=official(),external=external_gs(),flow=external_flow())


def screen(code):
    symbols=membership()
    if code not in symbols or code=="hs300":
        raise ValueError("案例不在本地数据范围")
    rows=series(code)
    # A compact per-stock response. Each code is loaded only on demand.
    keys=["d","o","c","h","l","ref","volume","amount","turn","factor","ma5","ma10",
          "basis","weighted","activity","pressure","clv","change","relative",*MODELS]
    bars=[[b.date,b.o,b.c,b.h,b.l,b.ref,b.hands,b.amount,b.turnover,round(b.factor,10),
           round(b.ma5,6),round(b.ma10,6),round(b.basis,6),round(b.weighted,6),round(b.activity,6),
           round(b.pressure,4),round(b.clv,4),round(b.change,5),round(b.relative,4),
           *[b.signal(m) for m in MODELS]] for b in rows.values()]
    events,complete=local_events(code)
    labels=align_dates(((b.date,b.c,b.ref) for b in rows.values()),events)
    return dict(code=code,name=symbols[code],keys=keys,bars=bars,events=labels,complete=complete)
