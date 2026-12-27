import {S,benchmarkGap,category,categories,isFactor,factorMetric,frequency,$,$$,api,button,cash,codeButton,css,date,empty,esc,filtered,icon,loading,main,name,
  notify,num,opts,pageTitle,paginate,pct,row,search,segment,signed,table,tag,ticker,tone} from './ui.js'
import {portfolioNote,researchLink} from './diagnostics.js'
import {performanceChart,watchPlot} from './charts.js'

function kpi(label,value,hint,style=''){
  return `<div class="kpi"><span>${label}</span><strong class="${style}">${value}</strong><small>${hint}</small></div>`
}
function headline(){
  const d=S.data.summary,p=S.params
  const period=button('settings','date',icon('calendar')+date(d.start)+'<em>–</em>'+date(d.end)+icon('down',14),'btn datebtn')
  const top=period+button('planSave','',icon('bookmark')+'<span>保存</span>','btn export','保存策略')+button('export','',icon('download')+'<span>导出</span>','btn export','导出回测数据')+
      button('settings','',icon('sliders')+'<span>调整参数</span>','btn primary','调整参数')
  const group=categories[category(p.model)].name
  const spread=!S.info.mobile&&benchmarkGap(d.excess)
  const trail=`<span>${group}</span><em>·</em><span>${isFactor(p.model)?frequency(p.model)+'调仓':S.info.filters[p.filters]}</span><em>·</em><span>${S.info.scopes[p.scope]}</span>${spread?'<em>·</em><span class="return-gap">全期收益'+spread+'</span>':''}`
  return pageTitle(button('switchLab','',S.info.models[p.model]+icon('down',18),'title-switch','选择策略')+tag('历史模拟','soft')+researchLink('test'),trail,top)
}
function equity(){
  const s=S.data.summary,b=s.benchmark
  return `<section class="panel equity">
    <div class="kpis">
      ${kpi('累计收益',pct(s.total),'沪深 300　'+pct(b.total),tone(s.total))}
      ${kpi('年化收益',pct(s.annual),S.info.mobile?'累计超额 '+signed(s.excess*100,2)+' pp':'沪深 300　'+pct(b.annual),tone(s.annual))}
      ${kpi('最大回撤',pct(s.drawdown),date(s.trough)+' 触底')}
      ${kpi('平仓胜率',pct(s.win,1,false),num(s.trades,0)+' 笔已平仓')}
      ${kpi('夏普比率',num(s.sharpe),'日收益年化')}
    </div>
    <div class="plot-header"><h2>累计收益走势</h2><div class="legend" id="legend"></div>
    <div id="zoom"></div></div>
    <div class="plot" id="equity"></div>
    <div id="windowNote" class="window-note" hidden></div>
  </section>`
}
function factorFacts(){
  const p=S.params,s=S.data.summary,k=s.counts,w=s.peakWeight
  const last=s.reviews.at(-1)
  const signal=last?'最近评估 '+date(last):'区间内无调仓日'
  return `<aside class="panel funnel"><div class="section-top"><h2>调仓与风险</h2>
    ${button('tab','scan','查看排名 '+icon('arrow',14),'link')}</div>
    <div class="factor-info"><div class="facts">
    ${row(frequency(p.model)+'评估',k.reviews+' 次')+row('目标持仓',p.slots+' 只')+row('实际建仓',k.entries+' 次')+
      row('延续持有',k.retained+' 次')+row('买单取消',k.skipped+' 次')+row('平均仓位',pct(s.exposure,1,false))}
    </div>
    <div class="insight">${icon('info',15)}<div>${w.code?'最大单股占比 <b>'+pct(w.weight,2,false)+'</b><br>'+esc(name(w.code))+' · '+date(w.date):'当前区间未建仓'}<br>${signal}</div></div>
    <div class="facts">${row('初始资金',cash(p.capital)+'元')+row('费用与滑点',cash(s.charges)+'元')}</div></div>
    ${button('tab','compare','持仓数与滑点对照 '+icon('right',14),'subtle')}</aside>`
}
function funnel(){
  if(isFactor(S.params.model))return factorFacts()
  const p=S.params,s=S.data.summary,k=s.counts,l=S.data.layers
  const activity=p.filters==='all'||p.filters==='ga'
  const flow=p.filters==='all'||p.filters==='gf'
  const stages=[['G 信号',l.g,'',true],['活跃度 ≥ '+p.activity,l.ga,'',activity],
    [S.info.flows[p.flow]+' > '+p.floor,activity?l.all:l.gf,'',flow],
    ['实际建仓',k.entries,'',true]]
  let last=l.g
  const steps=stages.map(([text,n,_,enabled],i)=>{
    const sub=!enabled?'已关闭':i===0?'':last===n?'无变化':'−'+num(last-n,0)
    if(enabled)last=n
    return `<div class="stage ${!enabled?'disabled':''}"><div><span>${text}</span><small>${sub}</small><strong>${enabled?num(n,0):'—'}</strong></div>
      <div class="track"><i style="width:${enabled?n/Math.max(1,l.g)*100:0}%"></i></div></div>`
  }).join('')
  const count=(activity?l.ga:l.g)-(activity?l.all:l.gf)
  const note=flow?(count===0?'资金条件没有减少候选信号。':'资金条件额外筛去 '+num(count,0)+' 次信号。'):'本次未启用资金过滤。'
  return `<aside class="panel funnel"><div class="section-top"><h2>信号筛选</h2>
   ${button('tab','compare','对照实验 '+icon('arrow',15),'link')}</div>
   <div class="stages">${steps}</div>
   <div class="insight">${icon('info',15)}<div>${note}<br>${num(k.capacity,0)} 次超出仓位，${k.skipped} 笔买单取消。</div></div>
   <div class="facts">${row('初始资金',cash(p.capital)+'元')+row('持仓上限',p.slots+' 只 · 等额预算')+
      row('退出规则',p.hold?'S 信号或 '+p.hold+' 日':'仅 S 信号')+row('费用与滑点合计',cash(s.charges)+'元')}</div>
   ${button('about','','查看计算方法 '+icon('right',14),'subtle')}</aside>`
}
export function renderTest(){
  const tabs={trades:'成交明细',open:'期末持仓',returns:'分期表现',compare:'对照实验',event:'信号研究',scan:'选股回放',log:'执行日志'}
  if(isFactor(S.params.model)){
    delete tabs.event
    tabs.scan='调仓排名'
    if(S.tab==='event')S.tab='trades'
  }
  main().innerHTML=headline()+portfolioNote(S.data)+`<div class="grid testgrid">${equity()}${funnel()}</div>
    <section class="panel lower" id="details"><div class="tabstrip">
    ${Object.entries(tabs).map(([key,title])=>button('tab',key,title+(key==='trades'||key==='open'?' <small>'+S.data[key].length+'</small>':''),key===S.tab?'active':'')).join('')}
    </div><div id="tabbody"></div></section>`
  redrawEquity()
  renderTab()
}
export function redrawEquity(){
  S.stopPlot?.()
  if(!$('#equity'))return
  const keys={nav:['本策略','--blue'],bench:['沪深 300','--gold'],equal:['同池等权','--pool']}
  const last=S.data.curve.at(-1)
  const totals={nav:last[1]-1,bench:last[2]-1,equal:S.data.equal.at(-1)-1}
  css($('#legend'),Object.entries(keys).map(([k,[t,c]])=>`<button class="${S.shown[k]?'':'off'}" data-a="legend" data-v="${k}" aria-pressed="${S.shown[k]}">
     <i style="background:var(${c})"></i>${t}${S.info.mobile||!S.shown[k]?'':' <b class="legend-value">'+pct(totals[k])+'</b>'}</button>`).join(''))
  const n=S.data.curve.length
  css($('#zoom'),segment('zoom',{'0':'全部',...n>242?{'242':'近一年'}:{},...n>61?{'61':'近三月'}:{}},S.zoom))
  const from=S.zoom?Math.max(0,n-S.zoom):0
  const note=$('#windowNote')
  note.hidden=!from
  if(from)note.textContent=`显示 ${date(S.data.curve[from][0])} – ${date(last[0])} · 仅缩放横轴，收益和回撤仍从回测起点计算`
  S.stopPlot=watchPlot($('#equity'),(el,w,h)=>performanceChart(el,w,h,S.data,S.shown,from))
}
function tradeRows(open){
  const result=(open?S.data.open:S.data.trades).filter(t=>filtered(t.code)&&(
     !S.filter||(S.filter==='win'&&t.pnl>0)||(S.filter==='loss'&&t.pnl<0)||t.reason===S.filter))
  const k=open&&S.sort==='exit'?'entry':S.sort
  return result.slice().sort((a,b)=>(S.ascending?1:-1)*(typeof a[k]==='string'?a[k].localeCompare(b[k]):a[k]-b[k]))
}
function orders(open){
  const data=tradeRows(open)
  const {slice,footer}=paginate(data,10)
  const sort=(k,label)=>button('sort',k,label+icon(S.sort===k?'down':'sort',12),S.sort===k?'active-sort '+(S.ascending?'asc':''):'sort')
  const columns=['股票','信号日',sort('entry','建仓日'),'开盘买价',open?'估值日':sort('exit','退出日'),open?'收盘估值':'开盘卖价',sort('days','持有'),sort('ret','收益率'),sort('pnl','盈亏额'),'状态','']
  const body=slice.map(t=>`<tr data-a="trade" data-v="${open?'open':'trades'}:${(open?S.data.open:S.data.trades).indexOf(t)}" class="clickable">
    <td>${button('trade',(open?'open':'trades')+':'+(open?S.data.open:S.data.trades).indexOf(t),ticker(t.code),'stock-btn')}</td>
    <td>${date(t.signal)}</td><td>${date(t.entry)}</td><td>${num(t.entryPrice)}</td>
    <td>${date(t.asof)}</td><td>${num(t.price)}</td><td>${t.days} 日</td>
    <td class="${tone(t.ret)}"><b>${pct(t.ret)}</b></td><td class="${tone(t.pnl)}">${signed(t.pnl)}</td>
    <td>${tag(open?(t.due?'待退出':'持有中'):t.reason)}</td><td>${icon('right',15)}</td></tr>`).join('')
  return data.length?table(columns,body,'ledger')+footer:empty('当前条件下没有交易')
}
function periodReturns(){
  const s=S.data.summary
  const stats=table(['区间','策略','沪深 300',S.info.mobile?'算术超额':'收益差（百分点）'],
    S.data.yearly.map(([y,p,b])=>`<tr><td>${y} 年</td><td class="${tone(p)}">${pct(p)}</td>
    <td>${pct(b)}</td><td>${signed((p-b)*100)}${S.info.mobile?' pp':''}</td></tr>`).join(''))
  const heat=table(['年 / 月',...Array.from({length:12},(_,i)=>(i+1)+' 月'),'年度'],
    S.data.yearly.map(([y,p])=>`<tr><td>${y}</td>${Array.from({length:12},(_,i)=>{
      const m=S.data.monthly.find(r=>r[0]===y+'-'+String(i+1).padStart(2,'0'))
      return m?`<td class="${tone(m[1])}" style="background:color-mix(in srgb, currentColor ${Math.min(26,Math.abs(m[1])*105+4)}%,transparent)">${pct(m[1],1)}</td>`:'<td>—</td>'
    }).join('')}<td><b>${pct(p,1)}</b></td></tr>`).join(''),'heat')
  return `<div class="tabintro">按自然月与自然年计算。首尾区间可能不满整月或整年。红色为正，绿色为负。</div>${heat}
   <div class="twocol"><div>${stats}</div><div class="facts">
    ${row('区间 · 交易日',s.sessions+' 日')+row('期末权益',num(s.net)+' 元')+row('已实现盈亏',signed(s.realized)+' 元')+row('持仓浮动盈亏',signed(s.floating)+' 元')+row('平均仓位',pct(s.exposure,1,false))+row('同池等权持有 · 毛收益',pct(s.equal.total))+row('回撤峰值 → 谷底',date(s.peak)+' → '+date(s.trough))}
   </div></div>`
}
function compareRows(){
  if(!S.compare)return loading('正在按相同费用和成交规则计算对照…')
  const factor=isFactor(S.params.model)
  const group=factor&&S.scenario==='filters'?'models':S.scenario
  const tips={filters:'逐项开关过滤条件，比较加入每个指标后的变化。',models:'仅切换 G / S 模型，保留其他设置。',stress:'每行只替换所列条件。滑点改变手数时，后续交易也会变化。',split:'以 2025 年为界，两段均从空仓起算。模型使用了 2026 年图例，后段仅作分期诊断。'}
  const labels=factor?{models:'因子对比',stress:'敏感性',split:'分段重跑'}:{filters:'指标组合',models:'G / S 模型',stress:'敏感性',split:'分段重跑'}
  if(factor){
    tips.models='同一股票池与交易成本，按各因子的调仓频率运行。'
    tips.split='以 2025 年为界。每段从空仓起算，分段表现不能直接连乘。'
  }
  const rows=S.compare.variants.map((r,i)=>r.group!==group?'':`<tr class="${r.selected?'highlight':''}">
    <td><b>${r.label}</b> ${r.selected?tag('当前','soft'):''}</td>${group==='split'?'<td>'+date(r.start)+' – '+date(r.end)+'</td>':''}
    <td class="${tone(r.total)}">${pct(r.total)}</td><td>${pct(r.annual)}</td>
    <td>${pct(r.drawdown)}</td><td>${num(r.sharpe)}</td><td>${pct(r.win,1,false)}</td><td>${r.trades}</td>
    <td>${r.selected?'—':button('applyVariant',i,'载入 '+icon('right',13),'link')}</td></tr>`).join('')
  return `<div class="tabintro">${segment('scenario',labels,group)}<span>${tips[group]}</span></div>`+
    table(['方案',...(group==='split'?['起止日期']:[]),'累计收益','年化收益','最大回撤','夏普','胜率','平仓笔数',''],rows)
}
function eventRows(){
  if(!S.compare)return loading('正在计算所有候选信号的后续表现…')
  const rows=S.compare.events.map(r=>`<tr><td>${r.days} 日</td><td>${num(r.n,0)}</td><td class="${tone(r.avg)}">${pct(r.avg,3)}</td>
    <td>${pct(r.median,3)}</td><td>${pct(r.positive,1,false)}</td><td>${r.unpriced}</td></tr>`).join('')
  return `<div class="tabintro">逐个信号测算次日开盘买入、固定交易日后开盘卖出的净收益。忽略仓位上限、整手与 S 信号。事件可重叠，不能累乘。剔除未到期或无法按时成交的样本。</div>`+
    table(['持有期','可计算事件','平均收益','收益中位数','正收益比例','到期无法成交'],rows)
}
async function scan(){
  const day=S.scanDate||S.data.summary.end
  const params=S.params
  if(!$('#scanBody'))return
  css($('#scanBody'),loading('正在按日期重建候选…'))
  try{
    const result=await api('scan',{settings:params,day})
    if(!$('#scanBody')||S.params!==params||$('#scanDate').value!==day)return
    S.scan=result
    if(isFactor(params.model)){
      const rows=result.rows.map(r=>`<tr data-a="stock" data-v="${r.code}:${result.date}" class="clickable">
        <td>${codeButton(r.code,result.date)}</td><td>${r.rank}</td>
        <td>${pct(r.score,2,['momentum','reversal'].includes(params.model))}</td>
        <td>${num(r.close)}</td><td class="${tone(r.change)}">${signed(r.change)}%</td>
        <td>${cash(r.amount*10000)}</td><td>${tag(r.passed?'入选':'未入选',r.passed?'soft':'')}</td></tr>`).join('')
      const note='最近评估 '+date(result.date)+' · '+result.count+' 只入选。排名在收盘后确定，实际成交受次日开盘与可用资金约束。'
      css($('#scanBody'),rows?'<div class="tabintro">'+note+'</div>'+table(['股票','排名',factorMetric(params.model),'收盘','涨跌','成交额','名单'],rows):empty('所选日期之前还没有符合条件的调仓记录'))
      return
    }
    const rows=result.rows.map(r=>`<tr data-a="stock" data-v="${r.code}:${result.date}" class="clickable">
    <td>${codeButton(r.code,result.date)}</td><td>${date(r.anchor)}</td><td>${num(r.close)}</td><td class="${tone(r.change)}">${signed(r.change)}%</td><td>${cash(r.amount*10000)}</td><td>${num(r.activity)}</td><td>${signed(r.flow)}</td><td>${tag(r.passed?'满足':'未通过',r.passed?'soft':'')}</td></tr>`).join('')
    css($('#scanBody'),`<div class="tabintro">${date(result.date)} 盘后 · ${result.count} 只满足筛选条件。列表包含当日 G 和区间内首次达标的股票，未应用仓位与成交限制。</div>`+
      (rows?table(['股票','G 日期','收盘','涨跌','成交额','活跃度','资金估计','筛选'],rows):empty('当日没有符合显示范围的信号')))
  }catch(e){css($('#scanBody'),empty(e.message))}
}
function eventsLog(){
  const data=S.data.log.slice().reverse()
  const {slice,footer}=paginate(data,12)
  const r=slice.map(([d,k,action,why,signal])=>`<tr><td>${codeButton(k,d)}</td><td>${date(signal)}</td><td>${date(d)}</td><td>${action}</td><td>${esc(why)}</td></tr>`).join('')
  return `<div class="tabintro">记录撤单、延期、换股和参考价引起的持仓调整。仓位已满而没有发出的订单计入右侧筛选统计。</div>`+(r?table(['股票','信号日','发生日','类型','原因'],r)+footer:empty('本区间没有执行异常或持仓调整'))
}
export function renderTab(){
  if(!$('#tabbody'))return
  $$('[data-a="tab"]',$('#details')).forEach(b=>b.classList.toggle('active',b.dataset.v===S.tab))
  const s=S.data.summary
  switch(S.tab){
    case 'trades':case 'open':{
      const open=S.tab==='open'
      const f=`<select aria-label="按交易结果筛选" id="result">${opts({'':'全部结果',win:'只看盈利',loss:'只看亏损',...open?{}:isFactor(S.params.model)?{'调出组合':'调出组合'}:{'S 信号':'S 信号退出','到期':'到期退出'}},S.filter)}</select>`
      css($('#tabbody'),`<div class="table-tools">${search()}${f}<span>${open?'末日按收盘价估值，未扣退出费用':'单击交易查看信号与成交位置'}</span>
        ${button('csv',S.tab,icon('export',15)+' 导出','subtle')}</div><div id="orders"></div>`)
      renderOrders()
      break
    }
    case 'returns':css($('#tabbody'),periodReturns());break
    case 'compare':css($('#tabbody'),compareRows());break
    case 'event':css($('#tabbody'),eventRows());break
    case 'log':css($('#tabbody'),eventsLog());break
    case 'scan':
      css($('#tabbody'),`<div class="table-tools">选择日期 <input id="scanDate" type="date" min="${s.start}" max="${s.end}" value="${S.scanDate||s.end}" aria-label="选股日期">
        ${button('scanPrev','',icon('left',15),'btn mini',isFactor(S.params.model)?'上次评估':'上一交易日')}${button('scanNext','',icon('right',15),'btn mini',isFactor(S.params.model)?'下次评估':'下一交易日')}
        <span>${isFactor(S.params.model)?'回看最近一次完整评估':'非交易日回看最近一个交易日'}</span></div><div id="scanBody"></div>`)
      scan();break
  }
}
export function renderOrders(){
  css($('#orders'),orders(S.tab==='open'))
}
export function shiftScan(dir){
  const dates=S.data.summary.reviews||S.data.curve.map(r=>r[0])
  if(!dates.length){notify('本区间没有评估日');return}
  const ix=dates.indexOf(S.scan?.date)
  S.scanDate=dates[Math.min(dates.length-1,Math.max(0,ix+dir))]
  renderTab()
}
export function filteredOrders(open){
  return tradeRows(open)
}
