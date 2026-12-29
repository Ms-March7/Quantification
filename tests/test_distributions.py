import datetime as dt
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from research import distributions as actions
from research import tape
from research.market import parse
from research.quotes import CN


class DistributionTests(unittest.TestCase):
    def setUp(self):
        self.cash=dict(SECURITY_CODE="600519",EX_DIVIDEND_DATE="2026-12-18 00:00:00",
            EQUITY_RECORD_DATE="2026-12-17",NOTICE_DATE="2026-12-12",REPORT_DATE="2026-09-30",
            PRETAX_BONUS_RMB=256,ASSIGN_PROGRESS="实施分配")
        self.raw=[["2026-12-17",100,100,110,99,101,254,260,None],
                  ["2026-12-18",80,84,86,79,80,202,168,None]]
        self.event=actions.event_of(self.cash)

    def test_only_implemented_valid_plans(self):
        e=self.event
        self.assertEqual((e["kind"],e["record"],e["text"]),("息","2026-12-17","10派256元"))
        transfer=actions.event_of(dict(self.cash,IT_RATIO=4,BONUS_IT_RATIO=4,PRETAX_BONUS_RMB=10))
        self.assertEqual((transfer["kind"],transfer["text"]),("权","10转4股派10元"))
        for edit in (dict(EX_DIVIDEND_DATE=None),dict(PRETAX_BONUS_RMB=-1),dict(ASSIGN_PROGRESS="预案"),
                     dict(PRETAX_BONUS_RMB=float("nan")),dict(EQUITY_RECORD_DATE="2026-12-19"),
                     dict(PRETAX_BONUS_RMB=0),dict(NOTICE_DATE="2026-12-19"),dict(BONUS_IT_RATIO=3)):
            self.assertIsNone(actions.event_of(dict(self.cash,**edit)))

    def test_same_date_distinct_reporting_periods_and_duplicate(self):
        event=dict(self.cash,PRETAX_BONUS_RMB=3.1,REPORT_DATE="2025-12-31")
        new=dict(self.cash,PRETAX_BONUS_RMB=12.5,REPORT_DATE="2026-03-31")
        response=dict(success=True,result=dict(count=3,pages=1,data=[event,new,event]))
        with patch.object(actions,"fetch",return_value=json.dumps(response).encode()):
            result=actions.query(["600519"],"2026-12-25")["600519"]
        self.assertEqual(len(result),1)
        self.assertEqual(result[0]["text"],"2025-12  10派3.1元 / 2026-03  10派12.5元")
        response["result"]["data"][2]=dict(event,PRETAX_BONUS_RMB=31)
        with patch.object(actions,"fetch",return_value=json.dumps(response).encode()):
            with self.assertRaises(ValueError):
                actions.query(["600519"],"2026-12-25")

    def test_missing_date_and_rights_issue(self):
        page="""<tr><td>2022-12-21</td><td>0 0 219.1 实施 2022-12-27 2022-12-26 -- 查看</td></tr>
              <tr><td>2022-01-14</td><td>1.5 14.43 10648400000 2022-01-27 2022-01-18 2022-01-19
              00:00:00 2022-01-25 2022-02-15 查看</td></tr>"""
        with patch.object(actions,"fetch",return_value=page.encode("gb18030")):
            events=actions.supplements("600519",{"2022-12-27","2022-01-27"})
            self.assertEqual([e["kind"] for e in events],["息","权"])
            self.assertEqual(len(actions.supplements("600519",{"2022-12-27"})),1)
            self.assertEqual(actions.supplements("600519",{"2024-03-04"}),[])

    def test_suspension_and_unsupported_gaps(self):
        raw=[("2026-12-17",100,99),("2026-12-21",90,74.4),("2026-12-22",84,88)]
        events=actions.align_dates(raw,[self.event])
        self.assertEqual(events[0],dict(self.event,at="2026-12-21",previousClose=100,reference=74.4))
        self.assertEqual([e["kind"] for e in events],["息","参"])
        self.assertNotIn("at",self.event)
        same=actions.align_dates([(d,c,100) for d,c,p in raw[:2]],[self.event])
        self.assertEqual(same[0]["kind"],"息")

    def test_raw_reference_and_distribution_are_independent_even_when_days_overlap(self):
        ex="2026-08-07"
        event=dict(self.event,date=ex,text="10派12.3852元")
        bars=[("2026-08-06",42.60,43.11),(ex,40,41.38)]
        result=actions.align_dates(bars,[event])
        self.assertEqual(result,[dict(event,previousClose=42.60,reference=41.38)])
        self.assertNotIn("reference",event)
        both=actions.align_dates([bars[0],("2026-08-10",40,41.38)],
                                 [event,dict(event,date="2026-08-09")])
        self.assertTrue(all(e["combined"] and e["at"]=="2026-08-10" for e in both))
        self.assertNotIn("previousClose",actions.align_dates([bars[1]],[event])[0])
        self.assertEqual(actions.align_dates([bars[0],(ex,40,None)],[]),[])

    def test_small_index_round_trip_without_online_queries(self):
        with tempfile.TemporaryDirectory() as folder, \
            patch.object(actions,"FILE",Path(folder)/"actions.json.gz"), \
            patch.object(actions,"membership",return_value={"600519":"茅台"}), \
            patch.object(actions,"fill_gaps",return_value=True), \
            patch.object(actions,"query",return_value={"600519":[self.event]}) as source:
            actions.collect()
            actions.collect()
            self.assertEqual(actions.calendar("600519"),[self.event])
            source.assert_called_once()
            self.assertEqual(len(list(Path(folder).iterdir())),1)
            actions._load.cache_clear()

    def test_index_follows_committed_close_and_preserves_last_complete_snapshot_on_failure(self):
        with tempfile.TemporaryDirectory() as folder, \
             patch.object(actions,"FILE",Path(folder)/"actions.json.gz"), \
             patch.object(actions,"membership",return_value={"600519":"示例"}), \
             patch.object(actions,"history_end",return_value="2026-12-25") as end, \
             patch.object(actions,"fill_gaps",return_value=True) as check, \
             patch.object(actions,"query",return_value={"600519":[self.event]}) as source:
            self.addCleanup(actions._load.cache_clear)
            actions.collect()
            previous=actions.FILE.read_bytes()
            end.return_value="2026-12-29"
            self.assertFalse(actions.coverage(end.return_value)["ready"])
            for updates in ({}, {"600519":[self.event]}, {"600519":[dict(self.event,date="2026-12-30")]}):
                source.return_value=updates
                with self.assertRaises(ValueError):
                    actions.collect()
                self.assertEqual(actions.FILE.read_bytes(),previous)
            source.return_value={"600519":[dict(self.event,date="2026-12-28")]}
            synced=actions.collect()
            source.assert_called_with(["600519"],"2026-12-29","2026-12-26")
            check.assert_called_with(synced["stocks"],"2026-12-29")
            self.assertEqual([e["date"] for e in synced["stocks"]["600519"]],["2026-12-18","2026-12-28"])
            self.assertEqual(actions.coverage("2026-12-29"),dict(asof="2026-12-29",count=2,ready=True))
            previous=actions.FILE.read_bytes()
            end.side_effect=["2026-12-30","2026-12-31"]
            source.return_value={"600519":[]}
            with self.assertRaisesRegex(ValueError,"已更新"):
                actions.collect()
            self.assertEqual(actions.FILE.read_bytes(),previous)
            self.assertEqual(len(list(Path(folder).iterdir())),1)

    def test_unexplained_reference_does_not_mark_the_distribution_index_complete(self):
        with patch.object(actions,"DB") as db,patch.object(actions,"connect"), \
             patch.object(actions,"get",return_value=self.raw),patch.object(actions.time,"sleep"), \
             patch.object(actions,"supplements",return_value=[]):
            db.is_file.return_value=True
            self.assertFalse(actions.fill_gaps({"600519":[]},"2026-12-18"))
            self.assertTrue(actions.fill_gaps({"600519":[self.event]},"2026-12-18"))

    def test_three_price_bases_and_invariant_volume_and_amount(self):
        with patch.object(tape,"prices",return_value=(self.raw,"本地日线","")), \
             patch.object(tape,"calendar",return_value=[self.event]):
            for basis,expected in [("raw",[100,84]),("qfq",[80,84]),("hfq",[100,105])]:
                chart=tape.request("sh600519","day",basis)
                self.assertEqual([r["c"] for r in chart["rows"]],expected)
                self.assertAlmostEqual(chart["rows"][1]["change"],84/self.raw[1][5]-1)
                self.assertEqual(chart["rows"][1]["v"],202)
                self.assertEqual(chart["rows"][1]["a"],1680000)
                for period in ("week","month"):
                    item=tape.request("sh600519",period,basis)["rows"][-1]
                    self.assertEqual([item["v"],item["a"],item["c"]],[456,4280000,expected[-1]])
                    self.assertEqual(item["events"],[dict(self.event,previousClose=100,reference=80)])
                    self.assertAlmostEqual(item["change"],100/self.raw[0][5]*84/self.raw[1][5]-1)
        self.assertEqual(self.raw[-1][2],84)

    def test_periods_include_full_week_and_preserve_amount_gaps(self):
        rows=[dict(time="2026-12-18",o=100,c=105,h=110,l=99,v=254,a=None,events=[self.event]),
              dict(time="2026-12-21",o=104,c=103,h=106,l=98,v=100,a=1e5),
              dict(time="2026-12-22",o=98,c=107,h=111,l=97,v=150,a=2e5)]
        week=tape.aggregate(rows,"week")
        self.assertEqual(len(week),2)
        self.assertEqual(week[1]["a"],3e5)
        month=tape.aggregate(rows,"month")[0]
        self.assertEqual([month[a] for a in ("o","c","h","l","v","a")],[100,107,111,97,504,None])
        self.assertEqual(month["events"][0]["date"],"2026-12-18")
        self.assertEqual(month["time"],"2026-12-22")

    def test_intraday_day_bar_requires_aligned_book(self):
        q=dict(quote_at="2026-12-21T10:23:00+08:00",open=85,high=87,low=82,last=83,prev=84,
               amount=840000,volume=100)
        for edit in ({"quote_at":"2026-12-20T15:01:00+08:00"},{"volume":500},{"high":80}):
            self.assertIsNone(tape.quote_bar(dict(q,**edit),"2026-12-21"))
        with patch.object(tape,"history",return_value=(self.raw,"本地日线","")), \
             patch.object(tape,"now",return_value=dt.datetime(2026,12,21,10,23,tzinfo=CN)), \
             patch.object(tape,"snapshot",return_value={"books":[q]}):
            rows,_,_=tape.prices("sh600519")
            self.assertEqual(rows[-1],["2026-12-21",85,83,87,82,84,100,84,None])
            self.assertEqual(len(self.raw),2)

    def test_incremental_date_range_and_offline_fallback(self):
        static=dict(asof="2026-12-18",stocks={"600519":[self.event]})
        with patch.object(actions,"index",return_value=static),patch.object(actions,"online",return_value=[]) as network:
            self.assertEqual(actions.calendar("600519","2026-12-17"),[])
            self.assertEqual(actions.calendar("600519","2026-12-18"),[self.event])
            network.assert_not_called()
            self.assertEqual(actions.calendar("600519","2026-12-21"),[self.event])
            network.assert_called_once_with("600519","2026-12-21","2026-12-19")
        with patch.object(tape,"prices",return_value=(self.raw,"本地日线","")), \
             patch.object(tape,"calendar",side_effect=OSError("offline")), \
             patch.object(tape,"local_events",return_value=([],False)):
            chart=tape.request("sh600519","day","qfq")
            self.assertTrue(chart["actionIssue"])
            self.assertEqual(chart["rows"][0]["c"],80)
            self.assertEqual(chart["rows"][1]["events"][0]["kind"],"参")

    def test_unavailable_update_can_recover_after_a_refresh(self):
        rows=[self.raw[-1],["2026-12-21",85,88,91,82,84,123,105,None]]
        tape._fresh.cache_clear()
        self.addCleanup(tape._fresh.cache_clear)
        with patch.object(tape,"_local",return_value=self.raw), \
             patch.object(tape,"download",side_effect=[OSError("offline"),("sample",rows)]) as net:
            earlier,_,warning=tape.history("600519","2026-12-21",1)
            self.assertEqual(earlier,self.raw)
            self.assertTrue(warning)
            now,_,warning=tape.history("600519","2026-12-21",1)
            self.assertEqual(now[-1],rows[-1])
            self.assertEqual(now[:2],earlier)
            self.assertEqual(warning,"")
            tape.history("600519","2026-12-21",1)
            self.assertEqual(net.call_count,2)

    def test_fund_reference_price_three_digits(self):
        record=["2026-12-21",4.154,4.159,-.024,"-0.57%",4.141,4.175,1000,41.59,"7.49%"]
        data=json.dumps([dict(code="cn_510300",status=0,hq=[record])]).encode()
        self.assertEqual(parse(data,"cn_510300")[0][5],4.183)
