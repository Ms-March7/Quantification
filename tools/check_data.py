"""Verify the stored OHLC snapshot and compare a fixed subset to another public publisher."""
from __future__ import annotations

import argparse
import csv
import datetime as dt
from research.codec import decode,digest
import json
import time
from collections import Counter
from research.indicators import FIRST
from research import distributions
from research.market import DATA, connect, get, membership, universe, ASOF
from research.quotes import fetch
from research.rules import limits

SOURCES = [
    ("000829","2021-06-17","2021-09-09"),
    ("hs300","2022-09-01","2022-12-30"),
    ("hs300","2023-01-01","2023-12-31"),
    ("hs300","2024-01-01","2024-12-31"),
    ("hs300","2025-01-01","2025-12-31"),
    ("hs300","2026-01-01",ASOF),
    ("600519","2026-01-01",ASOF),("300750","2026-01-01",ASOF),
    ("300308","2026-01-01",ASOF),("600745","2026-01-01",ASOF),
    ("300630","2025-01-01","2025-05-21"),("600837","2025-01-01","2025-02-05")
]


def audit():
    db=connect()
    u=universe()
    counts=Counter()
    days=[x[0] for x in get(db,"hs300") if x[0]<=ASOF]
    calendar=set(days)
    assert days==sorted(calendar) and all(dt.date.fromisoformat(d).weekday()<5 for d in calendar)
    assert len(u)==150 and set(membership()).issubset(set(k for k, in db.execute("SELECT code FROM daily")))
    for k in membership():
        packed, expected = db.execute("SELECT raw_gz,sha256 FROM daily WHERE code=?", (k,)).fetchone()
        contents=decode(packed)
        assert digest(contents)==expected,k
        rows=[r for r in contents if r[0]<=ASOF]
        counts["series"]+=1
        counts["bars"]+=len(rows)
        assert rows[-1][0]=={"600837":"2025-02-05","300630":"2025-05-21"}.get(k,ASOF),k
        assert [r[0] for r in rows]==sorted(set(r[0] for r in rows))
        if k in u:
            assert rows[0][0]<FIRST,k
            counts["missingSessions"]+=sum(FIRST<=d<=rows[-1][0] for d in days)-sum(r[0]>=FIRST for r in rows)
        for d,o,c,h,l,p,v,a,_ in rows:
            assert d in calendar and 0<l<=min(c,o)<=max(c,o)<=h and p>0, (k,d)
            if k in u and d>=FIRST:
                low,high=limits(k,d,p)
                assert l>=low-1e-6 and h<=high+1e-6,(k,d,low,l,high,h,p)
                assert v>0 and l-.02<=a*100/v<=h+.02,(k,d,v,a)
                counts["eligibleBars"]+=1
    db.close()
    return dict(counts)


def audit_actions():
    """Report how many legal dates and reference changes can be matched, without inferring cash."""
    db=connect()
    data=distributions.index()
    if not data["stocks"] or data["asof"]!=ASOF:
        db.close()
        raise ValueError("分红索引不可读或版本与日线不符")
    counts=Counter(unverified=0)
    try:
        for code in membership():
            if code=="hs300":
                continue
            actions=data["stocks"][code]
            rows=[r for r in get(db,code) if r[0]<=ASOF]
            labels=distributions.align_dates(((r[0],r[2],r[5]) for r in rows),actions)
            changes={r[0] for prev,r in zip(rows,rows[1:]) if r[5]!=prev[2]}
            mapped=set()
            counts["stocks"]+=1
            counts["refChanges"]+=len(changes)
            for e in labels:
                day=e.get("at",e["date"])
                if e["kind"]=="参":
                    counts["unverified"]+=1
                    continue
                assert e["kind"] in ("权","息") and e["date"]<=day<=ASOF,(code,e)
                assert not e.get("record") or e["record"]<=e["date"],(code,e)
                assert not e.get("announced") or e["announced"]<=e["date"],(code,e)
                counts["actionDays"]+=1
                counts["nextBar"]+=int("at" in e)
                counts["noVisibleChange"]+=int(day not in changes)
                mapped.add(day)
            counts["matchedChanges"]+=len(changes & mapped)
        assert counts["refChanges"]==counts["matchedChanges"]+counts["unverified"]
        return dict(counts)
    finally:
        db.close()


def cross(code,start,end):
    symbol="sh000300" if code=="hs300" else ("sh" if code.startswith("6") else "sz")+code
    url=f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={symbol},day,{start},{end},320,"
    data=json.loads(fetch(url))["data"][symbol]["day"]
    reference={r[0]:tuple(map(float,r[1:5])) for r in data if start<=r[0]<=end}
    db=connect()
    local={r[0]:tuple(r[1:5]) for r in get(db,code) if start<=r[0]<=end}
    db.close()
    dates=sorted(set(local)|set(reference))
    if not local or not reference:
        raise ValueError("无共同区间")
    diff=[d for d in dates if local.get(d)!=reference.get(d)]
    both=set(local)&set(reference)
    same_close=sum(local[d][1]==reference[d][1] for d in both)
    delta=[round(max(abs(local[d][i]-reference[d][i]) for d in both),4) for i in range(4)]
    return [code,start,end,len(local),len(reference),len(dates)-len(diff),",".join(diff),url,same_close,*delta]


def cross_all():
    dest=DATA/"evidence"/"prices.csv"
    table=[]
    for case in SOURCES:
        try:
            line=cross(*case)
        except (ValueError, OSError, KeyError, TypeError) as exc:
            print("No comparison",case,str(exc)[:80],flush=True)
            if getattr(exc,"code",None) in (401,403,429,501):
                break
        else:
            table.append(line)
            print(line[:6],line[6][:50],flush=True)
        time.sleep(1)
    if len(table)!=len(SOURCES) and dest.exists():
        raise ValueError("来源不完整，保留上一次核对结果")
    with dest.open("w",encoding="utf-8-sig",newline="") as out:
        writer=csv.writer(out)
        writer.writerow(("code","start","end","local","reference","same_ohlc","different_dates","source","same_close","max_open","max_close","max_high","max_low"))
        writer.writerows(table)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--cross",action="store_true")
    args=cli.parse_args()
    print(audit(),flush=True)
    if distributions.FILE.is_file():
        print(audit_actions(),flush=True)
    if args.cross:
        cross_all()
