import {S,$,$$,api,css,date,drawer,esc,icon,loading,main,name,notify,remember,saveCSV} from './ui.js'
import {personal} from './watchlist.js'
import {watchPlot} from './plots.js'
import {act,advice,chart,controls,detailView,exportRows,groups,resultView,settingsView,sourceView,
  strip,syncView,tabs,tabView,titleView,tools,warnings} from './blendview.js'

const pref='gl.blend.v1'
const costs=['slots','coverage','commission','capital','minimum','slip']
const has=(o,k)=>Object.hasOwn(o,k)
export function customSample(codes,pools){
  const known=new Set(Object.values(pools).flatMap(x=>x.codes))
  return [...new Set(codes)].filter(k=>known.has(k))
}
export function choosePool(p,pool,pools,custom){
  const size=pool==='custom'?custom.length:pools[pool].codes.length
  const slots=Math.min(p.slots,Math.max(1,Math.floor(size/3)))
  return {...p,pool,slots}
}
export function initial(info,stored,custom){
  const {settings,start,end,blend:{defaults,pools,metrics}}=info
  const p={...defaults,start:settings.start,end}
  for(const k of costs)p[k]??=settings[k]
  if(!stored||typeof stored!=='object')return p
  const {weights,basis,pool}=stored
  if(!weights||typeof weights!=='object'||!Object.keys(weights).length||
    !Object.entries(weights).every(([k,v])=>has(metrics,k)&&Number.isInteger(v)&&v>=1&&v<=100)||
    !['strict','lagged','revised'].includes(basis))return p
  Object.assign(p,{weights,basis})
  if(has(pools,pool)||pool==='custom'&&custom.length>1)p.pool=pool
  const oldEnd=stored.latest?end:stored.end
  if([stored.start,oldEnd].every(d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d))&&
      stored.start>=start&&oldEnd<=end&&stored.start<oldEnd){
    p.start=stored.start;p.end=oldEnd
  }
  const size=p.pool==='custom'?custom.length:pools[p.pool].codes.length
  for(const [key,min,max,int] of [['slots',1,Math.min(size-1,30),true],['coverage',0,100,true],
    ['capital',10000,100000000,true],['commission',0,30],['minimum',0,30],['slip',0,100]]){
    const x=stored[key]
    if(Number.isFinite(x)&&x>=min&&x<=max&&(!int||Number.isInteger(x)))p[key]=x
  }
  if(p.slots>=size)p.slots=Math.max(1,Math.floor(size/3))
  return p
}
function readPrefs(){
  try{return JSON.parse(localStorage.getItem(pref))}catch{return null}
}
function groupTab(form,group){
  for(const b of $$('[data-mix="group"]',form))b.classList.toggle('active',b.dataset.key===group)
  for(const list of $$('[data-factor-group]',form))list.hidden=list.dataset.factorGroup!==group
}
function modeTab(form,mode){
  for(const b of $$('[data-mix="mode"]',form))b.classList.toggle('selected',b.dataset.key===mode)
  $('#mixTest',form).hidden=mode!=='test'
  $('#mixFactors',form).hidden=mode==='test'
}
function weightsFor(form){
  return Object.fromEntries($$('[data-weight]:enabled',form).map(input=>[input.dataset.weight,Number(input.value)]))
}
function settingsSummary(form){
  const weights=weightsFor(form),keys=Object.keys(weights)
  for(const b of $$('[data-mix="group"]',form)){
    const group=b.dataset.key
    b.textContent=group+' '+keys.filter(k=>S.info.blend.metrics[k].group===group).length
  }
  const valid=keys.length&&Object.values(weights).every(v=>Number.isInteger(v)&&v>0&&v<=100)
  css($('.mix-weight-summary',form),valid?strip(weights):'请为已选因子填写 1 至 100 的整数')
  css($('#mixAdvice',form),advice(form.elements.basis.value,weights))
  $('button[type="submit"]',form).disabled=!keys.length
}
function adjust(p,mode,size,apply){
  drawer('调整方案',settingsView(p,mode,size),'当前股票池 '+size+' 只 · 应用后重新计算排名和回测')
  const form=$('#mixSettings'),els=form.elements
  groupTab(form,Object.keys(groups)[0])
  settingsSummary(form)
  form.addEventListener('click',e=>{
    const b=e.target.closest('[data-mix]')
    if(!b)return
    const {mix,key}=b.dataset
    if(mix==='mode')modeTab(form,key)
    if(mix==='group')groupTab(form,key)
    if(mix==='equal'){
      for(const input of $$('[data-weight]:enabled',form))input.value=10
      settingsSummary(form)
    }
    if(mix==='range'){
      const {start,end}=S.info
      els.end.value=end
      const d=new Date(end+'T00:00:00Z')
      if(key!=='all')d.setUTCFullYear(d.getUTCFullYear()-Number(key))
      const from=d.toISOString().slice(0,10)
      els.start.value=key==='all'||from<start?start:from
    }
    if(mix==='reset'){
      const defaults=initial(S.info,null,[])
      adjust({...defaults,pool:p.pool,slots:Math.min(defaults.slots,Math.max(1,Math.floor(size/3)))},$('#mixTest',form).hidden?'factors':'test',size,apply)
    }
  })
  form.addEventListener('input',e=>{
    const el=e.target
    if(el.dataset.factor)$('[data-weight]',el.closest('.mix-factor')).disabled=!el.checked
    if(el.closest('#mixFactors'))settingsSummary(form)
  })
  // Reveal the exact tab containing an invalid field before native browser validation.
  form.noValidate=true
  form.addEventListener('submit',e=>{
    e.preventDefault()
    const bad=$('input:invalid',form)
    if(bad){
      const group=bad.closest('[data-factor-group]')?.dataset.factorGroup
      modeTab(form,group?'factors':'test')
      if(group)groupTab(form,group)
      bad.reportValidity()
      return
    }
    if(els.start.value>=els.end.value){
      modeTab(form,'test')
      els.end.setCustomValidity('结束日期须晚于起始日期')
      els.end.reportValidity();els.end.setCustomValidity('')
      return
    }
    const weights=weightsFor(form)
    if(!Object.keys(weights).length)return
    const next={...p,weights,basis:els.basis.value,start:els.start.value,end:els.end.value}
    for(const k of costs)next[k]=Number(els[k].value)
    $('#drawer').close()
    apply(next)
  })
}

export async function renderBlend(focus){
  if(!$('#mixStyle')){
    const style=document.createElement('link')
    style.id='mixStyle';style.rel='stylesheet';style.href='/blend.css'
    document.head.append(style)
  }
  const {pools,presets}=S.info.blend,custom=customSample(personal.codes,pools)
  const root=document.createElement('div'),life=new AbortController(),signal=life.signal
  root.className='invest mix-page'
  main().replaceChildren(root)
  let params=initial(S.info,readPrefs(),custom)
  let request,timer,stopPlot,status={},result,snap,tab='rank',filter='all',query='',hidden=new Set()
  let syncing=false,serial=0
  const present=()=>!signal.aborted&&root.isConnected
  const currentPool=()=>params.pool==='custom'?custom:pools[params.pool].codes
  let preferred=Number(readPrefs()?.preferred)
  if(!Number.isInteger(preferred)||preferred<params.slots||preferred>30)preferred=params.slots
  if(focus&&has(presets,focus)){
    const {basis,weights}=presets[focus]
    params={...params,basis,weights}
  }else if(/^\d{6}$/.test(focus||'')){
    const group=currentPool().includes(focus)?params.pool:Object.keys(pools).find(k=>pools[k].codes.includes(focus))
    if(group){
      if(group!==params.pool)params=choosePool(params,group,pools,custom)
      query=focus
    }else notify('该证券不在本地多因子样本内')
  }
  S.disposePage=()=>{
    life.abort();request?.abort();stopPlot?.();clearTimeout(timer);serial++
  }
  const body=()=>params.pool==='custom'?{...params,codes:custom}:params
  function startRequest(){
    request?.abort();request=new AbortController()
    return ++serial
  }
  function header(){
    stopPlot?.()
    css(root,titleView(params)+controls(params,custom)+'<div id="mixResults" aria-live="polite"></div>')
  }
  function refreshGraph(){
    stopPlot?.()
    stopPlot=watchPlot($('#mixChart',root),(el,w,h)=>chart(el,w,h,result,hidden))
  }
  function rows(){
    css($('#mixContent',root),tabView(result,params,tab,snap,filter,query))
  }
  function renderTab(){
    css($('#mixTools',root),tools(result,tab,snap,filter,query))
    rows()
  }
  function render(){
    const el=$('#mixResults',root)
    css(el,warnings(params,result,personal.codes.length-custom.length)+resultView(result,hidden)+
      '<section class="panel mix-data"><div id="mixTools"></div><div id="mixContent"></div></section>'+
      '<div class="mix-foot">月末收盘选股 · 次日开盘撮合 · 收益已计交易费用 · 历史回测仅供研究</div>')
    refreshGraph()
    renderTab()
  }
  function failure(message){
    const el=$('#mixResults',root)
    css(el,`<section class="panel mix-empty">${icon('info',21)}<div><h3>未能完成本次计算</h3><p>${esc(message)}</p></div>
      ${act('retry','','重试','btn')}${act('default','','默认方案','btn')}</section>`)
  }
  async function calculate(next){
    if(!present())return
    const id=startRequest()
    if(next){
      if(next.pool!==params.pool)query=''
      params=next
      filter='all'
    }
    header()
    if(!status.ready||status.end!==S.info.end){
      css($('#mixResults',root),`<section class="panel mix-onboard"><h2>${status.ready?'日线与财报截止日不同':'准备历史财报'}</h2>
        <p>按需同步 A 股样本的公告日期、主要财务数据和月末市值，压缩缓存上限 3 MB。完成后即可离线选股和回测。</p>
        <div data-sync>${syncView(status)}</div></section>`)
      return
    }
    css($('#mixResults',root),'<section class="panel">'+loading('计算月末排名、组合与对照收益…')+'</section>')
    try{
      const r=await api('blend',body(),request.signal)
      if(!present()||id!==serial)return
      result=r;snap=r.snapshot
      remember(pref,JSON.stringify({...params,preferred,latest:params.end===S.info.end}))
      render()
    }catch(e){
      if(present()&&id===serial)failure(e.message)
    }
  }
  function showDetail(code){
    const row=[...snap.rows,...snap.excluded].find(x=>x.code===code)
    if(!row)return
    drawer(esc(name(code))+' · '+code,detailView(snap,row,result),date(snap.date)+' · '+(snap.review?'月末排名':'收盘试算'))
    $('#drawer .mix-history')?.addEventListener('click',e=>{
      const b=e.target.closest('[data-mix="past"]')
      if(!b||b.disabled)return
      $('#drawer').close()
      selectDay(b.dataset.key,false,code)
    })
  }
  async function selectDay(day,fromTab=false,detail=''){
    if(!result?.dates.includes(day))return
    const id=startRequest()
    const el=$('#mixContent',root),height=el.offsetHeight
    el.style.minHeight=height+'px'
    css(el,loading('读取 '+date(day)+' 选股依据…'))
    try{
      const data=day===result.snapshot.date?result:await api('blend',{...body(),on:day},request.signal)
      if(!present()||id!==serial)return
      if(result.fetched!==data.fetched){
        notify('财报已更新，正在重新计算全部结果')
        return calculate()
      }
      snap=data.snapshot;tab='rank'
      if(fromTab){filter='all';query=''}
      if(detail)filter='all'
      renderTab()
      if(detail)showDetail(detail)
    }catch(e){
      if(present()&&id===serial){renderTab();notify(e.message)}
    }finally{
      if(present()&&id===serial)el.style.minHeight=''
    }
  }
  function syncDisplay(){
    for(const el of $$('.mix-page [data-sync],#drawer [data-sync]'))css(el,syncView(status))
  }
  async function check(start=false,first=false){
    if(!present()||syncing)return
    syncing=true
    clearTimeout(timer)
    if(start){status={...status,running:true,label:'请求同步',progress:0,error:''};syncDisplay()}
    try{
      status=await api('fundamentals',start?{sync:true}:undefined,signal)
      if(!present())return
      syncDisplay()
      if(status.running)timer=setTimeout(()=>check(),900)
      if(!first&&!status.running){
        if(status.error)notify(status.error)
        else{
          notify('财报与市值已就绪')
          if($('#drawer[open] [data-sync]'))$('#drawer').close()
        }
      }
      if(first||!status.running&&status.ready&&status.fetched!==result?.fetched)return calculate()
    }catch(e){
      if(!present())return
      status={...status,error:e.message,running:false}
      syncDisplay()
      if(first)failure(e.message)
      else notify(e.message)
    }finally{syncing=false}
  }
  function source(){
    drawer('数据与口径',sourceView(status),'东方财富 · 本地历史日线 · 组合撮合规则')
    $('[data-sync]',$('#drawer')).addEventListener('click',e=>{
      if(e.target.closest('[data-mix="sync"]'))check(true)
    })
  }
  root.addEventListener('input',e=>{
    if(e.target.hasAttribute('data-mix-search')){query=e.target.value;rows()}
  })
  root.addEventListener('change',e=>{
    const {dataset:{select},value}=e.target
    if(select==='basis')calculate({...params,basis:value})
    if(select==='pool'){
      const next=choosePool({...params,slots:preferred},value,pools,custom)
      if(next.slots!==params.slots)notify('已按样本数量调整为 '+next.slots+' 只，可在区间与费用中修改')
      calculate(next)
    }
    if(select==='preset'&&has(presets,value)){
      calculate({...params,weights:presets[value].weights})
    }
    if(select==='filter'){filter=value;rows()}
    if(select==='day')selectDay(value)
  })
  root.addEventListener('click',e=>{
    const b=e.target.closest('[data-mix]')
    if(!b||b.disabled)return
    const {mix,key}=b.dataset
    if(mix==='adjust')return adjust(params,key,currentPool().length,next=>{
      if(next.slots!==params.slots)preferred=next.slots
      calculate(next)
    })
    if(mix==='source')return source()
    if(mix==='sync')return check(true)
    if(mix==='retry')return check(false,true)
    if(mix==='default'){preferred=S.info.settings.slots;return calculate(initial(S.info,null,custom))}
    if(mix==='legend'){
      const k=Number(key)
      if(hidden.has(k))hidden.delete(k);else hidden.add(k)
      b.setAttribute('aria-pressed',String(!hidden.has(k)))
      refreshGraph()
    }
    if(mix==='tab'){
      startRequest()
      $('#mixContent',root).style.minHeight=''
      tab=key;query='';filter='all';renderTab()
    }
    if(mix==='omitted'||mix==='logs'){
      const next=mix==='logs'?'log':'missing'
      filter=filter===next?'all':next;query='';renderTab()
    }
    if(mix==='month'||mix==='day')selectDay(key,mix==='month')
    if(mix==='detail')showDetail(key)
    if(mix==='curve')saveCSV('多因子-每日净值-'+result.end,exportRows(result,params,'curve'))
    if(mix==='csv'){
      const out=exportRows(result,params,tab,snap,filter,query)
      if(out.length<2)return notify('没有可导出的记录')
      saveCSV('多因子-'+tabs[tab]+'-'+(tab==='rank'?snap.date:result.end),out)
    }
  })
  header()
  css($('#mixResults',root),loading('检查本地数据…'))
  await check(false,true)
}
