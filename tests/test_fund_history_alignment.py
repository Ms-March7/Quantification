"""Fund revision, share identity and partial-source safeguards."""
import json
import unittest
from unittest.mock import patch

from research import fundroom


class FundHistoryAlignment(unittest.TestCase):
    def _sources(self, old, new):
        day = "2026-12-28"
        with patch.object(fundroom, "read", return_value=""), \
                patch.object(fundroom, "_trend", return_value=(False, {day: old})), \
                patch.object(fundroom, "_recent", return_value=(False, {day: (new, "", "")})):
            return fundroom._load_history("161725")

    def test_prices_revised_on_a_matching_day_do_not_borrow_old_returns_or_events(self):
        for revised in [[1.15, None, None, ""], [1.2, 2.3, None, ""]]:
            doc = self._sources([1.2, 2.21, 3.54, "分红"], revised)
            self.assertEqual(doc["rows"][0][1:], revised)
            self.assertEqual(doc["revised"], ["2026-12-28"])

    def test_matching_observations_can_fill_missing_fields(self):
        data = self._sources([1.2, 2.21, 3.54, "分红"], [1.2, None, None, ""])
        self.assertEqual(data["rows"][0][1:], [1.2, 2.21, 3.54, "分红"])
        self.assertEqual(data["revised"], [])

    def test_zero_distribution_placeholders_are_not_events_and_foreign_share_is_rejected(self):
        row = dict(FCODE="161725", FSRQ="2026-12-28", DWJZ=".6156", JZZZL="-.53",
                   FHSP="--", FHFCZ="0.0000")
        src = json.dumps({"Data": {"LSJZList": [row]}})
        _, rows = fundroom._recent(src, "161725")
        self.assertEqual(rows["2026-12-28"][0][-1], "")
        with self.assertRaises(LookupError):
            fundroom._recent(src, "501018")

    def test_recent_outage_is_disclosed_even_when_long_series_still_works(self):
        src = ('var fS_code="110011";var ishb=false;var Data_netWorthTrend='
               '[{"x":1798387200000,"y":1.7,"equityReturn":1.2}];')
        with patch.object(fundroom, "read", return_value=src):
            doc = fundroom._load_history("110011")
        self.assertTrue(doc["recentUnavailable"])
        self.assertFalse(doc["short"])
        self.assertIsNone(doc["status"])
