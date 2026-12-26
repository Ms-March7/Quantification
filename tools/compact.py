"""One-off lossless migration of a legacy SQLite panel. Dry run unless --apply is passed."""
from __future__ import annotations

import argparse
import hashlib
import os
import sqlite3
from contextlib import closing

from research.codec import decode,digest,encode
from research.market import DB,connect,initialize
from research.storage import MIB,DATA_CAP,guard,check_records



def migrate(apply=False):
    if DB.is_symlink() or DB.resolve().parent!=DB.parent or not DB.is_file():
        raise ValueError("只处理项目内的常规行情文件")
    before=DB.stat().st_size
    old_signature=hashlib.sha256(DB.read_bytes()).digest()
    with closing(connect()) as src, closing(sqlite3.connect(":memory:")) as out:
        if src.execute("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").fetchall()!=[("daily",)]:
            raise RuntimeError("自定义表或索引存在，已保留原库")
        initialize(out)
        if src.execute("PRAGMA table_info(daily)").fetchall()!=out.execute("PRAGMA table_info(daily)").fetchall():
            raise RuntimeError("检测到结构变化，保留原库")
        checks={}
        for row in src.execute("SELECT * FROM daily ORDER BY code"):
            bars=decode(row[-1])
            if digest(bars)!=row[-2] or len(bars)!=row[4]:
                raise ValueError("原始记录未通过校验 "+row[0])
            blob=encode(bars)
            checks[row[0]]=row[4],row[-2]
            out.execute("INSERT INTO daily VALUES (?,?,?,?,?,?,?,?,?,?)",(*row[:-1],blob))
        out.commit()
        if not checks or check_records(out)!=checks:
            raise RuntimeError("记录不一致")
        size=out.execute("PRAGMA page_count").fetchone()[0]*out.execute("PRAGMA page_size").fetchone()[0]
        print(f"{len(checks)} 序列 / {sum(x[0] for x in checks.values()):,} 日线，逐条数值及每组摘要一致。")
        print(f"{before/MIB:.3f} MiB → {size/MIB:.3f} MiB")
        if not apply or size>=before:
            return
        guard(out,size)
        if size>DATA_CAP:
            raise RuntimeError("超过行情库预算")
        staged=DB.with_name("market.compact.sqlite3")
        with staged.open("xb"):
            pass
        try:
            with closing(sqlite3.connect(staged)) as dest:
                out.backup(dest)
                if check_records(dest)!=checks:
                    raise RuntimeError("新库写入不一致")
            if staged.stat().st_size!=size:
                raise RuntimeError("新库大小异常")
            src.close()
            if hashlib.sha256(DB.read_bytes()).digest()!=old_signature or any(
                    DB.with_name(DB.name+s).exists() for s in ("-wal","-journal","-shm")):
                raise RuntimeError("原库已变动或正在写入")
            os.replace(staged,DB)
            print("已替换并保留全部来源字段。")
        finally:
            if staged.is_file() and not staged.is_symlink():
                staged.unlink()


if __name__=="__main__":
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--apply",action="store_true")
    migrate(ap.parse_args().apply)
