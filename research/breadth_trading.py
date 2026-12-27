"""Market-specific execution assumptions on top of the common next-open portfolio ledger."""
from __future__ import annotations

from dataclasses import dataclass, asdict, replace
import math
from types import SimpleNamespace

from . import backtest, blend, breadth_risk as risk, breadth_store, rules


@dataclass(frozen=True)
class Plan:
    start: str
    end: str
    slots: int = 10
    capital: int = 1000000
    commission: float = 2.5
    minimum: float = 5
    slip: float = 5
    flow: str = "pressure"
    model: str = "relvol"

    def dump(self):
        return asdict(self)


@dataclass(slots=True)
class Price:
    date: str
    o: float
    c: float
    ref: float
    adjust: float = 1
    hands: int = 1
    activity: float = 0

    def score(self, _):
        return 0.


def blocked(code, day, bar, side, periods=None, special=None):
    if not bar or bar.hands<=0:
        return "停牌或缺行情"
    if len(code)==5:
        return ""
    restricted = risk.warned(periods or {},code,day)
    span = (special or {}).get(code)
    if span and span[1] is None and day>=span[0]:
        if side=="buy":
            return "退市整理"
        return "" if day==span[0] else rules.block_reason(code,day,bar,side,risk=False)
    if span and span[1] is not None and span[0]<=day<=span[1]:
        return "风险警示" if restricted and side=="buy" else ""
    return rules.block_reason(code,day,bar,side,risk=restricted)


def hk_costs(value, day, side, cfg):
    if value<=0:
        return (0.,)*4
    # HKD. Both sides. HKEX fee, SFC & AFRC levies, clearing, stamp duty.
    fees = sum(round(value*r+1e-10,2) for r in (.0000565,.000027,.0000015,.000042))
    return (round(max(cfg.minimum,value*cfg.commission/10000)+1e-10,2),
            round(fees,2),float(math.ceil(round(value,2)/1000)),round(value*cfg.slip/10000+1e-10,2))


@dataclass(frozen=True)
class CashExit:
    name: str
    final_trade: str
    confirmed: str
    payment: str
    amount: float


# Verified terms and payment assumptions are sourced in data/sources/README.md.
# Match the issuer and acquisition window, never the ticker alone.
HK_CASH_EXITS = {
    "00011": CashExit("恒生银行","2026-01-14","2026-01-26","2026-02-04",155.0),
}


class Execution:
    def __init__(self, region, members, liquidity, periods=None, special=None):
        self.exits = HK_CASH_EXITS if region=="hk" else {}
        self.special = special or {}
        self.periods = periods or {}
        self.members = members
        self.liquidity = liquidity
        self.costs = hk_costs if region=="hk" else rules.costs

    def cash_exit(self, code, entry, day):
        rule = self.exits.get(code)
        if (rule and entry<=rule.final_trade and day>rule.confirmed
                and self.members[code][0]==rule.name):
            return rule
        return None

    def blocked(self, code, day, bar, side):
        return blocked(code,day,bar,side,self.periods,self.special)

    def warned(self, code, day):
        return risk.warned(self.periods,code,day)

    def units(self, code, signal, budget, price, day, cfg):
        lot = self.members[code][2]
        if not lot or not price:
            return 0
        # Limit new orders to 5% of the signal's trailing average traded value.
        budget = min(budget, self.liquidity.get((signal,code),0)*10000*.05)
        if budget<=0:
            return 0
        first = 200 if code.startswith(("688","689")) and len(code)==6 else lot
        step = 1 if len(code)==6 and code.startswith(("688","689","920")) else lot
        # The inclusive minimum commission and HK stamp duty are discontinuous.
        lo,hi = 0,int(budget/(price*step))
        while lo<hi:
            mid = (lo+hi+1)//2
            amount = round(mid*price*step,2)
            if amount+sum(self.costs(amount,day,"buy",cfg))<=budget+1e-7:
                lo = mid
            else:
                hi = mid-1
        return lo*step if lo*step>=first else 0


class Paths(dict):
    """Decode only instruments actually traded, not the whole exchange's daily history."""
    def __init__(self, db, days):
        super().__init__()
        self.db,self.days = db,days

    def __missing__(self, code):
        blob = self.db.execute("SELECT body FROM items WHERE key=?",("p"+code,)).fetchone()
        if not blob:
            raise ValueError("缺少入选股票的成交数据")
        source = breadth_store.stock_path(blob[0],self.days)
        rows = {}
        prev = None
        for d,(o,c,ref) in source.items():
            rows[d] = Price(d,o,c,ref,prev/ref if prev else 1.)
            prev = c
        self[code] = rows
        return rows


def forward(code, path, window, periods=None, special=None):
    """Separate endpoint diagnostics from selection and from actual portfolio fills."""
    first,last = path.get(window[0]),path.get(window[-1])
    if not first or not last:
        return None
    adjust = 1.
    prev = first[1]
    for d in window[1:]:
        if d in path:
            o,c,ref = path[d]
            if prev!=ref:
                adjust *= prev/ref
            prev = c
    result = last[0]*adjust/first[0]-1
    if not math.isfinite(result):
        return None
    unavailable = blocked(code,window[0],Price(window[0],*first),"buy",periods,special) or \
                  blocked(code,window[-1],Price(window[-1],*last),"sell",periods,special)
    return result,bool(unavailable)


def execute(db, cfg, region, cal, members, liquidity, orders, controls, accounting, first):
    days = [d for d in cal["days"] if d>=cal["signals"][0]]
    panel = SimpleNamespace(days=days,stocks=Paths(db,days),
                            bench={d:SimpleNamespace(c=cal["days"][d]) for d in days})
    history = breadth_store.read(db,"history") or {}
    adapter = Execution(region,members,liquidity,history.get("risk"),risk.exceptions(history))
    # Include early cash months so the benchmark has the same dates across
    # presets even when a factor has too little coverage for the first review.
    def simulate(order, extra=0):
        return backtest.run(replace(cfg,slip=min(100,cfg.slip+extra)),panel,ranked=order,execution=adapter)

    run = simulate(orders)
    pv = simulate(controls) if controls else None
    fin = simulate(accounting) if accounting else None
    stress = simulate(orders,10)
    curve = [[day,nav,pv["curve"][i][1] if pv else None,benchmark,dd,weight,
              fin["curve"][i][1] if fin else None]
             for i,(day,nav,benchmark,dd,weight,*_) in enumerate(run["curve"])]
    years = [[y,n,pv["yearly"][i][1] if pv else None,b,fin["yearly"][i][1] if fin else None]
             for i,(y,n,b) in enumerate(run["yearly"])]
    # The control series can own a suspended name even if the main portfolio does not.
    marks, unpaid = {}, {}
    end = curve[-1][0]
    for key,simulation in (("1",run),("2",pv),("6",fin),("stress",stress)):
        if not simulation:
            continue
        if simulation["summary"].get("receivable"):
            unpaid[key] = simulation["summary"]["receivable"]
        for row in simulation["open"]:
            prices = panel.stocks[row["symbol"]]
            if end not in prices:
                last = max(d for d in prices if d<=end)
                marks.setdefault(key,{})[row["code"]] = last
    return dict(summary=run["summary"],curve=curve,years=years,first=first,
                control=blend._stats(pv["summary"]) if pv else None,
                fundamental=blend._stats(fin["summary"]) if fin else None,
                stress=blend._stats(stress["summary"]),trades=run["trades"],
                open=run["open"],log=run["log"],stale=list(marks.get("1",{})),marks=marks,unpaid=unpaid)
