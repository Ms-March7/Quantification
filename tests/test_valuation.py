"""Synthetic fixtures for historical valuation. No connection or disk writes."""
import datetime as dt
import json
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from research import quotes, tape, valuation as v


def cn(day, **fields):
    row = dict(SECUCODE="600000.SH", TRADE_DATE=day+" 00:00:00", CLOSE_PRICE=14.35,
               PE_TTM=18.03, PE_LAR=-22, PB_MRQ=1.5, PS_TTM=3.7, PCF_OCF_TTM="--")
    return dict(row, **fields)


def cn_doc(*rows):
    return json.dumps(dict(success=True, result=dict(data=rows))).encode()


def hk_doc(rows, metric="pb", code="02513", window="近三年", header=None):
    chart = dict(header=header or [v.HK[metric]], dimensions=["date", "curTagValue"], body=rows)
    data = dict(code=code, chartSelect=window, chartInfo=[chart])
    result = dict(SrcID=51171, DisplayData=dict(resultData=dict(tplData=dict(result=data))))
    return json.dumps(dict(ResultCode=0, Result=[result])).encode()


def candle(day, volume="120"):
    return [day, "10", "12", "12.5", "9", volume]


def clock(hm, date="2026-12-24"):
    return dt.datetime.fromisoformat(date+"T"+hm+"+08:00")


class ValuationTest(unittest.TestCase):
    def setUp(self):
        v.release()
        self.addCleanup(v.release)
        mock = patch.object(quotes, "now", return_value=clock("17:00"))
        self.now = mock.start()
        self.addCleanup(mock.stop)

    def test_invalid_symbols_or_metrics_never_fetch(self):
        with patch.object(quotes,"fetch") as fetch:
            for code,key in [("02513","ps"),("00700",""),("600000","div"),("沪市","pb"),("159516","pb"),
                             ("588170","pe"),("600000.SH","pe"),("００７００","pb"),("02513",None)]:
                with self.assertRaises(ValueError):
                    v.history(code,key)
            fetch.assert_not_called()

    def test_cn_one_query_for_all_ratios_normalized_in_chronological_order(self):
        doc = cn_doc(cn("2026-12-25"), cn("2026-12-24", PB_MRQ="nan", PS_TTM=False),
                     cn("2026-12-23", PCF_OCF_TTM=-12), cn("2026-12-22", CLOSE_PRICE=0),
                     cn("2026-12-20"), cn("2026-12-18", PE_LAR="inf", PS_TTM=0))
        with patch.object(quotes,"fetch",return_value=doc) as fetch:
            data = v.history("600000","pe")
            self.assertIs(data,v.history("600000","pb"))
            self.assertEqual(fetch.call_count,1)
            params = parse_qs(urlsplit(fetch.call_args.args[0]).query)
            self.assertEqual(params["filter"],['(SECUCODE="600000.SH")'])
            self.assertEqual(params["pageSize"],["1300"])
            self.assertEqual(params["sortTypes"],["-1"])
            self.assertTrue(fetch.call_args.kwargs["compressed"])
        self.assertEqual(data["keys"],["pe","pe_static","pb","ps","pcf"])
        self.assertEqual(data["rows"],[
            ["2026-12-18",14.35,18.03,None,1.5,0,None],
            ["2026-12-23",14.35,18.03,-22,1.5,3.7,-12],
            ["2026-12-24",14.35,18.03,-22,None,None,None]])
        json.dumps(data,allow_nan=False)

    def test_reject_mismatches_duplicates_invalid_day_and_empty_document(self):
        row = cn("2026-12-24")
        for doc in [b"{}",b"[]",cn_doc(),cn_doc(row,row),cn_doc(dict(row,SECUCODE="000001.SZ")),
                    cn_doc(cn("2026-02-30")),cn_doc(dict(row,TRADE_DATE="2026-12-24x")),
                    cn_doc(cn("2026-12-24",CLOSE_PRICE="nan"))]:
            with patch.object(quotes,"fetch",return_value=doc),self.assertRaises(ValueError):
                v.history("600000")

    def test_wait_for_close_and_expire_cache(self):
        doc = cn_doc(cn("2026-12-24"),cn("2026-12-23"))
        with patch.object(quotes,"fetch",return_value=doc) as fetch:
            for hm,n in [("15:29",1),("15:30",2),("15:48",2),("16:00",2)]:
                self.now.return_value = clock(hm)
                self.assertEqual(len(v.history("600000")["rows"]),n)
            self.assertEqual(fetch.call_count,3)
            v.release()
            v.history("600000")
            self.assertEqual(fetch.call_count,4)

    def test_hk_quotes_join_by_actual_dates_not_calendar_or_forward_fill(self):
        rows = [[f"2026-12-{i}", str(i)] for i in range(17,27) if i!=22]
        raw = {"day":[candle(f"2026-12-{i}") for i in (18,19,21,22)]+
                     [candle("2026-12-23","0"),candle("2026-12-24")]}
        with patch.object(tape,"read_json",return_value=raw) as bars, \
             patch.object(quotes,"fetch",side_effect=[hk_doc(rows,window="全部"),hk_doc(rows,"pe")]) as fetch:
            result = v.history("02513")
            self.assertEqual(result["keys"],["pb"])
            self.assertEqual(result["rows"],[["2026-12-18",12,18],["2026-12-21",12,21],
                                             ["2026-12-22",12,None],["2026-12-24",12,24]])
            self.assertEqual(v.history("02513","pe")["keys"],["pe"])
            self.assertIs(v.history("02513"),result)
            self.assertEqual(bars.call_count,1)
            self.assertEqual(bars.call_args.args[1],"hk02513")
            self.assertEqual(fetch.call_count,2)
            p = parse_qs(urlsplit(fetch.call_args.args[0]).query)
            self.assertEqual((p["code"],p["tag"],p["market"]),(["02513"],["市盈率(TTM)"],["hk"]))
            self.assertEqual(p["chart_select"],["近三年"])

    def test_hk_filters_wrong_metrics_codes_periods_and_conflicts_before_loading_prices(self):
        point = ["2026-12-24","2.6"]
        docs = [hk_doc([point],code="00981"),hk_doc([point],"pe"),hk_doc([point],window="近五年"),
                hk_doc([point,point]),hk_doc([]),hk_doc([[1,2]]),b'{"ResultCode":0,"Result":[]}']
        with patch.object(tape,"read_json") as bars:
            for doc in docs:
                with patch.object(quotes,"fetch",return_value=doc),self.assertRaises(ValueError):
                    v.history("02513")
            bars.assert_not_called()

    def test_hk_half_day_loss_is_preserved_and_empty_day_skipped(self):
        raw = {"day":[candle("2026-12-23"),candle("2026-12-24")]}
        doc = hk_doc([["2026-12-23","-4.77"],["2026-12-24","-4.51"]],"pe")
        with patch.object(tape,"read_json",return_value=raw),patch.object(quotes,"fetch",return_value=doc):
            for hm,n in [("12:29",1),("12:30",2)]:
                self.now.return_value = clock(hm)
                result = v.history("02513","pe")
                self.assertEqual(len(result["rows"]),n)
                self.assertLess(result["rows"][-1][-1],0)

    def test_hk_no_results_for_missing_prices_or_unmatched_series(self):
        for raw in ({"day":[]},{"day":[candle("2026-12-23")]},{"day":[candle("2026-12-24","0")]}):
            v.release()
            with patch.object(tape,"read_json",return_value=raw), \
                 patch.object(quotes,"fetch",return_value=hk_doc([["2026-12-24","2.3"]])), \
                 self.assertRaises(ValueError):
                v.history("02513")
