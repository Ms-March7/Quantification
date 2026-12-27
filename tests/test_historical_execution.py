"""Synthetic, offline tests for historical full-market execution."""
import datetime as dt
import sqlite3
import struct
import unittest
import zlib

from research import breadth_risk as risk, breadth_store as store, breadth_trading as trade, rules
from research.breadth_costs import cn_costs

ZERO = trade.Plan("1990-01-01","2026-12-31",commission=0,minimum=0,slip=0)
FLAT = (10,10,10)


def sessions(count):
    start = dt.date(2004,1,5)
    return [(start+dt.timedelta(days=i+2*(i//5))).isoformat() for i in range(count)]


class HongKongCashSettlements(unittest.TestCase):
    def test_verified_exits_are_bound_to_the_issue_and_announcement(self):
        self.assertEqual(len(trade.HK_CASH_EXITS),10)
        for k,r in trade.HK_CASH_EXITS.items():
            with self.subTest(code=k):
                self.assertLess(r.final_trade,r.confirmed)
                self.assertLess(r.confirmed,r.payment)
                name = r.aliases[0] if r.aliases else r.name
                engine = trade.Execution("hk",{k:[name,"HK",100]}, {},
                                         removed={k:r.withdrawn},issues={k:r.issue})
                self.assertIsNone(engine.cash_exit(k,r.final_trade,r.confirmed))
                self.assertEqual(engine.cash_exit(k,r.final_trade,r.payment),r)
                self.assertFalse(engine.write_off(k,r.final_trade,r.withdrawn))
                self.assertIsNone(engine.cash_exit(k,r.confirmed,r.payment))
                engine.issues[k] += 1
                self.assertTrue(engine.write_off(k,r.final_trade,r.withdrawn))
                self.assertIsNone(engine.cash_exit(k,r.final_trade,r.payment))
                engine.issues[k] = r.issue
                engine.removed[k] = "2027-01-01"
                self.assertIsNone(engine.cash_exit(k,r.final_trade,r.payment))

    def test_special_dividend_and_cash_alternative(self):
        self.assertAlmostEqual(trade.HK_CASH_EXITS["00056"].amount,.42+1.5)
        self.assertEqual(trade.HK_CASH_EXITS["00735"].amount,5.45)
        offer = trade.HK_CASH_EXITS["00161"]
        self.assertEqual((offer.amount,offer.confirmed,offer.payment),(9.,"2020-04-17","2020-04-28"))


class Rules(unittest.TestCase):
    def test_limits_by_board_risk_and_effective_date(self):
        self.assertEqual(rules.limits("600100","1996-12-13",10),(0,float("inf")))
        self.assertEqual(rules.limits("600100","1996-12-16",10),(9,11))
        self.assertEqual(rules.limits("300001","2020-08-21",10),(9,11))
        self.assertEqual(rules.limits("300001","2020-08-24",10,risk=True),(8,12))
        self.assertEqual(rules.limits("688001","2019-09-02",10),(8,12))
        self.assertEqual(rules.limits("600100","2026-07-03",10,risk=True),(9.5,10.5))
        self.assertEqual(rules.limits("600100","2026-07-06",10,risk=True),(9,11))
        self.assertEqual(rules.limits("600100","2024-01-04",.03),(.02,.04))

    def test_later_exit_preserves_ipo_window_and_pre_reform_sell_limit(self):
        k = "600100"
        first,fifth,sixth = "2023-04-10","2023-04-14","2023-04-17"
        exit_day = "2025-05-12"
        spans = risk.exceptions({"ipo":{k:[first,fifth]},"exits":{k:exit_day}})
        a = trade.Execution("cn",{}, {},special=spans)
        up,down = trade.Price(first,12,12,10),trade.Price(first,7,8,10)
        self.assertFalse(a.blocked(k,fifth,up,"buy"))
        self.assertEqual(a.blocked(k,sixth,up,"buy"),"开盘涨停")
        self.assertFalse(a.warned(k,sixth))
        self.assertTrue(a.warned(k,exit_day))
        self.assertEqual(a.blocked(k,exit_day,down,"buy"),"退市整理")
        self.assertFalse(a.blocked(k,exit_day,down,"sell"))
        self.assertEqual(a.blocked(k,"2025-05-13",down,"sell"),"开盘跌停")
        old = "2019-06-03"
        self.assertEqual(trade.blocked(k,old,down,"sell",special={k:[old,None]}),"开盘跌停")
        migration = {"300001":["2020-08-21",None]}
        bar = trade.Price("2020-08-24",9,9,10)
        self.assertEqual(trade.blocked("300001",bar.date,bar,"sell",special=migration),"开盘跌停")
        self.assertFalse(trade.blocked("300001",bar.date,bar,"sell"))

    def test_dated_duty_and_transfer_basis(self):
        def fees(day,side="sell",code="600100"):
            return cn_costs(100000,day,side,ZERO,code=code,quantity=2000)[1:3]
        self.assertEqual(fees("1991-05-31","buy","000001"),(0,600))
        self.assertEqual(fees("1991-06-03","buy","000001"),(0,300))
        self.assertEqual(fees("1997-05-12","buy"),(2,500))
        self.assertEqual(fees("1998-06-12"),(2,400))
        self.assertEqual(fees("2001-11-16"),(2,200))
        self.assertEqual(fees("2007-05-30","buy"),(2,300))
        self.assertEqual(fees("2008-09-18","buy"),(2,100))
        self.assertEqual(fees("2008-09-19","buy"),(2,0))
        self.assertEqual(fees("2012-06-01"),(1.5,100))
        self.assertEqual(fees("2012-09-03"),(1.2,100))
        self.assertEqual(fees("2015-08-03",code="000001"),(2,100))
        self.assertEqual(fees("2022-04-28",code="920001"),(2.5,100))
        self.assertEqual(fees("2022-04-29"),(1,100))
        self.assertEqual(fees("2023-08-28"),(1,50))
        k,day = "600100","2007-05-30"
        a = trade.Execution("cn",{k:["","",100]},{("signal",k):99999})
        # 100 shares + 3 RMB in buyer duty + 1 RMB minimum transfer charge.
        self.assertEqual(a.units(k,"signal",1004,10,day,ZERO),100)
        self.assertEqual(a.units(k,"signal",1003.99,10,day,ZERO),0)
        self.assertEqual(a.costs(100000,"2023-08-28","sell",ZERO)[1:3],(1,50))
        with self.assertRaisesRegex(ValueError,"代码"):
            a.costs(100000,day,"buy",ZERO)

    def test_brokerage_before_and_after_market_liberalization(self):
        def broker(day):
            return cn_costs(100000,day,"buy",ZERO,code="000001",quantity=10000)[0]
        self.assertEqual(broker("2002-04-30"),350)
        self.assertEqual(broker("2002-05-08"),0)
        self.assertEqual(trade.hk_costs(100000,"2003-03-31","buy",ZERO)[0],250)
        self.assertEqual(trade.hk_costs(100000,"2003-04-01","buy",ZERO)[0],0)

    def test_lot_history_ignores_invalid_entries_and_unknown_current_size(self):
        k = "00700"
        lots = {k:[["2023-03-31",250],["2023-04-28",0],["2023-05-31",True],
                   ["2023-06-30",None],["2023-07-31",500]]}
        self.assertIsNone(trade.historical_lot(lots,k,"2023-03-30"))
        self.assertEqual(trade.historical_lot(lots,k,"2023-07-28"),250)
        self.assertEqual(trade.historical_lot(lots,k,"2023-07-31"),500)
        a = trade.Execution("hk",{k:["","HK",None]},{("2023-07-28",k):9999},lots=lots)
        self.assertEqual(a.units(k,"2023-07-28",10000,10,"2023-07-31",ZERO),750)

    def test_subcent_lot_never_creates_a_zero_cost_trade(self):
        k,day = "00005","2026-01-05"
        a = trade.Execution("hk",{k:["","HK",1]},{(day,k):9999})
        counts = {}
        self.assertEqual(a.units(k,day,.01,.001,"2026-01-06",ZERO,counts=counts),0)
        self.assertFalse(counts)
        self.assertGreater(a.units(k,day,2,.001,"2026-01-06",ZERO),0)

    def test_hk_duty_rounding_and_fee_transitions(self):
        for side in ("buy","sell"):
            def fees(day,value=100000):
                return trade.hk_costs(value,day,side,ZERO)[1:3]
            self.assertEqual(fees("1999-04-06",1000.01)[1],3)
            self.assertEqual(fees("2000-04-07")[1],113)
            self.assertEqual(fees("2001-09-03"),(14.5,100))
            self.assertEqual(fees("2005-12-19"),(12.5,100))
            self.assertEqual(fees("2006-12-01"),(11.5,100))
            self.assertEqual(fees("2010-10-04"),(10.5,100))
            self.assertEqual(fees("2021-07-30"),(10.2,100))
            self.assertEqual(fees("2021-08-02"),(10.2,130))
            self.assertEqual(fees("2022-01-03"),(10.35,130))
            self.assertEqual(fees("2023-01-03"),(10.5,130))
            self.assertEqual(fees("2023-11-17"),(10.5,100))
            self.assertEqual(fees("2025-06-27",1000),(2.09,1))
            self.assertEqual(fees("2025-06-30",1000),(0.13,1))
            self.assertEqual(fees("2025-06-30",100000.01),(12.7,101))


class Replay(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.execute("CREATE TABLE items(key TEXT PRIMARY KEY,body BLOB NOT NULL)")

    def pack(self,days,code,prices):
        cal = {"days":dict.fromkeys(days,100),"signals":[days[0]]}
        rows = [(d,o,c,max(o,c),min(o,c),r,100,100,1) for d,(o,c,r) in zip(days,prices) if o]
        blob = store.pack_stock(rows,cal,{})
        store.put(self.db,"p"+code,blob)
        return blob

    def test_clipped_path_random_access_after_halt_and_split(self):
        days = sessions(8)
        prices = [FLAT,(10,11,10),(0,0,0),(5,6,5.5),(6,6,6),(7,7,6),(0,0,0),(8,8,7)]
        blob = self.pack(days,"a",prices)
        expected = store.stock_path(blob,days)
        path = trade.Paths(self.db,days,days[2],days[6])["a"]
        self.assertEqual(list(path),days[3:6])
        self.assertEqual(path.size,3*store.DAILY.size)
        for i in (5,3,4,4,5,3):
            b = path[days[i]]
            self.assertEqual((b.o,b.c,b.ref),expected[days[i]])
            self.assertEqual(b.adjust,2 if i==3 else 1)
        self.assertEqual(path.last_date(days[-1]),days[5])
        self.assertIsNone(path.last_date(days[2]))
        for i in (1,2,6,7):
            self.assertIsNone(path.get(days[i]))
        empty = trade.Paths(self.db,days,days[2],days[2])["a"]
        self.assertFalse(empty)
        self.assertIsNone(empty.last_date(days[7]))

    def test_price_cache_evicts_by_history_bytes_and_number_of_names(self):
        days = sessions(5)
        for code in "abcd":
            self.pack(days,code,[FLAT]*5)
        for limits in ({"max_items":2},{"max_bytes":10*store.DAILY.size}):
            paths = trade.Paths(self.db,days,**limits)
            first,second = paths["a"],paths["b"]
            self.assertIs(first,paths["a"])
            self.assertEqual(len(paths["c"]),5)
            self.assertNotIn("b",paths)
            self.assertIs(first,paths["a"])
            self.assertIsNot(second,paths["b"])
            self.assertEqual((len(paths),paths.bytes),(2,10*store.DAILY.size))
        tiny = trade.Paths(self.db,days,max_bytes=10)
        self.assertEqual(tiny["d"][days[-1]].c,10)
        self.assertEqual((len(tiny),tiny.bytes),(0,0))

    def test_shared_slices_retain_preceding_close_and_fall_back_on_delays(self):
        days = sessions(600)
        prices = [FLAT]*600
        prices[301:304] = [(0,0,0)]*3
        prices[304:306] = [(5,5,5)]*2
        prices[400:424] = [(0,0,0)]*24
        self.pack(days,"a",prices)
        paths = trade.Paths(self.db,days)
        paths.plan(1,{days[3]:[("a",1)],days[19]:[]},
                   {days[301]:[("a",1)],days[310]:[],days[400]:[("a",1)],days[420]:[]})
        reference = trade.Paths(self.db,days)["a"]
        for i in (304,3,4,20,301,305,401,421,304):
            self.assertEqual(paths.at("a",days[i]),reference.get(days[i]))
        self.assertLess(paths.bytes,reference.size)
        # The position could still be suspended when its planned slice ends.
        self.assertIsNone(paths.at("a",days[423]))
        self.assertEqual(paths.at("a",days[424]),reference[days[424]])
        self.assertEqual(paths.bytes,reference.size)
        self.assertEqual(paths["a"].last_date(days[423]),days[399])

    def test_malformed_positions_and_truncation_fail_closed(self):
        for pair in ((1,1),(2,0),(1,9),None):
            data = b"".join(store.DAILY.pack(i,0,0,1000) for i in pair) if pair else b"!"
            striped = b"".join(data[i::store.DAILY.size] for i in range(store.DAILY.size))
            store.put(self.db,"pa",zlib.compress(struct.pack("<I",2)+b"[]"+striped))
            with self.assertRaises(ValueError):
                trade.Paths(self.db,sessions(5))["a"]

    def replay(self,days,stocks,orders,*,history=None,benchmark=None,start=None,end=None,
               region="cn",compare=False,minimum=0,names=None):
        members = {}
        for k,prices in stocks.items():
            self.pack(days,k,prices)
            members[k] = [(names or {}).get(k,"恒生银行" if k=="00011" else k),region,100]
        store.save(self.db,"history",history or {})
        liquidity = {(d,k):10000 for d,r in orders.items() for k,_ in r}
        cal = {"format":2,"signals":[days[0]],"days":dict.fromkeys(days,100)}
        if benchmark is not None:
            cal["selectedBenchmark"] = benchmark
        cfg = trade.Plan(start or days[0],end or days[-1],slots=1,capital=10000,
                         commission=0,minimum=minimum,slip=0)
        control = orders if compare else None
        return trade.execute(self.db,cfg,region,cal,members,liquidity,orders,control,control,[])

    def test_late_benchmark_does_not_renumber_price_dates(self):
        days = sessions(6)
        stocks = {"600100":[(i,i,i) for i in range(1,7)]}
        orders = {days[2]:[("600100",100)]}
        benchmark = dict(zip(days[2:],[200,201,220,230]))
        r = self.replay(days,stocks,orders,start=days[2],benchmark=benchmark,compare=True)
        self.assertEqual(r["open"][0]["entryPrice"],4)
        self.assertEqual(r["open"][0]["price"],6)
        self.assertEqual(r["curve"][-1][3],1.15)
        with self.assertRaisesRegex(ValueError,"基准指数"):
            self.replay(days,stocks,orders,start=days[1],benchmark=benchmark)

    def test_confirmed_unknown_exit_hits_only_on_removal_and_releases_cashless_slot(self):
        days = sessions(6)
        k = "600100"
        stocks = {k:[FLAT]*2,"600200":[(.50,.50,.50)]*6}
        orders = {days[0]:[(k,1)],days[2]:[("600200",1)]}
        history = {"removed":{k:days[3]}}
        before = self.replay(days,stocks,orders,end=days[2])
        r = self.replay(days,stocks,orders,history=history,compare=True)
        self.assertEqual(before["curve"][-1][1],r["curve"][2][1])
        self.assertEqual(before["marks"]["1"],{k:days[1]})
        self.assertEqual(r["writeOffs"],dict.fromkeys(("1","2","6","stress"),1))
        self.assertEqual(r["writeOffCodes"]["1"],[k])
        loss = r["trades"][0]
        self.assertEqual((loss["price"],loss["reason"],loss["exit"]),(0,"摘牌计零",days[3]))
        self.assertEqual(loss["pnl"],-loss["cost"])
        self.assertEqual(r["summary"]["counts"]["unpricedExits"],1)
        self.assertEqual(r["open"][0]["entry"],days[3])
        self.assertLess(r["summary"]["net"],1000)
        self.assertFalse(r["stale"])

    def test_known_conversion_or_scheme_precedes_unpriced_exit(self):
        days = ["2025-02-03","2025-02-04","2025-03-04","2025-03-17"]
        k = "600837"
        stocks = {k:[FLAT]*2,"601211":[(16,16,16)]*4}
        r = self.replay(days,stocks,{days[0]:[(k,1)]},history={"removed":{k:days[2]}})
        self.assertFalse(r["writeOffs"])
        self.assertEqual(r["trades"][0]["reason"],"换股上市")
        self.assertEqual(r["trades"][0]["qty"],.62*r["trades"][0]["units"])
        days = ["2026-01-13","2026-01-14","2026-01-26","2026-01-27"]
        k = "00011"
        r = self.replay(days,{k:[(90,90,90)]*2},{days[0]:[(k,1)]},
                        region="hk",history={"removed":{k:days[2]}})
        self.assertFalse(r["writeOffs"])
        self.assertEqual(r["trades"][0]["reason"],"私有化注销")
        self.assertEqual(r["unpaid"]["1"],15500)

    def test_absorption_uses_final_ratio_and_first_unrestricted_listing(self):
        for code,name,entry,removed,first,symbol,ratio in [
            ("600472","包头铝业","2007-12-20","2007-12-26","2008-01-04","601600",1.48),
            ("600102","莱钢股份","2012-02-08","2012-02-28","2012-03-08","600022",2.41),
            ("300186","大华农","2015-10-16","2015-11-02","2015-11-02","300498",.807)]:
            with self.subTest(code=code):
                signal = (dt.date.fromisoformat(entry)-dt.timedelta(days=1)).isoformat()
                days = sorted({signal,entry,removed,first})
                # Successor trades before the new shares are available. A
                # reference-price change on the conversion itself must not
                # apply a second share adjustment.
                stocks = {code:[FLAT]*2,symbol:[FLAT]*(len(days)-1)+[(5,5,5)]}
                order = {signal:[(code,1)]}
                h = {"removed":{code:removed}}
                result = self.replay(days,stocks,order,history=h,names={code:name},compare=True)
                self.assertFalse(result["writeOffs"])
                exchange = result["conversions"][code]
                self.assertEqual(exchange["books"],["1","2","6","stress"])
                row = result["trades"][0]
                self.assertEqual((row["code"],row["symbol"],row["exit"],row["price"]),(code,symbol,first,5))
                self.assertAlmostEqual(row["qty"],ratio*row["units"])
                if removed<first:
                    self.assertEqual(result["curve"][1][1],result["curve"][2][1])
                other = self.replay(days,stocks,order,history=h,names={code:"不同发行人"})
                self.assertEqual(other["trades"][0]["reason"],"摘牌计零")
                self.assertFalse(other["conversions"])

    def test_converted_holding_waits_through_suspension_and_limit_down(self):
        k,target = "600472","601600"
        days = ["2007-12-19","2007-12-20","2007-12-26","2008-01-04","2008-01-07","2008-01-08"]
        stocks = {k:[FLAT]*2,target:[FLAT]*3+[(0,0,0),(9,9,10),(9,9,9)]}
        result = self.replay(days,stocks,{days[0]:[(k,1)]},history={"removed":{k:days[2]}},names={k:"包头铝业"})
        row = result["trades"][0]
        self.assertEqual((row["due"],row["exit"],row["delays"]),(days[3],days[-1],2))
        self.assertEqual(result["summary"]["counts"]["mergers"],1)
        self.assertAlmostEqual(row["qty"],1.48*row["units"])

    def test_traditional_issuer_name_prevents_incorrect_private_scheme_writeoff(self):
        k,entry,day = "00011","2026-01-14","2026-01-27"
        for name in ("恒生銀行","恒生銀行有限公司","Hang Seng Bank Limited"):
            a = trade.Execution("hk",{k:[name,"HK",100]},{},removed={k:day})
            self.assertFalse(a.write_off(k,entry,day))
            self.assertEqual(a.cash_exit(k,entry,day).amount,155)
            self.assertIsNone(a.cash_exit(k,"2026-01-15",day))
        a = trade.Execution("hk",{k:["其他銀行","HK",100]},{},removed={k:day})
        self.assertTrue(a.write_off(k,entry,day))
        self.assertIsNone(a.cash_exit(k,entry,day))

    def test_long_halt_merges_logs_and_preserves_exact_session_totals(self):
        days = sessions(1600)
        k = "600100"
        orders = {days[0]:[(k,1)],days[1]:[]}
        r = self.replay(days,{k:[FLAT]*2},orders)
        self.assertEqual(r["summary"]["counts"]["deferred"],1598)
        self.assertEqual(r["open"][0]["delays"],1598)
        self.assertEqual(r["marks"]["1"],{k:days[1]})
        self.assertEqual(len(r["log"]),1)
        self.assertIn("1598",r["log"][0][3])
        self.assertIn(days[-1],r["log"][0][3])

    def test_exit_after_unplanned_halt_matches_full_path_through_payment(self):
        days = sessions(600)
        k = "600100"
        prices = [FLAT]*35+[(0,0,0)]*80+[(9,9,10),(9.2,9.2,9)]+[FLAT]*483
        orders = {days[10]:[(k,1)],days[34]:[]}
        r = self.replay(days,{k:prices},orders,compare=True)
        self.assertEqual(r["trades"][0]["delays"],81)
        self.assertEqual(r["trades"][0]["exit"],days[116])
        self.assertEqual(len(r["log"]),2)
        self.assertEqual(r["log"][1][3],"开盘跌停")
        self.assertEqual(r["summary"]["total"],r["control"]["total"])
        self.assertEqual(r["summary"]["total"],r["fundamental"]["total"])

    def test_hk_lot_as_of_signal_and_fallback_count_only_filled_buys(self):
        days = ["2025-06-30","2025-07-02","2025-07-03"]
        k = "00700"
        orders = {days[0]:[(k,1)],days[1]:[]}
        def run(lots):
            return self.replay(days,{k:[FLAT]*3},orders,region="hk",history={"lots":{k:lots}})
        historical = run([[days[0],250],[days[1],500]])
        self.assertEqual(historical["trades"][0]["qty"],750)
        self.assertEqual(historical["summary"]["counts"]["lotFallback"],0)
        missing = run([[days[1],500]])
        self.assertEqual(missing["trades"][0]["qty"],900)
        self.assertEqual(missing["summary"]["counts"]["lotFallback"],1)
        skipped = self.replay(days,{k:[(110,110,110)]*3},orders,region="hk")
        self.assertEqual(skipped["summary"]["counts"]["skipped"],1)
        self.assertEqual(skipped["summary"]["counts"]["lotFallback"],0)

    def test_unaffordable_exit_waits_without_spending_or_charging_twice(self):
        days = ["2026-01-05","2026-01-06","2026-01-07","2026-01-08"]
        k = "00700"
        prices = [(99.83,99.83,99.83)]*2+[(.001,.001,99.83),(.10,.10,.001)]
        orders = {days[0]:[(k,1)],days[1]:[]}
        r = self.replay(days,{k:prices},orders,region="hk",minimum=5)
        self.assertEqual(r["summary"]["counts"]["deferred"],1)
        self.assertEqual(r["log"][0][3],"现金不足支付卖出费用")
        self.assertEqual(r["trades"][0]["exit"],days[3])
        self.assertEqual(r["summary"]["charges"],22.26)
        self.assertEqual(r["summary"]["net"],4.74)
