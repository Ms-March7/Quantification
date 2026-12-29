// Desktop preferences are small, independent of the chart profiles, and safe to ignore on mobile.
import {$,$$,button,esc,icon,notify,remember} from './ui.js'
import {valid} from './watchlist.js'

export const layoutKey='gl.layout.v1'
const lastKey='gl.lastLocation'
const defaults={font:'normal',colors:'red',double:'reset',resume:false,left:0,right:0}
const clamp=(v,min,max)=>Math.max(min,Math.min(v,max))
export function layoutOf(value){
  const size=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max?v:0
  return {font:['small','large'].includes(value?.font)?value.font:'normal',
    colors:value?.colors==='green'?'green':'red',double:value?.double==='expand'?'expand':'reset',
    resume:value?.resume===true,left:size(value?.left,220,440),right:size(value?.right,210,380)}
}
export function getLayout(store){
  try{return layoutOf(JSON.parse((store||localStorage).getItem(layoutKey)))}
  catch{return {...defaults}}
}
export function savedPage(hash){
  if(typeof hash!=='string'||hash.length>140)return ''
  if(/^#strategies\/blend\/(?:[036]\d{5}|steady|earn|cash|growth|cn(?:\/(?:[036]\d{5}|920\d{3}))?|hk(?:\/\d{5})?)$/.test(hash))return hash
  if(/^#strategies\/factors(?:\/(?:relvol|quietvol|pvlink|volbias|vwapedge|turn20|impact))?$/.test(hash))return hash
  if(/^#funds(?:\/(?:otc|lof)(?:\/\d{6})?)?$/.test(hash))return hash
  if(/^#strategies\/(?:seats|flow)(?:\/[036]\d{5})?$/.test(hash))return hash
  if(/^#strategies\/flow\/[036]\d{5}\/trades$/.test(hash))return hash
  if(/^#national\/history(?:\/(?:all|wide|other|industry|style|active|[15]\d{5}|(?:sh|sz|cs|cn)[0-9H]\d{5})(?:\/(?:full|5|20|60|ytd|y[135])|(?:\/\d{4}-\d\d-\d\d){1,2})?)?$/.test(hash))return hash
  if(/^#national(?:\/(?:positions|reports|flows|watch\/(?:sh|sz|cs|cn)[0-9H]\d{5}|(?:watch\/)?[15]\d{5}))?$/.test(hash))return hash
  if(/^#test\/rotation(?:\/[15]\d{5}(?:-[15]\d{5}){0,15})?(?:\/(?:dual|relative|scaled|inverse|equal))?$/.test(hash))return hash
  if(/^#(?:etf(?:\/[15]\d{5}(?:\/peers)?)?|pool\/industry(?:\/(?:sh|sz|cs|cn)[0-9H]\d{5}(?:\/[036]\d{5})?)?|(?:strategies|test)\/one\/(?:\d{5}|[01356]\d{5}|920\d{3})(?:\/[a-z0-9_]+(?:\/validation)?)?)$/.test(hash))return hash
  if(/^#(?:pool(?:\/stars)?|strategies(?:\/[a-z0-9_]+)?|test|cases|live)$/.test(hash)||/^#replay\/\d{6}(?:\/\d{4}-\d{2}-\d{2})?$/.test(hash))return hash
  if(/^#live\/(list\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+){0,2}|(?:quote\/\d{5,6}|index\/[a-zA-Z0-9_-]+|\d{5,6})\/(?:line|day|week|month|m(?:1|5|15|30|60))(?:\/[a-zA-Z0-9_-]+){0,2})$/.test(hash)&&!hash.includes('/study-')&&!hash.endsWith('/match'))return hash
  return ''
}
function apply(p){
  const d=document.documentElement.dataset
  d.font=p.font;d.colors=p.colors;d.double=p.double
  document.dispatchEvent(new CustomEvent('desk-layout',{detail:p}))
}
export function saveLayout(patch){
  const next=patch?layoutOf({...getLayout(),...patch}):{...defaults}
  apply(next)
  remember(layoutKey,JSON.stringify(next))
  if(!next.resume)try{localStorage.removeItem(lastKey)}catch{}
  return next
}
export function initLayout(){
  const p=getLayout()
  apply(p)
  try{
    const hash=p.resume&&!location.hash&&savedPage(localStorage.getItem(lastKey))
    if(hash)history.replaceState(null,'',hash)
  }catch{}
  window.addEventListener('pagehide',()=>{
    const hash=savedPage(location.hash)
    if(hash&&getLayout().resume)remember(lastKey,hash)
  })
  window.addEventListener('storage',e=>{if(e.key===layoutKey)apply(getLayout())})
  quoteMenu()
}

// Quantize only the row height. A short list keeps its natural size instead of stretching to the viewport.
export function fitRows(available,preferred){
  if(!Number.isFinite(available)||available<preferred*2)return preferred
  const count=Math.max(1,Math.round(available/preferred))
  const h=Math.floor(available*64/count)/64
  return Math.abs(h-preferred)<=3?h:preferred
}

export function bindQuoteTable(table){
  const head=table.tHead,first=head.rows[0].cells[0],box=table.parentElement,card=box.parentElement
  let frame=0
  const layout=()=>{
    frame=0
    if(!table.isConnected)return
    const inset=first.getBoundingClientRect().width
    const max=parseFloat(getComputedStyle(card).maxHeight)
    const room=max-card.getBoundingClientRect().height+box.clientHeight-head.getBoundingClientRect().height-.5
    const target=table.classList.contains('q-compact')?40:clamp(innerHeight*.06,46,58)
    table.style.setProperty('--price-left',inset+'px')
    if(Number.isFinite(max))table.style.setProperty('--quote-height',fitRows(room,target)+'px')
    else table.style.removeProperty('--quote-height')
  }
  const schedule=()=>{if(!frame)frame=requestAnimationFrame(layout)}
  const observer=new ResizeObserver(schedule)
  for(const el of [first,box,card,card.firstElementChild,card.lastElementChild])observer.observe(el)
  window.addEventListener('resize',schedule)
  return {disconnect(){
    observer.disconnect()
    cancelAnimationFrame(frame)
    window.removeEventListener('resize',schedule)
  }}
}

// Maintain a useful chart area even when rotating a monitor or moving between screens.
export function widths(total,gap,p,indices=false,priority='left'){
  const leftMin=indices?232:220,rightMin=indices?245:210
  const budget=Math.max(leftMin+rightMin,Math.floor(total-2*gap-535))
  let left=clamp(p.left||Math.round(total*(indices ? .204:.20)),leftMin,p.left?440:indices?304:298)
  let right=clamp(p.right||Math.round(total*(indices ? .21:.175)),rightMin,p.right?380:indices?308:275)
  const over=()=>Math.max(0,left+right-budget)
  if(priority==='left')right=Math.max(rightMin,right-over())
  left=Math.max(leftMin,left-over())
  right=Math.max(rightMin,right-over())
  return {left,right,leftMin,rightMin,leftMax:Math.min(440,budget-rightMin),rightMax:Math.min(380,budget-leftMin)}
}
export function bindBoard(board){
  if(!board||globalThis.GuanlanMobile)return ()=>{}
  let pref=getLayout(),drag,frames=0,priority='left'
  const handles={},index=board.parentElement.classList.contains('index-view')
  const ac=new AbortController(),signal=ac.signal
  const measure=()=>widths(board.clientWidth,parseFloat(getComputedStyle(board).columnGap)||0,pref,index,priority)
  function render(){
    frames=0
    const sizes=measure()
    const top=Math.round(board.getBoundingClientRect().top+scrollY)
    if(board.style.getPropertyValue('--board-top')!==top+'px')board.style.setProperty('--board-top',top+'px')
    const list=$(index?'#fundRows':'#watchRows',board)
    if(list?.clientHeight&&innerWidth>=990){
      const target=document.documentElement.dataset.font==='large'?56:clamp(innerHeight*.06,49,58)
      const style=getComputedStyle(list)
      const height=fitRows(list.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom),target)
      board.style.setProperty('--side-row',height+'px')
    }
    for(const side of ['left','right']){
      board.style.setProperty('--'+side+'-width',sizes[side]+'px')
      const b=handles[side]
      for(const [k,value] of [['min',sizes[side+'Min']],['max',sizes[side+'Max']],['now',sizes[side]]])b.setAttribute('aria-value'+k,value)
    }
  }
  function schedule(){if(!frames)frames=requestAnimationFrame(render)}
  for(const side of ['left','right']){
    const dir=side==='left'?1:-1
    const b=handles[side]=document.createElement('div')
    b.className='board-divider '+side;b.tabIndex=0
    b.setAttribute('role','separator');b.setAttribute('aria-orientation','vertical')
    b.setAttribute('aria-label',side==='left'?'左侧栏宽度':'右侧栏宽度')
    b.title='拖动或按左右方向键调整宽度，双击还原'
    board.append(b)
    b.onpointerdown=e=>{
      if(e.button!==0||drag)return
      e.preventDefault()
      drag={id:e.pointerId,x:e.clientX,width:measure()[side],original:pref}
      priority=side
      b.setPointerCapture(e.pointerId)
      b.classList.add('dragging')
    }
    function size(v,save){
      const bounds=measure()
      const patch={[side]:clamp(Math.round(v),bounds[side+'Min'],bounds[side+'Max'])}
      if(save)saveLayout(patch)
      else{pref={...pref,...patch};schedule()}
    }
    b.onpointermove=e=>{
      if(drag?.id===e.pointerId)size(drag.width+dir*(e.clientX-drag.x),false)
    }
    b.onpointerup=b.onpointercancel=b.onlostpointercapture=e=>{
      if(drag?.id!==e.pointerId)return
      const original=drag.original
      drag=null
      b.classList.remove('dragging')
      if(e.type==='pointerup'&&original[side]!==pref[side])saveLayout({[side]:pref[side]})
      else{pref=original;schedule()}
    }
    b.ondblclick=()=>saveLayout({[side]:0})
    b.onkeydown=e=>{
      if(!['ArrowLeft','ArrowRight','Home','End','Enter'].includes(e.key))return
      priority=side
      e.preventDefault()
      if(e.key==='Enter'){saveLayout({[side]:0});return}
      size(e.key==='Home'?0:e.key==='End'?500:measure()[side]+dir*(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?30:8),true)
    }
  }
  const observer=new ResizeObserver(schedule)
  for(const el of [board,...$$('.head,.marketline,.groupline,#liveError,#fundRows')])observer.observe(el)
  window.addEventListener('resize',schedule,{signal})
  document.addEventListener('desk-layout',e=>{pref=e.detail;schedule()},{signal})
  render()
  return ()=>{observer.disconnect();ac.abort();cancelAnimationFrame(frames)}
}
function quoteMenu(){
  let menu,origin
  function hide(focus=false){
    if(!menu)return
    if(origin?.hasAttribute('data-watch-tools'))origin.setAttribute('aria-expanded','false')
    menu.remove();menu=null
    if(focus)origin?.focus({preventScroll:true})
  }
  document.addEventListener('click',e=>{
    const trigger=e.target.closest('[data-watch-tools]')
    if(!trigger)return
    if(menu&&trigger===origin){hide(true);return}
    hide()
    origin=trigger
    origin.setAttribute('aria-expanded','true')
    show('管理自选',
      button('starred','watch',icon('sort',16)+'调整顺序','')+
      button('folders','',icon('folder',16)+'自选分组','')+
      button('manage','',icon('minus',16)+'移除自选',''))
  })
  document.addEventListener('contextmenu',e=>{
    hide()
    const row=e.target.closest('#gridRows tr[data-v],#watchRows .watchrow')
    if(!row||e.shiftKey||$('#drawer').open)return
    origin=$('button[data-a="selectTicker"]',row)
    const code=origin?.dataset.v
    if(!valid(code))return
    e.preventDefault()
    const label=$('.stockname b',row)?.textContent||code
    const actions=`<b>${esc(label)} <small>${code}</small></b>`+
      button('memberSections',code,icon('layers',16)+'所属行情栏目','')+
      button('folders',code,icon('folder',16)+'加入自选分组','')+
      button('compareQuotes',code,icon('chart',16)+'对比走势','')+
      button('page','strategies/one/'+code,icon('target',16)+'策略与回测','')+
      button('alerts',code,icon('bell',16)+'行情提醒','')+
      '<button type="button" data-copy>'+icon('book',16)+'复制代码</button>'
    show('证券快捷操作',actions,e,code)
  })
  function show(title,actions,pointer,code){
    menu=document.createElement('div')
    menu.id='quoteMenu'
    menu.setAttribute('role','group');menu.setAttribute('aria-label',title)
    menu.innerHTML=actions
    document.body.append(menu)
    const rect=origin.getBoundingClientRect()
    const x=pointer?pointer.clientX||rect.left:rect.right-menu.offsetWidth
    const y=pointer?.clientY||rect.bottom+5
    menu.style.left=clamp(x,6,innerWidth-menu.offsetWidth-8)+'px'
    menu.style.top=clamp(y,6,innerHeight-menu.offsetHeight-8)+'px'
    const items=$$('button',menu)
    menu.onclick=async e=>{
      if(!e.target.closest('button'))return
      const copy=e.target.closest('[data-copy]')
      hide(true)
      if(copy)try{await navigator.clipboard.writeText(code);notify('已复制 '+code)}catch{notify('代码 '+code)}
    }
    menu.onkeydown=e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();hide(true);return}
      if(!['ArrowDown','ArrowUp'].includes(e.key))return
      e.preventDefault();e.stopPropagation()
      items[(items.indexOf(document.activeElement)+(e.key==='ArrowDown'?1:-1)+items.length)%items.length].focus()
    }
    items[0].focus({preventScroll:true})
  }
  for(const type of ['pointerdown','focusin','scroll'])document.addEventListener(type,e=>{
    if(!menu||menu.contains(e.target))return
    if(type!=='scroll'&&origin?.hasAttribute('data-watch-tools')&&origin.contains(e.target))return
    hide()
  },true)
  for(const type of ['resize','hashchange','blur'])window.addEventListener(type,()=>hide())
}
