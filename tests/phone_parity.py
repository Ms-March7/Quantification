"""Cross-check the actual packaged mobile data and JS simulator with Python. No phone required."""
from __future__ import annotations
import argparse
import json
import math
from pathlib import Path
import subprocess

from research.rules import Settings,FACTORS
from research.indicators import MODELS
from research.experiments import analyze,candidates,compare
from research.evidence import screen

NODE="""
import {DataStore} from './mobile/core/market.js'
import {analyze,scan,compare} from './mobile/core/portfolio.js'
import {readFile} from 'node:fs/promises'
import {createInterface} from 'node:readline'
const store=new DataStore(async(name,binary)=>{
  const b=await readFile(process.argv[1]+'/'+name)
  return binary?b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength):JSON.parse(b)
})
const m=await store.panel()
for await(const line of createInterface({input:process.stdin})){
  const {op,p}=JSON.parse(line)
  const r=op==='stock'?await store.stock(p):op==='scan'?await scan(m,p,p.end):
    op==='compare'?await compare(m,p):await analyze(m,p)
  process.stdout.write(JSON.stringify(r)+'\\n')
}
"""


def check(a,b,where="",limit=1e-7):
    if isinstance(a,dict):
        for key,value in a.items():
            assert key in b,where+"."+key
            check(value,b[key],where+"."+key,limit)
    elif isinstance(a,(list,tuple)):
        assert len(a)==len(b),(where,len(a),len(b))
        for i,(x,y) in enumerate(zip(a,b)):
            check(x,y,f"{where}[{i}]",limit)
    elif isinstance(a,float):
        assert isinstance(b,(float,int)) and math.isclose(a,b,rel_tol=1e-11,abs_tol=limit),(where,a,b)
    else:
        assert a==b,(where,a,b)


def main(path):
    with subprocess.Popen(["node","--input-type=module","-e",NODE,str(path.resolve())],stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE,text=True,encoding="utf8",cwd=Path(__file__).resolve().parents[1]) as node:
        def ask(op,p):
            node.stdin.write(json.dumps({"op":op,"p":p})+"\n")
            node.stdin.flush()
            return json.loads(node.stdout.readline())
        try:
            cases=[Settings(model=k,filters="all" if k in ("confirm","composite") else "g") for k in MODELS|FACTORS]
            cases+=[Settings(model="rsi",scope="159915",window=5,filters="ga",activity=4.2,hold=12,slots=5,
                             capital=500000,slip=8,start="2024-02-02",end="2025-09-25"),
                    Settings(model="macd",window=0,filters="gf",flow="clv",floor=31,commission=2.7,hold=0),
                    Settings(model="high52",scope="510100",slip=20,minimum=6,slots=15),
                    Settings(model="lowvol",start="2026-11-17",end="2026-12-02")]
            for p in cases:
                actual=ask("run",p.dump())
                expected=analyze(p)
                for key in ("curve","trades","open","summary","layers","next","equal","log","monthly","yearly","settings"):
                    check(expected[key],actual[key],p.model+"."+key)
                check(candidates(p,p.end),ask("scan",p.dump()),p.model+".scan")
                print(p.model,len(actual["curve"]),"days",len(actual["trades"]),"trades",actual["summary"]["net"],flush=True)
            for p in [cases[0],cases[-2]]:
                check(compare(p),ask("compare",p.dump()),p.model+".compare")
            for code in ("000829","600519","300502","688825"):
                check(screen(code),ask("stock",code),code,1e-5)
            print("Device portfolio, events, ranking, date selection and stock replay agree.")
        finally:
            node.stdin.close()
            node.wait(timeout=25)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pack",type=Path)
    main(parser.parse_args().pack)
