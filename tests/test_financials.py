"""Synthetic reports. No network or personal files."""
import json
import unittest
from datetime import datetime
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from research import financials as f, preferences

TODAY = "2026-12-25"


def cn(end, revenue=20, cash=2, unit="CNY"):
    return dict(SECUCODE="600000.SH", REPORT_DATE=end, NOTICE_DATE=end, CURRENCY=unit,
                TOTALOPERATEREVE=revenue, NETCASH_OPERATE_PK=cash, ROEJQ=0, PARENTNETPROFIT=-7)


class ReportsTest(unittest.TestCase):
    def setUp(self):
        f._load.cache_clear()
        self.addCleanup(f._load.cache_clear)

    def test_trailing_rolls_annual_and_ytd_only(self):
        data = [cn("2025-09-30", 40, 8), cn("2026-09-30", 55, 7), cn("2025-12-31", 65, 10)]
        r,annual,prior = f.parse("600000.SH",data,{},TODAY)
        self.assertEqual((r["revenue_ttm"],r["cash_ttm"],r["profit"],r["roe"]),(80,9,-7,0))
        self.assertEqual(annual["revenue_ttm"],65)
        self.assertNotIn("cash_ttm",prior)
        data[0]["CURRENCY"] = "USD"
        self.assertNotIn("revenue_ttm", f.parse("600000.SH",data,{},TODAY)[0])

    def test_profit_and_recurring_profit_are_distinct_and_require_all_inputs(self):
        rows = [dict(cn(end), PARENTNETPROFIT=p, KCFJCXSYJLR=k) for end, p, k in (
            ("2026-09-30",90,60), ("2025-12-31",45,30), ("2025-09-30",-5,40))]
        latest, annual, prior = f.parse("600000.SH",rows,{},TODAY)
        self.assertEqual((latest["profit_ttm"],latest["recurring_ttm"]),(140,50))
        self.assertEqual((annual["profit_ttm"],annual["recurring_ttm"]),(45,30))
        self.assertNotIn("profit_ttm",prior)
        rows[-1]["KCFJCXSYJLR"] = None
        latest = f.parse("600000.SH",rows,{},TODAY)[0]
        self.assertNotIn("recurring_ttm",latest)
        self.assertEqual(latest["profit_ttm"],140)
        rows[1]["CURRENCY"] = "USD"
        self.assertNotIn("profit_ttm",f.parse("600000.SH",rows,{},TODAY)[0])

    def test_future_mismatched_and_corrupt_rows_are_not_used(self):
        data = [cn("2026-09-30", "nan", True),
                dict(cn("2026-09-30"),NOTICE_DATE="2027-01-01"),
                dict(cn("2026-03-31"),NOTICE_DATE=""),
                dict(cn("2026-09-30"),SECUCODE="000001.SZ"),
                dict(cn("2026-02-31"),NOTICE_DATE=TODAY),cn("2026-12-31")]
        reports = f.parse("600000.SH",data,{},TODAY)
        self.assertEqual(len(reports),1)
        self.assertIsNone(reports[0]["revenue"])
        self.assertIsNone(reports[0]["cash"])
        json.dumps(reports,allow_nan=False)

    def test_hk_currency_matched_to_native_income_not_quote_or_summary(self):
        start,end="2026-01-01","2026-09-30"
        indicator=dict(SECUCODE="00981.HK",START_DATE=start,REPORT_DATE=end,CURRENCY="HKD",
                       OPERATE_INCOME=700,HOLDER_PROFIT=35,BASIC_EPS=.7,BPS=22,ROE_AVG=8)
        native={(start,end):dict(currency="USD",revenue=100,profit=5,eps=.1)}
        r=f.parse("00981.HK",[indicator],native,TODAY)[0]
        self.assertEqual((r["currency"],r["revenue"],r["profit"],r["eps"],r["roe"]),("USD",100,5,.1,8))
        self.assertNotIn("bps",r)
        self.assertNotIn("revenue_ttm",r)
        for wrong in ({}, {("2026-07-01",end):native[start,end]}):
            row=f.parse("00981.HK",[indicator],wrong,TODAY)[0]
            self.assertIsNone(row["currency"])
            self.assertNotIn("revenue",row)
            self.assertEqual(row["roe"],8)

    def test_mismatched_currency_for_one_period_hides_amounts(self):
        item = dict(START_DATE="2026-01-01",REPORT_DATE="2026-09-30",CURRENCY_CODE="USD",
                    STD_ITEM_CODE="004001999",AMOUNT=80)
        with patch.object(f,"_query",return_value=[item,dict(item,STD_ITEM_CODE="004025002",CURRENCY_CODE="HKD")]):
            self.assertIsNone(f._hk_income("00981.HK")[item["START_DATE"],item["REPORT_DATE"]]["currency"])

    def test_cached_public_request_and_fields_are_scoped(self):
        with patch.object(f.quotes,"fetch",return_value=json.dumps({"success":True,"result":{"data":[cn("2026-09-30")]}}).encode()) as fetch:
            a=f._load("600000.SH",TODAY,20)
            self.assertIs(f._load("600000.SH",TODAY,20),a)
            self.assertEqual(fetch.call_count,1)
            q=parse_qs(urlsplit(fetch.call_args.args[0]).query)
            self.assertEqual(q["filter"],['(SECUCODE="600000.SH")'])
            self.assertNotIn("ALL",q["columns"])
            self.assertEqual(q["pageSize"],["13"])
            for code in ("sh600000","159516","588170","60000X",None,"00981.HK"):
                with self.assertRaises(ValueError):
                    f.financials(code)
            self.assertEqual(fetch.call_count,1)

    def test_detail_depth_does_not_replace_lightweight_comparison_cache(self):
        rows = [cn(f"{year}-{end}") for year in range(2025, 2011, -1)
                for end in ("12-31", "09-30", "06-30", "03-31")]
        payload = json.dumps({"success": True, "result": {"data": rows}}).encode()
        with patch.object(f.quotes, "fetch", return_value=payload) as fetch, \
                patch.object(f.quotes, "now", return_value=datetime.fromisoformat(TODAY)):
            short = f.financials("600000")
            detail = f.financials("600000", expanded=True)
            self.assertEqual(len(short["reports"]), 13)
            self.assertEqual(len(detail["reports"]), 52)
            self.assertEqual(short["reports"][:5], detail["reports"][:5])
            self.assertIs(short, f.financials("600000"))
            self.assertEqual([parse_qs(urlsplit(call.args[0]).query)["pageSize"]
                              for call in fetch.call_args_list], [["13"], ["52"]])

    def test_extra_fields_round_trip_and_validate(self):
        grid=dict(mode="custom",custom=["dividend_yield","pe","ytd","imbalance"],order="ret20",metric="ret20",asc=True)
        preferences.validate_grid(grid)
        preferences.validate_grid(dict(grid,stocks=["pb","pe","market_cap","float_shares"],
                                      funds=["ratio","average","ret5","ytd"]))
        for bad in (["pe"],["pe","pe","pb","market_cap"],["ytd","market_cap","prev","pb"],
                    ["pe","pb","market_cap",{}],"test"):
            with self.assertRaises(ValueError):
                preferences.validate_grid(dict(grid,stocks=bad))
        with self.assertRaises(ValueError):
            preferences.validate_grid(dict(grid,funds=["pe","ratio","high52","low52"]))
