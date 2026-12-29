import {S,$,$$,button,drawer,esc,icon,opts,modelOptions,notify,remember} from './ui.js'
import {baseLengths,panesFor,inks,newOverlays} from './technicals.js'
import {bindWindow,resized,stepped,windowOf} from './viewport.js'
import {setPriceView,bases} from './rights.js'

export const periods={day:'日 K',week:'周 K',month:'月 K',m1:'1 分钟',m5:'5 分钟',m15:'15 分钟',m30:'30 分钟',m60:'60 分钟',line:'分时',replay:'历史复盘'}
export const styles={solid:'实心 K',hollow:'空心阳线',close:'收盘线'}
const mainTypes={ma:'均线 MA',ema:'指数均线 EMA',boll:'布林带 BOLL',donchian:'唐奇安通道',...globalThis.GuanlanMobile?{}:newOverlays,none:'不叠加'}
const sizes={compact:'紧凑',normal:'标准',large:'宽松'}
const read=(scope)=>{
  try{return JSON.parse(localStorage.getItem('gl.view.'+scope))||{}}catch{return {}}
}
export const mainOptions=(scope,fund)=>scope==='replay'?{strategy:'策略参考线',...mainTypes}:
  fund==='close-index'?Object.fromEntries(Object.entries(mainTypes).filter(([k])=>['ma','ema','boll','kama','none'].includes(k))):mainTypes
const unique=list=>[...new Set(list)]
export function profile(scope,p={},fund=false){
  const source=p&&typeof p==='object'?p:{}
  const allow=panesFor(scope,fund)
  const periods=Array.isArray(source.lengths)?unique(source.lengths.filter(n=>Number.isInteger(n)&&n>0&&n<=1000)).slice(0,8):[]
  const lengths=periods.length?periods.sort((a,b)=>a-b):[...baseLengths]
  const defaults=scope==='replay'?['activity','flow']:fund==='hk-index'?['amount']:['volume']
  const panels=Array.isArray(source.panels)?unique(source.panels.filter(k=>typeof k==='string'&&Object.hasOwn(allow,k))):defaults
  const mainChoices=mainOptions(scope,fund)
  return {count:Number.isInteger(source.count)&&source.count>=0&&source.count<=100000?source.count:scope==='replay'?72:90,
    main:Object.hasOwn(mainChoices,source.main)?source.main:scope==='replay'?'strategy':'ma',
    style:fund==='close-index'?'close':Object.hasOwn(styles,source.style)?source.style:'solid',
    size:Object.hasOwn(sizes,source.size)?source.size:'normal',
    ...(source.logPrice===true&&['day','week','month','replay'].includes(scope)?{logPrice:true}:{}),
    signals:typeof source.signals==='boolean'?source.signals:scope==='replay',
    model:typeof source.model==='string'&&Object.hasOwn(S.info?.trends||{},source.model)?source.model:'',
    lengths,hidden:Array.isArray(source.hidden)?lengths.filter(n=>source.hidden.includes(n)):[],panels}
}
export const profileKey=(scope,fund)=>typeof fund==='string'?fund+'.'+scope:scope==='day'&&fund?'fund':scope
// One list describes every saved layout, including instruments with restricted chart data.
const allPeriods=Object.keys(periods).filter(p=>p!=='replay')
const longer=['day','week','month']
export const chartLayouts=[
  ['股票与基金',false,allPeriods],['港股与 ETF',true,['day']],
  ['内地指数','index',allPeriods],['港股指数','hk-index',[...longer,'line']],
  ['收盘指数','close-index',longer],['个股复盘',false,['replay']]
].flatMap(([group,fund,scopes])=>scopes.map(scope=>({
  id:profileKey(scope,fund),scope,fund,group,
  label:scope==='replay'?'个股复盘':(scope==='day'&&!fund?'沪深北股票':group)+' · '+periods[scope]
})))
export function hasProfile(scope,fund=false){return !!Object.keys(read(profileKey(scope,fund))).length}
export function loadProfile(scope,fund=false){return profile(scope,read(profileKey(scope,fund)),fund)}
export function saveProfile(scope,p,fund=false){
  const cfg=profile(scope,p,fund)
  remember('gl.view.'+profileKey(scope,fund),JSON.stringify(cfg))
  return cfg
}
export function panelAction(panels,action,i,v,options){
  const next=[...panels]
  if(action==='add'){
    const available=Object.keys(options).filter(k=>!next.includes(k))
    const k=available.includes(v)?v:['volume','macd','kdj','rsi','amount'].find(k=>available.includes(k))||available[0]
    if(k)next.push(k)
  }else if(i>=0&&i<next.length){
    if(action==='remove')next.splice(i,1)
    else if(action==='choose'&&Object.hasOwn(options,v)){
      const j=next.indexOf(v)
      if(j>=0)next[j]=next[i]
      next[i]=v
    }else if(action==='up'&&i>0)[next[i-1],next[i]]=[next[i],next[i-1]]
    else if(action==='down'&&i+1<next.length)[next[i],next[i+1]]=[next[i+1],next[i]]
  }
  return next
}
export function chartTools(){
  return `<div class="chart-tools">${button('chartOptions','',icon('sliders',16)+(globalThis.GuanlanMobile?'<span>设置</span>':'<span>图表设置</span>'),'chart-options','图表设置')+
    button('expandChart','',icon('expand',16),'chart-expand','展开或收起图表 · F')}</div>`
}
export function zoomBar(){
  return `<div class="chart-zoom">
    ${button('shiftTape','out',icon('minus',15),'zoom-icon','缩小，显示更多 K 线')}
    <label title="输入可见 K 线根数，回车生效"><input id="barCount" type="number" min="1" inputmode="numeric" step="1" aria-label="可见 K 线根数"><span id="barLimit"></span></label>
    ${button('shiftTape','in',icon('plus',15),'zoom-icon','放大，显示更少 K 线')}
    ${button('shiftTape','all','全部','zoom-all','查看全部 K 线')}</div>`
}
export function scrubBar(){
  return `<div class="window-rail">${button('shiftTape','back',icon('left',16),'zoom-icon','向过去移动一屏')}
     <input id="barOffset" type="range" step="1" min="0" aria-label="平移可见区间">
     ${button('shiftTape','ahead',icon('right',16),'zoom-icon','向最近移动一屏')}
     ${button('shiftTape','now',icon('reset',14)+'最新','to-now','回到最新交易日')}</div>`
}
// The end of the initial page need not be the start of the instrument's history.
export const canExtend=view=>['recent','loading','partial'].includes(view?.history)
export function zoomCount(view,next,all=false,requested=0){
  if(all)return 0
  if(canExtend(view)){
    if(requested>=view.total&&requested<=100000)return requested
    if(next.count===view.total&&next.count>view.count)return 0
  }
  return next.count
}
export function updateZoom(view){
  const {count,total,skip,start,history}=view
  const more=canExtend(view),pending=history==='loading'
  const input=$('#barCount'),scroll=$('#barOffset')
  if(!input)return
  input.max=more?100000:total
  input.disabled=!total
  if(document.activeElement!==input)input.value=total?count:''
  const limit=$('#barLimit')
  limit.textContent='/ '+(total||'—')+(more?'+':'')
  limit.title=more?'已加载 '+total+' 根，点「全部」读取早期日线':'共 '+total+' 根'
  const buttons={back:!start,ahead:!skip,now:!skip,in:count<=1,out:count>=total,all:count>=total&&(!more||pending)}
  for(const b of $$('[data-a="shiftTape"]'))b.disabled=buttons[b.dataset.v]
  if(scroll){
    scroll.max=total-count;scroll.value=start
    scroll.disabled=count===total
    scroll.style.setProperty('--begin',100*start/(total||1)+'%')
    scroll.style.setProperty('--end',100*(start+count)/(total||1)+'%')
    scroll.setAttribute('aria-valuetext',total?`第 ${start+1} 到 ${start+count} 根，共 ${total} 根`:'等待数据')
  }
}
export function paneButtons(scope,p,fund=false){
  const available=panesFor(scope,fund)
  return `<div class="pane-buttons">
   ${button('chartOptions','panels',icon('layers',15)+'副图 <b>'+p.panels.length+'</b> '+icon('down',13),'pane-settings','设置副图内容、数量与顺序')}
   <button class="pane-add" data-a="paneAdd" title="增加一幅副图" aria-label="增加副图" ${p.panels.length===Object.keys(available).length?'disabled':''}>${icon('plus',15)}</button></div>`
}
export function bindSize(el,p){
  el.dataset.density=p.size
  el.style.setProperty('--panes',String(p.panels.length))
  el.classList.toggle('no-panes',p.panels.length===0)
}
export function expandChart(host,on=!host.classList.contains('expanded')){
  host.classList.toggle('expanded',on)
  const b=$('.chart-expand',host)
  if(b){b.innerHTML=icon(on?'collapse':'expand',16);b.setAttribute('aria-pressed',String(on))}
  if(on)host.scrollTop=0
}
export function bindChartKeys(panel){
  const key=e=>{
    if($('#drawer')?.open||e.key!=='Escape'||!panel.classList.contains('expanded'))return
    expandChart(panel,false)
  }
  document.addEventListener('keydown',key)
  return ()=>document.removeEventListener('keydown',key)
}

const segments=(name,choices,value)=>`<div class="pref-pick">${Object.entries(choices).map(([k,label])=>
  `<label><input type="radio" name="${name}" value="${k}" ${k===value?'checked':''}><span>${label}</span></label>`).join('')}</div>`
export const allowedBasis=(scope,fund)=>typeof fund!=='string'&&['day','week','month','replay'].includes(scope)
export function chartSettings({scope,view,cfg,fund=false,hk=false,panelsFirst=false,label,apply}){
  const replay=scope==='replay',intra=scope==='line',daily=scope==='day'&&!fund
  const choices=panesFor(scope,fund)
  const main=mainOptions(scope,fund)
  const cap=view?.total||0,more=canExtend(view)
  let draft=profile(scope,cfg,fund),basis=S.adjust,marks=S.marks
  function show(){
    const count=windowOf(cap,draft.count).count
    const steps=unique([...(cap<=30?[3,5,10,15]:[15,30,60,120,250,500])].filter(n=>n<cap)).slice(0,4)
    const span=cap?`<section class="pref-range">
       <div><h3>可见 K 线</h3><label><input name="count" type="number" step="1" min="1" max="${more?100000:cap}" value="${count}" inputmode="numeric" required aria-label="显示 K 线根数"><span> / ${cap}${more?'+':''} 根</span></label></div>
       <div class="pref-spans">${[...steps,cap].map(n=>`<button type="button" data-count="${n}" aria-pressed="${count===n}">${n===cap?'全部':n+' 根'}</button>`).join('')}</div>
     </section>`:''
    const panels=`<section id="paneEditor">
       <div class="pref-top"><h3>副图 <small id="paneCount"></small></h3>
       <div><button type="button" data-pane="clear">清空</button><button type="button" class="link" data-pane="add">${icon('plus',15)}添加副图</button></div></div>
       <div id="panelList"></div>
     </section>`
    const price=intra?'':`<section>
       <h3>主图</h3>${fund==='close-index'?'<small>该指数只发布收盘点位，主图显示收盘线</small>':segments('style',styles,draft.style)}
       <div class="pref-pair"><label>主图指标<select name="main">${opts(main,draft.main)}</select></label>
       ${allowedBasis(scope,fund)?'<label>价格口径<select name="basis">'+opts(bases,basis)+'</select></label>':''}</div>
       <div id="periodEditor"></div>
       ${['day','week','month','replay'].includes(scope)?`<label class="toggle-row" title="适合查看长周期。出现非正数时自动使用线性坐标。">对数坐标 · 等幅涨跌等高<input type="checkbox" name="logPrice" ${draft.logPrice?'checked':''}></label>`:''}
       ${allowedBasis(scope,fund)&&!hk?`<label class="toggle-row">分红与除权标记<input type="checkbox" name="marks" ${marks?'checked':''}></label>`:''}
       ${daily||replay?`<label class="toggle-row">G / S 趋势标记<input type="checkbox" name="signals" ${draft.signals?'checked':''}></label>`:''}
       ${daily?`<label class="study-model">信号模型<select name="model">${modelOptions({'':'跟随策略库',...S.info.trends},draft.model)}</select></label>`:''}
     </section>`
    const content=`<form id="chartPrefs"><div class="drawer-body">
     ${panelsFirst?panels:''}${intra?'':span}${price}${panelsFirst?'':panels}
     <section><h3>图表高度</h3>${segments('size',sizes,draft.size)}
     ${!intra?'<p class="hint-gestures">滚轮或双指缩放，左右拖动查看历史。按 F 展开图表，双击操作可在看板布局中设置。</p>':''}</section>
     </div><div class="drawer-foot"><button type="button" class="subtle" id="prefReset">${icon('reset',15)}恢复默认</button>
     <button type="submit" class="btn primary">应用设置 ${icon('check',16)}</button></div></form>`
    drawer('图表设置',content,(label||periods[scope])+' · 按周期记住布局')
    const form=$('#chartPrefs'),fields=form.elements
    function paneList(){
      $('#paneCount').textContent=draft.panels.length+' 幅'
      $('[data-pane="clear"]').disabled=!draft.panels.length
      $('[data-pane="add"]').disabled=draft.panels.length>=Object.keys(choices).length
      $('#panelList').innerHTML=draft.panels.map((k,i)=>`<div class="pane-row">
        <small>${i+1}</small><select aria-label="第 ${i+1} 幅副图" data-index="${i}">${opts(choices,k)}</select>
        <button type="button" data-pane="up" data-index="${i}" aria-label="上移" ${i===0?'disabled':''}>${icon('up',16)}</button>
        <button type="button" data-pane="down" data-index="${i}" aria-label="下移" ${i===draft.panels.length-1?'disabled':''}>${icon('down',16)}</button>
        <button type="button" data-pane="remove" data-index="${i}" aria-label="移除${choices[k]}">${icon('close',16)}</button></div>`).join('')||'<p>仅显示主图，可随时添加成交量或技术指标。</p>'
    }
    function maEditor(){
      if(intra)return
      const list=$('#periodEditor'),type=fields.main.value
      if(type!=='ma'&&type!=='ema'){
        list.innerHTML=type==='boll'?'<p>20 期收盘均价，上下各 2 个标准差。</p>':type==='donchian'?'<p>上轨取此前 20 根最高价，下轨取此前 10 根最低价。</p>':''
        return
      }
      list.innerHTML=`<div class="length-list">${draft.lengths.map((n,i)=>`<button type="button" style="--ink:${inks[i]}" data-length="${n}" aria-label="移除 ${n} 期均线">${type.toUpperCase()}${n} ${icon('close',12)}</button>`).join('')}
      ${draft.lengths.length===8?'':`<div><input type="number" id="periodNew" placeholder="周期" min="1" max="1000" step="1" inputmode="numeric" aria-label="新均线周期"><button type="button" id="addPeriod" aria-label="添加均线">${icon('plus',16)}</button></div>`}</div>`
    }
    function addPeriod(){
      const input=$('#periodNew')
      if(!input)return true
      const n=Number(input.value)
      input.setCustomValidity(!Number.isInteger(n)||n<1||n>1000?'请输入 1 到 1000 的整数':draft.lengths.includes(n)?'已有这条均线':'')
      if(!input.reportValidity())return false
      draft.lengths.push(n);draft.lengths.sort((a,b)=>a-b);maEditor();return true
    }
    function spanChanged(){
      for(const b of $$('[data-count]',form))b.setAttribute('aria-pressed',String(+b.dataset.count===+fields.count.value))
    }
    paneList();maEditor()
    form.addEventListener('input',e=>{
      if(e.target.id==='periodNew')e.target.setCustomValidity('')
      if(e.target.name==='count')spanChanged()
    })
    form.addEventListener('change',e=>{
      const el=e.target
      if(el.name==='main'){draft.hidden=[];maEditor()}
      if(el.dataset.index!=null){
        draft.panels=panelAction(draft.panels,'choose',+el.dataset.index,el.value,choices)
        paneList()
      }
    })
    form.addEventListener('keydown',e=>{
      if(e.key==='Enter'&&e.target.id==='periodNew'){e.preventDefault();addPeriod()}
    })
    form.addEventListener('click',e=>{
      const b=e.target.closest('button')
      if(!b||b.type==='submit')return
      if(b.id==='prefReset'){draft=profile(scope,{},fund);basis='raw';marks=true;show();return}
      const {count,pane,index,length}=b.dataset
      if(count){draft.count=+count===cap?0:+count;fields.count.value=count;spanChanged()}
      if(pane){
        draft.panels=pane==='clear'?[]:panelAction(draft.panels,pane,+index,null,choices)
        paneList()
      }
      if(length){
        draft.lengths=draft.lengths.filter(n=>n!==+length)
        if(!draft.lengths.length){fields.main.value='none';draft.lengths=[...baseLengths]}
        maEditor()
      }
      if(b.id==='addPeriod')addPeriod()
    })
    form.addEventListener('submit',e=>{
      e.preventDefault()
      if($('#periodNew')?.value&&!addPeriod())return
      draft.size=fields.size.value
      if(!intra){
        draft.style=fields.style?.value||'close';draft.main=fields.main.value
        if(cap&&+fields.count.value!==count)draft.count=+fields.count.value===cap?0:+fields.count.value
        if(allowedBasis(scope,fund))setPriceView(fields.basis.value,fields.marks?.checked??S.marks)
        if(fields.logPrice)draft.logPrice=fields.logPrice.checked
        if(daily||replay)draft.signals=fields.signals.checked
        if(daily)draft.model=fields.model.value
      }
      $('#drawer').close()
      apply(saveProfile(scope,draft,fund))
    })
  }
  show()
}

// Scope all chart controls to one stable panel. Redrawing an SVG never resets a drag or an edited number.
export function bindViewer(panel,{state,move,apply,reset}){
  // Share the current viewport and apply callback with the desktop settings window.
  const active=()=>({...state(),apply})
  S.activeChart=active
  const ac=new AbortController(),target=$('.plot',panel)
  const on=(type,fn)=>panel.addEventListener(type,fn,{signal:ac.signal})
  const expand=()=>expandChart(panel)
  const unbind=bindWindow(target,{get:()=>state().view,set:move,reset,expand})
  const unkey=bindChartKeys(panel)
  const edit=(action,index,v)=>{
    const {scope,cfg,fund}=state()
    const panels=panelAction(cfg.panels,action,index,v,panesFor(scope,fund))
    apply(saveProfile(scope,{...cfg,panels},fund))
  }
  on('click',e=>{
    const b=e.target.closest('[data-a]')
    if(!b||b.disabled)return
    const {a,v}=b.dataset
    const {scope,cfg,view,fund,hk,anchor}=state()
    switch(a){
      case 'shiftTape':
        if(view)move(stepped(view,v,anchor),v==='all')
        break
      case 'expandChart':expand();break
      case 'chartOptions':chartSettings({scope,cfg,view,fund,hk,apply,panelsFirst:v==='panels'});break
      case 'paneAdd':edit('add');break
      case 'paneRemove':edit('remove',+v);break
      default:return
    }
    e.stopPropagation()
  })
  on('keydown',e=>{
    if(e.target.id!=='barCount')return
    if(e.key==='Enter'){e.preventDefault();e.target.blur()}
    if(e.key==='Escape'){e.target.value=state().view?.count??'';e.target.blur();e.stopPropagation()}
  })
  on('input',e=>{
    if(e.target.id!=='barOffset')return
    const {view}=state()
    if(view)move(windowOf(view.total,view.count,view.total-view.count-Number(e.target.value)))
  })
  on('change',e=>{
    const el=e.target
    if(el.matches('.panel-select'))edit('choose',Number(el.dataset.index),el.value)
    if(el.id!=='barCount')return
    const {view,anchor}=state()
    if(!view)return
    const n=Number(el.value)
    const requested=Number.isInteger(n)&&n>0&&n<=100000?n:0
    const next=resized(view,requested||view.count,anchor)
    el.value=next.count
    move(next,false,requested)
  })
  return ()=>{if(S.activeChart===active)S.activeChart=null;unbind();unkey();ac.abort()}
}
