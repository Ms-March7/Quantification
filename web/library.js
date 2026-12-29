import {S,$,$$,api,button,cash,date,drawer,empty,esc,icon,loading,main,notify,num,opts,pageTitle,pct,tag,tone} from './ui.js'
import {personal,quoteBatches,valid} from './watchlist.js'
import {readPoll,metric as quoteMetric,ordered,reading} from './watchgrid.js'
import {acceptQuote,recordPacket,quoteAge,staleAfter,snapshotDays} from './quoteclock.js'
import {starButton} from './stars.js'
import {aligned,showComparison,showBatch} from './studies.js'
import {watchPlot} from './plots.js'
import {trackChart,trackStats,metric} from './diagnostics.js'
import {editSections,chooseMembers} from './sections.js'

const hot=['159516','588170','159995','510300','510500','159915','588000','510050','159949']
const shortcuts={cs931743:'半导体设备',cs950125:'科创设备',cn980138:'存储芯片',cs931723:'光通信',cn980115:'PCB'}
const periods={20:'20 日',60:'60 日',120:'120 日',250:'250 日',ytd:'年内',all:'全部'}
const action=(act,id,title,cls='',extra='')=>`<button type="button" data-lib="${act}" data-id="${esc(id)}" class="${cls}" ${extra}>${title}</button>`
const norm=s=>String(s||'').normalize('NFKC').replace(/\s/g,'').toLowerCase()
const perPage=18
const marketLink=(code,title='日 K')=>button('page','live/quote/'+code+'/day',icon('bars',16)+title,'btn')
const indexLink=i=>button('page','live/index/'+i.symbol+'/day',esc(i.name)+icon('right',14),'link')
const favorite=r=>starButton('watchStar',r.code,r.name,personal.codes.includes(r.code))

export function spread(book){
  const ask=book?.asks?.[0]?.[0],bid=book?.bids?.[0]?.[0]
  return bid>0&&ask>bid?20000*(ask-bid)/(ask+bid):null
}

export function universe(info,saved){
  const parents=new Map()
  for(const i of info.benchmarks)for(const f of i.funds)parents.set(f.code,i)
  const top=new Map([...new Set([...hot.slice(0,3),...saved,...hot])].map((k,i)=>[k,i]))
  return Object.entries(info.library.funds).map(([code,[name,kind,manager,reference]])=>{
    const parent=parents.get(code),cycle=info.library.trading?.[code]||''
    const search=norm([code,name,manager,kind,cycle,reference,parent?.name,parent?.keywords].join(' '))
    return {code,name,kind,manager,reference,parent,search,cycle}
  }).sort((a,b)=>(top.get(a.code)??Infinity)-(top.get(b.code)??Infinity)||a.code.localeCompare(b.code))
}

// Only compare valid, observable fields. A loss is never a low positive multiple.
export function filterQuotes(codes,books,filters,order,asc,names){
  const chosen=codes.filter(k=>{
    const q=books.get(k)
    if(filters.amount&&!(q?.amount>=filters.amount*1e8))return false
    if(filters.pe&&!(q?.pe>0&&q.pe<=filters.pe))return false
    if(filters.pb&&!(q?.pb>0&&q.pb<=filters.pb))return false
    if(filters.spread&&!((spread(q)??Infinity)<=filters.spread))return false
    if(filters.turnover&&!(q?.turnover>=filters.turnover))return false
    return true
  })
  if(order==='spread')return chosen.sort((a,b)=>{
    const x=spread(books.get(a)),y=spread(books.get(b))
    return x==null||y==null?(x==null)-(y==null):asc?x-y:y-x
  })
  return ordered(chosen,books,{order,asc},names)
}
const bookField=(q,k)=>k==='spread'?num(spread(q),1):reading(q,k)
const dateTime=q=>q?.quote_at?.slice(0,19).replace('T',' ')||'暂无快照'
const rangeSelect=(id,items,label,extra='')=>`<select id="${id}" aria-label="${label}" ${extra}>${opts(items,'')}</select>`

export async function renderLibrary(code,go){
  const etf=S.page==='etf',info=S.info,{baskets,funds}=info.library
  const root=main(),epoch=S.epoch,active=()=>S.epoch===epoch
  const indices=info.benchmarks.filter(i=>baskets[i.symbol])
  if(!etf&&code&&!baskets[code])throw Error('暂未收录该指数成分，请从行业选股目录选择')
  const basket=indices.find(i=>i.symbol===code)||indices.find(i=>i.symbol==='cs931743')||indices[0]
  const scope=etf?info.library.date:baskets[basket.symbol].date
  const requests=new AbortController()
  let quoteRequest,timer,waiting,serial=0,histReq
  const later=(fn,ms)=>{clearTimeout(timer);timer=setTimeout(fn,ms)}
  S.disposePage=()=>{clearTimeout(timer);clearTimeout(waiting);requests.abort();quoteRequest?.abort();histReq?.abort()}
  S.assetCode=S.assetModel=null
  root.innerHTML=loading('正在打开证券目录…')
  const group=etf?null:await api('constituents?code='+encodeURIComponent(basket.symbol),undefined,requests.signal)
  if(!active())return
  const list=etf?universe(info,personal.codes):Object.entries(group.members).map(([code,name])=>({
    code,name,search:norm(code+name),parent:basket
  })).sort((a,b)=>Number(valid(b.code))-Number(valid(a.code))||a.code.localeCompare(b.code))
  const items=new Map(list.map(r=>[r.code,r]))
  const mapped=etf?list.filter(r=>baskets[r.parent?.symbol]):[]
  const checked=new Set(),books=new Map(),cache=new Map()
  if(!etf)S.assetNames=new Map(Object.entries(group.members))
  const fields=etf?{price:'最新价',change:'涨跌幅',amount:'成交额',spread:'价差 bp'}:
    {price:'最新价',change:'涨跌幅',amount:'成交额',turnover:'换手率',pe:'PE',pb:'PB'}
  const entry=etf?code:location.hash.split('/')[3]
  let selected=(items.has(entry)&&valid(entry)?entry:etf&&items.has(S.libraryETF)?S.libraryETF:'')||list.find(r=>valid(r.code))?.code
  let kind='',cycle='',onlyStars=false,peer='',order='',asc=false,page=0,base=[],filtered=[],visible=[],period='60',bench=''
  if(etf&&location.hash.split('/')[2]==='peers')peer=items.get(selected)?.parent?.symbol||''
  const syncETFPath=()=>{
    if(etf&&selected)history.replaceState(null,'','#etf/'+selected+(peer?'/peers':''))
  }
  let ranked=false,frozen=false,loadingAll=false,stamp='',lastRange='',snapshot=null
  const byName=k=>items.get(k)?.name||k
  const optsByGroup=Array.from(new Set(indices.map(i=>i.group))).map(g=>
    `<optgroup label="${esc(g)}">${opts(Object.fromEntries(indices.filter(i=>i.group===g).map(i=>[i.symbol,i.name+' · '+baskets[i.symbol].size+' 只'])),basket.symbol)}</optgroup>`).join('')
  const count=Object.keys(funds).length
  const market=etf?'沪深场内 · '+num(count,0)+' 只 · '+date(scope)+' 目录':
    esc(basket.name)+' · '+list.length+' 只成分 · '+date(scope)+' 名单'
  const tabActions=etf?(S.info.allocations?(S.info.etfHistory?button('page','national/history',icon('chart',16)+'ETF 资金','btn'):'')+button('page','national',icon('pulse',16)+'宽基异动','btn')+button('page','test/rotation',icon('chart',15)+'ETF 轮动','btn'):'')+button('page','pool/industry',icon('filter',15)+'行业选股','btn'):
    button('page','pool',icon('left',15)+'主题预选池','btn')+button('page','etf',icon('funds',16)+'ETF 库','btn')
  const kinds=etf?['宽基','行业主题','风格策略','跨境','债券','商品','货币','主动'].filter(k=>list.some(r=>r.kind===k)):[]
  const kindButtons=()=>['',...kinds].map(k=>action('kind',k,k||'全部',kind===k&&!peer?'on':'')).join('')
  const timing=etf&&list.some(r=>r.cycle)?`<div class="gl-seg lib-cycle" role="group" aria-label="买入后最早可卖时间">${['','T+0','T+1'].map((x,i)=>
    action('cycle',x,x||'全部','',`aria-pressed="${!i}" title="${['全部交易方式','场内买入当日可卖','场内买入下一交易日起可卖'][i]}"`)).join('')}</div>`:''
  const watch=action('stars','',icon('star',15)+'自选','lib-fav','aria-pressed="false"')
  const selector=etf?`<div class="inv-chips" id="libKinds">${kindButtons()}</div>`:
    `<select aria-label="选择成分指数" id="libIndex">${optsByGroup}</select>
    <div class="inv-chips">${Object.entries(shortcuts).filter(([k])=>baskets[k]).map(([k,n])=>action('index',k,n,basket.symbol===k?'on':'')).join('')}</div>`
  const search=`<label class="search">${icon('search',16)}<input id="libQuery" type="search" aria-label="搜索${etf?'ETF':'成分股'}" placeholder="${etf?'代码、基金名、指数或管理人':'代码或公司名'}" autocomplete="off"></label>`
  const amount=rangeSelect('libAmount',{'':'成交额',0.1:'≥ 1000 万',0.5:'≥ 5000 万',1:'≥ 1 亿',5:'≥ 5 亿',10:'≥ 10 亿'},'最低成交额')
  const extra=etf?rangeSelect('libSpread',{'':'买卖价差',5:'≤ 5 bp',10:'≤ 10 bp',20:'≤ 20 bp',50:'≤ 50 bp'},'最大买卖价差'):
    rangeSelect('libPE',{'':'PE (TTM)',15:'0–15 倍',30:'0–30 倍',50:'0–50 倍',100:'0–100 倍'},'正市盈率上限')+
    rangeSelect('libPB',{'':'PB',2:'0–2 倍',5:'0–5 倍',10:'0–10 倍'},'正市净率上限')+
    rangeSelect('libTurnover',{'':'换手率',1:'≥ 1%',3:'≥ 3%',5:'≥ 5%'},'最低换手率')+
    '<label class="lib-st"><input id="libST" type="checkbox">排除 ST</label>'
  const message=etf?'T+0 和 T+1 指场内买入后当日或下一交易日起可卖。申赎与资金交收规则另计。价差为买一卖一之差除以中间价，1 bp = 0.01%。':
    '成分取自该日期的指数样本，不代表基金实际持仓。PE 为滚动市盈率。'
  root.innerHTML=`<div class="invest lib-page ${etf?'is-etf':'is-stocks'}">
    ${pageTitle(etf?'ETF 库':'行业选股',market,tabActions)}
    <div class="lib-grid">
    <section class="panel lib-card">
      <div class="lib-controls">
        <div class="lib-switch">${selector}${watch}</div>
        <div class="lib-filters">${search}${timing}${amount}${extra}${action('reset','','重置','link')}</div>
      </div>
      <div class="lib-state"><span id="libState" role="status"></span>${action('refresh','',icon('refresh',15),'iconbtn','title="更新行情和排序" aria-label="更新行情和排序"')}
        <span id="libChecked"></span></div>
      <div class="lib-scroll"><table class="lib-table"><thead id="libHead"></thead><tbody id="libRows"></tbody></table><div id="libEmpty"></div></div>
      <div class="lib-foot"><small id="libSize"></small><div id="libPages"></div></div>
    </section>
    <aside class="panel lib-side" id="libSide"></aside></div>
    <div class="inv-note">${message} 行情缺失显示为 —，数值筛选时不计入。${etf?'':' 仅名单证券暂不支持报价和回测。'}
      ${etf?'场内价格':'个股价格'}按参考价衔接，指数按原始点位计算。${etf?'相对涨跌不等于基金净值跟踪误差。':''}</div></div>`
  const host=$('.lib-page'),state=$('#libState'),rows=$('#libRows'),side=$('#libSide'),query=$('#libQuery')
  if(!etf)$('#libIndex').onchange=e=>go('pool/industry/'+e.target.value)
  const get=id=>+$('#lib'+id)?.value||0
  const filters=()=>({amount:get('Amount'),pe:get('PE'),pb:get('PB'),turnover:get('Turnover'),spread:get('Spread')})
  const needQuotes=()=>!!(order&&order!=='name')||Object.values(filters()).some(Boolean)
  function head(){
    const col=(key,title)=>`<th scope="col" aria-sort="${key!==order?'none':asc?'ascending':'descending'}">${action('sort',key,title+(order===key?asc?' ↑':' ↓':''),key===order?'active':'')}</th>`
    $('#libHead').innerHTML=`<tr><th><input id="libAll" aria-label="全选本页可用证券" type="checkbox"></th>${col('name',etf?'基金名称':'证券名称')}
      ${etf?'<th class="lib-type">类型</th>':''}${Object.entries(fields).map(([k,v])=>col(k,v)).join('')}<th></th></tr>`
  }
  function checks(){
    const codes=visible.filter(valid),n=codes.filter(k=>checked.has(k)).length
    const all=$('#libAll')
    all.checked=!!n&&codes.length===n;all.disabled=!codes.length;all.indeterminate=!!n&&!all.checked
    $('#libChecked').innerHTML=checked.size?
      action('clear','','清空','ghost')+(checked.size>=2&&checked.size<=6?action('compare','','对比','link'):'')+
      (etf&&checked.size===2&&[...checked].every(k=>baskets[items.get(k).parent?.symbol])?action('overlap','pair','比成分','link'):'')+
      (etf&&S.info.allocations&&checked.size>=2&&checked.size<=16?action('rotate','','轮动回测','link'):'')+
      action('batch','','批量优选','link')+action('section','','加入栏目 · '+checked.size,'btn primary'):
      action('section','',icon('plus',14)+'加入栏目','btn','title="勾选多只，或直接加入右侧证券"'+(selected?'':' disabled'))
  }
  function marketCells(k){
    const q=books.get(k),change=quoteMetric(q,'change')
    return Object.keys(fields).map(f=>`<td class="${f==='change'||f==='price'?tone(change):''}" title="${esc(dateTime(q))}">${bookField(q,f)}</td>`).join('')
  }
  function renderRows(){
    rows.innerHTML=visible.map(k=>{
      const r=items.get(k),ok=valid(k),c=checked.has(k)
      return `<tr data-code="${k}" class="${k===selected?'current':''} ${ok?'':'unavailable'}">
        <td><input type="checkbox" data-check="${k}" aria-label="选择${esc(r.name)}" ${c?'checked':''} ${ok?'':'disabled'}></td>
        <td>${action('view',k,`<b>${esc(r.name)}</b><small>${k}${r.cycle?`<span class="lib-term ${r.cycle==='T+0'?'same':''}">${r.cycle}</span>`:''}${ok?'':' · 仅名单'}</small>`,'lib-name',ok?'':'disabled')}</td>
        ${etf?'<td class="lib-type">'+esc(r.kind)+'</td>':''}${marketCells(k)}<td>${ok?favorite(r):''}</td></tr>`
    }).join('')
    checks()
  }
  function renderTable(reveal=false){
    head()
    if(reveal&&filtered.includes(selected))page=Math.floor(filtered.indexOf(selected)/perPage)
    const pages=Math.max(1,Math.ceil(filtered.length/perPage))
    page=Math.max(0,Math.min(pages-1,page))
    visible=filtered.slice(page*perPage,(page+1)*perPage)
    $('#libEmpty').innerHTML=visible.length?'':empty(loadingAll?'正在筛选…':'暂无符合条件的证券')
    $('#libSize').textContent=`${num(filtered.length,0)} 只`
    const step=(dir,n,title)=>action('page',n,icon(dir,16),'iconbtn',`aria-label="${title}" ${n>=pages||n<0?'disabled':''}`)
    $('#libPages').innerHTML=step('left',page-1,'上一页')+`<span>${page+1} / ${pages}</span>`+step('right',page+1,'下一页')
    renderRows()
    $('.lib-scroll').scrollTop=0
  }
  function updatePrices(){
    for(const tr of rows.rows){
      const q=books.get(tr.dataset.code)
      Object.keys(fields).forEach((k,i)=>{
        const cell=tr.cells[(etf?3:2)+i]
        cell.textContent=bookField(q,k);cell.title=dateTime(q)
        if(i<2)cell.className=tone(quoteMetric(q,'change'))
      })
    }
    quoteDetail()
  }

  function quoteDetail(){
    const slot=$('#libQuote',side)
    if(!selected||!slot)return
    const q=books.get(selected),d=quoteMetric(q,'change'),sp=spread(q)
    const warning=q?.trading&&quoteAge(q)>staleAfter?' · 延迟':''
    slot.innerHTML=`<div class="lib-price ${tone(d)}"><strong>${reading(q,'price')}</strong><b>${reading(q,'change')}</b>
      <small>${esc(dateTime(q)+warning)}</small></div>
      <div class="inv-stats">${metric('成交额',cash(q?.amount))}${etf?
        metric('买卖价差',sp==null?'—':num(sp,1)+' bp')+metric('换手率',reading(q,'turnover')):
        metric('PE (TTM)',reading(q,'pe'))+metric('PB',reading(q,'pb'))}</div>`
  }
  function drawChart(series,warning){
    S.stopPlot?.();S.stopPlot=null
    const {dates,lines}=aligned(series,period),plot=$('#libHistory',side)
    if(dates.length<2){
      plot.innerHTML=empty('共同交易日不足')+action('retry','','重新载入','link')
      return
    }
    const stat=trackStats(lines[0].values)
    const labels=lines.map((s,i)=>`<span><i class="c${i}"></i>${esc(s.name)} <b>${pct(s.values.at(-1))}</b></span>`).join('')
    const diff=lines.length>1?stat.total-lines[1].values.at(-1):null
    const note=warning||[...new Set(series.map(s=>s.warning).filter(Boolean))].join(' · ')
    plot.innerHTML=`<div class="inv-legend">${labels}</div><div id="libPlot" class="inv-plot"></div>
      <div class="inv-note">${date(dates[0])} – ${date(dates.at(-1))} · ${dates.length} 个收盘日</div>
      <div class="inv-stats">${metric('区间涨跌',pct(stat.total),'',tone(stat.total))}${metric('最大回撤',pct(stat.dd))}${diff==null?
        metric('年化波动',pct(stat.volatility,2,false)):metric('相差 · 百分点',(diff>0?'+':'')+num(diff*100),'',tone(diff))}</div>
      ${note?'<div class="inv-warn">'+esc(note)+'</div>':''}`
    S.stopPlot=watchPlot($('#libPlot'),(el,w,h)=>trackChart(el,w,h,dates,lines,'共同收盘日涨跌幅'))
  }
  async function chart(){
    histReq?.abort();S.stopPlot?.();S.stopPlot=null
    const req=histReq=new AbortController(),k=selected,other=bench
    const slot=$('#libHistory',side)
    slot.innerHTML=loading('正在对齐收盘日…')
    const fetchSeries=async code=>{
      if(cache.has(code))return cache.get(code)
      const result=await api('closes?code='+encodeURIComponent(code),undefined,req.signal)
      const name=info.benchmarks.find(i=>i.symbol===code)?.name||funds[code]?.[0]||byName(code)
      if(!result.rows?.length)throw Error('收盘数据不足')
      if(cache.size>12)cache.delete(cache.keys().next().value)
      const value={...result,name}
      cache.set(code,value)
      return value
    }
    const [first,next]=await Promise.allSettled([fetchSeries(k),...other?[fetchSeries(other)]:[]])
    if(req.signal.aborted||!active())return
    if(first.status==='rejected'){
      slot.innerHTML=empty(first.reason.message)+action('retry','','重试','link')
      return
    }
    drawChart([first.value,...next?.value?[next.value]:[]],next?.status==='rejected'?'对比行情暂缺，仅展示所选证券。':'')
  }
  function detail(k){
    selected=k
    const r=items.get(k)
    if(S.assetCode!==k)S.assetModel=null
    S.assetCode=k
    for(const tr of rows.rows)tr.classList.toggle('current',tr.dataset.code===k)
    if(!r){
      histReq?.abort();S.stopPlot?.();S.stopPlot=null
      side.innerHTML=empty('请选择可用证券')
      return
    }
    if(etf){
      S.libraryETF=k
      syncETFPath()
    }else history.replaceState(null,'','#pool/industry/'+basket.symbol+'/'+k)
    const i=r.parent
    const comp={none:'单独查看'}
    if(i)comp[i.symbol]=i.name
    if(etf){
      for(const c of hot.slice(0,3))if(c!==k&&funds[c])comp[c]=funds[c][0]
    }else for(const f of i.funds.slice(0,5))comp[f.code]=f.name
    comp.sh000300='沪深300'
    bench=i?.symbol||'sh000300'
    const parent=i?indexLink(i):esc(r.reference||'暂缺跟踪信息')
    const related=etf?
      (i&&baskets[i.symbol]?button('page','pool/industry/'+i.symbol,'选成分股 '+baskets[i.symbol].size+icon('right',13),'link'):'')+
      (i?.funds.length>1?action('peer',i.symbol,'同指数 ETF '+i.funds.length,'link'):'')+
      (baskets[i?.symbol]&&mapped.length>1?action('overlap','','对比成分','link'):''):
      (i.funds.length?button('page','etf/'+i.funds[0].code+'/peers','对应 ETF '+i.funds.length+icon('right',13),'link'):'')
    side.innerHTML=`<div class="inv-name"><h2>${esc(r.name)}</h2><span>${k}</span>${favorite(r)}</div>
      <div id="libQuote"></div>
      <div class="lib-links">${marketLink(k)}${S.info.volumeFactors?button('volumeProfile',k,'量价','btn'):''}${button('page','strategies/one/'+k,'选策略','btn')+button('page','test/one/'+k+'/cross',icon('chart',16)+'回测','btn primary')}</div>
      <div class="lib-source">${etf?'<div>'+tag(r.kind)+(r.cycle?`<b class="lib-timing">${r.cycle} · ${r.cycle==='T+0'?'当日可卖':'次交易日可卖'}</b>`:'')+'<span>'+esc(r.manager)+'</span>'+(S.info.etfHistory&&['宽基','行业主题','风格策略','主动'].includes(r.kind)?button('page','national/history/'+k,'资金历史','link'):'')+(S.info.allocations?button('page','national/'+k,'申赎与折溢价'+icon('right',13),'link'):'')+'</div>':''}
      <div><span>${etf?'跟踪参考':'所属指数'}</span>${parent}</div>${related?'<div>'+related+'</div>':''}</div>
      <div class="lib-chart-head"><h3>走势对比</h3>${button('compareQuotes',k,'更多对比'+icon('right',14),'link')}</div>
      <div class="lib-chart-filters"><select aria-label="对比基准" id="libBench">${opts(comp,bench)}</select>
        <select aria-label="对比区间" id="libPeriod">${opts(periods,period)}</select></div><div id="libHistory"></div>`
    $('#libBench').onchange=e=>{bench=e.target.value==='none'?'':e.target.value;chart()}
    $('#libPeriod').onchange=e=>{period=e.target.value;chart()}
    quoteDetail();chart()
  }
  function rankedView(first,reveal=false){
    const scope=base.filter(valid),coverage=scope.filter(k=>snapshot.quotes.has(k)).length
    lastRange=coverage+'/'+scope.length+' 已取价'
    frozen=true
    filtered=filterQuotes(base,snapshot.quotes,filters(),order,asc,byName)
    renderTable(reveal)
    if(first||!visible.includes(selected))selectFirst()
  }
  function selectFirst(){
    const k=visible.find(valid)||filtered.find(valid)
    if(k!==selected)detail(k)
    checks()
  }
  function readBase(){
    const seek=norm(query.value),exclude=$('#libST')?.checked
    const saved=new Set(personal.codes)
    base=list.filter(r=>(!kind||r.kind===kind)&&(!cycle||r.cycle===cycle)&&(!peer||r.parent?.symbol===peer)&&
      (!onlyStars||saved.has(r.code))&&(!exclude||!/^\*?ST/i.test(r.name))&&(!seek||r.search.includes(seek))).map(r=>r.code)
  }
  function status(text){
    const i=peer&&info.benchmarks.find(x=>x.symbol===peer)
    state.textContent=(peer?(i?.name||'同指数')+' · ':'')+text
    state.title=state.textContent
  }
  function stop(){
    serial++;quoteRequest?.abort();clearTimeout(timer);clearTimeout(waiting)
    loadingAll=false
  }
  async function refresh(full=false,first=false,reveal=false){
    stop()
    const serialNow=serial,req=quoteRequest=new AbortController(),live=()=>active()&&serialNow===serial
    const keys=[...new Set((full?base:[...visible,selected]).filter(valid))]
    if(!keys.length){
      if(full){filtered=[];renderTable();selectFirst()}
      status(!base.length?'无匹配结果':!filtered.length?'无符合条件的报价':'暂无可用报价');return
    }
    const poll=readPoll()
    let delay=15
    loadingAll=full
    if(full)status('正在更新 '+keys.length+' 只…')
    else if(!stamp)status('正在更新行情…')
    try{
      let done=0
      const packet=await quoteBatches(keys,path=>api(path,undefined,req.signal),live,[],(_,chunk)=>{
        done+=chunk.length;status('正在更新 '+done+' / '+keys.length)
      })
      if(!live()||!packet)return
      recordPacket(packet)
      const got=new Set()
      for(const q of packet.books){
        const k=q.code.slice(2)
        if(!items.has(k))continue
        books.set(k,acceptQuote(q,books.get(k)));got.add(k)
      }
      for(const k of keys)if(!got.has(k))books.delete(k)
      const day=snapshotDays(packet).brief
      const stale=packet.trading&&packet.books.some(q=>quoteAge(q)>staleAfter)
      stamp=packet.trading?(stale?'部分延迟 · ':'')+(poll.auto?poll.delay+' 秒刷新':'暂停刷新'):day||'休市快照'
      if(full){
        snapshot={time:Date.now(),ttl:packet.trading?30000:300000,codes:new Set(keys),
          quotes:new Map([...got].map(k=>[k,books.get(k)]))}
        loadingAll=false;rankedView(first,reveal)
      }
      if(got.size!==keys.length&&!full)stamp+=' · '+(keys.length-got.size)+' 只缺失'
      status(stamp+(frozen?' · '+lastRange+' · 顺序固定':''))
      updatePrices()
      delay=packet.trading?poll.delay:90
    }catch(e){
      if(!live())return
      if(full){
        loadingAll=false;frozen=false;snapshot=null;filtered=[];renderTable()
        $('#libEmpty').innerHTML=empty('未取得筛选数据')+action('refresh','','重试','link')
        status(e.message)
      }else status((books.size?'保留上次快照 · ':'')+e.message)
    }finally{
      if(live()){
        loadingAll=false
        if(poll.auto&&(!ranked||frozen))later(()=>{if(!document.hidden)refresh()},delay*1000)
      }
    }
  }
  function baseView(reveal=false){
    filtered=base.slice()
    if(order==='name')filtered=ordered(base,books,{order,asc},byName)
    renderTable(reveal)
  }
  function load(first=true,reveal=false,force=false){
    stop();readBase();page=0;ranked=needQuotes();frozen=false;lastRange=''
    if(!ranked||!base.length){
      baseView(reveal)
      if(first||!visible.includes(selected))selectFirst()
      refresh()
    }else if(!force&&snapshot&&Date.now()-snapshot.time<snapshot.ttl&&base.every(k=>!valid(k)||snapshot.codes.has(k))){
      rankedView(first,reveal);refresh()
    }else{
      loadingAll=true
      filtered=[];renderTable()
      refresh(true,first,reveal)
    }
  }
  function controls(){
    if(etf){$('#libKinds').innerHTML=kindButtons();syncETFPath()}
    for(const b of $$('[data-lib="cycle"]',host))b.setAttribute('aria-pressed',String(b.dataset.id===cycle))
    $('.lib-fav').setAttribute('aria-pressed',String(onlyStars))
    $('.lib-fav').classList.toggle('on',onlyStars)
  }
  function reset(){
    kind=cycle=peer=order=query.value='';onlyStars=asc=false
    for(const el of $$('.lib-filters select'))el.value=''
    if(!etf)$('#libST').checked=false
    controls()
  }
  query.oninput=()=>{stop();waiting=setTimeout(()=>load(),ranked?320:140)}
  query.onkeydown=e=>{if(e.key==='Enter')load()}
  $('.lib-filters').onchange=e=>{if(e.target!==query)load()}
  host.onchange=e=>{
    const t=e.target
    if(t.id!=='libAll'&&!t.dataset.check)return
    for(const k of t.id==='libAll'?visible.filter(valid):[t.dataset.check]){
      if(t.checked)checked.add(k);else checked.delete(k)
    }
    for(const el of $$('[data-check]',rows))el.checked=checked.has(el.dataset.check)
    checks()
  }
  host.onclick=e=>{
    const b=e.target.closest('button'),tr=e.target.closest('tr[data-code]')
    if(!b&&tr&&!e.target.closest('input,td:first-child,td:last-child')&&valid(tr.dataset.code)){
      if(!loadingAll){detail(tr.dataset.code);refresh()}
      return
    }
    if(!b?.dataset.lib)return
    const {lib:a,id}=b.dataset
    if(a==='index')return go('pool/industry/'+id)
    if(a==='reset'){reset();load()}
    if(a==='cycle'&&id!==cycle){cycle=id;controls();load()}
    if(a==='kind'){kind=id;peer='';controls();load()}
    if(a==='peer'){reset();peer=id;controls();load(false,true)}
    if(a==='stars'){onlyStars=!onlyStars;controls();load()}
    if(a==='refresh')load(false,true,true)
    if(a==='sort'){
      if(order!==id){order=id;asc=['name','pe','pb','spread'].includes(id)}
      else if(asc===['name','pe','pb','spread'].includes(id))asc=!asc
      else order=''
      load(false)
    }
    if(a==='clear'){checked.clear();renderRows()}
    if(a==='overlap'){
      const [left,right]=id==='pair'?[...checked]:[selected,bench]
      return compareMembers(items.get(left),right,mapped,go)
    }
    if(a==='compare')return showComparison('',[...checked].map(k=>items.get(k)))
    if(a==='rotate')return go('test/rotation/'+[...checked].join('-'))
    if(a==='batch')return showBatch(false,{title:etf?'勾选的 ETF':basket.name,codes:[...checked]})
    if(a==='section'){
      const pick=checked.size?[...checked]:[selected]
      const seed=pick.filter(valid).map(k=>items.get(k))
      if(!seed.length)return notify('请先选择证券')
      editSections('my',go,{name:etf?(kind||'我的')+' ETF':basket.name,items:seed}).catch(e=>notify(e.message))
    }
    if(a==='page'&&!loadingAll){page=+id;renderTable();selectFirst();refresh()}
    if(a==='view'&&!loadingAll){detail(id);refresh()}
    if(a==='retry'){cache.delete(selected);cache.delete(bench);chart()}
  }
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&readPoll().auto&&!loadingAll&&(!ranked||frozen))refresh()
  },{signal:requests.signal})
  S.refreshLibrary=()=>{
    if(onlyStars)load(false,true)
    else renderRows()
    const star=$('.inv-name .fav-star',side)
    if(star&&selected)star.outerHTML=favorite(items.get(selected))
  }
  detail(selected);load(false,true)
}

export function splitHoldings(a,b){
  const entries=map=>Object.entries(map).map(([code,name])=>({code,name}))
  return {
    both:entries(a).filter(r=>Object.hasOwn(b,r.code)),
    a:entries(a).filter(r=>!Object.hasOwn(b,r.code)),
    b:entries(b).filter(r=>!Object.hasOwn(a,r.code))
  }
}

// Compare dated index memberships only. No fund weights or holdings are inferred.
function compareMembers(left,right,options,go){
  const others=options.filter(i=>i.code!==left.code)
  if(!others.length)return
  const initial=others.find(r=>r.code===right)?.code||others[0].code
  const choices=others.map(r=>`<option value="${r.code}" ${r.code===initial?'selected':''}>${r.code}　${esc(r.name)}</option>`).join('')
  drawer('对比指数成分',`<div class="fund-compare">
      <div class="fund-pair"><b>${esc(left.name)} <small>${left.code}</small></b><span>对比</span>
        <select id="otherFund" aria-label="对比基金">${choices}</select></div>
      <div id="sharedOverview"></div><div id="shareTypes" class="inv-chips"></div>
      <div class="member-picker" id="shareMembers"></div>
      <div class="inv-note">按同一日期的指数样本代码统计，比例按只数计算。基金的实际持仓及其权重可能不同。</div></div>
      <div class="drawer-foot"><span id="shareCount" role="status"></span>
        ${action('saveMembers','','加入行情栏目','btn primary','disabled')}</div>`,'可切换到已核对过跟踪关系和成分名单的 ETF')
  const root=$('.fund-compare'),slot=$('#sharedOverview'),tabs=$('#shareTypes'),host=$('#shareMembers')
  const save=$('[data-lib="saveMembers"]'),status=$('#shareCount'),select=$('#otherFund')
  let req,selection=[],items=new Map(),title
  function selected(codes){
    selection=codes
    save.disabled=!codes.length
    status.textContent='已选 '+codes.length+' 只'
  }
  function bar(r,n,count,side){
    const ratio=count/n
    return `<div class="overlap-row ${side}"><span>${r.code} · ${esc(r.parent.name)}</span><b>${count} / ${n}　${pct(ratio,1,false)}</b>
       <div><i style="width:${ratio*100}%"></i></div></div>`
  }
  async function show(){
    const other=others.find(r=>r.code===select.value)
    if(!other)return
    req?.abort()
    const task=req=new AbortController()
    tabs.replaceChildren();host.replaceChildren();selected([])
    slot.innerHTML=loading('核对两份成分名单…')
    try{
      const fetchGroup=r=>api('constituents?code='+r.parent.symbol,undefined,task.signal)
      const [a,b]=await Promise.all([fetchGroup(left),fetchGroup(other)])
      if(!root.isConnected||task.signal.aborted)return
      if(a.date!==b.date)throw Error('成分名单日期不一致，暂不合并比较')
      const groups=splitHoldings(a.members,b.members)
      items=new Map(Object.values(groups).flat().map(r=>[r.code,r]))
      const n=groups.both.length
      slot.innerHTML=`<div class="one-title"><h3>共有 ${n} 只成分股</h3><small>${date(a.date)} · 合计去重 ${items.size} 只</small></div>
        ${bar(left,n+groups.a.length,n,'first')}${bar(other,n+groups.b.length,n,'second')}`
      const labels={both:'共同成分',a:left.code+' 独有',b:other.code+' 独有'}
      function switchGroup(id){
        tabs.innerHTML=Object.entries(labels).map(([k,v])=>action('share',k,v+' '+groups[k].length,k===id?'on':'')).join('')
        chooseMembers(host,groups[id],()=>selection,selected)
      }
      tabs.onclick=e=>{
        const el=e.target.closest('button[data-id]')
        if(el)switchGroup(el.dataset.id)
      }
      title=left.code+' 与 '+other.code
      switchGroup(n?'both':'a')
    }catch(e){if(!task.signal.aborted&&root.isConnected)slot.innerHTML=empty(e.message)}
  }
  save.onclick=()=>{
    if(selection.length)editSections('my',go,{name:title,items:selection.map(k=>items.get(k))}).catch(e=>notify(e.message))
  }
  select.onchange=show
  show()
}
