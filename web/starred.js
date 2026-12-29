import {S,$,$$,button,category,categories,css,drawer,esc,icon,notify} from './ui.js'
import {hk,personal,symbol} from './watchlist.js'
import {bindOrder,indexStars,moveItem,starButton,strategyStars,fundMarkKey,readFundMarks,orderFundMarks,markFund} from './stars.js'
import {editWatch,openMarkedIndex,refreshIndexStars,starName,loadStarNames} from './live.js'

const labels={indices:'指数',watch:'自选',funds:'ETF',public:'基金',strategies:'策略'}
const lists={indices:indexStars,strategies:strategyStars}
const actionFor=kind=>kind==='public'?'fundStar':kind==='indices'?'indexStar':kind==='strategies'?'strategyStar':'watchStar'
const help={
  indices:'星标顺序用于指数列表，顶部行情可单独设置',
  watch:'包含沪深、港股和 ETF，按手动顺序显示',
  funds:'仅调整自选中 ETF 的顺序，其他股票位置不变',
  public:'场外公募和上市 LOF 分别回到各自的净值页',
  strategies:'点名称打开策略，星标与曲线对比分开保存'
}
let sheet

export function starGroups(info,codes,names=starName){
  const indexes=new Map(),funds=new Map()
  for(const item of info.benchmarks||[]){
    indexes.set(item.symbol,item)
    for(const f of item.funds)funds.set(f.code,{...f,parent:item})
  }
  const watch=codes.map(id=>{
    const f=funds.get(id),name=names(id)||f?.name||id
    const lof=!!info.library?.lof?.[id]
    const fund=!lof&&(!!f||!!info.library?.funds[id]||/ETF/i.test(name)||/^(159|51\d|56\d|58\d)\d{3}$/.test(id))
    const caption=symbol(id).slice(0,2).toUpperCase()+' '+id+(f?'　'+f.parent.name:lof?'　LOF':fund?'　ETF':'')
    return {id,name,caption,fund,parent:f?.parent.symbol}
  })
  return {
    indices:indexStars.ids.map(k=>indexes.get(k)).filter(Boolean).map(i=>({id:i.symbol,name:i.name,caption:i.symbol.slice(2)+'　'+i.group})),
    watch,funds:watch.filter(r=>r.fund),
    ...(info.fundCenter?{public:readFundMarks().map(([id,name])=>({id,name,
      caption:(id.startsWith('lof/')?'场内 LOF':'场外公募')+'　'+id.slice(4)}))}:{}),
    strategies:strategyStars.ids.filter(k=>category(k)&&info.models[k]).map(id=>({id,name:info.models[id],caption:categories[category(id)].name}))
  }
}
function updateButtons(action,has){
  for(const b of $$('button.fav-star[data-a="'+action+'"]')){
    const id=b.dataset.v,saved=has(id)
    if(b.getAttribute('aria-pressed')===String(saved))continue
    const name=b.title.split(' · ')[0]
    b.classList.toggle('in-watch',saved)
    b.setAttribute('aria-pressed',saved)
    const mark=action==='indexStar'||action==='strategyStar'
    b.title=name+' · '+(mark?saved?'取消星标':'标星':saved?'从我的自选移除':'加入我的自选')
    b.setAttribute('aria-label',b.title)
  }
}
export function setupStars(info){
  for(const [type,list] of Object.entries(lists)){
    list.load(type==='indices'?info.benchmarks?.map(i=>i.symbol)||[]:Object.keys(info.models))
    list.changed=()=>{
      updateButtons(actionFor(type),id=>list.has(id))
      if(type==='indices'){
        refreshIndexStars()
        $('#pickerChoices')?.dispatchEvent(new Event('starlist'))
      }else if($('#strategyCount'))$('#strategyCount').textContent=list.ids.length
      S.refreshSingle?.()
      repaint()
    }
  }
  S.watchChanged=action=>{
    const saved=new Set(personal.codes)
    for(const action of ['watchStar','saveResult'])updateButtons(action,id=>saved.has(id))
    if(S.page==='pool')S.refreshPoolStars?.(action)
    S.refreshLibrary?.()
    repaint()
  }
  const changedFunds=()=>{S.refreshFundStars?.();repaint()}
  window.addEventListener('gl-fund-marks',changedFunds)
  window.addEventListener('storage',e=>{
    if(e.key===null||e.key===fundMarkKey)changedFunds()
    for(const list of Object.values(lists)){
      if(e.key!==null&&e.key!==list.key)continue
      list.load()
      list.changed()
    }
  })
}
function status(message,undo){
  const el=$('#drawer[open] #starStatus')||$('#drawer[open] #indexSaved')
  if(el)el.textContent=message
  else notify(message)
  if(!undo)return
  const host=el||$('#toast')
  const b=document.createElement('button')
  b.type='button';b.textContent='撤销';b.className='link'
  b.onclick=async()=>{
    b.disabled=true
    try{await undo();status('已恢复原位置')}
    catch(e){status(e.message)}
  }
  host.append(b)
}
export async function toggleStar(action,id){
  if(action==='fundStar'){
    const rows=readFundMarks(),at=rows.findIndex(([k])=>k===id)
    if(at<0)return
    const [,name]=rows[at]
    try{
      markFund(id,name,false)
      status('已取消基金收藏',()=>markFund(id,name,true,at))
    }catch(e){status(e.message)}
    return
  }
  const list=action==='indexStar'?indexStars:action==='strategyStar'?strategyStars:null
  const at=(list?list.ids:personal.codes).indexOf(id)
  const memberships=list?[]:personal.folders.filter(g=>g.codes.includes(id)).map(g=>g.id)
  try{
    if(list){
      if(!list.allowed.has(id))return
      list.set(id,at<0)
    }else await editWatch(at<0?'add':'remove',id)
    if(at>=0)status(list?'已取消星标':'已从我的自选移除',()=>list?list.set(id,true,at):editWatch('insert',{code:id,at,memberships}))
    else if(!list)status(hk(id)?'已加入我的自选 · 港股':'已加入我的自选')
    else if($('#drawer[open]'))status('已标星')
  }catch(e){status(e.message)}
}

const grip='<svg class="grip" viewBox="0 0 16 20" width="16" height="20" aria-hidden="true">'+
  [5,11].map(x=>[4,10,16].map(y=>`<circle cx="${x}" cy="${y}" r="1.35" fill="currentColor"/>`).join('')).join('')+'</svg>'
function entry(kind,r,i,n){
  const dir=(iconName,label,disabled)=>`<button type="button" data-step="${iconName}" aria-label="${esc(label+r.name)}"
    title="${label}" ${disabled?'disabled':''}>${icon(iconName,17)}</button>`
  const name=esc(r.name)
  return `<div class="rank-row" draggable="${n>1}" data-rank="${esc(r.id)}">
    <span class="rank-no" title="拖动排序">${grip}<span>${i+1}</span></span>
    <button type="button" class="rank-open" title="打开${name} · ↑ ↓ 移动，Home 置顶，End 置底" aria-keyshortcuts="ArrowUp ArrowDown Home End" data-open="${esc(r.id)}">
      <b>${name}</b><small>${esc(r.caption)}</small></button>
    <div class="rank-controls">${dir('up','上移',!i)}${dir('down','下移',i===n-1)}</div>
    ${starButton(actionFor(kind),r.id,r.name,true)}</div>`
}
function repaint(){
  if(!sheet||!sheet.root.isConnected||!$('#drawer').open)return
  const {kind,box,filter,scope}=sheet
  const groups=starGroups(S.info,personal.codes)
  const scoped=scope?.kind===kind
  const current=scoped?groups[kind].filter(r=>scope.ids.has(r.id)):groups[kind]
  for(const [key,rows] of Object.entries(groups)){
    const b=$('[data-star-tab="'+key+'"]',sheet.root)
    b.querySelector('small').textContent=kind===key?current.length:rows.length
    b.setAttribute('aria-pressed',String(kind===key))
  }
  $('#starHelp').textContent=scoped?'仅调整'+scope.label+'的顺序':help[kind]
  if(scoped)$('#starHelp').insertAdjacentHTML('beforeend','<button class="link" data-clear-scope>查看全部'+labels[kind]+'</button>')
  filter.parentElement.hidden=current.length<=10&&!filter.value
  const q=filter.value.normalize('NFKC').trim().toLowerCase()
  sheet.rows=current.filter(r=>(r.name+r.id+r.caption).toLowerCase().includes(q))
  const n=sheet.rows.length,y=box.scrollTop
  css(box,sheet.rows.map((r,i)=>entry(kind,r,i,n)).join('')||
    `<div class="star-empty idx-empty">${icon(q?'search':'star',26)}
    <strong>${q?'没有匹配项':'还没有标星'+labels[kind]}</strong>
    ${q?'<button type="button" class="link" data-clear>清空搜索</button>':
      '<span>点名称旁的星星即可加入</span><button type="button" class="link" data-browse>去'+(kind==='strategies'?'策略库':kind==='public'?'基金库':'指数与 ETF')+icon('right',14)+'</button>'}</div>`)
  box.scrollTop=y
}
async function reorder(panel,id,step){
  if(panel.pending)return
  const {kind,box}=panel
  const ids=panel.rows.map(r=>r.id),next=moveItem(ids,id,step)
  if(next===ids)return
  const focused=document.activeElement?.dataset.step
  panel.pending=true
  try{
    if(kind==='public')orderFundMarks(next)
    else if(lists[kind])lists[kind].reorder(next)
    else await editWatch('reorder',next)
    if(panel!==sheet||kind!==panel.kind||!$('#drawer').open)return
    const row=box.querySelector('[data-rank="'+id+'"]')
    if(!row)return
    const focus=focused&&row.querySelector('[data-step="'+focused+'"]:not(:disabled)')
    const button=focus||row.querySelector('.rank-open')
    button.focus({preventScroll:true})
    row.scrollIntoView({block:'nearest',behavior:'instant'})
    row.classList.add('was-moved')
    status('已保存顺序')
  }catch(e){status('未能排序 · '+e.message)}
  finally{panel.pending=false}
}
function enter(panel,id){
  const row=panel.rows.find(r=>r.id===id)
  if(!row)return
  $('#drawer').close()
  if(panel.kind==='public')location.hash='#funds/'+id
  else if(panel.kind==='strategies')location.hash='#strategies/'+id
  else if(panel.kind==='indices')openMarkedIndex(id)
  else if(panel.kind==='funds'&&row.parent)openMarkedIndex(row.parent,id)
  else location.hash='#live/'+id+'/day/my'
}
export function showStars(tab){
  const [requested,key]=(tab||'').split('/')
  const tabs=Object.entries(labels).filter(([k])=>k!=='public'||S.info.fundCenter)
  const kind=tabs.some(([k])=>k===requested)?requested:S.page==='funds'?'public':S.page==='strategies'?'strategies':
    S.page==='live'&&location.hash.startsWith('#live/index/')?'indices':S.page==='pool'||S.page==='live'?'watch':'indices'
  drawer('已标星',`<div class="star-sheet">
    <div class="star-sections" role="group" aria-label="星标分类">${tabs.map(([k,title])=>
      `<button type="button" data-star-tab="${k}" ${kind===k?'autofocus':''}>${title} <small></small></button>`).join('')}</div>
    <div class="rank-note" id="starHelp"></div>
    <label class="rank-find search" hidden>${icon('search',16)}<input id="starFind" type="search" placeholder="筛选名称或代码" aria-label="筛选已标星" autocomplete="off" maxlength="36"></label>
    <div class="rank-list" aria-label="手动顺序"></div>
    <div class="picker-foot"><span id="starStatus" role="status">调整后自动保存</span>${button('close','','完成','btn primary')}</div>
    </div>`,'拖动排序，或用上下箭头移动。点名称打开')
  const root=$('.star-sheet'),box=$('.rank-list'),filter=$('#starFind')
  const panel=sheet={kind,root,box,filter,rows:[]}
  $('#drawer').addEventListener('close',()=>{
    if(panel===sheet)sheet=null
  },{once:true})
  const item=kind==='funds'&&S.info.benchmarks?.find(i=>i.symbol===key)
  if(item)panel.scope={kind,ids:new Set(item.funds.map(f=>f.code)),label:item.name+' 对应 ETF'}
  if(kind==='watch'&&key==='pool')panel.scope={kind,ids:new Set(Object.keys(S.pool.rows)),label:'预选池内自选股'}
  const change=key=>{
    if(panel.kind!==key)panel.scope=null
    panel.kind=key;filter.value='';box.scrollTop=0
    $('#starStatus').textContent='调整后自动保存'
    repaint()
    if(key==='watch'||key==='funds')loadStarNames()?.then(()=>{if(panel===sheet)repaint()})
  }
  bindOrder(box,(id,step)=>reorder(panel,id,step))
  filter.oninput=()=>{box.scrollTop=0;repaint()}
  root.onclick=e=>{
    const b=e.target.closest('button')
    if(!b||b.disabled)return
    const {starTab,step,open,browse,clear}=b.dataset
    if(b.dataset.clearScope!==undefined){panel.scope=null;change(panel.kind)}
    else if(starTab)change(starTab)
    else if(step)reorder(panel,b.closest('[data-rank]').dataset.rank,step==='up'?-1:1)
    else if(open)enter(panel,open)
    else if(clear!==undefined){filter.value='';repaint();filter.focus()}
    else if(browse!==undefined){
      $('#drawer').close()
      if(panel.kind==='strategies')location.hash='#strategies'
      else if(panel.kind==='public')location.hash='#funds'
      else openMarkedIndex('sh000001')
    }
  }
  change(kind)
}
