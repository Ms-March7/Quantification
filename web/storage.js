import {S,$,api,button,drawer,esc,icon,num,notify} from './ui.js'
import {defaults,folderKey,personal} from './watchlist.js'
import {KEY} from './presets.js'
import {gridKey,pollKey,readPoll} from './watchgrid.js'
import {choicesKey} from './markettools.js'
import {starKeys,fundMarkKey} from './stars.js'
import {sectionKey,sectionGroup,sectionLabel} from './sections.js'
import {layoutKey} from './layout.js'
import {chartLayouts} from './chartprefs.js'

const scopes=chartLayouts.map(layout=>layout.id)
const rootKey=k=>'gl.view.'+k
const blendKey='gl.blend.v1'
const markets=['cn','hk'],regionKey=k=>blendKey+'.'+k
const controls=[fundMarkKey,blendKey,...markets.map(regionKey),sectionKey,'gl.watch',folderKey,'gl.group','gl.period','gl.theme',layoutKey,pollKey,'gl.price',KEY,gridKey,choicesKey,...Object.values(starKeys),...scopes.map(rootKey)]

// Read only the named keys that belong to the research desk, never the whole browser profile.
export function preferences(store){
  const read=(k,initial)=>{
    const raw=store.getItem(k)
    return raw==null?initial:JSON.parse(raw)
  }
  const charts={}
  for(const scope of scopes){
    const cfg=read(rootKey(scope),null)
    if(cfg!==null)charts[scope]=cfg
  }
  const grid=read(gridKey,null),indices=read(choicesKey,null)
  const stars=Object.fromEntries(Object.entries(starKeys).map(([k,key])=>[k,read(key,[])]))
  const breadth=Object.fromEntries(markets.map(k=>[k,read(regionKey(k),null)]).filter(([,p])=>p))
  const fundMarks=read(fundMarkKey,null)
  const layout=read(layoutKey,null),sections=read(sectionKey,null),blend=read(blendKey,null)
  if(blend?.full===false)delete blend.full
  let group=store.getItem('gl.group')||'我的自选'
  if(/^u[a-z0-9]{5,32}$/.test(group)&&!sections?.some(r=>r.id===group)){
    const first=sections?.find(r=>r.show&&sectionGroup(r.id))
    group=first?sectionGroup(first.id):'我的自选'
  }
  return {stars,...(fundMarks?{fundMarks}:{}),...(Object.keys(breadth).length?{breadth}:{}),...(blend?{blend}:{}),...(sections?{sections}:{}),...(layout?{layout}:{}),folders:read(folderKey,[]),poll:readPoll(store),...(indices?{indices}:{}),...(grid?{grid}:{}),watch:read('gl.watch',[...defaults]),group,
    period:store.getItem('gl.period')||'line',theme:store.getItem('gl.theme')||'light',
    price:read('gl.price',{basis:'raw',marks:true}),plans:read(KEY,[]),charts}
}

export function restore(store,next){
  const before=new Map(controls.map(k=>[k,store.getItem(k)]))
  const after=new Map([['gl.watch',JSON.stringify(next.watch)],['gl.group',next.group],
    ['gl.period',next.period],['gl.theme',next.theme],['gl.price',JSON.stringify(next.price)],
    [KEY,JSON.stringify(next.plans)]])
  const previous=next.folders||JSON.parse(before.get(folderKey)||'[]')
  const kept=new Set(next.watch)
  after.set(folderKey,JSON.stringify(previous.map(g=>({...g,codes:g.codes.filter(k=>kept.has(k))}))))
  after.set(blendKey,next.blend?JSON.stringify(next.blend):before.get(blendKey))
  for(const k of markets){
    const key=regionKey(k)
    after.set(key,next.breadth?.[k]?JSON.stringify(next.breadth[k]):before.get(key))
  }
  after.set(fundMarkKey,next.fundMarks?JSON.stringify(next.fundMarks):before.get(fundMarkKey))
  after.set(sectionKey,next.sections?JSON.stringify(next.sections):before.get(sectionKey))
  after.set(layoutKey,next.layout?JSON.stringify(next.layout):before.get(layoutKey))
  after.set(pollKey,next.poll?JSON.stringify(next.poll):before.get(pollKey))
  // A backup from before stars existed should leave new personal choices alone.
  for(const [k,key] of Object.entries(starKeys)){
    if(next.stars)after.set(key,JSON.stringify(next.stars[k]))
    else after.set(key,before.get(key))
  }
  if(next.grid)after.set(gridKey,JSON.stringify(next.grid))
  if(next.indices)after.set(choicesKey,JSON.stringify(next.indices))
  for(const k of scopes)if(Object.hasOwn(next.charts,k))after.set(rootKey(k),JSON.stringify(next.charts[k]))
  const apply=values=>{
    for(const k of controls)if(values.get(k)==null)store.removeItem(k)
    for(const k of controls)if(values.get(k)!=null)store.setItem(k,values.get(k))
  }
  try{apply(after)}
  catch{
    try{apply(before)}
    catch{throw Error('浏览器拒绝写入，请检查存储权限后重新恢复')}
    throw Error('浏览器空间不足或禁止写入，已恢复原设置')
  }
}

export async function restoreAll(store,values,watch){
  // Check local storage first and roll back only the keys we control on file conflict.
  const before=controls.map(k=>[k,store.getItem(k)])
  restore(store,values)
  try{await watch.change('replace',values.watch,values.folders)}
  catch(e){
    for(const [k,v] of before)if(v===null)store.removeItem(k)
    for(const [k,v] of before)if(v!==null)store.setItem(k,v)
    throw e
  }
}

const mib=n=>num(n/1048576,2)+' MiB'
const size=n=>n>=1048576?mib(n):n>=1024?num(n/1024,1)+' KiB':n+' B'
const summary=v=>esc(v.watch.length+' 只自选 · '+(v.sections?v.sections.filter(r=>r.show).length+' 个可见栏目 · ':'')+(v.folders?.length?v.folders.length+' 个分组 · ':'')+(v.fundMarks?.length?v.fundMarks.length+' 个基金收藏 · ':'')+(v.stars?v.stars.indices.length+' 个星标指数 · '+v.stars.strategies.length+' 个星标策略 · ':'')+(v.indices?v.indices.length+' 个顶部指数 · ':'')+Object.keys(v.charts).length+' 个图表布局 · '+v.plans.length+' 套策略'+(v.blend?' · 多因子配置':''))
const op=(value,label,cls='btn',title='')=>button('storage',value,label,cls,title)
const line=(name,file,amount)=>`<div class="storage-item"><b>${name}</b><code>${file}</code><span>${amount}</span></div>`
const post=(action,fields={})=>api('storage',{action,...fields})
let pending=null
let seq=0
let historyTimer,historySeq=0
const working=h=>['checking','running','stopping','saving'].includes(h.phase)
export function historyCard(h,current){
  if(!h)return ''
  if(h.phase==='blocked')return `<p>${esc(h.message)}</p>`
  const busy=working(h),changed=current!==h.end
  const message=busy?esc(h.message)+(h.code?' · '+esc(h.code):''):
    h.phase==='failed'||h.phase==='paused'?esc(h.message):changed?'日线已更新，刷新后启用新区间':
    !h.sessions?'暂无新的收盘日线':`可更新至 ${esc(h.target)} · 约 ${h.sessions} 个交易日`
  const controls=busy?['running','checking'].includes(h.phase)?op('historyCancel','暂停','btn'):''
    :changed?button('reload','',icon('refresh',14)+'刷新页面','btn primary')
    :h.sessions?op('historyStart',icon('download',15)+(h.phase==='idle'?'补齐日线':'继续更新'),'btn primary')
    :op('historyStatus',icon('refresh',14)+'检查更新','btn')
  const hint=busy?'整批核对后才写入。关闭此面板仍会继续，退出本地服务将丢弃未写入的内容。':
    !changed&&h.sessions?`搜狐日线 · ${h.total} 条序列，单轮响应内容最多 ${num(h.limit/1048576,2)} MiB。仅补齐日线，分红记录按需查询。${h.phase==='failed'?'原有数据已保留。':''}`:
    '交易日 15:30 后可手动检查，按沪深 300 的完整收盘日更新。'
  return `<div class="history-header"><div><b>回测日线 · ${esc(h.end)}</b>
    <small class="${h.phase==='failed'?'warntext':''}">${message}${busy?'　'+h.done+' / '+h.total:''}</small></div>${controls}</div>
    ${busy?'<progress aria-label="更新日线" value="'+h.done+'" max="'+h.total+'"></progress>':''}
    <p>${hint}</p>`
}
function paintHistory(el,h){
  clearTimeout(historyTimer)
  if(!el||!h||!el.isConnected||!$('#drawer').open)return
  el.innerHTML=historyCard(h,S.info.end)
  if(working(h))historyTimer=setTimeout(()=>{if(el.isConnected&&$('#drawer').open)historyAction('historyStatus')},1600)
}
async function historyAction(action){
  const seq=++historySeq,el=$('#historyUpdate')
  clearTimeout(historyTimer)
  try{
    const h=await post(action)
    if(seq===historySeq)paintHistory(el,h)
  }catch(e){
    if(seq===historySeq&&el?.isConnected)el.innerHTML='<p class="warntext">无法确认更新状态 · '+esc(e.message)+'</p>'+op('historyStatus','重新检查','btn')
  }
}

function storageView(data,values){
  const b=data.breakdown,pct=Math.min(100,b.market/data.cap*100)
  const backed=!!data.revision
  const free=num(data.free/1073741824,1)+' GiB'
  const cap=num(data.cap/1048576,0)+' MiB'
  const when=backed?new Date(Number(data.revision.split('-')[0])/1e6).toLocaleString('zh-CN',
    {year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):''
  return `<div class="drawer-body storage-panel" id="storagePanel">
    <section>
      <div class="storage-lead"><div><small>本地数据 · local</small>
        <div class="storage-number">${num(data.localBytes/1048576,2)} <small>MiB</small></div></div>
        ${data.canOpen?op('open',icon('folder',16)+'打开目录','btn'):''}
      </div>
      <div class="storage-meter"><span>日线库已用 ${num(pct,1)}%</span><span>${mib(b.market)} / ${cap}</span></div>
      <progress value="${pct}" max="100" aria-label="日线库容量占比"></progress>
      <div class="storage-detail">
        ${line('日线行情','market.sqlite3',num(S.info.bars,0)+' 根')}
        ${line('分红记录','actions.json.gz',b.actions?size(b.actions):'按需查询')}
        ${b.fundamentals?line('因子财报与市值','fundamentals.json.gz',size(b.fundamentals)):''}
        ${b.breadth_cn?line('全 A 选股','breadth_cn.sqlite3 与历史分片',size(b.breadth_cn)):''}
        ${b.breadth_hk?line('全港选股','breadth_hk.sqlite3 与历史分片',size(b.breadth_hk)):''}
        ${line('回测表格','reports/',data.reports?data.reports+' 份 · '+size(b.reports):'未生成')}
        ${line('自选名单','watchlist.json',b.watchlist?size(b.watchlist):'编辑后保存')}
        ${line('设置备份','settings.json',backed?size(b.settings):'未备份')}
        ${b.localOther?line('其他本地文件','',size(b.localOther)):''}
      </div>
      ${b.breadth_cn||b.breadth_hk?'<p>全市场用量含更新中的临时文件。可在多因子选股的「数据与口径」按市场清理。</p>':''}
      <div class="storage-total"><span>项目共 ${mib(data.bytes)}</span>
        <span class="${data.free<=data.reserve?'warntext':''}">所在盘可用 ${free}</span></div>
    </section>
    ${data.history?'<section id="historyUpdate" aria-live="polite"></section>':''}
    <section>
      <h3>个人设置</h3>
      <div class="storage-summary">${values?summary(values):'暂时无法读取当前浏览器的偏好'}</div>
      <p>${data.revision===null?'设置文件路径异常，已停用写入。':backed?'上次备份 '+esc(when)+'。':'尚未备份。'}自选与自选分组自动保存在本机文件中。行情栏目及成员保存在当前浏览器，换浏览器或端口前请备份。备份还含星标及顺序、顶部指数、行情列与排序、主题、看板布局、刷新、图表、复权、策略和多因子配置。</p>
      <div class="storage-actions">
        <button class="btn primary" data-a="storage" data-v="save" ${!values||data.revision===null?'disabled':''}>${icon('download',16)}备份设置</button>
        <button class="btn" data-a="storage" data-v="restore" ${!backed?'disabled':''}>${icon('reset',16)}恢复设置</button>
      </div>
      <div id="profileStatus" role="status"></div>
    </section>
    <section class="storage-tools">
      <h3>维护</h3>
      ${op('check',icon('shield',19)+'<span><b>校验数据</b><small>核对日线、分红、财报和全市场缓存</small></span>'+icon('right',16),'menu-line')}
      ${op('release',icon('refresh',18)+'<span><b>释放内存缓存</b><small>清空服务端计算缓存，保留文件与设置</small></span>'+icon('right',16),'menu-line')}
      <div id="storageStatus" aria-live="polite"></div>
      <p>分时、五档和页面回测仅驻留内存。磁盘余量接近 2 GiB 时暂停写入。浏览器下载的文件由你自行保存。</p>
    </section>
    <div class="storage-end">${button('more','',icon('left',14)+'更多','link')}${op('refresh',icon('refresh',14)+'刷新用量','link')}</div>
  </div>`
}

async function show(){
  const request=++seq
  clearTimeout(historyTimer);historySeq++
  pending=null
  drawer('本地管理','<div id="storageLoading" class="empty"><i class="spinner"></i>正在统计空间…</div>')
  let data
  try{data=await api('storage')}
  catch(e){
    if(request===seq&&$('#storageLoading')&&$('#drawer').open)drawer('本地管理',
      `<div class="drawer-body"><p>${esc(e.message)}</p>${op('refresh','重试')}</div>`)
    return
  }
  if(request!==seq||!$('#storageLoading')||!$('#drawer').open)return
  S.info.storage=data
  let values
  try{values=preferences(localStorage);summary(values)}catch{values=null}
  drawer('本地管理',storageView(data,values),S.info.historyIssue?'日线库读取失败，请先校验数据':
    S.info.missing?'本地样本缺少 '+S.info.missing+' 条序列':'历史样本截至 '+S.info.end)
  paintHistory($('#historyUpdate'),data.history)
}

function status(text,alert=false,where='#storageStatus'){
  const el=$(where)
  if(!el)return
  el.textContent=text;el.classList.toggle('storage-alert',alert)
  el.scrollIntoView({block:'nearest'})
}

function confirmAction(mode,current,next){
  const save=mode==='save'
  const title=save?'更新已有备份':'恢复个人设置'
  const hint=save?'替换 local/settings.json，当前浏览器设置保持不变。':
     '替换本机自选和当前浏览器的观澜设置，随后刷新页面。未保存的回测参数会丢失。'
  const block=(label,item)=>`<section><h3>${label}</h3><div class="storage-summary">${item?summary(item):'当前设置无法读取'}</div>
    ${item?`<p>${esc(sectionLabel(item.sections,item.group))} · ${item.theme==='system'?'跟随系统':item.theme==='dark'?'深色':'浅色'} · ${esc(item.watch.slice(0,24).join('、')+(item.watch.length>24?' 等 '+item.watch.length+' 只':''))}</p>`:''}</section>`
  drawer(title,`<div class="drawer-body storage-panel">
    ${block('当前浏览器',current)}${block('本地备份',next.values)}
    <p>${hint}</p><div id="profileStatus" role="status"></div></div>
    <div class="drawer-foot">${op('refresh','返回','btn')}${op('confirm',save?'确认更新':'确认恢复','btn primary')}</div>`,
    '备份于 '+esc(next.saved.slice(0,16).replace('T',' ')))
}

export async function storageAction(action,button){
  if(S.info.mobile)return
  if(!action||action==='refresh')return show()
  if(button)button.disabled=true
  try{
    if(['historyStart','historyCancel','historyStatus'].includes(action))return await historyAction(action)
    if(action==='open'){
      await post('open')
    }else if(action==='release'){
      await post('release')
      delete S.breadthResults
      status('已释放服务端缓存。下次打开图表或回测时会重新计算。')
    }else if(action==='check'){
      status('正在本机逐条核对，请稍候…')
      const r=await post('check')
      const daily={ok:`日线校验通过，${num(r.series,0)} 条序列、${num(r.bars,0)} 根日线`,
        missing:'未准备本地日线',invalid:'日线校验失败，请检查历史库',partial:`日线缺少 ${r.missing} 条有效序列`}
      const rights={ok:`${num(r.distributions,0)} 条分派记录日期正常`,
        missing:'未建分红索引，可按需查询',partial:'分红索引未覆盖完整样本',invalid:'分红索引校验失败'}
      const accounts={ok:`因子财报 ${num(r.companies,0)} 只，与日线截止日一致`,
        partial:'因子财报待更新，请在多因子选股页同步',invalid:'因子财报缓存校验失败，请先保留原文件'}
      const wide=Object.entries(r.breadth||{}).map(([k,v])=>(k==='hk'?'全港':'全 A')+
        ({ok:'缓存正常',partial:'同步未完成',invalid:'缓存未通过校验'})[v]+'。').join('')
      status(daily[r.daily]+'。'+rights[r.actions]+'。'+(accounts[r.fundamentals]?accounts[r.fundamentals]+'。':'')+wide,
        r.daily!=='ok'||['invalid','partial'].includes(r.actions)||['invalid','partial'].includes(r.fundamentals)||
        Object.values(r.breadth||{}).includes('invalid'))
    }else if(action==='save'||action==='restore'){
      const revision=S.info.storage.revision
      let current
      try{current=preferences(localStorage)}catch{if(action==='save')throw Error('无法读取浏览器中的偏好')}
      if(revision){
        const backup=await post('read')
        if(!$('#storagePanel')||!$('#drawer').open)return
        pending={mode:action,current,next:backup.values,revision}
        confirmAction(action,current,backup)
        return
      }
      if(action==='save'){
        await post('save',{revision,values:current})
        if($('#storagePanel')&&$('#drawer').open)await show()
        status('已保存到 local/settings.json',false,'#profileStatus')
      }
    }else if(action==='confirm'&&pending){
      const {mode,current,next,revision}=pending
      if(current&&JSON.stringify(current)!==JSON.stringify(preferences(localStorage))){
        throw Error('浏览器设置已变化，请返回重新核对')
      }
      if(mode==='restore'){
        await restoreAll(localStorage,next,personal)
        location.replace(location.pathname+'#live')
        location.reload()
      }else{
        const result=await post('save',{revision,values:current})
        if(button?.isConnected&&$('#drawer').open)await show()
        status(result.changed?'已更新设置备份':'当前设置与备份相同，未重复写入',false,'#profileStatus')
      }
    }
  }catch(e){
    if(['save','confirm','restore'].includes(action)&&$('#profileStatus'))status(e.message,true,'#profileStatus')
    else if($('#storageStatus'))status(e.message,true)
    else notify(e.message)
  }finally{
    if(button?.isConnected)button.disabled=false
  }
}
