"""Transposed, month-addressable columns. A request holds only one cross section.

Stock histories are packed separately for fills and source evidence. The monthly
index is built once per snapshot. Its forward column is used only by diagnostics.
"""
from __future__ import annotations

from math import nan
import struct
import time
import zlib

from . import blend, breadth_facts as facts, breadth_filings as filings, breadth_store as cache, storage

PRICE = ("price","amount","forward",*cache.PRICE)
FINANCE = {"cn":tuple(sorted(set(blend.VALUE)|set(blend.HEALTH))),
           "hk":tuple(sorted({"pb","pe",*filings.FIELDS}))}
MODES = {"cn":("available","strict","lagged","revised"),"hk":("disclosed",)}
TAPE = struct.Struct("<HB"+"d"*len(PRICE))
ACCOUNT = {r:struct.Struct("<HHH"+"d"*len(cols)+"B"*len(cols)) for r,cols in FINANCE.items()}


def striped(rows,width):
    if len(rows)%width:
        raise ValueError("月度数据长度不符")
    return zlib.compress(b"".join(rows[n::width] for n in range(width)),3)


def unstripe(blob,width,maximum):
    raw = cache.inflate(blob)
    count,tail = divmod(len(raw),width)
    if tail or count>maximum:
        raise ValueError("月度截面超出股票池范围")
    data = bytearray(len(raw))
    for j in range(width):
        data[j::width] = raw[j*count:(j+1)*count]
    return data


def name(mode,day):
    return f"mx:{mode}:{day}"


def publish(db,mode,signals,rows,fmt,labels,stop):
    storage.check_space(16*storage.MIB)
    for i,day in enumerate(signals):
        if stop():
            raise InterruptedError
        cache.put(db,name(mode,day),striped(rows[i],fmt.size))
        rows[i].clear()
        if i%24==23:
            db.commit()
            storage.check_space(16*storage.MIB)
    with db:
        cache.save(db,"schema:"+mode,labels)


def build_prices(db,cal,members,current,history,index,report,stop):
    from . import breadth
    signals = cal["signals"]
    output = [bytearray() for _ in signals]
    codes = sorted(members)
    for first in range(0,len(codes),80):
        if stop():
            raise InterruptedError
        report("price",first,len(codes))
        subset = {k:members[k] for k in codes[first:first+80]}
        m = breadth.price_columns(db,cal["region"],cal,subset,current,history)
        arrays = [m.values[k] for k in PRICE]
        for t,rows in enumerate(output):
            start = t*len(m.codes)
            for i,code in enumerate(m.codes,start):
                if not m.presence[i]:
                    continue
                flag = (int(code in m.tapes) | (m.blocked[i]<<1)
                        | (m.risk[i]<<2) | (int(code in m.unlisted)<<3)
                        | (m.lot[i]<<4) | (m.conflict[i]<<5))
                rows += TAPE.pack(index[code],flag,*(v[i] for v in arrays))
    publish(db,"price",signals,output,TAPE,dict(keys=PRICE),stop)


def build_financial(db,cal,members,index,mode,report,stop):
    from . import breadth
    region,signals = cal["region"],cal["signals"]
    keys,fmt = FINANCE[region],ACCOUNT[region]
    output = [bytearray() for _ in signals]
    labels = {"":0}
    latest = time.monotonic()
    for j,(code,record) in enumerate(facts.grouped(db,region,members)):
        if stop():
            raise InterruptedError
        if not j or time.monotonic()-latest>3:
            report(mode,j,len(index))
            latest = time.monotonic()
        row = db.execute("SELECT body FROM items WHERE key=?",("p"+code,)).fetchone()
        if not row:
            continue
        frames = cache.stock_frames(row[0])
        dated = cache.read(db,"asof:"+code) or {} if region=="hk" else {}
        series = ({k:breadth.fx_series(db,code,k,len(signals),"recent") for k in ("pe","pb")}
                  if region=="hk" else {})
        for t,day in enumerate(signals):
            if not frames[t]:
                continue
            ratios = {k:items[t] for k,items in series.items()}
            values,issues,extra = breadth.finance(region,record,day,frames[t][0],keys,mode,ratios)
            revised = earlier = 0
            if extra.get("later"):
                revised = sum(1<<keys.index(k) for k in extra["corrections"])
            if extra.get("earlier"):
                earlier = (1<<len(keys))-1
            if dated:
                earlier |= sum(1<<keys.index(k) for k,dates in dated.items() if dates[t] and dates[t]<day)
            errors = [labels.setdefault(issues.get(k,""),len(labels)) for k in keys]
            output[t] += fmt.pack(index[code],revised,earlier,*(values.get(k,nan) for k in keys),*errors)
    publish(db,mode,signals,output,fmt,dict(keys=keys,errors=list(labels)),stop)


def build(db,cal,members,current,history,report,stop):
    codes = sorted(members)
    if not 1<=len(codes)<=65535:
        raise ValueError("证券列表超出范围")
    index = {k:j for j,k in enumerate(codes)}
    if not cache.read(db,"schema:price"):
        build_prices(db,cal,members,current,history,index,report,stop)
    for mode in MODES[cal["region"]]:
        if not cache.read(db,"schema:"+mode):
            build_financial(db,cal,members,index,mode,report,stop)
    with db:
        cache.save(db,"symbols",codes)


def block(db,mode,day,fmt,size):
    hit = db.execute("SELECT body FROM items WHERE key=?",(name(mode,day),)).fetchone()
    if not hit:
        raise ValueError("缺少月度索引，请检查本地市场数据")
    return unstripe(hit[0],fmt.size,size)


def get(db,mode,day,fmt,size):
    return fmt.iter_unpack(block(db,mode,day,fmt,size))


def read(db,codes,through,day,p):
    from .breadth import Matrix
    n = len(codes)
    matrix = Matrix(codes,[day])
    matrix.through = through
    arrays = [matrix.values[k] for k in PRICE]
    for record in get(db,"price",day,TAPE,n):
        j,flag = record[:2]
        if j>=n or matrix.presence[j]:
            raise ValueError("月度序号重复或越界")
        matrix.presence[j] = 1
        matrix.blocked[j] = (flag>>1)&1
        matrix.risk[j] = (flag>>2)&1
        matrix.lot[j] = (flag>>4)&1
        matrix.conflict[j] = (flag>>5)&1
        if flag&1:
            matrix.tapes.add(codes[j])
        if flag&8:
            matrix.unlisted.add(codes[j])
        for a,v in zip(arrays,record[2:]):
            a[j] = v
    matrix.values["quietvol"] = matrix.values["relvol"]
    region,basis = p["pool"],p["basis"]
    keys,fmt = FINANCE[region],ACCOUNT[region]
    chosen = [k for k in keys if k in p["weights"]]
    if not chosen:
        return matrix
    spec = cache.read(db,"schema:"+basis)
    if not spec or spec["keys"]!=list(keys):
        raise ValueError("请更新全市场历史索引")
    matrix.add(chosen)
    matrix.labels = list(spec["errors"])
    matrix.labels.append("缺当日估值")
    exact = region=="hk" and p["timing"]=="exact"
    columns = [(3+keys.index(k),1<<keys.index(k),matrix.values[k],matrix.errors[k]) for k in chosen]
    mask = sum(col[1] for col in columns)
    for record in get(db,basis,day,fmt,n):
        j,revised,earlier = record[:3]
        if j>=n:
            raise ValueError("报表索引越界")
        matrix.revised[j] = bool(revised & mask)
        matrix.earlier[j] = bool(earlier & mask)
        for col,bit,values,errors in columns:
            if exact and earlier&bit:
                errors[j] = len(matrix.labels)-1
            else:
                values[j] = record[col]
                errors[j] = record[col+len(keys)]
    return matrix


def verify(db,cal,codes):
    region = cal["region"]
    n = len(codes)
    for mode in ("price",*MODES[region]):
        schema = cache.read(db,"schema:"+mode)
        expected = PRICE if mode=="price" else FINANCE[region]
        if not schema or list(expected)!=schema.get("keys"):
            raise ValueError("月度指标版本不符")
        fmt = TAPE if mode=="price" else ACCOUNT[region]
        for d in cal["signals"]:
            seen = set()
            for rec in get(db,mode,d,fmt,n):
                if rec[0]>=n or rec[0] in seen:
                    raise ValueError("月度数据索引重复或越界")
                seen.add(rec[0])
