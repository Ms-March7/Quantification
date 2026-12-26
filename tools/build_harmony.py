"""Prepare a standalone ArkUI workspace and optionally compile an unsigned HAP in that directory."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import zipfile

from .mobile_assets import BASE, stage


def prepare(pack, out):
    src = BASE / "mobile/harmony"
    out = Path(out).resolve()
    if out == BASE or out.is_relative_to(BASE) or BASE.is_relative_to(out):
        raise ValueError("请在仓库外选择临时工作目录")
    out.mkdir(parents=True,exist_ok=False)
    for f in sorted(src.rglob("*")):
        relative = f.relative_to(src)
        if not f.is_file() or f.is_symlink() or any(k in relative.parts for k in
                    (".hvigor","oh_modules","node_modules",".idea","build","rawfile")):
            continue
        if f.suffix not in (".ets",".ts",".json",".json5",".svg") or f.name=="oh-package-lock.json5":
            continue
        dst=out/relative
        dst.parent.mkdir(exist_ok=True,parents=True)
        shutil.copyfile(f,dst)
    if json.loads((out/"build-profile.json5").read_text("utf-8"))["app"].get("signingConfigs"):
        raise ValueError("请使用不含签名配置的源码模板")
    stage(pack,out/"entry/src/main/resources/rawfile/site")
    return out


def build(root, cli, jdk, mode, cache=None):
    cli = Path(cli).resolve(strict=True)
    jdk = Path(jdk).resolve(strict=True)
    exe = ".exe" if os.name == "nt" else ""
    node = cli/"tool/node"/("node"+exe)
    if not node.exists():
        node = Path(shutil.which("node") or "").resolve(strict=True)
    # Isolate disposable build settings, caches and logs from IDE and user configuration.
    work = cache or root.parent/(root.name+"-cache")
    work.mkdir(parents=True,exist_ok=True)
    env = {k:v for k,v in os.environ.items() if k.upper() in
           {"SYSTEMROOT","WINDIR","COMSPEC","PATH","PATHEXT","OS","NUMBER_OF_PROCESSORS","PROCESSOR_ARCHITECTURE","SYSTEMDRIVE","LANG"}}
    for env_key, path in {"USERPROFILE":"home","HOME":"home","APPDATA":"roaming","LOCALAPPDATA":"local",
                          "TMP":"temp","TEMP":"temp","HVIGOR_USER_HOME":"hvigor"}.items():
        (work/path).mkdir(exist_ok=True)
        env[env_key]=str(work/path)
    env.update(JAVA_HOME=str(jdk),DEVECO_SDK_HOME=str(cli/"sdk"),
               NODE_HOME=str(node.parent),OHPM_HOME=str(cli/"ohpm"))
    env["PATH"]=os.pathsep.join((str(node.parent),str(jdk/"bin"),str(cli/"ohpm/bin"),env.get("PATH","")))
    command=[str(node),str(cli/"hvigor/bin/hvigorw.js"),"--mode","module","-p","product=default",
             "-p","module=entry@default","-p","buildMode="+mode,"assembleHap","--no-daemon"]
    subprocess.run(command,cwd=root,env=env,check=True,timeout=360)
    haps=list((root/"entry/build").rglob("*-unsigned.hap"))
    if len(haps)!=1:
        raise ValueError(f"未找到唯一的未签名 HAP {len(haps)}")
    hap=haps[0]
    with zipfile.ZipFile(hap) as z:
        assert z.testzip() is None and "ets/modules.abc" in z.namelist()
        for name in ("index.html","pack/info.json","mobile/core/market.js","web/app.js"):
            assert "resources/rawfile/site/"+name in z.namelist(),name
        assert not any(n.endswith((".p12",".p7b",".keystore",".jks",".sqlite")) for n in z.namelist())
    print(f"HarmonyOS · unsigned · {hap.stat().st_size/1024**2:.2f} MiB · {hap}")
    return hap


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pack",type=Path)
    parser.add_argument("out",type=Path,help="New workspace outside the source tree")
    parser.add_argument("--cli",type=Path,help="HarmonyOS command-line-tools root")
    parser.add_argument("--jdk",default=os.getenv("JAVA_HOME"))
    parser.add_argument("--mode",default="release",choices=("release","debug"))
    args=parser.parse_args()
    root=prepare(args.pack,args.out)
    if args.cli:
        if not args.jdk:
            parser.error("请提供 --jdk 目录或设置 JAVA_HOME")
        build(root,args.cli,args.jdk,args.mode)
