"""Month-end allocation studies on a user-selected set of domestic exchange ETFs."""
from __future__ import annotations

import math
from bisect import bisect_left
from dataclasses import replace
from statistics import stdev

from . import instruments, matcher as m
from .indicators import derive
from .performance import path_stats

MAX_FUNDS = 16
METHODS = {
    "dual": "双动量", "relative": "相对动量", "scaled": "风险调整动量",
    "inverse": "波动率倒数", "equal": "月度等权",
}
MIN_RISK = .03
SHOCK = 15


def options(data):
    fields = {"codes", "period", "start", "end", "lookback", "slots",
              "capital", "commission", "minimum", "slip"}
    if not isinstance(data, dict) or not set(data) <= fields:
        raise ValueError("请检查 ETF 组合参数")
    codes = data.get("codes")
    funds = instruments.directory()["funds"]
    if (not isinstance(codes, list) or not 2 <= len(codes) <= MAX_FUNDS
            or not all(isinstance(k, str) and k in funds for k in codes)):
        raise ValueError(f"请选择目录中的 2 至 {MAX_FUNDS} 只沪深 ETF")
    if len(set(codes)) != len(codes):
        raise ValueError("组合中有重复基金")
    period = data.get("period", "all")
    start, end = data.get("start", ""), data.get("end", "")
    if period not in ("1y", "3y", "5y", "all", "custom"):
        raise ValueError("未知轮动区间")
    if not isinstance(start, str) or not isinstance(end, str):
        raise ValueError("请核对轮动起止日期")
    if period == "custom" and not end:
        raise ValueError("请选择结束日期")
    if period != "custom" and (start or end):
        raise ValueError("自定义日期仅用于自定义区间")
    m.check_options(period="custom" if period == "custom" else "default", start=start, end=end)
    window = data.get("lookback", 63)
    if type(window) is not int or window not in (21, 63, 126):
        raise ValueError("观察期可选 21、63 或 126 个交易日")
    costs = {k: data[k] for k in ("capital", "commission", "minimum", "slip") if k in data}
    cfg = replace(m.CFG, slots=data.get("slots", min(2, len(codes)-1)), **costs)
    if cfg.slots > len(codes):
        raise ValueError("轮动名额不能多于组合内基金数")
    if cfg.slip > 100-SHOCK:
        raise ValueError("单边滑点上限为 85 bp，另留 15 bp 做成本检验")
    return codes, period, start, end, window, cfg


def run(data):
    codes, period, start, end, window, cfg = options(data)
    now = m.quotes.now()
    latest = m.cutoff(now, "etf")
    if start > latest or end > latest:
        raise ValueError("区间不能晚于最近收盘日")
    revision = m.DB.stat().st_mtime_ns if m.DB.is_file() else 0
    sessions = [r[0] for r in m.tape._local("hs300", latest, revision)]
    until = end or latest
    histories, notes, sources = {}, [], {}
    for k in codes:
        try:
            raw, source, warning = m.tape.history(k, latest, revision)
            if not raw:
                raise ValueError("暂无日线")
            if end and end <= raw[-1][0] and end < latest:
                warning = ""
            clean, caution = m.closed_rows(raw, until, "etf", sessions, warning)
        except (OSError, LookupError, ArithmeticError, ValueError, TypeError) as exc:
            raise ValueError(f"{k} 未取得完整日线，请检查日期，重试或更换该基金") from exc
        histories[k] = clean
        sources[k] = source
        if caution:
            notes.append(k + " " + caution)
    result = study(histories, sessions, window, cfg, period, start)
    result["sources"] = sources
    result["warnings"] = notes + result["warnings"]
    return result


def weights(features, count):
    """All inputs end at the signal close. Cash takes any unused momentum slots."""
    n = len(features)
    momentum = [row[0] for row in features]
    risk = [max(row[1], MIN_RISK) for row in features]
    strength = [r / v for r, v in zip(momentum, risk)]
    # Resolve equal scores by exchange code, never by the order in the editor.
    def winners(scores, positive):
        ranks = sorted(range(n), key=lambda j: (-round(scores[j], 12), features[j][2]))
        selected = set(ranks[:count])
        return [1/count if i in selected and (not positive or momentum[i] > 1e-12)
                else 0. for i in range(n)]
    norm = math.fsum(1/v for v in risk)
    return dict(relative=winners(momentum, False), dual=winners(momentum, True),
                scaled=winners(strength, True), inverse=[(1/v)/norm for v in risk],
                equal=[1/n]*n)


def correlations(returns, first):
    """Only pairs with real prices on both ends of the daily interval count."""
    matrix = []
    for i, a in enumerate(returns):
        row = []
        for j in range(i):
            b = returns[j]
            pairs = [(x, y) for x, y in zip(a[first:], b[first:]) if x is not None and y is not None]
            n = len(pairs)
            value = None
            if n >= 20:
                u = math.fsum(x for x, _ in pairs)/n
                v = math.fsum(y for _, y in pairs)/n
                s = math.sqrt(math.fsum((x-u)**2 for x, _ in pairs) * math.fsum((y-v)**2 for _, y in pairs))
                if s > 1e-20:
                    value = max(-1., min(1., math.fsum((x-u)*(y-v) for x, y in pairs)/s))
            row.append([value, n])
        matrix.append(row)
    return matrix


def scheduled(codes, dates, raw, window, first):
    """Create a single calendar, ranking snapshot and execution policy for all accounts."""
    aligned, pairs = [], []
    for k in codes:
        series = derive(raw[k], technical=False)
        levels, daily = [], []
        previous = None
        for d in dates:
            bar = series.get(d)
            # Never carry a quote backwards. Dates start after all products exist.
            if not bar and not levels:
                raise ValueError(f"{k} 缺少起点行情")
            levels.append(bar.c * bar.factor if bar else levels[-1])
            daily.append(bar.c/bar.ref - 1 if bar and previous else None)
            previous = bar
        pairs.append(daily)
        aligned.append((series, levels))
    frames, plans = [], {}
    missed = [0]*len(codes)
    last = [0.]*len(codes)
    for i, d in enumerate(dates):
        bars = [series.get(d) for series, _ in aligned]
        for j, bar in enumerate(bars):
            if bar:
                last[j] = bar.c
            else:
                missed[j] += 1
        if i < first:
            continue
        frames.append((d, bars, last[:]))
        if d[:7] == dates[i-1][:7]:
            continue
        values = []
        for k, (series, levels) in zip(codes, aligned):
            span = levels[i-window-1:i]
            vol = stdev(b/a-1 for a, b in zip(span, span[1:])) * math.sqrt(252)
            values.append((span[-1]/span[0]-1, vol, k))
        missing = [k for k, (series, _) in zip(codes, aligned)
                   if dates[i-1] not in series or d not in series]
        plans[d] = dict(signal=dates[i-1], date=d, missing=missing, features=values)
    return frames, plans, missed, pairs


def trade(codes, cfg, d, bars, target, units, cash):
    """Sell first. Signals use no opening price. Size to the opening mark, in lots."""
    equity = cash + math.fsum(u*b.o for u, b in zip(units, bars))
    delta = [w*equity/b.o-u for u, b, w in zip(units, bars, target)]
    fills = []
    skipped = 0
    # A stable order also defines which purchase bears a residual cash shortfall.
    order = sorted(range(len(codes)), key=lambda j: codes[j])
    for side in ("sell", "buy"):
        for j in order:
            b, change = bars[j], delta[j]
            sign = 1 if side == "buy" else -1
            if sign * change <= 1e-8:
                continue
            count = int((sign*change+1e-8)/100)*100
            if sign < 0:
                count = units[j] if not target[j] else min(count, units[j])
            elif count:
                count = min(count, m.quantity(cash, b, "etf", cfg))
            if count <= 0:
                if sign > 0 and not units[j]:
                    skipped += 1
                continue
            value = b.o * count
            fee = m.charge(value, d, side, "etf", cfg)
            if sign < 0 and cash + value < fee:
                skipped += 1
                continue
            cash -= sign*value + fee
            units[j] += sign*count
            fills.append([codes[j], sign*count, b.o, fee])
    if cash < -1e-6 or min(units) < -1e-6:
        raise ArithmeticError("组合账本出现透支")
    return max(0., cash), fills, skipped


def account(codes, frames, plans, cfg, key, detailed=True):
    units = [0.]*len(codes)
    cash = float(cfg.capital)
    nav, log = [], []
    fees = traded = exposure = 0.
    skipped = fill_count = 0
    for d, bars, closes in frames:
        for j, b in enumerate(bars):
            if b:
                units[j] *= b.adjust
        plan = plans.get(d)
        if plan:
            target = plan["weights"][key]
            if plan["missing"]:
                fills = []
            else:
                cash, fills, n = trade(codes, cfg, d, bars, target, units, cash)
                skipped += n
                fees += math.fsum(row[3] for row in fills)
                traded += math.fsum(abs(row[1])*row[2] for row in fills)
                fill_count += len(fills)
            if detailed:
                log.append(dict(target=target, fills=fills, cash=cash))
        amounts = [u*c for u, c in zip(units, closes)]
        value = cash + math.fsum(amounts)
        nav.append(value/cfg.capital)
        exposure += 1 - cash/value
    if not detailed:
        return nav[-1]-1
    dates = [next(iter(plans.values()))["signal"]] + [d for d, _, _ in frames]
    result = path_stats([1.]+nav, dates)
    result.update(nav=nav, log=log, cash=cash, endValue=value, fees=fees, fills=fill_count,
                  exposure=exposure/len(nav), grossTraded=traded, unfilled=skipped,
                  amounts=amounts, units=units, weights=[a/value for a in amounts])
    return result


def split_check(codes, frames, plans, cfg):
    """Split on a scheduled open. Both accounts reuse only the earlier signal history."""
    if len(plans) < 12:
        return None
    cut = list(plans)[2*len(plans)//3]
    pivot = next(i for i, (d, _, _) in enumerate(frames) if d == cut)
    def phase(days):
        sub = {d: plans[d] for d, _, _ in days if d in plans}
        if not any(not p["missing"] for p in sub.values()):
            return None
        entries = {}
        for key in METHODS:
            result = account(codes, days, sub, cfg, key)
            entries[key] = {k: result[k] for k in ("total", "drawdown", "fills")}
        return dict(start=days[0][0], end=days[-1][0], count=len(sub), entries=entries)
    early, late = phase(frames[:pivot]), phase(frames[pivot:])
    return dict(early=early, late=late) if early and late else None


def study(histories, sessions, window, cfg, period="all", requested=""):
    codes = list(histories)
    first_dates = {k: v[0][0] for k, v in histories.items()}
    last_dates = {k: v[-1][0] for k, v in histories.items()}
    dates_by_code = [{r[0] for r in rows} for rows in histories.values()]
    common = set.intersection(*dates_by_code)
    if not common:
        raise ValueError("这些基金没有共同的交易日期，请更换基金或扩大区间")
    begin, end = min(common), min(last_dates.values())
    dates = sorted(d for d in set(sessions).union(*dates_by_code) if begin <= d <= end)
    if period in ("1y", "3y", "5y"):
        requested = m.anniversary(end, int(period[0]))
    lower = max(window+1, bisect_left(dates, requested))
    first = next((i for i in range(lower, len(dates)) if dates[i][:7] != dates[i-1][:7]), None)
    if first is None or len(dates)-first < 2:
        raise ValueError(f"共同历史 {len(dates)} 日，需先观察 {window} 日，再有跨月调仓和至少两天表现。请缩短观察期或扩大区间")
    frames, plans, missed, pairs = scheduled(codes, dates, histories, window, first)
    for plan in plans.values():
        plan["weights"] = weights(plan["features"], cfg.slots)
    skipped = sum(bool(p["missing"]) for p in plans.values())
    if skipped == len(plans):
        raise ValueError("所有调仓日都缺少成交所需行情，未计算组合收益")
    models = {}
    stressed = replace(cfg, slip=cfg.slip + SHOCK)
    for key, name in METHODS.items():
        result = account(codes, frames, plans, cfg, key)
        result.update(name=name, stressed=account(codes, frames, plans, stressed, key, detailed=False))
        models[key] = result
    notes = []
    if len(set(last_dates.values())) > 1:
        notes.append("各基金末日不同，已截到较早的截止日 " + end)
    if sum(missed):
        notes.append(f"有 {sum(missed)} 个基金交易日缺报，按前收估值。跳过 {skipped} 次调仓")
    if requested and requested < begin:
        notes.append("部分基金历史较短，起点受共同日期及观察期限制")
    if len(plans)-skipped < 12:
        notes.append("可用调仓不足 12 期，样本较短")
    reviews = [{k: v for k, v in p.items() if k != "weights"} for p in plans.values()]
    return dict(codes=codes, first=begin, firstDates=first_dates, lastDates=last_dates,
                start=dates[first], end=end, days=dates[first:], requested=requested,
                reviews=reviews, skipped=skipped, warnings=notes, models=models,
                segments=split_check(codes, frames, plans, cfg),
                missing=missed, correlations=correlations(pairs, first),
                settings=dict(lookback=window, slots=cfg.slots, period=period, capital=cfg.capital,
                              commission=cfg.commission, minimum=cfg.minimum, slip=cfg.slip))
