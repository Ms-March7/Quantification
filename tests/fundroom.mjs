import test from 'node:test'
import assert from 'node:assert/strict'
import {applyFundChanges,applyShareHistory,curve,fundRows,interval,premium,navCoverage} from '../web/fundroom.js'
import {flows,matchFlow,splitOrders,observationSpans,activePeriod} from '../web/capital.js'
import {sample,unitPct} from '../web/insight.js'
import {savedPage} from '../web/layout.js'
import {universe} from '../web/library.js'
import {sessionRange} from '../web/indexboard.js'
import {lookUp,makeCompanies} from '../web/markettools.js'
import {quickResults,directoryTargets} from '../web/quickfind.js'

test('fund code aliases retain separate types, units, managers and NAV dates',()=>{
  const map={
    '000001':['示例混合','混合型-灵活','SLHH',1.28,2.22,-0.1,'2026-12-28',false],
    '501018':['原油基金','QDII-商品','YY',1.22,2.33,null,'2026-12-25',false,'原油LOF','示例基金管理公司'],
    '000198':['示例货币','货币型','SLHB',.2,.74,null,'2026-12-28',true]
  }
  const funds=fundRows(map),listed=funds.find(r=>r.code==='501018')
  assert.equal(listed.category,'QDII')
  assert.ok(listed.search.includes('原油lof')&&listed.search.includes('示例基金管理公司'))
  assert.equal(funds.find(r=>r.code==='000001').category,'混合')
  assert.equal(listed.change,null)
  assert.equal(funds.find(r=>r.code==='000198').money,true)
})

test('fund cutoff counts disclosed NAVs instead of marking the entire list as freshly updated',()=>{
  const base={day:'2026-12-28',nav:1.15},fresh={day:'2026-12-29',nav:1.14}
  const rows=[base,fresh,{...fresh,money:true},base,{...fresh,nav:null},{day:null,nav:2}]
  assert.deepEqual(navCoverage(rows),{latest:fresh.day,common:base.day,total:3,updated:1})
  assert.equal(navCoverage([fresh,base]).common,fresh.day)
  assert.deepEqual(navCoverage([]),{latest:'',common:'',total:0,updated:0})
})

test('a late change packet cannot cross snapshots or overwrite yields and current returns',()=>{
  const list=[{code:'000001',change:null},{code:'000002',change:0},{code:'000003',money:true},{code:'000004',change:null}]
  const directory={list,fetched:'A'},values={'000001':-1.52,'000002':1,'000003':2,'000004':-101}
  assert.equal(applyFundChanges(directory,{stamp:'B',values}),0)
  assert.equal(applyFundChanges(directory,{stamp:'A',values}),1)
  assert.deepEqual(list.map(r=>r.change),[-1.52,0,undefined,null])
})

test('a selected history fills only a matching NAV date without moving the list date',()=>{
  const share={code:'007869',day:'2026-12-28',nav:113.7444,cum:113.7444,change:null}
  const doc={code:'007869',money:false,rows:[['2026-12-28',113.7444,113.7444,.01],['2026-12-29',114,114,.22]]}
  for(const diff of [{day:'2026-12-24'},{nav:113.7445},{cum:113.721},{money:true},{code:'000001'},{change:0}]){
    assert.equal(applyShareHistory({...share,...diff},doc),false)
  }
  assert.equal(applyShareHistory(share,doc),true)
  assert.equal(share.change,.01)
  assert.equal(share.day,'2026-12-28')
})

test('unit NAV and exchange price are compared only on matching dates',()=>{
  const b={last:1.053,quote_at:'2026-12-29T15:30:03+08:00'}
  assert.equal(premium(b,1,'2026-12-28'),null)
  assert.equal(premium(b,0,'2026-12-29'),null)
  assert.equal(premium(null,1,'2026-12-29'),null)
  assert.equal(unitPct(premium(b,1,'2026-12-29')),'+5.30%')
})

test('calendar spans clamp month ends and include the prior disclosure for a closed day',()=>{
  const rows=[['2024-01-31'],['2024-02-28'],['2024-02-29'],['2024-03-01'],['2024-03-31']]
  assert.deepEqual(interval(rows,'1m'),rows.slice(2))
  assert.equal(interval([['2025-12-26'],['2025-12-29'],['2026-12-28']],'1y')[0][0],'2025-12-26')
  assert.equal(interval(rows,'all'),rows)
})

test('fund curve avoids repeated rounding and treats distributions as events',()=>{
  const rows=[['a',1,null,0],['b',1.33333,null,33.33],['c',1.2,null,-10,'分红'],
    ['d',.60,null,0,'拆分'],['e',.75,null,25]]
  const r=curve(rows)
  assert.ok(Math.abs(r.gain-49.999625)<1e-6)
  assert.ok(Math.abs(r.drawdown+10)<1e-6)
  assert.equal(r.decline.start,'b')
  assert.equal(r.decline.end,'c')
  assert.equal(r.decline.recovery,'e')
  assert.ok(Math.abs(r.data[3].dip+10)<1e-6)
  assert.equal(curve(rows.slice(0,3)).decline.recovery,null)
})

test('money, missing changes and one-point series never imply a zero return',()=>{
  assert.equal(curve([['a',1,1,0]]).gain,null)
  for(const result of [curve([['a',.2,.7,0],['b',.25,.75,0]],true),
    curve([['a',1,1,0],['b',1.1,1.1,null],['c',1.21,1.21,10]])]){
    assert.equal(result.gain,null)
    assert.equal(result.drawdown,null)
    assert.equal(result.data.at(-1).rate,null)
  }
})

test('pixel sampling keeps both extrema and the endpoints in time order',()=>{
  const points=Array.from({length:5000},(_,i)=>({x:i/10,y:i===2401?-200:i===2404?300:i%12}))
  const compact=sample(points,500)
  assert.ok(compact.length<=2000&&compact.includes(points[2401])&&compact.includes(points[2404]))
  assert.equal(compact[0],points[0])
  assert.equal(compact.at(-1),points.at(-1))
  assert.ok(compact.every((r,i)=>!i||r.x>compact[i-1].x))
})

test('flow periods offer actual coverage and never invent the rest of a 120 day window',()=>{
  assert.deepEqual(observationSpans(4),[4])
  assert.deepEqual(observationSpans(10),[5,10])
  assert.deepEqual(observationSpans(106),[5,10,20,60,106])
  assert.equal(activePeriod(106,120),106)
  assert.equal(activePeriod(120,60),60)
  assert.equal(activePeriod(9,20),9)
  assert.deepEqual(splitOrders({huge:500,large:-500,medium:60,small:200},true).map(x=>x.label),['特大单','大单','小单','散单'])
})
test('cold lookups load only the needed directory and keep fund, stock and LOF routes distinct',()=>{
  assert.deepEqual(directoryTargets('000001',[{code:'000001'}]),['otc'])
  assert.deepEqual(directoryTargets('161725',[{code:'161725',lof:true}]),['lof'])
  assert.deepEqual(directoryTargets('基金 白酒',[]),['otc','lof'])
  assert.deepEqual(directoryTargets('上证',[]),[])
  assert.deepEqual(directoryTargets('603986',[{code:'603986'}]),[])
  assert.deepEqual(directoryTargets('000198',[{code:'000198',unconfirmed:true}]),['otc'])
  const many=Array.from({length:200},(_,i)=>['0'+String(i).padStart(5,'0'),['白酒混合基金'+i,'混合型','BJ']])
  many.push(['018900',['白酒','指数型','BJ']])
  const rows=fundRows(Object.fromEntries(many))
  const result=quickResults('场外 白酒',{},[],[],{},()=>rows)
  assert.equal(result.length,12)
  assert.equal(result[0].name,'白酒')
})
test('flow periods never silently shorten and order bars share one absolute scale',()=>{
  const rows=[{main:4},{main:21},{main:-10}]
  assert.equal(flows(rows,2),11)
  assert.equal(flows(rows,5),null)
  assert.equal(flows([...rows,{main:null}],2),null)
  const result=splitOrders({huge:500,large:-250,medium:-100,small:null})
  assert.deepEqual(result.map(r=>r.fill),[50,25,10,0])
  const names=[['601857','中国石油'],['00700','腾讯控股'],['300308','中际旭创'],['588170','科创ETF']]
  assert.equal(matchFlow('中际',names)[0][0],'300308')
  assert.equal(matchFlow('６０１８５７',names)[0][0],'601857')
  assert.deepEqual(matchFlow('腾讯',names),[])
})

test('search separates listed LOF and ETF; cycle comes from a reviewed table',()=>{
  const info={benchmarks:[],library:{lof:{'161725':'白酒基金LOF'},funds:{'159516':['设备','行业主题','',''],'517000':['沪港深','跨境','','']},trading:{'517000':'T+1'}}}
  const quotes=lookUp('白酒',makeCompanies(info))
  assert.equal(quickResults('白酒',{},quotes)[0].kind,'LOF')
  const rows=universe(info,[])
  assert.equal(rows.find(r=>r.code==='159516').cycle,'')
  assert.ok(rows.find(r=>r.code==='517000').search.includes('t+1'))
  for(const hash of ['#funds/lof/161725','#funds/otc/000001','#strategies/flow/603986','#strategies/seats/600000','#national/watch/510500'])assert.equal(savedPage(hash),hash)
  assert.equal(savedPage('#funds/otc/../000001'),'')
})

test('fund marks, listings, index and company codes cannot be mistaken for a synthetic stock',()=>{
  const otc=fundRows({'000198':['天弘余额宝货币','货币型','THYEB'],'000001':['华夏成长混合','混合型','HXCZ']})
  const lof=fundRows({'161725':['招商中证白酒指数A','指数型','ZSZZBJ',null,null,null,null,false,'白酒LOF']})
  const directory=kind=>kind==='lof'?lof:otc
  const find=(term,quotes=[],prefer=false)=>quickResults(term,{},quotes,[],{},directory,prefer)
  const fallback=lookUp('000198',[])
  assert.equal(fallback[0].unconfirmed,true)
  assert.deepEqual(find('000198',fallback).map(x=>x.key),['funds/otc/000198'])
  assert.equal(find('基金　ＴＨＹｅｂ')[0].key,'funds/otc/000198')
  assert.equal(find('净值 余额宝')[0].kind,'场外基金')
  assert.deepEqual(find('场外 白酒'),[])
  assert.equal(find('LOF: 白酒')[0].key,'funds/lof/161725')
  assert.equal(find('基金161725')[0].kind,'LOF净值')
  const quotes=[{name:'平安银行',code:'000001',rank:0},{name:'上证指数',code:'sh000001',rank:1,index:true}]
  assert.deepEqual(find('000001',quotes).map(x=>x.action),['openResult','route','openIndex'])
  assert.equal(find('000001',quotes,true)[0].name,'华夏成长混合')
  assert.equal(find('基金 000001',quotes).length,1)
  assert.equal(find('000199',lookUp('000199',[]))[0].action,'openResult')
})
test('index range markers require a reliable bounded high and low',()=>{
  const tick={low:12,high:20,last:14}
  assert.equal(sessionRange(tick),25)
  assert.equal(sessionRange({...tick,last:20}),100)
  for(const row of [null,{...tick,low:20},{...tick,delayed:true},{...tick,last:21},{...tick,high:NaN}])assert.equal(sessionRange(row),null)
})
