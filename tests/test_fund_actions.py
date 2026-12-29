"""Listed fund changes must be dated against the exchange tape, not raw fund NAV dates."""
import json
import unittest
from unittest.mock import patch

from research import fund_actions as fa, tape

CODE = "159516"


def source(cash="", split=""):
    def table(headers, data):
        header = "<tr>"+"".join("<th>"+cell+"</th>" for cell in headers.split())+"</tr>"
        return "<table>"+header+"<tr><td>"+"</td><td>".join(data.split())+"</td></tr></table>"
    return ("<title>样例(159516)基金分红送配 _ 基金档案</title>" +
            table("年份 权益登记日 除息日 每10份分红 分红发放日", cash or "暂无分红信息!") +
            table("年份 拆分折算日 拆分类型 拆分折算比例", split or "暂无拆分信息!"))


def price(day, closing, reference):
    return [day,closing,closing,closing,closing,reference,23,1.3,None]


def changes(ticker="sz159516", start="1900-01-01"):
    data = [dict(d="2026-07-10",s=1,u=0),dict(d="2026-03-30",s=2,u=0),
            dict(d=start,s=4,u=0)]
    return ("var "+ticker+"qfq="+json.dumps(dict(total=3,data=data))+";").encode()


class FundActions(unittest.TestCase):
    def setUp(self):
        self.split = source(split="2026年 2026-07-09 份额分拆 1:2.0000")
        self.rows = [price("2026-07-09",1.945,1.919),price("2026-07-10",.985,.973)]

    def test_prefix_and_recent_chart_share_the_page_but_never_future_records(self):
        fa.release()
        self.addCleanup(fa.release)
        with patch.object(fa, "read", return_value=self.split) as read, \
             patch.object(fa.time, "monotonic", side_effect=[0,1,4,901]):
            self.assertEqual(fa.calendar(CODE,"2026-03-15"), [])
            first, = fa.calendar(CODE,"2026-07-10")
            first["multiple"] = 7
            self.assertEqual(fa.calendar(CODE,"2026-07-10")[0]["multiple"], 2.)
            self.assertEqual(read.call_count, 1)
            self.assertEqual(fa.calendar(CODE,"2026-07-10")[0]["multiple"], 2.)
            self.assertEqual(read.call_count, 2)

    def test_match_exchange_day_not_record_date_and_preserve_actual_reference(self):
        plan = fa.parse(CODE,self.split)
        result, = fa.match(self.rows,plan)
        self.assertEqual((result["base"],result["date"],result["kind"]),("2026-07-09","2026-07-10","拆"))
        self.assertEqual(result["text"],"1 份变为 2 份")
        self.assertFalse(result["calculated"])
        with patch.object(tape,"prices",return_value=(self.rows,"行情","")), \
             patch.object(fa,"calendar",return_value=plan):
            chart = tape.daily_chart("sz159516","day","qfq")
        self.assertEqual(chart["rows"][1]["events"][0]["reference"],.973)
        self.assertEqual(chart["rows"][1]["events"][0]["previousClose"],1.945)
        self.assertAlmostEqual(chart["rows"][0]["c"],.973)
        self.assertEqual(self.rows[0][2],1.945)
        self.rows[-1][5]=1.891
        self.assertEqual(fa.match(self.rows,plan),[])

    def test_cash_date_can_be_the_next_trading_day(self):
        plan=fa.parse(CODE,source(cash="2021年 2021-12-31 2021-12-31 每10份派现金0.4500元 2022-01-05"))
        rows=[price("2021-12-30",1.33,1.3),price("2021-12-31",1.366,1.33),
              price("2022-01-04",1.3,1.321)]
        item,=fa.match(rows,plan)
        self.assertEqual([item[k] for k in ("record","date","paid")],["2021-12-31","2022-01-04","2022-01-05"])
        self.assertEqual(item["text"],"每 10 份派 0.45 元")
        rows[-1][0]="2022-02-04"
        self.assertFalse(fa.match(rows,plan))

    def test_three_decimal_prefix_needs_matched_dated_adjustments(self):
        plan=fa.parse(CODE,self.split)
        table=fa.adjustments(changes(),"sz159516")
        self.assertEqual(table,{"2026-03-30":(2,0),"2026-07-10":(2,0)})
        self.rows[1][5]=1.945
        used=fa.references(self.rows,plan,table)
        self.assertEqual(self.rows[1][5],.973)
        self.assertTrue(fa.match(self.rows,plan,derived=used)[0]["calculated"])
        for plans,values in [([],table),(plan,{}),(plan,{"2026-07-10":(3,0)})]:
            with self.assertRaises(ValueError):
                fa.references(self.rows,plans,values)

    def test_plan_identity_headers_and_dates_must_be_unambiguous(self):
        self.assertEqual(fa.parse(CODE,source()),[])
        for page in [source().replace("159516","159995"),source().replace("权益登记日","分派价"),
                     self.split.replace("1:2.","1:0."),self.split.replace("07-09","02-30")]:
            with self.assertRaises(ValueError):
                fa.parse(CODE,page)
        for payload in [changes("sz159995"),changes(start="2026-07-10"),changes()+b"execute",
                        changes().replace(b'"s": 1',b'"s": 0')]:
            with self.assertRaises(ValueError):
                fa.adjustments(payload,"sz159516")

    def test_unavailable_calendar_keeps_reference_only_and_no_guess(self):
        with patch.object(tape,"prices",return_value=(self.rows,"行情","")), \
             patch.object(fa,"calendar",side_effect=LookupError):
            chart=tape.daily_chart("sz159516","day","raw")
        self.assertEqual(chart["rows"][1]["events"][0]["kind"],"参")
        self.assertIn("尚未匹配",chart["actionIssue"])
