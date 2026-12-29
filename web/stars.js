import {esc,icon} from './ui.js'

// Only favorites shown in the current view exchange places. Other markets,
// newly added items and symbols removed by another tab stay untouched.
export function mergeOrder(current,ordered){
  if(!Array.isArray(ordered)||new Set(ordered).size!==ordered.length)throw Error('列表顺序无效')
  const available=new Set(current),moving=new Set(ordered)
  const next=ordered.filter(id=>available.has(id))
  let i=0
  return current.map(id=>moving.has(id)?next[i++]:id)
}
export function moveItem(list,id,step){
  const i=list.indexOf(id)
  if(i<0||!Number.isInteger(step)||!step||i+step<0||i+step>=list.length)return list
  const copy=list.slice()
  copy.splice(i,1);copy.splice(i+step,0,id)
  return copy
}
export const starKeys={indices:'gl.stars.indices',strategies:'gl.stars.strategies'}
// Fund share codes can match a stock code. Store market-qualified IDs and a
// short display label so opening the star drawer does not download a NAV file.
export const fundMarkKey='gl.funds.stars.v1'
export function readFundMarks(store){
  let rows
  try{rows=JSON.parse((store||localStorage).getItem(fundMarkKey)||'[]')}
  catch{return []}
  const names=new Map()
  if(Array.isArray(rows))for(const pair of rows){
    if(!Array.isArray(pair)||pair.length!==2)continue
    const [key,name]=pair
    if(typeof key==='string'&&/^(?:otc|lof)\/\d{6}$/.test(key)&&typeof name==='string'&&name.trim()&&name.length<=120)names.set(key,name)
  }
  return [...names]
}
export function saveFundMarks(rows,store){
  try{(store||localStorage).setItem(fundMarkKey,JSON.stringify(rows))}
  catch{throw Error('基金收藏未保存，请检查本地存储')}
  if(!store)window.dispatchEvent(new Event('gl-fund-marks'))
}
export function markFund(key,name,active,at,store){
  if(!/^(?:otc|lof)\/\d{6}$/.test(key)||!name)return
  const rows=readFundMarks(store),i=rows.findIndex(([id])=>id===key)
  if(i<0&&active)rows.splice(at??rows.length,0,[key,name.slice(0,120)])
  else if(i>=0&&!active)rows.splice(i,1)
  else return
  saveFundMarks(rows,store)
}
export function orderFundMarks(next,store){
  const current=new Map(readFundMarks(store))
  const ids=mergeOrder([...current.keys()],next)
  saveFundMarks(ids.map(id=>[id,current.get(id)]),store)
}

export class StarList{
  constructor(key,store){
    this.key=key
    this.store=store
    this.ids=[]
    this.allowed=new Set()
  }
  read(){
    let raw
    try{raw=(this.store||localStorage).getItem(this.key)}
    catch{throw Error('无法读取星标，请检查浏览器是否允许本地存储')}
    let saved
    try{saved=JSON.parse(raw)}catch{}
    return Array.isArray(saved)?[...new Set(saved.filter(id=>this.allowed.has(id)))]:[]
  }
  load(allowed){
    if(allowed)this.allowed=new Set(allowed)
    try{this.ids=this.read()}catch{}
    return this.ids
  }
  has(id){return this.ids.includes(id)}
  save(ids){
    try{(this.store||localStorage).setItem(this.key,JSON.stringify(ids))}
    catch{this.load();throw Error('星标未保存，请检查浏览器是否允许本地存储')}
    this.ids=ids
    this.changed?.()
  }
  set(id,active,position){
    if(!this.allowed.has(id))return
    const current=this.read()
    const i=current.indexOf(id)
    if(active&&i<0)current.splice(position??current.length,0,id)
    else if(!active&&i>=0)current.splice(i,1)
    this.save(current)
  }
  reorder(ids){this.save(mergeOrder(this.read(),ids))}
}
export const indexStars=new StarList(starKeys.indices)
export const strategyStars=new StarList(starKeys.strategies)

export function starButton(action,id,name,saved,extra=''){
  const watch=action==='watchStar'||action==='saveResult'
  const label=esc(name+' · '+(watch?(saved?'从我的自选移除':'加入我的自选'):(saved?'取消星标':'标星')))
  return `<button type="button" data-a="${action}" data-v="${esc(id)}" class="fav-star ${extra}${saved?' in-watch':''}"
    aria-pressed="${!!saved}" aria-label="${label}" title="${label}">${icon('star',16)}</button>`
}

// DnD and keyboard shortcuts use the same insertion point. Attach once to the
// scroll container, so quote refreshes can replace individual rows.
export function bindOrder(box,move){
  let moving='',mark
  const rows=()=>Array.from(box.querySelectorAll('[data-rank]'))
  const clear=()=>{
    mark?.classList.remove('drop-before','drop-after')
    mark=null
  }
  const finish=()=>{
    clear()
    box.querySelector('.dragging')?.classList.remove('dragging')
    box.classList.remove('sorting')
    moving=''
  }
  const target=e=>e.target.closest('[data-rank]')
  const before=(e,row)=>{
    const r=row.getBoundingClientRect()
    return getComputedStyle(box).display==='flex'&&getComputedStyle(box).flexDirection==='row'?
      e.clientX<r.left+r.width/2:e.clientY<r.top+r.height/2
  }
  box.ondragstart=e=>{
    const row=target(e)
    if(!row||!row.draggable||e.target.closest('.fav-star'))return
    moving=row.dataset.rank
    e.dataTransfer.effectAllowed='move'
    e.dataTransfer.setData('text/plain',moving)
    box.classList.add('sorting')
    row.classList.add('dragging')
  }
  box.ondragover=e=>{
    if(!moving)return
    e.preventDefault()
    const row=target(e)
    clear()
    if(!row||row.dataset.rank===moving)return
    mark=row
    row.classList.add(before(e,row)?'drop-before':'drop-after')
    e.dataTransfer.dropEffect='move'
  }
  box.ondragleave=e=>{if(!box.contains(e.relatedTarget))clear()}
  box.ondragend=finish
  box.ondrop=e=>{
    if(!moving)return
    e.preventDefault()
    const id=moving,row=target(e),list=rows()
    const from=list.findIndex(r=>r.dataset.rank===id)
    const slot=row?list.indexOf(row)+(before(e,row)?0:1):list.length
    const step=slot-from-(slot>from?1:0)
    finish()
    if(from>=0&&step)move(id,step)
  }
  box.onkeydown=e=>{
    const row=target(e)
    if(!row||!row.draggable||e.isComposing||e.target.closest('.fav-star'))return
    const list=rows(),i=list.indexOf(row)
    const keys={ArrowUp:-1,ArrowDown:1,Home:-i,End:list.length-1-i}
    if(!Object.hasOwn(keys,e.key))return
    e.preventDefault()
    if(keys[e.key])move(row.dataset.rank,keys[e.key])
  }
}
