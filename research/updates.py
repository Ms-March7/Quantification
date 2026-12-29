"""One explicit, bounded EOD update. Nothing is scheduled or downloaded at startup."""
from __future__ import annotations

import datetime as dt
import sqlite3
import threading
import time
from contextlib import closing
from urllib.error import HTTPError

from . import market, quotes, storage
from .codec import decode, digest, encode
from .rules import DELIST, MERGER

RETIRED = {DELIST[0], MERGER[0]}
LIMIT = 16 * 1024
WINDOW = 31
OVERLAP = 5


class Incomplete(ValueError):
    """A user-readable reason why this batch cannot be committed."""


def sessions(after, now):
    """The benchmark must subsequently confirm these potential trading days."""
    now = now.astimezone(quotes.CN)
    first = dt.date.fromisoformat(after)
    last = now.date() - dt.timedelta(days=int(now.time() < dt.time(15, 30)))
    days = []
    for step in range(1, min((last - first).days, WINDOW) + 1):
        day = first + dt.timedelta(days=step)
        if quotes.session(dt.datetime.combine(day, dt.time(12), quotes.CN)) != "休市日":
            days.append(day.isoformat())
    return days


def plan():
    if not market.DB.is_file():
        raise Incomplete("请先准备本地历史日线")
    with closing(market.connect()) as db:
        end = market.history_end(db)
        codes = set(market.membership())
        ready = {k for k, n, day in db.execute("SELECT code,rows,asof FROM daily")
                 if n > 0 and day and day >= end}
        if codes - ready:
            raise Incomplete("本地日线库不完整，请先校验并补齐原始样本")
    active = ["hs300", *sorted(codes - RETIRED - {"hs300"})]
    dates = sessions(end, quotes.now())
    return dict(end=end, target=dates[-1] if dates else end, total=len(active),
                limit=len(active) * (LIMIT + 1), sessions=len(dates)), active, dates


def tails(db, codes, end):
    if market.history_end(db) != end:
        raise Incomplete("本地日线库已变化，请重新检查")
    checks = storage.check_records(db)
    recent = {}
    for code in codes:
        rows = market.get(db, code)
        if rows[-1][0] > end:
            raise Incomplete(f"{code} 已有超出共同区间的数据，请先校验")
        recent[code] = rows[-OVERLAP:]
    return checks, recent


def fetch(code, previous, end, dates):
    # Unexplained holes, corrections to the overlap and partial market days fail closed.
    closed = set()
    url, rows = market.download(code, dates[-1], start=previous[0][0], limit=LIMIT, closed=closed)
    if [row for row in rows if row[0] <= end] != previous:
        raise Incomplete(f"{code} 与本地重叠日线不一致，请核对来源")
    extra = [r for r in rows if r[0] > end]
    actual = [r[0] for r in extra]
    if any(day not in dates for day in actual) or actual != sorted(set(actual)):
        raise Incomplete(f"{code} 返回的交易日期异常")
    if code == "hs300":
        if not actual or actual[-1] != dates[-1] or any(r[6] <= 0 for r in extra):
            raise Incomplete("沪深 300 尚未提供完整收盘数据，请稍后再试")
        if any(d not in actual and int(d[:4]) in quotes.HOLIDAYS for d in dates):
            raise Incomplete("沪深 300 交易日历存在缺口，暂缓更新")
    elif any(d not in actual and d not in closed for d in dates):
        raise Incomplete(f"{code} 日线不齐或停牌待核，未补造价格")
    return url, extra


def commit(db, checks, end, target, patches):
    """Verify the previous snapshot again under SQLite's writer lock and publish once."""
    storage.guard(db, market.DB.stat().st_size + 2 * storage.MIB)
    stamp = dt.datetime.now(dt.timezone.utc).isoformat()
    added = 0
    with db:
        db.execute("BEGIN IMMEDIATE")
        if (market.history_end(db) != end or storage.check_records(db) != checks
                or set(patches) != set(market.membership()) - RETIRED):
            raise Incomplete("本地库或股票池已变化，请重新检查")
        for code, (url, extra) in patches.items():
            if not extra:
                db.execute("UPDATE daily SET asof=? WHERE code=?", (target, code))
                continue
            rows = market.get(db, code) + extra
            payload = encode(rows)
            if decode(payload) != rows:
                raise Incomplete(f"{code} 新增日线编码核对失败")
            db.execute("""UPDATE daily SET last=?,rows=?,asof=?,source=?,fetched=?,sha256=?,raw_gz=?
                        WHERE code=?""",
                       (rows[-1][0], len(rows), target, url, stamp, digest(rows), payload, code))
            added += len(extra)
        for code in RETIRED & set(checks):
            db.execute("UPDATE daily SET asof=? WHERE code=?", (target, code))
        db.execute("CREATE TABLE IF NOT EXISTS history_state (id INTEGER PRIMARY KEY CHECK(id=1), through TEXT NOT NULL)")
        db.execute("INSERT OR REPLACE INTO history_state VALUES (1,?)", (target,))
        if market.history_end(db) != target:
            raise Incomplete("交易日历校验失败")
        storage.check_records(db)
    return added


class HistoryUpdate:
    """At most one manual job per server. Keep only validated deltas for short retries."""

    def __init__(self, lock, release, interval=.95):
        self.lock, self.release, self.interval = lock, release, interval
        self.guard = threading.RLock()
        self.stop = threading.Event()
        self.state = {"phase": "idle", "done": 0}
        self.staged, self.key, self.expiry = {}, None, 0.

    def report(self, **fields):
        with self.guard:
            self.state.update(fields)
            return self.state.copy()

    def status(self):
        with self.guard:
            if self.state["phase"] in ("checking", "running", "stopping", "saving"):
                return self.state.copy()
            try:
                info, _, _ = plan()
            except Incomplete as exc:
                return dict(phase="blocked", message=str(exc))
            except (OSError, sqlite3.Error, TypeError, ValueError):
                return dict(phase="blocked", message="本地日线不可用，请先校验")
            if self.state.get("target") != info["target"] or self.state.get("end") != info["end"]:
                return dict(info, phase="idle", done=0)
            return {**self.state, **info}

    def start(self):
        with self.guard:
            state = self.status()
            if state["phase"] not in ("idle", "done", "failed", "paused") or not state.get("sessions"):
                return state
            self.stop.clear()
            self.state = dict(state, phase="checking", message="正在校验原始日线", done=0, code="")
            threading.Thread(target=self.run, daemon=True, name="history-update").start()
            return self.state.copy()

    def cancel(self):
        with self.guard:
            if self.state["phase"] in ("running", "checking"):
                self.stop.set()
                return self.report(phase="stopping", message="正在暂停")
            return self.status()

    def run(self):
        try:
            self.update()
        except Incomplete as exc:
            self.report(phase="failed", message=str(exc))
        except Exception as exc:
            # Do not expose paths or service URLs to the client.
            code = self.state.get("code", "")
            if self.state["phase"] in ("checking", "saving"):
                message = "本地校验或写入失败，请检查日线完整性和磁盘余量"
            elif getattr(exc, "code", None) in (401, 403, 429):
                message = "数据源暂不允许继续读取，已停止"
            else:
                message = f"{code} 收盘数据暂不可用，请稍后重试"
            self.report(phase="failed", message=message)
        finally:
            if self.stop.is_set():
                self.report(phase="paused", message="更新已暂停，保留原有日线")

    def update(self):
        info, codes, dates = plan()
        if not dates or info["end"] != self.state["end"] or info["target"] != self.state["target"]:
            raise Incomplete("可更新日期已变化，请重新检查")
        storage.check_space(market.DB.stat().st_size + 2 * storage.MIB)
        with closing(market.connect()) as db:
            db.execute("BEGIN")
            checks, recent = tails(db, codes, info["end"])
        key = (checks, info["end"], info["target"])
        if self.key != key or time.monotonic() > self.expiry:
            self.staged = {}
        self.key = key
        self.expiry = time.monotonic() + 1800
        for code in codes:
            if self.stop.is_set():
                return
            self.report(phase="running", done=len(self.staged), code=code, message="核对并补齐日线")
            if code not in self.staged:
                if self.staged and self.stop.wait(self.interval):
                    return
                try:
                    self.staged[code] = fetch(code, recent[code], info["end"], dates)
                except HTTPError as exc:
                    # Never retry access/rate denials or disregard a provider's requested delay.
                    if exc.code not in (502, 503, 504) or (exc.headers and exc.headers.get("Retry-After")):
                        raise
                    if exc.fp is not None:
                        exc.close()
                    self.report(message=f"{code} 数据源短时不可用，稍后重试一次")
                    if self.stop.wait(3):
                        return
                    self.report(message="核对并补齐日线")
                    self.staged[code] = fetch(code, recent[code], info["end"], dates)
            if code == "hs300":
                dates = [r[0] for r in self.staged[code][1]]
        with self.guard:
            if self.stop.is_set():
                return
            self.report(phase="saving", done=len(codes), message="正在复核并保存", code="")
        with self.lock:
            with closing(market.connect()) as db:
                if market.history_end(db) != info["end"]:
                    raise Incomplete("本地库已更新，请重新检查")
            with closing(market.connect(True, existing=True)) as db:
                added = commit(db, checks, info["end"], info["target"], self.staged)
            self.release()
        self.staged.clear()
        self.report(phase="done", end=info["target"], message=f"已追加 {added} 根日线", added=added)
