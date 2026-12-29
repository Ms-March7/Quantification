"""Small deterministic fixtures. No calls to external data providers or the real cache."""
from __future__ import annotations

from contextlib import ExitStack
import datetime as dt
import gzip
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from research import capital as flow, capital_store as store, capital_trades as trades, paths
from research.publicfeed import CN, Snapshots

CODE = "603986"
AT = dt.datetime(2025, 12, 15, 15, 30, tzinfo=CN)


def row(d, via="em", **change):
    return dict(dict(date=f"2025-12-{d:02}", via=via, main=900000,
                     ratio=3.5, huge=1000000, large=-100000, medium=50000, small=-950000,
                     close=32.5, change=1.4), **change)


def orders(first, last, via="em"):
    label, link = store.identify(CODE, via)
    return dict(code=CODE, name="示例", series="orders", source=label, url=link,
                rows=[row(i, via) for i in range(first, last + 1)])


def sample(k=15, **kwargs):
    return dict(dict(opendate=f"2025-12-{k:02}", trade=32.3, netamount=2000,
                     r0=10000, r1=4000, r2=500, r3=200, r0_net=3000, r1_net=-800,
                     r2_net=-100, r3_net=-100), **kwargs)


class LocalHistory(unittest.TestCase):
    def setUp(self):
        ctx = ExitStack()
        self.addCleanup(ctx.close)
        folder = Path(ctx.enter_context(tempfile.TemporaryDirectory())).resolve()
        self.file = folder / "capital.json.gz"
        for module in (paths, store):
            ctx.enter_context(patch.object(module, "LOCAL", folder))
        ctx.enter_context(patch.object(store, "CAPITAL", self.file))
        ctx.enter_context(patch.object(flow, "_cache", Snapshots(10, 90, 600)))

    def test_round_trip_with_real_disk_boundary_and_no_live_tail(self):
        data = orders(1, 15)
        self.assertTrue(store.save(data, now=AT.replace(hour=14)))
        self.assertEqual(len(store.snapshot(CODE, "orders")["rows"]), 14)
        self.assertTrue(store.save(data, now=AT))
        self.assertFalse(store.save(data, now=AT))
        self.assertIsNone(store.snapshot(CODE, "trades"))
        self.assertIsNone(store.snapshot("000001", "orders"))
        self.assertFalse(store.save(orders(12, 15, "star"), now=AT))
        self.assertFalse(store.save(orders(1, 14), now=AT))
        saved = store.snapshot(CODE, "orders")
        self.assertEqual(len(saved["rows"]), 15)
        self.assertEqual(saved["savedAt"], "2025-12-15 15:30:00")
        self.assertLess(self.file.stat().st_size, 1024)

    def test_bound_eviction_and_read_failure_dont_touch_unrelated_files(self):
        with patch.object(store, "LIMIT", 2):
            for code in ["000001", "000002", "000003"]:
                self.assertTrue(store.save(dict(orders(1, 2), code=code), now=AT))
            self.assertIsNone(store.snapshot("000001", "orders"))
            self.assertEqual(store.snapshot("000002", "orders")["url"],
                             "https://data.eastmoney.com/zjlx/000002.html")
        for payload in [b"broken", gzip.compress(b"[]"), gzip.compress(b"x" * (store.RAW_CAP + 1)),
                        gzip.compress(b'{"v":1,"items":{"orders/603986":[0,0,0]}}')]:
            self.file.write_bytes(payload)
            self.assertIsNone(store.snapshot(CODE, "orders"))
            self.assertFalse(store.save(orders(1, 4), now=AT))
            self.assertEqual(self.file.read_bytes(), payload)

    def test_primary_loss_and_offline_reopen_do_not_discard_long_series(self):
        store.save(orders(1, 15), now=AT)
        with patch.object(flow, "read", side_effect=LookupError), \
             patch.object(flow.capital_backup, "history", return_value=orders(6, 15, "star")):
            first = flow.history(CODE)
            self.assertTrue(first["verified"])
            self.assertEqual(len(first["rows"]), 15)
            self.assertEqual(first["source"], "东方财富")
        flow.release()
        with patch.object(flow, "_orders", side_effect=LookupError):
            offline = flow.history(CODE)
            self.assertTrue(offline["stale"])
            self.assertEqual(offline["fetched"], "2025-12-15 15:30:00")
            self.assertEqual(len(offline["rows"]), 15)
            with self.assertRaises(LookupError):
                flow.history("600519")

    def test_rounding_ok_but_missing_conflicting_or_shifted_data_stays_separate(self):
        old, current = orders(1, 13), orders(6, 15, "star")
        current["rows"][0].update(large=-99952, huge=1000047, main=900095, ratio=3.51)
        match = flow._cover(flow.reconcile(old, current))
        self.assertEqual([s["via"] for s in match["coverage"]], ["em", "star"])
        self.assertEqual(match["coverage"][-1]["start"], "2025-12-14")
        self.assertEqual(match["rows"][5]["main"], 900000)
        for field, bad in [("close", 15.5), ("huge", None), ("large", -99500),
                           ("ratio", 2), ("medium", 40000)]:
            cur = orders(6, 15, "star")
            cur["rows"][0][field] = bad
            result = flow.reconcile(old, cur)
            self.assertTrue(result["separate"])
            self.assertEqual(result["alternative"], old)
        missing = orders(6, 15, "star")
        missing["rows"].pop(3)
        self.assertTrue(flow.reconcile(old, missing)["separate"])
        self.assertTrue(flow.reconcile(old, orders(12, 15, "star"))["separate"])
        self.assertTrue(flow.reconcile(old, orders(14, 15, "star"))["separate"])
        self.assertEqual(len(flow.reconcile(old, orders(9, 15))["rows"]), 15)
        self.assertTrue(flow.reconcile(old, orders(8, 12))["offline"])

    def test_equal_or_longer_rounded_windows_do_not_replace_exact_observations(self):
        old, new = orders(5, 10), orders(5, 10, "star")
        new["rows"][2].update(main=900010, huge=1000010)
        kept = flow.reconcile(old, new)
        self.assertTrue(kept["verified"])
        self.assertEqual(kept["rows"], old["rows"])
        new["rows"][2].update(main=902200, huge=1002200)
        self.assertEqual(flow.reconcile(old, new)["alternative"], old)
        longer = flow.reconcile(old, orders(3, 12, "star"))
        self.assertTrue(longer["verified"])
        self.assertEqual(longer["rows"], orders(3, 4, "star")["rows"] + old["rows"] + orders(11, 12, "star")["rows"])
        self.assertEqual(flow.reconcile(longer, orders(3, 12)), orders(3, 12))

    def test_refresh_coalesces_clicks_and_never_mixes_methods(self):
        with patch.object(flow, "_orders", return_value=orders(2, 15)) as load:
            flow.history(CODE)
            flow.history(CODE, refresh=True)
            self.assertEqual(load.call_count, 1)
            now = flow._cache.cache[("orders", CODE)][0]
            with patch("research.publicfeed.monotonic", return_value=now + 12):
                flow.history(CODE, refresh=True)
            self.assertEqual(load.call_count, 2)
        with patch.object(trades, "history", side_effect=LookupError):
            with self.assertRaises(LookupError):
                flow.history(CODE, series="trades")
        with self.assertRaises(ValueError):
            flow.history(CODE, series="data:bad")

    def test_trade_classification_and_independent_closes(self):
        with patch.object(trades, "read", return_value=json.dumps([sample(), sample(14)])) as fetch, \
                patch.object(trades.capital_backup, "prices_for", return_value=(
                    {"2025-12-15": (32.5, 1.1)}, ["本地"])) as prices, \
                patch.object(trades.stocktree, "directory", return_value={"stocks": [(CODE, "示例")]}):
            data = flow.history(CODE, series="trades")
            self.assertTrue(fetch.call_args.args[0].endswith("daima=sh603986"))
            self.assertEqual(data["rows"][0]["close"], None)
            last = data["rows"][-1]
            self.assertEqual((last["via"],last["main"],last["net"],last["close"]), ("sina",3000,2000,32.5))
            self.assertNotIn("sample", last)
            self.assertEqual(len(store.snapshot(CODE, "trades")["rows"]),2)
            self.assertIsNone(store.snapshot(CODE,"orders"))
            prices.return_value = ({"2025-12-15": (312, 1)}, ["本地"])
            with self.assertRaises(LookupError):
                trades.history(CODE)

    def test_malformed_trade_values_rejected(self):
        for bad in [[], {}, [sample(netamount=3)], [sample(r3=12)], [sample(trade=0)],
                    [sample(opendate="2025-02-30")], [sample(opendate="2099-12-12")],
                    [sample(r3_net=None)], [sample(), sample(trade=32)]]:
            with self.assertRaises(LookupError):
                trades.parse(json.dumps(bad))
