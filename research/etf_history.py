"""Period totals built strictly from the published, paired ETF snapshots."""
from __future__ import annotations

from collections import defaultdict
from decimal import Decimal
import datetime as dt
from statistics import median

from . import benchmarks, etf_archive as arc, breadth_store

NAMES = {"all":"全 A ETF","other":"其他宽基",**arc.KINDS}
LOOKBACK = 20
SUMMARY_VERSION = 2
OVERVIEWS = ("all","wide")


def scope_map(funds):
    """Use the same broad-index matches as the five-minute watch panel."""
    ids = {name:k for k,name in arc.KINDS.items()}
    kinds = {int(k):ids[v[1]] for k,v in funds.items()}
    labels = NAMES.copy()
    groups = {}
    for symbol,item in benchmarks.catalog().items():
        broad = item["group"] in ("主要指数","宽基")
        for f in item["funds"]:
            k = int(f["code"])
            if kinds.get(k)=="wide" or (broad and kinds.get(k)=="industry"):
                kinds[k] = "wide"
                groups[k] = symbol
                labels[symbol] = item["name"]
    for code,(_,_,manager,symbol) in funds.items():
        if manager or not symbol or symbol not in benchmarks.catalog():
            continue
        groups[int(code)] = symbol
        labels[symbol] = benchmarks.catalog()[symbol]["name"]
    return kinds,groups,labels


def range_for(days, start, end):
    if not days:
        raise ValueError("请先建立 ETF 历史")
    start = start or days[max(0,len(days)-60)]
    end = end or days[-1]
    try:
        a,b = dt.date.fromisoformat(start),dt.date.fromisoformat(end)
        if a>b or start!=a.isoformat() or end!=b.isoformat():
            raise ValueError
    except (ValueError,TypeError):
        raise ValueError("请检查起止日期") from None
    if start<days[0] or end>days[-1]:
        raise ValueError("日期超出本地 ETF 历史范围")
    picked = [i for i,x in enumerate(days) if start<=x<=end]
    if not picked:
        raise ValueError("区间内没有交易日")
    return picked[0],picked[-1]


def ratio(value, prior):
    if value and len(prior)==LOOKBACK and all(prior):
        return round(value/median(prior),4)
    return None


def blank():
    return dict(net=None,inflow=0,outflow=0,amount=None,observed=0,count=0,
                raised=0,reduced=0,adjusted=0,uncertain=0,marketValue=None,valued=0)


def add(target,amount,net,flags):
    target["count"] += 1
    if amount:
        target["amount"] = (target["amount"] or 0)+amount
    if flags & arc.UNVERIFIED:
        target["uncertain"] += 1
    if flags & arc.OBSERVED:
        target["observed"] += 1
        target["net"] = (target["net"] or 0)+net
        if flags & arc.ADJUSTED:
            target["adjusted"] += 1
        if net>0:
            target["raised"] += 1
            target["inflow"] += net
        elif net<0:
            target["reduced"] += 1
            target["outflow"] -= net


def valuation(shares,close,flags,events,code,day):
    """Closing market value, using the same unit basis as the flow estimate."""
    if not shares or not close or flags & arc.UNVERIFIED:
        return None
    if flags & arc.ADJUSTED:
        multiple = events.get(str(code),{}).get(day)
        if not multiple:
            return None
        return round(Decimal(shares)*close/Decimal(str(multiple))/1000)
    return (shares*close+500)//1000


def merge(target,row):
    # Sum flows and counts, never add market values across dates.
    for key in ("count","observed","raised","reduced","adjusted","uncertain","inflow","outflow"):
        target[key] += row[key]
    for key in ("net","amount"):
        if row[key] is not None:
            target[key] = (target[key] or 0)+row[key]


def overviews(info,funds,events,blobs,check):
    """Two common long-range queries, compressed and published with their inputs."""
    for scope in OVERVIEWS:
        check()
        result = aggregate(scope,info,funds,events,0,len(info["days"])-1,blobs,check=check)
        yield "view:"+scope,arc.compress(result)
    info["summaryVersion"] = SUMMARY_VERSION


def query(scope="all", start="", end="", basis="average"):
    if basis not in ("average","close"):
        raise ValueError("请选择成交均价或收盘价")
    if not arc.location().is_file():
        raise ValueError("请先建立 ETF 历史")
    with arc.connect() as db:
        db.execute("BEGIN")
        info = arc.get(db,"status")
        if not info or info.get("version")!=arc.VERSION:
            raise ValueError("请更新 ETF 历史")
        lo,hi = range_for(info["days"],start,end)
        if (basis=="average" and scope in OVERVIEWS and lo==0 and hi==len(info["days"])-1
                and info.get("summaryVersion")==SUMMARY_VERSION):
            try:
                result = arc.get(db,"view:"+scope)
                if (result and result["scope"]==scope and result["start"]==info["first"]
                        and result["end"]==info["end"] and len(result["series"])==len(info["days"])):
                    result["updated"] = info["updated"]
                    return result
            except arc.ERRORS:
                pass  # The primary observations can still be used.
        funds = arc.get(db,"names")
        events = arc.get(db,"events") or {}
        # Finish the read transaction before expensive aggregation. Updating the
        # next revision may proceed while this request uses the previous one.
        blobs = dict(db.execute("SELECT k,v FROM etf WHERE k BETWEEN ? AND ? ORDER BY k",
            ("day:"+info["days"][max(0,lo-LOOKBACK)],"day:"+info["days"][hi])))
    return aggregate(scope,info,funds,events,lo,hi,blobs,basis=basis)


def aggregate(scope,info,funds,events,lo,hi,blobs,*,basis="average",check=None):
    average = basis=="average"
    kinds,groups,labels = scope_map(funds)
    single = scope in funds
    if not single and scope not in labels:
        raise ValueError("请选择全 A、一个分类、宽基指数或境内股票 ETF")
    members = {k for k,v in kinds.items() if (scope=="all" or scope==v or
               scope==groups.get(k) or scope=="other" and v=="wide" and k not in groups or
               single and int(scope)==k)}
    bucket = {k:(kinds[k] if scope=="all" else groups.get(k,"other")) for k in members}
    sections = scope in ("all","wide")
    totals = blank()
    by_code,by_tag = defaultdict(blank),defaultdict(blank)
    prior = []
    series = []
    trailing = defaultdict(list)
    outside = 0
    days = info["days"]
    for i in range(max(0,lo-LOOKBACK),hi+1):
        if check and i%32==0:
            check()
        day = days[i]
        data = blobs.get("day:"+day)
        point = dict(day=day,missing=data is None,**blank())
        value_sum = 0
        n_values = 0
        if data is not None:
            if i>=lo:
                outside = max(outside,info["quality"][day].get("outside",0))
            for k,shares,close,amount,volume,before,flags in arc.DAILY.iter_unpack(breadth_store.inflate(data)):
                if k not in members:
                    continue
                if hi-LOOKBACK<=i<hi and amount:
                    trailing[k].append(amount)
                if i<lo:
                    if amount:
                        point["amount"] = (point["amount"] or 0)+amount
                    continue
                net = None
                if flags & arc.OBSERVED:
                    multiple = events[str(k)][day] if flags & arc.ADJUSTED else 1
                    net = arc.estimate(before,shares,amount if average else close,multiple,
                                       divisor=volume if average else 1000)
                add(point,amount,net,flags)
                r = by_code[k]
                add(r,amount,net,flags)
                value = valuation(shares,close,flags,events,k,day)
                if value is not None:
                    n_values += 1
                    value_sum += value
                if i==hi:
                    r["latest"] = amount or None
                    r["marketValue"] = value
                    r["valued"] = int(value is not None)
                if single:
                    point.update(units=shares or None,close=close/1000 if close else None,
                                 volume=volume or None,average=round(amount/volume,7) if volume else None,
                                 multiple=events.get(scope,{}).get(day))
        if i>=lo:
            point["ratio"] = ratio(point["amount"],prior[-LOOKBACK:])
            point["marketValue"] = value_sum if n_values else None
            point["valued"] = n_values
            merge(totals,point)
            series.append(point)
        prior.append(point["amount"])

    funds_out = []
    for key,row in by_code.items():
        code = str(key)
        if sections:
            section = by_tag[bucket[key]]
            merge(section,row)
            section["funds"] = section.get("funds",0)+1
            if row["valued"]:
                section["marketValue"] = (section["marketValue"] or 0)+row["marketValue"]
                section["valued"] += 1
        funds_out.append(dict(code=code,name=funds[code][0],kind=kinds[key],former=code in info.get("former",{}),
                              ratio=ratio(row.get("latest"),trailing[key]),**row))
    breakdown = [dict(scope=k,name=labels.get(k,"其他宽基"),**v)
                 for k,v in by_tag.items()]
    totals.update(funds=len(funds_out),days=len(series),
                  marketValue=series[-1]["marketValue"],valued=series[-1]["valued"],
                  positiveDays=sum((p["net"] or 0)>0 for p in series),
                  validDays=sum(p["net"] is not None for p in series),
                  amountDays=sum(bool(p["amount"]) for p in series))
    return dict(scope=scope,basis=basis,name=funds[scope][0] if single else labels[scope],single=single,
                start=days[lo],end=days[hi],directory=info["directory"],updated=info["updated"],
                former=scope in info.get("former",{}),
                totals=totals,series=series,funds=funds_out,groups=breakdown,outside=outside)
