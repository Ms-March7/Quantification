"""Exercise the offline market checks with two synthetic, in-memory markets."""
from contextlib import redirect_stdout
from datetime import date, timedelta
from io import StringIO
import sqlite3
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from research import breadth, breadth_months as months, breadth_store as cache
from tools import check_market_replay as check


class MarketReplayAudit(unittest.TestCase):
    def market(self,region="cn",length=500):
        self.region = region
        self.db = db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("CREATE TABLE items(key TEXT PRIMARY KEY,body BLOB NOT NULL) WITHOUT ROWID")
        dates = (date(2020,1,1)+timedelta(days=n) for n in range(length))
        days = [d.isoformat() for d in dates if d.weekday()<5]
        signals = list({d[:7]:d for d in days}.values())
        self.cal = cal = dict(region=region,format=2,days=dict.fromkeys(days,100),
                              signals=signals,through=days[-1])
        codes = [str(600001+i) if region=="cn" else f"{41+i:05d}" for i in range(12)]
        members = {k:["样本","SH" if region=="cn" else "HK",100,""] for k in codes}
        current = dict(members)
        hist = dict(archive={},listed=dict.fromkeys(codes,"2000-01-01"),conflicts=[])
        if region=="hk":
            hist.update(archive={codes[-1]:current.pop(codes[-1])},removed={codes[-1]:signals[3]},
                        conflicts={codes[1]:[signals[2]]},lots={k:[[signals[1],100]] for k in codes})
        self.status = status = dict(ready=True,region=region,version=2,format=2,fetched="test",
            through=days[-1],signals=signals,total=len(current),counts={"p":len(codes)},
            coverage={"traded":len(current)})
        for key,value in (("members",current),("history",hist),("calendar",cal),("status",status)):
            cache.save(db,key,value)
        windows = cache.windows(cal)
        for i,k in enumerate(codes):
            rows = []
            previous = 10.
            for j,d in enumerate(days):
                if d>=hist.get("removed",{}).get(k,"9999"):
                    break
                p = round(10+(i+1)*j*.01,2)
                rows.append([d,p,p,p,p,previous,100000,p*1000,1.])
                previous = p
            cache.put(db,"p"+k,cache.pack_stock(rows,cal,windows))
        with patch.object(cache.storage,"check_space"):
            months.build(db,cal,members,current,hist,lambda *_:None,lambda:False)
        db.commit()

    def audit(self):
        # Each API owns and closes its connection. Back up only the tiny
        # synthetic DB into a fresh memory connection, never open a local file.
        def snapshot(region):
            self.assertEqual(self.region,region)
            conn = sqlite3.connect(":memory:")
            self.db.backup(conn)
            return conn

        files = {self.region:SimpleNamespace(is_file=lambda:True)}
        with patch.object(cache,"connect",snapshot),patch.object(cache,"FILES",files),redirect_stdout(StringIO()):
            check.audit(self.region)

    def test_once_per_region_even_with_multiple_presets(self):
        self.market()
        with patch.object(cache,"stock_data",wraps=cache.stock_data) as decode:
            self.audit()
        self.assertEqual(decode.call_count,self.status["counts"]["p"])

    def test_financial_check_detects_a_spurious_numeric_value(self):
        self.market(length=120)
        day = self.cal["through"]
        fmt = months.ACCOUNT["cn"]
        rows = [list(row) for row in months.get(self.db,"available",day,fmt,12)]
        rows[0][3+months.FINANCE["cn"].index("pb")] = 8.3
        body = b"".join(fmt.pack(*row) for row in rows)
        cache.put(self.db,months.name("available",day),months.striped(body,fmt.size))
        with self.assertRaisesRegex(AssertionError,"财务索引与原始记录"):
            check.verify_financial(self.db,"cn",self.cal)

    def test_financial_check_does_not_accept_a_future_hk_valuation(self):
        self.market(region="hk",length=120)
        missing = [None]*(len(self.cal["signals"])-1)
        cache.save(self.db,"prior:b00041",missing+[1.2])
        cache.save(self.db,"asof:00041",dict(pb=missing+["2021-01-01"]))
        with self.assertRaisesRegex(AssertionError,"估值日期越界"):
            check.verify_financial(self.db,"hk",self.cal)

    def test_misassigned_factor_rows_with_legal_indices(self):
        self.market()
        day = "2021-01-29"
        rows = list(months.get(self.db,"price",day,months.TAPE,12))
        rows[0],rows[-1] = (rows[0][0],*rows[-1][1:]),(rows[-1][0],*rows[0][1:])
        self.overwrite(day,rows)
        with self.assertRaisesRegex(AssertionError,day):
            self.audit()

    def overwrite(self,day,rows):
        body = b"".join(months.TAPE.pack(*row) for row in rows)
        cache.put(self.db,months.name("price",day),months.striped(body,months.TAPE.size))
        self.db.commit()

    def test_legally_compressed_empty_month(self):
        self.market(length=120)
        self.overwrite(self.cal["signals"][1],[])
        with self.assertRaisesRegex(AssertionError,"名单数量"):
            self.audit()

    def test_missing_frame_cannot_hide_a_daily_trade_in_both_monthly_views(self):
        self.market(length=120)
        # Retaining a tape with a stale month-end calendar leaves the daily
        # trade intact but blanks the frame from which both screens are built.
        old = dict(self.cal,signals=list(self.cal["signals"]))
        old["signals"][1] = "2020-02-27"
        key = "p600001"
        blob, = self.db.execute("SELECT body FROM items WHERE key=?",(key,)).fetchone()
        cache.put(self.db,key,cache.retain_stock(blob,old,self.cal))
        self.db.execute("DELETE FROM items WHERE key='schema:price'")
        current = cache.read(self.db,"members")
        with patch.object(cache.storage,"check_space"):
            months.build(self.db,self.cal,current,current,cache.read(self.db,"history"),
                         lambda *_:None,lambda:False)
        with self.assertRaisesRegex(AssertionError,"日线有成交"):
            self.audit()

    def test_hk_cached_price_and_monthly_view_cannot_share_a_stale_reference(self):
        path = {"2010-11-16":(.22,.237,.231),"2010-11-17":(.2,.2,.034)}
        history = {"issues":{"00692":2392}}
        with self.assertRaisesRegex(AssertionError,"除权参考价"):
            check.verify_hk_references("00692",history,path)
        check.verify_hk_references("00692",{"issues":{"00692":812}},path)
        path["2010-11-17"] = (.2,.2,.071)
        check.verify_hk_references("00692",history,path)
        # 00456 has 23/3 paid shares. Its exact reference is 0.1875.
        check.verify_hk_references("00456",{"issues":{"00456":1216}},
                                   {"2003-12-16":(.26,.27,.27),"2012-02-23":(.25,.255,.188)})

    def test_hk_dated_lots_conflicts_and_exits(self):
        self.market("hk",120)
        self.assertEqual(len(check.verify_months(self.db,"hk",self.cal,self.status)),11)
        day = self.cal["signals"][2]
        rows = list(months.get(self.db,"price",day,months.TAPE,12))
        rows[0] = (0,rows[0][1]^16,*rows[0][2:])
        self.overwrite(day,rows)
        with self.assertRaisesRegex(AssertionError,day):
            self.audit()

    def test_replacement_at_the_same_roster_size(self):
        self.market(length=120)
        run = breadth.run
        def change(params):
            result = run(params)
            snap = result["snapshot"]
            (snap["rows"] or snap["excluded"])[0]["code"] = "699999"
            return result
        with patch.object(breadth,"run",change),self.assertRaisesRegex(AssertionError,"期末名单"):
            self.audit()

    def test_all_presets_without_valid_signals_are_not_success(self):
        self.market(length=120)
        with self.assertRaisesRegex(AssertionError,"所有预设"):
            self.audit()
