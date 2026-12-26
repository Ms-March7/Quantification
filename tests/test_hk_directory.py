"""Only generated in-memory data, no downloads or changes to the user's list."""
import io
import unittest
from unittest.mock import patch
import zipfile

from research import hk_directory, themes


def workbook():
    stored=["股份代號","股份名稱","分類","次分類","交易貨幣"]
    labels="".join(f'<si><t>{s}</t></si>' for s in stored)
    header="".join(f'<c t="s"><v>{i}</v></c>' for i in range(len(stored)))
    rows=[("00700","騰訊控股","股本","股本證券(主板)","HKD"),
          ("08000","樣本","股本","股本證券(創業板)","HKD"),
          ("80700","騰訊控股－Ｒ","股本","股本證券(主板)","CNY"),
          ("00007","樣本基金","交易所買賣產品","交易所買賣基金","HKD"),
          ("1234","無效代碼","股本","股本證券(主板)","HKD")]
    body=""
    for i,r in enumerate(rows,4):
        values="".join(f'<c t="str"><v>{v}</v></c>' for v in r)
        body+=f'<row r="{i}">{values}</row>'
    ns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    data=io.BytesIO()
    with zipfile.ZipFile(data,"w") as z:
        z.writestr("xl/sharedStrings.xml",f'<sst xmlns="{ns}">{labels}</sst>')
        z.writestr("xl/worksheets/sheet1.xml",f"""<worksheet xmlns="{ns}"><sheetData>
            <row r="2"><c t="str"><v>截 至 24/12/2026</v></c></row>
            <row r="3">{header}</row>{body}</sheetData></worksheet>""")
    return data.getvalue()


class HongKongDirectoryTest(unittest.TestCase):
    def setUp(self):
        hk_directory.release()
        self.addCleanup(hk_directory.release)

    def test_directory_preserves_leading_zeros_filters_currency_and_is_cached_in_ram(self):
        with patch.object(hk_directory,"fetch",return_value=workbook()) as request:
            actual=hk_directory.directory()
            self.assertEqual(actual["date"],"2026-12-24")
            self.assertEqual(set(actual["names"]),{"00700","08000"})
            self.assertIn("騰訊控股",actual["names"]["00700"])
            self.assertEqual(actual["gem"],["08000"])
            self.assertIs(hk_directory.directory(),actual)
            self.assertEqual(request.call_count,1)
            hk_directory.release()
            self.assertEqual(hk_directory.directory(),actual)
            self.assertEqual(request.call_count,2)

    def test_temporary_outage_preserves_a_dated_directory_until_refresh_succeeds(self):
        with patch.object(hk_directory,"fetch",side_effect=[workbook(),OSError("offline"),workbook()]) as fetch, \
             patch.object(hk_directory.time,"monotonic",side_effect=[0,0,22000,22000,22010,22100,22100]):
            live=hk_directory.directory()
            old=hk_directory.directory()
            self.assertTrue(old["stale"])
            self.assertNotIn("stale",live)
            self.assertEqual(old["names"],live["names"])
            self.assertEqual(old["date"],live["date"])
            self.assertIs(old,hk_directory.directory())
            self.assertEqual(fetch.call_count,2)
            self.assertEqual(hk_directory.directory(),live)
            self.assertEqual(fetch.call_count,3)

    def test_lookup_failure_is_throttled_and_does_not_require_the_directory_to_view_stocks(self):
        with patch.object(hk_directory,"fetch",return_value=b"<err>try later</err>") as request:
            for _ in range(2):
                with self.assertRaisesRegex(ValueError,"名称表暂不可用"):
                    hk_directory.directory()
            self.assertEqual(request.call_count,1)
        stocks=themes.hk_stocks()
        codes={r["code"] for r in stocks}
        self.assertEqual(len(codes),len(stocks))
        self.assertTrue(all(len(k)==5 and k.isdigit() for k in codes))
        self.assertTrue({"00700","00981","02513"}<=codes)
        groups=themes.watchlists()
        self.assertFalse(any(r["code"] in codes for rows in groups.values() for r in rows))
        self.assertEqual(set(r["group"] for r in stocks)-{"港股"},set(groups)-set(themes.INDICES))
