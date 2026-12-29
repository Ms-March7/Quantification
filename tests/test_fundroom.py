"""Offline source and unit checks for fund NAVs, LOF and daily capital flow."""
import json
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import Mock, patch

from research import capital, fundroom, instruments, publicfeed


class DirectoryChecks(unittest.TestCase):
    def test_cycles_are_complete_and_held_separate_from_names(self):
        lib = instruments.directory()
        self.assertEqual(lib["trading"].keys(), lib["funds"].keys())
        self.assertEqual(list(lib["trading"].values()).count("T+0"), 351)
        self.assertEqual(len(lib["lof"]), 403)
        self.assertFalse(set(lib["lof"]) & lib["funds"].keys())
        self.assertIn("白酒", lib["lof"]["161725"])
        for code in ("513310", "159747", "159934", "159980", "511880", "511360", "159941", "159920"):
            self.assertEqual(lib["trading"][code], "T+0", code)
        for code in ("517000", "159562", "159516", "588170", "562060", "510500"):
            self.assertEqual(lib["trading"][code], "T+1", code)

    def test_two_date_feed_preserves_missing_values_and_previous_nav(self):
        rows = [["000001", "股票基金", "GP", "1.07", "1.20", "1.09", "1.22", "-0.02", "-1.83"],
                ["501018", "场内原油", "YY", "", "", "1.99", "2.13", "", ""],
                ["002000", "待披露", "DPL", "", "", "", "", "", ""]]
        raw = 'var db={a:[,],datas:' + json.dumps(rows) + ',record:"3",showday:["2026-12-28","2026-12-25"]}'
        latest, result = fundroom._daily(raw)
        self.assertEqual(latest, "2026-12-28")
        self.assertEqual(result["000001"][2:], (1.07, 1.2, -1.83, latest))
        self.assertEqual(result["501018"][2:], (1.99, 2.13, None, "2026-12-25"))
        self.assertIsNone(result["002000"][-1])
        with self.assertRaises(LookupError):
            fundroom._daily(raw.replace('record:"3"', 'record:"4"'))

    def test_rollover_uses_matching_disclosures_only(self):
        row = ["混合", "混合型", "HH", 1.15, 1.28, None, "2026-12-28", False]
        for stamp, nav, cum, expected in (("2026-12-28", "1.15", "1.28", -1.2),
                                         ("2026-12-25", "1.15", "1.28", None),
                                         ("2026-12-28", "1.14", "1.28", None),
                                         ("2026-12-28", "1.15", "1.22", None)):
            rank = 'var rankData={datas:["000001,混合,HH,' + f'{stamp},{nav},{cum},-1.2,0' + '"]}'
            values = fundroom._supplement({"000001": row}, rank)
            self.assertEqual(values.get("000001"), expected)
        rank = 'var rankData={datas:["000001,混合,HH,2026-12-28,1.15,1.28,-1.2"]}'
        doc = dict(otc={"000001": row}, lof={}, fetched="a", supplement=True)
        with patch.object(fundroom._catalog, "get", return_value=doc), \
                patch.object(fundroom, "_changes", fundroom.Snapshots(1, 60, 90)), \
                patch.object(fundroom, "read", return_value=rank) as reader:
            first = fundroom.changes()
            self.assertEqual(first["values"], {"000001": -1.2})
            self.assertIs(first, fundroom.changes())
            self.assertIsNone(row[5])
            reader.assert_called_once()
            doc.update(fetched="b", supplement=False)
            self.assertEqual(fundroom.changes(), {"stamp": "b", "values": {}})
            reader.assert_called_once()

    def test_fund_pages_keep_valid_matches_and_retry_only_the_missing_page(self):
        row = ["样例", "混合型", "HH", 1.15, 1.28, None, "2026-12-28", False]
        doc = dict(otc={"000001":row,"000002":row}, lof={"161725":row}, fetched="a", supplement=True)
        calls = {1:0,2:0}

        def read(url, *args, **kwargs):
            page = 2 if "&pi=2&" in url else 1
            calls[page] += 1
            if page == 1 and calls[page] == 1:
                raise LookupError("timeout")
            codes = ["161725"] if page == 2 else ["000001","000002"]
            data = json.dumps([c+",样例,HH,2026-12-28,1.15,1.28,-1.20" for c in codes])
            return "var rankData={datas:"+data+",allRecords:3,pageIndex:"+str(page)+",allPages:2};"

        with patch.object(fundroom._catalog,"get",return_value=doc), \
             patch.object(fundroom,"_changes",fundroom.Snapshots(5,60,90)), \
             patch.object(fundroom,"RANK_SIZE",2),patch.object(fundroom,"read",side_effect=read):
            part = fundroom.changes()
            self.assertTrue(part["incomplete"])
            self.assertEqual(part["values"],{"161725":-1.2})
            both = fundroom.changes()
            self.assertFalse(both["incomplete"])
            self.assertEqual(set(both["values"]),{"000001","000002","161725"})
            self.assertEqual(calls,{1:2,2:1})
            self.assertIsNone(row[5])

    def test_rank_pages_reject_truncated_misnumbered_or_duplicate_content(self):
        source = 'var rankData={datas:["000001,foo","000002,bar"],allRecords:3,pageIndex:1,allPages:2};'
        with patch.object(fundroom, "_changes", fundroom.Snapshots(5,60,90)), \
             patch.object(fundroom, "RANK_SIZE", 2), patch.object(fundroom, "read") as reader:
            for a,b in (("000002","000001"), ("000001","000003"), ('"000001,foo",',''),
                        ("pageIndex:1","pageIndex:2"),("allPages:2","allPages:3")):
                reader.return_value = source.replace(a,b)
                with self.assertRaises(LookupError):
                    fundroom._rank_page({},"a",1)

    def test_empty_money_rank_does_not_replace_floating_nav(self):
        names = {"007869": ("浮动示例", "货币型-浮动净值", "F")}
        nav = {"007869": ("浮动示例", "F", 113.7444, 113.7444, 0, "2026-12-28")}
        money = {"007869": ("浮动示例", "F", None, None, None, "2026-12-28")}
        shares, _ = fundroom._build(names, nav, money)
        self.assertEqual(shares["007869"][3:], [113.7444, 113.7444, 0, "2026-12-28", False])

    def test_funds_are_not_equity_quotes_or_etfs(self):
        names = fundroom._name_map('var r = [["000001","HX","华夏成长混合","混合型"],'
                                   '["000051","LJ","指数ETF联接","指数型"],'
                                   '["511880","ET","货币ETF","货币型"],'
                                   '["007869","FD","浮动净值货币","货币型"]]; alert(1);')
        def entry(k):
            return (k, "", 1.42, 1.45, 1, "2026-01-05")
        daily = {k: entry(k) for k in [*names, "161725"]}
        funds, listed = fundroom._build(names, daily, {"000198": ("货币", "HB", .2, .74, None, "2026-01-05")})
        self.assertNotIn("511880", funds)
        self.assertNotIn("161725", funds)
        self.assertEqual(listed["161725"][3:5], [1.42, 1.45])
        self.assertEqual(funds["000001"][0], "华夏成长混合")
        self.assertIn("000051", funds)
        self.assertFalse(funds["007869"][7])
        self.assertEqual(funds["000198"][3:8], [.2, .74, None, "2026-01-05", True])
        with self.assertRaises(json.JSONDecodeError):
            fundroom._name_map("var r = console.log(1)")

    def test_money_rank_and_floating_nav_are_different(self):
        row = dict(FCODE="000198", SHORTNAME="余额", FSRQ="2026-12-28", DWJZ="0.2041", LJJZ="0.7420")
        raw = json.dumps(dict(ErrCode=0, TotalCount=1, Data=[row]))
        self.assertEqual(fundroom._money(raw)["000198"][2:5], (.2041, .742, None))
        for is_new in [False, True]:
            doc = dict(Data=dict(LSJZList=[dict(row, JZZZL="0.15")], FundType="005", isNewType=is_new))
            money, values = fundroom._recent(json.dumps(doc))
            self.assertEqual(money, not is_new)
            self.assertEqual(values["2026-12-28"][0][2], .15 if is_new else None)

    def test_chart_aligns_cumulative_values_by_day_and_checks_identity(self):
        raw = ('var fS_code="161725";var ishb=false;var Data_netWorthTrend = '
               '[{"x":1798128000000,"y":2.01,"equityReturn":0.1},'
               '{"x":1798387200000,"y":2.21,"equityReturn":9.95}];'
               'var Data_ACWorthTrend=[[1798387200000,3.11]];')
        money, rows = fundroom._trend("161725", raw)
        self.assertFalse(money)
        self.assertEqual(rows["2026-12-28"], [2.21, 3.11, 9.95, ""])
        self.assertIsNone(rows["2026-12-25"][1])
        with self.assertRaises(LookupError):
            fundroom._trend("501018", raw)
        wrapped = 'var ishb=true;var fS_code="000198";var Data_millionCopiesIncome=[[1798387200000,0.2]];'
        wrapped += 'var Data_sevenDaysYearIncome=[[1798387200000,0.77]];'
        money, rows = fundroom._trend("000198", wrapped)
        self.assertTrue(money)
        self.assertEqual(rows["2026-12-28"], [.2, .77, None, ""])

    def test_short_history_is_flagged_and_mismatched_units_do_not_merge(self):
        nav = dict(FSRQ="2026-12-28", DWJZ="0.6156", LJJZ="2.3317", JZZZL="-0.53", SGZT="暂停申购")
        recent = json.dumps(dict(ErrCode=0, Data=dict(FundType="001", LSJZList=[nav])))
        with patch("research.fundroom.read", side_effect=lambda url,*a,**kw: recent if "/f10/" in url else ""):
            doc = fundroom._load_history("161725")
            self.assertTrue(doc["short"])
            self.assertEqual(doc["status"][0], "暂停申购")
            self.assertEqual(doc["rows"][0][3], -.53)
        money = 'var ishb=true;var fS_code="000198";var Data_sevenDaysYearIncome=[[1798387200000,0.77]];'
        with patch("research.fundroom.read", side_effect=lambda url,*a,**kw: recent if "/f10/" in url else money):
            doc = fundroom._load_history("000198")
            self.assertIsNone(doc["status"])
            self.assertEqual(doc["rows"][0][1:4], [None, .77, None])

    def test_lof_still_has_local_directory_during_failure(self):
        with patch.object(fundroom._catalog, "get", side_effect=LookupError):
            self.assertIn("161725", fundroom.directory("lof")["rows"])
            with self.assertRaises(LookupError):
                fundroom.directory("otc")


class CapitalChecks(unittest.TestCase):
    def test_amounts_in_yuan_percentages_in_percentage_points(self):
        lines = ["2026-01-05,100,-70,-30,25,75,1.21,-.85,-.36,.3,.91,12.39,1.45",
                 "2026-01-02,-8,10,-2,-3,-5,-0.6,1,-.4,-.24,-.36,12.31,-",
                 "2026-01-06,100,0,0,26,99,1,1,1,1,1,12,0",
                 "2026-02-31,-8,10,-2,-3,-5,0,0,0,0,0,1,1"]
        raw = json.dumps(dict(data=dict(code="603986", name="测试", market=1, klines=lines)))
        result = capital.parse("603986", raw)
        self.assertEqual(len(result["rows"]), 2)
        start, last = result["rows"]
        self.assertIsNone(start["change"])
        self.assertEqual([last[k] for k in ("main", "small", "medium", "large", "huge", "ratio", "close", "change")],
                         [100, -70, -30, 25, 75, 1.21, 12.39, 1.45])
        with self.assertRaises(LookupError):
            capital.parse("600001", raw)

    def test_invalid_identifiers_never_reach_a_provider(self):
        for code in ["", "123", "01A002", "０００００１", "../000001", "000001?"]:
            with self.assertRaises(ValueError):
                fundroom.history(code)
        for code in ["000001?x", "588170", "161725", "00700", "920001", "510300", "６０３９８６"]:
            with self.assertRaises(ValueError):
                capital.history(code)
        for url in ["http://fund.eastmoney.com/","https://localhost/","https://fund.eastmoney.com.example.org/"]:
            with self.assertRaises(ValueError):
                publicfeed.read(url, "https://fund.eastmoney.com/")

    def test_snapshots_have_finite_capacity_coalescing_and_stale_expiry(self):
        data = publicfeed.Snapshots(2, 60, 300)
        load = Mock(return_value={"n":1})
        with ThreadPoolExecutor(max_workers=3) as pool:
            results = list(pool.map(lambda _:data.get("k", load), range(9)))
        self.assertEqual(load.call_count, 1)
        self.assertTrue(all(not x["stale"] and x["n"]==1 for x in results))
        with patch("research.publicfeed.monotonic", return_value=data.cache["k"][0]+75):
            self.assertTrue(data.get("k", Mock(side_effect=OSError))["stale"])
        with patch("research.publicfeed.monotonic", return_value=data.cache["k"][0]+360):
            with self.assertRaises(LookupError):
                data.get("k", Mock(side_effect=OSError))
        data.get("a",load)
        data.get("b",load)
        self.assertNotIn("k",data.cache)
