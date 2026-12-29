import test from 'node:test'
import assert from 'node:assert/strict'
import {getLayout,layoutKey,layoutOf,savedPage,widths} from '../web/layout.js'
import {preferences,restore,restoreView,historyCard,datasetCards} from '../web/storage.js'
import {chartLayouts,profile,profileKey,saveProfile} from '../web/chartprefs.js'
import {chartTarget} from '../web/preferences.js'
import {gridModes,gridOptions,readPoll,pollKey} from '../web/watchgrid.js'
import {initializeWatch,setWatchPreference,watchPreferences} from '../web/live.js'
import {personal} from '../web/watchlist.js'
import {S} from '../web/ui.js'
import {fundMarkKey,readFundMarks,markFund,orderFundMarks} from '../web/stars.js'

class Store{
  constructor(){
    this.content=new Map([['unrelated','preserve'],['gl.future','preserve']])
    this.reads=[]
  }
  getItem(k){this.reads.push(k);return this.content.get(k)??null}
  setItem(k,v){
    if(this.failOnce===k){this.failOnce=null;throw Error('simulated quota failure')}
    this.content.set(k,String(v))
  }
  removeItem(k){this.content.delete(k)}
}
const example=s=>({
  ...preferences(s),watch:['000001','300308'],group:'存储',theme:'dark',period:'m5',
  price:{basis:'qfq',marks:false},charts:{replay:profile('replay',{count:111,panels:[]}),
    day:profile('day',{lengths:[9,11,30],hidden:[11],panels:['volume','kdj','rsi']})},
  plans:[{name:'测试',settings:{model:'cross'}}]
})

test('Desktop refresh defaults are safe, and legacy restore keeps a newer pause preference',()=>{
  const s=new Store(),legacy=preferences(s)
  delete legacy.poll
  for(const raw of [null,'{','false','[]','{"delay":0,"auto":true}','{"delay":"3","auto":true}','{"delay":3,"auto":1}']){
    s.setItem(pollKey,raw)
    assert.deepEqual(readPoll(s),{delay:5,auto:true})
  }
  const next={...legacy,poll:{delay:30,auto:false},theme:'system'}
  restore(s,next)
  assert.deepEqual(preferences(s),next)
  restore(s,legacy)
  assert.deepEqual(preferences(s).poll,next.poll)
  s.failOnce=pollKey
  assert.throws(()=>restore(s,{...next,poll:{delay:10,auto:true}}),/已恢复原设置/)
  assert.deepEqual(preferences(s).poll,next.poll)
})

test('Without a mounted quote table, desktop changes survive a new session and leave personal codes intact',async()=>{
  const s=new Store(),old=[globalThis.localStorage,personal.store,personal.request,S.info]
  globalThis.localStorage=personal.store=s
  S.info={benchmarks:[{group:'主要指数',symbol:'sh000001'}]}
  const requests=[]
  personal.request=async ({action})=>{
    requests.push(action)
    return {revision:'one',codes:['600519','00700']}
  }
  try{
    await initializeWatch()
    setWatchPreference('delay','10')
    setWatchPreference('delay','pause')
    setWatchPreference('delay','1')
    setWatchPreference('mode','value')
    s.setItem('gl.group','港股观察')
    setWatchPreference('market','all')
    setWatchPreference('market','cn')
    assert.equal(s.getItem('gl.group'),'我的自选')
    setWatchPreference('market','all')
    setWatchPreference('compact',true)
    setWatchPreference('showRange',false)
    setWatchPreference('period','week')
    await initializeWatch()
    const p=watchPreferences()
    assert.deepEqual([p.delay,p.auto,p.period,p.indices],[10,false,'week',1])
    assert.deepEqual(p.grid,gridOptions({mode:'value',market:'all',compact:true,showRange:false}))
    assert.deepEqual(preferences(s).grid,p.grid)
    assert.deepEqual(preferences(s).watch,['600519','00700'])
    assert.deepEqual(requests,['watchRead','watchRead'])
    setWatchPreference('delay','3')
    assert.deepEqual(preferences(s).poll,{delay:3,auto:true})
    assert.equal(gridModes(p.grid).custom,undefined)
    assert.equal(gridModes({...p.grid,custom:['pe','pb']}).custom,'自定义')
  }finally{[globalThis.localStorage,personal.store,personal.request,S.info]=old}
})

test('Chart choices map to unique portable layouts and editing another period preserves the active view',()=>{
  const s=new Store(),before=globalThis.localStorage
  globalThis.localStorage=s
  try{
    const changes=[]
    const active={scope:'day',id:'day',cfg:profile('day',{count:98}),view:{total:900},apply:p=>changes.push(p)}
    const here=chartTarget('',active)
    assert.equal(here.cfg.count,98)
    assert.equal(here.view.total,900)
    const week=chartTarget('week',active)
    assert.equal(week.view,null)
    week.apply(saveProfile(week.scope,{count:53,panels:['macd','kdj']},week.fund))
    assert.deepEqual(changes,[])
    assert.equal(chartTarget('week',null).cfg.count,53)
    here.apply({...here.cfg,count:127})
    assert.deepEqual(changes.map(c=>c.count),[127])
    assert.equal(chartTarget('close-index.day',null).cfg.style,'close')
    assert.deepEqual(chartTarget('hk-index.day',null).cfg.panels,['amount'])
    assert.equal(chartTarget('unknown',null).id,'day')
    for(const {id,scope,fund} of chartLayouts){
      assert.equal(profileKey(scope,fund),id)
      saveProfile(scope,{count:90},fund)
    }
    assert.equal(chartLayouts.length,27)
    assert.equal(Object.keys(preferences(s).charts).length,chartLayouts.length)
    const copied=new Store()
    restore(copied,preferences(s))
    assert.deepEqual(preferences(copied),preferences(s))
  }finally{globalThis.localStorage=before}
})

test('Empty profile reads only named app keys and never writes',()=>{
  const s=new Store(),p=preferences(s)
  assert.equal(s.content.size,2)
  assert.ok(!s.reads.includes('gl.future')&&!s.reads.includes('unrelated'))
  assert.deepEqual(p.watch,['600519','000001','300750','000829','510300'])
  assert.deepEqual(p.plans,[])
  assert.deepEqual(p.charts,{})
})
test('Restore switches theme, watchlist, price basis, chart layouts and saved plans',()=>{
  const s=new Store(),p=example(s)
  s.setItem('gl.view.week','{}')
  restore(s,p)
  assert.deepEqual(preferences(s),p)
  assert.ok(!s.content.has('gl.view.week'))
  assert.equal(s.getItem('unrelated'),'preserve')
  assert.equal(s.getItem('gl.future'),'preserve')
})
test('display-only restore never rewrites watchlists, plans, favourites or missing chart layouts',()=>{
  const s=new Store()
  s.setItem('gl.view.week','{}')
  s.setItem('gl.watch','["603986"]')
  markFund('otc/000198','示例货币',true,undefined,s)
  const backup={...example(s),fundMarks:[],sections:[{id:'my',name:'自选',show:true}],indices:['sh000001']}
  const before=new Map(s.content)
  s.reads=[]
  restoreView(s,backup)
  assert.ok(!s.reads.includes('gl.watch')&&!s.reads.includes(fundMarkKey))
  for(const [k,value] of before)assert.equal(s.getItem(k),value)
  const now=preferences(s)
  assert.equal(now.theme,'dark')
  assert.deepEqual(now.plans,[])
  assert.deepEqual(now.sections,backup.sections)
  assert.deepEqual(now.indices,backup.indices)
  assert.deepEqual(now.charts.day,backup.charts.day)
  const retained=new Map(s.content)
  s.failOnce='gl.view.day'
  assert.throws(()=>restoreView(s,{...backup,theme:'light',sections:[]}),/已恢复原设置/)
  assert.deepEqual(s.content,retained)
})
test('data cutoffs show the active generation, never the target of an incomplete sync',()=>{
  const html=datasetCards({cn:{ready:true,external:true,total:900,tapes:812,through:'2026-12-25',
    pendingEnd:'2026-12-29',label:'数据<校验>'},hk:{ready:true,through:'2026-12-24',tapes:211,total:253,traded:193},
    sample:{ready:true,end:'2026-12-24',stocks:100,caps:98}},'2026-12-29')
  assert.match(html,/<b>2026-12-25<\/b>/)
  assert.match(html,/目标 2026-12-29/)
  assert.match(html,/数据&lt;校验&gt;/)
  assert.doesNotMatch(html,/<b>2026-12-29/)
  assert.match(html,/有日线 211 \/ 253 · 当日有效 193/)
  assert.match(html,/与日线日期不同/)
  assert.match(html,/strategies\/blend\/hk\/source/)
  assert.equal(datasetCards(null,''),'')
})
test('Partial storage write is rolled back without clearing other settings',()=>{
  const s=new Store()
  s.setItem('gl.view.week','{}')
  s.setItem('gl.theme','light')
  const before=new Map(s.content)
  s.failOnce='gl.view.day'
  assert.throws(()=>restore(s,example(s)),/已恢复原设置/)
  assert.deepEqual(s.content,before)
})
test('fund share stars keep a separate namespace, move only selected IDs and survive export',()=>{
  const s=new Store(),legacy=example(s)
  markFund('otc/000001','华夏成长',true,undefined,s)
  markFund('lof/161725','白酒 LOF',true,undefined,s)
  markFund('otc/000198','示例货币',true,undefined,s)
  markFund('otc/000001','重复加入',true,undefined,s)
  orderFundMarks(['otc/000198','otc/000001'],s)
  const expected=[['otc/000198','示例货币'],['lof/161725','白酒 LOF'],['otc/000001','华夏成长']]
  assert.deepEqual(readFundMarks(s),expected)
  const copy=preferences(s)
  assert.deepEqual(copy.fundMarks,expected)
  restore(s,legacy)
  assert.deepEqual(preferences(s).fundMarks,expected)
  restore(s,{...copy,fundMarks:[]})
  assert.deepEqual(readFundMarks(s),[])
  restore(s,copy)
  s.failOnce=fundMarkKey
  assert.throws(()=>markFund('otc/000001','华夏成长',false,undefined,s),/未保存/)
  assert.deepEqual(readFundMarks(s),expected)
})

test('Unknown layout names cannot set new browser keys',()=>{
  const s=new Store(),p=example(s)
  p.charts['future']={count:808}
  p.extra='x'
  restore(s,p)
  assert.ok(!s.content.has('extra')&&!s.content.has('gl.view.future'))
  assert.equal(s.getItem('gl.future'),'preserve')
})

test('A backup can move or clear both star lists, while an older backup preserves existing stars',()=>{
  const s=new Store(),values=example(s)
  values.stars={indices:['hkHSI','sh000001'],strategies:['lowvol','cross']}
  values.indices=['sz399001']
  restore(s,values)
  assert.deepEqual(preferences(s),values)
  const older={...values,indices:[]}
  delete older.stars
  restore(s,older)
  assert.deepEqual(preferences(s).stars,values.stars)
  assert.deepEqual(preferences(s).indices,[])
  const before=new Map(s.content)
  s.failOnce='gl.stars.strategies'
  assert.throws(()=>restore(s,{...values,stars:{indices:[],strategies:[]}}),/已恢复原设置/)
  assert.deepEqual(s.content,before)
  restore(s,{...values,stars:{indices:[],strategies:[]}})
  assert.deepEqual(preferences(s).stars,{indices:[],strategies:[]})
})

test('Board layout and group backup round trip, old backups preserve local layout, and route history stays private',()=>{
  const s=new Store(),layout={font:'large',colors:'green',left:270,right:240,resume:true,double:'expand'}
  const values={...example(s),layout,folders:[{id:'g1',name:'观察',codes:['300308']}]}
  s.setItem('gl.lastLocation','#live/quote/603986/day')
  restore(s,values)
  assert.deepEqual(getLayout(s),layout)
  assert.deepEqual(preferences(s),values)
  assert.equal(JSON.stringify(preferences(s)).includes('603986'),false)
  const old={...values}
  delete old.layout;delete old.folders
  restore(s,old)
  assert.deepEqual(getLayout(s),layout)
  assert.deepEqual(preferences(s).folders,values.folders)
  s.setItem(layoutKey,'invalid')
  assert.deepEqual(getLayout(s),layoutOf())
  assert.deepEqual(layoutOf({font:'foo',left:5000,right:5,resume:'yes',colors:null}),layoutOf())
})
test('Layout restores only known app pages and keeps a readable center column',()=>{
  for(const hash of ['#strategies/turtle','#pool/stars','#live/list/my/gabc','#live/601857/week/000001','#live/quote/00700/day','#live/index/hkHSI/day','#pool','#test','#replay/601857/2026-12-25'])
    assert.equal(savedPage(hash),hash)
  for(const hash of ['#live/quote/601857/day/match','#live/quote/601857/day/study-ma','#stop','#settings','https://example.org','#live/list/<img>','#live/../../foo'])
    assert.equal(savedPage(hash),'')
  for(const total of [1040,1200,1440,1920])for(const side of ['left','right'])for(const ix of [true,false]){
    const size=widths(total,13,{left:440,right:380},ix,side)
    assert.ok(size.left>=size.leftMin&&size.right>=size.rightMin)
    assert.ok(total-size.left-size.right-26>=535)
    assert.ok(size.left<=size.leftMax&&size.right<=size.rightMax)
  }
})
test('Maintenance offers a local check before any download, escaped failure detail and an explicit refresh',()=>{
  const h={total:263,done:0,end:'2026-12-25',target:'2026-12-28',sessions:0,phase:'idle',limit:4309255}
  assert.doesNotMatch(historyCard(h,h.end),/historyStart/)
  const rights={asof:'2026-12-25',count:1629,ready:false}
  assert.match(historyCard({...h,rights},h.end),/syncDistributions/)
  assert.doesNotMatch(historyCard({...h,rights,phase:'saving'},h.end),/syncDistributions/)
  assert.doesNotMatch(historyCard({...h,rights:{...rights,running:true}},h.end),/syncDistributions/)
  assert.match(historyCard({...h,rights:{...rights,ready:true}},h.end),/已核对至 2026-12-25/)
  assert.match(historyCard({...h,sessions:1},h.end),/historyStart/)
  assert.match(historyCard({...h,phase:'running'},h.end),/historyCancel/)
  assert.match(historyCard({...h,phase:'done',end:h.target},h.end),/reload/)
  assert.doesNotMatch(historyCard({...h,phase:'failed',message:'<bad>'},h.end),/<bad>/)
})

test('Editable market tabs round trip, older backups preserve them and quota failures revert',()=>{
  const store=new Store()
  const sections=[{id:'umarket',name:'半导体',show:true,codes:['588170','159516']}]
  const a={...example(store),group:'umarket',sections}
  restore(store,a)
  const saved=preferences(store)
  assert.deepEqual(saved.sections,sections)
  assert.equal(saved.group,'umarket')
  const old=example(store)
  delete old.sections
  restore(store,old)
  assert.deepEqual(preferences(store).sections,sections)
  const prior=preferences(store)
  store.failOnce='gl.group'
  assert.throws(()=>restore(store,{...a,sections:[{...sections[0],name:'临时'}]}))
  assert.deepEqual(preferences(store),prior)
})
test('A deleted section cannot leave an invalid active group in a new backup',()=>{
  const store=new Store()
  store.setItem('gl.group','uold123')
  assert.equal(preferences(store).group,'我的自选')
  store.setItem('gl.sections.v1',JSON.stringify([
    {id:'index',name:'市场',show:true},
    {id:'my',name:'自选',show:false},
    {id:'unew123',name:'芯片',show:true,codes:['588170']}
  ]))
  assert.equal(preferences(store).group,'unew123')
})
test('Only allow recognised library and single study paths when resuming the desktop',()=>{
  for(const path of ['#etf','#etf/588170','#etf/159516/peers','#pool/industry','#pool/industry/csH30184/688981',
    '#strategies/one/00700','#test/one/159516/sar/validation','#live/list/uxxx123']){
    assert.equal(savedPage(path),path)
  }
  for(const path of ['#etf/600000','#etf/peers','#etf/159516/unlisted','#pool/industry/../123456','#test/one/159516/sar/validation?x','#test/one/0000'])
    assert.equal(savedPage(path),'')
})

test('backing up factor choices includes no secondary stock list and supports older settings',()=>{
  const store=new Store(),old=example(store)
  const rules={weights:{pe:10,turn20:10},basis:'lagged',pool:'custom',preferred:8,slots:1,latest:true}
  store.setItem('gl.blend.v1',JSON.stringify({...rules,full:false}))
  const copy=preferences(store)
  assert.deepEqual(copy.blend,rules)
  restore(store,old)
  assert.deepEqual(preferences(store).blend,rules)
  store.removeItem('gl.blend.v1')
  restore(store,copy)
  assert.deepEqual(preferences(store).blend,rules)
  assert.equal(savedPage('#strategies/blend/600519'),'#strategies/blend/600519')
  assert.equal(savedPage('#strategies/blend/00700'),'')
})


test('a legacy backup preserves market-specific presets and new backups restore both markets',()=>{
  const store=new Store(),legacy=preferences(store)
  const breadth={cn:{pool:'cn',board:'STAR',weights:{pb:40,mom60:60}},hk:{pool:'hk',board:'GEM',weights:{debt:40,mom60:60}}}
  restore(store,{...legacy,breadth})
  restore(store,legacy)
  assert.deepEqual(preferences(store).breadth,breadth)
  const clean=new Store()
  restore(clean,preferences(store))
  assert.deepEqual(preferences(clean).breadth,breadth)
  assert.equal(clean.getItem('unrelated'),'preserve')
})
