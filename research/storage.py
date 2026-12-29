"""Project disk accounting and local-only verification. No network or background cleanup."""
from __future__ import annotations

import argparse
from contextlib import closing
import os
from pathlib import Path
import shutil
import sqlite3
import stat
import tempfile
import zlib

from .codec import decode, digest
from .paths import ACTIONS, BASE, CAPITAL, DATA, DB, FUNDAMENTALS, LOCAL, PREFERENCES, WATCHLIST, REPORTS, checked_file, linked_entry

MIB = 1024**2
DATA_CAP = 32*MIB
MIN_FREE = 2*1024*MIB
# Do not traverse version-control metadata, editor state or dependency trees.
EXCLUDED = {".git", ".idea", ".vscode", ".venv", "venv", "node_modules", "oh_modules", ".hvigor"}


def _project_files():
    """Use the directory metadata once, even while a CPU-intensive backtest is running."""
    pending = [BASE]
    while pending:
        folder = pending.pop()
        try:
            with os.scandir(folder) as entries:
                for item in entries:
                    try:
                        info = item.stat(follow_symlinks=False)
                    except OSError:
                        continue
                    if linked_entry(info):
                        continue
                    if stat.S_ISDIR(info.st_mode):
                        if item.name not in EXCLUDED:
                            pending.append(folder/item.name)
                    elif stat.S_ISREG(info.st_mode):
                        yield folder, item.name, info.st_size
        except OSError:
            continue


def usage():
    breakdown = dict(market=0, actions=0, capital=0, fundamentals=0, reports=0, settings=0, watchlist=0,
                     breadth_cn=0, breadth_hk=0, etf_history=0, localOther=0, evidence=0, other=0)
    report_count = 0
    for folder, name, size in _project_files():
        f = folder/name
        if f == DB or (folder == LOCAL and name in {DB.name+x for x in ("-wal","-journal","-shm")}):
            section = "market"
        elif (folder == LOCAL and name.partition(".")[0] in ("breadth_cn","breadth_hk") and
              name.partition(".")[2].split("-")[0] in ("sqlite3","partial","sources")):
            section = name.partition(".")[0]
        elif folder == LOCAL and name.split("-")[0]=="etf_history.sqlite3":
            section = "etf_history"
        elif f == CAPITAL:
            section = "capital"
        elif f == FUNDAMENTALS:
            section = "fundamentals"
        elif f == ACTIONS:
            section = "actions"
        elif f == WATCHLIST:
            section = "watchlist"
        elif f == PREFERENCES:
            section = "settings"
        elif f.is_relative_to(REPORTS):
            section = "reports"
            report_count += 1
        elif f.is_relative_to(LOCAL):
            section = "localOther"
        else:
            section = "evidence" if f.is_relative_to(DATA) else "other"
        breakdown[section] += size
    total = sum(breakdown.values())
    return dict(bytes=total, localBytes=total-breakdown["evidence"]-breakdown["other"],
                breakdown=breakdown, reports=report_count, free=shutil.disk_usage(BASE).free,
                cap=DATA_CAP, reserve=MIN_FREE, canOpen=hasattr(os,"startfile"))


def check_space(additional=0):
    if shutil.disk_usage(BASE).free < MIN_FREE+additional+4*MIB:
        raise RuntimeError("剩余空间接近 2 GiB，已暂停写入。现有数据仍可读取。")


def guard(db,additional=0):
    check_space(additional)
    page = db.execute("PRAGMA page_size").fetchone()[0]
    db.execute(f"PRAGMA max_page_count={DATA_CAP//page}")
    if DB.exists() and DB.stat().st_size > DATA_CAP:
        raise RuntimeError("行情库已达到 32 MiB 预算。请先检查历史范围。")


def save_bytes(path, data):
    """Write one fixed project file atomically. Leave existing bytes alone on failure."""
    checked_file(path)
    if path.is_file() and path.stat().st_size == len(data) and path.read_bytes() == data:
        return False
    check_space(len(data))
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".guanlan-", suffix=".tmp", delete=False) as f:
        try:
            f.write(data)
            f.close()
            os.replace(f.name,path)
        finally:
            f.close()
            Path(f.name).unlink(missing_ok=True)
    return True


def check_records(db):
    if db.execute("PRAGMA integrity_check").fetchone() != ("ok",):
        raise ValueError("SQLite 完整性校验失败")
    checks = {}
    for code,n,expected,blob,first,last in db.execute("SELECT code,rows,sha256,raw_gz,first,last FROM daily"):
        rows = decode(blob)
        if (not rows or len(rows) != n or digest(rows) != expected
                or (rows[0][0],rows[-1][0]) != (first,last)):
            raise ValueError(f"{code} 日线条数、日期或内容与入库记录不符")
        checks[code] = n,expected
    return checks


def verify():
    """Verify stored content against its own ingest records, independently of current market prices."""
    from .market import ASOF, connect, history_end, membership
    from .distributions import date_of, read_index
    expected = set(membership())
    result = dict(series=0,bars=0,missing=len(expected),distributions=0,actions="missing",
                  daily="missing",asof=ASOF,first="",last="",fundamentals="missing",companies=0)
    if DB.is_file():
        try:
            with closing(connect()) as db:
                db.execute("BEGIN")
                counts = check_records(db)
                result["asof"]=history_end(db)
                covered = {k for k,day in db.execute("SELECT code,asof FROM daily") if day and day>=result["asof"]}
                first,last = db.execute("SELECT min(first),max(last) FROM daily").fetchone()
                result.update(series=len(counts),bars=sum(n for n,_ in counts.values()),
                              missing=len(expected-covered),first=first or "",last=last or "",
                              daily="ok" if expected<=covered else "partial")
        except (sqlite3.Error,OSError,ValueError,EOFError,TypeError,IndexError,zlib.error,OverflowError):
            result["daily"]="invalid"
    if ACTIONS.is_file():
        try:
            index = read_index()
            stocks = index["stocks"]
            for code,items in stocks.items():
                if not isinstance(items,list) or not isinstance(code,str) or not code.isdigit():
                    raise ValueError("分红索引结构不合法")
                dates = [item["date"] for item in items]
                if (any(not date_of(d) or d>index["asof"] for d in dates)
                        or dates != sorted(set(dates))):
                    raise ValueError("分派日期无效、重复或乱序")
            complete = expected-{"hs300"} <= set(stocks) and index["asof"]>=result["asof"]
            result.update(distributions=sum(map(len,stocks.values())),actions="ok" if complete else "partial")
        except (OSError,TypeError,KeyError,ValueError,EOFError,zlib.error):
            result["actions"]="invalid"
    if FUNDAMENTALS.is_file():
        from . import fundamentals
        try:
            doc=fundamentals.load()
            complete=(result["daily"]=="ok" and doc["end"]==result["asof"]
                      and set(doc["stocks"])==set(fundamentals.universe()))
            result.update(fundamentals="ok" if complete else "partial",companies=len(doc["stocks"]))
        except (OSError,TypeError,ValueError,EOFError,OverflowError,RecursionError):
            result["fundamentals"]="invalid"
    from . import breadth_store, etf_archive
    result["etfHistory"] = etf_archive.verify()
    result["breadth"] = breadth_store.verify()
    return result


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--check",action="store_true",help="离线校验行情记录、分红索引和因子财报")
    args = cli.parse_args()
    data = usage()
    print(f"项目 {data['bytes']/MIB:.2f} MiB · local {data['localBytes']/MIB:.2f} MiB · 可用 {data['free']/MIB/1024:.1f} GiB")
    for k,size in data["breakdown"].items():
        print(f"{k:<12} {size/MIB:.3f} MiB")
    print("日线库上限 32 MiB，全 A / 全港历史库另限 1.5 / 1 GiB（更新时另需临时空间），保留 2 GiB 可用空间。五档和界面回测不落盘。")
    if args.check:
        answer = verify()
        print(f"日线 {answer['daily']} · {answer['series']} 条序列 · {answer['bars']:,} 根 K 线 · 缺 {answer['missing']} 条序列")
        print(f"分红 {answer['actions']} · {answer['distributions']:,} 条记录")
        if answer["fundamentals"]!="missing":
            print(f"因子财报 {answer['fundamentals']} · {answer['companies']} 只样本")
        for market,state in answer["breadth"].items():
            print(f"{'全 A' if market=='cn' else '全港'} · {state}")
        if answer["daily"]!="ok" or "invalid" in (answer["actions"],answer["fundamentals"],*answer["breadth"].values()):
            raise SystemExit(1)
