"""Only a dated, same-issue change of ticker can carry a live position."""
from __future__ import annotations

from contextlib import closing
import sqlite3
import unittest

from research import breadth_hk_history as hk, breadth_store as cache, breadth_trading as trade
from research import breadth_history as quotes, breadth_hk_prices as prices, sina_daily


class BoardTransferTests(unittest.TestCase):
    def setUp(self):
        self.days = ["2021-01-29","2021-02-01","2021-02-02","2021-02-03","2021-02-04","2021-02-05"]
        self.old,self.new = "08111","01111"
        self.current = {self.new:["转板后","HK",1000,""]}
        self.history = dict(
            issues={self.old:71,self.new:71},
            listed={self.old:"2010-01-01",self.new:self.days[3]},removed={self.old:self.days[3]},
            lots={self.old:[["2018-11-30",200]],self.new:[[self.days[3],1000]]},
            archive={self.old:["复用旧名","GEM",None,""]},identities={})

    def test_issue_not_issuer_or_name(self):
        base,old,new = self.history,self.old,self.new
        self.assertEqual(hk.transfers(base),{old:(self.days[3],new)})
        for override in (dict(issues={old:71,new:70}),dict(issues={}),
                         dict(ambiguous=[old]),dict(conflicts={new:["2019-01-02"]}),
                         dict(listed={old:"2010-01-01",new:self.days[4]}),
                         dict(listed={**base["listed"],"02222":self.days[3]},
                              issues={**base["issues"],"02222":71})):
            self.assertEqual(hk.transfers(base|override),{})
        hk.transfer_names(base,self.current)
        self.assertEqual(base["archive"][old],["转板后","GEM",None,""])
        self.assertEqual(base["identities"]["transfers"],1)

    def test_transfer_patch_requires_verified_issue_and_excludes_later_ex_dates(self):
        roster = self.history
        self.assertFalse(quotes.prior_rates(roster))
        roster["issues"] = {self.old:11402,self.new:11402}
        links = quotes.prior_rates(roster)
        end = self.days[3]
        self.assertEqual(links,{self.old:(end,self.new)})
        with closing(sqlite3.connect(":memory:")) as db:
            db.execute("CREATE TABLE items(key TEXT PRIMARY KEY,body BLOB)")
            saved = dict(end=end,series="old tape",needsRates=True)
            for rates,valid,asof in [([["1900-01-01",.4],["2017-01-01",.5],[end,1.]],True,end),
                                     ([["2017-01-01",.5]],False,end),
                                     ([["1900-01-01",.4]],False,self.days[0]),([],False,end)]:
                failures = {}
                cache.save(db,"q"+self.old,saved)
                cache.save(db,"q"+self.new,dict(end=asof,series="different tape",rates=rates))
                quotes.complete_migrations(db,roster,links,failures,end)
                value = cache.read(db,"q"+self.old)
                if valid:
                    self.assertFalse(failures)
                    self.assertEqual(value,dict(end=end,series="old tape",rates=rates[:2],rateSource=self.new))
                else:
                    self.assertIn("q"+self.old,failures)
                    self.assertIsNone(value)
        roster["ambiguous"] = [self.new]
        self.assertFalse(quotes.prior_rates(roster))

    def test_chained_migration_resolves_newest_first_and_drops_unverified_checkpoint(self):
        with closing(sqlite3.connect(":memory:")) as db:
            db.execute("CREATE TABLE items(key TEXT PRIMARY KEY,body BLOB)")
            symbols = [self.old,self.new,"03333"]
            roster = dict(issues=dict.fromkeys(symbols,11402),
                          listed=dict(zip(symbols,("2010-01-01","2018-01-02","2020-01-02"))),
                          removed={self.old:"2018-01-02",self.new:"2020-01-02"})
            for code in symbols[:2]+["08888"]:
                cache.save(db,"q"+code,dict(end=self.days[-1],series="cached",needsRates=True))
            rates = [["1900-01-01",.5],["2017-01-01",1.]]
            cache.save(db,"q03333",dict(end=self.days[-1],rates=rates))
            failures = {}
            quotes.complete_migrations(db,roster,quotes.prior_rates(roster),failures,self.days[-1])
            self.assertEqual(list(failures),["q08888"])
            self.assertIsNone(cache.read(db,"q08888"))
            self.assertEqual(cache.read(db,"q"+self.old)["rates"],rates)

    def test_legacy_counter_never_double_counts_subdivisions(self):
        roster = dict(listed={"08261":"2012-07-06"},issues={"08261":9615})
        def recover(rates):
            return quotes.migrated_rates("08261",roster,("2018-02-05","01659"),dict(rates=rates))
        rates = recover([["1900-01-01",1.]])
        self.assertEqual(recover(rates),rates)
        self.assertFalse(recover(rates[:2]))
        self.assertFalse(recover([rates[0],("2013-01-02",.25),("2014-01-02",1.)]))
        days = ["2015-05-22","2015-06-09","2016-05-16","2016-05-31"]
        rows = [(d,v,v,v,v,100) for d,v in zip(days,[2.72,1.72,1.27,.42])]
        bars = sina_daily.adjust(rows,rates,dict(days=days,through=days[-1]))
        self.assertEqual([b[5] for b in bars],[None,1.36,1.72,.318])

    def replay(self, sell=False, missing=False, pending=False, rates=None):
        d,old,new = self.days,self.old,self.new
        members = self.current|self.history["archive"]
        cal = dict(days=dict.fromkeys(d,100),signals=[d[0]],region="hk",through=d[-1])
        ranks = {d[2] if pending else d[0]:[(old,1.)]}
        if sell:
            ranks[d[2]] = []
        elif not missing and not pending:
            ranks[d[3]] = [(new,1.)]
            ranks[d[4]] = []
        with closing(sqlite3.connect(":memory:")) as db:
            db.execute("CREATE TABLE items(key TEXT PRIMARY KEY, body BLOB)")
            cache.save(db,"history",self.history)
            for code,times,value in ((old,d[:3],10),(new,d[4:] if sell else d[3:],11)):
                if code==new and missing:
                    continue
                rows = [[day,value,value,value,value,value,100,1000,None] for day in times]
                cache.put(db,"p"+code,cache.pack_stock(rows,cal,{}))
            if rates:
                cache.save(db,"q"+new,dict(end=d[-1],rates=rates))
                self.history["transferAdjustments"] = prices.transfer_adjustments(db,cal,self.history)
                cache.save(db,"history",self.history)
            plan = trade.Plan(d[0],d[-1],slots=1)
            return trade.execute(db,plan,"hk",cal,members,{(d[0],old):1e4},ranks,ranks,ranks,d[0])

    def test_held_ticker_rolls_before_writeoff_without_spurious_trade(self):
        result = self.replay()
        counts = result["summary"]["counts"]
        self.assertEqual([counts[k] for k in ("entries","retained","transfers")],[1,1,1])
        self.assertFalse(counts.get("writtenOff"))
        self.assertEqual(result["open"],[])
        row, = result["trades"]
        self.assertEqual((row["code"],row["symbol"],row["boardLot"]),(self.old,self.new,200))
        self.assertEqual((row["qty"],row["entryPrice"],row["price"]),(row["units"],10,11))
        self.assertEqual(row["exit"],self.days[-1])
        self.assertIn("转板换码",[line[2] for line in result["log"]])

    def test_ex_factor_is_applied_once_on_first_print_across_transfer_halt(self):
        base = [["1900-01-01",.5],[self.days[3],1.],[self.days[5],4.]]
        result = self.replay(sell=True,rates=base)
        row, = result["trades"]
        self.assertEqual((row["qty"],row["price"],row["exit"]),(2*row["units"],11,self.days[4]))
        self.assertEqual(result["summary"]["counts"]["rights"],1)
        # No factor before the old close -> no inference from the price move.
        row, = self.replay(sell=True,rates=base[1:])["trades"]
        self.assertEqual(row["qty"],row["units"])

    def test_pending_sale_survives_halt_on_transfer_date(self):
        row, = self.replay(sell=True)["trades"]
        self.assertEqual((row["due"],row["exit"],row["delays"]),(self.days[2],self.days[4],1))

    def test_transfer_without_successor_tape_carries_prior_mark(self):
        result = self.replay(missing=True)
        row, = result["open"]
        self.assertEqual((row["price"],result["marks"]["1"][self.old]),(10,self.days[2]))

    def test_unfilled_old_order_not_redirected_into_new_code(self):
        result = self.replay(pending=True)
        self.assertEqual(result["summary"]["counts"]["entries"],0)
        self.assertIn("已转板换码",[line[3] for line in result["log"]])

    def test_subsequent_true_delisting_still_writes_off_once(self):
        self.history["removed"][self.new] = self.days[-1]
        result = self.replay()
        counts = result["summary"]["counts"]
        self.assertEqual((counts["writtenOff"],counts["transfers"]),(1,1))
        self.assertEqual(result["trades"][0]["price"],0)
