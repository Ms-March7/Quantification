"""Audit both public renders of the SAME historical example. Never save the illustrations."""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
from urllib.request import urlopen
from PIL import Image

from research.market import DATA, connect, get

A = ("https://u.thsi.cn/imgsrc/sns/674232b82d7fb3b03227068204c2707a_744_1121.png",
     "6cdb73fbbd65f19263a8c82f06e9074a795c8464716e4ad359d38f6c7ab1dcd2")
B = ("https://i.thsi.cn/staticS3/mobileweb-upload-static-server.img/appid_2/sunmao/9620357a-faf0-4f48-8ca6-6be57976cc90.jpg",
     "bc016e5b3f8836182ff4be4395bc98667d6acf43b2aead9e6827fcf350476645")
OUTPUT = DATA / "evidence" / "chart.csv"


def download(pair):
    with urlopen(pair[0], timeout=12) as req:
        raw = req.read(2_000_000)
    if hashlib.sha256(raw).hexdigest() != pair[1]:
        raise ValueError("图片已更换，需重新校对坐标。")
    return Image.open(io.BytesIO(raw)).convert("RGB")


def purple(p):
    r,g,b = p
    return r > 140 and b > 152 and g < 90


def readings(img, x, top, bottom, f_top, f_bottom):
    count = sum(purple(img.getpixel((px,y))) for px in range(x-1,x+2) for y in range(top,bottom+1))
    red = green = 0
    for px in range(x-1,x+2):
        for y in range(f_top,f_bottom+1):
            r,g,b = img.getpixel((px,y))
            red += r > 120 and g < 108 and b < 112
            green += g > 122 and r < 110 and b < 110
    return count,red,green


def height(img, x):
    # Ignore the dotted magenta reference line, and require a contiguous bar width.
    for y in range(773,856):
        if y == 825:
            continue
        if sum(purple(img.getpixel((px,y))) for px in range(x-3,x+4)) >= 3:
            return y, round((856-y)*16.07/82,2)
    return None,None


def extract():
    one, two = download(A), download(B)
    db = connect()
    series = [r for r in get(db,"000829") if "2021-06-17"<=r[0]<="2021-09-09"]
    db.close()
    if len(series)!=61 or series[0][4]!=6.87 or series[-1][3]!=27.85:
        raise ValueError("日期锚点校验失败")
    # Estimated centers of the visible G/S icons. No dates are inferred from model outputs.
    events = {round((x-95.6)/9.045): s for x,s in [(141,"G"),(294,"S"),(376,"G")]}
    rows = [["code","date","gs","purple","flow","top_y","height"]]
    for i, bar in enumerate(series):
        x = round(95.6+9.045*i)
        p,r,g = readings(one, x, 773,856,901,954)
        q,s,t = readings(two, round(48+10.015*i), 519,610,658,719)
        color = "1" if min(p,q)>=9 else "0" if max(p,q)<=3 else "?"
        direction = "+" if min(r,s)>=6 and max(g,t)<4 else "-" if min(g,t)>=6 and max(r,s)<4 else "?"
        y,h = height(one, x) if color=="1" else (None,None)
        rows.append(["000829",bar[0],events.get(i,""),color,direction,y,h])
    buf = io.StringIO()
    csv.writer(buf,lineterminator="\n").writerows(rows)
    return buf.getvalue().encode("utf-8-sig")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--write",action="store_true",help="Write once after verifying image hashes")
    args = parser.parse_args()
    result = extract()
    if args.write and not OUTPUT.exists():
        OUTPUT.write_bytes(result)
    if result != OUTPUT.read_bytes():
        raise SystemExit("图例读数有变化")
    print("图例两版哈希、时间轴与 61 根读数一致。")
