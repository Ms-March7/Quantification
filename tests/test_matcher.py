"""Single-security validation, isolated from the main panel, network and user preferences."""
import datetime as dt
import json
import unittest
from math import prod
from unittest.mock import patch

from research import matcher, simulation
from research.indicators import MODELS, derive
from research.matcher import evaluate, screen, trial, validate
from research.rules import FACTORS, costs
from tests.test_classic import series


def demo(prices, signals):
    day = dt.date(2024, 2, 19)
    rows = []
    for i, price in enumerate(prices):
        op, close, ref = price
        rows.append([(day + dt.timedelta(days=i)).isoformat(), op, close, max(op,close),
                     min(op,close), ref, 10000, 1., 2.])
    return [b._replace(trix=signals.get(i,"")) for i,b in enumerate(derive(rows).values())]


class ProtocolTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = series(850)
        cls.report = evaluate("600000", cls.raw)

    def test_brief_batch_matches_the_detailed_holdout_without_trades(self):
        for args in ({},{"catalog":"base"},{"warning":"行情待核"}):
            full=evaluate("600000",self.raw,**args) if args else self.report
            summary=evaluate("600000",self.raw,brief=True,**args)
            for key in ("code","state","picked","candidates","first","end","split","start","catalog","available","models"):
                self.assertEqual(summary[key],full[key],key)
            self.assertEqual(summary["hold"],full["hold"]["total"])
            self.assertEqual(summary["holdDrawdown"],full["hold"]["drawdown"])
            self.assertNotIn("candles",summary)
            self.assertEqual([r["model"] for r in summary["rows"]],full["candidates"])
            for short in summary["rows"]:
                match=next(r for r in full["rows"] if r["model"]==short["model"])
                self.assertEqual(short["passed"],match["passed"])
                self.assertEqual(short["outcome"],match["outcome"])
                self.assertEqual(bool(short["outcome"]),short["passed"])
                self.assertEqual(short["reasons"],match["reasons"])
                for key in ("total","drawdown","closed"):
                    self.assertEqual(short[key],match["test"][key])
        self.assertEqual(evaluate("600000",self.raw[:100],brief=True)["state"],"short")

    def test_comparison_reinvests_reference_change_and_excludes_open_day(self):
        raw=[["2026-12-22",10.,10.,10.,10.,10.,100,1.,None],
             ["2026-12-23",5.,5.,5.,5.,5.,200,1.,None],
             ["2026-12-24",5.,5.5,5.5,5.,5.,150,1.,None],
             ["2026-12-25",5.,6.,6.,5.,5.5,200,1.,None]]
        with patch.object(matcher.quotes,"now",return_value=dt.datetime(2026,12,25,14,1)), \
             patch.object(matcher,"_history",return_value=(raw,"mock","",())):
            a=matcher.closes("600000")
            self.assertEqual(a["rows"],[["2026-12-22",10.],["2026-12-23",10.],["2026-12-24",11.]])
            self.assertEqual(a["nextSession"],"2026-12-25")
            b=matcher.closes("00700")
            self.assertEqual(b["nextSession"],"2026-12-28")
            self.assertEqual(a["rows"],b["rows"])
            for code in ("","abc","６０００００","sh600000"):
                with self.assertRaises(ValueError):
                    matcher.closes(code)

    def test_alert_calendar_skips_weekends_and_refuses_unknown_holidays(self):
        self.assertEqual(matcher.next_session("2026-12-25",False),"2026-12-28")
        self.assertEqual(matcher.next_session("2026-12-31",False),"2027-01-04")
        self.assertIsNone(matcher.next_session("2099-01-01",True))

    def test_index_comparison_uses_points_and_hk_cutoff(self):
        chart=dict(rows=[dict(time=f"2026-12-{d}",c=d*100) for d in (22,23,24,25)],source="mock")
        with patch.object(matcher.quotes,"now",return_value=dt.datetime(2026,12,25,15,45)), \
             patch("research.benchmarks.chart",return_value=chart):
            self.assertEqual(matcher.closes("hkHSI")["rows"][-1],["2026-12-24",2400])
            self.assertEqual(matcher.closes("sh000001")["rows"][-1],["2026-12-25",2500])

    def test_covers_only_single_asset_rules_and_reconciles_nav(self):
        d = self.report
        keys = {r["model"] for r in d["rows"]}
        self.assertEqual(keys, set(MODELS))
        self.assertFalse(set(FACTORS) & keys)
        self.assertEqual(len(keys), 38)
        self.assertEqual(d["days"][0],d["split"])
        self.assertEqual(len(d["days"]),len(d["candles"]))
        self.assertLess(d["periods"][-1][1],d["split"])
        self.assertEqual(d["periods"][0][0],self.raw[200][0])
        self.assertTrue(0 < len(d["picked"]) <= len(d["candidates"]) <= 3)
        self.assertEqual(len({r["family"] for r in d["rows"] if r["selected"]}),len(d["candidates"]))
        self.assertEqual(d["hold"]["closed"],0)
        for r in d["rows"]:
            s = r["test"]
            self.assertEqual(len(s["nav"]),len(d["days"]))
            self.assertAlmostEqual(s["nav"][-1],1+s["total"],places=5)
            self.assertAlmostEqual(prod(1+t["net"] for t in s["trades"]),1+s["total"])
            self.assertEqual(s["closed"]+int(s["open"]),len(s["trades"]))
            self.assertLessEqual(s["stress"],s["total"]+1e-14)
            self.assertAlmostEqual(1+s["stress"],(1+s["total"])*.9985**(2*s["closed"]+s["open"]))
            self.assertLessEqual(s["wins"],s["closed"])
            self.assertTrue(0 <= s["invested"] <= 1)
            for t in s["trades"]:
                self.assertLess(t["signal"],t["buy"])
                if t["sell"]:
                    self.assertLessEqual(t["buy"],t["exitSignal"])
                    self.assertLess(t["exitSignal"],t["sell"])
        json.dumps(d,allow_nan=False)

    def test_late_price_changes_cannot_change_selection_or_rank(self):
        old = self.report
        new = [row[:] for row in self.raw]
        for row in new:
            if row[0]>=old["split"]:
                row[1:6]=[50.,50.,50.,50.,50.]
        d = evaluate("600000",new)
        self.assertEqual([(r["model"],r["dev"]) for r in d["rows"]],
                         [(r["model"],r["dev"]) for r in old["rows"]])
        self.assertEqual(d["candidates"],old["candidates"])
        self.assertEqual(d["picked"],[])
        self.assertEqual(d["state"],"none")
        self.assertTrue(all(r["reasons"] for r in d["rows"] if r["selected"]))

    def test_point_in_time_and_short_history_refusal(self):
        short = evaluate("688825",self.raw,through=self.raw[562][0])
        self.assertEqual((short["state"],short["count"],short["rows"]),("short",563,[]))
        self.assertEqual(short["minimum"],564)
        complete = evaluate("688825",self.raw,through=self.raw[563][0])
        self.assertTrue(complete["days"])
        self.assertEqual(complete["days"][-1],self.raw[563][0])
        changed = [r[:] for r in self.raw]
        changed[-1][2]=float("nan")
        self.assertEqual(complete,evaluate("688825",changed,through=self.raw[563][0]))
        with self.assertRaises(ValueError):
            evaluate("600000",changed)
        with self.assertRaises(ValueError):
            evaluate("600000",self.raw+[self.raw[-1]])
        with self.assertRaises(ValueError):
            evaluate("600000",[])
        self.assertEqual(evaluate("600000",series(1440))["start"],series(241)[240][0])

    def test_no_forced_candidate_flat_series_and_stale_data(self):
        flat = [[r[0],100.,100.,100.,100.,100.,2000,1000.,.5] for r in series(750)]
        d = evaluate("600000",flat)
        self.assertEqual(d["state"],"none")
        self.assertEqual(d["candidates"],[])
        self.assertTrue(all(r["dev"]["reasons"] for r in d["rows"]))
        stale = evaluate("600000",self.raw,through="2026-06-30")
        self.assertEqual(stale["state"],"stale")
        self.assertEqual(stale["picked"],[])
        self.assertEqual(stale["candidates"],self.report["candidates"])
        self.assertFalse(any(r["passed"] for r in stale["rows"]))
        self.assertEqual(evaluate("600000",self.raw,warning="数据更新失败")["picked"],[])

    def test_library_fallback_and_explicit_history_requirements(self):
        self.assertEqual((self.report["models"],self.report["catalog"]),(38,"all"))
        raw = self.raw[:703]
        auto = evaluate("00700",raw)
        self.assertEqual((auto["warmup"],auto["models"],auto["fallback"]),(60,26,True))
        self.assertEqual({x["model"] for x in auto["rows"]},set(matcher.BASE_MODELS))
        strict = evaluate("00700",raw,catalog="all")
        self.assertEqual((strict["state"],strict["available"],strict["minimum"]),("short",503,704))
        full = evaluate("00700",self.raw[:704])
        self.assertEqual((full["available"],full["warmup"],full["models"]),(504,200,38))
        self.assertEqual(full["rolling"],[])

    def test_fixed_dates_identical_cashflows_with_both_libraries(self):
        a = evaluate("600000",self.raw, start=self.raw[233][0], through=self.raw[823][0])
        b = evaluate("600000",self.raw, start=self.raw[233][0], through=self.raw[823][0], catalog="base")
        self.assertEqual([a[k] for k in ("start","end","available","period")],
                         [self.raw[233][0],self.raw[823][0],591,"custom"])
        self.assertEqual((a["days"],a["hold"]),(b["days"],b["hold"]))
        core = {r["model"]:r["test"] for r in a["rows"]}
        for row in b["rows"]:
            self.assertEqual(row["test"],core[row["model"]])
        short = evaluate("600000",self.raw,start=self.raw[-60][0])
        self.assertEqual((short["state"],short["available"]),("short",60))

    def test_rolling_forward_boundaries_and_frozen_choices(self):
        raw = series(1400)
        d = evaluate("600000",raw)
        self.assertEqual(len(d["rolling"]),3)
        bars = list(derive(raw).values())
        for i,w in enumerate(d["rolling"]):
            j = 800+200*i
            self.assertEqual((w["start"],w["trainEnd"],w["split"],w["end"],w["days"]),
                             (raw[j-600][0],raw[j-1][0],raw[j][0],raw[j+199][0],200))
            self.assertTrue(set(w["picked"])<=set(w["candidates"])<=set(MODELS))
            self.assertTrue(all((not x["reasons"])==(k in w["picked"]) for k,x in w["stats"].items()))
            for k in ("kdj","multi","turtle","connors","stochrsi"):
                self.assertEqual(w["stats"][k]["total"],trial("600000",bars[j-1:j+200],k)["total"])
            after = [r[:] for r in raw]
            for r in after[j:]:
                r[1:6] = [30.]*5
            changed = evaluate("600000",after)["rolling"]
            self.assertEqual(changed[i]["candidates"],w["candidates"])
            self.assertEqual(changed[:i],d["rolling"][:i])
        self.assertEqual(d["rolling"][-1]["end"],d["end"])
        warn = evaluate("600000",raw,warning="末段缺失")
        self.assertEqual(warn["rolling"][-1]["picked"],[])
        self.assertEqual(warn["picked"],[])

    def test_calendar_lookback_boundaries_and_invalid_options(self):
        self.assertEqual(matcher.anniversary("2024-02-29",3),"2021-03-01")
        raw = series(2220)
        for n in (3,5):
            d = evaluate("600000",raw,period=str(n)+"y")
            self.assertEqual(d["start"],matcher.anniversary(raw[-1][0],n))
            self.assertEqual(d["rolling"][-1]["end"],raw[-1][0])
        self.assertEqual(evaluate("600000",raw,period="all")["available"],2020)
        for kwargs in [dict(start="2024-03-14",end="2023-03-14"),dict(end="2024-02-30"),
                       dict(start="20240101"),dict(period="3y",start="2021-01-01"),
                       dict(catalog="invalid"),dict(period="custom"),dict(period="10y")]:
            with self.assertRaises(matcher.SelectionError):
                matcher.check_options(**kwargs)

    def test_pass_reasons_keep_strict_return_and_relative_and_absolute_drawdown_gates(self):
        hold=dict(total=.25, drawdown=.20)
        for total,risk,label in [(.3,.15,"both"),(.3,.17,"return"),(.24,.15,"risk"),(.25,.17,"tie")]:
            self.assertEqual(matcher.outcome(dict(total=total,drawdown=risk),hold),label)
        self.assertFalse(matcher.improves_drawdown(dict(drawdown=.03),dict(drawdown=.04)))
        self.assertTrue(matcher.improves_drawdown(dict(drawdown=.08),dict(drawdown=.10)))

    def test_years_partition_actual_days_and_compound_without_year_end_trades(self):
        d=evaluate("600000",series(2000))
        for s in [d["hold"]]+[row["test"] for row in d["rows"]]:
            years=s["years"]
            self.assertGreaterEqual(len(years),2)
            self.assertEqual(sum(y["days"] for y in years),len(d["days"]))
            self.assertAlmostEqual(prod(1+y["total"] for y in years),1+s["total"],places=12)
            offset=0
            for y in years:
                self.assertEqual(y["start"],d["days"][offset])
                self.assertEqual(y["start"][:4],y["end"][:4])
                offset+=y["days"]
                self.assertEqual(y["end"],d["days"][offset-1])
                self.assertLessEqual(y["drawdown"],s["drawdown"]+1e-12)

    def test_holdout_requires_risk_and_evidence(self):
        good = dict(total=.15,drawdown=.14,closed=3,wins=2,stress=.11,withoutBest=.02)
        hold = dict(total=.25,drawdown=.20)
        self.assertEqual(validate(good,hold),[])
        for change in [dict(closed=2),dict(wins=1),dict(drawdown=.19),dict(stress=-.1),
                       dict(total=.5,drawdown=.301),dict(withoutBest=-.01)]:
            self.assertTrue(validate({**good,**change},hold),change)
        self.assertTrue(validate({**good,"drawdown":.03},dict(total=.25,drawdown=.04)))

    def test_single_winner_stress_and_development_gates(self):
        block = dict(total=.03,drawdown=.15,closed=4,stress=.01,best=.02)
        self.assertFalse(screen([block]*3)["reasons"])
        for change in [dict(closed=2),dict(stress=-.1),dict(best=.19),dict(total=0.)]:
            self.assertTrue(screen([{**block,**change}]*3)["reasons"],change)


class HongKongHistoryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = [[d,o,c,h,l,v] for d,o,c,h,l,_,v,_,_ in series(2000)]
        cls.current = dict(rows=matcher.tape.candles(cls.raw[-640:],"day",{},adjusted=True))
        cls.earlier = cls.raw[-1274:-634]
        cls.oldest = cls.raw[-1908:-1268]

    def test_same_basis_join_is_bounded_and_deduplicated(self):
        with patch("research.tape.hk_daily",return_value=self.current), \
             patch("research.tape.read_json",side_effect=[dict(hfqday=self.earlier),dict(hfqday=self.oldest)]) as pages:
            result=matcher.hk_rows("hk00700")
        self.assertEqual(pages.call_count,2)
        self.assertIn(self.current["rows"][5]["time"]+",640,hfq",pages.call_args_list[0].args[0])
        self.assertEqual([r[0] for r in result],[r[0] for r in self.raw[-1600:]])
        self.assertTrue(all(a[2]==b[5] for a,b in zip(result,result[1:])))
        self.assertEqual(len(self.current["rows"]),640)
        self.assertEqual(evaluate("00700",result)["available"],1200)

    def test_mismatched_seam_or_failed_history_never_changes_current_prices(self):
        for index in (0,1,2,3,4,5):
            page = [row[:] for row in self.earlier]
            page[-3][index] = page[-4][0] if not index else page[-3][index]+(1 if index == 5 else .002)
            with patch("research.tape.hk_daily",return_value=self.current), \
                 patch("research.tape.read_json",return_value=dict(hfqday=page)) as fetch:
                self.assertEqual(matcher.tape.hk_research_history("hk00700"),self.current["rows"])
                self.assertEqual(fetch.call_count,1)
        with patch("research.tape.hk_daily",return_value=self.current), \
             patch("research.tape.read_json",side_effect=[dict(hfqday=self.earlier),OSError("offline")]):
            self.assertEqual(len(matcher.hk_rows("hk00700")),1274)
        with patch("research.tape.hk_daily",return_value=dict(rows=self.current["rows"][:200])), \
             patch("research.tape.read_json") as fetch:
            self.assertEqual(len(matcher.hk_rows("hk00700")),200)
            fetch.assert_not_called()


class LongStudyTests(unittest.TestCase):
    """Exercise both public study paths without a database, external clock or quote service."""

    def setUp(self):
        matcher.release()
        self.addCleanup(matcher.release)
        self.raw = series(1730, split=480)
        self.last = self.raw[-1][0]
        self.dates = [r[0] for r in self.raw]
        self.base = (self.raw[-900:], "本地", "", self.dates[-900:])
        self.history = self.replace(matcher, "_history", self.base)
        self.extension = self.replace(matcher.chart_history, "mainland", (self.raw, "all", "历史源", ""))
        self.replace(matcher.chart_history, "market_days", self.dates)
        self.replace(matcher.quotes, "now", dt.datetime.fromisoformat(self.last+"T18:00"))

    def replace(self, obj, name, value):
        stub = patch.object(obj, name, return_value=value)
        self.addCleanup(stub.stop)
        return stub.start()

    def compare(self, code, **options):
        result = matcher.match(code, catalog="all", **options)
        other = simulation.run(dict(code=code, model="cross", **options))
        for key in ("first","count","start","end","warmup","source","historyNote"):
            self.assertEqual(result.get(key), other.get(key), key)
        self.assertEqual(result["available"], len(other["days"]))
        json.dumps([result, other], allow_nan=False)
        return result

    def test_all_and_early_custom_use_the_same_extended_history(self):
        result = self.compare("603986", period="all")
        self.assertEqual((result["start"], result["available"]), (self.dates[200], 1530))
        self.assertIn("历史源", result["source"])
        result = self.compare("603986", period="custom", start=self.dates[210], end=self.dates[750])
        self.assertEqual((result["start"], result["end"], result["count"]),
                         (self.dates[210], self.dates[750], 751))

    def test_default_validation_and_recent_custom_preserve_original_sample(self):
        for kind in ("default", "validation", "1y", "custom"):
            start = self.dates[-560] if kind == "custom" else ""
            data = matcher.study_history("sh603986", self.last, 0, 0, kind, start, self.last)
            self.assertEqual(data, self.base+({},))
        self.extension.assert_not_called()
        result = self.compare("603986", period="3y")
        self.assertEqual(result["start"], matcher.anniversary(self.last, 3))
        self.assertEqual(result["first"], self.dates[0])

    def test_partial_and_failed_seams_never_cache_a_shortened_all_result(self):
        self.extension.side_effect = [(self.raw, "partial", "", ""), ValueError("seam"),
                                      (self.raw, "all", "历史源", "")]
        for _ in range(2):
            with self.assertRaisesRegex(matcher.SelectionError, "重试"):
                matcher.match("603986", period="all")
        self.assertEqual(matcher.match("603986", period="all")["first"], self.dates[0])

    def test_first_missing_ref_is_not_fabricated_and_later_missing_ref_fails(self):
        self.raw[0][5] = None
        result = self.compare("510300", period="all")
        self.assertEqual((result["historyStart"], result["first"]), tuple(self.dates[:2]))
        self.assertIn("参考价", result["historyNote"])
        self.raw[28][5] = None
        with self.assertRaisesRegex(ValueError, "价量异常"):
            simulation.run(dict(code="510300", model="cross", period="all"))

    def test_missing_turnover_amount_only_disables_amount_dependent_fields(self):
        expected = derive(self.raw[:350])
        for r in self.raw[:350]:
            r[7] = None
        for d, bar in derive(self.raw[:350]).items():
            self.assertIsNone(bar.vwap)
            self.assertIsNone(bar.pressure)
            self.assertTrue(all(bar.signal(m) == expected[d].signal(m) for m in MODELS))
        result = self.compare("000001", period="all")
        self.assertIn("350 日成交额暂缺", result["historyNote"])
        self.assertEqual(result["available"], 1530)
        for index in (1, 5, 6, 7):
            row = self.raw[0][:]
            row[index] = float("nan")
            with self.assertRaises(ValueError):
                matcher.closed_rows([row], self.last, "cn", (), "")

    def test_hk_uses_adjusted_pages_excludes_halts_and_checks_symbol(self):
        rows = [dict(time=d,o=o,c=c,h=h,l=l,v=v,a=a,turn=t) for d,o,c,h,l,_,v,a,t in self.raw]
        rows[380].update(v=0,c=1,l=1)
        quote = dict(code="hk00700", basis="hfq", history="all", rows=rows)
        with patch.object(matcher.tape, "tape", return_value=quote) as fetch:
            result = self.compare("00700", period="all")
            self.history.assert_not_called()
            fetch.assert_called_with("hk00700", "day", "hfq", full=True)
            self.assertEqual(result["available"], 1529)
            self.assertEqual(matcher._hk_bars(rows)[381][5], rows[379]["c"])
            for changed in (dict(code="hk00981"), dict(basis="qfq"), dict(history="partial")):
                fetch.return_value = quote | changed
                with self.assertRaises(matcher.SelectionError):
                    simulation.run(dict(code="00700", model="cross", period="all"))


class ExecutionTests(unittest.TestCase):
    def test_trading_costs_and_orders_use_next_open(self):
        bars = demo([(10,10,10),(10.5,11,10),(11.3,10.9,11)],{0:"G",1:"S"})
        result = trial("600000",bars,"trix",details=True)
        t = result["trades"][0]
        self.assertEqual([t["signal"],t["buy"],t["sell"]],[b.date for b in bars])
        buy = 95100*10.5
        sell = 95100*11.3
        self.assertLess(buy+sum(costs(buy,t["buy"],"buy",matcher.CFG)),1e6)
        target = sell-buy-sum(costs(buy,t["buy"],"buy",matcher.CFG))-sum(costs(sell,t["sell"],"sell",matcher.CFG))
        self.assertAlmostEqual(result["total"],target/1e6)
        self.assertEqual(result["closed"],1)
        self.assertFalse(result["open"])

    def test_blocked_buy_is_dropped_and_blocked_sale_is_retried(self):
        bars = demo([(10,10,10),(11,11,10),(11,11,11)],{0:"G"})
        stat = trial("600000",bars,"trix",details=True)
        self.assertEqual((stat["blocked"],stat["trades"]),(1,[]))
        self.assertTrue(trial("600000",bars,None)["open"])
        self.assertTrue(trial("159995",bars,"trix")["open"])
        self.assertTrue(trial("00700",bars,"trix")["open"])
        bars = demo([(10,10,10),(10,10,10),(9,9,10),(9.2,9,9)],{0:"G",1:"S"})
        stat = trial("600000",bars,"trix",details=True)
        self.assertEqual(stat["blocked"],1)
        self.assertEqual(stat["trades"][0]["sell"],bars[3].date)
        self.assertEqual(stat["trades"][0]["exitSignal"],bars[1].date)
        self.assertFalse(trial("600000",bars,"trix",gaps={bars[1].date})["open"])
        self.assertEqual(trial("600000",bars,"trix",gaps={bars[1].date})["closed"],0)

    def test_ex_date_and_twenty_sessions(self):
        plain = demo([(10,10,10)]*23,{0:"G"})
        split = demo([(10,10,10)]*2+[(5,5,5)]*21,{0:"G"})
        result = trial("600000",split,"trix",details=True)
        self.assertEqual(result,trial("600000",plain,"trix",details=True))
        t = result["trades"][0]
        self.assertEqual((t["days"],t["reason"],t["sell"]),(20,"到期",split[21].date))
        self.assertLess(result["total"],0.)
        self.assertAlmostEqual(result["drawdown"],-result["total"])

    def test_optional_expiry_diagnostic_cannot_change_main_verdict(self):
        bars=demo([(10,10,10)]*28,{0:"G",24:"S"})
        fixed=trial("600000",bars,"trix",details=True)
        alternate=trial("600000",bars,"trix",details=True,max_hold=0)
        self.assertEqual((fixed["trades"][0]["reason"],fixed["trades"][0]["days"]),("到期",20))
        self.assertEqual((alternate["trades"][0]["reason"],alternate["trades"][0]["days"]),("S",24))
        self.assertEqual(alternate["trades"][0]["sell"],bars[25].date)
        self.assertTrue(trial("600000",bars[:24],"trix",max_hold=0)["open"])
        self.assertEqual(trial("600000",bars,"trix",details=True),fixed)

    def test_one_trade_cannot_explain_a_pass_even_with_marked_profit(self):
        bars = demo([(10,10,10),(10,11,10),(11,11,11)],{0:"G",1:"S"})
        for end in (2,3):
            s = trial("600000",bars[:end],"trix")
            self.assertGreater(s["total"],0)
            self.assertAlmostEqual(s["withoutBest"],0)
            why = validate(dict(s, closed=4, wins=3),dict(total=.01,drawdown=.15))
            self.assertTrue(any("集中" in x for x in why))

    def test_partial_bar_cutoff_is_market_specific(self):
        for market,hour,minute in [("cn",15,10),("etf",15,10),("hk",16,20)]:
            close = dt.datetime(2026,10,20,hour,minute)
            self.assertEqual(matcher.cutoff(close,market),"2026-10-20")
            self.assertEqual(matcher.cutoff(close-dt.timedelta(seconds=1),market),"2026-10-19")

    def test_past_cutoff_does_not_inherit_unrelated_tail_failures(self):
        now = dt.datetime(2025,9,10,17,0)
        raw = series(1140)
        matcher.release()
        self.addCleanup(matcher.release)
        with patch("research.quotes.now",return_value=now),patch("research.tape._local",return_value=[]), \
             patch.object(matcher.chart_history, "mainland", return_value=(raw, "all", "", "")), \
             patch.object(matcher.chart_history, "market_days", return_value=()), \
             patch("research.tape.history",return_value=(raw,"本地日线","近期日线未补齐")) as source:
            live = matcher.match("601857")
            past = matcher.match("601857",end=raw[-2][0],period="all")
            self.assertEqual(live["state"],"stale")
            self.assertFalse(past["warning"])
            self.assertEqual(past["days"][-1],raw[-2][0])
            with self.assertRaises(matcher.SelectionError):
                matcher.match("601857",end="2026-01-01")
            with self.assertRaises(matcher.SelectionError):
                matcher.match("601857",end="2020-01-01")
            source.assert_called_once()

    def test_hk_and_cn_sources_ignore_unfinished_bars_and_release_cache(self):
        now = dt.datetime(2026,10,20,11,0)
        rows = [[d,5,5,5,5,5,1,1.,0.] for d in ("2026-10-19","2026-10-20")]
        hk = dict(rows=[dict(time=r[0],o=5,c=5,h=5,l=5,v=100) for r in rows])
        matcher.release()
        self.addCleanup(matcher.release)
        with patch("research.quotes.now",return_value=now),patch("research.tape._local",return_value=[]), \
             patch("research.tape.hk_daily",return_value=hk) as source, \
             patch("research.tape.history",return_value=(rows,"本地日线","")) as main:
            for _ in range(2):
                self.assertEqual(matcher.match("00700")["end"],"2026-10-19")
                self.assertEqual(matcher.match("603986")["end"],"2026-10-19")
            source.assert_called_once_with("hk00700","day","hfq")
            main.assert_called_once()
            matcher.release()
            self.assertEqual(matcher.match("603986")["count"],1)
            self.assertEqual(main.call_count,2)
