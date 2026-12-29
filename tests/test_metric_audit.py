"""Small cross sections for order-neutral diagnostics and investable controls."""
from contextlib import closing
import math
import sqlite3
import unittest

from research import blend, breadth as lab, breadth_months as monthly
from research import breadth_store as store, breadth_vector as fast, factor_lab, performance


DAY = "2024-01-31"
CODES = [f"600{i:03d}" for i in range(40)]


def panel(db, volume_flat):
    """Use the archive layout so both replay engines see the same 40 names."""
    keys = monthly.FINANCE["cn"]
    price,accounts = bytearray(),bytearray()
    for i in range(len(CODES)):
        size = len(CODES)-i
        pb = size if volume_flat else 1.
        data = dict(price=10.,amount=1000.,relvol=i+1.)
        price += monthly.TAPE.pack(i,1,*(data.get(k,math.nan) for k in monthly.PRICE))
        accounts += monthly.ACCOUNT["cn"].pack(i,0,0,*(pb if k=="pb" else math.nan for k in keys),
                                              *([0]*len(keys)))
    db.execute("CREATE TABLE items(key TEXT PRIMARY KEY,body BLOB NOT NULL) WITHOUT ROWID")
    store.save(db,"schema:available",dict(keys=keys,errors=[""]))
    for mode,fmt,data in (("price",monthly.TAPE,price),("available",monthly.ACCOUNT["cn"],accounts)):
        store.put(db,monthly.name(mode,DAY),monthly.striped(data,fmt.size))


class FlatControlTests(unittest.TestCase):
    def compare(self,volume_flat):
        weights = dict(pb=1,relvol=1)
        if volume_flat:
            weights["quietvol"] = 1
        p = dict(lab.info("cn")["defaults"],weights=weights,slots=2)
        lab.validate_params(p,lab.info("cn"))
        members = {k:[k,"SH",100,""] for k in CODES}
        with closing(sqlite3.connect(":memory:")) as db:
            panel(db,volume_flat)
            matrix = monthly.read(db,CODES,"2024-02-29",DAY,p)
            snap = lab.section(matrix,members,p,DAY,verbose=False)
            self.assertTrue(snap["valid"])
            for row in snap["rows"]:
                self.assertEqual("priceRank" in row,not volume_flat)
            expected = CODES[-2:][::-1]
            for name,field in (("score","main"),("control","volume"),("fundamental","financial")):
                want = [] if field==("volume" if volume_flat else "financial") else expected
                with self.subTest(engine="reference",field=field):
                    self.assertEqual([k for k,_ in blend._order(snap,name)[:2]],want)
            if fast.np is not None:
                _,main,control,financial,*_ = fast.Replay(db,CODES,members,p).period(DAY,[],False)
                with self.subTest(engine="accelerated"):
                    self.assertEqual([k for k,_ in main],expected)
                    self.assertEqual(control if volume_flat else financial,[])
                    self.assertEqual([k for k,_ in (financial if volume_flat else control)],expected)

    def test_opposite_volume_factors_cancel_only_the_volume_control(self):
        self.compare(True)

    def test_equal_pb_does_not_buy_the_first_tickers_in_financial_control(self):
        self.compare(False)


class QuintileTests(unittest.TestCase):
    @staticmethod
    def diagnostics(sign, *, accelerated=False):
        # Thirty-nine tied names occupy the first 4 groups and 7 of the last 8
        # positions. Their mean return is zero whichever codes win or lose.
        ranked = [(code,1. if i<39 else 0.) for i,code in enumerate(CODES)]
        returns = [sign*.2]*8+[-sign*.2]*8+[0.]*23+[-.10]
        window = ["2024-02-01","2024-03-07"]
        if accelerated:
            np = fast.np
            scores = np.array([v for _,v in ranked])
            return fast.diagnostics(DAY,window,{"blend":scores},np.array(returns),
                                    np.zeros(len(returns),bool))["blend"]
        matrix = lab.Matrix(CODES,[DAY])
        for j,v in enumerate(returns):
            matrix.values["forward"][j] = v
        rows = [dict(code=k) for k in CODES]
        return lab.ForwardRanks(rows,matrix,DAY,window).observation(ranked)

    def test_equal_scores_cannot_generate_a_spread_by_stock_code(self):
        for accelerated in ([False,True] if fast.np is not None else [False]):
            with self.subTest(accelerated=accelerated):
                a,b = [self.diagnostics(s,accelerated=accelerated) for s in (1,-1)]
                self.assertAlmostEqual(a["ic"],b["ic"])
                for obs in (a,b):
                    self.assertEqual(obs["n"],40)
                    self.assertEqual(len(obs["groups"]),5)
                    for actual,expected in zip(obs["groups"],[0,0,0,0,-.1/8]):
                        self.assertAlmostEqual(actual,expected)
                    self.assertAlmostEqual(obs["spread"],.1/8)

    def test_missing_endpoints_do_not_shift_the_remaining_names_to_higher_buckets(self):
        # Of 39 tied leaders, 9 have no quote and 10 have an endpoint limit.
        # The 20 visible ones each retain 7/39 of a slot in the final group.
        ranked = [(k,1. if i<39 else 0.) for i,k in enumerate(CODES)]
        forward = [math.nan]*9+[.5]*10+[0.]*20+[-.1]
        blocked = [False]*9+[True]*10+[False]*21
        matrix = lab.Matrix(CODES,[DAY])
        for i,value in enumerate(forward):
            matrix.values["forward"][i] = value
            matrix.blocked[i] = int(blocked[i])
        rows = [dict(code=k) for k in CODES]
        window = ["2024-02-01","2024-03-07"]
        observations = [lab.ForwardRanks(rows,matrix,DAY,window).observation(ranked)]
        if fast.np is not None:
            np = fast.np
            scores = np.array([v for _,v in ranked])
            observations.append(fast.diagnostics(DAY,window,{"blend":scores},np.array(forward),
                                                 np.array(blocked))["blend"])
        for obs in observations:
            self.assertEqual((obs["count"],obs["n"],obs["noQuote"],obs["blocked"]),(40,21,9,10))
            self.assertAlmostEqual(obs["ic"],1.)
            self.assertAlmostEqual(obs["groups"][-1],-.1/(1+20*7/39))

    @unittest.skipIf(fast.np is None,"optional NumPy path")
    def test_cached_order_reranks_ties_in_each_available_sample(self):
        np = fast.np
        rng = np.random.default_rng(7)
        window = ["2024-02-01","2024-03-07"]
        for drop,halt in [(0,0),(5,0),(0,6),(5,6),(10,11)]:
            matrix = lab.Matrix(CODES,[DAY])
            scores = {k:rng.integers(-4,5,len(CODES)).astype(float) for k in ("blend","pb")}
            future = rng.integers(-8,8,len(CODES))/100
            flags = np.zeros(len(CODES),bool)
            indices = rng.permutation(len(CODES))
            future[indices[:drop]] = np.nan
            flags[indices[drop:drop+halt]] = True
            for i,v in enumerate(future):
                matrix.values["forward"][i] = v
                matrix.blocked[i] = int(flags[i])
            order = np.argsort(-scores["blend"],kind="stable")
            diagnostics = fast.diagnostics(DAY,window,scores,future,flags,order)
            ref = lab.ForwardRanks([dict(code=k) for k in CODES],matrix,DAY,window)
            for key,values in scores.items():
                ranked = sorted(zip(CODES,values.tolist()),key=lambda item:-item[1])
                self.assertEqual(diagnostics[key],ref.observation(ranked),(key,drop,halt))

    def test_endpoint_filter_can_reverse_the_sign_of_rank_ic(self):
        # Keep both directions visible when exclusions materially change the result.
        codes = [str(i) for i in range(100)]
        matrix = lab.Matrix(codes,[DAY])
        for i in range(len(codes)):
            if i%5<3:
                matrix.values["forward"][i] = .1-.002*i if i%5==0 else -.5+.01*i
                matrix.blocked[i] = int(i%5!=0)
        rows = [dict(code=k) for k in codes]
        ranking = [(k,100-i) for i,k in enumerate(codes)]
        frame = lab.ForwardRanks(rows,matrix,DAY,["2024-02-01","2024-03-07"])
        first = frame.observation(ranking)
        result = factor_lab.summarize([first])
        self.assertEqual((result["n"],result["used"],result["total"]),(20,20,100))
        self.assertEqual((result["noQuote"],result["blocked"]),(40,40))
        self.assertAlmostEqual(result["ic"],1.)
        self.assertLess(result["rawIc"],-.61)
        # A month with good quotes but fewer than 20 usable endpoints must
        # not change the raw comparison on exactly the accepted months.
        second = dict(first,date="2024-02-29",ic=None,rawIc=1.,n=19,blocked=41,groups=[],spread=None)
        combined = factor_lab.summarize([first,second])
        self.assertEqual((combined["months"],combined["rawMonths"]),(1,2))
        self.assertEqual(combined["used"],20)
        self.assertAlmostEqual(combined["sameMonthsRawIc"],first["rawIc"])
        self.assertGreater(combined["rawIc"],0.)


class ReturnPathTests(unittest.TestCase):
    def test_total_loss_cannot_turn_undefined_daily_returns_into_lower_risk(self):
        days = ["2024-01-31","2024-02-01","2024-03-01","2024-04-30"]
        for end in (3,4):
            with self.subTest(end=end):
                stats = performance.path_stats([1.,1.1,0.,0.][:end],days[:end])
                self.assertEqual((stats["total"],stats["annual"],stats["drawdown"]),(-1.,-1.,-1.))
                self.assertEqual((stats["peak"],stats["trough"]),(days[1],days[2]))
                self.assertIsNone(stats["volatility"])
                self.assertIsNone(stats["sharpe"])
        control = performance.path_stats([1.,1.1,.1,.1],days)
        self.assertGreater(control["volatility"],0)
        self.assertTrue(math.isfinite(control["sharpe"]))
