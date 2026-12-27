import {S,$,$$,api,button,cash,date,drawer,empty,esc,icon,loading,main,num,opts,pageTitle,pct,saveCSV,signed,tag,tone} from './ui.js'
import {personal} from './watchlist.js'
import {watchPlot} from './plots.js'
import {metric,trackChart,trackStats} from './diagnostics.js'
import {rollingView} from './stability.js'

export const baskets={
  chips:{name:'芯片主题',codes:['159516','588170','159995']},
  broad:{name:'宽基指数',codes:['510300','510500','512100','159915','588000']},
  assets:{name:'股债金',codes:['510300','518880','511010']}
}
const horizons={all:'共同样本', '1y':'近 1 年','3y':'近 3 年','5y':'近 5 年',custom:'自定义区间'}
const tabs={split:'分段复核',rolling:'滚动表现',orders:'月度调仓',correlation:'相关性',costs:'成本与风险'}
const rules={
  dual:'按区间涨幅排名，前 K 名中只配置涨幅为正的基金。每只分配 1/K，其余留现金。',
  relative:'按区间涨幅排名，等分给前 K 只。全部下跌时也会配置，观察相对强弱的作用。',
  scaled:'按涨幅与年化波动率的比值排名，只配置前 K 名中涨幅为正的基金。每只分配 1/K。',
  inverse:'配置全部基金，权重与年化波动率成反比。低波动基金权重较高，不使用动量名额。',
  equal:'每月给全部基金分配相同目标权重，作为同一基金池、相同成本下的对照。'
}
const defaults={lookback:63,capital:1000000,commission:2.5,minimum:5,slip:5,period:'all'}
const action=(key,id,label,cls='btn',attrs='')=>`<button type="button" data-rt="${key}" data-id="${esc(id)}" class="${cls}" ${attrs}>${label}</button>`
const chips=(key,list,current)=>`<div class="inv-chips">${Object.entries(list).map(([id,label])=>
  action(key,id,label,current===id?'on':'',`aria-pressed="${current===id}"`)).join('')}</div>`
const link=(path,title,cls='link')=>button('page',path,title,cls)
const fund=k=>S.info.library.funds[k][0]
const name=k=>esc(fund(k))
const colored=(v,fmt=pct)=>`<span class="${tone(v)}">${fmt(v)}</span>`
const pp=x=>signed(x*100)
const cashPos=t=>Math.max(0,1-t.reduce((a,b)=>a+b,0))
const column=x=>`<td>${x}</td>`
const table=(labels,values,cls='')=>`<div class="inv-scroll rt-table-wrap"><table class="${cls}">
  <thead><tr>${labels.map(x=>`<th>${x}</th>`).join('')}</tr></thead>
  <tbody>${values.join('')}</tbody></table></div>`
const norm=x=>String(x).normalize('NFKC').replace(/\s/g,'').toLowerCase()
const defaultSlots=codes=>Math.min(2,Math.max(1,codes.length-1))
export function resolveBasket(path,funds){
  if(!path)return [...baskets.chips.codes]
  const items=path.split('-')
  if(items.length>16||new Set(items).size!==items.length||!items.every(k=>/^[15]\d{5}$/.test(k)&&Object.hasOwn(funds,k)))return []
  return items
}
const preset=codes=>Object.keys(baskets).find(k=>baskets[k].codes.join()===codes.join())||''
const controls=(id,label,items,v)=>`<label>${label}<select id="${id}" aria-label="${label}">${opts(items,v)}</select></label>`
const numberField=(k,label,c,lo,hi,step=1)=>`<label>${label}
  <input type="number" name="${k}" step="${step}" value="${c[k]}" required min="${lo}" max="${hi}"></label>`

function choose(codes,run){
  const set=new Set(codes),funds=S.info.library.funds
  const hot=[...new Set([...personal.codes,...Object.values(baskets).flatMap(x=>x.codes)])].filter(k=>Object.hasOwn(funds,k))
  const list=Object.entries(funds).map(([k,r])=>[k,norm(k+r.join(''))])
  drawer('编辑轮动组合',`<div class="drawer-body" id="rtPicker">
    <div class="rt-flex"><b id="rtCount"></b>${action('clear','','清空','link')}</div>
    <div id="rtSelected" class="rt-selection"></div>
    <label class="search">${icon('search',16)}<input type="search" id="rtSearch" placeholder="输入基金名称、代码或跟踪指数" autocomplete="off" aria-label="搜索 ETF"></label>
    <div id="rtCandidates"></div><p class="inv-note">组合保存在本页地址中，不会更改自选和行情分组。</p>
  </div><div class="drawer-foot"><button type="button" data-a="close" class="btn">取消</button>
    ${action('apply','','运行回测','btn primary')}</div>`,'选择 2 至 16 只场内 ETF，空白搜索优先展示自选与示例')
  const box=$('#rtPicker'),search=$('#rtSearch'),results=$('#rtCandidates')
  const submit=$('[data-rt=apply]',$('#drawer'))
  const draw=()=>{
    $('#rtCount').textContent='已选 '+set.size+' / 16'
    $('#rtSelected').innerHTML=[...set].map(k=>action('remove',k,name(k)+icon('close',13),'','aria-label="移除 '+name(k)+'"')).join('')
    submit.disabled=set.size<2
    const q=norm(search.value)
    const candidates=q?list.filter(([,s])=>s.includes(q)).map(([k])=>k).slice(0,45):hot
    results.innerHTML=candidates.map(k=>action('toggle',k,`<span>${name(k)}<small>${k} · ${esc(funds[k][1])}</small></span>${icon(set.has(k)?'check':'plus',16)}`,
      set.has(k)?'on':'',`aria-pressed="${set.has(k)}" ${!set.has(k)&&set.size>=16?'disabled':''}`)).join('')||empty('未找到匹配的沪深 ETF')
  }
  search.oninput=()=>{results.scrollTop=0;draw()}
  search.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing){
      const b=$('button',results)
      if(b&&!b.disabled&&!set.has(b.dataset.id)){e.preventDefault();b.click();search.select()}
    }
  }
  box.onclick=e=>{
    const b=e.target.closest('[data-rt]')
    if(!b)return
    const {rt,id}=b.dataset
    if(rt==='clear')set.clear()
    if(rt==='remove'||rt==='toggle'&&set.has(id))set.delete(id)
    else if(rt==='toggle'&&set.size<16)set.add(id)
    draw()
  }
  submit.onclick=()=>{if(set.size>=2){$('#drawer').close();run([...set])}}
  draw();search.focus()
}

function configuration(config,data,run,custom=false){
  const dates=custom||config.period==='custom'
  drawer(dates?'区间与交易成本':'交易成本',`<form id="oneForm"><div class="drawer-body">
    ${dates?`<div class="one-inputs"><label>开始日期<input type="date" name="start" required value="${config.start||data?.start||''}"></label>
      <label>结束日期<input type="date" name="end" required value="${config.end||data?.end||''}"></label></div>
      <p class="inv-note">首笔交易取开始日或之后的首个月初交易日，信号需有足够历史。</p>`:''}
    <div class="one-inputs">
      ${numberField('capital','初始资金 · 元',config,10000,100000000)}
      ${numberField('commission','单边佣金 · bp',config,0,30,.01)}
      ${numberField('minimum','每笔最低佣金 · 元',config,0,30,.01)}
      ${numberField('slip','单边滑点 · bp',config,0,85,.01)}</div>
    <p class="inv-note">1 bp = 0.01%。所有模型共用参数，压力情景在每次成交时另加 15 bp 滑点。按交易价格计价，基金内部费用已反映在行情中。</p>
    <p class="warntext" id="rtError" role="alert"></p></div>
    <div class="drawer-foot">${action('reset','','恢复费用默认值','link')}<div>
      <button type="button" class="btn" data-a="close">取消</button><button type="submit" class="btn primary">运行回测</button></div></div></form>`)
  const form=$('#oneForm')
  $('[data-rt=reset]',form).onclick=()=>{for(const k of ['commission','minimum','slip','capital'])form.elements[k].value=defaults[k]}
  form.onsubmit=e=>{
    e.preventDefault()
    const next={...config}
    for(const [k,v] of new FormData(form))next[k]=['start','end'].includes(k)?v:+v
    if(dates){
      if(next.start>=next.end){$('#rtError').textContent='开始日期应早于结束日期';return}
      next.period='custom'
    }
    $('#drawer').close();run(next)
  }
}

function methodTable(r,key){
  const b=r.models.equal
  return table(['方法','净收益','后段收益','超额 · 百分点','最大回撤','加费后收益','成交笔数'],
    Object.entries(r.models).map(([id,m])=>`<tr data-method="${id}" class="${key===id?'selected':''}">
      <td>${action('model',id,esc(m.name),'','aria-pressed="'+(key===id)+'"')}</td>
      <td>${colored(m.total)}</td><td>${r.segments?colored(r.segments.late.entries[id].total):'—'}</td><td>${id==='equal'?'对照':colored(m.total-b.total,pp)}</td>
      <td>${pct(m.drawdown)}</td><td>${colored(m.stressed)}</td><td>${num(m.fills,0)}</td></tr>`),'rt-models')
}

function holdings(r,key){
  const m=r.models[key]
  const positions=r.codes.map((code,i)=>({code,weight:m.weights[i],amount:m.amounts[i]})).filter(x=>x.weight>0)
  const available=m.cash/m.endValue
  if(available>0)positions.push({code:null,weight:available,amount:m.cash})
  const last=r.reviews.filter(x=>!x.missing.length).at(-1)
  const phase=r.segments?.late,tail=phase?.entries[key]
  const badge=positions.map(({code,weight,amount})=>`<div class="rt-position">
    <span>${code?link('etf/'+code,name(code)):'现金'}<small>${code||'未配置'}</small></span>
    <div><b>${pct(weight,1,false)}</b><small>${cash(amount)}元</small></div>
    <i style="--w:${Math.min(100,weight*100)}%"></i></div>`).join('')
  return `<div class="rt-flex"><h2>${esc(m.name)}</h2>${tag('历史模拟','soft')}</div>
    <p class="rt-desc">${rules[key]}</p>
    <div class="inv-stats">
      ${metric('期末资产',cash(m.endValue),'本金 '+cash(r.settings.capital))}
      ${metric('平均仓位',pct(m.exposure,1,false),'每日收盘')}
      ${metric('成本',cash(m.fees),'佣金及滑点')}</div>
    <div class="rt-flex"><h3>期末模拟持仓</h3><small>${date(r.end)}</small></div>
    <div class="rt-positions">${badge}</div>
    <p class="inv-note">最近有效调仓日 ${date(last?.date)} · 依据 ${date(last?.signal)} 收盘。持仓随价格变动，可能偏离目标。</p>
    ${action('latest','',icon('calendar',15)+'查看调仓依据','link')}
    <div class="rt-tail"><div class="rt-flex"><h3>后段单独起算</h3>${action('tail','','分段复核'+icon('right',13),'link')}</div>
      ${phase?`<p>${date(phase.start)} – ${date(phase.end)} · ${phase.count} 期</p>
        <div class="rt-flex"><span>净收益 ${colored(tail.total)}</span><span>等权 ${colored(phase.entries.equal.total)}</span></div>
        <p>最大回撤 ${pct(tail.drawdown)}。以现金起步，沿用原参数。</p>`:'<p>调仓月不足 12 期或分段内缺少有效行情。</p>'}</div>
    ${m.unfilled?`<p class="inv-warn">${m.unfilled} 笔未能开仓或结清，请检查资金与整手限制。</p>`:''}`
}

function split(r,key){
  const s=r.segments
  if(!s)return empty('分段复核需要至少 12 个计划调仓月，并且前后段都能执行调仓')
  const {early,late}=s
  const col=(phase,id)=>{
    const x=phase.entries[id],b=phase.entries.equal
    return `<td>${colored(x.total)}</td><td>${id==='equal'?'对照':colored(x.total-b.total,pp)}</td><td>${pct(x.drawdown)}</td>`
  }
  return `<div class="rt-split">${[early,late].map((p,i)=>`<span><b>${i?'后段':'前段'}</b> ${date(p.start)} – ${date(p.end)} · ${p.count} 期</span>`).join('')}</div>`+
    table(['配置方法','前段收益','超额 · 百分点','前段回撤','后段收益','超额 · 百分点','后段回撤'],
      Object.entries(r.models).map(([id,m])=>`<tr class="${id===key?'current':''}"><td>${esc(m.name)}</td>${col(early,id)}${col(late,id)}</tr>`))+
    '<p class="inv-note">按调仓月切分，前段约占 2/3，后段单独从现金起算，保留之前的指标预热。各段与同期等权比较。两段只用于观察稳定性，未隔离自选基金或反复试参产生的偏差。</p>'
}

function correlations(r){
  const detail=(i,j)=>{
    if(i===j)return '<td class="self">—</td>'
    const [x,n]=r.correlations[Math.max(i,j)][Math.min(i,j)]
    const color=x==null?'var(--sunken)':`color-mix(in srgb,var(--${x>=0?'blue':'pool'}) ${Math.round(Math.abs(x)**2*29)}%,var(--paper))`
    return `<td style="background:${color}" title="${name(r.codes[i])} × ${name(r.codes[j])} · ${n} 日">${num(x,3)}<small>${n} 日</small></td>`
  }
  return table(['日收益相关系数',...r.codes],r.codes.map((code,i)=>`<tr><td>${link('etf/'+code,name(code))}<small>${code}</small></td>
      ${r.codes.map((_,j)=>detail(i,j)).join('')}</tr>`),'rt-matrix')+
    '<p class="inv-note">按回测期内两只基金都有有效相邻收盘的交易日计算 Pearson 相关系数。样本少于 20 日或波动为零时留空。越接近 +1，历史涨跌越同步。</p>'
}

function costs(r,key){
  return table(['方法','年化收益','年化波动','夏普','回撤高点 → 低点','成交额','总成本','加费后收益'],
    Object.entries(r.models).map(([id,m])=>`<tr class="${key===id?'current':''}"><td>${esc(m.name)}</td>
      ${[colored(m.annual),pct(m.volatility,2,false),num(m.sharpe),m.drawdown?date(m.peak)+' → '+date(m.trough):'—',
        cash(m.grossTraded),cash(m.fees),colored(m.stressed)].map(column).join('')}</tr>`))+
    '<p class="inv-note">单边滑点增加 15 bp 后按相同交易规则重新计算份额、佣金和净值。夏普按日收益、无风险利率为零、252 日折算。短于 30 个自然日不显示年化收益与夏普。</p>'
}

function orders(r,key,idx){
  const v=r.reviews[idx],s=r.models[key].log[idx]
  const labels=r.reviews.map((x,i)=>`<option value="${i}" ${i===idx?'selected':''}>${date(x.date)}${x.missing.length?' · 跳过':''}</option>`).reverse().join('')
  return `<div class="rt-orders"><div>
    ${action('month','-1',icon('left',15),'iconbtn','aria-label="上个月" '+(idx===0?'disabled':''))}
    <select id="rtMonth" aria-label="调仓月份">${labels}</select>
    ${action('month','1',icon('right',15),'iconbtn','aria-label="下个月" '+(idx===r.reviews.length-1?'disabled':''))}
    </div><span>信号 ${date(v.signal)} 收盘 → ${date(v.date)} 开盘</span><span>交易后现金 ${cash(s.cash)} 元</span></div>`+
    (v.missing.length?`<p class="inv-warn">${v.missing.join('、')} 信号日或调仓日缺报，整组跳过并保留原持仓。</p>`:'')+
    table(['ETF / 代码','回看涨幅','年化波动','目标权重','买卖份数','开盘价','成本 · 元'],r.codes.map((k,i)=>{
      const [ret,vol]=v.features[i],trade=s.fills.find(x=>x[0]===k)
      return `<tr><td>${link('etf/'+k,name(k))} <small>${k}</small></td>${[colored(ret),pct(vol,2,false),
        v.missing.length?'—':pct(s.target[i],1,false),trade?signed(trade[1],2):'—',num(trade?.[2],3),num(trade?.[3])].map(column).join('')}</tr>`
    }))+
    `<p class="inv-note">${!v.missing.length?'目标现金 '+pct(cashPos(s.target),1,false)+'。':''}正数代表买入，负数代表卖出。接近目标或受整手、可用现金限制时可能没有成交。期末市值另按最后收盘估算。</p>`
}

export function tradeRows(r,key){
  const m=r.models[key],cfg=r.settings
  const out=[['方法','回测起点','回测终点','本金','回看天数','动量名额','佣金bp','最低佣金','滑点bp','信号日','计划交易日',
    '代码','名称','区间涨幅(小数)','年化波动(小数)','目标权重(小数)','成交份数(买正卖负)','开盘价','总成本','调仓后现金','缺行情跳过']]
  r.reviews.forEach((v,i)=>{
    const record=m.log[i]
    for(const [j,code] of r.codes.entries()){
      const t=record.fills.find(x=>x[0]===code)
      out.push([m.name,r.start,r.end,cfg.capital,cfg.lookback,cfg.slots,cfg.commission,cfg.minimum,cfg.slip,v.signal,v.date,code,fund(code),...v.features[j].slice(0,2),
        v.missing.length?null:record.target[j],t?.[1]||0,t?.[2],t?.[3]||0,record.cash,v.missing.join('、')])
    }
  })
  return out
}

function explain(r){
  const c=r.settings
  return `<details class="panel one-method rt-method"><summary>计算口径与数据覆盖 <span>佣金 ${c.commission} bp · 最低 ${c.minimum} 元 · 滑点 ${c.slip} bp</span></summary>
    <p class="inv-note">每月最后一个交易日收盘，用此前 ${c.lookback} 个交易日的复权涨幅和年化波动率生成目标权重，次月首个交易日按开盘价模拟先卖后买。涨幅同分时按代码排序。风险调整动量和波动率倒数将年化波动率下限设为 3%。</p>
    <p class="inv-note">现金不计利息。按整手 100 份买入，分配不足按代码顺序成交。用昨收参考价对份额作等值复权，未模拟基金一级市场申赎、盘中套利、限价排队及市场冲击。价格变化后权重会漂移，期末不强制卖出。</p>
    <p class="inv-note">使用当前自选样本，存在存续与选择偏差。共同样本从 ${date(r.first)} 开始，缺报日按上一收盘估值。信号或开盘缺失则当月整组跳过。区间收益不预示未来表现。</p>
    ${table(['基金','代码','可用首日','可用末日','共同样本缺报','日线来源'],r.codes.map((k,i)=>`<tr>${[name(k),k,date(r.firstDates[k]),date(r.lastDates[k]),r.missing[i]+' 日',esc(r.sources[k])].map(column).join('')}</tr>`))}
    </details>`
}

export async function renderRotation(path,method){
  if(Object.hasOwn(rules,path)){method=path;path=''}
  const epoch=S.epoch,requests=new AbortController(),signal=requests.signal,alive=()=>epoch===S.epoch&&!signal.aborted
  let codes=resolveBasket(path,S.info.library.funds),config={...defaults,slots:defaultSlots(codes)}
  let task,result,key=Object.hasOwn(rules,method)?method:'dual',mode='return',tab='split',idx=0
  S.assetCode=S.assetModel=null
  S.disposePage=()=>{requests.abort();task?.abort()}
  main().innerHTML=`<div class="invest rt">${pageTitle('ETF 轮动','月末收盘定权 · 次月首个交易日开盘模拟 · 固定顺序对照',
    link('etf',icon('funds',16)+'ETF 库','btn')+link('strategies',icon('layers',16)+'策略库','btn')+link('test','组合回测','btn'))}
    <section class="panel rt-setup" id="rtSetup"></section><div id="rtResult" aria-live="polite"></div>
    </div>`
  const shell=$('.rt'),setup=$('#rtSetup'),slot=$('#rtResult')
  function toolbar(){
    const basket=preset(codes)
    const pool=Object.fromEntries(Object.entries(baskets).map(([id,p])=>[id,p.name]))
    const slots=Object.fromEntries(Array.from({length:Math.max(1,codes.length)},(_,i)=>[i+1,i+1+' 只']))
    const strip=codes.map(k=>link('etf/'+k,name(k)+' <small>'+k+'</small>','rt-fund')).join('')
    setup.innerHTML=`<div class="rt-config">${chips('preset',pool,basket)}
      ${action('edit','',icon('edit',15)+(basket?'编辑组合':'自定义组合'),'btn')}
      <div class="rt-filters">
        ${controls('rtSpan','区间',horizons,config.period)}
        ${controls('rtLookback','回看',{21:'21 日',63:'63 日',126:'126 日'},config.lookback)}
        ${controls('rtSlots','动量名额',slots,config.slots)}
        ${action('cost','','成本'+icon('sliders',15),'btn')}
      </div></div>
      <div class="rt-selection"><span>${codes.length} 只 ETF</span>${strip}</div>`
    $('#rtSpan').onchange=e=>{
      const p=e.target.value
      if(p==='custom'){e.target.value=config.period;return configuration(config,result,run,true)}
      const {start,end,...other}=config
      run({...other,period:p})
    }
    $('#rtLookback').onchange=e=>run({...config,lookback:+e.target.value})
    $('#rtSlots').onchange=e=>run({...config,slots:+e.target.value})
  }
  function plot(){
    const choice=result.models[key],base=result.models.equal
    const line=x=>{
      const values=x.nav.map(y=>y-1)
      return {name:x.name,values:mode==='drop'?trackStats(values).drops:values}
    }
    const series=(choice===base?[base]:[choice,base]).map(line),title=mode==='return'?'累计净收益':'距前高回撤'
    $('#rtChartHead').innerHTML=`<h3>${title}</h3>${chips('view',{return:'收益',drop:'回撤'},mode)}`
    $('#rtLegend').innerHTML=series.map((v,i)=>`<span><i class="c${i}"></i>${esc(v.name)} <b>${pct(v.values.at(-1))}</b></span>`).join('')
    S.stopPlot?.()
    S.stopPlot=watchPlot($('#rtPlot'),(el,w,h)=>trackChart(el,w,h,result.days,series,title))
  }
  function details(){
    const r=result
    $('#rtTabs').innerHTML=chips('tab',tabs,tab)
    const html=tab==='split'?split(r,key):tab==='rolling'?
      (key==='equal'?empty('请在上表选择一种策略，与月度等权比较'):`<div class="stable">${rollingView(r.days,r.models[key].nav,r.models.equal.nav,'月度等权')}</div>`):
      tab==='orders'?orders(r,key,idx):tab==='correlation'?correlations(r):costs(r,key)
    $('#rtDetails').innerHTML=html
    if(tab==='orders')$('#rtMonth').onchange=e=>{idx=+e.target.value;details()}
  }
  function updateLocation(){
    history.replaceState(null,'','#test/rotation/'+codes.join('-')+(key==='dual'?'':'/'+key))
  }
  function focus(){
    updateLocation()
    for(const el of $$('[data-method]',shell)){
      const chosen=el.dataset.method===key
      el.classList.toggle('selected',chosen)
      $('button',el).setAttribute('aria-pressed',chosen)
    }
    $('#rtSide').innerHTML=holdings(result,key)
    plot();details()
  }
  function present(){
    const r=result
    const warning=r.warnings.length?`<div class="inv-warn">${r.warnings.map(esc).join(' · ')}</div>`:''
    slot.innerHTML=`<div class="rt-columns">
      <section class="panel rt-main">
        <div class="rt-flex rt-head"><h2>配置方法对比</h2>
          <span>${date(r.start)} – ${date(r.end)}　${r.days.length} 日 · 有效调仓 ${r.reviews.length-r.skipped} 期</span></div>
        ${methodTable(r,key)}
        <p class="rt-caption">超额相对同期等权 · 后段按最后约 1/3 调仓月重算 · 加费为单边滑点提高 15 bp</p>
        <div class="rt-chart">
          <div class="rt-flex" id="rtChartHead"></div><div id="rtLegend" class="inv-legend"></div>
          <div class="inv-plot" id="rtPlot"></div></div>
      </section>
      <aside id="rtSide" class="panel rt-side"></aside>
    </div>
    ${warning}
    <section class="panel one-ledger rt-ledger">
      <div class="one-title"><div id="rtTabs"></div>${action('export','',icon('export',15)+'导出调仓','link')}</div>
      <div id="rtDetails"></div>
    </section>
    ${explain(r)}
    <p class="inv-note">各方法均为当前样本的历史模拟，金额单位为人民币。超额以月度等权为基准，已扣除交易成本。点击方法可切换曲线和明细。</p>`
    focus()
  }
  async function run(next){
    task?.abort()
    S.stopPlot?.();S.stopPlot=null
    result=null;config=next;toolbar()
    if(codes.length<2){
      slot.innerHTML=`<section class="panel inv-fallback">${empty('请再选择 ETF，组成 2 至 16 只的观察组合')}${action('edit','','选择 ETF','btn primary')}</section>`
      return
    }
    const req=task=new AbortController()
    updateLocation()
    slot.innerHTML=`<section class="panel">${loading('读取 '+codes.length+' 只 ETF 的已收盘日线并计算各组合…')}</section>`
    try{
      const data=await api('rotation',{codes,...next},req.signal)
      if(!alive()||req.signal.aborted)return
      result=data
      idx=data.reviews.length-1
      present()
    }catch(e){
      if(!alive()||req.signal.aborted)return
      result=null
      slot.innerHTML=`<section class="panel inv-fallback">${empty(e.message)}${action('retry','','重试')}${action('edit','','编辑组合','btn primary')}</section>`
    }
  }
  function switchCodes(next){
    codes=[...next]
    const slots=Math.max(1,Math.min(config.slots,codes.length-1))
    run({...config,slots})
  }
  shell.addEventListener('click',e=>{
    const b=e.target.closest('[data-rt]'),row=e.target.closest('tr[data-method]')
    if(row&&result){key=row.dataset.method;focus();return}
    if(!b)return
    const {rt,id}=b.dataset
    if(rt==='preset')return switchCodes(baskets[id].codes)
    if(rt==='edit')return choose(codes,switchCodes)
    if(rt==='cost')return configuration(config,result,run)
    if(rt==='retry')return run(config)
    if(!result)return
    if(rt==='month'){idx=Math.min(result.reviews.length-1,Math.max(0,idx+Number(id)));details()}
    if(rt==='view'){mode=id;plot()}
    if(rt==='tab'){tab=id;details()}
    if(rt==='tail'){tab='split';details();$('.rt-ledger').scrollIntoView({block:'nearest'})}
    if(rt==='latest'){
      tab='orders'
      idx=result.reviews.findLastIndex(r=>!r.missing.length)
      details();$('.rt-ledger').scrollIntoView({block:'nearest'})
    }
    if(rt==='export')saveCSV('ETF轮动-'+result.models[key].name+'-'+result.start+'-'+result.end,tradeRows(result,key))
  },{signal})
  return run(config)
}
