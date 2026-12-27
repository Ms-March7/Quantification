import test from 'node:test'
import assert from 'node:assert/strict'
import {S} from '../web/ui.js'
import {burstHistory,flowLimit,flowStatus,isBurst,monitorStats,parseFlows} from '../web/fundflow.js'
import {companies,fundRecords,chipReports,policy,reviewed} from '../web/disclosures.js'
import {orderedRows} from '../web/national.js'
import {rolling} from '../web/stability.js'
import {resolveBasket,tradeRows} from '../web/rotation.js'
import {compactHeading,coverage,extraFields,gridOptions,metric,ordered,reading,recordHistory} from '../web/watchgrid.js'
import {overview,statements,trailingMultiples} from '../web/quotedetail.js'
import {distribution,listComparison,series} from '../web/valuation.js'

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

test('fund sorting keeps missing cells last and never mutates the original order',()=>{
  const sample=[{delta:null},{delta:0},{delta:-7},{delta:3}]
  assert.deepEqual(orderedRows(sample,'delta',false).map(r=>r.delta),[3,0,-7,null])
  assert.deepEqual(orderedRows(sample,'delta',true).map(r=>r.delta),[-7,0,3,null])
  assert.equal(orderedRows(sample,'',true)[0].delta,null)
})

test('point-in-time facts include original report pages and are internally consistent',()=>{
  assert.equal(Object.keys(fundRecords).length,10)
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
  for(const r of Object.values(fundRecords)){
    valid(r.annual);valid(r.interim)
    assert.equal(r.begin+r.subs-r.redeems,r.end)
    assert.ok(r.invest>0&&r.asset>0&&r.invest+r.asset<=r.begin)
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
  for(const p of ['#national','#national/watch/510300','#national/159516','#national/flows','#national/reports',
    '#national/positions','#test/rotation','#test/rotation/159516-588170-159995'])assert.equal(savedPage(p),p)
  for(const p of ['#national/../settings','#national/601857','#test/rotation/159516-601857','#test/rotation/159516-'])assert.equal(savedPage(p),'')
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
  const {csvRows,studyRange}=await import('../web/factorlab.js')
  const old=S.info
  try{
    S.info={models:{turn20:'低换手'},scopes:{all:'全体'},symbols:{'600000':'样本'}}
    const r={model:'turn20',scope:'all',start:'2024-02-29',end:'2025-06-29',summary:{horizon:5},
      portfolio:{total:.05,equal:.02,excess:.03,drawdown:-.1,charges:200,peakWeight:{weight:.4}},slots:8,
      snapshot:{date:'2024-09-30',review:true,entry:'2024-10-08',exit:'2024-10-15'},
      periods:[{date:'2024-09-30',ic:null,groups:[],n:16,count:48}],horizons:[{horizon:5,ic:0}]}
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
  assert.deepEqual(extraFields({stocks:['pe','pb','pe','shares']},'stocks'),['pe','pb','market_cap','float_cap'])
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
  assert.deepEqual(trailingMultiples(book,row),{ps:2,pcf:20})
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
