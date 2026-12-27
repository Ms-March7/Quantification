"""Dated assumptions for mainland/Hong Kong equity trades. See docs/execution-history.md.

Rates are fractions of notional unless explicitly applied to RMB par value.
Match the four ledger buckets used by the fixed-pool simulator, without
changing its fee schedule. Fixed/minimum brokerage before liberalization
takes precedence over the modern ad valorem input.
"""
from __future__ import annotations

from bisect import bisect_right
from math import ceil

# First effective dates, including the switch from two-sided stamp duty to
# sell-side only on 2008-09-19. Early local schedules differ across exchanges.
CN_DUTY = (
    ("1991-10-10",.003),
    ("1997-05-12",.005),
    ("1998-06-12",.004),
    ("2001-11-16",.002),
    ("2005-01-23",.001),
    ("2007-05-30",.003),
    ("2008-04-24",.001),
    ("2023-08-28",.0005),
)

# Prior to the 2001 split, the two portions were a single transaction levy.
# The September 2001 to December 2005 interval includes compensation.
HK_LEVY = (
    ("1998-01-01",.00005),
    ("2001-09-01",.00007),
    ("2005-12-19",.00005),
    ("2006-12-01",.00004),
    ("2010-10-01",.00003),
    ("2014-11-01",.000027),
)


def _rate(table, day):
    return table[bisect_right(table,(day,1.))-1][1]


def _cents(value):
    return round(value+1e-10,2)


def _line(value,cfg,fees,tax,commission):
    return (_cents(max(cfg.minimum,value*commission/10000)),
            _cents(fees),_cents(tax),_cents(value*cfg.slip/10000))


def _cn_duty(day,side,code):
    if day>="2008-09-19" and side=="buy":
        return 0.
    if day<CN_DUTY[0][0]:
        if code.startswith("6"):
            return 0.
        return .003 if day>="1991-06-01" else .006
    return _rate(CN_DUTY,day)


def _cn_transfer(day,code,value,quantity):
    if day>="2022-04-29":
        return value*.00001
    if day>="2015-08-01":
        return value*(.000025 if code.startswith("920") else .00002)
    if not code.startswith("6"):
        # The Shenzhen portion was included in handling charges.
        return 0.
    # Approximate RMB 1 par per share. This is the investor-level Shanghai
    # charge, not just the registrar's share, and is not levied on notional.
    if quantity is None:
        raise ValueError("早期沪市过户费需要成交股数")
    if day<"2012-06-01":
        return max(1.,quantity*.001)
    return quantity*(.00075 if day<"2012-09-01" else .0006)


def cn_costs(value,day,side,cfg,*,code,quantity):
    if value<=0:
        return (0.,)*4
    commission = 35 if day<"2002-05-01" else cfg.commission
    return _line(value,cfg,_cn_transfer(day,code,value,quantity),
                 value*_cn_duty(day,side,code),commission)


def _hk_duty(value,day):
    # Use integer cents at the step boundary. 100,000.00 and 100,000.01
    # must not pay the same amount of stamp duty at a 0.1% rate.
    cents = round(value*100)
    if day<"2001-09-01":
        thousands = (cents+99999)//100000
        duty = thousands*(1.25 if day<"2000-04-07" else 1.125)
        return ceil(duty) if day>="1998-07-01" else duty
    bps = 13 if "2021-08-01"<=day<"2023-11-17" else 10
    return (cents*bps+999999)//1000000


def hk_costs(value,day,side,cfg):
    """Both sides. One simulated fill per order, with participant fees passed through."""
    if value<=0:
        return (0.,)*4
    if day<"2001-09-01":
        fees = _cents(value*.0001)
    else:
        fees = _cents(value*(.00005 if day<"2023-01-01" else .0000565))
        fees += _cents(value*_rate(HK_LEVY,day))
    if day<"2023-01-01":
        fees += .50
    if day>="2022-01-01":
        fees += _cents(value*.0000015)
    fees += (_cents(min(100.,max(2.,value*.00002))) if day<"2025-06-30"
             else _cents(value*.000042))
    commission = max(25,cfg.commission) if day<"2003-04-01" else cfg.commission
    return _line(value,cfg,fees,_hk_duty(value,day),commission)
