"""Offline checks for version visibility, common cohorts and executable fills."""
import datetime as dt
import gzip
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from research import blend, fundamentals as f
from research.rules import Settings
from tests.test_portfolio import bar, panel


def report(end, notice, **values):
    return dict(end=end, notice=notice, updated=notice) | values


def fixture():
    return dict(
        balance=[report("2023-06-30","2023-08-28",book=200),
                 report("2024-06-30","2024-08-29",book=300,assets=600,liabilities=220,
                        liquid=64,current=120,due=70)],
        flows=[report("2022-06-30","2022-08-25",profit=2),
               report("2022-12-31","2023-03-25",profit=8),
               report("2023-06-30","2023-08-27",profit=4,clean=3,revenue=100,cash=8),
               report("2023-12-31","2024-03-26",profit=10,clean=8,revenue=180,cash=16),
               report("2024-06-30","2024-08-29",profit=6,clean=4,revenue=110,cash=7,
                      roe=6.4,margin=8,gross=36)],
        caps={"2024-08-30":[10,600],"2024-08-29":[9,540]})


class AccrualTest(unittest.TestCase):
    def test_multiple_denominators_do_not_use_annualized_quarterly_values(self):
        a=blend.Accounts(fixture(),"2024-08-30",10,"strict")
        expected=dict(pb=2,pe=50,corepe=600/9,ps=600/190,pcf=40,
                      growth=.5,cleangrowth=1/3,salesgrowth=.1,roe=.064,gross=.36,
                      margin=.08,cashflow=15/12,debt=220/600,current=120/70,cashasset=64/600)
        self.assertEqual(set(expected),set(blend.VALUE)|set(blend.HEALTH))
        for k,v in expected.items():
            with self.subTest(key=k):
                self.assertAlmostEqual(a.raw(k),v)
        self.assertEqual(a.ttm,{"profit":12,"clean":9,"cash":15,"revenue":190})
        self.assertEqual(len(a.sources()),4)
        self.assertFalse(any(s["later"] for s in a.sources()))

    def test_notice_on_ranking_day_invisible_even_in_exploration(self):
        for basis in ("strict","revised"):
            a=blend.Accounts(fixture(),"2024-08-29",9,basis)
            self.assertEqual(a.latest,"2023-12-31")
            self.assertEqual(a.raw("pe"),54)
            # The latest published fiscal period is absent from this balance series.
            with self.assertRaisesRegex(ValueError,"缺少对应报告"):
                a.raw("pb")

    def test_revision_cannot_leak_via_prior_year_in_ttm(self):
        doc=fixture()
        doc["flows"][2]["updated"]="2024-08-30"
        strict=blend.Accounts(doc,"2024-08-30",10,"strict")
        self.assertEqual(strict.raw("pb"),2)
        for k in ["pe","growth","cashflow"]:
            with self.assertRaisesRegex(ValueError,"旧版不可核"):
                strict.raw(k)
        self.assertFalse(any(x["values"] for x in strict.sources() if x["later"]))
        revised=blend.Accounts(doc,"2024-08-30",10,"revised")
        self.assertEqual(revised.raw("pe"),50)
        self.assertEqual([s["end"] for s in revised.sources() if s["later"]],["2023-06-30"])

    def test_explicit_lag_keeps_the_price_at_the_ranking_close(self):
        doc=fixture()
        a=blend.Accounts(doc,"2024-08-30",10,"lagged")
        self.assertEqual(a.latest,"2023-06-30")
        self.assertEqual(a.raw("pb"),3)
        self.assertEqual(a.raw("pe"),60)
        self.assertEqual(a.raw("growth"),1)
        doc["flows"][0]["updated"]=None
        with self.assertRaisesRegex(ValueError,"旧版不可核"):
            blend.Accounts(doc,"2024-08-30",10,"lagged").raw("pe")

    def test_unannounced_changes_are_first_seen_at_collection_and_only_used_next_day(self):
        v=report("2023-12-31","2024-03-30",profit=90)
        r=f.merge_versions([v],[dict(v,profit=20)],"2024-07-01")
        r=f.merge_versions(r,[dict(v,profit=21)],"2024-07-01")
        self.assertEqual(len(r),2)
        self.assertEqual(f.merge_versions(r,[dict(v,profit=21)],"2024-08-01"),r)
        for day,value in [("2024-06-30",90),("2024-07-01",90),("2024-07-02",21)]:
            self.assertEqual(blend.reports(r,day,True)[1][v["end"]]["profit"],value)
        backfilled=f.merge_versions([], [v], "2024-07-02", "2024-06-30")
        self.assertFalse(blend.reports(backfilled,"2024-07-02",True)[1])
        self.assertEqual(blend.reports(backfilled,"2024-07-03",True)[1][v["end"]]["profit"],90)

    def test_losses_bad_comparables_and_missing_reports_do_not_get_a_rank(self):
        doc=fixture()
        doc["flows"][-1].update(profit=-20,clean=None)
        doc["flows"][2]["revenue"]=0
        doc["balance"][-1].update(book=-1,liabilities=-5)
        a=blend.Accounts(doc,"2024-08-30",10,"strict")
        for k in ("pe","pb","corepe","salesgrowth","cashflow","debt"):
            with self.subTest(key=k),self.assertRaises(ValueError):
                a.raw(k)
        self.assertEqual(a.raw("growth"),-6)

    def test_invalid_cap_does_not_disable_other_financial_fields(self):
        doc=fixture()
        a=blend.Accounts(doc,"2024-08-30",10.01,"strict")
        with self.assertRaisesRegex(ValueError,"总市值"):
            a.raw("pe")
        self.assertEqual(a.raw("gross"),.36)

    def test_inactive_equity_fallback_needs_prior_notice_and_effective_date(self):
        d="2024-08-30"
        rec=dict(caps={},shares=[["2023-08-01","2023-07-28",200],[d,d,300],["2024-09-01","2024-08-01",900]])
        self.assertEqual(f.capital(rec,d,10)[0],2000)
        rec["shares"].append([d,"2024-08-29",240])
        self.assertEqual(f.capital(rec,d,10)[0],2400)
        rec["shares"].append([d,"2024-08-29",250])
        self.assertIsNone(f.capital(rec,d,10)[0])
        rec["caps"][d]=[11,5000]
        self.assertIsNone(f.capital(rec,d,10)[0])


class SourceTest(unittest.TestCase):
    def test_large_batches_respect_both_limits(self):
        symbols=list(range(192))
        sessions=list(range(127))
        batches=list(f.batches(symbols,sessions))
        self.assertEqual(sum(len(g)*len(p) for g,p in batches),192*127)
        self.assertTrue(all(len(g)<=20 and len(g)*len(p)<=480 for g,p in batches))
        self.assertEqual(f.report_dates("2024-05-31")[-1],"2024-03-31")

    def test_mismatched_duplicate_and_truncated_vendor_pages_are_rejected(self):
        d="2024-06-30"
        row=dict(SECUCODE="603986.SH",REPORT_DATE=d)
        for rows,count in [([row,row],2),([row],2),([None],1),([dict(row,SECUCODE="600001.SH")],1),
                           ([dict(row,REPORT_DATE="2023-03-31")],1)]:
            reply=json.dumps(dict(success=True,result=dict(data=rows,count=count)))
            with patch.object(f.quotes,"fetch",return_value=reply), self.assertRaises(ValueError):
                f._query(f.MAIN,["SECUCODE","REPORT_DATE"],["603986"],[d])

    def test_report_currency_class_and_ordinary_equity(self):
        row=dict(REPORT_DATE="2024-03-31",NOTICE_DATE="2024-04-15",UPDATE_DATE="2024-04-16",
                 ORG_TYPE="银行",CURRENCY="CNY",TOTAL_PARENT_EQUITY=700,OTHER_EQUITY_TOOL=80,
                 PREFERRED_SHARES=50,PERPETUAL_BOND=30,MONETARYFUNDS=80)
        result=f._statement(row,"银行","2024-06-30",True)
        self.assertEqual(result["book"],620)
        self.assertNotIn("liquid",result)
        self.assertIsNone(f._statement(row,"通用","2024-06-30",True))
        self.assertIsNone(f._statement(row,"银行","2024-04-14",True))
        barrier=f._statement(dict(row,CURRENCY="HKD"),"银行","2024-06-30",True)
        self.assertIn("end",barrier)
        self.assertNotIn("book",barrier)
        self.assertIsNone(f._statement(row,"银行","2024-04-15",True)["updated"])

    def test_raw_close_and_total_shares_reconcile(self):
        row=dict(CLOSE_PRICE=12,TOTAL_SHARES=1000,TOTAL_MARKET_CAP=12000)
        self.assertEqual(f._cap(row),[12,12000])
        self.assertIsNone(f._cap(dict(row,TOTAL_MARKET_CAP=12003)))
        self.assertIsNone(f._cap(dict(row,CLOSE_PRICE=False)))

    def test_incremental_collection_preserves_completed_closes_and_discards_old_preview(self):
        old=dict(end="2024-08-21",fetched="2024-08-21T23:00:00+08:00",
                 stocks={"603986":dict(balance=[],flows=[],caps={"2024-07-31":[10,300],"2024-08-21":[12,360]})})
        days=["2024-07-31","2024-08-30","2024-09-10"]
        report_row=dict(SECUCODE="603986.SH",REPORT_DATE="2024-06-30",NOTICE_DATE="2024-08-29",
                        UPDATE_DATE="2024-08-29",ORG_TYPE="通用",CURRENCY="CNY",PARENTNETPROFIT=200,
                        TOTAL_PARENT_EQUITY=90,OTHER_EQUITY_TOOL=None,PREFERRED_SHARES=None,PERPETUAL_BOND=None)
        def read(name,columns,codes,dates):
            if name!=f.CAPS:
                return [report_row]
            self.assertEqual(dates,days[1:])
            return [dict(SECUCODE="603986.SH",TRADE_DATE=d,CLOSE_PRICE=13,TOTAL_SHARES=30,
                         TOTAL_MARKET_CAP=390) for d in dates]
        with patch.object(f,"_query",side_effect=read),patch.object(f.time,"sleep"):
            result=f.collect(["603986"],days,old)
        rec=result["stocks"]["603986"]
        self.assertEqual(list(rec["caps"]),days)
        self.assertEqual(rec["caps"][days[0]],[10,300])
        self.assertEqual(rec["balance"][0]["book"],90)

    def test_validation_and_writes_leave_a_previous_file_intact(self):
        doc=dict(format=1,end="2024-08-30",fetched="2024-08-30T23:00:00+08:00",stocks={"603986":fixture()})
        with tempfile.TemporaryDirectory() as td:
            local=Path(td).resolve()
            path=local/"fundamentals.json.gz"
            with patch("research.paths.LOCAL",local),patch.object(f,"LOCAL",local),patch.object(f,"FUNDAMENTALS",path),\
                    patch.object(f.market,"history_end",return_value=doc["end"]):
                f.save(doc)
                saved=path.read_bytes()
                self.assertEqual(f.load(),doc)
                with patch.object(f,"LIMIT",20),self.assertRaises(ValueError):
                    f.save(doc)
                with patch.object(f.storage,"check_space",side_effect=RuntimeError),self.assertRaises(RuntimeError):
                    f.save(dict(doc,fetched="2024-09-02T23:00:00+08:00"))
                self.assertEqual(path.read_bytes(),saved)
                path.write_bytes(gzip.compress(b"{}"))
                self.assertFalse(f.available()["ready"])
                path.write_bytes(b"corrupt")
                self.assertFalse(f.available()["ready"])
                with patch.object(f,'calendar',return_value=[doc['end']]),self.assertRaises(ValueError):
                    f.refresh()
                self.assertEqual(path.read_bytes(),b"corrupt")
        f._read.cache_clear()

    def test_failed_background_refresh_is_visible_and_rate_limited(self):
        worker=f.Update()
        with patch.object(f,"refresh",side_effect=ValueError),patch.object(f,"available",return_value={"ready":True}):
            worker._run()
            self.assertIn("error",worker.status())
            self.assertFalse(worker.status()["running"])
            worker.last=f.time.monotonic()
            with patch.object(f.threading,"Thread") as spawn:
                worker.start()
                spawn.assert_not_called()

def synthetic(count=4):
    first=dt.date(2024,1,1)
    calendar=[first+dt.timedelta(days=i) for i in range(101)]
    days=[d.isoformat() for d in calendar if d.weekday()<5]
    codes=[str(600001+i) for i in range(count)]
    stocks,records={},{}
    for i,k in enumerate(codes):
        stocks[k]={d:bar(d)._replace(turnover=count-i) for d in days}
        records[k]=dict(balance=[report("2023-09-30","2023-10-22",book=count-i)],
                        flows=[], caps={d:[10,100] for d in days})
    return panel(days,stocks),records,codes


def execute(m,records,codes,**overrides):
    p=blend.DEFAULT|dict(weights={"pb":3,"turn20":1})|overrides
    cfg=Settings(model="relvol",slots=1,capital=100000,start=m.days[0],end=m.days[-1])
    return blend.experiment(m,records,cfg,dict(name="测试",fixed=True,codes=codes),p)


class CombinationTest(unittest.TestCase):
    def test_preset_catalog_and_strict_request_validation(self):
        self.assertEqual(len(blend.CATALOG),25)
        for preset in blend.PRESETS.values():
            self.assertTrue(preset["weights"].keys()<=blend.CATALOG.keys())
            self.assertEqual(sum(preset["weights"].values()),100)
            self.assertEqual(preset["basis"],"strict")
        pool=blend.pools()["all"]["codes"]
        args=dict(pool="custom",codes=pool[:4],slots=2,end="2024-12-31")
        self.assertEqual(blend.parse(args)[1]["codes"],pool[:4])
        for wrong in [dict(codes=pool[:1]),dict(slots=4),dict(codes=["00700","159516"]),
                      dict(codes=[pool[0]]*4),dict(pool="all"),dict(coverage=True),dict(coverage=101),
                      dict(weights={}),dict(weights={"pb":0}),dict(weights={"pe":101}),
                      dict(weights={"pe":.5}),dict(weights={"ev":5}),dict(weights={"gross":True}),
                      dict(basis="auto"),dict(slip=float("nan")),dict(on=34),dict(unknown=2)]:
            with self.subTest(update=wrong),self.assertRaises(ValueError):
                blend.parse(args|wrong)

    def test_midranks_order_ties_by_code_and_weight_rescaling(self):
        def score(x):
            rows=[dict(code=k,raw=dict(pb=v,mom60=0),points={}) for k,v in [("C",2),("B",1),("A",1)]]
            blend.cross_scores(rows,dict(pb=3*x,mom60=x))
            return rows
        ranked=score(1)
        self.assertEqual(ranked,score(12))
        self.assertEqual([row["code"] for row in ranked],list("ABC"))
        self.assertEqual([row["points"]["pb"] for row in ranked],[75,75,0])
        self.assertEqual(ranked[0]["points"]["mom60"],50)
        self.assertEqual(ranked[0]["score"],68.75)

    def test_same_cohort_for_all_three_portfolios_and_following_open(self):
        m,records,codes=synthetic()
        records[codes[-1]]["balance"][0]["book"]=0
        out=execute(m,records,codes)
        one=out["periods"][0]
        self.assertEqual(one["codes"],codes[:1])
        self.assertEqual(one["ranking"],codes[:-1])
        # The lowest-turnover name failed valuation; the price-only control
        # must not include it or it would have a different stock universe.
        self.assertEqual(one["control"],[codes[-2]])
        self.assertEqual(out["open"][0]["entry"],"2024-02-01")
        self.assertEqual(out["open"][0]["signal"],"2024-01-31")
        self.assertEqual(out["open"][0]["score"],75)
        self.assertEqual(out["summary"]["total"],out["fundamental"]["total"])
        self.assertEqual(out["summary"]["total"],out["curve"][-1][1]-1)
        self.assertEqual(out["control"]["total"],out["curve"][-1][2]-1)
        self.assertEqual(out["fundamental"]["total"],out["curve"][-1][6]-1)
        self.assertLess(out["stress"]["total"],out["summary"]["total"])
        self.assertEqual(out["snapshot"]["excluded"][0]["reason"],"估值分母非正")
        self.assertFalse(out["snapshot"]["review"])
        self.assertEqual(out["effective"],3)
        self.assertNotIn(m.days[-1],out["summary"]["reviews"])
        json.dumps(out,allow_nan=False)

    def test_later_prices_and_reports_cannot_change_past_membership(self):
        m,records,codes=synthetic()
        prior=execute(m,records,codes,on="2024-01-31")
        k=codes[0]
        for d in m.days:
            if d>"2024-01-31":
                m.stocks[k][d]=bar(d,5)
                records[k]["caps"][d]=[5,50]
        records[k]["balance"].append(report("2023-12-31","2024-02-15",book=0))
        self.assertEqual(execute(m,records,codes,on="2024-01-31"),prior)
        after=execute(m,records,codes,on="2024-02-29")
        self.assertFalse(any(x["code"]==k for x in after["snapshot"]["rows"]))
        with self.assertRaises(ValueError):
            execute(m,records,codes,on="2024-01-30")

    def test_limit_up_skips_one_order_without_buying_the_runner_up(self):
        m,records,codes=synthetic()
        m.stocks[codes[0]]["2024-02-01"]=bar("2024-02-01",11,10)
        out=execute(m,records,codes)
        self.assertEqual(out["summary"]["counts"]["skipped"],1)
        self.assertEqual(out["log"][0][1:4],[codes[0],"买单取消","开盘涨停"])
        self.assertEqual(out["open"][0]["entry"],"2024-03-01")
        self.assertTrue(all(c[1]==1 for c in out["curve"] if c[0]<"2024-03-01"))

    def test_missing_month_targets_cash_then_may_reenter(self):
        m,records,codes=synthetic()
        for k in codes[:2]:
            del records[k]["caps"]["2024-02-29"]
        out=execute(m,records,codes)
        self.assertEqual(out["effective"],2)
        self.assertEqual(out["periods"][1]["required"],3)
        self.assertEqual(out["periods"][1]["codes"],[])
        self.assertEqual(out["trades"][0]["exit"],"2024-03-01")
        self.assertEqual(out["open"][0]["entry"],"2024-04-01")

    def test_no_fake_track_record_before_the_first_usable_signal(self):
        m,records,codes=synthetic()
        for k in codes:
            records[k]["caps"].pop("2024-01-31")
        out=execute(m,records,codes)
        self.assertEqual(out["summary"]["start"],"2024-02-29")
        self.assertEqual(out["start"],"2024-01-01")
        self.assertEqual(out["curve"][0][1:4],[1,1,1])
        closed=execute(m,records,codes,weights={"pe":1})
        self.assertIsNone(closed["summary"])
        self.assertFalse(closed["snapshot"]["valid"])
        self.assertEqual(closed["effective"],0)
        self.assertIsNone(closed["diagnostics"]["blend"]["ic"])

    def test_single_family_has_no_fictitious_second_control(self):
        m,records,codes=synthetic()
        for metric in ("turn20","pb"):
            r=execute(m,records,codes,weights={metric:10})
            self.assertIsNone(r["control"])
            self.assertIsNone(r["fundamental"])
            self.assertIsNotNone(r["summary"])
            self.assertNotIn("priceRank",r["snapshot"]["rows"][0])

    def test_60_session_signal_uses_adjustments_and_refuses_missing_trade_days(self):
        m,records,codes=synthetic()
        m.stocks[codes[1]][m.days[-1]]=bar(m.days[-1])._replace(factor=2.)
        m.stocks[codes[0]][m.days[-4]]=bar(m.days[-4])._replace(hands=0)
        r=execute(m,records,codes,weights={"mom60":1},on=m.days[-1])["snapshot"]
        self.assertEqual(r["rows"][0]["raw"]["mom60"],1)
        self.assertEqual(r["excluded"][0]["code"],codes[0])

    def test_rank_ic_uses_20_future_sessions_and_ignores_unfinished_horizons(self):
        m,records,codes=synthetic(25)
        # Better PB has larger forward gains. Every entry is at 10, exit is a later open.
        d=m.days[m.days.index("2024-02-01")+20]
        for i,k in enumerate(codes):
            m.stocks[k][d]=bar(d,10.5-i*.02)
        r=execute(m,records,codes)
        self.assertAlmostEqual(r["periods"][0]["ic"],1.)
        self.assertIsNone(r["periods"][-1]["ic"])
        self.assertAlmostEqual(r["diagnostics"]["pb"]["ic"],1.)
        self.assertAlmostEqual(r["diagnostics"]["turn20"]["ic"],-1.)
        self.assertGreater(r["diagnostics"]["blend"]["spread"],0)

    def test_misaligned_cache_rejected_before_calculating(self):
        m,records,codes=synthetic()
        args=(None,dict(codes=codes),None)
        with patch.object(blend,"parse",return_value=args),patch.object(blend,"market_panel",return_value=m),\
             patch.object(f,"load",return_value=dict(end="2024-03-29",stocks=records)):
            with self.assertRaisesRegex(ValueError,"同步日期不同"):
                blend.run({})


if __name__=="__main__":
    unittest.main()
