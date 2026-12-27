"""Market-specific execution assumptions on top of the common next-open portfolio ledger."""
from __future__ import annotations

from bisect import bisect_left, bisect_right
from collections import OrderedDict, defaultdict
from collections.abc import Mapping
from dataclasses import dataclass, asdict, replace
import math
from operator import itemgetter, lt
import sys
from types import SimpleNamespace

from . import backtest, blend, breadth_risk as risk, breadth_store, rules
from .breadth_costs import cn_costs, hk_costs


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


def _exit_date(span):
    # A later delisting must not overwrite the IPO exemption.
    if not span:
        return None
    return span[2] if len(span)==3 else span[0] if span[1] is None else None


def blocked(code, day, bar, side, periods=None, special=None):
    if not bar or bar.hands<=0:
        return "停牌或缺行情"
    if len(code)==5:
        return ""
    restricted = risk.warned(periods or {},code,day)
    span = (special or {}).get(code)
    exit_day = _exit_date(span)
    if exit_day and day>=exit_day:
        if side=="buy":
            return "退市整理"
        if day==exit_day and day>="2020-12-31":
            return ""
        return rules.block_reason(code,day,bar,side,risk=False,exit_day=exit_day)
    if span and span[1] is not None and span[0]<=day<=span[1]:
        return "风险警示" if restricted and side=="buy" else ""
    return rules.block_reason(code,day,bar,side,risk=restricted)


@dataclass(frozen=True)
class CashExit:
    name: str
    final_trade: str
    confirmed: str
    payment: str
    amount: float
    aliases: tuple[str,...] = ()
    issue: int = 0
    withdrawn: str = ""


# Verified terms and payment assumptions are sourced in data/sources/README.md.
# Match the issuer and acquisition window, never the ticker alone.
HK_CASH_EXITS = {
    "00011": CashExit("恒生银行","2026-01-14","2026-01-26","2026-02-04",155.0,
                      ("恒生銀行","恒生银行有限公司","恒生銀行有限公司",
                       "HANG SENG BANK","HANG SENG BANK LIMITED"),14,"2026-01-28"),
    "00735": CashExit("中國電力清潔能源","2019-07-16","2019-08-19","2019-08-28",5.45,
                       ("中国电力清洁能源",),2231,"2019-08-21"),
    "00903": CashExit("冠捷科技","2019-11-04","2019-11-13","2019-11-21",3.86,
                       (),2316,"2019-11-15"),
    "00161": CashExit("中航國際控股","2020-03-11","2020-04-17","2020-04-28",9.00,
                       ("中航国际控股",),973,"2020-04-17"),
    "00056": CashExit("聯合地產（香港）","2020-08-14","2020-11-25","2020-12-04",1.92,
                       ("联合地产（香港）",),244,"2020-11-27"),
    "02345": CashExit("上海集優","2021-01-12","2021-01-20","2021-01-29",1.60,
                       ("上海集优",),4731,"2021-01-20"),
    "01296": CashExit("國電科環","2022-05-23","2022-05-30","2022-06-09",1.08,
                       ("国电科环",),7274,"2022-05-30"),
    "00665": CashExit("海通國際","2023-12-29","2024-01-10","2024-01-18",1.52,
                       ("海通国际",),1263,"2024-01-11"),
    "00207": CashExit("大悦城地产","2025-11-18","2025-11-26","2025-12-04",0.62,
                       ("大悅城地產",),144,"2025-11-28"),
    "00626": CashExit("大众金融控股","2026-11-24","2026-12-08","2026-12-16",2.50,
                       ("大眾金融控股",),269,"2026-12-10"),
}


# Match the actual issuer and delisting date. The conversion date below is
# the first day the ordinary replacement shares are tradable, not the vote,
# registration or delisting date. Final implementation notices in docs.
CN_CONVERSIONS = (
    ("600472","包头铝业","2007-12-26","2008-01-04","601600",1.48),
    ("600102","莱钢股份","2012-02-28","2012-03-08","600022",2.41),
    ("300186","大华农","2015-11-02","2015-11-02","300498",.8070),
)


def historical_lot(lots, code, signal):
    """Most recent valid board lot observable at the ranking close."""
    rows = lots.get(code)
    if rows:
        i = bisect_right(rows,signal,key=itemgetter(0))
        while i:
            i -= 1
            unit = rows[i][1]
            if type(unit) is int and unit>0:
                return unit
    return None


class Execution:
    def __init__(self, region, members, liquidity, periods=None, special=None, removed=None, lots=None, transfers=None, *, issues=None):
        self.region = region
        self.lots = lots or {}
        self.removed = removed or {}
        self.issues = issues
        self.transfers = transfers if region=="hk" and transfers else {}
        self.exits = HK_CASH_EXITS if region=="hk" else {}
        self.conversions = {}
        if region=="cn":
            self.conversions[rules.MERGER[0]] = rules.MERGER[1:]
            for code,issuer,removed_at,day,target,ratio in CN_CONVERSIONS:
                if self.removed.get(code)==removed_at and code in members and members[code][0]==issuer:
                    self.conversions[code] = (day,target,ratio)
        self.special = special or {}
        self.periods = periods or {}
        self.members = members
        self.liquidity = liquidity

    def costs(self, value, day, side, cfg, *, code="", quantity=None):
        if self.region=="hk":
            return hk_costs(value,day,side,cfg)
        if not code and day<"2015-08-01":
            raise ValueError("早期沪深费率需要证券代码")
        return cn_costs(value,day,side,cfg,code=code,quantity=quantity)

    def _scheme(self, code, entry):
        rule = self.exits.get(code)
        if rule and entry<=rule.final_trade:
            # The archival engine has dated identity information. A ticker
            # reused for another security must never inherit a cash claim.
            if self.issues is not None and (self.issues.get(code)!=rule.issue or
                                            self.removed.get(code)!=rule.withdrawn):
                return None
            # HKEX's inactive directory may supply the traditional name.
            name = self.members[code][0].strip().upper()
            if name==rule.name or name in rule.aliases:
                return rule
        return None

    def cash_exit(self, code, entry, day):
        rule = self._scheme(code,entry)
        return rule if rule and day>rule.confirmed else None

    def write_off(self, code, entry, day):
        removed = self.removed.get(code)
        if not removed or not entry<removed<=day:
            return False
        if code in self.conversions and entry<self.conversions[code][0]:
            return False
        return not self._scheme(code,entry)

    def blocked(self, code, day, bar, side):
        if code in self.removed and day>=self.removed[code]:
            return "已转板换码" if code in self.transfers else "已摘牌"
        return blocked(code,day,bar,side,self.periods,self.special)

    def exit_reason(self, code, day):
        exit_day = _exit_date(self.special.get(code))
        if exit_day and day>=exit_day:
            return "退市整理"
        return "风险警示" if risk.warned(self.periods,code,day) else ""

    def warned(self, code, day):
        return bool(self.exit_reason(code,day))

    def units(self, code, signal, budget, price, day, cfg, *, counts=None):
        historical = historical_lot(self.lots,code,signal) if self.region=="hk" else None
        lot = historical or self.members[code][2]
        if type(lot) is not int or lot<=0 or not price or price<=0:
            return 0
        # Limit new orders to 5% of the signal's trailing average traded value.
        budget = min(budget, self.liquidity.get((signal,code),0)*10000*.05)
        if budget<=0:
            return 0
        first = 200 if code.startswith(("688","689")) and len(code)==6 else lot
        step = 1 if len(code)==6 and code.startswith(("688","689","920")) else lot
        # The inclusive minimum commission and HK stamp duty are discontinuous.
        lo,hi = 0,int((budget+1e-7)/(price*step))
        while lo<hi:
            mid = (lo+hi+1)//2
            amount = round(price*(mid*step),2)
            fees = self.costs(amount,day,"buy",cfg,code=code,quantity=mid*step)
            if amount+sum(fees)<=budget+1e-7:
                lo = mid
            else:
                hi = mid-1
        # A sub-cent order can round to zero and skip all fee minima.
        # Never create a zero-cost position or an undefined return.
        if lo*step<first or round(price*(lo*step),2)<=0:
            return 0
        if counts is not None and self.region=="hk" and historical is None:
            counts["lotFallback"] = counts.get("lotFallback",0)+1
        return lo*step


def _interleave(stream, n, first, count, columns, width, kind):
    """Unshuffle only the required rows. The archive is always little endian."""
    buffer = bytearray(count*columns*width)
    stride = columns*width
    for col in range(stride):
        target = col if sys.byteorder=="little" else col+width-1-2*(col%width)
        offset = n*col+first
        buffer[target::stride] = stream[offset:offset+count]
    return memoryview(buffer).cast(kind)


class Tape(Mapping):
    """One stock. Keep 14 bytes per observed day and materialize one quote on demand.

    The three stored deltas add up to close minus previous close. Prefix sums
    recover a point in the tape without constructing a long list of Price objects.
    The cursor also handles the second visit each trading day and a new simulation.
    """
    __slots__ = ("days","index","indices","deltas","cursor","previous","bar")

    def __init__(self, days, index, indices, deltas, previous):
        self.days,self.index = days,index
        self.indices,self.deltas = indices,deltas
        self.previous,self.cursor,self.bar = previous,0,None

    @classmethod
    def decode(cls, blob, days, index, start, end):
        stream = breadth_store.sections(blob)[1]
        n,tail = divmod(len(stream),breadth_store.DAILY.size)
        if tail or n>len(days):
            raise ValueError("交易日与价格记录不一致")
        positions = _interleave(stream,n,0,n,1,2,"H")
        if n and (positions[-1]>=len(days) or not all(map(lt,positions,positions[1:]))):
            raise ValueError("成交日期错序或越界")
        lo,hi = bisect_left(positions,start),bisect_left(positions,end)
        indices = positions if lo==0 and hi==n else memoryview(positions[lo:hi].tobytes()).cast("H")
        body = memoryview(stream)[2*n:]
        previous = sum(_interleave(body,n,0,lo,3,4,"i")) if lo else 0
        return cls(days,index,indices,_interleave(body,n,lo,hi-lo,3,4,"i"),previous)

    @property
    def size(self):
        return self.indices.nbytes+self.deltas.nbytes

    def __len__(self):
        return len(self.indices)

    def __iter__(self):
        return (self.days[i] for i in self.indices)

    def last_date(self, end):
        pos = bisect_right(self.indices,bisect_right(self.days,end)-1)
        return self.days[self.indices[pos-1]] if pos else None

    def __getitem__(self, day):
        if self.bar is not None and self.bar.date==day:
            return self.bar
        idx = self.index[day]
        pos = self.cursor
        if pos>=len(self.indices) or self.indices[pos]!=idx:
            pos = bisect_left(self.indices,idx)
            if pos>=len(self.indices) or self.indices[pos]!=idx:
                raise KeyError(day)
        prior = self.previous
        if pos>self.cursor:
            prior += sum(self.deltas[3*self.cursor:3*pos])
        elif pos<self.cursor:
            prior -= sum(self.deltas[3*pos:3*self.cursor])
        a,b,c = self.deltas[3*pos:3*pos+3]
        ref = prior+c
        opening = ref+a
        close = opening+b
        if min(opening,close,ref)<=0:
            raise ValueError("成交价格不合法")
        self.previous,self.cursor = close,pos+1
        self.bar = Price(day,opening/1000,close/1000,ref/1000,(prior/1000)/(ref/1000) if prior else 1.)
        return self.bar


class Windows:
    """Disjoint slices of a newly decoded tape. Copy only useful rows."""

    def __init__(self, tape, ranges):
        self.starts,self.parts = [],[]
        self.size = 0
        previous,cursor = tape.previous,0
        for begin,end in ranges:
            lo = bisect_left(tape.indices,begin,cursor)
            hi = bisect_left(tape.indices,end,lo)
            # Keep the true preceding close, even across gaps and suspensions.
            previous += sum(tape.deltas[3*cursor:3*lo])
            cursor = lo
            indices = memoryview(tape.indices[lo:hi].tobytes()).cast("H")
            deltas = memoryview(tape.deltas[3*lo:3*hi].tobytes()).cast("i")
            part = Tape(tape.days,tape.index,indices,deltas,previous)
            self.starts.append(begin)
            self.parts.append((end,part))
            self.size += part.size+1024  # Allow for per-slice objects, even if empty.

    def find(self, i):
        j = bisect_right(self.starts,i)-1
        if j>=0 and i<self.parts[j][0]:
            return self.parts[j][1]
        return None


class Paths:
    """LRU scoped to a single experiment, shared by all four simulations."""
    def __init__(self, db, days, start=None, end=None, *, max_bytes=32*1024**2, max_items=512):
        self.db,self.days = db,days
        self.index = {d:i for i,d in enumerate(days)}
        self.start = bisect_left(days,start) if start else 0
        self.end = bisect_right(days,end) if end else len(days)
        self.max_bytes,self.max_items = max_bytes,max_items
        self.bytes = 0
        self.cache = OrderedDict()
        self.windows = {}
        self.successors = set()

    def plan(self, slots, *schedules):
        # Memory hint only. Cover each ranking through the next rebalance
        # open. Any unplanned read (e.g. a delayed sale) uses the full tape.
        spans = defaultdict(set)
        for ranks in schedules:
            if not ranks:
                continue
            dates = sorted(d for d in ranks if d in self.index and self.start<=self.index[d]<self.end)
            for j,d in enumerate(dates):
                stop = min(self.end,self.index[dates[j+1]]+2) if j+1<len(dates) else self.end
                for code,_ in ranks[d][:slots]:
                    spans[code].add((self.index[d],stop))
        for code,windows in spans.items():
            ranges = []
            for a,b in sorted(windows):
                if ranges and a<=ranges[-1][1]:
                    ranges[-1] = (ranges[-1][0],max(b,ranges[-1][1]))
                else:
                    ranges.append((a,b))
            self.windows[code] = ranges

    def __len__(self):
        return len(self.cache)

    def __contains__(self, code):
        return code in self.cache

    def __getitem__(self, code):
        return self._load(code,None)

    def at(self, code, day):
        return self._load(code,self.index[day]).get(day)

    def _load(self, code, i):
        entry = self.cache.get(code)
        if entry is not None:
            self.cache.move_to_end(code)
            if isinstance(entry,Tape):
                return entry
            part = entry.find(i) if i is not None else None
            if part is not None:
                return part
            self.bytes -= self.cache.pop(code).size
            self.windows.pop(code,None)
        row = self.db.execute("SELECT body FROM items WHERE key=?",("p"+code,)).fetchone()
        if row:
            tape = Tape.decode(row[0],self.days,self.index,self.start,self.end)
        elif code in self.successors:
            # A held share can change code while its new tape is unavailable.
            # Carry the last mark and defer sale, never fabricate an opening.
            tape = Tape(self.days,self.index,memoryview(b""),memoryview(b""),0)
        else:
            raise ValueError("缺少入选股票的成交数据")
        entry = tape
        ranges = self.windows.get(code)
        if ranges and i is not None and sum((b-a)*breadth_store.DAILY.size+1024 for a,b in ranges)<tape.size:
            slices = Windows(tape,ranges)
            part = slices.find(i)
            if part is not None:
                entry,tape = slices,part
        if self.max_items>0 and entry.size<=self.max_bytes:
            while self.cache and (len(self.cache)>=self.max_items or self.bytes+entry.size>self.max_bytes):
                self.bytes -= self.cache.popitem(last=False)[1].size
            self.bytes += entry.size
            self.cache[code] = entry
        return tape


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


def execute(db, cfg, region, cal, members, liquidity, orders, controls, accounting, first, *, check=None):
    days = [d for d in cal["days"] if d>=cal["signals"][0]]
    benchmark = cal.get("selectedBenchmark",cal["days"])
    actual = [d for d in days if cfg.start<=d<=cfg.end]
    if any(not benchmark.get(d) or benchmark[d]<=0 or not math.isfinite(benchmark[d]) for d in actual):
        raise ValueError("基准指数未覆盖实际回测区间")
    paths = Paths(db,days,cfg.start,cfg.end,max_items=8192)
    paths.plan(cfg.slots,orders,controls,accounting)
    panel = SimpleNamespace(days=actual,stocks=paths,price=paths.at,
                            bench={d:SimpleNamespace(c=benchmark[d]) for d in actual})
    history = breadth_store.read(db,"history") or {}
    from . import breadth_hk_history as hk
    adapter = Execution(region,members,liquidity,history.get("risk"),risk.exceptions(history),
                        history.get("removed"),history.get("lots"),
                        hk.transfers(history) if region=="hk" else None,issues=history.get("issues"))
    adapter.transfer_adjustments = {(new,day):factor for new,(old,prior,day,factor) in
                                    history.get("transferAdjustments",{}).items()
                                    if old in adapter.transfers and adapter.transfers[old][1]==new
                                    and prior<adapter.transfers[old][0]<=day}
    paths.successors = {k for _,k in adapter.transfers.values()}
    paths.successors.update(target for _,target,_ in adapter.conversions.values())
    exchanged,unknown,proceeds = {},{},{}

    def simulate(book,order,extra=0,*,detailed=False):
        result = backtest.run(replace(cfg,slip=min(100,cfg.slip+extra)),panel,
                              ranked=order,execution=adapter,keep_log=detailed,check=check)
        counts = result["summary"]["counts"]
        if any(counts.get(k) for k in ("mergers","unpricedExits","cancelledShares")):
            for item in (*result["trades"],*result["open"]):
                code = item["code"]
                if item["reason"]=="换股上市" and code in adapter.conversions:
                    day,target,ratio = adapter.conversions[code]
                    exchanged.setdefault(code,dict(day=day,target=target,ratio=ratio,books=[]))["books"].append(book)
                elif item["reason"]=="私有化注销":
                    symbol = item.get("symbol",code)
                    event = adapter.exits[symbol]
                    proceeds.setdefault(symbol,dict(amount=event.amount,day=item["exit"],
                                                    payment=event.payment,books=[]))["books"].append(book)
                elif item["reason"]=="摘牌计零":
                    unknown.setdefault(book,[]).append(code)
        if not detailed:
            # Controls only contribute their curves, summaries and stale marks.
            result.pop("trades")
        return result

    run = simulate("1",orders,detailed=True)
    if region=="hk":
        for row in (*run["trades"],*run["open"]):
            lot = historical_lot(adapter.lots,row["code"],row["signal"])
            row.update(historicalLot=bool(lot),boardLot=lot or members[row["code"]][2])
    pv = simulate("2",controls) if controls else None
    fin = simulate("6",accounting) if accounting else None
    stress = simulate("stress",orders,10)
    curve = [[day,nav,pv["curve"][i][1] if pv else None,benchmark,dd,weight,
              fin["curve"][i][1] if fin else None]
             for i,(day,nav,benchmark,dd,weight,*_) in enumerate(run["curve"])]
    years = [[y,n,pv["yearly"][i][1] if pv else None,b,fin["yearly"][i][1] if fin else None]
             for i,(y,n,b) in enumerate(run["yearly"])]
    # The control series can own a suspended name even if the main portfolio does not.
    marks, unpaid, write_offs = {}, {}, {}
    end = curve[-1][0]
    for key,simulation in (("1",run),("2",pv),("6",fin),("stress",stress)):
        if not simulation:
            continue
        if count:=simulation["summary"]["counts"].get("unpricedExits"):
            write_offs[key] = count
        if simulation["summary"].get("receivable"):
            unpaid[key] = simulation["summary"]["receivable"]
        for row in simulation["open"]:
            if paths.at(row["symbol"],end) is None:
                last = paths[row["symbol"]].last_date(end)
                if not last and row["code"]!=row["symbol"]:
                    last = paths[row["code"]].last_date(end)
                last = last or row["entry"]
                marks.setdefault(key,{})[row["code"]] = last
    return dict(summary=run["summary"],curve=curve,years=years,first=first,
                control=blend._stats(pv["summary"]) if pv else None,
                fundamental=blend._stats(fin["summary"]) if fin else None,
                stress=blend._stats(stress["summary"]),trades=run["trades"],
                open=run["open"],log=run["log"],stale=list(marks.get("1",{})),marks=marks,unpaid=unpaid,
                writeOffs=write_offs,writeOffCodes=unknown,conversions=exchanged,cashExits=proceeds)
