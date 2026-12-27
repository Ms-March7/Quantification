"""Synthetic mixed-market data. No Internet or access to the personal watchlist."""
import json
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from research import hongkong, quotes, tape
from research.preview import evaluate
from tests.test_quotes import sample, stamp


def quote_fields(code,edits):
    fields=sample(code).decode("gb18030").strip().split('"')[1].split("~")+[""]*19
    for i,v in edits.items():
        fields[i]=str(v)
    return ('v_'+code+'="'+'~'.join(fields)+'";\n').encode('gb18030')


def hk():
    return quote_fields("hk00700",{30:"2026/12/24 11:59:59",36:"1200.0",37:"12360.00",
                                     39:"10.10",46:"TEST",50:"1.21",57:"-3.0",58:7.2,59:0.15,60:100,75:"HKD"})


def hk_valuation(code,price,pb,**extra):
    data=dict(SECURITY_CODE=code,SECUCODE=code+".HK",QUOTE_F12=code,QUOTE_F13=128,
              QUOTE_F2=price,QUOTE_F23=pb,QUOTE_F124=int(stamp("2026-12-24T12:08").timestamp()))
    return dict(data,**extra)


def hk_payload(*rows):
    return json.dumps({"success":True,"result":{"data":list(rows)}}).encode()


class MixedQuotesTest(unittest.TestCase):
    def setUp(self):
        quotes.release()
        self.addCleanup(quotes.release)

    def test_valuation_columns_and_etf_sentinels(self):
        fields={39:-11.4,46:"2.45",52:15.6,53:"-",57:120}
        a,b=quotes.parse_quotes(quote_fields("sh600000",fields)+quote_fields("sz159915",fields),["sh600000","sz159915"])
        self.assertEqual([a[k] for k in ("pe","pb","pe_dynamic","pe_static")],[-11.4,2.45,15.6,None])
        self.assertEqual(a["volume_unit"],"手")
        self.assertTrue(all(b[k] is None for k in ("pe","pb","pe_dynamic","pe_static")))
        for bad in ("nan","inf","0","","--","not-a-number"):
            record=quotes.parse_quotes(quote_fields("sz000001",{39:bad,46:bad}),["sz000001"])[0]
            self.assertIsNone(record["pe"])
            self.assertIsNone(record["pb"])

    def test_turnover_size_and_period_returns_use_separate_schemas(self):
        a,b=quotes.parse_quotes(quote_fields("sh600000",{62:19,63:-4.7,64:0,67:25,68:13,69:-2,70:5,71:2.4,
            72:500000,73:1000000,75:"nan"})+
            quote_fields("hk00700",{30:"2026/12/24 11:59:59",36:1200,37:12360,47:1.58,48:100,49:66,
                                      61:-40,62:0,66:5,67:-12,68:2,69:500000,70:206000,74:-23,75:"HKD"}),
            ["sh600000","hk00700"])
        keys=("shares","float_shares","dividend_yield","high52","low52","ret5","ret10","ret20","ret60","ret180","ytd")
        self.assertEqual([a[k] for k in keys],[1000000,500000,0,25,13,-4.7,-2,5,2.4,None,19])
        self.assertEqual([b[k] for k in keys],[500000,206000,1.58,100,66,0,5,-12,2,-23,-40])
        etf=quotes.parse_quotes(quote_fields("sz159516",{64:"3",73:100000}),["sz159516"])[0]
        self.assertIsNone(etf["dividend_yield"])
        self.assertEqual(etf["shares"],100000)

    def test_over_twelve_in_one_snapshot(self):
        codes=[str(600000+i) for i in range(48)]
        raw=b"".join(sample("sh"+c) for c in codes)
        with patch.object(quotes,"fetch",return_value=raw) as fetch:
            result=quotes.snapshot(codes,partial=True,indices=True)
        self.assertEqual(fetch.call_count,1)
        self.assertEqual([b["code"][2:] for b in result["books"]],codes)

    def test_mixed_markets_separate_hours_and_no_spurious_hk_book(self):
        for code in ("00700","00700.HK","HK00700"):
            self.assertEqual(quotes.normalize(code),"hk00700")
        for code in ("sh00700","hk000001","hk0000","00700.sz","１２３４５"):
            with self.assertRaises(ValueError):
                quotes.normalize(code)
        raw=sample("sh600000")+hk()
        with patch.object(quotes,"fetch",side_effect=[raw,OSError("PB feed offline")]), \
             patch.object(quotes,"now",return_value=stamp("2026-12-25T10:11")):
            q=quotes.snapshot(["600000","00700"],partial=True)
        self.assertEqual(q["issues"],{})
        self.assertTrue(q["trading"])
        self.assertEqual(q["markets"]["hk"],"休市日")
        cn,b=q["books"]
        self.assertTrue(cn["trading"])
        self.assertFalse(b["trading"])
        self.assertEqual(b["code"],"hk00700")
        self.assertEqual(b["currency"],"HKD")
        self.assertEqual(b["quote_at"],"2026-12-24T11:59:59+08:00")
        self.assertEqual((b["volume"],b["amount"],b["average"]),(1200,12360,10.3))
        self.assertEqual((b["pe"],b["pe_static"],b["turnover"]),(-3,10.10,.15))
        self.assertIsNone(b["pb"])
        self.assertFalse(b["depth"])
        self.assertFalse(any(b["asks"]+b["bids"]))
        self.assertNotIn("盘口不足五档",b["flags"])
        with self.assertRaisesRegex(ValueError,"港股"):
            evaluate(b)

    def test_market_rank_and_page_agree_on_empty_and_missing_hk_quotes(self):
        zero=quote_fields("hk02901",{3:0,4:0,30:"2026/12/24 12:00:00",75:"HKD"})
        with patch.object(quotes,"fetch",return_value=hk()+zero) as fetch:
            codes=["00700","02901","09999"]
            result=quotes.hk_rank(codes)
            self.assertEqual([b["code"] for b in result["books"]],["hk00700"])
            self.assertEqual(result["books"][0]["amount"],12360)
            self.assertNotIn("bids",result["books"][0])
            self.assertEqual(result["issues"],{"hk02901":"无有效最新价","hk09999":"报价缺失或格式异常"})
            self.assertIs(result,quotes.hk_rank(codes))
            self.assertEqual(fetch.call_count,1)
            quotes.release()
            self.assertEqual(quotes.hk_rank(codes)["books"],result["books"])
            self.assertEqual(fetch.call_count,2)
            page=quotes.snapshot(["02901"],partial=True)
            self.assertEqual(page["books"],[])
            self.assertEqual(page["issues"],{"hk02901":"无有效最新价"})
            self.assertEqual(fetch.call_count,3)

    def test_pb_sort_validates_the_secondary_quote_without_changing_a_cached_primary(self):
        book=quotes.parse_quotes(hk(),["hk00700"])[0]
        payload=hk_payload(hk_valuation("00700",book["last"],2.1))
        with patch.object(quotes,"fetch",side_effect=[hk(),payload]) as fetch:
            original=quotes.hk_rank(["00700"])
            self.assertEqual(fetch.call_count,1)
            enriched=quotes.hk_rank(["00700"],include_pb=True)
            self.assertEqual(enriched["books"][0]["pb"],2.1)
            self.assertEqual(enriched["books"][0]["valuation_source"],"东方财富")
            self.assertEqual(enriched["received"],original["received"])
            self.assertIsNone(original["books"][0]["pb"])
            self.assertEqual(fetch.call_count,2)

    def test_market_rank_requests_are_bounded_and_manual_refresh_uses_new_data(self):
        with patch.object(quotes,"fetch",return_value=hk()) as fetch:
            for codes in ([],["600000"],["00700","600000"],[f"{i:05}" for i in range(65)]):
                with self.assertRaises(ValueError):
                    quotes.hk_rank(codes)
            self.assertEqual(fetch.call_count,0)
            with patch.object(quotes.time,"monotonic",side_effect=[1,2,6,6,7,98,98]):
                result=quotes.hk_rank(["00700"])
                self.assertIs(result,quotes.hk_rank(["00700"],refresh=True))
                self.assertIs(result,quotes.hk_rank(["00700"]))
                self.assertIsNot(result,quotes.hk_rank(["00700"],refresh=True))
                self.assertIsNot(result,quotes.hk_rank(["00700"]))
            self.assertEqual(fetch.call_count,3)

    def test_secondary_valuation_is_cached_checked_and_never_changes_price(self):
        record=quotes.parse_quotes(hk(),["hk00700"])[0]
        price=record["last"]
        for change in (dict(QUOTE_F12="09999"),dict(QUOTE_F13=1),dict(QUOTE_F2=price+1),
                       dict(SECUCODE="00700.SH"),dict(SECURITY_CODE="00005"),dict(QUOTE_F23="--"),
                       dict(QUOTE_F23=-2),dict(QUOTE_F23=True),dict(QUOTE_F124=1),dict(QUOTE_F124=None),
                       dict(QUOTE_F124=int(stamp("2026-12-23T12:08").timestamp())),{}):
            hongkong.release()
            payload=hk_payload(hk_valuation("00700",price,2.5,**change))
            with patch.object(quotes,"fetch",return_value=payload) as fetch:
                for _ in range(2):
                    hongkong.valuations([record],fetch)
                self.assertEqual(fetch.call_count,1)
            self.assertEqual(record["pb"],None if change else 2.5)
            self.assertEqual(record["last"],price)
            self.assertEqual(record["pe"],-3)

    def test_hk_batch_is_keyed_by_listing_and_refuses_ambiguous_or_unavailable_matches(self):
        from urllib.parse import parse_qs,urlsplit
        base=quotes.parse_quotes(hk(),["hk00700"])[0]
        a=hk_valuation("00700",base["last"],2.5)
        b=hk_valuation("02513",471,41.29)
        for rows,expected in (([b,a],[2.5,41.29]),([a,a],[None,None]),([b],[None,41.29])):
            hongkong.release()
            books=[dict(base),dict(base,code="hk02513",last=471)]
            with patch.object(quotes,"fetch",return_value=hk_payload(*rows)) as fetch:
                hongkong.valuations(books,fetch)
            self.assertEqual([v["pb"] for v in books],expected)
            self.assertEqual(fetch.call_count,1)
            params=parse_qs(urlsplit(fetch.call_args.args[0]).query)
            self.assertEqual(params["filter"],['(SECUCODE in ("00700.HK","02513.HK"))'])
            self.assertEqual(params["pageSize"],["2"])
            self.assertIn("QUOTE_F124",params["quoteColumns"][0])

    def test_reuse_only_an_identical_hk_quote_and_back_off_on_errors(self):
        b=quotes.parse_quotes(hk(),["hk00700"])[0]
        payload=hk_payload(hk_valuation("00700",b["last"],2.5))
        for change in (dict(last=10.6),dict(quote_at=stamp("2026-12-24T12:00").isoformat())):
            hongkong.release()
            with patch.object(quotes,"fetch",side_effect=[payload,OSError("offline"),payload]) as fetch, \
                 patch.object(hongkong.time,"monotonic",side_effect=[0,2,50,51,52,80]):
                for index,edit in enumerate(({}, {}, {},change,change,{})):
                    current=dict(b,**edit)
                    hongkong.valuations([current],fetch)
                    self.assertEqual(current["pb"],None if edit else 2.5)
                    self.assertEqual(fetch.call_count,[1,1,1,2,2,3][index])

    def test_hk_benchmarks_use_hk_hours_and_no_extra_valuation_request_for_positive_pb(self):
        stock=quote_fields("hk00700",{30:"2026/12/24 11:59:59",36:1200,37:12360,39:11,57:13,58:1.3,75:"HKD"})
        idx=b"".join(quote_fields(code,{30:"2026/12/24 11:59:59"}) for code in quotes.HK_INDICES)
        with patch.object(quotes,"fetch",return_value=stock+idx) as fetch, \
             patch.object(quotes,"now",return_value=stamp("2026-12-25T10:11")):
            q=quotes.snapshot(["00700"],partial=True,indices=True)
        self.assertEqual(fetch.call_count,1)
        self.assertNotIn("sh000001",fetch.call_args.args[0])
        self.assertIn("hkHSTECH",fetch.call_args.args[0])
        self.assertFalse(q["trading"])
        self.assertEqual(q["markets"],{"hk":"休市日"})
        self.assertEqual(q["books"][0]["pb"],1.3)
        self.assertEqual([i["code"] for i in q["indices"]],list(quotes.HK_INDICES))
        self.assertFalse(any(i["delayed"] for i in q["indices"]))
        with patch.object(quotes,"fetch",return_value=sample("sh600000")+sample("sh000001")+idx) as fetch:
            pack=quotes.snapshot(["600000"],indices="mixed")
        self.assertIn("sh000001",fetch.call_args.args[0])
        self.assertIn("hkHSI",fetch.call_args.args[0])
        self.assertEqual(len(pack["indices"]),4)
        bad=quote_fields("hkHSI",{30:"2026/12/24 11:59:59",2:"HSCEI"})
        self.assertEqual(quotes.index_quotes(bad,stamp("2026-12-24T12:02")),[])

    def test_one_transient_history_retry_without_caching_an_error(self):
        tape._fresh.cache_clear()
        self.addCleanup(tape._fresh.cache_clear)
        args=("159915","2026-12-25","2021-01-01")
        for status,headers in [(429,{}),(404,{}),(503,{"Retry-After":"90"})]:
            with patch.object(tape,"download",side_effect=HTTPError("",status,"later",headers,None)) as get:
                with self.assertRaises(HTTPError):
                    tape._fresh(*args)
                self.assertEqual(get.call_count,1)
        rows=[["2026-12-25",1,1,1,1,1,2,3,4]]
        with patch.object(tape,"download",side_effect=[HTTPError("",503,"busy",{},None),("sample",rows)]) as get, \
             patch.object(tape.time,"sleep") as wait:
            self.assertEqual(tape._fresh(*args),rows)
            self.assertEqual(tape._fresh(*args),rows)
            self.assertEqual(get.call_count,2)
            wait.assert_called_once_with(1)

    def test_hk_regular_and_half_sessions(self):
        for day in ("2026-12-25","2027-03-26","2027-12-27"):
            self.assertEqual(hongkong.session(stamp(day+"T11:35")),"休市日")
        for day in ("2026-12-24","2026-12-31","2027-02-05"):
            self.assertTrue(hongkong.session(stamp(day+"T11:59")).startswith("常规"))
            self.assertFalse(hongkong.session(stamp(day+"T13:30")).startswith("常规"))
        for s in ("09:30","11:59","13:00","15:59"):
            self.assertTrue(hongkong.session(stamp("2026-12-23T"+s)).startswith("常规"))
        for s in ("09:29","12:00","16:00"):
            self.assertFalse(hongkong.session(stamp("2026-12-23T"+s)).startswith("常规"))
        lines=["0930 10 100 1000","1159 10 150 1500","1200 10 250 2500","1300 10 250 2500","1600 10 250 2500"]
        half=tape.minutes({"date":"20261224","data":lines},hk=True)
        self.assertEqual([r["time"] for r in half["rows"]],["09:30","11:59","12:00"])
        self.assertEqual((half["close"],half["rows"][-1]["avg"]),("12:00",10))
        self.assertEqual(len(tape.minutes({"date":"20261223","data":lines},hk=True)["rows"]),5)

    def test_older_hk_activity_only_on_matching_date_and_volume_without_changing_ohlc(self):
        tape.release()
        self.addCleanup(tape.release)
        raw=[[f"2026-12-{d}",10,10.5,11,10,2000] for d in (21,22,23)]
        recent=[["2026-12-23",8,8.5,9,8,2000,{},.5,2.1]]
        early=[["2026-12-21",7,7.5,8,7,2000,{},.3,2.1],["2026-12-22",7,7.5,8,7,1000,{},.4,1.05]]
        base=[{"qfqday":recent},{"day":raw}]
        with patch.object(tape,"read_json",side_effect=base+[{"qfqday":early}]+base) as read:
            for _ in range(2):
                chart=tape.hk_daily("hk00700","day","raw")
                rows=chart["rows"]
                self.assertEqual([r["c"] for r in rows],[10.5]*3)
                self.assertEqual([r["a"] for r in rows],[21000,None,21000])
                self.assertEqual([r["turn"] for r in rows],[.3,None,.5])
                self.assertIn("未核实",chart["warning"])
            self.assertIn(",2026-12-22,640,qfq",read.call_args_list[2].args[0])
            self.assertEqual(read.call_count,5)
        tape.release()
        for reply in ({"day":recent},OSError("offline")):
            with patch.object(tape,"read_json",side_effect=base+[reply]):
                chart=tape.hk_daily("hk00700","day","raw")
                self.assertEqual([r["a"] for r in chart["rows"]],[None,None,21000])

    def test_verified_cn_turnover_accounts_for_opening_auction_and_lunch(self):
        day="2026-12-25"
        raw=[["202612250935",10,10,10.5,9.9,120],
             ["202612250940",10,10,10.5,9.9,25],
             ["202612250945",10,10,10.5,9.9,27],
             ["202612250950",10,10,10.5,9.9,30],
             ["202612251305",10,10,10.5,9.9,60]]
        points={(day,minute):(close,volume,amount) for minute,close,volume,amount in [
            (570,10,35,35000),(571,10,39,39000),(575,10,120,120000),
            (580,10,145,145000),(585,10,155,155000),(590,9,185,184000),
            (690,10,250,250000),(785,10,310,310000)]}
        bars=tape.candles(raw,"m5",{})
        tape.cn_activity(bars,"m5",points,1)
        self.assertEqual([r["a"] for r in bars],[120000,25000,None,None,60000])
        # A one-minute opening print is its own candle, not counted again at 09:31.
        one=tape.candles([["202612250930",10,10,10,10,35],["202612250931",10,10,10,10,4]],"m1",{})
        tape.cn_activity(one,"m1",points,1)
        self.assertEqual([r["a"] for r in one],[35000,4000])
        for gap in [(10,145,120001),(10,145,1000000),(10,145,None),(10,145,119900)]:
            points[day,580]=gap
            b=tape.candles(raw,"m5",{})
            tape.cn_activity(b,"m5",points,1)
            self.assertIsNone(b[1]["a"])

    def test_cn_ohlcv_survive_missing_optional_turnover(self):
        tape.release()
        self.addCleanup(tape.release)
        frame={"m5":[["202612250935",10,10,10.5,9.9,120,{},12]]}
        with patch.object(tape,"read_json",side_effect=[frame,OSError("offline")]):
            result=tape.tape("600000","m5",cached=False)
            self.assertEqual(result["rows"][0]["v"],120)
            self.assertIsNone(result["rows"][0]["a"])
            self.assertIn("0 / 1",result["warning"])

    def test_hk_ohlc_fallback_preserves_extrema_and_half_day(self):
        day="2026-12-24"
        lines=[day+" 09:30,0.000,10,10,10,50,500,10"]
        lines.extend(day+f" 09:3{i},10,10,12,9,100,1000,10" for i in range(1,6))
        lines.extend(day+f" 11:{56+i},10,10,11,8,100,1000,10" for i in range(4))
        lines.extend([day+" 12:00,10,11,11,9,100,1100,10",day+" 13:01,11,12,12,11,20,240,10"])
        def pack(series):
            return json.dumps(dict(rc=0,data=dict(code="00700",market=116,trends=series))).encode()
        with patch.object(tape,"fetch",side_effect=[OSError("disconnected"),pack(lines)]):
            chart=tape.tape("00700","m5",cached=False)
            self.assertIn("汇总",chart["source"])
            self.assertEqual([b["time"] for b in chart["rows"]],[day+" 09:35",day+" 12:00"])
            self.assertEqual(chart["rows"][0],dict(time=day+" 09:35",o=10,c=10,h=12,l=9,v=550,a=5500))
            self.assertEqual(chart["rows"][1]["c"],11)
        broken=lines[:2]+lines[3:6]
        for bad in (broken,[day+" 09:30,10,50,500"]):
            with patch.object(tape,"fetch",side_effect=[OSError("disconnected"),pack(bad)]):
                with self.assertRaisesRegex(ValueError,"分钟 K"):
                    tape.tape("00700","m5",cached=False)
        with patch.object(tape,"fetch",side_effect=HTTPError("",429,"throttled",{},None)) as fetch:
            with self.assertRaises(ValueError):
                tape.hk_intraday("hk00700","m5")
            fetch.assert_called_once()

    def test_hk_expired_chart_never_relabels_an_old_value_and_never_changes_symbol(self):
        tape.release()
        self.addCleanup(tape.release)
        frame={"rows":[dict(c=10)],"date":"2026-12-24","source":"test","basis":"raw"}
        with patch.object(tape,"request",side_effect=[frame,OSError("offline"),OSError("offline"),OSError("offline")]), \
             patch.object(tape,"now",return_value=stamp("2026-12-24T10:02")), \
             patch.object(tape.time,"monotonic",side_effect=[0,16,3601]):
            first=tape.tape("00700","m5")
            backup=tape.tape("00700","m5")
            self.assertNotIn("warning",first)
            self.assertIn("上次接收",backup["warning"])
            self.assertEqual(first["received"],backup["received"])
            with self.assertRaises(OSError):
                tape.tape("00981","m5")
            with self.assertRaises(OSError):
                tape.tape("00700","m5")

    def test_hk_unadjusted_and_adjusted_charts_preserve_units(self):
        q=[["2026-12-22","8","8.5","9","8","2000",{},"0.11","2.1"],
           ["2026-12-23","10","11","11","10","1500",{},"0.09","1.57"]]
        raw=[[q[0][0],10,10.5,11,10,2000],q[1][:6]]
        with patch.object(tape,"read_json",side_effect=[{"qfqday":q},{"day":raw}]):
            result=tape.tape("00700","day","raw",cached=False)
            self.assertEqual(result["rows"][0],dict(time=q[0][0],o=10,c=10.5,h=11,l=10,v=2000,a=21000,turn=.11))
        with patch.object(tape,"read_json",return_value={"qfqday":q}):
            result=tape.tape("00700","week","qfq",cached=False)
            self.assertEqual((result["rows"][0]["v"],result["rows"][0]["a"]),(3500,36700))
            self.assertEqual(result["rows"][0]["o"],8)
        record={"code":"00700","market":116,"klines":["2026-12-23 15:55,9,10,11,8,1500,15000,2,1,1,1"]}
        for sid in ("00700","01234"):
            with patch.object(tape,"fetch",return_value=json.dumps(dict(rc=0,data=dict(record,code=sid))).encode()):
                if sid=="00700":
                    bar=tape.tape("00700","m5",cached=False)["rows"][0]
                    self.assertEqual((bar["time"],bar["v"],bar["a"]),("2026-12-23 15:55",1500,15000))
                else:
                    with self.assertRaisesRegex(ValueError,"分钟 K"):
                        tape.tape("00700","m5",cached=False)
