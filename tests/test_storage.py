import gzip
import sqlite3
import unittest
from unittest.mock import patch

from research.codec import MAGIC,canonical,decode,encode
from research.storage import DATA_CAP, MIB, guard

class StorageTest(unittest.TestCase):
    def setUp(self):
        self.rows=[
          ["2026-09-30",10.11,9.93,10.12,9.88,10.00,125301,12025.19,3.25],
          ["2026-10-08",4.42,4.65,4.71,4.42,4.65,121,6.0,None],
          ["2026-10-09",5000.0,5000.0,5000.0,5000.0,5000.0,800000000,774178390.36,0.0]]

    def test_signs_volume_large_amount_and_missing_turnover(self):
        blob=encode(self.rows)
        self.assertTrue(gzip.decompress(blob).startswith(MAGIC))
        self.assertEqual(decode(blob),self.rows)
        self.assertEqual(canonical(decode(blob)),canonical(self.rows))

    def test_read_old_data_and_never_round_unknown_precision(self):
        old=gzip.compress(canonical(self.rows))
        self.assertEqual(decode(old),self.rows)
        self.rows[0][1]=10.1131
        self.assertEqual(decode(encode(self.rows)),self.rows)

    def test_invalid_data(self):
        with self.assertRaises(ValueError):decode(gzip.compress(MAGIC+b'bad'))
        with self.assertRaises(ValueError):encode([])
        with self.assertRaises(ValueError):encode(self.rows[::-1])

    def test_budget(self):
        db=sqlite3.connect(":memory:")
        try:
            with patch("research.storage.shutil.disk_usage") as disk:
                disk.return_value.free=MIB
                with self.assertRaises(RuntimeError):guard(db)
                disk.return_value.free=4*1024*MIB
                guard(db)
                self.assertEqual(db.execute("PRAGMA max_page_count").fetchone()[0]*
                   db.execute("PRAGMA page_size").fetchone()[0],DATA_CAP)
        finally:
            db.close()
