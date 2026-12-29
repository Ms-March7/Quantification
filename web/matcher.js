// 单只证券的研究视图。复用行情名录、星标、图表，条件和回测结果只在本次弹窗中保留。
import {S,$,$$,outcomeLabels,families,api,button,css,date,drawer,empty,esc,ext,icon,loading,num,pct,tone} from './ui.js'
import {matchSecurity,matchNames,loadMatchNames,tryStudy} from './live.js'
import {symbol,valid} from './watchlist.js'
import {starButton,strategyStars} from './stars.js'
import {descriptions,raceChart,sources} from './strategies.js'
import {watchPlot} from './plots.js'
import {tapeChart} from './livechart.js'

let current=null
const title=icon('target',21)+'策略优选'
const nameOf=k=>esc(S.info.models[k])
const gain=x=>`<b class="${tone(x)}">${pct(x)}</b>`
const loss=x=>pct(x<.00005?0:-x)
const tabs=(action,items,active)=>`<div class="match-tabs">${Object.entries(items).map(([k,v])=>
  `<button data-a="${action}" data-v="${k}" aria-pressed="${k===active}">${v}</button>`).join('')}</div>`

function cleanup(){
  current?.request?.abort()
  current?.stop?.()
  current=null
}
function begin(stock){
  cleanup()
  const ctx=current={stock,tab:'curve',list:'chosen',request:new AbortController()}
  const label=stock?`<button class="match-name" data-a="matchPick" title="更换证券">
    <strong>${esc(stock.name||stock.code)}</strong>${stock.name&&stock.name!==stock.code?'<small>'+stock.code+'</small>':''}${icon('down',15)}</button>`:''
  drawer(title+label,'<section id="match" aria-live="polite"></section>')
  ctx.host=$('#match')
  ctx.host.tabIndex=-1
  ctx.host.focus({preventScroll:true})
  const dialog=$('#drawer')
  const observer=new MutationObserver(()=>{
    if(current===ctx&&(!dialog.open||!ctx.host.isConnected))cleanup()
  })
  observer.observe(dialog,{attributes:true,attributeFilter:['open'],childList:true})
  ctx.request.signal.addEventListener('abort',()=>observer.disconnect(),{once:true})
  return ctx
}
const alive=ctx=>ctx===current&&ctx.host.isConnected&&$('#drawer').open

export function pickSecurity(){
  const ctx=begin(null)
  css(ctx.host,`<div class="match-picker">
    <label class="match-find">${icon('search',18)}<input id="matchQuery" type="search" aria-label="查找股票或 ETF" autocomplete="off" placeholder="输入名称、代码或拼音首字母"></label>
    <p id="matchScope"></p><div id="matchChoices"></div>
    <small>仅比较所选证券的择时策略，支持沪深北股票、ETF 和港股。</small></div>`)
  const field=$('#matchQuery'),choices=$('#matchChoices')
  let active=-1
  function render(){
    if(!alive(ctx))return
    const text=field.value.trim()
    ctx.choices=matchNames(text)
    $('#matchScope').textContent=text?'匹配结果':'我的自选'
    css(choices,ctx.choices.map(({code,name})=>`<button data-a="matchRun" data-v="${code}">
      <span class="match-exchange">${symbol(code).slice(0,2).toUpperCase()}</span>
      <strong>${esc(name)}</strong><small>${code}</small>${icon('right',15)}</button>`).join('')||
      empty(text?'暂无匹配，可输入完整代码':'输入证券名称或代码开始比较'))
    active=-1
  }
  function update(){
    render()
    const task=loadMatchNames(field.value.trim())
    if(task)task.then(render)
  }
  field.oninput=e=>{if(!e.isComposing)update()}
  field.oncompositionend=update
  field.onkeydown=e=>{
    if(e.isComposing||!ctx.choices.length)return
    if(e.key==='Enter'){e.preventDefault();showMatcher(ctx.choices[Math.max(0,active)]);return}
    if(!['ArrowUp','ArrowDown'].includes(e.key))return
    e.preventDefault()
    const options=$$('button',choices)
    options[active]?.classList.remove('chosen')
    active=e.key==='ArrowDown'?(active+1)%options.length:(active<1?options.length:active)-1
    options[active].classList.add('chosen')
    options[active].scrollIntoView({block:'nearest'})
  }
  field.focus()
  update()
}

const ranges={default:'默认', '3y':'近 3 年','5y':'近 5 年',all:'全部历史',custom:'自定义'}
const matchLabel=d=>(d.period==='default'&&d.available>=d.minEvaluation?'默认 '+num(d.available,0)+' 日':d.period==='default'?'默认区间':ranges[d.period])+' · '+(d.catalog==='base'?'原版':'扩展')+' '+d.models
const dateRange=(a,b)=>date(a)+' – '+date(b)
const countPassed=(d,key)=>(d.rolling||[]).filter(w=>w.picked.includes(key)).length

function config(ctx){
  const d=ctx.data
  ctx.stop?.()
  ctx.stop=null
  ctx.form={period:d.period,catalog:d.catalog}
  const from=d.period==='custom'?ctx.options.start:d.start||d.earliest||d.first
  const to=ctx.options.end||d.end
  css(ctx.host,`<div class="match-options">
    <h3>回测设置</h3>
    <div class="match-field"><b>回测区间</b>${tabs('matchPeriod',ranges,d.period)}</div>
    <div class="match-dates" ${d.period==='custom'?'':'hidden'}>
      <label>开始日期<input type="date" id="matchFrom" max="${d.latest}" value="${esc(from)}" required></label>
      <label>结束日期<input type="date" id="matchTo" max="${d.latest}" value="${esc(to)}" required></label>
    </div>
    <p id="matchPeriodHint"></p>
    <div class="match-field"><b>策略范围</b>${tabs('matchCatalog',{all:'扩展 38 套',base:'原版 26 套'},d.catalog)}</div>
    <p id="matchCatalogHint"></p>
    <div class="match-note">${icon('info',15)}<span>按实际交易日切分，约前 70% 初筛、后 30% 验证。切换区间会重新筛选，仅对本次个股比较生效。</span></div>
    <div class="match-apply">${button('matchBack','','取消','btn')}${button('matchApply','','重新比较','btn primary')}</div>
  </div>`)
  updateOptions(ctx)
  $('#match [data-a=matchPeriod][aria-pressed=true]').focus({preventScroll:true})
}
function updateOptions(ctx){
  const d=ctx.data,{period,catalog}=ctx.form
  for(const b of $$('#match .match-field button')){
    b.setAttribute('aria-pressed',String(b.dataset.v===(b.dataset.a==='matchPeriod'?period:catalog)))
  }
  $('#match .match-dates').hidden=period!=='custom'
  const hint=period==='default'?'取最近 1,200 个交易日，历史较短时使用全部可评估日。':
    period==='all'?'按需读取更早日线，使用预热后的全部有效交易日。':
    period==='custom'?'可选更早日期，按需补取预热数据。休市日按区间内首末交易日计算。':'从最后一根完整日线回看 '+period[0]+' 个自然年。'
  $('#matchPeriodHint').textContent=hint+'已读取 '+dateRange(d.first,d.latest)+'。'+(d.historyNote?d.historyNote+'。':'')
  const extra=catalog==='base'?'复核扩库前的结果，保留 60 日预热。':'含名家方法、时序动量和短线反转，保留 200 日预热。'
  $('#matchCatalogHint').textContent=extra+'预热后至少需要 '+d.minEvaluation+' 个交易日。'
}
function applyOptions(ctx){
  const params={...ctx.form}
  if(params.period==='custom'){
    const from=$('#matchFrom'),to=$('#matchTo')
    to.setCustomValidity(from.value&&to.value&&from.value>to.value?'结束日期不能早于开始日期':'')
    if(!from.reportValidity()||!to.reportValidity())return
    params.start=from.value
    params.end=to.value
  }
  return showMatcher(ctx.stock,params,ctx)
}

function shortState(ctx){
  const d=ctx.data,custom=d.period==='custom',reserve=Math.max(0,d.warmup-d.count)
  const gap=reserve+d.minEvaluation-d.available
  const retry=custom?button('matchReset','','恢复默认','btn primary'):
      d.catalog==='all'&&d.count>=564?button('matchBase','','用原版 26 套','btn primary'):''
  css(ctx.host,`<div class="match-state">${icon('calendar',28)}<h3>${custom?'所选区间过短':'历史样本不足'}，暂不优选</h3>
    <p>${dateRange(d.first,d.end)} · 共 ${d.count} 根有效日线</p>
    <div class="match-progress"><i style="width:${100*d.available/d.minEvaluation}%"></i></div>
    <span>${d.warmup} 日预热后，所选区间可评估 ${d.available} 日，至少需要 ${d.minEvaluation} 日。<br>还差 ${gap} 个交易日。${d.fallback?'已按原版 26 套计算。':''}</span>
    <div>${button('matchPick','','换一只证券','btn')} ${retry}</div></div>`)
}

export async function showMatcher(stock,options={},prior=null){
  if(!stock||!valid(stock.code))return pickSecurity()
  const fromBatch=prior?.fromBatch??(current?.fromBatch&&alive(current))
  const ctx=begin(stock)
  ctx.fromBatch=fromBatch
  if(fromBatch)$('#drawer .drawer-top').insertAdjacentHTML('afterbegin',button('resumeBatch','',icon('left',14)+'返回批量','link batch-back'))
  ctx.options=options
  const params=new URLSearchParams({code:stock.code,...options})
  css(ctx.host,`<div class="match-state">${loading('正在比较策略…')}<span>${['all','custom'].includes(options.period)?'正在核对更早日线和预热期':'只使用已收盘日线'}</span></div>`)
  try{
    const data=await api('match?'+params,undefined,ctx.request.signal)
    if(!alive(ctx))return
    if(data.code!==stock.code)throw Error('返回的代码不一致，请重试')
    ctx.data=data
    $('#drawer .drawer-top>.iconbtn').insertAdjacentHTML('beforebegin',
      button('matchConfig','',icon('calendar',15)+'<span>'+matchLabel(data)+'</span>'+icon('down',13),'match-config','选择回测区间与策略范围'))
    if(data.state==='short')return shortState(ctx)
    ctx.list=data.candidates.length&&prior?.list!=='all'?'chosen':'all'
    ctx.key=data.picked[0]||data.candidates[0]||data.rows[0].model
    if(prior){
      ctx.tab=prior.tab
      if(data.rows.some(r=>r.model===prior.key&&(ctx.list==='all'||r.selected)))ctx.key=prior.key
    }
    report(ctx)
  }catch(e){
    if(!alive(ctx)||e.name==='AbortError')return
    css(ctx.host,`<div class="match-state">${icon('info',26)}<h3>暂时无法比较</h3><p>${esc(e.message)}</p>
      <div>${button('matchPick','','换股','btn')} ${Object.keys(options).length?button('matchReset','','恢复默认','btn'):''} ${button('matchRetry','','重试','btn primary')}</div></div>`)
  }
}
export function conclusion(data){
  if(data.warning)return [data.warning,'以下仅供复核，数据补齐后再筛选。']
  if(!data.candidates.length)return ['没有策略通过初筛','可以查看每套策略的初筛明细，末段收益不参与补选。']
  if(!data.picked.length)return ['暂无策略通过验证','入围策略未达到全部条件。点选左侧策略可查看原因。']
  const number=data.picked.filter(k=>countPassed(data,k)>=2).length
  const hint=data.rolling?.length?number?'其中 '+number+' 套也通过了至少两轮分期检验。':'分期检验中，没有一套能通过至少两轮。':
    data.fallback?'预热日不足，已采用原版 26 套。':'已扣除模拟交易费用，按初筛顺序展示。'
  const winners=data.rows?.filter(r=>r.passed&&['both','return'].includes(r.outcome)).length
  const headline=data.picked.length+' 套策略通过末段验证'
  return [headline+(winners==null?'':' · '+winners+' 套收益领先'),hint]
}
function status(data,row){
  if(!row.selected)return ['未入围','']
  if(data.warning)return ['待复核','review']
  if(row.passed)return [outcomeLabels[row.outcome]||'通过',row.outcome==='risk'?'risk':'pass']
  if(row.test.drawdown>data.maxDrawdown)return ['高回撤','review']
  if(row.test.total>0&&row.test.withoutBest<=0)return ['收益集中','review']
  return ['未通过','']
}
function header(ctx){
  const d=ctx.data,[headline,description]=conclusion(d)
  const iconKey=d.picked.length?'check':d.warning?'info':'filter'
  return `<div class="match-summary">
    <div><i class="match-badge ${d.picked.length?'good':''}">${icon(iconKey,19)}</i><div><h3>${esc(headline)}</h3><small>${description}</small></div></div>
    <div class="match-hold"><span>同期持有 ${gain(d.hold.total)}</span><span>最大回撤 <b>${loss(d.hold.drawdown)}</b></span></div>
  </div>`
}
function report(ctx){
  const d=ctx.data
  css(ctx.host,`<div class="match-report">
    ${header(ctx)}
    <div class="match-work">
      <section class="match-side">
        <div id="matchFilter"></div>
        <div id="matchList" aria-label="策略对照"></div>
      </section>
      <section class="match-main" id="matchMain"></section>
    </div>
    <div class="match-footer"><span title="${esc([d.source,'预热 '+d.warmup+' 日',d.historyNote].filter(Boolean).join(' · '))}">初筛 ${dateRange(d.start,d.periods.at(-1)[1])}</span>
      <span class="validation">验证 ${dateRange(d.split,d.end)} · ${d.days.length} 日</span>
      <span id="starStatus" role="status"></span>
      ${button('matchMethod','',icon('help',14)+'筛选方法','link')}</div>
  </div>`)
  choiceList(ctx)
  detail(ctx)
}
function choiceList(ctx){
  const d=ctx.data
  const items=d.candidates.length?{chosen:'入围 '+d.candidates.length,all:'全部 '+d.models}:{all:'全部 '+d.models+' 套'}
  css($('#matchFilter'),tabs('matchList',items,ctx.list))
  if(ctx.list==='all'){
    const names=[...Object.values(families).map(f=>f.name),'先锋候选'].filter(k=>d.rows.some(r=>r.family===k))
    $('#matchFilter').insertAdjacentHTML('beforeend',`<label class="match-category">
      ${icon('filter',14)}<select aria-label="按策略类别筛选"><option value="">所有类别</option>
      ${names.map(k=>`<option value="${esc(k)}" ${ctx.family===k?'selected':''}>${esc(k)} · ${d.rows.filter(r=>r.family===k).length}</option>`).join('')}</select>${icon('down',12)}</label>`)
    $('#matchFilter select').onchange=e=>{
      ctx.family=e.target.value
      const group=d.rows.filter(r=>!ctx.family||r.family===ctx.family)
      if(!group.some(r=>r.model===ctx.key)){ctx.key=group[0].model;detail(ctx)}
      choiceList(ctx)
      $('#matchFilter select').focus({preventScroll:true})
    }
  }
  const rows=d.rows.filter(row=>ctx.list==='all'?!ctx.family||row.family===ctx.family:row.selected)
  css($('#matchList'),rows.map(row=>{
    const [label,kind]=status(d,row)
    return `<button class="match-row" data-a="matchFocus" data-v="${row.model}" aria-pressed="${ctx.key===row.model}">
      <span><strong>${nameOf(row.model)}</strong><small class="match-status ${kind}">${label}</small></span>
      <span>收益 ${gain(row.test.total)} <i></i>回撤 <b>${loss(row.test.drawdown)}</b></span>
    </button>`
  }).join(''))
  $('#matchList [aria-pressed=true]')?.scrollIntoView({block:'nearest'})
}
export function explanation(d,row){
  if(d.warning)return '日线可能不完整，暂停优选。'
  if(!row.selected)return row.dev.reasons.join('，')+'。末段仅作对照。'
  if(!row.passed)return row.reasons.join('，')+'。'
  const t=row.test,excess=t.total-d.hold.total,saved=d.hold.drawdown-t.drawdown
  const diff=(name,value,more,less)=>name+(value===0?'持平':(value>0?more:less)+
    (Math.abs(value)<.0005?'不到 0.05':num(100*Math.abs(value),1))+' 个百分点')
  return '比同期持有，'+diff('收益',excess,'高 ','低 ')+'，'+diff('最大回撤',saved,'少 ','多 ')+
    '。'+(t.closed<6?'平仓样本较少。':'')
}
const metric=(title,value)=>`<div><small>${title}</small>${value}</div>`
function detail(ctx){
  ctx.stop?.()
  ctx.stop=null
  const d=ctx.data,r=d.rows.find(row=>row.model===ctx.key),s=r.test
  const [label,kind]=status(d,r)
  const check=rollingSummary(d,ctx.key)
  const foldLabel='分期与年度'+(check.total?' <small>'+check.passed+'/'+check.total+'</small>':'')
  const title=`<div class="match-detail-head"><div><h3>${nameOf(ctx.key)}</h3>
    ${starButton('strategyStar',ctx.key,S.info.models[ctx.key],strategyStars.has(ctx.key))}
    <span class="match-status ${kind}">${label}</span></div>
    <div><small>${esc(r.family)} · 初筛 ${r.dev.positive}/3 段盈利</small>
      ${d.market==='cn'&&!d.warning?button('matchStudy',ctx.key,icon('bars',14)+'试看信号','match-study','在这只股票的日 K 上临时查看 G/S 信号'):''}</div></div>`
  css($('#matchMain'),`${title}
    <div class="match-figures">
      ${metric('验证期收益',gain(s.total))}
      ${metric('最大回撤','<b>'+loss(s.drawdown)+'</b>')}
      ${metric('加费后收益',gain(s.stress))}
      ${metric('盈利 / 平仓','<b>'+s.wins+' / '+s.closed+' 笔</b>')}
    </div>
    <p class="match-explain ${r.passed?'':'muted'}">${icon(r.passed?'check':'info',15)}${esc(explanation(d,r))}</p>
    ${tabs('matchTab',{curve:'收益对比',rolling:foldLabel,day:'日 K 买卖',trades:'交易明细',rule:'规则与初筛'},ctx.tab)}
    <div id="matchContent"></div>`)
  const body=$('#matchContent')
  if(ctx.tab==='rule')return css(body,rule(d,r))
  if(ctx.tab==='rolling')return css(body,rolling(ctx))
  if(ctx.tab==='trades')return css(body,ledger(s))
  const day=ctx.tab==='day'
  const legend=day?`<span><i class="buy"></i>B 买入</span><span><i class="sell"></i>S 卖出</span><small>模拟开盘成交 · ${d.market==='hk'?'后复权':'前复权'}</small>`:
    `<span><i></i>${nameOf(ctx.key)}</span><span><i class="base"></i>同期持有</span><small>累计收益</small>`
  css(body,`<div class="match-legend">${legend}</div><div class="plot" id="matchPlot"></div>`)
  const plot=$('#matchPlot')
  if(day){
    const rows=fillRows(d,s)
    const options={period:'day',data:{code:symbol(d.code)},count:rows.length,
      marks:false,cfg:{main:'none',panels:[],signals:true}}
    ctx.stop=watchPlot(plot,(el,w,h)=>tapeChart(el,w,h,rows,options))
  }else{
    const p={days:d.days,models:{[ctx.key]:s},benchmarkName:'同期持有',primaryColor:'var(--blue)',benchmark:d.hold.nav}
    ctx.stop=watchPlot(plot,(el,w,h)=>raceChart(el,w,h,p,[ctx.key]))
  }
}

export function fillRows(d,stat){
  const fills=new Map()
  for(const t of stat.trades){
    fills.set(t.buy,'G')
    if(t.sell)fills.set(t.sell,'S')
  }
  return d.candles.map(([o,c,h,l,v,change],i)=>{
    const time=d.days[i],event=fills.get(time)
    return {time,o,c,h,l,v,change,study:event?{event,fill:true}:null}
  })
}


export function rollingSummary(d,key){
  const n=d.rolling?.length||0
  const selected=(d.rolling||[]).filter(w=>w.candidates.includes(key)).length
  return {selected,passed:countPassed(d,key),total:n}
}
function yearTable(d,key){
  const rows=d.rows.find(r=>r.model===key)?.test.years
  if(!rows?.length||rows.length!==d.hold.years?.length)return ''
  return `<details class="match-years"><summary>验证期年度对照 <small>${rows.length} 个自然年 · 按实际日期</small></summary>
    <table><thead><tr><th>实际区间</th><th>策略收益</th><th>持有收益</th><th>策略回撤</th><th>持有回撤</th></tr></thead>
      <tbody>${rows.map((r,i)=>`<tr><td>${dateRange(r.start,r.end)}</td><td>${gain(r.total)}</td><td>${gain(d.hold.years[i].total)}</td>
        <td>${loss(r.drawdown)}</td><td>${loss(d.hold.years[i].drawdown)}</td></tr>`).join('')}</tbody></table>
    <p>按主验证期实际覆盖的交易日拆分，年末持仓延续到下一年。每段从上一年末净值或验证期初始资金起算，回撤在段内计算。</p>
  </details>`
}

function rolling(ctx){
  const d=ctx.data,key=ctx.key
  const {selected,passed,total}=rollingSummary(d,key)
  const years=yearTable(d,key)
  if(!total)return `<div class="match-scroll match-rolling">${years.replace('<details ','<details open ')}
    <p>分期检验至少需 ${d.minRolling} 个评估日，当前有 ${d.available} 个。可尝试更长区间。</p></div>`
  const focus=ctx.window??total-1
  const lines=d.rolling.map((w,i)=>{
    const s=w.stats[key],inList=w.candidates.includes(key),ok=w.picked.includes(key)
    const label=!inList?'未入围':d.warning&&i===total-1?'待复核':ok?outcomeLabels[s.outcome]||'通过':'未通过'
    return `<tr class="${focus===i?'focused':''}">
      <td><button data-a="matchWindow" data-v="${i}" aria-pressed="${i===focus}" title="查看这一轮的初筛与结果">${dateRange(w.split,w.end)}${icon('down',12)}</button></td>
      <td>${gain(s.total)}</td><td>${gain(w.hold.total)}</td><td>${loss(s.drawdown)}</td>
      <td><span class="match-status ${ok?s.outcome==='risk'?'risk':'pass':''}">${label}</span></td></tr>`
  }).join('')
  const w=d.rolling[focus],s=w.stats[key]
  return `<div class="match-scroll match-rolling">${years}
    <p>每轮重新初筛，随后验证 ${w.days} 日。<strong>${nameOf(key)} 入围 ${selected} 轮，通过 ${passed} 轮。</strong></p>
    <table><thead><tr><th>验证区间</th><th>策略收益</th><th>持有收益</th><th>策略回撤</th><th>结果</th></tr></thead>
    <tbody>${lines}</tbody></table>
    <div class="match-fold">
      <b>第 ${focus+1} 轮</b>　初筛 ${dateRange(w.start,w.trainEnd)}　·　持有回撤 ${loss(w.hold.drawdown)}<br>
      ${s.reasons.length?esc(s.reasons.join('，'))+'。':''}本轮通过${w.picked.length?' '+w.picked.map(nameOf).join('、')+'。':' 0 套。'}
    </div>
    <p>三轮验证区间互不重叠，与主检验使用同一段历史。未入围的收益仅供对照，分期结果不改变主名单。</p>
  </div>`
}

function ledger(stat){
  if(!stat.trades.length)return empty('验证期没有成交')
  const rows=stat.trades.slice().reverse().map(t=>`<tr>
    <td>${date(t.signal).slice(2)}</td><td>${date(t.buy).slice(2)}</td>
    <td>${t.sell?date(t.sell).slice(2):'—'}</td><td>${t.days}</td><td>${esc(t.reason)}</td>
    <td>${gain(t.net)}</td></tr>`).join('')
  return `<div class="match-scroll"><p>按买入日期倒序 · S 为退出信号，期末未平仓按收盘估值。</p>
    <table><thead><tr><th>信号日</th><th>买入</th><th>卖出</th><th>持有日</th><th>退出</th><th>净收益</th></tr></thead><tbody>${rows}</tbody></table></div>`
}
function rule(d,row){
  const [trigger,entry,exit,hint]=descriptions[row.model]
  const dev=row.dev
  const periods=d.periods.map(([a,b],i)=>{
    const x=dev.blocks[i]
    return `<tr><td>${date(a).slice(2)} – ${date(b).slice(2)}</td><td>${gain(x.total)}</td><td>${loss(x.drawdown)}</td><td>${x.closed}</td></tr>`
  }).join('')
  return `<div class="match-scroll">
    <p><b>买入</b>${entry}<br><b>退出</b>${exit}另设 20 日持仓上限。</p>
    <table><thead><tr><th>初筛区间</th><th>收益</th><th>回撤</th><th>平仓</th></tr></thead>
    <tbody>${periods}</tbody></table>
    <p>初筛加费后 ${gain(dev.stress)}，扣除最佳一笔后 ${gain(dev.withoutBest)}。<br>
    验证期扣除最大单笔盈利后 ${gain(row.test.withoutBest)}，持仓时间占 ${pct(row.test.invested,1,false)}。</p>
    <details class="match-exits"><summary>${icon('down',13)} 去掉 20 日持仓上限会怎样</summary>
      <table><thead><tr><th>验证期退出方式</th><th>收益</th><th>回撤</th><th>平仓</th><th>期末</th></tr></thead>
      <tbody>${[row.test,row.signalOnly].map((s,i)=>`<tr><td>${i?'仅看 S 信号':'S 或 20 日到期'}</td>
        <td>${gain(s.total)}</td><td>${loss(s.drawdown)}</td><td>${s.closed}</td><td>${s.open?'持有':'空仓'}</td></tr>`).join('')}</tbody></table>
      <p>使用同一验证区间和费用重新模拟，期末持仓按收盘估值。这里只作比较，不改入围和验证结果。</p>
    </details>
    <p>${trigger} · ${hint}</p>
    ${sources[row.model]?`<p>${ext(sources[row.model][1],sources[row.model][0])}　${esc(sources[row.model][2])}</p>`:''}
    ${button('page','strategies/'+row.model,'去策略库做组合比较'+icon('right',14),'link')}</div>`
}
function method(ctx){
  const d=ctx.data
  ctx.stop?.()
  ctx.stop=null
  const fees={
    cn:'按 100 股一手估算。佣金万分之 2.5，最低 5 元，另计过户费、历史卖出印花税和单边 5 个基点滑点。涨停开盘放弃买入，跌停开盘延后卖出。风险警示记录仅覆盖已核实样本。',
    etf:'按 100 份一手估算。佣金万分之 2.5，最低 5 元，另计单边 5 个基点滑点。未逐只还原 ETF 涨跌停和实际费率。',
    hk:'港股使用行情源后复权价，按港元连续份额模拟，单边综合成本假设为 0.2%。未还原每手股数、逐项税费和分派。'
  }
  css(ctx.host,`<div class="match-method"><div>${button('matchBack','',icon('left',15)+'返回结果','link')}<h3>这些策略如何入围</h3></div>
    <div class="match-steps">
    <section><h4>01　同一只证券，分三段初筛</h4>
      <p>${esc(d.source)} · ${dateRange(d.first,d.end)} 共 ${num(d.count,0)} 根有效日线，预留至少 ${d.warmup} 根预热，本次评估 ${num(d.available,0)} 日。约前 70% 用于初筛，${date(d.start)} 至 ${date(d.periods.at(-1)[1])}。</p>
      ${d.historyNote?'<p>'+esc(d.historyNote)+'。</p>':''}
      <p>${d.models} 套规则各跑三段。至少两段盈利、共平仓 8 笔，加费后和扣掉最大单笔已实现盈利后都要赚钱。取三段「净收益率减最大回撤幅度」的中位数排序，同类只留一套，最多 ${d.limit} 套。因子选股需要对股票池做横向排名，单只证券的优选只比较择时规则。</p></section>
    <section><h4>02　锁定名单，再看最后约 30%</h4>
      <p>${date(d.split)} 至 ${date(d.end)} 单独验证，不再补选或改变初筛排名。至少平仓 3 笔、其中 2 笔盈利，加费后和扣掉最大一笔盈利后均需赚钱。后者也考虑期末浮盈。最大回撤不超过 ${pct(d.maxDrawdown,0,false)}。</p>
      <p>收益须不低于同期持有，或最大回撤比持有相对减少至少 20% 且至少少 2 个百分点。「收益领先」表示收益严格高于持有，「回撤改善」表示满足上述回撤门槛但收益未领先。「两项改善」同时满足两条，「收益持平」指收益相同且未达到回撤门槛。</p></section>
    <section><h4>03　按下一次开盘模拟</h4>
      <p>各段独立空仓起步，初始 100 万。只用 G/S，收盘出信号，下一根可交易日线开盘执行，最多持有 20 个交易日，持仓中不加仓。期末按收盘估值，浮动盈亏计入收益，未平仓不计笔数。同期持有从首个可成交开盘买入。</p>
      <p>${fees[d.market]} 加费测试在每次成交时额外按净值扣 ${pct(d.costShock,2,false)}，沿用相同的买卖日期。验证期因交易限制等未执行 ${d.rows.find(r=>r.model===ctx.key).test.blocked} 次。</p></section>
    <section><h4>04　分期检验</h4><p>满 ${d.minRolling} 个评估日后，取约前一半做第一轮初筛，后半段依次分成三个等长验证窗。每轮把初筛和验证区间一起向后移动一个验证窗，重新初筛。验证期不重叠，但与主检验共享历史，不能视为独立的新样本。通过条件与主检验相同。</p></section>
    <section><h4>如何理解结果</h4><p>规则设计时看过历史样本。多次比较可能碰巧筛出赢家，历史通过不能保证未来收益或限制实际损失。公开行情可能缺失，模拟不含市场冲击和盘口深度。</p>
      ${ext('https://www.cfainstitute.org/insights/professional-learning/refresher-readings/2026/backtesting-and-simulation','CFA Institute · 回测与模拟')}
      ${ext('https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf','多次比较与回测过拟合')}</section>
    </div></div>`)
}

export function matchAction(action,value){
  if(action==='matchCurrent')return showMatcher(matchSecurity())
  if(action==='matchPick')return pickSecurity()
  const ctx=current
  if(!ctx||!alive(ctx))return
  if(action==='matchRetry')return showMatcher(ctx.stock,ctx.options)
  if(action==='matchReset')return showMatcher(ctx.stock)
  if(action==='matchBase')return showMatcher(ctx.stock,{catalog:'base'})
  if(action==='matchConfig'&&ctx.data)return config(ctx)
  if(action==='matchBack'&&ctx.data)return ctx.data.state==='short'?shortState(ctx):report(ctx)
  if(action==='matchApply'&&ctx.form)return applyOptions(ctx)
  if(action==='matchPeriod'&&ctx.form&&Object.hasOwn(ranges,value)){
    ctx.form.period=value
    return updateOptions(ctx)
  }
  if(action==='matchCatalog'&&ctx.form&&['base','all'].includes(value)){
    ctx.form.catalog=value
    return updateOptions(ctx)
  }
  if(action==='matchRun')return showMatcher(ctx.choices?.find(r=>r.code===value))
  if(!ctx.data?.rows?.length)return
  if(action==='matchStudy'&&ctx.key===value&&ctx.data.market==='cn'&&!ctx.data.warning)
    return tryStudy(ctx.data.code,ctx.key)
  if(action==='matchMethod')return method(ctx)
  if(action==='matchWindow'&&ctx.tab==='rolling'&&ctx.data.rolling[+value]&&$('.match-rolling')){
    ctx.window=+value
    const top=$('.match-rolling').scrollTop
    css($('#matchContent'),rolling(ctx))
    $('.match-rolling').scrollTop=top
    $('.match-rolling [aria-pressed=true]').focus({preventScroll:true})
  }
  if(action==='matchList'&&['chosen','all'].includes(value)){
    ctx.list=value
    ctx.family=''
    if(value==='chosen'&&!ctx.data.candidates.includes(ctx.key)){
      ctx.key=ctx.data.picked[0]||ctx.data.candidates[0]
      detail(ctx)
    }
    choiceList(ctx)
    $('#matchFilter [aria-pressed=true]')?.focus({preventScroll:true})
  }
  if(action==='matchFocus'&&ctx.data.rows.some(r=>r.model===value)){
    ctx.key=value
    for(const b of $$('#matchList button'))b.setAttribute('aria-pressed',String(b.dataset.v===value))
    detail(ctx)
  }
  if(action==='matchTab'&&['curve','rolling','day','trades','rule'].includes(value)){
    ctx.tab=value
    detail(ctx)
    $('#matchMain [aria-pressed=true][data-a=matchTab]')?.focus({preventScroll:true})
  }
}
