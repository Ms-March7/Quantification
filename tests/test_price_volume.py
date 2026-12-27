import json
import unittest
from math import log
from unittest.mock import patch

from research import factor_lab as lab
from research.factors import build, rankings, score
from research.indicators import panel_for
from research.market import ASOF, DB
from research.price_volume import RULES, measure
from research.rules import FACTORS, Settings
from tests.test_portfolio import bar, panel


class DailyMeasurements(unittest.TestCase):
    def setUp(self):
        self.row = bar("2024-01-01", 10, ref=9.8)._replace(h=10.8, l=9., amount=990, turnover=2.4)

    def test_units_and_windows(self):
        b = self.row
        rows = [b]*20+[b._replace(hands=20000)]*5
        for k in ("relvol", "quietvol"):
            self.assertEqual(measure(k, rows), 2.)
            self.assertIsNone(measure(k, rows[1:]))
        self.assertAlmostEqual(measure("impact", [b]*20), (10/9.8-1)/.099)
        self.assertAlmostEqual(measure("turn20", [b]*20), .024)
        self.assertAlmostEqual(measure("vwapedge", [b]*5), 10/9.9-1)
        self.assertAlmostEqual(measure("volbias", [b]*8+[b._replace(c=9.)]*6+
                                     [b._replace(c=9.8, hands=20000)]*6), 2/26)
        self.assertIsNone(measure("turn20", [b]*19+[b._replace(turnover=None)]))
        self.assertIsNone(measure("vwapedge", [b]*4+[b._replace(amount=20)]))
        self.assertIsNone(measure("impact", [b]*19+[b._replace(amount=float("nan"))]))
        for model, spec in RULES.items():
            self.assertEqual(FACTORS[model], spec["name"])
            self.assertIsNone(measure(model, [b]*(spec["window"]-1)+[b._replace(hands=0)]))
            self.assertIsNone(score({"a":b}, model, ["a","b"]))

    def test_daily_return_and_log_volume_alignment(self):
        b = self.row
        rows = [b]
        for i in range(20):
            new = 10000+(i%4)*2000
            ret = log(new/rows[-1].hands)/10
            rows.append(b._replace(hands=new, c=9.8*(1+ret)))
        self.assertAlmostEqual(measure("pvlink", rows), 1.)
        opposite = [r._replace(c=19.6-r.c) for r in rows]
        self.assertAlmostEqual(measure("pvlink", opposite), -1.)
        self.assertIsNone(measure("pvlink", [b]*21))

    def test_month_end_uses_only_history_and_skips_suspended_names(self):
        days = [f"2024-01-{n:02d}" for n in range(1,26)]+["2024-02-01"]
        stocks = {k:{d:self.row._replace(date=d,hands=10000 if i<20 else n*10000,
                                         turnover=n) for i,d in enumerate(days)}
                  for n,k in enumerate(["600001","600002","600003"],1)}
        del stocks["600003"][days[18]]
        m = panel(days,stocks)
        before = build(m,"relvol","all")
        self.assertEqual(before,{days[-2]:[("600002",2.),("600001",1.)]})
        self.assertEqual(build(m,"quietvol","all")[days[-2]],before[days[-2]][::-1])
        self.assertEqual(build(m,"turn20","all")[days[-2]][0][0],"600001")
        m.stocks["600002"][days[-1]] = self.row._replace(hands=999999)
        self.assertEqual(build(m,"relvol","all"),before)


class CrossSectionTest(unittest.TestCase):
    def setUp(self):
        self.days = ["2024-01-31","2024-02-01","2024-02-02","2024-02-05"]
        self.ranked = [(str(600100+i),float(27-i)) for i in range(27)]
        stocks = {k:{d:bar(d,10)._replace(o=10+(v/100 if i==2 else 0.))
                     for i,d in enumerate(self.days)} for k,v in self.ranked}
        self.panel = panel(self.days,stocks)

    def test_midrank_constant_and_minimum(self):
        self.assertEqual(lab.midranks([5,7,5,1]),[2.5,4.,2.5,1.])
        for sample in ([ (k,1.) for k,_ in self.ranked ], self.ranked[:19]):
            r = lab.period(self.panel,"relvol",self.days[0],sample,*self.days[1:3])
            self.assertIsNone(r["ic"])
            self.assertEqual(r["groups"],[])
            self.assertEqual(lab.summarize([r])["skipped"],1)

    def test_direction_and_symmetric_buckets_even_with_uneven_counts(self):
        top = lab.period(self.panel,"relvol",self.days[0],self.ranked,*self.days[1:3])
        low = lab.period(self.panel,"quietvol",self.days[0],self.ranked[::-1],*self.days[1:3])
        self.assertAlmostEqual(top["ic"],1)
        self.assertAlmostEqual(low["ic"],-1)
        self.assertEqual(top["groups"],low["groups"][::-1])
        self.assertAlmostEqual(top["spread"],-low["spread"])
        self.assertIsNone(lab.summarize([top,top])["ir"])
        self.assertEqual(lab.summarize([top,low])["win"],.5)

    def test_aggregate_matches_snapshot_when_tie_crosses_boundary(self):
        sig,entry,exit_day,end = self.days
        ranked = [(k, self.ranked[4][1] if 3<=i<=5 else score)
                  for i,(k,score) in enumerate(self.ranked)]
        del self.panel.stocks[ranked[4][0]][exit_day]
        rows = lab.snapshot(self.panel,{sig:ranked},"relvol","all",sig,1,end)["rows"]
        for r in rows[3:6]:
            self.assertIsNone(r["group"])
            self.assertEqual(r["groupWeights"],{"1":2/3,"2":1/3})
        groups = lab.period(self.panel,"relvol",sig,ranked,entry,exit_day)["groups"]
        self.assertEqual(len(groups),5)
        for i,g in enumerate(groups,1):
            sample = [(r["forward"],r.get("groupWeights",{str(r["group"]):1}).get(str(i),0))
                      for r in rows if r["forward"] is not None]
            self.assertAlmostEqual(g,sum(r*w for r,w in sample)/sum(w for r,w in sample))

    def test_membership_is_fixed_before_limit_filters_and_adjustment(self):
        sig,entry,exit_day,end = self.days
        one,two,three,four = (self.panel.stocks[k] for k,_ in self.ranked[:4])
        one[entry] = one[entry]._replace(o=11)
        two[exit_day] = two[exit_day]._replace(o=9)
        del three[exit_day]
        four[exit_day] = four[exit_day]._replace(o=5.5,ref=5.,factor=2.)
        table = {sig:self.ranked}
        snap = lab.snapshot(self.panel,table,"relvol","all",sig,1,end)
        self.assertEqual([r["reason"] for r in snap["rows"][:3]],["开盘涨停","开盘跌停","停牌或缺行情"])
        self.assertIsNone(snap["rows"][0]["forward"])
        self.assertAlmostEqual(snap["rows"][3]["forward"],.1)
        self.assertEqual(snap["rows"][5]["group"],2)
        study = lab.study(self.panel,table,"relvol",sig,exit_day)
        s = study[1][0]
        self.assertEqual((s["months"],s["n"],s["total"]),(1,24,27))
        self.assertNotEqual(s["ic"],s["rawIc"])
        self.assertAlmostEqual(s["groups"][0],(.1+.023)/2)
        self.assertEqual((study[5][0]["months"],study[5][0]["pending"]),(0,1))
        pending = lab.snapshot(self.panel,table,"relvol","all",sig,5,end)
        self.assertIsNone(pending["exit"])
        self.assertTrue(all(x["forward"] is None for x in pending["rows"]))

    def test_no_end_date_or_pre_start_leakage(self):
        sig,entry,exit_day,end = self.days
        table = {sig:self.ranked}
        self.assertEqual(lab.study(self.panel,table,"relvol",sig,entry)[1][0]["pending"],1)
        self.assertEqual(lab.study(self.panel,table,"relvol",entry,end)[1][0]["months"],0)
        with patch("research.factor_lab.panel_for",return_value=self.panel):
            with self.assertRaises(ValueError):
                lab.analyze(start=sig,end=end,on="2024-02-04")
        for kw in [{"model":"momentum"},{"scope":"other"},{"horizon":"0"},{"horizon":"3"},{"horizon":"5.0"}]:
            with self.assertRaises(ValueError):
                lab.analyze(**kw)


@unittest.skipUnless(DB.is_file(),"requires the local daily panel")
class PanelTest(unittest.TestCase):
    def test_clock_coverage_and_exact_portfolio_membership(self):
        for key in RULES:
            report = lab.analyze(key,end=ASOF)
            s = report["summary"]
            self.assertGreaterEqual(s["months"],48)
            self.assertGreater(s["n"]/s["total"],.90)
            self.assertEqual(len(s["groups"]),5)
            self.assertEqual(len(report["horizons"]),len(lab.HORIZONS))
            self.assertEqual(report["split"]["recent"]["months"],12)
            self.assertTrue(json.dumps(report,allow_nan=False))
            row = report["periods"][-1]
            hist = lab.analyze(key,end=ASOF,on=row["date"])["snapshot"]
            self.assertEqual(hist["entry"],row["entry"])
            self.assertEqual(hist["exit"],row["exit"])
            self.assertEqual([(x["code"],x["score"]) for x in hist["rows"]],rankings(key,"all")[row["date"]])
            self.assertEqual(row["n"],sum(x["forward"] is not None for x in hist["rows"]))
        short = lab.analyze("volbias",start="2026-12-10",end=ASOF)
        self.assertFalse(short["periods"])
        self.assertFalse(short["snapshot"]["review"])
        self.assertIsNone(short["summary"]["ic"])

    def test_pool_account_returns_match_the_order_ledger(self):
        from dataclasses import replace
        from research.experiments import analyze
        cfg=Settings(model="turn20",slots=8,end=ASOF)
        rows=lab.pools(cfg,5)
        self.assertEqual([row["scope"] for row in rows],["all","510100","159915"])
        for row in rows:
            result=analyze(replace(cfg,scope=row["scope"]))["summary"]
            account=row["portfolio"]
            self.assertEqual(account["total"],result["total"])
            self.assertEqual(account["drawdown"],result["drawdown"])
            self.assertAlmostEqual(account["excess"],account["total"]-result["equal"]["total"])
            self.assertEqual(account["peakWeight"],result["peakWeight"])
            self.assertEqual(account["reviews"],51)
            self.assertEqual(row["summary"],row["horizons"][1])
        sh=rows[1]["summary"]
        self.assertEqual(sh["n"]-sh["used"],16)
        self.assertEqual((sh["months"],sh["rawMonths"]),(50,51))
        with self.assertRaises(ValueError):
            lab.pools(replace(cfg,model="momentum"),5)
        with self.assertRaises(ValueError):
            lab.pools(cfg,True)

    def test_boundaries_and_blocked_opening(self):
        r = lab.analyze("turn20","510100",end=ASOF,on="2024-09-30")
        x = next(p for p in r["periods"] if p["date"]=="2024-09-30")
        self.assertEqual((x["entry"],x["count"],x["n"]),("2024-10-08",48,16))
        self.assertIsNone(x["ic"])
        self.assertIsNotNone(x["rawIc"])
        self.assertEqual(sum(i["reason"]=="开盘涨停" for i in r["snapshot"]["rows"]),32)
        earlier = lab.analyze("turn20",end="2024-12-31",horizon="60")
        self.assertTrue(all(p["exit"]<=earlier["end"] for p in earlier["periods"]))
        self.assertGreater(earlier["summary"]["pending"],0)
        self.assertEqual(earlier["snapshot"]["date"],"2024-12-31")
        self.assertIsNone(earlier["snapshot"]["exit"])
        self.assertEqual(earlier["asOf"],"2024-12-31")
        self.assertGreater(len(panel_for("turn20").days),1000)
