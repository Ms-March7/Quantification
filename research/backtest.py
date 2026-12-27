"""Daily event simulation. Next open proxies, exits before entries, no intrabar peeking."""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from .indicators import panel_for
from . import factors
from .rules import FACTORS
from .rules import (DELIST, MERGER, Settings, block_reason, costs, eligible, qualifies,
                    shares_for, warned)
from .performance import describe


@dataclass(slots=True)
class Lot:
    code: str
    symbol: str
    signal: str
    entry: str
    start: int
    price: float
    units: int
    qty: float
    paid: float
    fees: float
    last: float
    activity: float
    flow: float
    anchor: str = ""
    due: str = ""
    reason: str = ""
    delays: int = 0
    ex: int = 0
    rank: int | None = None
    score: float | None = None

    def row(self, date, index, price, fees=0.0, realized=True):
        value = round(self.qty*price,2)
        pnl = round(value-fees-self.paid,2)
        return dict(code=self.code,symbol=self.symbol,anchor=self.anchor or self.signal,signal=self.signal,entry=self.entry,
                    rank=self.rank,score=self.score,
                    entryPrice=self.price,units=self.units,qty=round(self.qty,6),
                    cost=round(self.paid,2),activity=round(self.activity,4),flow=round(self.flow,3),
                    due=self.due,exit=date if realized else "",asof=date,price=price,
                    days=index-self.start+(0 if realized else 1),
                    delays=self.delays,ex=self.ex,reason=self.reason or "持有中",
                    fees=round(self.fees+fees,2),pnl=round(pnl,2),ret=pnl/self.paid,
                    value=round(value,2))


def ranking(panel,cfg,date):
    """Rank only on the signal day's turnover value, then ticker. Stable across ablations."""
    pool = [(k,b) for k,b in panel.signals[cfg.model][date] if eligible(k,date,cfg.scope)]
    return sorted(pool,key=lambda pair:(-pair[1].amount,pair[0]))


def setups(panel,cfg,date,i,waiting):
    """One eligible trigger per G. Window=1 means same-day; 0 waits until S without a cap."""
    new=ranking(panel,cfg,date)
    if cfg.window==1:
        return len(new),[(k,b,date) for k,b in new if qualifies(b,cfg)]
    for k,_ in new:
        waiting[k]=(date,i)
    out=[]
    for k,(origin,idx) in list(waiting.items()):
        b=panel.stocks[k].get(date)
        if (cfg.window and i-idx>=cfg.window) or warned(k,date) or (b and b.signal(cfg.model)=="S"):
            del waiting[k]
        elif b and qualifies(b,cfg):
            out.append((k,b,origin))
            del waiting[k]
    return len(new),sorted(out,key=lambda x:(-x[1].amount,x[0]))


def run(cfg=Settings(), panel=None, *, ranked=None, execution=None, keep_log=True, check=None):
    # An exchange adapter may specialize fees, opening limits and order units.
    # Keep order timing, the cash ledger and all performance reporting shared.
    # The mainland adapter also needs quantity to calculate older par-value fees.
    blocked = execution.blocked if execution else block_reason
    risk_on = execution.warned if execution else warned
    transfers = getattr(execution,"transfers",None)
    transfer_adjustments = getattr(execution,"transfer_adjustments",{})
    conversions = getattr(execution,"conversions",{MERGER[0]:MERGER[1:]})
    factor = cfg.model in FACTORS
    if ranked is not None and (not factor or panel is None):
        raise ValueError("自定义排名需要明确的股票池和因子组合")
    reviews = {}
    if ranked is not None:
        reviews = ranked
    elif factor:
        reviews = (factors.rankings(cfg.model,cfg.scope) if panel is None
                   else factors.build(panel,cfg.model,cfg.scope))
    panel = panel or panel_for(cfg.model)
    price = getattr(panel,"price",lambda k,d:panel.stocks[k].get(d))
    days = [d for d in panel.days if cfg.start<=d<=cfg.end]
    if len(days)<2:
        raise ValueError("区间内至少需要两个交易日")
    benchmark0 = panel.bench[days[0]].c
    lots, pending, waiting = {}, [], {}
    closed,curve,log=[],[],[]
    record = log.append if keep_log else lambda _: None
    deferrals = {}
    cash = float(cfg.capital)
    receivables = {}
    top = 1.0
    fees = [0.]*4
    traded = 0.0
    counters = Counter({"g":0,"passed":0,"orders":0,"entries":0,"skipped":0,"deferred":0,
                        "capacity":0,"owned":0,"rights":0,"stale":0,"pending":0})
    if execution and execution.region=="hk":
        counters["lotFallback"]=0

    def quote(x,day,side,code,quantity):
        return (execution.costs(x,day,side,cfg,code=code,quantity=quantity)
                if execution else costs(x,day,side,cfg))

    def charge(x,line):
        nonlocal traded
        for j,amt in enumerate(line):
            fees[j]+=amt
        traded+=x
        return sum(line)

    def delay(i,d,code,cause,lot):
        if not keep_log:
            return
        # A long suspension can span thousands of sessions. Only merge
        # consecutive events of the same holding and cause in full-market
        # logs. Retain the exact session counts on both trade and ledger.
        previous = deferrals.get(code)
        if previous and previous[:3]==(i-1,lot.entry,cause):
            index,count = previous[3],previous[4]+1
            log[index][3] = f"{cause}（共 {count} 个交易日，至 {d}）"
        else:
            index,count = len(log),1
            record([d,code,"卖出顺延",cause,lot.signal])
        if execution:
            deferrals[code] = (i,lot.entry,cause,index,count)

    selected={}
    peak_weight={"weight":0.0,"date":"","code":""}
    if factor:
        counters.update({"reviews":0,"evaluated":0,"retained":0})
    for i,d in enumerate(days):
        if check and i%128==0:
            check()
        # Reuse only this session's immutable bars. The opening pass uses the
        # opening price and reference; closing marks remain in step 3.
        marks = {}
        # 1. Existing holdings roll forward. Missing sessions carry last known prices.
        for k,lot in list(lots.items()):
            # Only a dated continuation of the identical legal issue can
            # change the trading key. Keep lot.code as the original entry ID.
            if transfers and (move:=transfers.get(lot.symbol)) and d>=move[0]:
                successor = move[1]
                if successor in lots:
                    raise AssertionError("duplicate position on board transfer")
                lots[successor] = lots.pop(k)
                action = "转板换码" if k.startswith("08") else "代码变更"
                record([d,k,action,f"持仓转入 {successor}，延续原持仓成本",lot.signal])
                lot.symbol=k=successor
                counters["transfers"]+=1
            event = execution.cash_exit(lot.symbol,lot.entry,d) if execution else None
            if event:
                # A compulsory cancellation is not an exchange sale. Recognize
                # the claim now but keep its value out of the buying budget.
                lot.due,lot.reason=d,"私有化注销"
                closed.append(lot.row(d,i,event.amount))
                receivables[k]=(event.payment,closed[-1]["value"],lot.signal)
                del lots[k]
                counters["cancelledShares"]+=1
                record([d,k,"私有化注销",f"每股 {event.amount:g} 港元，预计 {event.payment} 收盘结算",lot.signal])
                continue
            converted=False
            conversion = conversions.get(lot.symbol)
            if conversion and d>=conversion[0]:
                _,target,ratio = conversion
                lot.symbol=target
                lot.qty*=ratio
                lot.last/=ratio
                lot.due=lot.due or d
                lot.reason="换股上市"
                counters["mergers"]+=1
                record([d,k,"换股",f"按 {ratio:g} 转入 {target}",lot.signal])
                converted=True
            unpriced = execution and execution.write_off(lot.symbol,lot.entry,d)
            if unpriced or (k==DELIST[0] and d>=DELIST[1]):
                lot.due=lot.due or d
                lot.reason="摘牌计零"
                closed.append(lot.row(d,i,0.0))
                del lots[k]
                counters["writtenOff"]+=1
                if unpriced:
                    counters["unpricedExits"]+=1
                note = "已确认摘牌，对价未核实，按零估值" if unpriced else "摘牌后按零估值"
                record([d,k,"核销",note,lot.signal])
                continue
            b=marks[lot.symbol]=price(lot.symbol,d)
            adjust = b.adjust if b else 1.
            if b and transfer_adjustments and lot.code!=lot.symbol:
                # The gap and the first bar cover the same event. Apply once.
                adjust = transfer_adjustments.get((lot.symbol,d),adjust)
            if b and adjust!=1.0 and not converted:
                # A synthetic total-return approximation; no explicit dividend or rights data.
                lot.qty*=adjust
                lot.last/=adjust
                lot.ex+=1
                counters["rights"]+=1
                record([d,k,"调整",f"参考价折算 × {adjust:.6f}",lot.signal])
            if not lot.due and risk_on(lot.symbol,d):
                lot.due=d
                lot.reason=execution.exit_reason(lot.symbol,d) if execution else "风险警示"
            if lot.due:
                cause=blocked(lot.symbol,d,b,"sell")
                if not cause:
                    if i<=lot.start:
                        raise AssertionError("T+1 violated")
                    value=round(b.o*lot.qty,2)
                    line=quote(value,d,"sell",lot.symbol,lot.qty)
                    # A penny holding can be worth less than the minimum fee.
                    # Do not spend unavailable cash or charge an unfilled order.
                    if value<=0:
                        cause="卖出金额不足一分"
                    elif cash+value+1e-7<sum(line):
                        cause="现金不足支付卖出费用"
                if cause:
                    lot.delays+=1
                    counters["deferred"]+=1
                    delay(i,d,k,cause,lot)
                else:
                    fee=charge(value,line)
                    cash=round(cash+value-fee,2)
                    closed.append(lot.row(d,i,b.o,fee))
                    del lots[k]
                    continue
            if b is None:
                counters["stale"]+=1

        # 2. One opening opportunity per prior close order. No replacement from lower ranks.
        for k,source,budget,origin in pending:
            b=marks[k] if k in marks else price(k,d)
            why=blocked(k,d,b,"buy")
            if not why and len(lots)>=cfg.slots:
                why="卖单顺延，仓位不足"
            if not why and (k in lots or any(x.symbol==k for x in lots.values())):
                why="已有持仓"
            units=0
            if not why:
                available=min(cash,budget)
                if execution:
                    units=execution.units(k,source.date,available,b.o,d,cfg,counts=counters)
                else:
                    units=shares_for(available,b.o,d,cfg)
            if not why and not units:
                why="不足一手"
            if why:
                record([d,k,"买单取消",why,source.date])
                counters["skipped"]+=1
                continue
            value=round(b.o*units,2)
            fee=charge(value,quote(value,d,"buy",k,units))
            cash=round(cash-value-fee,2)
            counters["entries"]+=1
            marks[k]=b
            lots[k]=Lot(k,k,source.date,d,i,b.o,units,units,round(value+fee,2),fee,b.o,
                        source.activity,source.score(cfg.flow),anchor=origin)
            if factor:
                lots[k].rank,lots[k].score=selected[k]
        if cash<-.001 or len(lots)>cfg.slots:
            raise AssertionError("negative cash or excess slots")

        # 3. Closing mark and next-open exit instructions. No same-day exit after entry.
        if d in reviews:
            selected={k:(rank,value) for rank,(k,value) in enumerate(reviews[d][:cfg.slots],1)}
            counters["reviews"]+=1
            counters["evaluated"]+=len(reviews[d])
            counters["retained"]+=sum(k in lots and not lots[k].due for k in selected)
        for k,lot in lots.items():
            b=marks[lot.symbol]
            if b:
                lot.last=b.c
            if not lot.due:
                if factor:
                    if d in reviews and k not in selected:
                        lot.due,lot.reason=d,"调出组合"
                elif b and b.signal(cfg.model)=="S":
                    lot.due,lot.reason=d,"S 信号"
                elif cfg.hold and i-lot.start+1>=cfg.hold:
                    lot.due,lot.reason=d,"到期"
        # Settle each line in cents, including fractional units from reference-price adjustments.
        value=round(sum(round(lot.last*lot.qty,2) for lot in lots.values()),2)
        for k,(payment,credit,signal) in list(receivables.items()):
            if d>=payment:
                cash=round(cash+credit,2)
                del receivables[k]
                record([d,k,"现金结算",f"按预计付款期限入账 {credit:,.2f} 港元",signal])
        outstanding=round(sum(item[1] for item in receivables.values()),2)
        equity=round(cash+value+outstanding,2)
        if factor and equity>0 and lots:
            biggest=max(lots.values(),key=lambda t:t.last*t.qty)
            weight=round(biggest.last*biggest.qty,2)/equity
            if weight>peak_weight["weight"]:
                peak_weight={"weight":weight,"date":d,"code":biggest.symbol}
        nav=equity/cfg.capital
        top=max(top,nav)
        curve.append([d,nav,panel.bench[d].c/benchmark0,nav/top-1,
                      value/equity if equity>0 else 0,len(lots),round(equity,2),round(cash,2)])

        # 4. Rank today. Slot budgets and rank are fixed before observing tomorrow.
        pending=[]
        free=cfg.slots-sum(not lot.due for lot in lots.values())
        if factor:
            signals=[(k,price(k,d),d) for k in selected] if d in reviews else []
            if any(bar is None for _,bar,_ in signals):
                raise ValueError("排名日缺少入选股票行情")
        else:
            g_count,signals=setups(panel,cfg,d,i,waiting)
            counters["g"]+=g_count
        for k,bar,origin in signals:
            counters["passed"]+=1
            if k in lots:
                counters["owned"]+=1
            elif len(pending)>=free:
                counters["capacity"]+=1
            else:
                pending.append((k,bar,equity/cfg.slots,origin))
        if d!=days[-1]:
            counters["orders"]+=len(pending)
        else:
            counters["pending"]=len(pending)

    opened=[lot.row(days[-1],len(days)-1,lot.last,realized=False) for lot in lots.values()]
    if counters["entries"]!=len(opened)+len(closed) or counters["orders"]!=counters["entries"]+counters["skipped"]:
        raise AssertionError("ledger mismatch")
    summary,monthly,yearly=describe(curve,closed,opened,counters,fees,traded)
    if outstanding:
        summary["receivable"]=outstanding
    if round(summary["realized"]+summary["floating"]+cfg.capital,2)!=curve[-1][6]:
        raise AssertionError("P&L does not reconcile")
    if factor:
        summary["peakWeight"]=peak_weight
        summary["reviews"]=[d for d in reviews if days[0]<=d<=days[-1]]
    return dict(settings=cfg.dump(),summary=summary,curve=curve,trades=closed,
                open=opened,log=log,monthly=monthly,yearly=yearly,
                next=[{"code":k,"signal":b.date,"budget":round(c,2),"anchor":a} for k,b,c,a in pending])
