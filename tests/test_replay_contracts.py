"""Small, offline contracts across the historical market replay pipeline."""
from collections import Counter
from datetime import date, timedelta
import unittest
from unittest.mock import patch

from research import breadth_store as store
from research import breadth_tapes as tapes
from research import sina_daily


class HongKongAdjustments(unittest.TestCase):
    @staticmethod
    def bars(prices, rates):
        days = {d: 100. for d, _, _ in prices}
        cal = {"days": days, "through": max(days)}
        rows = [(d, o, c, max(o, c), min(o, c), 10000) for d, o, c in prices]
        return store.price_series(sina_daily.adjust(rows, rates, cal), cal)

    def test_archived_dividend_has_explicit_base_rate(self):
        raw = (b'var hk08252qfq={total:1,data:[{d:"2018-05-21", f:"1"}'
               b'{d:"1900-01-01", f:"0.9638006728"}]}')
        rates = sina_daily.multipliers(raw, "08252")
        self.assertEqual(rates, [("1900-01-01", .9638006728), ("2018-05-21", 1.)])
        bars = self.bars([("2018-05-18", 2.73, 2.73), ("2018-05-21", 2.64, 2.64)], rates)
        self.assertEqual(bars["2018-05-21"].ref, 2.631)
        single = b'var hk08157qfq={total:1, data:[{d:"1900-01-01", f:"1"}]}'
        self.assertEqual(sina_daily.multipliers(single, "08157"), [("1900-01-01", 1.)])

    def test_dated_map_without_a_base_starts_at_first_observation(self):
        raw = b'var hk01197qfq=[{total:2,data:{_2019_05_14:"1",_2018_05_15:"0.957784"}}]'
        rates = sina_daily.multipliers(raw, "01197")
        bars = self.bars([("2018-05-14", 3., 3.), ("2018-05-15", 3., 3.),
                          ("2019-05-14", 2.88, 2.88)], rates)
        self.assertNotIn("2018-05-14", bars)
        self.assertFalse(bars["2018-05-15"].has_reference)
        self.assertEqual(bars["2019-05-14"].ref, 2.873)

    def test_legacy_adjustments_do_not_accept_arbitrary_literals_or_missing_factors(self):
        for payload in (
                b'{total:0,data:[]}', b'{total:2,data:[{d:"1900-01-01",f:"1"}]}',
                b'{data:[{d:"1900-01-01",f:true}]}', b'{data:[{d:"1900-01-01",f:run()}]}',
                b'{data:[{d:"1900-01-01",f:"1", f:"2"}]}',
                b'[{total:2,data:{_2019_05_14:"1",_2019_05_14:"2"}}]',
                b'{total:1,data:[{d:"2001-01-01",f:"1"}{d:"2000-01-01",f:".9"}]}'):
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                sina_daily.multipliers(b'var hk08157qfq='+payload, "08157")

    def test_hsbc_prices_already_on_post_split_scale(self):
        # 00005, 3-for-1. Applying the factor again would turn +2.53% into +207.58%.
        bars = self.bars([("1999-06-30", 94, 94.333), ("1999-07-02", 95, 99),
                          ("1999-07-05", 100, 101.5), ("1999-07-06", 101.5, 100.5)],
                         [("1900-01-01", .0813471818), ("1999-07-05", .2440415453)])
        a, b = bars["1999-07-02"], bars["1999-07-05"]
        self.assertEqual(b.ref, 99)
        self.assertAlmostEqual(b.c*b.factor/(a.c*a.factor)-1, 101.5/99-1)
        self.assertAlmostEqual(bars["1999-07-06"].factor, a.factor)

    def test_already_consolidated_prices_do_not_cause_a_false_crash(self):
        # Synthetic 1-for-5 consolidation with the same nominal scale on both sides.
        bars = self.bars([("2001-06-01", 101, 100), ("2001-06-04", 100, 99)],
                         [("1900-01-01", 5.), ("2001-06-04", 1.)])
        b = bars["2001-06-04"]
        self.assertEqual(b.ref, 100)
        self.assertAlmostEqual(b.c*b.factor/100-1, -.01)

    def test_tencent_split_and_dividend_across_missing_sessions(self):
        # 00700, observable change of scale, with two factors before the next quote.
        bars = self.bars([("2014-05-13", 512, 507.5), ("2014-05-14", 516.5, 514),
                          ("2014-05-29", 114, 109.8), ("2014-05-30", 110.2, 109.3)],
                         [("2013-05-20", .1734950314), ("2014-05-15", .8674751572),
                          ("2014-05-16", .8693929358)])
        b = bars["2014-05-29"]
        self.assertEqual((b.o, b.c, b.ref), (114, 109.8, 102.573))
        self.assertAlmostEqual(b.c*b.factor/514-1, 109.8/102.573-1)
        self.assertAlmostEqual(bars["2014-05-30"].factor, b.factor)

    def test_real_consolidation_remains_adjusted(self):
        bars = self.bars([("2016-12-06", 1., 1.03), ("2016-12-21", 10.4, 10.44)],
                         [("1900-01-01", 10.), ("2016-12-07", 1.)])
        b = bars["2016-12-21"]
        self.assertEqual(b.ref, 10.3)
        self.assertAlmostEqual(b.c*b.factor/1.03-1, 10.44/10.3-1)


class MainlandIncrements(unittest.TestCase):
    def test_ordinary_day_matches_increment_and_full_rebuild(self):
        # Synthetic warm-up, then 600519 with integral vendor lots and exact K2 shares.
        d = "2026-12-25"
        dates = [(date.fromisoformat(d)-timedelta(days=i)) for i in range(35, -1, -1)]
        days = {dt.isoformat(): 100. for dt in dates if dt.weekday()<5}
        old = {k:v for k,v in days.items() if k<d}
        def calendar(t):
            return dict(format=2, region="cn", days=t, through=max(t),
                        signals=list({x[:7]:x for x in t}.values()))

        prior, cal = calendar(old), calendar(days)
        warm = [[x, 1526.75, 1526.75, 1530, 1520, 1526.75, 20000, 305350, .16] for x in old]
        quoted = [[d, 1518.75, 1531.49, 4.74, "0.31%", 1518., 1537.7, 20681, 316658.06, "0.17%"]]
        exact = [(d, 1518.75, 1531.49, 1537.7, 1518., 1526.75, 2068055, 3166580645)]
        all_rows = tapes.mainland(quoted,exact,d,"9999",days,Counter(),warm[-1])
        new_rows = tapes.mainland(quoted,[],d,"9999",days,Counter(),warm[-1])
        previous = store.pack_stock(warm,prior,store.windows(prior))
        windows = store.windows(cal)
        full = store.pack_stock(warm+all_rows,cal,windows)
        delta = store.extend_stock(previous,prior,warm,new_rows,cal,windows)
        sessions = [x for x in days if x>=cal["signals"][0]]
        self.assertEqual(store.stock_path(full,sessions),store.stock_path(delta,sessions))
        self.assertEqual(store.stock_frames(full),store.stock_frames(delta))
        latest = dict(zip(store.PRICE,store.stock_frames(full)[-1][2:]))
        self.assertAlmostEqual(latest["relvol"], (4*20000+20681)/(5*20000))


class ShanghaiDenominations(unittest.TestCase):
    @staticmethod
    def market(code, vendor, k2):
        days = {row[0]: 100. for row in vendor}
        cal = dict(format=2, region="cn", days=days, through=max(days), signals=[min(days), max(days)])
        quote = dict(rows=vendor, end=max(days))
        with patch.object(tapes.sina_mainland,"series",return_value=k2):
            rows,_ = tapes.tape(code,cal,{},quote,"fixture")
        return store.price_series(rows,cal)

    def test_old_share_unit_preserves_subcent_reference(self):
        # 600651. 232.95 / 10 = 23.295, displayed as 23.30 by the second source.
        a,b = "1992-12-09","1992-12-10"
        vendor = [[a,25.42,23.30,-2.90,"-11.08%",23.30,25.90,3594,891.82,"8.36%"],
                  [b,22.50,22.50,-.80,"-3.41%",21.10,24.99,2908,674.05,"6.76%"]]
        k2 = [(a,254.2,232.95,259.,232.95,262.,359400,8918000),
              (b,23.20,22.50,24.99,21.10,232.95,290800,6740000)]
        bars = self.market("600651",vendor,k2)
        self.assertEqual(bars[b].ref,23.295)
        gain = bars[b].c*bars[b].factor/(bars[a].c*bars[a].factor)-1
        self.assertAlmostEqual(gain,22.5/23.295-1)

    def test_earlier_scaled_price_and_unscaled_reference_do_not_create_a_loss(self):
        a,b = "1992-12-09","1992-12-10"
        vendor = [[a,18.3,16.5,-1.8,"-9.83%",16.1,18.3,1255,218.59,None],
                  [b,15.,15.,-1.5,"-9.09%",12.5,17.49,1242,185.72,None]]
        k2 = [(a,18.3,16.5,18.3,16.1,18.3,125500,2185000),
              (b,17.49,15.,17.49,12.5,165.,124200,1857000)]
        bars = self.market("600656",vendor,k2)
        self.assertEqual((bars[a].c,bars[a].hands,bars[b].ref),(165.,125.5,16.5))
        self.assertAlmostEqual(bars[b].c*bars[b].factor/bars[a].c,15/16.5)
        # A corrected feed requires no earlier-unit conversion.
        k2[0] = (a,183.,165.,183.,161.,183.,12550,2185000)
        self.assertEqual(self.market("600656",vendor,k2)[a].c,165.)

    def test_mixed_rights_event_uses_published_rate_and_trade_notional(self):
        a,b = "1992-06-03","1992-06-04"
        vendor = [[a,27.55,26.,-2.,"-7.14%",25.95,27.81,2410,644.87,None],
                  [b,16.60,17.50,4.5,"34.61%",16.,18.90,5568,959.84,None]]
        k2 = [(a,2755.,2600.,2780.5,2595.,2800.,241000,6448000),
              (b,166.,175.,189.,160.,2600.,556800,9598000)]
        bars = self.market("600654",vendor,k2)
        self.assertEqual((bars[a].hands,bars[a].amount,bars[b].ref),(24.1,644.87,130.))
        self.assertAlmostEqual(bars[b].c/bars[b].ref,17.50/13.)

    def test_hundred_for_one_does_not_apply_twice_on_an_already_scaled_feed(self):
        a,b = "1992-11-30","1992-12-01"
        vendor = [[a,11.,12.12,2.47,"25.59%",10.60,13.,62055,7320.12,"12.15%"],
                  [b,11.80,11.80,-.32,"-2.64%",11.41,13.40,31326,3757.26,"6.13%"]]
        k2 = [(a,1100.,1212.,1299.9,1060.,965.,6205500,73201000),
              (b,13.4,11.8,13.4,11.41,1212.,3132600,37572000)]
        for prices in (k2,[]):
            with self.subTest(old_scale=bool(prices)):
                bars = self.market("600602",vendor,prices)
                self.assertEqual(bars[b].ref,12.12)
                gain = bars[b].c*bars[b].factor/(bars[a].c*bars[a].factor)-1
                self.assertAlmostEqual(gain,11.8/12.12-1)
