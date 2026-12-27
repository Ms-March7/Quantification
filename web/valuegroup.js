// Comparison reuses the same per-stock history and rank calculation as the quote inspector.
import {$,$$,css,date,esc,num,opts,tone} from './ui.js'
import {earningsChange,financialData} from './quotedetail.js'
import {distribution,fields,series,valuationData} from './valuation.js'

const labels={notice:'PB · 按公告日',pb:'PB · 行情源',pe:'PE · 滚动',pe_static:'PE · 静态',ps:'PS · 滚动',pcf:'PCF · 市现率'}
const equity=code=>/^(?:[036][0-9]{5}|920[0-9]{3}|[0-9]{5})$/.test(code)
const hk=code=>code.length===5
const metricFor=tab=>tab==='notice'?'pb':tab
const basisFor=tab=>tab==='notice'?'notice':'source'
const multiple=v=>Number.isFinite(v)?num(v):'—'

export function usable(code,tab){
  return equity(code)&&(!hk(code)||!['notice','ps'].includes(tab))
}

export function sharedRows(items,tab,years){
  const ready=items.filter(s=>s.data?.rows?.length&&usable(s.code,tab))
  if(!ready.length)return {end:null,rows:[]}
  // Align only the end date. A new listing must not truncate its peers' older history.
  const others=ready.slice(1).map(s=>new Set(s.data.rows.map(r=>r[0])))
  const end=ready[0].data.rows.slice().reverse().find(r=>others.every(set=>set.has(r[0])))?.[0]
  if(!end)return {end:null,rows:[]}
  const key=metricFor(tab),basis=basisFor(tab)
  const rows=ready.map(item=>{
    const points=series(item.data,key,years,basis,end)
    const stats=distribution(points)
    return {code:item.code,name:item.name,color:item.color,points,...stats}
  })
  return {end,rows,trimmed:ready.some(s=>s.data.rows.at(-1)[0]!==end)}
}

export function sortValues(rows,order,asc){
  const direction=asc?1:-1
  return rows.slice().sort((a,b)=>{
    const x=a[order],y=b[order]
    const group=v=>!Number.isFinite(v)?2:order==='last'&&v<=0?1:0
    return group(x)-group(y)||(Number.isFinite(x)&&Number.isFinite(y)?direction*(x-y):0)
  })
}

function spark(row,end,years){
  const vs=row.points.filter(p=>p.value!=null).map(p=>p.value)
  if(!vs.length)return '—'
  const hi=Math.max(...vs),lo=Math.min(...vs),last=Date.parse(end)
  const coords=p=>[Math.max(3,159-156*(last-Date.parse(p.day))/(365.25*years*86400000)).toFixed(2),
    hi===lo?17:(30-26*(p.value-lo)/(hi-lo)).toFixed(2)]
  let path='',prev=null
  for(const p of row.points){
    if(p.value!=null)path+=(prev===null||(prev<0)!==(p.value<0)?'M':'L')+coords(p).join(',')
    prev=p.value
  }
  const point=row.points.at(-1),[x,y]=point.value==null?[]:coords(point)
  return `<svg class="vg-line" viewBox="0 0 163 34" aria-hidden="true" style="color:${row.color}">
    <path d="${path}" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.45"/>
    ${x?`<circle cx="${x}" cy="${y}" r="2.7" fill="currentColor"/>`:''}</svg>`
}

function cells(row,tab,end,years,primary){
  const negative=row.last<0&&tab.startsWith('pe')
  const invalid=!Number.isFinite(row.last)?'缺数据':row.last<=0?negative?'亏损':'非正值':'不足 60 日'
  const bar=row.rank==null?`<span class="vg-null">${invalid}</span>`:
    `<div class="vg-rank"><div><i style="width:${row.rank}%"></i></div><b>${num(row.rank,1)}%</b></div>`
  const start=row.points[0]?.day
  return `${titleCell(row,primary)}
    <td><strong>${multiple(row.last)}</strong></td><td>${multiple(row.median)}</td>
    <td>${bar}</td><td>${row.n}</td>
    <td title="${date(start)} — ${date(end)} · 各自纵轴">${spark(row,end,years)}</td></tr>`
}

const rangeKey=r=>r.start+'/'+r.end
export function reportingPeriods(items,choice){
  const counts=new Map()
  for(const s of items){
    const ids=new Set(s.data.reports.map(rangeKey))
    for(const key of ids)counts.set(key,(counts.get(key)||0)+1)
  }
  const keys=[...counts.keys()].sort((a,b)=>b.slice(11).localeCompare(a.slice(11))||a.localeCompare(b))
  const current=keys.reduce((best,k)=>!best||counts.get(k)>counts.get(best)?k:best,null)
  const period=counts.has(choice)?choice:current
  const rows=[],missing=[]
  for(const s of items){
    const reports=s.data.reports
    const r=reports.find(v=>rangeKey(v)===period)
    if(!r){missing.push(s.name);continue}
    const profit=earningsChange(reports,r)
    rows.push({name:s.name,code:s.code,r,profit:profit.value,change:profit.label,sales:r.revenue_yoy,
      gross:r.gross,net:r.net,debt:r.debt,roe:r.roe})
  }
  const mixed=rows.some(s=>hk(s.code))&&rows.some(s=>!hk(s.code))
  return {counts,keys,period,rows,missing,mixed}
}

function titleCell(row,primary){
  return `<tr data-open-quote="${row.code}" class="${row.code===primary?'vg-current':''}">
    <th scope="row"><button type="button" title="打开${esc(row.name)}行情" aria-label="打开${esc(row.name)}行情">
      <strong>${esc(row.name)}</strong><small>${hk(row.code)?'HK ':''}${esc(row.code)}</small></button></th>`
}

function financialTable(group,heading,ordered,primary){
  const {mixed,rows}=group
  const columns=[['sales','营收同比'],['profit','归母同比'],['gross','毛利率'],['net','净利率'],
    ...(mixed?[]:[['roe',hk(rows[0].code)?'平均 ROE':'加权 ROE']]),['debt','资产负债率']]
  const cell=(row,k)=>{
    const v=row[k],growth=k==='profit'||k==='sales'
    if(!Number.isFinite(v))return `<td class="vg-text">${k==='profit'?row.change:'—'}</td>`
    return `<td><span class="${growth?tone(v):''}">${growth&&v>0?'+':''}${num(v)}%</span></td>`
  }
  return `<div class="vg-data"><table class="vg-table vg-fin" aria-label="同一报告期财务指标对比">
    <thead><tr><th scope="col">证券</th>${columns.map(([k,label])=>heading(label,k)).join('')}</tr></thead>
    <tbody>${ordered.map(row=>titleCell(row,primary)+columns.map(([k])=>cell(row,k)).join('')+'</tr>').join('')}</tbody></table></div>`
}

const periodName=id=>{
  const [from,to]=id.split('/')
  const label={'03-31':'一季度','06-30':'上半年','09-30':'前三季','12-31':'全年'}[to.slice(5)]
  if(from===to.slice(0,4)+'-01-01'&&label)return to.slice(0,4)+' '+label
  return date(from)+' – '+date(to)
}

export function groupView(root,request={},active){
  const area=$('#valueShelf',root),controls=$('#valueTools',root)
  const initial=request.key==='pb'&&request.basis==='notice'?'notice':request.key
  let tab=Object.hasOwn(labels,initial)?initial:'notice',years=request.years||1
  let selection=[],running=0,stopped=false,financial=false,choice=''
  const valueOrder={order:'rank',asc:true},reportOrder={order:'',asc:false}
  const allowed=s=>usable(s.code,financial?'reports':tab)
  const loaded=new Map(),inflight=new Map(),errors=new Map()
  const idFor=s=>s.code+'/'+(financial?'reports':hk(s.code)?tab:tab==='notice'?'notice':'all')
  function remember(data){
    if(data.reports)loaded.set(data.code+'/reports',data)
    else if(hk(data.code))loaded.set(data.code+'/'+data.keys[0],data)
    else{
      loaded.set(data.code+'/all',data)
      if(data.pbNotice)loaded.set(data.code+'/notice',data)
    }
  }
  if(request.data)remember(request.data)
  if(!initial&&request.preferHK)tab='pb'
  function periods(group,total){
    const select=$('select',controls)
    const options=Object.fromEntries(group.keys.map(k=>[k,periodName(k)+' · '+group.counts.get(k)+'/'+total+' 只']))
    css(select,group.period?opts(options,group.period):'<option>报告期</option>')
    select.disabled=!group.period
    select.onchange=()=>{choice=select.value;paint()}
  }
  function toolbar(){
    if(financial){
      css(controls,'<select aria-label="选择共同报告期"></select>')
      return
    }
    const long=selection.some(s=>hk(s.code)&&usable(s.code,tab))?3:5
    if(years>long)years=long
    css(controls,`<select aria-label="比较估值指标">${opts(labels,tab)}</select>
      <div class="compare-period" role="group" aria-label="对比区间">${[1,3,5].filter(y=>y<=long).map(n=>
        `<button type="button" data-years="${n}" aria-pressed="${years===n}">${n} 年</button>`).join('')}</div>`)
    $('select',controls).onchange=e=>{
      tab=e.target.value
      sync(selection)
      $('select',controls).focus({preventScroll:true})
    }
    $$('button',controls).forEach(btn=>btn.onclick=()=>{
      years=+btn.dataset.years
      $$('button',controls).forEach(b=>b.setAttribute('aria-pressed',String(b===btn)))
      paint()
    })
  }
  function paint(){
    if(stopped||!active())return
    const stocks=selection.filter(allowed)
    const failed=stocks.filter(s=>errors.has(idFor(s))&&!loaded.has(idFor(s)))
    const ready=stocks.filter(s=>loaded.has(idFor(s))).map(s=>({...s,data:loaded.get(idFor(s))}))
    const pending=stocks.length-ready.length-failed.length
    const group=financial?reportingPeriods(ready,choice):sharedRows(ready,tab,years)
    if(financial)periods(group,stocks.length)
    const {rows,end,trimmed}=group
    const sort=financial?reportOrder:valueOrder
    if(group.mixed&&sort.order==='roe')sort.order=''
    const {order,asc}=sort
    const excluded=selection.filter(s=>!allowed(s))
    const cross=excluded.some(s=>hk(s.code)&&equity(s.code))
    const caption=financial?'仅对比起止日相同的报表，按累计值列示。归母同比遇亏损时标明盈亏变化。'+
      (group.mixed?'沪深北和港股的 ROE 口径不同，已省略该列。':'ROE 未年化。'):
      tab==='notice'?'沪深北按公告日核算，公告后的首个交易日起生效。':tab==='pb'?'按行情源回看，报表数据可能早于公告日出现。':
      tab==='pcf'?'沪深北采用滚动经营现金流，港股采用来源口径。':'采用来源历史值。'
    const skipped=group.missing?.length?`<span>${group.missing.map(esc).join('、')} 缺少该期报表。</span>`:''
    const hint=skipped+(excluded.length?`<span>未计入${excluded.map(s=>esc(s.name)).join('、')}。${cross?'此口径仅支持沪深北股票。':financial?'指数和 ETF 不参与公司财报对比。':'指数和 ETF 不参与个股估值。'}</span>${cross?'<button type="button" class="link" data-cross>切到行情源 PB</button>':''}`:'')
    const source=financial?'东方财富 · 财务报表':[ready.some(s=>!hk(s.code))?'沪深北 · 东方财富':'',ready.some(s=>hk(s.code))?'港股 · 百度股市通与腾讯日线':''].filter(Boolean).join('　')
    const reports=failed.map(s=>`<button type="button" class="link" data-reload="${s.code}" title="${esc(errors.get(idFor(s)))}">${esc(s.name)} · 重试</button>`).join('')
    const message=!stocks.length?'请添加适用的股票':pending?'正在核对数据…':financial?'未取得可核对的财务报表':
      !ready.length?'未取得可核对的估值':'找不到共同交易日，请调整对比证券'
    const stamp=financial?(group.period?group.period.split('/').map(d=>esc(date(d))).join(' 至 '):'同期财报'):
      end?'共同收盘日 '+date(end):'估值对比'
    const summary=`<div class="vg-summary"><strong>${stamp}</strong>
      <span>${rows.length} 只${trimmed?' · 各股最新日期不同，已对齐':''}</span>
      ${pending?`<span><i class="spinner"></i> 读取中 ${pending}</span>`:''}<small>${source}</small></div>`
    const heading=(label,col)=>{
      const chosen=order===col
      return `<th scope="col" aria-sort="${chosen?(asc?'ascending':'descending'):'none'}"><button type="button" data-order="${col}">${label}<span>${chosen?(asc?'↑':'↓'):'↕'}</span></button></th>`
    }
    const ordered=order?sortValues(rows,order,asc):rows
    const table=financial?(rows.length?financialTable(group,heading,ordered,request.primary):''):`<div class="vg-data"><table class="vg-table" aria-label="按相同日期比较估值与历史位置"><thead>
      <tr><th scope="col">证券</th>${heading(fields[metricFor(tab)][0],'last')}${heading('历史中位','median')}${heading('历史分位','rank')}${heading('可比日','n')}<th scope="col">${years} 年走势</th></tr></thead>
      <tbody>${ordered.map(r=>cells(r,tab,end,years,request.primary)).join('')}</tbody></table></div>`
    css(area,summary+(rows.length?table:`<div class="vg-empty">${message}</div>`)+
      `<div class="study-note">${hint||reports?`<div class="vg-skips">${hint}${reports}</div>`:''}${caption}
      ${financial?'':'分位比较各股此前的正值，至少需 60 个可比日。各图纵轴独立，缺失和正负切换处断线。'}</div>`)
    if(cross)$('[data-cross]',area).onclick=()=>{tab='pb';sync(selection)}
    $$('[data-order]',area).forEach(b=>b.onclick=()=>{
      const col=b.dataset.order
      sort.asc=col===order?!asc:!financial&&col!=='n'
      sort.order=col
      paint()
      $('[data-order="'+col+'"]',area)?.focus({preventScroll:true})
    })
    $$('[data-reload]',area).forEach(b=>b.onclick=()=>{
      errors.delete(idFor({code:b.dataset.reload}))
      pump()
    })
  }
  function pump(){
    if(stopped||!active())return
    for(const s of selection){
      if(running>=2)break
      const id=idFor(s)
      if(!allowed(s)||loaded.has(id)||inflight.has(id)||errors.has(id))continue
      const controller=new AbortController()
      inflight.set(id,controller)
      running++
      const task=financial?financialData(s.code,controller.signal):valuationData(s.code,metricFor(tab),basisFor(tab),controller.signal)
      task.then(data=>{
        if(!controller.signal.aborted)remember(data)
      }).catch(err=>{
        if(!controller.signal.aborted)errors.set(id,err.message)
      }).finally(()=>{
        if(inflight.get(id)===controller)inflight.delete(id)
        running--
        pump()
      })
    }
    paint()
  }
  function pause(){
    for(const c of inflight.values())c.abort()
    inflight.clear()
  }
  function sync(items,showReports=financial){
    financial=showReports
    selection=items
    for(const [id,c] of inflight){
      if(!items.some(s=>idFor(s)===id&&allowed(s))){c.abort();inflight.delete(id)}
    }
    for(const cache of [loaded,errors])for(const id of cache.keys()){
      if(!items.some(s=>id.startsWith(s.code+'/')))cache.delete(id)
    }
    toolbar()
    pump()
  }
  return {sync,pause,stop(){stopped=true;pause();loaded.clear()}}
}
