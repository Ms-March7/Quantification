"""Build small, dated directories. Only maintainers need openpyxl and xlrd.
Run from the project root with python -m tools.refresh_library [--write].
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import io
import json
import re
import time

from research.paths import DATA
from research.quotes import fetch

SH_PAGE = "https://etf.sse.com.cn/fundlist/"
SH = ("https://query.sse.com.cn/sseQuery/commonQuery.do?sqlId=COMMON_JJZWZ_JJLB_L"
      "&isPagination=false&FUND_CODE_ASC=1&type=inParams")
SZ_PAGE = "https://www.szse.cn/market/product/list/etfList/index.html"
SZ = "https://www.szse.cn/api/report/ShowReport?SHOWTYPE=xlsx&CATALOGID=1945&TABKEY=tab1"
META = "https://www.szse.cn/api/report/ShowReport/data?SHOWTYPE=JSON&CATALOGID=1945&TABKEY=tab1"
CSI = "https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/file/autofile/cons/"
CNI = "https://www.cnindex.com.cn/sample-detail/download?indexcode="


def classify(code, name, ref, category="", active=False):
    """Navigation labels, not an exchange taxonomy. Gold miners are stocks."""
    if active or "主动ETF" in name:
        return "主动"
    if category == "F150" or code.startswith("1") and not ref and re.search("快钱|货币|快线", name):
        return "货币"
    if category.startswith("F14") or code in {"159980", "159981", "159985"} or ref in {"AU9999", "SHAU"}:
        return "商品"
    if category.startswith("F12") or code.startswith("1") and "债" in name:
        return "债券"
    if category in {"F113", "F131"} or re.search(
            "恒生|恒指|香港|港股|沪港深|沪深港|中概|中韩|港通|纳指|纳斯|日经|沙特|德国|巴西|亚太|美股|美国|海外|标普(?!红利|A股)", name):
        return "跨境"
    if ref=="中证国新央企股东回报指数" or re.search(
            "红利|股息|低波|质量|现金流|价值|成长|基本面|增强策略|等权|低估|高息|回购|ESG", name):
        return "风格策略"
    # SZ workbooks use a code (sometimes followed by a name), SH uses a
    # descriptive benchmark. Abbreviations such as 深100 and 创100 can differ.
    if ref.partition(" ")[0] in {
            "399001","399005","399006","399007","399012","399019","399102","399106",
            "399293","399303","399330","399673","399750","399850","930903","746059",
            "000300","000905","000852","931643","932000"} or ref in {
            "上证综合指数","上证超级大盘指数","上证科创板综合指数","上证科创板综合价格指数",
            "中证1000指数","中证科创创业50指数",
            "中证A股指数","上证580指数","富时中国A50指数","MSCI中国A50互联互通人民币指数",
            "MSCI中国A股人民币指数","MSCI中国A股国际指数","MSCI中国A股国际通人民币指数"}:
        return "宽基"
    if re.search(r"^(?:上证(?:综指|指数|50|180|380)|沪深300|中证(?:全指ETF|A50|A100|100|200|500|800|1000|2000)|"
                 r"国证(?:2000|1000)|深证(?:成指|综指|100)|创业板(?:指|50|综|200)?(?:增强)?ETF|"
                 r"科创(?:板)?(?:50|100|200|综)|科创创业50|双创50|A(?:50|100|500)|中小100|北证50|自由流通)", name):
        return "宽基"
    return "行业主题"


def funds(sh, sz, date):
    import openpyxl
    dt.date.fromisoformat(date)
    data = {}
    def put(code, name, manager, ref, category="", active=False):
        code, name = str(code).strip(), str(name).strip()
        if code in data or not re.fullmatch("[15][0-9]{5}", code) or not name or name == "-":
            raise ValueError("ETF 代码或名称异常 " + code)
        ref = " ".join((ref or "").split())
        ref = "" if ref == "-" else ref
        kind = classify(code, name, ref, category, active)
        data[code] = (date, code, name, kind, manager.strip(), ref)
    for r in sh:
        if r["CATEGORY"].startswith("F1") and r["LISTING_DATE"] <= date:
            put(r["FUND_CODE"], r["FUND_EXPANSION_ABBR"], r["COMPANY_NAME"], r["INDEX_NAME"],
                r["CATEGORY"], r["ETF_AP_TYPE"] == "1")
    book = openpyxl.load_workbook(io.BytesIO(sz), read_only=True, data_only=True)
    sheet = book.active
    sheet.reset_dimensions()
    rows = sheet.values
    headers = list(next(rows))
    cols = [headers.index(name) for name in ("证券代码", "证券简称", "基金管理人", "拟合指数")]
    for row in rows:
        put(*(row[i] for i in cols))
    book.close()
    if sum(k.startswith("5") for k in data) < 850 or sum(k.startswith("1") for k in data) < 700:
        raise ValueError("沪深 ETF 数量异常，保留此前目录")
    with (DATA/"index-etfs.csv").open(encoding="utf-8-sig") as fp:
        absent = {r["code"] for r in csv.DictReader(fp)} - data.keys()
    if absent:
        raise ValueError("请先复核指数映射 " + str(sorted(absent)))
    return [data[k] for k in sorted(data)]


def members(symbol, provider, content):
    import xlrd
    book = xlrd.open_workbook(file_contents=content)
    sheet = book.sheet_by_index(0)
    head = sheet.row_values(0)
    is_cni = provider == "CNI"
    ci, ni = (1, 2) if is_cni else (4, 5)
    if "代码" not in head[ci] or "日期" not in head[0] or sheet.nrows < 2:
        raise ValueError(symbol + " 样本表头异常")
    rows = {}
    for j in range(1, sheet.nrows):
        row = sheet.row_values(j)
        date = dt.datetime.strptime(str(row[0]).replace("-", ""), "%Y%m%d").date().isoformat()
        code, name = str(row[ci]).strip(), str(row[ni]).strip()
        if not is_cni and str(row[1]).strip() != symbol[2:]:
            raise ValueError(symbol + " 指数代码不一致")
        if not re.fullmatch("(?:[036][0-9]{5}|92[0-9]{4}|(?:900|20[01])[0-9]{3})", code) or not name or code in rows:
            raise ValueError(symbol + " 样本异常 " + code)
        rows[code] = (date, symbol, code, name)
    if len({r[0] for r in rows.values()}) != 1:
        raise ValueError(symbol + " 样本日期不一致")
    return [rows[k] for k in sorted(rows)]


def publish(filename, header, rows):
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(header.split(","))
    writer.writerows(rows)
    p = DATA/filename
    draft = p.with_suffix(".csv.tmp")
    with draft.open("x", encoding="utf-8", newline="") as fp:
        fp.write(out.getvalue())
    draft.replace(p)


def save(library, stocks, products):
    if not stocks or any(r[0] > library[0][0] for r in stocks):
        raise ValueError("成分日期晚于基金目录，请核对来源")
    from tools.refresh_funds import save as save_funds
    save_funds(library, products)
    names, groups = {}, {}
    for date, symbol, code, name in stocks:
        names.setdefault(code, name)
        groups.setdefault(symbol, {"date": date, "codes": []})["codes"].append(code)
    # Store each company name only once, even when it belongs to many indices.
    def pack(obj):
        return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    p = DATA/"index-members.json"
    draft = p.with_suffix(".json.tmp")
    with draft.open("x", encoding="utf-8", newline="") as fp:
        fp.write('{"names":{\n')
        fp.write(",\n".join(pack(k)+":"+pack(names[k]) for k in sorted(names)))
        fp.write('\n},"indices":{\n')
        fp.write(",\n".join(pack(k)+":"+pack(groups[k]) for k in sorted(groups)))
        fp.write("\n}}\n")
    draft.replace(p)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true", help="核对通过后更新目录")
    args = parser.parse_args()
    meta = json.loads(fetch(META, referer=SZ_PAGE, compressed=True))[0]["metadata"]
    sh = json.loads(fetch(SH, referer=SH_PAGE, compressed=True))["result"]
    library = funds(sh, fetch(SZ, referer=SZ_PAGE), meta["subname"])
    if int(meta["recordcount"]) != sum(r[1].startswith("1") for r in library):
        raise ValueError("深市产品数与目录不符")
    from tools.refresh_funds import listing
    products = listing(sh, library)
    targets = set(json.loads((DATA/"index-members.json").read_bytes())["indices"])
    stocks = []
    with (DATA/"indices.csv").open(encoding="utf-8-sig") as fp:
        for row in csv.DictReader(fp):
            symbol, provider = row["symbol"], row["provider"]
            if symbol not in targets:
                continue
            code = symbol[2:]
            url = CNI+code+"&date=" if provider == "CNI" else CSI+code+"cons.xls"
            site = "https://www.cnindex.com.cn/" if provider == "CNI" else "https://www.csindex.com.cn/"
            stocks.extend(members(symbol, provider, fetch(url, referer=site, compressed=True)))
            time.sleep(.4)
    if set(r[1] for r in stocks) != targets:
        raise ValueError("成分覆盖缺失")
    print(library[0][0], "ETF", len(library), "指数", len(targets), "成分记录", len(stocks))
    if args.write:
        save(library, stocks, products)


if __name__ == "__main__":
    main()
