"""Manually curated reading lists, separate from the fixed portfolio universe."""
from __future__ import annotations
import csv
from functools import lru_cache
from .market import DATA,ASOF
from .indicators import series,MODELS,FLOWS

CSINDEX="https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/indices/detail/files/zh_CN/"
INDICES={"上证综指":"000001","上证50":"000016"}


def watchlists():
    groups={}
    with (DATA/"watch.csv").open(encoding="utf-8-sig",newline="") as f:
        for r in csv.DictReader(f):
            g=r.pop("group")
            if g in INDICES:
                r["source"]=CSINDEX+INDICES[g]+"factsheet.pdf#page=2"
            groups.setdefault(g,[]).append(r)
    source=DATA/"evidence"/"issuers.csv"
    if source.exists():
        with source.open(encoding="utf-8-sig",newline="") as f:
            lookup={r["code"]:r for r in csv.DictReader(f)}
        for g,rows in groups.items():
            if g in INDICES:
                continue
            for r in rows:
                if r["code"] in lookup:
                    item=lookup[r["code"]]
                    r.update(published=item["published"],page=item["page"],filing=item["filing"],
                             source=item["source"]+"#page="+item["page"])
    return groups


def hk_stocks():
    """Small optional HK live list, deliberately separate from the dated mainland universe."""
    with (DATA/"hk-watch.csv").open(encoding="utf-8-sig",newline="") as f:
        return list(csv.DictReader(f))


@lru_cache(maxsize=2)
def overview(end=ASOF):
    """Dated research snapshot, never an input to portfolio selection."""
    groups=watchlists()
    symbols=list(dict.fromkeys(r["code"] for group in groups.values() for r in group))
    days=[d for d in series("hs300") if d<=end][-21:]
    if len(days)<21 or days[-1]!=end:
        raise ValueError("观察池的公共交易日历不完整")
    rows={}
    for k in symbols:
        bars=series(k)
        b=bars.get(end)
        if b is None:
            continue
        trend={}
        for item in reversed(bars.values()):
            if item.date>end:
                continue
            for m in MODELS:
                if m not in trend and item.signal(m):
                    trend[m]=[item.signal(m),item.date]
            if len(trend)==len(MODELS):
                break
        # Use the same trading dates across securities. Do not invent suspended-day prices.
        path=[round(bars[d].c*bars[d].factor/b.factor,6) if d in bars else None for d in days]
        def move(n):
            x=bars.get(days[-1-n])
            if x is not None:
                return round(100*(b.c*b.factor/(x.c*x.factor)-1),6)
        rows[k]=dict(close=b.c,change=round(b.change,6),five=move(5),twenty=move(20),
                     path=path,amount=round(b.amount*10000,2),volume=b.hands,turnover=b.turnover,
                     relative=round(b.relative,4) if len(bars)>5 else None,
                     activity=b.activity,flows={m:b.score(m) for m in FLOWS},trend=trend)
    return dict(date=end,days=days,rows=rows,missing=[k for k in symbols if k not in rows])
