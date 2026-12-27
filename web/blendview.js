// Presentation only. Portfolio returns and every cross-sectional score come from the same run.
import {S,button,cash,date,empty,esc,icon,name,num,opts,pageTitle,pct,signed,table,tone} from './ui.js'
import {area,dash,dateTicks,dot,grid,line,path,plot,poly,pos,shade,ticks,txt} from './plots.js'

import {config,currency,metricsFor,pages,switcher,wide} from './breadth.js'
import {personal} from './watchlist.js'

export const tabs={rank:'选股排名',months:'逐月调仓',trades:'交易清单',effect:'效果检验'}
export const bases={strict:'严格时点',lagged:'滞后四季',revised:'含修订 · 探索回看'}
export const groups={估值:'blue',财务:'pool',量价:'purple'}
const palette={1:'blue',2:'pool',6:'purple',3:'muted'}
const labels={1:'多因子组合',2:'仅量价',6:'仅估值与财务',3:'沪深 300'}
const label=(r,k)=>Number(k)===3&&r.benchmark?r.benchmark:labels[k]
const series=r=>r.control?[1,2,6,3]:[1,3]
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
export function titleView(p){
  const warn=p.basis==='revised'||p.pool==='hk',scope=switcher(p)
  const mode=p.pool==='hk'?'按公告日 · 探索回看':pick('basis','财报时点',bases,p.basis)
  return pageTitle('多因子选股',`${scope}<span class="mix-basis ${warn?'caution':''}">${icon(warn?'info':'shield',14)}${mode}</span>${scope?'':'月末选股 · 次日开盘调仓'}`,
    button('page','strategies',icon('left',14)+'策略库','subtle')+
    act('source','',icon('database',15)+'数据与口径','btn')+
    (p.start?act('adjust','test',icon('calendar',15)+date(p.start)+' — '+date(p.end),'btn','区间、持仓与交易费用'):''))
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
    </section>`
}
export function warnings(p,result,ignored){
  const first=result.periods[0]?.date,s=result.summary,a=[]
  if(result.basis==='revised')a.push('部分报表可能经过事后修订，排名与收益只供探索，不能当作当时可交易的结果。')
  if(result.basis==='lagged')a.push('所有财报统一滞后四季，仍核验公告与更新日。估值使用选股日市值和一年前同期的财报，区别于当期估值。')
  if(result.region==='hk')a.push('港股按已匹配的公告日回看，可能含后续修订。历史名单和每手股数不完整，结果仅供探索。')
  if(!result.marks&&result.stale?.length)a.push('期末有 '+result.stale.length+' 只缺少当日成交，沿用最后可得价格。')
  if(!result.fixed&&!result.region)a.push((p.pool==='custom'?'自选只纳入样本内的 A 股，另有 '+ignored+' 只未覆盖。':'')+'按当前成分回看，存在选样与幸存者偏差。')
  if(s&&result.first!==first)a.push(result.region?
    '早期信号未达到要求，首个有效选股日为 '+date(result.first)+'，此前保持现金。':
    '早期样本不足，净值从 '+date(result.first)+' 起算，可执行信号共 '+result.effective+' 期。')
  return a.length?hint(a.join(' '),true):''
}
const kpi=(label,value,info='')=>`<div${info?' title="'+esc(info)+'"':''}><small>${label}</small><strong>${value}</strong></div>`
// Group identical stale marks across portfolios. Include the source date in exported results.
export function valuationNotes(r){
  const affected=new Map(),list=[]
  const which=key=>key==='stress'?'加滑点':labels[key]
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
  return list
}
function markView(r){
  const notes=valuationNotes(r).map(esc)
  if(!notes.length)return ''
  return notes.length===1?`<aside class="mix-pricing">${notes[0]}</aside>`:
    `<details class="mix-pricing"><summary>期末估值与待收款 · ${notes.length} 条</summary>${notes.join('<br>')}</details>`
}
function summaryView(r,hidden){
  const s=r.summary,checks={1:s,2:r.control,6:r.fundamental,3:s.benchmark}
  const base=r.control||s.benchmark,delta=(s.total-base.total)*100
  const months=r.periods.filter(x=>x.next).length
  return `<div class="mix-kpis">
    ${kpi('累计净收益',colored(s.total),'扣除交易费用和滑点，期末持仓按收盘计价')}
    ${kpi('年化收益',pct(s.annual),'短区间年化结果可能偏离长期表现')}
    ${kpi('最大回撤',pct(s.drawdown))}
    ${kpi('相对'+(r.control?'仅量价':label(r,3)),`<span class="${tone(delta)}">${signed(delta)}<em> 个百分点</em></span>`,'同区间累计收益之差')}
    ${kpi('有效调仓',r.effective+'<em> / '+months+' 期</em>','满足覆盖要求且有下一交易日的月末次数 / 区间内可执行月末次数')}
    ${kpi('平均仓位',pct(s.exposure,1,false))}</div>
    <div class="mix-comparison">
      <div><div class="mix-subhead">${head(date(s.start)+' — '+date(s.end),'组合走势')}<small>累计收益</small>${act('curve','',icon('export',14),'subtle','导出每日净值 CSV')}</div><div class="plot" id="mixChart"></div></div>
      <div class="mix-legend"><div><span>同区间对照</span><span>累计收益</span><span>最大回撤</span></div>
        ${series(r).map(k=>`<div>${k===1?'<b><i style="--ink:var(--blue)"></i>'+label(r,k)+'</b>':
          `<button type="button" data-mix="legend" data-key="${k}" aria-pressed="${!hidden.has(k)}" title="显示或隐藏曲线"><i style="--ink:var(--${palette[k]})"></i>${label(r,k)}</button>`}
          ${colored(checks[k].total)}<span>${pct(checks[k].drawdown)}</span></div>`).join('')}
        <p>${r.control?'策略共用同一批候选股、持仓数和费用。':'同时选择量价和财务或估值因子，可分组对照。'}${label(r,3)}为价格指数。</p>
        ${markView(r)}
      </div>
    </div>`
}
export function resultView(r,hidden){
  if(r.preview)return `<div class="panel mix-progress" role="status"><i class="spinner"></i> 已生成 ${date(r.snapshot.date)} 排名，正在计算逐月回测和收益对照…</div>`
  if(r.summary)return `<section class="panel mix-results">${summaryView(r,hidden)}</section>`
  const peak=Math.max(0,...r.periods.map(x=>x.n))
  const reason=r.periods.some(x=>x.flat)?'因子分数相同或方向互相抵消，未能区分股票。请调整因子或权重。':(!r.periods.length||r.periods.some(x=>x.valid&&!x.next))?'区间内没有可执行的调仓日，请扩大日期范围。':
    `月末最多 ${peak} 只资料齐全，未达到持仓或覆盖要求。可在「未参评」中查看原因，或调整因子。`
  return `<section class="panel mix-results mix-empty">${icon('info',22)}<div><h3>本期未生成收益曲线</h3><p>${reason}</p></div></section>`
}
export function chart(el,w,h,r,hidden){
  const a=r.curve,keys=series(r).filter(k=>!hidden.has(k))
  const L=52,R=w-9,T=13,B=h-24,x=i=>L+pos(i,a.length)*(R-L)
  const v=a.flatMap(row=>keys.map(k=>row[k]-1))
  const {list,hi,lo,step}=ticks(Math.min(-.0001,...v),Math.max(.0001,...v),4)
  const y=n=>T+(hi-n)/(hi-lo)*(B-T),colors=k=>'var(--'+palette[k]+')'
  let svg='<defs>'+shade('mixShading','var(--blue)',.16)+'</defs>'
  for(const t of list)svg+=line(L,y(t),R,y(t),Math.abs(t)<step/2?dash:grid)+txt(L-8,y(t)+4,num(100*t,step>=.01&&Number.isInteger(+(100*step).toFixed(6))?0:step<.001?2:1)+'%','end')
  for(const k of [...keys].reverse()){
    const d=poly(a,x,b=>y(b[k]-1))
    if(k===1)svg+=area(d+'L'+R+' '+B+' L'+L+' '+B+'Z','url(#mixShading)')
    svg+=path(d,colors(k),k===1?2.1:1.45,k===3?'stroke-dasharray="5 4"':'')
  }
  svg+=dateTicks(a,x,h-4,R-L,0,d=>date(d).slice(2))
  return plot(el,w,h,svg,{left:L,right:R,count:a.length,keyAt:i=>a[i][0],desc:'组合与基准累计收益率',
    cursor:i=>({x:x(i),svg:line(x(i),T,x(i),B,dash)+keys.map(k=>dot(x(i),y(a[i][k]-1),3.5,colors(k))).join(''),
      html:`<b>${date(a[i][0])}</b>${keys.map(k=>`<div>${label(r,k)}<strong>${pct(a[i][k]-1)}</strong></div>`).join('')}
        <div>组合回撤<strong>${pct(a[i][4])}</strong></div><div>仓位<strong>${pct(a[i][5],1,false)}</strong></div>`})})
}

const search=val=>`<label class="search">${icon('search',15)}<input type="search" value="${esc(val)}" placeholder="名称或代码" aria-label="按名称或代码筛选" autocomplete="off" data-mix-search></label>`
const lookup=(k,q)=>(name(k)+' '+k).toLowerCase().includes(q.toLowerCase().trim())
const stock=k=>`<b>${esc(name(k))}</b> <small>${esc(k)}</small>`
const ic=v=>v==null?'—':signed(v,3)
const reasonText=x=>Object.entries(x.reasons).sort((a,b)=>b[1]-a[1]).map(([reason,n])=>esc(reason)+' '+n+' 只').join('、')
export function tools(r,t,s,filter,query){
  const i=r.dates.indexOf(s.date)
  let right=''
  if(t==='rank')right=`${search(query)}
    ${pick('filter','参评状态',{all:'全部 '+s.total,...(r.region?{ranked:'已参评 '+s.rows.length}:{}),chosen:'入选 '+s.rows.filter(x=>x.picked).length,missing:'未参评 '+s.excluded.length,...(r.region?{mine:'我的自选'}:{})},filter)}
    <span class="mix-days">${act('day',r.dates[i-1],icon('left',15),'iconbtn','上期',!i)}
    ${pick('day','选股日期',Object.fromEntries([...r.dates].reverse().map(d=>[d,date(d)])),s.date)}
    ${act('day',r.dates[i+1],icon('right',15),'iconbtn','下期',i===r.dates.length-1)}</span>`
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
function monthly(r){
  return r.periods.map((x,i)=>{
    const prev=r.periods[i-1]?.codes||[]
    return {...x,added:changes(x.codes,prev),left:changes(prev,x.codes)}
  }).reverse()
}
const names=a=>a.map(k=>name(k)).join('、')
function monthsView(r){
  if(!r.periods.length)return empty('区间内没有已确认的月末')
  const rows=monthly(r)
  return `<div class="mix-description"><b>月末目标名单</b><span>变动与上期目标相比，实际成交见交易清单</span></div>`+
    table(['月末选股日','下次开盘','参评 / 最低','含修订','调入 / 调出','目标持仓','20 日 Rank IC'],rows.map(x=>
      `<tr class="mix-click" data-mix="month" data-key="${x.date}"><td>${act('month',x.date,date(x.date),'link')}</td>
      <td>${date(x.next)}</td><td title="${esc(reasonText(x))}" class="${!x.valid?'warntext':''}">${x.n} / ${x.required}</td><td>${x.adjusted||'—'}</td>
      <td title="${esc('调入 '+(names(x.added)||'无')+' · 调出 '+(names(x.left)||'无'))}">${x.added.length} / ${x.left.length}</td>
      <td class="mix-wrap">${x.valid?x.codes.map(k=>`<span class="${x.added.includes(k)?'mix-in':''}">${esc(name(k))}</span>`).join(' '):'<span class="warntext">'+(x.flat?'得分相同':'覆盖不足')+' · 目标空仓</span>'}</td>
      <td>${ic(x.ic)} ${icon('right',13)}</td></tr>`).join(''),'mix-table')
}
function tradeRows(r,filter,query){
  if(filter==='log')return [...(r.log||[])].reverse().filter(x=>lookup(x[1],query))
  const rows=[...filter==='exits'?[]:r.open||[],...filter==='open'?[]:r.trades||[]]
  return rows.filter(x=>lookup(x.code,query)).sort((a,b)=>b.entry.localeCompare(a.entry)||a.rank-b.rank)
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
    `<tr><td>${stock(x.code)}</td><td>${act('month',x.signal,date(x.signal),'link')}</td>
    <td>${date(x.entry)}</td><td>${num(x.entryPrice,r.region==='hk'?3:2)}</td><td>${date(x.exit||x.asof)}</td>
    <td>${num(x.price,r.region==='hk'?3:2)}</td><td>${num(x.fees)}</td><td class="${tone(x.pnl)}">${signed(x.pnl)}</td>
    <td>${colored(x.ret)}</td><td>${esc(x.reason)}</td></tr>`).join(''),'mix-table')
}
function effectView(r,p){
  const b=r.diagnostics.blend,s=r.summary
  const diagnostics=b.months?table(['因子','有效月数','平均 Rank IC','IC 为正占比','前 20%','后 20%','首尾组差'],
    Object.entries(r.diagnostics).map(([k,m])=>`<tr><td><b>${k==='blend'?'组合得分':esc(metricsFor(r)[k].name)}</b></td>
      <td>${m.months}</td><td>${ic(m.ic)}</td><td>${pct(m.win,1,false)}</td><td>${pct(m.groups[0])}</td>
      <td>${pct(m.groups[4])}</td><td>${colored(m.spread)}</td></tr>`).join(''),'mix-table'):
    hint('没有满足条件的月份。每月需至少 20 只可计价股票、5 组有效观察和完整的后续 20 个交易日。')
  return `<div class="mix-description"><b>排序能否区分之后的收益</b><span>同一批参评股 · 次日开盘至之后第 20 个交易日开盘 · 复权毛收益</span></div>
    ${diagnostics}
    <p class="mix-note">Rank IC 衡量得分与后续收益排名的相关性。只统计两个端点均可交易的样本，窗口可能重叠。首尾组差未扣费，不能视为组合回报。</p>`+
    (!s?'':`<div class="mix-description"><b>分年净收益</b><span>首尾年按区间内实际日期计算</span></div>
      ${table(['年份',...series(r).map(i=>label(r,i))],r.years.map(([y,n,c,b,f])=>`<tr><td>${y}</td>${series(r).map(i=>'<td>'+colored(({1:n,2:c,6:f,3:b})[i])+'</td>').join('')}</tr>`).join(''),'mix-table')}
      <div class="mix-stress">${kpi('单边滑点升至 '+Math.min(100,p.slip+10)+' bp 后收益',colored(r.stress.total))}
        ${kpi('压力情形最大回撤',pct(r.stress.drawdown))}
        ${kpi('原组合夏普比率',num(s.sharpe))}
        ${kpi('单股最高仓位',pct(s.peakWeight?.weight,1,false),s.peakWeight?name(s.peakWeight.code)+' · '+date(s.peakWeight.date):'')}
      </div>`)
}
export function tabView(r,p,t,s,filter,query){
  if(t==='rank')return rankView(r,s,filter,query)
  if(t==='months')return monthsView(r)
  if(t==='trades')return tradeView(r,filter,query)
  return effectView(r,p)
}

export function rankHistory(periods,code,cutoff){
  return periods.filter(x=>x.date<=cutoff).slice(-12).map(x=>({
    date:x.date,rank:x.ranking.indexOf(code)+1,n:x.n,valid:x.valid,picked:x.codes.includes(code)
  }))
}
function historyView(r,s,k){
  const past=rankHistory(r.periods,k,s.date)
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
    <span>公告 ${date(x.notice)}　<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" class="link">披露易原文 ${icon('arrow',12)}</a></span></div>`:`<div class="mix-report"><b>${x.kind==='balance'?'资产负债表':'财务指标'} · ${date(x.end)}</b>
    <span>公告 ${date(x.notice)}　更新 ${date(x.updated)}${x.seen?'　记录 '+date(x.seen):''}</span>
    ${x.later?'<small class="warntext">该版本在选股日尚不可核验</small>':''}</div>`).join('')
  const why=row.reason?'未参评 · '+esc(row.reason):s.flat?'得分相同，未生成目标持仓':!s.valid?'完整样本不足，未生成目标持仓':
    (row.picked?(s.review?'进入月末名单':'进入收盘试算名单'):'综合排名未进入目标持仓')
  return `<div class="mix-drawer" data-mix-code="${esc(row.code)}">
    <div class="mix-line">${kpi('综合得分',num(row.score,1))}${kpi('综合名次',row.rank?'第 '+row.rank+' 名':'—')}
      ${kpi('仅量价名次',row.priceRank?'第 '+row.priceRank+' 名':'—')}</div>
    ${hint(why,!!row.reason)}${historyView(r,s,row.code)}
    <section><h3>得分拆解</h3>${table(['因子','原始值','权重','得分','贡献'],contributions)}
      <p>箭头表示偏好的方向。按同期完整样本计算 0 至 100 分的百分位，加权相加。小数显示有舍入。</p></section>
    <section><h3>数据依据</h3><p>${date(s.date)} 收盘 ${num(row.price,r.region==='hk'?3:2)} ${currency(r)}${row.cap?' · 总市值 '+cash(row.cap)+'元':''}</p>
      ${r.region?`<p>${esc(row.board||'')}${row.industry?' · '+esc(row.industry):''}${r.region==='hk'&&row.unit?' · 每手 '+num(row.unit,0)+' 股':''}
        ${row.meanAmount?' · 20 日日均成交'+(r.region==='hk'?'估算':'')+' '+cash(row.meanAmount*10000)+currency(r):''}</p>`:''}
      ${row.shares?`<p>股本生效 ${date(row.shares.date)}，公告 ${date(row.shares.notice)}，按未复权收盘价计算。</p>`:''}
      ${ingredients(row)}${fiscal}</section>
    <div class="mix-links"><a class="btn" href="#live/quote/${row.code}/day">查看行情 ${icon('arrow',15)}</a>
    ${!r.region||Object.hasOwn(S.info.symbols||{},row.code)&&row.code.length===6?`<a class="btn primary" href="#replay/${row.code}/${s.date}">当日复盘 ${icon('calendar',15)}</a>`:''}</div>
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
      <div class="mix-basis-control"><label>财报口径<select name="basis">${opts(p.pool==='hk'?{disclosed:'按公告日 · 探索回看'}:bases,p.basis)}</select></label>${act('equal','','等权分配')}</div>
      <div id="mixAdvice"></div>
      <div class="mix-weight-summary"></div>
      <div class="mix-tabs">${Object.keys(groups).map((g,i)=>act('group',g,g,i?'':'active')).join('')}</div>
      ${list}
    </div>
    <div id="mixTest" ${!test?'hidden':''}>
      <section><h3>回测区间</h3><div class="mix-fields">${fieldDate('起始日期','start')}${fieldDate('结束日期','end')}</div>
        <div class="mix-links">${act('range','1','近一年')}${scope?'':act('range','3','近三年')}${act('range','all','全部历史')}</div></section>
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
        <p>${p.pool==='hk'?'按该股每手股数买入，另计双边印花税、交易、监管与结算费用。':'另计过户费、卖出印花税。'}月末收盘排序，次日开盘按交易规则撮合。保留的股票不重置为等权。</p>
      </section>
    </div>
    <div class="drawer-foot">${act('reset','','恢复默认','subtle')}<button type="submit" class="btn primary">应用并回测 ${icon('arrow',15)}</button></div>
  </form>`
}

export function advice(basis,weights){
  if(!Object.keys(weights).length)return hint('至少选择一个因子。',true)
  if(weights.relvol&&weights.quietvol)return hint('放量和缩量取值相同、方向相反，同时选择会抵消。',true)
  if(basis==='disclosed')return hint('财务指标在匹配的业绩公告次日起才可用，可能含后续修订。PE 和 PB 按交易日匹配。')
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
  const context=[r.pool+(r.fixed||r.region?'':'（按当前成分回看）'),r.basis==='disclosed'?'按公告日（可能含修订）':bases[r.basis],r.fetched,p.start,p.end,p.slots,p.coverage,p.capital,p.commission,p.minimum,p.slip,
    keys.map(k=>m[k].name+' '+r.weights[k]).join(' / ')]
  if(r.region){
    meta.push('币种','日均成交门槛（万）','历史范围','期末估值与待收款')
    context.push(currency(r),r.liquidity,r.region==='hk'?'公告日期匹配，股数与历史成分可能不全':'按历史月末估值名单重建',valuationNotes(r).join(' '))
  }
  const attach=(fields,rows)=>[[...fields,...meta],...rows.map(x=>[...x,...context])]
  if(t==='curve')return attach(['日期',...series(r).map(k=>label(r,k)+'净值'),'组合回撤','仓位'],
    r.curve.map(x=>[x[0],...series(r).map(k=>x[k]),x[4],x[5]]))
  if(t==='rank')return attach(['日期','截面','代码','名称','状态','名次','得分','仅量价名次','未复权收盘价','总市值（元）',
    ...keys.flatMap(k=>[m[k].name+'原始值（比例为小数）',m[k].name+'得分',m[k].name+'缺项原因']),'财报（报告期/公告/更新/记录）','报表原值（金额为元）','滚动十二个月（元）',
    ...(r.region?['板块','当前行业','每手股数或基准交易单位',r.region==='hk'?'日均成交估算（万港元）':'日均成交（万元）','披露易链接']:[])],
    rankRows(s,filter,query).map(x=>[s.date,s.review?'月末':'收盘试算',x.code,name(x.code),lineOf(x,s),x.rank,x.score,x.priceRank,x.price,x.cap,
      ...keys.flatMap(k=>[x.raw[k],x.points[k],x.missing[k]]),x.sources.map(v=>[v.kind==='hk'?v.period:v.kind==='balance'?'资产负债表':'财务指标',v.end,v.notice,v.updated,v.seen].join('/')).join(' '),
      x.sources.map(v=>Object.entries(v.values||{}).map(([k,n])=>v.end+' '+fields[k]+' '+n+(['roe','margin','gross'].includes(k)?'%':'')).join(' ')).join(' '),
      Object.entries(x.ttm||{}).map(([k,n])=>fields[k]+' '+n).join(' '),
      ...(r.region?[x.board,x.industry,x.unit,x.meanAmount,x.sources.map(v=>v.url).filter(Boolean).join(' ')]:[])]))
  if(t==='months')return attach(['月末','执行日','参评','最低','含修订','达到要求','目标','调入','调出','仅量价目标','20日 Rank IC'],
    monthly(r).map(x=>[x.date,x.next,x.n,x.required,x.adjusted,x.valid?'是':'否',x.codes.join(' '),x.added.join(' '),x.left.join(' '),(x.control||[]).join(' '),x.ic]))
  if(t==='trades'){
    const rows=tradeRows(r,filter,query)
    if(filter==='log')return attach(['日期','代码','事件','说明','选股日'],rows)
    return attach(['代码','名称','选股日','名次','得分','买入日','买入价','初始股数','退出日','计价日','成交或估值价','费用','净盈亏','收益率','说明'],
      rows.map(x=>[x.code,name(x.code),x.signal,x.rank,x.score,x.entry,x.entryPrice,x.units,x.exit,x.asof,x.price,x.fees,x.pnl,x.ret,x.reason]))
  }
  return attach(['因子','有效月数','平均 Rank IC','IC 为正占比','前 20%','后 20%','首尾组差','净值起点','组合净收益','最大回撤','仅量价收益','仅估值与财务收益',label(r,3)+'收益','加滑点后收益'],
    Object.entries(r.diagnostics).map(([k,x])=>[k==='blend'?'组合得分':m[k].name,x.months,x.ic,x.win,x.groups[0],x.groups[4],x.spread,r.summary?.start,
      r.summary?.total,r.summary?.drawdown,r.control?.total,r.fundamental?.total,r.summary?.benchmark.total,r.stress?.total]))
}
