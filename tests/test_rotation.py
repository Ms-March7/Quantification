"""Causal signals, fees, corporate actions and independent replay checks."""
import datetime as dt
import math
import unittest
from dataclasses import replace
from unittest.mock import patch

from research import rotation as r
from tests.test_classic import series


A, B, C = "159516", "588170", "159995"


def trend(days, change, price=10., split=None):
    rows = []
    prev = price
    for i, d in enumerate(days):
        adjusted = prev/2 if i == split else prev
        c = adjusted*(1+change)
        rows.append([d, adjusted, c, max(adjusted, c), min(adjusted, c), adjusted, 999, 100, None])
        prev = c
    return rows


def calendar(n):
    day = dt.date(2023, 1, 2)
    rows = []
    while len(rows) < n:
        if day.weekday() < 5:
            rows.append(day.isoformat())
        day += dt.timedelta(days=1)
    return rows


class AllocationTest(unittest.TestCase):
    def setUp(self):
        self.days = calendar(433)
        self.cfg = replace(r.m.CFG, capital=1_000_000, slots=1)
        self.histories = {A: trend(self.days, .002), B: trend(self.days, -.001)}

    def test_options_reject_bad_inputs(self):
        for item in (None, 1, {}, {"codes": [A]}, {"codes": [A, A]},
                     {"codes": [A, "601857"]}, {"codes": [A, []]},
                     {"codes": [A, B], "start": "2021-01-01"},
                     {"codes": [A, B], "slip": 86},
                     {"codes": [A, B], "capital": 100},
                     {"codes": [A, B], "slots": 3},
                     {"codes": [A, B], "slots": True},
                     {"codes": [A, B], "commission": float("nan")},
                     {"codes": [A, B], "period": "custom", "start": "2020-12-31"},
                     {"codes": [A, B], "lookback": 12},
                     {"codes": [A, B], "future": 0}):
            with self.subTest(item=item), self.assertRaises(ValueError):
                r.options(item)
        self.assertEqual(r.options({"codes": [A, B]})[-1].slots, 1)
        self.assertEqual(r.options({"codes": [A, B, C]})[-1].slots, 2)
        with patch.object(r.m.tape, "history") as history, self.assertRaises(ValueError):
            r.run(dict(codes=[A, B], period="custom", start="2026-11-01", end="2999-01-01"))
        self.assertFalse(history.called)

    def test_rules_cash_risk_floor_and_deterministic_ties(self):
        weights = r.weights([(.04, .2, A), (.08, .5, B), (-.01, .001, C)], 1)
        self.assertEqual(weights["dual"], [0, 1, 0])
        self.assertEqual(weights["scaled"], [1, 0, 0])
        self.assertAlmostEqual(weights["inverse"][-1], (1/.03)/(5+2+1/.03))
        self.assertAlmostEqual(sum(weights["equal"]), 1.)
        tied = r.weights([(.1, .2, B), (.1, .2, A)], 1)
        self.assertEqual(tied["relative"], [0, 1])
        negative = r.weights([(-.01, 0, A), (-.04, .2, B)], 1)
        self.assertFalse(any(negative["dual"]))
        self.assertFalse(any(negative["scaled"]))
        self.assertEqual(negative["relative"], [1, 0])
        partial = r.weights([(.01, .01, A), (0., .11, B)], 2)
        self.assertEqual(partial["dual"], [.5, 0.])

    def test_first_open_previous_close_and_ledger_identity(self):
        data = r.study(self.histories, self.days, 21, self.cfg)
        v = data["reviews"][0]
        first = self.days.index(data["start"])
        self.assertGreaterEqual(first, 22)
        self.assertEqual(v["date"], self.days[first])
        self.assertEqual(v["signal"], self.days[first-1])
        self.assertNotEqual(v["signal"][:7], v["date"][:7])
        self.assertAlmostEqual(v["features"][0][0], 1.002**21-1)
        for key, model in data["models"].items():
            self.assertEqual(len(model["nav"]), len(data["days"]))
            self.assertEqual(len(model["log"]), len(data["reviews"]))
            self.assertAlmostEqual(model["endValue"], self.cfg.capital*(1+model["total"]))
            cash = self.cfg.capital
            holdings = {A: 0., B: 0.}
            for j, trade in enumerate(model["log"]):
                day = data["reviews"][j]["date"]
                for code, qty, price, cost in trade["fills"]:
                    self.assertEqual(int(qty) % 100, 0)
                    self.assertEqual(price, self.histories[code][self.days.index(day)][1])
                    self.assertAlmostEqual(cost, max(5, abs(qty)*price*.00025)+abs(qty)*price*.0005)
                    cash -= qty*price + cost
                    holdings[code] += qty
                self.assertAlmostEqual(cash, trade["cash"])
                self.assertGreaterEqual(cash, -1e-6)
            self.assertEqual(list(holdings.values()), model["units"])
            self.assertAlmostEqual(model["endValue"], cash+sum(model["amounts"]))
            self.assertAlmostEqual(model["nav"][-1], 1+model["total"])
            self.assertLessEqual(model["drawdown"], 0.)
            self.assertAlmostEqual(sum(model["weights"])+cash/model["endValue"], 1.)
        self.assertEqual(data["models"]["dual"]["log"][0]["target"], [1., 0.])

    def test_future_prices_and_same_day_close_cannot_change_target(self):
        x = r.study(self.histories, self.days, 21, self.cfg)
        amended = {k: [row[:] for row in rows] for k, rows in self.histories.items()}
        when = x["reviews"][3]["date"]
        t = self.days.index(when)
        amended[B][t][2] *= 3
        amended[B][t][3] = amended[B][t][2]
        y = r.study(amended, self.days, 21, self.cfg)
        self.assertEqual(x["reviews"][:4], y["reviews"][:4])
        for name, a in x["models"].items():
            b = y["models"][name]
            self.assertEqual(a["log"][:4], b["log"][:4])
            self.assertEqual(a["nav"][:x["days"].index(when)], b["nav"][:x["days"].index(when)])

    def test_adjustment_and_missing_day_never_force_a_rebalance(self):
        x = r.study(self.histories, self.days, 21, self.cfg)
        split = 96
        y = r.study({A: trend(self.days, .002, split=split), B: self.histories[B]},
                    self.days, 21, self.cfg)
        self.assertEqual(x["models"]["dual"]["nav"], y["models"]["dual"]["nav"])
        self.assertAlmostEqual(x["models"]["dual"]["units"][0]*2, y["models"]["dual"]["units"][0])
        absent = x["reviews"][2]["date"]
        shorter = {A: self.histories[A], B: [v for v in self.histories[B] if v[0] != absent]}
        z = r.study(shorter, self.days, 21, self.cfg)
        self.assertEqual(z["skipped"], 1)
        self.assertEqual(z["reviews"][2]["missing"], [B])
        self.assertEqual(z["missing"], [0, 1])
        for m in z["models"].values():
            self.assertFalse(m["log"][2]["fills"])
        self.assertEqual(z["correlations"][1][0][1], len(z["days"])-2)

    def test_independent_tail_and_stress_use_same_orders_as_new_study(self):
        x = r.study(self.histories, self.days, 21, self.cfg)
        s = x["segments"]
        self.assertLess(s["early"]["end"], s["late"]["start"])
        self.assertEqual(s["early"]["count"]+s["late"]["count"], len(x["reviews"]))
        late = r.study(self.histories, self.days, 21, self.cfg, "custom", s["late"]["start"])
        stressed = r.study(self.histories, self.days, 21, replace(self.cfg, slip=self.cfg.slip+15))
        for key, val in x["models"].items():
            self.assertEqual(s["late"]["entries"][key]["total"], late["models"][key]["total"])
            self.assertEqual(val["stressed"], stressed["models"][key]["total"])
        self.assertIsNone(late["segments"])

    def test_common_range_short_series_and_end_cutoff(self):
        h = {A: self.histories[A], B: self.histories[B][120:-3]}
        x = r.study(h, self.days, 21, self.cfg, "custom", self.days[5])
        self.assertEqual(x["end"], self.days[-4])
        self.assertGreaterEqual(x["start"], self.days[142])
        self.assertTrue(x["warnings"])
        with self.assertRaises(ValueError):
            r.study({A: self.histories[A][:15], B: self.histories[B]}, self.days, 21, self.cfg)
        with self.assertRaises(ValueError):
            r.study({A: self.histories[A][:50], B: self.histories[B][100:]}, self.days, 21, self.cfg)
        with patch.object(r.m.tape, "_local", return_value=[]), \
                patch.object(r.m.tape, "history", side_effect=lambda k, *_: (self.histories[k], k, "")):
            limited = r.run(dict(codes=[A, B], period="custom", lookback=21, start=self.days[11], end=self.days[136]))
        self.assertEqual(limited["end"], self.days[136])
        self.assertNotIn(self.days[137], limited["days"])
        self.assertEqual(limited["sources"][A], A)

    def test_correlation_has_true_pairs_and_minimum(self):
        data = [math.sin(1.7*i) for i in range(32)]
        matrix = r.correlations([data, [-v for v in data], [2.]*32, data[:15]+[None]*17], 1)
        self.assertAlmostEqual(matrix[1][0][0], -1.)
        self.assertEqual(matrix[2][0], [None, 31])
        self.assertEqual(matrix[3][0], [None, 14])

    def test_too_expensive_for_one_lot_cannot_create_a_negative_balance(self):
        bar = next(iter(r.derive(series(2)).values()))
        shares = [0.]
        cash, trades, skipped = r.trade([A], self.cfg, bar.date, [bar], [1], shares, 40.)
        self.assertEqual((cash, trades, skipped), (40., [], 1))
