"""Optional accelerated replay over the same monthly columns as the interactive screen.

The stdlib path in breadth is the reference. This path never reclassifies future
returns as tradability checks or fills in missing observations. Numerical tests
compare the rankings, all ledger entries, exclusion counts and diagnostics.
"""
from __future__ import annotations

from math import ceil, fsum, sqrt

from . import blend, breadth_months as monthly, breadth_store as cache, factor_lab
from .breadth_filings import temporary

try:
    import numpy as np
except ImportError:  # All functionality is also available with only Python.
    np = None


def rounded(values):
    # np.round rounds a scaled intermediate. Repair the ambiguous cases with
    # Python's decimal rounding to preserve the reference 12-place tie rule.
    scaled = values*1e12
    scale = np.abs(scaled)
    result = np.rint(scaled)
    near = .5-np.abs(scaled-result) <= 2*np.finfo(float).eps*scale
    result /= 1e12
    if near.any():
        result[near] = [round(x,12) for x in values[near].tolist()]
    return result


def centered(values,ascending=None):
    """Centred midranks in source order. An available ascending permutation avoids sorting twice."""
    indices = np.argsort(values,kind="stable") if ascending is None else ascending
    ordered = values[indices]
    n = len(indices)
    breaks = np.flatnonzero(ordered[1:]!=ordered[:-1])+1
    bounds = np.empty(len(breaks)+2,dtype=np.int64)
    bounds[0],bounds[1:-1],bounds[-1] = 0,breaks,n
    out = np.empty(n,dtype=float)
    out[indices] = np.repeat((bounds[1:]+bounds[:-1]-n)/2,np.diff(bounds))
    return out


def composite(points,weights):
    # Scores are non-negative percentiles and weights are positive, so there
    # is no cancellation. At 10 decimal places scaled scores fit exactly in
    # 53 bits after rounding. Recheck any possible rounding boundary with the
    # reference implementation, including error in the intermediate sum.
    terms = [points[k]*w for k,w in weights.items()]
    total = sum(weights.values())
    scaled = sum(terms)/total*1e10
    nearest = np.rint(scaled)
    margin = (len(terms)+4)*np.finfo(float).eps*1e12
    borderline = np.flatnonzero(.5-np.abs(scaled-nearest)<=margin)
    nearest /= 1e10
    for i in borderline:
        nearest[i] = round(fsum(t[i] for t in terms)/total,10)
    return nearest


def correlation(scores,mask,returns,order):
    if len(returns)<factor_lab.MIN_STOCKS:
        return None
    # Rerank only the valid pairs. Removing endpoints from the existing
    # permutation preserves order, but ties must get their new average rank.
    if len(scores)==len(returns):
        x = centered(scores,order[::-1])
    else:
        positions = np.cumsum(mask)-1
        subset = order[mask[order]]
        x = centered(scores[mask],positions[subset[::-1]])
    xx,yy = float(x@x),float(returns@returns)
    return max(-1.,min(1.,float(x@returns)/sqrt(xx*yy))) if xx and yy else None


def diagnostics(day,window,points,forward,blocked,blend_order=None):
    raw = np.isfinite(forward)
    valid = raw & ~blocked
    raw_rank = centered(rounded(forward[raw]))
    ranks = centered(rounded(forward[valid])) if (blocked & raw).any() else raw_rank
    n = len(forward)
    observed = np.where(valid,forward,0.)
    result = {}
    for key,values in points.items():
        order = blend_order if key=="blend" and blend_order is not None else np.argsort(-values,kind="stable")
        means = (factor_lab.grouped_returns(values[order],observed[order].tolist(),valid[order].tolist())
                 if len(ranks)>=factor_lab.MIN_STOCKS else [])
        ic = correlation(values,valid,ranks,order) if means else None
        raw_ic = ic if ic is not None and ranks is raw_rank else correlation(values,raw,raw_rank,order)
        if ic is None:
            means = []
        result[key] = dict(date=day,entry=window[0],exit=window[-1],count=n,n=len(ranks),
                           noQuote=n-len(raw_rank),blocked=len(raw_rank)-len(ranks),
                           ic=ic,rawIc=raw_ic,groups=means,spread=means[0]-means[-1] if means else None)
    return result


class Replay:
    def __init__(self,db,codes,members,p):
        from .breadth import board
        self.db,self.codes,self.p = db,codes,p
        self.market = p["pool"]
        self.board = np.array([p["board"]=="all" or board(k,members[k])==p["board"] for k in codes],bool)
        if self.market=="hk":
            self.excluded = np.array([temporary(k,members[k][0]) for k in codes],bool)
            self.missing_lot = np.array([not members[k][2] for k in codes],bool)
        self.money = {k:w for k,w in p["weights"].items() if k not in blend.PRICE}
        self.price = {k:w for k,w in p["weights"].items() if k in blend.PRICE}
        self.fields = monthly.FINANCE[self.market]
        self.columns = len(self.fields)
        self.layout = np.dtype([("index","<u2"),("flags","u1"),("values","<f8",len(monthly.PRICE))])
        self.finance = np.dtype([("index","<u2"),("revised","<u2"),("earlier","<u2"),
                                 ("values","<f8",self.columns),("errors","u1",self.columns)])
        if self.money:
            spec = cache.read(db,"schema:"+p["basis"])
            if not spec or list(self.fields)!=spec["keys"]:
                raise ValueError("请更新全市场历史索引")
            self.labels = [s or "缺少有效数据" for s in spec["errors"]]+["缺当日估值"]

    def load(self,mode,day,layout,fmt):
        if layout.itemsize!=fmt.size:
            raise ValueError("月度记录布局不匹配")
        raw = monthly.block(self.db,mode,day,fmt,len(self.codes))
        data = np.frombuffer(raw,dtype=layout)
        i = data["index"]
        if len(i) and (i.max()>=len(self.codes) or len(np.unique(i))!=len(i)):
            raise ValueError("月度证券索引有误")
        return data

    def accounts(self,data,day):
        finance = self.load(self.p["basis"],day,self.finance,monthly.ACCOUNT[self.market])
        # Some days have no row for suspended securities. Join by the numeric
        # security id, never by the order of rows in the compressed block.
        positions = np.full(len(self.codes),-1,dtype=np.int32)
        positions[finance["index"]] = np.arange(len(finance))
        indices = positions[data["index"]]
        valid = indices>=0
        values,errors = {},{}
        revised = np.zeros(len(data),bool)
        earlier = np.zeros(len(data),bool)
        records = finance[indices[valid]]
        mask = 0
        for k in self.money:
            j = self.fields.index(k)
            mask |= 1<<j
            out = np.full(len(data),np.nan)
            err = np.zeros(len(data),np.uint8)
            out[valid] = records["values"][:,j]
            err[valid] = records["errors"][:,j]
            if self.market=="hk" and self.p["timing"]=="exact":
                stale = np.zeros(len(data),bool)
                stale[valid] = (records["earlier"] & (1<<j))!=0
                out[stale] = np.nan
                err[stale] = len(self.labels)-1
            values[k],errors[k] = out,err
        revised[valid] = (records["revised"]&mask)!=0
        earlier[valid] = (records["earlier"]&mask)!=0
        return values,errors,revised,earlier

    def period(self,day,window,compact):
        data = self.load("price",day,self.layout,monthly.TAPE)
        ids = data["index"]
        if len(ids)>1 and (ids[1:]<ids[:-1]).any():
            data = data[np.argsort(ids)]
        data = data[self.board[data["index"]]]
        ids,flags,values = data["index"],data["flags"],data["values"]
        price,amount,forward = values[:,0],values[:,1],values[:,2]
        keep = np.ones(len(ids),bool)
        reasons = {}
        def drop(mask,label):
            removed = keep & mask
            count = int(removed.sum())
            if count:
                reasons[label] = reasons.get(label,0)+count
                keep[removed] = False
        if self.market=="hk":
            drop(self.excluded[ids],"临时柜台或股权")
            drop((flags&8)!=0,"尚未上市")
            drop((flags&32)!=0,"发行身份不一致")
            if self.p.get("lotMode")=="dated":
                drop((flags&16)==0,"缺历史手数")
            else:
                drop(self.missing_lot[ids] & ((flags&16)==0),"缺每手股数")
        drop((flags&4)!=0,"风险警示或退市整理")
        drop((flags&1)==0,"日线未取得")
        drop(~np.isfinite(price) | (price<=0),"当日缺有效日线")
        drop(~np.isfinite(amount) | (amount<=0) | (amount<self.p["liquidity"]),"成交规模不足")
        eligible = int(keep.sum())
        columns = {}
        revised = earlier = np.zeros(len(ids),bool)
        if self.money:
            columns,errors,revised,earlier = self.accounts(data,day)
        for k in self.p["weights"]:
            if k in self.price:
                j = monthly.PRICE.index(k if k!="quietvol" else "relvol")
                columns[k] = values[:,j]
                drop(~np.isfinite(columns[k]),"缺量价窗口")
            else:
                lost = keep & ~np.isfinite(columns[k])
                if lost.any():
                    for reason in np.unique(errors[k][lost]):
                        drop(lost & (errors[k]==reason),self.labels[reason])
        n = int(keep.sum())
        slots = self.p["slots"]
        required = max(slots+1,ceil(eligible*self.p["coverage"]/100))
        points = {}
        for k in self.p["weights"]:
            r = centered(rounded(columns[k][keep]))
            pct = (r+(n-1)*.5)/(n-1) if n>1 else np.full(n,.5)
            points[k] = 100*(1-pct if blend.CATALOG[k]["low"] else pct)
        scores = composite(points,self.p["weights"])
        order = np.argsort(-scores,kind="stable")
        selected = ids[keep]
        flat = bool(n>1 and scores[order[0]]==scores[order[-1]])
        valid = n>=required and not flat
        ranking = selected[order].tolist()
        amounts = amount[keep]
        liquidity = {}
        def top(score,rank=None):
            if not valid:
                return []
            if rank is None:
                rank = np.argsort(-score,kind="stable")
                if score[rank[0]]==score[rank[-1]]:
                    return []
            items = []
            for j in rank[:slots]:
                k = self.codes[selected[j]]
                items.append((k,float(score[j])))
                liquidity[day,k] = float(amounts[j])
            return items
        chosen = top(scores,order)
        control,fundamental = [],[]
        if valid and self.money and self.price:
            control = top(composite(points,self.price))
            fundamental = top(composite(points,self.money))
        diag = {}
        if valid and len(window)==21:
            diag = diagnostics(day,window,dict(blend=scores,**points),forward[keep],(flags[keep]&2)!=0,order)
        row = dict(date=day,total=len(ids),eligible=eligible,required=required,n=n,valid=valid,flat=flat,
                   adjusted=int(revised[keep].sum()),earlier=int(earlier[keep].sum()),reasons=reasons,
                   codes=[k for k,_ in chosen],control=[k for k,_ in control],next=window[0] if window else None,
                   ranking=ranking if compact else [self.codes[j] for j in ranking],ic=diag.get("blend",{}).get("ic"))
        return row,chosen,control,fundamental,liquidity,diag
