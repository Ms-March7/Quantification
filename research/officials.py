"""A small read-only index of recent official headlines, separate from verified facts."""
from __future__ import annotations

import datetime as dt
import re
from concurrent.futures import ThreadPoolExecutor
from html import unescape

from . import etf_monitor, quotes

SOURCES = {
    "证监会": "https://www.csrc.gov.cn/csrc/index.shtml",
    "中国国新": "https://www.crhc.cn/rmzx/tzggs/A005002005index_1.htm",
    "中国诚通": "https://www.cctgroup.com.cn/",
}
SUBJECT = re.compile("增持|稳市|稳定资本市场|资本市场.{0,12}稳定|平准基金|中央汇金|互换便利|国家队|再贷款")
CSRC = re.compile(r'<a\s+href="(/csrc/c100028/c[0-9]+/content\.shtml)"[^>]*>([^<]+)</a>')
GUOXIN = re.compile(
    r'<a href="//www\.crhc\.cn(/rmzx/tzggs/(\d{4})/(\d{1,2})/[a-f0-9]+\.htm)">\s*'
    r'<div class="time">\s*<em>(\d{1,2})</em>\s*<div>\d{4}-\d{2}</div>\s*</div>\s*'
    r'<div class="bd">\s*<div class="name">([^<]+)</div>')
CHENGTONG = re.compile(
    r'<a\s+[^>]*?href="(/(?:cctgroup|zgjkyljtyxgs)/(\d{4})-(\d{2})/(\d{2})/article_\d+\.html)"'
    r'[^>]*>([^<]{2,300})</a>')


def read_text(url):
    return quotes.fetch(url, compressed=True, timeout=4).decode("utf-8")


def publication(url):
    doc = read_text(url)
    found = re.search(r'<meta name="PubDate" content="(\d{4}-\d{2}-\d{2})', doc)
    if not found:
        raise ValueError("新闻缺少发布日期")
    return dt.date.fromisoformat(found[1])


def parse(source, html, today):
    """Only fixed official path patterns may become links. Titles are plain text."""
    items = []
    domain = SOURCES[source].split("/")[2]
    pattern = {"证监会": CSRC, "中国国新": GUOXIN, "中国诚通": CHENGTONG}[source]
    seen = set()
    for path, *values in pattern.findall(html):
        title = " ".join(unescape(values[-1]).split())
        if not title or len(title) > 180 or title in seen:
            continue
        seen.add(title)
        if not SUBJECT.search(title):
            continue
        url = "https://" + domain + path
        if source == "证监会":
            # The homepage only shows MM-DD. Check the article, including the year.
            day = publication(url)
        else:
            day = dt.date(*(int(v) for v in values[:-1]))
        if day <= today:
            items.append(dict(date=day.isoformat(), source=source, title=title, url=url))
        if len(items) >= 4:
            break
    if not seen:
        raise ValueError("来源栏目格式已变化")
    return items


def headlines():
    def fetch(source):
        def read():
            at = quotes.now()
            rows = parse(source, read_text(SOURCES[source]), at.date())
            return dict(checked=at.isoformat(timespec="seconds"), rows=rows)
        return etf_monitor.cached(("notice", source), 1800, read)
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = dict(zip(SOURCES, pool.map(fetch, SOURCES)))
    return dict(sources=results)
