import json
import unittest
from unittest.mock import patch

from research import capital, capital_backup as backup
from research.publicfeed import Snapshots


CODE = "603986"
EARLY, LATE = "2025-12-25", "2025-12-26"
VALUES = ["1293.21万", "0.36%", "10035.05万", "2.79%", "-8603.97万", "-2.39%", "-2724.28万", "-0.76%"]


def table(*records, code=CODE):
    def tr(row):
        return "<tr>" + "".join(f"<td class='num'>{x}</td>" for x in row) + "</tr>"
    head = tr(["日期", "超大单净流入", "大单净流入", "中单净流入", "小单净流入"])
    head += tr(["净额", "净占比"] * 4)
    body = "".join(tr(r) for r in records)
    return (f"<h1>兆易创新({code})资金流向</h1><table>ignore</table>"
            f'<table class="globalTable zjlx-table"><thead>{head}</thead><tbody>{body}</tbody></table>')


def page():
    return table([LATE, *VALUES], [EARLY, *VALUES])


def daily(*rows, code=CODE, key="day", price="198.50", stamp="20251226150000"):
    symbol = ("sh" if code.startswith("6") else "sz") + code
    quote = [""] * 31
    quote[2:5] = [code, price, "196.20"]
    quote[30] = stamp
    return json.dumps({"code": 0, "data": {symbol: {key: rows, "qt": {symbol: quote}}}})


BAR = [LATE, "198", "198.50", "202.18", "196.68", "181224"]


class CapitalBackupTests(unittest.TestCase):
    def test_table_units_order_all_four_buckets_and_source(self):
        result = backup.parse(CODE, page())
        self.assertEqual((result["name"], result["code"], result["source"]), ("兆易创新", CODE, "证券之星"))
        self.assertEqual(result["url"], "https://stock.quote.stockstar.com/capital_603986.shtml")
        self.assertEqual([r["date"] for r in result["rows"]], [EARLY, LATE])
        self.assertEqual(result["rows"][-1], dict(date=LATE, huge=12932100, large=100350500,
                         medium=-86039700, small=-27242800, main=113282600, ratio=3.15,
                         close=None, change=None))

    def test_mismatch_and_ambiguous_values_are_not_silently_accepted(self):
        bad = [table([LATE, *VALUES], code="000001"), page().replace("超大单净流入", "小单净流入"),
               page().replace("净占比", "成交额"), page().replace("万", "元"),
               page().replace("1293.21万", "--"), page().replace("0.36%", "36%"),
               page().replace("-8603.97万", "-8000.00万"), "<!--" + page() + "-->",
               table(["2025-02-29", *VALUES]), table(["2999-01-01", *VALUES])]
        for html in bad:
            with self.subTest(html=html[:38]), self.assertRaises(LookupError):
                backup.parse(CODE, html)
        clash = table([LATE, *VALUES], [LATE, *VALUES[2:4], *VALUES[:2], *VALUES[4:]])
        with self.assertRaises(LookupError):
            backup.parse(CODE, clash)

    def test_duplicate_and_broken_rows_do_not_displace_good_days(self):
        data = table([LATE, *VALUES], [EARLY, "残缺"], [LATE, *VALUES])
        self.assertEqual(len(backup.parse(CODE, data)["rows"]), 1)

    def test_missing_dates_only_and_local_precedence(self):
        remote = daily([EARLY, *BAR[1:]], BAR)
        with patch.object(backup, "_local", return_value={EARLY: (196.20, -1.87)}), \
                patch.object(backup, "read", side_effect=[page(), remote]) as read:
            result = backup.history(CODE)
        self.assertEqual(read.call_count, 2)
        self.assertIn(f"sh{CODE},day,{LATE},{LATE},10,", read.call_args.args[0])
        self.assertEqual([(r["close"], r["change"]) for r in result["rows"]],
                         [(196.20, -1.87), (198.50, 1.17)])
        self.assertIn("舍入", result["note"])
        self.assertIn("不复权", result["note"])

    def test_sparse_missing_closes_need_the_span_between_dates(self):
        first = '2025-11-27'
        with patch.object(backup, "read", return_value=daily([first, *BAR[1:]], BAR)) as read:
            self.assertEqual(set(backup._recent(CODE, {first, LATE})), {first, LATE})
            self.assertIn(f"sh{CODE},day,{first},{LATE},30,", read.call_args.args[0])
        self.assertIsNone(backup.number(True))
        self.assertIsNone(backup.number(False))

    def test_local_reference_is_used_and_complete_local_bars_need_no_remote_prices(self):
        bars = [[EARLY, 198, 199.93, 200, 197, 206.50, 30], [LATE, 198, 198.50, 201, 196, 196.20, 40]]
        with patch.object(backup.market, "DB") as db, patch.object(backup.market, "connect") as connect, \
                patch.object(backup.market, "get", return_value=bars) as get, \
                patch.object(backup, "read", return_value=page()) as read:
            db.is_file.return_value = True
            result = backup.history(CODE)
        self.assertEqual(read.call_count, 1)
        get.assert_called_once_with(connect.return_value, CODE)
        connect.return_value.close.assert_called_once()
        self.assertEqual([r["change"] for r in result["rows"]], [-3.18, 1.17])

    def test_no_unrelated_adjusted_or_conflicting_prices(self):
        for remote in [daily(BAR, code="000001"), daily(BAR, key="qfqday"),
                       daily(BAR).replace('"603986"', '"000001"'),
                       daily([LATE, 198, 350, 201, 196, 30]), daily([LATE, *BAR[1:5], 0]),
                       daily(["2025-12-24", *BAR[1:]]), daily(BAR, [LATE, 198, 199, 201, 196, 30]),
                       LookupError("日线服务不可用")]:
            with self.subTest(response=str(remote)[:34]), patch.object(backup, "_local", return_value={}), \
                    patch.object(backup, "read", side_effect=[page(), remote]):
                result = backup.history(CODE)
            self.assertTrue(all(r["close"] is None and r["change"] is None for r in result["rows"]))
            self.assertEqual(len(result["rows"]), 2)

    def test_no_synthetic_change_for_wrong_reference_date_or_price(self):
        for remote in [daily(BAR, stamp="20251225150000"), daily(BAR, price="191.00")]:
            with patch.object(backup, "_local", return_value={}), \
                    patch.object(backup, "read", side_effect=[page(), remote]):
                rows = backup.history(CODE)["rows"]
            self.assertEqual([(r["close"], r["change"]) for r in rows], [(None, None), (198.50, None)])

    def test_invalid_identifiers_and_total_failure_raise_lookup_error(self):
        with patch.object(backup, "read", side_effect=OSError("连接中断")) as read:
            for code in ["00700", "159516", "588170", "../603986", None]:
                with self.assertRaises(LookupError):
                    backup.history(code)
            read.assert_not_called()
            with self.assertRaises(LookupError):
                backup.history(CODE)
            self.assertEqual(read.call_count, 1)

    def test_primary_failure_switches_the_complete_series_and_reuses_cached_backup(self):
        with patch.object(capital.capital_store, "snapshot", return_value=None), \
                patch.object(capital.capital_store, "save"), \
                patch.object(capital, "_cache", Snapshots(2, 90, 600)), \
                patch.object(capital, "read", side_effect=LookupError("主源断开")) as primary, \
                patch.object(backup, "_local", return_value={EARLY: (196.20, -1.87)}), \
                patch.object(backup, "read", side_effect=[page(), daily(BAR)]) as fallback:
            result = capital.history(CODE)
            self.assertEqual(capital.history(CODE), result)
        self.assertEqual(primary.call_count, 1)
        self.assertEqual(fallback.call_count, 2)
        self.assertEqual(result["source"], "证券之星")
        self.assertFalse(result["stale"])
        self.assertEqual([r["date"] for r in result["rows"]], [EARLY, LATE])
