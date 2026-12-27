"""Read-only checks using a local full archive. Run with python -m tools.check_market_replay cn or hk."""
from __future__ import annotations

import argparse
from collections import defaultdict
from contextlib import closing
from datetime import date
from fractions import Fraction
from hashlib import sha256
from itertools import pairwise
import math
import time

from research import breadth, breadth_facts as facts, breadth_months as months, breadth_risk as risk
from research import breadth_hk_prices as hk_prices, breadth_store as cache, breadth_trading as trade


def verify_hk_references(code,history,path):
    """Quantize independently of the tape writer, even if both cached views agree."""
    if (not path or code in history.get("ambiguous",()) or code in history.get("conflicts",{})):
        return
    terms = hk_prices.OFFERS.get(code,())
    if code in hk_prices.RESUMPTIONS:
        terms += (hk_prices.RESUMPTIONS[code],)
    if not terms:
        return
    previous = {d:p for p,d in pairwise(sorted(path))}
    for issue,start,end,prior,mult,paid,subscription,bonus in terms:
        if issue!=history.get("issues",{}).get(code) or previous.get(end)!=start:
            continue
        if path[start][1]!=prior:
            continue
        # Preserve ratios such as 23/3 before rounding an exact half mill.
        price,scale,qty,cost,free = (Fraction(x).limit_denominator(10**6)
                                     for x in (prior,mult,paid,subscription,bonus))
        mill = (price*scale+qty*cost)*1000/(1+qty+free)
        ref = int(mill+Fraction(1,2))/1000
        assert path[end][2]==ref,(code,end,"除权参考价与核对过的条款不符",ref,path[end][2])


def verify_months(db,region,cal,status):
    """Rebuild price rows from security tapes once, independently of both ranking APIs.

    The monthly writer emits symbols in ascending index order. One digest per
    date compares every field exactly without keeping a second market matrix.
    """
    current = cache.read(db,"members")
    history = cache.read(db,"history")
    archive = history["archive"]
    assert current and len(current)==status["total"] and current.keys().isdisjoint(archive)
    members = current | archive
    codes = sorted(members)
    assert codes==cache.read(db,"symbols"),"月度股票池与目录不一致"
    assert cache.read(db,"schema:price")["keys"]==list(months.PRICE)
    signals = cal["signals"]
    assert status["through"]==cal["through"]==signals[-1]
    assert status["signals"]==signals and signals==sorted(set(signals))
    assert cal["format"]==2 and cal["region"]==status["region"]==region
    days = [d for d in cal["days"] if d>=signals[0]]
    assert signals[-1]==days[-1] and days==sorted(set(days))
    assert signals==list({d[:7]:d for d in days}.values()),"月末序列与交易日历不符"
    starts = {day:i+1 for i,day in enumerate(days)}
    windows = [days[starts[d]:starts[d]+21] for d in signals]
    digests = [sha256() for _ in signals]
    counts = [0]*len(signals)
    blank = (math.nan,)*len(months.PRICE)
    periods,special = history.get("risk",{}),risk.exceptions(history)
    cn = region=="cn"
    traded = tapes = 0
    for j,code in enumerate(codes):
        hit = db.execute("SELECT body FROM items WHERE key=?",("p"+code,)).fetchone()
        frames,path = cache.stock_data(hit[0],days) if hit else ([None]*len(signals),{})
        assert len(frames)==len(signals),code
        if not cn:
            verify_hk_references(code,history,path)
        tapes += int(bool(hit))
        active = code in current
        traded += int(active and bool(frames[-1]) and signals[-1] in path)
        listed = history.get("listed",{}).get(code)
        removed = history.get("removed",{}).get(code,"9999")
        observed = set(history.get("observed",{}).get(code,()))
        unlisted = not cn and bool(listed and listed>signals[-1])
        conflict = () if cn else set(history.get("conflicts",{}).get(code,()))
        exit_day = history.get("exits",{}).get(code,"9999")
        for t,(d,frame) in enumerate(zip(signals,frames)):
            if not frame:
                assert d not in path,(code,d,"日线有成交，缺少收盘截面")
            if d==signals[-1]:
                present = active
            elif listed:
                present = listed<=d<removed and (cn or active or removed!="9999" or frame)
            else:
                present = d in observed
            if not present:
                continue
            counts[t] += 1
            flag = int(bool(hit))
            if cn:
                warned = risk.marked(current[code][0]) if d==signals[-1] else risk.warned(periods,code,d)
                if warned or d>=exit_day:
                    flag |= 4
            else:
                if unlisted:
                    flag |= 8
                if trade.historical_lot(history.get("lots",{}),code,d):
                    flag |= 16
                if d in conflict:
                    flag |= 32
            if not frame or unlisted:
                digests[t].update(months.TAPE.pack(j,flag,*blank))
                continue
            assert d in path and abs(path[d][1]-frame[0])<=.00051,(code,d,"日线收盘价")
            future = trade.forward(code,path,windows[t],periods,special) if len(windows[t])==21 else None
            if future and future[1]:
                flag |= 2
            values = [x if x is not None else math.nan for x in frame]
            values.insert(2,future[0] if future else math.nan)
            digests[t].update(months.TAPE.pack(j,flag,*values))
    assert tapes>0 and tapes==status["counts"]["p"],"逐股日线数量不符"
    assert traded>0 and traded==status["coverage"]["traded"],"末日实际成交数量不符"
    for t,d in enumerate(signals):
        block = months.block(db,"price",d,months.TAPE,len(codes))
        assert len(block)==counts[t]*months.TAPE.size,(d,"月度名单数量不符",counts[t])
        assert sha256(block).digest()==digests[t].digest(),(d,"月度价格、量价因子或交易标记与逐股日线不符")
    return set(current)


def verify_financial(db,region,cal):
    """Read filings separately from monthly columns. Sample up to four closes per security."""
    codes = cache.read(db,"symbols")
    index = {code:j for j,code in enumerate(codes)}
    days = cal["signals"]
    keys,fmt = months.FINANCE[region],months.ACCOUNT[region]
    by_mode = {basis:defaultdict(dict) for basis in months.MODES[region]}
    hk = region=="hk"
    count = 0
    for code,record in facts.grouped(db,region,codes):
        hit = db.execute("SELECT body FROM items WHERE key=?",("p"+code,)).fetchone()
        if not hit:
            continue
        frames = cache.stock_frames(hit[0])
        traded = [t for t,frame in enumerate(frames) if frame]
        if not traded:
            continue
        series = {k:breadth.fx_series(db,code,k,len(days),"recent") for k in ("pe","pb")} if hk else {}
        dates = (cache.read(db,"asof:"+code) or {}) if hk else {}
        j,n = index[code],len(traded)
        # First and last observation, midpoint and a rotating interior date.
        for t in {traded[0],traded[-1],traded[n//2],traded[(j*13+109)%n]}:
            count += 1
            d = days[t]
            asof = date.fromisoformat(d)
            ratios = {k:v[t] for k,v in series.items()}
            for k,v in ratios.items():
                if v is not None:
                    assert k in dates and dates[k][t],(code,d,k,"估值缺观测日")
                    assert 0<=(asof-date.fromisoformat(dates[k][t])).days<=15,(code,d,k,"估值日期越界")
            for mode,blocks in by_mode.items():
                values,missing,evidence = breadth.finance(region,record,d,frames[t][0],keys,mode,ratios,detail=True)
                assert set(values).isdisjoint(missing) and set(values)|set(missing)==set(keys)
                cap = evidence.get("shares")
                if cap:
                    assert cap["date"]<=d and cap["notice"]<d,(code,d,"股本日期越界")
                if mode=="available" and evidence.get("report"):
                    assert 0<=(asof-date.fromisoformat(evidence["report"])).days<=730,(code,d,"报告超期")
                for source in evidence["sources"]:
                    if not hk and not source["values"]:
                        continue  # A rejected version is an explanation, not an input.
                    assert source["end"]<=source["notice"]<d,(code,d,mode,"公告日期越界")
                    if mode!="revised":
                        assert not source.get("later") and (source.get("seen") or "")<d,(code,d,mode,"版本越界")
                        assert hk or source.get("updated") and source["updated"]<d,(code,d,mode,"更新日越界")
                blocks[t][j] = tuple(values.get(k) for k in keys)
    for mode,blocks in by_mode.items():
        for t,sample in blocks.items():
            for row in months.get(db,mode,days[t],fmt,len(codes)):
                j = row[0]
                if j not in sample:
                    continue
                for key,expected,value in zip(keys,sample.pop(j),row[3:3+len(keys)],strict=True):
                    assert (math.isnan(value) if expected is None else value==expected),(
                        codes[j],days[t],mode,key,"财务索引与原始记录不符")
            assert not sample,(mode,days[t],"缺财务索引",len(sample))
    return count


def curve_stats(values,summary):
    peak = 1.
    worst = 0.
    assert values and values[0]==1
    for value in values:
        assert math.isfinite(value) and value>=0
        peak = max(peak,value)
        worst = min(worst,value/peak-1)
    assert math.isclose(values[-1]-1,summary["total"],abs_tol=1e-9)
    assert math.isclose(worst,summary["drawdown"],abs_tol=1e-9)


def compare_screen(params,result,row):
    """Compare the full replay's compact ranking and the separate point-in-time API."""
    day = row["date"]
    screen = breadth.run(dict(params,on=day))
    assert screen["fetched"]==result["fetched"]
    selected = screen["snapshot"]
    for key in ("n","valid","total","eligible","reasons","required","flat"):
        assert selected[key]==row[key],(day,key)
    codes = [x["code"] for x in selected["rows"] if x["picked"]]
    assert codes==row["codes"],day
    ranking = row["ranking"]
    if "rankSymbols" in result:
        ranking = [result["rankSymbols"][i] for i in ranking]
    assert [x["code"] for x in selected["rows"]]==ranking,day
    if not codes:
        return
    facts = breadth.run(dict(params,on=day,code=codes[0]))
    assert facts["fetched"]==result["fetched"]
    details = facts["detail"]
    for source in details["sources"]:
        assert source["end"]<=source["notice"]<day,(day,source["kind"])
        for key in ("seen","updated"):
            assert not source.get(key) or source[key]<day,(day,key)
    if result["region"]=="hk":
        assert details["historicalLot"] and details["unit"]>0
        for observation in details["observed"].values():
            assert 0<=(date.fromisoformat(day)-date.fromisoformat(observation)).days<=15


def inspect(region,preset,signals,days,stamp,current):
    spec = breadth.info(region)
    start = time.monotonic()
    params = dict(spec["defaults"],weights=spec["presets"][preset]["weights"])
    result = breadth.run(params)
    assert result["dates"]==signals and result["fetched"]==stamp
    rows = result["periods"]
    assert [x["date"] for x in rows]==signals[:-1]
    observed = result["snapshot"]
    assert observed["date"]==signals[-1]
    end_codes = [x["code"] for x in observed["rows"]+observed["excluded"]]
    assert observed["total"]==len(end_codes)==len(current) and set(end_codes)==current,"期末名单与目录不符"
    screen = breadth.run(dict(params,view="screen"))
    assert screen["fetched"]==stamp and screen["snapshot"]==observed
    eligible = [x for x in rows if x["valid"] and x["next"]]
    assert len(eligible)==result["effective"]
    for row in rows:
        assert row["n"]+sum(row["reasons"].values())==row["total"],row["date"]
        assert len(row["codes"])==(params["slots"] if row["valid"] else 0)
    for stats in result["diagnostics"].values():
        assert 0<=stats["used"]<=stats["n"]<=stats["total"]
        assert stats["total"]==stats["noQuote"]+stats["blocked"]+stats["n"]
        assert stats["ic"] is None or abs(stats["ic"])<=1.0000000001
    if not eligible:
        assert result["summary"] is None
        print(preset,"选定因子没有达标月份")
        return False
    first = eligible[0]["date"]
    curve = result["curve"]
    assert first==result["start"] and [r[0] for r in curve]==[d for d in days if d>=first]
    summary = result["summary"]
    for column,check in [(1,summary),(2,result["control"]),(6,result["fundamental"]),(3,summary["benchmark"])]:
        if check:
            curve_stats([r[column] for r in curve],check)
    following = dict(zip(days,days[1:]))
    positions = result["trades"]+result["open"]
    for trade in positions:
        assert following[trade["signal"]]==trade["entry"]<=days[-1]
        if region=="hk":
            assert trade["historicalLot"] and trade["boardLot"]>0
    for i in {0,len(eligible)//2,len(eligible)-1}:
        compare_screen(params,result,eligible[i])
    print(preset,first,"达标",len(eligible),"买入",len(positions),"期末参评",observed["n"],
          "可参评",observed["eligible"],"耗时",round(time.monotonic()-start,1),"秒",flush=True)
    return True


def audit(region):
    if not __debug__:
        raise RuntimeError("请在未关闭断言的 Python 环境中运行")
    with closing(cache.connect(region)) as db:
        db.execute("BEGIN")
        status = cache.read(db,"status")
        if not status or not status.get("ready") or status.get("format")!=2:
            raise ValueError("请先完成本市场长历史同步")
        cal = cache.read(db,"calendar")
        print(region,"区间",cal["signals"][0],"至",cal["through"],"收盘截面",len(cal["signals"]),flush=True)
        start = time.monotonic()
        current = verify_months(db,region,cal,status)
        print("逐股日线与月度数据核对通过，在市",len(current),"只，耗时",round(time.monotonic()-start,1),"秒",flush=True)
        start = time.monotonic()
        count = verify_financial(db,region,cal)
        print("逐股抽查财报与估值",count,"个截面样本，口径",len(months.MODES[region]),"种，耗时",
              round(time.monotonic()-start,1),"秒",flush=True)
    checked = 0
    for key in breadth.info(region)["presets"]:
        checked += inspect(region,key,cal["signals"],list(cal["days"]),status["fetched"],current)
    assert checked,"所有预设均无有效调仓月份，无法核验成交与收益"


if __name__=="__main__":
    cli = argparse.ArgumentParser(description="使用本地全市场历史库离线核验预设回测")
    cli.add_argument("market",choices=("cn","hk"))
    audit(cli.parse_args().market)
