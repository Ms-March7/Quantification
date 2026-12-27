import {S,$,$$,api,button,codeButton,date,drawer,empty,esc,ext,factorMetric,factorValue,icon,loading,main,
        name,notify,num,opts,pageTitle,pct,saveCSV,signed,table,tag,tone} from './ui.js'
import {bar,line,txt,dash,grid,dateTicks,watchPlot,plot} from './plots.js'
import {metric} from './diagnostics.js'
import {starButton,strategyStars} from './stars.js'

const tabs={rank:'截面排名',history:'逐月明细',check:'分池对照'}
const labels={all:'全部区间',front:'截至 2024 年',back:'2025 年起',year:'近 1 年',custom:'自定义'}
const priority=low=>low?'低值优先':'高值优先'
const gap=v=>v==null?'—':signed(v*100,2)+' 个百分点'
const ic=v=>signed(v,3)
const rate=v=>pct(v,1,false)
const choose=(id,values,key,label)=>`<select id="${id}" aria-label="${label}">${opts(values,key)}</select>`
const act=(a,v,text,cls='',active=false)=>`<button type="button" data-pv="${a}" data-key="${esc(v)}" class="${cls}${active?' on':''}"${cls==='pv-option'?' aria-pressed="'+active+'"':''}>${text}</button>`
const choices=(action,values,key)=>Object.entries(values).map(([k,label])=>act(action,k,esc(label),'pv-option',k===key)).join('')

export function studyRange(key,start,end){
  if(key==='year'){
    const t=new Date(end+'T00:00:00Z')
    t.setUTCFullYear(t.getUTCFullYear()-1)
    const prior=t.toISOString().slice(0,10)
    return {start:prior>start?prior:start,end}
  }
  if(key==='front')return {start,end:end<'2024-12-31'?end:'2024-12-31'}
  if(key==='back')return {start:start>'2025-01-01'?start:'2025-01-01',end}
  return {start,end}
}
function rangeKey(start,end){
  return Object.keys(labels).find(k=>{
    const r=studyRange(k,S.info.start,S.info.end)
    return start===r.start&&end===r.end
  })||'custom'
}
const allocations=x=>x.groupWeights||(x.group?{[x.group]:1}:{})
export const inGroup=(x,group)=>group==='all'||Object.hasOwn(allocations(x),group.slice(1))
function groupCell(x){
  const shares=Object.entries(allocations(x))
  if(!x.groupWeights)return '第 '+x.group+' 组'
  const hint=shares.map(([i,p])=>'第 '+i+' 组 '+rate(p)).join(' · ')
  return `<abbr title="${hint}" aria-label="${hint}">第 ${shares[0][0]}–${shares.at(-1)[0]} 组</abbr>`
}
export function csvRows(r,tab,rows,checks=[]){
  const h=r.summary.horizon,s=r.snapshot,scope=S.info.scopes[r.scope],label=S.info.models[r.model]
  const base=['策略','股票池','区间起','区间止','观察期（交易日）']
  const meta=[label,scope,r.start,r.end,h]
  if(tab==='check')return [
    [...base,'有效月份','可计价','入组数','正 IC 占比','首尾差（小数）',...r.horizons.map(x=>x.horizon+' 日 Rank IC'),
      '不筛交易限制 IC','持仓数','组合净收益','同池等权毛收益','相对等权差值','最大回撤','累计费用及滑点','最大单股权重'],
    ...checks.map(x=>[label,S.info.scopes[x.scope],r.start,r.end,h,x.summary.months,x.summary.n,x.summary.total,
                     x.summary.win,x.summary.spread,...x.horizons.map(y=>y.ic),x.summary.rawIc,x.slots,
                     x.portfolio.total,x.portfolio.equal,x.portfolio.excess,x.portfolio.drawdown,
                     x.portfolio.charges,x.portfolio.peakWeight.weight])]
  if(tab==='history')return [
    [...base,'信号日','买入开盘','卖出开盘','可计价','入组数','Rank IC',...'12345'.split('').map(g=>'第 '+g+' 组（小数）'),'首尾差（小数）'],
    ...[...r.periods].reverse().map(p=>[...meta,p.date,p.entry,p.exit,p.n,p.count,p.ic,...(p.groups.length?p.groups:Array(5).fill(null)),p.spread])]
  return [
    [...base,'观察日','月末评估','买入开盘','卖出开盘','排名','代码','名称','组别',...'12345'.split('').map(g=>'第 '+g+' 组分配比例（小数）'),factorMetric(r.model)+'（原始数值，百分比为小数）',
     '收盘','涨跌幅（%）','成交额（万元）','换手率（%）','后续毛收益（小数）','缺失原因'],
    ...rows.map(x=>[...meta,s.date,s.review?'是':'否',s.entry,s.exit,x.rank,x.code,name(x.code),Object.keys(allocations(x)).join('、'),
                    ...'12345'.split('').map(g=>allocations(x)[g]||0),x.score,
                    x.close,x.change,x.amount,x.turnover,x.forward,x.reason])]
}

function monthlyChart(el,w,h,r,select){
  const dates=r.periods,n=dates.length
  const max=Math.max(.1,...dates.map(x=>Math.abs(x.ic||0)))
  const bound=Math.ceil(5*max)/5
  const L=40,R=w-8,T=12,B=h-24,M=(T+B)/2,dx=(R-L)/n
  const x=i=>L+dx*(i+.5),y=v=>M-v*(B-T)/(2*bound)
  let svg=''
  for(const v of [bound,bound/2,0,-bound/2,-bound]){
    svg+=line(L,y(v),R,y(v),v===0?dash:grid)+txt(L-7,y(v)+4,num(v,1),'end')
  }
  dates.forEach((row,i)=>{
    if(row.ic!=null)svg+=bar(x(i),Math.min(M,y(row.ic)),Math.max(1,Math.min(23,dx*.65)),
      Math.abs(y(row.ic)-M),'var(--'+(row.ic>=0?'up':'down')+')','opacity=".82"')
    else svg+=txt(x(i),M+4,'·','middle')
  })
  const avg=r.summary.ic
  if(avg!=null)svg+=line(L,y(avg),R,y(avg),'stroke="var(--blue)" stroke-width="1.4" stroke-dasharray="5 3"')
  svg+=dateTicks(dates,x,h-3,Math.max(80,R-L-25),'date',d=>date(d).slice(2,7))
  return plot(el,w,h,svg,{left:x(0),right:x(n-1),count:n,keyAt:i=>dates[i].date,
    desc:'月末 Rank IC，点击柱形查看当时的选股排名',onPick:i=>select(dates[i].date),
    cursor:i=>{
      const p=dates[i],xx=x(i)
      return {x:xx,svg:line(xx,T,xx,B,dash),html:`<b>${date(p.date)}</b>
        <div>Rank IC<strong class="${tone(p.ic)}">${ic(p.ic)}</strong></div>
        <div>第 1 组<strong>${pct(p.groups[0])}</strong></div><div>第 5 组<strong>${pct(p.groups[4])}</strong></div>
        <div>可计价<strong>${p.n} / ${p.count}</strong></div>`}
    }})
}

function chartPanels(r){
  const s=r.summary,low=S.info.volumeFactors[r.model].low
  const scale=Math.max(...s.groups.map(Math.abs),.000001)
  const side=low?['低','','','','高']:['高','','','','低']
  const bars=s.groups.map((v,i)=>{
    const length=Math.abs(v)/scale*48
    return `<div class="pv-bar"><span>第 ${i+1} 组<small>${side[i]}</small></span>
      <div><i style="left:${v<0?50-length:50}%;width:${length}%" class="${tone(v)}"></i></div>
      <b class="${tone(v)}">${pct(v)}</b></div>`
  }).join('')
  const split=r.split
  return `<div class="pv-panels">
    <section class="panel"><div class="one-title"><h3>月度 Rank IC</h3>
      <span class="pv-legend"><i></i>均值 ${ic(s.ic)}</span></div>
      <div id="pvChart" class="inv-plot">${r.periods.length?'':empty('暂无完整观察期')}</div>
      <div class="pv-foot">${split?`<span title="分界日 ${split.date}，排除 ${split.crossed} 个跨期窗口">前段 ${ic(split.prior.ic)}<em>·</em>最近 12 期 ${ic(split.recent.ic)}</span>`:
      '<span>满 24 期后显示分段对照</span>'}<span>点柱形查看当期排名</span></div>
    </section>
    <section class="panel"><div class="one-title"><h3>五组平均收益</h3><small>每月等权 · 未扣费</small></div>
      <div class="pv-bars">${bars||empty('有效截面不足')}</div>
      <div class="pv-foot"><span>首组减末组</span><b class="${tone(s.spread)}">${gap(s.spread)}</b></div>
    </section></div>`
}

function metrics(r){
  const s=r.summary
  const warnings=[s.months<12?'有效月份少于 12 期，结果容易波动':'',
    s.pending?s.pending+' 期未到观察日':'',s.skipped?s.skipped+' 期样本不足或无变异':'',
    s.horizon>=20?'相邻月份的观察期可能重叠':''].filter(Boolean)
  return `<div class="pv-results"><div class="pv-status">
    <h2>${esc(S.info.models[r.model])}</h2>${starButton('strategyStar',r.model,S.info.models[r.model],strategyStars.has(r.model))}${tag(priority(S.info.volumeFactors[r.model].low),'soft')}
    <span>${s.months} 个有效月末</span>${warnings.length?'<small class="warntext">'+warnings.join(' · ')+'</small>':''}
    </div><div class="inv-stats four">
      ${metric('平均 Rank IC',ic(s.ic),'正值表示排名靠前者总体较强',tone(s.ic))}
      ${metric('正 IC 占比',rate(s.win),'ICIR '+ic(s.ir)+' · 未年化')}
      ${metric('首组平均收益',pct(s.groups[0]),'末组 '+pct(s.groups[4]),tone(s.groups[0]))}
      ${metric('可计价样本',s.total?num(s.n,0)+' / '+num(s.total,0):'—',s.total?'覆盖 '+rate(s.n/s.total)+' · 缺 '+(s.total-s.n)+' 个':'样本不足')}
    </div></div>`
}

function historyTable(r){
  if(!r.periods.length)return empty('没有完整的观察期，可扩大研究区间或缩短观察期。')
  const rows=[...r.periods].reverse().map(p=>`<tr>
    <td>${act('snap',p.date,date(p.date)+icon('right',12),'link')}</td>
    <td>${date(p.entry)}</td><td>${date(p.exit)}</td><td>${p.n} / ${p.count}</td>
    <td class="${tone(p.ic)}">${ic(p.ic)}</td>
    ${p.groups.length?p.groups.map(v=>`<td class="${tone(v)}">${pct(v)}</td>`).join(''):'<td colspan="5">有效样本不足或无变异</td>'}
    <td class="${tone(p.spread)}">${p.spread==null?'—':signed(100*p.spread)}</td></tr>`).join('')
  return table(['月末排名','买入开盘','卖出开盘','可计价','Rank IC','第 1 组','第 2 组','第 3 组','第 4 组','第 5 组','差值（百分点）'],rows)
}

function scopeView(r,checks){
  const accounts=checks.map(({scope,portfolio:p})=>`<tr${r.scope===scope?' class="pv-current"':''}>
    <td>${act('scope',scope,S.info.scopes[scope]+icon('right',12),'link')}</td>
    <td class="${tone(p.total)}"><b>${pct(p.total)}</b></td><td>${pct(p.equal)}</td>
    <td class="${tone(p.excess)}">${signed(100*p.excess)}</td><td>${pct(p.drawdown)}</td>
    <td>${num(p.charges,0)}</td><td>${p.trades}</td>
    <td>${p.peakWeight.code?esc(name(p.peakWeight.code))+' · '+rate(p.peakWeight.weight):'—'}</td></tr>`).join('')
  const title=`<div class="pv-pooltitle"><b>月度组合 · 前 ${checks[0].slots} 只</b><small>同一套资金和费用假设</small></div>`
  const portfolio=table(['固定样本','净收益','同池等权','相差（百分点）','最大回撤','费用及滑点（元）','平仓次数','最大单股权重'],accounts)
  const heading=['固定样本','有效月份','可计价',...r.horizons.map(h=>'IC · '+h.horizon+' 日'),'正 IC 占比','首尾差（百分点）']
  const rows=checks.map(x=>`<tr${r.scope===x.scope?' class="pv-current"':''}>
    <td>${act('scope',x.scope,S.info.scopes[x.scope]+icon('right',12),'link')}</td>
    <td>${x.summary.months}</td><td>${x.summary.n} / ${x.summary.total}</td>
    ${x.horizons.map(h=>`<td class="${tone(h.ic)}">${h.horizon===r.summary.horizon?'<b>'+ic(h.ic)+'</b>':ic(h.ic)}</td>`).join('')}
    <td>${rate(x.summary.win)}</td><td class="${tone(x.summary.spread)}">${x.summary.spread==null?'—':signed(x.summary.spread*100)}</td></tr>`).join('')
  return title+portfolio+`<p class="pv-note">等权对照在期初等额买入同一批候选股，全程持有、未计费。点股票池名称切换研究范围。</p>
    <div class="pv-pooltitle"><b>月末排名与后续收益</b><small>加粗列为所选的 ${r.summary.horizon} 日观察期</small></div>`+
    table(heading,rows)+`<p class="pv-note">各组独立排名。除各期限 IC 外，统计采用 ${r.summary.horizon} 日观察期。股票池来自 2022 年中报，未做行业或市值中性化。</p>`
}

function definitions(r,cfg){
  const rule=S.info.volumeFactors[r.model],s=r.summary,volume=rule.unit==='multiple'
  drawer('量价研究口径',`<div class="drawer-body pv-help">
    <section><h3>${rule.name} · ${priority(rule.low)}</h3>
      <p>${rule.formula} ${rule.risk}</p>
      <p>行情取自本地日线。涨跌按收盘价相对当日参考价计算，成交量用原始手数。窗口内缺日线、零成交量或所需字段不可用时不补值。</p></section>
    <section><h3>先分组，再看收益</h3>
      <p>在 ${S.info.scopes[r.scope]} 中，每个完整月末收盘剔除已知风险警示，按优先级排列。分成五组，第 1 组优先。同分跨组时，每只股票按各组占用的名额比例分配权重。</p>
      <p>下个交易日开盘为起点，再过 ${s.horizon} 个交易日开盘为终点。使用经过除权调整的开盘价。开盘涨停买不到、开盘跌停卖不出、停牌或缺价的样本跳过，不从其他组补入。</p>
      <p>先按分配权重计算各组可计价样本的平均收益，再按月份等权。首尾差为第 1 组减第 5 组，未计费，也不假定可以做空。长观察期可能重叠。</p></section>
    <section><h3>Rank IC 怎样读</h3>
      <p>每月计算因子优先级与后续收益的斯皮尔曼秩相关，同值用平均排名。正值表示靠前的股票总体表现较好。ICIR 是各月 IC 均值除以样本标准差，未年化。</p>
      <p>至少 ${r.minimum} 只有效、五组均可计价且两个序列都有变化才统计。当期有效性取决于后续能否成交，可能带来偏差。</p>
      <p>不筛除涨跌停等交易限制、只要求两端有有效报价时，平均 IC 为 <b>${ic(s.rawIc)}</b>（${s.rawMonths} 期）。此项仅作价格对照。</p>
      <p>满 24 期后，以最后 12 个到期窗口对比前段，前段剔除收益终点越过分界日的样本。两个时段均为历史观察。</p></section>
    <section><h3>组合回测</h3>
      <p>固定股票池来自 2022 年中报。同一行业、规模或风格可能主导结果。多项规则来自同一批样本，${volume?'放量与缩量还共用同一指标。':''}历史表现不保证可重复。</p>
      <p>月末选前 ${cfg.slots} 只，次日开盘执行，延续持仓不重置。初始 ${num(cfg.capital,0)} 元，单边滑点 ${cfg.slip} bp，佣金 ${cfg.commission} bp，最低 ${num(cfg.minimum)} 元，另计税费。组合按月调仓，观察期不改变持有规则。</p></section>
    <section><h3>方法参考</h3>
      <p>${ext('https://alphalens.ml4trading.io/api-reference','Alphalens · 秩相关与分组')}</p>
      <p>${ext('https://www.cis.upenn.edu/~mkearns/finread/amihud.pdf','Amihud · 非流动性指标')}</p>
      <p>${ext('https://onlinelibrary.wiley.com/doi/10.1111/0022-1082.00280','Lee 与 Swaminathan · 成交量与动量')}</p>
      <p>这里采用本地定义的窗口和交易规则。未接入同花顺授权数据或逐笔委托。</p></section>
    </div>`,'盘后分析 · 固定样本 · 仅供研究')
}

function rankingControls(r,q,group){
  const s=r.snapshot,last=r.periods.at(-1)?.date
  const period=s.exit?date(s.entry)+' → '+date(s.exit):s.review?'观察期未满':'盘后预览 · 非调仓日'
  return `<div class="pv-rankbar"><div>
    <input type="date" id="pvDay" min="${r.start}" max="${r.asOf}" value="${s.date}" aria-label="查看交易日排名"/>
    ${last&&s.date!==last?act('snap',last,'最近到期','link'):''}${s.date!==r.asOf?act('snap',r.asOf,'最新','link'):''}
    <span>${period}</span></div><div>
      ${choose('pvGroup',{all:'全部分组',g1:'第 1 组',g2:'第 2 组',g3:'第 3 组',g4:'第 4 组',g5:'第 5 组'},group,'筛选分组')}
      <label class="search">${icon('search',15)}<input id="pvSearch" type="search" placeholder="代码或名称" aria-label="筛选股票" autocomplete="off" value="${esc(q)}"></label>
    </div></div><div id="pvRows"></div>`
}
function rankedTable(r,rows){
  const s=r.snapshot
  if(!rows.length)return empty(s.rows.length?'该组未找到匹配股票，试试其他名称或分组。':'当前交易日没有满足完整窗口的股票。')
  const body=rows.map(x=>`<tr><td>${x.rank}</td><td>${codeButton(x.code,s.date)}</td>
    <td>${groupCell(x)}</td><td><b>${factorValue(r.model,x.score)}</b></td>
    <td>${num(x.close)}</td><td class="${tone(x.change)}">${pct(x.change/100)}</td>
    <td>${num(x.amount/10000)} 亿</td><td>${x.turnover==null?'—':num(x.turnover)+'%'}</td>
    ${s.exit?`<td class="${tone(x.forward)}">${esc(x.reason)||pct(x.forward)}</td>`:''}
    <td>${button('volumeProfile',x.code,'量价','link pv-own','查看历年成交量和价格关系')}${button('page','live/quote/'+x.code+'/day','日 K '+icon('right',13),'link','查看'+name(x.code)+'日 K')}</td></tr>`).join('')
  return table(['排名','股票','分组',factorMetric(r.model),'收盘','涨跌幅','成交额','换手率',...s.exit?['后续 '+r.summary.horizon+' 日']:[],'行情'],body,'pv-rank')
}

export async function renderFactorLab(key,rerun){
  const {volumeFactors:rules,scopes,start,end}=S.info
  const epoch=S.epoch,alive=()=>S.epoch===epoch
  const previous=S.factorState,base=S.lab||S.params
  const model=Object.hasOwn(rules,key)?key:previous?.model||'relvol'
  const fixed=Object.hasOwn(rules,base.model)&&base.model===model
  const source=fixed?base:previous||base
  const state={model,scope:source.scope,start:source.start,end:source.end,slots:source.slots,horizon:previous?.horizon||5}
  let tab='rank',q='',group='all',range=rangeKey(state.start,state.end),on
  let result,checks=[],req,checking=false,stopChart,loadingData=false,backtesting=false
  const cfg=()=>({...base,model:state.model,scope:state.scope,start:state.start,end:state.end,slots:state.slots})
  const target=()=>$('#pvBody')
  const filtered=()=>result.snapshot.rows.filter(x=>inGroup(x,group)&&
    (x.code+name(x.code)).toLowerCase().includes(q.toLowerCase().trim()))
  const request=(scope,asOf,signal)=>api('factor-lab?'+new URLSearchParams({
    model:state.model,scope,start:state.start,end:state.end,horizon:state.horizon,...asOf?{on:asOf}:{}
  }),undefined,signal)
  const dateInput=k=>`<input type="date" id="pv${k}" min="${start}" max="${end}" value="${state[k]}" aria-label="${k==='start'?'起始日期':'截止日期'}">`
  const root=document.createElement('div')
  root.className='invest pv-page'
  main().replaceChildren(root)
  S.disposePage=()=>{req?.abort();stopChart?.()}
  function header(){
    const actions=(S.info.blend?button('page','strategies/blend','多因子选股','btn'):'')+act('help','','计算口径','btn')+act('strategy','','策略对比','btn')+
      `<button id="factorRun" data-pv="run" class="btn primary" disabled>月度回测 ${icon('arrow',15)}</button>`
    const caption=`<span>${date(state.start)} – ${date(state.end)}</span><em>·</em>月末选股<em>·</em>本地日线`
    const list=Object.fromEntries(Object.entries(rules).map(([k,r])=>[k,r.name]))
    root.innerHTML=pageTitle('量价因子',caption,actions)+
      `<section class="panel pv-controls">
        <div class="pv-filters"><div class="inv-chips">${choices('model',list,state.model)}</div>
        <div class="pv-selects">${choose('pvScope',scopes,state.scope,'固定股票池')}${choose('pvRange',labels,range,'研究区间')}
          ${range==='custom'?dateInput('start')+' 至 '+dateInput('end')+act('dates','','应用','link'):''}</div>
        </div><div class="pv-knobs">
          <span>${esc(rules[state.model].formula)}</span>
          <div class="pv-terms"><label>观察期</label><div class="inv-chips">${choices('horizon',Object.fromEntries([1,5,10,20,60].map(h=>[h,h+' 日'])),String(state.horizon))}</div></div>
        </div><div id="pvSummary" aria-live="polite"></div>
      </section><div id="pvBody"></div>`
  }
  async function showDetail(){
    const host=$('#pvDetail')
    if(!host||!result)return
    const r=result
    const exportBtn=$('#pvExport')
    exportBtn.disabled=tab==='check'&&!checks.length
    $$('.pv-tab',root).forEach(b=>{
      b.classList.toggle('on',tab===b.dataset.key)
      b.setAttribute('aria-pressed',String(tab===b.dataset.key))
    })
    if(tab==='rank'){
      host.innerHTML=rankingControls(r,q,group)
      $('#pvRows').innerHTML=rankedTable(r,filtered())
    }else if(tab==='history')host.innerHTML=historyTable(r)
    else if(checks.length)host.innerHTML=scopeView(r,checks)
    else{
      host.innerHTML=loading('在两个固定子样本和完整股票池内分别排名…')
      if(checking)return
      checking=true
      try{
        const params=cfg()
        const all=await api('factor-pools',{settings:params,horizon:state.horizon},req.signal)
        if(!alive()||r!==result)return
        if(params.slots!==state.slots){checking=false;return showDetail()}
        checks=all.map(x=>({...x,slots:params.slots}))
        if(tab==='check'){host.innerHTML=scopeView(r,checks);exportBtn.disabled=false}
      }catch(e){
        if(alive()&&r===result&&tab==='check')host.innerHTML=empty(e.message)+act('tab','check','重试','link')
      }finally{if(r===result)checking=false}
    }
  }

  function showResult(){
    const r=result
    $('#pvSummary').innerHTML=metrics(r)
    $('#factorRun').disabled=false
    const slotOptions=Object.fromEntries([...new Set([5,8,10,15,20,state.slots])].sort((a,b)=>a-b).map(k=>[k,k+' 只']))
    target().innerHTML=chartPanels(r)+`<section class="panel pv-sheet">
      <div class="pv-tabbar"><div>${Object.entries(tabs).map(([k,label])=>act('tab',k,label,'pv-tab')).join('')}</div>
        <div><span>月度回测取前</span>${choose('pvSlots',slotOptions,state.slots,'回测持仓数')}
        <button class="link" id="pvExport" data-pv="csv">${icon('download',15)}导出</button></div></div>
        <div id="pvDetail"></div></section>
      <div class="hint-line">${icon('info',15)}<span>月末收盘排名，下一交易日开盘起观察 ${r.summary.horizon} 个交易日。分组统计未扣费，组合回测另按月调仓并计费。${esc(rules[r.model].risk)}</span></div>`
    if(r.periods.length)stopChart=watchPlot($('#pvChart'),(host,w,h)=>monthlyChart(host,w,h,r,day=>inspect(day,true)))
    showDetail()
  }
  async function inspect(day,scroll=false){
    if(!result||loadingData||backtesting)return
    if(day<state.start||day>result.asOf||!day){notify('请选择区间内的交易日');showDetail();return}
    tab='rank';q='';group='all'
    const r=result
    const seq=++inspection
    const holder=$('#pvDetail')
    holder.setAttribute('aria-busy','true')
    try{
      const next=day===r.snapshot.date?r:await request(state.scope,day,req.signal)
      if(!alive()||seq!==inspection||r!==result)return
      r.snapshot=next.snapshot
      on=day
      showDetail()
      if(scroll)$('.pv-sheet')?.scrollIntoView({block:'nearest'})
    }catch(e){
      if(alive()&&r===result&&seq===inspection){notify(e.message);showDetail()}
    }finally{if(seq===inspection)holder.removeAttribute('aria-busy')}
  }
  let inspection=0
  async function refresh(reset=false){
    if(backtesting)return
    req?.abort();stopChart?.();stopChart=null
    if(reset)on=null
    const controller=req=new AbortController()
    loadingData=true;result=null;checks=[];checking=false
    header()
    target().innerHTML='<div class="panel pv-wait">'+loading('按月末已知量价排名，核对后续开盘价…')+'</div>'
    try{
      const r=await request(state.scope,on,controller.signal)
      if(!alive()||controller!==req)return
      result=r
      S.factorState={...state}
      history.replaceState(null,'','#strategies/factors/'+state.model)
      showResult()
    }catch(e){
      if(alive()&&controller===req)target().innerHTML=`<div class="panel pv-wait">${empty(e.message)}${act('retry','','重新计算','btn')}</div>`
    }finally{if(controller===req)loadingData=false}
  }
  function applyDates(a,b){
    if(!a||!b||a>=b||a<start||b>end){notify('选择 '+date(start)+' 至 '+date(end)+' 之间的起止日期');return}
    state.start=a;state.end=b;range=rangeKey(a,b)
    refresh(true)
  }
  root.addEventListener('change',e=>{
    if(backtesting)return
    const el=e.target,v=el.value
    if(el.id==='pvRange'){
      if(v==='custom'){
        range=v
        el.insertAdjacentHTML('afterend',dateInput('start')+' 至 '+dateInput('end')+act('dates','','应用','link'))
        $('#pvstart').focus()
      }else{
        const r=studyRange(v,start,end)
        applyDates(r.start,r.end)
      }
    }
    if(el.id==='pvScope'){state.scope=v;refresh()}
    if(el.id==='pvSlots'){
      state.slots=Number(v);S.factorState={...state};checks=[]
      if(tab==='check')showDetail()
    }
    if(el.id==='pvDay')inspect(v)
    if(el.id==='pvGroup'){group=v;$('#pvRows').innerHTML=rankedTable(result,filtered())}
  })
  root.addEventListener('input',e=>{
    if(e.target.id!=='pvSearch'||!result)return
    q=e.target.value;$('#pvRows').innerHTML=rankedTable(result,filtered())
  })
  root.addEventListener('click',async e=>{
    const b=e.target.closest('[data-pv]')
    if(!b||b.disabled||backtesting)return
    const {pv:a,key:v}=b.dataset
    if(a==='model'){if(state.model!==v){state.model=v;refresh()}return}
    if(a==='horizon'){if(state.horizon!==Number(v)){state.horizon=Number(v);refresh()}return}
    if(a==='scope'){if(state.scope!==v){state.scope=v;refresh()}return}
    if(a==='retry')return refresh(true)
    if(a==='dates')return applyDates($('#pvstart').value,$('#pvend').value)
    if(a==='strategy'){
      S.lab={...cfg(),filters:'g',hold:0,window:1}
      S.labPins=[state.model, state.model==='relvol'?'quietvol':'relvol']
      location.hash='strategies/'+state.model
      return
    }
    if(!result){notify('请等待研究结果加载完成');return}
    if(a==='tab'){tab=v;showDetail();return}
    if(a==='snap')return inspect(v)
    if(a==='help')return definitions(result,cfg())
    if(a==='csv'){
      const rows=csvRows(result,tab,filtered(),checks)
      if(rows.length<2){notify('没有可导出的记录');return}
      return saveCSV(S.info.models[result.model]+'-'+tabs[tab]+'-'+(tab==='rank'?result.snapshot.date:result.end),rows)
    }
    if(a==='run'){
      backtesting=true;S.tab='trades'
      const inputs=$$('select,input,[data-pv]',root).filter(b=>!b.disabled)
      inputs.forEach(b=>b.disabled=true)
      try{await rerun(cfg(),true)}
      finally{backtesting=false;inputs.forEach(b=>b.disabled=false)}
    }
  })
  await refresh()
}
