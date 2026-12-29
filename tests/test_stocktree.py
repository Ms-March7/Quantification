import json
import sqlite3
import unittest
from unittest.mock import patch

from research import preferences, stocktree


class StockTreeTests(unittest.TestCase):
    def snapshot(self):
        with patch.object(stocktree, "local_roster", return_value=None):
            return stocktree._directory()

    def test_public_roster_is_complete_and_fits_one_watch_save(self):
        data = self.snapshot()
        codes = [r[0] for r in data["stocks"]]
        self.assertGreater(len(codes), 5000)
        self.assertGreater(sum(code.startswith("920") for code in codes), 300)
        self.assertEqual(len(codes), len(set(codes)))
        self.assertEqual(preferences.validate_codes(codes), codes)
        payload = dict(action="watchSave", codes=codes, folders=[], revision="example")
        self.assertLess(len(json.dumps(payload).encode()), preferences.LIMIT)
        labels = [s for group in data["sectors"].values() for s in group]
        self.assertGreaterEqual(len(data["sectors"]), 30)
        self.assertGreaterEqual(len(labels), 120)
        self.assertEqual(len(set(labels)), len(labels))
        self.assertTrue(all(r[1] and (not r[2] or r[2] in labels) for r in data["stocks"]))
        self.assertIn("603986", [r[0] for r in data["stocks"] if r[2] == "半导体"])
        self.assertGreaterEqual(len(data["baskets"]), 60)
        self.assertTrue(all(set(item["codes"]) <= set(codes) for item in data["baskets"].values()))

    def test_offline_fallback_and_newer_roster(self):
        bundled = self.snapshot()
        with patch.object(stocktree, "local_roster", side_effect=sqlite3.OperationalError):
            self.assertEqual(stocktree._directory()["stocks"], bundled["stocks"])
        fresh = ("2099-01-05", [["000001", "平安银行", "银行"], ["920000", "新增公司", ""]])
        with patch.object(stocktree, "local_roster", return_value=fresh):
            data = stocktree._directory()
        self.assertEqual(data["date"], fresh[0])
        self.assertEqual(data["stocks"][0][3], "广东")
        self.assertEqual(data["stocks"][1][3], "")
        self.assertTrue(all(set(item["codes"]) <= {"000001", "920000"} for item in data["baskets"].values()))
