"""Public closing data for the optional two-market cross section. No account or paid feed."""
from __future__ import annotations

import datetime as dt
import gzip
import io
import json
import re
import threading
import time
import urllib.request
from collections import Counter
from urllib.parse import urlencode, urlsplit

from . import cn_directory, financials, hk_directory, hongkong, market, quotes, sina_daily, valuation

ALLOWED = {"datacenter.eastmoney.com", "query.sse.com.cn", "www.szse.cn", "www.hkex.com.hk",
           "q.stock.sohu.com", "finance.baidu.com", "www1.hkexnews.hk", "finance.sina.com.cn"}
MARKETS = {"cn": "全 A", "hk": "全港"}
N_MONTHS = 13
BARS = 620
MAX_WIRE = 4_000_000
MAX_PLAIN = 16_000_000


class DirectOnly(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Feed:
    """One HTTPS destination per request. Never alter proxy settings or retry via a proxy."""
    def __init__(self):
        self.client = urllib.request.build_opener(urllib.request.ProxyHandler({}), DirectOnly)
        self.lock = threading.Lock()
        self.sent = {}
        self.received = Counter()

    def get(self, url, referer=""):
        parts = urlsplit(url)
        if parts.scheme != "https" or parts.netloc not in ALLOWED:
            raise ValueError("全市场数据源未识别")
        headers = {"User-Agent": "Mozilla/5.0", "Accept-Encoding": "gzip"}
        if referer:
            headers["Referer"] = referer
        request = urllib.request.Request(url, headers=headers)
        # Pace independent sites separately, including when two jobs share one Feed.
        with self.lock:
            when = max(self.sent.get(parts.netloc, 0), time.monotonic())
            delay = {"q.stock.sohu.com":.86, "finance.baidu.com":.67,
                     "finance.sina.com.cn":.68, "www1.hkexnews.hk":.85}.get(parts.netloc,.45)
            self.sent[parts.netloc] = when + delay
        time.sleep(max(0, when-time.monotonic()))
        timeout = 32 if parts.path.endswith("/queryCompanyBulletinNew.do") else 12
        with self.client.open(request, timeout=timeout) as resp:
            payload = resp.read(MAX_WIRE+1)
            if len(payload) > MAX_WIRE or resp.geturl() != url:
                raise ValueError("数据源响应过大或发生跳转")
            with self.lock:
                self.received[parts.netloc] += len(payload)
            if resp.headers.get("Content-Encoding") == "gzip" or payload[:2] == b"\x1f\x8b":
                with gzip.GzipFile(fileobj=io.BytesIO(payload)) as stream:
                    payload = stream.read(MAX_PLAIN+1)
        if len(payload) > MAX_PLAIN:
            raise ValueError("解压数据超过限制")
        return payload


def east(feed, table, columns, clause, order="SECUCODE", size=7000):
    """The portal may cap a 7,000-row request at 500. Check all pages and stable counts."""
    expected = None
    rows = []
    for page in range(1, 81):
        options = dict(reportName=table, columns=",".join(columns), filter=clause,
                       sortColumns=order, sortTypes=",".join(["-1"]*len(order.split(","))),
                       pageNumber=page, pageSize=size, source="WEB", client="WEB")
        raw = feed.get(financials.BASE+urlencode(options), "https://emweb.securities.eastmoney.com/")
        doc = json.loads(raw)
        result = doc.get("result") if doc.get("success") is True else None
        if not result or not isinstance(result.get("data"), list) or not result["data"]:
            raise ValueError("未取到完整的财报或估值分页")
        expected = result["count"] if expected is None else expected
        if result["count"] != expected or not 0 < expected <= 40000:
            raise ValueError("分页范围变化，请稍后再试")
        rows.extend(result["data"])
        if len(rows) == expected:
            return rows
        if len(rows) > expected:
            break
    raise ValueError("市场分页数量不符")


def cn_valuation(feed, day):
    cols = ["SECUCODE", "SECURITY_NAME_ABBR", "TRADE_DATE", "BOARD_NAME", "CLOSE_PRICE",
            "TOTAL_MARKET_CAP", "TOTAL_SHARES", "PB_MRQ", "PE_TTM", "PS_TTM", "PCF_OCF_TTM"]
    rows = east(feed, "RPT_VALUEANALYSIS_DET", cols, f"(TRADE_DATE='{day}')")
    found = {}
    for row in rows:
        sid = row.get("SECUCODE", "")
        if not re.fullmatch(r"(?:6[0-9]{5}\.SH|[03][0-9]{5}\.SZ|(?:920|[48]\d\d)\d{3}\.BJ)", sid):
            continue
        if sid[:6] in found or row["TRADE_DATE"][:10] != day:
            raise ValueError("估值截面日期或标识不符")
        found[sid[:6]] = row
    if len(found) < 4500:
        raise ValueError("估值文件尚未收齐，请收盘后稍晚更新")
    return found


def universe(feed, region, through):
    """Keep the whole roster, including suspensions and temporary HK counters."""
    if region == "cn":
        sh = cn_directory.sh_names(feed.get(cn_directory.SSE, "https://www.sse.com.cn/assortment/stock/list/share/"))
        sz = cn_directory.sz_names(feed.get(cn_directory.SZSE))
        close = cn_valuation(feed, through)
        bj = {k: [r["SECURITY_NAME_ABBR"]] for k, r in close.items() if k.startswith("920")}
        if min(len(sh),len(sz)) < 1800 or len(bj) < 200 or len(set(sh | sz | bj) ^ set(close)) > 40:
            raise ValueError("沪深北股票名单与收盘文件未能核对")
        members = {k: [v[0], board, 100, str(close.get(k, {}).get("BOARD_NAME") or "")]
                   for src, board in ((sh,"SH"),(sz,"SZ"),(bj,"BJ")) for k,v in src.items()}
        return dict(date=quotes.now().date().isoformat(), members=members)
    if region != "hk":
        raise ValueError("请选择全 A 或全港")
    listing = hk_directory.parse(feed.get(hk_directory.LIST),units=True)
    gem = set(listing["gem"])
    if len(listing["names"]) < 2000 or not gem:
        raise ValueError("港股名单不完整")
    units = listing["lots"]
    funds = set(listing["funds"])
    if len(units.keys() & listing["names"].keys()) < .8 * len(listing["names"]):
        raise ValueError("港股每手股数核对不足")
    members = {k: [v[0], "GEM" if k in gem else "INV" if k in funds else "HK", units.get(k), ""]
               for k,v in listing["names"].items()}
    return dict(date=listing["date"], members=members)


def through_date(region, timestamp):
    local = timestamp.astimezone(quotes.CN)
    day = local.date()
    hour = (14 if hongkong.half_day(day) else 17) if region == "hk" else 16
    return (day if local.hour >= hour else day-dt.timedelta(days=1)).isoformat()


def cn_bars(feed, code, start, end):
    key = "zs_000300" if code == "hs300" else "cn_"+code
    url = (f"https://q.stock.sohu.com/hisHq?code={key}&start={start.replace('-','')}"
           f"&end={end.replace('-','')}&stat=0&order=A&period=d&rt=json")
    raw = feed.get(url)
    if raw.strip() in (b"[]", b"{}"):
        return []
    bars = market.parse(raw, key)
    if bars[0][0] < start or bars[-1][0] > end:
        raise ValueError("行情超出请求日期")
    return bars


def hsi_chart(feed):
    raw = feed.get("https://finance.sina.com.cn/stock/hkstock/HSI/klc_kl.js")
    return sina_daily.series(raw,"HSI")[-BARS:]


def calendar(feed, region, now):
    end = through_date(region, now)
    start = (dt.date.fromisoformat(end)-dt.timedelta(days=922)).isoformat()
    rows = hsi_chart(feed) if region == "hk" else cn_bars(feed, "hs300", start, end)
    days = {r[0]:round(float(r[2]),2) for r in rows if r[0] <= end and float(r[2])>0}
    if (len(days) < 530 or any(dt.date.fromisoformat(d).weekday() >= 5 for d in days)
            or (dt.date.fromisoformat(end)-dt.date.fromisoformat(max(days))).days > 14):
        raise ValueError("交易日历过短或过期")
    last = {d[:7]: d for d in days}
    return dict(days=days, signals=list(last.values())[-N_MONTHS-1:], through=max(days))


def hk_ratios(feed, code, metric, dates):
    raw = feed.get(valuation.hk_ratio_url(code, metric), "https://gushitong.baidu.com/")
    lookup = valuation.parse_hk_ratio(json.loads(raw), code, metric, dt.date.fromisoformat(dates[-1]))
    return [lookup.get(d) for d in dates]


def get_bars(feed, region, code, cal):
    start, end = min(cal["days"]), cal["through"]
    if region == "cn" and re.fullmatch(r"(?:[036]\d{5}|920\d{3})", code):
        return cn_bars(feed, code, start, end)
    if region == "hk" and re.fullmatch(r"\d{5}", code):
        return sina_daily.history(feed,code,cal)
    raise ValueError("证券代码无效")
