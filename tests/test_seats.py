"""Disclosure scopes and ranked sides. All provider responses are synthetic."""
import datetime as dt
import json
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from research import seats as s

DAY = "2025-01-03"
NOW = dt.datetime(2025, 1, 6, 14, 30)


def filing(n, code="000001", reason="日振幅达到15%", buy=120, sell=30, net=90):
    return dict(TRADE_DATE=DAY + " 00:00:00", SECURITY_CODE=code, SECUCODE=code + ".SZ", TRADE_ID=n,
                SECURITY_NAME_ABBR="样本公司", SECURITY_TYPE_CODE="058001001", EXPLANATION=reason,
                CHANGE_RATE=5, CLOSE_PRICE=8.25, BILLBOARD_BUY_AMT=buy, BILLBOARD_SELL_AMT=sell,
                BILLBOARD_NET_AMT=net)


def seat(row, buy=20, sell=5, office="1001", name="示例证券深圳分公司"):
    return dict(TRADE_DATE=row["TRADE_DATE"], TRADE_ID=str(row["TRADE_ID"]), SECUCODE=row["SECUCODE"],
                SECURITY_CODE=row["SECURITY_CODE"], OPERATEDEPT_NAME=name, OPERATEDEPT_CODE=office,
                BUY=buy, SELL=sell)


class Disclosures(unittest.TestCase):
    def setUp(self):
        for cache in (s._calendars, s._boards):
            cache.clear()
            self.addCleanup(cache.clear)
        now = patch.object(s.quotes, "now", return_value=NOW)
        fetch = patch.object(s.quotes, "fetch", side_effect=AssertionError("offline"))
        now.start()
        self.addCleanup(now.stop)
        self.fetch = fetch.start()
        self.addCleanup(fetch.stop)

    def test_split_periods_collapse_reasons_and_use_only_ranked_side(self):
        single = filing(1)
        second = filing(2, reason="日换手率达到20%")
        multi = filing(3, reason="连续三个交易日内涨幅偏离值累计达到20%", buy=100, sell=600, net=-500)
        extra = filing(4, code="000002")
        convertible = dict(filing(5), SECURITY_TYPE_CODE="060")
        result = s._combine(DAY, [single, second, multi, extra, convertible],
                            [seat(single), seat(second), seat(multi, 90), seat(extra, 10),
                             seat(single, 70, office="0", name="机构专用")],
                            [seat(single, 999, 4), seat(second, 999, 4), seat(multi, 0, 200)])
        self.assertEqual([(r["period"], r["net"]) for r in result["rows"]],
                         [("day", 90), ("multi", -500), ("day", 90)])
        first = result["rows"][0]
        self.assertEqual((len(first["reasons"]), first["change"], first["buyers"][0]["name"]),
                         (2, .05, "机构专用"))
        self.assertEqual(len(result["branches"]), 1)
        office = result["branches"][0]
        self.assertEqual((office["count"], office["buy"], office["sell"]), (2, 30, 4))
        self.assertEqual(office["stocks"][1], dict(code="000002", buy=10, sell=None))
        self.assertEqual(result["incomplete"], 1)

    def test_ambiguous_day_and_special_disclosures_do_not_pollute_rank(self):
        a, b = filing(1), filing(2, net=85, sell=35)
        credit = filing(3, "000002", reason="单只标的的当日融资买入数量达到50%", sell=None, net=120)
        group = filing(4, "000003", reason="严重异常期间跌幅偏离值累计达到50%", net=0)
        packet = s._combine(DAY, [a, b, credit, group],
                            [seat(a), seat(b), seat(credit), seat(group, name="自然人")], [])
        self.assertEqual(packet["excluded"], 1)
        self.assertEqual(packet["branches"], [])
        self.assertEqual([(r["kind"], r["period"], r["net"]) for r in packet["rows"][2:]],
                         [("credit", "day", None), ("groups", "multi", None)])

    def test_different_multi_day_windows_are_never_collapsed_on_equal_amounts(self):
        short = filing(1, reason="连续三个交易日内涨幅偏离值累计达到20%")
        long = filing(2, reason="连续10个交易日内涨幅偏离值累计达到100%")
        result = s._combine(DAY, [short, long], [seat(short), seat(long)], [])
        self.assertEqual([r["period"] for r in result["rows"]], ["multi", "multi"])
        self.assertEqual(result["branches"], [])

    def test_realistic_request_and_memory_cache(self):
        row = filing(1)
        def fetch(url, **kwargs):
            query = parse_qs(urlsplit(url).query)
            if query["columns"] == ["TRADE_DATE"]:
                self.assertIn(query["filter"][0], ['(SECURITY_TYPE_CODE="058001001")',
                                                  '(SECURITY_TYPE_CODE="058001001")(SECURITY_CODE="000001")'])
                rows = [dict(TRADE_DATE=DAY)] * 2
            else:
                self.assertEqual(query["filter"], [f"(TRADE_DATE='{DAY}')"])
                rows = [row] if query["reportName"] == [s.DETAIL] else [seat(row)]
            return json.dumps(dict(success=True, code=0, result=dict(count=len(rows), data=rows)))
        self.fetch.side_effect = fetch
        packet = s.board(code="000001")
        self.assertEqual((packet["dates"], packet["day"], packet["focus"]), ([DAY], DAY, "000001"))
        self.assertFalse(packet["stale"])
        self.assertEqual(s.board()["branches"], packet["branches"])
        self.assertEqual(self.fetch.call_count, 5)

    def test_unknown_stock_and_no_disclosure_day(self):
        self.fetch.side_effect = None
        self.fetch.return_value = '{"code":9201,"result":null}'
        with patch.object(s, "_dates", side_effect=lambda code: [] if code else [DAY]):
            result = s.board(code="000099")
            self.assertEqual((result["rows"], result["focus"]), ([], "000099"))
            self.assertFalse(result["stale"])
            self.assertEqual(self.fetch.call_count, 1)

    def test_fetch_error_does_not_masquerade_as_empty_or_change_dates(self):
        with patch.object(s, "_dates", return_value=[DAY]), patch.object(s, "_load", return_value={"day": DAY}):
            s.board()
        self.fetch.side_effect = TimeoutError()
        with patch.object(s.time, "monotonic", return_value=10**12):
            self.assertTrue(s.board()["stale"])
            with self.assertRaises(LookupError):
                s.board("2025-01-02")

    def test_partial_side_preserves_totals_and_marks_missing(self):
        row = filing(1)
        def records(day, report):
            if report == s.SELL:
                raise LookupError(s.UNAVAILABLE)
            return [row] if report == s.DETAIL else [seat(row)]
        with patch.object(s, "_records", side_effect=records):
            packet = s._load(DAY)
        self.assertEqual(packet["missing"], ["卖榜"])
        self.assertEqual(packet["rows"][0]["net"], 90)
        self.assertIsNone(packet["branches"][0]["sell"])

    def test_full_busy_day_paginates_and_rejects_a_shifting_snapshot(self):
        rows = [seat(filing(i + 1)) for i in range(730)]
        with patch.object(s, "_request", side_effect=[(rows[:500], 730), (rows[500:], 730)]) as get:
            self.assertEqual(s._records(DAY, s.BUY), rows)
            self.assertEqual([call.args[3:5] for call in get.call_args_list], [(500, 1), (500, 2)])
        with patch.object(s, "_request", side_effect=[(rows[:500], 730), (rows[500:729], 729)]):
            with self.assertRaises(LookupError):
                s._records(DAY, s.BUY)

    def test_market_coverage_counts_codes_and_respects_short_buy_ranking(self):
        ordinary = filing(1)
        multi = filing(2, reason="连续三个交易日内，涨幅偏离值累计达到20%")
        sh = dict(filing(3, "600000"), SECUCODE="600000.SH")
        docs = [ordinary, multi, sh]
        packet = s._combine(DAY, docs, [seat(row) for row in docs], [seat(row) for row in docs])
        self.assertEqual(packet["markets"], {"SZ": 1, "SH": 1, "BJ": 0})
        self.assertEqual(packet["incomplete"], 0)

    def test_market_rollout_refresh_cooldown_and_same_date_fallback(self):
        first = dict(day=DAY, rows=[1], markets={"SZ": 1})
        second = dict(day=DAY, rows=[1, 2], markets={"SZ": 1, "SH": 1})
        empty = dict(day=DAY, rows=[], markets={})
        with patch.object(s, "_dates", return_value=[DAY]), patch.object(s.time, "monotonic") as clock, \
                patch.object(s, "_load", side_effect=[first, second, first, empty, second]) as load:
            clock.return_value = 1
            self.assertEqual(s.board()["rows"], [1])
            clock.return_value = 10
            self.assertEqual(s.board(refresh=True)["rows"], [1])
            self.assertEqual(load.call_count, 1)
            clock.return_value = 18
            self.assertEqual(s.board(refresh=True)["rows"], [1, 2])
            for now in [35, 51]:
                clock.return_value = now
                old = s.board(refresh=True)
                self.assertTrue(old["stale"])
                self.assertEqual(old["rows"], [1, 2])
            clock.return_value = 70
            self.assertFalse(s.board(refresh=True)["stale"])
            self.assertEqual(load.call_count, 5)

    def test_bad_dates_cross_ticker_and_partial_page_are_rejected(self):
        for day, code in (("2025-02-31", ""), ("2025-01-07", ""), ("20250103", ""),
                          ("", "000001)"), ("", "１２３４５６"), (False, "")):
            with self.assertRaises(ValueError):
                s.board(day, code)
        self.fetch.assert_not_called()
        with patch.object(s, "_request", return_value=([filing(1)], 2)):
            with self.assertRaises(LookupError):
                s._records(DAY, s.DETAIL)
        with patch.object(s, "_request", return_value=([filing(1)], 1)):
            with self.assertRaises(LookupError):
                s._records("2025-01-02", s.DETAIL)
        with self.assertRaises(LookupError):
            s._combine(DAY, [dict(filing(1), SECUCODE="000002.SZ")], [], [])


if __name__ == "__main__":
    unittest.main()
