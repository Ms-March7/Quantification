import test from 'node:test'
import assert from 'node:assert/strict'
import {PersonalList,queryCode,quoteBatches,symbol,valid,hkGroup,liveGroups,marketCodes,visibleMode,matchingSymbols} from '../web/watchlist.js'
import {quickResults} from '../web/quickfind.js'
import {benchmarkGap,breadth} from '../web/ui.js'
import {fitRows} from '../web/layout.js'
import {dayPosition,fields,gridOptions,gridBar,gridRows,gridHead,metric,nextSort,ordered,reading,gridKey,labels} from '../web/watchgrid.js'
import {preferences,restoreAll,restore} from '../web/storage.js'
import {buildTape,digits,lots} from '../web/livechart.js'
import {showReading} from '../web/panels.js'
import {pollDelay,preferredPeriod,liveAction} from '../web/live.js'
import {members} from '../web/watchlist.js'
import {folderPlan} from '../web/folders.js'
import {aligned,batchSources,evaluateBatch} from '../web/studies.js'
import {freshness,gridFooter} from '../web/watchgrid.js'
import {profile} from '../web/chartprefs.js'
import {selectedIndices,moveIndex,choicesKey,readChoices,saveChoices,lookUp,makeCompanies,searchMenu} from '../web/markettools.js'
import {bindOrder,indexStars,mergeOrder,moveItem,StarList,starButton,starKeys,strategyStars} from '../web/stars.js'
import {starGroups} from '../web/starred.js'
import {IndexBoard,supportedPeriod,indexMatches,indexSummary,indexRoute,sortFunds} from '../web/indexboard.js'
import {HKMarket,marketFooter,pageSize} from '../web/hkmarket.js'

function storage(data={}){
  const content=new Map(Object.entries(data))
  return {content,getItem:k=>content.get(k)??null,setItem:(k,v)=>content.set(k,v),removeItem:k=>content.delete(k)}
}
const many=Array.from({length:151},(_,i)=>String(600000+i))
function backend(seed=[]){
  let codes=[...seed],revision=codes.length?'1':''
  const saved=[]
  const request=async obj=>{
    if(obj.action==='watchSave'){
      if(obj.revision!==revision)throw Error('其他页面已更新自选，请刷新后重试')
      codes=[...obj.codes];revision=String(Number(revision)+1);saved.push(codes)
    }
    return {codes:[...codes],revision}
  }
  return {request,saved}
}
test('An existing 12-stock browser is merged once, then file wins across tabs, removal and restart',async()=>{
  const s=storage({'gl.watch':JSON.stringify(many.slice(0,12)),unrelated:'ok'})
  const disk=backend(['00700',many[3],'510300'])
  const a=new PersonalList(s,disk.request)
  assert.deepEqual(await a.open(),['00700',many[3],'510300',...many.slice(0,12).filter(k=>k!==many[3])])
  assert.equal(disk.saved.length,1)
  const b=new PersonalList(storage(),disk.request)
  await b.open()
  await b.change('remove',many[0])
  await a.change('add',many[50])
  const c=new PersonalList(s,disk.request)
  assert.deepEqual(await c.open(),a.codes)
  assert.equal(c.codes.includes(many[0]),false)
  assert.equal(c.codes.includes(many[50]),true)
  assert.equal(s.getItem('unrelated'),'ok')
  assert.equal(disk.saved.length,3)
  assert.equal(await b.sync(),true)
  assert.deepEqual(b.codes,c.codes)
  assert.equal(await b.sync(),false)
})
test('Queued edits are durable, even without browser storage. A failed file write does not change the list',async()=>{
  const disk=backend(['00700'])
  const a=new PersonalList(null,disk.request)
  assert.deepEqual(await a.open(),['00700'])
  await Promise.all([a.change('add','600000'),a.change('add','000001')])
  const b=new PersonalList(storage(),disk.request)
  assert.deepEqual(await b.open(),['00700','600000','000001'])
  b.request=async()=>{throw Error('只读')}
  await assert.rejects(()=>b.change('remove','600000'),/只读/)
  assert.deepEqual(b.codes,['00700','600000','000001'])
  const corrupt=new PersonalList(storage({'gl.watch':'["600000"]'}),b.request)
  assert.deepEqual(await corrupt.open(),['600000'])
  assert.equal(corrupt.error,'只读')
  await assert.rejects(()=>corrupt.change('add','000001'),/暂不可用/)
})
test('Preferences include custom columns and sort. A stale restore does not replace either copy',async()=>{
  const custom=gridOptions({mode:'custom',custom:['pb','pe','price','pb','__proto__'],order:'pe',asc:true})
  const disk=backend(['00700']),s=storage({[gridKey]:JSON.stringify(custom),unrelated:'no change'})
  const watch=new PersonalList(s,disk.request)
  await watch.open()
  const data=preferences(s)
  assert.deepEqual(data.grid.custom,['pb','pe'])
  const before=new Map(s.content)
  await disk.request({action:'watchSave',revision:'1',codes:many})
  await assert.rejects(()=>restoreAll(s,{...data,watch:['600111'],theme:'dark'},watch),/其他页面/)
  assert.deepEqual(before,s.content)
  assert.deepEqual(disk.saved.at(-1),many)
  await watch.open()
  await restoreAll(s,data,watch)
  assert.deepEqual(preferences(s),data)
  assert.deepEqual(disk.saved.at(-1),['00700'])
})
test('Hong Kong market codes retain leading zeros, Shanghai and Shenzhen codes stay separate',()=>{
  for(const input of ['hk00700','00700.HK',' 00700 ']){
    assert.equal(symbol(queryCode(input)),'hk00700')
    assert.ok(valid(queryCode(input)))
  }
  assert.equal(symbol(queryCode('SH600000')),'sh600000')
  assert.equal(symbol(queryCode('920001.BJ')),'bj920001')
  assert.equal(symbol(queryCode('BJ920001')),'bj920001')
  assert.ok(valid('920001')&&!valid('92001x')&&!valid('930001'))
  assert.equal(symbol('000001'),'sz000001')
  for(const bad of ['1234','1../00','000001,600519',null,123456,'sh600000','１２３４５'])assert.ok(!valid(bad))
})
test('Hong Kong checkbox and only-HK option leave saved membership and order unchanged',async()=>{
  const original=['600000','00700','510300','00981','688981']
  const disk=backend(original),watch=new PersonalList(storage(),disk.request)
  const codes=await watch.open()
  assert.equal(gridOptions().market,'cn')
  assert.equal(gridOptions({market:'bogus'}).market,'cn')
  assert.deepEqual(marketCodes(codes,'cn'),['600000','510300','688981'])
  assert.deepEqual(marketCodes(codes,'hk'),['00700','00981'])
  assert.deepEqual(marketCodes(codes,'all'),original)
  assert.equal(visibleMode('cn','我的自选',codes,'00981'),'all')
  assert.equal(visibleMode('hk','我的自选',codes,'600000'),'all')
  assert.equal(visibleMode('hk','我的自选',codes,'00981'),'hk')
  assert.equal(visibleMode('hk','上证50',['600000']),'all')
  assert.equal(visibleMode('cn',hkGroup,['00981']),'all')
  assert.deepEqual(marketCodes(['00981'],'cn'),[])
  assert.deepEqual(disk.saved,[])
  await watch.change('remove','510300')
  assert.deepEqual(watch.codes,['600000','00700','00981','688981'])
})
test('Industry views extend the mainland list without changing the index weights or backtest group',()=>{
  const cn={'存储':[{code:'603986',name:'兆易创新'}],'上证50':[{code:'688981',weight:'3.000'}]}
  const stocks=[{code:'03986',name:'兆易创新',group:'存储'},{code:'00981',name:'中芯国际',group:'上证50'}]
  const all=liveGroups(cn,stocks,true)
  assert.equal(all[hkGroup].length,2)
  assert.deepEqual(all.存储.map(v=>v.code),['603986','03986'])
  assert.deepEqual(all.上证50,cn.上证50)
  assert.equal(cn.存储.length,1)
  assert.equal(liveGroups(cn,stocks,false)[hkGroup],undefined)
  assert.deepEqual(liveGroups(cn,stocks,true).存储,all.存储)
})
test('Hong Kong search distinguishes dual listings, exact codes and traditional names',()=>{
  const names={'688981':'中芯国际','00981':'中芯国际','00700':'腾讯控股'}
  const catalog={'00700':['腾讯控股','騰訊控股'],'00981':['中芯国际','中芯國際'],'00001':['长和','長和']}
  const result=(input,m='all')=>matchingSymbols(input,names,{},catalog,m).map(r=>r[0])
  assert.deepEqual(result('中芯国际','cn'),['688981'])
  assert.deepEqual(result('中芯国际'),['688981','00981'])
  assert.equal(result('中芯国际','hk')[0],'00981')
  assert.deepEqual(result('騰訊'),['00700'])
  assert.deepEqual(result('長和'),['00001'])
  assert.equal(result('00981.HK','cn')[0],'00981')
  assert.equal(result('００７００')[0],'00700')
  assert.equal(result('hk00700')[0],'00700')
  assert.deepEqual(result('   '),[])
})
function makeMarket(){
  const codes=Array.from({length:145},(_,i)=>String(i+1).padStart(5,'0'))
  const names=Object.fromEntries(codes.map(k=>[k,['股票'+k]]))
  names['00002']=['腾讯示例','騰訊示例']
  const m=new HKMarket()
  m.setFocus([{code:'00002',name:'腾讯示例'},{code:'00003',name:'股票00003'}])
  m.install({date:'2026-12-28',names,gem:codes.slice(-17)})
  m.show('all')
  return m
}
function snapshotPage(url){
  const codes=new URLSearchParams(url.split('?')[1]).get('codes').split(',')
  assert.ok(codes.length<=64)
  return {received:'2026-12-26T18:33:00+08:00',books:codes.map(k=>({
    code:symbol(k),last:k==='00145'?0:17,amount:+k,pb:+k%2?null:+k/10,pe:+k%3?+k:-1
  }))}
}
const noWait=async()=>{}
test('HK directory covers every page, keeps five digits and supports both boards, watch group and aliases',()=>{
  const m=makeMarket()
  assert.equal(m.count,145)
  assert.equal(m.pages,4)
  assert.equal(m.pageCodes.length,pageSize)
  const pages=[]
  for(let i=1;i<=m.pages;i++){m.go(i);pages.push(...m.pageCodes)}
  assert.deepEqual(pages,m.codes)
  m.go(999)
  assert.deepEqual(m.pageCodes,['00145'])
  assert.match(marketFooter(m,0),/145–145/)
  m.go(-2)
  assert.equal(m.page,1)
  m.show('main');assert.equal(m.count,128)
  m.show('gem');assert.equal(m.count,17);assert.equal(m.pageCodes[0],'00129')
  m.show('focus');assert.deepEqual(m.pageCodes,['00002','00003'])
  for(const query of ['騰訊','腾讯','２','hk00002','00002.HK','HK2']){
    m.show('all',query);assert.equal(m.pageCodes[0],'00002')
  }
  m.show('all','missing');assert.equal(m.count,0)
  m.arrange('00100');assert.equal(m.page,3);assert.ok(m.pageCodes.includes('00100'))
  m.arrange('99999');assert.equal(m.count,145);assert.ok(!m.rows.includes('99999'))
  assert.throws(()=>m.install({names:{}}),/没有可用/)
})
test('HK failure is explicit, shows only observation group and allows recovery',()=>{
  const m=new HKMarket()
  m.setFocus([{code:'00700',name:'腾讯控股'}])
  m.show('all');assert.equal(m.count,0)
  m.failure=true;m.arrange()
  assert.equal(m.filter,'focus');assert.deepEqual(m.pageCodes,['00700'])
  assert.match(marketFooter(m,0),/读取失败.*重试/)
  m.install({date:'2026-12-28',names:{'00001':['长和'],'00700':['腾讯控股']},gem:[]})
  m.arrange();assert.equal(m.filter,'all');assert.equal(m.count,2)
  m.install({date:m.date,names:m.names,gem:[],stale:true})
  m.arrange();assert.equal(m.count,2)
  assert.match(marketFooter(m,0),/名单更新失败.*重试/)
  m.install({date:m.date,names:m.names,gem:[]})
  assert.doesNotMatch(marketFooter(m,0),/名单更新失败/)
})
test('HK numeric sort ranks all matches, keeps missing values last, and reuses only complete snapshots',async()=>{
  const m=makeMarket(),calls=[]
  const request=async url=>{calls.push(url);return snapshotPage(url)}
  const sort=(order,asc=false,force=false)=>m.applySort({order,asc},request,()=>{},force,noWait)
  await sort('code')
  assert.equal(calls.length,0);assert.equal(m.pageCodes[0],'00145')
  await sort('name',true);assert.equal(calls.length,0)
  await sort('amount')
  assert.equal(calls.length,3);assert.equal(m.coverage(),144)
  assert.equal(m.rows[0],'00144');assert.equal(m.rows.at(-1),'00145')
  assert.match(marketFooter(m,1),/成交额覆盖 144 \/ 145.*更新排名.*本页 1 只缺报/)
  await sort('pb',true)
  assert.equal(calls.length,6);assert.ok(calls.at(-1).includes('pb=1'));assert.equal(m.coverage(),72)
  assert.equal(m.rows[0],'00002');assert.equal(m.rows[71],'00144')
  m.show('main')
  await sort('amount');assert.equal(calls.length,6);assert.equal(m.rows[0],'00128')
  await sort('amount',true,true)
  assert.equal(calls.length,8);assert.ok(calls.at(-1).includes('refresh=1'))
  m.show('all')
  assert.equal(m.sort.order,'')
  m.show('gem')
  await sort('amount');assert.equal(calls.length,8)
  m.show('all')
  await assert.rejects(sort('upper'),/暂无该指标/)
})
test('HK rank keeps at most two reads in flight and handles out-of-order responses',async()=>{
  const m=makeMarket(),steps=[]
  let active=0,peak=0
  const request=async(url,body,signal)=>{
    active++
    peak=Math.max(active,peak)
    const first=url.includes('codes=00001')
    await new Promise(done=>setTimeout(done,first?15:1))
    active--
    assert.equal(signal.aborted,false)
    return {...snapshotPage(url),received:'2026-12-26T18:33:'+(first?'01':'05')+'+08:00'}
  }
  await m.applySort({order:'amount',asc:false},request,()=>{
    if(m.pending)steps.push(m.pending.n)
  },false,noWait)
  assert.equal(peak,2);assert.equal(active,0)
  assert.deepEqual(steps,steps.slice().sort((a,b)=>a-b))
  assert.equal(steps.at(-1),145)
  assert.equal(m.asof,'18:33:01–18:33:05')
  assert.equal(m.rows[0],'00144')
})
test('HK ranking cancels stale responses and never applies a failed partial ranking',async()=>{
  const m=makeMarket()
  const orig=m.rows.slice()
  const next={order:'amount',asc:false}
  const ok=await m.applySort(next,async url=>{m.cancel();return snapshotPage(url)},()=>{},false,noWait)
  assert.equal(ok,false);assert.equal(m.pending,null);assert.equal(m.ranks.size,0)
  let n=0
  await assert.rejects(m.applySort(next,async url=>{
    if(++n===2)throw Error('断开')
    return snapshotPage(url)
  },()=>{},false,noWait),/保留原顺序/)
  assert.equal(m.pending,null);assert.deepEqual(m.rows,orig);assert.equal(m.ranks.size,0)
  await m.applySort(next,snapshotPage,()=>{},false,noWait)
  const previous=m.rows.slice()
  await assert.rejects(m.applySort({order:'pb',asc:true},async()=>null,()=>{},true,noWait),/保留原顺序/)
  assert.deepEqual(m.rows,previous);assert.equal(m.sort.order,'amount')
})
test('An HK counter with no usable price is shown as missing even if it is the only match',async()=>{
  const p=await quoteBatches(['02901'],async()=>({books:[],issues:{hk02901:'无有效最新价'},received:'2026-12-26T18:33:00+08:00'}))
  assert.deepEqual(p.books,[]);assert.equal(p.issues.hk02901,'无有效最新价')
  const html=gridRows(['02901'],new Map(),gridOptions(),{own:true,names:()=>'<样本>',issues:p.issues})
  assert.match(html,/HK 02901 · 缺报/)
  assert.doesNotMatch(html,/0\.00%/)
})
test('151 symbols use bounded batches with one index request and recover partial failures',async()=>{
  const calls=[]
  const mock=async url=>{
    calls.push(url)
    const codes=url.split('codes=')[1].split(',')
    assert.ok(codes.length<=48)
    if(codes.includes('600050'))throw Error('行情源暂缺')
    return {books:codes.map(code=>({code:symbol(code)})),issues:{},received:'2026-12-24T15:10:00+08:00',
      trading:codes.includes('600130'),indices:url.includes('indices')?[1,2,3,4]:[]}
  }
  const p=await quoteBatches(many,mock)
  assert.equal(calls.length,4);assert.equal(calls.filter(q=>q.includes('indices')).length,1)
  assert.equal(p.books.length,103);assert.equal(Object.keys(p.issues).length,48)
  assert.equal(p.issues.sh600050,'行情源暂缺')
  assert.equal(p.books.at(-1).code,'sh600150')
  assert.equal(p.trading,true)
  assert.equal(p.indices.length,4)
  await assert.rejects(()=>quoteBatches(['600050'],mock),/行情源暂缺/)
  assert.equal(await quoteBatches(many,mock,()=>false),null)
})
test('Amounts and ratios sort numerically with ties stable, losses after profitable stocks and null last',()=>{
  const codes=['600500','600201','00700','510300','000001']
  const books=new Map(codes.map((k,i)=>[k,{code:symbol(k),last:12,prev:11,pe:[9,21,-4,null,9][i],pb:[0.9,20,2,null,1.1][i],
    amount:[1e9,99,1e7,198,54][i]}]))
  const g=gridOptions()
  const sort=key=>{nextSort(g,key);return ordered(codes,books,g)}
  assert.deepEqual(sort('pe'),['600201','600500','000001','00700','510300'])
  assert.deepEqual(sort('pe'),['600500','000001','600201','00700','510300'])
  assert.equal(g.metric,'pe');assert.ok(g.asc)
  assert.deepEqual(sort('pe'),codes)
  assert.deepEqual(sort('pb'),['600201','00700','000001','600500','510300'])
  assert.deepEqual(sort('amount'),['600500','00700','510300','600201','000001'])
  assert.deepEqual(sort('code'),['000001','00700','510300','600201','600500'])
  assert.deepEqual(sort(''),codes)
  assert.equal(g.order,'');assert.equal(g.asc,false)
  assert.equal(reading(books.get('00700'),'pe'),'亏损')
  assert.equal(reading(books.get('510300'),'pb'),'—')
  assert.equal(metric({volume:113.14,volume_unit:'手'},'volume'),11314)
  assert.equal(metric({volume:11314,volume_unit:'股'},'volume'),11314)
})
test('Column templates use visible sort keys and escape stock labels',()=>{
  const g=gridOptions({mode:'custom',custom:['pe','pb'],order:'amount',asc:true})
  assert.deepEqual(fields(g),['price','amount','pe','pb'])
  assert.match(gridHead(g,true),/aria-sort="ascending"/)
  assert.ok(Object.keys(labels).length>=20)
  const html=gridRows(['600000'],new Map(),g,{own:true,names:()=>'<a onerror=1>',issues:{}})
  assert.ok(html.includes('&lt;a onerror=1&gt;'))
  assert.ok(!html.includes('<a onerror='))
  assert.ok(!html.includes('undefined'))
})
test('HK quantities do not inherit mainland lot or afternoon assumptions',()=>{
  const b={code:'hk00700',quote_at:'2026-12-24T11:59:59+08:00',last:9,volume:200,amount:1800}
  assert.equal(digits(b),3)
  assert.match(lots(200,true),/股$/)
  assert.match(showReading('amount',{a:1800},true),/港元/)
  const rows=buildTape({code:b.code,period:'line',date:'2026-12-24',rows:[{time:'11:59',c:9,avg:9,v:200,volume:200,a:1800,amount:1800}]},b)
  assert.equal(rows.at(-1).avg,9)
  const at={trading:false,session:'非连续竞价时段',received:'2026-12-23T16:00:00+08:00',markets:{hk:'非连续竞价时段'}}
  assert.equal(pollDelay(at,5),61000)
})

const indices=[
  {symbol:'sh000001',mode:'cn',name:'上证指数',group:'主要指数',keywords:'上证综指 沪指',funds:[{code:'510210',name:'上证指数ETF富国'}]},
  {symbol:'sz399001',mode:'cn',name:'深证成指',group:'主要指数',keywords:'深成指',funds:[{code:'159903',name:'深成ETF南方'}]},
  {symbol:'cs950125',mode:'daily',name:'科创半导体设备',group:'科技',keywords:'科创板半导体材料设备',funds:[{code:'588170',name:'科创半导体ETF华夏'}]},
  {symbol:'hkHSI',mode:'hk',name:'恒生指数',group:'港股',keywords:'恒指',funds:[]},
  {symbol:'bj899050',mode:'bj',name:'北证50',group:'宽基',keywords:'北交所',funds:[]}
]
test('index strip defaults, explicit empty choice, order and storage round trip',()=>{
  const codes=xs=>xs.map(i=>i.symbol)
  assert.deepEqual(codes(selectedIndices(indices,null)),['sh000001','sz399001'])
  assert.deepEqual(codes(selectedIndices(indices,null,true)),['hkHSI'])
  assert.deepEqual(codes(selectedIndices(indices,[])),[])
  const chosen=['cs950125','hkHSI','sh000001']
  const moved=moveIndex(chosen,'sh000001',-2)
  assert.deepEqual(moved,['sh000001','cs950125','hkHSI'])
  assert.equal(moveIndex(moved,'hkHSI',1),moved)
  const s=storage()
  saveChoices(moved,s)
  assert.deepEqual(codes(selectedIndices(indices,readChoices(s),true)),moved)
  assert.deepEqual(codes(selectedIndices(indices,[...moved,...moved,'bad'])),moved)
  const before=preferences(s)
  const target=storage()
  restore(target,before)
  assert.deepEqual(readChoices(target),moved)
  restore(target,{...before,indices:[]})
  assert.deepEqual(readChoices(target),[])
  saveChoices(null,target)
  assert.equal(readChoices(target),null)
  assert.equal(readChoices(storage({[choicesKey]:'!'})),null)
})
test('selected benchmarks are sent once, daily-only choices do not request intraday data',async()=>{
  const urls=[]
  const send=async path=>{
    urls.push(path)
    return {received:'2026-12-25',books:[{code:'sh600000'}],indices:[{code:'sh000001'}]}
  }
  const p=await quoteBatches(many,send,()=>true,['sh000001','hkHSI'])
  assert.equal(urls.filter(s=>s.includes('selected=')).length,1)
  assert.ok(urls[0].includes('selected=sh000001,hkHSI&'))
  assert.equal(p.indices[0].code,'sh000001')
  await quoteBatches(['600000'],send,()=>true,[])
  assert.equal(urls.at(-1),'quotes?codes=600000')
})
test('an empty filter still loads chosen market indices with no security side effects',async()=>{
  const urls=[]
  const get=async url=>{urls.push(url);return {indices:[{code:'sh000001'}],books:[],received:'2026-12-25'}}
  const p=await quoteBatches([],get,()=>true,['sh000001','hkHSI'])
  assert.deepEqual(p.books,[])
  assert.equal(p.indices[0].code,'sh000001')
  assert.equal(await quoteBatches([],get,()=>false,['sh000001']),null)
  assert.deepEqual(urls,['quotes?selected=sh000001,hkHSI'])
})
test('benchmark and ETF routes honor the catalog and the available intervals',()=>{
  const [sh,,chip,hs,bj]=indices
  assert.equal(indexRoute(sh,'day','000001'),'#live/index/sh000001/day')
  assert.equal(indexRoute(sh,'m15','510210'),'#live/index/sh000001/m15/510210')
  assert.equal(indexRoute(chip,'m15','588170'),'#live/index/cs950125/m15/588170')
  assert.equal(indexRoute(chip,'m15','510210'),'#live/index/cs950125/day')
  assert.equal(supportedPeriod(hs,'m1'),'day')
  assert.equal(supportedPeriod(hs,'line'),'line')
  assert.equal(supportedPeriod(bj,'line'),'line')
  assert.equal(supportedPeriod(bj,'m5'),'day')
  assert.equal(supportedPeriod(chip,'line'),'day')
  assert.equal(indexMatches(indices,'沪指')[0].value,sh.symbol)
  assert.equal(indexMatches(indices,'588170')[0].value,'cs950125/588170')
  assert.equal(indexMatches(indices,'588170','港股').length,0)
  assert.equal(indexMatches(indices,'港股')[0].value,'hkHSI')
  assert.equal(indexMatches(indices,'５８８１７０')[0].value,'cs950125/588170')
  assert.equal(indexMatches(indices,'深成etf')[0].fund.code,'159903')
})
test('fund sorting handles absent prices and does not mutate the code order',()=>{
  const funds=['510210','510140','510760'].map(code=>({code}))
  const books=new Map([['510140',{last:7,prev:10,amount:9}],['510760',{last:9,prev:8,amount:3}]])
  const list=k=>sortFunds(funds,books,k).map(r=>r.code)
  assert.deepEqual(list('amount'),['510140','510760','510210'])
  assert.deepEqual(list('up'),['510760','510140','510210'])
  assert.deepEqual(list('down'),['510140','510760','510210'])
  assert.deepEqual(list('price'),['510760','510140','510210'])
  assert.deepEqual(list('code'),['510140','510210','510760'])
  assert.equal(funds[0].code,'510210')
})
test('point charts never merge stock book fields or invent VWAP or company metrics',()=>{
  const data={index:true,period:'line',code:'sh000001',date:'2026-12-25',rows:[{time:'09:30',c:3500,volume:100,amount:10000,avg:null}]}
  const rows=buildTape(data,{code:'sz000001',quote_at:'2026-12-25T09:31:00',last:10,volume:200,amount:200000})
  assert.equal(rows.length,1)
  assert.equal(rows[0].c,3500)
  assert.equal(rows[0].avg,null)
  assert.equal(digits({index:true,code:'hkHSI'}),2)
  const html=indexSummary(indices[0],{last:3222,prev:3120,amount:200000})
  assert.match(html,/上证指数/)
  assert.doesNotMatch(html,/换手率|复权|盘口|PE/)
  assert.deepEqual(profile('day',{},'hk-index').panels,['amount'])
  assert.deepEqual(profile('day',{panels:['volume','obv','macd']},'hk-index').panels,['macd'])
  assert.equal(profile('day',{style:'solid'},'close-index').style,'close')
  assert.deepEqual(profile('day',{panels:['dmi','rsi','kdj']},'close-index').panels,['rsi'])
})
test('index shorthand precedes matching funds and A/H results follow the current market',()=>{
  const a500={name:'中证A500',symbol:'sh000510',keywords:'A500',funds:[{code:'563800',name:'A500ETF广发'}]}
  const hs={name:'沪深300',symbol:'sh000300',keywords:'沪深300 399300',funds:[]}
  const catalog=[...indices,a500,hs]
  const focus=[{code:'02513',name:'智谱',aliases:'北京智谱华章科技股份有限公司 北京智譜華章科技股份有限公司'}]
  const names=makeCompanies({hkStocks:focus,benchmarks:catalog},{'300308':['中际旭创']},{'03308':['中际旭创']})
  assert.equal(lookUp('A500',names,catalog)[0].code,'sh000510')
  assert.deepEqual(lookUp('399300',names,catalog).map(r=>r.code),['sh000300'])
  assert.deepEqual(lookUp('399300.SZ',names,catalog).map(r=>r.code),['sh000300'])
  assert.equal(lookUp('智谱华章',names,catalog)[0].code,'02513')
  assert.deepEqual(lookUp('中际旭创',names,catalog).map(r=>r.code),['300308','03308'])
  assert.deepEqual(lookUp('中际旭创',names,catalog,new Map(),new Set(),true).map(r=>r.code),['03308','300308'])
  const market=new HKMarket()
  market.setFocus(focus)
  market.install({date:'2026-12-24',names:{'02513':['智谱']}})
  market.show('all','智譜華章')
  assert.deepEqual(market.pageCodes,['02513'])
})
test('optional initials enrich only stocks covered by the exchange directory',()=>{
  const main={'600000':['浦发银行']}
  const extra={'600000':['浦发银行','pfyh'],'600001':['已退市','yts']}
  const names=makeCompanies({},main,{},extra)
  assert.equal(lookUp('PFYH',names)[0].code,'600000')
  assert.deepEqual(lookUp('yts',names),[])
  assert.deepEqual(main['600000'],['浦发银行'])
})
test('Chinese name, legal name, initials, ETF and exchange-qualified codes work without changing favorites',()=>{
  const saved=new Set(['00981'])
  const info={benchmarks:indices,hkStocks:[{code:'00981',name:'中芯国际'}]}
  const names=makeCompanies(info,{'600000':['浦发银行','上海浦东发展银行股份有限公司','pfyh'],
    '000001':['平安银行','payh'],'688981':['中芯国际','zxgj'],'688825':['长鑫科技','cxkj']},
    {'00981':['中芯国际','中芯國際'],'00700':['腾讯控股','騰訊控股']})
  const find=q=>lookUp(q,names,indices,new Map(),saved)
  const codes=q=>find(q).map(r=>r.code)
  assert.deepEqual(codes('浦东发展'),['600000'])
  assert.deepEqual(codes('上海浦东发展银行股份有限公司'),['600000'])
  assert.deepEqual(codes('ＰＦＹＨ'),['600000'])
  assert.deepEqual(codes('中芯国际'),['00981','688981'])
  assert.deepEqual(codes('腾讯'),['00700'])
  assert.deepEqual(codes('中芯國際'),['00981'])
  assert.deepEqual(codes('长鑫'),['688825'])
  assert.deepEqual(codes('000001'),['000001','sh000001'])
  assert.deepEqual(codes('sh000001'),['sh000001'])
  assert.deepEqual(codes('SZ000001'),['000001'])
  assert.deepEqual(codes('000001.SH'),['sh000001'])
  assert.deepEqual(codes('000001.SZ'),['000001'])
  assert.deepEqual(codes('HK700'),['00700'])
  assert.deepEqual(codes('700.HK'),['00700'])
  assert.equal(indexMatches(indices,'000001.SH')[0].value,'sh000001')
  assert.deepEqual(codes('399001'),['sz399001'])
  assert.deepEqual(codes('588170'),['588170'])
  assert.deepEqual(codes('00981.HK'),['00981'])
  assert.deepEqual(codes(''),[])
  assert.deepEqual([...saved],['00981'])
  const html=searchMenu(find('中芯国际'),false,false)
  assert.match(html,/港股/)
  assert.match(html,/沪市/)
  assert.match(html,/data-a="openResult"/)
  assert.match(html,/data-a="saveResult"/)
  assert.doesNotMatch(searchMenu([{code:'600000',name:'<img>',market:'SH'}],false,false),/<img>/)
})

test('Stars remain ordered on restart, separate from strip, stocks and trading models',()=>{
  const s=storage({'gl.watch':'["000001"]','gl.indices':'["sz399001"]'})
  const a=new StarList(starKeys.indices,s),b=new StarList(starKeys.strategies,s)
  const universe=indices.map(i=>i.symbol)
  assert.deepEqual(a.load(universe),[])
  b.load(['cross','momentum'])
  for(const id of [...universe,'sh000001','000001','wrong','cross'])a.set(id,true)
  b.set('cross',true);b.set('sh000001',true)
  const before=a.ids
  assert.equal(moveItem(before,'hkHSI',8),before)
  assert.equal(moveItem(before,'unknown',-1),before)
  a.reorder(moveItem(a.ids,'hkHSI',-3))
  assert.deepEqual(before,universe)
  const opened=new StarList(starKeys.indices,s)
  assert.deepEqual(opened.load(universe),['hkHSI','sh000001','sz399001','cs950125','bj899050'])
  opened.set('sh000001',false)
  opened.set('sh000001',true,1)
  assert.deepEqual(opened.ids,a.ids)
  assert.deepEqual(readChoices(s),['sz399001'])
  assert.equal(s.getItem('gl.watch'),'["000001"]')
  assert.deepEqual(b.ids,['cross'])
  assert.deepEqual(preferences(s).stars,{indices:opened.ids,strategies:['cross']})
})
test('Cross-tab star changes omit deleted symbols, retain new ones and ignore corrupt records',()=>{
  const key=starKeys.indices,all=indices.map(i=>i.symbol)
  const s=storage({[key]:'["a","sh000001",true,"sh000001","hkHSI"]'})
  const a=new StarList(key,s),b=new StarList(key,s)
  assert.deepEqual(a.load(all),['sh000001','hkHSI'])
  b.load(all)
  a.set('sz399001',true)
  b.set('bj899050',true)
  b.set('sh000001',false)
  a.reorder(a.ids.slice().reverse())
  assert.deepEqual(a.ids,['sz399001','hkHSI','bj899050'])
  s.setItem(key,'not JSON')
  assert.deepEqual(a.load(all),[])
  s.setItem(key,'{"bad":"input"}')
  assert.deepEqual(a.load(all),[])
  s.setItem(key,'["sh000001"]')
  s.setItem=()=>{throw Error('quota')}
  assert.throws(()=>a.set('hkHSI',true),/未保存/)
  assert.deepEqual(a.ids,['sh000001'])
})
test('Moving a filtered subset leaves other slots intact and never adds, duplicates or deletes a symbol',()=>{
  const mixed=['00700','510210','600519','588170','00981','159903']
  const reversed=['159903','588170','510210']
  assert.deepEqual(mergeOrder(mixed,reversed),['00700','159903','600519','588170','00981','510210'])
  assert.deepEqual(mergeOrder(mixed,[]),mixed)
  assert.deepEqual(mergeOrder(mixed,['159903','000001','510210']),mergeOrder(mixed,reversed))
  assert.throws(()=>mergeOrder(mixed,['159903','159903']),/无效/)
  assert.throws(()=>mergeOrder(mixed,null),/无效/)
})
test('Personal ordering survives restart and revision conflicts including a parallel remove and add',async()=>{
  const disk=backend(['00981','600519','00700','159903','588170'])
  const a=new PersonalList(storage(),disk.request),b=new PersonalList(storage(),disk.request)
  await a.open();await b.open()
  const previous=[...a.codes]
  await b.change('remove','600519')
  await b.change('add','000001')
  await a.change('reorder',previous.reverse())
  assert.deepEqual(a.codes,['588170','159903','00700','00981','000001'])
  await a.change('reorder',['159903','588170'])
  assert.deepEqual(a.codes,['159903','588170','00700','00981','000001'])
  await a.change('remove','00700')
  await a.change('insert',{code:'00700',at:2})
  await a.change('insert',{code:'00700',at:0})
  assert.deepEqual(await new PersonalList(storage(),disk.request).open(),['159903','588170','00700','00981','000001'])
  const n=disk.saved.length
  await assert.rejects(a.change('reorder',['00981','00981']),/无效/)
  assert.equal(disk.saved.length,n)
})
test('The index tab follows the saved order across groups. Search still covers the catalog',()=>{
  const info={benchmarks:indices,models:{cross:'双均线交叉',macd:'MACD 交叉'}}
  indexStars.ids=['hkHSI','sh000001','cs950125']
  strategyStars.ids=['macd','cross']
  try{
    const board=new IndexBoard()
    board.catalog(info)
    board.showStars(true)
    assert.deepEqual(board.hits().map(h=>h.value),indexStars.ids)
    board.query='北证'
    assert.deepEqual(board.hits().map(h=>h.value),['bj899050'])
    board.query=''
    board.start(indices[0],indices[0].symbol)
    assert.equal(board.onlyStars(),true)
    board.start(indices[1],indices[1].symbol)
    assert.equal(board.onlyStars(),false)
    const codes=['588170','000001','00700','510210','159903']
    const groups=starGroups(info,codes,id=>id==='00700'?'腾讯控股':null)
    assert.deepEqual(groups.watch.map(r=>r.id),codes)
    assert.deepEqual(groups.funds.map(r=>r.id),['588170','510210','159903'])
    assert.equal(groups.funds[1].parent,'sh000001')
    assert.deepEqual(groups.strategies.map(r=>r.id),['macd','cross'])
    assert.deepEqual(groups.indices.map(r=>r.id),indexStars.ids)
    const state={personal:codes,index:{funds:indices.flatMap(i=>i.funds).reverse()}}
    board.order='stars'
    assert.deepEqual(board.funds(state).map(r=>r.code),['588170','510210','159903'])
    assert.match(indexSummary(indices[0]),/data-a="indexStar".*data-v="sh000001"[^>]*aria-pressed="true"/)
  }finally{indexStars.ids=[];strategyStars.ids=[]}
})
test('Search prioritizes the exact security and a matching benchmark ahead of many similarly named ETFs',()=>{
  const info={benchmarks:indices}
  const many=Object.fromEntries(Array.from({length:18},(_,i)=>[String(510000+i),['上证ETF样本'+i]]))
  const results=lookUp('上证',makeCompanies(info,many),indices)
  assert.equal(results[0].code,'sh000001')
  assert.match(searchMenu(results,false,false),/data-a="indexStar" data-v="sh000001"/)
  const html=starButton('strategyStar','macd','<script>"&',true)
  assert.doesNotMatch(html,/<script>/)
  assert.match(html,/aria-pressed="true"/)
  assert.match(html,/type="button"/)
})

test('Drag before and after, cancel, Home, End and arrow keys share stable insert positions',()=>{
  const old=globalThis.getComputedStyle
  const classes=()=>{
    const values=new Set()
    return {add:x=>values.add(x),remove:(...xs)=>xs.forEach(x=>values.delete(x)),contains:x=>values.has(x)}
  }
  let order=['a','b','c','d'],horizontal=false
  const rows=order.map((id,i)=>({
    dataset:{rank:id},draggable:true,classList:classes(),
    closest(q){return q==='[data-rank]'?this:null},
    getBoundingClientRect:()=>({left:100*i,top:40*i,width:100,height:40})
  }))
  const box={classList:classes(),querySelectorAll:()=>order.map(id=>rows.find(r=>r.dataset.rank===id)),
    querySelector:()=>rows.find(r=>r.classList.contains('dragging'))}
  const evt=(i,extra)=>({target:rows[i],preventDefault(){},dataTransfer:{setData(){}},...extra})
  const key=(i,key)=>box.onkeydown(evt(i,{key}))
  bindOrder(box,(id,step)=>{order=moveItem(order,id,step)})
  try{
    globalThis.getComputedStyle=()=>({display:horizontal?'flex':'block',flexDirection:'row'})
    box.ondragstart(evt(0))
    box.ondragover(evt(2,{clientY:118}))
    assert.ok(rows[2].classList.contains('drop-after'))
    box.ondrop(evt(2,{clientY:118}))
    assert.deepEqual(order,['b','c','a','d'])
    assert.ok(!box.classList.contains('sorting'))
    box.ondragstart(evt(0))
    box.ondragover(evt(1,{clientY:41}))
    assert.ok(rows[1].classList.contains('drop-before'))
    box.ondragend()
    assert.deepEqual(order,['b','c','a','d'])
    assert.ok(!rows[1].classList.contains('drop-before'))
    horizontal=true
    box.ondragstart(evt(0));box.ondrop(evt(1,{clientX:101}))
    assert.deepEqual(order,['a','b','c','d'])
    key(1,'ArrowUp');assert.deepEqual(order,['b','a','c','d'])
    key(1,'ArrowDown');assert.deepEqual(order,['a','b','c','d'])
    key(1,'End');assert.deepEqual(order,['a','c','d','b'])
    key(1,'Home');assert.deepEqual(order,['b','a','c','d'])
    key(1,'ArrowUp');assert.deepEqual(order,['b','a','c','d'])
    box.ondrop(evt(2,{clientX:220}));assert.deepEqual(order,['b','a','c','d'])
  }finally{
    if(old)globalThis.getComputedStyle=old
    else delete globalThis.getComputedStyle
  }
})

test('Desktop quick search separates stocks and indices with the same code and keeps leading zeros',()=>{
  const favorites=new Set(['000001'])
  const names=makeCompanies({benchmarks:indices},{'000001':['平安银行','payh']},{'00700':['腾讯控股']})
  const find=q=>quickResults(q,{},lookUp(q,names,indices,new Map(),favorites))
  assert.deepEqual(find('000001').map(r=>[r.action,r.key,r.name]),[
    ['openResult','000001','平安银行'],['openIndex','sh000001','上证指数']])
  assert.equal(find('ＰＡＹＨ')[0].fav,true)
  assert.equal(find('腾讯')[0].key,'00700')
  assert.equal(find('510210')[0].kind,'ETF')
  assert.deepEqual([...favorites],['000001'])
})
test('Quick search works without a quote connection and links to the right strategy family and page',()=>{
  const models={turtle:'海龟突破 55',mom63:'季度动量',momentum:'中期动量',rsi:'RSI 回升'}
  assert.equal(quickResults('海龟',models)[0].key,'strategies/turtle')
  assert.equal(quickResults('ＴＵＲＴＬＥ',models)[0].key,'strategies/turtle')
  assert.deepEqual(quickResults('动量',models).map(x=>x.detail),['时序动量','因子选股'])
  assert.equal(quickResults('rsi',models)[0].key,'strategies/rsi')
  assert.equal(quickResults('光模块',models)[0].key,'live/list/optics')
  assert.equal(quickResults('港股市场',models)[0].key,'live/list/hk')
  assert.equal(quickResults('全 Ａ',models)[0].key,'strategies/blend/cn')
  assert.equal(quickResults('全港',models)[0].key,'strategies/blend/hk')
  assert.equal(quickResults('港股选股',models)[0].key,'strategies/blend/hk')
  assert.equal(quickResults('沪指权重',models)[0].key,'live/list/000001')
  assert.equal(quickResults('上证综指',models,lookUp('上证综指',[],indices))[0].action,'openIndex')
  assert.equal(quickResults('备份',models)[0].action,'storage')
  for(const [word,section] of [['设置','appearance'],['刷新','appearance'],['副图','chart'],['前复权','chart'],['行距','quotes']]){
    const result=quickResults(word,models)[0]
    assert.equal(result.action,'preferences')
    assert.equal(result.key,section)
  }
  assert.equal(quickResults('策略优选',models)[0].action,'matchPick')
  assert.equal(quickResults('',models).length,4)
  assert.deepEqual(quickResults('<bad>',models),[])
})
test('Day range omits invalid prices and has correct low, high and current positions',()=>{
  const book={code:'sh600000',name:'浦发银行',prev:12,last:11,low:10,high:14}
  assert.equal(dayPosition(book),25)
  assert.equal(dayPosition({...book,last:10}),0)
  assert.equal(dayPosition({...book,last:14}),100)
  for(const b of [null,{}, {...book,last:15},{...book,last:9},{...book,high:10},{...book,low:0},{...book,last:NaN}]){
    assert.equal(dayPosition(b),null)
  }
  const row=grid=>gridRows(['600000'],new Map([['600000',book]]),grid,{own:true,names:()=>''})
  assert.match(row(gridOptions()),/--marker:25.00%/)
  assert.doesNotMatch(row(gridOptions({showRange:false})),/day-range/)
  assert.equal(gridOptions({compact:true}).compact,true)
  assert.equal(gridOptions({compact:'yes'}).compact,false)
  assert.equal(gridOptions({showRange:null}).showRange,true)
})
test('Market breadth is based on available quotes and does not add artificial segments',()=>{
  const allDown=breadth(0,0,8)
  assert.match(allDown,/跌 8/)
  assert.equal((allDown.match(/<i /g)||[]).length,1)
  assert.equal((breadth(1,2,3).match(/<i /g)||[]).length,3)
  assert.doesNotMatch(breadth(0,0,0),/<i |NaN/)
})

test('Closing-only indices in the initial viewport load before an intersection notification',()=>{
  const board=new IndexBoard(),queued=[]
  const visible=new Set(['cs931723'])
  board.visible=key=>visible.has(key)
  board.loadClose=(_,id)=>queued.push(id)
  const box={querySelectorAll:()=>['cs931723','cn980138'].map(v=>({dataset:{v}}))}
  board.observeCloses({},box)
  assert.deepEqual(queued,['cs931723'])
})

test('Search outside the active watchlist keeps the preferred chart period',()=>{
  const before=[globalThis.document,globalThis.location,globalThis.localStorage]
  try{
    globalThis.localStorage=storage({'gl.period':'week'})
    globalThis.document={querySelector:()=>null}
    globalThis.location={hash:'#live/list/my'}
    liveAction('openResult','603986')
    assert.equal(location.hash,'#live/quote/603986/week')
    localStorage.setItem('gl.period','constructor')
    assert.equal(preferredPeriod(),'day')
  }finally{[globalThis.document,globalThis.location,globalThis.localStorage]=before}
})

test('Quote time includes seconds and the stale badge is scoped to the current session',()=>{
  const b={quote_at:'2026-12-25T10:23:48+08:00',age_s:1,flags:[],trading:true}
  assert.equal(freshness(b),'')
  assert.match(reading(b,'quote_at'),/10:23:48/)
  assert.match(freshness({...b,age_s:43}),/滞后 43 秒/)
  assert.match(freshness({...b,refreshFailed:true}),/上次快照/)
  assert.match(freshness({...b,flags:['来源时间倒退']}),/待核/)
  assert.equal(freshness({...b,age_s:1000,trading:false}),'')
})

test('48 results render before the 49th quote and stale callbacks are discarded',async()=>{
  const codes=many.slice(0,49)
  let release,active=true
  const wait=new Promise(done=>release=done)
  const frames=[]
  const result=quoteBatches(codes,async path=>{
    const batch=path.split('codes=')[1].split(',')
    if(batch.length===1)await wait
    return {books:batch,issues:{},trading:true}
  },()=>active,null,(packet,chunk,first)=>frames.push([packet.books.length,chunk.length,first]))
  await new Promise(setImmediate)
  assert.deepEqual(frames,[[48,48,true]])
  active=false;release()
  assert.equal(await result,null)
  assert.equal(frames.length,1)
})

test('Folder membership follows user order, may overlap, and survives refresh/undo without stale writes',async()=>{
  const codes=['601857','688825','00700']
  const a={name:'  自定义  ',id:'g1',codes:['00700','601857','00700']}
  const b={name:'港股',id:'g2',codes:['00700']}
  let doc={codes,revision:'1',folders:folderPlan(folderPlan([],a),b)}
  const write=async obj=>{
    if(obj.action==='watchSave'){
      assert.equal(obj.revision,doc.revision)
      const folders=obj.folders??doc.folders.map(g=>({...g,codes:g.codes.filter(k=>obj.codes.includes(k))}))
      doc={folders,codes:obj.codes,revision:String(+doc.revision+1)}
    }
    return structuredClone(doc)
  }
  const s=storage(),first=new PersonalList(s,write)
  await first.open()
  assert.deepEqual(members(codes,first.folders[0]),['601857','00700'])
  assert.equal(first.folders[0].name,'自定义')
  assert.throws(()=>folderPlan(first.folders,{...a,id:'g3'}),/重复/)
  assert.throws(()=>folderPlan([], {...a,name:' '}))
  const old=first.revision
  await first.change('remove','00700')
  assert.deepEqual(first.folders[1].codes,[])
  await first.change('insert',{code:'00700',at:2,memberships:['g1','g2']})
  await assert.rejects(first.change('folders',{folders:[],revision:old}),/变化/)
  const reopened=new PersonalList(s,write)
  await reopened.open()
  assert.deepEqual(reopened.folders,first.folders)
  assert.deepEqual(reopened.folders[1].codes,['00700'])
  const removed=folderPlan(reopened.folders,a,true)
  await reopened.change('folders',{folders:removed,revision:reopened.revision})
  assert.deepEqual(reopened.codes,codes)
  assert.deepEqual(preferences(s).folders,[b])
})

test('Relative prices share an exact calendar, inception and interval count, without missing-day fills',()=>{
  const first={code:'600000',rows:[['2025-12-31',100],['2026-01-05',101],['2026-01-06',98],['2026-01-07',110]]}
  const second={code:'00700',rows:[['2025-12-31',50],['2026-01-06',60],['2026-01-07',75],['2026-01-08',0]]}
  const all=aligned([first,second],'ytd')
  assert.deepEqual(all.dates,['2025-12-31','2026-01-06','2026-01-07'])
  assert.deepEqual(all.lines.map(s=>s.values[0]),[0,0])
  assert.equal(all.lines[1].values.at(-1),.5)
  assert.equal(aligned([first,second],'1').lines[1].values.at(-1),.25)
  assert.deepEqual(aligned([first,{rows:[]}]).dates,[])
})

test('Batch selection respects scope, no stock-count cap, and pause/resume keeps only completed items',async()=>{
  const folders=[{id:'g1',codes:many.slice(0,2),name:'常看'}]
  const groups=batchSources({title:'当前',codes:['sh000300','00700','00700']},{folders,codes:many})
  assert.deepEqual(groups[0].codes,['00700'])
  assert.equal(groups[1].codes.length,151)
  const plan={codes:['00700','601857','603986','688825'],done:new Map()}
  const task=new AbortController(),events=[]
  await evaluateBatch(plan,async code=>{
    if(code==='601857')task.abort()
    return {code,state:'none'}
  },task.signal,code=>events.push(code))
  assert.deepEqual([...plan.done.keys()],['00700'])
  assert.deepEqual(events,['00700','','601857'])
  const pending=[]
  await evaluateBatch(plan,async code=>{
    pending.push(code)
    if(code==='603986')throw Error('模拟断网')
    return {code,state:code==='688825'?'short':'ok'}
  },new AbortController().signal,()=>{})
  assert.deepEqual(pending,plan.codes.slice(1))
  assert.deepEqual([...plan.done.values()].map(d=>d.state),['none','ok','error','short'])
})

test('Quick search exposes all desktop research tools',()=>{
  for(const [word,key] of [['分组','folders'],['走势对比','compareQuotes'],['批量优选','batchMatch'],['看板布局','layout']])
    assert.ok(quickResults(word,{}).some(r=>r.key===key))
})

import {quoteAge,quoteIssue,acceptQuote,recordPacket,usableTick,snapshotDays} from '../web/quoteclock.js'

test('Quote age advances during a hung poll, starting at the server delivery time',()=>{
  const b={code:'sh600000',trading:true,age_s:2,last:10,quote_at:'2026-12-25T10:12:30+08:00',flags:[]}
  recordPacket({books:[b],received:'2026-12-25T10:12:32+08:00',served_at:'2026-12-25T10:12:34+08:00'},100)
  assert.equal(quoteAge(b,100),4)
  assert.equal(quoteIssue(b,11100),'')
  assert.equal(usableTick(b,11100),true)
  assert.equal(quoteIssue(b,11101),'滞后 16 秒')
  assert.equal(usableTick(b,11101),false)
  assert.match(freshness(b,60100),/滞后 1 分/)
  recordPacket({books:[b]},60100)
  assert.equal(quoteAge(b,61100),65)
  assert.equal(quoteIssue({...b,trading:false,age_s:6000}),'')
  for(const extra of [{offline:true},{index:true},{trading:false},{refreshFailed:true},{age_s:-3},{flags:['节假日未核']},{last:0},{delayed:true}]){
    assert.equal(usableTick({...b,...extra}),false)
  }
})

test('Regressed times retain the complete newer book until quotes recover',()=>{
  const b={code:'sh600000',trading:true,age_s:2,last:10,prev:9,volume:125,quote_at:'2026-12-25T10:12:30+08:00',flags:[]}
  recordPacket({books:[b]},0)
  const old={...b,quote_at:'2026-12-25T10:12:24+08:00',last:8,volume:20}
  const held=acceptQuote(old,b,1000)
  assert.deepEqual([held.last,held.volume,held.quote_at],[10,125,b.quote_at])
  assert.equal(quoteIssue(held,2000),'待核')
  assert.equal(usableTick(held,2000),false)
  const repeated=acceptQuote({...b},held,18000)
  assert.equal(quoteAge(repeated,18000),20)
  assert.equal(usableTick(repeated,18000),false)
  const next=acceptQuote({...b,quote_at:'2026-12-25T10:12:57+08:00'},held,26000)
  assert.equal(usableTick(next,26000),true)
  assert.deepEqual(b.flags,[])
})

import {minuteSlot,minuteSeries,seedMinutes,sparkHTML,addTick,MinuteView} from '../web/sparkline.js'
test('Mini charts retain the session date, skip lunch and only connect observed minutes',()=>{
  assert.equal(minuteSlot('11:30',false)+1,minuteSlot('13:00',false))
  assert.equal(minuteSlot('12:00',true)+1,minuteSlot('13:00',true))
  assert.equal(minuteSlot('12:00',false),-1)
  assert.equal(minuteSlot('16:00',false),-1)
  assert.equal(minuteSlot('16:00',true),331)
  const s=minuteSeries('2026-12-25',false)
  const tape={date:s.day,period:'line',rows:[{time:'09:30',c:5},{time:'09:31',c:6},{time:'09:32',c:NaN}]}
  assert.equal(seedMinutes(s,{...tape,date:'2026-12-24'}),false)
  assert.equal(sparkHTML(s,5),'')
  assert.equal(seedMinutes(s,tape),true)
  assert.equal(s.points.size,2)
  const b={last:4,prev:5,age_s:1,trading:true,quote_at:s.day+'T09:31:46+08:00'}
  addTick(s,b);seedMinutes(s,tape)
  assert.equal(s.points.get(1).price,4)
  addTick(s,{...b,last:20,age_s:40})
  assert.equal(s.points.get(1).price,4)
  assert.match(sparkHTML(s,5),/mini-line down/)
  assert.doesNotMatch(sparkHTML(s,0),/NaN|Infinity|mini-ref/)
  addTick(s,{...b,quote_at:s.day+'T09:57:00+08:00'})
  assert.match(sparkHTML(s,5),/部分时段缺报/)
  assert.doesNotMatch(sparkHTML(s,5),/mini-area/)
})
test('Mini column stays behind price and percentage and never alters sort keys',()=>{
  const g=gridOptions()
  assert.equal(g.showSpark,true)
  const h=gridHead(g,false,true)
  assert.ok(h.indexOf('分时走势')>h.indexOf('涨跌幅'))
  assert.doesNotMatch(gridHead(g,false,false),/分时走势/)
  assert.equal(gridOptions({showSpark:false}).showSpark,false)
  assert.doesNotMatch(fields(g).join(),/spark/)
  const view=new MinuteView()
  for(let n=0;n<170;n++)view.entry(String(600000+n),'2026-12-25')
  assert.equal(view.cache.size,96)
  const r=view.entry('600169','2026-12-26')
  assert.equal(r.points.size,0)
  assert.equal(view.cache.size,96)
})

import {AlertDesk,alertKey,ruleKey,readRules,validRule,averagesFor,inspectTick} from '../web/alerts.js'

const ruleOf=(kind='above',value=10)=>({code:'600000',name:'样本',kind,value,enabled:true})
const freshBook=(last=10,second=0,extra={})=>({
  code:'sh600000',name:'样本',last,prev:10,flags:[],trading:true,age_s:1,
  quote_at:'2026-12-25T10:05:'+String(second).padStart(2,'0')+'+08:00',...extra})
const priceHistory={code:'600000',nextSession:'2026-12-25',rows:[20,20,20,20].map((p,i)=>['2026-12-'+(21+i),p])}

function deskSetup(read=()=>{throw Error('unexpected request')}){
  const store=new Map(),hits=[]
  const storage={setItem:(k,v)=>store.set(k,v),getItem:k=>store.get(k)??null}
  const context={enabled:()=>true,watch:()=>['600000'],book:()=>null,delay:()=>5,
    schedule:()=>50000,hit:rows=>hits.push(...rows)}
  const desk=new AlertDesk(read)
  desk.setup(context,storage)
  return {desk,context,storage,hits,store}
}
test('Price and percentage thresholds are inclusive in both directions and require a valid fresh quote',()=>{
  for(const [kind,n,last] of [['above',9,9],['below',11,11],['gain',3,10.3],['loss',3,9.7]]){
    const rule=ruleOf(kind,n)
    assert.ok(inspectTick(rule,freshBook(last)).hit)
    for(const extra of [{age_s:20},{index:true},{offline:true},{trading:false},{refreshFailed:true},
      {delayed:true},{flags:['来源时间倒退']},{code:'hk00700'},{quote_at:'?'}]){
      assert.equal(inspectTick(rule,freshBook(last,1,extra)),null)
    }
    const s=inspectTick(rule,freshBook(last,3)).sample
    assert.equal(inspectTick(rule,freshBook(last,3),s),null)
    assert.equal(inspectTick(rule,freshBook(last,2),s),null)
  }
  assert.equal(inspectTick(ruleOf('gain',1),freshBook(12,2,{prev:0})),null)
  assert.equal(inspectTick(ruleOf('loss',3),freshBook(9.71)).hit,false)
  assert.ok(inspectTick({...ruleOf('below',400),code:'00700'},
    freshBook(385,3,{code:'hk00700',flags:['港股行情可能延迟']})).hit)
})
test('MA cross uses N-1 adjusted closes plus one fresh price, never an isolated tick or a missing session',()=>{
  const day='2026-12-25',base=averagesFor('600000',day,priceHistory)
  assert.deepEqual(base.sums,{5:4})
  for(const extra of [{nextSession:'2026-12-26'},{code:'00700'},{warning:'日线缺失'},
    {rows:[[day,11]]},{rows:[[day,0]]},{rows:priceHistory.rows.slice().reverse()}]){
    assert.equal(averagesFor('600000',day,{...priceHistory,...extra}),null)
  }
  for(const [kind,a,b] of [['crossUp',9,11],['crossDown',11,9]]){
    const rule=ruleOf(kind,5)
    const first=inspectTick(rule,freshBook(a,1),null,base)
    assert.equal(first.hit,false)
    assert.equal(first.level,(40+a)/5)
    const next=inspectTick(rule,freshBook(b,4),first.sample,base)
    assert.equal(next.hit,true)
    assert.equal(inspectTick(rule,freshBook(b,6),next.sample,base).hit,false)
    assert.equal(inspectTick(rule,freshBook(b,8),{...first.sample,t:first.sample.t-120000},base).hit,false)
    assert.equal(inspectTick(ruleOf(kind,20),freshBook(b,6),next.sample,base),null)
  }
})
test('Only the latest version of an armed rule fires once, and it remains off after reopening',()=>{
  const {desk,hits,context,storage,store}=deskSetup()
  const r=ruleOf(),key=ruleKey(r)
  assert.equal(store.size,0)
  desk.add(r)
  assert.throws(()=>desk.add(r),/已开启/)
  assert.equal(store.size,1)
  const another=new AlertDesk()
  another.setup(context,storage)
  desk.observe([freshBook(9,0)])
  desk.observe([freshBook(11,1,{age_s:65})])
  assert.equal(hits.length,0)
  desk.observe([freshBook(10,2)])
  desk.observe([freshBook(12,3)])
  another.observe([freshBook(12,3)])
  assert.equal(hits.length,1)
  assert.equal(desk.armed(r.code),false)
  assert.equal(readRules(store.get(alertKey))[0].hit.price,10)
  const fresh=new AlertDesk()
  fresh.setup(context,storage)
  assert.equal(fresh.armed(r.code),false)
  fresh.change(key,'on')
  fresh.observe([freshBook(11,2)])
  assert.equal(hits.length,1)
  fresh.observe([freshBook(11,3)])
  assert.equal(hits.length,2)
  fresh.change(key,'on');fresh.change(key,'off')
  fresh.observe([freshBook(11,5)])
  assert.equal(hits.length,2)
  fresh.change(key,'delete')
  assert.deepEqual(fresh.rules,[])
  for(const r of [ruleOf('bad'),ruleOf('gain',0),ruleOf('loss',120),ruleOf('crossUp',9),{...ruleOf(),code:'<>0000'}]){
    assert.equal(validRule(r),false)
  }
  assert.deepEqual(readRules('oops'),[])
})
test('Missing or paused intervals reset a pending crossing, daily history stays in memory',async()=>{
  const calls=[]
  const {desk,context,hits}=deskSetup(async path=>{calls.push(path);return priceHistory})
  desk.add(ruleOf('crossUp',5))
  desk.observe([freshBook(9,1)])
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(desk.ticks.size,1)
  desk.missing(['600000'])
  desk.observe([freshBook(11,2)])
  assert.equal(hits.length,0)
  desk.observe([freshBook(9,3)])
  context.enabled=()=>false
  desk.sync()
  desk.observe([freshBook(11,4)])
  context.enabled=()=>true
  desk.sync()
  desk.observe([freshBook(11,5)])
  assert.equal(hits.length,0)
  desk.observe([freshBook(9,6)])
  desk.observe([freshBook(11,7)])
  assert.equal(hits.length,1)
  assert.deepEqual(calls,['closes?code=600000'])
  assert.equal(desk.bases.size,0)
})
test('Only armed off-list codes are polled, and leaving the board cancels late replies',async()=>{
  const calls=[]
  let finish,signal
  const {desk,hits,context}=deskSetup((path,_,s)=>{
    signal=s;calls.push(path)
    return new Promise(resolve=>finish=resolve)
  })
  desk.add(ruleOf())
  assert.equal(calls.length,0)
  context.watch=()=>['600001']
  desk.sync();desk.sync()
  assert.deepEqual(calls,['quotes?codes=600000'])
  context.enabled=()=>false
  desk.sync()
  assert.equal(signal.aborted,true)
  finish({books:[freshBook(11)],issues:{},trading:true})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(hits.length,0)
  assert.equal(desk.timer,undefined)
})
test('A missing browser store leaves an explicit session-only reminder',()=>{
  const desk=new AlertDesk()
  desk.setup({enabled:()=>false,book:()=>null},{getItem(){throw Error('unavailable')},setItem(){throw Error('disabled')}})
  desk.add(ruleOf())
  assert.equal(desk.temporary,true)
  assert.equal(desk.rules.length,1)
})

test('Bad future timestamps do not poison the next valid quote',()=>{
  const future=freshBook(52,58,{age_s:-40,flags:['来源时钟超前']})
  const good=freshBook(11,22)
  assert.equal(usableTick(future),false)
  assert.equal(acceptQuote(good,future),good)
  assert.equal(usableTick(good),true)
})

test('A mixed holiday watchlist shows both source dates in the footer and clears them during a shared session',()=>{
  const cn=freshBook(10,1)
  const hk={...cn,code:'hk00700',quote_at:'2026-12-24T11:59:59+08:00'}
  const p={received:'2026-12-27T11:20:00+08:00',books:[hk,cn],trading:false}
  const days=snapshotDays(p)
  assert.deepEqual(days,{latest:'2026-12-25',label:'沪深 2026-12-25 · 港股 2026-12-24',brief:'沪深 12/25 · 港股 12/24'})
  assert.ok(gridFooter({},true,0,days.brief).includes(days.brief))
  assert.equal(snapshotDays({...p,trading:true}).brief,days.brief)
  assert.equal(snapshotDays({...p,books:[hk]}).brief,'行情 12/24')
  assert.equal(snapshotDays({...p,books:[cn],trading:true}).brief,'')
  assert.equal(snapshotDays({...p,books:[cn],received:'2027-01-01T00:10:00+08:00'}).brief,'行情 2026-12-25')
  assert.equal(snapshotDays(null).brief,'')
  assert.equal(snapshotDays({books:[{quote_at:null}]}).brief,'')
})

test('The quote visible when arming an MA can lead into the very next cross even if history is still loading',async()=>{
  let resolve,book=freshBook(9,1)
  const {desk,context,hits}=deskSetup(()=>new Promise(done=>{resolve=done}))
  context.book=()=>book
  const rule=ruleOf('crossUp',5)
  desk.add(rule)
  assert.equal(desk.ticks.size,1)
  assert.equal(desk.state(desk.rules[0]),'核对日线')
  book=freshBook(11,4)
  desk.observe([book])
  assert.equal(hits.length,0)
  resolve(priceHistory)
  await new Promise(r=>setImmediate(r))
  assert.equal(hits.length,1)
  assert.equal(hits[0].hit.price,11)
  assert.equal(hits[0].hit.level,10.2)
  book=freshBook(9,5,{age_s:31})
  desk.change(ruleKey(rule),'on')
  assert.equal(desk.ticks.size,0)
  book=freshBook(11,8)
  desk.observe([book])
  resolve(priceHistory)
  await new Promise(r=>setImmediate(r))
  assert.equal(hits.length,1)
})
test('An invalid future quote at setup cannot block a later real threshold',()=>{
  const {desk,context,hits}=deskSetup()
  context.book=()=>freshBook(9,50,{age_s:-31,flags:['来源时钟超前']})
  desk.add(ruleOf())
  desk.observe([freshBook(11,4)])
  assert.equal(hits.length,1)
})

test('Desktop watch management is available only for an editable list',()=>{
  const bar=(own,edit=false)=>gridBar('分组',6,gridOptions(),'',edit,own)
  assert.match(bar(true),/data-watch-tools aria-expanded="false"/)
  assert.doesNotMatch(bar(false),/data-watch-tools|manage-done/)
  assert.match(bar(true,true),/manage-done"[^>]*>完成/)
  assert.doesNotMatch(bar(true,true),/data-watch-tools/)
  for(const action of ['compareQuotes','batchMatch','gridSettings','refresh']){
    assert.match(bar(false),new RegExp('data-a="'+action+'"'))
  }
})

test('Row alerts keep their symbol, accessible label and enabled state across sorting',()=>{
  const rows=(codes,edit=false)=>gridRows(codes,new Map(),gridOptions(),{
    own:true,names:code=>code==='00700'?'腾讯控股':'<样本>',edit,armed:new Set(['00700'])
  })
  const codes=['600000','00700']
  for(const order of [codes,[...codes].reverse()]){
    const html=rows(order)
    assert.match(html,/data-a="alerts" data-v="00700" class="q-alert armed" aria-label="查看已开启的行情提醒 · 腾讯控股 00700"/)
    assert.match(html,/data-a="alerts" data-v="600000" class="q-alert" aria-label="设置行情提醒 · &lt;样本&gt; 600000"/)
    assert.match(html,/venue-HK">HK 00700/)
    assert.doesNotMatch(html,/<样本>/)
  }
  assert.doesNotMatch(rows(codes,true),/q-alert/)
  assert.match(rows(codes,true),/q-remove/)
})

test('Desktop list heights fit full rows without stretching compact or short lists',()=>{
  for(const [space,preferred,n] of [[439.5,46,10],[390,40,10],[375.8,46,8],[450,49,9]]){
    const h=fitRows(space,preferred)
    assert.ok(h*n<=space&&space-h*n<.2)
    assert.ok(Math.abs(h-preferred)<=3)
  }
  for(const space of [0,40,81,110,NaN,Infinity])assert.equal(fitRows(space,46),46)
})

test('Cumulative return gaps use percentage points without implying an annual comparison',()=>{
  assert.equal(benchmarkGap(.1032),'比沪深 300 高 10.32 个百分点')
  assert.equal(benchmarkGap(-.037),'比沪深 300 低 3.70 个百分点')
  assert.equal(benchmarkGap(0),'与沪深 300 持平')
  assert.equal(benchmarkGap(-.00001),'与沪深 300 相差不足 0.01 个百分点')
  for(const missing of [null,undefined,NaN])assert.equal(benchmarkGap(missing),'')
})

import {assignMember,configuredGroups,defaultSections,sectionKey,sectionRoute,sections,validateSections} from '../web/sections.js'
import {filterQuotes,spread,splitHoldings,universe} from '../web/library.js'
import {statusFor,singleWarnings,tradeCSV,comparisonLines,visibleFills} from '../web/single.js'
import {trackStats,trackColors,trackRange} from '../web/diagnostics.js'

test('回测图单独缩放策略或持有，保持原口径和图例颜色',()=>{
  const strategy={nav:[.9,1.25,.5]},hold={nav:[1,10,5]}
  const original=structuredClone([strategy,hold])
  assert.deepEqual(comparisonLines('双均线',strategy,hold,'return').map(s=>s.name),['双均线','买入持有'])
  const [one]=comparisonLines('双均线',strategy,hold,'drop','hold')
  assert.equal(one.color,trackColors[0])
  assert.equal(one.values.at(-1),-.6)
  const only=comparisonLines('双均线',strategy,hold,'return','strategy')
  assert.equal(only.length,1)
  assert.deepEqual(only[0],{name:'买入持有',values:[0,9,4],color:trackColors[1],dashed:true,drop:false})
  assert.deepEqual([strategy,hold],original)
})

test('回撤图对齐零线，长仓曲线不为亏损超过本金的空白分配完整刻度',()=>{
  const drop=trackRange([0,-.907,-.3],5,true)
  assert.equal(drop.hi,0)
  assert.equal(drop.list.at(-1),0)
  assert.equal(trackRange([0,0],5,true).hi,0)
  const long=trackRange([-.92,75.6],5)
  assert.equal(long.lo,-1)
  assert.ok(long.list.every(v=>v>=-1))
  assert.ok(trackRange([-1.1,1],5).lo<=-1.1)
  assert.ok(trackRange([0,0],5).hi>0)
})

test('优先展示稀疏成交点，手动选择覆盖按宽度计算的密度规则',()=>{
  assert.equal(visibleFills(0,1080,true),false)
  assert.equal(visibleFills(26,1024),true)
  assert.equal(visibleFills(26,400),false)
  assert.equal(visibleFills(916,1200),false)
  assert.equal(visibleFills(916,1200,true),true)
  assert.equal(visibleFills(2,1200,false),false)
})

const desk={
  groups:{存储:[{code:'603986',name:'兆易创新'}],PCB:[{code:'002463',name:'沪电股份'}]},
  symbols:{'603986':'兆易创新'},hkStocks:[{code:'00700',name:'腾讯控股',group:''}],
  benchmarks:[{symbol:'cs931743',name:'设备',funds:[{code:'159516',name:'设备ETF'}]}],
  library:{funds:{'159516':['设备ETF','行业主题','国泰','931743'],'588170':['科创半导体ETF','行业主题','华夏','科创设备'],
    '159995':['芯片ETF','行业主题','华夏','980017'],'510300':['沪深300ETF','宽基','华泰柏瑞','沪深300']}}
}
test('Tab edits and secondary membership never change the original universe or watchlist',()=>{
  const store=storage(),tabs=sections(desk,store),unchanged=JSON.stringify(desk)
  const t=tabs.find(g=>g.id==='memory')
  assert.ok(t.show)
  assignMember(t,'603986',true,desk)
  assert.equal(t.codes,undefined)
  assignMember(t,'603986',false,desk)
  assignMember(t,'159516',true,desk)
  assignMember(t,'159516',true,desk)
  assignMember(t,'00700',true,desk)
  assignMember(t,'920001',true,desk)
  assignMember(t,'930001',true,desk)
  t.name='设备池';t.show=false
  tabs.push({id:'udemo123',name:'我的 ETF',show:true,codes:['588170','159516']})
  store.setItem(sectionKey,JSON.stringify(tabs))
  const after=sections(desk,store)
  assert.deepEqual(after,tabs)
  const groups=configuredGroups(desk,after,true)
  assert.deepEqual(groups['存储'].map(k=>k.code),['159516','00700','920001'])
  assert.deepEqual(configuredGroups(desk,after,false)['存储'].map(k=>k.code),['159516','920001'])
  assert.deepEqual(groups.udemo123.map(r=>r.name),['科创半导体ETF','设备ETF'])
  assert.equal(sectionRoute(after.at(-1)),'live/list/udemo123')
  assert.equal(quickResults('设备池',{},[],after)[0].key,'live/list/memory')
  assert.equal(quickResults('我的 ETF',{},[],after)[0].key,'live/list/udemo123')
  assert.equal(JSON.stringify(desk),unchanged)
  assert.equal(store.content.size,1)
})
test('Bad or ambiguous tab definitions fall back, explicit empty lists stay empty',()=>{
  const tabs=defaultSections(desk)
  assert.ok(tabs.find(r=>r.id==='index'))
  const idx=tabs.find(r=>r.id==='index')
  idx.codes=['cs931743']
  assert.equal(sectionRoute(idx),'live/index/cs931743/day')
  const hk=tabs.find(r=>r.id==='hk')
  hk.codes=[]
  assert.deepEqual(configuredGroups(desk,tabs,true)[hkGroup],[])
  assignMember(hk,'600519',true,desk)
  assert.deepEqual(hk.codes,[])
  for(const [id,patch] of [['hk',{codes:['600519']}],['my',{codes:['603986']}],['memory',{name:'PCB'}],
    ['pcb',{codes:['00700','00700']}],['etf',{codes:[]}],['index',{codes:['sh600519']}],['my',{name:' '}]]){
    const invalid=tabs.map(r=>r.id===id?{...r,...patch}:r)
    assert.throws(()=>validateSections(invalid,desk))
    assert.deepEqual(sections(desk,storage({[sectionKey]:JSON.stringify(invalid)})),defaultSections(desk))
  }
  assert.throws(()=>validateSections(tabs.map(t=>({...t,show:false})),desk))
  assert.deepEqual(sections({...desk,mobile:true},storage({[sectionKey]:JSON.stringify(tabs)})),defaultSections(desk))
})
test('Full library search includes funds without an index mapping and never guesses a parent',()=>{
  const entries=universe(desk,['510300'])
  assert.deepEqual(entries.map(r=>r.code),['159516','588170','159995','510300'])
  assert.equal(entries[0].parent.symbol,'cs931743')
  assert.equal(entries[1].parent,undefined)
  assert.match(entries[1].search,/华夏/)
  assert.equal(lookUp('科创半导体',makeCompanies(desk))[0].code,'588170')
  assert.equal(quickResults('ETF库',{})[0].key,'etf')
  assert.equal(quickResults('行业选股',{})[0].key,'pool/industry')
  assert.equal(quickResults('编辑栏目',{})[0].action,'sections')
})
test('Quote screens use actual prices and exclude missing or invalid ratios',()=>{
  const stocks=new Map([
    ['a',{amount:2e8,pe:18,pb:2.2,turnover:3,asks:[[1.001,50]],bids:[[1,60]]}],
    ['b',{amount:3e8,pe:-3,pb:-1,turnover:8,asks:[[1.02,99]],bids:[[1,45]]}],
    ['c',{amount:1e8,pe:6,pb:3.2,turnover:.4,asks:[null],bids:[[1,12]]}]
  ])
  const ids=['a','b','c','d']
  const pick=(filters,order='',asc=false)=>filterQuotes(ids,stocks,filters,order,asc)
  assert.deepEqual(pick({pe:20,pb:3}),['a'])
  assert.deepEqual(pick({turnover:1},'amount'),['b','a'])
  assert.deepEqual(pick({amount:1},'pe',true),['c','a','b'])
  assert.deepEqual(pick({spread:10}),['a'])
  assert.deepEqual(pick({},'spread',false),['b','a','c','d'])
  assert.equal(spread(stocks.get('c')),null)
  assert.equal(spread({asks:[[1,20]],bids:[[1,50]]}),null)
  assert.ok(Math.abs(spread(stocks.get('a'))-9.995)<.001)
  assert.deepEqual(ids,['a','b','c','d'])
})
test('Cumulative drawdown includes day-one losses, and preview never grants validation',()=>{
  const stats=trackStats([-.05,.1,-.12,.05])
  assert.ok(Math.abs(stats.dd+.2)<1e-12)
  assert.equal(stats.low,2)
  assert.equal(stats.high,1)
  assert.equal(stats.total,.05)
  assert.ok(trackStats([-.1,.02]).dd<-.09)
  const row={passed:true,selected:true}
  assert.equal(statusFor({state:'short'},row),'样本不足')
  assert.equal(statusFor({state:'stale',warning:'日期过旧'},row),'待复核')
  assert.equal(statusFor({state:'ok'},null),'仅模拟')
  assert.equal(statusFor({state:'none'},{selected:false}),'未入围')
  const x={strategy:{closed:1,fills:2,total:.25,withoutBest:-.03,stressedTotal:-.005,drawdown:.33,blocked:1}}
  const warnings=singleWarnings(x).join(' ')
  for(const k of ['平仓','最大单笔','加费','最大回撤','未成交'])assert.ok(warnings.includes(k))
})
test('CSV reports mark-to-market positions without inventing an exit price',()=>{
  const data={market:'hk',code:'00700',model:'sar',start:'2026-01-02',end:'2026-02-02',
    strategy:{trades:[{signal:'2026-01-07',buy:'2026-01-08',buyPrice:475.2,sell:null,sellPrice:null,
      exitSignal:null,reason:'期末持仓',days:16,fees:15.2251,net:.1365412}]}}
  const [head,trade]=tradeCSV(data)
  assert.match(head.at(-2),/港元/)
  assert.equal(head.length,trade.length)
  assert.equal(trade[0],'00700')
  assert.equal(trade[9],null)
  assert.deepEqual(trade.slice(-3),['期末持仓',15.23,13.6541])
})

test('Compare constituents by security code, keep leading zeros and separate one-sided names',()=>{
  const a={'000001':'甲','688101':'乙','603986':'同名'}
  const b={'688101':'乙更名','000001':'甲','301308':'同名'}
  const parts=splitHoldings(a,b)
  assert.deepEqual(parts.both.map(r=>r.code).sort(),['000001','688101'])
  assert.deepEqual(parts.a,[{code:'603986',name:'同名'}])
  assert.deepEqual(parts.b,[{code:'301308',name:'同名'}])
  assert.equal(splitHoldings(a,a).a.length,0)
  assert.equal(splitHoldings({},{}).both.length,0)
})
