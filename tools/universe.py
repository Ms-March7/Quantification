"""Recreate the pre-specified security universe from issuer reports. Needs pdftotext."""
import csv
import hashlib
import re
import urllib.request
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
URLS = {
    "510100": "https://www.sse.com.cn/disclosure/fund/announcement/c/new/2022-08-30/510100_20220830_1_t5DxUU91.pdf",
    "159915": "https://notice.10jqka.com.cn/api/pdf/355816ca5a4fad3e.pdf",
}
REPORTS = (
    ("510100", 44, 45, 50, "762f8b8c3dce97be37f4be48b25c412515ba306b979b3d2bf39d10147ce25156"),
    ("159915", 75, 77, 100, "9e7cf66bebd9cf6220b15d93f1c9ca9ffbf159e739c4050a80c009d5017fe50a"),
)


def extract():
    records = []
    for fund, start, end, count, expected in REPORTS:
        with urllib.request.urlopen(URLS[fund],timeout=20) as response:
            document = response.read(8_000_000)
        if hashlib.sha256(document).hexdigest() != expected:
            raise ValueError(f"报告变更，请复核版式 {fund}")
        raw = subprocess.check_output(
            ["pdftotext", "-f", str(start), "-l", str(end), "-layout", "-enc", "UTF-8", "-", "-"],
            input=document,stderr=subprocess.DEVNULL,
        ).decode()
        rows = []
        for p, page in enumerate(raw.split("\f"), start):
            for line in page.splitlines():
                m = re.match(r"^\s*(\d{1,3})\s+(\d{6})\s+(.+?)\s+[\d,]+\s+[\d,.]+\s+([\d.]+)\s*$", line)
                if not m or int(m[1]) > count:
                    continue
                if int(m[1]) != len(rows)+1:
                    raise ValueError(f"序号异常 {fund} {line}")
                rows.append([m[2], re.sub(r"\s", "", m[3]), fund, int(m[1]), m[4], p])
        if len(rows) != count:
            raise ValueError(f"{fund} 读取 {len(rows)} 条")
        records.extend(rows)
    if len({r[0] for r in records}) != 150:
        raise ValueError("股票代码重复")
    return records


if __name__ == "__main__":
    rows = extract()
    with (ROOT / "data" / "universe.csv").open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["code", "name", "fund", "rank", "weight_pct", "page"])
        w.writerows(rows)
    print(f"已提取 {len(rows)} 只，按 2022 中报持仓排序。")
