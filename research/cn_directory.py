"""Searchable Shanghai, Shenzhen and Beijing equity names. No searches are sent off the machine."""
from __future__ import annotations

import io
import json
import re
import sqlite3
import zlib
from contextlib import closing
import threading
import time
import unicodedata
import zipfile
from concurrent.futures import ThreadPoolExecutor
from xml.etree import ElementTree as ET

from .quotes import fetch, now

SSE=("https://query.sse.com.cn/sseQuery/commonQuery.do?type=inParams&REG_PROVINCE=&CSRC_CODE=&STOCK_CODE="
     "&pageHelp.cacheSize=1&pageHelp.beginPage=1&sqlId=COMMON_SSE_CP_GPJCTPZ_GPLB_GP_L"
     "&COMPANY_STATUS=2,4,5,7,8&STOCK_TYPE=1,8&isPagination=false&pageHelp.pageSize=10000&pageHelp.pageNo=1")
SZSE="https://www.szse.cn/api/report/ShowReport?SHOWTYPE=xlsx&CATALOGID=1110&TABKEY=tab1"
CNINFO="https://www.cninfo.com.cn/new/data/szse_stock.json"
_lock=threading.Lock()
_cache=None
_expires=0
_alias_lock=threading.Lock()
_aliases={}
_alias_expiry=0


def _words(*fields):
    values=[]
    for x in fields:
        name=unicodedata.normalize("NFKC",str(x or "")).strip()
        if name and name!="-" and name.isprintable() and len(name)<120 and name not in values:
            values.append(name)
    return values


def sh_names(blob):
    entries=json.loads(blob)["result"]
    out={}
    for r in entries:
        code=r["A_STOCK_CODE"]
        names=_words(r.get("SEC_NAME_CN"),r.get("SEC_NAME_FULL"),r.get("COMPANY_ABBR"),r.get("FULL_NAME"))
        if re.fullmatch("6[0-9]{5}",code or "") and names:
            out[code]=names
    return out


def sz_sheet(blob, fields):
    """Read selected columns only, for listings and dated name changes."""
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        file=z.getinfo("xl/worksheets/sheet1.xml")
        if file.file_size>16_000_000:
            raise ValueError("深市名单过大")
        shared=[]
        if "xl/sharedStrings.xml" in z.namelist():
            source=z.getinfo("xl/sharedStrings.xml")
            if source.file_size>3_000_000:
                raise ValueError("深市名称表过大")
            shared=["".join(i.itertext()) for i in ET.fromstring(z.read(source))]
        with z.open(file) as stream:
            columns=None
            for _,row in ET.iterparse(stream):
                if not row.tag.endswith("}row"):
                    continue
                cells={}
                for cell in row:
                    key=cell.get("r","").rstrip("0123456789")
                    if columns and key not in columns:
                        continue
                    value="".join(cell.itertext()).strip()
                    cells[key]=shared[int(value)] if cell.get("t")=="s" else value
                if not columns:
                    header={v:k for k,v in cells.items()}
                    columns=tuple(header[k] for k in fields)
                else:
                    yield tuple(cells.get(k,"") for k in columns)
                row.clear()


def sz_names(blob):
    out={}
    for code,short,full in sz_sheet(blob,("A股代码","A股简称","公司全称")):
        names=_words(short,full)
        if re.fullmatch("[03][0-9]{5}",code) and names:
            out[code]=names
    return out


def cninfo_names(blob):
    out={}
    for r in json.loads(blob)["stockList"]:
        code=r.get("code","")
        words=_words(r.get("zwjc"),r.get("pinyin"))
        if (r.get("category")=="A股" and re.fullmatch("[036][0-9]{5}|920[0-9]{3}",code)
                and words and "退" not in words[0]):
            out[code]=words
    return out


def _beijing():
    # Reuse today's verified close roster when present. No market sync is started by search.
    from . import breadth_store as cache
    try:
        if cache.location("cn").is_file():
            with closing(cache.connect("cn")) as db:
                if (cache.read(db,"status") or {}).get("date")==now().date().isoformat():
                    rows=cache.read(db,"members") or {}
                    stocks={k:[v[0]] for k,v in rows.items() if k.startswith("920") and v[1]=="BJ"}
                    if len(stocks)>=200:
                        return stocks
    except (OSError,sqlite3.Error,ValueError,LookupError,TypeError,zlib.error):
        pass
    names=cninfo_names(fetch(CNINFO,timeout=5,compressed=True))
    return {k:v for k,v in names.items() if k.startswith("920")}


def _download(market):
    try:
        if market=="sh":
            data=sh_names(fetch(SSE,timeout=6,compressed=True,referer="https://www.sse.com.cn/assortment/stock/list/share/"))
        elif market=="bj":
            rows=_beijing()
            return rows if len(rows)>=200 else {}
        elif market=="sz":
            data=sz_names(fetch(SZSE,timeout=6,compressed=True))
        else:
            data=cninfo_names(fetch(CNINFO,timeout=5,compressed=True))
        return data if len(data)>=1500 else {}
    except (OSError,ValueError,LookupError,TypeError,ET.ParseError,zipfile.BadZipFile,RuntimeError,EOFError):
        return {}


def initials():
    """The optional pinyin source has its own timeout, cache and lock."""
    global _aliases,_alias_expiry
    with _alias_lock:
        if time.monotonic()>=_alias_expiry:
            latest=_download("alias")
            _alias_expiry=time.monotonic()+(6*3600 if latest else 180)
            if latest:
                _aliases=latest
        return _aliases


def release():
    global _cache,_expires,_aliases,_alias_expiry
    with _lock:
        _cache=None
        _expires=0
    with _alias_lock:
        _aliases={}
        _alias_expiry=0


def directory():
    global _cache,_expires
    with _lock:
        if time.monotonic()<_expires:
            if _cache:
                return _cache
            raise ValueError("沪深北名称表暂不可用")
        with ThreadPoolExecutor(max_workers=3) as pool:
            sh,sz,bj=pool.map(_download,("sh","sz","bj"))
        stale=[]
        for market,part,prefix in (("沪市",sh,"6"),("深市",sz,("0","3")),("北交所",bj,"920")):
            if part:
                continue
            stale.append(market)
            previous=(_cache or {}).get("names",{})
            part.update({k:v for k,v in previous.items() if k.startswith(prefix)})
            if not part:
                part.update({k:v for k,v in initials().items() if k.startswith(prefix)})
        names=sh|sz|bj
        _expires=time.monotonic()+(180 if stale else 6*3600)
        if not names:
            raise ValueError("沪深北名称表暂不可用")
        _cache=dict(names=names,stale=stale,date=now().date().isoformat())
        return _cache
