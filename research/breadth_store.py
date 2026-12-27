"""Bounded optional market caches. Only signal measurements and execution prices survive."""
from __future__ import annotations

from collections import namedtuple
from contextlib import closing, contextmanager
import json
import math
import sqlite3
import struct
import zlib

from . import blend, factors, storage
from .codec import canonical
from .paths import LOCAL, checked_file, ensure_directory

FILES = {k: LOCAL/f"breadth_{k}.sqlite3" for k in ("cn","hk")}
CAP = {"cn":24*storage.MIB, "hk":12*storage.MIB}
PRICE = tuple(k for k in blend.PRICE if k != "quietvol")
Bar = namedtuple("Bar", "o c h l ref hands amount turnover factor vwap has_reference")
DAILY = struct.Struct("<Hiii")
VERSION = 1


def location(region, pending=False):
    if region not in FILES:
        raise ValueError("请选择全 A 或全港")
    path = FILES[region]
    return checked_file(path.with_suffix(".partial") if pending else path)


@contextmanager
def writer(region):
    """Reserve only the writer. Snapshot readers never wait on a long import.

    This empty SQLite file supplies a process-wide lock even while the
    snapshot is being swapped. The OS releases it if a CLI or server exits.
    """
    path = location(region).with_suffix(".lock")
    ensure_directory(LOCAL)
    with closing(sqlite3.connect(checked_file(path),timeout=0)) as guard:
        try:
            guard.execute("BEGIN EXCLUSIVE")
        except sqlite3.OperationalError as error:
            raise RuntimeError("该市场正在其他进程中更新或本地目录不可写") from error
        yield


def writing(region):
    path = checked_file(location(region).with_suffix(".lock"))
    if not path.is_file():
        return False
    try:
        with closing(sqlite3.connect(f"{path.as_uri()}?mode=ro",uri=True,timeout=0)) as guard:
            guard.execute("PRAGMA schema_version").fetchone()
    except sqlite3.OperationalError as error:
        if "locked" not in str(error).lower():
            raise
        return True
    return False


def connect(region, write=False, *, pending=False, cleanup=False):
    if region not in FILES:
        raise ValueError("请选择全 A 或全港")
    path = location(region,pending)
    if write:
        ensure_directory(LOCAL)
        storage.check_space(512*1024)
    for suffix in ("-journal", "-wal", "-shm"):
        checked_file(path.with_name(path.name+suffix))
    mode = "rwc" if write else "rw" if cleanup else "ro"
    db = sqlite3.connect(f"{path.as_uri()}?mode={mode}", uri=True, timeout=8)
    try:
        db.execute("PRAGMA trusted_schema=OFF")
        if not write and not cleanup:
            # Read compressed pages directly from the OS file cache. Never map
            # more than this market can occupy on disk.
            db.execute(f"PRAGMA mmap_size={CAP[region]}")
        if write:
            db.execute("PRAGMA page_size=512")
            page = db.execute("PRAGMA page_size").fetchone()[0]
            db.execute(f"PRAGMA max_page_count={CAP[region]//page}")
            db.execute("CREATE TABLE IF NOT EXISTS items (key TEXT PRIMARY KEY, body BLOB NOT NULL) WITHOUT ROWID")
            db.commit()
        return db
    except BaseException:
        db.close()
        raise


def read(db, key):
    hit = db.execute("SELECT body FROM items WHERE key=?", (key,)).fetchone()
    return None if hit is None else unpack(hit[0])


def save(db, key, obj):
    put(db,key,zlib.compress(canonical(obj), 6))


def put(db, key, blob):
    db.execute("INSERT OR REPLACE INTO items VALUES(?,?)", (key,blob))


def inflate(blob):
    dec = zlib.decompressobj()
    raw = dec.decompress(blob, 20*storage.MIB)
    if not dec.eof or dec.unused_data or dec.unconsumed_tail:
        raise ValueError("全市场压缩数据不完整")
    return raw


def unpack(blob):
    return json.loads(inflate(blob))


def meta(region, pending=False):
    path = location(region,pending)
    if not path.is_file():
        return {}
    with closing(connect(region,pending=pending)) as db:
        return read(db,"status") or {}


def view_meta(region, pending=False):
    """A corrupt header must not hide the per-market cleanup control."""
    try:
        stat = meta(region,pending)
        if not isinstance(stat,dict):
            raise ValueError
        if stat.get("ready") and (stat.get("version")!=VERSION or stat.get("region")!=region
                or not all(stat.get(x) for x in ("through","fetched","total","signals","coverage"))):
            raise ValueError
        return stat
    except (ValueError,zlib.error,TypeError,LookupError):
        return {"invalid":True,"ready":False}


def price_series(rows, cal):
    bars = {}
    factor = 1.
    prev = None
    for day,o,c,h,l,ref,v,amt,turn in rows:
        if day not in cal["days"] or v <= 0:
            continue
        if prev:
            factor *= prev/ref
        # A first trade has no previous holder. Its close anchors the compact
        # path only. Measurements requiring a preceding close cannot use it.
        bars[day] = Bar(o,c,h,l,ref if ref is not None else c,v,amt,turn,factor,amt*100/v,ref is not None)
        prev = c
    return bars


def windows(cal):
    dates = list(cal["days"])
    months = {d[:7]:d for d in dates}
    result = {}
    for day in cal["signals"]:
        i = dates.index(day)
        win = {k:factors.window_for(k,dates,i,months) for k in PRICE if k != "mom60"}
        win["mom60"] = dates[i-60:i+1] if i >= 60 else []
        result[day] = win
    return result


def compact(x):
    return float(format(x,".8g")) if x is not None and math.isfinite(x) else None


def features(bars, by_day):
    result = []
    for day,win in by_day.items():
        if day not in bars:
            result.append(None)
            continue
        values = []
        for key,w in win.items():
            if key in ("lowvol","volbias","impact") and w and w[0] in bars and not bars[w[0]].has_reference:
                v = None
            elif key == "mom60":
                v = factors.score(bars,"momentum",[w[0],w[-1]]) if w and all(d in bars for d in w) else None
            else:
                v = factors.score(bars,key,w)
            values.append((key,compact(v)))
        recent = win["turn20"]
        # HK OHLCV has no exchange amount. Estimate turnover value for the
        # optional liquidity screen only. Never synthesize the VWAP/impact factors.
        avg = sum((bars[d].amount or bars[d].c*bars[d].hands/100) for d in recent if d in bars)/20
        metrics = dict(values)
        result.append([bars[day].c, compact(avg), *[metrics[k] for k in PRICE]])
    return result


def pack_stock(rows, cal, by_day):
    bars = price_series(rows,cal)
    frame = canonical(features(bars,by_day))
    # Only the date index and exact open, close, reference (mills) are needed
    # for execution. Byte shuffle keeps zeroes and the rare adjustments small.
    data = bytearray()
    last = 0
    days = [d for d in cal["days"] if d >= cal["signals"][0]]
    for i,day in enumerate(days):
        if day in bars:
            b = bars[day]
            o,c,r = (round(x*1000) for x in (b.o,b.c,b.ref))
            data += DAILY.pack(i, o-r, c-o, r-last)
            last = c
    striped = b"".join(data[i::DAILY.size] for i in range(DAILY.size))
    return zlib.compress(struct.pack("<I",len(frame))+frame+striped,6)


def sections(blob):
    raw = inflate(blob)
    if len(raw)<4:
        raise ValueError("行情记录已截断")
    size, = struct.unpack_from("<I",raw)
    if size>len(raw)-4:
        raise ValueError("行情截面已截断")
    return raw[4:4+size],raw[4+size:]


def stock_frames(blob):
    return json.loads(sections(blob)[0])


def stock_path(blob, days):
    return decode_path(sections(blob)[1],days)


def stock_data(blob, days):
    frames,path = sections(blob)
    return json.loads(frames),decode_path(path,days)


def decode_path(stream, days):
    width = DAILY.size
    n, tail = divmod(len(stream), width)
    if tail or n > len(days):
        raise ValueError("交易日与价格记录不一致")
    data = bytearray(len(stream))
    for j in range(width):
        data[j::width] = stream[j*n:(j+1)*n]
    result = {}
    prev = 0
    for i,a,b,c in DAILY.iter_unpack(data):
        r = prev+c
        o = r+a
        prev = o+b
        if r<=0 or o<=0 or prev<=0 or i >= len(days) or days[i] in result:
            raise ValueError("成交价格不合法")
        result[days[i]] = (o/1000, prev/1000, r/1000)
    return result


def verify():
    """Local integrity, separate from trading or filing coverage. Never open an absent file."""
    results = {}
    for region in FILES:
        try:
            if not location(region).is_file():
                if location(region,True).is_file():
                    results[region] = "partial"
                continue
            with closing(connect(region)) as db:
                db.execute("BEGIN")
                status = read(db,"status") or {}
                if not status.get("ready"):
                    results[region] = "partial"
                    continue
                if status.get("region")!=region or status.get("version")!=VERSION:
                    raise ValueError("市场或版本不一致")
                if db.execute("PRAGMA quick_check").fetchone()!=("ok",):
                    raise ValueError("数据库结构异常")
                cal = read(db,"calendar")
                if (len(read(db,"members"))!=status["total"] or read(db,"facts")["through"]!=cal["through"]
                        or status["through"]!=cal["through"] or status["signals"]!=cal["signals"]):
                    raise ValueError("选股名单或日历不一致")
                n = len(cal["signals"])
                counts = {"p":0,"b":0,"e":0}
                for k,raw in db.execute("SELECT key,body FROM items"):
                    if k[0] in counts and k[1:].isdigit():
                        counts[k[0]] += 1
                        if len(stock_frames(raw) if k[0]=="p" else unpack(raw))!=n:
                            raise ValueError("因子截面数量不一致")
                    else:
                        unpack(raw)
                if any(counts[k]<status["counts"].get(k,0) for k in counts):
                    raise ValueError("缓存缺少数据")
            results[region] = "partial" if location(region,True).is_file() else "ok"
        except (OSError,ValueError,TypeError,LookupError,AttributeError,sqlite3.Error,zlib.error,struct.error):
            results[region] = "invalid"
    return results
