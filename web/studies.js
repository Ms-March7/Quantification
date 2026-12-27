// Daily prices stay in this dialog. No second market database or saved backtest payloads.
import {S,$,$$,outcomeLabels,api,css,drawer,esc,icon,loading,empty,opts,pct,num,tone,date} from './ui.js'
import {plot,watchPlot,line,txt,dot,grid,dash,ticks,path,poly,pos} from './plots.js'
import {studyContext,liveAction,loadStarNames,loadMatchNames,matchNames,starName} from './live.js'
import {personal,valid} from './watchlist.js'

const indexOf=k=>S.info.benchmarks?.find(r=>r.symbol===k)
const titleOf=k=>indexOf(k)?.name||starName(k)||k
const colors=['var(--blue)','var(--gold)','var(--pool)','#a467d6','#df6177','#65a23b']
const swatch=c=>`<i style="background:${c}"></i>`
const change=v=>`<b class="${tone(v)}">${pct(v)}</b>`
const action=(key,label,cls='link',v='',title='')=>`<button type="button" class="${cls}" data-op="${key}" data-id="${esc(v)}" ${title?'title="'+esc(title)+'" aria-label="'+esc(title)+'"':''}>${label}</button>`
let session,lastBatch

function end(){
  if(!session)return
  session.tasks.forEach(c=>c.abort())
  session.stop?.()
  session.group?.stop()
  session.observer.disconnect()
  session=null
}
function open(title,subtitle,content){
  end()
  drawer(title,'<section id="studies">'+content+'</section>',subtitle)
  const dialog=$('#drawer')
  const ctx=session={root:$('#studies'),tasks:new Map()}
  const close=()=>{if(session===ctx&&(!dialog.open||!ctx.root.isConnected))end()}
  ctx.observer=new MutationObserver(close)
  ctx.observer.observe(dialog,{attributes:true,attributeFilter:['open'],childList:true})
  return ctx
}
const active=ctx=>ctx===session&&ctx.root.isConnected&&$('#drawer').open

export function aligned(series,window='60'){
  if(!series.length)return {dates:[],lines:[]}
  const maps=series.map(s=>new Map(s.rows.filter(([d,c])=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(c)&&c>0)))
  let dates=[...maps[0].keys()].filter(d=>maps.every(m=>m.has(d))).sort()
  if(dates.length&&window==='ytd'){
    const year=dates.at(-1).slice(0,4)
    const first=dates.findIndex(d=>d.startsWith(year))
    dates=dates.slice(Math.max(0,first-1))
  }else if(Number(window)>0)dates=dates.slice(-Number(window)-1)
  const lines=series.map((s,i)=>({...s,values:dates.map(d=>maps[i].get(d)/maps[i].get(dates[0])-1)}))
  return {dates,lines}
}
function comparisonPlot(host,w,h,{dates,lines}){
  const all=lines.flatMap(s=>s.values)
  const scale=ticks(Math.min(-.001,...all),Math.max(.001,...all),h>290?6:4)
  const left=70,right=w-14,top=18,bottom=h-28,n=dates.length
  const x=i=>left+pos(i,n)*(right-left)
  const y=v=>top+(scale.hi-v)/(scale.hi-scale.lo)*(bottom-top)
  const ticksX=Math.min(n,Math.max(2,Math.floor((right-left)/120)+1))
  const html=scale.list.map(v=>line(left,y(v),right,y(v),v===0?dash:grid)+txt(left-9,y(v)+4,pct(v,scale.step>=.01?0:2,false),'end')).join('')+
    Array.from({length:ticksX},(_,j)=>{
      const i=Math.round(pos(j,ticksX)*(n-1))
      return txt(x(i),h-6,date(dates[i]),j===0?'start':j===ticksX-1?'end':'middle')
    }).join('')+lines.map(s=>path(poly(s.values,x,y),s.color,2)+dot(right,y(s.values.at(-1)),4,s.color)).join('')
  return plot(host,w,h,html,{left,right,count:n,keyAt:i=>dates[i],desc:'共同交易日累计涨跌幅',
    cursor:i=>({x:x(i),svg:line(x(i),top,x(i),bottom,dash)+lines.map(s=>dot(x(i),y(s.values[i]),4,s.color)).join(''),
      html:'<strong>'+date(dates[i])+'</strong>'+lines.map(s=>`<div class="study-tip">${swatch(s.color)}${esc(s.name)}${change(s.values[i])}</div>`).join('')})})
}
const windows={20:'20 日',60:'60 日',120:'120 日',250:'250 日',ytd:'年内',all:'全部'}
export function showComparison(code='',picks=[],valuation=null){
  const supported=S.info.disclosedPB&&!globalThis.GuanlanMobile
  let mode=valuation&&supported?'values':'prices',initializing=true
  const {selected,codes}=studyContext()
  const primary=valid(code)||indexOf(code)?code:selected||codes[0]||personal.codes[0]
  const other=primary==='sh000300'?codes.find(k=>k!==primary)||personal.codes[0]:'sh000300'
  const ctx=open(icon('chart',21)+(supported?'证券对比':'走势对比'),supported?'最多 6 只 · 可搜索替换':'日线收盘 · 同一起点 · 最多 6 条曲线',`
    <div class="study-bar">
      ${supported?`<div class="compare-period vg-mode" role="group" aria-label="对比方式">
        ${action('mode','股价走势','','prices')}${action('mode','估值对比','','values')}${action('mode','同期财报','','reports')}</div>`:''}
      <div class="compare-add">
      <label class="search">${icon('search',16)}<input type="search" autocomplete="off" placeholder="添加股票、ETF 或指数" aria-label="搜索对比证券" aria-controls="compareList" role="combobox" aria-expanded="false"></label>
      <div id="compareList" role="listbox" hidden></div></div>
      <div class="compare-period vg-price-tools">${Object.entries(windows).map(([k,v])=>action('window',v,'',k)).join('')}</div>
      ${supported?'<div id="valueTools" class="vg-controls" hidden></div>':''}</div>
    <div id="compareChips"></div>${supported?'<div id="valueShelf" hidden></div>':''}<div id="compareMeta" aria-live="polite"></div>
    <div id="comparePlot" class="plot"></div><div id="compareNote" class="study-note"></div>`)
  const root=ctx.root,plotBox=$('#comparePlot',root),input=$('input',root),list=$('#compareList',root)
  const entries=new Map()
  let range='60',focus=-1,choices=[]
  async function showValues(){
    const current=()=>mode!=='prices'&&active(ctx)
    const area=$('#valueShelf',root)
    if(ctx.group)return ctx.group.sync([...entries.values()],mode==='reports')
    if(ctx.importing)return
    ctx.importing=true
    css(area,loading('正在打开对比…'))
    try{
      const {groupView}=await import('./valuegroup.js')
      if(!current())return
      ctx.group=groupView(root,{primary,preferHK:primary?.length===5,...valuation},current)
      ctx.group.sync([...entries.values()],mode==='reports')
    }catch(e){
      if(current())css(area,empty('暂时无法对比，请重新打开'))
    }finally{ctx.importing=false}
  }
  function draw(){
    if(!active(ctx)||initializing)return
    ctx.stop?.()
    ctx.stop=null
    const values=mode!=='prices'
    const items=[...entries.values()],ready=items.filter(s=>s.rows)
    if(supported){
      $$('.vg-mode button',root).forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id===mode)))
      $$('.vg-price-tools,#compareMeta,#comparePlot,#compareNote',root).forEach(el=>el.hidden=values)
      $('#valueTools',root).hidden=$('#valueShelf',root).hidden=!values
    }
    input.disabled=items.length>=colors.length
    input.placeholder=input.disabled?'已选 6 只，移除后可添加':values?'输入股票名称或代码':'添加股票、ETF 或指数'
    if(values){
      css($('#compareChips',root),items.map(s=>`<div>${swatch(s.color)}<span>${esc(s.name)}</span>
        ${action('remove',icon('close',14),'iconbtn',s.code,'移除 '+s.name)}</div>`).join(''))
      showValues()
      return
    }
    const {dates,lines}=aligned(ready,range)
    const have=dates.length>=2&&lines.length>=2
    css($('#compareChips',root),items.map(s=>{
      const readyLine=lines.find(r=>r.code===s.code)
      const name=esc(s.name)
      return `<div title="${esc(s.error||s.source||s.code)}">${swatch(s.color)}<span>${name}</span>
        ${s.error?action('retry',icon('refresh',13)+'重试','link',s.code,'重试 '+s.name):!s.rows?'<i class="spinner"></i>':have?change(readyLine.values.at(-1)):''}
        ${action('remove',icon('close',14),'iconbtn',s.code,'移除 '+s.name)}</div>`
    }).join(''))
    $$('[data-op="window"]',root).forEach(b=>b.setAttribute('aria-pressed',b.dataset.id===range))
    const pending=items.filter(s=>!s.rows&&!s.error).length
    const issues=items.filter(s=>s.error||s.warning).map(s=>esc(s.name)+' · '+esc(s.error||s.warning))
    if(have){
      const latest=ready.map(s=>s.rows.at(-1)[0])
      if(new Set(latest).size>1)issues.push('各证券最新交易日不同，已取共同日期')
      const partial=Number(range)>=dates.length?' · 仅显示可用区间':''
      css($('#compareMeta',root),`<b>累计涨跌幅</b><span>${date(dates[0])} — ${date(dates.at(-1))}　${dates.length} 个共同交易日${partial}</span>`)
      ctx.stop=watchPlot(plotBox,(...args)=>comparisonPlot(...args,{dates,lines}))
    }else{
      css($('#compareMeta',root),'')
      plotBox.removeAttribute('tabindex')
      css(plotBox,pending?loading('读取收盘价…'):empty(ready.length<2?'添加两只以上有收盘价的证券进行对比':'共同交易日不足，请调整证券或区间'))
    }
    css($('#compareNote',root),(issues.length?'<div class="warntext">'+issues.join('<br>')+'</div>':'')+
      '以首个共同收盘价为 0%，只取共同交易日。股票和 ETF 按复权口径，指数按点位。A 股与港股按各自币种计算，未换汇。')
  }
  async function load(s){
    const controller=new AbortController()
    ctx.tasks.set(s.code,controller)
    s.error=''
    draw()
    try{
      const data=await api('closes?code='+encodeURIComponent(s.code),undefined,controller.signal)
      if(data.code!==s.code||!data.rows?.length)throw Error('没有可用日线')
      Object.assign(s,data)
    }catch(e){if(!controller.signal.aborted)s.error=e.message}
    if(controller.signal.aborted)return
    ctx.tasks.delete(s.code)
    draw()
  }
  function hide(){
    list.hidden=true
    input.setAttribute('aria-expanded','false')
    input.removeAttribute('aria-activedescendant')
    focus=-1
  }
  function add(k,name){
    if(!k||entries.has(k)||entries.size>=colors.length||(!valid(k)&&!indexOf(k)))return
    hide()
    input.value=''
    const color=colors.find(c=>![...entries.values()].some(s=>s.color===c))
    const entry={code:k,name:name||titleOf(k),color}
    entries.set(k,entry)
    if(mode!=='prices')draw()
    else load(entry)
  }
  function suggest(){
    if(!active(ctx)||document.activeElement!==input)return
    const q=input.value.trim()
    const options=q?matchNames(q,true):[...new Set([...codes,...personal.codes,...(S.info.benchmarks||[]).map(i=>i.symbol)])].map(k=>({code:k,name:titleOf(k)}))
    choices=options.filter(o=>!entries.has(o.code)&&(mode==='prices'||/^(?:[036][0-9]{5}|920[0-9]{3}|[0-9]{5})$/.test(o.code))).slice(0,9)
    focus=choices.length?0:-1
    css(list,choices.map((o,i)=>`<button type="button" role="option" tabindex="-1" aria-selected="${i===0}" id="compareItem${i}" data-op="choose" data-id="${esc(o.code)}"><b>${esc(o.name)}</b><small>${esc(o.code.toUpperCase())}</small>${icon('plus',15)}</button>`).join('')||'<p>没有匹配的证券</p>')
    list.hidden=false
    input.setAttribute('aria-expanded','true')
    if(focus>=0)input.setAttribute('aria-activedescendant','compareItem0')
    else input.removeAttribute('aria-activedescendant')
  }
  input.onfocus=input.oninput=()=>{
    suggest()
    const q=input.value.trim()
    const pending=loadMatchNames(q)
    pending?.then(()=>{if(q===input.value.trim())suggest()}).catch(()=>{})
  }
  input.onblur=hide
  list.onmousedown=e=>e.preventDefault()
  input.onkeydown=e=>{
    if(e.isComposing||list.hidden)return
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();hide();input.blur();return}
    if(!choices.length)return
    if(e.key==='Enter'){e.preventDefault();add(choices[focus].code,choices[focus].name);input.blur()}
    if(!['ArrowDown','ArrowUp'].includes(e.key))return
    e.preventDefault()
    list.children[focus].setAttribute('aria-selected','false')
    focus=(focus+(e.key==='ArrowDown'?1:-1)+choices.length)%choices.length
    const item=list.children[focus]
    item.setAttribute('aria-selected','true')
    item.scrollIntoView({block:'nearest'})
    input.setAttribute('aria-activedescendant',item.id)
  }
  root.onclick=e=>{
    const target=e.target.closest('[data-open-quote]')?.dataset.openQuote
    if(mode!=='prices'&&target&&entries.has(target)&&valid(target)&&!window.getSelection()?.toString()){
      $('#drawer').close()
      if(S.page==='live')liveAction('openResult',target)
      else location.hash='#live/quote/'+target+'/day'
      return
    }
    const b=e.target.closest('[data-op]')
    if(!b)return
    const {op,id}=b.dataset
    if(op==='mode'&&supported){
      if(mode===id)return
      mode=id
      hide()
      if(mode!=='prices'){
        for(const c of ctx.tasks.values())c.abort()
        ctx.tasks.clear()
      }else{
        ctx.group?.pause()
        for(const s of entries.values())if(!s.rows&&!s.error&&!ctx.tasks.has(s.code))load(s)
      }
      draw()
      return
    }
    if(op==='choose'){add(id,choices.find(r=>r.code===id)?.name);input.blur();return}
    if(op==='remove'){
      ctx.tasks.get(id)?.abort();ctx.tasks.delete(id)
      entries.delete(id)
    }
    if(op==='window')range=id
    if(op==='retry')return load(entries.get(id))
    draw()
  }
  if(picks.length)for(const item of picks)add(item.code,item.name)
  else{add(primary);add(other)}
  initializing=false
  draw()
  loadStarNames()?.then(()=>{for(const s of entries.values())if(s.name===s.code)s.name=titleOf(s.code);draw()}).catch(()=>{})
}

const labels={ok:'已通过',none:'未通过',short:'样本不足',stale:'数据待核',error:'读取失败'}
const periods={default:'最近 1200 日', '3y':'近 3 年','5y':'近 5 年',all:'全部历史'}
const catalogs={auto:'自动选择策略库',all:'扩展 38 套',base:'原版 26 套'}
export function batchSources(context,watch){
  const sources=[{id:'all',name:'全部自选',codes:watch.codes.slice()},...watch.folders.map(g=>({...g,codes:g.codes.slice()}))]
  const codes=[...new Set(context.codes.filter(valid))]
  if(codes.length&&codes.slice().sort().join()!==watch.codes.slice().sort().join())
    sources.unshift({id:'view',name:context.title+' · 当前列表',codes})
  return sources
}
export function batchChoices(d,filter='all'){
  if(d.state!=='ok')return []
  return (d.rows||[]).filter(r=>r.passed&&(filter==='all'||filter==='passed'||
    r.outcome===filter||r.outcome==='both'))
}

function batchRow(d,choices){
  const chosen=choices[0]
  const status=outcomeLabels[chosen?.outcome]||labels[d.state],names=choices.map(r=>S.info.models[r.model]||r.model)
  const hint=chosen?'相对持有，收益差 '+num((chosen.total-d.hold)*100)+' 个百分点，最大回撤差 '+num((chosen.drawdown-d.holdDrawdown)*100)+' 个百分点':''
  const reason=d.state==='short'?`可评估 ${d.available} / ${d.minEvaluation} 日`:d.reason||d.warning||''
  const model=names.length?esc(names[0])+(names.length>1?' <small>等 '+names.length+' 套</small>':''):esc(reason)
  const note=d.split?date(d.split)+' — '+date(d.end):d.end?'截至 '+date(d.end):'—'
  return `<td>${action('detail',esc(titleOf(d.code)),'link',d.code)}<small>${esc(d.code)}</small></td>
    <td><span class="batch-status ${d.state} ${chosen?.outcome||''}" title="${esc(hint)}">${status}</span></td>
    <td class="batch-choice" title="${esc(names.join('、')||reason)}">${model}</td>
    <td>${chosen?change(chosen.total):'—'}</td><td>${chosen?pct(-chosen.drawdown):'—'}</td><td>${change(d.hold)}</td>
    <td>${note}<small>${d.models?d.models+' 套 · 评估 '+d.available+' 日':''}</small></td>
    <td>${action('detail',icon('right',15),'iconbtn',d.code,'查看 '+titleOf(d.code)+' 的策略优选')}</td>`
}
// One request at a time. Pausing leaves completed symbols intact and never starts the next one.
export async function evaluateBatch(plan,read,signal,progress){
  for(const code of plan.codes){
    if(signal.aborted)return
    if(plan.done.has(code))continue
    progress(code)
    let result
    try{
      result=await read(code,signal)
      if(result?.code!==code||!Object.hasOwn(labels,result.state))throw Error('结果与证券不符')
    }catch(e){
      if(signal.aborted)return
      result={code,state:'error',reason:e.message||'请求失败'}
    }
    if(signal.aborted)return
    plan.done.set(code,result)
    progress('',result)
  }
}
export function showBatch(resume=false,context=null){
  const ctx=open(icon('target',21)+'批量优选','逐只验证 · 使用已收盘日线',`
    <div class="study-bar batch-config">
      <select id="batchGroup" aria-label="选择股票组"></select>
      <select id="batchPeriod" aria-label="回测范围"></select>
      <select id="batchCatalog" aria-label="策略库"></select><div id="batchControls"></div>
    </div>
    <div class="batch-progress"><i></i></div>
    <div id="batchStats" aria-live="polite"></div>
    <div class="batch-body"><table><thead><tr><th>证券</th><th><select aria-label="按验证结果筛选" id="batchFilter">
      <option value="all">全部结果</option><option value="passed">只看通过</option>
      <option value="return">收益领先</option><option value="risk">回撤改善</option>
      </select></th><th>首个通过策略 / 原因</th><th>验证收益</th><th>最大回撤</th><th>同期持有</th><th>验证区间</th><th></th></tr></thead><tbody></tbody></table>
      <div id="batchEmpty"></div><div id="batchPreview" hidden></div></div>
    <details class="study-note batch-method"><summary>验证口径 <span>前约 70% 初筛，后约 30% 验证 · 各股区间可能不同</span></summary>
      <p>按初筛顺序显示首套符合筛选条件的策略。收益领先指超过同期持有。回撤改善指相对减少至少 20% 且减少至少 2 个百分点。两项改善计入两类。</p>
      <p>自动模式优先使用扩展库，历史不足时回退到原版。缺少日线时联网读取。结果只留在本页，不构成投资建议。</p>
    </details>`)
  const root=ctx.root,body=$('tbody',root),box=$('.batch-body',root)
  const group=$('#batchGroup',root),period=$('#batchPeriod',root),catalog=$('#batchCatalog',root)
  const sources=resume&&lastBatch?lastBatch.sources:batchSources(context||studyContext(),personal)
  const plan=resume&&lastBatch?lastBatch:{sources,id:sources[0].id,options:{period:'default',catalog:'auto'},codes:sources[0].codes,done:new Map(),filter:'all'}
  lastBatch=plan
  css(group,opts(Object.fromEntries(sources.map(s=>[s.id,s.name+' · '+s.codes.length+' 只'])),plan.id))
  css(period,opts(periods,plan.options.period));css(catalog,opts(catalogs,plan.options.catalog))
  const filter=$('#batchFilter',root)
  filter.value=plan.filter
  function insert(d){
    const tr=body.insertRow()
    tr.dataset.code=d.code
    tr.dataset.state=d.state
    const choices=batchChoices(d,plan.filter)
    tr.hidden=plan.filter!=='all'&&!choices.length
    tr.dataset.model=choices[0]?.model||''
    tr.innerHTML=batchRow(d,choices)
  }
  const source=()=>sources.find(s=>s.id===plan.id).codes
  const preview=$('#batchPreview',root)
  function renderPreview(){
    const checked=new Set(plan.codes)
    css(preview,source().map(code=>{
      const name=esc(titleOf(code))
      return `<label title="${name} ${code}">
        <input type="checkbox" value="${code}" ${checked.has(code)?'checked':''}>
        <b>${name}</b><small>${code.length===5?'HK ':''}${code}</small></label>`
    }).join(''))
  }
  function rebuild(){
    body.replaceChildren()
    for(const d of plan.done.values())insert(d)
  }
  function update(code='',result){
    if(!active(ctx))return
    if(result)insert(result)
    const done=plan.done.size,n=plan.codes.length,running=ctx.tasks.has('batch')
    const results=[...plan.done.values()],passed=results.filter(d=>d.state==='ok').length
    const leading=results.filter(d=>batchChoices(d,'return').length).length
    const errors=results.filter(d=>d.state==='error').length
    const hint=code?'正在验证 '+esc(titleOf(code)):done===n&&n?'已完成':running?'计算中':done?'已暂停':'待开始'
    $('.batch-progress i',root).style.width=(n?done/n*100:0)+'%'
    const picking=!running&&!done
    const all=n===source().length
    $('table',box).hidden=picking
    preview.hidden=!picking
    if(picking&&!preview.childElementCount)renderPreview()
    css($('#batchStats',root),picking?
      `<strong>已选 ${n} / ${source().length} 只</strong><span>勾选本轮要验证的证券，不修改自选</span>`+
        (source().length?action('select',all?'清空选择':'全选','link'):''):
      `<strong>${hint}　${done} / ${n}</strong><span>通过 ${passed} 只 · 收益领先 ${leading} 只${errors?' · '+errors+' 只读取失败':''}</span>`+
      (running?'':action('pick','重新选股','link')) +
      (errors&&!running?action('retry','重试失败项','link'):''))
    const control=running?'暂停':!done?'开始优选':done<n?'继续优选':'重新优选'
    const controls=$('#batchControls',root)
    if(controls.dataset.label!==control){
      controls.dataset.label=control
      css(controls,action('run',icon(running?'pause':'target',16)+control,'btn '+(running?'':'primary')))
    }
    $('button',controls).disabled=!n
    for(const el of [group,period,catalog])el.disabled=running
    const msg=!source().length?'这个分组还没有股票':running&&!done?'正在读取日线…':plan.filter!=='all'&&!results.some(d=>batchChoices(d,plan.filter).length)?'暂无符合条件的证券':''
    css($('#batchEmpty',root),msg?empty(msg):'')
  }
  function pause(){
    ctx.tasks.get('batch')?.abort()
    ctx.tasks.delete('batch')
    update()
  }
  async function run(retry=false){
    if(ctx.tasks.has('batch'))return pause()
    if(retry){
      for(const [k,r] of plan.done)if(r.state==='error')plan.done.delete(k)
    }else if(plan.done.size===plan.codes.length)plan.done.clear()
    rebuild()
    const task=new AbortController()
    ctx.tasks.set('batch',task)
    try{
      await evaluateBatch(plan,(code,signal)=>api('match-summary?'+new URLSearchParams({code,...plan.options}),undefined,signal),task.signal,update)
    }finally{
      if(ctx.tasks.get('batch')===task){ctx.tasks.delete('batch');update()}
    }
  }
  root.onchange=e=>{
    if(e.target===filter){
      plan.filter=filter.value
      rebuild();box.scrollTop=0;update();return
    }
    if(ctx.tasks.has('batch'))return
    if(preview.contains(e.target)){
      plan.codes=$$('input:checked',preview).map(el=>el.value)
      update();return
    }
    if(plan.id!==group.value){
      plan.id=group.value;plan.codes=source();renderPreview()
    }
    plan.options={catalog:catalog.value,period:period.value}
    plan.done.clear();plan.filter=filter.value='all'
    rebuild();update()
  }
  root.onclick=async e=>{
    const b=e.target.closest('[data-op]'),op=b?.dataset.op
    if(op==='run'||op==='retry')return run(op==='retry')
    if(op==='select'){
      plan.codes=plan.codes.length===source().length?[]:source()
      renderPreview();update();return
    }
    if(op==='pick'){
      plan.done.clear();plan.filter=filter.value='all';box.scrollTop=0
      rebuild();renderPreview();update();return
    }
    const row=e.target.closest('tr[data-code]'),code=row?.dataset.code
    if(!code)return
    plan.scroll=box.scrollTop
    pause()
    const matcher=await import('./matcher.js')
    if(active(ctx))matcher.showMatcher({code,name:titleOf(code)},plan.options,{fromBatch:true,tab:'curve',key:row.dataset.model})
  }
  rebuild();update()
  box.scrollTop=plan.scroll||0
  loadStarNames()?.then(()=>{if(active(ctx)){rebuild();renderPreview()}}).catch(()=>{})
  return run
}
