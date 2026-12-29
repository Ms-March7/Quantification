import {S,$,$$,api,button,date,empty,esc,ext,icon,loading,main,num,pageTitle,tone} from './ui.js'
import {personal} from './watchlist.js'
import {amount,stats,strip,timeline,unitPct} from './insight.js'

const types={huge:'超大单',large:'大单',medium:'中单',small:'小单'}
const eligible=k=>/^(?:60\d|68[89]|00\d|30[01])\d{3}$/.test(k)
const f=v=>Number.isFinite(v)?num(v):'—'
const nameMap=new Map()
const normal=s=>s.normalize('NFKC').replace(/\s/g,'').toUpperCase()
const field=(text,k)=>`<div>${text}<strong>${k}</strong></div>`

export function flows(rows,n){
  const sample=rows.slice(-n)
  if(sample.length!==n||sample.some(r=>!Number.isFinite(r.main)))return null
  return sample.reduce((s,r)=>s+r.main,0)
}
export function splitOrders(r){
  const peak=Math.max(1,...Object.keys(types).map(k=>Math.abs(r[k]||0)))
  return Object.entries(types).map(([key,label])=>({label,key,value:r[key],fill:Math.abs(r[key]||0)*50/peak}))
}
export function matchFlow(query,list){
  const q=normal(query)
  if(!q)return []
  return list.filter(([k,n])=>eligible(k)&&(k.includes(q)||normal(n).includes(q)))
    .sort(([a,x],[b,y])=>score(b,y)-score(a,x)||a.localeCompare(b)).slice(0,8)
  function score(k,n){
    if(k===q||normal(n)===q)return 3
    return k.startsWith(q)||normal(n).startsWith(q)?2:1
  }
}

function flowLedger(rows){
  const header=['日期','收盘价','涨跌幅','主力净额','净占比',...Object.values(types)]
  return `<details class="panel cf-ledger"><summary>${icon('book',16)}逐日明细 <small>${rows.length} 日</small>${icon('down',16)}</summary>
    <div class="scroll"><table><thead><tr>${header.map(k=>`<th>${k}</th>`).join('')}</tr></thead>
    <tbody>${rows.slice().reverse().map(r=>`<tr><td>${date(r.date)}</td><td>${f(r.close)}</td>
      <td class="${tone(r.change)}">${unitPct(r.change)}</td><td class="${tone(r.main)}">${amount(r.main)}</td>
      <td class="${tone(r.ratio)}">${unitPct(r.ratio)}</td>
      ${Object.keys(types).map(k=>`<td class="${tone(r[k])}">${amount(r[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`
}

export async function renderCapital(code,go){
  const controller=new AbortController(),epoch=S.epoch
  const active=()=>S.epoch===epoch&&!controller.signal.aborted
  let stopChart,span='20',mode='close',docs,cursor=-1
  S.disposePage=()=>{controller.abort();stopChart?.()}
  const saved=personal.codes.filter(eligible)
  const selected=code||[S.assetCode,S.flowCode,...saved].find(eligible)||'603986'
  const root=main()
  const open=k=>go('strategies/flow/'+k)
  root.innerHTML=`<div class="capital-view">${pageTitle('主力资金流向','沪深 A 股 · 按成交单规模观察净额',
    button('page','strategies',icon('left',15)+'策略库','btn')+
    `<div class="cf-lookup"><label class="search">${icon('search',16)}<input id="flowSearch" type="search" autocomplete="off" role="combobox" aria-controls="flowMatches" aria-expanded="false" aria-label="搜索沪深股票" placeholder="沪深股票名称或代码"></label>
    <div id="flowMatches" role="listbox" hidden></div></div>`)}
    <div id="cfShortcuts" class="cf-shortcuts"></div>
    <div id="cfWork">${loading('正在核对资金流向与同日股价…')}</div>
    </div>`
  const host=$('.capital-view'),work=$('#cfWork'),search=$('#flowSearch'),menu=$('#flowMatches'),quick=$('#cfShortcuts')
  function shortcuts(){
    const candidates=[...new Set([selected,...saved])].filter(eligible).slice(0,9)
    quick.innerHTML=candidates.length<2?'':`<span>快速切换</span>${candidates.map(k=>
      `<button data-flow="${k}" class="${k===selected?'current':''}" title="${k}">${esc(nameMap.get(k)||k)}</button>`).join('')}`
  }
  function hide(){
    cursor=-1;menu.hidden=true;search.setAttribute('aria-expanded','false');search.removeAttribute('aria-activedescendant')
  }
  function suggest(){
    const query=search.value.trim()
    cursor=-1;search.removeAttribute('aria-activedescendant')
    if(!query)return hide()
    const results=matchFlow(query,[...nameMap])
    if(eligible(query)&&!results.some(([k])=>k===query))results.unshift([query,'查询此代码'])
    menu.innerHTML=results.length?results.map(([k,n],i)=>
      `<button id="cfMatch${i}" type="button" role="option" data-flow="${k}" aria-selected="false">${esc(n)}<small>${k}</small></button>`).join(''):'<span>请输入沪深 A 股名称或六位代码</span>'
    menu.hidden=false;search.setAttribute('aria-expanded','true')
  }
  shortcuts()
  if(!nameMap.size)api('stock-tree',undefined,controller.signal).then(({stocks})=>{
    if(!active())return
    for(const [k,n] of stocks)if(eligible(k))nameMap.set(k,n)
    shortcuts()
    if(document.activeElement===search)suggest()
  }).catch(()=>{})
  search.oninput=e=>{if(!e.isComposing)suggest()}
  search.oncompositionend=suggest
  search.onfocus=suggest
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('.cf-lookup'))hide()},{signal:controller.signal})
  host.addEventListener('focusout',e=>{if(!e.relatedTarget?.closest?.('.cf-lookup'))hide()},{signal:controller.signal})
  search.onkeydown=e=>{
    if(e.isComposing)return
    if(e.key==='Escape'){hide();return}
    if(menu.hidden&&['ArrowDown','Enter'].includes(e.key))suggest()
    const choices=$$('[data-flow]',menu)
    if(menu.hidden||!choices.length)return
    if(e.key==='Enter'){e.preventDefault();open(choices[Math.max(cursor,0)].dataset.flow);return}
    if(!['ArrowUp','ArrowDown'].includes(e.key))return
    e.preventDefault()
    cursor=e.key==='ArrowUp'?(cursor<=0?choices.length-1:cursor-1):(cursor+1)%choices.length
    choices.forEach((b,i)=>b.setAttribute('aria-selected',String(cursor===i)))
    search.setAttribute('aria-activedescendant',choices[cursor].id)
  }
  host.onclick=e=>{
    const b=e.target.closest('button')
    if(!b)return
    const {flow,cfspan,cfmode}=b.dataset
    if(flow)return open(flow)
    if(!docs||!cfspan&&!cfmode)return
    if(cfspan)span=cfspan
    if(cfmode)mode=cfmode
    draw()
    $(cfspan?`[data-cfspan="${span}"]`:`[data-cfmode="${mode}"]`,host)?.focus({preventScroll:true})
  }
  if(!eligible(selected)){
    work.innerHTML=empty('请选择沪深 A 股，基金与港股暂不使用该统计口径')
    return
  }
  if(!code)history.replaceState(null,'','#strategies/flow/'+selected)
  const chartLabel={close:'收盘价',sum:'累计净额'}
  function draw(){
    stopChart?.()
    const rows=docs.rows.slice(-Number(span)),latest=rows.at(-1)
    const periods=[5,10,20,60,120].filter(n=>n<docs.rows.length)
    periods.push(docs.rows.length)
    const options=Object.fromEntries(periods.map(n=>[n,n+' 日']))
    const hasPrice=rows.some(r=>r.close!=null)
    if(!hasPrice)mode='sum'
    const chart=$('#cfPanel')
    const title=mode==='sum'?'区间累计主力净额':'收盘价'
    const balance=flows(rows,rows.length)
    const positive=rows.filter(r=>r.main>0).length
    let run=0
    const points=rows.map(r=>{
      run+=r.main
      return {...r,value:mode==='close'?r.close:run,bar:r.main}
    })
    chart.innerHTML=`<div class="cf-chart-head">${hasPrice?strip('上方曲线',chartLabel,mode,'cfmode'):'<b>累计净额</b>'}${strip('观察区间',options,span,'cfspan')}</div>
      <div class="cf-caption"><span class="cf-legend">${title}</span><span>${date(rows[0].date)} — ${date(latest.date)}</span>
        <span>净流入 ${positive} 天</span><span>累计 <b class="${tone(balance)}">${amount(balance)}</b></span></div>
      <div class="plot gl-plot cf-plot"></div>`
    let shown=null
    function breakdown(r){
      r=r||latest
      if(shown===r.date)return
      shown=r.date
      const split=splitOrders(r)
      $('#cfBreak').innerHTML=`<div class="cf-aside-title"><h3>分单净额</h3><span>${date(r.date)}</span></div>
        <div class="cf-total"><div><span>主力净额</span><strong class="${tone(r.main)}">${amount(r.main)}</strong></div>
        <div><span>净占比</span><b class="${tone(r.ratio)}">${unitPct(r.ratio)}</b></div></div>
        <div class="cf-bars">${split.map(({label,key,value,fill})=>`<div class="cf-entry" data-kind="${key}">
          <div><span>${label}</span><b class="${tone(value)}">${amount(value)}</b></div>
          <div class="cf-track"><i class="${tone(value)}" style="width:${fill}%;left:${value>0?50:50-fill}%"></i></div></div>`).join('')}</div>
        <div class="cf-scale"><span>← 净流出</span><span>0</span><span>净流入 →</span></div>
        <div class="cf-pair">${stats([['当日收盘',f(r.close)],['当日涨跌幅',unitPct(r.change),r.change]])}</div>`
    }
    breakdown(latest)
    stopChart=timeline($('.cf-plot'),points,{
      label:'资金流向与'+title,barLabel:'主力净额',bars:true,format:mode==='close'?f:amount,
      hover:breakdown,tip:r=>field('收盘价',f(r.close))+field('主力净额',amount(r.main))+
        field('净占比',unitPct(r.ratio))+(mode==='sum'?field('区间累计',amount(r.value)):'')
    })
  }
  try{
    docs=await api('capital-flow?code='+selected,undefined,controller.signal)
    if(!active())return
    if(docs.code!==selected||!docs.rows?.length)throw Error('暂无该股票的资金明细')
    const latest=docs.rows.at(-1)
    nameMap.set(selected,docs.name);shortcuts()
    S.flowCode=selected
    span=String(Math.min(docs.rows.length,20))
    const names=[5,10,20].filter(n=>n<=docs.rows.length)
    const summary=names.map(n=>{
      const v=flows(docs.rows,n)
      return [n+' 日主力净额',amount(v),v]
    })
    work.innerHTML=`<section class="panel cf-head">
      <div class="cf-company"><div><h2>${esc(docs.name)}</h2><span>${selected}</span></div>
        <div><b>${f(latest.close)}</b> <span class="${tone(latest.change)}">${unitPct(latest.change)}</span><small>${date(latest.date)}</small></div></div>
      <div class="gl-stats cf-stats">${stats([['当日主力净额',amount(latest.main),latest.main],...summary])}</div>
      <div class="cf-links">${button('page','live/quote/'+selected+'/day',icon('bars',15)+'行情','btn')}
      ${S.info.seatWatch?button('page','strategies/seats/'+selected,'龙虎榜'+icon('right',13),'link'):''}</div></section>
      <div class="cf-grid"><section id="cfPanel" class="panel"></section><aside id="cfBreak" class="panel"></aside></div>
      <div class="cf-byline"><span>${icon('info',14)} 主力为超大单与大单净额之和，按成交单规模统计，无法识别交易者身份。</span>
        <span>${docs.stale?'上次快照 · ':''}${esc(docs.fetched)} ${ext(docs.url,docs.source)}</span></div>
      ${docs.note?`<div class="gl-hint cf-source-note">${esc(docs.note)}</div>`:''}${flowLedger(docs.rows)}`
    draw()
  }catch(e){
    if(!active())return
    work.innerHTML=`<div class="fr-error panel">${empty((nameMap.get(selected)||selected)+' · '+e.message)}
      ${button('page','strategies/flow/'+selected,'重试','btn')} ${button('page','live/quote/'+selected+'/day','查看行情','link')}</div>`
  }
}
