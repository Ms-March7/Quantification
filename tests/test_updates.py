"""A miniature market in a temporary directory. No external requests, account or real watchlist."""
import datetime as dt
import sqlite3
import tempfile
import threading
import unittest
from contextlib import ExitStack, closing
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.error import HTTPError

from research import market, paths, quotes, storage, updates
from research.codec import digest, encode
from research.rules import Settings


DAYS = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"]
MONDAY = "2026-12-28"
NOW = dt.datetime(2026, 12, 28, 15, 31, tzinfo=quotes.CN)
CODES = {"hs300": "指数", "600000": "甲", "600001": "乙", "600837": "合并", "300630": "退市"}


def rows(days):
    return [[d, 10., 10., 11., 9., 10., 1000, 20., 1.] for d in days]


class UpdateTests(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        root = Path(stack.enter_context(tempfile.TemporaryDirectory())).resolve()
        self.db = root / "market.sqlite3"
        for mod in (market, paths, storage):
            for key, value in (("LOCAL", root), ("DB", self.db)):
                stack.enter_context(patch.object(mod, key, value))
        stack.enter_context(patch.object(market, "membership", return_value=CODES))
        self.now = stack.enter_context(patch.object(quotes, "now", return_value=NOW))
        self.download = stack.enter_context(patch.object(market, "download", side_effect=self.supply))
        self.release = Mock()
        self.job = updates.HistoryUpdate(threading.RLock(), self.release, 0)
        with closing(market.connect(True)) as conn, conn:
            for k in CODES:
                old = rows(DAYS[:-1] if k in updates.RETIRED else DAYS)
                conn.execute("INSERT INTO daily VALUES (?,?,?,?,?,?,?,?,?,?)", (
                    k, CODES[k], old[0][0], old[-1][0], len(old), DAYS[-1], "seed", "",
                    digest(old), encode(old)))
        self.original = self.db.read_bytes()

    def supply(self, code, end, *, start, limit, closed):
        self.assertNotIn(code, updates.RETIRED)
        self.assertEqual((end, start, limit), (MONDAY, DAYS[0], updates.LIMIT))
        return "fixture", rows(DAYS + [end])

    def run_job(self):
        self.job.stop.clear()
        self.job.state = self.job.status()
        self.job.run()
        return self.job.status()

    def unchanged(self):
        self.assertEqual(self.db.read_bytes(), self.original)
        self.assertEqual(market.history_end(), market.ASOF)
        self.release.assert_not_called()

    def test_weekend_intraday_and_holiday_skip(self):
        for day, hour in ((26, 16), (27, 22), (28, 15)):
            self.now.return_value = NOW.replace(day=day, hour=hour, minute=5)
            self.assertEqual(self.job.start()["sessions"], 0)
        self.assertFalse(updates.sessions("2026-12-31", NOW.replace(year=2027, month=1, day=1)))
        self.assertLessEqual(len(updates.sessions("2026-09-01", NOW)), updates.WINDOW)
        self.download.assert_not_called()
        self.unchanged()

    def test_append_and_reproduce_original_window(self):
        with self.assertRaises(ValueError):
            Settings(end=MONDAY)
        result = self.run_job()
        self.assertEqual((result["phase"], result["sessions"], result["added"]), ("done", 0, 3))
        self.assertEqual(Settings(end=MONDAY).end, MONDAY)
        self.assertEqual(Settings().end, DAYS[-1])
        self.assertEqual(market.history_end(), MONDAY)
        with closing(market.connect()) as conn:
            self.assertEqual(len(storage.check_records(conn)), len(CODES))
            for k in CODES:
                self.assertEqual(market.get(conn,k), rows(DAYS[:-1] if k in updates.RETIRED else DAYS+[MONDAY]))
        self.release.assert_called_once()
        self.assertEqual(self.job.start()["sessions"], 0)
        self.assertEqual(self.download.call_count, 3)

    def test_stale_response_or_changed_overlap_stops_before_writes(self):
        for response in (rows(DAYS), rows(DAYS + [MONDAY, "2026-12-29"]), rows(DAYS[1:] + [MONDAY])):
            self.download.side_effect = None
            self.download.return_value = "fixture", response
            self.assertEqual(self.run_job()["phase"], "failed")
            self.unchanged()

    def test_missing_prices_are_not_invented(self):
        def missing(code,end,**options):
            if code == "600000":
                return "fixture", rows(DAYS)
            return self.supply(code,end,**options)
        self.download.side_effect = missing
        self.assertIn("600000", self.run_job()["message"])
        self.unchanged()

        def halted(code,end,**options):
            if code == "600000":
                options["closed"].add(end)
            return missing(code,end,**options)
        self.download.side_effect = halted
        self.assertEqual(self.run_job()["added"], 2)
        with closing(market.connect()) as conn:
            self.assertEqual(market.get(conn, "600000"), rows(DAYS))

    def test_lost_connection_keeps_verified_memory_progress(self):
        def fail(code,end,**opts):
            if code == "600001":
                raise OSError("network failure")
            return self.supply(code,end,**opts)
        self.download.side_effect = fail
        self.assertEqual(self.run_job()["phase"], "failed")
        self.unchanged()
        self.download.side_effect = self.supply
        self.assertEqual(self.run_job()["phase"], "done")
        self.assertEqual([c.args[0] for c in self.download.call_args_list], ["hs300","600000","600001","600001"])

    def test_short_outage_retries_only_the_current_code(self):
        attempted = []
        def intermittent(code, end, **opts):
            attempted.append(code)
            if len(attempted) == 2:
                raise HTTPError("fixture",503,"unavailable",{},None)
            return self.supply(code,end,**opts)
        self.download.side_effect = intermittent
        with patch.object(self.job.stop,"wait",return_value=False) as wait:
            self.assertEqual(self.run_job()["phase"],"done")
            wait.assert_any_call(3)
        self.assertEqual(attempted,["hs300","600000","600000","600001"])
        self.release.assert_called_once()

    def test_rate_limit_or_retry_after_pauses_without_automatic_retries(self):
        for code,headers in [(429,{}),(503,{"Retry-After":"300"})]:
            self.download.reset_mock()
            self.download.side_effect = HTTPError("fixture",code,"later",headers,None)
            self.assertEqual(self.run_job()["phase"],"failed")
            self.assertEqual(self.download.call_count,1)
            self.unchanged()

    def test_cancellation_and_no_second_worker(self):
        ready, finish = threading.Event(), threading.Event()

        def slow(code,end,**opts):
            ready.set()
            finish.wait(3)
            return self.supply(code,end,**opts)
        self.download.side_effect = slow
        self.assertEqual(self.job.start()["phase"], "checking")
        try:
            self.assertTrue(ready.wait(3))
            self.assertEqual(self.job.start()["phase"], "running")
            self.assertEqual(self.job.cancel()["phase"], "stopping")
        finally:
            finish.set()
            for thread in threading.enumerate():
                if thread.name == "history-update":
                    thread.join(4)
        self.assertEqual(self.job.status()["phase"], "paused")
        self.assertEqual(self.download.call_count, 1)
        self.unchanged()

    def test_rollback_after_first_physical_update(self):
        with closing(market.connect(True)) as conn, conn:
            conn.execute("""CREATE TRIGGER rollback_probe BEFORE UPDATE ON daily
                          WHEN OLD.code='600000' BEGIN SELECT RAISE(ABORT,'failed'); END""")
        self.original = self.db.read_bytes()
        self.assertEqual(self.run_job()["phase"], "failed")
        self.unchanged()

    def test_low_space_or_external_changes_do_not_overwrite(self):
        with patch.object(storage, "check_space", side_effect=RuntimeError("low space")):
            self.assertEqual(self.run_job()["phase"], "failed")
        self.download.assert_not_called()
        self.unchanged()

        def concurrent(code,end,**opts):
            if code == "600001":
                with sqlite3.connect(self.db) as conn:
                    conn.execute("UPDATE daily SET sha256='changed' WHERE code=?", (code,))
                conn.close()
            return self.supply(code,end,**opts)
        self.download.side_effect = concurrent
        self.assertEqual(self.run_job()["phase"], "failed")
        with closing(market.connect()) as conn:
            self.assertEqual(conn.execute("SELECT sha256 FROM daily WHERE code='600001'").fetchone(), ("changed",))
            self.assertEqual(market.get(conn,"hs300"), rows(DAYS))
        self.release.assert_not_called()
