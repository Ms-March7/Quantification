"""Offline regression checks for checkpoint completeness and short-lived gaps."""
import datetime as dt
import unittest
from unittest.mock import patch

from research import etf_monitor as monitor


DAY = "2026-12-29"


def clock(hms):
    return dt.datetime.fromisoformat(f"{DAY}T{hms}+08:00")


class GapTest(unittest.TestCase):
    def test_lunch_and_auction_boundaries(self):
        for stamp, expected in (("09:35:59", ""), ("09:36:00", "09:35"), ("13:05:35", "11:30"),
                                ("13:06:00", "13:05"), ("15:00:29", "14:55"), ("15:00:30", "15:00")):
            self.assertEqual(monitor.pulse_cutoff(clock(stamp), DAY), expected)

    def test_missing_boundary_never_joins_two_periods_and_shortens_cache(self):
        times = list(monitor.checkpoints())
        day = {"date": DAY, "rows": [{"time": t, "amount": i * 100}
                                     for i, t in enumerate(times) if t != "10:15"]}
        pkt = monitor.activity([day], clock("16:00:00"))
        self.assertEqual((pkt["through"], pkt["gaps"]), ("15:00", 2))
        self.assertEqual(len(pkt["rows"]), 46)
        self.assertFalse({"10:15", "10:20"}.intersection(x["time"] for x in pkt["rows"]))
        monitor.release()
        self.addCleanup(monitor.release)
        key = ("pulse", "510500", DAY, "15:00")
        with patch.object(monitor.time, "monotonic") as timer:
            timer.return_value = 1
            self.assertEqual(monitor.cached(key, 300, lambda: pkt), pkt)
            timer.return_value = 30
            self.assertIs(monitor.cached(key, 300, lambda: self.fail("too soon")), pkt)
            timer.return_value = 47
            self.assertEqual(monitor.cached(key, 300, lambda: {"gaps": 0}), {"gaps": 0})


if __name__ == "__main__":
    unittest.main()
