"""Read-only indicator preview for a selected quote. No intraday values enter the backtest."""
from __future__ import annotations

import datetime as dt
from functools import lru_cache
from math import isfinite

from .indicators import derive,MODELS,FLOWS
from .market import DB,connect,get,download
from .quotes import CN,normalize,session,now


def has_weekday(start,end):
    d=start+dt.timedelta(days=1)
    while d<end:
        if session(dt.datetime.combine(d,dt.time(10),tzinfo=CN))!="休市日":
            return True
        d+=dt.timedelta(days=1)
    return False


@lru_cache(maxsize=16)
def history(code,day):
    """Use all historical rows strictly before the quote. Optionally bridge missing days in RAM."""
    rows=[]
    if DB.is_file():
        db=connect()
        try:
            rows=[b for b in get(db,code) if b[0]<day]
        except KeyError:
            pass
        finally:
            db.close()
    when=dt.date.fromisoformat(day)
    if not rows or has_weekday(dt.date.fromisoformat(rows[-1][0]),when):
        end=(when-dt.timedelta(days=1)).isoformat()
        _,updated=download(code,end)
        fresh=[b for b in updated if b[0]<day]
        if not fresh or (rows and fresh[-1][0]<rows[-1][0]):
            raise ValueError("缺少近期历史日线")
        rows=fresh
    if len(rows)<27:
        raise ValueError("上市交易日不足 28 天")
    return rows


def evaluate(book, *, at=None, preload=None):
    at=at or now()
    code=normalize(book["code"])[2:]
    if len(code)!=6 or not code.startswith(("0","3","6","920")):
        raise ValueError("基金与港股仅展示价格和技术图表")
    overlay=book.get("overlay")
    if overlay is not None:
        if (not isinstance(overlay,dict) or overlay.get("model") not in MODELS
                or overlay.get("flow") not in FLOWS):
            raise ValueError("日线叠加规则无效")
    stamp=dt.datetime.fromisoformat(book["quote_at"])
    if not stamp.tzinfo or (at-stamp).total_seconds() < -10:
        raise ValueError("行情时间异常")
    stamp=stamp.astimezone(CN)
    d=stamp.date().isoformat()
    values=[book[k] for k in ("open","last","high","low","prev","volume","amount")]
    if not all(type(v) in (int,float) and isfinite(v) and 0<v<1e16 for v in values):
        raise ValueError("本日量价未齐")
    o,c,h,l,ref,volume,amount=values
    if not (l<=min(o,c)<=max(o,c)<=h) or round(volume,2)!=volume:
        raise ValueError("快照量价不一致")
    a=amount/(volume*100)
    if not l*.98<=a<=h*1.02:
        raise ValueError("量额口径待核")
    if stamp.time()<dt.time(9,30):
        raise ValueError("尚未进入连续竞价")
    # Current-day partial bar is appended last and never written to the research store.
    prior=history(code,d) if preload is None else [r for r in preload if r[0]<d]
    if len(prior)<27:
        raise ValueError("历史预热不足")
    points=derive([*prior,[d,o,c,h,l,ref,volume,amount/10000,None]])
    b=points[d]
    signals={m:b.signal(m) for m in MODELS}
    latest={}
    for x in reversed(points.values()):
        for m in MODELS:
            if m not in latest and x.signal(m):
                latest[m]=[x.signal(m),x.date]
        if len(latest)==len(MODELS):
            break
    closed=stamp.time()>=dt.time(15)
    result=dict(code=code,date=d,time=book["quote_at"],closed=closed,signals=signals,latest=latest,
                activity=b.activity,flows={m:b.score(m) for m in FLOWS},prior=prior[-1][0],
                basis=b.basis,weighted=b.weighted)
    if overlay:
        # Send prior bars once for this chart. The last point comes from the current quote.
        model,flow=overlay["model"],overlay["flow"]
        result["trace"]=[[bar.date,bar.signal(model),round(bar.activity,6),round(bar.score(flow),6)]
                         for bar in list(points.values())[:-1]]
    return result
