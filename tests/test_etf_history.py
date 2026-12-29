"""Offline tests for dated exchange holdings, split handling and comparison coverage."""
from __future__ import annotations

import datetime as dt
from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError
import zipfile

from research import etf_archive as a, etf_history as h, etf_sync as sync, paths, storage


def workbook(*rows):
    out = BytesIO()
    with zipfile.ZipFile(out,"w") as file:
        body = ""
        for i,row in enumerate([a.FIELDS,*rows],1):
            cells = "".join(f'<c r="{key}{i}"><v>{val}</v></c>' for key,val in zip("ABCD",row))
            body += "<row>"+cells+"</row>"
        file.writestr("xl/worksheets/sheet1.xml",f'<worksheet xmlns="urn:sheet"><sheetData>{body}</sheetData></worksheet>')
    return out.getvalue()


def bulletin(*rows,total=None):
    return json.dumps(dict(pageHelp=dict(total=len(rows) if total is None else total),
                           result=[dict(STAT_DATE=d,SEC_CODE=k,TOT_VOL=q) for d,k,q in rows])).encode()


class ExchangeFiles(unittest.TestCase):
    def test_whole_units_in_shenzhen_and_ten_thousands_in_shanghai(self):
        d = "2026-06-12"
        raw = workbook((d,"159516","ETF","1,234,567.00"))
        self.assertEqual(a.report("sz",d,raw),{"159516":1234567})
        self.assertEqual(a.report("sh",d,bulletin((d,"510500","123.4567"))),{"510500":1234567})
        self.assertEqual(a.report("sh",d,bulletin()),{})
        for bad in [0,"0.1","NAN","inf","-90","1.23456"]:
            with self.assertRaises(ValueError):
                a.sz_units(bad)

    def test_wrong_day_duplicate_or_partial_workbook(self):
        day = "2026-06-15"
        row = (day,"510300",18)
        for raw in (bulletin(row,total=2),bulletin(row,row),bulletin((day,"159516",4)),
                    bulletin(("2026-06-16","510300",120))):
            with self.assertRaises(ValueError):
                a.report("sh",day,raw)
        with self.assertRaises(ValueError):
            a.report("sz",day,workbook(("2026-06-16","159516","ETF","100")))
        feed=Mock()
        feed.get.return_value=workbook((day,"159516","ETF","21"),("2026-06-16","159516","ETF","48"))
        self.assertEqual(a.sz_reports(feed,[day,"2026-06-16"]),
                         {day:{"159516":21},"2026-06-16":{"159516":48}})
        feed.get.assert_called_once()
        with self.assertRaises(ValueError):
            a.sz_reports(feed,[day])

    def test_split_table_parses_only_data_and_checks_date_and_pages(self):
        raw = ('var pageinfo = [1, 100, 1]; var jjcf_data ='
               '[["159516","设备","2026-07-09","份额分拆",2,""],'
               '["588170","科创","2026-07-03","份额分拆","未披露",""]];').encode()
        self.assertEqual(a.split_page(raw,2026,1),(1,{"159516":{"2026-07-09":2},"588170":{"2026-07-03":None}}))
        for year,page in [(2024,1),(2026,2)]:
            with self.assertRaises(ValueError):
                a.split_page(raw,year,page)
        with self.assertRaises(ValueError):
            a.split_page(b"var pageinfo = {}; run()",2026,1)

    def test_effective_share_date_precedes_ex_date(self):
        self.assertEqual(a.estimate(6_753_149_000,20_781_447_000,3579,3),622_746_000)
        self.assertEqual(a.estimate(24_569_179_986,51_770_359_972,1945,2),2_559_620_000)
        self.assertEqual(a.estimate(100000,114539,3400,1.14539),0)
        self.assertEqual(a.estimate(1000,500,500,.5),0)
        self.assertEqual(a.estimate(100,80,1500),-30)
        self.assertEqual(a.estimate(10,10,3000),0)
        self.assertIsNone(a.estimate(None,120,5115))
        self.assertIsNone(a.estimate(90,120,5115,None))

    def test_zero_turnover_requires_an_independent_close_match(self):
        day="2024-11-01"
        row=[day,"1.230","1.204","-0.026","-2.11%","1.195","1.233","75803","918.419","0.00%"]
        raw=json.dumps([dict(code="cn_159305",status=0,hq=[row])]).encode()
        supplement=a.parse_dated(raw,{"cn_159305"},day,day)["159305"]
        self.assertEqual(supplement,{day:(1204,9184190,7580300)})
        series=a.BAR.pack(20241101,1204,0,0)
        self.assertEqual(a.BAR.unpack(a.enrich(series,supplement)),(20241101,1204,9184190,7580300))
        mismatch=a.BAR.pack(20241101,1203,0,0)
        self.assertEqual(a.enrich(mismatch,supplement),mismatch)
        prior=a.BAR.pack(20241101,1204,9225000,7580300)
        self.assertEqual(a.enrich(prior,supplement),prior)
        with self.assertRaises(ValueError):
            a.parse_dated(raw,{"cn_159306"},day,day)
        with self.assertRaises(ValueError):
            a.parse_dated(raw,{"cn_159305"},"2024-11-04","2024-11-04")

    def test_gap_reference_keeps_traded_day_even_when_turnover_rounds_to_zero(self):
        row = ["2018-07-16","1.2","1.211","0.011","","1.2","1.215",1,0,"-"]
        raw = json.dumps([dict(code="cn_510500",status=0,hq=[row])]).encode()
        args = raw,{"cn_510500"},"2018-07-01","2018-07-31"
        self.assertEqual(a.parse_dated(*args),{})
        self.assertEqual(a.parse_dated(*args,closes=True),{"510500":{"2018-07-16":1211}})

    def test_reference_prices_reject_adjusted_or_duplicated_bars(self):
        start,end = dt.date(2017,1,1),dt.date(2017,1,31)
        def read(rows,key="day",symbol="sh510500"):
            raw = json.dumps({"code":0,"data":{symbol:{key:rows}}}).encode()
            return a.reference_closes(Mock(get=Mock(return_value=raw)),"510500",start,end)
        bar = ["2017-01-03","1.20","1.23","1.235","1.19","1234"]
        self.assertEqual(read([bar]),{bar[0]:1230})
        for rows in ([bar,bar],[["2016-12-30",*bar[1:]]],[[*bar[:2],"1.24",*bar[3:]]]):
            with self.assertRaises(ValueError):
                read(rows)
        with self.assertRaises(ValueError):
            read([bar],"qfqday")
        with self.assertRaises(KeyError):
            read([bar],symbol="sh510300")

    def test_cross_check_requires_two_matching_sides_and_no_trade_in_either_source(self):
        dates = ["2017-01-0"+str(i) for i in (3,4,5)]
        raw = a.BAR.pack(20170103,1200,1200,1000)+a.BAR.pack(20170105,1250,1250,1000)
        prices = {dates[0]:1200,dates[2]:1250}
        def gaps(bars=raw,secondary=prices):
            return a.bracketed_gaps(bars,secondary,dates)
        self.assertEqual(gaps(),{dates[1]})
        self.assertEqual(gaps(secondary={dates[0]:prices[dates[0]]}),set())
        self.assertEqual(gaps(secondary={**prices,dates[2]:1290}),set())
        self.assertEqual(gaps(bars=raw+a.BAR.pack(20170104,1210,0,0)),set())
        self.assertEqual(gaps(secondary={**prices,dates[1]:1200}),set())
        self.assertTrue(a.covered(dict(reported=100,priced=93)))
        self.assertTrue(a.covered(dict(reported=100,priced=85),9))
        self.assertFalse(a.covered(dict(reported=100,priced=79),21))

    def test_historical_names_are_separate_from_current_universe(self):
        self.assertNotIn("159999",a.instruments.directory()["funds"])
        self.assertEqual(h.scope_map(a.universe())[1][159999],"sh000905")
        kinds,groups,_ = h.scope_map(a.universe())
        self.assertEqual(groups[510520],"sh000905")
        for code in (159603,159781,588380,588400):
            self.assertEqual((kinds[code],groups[code]),("wide","cs931643"))
        self.assertEqual(kinds[158040],"industry")
        self.assertNotIn("511210",a.former())
        self.assertNotIn("159803",a.former())
        self.assertNotIn("511000",a.former())

    def test_quote_lag_and_intraday_are_not_closes(self):
        day = "2026-07-09"
        def book(code,stamp):
            return dict(code=code,quote_at=stamp+"+08:00",low=.94,last=1.252,high=1.3,amount=20018,volume=160)
        books = [book("sz159516","2026-07-08T15:00:00"),
                 book("sh588170",day+"T14:59:59"),book("sh510500",day+"T15:00:01")]
        with patch.object(a.quotes,"group_quotes",return_value=(books,{})):
            got = list(a.close_batches(Mock(),["159516","588170","510500"],day))
        self.assertEqual(got,[{"510500":a.BAR.pack(20260709,1252,20018,16000)}])

    def test_windows_keep_prior_history_and_one_extra_baseline(self):
        start=dt.date(2020,1,1)
        days=[(start+dt.timedelta(days=i)).isoformat() for i in range(2000)]
        self.assertEqual(sync.window(days,"1",days[35]),days[35:])
        self.assertEqual(sync.window(days,"all",days[300]),days)
        self.assertIn(len(sync.window(days,"1",None)),(367,368))
        with self.assertRaises(ValueError):
            sync.window(days,"never",None)

    def test_slice_includes_sessions_between_weekend_endpoints(self):
        d=["2026-07-03","2026-07-06","2026-07-07"]
        self.assertEqual(h.range_for(d,"2026-07-04","2026-07-06"),(1,1))
        for x,y in [("2026-07-04","2026-07-05"),("2026-07-04","2026-07-03"),
                    ("2026-01-01","2026-07-07"),("bad","")]:
            with self.assertRaises(ValueError):
                h.range_for(d,x,y)

class HistoryPublication(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder=Path(tmp.name).resolve()/"local"
        fake={"510500":["500样例","宽基","甲",""],"159516":["行业样例","行业主题","乙",""]}
        self.fake=fake
        for p in [patch.object(paths,"LOCAL",self.folder),patch.object(a,"universe",return_value=fake),
                  patch.object(a.instruments,"directory",return_value={"funds":fake,"date":"2026-01-31"}),
                  patch.object(storage,"check_space")]:
            p.start()
            self.addCleanup(p.stop)
        self.days=[f"2026-01-{i:02d}"for i in range(1,25)]
        with a.connect(True) as db:
            for i,day in enumerate(self.days):
                a.put(db,"sh:"+day,{"510500":10000+i*100})
                a.put(db,"sz:"+day,{"159516":30000-i*100})
            a.put(db,"split:2026",{})
            for k in fake:
                a.put(db,"px:"+k,b"".join(a.BAR.pack(int(d.replace("-","")),2000 if k=="510500" else 1000,
                                                      18000 if i==23 else 9000,
                                                      (18000 if i==23 else 9000)//(2 if k=="510500" else 1))
                                          for i,d in enumerate(self.days)))
            db.commit()

    def publish(self):
        with a.connect(True) as db:
            return a.build(db,self.days,"2026-01-25")

    def test_historical_gaps_keep_actual_values_without_filling_or_relaxing_latest(self):
        keys = [str(i) for i in range(510301,510309)]
        self.fake.update({code:["测试"+code,"宽基","样例",""] for code in keys})
        sparse,changed,last = self.days[4],self.days[8],self.days[-1]
        with a.connect(True) as db:
            for i,d in enumerate(self.days):
                sh = a.get(db,"sh:"+d)
                sh.update({k:1000 for k in keys})
                if d==changed:
                    sh[keys[0]] += 100
                a.put(db,"sh:"+d,sh)
            for k in keys:
                a.put(db,"px:"+k,b"".join(a.BAR.pack(int(d.replace("-","")),2000,2000,1000)
                    for d in self.days if k!=keys[0] or d not in (sparse,changed,last)))
            db.commit()

            def quote(feed,code,first,end):
                self.assertEqual(code,keys[0])
                self.assertLessEqual((end-first).days,800)
                return {self.days[3]:2000,self.days[5]:2000}
            feed = Mock(received={})
            with patch.object(a,"reference_closes",side_effect=quote) as remote, \
                    patch.object(a,"dated_quotes",side_effect=OSError),patch.object(sync,"progress"):
                info = a.build(db,self.days,last,review=lambda need:sync.review_gaps(feed,db,need))
                self.assertEqual(remote.call_count,1)
            self.assertEqual(info["missing"],[changed,last])
            self.assertEqual(info["end"],self.days[-2])
            self.assertEqual(info["quality"][sparse]["pairedGaps"],1)
            self.assertEqual(info["quality"][sparse]["estimated"],9)
            self.assertEqual(a.get(db,"gap:"+sparse),[keys[0]])
            a.build(db,self.days,last,review=Mock(side_effect=AssertionError("duplicate request")))
        saved = h.query(keys[0],sparse,sparse)["series"][0]
        self.assertEqual(saved["units"],1000)
        self.assertIsNone(saved["net"])
        self.assertIsNone(saved["amount"])
        self.assertIsNone(saved["marketValue"])
        self.assertEqual(a.verify(),"partial")
        with a.connect(True) as db:
            a.put(db,"gap:"+sparse,[])
            db.commit()
        self.assertEqual(a.verify(),"invalid")

    def test_publication_ranking_coverage_and_median_match(self):
        self.assertFalse(sync.status()["ready"])
        self.publish()
        self.assertEqual(a.verify(),"ok")
        status=sync.status()
        self.assertEqual(status["first"],self.days[1])
        self.assertEqual(status["end"],self.days[-1])
        self.assertEqual(status["latest"],"2026-01-25")
        self.assertNotIn("quality",status)
        q=h.query("all")
        self.assertEqual(q["totals"]["net"],2300)
        self.assertEqual(q["totals"]["inflow"],4600)
        self.assertEqual(q["totals"]["outflow"],2300)
        self.assertEqual(q["totals"]["positiveDays"],23)
        for key in ["groups","series","funds"]:
            self.assertEqual(sum(r["net"] for r in q[key]),q["totals"]["net"])
            self.assertEqual(sum(r["amount"] for r in q[key]),q["totals"]["amount"])
        self.assertIsNone(q["series"][19]["ratio"])
        self.assertEqual(q["series"][-1]["ratio"],2)
        one=h.query("sh000905",self.days[-1],self.days[-1])
        self.assertEqual([r["code"]for r in one["funds"]],["510500"])
        self.assertEqual(one["funds"][0]["ratio"],2)
        self.assertEqual(one["series"][0]["net"],200)
        single=h.query("159516")
        self.assertEqual(single["series"][-1]["units"],27700)
        self.assertEqual(single["series"][-1]["net"],-100)
        self.assertEqual(h.query("industry")["totals"]["net"],-2300)
        with self.assertRaises(ValueError):
            h.query("000001")

    def test_end_value_is_a_snapshot_not_a_sum_and_does_not_carry_missing_data(self):
        with a.connect(True) as db:
            a.put(db,"sz:"+self.days[-1],{"159999":400})
            db.commit()
        self.publish()
        q=h.query("all")
        self.assertEqual(q["series"][0]["marketValue"],10100*2+29900)
        self.assertEqual(q["totals"]["marketValue"],12300*2)
        self.assertEqual(q["totals"]["valued"],1)
        for k in ["groups","funds"]:
            self.assertEqual(sum(r["marketValue"] or 0 for r in q[k]),12300*2)
        self.assertIsNone(h.query("159516")["totals"]["marketValue"])
        self.assertIsNone(h.query("159516")["funds"][0]["marketValue"])

    @patch.object(h.benchmarks,"catalog",return_value={
        "sh000905":{"name":"中证500","group":"主要指数","funds":[{"code":"510500"}]}})
    def test_other_broad_funds_reconcile_to_the_unmapped_section(self,_catalog):
        self.fake["159516"]=["增强样例","宽基","甲",""]
        self.publish()
        q=h.query("wide")
        rows={r["scope"]:r for r in q["groups"]}
        self.assertIn("other",rows)
        self.assertIn("sh000905",rows)
        for scope,r in rows.items():
            more=h.query(scope)
            for field in ("net","inflow","outflow","amount","marketValue","count","observed","funds"):
                self.assertEqual(r[field],more["totals"][field])

    def test_average_uses_cny_over_units_with_no_intermediate_rounding(self):
        with a.connect(True) as db:
            series=a.get(db,"px:510500",True)
            a.put(db,"px:510500",series[:-a.BAR.size]+a.BAR.pack(20260124,2000,18540,9000))
            db.commit()
        self.publish()
        price=h.query("510500",self.days[-1],self.days[-1])
        self.assertEqual(price["basis"],"average")
        self.assertEqual(price["series"][0]["average"],2.06)
        self.assertEqual(price["series"][0]["volume"],9000)
        self.assertEqual(price["totals"]["net"],206)
        close=h.query("510500",self.days[-1],self.days[-1],basis="close")
        self.assertEqual(close["totals"]["net"],200)
        self.assertEqual(close["totals"]["marketValue"],price["totals"]["marketValue"])
        self.assertEqual(close["totals"]["amount"],price["totals"]["amount"])
        with self.assertRaises(ValueError):
            h.query(basis="nav")
        self.assertEqual(a.estimate(200,300,2850,1.5,divisor=500),0)
        self.assertIsNone(a.estimate(200,300,2850,divisor=0))

    def test_full_overviews_match_daily_sums_and_refresh_with_the_snapshot(self):
        self.publish()
        before={scope:h.query(scope) for scope in h.OVERVIEWS}
        def rebuild():
            with a.connect(True) as db:
                a.build(db,self.days,self.days[-1],summaries=h.overviews)
        rebuild()
        with patch.object(h,"aggregate",wraps=h.aggregate) as aggregate:
            for scope in h.OVERVIEWS:
                result=h.query(scope)
                before[scope]["updated"]=result["updated"]
                self.assertEqual(before[scope],result)
            aggregate.assert_not_called()
            h.query("all",self.days[-1],self.days[-1])
            aggregate.assert_called_once()
        with a.connect(True) as db:
            a.put(db,"sh:"+self.days[-1],{"510500":12400})
            db.commit()
        rebuild()
        self.assertEqual(h.query()["totals"]["net"],2500)
        with a.connect(True) as db:
            db.execute("UPDATE etf SET v=? WHERE k='view:all'",(b"invalid",))
            db.commit()
        self.assertEqual(h.query()["totals"]["net"],2500)

    def test_only_verified_trading_days_are_available_for_the_intraday_watch(self):
        d=self.days[-1]
        self.assertEqual(a.recent_units(self.fake,[d]),{})
        self.publish()
        local=a.recent_units(self.fake,[self.days[0],d])
        self.assertEqual(local,{"510500":{d:12300},"159516":{d:27700}})

    def test_gap_is_visible_and_does_not_bridge_share_changes(self):
        with a.connect(True) as db:
            db.execute("DELETE FROM etf WHERE k=?",("sh:"+self.days[11],))
            db.commit()
        meta=self.publish()
        self.assertEqual(meta["missing"],[self.days[11]])
        q=h.query("wide")
        self.assertTrue(q["series"][10]["missing"])
        self.assertIsNone(q["series"][10]["amount"])
        self.assertIsNone(q["series"][10]["marketValue"])
        self.assertEqual(q["series"][11]["marketValue"],22400)
        self.assertIsNone(q["series"][11]["net"])
        self.assertEqual(q["series"][11]["amount"],9000)
        self.assertEqual(q["series"][12]["net"],200)
        self.assertIsNone(q["series"][-1]["ratio"])
        self.assertEqual(q["totals"]["validDays"],21)
        self.assertEqual(a.verify(),"partial")

    def test_zero_and_unknown_delta_are_distinct(self):
        with a.connect(True) as db:
            a.put(db,"sz:"+self.days[1],{"159516":30000})
            a.put(db,"split:2026",{"159516":{self.days[2]:None}})
            db.commit()
        self.publish()
        events=h.query("159516")["series"]
        self.assertEqual(events[0]["net"],0)
        self.assertEqual(events[0]["observed"],1)
        self.assertIsNone(events[1]["net"])
        self.assertEqual(events[1]["uncertain"],1)
        self.assertIsNone(events[1]["marketValue"])

    def test_previous_snapshot_survives_abort_or_regression(self):
        self.publish()
        previous=h.query()["totals"]
        with a.connect(True) as db:
            with self.assertRaises(ValueError):
                a.build(db,self.days[1:],self.days[-1])
            with self.assertRaises(sync.Paused):
                a.build(db,self.days,self.days[-1],Mock(side_effect=sync.Paused))
            a.put(db,"day:"+self.days[-1],b"damaged")
            db.rollback()
        self.assertEqual(h.query()["totals"],previous)
        with a.connect(True) as db:
            a.put(db,"day:"+self.days[-1],b"damaged")
            db.commit()
        self.assertEqual(a.verify(),"invalid")

    def test_valid_compression_and_row_count_do_not_hide_a_broken_link(self):
        self.publish()
        self.assertEqual(a.verify(),"ok")
        with a.connect(True) as db:
            key="day:"+self.days[-1]
            raw=bytearray(a.get(db,key,True))
            row=list(a.DAILY.unpack_from(raw))
            row[-2]+=300
            a.DAILY.pack_into(raw,0,*row)
            a.put(db,key,bytes(raw))
            db.commit()
        self.assertEqual(a.verify(),"invalid")

    def test_unknown_price_reset_suppresses_the_paired_deltas(self):
        with a.connect(True) as db:
            data=b"".join(a.BAR.pack(int(d.replace("-","")),2000 if i<8 else 1000,2500,1250 if i<8 else 2500)
                          for i,d in enumerate(self.days))
            a.put(db,"px:510500",data)
            a.put(db,"sh:"+self.days[7],{"510500":21200})
            db.commit()
        self.publish()
        series=h.query("510500")["series"]
        self.assertEqual([r["net"] for r in series[6:8]],[None,None])
        self.assertEqual([r["amount"] for r in series[6:8]],[2500,2500])

    def test_paired_dates_accept_a_known_split_on_the_base_date(self):
        with a.connect(True) as db:
            a.put(db,"px:510500",b"".join(a.BAR.pack(int(d.replace("-","")),2000 if i<8 else 1000,2500,1250 if i<8 else 2500)
                                        for i,d in enumerate(self.days)))
            for i,day in enumerate(self.days[7:],7):
                a.put(db,"sh:"+day,{"510500":2*(10000+i*100)})
            a.put(db,"split:2026",{"510500":{self.days[7]:2}})
            db.commit()
        self.publish()
        q=h.query("510500")
        self.assertEqual(q["totals"]["adjusted"],1)
        self.assertEqual(q["series"][6]["multiple"],2)
        self.assertEqual([x["marketValue"] for x in q["series"][6:8]],[21400,21600])
        self.assertEqual([x["net"] for x in q["series"]],[200]*23)

    def test_sync_fills_holes_only_and_does_not_shorten_the_date_range(self):
        self.publish()
        with a.connect(True) as db,patch.object(a,"read_report",return_value={"510500":10300})as download:
            db.execute("DELETE FROM etf WHERE k=?",("sh:"+self.days[3],))
            db.commit()
            with patch.object(a,"read_bars")as prices:
                feed=Mock(received={})
                dates=sync.shares(feed,db,self.days)
                sync.prices(feed,db,dates,self.days[-1])
                self.assertEqual(dates,self.days)
                download.assert_called_once_with(feed,"sh",self.days[3])
                prices.assert_not_called()

    def test_incremental_price_batches_begin_on_the_first_absent_session(self):
        feed=Mock(received={})
        with a.connect(True) as db:
            for k in self.fake:
                a.put(db,"px:"+k,a.get(db,"px:"+k,True)[:-2*a.BAR.size])
            db.commit()
            quotes = {k:{d:(1000,12000,12000) for d in self.days[-2:]} for k in self.fake}
            with patch.object(a,"dated_quotes",return_value=quotes)as recent,patch.object(sync,"progress"):
                sync.prices(feed,db,self.days,self.days[-1])
            recent.assert_called_once_with(feed,tuple(sorted(self.fake)),self.days[-2],self.days[-1])
            self.assertEqual(len(a.get(db,"px:159516",True)),a.BAR.size*len(self.days))

    def test_busy_optional_provider_is_not_retried_for_every_symbol(self):
        request=Mock(side_effect=HTTPError("https://example.org",429,"quota",{},None))
        with a.connect(True) as db,patch.object(sync,"progress"):
            sync.receive(Mock(received={}),db,list(range(70)),"测试",request,Mock(),workers=1,optional=True)
            request.assert_called_once()

    def test_missing_latest_close_falls_back_only_for_unavailable_funds(self):
        feed=Mock(received={})
        with a.connect(True) as db:
            for k in self.fake:
                a.put(db,"px:"+k,a.get(db,"px:"+k,True)[:-a.BAR.size])
            db.commit()
            closing={"510500":a.BAR.pack(20260124,2000,18000,9000)}
            other={"159516":{self.days[-1]:(1000,18000,18000)}}
            with patch.object(a,"close_batches",return_value=[closing]), \
                    patch.object(a,"dated_quotes",return_value=other)as fallback:
                sync.prices(feed,db,self.days,self.days[-1])
                fallback.assert_called_once_with(feed,("159516",),self.days[-1],self.days[-1])
            stats=a.build(db,self.days,self.days[-1])
            self.assertEqual(stats["quality"][self.days[-1]]["estimated"],2)
            self.assertEqual(a.BAR.unpack_from(a.get(db,"px:159516",True),-a.BAR.size)[-1],18000)

    def test_new_install_publishes_both_markets_and_resumes_the_latest_report(self):
        dates=self.days[:4]
        feed=Mock(received={})
        clock={"released":False}
        def report(url,*_):
            if url.startswith(a.SZ_DAY):
                return workbook(*[(d,"159516","ETF",30000-j*100) for j,d in enumerate(dates)])
            if url.startswith(a.etf_monitor.SH_DAY):
                d=url.split("=")[-1]
                if d==dates[-1] and not clock["released"]:
                    return bulletin()
                return bulletin((d,"510500",f"1.0{dates.index(d)}"))
            raise AssertionError(url)
        def bars(_feed,code):
            qty=500 if code=="510500" else 1000
            return b"".join(a.BAR.pack(int(d.replace("-","")),1000000//qty,1000,qty) for d in dates)
        feed.get.side_effect=report
        with patch.object(paths,"LOCAL",self.folder/"fresh"),patch.object(sync.breadth_source,"Feed",return_value=feed), \
                patch.object(a,"calendar",return_value=dates),patch.object(a,"read_splits",return_value={}), \
                patch.object(a,"read_bars",side_effect=bars)as get_bars,patch.dict(sync.STATE,{"running":True,"error":""}):
            self.assertFalse(sync.status()["ready"])
            sync.synchronize("all")
            self.assertEqual(sync.STATE["error"],"")
            self.assertEqual(sync.status()["end"],dates[-2])
            self.assertEqual(sync.status()["latest"],dates[-1])
            self.assertEqual(h.query()["totals"]["net"],200)
            self.assertEqual(get_bars.call_count,2)
            feed.get.reset_mock()
            clock["released"]=True
            sync.synchronize("all")
            self.assertEqual(sync.status()["end"],dates[-1])
            self.assertEqual(h.query()["totals"]["net"],300)
            self.assertEqual(get_bars.call_count,2)
            self.assertEqual(feed.get.call_count,1)
            feed.get.reset_mock()
            sync.synchronize("all")
            self.assertEqual(sync.STATE["stage"],"已核对")
            feed.get.assert_not_called()

    def test_daily_waits_for_the_second_exchange_and_does_not_repeat_saved_data(self):
        old = self.publish()
        day = "2026-01-25"
        feed = Mock(received={})
        with a.connect(True) as db:
            a.put(db,"sh:"+day,{"510500":12400})
            for k,price,volume in (("159516",1000,1000),("510500",2000,500)):
                a.put(db,"px:"+k,a.get(db,"px:"+k,True)+a.BAR.pack(20260125,price,1000,volume))
            db.commit()
        with patch.object(sync.breadth_source,"Feed",return_value=feed), \
                patch.object(a,"calendar",return_value=self.days+[day]), \
                patch.object(a,"read_report",side_effect=[{},{"159516":27700}])as get, \
                patch.object(a,"read_splits",return_value={})as get_splits, \
                patch.dict(sync.STATE,{"running":True,"error":""}):
            sync.synchronize("daily")
            pending = sync.status()
            self.assertEqual(pending["job"]["stage"],"等份额披露")
            self.assertEqual(pending["disclosed"],{"sh":day,"sz":self.days[-1]})
            self.assertEqual(pending["end"],old["end"])
            self.assertEqual(pending["updated"],old["updated"])
            get.assert_called_once_with(feed,"sz",day)
            get_splits.assert_not_called()
            sync.synchronize("daily")
            final = sync.status()
            self.assertEqual(final["job"]["error"],"")
            self.assertEqual(final["end"],day)
            self.assertEqual(final["baseline"],old["baseline"])
            self.assertEqual(final["disclosed"],{"sh":day,"sz":day})
            self.assertEqual(h.query(start=day,end=day)["totals"]["net"],200)
            self.assertEqual(get.call_count,2)
            sync.synchronize("daily")
            self.assertEqual(sync.STATE["stage"],"已核对")
            self.assertEqual(get.call_count,2)
            feed.get.assert_not_called()

    def test_daily_does_not_bootstrap_extend_back_or_cross_changes_in_the_calendar(self):
        info = self.publish()
        dates = self.days+[f"2026-01-{i}" for i in range(25,31)]
        self.assertEqual(sync.daily_window({},dates),[])
        self.assertEqual(sync.daily_window(info,["2025-12-31"]+self.days),self.days)
        self.assertEqual(sync.daily_window(info,dates[:-1]),dates[:-1])
        self.assertEqual(sync.daily_window(info,dates),[])
        self.assertEqual(sync.daily_window(info,dates[1:]),[])
        self.assertEqual(sync.daily_window(info,dates[:5]+dates[6:-1]),[])
        with patch.object(a,"calendar",return_value=dates),patch.object(sync,"shares")as shares, \
                patch.dict(sync.STATE,{"running":True,"error":""}):
            sync.synchronize("daily")
            shares.assert_not_called()
            self.assertEqual(sync.STATE["stage"],"请手动更新")
            self.assertEqual(sync.status()["end"],info["end"])

    def test_daily_checks_are_bounded_across_tabs_pause_and_manual_updates(self):
        self.addCleanup(sync.STOP.clear)
        with patch.dict(sync.STATE,{"running":False}),patch.object(sync.threading,"Thread")as t, \
                patch.object(sync,"_next_daily",0),patch.object(sync.time,"monotonic",return_value=10)as tick:
            def daily():
                return sync.control({"action":"daily"})["job"]
            with self.assertRaises(ValueError):
                sync.control({"action":"daily","span":"all"})
            with patch.object(paths,"LOCAL",self.folder/"fresh"):
                self.assertFalse(daily()["running"])
            t.assert_not_called()
            self.assertEqual(daily()["span"],"daily")
            daily()
            sync.STATE["running"]=False
            tick.return_value=909
            self.assertFalse(daily()["running"])
            self.assertEqual(t.call_count,1)
            tick.return_value=910
            self.assertTrue(daily()["running"])
            self.assertEqual(t.call_count,2)
            sync.control({"action":"pause"})
            sync.STATE["running"]=False
            tick.return_value=1900
            self.assertFalse(daily()["running"])
            sync.control({"action":"sync","span":"3"})
            self.assertEqual(t.call_count,3)
            self.assertFalse(sync.STOP.is_set())

    def test_start_is_single_flight_and_pause_has_no_delete_path(self):
        self.addCleanup(sync.STOP.clear)
        with patch.dict(sync.STATE,{"running":False}),patch.object(sync.threading,"Thread")as t:
            for payload in ({"action":"wipe"},{"action":"sync","span":"9"},{"action":"sync","url":"x"}):
                with self.assertRaises(ValueError):
                    sync.control(payload)
            sync.control({"action":"sync","span":"3"})
            sync.control({"action":"sync","span":"1"})
            t.return_value.start.assert_called_once()
            sync.control({"action":"pause"})
            with self.assertRaises(sync.Paused):
                sync.check()
        self.assertTrue(a.location().is_file())
