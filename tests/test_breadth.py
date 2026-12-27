"""Offline two-market acceptance checks. Never use the user's current market database."""
import datetime as dt
import json
import math
import sqlite3
import tempfile
import unittest
import urllib.error
import zlib
from collections import Counter
from types import SimpleNamespace
from contextlib import closing
from pathlib import Path
from unittest.mock import Mock, patch

from research import breadth as lab, breadth_facts as facts, breadth_filings as filings
from research import breadth_risk as risk, breadth_store as cache, breadth_source as src
from research import breadth_sync as sync, breadth_trading as trade, factor_lab, paths, preferences
from research import price_volume, quotes, sina_daily as sina, valuation
from tests.test_blend import fixture


def calendar():
    days = {}
    day = dt.date(2025, 1, 6)
    while len(days)<133:
        if day.weekday()<5:
            days[day.isoformat()] = 100+len(days)/5
        day += dt.timedelta(days=1)
    signals = [list(days)[i] for i in (65,86,107,132)]
    return dict(days=days,signals=signals,through=signals[-1])


def bars(cal, n=1, hk=False):
    rows = []
    last = 10.
    for i,d in enumerate(cal["days"]):
        close = round(10+i*n/1000,3)
        volume = 100000+i*5+n
        rows.append([d,last,close,max(last,close),min(last,close),last,volume,
                     0 if hk else close*volume/100,None if hk else n/10])
        last = close
    return rows


def packet(region, count=27):
    cal = calendar()
    latest = cal["through"]
    hk = region=="hk"
    members,prior,caps = {},{},{}
    stats = dict(region=region,version=cache.VERSION,through=latest,total=count,signals=cal["signals"],
                 checked=latest,ready=False,counts={"p":count+1})
    for i in range(count+1):
        code = str((10000 if hk else 600000)+i)
        info = ["样本"+code,"HK" if hk else "SH",200 if hk else 100,""]
        if not i:
            prior[code] = info
        else:
            members[code] = info
    with closing(cache.connect(region,True)) as db,db:
        hist = dict(archive=prior,listed={})
        if not hk:
            members["600001"][0] = "*ST样本"
        else:
            hist["listed"]["10001"] = latest
        cache.save(db,"calendar",cal)
        cache.save(db,"members",members)
        cache.save(db,"history",hist)
        signals=cal["signals"]
        win = cache.windows(cal)
        for i,k in enumerate(prior|members):
            rows = bars(cal,i+1,hk)
            if not i:
                rows = [x for x in rows if x[0]<latest]
            cache.put(db,"p"+k,cache.pack_stock(rows,cal,win))
            end,notice = "2024-12-31","2025-03-26"
            if hk:
                r = dict(end=end,notice=notice,kind="年报",path="/example.pdf",values={"debt":.25})
                cache.save(db,"f"+k,[r])
                cache.save(db,"b"+k,[None if i==5 else 1+i/10]*len(signals))
                cache.save(db,"e"+k,[8+i]*len(signals))
            else:
                amounts = {d:[c,c*1000] for d,_,c,*_ in rows if d in signals}
                if i==2:
                    amounts.pop(signals[0])
                report = dict(end=end,notice=notice,updated=notice)
                caps[k] = dict(caps=amounts,balance=[dict(report,book=2000+i*60,liabilities=20,assets=100)],
                               flows=[dict(report,profit=200)])
        facts.write_facts(db,caps if not hk else {},dict(region=region,through=latest))
        facts.publish(db,stats,cal,members,lambda _:None)
    return cal


class TempStore(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name).resolve()
        for item in (patch.object(paths,"LOCAL",base),patch.object(cache,"LOCAL",base),
                     patch.object(cache,"FILES",{m:base/("breadth_"+m+".sqlite3") for m in ("cn","hk")})):
            item.start()
            self.addCleanup(item.stop)
        lab.loaded.cache_clear()
        self.addCleanup(lab.loaded.cache_clear)


class MarketTests(TempStore):
    def test_rosters_rankings_and_same_sample_portfolios(self):
        for region in ("cn","hk"):
            cal = packet(region)
            p = dict(pool=region,weights={"pb":35,"mom60":65},slots=3)
            with patch.object(src.Feed,"get",side_effect=AssertionError("no network")):
                preview = lab.run(dict(p,view="screen"))
                self.assertNotIn("summary",preview)
                r = lab.run(p)
                self.assertEqual(preview["snapshot"],r["snapshot"])
                self.assertEqual(r["effective"],3)
                self.assertEqual(r["snapshot"]["total"],27)
                self.assertEqual(r["snapshot"]["n"],26)
                self.assertEqual(r["periods"][0]["total"],27)
                self.assertTrue(r["control"] and r["fundamental"] and r["stress"])
                self.assertEqual(r["diagnostics"]["blend"]["months"],3)
                self.assertEqual(r["periods"][0]["next"],list(cal["days"])[66])
                self.assertEqual(r["periods"][-1]["date"],cal["signals"][-2])
                self.assertGreater(len(r["open"])+len(r["trades"]),0)
                for fill in r["open"]+r["trades"]:
                    self.assertLess(fill["signal"],fill["entry"])
                    self.assertEqual(fill["units"]%(200 if region=="hk" else 100),0)
                first = r["periods"][0]
                archive = "10000" if region=="hk" else "600000"
                self.assertIn(archive,first["ranking"])
                self.assertNotIn(archive,{x["code"] for x in r["snapshot"]["rows"]})
                if region=="cn":
                    self.assertIn("600001",first["ranking"])
                    self.assertNotIn("600002",first["ranking"])
                    self.assertEqual(r["snapshot"]["reasons"],{"风险警示或退市整理":1})
                else:
                    self.assertNotIn("10001",first["ranking"])
                    self.assertNotIn("10005",first["ranking"])
                    self.assertEqual(r["snapshot"]["reasons"],{"缺当日估值":1})
                on = dict(p,on=first["date"])
                month = lab.run(on)["snapshot"]
                self.assertEqual(first["ranking"],[x["code"] for x in month["rows"]])
                self.assertEqual(first["codes"],[x["code"] for x in month["rows"] if x["picked"]])
                k = first["codes"][0]
                detail = lab.run(dict(on,code=k))["detail"]
                exported = lab.run(dict(on,view="inputs"))["inputs"][k]
                for col in ("board","unit","meanAmount","sources"):
                    self.assertEqual(exported[col],detail[col])
                self.assertNotIn("NaN",json.dumps(r,allow_nan=False))
        self.assertEqual(cache.verify(),{"cn":"ok","hk":"ok"})

    def test_liquidity_default_is_visible_and_zero_is_respected(self):
        cal=calendar()
        defaults=lab.info('hk')["defaults"]
        self.assertEqual(defaults["liquidity"],defaults["capital"]/defaults["slots"]/.05/10000)
        self.assertEqual(lab.info('cn')["defaults"]["liquidity"],0)
        p=lab.parse({"pool":"hk","liquidity":0},cal)[0]
        self.assertEqual(p["liquidity"],0)
        m=["样本","HK",100,""]
        self.assertEqual(lab.eligibility("00010",5,19,m,defaults,False,True,lot=True),"成交规模不足")
        self.assertEqual(lab.eligibility("00010",5,2000,m,defaults,False,True),"缺历史手数")
        self.assertFalse(lab.eligibility("00010",5,19,m,p,False,True))

    def test_early_missing_inputs_keep_cash_until_first_available_period(self):
        cal=packet("hk")
        with closing(cache.connect("hk",True)) as db,db:
            codes=list(cache.read(db,"members"))
            for k in codes:
                values=cache.read(db,"b"+k)
                values[0]=None
                cache.save(db,"b"+k,values)
        r=lab.run(dict(pool="hk",weights={"pb":1},slots=3))
        self.assertEqual(r["first"],cal["signals"][1])
        self.assertEqual(r["summary"]["start"],cal["signals"][0])
        self.assertEqual(r["curve"][0][0],cal["signals"][0])
        self.assertTrue(all(x[1]==1 and x[5]==0 for x in r["curve"] if x[0]<=r["first"]))
        self.assertGreater(r["summary"]["benchmark"]["total"],0)

    def test_not_enough_or_no_trading_never_relaxes_filters(self):
        packet("hk")
        tied=lab.run(dict(pool="hk",weights={"pb":50,"mom60":50}))
        self.assertTrue(tied["snapshot"]["flat"])
        self.assertFalse(tied["snapshot"]["valid"])
        self.assertIsNone(tied["summary"])
        p=dict(pool="hk",weights={"pb":1},coverage=100)
        r = lab.run(p)
        self.assertFalse(r["snapshot"]["valid"])
        self.assertFalse(any(x["picked"] for x in r["snapshot"]["rows"]))
        self.assertIsNone(r["summary"])
        filtered=lab.run(dict(p,liquidity=1000000))
        self.assertEqual(filtered["snapshot"]["n"],0)
        snap=filtered["snapshot"]
        self.assertEqual(snap["reasons"],{"成交规模不足":27})
        self.assertEqual(snap["eligible"],0)
        self.assertEqual(sum("pb" in row["raw"] for row in snap["excluded"]),26)
        self.assertTrue(all(not row["points"] and "rank" not in row for row in snap["excluded"]))
        self.assertEqual(snap,lab.run(dict(p,liquidity=1000000,view="screen"))["snapshot"])
        self.assertIsNone(filtered["summary"])
        self.assertEqual(lab.run(dict(p,board="GEM"))["snapshot"]["total"],0)

    def test_indexing_or_cleaning_one_market_does_not_delete_the_other(self):
        self.assertEqual(cache.verify(),{})
        updates=sync.Updates()
        self.assertFalse(updates.state("cn")["ready"])
        with self.assertRaises(ValueError):
            lab.run({"pool":"cn"})
        self.assertFalse(cache.FILES["cn"].exists())
        for obj in ({},{"pool":"../","action":"clear"},{"pool":"cn","action":"clear","file":"other"}):
            with self.assertRaises(ValueError):
                updates.control(obj)
        packet("hk")
        packet("cn")
        with closing(cache.connect("hk",True,pending=True)) as db,db:
            cache.save(db,"status",dict(stage="prices",ready=False,totalSteps=10,done=3))
        state=updates.state("hk")
        self.assertTrue(state["ready"] and state["partial"])
        self.assertEqual(state["progress"],30)
        with patch("research.storage.check_space",side_effect=RuntimeError("disk full")):
            updates.control({"pool":"hk","action":"clear"})
        self.assertTrue(cache.FILES["cn"].exists())
        self.assertFalse(cache.FILES["hk"].exists() or cache.location("hk",True).exists())
        with closing(cache.connect("cn",True)) as db,db:
            cache.put(db,"p600002",b"truncated")
        self.assertEqual(cache.verify()["cn"],"invalid")

    def test_locked_stage_preserves_live_screen_without_corruption_warning(self):
        packet("cn")
        updates = sync.Updates()
        with closing(cache.connect("cn",True,pending=True)) as db:
            db.execute("BEGIN EXCLUSIVE")
            try:
                state = updates.state("cn")
                self.assertTrue(state["ready"] and state["busy"] and state["external"])
                self.assertFalse(state["invalid"] or state["error"])
                self.assertIn("写入",state["label"])
                updates.running = "cn"
                state = updates.state("cn")
                self.assertTrue(state["ready"] and state["running"])
                self.assertFalse(state["external"] or state["error"])
            finally:
                updates.running = None
                db.rollback()
        self.assertFalse(updates.state("cn")["busy"])

    def test_damaged_header_still_allows_an_explicit_scoped_cleanup(self):
        packet("cn")
        packet("hk")
        with closing(cache.connect("cn",True)) as db,db:
            cache.put(db,"status",b"damaged")
        updates=sync.Updates()
        state=updates.state("cn")
        self.assertFalse(state["ready"])
        self.assertTrue(state["invalid"] and state["error"])
        self.assertTrue(cache.FILES["cn"].exists())
        cleaned=updates.control({"pool":"cn","action":"clear"})
        self.assertFalse(cleaned["invalid"])
        self.assertEqual(cleaned["size"],0)
        self.assertTrue(updates.state("hk")["ready"])

    def test_command_line_and_web_cannot_overwrite_one_another(self):
        updates=sync.Updates()
        self.assertFalse(cache.writing("hk"))
        self.assertFalse(any(cache.LOCAL.iterdir()))
        with cache.writer("hk"):
            self.assertTrue(cache.writing("hk"))
            self.assertFalse(cache.writing("cn"))
            state=updates.state("hk")
            self.assertTrue(state["external"] and state["busy"])
            self.assertFalse(state["running"])
            for action in ("sync","clear"):
                with self.assertRaisesRegex(ValueError,"其他进程"):
                    updates.control(dict(pool="hk",action=action))
            with self.assertRaisesRegex(RuntimeError,"其他进程"):
                with cache.writer("hk"):
                    self.fail("two active writers")
        self.assertFalse(cache.writing("hk"))
        with cache.writer("hk"):
            self.assertTrue(cache.writing("hk"))
        self.assertEqual(cache.location("hk").with_suffix(".lock").stat().st_size,0)

    def test_update_keeps_prior_results_then_resumes_the_same_dated_snapshot(self):
        original=packet("hk")
        old=cache.meta("hk")
        with closing(cache.connect("hk")) as db:
            members=cache.read(db,"members")
        cal=calendar()
        extra=(dt.date.fromisoformat(cal["through"])+dt.timedelta(days=1)).isoformat()
        cal["through"]=extra
        cal["days"][extra]=150
        cal["signals"][-1]=extra
        financial={k:[dict(end="2024-12-31",notice="2025-03-26",values={"debt":.4},
                            kind="年报",path="/example.pdf")] for k in members}
        log=[]
        def progress(part):
            log.append((part.get("stage"),part.get("done")))
        with (patch.object(src,"calendar",return_value=cal) as trading_days,
              patch.object(src,"universe",return_value=dict(date=extra,members=members)) as universe,
              patch.object(filings,"hk_history",return_value={"archive":{},"listed":{}}),
              patch.object(filings,"hk_reports",return_value=financial) as reports,
              patch.object(src,"hk_ratios",return_value=[10]*len(cal["signals"])),
              patch.object(src,"get_bars",return_value=bars(cal,2,True)) as prices,
              patch.object(src.Feed,"get",side_effect=AssertionError("no network"))):
            prices.side_effect=urllib.error.HTTPError("",429,"rate limit",{},None)
            with self.assertRaisesRegex(RuntimeError,"限制访问"):
                sync.run("hk",progress)
            self.assertFalse(cache.writing("hk"))
            self.assertEqual(cache.meta("hk"),old)
            self.assertTrue(sync.Updates().state("hk")["partial"])
            self.assertEqual(cache.meta("hk",True)["through"],extra)
            self.assertEqual(lab.run({"pool":"hk","view":"screen"})["snapshot"]["date"],original["through"])
            prices.side_effect=None
            renewed=sync.run("hk",progress)
            self.assertTrue(renewed["ready"])
            self.assertEqual(renewed["through"],extra)
            self.assertEqual(renewed["errors"],0)
            self.assertFalse(cache.location("hk",True).exists())
            self.assertEqual(cache.verify(),{"hk":"ok"})
            self.assertEqual(lab.run({"pool":"hk","view":"screen"})["snapshot"]["date"],extra)
            trading_days.assert_called_once()
            universe.assert_called_once()
            reports.assert_called_once()
            self.assertEqual(sync.run("hk",progress)["fetched"],renewed["fetched"])
            self.assertEqual(trading_days.call_count,2)
            universe.assert_called_once()
            reports.assert_called_once()
            self.assertFalse(cache.location("hk",True).exists())

    def test_resume_never_refetches_valid_symbols(self):
        cal=calendar()
        members={"600001":[],"600002":[]}
        stats=dict(ready=False,region="cn")
        feed=Mock(received=Counter())
        row=cache.pack_stock(bars(cal),cal,cache.windows(cal))
        with closing(cache.connect("cn",True)) as db,db:
            cache.put(db,"p600001",row)
            with patch.object(sync,"pull",side_effect=[(None,"HTTP 503"),(row,"")]) as pull:
                self.assertTrue(sync.acquire(db,feed,stats,cal,members))
                self.assertEqual([x.args[-1] for x in pull.call_args_list],["p600002","p600002"])
                self.assertEqual(stats["errors"],0)
                self.assertEqual(stats["done"],2)
                self.assertFalse(stats["ready"])
            with patch.object(sync,"pull") as pull:
                self.assertTrue(sync.acquire(db,feed,stats,cal,members))
                pull.assert_not_called()

    def test_explicit_pause_and_server_limits_stop_requests(self):
        cal=calendar()
        stats=dict(ready=False,region="cn")
        with closing(cache.connect("cn",True)) as db,patch.object(sync,"pull") as pull:
            self.assertFalse(sync.acquire(db,Mock(received={}),stats,cal,{"600003":[]},stop=lambda:True))
            pull.assert_not_called()
            self.assertFalse(cache.read(db,"status")["ready"])
        with patch.object(src,"get_bars",side_effect=urllib.error.HTTPError("",429,"slow",{},None)):
            with self.assertRaisesRegex(RuntimeError,"限制访问"):
                sync.pull(None,"cn",cal,None,"p600003")
        with self.assertRaises(ValueError):
            src.Feed().get("https://localhost/private")


class SourceTests(unittest.TestCase):
    def test_market_selection_rejects_cross_market_options(self):
        cal = calendar()
        self.assertEqual(len(lab.info("cn")["metrics"]),25)
        self.assertEqual(len(lab.info("hk")["metrics"]),16)
        self.assertEqual(lab.info("hk")["defaults"]["basis"],"disclosed")
        for region in ("cn","hk"):
            for preset in lab.info(region)["presets"].values():
                lab.parse(dict(pool=region,weights=preset["weights"]),cal)
        invalid=({"pool":"uk"},{"pool":"hk","basis":"strict"},{"pool":"cn","basis":"disclosed"},
                 {"pool":"hk","board":"SZ"},{"pool":"hk","weights":{"impact":5}},
                 {"pool":"cn","weights":{"pb":0}},{"pool":"cn","slots":True},
                 {"pool":"cn","capital":float("inf")},{"pool":"hk","on":"1995-09-01"},
                 {"pool":"cn","view":"inputs"},{"pool":"cn","view":"cached"},
                 {"pool":"cn","code":"600000"},{"pool":"hk","codes":["00700"]},
                 {"pool":"hk","liquidity":-1},{"pool":"cn","coverage":3.5})
        for value in invalid:
            with self.subTest(value=value),self.assertRaises(ValueError):
                lab.parse(value,cal)

    def test_exchange_close_and_partial_day_cutoffs(self):
        stamp=dt.datetime(2026,12,24,13,tzinfo=quotes.CN)
        self.assertEqual(src.through_date("hk",stamp),"2026-12-23")
        self.assertEqual(src.through_date("hk",stamp.replace(hour=14)),"2026-12-24")
        self.assertEqual(src.through_date("cn",stamp.replace(hour=15)),"2026-12-23")
        self.assertEqual(src.through_date("cn",stamp.replace(hour=16)),"2026-12-24")
        self.assertEqual(src.through_date("hk",stamp.replace(day=23,hour=16)),"2026-12-22")

    def test_market_paging_does_not_trust_requested_page_size(self):
        def doc(n,*items):
            return json.dumps(dict(success=True,result=dict(count=n,data=list(items)))).encode()
        feed=Mock()
        feed.get.side_effect=[doc(3,1,2),doc(3,3)]
        self.assertEqual(src.east(feed,"TEST",["X"],""),[1,2,3])
        self.assertIn("pageNumber=2",feed.get.call_args.args[0])
        feed.get.side_effect=[doc(3,1,2),doc(4,3)]
        with self.assertRaises(ValueError):
            src.east(feed,"TEST",["X"],"")

    def test_financial_disclosure_is_point_in_time_and_basis_is_explicit(self):
        item=fixture()
        item["balance"][-1]["updated"]="2024-09-10"
        record=facts.restore_cn(facts.group_cn({"600000":item})["g00"]["600000"])
        keys={"pb","pe","debt"}
        raw,missing,_=lab.finance("cn",record,"2024-08-30",10,keys,"strict")
        self.assertEqual(raw,{"pe":50})
        self.assertEqual(set(missing),{"pb","debt"})
        self.assertTrue(lab.finance("cn",record,"2024-08-30",10,keys,"revised")[2]["later"])
        values,issues,details=lab.finance("cn",record,"2024-08-30",10,keys,"revised",detail=True)
        self.assertEqual(issues,{})
        self.assertEqual(values["pb"],2)
        self.assertTrue(any(x["later"] for x in details["sources"]))
        self.assertEqual(lab.finance("cn",record,"2024-08-30",11,{"pe"},"strict")[1]["pe"],"总市值未核对")

    def test_hk_actual_reports_only_and_no_ratio_backfill(self):
        r = dict(end="2025-06-30",notice="2025-08-27",path="/listedco/listconews/sehk/2025/0827/z.pdf",
                 kind="中报",values={"debt":.32,"roe":.02})
        self.assertIsNone(lab.hk_report([r],"2025-08-27"))
        self.assertIsNone(lab.hk_report([r],"2026-07-01"))
        self.assertEqual(lab.hk_report([r],"2025-08-28"),r)
        raw,reasons,meta=lab.finance("hk",[r],"2025-08-28",12,{"debt","pe","pb","growth"},"disclosed",
                                     {"pb":-3},detail=True)
        self.assertEqual(raw,{"debt":.32})
        self.assertEqual(reasons["pe"],"缺当日估值")
        self.assertEqual(reasons["pb"],"估值分母非正")
        self.assertIn("growth",reasons)
        self.assertEqual(meta["sources"][0]["url"],filings.SITE+r["path"])
        tag=valuation.HK["pb"]
        chart=dict(header=[tag],dimensions=["date","curTagValue"],body=[["2025-08-26",2.3],["2025-08-28",2.5]])
        data=dict(code="00700",chartSelect="近三年",chartInfo=[chart])
        doc=dict(ResultCode=0,Result=[dict(SrcID=51171,DisplayData={"resultData":{"tplData":{"result":data}}})])
        feed=Mock()
        feed.get.return_value=json.dumps(doc).encode()
        self.assertEqual(src.hk_ratios(feed,"00700","pb",["2025-08-27","2025-08-28"]),[None,2.5])
        with self.assertRaises(ValueError):
            src.hk_ratios(feed,"00981","pb",["2025-08-28"])

    def test_temporary_counters_and_rights_cannot_double_count(self):
        for code in ("02900","02999","08551","08591","08600"):
            self.assertTrue(filings.temporary(code,"相同公司"))
        for code in ("02899","03000","08550","08601","00700"):
            self.assertFalse(filings.temporary(code,"相同公司"))
        self.assertTrue(filings.temporary("00001","示例股權"))

    def test_hk_headlines_and_amendments(self):
        for t in ["INTERIM RESULTS FOR THE SIX MONTHS ENDED 30 JUNE 2026","2026 Interim Results"]:
            self.assertTrue(filings.matches(t,"2026-06-30","中报"))
        for t in ["REVISED INTERIM RESULTS 2026","PROFIT WARNING", "2025 INTERIM RESULTS",
                  "ANNUAL RESULTS 2026","Interim results for the period ended 31 March 2026",
                  "CLARIFICATION OF INTERIM RESULTS FOR 30 JUNE 2026"]:
            self.assertFalse(filings.matches(t,"2026-06-30","中报"))
        data={"lang":"E","recordCnt":2,"result":"[]","hasNextRow":True}
        feed=Mock()
        feed.get.return_value=json.dumps(data).encode()
        with self.assertRaises(ValueError):
            list(filings.headlines(feed,dt.date(2026,5,1),dt.date(2026,5,31),13300))

    def test_effective_name_changes_do_not_rewrite_the_past(self):
        self.assertTrue(all(risk.marked(n) for n in ("XD*ST股","＊ＳＴ示例","退市示例","某某退","SST股票")))
        self.assertFalse(risk.marked("普通股份"))
        events=[["2026-04-22","002932","*ST明德"],["2018-07-11","002932","明德生物"],
                ["2026-12-25","002689","远大智能"],["2025-12-02","002689","ST远智"]]
        spans=risk.intervals(events,"2025-11-28","2026-12-25")
        self.assertFalse(risk.warned(spans,"002932","2026-04-21"))
        self.assertTrue(risk.warned(spans,"002932","2026-04-22"))
        self.assertTrue(risk.warned(spans,"002689","2026-12-24"))
        self.assertFalse(risk.warned(spans,"002689","2026-12-25"))
        self.assertFalse(risk.warned(spans,"002689","2025-12-01"))
        self.assertEqual(trade.blocked("002932","2026-04-22",trade.Price("2026-04-22",10,10,10),"buy",spans),"风险警示")

    def test_sh_announcements_are_grouped_dated_and_reusable(self):
        cal = dict(days={d:1 for d in ("2026-04-29","2026-04-30","2026-05-06","2026-05-07","2026-05-08")},
                   signals=["2026-04-29","2026-05-08"],through="2026-05-08")
        def row(day,name,event):
            return dict(SECURITY_CODE="603333",SECURITY_NAME=name,SSEDATE=day,TITLE=event)
        a = row("2026-04-29","股份","可能被实施退市风险警示的公告")
        b = row("2026-04-30","股份","关于股票被实施退市风险警示暨停牌的公告")
        c = row("2026-05-06","*ST股份","公司申请撤销风险警示的公告")
        d = row("2026-05-07","*ST股份","关于撤销风险警示暨停复牌的公告")
        feed = Mock()
        feed.get.side_effect = [json.dumps(dict(pageHelp=dict(pageNo=i,data=[group],total=2)))
                                for i,group in enumerate(([d,c],[b,a]),1)]
        records = risk.notices(feed,"2026-04-01",cal["through"],lambda:False)
        self.assertEqual(len(records),4)
        self.assertEqual(risk.sh_periods({"q":records},cal),{"603333":[["2026-05-06","2026-05-08"]]})
        self.assertIsNone(risk.change("关于申请撤销股票其他风险警示的公告"))
        self.assertTrue(risk.change("关于撤销退市风险警示并继续实施其他风险警示的公告"))
        self.assertIsNone(risk.change("关于可能被实施退市风险警示的公告"))
        self.assertEqual(risk.observation(cal["through"],"603333","*ST股份","撤销风险警示暨复牌的公告")[-1],0)
        self.assertRaises(InterruptedError,risk.notices,feed,"2026-04-01",cal["through"],lambda:True)
        q = list(risk.quarters(cal["through"]))
        prev = {"shEvents":{day:[] for _,day in q[:-1]}}
        hist = {"exits":{},"risk":{"000001":[]},"ipo":{}}
        with patch.object(risk,"notices",return_value=records) as read:
            risk.collect(feed,cal,hist,prev,lambda _:None,lambda:False)
            risk.collect(feed,cal,hist,prev,lambda _:None,lambda:False)
            self.assertEqual(read.call_count,1)
        self.assertEqual(hist["risk"]["603333"],[["2026-05-06","2026-05-08"]])
        self.assertFalse(risk.warned(hist["risk"],"920575","2026-04-30"))
        self.assertTrue(risk.warned(hist["risk"],"920575","2026-05-06"))

    def test_sina_signed_deltas_weekend_and_code_guards(self):
        # Construct two synthetic session records with no vendor data or executable script.
        sections=[(1479,12),(63,6),(3,6),(2,18),(3,3),(2,3),(32,6),(63,6),(0,3),(0,3)]
        for flag,o,h,l,c,v in ((None,100,22,12,4,30),(0,-4,5,4,-2,-3)):
            if flag is not None:
                sections.append((flag,6))
            sections.extend(zip((o,h,l,c,v),(9,9,9,9,6)))
        bits="".join(format(value%(1<<width),"0"+str(width)+"b")[::-1] for value,width in sections)
        stream=bytes(sina.ALPHABET[int(bits[i:i+6][::-1],2)] for i in range(0,len(bits),6))
        payload=b'var KLC_KL_00700="'+stream+b'";'
        rows=sina.series(payload,"00700")
        self.assertEqual(rows,[("1990-12-21",.1,.104,.122,.088,30),("1990-12-24",.1,.098,.105,.096,27)])
        for data,key in ((payload,"00981"),(payload+b"alert(0)","00700"),(payload[:23],"00700")):
            with self.assertRaises(ValueError):
                sina.series(data,key)
        with self.assertRaises(ValueError):
            sina.multipliers(b'var hk00700qfq={"data":[{"d":"2025-12-05","f":0}]}',"00700")


class TradingTests(unittest.TestCase):
    def test_scheme_recognizes_the_receivable_before_releasing_spendable_cash(self):
        days=["2026-01-09","2026-01-12","2026-01-14","2026-01-26","2026-01-27",
              "2026-01-30","2026-02-02","2026-02-03","2026-02-04","2026-02-05"]
        members={"00011":["恒生银行","HK",100],"00700":["腾讯控股","HK",100]}
        orders={days[0]:[("00011",100)],**{days[i]:[("00700",100)] for i in (5,7,8)}}
        liquidity={(d,k):10000 for d in orders for k,_ in orders[d]}
        a=trade.Execution("hk",members,liquidity)
        stocks={"00011":{d:trade.Price(d,150,154.3,150) for d in days[:3]},
                "00700":{d:trade.Price(d,200,200,200) for d in days}}
        panel=SimpleNamespace(days=days,bench={d:SimpleNamespace(c=100) for d in days},stocks=stocks)
        def run(end):
            cfg=trade.Plan(days[0],end,slots=1,capital=100000)
            return trade.backtest.run(cfg,panel,ranked=orders,execution=a)
        before=run(days[3])
        self.assertEqual(before["open"][0]["price"],154.3)
        self.assertNotIn("receivable",before["summary"])
        pending=run(days[6])
        self.assertFalse(pending["open"])
        self.assertEqual(pending["trades"][0]["exit"],days[4])
        self.assertEqual(pending["trades"][0]["price"],155)
        self.assertEqual(pending["trades"][0]["reason"],"私有化注销")
        self.assertEqual(pending["summary"]["receivable"],93000)
        self.assertEqual(pending["summary"]["cash"],before["summary"]["cash"])
        self.assertAlmostEqual(pending["summary"]["net"],before["summary"]["net"]+420)
        self.assertEqual(pending["summary"]["charges"],before["summary"]["charges"])
        end=run(days[-1])
        self.assertEqual(end["open"][0]["entry"],days[-1])
        self.assertNotIn("receivable",end["summary"])
        self.assertEqual([e[0] for e in end["log"] if e[2]=="现金结算"],[days[8]])
        self.assertEqual(end["curve"][:-3],pending["curve"])
        self.assertIsNone(a.cash_exit("00011",days[4],days[-1]))
        members["00011"][0]="另一发行人"
        self.assertIsNone(a.cash_exit("00011",days[0],days[-1]))

    def test_lots_liquidity_and_pricing_rules_by_market(self):
        first,day="2026-01-05","2026-01-06"
        cfg=trade.Plan(first,"2026-02-03",commission=0,minimum=0,slip=0)
        def size(code,lot,price,cash,liq=99999):
            a=trade.Execution("hk" if len(code)==5 else "cn",{code:["",None,lot]},{(first,code):liq})
            return a.units(code,first,cash,price,day,cfg)
        self.assertEqual(size("00700",100,320,32000),0)  # duty and fees
        self.assertEqual(size("00700",100,320,32100),100)
        self.assertEqual(size("00981",500,30,500000,40),500)
        self.assertEqual(size("00123",None,3,5000),0)
        self.assertEqual(size("688008",100,10,1999),0)
        self.assertEqual(size("688008",100,10,2321),232)
        self.assertEqual(size("920001",100,10,1321),132)
        self.assertEqual(size("000001",100,10,1321),100)
        self.assertEqual(size("000001",100,10,1321,1),0)
        limit=trade.Price(day,13,13,10)
        self.assertEqual(trade.blocked("920001",day,limit,"buy"),"开盘涨停")
        self.assertFalse(trade.blocked("920001",day,trade.Price(day,12,12,10),"buy"))
        self.assertFalse(trade.blocked("00700",day,limit,"buy"))
        self.assertTrue(trade.blocked("00700",day,None,"buy"))
        for side in ("buy","sell"):
            self.assertEqual(trade.hk_costs(100000,day,side,cfg),(0,12.7,100,0))
            self.assertEqual(trade.hk_costs(100000.01,day,side,cfg)[2],101)
        self.assertEqual(quotes.normalize("920001"),"bj920001")
        self.assertEqual(quotes.normalize("BJ920001"),"bj920001")
        self.assertEqual(preferences.validate_codes(["920001","00700"]),["920001","00700"])
        with self.assertRaises(ValueError):
            quotes.normalize("930001")
        with patch.object(quotes,"fetch") as fetch:
            with self.assertRaises(ValueError):
                quotes.exchange_book("bj920001")
            fetch.assert_not_called()

    def test_new_listing_and_delisting_sessions_use_market_calendar(self):
        cal=calendar()
        days=list(cal["days"])[64:71]
        rows=[{"SECUCODE":k,"LISTING_DATE":days[0]+" 00:00:00"} for k in ("920011.BJ","688123.SH","001123.SZ")]
        with patch.object(src,"east",return_value=rows):
            ipo=risk.listings(None,cal)
        self.assertEqual(ipo["001123"],[days[0],days[4]])
        self.assertEqual(ipo["920011"],[days[0],days[0]])
        spans=risk.exceptions(dict(ipo=ipo,exits={"600234":days[0]}))
        high=trade.Price(days[0],15,12,10)
        self.assertFalse(trade.blocked("688123",days[4],high,"buy",{},spans))
        self.assertTrue(trade.blocked("688123",days[5],high,"buy",{},spans))
        self.assertFalse(trade.blocked("920011",days[0],high,"buy",{},spans))
        self.assertTrue(trade.blocked("920011",days[1],high,"buy",{},spans))
        low=trade.Price(days[0],8,8,10)
        risk_on={"600234":[[days[0],risk.FOREVER]]}
        self.assertFalse(trade.blocked("600234",days[0],low,"sell",risk_on,spans))
        self.assertEqual(trade.blocked("600234",days[0],low,"buy",risk_on,spans),"退市整理")
        self.assertTrue(trade.blocked("600234",days[1],low,"sell",risk_on,spans))
        low.o=9.4
        self.assertFalse(trade.blocked("600234",days[1],low,"sell",risk_on,spans))

    def test_forward_price_adjustments_and_unfilled_endpoints(self):
        path={"a":(10,10,10),"b":(5,5,5),"c":(6,6,5)}
        self.assertAlmostEqual(trade.forward("00700",path,["a","b","c"])[0],.2)
        self.assertIsNone(trade.forward("00700",path,["missing","b","c"]))
        path["a"]=(11,11,10)
        self.assertTrue(trade.forward("000001",path,["a","b","c"])[1])

    def test_compact_stock_roundtrip_missing_dates_and_no_future_features(self):
        cal=calendar()
        win=cache.windows(cal)
        rows=bars(cal)
        days=[d for d in cal["days"] if d>=cal["signals"][0]]
        original=cache.pack_stock(rows,cal,win)
        frames,path=cache.stock_data(original,days)
        self.assertEqual(path[days[0]],tuple(rows[65][i] for i in (1,2,5)))
        self.assertEqual(cache.stock_frames(original),frames)
        self.assertEqual(cache.stock_path(original,days),path)
        rows[68][2]*=1.5
        rows[69][5]=rows[68][2]
        later=cache.pack_stock(rows,cal,win)
        self.assertEqual(cache.stock_frames(later)[0],frames[0])
        self.assertNotEqual(cache.stock_path(later,days)[days[3]],path[days[3]])
        rows.pop(65)
        missing=cache.pack_stock(rows,cal,win)
        self.assertIsNone(cache.stock_frames(missing)[0])
        self.assertNotIn(days[0],cache.stock_path(missing,days))
        for invalid in (original[:-1],original+b"tail",zlib.compress(b"X")):
            with self.assertRaises(ValueError):
                cache.stock_frames(invalid)

    def test_rank_ic_matches_direct_midranks_with_ties_and_untradable_endpoints(self):
        codes=[str(i) for i in range(321)]
        matrix=lab.Matrix(codes,["day"])
        for i in range(len(codes)):
            matrix.values["forward"][i]=math.nan if i%9==0 else i%19/30
            matrix.blocked[i]=int(i%7==0)
        ranked=[(k,31-int(k)//11) for k in codes]
        test=lab.ForwardRanks([dict(code=k) for k in codes],matrix,"day",["a","b"])
        check=test.observation(ranked)
        for key in ("rawIc","ic"):
            xy=[(x,round(matrix.values["forward"][int(k)],12)) for k,x in ranked
                if int(k)%9 and (int(k)%7 or key=="rawIc")]
            expected=price_volume.correlation(*(factor_lab.midranks(axis) for axis in zip(*xy)))
            self.assertEqual(check[key],expected)
        self.assertEqual(len(check["groups"]),5)
        self.assertLess(check["n"],check["count"])

    def test_hk_adjusted_reference_and_unsupported_fields_stay_absent(self):
        feed=Mock()
        cal=calendar()
        days=list(cal["days"])
        feed.get.side_effect=[b"unused",('var hk00700qfq='+json.dumps({"data":[
            {"d":days[0],"f":.5},{"d":days[2],"f":1}]})+';').encode()]
        with patch.object(sina,"series",return_value=[
                (d,x,x,x,x,10000) for d,x in zip(days,(10,10,5))]+[(cal["through"],6,6,6,6,15000)]):
            data=sina.history(feed,"00700",cal)
        self.assertEqual(data[0][0],days[0])
        self.assertIsNone(data[0][5])
        self.assertFalse(cache.price_series(data,cal)[days[0]].has_reference)
        self.assertEqual(data[2][5],5)
        self.assertEqual(data[0][6:], [100,0,None])
        self.assertEqual(data[-1][6],150)
        self.assertTrue({"vwapedge","impact","turn20"}.isdisjoint(lab.HK_METRICS))

if __name__=="__main__":
    unittest.main()
