"""Bounded optional market caches. Only signal measurements and execution prices survive."""
from __future__ import annotations

from collections import namedtuple
from contextlib import closing, contextmanager
import hashlib
import json
import math
import sqlite3
import struct
import zlib

from . import blend, factors, storage
from .codec import canonical
from .paths import LOCAL, checked_file, ensure_directory

FILES = {k: LOCAL/f"breadth_{k}.sqlite3" for k in ("cn","hk")}
CAP = {"cn":1536*storage.MIB, "hk":1024*storage.MIB}
PRICE = tuple(k for k in blend.PRICE if k != "quietvol")
Bar = namedtuple("Bar", "o c h l ref hands amount turnover factor vwap has_reference")
DAILY = struct.Struct("<Hiii")
VERSION = 2


def location(region, pending=False, *, sources=False):
    if region not in FILES:
        raise ValueError("请选择全 A 或全港")
    path = FILES[region]
    if sources:
        if pending:
            raise ValueError("请选择单个本地数据库")
        return checked_file(path.with_suffix(".sources"))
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


def connect(region, write=False, *, pending=False, cleanup=False, sources=False, timeout=8):
    if region not in FILES:
        raise ValueError("请选择全 A 或全港")
    path = location(region,pending,sources=sources)
    if write:
        ensure_directory(LOCAL)
        storage.check_space(512*1024)
    for suffix in ("-journal", "-wal", "-shm"):
        checked_file(path.with_name(path.name+suffix))
    mode = "rwc" if write else "rw" if cleanup else "ro"
    db = sqlite3.connect(f"{path.as_uri()}?mode={mode}", uri=True, timeout=timeout)
    try:
        db.execute("PRAGMA trusted_schema=OFF")
        if not write and not cleanup:
            # Read compressed pages directly from the OS file cache. Never map
            # more than this market can occupy on disk.
            db.execute(f"PRAGMA mmap_size={min(CAP[region],32*storage.MIB)}")
        if write:
            db.execute("PRAGMA page_size=4096")
            page = db.execute("PRAGMA page_size").fetchone()[0]
            limit = CAP[region]//2 if sources else CAP[region]
            db.execute(f"PRAGMA max_page_count={limit//page}")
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


def meta(region, pending=False, *, timeout=8):
    path = location(region,pending)
    if not path.is_file():
        return {}
    with closing(connect(region,pending=pending,timeout=timeout)) as db:
        return read(db,"status") or {}


def view_meta(region, pending=False):
    """A corrupt header must not hide the per-market cleanup control."""
    try:
        stat = meta(region,pending,timeout=.2)
        if not isinstance(stat,dict):
            raise ValueError
        if stat.get("ready") and (stat.get("version") not in (1,VERSION) or stat.get("region")!=region
                or not all(stat.get(x) for x in ("through","fetched","total","signals","coverage"))):
            raise ValueError
        return stat
    except sqlite3.OperationalError as error:
        # A staging commit or VACUUM can take longer than a status poll.
        # Do not wait under the UI lock or recommend deleting healthy data.
        code = getattr(error,"sqlite_errorcode",0) & 255
        if code in (5,6) or "locked" in str(error).lower():  # SQLITE_BUSY, SQLITE_LOCKED
            return {"locked":True,"ready":False}
        if pending and not location(region,True).is_file():
            return {}  # The completed stage became the active file during this poll.
        raise
    except (ValueError,zlib.error,TypeError,LookupError,sqlite3.DatabaseError):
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


def features(bars, by_day, *, estimate=True):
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
        if not estimate and any(bars[d].amount<=0 for d in recent if d in bars):
            avg = None
        else:
            avg = sum((bars[d].amount or bars[d].c*bars[d].hands/100) for d in recent if d in bars)/20
        metrics = dict(values)
        result.append([bars[day].c, compact(avg), *[metrics[k] for k in PRICE]])
    return result


def pack_stock(rows, cal, by_day):
    bars = price_series(rows,cal)
    frame = canonical(features(bars,by_day,estimate=cal.get("region")!="cn"))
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
    prev,last = 0,-1
    for i,a,b,c in DAILY.iter_unpack(data):
        r = prev+c
        o = r+a
        prev = o+b
        if r<=0 or o<=0 or prev<=0 or i >= len(days) or i<=last:
            raise ValueError("成交价格不合法")
        last = i
        result[days[i]] = (o/1000, prev/1000, r/1000)
    return result


PARTITIONS = ("value","filing","statement","shares","distrib","cdr")


def incomplete(db,label=None):
    """Identify damaged periods without discarding other issuers or periods."""
    query,args = "SELECT key,body FROM items",()
    if label is not None:
        if label not in PARTITIONS:
            return set()
        query += " WHERE key GLOB ? OR key GLOB ?"
        args = (label+":*","piece:"+label+":*")
    expected,counts,failed = {},{},set()
    for key,body in db.execute(query,args):
        piece = key.startswith("piece:")
        source,_,digit = key[6:].rpartition(":") if piece else (key,"","")
        try:
            value = unpack(body)
        except (ValueError,TypeError,zlib.error):
            if source.partition(":")[0] not in PARTITIONS:
                raise ValueError("来源数据损坏")
            failed.add(source)
            continue
        if piece:
            if (not isinstance(value,dict) or not value or len(digit)!=1 or digit not in "0123456789"
                    or any(not k.endswith(digit) for k in value)):
                failed.add(source)
                continue
            counts[source] = counts.get(source,0)+len(value)
        elif key.partition(":")[0] in PARTITIONS:
            size = value.get("size") if isinstance(value,dict) else None
            if type(size) is not int or size<0:
                failed.add(key)
            else:
                expected[key] = size
    return failed | {k for k in expected.keys()|counts.keys() if counts.get(k,0)!=expected.get(k)}


def verify_slices(db):
    """Check the source file independently, including valid but incomplete partitions."""
    if db.execute("PRAGMA quick_check").fetchone()!=("ok",):
        raise ValueError("来源分片库损坏")
    if incomplete(db):
        raise ValueError("来源分片数量不完整或内容损坏")


def fingerprint(db):
    """Detect silently replaced, missing or reordered payloads across an interrupted swap."""
    digest = hashlib.sha256()
    for key,body in db.execute("SELECT key,body FROM items WHERE key!='status' ORDER BY key"):
        label = key.encode("utf-8")
        digest.update(struct.pack("<II",len(label),len(body)))
        digest.update(label)
        digest.update(body)
    return digest.hexdigest()


def verify_snapshot(db,region):
    """Check a single generation without relying on the writer flag or live filename."""
    status = read(db,"status")
    if (not status or not status.get("ready") or status.get("region")!=region
            or status.get("version") not in (1,VERSION)):
        raise ValueError("市场、版本或发布状态不一致")
    if db.execute("PRAGMA quick_check").fetchone()!=("ok",):
        raise ValueError("数据库结构异常")
    cal,members,history = (read(db,k) for k in ("calendar","members","history"))
    if (not cal or not members or not history or not cal.get("signals")
            or cal.get("region",region)!=region or cal.get("format")!=status.get("format")
            or len(members)!=status["total"] or read(db,"facts")["through"]!=cal["through"]
            or status["through"]!=cal["through"] or status["signals"]!=cal["signals"]
            or cal["signals"]!=sorted(set(cal["signals"])) or cal["signals"][-1]!=cal["through"]
            or not set(cal["signals"]).issubset(cal["days"])):
        raise ValueError("选股名单或日历不一致")
    archived = history["archive"]
    if len(archived)!=status.get("archive",len(archived)) or members.keys() & archived.keys():
        raise ValueError("在市和退市名单不一致")
    codes = members.keys() | archived.keys()
    n = len(cal["signals"])
    days = [d for d in cal["days"] if d>=cal["signals"][0]]
    counts = {"p":0,"b":0,"e":0}
    for k,raw in db.execute("SELECT key,body FROM items"):
        if k[0] in counts and k[1:].isdigit():
            counts[k[0]] += 1
            series = stock_data(raw,days)[0] if k[0]=="p" else unpack(raw)
            if k[1:] not in codes or len(series)!=n:
                raise ValueError("证券代码或因子截面数量不一致")
        elif not k.startswith("mx:"):
            unpack(raw)
    if (not counts["p"] or any(counts[k]!=v for k,v in status["counts"].items() if k in counts)):
        raise ValueError("缓存缺少数据")
    if cal.get("format")==2:
        from . import breadth_months
        if sorted(codes)!=read(db,"symbols"):
            raise ValueError("月度名单不一致")
        breadth_months.verify(db,cal,sorted(codes))
        if status.get("fingerprint") and fingerprint(db)!=status["fingerprint"]:
            raise ValueError("历史库的内容与发布时不同")
    return status


def check_pending(region):
    """On restart the final checkpoint can predate a failed move or an interrupted write."""
    try:
        with closing(connect(region,pending=True)) as db:
            db.execute("BEGIN")
            return verify_snapshot(db,region)
    except (OSError,ValueError,TypeError,LookupError,AttributeError,sqlite3.Error,zlib.error,struct.error) as exc:
        raise ValueError("待发布历史库校验失败，已保留现有版本") from exc


def verify():
    """Local integrity, separate from trading or filing coverage. Never open an absent file."""
    results = {}
    for region in FILES:
        try:
            in_progress = location(region,True).is_file() or writing(region)
            source = location(region,sources=True).is_file()
            if source and not in_progress:
                with closing(connect(region,sources=True)) as sheets:
                    sheets.execute("BEGIN")
                    verify_slices(sheets)
            if not location(region).is_file():
                if in_progress or source:
                    results[region] = "partial"
                continue
            with closing(connect(region)) as db:
                db.execute("BEGIN")
                status = read(db,"status") or {}
                if not status.get("ready"):
                    results[region] = "partial"
                    continue
                verify_snapshot(db,region)
            results[region] = "partial" if in_progress else "ok"
        except (OSError,ValueError,TypeError,LookupError,AttributeError,sqlite3.Error,zlib.error,struct.error):
            results[region] = "invalid"
    return results


def retain_stock(blob,prior,cal):
    """Preserve confirmed observations on a calendar prefix. No new fills are inferred."""
    frame,path = sections(blob)
    values = dict(zip(prior["signals"],json.loads(frame),strict=True))
    frame = canonical([values.get(d) for d in cal["signals"]])
    return zlib.compress(struct.pack("<I",len(frame))+frame+path,6)


def extend_stock(blob,prior,tail,more,cal,by_day):
    """Append to a validated mainland price path. Never remap earlier row numbers."""
    if not tail or tail[-1][0]>prior["through"] or any(d[0]<=prior["through"] for d in more):
        raise ValueError("日线增量与旧记录相交")
    frame,old = sections(blob)
    past = dict(zip(prior["signals"],json.loads(frame),strict=True))
    newer = {d:w for d,w in by_day.items() if d>prior["through"]}
    bars = price_series(tail+more,cal)
    past.update(zip(newer,features(bars,newer,estimate=False),strict=True))
    frame = canonical([past[d] for d in cal["signals"]])
    width = DAILY.size
    count,remainder = divmod(len(old),width)
    if remainder:
        raise ValueError("旧日线已截断")
    last = round(tail[-1][2]*1000)
    start = sum(d>=cal["signals"][0] for d in prior["days"])
    data = bytearray()
    days = (d for d in cal["days"] if d>prior["through"])
    for i,d in enumerate(days,start):
        if d in bars:
            bar = bars[d]
            o,c,r = (round(x*1000) for x in (bar.o,bar.c,bar.ref))
            data += DAILY.pack(i,o-r,c-o,r-last)
            last = c
    stream = b"".join(old[j*count:(j+1)*count]+data[j::width] for j in range(width))
    return zlib.compress(struct.pack("<I",len(frame))+frame+stream,6)
