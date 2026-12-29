"""A-share browsing directory. No quotes or private watchlist data are stored here."""
from __future__ import annotations

from contextlib import closing
from datetime import date
from functools import lru_cache
import json
import re
import sqlite3
import zlib

from . import breadth_store, instruments
from .paths import DATA

SNAPSHOT = DATA / "stock-tree.json"

# Navigation headings are local groupings of the feed's BOARD_NAME labels.
# Preserve unfamiliar future labels under 其他行业 instead of dropping issuers.
GROUPS = {
    "电子": "半导体 元件 光学光电子 消费电子 电子化学品 其他电子",
    "计算机": "计算机设备 IT服务 软件开发",
    "通信": "通信设备 通信服务",
    "电力设备": "电池 光伏设备 风电设备 电网设备 电机 其他电源设备",
    "机械设备": "通用设备 专用设备 自动化设备 工程机械 轨交设备",
    "汽车": "汽车零部件 乘用车 商用车 摩托车及其他 汽车服务",
    "国防军工": "航空装备 航天装备 航海装备 地面兵装 军工电子",
    "医药生物": "化学制药 中药 生物制品 医药商业 医疗器械 医疗服务",
    "食品饮料": "白酒 非白酒 饮料乳品 休闲食品 调味发酵品 食品加工",
    "农林牧渔": "种植业 渔业 林业 饲料 农产品加工 养殖业 动物保健 农业综合",
    "家用电器": "白色家电 黑色家电 小家电 厨卫电器 照明设备 家电零部件 其他家电",
    "轻工制造": "造纸 包装印刷 家居用品 文娱用品",
    "美容护理": "个护用品 化妆品 医疗美容",
    "纺织服饰": "纺织制造 服装家纺 饰品",
    "商贸零售": "一般零售 专业连锁 互联网电商 贸易 旅游零售",
    "社会服务": "酒店餐饮 旅游及景区 教育 专业服务 体育",
    "传媒": "游戏 广告营销 影视院线 数字媒体 出版 电视广播",
    "银行": "银行",
    "非银金融": "证券 保险 多元金融",
    "房地产": "房地产开发 房地产服务",
    "基础化工": "化学原料 化学制品 化学纤维 塑料 橡胶 农化制品 非金属材料",
    "有色金属": "工业金属 小金属 贵金属 能源金属 金属新材料",
    "钢铁": "冶钢原料 普钢 特钢",
    "煤炭": "煤炭开采 焦炭",
    "石油石化": "油气开采 油服工程 炼化及贸易",
    "公用事业": "电力 燃气",
    "环保": "环境治理 环保设备",
    "交通运输": "物流 铁路公路 航空机场 航运港口",
    "建筑材料": "水泥 玻璃玻纤 装修建材",
    "建筑装饰": "房屋建设 装修装饰 基础建设 专业工程 工程咨询服务",
    "综合": "综合",
}


def local_roster():
    """Read only the current public market constituents from a complete local snapshot."""
    if not breadth_store.location("cn").is_file():
        return None
    with closing(breadth_store.connect("cn", timeout=.3)) as db:
        status = breadth_store.read(db, "status") or {}
        if not status.get("ready"):
            return None
        members = breadth_store.read(db, "members") or {}
    rows = []
    for code, (name, venue, _, sector) in sorted(members.items()):
        if not re.fullmatch(r"(?:[036]\d{5}|920\d{3})", code):
            raise ValueError("沪深北股票代码无效")
        if venue != ("BJ" if code.startswith("9") else "SH" if code.startswith("6") else "SZ"):
            raise ValueError("证券代码和交易所不符")
        rows.append([code, "".join(name.split()), sector.removesuffix("Ⅱ")])
    if len(rows) != status.get("total") or len(rows) < 4500 or sum(bool(r[2]) for r in rows) < len(rows)*.95:
        raise ValueError("全 A 名单或行业信息不完整")
    return date.fromisoformat(status["through"]).isoformat(), rows


def _directory():
    snapshot = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    through, rows = snapshot["date"], snapshot["stocks"]
    try:
        newer = local_roster()
    except (OSError, sqlite3.Error, zlib.error, ValueError, RuntimeError, TypeError, KeyError, AttributeError):
        newer = None
    if newer and newer[0] > through:
        # Only carry over exchange region data where a code still exists.
        regions = {code: region for code, _, _, region in rows}
        through, rows = newer[0], [r + [regions.get(r[0], "")] for r in newer[1]]
    valid = {r[0] for r in rows}
    baskets = {}
    for symbol, item in instruments.tables()[1].items():
        codes = [code for code in item["members"] if code in valid]
        if codes:
            baskets[symbol] = dict(codes=codes, date=item["date"])
    return dict(date=through, regionDate=snapshot["regionDate"], stocks=rows,
                sectors={key: value.split() for key, value in GROUPS.items()}, baskets=baskets)


@lru_cache(maxsize=1)
def _cached(generation):
    return _directory()


def directory():
    try:
        generation = breadth_store.location("cn").stat().st_mtime_ns
    except (OSError, ValueError, RuntimeError):
        generation = 0
    return _cached((generation, SNAPSHOT.stat().st_mtime_ns))
