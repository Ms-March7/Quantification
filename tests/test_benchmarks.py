"""Public data adapters run offline against small fixtures in this suite."""
import datetime as dt
import io
import json
import unittest
import zipfile
from unittest.mock import patch
from urllib.error import HTTPError

from research import benchmarks as bench, quotes, tape, cn_directory as directory, preferences

AT=dt.datetime(2026,12,25,10,3,0,tzinfo=quotes.CN)
BARS=[["2026-12-24",9,10,11,8,3,{},None,1.1],["2026-12-25",10,11,12,10,6,{},None,2.2]]


def raw_book(code,price,prev):
    cells=[""]*58
    cells[1:6]=["测试",code[2:],str(price),str(prev),str(prev)]
    cells[30]="20261225100300" if not code.startswith("hk") else "2026/12/25 10:03:00"
    cells[33:35]=[str(price+1),str(prev-1)]
    cells[36:38]=["12000","2400"]
    cells[57]="2400.142"
    return ('v_'+code+'="'+'~'.join(cells)+'";\n').encode("gb18030")


class BenchmarkTest(unittest.TestCase):
    def setUp(self):
        bench.release()
        tape.release()
        self.guard=patch.dict(bench._cooldown,{"cn":0,"cs":0})
        self.guard.start()

    def tearDown(self):
        self.guard.stop()
        bench.release()
        tape.release()

    def test_primary_symbols_and_direct_links(self):
        items=bench.catalog()
        top=tuple(key for key,i in items.items() if i["group"]=="主要指数")
        self.assertEqual(top,quotes.INDICES)
        rows=[(f["code"],key) for key,i in items.items() for f in i["funds"]]
        linked=dict(rows)
        self.assertEqual(len(rows),len(linked))
        self.assertEqual([linked[k] for k in "510210 159903 159915 589000 563800 510300 510500 512100".split()],list(top))
        self.assertEqual([linked[k] for k in "588170 159516 159995 588000 589060".split()],
                         ["cs950125","cs931743","sz980017","sh000688","sh000681"])
        self.assertIn("cn980138",items)
        self.assertTrue(all(len(i["funds"])<=64 for i in items.values()))
        self.assertFalse(items["sz399106"]["funds"])
        for key in ("000001","sz000001","hk00700","sh000001,sh000300","../x",None):
            with self.assertRaises(ValueError):
                bench.lookup(key)
        self.assertEqual(bench.live_symbols(["sh000001","cn980115","sh000001","bj899050"]),
                         ("sh000001","bj899050"))
        with self.assertRaises(ValueError):
            bench.live_symbols(["sh000001","cs999999"])

    def test_same_digits_do_not_cross_markets(self):
        raw=raw_book("sh000001",3000,2900)+raw_book("sz000001",12,11)+raw_book("hkHSI",22000,21500)
        rows=quotes.index_quotes(raw,AT)
        self.assertEqual([b["code"] for b in rows],["sh000001","hkHSI"])
        self.assertEqual(rows[0]["last"],3000)
        self.assertEqual(rows[0]["amount"],24001420)
        self.assertIsNone(rows[1]["volume"])
        self.assertNotIn("asks",rows[0])
        self.assertFalse(quotes.index_quotes(raw.replace(b"~000001~",b"~000002~"),AT,("sh000001",)))
        self.assertEqual(quotes.normalize("000001"),"sz000001")
        with self.assertRaises(ValueError):
            quotes.normalize("sh000001")

    def test_board_without_funds_is_still_readable(self):
        with patch.object(quotes,"fetch",return_value=raw_book("sz399106",20,19)) as get:
            result=bench.board("sz399106")
            self.assertEqual(result["books"],[])
            self.assertEqual(result["indices"][0]["code"],"sz399106")
            self.assertNotIn("cs950125",get.call_args.args[0])
        with patch.object(quotes,"snapshot",return_value={}) as snap:
            bench.board("sh000300")
            funds=snap.call_args.args[0]
            self.assertIn("510300",funds)
            self.assertNotIn("510500",funds)

    def test_candles_share_source_and_keep_index_units(self):
        with patch.object(quotes,"now",return_value=AT),patch.object(tape,"read_json",return_value={"day":BARS}) as get:
            day=bench.chart("sh000001","day")
            week=bench.chart("sh000001","week")
            hk=bench.chart("hkHSI","month")
        self.assertTrue(day["index"])
        self.assertEqual(day["basis"],"raw")
        self.assertEqual(get.call_count,2)
        self.assertEqual(day["reference"]["prev"],10)
        self.assertEqual(week["rows"][0]["a"],33000)
        self.assertEqual(week["rows"][0]["v"],9)
        self.assertIsNone(hk["rows"][0]["v"])
        self.assertIsNone(hk["reference"]["volume"])
        self.assertEqual(hk["rows"][0]["a"],33000)

    def sample_days(self,n=17):
        days=[dt.date(2026,12,25)-dt.timedelta(days=i) for i in range(31)]
        days=[d.isoformat() for d in days if d.weekday()<5][:n][::-1]
        return [[d,100+i,101+i,103+i,98+i,i+1,{},None,10+i] for i,d in enumerate(days)]

    def test_full_index_load_checks_seams_and_reuses_validated_pages(self):
        data=self.sample_days()
        pages=[{"day":r} for r in (data[-10:],data[3:13],data[:9])]
        with patch.object(bench,"_PAGE",10),patch.object(quotes,"now",return_value=AT),patch.object(
                tape,"read_json",side_effect=pages) as read:
            recent=bench.chart("sz399006","day")
            self.assertEqual((recent["history"],read.call_count),("recent",1))
            full=bench.chart("sz399006","day",full=True)
            self.assertEqual(full["history"],"all")
            self.assertEqual(full["historyStart"],data[0][0])
            self.assertEqual(full["rows"],bench._daily_rows(data))
            self.assertEqual(full["reference"],recent["reference"])
            self.assertNotIn("change",recent["rows"][0])
            for period in ("week","month"):
                chart=bench.chart("sz399006",period,full=True)
                self.assertEqual(chart["rows"],tape.aggregate(full["rows"],period))
                self.assertEqual(sum(r["v"] for r in chart["rows"]),sum(r[5] for r in data))
                self.assertEqual(chart["historyStart"],data[0][0])
            self.assertEqual(read.call_count,3)
            for i,end in enumerate(["",data[12][0],data[8][0]]):
                self.assertIn(f"sz399006,day,,{end},10,",read.call_args_list[i].args[0])
            self.assertEqual(bench.chart("sz399006","day"),recent)
            bench.release()
            self.assertEqual(bench._older_page.cache_info().currsize,0)

    def test_index_backfill_rejects_disagreement_and_can_retry(self):
        data=self.sample_days()
        bad=[r[:] for r in data[3:13]]
        bad[-3][5]+=1
        pages=[{"day":data[-10:]},{"day":bad},{"day":data[3:13]},
               TimeoutError(),TimeoutError(),{"day":data[:9]}]
        with patch.object(bench,"_PAGE",10),patch.object(quotes,"now",return_value=AT),patch.object(
                tape,"read_json",side_effect=pages) as read:
            def load():
                return bench.chart("sh000300","day",full=True)
            partial=load()
            self.assertEqual(partial["history"],"partial")
            self.assertEqual(partial["rows"],bench._daily_rows(data[-10:]))
            second=load()
            self.assertEqual(second["history"],"partial")
            self.assertEqual(second["rows"],bench._daily_rows(data[3:]))
            self.assertEqual(load()["rows"],bench._daily_rows(data))
            self.assertEqual(read.call_count,6)

    def test_bad_candle_stops_at_valid_suffix_without_skipping_or_caching_it(self):
        data=self.sample_days()
        bad=[r[:] for r in data[3:13]]
        bad[1][3]=1   # high below the close
        pages=[{"day":data[-10:]},{"day":bad},{"day":data[3:13]},{"day":data[:9]}]
        with patch.object(bench,"_PAGE",10),patch.object(quotes,"now",return_value=AT),patch.object(
                tape,"read_json",side_effect=pages) as read:
            chart=bench.chart("hkHSI","day",full=True)
            self.assertEqual(chart["history"],"partial")
            self.assertEqual([r["time"] for r in chart["rows"]],[r[0] for r in data[5:]])
            self.assertTrue(all(r["v"] is None for r in chart["rows"]))
            retry=bench.chart("hkHSI","day",full=True)
            self.assertEqual(retry["history"],"all")
            self.assertEqual(retry["historyStart"],data[0][0])
            self.assertEqual(read.call_count,4)

    def test_short_series_exact_page_and_backoff(self):
        data=self.sample_days(10)
        error=HTTPError("https://example.invalid/",429,"busy",{"Retry-After":"600"},None)
        with patch.object(bench,"_PAGE",10),patch.object(quotes,"now",return_value=AT),patch.object(
                tape,"read_json",side_effect=[{"day":data[:8]},{"day":data},{"day":data[:6]},
                                             {"day":data},error]) as read:
            self.assertEqual(bench.chart("bj899050","day",full=True)["history"],"all")
            self.assertEqual(read.call_count,1)
            self.assertEqual(bench.chart("sh000852","day",full=True)["rows"],bench._daily_rows(data))
            for _ in range(2):
                chart=bench.chart("sz399001","day",full=True)
                self.assertEqual(chart["history"],"partial")
                self.assertEqual(len(chart["rows"]),10)
            self.assertEqual(read.call_count,5)

    def test_official_history_joins_before_aggregation_without_changing_quote(self):
        data=self.sample_days(11)
        for symbol,reader in [("cs950125","_csi"),("cn980138","_cni")]:
            # The moving calendar window ends at the sixth overlapping session.
            with patch.object(bench,"_SPAN",36),patch.object(quotes,"now",return_value=AT),patch.object(
                    bench,reader,side_effect=[data[1:],data[:7]]) as read:
                result=bench.chart(symbol,"month",full=True)
                self.assertEqual(result["history"],"all")
                self.assertEqual(result["historyStart"],data[0][0])
                self.assertEqual(result["rows"],tape.aggregate(bench._daily_rows(data),"month"))
                self.assertEqual(bench.closing(symbol),result["reference"])
                self.assertEqual(read.call_count,2)
                self.assertEqual(read.call_args.args[1],dt.date.fromisoformat(data[6][0]))

    def test_invalid_period_and_invalid_candles(self):
        for key,p in (("hkHSI","m5"),("bj899050","m60"),("cs950125","line"),("cn980115","m5"),("sh000001","qq")):
            with self.assertRaises(ValueError):
                bench.chart(key,p)
        with self.assertRaises(ValueError):
            bench._daily_rows(BARS[::-1])
        with self.assertRaises(ValueError):
            bench._daily_rows([BARS[0],BARS[1][:5]])

    def test_csi_units_timeout_and_compact_cache(self):
        rows=[dict(indexCode="950125",tradeDate=d,open=10,high=11,low=9,close=c,
                   tradingVol=34500,tradingValue=1.25) for d,c in [("20261224",10),("20261225",11)]]
        response=json.dumps(dict(code="200",data=rows)).encode()
        with patch.object(quotes,"now",return_value=AT),patch.object(quotes,"fetch",side_effect=[TimeoutError(),response]) as get:
            d=bench.chart("cs950125","day")
            b=bench.closing("cs950125")
            w=bench.chart("cs950125","week")
            self.assertEqual(get.call_count,2)
        self.assertEqual(d["rows"][-1]["v"],345)
        self.assertEqual(w["rows"][-1]["a"],250_000_000)
        self.assertEqual(b,d["reference"])
        with patch.object(quotes,"fetch",return_value=response),self.assertRaises(ValueError):
            bench._csi("cs931160",AT.date())

    def test_no_fake_ohlc_for_close_only_index(self):
        rows=[dict(indexCode="931723",tradeDate=d,close=v,tradingVol=250000,tradingValue=2)
              for d,v in (("20261224",125),("20261225",123))]
        with patch.object(quotes,"now",return_value=AT),patch.object(quotes,"fetch",return_value=json.dumps({"code":200,"data":rows})):
            result=bench.chart("cs931723","week")
        self.assertTrue(result["closeOnly"])
        last=result["rows"][-1]
        self.assertEqual(last["c"],123)
        self.assertEqual([last[k] for k in ("o","h","l")],[None]*3)
        self.assertEqual(last["v"],5000)
        self.assertEqual(last["a"],400000000)

    def test_cni_newest_first_and_missing_base_point(self):
        data={"indexCode":"980138","item":"timestamp current high open low close chg percent amount volume avg".split(),
              "data":[["2026-12-25",7,8,7,6,7,0,0,5.42,45,None],
                      ["2026-12-24",8,9,8,7,8,0,0,6.4,23,None],
                      ["2026-12-23",8,None,None,None,8,None,None,None,None,None]]}
        with patch.object(quotes,"now",return_value=AT),patch.object(quotes,"fetch",return_value=json.dumps({"data":data})):
            d=bench.chart("cn980138","day")
        self.assertEqual([r["c"] for r in d["rows"]],[8,7])
        self.assertEqual(d["reference"]["amount"],542000000)
        self.assertEqual(d["reference"]["volume"],450000)

    def test_provider_failure_reuses_only_same_symbol_and_honors_retry(self):
        rate=HTTPError("https://example.invalid/",429,"busy",{"Retry-After":"600"},None)
        with patch.object(bench,"_csi",side_effect=[BARS,rate]) as get,patch.object(bench.time,"monotonic",return_value=0) as timer:
            bench._official("cs950125",AT)
            timer.return_value=24*3600
            old,warning=bench._official("cs950125",AT+dt.timedelta(days=1))
            self.assertTrue(warning)
            self.assertEqual(old[-1]["time"],"2026-12-25")
            with self.assertRaises(ValueError):
                bench._official("cs931160",AT)
            self.assertEqual(get.call_count,2)
            self.assertEqual(bench._cooldown["cs"],24*3600+600)

    def test_intraday_fallback_uses_last_session_without_vwap(self):
        blob={"data":[{"date":"20261224","data":["0930 120 1 1"]},
                      {"date":"20261225","data":["0930 124 100 300","0931 125 110 330"]}]}
        error=HTTPError("https://example.invalid/",501,"offline",{},None)
        with patch.object(tape,"read_json",side_effect=[error,blob,blob]) as get:
            d=bench.chart("sh000300","line")
            s=tape.request("sh510300","line","raw")
            self.assertEqual(get.call_count,3)
        self.assertEqual(d["date"],"2026-12-25")
        self.assertEqual([p["c"] for p in d["rows"]],[124,125])
        self.assertIsNone(d["rows"][-1]["avg"])
        self.assertTrue(s["rows"][-1]["avg"])
        self.assertIn("五日",s["source"])


class NamesTest(unittest.TestCase):
    def tearDown(self):
        directory.release()

    def test_exchange_names_and_aliases(self):
        rows=[{"A_STOCK_CODE":"600000","SEC_NAME_CN":"浦发银行","FULL_NAME":"上海浦东发展银行股份有限公司"},
              {"A_STOCK_CODE":"900000","SEC_NAME_CN":"B 股"}]
        self.assertEqual(directory.sh_names(json.dumps({"result":rows})),{"600000":["浦发银行","上海浦东发展银行股份有限公司"]})
        rows=[{"code":"600000","category":"A股","zwjc":"浦发银行","pinyin":"pfyh"},
              {"code":"000001","category":"A股","zwjc":"某某退"}]
        self.assertEqual(directory.cninfo_names(json.dumps({"stockList":rows})),{"600000":["浦发银行","pfyh"]})
        f=io.BytesIO()
        with zipfile.ZipFile(f,"w") as z:
            z.writestr("xl/worksheets/sheet1.xml",'''<worksheet xmlns="urn:office"><sheetData>
                <row><c r="B1"><is><t>公司全称</t></is></c><c r="E1"><is><t>A股代码</t></is></c><c r="F1"><is><t>A股简称</t></is></c></row>
                <row><c r="B2"><is><t>平安银行股份有限公司</t></is></c><c r="E2"><is><t>000001</t></is></c><c r="F2"><is><t>平安银行</t></is></c></row>
                </sheetData></worksheet>''')
        self.assertEqual(directory.sz_names(f.getvalue()),{"000001":["平安银行","平安银行股份有限公司"]})

    def test_chinese_directory_does_not_wait_for_optional_initials(self):
        directory.release()
        sources={"sh":{"600000":["浦发银行"]},"sz":{"000001":["平安银行"]},"bj":{"920001":["纬达光电"]},"alias":{"600000":["浦发银行","pfyh"]}}
        with patch.object(directory,"_download",side_effect=sources.get) as get:
            first=directory.directory()
            self.assertEqual(get.call_count,3)
            self.assertNotIn("alias",[c.args[0] for c in get.call_args_list])
            self.assertEqual(first["names"],{"600000":["浦发银行"],"000001":["平安银行"],"920001":["纬达光电"]})
            self.assertEqual(directory.initials(),sources["alias"])
            self.assertEqual(directory.initials(),sources["alias"])
            self.assertIs(first,directory.directory())
            self.assertEqual(get.call_count,4)

    def test_name_directory_has_independent_fallback_and_memory_expiry(self):
        directory.release()
        records={"sh":{"600000":["浦发银行"]},"sz":{},"bj":{"920001":["纬达光电"]},"alias":{"600000":["浦发银行","pfyh"],"000001":["平安银行","payh"]}}
        with patch.object(directory,"_download",side_effect=records.get) as get:
            result=directory.directory()
            self.assertEqual(result["names"]["000001"],["平安银行","payh"])
            self.assertEqual(result["stale"],["深市"])
            self.assertIs(directory.directory(),result)
            self.assertEqual(get.call_count,4)

    def test_backup_order_and_validation(self):
        values=dict(watch=["000001"],group="我的自选",period="day",theme="light",price={"basis":"raw","marks":True},
                    plans=[],charts={},indices=["cs950125","sh000001","hkHSI"])
        self.assertEqual(preferences.validate(values)["indices"],values["indices"])
        self.assertEqual(preferences.validate(dict(values,indices=[]))["indices"],[])
        for wrong in (["sh000001"]*2,["sz000001"],"hkHSI",[["x"]]):
            with self.assertRaises(ValueError):
                preferences.validate(dict(values,indices=wrong))
