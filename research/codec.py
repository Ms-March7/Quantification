"""Lossless integer storage for the daily panel. Existing JSON/gzip rows remain readable."""
from __future__ import annotations

import datetime as dt
import gzip
import hashlib
import json
import struct
from functools import lru_cache

# 9 fields. Date gap, signed O-P, signed C-O, wicks, P-prior C, volume, amount, turnover.
# Turnover -1 denotes missing. The date is an ordinal. Prices and decimals use hundredths.
MAGIC=b"GL1\n"
RECORD=struct.Struct("<6IIQi")
WIDTH=RECORD.size


@lru_cache(maxsize=5000)
def trading_date(day):
    return dt.date.fromordinal(day).isoformat()


def canonical(rows):
    return json.dumps(rows,separators=(",",":"),allow_nan=False).encode("utf-8")


def digest(rows):
    return hashlib.sha256(canonical(rows)).hexdigest()


def signed(n):
    return n*2 if n>=0 else -2*n-1


def decode(blob):
    raw=gzip.decompress(blob)
    if not raw.startswith(MAGIC):
        return json.loads(raw)
    raw=memoryview(raw)[len(MAGIC):]
    n,tail=divmod(len(raw),WIDTH)
    if tail or n==0:
        raise ValueError("日线压缩记录长度不合法")
    data=bytearray(len(raw))
    for i in range(WIDTH):
        data[i::WIDTH]=raw[i*n:(i+1)*n]
    rows=[]
    last=day=0
    for gap,op,body,upper,lower,delta,v,amt,turn in RECORD.iter_unpack(data):
        day+=gap
        p=last+((delta>>1)^-(delta&1))
        o=p+((op>>1)^-(op&1))
        c=o+((body>>1)^-(body&1))
        h=max(o,c)+upper
        l=min(o,c)-lower
        rows.append([trading_date(day),o/100,c/100,h/100,l/100,p/100,v,amt/100,
                     None if turn==-1 else turn/100])
        last=c
    return rows


def encode(rows):
    if not rows:
        raise ValueError("不能写入空日线")
    data=bytearray()
    last=day=0
    try:
        for date,opening,close,high,low,ref,vol,amount,turn in rows:
            o,c,h,l,p=(round(x*100) for x in (opening,close,high,low,ref))
            next_day=dt.date.fromisoformat(date).toordinal()
            if next_day<=day:
                raise ValueError("日期顺序异常")
            data+=RECORD.pack(next_day-day,signed(o-p),signed(c-o),h-max(o,c),min(o,c)-l,
                              signed(p-last),vol,round(amount*100),-1 if turn is None else round(turn*100))
            last=c
            day=next_day
        # Byte shuffle makes sparse high bytes and integer deltas easy to compress.
        raw=MAGIC+b"".join(data[i::WIDTH] for i in range(WIDTH))
        blob=gzip.compress(raw,compresslevel=9,mtime=0)
        if decode(blob)==rows:
            return blob
    except (OverflowError,struct.error):
        pass
    # Future publisher precision changes or a value beyond the integer range.
    return gzip.compress(canonical(rows),compresslevel=9,mtime=0)
