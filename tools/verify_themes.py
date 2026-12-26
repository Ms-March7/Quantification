"""Verify sector leads against public issuer filings. Store citations only, no PDF cache."""
import csv
from functools import lru_cache
import json
import re
import time
import urllib.request
import urllib.parse
import subprocess
from research.market import DATA
OUT=DATA/"evidence"/"issuers.csv"
TERMS={
  "300223": "存储芯片主要面向汽车|汽车存储|车载存储",
  "300308": "光模块",
  "300394": "光器件|光学元件",
  "300476": "HDI",
  "300502": "光模块",
  "300570": "光连接器|光纤连接器",
  "300604": "测试机|分选机",
  "301205": "光模块",
  "301308": "存储模组|嵌入式存储",
  "600183": "覆铜板",
  "600584": "封装测试|封测",
  "601138": "云计算|服务器",
  "603005": "晶圆级",
  "603019": "高性能计算|高端计算",
  "603083": "光模块",
  "603228": "柔性电路板|柔性线路板|FPC",
  "603986": "NORFlash|DRAM|NOR型",
  "688008": "内存接口",
  "688012": "刻蚀",
  "688037": "涂胶显影",
  "688041": "CPU|加速器",
  "688072": "薄膜沉积",
  "688082": "清洗设备|电镀设备",
  "688110": "中小容量|利基型|SLCNAND",
  "688120": "化学机械抛光|CMP",
  "688183": "多层|印制电路板",
  "688256": "智能芯片|智能处理器",
  "688347": "晶圆代工|特色工艺",
  "688361": "量测设备|检测设备",
  "688362": "封装测试|封测",
  "688525": "存储模组|存储封测|存储器封装|存储解决方案|存储器研发|存储产品|半导体存储",
  "688766": "EEPROM",
  "688795": "GPU",
  "688802": "GPU",
  "688825": "DRAM",
  "688981": "晶圆代工|晶圆制造",
  "001309": "主控芯片|存储模组",
  "002281": "光模块|光器件",
  "000988": "光模块",
  "002463": "数据通讯|通讯市场板|企业通讯|高速运算|通信设备",
  "002916": "封装基板",
  "002384": "柔性|FPC",
  "002938": "HDI",
  "002371": "刻蚀|薄膜沉积",
  "000977": "服务器",
  "002156": "封装测试|封测",
  "002185": "封装测试|封测"
}
@lru_cache(maxsize=1)
def issuer_ids():
    url="https://www.cninfo.com.cn/new/data/szse_stock.json"
    with urllib.request.urlopen(url,timeout=20) as res:
        return {r["code"]:r["orgId"] for r in json.load(res)["stockList"] if r["category"]=="A股"}


def lookup(code):
 url="https://www.cninfo.com.cn/new/hisAnnouncement/query"
 params=dict(pageNum=1,pageSize=30,column='szse',tabName='fulltext',plate='',stock=code+','+issuer_ids()[code],searchkey='',secid='',category="category_bndbg_szsh",trade='',seDate='2026-07-01~2026-09-30',sortName='',sortType='',isHLtitle='true')
 b=urllib.request.urlopen(urllib.request.Request(url,data=urllib.parse.urlencode(params).encode()),timeout=12).read(1000000)
 x=json.loads(b)
 entries=x.get('announcements') or []
 return [(r['secCode'],r['secName'],re.sub(r'<[^>]*>','',r['announcementTitle']),r['adjunctUrl']) for r in entries if code==r['secCode']]


def check(code):
    items=lookup(code)
    choices=[r for r in items if re.search("2026年半年度报告(摘要)?$",r[2])]
    choices=[r for r in choices if not r[2].endswith("摘要")]
    if not choices:
        print(code,"No report",[(r[2],r[3]) for r in items][:3],flush=True)
        return
    _,_,tag,source=choices[0]
    if not re.fullmatch(r"finalpage/2026-\d\d-\d\d/\d+\.[pP][dD][fF]",source):
        raise ValueError(source)
    url="https://static.cninfo.com.cn/"+source
    with urllib.request.urlopen(url,timeout=12) as res:
        b=res.read(16_000_000)
    if not b.startswith(b"%PDF"):
        raise ValueError("Not a PDF")
    doc=subprocess.run(["pdftotext","-f","1","-l","50","-layout","-enc","UTF-8","-","-"],
        input=b,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=30,check=True).stdout.decode()
    if not ("2026" in doc[:800] and ("半年度" in doc[:900] or "中期" in doc[:900])):
        raise ValueError("Wrong report period")
    found=[]
    for p,page in enumerate(doc.split("\f"),1):
        compact=re.sub(r"\s+","",page)
        for m in re.finditer(TERMS[code],compact,re.I):
            snippet=compact[max(m.start()-18,0):m.end()+22]
            # Prefer business descriptions over the glossary.
            score=(9<=p<=30)+2*any(k in snippet for k in ("公司","主营","产品","研发","业务"))
            found.append((score,p,snippet,m[0]))
    if not found:
        print(code,"Missing term",url,flush=True)
        return
    _,p,s,word=max(found,key=lambda x:x[0])
    print(code,p,s,flush=True)
    return [code,tag,source.split("/")[1],p,word,url]


if __name__=="__main__":
    old=set()
    if OUT.exists():
        with OUT.open(encoding="utf-8-sig") as f:
            old={r["code"] for r in csv.DictReader(f)}
    with OUT.open("a",encoding="utf-8-sig",newline="") as target:
        w=csv.writer(target)
        if not target.tell():
            w.writerow(("code","filing","published","page","term","source"))
        for k in TERMS:
            if k in old:
                continue
            try:
                item=check(k)
                if item:
                    w.writerow(item)
                    target.flush()
            except (OSError,ValueError,subprocess.SubprocessError) as e:
                print(k,str(e)[:80],flush=True)
                if getattr(e,"code",None) in (401,403,429):
                    break
            time.sleep(1.35)
