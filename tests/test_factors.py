import unittest
from math import sqrt
from statistics import stdev
from unittest.mock import patch

from research.backtest import run
from research.experiments import analyze,compare,candidates,model_paths
from research.factors import build,prior_month,rankings,review_days,score
from research.indicators import market
from research.market import DB
from research.rules import FACTORS,Settings
from tests.test_portfolio import bar,panel


class RankingTest(unittest.TestCase):
    def test_complete_months_and_quarters(self):
        days=["2024-01-31","2024-02-01","2024-02-29","2024-03-01","2024-03-29","2024-04-01"]
        self.assertEqual(review_days(days,"momentum"),days[::2])
        self.assertEqual(review_days(days,"lowvol"),["2024-03-29"])
        self.assertEqual(review_days(days[:-1],"lowvol"),[])
        self.assertEqual(prior_month("2025-01",1),"2024-12")
        self.assertEqual(prior_month("2025-09",12),"2024-09")

    def test_measurements_and_gaps(self):
        days=["2024-03-27","2024-03-28","2024-03-29"]
        rows={d:bar(d,price,10) for d,price in zip(days,[10.,11.,9.])}
        self.assertAlmostEqual(score(rows,"lowvol",days),sqrt(252)*stdev([0,.1,-.1]))
        self.assertAlmostEqual(score(rows,"high52",days),9/11)
        self.assertAlmostEqual(score(rows,"momentum",[days[0],days[-1]]),-.1)
        self.assertIsNone(score(rows,"high52",days+["2024-04-01"]))
        rows[days[-1]]=rows[days[-1]]._replace(factor=2.)
        self.assertAlmostEqual(score(rows,"high52",days),1.)
        self.assertAlmostEqual(score(rows,"momentum",[days[0],days[-1]]),.8)

    def test_momentum_excludes_formation_month_and_future_prices(self):
        days=["2023-02-28","2024-01-31","2024-02-29","2024-03-01"]
        stocks={k:{d:bar(d,p) for d,p in zip(days,prices)} for k,prices in {
            "600001":[10,12,2,1],"600002":[10,11,99,120],"600003":[10,12,11,11]}.items()}
        m=panel(days,stocks)
        ranks=build(m,"momentum","all")[days[2]]
        self.assertEqual([k for k,_ in ranks],["600001","600003","600002"])
        self.assertAlmostEqual(ranks[0][1],.2)
        m.stocks["600002"][days[-1]]=bar(days[-1],1)
        self.assertEqual(build(m,"momentum","all")[days[2]],ranks)

    def test_reversal_uses_only_latest_completed_month_and_adjusted_levels(self):
        days=["2024-11-29","2024-12-31","2025-01-31","2025-02-03"]
        m=panel(days,{k:{d:bar(d,p) for d,p in zip(days,prices)} for k,prices in {
            "600001":[50,20,9,100],"600002":[10,10,8,1],"600003":[1,10,8,1],"600004":[10,10,11,1]}.items()})
        m.stocks["600001"][days[2]]=bar(days[2],9)._replace(factor=2.)
        ranks=build(m,"reversal","all")[days[2]]
        self.assertEqual([k for k,_ in ranks],["600002","600003","600001","600004"])
        for (_,v),target in zip(ranks,[-.2,-.2,-.1,.1]):
            self.assertAlmostEqual(v,target)
        m.stocks["600002"][days[-1]]=bar(days[-1],1000)
        self.assertEqual(build(m,"reversal","all")[days[2]],ranks)
        del m.stocks["600003"][days[1]]
        self.assertNotIn("600003",dict(build(m,"reversal","all")[days[2]]))

    def test_target_survives_expiry_signal_and_cannot_trade_before_next_open(self):
        days=["2024-01-31","2024-02-01","2024-02-02","2024-02-29","2024-03-01",
              "2024-03-29","2024-04-01","2024-04-02"]
        a,b="600001","600002"
        m=panel(days,{k:{d:bar(d,signal="S") for d in days} for k in (a,b)})
        ranks={days[0]:[(a,.8),(b,.6)],days[3]:[(a,.7),(b,.1)],days[5]:[(b,.9),(a,.2)]}
        c=Settings(start=days[0],end=days[-1],slots=1,model="high52",hold=1)
        with patch("research.factors.build",return_value=ranks):
            out=run(c,m)
        self.assertEqual(len(out["trades"]),1)
        first=out["trades"][0]
        self.assertEqual((first["entry"],first["due"],first["exit"]),(days[1],days[5],days[6]))
        self.assertEqual(first["reason"],"调出组合")
        self.assertEqual((first["rank"],first["score"]),(1,.8))
        self.assertEqual(out["open"][0]["entry"],days[6])
        self.assertEqual(out["summary"]["counts"]["retained"],1)
        self.assertLessEqual(out["summary"]["peakWeight"]["weight"],1)


@unittest.skipUnless(DB.is_file(),"requires the local daily panel")
class FactorIntegrationTest(unittest.TestCase):
    def test_portfolio_accounting_and_order_provenance(self):
        calendar=market().days
        results=model_paths(Settings(model="lowvol"))
        self.assertEqual(set(results["models"]),set(FACTORS))
        for k in FACTORS:
            cfg=Settings(model=k)
            report=analyze(cfg)
            stats=report["summary"]
            self.assertEqual(stats["net"],results["models"][k]["net"])
            self.assertAlmostEqual(stats["net"],cfg.capital+stats["realized"]+stats["floating"],places=2)
            self.assertEqual(stats["counts"]["reviews"],17 if k=="lowvol" else 51)
            self.assertTrue(0<stats["peakWeight"]["weight"]<=1)
            table=rankings(k,"all")
            for trade in report["trades"]+report["open"]:
                self.assertEqual(trade["entry"],calendar[calendar.index(trade["signal"])+1])
                self.assertLessEqual(trade["rank"],cfg.slots)
                self.assertEqual((trade["code"],trade["score"]),table[trade["signal"]][trade["rank"]-1])
            self.assertEqual(candidates(cfg,cfg.end)["date"],stats["reviews"][-1])
            self.assertFalse(candidates(cfg,cfg.start)["rows"])
            self.assertEqual(sum(r["passed"] for r in candidates(cfg,cfg.end)["rows"]),8)

    def test_robustness_has_no_technical_filters(self):
        cfg=Settings(model="lowvol")
        diagnostics=compare(cfg)
        self.assertEqual({v["group"] for v in diagnostics["variants"]},{"models","stress","split"})
        self.assertEqual(diagnostics["events"],[])
        self.assertEqual(len(diagnostics["variants"]),len(FACTORS)+8)
