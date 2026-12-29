import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as tick} from 'node:timers/promises'
import {S} from '../web/ui.js'
// watchlist.js captures its storage at module load. Isolate even that initial read.
const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
Object.defineProperty(globalThis,'localStorage',{value:undefined,writable:true,configurable:true})
const {renderBlend}=await import('../web/blend.js')
const {settingsView,resultView,valuationNotes,rankCalendar,warnings}=await import('../web/blendview.js')
const {preferences}=await import('../web/storage.js')
if(original)Object.defineProperty(globalThis,'localStorage',original)
else delete globalThis.localStorage

test('the headline compares the chosen index even with a weaker price-only control',()=>{
  const perf=(annual,total)=>({annual,total,drawdown:-.2,trades:1,open:0})
  const summary={...perf(.12,.64),benchmark:perf(.05,.23),start:'2021-01-31',end:'2025-01-31'}
  const result={summary,control:perf(-.02,-.09),fundamental:perf(.13,.7),periods:[],curve:[[summary.start,1,1,1,1,1,1]],region:'cn',
    benchmark:'上证指数',effective:0}
  const long=resultView(result,new Set())
  assert.match(long,/data-mix="report" data-key="close"/)
  const folded=resultView({...result,leading:4},new Set(),'',true)
  assert.match(folded,/前 4 期未达标/)
  assert.match(folded,/展开回测/)
  assert.doesNotMatch(folded,/id="mixChart"|年化收益/)
  assert.match(long,/年化差 · 上证指数/)
  assert.match(long,/\+7\.00<em> 个百分点/)
  assert.match(long,/class="mix-annual">\+13\.00%/)
  summary.start='2024-04-30'
  const recent=resultView(result,new Set())
  assert.match(recent,/累计差 · 上证指数/)
  assert.match(recent,/\+41\.00<em> 个百分点/)
  assert.doesNotMatch(recent,/class="mix-annual"/)
  summary.trades=0
  assert.match(resultView(result,new Set()),/累计差 · 上证指数<\/small><strong>—<\/strong>/)
})

test('converted shares and unresolved delistings remain attributable to their portfolios',()=>{
  const notes=valuationNotes({names:{'300186':'大华农'},conversions:{'300186':{
    books:['2','stress'],day:'2015-11-02',target:'300498',ratio:.807}},writeOffs:{'6':1},writeOffCodes:{'6':['000671']}})
  assert.match(notes[0],/仅量价、加滑点.*大华农.*2015.11.02.*0\.807.*300498/)
  assert.match(notes[1],/仅估值与财务.*000671.*按零估值/)
})

test('cash cancellations show the book, value date and separate payment assumption',()=>{
  const notes=valuationNotes({names:{'00665':'海通国际'},cashExits:{'00665':{
    books:['1','stress'],amount:1.52,day:'2024-01-11',payment:'2024-01-18'}}})
  assert.match(notes[0],/多因子组合、加滑点.*海通国际.*00665.*2024.01.11.*1\.52.*2024.01.18/)
})

const dates=['2021-01-29','2024-01-31','2024-02-29']
const cnKey='gl.blend.v1.cn'
const costs={slots:1,coverage:60,commission:2.5,capital:100000,minimum:5,slip:5}
const defaults={pool:'all',basis:'strict',weights:{pb:1},coverage:60}
const scheme={metrics:{pb:{name:'低 PB',unit:'multiple',group:'估值',low:true}},
  presets:{book:{weights:{pb:1},name:'账面价值'}},defaults}
const series={...scheme,boards:{all:'全部',SH:'沪市主板',SZ:'深市主板'},currency:'元',
  defaults:{...defaults,...costs,board:'all',basis:'available',benchmark:'auto',liquidity:0,pool:'cn'}}
const hk={...scheme,boards:{all:'全部',HK:'主板'},currency:'港元',
  defaults:{...defaults,...costs,board:'all',basis:'disclosed',timing:'recent',lotMode:'dated',liquidity:200,pool:'hk'}}
const info={start:dates[0],end:dates.at(-1),settings:{start:dates[0],...costs},available:{strategies:true},
  symbols:{'600000':'样本'},breadth:{cn:series,hk},
  blend:{...scheme,pools:{all:{codes:['600000','600001'],name:'样本',fixed:true}}}}

// No browser, disk preferences, backtest server or external requests. Exercise
// the real event handlers and cache, without testing layout in the DOM stub.
function fixture(t){
  const state={stamp:'one',calls:[],downloads:[],store:new Map()}
  const handlers={}
  const section=()=>({innerHTML:'',style:{},classList:{add(){},remove(){}}})
  const hosts=Object.fromEntries(['#main','#toast','#mixResults','#mixContent','#mixTools','#mixReport','#mixTools .mix-days'].map(k=>[k,section()]))
  state.hosts=hosts
  const querySelector=q=>hosts[q]||null
  const querySelectorAll=()=>[]
  const root={isConnected:true,querySelector,querySelectorAll,
    addEventListener:(kind,f)=>{handlers[kind]=f}}
  hosts['#main'].replaceChildren=()=>{}
  const globals={document:{querySelector,querySelectorAll,activeElement:{},
    createElement:tag=>tag==='div'?root:tag==='a'?{click(){state.downloads.push(this.download)}}:{},
    head:{append(){}}},
    localStorage:{getItem:k=>state.store.get(k)??null,setItem:(k,v)=>state.store.set(k,v)},
    fetch:async(url,opt)=>{
      const p=opt.body&&JSON.parse(opt.body)
      state.calls.push({url,p})
      const signals=state.signals||dates
      const status={version:2,format:2,ready:true,through:signals.at(-1),end:signals.at(-1),
        signals,benchmarks:{hs300:signals[0]},fetched:state.stamp,total:2,boards:{SH:2}}
      if(state.legacy){status.version=1;delete status.format;delete status.benchmarks}
      const response=data=>({ok:true,json:async()=>data})
      if(url==='/api/fundamentals'||url==='/api/breadth?pool=cn'||url==='/api/breadth?pool=hk')return response(status)
      assert.equal(url,'/api/blend')
      if(p.view==='inputs'){
        await state.inputs
        return response({fetched:state.stamp,inputs:{}})
      }
      if(p.view==='screen')await state.preview
      else if(!p.on&&!p.code)await state.backtest
      const code=p.pool==='hk'?'00700':'600000'
      const visible=signals.filter(d=>d>=p.start&&d<=p.end)
      const day=p.on||visible.at(-1)
      const snapshot={date:day,review:day!==status.through,total:1,n:1,valid:false,required:2,
        rows:[{code,raw:{pb:1},points:{pb:50},rank:1,score:50,missing:{},sources:[]}],
        reasons:{},excluded:[]}
      if(p.code)return response({fetched:state.stamp,detail:{}})
      const market=p.pool==='cn'||p.pool==='hk'
      return response({fetched:state.stamp,preview:p.view==='screen',region:market?p.pool:undefined,
        pool:'样本',basis:p.basis,weights:p.weights,periods:[],
        dates:p.view==='screen'?[day]:visible,snapshot,fixed:!market,
        names:{[code]:state.stamp},benchmark:p.pool==='hk'?'恒生指数':'沪深 300'})
    }}
  const before={...S}
  const prior=Object.fromEntries(Object.keys(globals).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]))
  for(const [key,value] of Object.entries(globals))
    Object.defineProperty(globalThis,key,{value,writable:true,configurable:true})
  Object.assign(S,{info,breadthResults:{}})
  t.after(()=>{
    S.disposePage?.()
    clearTimeout(S.notice)
    for(const k of Object.keys(S))if(!Object.hasOwn(before,k))delete S[k]
    Object.assign(S,before)
    for(const [k,v] of Object.entries(prior))if(v)Object.defineProperty(globalThis,k,v)
      else delete globalThis[k]
  })
  state.save=overrides=>state.store.set(cnKey,JSON.stringify({...series.defaults,start:dates[0],
    end:dates.at(-1),full:false,latest:false,preferred:1,...overrides}))
  state.saved=()=>JSON.parse(state.store.get(cnKey))
  state.open=async(...args)=>{
    await renderBlend(...args)
    await tick()
    assert.doesNotMatch(hosts['#mixResults'].innerHTML,/未能完成本次计算/)
  }
  state.change=(select,value)=>handlers.change({target:{dataset:{select},value}})
  state.click=(mix,key='')=>handlers.click({target:{closest:()=>({dataset:{mix,key},getAttribute:()=>null})}})
  return state
}

test('when a backtest arrives it keeps the live rank table and only replaces its calendar',async t=>{
  const state=fixture(t)
  let release
  state.backtest=new Promise(resolve=>{release=resolve})
  await state.open('cn','600000')
  const host=state.hosts
  assert.match(host['#mixReport'].innerHTML,/正在计算/)
  const initial=host['#mixTools'].innerHTML
  host['#mixContent'].innerHTML='current page and sort'
  release()
  await tick()
  assert.equal(host['#mixContent'].innerHTML,'current page and sort')
  assert.equal(host['#mixTools'].innerHTML,initial)
  assert.equal(host['#mixTools .mix-days'].innerHTML,rankCalendar(dates,dates.at(-1)))
  assert.doesNotMatch(host['#mixReport'].innerHTML,/正在计算/)
})

test('collapsed report retains stock-ranking warnings including Hong Kong data limits',()=>{
  const text=warnings({start:dates[0]},{region:'hk',basis:'revised',leading:9,periods:[]},0,true)
  assert.match(text,/事后修订/)
  assert.match(text,/港股历史名单不完整/)
  assert.doesNotMatch(text,/未达到选股条件/)
})

test('a fixed-sample run saves only the accepted fixed-mix fields',async t=>{
  const state=fixture(t)
  await state.open()
  const raw=JSON.parse(state.store.get('gl.blend.v1'))
  assert.ok(!Object.hasOwn(raw,'full'))
  state.store.set('gl.blend.v1',JSON.stringify({...raw,full:false}))
  const {blend}=preferences(localStorage)
  assert.equal(blend.pool,'all')
  assert.deepEqual(blend.weights,{pb:1})
  assert.ok(!Object.hasOwn(blend,'full'))
})

for(const trigger of ['date','detail','export']){
  test('a new snapshot invalidates the cached result on '+trigger,async t=>{
    const state=fixture(t)
    await state.open('cn')
    assert.equal(S.breadthNames['600000'],'one')
    state.stamp='two'
    if(trigger==='date')state.change('day',dates[0])
    else if(trigger==='detail')state.click('detail','600000')
    else await state.click('csv')
    await tick()
    assert.equal(S.breadthNames['600000'],'two')
    assert.equal(S.breadthResults.cn.value.fetched,'two')
    assert.equal(state.downloads.length,0)
  })
}

test('an export in flight cannot combine the old ranks and a different date range',async t=>{
  const state=fixture(t)
  await state.open('cn')
  let release,ready
  state.inputs=new Promise(resolve=>{release=resolve})
  state.preview=new Promise(resolve=>{ready=resolve})
  const pending=state.click('csv')
  assert.equal(state.calls.at(-1).p.view,'inputs')
  const updated=state.click('span','1')
  assert.equal(state.calls.at(-1).p.start,'2023-02-28')
  release()
  await pending
  ready()
  await updated
  assert.equal(state.downloads.length,0)
})

test('an overlapping restored window only clips the unavailable end',async t=>{
  const state=fixture(t)
  state.save({start:'2023-01-01',end:'2024-03-01'})
  await state.open('cn')
  const {start,end}=state.calls.at(-1).p
  assert.deepEqual([start,end],['2023-01-01',dates.at(-1)])
})

test('a temporarily unavailable date range survives opening the page',async t=>{
  const state=fixture(t)
  const start='2024-03-29',end='2024-04-30'
  state.save({start,end})
  await state.open('cn')
  assert.deepEqual([state.saved().start,state.saved().end],[start,end])
  await state.click('span','1')
  assert.deepEqual([state.saved().start,state.saved().end],['2023-02-28',dates.at(-1)])
})

test('opening a stock from quotes does not erase the saved board',async t=>{
  const state=fixture(t)
  state.save({board:'SZ'})
  await state.open('cn','600000')
  assert.equal(state.calls.at(-1).p.board,'all')
  assert.equal(state.saved().board,'SZ')
  state.change('board','SH')
  await tick()
  assert.equal(state.saved().board,'SH')
})

test('switching markets after a valid preview preserves its parameters',async t=>{
  const state=fixture(t)
  await state.open('cn')
  let release
  state.backtest=new Promise(resolve=>{release=resolve})
  state.change('board','SH')
  await tick()
  assert.equal(state.calls.at(-1).p.board,'SH')
  assert.equal(state.calls.at(-1).p.view,undefined)
  S.disposePage()
  delete state.backtest
  await state.open('hk')
  release()
  await tick()
  assert.equal(S.breadthNames['00700'],'one')
  S.disposePage()
  await state.open('cn')
  assert.equal(state.saved().board,'SH')
  assert.equal(state.calls.at(-1).p.board,'SH')
})

for(const [start,end] of [['2020-01-31','2020-11-30'],['2023-01-01','2024-03-29'],['2024-03-29','2024-04-30']]){
  test('a refreshed archive restores the requested '+start+' to '+end+' without reverting other edits',async t=>{
    const state=fixture(t)
    state.save({start,end,commission:7,slip:9,capital:200000,benchmark:'sh'})
    await state.open('cn')
    state.change('board','SH')
    await tick()
    assert.deepEqual([state.saved().start,state.saved().end],[start,end])
    state.signals=['2019-12-31','2020-01-31','2020-11-30',...dates,'2024-03-29','2024-04-30','2024-05-31']
    state.stamp='two'
    state.click('detail','600000')
    await tick()
    const updated=state.calls.at(-1).p
    assert.equal(S.breadthResults.cn.value.fetched,'two')
    for(const p of [updated,state.saved()]){
      assert.deepEqual([p.start,p.end,p.board,p.commission,p.slip,p.capital,p.benchmark],
        [start,end,'SH',7,9,200000,'sh'])
    }
  })
}

for(const pool of ['cn','hk'])for(const prior of [false,true]){
  test(pool+' v1 limits do not replace v2 '+(prior?'saved choices':'defaults'),async t=>{
    const state=fixture(t),key='gl.blend.v1.'+pool,cn=pool==='cn'
    const chosen=cn?{benchmark:'sh'}:{timing:'exact',lotMode:'dated'}
    const expected={...info.breadth[pool].defaults,...(prior?chosen:{})}
    if(prior)state.store.set(key,JSON.stringify({...expected,start:dates[0],end:dates.at(-1),
      full:true,latest:true,preferred:1}))
    state.legacy=true
    await state.open(pool)
    const old=state.calls.at(-1).p
    const form=settingsView(old,'test',2,{start:dates[0],end:dates.at(-1),version:1})
    assert.doesNotMatch(form,/<select (?![^>]*disabled)[^>]*name="(?:timing|benchmark|lotMode)"/)
    if(cn)assert.notEqual(old.benchmark,'sh')
    else assert.deepEqual([old.timing,old.lotMode],['exact','estimate'])
    state.legacy=false
    state.stamp='two'
    state.click('detail',cn?'600000':'00700')
    await tick()
    assert.equal(S.breadthResults[pool].value.fetched,'two')
    for(const p of [state.calls.at(-1).p,JSON.parse(state.store.get(key))]){
      for(const k of cn?['benchmark','basis']:['timing','lotMode'])assert.equal(p[k],expected[k],k)
    }
  })
}
