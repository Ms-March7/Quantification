"""Explicit, resumable end-of-day import. No subscription or per-visit download."""
from __future__ import annotations

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, wait, FIRST_COMPLETED
from contextlib import closing
import os
import sqlite3
import zlib
import json
import http.client
import threading
import time
import urllib.error

from . import breadth_source as src, breadth_store as cache, breadth_risk, quotes, storage

ERRORS = (OSError, ValueError, KeyError, TypeError, IndexError, ArithmeticError, http.client.HTTPException)
LABELS = {"p":"日线", "b":"PB", "e":"PE"}


def prepare(db, feed, region, now, cal=None):
    old = cache.read(db,"status") or {}
    stamp = now.date().isoformat()
    if (old.get("version")==cache.VERSION and old.get("checked")==stamp
            and old.get("cutoff")==src.through_date(region,now)):
        return old,cache.read(db,"calendar"),cache.read(db,"members")
    cal = cal or src.calendar(feed, region, now)
    if (old.get("through")==cal["through"] and old.get("version")==cache.VERSION
            and cache.read(db,"calendar")==cal and old.get("checked")==stamp):
        old["cutoff"] = src.through_date(region,now)
        return old,cal,cache.read(db,"members")
    listing = src.universe(feed, region, cal["through"])
    members = listing["members"]
    stats = dict(region=region,version=cache.VERSION,date=listing["date"],checked=stamp,
                 cutoff=src.through_date(region,now),
                 total=len(members),through=cal["through"],signals=cal["signals"],
                 boards=dict(Counter(v[1] for v in members.values())),done=0,errors=0,ready=False)
    with db:
        if old.get("version") != cache.VERSION or cache.read(db,"calendar") != cal:
            db.execute("DELETE FROM items")
        else:
            stats.update({k:old[k] for k in ("ready","done","errors","counts","finance") if k in old})
            if members != cache.read(db,"members"):
                stats["ready"] = False
        cache.save(db, "members",members)
        cache.save(db, "calendar",cal)
        cache.save(db, "status",stats)
    return stats,cal,members


def pull(feed, region, cal, by_day, task):
    kind,code = task[0],task[1:]
    try:
        if kind == "p":
            rows = src.get_bars(feed, region, code, cal)
            return cache.pack_stock(rows,cal,by_day), ""
        metric = "pb" if kind=="b" else "pe"
        return src.hk_ratios(feed, code, metric, cal["signals"]), ""
    except urllib.error.HTTPError as exc:
        if exc.code in (401,403,429) or exc.headers and exc.headers.get("Retry-After"):
            raise RuntimeError(f"数据源限制访问（{exc.code}），已保存进度") from exc
        return None, f"HTTP {exc.code}"
    except ERRORS as exc:
        return None, type(exc).__name__


def acquire(db, feed, stats, cal, members, notify=lambda s:None, stop=lambda:False):
    region = stats["region"]
    by_day = cache.windows(cal)
    if region=="hk":
        cal = dict(cal,listed=(cache.read(db,"history") or {}).get("listed",{}))
    # Interleave exchanges. An interrupted run is never published as complete.
    codes = sorted(members, key=lambda k:(k[::-1],k))
    kinds = "pbe" if region=="hk" else "p"
    desired = {kind+code for code in codes for kind in kinds}
    known = {row[0] for row in db.execute("SELECT key FROM items")} & desired
    counts = Counter(k[0] for k in known)
    queues = {"bars":iter("p"+code for code in codes if "p"+code not in known)}
    if region=="hk":
        queues["values"] = iter(k+code for code in codes for k in "be" if k+code not in known)
    failed, streak, invalid, futures = Counter(), Counter(), Counter(), {}
    total = len(desired)
    start = time.monotonic()
    done = len(known)

    def checkpoint():
        storage.check_space(512*1024)
        stats.update(done=done,totalSteps=total,errors=sum(failed.values()),counts=dict(counts),
                     wire=sum(feed.received.values()),elapsed=round(time.monotonic()-start),
                     failures=dict(+failed))
        if stats["stage"]=="retry":
            stats["label"] = "补查中断的行情与估值请求"
        cache.save(db,"status",stats)
        db.commit()
        notify(dict(stats))

    paused = set()
    retry = {}
    def enqueue(group):
        if group in paused or stop():
            return
        task = next(queues[group], None)
        if task:
            futures[pool.submit(pull,feed,region,cal,by_day,task)] = (group,task)

    stats.pop("label",None)
    stats["stage"] = "prices"
    if done < total:
        stats["ready"] = False
    last_write = time.monotonic()
    checkpoint()
    with ThreadPoolExecutor(max_workers=2*len(queues), thread_name_prefix="breadth") as pool:
        try:
            # One delayed second pass for isolated transport errors. Missing symbols,
            # rejected redirects and unverified records are never converted to zeroes.
            for attempt in range(2):
                if attempt:
                    if stop() or paused or not retry:
                        break
                    queues = {group:iter([key for key,(g,_) in retry.items() if g==group]) for group in queues}
                    stats["stage"] = "retry"
                    notify(dict(stats,label=f"补查 {len(retry):,} 个传输中断的请求"))
                for key in queues:
                    enqueue(key)
                    enqueue(key)
                while futures:
                    completed,_ = wait(futures,return_when=FIRST_COMPLETED)
                    for future in completed:
                        group,task = futures.pop(future)
                        data,error = future.result()
                        if attempt:
                            failed[retry[task][1]] -= 1
                        else:
                            done += 1
                        if error:
                            failed[error] += 1
                            temporary = error.startswith("HTTP 5") or error in (
                                "TimeoutError","ConnectionResetError","URLError","RemoteDisconnected","IncompleteRead",
                                "ConnectionAbortedError","JSONDecodeError","SSLEOFError")
                            if not attempt and temporary:
                                retry[task] = group,error
                            streak[group] = streak[group]+1 if temporary else 0
                            invalid[group] += 1
                            if (streak[group]>=5 or
                                    invalid[group]>=15 and counts[task[0]]<.80*len(members)):
                                paused.add(group)
                        else:
                            if task[0]=="p":
                                cache.put(db,task,data)
                            else:
                                cache.save(db,task,data)
                            counts[task[0]] += 1
                            streak[group] = invalid[group] = 0
                        if (done % 20 == 0 and not attempt) or time.monotonic()-last_write >= 4:
                            checkpoint()
                            last_write = time.monotonic()
                        enqueue(group)
        finally:
            checkpoint()
    if paused:
        raise RuntimeError("部分来源连续未响应，已保留进度，请稍后继续")
    if stop():
        return False
    if any(counts[k] < .80*len(members) for k in kinds):
        raise ValueError("数据源覆盖不足八成，进度已保存，可稍后继续")
    return True


def show(stats):
    if (stats.get("done",0) % 200 == 0 or stats.get("done") == stats.get("totalSteps") or stats.get("ready")):
        print(json.dumps(stats,ensure_ascii=False),flush=True)


def run(region, notify=show, stop=lambda:False):
    if region not in src.MARKETS:
        raise ValueError("请选择市场")
    with cache.writer(region):
        return _sync(region,notify,stop)


def _sync(region, notify, stop):
    from . import breadth_facts as facts
    feed = src.Feed()
    now = quotes.now()
    previous = cache.meta(region)
    pending = bool(previous.get("ready"))
    calendar = None
    draft = cache.meta(region,True) if pending else previous
    if pending and draft.get("ready") and draft.get("version")==cache.VERSION:
        if (draft["through"]>previous["through"] or
                (draft["through"]==previous["through"] and draft.get("format")==2 and previous.get("format")!=2)):
            if cache.check_pending(region)!=draft:
                raise ValueError("待发布数据在核对期间发生变化，已保留现有版本")
            swap_generation(region)
            notify(draft)
            return draft
        raise ValueError("发现同日临时缓存，请先检查本机同步状态")
    if not draft or draft.get("version")!=cache.VERSION:
        if (pending and previous.get("format")==2
                and previous["through"]==src.through_date(region,now)):
            notify(previous)
            return previous
        calendar = src.calendar(feed,region,now)
        if pending and calendar["through"]<previous["through"]:
            raise ValueError("来源数据早于本机最新交易日，已保留现有版本")
        if (pending and calendar["through"]==previous["through"]
                and previous.get("version")==cache.VERSION and previous.get("format")==calendar.get("format")):
            notify(previous)
            return previous
        storage.check_space(cache.CAP[region])
    if (draft.get("version")==cache.VERSION and draft.get("archiveThrough")) or (calendar or {}).get("format")==2:
        from . import breadth_archive
        stats = breadth_archive.create(region,feed,now,calendar,draft,pending,notify,stop)
        if not stats.get("ready"):
            raise ValueError("历史库未通过发布检查")
        if pending:
            swap_generation(region)
        notify(stats)
        return stats
    with closing(cache.connect(region,True,pending=pending)) as db:
        db.execute("PRAGMA busy_timeout=30000")
        # A saved partial generation is tied to its calendar. Resuming the next day
        # must not mix dates or download thousands of successful requests again.
        if draft.get("version")==cache.VERSION and draft.get("through") and not draft.get("ready"):
            stats,cal,members = draft,cache.read(db,"calendar"),cache.read(db,"members")
        else:
            stats,cal,members = prepare(db,feed,region,now,calendar)
        facts.collect(db,feed,stats,cal,members,notify,stop)
        history = cache.read(db,"history") or {"archive":{}}
        if region=="cn":
            if stop():
                return
            prior = {}
            if pending:
                with closing(cache.connect(region)) as old:
                    prior = cache.read(old,"history") or {}

            def checkpoint(first):
                if first:
                    notify(dict(stats,stage="finance",label=f"核对 {first[:7]} 起的沪市风险公告"))
                with db:
                    cache.save(db,"history",history)

            notify(dict(stats,stage="finance",label="核对风险警示与新股上市日期"))
            breadth_risk.collect(feed,cal,history,prior,checkpoint,stop)
        stats["archive"] = len(history["archive"])
        symbols = members|history["archive"]
        if not acquire(db,feed,stats,cal,symbols,notify,stop) or stop():
            return
        stats.pop("label",None)
        notify(dict(stats,label="检查行情与公告覆盖",stage="verify"))
        facts.publish(db,stats,cal,members,lambda _:None)
    if pending:
        # Only a successfully checked generation replaces the current one.
        # A cancelled or failed update leaves the previous screen readable.
        swap_generation(region)
    notify(stats)
    return stats


def swap_generation(region):
    # Windows will not replace a database while the previous selection is being read.
    for attempt in range(25):
        try:
            os.replace(cache.location(region,True),cache.location(region))
            return
        except PermissionError:
            if attempt==24:
                raise RuntimeError("缓存读写繁忙，完整的新数据已保留，请稍后继续同步")
            time.sleep(.5)


class Updates:
    """An explicit local operation. Navigating away never queues an additional job."""
    def __init__(self):
        self.lock = threading.RLock()
        self.running = None
        self.events = {}
        self.cancel = threading.Event()

    def state(self, region):
        if region not in src.MARKETS:
            raise ValueError("全市场参数无效")
        with self.lock:
            external = self.running!=region and cache.writing(region)
            active = cache.view_meta(region)
            draft = cache.view_meta(region,True)
            locked = bool(active.get("locked") or draft.get("locked"))
            if locked and self.running!=region:
                external = True
            invalid = bool(active.get("invalid") or draft.get("invalid"))
            partial = draft or (active if not active.get("ready") else {})
            step = {} if external else self.events.get(region,{})
            phase = step.get("stage",partial.get("stage",""))
            if phase=="prices":
                done = step.get("done",partial.get("done",0))
                total = step.get("totalSteps",partial.get("totalSteps",0))
                progress = round(100*done/total,1) if total else 0
                label = f"日线与估值 · {done:,} / {total:,}"
            else:
                progress = step.get("progress",partial.get("progress",0))
                label = step.get("label","") or partial.get("label","") or ("正在写入本地数据" if locked else "")
            result = dict(active)
            result.update(region=region,ready=bool(active.get("ready")),running=self.running==region,
                          external=external,busy=self.running is not None or external,progress=progress,label=label,
                          partial=bool(partial) and not invalid,invalid=invalid,
                          error="缓存信息无法读取，请先保留原文件，再清理并重新同步" if invalid else step.get("error",""),
                          paused=bool(step.get("paused")),pendingEnd=partial.get("through"),
                          cap=cache.CAP[region],size=sum(p.stat().st_size for p in
                          (cache.location(region),cache.location(region,True),
                           cache.location(region,sources=True)) if p.is_file()))
            return result

    def _worker(self, region):
        def change(info):
            with self.lock:
                self.events[region] = info
        try:
            run(region,change,self.cancel.is_set)
            change({"paused":self.cancel.is_set()})
        except InterruptedError:
            change({"paused":True})
        except (ValueError,RuntimeError) as exc:
            message = str(exc) if not isinstance(exc,json.JSONDecodeError) else "数据源格式暂不可用"
            change(dict(error=message[:90]))
        except (OSError,sqlite3.Error,LookupError,ArithmeticError,TypeError,zlib.error,http.client.HTTPException):
            change(dict(error="行情源或本地缓存暂不可用，进度已保存，请稍后继续"))
        finally:
            with self.lock:
                self.running = None

    def control(self, request):
        if not isinstance(request,dict) or set(request)!={"pool","action"}:
            raise ValueError("请指定市场和操作")
        region, action = request["pool"], request["action"]
        if region not in ("cn","hk") or action not in ("sync","pause","clear"):
            raise ValueError("全市场参数无效")
        with self.lock:
            if action=="pause":
                if self.running==region:
                    self.cancel.set()
            elif self.running:
                raise ValueError("请等当前同步完成，或先暂停同步")
            elif cache.writing(region):
                raise ValueError("该市场正在其他进程中同步")
            elif action=="sync":
                self.cancel.clear()
                self.events[region] = dict(label="正在核对交易日历")
                self.running = region
                threading.Thread(target=self._worker,args=(region,),daemon=True,name="exchange-update").start()
            else:
                with cache.writer(region):
                    for pending,sources in ((True,False),(False,True),(False,False)):
                        path = cache.location(region,pending,sources=sources)
                        if path.is_file():
                            # Journal recovery belongs to SQLite, never delete a live journal.
                            with closing(cache.connect(region,pending=pending,cleanup=True,sources=sources)) as db:
                                db.execute("BEGIN EXCLUSIVE")
                                db.rollback()
                            path.unlink()
                self.events.pop(region,None)
            return self.state(region)


update = Updates()


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("region",choices=src.MARKETS)
    args = cli.parse_args()
    run(args.region)
