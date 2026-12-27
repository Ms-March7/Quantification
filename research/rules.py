"""交易日、费用假设与样本中已核实的特殊事件。见 docs/method.md。"""
from __future__ import annotations

import datetime as dt
import math
from dataclasses import asdict,dataclass
from .indicators import FIRST, MODELS, FLOWS
from .price_volume import RULES as VOLUME_RULES
from .market import ASOF, history_end

FACTORS = {"momentum":"中期动量","lowvol":"低波动","high52":"接近 52 周高点","reversal":"月度反转",
           **{key:rule["name"] for key,rule in VOLUME_RULES.items()}}
FILTERS = {"all":"三项共振", "g":"仅 G", "ga":"G ＋ 活跃度", "gf":"G ＋ 资金"}
SCOPES = {"all":"全部 150 只", "510100":"上证 50 组", "159915":"创业板组"}
RISK = {
    "300376":("2024-07-09","2026-01-14"),
    "300630":("2025-01-07","9999-12-31"),
    "600745":("2026-05-06","9999-12-31")
}
MERGER = ("600837","2025-03-17","601211",0.62)
DELIST = ("300630","2025-05-22")


@dataclass(frozen=True,slots=True)
class Settings:
    start: str = FIRST
    end: str = ASOF
    model: str = "confirm"
    filters: str = "all"
    activity: float = 6.0
    flow: str = "pressure"
    floor: float = 0.0
    window: int = 1
    slots: int = 8
    hold: int = 20
    capital: int = 1_000_000
    commission: float = 2.5
    minimum: float = 5.0
    slip: float = 5.0
    scope: str = "all"

    def __post_init__(self):
        for k,v in (("model",MODELS | FACTORS),("filters",FILTERS),("flow",FLOWS),("scope",SCOPES)):
            if getattr(self,k) not in v:
                raise ValueError("无效选项 "+k)
        for s in (self.start,self.end):
            if not isinstance(s,str) or dt.date.fromisoformat(s).isoformat()!=s:
                raise ValueError("日期应为 YYYY-MM-DD")
        latest=ASOF if FIRST<=self.start<self.end<=ASOF else history_end()
        if not FIRST<=self.start<self.end<=latest:
            raise ValueError(f"请在 {FIRST} 至 {latest} 内选择起止日期")
        for k,low,high in [("window",0,60),("slots",1,30),("hold",0,252),("capital",10_000,100_000_000),
                           ("activity",0,30),("floor",-100,100),("slip",0,100),
                           ("commission",0,30),("minimum",0,30)]:
            x = getattr(self,k)
            if type(x) not in (int,float) or not low<=x<=high:
                raise ValueError(f"参数 {k} 应在 {low}–{high} 内")
            if k in ("slots","hold","capital","window") and type(x)!=int:
                raise ValueError("需要整数 "+k)

        # There is no G/S or expiry rule in a cross-sectional portfolio.
        # Canonical values prevent inactive technical settings from affecting its identity.
        if self.model in FACTORS:
            for name,value in (("filters","g"),("window",1),("hold",0),("activity",6.0),
                               ("flow","pressure"),("floor",0.0)):
                object.__setattr__(self,name,value)

    @classmethod
    def parse(cls,d):
        if not isinstance(d,dict) or not set(d).issubset(cls.__dataclass_fields__):
            raise ValueError("未知回测参数")
        return cls(**d)

    def dump(self):
        return asdict(self)


def warned(k,d):
    dates=RISK.get(k)
    return bool(dates and dates[0]<=d<dates[1])


def eligible(k,d,scope):
    return (scope=="all" or (scope=="510100")==k.startswith("6")) and not warned(k,d)


def qualifies(b,cfg):
    if cfg.filters in ("all","ga") and b.activity<cfg.activity:
        return False
    if cfg.filters in ("all","gf") and b.score(cfg.flow)<=cfg.floor:
        return False
    return True


def limits(k,d,ref,*,risk=None,exit_day=None):
    """Cent rounding, using exchange reference, never yesterday's unadjusted close."""
    if d<"1996-12-16" or (k=="300630" and d=="2025-04-28"):
        return 0.0, math.inf
    # An existing ChiNext delisting period retained the old limits on reform.
    growth = k.startswith("30") and (exit_day or d)>="2020-08-24"
    pct = 30 if k.startswith("920") else 20 if growth or k.startswith(("688","689")) else 10
    if pct==10 and (warned(k,d) if risk is None else risk) and d<"2026-07-06":
        pct=5
    cents = int(round(ref*100))
    down = (cents*(100-pct)+50)//100
    up = (cents*(100+pct)+50)//100
    # A penny stock can round both limits back to the reference. The
    # exchange permits at least one tick, subject to the minimum price.
    return max(1,min(cents-1,down))/100,max(cents+1,up)/100


def block_reason(k,d,b,side,*,risk=None,exit_day=None):
    if b is None or b.hands<=0:
        return "停牌或缺行情"
    if risk is None:
        risk=warned(k,d)
    if side=="buy" and risk:
        return "风险警示"
    low,high=limits(k,d,b.ref,risk=risk,exit_day=exit_day)
    if side=="buy" and b.o>=high-1e-8:
        return "开盘涨停"
    if side=="sell" and b.o<=low+1e-8:
        return "开盘跌停"
    return ""


def costs(value,d,side,cfg):
    if value<=0:
        return 0.,0.,0.,0.
    broker=max(cfg.minimum,value*cfg.commission/10000)
    transfer=value*0.00001
    tax=value*(0.001 if d<"2023-08-28" else 0.0005) if side=="sell" else 0.0
    friction=value*cfg.slip/10000
    return tuple(round(x+1e-10,2) for x in (broker,transfer,tax,friction))


def shares_for(budget,price,date,cfg):
    lots = int(budget/(price*100))
    while lots>0:
        value=price*lots*100
        if value+sum(costs(value,date,"buy",cfg))<=budget+1e-7:
            return 100*lots
        lots-=1
    return 0
