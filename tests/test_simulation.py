"""Offline execution checks. Synthetic data exercise fees, calendar gaps and holdouts."""
import datetime as dt
from dataclasses import replace
from math import prod
import unittest
from unittest.mock import patch

from research import matcher as m, simulation as sim
from tests.test_classic import series
from tests.test_matcher import demo


class SingleStudyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = series(850)
        cls.code = "159516"
        cls.cfg = replace(m.CFG, model="cross")
        cls.report = m.evaluate(cls.code, cls.raw)

    def study(self, *, model="cross", raw=None, cfg=None, period="default", start="", end="", **kwargs):
        rows = self.raw if raw is None else raw
        return sim.simulate(self.code, rows, cfg or replace(self.cfg, model=model),
                            period, start, end or rows[-1][0], **kwargs)

    def test_fixed_holdout_is_identical_to_original_screening(self):
        r = self.report
        self.assertTrue(r["candidates"])
        for row in r["rows"]:
            if not row["selected"]:
                continue
            result = self.study(model=row["model"], period="validation", report=r)
            self.assertEqual(result["proof"]["passed"], row["passed"])
            self.assertEqual(result["proof"]["reasons"], row["reasons"])
            self.assertEqual(result["stability"]["sensitivity"], [])
            self.assertEqual(result["start"], r["split"])
            self.assertEqual(result["days"], r["days"])
            for key, before in (("strategy", row["test"]), ("hold", r["hold"])):
                for stat in ("nav", "total", "drawdown", "invested", "blocked", "closed", "open"):
                    self.assertEqual(result[key][stat], before[stat])

    def test_do_not_promote_unselected_or_revised_validation(self):
        r = self.report
        skipped = next(t for t in r["rows"] if not t["selected"])
        with self.assertRaisesRegex(ValueError, "未入围"):
            self.study(model=skipped["model"], period="validation", report=r)
        with self.assertRaisesRegex(ValueError, "行情已更新"):
            self.study(model=r["candidates"][0], period="validation", report={**r, "days": r["days"][:-1]})
        stale = m.evaluate(self.code, self.raw, warning="来源待核")
        test = self.study(model=r["candidates"][0], period="validation", report=stale, warning=stale["warning"])
        self.assertFalse(test["proof"]["passed"])
        self.assertEqual(test["warning"], "来源待核")

    def test_short_history_still_allows_descriptive_simulation(self):
        rows = self.raw[:420]
        self.assertEqual(m.evaluate("588170", rows)["state"], "short")
        basic = self.study(raw=rows)
        self.assertEqual(len(basic["days"]), 360)
        self.assertEqual(basic["warmup"], 60)
        self.assertIsNone(basic["proof"])
        self.assertEqual(len(self.study(raw=rows, model="elder")["days"]), 220)
        with self.assertRaisesRegex(ValueError, "预热"):
            self.study(raw=rows[:61])
        with self.assertRaisesRegex(ValueError, "预热"):
            self.study(raw=rows[:201], model="elder")

    def test_calendar_windows_and_no_future_rows(self):
        big = series(1470)
        self.assertEqual(len(self.study(raw=big)["days"]), m.MAX_EVALUATION)
        self.assertEqual(len(self.study(raw=big, period="all")["days"]), 1270)
        last = dt.date.fromisoformat(big[-1][0])
        for period in ("1y", "3y", "5y"):
            result = self.study(raw=big, period=period)
            self.assertEqual(result["requested"], m.anniversary(last.isoformat(), int(period[0])))
            self.assertGreaterEqual(result["start"], result["requested"])
            self.assertEqual(result["end"], big[-1][0])
        first, end = self.raw[255][0], self.raw[603][0]
        a = self.study(period="custom", start=first, end=end)
        b = self.study(period="custom", start=first, raw=self.raw[:604])
        self.assertEqual(a, b)
        self.assertEqual(a["days"], [row[0] for row in self.raw[255:604]])

    def test_ledger_balances_and_stress_is_a_full_rerun(self):
        data = self.study()
        for key in ("strategy", "hold"):
            s = data[key]
            self.assertEqual(len(s["nav"]), len(data["days"]))
            self.assertAlmostEqual(s["endValue"], self.cfg.capital*(1+s["total"]), places=6)
            self.assertAlmostEqual(prod(1+y["total"] for y in s["years"]), 1+s["total"])
            self.assertEqual(sum(y["days"] for y in s["years"]), len(data["days"]))
            self.assertEqual(s["fills"], 2*s["closed"]+s["open"])
            self.assertAlmostEqual(self.study(cfg=replace(self.cfg, slip=self.cfg.slip+15))[key]["total"],
                                   s["stressedTotal"])
        trades = data["strategy"]["trades"]
        self.assertGreater(len(trades), 3)
        self.assertAlmostEqual(sum(t["fees"] for t in trades), data["strategy"]["fees"])
        self.assertAlmostEqual(prod(1+t["net"] for t in trades), 1+data["strategy"]["total"])
        opens = {row[0]: row[1] for row in self.raw}
        for trade in trades:
            self.assertLess(trade["signal"], trade["buy"])
            self.assertEqual(trade["buyPrice"], opens[trade["buy"]])
            if trade["sell"]:
                self.assertLess(trade["exitSignal"], trade["sell"])
                self.assertEqual(trade["sellPrice"], opens[trade["sell"]])

    def test_etf_lot_rounding_minimum_and_open_position(self):
        cfg = replace(self.cfg, capital=10000, minimum=5, commission=0, slip=0)
        bars = demo([(10,10,10), (10,10,10), (12,12,10)], {0:"G"})
        self.assertEqual(m.quantity(cfg.capital, bars[1], "etf", cfg), 900)
        marked = m.trial(self.code, bars, "trix", details=True, ledger=True, cfg=cfg)
        self.assertEqual(marked["endValue"], 11795)
        self.assertTrue(marked["open"])
        self.assertEqual(marked["fees"], 5)
        self.assertEqual(marked["trades"][0]["fees"], 5)
        self.assertIsNone(marked["trades"][0]["sellPrice"])
        closed = m.trial(self.code, bars, "trix", max_hold=1, details=True, ledger=True, cfg=cfg)
        self.assertEqual(closed["endValue"], 11790)
        self.assertEqual(closed["fees"], 10)
        self.assertEqual(closed["trades"][0]["reason"], "到期")
        missed = m.trial(self.code, bars, "trix", gaps={bars[1].date}, details=True, ledger=True, cfg=cfg)
        self.assertEqual((missed["blocked"], missed["fills"], missed["fees"]), (1,0,0))

    def test_cost_model_and_gap_warning(self):
        rows = self.raw[:260]+self.raw[261:]
        session = [row[0] for row in self.raw]
        g = self.study(raw=rows, sessions=session)
        self.assertEqual(g["gaps"], 1)
        hk = sim.simulate("00700", self.raw, self.cfg, "default", "", self.raw[-1][0])
        self.assertEqual(hk["market"], "hk")
        self.assertAlmostEqual(hk["hold"]["fees"], self.cfg.capital*.002/1.002)
        self.assertAlmostEqual(m.charge(100000,"2026-12-23","sell","hk",replace(self.cfg,slip=20)),350)
        self.assertGreater(m.charge(100000,"2026-12-23","sell","cn"),
                           m.charge(100000,"2026-12-23","sell","etf"))

    def test_validate_payload_before_loading_prices(self):
        valid = dict(code=self.code, model="cross")
        self.assertEqual(sim.subject({**valid,"code":"920001"})[0],"920001")
        for bad in (None, [], {}, {"code":"sh000001"}, {"code":"930001"}, {"code":"１２３４５６"},
                    {"model":"momentum"}, {"model":"unknown"}, {"period":"other"}, {"hold": True},
                    {"capital": 9999}, {"commission":-1}, {"minimum":31}, {"slip":86},
                    {"period":"validation","hold":90}, {"code":"00700","minimum":9},
                    {"start":"2021-01-01"}, {"period":"custom"}, {"period":"custom","start":"2026-02-29"},
                    {"code":"600001","future":True}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                sim.subject({**valid,**bad} if bad else bad)
        with patch.object(m,"_history",return_value=(self.raw, "offline", "", ())) as prices:
            r = sim.run({**valid,"hold":0,"period":"1y"})
            self.assertEqual(r["settings"]["hold"], 0)
            self.assertEqual(prices.call_args[0][0],"sz159516")
            self.assertEqual(r["source"], "offline")

    def test_stability_accounting_and_independent_parts(self):
        result = self.study(cfg=replace(self.cfg, hold=27))
        stats = result["stability"]
        self.assertEqual(sum(p["days"] for p in stats["regimes"].values()), len(result["days"]))
        for key in ("strategy", "hold"):
            self.assertAlmostEqual(sum(p[key] for p in stats["regimes"].values()), result[key]["total"])
        self.assertEqual(len(stats["parts"]), 3)
        self.assertEqual(sum(p["days"] for p in stats["parts"]), len(result["days"]))
        for i, part in enumerate(stats["parts"]):
            if i:
                self.assertLess(stats["parts"][i-1]["end"], part["start"])
            replay = self.study(cfg=replace(self.cfg, hold=27), period="custom",
                                start=part["start"], end=part["end"])
            self.assertEqual(part["total"], replay["strategy"]["total"])
            self.assertEqual(part["hold"], replay["hold"]["total"])
        self.assertEqual([t["limit"] for t in stats["sensitivity"]], [5, 10, 20, 27, 40, 0])
        for entry in stats["sensitivity"]:
            replay = self.study(cfg=replace(self.cfg, hold=entry["limit"]))
            self.assertEqual(entry["total"], replay["strategy"]["total"])
            self.assertEqual(entry["closed"], replay["strategy"]["closed"])

    def test_regime_does_not_use_todays_close(self):
        bars = list(sim.derive(self.raw[:61]).values())
        changed = bars[:-1]+[bars[-1]._replace(c=bars[-1].c*4)]
        nav = dict(nav=[1.2], total=.2)
        self.assertEqual(sim.regimes(bars, 60, nav, nav), sim.regimes(changed, 60, nav, nav))
        short = self.study(raw=self.raw[:70])
        self.assertEqual(short["stability"]["parts"], [])

    def test_portfolio_segments_have_no_shared_days(self):
        calls = []
        def compact(cfg):
            calls.append(cfg)
            return (dict(start=cfg.start,end=cfg.end,total=.1,excess=0,drawdown=-.06,trades=5,charges=8),[])
        days = [(dt.date(2024,1,1)+dt.timedelta(days=i)).isoformat() for i in range(100)]
        cfg = replace(self.cfg,start=days[0],end=days[-1],slip=95)
        with patch("research.experiments.compact", side_effect=compact):
            r = sim.portfolio_checks(cfg, days)
            self.assertEqual(r["first"]["end"],days[69])
            self.assertEqual(r["last"]["start"],days[70])
            self.assertEqual(r["extra"],5)
            self.assertEqual(calls[-1],replace(cfg,slip=100))
            self.assertIsNone(sim.portfolio_checks(calls[-1],days)["stressed"])
            with self.assertRaises(ValueError):
                sim.portfolio_checks(cfg,days[:20])
