// Presentation only. Portfolio returns and every cross-sectional score come from the same run.
import {S,button,cash,date,empty,esc,icon,name,num,opts,pageTitle,pct,signed,table,tone} from './ui.js'
import {area,dash,dateTicks,dot,grid,line,path,plot,poly,pos,shade,ticks,txt} from './plots.js'

import {benchmarkName,benchmarks,config,currency,lotModes,marketBases,metricsFor,pages,rangeStart,ratioTiming,startLimit,switcher,wide} from './breadth.js'
import {personal} from './watchlist.js'

export const tabs={rank:'选股排名',months:'逐月调仓',trades:'交易清单',effect:'效果检验'}
export const bases={strict:'严格时点',lagged:'滞后四季',revised:'含修订 · 探索回看'}
export const groups={估值:'blue',财务:'pool',量价:'purple'}
const palette={1:'blue',2:'pool',6:'purple',3:'muted'}
const labels={1:'多因子组合',2:'仅量价',6:'仅估值与财务',3:'沪深 300'}
const label=(r,k)=>Number(k)===3&&r.benchmark?r.benchmark:labels[k]
const series=r=>r.control?[1,2,6,3]:[1,3]
const noTrades=s=>s?.trades===0&&s?.open===0
const limit=x=>Math.max(1,Math.min(x-1,30))
export const act=(a,v,text,cls='link',title='',off=false)=>`<button type="button" class="${cls}" data-mix="${a}" data-key="${esc(v)}" ${title?'aria-label="'+esc(title)+'" title="'+esc(title)+'"':''} ${off?'disabled':''}>${text}</button>`
const pick=(k,label,obj,sel)=>`<select data-select="${k}" aria-label="${label}">${opts(obj,sel)}</select>`
const hint=(msg,alert=false)=>`<div class="mix-hint${alert?' caution':''}">${icon('info',15)}<span>${msg}</span></div>`
const colored=(v,p=2)=>`<span class="${tone(v)}">${pct(v,p)}</span>`
const head=(k,label)=>`<h3>${label}</h3>${k?' <small>'+esc(k)+'</small>':''}`
const weightTotal=weights=>Object.values(weights).reduce((sum,x)=>sum+x,0)
const percent=(n,t)=>num(100*n/t,100*n%t===0?0:1)+'%'
export const factorText=(k,v,m=S.info.blend.metrics[k])=>{
  if(!Number.isFinite(v))return '—'
  if(m.unit==='multiple')return num(v,2)+'×'
  if(m.unit==='correlation')return signed(v,3)
  return pct(v,k==='impact'?4:2,m.unit==='signed')
}
export function weightParts(weights,metrics){
  const t=weightTotal(weights)
  return Object.entries(groups).map(([group,color])=>{
    const share=Object.keys(weights).filter(k=>metrics[k].group===group).reduce((n,k)=>n+weights[k],0)
    return {group,color,share,text:share?percent(share,t):''}
  }).filter(r=>r.share)
}
export function strip(weights){
  const parts=weightParts(weights,S.info.blend.metrics)
  return `<div class="mix-weights"><div>${parts.map(p=>`<span><i style="--ink:var(--${p.color})"></i>${p.group} <b>${p.text}</b></span>`).join('')}</div>
    <div class="mix-meter">${parts.map(p=>`<i style="background:var(--${p.color});flex:${p.share}"></i>`).join('')}</div></div>`
}
export function matchPreset(payload,presets){
  const w=payload.weights
  return Object.keys(presets).find(k=>{
    const p=presets[k]
    return Object.keys(w).length===Object.keys(p.weights).length&&
      Object.keys(w).every(key=>w[key]*weightTotal(p.weights)===p.weights[key]*weightTotal(w))
  })||'own'
}
const basesFor=(p,calendar)=>p.pool==='cn'&&p.benchmark&&calendar?.version!==1?marketBases:bases
export function titleView(p,status){
  const warn=p.basis==='revised'||p.pool==='hk',scope=switcher(p)
  const mode=p.pool==='hk'?'按公告日 · 探索回看':pick('basis','财报时点',basesFor(p,status),p.basis)
  return pageTitle('多因子选股',`${scope}<span class="mix-basis ${warn?'caution':''}">${icon(warn?'info':'shield',14)}${mode}</span>${scope?'':'月末选股 · 次日开盘调仓'}`,
    button('page','strategies',icon('left',14)+'策略库','subtle')+
    act('source','',icon('database',15)+'数据与口径','btn')+
    (p.start?act('adjust','test',icon('calendar',15)+date(p.start)+' — '+date(p.end),'btn','区间、持仓与交易费用'):''))
}
function ranges(p,status){
  if(status.version===1)return `<div class="mix-interval legacy"><span>当前为短区间缓存</span>${act('source','','扩展历史数据 '+icon('right',13))}</div>`
  if(status.format!==2||!status.signals?.length)return ''
  const first=startLimit(p,status),end=status.through
  const spans=[1,3,5,10,'all']
  const active=p.end!==end?'custom':p.start===first?'all':spans.find(n=>p.start===rangeStart(end,first,n))||'custom'
  const count=status.signals.filter(d=>p.start<=d&&d<=p.end).length
  const selector=p.pool==='hk'?`<label>PE / PB ${pick('timing','港股估值日期',ratioTiming,p.timing)}</label>`:
    `<label>对照基准 ${pick('benchmark','选择对照基准',{...benchmarks,auto:'自动 · '+(p.start<status.benchmarks?.hs300?'上证指数':'沪深 300')},p.benchmark)}</label>`
  return `<div class="mix-interval">
    <span>回测区间</span><div class="mix-span" role="group" aria-label="快捷回测区间">
      ${spans.map(n=>`<button type="button" data-mix="span" data-key="${n}" aria-pressed="${n===active}" title="${date(rangeStart(end,first,n))} 至 ${date(end)}">${n==='all'?'全部':'近 '+n+' 年'}</button>`).join('')}
      <button type="button" data-mix="adjust" data-key="test" aria-pressed="${active==='custom'}">自定义</button>
    </div><small>${num(count,0)} 个截面</small>${selector}
  </div>`
}

export function controls(p,custom,status={}){
  const scope=config(p),{presets,metrics}=scope||S.info.blend,{pools}=S.info.blend
  const poolTitle=k=>k==='all'?'固定样本 · '+pools[k].codes.length+' 只':pools[k].name+' · '+pools[k].codes.length+' 只'
  const sel=matchPreset(p,presets)
  const turnover=p.pool==='hk'?Object.fromEntries([...new Set([0,50,200,500,1000,p.liquidity])].map(v=>
    [v,v?'≥ '+num(v,0)+' 万港元':'不限'])):null
  const group=f=>Object.fromEntries(Object.keys(pools).filter(k=>pools[k].fixed===f).map(k=>[k,poolTitle(k)]))
  return `<section class="panel mix-controls">
    <label>选股方案<select data-select="preset" aria-label="选股方案">
      ${sel==='own'?'<option value="own" selected disabled>自定因子</option>':''}
      ${opts(Object.fromEntries(Object.entries(presets).map(([k,v])=>[k,v.name])),sel)}
    </select></label>
    ${scope?`<label>范围${pick('board','选择板块',Object.fromEntries(Object.entries(scope.boards).map(([k,label])=>{
      const n=k==='all'?status.total:status.boards?.[k]
      return [k,label+(n?' · '+n:'')]
    })),p.board)}</label>`:`<label>股票池<select data-select="pool" aria-label="股票池">
      <optgroup label="历史固定样本">${opts(group(true),p.pool)}</optgroup>
      <optgroup label="当前分组回看">${opts(group(false),p.pool)}
      <option value="custom" ${p.pool==='custom'?'selected':''} ${custom.length<2?'disabled':''}>我的自选 · ${custom.length} 只</option></optgroup>
    </select></label>`}
    ${turnover?`<label title="近 20 个交易日，按每日收盘价乘成交股数估算">日均成交${pick('liquidity','港股日均成交门槛',{...turnover,edit:'自定义…'},p.liquidity)}</label>`:''}
    ${act('adjust','test','持有 <b>'+p.slots+'</b> 只 '+icon('down',13),'mix-slots','持仓数、交易费用与区间')}
    <div class="mix-composition" title="${esc(Object.keys(p.weights).map(k=>metrics[k].name+' '+percent(p.weights[k],weightTotal(p.weights))).join(' · '))}">${strip(p.weights)}</div>
    ${act('adjust','factors',icon('sliders',16)+'调整因子','btn primary')}
    ${scope?ranges(p,status):''}
    </section>`
}
export function warnings(p,result,ignored,compact=false){
  const first=result.periods[0]?.date,s=result.summary,a=[]
  if(result.basis==='revised')a.push('部分报表可能经过事后修订，排名与收益只供探索，不能当作当时可交易的结果。')
  if(result.basis==='lagged')a.push('所有财报统一滞后四季，仍核验公告与更新日。估值使用选股日市值和一年前同期的财报，区别于当期估值。')
  if(result.region==='hk'){
    a.push('港股历史名单不完整，公告可能含后续修订。')
    if(result.lotMode==='dated'&&p.start<'2008-12-31')a.push('仅用有记录的每手股数，最早可核对到 2008 年末。')
    if(result.lotMode==='estimate')a.push('缺少历史手数时按目录估算。'+(p.start<'2006-01-04'?'早期行情存在股价单位不一致的风险。':''))
  }
  if(noTrades(s))a.push('本段没有买入成交。请在交易清单检查买单取消原因，持有现金的表现无法验证选股效果。')
  if(!result.marks&&result.stale?.length)a.push('期末有 '+result.stale.length+' 只缺少当日成交，沿用最后可得价格。')
  if(!result.fixed&&!result.region)a.push((p.pool==='custom'?'自选只纳入样本内的 A 股，另有 '+ignored+' 只未覆盖。':'')+'按当前成分回看，存在选样与幸存者偏差。')
  if(!compact&&result.leading)a.push('起始 '+result.leading+' 期未达到选股条件，净值和基准从 '+date(result.start)+' 同步起算。')
  else if(!compact&&s&&result.first!==first)a.push(result.region?
    '早期信号未达到要求，首个有效选股日为 '+date(result.first)+'，此前保持现金。':
    '早期样本不足，净值从 '+date(result.first)+' 起算，可执行信号共 '+result.effective+' 期。')
  return a.length?hint(a.join(' '),true):''
}
const kpi=(label,value,info='')=>`<div${info?' title="'+esc(info)+'"':''}><small>${label}</small><strong>${value}</strong></div>`
// Group identical stale marks across portfolios. Include the source date in exported results.
export function valuationNotes(r){
  const affected=new Map(),list=[]
  const which=key=>key==='stress'?'加滑点':labels[key]
  for(const [k,key] of [[2,'flatControl'],[6,'flatFundamental']]){
    const count=r.periods?.filter(x=>x.next&&x[key]).length
    if(count)list.push(which(k)+'对照有 '+count+' 期全部同分，目标为空仓。')
  }
  const cashOnly=[[1,r.summary],[2,r.control],[6,r.fundamental]].filter(([,s])=>noTrades(s))
  if(cashOnly.length)list.push(cashOnly.map(([k])=>which(k)).join('、')+'在该区间没有成交，收益来自持有现金。')
  const moves=r.summary?.counts?.transfers
  if(moves)list.push('主组合有 '+moves+' 次同一证券换码，持仓成本延续，详见执行记录。')
  for(const [key,marks] of Object.entries(r.marks||{})){
    for(const [code,day] of Object.entries(marks)){
      const what=(r.names?.[code]?r.names[code]+'（'+code+'）':code)+'沿用 '+date(day)+' 收盘价。'
      if(!affected.has(what))affected.set(what,[])
      affected.get(what).push(which(key))
    }
  }
  for(const [what,books] of affected)list.push(books.join('、')+'中的'+what)
  for(const [key,value] of Object.entries(r.unpaid||{}))
    list.push(which(key)+'有 '+cash(value)+currency(r)+'待收款，计入净值，到账前不可用于买入。')
  for(const [code,m] of Object.entries(r.conversions||{})){
    list.push(m.books.map(which).join('、')+'持有的'+(r.names?.[code]||code)+'在 '+date(m.day)+' 按 1 换 '+m.ratio+' 转入 '+m.target+'，按开盘成交条件尝试卖出。')
  }
  for(const [code,m] of Object.entries(r.cashExits||{})){
    const name=r.names?.[code]?r.names[code]+'（'+code+'）':code
    list.push(m.books.map(which).join('、')+'持有的'+name+'在 '+date(m.day)+' 按每股 '+m.amount+' 港元计应收款，预计 '+date(m.payment)+' 收盘结算。')
  }
  for(const [key,n] of Object.entries(r.writeOffs||{}))if(n){
    const codes=r.writeOffCodes?.[key]?.join('、')
    list.push(which(key)+'有 '+n+' 笔摘牌持仓未核实对价'+(codes?'（'+codes+'）':'')+'，按零估值，不代表实际损失。')
  }
  if(r.summary?.counts?.lotFallback)list.push('主组合有 '+r.summary.counts.lotFallback+' 笔买入缺历史手数，采用目录手数。')
  return list
}
function markView(r){
  const notes=valuationNotes(r).map(esc)
  if(!notes.length)return ''
  return notes.length===1?`<aside class="mix-pricing">${notes[0]}</aside>`:
    `<details class="mix-pricing"><summary>估值与交易说明 · ${notes.length} 条</summary>${notes.join('<br>')}</details>`
}
export function plotMode(r){
  return r.curve?.length>1000 && r.curve.some(day=>series(r).some(k=>day[k]>=4||day[k]<=.25))&&
    r.curve.every(day=>series(r).every(k=>day[k]>0))?'log':'gain'
}
function summaryView(r,hidden,mode){
  const s=r.summary,checks={1:s,2:r.control,6:r.fundamental,3:s.benchmark}
  const annual=Date.parse(s.end)-Date.parse(s.start)>=365*86400000&&
    Number.isFinite(s.annual)&&Number.isFinite(s.benchmark.annual)
  const metric=annual?'annual':'total'
  const delta=(s[metric]-s.benchmark[metric])*100
  const diff=annual?'年化差':'累计差'
  const months=r.periods.filter(x=>x.next).length
  return `<div class="mix-kpis">
    ${kpi('累计净收益',colored(s.total),'扣除交易费用和滑点，期末持仓按收盘计价')}
    ${kpi('年化收益',pct(s.annual),'短区间年化结果可能偏离长期表现')}
    ${kpi('最大回撤',pct(s.drawdown))}
    ${kpi(diff+' · '+esc(label(r,3)),noTrades(s)?'—':`<span class="${tone(delta)}">${signed(delta)}<em> 个百分点</em></span>`,
      (annual?'组合年化收益减去同期基准年化收益':'不足一年，按组合与同期基准的累计收益之差计算')+'，单位为百分点')}
    ${kpi('达标信号',r.effective+'<em> / '+months+' 期</em>','已达标的月末数 / 所选区间内有下一次开盘的月末数，包含净值起算前的月份')}
    ${kpi('平均仓位',pct(s.exposure,1,false))}</div>
    <div class="mix-comparison">
      <div><div class="mix-subhead">${head(date(s.start)+' — '+date(s.end),'组合走势')}${r.region?pick('scale','纵轴刻度',{gain:'累计收益',...r.curve.every(day=>series(r).every(k=>day[k]>0))?{log:'净值 · 对数'}:{},fall:'回撤'},mode||plotMode(r)):'<small>累计收益</small>'}${act('curve','',icon('export',14),'subtle','导出每日净值 CSV')}${r.region?act('report','close',icon('up',16),'subtle','收起组合回测，查看排名'):''}</div><div class="plot" id="mixChart"></div></div>
      <div class="mix-legend${annual?' with-annual':''}"><div><span>同区间对照</span><span>累计收益</span>${annual?'<span class="mix-annual">年化收益</span>':''}<span>最大回撤</span></div>
        ${series(r).map(k=>`<div>${k===1?'<b><i style="--ink:var(--blue)"></i>'+label(r,k)+'</b>':
          `<button type="button" data-mix="legend" data-key="${k}" aria-pressed="${!hidden.has(k)}" title="显示或隐藏曲线"><i style="--ink:var(--${palette[k]})"></i>${label(r,k)}</button>`}
          ${colored(checks[k].total)}${annual?`<span class="mix-annual">${pct(checks[k].annual)}</span>`:''}<span>${pct(checks[k].drawdown)}</span></div>`).join('')}
        <p>${r.control?'策略共用同一批候选股、持仓数和费用。':'同时选择量价和财务或估值因子，可分组对照。'}${label(r,3)}为价格指数。</p>
        ${markView(r)}
      </div>
    </div>`
}
export function resultView(r,hidden,mode,compact=false){
  if(r.preview)return `<div class="panel mix-progress" role="status"><i class="spinner"></i> 已生成 ${date(r.snapshot.date)} 排名，正在计算逐月回测和收益对照…</div>`
  if(compact&&r.summary&&r.region){
    const s=r.summary
    return `<button type="button" class="panel mix-brief" data-mix="report" data-key="open" aria-expanded="false">
      <b>${icon('chart',16)}组合回测</b><span>${date(s.start)} – ${date(s.end)}</span>
      <span>${r.leading?'前 '+r.leading+' 期未达标 · ':''}${num(r.effective,0)} 期达标</span>
      <strong>展开回测 ${icon('down',15)}</strong></button>`
  }
  if(r.summary)return `<section class="panel mix-results">${summaryView(r,hidden,mode)}</section>`
  const peak=Math.max(0,...r.periods.map(x=>x.n))
  const reason=r.periods.some(x=>x.flat)?'因子分数相同或方向互相抵消，未能区分股票。请调整因子或权重。':(!r.periods.length||r.periods.some(x=>x.valid&&!x.next))?'区间内没有可执行的调仓日，请扩大日期范围。':
    `月末最多 ${peak} 只资料齐全，未达到持仓或覆盖要求。可在「未参评」中查看原因，或调整因子。`
  return `<section class="panel mix-results mix-empty">${icon('info',22)}<div><h3>本期未生成收益曲线</h3><p>${reason}</p></div></section>`
}
export function chart(el,w,h,r,hidden,mode){
  const a=r.curve,keys=series(r).filter(k=>!hidden.has(k))
  mode=r.region?(mode||plotMode(r)):'gain'
  const fall=mode==='fall',log=mode==='log'
  const desc=fall?'组合与基准回撤':log?'组合与基准净值（对数坐标）':'组合与基准累计收益率'
  const values={}
  for(const k of keys){
    let peak=1
    values[k]=a.map(b=>{
      peak=Math.max(peak,b[k])
      return fall?b[k]/peak-1:log?Math.log2(b[k]):b[k]-1
    })
  }
  const v=Object.values(values).flat()
  const low=Math.min(-.0001,...v),high=fall?0:Math.max(.0001,...v)
  let {list,hi,lo,step}=ticks(low,high,4)
  if(log&&high-low>=2){
    step=Math.ceil((high-low)/5)
    hi=Math.ceil(high/step)*step
    lo=Math.floor(low/step)*step
    list=Array.from({length:Math.round((hi-lo)/step)+1},(_,i)=>lo+i*step)
  }
  const tick=t=>log?num(2**t,Number.isInteger(2**t)?0:step<.01?4:2)+'×':
    num(100*t,step>=.01&&Number.isInteger(+(100*step).toFixed(6))?0:step<.001?2:1)+'%'
  const L=Math.max(48,...list.map(t=>tick(t).length*7+12)),R=w-9,T=13,B=h-24,x=i=>L+pos(i,a.length)*(R-L)
  const y=n=>T+(hi-n)/(hi-lo)*(B-T),colors=k=>'var(--'+palette[k]+')'
  let svg='<defs>'+shade('mixShading','var(--blue)',.16)+'</defs>'
  for(const t of list)svg+=line(L,y(t),R,y(t),Math.abs(t)<step/2?dash:grid)+txt(L-8,y(t)+4,tick(t),'end')
  for(const k of [...keys].reverse()){
    const d=poly(values[k],x,y)
    if(k===1)svg+=area(d+'L'+R+' '+(fall?T:B)+' L'+L+' '+(fall?T:B)+'Z','url(#mixShading)')
    svg+=path(d,colors(k),k===1?2.1:1.45,k===3?'stroke-dasharray="5 4"':'')
  }
  svg+=dateTicks(a,x,h-4,R-L,0,d=>a.length>2800?d.slice(0,4):date(d).slice(2))
  return plot(el,w,h,svg,{left:L,right:R,count:a.length,keyAt:i=>a[i][0],desc,
    cursor:i=>({x:x(i),svg:line(x(i),T,x(i),B,dash)+keys.map(k=>dot(x(i),y(values[k][i]),3.5,colors(k))).join(''),
      html:`<b>${date(a[i][0])}</b>${keys.map(k=>`<div>${label(r,k)}<strong>${fall?pct(values[k][i]):log?num(a[i][k],3)+'×':pct(a[i][k]-1)}</strong></div>`).join('')}
        <div>${fall?'累计收益':'组合回撤'}<strong>${pct(fall?a[i][1]-1:a[i][4])}</strong></div><div>仓位<strong>${pct(a[i][5],1,false)}</strong></div>`})})
}

const search=val=>`<label class="search">${icon('search',15)}<input type="search" value="${esc(val)}" placeholder="名称或代码" aria-label="按名称或代码筛选" autocomplete="off" data-mix-search></label>`
const lookup=(k,q)=>(name(k)+' '+k).toLowerCase().includes(q.toLowerCase().trim())
const stock=k=>`<b>${esc(name(k))}</b> <small>${esc(k)}</small>`
const ic=v=>v==null?'—':signed(v,3)
const reasonText=x=>Object.entries(x.reasons).sort((a,b)=>b[1]-a[1]).map(([reason,n])=>esc(reason)+' '+n+' 只').join('、')
export function daySelector(dates,current){
  const options=[...dates].reverse()
  if(options.length<=36)return pick('day','选股日期',Object.fromEntries(options.map(d=>[d,date(d)])),current)
  const year=current.slice(0,4)
  // Use the date as each option's key. A year jump keeps the closest month
  // available, even if the requested year begins or ends partway through.
  const years=new Map()
  for(const d of options){
    const y=d.slice(0,4),dist=Math.abs(Number(d.slice(5,7))-Number(current.slice(5,7)))
    if(!years.has(y)||dist<years.get(y).dist)years.set(y,{d,dist})
  }
  return pick('day','选股年份',Object.fromEntries([...years].map(([y,r])=>[r.d,y+' 年'])),current)+
    pick('day','选股月日',Object.fromEntries(options.filter(d=>d.startsWith(year)).map(d=>[d,date(d).slice(5)])),current)
}
export function rankCalendar(dates,day){
  const i=dates.indexOf(day)
  return act('day',dates[i-1],icon('left',15),'iconbtn','上期',!i)+daySelector(dates,day)+
    act('day',dates[i+1],icon('right',15),'iconbtn','下期',i===dates.length-1)
}
export function tools(r,t,s,filter,query){
  let right=''
  if(t==='rank')right=`${search(query)}
    ${pick('filter','参评状态',{all:'全部 '+s.total,...(r.region?{ranked:'已参评 '+s.rows.length}:{}),chosen:'入选 '+s.rows.filter(x=>x.picked).length,missing:'未参评 '+s.excluded.length,...(r.region?{mine:'我的自选'}:{})},filter)}
    <span class="mix-days">${rankCalendar(r.dates,s.date)}</span>`
  if(t==='months'&&r.periods.length>24){
    const years=[...new Set(r.periods.map(x=>x.date.slice(0,4)))].reverse()
    const options=years.map(y=>`<option value="${y}" ${filter===y?'selected':''}>${y} 年</option>`).join('')
    right=`<select data-select="year" aria-label="调仓年份"><option value="all">全部 ${r.periods.length} 期</option>${options}</select>`
  }
  if(t==='trades')right=search(query)+pick('filter','交易类型',{all:'全部交易',open:'期末持仓',exits:'已卖出',log:'执行记录'},filter)
  return `<div class="mix-tools"><div class="mix-tabs">${Object.entries(tabs).map(([k,label])=>act('tab',k,label,k===t?'active':'','',!!r.preview&&k!=='rank')).join('')}</div>
    <div class="actions">${right}${act('csv','',icon('export',16),'iconbtn','导出'+tabs[t]+' CSV',!!r.preview)}</div></div>`
}
export function rankRows(s,filter,query){
  let rows=filter==='missing'?s.excluded:filter==='ranked'?s.rows:
    filter==='chosen'?s.rows.filter(v=>v.picked):[...s.rows,...s.excluded]
  if(filter==='missing'&&s.omission)rows=rows.filter(x=>x.reason===s.omission)
  if(filter==='mine'){
    const keep=new Set(personal.codes)
    rows=rows.filter(x=>keep.has(x.code))
  }
  if(query)rows=rows.filter(x=>lookup(x.code,query))
  if(!s.sort)return rows
  const {key,dir}=s.sort
  const value=r=>key==='code'?r.code:key==='shift'?(r.priceRank?r.priceRank-r.rank:null):r.raw[key]??r[key]
  return [...rows].sort((a,b)=>{
    const x=value(a),y=value(b)
    if(x==null||y==null)return Number(x==null)-Number(y==null)
    return dir*(key==='code'?x.localeCompare(y):x-y)
  })
}
function shifted(r){
  if(!r.priceRank)return '—'
  const d=r.priceRank-r.rank
  return `<span title="仅量价排名第 ${r.priceRank} 名" class="mix-shift ${d>0?'higher':''}">${d===0?'持平':(d>0?'↑ ':'↓ ')+Math.abs(d)}</span>`
}
const lineOf=(r,s)=>r.reason||(s.flat?'得分相同':!s.valid?'覆盖不足':r.picked?(s.review?'入选':'试入选'):'未入选')
const detailRow=(key,content,cls='')=>`<tr class="mix-click ${cls}" data-mix="detail" data-key="${esc(key)}">${content}</tr>`
function rankView(r,s,filter,query){
  const matches=rankRows(s,filter,query),keys=Object.keys(r.weights),metrics=metricsFor(r)
  const start=(s.page||0)*50,list=r.region?matches.slice(start,start+50):matches
  const compare=s.rows.some(x=>x.priceRank)
  const when=s.review?r.periods.find(x=>x.date===s.date)?.next:null
  const state=r.preview&&s.review?'月末选股 · 正在回测':s.review?(when?'月末选股 · '+date(when)+' 开盘执行':'月末选股 · 区间内无下一交易日'):'收盘试算 · 未到调仓日'
  const reasons=r.region&&filter==='missing'&&s.excluded.length?
    pick('omission','筛选未参评主因',{'':'全部原因 · '+s.excluded.length,...Object.fromEntries(
      Object.entries(s.reasons).sort((a,b)=>b[1]-a[1]).map(([name,n])=>[name,name+' · '+n])
    )},s.omission||''):''
  const sub=`<div class="mix-description"><b>${state}</b><span>参评 ${s.n} / ${s.total} 只</span>
    ${s.excluded.length?act('omitted','',filter==='missing'?'查看全部':'未参评 '+s.excluded.length+' 只','link',reasonText(s)):''}
    ${reasons}
    ${r.liquidity?`<span>日均成交${r.region==='hk'?'估算':''} ≥ ${num(r.liquidity,0)} 万${currency(r)}</span>`:''}
    ${s.earlier?'<span title="点击股票查看对应日期">'+num(s.earlier,0)+' 只使用较早'+(r.region==='hk'?'估值':'报告')+'</span>':''}
    ${s.adjusted?'<span class="warntext">'+s.adjusted+' 只涉及后续修订或版本日期不明</span>':''}
    ${r.region?pages(matches.length,s.page||0):'<span>点开股票查看分项与财报</span>'}</div>`+
    (s.flat?hint('本期所有综合得分相同，未按代码顺序建仓。请检查因子是否抵消。',true):!s.valid?hint(`本期需 ${s.required} 只完整样本，只有 ${s.n} 只。${s.review&&when?'目标转为现金，实际卖出仍受交易限制。':'仅列示分数，不生成目标持仓。'}`,true):'')
  if(!list.length)return sub+empty('没有符合条件的股票')
  const header=(key,title,help='')=>{
    const active=s.sort?.key===key||(!s.sort&&key==='rank')
    const order=active?((s.sort?.dir||1)>0?'↑':'↓'):''
    return `<button class="mix-sort ${active?'sorted':''}" type="button" data-mix="sort" data-key="${key}" title="${esc(help?help+'　点击排序':'点击排序')}">${title}<span>${order}</span></button>`
  }
  const heads=[header('rank','名次'),header('code','股票','按代码排序'),
    ...r.region?[header('price','收盘价',currency(r)+' · 未复权')]:[],header('score','综合得分'),
    ...compare?[header('shift','较量价','相比仅量价排名的位次变化')]:[],
    ...keys.map(k=>header(k,esc(metrics[k].name)+' <small>'+percent(r.weights[k],weightTotal(r.weights))+'</small>',metrics[k].formula)),'结果']
  return sub+table(heads,list.map(row=>detailRow(row.code,`<td>${row.rank||'—'}</td>
    <td>${act('detail',row.code,stock(row.code),'mix-stock','查看'+name(row.code)+'得分明细')}</td>
    ${r.region?`<td>${num(row.price,r.region==='hk'?3:2)}</td>`:''}
    <td>${row.score==null?'—':`<span class="mix-score"><i style="--score:${row.score}%"></i>${num(row.score,1)}</span>`}</td>
    ${compare?'<td>'+shifted(row)+'</td>':''}
    ${keys.map(k=>`<td title="${esc(row.missing[k]||('因子得分 '+num(row.points[k],1)))}">${factorText(k,row.raw[k])}</td>`).join('')}
    <td><span class="${row.picked?'mix-pick':row.reason?'warntext':'mix-other'}">${esc(lineOf(row,s))}</span> ${icon('right',13)}</td>`,row.picked?'picked':'')).join(''),'mix-table mix-ranks')
}
const changes=(a,b)=>a.filter(k=>!b.includes(k))
function monthly(r,year){
  return r.periods.map((x,i)=>{
    const prev=r.periods[i-1]?.codes||[]
    return {...x,added:changes(x.codes,prev),left:changes(prev,x.codes)}
  }).filter(x=>!year||year==='all'||x.date.startsWith(year+'-')).reverse()
}
const names=a=>a.map(k=>name(k)).join('、')
export function coverageStrip(r,year){
  if(!r.region||r.periods.length<=24)return ''
  const years=new Map()
  for(const x of r.periods){
    const key=x.date.slice(0,4)
    if(!years.has(key))years.set(key,[])
    years.get(key).push(x)
  }
  const selected=years.get(year)||r.periods
  const kept=rows=>rows.filter(x=>x.next&&x.valid)
  const count=rows=>rows.filter(x=>x.next).length
  const label=years.has(year)?year+' 年':'全部年份'
  const first=kept(selected)[0]
  const axis=[...years].map(([key,rows],j)=>{
    const n=count(rows),ok=kept(rows).length
    const hint=key+' 年 · '+(n?ok+' / '+n+' 期达标':'无区间内可执行月份')+' · '+(year===key?'再点显示全部':'查看当年')
    const months=Array(12).fill('outside')
    for(const x of rows)months[Number(x.date.slice(5,7))-1]=!x.next?'outside':x.valid?'pass':'fail'
    const mark=!j||j===years.size-1||years.size<=12||(+key%5===0&&j>1&&j<years.size-2)
    return `<button type="button" data-mix="coverage" data-key="${key}" aria-label="${hint}" title="${hint}" aria-pressed="${year===key}">
      <span>${months.map(cls=>`<i class="${cls}"></i>`).join('')}</span><small>${mark||year===key?key:''}</small></button>`
  }).join('')
  return `<div class="mix-calendar">
    <div class="mix-description"><b>${label} · ${kept(selected).length} / ${count(selected)} 期达标</b>
      ${first?`<span>首次达标 ${date(first.date)}</span>`:''}
      <span>${years.has(year)?'再点年份显示全部':'点年份筛选'}　<i class="pass"></i>达标　<i class="fail"></i>未达标</span></div>
    <div class="mix-years" role="group" aria-label="信号月份，按年份筛选">${axis}</div></div>`
}
function monthsView(r,year){
  if(!r.periods.length)return empty('区间内没有已确认的月末')
  const rows=monthly(r,year)
  return (coverageStrip(r,year)||`<div class="mix-description"><b>月末目标名单</b><span>变动与上期目标相比，实际成交见交易清单</span></div>`)+
    table(['月末选股日','下次开盘',...(r.region?['在册 / 可参评']:[]),'参评 / 最低',r.region&&r.basis!=='revised'?(r.region==='hk'?'较早估值':'较早报告'):'含修订','调入 / 调出','目标持仓 · 蓝色为调入','20 日 Rank IC'],rows.map(x=>
      `<tr class="mix-click" data-mix="month" data-key="${x.date}"><td>${act('month',x.date,date(x.date),'link')}</td>
      <td>${date(x.next)}</td>${r.region?`<td>${num(x.total,0)} / ${num(x.eligible,0)}</td>`:''}<td title="${esc(reasonText(x))}" class="${!x.valid?'warntext':''}">${x.n} / ${x.required}</td><td>${(r.region&&r.basis!=='revised'?x.earlier:x.adjusted)||'—'}</td>
      <td title="${esc('调入 '+(names(x.added)||'无')+' · 调出 '+(names(x.left)||'无'))}">${x.added.length} / ${x.left.length}</td>
      <td class="mix-wrap">${x.valid?x.codes.map(k=>`<span class="${x.added.includes(k)?'mix-in':''}">${esc(name(k))}</span>`).join(' '):'<span class="warntext">'+(x.flat?'得分相同':'覆盖不足')+' · 目标空仓</span>'}</td>
      <td>${ic(x.ic)} ${icon('right',13)}</td></tr>`).join(''),'mix-table')
}
function tradeRows(r,filter,query){
  if(filter==='log')return [...(r.log||[])].reverse().filter(x=>lookup(x[1],query)||['转板换码','代码变更'].includes(x[2])&&x[3].includes(query.trim()))
  const rows=[...filter==='exits'?[]:r.open||[],...filter==='open'?[]:r.trades||[]]
  return rows.filter(x=>lookup(x.code,query)||x.symbol&&x.symbol!==x.code&&lookup(x.symbol,query)).sort((a,b)=>b.entry.localeCompare(a.entry)||a.rank-b.rank)
}
function tradeView(r,filter,query){
  if(!r.summary)return empty('区间内没有执行的调仓')
  const rows=tradeRows(r,filter,query),s=r.summary
  const note=`<div class="mix-description"><b>期末持仓 ${r.open.length} 只</b><span>已平仓 ${r.trades.length} 笔</span><span>累计费用 ${cash(s.charges)} ${currency(r)}</span>
    ${act('logs','',filter==='log'?'查看交易':'执行记录 '+r.log.length+' 条')}</div>`
  if(!rows.length)return note+empty('暂无匹配记录')
  if(filter==='log')return note+table(['日期','股票','事件','执行说明','信号日'],rows.map(([d,k,e,v,f])=>
    `<tr><td>${date(d)}</td><td>${stock(k)}</td><td>${esc(e)}</td><td>${esc(v)}</td><td>${date(f)}</td></tr>`).join(''),'mix-table')
  return note+table(['股票','选股日','买入日','买入价','退出 / 估值日','成交 / 估值价','费用（'+currency(r)+'）','净盈亏（'+currency(r)+'）','收益率','状态'],rows.map(x=>
    `<tr><td>${stock(x.code)}${x.symbol&&x.symbol!==x.code?`<small> → ${esc(x.symbol)}</small>`:''}</td><td>${act('month',x.signal,date(x.signal),'link')}</td>
    <td>${date(x.entry)}</td><td>${num(x.entryPrice,r.region==='hk'?3:2)}</td><td>${date(x.exit||x.asof)}</td>
    <td>${num(x.price,r.region==='hk'?3:2)}</td><td>${num(x.fees)}</td><td class="${tone(x.pnl)}">${signed(x.pnl)}</td>
    <td>${colored(x.ret)}</td><td>${esc(x.reason)}${x.historicalLot===false?`<small class="mix-estimate">按每手 ${num(x.boardLot,0)} 股估算</small>`:''}</td></tr>`).join(''),'mix-table')
}
export function coverageYears(r){
  const out={}
  for(const x of r.periods){
    if(!x.next||x.date<r.start)continue
    const year=x.date.slice(0,4)
    const bucket=out[year]??={count:0,valid:0,n:0,eligible:0,total:0}
    bucket.count++
    bucket.valid+=Number(x.valid)
    bucket.n+=x.n
    bucket.eligible+=x.eligible
    bucket.total+=x.total
  }
  return out
}
function yearReturns(r){
  const stats=coverageYears(r)
  return table(['年份',...series(r).map(i=>label(r,i)),...(r.region?['调仓达标','平均参评 / 在册']:[])],
    [...r.years].reverse().map(([y,n,c,b,f])=>{
      const z=stats[y]
      const link=r.periods.length>24&&z?act('toYear',y,y+' '+icon('right',12),'link','查看 '+y+' 年调仓'):y
      return `<tr><td>${link}</td>${series(r).map(i=>'<td>'+colored(({1:n,2:c,6:f,3:b})[i])+'</td>').join('')}
        ${r.region?(z?`<td class="${z.valid<z.count?'warntext':''}">${z.valid} / ${z.count}</td><td>${num(z.n/z.count,0)} / ${num(z.total/z.count,0)}</td>`:'<td>—</td><td>—</td>'):''}</tr>`
    }).join(''),'mix-table')
}
// Consecutive calendar month-ends only. Reuse the marked equity curve with
// costs, cash and suspended holdings intact. No new trade at a window boundary.
export function holdingWindows(r){
  if(!r.region||!r.curve?.length)return []
  const values=new Map(r.curve.map(row=>[row[0],row]))
  const months=r.periods.filter(x=>(x.closedMonth??Boolean(x.next))&&x.date>=r.start).map(x=>x.date)
  const serial=d=>Number(d.slice(0,4))*12+Number(d.slice(5,7))
  return [1,3,5].flatMap(years=>{
    const span=years*12,rows=[]
    for(let i=span;i<months.length;i++){
      const start=months[i-span],end=months[i]
      if(serial(end)-serial(start)!==span)continue
      const a=values.get(start),b=values.get(end)
      if(!a||!b||![a[1],a[3],b[1],b[3]].every(Number.isFinite)||
          a[1]<=0||a[3]<=0||b[1]<0||b[3]<=0)continue
      rows.push({start,end,net:b[1]/a[1]-1,benchmark:b[3]/a[3]-1})
    }
    const n=rows.length
    if(!n)return []
    const byReturn=rows.slice().sort((a,b)=>a.net-b.net)
    return [{years,rows,worst:byReturn[0],gain:rows.filter(x=>x.net>0).length/n,
      beat:rows.filter(x=>x.net>x.benchmark).length/n,
      median:(byReturn[Math.floor((n-1)/2)].net+byReturn[Math.floor(n/2)].net)/2}]
  })
}

function holdingView(r){
  const windows=holdingWindows(r)
  if(!windows.length)return ''
  return `<div class="mix-description"><b>滚动持有</b><span>每月末观察一次 · 对照 ${label(r,3)}</span>${act('windows','',icon('export',14),'subtle','导出每段持有收益 CSV')}</div>
    ${table(['持有期','区间数','盈利占比','跑赢基准','收益中位数','最低收益','最差区间'],
      windows.map(w=>`<tr><td><b>${w.years} 年</b></td><td>${num(w.rows.length,0)}</td>
        <td>${pct(w.gain,1,false)}</td><td>${pct(w.beat,1,false)}</td><td>${colored(w.median)}</td>
        <td>${colored(w.worst.net)}</td><td>${date(w.worst.start)} — ${date(w.worst.end)}</td></tr>`).join(''),'mix-table')}
    <p class="mix-note">按连续月末的组合净值计算区间累计收益，含费用和空仓期。区间彼此重叠，历史占比不能当作未来胜率。</p>`
}

function effectView(r,p){
  const b=r.diagnostics.blend,s=r.summary
  const diagnostics=Object.values(r.diagnostics).some(x=>x.months)?table(['因子','有效月数','可交易 IC','含受限 IC','IC 为正占比','前 20%','后 20%','首尾组差'],
    Object.entries(r.diagnostics).map(([k,m])=>`<tr><td><b>${k==='blend'?'组合得分':esc(metricsFor(r)[k].name)}</b></td>
      <td>${m.months}</td><td>${ic(m.ic)}</td><td class="${m.sameMonthsRawIc*m.ic<0?'warntext':''}">${ic(m.sameMonthsRawIc)}</td><td>${pct(m.win,1,false)}</td><td>${pct(m.groups[0])}</td>
      <td>${pct(m.groups[4])}</td><td>${colored(m.spread)}</td></tr>`).join(''),'mix-table'):
    hint('没有满足条件的月份。每月需至少 20 只可计价股票、5 组有效观察和完整的后续 20 个交易日。')
  return `<div class="mix-description"><b>排序能否区分之后的收益</b><span>同一批参评股 · 次日开盘至之后第 20 个交易日开盘 · 复权毛收益</span></div>
    ${diagnostics}
    ${b.total?`<div class="mix-description mix-observations"><b>组合样本</b><span>共 ${num(b.total,0)} 次</span><span>缺报价 ${num(b.noQuote,0)}</span><span>交易受限 ${num(b.blocked,0)}</span>${b.n>b.used?`<span title="可计价但整月样本不足、分组无效或无排名差异">月份未达标 ${num(b.n-b.used,0)}</span>`:''}<span>计入 IC <b>${num(b.used,0)}</b></span></div>`:''}
    ${b.ic*b.sameMonthsRawIc<0?hint('纳入受限样本后，组合得分与后续收益的相关方向发生变化。',true):''}
    <p class="mix-note">Rank IC 比较得分和后续收益的排名。含受限 IC 在相同月份纳入有报价但无法成交的样本。按股票和选股日计次，整月未通过检验时不计入 IC。同分跨组按比例分摊，首尾组差未扣费，观察期可能重叠。</p>`+
    (!s?'':`<div class="mix-stress">${kpi('单边滑点升至 '+Math.min(100,p.slip+10)+' bp 后收益',colored(r.stress.total))}
        ${kpi('压力情形最大回撤',pct(r.stress.drawdown))}
        ${kpi('原组合夏普比率',num(s.sharpe))}
        ${kpi('单股最高仓位',pct(s.peakWeight?.weight,1,false),s.peakWeight?name(s.peakWeight.code)+' · '+date(s.peakWeight.date):'')}
      </div>
      ${holdingView(r)}
      <div class="mix-description"><b>分年净收益</b><span>首尾年按实际区间计算${r.region?' · 达标按选股日归年':''}</span>${act('yearly','',icon('export',14),'subtle','导出分年净收益 CSV')}</div>
      ${yearReturns(r)}`)
}
export function tabView(r,p,t,s,filter,query){
  if(t==='rank')return rankView(r,s,filter,query)
  if(t==='months')return monthsView(r,filter)
  if(t==='trades')return tradeView(r,filter,query)
  return effectView(r,p)
}

export function rankHistory(periods,code,cutoff,symbols){
  const token=symbols?symbols.indexOf(code):code
  return periods.filter(x=>x.date<=cutoff).slice(-12).map(x=>({
    date:x.date,rank:x.ranking.indexOf(token)+1,n:x.n,valid:x.valid,picked:x.codes.includes(code)
  }))
}
function historyView(r,s,k){
  const past=rankHistory(r.periods,k,s.date,r.rankSymbols)
  if(!past.length)return ''
  const hits=past.filter(x=>x.picked).length
  const periods=past.map(x=>{
    const rank=x.rank?'第 '+x.rank+' / '+x.n+' 名':'未参评'
    const note=x.valid?(x.picked?' · 入选':''):' · 样本不足'
    return act('past',x.date,x.rank||'—',!x.valid?'paused':x.picked?'chosen':'',date(x.date)+' · '+rank+note,x.date===s.date)
  }).join('')
  return `<div class="mix-history"><div><b>近 ${past.length} 期月末名次</b><span>入选 ${hits} 次</span></div>
    <div>${periods}</div><div><small>${date(past[0].date)}</small><small>点击名次查看当期依据</small>
    ${past.length>1?'<small>'+date(past.at(-1).date)+'</small>':''}</div></div>`
}

const fields={profit:'归母净利润',clean:'扣非归母净利润',cash:'经营现金流净额',revenue:'营业收入',roe:'加权 ROE',
  margin:'净利率',gross:'毛利率',book:'普通股净资产',liabilities:'总负债',assets:'总资产',liquid:'货币资金',current:'流动资产',due:'流动负债'}
function amount(key,v){
  if(['roe','margin','gross'].includes(key))return num(v,2)+'%'
  if(Math.abs(v)>=1e8)return num(v/1e8,4)+' 亿元'
  return cash(v)+'元'
}
function ingredients(row){
  const lines=[]
  for(const [key,total] of Object.entries(row.ttm||{})){
    const inputs=row.sources.filter(x=>x.kind==='flows'&&x.values?.[key]!=null).sort((a,b)=>b.end.localeCompare(a.end))
    lines.push(`<div class="mix-equation"><b>滚动${fields[key]}</b><span>${amount(key,total)}</span></div>
      ${inputs.map((x,i)=>`<div><span>${['','＋ ','− '][i]}${date(x.end)} 累计</span><span>${amount(key,x.values[key])}</span></div>`).join('')}`)
  }
  for(const x of row.sources){
    const other=Object.entries(x.values||{}).filter(([k])=>!Object.hasOwn(row.ttm||{},k))
    if(!other.length)continue
    lines.push(`<div class="mix-equation"><b>${date(x.end)} · ${x.kind==='balance'?'资产负债表':'财务指标'}</b></div>`+
      other.map(([k,v])=>`<div><span>${fields[k]}</span><span>${amount(k,v)}</span></div>`).join(''))
  }
  return lines.length?`<details class="mix-inputs"><summary>查看报表原值与计算过程</summary>${lines.join('')}</details>`:''
}
export function canReplay(code,day,info=S.info){
  if(!info.available?.replay||!info.available?.strategies||code.length!==6||!Object.hasOwn(info.symbols||{},code))return false
  const [first,last]=info.replayRanges?.[code]||info.shortSeries?.[code]||[info.start,info.end]
  return first<=day&&day<=last
}
function lotSource(row,r){
  if(row.historicalLot)return '历史'
  return r.lotMode==='dated'||row.reason==='缺历史手数'?'目录参考，未采用':'采用目录'
}
export function detailView(s,row,r){
  const weights=r.weights
  const metrics=metricsFor(r),total=weightTotal(weights)
  const contributions=Object.keys(weights).map(k=>{
    const pts=row.points[k],m=metrics[k]
    return `<tr><td title="${esc(m.formula)}">${esc(m.name)}<small> ${m.low?'↓':'↑'}</small></td>
      <td>${esc(row.missing[k]||factorText(k,row.raw[k]))}</td><td>${percent(weights[k],total)}</td>
      <td>${num(pts,1)}</td><td>${pts==null?'—':num(pts*weights[k]/total,2)}</td></tr>`
  }).join('')
  const fiscal=row.sources.map(x=>x.kind==='hk'?`<div class="mix-report"><b>${esc(x.period)} · ${date(x.end)}</b>
    <span>公告 ${date(x.notice)}${x.seen?'　记录 '+date(x.seen):''}　<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" class="link">披露易原文 ${icon('arrow',12)}</a></span></div>`:`<div class="mix-report"><b>${x.kind==='balance'?'资产负债表':'财务指标'} · ${date(x.end)}</b>
    <span>公告 ${date(x.notice)}　更新 ${date(x.updated)}${x.seen?'　记录 '+date(x.seen):''}</span>
    ${x.later?'<small class="warntext">该版本在选股日尚不可核验</small>':''}</div>`).join('')
  const actual=Object.entries(row.observed||{}).filter(([k,v])=>v&&weights[k])
  const quoted=['pe','pb','ps','pcf'].filter(k=>weights[k]&&row.comparison?.[k]!=null)
  const why=row.reason?'未参评 · '+esc(row.reason):s.flat?'得分相同，未生成目标持仓':!s.valid?'完整样本不足，未生成目标持仓':
    (row.picked?(s.review?'进入月末名单':'进入收盘试算名单'):'综合排名未进入目标持仓')
  return `<div class="mix-drawer" data-mix-code="${esc(row.code)}">
    <div class="mix-line">${kpi('综合得分',num(row.score,1))}${kpi('综合名次',row.rank?'第 '+row.rank+' 名':'—')}
      ${kpi('仅量价名次',row.priceRank?'第 '+row.priceRank+' 名':'—')}</div>
    ${hint(why,!!row.reason)}${historyView(r,s,row.code)}
    <section><h3>得分拆解</h3>${table(['因子','原始值','权重','得分','贡献'],contributions)}
      <p>箭头表示偏好的方向。按同期完整样本计算 0 至 100 分的百分位，加权相加。小数显示有舍入。</p></section>
    <section><h3>数据依据</h3><p>${date(s.date)} 收盘 ${num(row.price,r.region==='hk'?3:2)} ${currency(r)}${row.cap?' · 总市值 '+cash(row.cap)+'元':''}</p>
      ${r.region?`<p>${esc(row.board||'')}${row.industry?' · '+esc(row.industry):''}${r.region==='hk'&&row.unit?' · 每手 '+num(row.unit,0)+' 股'+'（'+lotSource(row,r)+'）':''}
        ${row.meanAmount?' · 20 日日均成交'+(r.region==='hk'?'估算':'')+' '+cash(row.meanAmount*10000)+currency(r):''}</p>`:''}
      ${row.shares?`<p>股本生效 ${date(row.shares.date)}，公告 ${date(row.shares.notice)}，按未复权收盘价计算。</p>`:''}
      ${actual.length?' <p>估值观测日　'+actual.map(([k,v])=>k.toUpperCase()+' '+date(v)+(row.observedVia?.[k]?'（同一证券 '+esc(row.observedVia[k])+'）':'')).join('　')+'</p>':''}
      ${row.report&&r.basis==='available'&&Object.keys(weights).some(k=>metrics[k].group!=='量价')?
        `<p>采用报告期 ${date(row.report)}${row.announced&&row.announced!==row.report?'，更新的 '+date(row.announced)+' 报告未能同时核验两表。':''}</p>`:''}
      ${quoted.length?`<p>行情源同日估值　${quoted.map(k=>k.toUpperCase()+' '+num(row.comparison[k],2)+'×').join('　')}<br>供核对，评分使用上方报表计算值。</p>`:''}
      ${ingredients(row)}${fiscal}</section>
    <div class="mix-links"><a class="btn" href="#live/quote/${row.code}/day">查看行情 ${icon('arrow',15)}</a>
    ${canReplay(row.code,s.date)?`<a class="btn primary" href="#replay/${row.code}/${s.date}">当日复盘 ${icon('calendar',15)}</a>`:''}</div>
    </div>`
}

const numberField=(label,k,v,min,max,step='1')=>`<label>${label}<input type="number" name="${k}" value="${v}" required min="${min}" max="${max}" step="${step}"></label>`
export function settingsView(p,mode,n,range=S.info){
  const scope=config(p),metrics=metricsFor(p),unit=scope?.currency||'元'
  const test=mode==='test'
  const list=Object.entries(groups).map(([group,color])=>{
    const keys=Object.keys(metrics).filter(k=>metrics[k].group===group)
    return `<div class="mix-checks" data-factor-group="${group}">
      ${keys.map(k=>{
        const m=metrics[k],on=Object.hasOwn(p.weights,k)
        return `<div class="mix-factor"><label><input type="checkbox" data-factor="${k}" ${on?'checked':''}>
          <span><b>${esc(m.name)}</b> <small>${m.low?'越低越好':'越高越好'}</small><span>${esc(m.formula)}</span></span></label>
          <input type="number" data-weight="${k}" min="1" max="100" required aria-label="${esc(m.name)}权重" step="1" value="${p.weights[k]||10}" ${on?'':'disabled'}></div>`
      }).join('')}</div>`
  }).join('')
  const fieldDate=(label,k)=>`<label>${label}<input type="date" name="${k}" required min="${range.start}" max="${range.end}" value="${p[k]}"></label>`
  return `<form id="mixSettings" class="mix-drawer">
    <div class="segment mix-modes">${act('mode','factors','因子与权重',!test?'selected':'')}${act('mode','test','区间与费用',test?'selected':'')}</div>
    <div id="mixFactors" ${test?'hidden':''}>
      <div class="mix-basis-control"><label>财报口径<select name="basis">${opts(p.pool==='hk'?{disclosed:'按公告日 · 探索回看'}:basesFor(p,range),p.basis)}</select></label>${act('equal','','等权分配')}</div>
      <div id="mixAdvice"></div>
      <div class="mix-weight-summary"></div>
      <div class="mix-tabs">${Object.keys(groups).map((g,i)=>act('group',g,g,i?'':'active')).join('')}</div>
      ${list}
    </div>
    <div id="mixTest" ${!test?'hidden':''}>
      <section><h3>回测区间</h3><div class="mix-fields">${fieldDate('起始日期','start')}${fieldDate('结束日期','end')}</div>
        <div class="mix-links">${act('range','1','近一年')}${range.version!==1?act('range','3','近三年'):''}${range.version!==1&&scope&&(p.benchmark||p.timing)?act('range','5','近五年')+act('range','10','近十年'):''}${act('range','all','全部历史')}</div>
        ${scope&&range.version===1?`<p>短区间缓存${p.pool==='hk'?'只支持选股日估值，按目录估算手数':'使用沪深 300 基准'}。扩展历史后可调整。</p>`:p.benchmark?`<div class="mix-basis-control"><label>对照基准<select name="benchmark">${opts(benchmarks,p.benchmark)}</select></label></div><p>自动模式在 2005 年前起算时采用上证指数，其他区间使用沪深 300。全程使用一个基准。</p>`:p.timing?`<div class="mix-fields mix-hk-fields"><label>PE / PB 观测日期<select name="timing">${opts(ratioTiming,p.timing)}</select></label>${p.lotMode&&range.version!==1?`<label>每手股数<select name="lotMode">${opts(lotModes,p.lotMode)}</select></label>`:''}</div><p>估值只向前查找，遇到新的业绩公告即失效。历史手数自 2008 年末起有记录，更早区间可改用目录估算。</p>`:''}</section>
      <section><h3>调仓规则</h3><div class="mix-fields">
        ${numberField('目标持仓（只）','slots',p.slots,1,limit(n))}
        ${numberField('最低覆盖率（%）','coverage',p.coverage,0,100)}</div>
        ${scope?`<div class="mix-fields">${numberField('最低日均成交（万'+unit+'）','liquidity',p.liquidity,0,1000000)}</div>
          <p>近 20 个交易日${p.pool==='hk'?'按每天收盘价乘股数估算':''}，填 0 不设门槛。买入额上限为日均成交的 5%。</p>
          ${p.pool==='hk'?'<p>默认 100 万港元分为 10 份，每份 10 万，按 5% 上限对应 200 万港元日均成交。修改资金或持仓数不会自动变更门槛。</p>':''}`:''}
        <p>可参评的股票中，资料齐全的比例至少达到此值，参评数还要大于持仓数。不达标的月末目标为空仓。</p>
      </section>
      <section><h3>资金与费用</h3><div class="mix-fields">
        ${numberField('初始资金（'+unit+'）','capital',p.capital,10000,100000000)}
        ${numberField('单边滑点（bp）','slip',p.slip,0,100,'any')}
        ${numberField('佣金（万分之）','commission',p.commission,0,30,'any')}
        ${numberField('最低佣金（'+unit+'）','minimum',p.minimum,0,30,'any')}</div>
        <p>${p.pool==='hk'?'按该股每手股数买入，另计双边印花税、交易、监管与结算费用。':scope?'按成交年代估算印花税、过户费和佣金。':'另计过户费、卖出印花税。'}${scope?'早期按固定或最低佣金制度估算。':''}月末收盘排序，次日开盘按交易规则撮合。保留的股票不重置为等权。</p>
      </section>
    </div>
    <div class="drawer-foot">${act('reset','','恢复默认','subtle')}<button type="submit" class="btn primary">应用并回测 ${icon('arrow',15)}</button></div>
  </form>`
}

export function advice(basis,weights){
  if(!Object.keys(weights).length)return hint('至少选择一个因子。',true)
  if(weights.relvol&&weights.quietvol)return hint('放量和缩量取值相同、方向相反，同时选择会抵消。',true)
  if(basis==='disclosed')return hint('财务指标在匹配的业绩公告次日起才可用，可能含后续修订。PE 和 PB 按所选日期规则匹配。')
  if(basis==='available')return hint('使用选股日前可核验的最近一期配套报表，最多回溯 730 天。点开个股可查看实际采用的报告期。')
  if(basis==='lagged')return hint('按最新披露报告期的上年同期取值，核验公告和更新日。价格和量价窗口仍取选股日。')
  if(basis==='revised')return hint('可能使用选股日之后的修订版本，只供探索回看，存在前视偏差。',true)
  return hint(Object.keys(weights).some(k=>S.info.blend.flowKeys.includes(k))?
    '旧版利润表可能已被覆盖。严格时点会剔除无法核验的股票，有效回测区间可能缩短。':
    '公告与数据版本均须早于选股日。权重填 1 至 100 的整数，按总和自动折算。')
}
export function sourceView(status){
  const ready=status.ready
  return `<div class="mix-drawer">
    <section><h3>财报和月末市值</h3>
      ${ready?`<div class="mix-line">${kpi('有财务指标',status.financials+' 只')}${kpi('有资产负债表',status.balances+' 只')}
        ${kpi('压缩缓存',num(status.size/1024**2,2)+' MB')}</div>
        <p>日线截至 ${date(status.end)}，最近同步 ${esc(status.fetched.slice(0,16).replace('T',' '))}。共 ${status.stocks} 只，含已退市或换股的历史样本。</p>`:''}
      <p>按需读取东方财富公开报表、日市值和股本公告。同步后保存在本机，压缩文件上限 3 MB。不会上传自选股或回测结果。</p>
      <div data-sync>${syncView(status)}</div>
    </section>
    <section><h3>怎样选股</h3>
      <p>默认采用 2022 年固定的 A 股样本。行业和自选按今天的成分回看，可能高估历史表现。不同市场、行业的估值和杠杆不宜直接类比。</p>
      <p>总市值核对当日未复权收盘价，滚动利润用本期累计加上年全年减上年同期。非正估值分母、缺项与风险警示股票不参评。各项分数按同日排名加权，分数相同按代码排序。</p>
    </section>
    <section><h3>什么时间能用财报</h3>
      <p>严格时点要求公告和版本更新日期均早于选股日。同步后若发现财报变更，还要等到记录变更日之后。公开数据无法保证完整复原每个历史版本。</p>
      <p>滞后四季使用已公告最新报告期的上年同期财报，保留严格版本检查。估值的分子仍为本期市值，分母按旧财报计算。</p>
      <p>含修订模式仍要求公告早于选股日，但允许使用以后更新的版本。探索结果可能有前视偏差。</p>
    </section>
    <section><h3>怎样对照</h3>
      <p>量价和基本面分别在同一批完整样本上重排，沿用各自组内权重。新买入按当时权益分槽预算，延续持仓不再平衡，受停牌和涨跌停约束。</p>
      <p>首个有效月末之前若无可用样本，不计为历史业绩。后续覆盖不足时目标为空仓。历史表现不代表未来回报。</p>
    </section></div>`
}
export function syncView(s){
  return `<div class="mix-sync" role="status">${s.running?`<i class="spinner"></i>${esc(s.label)} · ${s.progress}%`:
    act('sync','',icon('refresh',16)+(s.ready?'更新财报和市值':'同步财报和市值'),'btn primary')}${s.error?'<p class="warntext">'+esc(s.error)+'</p>':''}</div>`
}

export function exportRows(r,p,t,s,filter,query){
  const meta=['样本','财报口径','数据同步时间','起始日','截止日','持仓数','最低覆盖率（%）','初始资金','佣金（万分之）','最低佣金','滑点（bp）','权重']
  const m=metricsFor(r),keys=Object.keys(r.weights)
  const context=[r.pool+(r.fixed||r.region?'':'（按当前成分回看）'),r.basis==='disclosed'?'按公告日（可能含修订）':marketBases[r.basis],r.fetched,p.start,p.end,p.slots,p.coverage,p.capital,p.commission,p.minimum,p.slip,
    keys.map(k=>m[k].name+' '+r.weights[k]).join(' / ')]
  if(r.region){
    meta.push('币种','日均成交门槛（万）','历史范围','期末估值与待收款')
    context.push(currency(r),r.liquidity,r.region==='hk'?'公告日期匹配，股数与历史成分可能不全':'按上市期限与历史截面重建',valuationNotes(r).join(' '))
    meta.push('实际净值起点','基准','港股估值日期')
    context.push(r.summary?.start||'',r.benchmark||'',ratioTiming[r.timing]||'')
    if(r.lotMode){meta.push('手数口径');context.push(lotModes[r.lotMode])}
  }
  const attach=(fields,rows)=>[[...fields,...meta],...rows.map(x=>[...x,...context])]
  if(t==='windows')return attach(['持有年数','月末起点','月末终点','组合净收益','基准收益','收益差','盈利','跑赢基准'],
    holdingWindows(r).flatMap(({years,rows})=>rows.map(x=>[years,x.start,x.end,x.net,x.benchmark,
      x.net-x.benchmark,x.net>0?'是':'否',x.net>x.benchmark?'是':'否'])))
  if(t==='yearly'){
    const totals=coverageYears(r)
    return attach(['年份',...series(r).map(k=>label(r,k)+'收益'),...(r.region?['达标期数','可调仓期数','平均参评','平均在册']:[])],
      r.years.map(([y,n,c,b,f])=>{
        const row=totals[y]
        return [y,...series(r).map(k=>({1:n,2:c,6:f,3:b})[k]),...(r.region?(row?[row.valid,row.count,row.n/row.count,row.total/row.count]:[0,0,null,null]):[])]
      }))
  }
  if(t==='curve')return attach(['日期',...series(r).map(k=>label(r,k)+'净值'),'组合回撤','仓位'],
    r.curve.map(x=>[x[0],...series(r).map(k=>x[k]),x[4],x[5]]))
  if(t==='rank')return attach(['日期','截面','代码','名称','状态','名次','得分','仅量价名次','未复权收盘价','总市值（元）',
    ...keys.flatMap(k=>[m[k].name+'原始值（比例为小数）',m[k].name+'得分',m[k].name+'缺项原因']),'财报（报告期/公告/更新/记录）','报表原值（金额为元）','滚动十二个月（元）',
    ...(r.region?['板块','当前行业','每手股数或基准交易单位',r.region==='hk'?'日均成交估算（万港元）':'日均成交（万元）','披露易链接','PE 观测日','PB 观测日','历史手数','配套报告期','最新公告报告期','股本生效日','股本公告日']:[]),
    ...(r.region==='hk'?['PE 来源代码','PB 来源代码']:[])],
    rankRows(s,filter,query).map(x=>[s.date,s.review?'月末':'收盘试算',x.code,name(x.code),lineOf(x,s),x.rank,x.score,x.priceRank,x.price,x.cap,
      ...keys.flatMap(k=>[x.raw[k],x.points[k],x.missing[k]]),x.sources.map(v=>[v.kind==='hk'?v.period:v.kind==='balance'?'资产负债表':'财务指标',v.end,v.notice,v.updated,v.seen].join('/')).join(' '),
      x.sources.map(v=>Object.entries(v.values||{}).map(([k,n])=>v.end+' '+fields[k]+' '+n+(['roe','margin','gross'].includes(k)?'%':'')).join(' ')).join(' '),
      Object.entries(x.ttm||{}).map(([k,n])=>fields[k]+' '+n).join(' '),
      ...(r.region?[x.board,x.industry,x.unit,x.meanAmount,x.sources.map(v=>v.url).filter(Boolean).join(' '),x.observed?.pe,x.observed?.pb,r.region==='hk'&&x.unit?(x.historicalLot?'是':lotSource(x,r)):'',x.report,x.announced,x.shares?.date,x.shares?.notice]:[]),
      ...(r.region==='hk'?['pe','pb'].map(k=>x.observed?.[k]?(x.observedVia?.[k]||x.code):''):[])]))
  if(t==='months')return attach(['月末','执行日','参评','最低','含修订','达到要求','目标','调入','调出','仅量价目标','仅估值与财务目标','20日 Rank IC',...(r.region?['在册','可参评','较早报告或估值数','排除原因（只）','信号状态']:[])],
    monthly(r,filter).map(x=>[x.date,x.next,x.n,x.required,x.adjusted,x.valid?'是':'否',x.codes.join(' '),x.added.join(' '),x.left.join(' '),x.flatControl?'同分 · 目标空仓':(x.control||[]).join(' '),x.flatFundamental?'同分 · 目标空仓':(x.fundamental||[]).join(' '),x.ic,...(r.region?[x.total,x.eligible,x.earlier,Object.entries(x.reasons||{}).map(([k,n])=>k+' '+n).join('、'),
        !x.next?'无区间内下一次开盘':x.flat?'得分相同':x.valid?'达标':'覆盖不足']:[])]))
  if(t==='trades'){
    const rows=tradeRows(r,filter,query)
    if(filter==='log')return attach(['日期','代码','事件','说明','选股日'],rows)
    return attach(['代码','名称','选股日','名次','得分','买入日','买入价','初始股数','退出日','计价日','成交或估值价','费用','净盈亏','收益率','说明',...(r.region==='hk'?['每手股数','手数来源','成交或估值代码']:[])],
      rows.map(x=>[x.code,name(x.code),x.signal,x.rank,x.score,x.entry,x.entryPrice,x.units,x.exit,x.asof,x.price,x.fees,x.pnl,x.ret,x.reason,...(r.region==='hk'?[x.boardLot,x.historicalLot?'历史记录':'目录估算',x.symbol||x.code]:[])]))
  }
  return attach(['因子','有效月数','平均 Rank IC','IC 为正占比','前 20%','后 20%','首尾组差','净值起点','组合净收益','最大回撤','仅量价收益','仅估值与财务收益',label(r,3)+'收益','加滑点后收益','同月含交易受限 Rank IC','总观察数','缺端点报价','交易受限','所在月份未达标','计入 IC'],
    Object.entries(r.diagnostics).map(([k,x])=>[k==='blend'?'组合得分':m[k].name,x.months,x.ic,x.win,x.groups[0],x.groups[4],x.spread,r.summary?.start,
      r.summary?.total,r.summary?.drawdown,r.control?.total,r.fundamental?.total,r.summary?.benchmark.total,r.stress?.total,x.sameMonthsRawIc,x.total,x.noQuote,x.blocked,x.n-x.used,x.used]))
}
