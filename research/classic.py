"""Sequential technical indicators on a split-consistent price series.

All rolling highs/lows for breakouts stop before the current bar. Indicator
thresholds and state transitions are research choices, described in docs/method.md.
"""
from __future__ import annotations

from math import fsum, sqrt

from .extended import Extended, FAMILIES, NAMES
from . import approaches

ADDITIONAL = {
    "macd": "MACD 交叉", "rsi": "RSI 回升", "kdj": "KDJ 交叉",
    "cci": "CCI 回归", "boll": "布林带回归", "donchian": "唐奇安突破",
    "dmi": "DMI 趋势", "obv": "OBV 量价突破",
    **NAMES, **approaches.NAMES,
}
GROUPS = {
    "趋势跟随": ("cross", "fast", "macd", "dmi"),
    "通道量价": ("band", "breakout", "donchian", "obv"),
    "震荡反转": ("rsi", "kdj", "cci", "boll"),
    **FAMILIES, **approaches.FAMILIES,
}
EPS = 1e-9


def cross(previous, current, up=0, down=0):
    if previous is not None:
        if previous <= up+EPS and current > up+EPS:
            return "G"
        if previous >= down-EPS and current < down-EPS:
            return "S"
    return ""


class Technical:
    """One instance per instrument. Values need no future prices or volume."""

    def __init__(self):
        self.ema12 = self.ema26 = self.dif = self.dea = self.macd = 0.
        self.gain = self.loss = self.tr = self.pos = self.neg = self.dx = 0.
        self.rsi = self.adx = self.pdi = self.mdi = self.atr = None
        self.k = self.d_line = 50.
        self.j = self.cci = self.boll_up = self.boll_low = self.ma20 = None
        self.dc_high = self.dc_low = self.obv_mean = None
        self.typical = []
        self.obv = 0
        self.volumes = []
        self.active = set()
        self.extended = Extended()
        self.approaches = approaches.Approaches()

    def turn(self, name, start, stop):
        if name in self.active:
            if stop:
                self.active.remove(name)
                return "S"
        elif start:
            self.active.add(name)
            return "G"
        return ""

    def step(self, closes, highs, lows, h, l, hands):
        """closes includes today's adjusted close. highs and lows end yesterday."""
        i, c = len(closes)-1, closes[-1]
        macd = rsi = kdj = cci = boll = donchian = dmi = obv = ""
        if not i:
            self.ema12 = self.ema26 = c
        gap = self.dif-self.dea
        self.ema12 += (c-self.ema12)*2/13
        self.ema26 += (c-self.ema26)*2/27
        self.dif = self.ema12-self.ema26
        self.dea += .2*(self.dif-self.dea)
        self.macd = 2*(self.dif-self.dea)
        if i >= 33:
            macd = cross(gap, self.dif-self.dea)

        if i:
            prev = closes[-2]
            delta = c-prev
            if abs(delta) > EPS:
                self.obv += hands if delta > 0 else -hands
            up, down = h-highs[-1], lows[-1]-l
            f = 13/14 if i > 14 else 1.
            self.gain = self.gain*f+max(0., delta)
            self.loss = self.loss*f+max(0., -delta)
            self.tr = self.tr*f+(max(h,prev)-min(l,prev))
            self.pos = self.pos*f+(up if up>down and up>0 else 0.)
            self.neg = self.neg*f+(down if down>up and down>0 else 0.)
            if i >= 14:
                prior = self.rsi
                change = self.gain+self.loss
                self.rsi = 100*self.gain/change if change else 50.
                rsi = cross(prior, self.rsi, 30., 70.)
                self.atr = self.tr/14
                self.pdi = 100*self.pos/self.tr if self.tr else 0.
                self.mdi = 100*self.neg/self.tr if self.tr else 0.
                dm = self.pos+self.neg
                dx = 100*abs(self.pos-self.neg)/dm if dm else 0.
                self.dx = self.dx*(13/14 if i>27 else 1.)+dx
                if i >= 27:
                    self.adx = self.dx/14
                    dmi = self.turn("dmi", self.adx>=25 and self.pdi>self.mdi+EPS,
                                    self.adx<20 or self.pdi<self.mdi-EPS)

        if i >= 8:
            high, low = max(h,max(highs[-8:])), min(l,min(lows[-8:]))
            rsv = 100*(c-low)/(high-low) if high > low else 50.
            old = self.k-self.d_line
            self.k = (2*self.k+rsv)/3
            self.d_line = (2*self.d_line+self.k)/3
            self.j = 3*self.k-2*self.d_line
            if i >= 9:
                kdj = cross(old, self.k-self.d_line)

        typical = (c+h+l)/3
        self.typical.append(typical)
        self.volumes.append(self.obv)
        if i >= 19:
            prices, means = closes[-20:], self.typical[-20:]
            mid = fsum(prices)/20
            sd = sqrt(fsum((p-mid)**2 for p in prices)/20)
            self.ma20, self.boll_up = mid, mid+2*sd
            lower = mid-2*sd
            if i >= 20:
                boll = self.turn("boll", closes[-2]<=self.boll_low+EPS and lower+EPS<c<mid-EPS,
                                      c>=mid-EPS or c<lower-EPS)
            self.boll_low = lower
            tp = fsum(means)/20
            dev = fsum(abs(x-tp) for x in means)
            prior = self.cci
            self.cci = (typical-tp)/(.015*dev/20) if dev>1e-10 else 0.
            cci = cross(prior, self.cci, -100., 100.)
            self.obv_mean = sum(self.volumes[-20:])/20
            if i >= 20:
                self.dc_high, self.dc_low = max(highs[-20:]), min(lows[-10:])
                donchian = self.turn("donchian", c>self.dc_high+EPS, c<self.dc_low-EPS)
                obv = self.turn("obv", self.obv>max(self.volumes[-21:-1]) and c>mid+EPS,
                                self.obv<self.obv_mean)
        extra = self.extended.step(closes, highs, lows, h, l, hands, self.ma20, self.turn, cross)
        more = self.approaches.step(closes, highs, lows, h, l, self.macd, self.rsi, self.turn, cross)
        return macd, rsi, kdj, cci, boll, donchian, dmi, obv, *extra, *more
