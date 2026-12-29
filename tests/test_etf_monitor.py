"""Offline contracts for date alignment, market reference prices and official links."""
import datetime as dt
import unittest
from unittest.mock import patch

from research import etf_archive, etf_monitor as m, officials, quotes


def at(text="2026-12-25 15:30:00"):
    return dt.datetime.fromisoformat(text).replace(tzinfo=quotes.CN)


def day(date, *values):
    return {"date": date, "rows": [{"time": k, "amount": n} for k, n in zip(m.checkpoints(), values)
                                   if n is not None]}


class FundMonitorTest(unittest.TestCase):
    def setUp(self):
        m.release()
        self.addCleanup(m.release)

    def test_limits_and_validation_are_local(self):
        with patch.object(m, "read") as read:
            for codes in ([], ["510300", "510300"], ["601857"], ["15951"], ["X"], [""]):
                with self.assertRaises(ValueError):
                    m.shares(codes)
            self.assertFalse(read.called)
        self.assertEqual(m.validate(["510300", "159516", "588170"]), ["510300", "159516", "588170"])

    def test_share_units_dates_and_symbol_checks(self):
        self.assertEqual(m.share_count("1,200.0145"), 12000145)
        for s in ("", "0", "5.00001", "null", "inf", -2, "NAN", 1e15):
            with self.subTest(s=s), self.assertRaises(ValueError):
                m.share_count(s)
        rows = [{"SEC_CODE": "510300", "STAT_DATE": "2026-12-25", "TOT_VOL": "7.71"}]
        self.assertEqual(m.parse_sh({"result": rows}, "2026-12-25"), {"510300": 77100})
        with self.assertRaises(ValueError):
            m.parse_sh({"result": rows}, "2026-12-24")
        with self.assertRaises(ValueError):
            m.parse_sh({"result": rows*2}, "2026-12-25")
        doc = [{"data": [{"size_date": "2026-12-24", "fund_code": "159516", "current_size": "101.0002"}]}]
        self.assertEqual(m.parse_sz(doc, "159516", ["2026-12-24"]), {"2026-12-24": 1010002})
        with self.assertRaises(ValueError):
            m.parse_sz(doc, "159915", ["2026-12-24"])

    def test_sessions_and_delayed_reports_do_not_invent_a_daily_change(self):
        self.assertEqual(m.exchange_dates(at("2026-10-08 09:50:00"))[0], "2026-09-30")
        self.assertEqual(m.exchange_dates(at("2026-12-27 18:00:00"))[0], "2026-12-25")
        self.assertEqual(m.exchange_dates(at("2026-12-25 15:09:59"))[0], "2026-12-24")
        dates = m.exchange_dates(at())
        result = m.changes(dates, {dates[0]: 50, dates[2]: 20, dates[5]: 70})
        self.assertIsNone(result["rows"][0]["delta"])
        self.assertEqual(result["five"], -20)
        old = m.changes(dates, {dates[1]: 70, dates[2]: 60, dates[6]: 50})
        self.assertTrue(old["warning"])
        self.assertEqual(old["rows"][0]["delta"], 10)
        self.assertAlmostEqual(old["rows"][0]["pct"], 1/6)
        self.assertEqual(old["five"], 20)
        self.assertIsNone(m.changes(dates, {})["five"])

    @patch.object(etf_archive,"recent_units",return_value={})
    def test_one_unavailable_source_does_not_drop_the_other(self, _local):
        def provider(url, referer):
            if referer == m.SH_REF:
                date = url.split("=")[-1]
                return {"result": [{"SEC_CODE": "510300", "TOT_VOL": "3", "STAT_DATE": date}]}
            raise TimeoutError()
        with patch.object(m, "read", side_effect=provider) as read, patch.object(quotes, "now", return_value=at()):
            a = m.shares(["510300", "159516"])
            b = m.shares(["510300", "159516"])
            self.assertEqual(a, b)
            self.assertEqual(read.call_count, 8)
            self.assertEqual(len(a["table"]["510300"]["rows"]), 7)
            self.assertFalse(a["table"]["159516"]["rows"])

    def test_published_dates_do_not_need_to_be_downloaded_again(self):
        days = m.exchange_dates(at())
        saved = {k:{d:5000-j*100 for j,d in enumerate(days)} for k in ("510300","159516")}
        with patch.object(etf_archive,"recent_units",return_value=saved), \
                patch.object(m,"read",side_effect=TimeoutError) as read, \
                patch.object(quotes,"now",return_value=at()):
            result = m.shares(list(saved))
            self.assertEqual(read.call_count,0)
            self.assertEqual(result["table"]["159516"]["five"],500)
            del saved["510300"][days[0]]
            result = m.shares(list(saved))
            self.assertEqual(read.call_count,1)
            record = result["table"]["510300"]
            self.assertEqual(record["rows"][0]["date"],days[1])
            self.assertEqual(record["rows"][0]["delta"],100)
            self.assertTrue(record["warning"])

    def test_reference_price_pairs_never_mix_quotes(self):
        record = dict(code="510300", snap=["510300", "示例", "3.96", "4"], date=20261225, time=93202)
        p = m.sh_reference(record, "510300")
        self.assertAlmostEqual(p["premium"], -.01)
        self.assertEqual(p["stamp"], "2026-12-25T09:32:02+08:00")
        with self.assertRaises(ValueError):
            m.sh_reference(record, "510310")
        sz = dict(code="159516", marketTime="2026-12-25 15:35:00",
                  picupdata=[["14:58", 1.02], ["14:59", 1.11], ["15:30", .1]],
                  piciopv=[["14:58", 1], ["14:59", 0], ["15:00", 1.03], ["15:30", 4]])
        x = m.sz_reference({"data": sz}, "159516")
        self.assertEqual(x["stamp"], "2026-12-25T14:58:00+08:00")
        self.assertAlmostEqual(x["premium"], .02)
        self.assertEqual(x["price"], 1.02)
        sz["piciopv"] = [["15:00", 1.03]]
        with self.assertRaises(ValueError):
            m.sz_reference({"data": sz}, "159516")

    def test_volume_uses_complete_intervals_not_running_totals(self):
        data = [day("2026-12-22", 100, 110), day("2026-12-23", 30, 50),
                day("2026-12-24", 10, 90), day("2026-12-25", 60, 150)]
        p = m.activity(data, at("2026-12-25 09:40:00"))
        self.assertEqual(len(p["rows"]), 1)
        self.assertEqual(p["rows"][0]["multiple"], 2)
        latest = m.activity(data, at("2026-12-25 09:41:01"))["rows"][-1]
        self.assertEqual(latest["amount"], 90)
        self.assertEqual(latest["n"], 3)
        self.assertEqual(latest["baseline"], 20)
        self.assertEqual(latest["multiple"], 4.5)
        self.assertAlmostEqual(latest["pace"], 150/90)
        self.assertIsNone(m.activity(data[-2:], at())["rows"][-1]["multiple"])
        with self.assertRaises(ValueError):
            m.activity(data+data[-1:], at())

    def test_missing_windows_and_lunch(self):
        times = list(m.checkpoints())
        self.assertEqual((times[0], times[23], times[24], times[-1]), ("09:35", "11:30", "13:05", "15:00"))
        doc = [day("2026-12-25", 10, None, 40, 65)]
        self.assertEqual([r["amount"] for r in m.activity(doc, at())["rows"]], [10, 25])
        full = [day("2026-12-25", *range(1, 49))]
        self.assertEqual(len(m.activity(full, at("2026-12-25 12:55"))["rows"]), 24)
        self.assertEqual(len(m.activity(full, at())["rows"]), 48)
        with self.assertRaises(ValueError):
            m.activity(full, at("2026-12-24 12:55"))

    def test_replay_never_uses_a_later_day_and_reuses_the_lightweight_sample(self):
        data = [dict(**day(f"2026-12-{d}",v,v+10),data=True)
                for d,v in zip(range(21,26),[50,150,20,120,10000])]
        with patch.object(m.quotes,"now",return_value=at()), \
                patch.object(m.tape,"read_json",return_value={"data":data}) as read, \
                patch.object(m.tape,"minutes",side_effect=lambda item:item):
            current = m.pulse(["510500"])["table"]["510500"]
            self.assertNotIn("earlier",current)
            past = m.replay("510500")
            self.assertEqual(read.call_count,1)
            self.assertEqual(past["latest"],current["date"])
            self.assertEqual([d["date"] for d in past["days"]],current["history"])
            self.assertEqual([d["rows"][0]["n"] for d in past["days"]],[3,2,1,0])
            self.assertEqual([d["rows"][0]["baseline"] for d in past["days"]],[50,100,None,None])
            self.assertEqual(past["days"][0]["rows"][0]["multiple"],2.4)
            self.assertEqual(m.pulse(["510500"])["table"]["510500"],current)

    def test_bounded_cache_can_be_released(self):
        for k in range(140):
            m.cached(("day", k), 60, lambda: k)
        self.assertEqual(len(m._cache), 128)
        m.release()
        self.assertFalse(m._cache)


class HeadlineTest(unittest.TestCase):
    def test_verified_date_not_scrape_time_and_no_external_hosts(self):
        html = ('<a href="/csrc/c100028/c123/content.shtml">完善资本市场稳市机制</a>'
                '<a href="https://other.invalid/csrc/c100028/c223/content.shtml">增持</a>'
                '<a href="/csrc/c100028/c111/content.shtml">投资者教育</a>')
        with patch.object(officials, "read_text", return_value='<meta name="PubDate" content="2026-11-11 17:10"/>') as fetch:
            rows = officials.parse("证监会", html, at().date())
            fetch.assert_called_once_with("https://www.csrc.gov.cn/csrc/c100028/c123/content.shtml")
        self.assertEqual(rows[0]["date"], "2026-11-11")
        self.assertEqual(len(rows), 1)

    def test_strict_announcement_patterns_and_failed_pages(self):
        a = ('<a href="//www.crhc.cn/rmzx/tzggs/2026/7/abd32.htm"><div class="time">'
             '<em>19</em><div>2026-07</div></div><div class="bd"><div class="name">增持！</div></div></a>')
        self.assertEqual(officials.parse("中国国新", a, at().date())[0]["date"], "2026-07-19")
        b = '<a href="/cctgroup/2026-07/23/article_999.html">公告 · 增持</a>'
        self.assertEqual(len(officials.parse("中国诚通", b+b, at().date())), 1)
        self.assertFalse(officials.parse("中国诚通", b, at("2026-07-22").date()))
        with self.assertRaises(ValueError):
            officials.parse("中国诚通", "<html>error</html>", at().date())
        with patch.object(officials, "read_text", side_effect=OSError):
            m.release()
            self.assertTrue(all(v is None for v in officials.headlines()["sources"].values()))
            m.release()
