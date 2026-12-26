"""Fixed validation subset, selected by 2022 ETF ranks, never by sign or prediction."""
import csv
import time
from tools.flow_cases import OUT, SAMPLE, observation
from research.market import universe

# Parameters inspected on the discovery list are frozen before reading these public pages.
FROZEN_MODEL = "0.55*(C-ref) + 0.35*(C-O) + 0.20*(C-VWAP), divided by 1.10*true_range"


def selection():
    return [k for k,row in universe().items() if int(row["rank"])<=25 and k not in SAMPLE]


def collect():
    file = OUT/"flow_validation.csv"
    checked = OUT/"coverage.csv"
    names = universe()
    candidates = selection()
    old = set()
    if checked.exists():
        with checked.open(encoding="utf-8-sig") as f:
            records = list(csv.DictReader(f))
            old = {r["code"] for r in records if r["status"]!="unavailable"}
        if len(old)<len(records):
            with checked.open("w",encoding="utf-8-sig",newline="") as target:
                w=csv.DictWriter(target,fieldnames=("code","name","count","status"))
                w.writeheader()
                w.writerows(r for r in records if r["status"]!="unavailable")
    with file.open("a",encoding="utf-8-sig",newline="") as out, checked.open("a",encoding="utf-8-sig",newline="") as cov:
        rows,coverage = csv.writer(out),csv.writer(cov)
        if not out.tell():
            rows.writerow(["code","date","net","dark","visible"])
        if not cov.tell():
            coverage.writerow(["code","name","count","status"])
        for k in candidates:
            if k in old:
                continue
            try:
                _,info = observation(k)
            except (ValueError,OSError) as e:
                if getattr(e,"code",None) in (401,403,429):
                    print("停止访问",e)
                    break
                status = "missing" if isinstance(e,ValueError) or getattr(e,"code",None)==404 else "unavailable"
                print(k,status,flush=True)
                coverage.writerow([k,names[k]["name"],0,status])
            else:
                rows.writerows(info)
                coverage.writerow([k,names[k]["name"],len(info),"ok"])
                print(k,len(info),flush=True)
            out.flush()
            cov.flush()
            time.sleep(1.8)


if __name__=="__main__":
    print("Frozen before collection",FROZEN_MODEL,len(selection()),flush=True)
    collect()
