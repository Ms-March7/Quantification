"""Sina HK public daily tapes. Read the documented OHLCV deltas as data, never execute JS.

Format reference: AKShare (MIT), stock/cons.py, KLC_KL type 1479.
Only this daily format is supported. Unknown versions fail closed.
"""
from __future__ import annotations

import datetime as dt
import json
import math
import re
from bisect import bisect_right
from functools import lru_cache

ALPHABET = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
CODES = bytes.maketrans(ALPHABET,bytes(range(64)))
EPOCH = dt.date(1990,12,19)
WIDTH_FLAGS = (0,3,5,6,9,10,12,15,17,18,20,23,24,27,29,30)


class Reader:
    """Little-endian six-bit units with signed, variable-width integer fields."""
    def __init__(self, raw):
        self.data = raw.translate(CODES)
        self.pos = self.left = self.acc = 0

    def take(self, width, signed=False):
        while self.left < width:
            if self.pos == len(self.data):
                raise ValueError("日线数据截断")
            self.acc |= self.data[self.pos]<<self.left
            self.pos += 1
            self.left += 6
        self.left -= width
        value = self.acc & ((1<<width)-1)
        self.acc >>= width
        return value - (1<<width) if signed and width and value>>(width-1) else value

    def remains(self):
        return self.pos<len(self.data)


@lru_cache(maxsize=12000)
def trading_day(i):
    return (EPOCH+dt.timedelta(days=i)).isoformat()


def series(payload, code):
    match = re.fullmatch(rb'\s*var\s+KLC_KL_'+code.encode()+rb'\s*=\s*"([A-Za-z0-9+/]+)"\s*;?\s*',payload.partition(b'/*')[0])
    if not match:
        raise ValueError("行情文件与港股代码不符")
    r = Reader(match[1])
    if (r.take(12),r.take(6)) != (1479,63):
        raise ValueError("不支持此日线格式")
    precision = r.take(6)
    if precision>6:
        raise ValueError("价格精度异常")
    divisor = 10**precision
    day = r.take(18,True)-1
    minimum = [r.take(3),r.take(3)]
    widths = [0,0]
    close = volume = 0
    out = []
    while r.remains():
        flags = r.take(6)
        step = 1
        override = {}
        if flags & 32:
            while True:
                tag = r.take(6)
                if tag & 32:
                    fields = (0,1) if tag & 15 == 15 else (0 if tag&8 else 1,)
                    for k in fields:
                        width = minimum[k]+(r.take(3) if len(fields)==2 else tag&7)
                        if tag&16:
                            widths[k] = width
                        else:
                            override[k] = width
                    break
                step = tag&15
                if step == 1:
                    day = r.take(18)
                    step = 0
                elif not step:
                    step = r.take(6)
                if not tag&16:
                    break
        for _ in range(step):
            day += 1
            if day%7 in (3,4):
                day += 5-day%7
        price,qty = (override.get(k,widths[k]) for k in (0,1))
        mask = WIDTH_FLAGS[flags&15] ^ (31 if qty%2 else 0)
        base = [price]*4 + [qty+(2 if flags&16 else 0)]
        nums = [r.take(3*(v+((mask>>(4-i))&1)),i in (0,3,4)) for i,v in enumerate(base)]
        opening = close+nums[0]
        high,low = opening+nums[1], opening-nums[2]
        close = opening+nums[3]
        volume += nums[4]
        date = trading_day(day)
        if (out and date<=out[-1][0]) or len(out)>=15000:
            raise ValueError("港股日期无效")
        if volume>0 and 0<low<=min(opening,close)<=max(opening,close)<=high:
            out.append((date,opening/divisor,close/divisor,high/divisor,low/divisor,volume))
    return out


def multipliers(payload,code):
    match = re.fullmatch(rb"\s*var\s+hk"+code.encode()+rb"qfq\s*=\s*(\{.+\})\s*;?\s*",payload.partition(b"/*")[0],re.S)
    if not match:
        raise ValueError("复权文件与代码不符")
    obj = json.loads(match[1])
    pairs = {}
    for rec in obj["data"]:
        d = dt.date.fromisoformat(rec["d"]).isoformat()
        f = float(rec["f"])
        if not math.isfinite(f) or f<=0 or d in pairs:
            raise ValueError("复权因子不合法")
        pairs[d] = f
    return sorted(pairs.items())


def history(feed, code, cal):
    if not re.fullmatch(r"\d{5}",code):
        raise ValueError("港股代码无效")
    url = "https://finance.sina.com.cn/stock/hkstock/"+code+"/"
    rows = series(feed.get(url+"klc_kl.js"),code)
    listed = cal.get("listed",{}).get(code)
    if listed:
        rows = [row for row in rows if row[0]>=listed]
    if not rows or rows[-1][0]<cal["signals"][0]:
        return []
    rates = multipliers(feed.get(url+"qfq.js"),code)
    days = [t[0] for t in rates]
    result = []
    last = factor = None
    for d,o,c,h,l,shares in rows:
        if d>cal["through"]:
            break
        j = bisect_right(days,d)-1
        k = rates[j][1] if j>=0 else 1
        # An adjusted close ratio sets the synthetic ex-rights reference only.
        # Fills and marked prices are always on the raw trading-day scale.
        if d in cal["days"]:
            # Preserve the listing day's actual OHLCV, with no inferred prior close.
            ref = round(last*factor/k,3) if last else None
            if ref is None or ref>0:
                result.append([d,o,c,h,l,ref,shares/100,0.,None])
        last,factor = c,k
    return result
