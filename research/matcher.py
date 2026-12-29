"""单一证券的固定规则比较。先用三段历史选出候选，再单独打开末段。"""
from __future__ import annotations

import datetime as dt
from bisect import bisect_left
from functools import lru_cache
from math import isfinite, prod
from statistics import median

from . import chart_history, quotes, tape
from .classic import GROUPS
from .indicators import MODELS, derive
from .market import DB
from .rules import Settings, block_reason, costs, shares_for

BASE_MODELS = (
    "confirm", "composite", "band", "breakout", "cross", "fast", "macd", "rsi",
    "kdj", "cci", "boll", "donchian", "dmi", "obv", "aroon", "roc", "trix",
    "kama", "supertrend", "keltner", "chandelier", "nr7", "mfi", "cmf", "force", "emv",
)
WARMUP = 200
BASE_WARMUP = 60
MIN_EVALUATION = 504
MIN_BARS = WARMUP + MIN_EVALUATION
MIN_ROLLING = 720
MAX_EVALUATION = 1200
MAX_PICKS = 3
MAX_DRAWDOWN = .30
CFG = Settings(filters="g", slots=1, hold=20)
STRESS = .0015
FAMILY = {model: group for group, keys in GROUPS.items() for model in keys}
FAMILY.update(confirm="先锋候选", composite="先锋候选")


def market_of(code):
    if len(code) == 5:
        return "hk"
    return "etf" if code[0] in "15" else "cn"


def charge(value, day, side, market, cfg=CFG):
    if market == "cn":
        return sum(costs(value, day, side, cfg))
    if market == "hk":
        # 港股按港元名义仓位与统一费用研究，不模拟逐只股票的每手股数。
        return value * (.002 + (cfg.slip - CFG.slip) / 10000)
    return max(cfg.minimum, value * cfg.commission / 10000) + value * cfg.slip / 10000


def quantity(cash, bar, market, cfg=CFG):
    if market == "cn":
        return shares_for(cash, bar.o, bar.date, cfg)
    if market == "hk":
        return cash / (bar.o * (1 + charge(1, bar.date, "buy", market, cfg)))
    lots = int(cash / (100 * bar.o))
    while lots > 0:
        value = lots * 100 * bar.o
        if value + charge(value, bar.date, "buy", market, cfg) <= cash:
            return lots * 100
        lots -= 1
    return 0


def trial(code, bars, model, *, gaps=(), details=False, max_hold=CFG.hold, cfg=CFG, ledger=False):
    """bars[0] 仅提供前一收盘信号。每段独立空仓起步，期末持仓只估值。"""
    market = market_of(code)
    initial = cash = peak = cfg.capital
    paid = entry_fee = entry_price = 0.
    drawdown = 0.
    qty = 0.
    exit_reason = ""
    entry = 0.
    entry_day = signal_day = exit_day = ""
    age = fills = blocked = invested = 0
    trades, path, returns = [], [], []
    years = []
    year_base = year_peak = initial
    year_drop = 0.
    year_start = 1
    hold = model is None
    for i in range(1, len(bars)):
        previous, b = bars[i-1], bars[i]
        event = "" if hold else previous.signal(model)
        if qty:
            qty *= b.adjust
            if not hold and not exit_reason:
                if event == "S" or (max_hold and age >= max_hold):
                    exit_reason = "S" if event == "S" else "到期"
                    exit_day = previous.date
            if exit_reason:
                if market == "cn" and block_reason(code, b.date, b, "sell"):
                    blocked += 1
                else:
                    gross = qty * b.o
                    exit_fee = charge(gross, b.date, "sell", market, cfg)
                    cash += gross - exit_fee
                    paid += exit_fee
                    fills += 1
                    returns.append(cash / entry - 1)
                    if details:
                        trades.append(dict(signal=signal_day, buy=entry_day, exitSignal=exit_day,
                                           sell=b.date, reason=exit_reason, net=returns[-1], days=age))
                        if ledger:
                            trades[-1].update(buyPrice=entry_price, sellPrice=b.o, fees=entry_fee+exit_fee)
                    qty, age, exit_reason = 0., 0, ""
        elif hold or event == "G":
            # 缺了一次预定开盘就放弃该次买入。持有基准则等到首次可成交。
            refused = (not hold and b.date in gaps) or (
                market == "cn" and block_reason(code, b.date, b, "buy"))
            qty = 0 if refused else quantity(cash, b, market, cfg)
            if qty:
                entry, entry_day, signal_day = cash, b.date, previous.date
                value = qty * b.o
                entry_price = b.o
                entry_fee = charge(value, b.date, "buy", market, cfg)
                paid += entry_fee
                cash -= value + entry_fee
                fills += 1
            else:
                blocked += 1
        if qty:
            age += 1
            invested += 1
        value = cash + qty * b.c
        peak = max(peak, value)
        drawdown = max(drawdown, 1 - value / peak)
        if details:
            path.append(round(value / initial, 6))
            # Use the previous year-end NAV as the next opening balance. Positions
            # carry over, and no hypothetical year-end trade or extra fee is added.
            year_peak = max(year_peak, value)
            year_drop = max(year_drop, 1 - value / year_peak)
            if i == len(bars)-1 or bars[i+1].date[:4] != b.date[:4]:
                years.append(dict(start=bars[year_start].date, end=b.date, days=i-year_start+1,
                                  total=value/year_base-1, drawdown=year_drop))
                year_base = year_peak = value
                year_drop = 0.
                year_start = i+1
    total = value / initial - 1
    best = max(0., max(returns, default=0.))
    # 验证段还把期末浮盈计入最大贡献，避免一笔尚未兑现的收益支撑整段表现。
    largest = max(best, value / entry - 1 if qty else 0.)
    result = dict(total=total, drawdown=drawdown, closed=len(returns),
                  wins=sum(x > 0 for x in returns), stress=(1 + total) * (1 - STRESS)**fills - 1,
                  best=best, withoutBest=(1 + total) / (1 + largest) - 1,
                  invested=invested / (len(bars) - 1),
                  blocked=blocked, open=bool(qty))
    if details:
        if qty and not hold:
            trades.append(dict(signal=signal_day, buy=entry_day, exitSignal=exit_day or None,
                               sell=None, reason="期末持仓", net=value / entry - 1, days=age))
            if ledger:
                trades[-1].update(buyPrice=entry_price, sellPrice=None, fees=entry_fee)
        result.update(trades=trades, nav=path, years=years)
        if ledger:
            result.update(fees=paid, fills=fills, endValue=value, daysHeld=age)
    return result


def screen(blocks):
    """开发段三个区间的顺序、门槛、同类限额均独立于末段。"""
    total = prod(1 + part["total"] for part in blocks) - 1
    positive = sum(part["total"] > 0 for part in blocks)
    closed = sum(part["closed"] for part in blocks)
    stress = prod(1 + part["stress"] for part in blocks) - 1
    without_best = (1 + total) / (1 + max(part["best"] for part in blocks)) - 1
    score = median(part["total"] - part["drawdown"] for part in blocks)
    reasons = []
    if closed < 8:
        reasons.append("初筛平仓少于 8 笔")
    if positive < 2:
        reasons.append("初筛盈利不足 2 段")
    if stress <= 0:
        reasons.append("初筛加费后未盈利")
    if without_best <= 0:
        reasons.append("扣除最佳一笔后未盈利")
    return dict(positive=positive, closed=closed, score=score, total=total, stress=stress,
                withoutBest=without_best, blocks=blocks, reasons=reasons)


def shortlist(code, segments, gaps, models=MODELS):
    rows = []
    for model in models:
        dev = screen([trial(code, segment, model, gaps=gaps) for segment in segments])
        rows.append(dict(model=model, family=FAMILY[model], dev=dev))
    rows.sort(key=lambda r: (bool(r["dev"]["reasons"]), -r["dev"]["score"], r["model"]))
    chosen = set()
    for row in rows:
        reasons = row["dev"]["reasons"]
        if not reasons:
            if row["family"] in chosen:
                reasons.append("同类已有更高分候选")
            elif len(chosen) >= MAX_PICKS:
                reasons.append("未进入初筛前三")
            else:
                chosen.add(row["family"])
        row["selected"] = not reasons
    return rows


def improves_drawdown(stat, hold):
    return (stat["drawdown"] <= .8 * hold["drawdown"] and
            stat["drawdown"] <= hold["drawdown"] - .02)


def outcome(stat, hold):
    """Explain an already validated row. Never rank or select by holdout performance."""
    lower = improves_drawdown(stat, hold)
    if stat["total"] > hold["total"]:
        return "both" if lower else "return"
    return "risk" if lower else "tie"


def validate(stat, hold):
    reasons = []
    if stat["closed"] < 3:
        reasons.append("验证期平仓少于 3 笔")
    if stat["wins"] < 2:
        reasons.append("验证期盈利少于 2 笔")
    if stat["stress"] <= 0:
        reasons.append("验证期加费后未盈利")
    if stat["total"] > 0 and stat["withoutBest"] <= 0:
        reasons.append("验证期收益集中，去掉最大单笔盈利后不再赚钱")
    if stat["drawdown"] > MAX_DRAWDOWN:
        reasons.append("验证期最大回撤超过 30%")
    if stat["total"] < hold["total"] and not improves_drawdown(stat, hold):
        reasons.append("未跑赢持有，回撤改善不足")
    return reasons


class SelectionError(ValueError):
    """可由用户修正的回测区间或规则选择错误。"""


def check_options(catalog="auto", period="default", start="", end=""):
    if catalog not in ("auto", "base", "all"):
        raise SelectionError("请选择扩展库或原版库")
    if period not in ("default", "3y", "5y", "all", "custom"):
        raise SelectionError("请选择有效的回测区间")
    try:
        if any(d and dt.date.fromisoformat(d).isoformat() != d for d in (start, end)):
            raise ValueError
    except (ValueError, TypeError):
        raise SelectionError("日期请使用 YYYY-MM-DD") from None
    if start and period not in ("default", "custom"):
        raise SelectionError("固定年数和自定义起点不能同时使用")
    if period == "custom" and not start:
        raise SelectionError("请选择开始日期")
    if start and end and start > end:
        raise SelectionError("开始日期不能晚于结束日期")


def anniversary(day, years):
    """自然年回看，左开右闭。2 月 29 日在平年锚定 2 月末。"""
    d = dt.date.fromisoformat(day)
    try:
        prior = d.replace(year=d.year-years)
    except ValueError:
        prior = d.replace(year=d.year-years, day=28)
    return (prior + dt.timedelta(days=1)).isoformat()


def rolling_check(code, bars, start, gaps, models, warning):
    """每轮只使用之前约一半长度的样本入围。三个验证窗连续且互不重叠。"""
    size = len(bars)-start
    if size < MIN_ROLLING:
        return []
    width = size//6
    train = size-3*width
    windows = []
    for i in range(3):
        left = start+i*width
        cut = left+train
        bounds = [left+j*train//3 for j in range(4)]
        segments = [bars[a-1:b] for a,b in zip(bounds,bounds[1:])]
        selected = shortlist(code, segments, gaps, models)
        test = bars[cut-1:cut+width]
        hold = trial(code, test, None)
        candidates, picked, stats = [], [], {}
        for row in selected:
            model = row["model"]
            s = trial(code, test, model, gaps=gaps)
            if row["selected"]:
                candidates.append(model)
                reasons = validate(s, hold)
                if i == 2 and warning:
                    reasons.append(warning)
                if not reasons:
                    picked.append(model)
            else:
                reasons = row["dev"]["reasons"]
            stats[model] = dict(total=s["total"], drawdown=s["drawdown"], closed=s["closed"],
                                reasons=reasons, outcome=outcome(s, hold) if model in picked else None)
        windows.append(dict(start=bars[left].date, trainEnd=bars[cut-1].date,
                            split=test[1].date, end=test[-1].date, days=width,
                            candidates=candidates, picked=picked, stats=stats,
                            hold=dict(total=hold["total"], drawdown=hold["drawdown"])))
    return windows


def closed_rows(raw, through, market, sessions, warning):
    clean = []
    for row in raw:
        day, o, c, h, l, ref, v, amt, turn = row
        if through and day > through:
            continue
        if (dt.date.fromisoformat(day).isoformat() != day or (clean and day <= clean[-1][0])
                or not all(isinstance(x,(int,float)) and isfinite(x) for x in (o, c, h, l, ref, v))
                or not 0 < l <= min(o, c) <= max(o, c) <= h or ref <= 0 or v < 0
                or amt is not None and (not isinstance(amt,(int,float)) or not isfinite(amt) or amt < 0)):
            raise ValueError("日线日期或价量异常，已停止比较")
        if v:
            clean.append(row)
    if not clean:
        raise ValueError("没有可用的已收盘日线")
    end = clean[-1][0]
    if through and (dt.date.fromisoformat(through) - dt.date.fromisoformat(end)).days > 7:
        warning = "最近日线已超过 7 天"
    if market != "hk" and any(end < d <= (through or end) for d in sessions):
        warning = "最近交易日缺行情或停牌"
    return clean, warning


def missing_opens(bars, start, clean, sessions):
    missing = sorted(set(sessions).difference(r[0] for r in clean))
    if not missing:
        return set()
    gaps = set()
    for a, b in zip(bars[start-1:], bars[start:]):
        i = bisect_left(missing, b.date)
        if i and missing[i-1] > a.date:
            gaps.add(b.date)
    return gaps


def evaluate(code, raw, *, source="", warning="", through=None, sessions=(),
             catalog="auto", period="default", start="", brief=False):
    """所有策略共享日期和预热期。回看起点只截取收益，指标仍由之前的已知历史预热。"""
    check_options(catalog, period, start, through)
    period = "custom" if start else period
    market = market_of(code)
    clean, warning = closed_rows(raw, through, market, sessions, warning)
    end = clean[-1][0]
    base = catalog == "base" or (catalog == "auto" and len(clean) < MIN_BARS)
    models = BASE_MODELS if base else tuple(MODELS)
    warmup = BASE_WARMUP if base else WARMUP
    if period in ("3y", "5y"):
        start = anniversary(end, int(period[0]))
    if period == "default":
        offset = max(0, len(clean)-MAX_EVALUATION)
    else:
        offset = bisect_left(clean, start, key=lambda row: row[0]) if start else 0
    offset = max(offset, min(warmup, len(clean)))
    use = len(clean)-offset
    result = dict(code=code, market=market, source=source, warning=warning, end=end,
                  first=clean[0][0], count=len(clean), minimum=warmup+MIN_EVALUATION, warmup=warmup,
                  models=len(models), limit=MAX_PICKS, rows=[], picked=[], candidates=[],
                  catalog="base" if base else "all", fallback=base and catalog == "auto",
                  period=period, requestedStart=start, available=use, minEvaluation=MIN_EVALUATION,
                  earliest=clean[warmup][0] if len(clean)>warmup else None,
                  rolling=[], minRolling=MIN_ROLLING)
    if use < MIN_EVALUATION:
        return dict(result, state="short")
    bars = list(derive(clean).values())
    start = offset
    length = use * 7 // 30
    cut = start + 3 * length
    # 一根前置日线提供上一收盘信号，每个收益日只出现一次。
    segments = [bars[a-1:a+length] for a in range(start, cut, length)]
    gaps = missing_opens(bars, start, clean, sessions)
    rows = shortlist(code, segments, gaps, models)
    candidates = [row["model"] for row in rows if row["selected"]]
    test = bars[cut-1:]
    hold = trial(code, test, None, details=not brief)
    summary = []
    for row in rows:
        if brief and not row["selected"]:
            continue
        stat = trial(code, test, row["model"], details=not brief, gaps=gaps)
        reasons = validate(stat, hold) if row["selected"] else []
        passed = row["selected"] and not reasons and not warning
        edge = outcome(stat, hold) if passed else None
        if brief:
            summary.append(dict(model=row["model"],reasons=reasons,passed=passed,outcome=edge,
                                total=stat["total"],drawdown=stat["drawdown"],closed=stat["closed"]))
            continue
        # 对长线规则单独复核只靠 S 退出的路径。初筛、验证和排名仍使用原来的 20 日上限。
        signal_only = trial(code, test, row["model"], gaps=gaps, max_hold=0)
        row.update(test=stat, reasons=reasons, passed=passed, outcome=edge,
                   signalOnly={k: signal_only[k] for k in ("total", "drawdown", "closed", "open")})
    if brief:
        picked = [s["model"] for s in summary if s["passed"]]
        reason = warning or ("" if picked else summary[0]["reasons"][0] if summary else "未通过初筛")
        return dict(result, rows=summary, candidates=candidates, picked=picked, reason=reason,
                    hold=hold["total"], holdDrawdown=hold["drawdown"], start=bars[start].date, split=bars[cut].date,
                    state="stale" if warning else "ok" if picked else "none")
    picked = [row["model"] for row in rows if row["passed"]]
    # 图表只使用验证段。前复权锚点只影响展示，不参与交易和筛选。
    candles = []
    for b in test[1:]:
        scale = 1 if market == "hk" else b.factor / test[-1].factor
        candles.append([*(round(x * scale, 6) for x in (b.o, b.c, b.h, b.l)), b.hands, round(b.change/100, 6)])
    windows = rolling_check(code, bars, start, gaps, models, warning)
    return dict(result, rows=rows, picked=picked, candidates=candidates, hold=hold, rolling=windows,
                candles=candles, maxDrawdown=MAX_DRAWDOWN, costShock=STRESS,
                days=[b.date for b in test[1:]], start=bars[start].date, split=bars[cut].date,
                periods=[[p[1].date, p[-1].date] for p in segments],
                state="stale" if warning else "ok" if picked else "none")


def cutoff(now, market):
    # 留给行情源落盘的时间，盘中永远不拼接最新价。
    close = dt.time(16, 20) if market == "hk" else dt.time(15, 10)
    return (now.date() - dt.timedelta(days=int(now.time() < close))).isoformat()


def hk_rows(symbol):
    return _hk_bars(tape.hk_research_history(symbol))


def _hk_bars(candles):
    previous = None
    rows = []
    for r in candles:
        rows.append([r["time"], r["o"], r["c"], r["h"], r["l"], previous or r["o"],
                     r["v"], r.get("a"), r.get("turn")])
        if r["v"]:
            previous = r["c"]
    return rows


@lru_cache(maxsize=4)
def _history(symbol, latest, revision, slot):
    if symbol.startswith("hk"):
        return hk_rows(symbol), "腾讯港股 · 后复权", "", ()
    raw, source, warning = tape.history(symbol[2:], latest, revision)
    sessions = [r[0] for r in tape._local("hs300", latest, revision)]
    return raw, source, warning, sessions


def study_history(symbol, latest, revision, slot, period, start, through):
    """Extend only a requested long study. Default screening and validation retain their sample."""
    hk = symbol.startswith("hk")
    if hk and period == "all":
        raw, source, warning, sessions = [], "", "", ()
    else:
        raw, source, warning, sessions = _history(symbol, latest, revision, slot)
        if not raw:
            raise SelectionError("暂无已收盘日线")
        requested = start
        if period in ("1y","3y","5y"):
            requested = anniversary(min(raw[-1][0],through),int(period[0]))
        if period != "all" and (not requested or sum(r[0]<requested and r[6]>0 for r in raw)>=WARMUP):
            return raw,source,warning,sessions,{}

    notes = []
    try:
        if hk:
            quote = tape.tape(symbol,"day","hfq",full=True)
            if quote.get("basis")!="hfq" or quote.get("code")!=symbol:
                raise ValueError("港股代码或复权口径不匹配")
            expanded = _hk_bars(quote["rows"])
            if raw and (not expanded or expanded[0][0]>raw[0][0] or expanded[-1][0]<raw[-1][0]):
                raise ValueError("港股日线覆盖范围缩短")
            raw, state, source = expanded, quote.get("history"), "腾讯港股 · 后复权"
        else:
            raw,state,early,_ = chart_history.mainland(symbol,raw,True)
            if early:
                source += " · 早期"+early
    except chart_history.ERRORS as exc:
        raise SelectionError("早期日线未能交叉核对，请重试或使用默认区间") from exc
    if state!="all" or not raw:
        raise SelectionError("早期日线未取全，请重试或使用默认区间")
    first = raw[0][0]
    if raw[0][5] is None:
        raw = raw[1:]
        notes.append("首日缺少参考价，预热从下一根日线开始")
    if not raw or raw[0][0]>through:
        raise SelectionError("所选截止日没有可用的收盘数据")
    missing = sum(r[0]<=through and r[6]>0 and r[7] is None for r in raw)
    if missing:
        notes.append(f"{missing} 日成交额暂缺，择时规则只用价格和成交量")
    days = chart_history.market_days(symbol)
    sessions = sorted(set(sessions).union(days))
    if not sessions or sessions[0]>raw[0][0]:
        notes.append("部分早期交易日历未覆盖，无法逐日核对停牌")
    if raw[0][0]<"2021-01-01":
        notes.append("早期交易成本按统一假设估算")
    return raw,source,warning,sessions,dict(historyStart=first,historyNote="。".join(notes))


@lru_cache(maxsize=6)
def _match(symbol, latest, revision, slot, catalog, period, start, through, brief=False):
    raw, source, warning, sessions, detail = study_history(symbol, latest, revision, slot, period, start, through)
    if not raw:
        raise ValueError("暂无日线")
    if through < raw[0][0]:
        raise SelectionError("结束日期早于可用日线，最早为 " + raw[0][0])
    if through < latest and through <= raw[-1][0]:
        warning = ""  # 当前尾部更新失败不影响已完整覆盖的历史区间。
    data = evaluate(symbol[2:], raw, source=source, warning=warning, through=through,
                    sessions=sessions, catalog=catalog, period=period, start=start, brief=brief)
    data.update(detail)
    data["latest"] = min(latest, raw[-1][0])
    return data


def match(code, *, catalog="auto", period="default", start="", end="", brief=False):
    check_options(catalog, period, start, end)
    symbol = quotes.normalize(code)
    now = quotes.now()
    latest = cutoff(now, market_of(symbol[2:]))
    if start and start > latest:
        raise SelectionError("开始日期不能晚于最近收盘日")
    if end and end > latest:
        raise SelectionError("结束日期不能晚于最近收盘日")
    revision = DB.stat().st_mtime_ns if DB.is_file() else 0
    return _match(symbol, latest, revision, int(now.timestamp()) // 300,
                  catalog, period, start, end or latest, brief)


def next_session(day, hk):
    """A moving-average alert requires the most recent completed local session."""
    clock = quotes.hongkong if hk else quotes
    date = dt.date.fromisoformat(day)
    for _ in range(31):
        date += dt.timedelta(days=1)
        if date.year not in clock.HOLIDAYS:
            return None
        at = dt.datetime.combine(date, dt.time(10), tzinfo=quotes.CN)
        if clock.session(at).startswith("常规"):
            return date.isoformat()
    return None


def closes(code):
    """Comparable end-of-day closes. Index points stay raw, stocks use continuous ratios."""
    from . import benchmarks
    now = quotes.now()
    if code in benchmarks.catalog():
        item = benchmarks.lookup(code)
        latest = cutoff(now,"hk" if item["mode"]=="hk" else "cn")
        if code=="sh000300" and DB.is_file():
            rows = tape._local("hs300",latest,DB.stat().st_mtime_ns)
            if rows and not tape.has_weekday(dt.date.fromisoformat(rows[-1][0]),dt.date.fromisoformat(latest)+dt.timedelta(days=1)):
                return dict(code=code,rows=[[r[0],r[2]] for r in rows],source="本地指数",warning="")
        chart=benchmarks.chart(code,"day")
        data=[[r["time"],r["c"]] for r in chart["rows"] if r["time"]<=latest]
        source,warning=chart["source"],chart.get("warning","")
    else:
        if not code.isascii() or not code.isdigit() or len(code) not in (5,6):
            raise ValueError("无效代码")
        symbol=quotes.normalize(code)
        latest=cutoff(now,market_of(code))
        raw,source,warning,_=_history(symbol,latest,DB.stat().st_mtime_ns if DB.is_file() else 0,
                                      int(now.timestamp())//300)
        data=[]
        previous=None
        factor=1.
        for day,_,close,_,_,ref,volume,*_ in raw:
            if day>latest or not volume:
                continue
            if previous is not None:
                factor*=previous/ref
            previous=close
            data.append([day,round(close*factor,8)])
    if len(data)<2 or any(not isfinite(c) or c<=0 for _,c in data):
        raise ValueError("收盘数据不足")
    result = dict(code=code,rows=data,source=source,warning=warning)
    if code.isdigit():
        result["nextSession"] = next_session(data[-1][0], len(code)==5)
    return result


def release():
    _match.cache_clear()
    _history.cache_clear()
