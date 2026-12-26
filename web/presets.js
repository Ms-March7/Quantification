// Only small, validated numerical configurations are stored. No account identifiers or market data.
import {S,isFactor,frequency,$,api,button,drawer,esc,icon,notify,date,empty} from './ui.js'

export const KEY='gl.strategies.v1'
const version='guanlan.settings.1'
const MAX=24
const cleanName=name=>typeof name==='string'?name.replace(/[\u0000-\u001F\u007F]/g,'').trim().slice(0,32):''
const shape=p=>p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).length===Object.keys(S.info.settings).length&&
  Object.entries(S.info.settings).every(([k,x])=>Object.hasOwn(p,k)&&typeof p[k]===typeof x&&
    (typeof x!=='number'||Number.isFinite(p[k])))
export function sameConfig(a,b){
  return Object.keys(S.info.settings).every(k=>a?.[k]===b?.[k])
}
export function savedItems(){
  try{
    const data=JSON.parse(localStorage.getItem(KEY)||'[]')
    return Array.isArray(data)?data.filter(r=>r&&cleanName(r.name)&&shape(r.settings)).slice(0,MAX):[]
  }catch{return []}
}
function write(items){
  if(items.length>MAX)throw Error('最多保存 24 个方案，请先移除不用的方案')
  try{localStorage.setItem(KEY,JSON.stringify(items))}
  catch{throw Error('浏览器未允许保存，请使用导出参数文件')}
}
function short(p){
  return [S.info.models[p.model],isFactor(p.model)?frequency(p.model)+'调仓':S.info.filters[p.filters],S.info.scopes[p.scope]].join(' · ')
}
function exportPlan(name,settings){
  const text=JSON.stringify({format:version,name,settings},null,2)
  const blob=new Blob([text],{type:'application/json'})
  const a=document.createElement('a')
  a.download='观澜-'+name.replace(/[\\/:*?"<>|]/g,'_')+'.json'
  if(globalThis.GuanlanMobile?.save)return globalThis.GuanlanMobile.save(a.download,text)
  a.href=URL.createObjectURL(blob)
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)
}
export function saveDialog(p){
  S.planDraft={...p}
  const name=S.info.models[p.model]+' · '+(isFactor(p.model)?frequency(p.model)+'调仓':S.info.filters[p.filters])
  drawer('保存策略',`<form id="planForm"><div class="drawer-body">
    <label>策略名称<input id="planName" value="${esc(name)}" required maxlength="32" autocomplete="off"></label>
    <p>${esc(short(p))}<br>${date(p.start)} – ${date(p.end)}　·　${p.slots} 仓　·　${isFactor(p.model)?'按排名换仓':p.hold?p.hold+' 日上限':'仅 S 退出'}</p>
    <p>保留全部参数，包括资金、窗口、仓位和费用。只存于本浏览器，可单独导出 JSON。</p>
    <p id="planError" class="warntext" role="alert"></p></div>
    <div class="drawer-foot"><button type="button" data-a="planFile" class="subtle">${icon('export',16)}导出参数文件</button>
    <button type="submit" class="btn primary">保存到本机</button></div></form>`,'我的策略')
  $('#planName').select()
}
export async function storePlan(){
  try{
    const name=cleanName($('#planName').value)
    if(!name)throw Error('请填写策略名称')
    const existing=savedItems()
    if(existing.some(r=>r.name===name))throw Error('名称已存在。请换个名称以保留原方案。')
    const checked=await api('validate',S.planDraft)
    if(!$('#planForm'))return
    write([{name,settings:checked},...existing])
    $('#drawer').close()
    notify('已保存到“我的策略”')
  }catch(e){if($('#planError'))$('#planError').textContent=e.message;else notify(e.message)}
}
function manager(){
  const items=savedItems()
  const lines=items.map((r,i)=>`<section class="saved-plan">
    <b>${esc(r.name)}</b><p>${esc(short(r.settings))}<br>${esc(date(r.settings.start))} – ${esc(date(r.settings.end))}</p>
    <div>${button('planUse',i,'载入对比','btn mini')+button('planRun',i,'运行回测','btn primary mini')+button('planFile',i,icon('export',16),'iconbtn','导出策略')+button('planDelete',i,'移除','subtle')}</div>
    </section>`).join('')
  drawer('我的策略',`<div class="drawer-body">
    <div class="saved-import"><label for="planImport" class="btn">${icon('export',15)} 导入 JSON</label>
     <input type="file" accept=".json,application/json" id="planImport" class="plan-import-input" aria-label="导入 JSON 参数文件">
     ${button('planSave','',icon('plus',15)+'保存当前方案','btn primary')}</div>
    ${lines||empty('还没有保存的方案')}
    <p>载入后可先与其他趋势规则比较。导入只读取观澜参数，不会执行文件内容。</p>
    <p id="planError" class="warntext" role="alert"></p></div>`,items.length+' / '+MAX+' · 当前浏览器')
}
export async function importPlan(file){
  try{
    if(!file)return
    if(file.size>8192)throw Error('参数文件不能超过 8 KiB')
    let parsed
    try{parsed=JSON.parse((await file.text()).replace(/^\uFEFF/,''))}
    catch{throw Error('不是有效的 JSON 文件')}
    if(parsed?.format!==version||!shape(parsed?.settings))throw Error('请使用观澜导出的完整参数文件')
    const checked=await api('validate',parsed.settings)
    if(!$('#planImport'))return
    saveDialog(checked)
    if(cleanName(parsed.name))$('#planName').value=cleanName(parsed.name)
  }catch(e){
    if($('#planError'))$('#planError').textContent=e.message
    else notify(e.message)
  }finally{if($('#planImport'))$('#planImport').value=''}
}
export async function planAction(action,v,run,go){
  const items=savedItems(),r=items[Number(v)]
  const current=S.page==='strategies'?S.lab:S.params
  if(action==='planList'){manager();return}
  if(action==='planSave'){saveDialog(current);return}
  if(action==='planFile'){
    if(v==='')exportPlan(cleanName($('#planName')?.value)||'策略',S.planDraft)
    else if(r)exportPlan(r.name,(await api('validate',r.settings)))
    return
  }
  if(!r)return
  if(action==='planDelete'){
    S.deletePlan=JSON.stringify(r)
    drawer('移除本地策略',`<div class="drawer-body"><p>确认从本机移除「${esc(r.name)}」？已导出的文件不受影响。</p></div>
    <div class="drawer-foot">${button('planList','','取消','btn')+button('planDeleteYes',v,'确认移除','btn primary')}</div>`)
  }
  if(action==='planDeleteYes'){
    if(JSON.stringify(r)!==S.deletePlan){manager();return}
    items.splice(Number(v),1)
    write(items);manager()
  }
  if(['planRun','planUse'].includes(action)){
    const cfg=await api('validate',r.settings)
    $('#drawer').close()
    if(action==='planRun'&&!S.info.available.test){go('test');return}
    if(action==='planRun')return run(cfg,true)
    S.lab=cfg;S.labPins=[cfg.model]
    go('strategies')
  }
}
