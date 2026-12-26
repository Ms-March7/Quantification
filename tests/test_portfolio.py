import unittest
from math import isclose
from research.backtest import run
from research.indicators import derive,Market,MODELS
from research.rules import Settings,limits,costs,shares_for,warned,block_reason

DATES=["2024-02-01","2024-02-02","2024-02-05","2024-02-06","2024-02-07","2024-02-08"]


def bar(d,price=10,ref=None,signal="",act=8,flow=43,amount=1000):
    p=price
    b=derive([[d,p,p,p,p,ref or p,10000,amount,1]])[d]
    return b._replace(confirm=signal,activity=act,pressure=flow)


def panel(days,stocks):
    events={m:{d:[] for d in days} for m in MODELS}
    for k,rows in stocks.items():
        for d,r in rows.items():
            for m in MODELS:
                if r.signal(m)=="G":
                    events[m][d].append((k,r))
    return Market(days,{d:bar(d) for d in days},stocks,events,{k:k for k in stocks})


def scenario(stocks,days=DATES,**updates):
    args=dict(start=days[0],end=days[-1],slots=1,hold=0,capital=100_000)
    return run(Settings(**(args|updates)),panel(days,stocks))


class Rules(unittest.TestCase):
    def test_limits(self):
        self.assertEqual(limits("600000",DATES[0],10.05),(9.05,11.06))
        self.assertEqual(limits("300000",DATES[0],10),(8,12))
        self.assertEqual(limits("600745","2026-05-06",10),(9.5,10.5))
        self.assertEqual(limits("600745","2026-07-06",10),(9,11))
        self.assertFalse(warned("300376","2026-01-14"))
        self.assertTrue(warned("300376","2024-07-09"))
        self.assertTrue(warned("300630","2025-01-07"))
        self.assertEqual(limits("300630","2025-04-28",2.49)[0],0)

    def test_costs(self):
        cfg=Settings()
        self.assertEqual(costs(10000,"2023-08-25","sell",cfg),(5,.1,10,5))
        self.assertEqual(costs(10000,"2023-08-28","sell",cfg),(5,.1,5,5))
        self.assertEqual(costs(10000,"2023-08-28","buy",cfg),(5,.1,0,5))
        self.assertEqual(shares_for(10000,100,DATES[0],cfg),0)
        self.assertEqual(shares_for(10020,100,DATES[0],cfg),100)
        self.assertEqual(shares_for(100000,10,DATES[0],cfg),9900)

    def test_bad_config(self):
        for x in ({"slots":0},{"hold":-1},{"slip":float("nan")},{"capital":True},
                  {"start":"2011-01-01"},{"model":"missing"},{"activity":33},{"window":90},
                  {"end":"2025-01-01","start":"2025-01-02"},{"not_a_field":5}):
            with self.subTest(x=x),self.assertRaises((ValueError,TypeError)):
                Settings.parse(x)

    def test_no_trades(self):
        z=scenario({"600000":{d:bar(d) for d in DATES}})
        self.assertIsNone(z["summary"]["win"])
        self.assertEqual(z["summary"]["total"],0)
        self.assertEqual(z["summary"]["charges"],0)
        self.assertIsNone(z["summary"]["annual"])


class Portfolio(unittest.TestCase):
    def setUp(self):
        self.k="600000"
        self.rows={d:bar(d,signal="G" if i==0 else "S" if i==2 else "") for i,d in enumerate(DATES)}

    def test_buy_and_sell_next_open_not_signal_close(self):
        self.rows[DATES[1]]=bar(DATES[1],10.5,10)
        self.rows[DATES[3]]=bar(DATES[3],10.2,10)
        x=scenario({self.k:self.rows})
        t=x["trades"][0]
        self.assertEqual((t["entry"],t["exit"]),(DATES[1],DATES[3]))
        self.assertEqual((t["entryPrice"],t["price"],t["days"]),(10.5,10.2,2))
        self.assertAlmostEqual(t["pnl"],(10.2-10.5)*t["units"]-t["fees"],places=2)
        self.assertAlmostEqual(t["pnl"]+100000,x["summary"]["net"],places=2)
        self.assertEqual(x["curve"][0][5],0)

    def test_t_plus_one(self):
        self.rows[DATES[1]]=bar(DATES[1],signal="S")
        x=scenario({self.k:self.rows})
        self.assertEqual(x["trades"][0]["exit"],DATES[2])
        self.assertEqual(x["trades"][0]["days"],1)

    def test_no_fill_at_limit_or_missing_open(self):
        for case in ("halt","limit"):
            with self.subTest(case=case):
                rows=self.rows.copy()
                if case=="halt":
                    del rows[DATES[1]]
                else:
                    rows[DATES[1]]=bar(DATES[1],11,10)
                x=scenario({self.k:rows})
                self.assertEqual(x["summary"]["counts"]["skipped"],1)
                self.assertEqual(x["summary"]["charges"],0)
                self.assertEqual(x["log"][0][3],"停牌或缺行情" if case=="halt" else "开盘涨停")

    def test_blocked_sell_keeps_risk(self):
        del self.rows[DATES[3]]
        self.rows[DATES[4]]=bar(DATES[4],9,10)
        self.rows[DATES[5]]=bar(DATES[5],9,9)
        x=scenario({self.k:self.rows})
        t=x["trades"][0]
        self.assertEqual((t["delays"],t["exit"],t["price"]),(2,DATES[5],9))
        self.assertEqual(x["curve"][3][1],x["curve"][2][1])
        self.assertLess(x["curve"][4][1],x["curve"][3][1])
        self.assertEqual(x["summary"]["counts"]["deferred"],2)

    def test_reference_price_reinvestment(self):
        for d in DATES[2:]:
            self.rows[d]=bar(d,5,signal="S" if d==DATES[2] else "")
        self.rows[DATES[2]]=self.rows[DATES[2]]._replace(adjust=2)
        t=scenario({self.k:self.rows})["trades"][0]
        self.assertEqual(t["qty"],2*t["units"])
        self.assertEqual(t["pnl"],-t["fees"])

    def test_merger_converts_before_exit(self):
        days=["2025-01-27","2025-02-05","2025-02-06","2025-03-14","2025-03-17"]
        h0={days[0]:bar(days[0],signal="G"),days[1]:bar(days[1])}
        h1={d:bar(d,18) for d in days}
        x=scenario({"600837":h0,"601211":h1},days)
        t=x["trades"][0]
        self.assertEqual((t["reason"],t["symbol"],t["exit"]),("换股上市","601211",days[-1]))
        self.assertAlmostEqual(t["units"]*.62,t["qty"])
        self.assertEqual(t["price"],18)

    def test_delisted_marked_zero_only_on_delist_date(self):
        days=["2025-01-02","2025-01-03","2025-01-07","2025-05-21","2025-05-22"]
        u={days[0]:bar(days[0],signal="G"),days[1]:bar(days[1])}
        x=scenario({"300630":u},days)
        self.assertEqual(x["trades"][0]["exit"],days[-1])
        self.assertEqual(x["trades"][0]["reason"],"摘牌计零")
        self.assertEqual(x["trades"][0]["ret"],-1)
        self.assertGreater(x["curve"][-2][1],.98)

    def test_window_waits_no_more_than_one_entry(self):
        self.rows[DATES[0]]=bar(DATES[0],signal="G",act=2)
        self.assertFalse(scenario({self.k:self.rows})["trades"])
        t=scenario({self.k:self.rows},window=2)["trades"][0]
        self.assertEqual((t["anchor"],t["signal"],t["entry"]),(DATES[0],DATES[1],DATES[2]))
        self.rows[DATES[1]]=bar(DATES[1],signal="S")
        self.assertFalse(scenario({self.k:self.rows},window=0)["trades"])

    def test_capacity_uses_signal_day_amount(self):
        b=self.rows.copy()
        b[DATES[0]]=b[DATES[0]]._replace(amount=2000)
        b[DATES[1]]=b[DATES[1]]._replace(amount=10)
        x=scenario({self.k:self.rows,"600001":b})
        self.assertEqual(x["trades"][0]["code"],"600001")
        self.assertEqual(x["summary"]["counts"]["capacity"],1)

    def test_last_close_not_liquidated(self):
        rows={DATES[0]:self.rows[DATES[0]],DATES[1]:self.rows[DATES[1]]}
        x=scenario({self.k:rows},DATES[:2])
        self.assertEqual(len(x["open"]),1)
        self.assertEqual(len(x["trades"]),0)
        self.assertAlmostEqual(x["open"][0]["fees"],x["summary"]["charges"])

    def test_prefix_not_revised_by_future(self):
        a=scenario({self.k:self.rows})
        self.rows[DATES[4]]=bar(DATES[4],10.3,10,signal="G")
        b=scenario({self.k:self.rows})
        self.assertEqual(a["curve"][:4],b["curve"][:4])
        self.assertEqual(a["trades"],b["trades"])
