"""Refresh ETF listings, reviewed intraday permissions and listed LOFs.

python -m tools.refresh_funds [--write]   (requires openpyxl for SZSE sheets)
Do not derive permissions from a name, a trading prefix or the UI category.
"""
import argparse
import io
import json
import re

from research.paths import DATA
from research.quotes import fetch
from tools import refresh_library as et

# SSE category codes. F113 mainland/HK equity baskets are not F131.
SH_DAY = {"F121", "F122", "F123", "F131", "F141", "F150"}
SH_NEXT = {"F111", "F112", "F113", "F114", "F115"}
# SZSE's public ETF spreadsheet has no day-trading column. Review new
# overseas mandates against the underlying market before adding a code.
SZ_DAY = set("""
159110 159111 159112 159113 159115 159116 159200 159395 159396 159397 159398 159400 159600
159649 159650 159651 159700 159816 159972

159001 159003 159005

159812 159830 159831 159834 159934 159937 159980 159981 159985

158000 158003 158039 158042 158077 159010 159015 159028 159040 159047 159089 159091 159100
159101 159102 159105 159109 159117 159118 159120 159121 159125 159126 159127 159128 159130
159131 159132 159135 159137 159143 159152 159167 159169 159170 159179 159185 159186 159191
159196 159198 159202 159210 159217 159220 159237 159239 159245 159251 159262 159265 159266
159268 159269 159271 159277 159280 159281 159285 159286 159297 159302 159303 159312 159316
159318 159323 159329 159331 159333 159365 159366 159501 159502 159506 159509 159513 159518
159519 159529 159545 159557 159561 159567 159568 159569 159570 159577 159605 159607 159612
159615 159632 159636 159655 159659 159660 159687 159688 159691 159696 159699 159711 159712
159718 159726 159735 159740 159741 159742 159747 159750 159751 159776 159788 159792 159850
159866 159892 159920 159941 159954 159960
""".strip().split())
LOF = et.SZ.replace("1945&", "1945_LOF&")
LOF_META = et.META.replace("1945&", "1945_LOF&")


def products(sh, library, sheet, meta):
    import openpyxl
    date = library[0][0]
    if meta["subname"] != date:
        raise ValueError("ETF 和 LOF 目录日期不一致")
    categories = {r["FUND_CODE"]: r["CATEGORY"] for r in sh if r["LISTING_DATE"] <= date}
    same_day = []
    for _, code, name, kind, *_ in library:
        if code.startswith("5"):
            group = categories[code]
            if group not in SH_DAY | SH_NEXT:
                raise ValueError(f"需核对沪市基金类别 {group} {code}")
            today = group in SH_DAY
        else:
            today = code in SZ_DAY
            if today != (kind in {"跨境", "货币", "债券", "商品"}):
                raise ValueError(f"需人工核对深市 ETF 交易机制 {code} {name}")
        if today:
            same_day.append(code)
    lof = {}

    def add(code, name, manager):
        code = str(code).strip()
        if not re.fullmatch(r"[15][0-9]{5}", code) or code in lof or not name or name == "-":
            raise ValueError("LOF 代码或名称异常 " + code)
        lof[code] = [name.strip(), manager.strip()]

    for row in sh:
        if row["CATEGORY"].startswith("F2") and row["LISTING_DATE"] <= date:
            add(row["FUND_CODE"], row["FUND_EXPANSION_ABBR"], row["COMPANY_NAME"])
    size = len(lof)
    book = openpyxl.load_workbook(io.BytesIO(sheet), data_only=True, read_only=True)
    try:
        book.active.reset_dimensions()
        rows = book.active.values
        keys = list(next(rows))
        fields = [keys.index(s) for s in ("证券代码", "证券简称", "基金管理人")]
        for row in rows:
            add(*(row[i] for i in fields))
    finally:
        book.close()
    codes = {item[1] for item in library}
    if size < 70 or len(lof) - size != int(meta["recordcount"]) or len(lof) < 300 or codes & lof.keys():
        raise ValueError("上市 LOF 目录不完整或与 ETF 重复")
    return dict(date=date, day=sorted(same_day), lof=dict(sorted(lof.items())))


def listing(sh, library):
    meta = json.loads(fetch(LOF_META, referer=et.SZ_PAGE, compressed=True))[0]["metadata"]
    return products(sh, library, fetch(LOF, referer=et.SZ_PAGE), meta)


def save(library, doc):
    dest = DATA / "fund-products.json"
    draft = dest.with_suffix(".json.tmp")
    with draft.open("x", encoding="utf8", newline="") as out:
        json.dump(doc, out, ensure_ascii=False, separators=(",", ":"))
        out.write("\n")
    et.publish("etf-library.csv", "date,code,name,kind,manager,reference", library)
    draft.replace(dest)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    meta = json.loads(fetch(et.META, referer=et.SZ_PAGE, compressed=True))[0]["metadata"]
    sh = json.loads(fetch(et.SH, referer=et.SH_PAGE, compressed=True))["result"]
    library = et.funds(sh, fetch(et.SZ, referer=et.SZ_PAGE), meta["subname"])
    if int(meta["recordcount"]) != sum(row[1].startswith("1") for row in library):
        raise ValueError("深市 ETF 数量与目录不符")
    doc = listing(sh, library)
    print(doc["date"], "ETF", len(library), "T+0", len(doc["day"]), "LOF", len(doc["lof"]))
    if args.write:
        save(library, doc)


if __name__ == "__main__":
    main()
