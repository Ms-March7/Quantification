"""Use only short deterministic day series. No network and no local market files."""
from __future__ import annotations

from copy import deepcopy
import datetime as dt
import unittest
from unittest.mock import patch

from research import chart_history as earlier, tape


def bar(i):
    day = dt.date(2020, 12, 28) + dt.timedelta(days=i)
    return [day.isoformat(), 10+i, 11+i, 12+i, 9+i, 10+i, 30, 1.5, None]


def hkrow(i):
    d, o, c, h, l, _, v, *_ = bar(i)
    return dict(time=d, o=o, c=c, h=h, l=l, v=v, a=1.5, turn=None)


class ExpandedHistory(unittest.TestCase):
    def setUp(self):
        tape.release()
        self.addCleanup(tape.release)
        self.older = [bar(i) for i in range(10)]
        self.recent = [bar(i) for i in range(4, 12)]

    def test_recent_is_light_and_validated_overlap_is_not_replaced(self):
        old, recent = self.older, self.recent
        old[5][7] = 80
        with patch.object(earlier, "listing", return_value=old[0][0]), \
             patch.object(earlier, "_mainland", return_value=(old,"搜狐",False)) as source:
            self.assertEqual(earlier.mainland("sh600519", recent, False)[1], "recent")
            source.assert_not_called()
            rows, status, *_ = earlier.mainland("sh600519", recent, True)
            self.assertEqual(status, "all")
            self.assertEqual(rows, [bar(i) for i in range(12)])
            source.assert_called_once_with("600519", old[-1][0], old[0][0])
            for field in (0,1,2,3,4,6):
                bad = deepcopy(old)
                bad[4][field] = "2020-08-04" if not field else 123
                source.return_value = (bad,"搜狐",False)
                with self.assertRaises(ValueError):
                    earlier.mainland("sh600519",recent,True)
        with patch.object(earlier,"listing",return_value=recent[0][0]):
            self.assertEqual(earlier.mainland("sh600519",recent,True)[1],"all")

    def test_full_history_uses_one_basis_before_aggregating_and_a_recent_failure_is_isolated(self):
        old = deepcopy(self.older)
        old[2][5] = 6
        old[0][5] = old[2][7] = None
        with patch.object(tape,"prices",return_value=(self.recent,"本地","")), \
             patch.object(tape,"calendar",return_value=[]), patch.object(tape,"online",return_value=[]), \
             patch.object(earlier,"listing",return_value=old[0][0]), \
             patch.object(earlier,"_mainland",return_value=(old,"新浪",True)) as source:
            basic=tape.tape("600519","day","qfq")
            self.assertEqual(len(basic["rows"]),8)
            source.assert_not_called()
            full=tape.tape("600519","day","qfq",full=True)
            self.assertEqual(full["rows"][-1]["c"],basic["rows"][-1]["c"])
            self.assertEqual(full["rows"][0]["c"],5.5)
            self.assertNotIn("change",full["rows"][0])
            self.assertIsNone(full["rows"][2]["a"])
            self.assertEqual(len(full["rows"]),12)
            self.assertEqual(tape.tape("600519","day","qfq"),basic)
            weekly=tape.tape("600519","week","qfq",full=True)
            self.assertEqual(weekly["rows"],tape.aggregate(full["rows"],"week"))
            self.assertIsNone(weekly["rows"][0]["a"])
            self.assertEqual(weekly["historyStart"],old[0][0])
            source.side_effect = OSError("offline")
            failed=tape.tape("600519","day","raw",full=True)
            self.assertEqual(failed["history"],"partial")
            self.assertEqual(len(failed["rows"]),8)
            source.side_effect = None
            self.assertEqual(tape.tape("600519","day","raw",full=True)["history"],"all")
        with self.assertRaises(ValueError):
            tape.tape("600519","line",full=True)

    def test_incomplete_and_conflicting_prefixes_do_not_poison_another_retry(self):
        recent, old = self.recent, self.older
        bad = deepcopy(old)
        bad[4][1] += 2
        with patch.object(earlier, "listing", return_value=old[0][0]), \
             patch.object(earlier, "_fund", side_effect=[(bad,"新浪",False), (old[2:],"新浪",False),
                                                         (old,"新浪",False)]) as read:
            with self.assertRaises(ValueError):
                earlier.mainland("sh510300", recent, True)
            self.assertEqual(earlier.mainland("sh510300", recent, True)[1], "partial")
            self.assertEqual(earlier.mainland("sh510300", recent, True)[1], "all")
            self.assertEqual(earlier.mainland("sh510300", recent, True)[1], "all")
            self.assertEqual(read.call_count, 3)

    def test_only_the_short_unverified_hk_page_is_fetched_again(self):
        recent = [hkrow(i) for i in range(4, 13)]
        raw = [bar(i)[:5]+[bar(i)[6], {}, 1.2, 8] for i in range(10)]
        with patch.object(earlier, "listing", return_value=raw[0][0]), patch.object(earlier, "_pace"), \
             patch.object(tape, "read_json", side_effect=[{"qfqday":raw[1:]}, {"qfqday":raw}]) as read:
            for state in ("partial", "all", "all"):
                self.assertEqual(earlier.hong_kong("hk00700","qfq",recent,True)[1],state)
            self.assertEqual(read.call_count,2)

    def test_hk_same_basis_overlap_respects_listing_and_reused_tickers(self):
        recent=[hkrow(i) for i in range(4,13)]
        copied=deepcopy(recent)
        old=[hkrow(i) for i in range(10)]
        with patch.object(earlier, "listing", return_value=old[1]["time"]), \
             patch.object(earlier, "_hk_page", return_value=old) as page:
            self.assertEqual(earlier.hong_kong("hk00700","qfq",recent,False)[1],"recent")
            page.assert_not_called()
            rows,state=earlier.hong_kong("hk00700","qfq",recent,True)
            self.assertEqual((len(rows),rows[0],state),(12,old[1],"all"))
            page.assert_called_once_with("hk00700","qfq",earlier._signature(recent[:6]))
            page.side_effect=OSError("delayed")
            self.assertEqual(earlier.hong_kong("hk00700","qfq",recent,True),(copied,"partial"))
        self.assertEqual(recent,copied)
        with patch.object(earlier,"listing",return_value=recent[3]["time"]):
            self.assertEqual(earlier.hong_kong("hk00700","raw",recent,True),(copied[3:],"all"))

    def test_hk_pages_require_same_dates_candles_and_volume_and_never_use_wrong_adjustment(self):
        edge=earlier._signature([hkrow(i) for i in range(4,10)])
        older=[bar(i)[:5]+[bar(i)[6], {}, 1.2, 8] for i in range(10)]
        with patch.object(earlier,"_pace"), patch.object(tape,"read_json") as fetch:
            for key in (0,1,2,3,4,5):
                bad=deepcopy(older)
                bad[4][key] = "2020-11-01" if not key else 42
                fetch.return_value={"hfqday":bad}
                with self.assertRaises(ValueError):
                    earlier._hk_page("hk00700","hfq",edge)
            fetch.return_value={"qfqday":older}
            with self.assertRaises(ValueError):
                earlier._hk_page("hk00700","hfq",edge)
            fetch.return_value={"hfqday":older}
            rows=earlier._hk_page("hk00700","hfq",edge)
            self.assertEqual((len(rows),rows[0]["a"]),(10,80000))
            self.assertIn(",640,hfq",fetch.call_args.args[0])
            self.assertEqual(earlier._hk_page("hk00700","hfq",edge),rows)
            self.assertEqual(fetch.call_count,8)
