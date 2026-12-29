"""Collect public daily bars for a small, dated research universe. No account needed."""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import gzip
import io
import hashlib
import json
import math
import re
import sqlite3
import time
import urllib.request
from .codec import canonical,decode,encode
from .publicfeed import NoRedirect
from .paths import BASE, DATA, DB, LOCAL, checked_file, ensure_directory

ASOF = "2026-12-25"
AUX = {"000829": "天音控股", "300730": "科创信息", "300579": "数字认证",
       "000001": "平安银行", "000858": "五粮液", "002594": "比亚迪", "002475": "立讯精密",
       "000333": "美的集团", "002415": "海康威视", "000725": "京东方A", "002230": "科大讯飞",
       "600392": "盛和资源", "002439": "启明星辰", "002268": "电科网安", "000795": "英洛华",
       "688981": "中芯国际", "000063": "中兴通讯", "002371": "北方华创", "600580": "卧龙电驱"}


def universe():
    with (DATA / "universe.csv").open(encoding="utf-8-sig", newline="") as f:
        return {r["code"]: r for r in csv.DictReader(f)}


def membership():
    symbols = {"hs300": "沪深300", "000829": "天音控股"}
    symbols.update({k:v["name"] for k,v in universe().items()})
    symbols.update(AUX)
    extra = DATA / "evidence" / "extra.json"
    if extra.exists():
        for code, name in json.loads(extra.read_text("utf-8")).items():
            symbols.setdefault(code, name)
    for file in ("reports.csv", "picks.csv"):
        source = DATA / "evidence" / file
        if source.exists():
            with source.open(encoding="utf-8-sig",newline="") as f:
                for row in csv.DictReader(f):
                    symbols.setdefault(row["code"],row["name"])
    with (DATA/"watch.csv").open(encoding="utf-8-sig",newline="") as f:
        for row in csv.DictReader(f):
            symbols.setdefault(row["code"],row["name"])
    return symbols


def connect(write=False, *, existing=False):
    checked_file(DB)
    if not write:
        return sqlite3.connect(DB.as_uri() + "?mode=ro", uri=True)
    from .storage import check_space
    check_space()
    if existing:
        return sqlite3.connect(DB.as_uri() + "?mode=rw", uri=True)
    ensure_directory(LOCAL)
    conn = sqlite3.connect(DB)
    initialize(conn)
    return conn


def initialize(conn):
    conn.execute("PRAGMA page_size=1024")
    conn.execute("""CREATE TABLE IF NOT EXISTS daily (
    code TEXT PRIMARY KEY,name TEXT,first TEXT,last TEXT,rows INTEGER,asof TEXT,
    source TEXT,fetched TEXT,sha256 TEXT,raw_gz BLOB)""")
    return conn


def history_end(conn=None):
    """Only a complete, committed update may extend the fixed reproduction window."""
    if conn is None:
        if not DB.is_file():
            return ASOF
        conn=connect()
        try:
            return history_end(conn)
        finally:
            conn.close()
    if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='history_state'").fetchone():
        return ASOF
    row=conn.execute("SELECT through FROM history_state WHERE id=1").fetchone()
    if not row:
        return ASOF
    end=dt.date.fromisoformat(row[0]).isoformat()
    if not conn.execute("SELECT 1 FROM daily WHERE code='hs300' AND last>=? AND asof>=?",(end,end)).fetchone():
        raise ValueError("日线更新标记与交易日历不一致")
    return max(ASOF,end)


def series_blob(conn, code):
    row = conn.execute("SELECT raw_gz FROM daily WHERE code=?", (code,)).fetchone()
    if row is None:
        raise KeyError(code)
    return row[0]


def get(conn, code):
    return decode(series_blob(conn, code))


def parse(raw, key, *, closed=None):
    obj = json.loads(raw.decode("gb18030", "replace"))[0]
    if obj.get("status") != 0 or obj.get("code") != key:
        raise ValueError("source identifier or status mismatch")
    result = []
    for rec in obj["hq"]:
        day, op, close, diff, pct, low, high, hands, amount, turn = rec[:10]
        day = dt.date.fromisoformat(day).isoformat()
        if result and day <= result[-1][0]:
            raise ValueError("unordered date " + day)
        o, c, change, lo, hi, v, amt = (float(str(s).replace(",", "")) for s in
                                      (op, close, diff, low, high, hands, amount))
        prev = round(c - change, 3 if key.startswith(("cn_5","cn_1")) else 2)
        tr = None if turn in ("-", "--", "") else float(turn.rstrip("%"))
        if not all(math.isfinite(x) for x in (o, c, change, lo, hi, v, amt, tr or 0)):
            raise ValueError("invalid number " + day)
        if v == 0 and key != "zs_000300":
            if closed is not None:
                closed.add(day)
            continue
        if not (0 < lo <= min(o,c) <= max(o,c) <= hi and v >= 0 and prev > 0 and amt >= 0):
            raise ValueError(f"invalid prices {day} {rec[:10]}")
        result.append([day, o, c, hi, lo, prev, int(v), amt, tr])
    if not result:
        raise ValueError("no data")
    return result


def download(code, end, start="2021-01-01", *, limit=2_000_000, closed=None):
    if not re.fullmatch(r"[01356]\d{5}|920\d{3}|hs300", code):
        raise ValueError("unsupported market")
    key = "zs_000300" if code == "hs300" else "cn_" + code
    start=dt.date.fromisoformat(start).strftime("%Y%m%d")
    end=dt.date.fromisoformat(end).isoformat()
    url = (f"https://q.stock.sohu.com/hisHq?code={key}&start={start}"
           f"&end={end.replace('-','')}&stat=0&order=A&period=d&rt=json")
    # Daily history is a fixed public endpoint. No proxy changes or cross-host redirects.
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect)
    with client.open(url, timeout=12) as req:
        if req.geturl() != url:
            raise ValueError("日线请求地址发生变化")
        raw = req.read(limit+1)
    if len(raw)>limit:
        raise ValueError("日线响应超过本次上限")
    if raw.startswith(b"\x1f\x8b"):
        with gzip.GzipFile(fileobj=io.BytesIO(raw)) as stream:
            raw=stream.read(limit+1)
        if len(raw)>limit:
            raise ValueError("日线解压后超过本次上限")
    rows = parse(raw, key, closed=closed)
    if rows[-1][0] > end:
        raise ValueError("unexpected future bars")
    return url, rows


def collect(end=ASOF, codes=None):
    dt.date.fromisoformat(end)
    from .storage import guard
    stocks = membership()
    conn = connect(True)
    guard(conn)
    todo = [s for s in stocks if (not codes or s in codes) and not conn.execute(
        "SELECT code FROM daily WHERE code=? AND asof>=?", (s, end)).fetchone()]
    errors = {}
    for trial in range(3):
        if not todo:
            break
        if trial:
            time.sleep(6 * trial)
        print(f"Round {trial+1}, {len(todo)} symbols", flush=True)
        for n, code in enumerate(todo, 1):
            try:
                url, rows = download(code, end)
                text = canonical(rows)
                old = conn.execute("SELECT first,last FROM daily WHERE code=?", (code,)).fetchone()
                if old and (old[0] < rows[0][0] or old[1] > rows[-1][0]):
                    raise ValueError("would truncate existing history")
                guard(conn,len(text))
                with conn:
                    conn.execute("INSERT OR REPLACE INTO daily VALUES (?,?,?,?,?,?,?,?,?,?)",
                        (code,stocks[code],rows[0][0],rows[-1][0],len(rows),end,url,
                         dt.datetime.now(dt.timezone.utc).isoformat(),hashlib.sha256(text).hexdigest(),
                         encode(rows)))
                errors.pop(code,None)
                if n % 20 == 0 or n==len(todo):
                    print(n,code,len(rows),rows[-1][0],flush=True)
            except (ValueError, OSError, LookupError, TypeError) as exc:
                errors[code] = str(exc)[:130]
                if len(errors)<=10:
                    print(code, errors[code],flush=True)
                if getattr(exc, "code", None) in (401,403,429):
                    raise SystemExit("Data source unavailable. Stop collection.") from exc
            time.sleep(0.56)
        todo = list(errors)
    print("Inventory", conn.execute("SELECT count(*), sum(rows),max(last) FROM daily").fetchone())
    conn.close()
    if errors:
        print("Missing",errors)
        raise SystemExit(1)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--end",default=ASOF)
    p.add_argument("--codes",nargs="+")
    a = p.parse_args()
    collect(a.end, a.codes)
