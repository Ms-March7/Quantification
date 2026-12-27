"""Cross-source price/adjustment boundary checks. No network calls."""
from __future__ import annotations

from collections import Counter
from contextlib import closing
import datetime as dt
import json
import sqlite3
import unittest

from research import breadth_actions as actions, breadth_hk_history as hk, breadth_hk_prices as legacy
from research import breadth_store as store, breadth_trading as trading


class MainlandEntitlementTests(unittest.TestCase):
    def test_suspended_bonus_and_share_reform_references_only(self):
        # Effective dates and entitlements documented in data/sources/README.md.
        for code,before,ex,after,close,opening,bonus,ref in (
                ("000993","2006-07-14","2006-08-02","2006-08-02",6.33,3.15,7.3,3.66),
                ("600705","2007-04-26","2012-08-30","2012-08-30",4.44,14.,8+13,1.43),
                ("300429","2016-09-13","2016-09-23","2016-09-27",123.70,37.,21,39.90)):
            with self.subTest(code=code):
                changes = [(ex,1/(1+bonus/10))]
                rows = [[before,close,close,close,close,None,100],
                        [after,opening,opening,opening,opening,close,110]]
                actions.reconcile(rows,changes,Counter())
                self.assertEqual(rows[1],[after,opening,opening,opening,opening,ref,110])
                self.assertIsNone(rows[0][5])

    def test_wrong_code_duplicate_and_incomplete_series_are_not_usable(self):
        for ticker,entries in (("sh600002",[["1900-01-01",1]]),
                               ("sh600001",[["2021-01-01",1]]),
                               ("sh600001",[["1900-01-01",1]]*2)):
            buf = json.dumps(dict(data=[dict(d=d,f=v) for d,v in entries],total=len(entries)))
            with self.assertRaises(ValueError):
                actions.jumps(f"var {ticker}qfq={buf};".encode(),"sh600001","2026-12-25")


class ResumptionTests(unittest.TestCase):
    def test_joint_offer_uses_consolidated_price_and_bonus_once(self):
        for code,expected in [("00689",.396),("00627",.269),("00456",.188),
                              ("01076",3.442),("02336",.6),("08173",.625)]:
            issue,day,trade,prev,*_ = legacy.RESUMPTIONS[code]
            raw = [[day,prev,prev,prev,prev,100],[trade,1.,.8,1.1,.7,240]]
            stats=Counter()
            # A known constant factor isolates the verified resumption terms.
            # An absent rate history must never imply a return of zero.
            cal = {"days":[day,trade],"through":trade}
            roster = {"issues":{code:issue}}
            self.assertFalse(legacy.reconcile(code,raw,[],cal,roster,None,stats))
            rows = legacy.reconcile(code,raw,[("1900-01-01",1.)],cal,roster,None,stats)
            self.assertEqual(rows[-1][1:6],[1.,.8,1.1,.7,expected],code)
            self.assertEqual(stats["resumptionReferences"],1)

    def test_reuse_intervening_trade_or_conflicting_close_disables_override(self):
        code = "00689"
        issue,day,trade,prev,*_ = legacy.RESUMPTIONS[code]
        for key,first,close in [(issue+1,day,prev),(issue,"2006-08-25",prev),(issue,day,.02)]:
            rows=[[first,prev,close],[trade,.3,.147,.3,.147,4.214]]
            legacy.adjust_references(code,rows,{"issues":{code:key}},Counter())
            self.assertEqual(rows[-1][5],4.214)


class OfferReferenceTests(unittest.TestCase):
    def test_open_sale_cannot_see_the_ex_day_close_through_vendor_rates(self):
        prior,ex = "2010-11-16","2010-11-17"
        following = "2010-11-18"
        cal = {"days":[prior,ex,following],"signals":[prior],"through":following,"region":"hk"}
        for close in (.16,.25):
            data = [[prior,.237,.237,.237,.237,410],[ex,.17,close,.26,.15,430],
                    [following,.18,.18,.18,.18,370]]
            rates = [(prior,1.),(ex,9-.4/close)]
            stats = Counter()
            rows = legacy.reconcile("00692",data,rates,cal,{"issues":{"00692":2392}},None,stats)
            self.assertEqual(rows[1][1:7],[.17,close,.26,.15,.071,4.3])
            self.assertEqual(stats,{"offerReferences":1})
            packed = store.pack_stock(rows,cal,store.windows(cal))
            path = store.stock_path(packed,cal["days"])
            result,blocked = trading.forward("00692",path,[prior,ex])
            self.assertFalse(blocked)
            self.assertAlmostEqual(result,.17/.071-1)
            self.assertAlmostEqual(trading.forward("00692",path,[ex,following])[0],.18/.17-1)

    def test_earlier_conflict_cannot_suppress_a_later_offer(self):
        rows = [["2010-11-16",.237,.238],["2010-11-17",.2,.2,.2,.2,.034],
                ["2011-06-14",.31,.31],["2011-06-15",.195,.143,.2,.14,.020],
                ["2012-07-03",.138,.138],["2012-07-04",.14,.14,.14,.14,.092]]
        stats = Counter()
        for _ in range(2):
            legacy.adjust_references("00692",rows,{"issues":{"00692":2392}},stats)
        self.assertEqual([r[5] for r in rows[1::2]],[.034,.061,.124])
        self.assertEqual(stats,{"offerReferences":2,"offerConflict":2})

    def test_offers_require_exact_issue_and_adjacent_dates(self):
        for issue,day,extra in ((2391,"2010-11-16",{}),(2392,"2010-11-15",{}),
                                (2392,"2010-11-16",{"ambiguous":["00692"]}),
                                (2392,"2010-11-16",{"conflicts":{"00692":True}})):
            rows = [[day,.237,.237],["2010-11-17",.2,.2,.2,.2,.034]]
            legacy.adjust_references("00692",rows,dict(issues={"00692":issue},**extra),Counter())
            self.assertEqual(rows[-1][5],.034)

    def test_share_basis_bonus_and_half_mill_rounding(self):
        for code,day,ref in [("00275","2009-02-11",.493),("00275","2011-03-11",.049),
                             ("08108","2016-07-08",.100),("08212","2015-06-26",.160)]:
            key,prior,_,price,*_ = next(x for x in legacy.OFFERS[code] if x[2]==day)
            rows = [[prior,price,price],[day,.2,.2,.2,.2,.034]]
            legacy.adjust_references(code,rows,{"issues":{code:key}},Counter())
            self.assertEqual(rows[-1][5],ref)


class LegacyHongKongTests(unittest.TestCase):
    def setUp(self):
        self.code = "00005"
        self.roster = dict(listed={"00005":"1980-01-02"},issues={"00005":1088})
        first = dt.date(1999,6,5)
        self.days = [(first+dt.timedelta(days=i)).isoformat() for i in range(46)]
        self.days.append("2007-04-16")
        self.primary = [[d,99,99,99,99,900] for d in self.days]
        self.rows = [[d,297,297,297,297,300] if i<30 else [d,99,99,99,99,900]
                     for i,d in enumerate(self.days[:-1])]
        self.cal = dict(through=self.days[-1],days=set(self.days))
        self.source = dict(legacy.identity(self.code,self.roster),rows=self.rows)
        self.rates = [("1900-01-01",1/3),(self.days[30],1.)]

    def replay(self,source):
        stats = Counter()
        result = legacy.reconcile(self.code,self.primary,self.rates,self.cal,self.roster,source,stats)
        return result,stats

    def test_three_for_one_preserves_share_scale_and_skips_unmatched_dates(self):
        del self.rows[31]
        rows,stats = self.replay(self.source)
        self.assertEqual(rows[0][1:7],[297,297,297,297,None,3])
        self.assertEqual(rows[30][1:7],[99,99,99,99,99,9])
        self.assertNotIn(self.days[31],[b[0] for b in rows])
        self.assertEqual(rows[-1][0],self.days[-1])
        self.assertEqual((stats["unmatchedLegacy"],stats["rawLegacy"]),(1,45))
        self.assertEqual(stats["legacyUnits"],0)

    def test_reused_codes_wrong_listing_or_a_bad_splice_keep_primary(self):
        for key,bad in (("code","00006"),("issue",123),("first","2024-01-01")):
            result,stats = self.replay(self.source|{key:bad})
            self.assertEqual((result[0][2],stats["rawLegacy"]),(99,0))
        self.rows[-1][2] += .1
        result,stats = self.replay(self.source)
        self.assertEqual((result[0][2],stats["rawRejected"]),(99,1))

    def test_special_actions_preserve_actual_ohlc(self):
        for (code,d0,d1),previous,expected in (
                (("01114","2000-04-10","2000-04-11"),28.,1.4),
                (("00577","2003-10-15","2005-01-31"),.01,1.429),
                (("00273","2003-01-02","2003-01-07"),.061,1.525),
                (("00557","2000-10-03","2000-10-04"),.99,.04),
                (("00557","2000-08-15","2000-08-16"),3.4,.947),
                (("00663","2003-10-08","2003-10-09"),.234,.234),
                (("00663","2003-10-09","2003-10-10"),.25,.03)):
            items = [[d0,1.,previous],[d1,1.,1.2,1.3,.9,5.,23]]
            legacy.apply_terms(code,items,{},Counter())
            self.assertEqual(items[-1],[d1,1.,1.2,1.3,.9,expected,23])

    def test_cross_source_early_units_do_not_use_the_new_close(self):
        a,b = "1998-11-06","1998-11-13"
        for opening,closing,ref in ((.345,.195,.345),(.345,2.5,.345),(.38,.195,13.8)):
            bars = [[a,11.,13.8],[b,opening,closing,3.,.19,13.8,1]]
            legacy.apply_terms("00245",bars,{a:[a,28.,34.5],b:[b,34.5,19.5]},Counter())
            self.assertEqual(bars[-1][5],ref)

    def test_skip_zero_volume_and_forbid_adjusted_payload(self):
        class Feed:
            def get(self,url,ref):
                return json.dumps(dict(code=0,data={"hk00005":self.value})).encode()

        feed = Feed()
        feed.value = dict(qfqday=self.rows)
        with self.assertRaises(ValueError):
            legacy.page(feed,"00005","2005-08-03",1600)
        feed.value = dict(day=self.rows)
        self.rows[0][5] = 0
        result,_ = legacy.page(feed,"00005","2005-08-03",1600)
        self.assertEqual(result,self.rows[1:])

    def test_optional_source_quota_stops_before_a_second_request(self):
        from urllib.error import HTTPError

        class Feed:
            calls = 0
            def get(self,url,ref):
                self.calls += 1
                raise HTTPError(url,429,"limited",{},None)

        roster = dict(listed={"00005":"1980-01-02","00211":"1991-12-05"},
                      issues={"00005":1088,"00211":1256})
        feed = Feed()
        with closing(sqlite3.connect(":memory:")) as db:
            db.execute("CREATE TABLE items(key TEXT PRIMARY KEY, body BLOB)")
            gaps = legacy.collect(db,feed,self.cal,roster["issues"],roster,lambda *_:None,lambda:False)
            self.assertEqual((feed.calls,gaps),(1,2))

    def test_special_share_classes_have_individually_dated_lots(self):
        active,withdrawn,panels = hk.catalog(hk.AS_OF)
        for code,day,size in (("00005","2008-12-31",400),("01810","2018-07-31",200),
                              ("03690","2018-09-28",100),("09618","2020-06-30",50),
                              ("09626","2021-03-31",20)):
            self.assertEqual(panels[day][code],(active[code][0],size))
        self.assertEqual(active["09626"][1],"2021-03-29")
        identities = {(k,v[0]) for k,v in active.items()} | {(k,i) for k,i,*_ in withdrawn}
        self.assertTrue(legacy.ISSUES.items()<=identities)
