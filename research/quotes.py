"""只读、显式请求的沪深北五档与港股快照。无登录、下单或常驻轮询。"""
from __future__ import annotations

import threading
import argparse
import gzip
import zlib
import datetime as dt
import json
import math
import re
import time
import urllib.request
from urllib.parse import urlsplit

from . import hongkong
from .publicfeed import NoRedirect

CN = dt.timezone(dt.timedelta(hours=8))
SAMPLE = ("sh600519", "sz000001", "sz300750", "sh510300")
INDICES = ("sh000001", "sz399001", "sz399006", "sh000680", "sh000510", "sh000300", "sh000905", "sh000852")
HK_INDICES = ("hkHSI", "hkHSTECH", "hkHSCEI")
# 交易所公布的沪深市场日历。其余年份明确标出节假日未核。
HOLIDAYS = {
    2026: ((101, 103), (215, 223), (404, 406), (501, 505), (619, 621), (925, 927), (1001, 1007)),
    2027: ((101, 103), (205, 212), (403, 405), (501, 505), (609, 609), (915, 915), (1001, 1007)),
}


def now():
    return dt.datetime.now(CN)


def session(t):
    t = t.astimezone(CN)
    md = t.month * 100 + t.day
    if t.weekday() >= 5 or any(a <= md <= b for a, b in HOLIDAYS.get(t.year, ())):
        return "休市日"
    hm = t.hour * 100 + t.minute
    if 930 <= hm < 1130 or 1300 <= hm < 1457:
        return "常规连续竞价时段" if t.year in HOLIDAYS else "常规时段·节假日未核"
    return "非连续竞价时段"


def number(x):
    v = float(x)
    if not math.isfinite(v) or v < 0:
        raise ValueError("无效价格或数量")
    return v


def levels(items):
    if len(items) != 10:
        raise ValueError("档位字段数异常")
    result = []
    for price, qty in zip(items[::2], items[1::2]):
        p, q = number(price), number(qty)
        if not q.is_integer() or (p == 0 and q != 0):
            raise ValueError("档位价量不匹配")
        result.append([p, int(q)] if p else None)
    return result


def divisor(code,volume=None,amount=None,avg=None):
    # Tencent's cumulative volumes for STAR are normally shares. Depth is already lots.
    # The amount/VWAP unit check also detects a publisher convention change.
    if volume and amount and avg:
        ratio=amount/(volume*avg)
        if .80<ratio<1.20:
            return 100
        if 80<ratio<120:
            return 1
    return 100 if code.startswith(("sh688","sh689")) else 1


def detail(fields,code):
    """Amounts in yuan, volume in displayed lots. Retain source precision when available."""
    def at(i):
        if i>=len(fields) or fields[i].strip() in ("","--","-"):
            return None
        try:
            return number(fields[i])
        except (ValueError,OverflowError):
            return None

    fund=code.startswith(("sh5","sz1"))
    def multiple(i):
        # Negative earnings are meaningful. Zero is also the feed's missing-value sentinel.
        return None if fund or i>=len(fields) else hongkong.optional(fields[i]) or None

    # Extended snapshots use different offsets in Hong Kong. Never guess a
    # missing field from a price multiple or from the order book.
    def change(i):
        return hongkong.optional(fields[i]) if i<len(fields) else None

    hands=at(36) if at(36) is not None else at(6)
    wan=at(57) if at(57) is not None else at(37)
    amount=None if wan is None else round(wan*10000,2)
    facts=fields[35].split("/") if len(fields)>35 else []
    if len(facts)==3:
        try:
            exact=number(facts[2])
            if amount is None or abs(exact-amount)<=10000:
                amount=exact
        except ValueError:
            pass
    unit=divisor(code,hands,amount,at(51))
    def lots(v):
        return round(v/unit,2) if v is not None else None
    return dict(volume=lots(hands),amount=amount,amt_unit="元",turnover=at(38),amplitude=at(43),
                volume_divisor=unit,volume_unit="手",currency="CNY",pe=multiple(39),pb=multiple(46),
                pe_dynamic=multiple(52),pe_static=multiple(53),
                upper=at(47),lower=at(48),ratio=at(49),average=at(51),
                outer=lots(at(7)),inner=lots(at(8)),market_cap=at(45),float_cap=at(44),
                shares=at(73) or None,float_shares=at(72) or None,
                dividend_yield=None if fund else at(64),
                high52=at(67) or None,low52=at(68) or None,
                ret5=change(63),ret10=change(69),ret20=change(70),ret60=change(71),ret180=change(75),ytd=change(62))


def parse_quotes(raw, codes):
    result = {}
    for line in raw.decode("gb18030").splitlines():
        match = re.fullmatch(r'v_((?:sh|sz)[0-9]{6}|bj920[0-9]{3}|hk[0-9]{5})="([^"]*)";?', line.strip())
        if not match or match[1] not in codes:
            continue
        code = match[1]
        fields = match[2].split("~")
        if len(fields) < 35 or fields[2] != code[2:] or code in result:
            raise ValueError("代码、字段数或重复记录异常")
        if code.startswith("hk"):
            result[code]=hongkong.quote(code,fields,number)
            continue
        stamp = dt.datetime.strptime(fields[30], "%Y%m%d%H%M%S").replace(tzinfo=CN)
        result[code] = dict(code=code, name=fields[1], last=number(fields[3]), prev=number(fields[4]),
                            open=number(fields[5] or "0"), high=number(fields[33] or "0"),
                            low=number(fields[34] or "0"),
                            quote_at=stamp.isoformat(), size_unit="手（页面显示值）",
                            bids=levels(fields[9:19]), asks=levels(fields[19:29]),**detail(fields,code))
    missing = set(codes) - set(result)
    if missing:
        raise ValueError("行情缺失，未沿用旧值 " + ", ".join(sorted(missing)))
    return [result[k] for k in codes]


def quality(book, received):
    stamp = dt.datetime.fromisoformat(book["quote_at"])
    age = (received - stamp).total_seconds()
    hk=book["code"].startswith("hk")
    s = hongkong.session(received) if hk else session(received)
    flags = ["港股行情可能延迟"] if hk else []
    if not s.startswith("常规"):
        flags.append(s + "·仅快照")
    elif received.year not in HOLIDAYS:
        flags.append("节假日未核")
    if stamp.date() != received.date():
        flags.append("非当日")
    if age < -2:
        flags.append("来源时钟超前")
    if s.startswith("常规") and age > 15:
        flags.append("来源时间滞后超过15秒")
    if book["last"] <= 0:
        flags.append("无有效最新价")
    if hk:
        return dict(age_s=round(age,2),flags=flags,trading=s.startswith("常规"))
    if any(x is None for x in book["bids"] + book["asks"]):
        flags.append("盘口不足五档")
    for side, sign in (("bids", -1), ("asks", 1)):
        ps = [x[0] for x in book[side] if x]
        if any((v - u) * sign <= 0 for u, v in zip(ps, ps[1:])):
            flags.append("档位次序异常")
    if book["bids"][0] and book["asks"][0] and book["bids"][0][0] >= book["asks"][0][0]:
        flags.append("买卖价交叉或相等")
    return dict(age_s=round(age, 2), flags=flags,trading=s.startswith("常规"))


def fetch(url,timeout=7,*,compressed=False,referer=None):
    headers={"Accept-Encoding":"gzip"} if compressed else {}
    if referer:
        headers["Referer"]=referer
    request=urllib.request.Request(url,headers=headers) if headers else url
    parts=urlsplit(url)
    public=parts.scheme=="https" and parts.netloc in (
        "qt.gtimg.cn", "datacenter.eastmoney.com", "datacenter-web.eastmoney.com", "web.ifzq.gtimg.cn",
        "vip.stock.finance.sina.com.cn")
    open_request=(urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect).open
                  if public else urllib.request.urlopen)
    with open_request(request, timeout=timeout) as resp:
        if not resp.geturl().startswith("https://") or public and resp.geturl()!=url:
            raise ValueError("非 HTTPS 响应")
        if compressed and resp.headers.get("Content-Encoding","").lower()=="gzip":
            try:
                with gzip.GzipFile(fileobj=resp) as stream:
                    data=stream.read(2_000_001)
            except (EOFError,zlib.error) as exc:
                raise ValueError("压缩行情不完整") from exc
        else:
            data=resp.read(2_000_001)
    if len(data) > 2_000_000:
        raise ValueError("响应异常大")
    return data


def exchange_book(code):
    """只做单次对照。保留源站档位数量，绝不推断缺失的零股。"""
    sid = code[2:]
    if code.startswith("hk"):
        raise ValueError("港股公共行情无五档对照")
    if code.startswith("bj"):
        raise ValueError("北交所暂未接入五档对照")
    if code.startswith("sh"):
        url = ("https://yunhq.sse.com.cn:32042/v1/sh1/snap/" + sid +
               "?select=code,name,last,open,high,low,bid,ask")
        doc = json.loads(fetch(url))
        actual, _, last, _, _, _, bid, ask = doc["snap"]
        stamp = dt.datetime.strptime(str(doc["date"]) + str(doc["time"]).zfill(6),
                                     "%Y%m%d%H%M%S")
        unit = "股或份"
    else:
        url = "https://www.szse.cn/api/market/ssjjhq/getTimeData?marketId=1&code=" + sid
        doc = json.loads(fetch(url))["data"]
        actual, last = doc["code"], doc["now"]
        stamp = dt.datetime.fromisoformat(doc["marketTime"])
        v = [k for x in doc["sellbuy5"] for k in (x["price"], x["volume"])]
        ask, bid, unit = v[:10], v[10:], "深交所网页原值"
    if actual != sid:
        raise ValueError("交易所返回了其他代码")
    return dict(last=number(last), quote_at=stamp.replace(tzinfo=CN).isoformat(),
                size_unit=unit, bids=levels(bid), asks=levels(ask))


def compare(a, b):
    pairs = [(x, y) for k in ("bids", "asks") for x, y in zip(a[k], b[k]) if x and y]
    return dict(same_date=a["quote_at"][:10] == b["quote_at"][:10],
                same_last=a["last"] == b["last"], comparable=len(pairs),
                matched_prices=sum(x[0] == y[0] for x, y in pairs))


_lock = threading.Lock()
_rank_lock = threading.Lock()
_rank_cache = {}
_cached = {}  # short-lived, process-local, discarded on exit


def release():
    with _lock:
        _cached.clear()
        _rank_cache.clear()
    hongkong.release()


def normalize(s):
    if not isinstance(s,str):
        raise ValueError("请输入沪深北六位或港股五位代码")
    s=s.lower().strip()
    if re.fullmatch(r"(?:hk[0-9]{5}|[0-9]{5}(?:\.hk)?)",s):
        return "hk"+s.removeprefix("hk").removesuffix(".hk")
    if re.fullmatch(r"(?:bj)?920[0-9]{3}",s):
        return "bj"+s.removeprefix("bj")
    if re.fullmatch(r"[56][0-9]{5}",s):
        return "sh"+s
    if re.fullmatch(r"[013][0-9]{5}",s):
        return "sz"+s
    if re.fullmatch(r"(?:sh[56]|sz[013])[0-9]{5}",s):
        return s
    raise ValueError("请输入沪深北六位或港股五位代码")


def index_quotes(raw,received,allowed=INDICES+HK_INDICES):
    """Indices have no order book. Decode them separately, including only well-formed rows."""
    values={}
    for line in raw.splitlines():
        m=re.fullmatch(rb'v_((?:sh|sz|bj)[0-9]{6}|hk[A-Z]{3,6})="([^"]*)";?',line.strip())
        if not m or m[1].decode("ascii") not in allowed:
            continue
        key=m[1].decode("ascii")
        try:
            f=m[2].decode("gb18030").split("~")
            if f[2]!=key[2:]:
                continue
            hk=key in HK_INDICES
            fmt="%Y/%m/%d %H:%M:%S" if hk else "%Y%m%d%H%M%S"
            ts=dt.datetime.strptime(f[30],fmt).replace(tzinfo=CN)
            phase=hongkong.session(received) if hk else session(received)
            last,ref=number(f[3]),number(f[4])
            age=(received-ts).total_seconds()
            if last and ref:
                def positive(i):
                    n=hongkong.optional(f[i]) if i<len(f) else None
                    return n if n is not None and n>0 else None
                # Index values are points. HK index field 36 is a monetary figure, not shares.
                wan=positive(37 if hk else 57) or positive(37)
                delayed=age<-2 or (phase.startswith("常规") and age>15)
                values[key]=dict(code=key,name=f[1],last=last,prev=ref,quote_at=ts.isoformat(),index=True,
                    trading=phase.startswith("常规"),delayed=delayed,open=positive(5),high=positive(33),low=positive(34),
                    volume=None if hk else positive(36),amount=round(wan*10000,2) if wan else None,
                    flags=(["港股行情可能延迟"] if hk else [])+(["来源时间待核"] if delayed else []))
        except (IndexError,ValueError,OverflowError):
            continue
    return [values[k] for k in allowed if k in values]


def group_quotes(raw, symbols):
    """Isolate a missing or malformed security. Never represent a stale value as current."""
    by_code={}
    for line in raw.splitlines():
        m=re.match(rb'v_((?:sh|sz)[0-9]{6}|bj920[0-9]{3}|hk[0-9]{5})=',line.strip())
        if m:
            key=m[1].decode("ascii")
            if key in symbols:
                by_code.setdefault(key,[]).append(line)
    books,issues=[],{}
    for code in symbols:
        try:
            book=parse_quotes(b"\n".join(by_code.get(code,())),[code])[0]
            if code.startswith("hk") and book["last"]<=0:
                # A new or temporary counter can be listed before its first trade.
                issues[code]="无有效最新价"
            else:
                books.append(book)
        except (ValueError,OverflowError):
            issues[code]="报价缺失或格式异常"
    if not books and "无有效最新价" not in issues.values():
        raise ValueError("未取得有效报价，请检查股票代码或稍后重试")
    return books,issues


def _hk_rank(codes,refresh):
    """One bounded market-ranking page. No background task and no per-issuer fan-out."""
    symbols=tuple(dict.fromkeys(normalize(k) for k in codes))
    if not 1<=len(symbols)<=64 or any(not k.startswith("hk") for k in symbols):
        raise ValueError("港股排序每批最多 64 个港股代码")
    with _rank_lock:
        with _lock:
            cached=_rank_cache.get(symbols)
            if cached and time.monotonic()-cached[0]<(3 if refresh else 90):
                return cached[1]
        raw=fetch("https://qt.gtimg.cn/q="+",".join(symbols),timeout=6)
        books,issues=group_quotes(raw,symbols)
        keep=("code","last","prev","open","high","low","quote_at","volume","volume_unit","amount",
              "turnover","average","ratio","amplitude","pe","pb","pe_static","market_cap","float_cap",
              "shares","float_shares","dividend_yield","high52","low52","ret5","ret10","ret20","ret60","ret180","ytd")
        rows=[{k:b.get(k) for k in keep} for b in books]
        payload=dict(books=rows,issues=issues,received=now().isoformat(timespec="seconds"))
        with _lock:
            if len(_rank_cache)>=64 and symbols not in _rank_cache:
                del _rank_cache[next(iter(_rank_cache))]
            _rank_cache[symbols]=(time.monotonic(),payload)
        return payload


def hk_rank(codes, *, refresh=False, include_pb=False):
    """Only a PB sort requests checked secondary values, at most one lookup per batch."""
    pack=_hk_rank(codes,refresh)
    if not include_pb or all(row.get("pb") for row in pack["books"]):
        return pack
    # Never mutate the shared primary snapshot or hold its lock during the extra call.
    rows=[dict(row) for row in pack["books"]]
    hongkong.valuations(rows,fetch)
    return dict(pack,books=rows)


def snapshot(codes, *, check=False, cached=True, partial=False, indices=False):
    symbols=tuple(dict.fromkeys(normalize(k) for k in codes))
    board=isinstance(indices,tuple) and bool(indices)
    if len(symbols)>64 or not symbols and not board:
        raise ValueError("单次行情请求请按 64 只以内分批")
    key=(symbols,partial,indices)
    with _lock:
        if cached and not check and key in _cached:
            ts,payload=_cached[key]
            if time.monotonic()-ts<2.7:
                return payload
    start=time.monotonic()
    covered=symbols+indices if board else symbols
    mainland=any(not k.startswith("hk") for k in covered)
    hk=any(k.startswith("hk") for k in covered)
    benchmarks=indices if board else (INDICES if mainland or indices=="mixed" else ())+(
        HK_INDICES if hk or indices=="mixed" else ())
    requested=tuple(dict.fromkeys(symbols+benchmarks)) if indices else symbols
    data=fetch("https://qt.gtimg.cn/q="+",".join(requested),compressed=True)
    received=now()
    if board:
        try:
            books,issues=group_quotes(data,symbols) if symbols else ([],{})
        except ValueError:
            books,issues=[],{s:"证券暂缺报价" for s in symbols}
    else:
        books,issues=group_quotes(data,symbols) if partial else (parse_quotes(data,symbols),{})
    hongkong.valuations(books,fetch)
    latency=round((time.monotonic()-start)*1000,1)
    for b in books:
        b.update(quality(b,received))
        if check:
            try:
                b["exchange"]=exchange_book(b["code"])
                b["comparison"]=compare(b,b["exchange"])
            except (OSError,ValueError,KeyError,TypeError,IndexError) as exc:
                b["check_error"]=str(exc)[:100]
    cn=session(received)
    markets={"cn":cn} if mainland else {}
    if hk:
        markets["hk"]=hongkong.session(received)
    status=next((v for v in markets.values() if v.startswith("常规")),
                "休市日" if all(v=="休市日" for v in markets.values()) else "非连续竞价时段")
    payload=dict(books=books,issues=issues,received=received.isoformat(timespec="seconds"),
                 source="qt.gtimg.cn",http_ms=latency,session=status,markets=markets,
                 trading=status.startswith("常规"))
    if indices:
        payload["indices"]=index_quotes(data,received,benchmarks)
        if board and not books and not payload["indices"]:
            raise ValueError("指数行情暂不可用")
    if cached and not check:
        with _lock:
            if len(_cached)>=48:
                del _cached[next(iter(_cached))]
            _cached[key]=(time.monotonic(),payload)
    return payload
def observe(codes,samples=1,interval=5,check=False):
    history={}
    for n in range(samples):
        if n:
            if not session(now()).startswith("常规"):
                break
            time.sleep(max(0,tick+interval-time.monotonic()))
            if not session(now()).startswith("常规"):
                break
        tick=time.monotonic()
        payload=snapshot(codes,check=check and n==0,cached=False)
        for b in payload["books"]:
            last=history.get(b["code"])
            if last and b["quote_at"]<=last:
                b["flags"].append("来源时间未变" if last==b["quote_at"] else "来源时间倒退")
            history[b["code"]]=b["quote_at"]
        yield payload


def format_snapshot(packet):
    lines=[f"{packet['session']}   接收 {packet['received']}   请求耗时 {packet['http_ms']} ms"]
    for b in packet["books"]:
        source=b["quote_at"].replace("T"," ")[:19]
        flag=" · ".join(b["flags"])
        lines.append(f"\n{b['name']} {b['code']}  最新 {b['last']:g}  来源 {source}  {flag}")
        if b.get("depth") is False:
            lines.append("港元 · 公开报价无有效五档")
            continue
        for name,side in (("卖","asks"),("买","bids")):
            order=range(4,-1,-1) if side=="asks" else range(5)
            lines.append("  ".join(f"{name}{j+1} "+(f"{b[side][j][0]:g}×{b[side][j][1]}" if b[side][j] else "—") for j in order))
        if "comparison" in b:
            c=b["comparison"]
            lines.append(f"交易所对照   最新价一致 {c['same_last']}   同价档 {c['matched_prices']}/{c['comparable']}")
        if "check_error" in b:
            lines.append("交易所对照暂不可用")
    lines.append("\n来源 qt.gtimg.cn  沪深北五档数量为页面显示手数，港股仅提供快照  仅作研究")
    return "\n".join(lines)


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("codes",nargs="*",default=SAMPLE)
    ap.add_argument("--check",action="store_true")
    ap.add_argument("--view",action="store_true")
    ap.add_argument("--samples",type=int,default=1,choices=range(1,61),metavar="1..60")
    ap.add_argument("--interval",type=int,default=5,choices=range(3,61),metavar="3..60")
    args=ap.parse_args()
    try:
        for packet in observe(args.codes,args.samples,args.interval,args.check):
            print(format_snapshot(packet) if args.view else json.dumps(packet,ensure_ascii=False,allow_nan=False),flush=True)
    except KeyboardInterrupt:
        pass
    except (ValueError, OSError, LookupError) as e:
        raise SystemExit(f"更新中止，未沿用旧数据。{str(e)[:100]}")
