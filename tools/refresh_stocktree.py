"""Refresh the small public A-share browser snapshot, never the user's saved lists.

Input files are exchange lists saved locally from research.cn_directory.SSE
(JSON) and research.cn_directory.SZSE (XLSX). Supply their retrieval date.
Industry labels come from BOARD_NAME in research.breadth_source.cn_valuation.
"""
from __future__ import annotations

import argparse
from datetime import date
import json
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from research import cn_directory, stocktree


def regions(sh, sz):
    values = {}
    for row in json.loads(sh)["result"]:
        code = row["A_STOCK_CODE"]
        if re.fullmatch(r"6\d{5}", code or ""):
            area = row.get("AREA_NAME_DESC") or ""
            values[code] = re.sub(r"(?:省|市|(?:维吾尔|壮族|回族)?自治区)$", "", area)
    for code, area in cn_directory.sz_sheet(sz, ("A股代码", "省    份")):
        if re.fullmatch(r"[03]\d{5}", code):
            values[code] = area
    return values


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sh", type=Path, required=True)
    parser.add_argument("--sz", type=Path, required=True)
    parser.add_argument("--date", type=date.fromisoformat, required=True)
    args = parser.parse_args()
    roster = stocktree.local_roster()
    if not roster:
        parser.error("请先完成本地全 A 数据更新")
    through, stocks = roster
    areas = regions(args.sh.read_bytes(), args.sz.read_bytes())
    rows = [r + [areas.get(r[0], "")] for r in stocks]
    if sum(not region and not code.startswith("920") for code, _, _, region in rows) > 40:
        parser.error("交易所地区库与本地全 A 快照不符")
    envelope = dict(date=through, regionDate=args.date.isoformat())
    body = ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in rows)
    contents = json.dumps(envelope)[:-1] + ', "stocks":[\n' + body + "\n]}\n"
    target = stocktree.SNAPSHOT
    tmp = target.with_suffix(".tmp")
    tmp.write_text(contents, encoding="utf-8", newline="\n")
    tmp.replace(target)
    print(through, len(stocks), "stocks", target.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
