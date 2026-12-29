"""Build validated stock tapes from independently checkpointed daily sources."""
from __future__ import annotations

import math
import time
from collections import Counter

from . import (breadth_actions as actions, breadth_history as history, breadth_hk_prices as hk_prices,
               breadth_store as cache, sina_daily, sina_mainland, storage)


def supplemental(db,feed,end,members,report,stop):
    """K2 includes actual amount and corporate-action references on dates absent from Sohu."""
    prior = cache.read(db,"daily-cutoff")
    if prior and prior!=end:
        # The source supplies the complete tape in one response. Only the
        # mainland K2 input changes here, not the archived facts or live tape.
        with db:
            db.execute("DELETE FROM items WHERE key GLOB 'sina:*' AND key NOT IN ('sina:sh000001','sina:sh000300')")
    with db:
        cache.save(db,"daily-cutoff",end)
    stored = {k for k, in db.execute("SELECT key FROM items WHERE key GLOB 'sina:*'")}
    tasks = ["sina:"+sina_mainland.symbol(x) for x in sorted(members,key=lambda x:x[::-1])]
    jobs = [k for k in tasks if k not in stored]
    def notify(done,errors):
        report(len(tasks)-len(jobs)+done,len(tasks),errors)
    return history.batch(db,jobs,lambda key:sina_mainland.download(feed,key[5:]),notify,stop)


def valid_price(o,c,h,l):
    return (0<l<=min(o,c)<=max(o,c)<=h<1_000_000 and math.isfinite(o+c+h+l))


def valid_amount(v,amount,l,h):
    # Price x volume vs. traded value. Never let a unit mismatch become
    # 100x more liquidity, or an overflow on the old tape become a trade.
    return (amount if amount>0 and v>0 and l-.03<=amount*100/v<=h+.03 else 0.)


def previous_close(price,change,percent,stats):
    """Identify swapped monetary/percentage columns by their return identity.
    A few early Beijing records report the fields in the opposite order.
    """
    rate = float(str(percent).rstrip("%"))
    ref = round(price-change,2)
    if ref>0 and abs((price/ref-1)*100-rate)<=.015:
        return ref
    reverse = round(price-rate,2)
    if reverse>0 and abs((price/reverse-1)*100-change)<=.006:
        stats["swapped"] += 1
        return reverse
    # Some early quotes truncate a fractional-cent price difference. Require
    # the independently published rate to imply the same reference to 0.5 cent.
    if ref>0 and price>=1 and rate>-100 and abs(price/(1+rate/100)-ref)<=.00501:
        stats["roundedReference"] += 1
        return ref
    # If neither relationship holds, this record cannot establish an ex-price.
    return None


def vendor(rows,first,until,days,stats):
    found = {}
    for row in rows:
        day = row[0]
        if not first<=day<until or day not in days:
            continue
        try:
            o,c,diff,l,h,v,a = (float(str(row[i]).replace(",","")) for i in (1,2,3,5,6,7,8))
            if not valid_price(o,c,h,l) or not 0<v<1e12:
                stats["invalid"] += 1
                continue
            ref = previous_close(c,diff,row[4],stats)
            if not ref or not 0<ref<1_000_000:
                stats["invalid"] += 1
                continue
        except (ValueError,IndexError,TypeError,OverflowError):
            stats["invalid"] += 1
            continue
        try:
            turn = float(str(row[9]).rstrip("%"))
        except (TypeError,ValueError,IndexError):
            turn = None
        if turn is not None and not 0<=turn<=200:
            turn = None
        amount = valid_amount(v,a,l,h)
        if not amount:
            # An index can occupy a stock's numeric code during a suspension.
            # Its volume, notional and point level do not form a stock trade.
            stats["badNotional"] += 1
            continue
        found[day] = [day,o,c,h,l,ref,v,amount,turn]
    return found


# Effective dates from the Shanghai equity change records. IPOs and mixed
# placements are omitted. Do not infer a split from a price drop on its own.
SHANGHAI_UNITS = {
    "1991-02-26":{"600653":10},
    "1991-03-11":{"600601":5},
    "1991-08-26":{"600651":5},
    "1992-12-01":{"600602":100,"600652":10,"600653":10},
    "1992-12-10":{f"600{suffix}":10 for suffix in
                  (601,*range(603,619),*range(620,624),651,654,655,656)},
    "1993-04-07":{"600619":10},
}


def old_notional(code,day,row,source,stats):
    """K2 prices are in the old units but volume sometimes uses the new ones."""
    if not source or day>="1993-04-07" or not code:
        return
    scale = 100 if code=="600654" and day<"1992-06-04" else next(
        (n[code] for d,n in reversed(SHANGHAI_UNITS.items()) if d>day and code in n),None)
    if not scale or not source[7] or abs(source[2]*scale-row[2])>.00501*scale:
        return
    # Take both quantity and notional from the same transaction tape.
    # Some early K2 rows use close times volume even when prices varied.
    v = source[6]/scale
    amount = valid_amount(v,source[7],row[4],row[3])
    if amount and abs(v*100-round(v*100))<1e-6:
        row[6:9] = [v,amount,None]
        stats["verifiedVolume"] += 1


def restore_old_scale(code,prices,stats):
    """The late quote switches units only on the published split date.

    Restore original share prices only with the ex-day reference and an
    independent pre-split close in the corresponding denomination. Total
    consideration is invariant. A feed that has fixed its units passes through.
    """
    cut = {"600656":"1992-12-10"}.get(code)
    if not cut or cut not in prices:
        return
    ratio = SHANGHAI_UNITS[cut][code]
    prior = sorted(k for k in prices if k<cut)
    ref = prices[cut][5]
    if not prior or not ref or abs(prices[prior[-1]][2]*ratio-ref)>.00501:
        return
    for d in prior:
        row = prices[d]
        for j in range(1,6):
            if row[j]:
                row[j] = round(row[j]*ratio,3)
        row[6] /= ratio
        row[8] = None
    stats["restoredUnits"] += len(prior)


def historical_reference(code,previous,bar,stats):
    day,opening,close,_,_,ref = bar[:6]
    ratio = SHANGHAI_UNITS.get(day,{}).get(code)
    if not ratio or not previous:
        return ref
    expected = round(previous/ratio,3)
    if (expected>0 and (not ref or abs(ref-previous)<.00501) and
            .5<opening/expected<1.5 and .5<close/expected<1.5):
        stats["verifiedUnits"] += 1
        return expected
    return ref


def mainland(rows,other,first,until,days,stats,boundary=None,*,code=None):
    prices = vendor(rows,first,until,days,stats)
    stats["source"] += len(prices)
    last = None
    if boundary is not None:
        # Preserve the last validated close when an ex-date is the first
        # session of an increment. Cross-check with an overlapping raw bar.
        d,_,close = boundary[:3]
        overlap = vendor(rows,d,d+"~",days,Counter()).get(d)
        if overlap and abs(overlap[2]-close)>.005:
            raise ValueError("增量行情前收盘与旧数据不符")
        last = d,close,overlap[2] if overlap else None
    for day,o,c,h,l,ref,shares,amount in other:
        if boundary is not None and day==boundary[0] and abs(c-boundary[2])<=.005:
            last = day,c,boundary[2]
        if not first<=day<until or day not in days:
            continue
        if (not valid_price(o,c,h,l) or not 0<shares<1e14
                or (ref is not None and not 0<ref<1_000_000)):
            stats["invalidOther"] += 1
            continue
        v = shares/100
        amt = valid_amount(v,amount/10000,l,h)
        primary = prices.get(day)
        turn = None
        if primary is None:
            stats["supplement"] += 1
        else:
            if abs(primary[2]-c)>.005 or abs(primary[1]-o)>.005:
                stats["different"] += 1
            if abs(primary[6]-v)<=max(1,v*.005):
                turn = primary[8]
                if not amt and primary[7]:
                    amt = valid_amount(v,primary[7],l,h)
                # A regular incremental day uses the published Sohu bar. Use
                # exactly those same figures in a full rebuild when the other
                # source agrees within the feeds' reporting precision.
                if (primary[1:5]==[o,c,h,l] and abs(primary[6]-v)<=1.00001 and
                        amt and abs(primary[7]-amt)<=max(.02,amt*1e-6)):
                    v,amt = primary[6:8]
                    stats["canonical"] += 1
            if ((code,day) in (("600654","1992-06-04"),("600652","1991-09-02")) and
                    last and ref==last[1] and primary[5] and abs(c-10*primary[2])<=.051 and
                    abs(o-10*primary[1])<=.051 and .5<c/(10*primary[5])<1.5):
                # Split alongside a placement. Reuse the second provider's
                # published reference in the new denomination, not the old close.
                ref = round(10*primary[5],3)
                stats["publishedUnits"] += 1
            # Some older K2 series do not flag an ex-date. Only supplement
            # if today's close and the previous raw close match independently.
            if last and abs(primary[2]-c)<=.005 and (not ref or ref==last[1]):
                if last[2] and abs(last[2]-last[1])<=.005 and abs(primary[5]-last[1])>.005:
                    ref = primary[5]
                    stats["reference"] += 1
                elif (last[2] and abs(primary[5]-last[2])<=.005 and
                      any(abs(last[1]-last[2]*n)<=.005 for n in (10,100)) and
                      .5<c/primary[5]<1.5):
                    # The two series return to the same denomination today.
                    # Accept the change of units only with a matching second
                    # price, previous raw observation and published daily rate.
                    ref = primary[5]
                    stats["denomination"] += 1
        last = day,c,primary[2] if primary else None
        prices[day] = [day,o,c,h,l,ref,v,amt,turn]
        if day<"1993-04-07":
            old_notional(code,day,prices[day],primary,stats)
    restore_old_scale(code,prices,stats)
    out = []
    for d,r in sorted(prices.items()):
        if code and out and d<="1993-04-07":
            r[5] = historical_reference(code,out[-1][2],r,stats)
        if not r[5] and out:
            # An unverified adjustment in the middle of a position must not
            # introduce a cash flow. Use the last raw mark and record the gap.
            r[5] = out[-1][2]
            stats["unverifiedRef"] += 1
        stats["noAmount"] += int(not r[7])
        stats["noTurn"] += int(r[8] is None)
        out.append(r)
    return out


def tape(code,cal,history,quote,supplement,boundary=None,*,actions_by_date=()):
    first = history.get("listed",{}).get(code,"")
    until = history.get("removed",{}).get(code,"9999-12-31")
    if quote and quote.get("delta"):
        first = max(first,quote["delta"]+"~")
    stats = Counter()
    if quote and quote.get("end")!=cal["through"]:
        raise ValueError("行情日期与本次同步不符")
    if cal["region"]=="hk":
        if not quote or not quote.get("series"):
            return [],stats
        if quote.get("needsRates") or not quote.get("rates"):
            stats["missingRates"] += 1
            return [],stats
        rows = sina_daily.series(quote["series"].encode("ascii"),code)
        rows = [r for r in rows if first<=r[0]<until]
        values = hk_prices.reconcile(code,rows,quote["rates"],cal,history,supplement,stats)
        if values and quote.get("rateSource"):
            stats["transferredRates"] += 1
    else:
        other = (sina_mainland.series(supplement.encode("ascii"),sina_mainland.symbol(code))
                 if supplement else [])
        values = mainland((quote or {}).get("rows",[]),other,first,until,cal["days"],stats,boundary,code=code)
        actions.reconcile(values,actions_by_date,stats,boundary)
    if values:
        stats["sessions"] = len(values)
    return values,stats


def pending_actions(db,inputs,previous,cal,roster,checked,stop=lambda:False):
    """Check stale ex-prices on a first build, a full retry and a delta alike.

    Read the small distribution index first. Only decode the original prices
    if a confirmed payment has no corresponding independent change.
    """
    unresolved = []
    suffix,group = None,{}
    for code in sorted(checked,key=lambda k:(k[-2:],k)):
        if stop():
            raise InterruptedError
        if suffix!=code[-2:]:
            suffix = code[-2:]
            group = cache.read(db,"g"+suffix) or {}
        item = group.get(code,())
        events = item[3].get("events",()) if len(item)==4 else ()
        if not events:
            continue
        listed = roster.get("listed",{}).get(code,"")
        until = min(cal["through"],roster.get("removed",{}).get(code,cal["through"]))
        ex = cache.read(inputs,"ex:"+code) or {}
        known = {d for d,_ in ex.get("changes",())}
        gaps = list(actions.unmatched(code,events,known,listed,until))
        if not gaps:
            continue
        quote = cache.read(db,"q"+code)
        prior = None
        if quote and quote.get("delta"):
            tail = cache.read(previous,"tail:"+code) if previous is not None else None
            if not tail:
                raise ValueError("缺少上期行情边界")
            prior = tail[-1]
            if not any(prior[0]<e[0] for e in gaps):
                continue
        source = cache.read(inputs,"sina:"+sina_mainland.symbol(code))
        # An ex-price that differs from the previous close is evidence even
        # if the independent series is late. Test it before applying any
        # partial adjustment for multiple distributions during a halt.
        bars,_ = tape(code,cal,roster,quote,source,prior)
        for bar in bars:
            if prior and (not bar[5] or abs(bar[5]-prior[2])<=.005):
                if any(prior[0]<d<=bar[0] and
                       math.floor((prior[2]-cash)/(1+units/10)*100+.5000001)!=round(prior[2]*100)
                       for d,units,cash in gaps):
                    unresolved.append(code)
                    break
            prior = bar
    return unresolved


def capital_changes(rows,tail=None):
    """Only a jump in the ex-price reference can signal a unit change here.
    A large movement in the traded close is never by itself a corporate action.
    """
    changes = []
    prior = tail[-1][2] if tail else None
    for d,_,price,_,_,ref,*_ in rows:
        if prior and ref and (prior/ref>=1.15 or prior/ref<=.85):
            changes.append([d,round(prior-ref,5)])
        prior = price
    return changes


def compact(db,inputs,cal,members,roster,report,stop,previous=None):
    """Write in small commits. Failed symbols do not erase successful signals."""
    known = {k[6:] for k, in db.execute("SELECT key FROM items WHERE key GLOB 'audit:[0-9]*'")}
    queue = sorted(members.keys()-known)
    old = cache.read(previous,"calendar") if previous is not None else None
    reusable = history.same_tapes(previous,old,cal,roster) if queue else set()
    windows = cache.windows(cal)
    now = time.monotonic()
    for i,code in enumerate(queue):
        if stop():
            db.commit()
            raise InterruptedError
        if cal["region"]=="cn":
            source = cache.read(inputs,"sina:"+sina_mainland.symbol(code))
        else:
            source = cache.read(inputs,hk_prices.RAW+code) if code in hk_prices.ISSUES else None
        quote = cache.read(db,"q"+code)
        tail = None
        if quote and quote.get("delta"):
            if not old or quote["delta"]!=old["through"]:
                raise ValueError("增量行情的基准版本不匹配")
            tail = cache.read(previous,"tail:"+code)
            if not tail:
                raise ValueError("缺少上期行情边界")
        ex = cache.read(inputs,"ex:"+code) if cal["region"]=="cn" else None
        rows,stats = tape(code,cal,roster,quote,source,tail[-1] if tail else None,
                          actions_by_date=(ex or {}).get("changes",()))
        if cal["region"]=="cn":
            changes = (cache.read(previous,"change:"+code) or []) if tail else []
            changes.extend(capital_changes(rows,tail))
            if changes:
                cache.save(db,"change:"+code,changes)
        if tail:
            blob = previous.execute("SELECT body FROM items WHERE key=?",("p"+code,)).fetchone()[0]
            if rows and not rows[0][5]:
                rows[0][5] = tail[-1][2]
                stats["unverifiedRef"] += 1
            cache.put(db,"p"+code,cache.extend_stock(blob,old,tail,rows,cal,windows))
            stats.update(cache.read(previous,"audit:"+code) or {})
            stats["reused"] = 1
            rows = tail+rows
        elif rows:
            cache.put(db,"p"+code,cache.pack_stock(rows,cal,windows))
        elif code in reusable:
            # Newly delisted or suspended securities may disappear altogether
            # from the provider. Their past must not vanish with the response.
            hit = previous.execute("SELECT body FROM items WHERE key=?",("p"+code,)).fetchone()
            if hit:
                cache.put(db,"p"+code,cache.retain_stock(hit[0],old,cal))
                stats.update(cache.read(previous,"audit:"+code) or {})
                if cal["region"]=="hk" and quote and quote.get("closed"):
                    stats["closedListing"] = 1
                else:
                    stats["preserved"] = 1
                if cal["region"]=="cn":
                    for prefix in ("tail:","change:"):
                        saved = cache.read(previous,prefix+code)
                        if saved:
                            cache.save(db,prefix+code,saved)
        if cal["region"]=="cn":
            end = min(cal["through"],roster.get("removed",{}).get(code,cal["through"]))
            # Count unique securities whose independent series reaches this
            # generation. A reused tail may already carry an earlier flag.
            stats["exReviewed"] = int(bool(ex and ex.get("through","")>=end))
        if rows and cal["region"]=="cn":
            cache.save(db,"tail:"+code,rows[-320:])
        cache.save(db,"audit:"+code,dict(stats))
        if (i+1)%16==0 or time.monotonic()-now>4:
            storage.check_space(4*storage.MIB)
            db.commit()
            report(len(members)-len(queue)+i+1,len(members))
            now = time.monotonic()
    db.commit()
    report(len(members),len(members))
    summary = Counter()
    for k,body in db.execute("SELECT key,body FROM items WHERE key GLOB 'audit:[0-9]*'"):
        summary.update(cache.unpack(body))
    return dict(summary)
