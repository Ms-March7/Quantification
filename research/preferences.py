"""Desktop watchlist and an optional portable backup of display choices and plans."""
from __future__ import annotations

import datetime as dt
import json
import re

from .paths import LOCAL, PREFERENCES, WATCHLIST, checked_file, ensure_directory
from .rules import FACTORS, MODELS, Settings
from .storage import save_bytes
from .themes import watchlists

LIMIT = 256 * 1024
WATCH_FORMAT = "guanlan.watchlist.1"
FORMAT = "guanlan.preferences.1"
PERIODS = {"line","day","week","month","m1","m5","m15","m30","m60"}
PANES = {"volume","amount","macd","rsi","kdj","cci","obv","dmi","atr","activity","flow",
         "aroon","roc","trix","mfi","cmf","force","emv",
         "connors","mom63","multi","tsi","kst","williams","stochrsi","bias","streak"}


def require(value):
    if not value:
        raise ValueError("设置格式不正确，已保留原有内容")


def validate_codes(codes):
    if not (isinstance(codes,list) and codes and all(isinstance(k,str) and
            re.fullmatch(r"(?:[01356][0-9]{5}|920[0-9]{3}|[0-9]{5})",k) for k in codes)
            and len(set(codes))==len(codes)):
        raise ValueError("自选代码无效或重复，已保留原名单")
    return codes


def validate_folders(folders,codes):
    require(isinstance(folders,list))
    known=set(codes)
    ids,names=set(),set()
    for item in folders:
        require(isinstance(item,dict) and set(item)=={"id","name","codes"})
        key,name,entries=item["id"],item["name"],item["codes"]
        require(isinstance(key,str) and re.fullmatch(r"g[a-z0-9]{1,32}",key) and key not in ids)
        require(isinstance(name,str) and 1<=len(name)<=24 and name.strip()==name
                and name not in ("我的自选","全部自选") and name.casefold() not in names
                and not re.search(r"[\x00-\x1f\x7f]",name))
        require(isinstance(entries,list) and all(isinstance(k,str) and k in known for k in entries)
                and len(set(entries))==len(entries))
        names.add(name.casefold())
        ids.add(key)


def read_watch():
    """A missing list is different from a damaged file. Never silently reset the latter."""
    path=checked_file(WATCHLIST)
    if not path.is_file():
        return {"codes":[],"revision":""}
    with path.open("rb") as f:
        raw=f.read(LIMIT+1)
    try:
        require(len(raw)<=LIMIT)
        obj=json.loads(raw.decode("utf-8-sig"))
        require(isinstance(obj,dict) and {"format","codes"}<=set(obj)<={"format","codes","folders"} and obj["format"]==WATCH_FORMAT)
        codes=validate_codes(obj["codes"])
        folders=obj.get("folders",[])
        validate_folders(folders,codes)
    except (ValueError,TypeError,RecursionError):
        raise ValueError("local/watchlist.json 无法识别，已保留原文件") from None
    stat=path.stat()
    return {"codes":codes,"revision":f"{stat.st_mtime_ns}-{stat.st_size}",**({"folders":folders} if folders else {})}


def save_watch(codes,previous,folders=None):
    validate_codes(codes)
    old=read_watch()
    if folders is None:
        # Older clients can still edit the watchlist. Keep memberships of the surviving codes.
        known=set(codes)
        folders=[dict(g,codes=[k for k in g["codes"] if k in known]) for g in old.get("folders",[])]
    validate_folders(folders,codes)
    if old["codes"]==codes and old.get("folders",[])==folders:
        return old
    if old["revision"]!=previous:
        raise ValueError("其他页面已更新自选，请刷新后重试")
    doc={"format":WATCH_FORMAT,"codes":codes}
    if folders:
        doc["folders"]=folders
    data=(json.dumps(doc,ensure_ascii=False,separators=(",",":"))+"\n").encode()
    if len(data)>LIMIT:
        raise ValueError("自选文件过大，已保留原名单")
    ensure_directory(LOCAL)
    save_bytes(WATCHLIST,data)
    return read_watch()


def validate_chart(scope, chart):
    require(isinstance(chart,dict) and set(chart)-{"logPrice"}=={
        "count","main","style","size","signals","model","lengths","hidden","panels"})
    if "logPrice" in chart:
        require(type(chart["logPrice"]) is bool and
                (scope in ("replay","fund") or scope.split(".")[-1] in ("day","week","month")))
    require(type(chart["count"]) is int and 0<=chart["count"]<=100000)
    require(chart["main"] in ("ma","ema","none","boll","donchian","kama","supertrend","keltner","chandelier","sar","turtle") or
            (scope=="replay" and chart["main"]=="strategy"))
    require(chart["style"] in ("solid","hollow","close") and chart["size"] in ("compact","normal","large"))
    require(type(chart["signals"]) is bool and (chart["model"]=="" or chart["model"] in MODELS))
    lengths = chart["lengths"]
    require(isinstance(lengths,list) and 1<=len(lengths)<=8 and
            all(type(n) is int and 1<=n<=1000 for n in lengths) and lengths==sorted(set(lengths)))
    panes = PANES if scope in ("day","replay") else PANES-{"activity","flow"}
    if scope.split(".")[-1]=="line" or scope.startswith("close-index."):
        panes = {"volume","amount","macd","rsi","obv"}
    if scope.startswith("hk-index."):
        panes -= {"volume","obv","mfi","cmf","force","emv"}
    if scope.startswith("close-index."):
        require(chart["style"]=="close" and chart["main"] in ("ma","ema","boll","none","kama"))
    for items,allowed in ((chart["hidden"],lengths),(chart["panels"],panes)):
        require(isinstance(items,list) and len(items)<=len(allowed)
                and all(type(k) is (int if allowed is lengths else str) and k in allowed for k in items)
                and len(items)==len(set(items)))


GRID_FIELDS={"price","change","move","amount","volume","turnover","ratio","amplitude","pe","pb",
             "market_cap","float_cap","pe_dynamic","pe_static","open","high","low","prev",
             "average","upper","lower","quote_at","shares","float_shares","dividend_yield",
             "ret5","ret10","ret20","ret60","ret180","ytd","high52","low52",
             "outer","inner","order_diff","imbalance","spread"}
CARD_FIELDS=GRID_FIELDS-{"price","move","change","open","high","low","prev","volume","amount","turnover","amplitude","quote_at"}


def validate_grid(grid):
    keys={"mode","custom","metric","order","asc"}
    require(isinstance(grid,dict) and keys<=set(grid)<=keys|{"market","compact","showRange","showSpark","stocks","funds"})
    for name in ("stocks","funds"):
        if name in grid:
            allow=CARD_FIELDS if name=="stocks" else CARD_FIELDS-{"pe","pb","pe_static","pe_dynamic","float_shares","dividend_yield","float_cap"}
            chosen=grid[name]
            require(isinstance(chosen,list) and len(chosen)==4 and
                    all(isinstance(k,str) and k in allow for k in chosen) and len(set(chosen))==4)
    require(all(type(grid[k]) is bool for k in ("compact","showRange","showSpark") if k in grid))
    require(grid.get("market","cn") in ("cn","all","hk"))
    require(grid["mode"] in ("overview","activity","value","custom") and type(grid["asc"]) is bool)
    require(isinstance(grid["order"],str) and grid["order"] in GRID_FIELDS|{"name","code",""})
    require(isinstance(grid["metric"],str) and grid["metric"] in GRID_FIELDS-{"price"})
    cols=grid["custom"]
    require(isinstance(cols,list) and all(isinstance(k,str) and k in GRID_FIELDS-{"price"} for k in cols)
            and len(set(cols))==len(cols))


def validate_sections(rows):
    from .benchmarks import catalog
    builtin = {"my","index","etf","industry","hk","memory","optics","pcb","equipment",
               "compute","foundry","000001","000016"}
    require(isinstance(rows,list))
    ids,names=set(),set()
    visible=False
    for row in rows:
        fields={"id","name","show"}
        require(isinstance(row,dict) and fields<=set(row)<=fields|{"codes"})
        key,name=row["id"],row["name"]
        require(isinstance(key,str) and key not in ids and
                (key in builtin or re.fullmatch(r"u[a-z0-9]{5,32}",key)))
        require(isinstance(name,str) and 1<=len(name)<=20 and name.strip()==name and
                name.lower() not in names and not re.search(r"[\x00-\x1f\x7f]",name))
        require(type(row["show"]) is bool)
        if row["show"] and key not in {"etf","industry","index"}:
            visible=True
        ids.add(key)
        names.add(name.lower())
        if "codes" in row:
            codes=row["codes"]
            require(key not in {"my","etf","industry"} and isinstance(codes,list))
            if key=="index":
                require(all(isinstance(c,str) and c in catalog() for c in codes) and len(codes)==len(set(codes)))
            elif codes:
                validate_codes(codes)
                if key=="hk":
                    require(all(len(k)==5 for k in codes))
    require(visible and builtin<=ids)
    return ids


def validate(values):
    keys={"watch","group","period","theme","price","plans","charts"}
    require(isinstance(values,dict) and keys<=set(values)<=keys|{"grid","indices","stars","poll","folders","layout","sections","blend","breadth","fundMarks"})
    if "fundMarks" in values:
        marks=values["fundMarks"]
        require(isinstance(marks,list))
        seen=set()
        for pair in marks:
            require(isinstance(pair,list) and len(pair)==2)
            key,name=pair
            require(isinstance(key,str) and re.fullmatch(r"(otc|lof)/[0-9]{6}",key) and key not in seen)
            require(isinstance(name,str) and name.strip() and name.isprintable() and len(name)<=120)
            seen.add(key)
    if "breadth" in values:
        from . import breadth
        saved=values["breadth"]
        require(isinstance(saved,dict) and set(saved)<=set(breadth.MARKETS))
        for region,mix in saved.items():
            spec=breadth.info(region)
            fields=set(spec["defaults"]) | {"start","end","latest","full","preferred"}
            optional = {"benchmark"} if region=="cn" else {"timing","lotMode"}
            require(isinstance(mix,dict) and fields-optional<=set(mix)<=fields and mix["pool"]==region
                    and type(mix["latest"]) is bool and type(mix["full"]) is bool
                    and type(mix["preferred"]) is int and 1<=mix["preferred"]<=30)
            require(all(isinstance(mix[k],str) and dt.date.fromisoformat(mix[k]).isoformat()==mix[k]
                        for k in ("start","end")) and mix["start"]<mix["end"])
            breadth.validate_params(mix,spec)
    if "blend" in values:
        from .blend import SCOPE_KEYS, SCOPES, validate_weights
        mix=values["blend"]
        fields={"start","end","slots","capital","commission","minimum","slip"}
        # Older clients also wrote a dormant full=false flag for the fixed sample.
        require(isinstance(mix,dict) and mix.get("full",False) is False
                and set(mix)-{"full"}==fields|{"pool","basis","weights","coverage","latest","preferred"}
                and type(mix["latest"]) is bool and type(mix["preferred"]) is int and 1<=mix["preferred"]<=30
                and mix["pool"] in (*SCOPES,*SCOPE_KEYS.values(),"custom"))
        # Reconstruct the actual stock list from the restored watchlist at run time.
        validate_weights(mix)
        Settings(**{k:mix[k] for k in fields})
    if "layout" in values:
        layout=values["layout"]
        require(isinstance(layout,dict) and set(layout)=={"font","colors","double","resume","left","right"}
                and layout["font"] in ("small","normal","large") and layout["colors"] in ("red","green")
                and layout["double"] in ("reset","expand") and type(layout["resume"]) is bool)
        for side,minimum,maximum in (("left",220,440),("right",210,380)):
            size=layout[side]
            require(type(size) is int and (size==0 or minimum<=size<=maximum))
    if "poll" in values:
        poll=values["poll"]
        require(isinstance(poll,dict) and set(poll)=={"auto","delay"}
                and type(poll["auto"]) is bool and type(poll["delay"]) is int
                and poll["delay"] in (3,5,10,30))

    def check_order(ids, allowed):
        require(isinstance(ids,list) and all(isinstance(k,str) and k in allowed for k in ids)
                and len(ids)==len(set(ids)))

    if "indices" in values or "stars" in values:
        from .benchmarks import catalog
        if "indices" in values:
            check_order(values["indices"], catalog())
        if "stars" in values:
            stars=values["stars"]
            require(isinstance(stars,dict) and set(stars)=={"indices","strategies"})
            check_order(stars["indices"], catalog())
            check_order(stars["strategies"], MODELS | FACTORS)
    if "grid" in values:
        validate_grid(values["grid"])
    validate_codes(values["watch"])
    if "folders" in values:
        validate_folders(values["folders"],values["watch"])
    ids=validate_sections(values["sections"]) if "sections" in values else set()
    require(values["group"] in ("我的自选","港股观察") or values["group"] in watchlists()
            or values["group"] in ids and values["group"].startswith("u"))
    require(values["period"] in PERIODS and values["theme"] in ("light","dark","system"))
    price=values["price"]
    require(isinstance(price,dict) and set(price)=={"basis","marks"}
            and price["basis"] in ("raw","qfq","hfq") and type(price["marks"]) is bool)
    charts=values["charts"]
    extra={"index."+s for s in PERIODS}|{"hk-index."+s for s in ("line","day","week","month")}
    extra.update("close-index."+s for s in ("day","week","month"))
    require(isinstance(charts,dict) and set(charts)<=PERIODS|{"replay","fund"}|extra)
    for scope,chart in charts.items():
        validate_chart(scope,chart)
    plans=values["plans"]
    require(isinstance(plans,list) and len(plans)<=24)
    keys=set(Settings().dump())
    names=set()
    for p in plans:
        require(isinstance(p,dict) and set(p)=={"name","settings"})
        name=p["name"]
        require(isinstance(name,str) and 1<=len(name)<=32 and name==name.strip() and name not in names
                and not re.search(r"[\x00-\x1f\x7f]",name))
        names.add(name)
        require(isinstance(p["settings"],dict) and set(p["settings"])==keys)
        require(Settings.parse(p["settings"]).dump()==p["settings"])
    return values


def revision():
    if not checked_file(PREFERENCES).is_file():
        return ""
    stat=PREFERENCES.stat()
    return f"{stat.st_mtime_ns}-{stat.st_size}"


def read_backup():
    if not revision():
        raise ValueError("还没有设置备份")
    with PREFERENCES.open("rb") as f:
        raw = f.read(LIMIT+1)
    require(len(raw)<=LIMIT)
    data=json.loads(raw.decode("utf-8"))
    require(isinstance(data,dict) and set(data)=={"format","saved","values"} and data["format"]==FORMAT)
    require(isinstance(data["saved"],str) and dt.datetime.fromisoformat(data["saved"]).tzinfo is not None)
    validate(data["values"])
    return data


def save_backup(values, previous):
    validate(values)
    if revision()!=previous:
        raise ValueError("备份已变化，请刷新后重试")
    if previous:
        # Never replace an unrecognised user file, even when its name happens to match.
        try:
            old=read_backup()
        except (ValueError,TypeError,KeyError):
            raise ValueError("已有文件无法识别，请先将 local/settings.json 另存") from None
        if old["values"]==values:
            return {"changed":False,"saved":old["saved"]}
    saved=dt.datetime.now().astimezone().isoformat(timespec="seconds")
    blob=json.dumps({"format":FORMAT,"saved":saved,"values":values},ensure_ascii=False,
                    allow_nan=False,separators=(",",":")).encode("utf-8")
    require(len(blob)<=LIMIT)
    ensure_directory(LOCAL)
    save_bytes(PREFERENCES,blob)
    return {"changed":True,"saved":saved}
