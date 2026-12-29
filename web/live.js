import {S,breadth,study,isFactor,$,$$,api,groupIds,button,css,date,drawer,ext,empty,esc,icon,loading,main,name,notify,num,opts,remember,pageTitle,row,segment,signed,tag,tone,cash} from './ui.js'
import {bindBoard,bindQuoteTable} from './layout.js'
import {recordPacket,acceptQuote,quoteIssue,quoteAge,staleAfter,snapshotDays} from './quoteclock.js'
import {watchPlot} from './charts.js'
import {bases,priceMenu,eventDialog,setPriceView} from './rights.js'
import {tapeChart,lots,digits,buildTape,coversHistory,historyRefreshDelay} from './livechart.js'

import {centered,windowOf} from './viewport.js'
import {overlays,inks} from './technicals.js'
import {bindViewer,bindSize,chartTools,expandChart,paneButtons,loadProfile,saveProfile,profile,scrubBar,zoomBar,updateZoom,zoomCount} from './chartprefs.js'

import {personal,members,valid,hk,hkGroup,symbol,quoteBatches,liveGroups,marketCodes,visibleMode,matchingSymbols} from './watchlist.js'
import {ColumnOrder,labels,readGrid,saveGrid,readPoll,pollKey,speeds,fields,nextSort,ordered,reading,sideReading,freshness,ageSlot,patchGrid,folderButton,watchTools,gridBar,gridFooter,gridHead,gridRows,compactHeading,configureGrid,valueSide,extraFields,fieldLabel,returns,metric,recordHistory} from './watchgrid.js'

import {HKMarket,marketHeading,marketFooter,marketEmpty,marketSearch,pageSize,scopes as hkScopes} from './hkmarket.js'

import {indexStars,starButton,bindOrder,moveItem} from './stars.js'
import {sections,sectionKey,sectionId,sectionGroup,sectionLabel,configuredGroups,quotePage,pageMenu} from './sections.js'
import {IndexBoard,indexRoute,supportedPeriod,marketStrip,indexSummary} from './indexboard.js'

import {CompanySearch,chooseIndices,readChoices,selectedIndices,choicesKey,lookUp} from './markettools.js'

import {MinuteView} from './sparkline.js'
import {alerts,alertKey,conditions,crossing,relative} from './alerts.js'

const mini=new MinuteView()
const finder=new CompanySearch()
const I=new IndexBoard()
I.paintStrip=indexStrip
I.reorderFunds=ids=>editWatch('reorder',ids)
const HK=new HKMarket()
const watch=personal.codes
const columnOrder=new ColumnOrder()
const L={watch,personal:[...watch],group:'我的自选',selected:watch[0],books:new Map(),packet:null,period:globalThis.GuanlanMobile?'day':'line',delay:5,auto:true,
    grid:null,armed:new Set(),positions:new Map(),lastOpened:new Map(),known:new Map(),
    cfg:null,raw:null,data:null,busy:false,seq:0,nonce:0,time:0,skip:0,
    error:'',stopped:true,loading:null}
function syncBells(){
  L.armed=new Set(alerts.rules.filter(r=>r.enabled).map(r=>r.code))
  if(L.stopped)return
  $('.alert-bell')?.classList.toggle('armed',L.armed.has(L.selected))
  if(wide()&&$('#gridRows'))watchRows()
}
function reloadBells(e){
  if(e.key===alertKey||e.key===null)alerts.reload()
}
export async function initializeWatch(){
  L.grid=readGrid()
  if(!globalThis.GuanlanMobile){
    Object.assign(L,readPoll())
    alerts.addEventListener('change',syncBells)
    alerts.setup({enabled:()=>!L.stopped&&L.auto&&!document.hidden,watch:()=>L.watch,delay:()=>L.delay,
      schedule:pollDelay,book:code=>!L.stopped&&L.watch.includes(code)?L.books.get(code):null,hit:alertHits})
    syncBells()
    globalThis.addEventListener?.('storage',reloadBells)
  }
  L.personal=[...await personal.open()]
  L.watch=[...L.personal];L.selected=L.watch[0]
}
const wide=()=>!globalThis.GuanlanMobile&&!L.detail
const listing=()=>wide()||mobileList()
const securityName=code=>L.known.get(code)||S.info.library?.funds[code]?.[0]||S.info.library?.lof?.[code]||L.hkNames?.[code]?.[0]||L.hkCore?.[code]||L.cnNames?.[code]?.[0]||S.assetNames?.get(code)||name(code)
const inMarket=()=>L.group===hkGroup&&!L.hkCustom
const readingMarket=()=>inMarket()&&!HK.ready&&!HK.failure
function viewGrid(){
  if(L.paged&&columnOrder.sort)return {...L.grid,...columnOrder.sort}
  if(!inMarket())return L.grid
  const grid={...L.grid,...HK.sort,hkOnly:true}
  if(!wide()){
    if(L.hkSide)return L.hkSide
    if(grid.order!=='price'&&Object.hasOwn(labels,grid.order))grid.metric=grid.order
  }
  return grid
}
const posKey=()=>L.group+'/'+(activeFolder()?.id||'')+'/'+L.grid.market+(inMarket()?'/'+HK.key:L.paged?'/'+L.paged.page:'')
function savePosition(){
  const box=$('#quoteScroll')
  if(box)L.positions.set(posKey(),[box.scrollLeft,box.scrollTop,window.scrollY])
}
function restorePosition(){
  const pos=L.positions.get(posKey()),box=$('#quoteScroll')
  if(pos&&box){box.scrollLeft=pos[0];box.scrollTop=pos[1];window.scrollTo({top:pos[2],behavior:'instant'})}
}
async function changePersonal(action,k){
  const next=await personal.change(action,k)
  L.personal=[...next]
  if(own())rebuildWatch()
}
export const periods={line:'分时',day:'日 K',week:'周 K',month:'月 K',m1:'1 分',m5:'5 分',m15:'15 分',m30:'30 分',m60:'60 分'}
const isDay=()=>['day','week','month'].includes(L.period)
const primary=()=>!!L.index&&L.index.symbol===L.selected
const chartBasis=()=>isDay()&&!primary()?S.adjust:'raw'
const liveBook=()=>L.books.get(L.selected)||
  (primary()?((L.data?.code===L.selected&&L.data.reference)||I.closes.get(L.selected)?.book):null)
const percent=v=>v==null?'—':num(v)+'%'
const selectedHK=()=>primary()?L.index.mode==='hk':hk(L.selected)
const own=()=>L.group==='我的自选'
const includeHK=()=>!globalThis.GuanlanMobile&&L.grid.market!=='cn'
const groups=(show=includeHK())=>!L.sections?liveGroups(S.info.groups||{},S.info.hkStocks,show):configuredGroups(S.info,L.sections,show)
function groupRow(k){
  if(!L.sections)return groups()[L.group]?.find(r=>r.code===k)
  if(own()||L.lookup||L.index)return
  // The compact board renders one row per quote. Build the member map once
  // per column revision instead of rebuilding every saved column for each row.
  const cached=L.groupMembers,show=includeHK()
  if(!cached||cached.sections!==L.sections||cached.name!==L.group||cached.show!==show){
    const values=groups(show)[L.group]||[]
    L.groupMembers={sections:L.sections,name:L.group,show,byCode:new Map(values.map(r=>[r.code,r]))}
  }
  return L.groupMembers.byCode.get(k)
}
export function activeFolder(){
  return own()&&!L.lookup&&!L.index?personal.folders.find(g=>g.id===L.folder):null
}
export function openFolder(id){
  $('#drawer')?.close()
  const group=personal.folders.find(g=>g.id===id)
  const path='#live/list/my'+(group?'/'+id:'')
  if(group?.codes.length&&group.codes.every(hk)&&!includeHK())setMarket('all')
  if(location.hash!==path)location.hash=path
}
const groupCodes=g=>g==='我的自选'?members(L.personal,activeFolder()):(groups(true)[g]||[]).map(r=>r.code)
function setMarket(mode){
  if(L.grid.market===mode)return
  L.grid.market=mode
  saveGrid(L.grid)
}
export function showAddedStocks(){
  if(L.grid.market==='hk')setMarket('all')
  L.paged=null
}
function hydratePagedNames(){
  if(!S.info.stockTree||L.cnNames||L.localNames||!L.watch.some(k=>!hk(k)&&!starName(k)))return
  // Restoring a saved column offline should still show company names. This is
  // a local fallback only. CompanySearch keeps its normal refresh schedule.
  L.localNames=api('stock-tree').then(data=>{
    if(L.cnNames)return
    L.cnNames=Object.fromEntries(data.stocks.map(([code,name])=>[code,[name]]))
    L.cnPartial=true
    if(!L.stopped&&L.paged&&S.page==='live'&&$('.watchlist'))watchRows()
  }).catch(()=>{}).finally(()=>{L.localNames=null})
}
function rebuildWatch(k,page){
  cancelPageTurn()
  if(inMarket()){
    columnOrder.attach('',[])
    L.paged=null
    if(!includeHK())setMarket('all')
    HK.arrange(k)
    L.total=L.hkCount=HK.count
    L.watch=HK.pageCodes
    if(!HK.failure&&(!HK.ready||L.namesRetry<=Date.now()))loadHKNames()
    return
  }
  if(k&&own()&&!activeFolder()?.codes.includes(k))L.folder=''
  const codes=groupCodes(L.group)
  setMarket(visibleMode(L.grid.market,L.group,codes,k||(!own()&&codes.length&&codes.every(hk)?codes[0]:'')))
  L.hkCount=codes.filter(hk).length
  L.total=codes.length
  const visible=marketCodes(codes,L.grid.market)
  const scope=L.group+'/'+(activeFolder()?.id||'')+'/'+L.grid.market
  L.paged=globalThis.GuanlanMobile?null:quotePage(columnOrder.attach(scope,visible),scope,L.paged,k,page)
  L.watch=L.paged?.visible||visible
  if(L.paged)hydratePagedNames()
}
function redrawNav(){
  const bar=$('.groupline')
  if(bar){bar.outerHTML=groupNav();revealGroup()}
}
function changeMarket(mode,jump=true){
  if(globalThis.GuanlanMobile)return
  const wasDetail=L.detail,active=L.selected,old=L.group
  savePosition()
  let g=old
  if(mode==='cn'&&g===hkGroup)g=L.previousGroup||'我的自选'
  if(jump&&mode!=='cn'&&!L.hkCount&&S.info.hkStocks?.length){L.previousGroup=old;g=hkGroup}
  setMarket(mode)
  const keep=wasDetail&&old===g&&marketCodes([active],mode).length
  setGroup(g,keep?active:'',true)
  if(keep)revealSelected()
}
export async function syncWatch(){
  if(!await personal.sync().catch(()=>false))return false
  L.personal=[...personal.codes]
  S.watchChanged?.()
  if(L.index&&!L.stopped){I.paintFunds(L);return false}
  if(!own())return false
  rebuildWatch()
  if(L.stopped||S.page!=='live')return false
  if(!L.watch.includes(L.selected)){setGroup(L.group);return true}
  liveAction('watchRefresh','')
  restart()
  return true
}
function revealGroup(){
  const bar=$('.groupnav'), active=$('.groupnav .chosen')
  if(bar&&L.sections&&!bar.ondrop)bindOrder(bar,(id,step)=>{
    const visible=L.sections.filter(x=>x.show),source=visible.find(r=>r.id===id)
    if(!source)return
    const order=moveItem(visible,source,step)
    const next=L.sections.map(r=>r.show?order.shift():r)
    if(remember(sectionKey,JSON.stringify(next))){L.sections=next;redrawNav()}
  })
  if(!bar||!active||bar.scrollWidth<=bar.clientWidth)return
  bar.scrollLeft+=active.getBoundingClientRect().left-bar.getBoundingClientRect().left-(bar.clientWidth-active.offsetWidth)/2
}
function groupNav(){
  const gs=['我的自选',...Object.keys(groups(!globalThis.GuanlanMobile))]
  const checked=includeHK(),only=L.grid.market==='hk',count=L.hkCount
  const control=globalThis.GuanlanMobile||L.index||L.lookup?'':`<div class="hk-filter">
    <label title="在当前分组显示港股，名称搜索始终包含港股">
      <input id="showHK" type="checkbox" ${checked?'checked':''}>显示港股${count&&!inMarket()?'<small>'+count+'</small>':''}
    </label>${checked&&count&&count<L.total?
      `<button data-a="market" data-v="${only?'all':'hk'}" aria-pressed="${only}" title="${only?'恢复 A 股与港股':'只看当前分组中的港股'}">只看港股</button>`:''}
    </div>`
  const ix=!!I.items.length
  if(!globalThis.GuanlanMobile){
    const entries=L.sections.filter(r=>r.show)
    const nav=entries.map(r=>{
      const index=r.id==='index',group=sectionGroup(r.id),active=index?L.index:!L.index&&group===L.group
      const target=r.id==='etf'?'etf':r.id==='industry'?'pool/industry':''
      const action=target?'page':index?'openIndex':'group'
      const value=target||(index?I.customList?.[0]||'':group)
      const label=(index?icon('chart',15):'')+esc(r.name)
      return button(action,value,label,(index?'index-nav ':'')+(active?'chosen':'')).replace('<button ','<button draggable="true" data-rank="'+r.id+'" ')
    }).join('')
    const edit=button('sections',L.index?'index':sectionId(L.group)||'my',icon('edit',15)+'<span>编辑栏目</span>','edit-sections','编辑行情栏目和成员')
    const facts=L.index||L.lookup?'':button('groupInfo','',icon('book',15),'iconbtn','查看预选依据')
    const tree=S.info.stockTree?button('sections','tree-'+(sectionId(L.group)||'my'),icon('layers',15)+'<span>分类选股</span>','edit-sections stock-tree-open','分类选股'):''
    return '<div class="groupline"><div class="groupnav">'+nav+'</div><div class="section-actions">'+control+facts+edit+tree+'</div></div>'
  }
  const title=g=>g===hkGroup?'港股市场':ix&&g==='上证综指'?'沪指权重':ix&&g==='上证50'?'上证50权重':esc(g)
  const nav=gs.map((g,i)=>button('group',g,title(g),!L.index&&L.group===g?'chosen':'')+
    (!i&&ix?button('openIndex','',icon('chart',15)+'指数与 ETF','index-nav'+(L.index?' chosen':'')):'')).join('')
  return '<div class="groupline"><div class="groupnav">'+nav+'</div>'+control+
    (L.index||L.lookup?'':button('groupInfo','',icon('book',15)+'预选依据','subtle','查看预选依据'))+'</div>'
}
function groupStats(){
  if(L.paged&&columnOrder.counts)return breadth(...columnOrder.counts,'全栏有效报价 · '+columnOrder.snapshot.dates+' · 读取时间 '+columnOrder.snapshot.asof)
  const list=L.watch.map(k=>L.books.get(k)).filter(b=>b?.last>0&&b.prev>0)
  if(!L.watch.length)return L.hkCount?'已隐藏 '+L.hkCount+' 只港股':'暂无成员'
  if(!list.length)return '等待报价'
  const up=list.filter(b=>b.last>b.prev).length,down=list.filter(b=>b.last<b.prev).length
  if(!globalThis.GuanlanMobile)return breadth(up,list.length-up-down,down,L.paged?'按本页有效报价统计':undefined)
  return `<span class="up">涨 ${up}</span><span>平 ${list.length-up-down}</span><span class="down">跌 ${down}</span>`
}
function setGroup(g,k,marketChanged=false,page,packet){
  if(g!=='我的自选'&&!groups(true)[g])return
  columnOrder.cancel()
  const fromList=wide()&&!marketChanged&&g===L.group&&L.paged?.codes.includes(k)
  if(!marketChanged)savePosition()
  HK.cancel();clearTimeout(L.hkInput)
  if(g===hkGroup&&L.group!==hkGroup)L.previousGroup=L.group
  if(g!=='我的自选')L.folder=''
  L.lookup=false;L.group=g;L.edit=false;L.hkSide=null;rebuildWatch(k,page)
  L.selected=L.watch.includes(k)?k:L.watch[0]
  L.skip=0;L.packet=null;L.error=''
  L.books.clear()
  setDetail(!!k&&L.watch.includes(k),true)
  redrawNav()
  try{localStorage.setItem('gl.group',g)}catch{}
  if(fromList)address(true)
  restart(packet)
  if(wide())restorePosition()
  else revealSelected()
}
function describeGroup(){
  const shown=liveGroups(S.info.groups||{},S.info.hkStocks,includeHK()),n=Object.keys(shown).length,total=new Set(Object.values(shown).flat().map(r=>r.code)).size
  const content=Object.entries(shown).sort(([a],[b])=>a===L.group?-1:b===L.group?1:0).map(([g,rs])=>{
    const index=Boolean(rs[0].weight)
    return `<section><div class="section-top"><h3>${esc(g)} ${tag(rs.length+' 只')}</h3>${button('openGroup',g,'查看本组 '+icon('arrow',13),'link')}</div>
    ${index?'<p>'+ext(rs[0].source,'指数月报 · 2026-11-30')+'　'+ext('https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/file/autofile/closeweight/'+groupIds[g]+'closeweight.xls','权重表')+'　前十合计 '+num(rs.reduce((s,r)=>s+Number(r.weight),0),3)+'%</p>':''}
    ${rs.map(r=>`<div class="groupitem">
      ${button('openGroup',g+':'+r.code,'<b>'+esc(r.name)+'</b> <small>'+(hk(r.code)?'HK ':'')+r.code+'</small>','stock-btn')}
      <div>${index?'第 '+r.rank+' 位 · '+r.weight+'%':esc(r.role)}
      ${!index&&r.source?'<br>'+ext(r.source,r.published+' · 第 '+r.page+' 页'):''}</div>
      ${button('favorite',r.code,icon(L.personal.includes(r.code)?'check':'plus',16),'iconbtn','加入我的自选')}</div>`).join('')}</section>`
  }).join('')
  drawer('预选观察池',`<div class="drawer-body about"><p>沪深产业组按 2026 年半年报披露的业务环节选取，包含部分上游元件和设备厂商。点名称切换到该股，点加号加入个人自选。未设收益目标，也未用这些名单倒推历史业绩。</p>${includeHK()?'<p>港股观察按业务选取港元股票，部分同时出现在产业组。代码参照 '+ext('https://www.hkex.com.hk/Services/Trading/Securities/Securities-Lists?sc_lang=zh-CN','港交所证券名单')+'，只用于看盘，不计入沪深指数权重和历史回测。</p>':''}<p>上证综指与上证 50 展示 2026 年 11 月末的权重快照，之后的价格变化和指数调整会改变排名。指数链接指向滚动更新的官方资料。</p>${content}</div>`,n+' 个分组 · 去重 '+total+' 只 · 仅展示行情')
}
export function isFavorite(k){return L.personal.includes(k)}
export function starName(k){
  return L.known.get(k)||S.info.library?.funds[k]?.[0]||S.info.library?.lof?.[k]||L.cnNames?.[k]?.[0]||S.assetNames?.get(k)||L.hkNames?.[k]?.[0]||S.info.hkStocks?.find(r=>r.code===k)?.name||S.info.symbols[k]
}
export async function memberDirectory(market){
  const hongkong=market==='hk'
  if(hongkong)await loadHKNames(true)
  else await finder.load(L)
  const source=hongkong?L.hkNames:L.cnNames
  if(!source)throw Error((hongkong?'港股':'沪深北')+'名录暂不可用，请尝试其他范围或用代码添加。')
  const items=Object.keys(source).filter(k=>valid(k)&&hk(k)===hongkong).sort()
    .map(code=>({code,name:source[code][0]||code}))
  return {items,partial:hongkong?HK.stale:L.cnPartial}
}
export function loadStarNames(codes=L.personal){
  const unknown=codes.filter(k=>!starName(k)&&!S.info.benchmarks?.some(i=>i.funds.some(f=>f.code===k)))
  const calls=[unknown.some(k=>!hk(k))&&finder.load(L),unknown.some(hk)&&loadHKNames(true)].filter(Boolean)
  if(calls.length)return Promise.all(calls)
}
// 与行情共用证券名录，策略优选既不改自选也不切换看板。
export function studyContext(){
  const live=S.page==='live'&&!L.stopped
  const codes=live?watchOrder().filter(valid):personal.codes.slice()
  return {title:live?(activeFolder()?.name||sectionLabel(L.sections,L.group))+(inMarket()?'第 '+HK.page+' 页':L.paged?'第 '+L.paged.page+' 页':''):'我的自选',
    selected:live&&L.detail?L.selected:codes[0],codes}
}
export function matchSecurity(){
  if(!L.detail||primary()||!valid(L.selected))return null
  return {code:L.selected,name:liveBook()?.name||starName(L.selected)||L.selected}
}
export function matchNames(text,withIndices=false){
  const companies=finder.directory(S.info,L.cnNames,L.hkNames)
  if(text.trim())return lookUp(text,companies,withIndices?S.info.benchmarks:[],L.known,new Set(L.personal),false,indexStars)
  const names=new Map(companies.map(c=>[c.code,c.name]))
  return L.personal.map(code=>({code,name:starName(code)||names.get(code)||code}))
}
export function loadMatchNames(text){
  if(!text.trim())return loadStarNames()
  const loads=[finder.load(L),loadHKNames(true),/^[a-z]+$/i.test(text)&&finder.loadInitials()].filter(Boolean)
  if(loads.length)return Promise.all(loads)
}
export function refreshIndexStars(){
  if(L.index&&!L.stopped)I.paintList(L)
}
export function openMarkedIndex(id,code){
  if(!code){
    I.showStars(indexStars.has(id))
    I.query=I.section='';I.position=0
    if(!L.stopped&&L.index?.symbol===id)I.change(L,'idxTab',I.starred?'stars':'all')
  }
  if(!L.stopped)openIndex(id+(code?'/'+code:''))
  else location.hash='#live/index/'+id+'/day'+(code?'/'+code:'')
}
export function useMemberOrder(){
  if(L.grid?.order){
    nextSort(L.grid,'')
    saveGrid(L.grid)
  }
}
export async function editWatch(action,value){
  const before=L.personal
  await changePersonal(action,value)
  if(action==='reorder')useMemberOrder()
  S.watchChanged?.(action)
  if(L.stopped||S.page!=='live')return
  if(L.index){I.paintFunds(L);return}
  if(!own())return
  if(!L.watch.includes(L.selected)){setGroup(L.group);return}
  const current=new Set(L.personal)
  const changed=action!=='reorder'||before.length!==current.size||before.some(k=>!current.has(k))
  if(changed){
    const [input]=lookupFields(),query=input?.value,focused=document.activeElement===input
    liveAction('watchRefresh','');restart()
    const [field]=lookupFields()
    if(query&&field){
      field.value=query
      if(focused)field.focus({preventScroll:true})
      findCompany()
    }
  }else{
    watchRows()
    if(wide())$('#quoteScroll').scrollTop=0
    else revealSelected()
  }
}
export async function favorite(k){
  if(!valid(k))return
  if(L.personal.includes(k)){notify('已在个人自选中');return}
  try{await editWatch('add',k)}
  catch(e){notify('自选未保存 · '+e.message);return}
  $$('[data-a="favorite"][data-v="'+k+'"]').forEach(el=>{
    el.innerHTML=icon('check',15)
    el.title='已加入自选';el.setAttribute('aria-label',el.title)
  })
  notify(hk(k)&&!includeHK()?'已加入我的自选，勾选「显示港股」即可看到':'已加入我的自选')
}
function marketStatus(){
  const p=L.packet
  const gap=primary()?!!L.packet&&!liveBook()&&!L.loading:wide()?Object.keys(p?.issues||{}).length>0:Boolean(p?.issues?.[symbol(L.selected)])
  const unconfirmed=wide()?p?.books?.some(b=>quoteIssue(b)):quoteIssue(liveBook())
  const label=primary()&&liveBook()?.closing&&!L.error?'收盘数据':readingMarket()?'读取名单':!L.watch.length?'暂无可见股票':L.error?'更新失败':gap?'缺少报价':p?.offline?'历史收盘':!p?'连接行情源':!L.auto?'已暂停':!p.trading?(p.session==='休市日'?'休市快照':'非连续交易'):unconfirmed?'报价待核':'盘中刷新'
  const urgent=L.error||unconfirmed||gap||p?.offline
  const el=$('#marketStatus'),mode=urgent?'warn':p?.trading&&L.auto?'on':''
  if(el&&(el.dataset.mode!==mode||el.textContent!==label)){
    el.dataset.mode=mode
    css(el,`<span class="pill ${mode}"><i></i>${label}</span>`)
  }
}

function state(){
  const p=L.packet
  const now=performance.now()
  L.nextAgeCheck=Infinity
  for(const b of primary()?[liveBook()]:(p?.books||[]))if(b?.trading){
    const due=now+Math.max(0,staleAfter-quoteAge(b,now))*1000
    if(due<L.nextAgeCheck)L.nextAgeCheck=due
  }
  indexStrip()
  marketStatus()
  L.days=snapshotDays(p)
  const stamp=wide()?L.days.label:liveBook()?.quote_at.slice(0,10)
  const source=primary()&&L.index.mode==='daily'?(L.index.provider==='CNI'?'国证指数':'中证指数')+' · ETF 来自腾讯行情':p?.books?.some(b=>b.valuation_at)?'腾讯行情 · 部分港股 PB 来自东方财富':'腾讯公开行情'
  css($('#snapAt'),p?.offline?'内置日线 · '+L.days.latest:(stamp?'行情日期 '+esc(stamp)+' · ':'')+source)
  if($('#marketStatus'))$('#marketStatus').title=p?.offline?'当前为内置历史收盘价':p?'北京时间接收 '+p.received.slice(0,19).replace('T',' ')+' · '+Math.round(p.http_ms)+' ms · 腾讯公开行情':'连接中'
  const diskError=personal.error?`<div class="alert">${icon('info')} 自选未同步 · ${esc(personal.error)} ${button('reload','','重新加载','link')}</div>`:''
  css($('#liveError'),diskError+(L.error?`<div class="alert">${icon('info')}${esc(L.error)} ${p?'当前显示上次快照 '+p.received.slice(0,19).replace('T',' '):''}
    ${button('refresh','','重试','link')}</div>`:p?.offline?
      `<div class="alert">${icon('info')} 离线 · 内置收盘至 ${L.days.latest} ${button('refresh','','重试','link')}</div>`:''))
  const refresh=$('#refresh')
  if(refresh){refresh.disabled=L.busy;refresh.classList.toggle('spinning',L.busy)}
}
function indexStrip(revealId){
  const all=L.packet?.indices||[]
  const el=$('#marketIndex')
  if(!el)return
  if(I.items.length){
    const rows=selectedIndices(I.items,I.choices,hkStrip())
    const source=new Map(I.closes)
    for(const item of rows)if(item.mode==='daily'){
      const book=L.books.get(item.symbol)
      if(book)source.set(item.symbol,{book})
      else if(!primary()||item!==L.index)I.loadClose(L,item.symbol,indexStrip)
    }
    marketStrip(el,rows,all,L.index?.symbol,source,revealId)
    el.onscroll??=()=>{
      if(el.frame)return
      el.frame=requestAnimationFrame(()=>{
        el.frame=null
        if(!L.stopped&&el.isConnected)indexStrip()
      })
    }
    return
  }
  const hongkong=q=>q.code?.startsWith('hk')
  const cn=all.filter(q=>!hongkong(q)),hs=all.filter(hongkong)
  const rows=!wide()?selectedHK()?hs:cn:cn.length&&hs.length?[...cn.slice(0,2),...hs.slice(0,2)]:all
  el.classList.toggle('offline-index',!!L.packet?.offline)
  if(!rows.length){
    css(el,`<span class="index-loading">${readingMarket()?'正在读取港股名单…':!L.watch.length?(inMarket()?'输入港股名称或代码即可筛选':'当前分组没有可见股票'):!L.packet&&!L.error?'正在读取市场行情…':'指数暂不可用'}</span>`)
    return
  }
  css(el,rows.map(q=>{
    const move=(q.last/q.prev-1)*100
    const mismatch=!wide()&&liveBook()&&liveBook().quote_at.slice(0,10)!==q.quote_at.slice(0,10)
    const note=q.delayed||quoteIssue(q)||mismatch?' · 时间待核':''
    return `<span class="ix" title="${esc(q.name)} · ${q.quote_at.slice(0,19).replace('T',' ')}${note}"><span>${esc(q.name)}${note?'<em> 滞后</em>':''}</span><b class="${tone(move)}">${num(q.last)}</b><small class="${tone(move)}">${signed(move)}%</small></span>`
  }).join(''))
}
function hkStrip(){
  return L.index?L.index.mode==='hk':!wide()?selectedHK():inMarket()||L.grid.market==='hk'||L.watch.length>0&&L.watch.every(hk)
}
function requestIndices(){
  if(!Array.isArray(I.choices)&&L.watch.length)return null
  return selectedIndices(I.items,I.choices,hkStrip()).filter(i=>i.mode!=='daily').map(i=>i.symbol)
}
const quotesVisible=()=>L.watch.length||requestIndices()?.length
function changeIndices(ids){
  const prev=new Set(selectedIndices(I.items,I.choices,hkStrip()).map(i=>i.symbol))
  I.choices=ids
  const added=ids?.find(id=>!prev.has(id))
  indexStrip(added)
  clearTimeout(I.refreshTimer)
  if(L.index||L.stopped)return
  const update=()=>{
    if(L.index||L.stopped)return
    if(L.busy)I.refreshTimer=setTimeout(update,250)
    else refresh(false)
  }
  I.refreshTimer=setTimeout(update,180)
}
function quickSpeed(id){
  const choices=Object.fromEntries(Object.entries(speeds).map(([v,t])=>[v,'每 '+t+'刷新']))
  return `<label class="quick-speed">${icon('down',13)}<select id="${id}" aria-label="盘中刷新频率">${opts({...choices,pause:'暂停刷新'},L.auto?L.delay:'pause')}</select></label>`
}
function controls(){
  return `<div class="marketline" aria-label="大盘指数与行情更新">
    <h1 class="visually-hidden">行情看板</h1>
    <div id="marketIndex"></div>
    <div class="market-actions">
     ${I.items.length?button('chooseIndices','',icon('sliders',14)+'<span>选择指数</span>','choose-indices','选择顶部显示的指数'):''}
     <div class="status-wrap"><span id="marketStatus"></span>${quickSpeed("quickDelay")}</div>
     <div class="polling"><button data-a="auto" aria-label="${L.auto?'暂停轮询':'启用轮询'}" aria-pressed="${L.auto}" title="${L.auto?'暂停轮询':'启用轮询'}">${icon(L.auto?'pause':'play',14)}</button>
     <select aria-label="行情刷新间隔" id="delay">${opts(speeds,L.delay)}</select></div>
     <button class="iconbtn" id="refresh" data-a="refresh" aria-label="刷新行情" title="刷新行情">${icon('refresh',17)}</button>
    </div>
   </div>`
}
function alertHits(hits){
  const r=hits[0],value=crossing(r.kind)?'MA'+r.value:r.value+(relative(r.kind)?'%':hk(r.code)?' 港元':' 元')
  const note=(r.name||r.code)+' · '+conditions[r.kind]+' '+value
  const info=r.hit.at.slice(11,19)+' · 最新价 '+r.hit.price+(hits.length>1?'　等 '+hits.length+' 条提醒':'')
  let ribbon=$('#alertRibbon')
  if(!ribbon){
    ribbon=document.createElement('aside')
    ribbon.id='alertRibbon'
    ribbon.setAttribute('role','status')
    main().append(ribbon)
  }
  css(ribbon,button('alerts',r.code,icon('bell',19)+`<span>${esc(note)}<small>${esc(info)} · 查看提醒</small></span>`,'')+
    `<button type="button" class="iconbtn" aria-label="收起提醒">${icon('close',16)}</button>`)
  $('.iconbtn',ribbon).onclick=()=>ribbon.remove()
}
function detailHeader(){
  const bell=globalThis.GuanlanMobile||primary()?'':button('alerts','',icon('bell',16),'iconbtn alert-bell'+(alerts.armed(L.selected)?' armed':''),'行情提醒 · 价格、涨跌幅与均线')
  const compare=globalThis.GuanlanMobile?'':button('compareQuotes','',icon('chart',15)+'对比','link compare-link','与股票或指数对比走势')
  const volume=S.info.volumeFactors&&!primary()?button('volumeProfile',L.selected,icon('bars',15)+'量价','link pv-launch','与这只证券自己的量价历史对比'):''
  const match=globalThis.GuanlanMobile||primary()?'':button('matchCurrent','',icon('target',15)+'策略优选','match-launch','用这只证券的日线自动比较策略')
  if(L.index){
    const group={sh000001:'上证综指',sh000016:'上证50'}[L.index.symbol]
    const origin=primary()?button('watchHome','',icon('left',15)+'返回行情','link')+
      (group&&groups(true)[group]?button('group',group,'前十权重股'+icon('right',13),'link'):''):
      button('selectTicker',L.index.symbol,icon('left',15)+'返回'+esc(L.index.name),'link')
    const label=primary()?'指数':'ETF'
    return `<div class="detail-nav"><div>${origin}</div><div>
      ${bell}${compare}${volume}${match}${button('neighbor','-1',icon('left',16),'iconbtn','上一个'+label)}${label}
      ${button('neighbor','1',icon('right',16),'iconbtn','下一个'+label)}
      ${button('refresh','',icon('refresh',17),'iconbtn','刷新行情')}</div></div>`
  }
  const back=L.lookup&&L.lookupBack?.startsWith('#live/index/')?'返回指数':'返回列表'
  return `<div class="detail-nav">${button('watchHome','',icon('left',17)+back,'link')}<div>
    ${L.trial?button('endStudy','',esc(S.info.models[L.trial.model])+' · 试看'+icon('close',14),'match-trial','退出试看，恢复原图'):''}
    ${bell}${compare}${volume}${match}${button('neighbor','-1',icon('left',18),'iconbtn','前一只')+button('neighbor','1',icon('right',18),'iconbtn','后一只')}
    ${button('refresh','',icon('refresh',17),'iconbtn','刷新行情')}</div></div>`
}
function setDetail(active,force=false){
  cancelPageTurn()
  const changed=L.detail!==!!active
  if(changed&&active&&!force){columnOrder.cancel();savePosition()}
  L.detail=!!active
  L.alignAfterQuotes=active&&L.paged&&(L.busy||!liveBook())?L.selected:null
  if(active)mini.clear()
  $('.alert-bell')?.classList.toggle('armed',alerts.armed(L.selected))
  if(active)L.lastOpened.set(L.group,L.selected)
  else L.hkSide=null
  if($('#main'))$('#main').classList.toggle('show-security',L.detail)
  if((changed||force)&&$('.watchlist')){
    L.pin?.disconnect()
    $('.watchlist').outerHTML=watchHTML()
    if(wide()){
      L.nonce++;L.loading=null;L.previewID=(L.previewID||0)+1
      S.stopPlot?.();S.stopPlot=null
      watchRows();restorePosition()
    }
  }
  syncNative()
  if(window.matchMedia('(max-width:720px)').matches)window.scrollTo({top:0,behavior:'instant'})
}
function mobileList(){
  return !L.detail&&window.matchMedia('(max-width:720px)').matches
}
function searchInput(){
  if(I.items.length)return `<form id="addStock" class="search company-find">${icon('search',16)}
    <input id="watchInput" type="search" aria-label="输入公司名称、拼音首字母或证券代码" placeholder="${wide()?'名称、代码或拼音':'名称或代码'}" title="也可输入沪深北股票拼音首字母" maxlength="48" autocomplete="off" aria-controls="suggest" aria-expanded="false">
    <button type="button" data-a="addSearch" aria-label="加入自选" title="加入自选">${icon('plus',17)}</button>
    <div id="suggest" aria-label="匹配结果" hidden></div></form>`
  return `<form id="addStock" class="search">${icon('search',16)}<input id="watchInput" type="search" aria-label="输入沪深六位代码、港股五位代码或名称" placeholder="代码或名称" maxlength="24" autocomplete="off">
    <button aria-label="查找或添加自选" title="查找或添加自选" type="submit">${icon('plus',17)}</button><div id="suggest" hidden></div></form>`
}
function columnFooter(){
  const {pending,sort,snapshot,coverage}=columnOrder
  const {codes}=L.paged
  if(pending)return `<span class="column-progress" role="status">正在读取 ${num(pending.done,0)} / ${num(pending.total,0)}
    ${button('columnOrder','cancel','取消','link')}</span>`+pageButtons()
  const key=sort?.order||L.grid.order||'change'
  const title=labels[key]||({name:'名称',code:'代码'})[key]
  const numeric=key!=='name'&&key!=='code'
  const control=sort?button('columnOrder','local','改为本页排序','link'):
    button('columnOrder','full','全栏排序','link column-go','按'+title+'排列全部 '+codes.length+' 只，'+(numeric?'按需分批读取快照':'使用本机目录'))
  const refresh=sort&&numeric?button('columnOrder','refresh',icon('refresh',14)+'重新排名','link'):''
  const info=sort?(title+' '+(sort.asc?'↑':'↓')+(numeric?' · '+num(coverage,0)+' / '+num(codes.length,0)+' 有效 · '+snapshot.asof:' · 本机目录')):
    (L.grid.order?title+' · ':'')+'当前按页排序'
  const hint=sort&&numeric?'行情日期 '+snapshot.dates+'。按分批快照排定顺序，表内报价继续刷新。缺失及旧交易日的报价排在末尾。涨跌家数按全栏有效快照统计。':
    '点表头选择指标，涨跌统计限本页。全栏排序只改变当前视图。'
  const mixed=L.paged.codes.some(hk)&&L.paged.codes.some(k=>!hk(k))
  const infoText=info+(mixed?' · 未换汇':'')
  return `<span class="column-sort" title="${esc(hint)}"><span>${esc(infoText)}</span>${control}${refresh}</span>
    <span class="column-notes">${sort&&numeric?'全栏涨跌快照 · 本页报价刷新':'涨跌统计限本页'}</span>${pageButtons()}`
}
function paintColumnFooter(){
  if(wide()&&L.paged&&document.activeElement?.id!=='stockPage')css($('#gridFoot'),columnFooter())
}
async function sortColumn(action,grid={...viewGrid()}){
  const p=L.paged
  if(!p)return
  cancelPageTurn()
  if(action==='cancel'){columnOrder.cancel();paintColumnFooter();return}
  if(action==='local')grid.order=''
  else if(action==='full'&&!grid.order)Object.assign(grid,{order:'change',metric:'change',asc:false})
  const viewing=L.detail?L.selected:''
  try{
    if(!await columnOrder.apply(grid,{request:api,names:securityName,paint:paintColumnFooter,force:action==='refresh'})
      ||L.stopped||L.paged!==p)return
    if(!viewing)L.positions.delete(posKey())
    setGroup(L.group,viewing,false,1)
    if(!viewing&&$('#quoteScroll'))$('#quoteScroll').scrollTop=0
  }catch(err){if(!L.stopped&&L.paged===p)notify(err.message)}
}
function pageButtons(){
  const {page,pages}=L.paged
  return `<span class="stock-page" title="${columnOrder.counts?'按全栏快照排序，报价按页刷新':'按页刷新报价和涨跌家数'}">
    <span>${wide()?'':columnOrder.counts?'全栏快照':columnOrder.sort?'全栏排序':'本页排序'}</span>
    <button class="iconbtn" data-a="stockPage" data-v="-1" aria-label="上一页行情" ${page<=1?'disabled':''}>${icon('left',15)}</button>
    ${pageMenu('stockPage',page,pages,'跳转行情页码')}
    <button class="iconbtn" data-a="stockPage" data-v="1" aria-label="下一页行情" ${page>=pages?'disabled':''}>${icon('right',15)}</button>
  </span>`
}
function watchHTML(){
  if(L.index)return I.sidebar()
  const shown=L.paged?.codes.length??L.watch.length
  const count=shown===L.total?L.total:shown+' / '+L.total
  const market=inMarket(),title=activeFolder()?.name||sectionLabel(L.sections,L.group)
  if(wide())return `<aside class="panel watchlist watch-wide${market?' hk-market':''}">
    ${gridBar(title,count,viewGrid(),market?marketSearch(HK):searchInput(),L.edit,own(),market?marketHeading(HK):'')}
    <div class="quote-scroll" id="quoteScroll"><table aria-label="${esc(title)}行情" class="q-table${L.grid.compact?' q-compact':''}">
    <thead id="gridHead"></thead><tbody id="gridRows"></tbody></table></div>
    <div class="q-note" id="gridFoot"></div></aside>`
  return `<aside class="panel watchlist"><div class="section-top"><h2>${own()&&!globalThis.GuanlanMobile?folderButton(title):esc(title)} <small>${count} 只</small></h2>
    <div class="watch-tools">${button('refresh','',icon('refresh',16),'iconbtn watch-reload','刷新行情')+ (own()?globalThis.GuanlanMobile?button('manage','',L.edit?'完成':'管理','link'):watchTools(L.edit):L.lookup?'':market?button('watchHome','','列表','link'):button('sections',sectionId(L.group),'编辑','link'))}</div></div>
    ${searchInput()}
    <div class="groupstats" id="groupStats"></div><div class="watchcapt"></div>
    <div id="watchRows"></div><div class="watch-foot">${L.paged?pageButtons():icon('database',14)} ${L.paged?'':L.lookup?'仅保留本次浏览记录':market?(hkScopes[HK.filter]+' · 第 '+HK.page+' / '+HK.pages+' 页 · 侧栏仅排本页'):own()?(personal.error?'自选文件暂不可用':'自选保存在本机'):groupRow(L.selected)?.weight?"2026.11.30 指数权重":L.sections?.find(r=>r.id===sectionId(L.group))?.codes?"自定义栏目":"按业务环节分组"}</div>
    </aside>`
}
function watchOrder(){
  if(L.paged&&columnOrder.sort)return L.watch.slice()
  if(inMarket()&&!L.hkSide&&HK.count>pageSize)return L.watch.slice()
  return ordered(L.watch,L.books,viewGrid(),securityName)
}
function syncNative(){
  globalThis.GuanlanMobile?.watch?.(L,mobileList(),groups(),watchOrder(),S.info.symbols)
}
function watchRows(){
  if(L.index){I.paintList(L);return}
  syncNative()
  css($("#groupStats"),groupStats())
  const issues=L.packet?.issues||{}
  if(wide()){
    const date=L.days?.latest
    const grid=viewGrid()
    const spark=own()&&grid.showSpark
    const head=gridHead(grid,L.edit,spark)
    if(L.header!==head||!$('#gridHead').childElementCount){
      css($('#gridHead'),head);L.header=head
      L.pin?.disconnect()
      L.pin=bindQuoteTable($('.q-table'))
    }
    const box=$('#quoteScroll'),x=box.scrollLeft,y=box.scrollTop
    const focused=$('#gridRows').contains(document.activeElement)?document.activeElement.dataset:null
    const options={edit:L.edit,own:own(),issues,names:securityName,spark,
      saved:isFavorite,selected:L.lastOpened.get(L.group),date,armed:L.armed}
    const blank=inMarket()?marketEmpty(HK):activeFolder()&&!L.total?button('folders','','分组暂无成员 · 编辑分组','link'):!L.total?button('sections',sectionId(L.group),'暂无成员 · 添加证券','link'):button('market','all','显示已保存的 '+L.hkCount+' 只港股','link')
    patchGrid($('#gridRows'),watchOrder(),L.books,grid,options,`<tr><td colspan="${fields(grid).length+1+Number(spark)+Number(!!L.edit)}" class="q-empty">${blank}</td></tr>`)
    if(focused)$('#gridRows button[data-a="'+focused.a+'"][data-v="'+focused.v+'"]')?.focus({preventScroll:true})
    box.scrollLeft=x;box.scrollTop=y
    mini.sync(spark?box:null,L.books,L.auto&&!L.error)
    if(inMarket())paintHKFooter()
    else if(L.paged)paintColumnFooter()
    else css($('#gridFoot'),gridFooter(grid,L.watch.some(hk),Object.keys(issues).length,L.days?.brief))
    return
  }
  const grid=viewGrid(),valuation=valueSide(grid),cell=valuation?'pb':grid.metric
  const heading=compactHeading(grid)
  if(!$('.watchcapt').childElementCount||L.sideHeading!==heading){
    css($('.watchcapt'),heading);L.sideHeading=heading
  }
  const box=$('#watchRows'),x=box.scrollLeft,y=box.scrollTop
  const focused=box.contains(document.activeElement)?document.activeElement.dataset:null
  css(box,watchOrder().map(k=>{
    const b=L.books.get(k),ok=b?.last>0&&b?.prev>0,diff=ok?(b.last/b.prev-1)*100:0
    const missing=issues[symbol(k)]
    const exact=missing?(L.packet?.offline?'无日线':'缺报'):reading(b,cell)
    const metric=missing?exact:sideReading(b,cell,exact)
    const hint=esc(labels[cell]+' '+exact)
    const color=['change','move'].includes(cell)?tone(diff):returns.includes(cell)&&metric!=='—'?tone(b?.[cell]):''
    const full=b?.name||securityName(k)
    const brief=full.replace(/ETF.+$/,'ETF')
    return `<div class="watchrow ${L.selected===k?'active':''}">
       <button data-a="selectTicker" data-v="${k}" aria-current="${k===L.selected}" title="${esc(full)}"><span class="stockname"><b>${esc(brief)}</b><small>${hk(k)?'HK ':''}${k}${b?.offline&&b.quote_at.slice(0,10)!==S.info.end?' · '+b.quote_at.slice(0,10):''}${groupRow(k)?.weight?" · "+groupRow(k).weight+"%":""}${missing?'':ageSlot(k,b)}</small></span>
       <strong class="${valuation?'':tone(diff)}">${valuation?reading(b,'pe'):b?.last>0?num(b.last,digits(b)):'—'}</strong>
       <span class="delta ${color} ${cell==='change'?'':'plain'}" title="${hint}" aria-label="${hint}">${esc(metric)}</span></button>
       ${L.edit?button('remove',k,icon('close',15),'remove','删除自选 '+k):''}
    </div>`
  }).join(''))
  if(focused)$('#watchRows button[data-a="'+focused.a+'"][data-v="'+focused.v+'"]')?.focus({preventScroll:true})
  if(x)box.scrollLeft=x
  if(y)box.scrollTop=y
}
const assetType=b=>/^(sh5|sz1)/.test(b.code)?'funds':'stocks'
function extraStats(b){
  if(globalThis.GuanlanMobile)return ''
  const type=assetType(b)
  return extraFields(L.grid,type,selectedHK()).map(key=>{
    const value=reading(b,key),label=fieldLabel(key,type,selectedHK())
    const tip=key==='pe'?'滚动市盈率 · 最近四个季度':key==='pe_dynamic'?'动态市盈率 · 行情源动态口径':key==='pe_static'?'静态市盈率 · 最近年报':
      key==='pb'?'市净率'+(b.valuation_at?' · 东方财富 '+b.valuation_at.slice(0,10):''):
      key==='shares'||key==='float_shares'?type==='funds'?'行情源份额可能滞后，查看净值与份额核对日终数据':'单位 · 股':
      ['outer','inner','order_diff'].includes(key)?'单位 · 手':label
    const hint=value==='亏损'?' · '+num(b[key]):value==='—'?' · 暂无数据':''
    const color=returns.includes(key)?tone(metric(b,key)):''
    const content=`<span>${label}</span><strong class="${color}">${esc(value)}</strong>`
    if(S.info.valuationHistory&&type==='stocks'&&['pe','pb','pe_static'].includes(key)){
      const title=esc(tip+hint+' · 查看估值走势')
      return `<div class="quote-extra"><button class="quote-valuation" data-a="valueHistory" data-v="${L.selected}:${key}" title="${title}" aria-label="${label} ${esc(value)}，查看估值走势">${content}</button></div>`
    }
    return `<div class="quote-extra" title="${esc(tip+hint)}">${content}</div>`
  }).join('')
}
function quote(b){
  const d=digits(b),ok=b.prev>0&&b.last>0
  const diff=ok?b.last-b.prev:null
  const pair=(label,v,cls='')=>`<div><span>${label}</span><strong class="${cls}">${v}</strong></div>`
  const price=(label,p)=>pair(label,p?num(p,d):'—',p>0?tone(p-b.prev):'')
  const entry=groupRow(L.selected),hkStock=selectedHK()
  const saved=L.personal.includes(L.selected)
  const star=starButton('watchStar',L.selected,b.name,saved,'title-star')
  const parent=!L.index&&/^[15]/.test(L.selected)&&I.parent(L.selected)
  const cycle=S.info.library?.trading?.[L.selected]
  const bridge=S.info.library?.lof?.[L.selected]?button('page','funds/lof/'+L.selected,'场内 LOF · 净值走势'+icon('right',13),'index-parent','查看上市基金净值与收益走势'):
    S.info.library?.funds[L.selected]?button('page','etf/'+L.selected,'ETF 库'+(cycle?' · '+cycle:'')+(parent?' · '+esc(parent.name):'')+icon('right',13),'index-parent','查看基金概况与成分股'):parent?button('openIndex',parent.symbol,'跟踪 '+esc(parent.name)+icon('right',13),'index-parent','查看'+parent.name+'及对应 ETF'):''
  return `<div class="quote-top"><div>
      <div class="quote-name"><h2>${esc(b.name)}</h2>${tag(b.code.slice(0,2).toUpperCase(),'soft')}<span>${b.code.slice(2)}${hkStock?' · 港元':''}</span>${!own()?star:""}</div>
      ${bridge||(entry?'<div class="industry">'+(entry.weight?esc(L.group)+" 第 "+entry.rank+" 位 · "+entry.weight+"%":esc(entry.role))+"</div>":'')}<div class="last ${tone(diff)}"><b>${b.last?num(b.last,d):'—'}</b><div><span>${signed(diff,d)}</span><span>${ok?signed(100*diff/b.prev)+'%':'—'}</span></div></div>
    </div><div class="stat-grid quote-stats">
       ${price('今开',b.open)}${price('最高',b.high)}${price('最低',b.low)}${pair('昨收',b.prev?num(b.prev,d):'—')}
       ${pair('成交量',lots(b.volume,hkStock))}${pair('成交额',b.amount!=null?cash(b.amount)+(hkStock?'港元':'元'):'—')}
       ${pair('换手率',percent(b.turnover))}${pair('振幅',percent(b.amplitude))}
       ${extraStats(b)}
     </div></div>`
}
function depth(b){
  if(b.depth===false){
    const at=b.valuation_at?.slice(5,16).replace('T',' ')
    return `<div class="section-top"><h2>港股概况</h2><small>港元</small></div>
      <div class="facts hk-quote">${row('总市值',reading(b,'market_cap'))+row('流通市值',reading(b,'float_cap'))+
        row('PE (TTM)',reading(b,'pe'))+row('静态 PE',reading(b,'pe_static'))+row('PB',reading(b,'pb'))+
        row('每手股数',b.lot_size?num(b.lot_size,0)+' 股':'—')+row('均价',reading(b,'average'))+row('量比',reading(b,'ratio'))}</div>
      <p class="hk-hint">${at?'PB 来自东方财富 · '+esc(at)+'。':b.pb?'':'PB 暂缺。'}公开港股行情可能延迟，暂无有效五档。</p>`
  }
  if(b.offline)return '<div class="section-top"><h2>五档盘口</h2></div>'+empty('联网后可查看盘口')
  const d=digits(b)
  const names='一二三四五'
  const av=b.asks,bv=b.bids
  const total=side=>side.reduce((a,r)=>a+(r?.[1]||0),0)
  const buy=total(bv),sell=total(av),sum=buy+sell
  const max=Math.max(1,...av.concat(bv).map(r=>r?.[1]||0))
  const make=(a,bid)=>a.map((level,j)=>{
    const i=bid?j:4-j
    return `<div class="depthrow ${bid?'bid':'ask'}${!i?' best':''}"><span>${bid?'买':'卖'}${names[i]}</span>
      <strong class="${level?tone(level[0]-b.prev):''}">${level?num(level[0],d):'—'}</strong>
      <b><i style="width:${level?Math.max(2,100*level[1]/max):0}%"></i><span>${level?num(level[1],0):'—'}</span></b></div>`
  }).join('')
  return `<div class="section-top"><h2>五档盘口</h2><small>单位 · 手</small></div>
     <div class="depthlabels"><span>档位</span><span>价格</span><span>委托量</span></div>
     ${make(av.slice().reverse(),false)}
     <div class="spread"><span>买卖价差</span><b>${av[0]&&bv[0]?num(av[0][0]-bv[0][0],d):'—'}</b></div>
     ${make(bv,true)}
     <div class="bar-share"><div><span class="up">买 ${sum?num(buy/sum*100,1)+'%':'—'}</span>
     <span class="down">卖 ${sum?num(sell/sum*100,1)+'%':'—'}</span></div><i class="ratio${sum?'':' no-orders'}"><i style="width:${sum?100*buy/sum:0}%"></i></i></div>
     <div class="facts">${row('委比',sum?signed((buy-sell)/sum*100)+'%':'—')+row('委差',signed(buy-sell,0)+' 手')+
       row('涨停 / 跌停',(b.upper?num(b.upper,d):'—')+' / '+(b.lower?num(b.lower,d):'—'))+
       row('均价 / 量比',(b.average?num(b.average,d):'—')+' / '+num(b.ratio))+
       row('外盘 / 内盘',reading(b,'outer')+' / '+reading(b,'inner'))}</div>`
}
function liveStudy(){
  const p=study(),model=L.trial?.model||L.cfg?.model
  return L.period==='day'&&model?{...p,model,filters:'g'}:p
}
const showSignals=()=>!!L.trial||L.cfg.signals
// 临时试看只改变当前渲染，不写入 gl.view.day，也不改组合研究参数。
export function tryStudy(code,model){
  if(!/^(?:[036]\d{5}|920\d{3})$/.test(code)||!Object.hasOwn(S.info.trends,model))return
  $('#drawer').close()
  if(S.page!=='live'||!L.detail||L.selected!==code){
    location.hash='#live/quote/'+code+'/day/study-'+model
    return
  }
  const before=L.trial||{period:L.period,skip:L.skip,open:$('#studyToggle').open}
  L.period='day'
  L.skip=0
  address()
  configure({...before,model})
  paint()
  loadTape(true)
  preview(liveBook())
}
function stopStudy(){
  const trial=L.trial
  if(!trial)return
  L.period=trial.period
  L.skip=trial.skip
  address()
  configure()
  if(L.period!=='day')$('#studyToggle').open=!!trial.open
  paint()
  loadTape(true)
  preview(liveBook())
}
const needsTrace=()=>L.period==='day'&&!fund()&&(showSignals()||L.cfg.panels.some(k=>k==='activity'||k==='flow'))
function traceKey(b){
  return b?[b.code,b.quote_at.slice(0,10),liveStudy().model,liveStudy().flow].join('/'):''
}
function activeTrace(){
  if(!needsTrace()||L.error||L.trace?.key!==traceKey(liveBook()))return null
  return L.trace?.points
}
function redrawStudy(){
  chartControls()
  paint()
}
async function preview(b){
  const el=$('#signalStrip')
  if(!el||L.stopped||listing()||(!$('#studyToggle')?.open&&!needsTrace()))return
  const id=L.previewID=(L.previewID||0)+1
  if(!b||L.error||fund()){
    el.hidden=true;el.innerHTML='';return
  }
  el.hidden=false
  if(el.dataset.code!==b.code){
    el.dataset.code=b.code;el.textContent='核对日线条件…'
  }
  try{
    const fields=['code','quote_at','open','last','high','low','prev','volume','amount']
    const payload=Object.fromEntries(fields.map(k=>[k,b[k]]))
    const key=traceKey(b)
    if(L.period==='day'&&L.trace?.key!==key)payload.overlay={model:liveStudy().model,flow:liveStudy().flow}
    const a=await api('indicator',payload)
    if(id!==L.previewID||el!==$('#signalStrip')||a.code!==L.selected||(!$('#studyToggle')?.open&&!needsTrace())||key!==traceKey(liveBook()))return
    const p=liveStudy(),m=p.model
    const sig=a.signals[m],recent=a.latest[m]
    const trend=sig?sig+(sig==='G'?' · 转强':' · 转弱'):recent?recent[0]+' 区间':'未触发'
    const flow=a.flows[p.flow],status=b.offline?'历史收盘':a.closed?'日线快照':'未收盘试算'
    const fresh=!quoteIssue(b)
    if(a.trace)L.trace={key,points:new Map(a.trace.map(([d,event,activity,flow])=>[d,{event,activity,flow}]))}
    if(L.trace?.key===key){
      if(fresh)L.trace.points.set(a.date,{event:sig,activity:a.activity,flow,partial:!a.closed})
      else L.trace.points.delete(a.date)
      if(L.period==='day'){

        paint()
      }
    }
    const ok=sig==='G'&&(['g','gf'].includes(p.filters)||a.activity>=p.activity)&&(['g','ga'].includes(p.filters)||flow>p.floor)
    const link=button('page','strategies/'+m,'看规则 '+icon('right',12),'link')
    el.innerHTML=`<span class="signal-tag ${!fresh||!a.closed?'warntext':''}">${status}${!fresh?' · 时间待核':ok?' · 同日达标':''}</span>
     <span title="${S.info.models[m]}${recent?' · 最近触发 '+recent[1]:''}">趋势 <b class="${sig==='G'?'up':sig==='S'?'down':''}">${trend}</b></span>
     <span title="活跃度 ≥ ${p.activity}">活跃度 <b class="${a.activity>=p.activity?'active-val':''}">${num(a.activity)}</b></span>
     <span title="${S.info.flows[p.flow]}，日线估算，不能换算为净额">资金估计 <b class="${tone(flow)}">${signed(flow)}</b></span>${link}`
  }catch(e){
    if(id!==L.previewID||el!==$('#signalStrip'))return
    el.textContent='日线试算暂不可用 · '+e.message
    if(L.trace){L.trace=null;redrawStudy()}
  }
}

function sourceTime(b){
  if(!b?.trading||b.offline||b.closing)return ''
  const status=quoteIssue(b),age=quoteAge(b)
  return status||'来源时间差 '+Math.max(0,Math.round(age))+' 秒'
}
function clockMark(b){
  return b?.trading&&!b.offline&&!b.closing?
    `<span id="quoteAge" class="${quoteIssue(b)?'warntext':''}">${sourceTime(b)}</span>`:''
}

function updateRowClocks(){
  for(const el of $$('[data-quoted]')){
    const b=L.books.get(el.dataset.quoted)
    const notice=quoteIssue(b)
    if(el.textContent!==notice){
      el.innerHTML=freshness(b)
      const row=el.closest('tr')
      if(row){row._quote=null;row.querySelector('.q-spark')?.classList.toggle('is-old',!!notice)}
    }
  }
}

// Update timestamp labels only. Avoid sorting, replacing rows or redrawing the chart every second.
function tickClock(){
  if(L.stopped||document.hidden)return
  if($('#drawer[open] #quoteAlerts'))alerts.dispatchEvent(new Event('status'))
  if(!L.packet?.trading)return
  if(performance.now()>=L.nextAgeCheck){
    marketStatus()
    updateRowClocks()
  }
  const changed=(L.packet.indices||[]).map(b=>quoteIssue(b)?1:0).join('')
  if(changed!==L.indexAlerts){L.indexAlerts=changed;indexStrip()}
  const b=liveBook(),age=$('#quoteAge')
  if(!age||!b||listing())return
  const label=sourceTime(b),stale=!!quoteIssue(b)
  if(age.textContent!==label)age.textContent=label
  age.classList.toggle('warntext',stale)
  if(stale){
    const tag=$('#signalStrip .signal-tag')
    if(tag&&!tag.textContent.includes('待核')){
      tag.textContent='报价待核 · 暂停试算'
      tag.classList.add('warntext')
    }
    const d=b.quote_at.slice(0,10)
    if(L.trace?.points?.get(d)?.partial){L.trace.points.delete(d);if(L.period==='day')paint()}
  }
}

function display(){
  state();watchRows()
  if(listing())return
  // The toolbar outlives the quote panel when changing rows or pages.
  const volume=$('.detail-nav .pv-launch')
  if(volume)volume.dataset.v=L.selected
  const b=liveBook()
  const missing=L.error||Object.keys(L.packet?.issues||{}).some(k=>k.slice(2)===L.selected)
  const panel=$('#drawer[open] #quoteDetails')
  if(panel&&panel.dataset.code!==L.selected)$('#drawer').close()
  else if(panel&&!b&&missing)panel.dispatchEvent(new Event('unavailable'))
  const toggle=$('#studyToggle')
  if(toggle)toggle.hidden=fund()

  if(L.index){
    I.right(L,b,depth)
    if(primary()){
      css($('#quote'),indexSummary(L.index,b))
      const closed=b?.closing
      const detail=!b?(L.loading?'正在读取指数…':'暂无有效报价'):
        (closed?'收盘日期 ':'来源时间 ')+'<strong>'+b.quote_at.slice(0,19).replace('T',' ')+'</strong>'
      const note=!b?'':closed?L.index.mode==='daily'?(L.index.provider==='CNI'?'国证指数':'中证指数')+(L.index.closeOnly?' · 仅提供收盘走势':' · 日终更新'):'日 K 参考值':
        L.error?'上次快照':!L.auto?'已暂停':b.trading?'每 '+L.delay+' 秒刷新':'仅显示快照'
      css($('#stamp'),'<span>'+detail+'</span>'+(note?'<span>'+note+'</span>':'')+clockMark(b)+
        (b?.flags?.length?'<span class="warntext">'+esc(b.flags.join(' · '))+'</span>':''))
      return
    }
  }
  preview(b)
  if(!b){
    const reason=L.packet?.issues?.[symbol(L.selected)]
    const note=reason==='无有效最新价'?securityName(L.selected)+' '+L.selected+' · 暂无有效报价':'本次未取得该股报价，其他股票可继续查看'
    css($('#quote'),missing?empty(L.packet?.offline?'该股没有内置日线，请联网后重试':note):loading('正在读取最新价与量额…'))
    if(!L.index)css($('#depth'),missing?empty(selectedHK()?'暂无港股概况':'暂无盘口'):loading(selectedHK()?'正在读取港股概况…':'正在读取五档…'))
    css($('#stamp'),'')
    return
  }
  css($('#quote'),quote(b));if(!L.index)css($('#depth'),depth(b))
  const msg=b.flags.filter(s=>!s.includes('仅快照')&&s!=='非当日'&&!s.includes('来源时间滞后'))
  const trading=b.trading??L.packet?.trading
  if(trading&&b.flags.includes('非当日'))msg.push('非当日快照')
  const replay=S.info.available?.replay&&S.info.symbols[L.selected]?button('stock',L.selected+':'+S.info.end,icon('bars',14)+'历史复盘','replay-link','打开'+b.name+'的历史复盘'):''
  const paused=b.offline?'内置日线':L.error?'上次快照':!L.auto?'已暂停':trading?'每 '+L.delay+' 秒刷新':'仅显示快照'
  const stock=assetType(b)==='stocks'&&!globalThis.GuanlanMobile
  const finance=stock&&S.info.quoteDetails?button('quoteDetail',L.selected+':report','财务分析','link quote-finance','查看财报、历年趋势和盈利质量'):''
  const flow=stock&&S.info.capitalFlow&&/^[036]\d{5}$/.test(L.selected)?button('page','strategies/flow/'+L.selected,'资金流向','link quote-flow','查看'+b.name+'资金流向'):''
  const detail=S.info.quoteDetails&&!globalThis.GuanlanMobile?button('quoteDetail',L.selected,'更多数据'+icon('right',13),'link quote-more',assetType(b)==='funds'?'更多数据 · 参考净值、份额与盘口':'更多数据 · 估值、股本、盘口和财务分析'):''
  if(panel&&panel.dataset.code===L.selected)panel.dispatchEvent(new CustomEvent('snapshot',{detail:{book:b,paused}}))
  css($('#stamp'),`<span>${b.offline?'数据日期':S.info.mobile?'来源时间':'腾讯行情'} <strong>${b.offline?b.quote_at.slice(0,10):b.quote_at.slice(0,19).replace('T',' ')}</strong></span>
   <span class="status-wrap">${paused}${quickSpeed("detailDelay")}</span>${clockMark(b)}${msg.length?'<span class="warntext">'+esc(msg.join(' · '))+'</span>':''}${replay||detail||flow?'<div class="quote-links">'+replay+finance+flow+detail+'</div>':''}`)
}
const fund=()=>primary()?(L.index.closeOnly?'close-index':selectedHK()?'hk-index':'index'):selectedHK()||/^[15]/.test(L.selected)
function configure(trial=null){
  if(L.trial||trial){
    L.trial=trial
    L.previewID=(L.previewID||0)+1
    const strip=$('#signalStrip')
    if(strip){strip.dataset.code='';strip.hidden=true;strip.innerHTML=''}
    const nav=$('.detail-nav')
    if(nav)nav.outerHTML=detailHeader()
  }
  L.cfg=loadProfile(L.period,fund())
  L.raw=null
  L.focusTime=null
  if(L.period==='day')$('#studyToggle').open=showSignals()&&!fund()
  chartControls()
}
function chartControls(){
  if(!$('#chartControls'))return
  const basis=!isDay()||primary()?'':selectedHK()?`<select id="basis" class="compact" aria-label="港股复权方式">${opts(bases,S.adjust)}</select>`:priceMenu('basis',S.adjust,S.marks,fund())
  const bars={line:'分时',day:'日 K',week:'周 K',month:'月 K'}
  if(primary()&&L.index.mode==='daily')delete bars.line
  if(primary()&&L.index.closeOnly)Object.assign(bars,{day:'日线',week:'周线',month:'月线'})
  const minutes={'':'分钟',m1:'1 分',m5:'5 分',m15:'15 分',m30:'30 分',m60:'60 分'}
  const minute=primary()&&L.index.mode!=='cn'?'':`<select id="minute" class="compact ${/^m\d/.test(L.period)?'selected':''}" aria-label="分钟周期">${opts(minutes,L.period)}</select>`
  const toggle=L.period==='day'&&!fund()?`<button class="gs-switch" data-a="toggleStudy" aria-pressed="${showSignals()}" title="在日 K 叠加趋势标记并显示策略试算">G/S</button>`:''
  css($('#chartControls'),`<div class="periodline">${segment('period',bars,L.period)}${minute}${toggle}${basis&&!selectedHK()?button('distribution','',fund()?'分红折算':'分红送转','dividend-link'):''}${basis}</div>${chartTools()}`)
  if($('.middle')?.classList.contains('expanded'))expandChart($('.middle'),true)
  const intra=L.period==='line'
  css($('#chartActions'),paneButtons(L.period,L.cfg,fund())+(intra?'':zoomBar()))
  css($('#chartBottom'),intra?'':scrubBar())
  css($('#studyToggle summary span'),esc(S.info.models[liveStudy().model])+' '+icon('down',14))
  bindSize($('#tape'),L.cfg)
  $('#tape').classList.toggle('time-line',intra)
  updateZoom(liveView()||windowOf(0,0))
}
function liveView(){
  if(L.period==='line'||!L.raw?.length)return null
  const view=windowOf(L.raw.length,L.cfg.count,L.skip)
  if(L.data?.history)view.history=L.data.history
  return view
}
function earlierHistory(manual=false){
  const view=liveView()
  if(!view||L.loading||!isDay())return
  if((view.history==='recent'&&(manual||view.start===0))||(manual&&view.history==='partial'))loadTape(true,true)
}
function move(next,all=false,requested=0){
  const view=liveView()
  if(!view||view.total!==next.total)return
  if(next.count!==view.count||all||requested){
    L.cfg=saveProfile(L.period,{...L.cfg,count:zoomCount(view,next,all,requested)},fund())
  }
  L.skip=next.skip
  paint(true)
  earlierHistory(all||requested>view.total)
}
function apply(cfg){
  const refreshModel=L.cfg.model!==cfg.model
  if(L.trial&&(refreshModel||cfg.signals!==L.cfg.signals)){
    L.trial=null
    const nav=$('.detail-nav')
    if(nav)nav.outerHTML=detailHeader()
  }
  const daily=L.period==='day'&&!fund()
  L.cfg=cfg
  if(daily)$('#studyToggle').open=showSignals()
  if(refreshModel)L.trace=null
  chartControls()
  if(isDay()&&L.data?.basis!==chartBasis())loadTape(true)
  else{paint();earlierHistory(cfg.count===0)}
  if((needsTrace()||refreshModel)&&liveBook())preview(liveBook())
}
function legend(r){
  if(!r)return
  const d=digits(liveBook()||L.data),{main,lengths,hidden}=L.cfg
  const ma=['ma','ema'].includes(main)
  const colors=L.period==='line'?
    primary()?`<span style="color:var(--blue)">点位 ${num(r.c,d)}</span>`:
    `<span style="color:var(--blue)">价格 ${num(r.c,d)}</span><span style="color:var(--gold)">均价 ${num(r.avg,d)}</span>`:
    overlays(main,lengths).map(([k,t],i)=>{
      const n=lengths[i],on=!hidden.includes(n)
      return ma?`<button data-a="ma" data-v="${n}" class="${on?'':'off'}" aria-pressed="${on}" style="color:${inks[i]}">${t} <b>${num(r[k],d)}</b></button>`:
        `<span style="color:${inks[i]}">${t} <b>${num(r[k],d)}</b></span>`
    }).join('')
  css($('#maLabels'),`<span>${r.time}</span>`+colors)
}
function paint(reuse=false){
  const host=$('#tape')
  if(listing()||!host||!L.data||(L.data.index?L.data.code:L.data.code.slice(2))!==L.selected||L.period!==L.data.period||chartBasis()!==L.data.basis)return
  S.stopPlot?.()
  const b=liveBook()
  if(!reuse||!L.raw)L.raw=buildTape(L.data,b,activeTrace(),L.cfg.lengths,L.cfg)
  const raw=L.raw
  const view=liveView()
  if(view){L.skip=view.skip;updateZoom(view)}
  legend(raw[(view?.end||raw.length)-1])
  const p=liveStudy()
  const matched=!b||L.data.date===b.quote_at.slice(0,10)
  const {warning,anchor,source,basis}=L.data
  const hkMinute=selectedHK()&&L.period!=='line'&&!isDay()
  const extra=[warning,raw.at(-1)?.disputed?'快照量额待核，暂用原分时':'',!matched?'与报价日期不同':'',hkMinute?'分钟量额与日线口径可能不同':''].filter(Boolean).join(' · ')
  const scale=primary()?'':selectedHK()&&isDay()?bases[basis]:anchor?bases[basis]+'基准 '+date(anchor)+(basis==='hfq'?' · 盘口为实价':''):''
  $('#chartSource').classList.toggle('adjusted-note',isDay())
  const range=L.data.historyStart?date(L.data.historyStart)+' – '+date(L.data.date):date(L.data.date)
  const progress=L.data.history==='loading'?'<span role="status">正在加载更早的日线…</span>':
    L.data.refreshFailed?'<span class="warntext">更新失败，保留上次读数　'+button('retryTape','','重试','link')+'</span>':
    L.data.history==='partial'?'<span class="warntext">早期日线未取全　'+button('retryHistory','','重试','link')+'</span>':''
  css($('#chartSource'),`<span>${esc(source)} · ${range}</span>${progress}${L.cfg.logPrice?'<span id="priceScaleNote"></span>':''}${scale?'<span class="basis-note">'+esc(scale)+'</span>':''}${extra?'<span class="warntext">'+esc(extra)+'</span>':''}`)
  S.stopPlot=watchPlot(host,(el,w,h)=>{
    const focusTime=L.focusTime
    L.focusTime=null
    return tapeChart(el,w,h,raw,{book:b,period:L.period,cfg:L.trial?{...L.cfg,signals:true}:L.cfg,focusTime,count:L.cfg.count,
      onScale:label=>{const note=$('#priceScaleNote');if(note)note.textContent=label},
      data:L.data,marks:!primary()&&S.marks,onHover:legend,offset:L.skip,threshold:p.activity,flowLabel:S.info.flows[p.flow],floor:p.floor})
  })
}
async function loadTape(force=false,earlier=false){
  if(L.stopped||document.hidden||listing())return
  const code=L.selected,p=L.period,basis=chartBasis()
  const key=code+p+basis
  const quoted=liveBook()?.quote_at
  const throttle=p==='line'?4000:isDay()?historyRefreshDelay(L.data,quoted):12000
  if(!force&&L.failedChart?.key===key&&L.failedChart.until>Date.now()&&(!L.data||L.data.key===key))return
  if(L.loading===key){if(L.data?.key===key)paint();return}
  if(!force&&L.data&&L.data.key===key&&(Date.now()-L.time)<throttle){paint();return}
  const full=isDay()&&L.data?.key===key&&(earlier||L.data.extended)
  L.loading=key
  const id=++L.nonce
  if(earlier&&full){
    L.data.history='loading'
    L.data.refreshFailed=false
    paint(true)
  }
  if(L.data?.key!==key){
    S.stopPlot?.()
    L.data=L.raw=null
    updateZoom(windowOf(0,0))
    css($('#maLabels'),'');css($('#chartSource'),'')
    css($('#tape'),loading('正在读取'+periods[p]+'…'))
  }
  try{
    const tape=await api((primary()?'index-tape':'tape')+'?code='+code+'&period='+p+'&basis='+basis+(full?'&history=all':''))
    if(id!==L.nonce||L.stopped)return
    if(full&&!coversHistory(tape,L.data))throw Error('早期日线暂不可用')
    L.failedChart=null;L.data={...tape,key,quoted,extended:full};L.time=Date.now()
    if(!primary()&&recordHistory(tape))display()
    if(!S.info.mobile&&p==='line'&&L.grid.showSpark&&isFavorite(code)&&!primary())mini.seed(code,tape)
    if(primary()&&tape.reference){
      if(L.index.mode==='daily')L.books.set(code,tape.reference)
      else if(!L.books.has(code))I.closes.set(code,{book:tape.reference,until:Date.now()+600000})
      display()
    }
    paint()
  }catch(err){
    if(id!==L.nonce||L.stopped)return
    L.failedChart={key,until:Date.now()+30000}
    if(full&&L.data?.key===key){
      if(earlier){
        Object.assign(L.data,{history:'partial',extended:true,quoted})
        L.time=Date.now()
      }
      else L.data.refreshFailed=true
      paint(true)
      return
    }
    if(!L.data)css($('#tape'),empty(err.message)+button('retryTape','','重新加载','link')+
      (selectedHK()&&p!=='line'&&!isDay()?button('period','line','查看分时','link'):'')+
      ((S.info.mobile||primary()||selectedHK())&&!isDay()?button('period','day','查看日 K','link'):''))
    css($('#chartSource'),`<span class="warntext">图表更新失败 ${L.data?'· 保留上次读数':''}</span>`)
  }finally{
    if(id===L.nonce){
      L.loading=null
      if(primary()&&!liveBook())display()
      if(!full&&!L.failedChart)earlierHistory()
    }
  }
}
// Use the quote server clock. The client may be in a different time zone.
// On a non-trading day wake once at the next 09:30 to check the new session.
export function pollDelay(packet,seconds,elapsed=0,failed=false){
  const regular=Math.max(1000,seconds*1000-elapsed)
  if(failed||packet?.offline)return Math.max(15000,regular)
  if(!packet||packet.trading)return regular
  const time=new Date(Date.parse(packet.received)+8*3600000)
  if(!Number.isFinite(time.getTime()))return Math.max(15000,regular)
  const minutes=time.getUTCHours()*60+time.getUTCMinutes()
  const checkpoints=packet.markets?.hk?[570,691,721,731,780,901,931,961,971]:[570,691,780,901,931]
  const next=packet.session==='休市日'?2010:(checkpoints.find(t=>t>minutes)??2010)
  return Math.max(5000,((next-minutes)*60-time.getUTCSeconds()+1)*1000-elapsed)
}
function nextPoll(){
  clearTimeout(L.timer)
  if(L.stopped||!L.auto||document.hidden||!quotesVisible())return
  const elapsed=performance.now()-(L.packet?.trading||L.error?L.started:L.receivedAt)
  L.timer=setTimeout(()=>refresh(false),pollDelay(L.packet,L.delay,elapsed||0,!!L.error))
}
function applyBooks(p){
  for(const k of Object.keys(p.issues||{}))L.books.delete(k.slice(2))
  for(const [i,incoming] of p.books.entries()){
    const code=incoming.code.slice(2),old=L.books.get(code)
    if(old===incoming)continue  // Already handled when its transport batch completed.
    const b=p.books[i]=acceptQuote(incoming,old)
    const rank=inMarket()&&HK.ranks.get(code)
    if(b.pb==null&&rank?.valuation_at&&b.quote_at===rank.quote_at&&b.last===rank.last){
      b.pb=rank.pb;b.valuation_at=rank.valuation_at;b.valuation_source=rank.valuation_source
    }
    if(b.name)L.known.set(code,b.name)
    L.books.set(code,b)
  }
}
function partialQuotes(n){
  let frame=0,painted=-Infinity
  return (part,codes,first)=>{
    if(L.stopped||n!==L.seq)return
    const prior=L.packet||part, issues={...prior.issues}
    for(const code of codes)delete issues[symbol(code)]
    L.packet={...prior,received:part.received,trading:part.trading||prior.trading,
      issues:{...issues,...part.issues},indices:first?part.indices:prior.indices}
    applyBooks(part)
    if(alerts.rules.length)alerts.observe(part.books,part.issues)
    if(!frame)frame=setTimeout(()=>{
      frame=0
      if(L.stopped||n!==L.seq||!L.busy)return
      painted=performance.now()
      L.packet.books=L.watch.map(k=>L.books.get(k)).filter(Boolean)
      display()
    },Math.max(0,220-(performance.now()-painted)))
  }
}
async function requestQuotes(path,signal){
  const packet=recordPacket(await api(path,undefined,signal))
  if(packet.indices?.length){
    const previous=new Map((L.packet?.indices||[]).map(q=>[q.code,q]))
    packet.indices=packet.indices.map(q=>acceptQuote(q,previous.get(q.code)))
  }
  return packet
}
async function refresh(force=true,prepared){
  alerts.sync()
  if(L.stopped||document.hidden||L.busy||!quotesVisible())return
  clearTimeout(L.timer)
  const n=++L.seq
  L.busy=true;L.started=performance.now();state()
  const waitForBook=S.info.mobile&&isDay()
  if(!waitForBook&&(force||!L.data))loadTape(force)
  try{
    const p=prepared||(L.index?await requestQuotes('index-snapshot?code='+L.index.symbol):await quoteBatches(L.watch,requestQuotes,()=>!L.stopped&&n===L.seq,requestIndices(),S.info.mobile?null:partialQuotes(n)))
    if(L.stopped||n!==L.seq)return
    L.packet=p;L.receivedAt=performance.now();L.error=''
    if(L.index){
      for(const i of I.items)if(i.mode!=='daily')L.books.delete(i.symbol)
      for(const q of p.indices)L.books.set(q.code,q)
    }
    applyBooks(p)
    if(!S.info.mobile)alerts.observe(p.books,p.issues)
    if(waitForBook)loadTape(force||L.data?.warning==='暂缺今日快照')
    else if(!force&&L.data)loadTape(false)
    else paint()
  }catch(err){
    if(n!==L.seq||L.stopped)return
    L.error=err.message
    for(const book of [...L.books.values(),...(L.packet?.indices||[])])book.refreshFailed=true
    if(alerts.rules.length)alerts.missing(L.watch)
    if(waitForBook)loadTape(force)
  }finally{
    if(n===L.seq&&!L.stopped){
      L.busy=false
      display()
      if(L.alignAfterQuotes===L.selected&&L.detail)revealSelected()
      L.alignAfterQuotes=null
      nextPoll()
    }
  }
}
// Folder IDs start with g. A separate p segment preserves the search origin
// across browser Back, refreshes and jumps outside the current column.
// Links from research panels should keep the watchlist available for ↑ and ↓.
// Searches within the quote board have a specific return path of their own.
export function linkedWatch(hash,codes=L.personal,market=L.grid?.market||'all'){
  const match=/^#live\/quote\/(\d{5,6})\/([a-z0-9]+)$/.exec(hash)
  if(!match||!valid(match[1])||!Object.hasOwn(periods,match[2])||!codes.includes(match[1])
     ||!marketCodes([match[1]],market).length)return hash
  return '#live/'+match[1]+'/'+match[2]+'/my'
}
export function listLocation(id,child){
  const folder=/^g[a-z0-9]{1,32}$/.test(id||'')?id:''
  const page=/^p([1-9]\d{0,4})$/.exec((folder?child:id)||'')
  return {folder,page:page?Number(page[1]):1}
}
function listOrigin(){
  return L.paged&&location.hash.startsWith('#live/list/')?location.hash:null
}
function followQuoteLink(hash){
  const origin=wide()&&listOrigin()
  location.hash=hash
  if(origin)history.replaceState({stockList:origin},'',location.hash)
}
function address(push=false){
  const id=(sectionId(L.group)||'my')+(activeFolder()?'/'+L.folder:'')
  const scope=inMarket()&&(HK.scope!=='all'||HK.page>1)?'/'+HK.scope+(HK.page>1?'/'+HK.page:''):
    L.paged?.page>1?'/p'+L.paged.page:''
  const route=L.index?indexRoute(L.index,L.period,L.selected):L.lookup?'#live/quote/'+L.selected+'/'+L.period:wide()?'#live/list/'+id+scope:mobileList()?'#live':'#live/'+L.selected+'/'+L.period+'/'+id
  if(!L.stopped&&S.page==='live'&&location.hash!==route){
    const origin=push?listOrigin():L.detail&&history.state?.stockList
    history[push?'pushState':'replaceState'](origin?{stockList:origin}:null,'',route)
  }
}
function restart(packet){
  address()
  clearTimeout(L.timer)
  L.busy=false;L.seq++;L.skip=0
  if(!listing())configure()
  display()
  refresh(true,packet)
}
function revealSelected(){
  const box=$('#watchRows'),item=$('.watchrow.active')
  if(!box||!item)return
  const r=item.getBoundingClientRect(),frame=box.getBoundingClientRect()
  if(r.top<frame.top||r.bottom>frame.bottom){
    const center=(frame.height-r.height)/2
    const offset=!S.info.mobile&&innerWidth>=990&&r.height?Math.round(center/r.height)*r.height:center
    box.scrollTop+=r.top-frame.top-offset
  }
  if(r.left<frame.left||r.right>frame.right)box.scrollLeft+=r.left-frame.left-(frame.width-r.width)/2
}
function select(k){
  if(!L.watch.includes(k))return
  const entering=listing()
  L.selected=k;L.skip=0
  if(L.index){
    if(primary())L.period=supportedPeriod(L.index,L.period)
    I.alignFund=!primary()
    const nav=$('.detail-nav')
    if(nav)nav.outerHTML=detailHeader()
    L.data=null;L.loading=null;L.nonce++
  }
  if(entering){L.edit=false;HK.cancel();clearTimeout(L.hkInput)}
  setDetail(true);address(entering)
  configure()
  display()
  revealSelected()
  if(!liveBook()&&!L.index)restart()
  else loadTape(true)
}
// Keep the first list as a way out when jumping between a search result and its index.
function liveOrigin(){
  return location.hash.startsWith('#live/')?location.hash:'#live/list/'+(sectionId(L.group)||'my')
}
function openIndex(value){
  const marked=I.starred&&!indexStars.has(I.last)&&indexStars.ids[0]
  const [id,code]=(value||marked||I.last||(inMarket()?'hkHSI':'sh000001')).split('/')
  const item=I.get(id)
  if(!item)return
  const selected=item.funds.some(f=>f.code===code)?code:id
  if(!L.index){
    savePosition()
    if(!L.lookup||!L.lookupBack?.startsWith('#live/index/'))I.back=liveOrigin()
    I.query=I.section='';I.position=0
  }else if(L.index.symbol===id){
    if(selected!==L.selected)select(selected)
    return
  }
  followQuoteLink(indexRoute(item,L.index?L.period:'day',selected))
}
function matches(value){
  const current=Object.fromEntries(Object.values(S.info.groups).flat().map(r=>[r.code,r.name]))
  const names={...current,...L.hkCore,...Object.fromEntries(L.known)}
  return matchingSymbols(value,names,S.info.symbols,L.hkNames,L.group===hkGroup?'hk':L.grid.market)
}
function paintHKFooter(){
  const foot=$('#gridFoot')
  if(!inMarket()||!foot||foot.contains(document.activeElement)&&document.activeElement.id==='hkPage')return
  const missing=Object.keys(L.packet?.issues||{}).length
  css(foot,marketFooter(HK,missing))
}
function updateMarket(target=''){
  if(!inMarket()||L.stopped)return
  const field=$('#hkQuery'),focus=field&&document.activeElement===field
  const start=field?.selectionStart,end=field?.selectionEnd
  const horizontal=$('#quoteScroll')?.scrollLeft||0
  setGroup(hkGroup,target,true)
  if($('#quoteScroll'))$('#quoteScroll').scrollLeft=horizontal
  if(focus&&$('#hkQuery')){
    $('#hkQuery').focus({preventScroll:true})
    $('#hkQuery').setSelectionRange(start,end)
  }
  if(target)revealSelected()
}
function loadHKNames(search=false){
  if((!search&&!includeHK())||L.namesRetry>Date.now())return
  L.namesPromise??=api('hk-names').then(data=>{
    HK.install(data)
    L.hkNames=HK.names
    L.namesRetry=Date.now()+(HK.stale?60000:6*3600000)
    if(L.initialPage){HK.page=L.initialPage;L.initialPage=0}
  }).catch(()=>{
    HK.failure=!HK.ready;HK.stale=HK.ready;L.namesRetry=Date.now()+60000
  }).finally(()=>{
    L.namesPromise=null
    if(inMarket()&&!L.stopped&&!L.detail){
      const current=$('#hkQuery')
      if(current&&current.value!==HK.query)HK.show(HK.scope,current.value)
      updateMarket(L.detail?L.selected:'')
    }
  })
  return L.namesPromise
}
function filterMarket(text,open=false){
  if(!inMarket()||L.stopped||!wide())return
  clearTimeout(L.hkInput)
  HK.show(HK.scope,text.trim())
  L.positions.delete(posKey())
  updateMarket()
  if(open&&L.watch.length)select(watchOrder()[0])
}
function turnMarketPage(page){
  if(!inMarket()||!wide())return
  clearTimeout(L.hkInput)
  savePosition()
  HK.go(page)
  L.positions.delete(posKey())
  updateMarket()
}
// Decide the destination from exactly the snapshot that will be displayed.
// For quote-dependent orders, choosing a code before the final batch arrives
// can jump to the last row instead of the first, skipping the entire page.
export async function pageLanding(codes,grid,{backward=false,names,request,active,indices}){
  const needsBook=grid.order&&grid.order!=='code'
  const packet=needsBook?await quoteBatches(codes,request,active,indices):null
  if(!active()||needsBook&&!packet)return null
  const books=new Map((packet?.books||[]).map(b=>[b.code.slice(2),b]))
  const order=ordered(codes,books,grid,names)
  return {code:order.at(backward?-1:0),packet}
}
function cancelPageTurn(){
  if(!L.pageTurn)return
  L.pageTurn.abort()
  L.pageTurn=null
  const picker=$('#stockPage')
  if(picker){
    picker.removeAttribute('aria-busy')
    picker.closest('.stock-page').firstElementChild.textContent=columnOrder.counts?'全栏快照':columnOrder.sort?'全栏排序':'本页排序'
  }
}
async function turnStockPage(page,backward=false){
  const p=L.paged
  if(!p||!Number.isInteger(page)||page<1||page>p.pages)return
  cancelPageTurn()
  if(page===p.page)return
  if(!L.detail){columnOrder.cancel();setGroup(L.group,'',false,page);return}
  if(columnOrder.sort){
    const rows=p.codes.slice((page-1)*p.size,page*p.size)
    setGroup(L.group,rows.at(backward?-1:0),false,page)
    return
  }
  const pending=L.pageTurn=new AbortController()
  const active=()=>L.pageTurn===pending&&!L.stopped&&L.detail&&L.paged===p
  const picker=$('#stockPage')
  if(picker){
    picker.value=String(p.page)
    picker.setAttribute('aria-busy','true')
    picker.closest('.stock-page').firstElementChild.textContent='加载中…'
  }
  const codes=p.codes.slice((page-1)*p.size,page*p.size)
  try{
    const result=await pageLanding(codes,viewGrid(),{
      backward,names:securityName,active,indices:requestIndices(),
      request:path=>requestQuotes(path,pending.signal)
    })
    if(result&&active())setGroup(L.group,result.code,false,page,result.packet)
  }catch(err){
    if(active())notify('翻页失败 · '+err.message)
  }finally{
    if(L.pageTurn===pending)cancelPageTurn()
  }
}
async function sortMarket(key,force=false){
  if(!inMarket()||!wide()||!HK.count)return
  const grid=viewGrid()
  if(!force)nextSort(grid,key)
  try{
    if(!await HK.applySort(grid,api,paintHKFooter,force)||L.stopped||!inMarket()||!wide())return
    L.positions.delete(posKey())
    if(HK.count<=pageSize){
      watchRows()
      $('#quoteScroll').scrollTop=0
    }else updateMarket()
  }catch(err){notify(err.message)}
}
function lookupFields(){
  return L.index?[$('#idxFind'),$('#idxSuggest')]:[$('#watchInput'),$('#suggest')]
}
function closeResults(){
  finder.close(...lookupFields())
}
function findCompany(){
  const [input,pop]=lookupFields()
  if(!input||!pop)return
  input.dataset.dismissed=''
  L.searchFolder=activeFolder()
  finder.paint(input,pop,S.info,L,()=>loadHKNames(true))
}
export function preferredPeriod(){
  try{
    const saved=localStorage.getItem('gl.period')
    if(Object.hasOwn(periods,saved))return saved
  }catch{}
  return 'day'
}
function openResult(k){
  if(!valid(k))return
  const [input]=lookupFields()
  if(input&&!L.index)input.value=''
  if(input&&L.index)I.change(L,'resetIndex','')
  closeResults()
  if(!L.index&&L.watch.includes(k)){select(k);return}
  if(L.paged?.codes.includes(k)){setGroup(L.group,k);return}
  if(!L.lookup){
    savePosition()
    if(!L.index||!I.back.startsWith('#live/quote/'))L.lookupBack=liveOrigin()
  }
  followQuoteLink('#live/quote/'+k+'/'+(L.detail&&!L.index?L.period:preferredPeriod()))
}
async function saveResult(k){
  if(!valid(k))return
  const folder=activeFolder()
  if(L.personal.includes(k)&&(!folder||folder.codes.includes(k))){notify(folder?'已在这个分组中':'已在个人自选中');return}
  if(!L.personal.includes(k)&&!L.books.has(k)&&!finder.companies?.some(x=>x.code===k)){
    try{
      const p=await api('quotes?codes='+k)
      if(!p.books?.some(b=>b.code===symbol(k)))throw Error('未取得该证券报价')
    }catch(e){notify('无法加入自选 · '+e.message);return}
  }
  if(folder){
    if(activeFolder()!==folder){notify('分组已变动，请重新选择');return}
    const folders=personal.folders.map(g=>g===folder?{...g,codes:[...g.codes,k]}:g)
    await editWatch('folders',{folders,codes:[...new Set([...personal.codes,k])],revision:personal.revision})
    notify('已加入「'+folder.name+'」')
  }else await favorite(k)
  const [input]=lookupFields()
  if(input?.value)findCompany()
}
function commitLookup(save=false){
  const item=finder.choice()
  if(!item)return
  if(item.index){
    if(save){
      indexStars.set(item.code,true)
      notify('已加入星标指数')
    }else openIndex(item.code)
    return
  }
  if(save)return saveResult(item.code)
  openResult(item.code)
}
export function suggestions(){
  if(I.items.length)return findCompany()
  const input=$('#watchInput'),pop=$('#suggest'),value=input.value.trim()
  const lookup=value&&includeHK()&&!/^[0-9.]+$/.test(value)&&!L.hkNames
  const pending=lookup?loadHKNames():null
  const data=matches(value)
  const hint=lookup&&!data.length?(pending?'正在读取港股名称…':!L.hkNames?'名称暂不可用，可输入五位代码':''):''
  pop.hidden=!data.length&&!hint
  css(pop,data.map(([k,n])=>`<button type="button" data-a="addTicker" data-v="${k}">${esc(n)} <small>${symbol(k).slice(0,2).toUpperCase()} ${k}</small></button>`).join('')+
    (hint?'<div class="search-note">'+hint+'</div>':''))
  if(pending)pending.then(()=>{
    if(input===$('#watchInput')&&document.activeElement===input&&input.value.trim()===value)suggestions()
  })
}
export async function addTicker(k){
  if(I.items.length)return k?openResult(k):commitLookup()
  const input=$('#watchInput'),text=input.value
  if(!k){
    if(L.namesPromise&&!matches(text).length)await L.namesPromise
    if(input!==$('#watchInput')||input.value!==text)return
    const candidates=matches(text)
    if(candidates.length>1&&candidates[0][1]===candidates[1][1]){
      input.focus();suggestions();notify('同名股票分属不同市场，请选择代码');return
    }
    k=candidates[0]?.[0]
  }
  if(!valid(k)){notify(includeHK()?'请输入名称、沪深北六位或港股五位代码':'输入沪深北代码或名称，勾选“显示港股”可搜港股名称');return}
  $('#suggest').hidden=true
  input.value=''
  if(L.watch.includes(k)){select(k);return}
  if(L.paged?.codes.includes(k)){setGroup(L.group,k);return}
  if(inMarket()&&hk(k)){
    if(HK.ready&&!Object.hasOwn(HK.names,k)){notify('港元股票名单中未找到 '+k);return}
    setGroup(hkGroup,k);return
  }
  if(L.personal.includes(k)){setGroup('我的自选',k);return}
  if(!own()){
    const g=Object.entries(groups(true)).find(([,l])=>l.some(x=>x.code===k))
    if(g){setGroup(g[0],k);return}
  }
  try{
    const expected=L.group
    const p=await api('quotes?codes='+k)
    if(expected!==L.group||L.stopped||L.personal.includes(k))return
    if(p.books?.[0]?.code!==symbol(k))throw Error('行情代码不匹配')
    await changePersonal('add',k)
    if(expected!==L.group||L.stopped)return
    if(!own()){setGroup('我的自选',k);return}
    rebuildWatch(k);redrawNav()
    L.books.set(k,p.books[0]);L.known.set(k,p.books[0].name)
    const entering=listing()
    L.selected=k;L.edit=false
    setDetail(true,!entering);address(entering)
    restart();revealSelected()
    notify('已加入自选并保存到本机')
  }catch(err){notify('无法加入 · '+err.message)}
}
async function removeTicker(v){
  if(!own()||!L.watch.includes(v))return
  const folder=activeFolder()
  if(folder){
    const folders=personal.folders.map(g=>g===folder?{...g,codes:g.codes.filter(k=>k!==v)}:g)
    await editWatch('folders',{folders,revision:personal.revision})
    notify('已移出分组，仍在全部自选中');return
  }
  if(L.personal.length===1){notify('至少保留一只自选');return}
  const i=L.watch.indexOf(L.selected)
  try{await changePersonal('remove',v)}
  catch(e){notify('未能移除 · '+e.message);return}
  if(L.stopped||!own())return
  L.books.delete(v)
  if(!L.watch.length){setGroup(L.group);return}
  if(!L.watch.includes(L.selected))L.selected=L.watch[Math.min(Math.max(0,i),L.watch.length-1)]
  liveAction('watchRefresh','');restart()
}
function updateGrid(){
  saveGrid(L.grid)
  if(L.stopped||L.index)return
  if(wide())L.positions.delete(posKey())
  if(inMarket()&&wide()){
    HK.cancel()
    if(HK.sort.order&&!['code','name',...fields({...L.grid,order:''})].includes(HK.sort.order)){
      HK.clearSort();updateMarket();return
    }
  }
  liveAction('watchRefresh','')
}
// The same controls are available even when no quote list is mounted.
export function watchPreferences(){
  const indices=S.info.benchmarks||[]
  const active=!L.stopped&&!L.index
  let period='line'
  try{period=localStorage.getItem('gl.period')}catch{}
  if(active)period=L.period
  return {grid:L.grid,delay:L.delay,auto:L.auto,period:Object.hasOwn(periods,period)?period:'line',
    indices:selectedIndices(indices,L.stopped?readChoices():I.choices,!L.stopped&&hkStrip()).length}
}
export function setWatchPreference(key,v){
  if(key==='delay')return liveChange('delay',v)
  if(key==='period'&&Object.hasOwn(periods,v)){
    if(!L.stopped&&!L.index&&!listing()&&L.period!==v)return liveAction('period',v)
    if(!L.index)L.period=v
    remember('gl.period',v)
  }
  if(key==='market'&&['cn','all'].includes(v)){
    if(L.stopped||L.index||L.lookup){
      setMarket(v)
      // Otherwise restoring the Hong Kong group would immediately re-enable its filter.
      if(v==='cn')try{
        if(localStorage.getItem('gl.group')===hkGroup)remember('gl.group','我的自选')
      }catch{}
    }else changeMarket(v,false)
  }
  if(key==='mode')return liveAction('gridMode',v)
  if(['compact','showRange','showSpark'].includes(key)&&typeof v==='boolean'){
    L.grid[key]=v
    updateGrid()
  }
}
export function liveChange(key,v){
  if(L.index&&['idxFind','idxSection','etfOrder'].includes(key)){
    I.change(L,key,v)
    if(key==='idxFind')findCompany()
    if(key==='idxSection')closeResults()
    return
  }
  if(key==='showHK'){changeMarket(v?'all':'cn');return}
  if(key==='hkPage'){turnMarketPage(+v);return}
  if(key==='stockPage')return turnStockPage(+v)
  if(key==='hkQuery'){
    clearTimeout(L.hkInput)
    L.hkInput=setTimeout(()=>filterMarket(v),220)
    return
  }
  if(key==='compactMetric'&&Object.hasOwn(labels,v)&&v!=='price'){
    cancelPageTurn()
    const grid=viewGrid()
    grid.metric=v;grid.order=v;grid.asc=false
    if(L.paged&&columnOrder.sort)return sortColumn('change',grid)
    if(inMarket())L.hkSide=grid
    else saveGrid(L.grid)
    watchRows();revealSelected();return
  }
  if(key==='minute'&&v){liveAction('period',v);return}
  if(['quickDelay','detailDelay','delay'].includes(key)){
    if(v!=='pause'&&!Object.hasOwn(speeds,v))return
    const before=L.auto
    L.auto=v!=='pause'
    if(L.auto)L.delay=+v
    alerts.sync()
    if(!globalThis.GuanlanMobile)remember(pollKey,JSON.stringify({delay:L.delay,auto:L.auto}))
    if(L.stopped)return
    $('.marketline').outerHTML=controls()
    display()
    if(L.auto&&!before)refresh()
    else nextPoll()
  }
  if(key==='basis'){
    if(!Object.hasOwn(bases,v)){
      if($('#basis'))$('#basis').value=S.adjust
      if(v==='distributions')liveAction('distribution','')
      if(v==='marks'){setPriceView(S.adjust,!S.marks);redrawStudy()}
      return
    }
    setPriceView(v);chartControls();loadTape(true)
  }
}
export function liveAction(action,v){
  switch(action){
    case 'idxTab':closeResults();I.change(L,'idxTab',v);break
    case 'etfTab':
      if((v==='stars')!==(I.order==='stars'))I.change(L,'etfOrder',v==='stars'?'stars':I.lastOrder||'amount')
      break
    case 'chooseIndices':
      if(L.stopped)chooseIndices(S.info.benchmarks||[],readChoices(),false,ids=>{I.choices=ids})
      else chooseIndices(I.items,I.choices,hkStrip(),changeIndices,!!(L.index&&I.onlyStars()&&indexStars.ids.length))
      break
    case 'openResult':openResult(v);break
    case 'saveResult':return saveResult(v)
    case 'addSearch':return commitLookup(true)
    case 'openIndex':openIndex(v);break
    case 'resetIndex':I.change(L,'resetIndex','');closeResults();break
    case 'fundTab':I.bookOpen=v==='depth';I.right(L,liveBook(),depth);break
    case 'watchHome':
      if(L.detail&&globalThis.history?.state?.stockList){
        cancelPageTurn()
        history.back()
        break
      }
      if(L.index){location.hash=I.back;break}
      if(L.lookup){location.hash=L.lookupBack||'#live/list/my';break}
      setDetail(false);address();state();break
    case 'hkScope':case 'hkReset':
      if(inMarket()){
        HK.show(action==='hkReset'?'all':v)
        L.positions.delete(posKey());updateMarket()
      }
      break
    case 'hkReload':
      if(inMarket()){L.namesRetry=0;HK.failure=false;loadHKNames();paintHKFooter()}
      break
    case 'columnOrder':return sortColumn(v)
    case 'stockPage':if(L.paged)return turnStockPage(L.paged.page+Number(v));break
    case 'hkStep':turnMarketPage(HK.page+Number(v));break
    case 'hkCancel':HK.cancel();paintHKFooter();break
    case 'hkRerank':return sortMarket(HK.sort.order,true)
    case 'neighbor':{
      if(L.index){
        const xs=primary()?I.hits().filter(h=>!h.fund).map(h=>h.value):I.funds(L).map(f=>f.code)
        if(!xs.length)break
        const i=xs.indexOf(L.selected)
        const next=xs[i<0?0:(i+Number(v)+xs.length)%xs.length]
        if(primary())openIndex(next)
        else select(next)
        break
      }
      const xs=inMarket()&&!L.hkSide&&HK.count>pageSize?HK.rows:watchOrder(),i=xs.indexOf(L.selected)
      if(L.paged&&(i+Number(v)<0||i+Number(v)>=xs.length)){
        const p=L.paged,next=(p.page-1+Number(v)+p.pages)%p.pages
        return turnStockPage(next+1,Number(v)<0)
      }
      const target=xs[(i+Number(v)+xs.length)%xs.length]
      if(inMarket()&&!L.watch.includes(target))updateMarket(target)
      else select(target)
      break
    }
    case 'compareListValues':{
      if(!S.info.disclosedPB||!wide())return
      const picks=watchOrder().filter(k=>valid(k)&&(hk(k)||/^(?:[036]|920)/.test(k))).slice(0,6)
        .map(code=>({code,name:L.books.get(code)?.name||securityName(code)||code}))
      const epoch=S.epoch,order=viewGrid().order
      const key=['pe','pe_static'].includes(order)?order:'pb'
      const basis=picks.some(s=>hk(s.code))?'source':'notice'
      return import('./studies.js').then(({showComparison})=>{
        if(S.epoch===epoch&&!L.stopped)showComparison(picks[0]?.code,picks,picks.length?{key,basis}:null)
      })
    }
    case 'gridMode':
      if(['overview','activity','value','custom'].includes(v)){
        L.grid.mode=v
        if(!fields({...L.grid,order:''}).includes(L.grid.order))L.grid.order=''
        updateGrid()
      }
      break
    case 'gridSettings':
      configureGrid(L.grid,(custom,layout)=>{
        if(custom.join()!==fields(L.grid).slice(1).join()){
          L.grid.mode='custom';L.grid.custom=custom
        }
        Object.assign(L.grid,layout)
        if(!custom.includes(L.grid.order)&&!['name','code','price'].includes(L.grid.order))L.grid.order=''
        updateGrid()
      })
      break
    case 'valueHistory':
    case 'quoteDetail':{
      const [code,history]=v.split(':')
      if(!S.info.quoteDetails||primary()||code!==L.selected)return
      const epoch=S.epoch
      return import('./quotedetail.js').then(({showDetails})=>{
        if(epoch!==S.epoch||code!==L.selected||!liveBook())return
        const b=liveBook(),type=assetType(b)
        showDetails(b,type,extraFields(L.grid,type,selectedHK()),selected=>{
          if(selected)L.grid[type]=selected
          else delete L.grid[type]
          saveGrid(L.grid);display()
        },$('#stamp .status-wrap')?.firstChild?.textContent||'',history,()=>watchOrder().map(k=>L.books.get(k)))
      })
    }
    case 'sideMode':{
      const grid=viewGrid()
      grid.metric=grid.order=v==='pe'?'pe':'change';grid.asc=grid.metric==='pe'
      if(L.paged&&columnOrder.sort)return sortColumn('change',grid)
      if(inMarket())L.hkSide=grid
      else saveGrid(L.grid)
      watchRows()
      break
    }
    case 'watchSort':
      cancelPageTurn()
      columnOrder.cancel()
      if(L.paged&&columnOrder.sort){
        const grid=viewGrid()
        nextSort(grid,v)
        return sortColumn('change',grid)
      }
      if(inMarket()&&wide())return sortMarket(v)
      if(inMarket()){
        const grid=viewGrid()
        nextSort(grid,v);L.hkSide=grid.order?grid:null
      }else{nextSort(L.grid,v);saveGrid(L.grid)}
      watchRows()
      if($('#quoteScroll'))$('#quoteScroll').scrollTop=0
      else revealSelected()
      break
    case 'market':if(['all','hk','cn'].includes(v))changeMarket(v);break
    case 'group':
      if(v==='我的自选'&&activeFolder()){openFolder('');break}
      if(L.index||L.lookup){
        if(sectionId(v)){
          location.hash='#live/list/'+sectionId(v)
          try{localStorage.setItem('gl.group',v)}catch{}
        }
        break
      }
      if(v===hkGroup&&inMarket()){HK.show('all');updateMarket()}
      else setGroup(v)
      break
    case 'favorite':return favorite(v)
    case 'groupInfo':describeGroup();break
    case 'openGroup':{
      $('#drawer').close();const [g,k]=v.split(':')
      setGroup(g,k);if(k&&mobileList())select(k);break
    }
    case 'refresh':refresh();break
    case 'retryTape':loadTape(true);break
    case 'retryHistory':earlierHistory(true);break
    case 'auto':
      liveChange('delay',L.auto?'pause':String(L.delay));break
    case 'manage':L.edit=!L.edit;liveAction('watchRefresh','');break
    case 'watchRefresh':{
      redrawNav()
      const box=$('#quoteScroll')||$('#watchRows'),x=box.scrollLeft,y=box.scrollTop
      $('.watchlist').outerHTML=watchHTML();watchRows()
      const next=$('#quoteScroll')||$('#watchRows')
      next.scrollLeft=x;next.scrollTop=y
      break
    }
    case 'remove':return removeTicker(v)
    case 'selectTicker':select(v);break
    case 'addTicker':addTicker(v);break
    case 'distribution':{
      if(!L.data||L.data.code.slice(2)!==L.selected){notify('请等待 K 线载入');break}
      eventDialog(L.selected,L.data.rows.flatMap(r=>r.events||[]),v,L.data.actionIssue);break
    }
    case 'locateAction':{
      $('#drawer').close()
      const rows=L.data?.rows||[]
      const i=rows.findIndex(r=>r.events?.some(e=>e.date===v))
      if(i!==-1){
        setPriceView(S.adjust,true);L.focusTime=rows[i].time
        L.skip=centered(rows.length,L.cfg.count,i).skip
        redrawStudy();$('#tape')?.scrollIntoView({block:'nearest'})
      }
      break
    }
    case 'endStudy':stopStudy();break
    case 'toggleStudy':$('#studyToggle').open=!$('#studyToggle').open;break
    case 'period':
      if(!Object.hasOwn(periods,v)||v===L.period||primary()&&supportedPeriod(L.index,v)!==v)break
      L.period=v;L.skip=0;address();configure();loadTape(true)
      if(!L.index)remember('gl.period',v)
      if(v==='day')preview(liveBook())
      break
    case 'ma':{
      const old=L.cfg.hidden,hidden=old.includes(+v)?old.filter(x=>x!==+v):[...old,+v]
      L.cfg=saveProfile(L.period,{...L.cfg,hidden},fund())
      paint(true);break
    }
  }
}
export function renderLive(){
  L.stopped=false;L.error='';L.busy=false;L.hkSide=null
  const [,route,p,id,child]=location.hash.split('/')
  HK.setFocus(S.info.hkStocks||[])
  L.hkCore=Object.fromEntries((S.info.hkStocks||[]).map(r=>[r.code,r.name]))
  I.catalog(S.info)
  L.sections=S.info.mobile?null:sections(S.info)
  L.hkCustom=L.sections?.find(r=>r.id==='hk')?.codes
  I.customList=L.sections?.find(r=>r.id==='index')?.codes
  if(S.revealIndexList){I.showStars(false);I.section=I.query='';S.revealIndexList=false}
  I.choices=readChoices()
  const requested=listLocation(id,child)
  L.folder=route==='list'&&p==='my'?requested.folder:id==='my'?child:''
  const next=route==='index'?I.get(p):null
  const lookup=route==='quote'&&I.items.length>0&&valid(p)
  const reset=!!L.index||!!next||!!L.lookup||lookup
  L.index=next
  L.lookup=lookup
  if(lookup||next)L.paged=null
  finder.rows=[];finder.active=-1
  if(lookup){
    L.group='最近查看';L.detail=true;L.selected=p
    L.recent=[p,...(L.recent||[]).filter(k=>k!==p)].slice(0,10)
    L.watch=L.recent.slice()
    L.total=L.watch.length
    L.period=Object.hasOwn(periods,id)?id:'day'
    address()
  }else if(next){
    L.group='指数与 ETF';L.detail=true
    L.watch=[next.symbol,...next.funds.map(f=>f.code)]
    L.selected=L.watch.includes(child)?child:next.symbol
    L.period=supportedPeriod(primary()?next:{mode:'cn'},id)
    I.start(next,L.selected)
    address()
  }else{
    const list=route==='list',code=list?'':route==='index'?'':route,period=list?'':p
    if(Object.hasOwn(periods,period))L.period=period
    else if(!code){
      if(reset)L.period='line'
      try{const saved=localStorage.getItem('gl.period');if(saved&&Object.hasOwn(periods,saved))L.period=saved}catch{}
    }
    const available=groups(true),target=sectionGroup(list?p:id)
    let g
    if(code){
      if(target===hkGroup&&hk(code)&&valid(code))g=hkGroup
      else if(target&&groupCodes(target).includes(code))g=target
      else if(L.personal.includes(code))g='我的自选'
      else g=Object.keys(available).find(k=>available[k].some(r=>r.code===code))
    }else{
      if(target)g=target
      else{
        try{g=localStorage.getItem('gl.group')}catch{}
        if(L.sections&&!L.sections.some(r=>r.show&&sectionGroup(r.id)===g))g=sectionGroup(L.sections.find(r=>r.show&&sectionGroup(r.id))?.id)
      }
    }
    if(g!=='我的自选'&&!Object.hasOwn(available,g))g='我的自选'
    if(list&&g===hkGroup&&!L.hkCustom){
      const scope=Object.hasOwn(hkScopes,id)?id:'all'
      const page=Number(location.hash.split('/')[4])||1
      if(!HK.ready)L.initialPage=page
      if(scope!==HK.scope||HK.page!==page)HK.show(scope,'',page)
    }
    const prev=L.watch
    const groupChanged=g!==L.group
    L.group=g;rebuildWatch(code,list?requested.page:undefined)
    if(groupChanged||prev.join()!==L.watch.join()){
      L.books.clear();L.packet=null;L.data=null;L.skip=0
    }
    if(L.watch.includes(code))L.selected=code
    if(!L.watch.includes(L.selected))L.selected=L.watch[0]
    L.detail=!!code&&L.watch.includes(code)
  }
  if(reset){
    L.books.clear();L.packet=L.data=L.raw=null;L.skip=0;L.failedChart=null
  }
  main().classList.toggle('index-view',!!L.index)
  L.edit=false
  main().innerHTML=controls()+groupNav()+`<div id="liveError"></div><section class="board">${watchHTML()}
   <div class="panel middle">
     ${detailHeader()}
     <div id="quote"></div><div id="stamp"></div>
     <div id="chartControls"></div>
     <div class="chart-head"><div id="maLabels"></div><div id="chartActions"></div></div>
     <div class="plot" id="tape"></div>
     <div id="chartBottom"></div>${S.info.mobile?'':'<div class="chart-meta">'}<div id="chartSource" class="chartSource"></div>
     <details id="studyToggle"><summary>${isFactor(S.params.model)?'技术参考':'策略信号'}<span>${S.info.models[study().model]} ${icon('down',14)}</span></summary>
       <div id="signalStrip" hidden></div></details>${S.info.mobile?'':'</div>'}
   </div>
   <aside class="panel depth" id="depth"></aside></section>
   <div class="hint-line live-note"><span id="snapAt">腾讯公开行情</span><span>北京时间 · 仅在连续竞价时自动刷新</span></div>`
  setDetail(L.detail);revealGroup()
  if(wide()&&(L.paged||requested.page>1))address()
  const unbindBoard=bindBoard($('.board'))
  $('#studyToggle').addEventListener('toggle',e=>{
    if(L.stopped||e.currentTarget!==$('#studyToggle'))return
    L.previewID=(L.previewID||0)+1
    if(listing()||!L.cfg)return
    if(L.trial&&!e.currentTarget.open){stopStudy();return}
    if(L.period==='day'&&!fund()&&!L.trial&&L.cfg.signals!==e.currentTarget.open)
      L.cfg=saveProfile(L.period,{...L.cfg,signals:e.currentTarget.open},fund())
    redrawStudy()
    if(e.currentTarget.open||needsTrace())preview(liveBook())
  })
  const temporary=lookup&&id==='day'&&/^(?:[036]\d{5}|920\d{3})$/.test(p)&&child?.startsWith('study-')&&!S.info.mobile?child.slice(6):''
  if(!listing())configure(Object.hasOwn(S.info.trends,temporary)?{model:temporary,period:'day',skip:0}:null)
  S.stopViewer=bindViewer($('.middle'),{
    state:()=>({scope:L.period,cfg:listing()?null:L.cfg,view:liveView(),fund:fund(),hk:selectedHK()}),move,apply,
    reset:()=>{if(liveView())move(windowOf(L.raw.length,profile(L.period).count))}
  })
  display()
  if(wide())restorePosition()
  else revealSelected()
  if(L.data&&!listing())paint()
  const screen=window.matchMedia('(max-width:720px)')
  const fit=()=>{syncNative();if(!listing()&&!L.stopped)loadTape()}
  screen.addEventListener('change',fit)
  let clock
  function startClock(){
    clearInterval(clock)
    if(!L.stopped&&!S.info.mobile&&!document.hidden)clock=setInterval(tickClock,1000)
  }
  startClock()
  const visible=async()=>{
    clearTimeout(L.timer)
    startClock()
    tickClock()
    alerts.sync()
    if(document.hidden||L.stopped){mini.clear();HK.cancel();columnOrder.cancel();cancelPageTurn();paintHKFooter();paintColumnFooter();return}
    if(wide()&&own()&&L.grid.showSpark)mini.sync($('#quoteScroll'),L.books,L.auto&&!L.error)
    if(await syncWatch())return
    if(L.auto||!L.packet)refresh()
  }
  const back=e=>{
    if($('dialog[open],#quoteMenu'))return
    const target=e.target
    if(target.matches('button[data-a="selectTicker"]')&&!e.altKey&&!e.ctrlKey&&!e.shiftKey&&!e.metaKey&&
        ['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
      const container=target.closest('#gridRows,#watchRows')
      if(container){
        e.preventDefault()
        const rows=$$('button[data-a="selectTicker"]',container)
        const step=e.key==='ArrowDown'?1:-1
        const i=e.key==='Home'?0:e.key==='End'?rows.length-1:rows.indexOf(target)+step
        const next=rows[i]
        if(next){
          next.focus({preventScroll:true})
          next.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'})
        }
        return
      }
    }
    if(I.items.length&&['watchInput','idxFind'].includes(e.target.id)&&!e.isComposing&&e.keyCode!==229){
      const [input,pop]=lookupFields()
      if(e.key==='Escape'){
        e.preventDefault()
        closeResults()
        if(L.index)I.change(L,'resetIndex','')
        else input.value=''
        return
      }
      if(['ArrowDown','ArrowUp'].includes(e.key)){
        e.preventDefault()
        if(pop.hidden)findCompany()
        finder.arrow(pop,e.key==='ArrowDown'?1:-1)
        return
      }
      if(e.key==='Enter'){
        e.preventDefault()
        if(L.index&&finder.active<0&&I.hits().length&&(!finder.rows.length||I.hits()[0].rank===0))openIndex(I.hits()[0].value)
        else{
          if(pop.hidden)findCompany()
          commitLookup()
        }
        return
      }
    }
    if(e.target.id==='hkQuery'&&!e.isComposing&&['Escape','Enter'].includes(e.key)){
      e.preventDefault()
      filterMarket(e.key==='Escape'?'':e.target.value,e.key==='Enter')
      return
    }
    if(e.key!=='Escape'||e.repeat||!L.detail||$('.middle.expanded')||
        e.target.closest('input,select,textarea,[contenteditable=true]'))return
    e.preventDefault()
    if(L.index&&!primary())select(L.index.symbol)
    else liveAction('watchHome','')
    $('#gridRows tr.q-last button[data-a=selectTicker]')?.focus({preventScroll:true})
  }
  const initLookup=e=>{
    if(!I.items.length||!['watchInput','idxFind'].includes(e.target.id))return
    if(e.target.value)findCompany()
    else{finder.load(L);loadHKNames(true);finder.loadInitials()}
  }
  const outside=e=>{
    if(I.items.length&&!e.target.closest('#addStock,#idxFind,#idxSuggest,.idx-find')){
      if(L.index&&$('#idxSuggest')&&!$('#idxSuggest').hidden&&!I.hits().length)I.change(L,'resetIndex','')
      closeResults()
    }
  }
  const changed=e=>{if(e.key===choicesKey)changeIndices(readChoices())}
  document.addEventListener('focusin',initLookup)
  document.addEventListener('pointerdown',outside,true)
  window.addEventListener('storage',changed)
  document.addEventListener('visibilitychange',visible)
  document.addEventListener('keydown',back,true)
  S.stopLive=()=>{
    columnOrder.cancel()
    if(S.page!=='live')columnOrder.attach('',[])
    cancelPageTurn()
    clearInterval(clock);mini.clear()
    unbindBoard();savePosition();L.pin?.disconnect();HK.cancel();clearTimeout(L.hkInput)
    L.trial=null;L.stopped=true;L.previewID=(L.previewID||0)+1;clearTimeout(L.timer);L.seq++;L.nonce++;L.busy=false;L.loading=null
    clearTimeout(I.refreshTimer)
    alerts.sync()
    document.removeEventListener('focusin',initLookup)
    document.removeEventListener('pointerdown',outside,true)
    window.removeEventListener('storage',changed)
    document.removeEventListener('visibilitychange',visible)
    document.removeEventListener('keydown',back,true)
    screen.removeEventListener('change',fit)
    if(L.index)I.stop()
    $('#main')?.classList.remove('show-security','index-view')
  }
  refresh()
  // 专属链接只在首次进入时打开，address() 已恢复正常的个股网址。
  if(lookup&&child==='match'&&!S.info.mobile){
    const epoch=S.epoch
    import('./matcher.js').then(({matchAction})=>{
      if(!L.stopped&&epoch===S.epoch&&L.detail&&L.selected===p&&!$('#drawer').open)return matchAction('matchCurrent')
    }).catch(()=>notify('优选窗口加载失败，请刷新页面'))
  }
}
