"""Only temporary copies are used for mutations. No desktop windows are opened."""
from __future__ import annotations

from contextlib import ExitStack
import gzip
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import app
from research import distributions, fundamentals, market, paths, preferences, storage
from research.codec import encode, digest
from research.rules import Settings


def example():
    chart=dict(count=73,main="ema",style="hollow",size="normal",signals=True,model="macd",
               lengths=[5,18,60],hidden=[18],panels=["amount","rsi"])
    return dict(watch=["600519","000001","510300"],group="我的自选",period="week",theme="dark",
                price=dict(basis="qfq",marks=False),charts={"day":chart},
                plans=[dict(name="测试均线",settings=Settings(model="cross",slots=4).dump())])


class ManagementTest(unittest.TestCase):
    def setUp(self):
        self.stack=ExitStack()
        self.addCleanup(self.stack.close)
        self.root=Path(self.stack.enter_context(tempfile.TemporaryDirectory())).resolve()
        self.local=self.root/"local"
        self.file=self.local/"settings.json"
        self.db=self.local/"market.sqlite3"
        self.actions=self.local/"actions.json.gz"
        names=dict(BASE=self.root,DATA=self.root/"data",LOCAL=self.local,REPORTS=self.local/"reports",
                   DOCS=self.root/"docs",DB=self.db,ACTIONS=self.actions,FUNDAMENTALS=self.local/"fundamentals.json.gz",
                   PREFERENCES=self.file,WATCHLIST=self.local/'watchlist.json',FILE=self.actions)
        for mod in (paths,storage,preferences,market,distributions,fundamentals,app):
            for name,value in names.items():
                if hasattr(mod,name):
                    self.stack.enter_context(patch.object(mod,name,value))

    def test_fund_favorites_use_a_separate_market_key_and_preserve_order(self):
        marks=[["lof/161725","白酒基金"],["otc/000001","华夏成长混合"]]
        values=dict(example(),fundMarks=marks)
        self.assertEqual(preferences.validate(values)["fundMarks"],marks)
        self.assertIn("000001",values["watch"])
        for bad in [marks*2,[["stock/000001","公司"]],[["lof/../001","基金"]],
                    [["otc/000001",""]],[["otc/000001",False]],{"a":"b"}]:
            with self.assertRaises(ValueError):
                preferences.validate(dict(values,fundMarks=bad))

    def test_backup_preserves_blend_rules_without_an_extra_list_of_codes(self):
        profile=dict(pool="custom",weights={"pb":2,"turn20":3},basis="lagged",slots=2,preferred=8,
                     start="2023-01-04",end="2024-12-31",latest=True,capital=100000,coverage=70,
                     commission=2.5,slip=7,minimum=5)
        v=dict(example(),blend=profile)
        preferences.save_backup(v,"")
        self.assertEqual(preferences.read_backup()["values"],v)
        legacy = dict(v,blend=profile|{"full":False})
        self.assertEqual(preferences.validate(legacy),legacy)
        for extra in ({"full":True},{"full":0},{"codes":["000001"]},{"weights":{"roe":False}},{"preferred":50},{"latest":1}):
            with self.assertRaises(ValueError):
                preferences.validate(dict(v,blend=profile|extra))

    def test_check_includes_optional_financial_file_and_flags_damage(self):
        self.stack.enter_context(patch.object(market,'membership',return_value={}))
        self.assertEqual(storage.verify()["fundamentals"],"missing")
        self.local.mkdir()
        fundamentals.FUNDAMENTALS.write_bytes(b"broken")
        self.assertEqual(storage.verify()["fundamentals"],"invalid")
        self.assertEqual(storage.usage()["breakdown"]["fundamentals"],6)

    def test_watch_folders_share_one_revision_and_survive_legacy_clients(self):
        codes=["600519","00700","00981"]
        groups=[dict(name="常看",id="g1",codes=codes[:2]),dict(name="港股",id="ghk",codes=codes[1:])]
        first=app.manage(dict(action="watchSave",codes=codes,revision="",folders=groups))
        self.assertEqual(app.manage({"action":"watchRead"})["folders"],groups)
        with self.assertRaises(ValueError):
            app.manage(dict(action="watchSave",codes=codes,revision="",folders=[]))
        next_list=app.manage(dict(action="watchSave",codes=codes[::2],revision=first["revision"]))
        self.assertEqual([g["codes"] for g in next_list["folders"]],[["600519"],["00981"]])
        removed=app.manage(dict(action="watchSave",codes=next_list["codes"],revision=next_list["revision"],folders=[]))
        self.assertEqual(removed["codes"],next_list["codes"])
        self.assertEqual(removed.get("folders",[]),[])

    def test_backup_accepts_optional_layout_and_scoped_folders(self):
        layout=dict(font="large",colors="green",double="expand",resume=True,left=0,right=260)
        folder=dict(name="芯片",id="gchip",codes=["600519"])
        v=dict(example(),folders=[folder],layout=layout,theme="system")
        preferences.save_backup(v,"")
        self.assertEqual(preferences.read_backup()["values"],v)
        for patch_value in (dict(left=-1),dict(font="invalid"),dict(right=True),dict(resume=1),dict(extra="field")):
            with self.subTest(patch=patch_value),self.assertRaises(ValueError):
                preferences.validate(dict(v,layout=dict(layout,**patch_value)))
        for patch_value in (dict(id="g!"),dict(codes=["00981"]),dict(name=" "),(dict(codes=["600519"]*2)),dict(name="全部自选")):
            with self.subTest(patch=patch_value),self.assertRaises(ValueError):
                preferences.validate(dict(v,folders=[dict(folder,**patch_value)]))
        for item in (dict(folder,id="g2"),dict(folder,name="芯片2")):
            with self.assertRaises(ValueError):
                preferences.validate(dict(v,folders=[folder,item]))

    def test_read_only_start_does_not_create_local(self):
        self.assertEqual(storage.usage()["localBytes"],0)
        self.assertEqual(preferences.revision(),"")
        self.assertFalse(self.local.exists())

    def test_backup_and_restore_are_bounded_and_idempotent(self):
        values=example()
        self.assertTrue(preferences.save_backup(values,"")["changed"])
        stamp=preferences.revision()
        self.assertTrue(stamp)
        self.assertEqual(app.manage({"action":"read"})["values"],values)
        self.assertFalse(preferences.save_backup(values,stamp)["changed"])
        self.assertEqual(stamp,preferences.revision())
        before=self.file.read_bytes()
        values["period"]="day"
        with self.assertRaises(ValueError):
            preferences.save_backup(values,"")
        self.assertEqual(before,self.file.read_bytes())
        with patch.object(storage.os,"replace",side_effect=OSError("disk unavailable")):
            with self.assertRaises(OSError):
                preferences.save_backup(values,stamp)
        self.assertEqual(before,self.file.read_bytes())
        self.assertEqual(list(self.local.iterdir()),[self.file])
        self.assertTrue(app.manage(dict(action="save",values=values,revision=stamp))["changed"])
        self.assertEqual(preferences.read_backup()["values"],values)

    def test_display_preferences_validate_refresh_and_accept_legacy_backups(self):
        values=example()
        preferences.save_backup(values,"")
        self.assertNotIn("poll",preferences.read_backup()["values"])
        for delay in (3,5,10,30):
            values.update(theme="system",poll={"delay":delay,"auto":delay!=30})
            preferences.save_backup(values,preferences.revision())
            self.assertEqual(app.manage({"action":"read"})["values"],values)
        before=self.file.read_bytes()
        for invalid in (None,{},{"delay":5},{"delay":5,"auto":1},{"delay":"5","auto":False},
                        {"delay":3.0,"auto":True},{"delay":1,"auto":True},{"delay":-5,"auto":True},
                        {"delay":5,"auto":True,"extra":1}):
            with self.subTest(poll=invalid),self.assertRaises(ValueError):
                preferences.save_backup(dict(values,poll=invalid),preferences.revision())
        with self.assertRaises(ValueError):
            preferences.save_backup(dict(values,theme="unknown"),preferences.revision())
        self.assertEqual(before,self.file.read_bytes())

    def test_backup_includes_independent_ordered_favorites_and_accepts_older_settings(self):
        original=example()
        preferences.save_backup(original,"")
        self.assertEqual(preferences.read_backup()["values"],original)
        stars={"indices":["hkHSI","cs950125","sh000510","sh000001"],
               "strategies":["momentum","cross","macd","composite"]}
        current=dict(original,stars=stars,indices=["sh000001","sz399001"])
        preferences.save_backup(current,preferences.revision())
        self.assertEqual(app.manage({"action":"read"})["values"],current)
        self.assertEqual(list(self.local.iterdir()),[self.file])
        before=self.file.read_bytes()
        invalid=(None,{},dict(stars,other=[]),dict(stars,indices=["000001"]),
                 dict(stars,indices=["hkHSI","hkHSI"]),dict(stars,indices=[[]]),
                 dict(stars,strategies=["cross","cross"]),dict(stars,strategies=["invalid"]),
                 dict(stars,strategies="momentum"),dict(stars,indices=["cross"]))
        for item in invalid:
            with self.subTest(invalid=item),self.assertRaises(ValueError):
                preferences.save_backup(dict(current,stars=item),preferences.revision())
            self.assertEqual(self.file.read_bytes(),before)
        empty=dict(current,stars=dict(indices=[],strategies=[]))
        preferences.save_backup(empty,preferences.revision())
        self.assertEqual(preferences.read_backup()["values"],empty)

    def test_watchlist_survives_restart_merge_conflict_and_invalid_codes(self):
        self.assertEqual(app.manage({"action":"watchRead"}),{"codes":[],"revision":""})
        self.assertFalse(self.local.exists())
        codes=[str(600000+i) for i in range(128)]+["00700","510300"]
        saved=app.manage(dict(action="watchSave",codes=codes,revision=""))
        self.assertTrue(saved["revision"])
        self.assertEqual(preferences.read_watch()["codes"],codes)
        self.assertEqual(preferences.save_watch(codes,saved["revision"]),saved)
        self.assertFalse(self.file.exists())
        f=self.local/"watchlist.json"
        self.assertEqual(storage.usage()["breakdown"]["watchlist"],f.stat().st_size)
        before=f.read_bytes()
        for bad in ([],["0700"],[12345],["<bad>"],["../.."],["hk00700"],["600000","600000"]):
            with self.assertRaises(ValueError):
                preferences.save_watch(bad,saved["revision"])
        with self.assertRaisesRegex(ValueError,"其他页面"):
            preferences.save_watch(codes[1:],"")
        with patch.object(storage.os,"replace",side_effect=OSError("disk unavailable")):
            with self.assertRaises(OSError):
                preferences.save_watch(codes[1:],saved["revision"])
        self.assertEqual(f.read_bytes(),before)
        self.assertEqual(list(self.local.iterdir()),[f])
        latest=preferences.save_watch(codes[1:],saved["revision"])
        self.assertEqual(preferences.read_watch()["codes"],codes[1:])
        self.assertNotEqual(latest["revision"],saved["revision"])

    def test_watch_file_is_protected_if_unrecognised(self):
        self.local.mkdir()
        f=self.local/"watchlist.json"
        f.write_bytes(b'{"external":1}')
        with self.assertRaisesRegex(ValueError,"watchlist.json"):
            preferences.save_watch(["600123"],"")
        self.assertEqual(f.read_bytes(),b'{"external":1}')
        with patch("research.paths.linked",side_effect=lambda p:p==f):
            with self.assertRaisesRegex(ValueError,"指向其他位置"):
                preferences.read_watch()

    def test_settings_allow_large_mixed_list_and_optional_columns(self):
        body=example()
        body.update(watch=[str(600000+i) for i in range(6015)]+["00700","510300"],
                    grid=dict(mode="custom",custom=["pe","pb","change"],metric="pb",order="pe",asc=True))
        self.assertTrue(preferences.save_backup(body,"")["changed"])
        self.assertEqual(preferences.read_backup()["values"],body)
        for market in ("cn","all","hk"):
            prefs=dict(body,grid=dict(body["grid"],market=market),group="港股观察")
            self.assertEqual(preferences.validate(prefs),prefs)
            layout=dict(prefs,grid=dict(prefs["grid"],compact=True,showRange=False,showSpark=True))
            self.assertEqual(preferences.validate(layout),layout)
        for key,value in (("compact","yes"),("showRange",1),("showSpark","bad"),("unknown",False),("mode","../"),("custom",["pe","pe"]),("asc",1),("order","bad"),("metric","unknown"),("market","other")):
            with self.assertRaises(ValueError):
                preferences.validate(dict(body,grid=dict(body["grid"],**{key:value})))

    def test_optional_price_scale_is_backward_compatible_and_bounded(self):
        body=example()
        self.assertEqual(preferences.validate(body),body)
        chart=body["charts"]["day"]
        chart["logPrice"]=True
        self.assertEqual(preferences.validate(body),body)
        chart["logPrice"]="true"
        with self.assertRaises(ValueError):
            preferences.validate(body)

    def test_strategy_expansion_survives_backup_and_respects_market_limits(self):
        body=example()
        chart=body["charts"]["day"]
        chart.update(model="supertrend",panels=["aroon","roc","trix","mfi","cmf","force","emv"])
        chart["panels"].extend(["streak","williams","bias","stochrsi","mom63","multi","tsi","kst","connors"])
        body["stars"]=dict(indices=[],strategies=["connors","sar","turtle","multi","reversal","kst"])
        body["plans"].append(dict(name="月度反转",settings=Settings(model="reversal",hold=0,filters="g").dump()))
        for overlay in ("supertrend","kama","keltner","chandelier","turtle","sar"):
            chart["main"]=overlay
            self.assertEqual(preferences.validate(body),body)
        self.assertTrue(preferences.save_backup(body,"")["changed"])
        self.assertEqual(preferences.read_backup()["values"],body)
        for scope in ("line","close-index.day","hk-index.day"):
            with self.assertRaises(ValueError):
                preferences.validate_chart(scope,chart)

    def test_invalid_content_never_overwrites_other_files(self):
        for mutation in (lambda x:x.update(unknown=1),lambda x:x.update(watch=["../"]),
                         lambda x:x.update(watch=["600519"]*13),lambda x:x.update(group="任意目录"),
                         lambda x:x["plans"][0]["settings"].update(slots=100),
                         lambda x:x["charts"]["day"].update(panels=["rsi","rsi"]),
                         lambda x:x["charts"]["day"].update(lengths=[True])):
            body=example()
            mutation(body)
            with self.assertRaises(ValueError):
                preferences.save_backup(body,"")
        self.local.mkdir()
        self.file.write_text("unrelated",encoding="utf-8")
        with self.assertRaises(ValueError):
            preferences.save_backup(example(),preferences.revision())
        self.assertEqual(self.file.read_text("utf-8"),"unrelated")
        with self.assertRaises(ValueError):
            storage.save_bytes(self.root/"other.txt",b"unexpected")

    def test_directory_actions_are_fixed(self):
        with patch.object(os,"startfile",create=True) as launch:
            with self.assertRaises(ValueError):
                app.manage({"action":"open","folder":".."})
            app.manage({"action":"open"})
            launch.assert_called_once_with(str(self.local))
            self.assertTrue(self.local.is_dir())
        self.assertEqual(list(self.local.iterdir()),[])

    def test_disk_categories_and_junction_guard(self):
        paths.ensure_directory(paths.REPORTS)
        (paths.REPORTS/"test.csv").write_bytes(b"100")
        self.actions.write_bytes(b"11")
        (self.local/"notes.txt").write_bytes(b"0")
        (self.root/"test.py").write_bytes(b"x=1")
        self.db.write_bytes(b"test")
        (self.local/"market.sqlite3-wal").write_bytes(b"w")
        size=storage.usage()
        self.assertEqual(size["reports"],1)
        self.assertEqual(size["localBytes"],11)
        self.assertEqual(size["bytes"],14)
        self.assertEqual(size["breakdown"]["market"],5)
        with patch.object(paths,"linked",side_effect=lambda p:p==self.local):
            with self.assertRaises(ValueError):
                paths.ensure_directory(paths.REPORTS)

    def test_offline_check_detects_bad_records(self):
        day=market.ASOF
        rows=[[day,10.,10.,10.,10.,10.,100,10.,None]]
        self.local.mkdir()
        with sqlite3.connect(self.db) as con:
            market.initialize(con)
            con.execute("INSERT INTO daily VALUES (?,?,?,?,?,?,?,?,?,?)",
                        ("600519","测试",day,day,1,day,"source","today",digest(rows),encode(rows)))
        con.close()
        good={"asof":day,"stocks":{"600519":[{"date":day}]}}
        self.actions.write_bytes(gzip.compress(json.dumps(good).encode()))
        with patch.object(market,"membership",return_value={"600519":"测试"}):
            report=storage.verify()
            self.assertEqual((report["daily"],report["actions"]),("ok","ok"))
            self.assertEqual(report["distributions"],1)
            con=sqlite3.connect(self.db)
            con.execute("UPDATE daily SET rows=99")
            con.commit()
            con.close()
            self.actions.write_bytes(b"broken")
            report=storage.verify()
            self.assertEqual((report["daily"],report["actions"]),("invalid","invalid"))
