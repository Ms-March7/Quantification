import {S,isFactor,$,$$,api,button,css,date,drawer,empty,esc,icon,loading,main,notify,num,remember,resetTable} from './ui.js'
import {setupStars,showStars,toggleStar} from './starred.js'
import {personal,valid} from './watchlist.js'
import {sectionKey,sections} from './sections.js'
import {initLayout} from './layout.js'
import {showQuickFind} from './quickfind.js'
import {initializeWatch,syncWatch,matchSecurity,activeFolder,starName,renderLive,liveAction,liveChange,addTicker,suggestions,preferredPeriod,matchNames,loadMatchNames,linkedWatch} from './live.js'
import {renderTest,renderTab,renderOrders,redrawEquity,shiftScan} from './dashboard.js'

const pages={funds:['book','基金库'],national:['target','国家队动向'],etf:['funds','ETF 库'],live:['pulse','行情看板'],pool:['filter','预选池'],strategies:['layers','策略库'],test:['chart','策略回测'],replay:['bars','个股复盘'],cases:['book','案例核验']}
const theme=document.documentElement.classList
if(!globalThis.GuanlanMobile)theme.add('desktop')
const systemTheme=window.matchMedia('(prefers-color-scheme: dark)')
function setTheme(mode,save=true){
  if(!['light','dark','system'].includes(mode))return
  S.theme=mode
  const dark=mode==='dark'||mode==='system'&&systemTheme.matches
  theme.toggle('dark',dark)
  const toggle=$('#tools [data-a="theme"]')
  if(toggle)css(toggle,icon(dark?'sun':'moon',19))
  if(save)remember('gl.theme',mode)
}
S.theme=theme.contains('dark')?'dark':'light'
try{setTheme(localStorage.getItem('gl.theme'),false)}catch{}
systemTheme.addEventListener?.('change',()=>{if(S.theme==='system')setTheme('system',false)})
function headers(){
  const primary={live:'行情',...S.info.mobile?{}:{etf:'ETF 库',...S.info.fundCenter?{funds:'基金库'}:{}},pool:'预选池',strategies:'策略库',test:'回测'}
  const current=S.page==='national'?'strategies':S.page
  if(!S.info.mobile&&!Object.hasOwn(primary,current))primary[current]=pages[current][1]
  css($('#nav'),Object.entries(primary).map(([key,label])=>`<button data-a="page" data-v="${key}" class="${current===key?'active':''}" ${current===key?'aria-current="page"':''}>${icon(pages[key][0],19)}${label}</button>`).join(''))
  const starred=S.info.mobile?'':button('starred','',icon('star',17)+'<span>已标星</span>','star-hub','已标星 · 查看与排序')
  const find=S.info.mobile?'':button('quickFind','',icon('search',16)+'<span>全局搜索</span><kbd>Ctrl K</kbd>','find-open','搜索证券、基金、指数、策略或功能 · Ctrl K 或 /')
  const settings=S.info.mobile?'':button('preferences','',icon('gear',17)+'<span>设置</span>','settings-open','设置 · Ctrl + ,')
  css($('#tools'),find+starred+button('theme','',icon(theme.contains('dark')?'sun':'moon',19),'iconbtn','切换明暗主题')+
    settings+button('more','',icon('menu',20),'iconbtn more-btn','更多功能'))
  const sub=S.page==='strategies'&&({flow:'主力资金流向',seats:'游资观察'})[location.hash.split('/')[1]]
  const historyPage=S.page==='national'&&location.hash.split('/')[1]==='history'
  document.title=(historyPage?'ETF 资金历史':sub||pages[S.page][1])+' · 观澜'
  document.body.dataset.page=S.page
}
export function more(){
  const item=(action,key,pic,title,desc)=>button(action,key,icon(pic,20)+'<span><b>'+title+'</b><small>'+desc+'</small></span>'+icon('right',16),'menu-line')
  drawer('更多',`<div class="drawer-body app-menu">
    ${S.info.blend?item('page','strategies/blend','layers','多因子选股',S.info.breadth?'全 A、全港与样本回测':'估值、财务、量价与组合回测'):''}
    ${S.info.volumeFactors?item('page','strategies/factors','bars','量价因子','月末分组、预测力和股票排名'):''}
    ${item('page','replay','bars','个股复盘','按日期查看历史信号和 K 线')}
    ${item('page','cases','book','案例核验','逐条比较公开记录和模型输出')}
    ${S.info.mobile?'':item('alerts','','bell','行情提醒','价格、涨跌幅与均线穿越')}
    ${S.info.mobile?'':item('folders','','folder','自选分组','新建分组、选择成员或调整自选顺序')}
    ${item('planList','','bookmark','我的策略','查看本地方案或导入参数')}
    ${S.info.mobile?'':item('preferences','','gear','设置','外观、刷新、行情列、K 线与副图')}
    ${S.info.mobile?'':item('storage','','database','本地管理','数据校验、设置备份和缓存')}
    ${item('about','','info','方法与数据','行情来源、指标与回测说明')}
    ${S.info.mobile?`<div class="local-note">${icon('database',15)}<span>内置日线至 ${S.info.end}</span></div>`:
     `<div class="local-note">${icon('database',15)}<span>项目文件 ${num(S.info.storage.bytes/1048576,2)} MiB</span>
    ${button('stop','','停止服务','link')}</div>`}
    </div>`,'观澜 · 本地研究版')
}
function showError(e){
  main().innerHTML=`<section class="loading"><h2>暂时不能显示本页</h2><p>${esc(e.message)}</p>${button('reload','','重新加载','btn')}</section>`
}
function clear(){
  S.disposePage?.();S.disposePage=S.refreshLibrary=S.refreshSingle=S.refreshPoolStars=S.refreshFundStars=null
  S.stopViewer?.();S.stopPlot?.();S.stopLive?.();S.stopViewer=S.stopPlot=S.stopLive=null
  S.epoch=(S.epoch||0)+1
}
export async function ensureEvidence(){
  if(!S.evidence){
    S.evidenceReq??=api('evidence').finally(()=>S.evidenceReq=null)
    S.evidence=await S.evidenceReq
  }
}
function comparison(){
  if(S.compare||S.compareReq)return S.compareReq
  const target=S.params
  return S.compareReq=api('compare',target).then(result=>{
    if(S.params!==target)return
    S.compare=result
    if(S.page==='test'&&$('#tabbody')&&['event','compare'].includes(S.tab))renderTab()
  }).catch(e=>{
    if(S.params===target&&S.page==='test'&&$('#tabbody')&&['event','compare'].includes(S.tab))css($('#tabbody'),empty(e.message))
  }).finally(()=>{if(S.params===target)S.compareReq=null})
}
async function paint(){
  clear();headers()
  const epoch=S.epoch
  main().setAttribute('aria-busy','true')
  try{
    if(S.page==='live'){renderLive();return}
    if(!S.info.mobile){
      const [,route,code,model,window]=location.hash.split('/')
      if(S.page==='funds'&&!S.info.fundCenter||
          S.page==='strategies'&&(route==='flow'&&!S.info.capitalFlow||route==='seats'&&!S.info.seatWatch)||
          (S.page==='national'||S.page==='test'&&route==='rotation')&&!S.info.allocations||
          S.page==='strategies'&&route==='blend'&&!S.info.blend||
          S.page==='strategies'&&route==='factors'&&!S.info.volumeFactors){
        main().innerHTML='<section class="panel fresh-setup"><h2>当前服务仍是旧版</h2><p>双击「启动研究台」即可另开新版，当前回测会保留。如需关闭旧服务，请先导出回测。</p>'+
          button('stop','','停止旧服务','btn')+button('page','live','返回行情','link')+'</section>'
        return
      }
      if(S.page==='funds'){
        const view=await import('./fundroom.js')
        if(epoch===S.epoch)await view.renderFunds(route,code,go)
        return
      }
      if(S.page==='strategies'&&route==='flow'){
        const view=await import('./capital.js')
        if(epoch===S.epoch)await view.renderCapital(code,go,model)
        return
      }
      if(S.page==='strategies'&&route==='seats'){
        const view=await import('./seats.js')
        if(epoch===S.epoch)await view.renderSeats(code,go)
        return
      }
      if(S.page==='strategies'&&route==='blend'){
        if(!S.info.available.strategies&&!S.info.breadth){main().innerHTML=S.setupNotice;return}
        const mod=await import('./blend.js')
        if(epoch===S.epoch)await mod.renderBlend(code,model)
        return
      }
      if(S.page==='strategies'&&route==='factors'){
        if(!S.info.available.strategies){main().innerHTML=S.setupNotice;return}
        const lab=await import('./factorlab.js')
        if(epoch===S.epoch)await lab.renderFactorLab(code,rerun)
        return
      }
      if(S.page==='national'){
        const monitor=await import('./national.js')
        if(epoch===S.epoch)await monitor.renderNational(route,code,model,window)
        return
      }
      if(S.page==='test'&&route==='rotation'){
        const allocation=await import('./rotation.js')
        if(epoch===S.epoch)await allocation.renderRotation(code,model)
        return
      }
      if(S.page==='etf'||S.page==='pool'&&route==='industry'){
        const lib=await import('./library.js')
        if(epoch===S.epoch)await lib.renderLibrary(S.page==='etf'?route:code,go)
        return
      }
      if((S.page==='strategies'||S.page==='test')&&route==='one'){
        const page=await import('./single.js')
        if(epoch===S.epoch)await page.renderSingle(code,model,window,go)
        return
      }
    }
    if(S.page==='strategies'){
      const lab=await import('./strategies.js')
      if(epoch===S.epoch)await lab.renderLab()
      return
    }
    if(S.info.available?.[S.page]===false){
      if(S.page==='pool'){
        const module=await import('./pool.js')
        if(epoch===S.epoch)module.renderPool()
      }else main().innerHTML=(!S.info.mobile&&S.page==='test'?button('oneAsset','test',icon('target',16)+'单只证券回测','btn primary'):'')+S.setupNotice
      return
    }
    if(S.page==='pool'){
      main().innerHTML=loading('核对观察池收盘数据…')
      const module=await import('./pool.js')
      S.poolReq??=api('pool').catch(e=>{S.poolReq=null;throw e})
      S.pool=await S.poolReq
      if(epoch===S.epoch)module.renderPool()
      return
    }
    if(S.page==='test'){
      if(!S.data){
        main().innerHTML=`<section class="panel loading"><i class="spinner"></i><h2>正在计算组合净值</h2><p>从本地载入 150 只股票，按交易日撮合。首次约需数秒。</p></section>`
        const cfg=S.params
        S.runReq??=api('run',cfg).finally(()=>S.runReq=null)
        const result=await S.runReq
        if(cfg!==S.params)return
        S.data=result
      }
      if(epoch!==S.epoch)return
      renderTest()
      if(['event','compare'].includes(S.tab))comparison()
      return
    }
    main().innerHTML=loading('载入日线和证据…')
    const [cases]=await Promise.all([import('./cases.js'),ensureEvidence()])
    if(epoch!==S.epoch)return
    if(S.page==='cases')cases.renderCases()
    else await cases.renderReplay(epoch)
  }catch(e){if(epoch===S.epoch)showError(e)}
  finally{if(epoch===S.epoch)main().setAttribute('aria-busy','false')}
}
function navigate(event){
  $('#quickFind')?.close()
  if(!S.info.mobile&&(!S.epoch||S.page!=='live')&&!history.state?.stockList){
    const watch=linkedWatch(location.hash)
    if(watch!==location.hash)history.replaceState(history.state,'',watch)
  }
  const [tab,code,day]=location.hash.slice(1).split('/')
  const tools={settings:'preferences',storage:'storage',compare:'compareQuotes',batch:'batchMatch',folders:'folders',alerts:'alerts'}
  if(Object.hasOwn(tools,tab)&&!S.info.mobile){
    const previous=event?.oldURL&&new URL(event.oldURL).hash
    history.replaceState(null,'',previous||'#live')
    if(!S.epoch)navigate()
    handle(tools[tab],['settings','compare','alerts'].includes(tab)?code:'').catch(e=>notify(e.message))
    return
  }
  const page=Object.hasOwn(pages,tab)&&(!S.info.mobile||!['etf','national','funds'].includes(tab))?tab:'live'
  if($('#drawer').open)$('#drawer').close()
  if(page==='replay'&&S.info.symbols[code]&&code!=='hs300'){
    S.code=code;S.date=/^\d{4}-\d{2}-\d{2}$/.test(day||'')?day:S.info.end
    if(S.trade&&S.trade.code!==code)S.trade=null
  }
  if(S.page!==page){resetTable();window.scrollTo({top:0,behavior:'instant'})}
  S.page=page
  paint()
}
function go(tab){
  if(location.hash==='#'+tab)navigate()
  else location.hash=tab
}
function openStock(k,d,trade=null){
  S.trade=trade;S.code=k;S.date=d
  go('replay/'+k+'/'+d)
}
async function rerun(config,forceTest=false){
  const epoch=S.epoch, ticket=Symbol()
  S.runTicket=ticket
  const apply=$('#runTest')||$('[data-a="labRun"]')||$('#factorRun')
  const original=apply?.innerHTML
  if(apply){apply.disabled=true;apply.textContent='计算中…'}
  try{
    const data=await api('run',config)
    if(S.epoch!==epoch||S.runTicket!==ticket)return
    S.data=data;S.params=data.settings;S.trade=null
    if(!isFactor(S.params.model))S.lastStudy=S.params
    S.scenario=isFactor(S.params.model)?'models':'filters'
    if(isFactor(S.params.model)&&S.tab==='event')S.tab='trades'
    S.lab={...S.params};S.labPins=[S.params.model,...(S.labPins||[]).filter(k=>k!==S.params.model)].slice(0,3)
    S.compare=null;S.compareReq=null;S.scan=null;S.scanDate='';S.zoom=0;resetTable()
    if($('#drawer').open)$('#drawer').close()
    if(S.page==='test'&&location.hash.startsWith('#test/one/'))go('test')
    else if(S.page==='test'){await paint();window.scrollTo({top:0,behavior:'instant'})}
    else if(!forceTest&&['replay','cases'].includes(S.page))await paint()
    else go('test')
    notify('回测已更新')
  }catch(e){
    if(S.epoch!==epoch||S.runTicket!==ticket)return
    if(apply){apply.disabled=false;apply.innerHTML=original}
    if($('#formError'))$('#formError').textContent=e.message
    else notify(e.message)
  }
}
export async function quickFind(initial=''){
  if(!S.info||S.info.mobile||$('.panel.expanded'))return
  const funds=S.info.fundCenter?await import('./fundroom.js').catch(()=>null):null
  showQuickFind({
    funds,preferFunds:S.page==='funds',
    models:S.info.models,allocations:S.info.allocations,tabs:sections(S.info),search:q=>matchNames(q,true),load:loadMatchNames,
    choose:(action,key)=>{
      if(action==='route')return go(key)
      if(action==='preferences')return handle(action,key)
      if(action==='replay')return handle('page','replay')
      if(['openIndex','openResult'].includes(action)){
        if(S.page==='live')return liveAction(action,key)
        return go('live/'+(action==='openIndex'?'index/'+key+'/day':'quote/'+key+'/'+preferredPeriod()))
      }
      return handle(action,'')
    }
  },initial)
}
async function handle(a,v,b){
  if(a==='quickFind')return quickFind()
  if(a==='alerts'&&!S.info.mobile)return (await import('./alertpanel.js')).showAlerts(v)
  if(['compareQuotes','batchMatch','resumeBatch'].includes(a)&&!S.info.mobile){
    const studies=await import('./studies.js')
    if(a==='compareQuotes')return studies.showComparison(v)
    studies.showBatch(a==='resumeBatch')
    return
  }
  if(a==='folders'&&!S.info.mobile)return (await import('./folders.js')).showFolders(v)
  if(a==='preferences'&&!S.info.mobile){
    const epoch=S.epoch
    const {showPreferences}=await import('./preferences.js')
    if(S.epoch===epoch)showPreferences(v,setTheme)
    return
  }
  if(a==='setup'){drawer('使用本地日线',S.setupNotice);return}
  if(a==='copySetup'){
    const command=b.closest('.setup-command').querySelector('code')
    try{await navigator.clipboard.writeText(command.textContent);b.textContent='已复制'}
    catch{
      const range=document.createRange()
      range.selectNodeContents(command)
      const selection=window.getSelection()
      selection.removeAllRanges();selection.addRange(range)
      b.textContent='请按 Ctrl C'
    }
    return
  }
  if(a==='memberSections'&&!S.info.mobile)return (await import('./sections.js')).chooseSections(v,starName(v)||v,go)
  if(a==='sections'&&!S.info.mobile)return (await import('./sections.js')).editSections(v,go)
  if(a==='volumeProfile'&&S.info.volumeFactors&&valid(v)){
    const epoch=S.epoch
    const view=await import('./volume.js')
    if(epoch===S.epoch)return view.showVolume(v,starName(v)||S.info.symbols[v]||v)
    return
  }
  if(a==='portfolioChecks')return (await import('./diagnostics.js')).showChecks()
  if(a==='oneAsset'&&!S.info.mobile){
    const code=S.assetCode||S.libraryETF||personal.codes[0]||'159516'
    const model=S.assetModel||(!isFactor(S.lab?.model)&&S.lab?.model)||'cross'
    return go(v+'/one/'+code+'/'+model)
  }
  if(a==='starred')return showStars(v)
  if(['indexStar','strategyStar','watchStar','fundStar'].includes(a)||a==='saveResult'&&!activeFolder()&&personal.codes.includes(v))
    return toggleStar(a,v)
  if(a==='more'){more();return}
  if(a==='storage')return (await import('./storage.js')).storageAction(v,b)
  if(a==='page'){
    if($('#drawer').open)$('#drawer').close()
    if(!S.info.mobile&&b?.closest('#nav')){
      const focus=S.page==='live'?matchSecurity()?.code:
        ['etf','national'].includes(S.page)||location.hash.startsWith('#pool/industry')||location.hash.includes('/one/')?S.assetCode:null
      if(v==='etf'&&S.info.library?.funds[focus])return go('etf/'+focus)
      if(v==='test'&&valid(focus)){
        const model=S.assetCode===focus?S.assetModel:null
        return go(v+'/one/'+focus+(model?'/'+model:''))
      }
    }
    if(v==='replay'){S.trade=null;go('replay/'+S.code+'/'+S.date)}
    else go(v)
    return
  }
  if(a==='switchLab'){
    S.lab={...S.params};S.labPins=[S.params.model,...(S.labPins||['band']).filter(k=>k!==S.params.model)].slice(0,3)
    go('strategies');return
  }
  if(a==='matchRow'&&!S.info.mobile)return (await import('./matcher.js')).showMatcher({code:v,name:starName(v)||v})
  if(a.startsWith('match')&&!S.info.mobile)return (await import('./matcher.js')).matchAction(a,v)
  if(a.startsWith('plan'))return (await import('./presets.js')).planAction(a,v,rerun,go)
  if(a.startsWith('lab'))return (await import('./strategies.js')).labAction(a,v,rerun)
  if(a==='reload'){location.reload();return}
  if(a==='theme')return setTheme(theme.contains('dark')?'light':'dark')
  if(a==='close'){$('#drawer').close();return}
  if(['about','export','settings','csv','defaults','dates','stop','stopYes','quick'].includes(a)){
    if(a==='csv'&&v==='variants'&&!S.compare&&!S.info.mobile){
      const config=S.params,note=b.querySelector('small'),desc=note.textContent
      b.disabled=true;note.textContent='首次计算约需几十秒，完成后自动下载…'
      try{await comparison()}finally{b.disabled=false;note.textContent=desc}
      if(!b.closest('dialog[open]')||!b.isConnected||S.params!==config)return
      if(!S.compare)return notify('对照实验尚未完成，请重试')
    }
    return (await import('./settings.js')).settingsAction(a,v,rerun)
  }
  if(a==='stock'){const [code,day]=v.split(':');openStock(code,day);return}
  if(a==='trade'){
    const [type,i]=v.split(':'),trade=S.data[type][+i]
    openStock(trade.code,trade.signal,trade);return
  }
  if(a==='next'||a==='prev'){
    S.tablePage+=a==='next'?1:-1
    if(S.page==='test')renderTab()
    else (await import('./cases.js')).caseList()
    return
  }
  if(S.page==='pool')return (await import('./pool.js')).poolAction(a,v,go)
  if(S.page==='live')return liveAction(a,v)
  if(S.page==='test'){
    switch(a){
      case 'legend':
        if(v==='nav'&&S.shown.nav&&!S.shown.bench&&!S.shown.equal){notify('至少保留一条曲线');break}
        S.shown[v]=!S.shown[v]
        if(!Object.values(S.shown).some(Boolean))S.shown.nav=true
        redrawEquity();break
      case 'zoom':S.zoom=+v;redrawEquity();break
      case 'tab':
        if(v==='compare'&&isFactor(S.params.model)&&b.closest('.funnel'))S.scenario='stress'
        S.tab=v;resetTable();S.sort=v==='open'?'entry':'exit';renderTab()
        if(['event','compare'].includes(v))comparison()
        if(!b.closest('#details'))$('#details').scrollIntoView({block:'start'})
        break
      case 'sort':
        S.ascending=S.sort===v?!S.ascending:false;S.sort=v;S.tablePage=0;renderOrders();break
      case 'scenario':S.scenario=v;renderTab();break
      case 'applyVariant':await rerun(S.compare.variants[+v].settings);break
      case 'scanPrev':case 'scanNext':shiftScan(a==='scanNext'?1:-1);break
    }
  }else return (await import('./cases.js')).caseAction(a,v,openStock)
}
document.addEventListener('keydown',e=>{
  if(!S.info||S.info.mobile||e.defaultPrevented||e.repeat||e.altKey||e.isComposing||e.keyCode===229||
    $('dialog[open],.panel.expanded')||e.target.closest('input,textarea,select,[contenteditable=true]'))return
  const mod=e.ctrlKey||e.metaKey
  if(!e.shiftKey&&mod&&e.key===','){
    e.preventDefault()
    handle('preferences','').catch(err=>notify(err.message))
    return
  }
  if(!e.shiftKey&&(mod&&e.key.toLowerCase()==='k'||!mod&&e.key==='/')){
    e.preventDefault()
    quickFind()
  }
})
document.addEventListener('contextmenu',e=>{
  const item=e.target.closest('.groupnav [data-rank]')
  if(!item||e.shiftKey||S.info?.mobile||$('#drawer').open)return
  e.preventDefault()
  handle('sections',item.dataset.rank).catch(err=>notify(err.message))
})
document.addEventListener('click',e=>{
  if(e.target.closest('a[href]'))return
  const el=e.target.closest('[data-a]')
  if($('#suggest')&&!e.target.closest('#addStock'))$('#suggest').hidden=true
  if(el&&!el.disabled)handle(el.dataset.a,el.dataset.v||'',el).catch(err=>notify(err.message))
})
document.addEventListener('compositionend',e=>{
  if(S.page!=='live')return
  if(e.target.id==='watchInput')suggestions()
  if(e.target.id==='idxFind')liveChange('idxFind',e.target.value)
})
document.addEventListener('input',async e=>{
  const t=e.target
  if(t.id==='watchInput'&&!e.isComposing)suggestions()
  if(['hkQuery','idxFind'].includes(t.id)&&!e.isComposing&&S.page==='live')liveChange(t.id,t.value)
  if(t.id==='poolSearch'&&S.page==='pool')(await import('./pool.js')).poolSearch(t.value)
  if(t.id==='query'){
    S.query=t.value;S.tablePage=0
    if(S.page==='test')renderOrders()
    else (await import('./cases.js')).caseList()
  }
})
document.addEventListener('change',async e=>{
  const {id,value:v}=e.target
  if(id==='planImport')return (await import('./presets.js')).importPlan(e.target.files?.[0])
  if(id==='showHK'&&S.page==='live')return liveChange(id,e.target.checked)
  if(['hkPage','stockPage'].includes(id)&&S.page==='live')return liveChange(id,v)
  if(id==='poolSort'&&S.page==='pool')(await import('./pool.js')).poolAction('poolSort',v)
  else if(['quickDelay','detailDelay','delay','basis','minute','compactMetric','idxSection','etfOrder'].includes(id)&&S.page==='live')liveChange(id,v)
  else if(id==='result'){S.filter=v;S.tablePage=0;renderOrders()}
  else if(id==='scanDate'&&v){S.scanDate=v;renderTab()}
  else if(['cases','replay'].includes(S.page)&&!e.target.closest('dialog'))(await import('./cases.js')).caseChange(id,v,openStock)
})
document.addEventListener('submit',async e=>{
  e.preventDefault()
  if(e.target.id==='addStock')await addTicker()
  if(e.target.id==='planForm')return (await import('./presets.js')).storePlan()
  if(e.target.id==='configuration'){
    const p=(await import('./settings.js')).readForm()
    if(e.target.dataset.mode==='lab'){
      try{
        const cfg=await api('validate',p)
        if(!$('#configuration'))return
        $('#drawer').close()
        await (await import('./strategies.js')).loadLab(cfg)
      }catch(e){if($('#formError'))$('#formError').textContent=e.message;else notify(e.message)}
    }else await rerun(p)
  }
  if(e.target.id==='reviewStock')(await import('./cases.js')).findStock(openStock)
})
$('#drawer').addEventListener('click',e=>{
  const r=e.currentTarget.getBoundingClientRect()
  if(e.target===e.currentTarget&&(e.clientX<r.left||e.clientX>r.right))e.currentTarget.close()
})
async function boot(){
  try{
    const [info]=await Promise.all([api('info'),initializeWatch()])
    S.info=info
    if(info.allocations&&$('#researchStyle'))$('#researchStyle').href='/research.css'
    if(info.fundCenter)for(const key of ['discovery','finance','stocktree','seats']){
      const sheet=$('#'+key+'Style')
      if(sheet)sheet.href='/'+key+'.css'
    }
    if(!info.mobile){setupStars(info);initLayout()}
    S.params=S.info.settings;S.lastStudy=S.params
    S.info.available??={live:true,strategies:true,pool:true,replay:true,test:true,cases:true}
    S.setupNotice=info.historyIssue?`<section class="panel fresh-setup">
      <h2>本地日线库读取失败</h2><p>请先校验数据，检查文件和备份。原始文件已保留。</p>
      ${button('storage','',icon('database',16)+'本地管理','btn primary')}</section>`:
      `<section class="panel fresh-setup"><div class="setup-heading">${icon('database',22)}
       <h2>准备历史日线</h2><small>全库还缺 ${info.missing} 条序列</small></div>
      <p>看行情、浏览预选股和阅读策略都可以直接使用。${info.breadth?'全 A、全港选股可在多因子页面独立同步。':''}使用固定样本回测和历史复盘前，请先在项目目录的终端运行下面的命令。</p>
      <div class="setup-command"><code>python -B -m research.market</code>${button('copySetup','','复制命令','link')}</div>
      <p>请在有权使用数据源时联网运行。已完成的证券会跳过，行情库上限 32 MiB。完成后重启服务，再打开本页。</p>
      <div class="setup-actions">${button('page','live','查看行情','btn primary')+button('reload','',icon('refresh',15)+'重新检查','btn')}</div></section>`
    window.addEventListener('hashchange',navigate)
    window.addEventListener('storage',e=>{if(e.key==='gl.watch.disk')syncWatch();if(e.key===sectionKey&&S.page==='live'&&!$('#drawer').open)navigate()})
    navigate()
  }catch(e){showError(e)}
}
boot()
