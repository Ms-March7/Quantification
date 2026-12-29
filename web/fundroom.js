import {S,$,$$,api,button,date,empty,esc,ext,icon,loading,main,notify,num,pageTitle,tone} from './ui.js'
import {readFundMarks,markFund} from './stars.js'
import {quoteBatches} from './watchlist.js'
import {metric} from './watchgrid.js'
import {stats,strip,timeline,unitPct} from './insight.js'

const ranges={'1m':'1 月','3m':'3 月','6m':'6 月','1y':'1 年','3y':'3 年',all:'全部'}
const groupNames=['全部','指数','混合','股票','债券','货币','QDII','FOF','其他']
const pageSize=14
const clean=v=>String(v||'').normalize('NFKC').replace(/\s/g,'').toLowerCase()
const group=kind=>groupNames.find((v,i)=>i&&kind.startsWith(v))||'其他'
const action=(key,v,html,cls='',attrs='')=>`<button type="button" data-fr="${key}" data-value="${esc(v)}" class="${cls}" ${attrs}>${html}</button>`
const remembered={},cache=new Map()
export const cachedFundDirectory=kind=>cache.get(kind)?.list||[]
export async function loadFundDirectory(kind,signal){
  const current=cache.get(kind)
  if(current&&Date.now()-current.at<=15*60e3)return current
  const {rows,...meta}=await api('funds?kind='+kind,undefined,signal)
  signal?.throwIfAborted()
  const directory={...meta,at:Date.now(),list:fundRows(rows)}
  cache.set(kind,directory)
  return directory
}

export function fundRows(rows){
  return Object.entries(rows).map(([code,[name,kind,initials,nav,cum,change,day,money,short,manager]])=>({
    code,name,kind,money,short,manager,nav,cum,change,day,category:group(kind),
    search:clean([code,name,short,initials,manager,kind].join(' '))
  }))
}

export function applyFundChanges(directory,packet){
  if(!directory.fetched||directory.fetched!==packet?.stamp||!packet.values)return 0
  let n=0
  for(const share of directory.list){
    const change=packet.values[share.code]
    if(share.money||share.change!=null||!Number.isFinite(change)||change< -100)continue
    share.change=change
    n++
  }
  return n
}

export function applyShareHistory(share,doc){
  if(share.code!==doc.code||share.money||doc.money||share.change!=null||!share.day||!(share.nav>0))return false
  const row=doc.rows.findLast(r=>r[0]===share.day)
  if(!row||row[1]!==share.nav||(share.cum!=null&&row[2]!==share.cum)||!Number.isFinite(row[3]))return false
  share.change=row[3]
  return true
}

export function navCoverage(list){
  let latest='',common='',total=0
  const counts=new Map()
  for(const r of list){
    if(r.money||!r.day||!(r.nav>0))continue
    total++
    const n=(counts.get(r.day)||0)+1
    counts.set(r.day,n)
    if(n>(counts.get(common)||0)||n===counts.get(common)&&r.day>common)common=r.day
    if(r.day>latest)latest=r.day
  }
  return {latest,common,total,updated:counts.get(latest)||0}
}

// A dated NAV is only comparable to an exchange quote for the same date.
export function premium(book,nav,day){
  if(!(book?.last>0&&nav>0&&day&&book.quote_at?.slice(0,10)===day)||book.offline||book.refreshFailed||book.stale)return null
  return (book.last/nav-1)*100
}

// Show the freshest complete observation. Do not combine a revised NAV with
// another observation's return, cumulative value or a money fund's yield.
export function shareSnapshot(share,doc){
  const tail=doc?.code===share.code?doc.rows?.at(-1):null
  const valid=share.money?Number.isFinite(share.cum):share.nav>0
  const ahead=Boolean(tail&&valid&&share.day>tail[0]&&doc.money===share.money)
  const conflict=Boolean(tail&&valid&&share.day===tail[0]&&doc.money===share.money&&
    [share.nav,share.cum].some((v,i)=>Number.isFinite(v)&&Number.isFinite(tail[i+1])&&v!==tail[i+1]))
  const useHistory=tail&&!ahead
  const [when,nav,cum,change]=useHistory?tail:[share.day,share.nav,share.cum,share.change]
  return {when,nav,cum,change,cash:useHistory?doc.money:share.money,ahead,conflict}
}

export function interval(rows,span){
  if(span==='all'||!rows.length)return rows
  const months=parseInt(span)*(span.endsWith('y')?12:1)
  const end=new Date(rows.at(-1)[0]+'T00:00:00Z')
  const cap=Date.UTC(end.getUTCFullYear(),end.getUTCMonth()-months+1,0)
  const start=new Date(Math.min(cap,Date.UTC(end.getUTCFullYear(),end.getUTCMonth()-months,end.getUTCDate())))
  const key=start.toISOString().slice(0,10)
  const anchor=rows.findLastIndex(r=>r[0]<=key)
  return rows.slice(Math.max(0,anchor))
}

function fundStep(previous,current){
  const [,prior,priorCum]=previous,[,nav,cum,change,event]=current
  if(!Number.isFinite(change)||change<=-100||!(prior>0&&nav>0))return null
  if(event)return {factor:1+change/100,basis:'event'}
  const factor=nav/prior
  if(Math.abs((factor-1)*100-change)<=.005001)return {factor,basis:'nav'}
  // An unchanged difference between cumulative and unit NAV verifies an
  // ordinary move even when the vendor filled an early change with zero.
  if(cum>0&&priorCum>0&&Math.abs((cum-nav)-(priorCum-prior))<1e-8)return {factor,basis:'verified'}
  // A missing marker does not rule out a distribution or split. The raw
  // unit price drop must not enter the drawdown on such a day.
  return {factor:1+change/100,basis:'reported'}
}

export function curve(raw,money=false){
  let product=1,peak=1,dd=0,peakAt=0,decline=null,verified=0,reported=0,missingAt=''
  const data=raw.map(([day,nav,cum,change,event],i)=>{
    const step=i&&!money?fundStep(raw[i-1],raw[i]):null
    const basis=step?.basis
    if(basis==='verified')verified++
    if(basis==='reported')reported++
    if(i&&!money&&product!==null){
      if(!step){product=null;missingAt=day}
      else{
        product*=step.factor
        if(product>=peak){peak=product;peakAt=i}
        const loss=100*(product/peak-1)
        if(loss<dd){
          dd=loss
          decline={start:raw[peakAt][0],end:day,level:peak,recovery:null}
        }else if(decline&&!decline.recovery&&product>=decline.level*(1-1e-12))decline.recovery=day
      }
    }
    const missing=product===null||money
    return {date:day,nav,cum,change:basis==='verified'?100*(step.factor-1):change,reportedChange:change,basis,event,
      rate:missing?null:100*(product-1),dip:missing?null:100*(product/peak-1)}
  })
  const complete=!money&&data.length>1&&product!==null
  return {data,gain:complete?data.at(-1).rate:null,drawdown:complete?dd:null,decline:complete?decline:null,
    verified,reported,missingAt}
}

function readStars(kind){
  return new Set(readFundMarks().filter(([id])=>id.startsWith(kind+'/')).map(([id])=>id.slice(4)))
}

function labelling(r){
  return r.kind.startsWith('货币')&&!r.money?'浮动净值':r.kind==='其他'&&r.short?'上市 LOF':r.kind
}
function star(favorites,r){
  const on=favorites.has(r.code),label=esc((on?'取消收藏 ':'收藏 ')+r.name)
  return action('star',r.code,icon('star',16),'fav-star'+(on?' in-watch':''),`aria-pressed="${on}" title="${label}" aria-label="${label}"`)
}
function note(r){
  if(!r.event)return ''
  return /分红|派现/.test(r.event)?'分红记录':/拆分|折算/.test(r.event)?'份额折算':'分配或折算记录'
}

export async function renderFunds(route,entry,go){
  const lof=route==='lof',kind=lof?'lof':'otc'
  const root=main(),controller=new AbortController(),epoch=S.epoch
  const active=()=>!controller.signal.aborted&&epoch===S.epoch
  let request,quotes,chartStop,delay,refresh
  S.disposePage=()=>{
    controller.abort();request?.abort();quotes?.abort();chartStop?.()
    clearTimeout(delay);clearTimeout(refresh)
  }
  let fav=readStars(kind)
  const books=new Map()
  const nav=`<div class="gl-seg fr-type" role="group" aria-label="选择基金市场">${
    [['otc','场外公募'],['lof','场内 LOF']].map(([v,t])=>action('type',v,t,'',`aria-pressed="${v===kind}"`)).join('')}</div>`
  root.innerHTML=`<div class="fundroom">${pageTitle('基金库','<span id="frAsOf" role="status">按份额浏览</span>',nav+button('page','etf',icon('funds',15)+'ETF 库','btn'))}
    <div class="fr-work" id="frWork">${loading('正在读取基金目录与披露净值…')}</div></div>`
  const host=$('.fundroom'),work=$('#frWork')
  host.onclick=e=>{
    const t=e.target.closest('[data-fr=type]')
    if(t&&t.dataset.value!==kind)go('funds/'+t.dataset.value)
    if(e.target.closest('[data-fr=changes]'))refreshChanges()
    if(e.target.closest('[data-fr=reload]')){cache.delete(kind);go(location.hash.slice(1))}
  }
  let directory=cache.get(kind)
  try{
    directory=await loadFundDirectory(kind,controller.signal)
    if(!active())return
  }catch(e){
    if(!active())return
    if(directory)directory={...directory,stale:true}
    else{
      work.innerHTML=`<div class="fr-error panel">${empty(e.message)}${button('page','funds/'+kind,'重新加载','btn')}</div>`
      return
    }
  }
  const {list}=directory,items=new Map(list.map(r=>[r.code,r]))
  const total=num(list.length,0)
  const {latest:published,common,total:dated,updated}=navCoverage(list)
  const heading=(lof?'沪深上市 · '+total+' 只':'场外公募 · '+total+' 个份额')+
    (published?' · '+date(published)+' 净值已更新 '+num(updated,0)+' / '+num(dated,0):lof?' · 仅上市名录':' · 暂无披露净值')+
    (directory.stale?' · 旧快照':'')
  const pendingChanges=directory.supplement&&!directory.stale
  const caption=$('#frAsOf')
  caption.textContent=heading
  if(dated)caption.title='仅统计有披露日期和单位净值的份额，万份收益另列。'+(common!==published?' 多数净值日为 '+date(common)+'。':'')
  const sparse=()=>list.filter(r=>!r.money&&r.change!=null).length<list.length/20
  let useCumulative=!pendingChanges&&sparse()
  const unavailable=entry&&!items.has(entry)
  let selected=entry||remembered[kind]||''
  let category='全部',onlyFav=false,order='',asc=false,page=0,subset=[],visible=[],doc=null,span='1y',mode='rate'
  const groups=groupNames.filter(k=>k==='全部'||list.some(r=>r.category===k))
  const viewHint=lof?'场内价格与披露净值分别标注日期，仅同日计算价差。':'公募基金按份额分别显示。基金收藏保存在本浏览器，可在「已标星」中排序。'
  work.innerHTML=`<section class="panel fr-list" aria-label="基金列表">
    <div class="fr-tools">
      <label class="search">${icon('search',16)}<input id="frQuery" type="search" autocomplete="off"
        placeholder="${lof?'代码、基金名称或管理人':'代码、基金名称或拼音首字母'}" aria-label="搜索基金"></label>
      ${action('favorites','',icon('star',15)+'<span>收藏</span><small></small>','fr-favs','aria-pressed="false"')}
      ${lof?action('refresh','',icon('refresh',16),'iconbtn','title="刷新当前页场内报价" aria-label="刷新当前页场内报价"'):''}
    </div>
    <div class="fr-cats" role="group" aria-label="基金类型">${groups.map((k,i)=>action('cat',k,k,'',`aria-pressed="${i===0}"`)).join('')}</div>
    <div class="fr-table"><table><thead id="frColumns"></thead><tbody id="frBody"></tbody></table><div id="frNone"></div></div>
    <div class="fr-pager" id="frPager"></div>
    </section><article class="panel fr-detail" id="frDetail" aria-label="基金详情"></article>
    <div class="fr-foot">${icon('info',14)}<span>${viewHint} ${lof?'上市目录 '+date(directory.listed)+'。':''}${
      !directory.types?' 基金类型暂缺。':!directory.money&&!lof?' 货币基金收益暂缺。':''}</span>${ext('https://fund.eastmoney.com/fund.html','天天基金')}</div>`
  const side=$('#frDetail'),query=$('#frQuery'),body=$('#frBody'),cols=$('#frColumns'),pager=$('#frPager'),scroller=$('.fr-table')
  const controls=()=>{
    const b=$('.fr-favs')
    b.setAttribute('aria-pressed',String(onlyFav))
    $('small',b).textContent=fav.size?num(fav.size,0):''
    for(const el of $$('[data-fr="cat"]',host))el.setAttribute('aria-pressed',String(el.dataset.value===category))
  }
  const rightValue=r=>r.money||useCumulative?r.cum:r.change
  const moneySelection=()=>subset.length?subset.every(r=>r.money):category==='货币'
  function paintChanges(){
    for(const cell of $$('[data-return]',body)){
      const r=items.get(cell.dataset.return)
      cell.className=useCumulative?'':tone(r.change)
      cell.textContent=useCumulative?num(r.cum,4):unitPct(r.change)
    }
  }
  function table(){
    const moneyOnly=moneySelection()
    const counts=Math.max(1,Math.ceil(subset.length/pageSize))
    page=clampPage(page,counts)
    visible=subset.slice(page*pageSize,(page+1)*pageSize)
    const th=(key,name)=>`<th scope="col" ${key===order?`aria-sort="${asc?'ascending':'descending'}"`:''}>${action('sort',key,name+(order===key?asc?' ↑':' ↓':''),order===key?'on':'')}</th>`
    cols.innerHTML=`<tr>${th('name','基金名称')}${lof?'<th scope="col">最新价</th>':''}
      ${th('nav',moneyOnly?'万份收益':'单位净值')}${th('delta',moneyOnly?'七日年化':useCumulative?'累计净值':'日涨幅')}${th('day','净值日')}<th aria-label="收藏"></th></tr>`
    body.innerHTML=visible.map(r=>{
      const money=r.money,v=rightValue(r)
      const annotation=labelling(r)
      const data=moneyOnly!==money?`<td colspan="2" class="fr-different"><span>${money?'七日年化':'单位净值'}<b>${money?unitPct(r.cum,4,false):num(r.nav,4)}</b></span></td>`:
        `<td>${num(r.nav,4)}</td>${money?`<td class="fr-yield">${unitPct(v,4,false)}</td>`:`<td data-return="${r.code}"></td>`}`
      return `<tr data-key="${r.code}" class="${r.code===selected?'is-active':''}">
        <td>${action('open',r.code,`<b>${esc(r.name)}</b><small>${r.code}<span>${esc(annotation)}</span></small>`,'fr-name',`title="${esc(r.name)}"`)}</td>
        ${lof?'<td data-price="'+r.code+'">—</td>':''}${data}
        <td title="${date(r.day)}" data-old="${!!(r.day&&r.day<common&&!r.money)}" data-new="${!r.money&&r.day>common}">${r.day?date(r.day).slice(r.day.slice(0,4)===published.slice(0,4)?5:2):'—'}</td>
        <td>${star(fav,r)}</td></tr>`
    }).join('')
    paintChanges()
    const none=$('#frNone')
    none.innerHTML=visible.length?'':empty(onlyFav&&!fav.size?'点击基金右侧的星号，收藏到这里':'没有匹配的份额')+action('clear','','清除筛选','link')
    none.hidden=Boolean(visible.length)
    pager.innerHTML=`<span>${num(subset.length,0)} 项<b id="frTime"></b></span><div>${action('prev','',icon('left',15),'iconbtn',`aria-label="上一页" ${!page?'disabled':''}`)}
      <label><input id="frPage" aria-label="页码" type="number" min="1" max="${counts}" value="${page+1}"> / ${num(counts,0)}</label>
      ${action('next','',icon('right',15),'iconbtn',`aria-label="下一页" ${page>=counts-1?'disabled':''}`)}</div>`
    $('#frPage').onchange=e=>turnPage(Number(e.target.value)-1)
    if(lof)paintQuotes()
  }
  function paintQuotes(){
    for(const cell of $$('td[data-price]',body)){
      const q=books.get(cell.dataset.price)
      cell.textContent=num(q?.last,3)+(q?.refreshFailed?' *':'')
      cell.className=tone(metric(q,'change'))
      cell.title=(q?.refreshFailed?'上次报价 · ':'')+(q?.quote_at?.slice(0,19).replace('T',' ')||'暂无场内报价')
    }
    const label=$('#frQuote'),r=items.get(selected)
    if(!label||!r)return
    const q=books.get(selected),snap=shareSnapshot(r,doc)
    const gap=snap.conflict||snap.cash||doc?.stale||(!doc&&directory.stale)?null:premium(q,snap.nav,snap.when)
    label.innerHTML=`<span>${q?.refreshFailed?'上次报价':'场内价格'}</span><b class="${tone(metric(q,'change'))}">${num(q?.last,3)}</b>
      <small>${esc(q?.quote_at?.replace('T',' ').slice(0,19)||'暂无报价')}</small>
      ${gap!=null?`<span>同日溢价 <b class="${tone(gap)}">${unitPct(gap)}</b></span>`:''}
      ${button('page','live/quote/'+selected+'/day',icon('bars',14)+'行情','link')}`
  }
  async function updateQuotes(){
    if(!lof)return
    quotes?.abort()
    clearTimeout(refresh)
    if(!visible.length)return
    const pending=quotes=new AbortController()
    const show=()=>active()&&!pending.signal.aborted
    $('#frTime').textContent='取价中…'
    try{
      const packet=await quoteBatches(visible.map(r=>r.code),path=>api(path,undefined,pending.signal),show,[])
      if(!show()||!packet)return
      for(const r of visible)books.delete(r.code)
      for(const q of packet.books)books.set(q.code.slice(2),q)
      const t=packet.books.map(q=>q.quote_at).filter(Boolean).sort().at(-1)
      $('#frTime').textContent=t?'行情 '+t.slice(5,16).replace('T',' '):'暂无报价'
      if(packet.trading)refresh=setTimeout(updateQuotes,15000)
    }catch{
      if(!show())return
      let old=false
      for(const {code} of visible)if(books.has(code)){
        books.set(code,{...books.get(code),refreshFailed:true})
        old=true
      }
      $('#frTime').textContent=old?'取价失败 · * 上次报价':'取价失败'
    }
    paintQuotes()
  }
  function clampPage(i,count){return Number.isInteger(i)?Math.max(0,Math.min(i,count-1)):0}
  function turnPage(index){
    page=clampPage(index,Math.max(1,Math.ceil(subset.length/pageSize)))
    table();scroller.scrollTop=0
    if(!visible.some(r=>r.code===selected))select(visible[0]?.code)
    updateQuotes()
  }
  function filter(focus=false,keepEntry=false){
    const q=clean(query.value)
    subset=list.filter(r=>(category==='全部'||category===r.category)&&(!onlyFav||fav.has(r.code))&&(!q||r.search.includes(q)))
    const pinned=[...fav,lof?'161725':'000051',lof?'501018':'000198']
    const priority=new Map([...new Set(pinned)].map((k,i)=>[k,i]))
    if(!order){
      const rank=r=>q? r.code===q?0:r.code.startsWith(q)||clean(r.name).startsWith(q)?1:2:priority.get(r.code)??Infinity
      subset.sort((a,b)=>rank(a)-rank(b)||a.code.localeCompare(b.code))
    }else{
      // Do not rank per-10k income alongside NAVs or 7-day yield alongside one-day changes.
      const moneyOnly=moneySelection()
      const lookup=r=>order==='day'?r.day:order==='name'?r.name:
        moneyOnly!==r.money?null:order==='nav'?r.nav:rightValue(r)
      subset.sort((a,b)=>{
        const av=lookup(a),bv=lookup(b)
        if(av==null||bv==null)return Number(av==null)-Number(bv==null)
        return (asc?1:-1)*(typeof av==='number'?av-bv:av.localeCompare(bv,'zh-CN'))
      })
    }
    const at=focus?subset.findIndex(r=>r.code===selected):-1
    page=at>=0?Math.floor(at/pageSize):0
    controls();table();scroller.scrollTop=0
    if(keepEntry){
      side.innerHTML=`<div class="fr-error">${empty('当前目录没有份额 '+entry+'，请核对代码与市场。')}${action('clear','','查看全部基金','btn')}</div>`
    }else select(at>=0?selected:visible[0]?.code,true)
    updateQuotes()
    if(at>=0)scroller.scrollTop=Math.max(0,(at%pageSize-3)*(body.rows[0]?.clientHeight||54))
  }
  function header(r){
    return `<div class="fr-heading"><div><small>${r.code}　${esc(labelling(r))}</small><h2>${esc(r.name)}</h2></div>${star(fav,r)}</div>
      ${lof?`<div class="fr-lof">${esc(r.short)} · ${esc(r.manager)}</div><div class="fr-quote" id="frQuote"></div>`:''}`
  }
  function renderSummary(r){
    const {when,nav,cum,change,cash}=shareSnapshot(r,doc)
    return `<div class="fr-summary">
      <div class="fr-lead"><span>${cash?'七日年化':'单位净值'}</span>
        <div><strong>${cash?unitPct(cum,4,false):num(nav,4)}</strong>
        ${!cash&&Number.isFinite(change)?`<b class="${tone(change)}" title="净值日涨幅">${unitPct(change)}</b>`:''}</div>
      </div>
      <div><span>${cash?'万份收益':'累计净值'}</span><b>${cash?num(nav,4):num(cum,4)}</b></div>
      <div><span>披露净值日</span><b>${date(when)}</b></div>
    </div>`
  }
  function draw(){
    chartStop?.()
    const r=items.get(selected),cash=doc.money
    const {data,gain,drawdown,decline,verified,reported,missingAt}=curve(interval(doc.rows,span),cash)
    const snap=shareSnapshot(r,doc)
    const keys=cash?{cum:'七日年化',nav:'万份收益'}:{rate:'收益走势',dip:'回撤',nav:'单位净值',cum:'累计净值'}
    if(gain==null){delete keys.rate;delete keys.dip}
    if(!data.some(x=>x.cum!=null))delete keys.cum
    if(!Object.hasOwn(keys,mode))mode=Object.keys(keys)[0]
    const performance=mode==='rate'||mode==='dip'
    const series=data.map((x,i)=>({...x,event:!i&&performance?'':x.event,value:x[mode]}))
    const percent=mode==='rate'||mode==='dip'||(cash&&mode==='cum')
    const preview=v=>percent?unitPct(v,cash?4:2,!cash):num(v,4)
    const range=series.filter(v=>Number.isFinite(v.value))
    const left=range[0]?.value,right=range.at(-1)?.value
    const first=range[0]?.date,last=range.at(-1)?.date
    const peak=range.length?Math.max(...range.map(v=>v.value)):null
    const trough=range.length?Math.min(...range.map(v=>v.value)):null
    const events=series.filter(r=>r.event)
    const details=mode==='dip'?
      [['最大回撤',unitPct(drawdown),drawdown],['前高至谷底',decline?date(decline.start).slice(2)+' — '+date(decline.end).slice(2):'—'],['收复前高',decline?decline.recovery?date(decline.recovery):'区间内未收复':'—']]:
      mode==='rate'?
      [['区间收益',unitPct(gain),gain],['最大回撤',unitPct(drawdown),drawdown],['上涨日',data.slice(1).filter(r=>r.change>0).length+' / '+(data.length-1)]]:
      [['区间起点',preview(left)],['区间最高',preview(peak)],['区间最低',preview(trough)]]
    const info=[
      doc.stale&&'当前显示上次成功读取的快照'+(doc.fetched?'（'+doc.fetched+'）':'')+'。',
      doc.short&&'仅取得近期披露，区间可能不完整。',
      doc.recentUnavailable&&'近期披露暂未核对，申赎状态未知。',
      snap.ahead&&'顶部为较新的目录净值，走势图尚未更新至该日。',
      snap.conflict&&'同日目录与详情不一致，本页以详情为准。',
      doc.revised?.length&&'同日数值有修订，优先采用近期披露。',
      missingAt&&date(missingAt)+' 的净值或涨幅不完整，暂不计算区间收益与回撤。',
      !cash&&data.length===1&&'仅有一个净值日，暂不计算收益与回撤。',
      performance&&verified>0&&verified+' 日披露涨幅与净值不符，已按单位和累计净值核对。',
      performance&&reported>0&&reported+' 日未标注分配但净值口径有差异，按披露涨幅计算。'
    ].filter(Boolean).join('')
    const desc=cash?'七日年化由过去收益折算。':mode==='dip'?
      '以区间内已达到的最高收益为基准，按披露净值日逐日计算。':mode==='rate'?
      '分红和折算采用披露涨幅，其余按净值变化估算，未扣个人申赎费。':
      (mode==='nav'?'单位净值受分红与折算影响。':'累计净值与分红再投资收益不同。')
    side.innerHTML=header(r)+renderSummary(r)+`<div class="fr-plothead">
      ${strip('走势指标',keys,mode,'series')}
      <span id="frRead" aria-live="off"></span></div>
      <div class="plot gl-plot fr-plot"></div>
      <div class="fr-ranges">${strip('观察区间',ranges,span,'span')}</div>
      <div class="fr-range-label">${date(first)} — ${date(last)} ${events.length?`<span>${events.length} 次分配或折算</span>`:''}</div>
      <div class="gl-stats fr-stats">${stats(details)}</div>
      <div class="fr-status">${(doc.stale||snap.ahead?[]:doc.status||[]).filter(Boolean).map(s=>`<span>${esc(s)}</span>`).join('')}${ext('https://fund.eastmoney.com/'+selected+'.html','基金档案')}</div>
      <div class="gl-hint">${esc(info+desc)}${doc.stale?action('retry','','重新读取','link'):''}</div>`
    if(lof)paintQuotes()
    const read=$('#frRead')
    const caption=v=>{read.textContent=v?date(v.date)+' · '+preview(v.value):''}
    chartStop=timeline($('.fr-plot',side),series,{
      label:keys[mode]+' · '+r.name.replace(/[<>"&]/g,''),markers:true,
      underwater:mode==='dip',color:mode==='dip'?'var(--pool)':'var(--blue)',format:v=>percent?unitPct(v,cash?3:2,false):num(v,Math.abs((right||0)-(left||0))<.1?4:3),
      hover:caption,tip:x=>Object.entries(keys).map(([k,t])=>`<div>${t}<strong>${k==='rate'||k==='dip'?unitPct(x[k]):cash&&k==='cum'?unitPct(x.cum,4,false):num(x[k],4)}</strong></div>`).join('')+
        (cash?'':`<div>${x.basis==='verified'?'净值变动':'日涨幅'}<strong class="${tone(x.change)}">${unitPct(x.change)}</strong></div>`)+
        (x.basis==='verified'?`<div>原披露涨幅<strong>${unitPct(x.reportedChange)}</strong></div>`:'')+
        (x.event?`<div>${note(x)}</div>`:'')
    })
  }
  async function select(code,delayLoad=false,force=false){
    if(code&&code===selected&&doc&&!force)return
    selected=code;doc=null
    chartStop?.();request?.abort();clearTimeout(delay)
    const r=items.get(code)
    for(const tr of body.rows)tr.classList.toggle('is-active',tr.dataset.key===code)
    if(!r){
      history.replaceState(null,'','#funds/'+kind)
      side.innerHTML=empty('选择一只基金查看走势')
      return
    }
    remembered[kind]=code
    history.replaceState(null,'','#funds/'+kind+'/'+code)
    side.innerHTML=header(r)+renderSummary(r)+loading('读取披露走势…')
    if(lof)paintQuotes()
    const pending=request=new AbortController()
    const load=async()=>{
      try{
        const data=await api('fund-history?code='+code,undefined,pending.signal)
        if(!active()||pending.signal.aborted||selected!==code)return
        if(!data?.rows?.length||data.code!==code)throw Error('该份额暂无历史披露')
        doc=data
        if(applyShareHistory(r,doc))paintChanges()
        if(data.money)mode='cum'
        else if(mode==='cum'&&lastMoney)mode='rate'
        lastMoney=data.money
        draw()
      }catch(e){
        if(!active()||pending.signal.aborted)return
        doc=null
        side.innerHTML=header(r)+renderSummary(r)+
          `<div class="fr-error">${empty(e.message)}${action('retry','','重试','btn')}${ext('https://fund.eastmoney.com/'+code+'.html','基金档案')}</div>`
        if(lof)paintQuotes()
      }
    }
    if(delayLoad)delay=setTimeout(load,145)
    else await load()
  }
  S.refreshFundStars=()=>{
    if(!active())return
    fav=readStars(kind)
    if(onlyFav){filter(true);return}
    controls()
    for(const b of $$('[data-fr=star]',work))b.outerHTML=star(fav,items.get(b.dataset.value))
  }
  let lastMoney=false
  query.oninput=e=>{if(!e.isComposing)filter()}
  query.oncompositionend=()=>filter()
  query.onkeydown=e=>{
    if(!e.isComposing&&e.key==='Enter'&&visible.length)select(visible[0].code)
  }
  work.onclick=e=>{
    const t=e.target.closest('[data-fr],[data-span],[data-series]')
    if(!t){
      const row=e.target.closest('tr[data-key]')
      if(row)select(row.dataset.key)
      return
    }
    const {fr:a,value:v,series,span:target}=t.dataset
    if((series||target)&&doc){
      const attr=target?'span':'series'
      if(target)span=target
      else mode=series
      draw()
      $(`[data-${attr}="${target||series}"]`,side)?.focus({preventScroll:true})
      return
    }
    if(a==='open')select(v)
    if(a==='refresh')updateQuotes()
    if(a==='retry')select(selected,false,true)
    if(a==='prev'||a==='next')turnPage(page+(a==='prev'?-1:1))
    if(a==='cat'){category=v;filter()}
    if(a==='clear'){category='全部';onlyFav=false;order=query.value='';filter()}
    if(a==='favorites'){onlyFav=!onlyFav;filter()}
    if(a==='sort'){
      if(order!==v){order=v;asc=v==='name'}
      else if(asc===(v==='name'))asc=!asc
      else order=''
      filter()
    }
    if(a==='star'&&items.has(v)){
      const add=!fav.has(v)
      try{
        markFund(kind+'/'+v,items.get(v).name,add)
        notify(add?'已加入「已标星 · 基金」':'已取消基金收藏')
      }catch(err){notify(err.message)}
    }
  }
  filter(true,unavailable)
  async function refreshChanges(){
    caption.textContent=heading+' · 正在核对涨幅'
    const extra=await api('fund-changes',undefined,controller.signal).catch(()=>null)
    if(!active())return
    const different=extra&&directory.fetched!==extra.stamp
    const matched=applyFundChanges(directory,extra)
    caption.textContent=heading
    if(different){
      caption.append(' · 目录已更新 ')
      caption.insertAdjacentHTML('beforeend',action('reload','','刷新目录','link'))
    }else if(!extra||extra.incomplete||extra.stale){
      caption.append(extra?' · 部分涨幅待核 ':' · 涨幅暂缺 ')
      caption.insertAdjacentHTML('beforeend',action('changes','','重试','link','aria-label="重新核对基金涨幅"'))
    }else directory.supplement=false
    useCumulative=sparse()
    if(order==='delta'&&!moneySelection())filter(true)
    else{
      if(!moneySelection())$('[data-value="delta"]',cols).textContent=useCumulative?'累计净值':'日涨幅'
      paintChanges()
    }
    const current=items.get(selected),summary=$('.fr-summary',side)
    if(matched&&current&&summary)summary.outerHTML=renderSummary(current)
  }
  if(pendingChanges)await refreshChanges()
}
