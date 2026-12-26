"""Build a standalone personal Android app. No Gradle, user keystore, signing profile or remote build."""
from __future__ import annotations

import argparse
from pathlib import Path
import os
import shutil
import subprocess
import tempfile
import zipfile

from .mobile_assets import BASE, stage


def run(*command):
    subprocess.run(list(map(str,command)), check=True)


def build(pack, dest, sdk, jdk, sign):
    if not sdk or not jdk:
        raise ValueError("请设置 ANDROID_HOME 与 JAVA_HOME")
    sdk, jdk = Path(sdk).resolve(strict=True), Path(jdk).resolve(strict=True)
    dest = dest.resolve()
    if dest.suffix != ".apk" or dest.exists():
        raise ValueError("输出文件须为尚未使用的 .apk 路径")
    src = BASE / "mobile/android"
    tools = sdk / "build-tools/36.0.0"
    jar = sdk / "platforms/android-36/android.jar"
    exe = ".exe" if os.name == "nt" else ""
    javac, java = [jdk / "bin" / (name+exe) for name in ("javac","java")]
    aapt, align = [tools / (name+exe) for name in ("aapt2","zipalign")]
    apksigner = tools / "lib/apksigner.jar"
    exports = [f"--add-exports=java.base/{x}=ALL-UNNAMED" for x in
               ("sun.security.tools.keytool","sun.security.x509")]
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="guanlan-android-") as temp:
        root = Path(temp).resolve()
        assets = stage(pack,root/"site")
        classes, dex = root/"classes", root/"dex"
        classes.mkdir()
        dex.mkdir()
        res = root/"res.zip"
        unsigned, aligned = root/"base.apk", root/"aligned.apk"
        run(aapt,"compile","--dir",src/"res","-o",res)
        run(aapt,"link","-o",unsigned,"-I",jar,"--manifest",src/"AndroidManifest.xml",res)
        run(javac,"-source","8","-target","8","-encoding","UTF-8","-bootclasspath",
            os.pathsep.join(map(str,(jar,tools/"core-lambda-stubs.jar"))),
            "-d",classes,*sorted((src/"src").rglob("*.java")))
        with zipfile.ZipFile(root/"app.jar","w") as archive:
            for f in sorted(classes.rglob("*.class")):
                archive.write(f,f.relative_to(classes).as_posix())
        run(java,"-Xmx512m","-cp",tools/"lib/d8.jar","com.android.tools.r8.D8",
            "--release","--lib",jar,"--min-api","28","--output",dex,root/"app.jar")
        with zipfile.ZipFile(unsigned,"a",zipfile.ZIP_DEFLATED,compresslevel=9) as archive:
            archive.write(dex/"classes.dex","classes.dex")
            for f in sorted(assets.rglob("*")):
                if f.is_file():
                    archive.write(f,"assets/"+f.relative_to(assets).as_posix())
        run(align,"4",unsigned,aligned)
        result=aligned
        if sign:
            print("一次性本机测试签名 · 再次构建将不能直接覆盖安装",flush=True)
            run(javac,*exports,"-encoding","UTF-8","-cp",apksigner,"-d",root,BASE/"tools/TestSigner.java")
            result=root/"signed.apk"
            run(java,*exports,"-cp",os.pathsep.join(map(str,(root,apksigner))),"TestSigner",aligned,result)
            run(java,"-jar",apksigner,"verify","--verbose",result)
        run(align,"-c","4",result)
        run(aapt,"dump","badging",result)
        with zipfile.ZipFile(result) as archive:
            assert archive.testzip() is None
            assert "assets/pack/info.json" in archive.namelist()
            assert "assets/mobile/core/boot.js" in archive.namelist()
            assert all(not n.endswith((".p12",".jks",".keystore",".sqlite",".py")) for n in archive.namelist())
        with result.open("rb") as src_file, dest.open("xb") as out:
            shutil.copyfileobj(src_file,out)
    print(f"Android {'development' if sign else 'unsigned'} · {dest.stat().st_size/1024**2:.2f} MiB · {dest}")


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pack",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--sdk",default=os.getenv("ANDROID_HOME"))
    parser.add_argument("--jdk",default=os.getenv("JAVA_HOME"))
    parser.add_argument("--test-sign",action="store_true",help="Create one ephemeral test signature in memory")
    args=parser.parse_args()
    build(args.pack,args.out,args.sdk,args.jdk,args.test_sign)
