import {S,$,$$,api,button,cash,date,drawer,empty,esc,families,family,icon,loading,main,modelOptions,num,opts,outcomeLabels,pageTitle,pct,saveCSV,signed,tag,tone} from './ui.js'
import {personal,valid,hk} from './watchlist.js'
import {matchNames,loadMatchNames,starName} from './live.js'
import {starButton,strategyStars} from './stars.js'
import {descriptions} from './strategies.js'
import {watchPlot} from './plots.js'
let stability
import {metric,trackChart,trackColors,trackStats} from './diagnostics.js'

const action=(a,v,t,cls='btn',extra='')=>`<button type="button" data-single="${a}" data-id="${esc(v)}" class="${cls}" ${extra}>${t}</button>`
const chip=(a,v,t,on)=>action(a,v,t,on?'on':'',`aria-pressed="${on}"`)
const ranges={default:'默认', '1y':'近 1 年','3y':'近 3 年','5y':'近 5 年',all:'全部',custom:'自定义'}
const rules=k=>S.info.trends[k]
const group=k=>families[family(k)]?.name||'先锋复现'
const fav=k=>starButton('strategyStar',k,rules(k),strategyStars.has(k))
const label=code=>starName(code)||code
const testLink=(code,k,proof=false)=>'test/one/'+code+'/'+k+(proof?'/validation':'')
const chooseLink=(code,k)=>'strategies/one/'+code+(k?'/'+k:'')
const holdText=d=>d?'最多持有 '+d+' 个交易日':'仅按退出信号离场'
const legend=(name,x,i)=>`<span><i class="c${i}"></i>${esc(name)} <b>${pct(x)}</b></span>`
const drawdown=x=>pct(-x)
const barMessage=(title,more,tone='')=>`<div class="inv-message ${tone}">${icon('shield',18)}<div><b>${esc(title)}</b>${more?'<span>'+esc(more)+'</span>':''}</div></div>`
const noResult=(msg,button='')=>`<div class="panel inv-fallback">${empty(msg)}${button}</div>`

export function statusFor(report,row){
  if(!report)return '未评估'
  if(report.state==='short')return '样本不足'
  if(!row)return '仅模拟'
  if(!row.selected)return '未入围'
  if(report.warning)return '待复核'
  return row.passed?'已通过':'未通过'
}

export function singleWarnings(result){
  const s=result.strategy,notes=[]
  if(result.warning)notes.push(result.warning)
  if(result.gaps)notes.push(result.gaps+' 处开盘缺口')
  if(result.requested&&result.requested<result.earliest)notes.push('预热后可用起点为 '+date(result.earliest))
  if(!s.fills)notes.push('没有成交，账户保持现金')
  else if(s.closed<3)notes.push('平仓少于 3 笔')
  if(s.total>0&&s.withoutBest<=0)notes.push('去掉最大单笔盈利后不再盈利')
  if(s.total>0&&s.stressedTotal<=0)notes.push('加费后不再盈利')
  if(s.drawdown>.3)notes.push('最大回撤超过 30%')
  if(s.blocked)notes.push(s.blocked+' 次未成交')
  return notes
}

function picker(code,choose){
  drawer('切换证券',`<div class="drawer-body one-lookup">
    <label class="search">${icon('search',16)}<input type="search" id="oneLookup" autocomplete="off" placeholder="股票、ETF 名称或代码" aria-label="搜索证券"></label>
    <div id="oneOptions"></div></div>`,'沪深北股票、港股和 ETF')
  const q=$('#oneLookup'),box=$('#oneOptions')
  function show(){
    const text=q.value.trim()
    let found=matchNames(text).filter(r=>valid(r.code))
    if(!text){
      const hot=[code,'159516','588170','159995',...personal.codes]
      found=[...new Set(hot)].map(k=>({code:k,name:label(k)}))
    }else if(valid(text)&&!found.some(r=>r.code===text))found.unshift({code:text,name:label(text)})
    box.innerHTML=found.map(r=>`<button data-code="${r.code}" class="${r.code===code?'current':''}">
      <span>${esc(r.name)}</span><small>${r.code}</small>${r.code===code?icon('check',17):''}</button>`).join('')||empty('未找到匹配证券')
  }
  function find(){
    show()
    const pending=loadMatchNames(q.value)
    if(pending)Promise.resolve(pending).then(()=>{if(q.isConnected)show()}).catch(()=>{})
  }
  q.oninput=e=>{if(!e.isComposing)find()}
  q.oncompositionend=find
  q.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)$('button',box)?.click()}
  box.onclick=e=>{
    const b=e.target.closest('button[data-code]')
    if(!b)return
    const k=b.dataset.code
    S.assetNames??=new Map()
    if($('span',b).textContent!==k)S.assetNames.set(k,$('span',b).textContent)
    $('#drawer').close();choose(k)
  }
  q.focus();find()
}
function rulesBlock(k,hold=20){
  const [,enter,exit,caution]=descriptions[k]
  return `<div class="one-rules"><div><b>入场</b>${esc(enter)}</div><div><b>退出</b>${esc(exit)}${holdText(hold)}。</div></div>
    <p class="inv-note">${esc(caution)} 收盘确认，下一可交易日开盘模拟。</p>`
}
export function comparisonLines(name,strategy,hold,mode,hidden=''){
  const series=[{name,nav:strategy.nav,key:'strategy'},{name:'买入持有',nav:hold.nav,key:'hold'}]
  return series.filter(s=>s.key!==hidden).map(({name,nav,key})=>{
    const values=nav.map(r=>r-1),benchmark=key==='hold'
    return {name,color:trackColors[+benchmark],dashed:benchmark,drop:mode==='drop',values:mode==='drop'?trackStats(values).drops:values}
  })
}
export function visibleFills(count,width,preference){
  return count>0&&(preference??(count*18<=width-72))
}
function proofPlot(host,data,s,mode='return',events=[],hidden='',markers){
  const lines=comparisonLines(rules(data.model||S.assetModel),s,data.hold,mode,hidden)
  const desc=lines.map(line=>line.name).join('与')+(mode==='drop'?'的回撤':'的累计净收益')
  S.stopPlot?.()
  S.stopPlot=watchPlot(host,(el,w,h)=>trackChart(el,w,h,data.days,lines,desc,events,markers?.(w)??true))
}
function summary(report){
  if(report.state==='short')return barMessage('样本不足，暂不做自动优选',
    `有 ${report.count} 个收盘日，最低需要 ${report.minimum} 日，还差 ${report.minimum-report.count} 日。可查看规则或运行历史模拟。`,'warn')
  const n=report.picked.length
  const title=report.warning?'行情待复核':n?n+' 套通过验证':'本期没有策略通过验证'
  return barMessage(title,report.warning||`${report.models} 套参与初筛，${report.candidates.length} 套入围。验证期 ${date(report.split)} – ${date(report.end)}，未用于初筛排名。`,n?'ok':'')
}
function evidence(row,r){
  const d=row?.dev,t=row?.test,h=r?.hold
  if(!row)return `<div class="one-explain">${r?.state==='short'?'数据不足以切出独立验证期。历史模拟仅展示已有交易日上的规则表现。':
    r?'扩展规则需要更长的预热期，本次未纳入。可以单独运行历史模拟。':'尚未取得验证结果。'}</div>`
  const reason=row.selected?[...row.reasons,r.warning].filter(Boolean):d.reasons
  const tHead=row.selected?row.passed?'验证通过 · '+outcomeLabels[row.outcome]:'验证结果 · '+statusFor(r,row):'初筛未入围'
  const label=row.selected?'验证期':'初筛期'
  const history=r.rolling||[],roll=history.filter(w=>w.picked.includes(row.model)).length
  const windows=d.blocks.map((v,i)=>metric('第 '+(i+1)+' 段',pct(v.total),v.closed+' 笔平仓',tone(v.total))).join('')
  return `<div class="one-evidence"><div class="one-title"><h3>${esc(tHead)}</h3><small>${label} · ${date(row.selected?r.split:r.start)} – ${date(row.selected?r.end:r.periods.at(-1)[1])}</small></div>
    ${reason.length?'<div class="inv-warn">'+esc(reason.join(' · '))+'</div>':''}
    ${row.selected?`<div class="inv-stats four">${metric('策略净收益',pct(t.total),'持有 '+pct(h.total),tone(t.total))}
      ${metric('最大回撤',drawdown(t.drawdown),'持有 '+drawdown(h.drawdown))}
      ${metric('平仓笔数',t.closed+' 笔','盈利 '+t.wins+' 笔')}
      ${metric('去掉最佳一笔',pct(t.withoutBest),'含期末浮盈',tone(t.withoutBest))}</div>
      <div class="inv-legend">${legend(rules(row.model),t.total,0)}${legend('买入持有',h.total,1)}</div>
      <div class="inv-plot" id="proofPlot"></div>`:''}
    <div class="one-train"><details ${row.selected?'':'open'}><summary>初筛 ${d.positive} / 3 段盈利 · ${d.closed} 笔平仓</summary>
       <div class="inv-stats">${windows}</div><p class="inv-note">每段从现金开始。至少 8 笔平仓、2 段盈利，加费和去掉最佳一笔后都要盈利。每类最多入围一套。</p></details>
       <span>${history.length?'滚动检验 '+roll+' / '+history.length+' 窗通过':'滚动检验需 '+r.minRolling+' 个评估日'}</span></div>
    </div>`
}

function renderRules(container,code,startModel,report,error,signal){
  let k=startModel||report?.picked[0]||report?.candidates[0]||'cross',scope='all'
  const entries=new Map(report?.rows.map(r=>[r.model,r]))
  const list=[...new Set([...entries.keys(),...Object.keys(S.info.trends)])]
  const familiesMenu=Object.fromEntries([...new Set(list.map(group))].map(t=>[t,t]))
  container.innerHTML=`<div class="one-rank">
    <section class="panel one-catalog">
      <div class="one-find"><label class="search">${icon('search',15)}<input type="search" id="ruleQuery" aria-label="查找策略" placeholder="查找规则"></label>
      <select id="ruleFamily" aria-label="筛选策略分类">${opts({'':'全部分类',...familiesMenu},'')}</select></div>
      <div class="inv-chips" id="ruleScope"></div>
      <div id="ruleList"></div></section>
    <div class="one-focus">
      ${report?summary(report):barMessage('自动优选暂不可用',error,'warn')}
      <section class="panel one-detail" id="ruleDetail"></section>
      <p class="inv-note">固定优选最多使用 1,200 个评估日，每次只在初筛结果中验证。反复换标的或调参仍会引入选择偏差。多股因子请在组合策略中查看。</p>
    </div></div>`
  const q=$('#ruleQuery'),familySelect=$('#ruleFamily'),box=$('#ruleList')
  function refreshList(){
    $('#ruleScope').innerHTML=chip('scope','all','全部 '+list.length,scope==='all')+
      chip('scope','passed','入围 '+(report?.candidates.length||0),scope==='passed')+
      chip('scope','stars',icon('star',14)+'标星',scope==='stars')
    const text=q.value.trim().toLowerCase()
    const visible=list.filter(id=>(!familySelect.value||familySelect.value===group(id))&&
      (scope==='all'||(scope==='passed'?entries.get(id)?.selected:strategyStars.has(id)))&&
      (!text||[rules(id),id,group(id),descriptions[id][0]].join(' ').toLowerCase().includes(text)))
    box.innerHTML=visible.map(id=>{
      const row=entries.get(id),status=statusFor(report,row)
      const state=row?.passed?'ok':row?.selected?'chosen':''
      return `<div class="rule-line ${k===id?'current':''}">${fav(id)}
        ${action('rule',id,`<span><b>${esc(rules(id))}</b><small>${group(id)}</small></span>
          <small class="${state}">${status}</small>`,'')} </div>`
    }).join('')||empty(scope==='passed'?'本期没有入围策略':'没有符合条件的规则')
  }
  let preview
  signal.addEventListener('abort',()=>preview?.abort(),{once:true})
  async function availableHistory(id,host){
    const req=preview=new AbortController()
    host.innerHTML=loading('正在计算可用区间…')
    try{
      const r=await api('simulate',{code,model:id,period:'default'},req.signal)
      if(!host.isConnected||req.signal.aborted)return
      const s=r.strategy,b=r.hold
      host.innerHTML=`<div class="one-title"><h3>历史模拟 · 未验证</h3><small>${date(r.start)} – ${date(r.end)} · ${r.days.length} 日</small></div>
        <div class="inv-stats four">${metric('模拟净收益',pct(s.total),'持有 '+pct(b.total),tone(s.total))}
        ${metric('最大回撤',drawdown(s.drawdown),'持有 '+drawdown(b.drawdown))}
        ${metric('平仓笔数',s.closed+' 笔','盈利 '+s.wins+' 笔')}
        ${metric('单边加 15 bp',pct(s.stressedTotal),'重算成交费用',tone(s.stressedTotal))}</div>
        <div class="inv-legend">${legend(rules(id),s.total,0)}${legend('买入持有',b.total,1)}</div><div class="inv-plot" id="previewPlot"></div>
        <p class="inv-note">可用 ${r.count} 个收盘日，先用 ${r.warmup} 日预热。${esc(singleWarnings(r).join(' · '))}</p>`
      proofPlot($('#previewPlot',host),r,s)
    }catch(e){
      if(!req.signal.aborted)host.innerHTML='<p class="inv-note">'+esc(e.message)+'</p>'
    }
  }
  function detail(id,reveal=false){
    preview?.abort();S.stopPlot?.();S.stopPlot=null
    S.assetModel=k=id
    history.replaceState(null,'','#'+chooseLink(code,id))
    for(const b of $$('[data-single="rule"]',box))b.parentElement.classList.toggle('current',b.dataset.id===id)
    if(reveal)$('.current',box)?.scrollIntoView({block:'nearest'})
    const row=entries.get(id)
    $('#ruleDetail').innerHTML=`<div class="one-title">
       <div><h2>${esc(rules(id))} ${fav(id)}</h2><small>${esc(descriptions[id][0])}</small></div>
       <div class="actions">${row?.selected?button('page',testLink(code,id),'历史模拟','btn'):''}
        ${button('page',testLink(code,id,!!row?.selected),(row?.selected?'复核验证期':'运行回测')+icon('right',15),'btn primary')}</div></div>
       ${!row&&report?'<div class="one-evidence" id="shortPreview"></div>':evidence(row,report)}
       ${rulesBlock(id)}
       <div class="one-end">${button('matchRow',code,'优选条件与滚动结果'+icon('right',14),'link')}
        ${/^(?:[036]|920)/.test(code)&&!hk(code)?button('page','live/quote/'+code+'/day/study-'+id,icon('bars',15)+'在日 K 上看信号','link'):''}</div>`
    if(row?.selected)proofPlot($('#proofPlot'),report,row.test)
    else if(!row&&report)availableHistory(id,$('#shortPreview'))
  }
  q.oninput=familySelect.onchange=refreshList
  container.onclick=e=>{
    const b=e.target.closest('[data-single]')
    if(!b)return
    if(b.dataset.single==='scope'){scope=b.dataset.id;refreshList()}
    if(b.dataset.single==='rule')detail(b.dataset.id)
  }
  S.refreshSingle=()=>{refreshList();detail(k)}
  refreshList();detail(k,true)
}

function configureTest(code,config,result,save,period=false){
  const hkMarket=hk(code),defaults={capital:1000000,hold:20,commission:2.5,minimum:5,slip:5}
  const cfg={...defaults,...config}
  const title=period?'自定义区间':'单只证券回测参数'
  const field=(k,label,min,max,step=1)=>`<label>${label}
    <input name="${k}" type="number" required min="${min}" max="${max}" step="${step}" value="${cfg[k]}"></label>`
  const dates=period||cfg.period==='custom'
  drawer(title,`<form id="oneForm">
    <div class="drawer-body">
      ${dates?`<div class="one-inputs">
      <label>起始日期<input type="date" required name="start" value="${cfg.start||result?.start||''}"></label>
      <label>结束日期<input type="date" required name="end" value="${cfg.end||result?.end||''}"></label></div>
      <p class="inv-note">可选更早日期，按需补取已收盘日线。实际起点受上市日期和指标预热限制。</p>`:''}
      <div class="one-inputs">${field('capital','初始资金 · '+(hkMarket?'港元':'元'),10000,100000000)}
      ${field('hold','最长持有 · 交易日',0,252)}
      ${hkMarket?'':field('commission','单边佣金 · bp',0,30,.01)+field('minimum','每笔最低佣金 · 元',0,30,.01)+field('slip','单边滑点 · bp',0,85,.01)}</div>
      <p class="inv-note">持有上限填 0 时只按退出信号离场。${hkMarket?'港股采用单边 20 bp 综合费用，允许碎股。':'1 bp = 0.01%。加费测试在单边滑点上增加 15 bp。'}</p>
      <p class="inv-note">参数只在当前页面生效。修改后属于历史模拟，不计入固定验证。</p><p class="warntext" id="oneError" role="alert"></p>
    </div><div class="drawer-foot"><button class="link" type="button" id="oneDefaults">恢复默认参数</button>
      <div><button type="button" data-a="close" class="btn">取消</button><button class="btn primary" type="submit">运行回测</button></div></div></form>`,esc(label(code))+' · '+code)
  const form=$('#oneForm')
  $('#oneDefaults').onclick=()=>{for(const [k,v] of Object.entries(defaults))if(form.elements[k])form.elements[k].value=v}
  form.onsubmit=e=>{
    e.preventDefault()
    const params={period:dates?'custom':cfg.period==='validation'?'default':cfg.period}
    for(const [k,v] of new FormData(form))params[k]=k==='start'||k==='end'?v:+v
    if(dates&&params.start>params.end){$('#oneError').textContent='开始日期不能晚于结束日期';return}
    $('#drawer').close();save(params)
  }
}
const reason=t=>({S:'退出信号','到期':'持有到期','期末持仓':'期末持仓'})[t.reason]||t.reason
export function tradeCSV(data){
  const unit=data.market==='hk'?'港元':'元'
  return [['代码','策略','区间起点','区间终点','入场信号日','买入日','买入价','退出触发日','卖出日','卖出价','持有日','退出依据','费用及滑点('+unit+')','净收益率(%)'],
    ...data.strategy.trades.map(t=>[data.code,data.model,data.start,data.end,t.signal,t.buy,t.buyPrice,t.exitSignal,t.sell,t.sellPrice,t.days,reason(t),+t.fees.toFixed(2),+(t.net*100).toFixed(4)])]
}
function tabContent(r,tab){
  const s=r.strategy,b=r.hold,unit=r.market==='hk'?'港元':'元',digits=r.market==='cn'?2:3
  const table=(titles,rows)=>`<div class="inv-scroll"><table><thead><tr>${titles.map(t=>'<th>'+t+'</th>').join('')}</tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>`
  const cell=v=>`<td class="${tone(v)}">${pct(v)}</td>`
  if(tab==='stability'&&stability)return stability.stabilityView(r)
  if(tab==='trades'){
    if(!s.trades.length)return empty('区间内没有成交')
    return table(['入场信号','买入日','买入价','退出触发','卖出日','卖出价','持有日','退出依据','费用 · '+unit,'净收益'],
      s.trades.slice().reverse().map(t=>`<tr><td>${date(t.signal)}</td><td>${date(t.buy)}</td><td>${num(t.buyPrice,digits)}</td>
        <td>${date(t.exitSignal)}</td><td>${date(t.sell)}</td><td>${num(t.sellPrice,digits)}</td><td>${t.days}</td><td>${reason(t)}</td>
        <td>${num(t.fees)}</td>${cell(t.net)}</tr>`))+
      '<p class="inv-note">价格取开盘价，佣金、滑点等单列并扣入净收益。期末持仓按收盘价估值，未扣未来卖出费用。</p>'
  }
  if(tab==='years')return table(['区间','交易日','策略收益','持有收益','相差 · 百分点','策略回撤','持有回撤'],
    s.years.map((y,i)=>`<tr><td>${date(y.start)} – ${date(y.end)}</td><td>${y.days}</td>${cell(y.total)}${cell(b.years[i].total)}
      <td>${signed((y.total-b.years[i].total)*100)}</td><td>${drawdown(y.drawdown)}</td><td>${drawdown(b.years[i].drawdown)}</td></tr>`).reverse())+
    '<p class="inv-note">持仓跨年延续。首尾年度可能不足一年，回撤按各段起点与段内高点计算。</p>'
  const line=(what,a,b)=>`<tr><td>${what}</td><td>${a}</td><td>${b}</td></tr>`
  const stat=(text,f)=>line(text,f(s),f(b))
  return table(['指标','策略','买入持有'],[
    stat('期末资产 · '+unit,t=>num(t.endValue)),stat('年化收益',t=>pct(t.annual)),stat('年化波动',t=>pct(t.volatility,2,false)),
    stat('夏普比率',t=>num(t.sharpe)),stat('费用及滑点 · '+unit,t=>num(t.fees)),stat('单边多 15 bp 后的收益',t=>pct(t.stressedTotal)),
    stat('回撤高点 → 低点',t=>t.drawdown?date(t.peak)+' → '+date(t.trough):'—'),
    stat('修复至前高',t=>t.drawdown?t.recovered?date(t.recovered):'期末未修复':'—'),
    stat('持仓日占比',t=>pct(t.invested,1,false)),stat('未能成交',t=>t.blocked+' 次')])+
    '<p class="inv-note">对照组在首个可成交日开盘买入，采用同等本金、费用和成交限制。加费时重算数量与每笔成本。小于 30 个自然日不显示年化收益和夏普。</p>'
}
function simulator(container,code,model,period,alive,signal){
  let k=model||'cross',config={period:period==='validation'?'validation':'default'}
  let current,task,tab='trades',mode='return',hidden='',markers
  const market=hk(code)?'hk':/^[15]/.test(code)?'etf':'cn',unit=market==='hk'?'港元':'元'
  const windows=()=>{
    const all=config.period==='validation'?{validation:'固定验证期',...ranges}:ranges
    return Object.entries(all).map(([v,t])=>chip('period',v,t,v===config.period)).join('')
  }
  container.innerHTML=`<section class="panel one-bar"><select id="oneModel" aria-label="回测策略">${modelOptions(S.info.trends,k)}</select>
    <span id="oneStar">${fav(k)}</span><div class="inv-chips" id="onePeriods">${windows()}</div>
    ${action('settings','',icon('sliders',16)+'参数','btn')}</section><div id="oneResult"></div>`
  const slot=$('#oneResult')
  function showTab(){
    const tabs={trades:'成交记录 '+current.strategy.trades.length,years:'逐年表现',...stability?{stability:'稳定性分析'}:{},risk:'风险与费用'}
    $('#oneTabs').innerHTML=Object.entries(tabs).map(([v,t])=>chip('tab',v,t,tab===v)).join('')
    $('#oneDetails').innerHTML=tabContent(current,tab)
  }
  function plot(){
    const r=current,s=r.strategy
    $('#oneViews').innerHTML=chip('mode','return','收益',mode==='return')+chip('mode','drop','回撤',mode==='drop')
    const note=mode==='drop'?'距历史高点的回撤':'累计净收益'
    $('#oneChartTitle').textContent=note
    const property=t=>mode==='drop'?trackStats(t.nav.map(x=>x-1)).drops.at(-1):t.total
    const toggle=(id,label,t,i)=>{
      const only=hidden&&hidden!==id,on=hidden!==id
      const hint=only?'至少保留一条曲线':(on?'隐藏':'显示')+label+'曲线'
      return action('line',id,legend(label,property(t),i),'one-key',
        `aria-pressed="${on}" title="${esc(hint)}" ${only?'disabled':''}`)
    }
    $('#oneLegend').innerHTML=toggle('strategy',rules(r.model),s,0)+toggle('hold','买入持有',r.hold,1)
    const digits=market==='cn'?2:3,selected=hidden==='strategy'?r.hold:s
    const events=selected.trades.flatMap(t=>[{date:t.buy,price:t.buyPrice,digits,buy:true},
      ...t.sell?[{date:t.sell,price:t.sellPrice,digits,buy:false}]:[]])
    $('#oneCosts').textContent=(hidden==='strategy'?'买入持有':'策略')+' · 持仓日 '+pct(selected.invested,1,false)+' · 费用及滑点 '+cash(selected.fees)+' '+unit
    const button=$('#oneFills')
    button.hidden=!events.length
    proofPlot($('#onePlot'),r,s,mode,events,hidden,w=>{
      const show=visibleFills(events.length,w,markers)
      button.setAttribute('aria-pressed',String(show))
      button.title=show?'隐藏成交标记':'显示 '+events.length+' 个成交标记，密集时可能重叠'
      return show
    })
  }
  function present(){
    const r=current,s=r.strategy,b=r.hold,c=r.settings
    const gap=s.total-b.total,risk=b.drawdown-s.drawdown,notes=singleWarnings(r)
    const proof=r.proof,roll=stability?.rolling(r.days,s.nav,b.nav,63)
    const badge=proof?proof.passed?'固定验证通过 · '+outcomeLabels[proof.outcome]:'固定验证未通过':'历史模拟'
    const costs=market==='hk'?'单边综合 20 bp':`佣金 ${c.commission} bp · 最低 ${c.minimum} 元 · 滑点 ${c.slip} bp`
    const outcome=r.signal==='G'?'入场条件触发':r.signal==='S'?'退出条件触发':'无新信号'
    const assumptions=market==='hk'?'港元名义仓位，允许碎股，未逐只拟合每手股数与汇率。':market==='etf'?
      '场内按 100 份整手买入，按交易价格结算。未模拟申赎、溢折价套利与基金特有的成交限制。':
      '按沪深北股票规则模拟费用和涨跌停限制，未还原排队成交。'
    const report=proof?.reasons?.length?[...new Set([r.warning,...proof.reasons].filter(Boolean))]:notes
    slot.innerHTML=`<section class="panel one-overview">
      <div class="one-title"><div class="one-dates">${tag(badge,'soft')}<b>${date(r.start)} – ${date(r.end)}</b>
        <small title="${esc(r.historyNote||r.source)}">${num(r.days.length,0)} 个交易日 · 预热 ${r.warmup} 日</small></div>
        ${button('page',chooseLink(code,k),'查看优选依据'+icon('right',14),'link')}</div>
      <div class="inv-stats four">
        ${metric('策略净收益',pct(s.total),'持有 '+pct(b.total),tone(s.total))}
        ${metric('相对持有 · 百分点',signed(gap*100),'初始 '+cash(c.capital)+' '+unit,tone(gap))}
        ${metric('最大回撤',drawdown(s.drawdown),'持有 '+drawdown(b.drawdown))}
        ${metric('平仓笔数',s.closed+' 笔',s.closed?'胜率 '+pct(s.wins/s.closed,1,false):'无已平仓交易')}</div>
      </section>
      <div class="one-grid">
      <div class="panel one-curve"><div class="one-title"><h3 id="oneChartTitle"></h3><div id="oneViews" class="inv-chips"></div></div>
        <div class="inv-legend" id="oneLegend"></div><div class="inv-plot" id="onePlot"></div>
        <div class="one-end">
          <button type="button" class="one-key" id="oneFills" data-single="fills" aria-label="显示买卖点"><i class="trade-dot enter"></i>买入<i class="trade-dot exit"></i>卖出</button>
          <small id="oneCosts"></small></div></div>
      <aside class="panel one-risk">
        <div class="one-title"><h3>稳健性检查</h3>${stability?action('detail','stability','稳定性分析'+icon('right',14),'link'):''}</div>
        <div class="one-fact"><span>单边多 15 bp 后</span><b class="${tone(s.stressedTotal)}">${pct(s.stressedTotal)}</b></div>
        <div class="one-fact"><span>去掉最大单笔盈利</span><b class="${tone(s.withoutBest)}">${pct(s.withoutBest)}</b></div>
        <div class="one-fact"><span>最大回撤${risk>=0?'改善':'扩大'}</span><b>${num(Math.abs(risk)*100)} 个百分点</b></div>
        ${roll?`<div class="one-fact"><span>63 日窗口跑赢持有</span><b>${pct(roll.wins/roll.count,1,false)} · ${roll.count} 段</b></div>`:''}
        <div class="one-fact"><span>期末模拟仓位</span><b>${s.open?'持有 '+s.daysHeld+' 日':'空仓'}</b></div>
        <div class="one-fact"><span>末日收盘规则</span><b>${outcome}</b></div>
        ${report.length?'<div class="inv-warn">'+esc(report.join(' · '))+'</div>':''}
        <p class="inv-note">${proof?'按固定初筛后的验证区间独立起算。':'自选规则的区间收益未经过独立验证。'}历史结果不预示未来收益。</p>
      </aside></div>
      <section class="panel one-ledger"><div class="one-title"><div id="oneTabs" class="inv-chips"></div>
        ${action('csv','',icon('export',16)+'导出成交','link',s.trades.length?'':'disabled')}</div><div id="oneDetails"></div></section>
      <details class="panel one-method"><summary>回测口径与规则 <span>${holdText(c.hold)} · ${costs}</span></summary>
        ${rulesBlock(k,c.hold)}
        <p class="inv-note">${assumptions}当前使用 ${esc(r.source)}，首个收盘日为 ${date(r.first)}，累计 ${num(r.count,0)} 日。${r.historyNote?esc(r.historyNote)+'。':''}默认最多取 1,200 个评估日，全部区间从指标预热完成后开始。${r.gaps?'预定开盘缺失时跳过对应买入。':''}</p>
        <p class="inv-note">去掉最大单笔盈利时将其收益因子置为 1，包含尚未平仓的浮盈。该指标用于识别收益集中，不是去掉交易后重新择时的结果。</p>
      </details>`
    plot();showTab()
  }
  async function run(next){
    task?.abort();S.stopPlot?.();S.stopPlot=null
    const req=task=new AbortController()
    current=null;config=next;S.assetModel=k
    history.replaceState(null,'','#'+testLink(code,k,config.period==='validation'))
    $('#oneStar').innerHTML=fav(k)
    $('#onePeriods').innerHTML=windows()
    slot.innerHTML='<div class="panel">'+loading(['all','custom'].includes(config.period)?'正在核对历史日线、预热期和成交费用…':'正在同步已收盘日线并复算费用…')+'</div>'
    try{
      const r=await api('simulate',{code,model:k,...config},req.signal)
      if(req.signal.aborted||!alive())return
      current=r;markers=undefined;hidden='';present()
    }catch(e){
      if(!alive()||req.signal.aborted)return
      slot.innerHTML=noResult(e.message,action('retry','','重试')+action('defaults','','用默认区间','btn primary'))
    }
  }
  const change=period=>{
    if(period==='custom')return configureTest(code,config,current,run,true)
    const {start,end,...opts}=config
    run({...opts,period})
  }
  signal.addEventListener('abort',()=>task?.abort(),{once:true})
  $('#oneModel').onchange=e=>{k=e.target.value;run(config.period==='validation'?{period:'default'}:config)}
  container.onclick=e=>{
    const b=e.target.closest('[data-single]')
    if(!b)return
    const {single:a,id}=b.dataset
    if(a==='settings')return configureTest(code,config,current,run)
    if(a==='period')return change(id)
    if(a==='retry')return run(config)
    if(a==='defaults')return run({period:'default'})
    if(!current)return
    if(a==='mode'||a==='line'||a==='fills'){
      if(a==='mode')mode=id
      if(a==='line')hidden=hidden===id?'':id
      if(a==='fills')markers=b.getAttribute('aria-pressed')!=='true'
      plot()
      $(`[data-single="${a}"]${id?'[data-id="'+id+'"]':''}`,container)?.focus({preventScroll:true})
    }
    if(a==='tab'||a==='detail'){tab=id;showTab();if(a==='detail')$('.one-ledger').scrollIntoView({block:'nearest'})}
    if(a==='csv')saveCSV('观澜-'+code+'-'+k+'-'+current.start+'-'+current.end,tradeCSV(current))
  }
  S.refreshSingle=()=>{$('#oneStar').innerHTML=fav(k)}
  return run(config)
}

export async function renderSingle(code,model,period,go){
  const testing=S.page==='test',epoch=S.epoch,alive=()=>epoch===S.epoch
  if(S.info.allocations)stability??=await import('./stability.js')
  if(!alive())return
  if(!valid(code))code=personal.codes[0]||'159516'
  if(!Object.hasOwn(S.info.trends,model))model=null
  const req=new AbortController()
  S.disposePage=()=>req.abort()
  S.assetCode=code;S.assetModel=model
  const fund=S.info.library?.funds[code],kind=hk(code)?'港股':fund||/^[15]/.test(code)?'ETF':'沪深北股票'
  const heading=()=>esc(label(code))+(code===label(code)?'':'<small>'+code+'</small>')+icon('down',16)
  const title=(testing?'回测':'策略库')+action('choose','',heading(),'one-switch','aria-label="切换证券"')
  const rotation=['159516','588170','159995'].includes(code)?'test/rotation':'test/rotation/'+code
  const controls=(fund?button('page','etf/'+code,icon('funds',16)+'ETF 库','btn')+
    (S.info.allocations?button('page',rotation,'ETF 轮动','btn'):''):'')+
    (S.info.volumeFactors?button('volumeProfile',code,icon('pulse',16)+'量价','btn'):'')+
    button('page','live/quote/'+code+'/day',icon('bars',16)+'日 K','btn')+
    button('page',S.page,icon('layers',16)+(testing?'组合回测':'组合策略'),'btn')
  main().innerHTML=`<div class="invest one-page">${pageTitle(title,kind+' · '+(testing?'单只证券 · 对照买入持有':'单只证券 · 按初筛结果排列'),controls)}
    <div id="oneBody">${loading('正在分段验证策略…')}</div></div>`
  const container=$('#oneBody'),titleBtn=$('.one-switch')
  titleBtn.onclick=()=>picker(code,k=>go(testing?testLink(k,S.assetModel||'cross'):chooseLink(k)))
  if(label(code)===code){
    Promise.resolve(loadMatchNames(code)).then(()=>{if(alive())titleBtn.innerHTML=heading()}).catch(()=>{})
  }
  if(testing)return simulator(container,code,model,period,alive,req.signal)
  let report,message
  try{report=await api('match?code='+code,undefined,req.signal)}
  catch(e){message=e.message}
  if(alive())renderRules(container,code,model,report,message,req.signal)
}
