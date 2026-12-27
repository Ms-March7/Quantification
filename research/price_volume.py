"""Daily price/volume measurements shared by portfolio formation and the IC study.

Amounts are in 10,000 CNY, volume in lots of 100 shares, turnover in percent.
The seven rules use six measurements. Relative volume is tested in both directions.
"""
from __future__ import annotations

from math import fsum, isfinite, log, sqrt


def _rule(name, metric, window, unit, formula, risk, *, low=False):
    return dict(name=name, metric=metric, window=window, unit=unit, formula=formula,
                risk=risk, low=low)


_VOL = "近 5 日的日均成交量 ÷ 此前 20 日的日均成交量，两个窗口不重叠。"
RULES = {
    "relvol": _rule("相对放量", "相对成交量", 25, "multiple", _VOL,
                   "突发消息也会放大成交量。原始成交手数受送转和股本变动影响。"),
    "quietvol": _rule("相对缩量", "相对成交量", 25, "multiple", _VOL,
                     "缩量可能伴随流动性下降。与相对放量使用同一指标，方向相反。", low=True),
    "pvlink": _rule("量价相关", "量价相关系数", 21, "correlation",
                   "近 20 日收益率与同日成交量对数变化的皮尔逊相关系数。量的变化需用到第 21 根日线。",
                   "极端行情会主导短窗口的相关系数。价格或量的变化没有波动时不参与排名。"),
    "volbias": _rule("涨跌量差", "涨跌量差", 20, "signed",
                    "近 20 日上涨日成交量减去下跌日成交量，再除以同期总成交量。平盘日只计入分母。",
                    "依据收盘涨跌归类整日成交量，无法据此识别主动买卖或交易者。"),
    "vwapedge": _rule("收盘强度", "收盘偏离均价", 5, "signed",
                     "每天算收盘价相对当日成交均价的涨跌幅，再取近 5 日算术平均。成交均价为成交额除以成交股数。",
                     "尾盘价格容易受集合竞价影响，次日开盘时偏离可能已收敛。"),
    "turn20": _rule("低换手", "日均换手率", 20, "percent",
                   "近 20 个交易日的日换手率算术平均，按行情源披露的换手率计算。",
                   "低换手可能偏向大盘股，也可能来自交易冷清。", low=True),
    "impact": _rule("低价格冲击", "每亿元价格变动", 20, "percent",
                   "每日收益率绝对值除以当日成交额（亿元），再取近 20 日均值。",
                   "这是 Amihud 非流动性指标的人民币版本，与市值相关，不能直接当作下单滑点。", low=True),
}


def correlation(xs, ys):
    n = len(xs)
    if n < 2 or n != len(ys):
        return None
    mx, my = fsum(xs)/n, fsum(ys)/n
    a, b = [x-mx for x in xs], [y-my for y in ys]
    ab = fsum(x*x for x in a) * fsum(y*y for y in b)
    if ab <= 0 or max(xs) == min(xs) or max(ys) == min(ys):
        return None
    value = fsum(x*y for x, y in zip(a, b)) / sqrt(ab)
    return max(-1., min(1., value))


def measure(model, rows):
    """Require every trading day in the window. Never forward-fill a halt."""
    n = RULES[model]["window"]
    if len(rows) != n or any(b.hands <= 0 or b.ref <= 0 or b.c <= 0 or
                            not isfinite(b.hands+b.c+b.ref) for b in rows):
        return None
    if model in ("relvol", "quietvol"):
        return 4 * fsum(b.hands for b in rows[-5:]) / fsum(b.hands for b in rows[:-5])
    if model == "pvlink":
        return correlation([b.c/b.ref-1 for b in rows[1:]],
                           [log(b.hands/a.hands) for a,b in zip(rows, rows[1:])])
    if model == "volbias":
        signed = fsum(b.hands*((b.c>b.ref)-(b.c<b.ref)) for b in rows)
        return signed / fsum(b.hands for b in rows)
    if model == "turn20":
        if any(b.turnover is None or not isfinite(b.turnover) or b.turnover < 0 for b in rows):
            return None
        return fsum(b.turnover for b in rows)/(100*n)
    if any(not isfinite(b.amount) or b.amount <= 0 for b in rows):
        return None
    if model == "vwapedge":
        # Allow for reporting precision in the original amount and volume.
        if any(not b.l-.03 <= b.vwap <= b.h+.03 for b in rows):
            return None
        return fsum(b.c/b.vwap-1 for b in rows)/n
    if model == "impact":
        return fsum(abs(b.c/b.ref-1) * 10000/b.amount for b in rows)/n
    raise ValueError("未知量价因子")
