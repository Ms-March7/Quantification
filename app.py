"""观澜 · 本地 A 股策略研究台。只监听 127.0.0.1。Python 3.10+ 标准库。"""
from __future__ import annotations

import argparse
import gzip
import json
import os
import socket
import select
import sqlite3
import threading
import zlib
from collections import OrderedDict
from contextlib import nullcontext
from http.client import HTTPConnection, HTTPException
import webbrowser
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs,urlsplit

from research.evidence import evidence,screen
from research.experiments import analyze,candidates,compare,model_paths
from research.indicators import FIRST,MODELS,FLOWS
from research.market import BASE,ASOF,DB,connect,history_end,membership,universe
from research.updates import HistoryUpdate
from research.quotes import snapshot,hk_rank,now as quote_time
from research.distributions import calendar
from research.tape import tape
from research.themes import overview,watchlists,hk_stocks
from research.preview import evaluate
from research.rules import Settings,FILTERS,SCOPES,FACTORS
from research.storage import usage,verify,save_bytes
from research.paths import LOCAL, ensure_directory, checked_file
from research import preferences,hk_directory,cn_directory,benchmarks,matcher,instruments,simulation
from research import breadth, breadth_store, breadth_sync
from research import etf_history, etf_sync
from research import etf_monitor,rotation,officials,factor_lab,volume_profile,financials,valuation,blend,fundamentals

WEB=BASE/"web"
ASSETS={"/":("index.html","text/html"),"/style.css":("style.css","text/css"),
        "/app.js":("app.js","text/javascript"),"/charts.js":("charts.js","text/javascript"),
        "/mark.svg":("mark.svg","image/svg+xml")}
for script in ("ui","dashboard","cases","live","settings","livechart","pool","strategies","presets","rights","plots","technicals","panels","chartprefs","viewport","storage","watchlist","watchgrid","hkmarket","indexboard","markettools","stars","starred","matcher","quickfind","preferences","folders","studies","layout","quoteclock","sparkline","alerts","alertpanel","sections","library","single","diagnostics",
               "national","etfhistory","etftoday","fundflow","disclosures","rotation","stability","factorlab","volume","quotedetail","valuation","valuegroup","blend","blendview","breadth","stocktree","seats","fundroom","capital","insight"):
    ASSETS[f"/{script}.js"]=(script+".js","text/javascript")
ASSETS["/strategies.css"]=("strategies.css","text/css")
ASSETS["/workspace.css"]=("workspace.css","text/css")
ASSETS["/indexboard.css"]=("indexboard.css","text/css")
ASSETS["/matcher.css"]=("matcher.css","text/css")
ASSETS["/stars.css"]=("stars.css","text/css")
ASSETS["/desktop.css"]=("desktop.css","text/css")
ASSETS["/preferences.css"]=("preferences.css","text/css")
ASSETS["/invest.css"]=("invest.css","text/css")
ASSETS["/desktools.css"]=("desktools.css","text/css")
ASSETS["/research.css"]=("research.css","text/css")
ASSETS["/blend.css"]=("blend.css","text/css")
for sheet in ("stocktree","finance","seats","discovery","etfhistory"):
    ASSETS[f"/{sheet}.css"]=(sheet+".css","text/css")
APP="guanlan-local-1"
work=threading.RLock()  # Historical calculations and publication of a new daily snapshot.
settings_lock=threading.RLock()  # Watchlists and preferences never wait for portfolio calculations.


def info():
    symbols=membership()
    ready=set()
    count=bars=0
    issue=False
    short_series={}
    replay_ranges={}
    end=ASOF
    if DB.is_file():
        try:
            db=connect()
            try:
                db.execute("BEGIN")
                inventory=db.execute("SELECT code,rows,asof,first,last FROM daily").fetchall()
                replay_ranges={k:(first,last) for k,n,_,first,last in inventory if n>0 and k in symbols}
                short_series={k:(first,last,n) for k,n,_,first,last in inventory if 0<n<=260}
                end=history_end(db)
            finally:
                db.close()
            counts=sum(r[1] for r in inventory)
            ready={k for k,n,d,_,_ in inventory if n>0 and d>=end}
            count,bars=len(inventory),counts
        except (sqlite3.Error,OSError,ValueError,TypeError):
            # The storage panel must remain reachable even if the daily file is damaged.
            issue=True
    missing=set(symbols)-ready
    required=set(universe())|{"hs300"}
    pools={r["code"] for rows in watchlists().values() for r in rows}|{"hs300"}
    available=dict(test=not bool(required & missing),strategies=not bool(required & missing),
                   pool=not bool(pools & missing),cases=not missing,replay=not missing,live=True)
    return dict(app=APP,start=FIRST,end=end,referenceEnd=ASOF,settings=Settings(end=end).dump(),available=available,missing=len(missing),historyIssue=issue,
                models=MODELS | FACTORS,volumeFactors=factor_lab.RULES,blend=blend.info(),breadth={k:breadth.info(k) for k in breadth.MARKETS},quoteDetails=True,valuationHistory=True,disclosedPB=True,shortSeries=short_series,replayRanges=replay_ranges,allocations=rotation.METHODS,trends=MODELS,factors=FACTORS,filters=FILTERS,flows=FLOWS,scopes=SCOPES,
                fundCenter=True,etfHistory=True,etfToday=True,etfReplay=True,capitalFlow=True,flowSeries=True,stockTree=True,seatWatch=True,seatRefresh=True,
                reportDepth=financials.DETAIL_PERIODS,
                symbols=symbols,universe=universe(),groups=watchlists(),hkStocks=hk_stocks(),
                library=instruments.directory(),benchmarks=list(benchmarks.catalog().values()),fundsAsOf=benchmarks.ASOF,series=count,bars=bars,storage=usage())


# Store only completed full-market responses. The work lock serializes fills.
# Metadata, previews and individual filings always read the live snapshot.
REPLAY_BYTES = 16*1024*1024
_replays = OrderedDict()


def json_bytes(doc):
    return json.dumps(doc,ensure_ascii=False,allow_nan=False,separators=(",",":")).encode("utf-8")


def replay_gzip(params,check):
    check()
    status = breadth_store.meta(params["pool"])
    stamp = status.get("fetched")
    key = (stamp,status.get("fingerprint"),json_bytes(params))
    if stamp and status.get("ready") and key in _replays:
        _replays.move_to_end(key)
        return _replays[key]
    result = breadth.run(params,check=check)
    check()
    blob = gzip.compress(json_bytes(result),compresslevel=2,mtime=0)
    # A concurrent publication can race the metadata read. Do not file
    # the response under a different generation, even for the same end date.
    if stamp and result.get("fetched")==stamp and status.get("ready") and len(blob)<=REPLAY_BYTES:
        while _replays and (len(_replays)>=8 or sum(map(len,_replays.values()))+len(blob)>REPLAY_BYTES):
            _replays.popitem(last=False)
        _replays[key] = blob
    return blob


@lru_cache(maxsize=6)
def portfolio(cfg):
    return analyze(cfg)


@lru_cache(maxsize=10)
def experiments(cfg):
    return compare(cfg)


def release_memory():
    from research import codec,distributions,factors,indicators,preview,quotes,tape as charts
    from research.experiments import compact,equal_hold
    with work:
        for func in (portfolio,experiments,compact,equal_hold,factors.rankings,factor_lab._curves,overview,evidence,
                     indicators.market,indicators.core_market,indicators.series,preview.history,distributions.online,
                     distributions._load,codec.trading_date):
            func.cache_clear()
        charts.release()
        quotes.release()
        from research import capital, fundroom
        capital.release()
        for cache in (fundroom._catalog, fundroom._changes, fundroom._history):
            cache.clear()
        etf_monitor.release()
        benchmarks.release()
        matcher.release()
        volume_profile._profile.cache_clear()
        financials._load.cache_clear()
        fundamentals._read.cache_clear()
        blend._extra.cache_clear()
        breadth.loaded.cache_clear()
        _replays.clear()
        valuation.release()
        hk_directory.release()
        cn_directory.release()


history_updates=HistoryUpdate(work, release_memory)


def dataset_dates():
    """Read published cutoffs only. A pending market may have a newer *target*."""
    result = {}
    for region in ("cn", "hk"):
        try:
            state = breadth_sync.update.state(region)
            snapshot = {k: state[k] for k in (
                "ready", "through", "total", "running", "external", "partial",
                "pendingEnd", "invalid", "label", "progress", "paused"
            ) if k in state}
            coverage = state.get("coverage") or {}
            snapshot.update(tapes=coverage.get("tapes"), traded=coverage.get("traded"))
            result[region] = snapshot
        except (OSError, ValueError, TypeError, AttributeError, sqlite3.Error):
            result[region] = {"invalid": True}
    try:
        status = fundamentals.update.status()
        result["sample"] = {k:status[k] for k in (
            "end", "ready", "running", "stocks", "financials", "caps", "label", "progress"
        ) if k in status}
    except (OSError, ValueError, TypeError, sqlite3.Error):
        result["sample"] = {"invalid": True}
    return result


_distribution_lock = threading.Lock()


def history_status():
    from research import distributions
    info=history_updates.status()
    if info.get("end") and DB.is_file():
        try:
            info["rights"]=dict(distributions.coverage(info["end"]), running=_distribution_lock.locked())
        except (OSError, ValueError, TypeError, LookupError):
            info["rights"]={"invalid": True}
    return info


def sync_distributions():
    from research import distributions, tape as charts
    if not DB.is_file():
        raise ValueError("请先准备日线库")
    if not _distribution_lock.acquire(blocking=False):
        return history_status()
    try:
        if history_updates.status()["phase"] not in ("idle","done","paused","failed"):
            raise ValueError("请在日线更新完成后再补齐分红")
        try:
            distributions.collect()
        except (LookupError, TypeError, EOFError, OSError, zlib.error, sqlite3.Error) as exc:
            raise ValueError("分红数据暂时无法核对，已保留原索引") from exc
        charts.release()
    finally:
        _distribution_lock.release()
    return history_status()


def manage(obj):
    if not isinstance(obj,dict):
        raise ValueError("管理请求无效")
    if obj=={"action":"open"}:
        if not hasattr(os,"startfile"):
            raise ValueError("请从项目目录打开 local 文件夹")
        os.startfile(str(ensure_directory(LOCAL)))
        return {"ok":True}
    if obj=={"action":"release"}:
        release_memory()
        return {"ok":True}
    if obj=={"action":"check"}:
        return verify()
    if obj=={"action":"historyStart"}:
        return history_updates.start()
    if obj=={"action":"historyCancel"}:
        return history_updates.cancel()
    if obj=={"action":"historyStatus"}:
        return history_status()
    if obj=={"action":"syncDistributions"}:
        return sync_distributions()
    with settings_lock:
        if obj=={"action":"watchRead"}:
            return preferences.read_watch()
        if set(obj)=={"action","codes","revision"} and obj["action"]=="watchSave":
            return preferences.save_watch(obj["codes"],obj["revision"])
        if set(obj)=={"action","codes","folders","revision"} and obj["action"]=="watchSave" and isinstance(obj["folders"],list):
            return preferences.save_watch(obj["codes"],obj["revision"],obj["folders"])
        if obj=={"action":"read"}:
            return preferences.read_backup()
        if set(obj)=={"action","values","revision"} and obj["action"]=="save":
            return preferences.save_backup(obj["values"],obj["revision"])
    raise ValueError("未知本地操作")


class LocalHTTP(ThreadingHTTPServer):
    daemon_threads=True
    request_queue_size=16
    # A second invocation should open this service, never compete for its requests.
    allow_reuse_address=not hasattr(socket,"SO_EXCLUSIVEADDRUSE")
    allow_reuse_port=False

    def server_bind(self):
        if hasattr(socket,"SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
        super().server_bind()

    def __init__(self,port=8765):
        super().__init__(("127.0.0.1",port),Handler)
        self.hosts={f"127.0.0.1:{self.server_port}",f"localhost:{self.server_port}"}


class Handler(BaseHTTPRequestHandler):
    server_version="Guanlan/8"
    sys_version=""
    def log_message(self,*args):
        pass

    def send_bytes(self,data,kind,status=200,*,compressed=False):
        self.send_response(status)
        if not compressed and len(data)>3000 and "gzip" in self.headers.get("Accept-Encoding",""):
            data=gzip.compress(data,compresslevel=2,mtime=0)
            compressed=True
        if compressed:
            self.send_header("Content-Encoding","gzip")
        self.send_header("Content-Type",kind+"; charset=utf-8")
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("X-Frame-Options","DENY")
        self.send_header("Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; "
            "frame-ancestors 'none'; form-action 'self'")
        self.send_header("Content-Length",str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def reply(self,doc,status=200):
        self.send_bytes(json_bytes(doc),"application/json",status)

    def allowed(self):
        host=self.headers.get("Host","")
        origin=self.headers.get("Origin")
        return host in self.server.hosts and (not origin or origin=="http://"+host) and (
            self.headers.get("Sec-Fetch-Site") not in ("cross-site","same-site") or
            (self.command=="GET" and self.path=="/"))

    def check_page(self):
        # A browser replacing a long replay aborts the outstanding fetch.
        # Check without consuming request bytes, or watching other clients.
        ready,_,_ = select.select([self.connection],[],[],0)
        if ready and not self.connection.recv(1,socket.MSG_PEEK):
            raise ConnectionAbortedError("回测请求已关闭")

    def missing_panel(self):
        return self.reply({"error":"本地历史日线尚未准备好，请先按页面说明准备数据"},409)

    def dispatch(self,post):
        if not self.allowed():
            return self.reply({"error":"仅允许本机同源请求"},403)
        # A full page can combine 48 securities with the chosen index symbols.
        limit=1024 if self.path.startswith("/api/quotes?") else 500
        if len(self.path)>limit:
            return self.reply({"error":"请求超出长度限制"},400)
        url=urlsplit(self.path)
        path=url.path
        q=parse_qs(url.query,max_num_fields=8)
        if not post:
            if path in ("/api/pool","/api/stock","/api/evidence","/api/factor-lab") and not DB.is_file():
                return self.missing_panel()
            if path in ASSETS:
                name,kind=ASSETS[path]
                return self.send_bytes((WEB/name).read_bytes(),kind)
            if path=="/api/ready":
                return self.reply({"app":APP,"end":ASOF})
            if path=="/api/info":
                return self.reply(info())
            if path=="/api/stock-tree":
                from research import stocktree
                if q:
                    raise ValueError("分类目录无查询参数")
                return self.reply(stocktree.directory())
            if path in {"/api/funds","/api/fund-changes","/api/fund-history","/api/capital-flow","/api/seats"}:
                keys={"/api/funds":{"kind"},"/api/fund-changes":set(),"/api/fund-history":{"code"},
                      "/api/capital-flow":{"code","series","refresh"},"/api/seats":{"date","code","refresh"}}
                if set(q)-keys[path] or any(len(row)!=1 for row in q.values()):
                    raise ValueError("查询参数有误")
                code=q.get("code",[""])[0]
                if "refresh" in q and q["refresh"]!=["1"]:
                    raise ValueError("刷新参数无效")
                params={"refresh":True} if "refresh" in q else {}
                try:
                    if path=="/api/seats":
                        from research import seats
                        return self.reply(seats.board(q.get("date",[""])[0],code,**params))
                    if path=="/api/capital-flow":
                        from research import capital
                        if "series" in q:
                            params["series"]=q["series"][0]
                        return self.reply(capital.history(code,**params))
                    from research import fundroom
                    if path=="/api/funds":
                        return self.reply(fundroom.directory(q.get("kind",["otc"])[0]))
                    if path=="/api/fund-changes":
                        return self.reply(fundroom.changes())
                    return self.reply(fundroom.history(code))
                except (LookupError,OSError):
                    return self.reply({"error":"暂时无法取得公开数据，请稍后重试"},502)
            if path=="/api/fundamentals":
                return self.reply(fundamentals.update.status())
            if path=="/api/breadth":
                if set(q)!={"pool"} or len(q["pool"])!=1:
                    raise ValueError("请选择市场")
                try:
                    return self.reply(breadth_sync.update.state(q["pool"][0]))
                except (OSError,sqlite3.Error,zlib.error):
                    return self.reply({"error":"全市场数据暂时无法读取"},409)
            if path=="/api/valuation":
                params=parse_qs(url.query,keep_blank_values=True,max_num_fields=3)
                if "code" not in params or set(params)-{"code","metric","basis"} or any(len(v)!=1 for v in params.values()):
                    raise ValueError("请选择一只股票和一个指标")
                code,metric=params["code"][0],params.get("metric",["pb"])[0]
                basis=params.get("basis",["source"])[0]
                if (not valuation.valid(code,metric) or basis not in ("source","notice")
                        or basis=="notice" and (len(code)!=6 or metric!="pb")):
                    raise ValueError("请选择支持的股票与估值指标")
                try:
                    if basis=="notice":
                        return self.reply(valuation.disclosed(code))
                    return self.reply(valuation.history(code,metric))
                except (OSError,ValueError,TypeError,LookupError,ArithmeticError):
                    return self.reply({"error":"暂时无法核对这个指标的交易日与估值，请稍后再试"},502)
            if path=="/api/financials":
                params=parse_qs(url.query,keep_blank_values=True,max_num_fields=2)
                if (set(params)-{"code","depth"} or len(params.get("code",[]))!=1 or
                        "depth" in params and params["depth"]!=["long"]):
                    raise ValueError("请选择一只股票")
                code=params["code"][0]
                if not financials.valid(code):
                    raise ValueError("财务报表仅支持沪深北股票和港股")
                try:
                    if "depth" in params:
                        return self.reply(financials.financials(code,expanded=True))
                    return self.reply(financials.financials(code))
                except (OSError,ValueError,TypeError,LookupError,ArithmeticError):
                    return self.reply({"error":"暂时无法核对已披露报表，请稍后再试"},502)
            if path=="/api/volume-profile":
                if set(q)!={"code"} or len(q["code"])!=1:
                    raise ValueError("请选择一只证券")
                try:
                    return self.reply(volume_profile.profile(q["code"][0]))
                except (OSError,LookupError,ArithmeticError):
                    return self.reply({"error":"暂时无法读取已收盘日线，请稍后再试"},502)
            if path=="/api/factor-lab":
                options=parse_qs(url.query,max_num_fields=6,keep_blank_values=True)
                if not set(options)<={"model","scope","start","end","horizon","on"} or any(len(v)!=1 for v in options.values()):
                    raise ValueError("未知或重复的量价研究参数")
                with work:
                    result=factor_lab.analyze(**{k:v[0] for k,v in options.items()})
                return self.reply(result)
            if path=="/api/officials":
                return self.reply(officials.headlines())
            if path=="/api/etf-history":
                options=parse_qs(url.query,max_num_fields=4,keep_blank_values=True)
                if options=={"view":["job"]}:
                    return self.reply(etf_sync.job())
                if options=={"view":["status"]}:
                    return self.reply(etf_sync.status())
                if not set(options)<={"scope","start","end","basis"} or any(len(v)!=1 for v in options.values()):
                    raise ValueError("ETF 历史参数重复或无效")
                try:
                    return self.reply(etf_history.query(**{k:v[0] for k,v in options.items()}))
                except (OSError,sqlite3.Error,zlib.error):
                    return self.reply({"error":"ETF 历史暂不可读，请检查本地存储"},409)
            if path=="/api/etf-replay":
                values = parse_qs(url.query,max_num_fields=1,keep_blank_values=True)
                if set(values)!={"code"}:
                    raise ValueError("请指定一只场内 ETF")
                return self.reply(etf_monitor.replay(values["code"][0]))
            if path=="/api/etf-reference":
                return self.reply(etf_monitor.reference(q.get("code",[""])[0]))
            if path in ("/api/etf-shares","/api/etf-pulse"):
                codes=q.get("codes",[""])[0].split(",")
                fetch=etf_monitor.shares if path=="/api/etf-shares" else etf_monitor.pulse
                return self.reply(fetch(codes))
            if path=="/api/constituents":
                return self.reply(instruments.constituents(q.get("code",[""])[0]))
            if path=="/api/cn-names":
                try:
                    if q.get("initials")==["1"]:
                        names=cn_directory.initials()
                        if not names:
                            return self.reply({"error":"拼音暂不可用，可用中文名或代码查找"},502)
                        return self.reply({"names":names})
                    return self.reply(cn_directory.directory())
                except ValueError:
                    return self.reply({"error":"沪深名称暂不可用，可用六位代码查找"},502)
            if path=="/api/hk-names":
                try:
                    return self.reply(hk_directory.directory())
                except ValueError:
                    return self.reply({"error":"港股名称暂不可用，请用五位代码查找"},502)
            if path=="/api/storage":
                with settings_lock:
                    data=usage()
                    data["history"]=history_status()
                    try:
                        data["revision"]=preferences.revision()
                    except (ValueError,OSError):
                        data["revision"]=None
                data["datasets"]=dataset_dates()
                return self.reply(data)
            if path=="/api/pool":
                with work:
                    data=overview(history_end())
                return self.reply(data)
            if path=="/api/evidence":
                with work:
                    result=evidence()
                return self.reply(result)
            if path=="/api/stock":
                with work:
                    result=screen(q.get("code",[""])[0])
                return self.reply(result)
            if path=="/api/actions":
                try:
                    events=calendar(q.get("code",[""])[0],history_end())
                except (OSError,ValueError,LookupError,TypeError):
                    return self.reply({"error":"分红记录暂不可用，保留参考价变化标记"},502)
                return self.reply({"events":events})
            if path in ("/api/index-snapshot","/api/index-tape","/api/index-close"):
                code=q.get("code",[""])[0]
                benchmarks.lookup(code)
                try:
                    if path=="/api/index-snapshot":
                        return self.reply(dict(benchmarks.board(code),served_at=quote_time().isoformat(timespec="milliseconds")))
                    if path=="/api/index-close":
                        return self.reply(benchmarks.closing(code))
                    if q.get("basis",["raw"])[0]!="raw":
                        raise ValueError("指数不适用个股复权")
                    period=q.get("period",["day"])[0]
                    if "history" in q:
                        if q["history"]!=["all"] or period not in benchmarks.DAILY:
                            return self.reply({"error":"历史范围仅适用于指数日、周、月 K"},400)
                        return self.reply(benchmarks.chart(code,period,full=True))
                    return self.reply(benchmarks.chart(code,period))
                except (OSError,ValueError,TypeError,LookupError) as e:
                    hint=str(e)[:80] if isinstance(e,ValueError) else "指数行情暂不可用，请稍后重试"
                    return self.reply({"error":hint},502)
            if path=="/api/closes":
                try:
                    return self.reply(matcher.closes(q.get("code",[""])[0]))
                except (OSError,ValueError,TypeError,LookupError,ArithmeticError):
                    return self.reply({"error":"暂无可比的收盘数据"},502)
            if path in ("/api/match","/api/match-summary"):
                code=q.get("code",[""])[0]
                if (len(code) not in (5,6) or not code.isascii() or not code.isdigit()
                        or len(code)==6 and code[0] not in "01356" and not code.startswith("920")):
                    raise ValueError("请选择沪深北股票、ETF 或港股")
                try:
                    options={k:q[k][0] for k in ("catalog","period","start","end") if k in q}
                    if path=="/api/match-summary":
                        options["brief"]=True
                    result=matcher.match(code,**options)
                except matcher.SelectionError as e:
                    return self.reply({"error":str(e)},400)
                except (OSError,ValueError,TypeError,LookupError,OverflowError):
                    return self.reply({"error":"已收盘日线暂不可用，请检查证券代码或稍后重试"},502)
                return self.reply(result)
            if path=="/api/tape":
                period=q.get("period",["line"])[0]
                if "history" in q and (q["history"]!=["all"] or period not in benchmarks.DAILY):
                    return self.reply({"error":"历史范围仅适用于日、周、月 K"},400)
                try:
                    data=tape(q.get("code",[""])[0],period,q.get("basis",["raw"])[0],full="history" in q)
                except (OSError,ValueError,TypeError,LookupError) as e:
                    hint=str(e)[:80] if isinstance(e,ValueError) else "分时或 K 线源暂时不可用"
                    return self.reply({"error":hint},502)
                return self.reply(data)
            if path=="/api/hk-rank":
                try:
                    result=hk_rank(q.get("codes",[""])[0].split(","),refresh=q.get("refresh")==["1"],
                                   include_pb=q.get("pb")==["1"])
                except (OSError,LookupError,TypeError):
                    return self.reply({"error":"港股排序快照暂时不可用"},502)
                return self.reply(result)
            if path=="/api/quotes":
                indices="mixed" if q.get("indices")==["mixed"] else q.get("indices")==["1"]
                if q.get("selected"):
                    indices=benchmarks.live_symbols(q["selected"][0].split(","))
                try:
                    codes=q["codes"][0].split(",") if q.get("codes") else []
                    book=snapshot(codes,partial=True,indices=indices)
                except (OSError,ValueError,TypeError,LookupError) as e:
                    reason=str(e)[:80] if isinstance(e,ValueError) else "行情源暂时不可用，请稍后再试"
                    return self.reply({"error":reason},502)
                return self.reply(dict(book,served_at=quote_time().isoformat(timespec="milliseconds")))
        elif path in ("/api/run","/api/compare","/api/scan","/api/stop","/api/storage","/api/indicator","/api/models","/api/validate","/api/simulate","/api/rotation","/api/checks","/api/factor-pools","/api/blend","/api/fundamentals","/api/breadth","/api/etf-history"):
            n=int(self.headers.get("Content-Length","0"))
            limit=preferences.LIMIT if path=="/api/storage" else 4096
            if self.headers.get_content_type()!="application/json" or not 0<n<=limit:
                # Drain a bounded rejected body so Windows does not reset the connection
                # before a local client receives the size error. Never parse those bytes.
                if 0<n<=2*preferences.LIMIT:
                    self.rfile.read(n)
                return self.reply({"error":"只接受小型 JSON 请求"},400)
            obj=json.loads(self.rfile.read(n))
            if path=="/api/etf-history":
                if self.headers.get("Origin")!="http://"+self.headers.get("Host",""):
                    return self.reply({"error":"请从本机研究台同步"},403)
                return self.reply(etf_sync.control(obj))
            if path=="/api/storage":
                if self.headers.get("Origin")!="http://"+self.headers.get("Host",""):
                    return self.reply({"error":"请从本机研究台操作"},403)
                try:
                    result=manage(obj)
                except (RuntimeError,OSError):
                    return self.reply({"error":"本地文件暂不可用，请检查目录权限和磁盘余量"},409)
                except (TypeError,KeyError,OverflowError,RecursionError):
                    return self.reply({"error":"设置备份格式有误，原内容未改动"},400)
                return self.reply(result)
            if path=="/api/fundamentals":
                if self.headers.get("Origin")!="http://"+self.headers.get("Host",""):
                    return self.reply({"error":"请从本机研究台同步"},403)
                if not isinstance(obj,dict) or set(obj)!={"sync"} or obj["sync"] is not True:
                    raise ValueError("同步参数无效")
                if not DB.is_file():
                    return self.missing_panel()
                return self.reply(fundamentals.update.start())
            if path=="/api/breadth":
                if self.headers.get("Origin")!="http://"+self.headers.get("Host",""):
                    return self.reply({"error":"请从本机研究台操作"},403)
                try:
                    with work:
                        result=breadth_sync.update.control(obj)
                        if obj.get("action")=="clear":
                            breadth.loaded.cache_clear()
                            _replays.clear()
                    return self.reply(result)
                except (RuntimeError,OSError,sqlite3.Error,zlib.error):
                    return self.reply({"error":"全市场缓存暂不可用，请检查磁盘空间和目录权限"},409)
            if path=="/api/blend":
                if isinstance(obj,dict) and obj.get("pool") in ("cn","hk"):
                    try:
                        # Stock evidence reads one record from an independent snapshot.
                        # It must not wait for an entire portfolio simulation.
                        quick = "code" in obj or "on" in obj or obj.get("view")=="screen"
                        if not quick and self.headers.get("Origin") and "gzip" in self.headers.get("Accept-Encoding",""):
                            with work:
                                blob = replay_gzip(obj,self.check_page)
                            return self.send_bytes(blob,"application/json",compressed=True)
                        with nullcontext() if quick else work:
                            result=(breadth.run(obj,check=self.check_page) if self.headers.get("Origin")
                                    else breadth.run(obj))
                        return self.reply(result)
                    except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):
                        return
                    except (OSError,sqlite3.Error,EOFError,zlib.error):
                        return self.reply({"error":"请检查当前市场的数据缓存"},409)
                if not DB.is_file():
                    return self.missing_panel()
                with work:
                    try:
                        result=blend.run(obj)
                    except (OSError,EOFError,sqlite3.Error):
                        return self.reply({"error":"请检查本地日线和财报缓存"},409)
                return self.reply(result)
            if path in ("/api/simulate","/api/rotation"):
                try:
                    return self.reply(rotation.run(obj) if path=="/api/rotation" else simulation.run(obj))
                except (OSError,LookupError,ArithmeticError):
                    return self.reply({"error":"暂时无法读取已收盘日线，请稍后重试"},502)
            if path=="/api/validate":
                return self.reply(Settings.parse(obj).dump())
            if path=="/api/indicator":
                if not isinstance(obj,dict) or not isinstance(obj.get("quote_at"),str):
                    raise ValueError("行情输入不完整")
                try:
                    item=evaluate(obj)
                except OSError:
                    return self.reply({"error":"暂时无法补齐历史行情"},502)
                return self.reply(item)
            if path=="/api/stop":
                if self.headers.get("Origin")!="http://"+self.headers.get("Host","") or obj!={"stop":True}:
                    return self.reply({"error":"请从研究台关闭服务"},403)
                etf_sync.control({"action":"pause"})
                self.reply({"ok":True})
                threading.Thread(target=self.server.shutdown,daemon=True).start()
                return
            if path=="/api/factor-pools":
                if not isinstance(obj,dict) or set(obj)!={"settings","horizon"}:
                    raise ValueError("请检查量价对照参数")
                cfg=Settings.parse(obj["settings"])
                if not DB.is_file():
                    return self.missing_panel()
                with work:
                    result=factor_lab.pools(cfg,obj["horizon"])
                return self.reply(result)
            if path=="/api/scan":
                if not isinstance(obj,dict) or not isinstance(obj.get("day"),str):
                    raise ValueError("请选择扫描日期")
                cfg=Settings.parse(obj["settings"])
            else:
                cfg=Settings.parse(obj)
            if not DB.is_file():
                return self.missing_panel()
            with work:
                if path=="/api/scan":
                    result=candidates(cfg,obj["day"])
                elif path=="/api/checks":
                    result=simulation.portfolio_checks(cfg,[r[0] for r in portfolio(cfg)["curve"]])
                else:
                    result={"/api/run":portfolio,"/api/compare":experiments,"/api/models":model_paths}[path](cfg)
            return self.reply(result)
        return self.reply({"error":"资源不存在"},404)

    def handle_request(self,post):
        self.connection.settimeout(15)
        try:
            self.dispatch(post)
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError,TimeoutError):
            return
        except (ValueError,TypeError,KeyError,OverflowError) as e:
            self.reply({"error":str(e)[:130] if isinstance(e,ValueError) else "请检查参数和数据"},400)
        except Exception:
            import traceback
            traceback.print_exc()
            self.reply({"error":"计算中断，请检查本地数据和终端提示"},500)

    def do_GET(self):
        self.handle_request(False)

    def do_POST(self):
        self.handle_request(True)


def running_version(port):
    """Recognise a compatible loopback service without following redirects."""
    conn=HTTPConnection("127.0.0.1",port,timeout=2)
    try:
        conn.request("GET","/api/ready")
        response=conn.getresponse()
        if response.status==200 and json.loads(response.read(512)).get("app")==APP:
            return response.getheader("Server","").strip()
    except (OSError,ValueError,HTTPException,AttributeError):
        pass
    finally:
        conn.close()
    return ""


DESKTOP_PORTS = (8765, 8766, 8767)


def desktop_ports():
    """Keep the browser origin chosen on this installation, even after a reboot."""
    try:
        target = checked_file(LOCAL / "desktop.port")
        if target.is_file():
            with target.open("rb") as stream:
                first = int(stream.read(8))
            if first in DESKTOP_PORTS and target.stat().st_size <= 6:
                return (first, *(p for p in DESKTOP_PORTS if p != first))
    except (OSError, ValueError, RuntimeError):
        pass
    return DESKTOP_PORTS


def remember_port(port):
    # A manual non-standard server or a test listener never changes the default.
    if port not in DESKTOP_PORTS or port == desktop_ports()[0]:
        return
    try:
        save_bytes(ensure_directory(LOCAL) / "desktop.port", (str(port) + "\n").encode("ascii"))
    except (OSError, ValueError, RuntimeError):
        pass  # A read-only installation can still use the selected session.


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port",type=int,help="指定本机端口，默认 8765")
    parser.add_argument("--open",action="store_true",help="打开本地研究界面")
    parser.add_argument("--view",choices=("live","etf","funds","flow","seats","national","strategies","factors","blend","pool","test","replay","cases"))
    args=parser.parse_args()
    view={"flow":"strategies/flow","seats":"strategies/seats","factors":"strategies/factors/relvol","blend":"strategies/blend"}.get(args.view,args.view)
    # A desktop upgrade must not stop an older session or drop a pending backtest.
    # Bind the alternate port only when the previous version owns the default one.
    ports=desktop_ports() if args.port is None and args.open else (8765 if args.port is None else args.port,)
    for port in ports:
        try:
            http=LocalHTTP(port)
            address=f"http://127.0.0.1:{http.server_port}/"
            break
        except OSError:
            version=running_version(port)
            if version==Handler.server_version:
                if args.open:
                    remember_port(port)
                    webbrowser.open(f"http://127.0.0.1:{port}/"+("#"+view if view else ""))
                return
            if version in ("Guanlan/1","Guanlan/2","Guanlan/3","Guanlan/4","Guanlan/5","Guanlan/6","Guanlan/7") and port!=ports[-1]:
                print(f"端口 {port} 的旧版研究台仍在运行，保留原会话。")
                continue
            raise SystemExit(f"端口 {port} 已被占用。请指定其他 --port 或保存回测后关闭旧服务。")
    launch=address+("#"+view if view else "")
    print("本地研究台",address,"  按 Ctrl+C 停止。",flush=True)
    if args.open:
        remember_port(http.server_port)
        webbrowser.open(launch)
    try:
        http.serve_forever(poll_interval=.35)
    except KeyboardInterrupt:
        pass
    finally:
        http.server_close()


if __name__=="__main__":
    main()
