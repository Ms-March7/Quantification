"""Offline regression cases for publication and point-in-time archive updates."""
from collections import Counter
from contextlib import ExitStack, closing
from datetime import date, timedelta
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from research import breadth, breadth_archive as archive, breadth_history as history, breadth_tapes as tapes
from research import breadth_facts as facts, breadth_inputs as inputs, breadth_ratios as ratios
from research import breadth_months as months, breadth_source as source, breadth_store as store
from research import breadth_sync as sync, paths


CODE = "600001"
FIRST = "2024-01-31"
SECOND = "2024-02-29"
SHARES = [["2024-01-01", "2024-01-02", 100]]
MEMBERS = {CODE: ["A", "SH", 100, ""]}
HISTORY = {"listed": {CODE: "2010-01-01"}, "archive": {}}


def reports():
    dates = dict(end="2023-12-31",notice="2024-01-17",updated="2024-01-17")
    return dict(balance=[dict(dates,book=100)],flows=[dict(dates,profit=10)])


def memory():
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE items (key TEXT PRIMARY KEY, body BLOB NOT NULL) WITHOUT ROWID")
    return db


def save_piece(db, key, rows, **fields):
    piece = inputs.Partition(rows,**fields)
    store.save(db,key,piece.summary)
    for suffix,part in piece.slices.items():
        store.save(db,"piece:"+key+":"+suffix,part)


def save_reports(db, record):
    for key,data in facts.group_cn({CODE:record}).items():
        store.save(db,key,data)


class SourceSlices(unittest.TestCase):
    def test_distribution_and_depositary_receipt_partitions(self):
        with closing(memory()) as db:
            save_piece(db,"distrib:"+SECOND,{CODE:[[SECOND,1.,0.]]},kind="events")
            save_piece(db,"cdr:689009:"+SECOND,{"689009":reports()},kind="cdr")
            store.verify_slices(db)
            db.execute("DELETE FROM items WHERE key LIKE 'piece:distrib:%'")
            with self.assertRaises(ValueError):
                store.verify_slices(db)


    def test_incomplete_replacement_does_not_prune_a_good_previous_partition(self):
        with closing(memory()) as db, closing(memory()) as sheets:
            store.save(db,"calendar",dict(through=SECOND))
            old,new = "shares:"+FIRST,"shares:"+SECOND
            with sheets:
                save_piece(sheets,old,{CODE:SHARES},kind="shares")
                store.save(sheets,new,dict(size=1,kind="shares"))
            with self.assertRaises(ValueError):
                archive.storage_finish(db,sheets,"cn")
            self.assertIsNotNone(store.read(sheets,old))
            self.assertEqual(store.read(sheets,"piece:"+old+":1"),{CODE:SHARES})

            recovered = inputs.Partition({CODE:SHARES},kind="shares")
            with (patch.object(store.storage,"check_space",return_value=None),
                  patch.object(inputs,"equity",return_value=recovered) as fetch):
                inputs.materialize(sheets,None,"shares",[(new,("2024-01-01",SECOND))],
                                   inputs.equity,lambda *_:None,lambda:False)
                fetch.assert_called_once()
            archive.storage_finish(db,sheets,"cn")
            self.assertIsNone(store.read(sheets,old))
            self.assertEqual(store.read(sheets,"piece:"+new+":1"),{CODE:SHARES})


class ArchiveCase(unittest.TestCase):
    def setUp(self):
        # TestCase.enterContext is only available from Python 3.11.
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.enter = stack.enter_context


class CalendarChecks(unittest.TestCase):
    def test_latest_hsi_disagreement_stops_before_requests_for_earlier_years(self):
        from research import breadth_universe as universe
        from unittest.mock import Mock
        with patch.object(universe.sina_daily,"series",return_value=[[FIRST,0,123.123]]), \
             patch.object(universe,"hsi_window",return_value={FIRST:123.12,SECOND:135.}) as page:
            with self.assertRaisesRegex(ValueError,"腾讯至 "+SECOND+"，新浪至 "+FIRST):
                universe.hk_sessions(Mock(),SECOND,lambda:False)
            page.assert_called_once()
            page.return_value = {FIRST:124.2}
            with self.assertRaisesRegex(ValueError,"点位不一致"):
                universe.hk_sessions(Mock(),SECOND,lambda:False)
            self.assertEqual(page.call_count,2)

    def test_hsi_pages_remain_chronological_and_interior_gaps_block_publication(self):
        from research import breadth_universe as universe
        from unittest.mock import Mock
        series = [["1998-07-01",0,105.],["2000-05-02",0,97.123]]
        blocks = {"1998-01-01":{"1998-07-01":105.},"2000-01-01":{"2000-05-02":97.12}}
        with patch.object(universe.sina_daily,"series",return_value=series), \
             patch.object(universe,"hsi_window",side_effect=lambda feed,start,end:blocks[start]):
            days = universe.hk_sessions(Mock(),"2000-05-03",lambda:False)
            self.assertEqual(list(days),["1998-07-01","2000-05-02"])
            blocks["1998-01-01"]["1999-08-09"]=87.
            with self.assertRaisesRegex(ValueError,"1999-08-09"):
                universe.hk_sessions(Mock(),"2000-05-03",lambda:False)
            with self.assertRaises(InterruptedError):
                universe.hk_sessions(Mock(),"2000-05-03",lambda:True)


class PriceRecovery(ArchiveCase):
    def test_hk_inactive_price_reuse_requires_the_final_print_and_the_same_issue(self):
        from research import breadth_hk_history as hk
        prior,sheets = (self.enter(closing(memory())) for _ in range(2))
        code,first,removed = "01234","2023-01-02","2024-02-01"
        old = dict(format=2,region="hk",days={FIRST:3.,SECOND:4.},signals=[FIRST,SECOND],through=SECOND)
        third = "2024-03-28"
        cal = dict(old,days={**old["days"],third:4.},signals=[FIRST,SECOND,third],through=third)
        members = {code:["示例","HK",100,""]}
        roster = dict(archive=members,listed={code:first},removed={code:removed},issues={code:77})
        store.save(prior,"calendar",old)
        store.save(prior,"history",roster)
        store.save(prior,"audit:"+code,{"sessions":1})
        tape = store.pack_stock([[FIRST,10.,12.,13.,9.,10.,4,24.,1]],old,store.windows(old))
        store.put(prior,"p"+code,tape)
        def stage(hist,last=FIRST,active=cal):
            db = self.enter(closing(memory()))
            reference = [(code,77,first,last,removed,"")]
            with patch.object(hk,"catalog",return_value=({},reference,{})):
                history.incremental(db,None,prior,active,members,hist,None,lambda:False)
            return db,store.read(db,"q"+code)
        db,record = stage(roster)
        self.assertEqual(record,dict(closed=FIRST,end=third))
        with patch.object(history,"daily",side_effect=AssertionError):
            self.assertEqual(history.quotes(db,None,"hk",third,members,lambda *a:None,lambda:False),{})
        summary = tapes.compact(db,sheets,cal,members,roster,lambda *a:None,lambda:False,previous=prior)
        self.assertEqual(summary["closedListing"],1)
        value = db.execute("SELECT body FROM items WHERE key=?",("p"+code,)).fetchone()[0]
        frames,path = store.stock_data(value,list(cal["days"]))
        self.assertEqual(path,{FIRST:(10.,12.,10.)})
        self.assertEqual(frames[1:],[None,None])
        for altered in [dict(issues={code:78}),dict(ambiguous=[code]),dict(removed={code:SECOND}),
                        dict(listed={code:first,"01235":removed},issues={code:77,"01235":77})]:
            self.assertIsNone(stage(dict(roster,**altered))[1])
        self.assertIsNone(stage(roster,"2024-01-30")[1])
        self.assertIsNone(stage(roster,active=dict(cal,days={FIRST:3.,third:4.}))[1])
        store.save(prior,"audit:"+code,{"sessions":2})
        self.assertIsNone(stage(roster)[1])

    def test_hk_completed_ratios_stay_frozen_but_incomplete_ones_are_retried(self):
        code = "01234"
        db = self.enter(closing(memory()))
        members,listed = {code:["示例","HK",100,""]},{code:"2023-06-02"}
        store.save(db,"ratios",dict(end=SECOND,pending=["rae"+code]))
        for key in ("rae","rab"):
            store.save(db,key+code,dict(end=SECOND,data=[[FIRST,3.4]]))
        with patch.object(ratios,"download",return_value=dict(end="2024-03-28",data=[[FIRST,3.4]])) as call:
            ratios.collect(db,None,members,listed,"2024-03-28",lambda *a:None,lambda:False,
                           removed={code:"2024-02-01"},closed={code:FIRST})
        call.assert_called_once_with(None,"rae"+code,"2024-03-28")

    def test_a_failed_tape_is_retried_after_sources_recover(self):
        # Real consecutive A-share sessions. Let the normal vendor parser, byte
        # packing, checkpoint and decoding paths handle both names.
        d,e = "2026-12-24","2026-12-25"
        rows = {
            "600519":[[d,1529.57,1526.75,-9.09,"-0.59%",1518,1538,20362,310797.31,"0.16%"],
                      [e,1518.75,1531.49,4.74,"0.31%",1518,1537.7,20681,316658.06,"0.17%"]],
            "600000":[[d,10.79,10.81,-.05,"-0.46%",10.78,10.95,437424,47490.57,"0.13%"],
                      [e,10.83,10.9,.09,"0.83%",10.81,11.,401138,43850.36,"0.12%"]],
        }
        members = {k:[k,"SH",100,""] for k in rows}
        cal = dict(region="cn",format=2,signals=[e],days={d:100.,e:101.},through=e)
        db,sheets = (self.enter(closing(memory())) for _ in range(2))
        attempted = []
        available = False
        def daily(feed,region,code,end,listed=None):
            attempted.append(code)
            if code=="600000" and not available:
                raise TimeoutError
            return dict(end=end,rows=rows[code])
        def secondary(*args,**kwargs):
            return {} if available else {"sina:sh600000":"TimeoutError"}
        self.enter(patch.object(history,"daily",side_effect=daily))
        self.enter(patch.object(tapes,"supplemental",side_effect=secondary))
        self.enter(patch.object(tapes.actions,"collect",return_value={}))
        self.enter(patch.object(store.storage,"check_space",return_value=None))
        progress = archive.Status(db,dict(total=2),lambda _:None,lambda:False,source.Feed())
        def build():
            archive.prices(db,sheets,None,None,cal,members,{},progress)
        with self.assertRaises((RuntimeError, ValueError)):
            build()
        available = True
        build()
        self.assertEqual(attempted.count("600519"),1)
        for code,quotes in rows.items():
            row = db.execute("SELECT body FROM items WHERE key=?",("p"+code,)).fetchone()
            self.assertIsNotNone(row)
            self.assertEqual(store.stock_path(row[0],[e])[e],(quotes[1][1],quotes[1][2],quotes[0][2]))


class DelistingHistory(ArchiveCase):
    def update(self, *, reassigned=False):
        # Abbreviated calendar surrounding 600837's last traded and removal dates.
        a,b,c,d,e = "2025-01-27","2025-02-05","2025-02-28","2025-03-03","2025-03-04"
        code,other = "600837","600519"
        old = dict(format=2,region="cn",days={a:100.,b:101.,c:102.},signals=[a,c],through=c)
        cal = dict(old,days={**old["days"],d:103.,e:104.},signals=[a,c,e],through=e)
        member = [code,"SH",100,""]
        current = {other:[other,"SH",100,""]}
        db,sheets,prior = (self.enter(closing(memory())) for _ in range(3))
        self.enter(patch.object(store.storage,"check_space",return_value=None))
        first = {code:"1994-02-24",other:"2001-08-27"}
        store.save(prior,"calendar",old)
        store.save(prior,"status",dict(version=2,format=2,through=c,ready=True))
        store.save(prior,"members",{**current,code:member})
        store.save(prior,"history",dict(listed=first,archive={}))
        old_quotes = {
            code:[[a,10.82,10.58,-.26,"-2.40%",10.55,10.82,575689,61318.16,"0.60%"],
                  [b,10.57,10.41,-.17,"-1.61%",10.38,10.71,922953,97460.23,"0.96%"]],
            other:[[a,1437,1434.99,-1.01,"-0.07%",1427.02,1443.97,29356,421353.44,"0.23%"],
                   [b,1440,1403.8,-31.19,"-2.17%",1402.21,1443.,40757,575373.,"0.32%"],
                   [c,1485.5,1500.79,15.23,"1.03%",1482,1528.38,56129,847573.81,"0.45%"]],
        }
        for k,raw in old_quotes.items():
            rows = tapes.mainland(raw,[],a,"9999",old["days"],Counter())
            store.put(prior,"p"+k,store.pack_stock(rows,old,store.windows(old)))
            store.save(prior,"tail:"+k,rows)
        live = old_quotes[other][-1:]+[
            [d,1502.6,1487.02,-13.77,"-0.92%",1481.5,1520.99,31596,473668.,"0.25%"],
            [e,1485.,1470.11,-16.91,"-1.14%",1465.21,1486.,25211,371067.59,"0.20%"]]
        if reassigned:
            # Counterfactual new issuer with the same number, no inherited tape.
            current[code] = ["New","SH",100,""]
            roster = dict(listed={**first,code:d},archive={})
            extra = [[d,11,11,0,"0%",11,11,10000,1100,1],[e,11,11,0,"0%",11,11,10000,1100,1]]
        else:
            roster = dict(listed=first,archive={code:member},removed={code:e})
            extra = []
        store.save(db,"calendar",cal)
        store.save(db,"members",current)
        store.save(db,"history",roster)
        self.enter(patch.object(history,"recent",return_value={other:live}))
        self.enter(patch.object(history,"daily",return_value=dict(end=e,rows=extra)))
        self.enter(patch.object(tapes,"supplemental",return_value={}))
        self.enter(patch.object(tapes.actions,"collect",return_value={}))
        stats = dict(total=len(current))
        progress = archive.Status(db,stats,lambda _:None,lambda:False,source.Feed())
        archive.prices(db,sheets,prior,None,cal,current|roster["archive"],roster,progress)
        row = db.execute("SELECT body FROM items WHERE key=?",("p"+code,)).fetchone()
        self.assertIsNotNone(row)
        return store.stock_data(row[0],list(cal["days"]))

    def test_disappearing_ticker_keeps_prior_prices_but_no_new_fills(self):
        frames,path = self.update()
        self.assertEqual(path,{"2025-01-27":(10.82,10.58,10.84),"2025-02-05":(10.57,10.41,10.58)})
        self.assertEqual(frames[0][0],10.58)
        self.assertEqual(frames[1:],[None,None])

    def test_reused_ticker_cannot_inherit_a_previous_issuer(self):
        frames,path = self.update(reassigned=True)
        self.assertEqual(set(path),{"2025-03-03","2025-03-04"})
        self.assertEqual(frames[:2],[None,None])


class FinancialHistory(ArchiveCase):
    def refresh(self, *, shares=SHARES, action=None, cap=None):
        prior,db,sheets = (self.enter(closing(memory())) for _ in range(3))
        store.save(prior,"status",dict(version=2,format=2,through=FIRST,ready=True))
        store.save(prior,"facts",dict(through=FIRST,events=True))
        for connection in (prior,db):
            store.save(connection,"history",HISTORY)
        save_reports(prior,dict(**reports(),caps={},shares=SHARES,events=[]))

        for kind,records in reports().items():
            row = [records[0].get(k) for k in facts._TABLES[kind]]
            save_piece(sheets,"statement:2023-12-31:"+kind,{CODE:row},kind=kind)
        save_piece(sheets,"shares:"+SECOND,{CODE:shares},kind="shares")
        if action:
            save_piece(sheets,"distrib:"+SECOND,{CODE:[action]},kind="events")
        if cap:
            save_piece(sheets,"value:"+FIRST,{CODE:["A","SH","",cap,[1,2,3,4]]},day=FIRST)
        keys = [k for k, in sheets.execute("SELECT key FROM items WHERE key NOT LIKE 'piece:%'")]
        inputs.cn_pack(db,sheets,MEMBERS,dict(through=SECOND,signals=[FIRST,SECOND]),keys,
                       lambda *_:None,lambda:False,prior=prior)
        return next(facts.grouped(db,"cn",MEMBERS))[1]

    def test_later_refresh_cannot_reprice_an_already_published_strict_month(self):
        for kwargs in (dict(shares=[["2024-01-01","2024-01-02",200]]),
                       dict(action=["2024-01-15",1.,0.]),dict(cap=[10,3000])):
            with self.subTest(kwargs=kwargs):
                record = self.refresh(**kwargs)
                values = breadth.finance("cn",record,FIRST,10,["pb"],"strict")[0]
                self.assertEqual(values,{"pb":10.})

    def test_new_month_can_use_new_capital_and_new_distribution(self):
        record = self.refresh(shares=SHARES+[["2024-02-19","2024-02-20",150]],
                              action=["2024-02-16",.5,0.])
        def pb(day):
            return breadth.finance("cn",record,day,10,["pb"],"strict")[0].get("pb")
        self.assertEqual(pb(FIRST),10.)
        self.assertIsNone(pb("2024-02-20"))
        self.assertEqual(pb(SECOND),15.)


class Publication(ArchiveCase):
    def setUp(self):
        super().setUp()
        folder = Path(self.enter(tempfile.TemporaryDirectory())).resolve()
        self.enter(patch.object(paths,"LOCAL",folder))
        self.enter(patch.object(store,"LOCAL",folder))
        self.enter(patch.object(store,"FILES",
                                       {k:folder/f"breadth_{k}.sqlite3" for k in ("cn","hk")}))
        self.enter(patch.object(source.Feed,"get",side_effect=AssertionError("offline")))
        self.enter(patch.object(store.storage,"check_space",return_value=None))

    def test_old_hk_chart_is_retried_after_coverage_failure_without_losing_prior_marks(self):
        code = "00700"
        members = {code:["HK","HK",100,""]}
        roster = dict(listed={code:"2004-06-16"},archive={})
        cal = dict(region="hk",signals=[FIRST,SECOND],through=SECOND)
        sheets = self.enter(closing(store.connect("hk",True,sources=True)))
        db = self.enter(closing(store.connect("hk",True)))
        store.save(db,"members",members)
        attempts = []
        recovered = False
        def chart(feed,key,end):
            attempts.append(key)
            if key[2]=="b":
                dates = [[SECOND,2.3]] if recovered else [[FIRST,2.2]]
                if not recovered and key[1]=="d":
                    dates.append([SECOND,None])
            else:
                dates = [[FIRST,18.5],[SECOND,18.9]]
            return dict(end=end,data=dates)
        self.enter(patch.object(ratios,"download",side_effect=chart))
        progress = archive.Status(db,{},lambda _:None,lambda:False,source.Feed())
        def build():
            archive.valuation_history(db,sheets,None,cal,members,roster,progress)
        with self.assertRaises(ValueError):
            build()
        self.assertIsNone(store.read(db,"ratios-ready"))
        missing = len(attempts)
        recovered = True
        build()
        self.assertEqual(attempts[missing:],["rdb"+code])
        self.assertEqual(store.read(db,"prior:b"+code),[2.2,2.3])
        self.assertEqual(store.read(db,"prior:e"+code),[18.5,18.9])
        self.assertEqual(store.read(db,"ratios-ready")["recent"],{"pe":1,"pb":1})

    def make_ready(self, end, *, pending):
        day = date(2024,1,1)
        days = {}
        while day.isoformat()<=end:
            if day.weekday()<5:
                days[day.isoformat()] = 100.
            day += timedelta(days=1)
        cal = dict(region="cn",format=2,days=days,signals=list({d[:7]:d for d in days}.values()),
                   through=end,benchmarks={"hs300":days})
        status = dict(version=store.VERSION,format=2,region="cn",through=end,archiveThrough=end,
                      date=end,signals=cal["signals"],counts={"p":1,"b":0,"e":0})
        with closing(store.connect("cn",True,pending=pending)) as db:
            store.save(db,"calendar",cal)
            store.save(db,"members",MEMBERS)
            store.save(db,"history",HISTORY)
            store.save(db,"facts",dict(through=end,events=True))
            save_reports(db,dict(**reports(),caps={},shares=SHARES))
            rows = [[d,10.,10.,10.,10.,10.,10000,1000,1.] for d in days]
            store.put(db,"p"+CODE,store.pack_stock(rows,cal,store.windows(cal)))
            store.save(db,"tail:"+CODE,rows)
            months.build(db,cal,MEMBERS,MEMBERS,HISTORY,lambda *_:None,lambda:False)
            months.verify(db,cal,sorted(MEMBERS))
            facts.publish(db,status,cal,MEMBERS,lambda _:None)
        return status

    def test_ready_candidate_requires_revalidation_before_replacing_live_snapshot(self):
        before = self.make_ready(FIRST,pending=False)
        self.assertEqual(store.verify(),{"cn":"ok"})
        self.make_ready(SECOND,pending=True)
        with closing(store.connect("cn",True,pending=True)) as db,db:
            db.execute("DELETE FROM items WHERE key=?",(months.name("price",FIRST),))
        with self.assertRaises((ValueError, RuntimeError)):
            sync.run("cn",lambda _:None)
        self.assertEqual(store.meta("cn"),before)

    def test_undamaged_ready_candidate_can_be_published_without_redownloading(self):
        self.make_ready(FIRST,pending=False)
        after = self.make_ready(SECOND,pending=True)
        self.assertEqual(sync.run("cn",lambda _:None),after)
        self.assertEqual(store.meta("cn"),after)
        self.assertEqual(store.verify(),{"cn":"ok"})
