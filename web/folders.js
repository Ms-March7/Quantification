import {$,$$,button,drawer,esc,icon,notify} from './ui.js'
import {personal,valid,symbol} from './watchlist.js'
import {activeFolder,editWatch,loadStarNames,matchNames,openFolder,starName} from './live.js'

const control=(action,key,text,cls='link')=>`<button type="button" class="${cls}" data-folder="${action}" data-id="${key}">${text}</button>`
export function folderPlan(groups,{id,name,codes},remove=false){
  const items=groups.filter(g=>g.id!==id)
  if(remove)return items
  name=name.trim()
  if(!name||[...name].length>24||/[\x00-\x1f\x7f]/.test(name))throw Error('请填写 1 至 24 个字的分组名称')
  if(items.some(g=>g.name.toLowerCase()===name.toLowerCase())||['我的自选','全部自选'].includes(name))throw Error('分组名称重复，请换一个名称')
  const next={id,name,codes:[...new Set(codes)]}
  return groups.some(g=>g.id===id)?groups.map(g=>g.id===id?next:g):[...groups,next]
}

export function showFolders(code=''){
  const groups=personal.folders,revision=personal.revision,active=activeFolder()?.id
  const row=(key,label,count)=>`<div class="folder-item">
    ${control('open',key,icon(key?'folder':'star',18)+'<span>'+esc(label)+'</span><small>'+count+' 只</small>'+((active||'')===key?icon('check',16):''),'folder-name')}
    ${key?control('edit',key,'编辑'):button('starred','watch','排序','link')}</div>`
  const assign=valid(code)
  const title=assign?'加入自选分组':'自选分组'
  const selected=assign?groups.filter(f=>f.codes.includes(code)).map(g=>g.id):[]
  const choices=groups.map(g=>`<label><input type="checkbox" value="${g.id}" ${selected.includes(g.id)?'checked':''}><b>${esc(g.name)}</b><small>${g.codes.length} 只</small></label>`)
  drawer(title,`<div id="folderPanel" class="folder-panel">
    ${assign?`<div class="folder-stock">${esc(starName(code)||code)} <small>${symbol(code).toUpperCase()}</small></div>
       <div class="folder-choices">${choices.join('')}</div>`:row('','全部自选',personal.codes.length)+groups.map(g=>row(g.id,g.name,g.codes.length)).join('')}
    ${!groups.length?`<div class="folder-empty">${icon('folder',30)}<b>按看盘习惯整理自选</b><span>例如持仓、重点观察、行业对比。<br>同一只证券可以放入多个组。</span></div>`:''}
    ${control('new','',icon('plus',17)+'新建分组','btn folder-new')}
    <p class="warntext" role="alert"></p>
    ${assign&&groups.length?control('save','',personal.codes.includes(code)?'保存分组':'加入自选并保存','btn primary'):''}
    </div>`,assign?'勾选所属分组，取消勾选会保留自选':'点击分组查看行情，顺序与全部自选一致')
  const root=$('#folderPanel')
  root.onclick=async e=>{
    const b=e.target.closest('[data-folder]')
    if(!b||b.disabled)return
    const {folder:op,id}=b.dataset
    if(op==='open')return openFolder(id)
    if(op==='edit'||op==='new')return editFolder(id,assign?code:'')
    if(op!=='save')return
    const chosen=$$('input:checked',root).map(el=>el.value)
    const folders=groups.map(g=>({...g,codes:chosen.includes(g.id)?[...new Set([...g.codes,code])]:g.codes.filter(k=>k!==code)}))
    b.disabled=true
    try{
      await save(folders,revision,code)
      if(root.isConnected){$('#drawer').close();notify('已保存自选分组')}
    }catch(err){$('p',root).textContent=err.message;b.disabled=false}
  }
}
function save(folders,revision,code){
  const codes=code?[...new Set([...personal.codes,code])]:personal.codes
  return editWatch('folders',{folders,codes,revision})
}
function editFolder(id,extra){
  const groups=personal.folders,revision=personal.revision
  const current=groups.find(g=>g.id===id)
  const selected=new Set(current?.codes||[])
  if(extra)selected.add(extra)
  const codes=[...new Set([...personal.codes,...extra?[extra]:[]])]
  drawer(id?'编辑自选分组':'新建自选分组',`<form id="folderEditor" class="folder-panel">
    <label class="folder-input">分组名称<input name="name" maxlength="24" required autocomplete="off" value="${esc(current?.name||'')}" placeholder="例如，重点观察"></label>
    <div class="folder-count"><b></b>${control('all','','全选结果')}${control('none','','清空选择')}</div>
    <label class="search">${icon('search',16)}<input name="query" type="search" autocomplete="off" placeholder="筛选自选名称或代码" aria-label="筛选自选"></label>
    <div class="folder-choices"></div><p class="warntext" role="alert"></p>
    <div class="folder-end">${control('cancel','',icon('left',14)+'分组','link')}
      ${current?control('delete',id,'删除分组','link danger'):''}
      <button class="btn primary" type="submit">${current?'保存':'创建并打开'}</button></div></form>`,'删除分组和移除成员都不会删除自选股票')
  const root=$('#folderEditor'),list=$('.folder-choices',root),input=root.elements.name
  const err=$('p',root),count=$('.folder-count b',root)
  let matches=[],confirm=false,busy=false
  const update=()=>{count.textContent='已选 '+selected.size+' / '+codes.length+' 只'}
  function render(){
    const q=root.elements.query.value.trim().toLowerCase()
    const names=new Map(matchNames('').map(r=>[r.code,r.name]))
    matches=codes.filter(k=>(k+(starName(k)||names.get(k)||'')).toLowerCase().includes(q))
    list.innerHTML=matches.map(k=>`<label><input type="checkbox" value="${k}" ${selected.has(k)?'checked':''}><b>${esc(starName(k)||names.get(k)||k)}</b><small>${symbol(k).toUpperCase()}</small></label>`).join('')||'<p>没有匹配的自选</p>'
    update()
  }
  root.elements.query.oninput=render
  list.onchange=({target:t})=>{if(t.checked)selected.add(t.value);else selected.delete(t.value);update()}
  async function submit(remove){
    if(busy)return
    busy=true
    try{
      const key=id||'g'+crypto.randomUUID().replaceAll('-','')
      const next=folderPlan(groups,{id:key,name:input.value,codes:[...selected]},remove)
      await save(next,revision,extra)
      if(root.isConnected){
        if(!current)openFolder(key)
        else showFolders()
        notify(remove?'已删除分组，全部自选仍保留':'分组已保存')
      }
    }catch(error){err.textContent=error.message}
    finally{busy=false}
  }
  root.onsubmit=e=>{e.preventDefault();submit(false)}
  root.onclick=e=>{
    const b=e.target.closest('[data-folder]')
    if(!b||busy)return
    switch(b.dataset.folder){
      case 'all':matches.forEach(k=>selected.add(k));render();break
      case 'none':selected.clear();render();break
      case 'cancel':showFolders(extra);break
      case 'delete':
        if(confirm)return submit(true)
        confirm=true;b.textContent='确认删除分组';err.textContent='将删除这个分组，保留全部自选股票。'
    }
  }
  render();input.focus()
  loadStarNames()?.then(()=>{if(root.isConnected)render()}).catch(()=>{})
}
