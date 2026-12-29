// Desktop settings share the controls and storage keys of each original screen.
import {S,$,$$,button,drawer,esc,icon,num,opts,study} from './ui.js'
import {watchPreferences,setWatchPreference,liveAction,periods} from './live.js'
import {fields,labels,gridModes,speeds} from './watchgrid.js'
import {allowedBasis,chartLayouts,chartSettings,loadProfile,mainOptions,profileKey,saveProfile,styles} from './chartprefs.js'
import {bases,setPriceView} from './rights.js'
import {getLayout,saveLayout} from './layout.js'
import {paneNames} from './technicals.js'

const sections={
  appearance:['monitor','外观与刷新'],
  layout:['layers','看板布局'],
  quotes:['pulse','行情列表'],
  chart:['bars','K 线与副图'],
  data:['database','策略与数据']
}
const row=(title,control,hint='')=>`<div class="setting-row"><div><b>${title}</b>${hint?' <small>'+esc(hint)+'</small>':''}</div>${control}</div>`
const picker=(name,value,items,label)=>`<select name="${name}" aria-label="${label}">${opts(items,value)}</select>`
const radios=(name,value,items,label)=>`<div class="setting-radio" role="radiogroup" aria-label="${label}">${Object.entries(items).map(([key,text])=>
  `<label><input type="radio" name="${name}" value="${key}" ${key===String(value)?'checked':''}><span>${text}</span></label>`).join('')}</div>`
const toggle=(name,on,label)=>`<input class="setting-switch" type="checkbox" role="switch" name="${name}" ${on?'checked':''} aria-label="${label}">`
const edit=(key,label='编辑')=>`<button type="button" class="setting-edit" data-edit="${key}">${label} ${icon('right',14)}</button>`

function appearancePage(p){
  const themes={light:['sun','浅色'],dark:['moon','深色'],system:['monitor','跟随系统']}
  const samples=Object.entries(themes).map(([key,[pic,name]])=>`<label>
    <input name="theme" type="radio" value="${key}" ${key===S.theme?'checked':''}>
    <span class="theme-example ${key}" aria-hidden="true">
      <span class="theme-rail"></span>
      <svg viewBox="0 0 96 44" fill="none">
        <path d="M0 10h96M0 23h96M0 36h96" stroke="currentColor" opacity=".18"/>
        <path d="m0 32 9-9 7 3 9-13 10 6 8-2 7 7 10-10 7 4 12-11 7 3 10-8v42H0Z" fill="currentColor" opacity=".13"/>
        <path d="m0 32 9-9 7 3 9-13 10 6 8-2 7 7 10-10 7 4 12-11 7 3 10-8" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/>
      </svg>
    </span>
    <span class="theme-title">${icon(pic,15)}${name}${icon('check',15)}</span></label>`).join('')
  return `<h3>界面主题</h3><div class="theme-list" role="radiogroup" aria-label="界面主题">${samples}</div>
    <h3>行情偏好</h3>
    ${row('盘中刷新',radios('delay',p.auto?p.delay:'pause',{...speeds,pause:'暂停'},'盘中刷新间隔'))}
    ${row('行情提醒',button('alerts','',icon('bell',15)+'管理提醒','setting-edit'),'价格、涨跌幅、均线穿越 · 仅在本页提示')}
    ${row('个股图表周期',picker('period',p.period,periods,'个股图表周期'),'在看板切换周期后，沿用最新选择')}
    <p class="setting-help">${icon('info',15)}<span>仅在行情页可见且处于连续交易时定时刷新。暂停后，仍可手动更新行情。</span></p>`
}
function quotesPage({grid,indices}){
  const keys=fields(grid),preview=keys.slice(0,4).map(k=>labels[k]).join('、')
  return `<h3>列表显示</h3>
    ${row('行距',radios('compact',grid.compact?'tight':'normal',{normal:'标准',tight:'紧凑'},'行情行距'))}
    ${row('日内价格位置',toggle('showRange',grid.showRange,'日内价格位置'),'用圆点标出最新价在日内高低点之间的位置')}
    ${row('自选分时图',toggle('showSpark',grid.showSpark,'自选分时图'),'按需加载可见行，分时图仅在内存中保留')}
    ${row('显示港股',toggle('market',grid.market!=='cn','显示港股'),'在自选与行业分组中显示港股')}
    <h3>栏目、数据列与指数</h3>
    ${row('行情栏目',button('sections','my','编辑栏目 '+icon('right',14),'setting-edit'),'增减、改名、排序和编辑各栏证券')}
    ${row('行情模板',radios('mode',grid.mode,gridModes(grid),'行情模板'))}
    ${row('行情列与顺序',edit('grid','编辑列'),preview+(keys.length>4?'等 '+keys.length+' 项':''))}
    ${row('顶部指数',edit('indices','选择指数'),indices?'当前显示 '+indices+' 个，可拖动排序':'当前没有显示指数')}`
}

function currentChart(){
  const view=S.activeChart?.()
  return view?.cfg?{...view,id:profileKey(view.scope,view.fund)}:null
}
// Editing a different period must not switch the current quote or overwrite its layout.
export function chartTarget(id,active=currentChart()){
  const target=chartLayouts.find(x=>x.id===(id||active?.id))||chartLayouts[0]
  const current=target.id===active?.id,basis=S.adjust,marks=S.marks
  const cfg=current?active.cfg:loadProfile(target.scope,target.fund)
  return {...target,cfg,view:current?active.view:null,hk:current&&active.hk,
    apply(next){
      if(current)active.apply(next)
      else if(active&&allowedBasis(active.scope,active.fund)&&(basis!==S.adjust||marks!==S.marks))active.apply(active.cfg)
    }}
}
function chartPage(target){
  const {scope,fund,cfg,id}=target
  const intra=scope==='line',close=fund==='close-index'
  const choices=Object.fromEntries(chartLayouts.map(x=>[x.id,x.label]))
  const main=mainOptions(scope,fund)[cfg.main]
  const ma=['ma','ema'].includes(cfg.main)?' '+cfg.lengths.filter(n=>!cfg.hidden.includes(n)).join(' / '):''
  const panes=cfg.panels.map(k=>paneNames[k])
  const count=`<div class="setting-count"><input type="number" inputmode="numeric" name="count" aria-label="可见 K 线根数" min="1" max="100000" step="1" placeholder="全部" value="${cfg.count||''}"><span>根</span>
    <button type="button" data-edit="all" aria-pressed="${!cfg.count}">全部</button></div>`
  return `<div class="setting-scope"><h3>图表布局</h3>${picker('layout',id,choices,'选择图表布局')}</div>
    ${intra||close?'':row('K 线样式',radios('style',cfg.style,styles,'K 线样式'))}
    ${['day','week','month','replay'].includes(scope)?row('对数坐标',toggle('logPrice',cfg.logPrice,'对数坐标'),'相同比例的涨跌占相同高度，便于看长周期'):''}
    ${intra?'':row('可见根数',count,'超出已有数据时显示全部')}
    ${allowedBasis(scope,fund)?row('价格口径',radios('basis',S.adjust,bases,'价格口径')):''}
    ${allowedBasis(scope,fund)&&!target.hk?row('分红与除权标记',toggle('marks',S.marks,'分红与除权标记'),'适用于提供分派记录的沪深证券'):''}
    ${close?'<p class="setting-help">该类指数仅提供收盘点位，主图显示收盘线。</p>':''}
    <h3>指标与副图</h3>
    ${intra?'':row('主图指标',edit('main','编辑主图'),main+ma)}
    ${row('副图 · '+panes.length+' 幅',edit('panels','增减与排序'),panes.length?panes.join('、'):'当前仅显示主图')}
    ${intra?row('分时图布局',edit('main','调整高度')):''}`
}

function layoutPage(){
  const p=getLayout()
  const width=(name,label,steps)=>{
    const values=[...new Set([...steps,p[name]])].filter(Boolean).sort((a,b)=>a-b)
    return picker(name,p[name],{0:'自动',...Object.fromEntries(values.map(n=>[n,n+' px']))},label)
  }
  return `<h3 class="reset-section">看盘偏好${edit('defaults','恢复本页默认')}</h3>
    ${row('行情字号',radios('font',p.font,{small:'小',normal:'标准',large:'大'},'行情字号'),'行情列表、报价和盘口')}
    ${row('涨跌配色',radios('colors',p.colors,{red:'红涨绿跌',green:'绿涨红跌'},'涨跌配色'))}
    ${row('双击图表',radios('double',p.double,{reset:'还原范围',expand:'展开图表'},'双击图表'))}
    ${row('恢复上次页面',toggle('resume',p.resume,'恢复上次页面'),'从首页启动时继续查看上次的证券或页面')}
    <h3>详情页宽度</h3>
    <div class="board-setting">${row('左侧列表',width('left','左侧列表宽度',[240,280,320,380,440]))}
    ${row('右侧盘口',width('right','右侧盘口宽度',[220,260,300,340,380]))}</div>
    <p class="setting-help">${icon('info',15)}<span>窗口宽于 1080 px 时可拖动分隔线，双击分隔线还原。</span></p>`
}
function dataPage(){
  const data=S.info.storage,params=['replay','cases'].includes(S.page)?study():S.params
  const ready=S.info.available.test,model=S.info.models[params.model]
  const link=(name,title)=>button(name,'',title+' '+icon('right',14),'setting-edit')
  const used=data.breakdown.market/1048576,cap=data.cap/1048576
  return `<h3>策略与回测</h3>
    ${row('回测参数',ready?link('settings','调整参数'):link('setup','准备日线'),
      ready?model+' · '+params.start+' 至 '+params.end:'需要先在本机准备历史日线')}
    ${row('我的策略',link('planList','管理策略'),'查看保存的方案，导入或导出参数')}
    <h3>本地数据</h3>
    <div class="setting-usage"><div><b>日线库</b><span>${num(used,2)} / ${num(cap,0)} MiB</span></div>
      <progress aria-label="日线库用量" max="${cap}" value="${Math.min(used,cap)}"></progress>
      <small>本地数据共 ${num(data.localBytes/1048576,2)} MiB，分时和五档仅保存在内存中。</small></div>
    ${row('本地管理',link('storage','管理与备份'),'更新回测日线、备份与恢复设置、校验数据')}
    <p class="setting-help">${icon('info',15)}<span>自选自动保存到本机。更换浏览器前，请在本地管理中备份偏好和策略。</span></p>`
}

export function showPreferences(initial,setTheme){
  const [page,layout]=(initial||'').split('/')
  let section=Object.hasOwn(sections,page)?page:'appearance',layoutId=layout,target
  const tabs=Object.entries(sections).map(([key,[pic,title]])=>
    `<button role="tab" id="setting-${key}" aria-controls="preferencePage" data-section="${key}">${icon(pic,17)}${title}</button>`).join('')
  drawer('设置',`<div id="workspaceSettings">
    <div class="setting-body">
      <div class="setting-tabs" role="tablist" aria-label="设置分类" aria-orientation="vertical">${tabs}</div>
      <div id="preferencePage" role="tabpanel" tabindex="0"></div>
    </div>
    <div class="setting-foot"><span id="preferenceStatus" role="status">${icon('check',15)}常用偏好自动保存到此浏览器</span>
      ${button('close','','完成','btn primary')}</div></div>`)
  const root=$('#workspaceSettings'),list=$$('[role=tab]',root),panel=$('#preferencePage')
  function render(focus=false){
    if(section==='chart')target=chartTarget(layoutId)
    root.dataset.section=section+(section==='chart'?'/'+target.id:'')
    panel.setAttribute('aria-labelledby','setting-'+section)
    for(const tab of list){
      const selected=tab.dataset.section===section
      tab.setAttribute('aria-selected',String(selected))
      tab.tabIndex=selected?0:-1
      if(selected&&focus)tab.focus({preventScroll:true})
    }
    const p=watchPreferences()
    panel.innerHTML=section==='appearance'?appearancePage(p):section==='quotes'?quotesPage(p):
      section==='chart'?chartPage(target):section==='layout'?layoutPage():dataPage()
    panel.scrollTop=0
  }
  function saved(){
    const el=$('#preferenceStatus')
    if(!el||el.classList.contains('warntext'))return
    el.innerHTML=icon('check',15)+'已保存到此浏览器'
  }
  function changeChart(patch){
    target.cfg=saveProfile(target.scope,{...target.cfg,...patch},target.fund)
    target.apply(target.cfg)
    saved()
  }
  function setCount(field,all=false){
    if(!all&&!field.checkValidity()){
      field.reportValidity()
      field.value=target.cfg.count||''
      return
    }
    const count=all?0:Number(field.value)
    if(count!==target.cfg.count)changeChart({count})
    field.value=count||''
    $('[data-edit=all]',panel).setAttribute('aria-pressed',String(!count))
  }
  root.onkeydown=e=>{
    const tab=e.target.closest('[role=tab]')
    if(tab&&['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
      e.preventDefault()
      const delta=['ArrowUp','ArrowLeft'].includes(e.key)?-1:1
      const i=e.key==='Home'?0:e.key==='End'?list.length-1:(list.indexOf(tab)+delta+list.length)%list.length
      section=list[i].dataset.section;render(true)
    }else if(e.target.name==='count'&&e.key==='Enter'){
      e.preventDefault();setCount(e.target);e.target.select()
    }
  }
  root.onclick=e=>{
    const b=e.target.closest('button')
    if(!b)return
    const {section:key,edit}=b.dataset
    if(key){section=key;render(true);return}
    if(edit==='defaults'&&section==='layout'){saveLayout(null);render();saved();return}
    if(edit==='grid'||edit==='indices')liveAction(edit==='grid'?'gridSettings':'chooseIndices','')
    if(edit==='panels'||edit==='main')chartSettings({...target,panelsFirst:edit==='panels'})
    if(edit==='all')setCount($('[name=count]',panel),true)
  }
  root.onchange=e=>{
    const el=e.target,{name,value}=el
    if(!name)return
    if(section==='layout'){
      saveLayout({[name]:el.type==='checkbox'?el.checked:['left','right'].includes(name)?Number(value):value})
      saved();return
    }
    if(name==='layout'){
      layoutId=value;render();$('[name=layout]',panel).focus({preventScroll:true});return
    }
    if(name==='theme')setTheme(value)
    else if(name==='count')return setCount(el)
    else if(name==='style')return changeChart({style:value})
    else if(name==='logPrice')return changeChart({logPrice:el.checked})
    else if(name==='basis'||name==='marks'){
      setPriceView(name==='basis'?value:S.adjust,name==='marks'?el.checked:S.marks)
      const active=currentChart()
      if(active&&allowedBasis(active.scope,active.fund))active.apply(active.cfg)
    }else{
      const next=name==='compact'?value==='tight':['showRange','showSpark'].includes(name)?el.checked:
        name==='market'?(el.checked?'all':'cn'):value
      setWatchPreference(name,next)
      if(name==='period')layoutId=currentChart()?.id||next
      if(name==='mode'||name==='market'){
        const scroll=panel.scrollTop
        render()
        panel.scrollTop=scroll
        $('input[name='+name+']'+(name==='mode'?':checked':''),panel)?.focus({preventScroll:true})
      }
    }
    saved()
  }
  render(true)
}
