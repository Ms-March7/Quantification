"""Fixed-rule studies for a single security, separate from cross-sectional portfolios."""
from __future__ import annotations

import re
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
    if not isinstance(code, str) or not re.fullmatch("(?:[01356][0-9]{5}|[0-9]{5})", code):
        raise ValueError("请选择沪深股票、ETF 或港股")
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
    raw, source, warning, sessions = m._history(symbol, latest, revision, slot)
    if not raw:
        raise ValueError("暂无日线")
    if end and end <= raw[-1][0] and end < latest:
        warning = ""
    report = None
    if period == "validation":
        report = m._match(symbol, latest, revision, slot, "auto", "default", "", latest)
    return simulate(code, raw, cfg, period, start, end or latest,
                    source=source, warning=warning, sessions=sessions, report=report)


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
