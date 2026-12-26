"""Optional in-memory verification of the 2026-11-30 snapshot. Requires xlrd."""
from __future__ import annotations

from decimal import Decimal
import hashlib
import urllib.request

from research.themes import INDICES,watchlists

ARCHIVE={
 "000001":("49642bfacf1873d9d3fe4f5b7a3c58f4e4c8c5f76c4280ee1a6a1ba84fdefebf",2239),
 "000016":("890fe68e70f58813cda91b6c7de730ea234170ced5bf837b21eddbe0306cbf28",50),
}
WEIGHT="https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/file/autofile/closeweight/{}closeweight.xls"


def verify(k,raw,rows):
    import xlrd
    expected,n=ARCHIVE[k]
    sheet=xlrd.open_workbook(file_contents=raw).sheet_by_index(0)
    asof={str(d) for d in sheet.col_values(0)[1:]}
    needed={r["asof"].replace("-","") for r in rows}
    if asof!=needed:
        raise ValueError(f"{k} 官方滚动文件日期 {sorted(asof)[:3]} 已变更，保留历史样本")
    if sheet.nrows!=n+1 or set(sheet.col_values(1)[1:])!={k}:
        raise ValueError(f"{k} 文件结构或成分数变化")
    source={str(sheet.cell_value(i,4)):Decimal(str(sheet.cell_value(i,9))) for i in range(1,sheet.nrows)}
    top=sorted(source,key=source.get,reverse=True)[:10]
    if set(top)!={r["code"] for r in rows} or len(rows)!=10:
        raise ValueError("成分不一致")
    high=None
    for r in rows:
        w=source[r["code"]]
        if w!=Decimal(r["weight"]) or (high is not None and w>high):
            raise ValueError("月报权重或排序不一致 "+r["code"])
        high=w
    return n, sum(source[c] for c in top),hashlib.sha256(raw).hexdigest()==expected


def main():
    groups=watchlists()
    for label,key in INDICES.items():
        with urllib.request.urlopen(WEIGHT.format(key),timeout=38) as req:
            raw=req.read(2_000_000)
        n,weight,match=verify(key,raw,groups[label])
        print(f"{label}　{n} 条，前十与月报一致，合计 {weight}%　文件摘要吻合 {match}")


if __name__=="__main__":
    main()
