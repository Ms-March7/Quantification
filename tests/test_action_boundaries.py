"""Offline checks of ex-rights references across holds, halts and the archive boundary."""
from collections import Counter
from contextlib import closing, ExitStack
import json
import sqlite3
import unittest
from unittest.mock import patch

from research import breadth_actions as actions, breadth_archive as archive, breadth_facts as facts
from research import breadth_store as store, breadth_tapes as tapes


def memory():
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE items(key TEXT PRIMARY KEY,body BLOB NOT NULL) WITHOUT ROWID")
    return db


def levels(rows):
    data = [{"d":d,"f":str(f)} for d,f in rows]
    return b"var sh600001qfq="+json.dumps(dict(total=len(data),data=data)).encode()+b";"


def bar(day, price, reference):
    return [day,price,price,price,price,reference,1000,price*10,None]


def vendor(day,price,ref):
    return [day,price,price,round(price-ref,2),f"{100*(price/ref-1):.2f}%",
            price,price,1000,price*10,"1%"]


class ExDateTests(unittest.TestCase):
    def test_adjacent_levels_compound_only_between_trades(self):
        # Prior events belong to the previous holding interval. Changes after
        # the cutoff may rescale all earlier levels but must not affect returns.
        steps = [("1900-01-01",4),("2024-04-29",2),("2024-04-30",1.96),
                 ("2024-05-02",.98),("2024-05-08",.49)]
        changes = actions.jumps(levels(steps[::-1]),"sh600001","2024-05-07")
        scaled = [(d,2*f) for d,f in steps[:-1]]
        self.assertEqual(changes,actions.jumps(levels(scaled),"sh600001","2024-05-07"))
        before = bar("2024-04-29",10,10)
        rows = [bar("2024-05-06",5,10),bar("2024-05-07",5,5)]
        expected = [bar("2024-05-06",5,4.90),bar("2024-05-07",5,5)]
        for _ in range(2):
            actions.reconcile(rows,changes,Counter(),before)
            self.assertEqual(rows,expected)

    def test_existing_official_reference_keeps_the_traded_prices(self):
        before = bar("2024-04-29",10,10)
        after = bar("2024-04-30",9.80,9.78)
        rows = [after.copy()]
        actions.reconcile(rows,[[after[0],.98]],Counter(),before)
        self.assertEqual(rows,[after])

    def test_supplement_starts_without_a_reference_at_first_increment(self):
        a,b = "2024-04-29","2024-04-30"
        first = bar(a,10,10)
        quote = dict(end=b,rows=[vendor(a,10,10)])
        cal = dict(region="cn",days={a:100,b:100},through=b)
        events = [[b,.98]]
        # A truncated K2 file begins at the resumption. Sohu has no new trade.
        k2 = [(b,9.8,9.8,9.8,9.8,None,100000,980000)]
        with patch.object(tapes.sina_mainland,"series",return_value=k2):
            full,_ = tapes.tape("600001",cal,{},quote,"K2",actions_by_date=events)
            delta,_ = tapes.tape("600001",cal,{},dict(quote,delta=a),"K2",first,actions_by_date=events)
        self.assertEqual(full[-1][5],9.80)
        self.assertEqual(delta,[full[-1]])


class ArchiveActionTests(unittest.TestCase):
    code = "600001"
    a,b = "2024-04-30","2024-05-06"

    def build(self, mode, *, incremental, failure=None, expect_retry=False, reported=10, halt=False):
        code,a,exday = self.code,self.a,self.b
        b = "2024-05-07" if halt else exday
        old = dict(format=2,region="cn",days={a:100},signals=[a],through=a)
        cal = dict(old,days={a:100,exday:100,b:100},signals=[a,b],through=b)
        other = "600002"
        codes = [code,other] if expect_retry else [code]
        roster = dict(listed=dict.fromkeys(codes,"2001-01-01"),archive={})
        members = {k:["sample","SH",100,""] for k in codes}
        # An ordinary-looking 2% move passes Sohu's own close, change and
        # percentage identity even when the reference is stale.
        prices = [vendor(a,10,10),vendor(b,9.8,reported)]
        calls = Counter()

        class Feed:
            received = {}
            def get(self,url):
                if "hisHq?" in url:
                    calls["primary"] += 1
                    return json.dumps([dict(code="cn_"+k,status=0,hq=prices)
                                       for k in codes if "cn_"+k in url]).encode()
                if url.endswith("/qfq.js"):
                    target = next(k for k in codes if "sh"+k in url)
                    calls[target] += 1
                    if target==code and failure=="timeout":
                        raise TimeoutError
                    if target==code and failure=="lagged":
                        return levels([("1900-01-01",1)])
                    entries = [("1900-01-01",1),(exday,.98)]
                    if mode=="two" and (target!=code or failure!="partial"):
                        entries.append((b,.97))
                    return levels(entries).replace(code.encode(),target.encode())
                raise AssertionError(url)

        with ExitStack() as stack:
            db,sheets,prior = [stack.enter_context(closing(memory())) for _ in range(3)]
            for handle,calendar in ((prior,old),(db,cal)):
                store.save(handle,"members",members)
                store.save(handle,"history",roster)
                store.save(handle,"calendar",calendar)
            first = [bar(a,10,10)]
            first[0][8] = 1.
            store.save(prior,"status",dict(through=a,ready=True,format=2,version=2))
            for k in codes:
                store.save(prior,"tail:"+k,first)
                store.put(prior,"p"+k,store.pack_stock(first,old,store.windows(old)))
                store.save(prior,"audit:"+k,dict(exReviewed=1))
                store.save(sheets,"ex:"+k,dict(through=a,changes=[]))
            if mode!="missing":
                store.save(db,"facts",dict(through=b,events=True))
                record = dict(caps={},balance=[],flows=[],events=[],shares=[])
                if mode=="distribution":
                    record["events"] = [[exday,0,.2]]
                elif mode=="two":
                    record["events"] = [[exday,0,.2],[b,0,.1]]
                elif mode=="capital":
                    record["shares"] = [[exday,a,1000000]]
                for key,group in facts.group_cn(dict.fromkeys(codes,record)).items():
                    store.save(db,key,group)
            stack.enter_context(patch.object(tapes,"supplemental",return_value={}))
            stack.enter_context(patch.object(store.storage,"check_space",return_value=None))
            feed = Feed()
            progress = archive.Status(db,dict(total=len(codes)),lambda _:None,lambda:False,feed)

            def run():
                archive.prices(db,sheets,prior if incremental else None,feed,cal,members,roster,progress)

            if expect_retry:
                with self.assertRaisesRegex(ValueError,"除权"):
                    run()
                self.assertFalse(store.read(db,"tapes"))
                self.assertFalse(store.read(db,"daily-ready"))
                self.assertEqual(store.read(sheets,"ex:"+other)["through"],b)
                self.assertIsNotNone(store.read(db,"q"+code))
                if failure in ("lagged","partial"):
                    stale = store.read(sheets,"ex:"+code)
                    self.assertEqual(stale["through"],b)
                    self.assertTrue(stale["recheck"])
                    self.assertFalse(store.read(sheets,"ex:"+other).get("recheck"))
                first_attempt = calls.copy()
                failure = None
            run()
            if expect_retry:
                self.assertEqual(calls-first_attempt,Counter({code:1}))
                self.assertFalse(store.read(sheets,"ex:"+code).get("recheck"))
            blob, = db.execute("SELECT body FROM items WHERE key=?",("p"+code,)).fetchone()
            return store.stock_data(blob,list(cal["days"])),store.read(db,"audit:"+code)

    def test_failed_reference_on_resumption_retries_only_the_missing_name(self):
        result,audit = self.build("distribution",incremental=True,halt=True,failure="timeout",expect_retry=True)
        self.assertNotIn(self.b,result[1])
        self.assertEqual(result[1]["2024-05-07"],(9.8,9.8,9.8))
        self.assertEqual(audit["exReviewed"],1)

    def test_full_build_cannot_silently_keep_a_known_stale_ex_price(self):
        for failure in ("lagged","timeout","partial"):
            with self.subTest(failure=failure):
                mode = "two" if failure=="partial" else "distribution"
                result,audit = self.build(mode,incremental=False,halt=True,failure=failure,expect_retry=True)
                expected = 9.7 if mode=="two" else 9.8
                self.assertEqual(result[1]["2024-05-07"],(9.8,9.8,expected))
                self.assertEqual(audit["exReferences"],1)
        result,_ = self.build("distribution",incremental=False,failure="timeout",reported=9.8)
        self.assertEqual(result[1][self.b],(9.8,9.8,9.8))

    def test_exempt_and_redated_distributions_are_security_specific(self):
        def missing(code,day,known=(),listed=""):
            return bool(list(actions.unmatched(code,[[day,0,.36]],set(known),listed,"2026-01-01")))
        self.assertFalse(missing("600295","2001-07-11"))
        self.assertTrue(missing("600294","2001-07-11"))
        self.assertTrue(missing("600295","2002-07-11"))
        self.assertFalse(missing("000430","1996-12-27",["1996-12-30"]))
        self.assertTrue(missing("000430","1996-12-27"))
        self.assertTrue(missing("000431","1996-12-27",["1996-12-30"]))
        self.assertFalse(missing("000431","1996-12-27",listed="1997-01-01"))

    def test_successful_but_lagged_reference_must_refresh_despite_matching_cutoff(self):
        result,audit = self.build("distribution",incremental=True,failure="lagged",expect_retry=True)
        self.assertEqual(result[1][self.b],(9.8,9.8,9.8))
        self.assertEqual(audit["exReferences"],1)

    def test_two_distributions_cannot_be_cleared_by_one_partial_adjustment(self):
        result,audit = self.build("two",incremental=True,halt=True,failure="partial",expect_retry=True)
        self.assertEqual(result[1]["2024-05-07"],(9.8,9.8,9.7))
        self.assertEqual(audit["exReferences"],1)

    def test_independent_outage_does_not_erase_published_reference_or_block_unrelated_bar(self):
        for mode,ref in (("distribution",9.8),("capital",10)):
            with self.subTest(mode=mode):
                result,audit = self.build(mode,incremental=True,failure="timeout",reported=ref)
                self.assertEqual(result[1][self.b],(9.8,9.8,ref))
                self.assertEqual(audit["exReviewed"],0)

    def test_full_rebuild_and_increment_agree_for_small_unflagged_actions(self):
        expected,_ = self.build("distribution",incremental=False)
        self.assertEqual(expected[1][self.b],(9.8,9.8,9.8))
        for mode in ("distribution","capital","missing"):
            with self.subTest(metadata=mode):
                actual,audit = self.build(mode,incremental=True)
                self.assertEqual(actual,expected)
                self.assertEqual(audit["exReviewed"],1)
                self.assertEqual(audit["exReferences"],1)
                self.assertEqual(audit["reused"],1)

    def test_increment_rebuilds_when_open_or_ex_price_changes_at_same_close(self):
        a,b,code = self.a,self.b,self.code
        price = 9.8
        old = dict(format=2,region="cn",through=a,days={a:100},signals=[a])
        cal = dict(old,through=b,days={a:100,b:100},signals=[a,b])
        roster = dict(listed={code:"2000-01-01"},archive={})
        for opening,ref,reuse in ((9.8,9.8,False),(9.7,10,False),(9.8,10,True)):
            with self.subTest(opening=opening,ref=ref),closing(memory()) as previous,closing(memory()) as db:
                store.save(previous,"calendar",old)
                store.save(previous,"history",roster)
                store.save(previous,"tail:"+code,[bar(a,price,10)])
                overlap = vendor(a,price,ref)
                overlap[1] = overlap[5] = opening
                quotes = {code:[overlap,vendor(b,price,price)]}
                with patch.object(tapes.history,"recent",return_value=quotes):
                    tapes.history.incremental(db,None,previous,cal,{code:[]},roster,lambda *_:None,lambda:False)
                # Missing q forces history.quotes to request the full series.
                self.assertEqual(bool(store.read(db,"q"+code)),reuse)

    def test_out_of_window_events_do_not_trigger_or_count_a_fresh_review(self):
        with closing(memory()) as db:
            store.save(db,"facts",dict(through=self.b,events=True))
            record = dict(caps={},balance=[],flows=[],events=[[self.a,0,.2]],
                          shares=[["2024-05-07",self.a,10000]])
            for key,group in facts.group_cn({self.code:record}).items():
                store.save(db,key,group)
            check = tapes.history.action_checks
            self.assertEqual(check(db,[self.code],self.a,self.b,lambda:False),set())
            self.assertEqual(check(db,[self.code],"2024-04-29",self.b,lambda:False),{self.code})
        _,audit = self.build("ordinary",incremental=True)
        self.assertEqual(audit["exReviewed"],0)
