"""Whole-market cross sections. Execution and IC calculations never determine eligibility."""
from __future__ import annotations

from array import array
from collections import Counter
from contextlib import closing
from dataclasses import fields, replace
from datetime import date
from functools import lru_cache
from math import ceil, isfinite, nan, sqrt

from . import blend, breadth_store as cache, breadth_facts as facts, breadth_trading as trade
from . import breadth_risk as risk, breadth_months as monthly, factor_lab
from .breadth_source import MARKETS
from .breadth_filings import FIELDS, SITE, temporary

BOARDS = {
    "cn":{"all":"沪深北全部","SH":"沪市主板","SZ":"深市主板","STAR":"科创板","GROW":"创业板","BJ":"北交所"},
    "hk":{"all":"全部港股","HK":"主板","GEM":"创业板 GEM","INV":"投资公司"},
}
HK_METRICS = {"pb","pe",*FIELDS,*(blend.PRICE.keys()-{"vwapedge","turn20","impact"})}
HK_PRESETS = {
    "steady":dict(name="价值稳健",weights={"pb":30,"debt":20,"mom60":30,"volbias":20}),
    "earn":dict(name="盈利质量",weights={"pe":25,"roe":25,"margin":15,"mom60":20,"quietvol":15}),
    "growth":dict(name="成长放量",weights={"salesgrowth":25,"growth":20,"mom60":30,"relvol":25}),
    "trend":dict(name="动量与低波",weights={"mom60":35,"momentum":30,"lowvol":35}),
}
TREND = HK_PRESETS["trend"]
# Endpoint-based momentum does not require 252 uninterrupted trades. Keep the
# continuous-window strategies available, with exactly the same eligibility.
LONG_PRESETS = {
    "valueMom":dict(name="价值与中期动量",weights={"pb":35,"debt":20,"momentum":45}),
    "earnMom":dict(name="低估与盈利",weights={"pe":25,"pb":20,"roe":25,"momentum":30}),
    "bookMom":dict(name="低 PB 与动量",weights={"pb":45,"momentum":55}),
    "volume":dict(name="量价趋势",weights={"momentum":30,"mom60":30,"volbias":25,"relvol":15}),
}
FLOW = set(blend.VALUE)|set(blend.HEALTH)
RANGES = {"slots":(1,30), "coverage":(0,100), "capital":(10000,100000000),
          "commission":(0,30), "minimum":(0,30), "slip":(0,100), "liquidity":(0,1000000)}


def board(code, member):
    if len(code)==6:
        if code.startswith(("688","689")):
            return "STAR"
        if code.startswith("30"):
            return "GROW"
    return member[1]


def info(region):
    hk = region=="hk"
    presets = LONG_PRESETS | HK_PRESETS if hk else {k:dict(v,basis="available") for k,v in
                                    (LONG_PRESETS|blend.PRESETS|{"trend":TREND}).items()}
    metrics = {k:v for k,v in blend.CATALOG.items() if not hk or k in HK_METRICS}
    if hk:
        for k,formula in (("pb","按所选观测日期匹配历史市净率，剔除零和负值。"),
                          ("pe","按所选观测日期匹配历史滚动市盈率，剔除零和负值。"),
                          ("current","已公告报告的流动比率。"),
                          ("roe","当期平均净资产收益率，按已匹配的累计报告，未年化。")):
            metrics[k] = dict(metrics[k],formula=formula)
        metrics["roe"] = dict(metrics["roe"],name="平均 ROE")
    options = (dict(timing="recent",lotMode="dated") if hk else dict(benchmark="auto"))
    return dict(boards=BOARDS[region],metrics=metrics,presets=presets,
                benchmark="恒生指数" if hk else "沪深 300",currency="港元" if hk else "元",
                defaults=dict(pool=region,board="all",basis="disclosed" if hk else "available",**options,
                              weights=presets["valueMom"]["weights"],coverage=40 if hk else 60,
                              slots=10,commission=2.5,minimum=5,slip=5,capital=1000000,
                              liquidity=200 if hk else 0))


def validate_params(p, spec):
    region = p["pool"]
    if not isinstance(p["board"],str) or p["board"] not in BOARDS[region]:
        raise ValueError("板块范围无效")
    if region=="hk" and p["basis"]!="disclosed":
        raise ValueError("港股仅支持按公告日匹配的探索回看")
    if region=="cn" and p.get("benchmark","auto") not in ("auto","hs300","sh"):
        raise ValueError("请检查 A 股基准")
    if region=="hk" and p.get("timing","exact") not in ("exact","recent"):
        raise ValueError("请检查估值日期")
    if region=="hk" and p.get("lotMode","dated") not in ("dated","estimate"):
        raise ValueError("请检查港股每手股数设置")
    blend.validate_weights(p if region=="cn" and p["basis"]!="available" else dict(p,basis="strict"))
    if not p["weights"].keys()<=spec["metrics"].keys():
        raise ValueError("所选市场不支持此因子")
    for k,(low,high) in RANGES.items():
        x = p[k]
        if (type(x) not in (int,float) or not low<=x<=high
                or k in ("slots","coverage","capital","liquidity") and type(x)!=int):
            raise ValueError("请检查持仓数、流动性、覆盖率及费用设置")


def parse(obj, cal):
    allowed = {"pool","board","basis","weights","start","end","on","code","view",*RANGES}
    if isinstance(obj,dict):
        allowed.update(("timing","lotMode") if obj.get("pool")=="hk" else ("benchmark",))
    if not isinstance(obj,dict) or not set(obj)<=allowed or obj.get("pool") not in ("cn","hk"):
        raise ValueError("请检查全市场选股参数")
    region = obj["pool"]
    spec = info(region)
    p = dict(spec["defaults"],start=cal["signals"][0],end=cal["through"]) | obj
    if cal.get("format")!=2:
        if "weights" not in obj:
            p["weights"] = spec["presets"]["steady"]["weights"]
        if region=="cn" and "basis" not in obj:
            p["basis"] = "strict"
        if region=="hk":
            p["timing"] = "exact"
            p["lotMode"] = "estimate"
    validate_params(p,spec)
    a,b = p["start"],p["end"]
    if (not all(type(s) is str and len(s)==10 and date.fromisoformat(s).isoformat()==s for s in (a,b))
            or not cal["signals"][0]<=a<b<=cal["through"]):
        raise ValueError("回测日期超出当前市场数据范围")
    if p.get("benchmark")=="hs300" and cal.get("format")==2:
        first = min(cal["benchmarks"]["hs300"])
        if b<=first:
            raise ValueError("沪深 300 回测从 2005 年开始，更早区间请选上证指数")
        a = p["start"] = max(a,first)
    dates = [d for d in cal["signals"] if a<=d<=b]
    if not dates or sum(a<=d<=b for d in cal["days"])<2:
        raise ValueError("请保留至少两个交易日和一个可观察的月末或最新收盘")
    if "on" in p and p["on"] not in dates:
        raise ValueError("没有该日的选股截面")
    if "view" in p and (p["view"] not in ("screen","inputs") or "code" in p
                         or ("on" in p)!=(p["view"]=="inputs")):
        raise ValueError("请检查选股视图或导出日期")
    if "code" in p and ("on" not in p or not isinstance(p["code"],str)):
        raise ValueError("请选择证券及日期")
    return p,trade.Plan(**{f.name:p[f.name] for f in fields(trade.Plan) if f.name in p}),dates


def hk_report(records, day):
    r = max((r for r in records or () if r.get("provisional",r["notice"])<day and r.get("seen","")<day),
            key=lambda r:(r["end"],r.get("seen",""),r["notice"]),default=None)
    if (r and r["notice"]<day and r.get("provisional")!=r["notice"]
            and (date.fromisoformat(day)-date.fromisoformat(r["end"])).days<=365):
        return r
    return None


def finance(region, record, day, price, keys, basis, ratios=None, *, detail=False):
    values,missing,extra = {},{},{"sources":[]}
    if region=="cn":
        if not record:
            return {},{k:"未匹配财报" for k in keys},extra
        account = blend.Accounts(record,day,price,basis)
        for k in keys:
            if basis=="revised" and not detail:
                account.used.clear()
            try:
                n = account.raw(k)
                if not isfinite(n):
                    raise ValueError("数值无效")
                values[k] = n
                if basis=="revised" and not detail and any(s["later"] for s in account.sources()):
                    extra.setdefault("corrections",[]).append(k)
            except ValueError as e:
                missing[k] = str(e)
        if detail:
            extra.update(sources=account.sources(),cap=account.cap,ttm=account.ttm,shares=account.share,
                         report=account.latest,announced=account.announced)
        elif basis=="available":
            extra["earlier"] = account.latest!=account.announced
        elif basis=="revised":
            extra["later"] = bool(extra.get("corrections"))
    else:
        report = hk_report(record,day)
        for k in keys:
            if k in ("pe","pb"):
                n = (ratios or {}).get(k)
                if n is None or not isfinite(n):
                    missing[k] = "缺当日估值"
                elif n<=0:
                    missing[k] = "估值分母非正"
                else:
                    values[k] = n
            elif not report:
                missing[k] = "未匹配有效公告"
            elif k not in report["values"]:
                missing[k] = "缺财报项目或同期基数"
            else:
                values[k] = report["values"][k]
        if detail and report and set(keys)&FIELDS.keys():
            extra["sources"] = [dict(kind="hk",end=report["end"],notice=report["notice"],
                                     url=SITE+report["path"],period=report["kind"],seen=report.get("seen"),values={})]
    return values,missing,extra


def fx_series(db, code, key, n, timing="exact"):
    name = ("b" if key=="pb" else "e")+code
    values = cache.read(db,"prior:"+name) if timing=="recent" else None
    if values is None:
        values = cache.read(db,name)
    return values if values and len(values)==n else [None]*n


def evidence(db, p, cal, members):
    code, day = p["code"],p["on"]
    if code not in members:
        raise ValueError("当前市场未收录该证券")
    region = p["pool"]
    i = cal["signals"].index(day)
    record = next(facts.grouped(db,region,[code]))[1]
    raw = db.execute("SELECT body FROM items WHERE key=?",("p"+code,)).fetchone()
    bar = cache.stock_frames(raw[0])[i] if raw else None
    ratios = {k:fx_series(db,code,k,len(cal["signals"]),p["timing"])[i]
              for k in ("pe","pb")} if region=="hk" else {}
    extra = finance(region,record,day,bar[0] if bar else 0,p["weights"].keys() & FLOW,
                    p["basis"],ratios,detail=True)[2]
    lot = None
    if region=="hk":
        history = cache.read(db,"history") or {}
        lot = trade.historical_lot(history.get("lots",{}),code,day)
        extra["observed"] = observed(db,code,p,i,day)
        extra["observedVia"] = ratio_sources(db,code,i,extra["observed"])
        extra["historicalLot"] = bool(lot)
    elif record and day in record.get("quoted",{}):
        extra["comparison"] = dict(zip(("pe","pb","ps","pcf"),record["quoted"][day]))
    return dict(extra,unit=lot or members[code][2],board=BOARDS[region][board(code,members[code])],
                industry=members[code][3],meanAmount=bar[1] if bar else None)


def ratio_sources(db,code,t,dates):
    if not dates or not code.startswith("08"):
        return {}
    sources = cache.read(db,"ratio-via:"+code) or {}
    return {k:values[t] for k,values in sources.items() if k in dates and values[t]}


def observed(db,code,p,t,day):
    seen = cache.read(db,"asof:"+code) or {}
    dates = {k:obs[t] for k,obs in seen.items() if k in p["weights"] and obs[t]}
    return {k:d for k,d in dates.items() if p.get("timing")=="recent" or d==day}


def inputs(db, p, cal, members):
    """Batch an explicit export. The normal ranked screen never serializes thousands of reports."""
    region,day = p["pool"],p["on"]
    t = cal["signals"].index(day)
    keys = p["weights"].keys() & FLOW
    selected = [k for k,v in members.items() if p["board"]=="all" or board(k,v)==p["board"]]
    rows = {}
    lots = (cache.read(db,"history") or {}).get("lots",{}) if region=="hk" else {}
    for k,record in facts.grouped(db,region,selected):
        info = members[k]
        unit = trade.historical_lot(lots,k,day)
        details = dict(board=BOARDS[region][board(k,info)],industry=info[3],unit=unit or info[2],historicalLot=bool(unit))
        raw = db.execute("SELECT body FROM items WHERE key=?",("p"+k,)).fetchone()
        bar = cache.stock_frames(raw[0])[t] if raw else None
        if bar:
            details["meanAmount"] = bar[1]
            if keys:
                details.update(finance(region,record,day,bar[0],keys,p["basis"],detail=True)[2])
                if region=="hk":
                    details["observed"] = observed(db,k,p,t,day)
                    details["observedVia"] = ratio_sources(db,k,t,details["observed"])
        rows[k] = details
    return rows


class Matrix:
    """Numeric columns bound the working set independently of the number of score details."""
    def __init__(self, codes, signals):
        self.codes = codes
        self.index = {k:i for i,k in enumerate(codes)}
        self.signals = signals
        self.n = len(signals)*len(codes)
        self.values = {}
        self.errors = {}
        self.labels = [""]
        self.presence = bytearray(self.n)
        self.revised = bytearray(self.n)
        self.earlier = bytearray(self.n)
        self.blocked = bytearray(self.n)
        self.lot = bytearray(self.n)
        self.conflict = bytearray(self.n)
        self.risk = bytearray(self.n)
        self.tapes = set()
        self.unlisted = set()
        self.add(["price","amount","forward",*blend.PRICE])

    def add(self, keys):
        for k in keys:
            self.values[k] = array("d",[nan])*self.n
            if k in FLOW:
                self.errors[k] = bytearray(self.n)

    def fill(self, i, values, reasons):
        for k,v in values.items():
            self.values[k][i] = v
        for k,desc in reasons.items():
            if desc not in self.labels:
                self.labels.append(desc)
            self.errors[k][i] = self.labels.index(desc)

    def offset(self, day):
        return self.signals.index(day)*len(self.codes)


def price_columns(db, region, cal, members, current, history, *, only=None):
    codes,signals = sorted(members),cal["signals"]
    matrix = Matrix(codes,signals)
    matrix.dated = cal.get("format")==2
    sessions = [d for d in cal["days"] if d>=signals[0]]
    windows = [sessions[sessions.index(d)+1:sessions.index(d)+22] for d in signals]
    listed = history.get("listed",{})
    periods,special = history.get("risk",{}),risk.exceptions(history)
    indices = range(len(signals)) if only is None else [signals.index(only)]
    cols = matrix.values
    for j,code in enumerate(codes):
        raw = db.execute("SELECT body FROM items WHERE key=?",("p"+code,)).fetchone()
        if raw:
            matrix.tapes.add(code)
            if only is None:
                frames,path = cache.stock_data(raw[0],sessions)
            else:
                frames = cache.stock_frames(raw[0])
                path = {}
        else:
            frames = [None]*len(signals)
            path = {}
        if region=="hk" and listed.get(code,"")>signals[-1]:
            matrix.unlisted.add(code)
        for t in indices:
            d = signals[t]
            i = t*len(codes)+j
            frame = frames[t]
            if t==len(signals)-1:
                matrix.presence[i] = code in current
            elif cal.get("format")==2:
                first = listed.get(code)
                until = history.get("removed",{}).get(code,"9999")
                matrix.presence[i] = bool((first and first<=d<until and
                                           (region=="cn" or code in current or until!="9999" or frame)) or
                                          (not first and d in history.get("observed",{}).get(code,())))
            elif region=="hk":
                matrix.presence[i] = listed.get(code,"")<=d and (code in current or bool(frame))
            if region=="hk" and matrix.presence[i]:
                matrix.lot[i] = bool(trade.historical_lot(history.get("lots",{}),code,d))
                matrix.conflict[i] = d in history.get("conflicts",{}).get(code,())
            if region=="cn":
                # Display-only snapshot uses the roster. Never project it onto a past trade.
                flagged = (risk.marked(members[code][0]) if t==len(signals)-1 else
                           risk.warned(periods,code,d))
                matrix.risk[i] = flagged or d>=history.get("exits",{}).get(code,"9999")
            if not frame or code in matrix.unlisted:
                continue
            if only is None and (d not in path or abs(path[d][1]-frame[0])>.00051):
                raise ValueError("日线与选股收盘价不一致")
            cols["price"][i] = frame[0]
            if frame[1] is not None:
                cols["amount"][i] = frame[1]
            for k,v in zip(cache.PRICE,frame[2:],strict=True):
                if v is not None:
                    cols[k][i] = v
            cols["quietvol"][i] = cols["relvol"][i]
            if only is None and len(windows[t])==21:
                future = trade.forward(code,path,windows[t],periods,special)
                if future:
                    cols["forward"][i],matrix.blocked[i] = future
    return matrix


def add_finance(matrix, db, region, basis, requested, *, only=None):
    keys = sorted(requested & FLOW - matrix.values.keys())
    if not keys and (region=="hk" or getattr(matrix,"membership_ready",False)):
        return
    signals = matrix.signals
    matrix.add(keys)
    size = len(matrix.codes)
    indices = range(len(signals)) if only is None else [signals.index(only)]
    for code,record in facts.grouped(db,region,matrix.codes):
        j = matrix.index[code]
        ratios = {k:fx_series(db,code,k,len(signals)) for k in keys if k in ("pe","pb")} if region=="hk" else {}
        for t in indices:
            d = signals[t]
            i = t*size+j
            if region=="cn" and t<len(signals)-1 and not getattr(matrix,"dated",False):
                matrix.presence[i] = bool(record and d in record["caps"])
            price = matrix.values["price"][i]
            if not keys or not matrix.presence[i] or not isfinite(price):
                continue
            values,issues,meta = finance(region,record,d,price,keys,basis,{k:v[t] for k,v in ratios.items()})
            matrix.fill(i,values,issues)
            if meta.get("later"):
                matrix.revised[i] = True
    matrix.membership_ready = True


def eligibility(code, price, amount, member, p, warned, tape, unlisted=False, lot=False, conflict=False):
    if p["pool"]=="hk":
        if temporary(code,member[0]):
            return "临时柜台或股权"
        if unlisted:
            return "尚未上市"
        if conflict:
            return "发行身份不一致"
        if not lot and p.get("lotMode")=="dated":
            return "缺历史手数"
        if not lot and not member[2]:
            return "缺每手股数"
    if warned:
        return "风险警示或退市整理"
    if not tape:
        return "日线未取得"
    if not isfinite(price) or price<=0:
        return "当日缺有效日线"
    if not isfinite(amount) or amount<=0 or amount<p["liquidity"]:
        return "成交规模不足"
    return ""


def section(matrix, members, p, day, *, verbose=True):
    weights = p["weights"]
    first = matrix.offset(day)
    cols = matrix.values
    rows,excluded = [],[]
    reasons = Counter()
    eligible = total = revised = earlier = 0
    for i,k in enumerate(matrix.codes,first):
        if not matrix.presence[i] or p["board"]!="all" and board(k,members[k])!=p["board"]:
            continue
        total += 1
        price = cols["price"][i]
        reason = eligibility(k,price,cols["amount"][i],members[k],p,matrix.risk[i],k in matrix.tapes,k in matrix.unlisted,
                             matrix.lot[i],matrix.conflict[i])
        raw = {}
        missing = {}
        if not reason:
            eligible += 1
        # Preserve observed inputs for audit, even when a trading rule blocks
        # selection. No score, target or coverage credit for these rows.
        show_values = (verbose and isfinite(price) and price>0
                       and (p["pool"]!="hk" or not temporary(k,members[k][0])))
        if not reason or show_values:
            for key in weights:
                value = cols[key][i]
                if isfinite(value):
                    raw[key] = value
                else:
                    desc = matrix.labels[matrix.errors[key][i]] if key in matrix.errors else "缺量价窗口"
                    missing[key] = desc or "缺少有效数据"
            if not reason and missing:
                reason = next(iter(missing.values()))
        if reason:
            reasons[reason] += 1
            if verbose:
                excluded.append(dict(code=k,raw=raw,points={},missing=missing,reason=reason,
                                     price=price if isfinite(price) else None,sources=[]))
        else:
            item = dict(code=k,raw=raw,points={})
            if verbose:
                item.update(price=price,sources=[],missing={})
            rows.append(item)
            revised += matrix.revised[i]
            earlier += matrix.earlier[i]
    blend.cross_scores(rows,weights)
    required = max(p["slots"]+1,ceil(eligible*p["coverage"]/100))
    flat = len(rows)>1 and rows[0]["score"]==rows[-1]["score"]
    valid = len(rows)>=required and not flat
    if verbose:
        for row in rows:
            row["picked"] = valid and row["rank"]<=p["slots"]
            row.pop("control",None)
            row.pop("fundamental",None)
    return dict(date=day,review=day!=getattr(matrix,"through",matrix.signals[-1]),total=total,n=len(rows),rows=rows,
                excluded=excluded,adjusted=revised,earlier=earlier,eligible=eligible,reasons=dict(reasons),
                required=required,valid=valid,flat=flat)


class ForwardRanks:
    """All diagnostics use the same future endpoints. Rank each return vector only once."""
    def __init__(self, rows, matrix, day, window):
        self.day,self.window = day,window
        start = matrix.offset(day)
        returns = matrix.values["forward"]
        self.future = {}
        blocked = set()
        for row in rows:
            k = row["code"]
            ix = start+matrix.index[k]
            if isfinite(returns[ix]):
                self.future[k] = returns[ix]
                if matrix.blocked[ix]:
                    blocked.add(k)
        self.raw = self.ranks(set())
        self.tradable = self.ranks(blocked) if blocked else self.raw

    def ranks(self, excluded):
        keys = [k for k in self.future if k not in excluded]
        values = [round(self.future[k],12) for k in keys]
        return dict(zip(keys,factor_lab.midranks(values)))

    @staticmethod
    def ic(ranked, returns):
        # Already sorted high-to-low, with equal scores adjacent. Use average ties
        # in *both* rank vectors so code order can never improve an IC.
        n = len(returns)
        if n < factor_lab.MIN_STOCKS:
            return None
        # Each rank vector has mean (n+1)/2. A score tie spanning [a,b)
        # therefore has centred descending midrank (n-a-b)/2. Accumulate
        # its complete contribution once, avoiding repeated rank arrays.
        center = (n+1)/2
        a = b = 0
        xx = yy = xy = block = 0.
        previous = None
        for code,score in ranked:
            y = returns.get(code)
            if y is None:
                continue
            if score!=previous:
                x = (n-a-b)/2
                xx += x*x*(b-a)
                xy += x*block
                a,block,previous = b,0.,score
            y -= center
            block += y
            yy += y*y
            b += 1
        if b!=n:
            raise ValueError("收益向量与排名截面不匹配")
        x = (n-a-b)/2
        xx += x*x*(b-a)
        xy += x*block
        return max(-1.,min(1.,xy/sqrt(xx*yy))) if xx and yy else None

    def observation(self, ranked):
        n = len(ranked)
        scores = [x for _,x in ranked]
        returns = [self.future[k] if k in self.tradable else None for k,_ in ranked]
        groups = factor_lab.quintiles(scores,returns) if len(self.tradable)>=factor_lab.MIN_STOCKS else []
        ic = self.ic(ranked,self.tradable) if groups else None
        raw = ic if self.raw is self.tradable and groups else self.ic(ranked,self.raw)
        if ic is None:
            groups = []
        return dict(date=self.day,entry=self.window[0],exit=self.window[-1],count=n,
                    n=len(self.tradable),noQuote=n-len(self.raw),blocked=len(self.raw)-len(self.tradable),
                    ic=ic,rawIc=raw,groups=groups,
                    spread=groups[0]-groups[-1] if groups else None)


def benchmark(cal,p):
    if p["pool"]=="hk":
        return cal,"恒生指数"
    hs300 = cal.get("benchmarks",{}).get("hs300")
    if not hs300:
        return cal,"沪深 300"
    if p.get("benchmark")=="sh" or p["start"]<min(hs300):
        return cal,"上证指数"
    return dict(cal,selectedBenchmark=hs300),"沪深 300"


def experiment(db, matrix, cal, members, p, cfg, dates, *, check=None):
    packed = matrix is None
    codes = sorted(members) if packed else None
    compact = packed and len(dates)>36
    positions = {k:i for i,k in enumerate(codes)} if compact else {}
    cal,index_name = benchmark(cal,p)
    def at(day):
        return monthly.read(db,codes,cal["through"],day,p) if packed else matrix
    if "on" in p:
        return dict(snapshot=section(at(p["on"]),members,p,p["on"]))
    weights,region = p["weights"],p["pool"]
    actual = [d for d in cal["days"] if cfg.start<=d<=cfg.end]
    history,orders,controls,accounting,liquidity = [],{},{},{},{}
    diagnostics = {k:[] for k in ("blend",*weights)}
    paired = bool(weights.keys()&FLOW and weights.keys()&blend.PRICE.keys())
    fields = ("date","total","eligible","required","n","valid","flat","adjusted","earlier","reasons")
    runner = None
    if packed and len(codes)>=200:
        from . import breadth_vector as vector
        if vector.np is not None:
            runner = vector.Replay(db,codes,members,p)
    for position,d in enumerate(dates):
        if check and position%4==0:
            check()
        if d==cal["signals"][-1]:
            continue
        start = actual.index(d)+1
        window = actual[start:start+21]
        if runner is not None:
            row,chosen,control,fundamental,amounts,observations = runner.period(d,window,compact)
            orders[d] = chosen
            if paired:
                controls[d],accounting[d] = control,fundamental
            liquidity.update(amounts)
            for key,obs in observations.items():
                diagnostics[key].append(obs)
            history.append(row)
            continue
        current = at(d)
        snap = section(current,members,p,d,verbose=False)
        row = {k:snap[k] for k in fields}
        rows = snap["rows"]
        order = [(r["code"],r["score"]) for r in rows] if snap["valid"] else []
        orders[d] = order[:cfg.slots]
        if paired:
            controls[d] = blend._order(snap,"control")[:cfg.slots]
            accounting[d] = blend._order(snap,"fundamental")[:cfg.slots]
        row.update(codes=[k for k,_ in orders[d]],
                   ranking=[positions[r["code"]] if compact else r["code"] for r in rows],
                   control=[k for k,_ in controls.get(d,())],next=window[0] if window else None,ic=None)
        for entries in (orders,controls,accounting):
            for code,_ in entries.get(d,()):
                liquidity[d,code] = current.values["amount"][current.offset(d)+current.index[code]]
        if snap["valid"] and len(window)==21:
            endpoints = ForwardRanks(rows,current,d,window)
            for key in diagnostics:
                ranked = order if key=="blend" else sorted(
                    ((r["code"],r["points"][key]) for r in rows),key=lambda r:(-r[1],r[0]))
                obs = endpoints.observation(ranked)
                diagnostics[key].append(obs)
                if key=="blend":
                    row["ic"] = obs["ic"]
        history.append(row)
    # The source calendar has one signal per month. We omit its latest (possibly
    # incomplete) month above. A historical end date may still value a full
    # month even when its next open lies outside the user's backtest.
    for row in history:
        row["closedMonth"] = True
        if paired:
            row["fundamental"] = [k for k,_ in accounting[row["date"]]]
        if paired and row["valid"]:
            blend.mark_flat_controls(row,controls[row["date"]],accounting[row["date"]])
    traded = [r["date"] for r in history if r["valid"] and r["next"]]
    label = MARKETS[region] + " · " + BOARDS[region][p["board"]]
    result = dict(start=actual[0],end=actual[-1],dates=dates,snapshot=section(at(dates[-1]),members,p,dates[-1]),
                  periods=history,slots=cfg.slots,weights=weights,pool=label,fixed=False,region=region,
                  effective=len(traded),basis=p["basis"],coverage=p["coverage"],liquidity=p["liquidity"],
                  diagnostics={k:factor_lab.summarize(v) for k,v in diagnostics.items()},
                  control=None,fundamental=None,summary=None,names={k:v[0] for k,v in members.items()},
                  benchmark=index_name,requestedStart=p["start"],timing=p.get("timing"),lotMode=p.get("lotMode"))
    if compact:
        result["rankSymbols"] = codes
    if traded:
        if packed:
            result["leading"] = sum(row["date"]<traded[0] for row in history)
            result["start"] = traded[0]
            cfg = replace(cfg,start=traded[0])
        result.update(trade.execute(db,cfg,region,cal,members,liquidity,orders,controls,accounting,traded[0],check=check))
    return result


# Only cache numeric matrices, never a working connection or all exchanges' raw reports.
@lru_cache(maxsize=2)
def loaded(region, stamp, basis, revision):
    with closing(cache.connect(region)) as db:
        status = cache.read(db,"status")
        if not status.get("ready") or status["fetched"]!=stamp:
            raise ValueError("数据版本已切换，请刷新")
        cal = cache.read(db,"calendar")
        history = cache.read(db,"history")
        current = cache.read(db,"members")
        return price_columns(db,region,cal,current|history["archive"],current,history)


def run(obj, *, check=None):
    if check:
        check()
    if not isinstance(obj,dict) or obj.get("pool") not in ("cn","hk"):
        raise ValueError("请选择市场")
    region = obj["pool"]
    if not cache.FILES[region].is_file():
        raise ValueError("请先同步该市场的收盘数据")
    with closing(cache.connect(region)) as db:
        db.execute("BEGIN")
        status = cache.read(db,"status") or {}
        if not status.get("ready") or status.get("version") not in (1,cache.VERSION):
            raise ValueError("请等待市场数据完成同步")
        cal = cache.read(db,"calendar")
        p,cfg,dates = parse(obj,cal)
        history = cache.read(db,"history")
        current = cache.read(db,"members")
        members = current|history["archive"]
        stamp = status["fetched"]
        if "code" in p:
            return dict(detail=evidence(db,p,cal,members),fetched=stamp)
        if p.get("view")=="inputs":
            return dict(inputs=inputs(db,p,cal,members),fetched=stamp)
        keys = p["weights"].keys()
        if cal.get("format")==2:
            if cache.read(db,"symbols")!=sorted(members):
                raise ValueError("月度股票池与目录不一致")
            if p.get("view")!="screen":
                return dict(experiment(db,None,cal,members,p,cfg,dates,check=check),fetched=stamp)
            day = dates[-1]
            matrix = monthly.read(db,sorted(members),cal["through"],day,p)
            return dict(preview=True,fetched=stamp,region=region,weights=p["weights"],basis=p["basis"],
                        dates=[day],periods=[],fixed=False,liquidity=p["liquidity"],timing=p.get("timing"),lotMode=p.get("lotMode"),
                        names={k:v[0] for k,v in members.items()},snapshot=section(matrix,members,p,day))
        if p.get("view")=="screen":
            # Build only the last visible date. No execution paths, diagnostics or future returns.
            day = dates[-1]
            selected = {k:v for k,v in members.items() if p["board"]=="all" or board(k,v)==p["board"]}
            matrix = price_columns(db,region,cal,selected,current,history,only=day)
            add_finance(matrix,db,region,p["basis"],keys,only=day)
            return dict(preview=True,fetched=stamp,region=region,weights=p["weights"],basis=p["basis"],
                        dates=[day],periods=[],fixed=False,liquidity=p["liquidity"],
                        names={k:v[0] for k,v in selected.items()},snapshot=section(matrix,selected,p,day))
        revision = tuple(sorted(keys&FLOW)) if p["basis"]=="revised" else ()
        matrix = loaded(region,stamp,p["basis"],revision)
        try:
            add_finance(matrix,db,region,p["basis"],keys)
        except Exception:
            loaded.cache_clear()
            raise
        return dict(experiment(db,matrix,cal,members,p,cfg,dates,check=check),fetched=stamp)
