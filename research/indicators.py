"""日线候选模型。所有滚动量只访问当日或过去的可交易日，不读后复权文件。"""
from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from functools import lru_cache
from math import fsum
from typing import NamedTuple
from .classic import ADDITIONAL, Technical
from .codec import decode
from .market import connect, get, history_end, series_blob, universe

FIRST = "2022-09-01"
MODELS = {"confirm": "复合均线确认", "composite": "复合均线交叉", "band": "均线通道", "breakout": "五日突破", "cross": "双均线交叉", "fast": "收盘穿线", **ADDITIONAL}
FLOWS = {"pressure": "日线压力", "change": "当日涨跌", "clv": "区间位置"}


class Bar(NamedTuple):
    date: str
    o: float
    c: float
    h: float
    l: float
    ref: float
    hands: int
    amount: float | None
    turnover: float | None
    adjust: float
    factor: float
    ma5: float
    ma10: float
    band: str
    breakout: str
    cross: str
    fast: str
    composite: str
    confirm: str
    basis: float
    weighted: float
    activity: float
    pressure: float | None
    clv: float
    relative: float
    macd: str = ""
    rsi: str = ""
    kdj: str = ""
    cci: str = ""
    boll: str = ""
    donchian: str = ""
    dmi: str = ""
    obv: str = ""
    aroon: str = ""
    roc: str = ""
    trix: str = ""
    kama: str = ""
    supertrend: str = ""
    keltner: str = ""
    chandelier: str = ""
    nr7: str = ""
    mfi: str = ""
    cmf: str = ""
    force: str = ""
    emv: str = ""
    turtle: str = ""
    sar: str = ""
    elder: str = ""
    connors: str = ""
    mom63: str = ""
    multi: str = ""
    tsi: str = ""
    kst: str = ""
    williams: str = ""
    stochrsi: str = ""
    bias: str = ""
    streak: str = ""

    @property
    def change(self):
        return (self.c / self.ref - 1) * 100

    @property
    def vwap(self):
        if self.amount is None:
            return None
        return self.amount * 100 / self.hands if self.hands else self.c

    def signal(self, model):
        return getattr(self, model)

    def score(self, flow):
        return getattr(self, flow)


def activity(o, c, h, l, ref):
    """Independent implementation of the public price-based detector hypothesis.

    https://www.gupang.com/202401/66470.html . The output is dimensionless.
    """
    bottom = min(o,c) / l - 1
    top = h / max(o,c) - 1
    body = c / o - 1
    raw = max(bottom+top, c/ref-1, body+max(bottom,top), o/ref-1)
    return round(120*raw, 8)


def pressure(o,c,h,l,ref,avg):
    """Normalized proxy. Monetary net inflow and hidden orders are unobserved."""
    span = max(h,ref) - min(l,ref)
    if span < 1e-9:
        return 0.0
    mid = max(l,min(h,avg))
    raw = .55*(c-ref) + .35*(c-o) + .20*(c-mid)
    return round(100 * raw / (1.1*span), 8)


def flip(held, up, down):
    if not held and up:
        return True, "G"
    if held and down:
        return False, "S"
    return held, ""


def confirms(o,c,h,l,ref,prior_high,prior_low):
    """K-line confirmation hypothesis. Related public discussion, not a vendor algorithm.
    https://www.zhihu.com/tardis/bd/art/577196955 . Use explicit tolerance for tick equality.
    """
    eps = 1e-8
    body = c-o
    tail,wick = c-l,h-c
    if body>eps:
        rising = c>=prior_high-eps and (wick<body-eps or c>=1.02*ref-eps)
        falling = c<=.94*ref+eps
    elif body < -eps:
        rising = False
        falling = c<=prior_low+eps and (tail < -body-eps or c<=.98*ref+eps)
    else:
        rising = c>=1.02*ref-eps and (wick<tail-eps or c>=1.05*ref-eps)
        falling = c<=.98*ref+eps and (tail<wick-eps or c<=.95*ref+eps)
    return rising,falling


def derive(rows, *, technical=True):
    """Return an ordered day -> bar map. Adjust historical levels only at the ex date."""
    result = {}
    scaled = []
    highs, lows, vols = [], [], []
    channel = brk = confirmed = False
    prev_gap = None
    previous = None
    ma_delta = None
    factor = 1.0
    indicators = Technical() if technical else None
    for d,o,c,h,l,p,hands,amt,turn in rows:
        if previous and d <= previous.date:
            raise ValueError("non-increasing dates")
        adjust = previous.c/p if previous else 1.0
        factor *= adjust
        scaled.append(c*factor)
        n = len(scaled)
        m5 = fsum(scaled[-5:])/5/factor if n>=5 else 0
        m10 = fsum(scaled[-10:])/10/factor if n>=10 else 0
        band_event = break_event = cross = fast = ""
        if n>=10:
            channel, band_event = flip(channel,c>m10*1.03+1e-9,c<m10*.97-1e-9)
            diff = round(m5-m10,9)
            if ma_delta is not None:
                cross = "G" if ma_delta<=0<diff else "S" if ma_delta>=0>diff else ""
            ma_delta = diff
            if previous and previous.ma10:
                buy = previous.c<=previous.ma5+1e-9 and c>m5+1e-9
                sell = previous.c>=previous.ma10-1e-9 and c<m10-1e-9
                fast = "S" if sell else "G" if buy else ""
        weighted = (h+l+2*o+6*c)*.1
        basis = 0.0
        composite = confirm = ""
        if n>=27:
            basis = (fsum(scaled[-3:])/3 + fsum(scaled[-7:])/7 +
                     fsum(scaled[-13:])/13 + fsum(scaled[-27:])/27)*.25/factor
            gap = round(weighted-basis,9)
            if prev_gap is not None:
                composite = "G" if prev_gap<=0<gap else "S" if prev_gap>=0>gap else ""
                rising,falling = confirms(o,c,h,l,p,previous.h/adjust,previous.l/adjust)
                confirmed,confirm = flip(confirmed,gap>0 and rising,gap<0 and falling)
            prev_gap = gap
        if n>5:
            brk, break_event = flip(brk,c*factor>max(highs[-5:])+1e-9,c*factor<min(lows[-5:])-1e-9)
        v5 = sum(vols[-5:]) if n>5 else 0
        relative = 5*hands/v5 if v5 else 0.0
        score = activity(o,c,h,l,p)
        flow = None if amt is None else pressure(o,c,h,l,p,amt*100/hands if hands else c)
        clv = round(100*(2*c-h-l)/(h-l),8) if h>l else 0.0
        events = indicators.step(scaled,highs,lows,h*factor,l*factor,hands) if indicators else ()
        bar = Bar(d,o,c,h,l,p,hands,amt,turn,adjust,factor,m5,m10,band_event,break_event,cross,fast,
                  composite,confirm,basis,weighted,score,flow,clv,relative,*events)
        result[d] = previous = bar
        highs.append(h*factor)
        lows.append(l*factor)
        vols.append(hands)
    return result


@lru_cache(maxsize=240)
def series(code):
    if market.cache_info().currsize:
        panel = market()
        if code == "hs300":
            return panel.bench
        if code in panel.stocks:
            return panel.stocks[code]
    db = connect()
    try:
        end=history_end(db)
        return derive([row for row in get(db,code) if row[0]<=end])
    finally:
        db.close()


@lru_cache(maxsize=1)
def core_market():
    """The six core rules and cross-sectional strategies do not need the other 32 indicators."""
    return _load_market(technical=False)


@lru_cache(maxsize=1)
def market():
    """Full panel for strategy comparisons, extended rules and research tools."""
    # Do not retain two copies of the 150-stock universe after a full comparison.
    core_market.cache_clear()
    series.cache_clear()
    return _load_market(technical=True)


def panel_for(model=None):
    if model in ADDITIONAL or market.cache_info().currsize:
        return market()
    return core_market()


def _derive_blob(job):
    blob, end, technical = job
    return derive((r for r in decode(blob) if r[0] <= end), technical=technical)


def _calculate(inputs, end, technical):
    jobs = [(blob, end, technical) for blob in inputs.values()]
    # Only the full 38-rule comparison amortizes process startup. Workers receive
    # compressed daily data, never a live database connection or a user's settings.
    workers = min(4, (os.cpu_count() or 1)//2)
    script = getattr(sys.modules.get("__main__"), "__file__", "")
    if technical and workers > 1 and not getattr(sys, "frozen", False) and script and os.path.isfile(script):
        from concurrent.futures import ProcessPoolExecutor
        from multiprocessing import get_context
        try:
            with ProcessPoolExecutor(workers, mp_context=get_context("spawn")) as pool:
                return dict(zip(inputs, pool.map(_derive_blob, jobs)))
        except (OSError, RuntimeError):
            pass  # Environments without worker processes can run the same formulas locally.
    return dict(zip(inputs, map(_derive_blob, jobs)))


def _load_market(*, technical):
    universe_rows = universe()
    db = connect()
    try:
        db.execute("BEGIN")
        end = history_end(db)
        blobs = {code:series_blob(db,code) for code in ("hs300", *universe_rows)}
    finally:
        db.close()
    stocks = _calculate(blobs,end,technical)
    bench = stocks.pop("hs300")
    models = tuple(m for m in MODELS if technical or m not in ADDITIONAL)
    days = [d for d in bench if FIRST<=d<=end]
    if not days or days[0]!=FIRST or days[-1]!=end or len(universe_rows)!=150:
        raise ValueError("日期或股票池不完整，请检查本地数据")
    signals = {m:{d:[] for d in days} for m in models}
    for code, rows in stocks.items():
        for date, bar in rows.items():
            if date<FIRST or date>end:
                continue
            if date not in signals["band"]:
                raise ValueError(f"交易日历不一致 {code} {date}")
            for m in models:
                if getattr(bar,m)=="G":
                    signals[m][date].append((code,bar))
    return Market(days,bench,stocks,signals,{k:v["name"] for k,v in universe_rows.items()})


@dataclass(slots=True)
class Market:
    days: list
    bench: dict
    stocks: dict
    signals: dict
    names: dict
