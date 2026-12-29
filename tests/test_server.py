"""HTTP acceptance checks, using a local ephemeral port. Never touches the live instance."""
import gzip
import app
import http.client
import json
import threading
import unittest
from unittest.mock import patch

from app import APP,ASSETS,Handler,LocalHTTP,main
from research.market import ASOF,DB,connect,history_end
from research.rules import Settings


class LocalServiceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.http=LocalHTTP(0)
        cls.worker=threading.Thread(target=cls.http.serve_forever,kwargs={"poll_interval":.05},daemon=True)
        cls.worker.start()

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.http.server_close()
        cls.worker.join(timeout=2)

    def req(self,path,payload=None,status=200,headers=None):
        h={"Accept-Encoding":"gzip"}
        method="GET"
        if payload is not None:
            h["Content-Type"]="application/json"
            payload=json.dumps(payload).encode("utf-8")
            method="POST"
        h.update(headers or {})
        con=http.client.HTTPConnection("127.0.0.1",self.http.server_port,timeout=25)
        try:
            con.request(method,path,body=payload,headers=h)
            r=con.getresponse()
            body=r.read()
            if r.getheader("Content-Encoding")=="gzip":
                body=gzip.decompress(body)
            self.assertEqual(r.status,status,body[:170])
            self.assertEqual(r.getheader("Cache-Control"),"no-store")
            self.assertIn("frame-ancestors 'none'",r.getheader("Content-Security-Policy"))
            if "application/json" in r.getheader("Content-Type"):
                return json.loads(body)
            return body
        finally:
            con.close()

    def test_etf_history_rejects_unknown_input_and_requires_local_post(self):
        path="/api/etf-history"
        origin={"Origin":f"http://127.0.0.1:{self.http.server_port}"}
        for name in ("/etfhistory.js","/etfhistory.css","/etftoday.js"):
            self.assertTrue(self.req(name))
        with patch("app.etf_sync.status",return_value={"ready":False}):
            self.assertFalse(self.req(path+"?view=status")["ready"])
        with patch("app.etf_history.query",return_value={"scope":"wide"}) as query:
            self.req(path+"?scope=all&scope=wide",status=400)
            self.req(path+"?url=xx",status=400)
            self.req(path+"?view=status&scope=all",status=400)
            query.assert_not_called()
            self.assertEqual(self.req(path+"?scope=wide&start=2026-06-01&end=2026-06-05")["scope"],"wide")
            query.assert_called_once_with(scope="wide",start="2026-06-01",end="2026-06-05")
            self.req(path+"?scope=wide&start=2026-06-01&end=2026-06-05&basis=close")
            query.assert_called_with(scope="wide",start="2026-06-01",end="2026-06-05",basis="close")
        self.req(path+"?basis=unknown",status=400)
        self.req(path,{"action":"sync"},status=403)
        self.req(path,{"action":"sync","span":"10","file":"elsewhere"},status=400,headers=origin)
        with patch("app.etf_sync.control",return_value={"job":{"running":True}})as job:
            self.assertTrue(self.req(path,{"action":"sync","span":"all"},headers=origin)["job"]["running"])
            job.assert_called_once_with({"action":"sync","span":"all"})

    def test_blend_routes_and_manual_sync_require_local_origin(self):
        from pathlib import Path
        for f in ("blend.js","blendview.js","blend.css"):
            self.assertIn("/"+f,ASSETS)
            self.assertTrue(self.req("/"+f))
        info=self.req("/api/info")["blend"]
        self.assertEqual(info["defaults"]["basis"],"strict")
        self.assertIn("pe",info["metrics"])
        self.assertEqual(len(info["pools"]["all"]["codes"]),150)
        route="/api/fundamentals"
        origin={"Origin":f"http://127.0.0.1:{self.http.server_port}"}
        with patch("app.DB",Path(__file__)),patch("app.fundamentals.update.start",return_value={"running":True}) as start:
            with patch("app.fundamentals.update.status",return_value={"ready":False}):
                self.assertFalse(self.req(route)["ready"])
            self.req(route,{"sync":True},status=403)
            self.req(route,{"sync":1},status=400,headers=origin)
            self.req(route,{"sync":True,"path":"external"},status=400,headers=origin)
            start.assert_not_called()
            self.assertTrue(self.req(route,{"sync":True},headers=origin)["running"])
            start.assert_called_once_with()
        params={"weights":{"pb":30,"turn20":70},"basis":"lagged"}
        with patch("app.DB",Path(__file__)),patch("app.blend.run",return_value={"effective":5}) as run:
            self.assertEqual(self.req("/api/blend",params),{"effective":5})
            run.assert_called_once_with(params)
            run.side_effect=OSError
            self.req("/api/blend",params,status=409)
        with patch("app.DB",Path("tests/no-local-database.sqlite3")):
            self.req("/api/blend",params,status=409)
            self.req(route,{"sync":True},status=409,headers=origin)

    def test_market_universes_are_isolated_and_only_local_posts_can_write(self):
        route="/api/breadth"
        self.assertIn("/breadth.js",ASSETS)
        self.assertIn(b"function marketParams",self.req("/breadth.js"))
        spec=self.req("/api/info")["breadth"]
        self.assertEqual(set(spec),{"cn","hk"})
        self.assertIn("BJ",spec["cn"]["boards"])
        self.assertIn("GEM",spec["hk"]["boards"])
        self.assertNotIn("turn20",spec["hk"]["metrics"])
        origin={"Origin":f"http://127.0.0.1:{self.http.server_port}"}
        for q in ("","?pool=cn&pool=hk","?pool=hk&path=local","?pool=xx"):
            self.req(route+q,status=400)
        with patch("app.breadth_sync.update.state",return_value={"ready":False}) as state:
            self.assertFalse(self.req(route+"?pool=hk")["ready"])
            state.assert_called_once_with("hk")
        for action in ("sync","pause","clear"):
            data={"pool":"hk","action":action}
            with patch("app.breadth_sync.update.control",return_value={"ready":False}) as start:
                self.req(route,data,status=403)
                self.req(route,data,status=403,headers={"Origin":"https://example.net"})
                start.assert_not_called()
                self.assertFalse(self.req(route,data,headers=origin)["ready"])
                start.assert_called_once_with(data)
        with patch("app.breadth_store.meta",return_value={}),patch("app.breadth.run",return_value={"region":"hk"}) as run:
            self.assertEqual(self.req("/api/blend",{"pool":"hk"}),{"region":"hk"})
            run.assert_called_once_with({"pool":"hk"})
            self.assertEqual(self.req("/api/blend",{"pool":"hk"},headers=origin),{"region":"hk"})
            self.assertTrue(callable(run.call_args.kwargs["check"]))

    def test_gzip_replays_reuse_exact_parameters_only_within_one_generation(self):
        origin = {"Origin":f"http://127.0.0.1:{self.http.server_port}"}
        route = "/api/blend"
        request = dict(pool="cn",weights={"pb":40,"momentum":60})
        status = dict(ready=True,fetched="first",fingerprint="a")
        def calculate(params,check):
            check()
            return dict(fetched=status["fetched"],params=params)
        with patch("app._replays",app.OrderedDict()) as cache,patch("app.breadth_store.meta",return_value=status), \
                patch("app.breadth.run",side_effect=calculate) as run:
            for _ in range(2):
                self.assertEqual(self.req(route,request,headers=origin)["params"],request)
            self.assertEqual(run.call_count,1)
            self.req(route,dict(request,slip=10),headers=origin)
            self.req(route,dict(request,pool="hk"),headers=origin)
            self.req(route,dict(request,view="screen"),headers=origin)
            self.req(route,dict(request,on="2024-05-31"),headers=origin)
            self.assertEqual((run.call_count,len(cache)),(5,3))
            status["fingerprint"]="b"
            self.req(route,request,headers=origin)
            status["fetched"]="second"
            self.assertEqual(self.req(route,request,headers=origin)["fetched"],"second")
            self.assertEqual(run.call_count,7)
            with patch("app.breadth_sync.update.control",return_value={}):
                self.req("/api/breadth",dict(pool="cn",action="clear"),headers=origin)
                self.assertFalse(cache)
            with patch("app.REPLAY_BYTES",5):
                self.req(route,request,headers=origin)
                self.assertFalse(cache)
            for i in range(12):
                self.req(route,dict(request,slip=i),headers=origin)
            self.assertEqual(len(cache),8)
            self.assertLessEqual(sum(map(len,cache.values())),app.REPLAY_BYTES)

    def test_research_library_and_simulation_routes(self):
        for path in ("invest.css","sections.js","library.js","diagnostics.js","single.js"):
            self.assertIn("/"+path,ASSETS)
            self.assertTrue(self.req("/"+path))
        self.assertIn("588170",self.req("/api/info")["library"]["funds"])
        group=self.req("/api/constituents?code=cs931743")
        self.assertEqual(group["members"]["002371"],"北方华创")
        self.req("/api/constituents?code=invalid",status=400)
        self.req("/api/simulate",dict(code="159516",model="lowvol"),status=400)
        payload=dict(code="588170",period="all",model="cross")
        with patch("app.simulation.run",return_value=payload) as run:
            self.assertEqual(self.req("/api/simulate",payload),payload)
            run.assert_called_once_with(payload)
        with patch("app.simulation.run",side_effect=OSError):
            self.req("/api/simulate",payload,status=502)
        self.req("/api/checks",dict(code="159516"),status=400)

    def test_state_watch_and_allocation_contracts(self):
        payload={"codes":["159516","588170"]}
        for endpoint, function, arg in [
            ("/api/etf-shares?codes=159516,588170","shares",payload["codes"]),
            ("/api/etf-pulse?codes=159516,588170","pulse",payload["codes"]),
            ("/api/etf-replay?code=510500","replay","510500"),
            ("/api/etf-reference?code=588170","reference","588170"),
        ]:
            with patch("app.etf_monitor."+function,return_value=payload) as fetch:
                self.assertEqual(self.req(endpoint),payload)
                fetch.assert_called_once_with(arg)
        with patch("app.officials.headlines",return_value={"sources":{}}):
            self.assertEqual(self.req("/api/officials"),{"sources":{}})
        with patch("app.rotation.run",return_value=payload) as run:
            self.assertEqual(self.req("/api/rotation",payload),payload)
            run.assert_called_once_with(payload)
        self.req("/api/etf-shares?codes=159516,159516",status=400)
        self.req("/api/etf-pulse?codes=601857",status=400)
        self.req("/api/etf-replay?code=601857",status=400)
        self.req("/api/etf-replay?code=510300&code=510500",status=400)
        self.req("/api/etf-reference?code=600000",status=400)
        self.req("/api/rotation",{"codes":["159516"]},status=400)
        self.req("/api/rotation",status=404)

    def test_financials_contract(self):
        self.assertTrue(self.req("/api/info")["quoteDetails"])
        self.assertTrue(self.req("/quotedetail.js"))
        with patch("app.financials.financials",return_value={"code":"00981","reports":[]}) as fetch:
            for s in ("","?code=159516","?code=588170","?code=bad","?code=00981&x=",
                      "?code=00981&code=603986","?code=00981&code="):
                self.req("/api/financials"+s,status=400)
            self.assertEqual(self.req("/api/financials?code=00981")["code"],"00981")
            fetch.assert_called_once_with("00981")
            self.req("/api/financials?code=00981&depth=long")
            fetch.assert_called_with("00981",expanded=True)
            self.req("/api/financials?code=00981&depth=all",status=400)
        with patch("app.financials.financials",side_effect=OSError):
            self.req("/api/financials?code=688825",status=502)

    def test_valuation_history_contract(self):
        self.assertTrue(self.req("/api/info")["valuationHistory"])
        self.assertTrue(self.req("/valuation.js"))
        with patch("app.valuation.history",return_value={"code":"02513","keys":["pb"]}) as fetch:
            for s in ("","?code=159516","?code=588170","?code=hk02513","?code=02513&x=",
                      "?code=02513&metric=ps","?code=02513&metric=pe&metric=pb","?code=02513&metric=",
                      "?code=00981&code=603986","?code=00981&code=","?metric=pe","?code=600000&metric=x"):
                self.req("/api/valuation"+s,status=400)
            self.assertEqual(self.req("/api/valuation?code=02513")["keys"],["pb"])
            fetch.assert_called_once_with("02513","pb")
        with patch("app.valuation.history",side_effect=OSError):
            self.req("/api/valuation?code=688825&metric=pe_static",status=502)

    def test_announced_pb_requires_a_single_mainland_listing(self):
        self.assertTrue(self.req("/api/info")["disclosedPB"])
        self.assertTrue(self.req("/valuegroup.js"))
        with patch("app.valuation.disclosed",return_value={"code":"688825","pbNotice":{}}) as fetch:
            for query in ("code=02513&basis=notice","code=159516&basis=notice","code=688825&basis=",
                          "code=600000&metric=pe&basis=notice","code=600000&basis=notice&basis=source",
                          "code=600000&basis=invalid","basis=notice"):
                self.req("/api/valuation?"+query,status=400)
            data=self.req("/api/valuation?code=688825&metric=pb&basis=notice")
            self.assertIn("pbNotice",data)
            fetch.assert_called_once_with("688825")
        with patch("app.valuation.disclosed",side_effect=ValueError):
            self.req("/api/valuation?code=688825&basis=notice",status=502)

    def test_volume_lab_contract(self):
        from pathlib import Path
        meta=self.req("/api/info")
        self.assertIn("turn20",meta["volumeFactors"])
        self.assertTrue(self.req("/factorlab.js"))
        self.assertTrue(self.req("/volume.js"))
        with patch("app.volume_profile.profile",return_value={"code":"588170"}) as fetch:
            self.assertEqual(self.req("/api/volume-profile?code=588170"),{"code":"588170"})
            fetch.assert_called_once_with("588170")
        for s in ("","?code=bad","?code=588170&code=159516","?code=588170&extra=bad"):
            self.req("/api/volume-profile"+s,status=400)
        with patch("app.volume_profile.profile",side_effect=OSError):
            self.req("/api/volume-profile?code=159516",status=502)
        for key, rule in meta["volumeFactors"].items():
            self.assertEqual(rule["name"],meta["models"][key])
            self.assertIn(key,meta["factors"])
            self.assertNotIn(key,meta["trends"])
        with patch("app.DB",Path(__file__)),patch("app.factor_lab.analyze",return_value={"model":"relvol"}) as call:
            self.assertEqual(self.req("/api/factor-lab?model=relvol&horizon=20")["model"],"relvol")
            call.assert_called_once_with(model="relvol",horizon="20")
            for query in ["x=42","scope=all&scope=510100","__dict__=x","horizon=5&horizon="]:
                self.req("/api/factor-lab?"+query,status=400)
            call.assert_called_once()
        self.req("/api/factor-lab",{},status=404)
        payload={"settings":{"model":"relvol","slots":10},"horizon":5}
        with patch("app.DB",Path(__file__)),patch("app.factor_lab.pools",return_value=[{"scope":"all"}]) as pools:
            self.assertEqual(self.req("/api/factor-pools",payload),[{"scope":"all"}])
            pools.assert_called_once_with(Settings(model="relvol",slots=10),5)
        self.req("/api/factor-pools",{},status=400)
        self.req("/api/factor-pools",payload|{"extra":0},status=400)

    def test_match_contract_and_failures(self):
        for bad in ("","1234","sh000001","999999","%2E%2E%2F","00001z"):
            self.req("/api/match?code="+bad,status=400)
        mock={"code":"00700","state":"short","count":21,"rows":[]}
        with patch("app.matcher.match",return_value=mock) as matcher:
            self.assertEqual(self.req("/api/match?code=00700"),mock)
            matcher.assert_called_once_with("00700")
            self.assertEqual(self.req("/api/match?code=00700&catalog=base&period=custom&start=2022-01-01&end=2024-12-31"),mock)
            matcher.assert_called_with("00700",catalog="base",period="custom",start="2022-01-01",end="2024-12-31")
        for query in ("period=no","period=custom","start=2024-13-01","catalog=unknown","start=2024-02-20&end=2024-01-10"):
            self.req("/api/match?code=601857&"+query,status=400)
        with patch("app.matcher.match",side_effect=OSError("upstream unavailable")):
            response=self.req("/api/match?code=600000",status=502)
            self.assertIn("日线",response["error"])
        self.assertIn(b"matchAction",self.req("/matcher.js"))
        self.assertIn(b".match-summary",self.req("/matcher.css"))

    def test_lightweight_comparison_and_batch_routes(self):
        sample={"code":"601857","state":"short"}
        with patch("app.matcher.match",return_value=sample) as match:
            self.assertEqual(self.req("/api/match-summary?code=601857&period=3y&catalog=all"),sample)
            match.assert_called_once_with("601857",period="3y",catalog="all",brief=True)
            self.req("/api/match-summary?code=001",status=400)
        with patch("app.matcher.closes",return_value=sample) as closes:
            self.assertEqual(self.req("/api/closes?code=sh000300"),sample)
            closes.assert_called_once_with("sh000300")
        with patch("app.matcher.closes",side_effect=ValueError("bad")):
            self.req("/api/closes?code=600000",status=502)

    def test_history_update_needs_an_explicit_local_post(self):
        origin={"Origin":f"http://127.0.0.1:{self.http.server_port}"}
        with patch("app.history_updates.start",return_value={"phase":"checking"}) as start:
            self.req("/api/storage",{"action":"historyStart"},status=403)
            self.req("/api/storage",{"action":"historyStart","path":"other"},headers=origin,status=400)
            self.req("/api/storage",{"action":"historyStatus"},headers=origin)
            start.assert_not_called()
            self.assertEqual(self.req("/api/storage",{"action":"historyStart"},headers=origin)["phase"],"checking")
            start.assert_called_once_with()

    def test_distribution_sync_is_a_specific_local_post(self):
        origin={"Origin":f"http://127.0.0.1:{self.http.server_port}"}
        req={"action":"syncDistributions"}
        with patch("app.sync_distributions",return_value={"rights":{"ready":True}}) as sync:
            self.req("/api/storage",req,status=403)
            self.req("/api/storage",dict(req,end="2030-01-01"),headers=origin,status=400)
            sync.assert_not_called()
            self.assertTrue(self.req("/api/storage",req,headers=origin)["rights"]["ready"])
            sync.assert_called_once_with()

    def test_repeat_launch_uses_one_service(self):
        port=self.http.server_port
        with self.assertRaises(OSError):
            with LocalHTTP(port):
                self.fail("a second listener accepted the same port")
        with patch("sys.argv",["app.py","--port",str(port),"--view","pool","--open"]), \
             patch("app.webbrowser.open") as launch:
            main()
            launch.assert_called_once_with(f"http://127.0.0.1:{port}/#pool")
        with patch("sys.argv",["app.py","--port",str(port),"--open"]), patch("app.webbrowser.open") as launch:
            main()
            launch.assert_called_once_with(f"http://127.0.0.1:{port}/")
        self.assertEqual(self.req("/api/ready")["app"],APP)

    @patch("app.remember_port")
    @patch("app.desktop_ports",return_value=app.DESKTOP_PORTS)
    def test_upgrade_keeps_legacy_session_and_respects_a_pinned_port(self, ports, save):
        for previous in ("Guanlan/1","Guanlan/2","Guanlan/3","Guanlan/4","Guanlan/5","Guanlan/6","Guanlan/7"):
            with patch("sys.argv",["app.py","--view","factors","--open"]), \
                    patch("app.webbrowser.open") as launch,patch("app.LocalHTTP",side_effect=OSError) as bind, \
                    patch("app.running_version",side_effect=[previous,Handler.server_version]):
                main()
                self.assertEqual([c.args[0] for c in bind.call_args_list],[8765,8766])
                launch.assert_called_once_with("http://127.0.0.1:8766/#strategies/factors/relvol")
        for args,version in ((["--port","8765","--open"],"Guanlan/1"),(["--open"],"Other")):
            with patch("sys.argv",["app.py",*args]),patch("app.webbrowser.open") as launch, \
                    patch("app.LocalHTTP",side_effect=OSError) as bind,patch("app.running_version",return_value=version):
                with self.assertRaises(SystemExit):
                    main()
                bind.assert_called_once_with(8765)
                launch.assert_not_called()

    def test_new_views_are_discoverable_validated_and_tolerate_source_failure(self):
        info=self.req("/api/info")
        self.assertTrue(all(info.get(k) for k in ("stockTree","capitalFlow","seatWatch","fundCenter")))
        self.assertEqual(info["library"]["trading"]["159516"],"T+1")
        self.assertIn("161725",info["library"]["lof"])
        self.assertGreater(len(self.req("/api/stock-tree")["stocks"]),4500)
        for path,target,args in [
            ("/api/fund-changes","research.fundroom.changes",()),
            ("/api/funds?kind=lof","research.fundroom.directory",("lof",)),
            ("/api/fund-history?code=000198","research.fundroom.history",("000198",)),
            ("/api/seats?date=2026-12-28&code=603986","research.seats.board",("2026-12-28","603986")),
            ("/api/capital-flow?code=603986","research.capital.history",("603986",))]:
            with self.subTest(path=path),patch(target,return_value={"rows":[]}) as method:
                self.assertEqual(self.req(path),{"rows":[]})
                method.assert_called_once_with(*args)
                method.side_effect=LookupError("service unavailable")
                self.req(path,status=502)
        with patch("research.seats.board", return_value={"rows":[]}) as lookup:
            self.req("/api/seats?date=2026-12-29&code=603986&refresh=1")
            lookup.assert_called_once_with("2026-12-29","603986",refresh=True)
        with patch("research.capital.history", return_value={"rows":[]}) as lookup:
            self.req("/api/capital-flow?code=603986&series=trades&refresh=1")
            lookup.assert_called_once_with("603986",series="trades",refresh=True)
        for path in ("seats?refresh=2","capital-flow?code=603986&series=made-up",
                     "capital-flow?code=603986&refresh=0","fund-changes?kind=lof","funds?kind=x","fund-history?code=001","stock-tree?code=002",
                     "capital-flow?code=159516","seats?date=2026-02-31",
                     "funds?kind=otc&kind=lof","capital-flow?code=603986&url=example.org"):
            self.req("/api/"+path,status=400)

    @patch("app.remember_port")
    @patch("app.desktop_ports",return_value=app.DESKTOP_PORTS)
    def test_three_desktop_versions_can_coexist(self, ports, save):
        with patch("sys.argv",["app.py","--view","flow","--open"]), \
                patch("app.webbrowser.open") as launch,patch("app.LocalHTTP",side_effect=OSError) as bind, \
                patch("app.running_version",side_effect=["Guanlan/1","Guanlan/5",Handler.server_version]):
            main()
            self.assertEqual([c.args[0] for c in bind.call_args_list],[8765,8766,8767])
            launch.assert_called_once_with("http://127.0.0.1:8767/#strategies/flow")

    def test_hk_board_catalog_and_rank_routes(self):
        directory={"names":{"00700":["腾讯控股"],"08000":["样本"]},"gem":["08000"],"date":"2026-12-28"}
        with patch("app.hk_directory.directory",return_value=directory):
            self.assertEqual(self.req("/api/hk-names"),directory)
        with patch("app.hk_directory.directory",side_effect=ValueError("unavailable")):
            self.req("/api/hk-names",status=502)
        quotes={"books":[{"code":"hk00700","last":10}],"issues":{},"received":"2026-12-24T12:08:00+08:00"}
        with patch("app.hk_rank",return_value=quotes) as rank:
            self.assertEqual(self.req("/api/hk-rank?codes=00700,08000&refresh=1&pb=1"),quotes)
            rank.assert_called_once_with(["00700","08000"],refresh=True,include_pb=True)
        with patch("app.hk_rank",side_effect=OSError("offline")):
            self.req("/api/hk-rank?codes=00700",status=502)
        self.req("/api/hk-rank?codes=600000",status=400)

    def test_stock_and_fund_history_options(self):
        with patch("app.tape",return_value={"rows":[]}) as chart:
            self.req("/api/tape?code=00700&period=month&basis=qfq&history=all")
            chart.assert_called_once_with("00700","month","qfq",full=True)
            self.req("/api/tape?code=510300&period=day")
            chart.assert_called_with("510300","day","raw",full=False)
            self.req("/api/tape?code=510300&period=m5&history=all",status=400)
            self.req("/api/tape?code=600519&period=day&history=200",status=400)
            self.req("/api/tape?code=600519&period=day&history=all&history=all",status=400)
            self.assertEqual(chart.call_count,2)

    def test_index_company_and_selection_routes(self):
        catalog=self.req("/api/info")["benchmarks"]
        self.assertTrue(any(i["symbol"]=="sh000680" and i["funds"] for i in catalog))
        with patch("app.cn_directory.directory",return_value={"names":{"000001":["平安银行"]}}):
            self.assertEqual(self.req("/api/cn-names")["names"]["000001"],["平安银行"])
        with patch("app.cn_directory.initials",return_value={"600000":["浦发银行","pfyh"]}):
            self.assertEqual(self.req("/api/cn-names?initials=1")["names"]["600000"][1],"pfyh")
        with patch("app.cn_directory.initials",return_value={}):
            self.req("/api/cn-names?initials=1",status=502)
        with patch("app.cn_directory.directory",side_effect=ValueError):
            self.req("/api/cn-names",status=502)
        with patch("app.benchmarks.board",return_value={"books":[],"indices":[]}) as board:
            self.req("/api/index-snapshot?code=sh000300")
            board.assert_called_once_with("sh000300")
            self.req("/api/index-snapshot?code=000300",status=400)
        with patch("app.benchmarks.chart",return_value={"rows":[{"c":10}]}) as chart:
            self.assertEqual(self.req("/api/index-tape?code=sz399001&period=day")["rows"][0]["c"],10)
            chart.assert_called_once_with("sz399001","day")
            self.req("/api/index-tape?code=sz399006&period=week&history=all")
            chart.assert_called_with("sz399006","week",full=True)
            self.req("/api/index-tape?code=sz399006&period=line&history=all",status=400)
            self.req("/api/index-tape?code=sz399006&period=day&history=3000",status=400)
            self.req("/api/index-tape?code=sz000001",status=400)
            self.req("/api/index-tape?code=sh000001&basis=qfq",status=502)
        with patch("app.benchmarks.closing",return_value={"closing":True}):
            self.assertTrue(self.req("/api/index-close?code=cn980115")["closing"])
        with patch("app.snapshot",return_value={"books":[]}) as snap:
            self.req("/api/quotes?codes=600000&selected=hkHSI,cn980138,sh000001")
            snap.assert_called_once_with(["600000"],partial=True,indices=("hkHSI","sh000001"))
            self.req("/api/quotes?codes=600000&selected=sh999999",status=400)
            self.req("/api/quotes?selected=sh000001,sz399001")
            snap.assert_called_with([],partial=True,indices=("sh000001","sz399001"))

    def test_all_benchmarks_fit_in_one_page_without_relaxing_other_routes(self):
        items=self.req("/api/info")["benchmarks"]
        shown=[r["symbol"] for r in items if r["mode"]!="daily"]
        stocks=[str(i) for i in range(600000,600048)]
        path="/api/quotes?selected="+",".join(shown)+"&codes="+",".join(stocks)
        self.assertGreater(len(path),500)
        with patch("app.snapshot",return_value={"books":[]}) as snap:
            self.req(path)
            snap.assert_called_once_with(stocks,partial=True,indices=tuple(shown))
            self.req(path+"0"*1024,status=400)
            self.req("/api/info?v="+"0"*501,status=400)
            self.assertEqual(snap.call_count,1)

    def test_delivery_time_does_not_mutate_the_shared_quote_cache(self):
        import datetime as dt
        cached={"received":"2026-12-25T10:00:00+08:00","books":[],"indices":[]}
        now=dt.datetime.fromisoformat("2026-12-25T10:00:02.456+08:00")
        with patch("app.quote_time",return_value=now),patch("app.snapshot",return_value=cached), \
                patch("app.benchmarks.board",return_value=cached):
            for path in ("/api/quotes?codes=600000","/api/index-snapshot?code=sh000300"):
                response=self.req(path)
                self.assertEqual(response["received"],cached["received"])
                self.assertEqual(response["served_at"],now.isoformat(timespec="milliseconds"))
                self.assertNotIn("served_at",cached)

    def test_watch_reads_can_finish_while_a_backtest_owns_the_panel(self):
        from app import work
        from concurrent.futures import ThreadPoolExecutor
        origin={"Origin":f"http://127.0.0.1:{self.http.server_port}"}
        sample={"codes":["600000"],"revision":"example"}
        with patch("app.preferences.read_watch",return_value=sample), ThreadPoolExecutor(1) as pool:
            with work:
                future=pool.submit(self.req,"/api/storage",{"action":"watchRead"},headers=origin)
                self.assertEqual(future.result(timeout=3),sample)

    def test_static_inventory(self):
        for url in ASSETS:
            self.assertGreater(len(self.req(url)),100)
        self.req("/data/market.sqlite3",status=404)
        self.assertEqual(self.req("/api/ready"),{"app":APP,"end":ASOF})

    def test_storage_distinguishes_published_dates_from_newer_sync_targets(self):
        progress = {"through":"2026-12-24","ready":True,"partial":True,"pendingEnd":"2026-12-29",
                    "external":True,"total":5,"coverage":{"tapes":4,"traded":3},"signals":["hidden"]}
        with patch("app.breadth_sync.update.state",return_value=progress), \
             patch("app.fundamentals.update.status",return_value={"ready":True,"end":"2026-12-25","caps":7}):
            status = self.req("/api/storage")["datasets"]
        self.assertEqual(status["sample"]["end"],"2026-12-25")
        self.assertEqual(status["hk"]["through"],"2026-12-24")
        self.assertEqual(status["hk"]["pendingEnd"],"2026-12-29")
        self.assertEqual(status["cn"]["tapes"],4)
        self.assertEqual(status["cn"]["traded"],3)
        self.assertNotIn("signals",status["hk"])

    def test_management_actions_require_local_origin_and_explicit_routes(self):
        info=self.req("/api/storage")
        self.assertLessEqual(info["localBytes"],info["bytes"])
        self.assertEqual(sum(info["breakdown"].values()),info["bytes"])
        for private in ("settings.json","watchlist.json","market.sqlite3","actions.json.gz","reports/交易清单.csv"):
            from urllib.parse import quote
            self.req("/local/"+quote(private),status=404)
        self.req("/api/storage",{"action":"read"},status=403)
        self.req("/api/storage",{"action":"save"},headers={"Origin":"https://example.org"},status=403)
        origin={"Origin":f"http://127.0.0.1:{self.http.server_port}"}
        self.req("/api/storage",{"action":"open","path":"arbitrary"},headers=origin,status=400)
        self.req("/api/storage",{"action":"read","limit":"q"*65536},headers=origin,status=400)
        with patch("app.preferences.save_backup",return_value={"changed":True}) as save:
            request={"action":"save","values":{"sample":"x"*5000},"revision":"1"}
            self.assertTrue(self.req("/api/storage",request,headers=origin)["changed"])
            save.assert_called_once_with(request["values"],"1")
        with patch("app.release_memory") as clear:
            self.assertTrue(self.req("/api/storage",{"action":"release"},headers=origin)["ok"])
            clear.assert_called_once_with()

    def test_watchlist_files_are_only_accessible_via_local_origin(self):
        self.req("/api/storage",{"action":"watchRead"},status=403)
        origin={"Origin":f"http://127.0.0.1:{self.http.server_port}"}
        codes=[str(600000+i) for i in range(130)]+["00700"]
        spec={"action":"watchSave","codes":codes,"revision":""}
        result={"codes":codes,"revision":"saved"}
        with patch("app.preferences.save_watch",return_value=result) as save:
            self.req("/api/storage",spec,headers={"Origin":"https://example.org"},status=403)
            self.req("/api/storage",dict(spec,filename="bad"),headers=origin,status=400)
            self.assertEqual(self.req("/api/storage",spec,headers=origin),result)
            save.assert_called_once_with(codes,"")
        with patch("app.preferences.read_watch",return_value=result):
            self.assertEqual(self.req("/api/storage",{"action":"watchRead"},headers=origin),result)
            self.assertNotIn("codes",self.req("/api/info"))

    def test_broken_database_keeps_storage_available(self):
        import sqlite3
        from pathlib import Path
        with patch("app.DB",Path(__file__)),patch("app.connect",side_effect=sqlite3.DatabaseError("bad database")):
            info=self.req("/api/info")
            self.assertTrue(info["historyIssue"])
            self.assertFalse(info["available"]["test"])
            self.assertIn("localBytes",self.req("/api/storage"))

    def test_source_checkout_before_data_download(self):
        from pathlib import Path
        with patch("app.DB",Path("tests/no-database-for-unit-test.sqlite3")):
            info=self.req("/api/info")
            self.assertTrue(info["available"]["live"])
            self.assertFalse(info["available"]["test"])
            self.assertEqual(info["bars"],0)
            self.req("/api/pool",status=409)
            self.req("/api/factor-lab",status=409)
            self.req("/api/factor-pools",{"settings":{"model":"relvol"},"horizon":5},status=409)
            self.req("/api/run",{},status=409)
            self.req("/api/run",{"slots":-5},status=400)
            self.req("/api/run",{},headers={"Content-Type":"text/plain"},status=400)
            self.req("/api/scan",{"settings":{}},status=400)
            self.req("/api/scan",{"settings":{},"day":ASOF},status=409)
            self.assertEqual(self.req("/api/validate",Settings().dump()),Settings().dump())
            self.req("/api/validate",{"model":"unknown"},status=400)

    @unittest.skipUnless(DB.is_file(),"requires the local daily panel")
    def test_summary_and_pool(self):
        info=self.req("/api/info")
        from contextlib import closing
        with closing(connect()) as db:
            count=db.execute("SELECT sum(rows) FROM daily").fetchone()[0]
            latest=db.execute("SELECT last FROM daily WHERE code='300308'").fetchone()[0]
        self.assertEqual((info["series"],info["bars"]),(265,count))
        self.assertEqual((info["referenceEnd"],info["end"],info["settings"]["end"]),(ASOF,history_end(),history_end()))
        self.assertEqual(len(info["universe"]),150)
        pool=self.req("/api/pool")
        self.assertEqual(len(pool["rows"])+len(pool["missing"]),60)
        self.assertEqual(pool["date"],info["end"])
        bars=self.req("/api/stock?code=300308")
        self.assertEqual(bars["bars"][-1][0],min(latest,info["end"]))
        self.assertEqual(len(bars["keys"]),len(bars["bars"][0]))
        self.assertEqual(self.req("/api/evidence")["external"]["groups"]["all"]["n"],40)
        self.req("/api/stock?code=unknown",status=400)

    @unittest.skipUnless(DB.is_file(),"requires the local daily panel")
    def test_run_and_dates(self):
        params=Settings(start="2024-12-16",end="2025-01-17").dump()
        s=self.req("/api/run",params)["summary"]
        self.assertGreater(s["sessions"],12)
        lab=self.req("/api/models",params)
        self.assertEqual(len(lab["models"]),38)
        self.assertAlmostEqual(lab["models"]["confirm"]["total"],s["total"])
        for obj in lab["models"].values():
            self.assertEqual(len(obj["nav"]),len(lab["days"]))
            self.assertEqual(obj["nav"][0],1)
            self.assertAlmostEqual(obj["nav"][-1]-1,obj["total"],places=7)
        r=self.req("/api/scan",{"settings":params,"day":"2024-12-22"})
        self.assertEqual(r["date"],"2024-12-20")
        self.assertGreaterEqual(len(r["rows"]),r["count"])
        self.assertEqual(len(self.req("/api/compare",params)["events"]),4)
        for bad in ({"capital":0},{"window":.3},{"end":"2031-12-31"},{"missing":0}):
            self.req("/api/run",bad,status=400)
        self.req("/api/scan",{"settings":params,"day":"2030-01-03"},status=400)

    def test_source_failure_and_input_guard(self):
        with patch("app.snapshot",side_effect=OSError("offline")):
            self.req("/api/quotes?codes=000001",status=502)
        with patch("app.tape",side_effect=ValueError("no bars")):
            self.assertEqual(self.req("/api/tape?code=600519",status=502)["error"],"no bars")
        self.req("/api/indicator",{},status=400)
        self.req("/api/stop",{"stop":True},status=403)
        self.req("/api/run",{},headers={"Content-Type":"text/plain"},status=400)
        self.req("/api/ready",headers={"Origin":"https://example.org"},status=403)
        self.req("/api/ready",headers={"Host":"example.org"},status=403)
        self.assertEqual(self.req("/api/ready")["app"],APP)
