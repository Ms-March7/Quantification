"""Long archive acceptance. All files are temporary fixtures, no public feed calls."""
from __future__ import annotations

import datetime as dt
import json
import unittest
from collections import Counter
from pathlib import Path
from contextlib import closing
from unittest.mock import patch

from research import (breadth as lab, breadth_facts as facts, breadth_inputs as data,
                     breadth_months as monthly, breadth_ratios as ratios, breadth_source as src,
                     breadth_store as cache, breadth_tapes as tapes, breadth_universe as universe,
                     sina_daily, sina_mainland, breadth_archive as archive, breadth_history as history,
                     breadth_hk_history as hk, breadth_sync as sync, breadth_vector as vector, blend)
from tests.test_breadth import TempStore, packet, calendar, bars


class MonthlyTests(TempStore):
    def packed(self,region,postpone=False,count=27,lot_index=0):
        cal = dict(packet(region,count),region=region,format=2)
        with closing(cache.connect(region,True)) as db:
            current = cache.read(db,"members")
            hist = cache.read(db,"history")
            members = current|hist["archive"]
            hist["listed"] = {k:"2020-01-01" for k in members} | hist["listed"]
            hist["removed"] = {next(iter(hist["archive"])):cal["through"]}
            if region=="hk":
                hist["lots"] = {k:[[cal["signals"][lot_index],v[2]]] for k,v in members.items()}
                if postpone:
                    for code in members:
                        record = cache.read(db,"f"+code)
                        record[0]["notice"] = cal["signals"][0]
                        cache.save(db,"f"+code,record)
                dates = cal["signals"][:]
                dates[0] = (dt.date.fromisoformat(dates[0])-dt.timedelta(days=1)).isoformat()
                cache.save(db,"asof:10005",{"pb":dates})
                cache.save(db,"prior:b10005",[1.4,None,None,None])
            with db:
                cache.save(db,"calendar",cal)
                cache.save(db,"history",hist)
            monthly.build(db,cal,members,current,hist,lambda *a:None,lambda:False)
            monthly.verify(db,cal,sorted(members))
        return cal

    def test_lot_date_is_not_backfilled_and_estimates_remain_visible(self):
        cal = self.packed("hk",lot_index=1)
        a,b = cal["signals"][:2]
        p = dict(pool="hk",weights={"pe":1,"mom60":10},liquidity=0)
        held = lab.run(p)
        self.assertEqual((held["lotMode"],held["first"]),("dated",b))
        self.assertTrue(all(x["historicalLot"] for x in held["trades"]+held["open"]))
        self.assertEqual(lab.run(dict(p,on=a))["snapshot"]["reasons"],{"缺历史手数":27})
        early = lab.run(dict(p,lotMode="estimate"))
        self.assertEqual(early["first"],a)
        approx = [x for x in early["trades"]+early["open"] if not x["historicalLot"]]
        self.assertTrue(approx)
        self.assertEqual(early["summary"]["counts"]["lotFallback"],len(approx))
        self.assertTrue(all(x["signal"]==a and x["boardLot"]==200 for x in approx))
        with self.assertRaises(ValueError):
            lab.run(dict(p,lotMode="unchecked"))

    def test_prior_values_explicit_and_restricted_to_selected_keys(self):
        cal = self.packed("hk")
        d = cal["signals"][0]
        opts = dict(pool="hk",on=d,liquidity=0,weights={"pb":5},timing="recent")
        snap = lab.run(opts)["snapshot"]
        self.assertEqual((snap["earlier"],snap["review"]),(1,True))
        self.assertEqual(next(r for r in snap["rows"] if r["code"]=="10005")["raw"]["pb"],1.4)
        detail = lab.run(dict(opts,code="10005"))["detail"]
        self.assertLess(detail["observed"]["pb"],d)
        exact = lab.run(dict(opts,timing="exact"))["snapshot"]
        self.assertEqual(exact["earlier"],0)
        self.assertNotIn("10005",[r["code"] for r in exact["rows"]])
        self.assertEqual(lab.run(dict(opts,weights={"pe":2}))["snapshot"]["earlier"],0)

    def test_preview_selected_period_and_ledger_use_one_version(self):
        for region in ("cn","hk"):
            cal = self.packed(region)
            p = dict(pool=region,liquidity=0,weights={"pb":4,"mom60":6})
            with patch.object(src.Feed,"get",side_effect=AssertionError("no HTTP")):
                latest = lab.run(dict(p,view="screen"))
                result = lab.run(p)
                self.assertEqual(latest["snapshot"],result["snapshot"])
                self.assertIsNotNone(result["summary"])
                self.assertEqual(result["curve"][0][0],result["first"])
                for row in result["periods"]:
                    snap = lab.run(dict(p,on=row["date"]))["snapshot"]
                    self.assertEqual(row["ranking"],[r["code"] for r in snap["rows"]])
                self.assertTrue(result["snapshot"]["valid"])
                earlier = lab.run(dict(p,on=cal["signals"][0]))["snapshot"]
                self.assertEqual(earlier["total"],28 if region=="cn" else 27)
                self.assertEqual(result["snapshot"]["total"],27)

    def test_archive_membership_and_price_without_valuation(self):
        cal = self.packed("cn")
        d = cal["signals"][0]
        snapshot = lab.run(dict(pool="cn",weights={"mom60":10},on=d))["snapshot"]
        values = [r["code"] for r in snapshot["rows"]]
        self.assertIn("600000",values)
        self.assertIn("600002",values)
        self.assertIn("600001",values)
        self.assertNotIn("600000",[r["code"] for r in lab.run(
            dict(pool="cn",weights={"mom60":10},view="screen"))["snapshot"]["rows"]])

    def test_published_coverage_separates_former_issuers_and_ratio_windows(self):
        cal = self.packed("hk")
        with closing(cache.connect("hk",True)) as db:
            members = cache.read(db,"members")
            cache.save(db,"prior:b10005",[None,None,None,3])
            stats = cache.read(db,"status")
            facts.publish(db,stats,cal,members,lambda _:None)
            c = stats["coverage"]
            self.assertEqual((c["archiveTraded"],c["archiveReports"],c["archiveBoth"]),(1,1,1))
            self.assertEqual((c["pb"],c["pbRecent"]),(26,1))
            cache.save(db,"f10000",[])
            facts.publish(db,stats,cal,members,lambda _:None)
            c = stats["coverage"]
            self.assertEqual((c["archiveTraded"],c["archiveReports"],c["archiveBoth"]),(1,0,0))

    def test_absent_initial_data_never_depresses_annual_return(self):
        cal = self.packed("hk",True)
        p = dict(pool="hk",weights={"debt":1,"mom60":10},liquidity=0)
        result = lab.run(p)
        self.assertEqual(result["leading"],1)
        self.assertEqual(result["effective"],2)
        self.assertEqual(result["start"],cal["signals"][1])
        self.assertEqual(result["curve"][0][0],result["start"])
        self.assertEqual(result["curve"][0][3],1)
        end = cal["signals"][-2]
        through = lab.run(dict(p,end=end))
        self.assertEqual(through["periods"][-1]["date"],end)
        self.assertTrue(through["periods"][-1]["closedMonth"])
        self.assertIsNone(through["periods"][-1]["next"])
        self.assertEqual(through["effective"],1)
        self.assertEqual(through["curve"][-1][0],end)
        self.assertNotIn(cal["signals"][-1],[x["date"] for x in result["periods"]])


    @unittest.skipIf(vector.np is None,"optional NumPy accelerator")
    def test_weighted_scores_include_exact_ties_and_half_decimal_boundaries(self):
        from math import fsum
        rng=vector.np.random.default_rng(31)
        for width in (1,2,3,12,25):
            points={k:vector.np.r_[rng.random(256)*100,[.00000000005,99.99999999995,50.,0.,100.]]
                    for k in range(width)}
            weights={k:int(rng.integers(1,101)) for k in points}
            expected=[round(fsum(float(x)*w for x,w in zip(row,weights.values()))/sum(weights.values()),10)
                      for row in zip(*points.values())]
            self.assertEqual(vector.composite(points,weights).tolist(),expected)
            self.assertEqual(vector.composite(dict(reversed(list(points.items()))),
                                              dict(reversed(list(weights.items())))).tolist(),expected)

    @unittest.skipIf(vector.np is None,"optional NumPy accelerator")
    def test_fast_and_reference_replays_are_identical_in_both_markets(self):
        for region in ("cn","hk"):
            self.packed(region,count=205)
            for weights in ({"pb":1,"mom60":1},{"pe":15,"pb":10,"mom60":20,"relvol":10},
                            {"lowvol":1},{"debt":2},{"quietvol":25,"mom60":5}):
                p = dict(pool=region,liquidity=0,slots=5,weights=weights)
                if region=="hk":
                    p["timing"] = "exact" if "pe" in weights else "recent"
                fast = lab.run(p)
                with patch.object(vector,"np",None):
                    normal = lab.run(p)
                for key in fast:
                    self.assertTrue(fast[key]==normal[key],(region,weights,key))

    def test_older_hs300_ranges_and_cash_dates_are_explicit(self):
        cal = self.packed("cn")
        dates = list(cal["days"])
        cal["benchmarks"] = dict(hs300={d:200-i/10 for i,d in enumerate(dates[70:])})
        with closing(cache.connect("cn",True)) as db,db:
            cache.save(db,"calendar",cal)
        p = dict(pool="cn",weights={"pb":1})
        self.assertEqual(lab.run(p)["benchmark"],"上证指数")
        newer = lab.run(dict(p,benchmark="hs300"))
        self.assertEqual(newer["benchmark"],"沪深 300")
        self.assertEqual(newer["requestedStart"],dates[70])
        self.assertLess(newer["curve"][-1][3],1)
        self.assertEqual(lab.run(dict(p,benchmark="sh",start=dates[70]))["benchmark"],"上证指数")
        with self.assertRaisesRegex(ValueError,"沪深"):
            lab.run(dict(p,benchmark="hs300",end=dates[69]))
        for q in [dict(p,benchmark="bad"),dict(p,timing="exact"),dict(p,pool="hk",benchmark="sh")]:
            with self.assertRaises(ValueError):
                lab.parse(q,cal)

    def test_cancelled_request_releases_snapshot_and_writes_nothing(self):
        cal = self.packed("cn")
        before = cache.meta("cn")
        def cancelled():
            raise ConnectionAbortedError
        with self.assertRaises(ConnectionAbortedError):
            lab.run(dict(pool="cn"),check=cancelled)
        self.assertEqual(cache.meta("cn"),before)
        self.assertEqual(lab.run(dict(pool="cn",view="screen"))["snapshot"]["date"],cal["through"])

    def test_available_reports_do_not_use_a_later_revision_or_ancient_data(self):
        old = dict(end="2023-12-31",notice="2024-03-08",updated="2024-03-11",profit=100,book=120)
        new = dict(end="2024-12-31",notice="2025-03-18",updated="2025-05-31",profit=500,book=600)
        record = dict(balance=[old,new],flows=[old,new],caps={},shares=[["2022-01-01","2022-01-02",100]])
        at = "2025-05-31"
        x = blend.Accounts(record,at,10,"available")
        self.assertEqual(x.latest,old["end"])
        self.assertEqual(x.announced,new["end"])
        self.assertEqual(x.raw("pe"),10)
        with self.assertRaisesRegex(ValueError,"旧版"):
            blend.Accounts(record,at,10,"strict").raw("pe")
        self.assertEqual(blend.Accounts(record,"2025-06-01",10,"available").raw("pe"),2)
        self.assertIsNone(blend.Accounts(record,"2027-03-31",10,"available").latest)


class FeedTests(TempStore):
    def test_cdr_has_distinct_security_type_and_filters_unpublished_rows(self):
        self.assertEqual(data.cdr_codes(["689009","688999","68909","589009"]),["689009"])
        def sample(feed,table,cols,clause,order,*args,**kwargs):
            self.assertEqual(clause,'(SECUCODE="689009.SH")')
            if order=="END_DATE":
                return [dict(SECUCODE="689009.SH",END_DATE="2024-10-31",NOTICE_DATE=x,TOTAL_SHARES=200)
                        for x in ("2024-11-01","2025-01-01")]
            return [dict(SECUCODE="689009.SH",REPORT_DATE=d,NOTICE_DATE=n,ORG_TYPE="通用",
                         CURRENCY="CNY",PARENTNETPROFIT=10)
                    for d,n in [("2024-09-30","2024-10-30"),("2024-12-31","2025-04-22")]]
        with patch.object(src,"east",side_effect=sample):
            stock = data.cdr_periods(None,"689009","2024-12-31").slices["9"]["689009"]
        self.assertEqual(stock["shares"],[["2024-10-31","2024-11-01",200]])
        self.assertEqual([f["profit"] for f in stock["flows"]],[10])
        self.assertEqual([b["end"] for b in stock["balance"]],["2024-09-30"])
        with patch.object(src,"east",return_value=[dict(SECUCODE="600000.SH")]):
            with self.assertRaises(ValueError):
                data.cdr_periods(None,"689009","2024-12-31")

    def test_ex_date_invalidates_only_a_stale_estimate_and_never_uses_later_capital(self):
        def sample(*args,**kw):
            common = dict(SECUCODE="000002.SZ",ASSIGN_PROGRESS="实施分配",BONUS_IT_RATIO=5,
                          EX_DIVIDEND_DATE="2005-06-29",NOTICE_DATE="2005-06-21",
                          REPORT_DATE="2004-12-31",PRETAX_BONUS_RMB=1.5)
            return [common,dict(common,ASSIGN_PROGRESS="预案"),dict(common,NOTICE_DATE="2005-08-01")]
        with patch.object(src,"east",side_effect=sample):
            events = data.distributions(None,"2005-01-01","2005-12-31").slices["2"]["000002"]
        self.assertEqual(events,[["2005-06-29",5,.15]])
        base = dict(end="2005-03-31",notice="2005-04-28",updated="2005-04-28")
        stock = dict(flows=[base],balance=[dict(base,book=5e9,liabilities=3e9,assets=8e9)],
                     caps={},events=events,shares=[["2005-06-17","2005-06-17",2273964091],
                                                  ["2005-06-29","2005-08-01",3228338007]])
        record = facts.restore_cn(facts.group_cn({"000002":stock})["g02"]["000002"])
        record["resets"] = facts.share_resets(record["events"],[])
        self.assertAlmostEqual(data.fm.capital(record,"2005-06-28",5.07)[0],5.07*2273964091)
        for d in ("2005-06-30","2005-07-29","2005-08-01"):
            v,missing,_ = lab.finance("cn",record,d,3.14,["pb","debt"],"strict")
            self.assertEqual(missing,{"pb":"除权后股本尚未核实"})
            self.assertIn("debt",v)
        self.assertAlmostEqual(data.fm.capital(record,"2005-08-02",3.14)[0],3.14*3228338007)
        record["caps"]["2005-06-30"] = [3.14,123456]
        self.assertEqual(data.fm.capital(record,"2005-06-30",3.14),(123456,None))
        self.assertEqual(data.fm.capital(record,"2005-06-30",3.17),(None,None))

    def test_price_breaks_do_not_invalidate_cash_only_actions_or_ordinary_moves(self):
        a,b,c,d = ("2020-01-06","2020-01-07","2020-01-08","2020-01-09")
        rows = [[a,10,10,10,10,None],[b,8,8,8,8,8],[c,4,4,4,4,8],[d,2,2,2,2,2]]
        moves = tapes.capital_changes(rows)
        self.assertEqual(moves,[[b,2],[d,2]])
        self.assertEqual(tapes.capital_changes(rows[1:],rows[:1]),moves)
        self.assertEqual(facts.share_resets([[b,0,2.0]],moves),[d])
        self.assertEqual(facts.share_resets([[b,2,2.0]],moves),[b,d])

    def test_empty_ipo_month_retry_does_not_hide_source_errors(self):
        row = ["2018-10-08",10,11,1,"10%",10,11,500,52,"1%"]
        class Feed:
            def __init__(self,*items):
                self.items = iter(items)
                self.urls = []
            def get(self,url):
                self.urls.append(url)
                return json.dumps([next(self.items)]).encode()
        def item(**fields):
            return dict(code="cn_603810",status=0)|fields
        feed = Feed(item(hq={}),item(hq=[row]))
        result = history.daily(feed,"cn","603810","2019-01-01","2018-09-12")
        self.assertEqual(result["rows"],[row])
        self.assertIn("start=20181001",feed.urls[-1])
        end = "2026-01-01"
        self.assertEqual(history.sohu(Feed(item(status=2,msg="cn_603810 non-existent")),"603810",end),[])
        for bad in (item(status=2,msg="service busy"), item(status=2,msg="cn_603811 non-existent"),
                    item(hq={},code="cn_603811"), item(hq=None)):
            with self.assertRaises(ValueError):
                history.sohu(Feed(bad),"603810",end)

    def test_public_daily_decoder_no_exec_and_ex_day_reference(self):
        stream = []
        def take(i,n):
            stream.extend((i>>j)&1 for j in range(n))
        take(3466,12)
        take(63,6)
        take(0,1)
        for x in (200,20,10,10):
            take(x,9)
        take(1000,15)
        take(0,15)
        for b in (1,1,0,0,1,0):
            take(b,1)
        take(-105,9)
        for x in (0,1,3,-2):
            take(x,9)
        take(200,15)
        take(0,15)
        for b in (1,1,0,0,0):
            take(b,1)
        encoded = bytes(sina_daily.ALPHABET[sum(x<<i for i,x in enumerate(stream[j:j+6]))]
                        for j in range(0,len(stream),6))
        payload = b'var KLC_K2_sh600000="'+encoded+b'";'
        a,b = sina_mainland.series(payload,"sh600000")
        self.assertEqual(a,("1990-12-20",2.,2.10,2.20,1.90,None,1000.,2050.))
        self.assertEqual(b,("1990-12-21",1.05,1.03,1.06,1.02,1.05,1200.,1248.))
        for body,code in ((payload+b"alert(1)","sh600000"),(payload,"sh600001"),(payload[:-6]+b'";',"sh600000")):
            with self.assertRaises(ValueError):
                sina_mainland.series(body,code)

    def test_cny_quoted_percent_and_suspension_cross_checks(self):
        d = "2021-12-14"
        stats = Counter()
        swapped = [d,"5.680","6.020","5.986","0.34%","5.610","6.050","28149","1662.319","1%"]
        stock = [(d,5.68,6.02,6.05,5.61,5.68,2814885.,16623192.)]
        rows = tapes.mainland([swapped],stock,d,"9999",[d],stats)
        self.assertEqual(rows[0][5],5.68)
        self.assertEqual(stats["swapped"],1)
        self.assertEqual(tapes.previous_close(6.02,.34,"5.99%",stats),5.68)
        index = [d,5346.5,5061.75,-274.28,"-5.14%",5036.08,5356.11,321345,7919649.50,""]
        self.assertEqual(tapes.mainland([index],[],d,"9999",[d],stats),[])
        self.assertEqual(stats["badNotional"],1)
        self.assertIsNone(tapes.previous_close(6.02,300,"10%",stats))

    def test_change_in_historical_share_denomination_does_not_create_a_90pct_loss(self):
        a,b="1992-12-09","1992-12-10"
        primary = [[a,18.80,17.10,-1.90,"-10.00%",16.5,19,3142,570.69,""],
                   [b,16,16,-1.1,"-6.43%",14.8,17.8,2691,439.10,""]]
        other = [(a,188,171,190,165,190,364400,7464000),(b,15.85,16,17.8,14.8,171,250000,4856000)]
        stats = Counter()
        rows = tapes.mainland(primary,other,a,"9999",[a,b],stats)
        self.assertEqual((rows[-1][5],stats["denomination"]),(17.1,1))
        self.assertEqual(tapes.previous_close(10.51,-1.28,"-10.89%",stats),11.79)
        self.assertIsNone(tapes.previous_close(10.51,-1.28,"-11.03%",stats))

    def test_ex_date_at_increment_boundary_matches_full_run(self):
        a,b = ("2022-10-10","2022-10-11")
        def primary(d,p):
            return [d,p,p,"0","0%",p,p,100,p,"1%"]
        main = [primary(a,10),primary(b,5)]
        other = [(a,10,10,10,10,None,10000,100000),(b,5,5,5,5,10,10000,50000)]
        full = tapes.mainland(main,other,a,"9999",[a,b],Counter())
        delta = tapes.mainland(main,other,a+"~","9999",[a,b],Counter(),full[0])
        self.assertEqual(delta,full[1:])
        self.assertEqual(delta[0][5],5)
        self.assertEqual(cache.price_series(full,dict(days=[a,b]))[b].factor,2)
        with self.assertRaisesRegex(ValueError,"前收盘"):
            tapes.mainland([primary(a,12),main[1]],other,a+"~","9999",[a,b],Counter(),full[0])

    def test_partial_month_replacement_does_not_remap_old_prices(self):
        cal = dict(calendar(),region="cn",format=2)
        days = list(cal["days"])
        data = bars(cal,7)
        old = dict(cal,days={d:cal["days"][d] for d in days[:-4]},
                   through=days[-5],signals=cal["signals"][:-1]+[days[-5]])
        raw = cache.pack_stock(data[:-4],old,cache.windows(old))
        updated = cache.extend_stock(raw,old,data[:-4],data[-4:],cal,cache.windows(cal))
        full = cache.pack_stock(data,cal,cache.windows(cal))
        self.assertEqual(cache.sections(updated),cache.sections(full))
        with self.assertRaisesRegex(ValueError,"相交"):
            cache.extend_stock(raw,old,data[:-4],data[-5:],cal,cache.windows(cal))

    def test_old_code_conversion_uses_the_full_exchange_mapping(self):
        page = "<tr><td>2</td><td>样本</td><td>2024/3/29</td><td>837023</td><td>920123</td></tr>"
        self.assertEqual(universe.bse_mapping(page),{"837023":"920123"})
        with self.assertRaises(ValueError):
            universe.bse_mapping(page+page)

    def test_valuation_observation_age_invalid_values_and_announcements(self):
        srcdata = {"2022-12-31":8.,"2023-01-05":-9.,"2023-01-06":None,"2023-01-08":10.,"2023-02-08":40.}
        signals = ["2023-01-03","2023-01-05","2023-01-07","2023-01-09","2023-01-10","2023-01-31"]
        same,prior,dates = ratios.align(srcdata,signals,"2001-01-01",["2023-01-09"])
        self.assertEqual(same,[None,-9,None,None,None,None])
        self.assertEqual(prior,[8,-9,None,10,None,None])
        self.assertEqual(dates,["2022-12-31","2023-01-05","2023-01-06","2023-01-08",None,None])

    def test_notice_day_cannot_change_close_ranking_before_it_is_public(self):
        old,signal,following = "2024-01-30","2024-01-31","2024-02-01"
        def observed(notices,at=old):
            return ratios.align({at:1.0},[signal,following],"2001-01-01",notices)[1]
        self.assertEqual(observed([signal])[0],observed([])[0])
        self.assertEqual(observed([signal]),[1.,None])
        self.assertEqual(observed([signal],signal),[1.,None])
        self.assertEqual(observed([signal],following),[None,1.])
        self.assertEqual(observed([old]),[None,None])
        self.assertEqual(observed([following]),[1.,1.])

    def test_later_chart_cannot_replace_or_fill_published_hk_values(self):
        m = {"00001":["测试","HK",200,""]}
        days = ["2024-01-31","2024-02-29","2024-03-28"]
        hist = {"listed":{"00001":"1999-01-01"},"issues":{"00001":75}}
        with closing(cache.connect("hk",True)) as old,closing(cache.connect("hk",True,pending=True)) as db, \
                closing(cache.connect("hk",True,sources=True)) as source:
            cache.save(old,"status",dict(format=2,through=days[1]))
            cache.save(old,"calendar",dict(signals=days[:2]))
            for base in db,old:
                cache.save(base,"history",hist)
            cache.save(old,"asof:00001",dict(pb=["2024-01-29",None],pe=["2024-01-29",None]))
            for k in "be":
                cache.save(old,k+"00001",[None,None])
                cache.save(old,"prior:"+k+"00001",[1.,None])
                cache.save(source,"ra"+k+"00001",dict(data=list(zip(days,[8.,9.,4.]))))
            def build():
                ratios.build(db,source,m,hist["listed"],days,lambda *a:None,lambda:False,previous=old)
            build()
            self.assertEqual(cache.read(db,"b00001"),[None,None,4.])
            self.assertEqual(cache.read(db,"prior:e00001"),[1.,None,4.])
            self.assertEqual(cache.read(db,"asof:00001")["pb"],["2024-01-29",None,days[-1]])
            # A genuinely different issue cannot borrow the captured 1.0.
            cache.save(db,"history",dict(hist,issues={"00001":87}))
            build()
            self.assertEqual(cache.read(db,"prior:e00001"),[8.,9.,4.])

    def test_hk_revisions_and_missing_filing_cannot_change_a_published_report(self):
        from research import fundamentals
        old = dict(end="2023-12-31",notice="2024-01-30",values={"debt":.1})
        new = dict(old,values={"debt":.6})
        versions = fundamentals.merge_versions([old],[new],"2024-02-29","2024-01-31")
        for day in ("2024-01-31","2024-02-29"):
            self.assertEqual(lab.hk_report(versions,day),old)
        self.assertEqual(lab.hk_report(versions,"2024-03-01")["values"],new["values"])
        self.assertEqual(lab.hk_report(versions,"2024-03-01")["seen"],"2024-02-29")
        backfilled = fundamentals.merge_versions([],[new],"2024-02-29","2024-01-31")
        self.assertIsNone(lab.hk_report(backfilled,"2024-01-31"))

    def test_hk_ratio_windows_intersect_the_issuer_lifetime(self):
        members = {"08421":["曾上市"],"00011":["仍上市"]}
        listed = {"08421":"2017-03-16","00011":"1972-06-20"}
        def spans(code,cut,removed):
            return {k[1] for k in ratios.tasks(members,listed,cut,removed) if k[3:]==code}
        withdrawn = {"08421":"2020-06-11"}
        self.assertEqual(spans("08421","2026-12-24",withdrawn),{"a"})
        self.assertEqual(spans("08421","2024-02-29",withdrawn),{"a","f"})
        self.assertEqual(spans("08421","2023-06-11",withdrawn),{"a","f"})
        self.assertEqual(spans("08421","2023-06-10",withdrawn),{"a","f","d"})
        self.assertEqual(spans("00011","2026-12-24",withdrawn),{"a","t","f","d"})

    def test_ratio_window_observes_the_first_signal_after_holidays(self):
        def spans(exit_date):
            return {k[1] for k in ratios.tasks({"02183":["三盛控股"]},{"02183":"2013-09-12"},
                        "2026-12-24",{"02183":exit_date},signals=["2016-12-30","2021-12-31",
                        "2023-11-30","2023-12-29","2026-12-24"])}
        self.assertEqual(spans("2023-12-27"),{"a","t","f"})
        self.assertEqual(spans("2023-12-29"),{"a","t","f"})
        self.assertEqual(spans("2023-12-30"),{"a","t","f","d"})

    def test_force_retry_is_durable_before_its_progress_callback(self):
        members,listed = {"01111":["港股"]},{"01111":"2024-01-01"}
        end = "2024-01-31"
        keys = list(ratios.tasks(members,listed,end))
        with closing(cache.connect("hk",True,sources=True)) as db:
            cache.save(db,"ratios",dict(end=end,retry=keys))
            for key in keys:
                cache.save(db,key,dict(end=end,data=[["2024-01-30",None]]))
            def interrupt(*args):
                raise InterruptedError
            with patch.object(ratios,"download",return_value=dict(end=end,data=[["2024-01-30",5.]])) as download:
                with self.assertRaises(InterruptedError):
                    ratios.collect(db,None,members,listed,end,interrupt,lambda:False)
                self.assertEqual(cache.read(db,"ratios")["retry"],[])
                ratios.collect(db,None,members,listed,end,lambda *a:None,lambda:False)
                self.assertEqual(download.call_count,len(keys))
                self.assertTrue(all(cache.read(db,k)["data"]==[["2024-01-30",5.]] for k in keys))

    def test_new_ratios_can_fill_a_null_without_rewriting_prior_values(self):
        old,end = "2024-01-30","2024-01-31"
        members,listed = {"01111":["港股"]},{"01111":"2024-01-01"}
        with closing(cache.connect("hk",True,sources=True)) as db:
            for key in ratios.tasks(members,listed,old):
                cache.save(db,key,dict(end=old,data=[["2024-01-29",3.],[old,None]]))
            cache.save(db,"ratios",dict(end=old))
            with patch.object(ratios,"download",side_effect=lambda *a:dict(end=end,data=[["2024-01-29",7.],[old,5.]])):
                ratios.collect(db,None,members,listed,end,lambda *a:None,lambda:False)
            self.assertEqual(cache.read(db,"rab01111")["data"],[["2024-01-29",3.],[old,5.]])

    def test_alternative_ticker_only_supplies_an_absent_pre_transfer_chart(self):
        old,new = "08180","06108"
        before,change,after = "2015-05-29","2015-06-16","2015-06-30"
        roster = dict(listed={old:"2013-10-25",new:change},removed={old:change},issues={old:6,new:6})
        m = {k:["HK","HK",100,""] for k in (old,new)}
        with closing(cache.connect("hk",True)) as db,closing(cache.connect("hk",True,sources=True)) as sh:
            cache.save(db,"history",roster)
            for kind in "be":
                cache.save(sh,"ra"+kind+new,dict(data=[[before,5.],[after,7.]]))
            cache.save(sh,"rae"+old,dict(data=[[before,None]]))
            ratios.build(db,sh,m,roster["listed"],[before,after],lambda *a:None,lambda:False,
                         current={new:m[new]},removed=roster["removed"])
            self.assertEqual(cache.read(db,"b"+old),[5.,None])
            self.assertEqual(cache.read(db,"e"+old),[None,None])
            self.assertEqual(cache.read(db,"ratio-via:"+old),{"pb":[new,None]})
            self.assertEqual(cache.read(db,"b"+new),[None,7.])

    def test_ratio_interruption_preserves_each_stale_key_as_a_retry(self):
        end = "2023-02-01"
        m = {"00011":["第一股"],"00022":["第二股"]}
        listed = {k:"2023-01-01" for k in m}
        with closing(cache.connect("hk",True,sources=True)) as db:
            keys = list(ratios.tasks(m,listed,end))
            with db:
                for key in keys:
                    cache.save(db,key,dict(end="2023-01-31",data=[["2023-01-31",5]]))
            with self.assertRaises(InterruptedError):
                ratios.collect(db,None,m,listed,end,lambda *a:None,lambda:True)
            self.assertEqual(set(cache.read(db,"ratios")["pending"]),set(keys))
            with db:
                cache.save(db,keys[0],dict(end=end,data=[[end,6]]))
            with patch.object(ratios,"download",return_value=dict(end=end,data=[[end,7]])) as get:
                ratios.collect(db,None,m,listed,end,lambda *a:None,lambda:False)
                self.assertEqual(get.call_count,len(keys)-1)
                self.assertEqual(cache.read(db,keys[-1])["data"],[["2023-01-31",5],[end,7]])
                self.assertFalse(cache.read(db,"ratios")["pending"])


    def test_ready_same_day_migrates_once_and_old_snapshot_survives_pause(self):
        # Exercise the real writer, verification, replacement and duplicate sync.
        base = packet("cn")
        cal = dict(base,region="cn",format=2,benchmarks={"hs300":base["days"]})
        prior = cache.meta("cn")
        prior.update(version=1,date=cal["through"])
        with closing(cache.connect("cn",True)) as db,db:
            cache.save(db,"status",prior)

        def profiles(db,sheets,old,feed,m,dates,progress):
            hist = cache.read(old,"history")
            hist["listed"] = {k:"2020-01-01" for k in m|hist["archive"]}
            with db:
                cache.save(db,"history",hist)
                cache.save(db,"facts",cache.read(old,"facts"))
                for k,x in old.execute("SELECT key,body FROM items WHERE key GLOB 'g*'"):
                    cache.put(db,k,x)
            return hist

        def prices(db,sheets,old,*args):
            with db:
                cache.save(db,"tapes",{"sessions":500})
                for k,x in old.execute("SELECT key,body FROM items WHERE key GLOB 'p*'"):
                    cache.put(db,k,x)

        with (patch.object(src,"calendar",return_value=cal) as get,
              patch.object(archive,"profiles",side_effect=profiles),
              patch.object(archive,"prices",side_effect=prices),
              patch.object(src.Feed,"get",side_effect=AssertionError("offline test"))):
            with self.assertRaises(InterruptedError):
                sync.run("cn",lambda _:None,lambda:True)
            self.assertEqual(cache.meta("cn"),prior)
            self.assertFalse(cache.meta("cn",True)["ready"])
            stats = sync.run("cn",lambda _:None)
            self.assertEqual(get.call_count,1)
            self.assertTrue(stats["ready"])
            self.assertEqual((stats["version"],stats["format"]),(2,2))
            self.assertFalse(cache.location("cn",True).exists())
            self.assertEqual(cache.verify(),{"cn":"ok"})
            self.assertEqual(sync.run("cn",lambda _:None)["fetched"],stats["fetched"])

    def test_missing_slice_or_corrupt_source_is_not_reported_as_ready(self):
        packet("hk")
        with closing(cache.connect("hk",True,sources=True)) as db:
            with db:
                cache.save(db,"filing:2018",{"size":1})
                cache.save(db,"piece:filing:2018:0",{"00010":[10]})
            self.assertEqual(cache.verify(),{"hk":"ok"})
            with db:
                db.execute("DELETE FROM items WHERE key GLOB 'piece:*'")
            self.assertEqual(cache.verify(),{"hk":"invalid"})
            with db:
                cache.put(db,"piece:filing:2018:0",b"broken")
            self.assertEqual(cache.verify(),{"hk":"invalid"})
            with cache.writer("hk"):
                self.assertEqual(cache.verify(),{"hk":"partial"})

    def test_sources_cleanup_and_budget_match_ui(self):
        packet("hk")
        packet("cn")
        with closing(cache.connect("hk",True,sources=True)) as db,db:
            for k in ("filing:2018","filing:2024:2025-04-01","filing:2024:2025-04-02",
                      "piece:filing:2024:2025-04-01:0","piece:filing:2024:2025-04-02:0",
                      "hkcaps:2025-03-31","hkcaps:2025-04-01","hkcaps:2025-04-02",
                      "news:2025-04-01:245","news:2025-04-02:100"):
                cache.save(db,k,1)
            archive.prune(db,"2025-04-02")
            keep = {k for k, in db.execute("SELECT key FROM items")}
            self.assertEqual(keep,{"filing:2018","filing:2024:2025-04-02","piece:filing:2024:2025-04-02:0",
                                   "hkcaps:2025-03-31","hkcaps:2025-04-02","news:2025-04-01:245","news:2025-04-02:100"})
        controls = sync.Updates()
        expected = sum(cache.location("hk",sources=s).stat().st_size for s in (True,False))
        self.assertEqual(controls.state("hk")["size"],expected)
        controls.control(dict(pool="hk",action="clear"))
        self.assertEqual(controls.state("hk")["size"],0)
        self.assertTrue(controls.state("cn")["ready"])

    def test_hk_identity_does_not_splice_board_lots_or_a_reused_ticker(self):
        current = {"00100":["本期公司","HK",500,""]}
        base = dict(listed={"00100":"2000-12-31"},archive={})
        history_ = hk.reconcile(current,base,"2024-04-30",{"00100":[15,"2019-10-28"]},
                               {"00100":"旧名称","00011":"退出公司"},
                               [["00100",7,"2000-01-01","2017-11-01","2018-01-01","Cancelled"],
                                ["00011",8,"1999-01-01","2024-01-11","2024-02-15","Privatised"]])
        self.assertEqual(history_["listed"]["00100"],"2019-10-28")
        self.assertEqual(history_["removed"],{"00011":"2024-02-15"})
        self.assertIsNone(history_["archive"]["00011"][2])
        entries = {"2016-01-29":{"00100":[7,200,10]},
                   "2020-01-31":{"00100":[7,2000,10],"00011":[8,200,40]},
                   "2020-02-28":{"00100":[15,600,30],"00011":[8,200,40]},
                   "2024-02-29":{"00100":[15,700,60],"00011":[8,300,40]}}
        hk.attach(history_,{d:{k:v[:2] for k,v in panel.items()} for d,panel in entries.items()},lambda:False)
        self.assertEqual(history_["listed"]["00100"],"2020-02-28")
        self.assertEqual(history_["conflicts"],{"00100":["2020-01-31"]})
        self.assertEqual(history_["lots"],{"00100":[["2020-02-28",600],["2024-02-29",700]],
                                           "00011":[["2020-01-31",200]]})
        self.assertEqual(lab.eligibility("00011",1,300,history_["archive"]["00011"],
                         lab.info("hk")["defaults"],False,True,lot=True),"")

    def test_contiguous_hk_listings_share_only_the_same_issue(self):
        entries = [["00012","42","2015-01-01","2019-01-01","2019-01-03","1","2018-01-31=100"],
                   ["00012","31","2019-01-03","2023-07-07","2023-07-10","1","2019-01-31=400"],
                   ["00012","31","2023-07-10","","","1","2023-07-31=500"]]
        active,removed,lots = hk.reference(entries,"2024-12-31")
        self.assertEqual(active,{"00012":[31,"2019-01-03"]})
        self.assertEqual(len(removed),2)
        self.assertEqual(lots["2023-07-31"],{"00012":(31,500)})
        earlier = hk.reference(entries,"2018-12-31")
        self.assertEqual(earlier[0],{"00012":[42,"2015-01-01"]})
        self.assertEqual(len(earlier[2]),1)
        with self.assertRaises(ValueError):
            hk.reference(entries+entries,"2024-12-31")
        with self.assertRaises(ValueError):
            hk.reference([entries[-1][:-1]+["2020-01-31=0"]],"2024-12-31")
        self.assertIn("00700",hk.catalog(hk.AS_OF)[0])

    def test_late_backfill_and_known_reused_ticker_cannot_change_past_strict_rank(self):
        older = dict(end="2023-09-30",notice="2023-10-27",updated="2023-10-27",book=100)
        later = dict(end="2023-12-31",notice="2024-01-30",updated="2024-01-30",book=500,seen="2024-02-29")
        day = "2024-01-31"
        record = dict(caps={day:[10,1000]},balance=[older,later],flows=[],
                      shares=[["2023-09-30","2023-10-27",100]])
        self.assertEqual(blend.Accounts(record,day,10,"strict").raw("pb"),10)
        self.assertEqual(blend.Accounts(record,day,10,"lagged").latest,"2022-09-30")
        self.assertEqual(blend.Accounts(record,"2024-03-01",10,"strict").raw("pb"),2)
        filtered = data.bound_cn(record,"2024-01-11")
        self.assertEqual((filtered["balance"],filtered["shares"]),([],[]))
        self.assertEqual(filtered["caps"],record["caps"])

    def test_old_board_codes_use_only_the_published_mapping(self):
        feed = src.Feed()
        feed.bse_codes = {"830001":"920351"}
        self.assertEqual(data.cn_code(feed,"830001.BJ"),"920351")
        self.assertEqual(data.cn_code(feed,"920351.BJ"),"920351")
        self.assertFalse(data.cn_code(feed,"830002.BJ"))
        self.assertFalse(data.cn_code(feed,"830001.SZ"))

    def test_repeated_stock_code_missing_listing_only_on_verified_panel(self):
        cal = dict(packet("cn"),region="cn",format=2)
        with closing(cache.connect("cn")) as db:
            m = cache.read(db,"members")
            hist = cache.read(db,"history")
            code = next(iter(hist["archive"]))
            hist["observed"] = {code:[cal["signals"][1]]}
            matrix = lab.price_columns(db,"cn",cal,hist["archive"],m,hist)
        self.assertEqual(list(matrix.presence),[0,1,0,0])
