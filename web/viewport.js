// Offsets count backwards from the latest bar. All gesture coordinates refer to the price area.
const bound=(n,lo,hi)=>Math.max(lo,Math.min(hi,n))
export function windowOf(total,count,skip=0){
  const n=Math.max(0,Math.trunc(total)||0)
  const shown=n?bound(Math.round(Number(count)||n),1,n):0
  const offset=bound(Math.round(Number(skip)||0),0,n-shown)
  return {total:n,count:shown,skip:offset,start:n-shown-offset,end:n-offset}
}
export function resized(view,count,anchor=1,target=anchor){
  if(!view.total)return view
  const n=bound(Math.round(count),1,view.total)
  const at=view.start+bound(anchor,0,1)*view.count
  return windowOf(view.total,n,view.total-n-Math.round(at-bound(target,0,1)*n))
}
export function stepped(v,key,anchor=1){
  switch(key){
    case 'in':return resized(v,v.count-Math.max(1,Math.round(v.count*.18)),anchor)
    case 'out':return resized(v,v.count+Math.max(1,Math.round(v.count*.22)),anchor)
    case 'back':return windowOf(v.total,v.count,v.skip+Math.max(1,v.count*.6))
    case 'ahead':return windowOf(v.total,v.count,v.skip-Math.max(1,v.count*.6))
    case 'now':return windowOf(v.total,v.count)
    case 'first':return windowOf(v.total,v.count,v.total)
    case 'all':return windowOf(v.total,v.total)
    default:return v
  }
}
export function centered(total,count,index,anchor=.5){
  const n=windowOf(total,count).count
  return windowOf(total,n,total-index-1-Math.round((n-1)*(1-anchor)))
}
export function bounds(width){
  const left=width<595?47:58
  return {left,width:Math.max(1,width-left-10)}
}
export function bindWindow(host,{get,set,reset,expand}){
  // The host survives SVG redraws. Keep pointer capture and wheel state outside the chart.
  const ac=new AbortController()
  const on=(key,fn,other={})=>host.addEventListener(key,fn,{signal:ac.signal,...other})
  const points=new Map()
  let origin=null,drag=false,blockClick=false,frame=0,pending=null,wheel=0,at=0
  const viewport=()=>pending||get()
  const position=client=>{
    const box=host.getBoundingClientRect(),b=bounds(box.width)
    return bound((client-box.left-b.left)/b.width,0,1)
  }
  const flush=()=>{
    frame=0
    const next=pending
    pending=null
    if(next)set(next)
  }
  const update=next=>{
    if(!next?.total)return
    const prev=viewport()
    if(prev&&next.skip===prev.skip&&next.count===prev.count)return
    pending=next
    if(!frame)frame=requestAnimationFrame(flush)
  }
  const snapshot=()=>{
    const xs=[...points.values()]
    if(!xs.length){origin=null;return}
    const middle=xs.length===1?xs[0]:(xs[0]+xs[1])/2
    origin={view:viewport(),x:middle,anchor:position(middle),width:bounds(host.clientWidth).width,
      distance:xs.length<2?0:Math.max(1,Math.abs(xs[1]-xs[0]))}
  }
  const control=e=>e.target.closest?.('button,input,select,a,.pane-control,.rights-mark')
  on('wheel',e=>{
    const view=viewport()
    if(!view?.total||control(e)||e.altKey||e.metaKey)return
    const horizontal=e.shiftKey||Math.abs(e.deltaX)>Math.abs(e.deltaY)
    let delta=horizontal?(e.deltaX||e.deltaY):e.deltaY
    if(!delta)return
    if(horizontal){
      const move=Math.max(1,Math.round(Math.abs(delta)*view.count/bounds(host.clientWidth).width))
      update(windowOf(view.total,view.count,view.skip-Math.sign(delta)*move))
    }else{
      // Smooth high-resolution trackpad ticks without swallowing repeated small wheel movements.
      if(e.timeStamp-at>200||wheel*delta<0)wheel=0
      at=e.timeStamp
      wheel+=delta*(e.deltaMode===1?26:e.deltaMode===2?100:e.ctrlKey?7:1)
      if(Math.abs(wheel)>=24){
        const scale=Math.exp(bound(wheel,-225,225)*.002)
        let n=Math.round(view.count*scale)
        if(n===view.count)n+=Math.sign(wheel)
        update(resized(view,n,position(e.clientX)))
        wheel=0
      }
    }
    e.preventDefault()
  },{passive:false})
  on('pointerdown',e=>{
    blockClick=false
    if(!get()?.total||control(e)||e.button!==0||points.size>=2)return
    points.set(e.pointerId,e.clientX)
    if(points.size===2)drag=true
    snapshot()
  },{capture:true})
  on('pointermove',e=>{
    if(!origin||!points.has(e.pointerId))return
    if(!drag&&Math.abs(e.clientX-origin.x)<5)return
    drag=true
    host.classList.add('panning')
    if(host.setPointerCapture&&!host.hasPointerCapture(e.pointerId)){
      try{host.setPointerCapture(e.pointerId)}catch{}
    }
    points.set(e.pointerId,e.clientX)
    e.stopImmediatePropagation()
    const v=origin.view
    if(points.size>1){
      const [a,b]=[...points.values()]
      const n=v.count*origin.distance/Math.max(4,Math.abs(a-b))
      update(resized(v,n,origin.anchor,position((a+b)/2)))
    }else{
      update(windowOf(v.total,v.count,v.skip+(e.clientX-origin.x)*v.count/origin.width))
    }
  },{capture:true})
  function end(e){
    if(!points.delete(e.pointerId))return
    if(drag)blockClick=true
    if(!points.size){drag=false;host.classList.remove('panning')}
    snapshot()
  }
  for(const key of ['pointerup','pointercancel','lostpointercapture'])on(key,end,{capture:true})
  on('pointerleave',e=>{if(!drag)end(e)})
  on('click',e=>{
    if(blockClick&&e.detail!==0&&!control(e)){e.stopImmediatePropagation();e.preventDefault()}
    blockClick=false
  },{capture:true})
  on('dblclick',e=>{
    if(control(e))return
    if(expand&&globalThis.document?.documentElement?.dataset?.double==='expand')expand()
    else reset?.()
  })
  on('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||control(e))return
    const key=({'+':'in','=':'in','-':'out','_':'out',ArrowUp:'in',ArrowDown:'out',
      PageUp:'back',PageDown:'ahead','0':'now'})[e.key]
    if(e.key.toLowerCase()==='f'&&expand){e.preventDefault();expand();return}
    if(!key||!viewport()?.total)return
    e.preventDefault();e.stopImmediatePropagation()
    update(stepped(viewport(),key))
  },{capture:true})
  return ()=>{ac.abort();cancelAnimationFrame(frame);host.classList.remove('panning')}
}
