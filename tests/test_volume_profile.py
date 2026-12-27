"""Synthetic daily data. Never access the public feed."""
import json
import unittest
from unittest.mock import patch

from research import volume_profile as pv
from research.indicators import derive
from tests.test_classic import series


class IndividualProfileTest(unittest.TestCase):
    @staticmethod
    def rows(n=400):
        rows = series(n)
        for row in rows:
            row[7] = (row[1]+row[2])*.5*row[6]/100
        return rows

    def test_prior_only_and_midpoint_for_ties(self):
        values = [1]*60+[3,None,0]
        ranks = list(pv.history_ranks(values))
        self.assertEqual(ranks[59],(None,59))
        self.assertEqual(ranks[60],(1,60))
        self.assertEqual(ranks[61],(None,61))
        self.assertEqual(ranks[62],(0,61))
        self.assertEqual(list(pv.history_ranks([2]*260))[-1],(.5,252))
        self.assertEqual(list(pv.history_ranks([1000]*4+[1]*252+[2]))[-1],(1,252))
        self.assertIsNone(pv.level(None))
        self.assertEqual([pv.level(v) for v in (0,.2,.201,.799,.8,1)],["low","low","middle","middle","high","high"])

    def test_visible_rows_and_no_lookahead(self):
        rows = self.rows()
        data = pv.calculate("159516",rows,rows[-1][0])
        self.assertEqual(len(data["rows"]),6)
        for r in data["rows"].values():
            self.assertEqual(len(r["series"]),126)
            self.assertEqual(r["value"],r["series"][-1][1])
            self.assertEqual(r["rank"],r["series"][-1][2])
            self.assertEqual(r["count"],252)
            self.assertTrue(set(r["events"])==set(pv.TERMS))
        self.assertEqual(data["rows"]["turn20"]["rank"],.5)
        before=pv.calculate("601857",rows[:180],rows[179][0])
        rows[200][1:4]=[9000]*3
        self.assertEqual(before,pv.calculate("601857",rows,rows[179][0]))
        self.assertTrue(json.dumps(data,allow_nan=False))

    def test_hk_uses_no_unadjusted_cash_amounts_and_small_samples_are_explicit(self):
        rows = self.rows(43)
        for r in rows:
            r[8]=None
        data=pv.calculate("00700",rows,rows[-1][0])
        self.assertEqual(set(data["rows"]),{"relvol","pvlink","volbias","turn20"})
        self.assertIsNone(data["rows"]["turn20"]["value"])
        record=data["rows"]["relvol"]
        self.assertGreater(record["value"],0.)
        self.assertIsNone(record["rank"])
        self.assertIsNone(record["level"])
        self.assertTrue(all(not group["n"] for group in record["events"][5].values()))

    def test_known_halt_breaks_measurement_window(self):
        raw=self.rows(180)
        sessions=[r[0] for r in raw]
        with_gap=raw[:-8]+raw[-7:]
        data=pv.calculate("588170",with_gap,raw[-1][0],sessions=sessions)
        self.assertIsNone(data["rows"]["relvol"]["value"])
        self.assertIsNotNone(data["rows"]["vwapedge"]["value"])
        raw[-8][6]=0
        self.assertIsNone(pv.calculate("588170",raw,raw[-1][0])["rows"]["relvol"]["value"])

    def test_forward_returns_and_nonoverlapping_windows(self):
        bars=list(derive(self.rows(12),technical=False).values())
        ranks=[(.3,111)]*12
        segments=[0]*len(bars)
        group=pv.events("588170","etf",bars,ranks,segments,5)["middle"]
        self.assertEqual(group["n"],2)
        self.assertEqual(group["last"]["signal"],bars[5].date)
        self.assertEqual(group["last"]["exit"],bars[11].date)
        self.assertAlmostEqual(group["last"]["ret"],bars[11].o/bars[6].o-1)
        segments[4:]=[1]*8
        group=pv.events("588170","etf",bars,ranks,segments,5)["middle"]
        self.assertEqual((group["n"],group["blocked"]),(1,1))
        bars[6]=bars[6]._replace(o=bars[6].ref*1.14)
        group=pv.events("601857","cn",bars,ranks,segments,5)["middle"]
        self.assertEqual((group["n"],group["blocked"]),(0,2))

    def test_fetch_once_per_symbol_and_validation(self):
        raw=self.rows(123)
        pv._profile.cache_clear()
        self.addCleanup(pv._profile.cache_clear)
        with patch("research.matcher._history",return_value=(raw,"fixture","",())) as fetch:
            for invalid in ["","sh600000","999999","../../","1"*7,None]:
                with self.assertRaises(ValueError):
                    pv.profile(invalid)
            fetch.assert_not_called()
            self.assertEqual(pv.profile("159516")["asOf"],raw[-1][0])
            self.assertEqual(pv.profile("159516")["market"],"etf")
            self.assertEqual(fetch.call_count,1)
