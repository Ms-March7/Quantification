"""Stage the two handset builds using only fixed local application assets and a GL1+GS4 pack."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
from shutil import copyfile

from app import ASSETS

BASE = Path(__file__).resolve().parents[1]
CORE = BASE / "mobile" / "core"
POLICY = (
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; "
    "base-uri 'none'; form-action 'none'; frame-src 'none'"
)


def stage(pack, out):
    pack, out = Path(pack).resolve(strict=True), Path(out).resolve()
    if out == BASE or BASE.is_relative_to(out) or out == pack or pack.is_relative_to(out):
        raise ValueError("请指定独立输出目录")
    if out.exists() and any(out.iterdir()):
        raise ValueError("仅写入空的构建目录")
    info = json.loads((pack/"info.json").read_text(encoding="utf-8"))
    if not info.get("mobile") or info.get("format") != "GL1+GS4" or info.get("version") != 1:
        raise ValueError("请先运行 python -B -m tools.handset")
    required = {v[0] for v in info["files"].values()}
    if not required or any(not re.fullmatch(r"bars[0-9]{2,4}\.dat", name) for name in required):
        raise ValueError("历史包清单无效")
    required.update(["info.json","events.json","pool.json","evidence.json","high52.json",
                     "momentum.json","lowvol.json"])
    for folder in ("web", "pack", "mobile/core"):
        (out/folder).mkdir(parents=True, exist_ok=True)
    for name in sorted(required):
        src = pack/name
        if src.is_symlink() or not src.is_file() or src.stat().st_size > 6*1024*1024:
            raise ValueError("缺失或过大的数据文件 " + name)
        copyfile(src,out/"pack"/name)
    for name, _ in ASSETS.values():
        if name.endswith(".js"):
            copyfile(BASE/"web"/name,out/"web"/name)
        elif name.endswith((".css",".svg")):
            copyfile(BASE/"web"/name,out/name)
    for src in CORE.iterdir():
        if src.suffix in (".css",".js"):
            copyfile(src,out/"mobile"/"core"/src.name)
    html = (BASE/"web/index.html").read_text(encoding="utf-8")
    html = html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n'
                        f'<meta http-equiv="Content-Security-Policy" content="{POLICY}">')
    html = html.replace('<script type="module" src="/app.js"></script>',
                        '<link rel="stylesheet" href="/mobile/core/mobile.css">\n'
                        '<script type="module" src="/mobile/core/boot.js"></script>')
    if "/mobile/core/boot.js" not in html:
        raise ValueError("入口文件不匹配")
    (out/"index.html").write_text(html,encoding="utf-8",newline="\n")
    files=[p for p in out.rglob("*") if p.is_file()]
    size=sum(p.stat().st_size for p in files)
    if size>24*1024**2:
        raise ValueError("安装资产超过 24 MiB，请检查历史范围")
    print(f"{len(files)} assets, {size/1024**2:.2f} MiB before packaging · {info['end']}")
    return out


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pack",type=Path)
    parser.add_argument("out",type=Path)
    args=parser.parse_args()
    stage(args.pack,args.out)
