"""Small read-only minute/K-line adapter. Only the most recent requests live in RAM."""
from __future__ import annotations

import datetime as dt
import json
import math
import threading
import time
from functools import lru_cache
from urllib.error import HTTPError

from . import chart_history, fund_actions, hongkong
from .quotes import detail,divisor,fetch,normalize,now,number,session,snapshot
from .distributions import START,calendar,local_events,align_dates,online
from .market import DB,connect,get,download
from .preview import has_weekday

MINUTE="https://web.ifzq.gtimg.cn/appstock/app/minute/query?code="
INTRA="https://ifzq.gtimg.cn/appstock/app/kline/mkline?param="
FIVE_DAYS="https://web.ifzq.gtimg.cn/appstock/app/day/query?code="
PERIODS=("line","day","week","month","m1","m5","m15","m30","m60")
_lock=threading.RLock()
_cache={}
_history_lock=threading.Lock()
_minute_retry=0.


def release():
    global _minute_retry
    _minute_retry=0.
    with _lock:
        _cache.clear()
    _local.cache_clear()
    _fresh.cache_clear()
    _hk_amounts.cache_clear()
    chart_history.release()
    _cn_minutes.cache_clear()



def read_json(url,symbol,*,timeout=7,compressed=False):
    body=json.loads(fetch(url,timeout=timeout,compressed=compressed))
    if (not isinstance(body,dict) or body.get("code")!=0 or not isinstance(body.get("data"),dict)
            or not isinstance(body["data"].get(symbol),dict)):
        raise ValueError("图表数据源没有该标的")
    return body["data"][symbol]


def minutes(data,unit=1,*,hk=False):
    date=dt.datetime.strptime(str(data["date"]),"%Y%m%d").date()
    d=date.isoformat()
    morning="12:00" if hk else "11:30"
    close=("12:00" if hongkong.half_day(date) else "16:00") if hk else "15:00"
    rows=[]
    pvol=pamt=0
    later=None
    for record in data["data"]:
        cells=record.split()
        if len(cells)<3:
            continue
        hm=dt.datetime.strptime(cells[0],"%H%M").strftime("%H:%M")
        c,vol=map(number,cells[1:3])
        vol=round(vol/unit,2)
        amount=number(cells[3]) if len(cells)>3 and cells[3] not in ("--","-") else None
        if hm>close:
            # Some HK half-day feeds repeat noon's value throughout an empty afternoon.
            if hk:
                continue
            later=dict(time=hm,volume=vol,amount=amount,price=c)
            continue
        if not ("09:30"<=hm<=morning or "13:00"<=hm<=close):
            continue
        if not c or rows and hm<=rows[-1]["time"]:
            continue
        dv=round(vol-pvol,2) if vol>=pvol else None
        da=round(amount-pamt,2) if amount is not None and pamt is not None and amount>=pamt else None
        avg=amount/vol/(1 if hk else 100) if amount and vol else None
        rows.append(dict(time=hm,c=c,v=dv,a=da,volume=vol,amount=amount,avg=avg))
        pvol,pamt=vol,amount
    if not rows:
        raise ValueError("暂无可用分时数据")
    return dict(date=d,rows=rows,after=later,close=close)



def minute_frame(symbol,*,index=False):
    """Read a single trading session, falling back to the latest dated five-day record."""
    global _minute_retry
    hk=symbol.startswith("hk")
    if time.monotonic()>=_minute_retry:
        try:
            blob=read_json(MINUTE+symbol,symbol,timeout=4)
            unit=1 if hk or index else feed_unit(blob,symbol)
            return minutes(blob["data"],unit,hk=hk),""
        except HTTPError as exc:
            if exc.code not in (500,501,502,503,504) or exc.headers and exc.headers.get("Retry-After"):
                raise
            _minute_retry=time.monotonic()+90
        except (OSError,ValueError,LookupError,TypeError):
            pass
    blob=read_json(FIVE_DAYS+symbol,symbol)
    days=[d for d in blob["data"] if isinstance(d,dict) and d.get("data")]
    if not days:
        raise ValueError("暂无可用分时数据")
    current=max(days,key=lambda d:str(d["date"]))
    unit=1 if hk or index else feed_unit(blob,symbol)
    return minutes(current,unit,hk=hk)," · 五日源取当日"


def candles(data,period,amounts,adjusted=False,unit=1):
    out=[]
    for r in data:
        if len(r)<6:
            continue
        if period in ("day","week","month"):
            d=dt.date.fromisoformat(r[0]).isoformat()
        else:
            d=dt.datetime.strptime(str(r[0]),"%Y%m%d%H%M").strftime("%Y-%m-%d %H:%M")
        o,c,h,l=map(float,r[1:5])
        v=round(number(r[5])/unit,2)
        if (not all(math.isfinite(x) for x in (o,c,h,l)) or (l<=0 and not adjusted)
                or not l<=min(o,c)<=max(o,c)<=h or out and d<=out[-1]["time"]):
            raise ValueError("K 线数据不连续或价格异常")
        out.append(dict(time=d,o=o,c=c,h=h,l=l,v=v,a=amounts.get(d) if period=="day" else None))
    if not out:
        raise ValueError("暂无可用 K 线")
    return out


def feed_unit(blob,symbol):
    f=blob.get("qt",{}).get(symbol)
    return detail(f,symbol)["volume_divisor"] if f else divisor(symbol)


@lru_cache(maxsize=16)
def _local(code,through,revision):
    rows=[]
    if revision:
        db=connect()
        try:
            rows=[r for r in get(db,code) if r[0]<=through]
        except KeyError:
            pass
        finally:
            db.close()
    return rows


@lru_cache(maxsize=16)
def _fresh(code,through,start):
    # Tab changes can queue several uncached ETF histories. Avoid concurrent calls
    # to the same endpoint and retry one transient server failure, never rate limits.
    with _history_lock:
        try:
            return download(code,through,start=start)[1]
        except HTTPError as exc:
            if exc.code not in (502,503,504) or exc.headers and exc.headers.get("Retry-After"):
                raise
        time.sleep(1)
        return download(code,through,start=start)[1]


def history(code,through,revision):
    """Read local daily prices. Bridge a missing tail in memory only."""
    rows=_local(code,through,revision)
    if not rows:
        return _fresh(code,through,"2021-01-01"),"搜狐日线",""
    last=dt.date.fromisoformat(rows[-1][0])
    if not has_weekday(last,dt.date.fromisoformat(through)+dt.timedelta(days=1)):
        return rows,"本地日线",""
    try:
        fresh=_fresh(code,through,rows[-1][0])
        if fresh[0][0]==rows[-1][0] and fresh[0][2]==rows[-1][2]:
            return rows+fresh[1:],"本地 + 搜狐日线",""
    except (OSError,ValueError,LookupError,TypeError):
        pass
    return rows,"本地日线","近期日线未补齐"


def quote_bar(book,today):
    if book["quote_at"][:10]!=today or book["quote_at"][11:16]<"09:30":
        return None
    o,c,h,l,ref,v,amount=(book.get(k) for k in ("open","last","high","low","prev","volume","amount"))
    if not all(isinstance(x,(int,float)) and math.isfinite(x) and x>0 for x in (o,c,h,l,ref,v,amount)):
        return None
    if not l<=min(o,c)<=max(o,c)<=h or not l*.98<=amount/(100*v)<=h*1.02:
        return None
    return [today,o,c,h,l,ref,v,amount/10000,None]


def prices(symbol):
    at=now()
    today=at.date()
    trading=session(at)!="休市日"
    through=today-dt.timedelta(days=int(trading and at.time()<dt.time(15,10)))
    revision=DB.stat().st_mtime_ns if DB.is_file() else 0
    raw,source,warning=history(symbol[2:],through.isoformat(),revision)
    if trading and at.time()>=dt.time(9,30) and raw[-1][0]<today.isoformat() and not warning:
        try:
            book=snapshot([symbol])["books"][0]
            current=quote_bar(book,today.isoformat())
            if current:
                return [*raw,current],source+" + 快照",""
        except (ValueError,OSError,LookupError,TypeError):
            warning="今日快照暂缺"
    return raw,source,warning


def daily_bars(raw,basis,events):
    """Same ratio adjustment as the point-in-time studies. Never rescale volume or value."""
    actions={}
    for event in events:
        actions.setdefault(event.get("at",event["date"]),[]).append(event)
    factors=[]
    factor=1.
    previous=None
    for _,_,close,_,_,ref,*_ in raw:
        if previous is not None and basis!="raw":
            factor*=previous/ref
        factors.append(factor)
        previous=close
    anchor=factors[-1] if basis=="qfq" else 1.
    rows=[]
    for (day,o,c,h,l,ref,v,amount,turn),factor in zip(raw,factors):
        change=c/ref-1 if ref else None
        scale=factor/anchor
        o,c,h,l=(round(x*scale,6) for x in (o,c,h,l))
        row=dict(time=day,o=o,c=c,h=h,l=l,v=v,a=round(amount*10000,2) if amount is not None else None,turn=turn)
        if change is not None:
            row["change"]=change
        if day in actions:
            row["events"]=actions[day]
        rows.append(row)
    return rows,factors[-1]/anchor


def daily_chart(symbol,period,basis,*,full=False):
    code=symbol[2:]
    raw,source,warning=prices(symbol)
    initial=raw[0][0]
    try:
        raw,state,early,note=chart_history.mainland(symbol,raw,full)
        if early and source!=early+"日线":
            source+=" · 早期"+early
        warning=" · ".join(t for t in (warning,note) if t)
    except chart_history.ERRORS:
        state="partial"
    start,end=raw[0][0],raw[-1][0]
    fund=code[0] in "15"
    issue=""
    if fund:
        events=[]
        changes={b[0] for a,b in zip(raw,raw[1:]) if b[5] and abs(a[2]-b[5])>=.0005}
        if changes:
            try:
                plans=fund_actions.calendar(code,end)
                events=fund_actions.match(raw,plans,derived={d for d in changes if d<initial})
            except chart_history.ERRORS:
                pass
            if changes-{e["date"] for e in events}:
                issue="部分参考价变动尚未匹配到基金分红或折算记录"
    else:
        try:
            events=calendar(code,end)
        except (OSError,ValueError,TypeError,LookupError):
            events,_=local_events(code,end)
            issue="分红记录可能不完整，未核实的日期仅标参考价变化"
        if start<START:
            until=(dt.date.fromisoformat(START)-dt.timedelta(days=1)).isoformat()
            try:
                events=online(code,until,start)+events
            except chart_history.ERRORS:
                issue="分红记录可能不完整，未核实的日期仅标参考价变化"
    labels=align_dates(((r[0],r[2],r[5]) for r in raw),events,precision=3 if fund else 2)
    rows,scale=daily_bars(raw,basis,labels)
    if period!="day":
        rows=aggregate(rows,period)
    anchor=raw[0][0] if basis=="hfq" else end if basis=="qfq" else None
    return dict(rows=rows,date=end,source=source,basis=basis,anchor=anchor,
                scale=scale,warning=warning,actionIssue=issue,history=state,historyStart=start)


def aggregate(rows,period):
    """Use one daily price basis for all periods. Preserve actual ex-dates and amount gaps."""
    groups=[]
    prev=None
    for r in rows:
        date=dt.date.fromisoformat(r["time"])
        bucket=date.isocalendar()[:2] if period=="week" else (date.year,date.month)
        if bucket!=prev:
            current=dict(time=r["time"],o=r["o"],c=r["c"],h=r["h"],l=r["l"],v=0.,a=0.)
            groups.append(current)
            prev=bucket
        current.update(time=r["time"],c=r["c"])
        if r["h"] is not None and r["l"] is not None:
            current.update(h=max(current["h"],r["h"]),l=min(current["l"],r["l"]))
        if "change" in r:
            current["change"]=(1+current.get("change",0))*(1+r["change"])-1
        current["v"]=None if current["v"] is None or r["v"] is None else round(current["v"]+r["v"],2)
        current["a"]=None if r["a"] is None or current["a"] is None else round(current["a"]+r["a"],2)
        if r.get("events"):
            current.setdefault("events",[]).extend(r["events"])
    return groups


def hk_activity(records):
    # The publisher's amount column is in 10,000 HKD. Ignore missing or placeholder values.
    result={}
    for r in records:
        if len(r)<9:
            continue
        volume,amount,turn=(hongkong.optional(r[i]) for i in (5,8,7))
        if volume is None or amount is None or volume<0 or amount<0 or bool(volume)!=bool(amount):
            continue
        result[dt.date.fromisoformat(r[0]).isoformat()]=(volume,round(amount*10000,2),turn)
    return result


@lru_cache(maxsize=16)
def _hk_amounts(symbol,end):
    url=f"https://web.ifzq.gtimg.cn/appstock/app/hkfqkline/get?param={symbol},day,,{end},640,qfq"
    data=read_json(url,symbol)
    older=hk_activity(data.get("day") or data.get("qfqday") or [])
    if not older or max(older)>end:
        raise ValueError("历史成交额日期无法核对")
    return older


def hk_daily(symbol,period,basis,*,full=False):
    # The HK endpoint returns unadjusted "day" when no adjustment is required.
    feed="https://web.ifzq.gtimg.cn/appstock/app/"
    data=read_json(f"{feed}hkfqkline/get?param={symbol},day,,,1600,{basis if basis!='raw' else 'qfq'}",symbol)
    rich=(data.get("day") or data.get("qfqday")) if basis=="raw" else (data.get(basis+"day") or data.get("day"))
    if not rich:
        raise ValueError("暂无该口径的港股日线")
    bars=rich
    if basis=="raw" and not data.get("day"):
        bars=read_json(f"{feed}fqkline/get?param={symbol},day,,,1600,",symbol)["day"]
    rows=candles(bars,"day",{},adjusted=basis!="raw")
    activity=hk_activity(rich)
    # The price feed can return 1600 days while the richer feed stops at 640.
    # Read only volume and turnover from earlier batches, never splice adjustment bases.
    for _ in range(2):
        if not activity or min(activity)<=rows[0]["time"]:
            break
        until=(dt.date.fromisoformat(min(activity))-dt.timedelta(days=1)).isoformat()
        try:
            activity.update(_hk_amounts(symbol,until))
        except (OSError,ValueError,LookupError,TypeError):
            break
    for row in rows:
        record=activity.get(row["time"])
        row["turn"]=None
        if record and abs(record[0]-row["v"])<.01:
            row["a"],row["turn"]=record[1:]
    rows,state=chart_history.hong_kong(symbol,basis,rows,full)
    start=rows[0]["time"]
    warning="部分历史成交额未核实" if any(r["a"] is None for r in rows) else ""
    end=rows[-1]["time"]
    if period!="day":
        rows=aggregate(rows,period)
    return dict(date=end,rows=rows,basis=basis,source="腾讯港股 · 港元",
                warning=warning,anchor=None,scale=None,actionIssue="港股分派记录未接入",
                history=state,historyStart=start)


def hk_research_history(symbol):
    """只为个股检验多取至多两页。每段同用后复权请求并核对接缝，不影响常规看盘延迟。"""
    rows = hk_daily(symbol, "day", "hfq")["rows"]
    limit, page, overlap = 1600, 640, 6
    if len(rows) < page:
        return rows
    for _ in range(2):
        if len(rows) >= limit:
            break
        end = rows[overlap-1]["time"]
        url = f"https://web.ifzq.gtimg.cn/appstock/app/hkfqkline/get?param={symbol},day,,{end},{page},hfq"
        try:
            data = read_json(url, symbol, timeout=5)
            raw = data.get("hfqday") or data.get("day") or []
            earlier = candles(raw, "day", {}, adjusted=True)
            fields = ("time", "o", "c", "h", "l", "v")
            if (len(earlier) <= overlap or len(earlier) != len(raw)
                    or any(a[k] != b[k] for a,b in zip(earlier[-overlap:], rows[:overlap]) for k in fields)
                    or any(b["l"] <= 0 or not math.isfinite(b["v"]) or b["v"] < 0 for b in earlier)):
                break
            amounts = hk_activity(raw)
            older = earlier[:-overlap]
            for row in older:
                record = amounts.get(row["time"])
                if record and abs(record[0]-row["v"]) < .01:
                    row["a"], row["turn"] = record[1:]
        except (OSError, ValueError, TypeError, LookupError, OverflowError):
            break
        rows = (older + rows)[-limit:]
        if len(earlier) < page:
            break
    return rows


def _hk_bars(data,symbol,period,field):
    if data["code"]!=symbol[2:] or data["market"]!=116:
        raise ValueError("分钟线代码不匹配")
    records=[]
    for text in data[field]:
        cells=text.split(",")
        stamp=dt.datetime.strptime(cells[0],"%Y-%m-%d %H:%M")
        if field=="trends" and stamp.time()==dt.time(9,30) and cells[1] in ("0","0.000","0.00"):
            # A single opening auction price can be encoded with a zero open.
            if cells[2]==cells[3]==cells[4] and number(cells[5])>0:
                cells[1]=cells[2]
        records.append([stamp.strftime("%Y%m%d%H%M"),*cells[1:]])
    rows=candles(records,period,{})
    if len(rows)!=len(records):
        raise ValueError("分钟线字段不完整")
    for row,r in zip(rows,records):
        if len(r)>6 and r[6] not in ("","-","--"):
            row["a"]=number(r[6])
    return rows


def _hk_intervals(points,span):
    """Combine actual one-minute OHLCV bars within an HK trading session. Never infer highs from closes."""
    groups={}
    last_day=points[-1]["time"][:10]
    for r in points:
        stamp=dt.datetime.fromisoformat(r["time"])
        day=stamp.date().isoformat()
        minute=stamp.hour*60+stamp.minute
        if 570<=minute<=720:
            start,stop=570,720
        elif 780<=minute<=960 and not hongkong.half_day(stamp.date()):
            start,stop=780,960
        else:
            continue
        # Keep the opening print separate on m1. Other periods end on the right boundary.
        end=minute if span==1 else min(stop,start+max(1,(minute-start+span-1)//span)*span)
        groups.setdefault((day,start,end),[]).append((minute,r))
    rows=[]
    for (day,start,end),bucket in groups.items():
        first,last=bucket[0][0],bucket[-1][0]
        lower=start+((end-start-1)//span)*span+1
        if span>1 and first!=lower and not (first==start and lower==start+1):
            continue
        if last-first+1!=len(bucket) or last<end and bucket[-1][1] is not points[-1]:
            continue  # exclude gaps, apart from the still-forming final bar
        bars=[r for _,r in bucket]
        amount=None if any(b["a"] is None for b in bars) else round(sum(b["a"] for b in bars),2)
        rows.append(dict(time=bars[-1]["time"],o=bars[0]["o"],c=bars[-1]["c"],h=max(b["h"] for b in bars),
                         l=min(b["l"] for b in bars),v=sum(b["v"] for b in bars),a=amount))
    if not rows or rows[-1]["time"][:10]!=last_day:
        raise ValueError("没有连续的分钟数据")
    # Some half-day snapshots truncate all previous afternoons. Do not display them as full days.
    ends={r["time"][:10]:r["time"][11:] for r in rows}
    valid={d for d,t in ends.items() if d==last_day or t==("12:00" if hongkong.half_day(dt.date.fromisoformat(d)) else "16:00")}
    return [r for r in rows if r["time"][:10] in valid][-360:]


def hk_intraday(symbol,period):
    url=("https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=116."+symbol[2:]+
         "&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61"+
         "&klt="+period[1:]+"&fqt=0&end="+now().strftime("%Y%m%d")+"&lmt=360")
    message="港股分钟 K 暂不可用，可切换到分时或日 K"
    try:
        obj=json.loads(fetch(url,timeout=4))
        if obj["rc"]!=0 or not obj.get("data"):
            raise ValueError("暂无分钟数据")
        rows=_hk_bars(obj["data"],symbol,period,"klines")
        return dict(date=rows[-1]["time"][:10],rows=rows,basis="raw",source="东方财富 · 港元")
    except HTTPError as e:
        if e.code not in (502,503,504) or e.headers and e.headers.get("Retry-After"):
            raise ValueError(message) from None
    except (OSError,ValueError,LookupError,TypeError,AttributeError):
        pass
    # The trends feed carries full o/h/l/c, volume and amount for each minute.
    # A price-only timeline is not a substitute for intraday candles.
    url=("https://33.push2his.eastmoney.com/api/qt/stock/trends2/get?"
         "fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13&fields2=f51,f52,f53,f54,f55,f56,f57,f58"
         "&iscr=0&iscca=0&ndays=5&secid=116."+symbol[2:])
    try:
        obj=json.loads(fetch(url,timeout=3))
        if obj["rc"]!=0:
            raise ValueError("暂无分钟数据")
        bars=_hk_bars(obj["data"],symbol,"m1","trends")
        rows=_hk_intervals(bars,int(period[1:]))
    except (OSError,ValueError,LookupError,TypeError,AttributeError):
        raise ValueError(message) from None
    source="东方财富 · 1 分钟原始行情" if period=="m1" else "东方财富 · 1 分钟量价分时段汇总"
    return dict(date=rows[-1]["time"][:10],rows=rows,basis="raw",source=source+" · 港元")


@lru_cache(maxsize=6)
def _cn_minutes(symbol,slot):
    # A short, bounded cache lets 1/5/15/30/60 minute charts share one read.
    blob=read_json(FIVE_DAYS+symbol,symbol,timeout=2.5)
    points={}
    for day in blob["data"][:5]:
        frame=minutes(day,feed_unit(blob,symbol))
        for r in frame["rows"]:
            h,m=map(int,r["time"].split(":"))
            points[frame["date"],h*60+m]=(r["c"],r["volume"],r["amount"])
    return points


def cn_activity(rows,period,points,unit,*,index=False):
    """Attach only verified differences in cumulative turnover, never approximate from price."""
    span=int(period[1:])
    for bar in rows:
        day,clock=bar["time"].split()
        h,m=map(int,clock.split(":"))
        end=h*60+m
        now_point=points.get((day,end))
        if not now_point or now_point[2] is None or now_point[0]!=bar["c"]:
            continue
        start=end-span
        # 09:30 is its own bar for m1. Larger periods include the opening auction.
        # The 13:00 base is the last cumulative value before the lunch break.
        if end==570 or span>1 and start==570:
            previous=(0,0,0)
        else:
            previous=points.get((day,690 if start==780 else start))
        if not previous or previous[2] is None:
            continue
        lots=now_point[1]-previous[1]
        amount=round(now_point[2]-previous[2],2)
        # Two cumulative figures rounded to whole lots can differ by one lot.
        delta=1 if unit==1 else .01
        if min(lots,amount)<0 or abs(lots-bar["v"])>delta+1e-6:
            continue
        if not bar["v"] and (lots or amount):
            continue
        if index:
            # Index points cannot be used to price the constituents' traded volume.
            if bool(amount)==bool(bar["v"]):
                bar["a"]=amount
            continue
        low=max(0,bar["v"]-delta)*100*bar["l"]
        high=(bar["v"]+delta)*100*bar["h"]
        if low-.02<=amount<=high+.02 and (amount or not bar["v"]):
            bar["a"]=amount


def request(symbol,period,basis,*,full=False):
    if symbol.startswith("hk"):
        if period=="line":
            series,note=minute_frame(symbol)
            return dict(**series,basis="raw",source="腾讯港股 · 港元"+note)
        if period in ("day","week","month"):
            return hk_daily(symbol,period,basis,full=full)
        return hk_intraday(symbol,period)
    if period=="line":
        series,note=minute_frame(symbol)
        return dict(**series,basis="raw",source="腾讯分时"+note)
    if period in ("day","week","month"):
        return daily_chart(symbol,period,basis,full=full)
    blob=read_json(f"{INTRA}{symbol},{period},,360",symbol)
    unit=feed_unit(blob,symbol)
    rows=candles(blob[period],period,{},unit=unit)
    try:
        slot=int(time.monotonic()//(12 if session(now()).startswith("常规") else 90))
        cn_activity(rows,period,_cn_minutes(symbol,slot),unit)
    except (ValueError,OSError,LookupError,TypeError,AttributeError):
        pass  # The original price and volume bars are still useful on their own.
    count=sum(r["a"] is not None for r in rows)
    warning=f"成交额已核对 {count} / {len(rows)} 根" if count<len(rows) else ""
    return dict(rows=rows,date=rows[-1]["time"][:10],basis="raw",source="腾讯分钟行情",warning=warning)


def tape(code,period="line",basis="raw",*,cached=True,full=False):
    symbol=normalize(code)
    if period not in PERIODS or basis not in ("raw","qfq","hfq"):
        raise ValueError("无效的图表周期或复权方式")
    daily=period in ("day","week","month")
    if full and not daily:
        raise ValueError("仅日、周、月 K 支持读取更早日线")
    key=(symbol,period,basis if daily else "raw",full)
    ttl=4.0 if period=="line" else 30.0 if daily else 12.0
    hk_minutes=symbol.startswith("hk") and period.startswith("m") and not daily
    if hk_minutes and hongkong.session(now())=="休市日":
        ttl=900.0
    backup=None
    with _lock:
        if cached and key in _cache:
            t,v=_cache[key]
            age=time.monotonic()-t
            if age<ttl:
                return v
            if hk_minutes and age<3600:
                backup=v
    try:
        val=request(symbol,period,basis,full=True) if full else request(symbol,period,basis)
    except (ValueError,OSError):
        if not backup:
            raise
        return dict(backup,warning="更新失败 · 上次接收 "+backup["received"][:16].replace("T"," "))
    val.update(code=symbol,period=period,received=now().isoformat(timespec="seconds"))
    with _lock:
        if cached and val.get("history")!="partial":
            if full:
                # Keep a few expanded charts in RAM. The 30-slot cache also holds minute views.
                expanded=[k for k in _cache if k[-1] is True and k!=key]
                if len(expanded)>=4:
                    del _cache[expanded[0]]
            if len(_cache)>=30:
                del _cache[next(iter(_cache))]
            _cache[key]=(time.monotonic(),val)
    return val
