"""Check local snapshot integrity without requesting new data."""
from collections import Counter
from copy import deepcopy
import unittest

from research import benchmarks, instruments, preferences
from tools.refresh_library import classify


class DirectoryTests(unittest.TestCase):
    def test_direct_tracking_map_is_a_subset_of_the_full_library(self):
        lib = instruments.directory()
        funds = lib["funds"]
        self.assertEqual(Counter(k[0] for k in funds), {"5": 979, "1": 787})
        self.assertEqual(lib["date"], "2026-12-29")
        self.assertEqual({v[1] for v in funds.values()},
                         {"宽基","行业主题","跨境","风格策略","货币","商品","主动","债券"})
        mapping = {r["code"]: s for s, i in benchmarks.catalog().items() for r in i["funds"]}
        self.assertEqual(len(mapping), 498)
        self.assertTrue(mapping.keys() <= funds.keys())
        for code, symbol in [("159516","cs931743"),("588170","cs950125"),("159995","sz980017")]:
            self.assertEqual(funds[code][1], "行业主题")
            self.assertEqual(mapping[code], symbol)
            self.assertIn(symbol, lib["baskets"])
        self.assertNotIn("XD", funds["560720"][0])

    def test_dated_baskets_and_unavailable_markets(self):
        lib = instruments.directory()
        self.assertEqual(set(benchmarks.catalog()) - lib["baskets"].keys(),
                         {"bj899050","hkHSI","hkHSTECH","hkHSCEI"})
        count = 0
        for key, meta in lib["baskets"].items():
            group = instruments.constituents(key)
            self.assertEqual(len(group["members"]), meta["size"])
            self.assertEqual(meta["date"], group["date"])
            self.assertLessEqual(meta["date"],lib["date"])
            count += meta["size"]
        self.assertEqual(count, 23934)
        self.assertEqual(lib["baskets"]["cs931743"]["size"],40)
        tech = instruments.constituents("cs950125")["members"]
        self.assertEqual(len(tech),30)
        other = instruments.constituents('cs931743')['members']
        self.assertEqual(len(tech.keys() & other.keys()), 22)
        self.assertEqual(len(tech.keys() | other.keys()), 48)
        self.assertTrue(all(k.startswith("68") for k in tech))
        self.assertEqual(instruments.constituents("cs931743")["members"]["002371"],"北方华创")
        for key in ("sh600519", "hkHSI", "159516", "", "../data"):
            with self.assertRaises(ValueError):
                instruments.constituents(key)

    def test_navigation_hints_keep_distinct_fund_types_separate(self):
        self.assertEqual(classify("159980","有色ETF","",""),"商品")
        self.assertEqual(classify("159562","黄金股ETF","",""),"行业主题")
        self.assertEqual(classify("510300","沪深300ETF","沪深300指数"),"宽基")
        self.assertEqual(classify("159915","创业板ETF","399006 创业板指"),"宽基")
        self.assertEqual(classify("159289","创业板综指ETF鹏华","399102 创业板综"),"宽基")
        self.assertEqual(classify("159212","深100ETF南方","399330 深证100"),"宽基")
        self.assertEqual(classify("512150","富时A50ETF汇安","富时中国A50指数"),"宽基")
        self.assertEqual(classify("159781","科创创业ETF易方达","931643"),"宽基")
        self.assertEqual(classify("588380","科创创业ETF富国","中证科创创业50指数"),"宽基")
        self.assertEqual(classify("159678","500增强ETF博时","000905"),"宽基")
        self.assertEqual(classify("159814","创业大盘ETF西部利得","399293 创业大盘"),"宽基")
        self.assertEqual(classify("588690","科创增强ETF银华","上证科创板综合指数"),"宽基")
        self.assertEqual(classify("158040","科创创业人工智能ETF国联安","932456"),"行业主题")
        self.assertEqual(classify("561960","央企回报ETF招商","中证国新央企股东回报指数"),"风格策略")
        self.assertEqual(classify("515910","质量ETF中金","MSCI中国A股国际质量指数"),"风格策略")
        self.assertEqual(classify("561900","沪深300ESGETF招商","沪深300 ESG基准指数"),"风格策略")
        self.assertEqual(classify("159999","纳指ETF",""),"跨境")
        self.assertEqual(classify("159999","红利低波ETF",""),"风格策略")
        self.assertEqual(classify("159999","短债ETF",""),"债券")


class SectionBackupTests(unittest.TestCase):
    def setUp(self):
        keys = "my index hk memory optics pcb equipment compute foundry 000001 000016 etf industry".split()
        self.tabs = [dict(id=k,name=k,show=k!="optics") for k in keys]
        self.tabs.append(dict(id="u7abc91",name="芯片观察",show=True,codes=["159516","588170","00700"]))
        self.tabs[1]["codes"] = ["cs931743","sh000001"]
        self.tabs[2]["codes"] = ["00981"]
        self.tabs[3]["codes"] = []
        self.config = dict(watch=["601857"],group="u7abc91",period="day",theme="dark",
                           price=dict(basis="raw",marks=True),plans=[],charts={},sections=self.tabs)

    def test_watchlist_is_independent_and_legacy_backups_still_load(self):
        self.assertEqual(preferences.validate(self.config), self.config)
        legacy = dict(self.config,group="我的自选")
        del legacy["sections"]
        self.assertEqual(preferences.validate(legacy),legacy)
        with self.assertRaises(ValueError):
            preferences.validate(dict(legacy,group="u7abc91"))

    def test_invalid_tab_never_installs(self):
        for i,change in ((0,dict(codes=["159516"])),(1,dict(codes=["cs000000"])),
                         (2,dict(codes=["000001"])),(-1,dict(codes=["00700","00700"])),
                         (-1,dict(id="my")),(-1,dict(name=" memory ")),(-1,dict(name="MEMORY")),
                         (-1,dict(name="foo\nbar")),(-1,dict(show=1)),(-1,dict(extra=True))):
            tabs = deepcopy(self.tabs)
            tabs[i].update(change)
            with self.subTest(change=change), self.assertRaises(ValueError):
                preferences.validate_sections(tabs)
        with self.assertRaises(ValueError):
            preferences.validate_sections(self.tabs[1:])
        with self.assertRaises(ValueError):
            preferences.validate_sections([dict(t,show=False) for t in self.tabs])
