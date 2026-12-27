"""Reproducible checks against the bundled 2026-12-25 snapshot. No network access."""
import math
import unittest
from dataclasses import replace
from research.evidence import evidence, screen
from research.experiments import analyze,compare,candidates
from research.indicators import FIRST,market,series
from research.market import ASOF,DB,universe,connect,get
from research.matcher import evaluate
from research.rules import Settings
from research.themes import watchlists,overview,INDICES
from tools.check_data import audit


class CoreRulesTest(unittest.TestCase):
    def test_fast_path_preserves_core_events_and_adjustments(self):
        from unittest.mock import patch
        from research.indicators import Bar, derive
        prices=[10+math.sin(i/7)*1.6 for i in range(200)]
        rows=[(str(1000+i),p-.1,p,p+.3,p-.2,8 if i==86 else prices[i-1],100+i,2000,1)
              for i,p in enumerate(prices)]
        full=derive(rows)
        with patch("research.indicators.Technical",side_effect=AssertionError("unused rules")):
            fast=derive(iter(rows),technical=False)
        self.assertEqual(list(full),list(fast))
        end=Bar._fields.index("macd")
        for d in full:
            self.assertEqual(fast[d][:end],full[d][:end])
        self.assertTrue(any(b.macd for b in full.values()))
        self.assertTrue(all(not b.macd for b in fast.values()))

    def test_extended_models_must_load_the_full_panel(self):
        from unittest.mock import patch
        from research.indicators import panel_for
        with patch("research.indicators.core_market") as core, patch("research.indicators.market") as full:
            full.cache_info.return_value.currsize=0
            self.assertIs(panel_for("confirm"),core.return_value)
            self.assertIs(panel_for("macd"),full.return_value)
            full.cache_info.return_value.currsize=1
            self.assertIs(panel_for("band"),full.return_value)
            core.assert_called_once_with()


@unittest.skipUnless(DB.is_file(),"requires the local daily panel")
class SourceTest(unittest.TestCase):
    def test_all_series_and_dated_members(self):
        self.assertEqual(audit(),dict(series=265,bars=369261,eligibleBars=155846,missingSessions=201))
        u=universe()
        self.assertEqual(len(u),150)
        for fund,n in [("510100",50),("159915",100)]:
            subset=[r for r in u.values() if r["fund"]==fund]
            self.assertEqual(sorted(int(r["rank"]) for r in subset),list(range(1,n+1)))
        self.assertNotIn("688825",u)

    def test_group_sources_and_frozen_overview(self):
        groups=watchlists()
        self.assertEqual(len(groups),8)
        codes={r["code"] for rows in groups.values() for r in rows}
        self.assertEqual(len(codes),60)
        for label,rs in groups.items():
            self.assertEqual(len(rs),len(set(r["code"] for r in rs)))
            self.assertLessEqual(len(rs),12)
            if label in INDICES:
                self.assertEqual([int(r["rank"]) for r in rs],list(range(1,11)))
                self.assertEqual([float(r["weight"]) for r in rs],sorted((float(r["weight"]) for r in rs),reverse=True))
                self.assertAlmostEqual(sum(float(r["weight"]) for r in rs),26.708 if label=="上证综指" else 48.398)
                self.assertEqual(len({r["asof"] for r in rs}),1)
                self.assertTrue(all(r["asof"]<=ASOF for r in rs))
            else:
                self.assertTrue(all(r["published"]<=ASOF and int(r["page"])>0 and
                       "2026年半年度报告" in r["filing"] and r["source"].startswith("https://static.cninfo.com.cn/") for r in rs))
        data=overview()
        self.assertEqual(set(data["rows"]),codes)
        self.assertFalse(data["missing"])
        self.assertEqual(data["days"][-1],ASOF)
        for code,r in data["rows"].items():
            self.assertEqual(len(r["path"]),21)
            self.assertAlmostEqual(r["path"][-1],r["close"])
            self.assertEqual(r["amount"],round(10000*series(code)[ASOF].amount,2))
            self.assertAlmostEqual(r["twenty"],100*(r["close"]/r["path"][0]-1),places=3)
            self.assertTrue(all(d<=ASOF for _,d in r["trend"].values()))

    def test_three_dated_single_stock_examples_and_unchanged_base_signals(self):
        db=connect()
        self.addCleanup(db.close)
        sessions=[r[0] for r in get(db,"hs300") if r[0]<=ASOF]
        cases={"601857":("2022-01-13",{"multi":0,"sar":0,"macd":1}),
               "300373":("2021-12-29",{"boll":2}),"300418":("2022-01-13",{"bias":3})}
        for code,(start,expected) in cases.items():
            raw=get(db,code)
            d=evaluate(code,raw,through=ASOF,sessions=sessions)
            self.assertEqual((d["start"],d["split"],d["end"],len(d["days"])),(start,"2025-07-07",ASOF,360))
            self.assertEqual({k:sum(k in w["picked"] for w in d["rolling"]) for k in d["picked"]},expected)
            if code=="601857":
                base=evaluate(code,raw,through=ASOF,sessions=sessions,catalog="base")
                self.assertEqual(base["picked"],["macd","kdj"])
                self.assertEqual(base["hold"],d["hold"])
                expanded={r["model"]:r for r in d["rows"]}
                for r in base["rows"]:
                    other=expanded[r["model"]]
                    self.assertEqual(r["test"],other["test"])
                    self.assertEqual(r["dev"]["blocks"],other["dev"]["blocks"])
                recent=evaluate(code,raw,through=ASOF,sessions=sessions,period="3y")
                self.assertEqual(recent["picked"],["breakout"])
                self.assertEqual((recent["start"],recent["split"]),("2023-12-26","2026-01-29"))

    def test_case_dates_and_unambiguous_denominator(self):
        data=evidence()
        primary=data["chart"]
        self.assertEqual(primary["gs"]["confirm"],{"hits":3,"extra":0})
        self.assertEqual([(x["date"],x["gs"]) for x in primary["points"] if x["gs"]],
                         [("2021-06-24","G"),("2021-07-19","S"),("2021-07-30","G")])
        self.assertEqual((primary["purple"]["hits"],primary["purple"]["n"]),(59,61))
        self.assertEqual(primary["heights"]["n"],48)
        self.assertLess(primary["heights"]["mae"],.11)
        self.assertEqual(primary["flow"]["pressure"]["hits"],45)
        labels=data["external"]["groups"]
        for group,n,hits in [("all",40,35),("develop",24,24),("check",11,11),("ambiguous",1,1),("same_day",5,0)]:
            self.assertEqual((labels[group]["n"],labels[group]["hits"]["confirm"]),(n,hits))
        self.assertEqual(len(screen("000829")["bars"]),len(series("000829")))
        with self.assertRaises(ValueError):
            screen("123456")

    def test_flow_separation_and_baseline(self):
        f=evidence()["flow"]
        pools=[]
        for part,n,success,base in [("discovery",284,264,259),("validation",320,256,255)]:
            p=f[part]
            self.assertEqual((p["pressure"]["n"],p["pressure"]["hits"],p["change"]["hits"]),(n,success,base))
            self.assertEqual(len({(r["date"],r["code"]) for r in p["rows"]}),n)
            pools.append({r["code"] for r in p["rows"]})
        self.assertTrue(pools[0].isdisjoint(pools[1]))


@unittest.skipUnless(DB.is_file(),"requires the local daily panel")
class ReplicationTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cfg=Settings()
        cls.m=market()
        cls.out=analyze(cls.cfg)

    def test_nav_and_ledger(self):
        z=self.out
        stats=z["summary"]
        self.assertEqual(len(z["curve"]),1046)
        self.assertEqual(len(z["equal"]),1046)
        self.assertEqual(list(self.m.stocks),list(universe()))
        self.assertEqual((stats["start"],stats["end"]),(FIRST,ASOF))
        self.assertEqual((len(z["trades"]),len(z["open"])),(812,8))
        self.assertEqual(stats["net"],513534.46)
        self.assertAlmostEqual(stats["drawdown"],-.5851650646757276)
        self.assertAlmostEqual(stats["total"],stats["net"]/self.cfg.capital-1)
        self.assertAlmostEqual(stats["benchmark"]["total"],-.0348439810670319)
        self.assertAlmostEqual(stats["equal"]["total"],.24720910540935614)
        self.assertAlmostEqual(stats["net"],self.cfg.capital+stats["realized"]+stats["floating"],places=2)
        self.assertEqual(stats["charges"],164533.38)
        self.assertAlmostEqual(stats["charges"],sum(t["fees"] for t in z["trades"]+z["open"]),places=2)
        self.assertAlmostEqual(stats["net"],stats["cash"]+sum(t["value"] for t in z["open"]),places=2)
        self.assertEqual(z["layers"],{"g":6936,"ga":2685,"gf":6936,"all":2685})
        for key in ("yearly","monthly"):
            self.assertAlmostEqual(math.prod(1+r[1] for r in z[key]),1+stats["total"])
        for d,nav,_,dd,exposure,n,net,cash in z["curve"]:
            self.assertGreaterEqual(cash,0)
            self.assertLessEqual(n,self.cfg.slots)
            self.assertLessEqual(exposure,1.0000001)
            self.assertLessEqual(dd,0)
            self.assertAlmostEqual(net/self.cfg.capital,nav,places=7)

    def test_trades_use_next_open_and_have_valid_signal_dates(self):
        index={d:i for i,d in enumerate(self.m.days)}
        for t in self.out["trades"]+self.out["open"]:
            bars=self.m.stocks[t["code"]]
            self.assertEqual(t["units"]%100,0)
            self.assertEqual(bars[t["entry"]].o,t["entryPrice"])
            self.assertEqual(index[t["entry"]],index[t["signal"]]+1)
            self.assertEqual(bars[t["anchor"]].confirm,"G")
            if t["exit"]:
                self.assertLess(t["entry"],t["exit"])
                self.assertLessEqual(t["due"],t["exit"])

    def test_identical_prefix_and_search(self):
        shorter=analyze(replace(self.cfg,end="2024-12-31"))
        n=len(shorter["curve"])
        self.assertEqual(shorter["curve"],self.out["curve"][:n])
        self.assertEqual(shorter["equal"],self.out["equal"][:n])
        for t in self.out["trades"][:3]:
            self.assertIn(t["code"],[r["code"] for r in candidates(self.cfg,t["signal"])["rows"] if r["passed"]])

    def test_comparisons(self):
        v=compare(self.cfg)
        self.assertEqual(len(v["variants"]),59)
        by_label={r["label"]:r for r in v["variants"]}
        self.assertEqual(by_label["仅 G"]["total"],by_label["G ＋ 资金"]["total"])
        self.assertEqual(by_label["三项共振"]["total"],by_label["G ＋ 活跃度"]["total"])
        self.assertEqual(by_label["三项共振"]["total"],self.out["summary"]["total"])
        self.assertEqual([r["n"] for r in v["events"]],[2683,2669,2657,2586])
        self.assertEqual(by_label["前段"]["end"],"2024-12-31")
        self.assertGreater(by_label["后段"]["start"],"2024-12-31")
