"""Fixed paths for the checked-in research inputs and local-only output files."""
from __future__ import annotations

from pathlib import Path
import stat

BASE = Path(__file__).resolve().parents[1]
DATA = BASE / "data"
DOCS = BASE / "docs"
LOCAL = BASE / "local"
REPORTS = LOCAL / "reports"
DB = LOCAL / "market.sqlite3"
ACTIONS = LOCAL / "actions.json.gz"
FUNDAMENTALS = LOCAL / "fundamentals.json.gz"
PREFERENCES = LOCAL / "settings.json"
WATCHLIST = LOCAL / "watchlist.json"
CAPITAL = LOCAL / "capital.json.gz"
LEDGERS = ("组合净值.csv", "交易清单.csv", "对照实验.csv")


def linked(path: Path) -> bool:
    """Skip symlinks and Windows junctions, also on Python 3.10/3.11."""
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    return linked_entry(info)


def linked_entry(info) -> bool:
    return stat.S_ISLNK(info.st_mode) or bool(
        getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def ensure_directory(folder: Path) -> Path:
    if folder not in (LOCAL, REPORTS, DOCS):
        raise ValueError("请选择项目内的固定目录")
    for item in (LOCAL, REPORTS) if folder == REPORTS else (folder,):
        if linked(item) or item.resolve() != item:
            raise ValueError("目录指向其他位置，已停止写入")
        item.mkdir(exist_ok=True)
        if not item.is_dir() or linked(item):
            raise ValueError("本地目录不可用")
    return folder


def checked_file(path: Path) -> Path:
    if path.parent not in (LOCAL, REPORTS, DOCS) or linked(path) or path.resolve() != path:
        raise ValueError("文件指向其他位置，已停止操作")
    if path.exists() and not path.is_file():
        raise ValueError("目标不是普通文件")
    return path
