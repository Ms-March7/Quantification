"""Fixed-rule studies for a single security, separate from cross-sectional portfolios."""
from __future__ import annotations

import re
from math import fsum
from bisect import bisect_left
from dataclasses import replace

from . import matcher as m
from .indicators import MODELS, derive
from .performance import path_stats


def subject(data):
    fields = {"code", "model", "period", "start", "end", "capital", "commission", "minimum", "slip", "hold"}
    if not isinstance(data, dict) or not set(data) <= fields:
        raise ValueError("请核对单只证券回测参数")
    code, model = data.get("code"), data.get("model")
    if not isinstance(code, str) or not re.fullmatch("(?:[01356][0-9]{5}|920[0-9]{3}|[0-9]{5})", code):
        raise ValueError("请选择沪深北股票、ETF 或港股")
    if not isinstance(model, str) or model not in MODELS:
        raise ValueError("单只证券需要选择技术策略")
    period, start, end = (data.get(k, "") for k in ("period", "start", "end"))
    if not all(isinstance(x, str) for x in (period, start, end)):
        raise ValueError("请核对日期")
    period = period or "default"
    if period not in ("default", "1y", "3y", "5y", "all", "custom", "validation"):
        raise ValueError("未知模拟区间")
    if period != "custom" and (start or end):
        raise ValueError("仅自定义区间可以设置日期")
    m.check_options(period="custom" if period == "custom" else "default", start=start, end=end)
    overrides = {k: data[k] for k in ("capital", "commission", "minimum", "slip", "hold") if k in data}
    cfg = replace(m.CFG, model=model, **overrides)
    if period == "validation" and cfg != replace(m.CFG, model=model):
        raise ValueError("验证期沿用固定优选参数，调整参数请切换到历史模拟")
    if m.market_of(code) == "hk" and any(getattr(cfg, k) != getattr(m.CFG, k)
                                         for k in ("commission", "minimum", "slip")):
        raise ValueError("港股使用固定单边成本假设")
    if cfg.slip > 85:
        raise ValueError("单边滑点上限为 85 bp，另留 15 bp 做成本压力测试")
    return code, cfg, period, start, end


def run(data):
    code, cfg, period, start, end = subject(data)
    symbol = m.quotes.normalize(code)
    now = m.quotes.now()
    latest = m.cutoff(now, m.market_of(code))
    if start > latest or end > latest:
        raise ValueError("回测日期不能晚于最近收盘日")
    revision = m.DB.stat().st_mtime_ns if m.DB.is_file() else 0
    slot = int(now.timestamp()) // 300
    raw, source, warning, sessions, detail = m.study_history(
        symbol, latest, revision, slot, period, start, end or latest)
    if not raw:
        raise ValueError("暂无日线")
    if end and end <= raw[-1][0] and end < latest:
        warning = ""
    report = None
    if period == "validation":
        report = m._match(symbol, latest, revision, slot, "auto", "default", "", latest)
    return simulate(code, raw, cfg, period, start, end or latest,
                    source=source, warning=warning, sessions=sessions, report=report) | detail


def regimes(bars, offset, strategy, hold):
    """Assign each day's NAV change using the previous adjusted close only."""
    groups = {k: dict(days=0, strategy=0., hold=0.) for k in ("rise", "mixed", "fall")}
    levels = [b.c*b.factor for b in bars]
    if offset < 60:
        raise ValueError("市场状态需要至少 60 日预热")
    for i in range(offset, len(bars)):
        fast, slow = fsum(levels[i-20:i])/20, fsum(levels[i-60:i])/60
        # Protect an exactly flat market from binary round-off in the moving averages.
        low, high = min(levels[i-1], fast), max(levels[i-1], fast)
        state = "rise" if low > slow*(1+1e-10) else "fall" if high < slow*(1-1e-10) else "mixed"
        group = groups[state]
        group["days"] += 1
        j = i-offset
        for key, path in (("strategy", strategy), ("hold", hold)):
            nav = path["nav"]
            curr = nav[j] if j+1 < len(nav) else 1+path["total"]
            group[key] += curr - (nav[j-1] if j else 1.)
    return groups


def stability(code, bars, offset, cfg, gaps, strategy, hold, fixed):
    """Descriptive diagnostics never feed back into screening or candidate selection."""
    span = bars[offset-1:]
    n = len(span)-1
    parts, sensitivity = [], []
    def run(slice_, model, limit):
        return m.trial(code, slice_, model, gaps=gaps, max_hold=limit, cfg=cfg)
    if n >= 60:
        for i in range(3):
            # The leading bar supplies a signal only. Each segment has its own cash.
            portion = span[n*i//3:n*(i+1)//3+1]
            result = run(portion, cfg.model, cfg.hold)
            base = run(portion, None, cfg.hold)
            parts.append(dict(start=portion[1].date, end=portion[-1].date, days=len(portion)-1,
                              total=result["total"], hold=base["total"], drawdown=result["drawdown"],
                              closed=result["closed"]))
    if not fixed:
        for limit in sorted({5, 10, 20, 40, 0, cfg.hold}, key=lambda x: x or 999):
            item = strategy if limit == cfg.hold else run(span, cfg.model, limit)
            sensitivity.append(dict(limit=limit, total=item["total"], closed=item["closed"],
                                    drawdown=item["drawdown"], invested=item["invested"]))
    return dict(parts=parts, sensitivity=sensitivity, regimes=regimes(bars, offset, strategy, hold))


def simulate(code, raw, cfg, period, start, end, *, source="", warning="", sessions=(), report=None):
    market = m.market_of(code)
    clean, warning = m.closed_rows(raw, end, market, sessions, warning)
    last = clean[-1][0]
    basic = cfg.model in m.BASE_MODELS and len(clean) < m.MIN_BARS
    warmup = m.BASE_WARMUP if basic else m.WARMUP
    proof = None
    if period == "validation":
        row = next((r for r in report["rows"] if r["model"] == cfg.model), None)
        if not row or not row["selected"]:
            raise ValueError("该规则未入围固定初筛，不能作为验证期结果")
        warmup, start = report["warmup"], report["split"]
        proof = dict(passed=row["passed"], reasons=row["reasons"], outcome=row["outcome"],
                     split=start, trainingStart=report["start"])
    elif period in ("1y", "3y", "5y"):
        start = m.anniversary(last, int(period[0]))
    offset = max(warmup, bisect_left(clean, start, key=lambda r: r[0]) if start else 0)
    if period == "default":
        offset = max(offset, len(clean) - m.MAX_EVALUATION)
    if len(clean) - offset < 2:
        raise ValueError(f"可用 {len(clean)} 日，规则需 {warmup} 日预热，区间内还需至少 2 个交易日")
    bars = list(derive(clean).values())
    span = bars[offset-1:]
    days = [r.date for r in span[1:]]
    gaps = m.missing_opens(bars, offset, clean, sessions)

    def series(model):
        stats = m.trial(code, span, model, gaps=gaps, max_hold=cfg.hold,
                        details=True, cfg=cfg, ledger=True)
        values = [1.0] + stats["nav"]
        dates = [span[0].date] + days
        metrics = path_stats(values, dates)
        stats.update({k: metrics[k] for k in ("annual", "volatility", "sharpe", "peak", "trough")})
        stats["recovered"] = None
        if stats["drawdown"] > 0:
            peak = values[dates.index(metrics["peak"])]
            low = dates.index(metrics["trough"])
            stats["recovered"] = next((dates[i] for i in range(low+1, len(dates)) if values[i] >= peak), None)
        # Recompute sizing, minimum commissions and all fills at higher friction.
        stats.pop("stress")
        stress = m.trial(code, span, model, gaps=gaps, max_hold=cfg.hold,
                         cfg=replace(cfg, slip=cfg.slip + 15))
        stats["stressedTotal"] = stress["total"]
        return stats

    strategy, hold = series(cfg.model), series(None)
    if proof is not None:
        if (days != report["days"] or strategy["nav"] != row["test"]["nav"]
                or hold["nav"] != report["hold"]["nav"]):
            raise ValueError("行情已更新，请重新打开策略优选")
    return dict(code=code, market=market, model=cfg.model, period=period, source=source, warning=warning,
                count=len(clean), warmup=warmup, earliest=clean[warmup][0], latest=last,
                first=clean[0][0], requested=start, start=days[0], end=days[-1], days=days,
                proof=proof, gaps=len(gaps), signal=span[-1].signal(cfg.model),
                strategy=strategy, hold=hold, minEvaluation=m.MIN_EVALUATION,
                stability=stability(code, bars, offset, cfg, gaps, strategy, hold, proof is not None),
                settings={k: getattr(cfg, k) for k in ("capital", "commission", "minimum", "slip", "hold")})


def portfolio_checks(cfg, days):
    """Re-run the same portfolio rule from cash in each subperiod. No ranking by the final window."""
    from .experiments import compact
    if len(days) < 60:
        raise ValueError("分段检查至少需要 60 个交易日")
    split = len(days) * 7 // 10
    def sample(p):
        result, _ = compact(p)
        return {k: result[k] for k in ("start", "end", "total", "drawdown", "trades", "charges", "excess")}
    # If slippage was already near its ceiling, disclose the actual increment.
    bump = min(15, 100 - cfg.slip)
    return dict(first=sample(replace(cfg, end=days[split-1])),
                last=sample(replace(cfg, start=days[split])),
                stressed=sample(replace(cfg, slip=cfg.slip+bump)) if bump else None,
                extra=bump)
