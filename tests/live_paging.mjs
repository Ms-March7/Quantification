import test from 'node:test'
import assert from 'node:assert/strict'
import {listLocation,pageLanding,linkedWatch} from '../web/live.js'
import {quotePage} from '../web/sections.js'
import {ordered,ColumnOrder,sideReading,reading} from '../web/watchgrid.js'
import {savedPage} from '../web/layout.js'

const universe=Array.from({length:436},(_,i)=>String(i+1).padStart(6,'0'))
const page=n=>quotePage(universe,'my',null,'',n).visible
const descending={order:'price',asc:false}
const active=()=>true
function rows(path){
  return new URL(path,'http://localhost/').searchParams.get('codes').split(',')
}
function batch(path){
  const books=rows(path).map(k=>({code:'sz'+k,name:'证券'+k,last:Number(k),prev:1}))
  return {books,received:'2026-12-25T15:00:00+08:00',issues:{},indices:[]}
}

test('ordinary deep links keep the relevant watchlist without changing market filters or dedicated actions',()=>{
  const stocks=['00700','603986','159516']
  assert.equal(linkedWatch('#live/quote/603986/day',stocks,'cn'),'#live/603986/day/my')
  assert.equal(linkedWatch('#live/quote/00700/week',stocks,'all'),'#live/00700/week/my')
  assert.equal(linkedWatch('#live/quote/159516/m5',stocks,'all'),'#live/159516/m5/my')
  for(const hash of ['#live/quote/603986/day/study-ma','#live/quote/00700/day','#live/quote/000001/day',
      '#live/quote/603986/other','#live/index/hkHSI/day','#live/list/my/g00000'])
    assert.equal(linkedWatch(hash,stocks,'cn'),hash)
  assert.deepEqual(stocks,['00700','603986','159516'])
})

test('a page and a watch folder both survive the saved-page whitelist',()=>{
  assert.deepEqual(listLocation('p15'),{folder:'',page:15})
  assert.deepEqual(listLocation('gabc123','p15'),{folder:'gabc123',page:15})
  for(const route of ['#live/list/my/p15','#live/list/my/gabc123/p15','#live/list/uabc123/p3'])
    assert.equal(savedPage(route),route)
  for(const malformed of ['p0','p-1','p1.5','pInfinity','p0004','p999999','all',undefined])
    assert.deepEqual(listLocation(malformed),{folder:'',page:1})
  assert.deepEqual(listLocation('gabc123'),{folder:'gabc123',page:1})
})

test('descending price: next from page two lands on the first visible row, then stays on page three',async()=>{
  const calls=[]
  const landing=await pageLanding(page(3),descending,{
    active,request:async path=>{calls.push(rows(path));return batch(path)}
  })
  const shown=ordered(page(3),new Map(landing.packet.books.map(b=>[b.code.slice(2),b])),descending)
  assert.deepEqual(calls.flat(),page(3))
  assert.deepEqual(calls.map(r=>r.length),[48,48,48])
  assert.equal(landing.code,'000432')
  assert.equal(shown.indexOf(landing.code),0)
  assert.equal(shown[1],'000431')
  const previous=await pageLanding(page(2),descending,{backward:true,active,request:batch})
  assert.equal(previous.code,'000145')
})

test('short final pages and ascending orders use the appropriate end of the displayed rows',async()=>{
  const ids=page(4)
  assert.equal(ids.length,4)
  assert.equal((await pageLanding(ids,descending,{active,request:batch})).code,'000436')
  assert.equal((await pageLanding(ids,{order:'price',asc:true},{active,request:batch,backward:true})).code,'000436')
  const noRequest=()=>{throw Error('code and saved order should need no quote prefetch')}
  for(const [order,backward,expected] of [['code',true,'000433'],['code',false,'000436'],['',false,'000433']]){
    const result=await pageLanding(ids,{order,asc:false},{backward,active,request:noRequest})
    assert.equal(result.code,expected)
    assert.equal(result.packet,null)
  }
})

test('the last transport batch can change the selected stock',async()=>{
  let finish
  const request=path=>rows(path)[0]==='000385'?new Promise(resolve=>{finish=()=>resolve(batch(path))}):batch(path)
  let visible=false
  const pending=pageLanding(page(3),descending,{active,request}).then(result=>{visible=true;return result})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(visible,false)
  finish()
  assert.equal((await pending).code,'000432')
})

test('a missing batch stays at the bottom, and an entirely failed request cannot switch pages',async()=>{
  const request=path=>{
    if(rows(path).includes('000432'))throw Error('无报价')
    return batch(path)
  }
  const result=await pageLanding(page(3),descending,{active,request})
  assert.equal(result.code,'000384')
  assert.equal(result.packet.books.length,96)
  assert.equal(Object.keys(result.packet.issues).length,48)
  assert.equal(result.packet.issues.sz000432,'无报价')
  await assert.rejects(pageLanding(page(4),descending,{active,request:()=>{throw Error('服务暂不可用')}}),/服务暂不可用/)
})

test('a newer search or page selection invalidates an older delayed landing',async()=>{
  let release
  const abort=new AbortController()
  const first=pageLanding(page(4),descending,{
    active:()=>!abort.signal.aborted,request:path=>new Promise(resolve=>{release=()=>resolve(batch(path))})
  })
  abort.abort()
  const current=await pageLanding(page(2),descending,{active,request:batch})
  release()
  assert.equal(await first,null)
  assert.equal(current.code,'000288')
})

const noPause=async()=>{}
function stamp(path){
  const packet=batch(path)
  packet.books.forEach(b=>{b.quote_at=packet.received})
  return packet
}
test('global sorting is opt-in, batches at 48, reuses one snapshot and never mutates member order',async()=>{
  const rank=new ColumnOrder(),members=universe.slice(),calls=[]
  assert.deepEqual(rank.attach('my',members),universe)
  const request=path=>{calls.push(rows(path));return stamp(path)}
  await rank.apply(descending,{request,wait:noPause})
  assert.deepEqual(calls.flat(),universe)
  assert.ok(calls.every(x=>x.length<=48))
  assert.deepEqual(rank.counts,[435,1,0])
  assert.deepEqual(rank.attach('my',members),universe.slice().reverse())
  const pages=[1,2,3,4].map(n=>quotePage(rank.rows,'my',null,'',n).visible)
  assert.equal(pages[0].at(-1),'000293')
  assert.equal(pages[1][0],'000292')
  assert.deepEqual(pages.flat(),rank.rows)
  await rank.apply({...descending,asc:true},{request,wait:noPause})
  assert.equal(calls.flat().length,436)
  assert.deepEqual(rank.rows,universe)
  const prior=rank.rows
  await assert.rejects(rank.apply(descending,{request:()=>{throw Error('忙')},force:true}),/保留原顺序/)
  await assert.rejects(rank.apply({order:'pb'},{request}),/没有可用/)
  assert.equal(rank.rows,prior)
  assert.equal(rank.coverage,436)
  assert.deepEqual(members,universe)
  rank.attach('my',members.slice(1))
  assert.equal(rank.rows,null)
  assert.equal(rank.snapshot,null)
  assert.equal(rank.counts,null)
})
test('the latest session is independent in each market and invalid or stale books cannot lead a column',async()=>{
  const rank=new ColumnOrder(),keys=['000001','000002','000003','000004','000005','00700','00981']
  rank.attach('my',keys)
  const request=()=>({received:'2026-12-29T09:31:00+08:00',books:[
    ['sz000001',65,'28'],['sz000002',7,'29'],['sh000003',14,'29'],['sz000004',0,'29'],
    ['sz000005',5,'29'],['hk00700',17,'28'],['hk00981',35,'27'],['sz000006',8,'30']
  ].map(([code,last,d])=>({code,last,prev:7,quote_at:'2026-12-'+d+'T09:30:00+08:00'}))})
  await rank.apply(descending,{request})
  assert.deepEqual(rank.rows,['00700','000002','000005','000001','000003','000004','00981'])
  assert.equal(rank.snapshot.dates,'2026-12-28 / 2026-12-29')
  assert.deepEqual(rank.counts,[1,1,1])
  assert.equal(rank.coverage,3)
  rank.attach('other',keys)
  assert.equal(rank.snapshot,null)
})
test('column changes, cancellation and local sort stop delayed requests without committing partial results',async()=>{
  const rank=new ColumnOrder()
  rank.attach('my',universe)
  const offline=()=>{throw Error('should not fetch')}
  await rank.apply({order:'code',asc:true},{request:offline})
  assert.deepEqual(rank.rows,universe)
  assert.equal(rank.counts,null)
  let release,signal
  const slow=()=>rank.apply(descending,{request:(path,params,s)=>{
    signal=s
    return new Promise(resolve=>{release=()=>resolve(stamp(path))})
  },wait:noPause})
  let task=slow()
  assert.equal(rank.pending.total,436)
  rank.cancel()
  assert.ok(signal.aborted)
  release()
  assert.equal(await task,false)
  assert.equal(rank.sort.order,'code')
  task=slow()
  await rank.apply({order:'name',asc:false},{request:offline,names:k=>k})
  release()
  assert.equal(await task,false)
  assert.equal(rank.rows[0],'000436')
  task=slow()
  rank.attach('my/cn',universe)
  release()
  assert.equal(await task,false)
  assert.equal(rank.sort,null)
  assert.equal(rank.pending,null)
})
test('PB and PE place nonpositive values below positives without relabelling negative net assets as losses',()=>{
  const keys=universe.slice(0,6)
  const books=new Map(keys.map((k,i)=>{
    const x=[-4,0,12,.8,null,3][i]
    return [k,{pe:x,pb:x}]
  }))
  for(const order of ['pb','pe'])for(const asc of [true,false]){
    const ranked=ordered(keys,books,{order,asc})
    assert.deepEqual(ranked.slice(0,3),asc?[keys[3],keys[5],keys[2]]:[keys[2],keys[5],keys[3]])
    assert.equal(ranked.at(-1),keys[4])
  }
  assert.equal(reading(books.get(keys[0]),'pe'),'亏损')
  assert.equal(reading(books.get(keys[0]),'pb'),'-4.00')
})
test('the compact rail keeps units, preserves price precision and promotes rounded unit boundaries',()=>{
  assert.equal(sideReading({amount:80228000},'amount'),'8023万')
  assert.equal(sideReading({amount:99999999},'amount'),'1亿')
  assert.equal(sideReading({shares:19850000000},'shares'),'198.5亿')
  assert.equal(sideReading({float_cap:21536},'float_cap'),'2.15万亿')
  assert.equal(sideReading({volume:1000},'volume'),'10万')
  assert.equal(sideReading({volume:1000,volume_unit:'股'},'volume'),'1000')
  assert.equal(sideReading({quote_at:'2026-12-29T14:56:03+08:00'},'quote_at'),'14:56:03')
  assert.equal(sideReading({},'amount'),'—')
  assert.equal(sideReading(null,'quote_at'),'—')
  assert.equal(sideReading({code:'sh588170',last:1.015},'price'),'1.015')
})
