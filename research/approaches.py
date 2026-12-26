"""名家方法、时序动量和短线反转的日线多头实现。原始出处和改动见 docs/method.md。"""
from __future__ import annotations

from collections import deque
from math import fsum

from .extended import wilder

NAMES = {
    "turtle": "海龟突破 55", "sar": "威尔德 SAR", "elder": "埃尔德脉冲", "connors": "康纳斯 RSI(2)",
    "mom63": "季度动量", "multi": "多周期动量", "tsi": "真实强度 TSI", "kst": "普林格 KST",
    "williams": "威廉 %R 回升", "stochrsi": "随机 RSI 回升", "bias": "乖离率回归", "streak": "连跌企稳",
}
FAMILIES = {
    "名家方法": ("turtle", "sar", "elder", "connors"),
    "时序动量": ("mom63", "multi", "tsi", "kst"),
    "短线反转": ("williams", "stochrsi", "bias", "streak"),
}
EPS = 1e-9
KST_PERIODS = (10, 15, 20, 30)
KST_SMOOTH = (10, 10, 10, 15)


class Approaches:
    """状态仅用于一只证券。传入价格均按截至当日的同一复权尺度计算。"""

    def __init__(self):
        self.high55 = self.low20 = self.sar = self.rsi2 = self.ma200 = None
        self.ema13 = self.hist = self.gain2 = self.loss2 = 0.
        self.rising, self.extreme, self.af = False, 0., .02
        self.mom21 = self.mom63 = self.mom126 = self.tsi = self.kst = self.signal = None
        self.delta25 = self.abs25 = self.delta13 = self.abs13 = 0.
        self.parts = [deque(maxlen=n) for n in KST_SMOOTH]
        self.recent = deque(maxlen=9)
        self.rsis = deque(maxlen=14)
        self.williams = self.stoch = self.bias = self.floor5 = None
        self.down = 0

    def parabolic(self, i, closes, highs, lows, h, l):
        if i == 1:
            self.rising = closes[-1] >= closes[-2]
            top, bottom = max(h, highs[-1]), min(l, lows[-1])
            self.sar, self.extreme = (bottom, top) if self.rising else (top, bottom)
            return ""
        level = self.sar + self.af * (self.extreme - self.sar)
        if self.rising:
            self.sar = min(level, lows[-1], lows[-2])
            reverse, extend, point = l < self.sar-EPS, h > self.extreme+EPS, h
        else:
            self.sar = max(level, highs[-1], highs[-2])
            reverse, extend, point = h > self.sar+EPS, l < self.extreme-EPS, l
        if reverse:
            self.rising = not self.rising
            self.sar = min(self.extreme, l) if self.rising else max(self.extreme, h)
            self.extreme = h if self.rising else l
            self.af = .02
            return "G" if self.rising else "S"
        if extend:
            self.extreme, self.af = point, min(.2, self.af+.02)
        return ""

    def momentum(self, i, closes, delta, turn, cross):
        quarterly = multi = tsi = kst = ""
        c = closes[-1]
        if i >= 21:
            self.mom21 = 100*(c/closes[-22]-1)
        if i >= 63:
            old = self.mom63
            self.mom63 = 100*(c/closes[-64]-1)
            quarterly = cross(old, self.mom63)
        if i >= 126:
            self.mom126 = 100*(c/closes[-127]-1)
            votes = sum(x > EPS for x in (self.mom21, self.mom63, self.mom126))
            multi = turn("multi", votes == 3, votes <= 1)

        if i == 1:
            self.delta25 = self.delta13 = delta
            self.abs25 = self.abs13 = abs(delta)
        self.delta25 += (delta-self.delta25)/13
        self.abs25 += (abs(delta)-self.abs25)/13
        self.delta13 += (self.delta25-self.delta13)/7
        self.abs13 += (self.abs25-self.abs13)/7
        if i >= 37:
            old = self.tsi
            self.tsi = 100*self.delta13/self.abs13 if self.abs13 > EPS else 0.
            tsi = cross(old, self.tsi)

        for window, n in zip(self.parts, KST_PERIODS):
            if i >= n:
                window.append(100*(c/closes[-1-n]-1))
        if i >= 44:
            prior = self.kst-self.signal if self.signal is not None else None
            self.kst = fsum(w*fsum(p)/len(p) for w, p in enumerate(self.parts, 1))
            self.recent.append(self.kst)
            if len(self.recent) == 9:
                self.signal = fsum(self.recent)/9
                kst = cross(prior, self.kst-self.signal)
        return quarterly, multi, tsi, kst

    def step(self, closes, highs, lows, h, l, hist, rsi, turn, cross):
        """closes 含今日，highs、lows 截止昨日。高低点突破只和前期通道比较。"""
        i, c = len(closes)-1, closes[-1]
        if not i:
            self.ema13, self.hist = c, hist
            return ("",)*len(NAMES)
        delta = c-closes[-2]
        turtle = elder = connors = williams = stoch = bias = streak = ""
        if i >= 55:
            self.high55, self.low20 = max(highs[-55:]), min(lows[-20:])
            turtle = turn("turtle", c > self.high55+EPS, c < self.low20-EPS)
        sar = self.parabolic(i, closes, highs, lows, h, l)
        prior = self.ema13
        self.ema13 += (c-prior)/7
        if i >= 33:
            elder = turn("elder", self.ema13 > prior+EPS and hist > self.hist+EPS,
                         self.ema13 < prior-EPS and hist < self.hist-EPS)
        self.hist = hist
        self.gain2 = wilder(self.gain2, max(delta, 0.), 2, i)
        self.loss2 = wilder(self.loss2, max(-delta, 0.), 2, i)
        if i >= 2:
            total = self.gain2+self.loss2
            self.rsi2 = 100*self.gain2/total if total > EPS else 50.
        if i >= 199:
            self.ma200 = fsum(closes[-200:])/200
            ma5 = fsum(closes[-5:])/5
            connors = turn("connors", self.ma200+EPS < c < ma5-EPS and self.rsi2 < 5-EPS,
                           c > ma5+EPS or c < self.ma200-EPS)

        momentum = self.momentum(i, closes, delta, turn, cross)
        if i >= 13:
            top, bottom = max(h, max(highs[-13:])), min(l, min(lows[-13:]))
            old = self.williams
            self.williams = -100*(top-c)/(top-bottom) if top-bottom > EPS else -50.
            williams = cross(old, self.williams, -80., -20.)
        if rsi is not None:
            self.rsis.append(rsi)
            if len(self.rsis) == 14:
                floor = min(self.rsis)
                span = max(self.rsis)-floor
                old = self.stoch
                self.stoch = 100*(rsi-floor)/span if span > EPS else 50.
                stoch = cross(old, self.stoch, 20., 80.)
        if i >= 5:
            old = self.bias
            self.bias = 100*(c/(fsum(closes[-6:])/6)-1)
            bias = turn("bias", old is not None and old <= -6+EPS and -6+EPS < self.bias < -EPS,
                        self.bias >= -EPS or self.bias < -6-EPS)
            self.floor5 = min(lows[-5:])
        if i >= 9:
            mid = fsum(closes[-10:])/10
            streak = turn("streak", self.down >= 3 and delta > EPS and c < mid-EPS,
                          c >= mid-EPS or c < self.floor5-EPS)
        self.down = self.down+1 if delta < -EPS else 0
        return turtle, sar, elder, connors, *momentum, williams, stoch, bias, streak
