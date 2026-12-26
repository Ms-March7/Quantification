"""按收盘顺序计算的扩展择时规则。仅保存计算下一根日线所需的状态。"""
from __future__ import annotations

from collections import deque
from math import fsum

NAMES = {
    "aroon": "Aroon 趋势", "roc": "ROC 动量", "trix": "TRIX 交叉", "kama": "KAMA 自适应",
    "supertrend": "超级趋势", "keltner": "肯特纳通道", "chandelier": "吊灯止盈", "nr7": "NR7 窄幅突破",
    "mfi": "MFI 回升", "cmf": "CMF 资金流", "force": "劲道指数", "emv": "EMV 简易波动",
}
FAMILIES = {
    "趋势动量": ("aroon", "roc", "trix", "kama"),
    "波动突破": ("supertrend", "keltner", "chandelier", "nr7"),
    "量价强弱": ("mfi", "cmf", "force", "emv"),
}
EPS = 1e-9


def wilder(old, value, n, size):
    """首个完整区间用算术均值。在此之前累加，在此之后递推。"""
    if size < n:
        return old + value
    if size == n:
        return (old + value) / n
    return old + (value - old) / n


class Extended:
    def __init__(self):
        self.roc = self.kama = self.aroon_up = self.aroon_down = None
        self.ema1 = self.ema2 = self.ema3 = self.trix_signal = self.trix = None
        self.atr10 = self.atr22 = self.ema20 = self.ema22 = 0.
        self.upper = self.lower = self.chandelier = None
        self.bull = False
        self.spans = deque(maxlen=7)
        self.changes = deque(maxlen=10)
        self.positive, self.negative = deque(maxlen=14), deque(maxlen=14)
        self.flow, self.vol = deque(maxlen=20), deque(maxlen=20)
        self.moves = deque(maxlen=14)
        self.typical = self.mfi = self.cmf = self.emv = None
        self.force2 = self.force13 = 0.

    def step(self, closes, highs, lows, h, l, v, ma20, turn, cross):
        """closes 包含今天。highs、lows 截止昨天。返回顺序与 NAMES 一致。"""
        n = len(closes)
        c = closes[-1]
        prev = closes[-2] if n > 1 else c
        aroon = roc = trix = kama = supertrend = keltner = chandelier = nr7 = ""
        mfi = cmf = force = emv = ""
        if n == 1:
            self.ema1 = self.ema2 = self.ema3 = self.ema20 = self.ema22 = c

        if n >= 26:
            # 25 个间隔共 26 个点，相同价格取最近一次。
            hh, ll = [h] + highs[-25:][::-1], [l] + lows[-25:][::-1]
            self.aroon_up = 100 - 4 * hh.index(max(hh))
            self.aroon_down = 100 - 4 * ll.index(min(ll))
            aroon = turn("aroon", self.aroon_up >= 70 and self.aroon_down <= 30,
                         self.aroon_down > self.aroon_up)
        if n >= 21:
            old = self.roc
            self.roc = 100 * (c / closes[-21] - 1)
            roc = cross(old, self.roc, 3., 0.)

        before = self.ema3
        self.ema1 += (c - self.ema1) / 8
        self.ema2 += (self.ema1 - self.ema2) / 8
        self.ema3 += (self.ema2 - self.ema3) / 8
        if n >= 44:
            old = None if self.trix is None else self.trix - self.trix_signal
            self.trix = 100 * (self.ema3 / before - 1)
            if self.trix_signal is None:
                self.trix_signal = self.trix
            self.trix_signal += .2 * (self.trix - self.trix_signal)
            if n >= 53:
                trix = cross(old, self.trix - self.trix_signal)
        self.changes.append(abs(c - prev))
        if n == 10:
            self.kama = fsum(closes) / 10
        elif n > 10:
            total = fsum(self.changes)
            er = abs(c - closes[-11]) / total if total > EPS else 0.
            alpha = (er * (2/3 - 2/31) + 2/31) ** 2
            old = self.kama
            self.kama += alpha * (c - self.kama)
            kama = turn("kama", c > self.kama + EPS and self.kama > old + EPS,
                        c < self.kama - EPS and self.kama < old - EPS)

        tr = max(h, prev) - min(l, prev)
        self.atr10 = wilder(self.atr10, tr, 10, n)
        self.atr22 = wilder(self.atr22, tr, 22, n)
        self.ema20 += (c - self.ema20) * 2 / 21
        self.ema22 += (c - self.ema22) * 2 / 23
        if n >= 10:
            upper = (h + l) / 2 + 3 * self.atr10
            lower = (h + l) / 2 - 3 * self.atr10
            if self.upper is None or upper < self.upper or prev > self.upper:
                self.upper = upper
            if self.lower is None or lower > self.lower or prev < self.lower:
                self.lower = lower
            self.bull = c >= self.lower - EPS if self.bull else c > self.upper + EPS
            supertrend = turn("supertrend", self.bull, not self.bull)
        if n >= 20:
            keltner = turn("keltner", c > self.ema20 + 2 * self.atr10 + EPS, c < self.ema20 - EPS)
        if n >= 22:
            self.chandelier = max(h, max(highs[-21:])) - 3 * self.atr22
            chandelier = turn("chandelier", c > max(self.ema22, self.chandelier) + EPS,
                              c < self.chandelier - EPS)
        if n >= 10:
            narrow = self.spans[-1] <= min(self.spans) + EPS
            nr7 = turn("nr7", narrow and c > highs[-1] + EPS and c > fsum(closes[-10:]) / 10 + EPS,
                       c < fsum(closes[-10:]) / 10 - EPS)
        self.spans.append(h - l)

        typical = (c + h + l) / 3
        if n > 1:
            self.positive.append(typical * v if typical > self.typical + EPS else 0.)
            self.negative.append(typical * v if typical < self.typical - EPS else 0.)
            if n >= 15:
                pos, neg = fsum(self.positive), fsum(self.negative)
                old = self.mfi
                self.mfi = 100 * pos / (pos + neg) if pos + neg else 50.
                mfi = cross(old, self.mfi, 20., 80.)
            impulse = (c - prev) * v
            old = self.force2
            self.force2 += (impulse - self.force2) * 2 / 3
            self.force13 += (impulse - self.force13) / 7
            if n >= 15:
                force = turn("force", old <= 0 < self.force2 and self.force13 > 0, self.force13 < 0)
            distance = (h + l - highs[-1] - lows[-1]) / 2
            self.moves.append(distance * (h - l) * 1e6 / v if v else 0.)
            if n >= 15:
                old = self.emv
                self.emv = fsum(self.moves) / 14
                if ma20 is not None:
                    emv = turn("emv", old <= EPS < self.emv and c > ma20 + EPS, self.emv < -EPS)
        self.typical = typical
        self.vol.append(v)
        self.flow.append(v * (2*c - h - l) / (h - l) if h - l > EPS else 0.)
        if n >= 20:
            total = sum(self.vol)
            self.cmf = fsum(self.flow) / total if total else 0.
            cmf = turn("cmf", self.cmf > .05 + EPS, self.cmf < -.05 - EPS)
        return aroon, roc, trix, kama, supertrend, keltner, chandelier, nr7, mfi, cmf, force, emv
