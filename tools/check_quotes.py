"""One-shot verification only. A completed archive date is required for matched price checks."""
import time
from collections import Counter
from research.indicators import series
from research.preview import evaluate
from research.quotes import snapshot
from research.themes import watchlists


def check():
    counts=Counter()
    seen=set()
    for label,rows in watchlists().items():
        codes=[r["code"] for r in rows if r["code"] not in seen]
        if not codes:
            continue
        payload=snapshot(codes)
        for b in payload["books"]:
            k=b["code"][2:]
            seen.add(k)
            counts["symbols"]+=1
            counts["shares" if b["volume_divisor"]==100 else "lots"]+=1
            x=evaluate(b)
            history=series(k)
            day=history.get(x["date"])
            if not x["closed"] or day is None:
                counts["unmatchedSession"]+=1
                continue
            counts["closed"]+=1
            prices=(b["open"],b["high"],b["low"],b["last"])
            if (day.o,day.h,day.l,day.c)!=prices:
                print("OHLC mismatch",k,prices)
                counts["priceError"]+=1
            if abs(b["volume"]-day.hands)>1.1 or abs(b["amount"]-day.amount*10000)>10000:
                print("Units or close cutoff mismatch",k)
                counts["unitError"]+=1
            if (day.confirm!=x["signals"]["confirm"] or round(day.activity,2)!=round(x["activity"],2) or
                    round(day.pressure,2)!=round(x["flows"]["pressure"],2)):
                print("Study difference",k,round(day.pressure,4),round(x["flows"]["pressure"],4))
                counts["studyDiff"]+=1
        time.sleep(.5)
    print(dict(counts))
    if counts["priceError"] or counts["unitError"]:
        raise SystemExit(1)


if __name__=="__main__":
    check()
