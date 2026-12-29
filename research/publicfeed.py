"""Small, direct, bounded HTTPS reads for the desktop's public market panels."""
from __future__ import annotations

import datetime as dt
import gzip
import http.client
import io
import math
import zlib
from collections import OrderedDict
from threading import Lock
from time import monotonic
from urllib.parse import urlsplit
from urllib.request import build_opener, ProxyHandler, HTTPRedirectHandler, Request

CN = dt.timezone(dt.timedelta(hours=8))
HOSTS = {"fund.eastmoney.com", "fundf10.eastmoney.com", "api.fund.eastmoney.com", "push2his.eastmoney.com",
         "stock.quote.stockstar.com", "web.ifzq.gtimg.cn", "vip.stock.finance.sina.com.cn"}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def read(url, referer, *, limit=2_000_000, timeout=9):
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.netloc not in HOSTS:
        raise ValueError("数据地址无效")
    headers = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                              "(KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36",
               "Accept-Encoding": "gzip", "Referer": referer}
    try:
        opener = build_opener(ProxyHandler({}), NoRedirect())
        with opener.open(Request(url, headers=headers), timeout=timeout) as resp:
            body = resp.read(limit + 1)
            if len(body) <= limit and resp.headers.get("Content-Encoding", "").lower() == "gzip":
                with gzip.GzipFile(fileobj=io.BytesIO(body)) as stream:
                    body = stream.read(limit + 1)
        if not body or len(body) > limit:
            raise LookupError("数据长度异常")
        return body.decode("utf-8-sig")
    except (http.client.HTTPException, EOFError, UnicodeError, OSError, zlib.error) as exc:
        raise LookupError("数据源暂不可用") from exc


def number(value):
    if isinstance(value, bool):
        return None
    try:
        n = float(value)
        if math.isfinite(n):
            return n
    except (TypeError, ValueError, OverflowError):
        pass
    return None


def day(value):
    if isinstance(value, str) and len(value) == 10:
        try:
            if dt.date.fromisoformat(value).isoformat() == value:
                return value
        except ValueError:
            pass
    return None


class Snapshots:
    """Coalesce concurrent reads and mark stale fallbacks. No disk writes."""

    def __init__(self, capacity, ttl, max_age):
        self.ttl = ttl
        self.capacity = capacity
        self.max_age = max_age
        self.cache = OrderedDict()
        self.lock = Lock()
        self.workers = [Lock() for _ in range(min(6, capacity))]

    def clear(self):
        with self.lock:
            self.cache.clear()

    def get(self, key, load, *, refresh=False):
        with self.workers[hash(key) % len(self.workers)]:
            with self.lock:
                saved = self.cache.get(key)
                # Coalesce rapid manual refreshes as well as ordinary requests.
                if saved and monotonic() - saved[0] < (min(self.ttl, 8) if refresh else self.ttl):
                    self.cache.move_to_end(key)
                    return saved[1]
            try:
                doc = load()
            except (ValueError, LookupError, TypeError, OSError, OverflowError) as exc:
                if saved and monotonic() - saved[0] <= self.max_age:
                    return dict(saved[1], stale=True)
                raise LookupError("公开数据暂不可用") from exc
            stamp = dt.datetime.now(CN).strftime("%Y-%m-%d %H:%M:%S")
            result = dict(doc, fetched=stamp, stale=False)
            with self.lock:
                self.cache[key] = (monotonic(), result)
                self.cache.move_to_end(key)
                while len(self.cache) > self.capacity:
                    self.cache.popitem(last=False)
            return result
