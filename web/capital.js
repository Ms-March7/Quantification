import {S,$,$$,api,button,date,empty,esc,ext,icon,loading,main,num,pageTitle,tone} from './ui.js'
import {personal} from './watchlist.js'
import {amount,stats,strip,timeline,unitPct} from './insight.js'

const types={huge:'超大单',large:'大单',medium:'中单',small:'小单'}
const tradeTypes={huge:'特大单',large:'大单',medium:'小单',small:'散单'}
const sourceNames={em:'东方财富',star:'证券之星',sina:'新浪财经'}
const methods={orders:'主力净额',trades:'特大单净额'}
let namesLoaded=false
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
export function splitOrders(r,trades=false){
  const peak=Math.max(1,...Object.keys(types).map(k=>Math.abs(r[k]||0)))
  return Object.entries(trades?tradeTypes:types).map(([key,label])=>({label,key,value:r[key],fill:Math.abs(r[key]||0)*50/peak}))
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

export function observationSpans(count){
  return [...[5,10,20,60,120].filter(n=>n<count),count]
}

export function activePeriod(count,requested){
  const options=observationSpans(count)
  return options.includes(requested)?requested:options.filter(n=>n<requested).at(-1)||options[0]
}

function flowLedger(rows,trades,mixed,expanded){
  const fields=trades?tradeTypes:types
  const header=['日期','收盘价','涨跌幅',...(trades?['成交净额合计']:['主力净额','净占比']),...Object.values(fields)]
  if(mixed)header.push('来源')
  return `<details class="panel cf-ledger" ${expanded?'open':''}><summary>${icon('book',16)}逐日明细 <small>${rows.length} 日</small>${icon('down',16)}</summary>
    <div class="scroll"><table><thead><tr>${header.map(k=>`<th>${k}</th>`).join('')}</tr></thead>
    <tbody>${rows.slice().reverse().map(r=>`<tr data-flow-day="${r.date}"><td><button type="button" data-jump="${r.date}" title="定位到图表">${date(r.date)}</button></td><td>${f(r.close)}</td>
      <td class="${tone(r.change)}">${unitPct(r.change)}</td>${trades?`<td class="${tone(r.net)}">${amount(r.net)}</td>`:
        `<td class="${tone(r.main)}">${amount(r.main)}</td><td class="${tone(r.ratio)}">${unitPct(r.ratio)}</td>`}
      ${Object.keys(fields).map(k=>`<td class="${tone(r[k])}">${amount(r[k])}</td>`).join('')}
      ${mixed?`<td>${sourceNames[r.via]||'—'}</td>`:''}</tr>`).join('')}</tbody></table></div></details>`
}

export async function renderCapital(code,go,method){
  const advanced=S.info.flowSeries===true,trades=advanced&&method==='trades'
  const series=trades?'trades':'orders',metric=methods[series]
  const controller=new AbortController(),epoch=S.epoch
  const active=()=>S.epoch===epoch&&!controller.signal.aborted
  let stopChart,span='20',mode=S.flowMode||'close',docs,packet,cursor=-1,pinned='',busy=false
  S.disposePage=()=>{controller.abort();stopChart?.()}
  const saved=personal.codes.filter(eligible)
  const selected=code||[S.assetCode,S.flowCode,...saved].find(eligible)||'603986'
  const root=main()
  const open=(k,m=series)=>go('strategies/flow/'+k+(m==='trades'?'/trades':''))
  const switcher=advanced?strip('统计口径',methods,series,'cfmethod')+
    `<button class="iconbtn cf-reload" aria-label="重新获取资金流向" title="刷新资金流向">${icon('refresh',17)}</button>`:''
  const caption=trades?'沪深 A 股 · 按单笔成交额分档':'沪深 A 股 · 按订单规模统计'
  root.innerHTML=`<div class="capital-view">${pageTitle('主力资金流向',caption,
    button('page','strategies',icon('left',15)+'策略库','btn')+switcher+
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
  if(!namesLoaded)api('stock-tree',undefined,controller.signal).then(({stocks})=>{
    if(!active())return
    for(const [k,n] of stocks)if(eligible(k))nameMap.set(k,n)
    namesLoaded=true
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
    const {flow,cfspan,cfmode,cfmethod,jump,archive}=b.dataset
    if(flow)return open(flow)
    if(cfmethod&&cfmethod!==series)return open(eligible(selected)?selected:'603986',cfmethod)
    if(b.matches('.cf-reload'))return load(true)
    if(!docs)return
    if(archive){
      if(archive==='old'&&packet.alternative)present(packet.alternative,true)
      else present(packet)
      return
    }
    if(jump){
      pinned=jump
      draw()
      $('#cfPanel').scrollIntoView({block:'nearest'})
      $('.cf-plot').focus({preventScroll:true})
      return
    }
    if(!cfspan&&!cfmode)return
    if(cfspan){span=cfspan;S.flowSpan=Number(span)}
    if(cfmode){mode=cfmode;S.flowMode=mode}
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
    const periods=observationSpans(docs.rows.length)
    if(!rows.some(r=>r.date===pinned))pinned=''
    const options=Object.fromEntries(periods.map(n=>[n,n+' 日']))
    const hasPrice=rows.some(r=>r.close!=null)
    if(!hasPrice)mode='sum'
    const chart=$('#cfPanel')
    const title=mode==='sum'?'累计'+metric:'收盘价'
    const balance=flows(rows,rows.length)
    const positive=rows.filter(r=>r.main>0).length
    let run=0
    const points=rows.map(r=>{
      run+=r.main
      return {...r,value:mode==='close'?r.close:run,bar:r.main}
    })
    chart.innerHTML=`<div class="cf-chart-head">${hasPrice?strip('上方曲线',chartLabel,mode,'cfmode'):'<b>累计净额</b>'}${strip('观察区间',options,span,'cfspan')}</div>
      <div class="cf-caption"><span class="cf-legend">${title}</span><span>${date(rows[0].date)} — ${date(latest.date)}</span>
        <span>净流入 ${positive} / ${rows.length} 天</span><span>累计 <b class="${tone(balance)}">${amount(balance)}</b></span></div>
      <div class="plot gl-plot cf-plot"></div>`
    const ledger=$('#cfLedger'),scroll=$('.scroll',ledger)?.scrollTop||0
    ledger.innerHTML=flowLedger(rows,trades,docs.coverage?.length>1,$('details',ledger)?.open)
    $('.scroll',ledger).scrollTop=scroll
    let shown=null
    function breakdown(r){
      if(!r)pinned=''
      r=r||latest
      if(shown===r.date)return
      shown=r.date
      const split=splitOrders(r,trades)
      $('[data-flow-day].active',ledger)?.classList.remove('active')
      $(`[data-flow-day="${r.date}"]`,ledger)?.classList.add('active')
      const total=trades?amount(r.net):unitPct(r.ratio)
      $('#cfBreak').innerHTML=`<div class="cf-aside-title"><h3>${trades?'成交分档':'分单净额'}</h3><span>${date(r.date)}</span></div>
        <div class="cf-total"><div><span>${metric}</span><strong class="${tone(r.main)}">${amount(r.main)}</strong></div>
        <div><span>${trades?'成交净额合计':'净占比'}</span><b class="${tone(trades?r.net:r.ratio)}">${total}</b></div></div>
        <div class="cf-bars">${split.map(({label,key,value,fill})=>`<div class="cf-entry" data-kind="${key}">
          <div><span>${label}</span><b class="${tone(value)}">${amount(value)}</b></div>
          <div class="cf-track"><i class="${tone(value)}" style="width:${fill}%;left:${value>0?50:50-fill}%"></i></div></div>`).join('')}</div>
        <div class="cf-scale"><span>← 净流出</span><span>0</span><span>净流入 →</span></div>
        <div class="cf-pair">${stats([['当日收盘',f(r.close)],['当日涨跌幅',unitPct(r.change),r.change]])}</div>`
    }
    breakdown(latest)
    stopChart=timeline($('.cf-plot'),points,{
      label:'资金流向与'+title,barLabel:metric,bars:true,format:mode==='close'?f:amount,
      selected:pinned,pick:r=>{pinned=r.date},
      hover:breakdown,tip:r=>field('收盘价',f(r.close))+field(metric,amount(r.main))+
        (trades?field('成交合计',amount(r.net)):field('净占比',unitPct(r.ratio)))+(mode==='sum'?field('区间累计',amount(r.value)):'')
    })
  }
  function present(data,archived=false){
    docs=data
    const latest=docs.rows.at(-1)
    const name=docs.name&&docs.name!==selected?docs.name:nameMap.get(selected)||selected
    nameMap.set(selected,name);shortcuts()
    S.flowCode=selected
    span=String(activePeriod(docs.rows.length,S.flowSpan||20))
    const summary=[5,10,20].filter(n=>n<=docs.rows.length).map(n=>{
      const v=flows(docs.rows,n)
      return [n+' 日'+metric,amount(v),v]
    })
    const status=archived||docs.stale?'历史快照':docs.verified?'已交叉核对':docs.source
    const byline=trades?'特大单按单笔成交额统计，成交净额合计包含其余三档。':'主力净额为超大单与大单净额之和，无法据此识别交易者身份。'
    const alternate=packet.alternative
    const controls=alternate?`<div class="cf-archive"><span>区间无法连续核对，已分开展示</span>
      <button class="link" data-archive="${archived?'latest':'old'}">${archived?'返回近期':'查看历史至 '+date(alternate.rows.at(-1).date)} ${icon('right',13)}</button></div>`:''
    const more=docs.coverage?.length>1?docs.coverage.map(r=>date(r.start)+' — '+date(r.end)+' '+ext(r.url,r.source)).join('　'):''
    const short=!trades&&advanced&&docs.rows.length<=10
    const hint=short?`<button data-cfmethod="trades" class="link cf-alternative">查看成交分档长历史${icon('right',12)}</button>`:''
    const expanded=$('.cf-ledger',work)?.open
    const position=$('.cf-ledger .scroll',work)?.scrollTop||0
    work.innerHTML=`<section class="panel cf-head">
      <div class="cf-company"><div><h2>${esc(name)}</h2><span>${selected}</span></div>
        <div><b>${f(latest.close)}</b> <span class="${tone(latest.change)}">${unitPct(latest.change)}</span><small>${date(latest.date)}</small></div></div>
      <div class="gl-stats cf-stats">${stats([['当日'+metric,amount(latest.main),latest.main],...summary])}</div>
      <div class="cf-links">${button('page','live/quote/'+selected+'/day',icon('bars',15)+'行情','btn')}
      ${S.info.seatWatch?button('page','strategies/seats/'+selected,'龙虎榜'+icon('right',13),'link'):''}</div></section>
      <div class="cf-notice" role="status"></div>${controls}
      <div class="cf-grid"><section id="cfPanel" class="panel"></section><aside id="cfBreak" class="panel"></aside></div>
      <div class="cf-byline"><span>${icon('info',14)} ${byline} ${hint}</span>
        <span>${esc(docs.fetched||docs.savedAt||'')} ${ext(docs.url,docs.source)}</span></div>
      ${docs.note||more?`<div class="gl-hint cf-source-note">${esc(docs.note||'')} ${more}</div>`:''}
      <div id="cfLedger"></div>`
    draw()
    const badge=document.createElement('span')
    badge.className='cf-data-status'+(docs.stale||archived?' warntext':'')
    badge.textContent=status+' · '+docs.rows.length+' 日'
    if(short)badge.title='当前来源的可用区间较短。切换特大单净额可查看单笔成交分档的历史。'
    $('.cf-company>div',work).append(badge)
    if(expanded){
      $('.cf-ledger',work).open=true
      $('.cf-ledger .scroll',work).scrollTop=position
    }
  }
  async function load(refresh=false){
    if(busy||!eligible(selected))return
    busy=true
    const reload=$('.cf-reload',host)
    if(reload)reload.disabled=true
    try{
      const path='capital-flow?code='+selected+(trades?'&series=trades':'')+(advanced&&refresh?'&refresh=1':'')
      const data=await api(path,undefined,controller.signal)
      if(!active())return
      if(data.code!==selected||!data.rows?.length||data.series&&data.series!==series)throw Error('暂无该口径的资金明细')
      packet=data
      present(data)
      if(refresh&&!data.stale){
        const indicator=$('.cf-notice',work)
        if(indicator){
          indicator.textContent='已核对至 '+date(data.rows.at(-1).date)
          setTimeout(()=>{if(indicator.isConnected)indicator.textContent=''},2200)
        }
      }
    }catch(e){
      if(!active())return
      const notice=$('.cf-notice',work)
      if(docs&&notice){
        notice.textContent='本次刷新失败，保留上次数据。'
        return
      }
      work.innerHTML=`<div class="fr-error panel">${empty((nameMap.get(selected)||selected)+' · '+e.message)}
        ${button('page','strategies/flow/'+selected+(trades?'/trades':''),'重试','btn')}
        ${advanced?`<button data-cfmethod="${trades?'orders':'trades'}" class="btn">查看${trades?methods.orders:methods.trades}</button>`:''}
        ${button('page','live/quote/'+selected+'/day','查看行情','link')}</div>`
    }finally{
      if(reload)reload.disabled=false
      busy=false
    }
  }
  await load()
}
