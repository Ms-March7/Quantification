import {S,$,$$,api,css,date,drawer,esc,icon,loading,main,name,notify,remember,saveCSV} from './ui.js'
import {benchmarkName,config,intro,marketParams,marketSource,rangeStart,restoredRange,startLimit,updateView,wide} from './breadth.js'
import {personal} from './watchlist.js'
import {watchPlot} from './plots.js'
import {act,advice,chart,controls,detailView,exportRows,groups,rankCalendar,resultView,settingsView,sourceView,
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
function readPrefs(key=pref){
  try{return JSON.parse(localStorage.getItem(key))}catch{return null}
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
function adjust(p,mode,size,apply,status={}){
  const spec=config(p)
  const range=spec?{start:status.signals[0],end:status.through,version:status.version}:S.info
  drawer('调整方案',settingsView(p,mode,size,range),'当前股票池 '+size+' 只 · 应用后重新计算排名和回测')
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
      const {start,end}=range
      els.end.value=end
      const floor=spec?startLimit({...p,benchmark:els.benchmark?.value},status):start
      els.start.value=rangeStart(end,floor,key)
    }
    if(mix==='reset'){
      const defaults=spec?marketParams(spec,null,status):initial(S.info,null,[])
      adjust({...defaults,pool:p.pool,slots:Math.min(defaults.slots,Math.max(1,spec?size-1:Math.floor(size/3)))},$('#mixTest',form).hidden?'factors':'test',size,apply,status)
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
    if(spec)next.liquidity=Number(els.liquidity.value)
    if(els.timing)next.timing=els.timing.value
    if(els.lotMode)next.lotMode=els.lotMode.value
    if(els.benchmark){
      next.benchmark=els.benchmark.value
      const floor=startLimit(next,status)
      if(next.end<=floor){
        modeTab(form,'test')
        els.benchmark.setCustomValidity('所选区间早于沪深 300 的历史起点，请改用自动或上证指数')
        els.benchmark.reportValidity();els.benchmark.setCustomValidity('')
        return
      }
      if(next.start<floor){next.start=floor;notify('已从基准可用的 '+date(floor)+' 开始')}
    }
    $('#drawer').close()
    apply(next)
  })
}

export async function renderBlend(focus,target){
  if(!$('#mixStyle')){
    const style=document.createElement('link')
    style.id='mixStyle';style.rel='stylesheet';style.href='/blend.css'
    document.head.append(style)
  }
  const spec=wide(focus)&&S.info.breadth?.[focus]
  const {pools}=S.info.blend,{presets}=spec||S.info.blend,custom=customSample(personal.codes,pools)
  const keyPref=spec?pref+'.'+focus:pref
  const root=document.createElement('div'),life=new AbortController(),signal=life.signal
  root.className='invest mix-page'
  main().replaceChildren(root)
  let params=spec?marketParams(spec,readPrefs(keyPref)):initial(S.info,readPrefs(),custom)
  let request,timer,stopPlot,status={},result,snap,tab='rank',filter='all',query='',hidden=new Set()
  let compact=false
  let syncing=false,serial=0,detailRequest=0,scale='',invalidated=false,lastMismatch=''
  let temporaryBoard=null,savedRange=null,archiveOptions=null
  const present=()=>!signal.aborted&&root.isConnected
  const currentPool=()=>params.pool==='custom'?custom:pools[params.pool].codes
  let preferred=Number(readPrefs(keyPref)?.preferred)
  if(!Number.isInteger(preferred)||preferred<params.slots||preferred>30)preferred=params.slots
  if(spec){
    if((focus==='cn'?/^\d{6}$/:/^\d{5}$/).test(target||'')){
      query=target
      compact=true
      params.board='all'
    }
  }else if(focus&&has(presets,focus)){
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
    if(spec)delete S.breadthNames
  }
  const body=()=>params.pool==='custom'?{...params,codes:custom}:params
  function preferences(calendar){
    const settings={...params,preferred,latest:params.end===(spec?calendar.through:S.info.end)}
    if(spec){
      settings.full=params.start===calendar.signals[0]
      if(temporaryBoard!==null)settings.board=temporaryBoard
      if(savedRange)Object.assign(settings,savedRange)
      if(archiveOptions)Object.assign(settings,archiveOptions)
    }
    return settings
  }
  function keepSettings(){
    remember(keyPref,JSON.stringify(preferences(status)))
  }
  function startRequest(){
    request?.abort();request=new AbortController()
    return ++serial
  }
  function header(){
    stopPlot?.()
    const hide=spec?!status.ready:!S.info.available.strategies
    css(root,titleView(hide?{...params,start:''}:params,status)+(hide?'':controls(params,custom,status))+
      '<div id="mixResults" aria-live="polite"></div>')
  }
  function refreshGraph(){
    stopPlot?.()
    if(!$('#mixChart',root))return
    stopPlot=watchPlot($('#mixChart',root),(el,w,h)=>chart(el,w,h,result,hidden,scale))
  }
  function rows(page=0){
    if(!snap)return
    snap.page=page
    css($('#mixContent',root),tabView(result,params,tab,snap,filter,query))
  }
  function renderTab(page=0){
    css($('#mixTools',root),tools(result,tab,snap,filter,query))
    rows(page)
  }
  function report(){
    const folded=Boolean(compact&&result.region&&result.summary)
    css($('#mixReport',root),warnings(params,result,personal.codes.length-custom.length,folded)+
      resultView(result,hidden,scale,folded))
    refreshGraph()
  }
  function render(){
    css($('#mixResults',root),'<div id="mixReport"></div>'+
      '<section class="panel mix-data"><div id="mixTools"></div><div id="mixContent"></div></section>'+
      '<div class="mix-foot">月末收盘选股 · 次日开盘撮合 · 收益已计交易费用 · 历史回测仅供研究</div>')
    report()
    renderTab()
  }
  // The full study uses the same snapshot. Keep the live search input (including IME
  // composition), the selected rows and the table's scroll position in the DOM.
  function finishPreview(){
    if(query||filter!=='all'||snap.sort||snap.page||document.activeElement?.closest?.('.mix-data'))compact=true
    report()
    for(const b of $$('#mixTools [data-mix="tab"],#mixTools [data-mix="csv"]',root))b.disabled=false
    css($('#mixTools .mix-days',root),rankCalendar(result.dates,snap.date))
    if(snap.review){
      const before=$('#mixContent .scroll',root)
      rows(snap.page)
      if(before)$('#mixContent .scroll',root)?.scroll(before.scrollLeft,before.scrollTop)
    }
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
      scale=''
      if(next.pool!==params.pool)query=''
      if(next.start!==params.start||next.end!==params.end)savedRange=null
      if(archiveOptions&&next.basis!==params.basis)delete archiveOptions.basis
      params=next
      filter='all'
    }
    header()
    if(spec&&!status.ready){
      css($('#mixResults',root),intro(params,status))
      return
    }
    if(!spec&&(!status.ready||status.end!==S.info.end)){
      css($('#mixResults',root),`<section class="panel mix-onboard"><h2>${status.ready?'日线与财报截止日不同':'准备历史财报'}</h2>
        <p>按需同步 A 股样本的公告日期、主要财务数据和月末市值，压缩缓存上限 3 MB。完成后即可离线选股和回测。</p>
        <div data-sync>${syncView(status)}</div></section>`)
      return
    }
    const key=spec?JSON.stringify([status.fetched,body()]):''
    const cached=spec&&S.breadthResults?.[focus]
    const active=cached?.key===key?cached.value:null
    let preview
    if(!active)css($('#mixResults',root),'<section class="panel">'+loading(spec?'读取收盘截面与公告…':'计算月末排名、组合与对照收益…')+'</section>')
    try{
      if(spec&&!active&&tab==='rank'){
        preview=await api('blend',{...body(),view:'screen'},request.signal)
        if(!present()||id!==serial)return
        if(preview.fetched!==status.fetched)return refreshVersion(preview.fetched)
        result=preview;snap=result.snapshot;S.breadthNames=result.names
        keepSettings()
        render()
      }
      const r=active||await api('blend',body(),request.signal)
      if(!present()||id!==serial)return
      if(spec&&r.fetched!==status.fetched)return refreshVersion(r.fetched)
      lastMismatch=''
      const same=preview&&preview.fetched===r.fetched
      // Keep sorting and lazily requested evidence when the backtest arrives.
      const detail=same&&$('#drawer[open] [data-mix-code]')?.dataset.mixCode
      if(same)r.snapshot=snap
      result=r;snap=r.snapshot
      if(detail){
        const dialog=$('#drawer'),scroll=dialog.scrollTop
        showDetail(detail)
        dialog.scrollTop=scroll
      }
      if(spec){
        S.breadthNames=r.names
        S.breadthResults??={}
        S.breadthResults[focus]={key,value:r}
      }
      if(!preview)keepSettings()
      if(same)finishPreview()
      else render()
    }catch(e){
      if(!present()||id!==serial)return
      if(!preview)return failure(e.message)
      css($('.mix-progress',root),esc(e.message)+' '+act('retry','','重试回测','btn'))
    }
  }
  async function exportTable(b){
    const selected=tab,day=snap.date,model=result,view={...snap},keyword=query,scope=filter
    const id=serial,settings=params
    b.disabled=true
    try{
      if(spec&&selected==='rank'){
        const data=await api('blend',{...body(),on:day,view:'inputs'},request.signal)
        if(!present()||id!==serial||result!==model)return
        if(data.fetched!==model.fetched)return refreshVersion(data.fetched)
        const attach=x=>({...x,...data.inputs[x.code]})
        view.rows=view.rows.map(attach);view.excluded=view.excluded.map(attach)
      }
      const out=exportRows(model,settings,selected,view,scope,keyword)
      if(out.length<2)return notify('没有可导出的记录')
      saveCSV('多因子-'+(spec?(focus==='cn'?'全A-':'全港-'):'')+tabs[selected]+'-'+(selected==='rank'?day:model.end),out)
    }catch(e){if(present()&&id===serial)notify(e.message)}
    finally{b.disabled=false}
  }
  async function showDetail(code){
    const row=[...snap.rows,...snap.excluded].find(x=>x.code===code)
    if(!row)return
    const ticket=++detailRequest
    if(spec&&!row.detailsLoaded){
      const id=serial
      try{
        const data=await api('blend',{...body(),on:snap.date,code},request.signal)
        if(!present()||id!==serial||ticket!==detailRequest)return
        if(data.fetched!==result.fetched)return refreshVersion(data.fetched)
        Object.assign(row,data.detail,{detailsLoaded:true})
      }catch(e){
        if(present()&&id===serial&&ticket===detailRequest)notify(e.message)
        return
      }
    }
    drawer(esc(name(code))+' · '+code,detailView(snap,row,result),date(snap.date)+' · '+(snap.review?'月末排名':'收盘试算'))
    $('#drawer .mix-history')?.addEventListener('click',e=>{
      const b=e.target.closest('[data-mix="past"]')
      if(!b||b.disabled)return
      $('#drawer').close()
      selectDay(b.dataset.key,false,code)
    })
  }
  async function selectDay(day,fromTab=false,detail=''){
    if(result?.preview||!result?.dates.includes(day))return
    const id=startRequest()
    const el=$('#mixContent',root),height=el.offsetHeight
    el.style.minHeight=height+'px'
    css(el,loading('读取 '+date(day)+' 选股依据…'))
    try{
      const data=day===result.snapshot.date?result:await api('blend',{...body(),on:day},request.signal)
      if(!present()||id!==serial)return
      if(result.fetched!==data.fetched)return refreshVersion(data.fetched)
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
    for(const el of $$('.mix-page [data-sync],#drawer [data-sync]'))css(el,spec?updateView(status):syncView(status))
  }
  function refreshVersion(stamp){
    // A different tab may have replaced the archive since this page loaded.
    // Read the new calendar before constructing another request or cache key.
    startRequest()
    if(spec)delete S.breadthResults?.[focus]
    const mismatch=JSON.stringify([status.fetched,stamp])
    if(mismatch===lastMismatch)return failure('数据版本不一致，请重新读取最新收盘数据')
    lastMismatch=mismatch
    notify('数据已更新，正在重新读取区间和排名')
    invalidated=true
    return check()
  }
  async function exchange(action,first){
    if(!present()||syncing)return
    syncing=true
    clearTimeout(timer)
    const was=status,reload=invalidated
    invalidated=false
    if(action==='sync'){
      status={...status,running:true,label:'核对交易日历',progress:0,error:''};syncDisplay()
    }
    try{
      status=await api(action?'breadth':'breadth?pool='+focus,action?{pool:focus,action}:undefined,signal)
      if(!present())return
      if(first||status.fetched!==was.fetched){
        const old=first||!was.ready?readPrefs(keyPref):preferences(was)
        params=marketParams(spec,old,status)
        archiveOptions=null
        if(status.version===1){
          // The short archive cannot execute v2 timing, lot or benchmark choices.
          const future=marketParams(spec,old,{...status,version:2})
          archiveOptions=focus==='hk'?{timing:future.timing,lotMode:future.lotMode}:
            {benchmark:future.benchmark,...future.basis==='available'?{basis:future.basis}:{}}
        }
        if((first||!was.ready)&&query&&target===query)temporaryBoard=params.board
        if(temporaryBoard!==null)params.board='all'
        const range=status.ready&&old?.pool===focus&&restoredRange(old,status.signals[0],status.through)
        if(range?.empty||range?.clipped){
          const {start,end,latest,full}=old
          savedRange={start,end,latest,full}
          notify(range.empty?'原区间在本地数据范围之外，暂按可用区间显示，已保留原设置':'原区间超出本地数据，暂按重叠日期显示，已保留原设置')
        }else savedRange=null
      }
      syncDisplay()
      if(first||reload||action==='clear'||status.fetched!==was.fetched){
        if(!first&&$('#drawer[open] [data-sync]'))$('#drawer').close()
        if(!first&&status.ready)notify('收盘数据已更新')
        if(!status.ready||action==='clear'){result=null;snap=null;delete S.breadthNames;delete S.breadthResults?.[focus]}
        if(!first){tab='rank';filter='all'}
        void calculate()
      }else if(was.running&&!status.running&&!status.error){
        notify(status.paused?'已暂停，进度已保留':status.through?'可用收盘数据至 '+date(status.through):'暂无更新')
      }
      if(status.busy&&present())timer=setTimeout(()=>exchange(),3000)
    }catch(e){
      if(!present())return
      status={...was,error:e.message,running:false}
      if(first||reload)failure(e.message)
      else syncDisplay()
    }finally{
      syncing=false
      if(invalidated&&present())void check()
    }
  }
  function marketAction(b){
    const action=b.dataset.mix
    if(action==='clear'){
      const box=b.closest('[data-sync]')
      if(box)css(box,`<div class="mix-sync"><p>清除本市场的历史日线、估值、报表及下载进度？下次需要重新同步。自选和另一市场不受影响。</p>
        ${act('confirmClear','','确认清理','btn')+act('cancelClear','','取消','link')}</div>`)
    }else if(action==='cancelClear')syncDisplay()
    else if(action==='confirmClear')exchange('clear')
    else if(action==='sync'||action==='pause')exchange(action)
  }
  async function check(start=false,first=false){
    if(spec)return exchange(start?'sync':undefined,first)
    if(!present()||syncing)return
    syncing=true
    clearTimeout(timer)
    const reload=invalidated
    invalidated=false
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
      if(first||reload||!status.running&&status.ready&&status.fetched!==result?.fetched)return calculate()
    }catch(e){
      if(!present())return
      status={...status,error:e.message,running:false}
      syncDisplay()
      if(first||reload)failure(e.message)
      else notify(e.message)
    }finally{
      syncing=false
      if(invalidated&&present())void check()
    }
  }
  function source(){
    if(spec){
      drawer('数据与口径',marketSource(params,status),spec.boards.all+' · '+benchmarkName(params,status)+' · '+spec.currency)
      $('#drawer [data-sync]').addEventListener('click',e=>{
        const b=e.target.closest('[data-mix]')
        if(b)marketAction(b)
      })
      return
    }
    drawer('数据与口径',sourceView(status),'东方财富 · 本地历史日线 · 组合撮合规则')
    $('[data-sync]',$('#drawer')).addEventListener('click',e=>{
      if(e.target.closest('[data-mix="sync"]'))check(true)
    })
  }
  const keepRanking=e=>{
    if(result?.preview&&e.target.closest('.mix-data'))compact=true
  }
  root.addEventListener('focusin',keepRanking)
  root.addEventListener('pointerdown',keepRanking)
  root.addEventListener('wheel',keepRanking,{passive:true})
  root.addEventListener('input',e=>{
    if(e.target.hasAttribute('data-mix-search')){query=e.target.value;rows()}
  })
  root.addEventListener('change',e=>{
    const {dataset:{select},value}=e.target
    if(select==='scale'){scale=value;return refreshGraph()}
    if(select==='basis')calculate({...params,basis:value})
    if(select==='timing'&&params.timing)calculate({...params,timing:value})
    if(select==='benchmark'&&params.benchmark){
      const next={...params,benchmark:value}
      const first=startLimit(next,status)
      if(next.end<=first){
        e.target.value=params.benchmark
        return notify('当前结束日期早于沪深 300 起点，请改用自动或上证指数')
      }
      if(next.start<first){next.start=first;notify('已从基准可用的 '+date(first)+' 开始')}
      else if(next.start===startLimit(params,status)&&next.end===status.through)next.start=first
      calculate(next)
    }
    if(select==='board'){query='';temporaryBoard=null;calculate({...params,board:value})}
    if(select==='liquidity'&&focus==='hk'){
      if(value==='edit'){
        e.target.value=String(params.liquidity)
        $('.mix-slots',root).click()
        $('#mixSettings [name="liquidity"]')?.select()
      }else calculate({...params,liquidity:Number(value)})
    }
    if(select==='year'){filter=value;rows()}
    if(select==='page')rows(Number(value))
    if(select==='pool'){
      const next=choosePool({...params,slots:preferred},value,pools,custom)
      if(next.slots!==params.slots)notify('已按样本数量调整为 '+next.slots+' 只，可在区间与费用中修改')
      calculate(next)
    }
    if(select==='preset'&&has(presets,value)){
      calculate({...params,weights:presets[value].weights})
    }
    if(select==='filter'){filter=value;snap.omission='';rows()}
    if(select==='omission'){snap.omission=value;rows();$('[data-select="omission"]',root)?.focus({preventScroll:true})}
    if(select==='day')selectDay(value)
  })
  root.addEventListener('click',e=>{
    const b=e.target.closest('[data-mix]')
    if(!b||b.disabled)return
    const {mix,key}=b.dataset
    if(spec&&['clear','cancelClear','confirmClear','sync','pause'].includes(mix))return marketAction(b)
    if(mix==='span'&&spec){
      savedRange=null
      if(b.getAttribute('aria-pressed')==='true')return
      const end=status.through
      return calculate({...params,start:rangeStart(end,startLimit(params,status),key),end})
    }
    if(mix==='turn')return rows(Number(key))
    if(mix==='sort'){
      const low=(spec||S.info.blend).metrics[key]?.low
      const dir=snap.sort?.key===key?-snap.sort.dir:(key==='rank'||key==='code'||low?1:-1)
      snap.sort={key,dir}
      return rows()
    }
    if(mix==='adjust')return adjust(params,key,spec?status.boards?.[params.board]||status.total:currentPool().length,next=>{
      if(next.slots!==params.slots)preferred=next.slots
      calculate(next)
    },status)
    if(mix==='source')return source()
    if(mix==='sync')return check(true)
    if(mix==='retry')return check(false,true)
    if(mix==='default'){temporaryBoard=null;savedRange=null;preferred=S.info.settings.slots;return calculate(spec?marketParams(spec,null,status):initial(S.info,null,custom))}
    if(mix==='report'){
      compact=key==='close'
      report()
      $('[data-mix="report"]',root)?.focus({preventScroll:true})
      return
    }
    if(mix==='legend'){
      const k=Number(key)
      if(hidden.has(k))hidden.delete(k);else hidden.add(k)
      b.setAttribute('aria-pressed',String(!hidden.has(k)))
      refreshGraph()
    }
    if(mix==='tab'){
      if(result.preview)return
      startRequest()
      $('#mixContent',root).style.minHeight=''
      tab=key;query='';filter='all';renderTab()
    }
    if(mix==='omitted'||mix==='logs'){
      const next=mix==='logs'?'log':'missing'
      filter=filter===next?'all':next;query='';snap.omission='';renderTab()
    }
    if(mix==='coverage'){
      filter=filter===key?'all':key
      $('[data-select="year"]',root).value=filter
      rows()
      $(`[data-mix="coverage"][data-key="${key}"]`,root)?.focus({preventScroll:true})
    }
    if(mix==='toYear'){
      tab='months';filter=key;query='';renderTab()
      $('#mixTools',root).scrollIntoView({block:'nearest'})
    }
    if(mix==='windows')saveCSV('多因子-滚动持有-'+result.end,exportRows(result,params,'windows'))
    if(mix==='yearly')saveCSV('多因子-分年净收益-'+result.end,exportRows(result,params,'yearly'))
    if(mix==='month'||mix==='day')selectDay(key,mix==='month')
    if(mix==='detail')showDetail(key)
    if(mix==='curve')saveCSV('多因子-每日净值-'+result.end,exportRows(result,params,'curve'))
    if(mix==='csv')return exportTable(b)
  })
  header()
  if(!spec&&!S.info.available.strategies){
    css($('#mixResults',root),S.setupNotice)
    return
  }
  css($('#mixResults',root),loading('检查本地数据…'))
  await check(false,true)
  if(target==='source'&&present()&&!$('#drawer').open&&status.ready!==undefined)source()
}
