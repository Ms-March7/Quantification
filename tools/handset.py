"""Create an offline asset pack outside the project, from the user's own research data."""
from __future__ import annotations

import argparse
import gzip
import json
from pathlib import Path
import shutil
import struct

from app import info
from research.codec import MAGIC, WIDTH
from research.distributions import local_events, align_dates
from research.evidence import evidence
from research.factors import rankings
from research.indicators import MODELS, series
from research.market import ASOF, BASE, connect
from research.quotes import HOLIDAYS, INDICES
from research.rules import DELIST, FACTORS, MERGER, RISK
from research.themes import overview
from research.storage import MIN_FREE


def write_json(path, body):
    path.write_text(json.dumps(body,ensure_ascii=False,allow_nan=False,separators=(",",":")),encoding="utf-8")


def signal_columns(bars):
    """Two 14-bit masks per bar store point-in-time events, never portfolio outcomes."""
    result=bytearray()
    for b in bars:
        g=s=0
        for i,key in enumerate(MODELS):
            name=b.signal(key)
            if name=="G":
                g|=1<<i
            elif name=="S":
                s|=1<<i
        result+=struct.pack("<HH",g,s)
    return b"".join(result[i::4] for i in range(4))


def prepare(out):
    out=Path(out).resolve()
    if out==BASE or BASE.is_relative_to(out):
        raise ValueError("请指定独立的构建目录")
    out.mkdir(parents=True,exist_ok=True)
    if shutil.disk_usage(out).free<MIN_FREE+90*1024**2:
        raise ValueError("构建盘剩余空间不足")
    index=info()
    if index["missing"]:
        raise ValueError("需要先准备完整本地日线")
    index["mobile"]=True
    index["storage"]={"bytes":0}
    index["risk"]=RISK
    index["merger"]=MERGER
    index["delist"]=DELIST
    index["holidays"]=HOLIDAYS
    index["indices"]=INDICES
    index["maskOrder"]=list(MODELS)
    index["files"]={}
    index["format"]="GL1+GS4"
    index["version"]=1
    # Keep groups small, so opening a single chart doesn't read the entire market.
    codes=["hs300",*index["universe"]]
    codes+=sorted(set(index["symbols"])-set(codes))
    actions={}
    db=connect()
    try:
        for batch,i in enumerate(range(0,len(codes),12)):
            name=f"bars{batch:02d}.dat"
            with (out/name).open("wb") as dst:
                for code in codes[i:i+12]:
                    raw=gzip.decompress(db.execute("SELECT raw_gz FROM daily WHERE code=?",(code,)).fetchone()[0])
                    bars=series(code)
                    if not raw.startswith(MAGIC) or len(raw)!=len(MAGIC)+len(bars)*WIDTH:
                        raise ValueError("日线编码不可用于此版本手机数据包 "+code)
                    index["files"][code]=[name,dst.tell(),len(bars)]
                    dst.write(raw[len(MAGIC):])
                    dst.write(signal_columns(bars.values()))
                    if code!="hs300":
                        events,complete=local_events(code,ASOF)
                        actions[code]={"events":align_dates(((b.date,b.c,b.ref) for b in bars.values()),events),
                                       "complete":complete}
            if batch%5==0:
                print(f"Daily pack {min(i+12,len(codes))}/{len(codes)}",flush=True)
    finally:
        db.close()
    # Cross-sectional scores use only the observations available on each evaluation date.
    # Filter by scope and slot count on the device; never bake in a particular portfolio.
    for model in FACTORS:
        write_json(out/f"{model}.json",rankings(model,"all"))
    write_json(out/"events.json",actions)
    write_json(out/"evidence.json",evidence())
    write_json(out/"pool.json",overview())
    index["storage"]["bytes"]=sum(p.stat().st_size for p in out.iterdir() if p.is_file() and p.name!="info.json")
    write_json(out/"info.json",index)
    print(len(codes),"instruments",index["bars"],"daily bars",ASOF,flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out",type=Path)
    prepare(parser.parse_args().out)
