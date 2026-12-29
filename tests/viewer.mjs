import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bindWindow,centered,stepped,windowOf,resized} from '../web/viewport.js'
import {panelAction,profile,loadProfile,saveProfile,canExtend,zoomCount} from '../web/chartprefs.js'
import {descriptions,sources,orderedModels} from '../web/strategies.js'
import {batchChoices} from '../web/studies.js'
import {conclusion,fillRows,rollingSummary,explanation} from '../web/matcher.js'
import {guides,panesFor,overlays,enrich} from '../web/technicals.js'
import {tapeChart,prepareReplay,buildTape,coversHistory,historyRefreshDelay,logPrices,pixelLine,actionMarkers} from '../web/livechart.js'
import {S,categories,family,category,modelOptions} from '../web/ui.js'
import {panelLayout,indicatorValue} from '../web/panels.js'

test('initial zoom never traps a short listing, and every bar can be reached',()=>{
  for(const total of [0,1,2,6,22,99,360,1450]){
    let v=windowOf(total,90)
    if(!total){assert.equal(v.count,0);continue}
    assert.equal(v.count,Math.min(total,90))
    while(v.count>1){
      const prev=v.count
      v=stepped(v,'in')
      assert.ok(v.count<prev&&v.count>0)
    }
    assert.equal(v.end,total)
    assert.equal(stepped(v,'first').start,0)
    for(let i=0;i<total;i++)assert.equal(centered(total,1,i).start,i)
    while(v.count<total){
      const prev=v.count
      v=stepped(v,'out')
      assert.ok(v.count>prev&&v.count<=total)
    }
    assert.deepEqual(stepped(v,'all'),windowOf(total,0))
  }
})

test('zoom follows the pointer, clamps at the edges and supports one-bar view',()=>{
  const v=windowOf(1450,360,300)
  for(const a of [.1,.3,.8,1])for(const n of [1,9,65,97,122,444]){
    const next=resized(v,n,a)
    assert.ok(Math.abs(v.start+v.count*a-next.start-next.count*a)<=.501)
  }
  assert.equal(resized(v,0).count,1)
  assert.equal(resized(v,9999).count,1450)
  assert.deepEqual(windowOf(6,5,20),{total:6,count:5,skip:1,start:0,end:5})
  assert.equal(stepped(stepped(v,'back'),'now').skip,0)
})

test('wheel, drag, pinch and keyboard share a persistent viewport and dispose listeners',()=>{
  const before=[globalThis.requestAnimationFrame,globalThis.cancelAnimationFrame]
  const queue=new Map()
  let i=0
  globalThis.requestAnimationFrame=fn=>{queue.set(++i,fn);return i}
  globalThis.cancelAnimationFrame=id=>queue.delete(id)
  const flush=()=>{for(const [id,fn] of queue){queue.delete(id);fn()}}
  const events={}
  const host={clientWidth:868,classList:{add(){},remove(){}},addEventListener:(key,fn,opts)=>{
    events[key]=fn
    opts.signal.addEventListener('abort',()=>delete events[key])
  },getBoundingClientRect:()=>({left:0,width:868})}
  let v=windowOf(22,90),blocked=false
  const dispatch=(name,p={})=>events[name]({target:{closest(){return null}},preventDefault(){},
    stopImmediatePropagation(){blocked=true},clientX:458,deltaX:0,timeStamp:500,pointerId:1,button:0,...p})
  try{
    const release=bindWindow(host,{get:()=>v,set:next=>{v=next},reset:()=>{v=windowOf(22,0)}})
    dispatch('wheel',{deltaY:-108});flush()
    assert.ok(v.count<22&&v.skip>0)
    dispatch('keydown',{key:'+'});flush()
    assert.ok(v.count<18)
    const last=v.skip
    dispatch('pointerdown');dispatch('pointermove',{clientX:620});flush()
    assert.ok(v.skip>last)
    dispatch('pointerup');blocked=false;dispatch('click',{detail:1})
    assert.equal(blocked,true)
    dispatch('pointerdown',{clientX:228});dispatch('pointerdown',{pointerId:2,clientX:560})
    const n=v.count
    dispatch('pointermove',{pointerId:2,clientX:820});flush()
    assert.ok(v.count<n)
    dispatch('pointerup',{pointerId:2});dispatch('pointerup')
    dispatch('dblclick')
    assert.equal(v.count,22)
    dispatch('wheel',{deltaY:-100});release();flush()
    assert.equal(v.count,22);assert.equal(Object.keys(events).length,0)
  }finally{[globalThis.requestAnimationFrame,globalThis.cancelAnimationFrame]=before}
})

test('layout keys remain independent across periods, funds and replay',()=>{
  const bucket=new Map(),before=globalThis.localStorage
  globalThis.localStorage={setItem:(k,v)=>bucket.set(k,v),getItem:k=>bucket.get(k)}
  try{
    saveProfile('day',{panels:[],lengths:[14,200,14,5,1001,-1],style:'hollow',main:'ema',count:0})
    saveProfile('week',{panels:['macd','rsi','rsi','flow','???'],count:7})
    assert.deepEqual(loadProfile('day').lengths,[5,14,200])
    assert.deepEqual(loadProfile('day').panels,[])
    assert.equal(loadProfile('day').count,0)
    assert.deepEqual(loadProfile('week').panels,['macd','rsi'])
    assert.equal(loadProfile('week').count,7)
    assert.deepEqual(loadProfile('day',true).panels,['volume'])
    assert.deepEqual(loadProfile('replay').panels,['activity','flow'])
    assert.deepEqual(loadProfile('line').panels,['volume'])
    assert.deepEqual(profile('day',null),profile('day',{}))
    assert.equal(profile('month',{main:'__proto__'}).main,'ma')
    assert.equal(bucket.size,2)
  }finally{globalThis.localStorage=before}
})
test('add all panes, swap, reorder, remove to zero, and add back',()=>{
  const options=panesFor('day')
  let panes=[]
  for(let times=0;times<Object.keys(options).length+3;times++)panes=panelAction(panes,'add',0,null,options)
  assert.equal(panes.length,Object.keys(options).length)
  assert.equal(new Set(panes).size,27)
  const [first,second]=panes
  assert.deepEqual(panelAction(panes,'choose',0,second,options),[second,first,...panes.slice(2)])
  assert.deepEqual(panelAction(panes,'down',0,null,options),panelAction(panes,'up',1,null,options))
  while(panes.length)panes=panelAction(panes,'remove',0,null,options)
  assert.deepEqual(panelAction(panes,'add',0,'atr',options),['atr'])
  assert.ok(!Object.hasOwn(panesFor('day',true),'flow'))
  assert.equal(Object.keys(panesFor('line')).length,5)
  assert.equal(panelLayout(400,800,0).B,375)
  const short=panelLayout(299,650,1)
  assert.ok(short.B>=175&&short.stride>90)
  assert.equal(short.B+short.stride,short.F)
})

const sample=n=>Array.from({length:n},(_,i)=>{
  const c=60+10*Math.sin(i/5)
  return {time:new Date(Date.UTC(2021,0,1+i)).toISOString().slice(0,10),o:c-.2,c,h:c+1,l:c-1,v:i*500,a:i*5000}
})
function surface(){
  const svg={querySelector:()=>({})},tip={style:{}}
  return {querySelector:k=>k==='svg'?svg:tip,setAttribute(){},addEventListener(){}}
}
test('render every pane, style and overlay from one candle through 1450',()=>{
  const raw=sample(1450)
  const src={period:'day',date:raw.at(-1).time,rows:raw,code:'sh600001'}
  const data=buildTape(src,null,new Map(raw.map(r=>[r.time,{activity:7,flow:-2,event:'G'}])),[3,6,9,12,24,36,99,200])
  for(const [count,main,style] of [[1,'none','close'],[6,'donchian','hollow'],[22,'boll','solid'],[120,'ma','hollow'],[72,'sar','solid'],[89,'turtle','hollow'],[1450,'ema','solid']]){
    for(const panels of [[],Object.keys(panesFor('day'))]){
      const options={main,style,count,panels,signals:true,lengths:[3,6,9,12,24,36,99,200]}
      const cfg=profile('day',options),host=surface()
      const release=tapeChart(host,838,330+panels.length*124,data,{data:src,cfg,count,period:'day'})
      assert.equal((host.innerHTML.match(/class="subgraph"/g)||[]).length,panels.length)
      assert.doesNotMatch(host.innerHTML,/NaN|Infinity|undefined/)
      if(main==='sar')assert.match(host.innerHTML,/data-series="sar"><circle/)
      release()
    }
  }
  assert.equal(overlays('none').length,0)
  assert.equal(overlays('ema',[7,18])[0][0],'ema7')
})
test('signals retain their own values and historical MA warm-up after zooming',()=>{
  const all=sample(105).map((b,i)=>({...b,d:b.time,volume:b.v,amount:b.a/1e4,macd:i===85?'G':'',factor:1,pressure:-7,activity:2}))
  const series=prepareReplay(all,{adjusted:'qfq',anchor:1,flow:'pressure',model:'macd',cfg:{lengths:[80]}})
  assert.equal(series[85].study.event,'G')
  assert.equal(typeof series[85].macd,'number')
  assert.equal(series[85].study.flow,-7)
  assert.ok(series.slice(-1)[0].ma80)
  assert.equal(all[85].macd,'G')
  assert.equal(enrich([]).length,0)
})
test('classic categories are complete, unique and addressable',()=>{
  const all=Object.values(categories).flatMap(c=>c.keys)
  assert.equal(new Set(all).size,42)
  assert.equal(categories.classic.keys.length,36)
  assert.equal(family('macd'),'trend')
  assert.equal(family('donchian'),'channel')
  assert.equal(family('boll'),'reversal')
  assert.equal(family('trix'),'momentum')
  assert.equal(family('supertrend'),'volatility')
  assert.equal(family('cmf'),'volume')
  assert.equal(family('turtle'),'masters')
  assert.equal(family('multi'),'series')
  assert.equal(family('stochrsi'),'rebound')
  assert.equal(category('reversal'),'factors')
  assert.equal(category('rsi'),'classic')
  assert.equal(category('lowvol'),'factors')
  assert.equal(category(S.params?.model||'confirm'),'pioneer')
})


test('new strategy families have their own readings and replay references',()=>{
  const all=Object.values(categories).flatMap(g=>g.keys)
  assert.deepEqual(Object.keys(descriptions).sort(),all.sort())
  for(const key of all)assert.ok(descriptions[key].every(t=>t.length))
  for(const key of ['turtle','sar','elder','connors','mom63','multi','tsi','kst','williams','stochrsi','bias','streak','reversal']){
    assert.match(sources[key][1],/^https:\/\//)
    assert.ok(sources[key][2].length>12)
  }
  const rows=enrich(Array.from({length:140},(_,i)=>{
    const c=20+Math.sin(i/5)
    return {h:c+.05,l:c-.05,c,v:i+1}
  }))
  const end=rows.at(-1)
  for(const key of ['kama','keltner','chandelier','supertrend','sar','turtle']){
    const labels=overlays(key).map(([field,name])=>[name,end[field]])
    assert.deepEqual(guides(end,key),labels)
    assert.ok(labels.every(([,v])=>Number.isFinite(v)))
    assert.equal(profile('day',{main:key}).main,key)
  }
  assert.ok(!guides(end,'nr7').some(([k])=>k==='复合均线'))
  for(const k of ['aroon','roc','trix','mfi','cmf','force','emv','connors','mom63','multi','tsi','kst','williams','stochrsi','bias','streak']){
    assert.ok(k in panesFor('replay'))
    assert.ok(k in panesFor('day'))
    assert.ok(!(k in panesFor('line')))
    assert.ok(!guides(end,k).some(([k])=>k==='复合均线'))
  }
  for(const k of ['mfi','cmf','force','emv'])assert.ok(!(k in panesFor('day','hk-index')))
})
test('momentum and reversal readouts show natural units without guessing missing history',()=>{
  assert.equal(indicatorValue('multi',1.75),'+1.75%')
  assert.equal(indicatorValue('bias',-6),'-6.00%')
  assert.equal(indicatorValue('streak',3),'3 日')
  assert.equal(indicatorValue('connors',undefined),'—')
  assert.equal(indicatorValue('elder',.4238),'0.424')
})
test('chart model picker preserves every key and selected value under its own family',()=>{
  const items={'':'跟随策略库',...Object.fromEntries([...categories.classic.keys,...categories.pioneer.keys].map(k=>[k,'<'+k+'>']))}
  const html=modelOptions(items,'turtle')
  assert.equal((html.match(/<option /g)||[]).length,39)
  assert.equal((html.match(/<optgroup /g)||[]).length,10)
  assert.equal((html.match(/ selected>/g)||[]).length,1)
  assert.match(html,/<optgroup label="名家方法"><option value="turtle" selected>&lt;turtle&gt;/)
  assert.ok(html.startsWith('<option value=""'))
  assert.ok(!html.includes('value="reversal"'))
})
test('strategy comparison sorts signed drawdowns, keeps ties stable and missing values last',()=>{
  const items=['a','b','c','d']
  const stats={a:{drawdown:-.22,win:.7},b:{drawdown:-.2,win:null},c:{drawdown:-.22,win:.1},d:{drawdown:0,win:.1}}
  assert.deepEqual(orderedModels(items,stats,{key:'drawdown'}),['d','b','a','c'])
  assert.deepEqual(orderedModels(items,stats,{key:'win',ascending:true}),['c','d','a','b'])
  assert.deepEqual(orderedModels(items,stats,{key:'win'}),['a','c','d','b'])
  assert.equal(orderedModels(items,stats,{key:'group'}),items)
  assert.deepEqual(items,['a','b','c','d'])
})
test('strategy matcher shows abstention and stale results without implying an endorsement',()=>{
  const sample={warning:'',candidates:[],picked:[]}
  assert.match(conclusion(sample)[0],/没有策略通过初筛/)
  sample.candidates.push('trix')
  assert.match(conclusion(sample)[0],/暂无策略通过验证/)
  sample.picked.push('trix')
  assert.match(conclusion(sample)[0],/1 套策略通过末段验证/)
  sample.rolling=[{candidates:['trix'],picked:['trix']},{candidates:[],picked:[]},{candidates:['trix'],picked:[]}]
  assert.deepEqual(rollingSummary(sample,'trix'),{selected:2,passed:1,total:3})
  assert.match(conclusion(sample)[1],/两轮/)
  sample.rolling[2].picked=['trix']
  assert.match(conclusion(sample)[1],/1 套/)
  sample.warning='缺日线'
  assert.equal(conclusion(sample)[0],sample.warning)
})
test('entry and exit markers use execution dates and never fabricate a terminal sale',()=>{
  const days=['2025-01-20','2025-01-21','2025-01-22','2025-01-23']
  const candles=days.map(()=>[12,11,13,10,1000,-.02])
  const stat={trades:[{signal:days[0],buy:days[1],sell:days[2]},{signal:days[2],buy:days[3],sell:null}]}
  const rows=fillRows({days,candles},stat)
  assert.deepEqual(rows.map(r=>r.study?.event),[undefined,'G','S','G'])
  assert.equal(rows[1].study.fill,true)
  assert.equal(rows[2].v,1000)
  assert.equal(rows[3].change,-.02)
})


test('model-linked oscillator keeps the same ex-date basis as its rule on raw replay',()=>{
  const source=sample(105).map((b,i)=>{
    const factor=i<61?1:2
    return {...b,d:b.time,factor,c:b.c/factor,l:b.l/factor,h:b.h/factor,o:b.o/factor,ref:b.c/factor,volume:b.v}
  })
  const args={adjusted:'raw',anchor:1,flow:'pressure',model:'trix',cfg:{lengths:[5,10]}}
  const replay=prepareReplay(source,args), adjusted=enrich(sample(105))
  const raw=prepareReplay(source,{...args,model:'keltner'})
  assert.equal(replay[85].c,source[85].c)
  assert.equal(replay[85].trix,adjusted[85].trix)
  assert.equal(replay[85].trixSignal,adjusted[85].trixSignal)
  assert.notEqual(raw[85].trix,replay[85].trix)
  assert.equal(replay[85].macd,raw[85].macd)
})

test('A drawdown-only pass is kept distinct from a return win in both views',()=>{
  const risk={model:'multi',selected:true,passed:true,outcome:'risk',test:{total:.203,drawdown:.1066,closed:5}}
  const d={state:'ok',rows:[risk,{model:'macd',passed:false}],picked:['multi'],candidates:['multi'],hold:{total:.589,drawdown:.3256}}
  assert.match(conclusion(d)[0],/0 套收益领先/)
  assert.match(explanation(d,risk),/收益低 38.6 个百分点，最大回撤少 21.9 个百分点/)
  assert.deepEqual(batchChoices(d,'return'),[])
  assert.deepEqual(batchChoices(d,'risk'),[risk])
  const winner={model:'band',passed:true,outcome:'both'}
  d.rows.push(winner)
  assert.deepEqual(batchChoices(d,'return'),[winner])
  assert.deepEqual(batchChoices(d,'risk'),[risk,winner])
  assert.deepEqual(batchChoices({...d,state:'stale'}),[])
})

test('Long chart requests distinguish a full zoom from an explicit bar count',()=>{
  const v={...windowOf(1600,1550),history:'recent'},full=stepped(v,'out')
  assert.ok(canExtend(v))
  assert.equal(zoomCount(v,full),0)
  assert.equal(zoomCount(v,full,true),0)
  assert.equal(zoomCount(v,full,false,3000),3000)
  assert.equal(zoomCount(v,full,false,1600),1600)
  assert.equal(zoomCount(v,stepped(v,'in')),stepped(v,'in').count)
  assert.equal(zoomCount({...v,history:'all'},full),1600)
  assert.equal(zoomCount(windowOf(1600,90),full,false,3000),1600)
  const first=stepped(windowOf(1600,90),'first')
  const restored=windowOf(4024,first.count,first.skip)
  assert.equal(restored.start,4024-1600)
  assert.ok(stepped(restored,'back').start<restored.start)
})

test('A refresh cannot replace long index history with a short or stale response',()=>{
  const page={history:'recent',historyStart:'2020-05-26',date:'2026-12-25',rows:Array(1600)}
  const full={...page,history:'all',historyStart:'2010-06-01',rows:Array(4024)}
  assert.ok(coversHistory(full,page))
  assert.ok(coversHistory({...full,history:'partial'},page))
  assert.ok(coversHistory({...full,date:'2026-12-28',rows:Array(4025)},full))
  assert.ok(!coversHistory({...page,history:'all'},full))
  assert.ok(!coversHistory({...full,historyStart:page.historyStart},full))
  assert.ok(!coversHistory({...full,rows:page.rows},full))
  assert.ok(!coversHistory({...full,date:'2026-12-24'},full))
  assert.ok(!coversHistory({...full,history:'recent'},full))
})

test('incomplete history backs off while allowing fresh sessions, weekly and HK bars through',()=>{
  const data={history:'partial',extended:true,period:'day',date:'2026-12-29',quoted:'2026-12-29 10:10',code:'sh603986'}
  assert.equal(historyRefreshDelay(data,data.quoted),300000)
  assert.equal(historyRefreshDelay(data,'2026-12-29 10:12'),300000)
  assert.equal(historyRefreshDelay(data,'2026-12-30 09:31'),30000)
  assert.equal(historyRefreshDelay({...data,period:'week'},'2026-12-29 10:12'),30000)
  assert.equal(historyRefreshDelay({...data,code:'hk00700'},'2026-12-29 10:12'),30000)
  assert.equal(historyRefreshDelay({...data,history:'all'},data.quoted),30000)
  assert.equal(historyRefreshDelay(undefined),30000)
})

test('pixel binning preserves extrema, ordering, singleton rows and gaps',()=>{
  const source=[4,1,9,3,null,7,null,5,8,4,3].map(c=>({c}))
  const path=pixelLine(source,'c',i=>i/100,x=>x)
  assert.equal(path,'M0.0 4.00L0.0 1.00L0.0 9.00L0.0 3.00M0.1 7.00h.1M0.1 5.00L0.1 8.00L0.1 3.00')
  assert.equal(pixelLine([{c:null}],'c',()=>1,x=>x),'')
  assert.equal(pixelLine([{c:4},{c:2},{c:6}],'c',i=>i,x=>x),'M0.0 4.00L1.0 2.00L2.0 6.00')
  const dated=[0,1,2,3].map(i=>({events:[{date:'2026-12-2'+i}]}))
  const groups=actionMarkers(dated,i=>65+i*4,58,700)
  assert.equal(groups.length,2)
  assert.equal(groups.flatMap(r=>r.events).length,4)
  assert.ok(groups.every(r=>r.small))
  assert.equal(dated[0].events.length,1)
})
test('the fast default profile keeps the exact selected MA, EMA, price and volume and restores oscillators on demand',()=>{
  const data={period:'day',rows:sample(620),code:'sz000001'}
  const lengths=[5,12,22,60,256]
  const slow=buildTape(data,null,null,lengths)
  const fast=buildTape(data,null,null,lengths,{main:'ma',panels:['volume','amount']})
  for(let i=0;i<slow.length;i++){
    for(const key of ['c','v','a',...lengths.flatMap(n=>['ma'+n,'ema'+n])])assert.equal(fast[i][key],slow[i][key])
  }
  assert.equal(fast.at(-1).macd,undefined)
  const extended=buildTape(data,null,null,lengths,{main:'ma',panels:['volume','macd']})
  assert.equal(extended.at(-1).macd,slow.at(-1).macd)
  assert.deepEqual(data.rows,sample(620))
})
test('logarithmic scales preserve ratios, support flat series and safely fall back for nonpositive values',()=>{
  const a=logPrices(1,100,6,2)
  const distance=(start,end)=>a.position(start)-a.position(end)
  assert.ok(Math.abs(distance(2,4)-distance(20,40))<1e-10)
  assert.ok(a.position(1)<1&&a.position(100)>0)
  assert.ok(logPrices(5,5,4,2).list.every(Number.isFinite))
  for(const invalid of [NaN,0,-1,-Infinity])assert.equal(logPrices(invalid,100,4,2),null)
  assert.ok(profile('day',{logPrice:true}).logPrice)
  assert.ok(!profile('day',{logPrice:'false'}).logPrice)
  assert.ok(!profile('line',{logPrice:true}).logPrice)
  const cfg=profile('day',{logPrice:true,panels:[],main:'none'})
  for(const low of [10,-3]){
    const data={rows:[{time:'2024-01-03',o:12,c:13,h:15,l:low,v:100}],code:'hk00700',basis:'qfq',period:'day'}
    const host=surface()
    let label=''
    const release=tapeChart(host,810,410,data.rows,{data,period:'day',cfg,count:0,onScale:text=>{label=text}})
    assert.match(label,low>0?/对数/:/线性/)
    assert.doesNotMatch(host.innerHTML,/NaN|Infinity|undefined/)
    release()
  }
})
test('A multi-decade index and eight overlays render with full years and finite axes',()=>{
  const raw=sample(8783),src={period:'day',date:raw.at(-1).time,rows:raw,code:'sh000001',index:true}
  const cfg=profile('day',{count:0,lengths:[3,5,10,20,30,60,250,500]},'index')
  const data=buildTape(src,null,null,cfg.lengths)
  const host=surface()
  const release=tapeChart(host,950,510,data,{data:src,cfg,count:0,period:'day'})
  assert.match(host.innerHTML,/2021\.01\.01/)
  assert.ok(host.innerHTML.includes(src.date.replaceAll('-','.')))
  assert.doesNotMatch(host.innerHTML,/NaN|Infinity|undefined/)
  release()
})
