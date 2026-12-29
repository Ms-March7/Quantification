"""Monthly cross-sectional diagnostics. No sector neutralisation, fitting or live orders."""
from __future__ import annotations

from dataclasses import replace
from functools import lru_cache
from math import fsum, isfinite
from statistics import fmean, stdev

from . import factors
from .indicators import FIRST, panel_for
from .market import history_end
from .price_volume import RULES, correlation
from .rules import SCOPES, Settings, block_reason

HORIZONS = (1, 5, 10, 20, 60)
MIN_STOCKS = 20


def midranks(values):
    """Spearman average ranks. A code tie-break used for orders must not create IC."""
    order = sorted(range(len(values)), key=values.__getitem__)
    ranks = [0.] * len(values)
    start = 0
    while start < len(order):
        end = start + 1
        while end < len(order) and values[order[end]] == values[order[start]]:
            end += 1
        for idx in order[start:end]:
            ranks[idx] = (start + 1 + end)/2
        start = end
    return ranks


def forward(bars, code, entry, exit_day):
    """Gross adjusted open-to-open observation. Neither roll an exit nor replace a name."""
    first, last = bars.get(entry), bars.get(exit_day)
    reason = block_reason(code, entry, first, "buy") or block_reason(code, exit_day, last, "sell")
    if not first or not last or not all(isfinite(x) and x > 0 for x in (first.o, last.o, first.factor, last.factor)):
        return None, reason or "缺有效开盘价"
    return last.o*last.factor/(first.o*first.factor)-1, reason


def observations(panel, ranked, entry, exit_day):
    # Bucket at formation, before observing whether entry and exit were possible.
    for i, (code, value) in enumerate(ranked):
        # Centre each observation in its percentile interval. Opposite orderings
        # then mirror the extreme groups even when n is not divisible by five.
        group = (2*i+1)*5//(2*len(ranked))
        future, reason = forward(panel.stocks[code], code, entry, exit_day) if exit_day else (None, "")
        yield code, value, group, future, reason


def group_edges(n):
    # Preserve the midpoint convention in observations() for singleton scores.
    return [0,*((2*n*j+4)//10 for j in range(1,5)),n]


def split_ties(scores,edges):
    n = len(scores)
    # A tie wholly inside a group needs no special handling. Only the four
    # boundaries can split a block, even for a universe of several thousand.
    last = 0
    for j in edges[1:-1]:
        if not 0<j<n or j<last or scores[j-1]!=scores[j]:
            continue
        left,right = j-1,j+1
        while left>0 and scores[left-1]==scores[j]:
            left -= 1
        while right<n and scores[right]==scores[j]:
            right += 1
        last = right
        yield left,right


def quintiles(scores,observations):
    """Portfolio means for five pre-formed groups, neutral to code order within ties.

    Inputs are already ranked, best first. A tied score occupying k slots
    assigns each name 1/k of each slot, including slots whose price will be
    unavailable. Remove unobservable weights only after forming the groups.
    """
    values = [v if v is not None and isfinite(v) else 0. for v in observations]
    weights = [float(v is not None and isfinite(v)) for v in observations]
    return grouped_returns(scores,values,weights)


def grouped_returns(scores,values,weights):
    """Pre-masked quintiles. Values and weights are disposable lists in descending score order."""
    n = len(scores)
    if n!=len(values) or n!=len(weights):
        raise ValueError("因子分数与远期观测数不一致")
    if n<5:
        return []
    edges = group_edges(n)
    for left,right in split_ties(scores,edges):
        width = right-left
        values[left:right] = [fsum(values[left:right])/width]*width
        weights[left:right] = [fsum(weights[left:right])/width]*width
    groups = []
    for start,end in zip(edges,edges[1:]):
        size = fsum(weights[start:end])
        if not size:
            return []
        groups.append(fsum(values[start:end])/size)
    return groups


def period(panel, model, date, ranked, entry, exit_day):
    scores,observed = [],[]
    x, y, raw_x, raw_y = [], [], [], []
    direction = 1 if model=="blend" else (-1 if RULES[model]["low"] else 1)
    for _, value, _, future, reason in observations(panel, ranked, entry, exit_day):
        scores.append(round(value,12))
        observed.append(future if not reason else None)
        if future is not None:
            raw_x.append(direction*round(value, 12))
            raw_y.append(round(future, 12))
        if future is not None and not reason:
            x.append(direction*round(value, 12))
            y.append(round(future, 12))
    # Keep identical samples for both the group means and IC summaries.
    groups = quintiles(scores,observed) if len(y)>=MIN_STOCKS else []
    ic = correlation(midranks(x),midranks(y)) if groups else None
    raw_ic = correlation(midranks(raw_x), midranks(raw_y)) if len(raw_y) >= MIN_STOCKS else None
    if ic is None:
        groups = []
    return dict(date=date, entry=entry, exit=exit_day, count=len(ranked), n=len(y),
                noQuote=len(ranked)-len(raw_y),blocked=len(raw_y)-len(y),
                ic=ic, rawIc=raw_ic, groups=groups, spread=groups[0]-groups[-1] if groups else None)


def summarize(periods):
    valid = [row for row in periods if row["ic"] is not None]
    raw = [row["rawIc"] for row in periods if row["rawIc"] is not None]
    values = [row["ic"] for row in valid]
    matched = [row["rawIc"] for row in valid if row["rawIc"] is not None]
    avg = fmean(values) if values else None
    deviation = stdev(values) if len(values) > 1 else None
    groups = [fmean(g) for g in zip(*(r["groups"] for r in valid))]
    return dict(months=len(valid), ic=avg, rawIc=fmean(raw) if raw else None, rawMonths=len(raw),
                sameMonthsRawIc=fmean(matched) if matched and len(matched)==len(valid) else None,
                ir=avg/deviation if deviation and deviation>1e-12 else None,
                win=fmean(v>0 for v in values) if values else None, groups=groups,
                spread=groups[0]-groups[-1] if groups else None,
                n=sum(r["n"] for r in periods), total=sum(r["count"] for r in periods),
                used=sum(r["n"] for r in valid),
                noQuote=sum(r.get("noQuote",0) for r in periods),
                blocked=sum(r.get("blocked",0) for r in periods),
                skipped=len(periods)-len(valid))


def study(panel, table, model, start, end):
    pos = {d:i for i,d in enumerate(panel.days)}
    signals = [d for d in table if start <= d <= end]
    curves = {}
    for h in HORIZONS:
        rows = []
        for d in signals:
            i = pos[d]+1
            if i+h >= len(panel.days) or panel.days[i+h] > end:
                continue
            rows.append(period(panel, model, d, table[d], panel.days[i], panel.days[i+h]))
        summary = summarize(rows)
        summary.update(horizon=h, pending=len(signals)-len(rows))
        curves[h] = (summary, rows)
    return curves


@lru_cache(maxsize=8)
def _curves(model, scope, start, end):
    return study(panel_for(model), factors.rankings(model, scope), model, start, end)


def snapshot(panel, table, model, scope, date, horizon, end):
    review = date in table
    if review:
        ranked = table[date]
    else:
        dates = list(panel.bench)
        window = factors.window_for(model, dates, dates.index(date), {})
        ranked = factors.rank_at(panel, model, scope, date, window)
    i = panel.days.index(date)+1
    entry = panel.days[i] if review and i < len(panel.days) and panel.days[i] <= end else None
    exit_day = panel.days[i+horizon] if entry and i+horizon < len(panel.days) and panel.days[i+horizon] <= end else None
    rows = []
    for code, score, group, value, reason in observations(panel, ranked, entry, exit_day):
        bar = panel.stocks[code][date]
        rows.append(dict(code=code, rank=len(rows)+1, score=score, group=group+1, close=bar.c,
                         change=bar.change, amount=bar.amount, turnover=bar.turnover,
                         forward=None if reason else value, reason=reason))
    edges = group_edges(len(rows))
    for left,right in split_ties([round(r["score"],12) for r in rows],edges):
        fractions = {str(i): (min(right,b)-max(left,a))/(right-left)
                     for i,(a,b) in enumerate(zip(edges,edges[1:]),1)
                     if max(left,a)<min(right,b)}
        for row in rows[left:right]:
            row.update(group=None,groupWeights=fractions)
    return dict(date=date, review=review, entry=entry, exit=exit_day, rows=rows)


def analyze(model="relvol", scope="all", start=FIRST, end=None, horizon="5", on=None):
    if model not in RULES or scope not in SCOPES or horizon not in tuple(map(str, HORIZONS)):
        raise ValueError("请选择有效的量价因子、股票池和观察期")
    end = history_end() if end is None else end
    Settings(model=model, scope=scope, start=start, end=end)
    panel = panel_for(model)
    days = [d for d in panel.days if start <= d <= end]
    if not days or end > panel.days[-1]:
        raise ValueError("所选区间没有完整交易日历")
    date = days[-1] if on is None else on
    if date not in days:
        raise ValueError("截面日期应在所选区间内，且须为交易日")
    horizon = int(horizon)
    curves = _curves(model, scope, start, end)
    summary, periods = curves[horizon]
    snap = snapshot(panel, factors.rankings(model, scope), model, scope, date, horizon, end)
    # Compare the last 12 completed observations to the earlier history. Discard
    # earlier labels crossing the boundary, especially for 60-session returns.
    split = None
    if len(periods) >= 24:
        cutoff = periods[-12]["date"]
        older = [r for r in periods[:-12] if r["exit"] <= cutoff]
        split = dict(date=cutoff, prior=summarize(older), recent=summarize(periods[-12:]),
                     crossed=len(periods)-12-len(older))
    return dict(model=model, scope=scope, start=start, end=end, asOf=days[-1],
                horizons=[v[0] for v in curves.values()], summary=summary, periods=periods,
                split=split, snapshot=snap, minimum=MIN_STOCKS)

def pools(cfg, horizon):
    """Use exactly the same monthly portfolio as the order ledger, including all costs."""
    from .experiments import compact, equal_hold
    if cfg.model not in RULES or type(horizon) is not int or horizon not in HORIZONS:
        raise ValueError("请检查量价策略和观察期")
    days = [d for d in panel_for(cfg.model).days if cfg.start <= d <= cfg.end]
    if len(days) < 2:
        raise ValueError("组合对照至少需要两个交易日")
    groups = []
    for scope in SCOPES:
        curves = _curves(cfg.model, scope, cfg.start, cfg.end)
        summary = curves[horizon][0]
        params = replace(cfg, scope=scope)
        stats, _ = compact(params)
        _, equal = equal_hold(scope,cfg.start,cfg.end)
        portfolio = {k:stats[k] for k in ("total","drawdown","charges","trades","peakWeight")}
        portfolio.update(equal=equal["total"], excess=stats["total"]-equal["total"],
                         reviews=stats["counts"]["reviews"])
        groups.append(dict(scope=scope,summary=summary,horizons=[v[0] for v in curves.values()],
                           portfolio=portfolio))
    return groups
