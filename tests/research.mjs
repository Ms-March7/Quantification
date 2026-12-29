import test from 'node:test'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {S} from '../web/ui.js'
import {customSample,choosePool,initial} from '../web/blend.js'
import {marketParams,marketSource,switcher,pages,updateView,rangeStart,benchmarkName,startLimit} from '../web/breadth.js'
import {personal as watches} from '../web/watchlist.js'
import {controls,exportRows,factorText,matchPreset,rankHistory,rankRows,valuationNotes,weightParts,warnings,daySelector,plotMode,coverageYears,holdingWindows} from '../web/blendview.js'
import {broadUniverse,burstHistory,flowLimit,flowStatus,isBurst,mergePulse,monitorStats,parseFlows,
  pulseCandidates,pulseClock,rankSignals,readBatches,signalOf} from '../web/fundflow.js'
import {companies,fundRecords,chipReports,policy,reviewed} from '../web/disclosures.js'
import {orderedRows} from '../web/national.js'
import {rolling} from '../web/stability.js'
import {resolveBasket,tradeRows} from '../web/rotation.js'
import {compactHeading,coverage,extraFields,gridOptions,metric,ordered,reading,recordHistory} from '../web/watchgrid.js'
import {earningsChange,overview,statements,trailingMultiples} from '../web/quotedetail.js'
import {distribution,listComparison,peersFor,reportEvents,reportMoves,series} from '../web/valuation.js'
import {reportingPeriods,sharedRows,sortValues,usable} from '../web/valuegroup.js'

const funds={'159516':['半导体设备ETF国泰'],'588170':['科创半导体ETF华夏'],'159995':['芯片ETF华夏'],'510300':['沪深300ETF华泰柏瑞']}
const rec={ts_code:'159516.SZ',trade_time:'2026-12-25 10:20:00',buy_vol:100,sell_vol:101}
const now=Date.parse('2026-12-25T10:20:30+08:00')
const load=(...rows)=>parseFlows(JSON.stringify(rows),funds,now)

test('native file import takes the latest cumulative observation per ETF without aggregation',()=>{
  const r=load({...rec,trade_time:'2026-12-25 10:19:55',buy_vol:10001},rec,
    {...rec,ts_code:'588170.SH',trade_time:'2026-12-25T10:20:05+08:00',buy_vol:'1,100.00',buy_num:2})
  assert.equal(r.size,2)
  assert.equal(r.get('159516').net,-1)
  assert.equal(r.get('159516').sellCount,null)
  assert.equal(r.get('588170').net,999)
  assert.equal(r.get('588170').buyCount,2)
  const csv='\ufeffts_code,trade_time,buy_vol,sell_vol,sell_num,note\r\n159516,2026-12-25 10:20:00,"2,990",0,0,"a,""b"""'
  const q=parseFlows(csv,funds,now).get('159516')
  assert.equal(q.net,2990)
  assert.equal(q.sellCount,0)
  assert.equal(q.note,undefined)
  assert.equal(flowStatus(q,'2026-12-25',true,now),'盘中快照')
  assert.equal(flowStatus(q,'2026-12-25',true,now+123000),'更新滞后')
  assert.equal(flowStatus(q,'2026-12-26',true,now),'异日快照')
  assert.equal(flowStatus(q,'2026-12-25',false,now),'收盘外快照')
})

test('bad quantities, clocks, market codes, contradictory observations and empty input fail closed',()=>{
  for(const buy_vol of ['',null,-1,1.4,'5,2','null',true,'1e3',2**54])assert.throws(()=>load({...rec,buy_vol}))
  for(const trade_time of ['2026-12-25 15:00:00','2026-02-30 10:20:00','2026-12-25 09:00','20261225'])assert.throws(()=>load({...rec,trade_time}))
  for(const ts_code of ['159516.SH','588170.SZ','600123.SH','159440','../159516.SZ'])assert.throws(()=>load({...rec,ts_code}))
  assert.throws(()=>load(rec,{...rec,buy_vol:202}))
  for(const x of ['','{}','[','[]','[null]','a,b\n1,2','a'.repeat(flowLimit+1),
    'ts_code,trade_time,buy_vol,sell_vol\n159516,"x,y,1,1','ts_code,trade_time,buy_vol,sell_vol\n159516,x,2'])
    assert.throws(()=>parseFlows(x,funds,now))
})

test('coverage never promotes an older disclosure to the expected date or another clock bucket',()=>{
  const day='2026-12-25',old='2026-12-24',slot={amount:5e7,n:2,multiple:2,time:'14:55'}
  const a={day,code:'510300',amount:9,pulseDay:day,slot,share:{date:day,delta:-2}}
  const b={...a,code:'159516',amount:2,slot:{...slot,time:'14:50'},share:{date:old,delta:1}}
  const c={...a,code:'588170',day:old,pulseDay:old,amount:999,share:{date:day,delta:500}}
  const q=monitorStats([a,b,c,{code:'159995'}],day)
  assert.deepEqual(q,{day,time:'14:55',count:2,amount:11,comparable:1,bursts:['510300'],reports:2,positive:1})
  assert.equal(monitorStats([{day:''}]).amount,null)
  assert.equal(monitorStats([{day:''}]).reports,0)
  assert.equal(isBurst({...slot,n:1}),false)
  assert.equal(isBurst({...slot,amount:49_999_999}),false)
  assert.equal(isBurst({...slot,multiple:1.99}),false)
  assert.equal(isBurst(slot),true)
})

test('multiple funds tracking the same index do not inflate breadth',()=>{
  const d='2026-12-25'
  const make=(code,pulseDay=d)=>({code,pulseDay,slots:[{amount:7e7,n:3,multiple:3,time:'09:35'},{amount:55e6,n:4,multiple:4,time:'14:55'}]})
  const rows=[make('510300'),make('510310'),make('159915'),make('588080','2026-12-24')]
  const r=burstHistory(rows,d,new Map([['510300','A'],['510310','A'],['159915','B'],['588080','C']]))
  assert.equal(r[0].time,'14:55')
  assert.equal(r[0].amount,165e6)
  assert.equal(r[0].breadth,2)
  assert.equal(r[1].trades.length,3)
  assert.deepEqual(burstHistory(rows,'',new Map()),[])
})

test('broad observation includes non-disclosed trackers without matching A500 or enhanced funds by name',()=>{
  const funds={'510500':['中证500ETF南方','宽基'],'159922':['中证500ETF嘉实','宽基'],
    '159338':['中证A500ETF','宽基'],'560001':['中证500增强','宽基'],'159903':['深成ETF南方','行业主题'],
    '159516':['半导体设备','行业主题'],'159656':['沪深300成长','风格策略'],'588000':['科创50','宽基']}
  const index=(symbol,codes,group='主要指数')=>({symbol,group,funds:codes.map(code=>({code}))})
  const list=broadUniverse(funds,[index('sh000905',['510500','159922','599999']),index('sh000510',['159338']),
    index('sz399001',['159903']),index('sz159516',['159516'],'行业'),index('sh000688',['588000'],'科创板'),
    index('sz300',['159656'],'宽基')],['510500'])
  assert.deepEqual(list.groups.get('sh000905').members,['510500','159922'])
  assert.equal(list.indices.get('159338'),'sh000510')
  assert.equal(list.indices.get('588000'),'sh000688')
  assert.equal(list.indices.has('560001'),false)
  assert.equal(list.codes.length,6)
  assert.equal(list.codes.includes('159903'),true)
  assert.equal(list.codes.includes('159516'),false)
  assert.equal(list.codes.includes('159656'),false)
})

test('the shipped tracking directory puts both Jiashi and Southern in CSI 500, separate from CSI A500',()=>{
  const data=name=>readFileSync(new URL('../data/'+name,import.meta.url),'utf8')
  const funds=Object.fromEntries([...data('etf-library.csv').matchAll(/^\d{4}-\d\d-\d\d,(\d{6}),([^,]+),([^,]+),/gm)]
    .map(([,code,name,kind])=>[code,[name,kind]]))
  const members=new Map()
  for(const [,symbol,code] of data('index-etfs.csv').matchAll(/^(sh000905|sh000510),(\d{6}),/gm)){
    if(!members.has(symbol))members.set(symbol,[])
    members.get(symbol).push({code})
  }
  const benchmarks=[...members].map(([symbol,funds])=>({symbol,funds,group:'主要指数'}))
  const {codes,indices,groups}=broadUniverse(funds,benchmarks,[])
  for(const k of ['159922','510500']){
    assert.ok(codes.includes(k))
    assert.equal(indices.get(k),'sh000905')
  }
  assert.ok(groups.get('sh000905').members.length>2)
  assert.equal(indices.get('159338'),'sh000510')
  assert.ok(groups.get('sh000905').members.every(k=>!funds[k][0].includes('增强')))
})

test('2026-12-28 the Jiashi 500 burst survives the close, independently of spot quote ratio and holder tags',()=>{
  const day='2026-12-28',old='2026-12-25'
  const peak={time:'14:45',amount:1270998209.91,n:4,multiple:154.08888,total:6206443324.35,pace:21.7334}
  const close={time:'15:00',amount:55868535.10,n:4,multiple:2.93251,total:7524818063.08,pace:22.978359}
  const row=(code,amount,slots,ratio)=>({code,pulseDay:day,day,amount,book:{ratio},slots,slot:slots.at(-1)})
  const js=row('159922',7524818112,[peak,close],8.63)
  const nf=row('510500',1283979926,[{...close,multiple:.34,pace:.52}],.41)
  const gem=row('159915',12194634866,[{...peak,amount:107e7,multiple:4},{...close,multiple:1.13,pace:1.38}],1.52)
  const stale={...js,code:'stale',pulseDay:old,day:old}
  const small=row('small',49999999,[],200),all=[small,nf,gem,stale,js]
  assert.deepEqual(pulseCandidates(all,day),['159922','159915','510500'])
  const result=rankSignals(all,day)
  assert.deepEqual(result.filter(r=>r.strength).map(r=>r.code),['159922','159915'])
  assert.equal(result[0].peak.time,'14:45')
  assert.equal(result[0].pace.toFixed(2),'22.98')
  assert.equal(result[1].hitCount,1)
  assert.equal(result[1].sustained,false)
  assert.deepEqual(monitorStats(all).bursts,['159922'])
  assert.equal(monitorStats([stale],null,day).count,0)
  assert.equal(signalOf(stale,day).pace,null)
  assert.equal(signalOf(small,day).hitCount,null)
  assert.equal(signalOf(nf,day).hitCount,0)
})

test('sustained activity can qualify even without one 50 million bucket, but needs two comparator days',()=>{
  const day='2026-12-28'
  const measure=patch=>signalOf({pulseDay:day,slots:[{amount:25e6,multiple:2,total:1e8,pace:2,n:2,...patch}]},day)
  const result=measure({})
  assert.equal(result.peak,null)
  assert.equal(result.strength,5e7)
  assert.equal(result.sustained,true)
  for(const patch of [{total:1e8-1},{pace:1.999},{n:1},{pace:null}])assert.equal(measure(patch).strength,0)
})

test('a cumulative surge that faded before the close stays visible without overstating the current pace',()=>{
  const day='2026-12-28'
  const high={time:'11:00',amount:9e6,n:4,multiple:1.1,total:4.2e8,pace:3.59}
  const last={time:'15:00',amount:2e7,n:4,multiple:.49,total:5.22e8,pace:1.02}
  const r=signalOf({pulseDay:day,slots:[high,last]},day)
  assert.equal(r.sustained,false)
  assert.equal(r.pace,1.02)
  assert.equal(r.hitCount,0)
  assert.equal(r.surge.time,'11:00')
  assert.ok(r.strength>0)
  const partial={...high,n:0,multiple:null,pace:null}
  const fixed=mergePulse({date:day,rows:[high]},{date:day,rows:[partial,last]})
  assert.deepEqual(fixed.rows,[high,last])
})

test('only completed checkpoints are due across opening, lunch and the closing auction',()=>{
  const day='2026-12-28'
  for(const [clock,want] of [['09:35:59',''],['09:36:00','09:35'],['10:00:12','09:55'],
    ['11:30:59','11:25'],['11:31:00','11:30'],['13:05:59','11:30'],['13:06:00','13:05'],
    ['15:00:29','14:55'],['15:00:30','15:00']])assert.equal(pulseClock(day+'T'+clock+'+08:00',day),want)
  assert.equal(pulseClock(day+'T08:51:05+08:00','2026-12-25'),'15:00')
})

test('missing and out-of-order batches cannot remove a verified earlier checkpoint or mix dates',async()=>{
  const day='2026-12-28',a={date:day,rows:[{time:'10:00',amount:1},{time:'14:30',amount:4}]}
  const b={date:day,rows:[{time:'10:00',amount:2},{time:'11:00',amount:3}]}
  assert.deepEqual(mergePulse(a,b).rows.map(x=>x.amount),[2,3,4])
  assert.equal(mergePulse(a,null),a)
  assert.equal(mergePulse(a,{date:'2026-12-25',rows:[]}),a)
  const next={date:'2026-12-29',rows:[]}
  assert.equal(mergePulse(a,next),next)
  const seen=[],codes=Array.from({length:334},(_,k)=>k)
  const missed=await readBatches(codes,64,async batch=>{
    assert.ok(batch.length<=64)
    if(batch[0]===64)throw Error('unavailable')
    return batch
  },packet=>seen.push(...(packet||[])),()=>true,2)
  assert.equal(missed,64)
  assert.equal(new Set(seen).size,270)
  assert.ok(seen.includes(333))
  let calls=0
  await readBatches(codes,12,async batch=>batch,()=>calls++,()=>!calls)
  assert.equal(calls,1)
})

test('fund sorting keeps missing cells last and never mutates the original order',()=>{
  const sample=[{delta:null},{delta:0},{delta:-7},{delta:3}]
  assert.deepEqual(orderedRows(sample,'delta',false).map(r=>r.delta),[3,0,-7,null])
  assert.deepEqual(orderedRows(sample,'delta',true).map(r=>r.delta),[-7,0,3,null])
  assert.equal(orderedRows(sample,'',true)[0].delta,null)
})

test('point-in-time facts include original report pages and are internally consistent',()=>{
  assert.equal(Object.keys(fundRecords).length,11)
  for(const k of ['588170','159516','159995'])assert.equal(fundRecords[k],undefined)
  const valid=url=>{
    const u=new URL(url)
    assert.equal(u.protocol,'https:')
    assert.ok(['www.sse.com.cn','star.sse.com.cn','static.cninfo.com.cn'].includes(u.hostname))
    assert.match(u.hash,/^#page=\d+$/)
    assert.ok(u.pathname.match(/2026-\d+-\d+/)[0]<=reviewed)
  }
  for(const [code,entry] of Object.entries(chipReports)){
    valid(entry.annual)
    assert.equal(fundRecords[code],undefined)
    if(code!=='159995')assert.equal(entry.shares,undefined)
  }
  const plan=chipReports['159995']
  assert.match(plan.holder,/汇金资管单一/)
  assert.equal(plan.shares-plan.before,-74743302)
  assert.match(plan.prior,/\.szse\.cn.+#page=44$/)
  const jiashi=fundRecords['159922']
  assert.equal(jiashi.invest,2310720380)
  assert.equal(jiashi.weight,.4432)
  assert.equal(jiashi.asset,null)
  for(const r of Object.values(fundRecords)){
    valid(r.annual);valid(r.interim)
    assert.equal(r.begin+r.subs-r.redeems,r.end)
    assert.ok(r.invest>0&&r.invest<=r.begin)
    if(r!==jiashi)assert.ok(r.asset>0&&r.invest+r.asset<=r.begin)
  }
  assert.ok(companies.some(c=>c.before===null))
  assert.ok(companies.some(c=>c.before===c.after))
  for(const row of companies){
    assert.ok(row.before===null||row.before>0)
    assert.ok(row.after>0)
    valid(row.quarter);valid(row.half)
  }
  assert.equal(new Set(companies.map(c=>c.holder+c.code)).size,companies.length)
  assert.ok(policy.every((p,i)=>p.date<=reviewed&&(!i||policy[i-1].date>=p.date)))
})

test('rolling windows include the first day, compare like-for-like and keep worst dates',()=>{
  const d=['a','b','c','d']
  const a=[1.1,1.2,.99,1.08],b=[1,1,1,1]
  const s=rolling(d,a,b,2)
  assert.equal(s.count,3)
  assert.equal(s.wins,1)
  assert.ok(Math.abs(s.median+.1)<1e-9)
  assert.equal(rolling(d,a,b,4).count,1)
  assert.equal(rolling(d,a,b,5),null)
  const t=rolling(d,[1,1.5,1.2,1.06],b,2)
  assert.equal(t.start,'c')
  assert.equal(t.end,'d')
  assert.equal(rolling(d,a,a,1).wins,0)
  assert.equal(rolling(d,a,[],1),null)
  assert.equal(rolling(d,[1,0,1,1],b,1),null)
})

test('rotation paths allow unique catalogue ETFs only; skipped periods export no target',()=>{
  assert.deepEqual(resolveBasket(undefined,funds),['159516','588170','159995'])
  assert.deepEqual(resolveBasket('159516-510300',funds),['159516','510300'])
  for(const path of ['159516-159516','601857-510300','__proto__','123','-'])assert.deepEqual(resolveBasket(path,funds),[])
  const old=S.info
  try{
    S.info={library:{funds}}
    const rows=tradeRows({codes:['159516','510300'],start:'a',end:'z',settings:{},
      models:{dual:{name:'双动量',log:[{cash:8000,target:[1,0],fills:[]}]}},
      reviews:[{date:'d',signal:'c',features:[[.1,.3,'159516'],[.2,.4,'510300']],missing:['510300']}]},'dual')
    assert.equal(rows.length,3)
    assert.ok(rows.every(row=>row.length===rows[0].length))
    assert.equal(rows[1][15],null)
    assert.equal(rows[1][16],0)
    assert.equal(rows[2].at(-1),'510300')
  }finally{S.info=old}
})

test('desktop navigation restores only known observation and rotation links',async()=>{
  const {savedPage}=await import('../web/layout.js')
  const {quickResults}=await import('../web/quickfind.js')
  for(const p of ['#national','#national/watch/510300','#national/watch/sh000905','#national/159516','#national/flows','#national/reports',
    '#national/positions','#test/rotation','#test/rotation/159516-588170-159995'])assert.equal(savedPage(p),p)
  for(const p of ['#national/../settings','#national/601857','#national/sh000905','#national/watch/../sh000905','#test/rotation/159516-601857','#test/rotation/159516-'])assert.equal(savedPage(p),'')
  assert.equal(quickResults('汇金',{})[0].key,'national')
  const methods={dual:'双动量',relative:'相对动量',scaled:'风险调整动量',inverse:'波动率倒数'}
  const hits=quickResults('动量',{mom63:'季度动量',momentum:'中期动量'},[],[],methods)
  assert.deepEqual(hits.map(x=>x.detail),['时序动量','因子选股','ETF 轮动','ETF 轮动','ETF 轮动'])
  for(const [id,label] of Object.entries(methods)){
    const hit=quickResults(label,{},[],[],methods)[0]
    assert.equal(hit.key,'test/rotation/'+id)
    assert.equal(savedPage('#'+hit.key),'#'+hit.key)
  }
  const big='#test/rotation/'+Array.from({length:16},(_,i)=>String(159500+i)).join('-')+'/relative'
  assert.equal(savedPage(big),big)
  assert.equal(quickResults('折溢价',{})[0].key,'national/flows')
})

test('price-volume rules join the strategy universe only when the service offers them',async()=>{
  const {categories,isFactor,factorValue,factorMetric}=await import('../web/ui.js')
  const {descriptions,registerVolumeRules}=await import('../web/strategies.js')
  const {savedPage}=await import('../web/layout.js')
  const {quickResults}=await import('../web/quickfind.js')
  const old=S.info
  const keys=['relvol','quietvol','pvlink','volbias','vwapedge','turn20','impact']
  const units=['multiple','multiple','correlation','signed','signed','percent','percent']
  try{
    S.info={volumeFactors:Object.fromEntries(keys.map((k,i)=>[k,{name:k,metric:k+' 指标',unit:units[i],
      low:['turn20','quietvol','impact'].includes(k),formula:'公式。',risk:'风险。'}]))}
    registerVolumeRules(S.info.volumeFactors)
    const group=Object.values(categories).flatMap(x=>x.keys)
    assert.equal(new Set(group).size,49)
    assert.equal(categories.factors.keys.length,11)
    for(const k of keys){
      assert.ok(isFactor(k))
      assert.ok(descriptions[k].every(t=>t.length))
      assert.equal(factorMetric(k),k+' 指标')
      const link='#strategies/factors/'+k
      assert.equal(savedPage(link),link)
    }
    assert.equal(factorValue('relvol',1.496),'1.50×')
    assert.equal(factorValue('pvlink',.5),'+0.500')
    assert.equal(factorValue('turn20',.011),'1.10%')
    assert.equal(factorValue('impact',.000321),'0.0321%')
    assert.equal(factorValue('vwapedge',.01),'+1.00%')
    assert.equal(factorValue('relvol',null),'—')
    assert.equal(factorValue('reversal',-.01),'-1.00%')
    assert.equal(savedPage('#strategies/factors/unknown'),'')
    assert.equal(quickResults('Rank IC',{})[0].key,'strategies/factors/relvol')
  }finally{S.info=old}
})

test('cross-section download states dates, eligibility and the chosen holding horizon',async()=>{
  const {csvRows,studyRange,inGroup}=await import('../web/factorlab.js')
  const old=S.info
  try{
    S.info={models:{turn20:'低换手'},scopes:{all:'全体'},symbols:{'600000':'样本'}}
    const r={model:'turn20',scope:'all',start:'2024-02-29',end:'2025-06-29',summary:{horizon:5},
      portfolio:{total:.05,equal:.02,excess:.03,drawdown:-.1,charges:200,peakWeight:{weight:.4}},slots:8,
      snapshot:{date:'2024-09-30',review:true,entry:'2024-10-08',exit:'2024-10-15'},
      periods:[{date:'2024-09-30',ic:null,groups:[],n:16,count:48}],horizons:[{horizon:5,ic:0}]}
    const tied={code:'600000',group:null,groupWeights:{1:.4,2:.6}}
    assert.deepEqual(['all','g1','g2','g3'].map(g=>inGroup(tied,g)),[true,true,true,false])
    const [titles,values]=csvRows(r,'rank',[tied])
    const i=titles.indexOf('组别')
    assert.deepEqual(values.slice(i,i+6),['1、2',.4,.6,0,0,0])
    for(const tab of ['rank','history','check']){
      const csv=csvRows(r,tab,[{code:'600000',reason:'开盘涨停',forward:null}],[r])
      assert.equal(csv[1].length,csv[0].length)
      assert.equal(csv[1][4],5)
      assert.equal(csv[1][0],'低换手')
      if(tab==='rank')assert.equal(csv[1].at(-1),'开盘涨停')
    }
    assert.deepEqual(studyRange('year','2022-09-01','2024-02-29'),{start:'2023-03-01',end:'2024-02-29'})
    assert.equal(studyRange('back','2022-09-01','2026-12-25').start,'2025-01-01')
  }finally{S.info=old}
})

test('replay link respects stock-specific coverage and availability',async()=>{
  const {canReplay}=await import('../web/blendview.js')
  const info={symbols:{'600000':'样本'},available:{strategies:true,replay:true},
    start:'2022-01-04',end:'2026-01-01',replayRanges:{'600000':['2021-01-05','2025-12-31']}}
  assert.equal(canReplay('600000','2010-12-31',info),false)
  assert.equal(canReplay('600000','2021-01-05',info),true)
  assert.equal(canReplay('600000','2026-01-01',info),false)
  assert.equal(canReplay('00700','2025-12-31',info),false)
  assert.equal(canReplay('600000','2025-12-31',{...info,available:{replay:false,strategies:true}}),false)
})

test('individual historical profiles distinguish one observation from missing data',async()=>{
  const {eventTable}=await import('../web/volume.js')
  const none={n:0,blocked:0,mean:null,median:null,positive:null}
  const row={level:'low',events:{5:{low:{...none,n:1,mean:-.08,median:-.08,positive:0},middle:none,high:none}}}
  const html=eventTable(row,5)
  assert.match(html,/1 个有效窗口/)
  assert.match(html,/-8\.00%/)
  assert.match(html,/0\.0%/)
  assert.match(html,/—/)
  assert.doesNotMatch(html,/null|NaN|undefined/)
  assert.match(eventTable({...row,level:null},5),/历史不足/)
})

test('Detail and compact quotes support valuation pairs, share units and safe presets',()=>{
  const grid=gridOptions({metric:'pe',order:'pe',asc:true,stocks:['pe','pb','dividend_yield','shares']})
  const html=compactHeading(grid)
  assert.match(html,/data-v="pe"/)
  assert.match(html,/data-v="pb"/)
  assert.match(html,/切换侧栏指标/)
  assert.deepEqual(extraFields(grid,'stocks'),['pe','pb','dividend_yield','shares'])
  assert.deepEqual(extraFields({funds:['pe','pb','average','ratio']},'funds'),['average','ratio','high52','low52'])
  assert.deepEqual(extraFields({stocks:['pe','pb','pe','shares']},'stocks'),['pe','pe_dynamic','pb','market_cap'])
  assert.equal(reading({shares:410000000},'shares'),'4.10亿')
  assert.equal(reading({dividend_yield:0},'dividend_yield'),'0.00%')
  assert.equal(reading({ret60:-13.54},'ret60'),'-13.54%')
  const books=new Map([['a',{pe:-20}],['b',{pe:7.2}],['d',{pe:2.1}]])
  assert.deepEqual(ordered(['a','b','c','d'],books,grid),['d','b','a','c'])
})
test('Short histories do not turn the IPO price into a 180-day or year-end base',()=>{
  const quote={code:'sh600031',quote_at:'2026-12-25T16:00:00+08:00',ytd:150,ret180:150,ret20:4,high52:15,low52:9,last:10}
  const rows=Array.from({length:104},(_,i)=>({time:i?'2026-12-25':'2026-07-27'}))
  assert.ok(recordHistory({code:quote.code,period:'day',rows}))
  assert.equal(coverage(quote).count,104)
  assert.equal(reading(quote,'ret180'),'—')
  assert.equal(reading(quote,'ytd'),'—')
  assert.equal(metric(quote,'ret20'),4)
  assert.match(overview(quote,'stocks'),/区间不足留空/)
  assert.doesNotMatch(overview(quote,'stocks'),/150\.00%/)
  assert.equal(recordHistory({code:quote.code,period:'week',rows}),false)
})
test('Order imbalance uses the same levels as the displayed book and never invents HK orders',()=>{
  const book={code:'sz159516',bids:[[10,5],[9.99,1],null],asks:[[10.01,4],null],dividend_yield:0}
  assert.equal(metric(book,'imbalance'),20)
  assert.equal(metric(book,'order_diff'),2)
  assert.equal(reading(book,'spread'),'0.010')
  assert.equal(metric({...book,depth:false},'imbalance'),null)
  assert.equal(metric({bids:[],asks:[]},'imbalance'),null)
  assert.doesNotMatch(overview(book,'funds'),/市盈率|总股本|股息率|>PB</)
})
test('Trailing valuations use only a current CNY report and a matching or later quote',()=>{
  const book={code:'sh601857',market_cap:200,quote_at:'2026-12-25T16:00:00+08:00',currency:'CNY'}
  const row={announced:'2026-10-30',start:'2026-01-01',end:'2026-09-30',revenue_ttm:10e9,cash_ttm:1e9,currency:'CNY',revenue:120e9,profit:-3e9}
  assert.deepEqual(trailingMultiples(book,row),{pe:null,peCore:null,ps:2,pcf:20})
  for(const edit of [{announced:'2026-12-26'},{currency:'HKD'},{announced:null},{cash_ttm:0,revenue_ttm:-7}])
    assert.equal(trailingMultiples(book,{...row,...edit}),null)
  const reports=[row,{...row,announced:'2025-10-30',start:'2025-01-01',end:'2025-09-30'}]
  assert.match(statements(book,reports,0),/历年同期/)
  assert.doesNotMatch(statements(book,reports,1),/市销率 PS/)
  assert.equal(trailingMultiples({...book,offline:true},row),null)
})

test('valuation percentiles compare earlier positive observations and give ties half credit',()=>{
  const rows=values=>values.map(value=>({value}))
  const prior=Array.from({length:60},(_,i)=>i+1)
  assert.deepEqual(distribution(rows([...prior,30])),{last:30,median:30.5,n:60,rank:100*29.5/60})
  assert.deepEqual(distribution(rows([...Array(80).fill(2),2])),{last:2,median:2,n:80,rank:50})
  assert.equal(distribution(rows([...prior,100])).rank,100)
  assert.equal(distribution(rows([...prior,0.4])).rank,0)
  assert.equal(distribution(rows([0,null,-1,...prior.slice(1),2])).rank,null)
  for(const last of [0,null,-8,NaN]){
    const obs=distribution(rows([null,-4,0,...prior,last]))
    assert.equal(obs.rank,null)
    assert.equal(obs.n,60)
    assert.equal(obs.median,30.5)
  }
})

test('valuation windows use actual dates and map metric columns without carrying absent values',()=>{
  const data={keys:['pe','pb'],rows:[
    ['2021-02-26',23,2,1],['2023-02-28',29,4,8],['2023-03-01',31,6,null],['2024-02-29',35,-4,5]]}
  assert.deepEqual(series(data,'pb',1),[
    {day:'2023-03-01',price:31,value:null},{day:'2024-02-29',price:35,value:5}])
  assert.equal(series(data,'pe',1).at(-1).value,-4)
  assert.equal(series(data,'pe',3).length,3)
  assert.equal(series(data,'pe',5).length,4)
  assert.deepEqual(series(data,'ps',3),[])
  assert.deepEqual(series({keys:['pb'],rows:[]},'pb',1),[])
})

test('list comparison includes only fresh positive equity valuations in the same market and day',()=>{
  const q=(code,pb,extra={})=>({code,pb,quote_at:'2026-12-24T16:03:02+08:00',last:100,...extra})
  const book=q('sh600000',3)
  const peers=[book,q('sz000001',2),q('sz300001',3),q('sh603986',4),q('sh603986',4),
    q('hk00700',8),q('sz159516',1),q('sh588170',2),q('sh600001',0),q('sh600002',-12),
    q('sh600003',1,{refreshFailed:true}),q('sh600004',8,{offline:true}),q('sh600005',1,{last:0}),
    q('sh600006',.01,{quote_at:'2026-12-23T15:00:00+08:00'}),null]
  assert.deepEqual(listComparison(book,peers,'pb'),{n:4,rank:2,median:3})
  assert.equal(listComparison(book,peers.slice(0,2),'pb'),null)
  assert.equal(listComparison(book,peers.slice(1),'pb'),null)
  assert.equal(listComparison(book,peers,'ps'),null)
  const hk=[q('hk02513',40),q('hk00981',3),q('hk00700',5),...peers]
  assert.deepEqual(listComparison(hk[0],hk,'pb'),{n:3,rank:3,median:8})
  assert.equal(listComparison({...book,refreshFailed:true},peers,'pb'),null)
})

const pbExample={
  keys:['pb'],rows:[['2025-12-18',12,3],['2026-10-29',10,1.25],['2026-10-30',11,1.375],['2026-11-02',11.1,1.3875]],
  caps:[120,100,110,111],pbNotice:{values:[null,2.5,2.75,1.3875],indices:[-1,0,0,1],
    reports:[{notice:'2026-08-26',end:'2026-06-30',equity:40},{notice:'2026-10-30',end:'2026-09-30',equity:80}]}
}

test('the notice series never replaces a missing report with backfilled book value',()=>{
  const raw=series(pbExample,'pb',1),notes=series(pbExample,'pb',1,'notice')
  assert.deepEqual(notes.map(x=>x.value),[null,2.5,2.75,1.3875])
  assert.deepEqual(raw.map(x=>x.value),[3,1.25,1.375,1.3875])
  assert.equal(notes[2].raw,1.375)
  assert.deepEqual(series({...pbExample,pbNotice:null},'pb',1,'notice'),[])
  assert.equal(distribution(notes).n,2)
  assert.equal(distribution(notes).median,2.625)
  assert.equal(distribution(raw).n,3)
})

test('announcement attribution separates the capitalization change from a denominator change',()=>{
  const p=series(pbExample,'pb',1,'notice')
  const d=reportMoves(p,'report')
  assert.equal(d.a.day,'2026-10-30')
  assert.equal(d.b.day,'2026-11-02')
  assert.equal(d.equity,1)
  assert.ok(Math.abs(d.pb-((1+d.cap)/(1+d.equity)-1))<1e-10)
  assert.ok(d.pb<-.49&&d.price>0)
  const flat=reportMoves([d.a,{...d.b,price:d.a.price,cap:165,value:165/d.b.report.equity}],'report')
  assert.equal(flat.price,0)
  assert.equal(flat.cap,.5)
  assert.equal(flat.pb,-.25)
  assert.equal(reportMoves(p,'all'),null)
  assert.equal(reportMoves(p,'20'),null)
  assert.equal(reportMoves(p.slice(3),'report'),null)
  assert.equal(reportMoves([...p,{...p.at(-1),value:-1}],'report'),null)
  const extra=Array.from({length:20},(_,i)=>({...p.at(-1),day:'2026-12-'+String(i+1).padStart(2,'0'),value:1.5}))
  assert.equal(reportMoves([...p,...extra],'20').a.day,'2026-11-02')
})

test('the disclosure selector lists only transitions with two verifiable adjacent observations, newest first',()=>{
  const pts=series(pbExample,'pb',1,'notice')
  const q4={...pts.at(-1),day:'2027-03-24',report:{end:'2026-12-31',equity:90},value:111/90}
  const next=[...pts,q4,{...q4,day:'2027-03-25'},{...q4,day:'2027-03-26',value:null}]
  const windows=x=>reportEvents(x).map(m=>m.b.day)
  assert.deepEqual(windows(next),['2027-03-24','2026-11-02'])
  assert.deepEqual(windows([...pts.slice(0,3),{...pts.at(-1),value:null},q4]),[])
  assert.deepEqual(windows([q4,{...q4,day:'2027-03-25',report:{...q4.report}}]),[])
})

test('the first six unique stocks follow the active list and same market',()=>{
  const b=(code,extra={})=>({code,name:code,last:10,...extra})
  const a=b('sh688825')
  const peers=[b('sz159516'),b('hk02513'),b('sh688256',{offline:true}),b('sz000001',{refreshFailed:true}),
    b('sh600000'),b('sh600000'),b('sz300308'),b('sh600519'),b('sz000002'),b('sh603986'),a,b('sh601857')]
  assert.deepEqual(peersFor(a,peers).map(x=>x.code),['688825','600000','300308','600519','000002','603986'])
  assert.deepEqual(peersFor(b('hk00700'),peers).map(x=>x.code),['00700','02513'])
})

test('comparison aligns the valuation date but keeps independent windows and never carries a suspended quote',()=>{
  const a={code:'603986',data:pbExample},b={code:'02513',data:{keys:['pb'],rows:[['2026-10-30',400,22]]}}
  const result=sharedRows([a,b,{code:'588170',data:pbExample}],'pb',1)
  assert.equal(result.end,'2026-10-30')
  assert.ok(result.trimmed)
  assert.equal(result.rows.length,2)
  assert.deepEqual(result.rows.map(r=>r.n),[2,0])
  assert.deepEqual(result.rows.map(r=>r.last),[1.375,22])
  assert.equal(sharedRows([a,b],'notice',1).end,'2026-11-02')
  assert.equal(sharedRows([a,{...b,data:{keys:['pb'],rows:[['2025-01-01',90,3]]}}],'pb',1).rows.length,0)
  assert.ok(!usable('02513','ps')&&!usable('sz399006','pb')&&usable('02513','pe'))
})

test('comparison sorts the complete set and always parks negatives and missing values below positives',()=>{
  const values=[null,5,3,-80,0,-3,10].map((last,i)=>({last,rank:[null,50,0,null,null,null,100][i]}))
  assert.deepEqual(sortValues(values,'last',true).map(x=>x.last),[3,5,10,-80,-3,0,null])
  assert.deepEqual(sortValues(values,'last',false).map(x=>x.last),[10,5,3,0,-3,-80,null])
  assert.deepEqual(sortValues(values,'rank',true).map(x=>x.rank),[0,50,100,null,null,null,null])
  assert.deepEqual(sortValues(values,'rank',false).map(x=>x.rank),[100,50,0,null,null,null,null])
  assert.equal(values[0].last,null)
})

test('clean earnings and reported earnings use the same cap, without mixing live and old reports',()=>{
  const book={code:'sh600000',currency:'CNY',market_cap:120,quote_at:'2026-11-15T14:30:00+08:00'}
  const first={start:'2026-01-01',end:'2026-09-30',announced:'2026-10-29',currency:'CNY',
    profit_ttm:12e8,recurring_ttm:8e8,cash_ttm:-1e8,revenue_ttm:120e8}
  const reports=[first,{...first,start:'2025-01-01',end:'2025-12-31'},{...first,start:'2025-01-01',end:'2025-09-30'}]
  assert.deepEqual(trailingMultiples(book,first),{pe:10,peCore:15,ps:1,pcf:null})
  const html=statements(book,reports,0)
  assert.match(html,/扣非 PE<\/span><b [^>]*>15\.00/)
  assert.match(html,/2025 年报.*＋ 2026 年 1–9 月.*－ 2025 年 1–9 月/u)
  assert.doesNotMatch(statements(book,reports,1),/核对计算/)
  assert.equal(trailingMultiples({...book,refreshFailed:true},first),null)
  assert.equal(trailingMultiples({...book,currency:'HKD'},first),null)
  assert.equal(trailingMultiples(book,{...first,recurring_ttm:0}).peCore,null)
  assert.equal(trailingMultiples(book,{...first,profit_ttm:-1}).pe,null)
  assert.match(statements(book,[{...first,recurring_ttm:-1}],0),/亏损/)
})

test('financial comparison matches the start and end of each report and prefers broad coverage',()=>{
  const item=(code,dates)=>({code,name:code,data:{reports:dates.map(([start,end])=>({start,end}))}})
  const q3=['2026-01-01','2026-09-30'],h1=['2026-01-01','2026-06-30'],last=['2025-01-01','2025-12-31']
  const quarter=['2026-07-01','2026-09-30']
  const cn=item('603986',[q3,h1,last]),hk=item('00700',[quarter,h1,last])
  const all=reportingPeriods([cn,hk])
  assert.equal(all.period,h1.join('/'))
  assert.equal(all.rows.length,2)
  assert.ok(all.mixed)
  assert.equal(all.counts.get(q3.join('/')),1)
  const one=reportingPeriods([cn,hk],quarter.join('/'))
  assert.deepEqual(one.rows.map(s=>s.code),['00700'])
  assert.deepEqual(one.missing,['603986'])
  assert.ok(!one.mixed)
  assert.equal(reportingPeriods([cn],quarter.join('/')).period,q3.join('/'))
  assert.deepEqual(reportingPeriods([]).rows,[])
})

test('profit transitions do not sort as extreme percentage growth',()=>{
  const row={start:'2026-01-01',end:'2026-09-30',currency:'CNY',profit:90,profit_yoy:987}
  const last={...row,start:'2025-01-01',end:'2025-09-30',profit:-10}
  const compare=(n,base)=>earningsChange([{...last,profit:base}],{...row,profit:n})
  for(const [profit,prev,label] of [[1,-5,'扭亏'],[-5,1,'转亏'],[-1,-5,'亏损收窄'],[-5,-1,'亏损扩大'],[9,0,'上期为零']])
    assert.deepEqual(compare(profit,prev),{value:null,label})
  assert.equal(compare(7,3).value,987)
  assert.equal(earningsChange([{...last,start:'2025-07-01'}],row).label,'+987.00%')
  assert.notEqual(earningsChange([{...last,currency:'USD'}],row).label,'扭亏')
})

const mixMetrics={pb:{name:'低 PB',group:'估值',unit:'multiple'},roe:{name:'加权 ROE',group:'财务',unit:'percent'},
  mom60:{name:'60 日动量',group:'量价',unit:'signed'},pvlink:{name:'量价相关',group:'量价',unit:'correlation'}}
const mixPools={all:{codes:['600001','600002','600003','600004','600005']},memory:{codes:['600001','688825','600004']}}
const mixExample={pool:'all',basis:'strict',weights:{pb:20,roe:30,mom60:50},coverage:60}
const mixInfo={start:'2022-09-01',end:'2026-10-28',settings:{start:'2022-09-01',slots:2,capital:100000,commission:2.5,minimum:5,slip:5},
  blend:{metrics:mixMetrics,pools:mixPools,defaults:mixExample},symbols:{'600001':'样本甲','600004':'样本乙'}}

test('blend watchlist intersects known domestic samples without replacing fixed membership',()=>{
  const sample=customSample(['00700','600004','159516','688825','688825','123456'],mixPools)
  assert.deepEqual(sample,['600004','688825'])
  assert.equal(choosePool({...mixExample,slots:8},'custom',mixPools,sample).slots,1)
  assert.equal(mixPools.all.codes.length,5)
})
test('blend preferences only restore valid numbers and known keys, never saved membership',()=>{
  const stored={...mixExample,pool:'custom',basis:'lagged',start:'2023-01-01',end:'2026-07-12',latest:true,
    slots:27,commission:44,slip:15,codes:['600003','600004']}
  const ready=initial(mixInfo,stored,['600001','600002'])
  assert.equal(ready.slots,1)
  assert.equal(ready.pool,'custom')
  assert.equal(ready.basis,'lagged')
  assert.equal(ready.end,mixInfo.end)
  assert.equal(ready.start,'2023-01-01')
  assert.equal(ready.slip,15)
  assert.equal(ready.commission,2.5)
  assert.ok(!('codes' in ready))
  assert.equal(initial(mixInfo,stored,[]).pool,'all')
  assert.equal(initial(mixInfo,{...stored,weights:{unknown:34}},[]).basis,'strict')
  assert.equal(initial(mixInfo,{...stored,weights:{pb:-1}},[]).basis,'strict')
})
test('relative weights, factor units and basis labels remain explicit',()=>{
  const parts=weightParts(mixExample.weights,mixMetrics)
  assert.deepEqual(parts.map(s=>s.text),['20%','30%','50%'])
  assert.equal(matchPreset({...mixExample,basis:'lagged',weights:{pb:2,roe:3,mom60:5}},{one:mixExample}),'one')
  assert.equal(matchPreset({...mixExample,weights:{roe:1}},{one:mixExample}),'own')
  assert.equal(factorText('pb',4,mixMetrics.pb),'4.00×')
  assert.equal(factorText('roe',.12,mixMetrics.roe),'12.00%')
  assert.equal(factorText('mom60',.24,mixMetrics.mom60),'+24.00%')
  assert.equal(factorText('pvlink',-.3,mixMetrics.pvlink),'-0.300')
  assert.equal(factorText('pb',null,mixMetrics.pb),'—')
  const r={periods:[{date:'2024-03-29'}],fixed:true,summary:{},first:'2024-05-31',effective:6}
  assert.match(warnings(mixExample,{...r,basis:'revised'},0),/修订/)
  assert.match(warnings(mixExample,{...r,basis:'lagged'},0),/滞后四季/)
  assert.match(warnings(mixExample,{...r,basis:'strict'},0),/2024.05.31/)
  assert.match(warnings(mixExample,{...r,fixed:false},0),/幸存者/)
})
test('blend rank export follows current view and includes failure reasons and version evidence',()=>{
  const previous=S.info
  try{
    S.info=mixInfo
    const row={code:'600001',rank:1,picked:true,raw:{pb:1,roe:.12,mom60:.25},points:{pb:90},missing:{},
      sources:[{kind:'balance',end:'2025-03-31',notice:'2025-04-29',updated:'2025-04-29'}]}
    const x={date:'2025-05-30',rows:[row],excluded:[{...row,code:'600004',picked:false,reason:'旧版不可核',missing:{roe:'旧版不可核'}}],review:true,valid:true}
    assert.deepEqual(rankRows(x,'chosen','样本'),[row])
    assert.deepEqual(rankRows(x,'all','0004'),x.excluded)
    assert.deepEqual(rankRows(x,'missing','样本甲'),[])
    const p=initial(mixInfo,null,[])
    const data=exportRows({...p,fixed:true,pool:'测试',fetched:'2026-10-28'},p,'rank',x,'missing','')
    assert.equal(data.length,2)
    assert.equal(data[0].length,data[1].length)
    assert.ok(data[1].includes('旧版不可核'))
    assert.ok(data[1].includes('严格时点'))
    assert.match(data[1].join(' '),/2025-04-29/)
  }finally{S.info=previous}
})

test('historical rank strip truncates at the viewed date and flags gaps without future months',()=>{
  const sample=Array.from({length:16},(_,i)=>({date:'2024-03-'+String(i+1).padStart(2,'0'),n:3,
    valid:true,ranking:i%2?['A','B','C']:['B','C','D'],codes:[i%2?'A':'B']}))
  const past=rankHistory(sample,'A','2024-03-14')
  assert.equal(past.length,12)
  assert.equal(past[0].date,'2024-03-03')
  assert.equal(past[0].rank,0)
  assert.equal(past.at(-1).date,'2024-03-14')
  assert.equal(past.at(-1).rank,1)
  assert.equal(past.filter(x=>x.picked).length,6)
})
test('daily NAV CSV lists nonadjacent controls in the same order as the chart legend',()=>{
  const previous=S.info
  try{
    S.info=mixInfo
    const p=initial(mixInfo,null,[])
    const out=exportRows({...p,control:{total:.23},pool:'测试',fixed:true,curve:[['2025-01-02',1.2,1.1,.94,-.01,.75,1.3]]},p,'curve')
    assert.deepEqual(out[1].slice(1,7),[1.2,1.1,1.3,.94,-.01,.75])
    assert.equal(out[0].length,out[1].length)
    assert.match(out[0][3],/估值/)
  }finally{S.info=previous}
})


test('exchange scopes do not cross-load assumptions and each keeps a moving end date',()=>{
  const before=S.info
  const defaults={...mixExample,pool:'hk',basis:'disclosed',board:'all',slots:10,liquidity:200}
  const hk={presets:{steady:{...mixExample,name:'价值稳健'}},boards:{all:'全部港股',GEM:'创业板 GEM'},metrics:mixMetrics,defaults,benchmark:'恒生指数'}
  const state={through:'2026-12-24',signals:['2025-11-28','2026-12-24'],ready:true,
    total:2784,boards:{GEM:304},coverage:{traded:1800,reports:2200,tapes:2700},cap:12582912}
  try{
    S.info={...mixInfo,breadth:{hk}}
    const wrong=marketParams(hk,{pool:'cn',basis:'strict',board:'SZ',weights:{turn20:5}},state)
    assert.deepEqual(wrong,{...defaults,start:'2025-11-28',end:'2026-12-24'})
    const prior={pool:'hk',basis:'revised',board:'GEM',weights:{turn20:10},start:'2024-01-01',end:'2025-12-31',latest:true,liquidity:120}
    const selected=marketParams(hk,prior,state)
    assert.equal(selected.basis,'disclosed')
    assert.equal(selected.board,'GEM')
    assert.equal(selected.liquidity,120)
    assert.match(controls(wrong,[],state),/data-select="liquidity".+value="200" selected>≥ 200 万港元/)
    assert.match(controls(selected,[],state),/value="120" selected>≥ 120 万港元/)
    const unrestricted=marketParams(hk,{pool:'hk',liquidity:0},state)
    assert.match(controls(unrestricted,[],state),/value="0" selected>不限/)
    assert.equal(marketParams(hk,{pool:'hk',liquidity:-5},state).liquidity,200)
    assert.deepEqual(selected.weights,mixExample.weights)
    assert.equal(selected.end,state.through)
    assert.equal(selected.start,state.signals[0])
    assert.match(switcher(selected),/blend\/hk" aria-current="page"/)
    assert.match(marketSource(selected,state),/幸存者/)
    assert.match(marketSource(selected,state),/84 只缺日线/)
    const verification=marketSource(selected,{...state,audit:{offerReferences:51,offerConflict:1,resumptionConflict:2}})
    assert.match(verification,/51 次供股或公开发售.*未模拟实际缴款/)
    assert.match(verification,/3 次交易日期或前收不符/)
    assert.match(updateView({...state,safe:false,partial:true}),/继续同步/)
    assert.match(updateView({...state,running:true,progress:27}),/暂停/)
    assert.doesNotMatch(updateView({...state,running:true}),/清理该市场/)
    assert.match(updateView({...state,label:'<script>',running:true}),/&lt;script&gt;/)
  }finally{S.info=before}
})

test('market ranks filter and sort before pagination, export all matches including HK announcements',()=>{
  const before=S.info,old=watches.codes
  try{
    S.info={...mixInfo,breadth:{hk:{metrics:mixMetrics}}}
    const p={...mixExample,pool:'hk',basis:'disclosed',board:'all',liquidity:5,slots:5}
    const r={...p,region:'hk',fetched:'2026-12-26',periods:[],pool:'全港 · 全部港股'}
    const rows=Array.from({length:105},(_,i)=>({code:String(i+1).padStart(5,'0'),rank:i+1,score:100-i,
      raw:{pb:i+2},points:{pb:95},missing:{},unit:200,board:'主板',
      sources:[{kind:'hk',period:'中报',end:'2026-06-30',notice:'2026-08-12',url:'https://www1.hkexnews.hk/example.pdf'}]}))
    const snap={date:'2026-12-24',rows,excluded:[{...rows[1],code:'00981',raw:{},reason:'未匹配有效公告'}],
      sort:{key:'pb',dir:-1},page:1,review:false,valid:true}
    S.breadthNames={'00105':'样本丙'}
    watches.codes=['00003','00105','603986']
    assert.equal(rankRows(snap,'all','')[0].code,'00105')
    assert.equal(rankRows(snap,'all','').at(-1).code,'00981')
    assert.equal(rankRows(snap,'all','样本丙')[0].code,'00105')
    assert.deepEqual(rankRows(snap,'mine','').map(x=>x.code),['00105','00003'])
    const split={...snap,excluded:[...snap.excluded,{...rows[2],code:'00700',reason:'成交规模不足'}],omission:'成交规模不足'}
    assert.equal(rankRows(split,'ranked','').length,105)
    assert.deepEqual(rankRows(split,'missing','').map(x=>x.code),['00700'])
    assert.deepEqual(rankRows(split,'missing','00981'),[])
    assert.equal(exportRows(r,p,'rank',split,'missing','').length,2)
    assert.equal(rankRows(split,'all','').length,107)
    assert.equal(pages(50,0),'')
    assert.match(pages(106,2),/101 – 106/)
    const marks={'2':{'06696':'2026-03-30'},stress:{'06696':'2026-03-30'}}
    const priced={...r,marks,unpaid:{'1':15500},names:{'06696':'多想云'}}
    const notes=valuationNotes(priced)
    assert.equal(notes.length,2)
    assert.match(notes[0],/仅量价、加滑点.*多想云.*06696.*2026.03.30/)
    assert.match(notes[1],/多因子组合.*港元待收款/)
    assert.equal(valuationNotes(r).length,0)
    rows[104].observed={pe:'2026-12-23',pb:'2026-12-24'}
    rows[104].observedVia={pb:'02345'}
    const csv=exportRows(priced,p,'rank',snap,'all','')
    assert.equal(csv[1][csv[0].indexOf('PE 来源代码')],'00105')
    assert.equal(csv[1][csv[0].indexOf('PB 来源代码')],'02345')
    assert.equal(csv[2][csv[0].indexOf('PB 来源代码')],'')
    assert.ok(csv[1].includes(notes.join(' ')))
    assert.equal(csv.length,107)
    assert.equal(csv[0].length,csv[1].length)
    assert.equal(csv[1][2],'00105')
    assert.ok(csv[1].includes('港元'))
    assert.match(csv[1].join(' '),/2026-08-12/)
    assert.match(csv[1].join(' '),/hkexnews.hk/)
    assert.equal(rows[0].code,'00001')
  }finally{watches.codes=old;delete S.breadthNames;S.info=before}
})


test('extended market dates preserve user windows, translate a prior full selection and respect benchmark life',()=>{
  const defaults={...mixExample,board:'all',basis:'available',pool:'cn',benchmark:'auto'}
  const spec={defaults,metrics:mixMetrics,boards:{all:'沪深北全部'}}
  const status={through:'2026-12-25',signals:['1990-12-31','2005-01-31','2026-12-25'],benchmarks:{hs300:'2005-01-04'},format:2,version:2}
  const prior={...defaults,basis:'strict',start:'2025-11-28',end:'2026-11-30',full:true,latest:true}
  const p=marketParams(spec,prior,status)
  assert.equal(p.start,status.signals[0])
  assert.equal(p.end,status.through)
  assert.equal(p.basis,'strict')
  assert.equal(benchmarkName(p,status),'上证指数')
  const manual=marketParams(spec,{...prior,full:false,latest:false},status)
  assert.deepEqual([manual.start,manual.end],[prior.start,prior.end])
  assert.equal(benchmarkName(manual,status),'沪深 300')
  const hs=marketParams(spec,{...prior,benchmark:'hs300'},status)
  assert.equal(hs.start,status.benchmarks.hs300)
  assert.equal(startLimit(hs,status),hs.start)
  assert.equal(rangeStart('2024-02-29','2015-01-01','1'),'2023-02-28')
  assert.equal(rangeStart('2024-02-29','2015-01-01','10'),'2015-01-01')
  assert.equal(rangeStart(status.through,status.signals[0],'all'),status.signals[0])
  assert.equal(marketParams(spec,{...prior,benchmark:'bad'},status).benchmark,'auto')
})

test('date selector keeps a valid month in partial years and compact rankings keep true stock codes',()=>{
  const dates=Array.from({length:41},(_,i)=>new Date(Date.UTC(2017,i+1,0)).toISOString().slice(0,10))
  const picker=daySelector(dates,'2019-12-31')
  assert.match(picker,/aria-label="选股年份"/)
  assert.match(picker,/2020-05-31/)
  assert.match(picker,/2019-12-31" selected/)
  assert.match(picker,/aria-label="选股月日"/)
  assert.doesNotMatch(daySelector(dates.slice(0,10),dates[2]),/选股年份/)
  const rows=dates.map(date=>({date,n:2,valid:true,codes:['00011'],ranking:[1,0]}))
  const a=rankHistory(rows,'00011',dates.at(-1),['00010','00011'])
  assert.equal(a.length,12)
  assert.ok(a.every(x=>x.rank===1&&x.picked))
  assert.ok(rankHistory(rows,'00010',dates.at(-1),['00010','00011']).every(x=>x.rank===2&&!x.picked))
})

test('long curves switch scale only for positive net values and yearly coverage excludes pre-inception months',()=>{
  const curve=Array.from({length:1500},(_,i)=>['2020-01-01',1+i*.005,0,.9])
  assert.equal(plotMode({curve}),'log')
  assert.equal(plotMode({curve:curve.slice(0,10)}),'gain')
  curve[35][1]=0
  assert.equal(plotMode({curve}),'gain')
  const periods=['2018-12-31','2019-01-31','2019-02-28','2020-02-28'].map((date,i)=>({
    date,valid:i===1,next:i===3?null:'2019-03-01',n:20,eligible:25,total:40}))
  assert.deepEqual(coverageYears({periods,start:periods[1].date}),{2019:{count:2,valid:1,n:40,eligible:50,total:80}})
  const notes=valuationNotes({writeOffs:{'1':2},summary:{counts:{lotFallback:5}}})
  assert.equal(notes.length,2)
  assert.match(notes[0],/2 笔摘牌/)
  assert.match(notes[1],/5 笔买入/)
})

test('coverage strip keeps early exclusions and omits signals without a next open',async()=>{
  const {coverageStrip}=await import('../web/blendview.js')
  const periods=Array.from({length:37},(_,i)=>({
    date:new Date(Date.UTC(2000,i+1,0)).toISOString().slice(0,10),next:i<36?'next':null,valid:i>=13}))
  const result={start:periods[13].date,region:'cn',periods}
  const strip=coverageStrip(result,'all')
  assert.match(strip,/23 \/ 36 期达标/)
  assert.match(strip,/2000 年 · 0 \/ 12/)
  assert.equal((strip.match(/<i class="outside"/g)||[]).length,12)
  assert.equal((strip.match(/data-mix="coverage"/g)||[]).length,4)
  assert.match(coverageStrip(result,'2001'),/2001 年 · 11 \/ 12 期达标/)
  assert.equal(coverageStrip({...result,periods:periods.slice(0,24)},'all'),'')
  assert.equal(coverageStrip({...result,region:null},'all'),'')
})

test('rolling holding diagnostics use actual net values and complete overlapping month ends',()=>{
  const periods=Array.from({length:63},(_,i)=>({
    date:new Date(Date.UTC(2018,i+1,0)).toISOString().slice(0,10),next:i<62?'next':null}))
  const curve=periods.map(({date},i)=>[date,i===13?.5:i===14?2:1,null,i===13?.5:1])
  const result={curve,periods,region:'hk',start:periods[1].date}
  const windows=holdingWindows(result)
  assert.deepEqual(windows.map(w=>[w.years,w.rows.length]),[[1,49],[3,25],[5,1]])
  assert.equal(windows[0].worst.start,periods[1].date)
  assert.equal(windows[0].rows.at(-1).end,periods[61].date)
  assert.equal(windows[0].worst.net,-.5)
  assert.equal(windows[0].median,0)
  assert.equal(windows[0].gain,2/49)
  assert.equal(windows[0].beat,1/49)
  assert.equal(holdingWindows({...result,start:periods[49].date})[0].rows.length,1)
  assert.deepEqual(holdingWindows({...result,start:periods[50].date}),[])
  assert.deepEqual(holdingWindows({...result,periods:periods.filter((_,i)=>i!==55),start:periods[49].date}),[])
  assert.deepEqual(holdingWindows({...result,curve:[]}),[])
  const through=periods.map(x=>({...x,closedMonth:true}))
  const last=holdingWindows({...result,periods:through,start:through[50].date})[0]
  assert.equal(last.rows.length,1)
  assert.equal(last.rows[0].end,through[62].date)
  through[62].closedMonth=false
  assert.deepEqual(holdingWindows({...result,periods:through,start:through[50].date}),[])
})

test('earlier missing periods are excluded from annualisation and explicitly disclosed',()=>{
  const text=warnings({pool:'cn'},{region:'cn',leading:12,start:'2000-03-31',summary:{},basis:'available',periods:[]},0)
  assert.match(text,/12 期/)
  assert.match(text,/2000.03.31/)
  assert.doesNotMatch(text,/此前保持现金/)
})
