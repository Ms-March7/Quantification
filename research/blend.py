"""Explicit, long-only multi-factor experiments on dated mainland samples."""
from __future__ import annotations

from collections import Counter
from dataclasses import replace
from datetime import date
from functools import lru_cache
from math import ceil, fsum, isfinite

from . import backtest, factor_lab, factors, fundamentals, indicators, market, price_volume, themes
from .rules import MERGER, SCOPES, Settings, warned


def metric(name,group,unit,formula,low=False):
    return dict(name=name,group=group,unit=unit,formula=formula,low=low)


VALUE = {
    "pb":metric("低 PB","估值","multiple","总市值 ÷ 最近披露的普通股净资产。",True),
    "pe":metric("低 PE","估值","multiple","总市值 ÷ 近 12 个月归母净利润。",True),
    "corepe":metric("低扣非 PE","估值","multiple","总市值 ÷ 近 12 个月扣非归母净利润。",True),
    "ps":metric("低 PS","估值","multiple","总市值 ÷ 近 12 个月营业收入。",True),
    "pcf":metric("低 PCF","估值","multiple","总市值 ÷ 近 12 个月经营现金流量净额。",True),
}
HEALTH = {
    "debt":metric("低负债率","财务","percent","总负债 ÷ 总资产。金融企业的负债结构与实业不同。",True),
    "cashasset":metric("货币资金占比","财务","percent","货币资金 ÷ 总资产。仅普通企业，资金可能受限。"),
    "current":metric("流动比率","财务","multiple","流动资产 ÷ 流动负债。仅普通企业。"),
    "roe":metric("加权 ROE","财务","percent","已披露报告期的加权净资产收益率，累计值，未年化。"),
    "margin":metric("净利率","财务","percent","已披露报告期的销售净利率。"),
    "gross":metric("毛利率","财务","percent","已披露报告期的销售毛利率。缺报行业不参与。"),
    "salesgrowth":metric("营收增长","财务","signed","累计营业收入相对上年同期变化率，要求上年同期为正。"),
    "growth":metric("归母增长","财务","signed","累计归母净利润相对上年同期变化率，要求上年同期为正。"),
    "cleangrowth":metric("扣非增长","财务","signed","累计扣非归母净利润相对上年同期变化率，要求上年同期为正。"),
    "cashflow":metric("现金利润比","财务","multiple","近 12 个月经营现金流量净额 ÷ 同期归母净利润，要求净利润为正。"),
}
PRICE = {
    "mom60":metric("60 日动量","量价","signed","观察日与 60 个交易日前的复权收盘价之比减一。"),
    "momentum":metric("中期动量","量价","signed","上月末相对 12 个月前月末的复权涨幅，跳过本月。"),
    "lowvol":metric("低波动","量价","percent","近 252 个交易日的年化日收益波动率。",True),
    **{k:metric(r["name"],"量价",r["unit"],r["formula"],r["low"]) for k,r in price_volume.RULES.items()}
}
CATALOG = VALUE | HEALTH | PRICE
BALANCE = {"debt","cashasset","current","pb"}
TRAIL = {"pe":"profit","corepe":"clean","ps":"revenue","pcf":"cash"}
GROWTH = {"growth":"profit","cleangrowth":"clean","salesgrowth":"revenue"}
PRESETS = {
    "steady":dict(name="价值稳健",basis="strict",weights={"pb":30,"debt":20,"mom60":30,"turn20":20}),
    "cash":dict(name="现金与动量",basis="strict",weights={"pb":25,"cashasset":25,"mom60":30,"volbias":20}),
    "earn":dict(name="盈利质量",basis="strict",weights={"pe":20,"corepe":15,"roe":20,"cashflow":10,"mom60":20,"turn20":15}),
    "growth":dict(name="成长放量",basis="strict",weights={"ps":20,"salesgrowth":20,"cleangrowth":20,"mom60":25,"relvol":15}),
}
DEFAULT = {"pool":"all","basis":"strict","weights":PRESETS["steady"]["weights"],"coverage":60}
SCOPE_KEYS = {"存储":"memory","光模块":"optics","PCB":"pcb","半导体设备":"equipment",
              "算力":"compute","制造封测":"foundry","上证综指":"sh","上证50":"sh50group"}
LABELS = {"存储":"存储","上证综指":"沪指权重","上证50":"上证 50 权重"}


def pools():
    sample = market.universe()
    groups = {scope:dict(name=name,codes=[k for k,r in sample.items() if scope=="all" or r["fund"]==scope],
                         fixed=True) for scope,name in SCOPES.items()}
    for label,rows in themes.watchlists().items():
        if label in SCOPE_KEYS:
            groups[SCOPE_KEYS[label]] = dict(name=LABELS.get(label,label),codes=[r["code"] for r in rows],fixed=False)
    return groups


def info():
    return dict(metrics=CATALOG,presets=PRESETS,pools=pools(),defaults=DEFAULT,
                flowKeys=sorted(set(VALUE | HEALTH)-BALANCE))


def validate_weights(params):
    weights = params["weights"]
    if (not isinstance(weights,dict) or not weights or not weights.keys()<=CATALOG.keys()
            or any(type(w)!=int or not 1<=w<=100 for w in weights.values())):
        raise ValueError("请至少选择一个因子，权重为 1 至 100 的整数")
    if params["basis"] not in ("strict","lagged","revised") or type(params["coverage"])!=int or not 0<=params["coverage"]<=100:
        raise ValueError("请核对财报口径和最低覆盖率")


def parse(obj):
    allowed = {"start","end","weights","basis","pool","codes","slots","coverage","capital",
               "commission","minimum","slip","on"}
    if not isinstance(obj,dict) or not set(obj)<=allowed:
        raise ValueError("未知的多因子选股参数")
    params = DEFAULT | obj
    validate_weights(params)
    scope = params["pool"]
    groups = pools()
    if not isinstance(scope,str) or scope not in (*groups,"custom"):
        raise ValueError("请选择多因子股票池")
    if scope=="custom":
        chosen = params.get("codes")
        if (not isinstance(chosen,list) or any(not isinstance(s,str) for s in chosen)
                or len(set(chosen))!=len(chosen) or not set(chosen)<=set(fundamentals.universe())):
            raise ValueError("仅支持本地多因子样本内的股票")
        group = dict(name="自选范围",fixed=False,codes=chosen)
    else:
        if "codes" in obj:
            raise ValueError("固定样本不能替换成分")
        group = groups[scope]
    values = {k:obj[k] for k in ("start","end","capital","commission","minimum","slip","slots") if k in obj}
    values.setdefault("slots",min(8,max(1,len(group["codes"])//3)))
    if "end" not in values:
        values["end"] = market.history_end()
    # Use the portfolio engine's cost/settings validation, never a second rule for fills.
    cfg = Settings(model="relvol",**values)
    if cfg.slots>=len(group["codes"]):
        raise ValueError("股票池数量必须大于持仓数")
    if "on" in obj and (not isinstance(obj["on"],str) or not cfg.start<=obj["on"]<=cfg.end):
        raise ValueError("请选择回测区间内的月末或最新截面")
    return cfg, group, params


def _prior(end):
    return str(int(end[:4])-1)+end[4:]


def reports(records, d, strict):
    """Resolve the latest known copy PER period. Never fall back one fiscal period."""
    notice, chosen = {}, {}
    for row in records:
        end = row["end"]
        # A gap filled by a later local sync was not observable in an older
        # strict run. Preserve the barrier for a known but unverifiable revision.
        if row["notice"]>=d or strict and row.get("seen","")>=d:
            continue
        valid = bool(row.get("updated") and row["updated"]<d)
        notice[end] = row
        if not strict or valid:
            chosen[end] = row
    return notice,chosen


def _positive(x):
    return x is not None and x>0


class Accounts:
    def __init__(self, record, day, close, basis):
        self.day, self.strict = day, basis!="revised"
        self.cap,self.share,self.cap_error = fundamentals.capital_evidence(record,day,close)
        self.book,self.bcopy = reports(record["balance"],day,self.strict)
        self.flows,self.fcopy = reports(record["flows"],day,self.strict)
        self.used, self.inputs, self.ttm = {}, {}, {}
        self.latest = self.announced = max((*self.book,*self.flows),default=None)
        if basis=="available":
            # Pair like reporting periods, and never use a future revision.
            # This explicitly different experiment permits an older pair,
            # whereas 'strict' remains a barrier at the latest announcement.
            self.latest = max(self.bcopy.keys() & self.fcopy.keys(),default=None)
            if self.latest and (date.fromisoformat(day)-date.fromisoformat(self.latest)).days>730:
                self.latest = None
        # A separate, deliberate experiment with older accounts. Never backfill
        # a missing version implicitly, or move the ranking price back a year.
        if self.latest and basis=="lagged":
            self.latest = _prior(self.latest)

    def row(self, kind, end):
        raw, versions = (self.book,self.bcopy) if kind=="balance" else (self.flows,self.fcopy)
        if not end or end not in raw:
            raise ValueError("缺少对应报告")
        if end not in versions:
            self.used[(kind,end)] = raw[end]
            raise ValueError("旧版不可核")
        r = versions[end]
        self.used[(kind,end)] = r
        return r

    def value(self, kind, end, name):
        v = self.row(kind,end).get(name)
        if v is None:
            raise ValueError("缺少财报项目")
        self.inputs.setdefault((kind,end),{})[name] = v
        return v

    def trailing(self, name):
        end = self.latest
        here = self.value("flows",end,name)
        if not end.endswith("-12-31"):
            here += self.value("flows",_prior(end)[:4]+"-12-31",name)
            here -= self.value("flows",_prior(end),name)
        self.ttm[name] = here
        return here

    def raw(self, key):
        end = self.latest
        if key in VALUE:
            if not self.cap:
                raise ValueError(self.cap_error or "总市值未核对")
            n = self.value("balance",end,"book") if key=="pb" else self.trailing(TRAIL[key])
            if not _positive(n):
                raise ValueError("估值分母非正")
            return self.cap/n
        if key in ("debt","cashasset","current"):
            top,base = {"debt":("liabilities","assets"),"cashasset":("liquid","assets"),
                        "current":("current","due")}[key]
            x,y = (self.value("balance",end,k) for k in (top,base))
            if x<0 or not _positive(y):
                raise ValueError("报表比例无效")
            return x/y
        if key in ("margin","roe","gross"):
            return self.value("flows",end,key)/100
        if key in GROWTH:
            name = GROWTH[key]
            latest = self.value("flows",end,name)
            base = self.value("flows",_prior(end),name)
            if not _positive(base):
                raise ValueError("上年同期非正")
            return latest/base-1
        if key=="cashflow":
            p = self.trailing("profit")
            if not _positive(p):
                raise ValueError("滚动利润非正")
            return self.trailing("cash")/p
        raise ValueError("未知财务项目")

    def sources(self):
        return [dict(kind=kind,end=end,notice=r["notice"],updated=r.get("updated"),seen=r.get("seen"),
                     values=self.inputs.get((kind,end),{}),
                     later=not r.get("updated") or max(r["updated"],r.get("seen",""))>=self.day)
                for (kind,end),r in sorted(self.used.items())]

@lru_cache(maxsize=48)
def _extra(code,end):
    db = market.connect()
    try:
        return indicators.derive((r for r in market.get(db,code) if r[0]<=end),technical=False)
    finally:
        db.close()


def market_panel(codes):
    base = indicators.panel_for()
    stocks = dict(base.stocks)
    for k in codes:
        if k not in stocks:
            stocks[k] = _extra(k, base.days[-1])
    # Keep the exchange successor for a held security even if it is outside
    # the selected subset. Never rank a successor unless the pool includes it.
    if MERGER[0] in codes and MERGER[2] not in stocks:
        stocks[MERGER[2]] = _extra(MERGER[2],base.days[-1])
    return indicators.Market(base.days,base.bench,stocks,{},base.names)


def inputs(panel, date, weights):
    dates = list(panel.bench)
    i = dates.index(date)
    months = {d[:7]:d for d in dates[:i+1]}
    result = {}
    for key in weights.keys() & PRICE.keys():
        if key=="mom60":
            result[key] = dates[i-60:i+1] if i>=60 else []
        else:
            result[key] = factors.window_for(key,dates,i,months)
    return result


def cross_scores(rows, weights):
    """One complete-case cohort, midrank ties and no arbitrary missing ranks."""
    n = len(rows)
    if not n:
        return
    for key in weights:
        ranks = factor_lab.midranks([round(row["raw"][key],12) for row in rows])
        for item,rank in zip(rows,ranks):
            p = (rank-1)/(n-1) if n>1 else .5
            item["points"][key] = 100*(1-p if CATALOG[key]["low"] else p)
    prices = {k:w for k,w in weights.items() if k in PRICE}
    def combine(row,parts):
        return round(fsum(row["points"][k]*w for k,w in parts.items())/sum(parts.values()),10)
    financial = {k:w for k,w in weights.items() if k not in PRICE}
    for item in rows:
        item["score"] = combine(item,weights)
        if prices and len(prices)<len(weights):
            item["control"] = combine(item,prices)
            item["fundamental"] = combine(item,financial)
    if prices and financial and len({r["control"] for r in rows})>1:
        for j,row in enumerate(sorted(rows,key=lambda r:(-r["control"],r["code"])),1):
            row["priceRank"] = j
    rows.sort(key=lambda r:(-r["score"],r["code"]))
    for i,item in enumerate(rows,1):
        item["rank"] = i


def section(panel, records, codes, day, weights, basis, slots, coverage):
    windows = inputs(panel,day,weights)
    rows,excluded = [],[]
    count = 0
    for code in codes:
        bars = panel.stocks[code]
        bar = bars.get(day)
        row = dict(code=code,price=bar.c if bar else None,raw={},points={},sources=[],missing={})
        if not bar or bar.hands<=0 or warned(code,day):
            row["reason"] = "风险警示" if warned(code,day) else "缺行情或未交易"
            excluded.append(row)
            continue
        count += 1
        acc = Accounts(records[code],day,bar.c,basis) if code in records else None
        for key in weights:
            try:
                if key in PRICE:
                    win = windows[key]
                    if key=="mom60":
                        value = factors.score(bars,"momentum",[win[0],win[-1]]) if win and all(d in bars and bars[d].hands>0 for d in win) else None
                    else:
                        value = factors.score(bars,key,win)
                    if value is None:
                        raise ValueError("缺量价窗口")
                elif acc:
                    value = acc.raw(key)
                else:
                    raise ValueError("无财报数据")
                if not isfinite(value):
                    raise ValueError("数值无效")
                row["raw"][key] = value
            except ValueError as exc:
                row["missing"][key] = str(exc)
        if acc:
            row.update(sources=acc.sources(),cap=acc.cap,shares=acc.share,ttm=acc.ttm)
        if row["missing"]:
            row["reason"] = next(iter(row["missing"].values()))
            excluded.append(row)
        else:
            rows.append(row)
    cross_scores(rows,weights)
    required = max(slots+1,ceil(count*coverage/100))
    flat = len(rows)>1 and rows[0]["score"]==rows[-1]["score"]
    valid = len(rows)>=required and not flat
    for row in rows:
        row["picked"] = valid and row["rank"]<=slots
    revised = sum(any(t["later"] for t in r["sources"]) for r in rows)
    return dict(date=day,total=len(codes),eligible=count,required=required,n=len(rows),
                valid=valid,flat=flat,adjusted=revised,rows=rows,excluded=excluded,
                reasons=dict(Counter(r["reason"] for r in excluded)))


def _order(s,key):
    if not s["valid"]:
        return []
    ranked = sorted(((r["code"],r[key]) for r in s["rows"]),key=lambda t:(-t[1],t[0]))
    return [] if len(ranked)>1 and ranked[0][1]==ranked[-1][1] else ranked


def mark_flat_controls(row,price,financial):
    """An eligible main mix can still have an uninformative sub-portfolio."""
    if not price:
        row["flatControl"] = True
    if not financial:
        row["flatFundamental"] = True


def _diagnostic(panel,day,ranked,positions,end):
    i = positions[day]+1
    if len(ranked)<factor_lab.MIN_STOCKS or i+20>=len(panel.days) or panel.days[i+20]>end:
        return None
    return factor_lab.period(panel,"blend",day,ranked,panel.days[i],panel.days[i+20])


def _stats(row):
    return {k:row[k] for k in ("total","annual","drawdown","sharpe","charges","trades","open","exposure")}


def experiment(panel,records,cfg,group,params):
    """Rank at month-end. The latest unfinished month is only a watch snapshot."""
    codes,weights = group["codes"],params["weights"]
    dates = [d for d in panel.days if cfg.start<=d<=cfg.end]
    if len(dates)<2:
        raise ValueError("回测区间至少需要两个交易日")
    reviews = [d for d in factors.review_days(panel.days,"relvol") if cfg.start<=d<=cfg.end]
    options = list(reviews)
    if panel.days[-1] in dates:
        options.append(panel.days[-1])
    if not options:
        raise ValueError("期间内没有月末或最新收盘截面，请扩大日期范围")

    def at(d):
        snap = section(panel,records,codes,d,weights,params["basis"],cfg.slots,params["coverage"])
        snap["review"] = d in reviews
        return snap

    if "on" in params:
        if params["on"] not in options:
            raise ValueError("该日没有对应的调仓或观察截面")
        return dict(snapshot=at(params["on"]))
    positions = {d:i for i,d in enumerate(panel.days)}
    pv = weights.keys() & PRICE.keys()
    control = bool(pv and len(pv)<len(weights))
    history, orders, reference, accounting = [],{},{},{}
    diagnostics = {key:[] for key in ["blend",*weights]}
    snapshot = None
    for day in options:
        snap = at(day)
        snapshot = snap
        if not snap["review"]:
            continue
        orders[day] = _order(snap,"score")
        if control:
            reference[day] = _order(snap,"control")
            accounting[day] = _order(snap,"fundamental")
        fields = ("date","total","eligible","required","n","valid","flat","adjusted","reasons")
        record = {k:snap[k] for k in fields}
        if control and snap["valid"]:
            mark_flat_controls(record,reference[day],accounting[day])
        record.update(codes=[k for k,_ in orders[day][:cfg.slots]],
                      ranking=[r["code"] for r in snap["rows"]],
                      next=panel.days[positions[day]+1] if day<dates[-1] else None,ic=None)
        if snap["valid"]:
            for key in diagnostics:
                if key=="blend":
                    ranking = orders[day]
                else:
                    pairs = [(r["code"],r["points"][key]) for r in snap["rows"]]
                    ranking = sorted(pairs,key=lambda p:(-p[1],p[0]))
                obs = _diagnostic(panel,day,ranking,positions,cfg.end)
                if obs:
                    diagnostics[key].append(obs)
                    if key=="blend":
                        record["ic"] = obs["ic"]
        history.append(record)
    traded_dates = [r["date"] for r in history if r["valid"] and r["next"]]
    result = dict(start=dates[0],end=dates[-1],dates=options,snapshot=snapshot,periods=history,
                  slots=cfg.slots,weights=weights,pool=group["name"],fixed=group["fixed"],
                  effective=len(traded_dates),basis=params["basis"],coverage=params["coverage"],
                  diagnostics={k:factor_lab.summarize(v) for k,v in diagnostics.items()},
                  control=None,fundamental=None,summary=None)
    if not traded_dates:
        return result
    # Do not present years without ANY usable cross-section as a long track record.
    # The start is explicit. A later failed review targets cash at the next open.
    start = cfg.start if traded_dates[0]==reviews[0] else traded_dates[0]
    active = replace(cfg,start=start)
    run = backtest.run(active,panel,ranked=orders)
    control_run = backtest.run(active,panel,ranked=reference) if control else None
    fundamental_run = backtest.run(active,panel,ranked=accounting) if control else None
    curve = [[r[0],r[1],control_run["curve"][i][1] if control else None,r[2],r[3],r[4],
              fundamental_run["curve"][i][1] if control else None]
             for i,r in enumerate(run["curve"])]
    for row in history:
        row["control"] = [k for k,_ in reference.get(row["date"],[])[:cfg.slots]]
        row["fundamental"] = [k for k,_ in accounting.get(row["date"],[])[:cfg.slots]]
    stress = backtest.run(replace(active,slip=min(100,active.slip+10)),panel,ranked=orders)
    comparison = {r[0]:r[1] for r in control_run["yearly"]} if control else {}
    finance = {r[0]:r[1] for r in fundamental_run["yearly"]} if control else {}
    years = [[y,n,comparison.get(y),b,finance.get(y)] for y,n,b in run["yearly"]]
    result.update(summary=run["summary"],control=_stats(control_run["summary"]) if control else None,
                  fundamental=_stats(fundamental_run["summary"]) if control else None,
                  stress=_stats(stress["summary"]),curve=curve,trades=run["trades"],open=run["open"],
                  years=years,log=run["log"],first=traded_dates[0])
    return result


def run(obj):
    cfg,group,params = parse(obj)
    doc = fundamentals.load()
    panel = market_panel(group["codes"])
    if doc["end"]!=panel.days[-1] or set(group["codes"])-doc["stocks"].keys():
        raise ValueError("日线与财报同步日期不同，请更新财报和月末市值")
    result = experiment(panel,doc["stocks"],cfg,group,params)
    result["fetched"] = doc["fetched"]
    return result
