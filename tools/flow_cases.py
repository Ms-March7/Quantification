"""Independent observations of published third-party flow signs. No login, no vendor export."""
import csv
import datetime as dt
import gzip
import html
import json
import re
import time
import urllib.error
import urllib.request
from pathlib import Path

OUT = Path(__file__).resolve().parents[1]/'data'/'evidence'
# Links appearing in public netflow-ranking, darkpool-ranking and daily-digest on 2026-12-25.
SAMPLE = "002439 600392 688981 002268 000795 000837 601398 000888 601288 600111 603232 600120 002104 688629 603906 002212 300059 002235 603221 002119 600293 002969 003040 603696 002889 605179 002368 603122 002101".split()
BASE = 'https://www.darkflow.work/stock/'
CUTOFF = '2026-12-25'


def measure(text):
    s = text.strip().replace("−", "-").replace(",","")
    m = re.fullmatch(r"([+-]?\d+(?:\.\d+)?)(亿|万|元)?", s)
    if not m:
        return None
    unit = {None:1, "元":1, "万":10_000, "亿":100_000_000}[m[2]]
    return float(m[1])*unit


def observation(code):
    with urllib.request.urlopen(BASE+code, timeout=10) as res:
        doc = res.read(500_000)
        if doc.startswith(b"\x1f\x8b"):
            doc = gzip.decompress(doc)
    text = doc.decode("utf-8")
    title = re.search(r"<title>([^<（]+)（(\d+)）", text)
    if not title or title[2]!=code or "合计净额" not in text:
        raise ValueError('page changed')
    info = []
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", text,re.S):
        cells = [html.unescape(re.sub("<[^>]*>", "", v)).strip()
                 for v in re.findall(r"<td[^>]*>(.*?)</td>",tr,re.S)]
        if len(cells) != 5:
            continue
        day = dt.date.fromisoformat(cells[0]).isoformat()
        if day>CUTOFF:
            continue
        dark,visible,total = [measure(x) for x in cells[1:4]]
        if None in (dark,visible,total) or total == 0:
            continue
        if abs(dark+visible-total)>1_600_000:
            raise ValueError("amounts inconsistent on "+day)
        info.append([code,day,1 if total>0 else -1,(dark>0)-(dark<0),(visible>0)-(visible<0)])
    if not info:
        raise ValueError("no usable dates")
    return title[1],info


def collect():
    OUT.mkdir(exist_ok=True)
    file = OUT/'flow_signs.csv'
    key = OUT/'extra.json'
    names = json.loads(key.read_text('utf-8')) if key.exists() else {}
    rows = []
    if file.exists():
        with file.open(encoding='utf-8-sig') as f:
            rows = list(csv.reader(f))[1:]
    for code in SAMPLE:
        if any(r[0]==code for r in rows) and code in names:
            continue
        try:
            name,info=observation(code)
            rows.extend(info)
            names[code]=name
            key.write_text(json.dumps(names,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
            with file.open('w',newline='',encoding='utf-8-sig') as f:
                writer = csv.writer(f)
                writer.writerow(['code','date','net','dark','visible'])
                writer.writerows(rows)
            print(code,name,len(info),flush=True)
        except (OSError,ValueError) as e:
            print(code,str(e)[:120],flush=True)
            if getattr(e,'code',None) in (401,403,429):
                break
        time.sleep(1.1)
    print("Done",len(names),len(rows))


if __name__=='__main__':
    collect()
