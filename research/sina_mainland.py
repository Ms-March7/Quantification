"""Read the public mainland daily OHLC, share volume, turnover and reference prices.

KLC_K2 (type 3466) field layout reference: AKShare stock/cons.py (MIT).
This reader accepts one version of signed data deltas, not executable JavaScript.
"""
from __future__ import annotations

import re
from functools import lru_cache

from .sina_daily import Reader, trading_day


def symbol(code):
    if not re.fullmatch(r"(?:[036]\d{5}|920\d{3})",code):
        raise ValueError("A 股代码无效")
    return ("sh" if code[0]=="6" else "bj" if code.startswith("920") else "sz")+code


@lru_cache(maxsize=73)
def scale(n):
    """Precision advances by a factor of two, five or ten per decimal place."""
    if abs(n)>36:
        raise ValueError("日线精度越界")
    power,part = divmod(abs(n),3)
    divisor = 10**power*(1,2,5)[part]
    return divisor if n>=0 else 1/divisor


class Daily(Reader):
    def __init__(self,raw):
        super().__init__(raw)
        if (self.take(12),self.take(6))!=(3466,63):
            raise ValueError("不支持此日线版本")
        self.width = [3,3,3,3,5,5,3,0]
        self.precision = [6,0,0,0,0]
        self.price = [0]*4
        self.accumulated = [0]*4
        self.week = 0b0111110
        self.day = 0
        self.predicted = True
        self.separate = self.after = self.extra = False

    def change(self):
        sign = 1 if self.take(1) else -1
        for n in range(1,49):
            if not self.take(1):
                return sign*n
        raise ValueError("日线增量越界")

    def number(self,units,signed=True):
        if not 0<=units<=21:
            raise ValueError("日线字段长度无效")
        return self.take(3*units,signed)

    def gap(self):
        skip = self.take(3)
        if skip==1:
            self.day = self.take(18,True)
            return 0
        return skip or self.take(6)

    def settings(self,amount):
        was_predicted = self.predicted
        if self.take(1):
            self.predicted ^= self.take(1)
            self.after ^= self.take(1)
            self.extra ^= self.take(1)
            if self.take(1):
                self.separate = not self.separate
                self.price[:] = [self.price[3]]*4
            if self.take(1):
                self.week = self.take(7) or 62
        for i in range(3+2*self.after):
            if self.take(1):
                old = scale(self.precision[i])
                self.precision[i] += self.change()
                new = scale(self.precision[i])
                if i==0:
                    self.price[:] = [round(x*new/old) for x in self.price]
                else:
                    self.accumulated[i-1] = round(self.accumulated[i-1]*new/old)
        if was_predicted and not self.predicted:
            self.accumulated[1] = round(amount*scale(self.precision[2]))

    def header(self,amount):
        step,reference = 1,None
        if not self.take(1):
            return step,reference
        if self.take(1):
            changed = self.take(1)
            if changed:
                self.settings(amount)
            if self.take(1):
                changed = True
                for j in range(7+self.after+self.extra):
                    if self.take(1):
                        if j==6:
                            step = self.gap()
                        else:
                            self.width[j-(j>6)] += self.change()
            if self.take(1):
                changed = True
                n = self.width[0]+(self.change() if self.take(1) else 0)
                reference = self.price[3]+self.number(n)
                if not self.separate:
                    self.price[3] = reference
            if not changed:
                return None
        elif not self.take(1):
            self.width[self.take(2)] += self.change()
        elif self.take(1):
            if self.take(1):
                step = self.gap()
            else:
                self.width[4] += self.change()
        elif self.after and self.take(1):
            self.width[6+(self.take(1) if self.extra else 0)] += self.change()
        else:
            self.width[5] += self.change()
        return step,reference

    def observations(self):
        previous = None
        amount = 0
        for _ in range(16000):
            entry = self.header(amount)
            if entry is None:
                return
            step,ref = entry
            for _ in range(step):
                self.day += 1
                while not self.week & (1<<((self.day+3)%7)):
                    self.day += 1
            day = trading_day(self.day)
            price_scale,vol_scale,amount_scale = map(scale,self.precision[:3])
            delta = [self.number(self.width[j],self.separate or j not in (1,2)) for j in range(6)]
            for j in range(6,6+self.after+self.extra):
                self.number(self.width[j],j==7)
            if self.separate:
                for j in range(4):
                    self.price[j] += delta[j]
            else:
                base = self.price[3]+delta[0]
                self.price[:] = [base,base+delta[1],base-delta[2],base+delta[3]]
            op,high,low,close = (p/price_scale for p in self.price)
            self.accumulated[0] += delta[4]
            shares = self.accumulated[0]/vol_scale
            if self.predicted:
                midpoint = (sum(self.price)*self.accumulated[0]+2)//4
                amount = (round(midpoint*amount_scale/(price_scale*vol_scale))+delta[5])/amount_scale
            else:
                self.accumulated[1] += delta[5]
                amount = self.accumulated[1]/amount_scale
            prior = ref/price_scale if ref is not None and ref>0 else previous
            yield day,op,close,high,low,prior,shares,amount
            if close>0:
                previous = close
        raise ValueError("日线过长")


def series(payload,ticker):
    if not re.fullmatch(r"(?:sh|sz|bj)\d{6}",ticker):
        raise ValueError("未识别的日线代码")
    pattern = rb'\s*var\s+KLC_K2_'+ticker.encode()+rb'\s*=\s*"([a-zA-Z0-9+/]+)"\s*;?\s*'
    match = re.fullmatch(pattern,payload.partition(b"/*")[0])
    if not match:
        raise ValueError("补充日线代码不匹配")
    rows = list(Daily(match[1]).observations())
    if any(a[0]>=b[0] for a,b in zip(rows,rows[1:])):
        raise ValueError("补充日线日期错序")
    return rows


def download(feed,ticker):
    if not re.fullmatch(r"(?:sh|sz|bj)\d{6}",ticker):
        raise ValueError("未识别的日线代码")
    url = "https://finance.sina.com.cn/realstock/company/"+ticker+"/hisdata_klc2/klc_kl.js"
    raw = feed.get(url).partition(b"/*")[0].strip()
    if not series(raw,ticker):
        raise ValueError("没有历史报价")
    return raw.decode("ascii")
