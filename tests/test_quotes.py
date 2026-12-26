import datetime as dt
import math
import unittest
from unittest.mock import patch

from research import quotes, tape
from research.indicators import derive, MODELS, FLOWS
from research.market import DB, connect, get
from research.preview import evaluate, has_weekday

CN=quotes.CN
def stamp(t):
    return dt.datetime.fromisoformat(t).replace(tzinfo=CN)


def sample(symbol="sh688825",vol="120000",avg="10",date="20261225102000"):
    values=[""]*60
    values[:9]=["1","测试标的",symbol[2:],"10.50","10","9.95",vol,vol,"0"]
    for i in range(5):
        values[9+2*i:11+2*i]=[f"{10.49-i*.01:.2f}",str(12+i)]
        values[19+2*i:21+2*i]=[f"{10.51+i*.01:.2f}",str(9+i)]
    values[30]=date
    values[33:39]=["10.7","9.8",f"10.50/{vol}/1200000.03",vol,"120","0.6"]
    values[51]=avg
    values[57]="120"
    return ('v_'+symbol+'="'+"~".join(values)+'";\n').encode("gb18030")


class SnapshotTest(unittest.TestCase):
    def test_ticker_scope(self):
        for k,v in [("000001","sz000001"),("510300","sh510300"),("159915","sz159915"),
                    ("SH688825","sh688825"),("300308","sz300308")]:
            self.assertEqual(quotes.normalize(k),v)
        for k in ("",1,"900901","sh000001","800000","600519,000001","x"*30):
            with self.assertRaises(ValueError):
                quotes.normalize(k)
        with self.assertRaises(ValueError):
            quotes.snapshot([str(600000+i) for i in range(65)])

    def test_star_raw_shares_and_inventory_lots(self):
        q=quotes.parse_quotes(sample(),["sh688825"])[0]
        self.assertEqual(q["volume_divisor"],100)
        self.assertEqual(q["volume"],1200)
        self.assertEqual(q["amount"],1200000.03)
        self.assertEqual(q["outer"],1200)
        self.assertEqual(q["bids"][0],[10.49,12])
        self.assertEqual(q["asks"][-1],[10.55,13])
        self.assertEqual(q["quote_at"],"2026-12-25T10:20:00+08:00")

    def test_publisher_unit_change(self):
        for k in ["sh600519","sh688825","sz300308"]:
            q=quotes.parse_quotes(sample(k,"1200"),[k])[0]
            self.assertEqual(q["volume"],1200)
            self.assertEqual(q["volume_divisor"],1)
        self.assertEqual(quotes.divisor("sh688825"),100)
        self.assertEqual(quotes.divisor("sz300308"),1)

    def test_index_is_not_a_stock_and_no_second_request(self):
        symbols=["sz000001"]
        raw=sample("sz000001")+sample("sh000001")+sample("sz399001")+sample("sz399006",date="invalid")
        with patch.object(quotes,"fetch",return_value=raw) as fetch:
            q=quotes.snapshot(symbols,partial=True,cached=False,indices=True)
            self.assertEqual([i["code"] for i in q["indices"]],["sh000001","sz399001"])
            self.assertEqual([s["code"] for s in q["books"]],symbols)
            self.assertEqual(fetch.call_count,1)

    def test_bad_or_missing_quote_does_not_poison_group(self):
        codes=["sh688825","sz300308"]
        for raw in [sample(),sample()+sample("sz300308",date="20261301093000"),
                    sample()+sample("sz300308")*2]:
            with self.assertRaises(ValueError):
                quotes.parse_quotes(raw,codes)
            rows,bad=quotes.group_quotes(raw,codes)
            self.assertEqual([q["code"] for q in rows],codes[:1])
            self.assertEqual(list(bad),codes[1:])
        with self.assertRaises(ValueError):
            quotes.group_quotes(b"",codes)
        with patch.object(quotes,"fetch",return_value=sample()):
            self.assertIn("sz300308",quotes.snapshot(codes,cached=False,partial=True)["issues"])
            with self.assertRaises(ValueError):
                quotes.snapshot(codes,cached=False)

    def test_no_invalid_units(self):
        for cell in ["nan","-100","inf",""]:
            with self.assertRaises(ValueError):
                quotes.number(cell)
        self.assertIsNone(quotes.levels(["0","0"]*5)[0])
        for pair in [["10","0.5"],["0","1"]]:
            with self.assertRaises(ValueError):
                quotes.levels(pair*5)

    def test_stale_and_crossed(self):
        q=quotes.parse_quotes(sample(),["sh688825"])[0]
        flags=lambda when:quotes.quality(q,stamp(when))["flags"]
        self.assertFalse(flags("2026-12-25T10:20:03"))
        self.assertIn("来源时间滞后超过15秒",flags("2026-12-25T10:20:16"))
        self.assertIn("非当日",flags("2026-12-26T10:20:00"))
        self.assertIn("来源时钟超前",flags("2026-12-25T10:19:35"))
        q["bids"][0]=[11,10]
        q["asks"][-1]=None
        self.assertIn("盘口不足五档",flags("2026-12-25T10:20:01"))
        self.assertIn("买卖价交叉或相等",flags("2026-12-25T10:20:01"))

    def test_shanghai_hours(self):
        for minute in ["09:30","11:29","13:00","14:56"]:
            self.assertTrue(quotes.session(stamp("2026-12-25T"+minute)).startswith("常规"))
        for minute in ["09:25","11:30","12:59","14:57","15:30"]:
            self.assertFalse(quotes.session(stamp("2026-12-25T"+minute)).startswith("常规"))
        for d in ["2026-12-26","2026-10-01","2026-02-19","2027-01-01","2027-02-12","2027-06-09","2027-09-15"]:
            self.assertEqual(quotes.session(stamp(d+"T10:30")),"休市日")
        self.assertEqual(quotes.session(stamp("2027-02-15T10:00")),"常规连续竞价时段")
        self.assertIn("节假日未核",quotes.session(stamp("2028-02-15T10:00")))
        self.assertFalse(has_weekday(dt.date(2026,12,25),dt.date(2026,12,28)))

    def test_minutes_no_auction_or_after_close_in_regular_tape(self):
        data={"date":"20261225","data":["0925 10 100 1000","0930 10 2000 20000","0931 10 2500 25000",
              "0931 10 2600 26000","1200 10 2500 25000","1300 10 3200 32000",
              "1500 10 10110 101100","1515 10 10310 103100"]}
        result=tape.minutes(data,100)
        self.assertEqual([x["time"] for x in result["rows"]],["09:30","09:31","13:00","15:00"])
        self.assertAlmostEqual(sum(r["v"] for r in result["rows"]),101.1)
        self.assertEqual(sum(r["a"] for r in result["rows"]),101100)
        self.assertAlmostEqual(result["rows"][-1]["avg"],10)
        self.assertEqual(result["after"]["volume"],103.1)
        self.assertIsNone(tape.minutes({"date":data["date"],"data":["0930 10 80","0931 10 30"]})["rows"][1]["v"])

    def test_candle_dates_prices_and_missing_amounts(self):
        src=[["2026-12-25","9","10","11","8","12500"]]
        c=tape.candles(src,"day",{"2026-12-25":125000},unit=100)[0]
        self.assertEqual((c["v"],c["a"]),(125,125000))
        self.assertIsNone(tape.candles(src,"week",{})[0]["a"])
        self.assertEqual(tape.candles([["202612251010",9,10,11,8,125]],"m5",{})[0]["time"],"2026-12-25 10:10")
        for seq in (src*2,[],[["2026-12-25",9,13,11,8,125]],[["2026-12-25",math.nan,10,11,8,125]]):
            with self.assertRaises(ValueError):
                tape.candles(seq,"day",{})
        with self.assertRaises(ValueError):
            tape.tape("000001","bad")


@unittest.skipUnless(DB.is_file(),"requires the local daily panel")
class PreviewTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db=connect()
        cls.rows=get(db,"000829")
        db.close()
        cls.bars=derive(cls.rows)
        b=cls.bars["2021-07-30"]
        cls.q=dict(code="sz000829",quote_at=b.date+"T15:01:00+08:00",open=b.o,last=b.c,high=b.h,
                   low=b.l,prev=b.ref,volume=b.hands,amount=b.amount*10000)

    def test_day_never_in_prior(self):
        at=stamp("2021-07-30T15:02:00")
        result=evaluate(self.q,at=at,preload=self.rows)
        self.assertEqual(result["prior"],"2021-07-29")
        self.assertEqual(result["signals"]["confirm"],"G")
        self.assertTrue(result["closed"])
        expected=self.bars["2021-07-30"]
        for key in MODELS:
            self.assertEqual(result["signals"][key],expected.signal(key))
        for key in FLOWS:
            self.assertAlmostEqual(result["flows"][key],expected.score(key))
        prior=[b for b in self.rows if b[0]<"2021-07-30"]
        self.assertEqual(result,evaluate(self.q,at=at,preload=prior))
        earlier=dict(self.q,quote_at="2021-07-30T10:12:34+08:00")
        self.assertFalse(evaluate(earlier,at=at,preload=prior)["closed"])

    def test_overlay_has_no_future_bars_and_respects_model(self):
        at=stamp("2021-07-30T15:07:00")
        self.assertNotIn("trace",evaluate(self.q,at=at,preload=self.rows))
        for model,flow in (("confirm","pressure"),("cross","clv"),("band","change")):
            q=dict(self.q,overlay={"model":model,"flow":flow})
            got=evaluate(q,at=at,preload=self.rows)
            bars=[b for b in self.bars.values() if b.date<got["date"]]
            self.assertEqual(got["trace"],[[b.date,b.signal(model),round(b.activity,6),
                             round(b.score(flow),6)] for b in bars])
            self.assertEqual(got["trace"][-1][0],got["prior"])
        with self.assertRaises(ValueError):
            evaluate(dict(self.q,overlay={"model":"unknown"}),at=at,preload=self.rows)

    def test_reject_incomplete_wrong_units_future_and_funds(self):
        for args in ({"amount":0},{"volume":self.q["volume"]*100},{"open":999},{"last":math.nan},
                     {"code":"510300"},{"quote_at":"2021-07-30T09:25:00+08:00"},
                     {"quote_at":"2021-07-31T12:40:00+08:00"}):
            with self.assertRaises(ValueError):
                evaluate(dict(self.q,**args),at=stamp("2021-07-30T15:02:00"),preload=self.rows)
        with self.assertRaises(ValueError):
            evaluate(self.q,preload=self.rows[:8])

    def test_past_factors_survive_future_ex_dates(self):
        self.assertTrue(any(b.adjust!=1 for b in self.bars.values()))
        for n in (26,28,240,580,900):
            self.assertEqual(list(derive(self.rows[:n]).values()),list(self.bars.values())[:n])
