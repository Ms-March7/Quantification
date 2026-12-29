"""End-of-day ETF inputs. Exchange units, unadjusted closes, traded units and turnover."""
from __future__ import annotations

from contextlib import closing, contextmanager
import datetime as dt
from decimal import Decimal, InvalidOperation
from functools import lru_cache
import http.client
import json
import re
import sqlite3
import struct
import xml.etree.ElementTree as ET
import zipfile
import zlib

from . import breadth_source, breadth_store, cn_directory, etf_monitor
from . import instruments, quotes, sina_mainland, storage
from . import paths

CAP = 96 * storage.MIB
KINDS = {"wide": "宽基", "industry": "行业主题", "style": "风格策略", "active": "主动"}
SZ_DAY = etf_monitor.SZ_HISTORY.replace("/data?SHOWTYPE=JSON", "?SHOWTYPE=xlsx")
FIELDS = ("日期", "基金代码", "基金简称", "基金规模(份)")
BAR = struct.Struct("<IIQQ")  # yyyymmdd, close in mills, turnover in yuan, traded units
ERRORS = (OSError, ValueError, TypeError, LookupError, ArithmeticError, AttributeError,
          http.client.HTTPException, zipfile.BadZipFile, ET.ParseError, zlib.error)
VERSION = 2


@lru_cache(maxsize=1)
def former():
    """Dated identifiers, never offered as current listings or orderable securities."""
    out = {}
    for row in instruments.records("etf-former.csv"):
        k,tag = row["code"],row["symbol"]
        if (k in out or not re.fullmatch(r"[15][0-9]{5}",k) or row["kind"] not in KINDS.values()
                or not row["name"] or tag and tag not in instruments.catalog()):
            raise ValueError("历史 ETF 目录无效")
        out[k] = [row["name"],row["kind"],"",tag]
    return out


def universe():
    current = instruments.directory()["funds"]
    older = {k:v for k,v in former().items() if k not in current}
    return older|{k:v for k,v in current.items() if v[1] in KINDS.values()}


def location():
    db = paths.checked_file(paths.LOCAL/"etf_history.sqlite3")
    for suffix in ("-journal", "-wal", "-shm"):
        paths.checked_file(db.with_name(db.name+suffix))
    return db


@contextmanager
def connect(write=False):
    if write:
        paths.ensure_directory(paths.LOCAL)
        storage.check_space(2*storage.MIB)
    mode = "rwc" if write else "ro"
    with closing(sqlite3.connect(f"{location().as_uri()}?mode={mode}", uri=True, timeout=5)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        if write:
            page = db.execute("PRAGMA page_size").fetchone()[0]
            db.execute(f"PRAGMA max_page_count={CAP//page}")
            db.execute("CREATE TABLE IF NOT EXISTS etf (k TEXT PRIMARY KEY, v BLOB NOT NULL) WITHOUT ROWID")
            db.commit()
        yield db


def compress(data):
    if not isinstance(data, bytes):
        data = json.dumps(data, separators=(",",":"), ensure_ascii=False, allow_nan=False).encode()
    return zlib.compress(data,3)


def put(db, key, data):
    db.execute("INSERT OR REPLACE INTO etf VALUES(?,?)",(key,compress(data)))


def get(db, key, binary=False):
    hit = db.execute("SELECT v FROM etf WHERE k=?",(key,)).fetchone()
    if not hit:
        return None
    raw = breadth_store.inflate(hit[0])
    return raw if binary else json.loads(raw)



def sz_units(s):
    # The downloadable report uses whole units. The small JSON monitor uses 万份.
    try:
        value = Decimal(str(s).replace(",",""))
    except InvalidOperation:
        raise ValueError("深市 ETF 份额无效") from None
    if not value.is_finite() or not 0<value<10**15 or value!=value.to_integral_value():
        raise ValueError("深市 ETF 份额无效")
    return int(value)


def report(market, day, payload):
    if market=="sh":
        doc = json.loads(payload)
        if len(doc["result"])!=int(doc["pageHelp"]["total"]):
            raise ValueError("沪市 ETF 份额未完整返回")
        rows = ((r["STAT_DATE"],r["SEC_CODE"],r["TOT_VOL"]) for r in doc["result"])
        prefix,parse = "5",etf_monitor.share_count
    elif market=="sz":
        rows = ((d,code,size) for d,code,_,size in cn_directory.sz_sheet(payload,FIELDS))
        prefix,parse = "1",sz_units
    else:
        raise ValueError("未知 ETF 市场")
    out = {}
    for d,k,value in rows:
        code = k.strip()
        if d!=day or code in out or not re.fullmatch(prefix+r"[0-9]{5}",code):
            raise ValueError("交易所份额日期或代码不符")
        if value in ("","-","0","0.00",0,None):
            continue
        out[code] = parse(value)
    return out


def read_report(feed, market, day):
    if market=="sh":
        data = feed.get(etf_monitor.SH_DAY+day,etf_monitor.SH_REF)
    else:
        data = feed.get(SZ_DAY+"&txtStart="+day+"&txtEnd="+day,etf_monitor.SZ_REF)
    return report(market,day,data)


def ticker(code):
    return ("sh" if code.startswith("5") else "sz")+code


def bars(code, raw):
    rows = sina_mainland.series(raw,ticker(code))
    packed = bytearray()
    for d,o,c,h,l,_,qty,value in rows:
        if not (0<l<=min(o,c)<=max(o,c)<=h<100000 and abs(round(c*1000)-c*1000)<.00001):
            continue
        if not (0<qty<1e15 and 0<value<1e15 and .98*l<=value/qty<=1.02*h):
            if l==h:
                continue
            # Preserve the close for an independent check, never publish a zero.
            value = 0
        packed += BAR.pack(int(d.replace("-","")),round(c*1000),round(value),round(qty) if value else 0)
    if not packed:
        raise ValueError("基金日线无有效成交")
    return bytes(packed)


def dated_quotes(feed, codes, start, end, *, closes=False):
    """A second unadjusted daily source, in lots and 10,000 yuan respectively."""
    if (not 1<=len(codes)<=40 or len(set(codes))!=len(codes) or
            any(not re.fullmatch("[15][0-9]{5}",k) for k in codes)):
        raise ValueError("ETF 行情补充清单无效")
    begin,through = dt.date.fromisoformat(start),dt.date.fromisoformat(end)
    if not 0<=(through-begin).days<=45:
        raise ValueError("ETF 行情补充区间无效")
    requested = {"cn_"+k for k in codes}
    url = ("https://q.stock.sohu.com/hisHq?code="+",".join(sorted(requested))+
           f"&start={begin:%Y%m%d}&end={through:%Y%m%d}&stat=0&order=A&period=d&rt=json")
    return parse_dated(feed.get(url),requested,start,end,closes=closes)


def parse_dated(raw, requested, start, end, *, closes=False):
    from . import market
    results = {}
    for item in json.loads(raw.decode("gb18030","replace")):
        symbol = item.get("code")
        if item.get("status")!=0 or not item.get("hq"):
            continue
        if symbol not in requested or symbol[3:] in results:
            raise ValueError("补充行情代码不符")
        try:
            closed = set()
            rows = market.parse(json.dumps([item]).encode(),symbol,closed=closed)
        except ERRORS:
            continue
        # Keep all reported dates for the independent gap check. A rounded
        # turnover too small for pricing does not mean the quote was absent.
        found = dict.fromkeys(closed,0) if closes else {}
        for d,o,c,h,l,_,lots,amt,_ in rows:
            if d<start or d>end or d in found:
                raise ValueError("补充行情日期不符")
            if closes:
                found[d] = round(c*1000) if 0<c<100000 and abs(round(c*1000)-c*1000)<.00001 else 0
                continue
            if (0<lots<10**13 and 0<amt<10**11 and 0<l<=min(o,c)<=max(o,c)<=h<100000
                    and abs(round(c*1000)-c*1000)<.00001
                    and .98*l<=amt*100/lots<=1.02*h):
                found[d] = (round(c*1000),round(amt*10000),round(lots*100))
        if found:
            results[symbol[3:]] = found
    return results


def enrich(raw, entries, *, append=False):
    """Only replace missing turnover with a matching close. Appends are for new dates."""
    buf = bytearray(raw)
    dates = {d:(i*BAR.size,c,m) for i,(d,c,m,_) in enumerate(BAR.iter_unpack(raw))}
    for day,(close,amount,volume) in sorted(entries.items()):
        key = int(day.replace("-",""))
        if key in dates:
            offset,px,money = dates[key]
            if not money and px==close:
                BAR.pack_into(buf,offset,key,close,amount,volume)
        elif append and (not dates or key>max(dates)):
            buf += BAR.pack(key,close,amount,volume)
    return bytes(buf)


def read_bars(feed, code):
    url = "https://finance.sina.com.cn/realstock/company/"+ticker(code)+"/hisdata_klc2/klc_kl.js"
    return bars(code,feed.get(url))


def calendar(now):
    today = now.date()
    if now.hour*60+now.minute<910:
        today -= dt.timedelta(days=1)
    cutoff = today.isoformat()
    saved = []
    try:
        if breadth_store.location("cn").is_file():
            with closing(breadth_store.connect("cn")) as db:
                if (breadth_store.read(db,"status") or {}).get("ready"):
                    saved = sorted(d for d in breadth_store.read(db,"calendar")["days"] if d<=cutoff)
    except (*ERRORS, sqlite3.Error):
        pass
    if saved and saved[-1]==cutoff:
        return saved
    try:
        feed = breadth_source.Feed()
        raw = sina_mainland.download(feed,"sh000001")
        dates = [r[0] for r in sina_mainland.series(raw.encode("ascii"),"sh000001") if r[0]<=cutoff]
        if dates and (not saved or dates[-1]>saved[-1]):
            if saved and saved[-6:]!=[d for d in dates if d<=saved[-1]][-6:]:
                raise ValueError("交易日历无法衔接")
            saved = dates
    except ERRORS:
        pass
    if not saved:
        raise ValueError("未取得交易日历，请稍后重试")
    if (saved[-1]<cutoff and today.weekday()<5 and
            etf_monitor.exchange_dates(now)[:2]==[cutoff,saved[-1]]):
        # Never infer a trading day from the weekday alone.
        try:
            snap = quotes.snapshot(["510300"],cached=False)
            if any(b.get("quote_at","")[:10]==cutoff and b["quote_at"][11:16]>="15:00"
                   and (b.get("amount") or 0)>0 for b in snap["books"]):
                saved.append(cutoff)
        except ERRORS:
            pass
    return saved


SPLIT_REF = "https://fund.eastmoney.com/data/fundchaifen.html"
SPLIT_URL = ("https://fund.eastmoney.com/Data/funddataIndex_Interface.aspx"
             "?dt=9&page={}&rank=FSRQ&sort=desc&gs=&ftype=&year={}")


def split_page(raw, year, page):
    """Read the two JSON arrays from the public split table. Never evaluate scripts."""
    data = raw.decode("utf-8-sig")
    def table(name):
        match = re.search(r"\bvar\s+"+name+r"\s*=\s*",data)
        if not match:
            raise ValueError("份额折算表格式异常")
        return json.JSONDecoder().raw_decode(data,match.end())[0]

    pages,limit,current = table("pageinfo")
    rows = table("jjcf_data")
    if (current!=page or not 1<=current<=pages<=32 or not 1<=len(rows)<=limit<=500
            or current<pages and len(rows)!=limit):
        raise ValueError("份额折算表页码或条数不完整")
    out = {}
    for code,name,d,kind,ratio,*_ in rows:
        if not re.fullmatch(r"[15]\d{5}",code):
            continue
        if dt.date.fromisoformat(d).year!=year or kind not in ("份额分拆","份额折算"):
            raise ValueError("份额折算日期或类别无效")
        # A disclosed event without a ratio must suppress the estimate.
        multiple = ratio if type(ratio) in (float,int) and .00001<ratio<10000 else None
        out.setdefault(code,{})[d] = multiple
    return pages,out


def read_splits(feed, year):
    result = {}
    for page in range(1,33):
        raw = feed.get(SPLIT_URL.format(page,year),SPLIT_REF)
        pages,entries = split_page(raw,year,page)
        for code,events in entries.items():
            result.setdefault(code,{}).update(events)
        if page==pages:
            return result
    raise ValueError("份额折算表未读完")


def close_batches(feed, codes, day):
    """A single new session can be filled without refetching every fund's daily series."""
    for i in range(0,len(codes),64):
        batch = [ticker(k) for k in codes[i:i+64]]
        try:
            payload = feed.get("https://qt.gtimg.cn/q="+",".join(batch))
            books,_ = quotes.group_quotes(payload,batch)
        except ERRORS:
            # The caller tries just the missing symbols against a dated source.
            yield {}
            continue
        rows = {}
        for b in books:
            stamp = dt.datetime.fromisoformat(b["quote_at"]).astimezone(quotes.CN)
            close,amount = b["last"],b.get("amount")
            volume = (b.get("volume") or 0)*100  # quotes.detail normalizes lots
            if (b.get("code") in batch and stamp.date().isoformat()==day and stamp.time()>=dt.time(15)
                    and close and amount and 0<b["low"]<=close<=b["high"]<100000
                    and 0<volume<10**15 and 0<amount<10**15 and .98*b["low"]<=amount/volume<=1.02*b["high"]
                    and abs(round(close*1000)-close*1000)<.00001):
                rows[b["code"][2:]] = BAR.pack(int(day.replace("-","")),round(close*1000),round(amount),round(volume))
        yield rows

# Final snapshots use a row per listing and date. The status bit distinguishes a
# missing estimate from a measured zero. Retain the prior disclosure so a change
# of price basis never requires a download or a second copy of the daily panel.
DAILY = struct.Struct("<IQIQQQB")  # code, shares, close (mills), turnover, volume, prior, flags
OBSERVED, ADJUSTED, UNVERIFIED = 1, 2, 4


def estimate(before, after, numerator, multiple=1, *, divisor=1000):
    """Exchange units already reflect the split at the close of the base date.
    That day's traded price is still quoted per old share.
    """
    if not before or not after or not numerator or not multiple or not divisor:
        return None
    if multiple==1:
        return round((after-before)*numerator/divisor)
    return round((Decimal(after)/Decimal(str(multiple))-before)*numerator/divisor)


def classify(day, previous, current, listed, prices, events, suspect):
    packed = bytearray()
    seen = quoted = matched = changed = skipped = 0
    for code,(close,amount,volume) in zip(listed,prices,strict=True):
        shares = current.get(code,0)
        if not (shares or close):
            continue
        if shares:
            seen += 1
            if close:
                quoted += 1
        multiple = events.get(code,{}).get(day,1)
        flags = ADJUSTED if multiple and multiple!=1 else 0
        before = previous.get(code,0)
        if not multiple or code in suspect:
            flags |= UNVERIFIED
            skipped += 1
        elif before and shares and close and amount and volume:
            flags |= OBSERVED
            matched += 1
            changed += bool(flags & ADJUSTED)
        packed += DAILY.pack(int(code),shares,close,amount,volume,before,flags)
    return bytes(packed),dict(reported=seen,priced=quoted,estimated=matched,
                               adjusted=changed,uncertain=skipped)


def dividends(db, code, day, source):
    """Resolve a possible large ex-dividend gap without changing the traded close."""
    key = "cash:"+code
    cached = get(db,key) or {}
    if day not in cached and source:
        try:
            plans = source(code,day)
        except ERRORS:
            return 0
        cached.update({p["base"]:p["cash"] for p in plans if p["kind"]=="息"})
        if day in cached:
            with db:
                put(db,key,cached)
    return cached.get(day,0)*1000


def join_quotes(db, days, listed, events, check, actions=None):
    """Transpose compact per-fund series; avoid millions of Python dict entries."""
    lookup = {int(d.replace("-","")):j for j,d in enumerate(days)}
    panel = [bytearray(PRICE.size*len(listed)) for d in days]
    unverified = [set() for d in days]
    ranges = {}
    for i,code in enumerate(listed):
        if i%25==0:
            check()
        prev = -2
        value = 0
        for date,close,amount,volume in BAR.iter_unpack(get(db,"px:"+code,True) or b""):
            j = lookup.get(date)
            if j is None or not amount or not volume:
                continue
            PRICE.pack_into(panel[j],i*PRICE.size,close,amount,volume)
            if j:
                ranges.setdefault(code,[days[j],days[j]])[1] = days[j]
            # If a price reset was missed by the disclosure table, neither
            # neighbouring observation is safe to count as a subscription.
            if j==prev+1 and value:
                rate = events.get(code,{}).get(days[prev],1)
                cash = dividends(db,code,days[j],actions) if rate==1 and close/value<.785 else 0
                if not rate or abs((close*rate+cash)/value-1)>.215:
                    unverified[prev].add(code)
                    unverified[j].add(code)
            prev,value = j,close
    return panel,unverified,ranges


PRICE = struct.Struct("<IQQ")


def recent_units(codes, days):
    """Reuse verified exchange reports, including when the live endpoint is slow."""
    try:
        if not location().is_file():
            return {}
        venues = {ticker(k)[:2] for k in codes}
        local = {}
        with connect() as db:
            db.execute("BEGIN")
            info = get(db,"status") or {}
            if info.get("version")!=VERSION:
                return {}
            for d in days:
                if d not in info.get("quality",{}):
                    continue
                for market in venues:
                    rows = get(db,market+":"+d) or {}
                    for k in codes:
                        value = rows.get(k)
                        if type(value) is int and 0<value<10**15:
                            local.setdefault(k,{})[d] = value
        return local
    except (*ERRORS,sqlite3.Error):
        return {}


def combine(db, day):
    sh,sz = get(db,"sh:"+day),get(db,"sz:"+day)
    return (sh|sz) if sh and sz else {}


def reference_closes(feed, code, start, end):
    """Independent unadjusted bar dates. Used only for checking gaps, never as VWAP."""
    if not re.fullmatch("[15][0-9]{5}",code) or not 0<=(end-start).days<=800:
        raise ValueError("复核窗口超出范围")
    symbol = ticker(code)
    url = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={symbol},day,{start},{end},640,"
    data = json.loads(feed.get(url))
    rows = data["data"][symbol].get("day")
    if data.get("code")!=0 or not rows or len(rows)>640:
        raise ValueError("未取得未复权日线")
    reference = {}
    previous = None
    for rec in rows:
        d,o,c,h,l,vol = rec[:6]
        day = dt.date.fromisoformat(d)
        o,c,h,l,vol = map(float,(o,c,h,l,vol))
        if (not start<=day<=end or d!=day.isoformat() or previous and day<=previous
                or not 0<l<=min(o,c)<=max(o,c)<=h<100000 or not 0<=vol<1e15
                or abs(round(c*1000)-c*1000)>.00001):
            raise ValueError("复核日线日期或价格无效")
        previous = day
        reference[d] = round(c*1000) if vol else 0
    return reference


def bracketed_gaps(raw, reference, wanted):
    """Require matching closes on both sides, and no bar in either daily source."""
    bars = {d:(p if amt and qty else 0) for d,p,amt,qty in BAR.iter_unpack(raw)}
    common = [day for day,close in reference.items()
              if close and bars.get(int(day.replace("-","")))==close]
    if len(common)<2:
        return set()
    first,last = min(common),max(common)
    return {d for d in wanted if first<d<last and d not in reference
            and int(d.replace("-","")) not in bars}


def covered(quality, excluded=0):
    n,priced = quality["reported"],quality["priced"]
    return bool(n and priced>=n*.8 and priced>=(n-excluded)*.93)


def build(db, days, latest, check=lambda:None, progress=lambda n,total:None, *,
          actions=None, summaries=None, review=None):
    """Rebuild atomically. No missing day may be bridged for a share delta."""
    if len(days)<2 or days!=sorted(set(days)) or days[-1]>latest:
        raise ValueError("ETF 历史至少需要两个连续交易日")
    events = {}
    for year in sorted({d[:4] for d in days}):
        source = get(db,"split:"+year)
        if source is None:
            raise ValueError(year+" 年份额折算表待补")
        for code,entries in source.items():
            events.setdefault(code,{}).update(entries)
    funds = universe()
    codes = sorted(funds)
    panel,suspect,ranges = join_quotes(db,days,codes,events,check,actions)
    directory = instruments.directory()
    known = directory["funds"].keys()|funds.keys()
    stats = {}
    missing,thin = [],{}
    previous = combine(db,days[0])
    old = get(db,"status") or {}
    # Permit concurrent readers of the previous complete version during assembly.
    staging = []
    for i,day in enumerate(days[1:],1):
        check()
        current = combine(db,day)
        prices = PRICE.iter_unpack(panel[i])
        packed,quality = classify(day,previous,current,codes,prices,events,suspect[i])
        quality["outside"] = len(current.keys()-known)
        if covered(quality):
            stats[day] = quality
            staging.append(("day:"+day,zlib.compress(packed,3)))
        else:
            # Early years have many thinly traded ETFs. Never extend this
            # exception to a pending close, changed units or a one-sided report.
            candidates = {str(k) for k,n,px,_,_,prev,flags in DAILY.iter_unpack(packed)
                          if n and n==prev and not px and not flags
                          and str(k) in ranges and ranges[str(k)][0]<day<ranges[str(k)][1]}
            if day<days[-1] and covered(quality,len(candidates)):
                thin[day] = (quality,zlib.compress(packed,3),candidates)
            else:
                missing.append(day)
        previous = current
        if i%20==0 or i==len(days)-1:
            progress(i,len(days)-1)
    if thin:
        def pending():
            gaps = {}
            for day,(q,_,candidates) in thin.items():
                saved = candidates.intersection(get(db,"gap:"+day) or [])
                if not covered(q,len(saved)):
                    gaps[day] = candidates-saved
            return gaps
        if review and pending():
            review(pending)
        for day,(quality,blob,candidates) in thin.items():
            count = len(candidates.intersection(get(db,"gap:"+day) or []))
            if covered(quality,count):
                quality["pairedGaps"] = count
                stats[day] = quality
                staging.append(("day:"+day,blob))
            else:
                missing.append(day)
        missing.sort()
    if not stats or not any(s["estimated"] for s in stats.values()):
        raise ValueError("交易所份额与日线尚未配齐，请稍后续传")
    if set(old.get("quality",{}))-stats.keys():
        raise ValueError("新数据缺少已有交易日，已保留上版历史")
    last = max(stats)
    if old.get("end","")>last:
        raise ValueError("本次数据较旧，已保留上版历史")
    info = dict(ready=True,version=VERSION,first=days[1],end=last,baseline=days[0],
                ranges={k:[fr,min(to,last)] for k,(fr,to) in ranges.items() if fr<=last},
                days=days[1:days.index(last)+1],latest=latest,updated=quotes.now().isoformat(timespec="seconds"),
                quality=stats,missing=missing,directory=directory["date"],count=len(codes),
                former={k:funds[k] for k in funds.keys()-directory["funds"].keys()})
    if summaries:
        del panel
        staging.extend(summaries(info,funds,events,dict(staging),check))
    check()
    storage.check_space(sum(len(v) for _,v in staging))
    with db:
        db.executemany("INSERT OR REPLACE INTO etf VALUES(?,?)",staging)
        put(db,"status",info)
        put(db,"names",funds)
        put(db,"events",{k:events[k] for k in codes if k in events})
    return info

def sz_reports(feed, dates):
    """A short trading-date range fits in one public workbook, including its XML limit."""
    dates = sorted(dates)
    if not 1<=len(dates)<=20:
        raise ValueError("深市份额每批限 20 个交易日")
    raw = feed.get(SZ_DAY+"&txtStart="+dates[0]+"&txtEnd="+dates[-1],etf_monitor.SZ_REF)
    results = {d:{} for d in dates}
    for d,k,_,size in cn_directory.sz_sheet(raw,FIELDS):
        if d not in results:
            if dates[0]<=d<=dates[-1]:
                continue
            raise ValueError("深市份额区间异常")
        result = results[d]
        code = k.strip()
        if code in result or not re.fullmatch(r"1[0-9]{5}",code):
            raise ValueError("深市份额代码异常")
        if size not in ("","-","0","0.00"):
            result[code] = sz_units(size)
    return results

def check_day(record,previous,known,quality,gaps=()):
    """Validate the links used for both price bases, including days with zero change."""
    seen = priced = matched = adjusted = uncertain = last = paired = 0
    units = {}
    for code,shares,close,amount,volume,before,flags in DAILY.iter_unpack(record):
        if code<=last or code not in known or flags & ~(OBSERVED|ADJUSTED|UNVERIFIED):
            raise ValueError("基金代码、顺序或状态无效")
        if bool(close)!=bool(amount) or bool(amount)!=bool(volume):
            raise ValueError("成交金额、份数和价格不配对")
        if previous is not None and previous.get(code,0)!=before:
            raise ValueError("相邻份额无法衔接")
        valid = bool(shares and before and close and not flags & UNVERIFIED)
        if valid!=bool(flags & OBSERVED):
            raise ValueError("净流入有效标记异常")
        if shares:
            units[code] = shares
            seen += 1
            priced += bool(close)
            if gaps and shares==before and not close and not flags and str(code) in gaps:
                paired += 1
        matched += valid
        adjusted += valid and bool(flags & ADJUSTED)
        uncertain += bool(flags & UNVERIFIED)
        last = code
    counts = (seen,priced,matched,adjusted,uncertain)
    if counts!=tuple(quality[k] for k in ("reported","priced","estimated","adjusted","uncertain")):
        raise ValueError("份额估算覆盖数不符")
    if paired!=quality.get("pairedGaps",0) or not covered(quality,paired):
        raise ValueError("缺价复核记录不符")
    return units


def verify():
    try:
        if not location().is_file():
            return "missing"
        with connect() as db:
            db.execute("BEGIN")
            if db.execute("PRAGMA quick_check").fetchone()!=("ok",):
                raise ValueError("历史库结构异常")
            info = get(db,"status")
            if not info:
                return "partial"
            if info["version"]!=VERSION or info["days"]!=sorted(set(info["days"])):
                raise ValueError("缓存版本或交易日异常")
            known = {int(code) for code in get(db,"names")}
            if (len(known)!=info["count"] or info["days"][0]!=info["first"]
                    or info["days"][-1]!=info["end"] or info["end"] not in info["quality"]):
                raise ValueError("历史区间或基金目录不匹配")
            previous = {int(k):v for k,v in combine(db,info["baseline"]).items()}
            for day in info["days"]:
                if day in info["missing"]:
                    previous = None
                    continue
                record = get(db,"day:"+day,True)
                if not record or len(record)%DAILY.size:
                    raise ValueError("历史记录不完整")
                quality = info["quality"][day]
                gaps = set(get(db,"gap:"+day) or []) if quality.get("pairedGaps") else ()
                previous = check_day(record,previous,known,quality,gaps)
            return "partial" if info["missing"] else "ok"
    except (*ERRORS,sqlite3.Error,struct.error):
        return "invalid"
