"""Whole-market cross sections. Execution and IC calculations never determine eligibility."""
from __future__ import annotations

from array import array
from collections import Counter
from contextlib import closing
from dataclasses import fields
from datetime import date
from functools import lru_cache
from math import ceil, isfinite, nan, sqrt
from statistics import fmean

from . import blend, breadth_store as cache, breadth_facts as facts, breadth_trading as trade
from . import breadth_risk as risk, factor_lab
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
    presets = HK_PRESETS if hk else blend.PRESETS|{"trend":TREND}
    metrics = {k:v for k,v in blend.CATALOG.items() if not hk or k in HK_METRICS}
    if hk:
        for k,formula in (("pb","选股日的历史市净率，剔除零和负值。"),
                          ("pe","选股日的历史滚动市盈率，剔除零和负值。"),
                          ("current","已公告报告的流动比率。"),
                          ("roe","当期平均净资产收益率，按已匹配的累计报告，未年化。")):
            metrics[k] = dict(metrics[k],formula=formula)
        metrics["roe"] = dict(metrics["roe"],name="平均 ROE")
    return dict(boards=BOARDS[region],metrics=metrics,presets=presets,
                benchmark="恒生指数" if hk else "沪深 300",currency="港元" if hk else "元",
                defaults=dict(pool=region,board="all",basis="disclosed" if hk else "strict",
                              weights=presets["steady"]["weights"],coverage=40 if hk else 60,
                              slots=10,commission=2.5,minimum=5,slip=5,capital=1000000,
                              liquidity=200 if hk else 0))


def validate_params(p, spec):
    region = p["pool"]
    if not isinstance(p["board"],str) or p["board"] not in BOARDS[region]:
        raise ValueError("板块范围无效")
    if region=="hk" and p["basis"]!="disclosed":
        raise ValueError("港股仅支持按公告日匹配的探索回看")
    blend.validate_weights(p if region=="cn" else dict(p,basis="strict"))
    if not p["weights"].keys()<=spec["metrics"].keys():
        raise ValueError("所选市场不支持此因子")
    for k,(low,high) in RANGES.items():
        x = p[k]
        if (type(x) not in (int,float) or not low<=x<=high
                or k in ("slots","coverage","capital","liquidity") and type(x)!=int):
            raise ValueError("请检查持仓数、流动性、覆盖率及费用设置")


def parse(obj, cal):
    allowed = {"pool","board","basis","weights","start","end","on","code","view",*RANGES}
    if not isinstance(obj,dict) or not set(obj)<=allowed or obj.get("pool") not in ("cn","hk"):
        raise ValueError("请检查全市场选股参数")
    region = obj["pool"]
    spec = info(region)
    p = dict(spec["defaults"],start=cal["signals"][0],end=cal["through"]) | obj
    validate_params(p,spec)
    a,b = p["start"],p["end"]
    if (not all(type(s) is str and len(s)==10 and date.fromisoformat(s).isoformat()==s for s in (a,b))
            or not cal["signals"][0]<=a<b<=cal["through"]):
        raise ValueError("回测日期超出当前市场数据范围")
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
    r = max((r for r in records or () if r["notice"]<day),key=lambda r:r["end"],default=None)
    if r and (date.fromisoformat(day)-date.fromisoformat(r["end"])).days<=365:
        return r
    return None


def finance(region, record, day, price, keys, basis, ratios=None, *, detail=False):
    values,missing,extra = {},{},{"sources":[]}
    if region=="cn":
        if not record:
            return {},{k:"未匹配财报" for k in keys},extra
        account = blend.Accounts(record,day,price,basis)
        for k in keys:
            try:
                n = account.raw(k)
                if not isfinite(n):
                    raise ValueError("数值无效")
                values[k] = n
            except ValueError as e:
                missing[k] = str(e)
        if detail:
            extra.update(sources=account.sources(),cap=account.cap,ttm=account.ttm)
        elif basis=="revised":
            extra["later"] = any(s["later"] for s in account.sources())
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
                                     url=SITE+report["path"],period=report["kind"],values={})]
    return values,missing,extra


def fx_series(db, code, key, n):
    values = cache.read(db,("b" if key=="pb" else "e")+code)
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
    ratios = {k:fx_series(db,code,k,len(cal["signals"]))[i] for k in ("pe","pb")} if region=="hk" else {}
    extra = finance(region,record,day,bar[0] if bar else 0,p["weights"].keys() & FLOW,
                    p["basis"],ratios,detail=True)[2]
    return dict(extra,unit=members[code][2],board=BOARDS[region][board(code,members[code])],
                industry=members[code][3],meanAmount=bar[1] if bar else None)


def inputs(db, p, cal, members):
    """Batch an explicit export. The normal ranked screen never serializes thousands of reports."""
    region,day = p["pool"],p["on"]
    t = cal["signals"].index(day)
    keys = p["weights"].keys() & FLOW
    selected = [k for k,v in members.items() if p["board"]=="all" or board(k,v)==p["board"]]
    rows = {}
    for k,record in facts.grouped(db,region,selected):
        info = members[k]
        details = dict(board=BOARDS[region][board(k,info)],industry=info[3],unit=info[2])
        raw = db.execute("SELECT body FROM items WHERE key=?",("p"+k,)).fetchone()
        bar = cache.stock_frames(raw[0])[t] if raw else None
        if bar:
            details["meanAmount"] = bar[1]
            if keys:
                details.update(finance(region,record,day,bar[0],keys,p["basis"],detail=True)[2])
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
        self.blocked = bytearray(self.n)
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
            elif region=="hk":
                matrix.presence[i] = listed.get(code,"")<=d and (code in current or bool(frame))
            if region=="cn":
                # Display-only snapshot uses the roster. Never project it onto a past trade.
                matrix.risk[i] = (risk.marked(members[code][0]) if t==len(signals)-1 else
                                  risk.warned(periods,code,d))
            if not frame or code in matrix.unlisted:
                continue
            if only is None and (d not in path or abs(path[d][1]-frame[0])>.00051):
                raise ValueError("日线与选股收盘价不一致")
            cols["price"][i],cols["amount"][i] = frame[:2]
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
            if region=="cn" and t<len(signals)-1:
                matrix.presence[i] = bool(record and d in record["caps"])
            price = matrix.values["price"][i]
            if not keys or not matrix.presence[i] or not isfinite(price):
                continue
            values,issues,meta = finance(region,record,d,price,keys,basis,{k:v[t] for k,v in ratios.items()})
            matrix.fill(i,values,issues)
            if meta.get("later"):
                matrix.revised[i] = True
    matrix.membership_ready = True


def eligibility(code, price, amount, member, p, warned, tape, unlisted=False):
    if p["pool"]=="hk":
        if temporary(code,member[0]):
            return "临时柜台或股权"
        if unlisted:
            return "尚未上市"
        if not member[2]:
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
    eligible = total = revised = 0
    for i,k in enumerate(matrix.codes,first):
        if not matrix.presence[i] or p["board"]!="all" and board(k,members[k])!=p["board"]:
            continue
        total += 1
        price = cols["price"][i]
        reason = eligibility(k,price,cols["amount"][i],members[k],p,matrix.risk[i],k in matrix.tapes,k in matrix.unlisted)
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
    blend.cross_scores(rows,weights)
    required = max(p["slots"]+1,ceil(eligible*p["coverage"]/100))
    flat = len(rows)>1 and rows[0]["score"]==rows[-1]["score"]
    valid = len(rows)>=required and not flat
    if verbose:
        for row in rows:
            row["picked"] = valid and row["rank"]<=p["slots"]
            row.pop("control",None)
            row.pop("fundamental",None)
    return dict(date=day,review=day!=matrix.signals[-1],total=total,n=len(rows),rows=rows,
                excluded=excluded,adjusted=revised,eligible=eligible,reasons=dict(reasons),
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
        buckets = [[] for _ in range(5)]
        n = len(ranked)
        for j,(code,_) in enumerate(ranked):
            if code in self.tradable:
                buckets[(2*j+1)*5//(2*n)].append(self.future[code])
        ic = self.ic(ranked,self.tradable) if all(buckets) else None
        raw = ic if self.raw is self.tradable and all(buckets) else self.ic(ranked,self.raw)
        groups = [fmean(x) for x in buckets] if ic is not None else []
        return dict(date=self.day,entry=self.window[0],exit=self.window[-1],count=n,
                    n=len(self.tradable),ic=ic,rawIc=raw,groups=groups,
                    spread=groups[0]-groups[-1] if groups else None)


def experiment(db, matrix, cal, members, p, cfg, dates):
    if "on" in p:
        return dict(snapshot=section(matrix,members,p,p["on"]))
    weights,region = p["weights"],p["pool"]
    actual = [d for d in cal["days"] if cfg.start<=d<=cfg.end]
    history,orders,controls,accounting,liquidity = [],{},{},{},{}
    diagnostics = {k:[] for k in ("blend",*weights)}
    paired = bool(weights.keys()&FLOW and weights.keys()&blend.PRICE.keys())
    fields = ("date","total","eligible","required","n","valid","flat","adjusted","reasons")
    for d in dates:
        if d==matrix.signals[-1]:
            continue
        snap = section(matrix,members,p,d,verbose=False)
        start = actual.index(d)+1
        window = actual[start:start+21]
        row = {k:snap[k] for k in fields}
        rows = snap["rows"]
        order = [(r["code"],r["score"]) for r in rows] if snap["valid"] else []
        orders[d] = order[:cfg.slots]
        if paired:
            controls[d] = blend._order(snap,"control")[:cfg.slots]
            accounting[d] = blend._order(snap,"fundamental")[:cfg.slots]
        row.update(codes=[k for k,_ in orders[d]],ranking=[r["code"] for r in rows],
                   control=[k for k,_ in controls.get(d,())],next=window[0] if window else None,ic=None)
        for entries in (orders,controls,accounting):
            for code,_ in entries.get(d,()):
                liquidity[d,code] = matrix.values["amount"][matrix.offset(d)+matrix.index[code]]
        if snap["valid"] and len(window)==21:
            endpoints = ForwardRanks(rows,matrix,d,window)
            for key in diagnostics:
                ranked = order if key=="blend" else sorted(
                    ((r["code"],r["points"][key]) for r in rows),key=lambda r:(-r[1],r[0]))
                obs = endpoints.observation(ranked)
                diagnostics[key].append(obs)
                if key=="blend":
                    row["ic"] = obs["ic"]
        history.append(row)
    traded = [r["date"] for r in history if r["valid"] and r["next"]]
    label = MARKETS[region] + " · " + BOARDS[region][p["board"]]
    result = dict(start=actual[0],end=actual[-1],dates=dates,snapshot=section(matrix,members,p,dates[-1]),
                  periods=history,slots=cfg.slots,weights=weights,pool=label,fixed=False,region=region,
                  effective=len(traded),basis=p["basis"],coverage=p["coverage"],liquidity=p["liquidity"],
                  diagnostics={k:factor_lab.summarize(v) for k,v in diagnostics.items()},
                  control=None,fundamental=None,summary=None,names={k:v[0] for k,v in members.items()},
                  benchmark=info(region)["benchmark"])
    if traded:
        result.update(trade.execute(db,cfg,region,cal,members,liquidity,orders,controls,accounting,traded[0]))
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


def run(obj):
    if not isinstance(obj,dict) or obj.get("pool") not in ("cn","hk"):
        raise ValueError("请选择市场")
    region = obj["pool"]
    if not cache.FILES[region].is_file():
        raise ValueError("请先同步该市场的收盘数据")
    with closing(cache.connect(region)) as db:
        db.execute("BEGIN")
        status = cache.read(db,"status") or {}
        if not status.get("ready") or status.get("version")!=cache.VERSION:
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
        return dict(experiment(db,matrix,cal,members,p,cfg,dates),fetched=stamp)
