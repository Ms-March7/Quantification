"""Point-in-time properties and numerical parity with the plotter."""
import datetime as dt
import json
import math
from pathlib import Path
import shutil
import subprocess
import unittest

from research.classic import ADDITIONAL, GROUPS, Technical
from research.indicators import Bar, MODELS, derive


def series(size=480, split=None):
    price=50.
    rows=[]
    for i in range(size):
        d=(dt.date(2021,1,1)+dt.timedelta(days=i)).isoformat()
        close=50+.005*i+5*math.sin(i*.19)+2.5*math.cos(i*.57)+1.2*math.cos(i*1.2)
        scale=2 if split and i>=split else 1
        rows.append([d,price/scale,close/scale,(max(price,close)+.51)/scale,
                     (min(price,close)-.38)/scale,price/scale,905+67*(i%23),412.,1.])
        price=close
    return rows


class TechnicalTest(unittest.TestCase):
    def test_model_order_and_groups(self):
        self.assertEqual(tuple(ADDITIONAL),Bar._fields[-len(ADDITIONAL):])
        keys=sum(GROUPS.values(),())
        self.assertEqual(len(set(keys)),36)
        self.assertEqual(set(keys),set(MODELS)-{"confirm","composite"})

    def test_prefix_and_ex_date_invariance(self):
        rows=series(split=114)
        all_bars=derive(rows)
        for end in [1,9,14,20,27,34,114,115,231,429]:
            self.assertEqual(list(derive(rows[:end]).values()),list(all_bars.values())[:end])
        plain=derive(series())
        for k in ADDITIONAL:
            signals=[b.signal(k) for b in all_bars.values()]
            self.assertEqual(signals,[b.signal(k) for b in plain.values()],k)
            self.assertTrue(set(signals)<={"","G","S"})
        self.assertEqual(list(all_bars.values())[114].factor,2)

    def test_no_phantom_orders_during_flat_trade(self):
        rows=[[str(i).zfill(4),100.,100.,100.,100.,100.,5000,5000.,0.] for i in range(245)]
        for b in derive(rows).values():
            self.assertFalse(any(b.signal(k) for k in ADDITIONAL))

    def test_channels_exclude_current_day_and_state_must_reset(self):
        closes=[10.]*20+[11.,12.,13.,7.,6.,17.]
        rows=[[str(i).zfill(4),c,c,c,c,closes[i-1] if i else c,{23:5000,25:8000}.get(i,1000),1000,1] for i,c in enumerate(closes)]
        bars=list(derive(rows).values())
        for model in ("donchian","obv"):
            self.assertEqual([b.signal(model) for b in bars[20:]],["G","","","S","","G"])

    def test_extended_windows_reference_calculations(self):
        raw = series(230)
        tech = Technical()
        closes, highs, lows, ranges, typical, amounts = [], [], [], [], [], []
        for i, (_, _, c, h, l, ref, v, _, _) in enumerate(raw):
            closes.append(c)
            tech.step(closes, highs, lows, h, l, v)
            x = tech.extended
            highs.append(h)
            lows.append(l)
            typical.append((h+l+c)/3)
            ranges.append(max(h, ref)-min(l, ref))
            amounts.append(v)
            if i == 9:
                self.assertAlmostEqual(x.kama, sum(closes)/10)
                self.assertAlmostEqual(x.atr10, sum(ranges)/10)
            if i == 21:
                self.assertAlmostEqual(x.atr22, sum(ranges)/22)
            if i < 25:
                continue
            # 相邻两日可能共享极值，Aroon 从最近一次极值计算。
            self.assertEqual(x.aroon_up, 4*max((v,j) for j,v in enumerate(highs[-26:]))[1])
            self.assertEqual(x.aroon_down, 4*max((-v,j) for j,v in enumerate(lows[-26:]))[1])
            self.assertAlmostEqual(x.roc, 100*(c/closes[-21]-1))
            self.assertAlmostEqual(x.chandelier, max(highs[-22:])-3*x.atr22)
            signed = [typical[j]*amounts[j]*(1 if typical[j]>typical[j-1] else -1) for j in range(i-13,i+1)]
            self.assertAlmostEqual(x.mfi, 100*sum(z for z in signed if z>0)/sum(map(abs, signed)))
            flow = sum((2*r[2]-r[3]-r[4])*r[6]/(r[3]-r[4]) for r in raw[i-19:i+1])
            self.assertAlmostEqual(x.cmf, flow/sum(amounts[-20:]))

    def test_named_rules_breakouts_wilder_and_impulse(self):
        def exact(prices):
            return [[str(i).zfill(4),p,p,p,p,prices[i-1] if i else p,1000,1000.,1.]
                    for i,p in enumerate(prices)]
        prices = [10.]*55+[11.,12.,12.,9.,8.]
        bars = list(derive(exact(prices)).values())
        self.assertEqual([b.turtle for b in bars[54:]],["","G","","","S",""])
        self.assertEqual([b.sar for b in derive(exact([10.,11.,12.,13.,8.,7.,15.])).values()],
                         ["","","","","S","","G"])
        closes,highs,lows = [],[],[]
        tech = Technical()
        active = False
        for i,b in enumerate(derive(series()).values()):
            old_ema,old_hist=tech.approaches.ema13,tech.macd
            closes.append(b.c)
            tech.step(closes,highs,lows,b.h,b.l,b.hands)
            highs.append(b.h)
            lows.append(b.l)
            ema = tech.approaches.ema13
            self.assertLessEqual(tech.approaches.af,.20)
            if i>=33:
                rise=ema>old_ema and tech.macd>old_hist
                fall=ema<old_ema and tech.macd<old_hist
                expected="G" if not active and rise else "S" if active and fall else ""
                self.assertEqual(b.elder,expected)
                active=rise or (active and not fall)
        prices=[10.]*190+[11.]*5+[12.]*5+[11.8,11.6,11.4,11.2,11.1,12.]
        bars=list(derive(exact(prices)).values())
        self.assertTrue(all(not b.connors for b in bars[:199]))
        self.assertEqual([b.connors for b in bars if b.connors],["G","S"])

    def test_rates_and_reversal_reference_windows(self):
        close,high,low,rsis,ksts=[],[],[],[],[]
        tech=Technical()
        for i,b in enumerate(derive(series(260)).values()):
            close.append(b.c)
            tech.step(close,high,low,b.h,b.l,b.hands)
            high.append(b.h)
            low.append(b.l)
            x=tech.approaches
            if i>=14:
                rsis.append(tech.rsi)
            if i>=44:
                rate=lambda n,j:100*(close[j]/close[j-n]-1)
                v=sum((k+1)*sum(rate(n,j) for j in range(i-m+1,i+1))/m
                      for k,(n,m) in enumerate(((10,10),(15,10),(20,10),(30,15))))
                ksts.append(v)
                self.assertAlmostEqual(x.kst,v)
                if i>=52:
                    self.assertAlmostEqual(x.signal,sum(ksts[-9:])/9)
            if i<126:
                self.assertIsNone(x.mom126)
                self.assertFalse(b.multi)
                continue
            for n in (21,63,126):
                self.assertAlmostEqual(getattr(x,"mom"+str(n)),100*(b.c/close[i-n]-1))
            self.assertAlmostEqual(x.williams,100*(b.c-max(high[-14:]))/(max(high[-14:])-min(low[-14:])))
            span=max(rsis[-14:])-min(rsis[-14:])
            self.assertAlmostEqual(x.stoch,100*(tech.rsi-min(rsis[-14:]))/span)
            self.assertAlmostEqual(x.bias,100*(b.c*6/sum(close[-6:])-1))
            self.assertEqual(x.down,next((j for j in range(i) if close[i-j]>=close[i-1-j]),i))

    def test_short_reversals_have_explicit_resets(self):
        prices=[100.]*10+[99.,97.,94.,94.5,96.,101.,99.,97.,90.,92.,85.]
        bars=list(derive([[str(i).zfill(4),p,p,p,p,prices[i-1] if i else p,1000,1000.,1.]
                          for i,p in enumerate(prices)]).values())
        self.assertEqual([(i,b.streak) for i,b in enumerate(bars) if b.streak],
                         [(13,"G"),(15,"S"),(19,"G"),(20,"S")])
        self.assertEqual([(i,b.bias) for i,b in enumerate(bars) if b.bias],[(19,"G"),(20,"S")])

    def test_extended_entries_and_exits_are_reachable(self):
        signals = list(derive(series(850)).values())
        for model in ADDITIONAL:
            events = [b.signal(model) for b in signals]
            self.assertIn("G", events, model)
            self.assertIn("S", events, model)

    @unittest.skipUnless(shutil.which("node"),"Node.js is required for indicator parity")
    def test_plot_and_engine_values(self):
        fields={"dLine":"d_line","bollUp":"boll_up","bollLow":"boll_low","dcHigh":"dc_high",
                "dcLow":"dc_low","obvMean":"obv_mean",**{k:k for k in
                ("rsi","cci","obv","k","j","atr","adx","pdi","mdi","dif","dea","macd","ma20")}}
        extra={"aroonUp":"aroon_up","aroonDown":"aroon_down","roc":"roc","trix":"trix",
               "trixSignal":"trix_signal","kamaLine":"kama","exitLine":"chandelier","mfi":"mfi",
               "cmf":"cmf","force2":"force2","force13":"force13","emv":"emv"}
        highs,lows,closes,points=[],[],[],[]
        tech=Technical()
        snapshots=[]
        for b in derive(series(split=169)).values():
            c,h,l=b.c*b.factor,b.h*b.factor,b.l*b.factor
            closes.append(c)
            tech.step(closes,highs,lows,h,l,b.hands)
            highs.append(h);lows.append(l)
            points.append(dict(c=c,h=h,l=l,v=b.hands))
            snapshots.append({k:getattr(tech,v) for k,v in fields.items()
                              if k not in ("k","dLine") or len(points)>=9})
            a=tech.approaches
            readings={"high55":"high55","low20":"low20","sarLine":"sar","rsi2":"rsi2","ma200":"ma200",
                      "mom21":"mom21","mom63":"mom63","mom126":"mom126","tsi":"tsi","kst":"kst",
                      "kstSignal":"signal","williams":"williams","stochrsi":"stoch","bias":"bias",
                      "downCount":"down","lower5":"floor5"}
            if len(points)>=13:
                readings["ema13"]="ema13"
            snapshots[-1].update({k:getattr(a,v) for k,v in readings.items()})
            x=tech.extended
            snapshots[-1].update({k:getattr(x,v) for k,v in extra.items()
                                  if k not in ("force2","force13") or len(points)>=15})
            if len(points)>=10:
                snapshots[-1]["trendBand"]=x.lower if x.bull else x.upper
            if len(points)>=20:
                snapshots[-1]["kcHigh"]=x.ema20+2*x.atr10
                snapshots[-1]["kcLow"]=x.ema20-2*x.atr10
            if len(points)>=22:
                snapshots[-1]["ema22"]=x.ema22
        script="""import {enrich} from './web/technicals.js'
        import {readFileSync} from 'node:fs'
        console.log(JSON.stringify(enrich(JSON.parse(readFileSync(0,'utf8')))))"""
        out=subprocess.run(["node","--input-type=module","-e",script],text=True,
                           input=json.dumps(points),capture_output=True,check=True,
                           cwd=Path(__file__).resolve().parents[1],timeout=15)
        values=json.loads(out.stdout)
        self.assertEqual(len(snapshots),len(values))
        for i,(sample,plotted) in enumerate(zip(snapshots,values)):
            for key,x in sample.items():
                if x is None:
                    self.assertIsNone(plotted.get(key),(i,key))
                else:
                    self.assertAlmostEqual(x,plotted[key],places=7,msg=f"{i} {key}")
