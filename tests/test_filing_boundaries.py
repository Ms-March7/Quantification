"""Deterministic filing and warning boundaries, with no external feeds or archives."""
from contextlib import closing
import json
import sqlite3
import unittest
from unittest.mock import Mock

from research import breadth, breadth_filings as filings, breadth_hk_statements as statements
from research import breadth_inputs as inputs, breadth_risk as risk, breadth_store as store


def memory():
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE items (key TEXT PRIMARY KEY, body BLOB NOT NULL) WITHOUT ROWID")
    return db


def reported(kind, begin, debt, currency="HKD", standard="HKFRS"):
    return dict(context=["issuer",currency,standard], kinds=[kind], begin=begin,
                items={"总资产":100,"总负债":debt,"股东权益":100-debt,"营运收入":100,
                       "营运收入同比":25,"股东应占溢利":10,"股东应占溢利同比":20})


class ResultDates(unittest.TestCase):
    # 00715's two real annual-results dates. Figures are small synthetic examples.
    code = "00715"
    interim = ("2019-08-05","ANNOUNCEMENT OF UNAUDITED INTERIM RESULTS FOR THE SIX MONTHS ENDED 30 JUNE 2019")
    preliminary = ("2020-03-27","ANNOUNCEMENT OF UNAUDITED ANNUAL RESULTS FOR THE YEAR ENDED 31 DECEMBER 2019")
    final = ("2020-04-24","ANNOUNCEMENT OF AUDITED ANNUAL RESULTS FOR THE YEAR ENDED 31 DECEMBER 2019")

    def assemble(self, announcements, *, removal="2025-04-24", periods=None):
        code = self.code
        issuer = {code:["A","HK",100,""]}
        listed = "1991-07-05"
        history = dict(listed={code:listed},archive=issuer,removed={code:removal},issues={code:188})
        if periods is None:
            periods = {"2019-06-30":reported("中报","2019-01-01",50),
                       "2019-12-31":reported("年报","2019-01-01",70)}
        with closing(memory()) as db, closing(memory()) as sheets:
            store.save(sheets,"formerHK:"+code,dict(identity=[listed,removal,188],periods=periods))
            keys = []
            for i,(kind,records) in enumerate(announcements):
                key = f"inactive:{2019+i}-12-31:{filings.CATEGORIES[kind]}"
                store.save(sheets,key,[[code,d,title,f"/{i}-{j}.pdf"] for j,(d,title) in enumerate(records)])
                keys.append(key)
            inputs.hk_pack(db,sheets,issuer,{"through":"2025-04-30"},[],keys,lambda *_:None,
                           lambda:False,current={},history=history)
            return store.read(db,"f"+code) or []

    @staticmethod
    def debt(rows, day):
        return breadth.finance("hk",rows,day,10,["debt"],"disclosed")[0].get("debt")

    def test_final_numbers_are_unavailable_until_after_the_audited_release(self):
        for annual in ([self.preliminary,self.final],[self.final,self.preliminary]):
            with self.subTest(order=annual[0][0]):
                rows = self.assemble([("中报",[self.interim]),("年报",annual)])
                self.assertEqual(self.debt(rows,"2020-03-27"),.5)
                self.assertIsNone(self.debt(rows,"2020-03-31"))
                self.assertIsNone(self.debt(rows,"2020-04-24"))
                self.assertEqual(self.debt(rows,"2020-04-27"),.7)

    def test_unaudited_annual_results_block_stale_interim_values(self):
        rows = self.assemble([("中报",[self.interim]),("年报",[self.preliminary])])
        self.assertEqual(self.debt(rows,"2020-03-26"),.5)
        self.assertIsNone(self.debt(rows,"2020-04-30"))
        self.assertIsNone(self.debt(rows,"2020-06-01"))

    def test_notice_on_or_after_removal_is_not_linked(self):
        rows = self.assemble([("年报",[self.final])],removal=self.final[0])
        self.assertFalse(rows)

    def test_quarter_and_period_must_agree_even_when_exact_date_is_present(self):
        # The exchange uses a single category for first and third quarters.
        title = "THIRD QUARTERLY RESULTS FOR THE NINE MONTHS ENDED 31 MARCH 2025"
        self.assertTrue(filings.matches(title,"2025-03-31","三季报","2024-07-01"))
        self.assertFalse(filings.matches(title,"2025-03-31","一季报","2025-01-01"))
        self.assertFalse(filings.matches("UPDATE ON THE ANNUAL RESULTS FOR THE YEAR ENDED 31 DECEMBER 2019",
                                         "2019-12-31","年报","2019-01-01"))
        self.assertTrue(filings.matches(self.interim[1],"2019-06-30","中报","2019-01-01"))

    def test_incompatible_currency_or_accounting_standard_cannot_make_yoy_or_roe(self):
        announcements = [("年报",[("2019-03-28","ANNUAL RESULTS FOR THE YEAR ENDED 31 DECEMBER 2018"),
                                  self.final])]
        for unit,standard in (("CNY","HKFRS"),("HKD","IFRS")):
            with self.subTest(currency=unit,standard=standard):
                periods = {"2018-12-31":reported("年报","2018-01-01",45,unit,standard),
                           "2019-12-31":reported("年报","2019-01-01",70)}
                rows = self.assemble(announcements,periods=periods)
                self.assertEqual(rows[-1]["values"],{"debt":.7})


class ShanghaiWarnings(unittest.TestCase):
    def test_one_warning_can_replace_another_in_either_title_order(self):
        for title in ("关于被实施退市风险警示并撤销其他风险警示暨停牌的公告",
                      "关于股票撤销退市风险警示后被实施其他风险警示暨停牌的公告",
                      "关于公司股票被撤销退市风险警示但仍存在其他风险警示暨停牌的公告",
                      "关于股票撤销退市风险警示但仍将被实施其他风险警示暨停牌的公告"):
            with self.subTest(title=title):
                self.assertIs(risk.change(title),True)
        self.assertIs(risk.change("关于撤销退市风险警示及其他风险警示暨停牌的公告"),False)
        self.assertIsNone(risk.change("关于可转债实施风险警示暨停牌的公告"))
        self.assertIsNone(risk.change("关于拟申请撤销其他风险警示暨停牌的公告"))

    def test_joint_stock_and_bond_halts_keep_stock_warnings_only(self):
        days = ["2024-04-29","2024-04-30","2024-05-06","2024-05-07"]
        cal = dict(days=dict.fromkeys(days,100.),signals=[days[0],days[-1]])
        start = "关于公司股票被实施退市风险警示暨股票及可转债停复牌的公告"
        end = "关于公司股票撤销退市风险警示暨股票及可转换公司债券停复牌的公告"
        bond = "关于公司可转债被实施风险警示暨停牌的公告"
        self.assertIs(risk.change(start),True)
        self.assertIs(risk.change(end),False)
        self.assertIsNone(risk.change(bond))

        def row(code,day,title):
            return dict(SECURITY_CODE=code,SECURITY_NAME="样本",SSEDATE=day,TITLE=title)
        groups = [[row("600001",days[0],start)],[row("600001",days[2],end)],
                  [row("600002",days[0],bond)]]
        feed = Mock()
        feed.get.return_value = json.dumps(dict(pageHelp=dict(pageNo=1,data=groups,total=len(groups))))
        rows = risk.notices(feed,days[0],days[-1],lambda:False)
        self.assertEqual(risk.sh_periods({"q":rows},cal),{"600001":[[days[1],days[3]]]})

    def test_confirmed_resumption_is_effective_on_the_verified_day(self):
        days = ["2024-04-29","2024-04-30","2024-05-06","2024-05-07"]
        cal = dict(days=dict.fromkeys(days,100.),signals=[days[0],days[-1]])
        code = "600001"
        alert = risk.observation(days[0],code,"*ST样本","关于公司股票撤销风险警示暨停牌的公告")
        periods = risk.sh_periods({"q":[alert]},cal,confirmed={code:{days[2]:False}})
        self.assertTrue(risk.warned(periods,code,days[1]))
        self.assertFalse(risk.warned(periods,code,days[2]))
