"""On-demand HKD stock names from HKEX. No per-search transmission, no disk cache."""
from __future__ import annotations

import datetime as dt
import io
import os
import re
import threading
import time
import unicodedata
import zipfile
from xml.etree import ElementTree as ET

from .quotes import fetch

LIST="https://www.hkex.com.hk/chi/services/trading/securities/securitieslists/ListOfSecurities_c.xlsx"
_cache=None
_expires=0
_lock=threading.Lock()


def simplified(s):
    # Use the OS conversion table where available. Keep exchange spelling as a search alias.
    if os.name=="nt":
        import ctypes
        dest=ctypes.create_unicode_buffer(len(s)*2+1)
        if ctypes.windll.kernel32.LCMapStringEx("zh-CN",0x02000000,s,-1,dest,len(dest),None,None,0):
            return dest.value
    return s


def parse(raw, *, units=False):
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        shared=z.getinfo("xl/sharedStrings.xml")
        sheet=z.getinfo("xl/worksheets/sheet1.xml")
        if shared.file_size>3_000_000 or sheet.file_size>32_000_000:
            raise ValueError("证券名单超出读取范围")
        words=["".join(x.itertext()) for x in ET.fromstring(z.read(shared))]

        def value(cell):
            s=cell.findtext("{*}v") or ""
            return words[int(s)] if cell.get("t")=="s" else s

        names={}
        gem=[]
        lots={}
        funds=[]
        day=None
        columns={}
        with z.open(sheet) as stream:
            for _,row in ET.iterparse(stream):
                if not row.tag.endswith("}row"):
                    continue
                if row.get("r")=="2":
                    date=re.search(r"\d{2}/\d{2}/\d{4}",value(row[0]))
                    if date:
                        day=dt.datetime.strptime(date[0],"%d/%m/%Y").date().isoformat()
                elif row.get("r")=="3":
                    columns={value(c):i for i,c in enumerate(row)}
                    code,name,group,board,currency=(columns[k] for k in
                        ("股份代號","股份名稱","分類","次分類","交易貨幣"))
                elif columns and len(row)>max(code,name,group,board,currency) and value(row[group])=="股本":
                    if value(row[currency])=="HKD" and value(row[board]) in ("股本證券(主板)","股本證券(創業板)","投資公司"):
                        k=value(row[code])
                        n=unicodedata.normalize("NFKC",value(row[name])).strip()
                        if re.fullmatch("[0-9]{5}",k) and n and len(n)<=48 and n.isprintable():
                            names[k]=n
                            if value(row[board])=="投資公司":
                                funds.append(k)
                            if units and "買賣單位" in columns and columns["買賣單位"]<len(row):
                                qty=value(row[columns["買賣單位"]]).replace(",","").strip()
                                if re.fullmatch("[0-9]{1,7}",qty) and 0<int(qty)<=1_000_000:
                                    lots[k]=int(qty)
                            if value(row[board])=="股本證券(創業板)":
                                gem.append(k)
                row.clear()
    if not day or not names:
        raise ValueError("无法识别港交所证券名单")
    converted=simplified("\n".join(names.values())).split("\n")
    items={k:[new,old] if new!=old else [old] for (k,old),new in zip(names.items(),converted)}
    result=dict(date=day,names=items,gem=gem)
    if units:
        result.update(lots=lots,funds=funds)
    return result


def release():
    global _cache,_expires
    with _lock:
        _cache=None
        _expires=0


def directory():
    global _cache,_expires
    with _lock:
        if time.monotonic()<_expires:
            if _cache:
                return _cache
            raise ValueError("名称表暂不可用")
        try:
            result=parse(fetch(LIST,timeout=9))
        except (OSError,ValueError,LookupError,TypeError,ET.ParseError,zipfile.BadZipFile,RuntimeError,EOFError):
            _expires=time.monotonic()+60
            if _cache:
                # Keep the last successful directory in this process only. Quotes have their own dates.
                _cache=dict(_cache,stale=True)
                return _cache
            raise ValueError("名称表暂不可用") from None
        _cache=result
        _expires=time.monotonic()+6*3600
        return result
