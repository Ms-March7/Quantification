export {line,txt,dot,area,grid,dash,shade,path,bar,poly,ticks,dateTicks,plot,clamp,pos}
// Dependency-free SVG plots. Only currently visible data are drawn.
const num = (n,p=2)=>Number(n).toFixed(p)
const clamp = (x,a,b)=>Math.max(a,Math.min(b,x))
const line = (x,y,x2,y2,attrs='')=>`<line x1="${x}" y1="${y}" x2="${x2}" y2="${y2}" ${attrs}/>`
const txt = (x,y,s,anchor='start',extra='')=>`<text x="${x}" y="${y}" text-anchor="${anchor}" ${extra}>${s}</text>`
const path = (d,color,width=2,extra='')=>`<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round" ${extra}/>`
const dot = (x,y,r,color)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${color}" stroke="var(--paper)" stroke-width="1.8"/>`
const area = (d,color)=>`<path d="${d}" fill="${color}"/>`
const grid='stroke="var(--grid)" stroke-width="1"'
const dash='stroke="var(--dim)" stroke-width=".85" stroke-dasharray="3 4"'
const shade=(id,color,opacity)=>`<linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop stop-color="${color}" stop-opacity="${opacity}"/><stop offset="1" stop-color="${color}" stop-opacity="0.015"/></linearGradient>`
const bar=(x,y,w,h,color,attrs='')=>`<rect x="${x-w/2}" y="${y}" width="${w}" height="${Math.max(.6,h)}" rx="${Math.min(1,w/4)}" fill="${color}" ${attrs}/>`
const poly=(a,x,y)=>a.map((v,i)=>(i?'L':'M')+num(x(i),2)+' '+num(y(v),2)).join('')
const pos=(n,size)=>(size<=1 ? .5 : n/(size-1))
function ticks(min,max,n=5){
  const gap=Math.max((max-min)/n,0.00001)
  const unit=10**Math.floor(Math.log10(gap))
  const step=unit*([1,1.5,2,2.5,3,4,5,6,8,10].find(v=>v>=gap/unit)||10)
  const lo=Math.floor(min/step)*step, hi=Math.ceil(max/step)*step
  return {lo,hi:Math.max(hi,lo+step),step,list:Array.from({length:Math.round((hi-lo)/step)+1},(_,i)=>+(lo+i*step).toPrecision(10))}
}
function dateTicks(rows,x,y,w,key,format){
  const n=Math.min(rows.length,Math.max(3,Math.floor(w/132)+1))
  return Array.from({length:n},(_,j)=>{
    const i=Math.round(pos(j,n)*(rows.length-1))
    return txt(x(i),y,format(rows[i][key]),n===1?'middle':j===0?'start':j===n-1?'end':'middle')
  }).join('')
}

export function watchPlot(host,render){
  if(!host) return ()=>{}
  let frame, cleanup, last=''
  function paint(){
    const w=host.clientWidth,h=host.clientHeight
    if(!w||!h||last===w+'x'+h) return
    last=w+'x'+h
    cleanup?.()
    cleanup=render(host,w,h)
  }
  const observer=new ResizeObserver(()=>{
    cancelAnimationFrame(frame)
    frame=requestAnimationFrame(paint)
  })
  observer.observe(host)
  paint()
  return ()=>{observer.disconnect();cancelAnimationFrame(frame);cleanup?.()}
}

// A redraw may prepend or append a bar. Remember the selected timestamp, never an array index.
const pinnedByHost=new WeakMap()
function plot(host,w,h,html,options){
  const {cursor,left,right,count,initial,onHover,onPick,stay,desc,keyAt}=options
  host.innerHTML=`<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="plot-svg" role="img" aria-label="${desc}">${html}<g class="crosshair"></g></svg><div class="tip" hidden></div>`
  const svg=host.querySelector('svg'),focus=svg.querySelector('.crosshair'),tip=host.querySelector('.tip')
  let active=clamp(initial??count-1,0,count-1), locked=false, touchX=0
  host.tabIndex=0
  host.setAttribute('aria-label',desc+'。左右方向键切换日期，回车选择，Esc 复位。')
  function show(i,detail=true){
    active=clamp(i,0,count-1)
    if(locked&&keyAt)pinnedByHost.set(host,keyAt(active))
    const res=cursor(active)
    focus.innerHTML=res.svg
    tip.hidden=!detail||!res.html
    if(!tip.hidden){
      tip.innerHTML=res.html
      const width=tip.offsetWidth
      tip.style.left=clamp(res.x+(res.x>w*.54?-width-18:18),4,Math.max(4,w-width-4))+'px'
      tip.style.top='10px'
    }
    onHover?.(active)
  }
  function locate(e){
    if(count===1)return 0
    const x=e.clientX-host.getBoundingClientRect().left
    if(options.nearest)return options.nearest(x)
    return clamp(Math.round((x-left)/(right-left)*(count-1)),0,count-1)
  }
  function reset(){
    pinnedByHost.delete(host)
    locked=false;tip.hidden=true
    if(stay)show(initial??count-1,false)
    else {focus.innerHTML='';options.onLeave?.()}
  }
  const controller=new AbortController()
  const on=(event,fn)=>host.addEventListener(event,fn,{signal:controller.signal})
  on('pointerdown',e=>{touchX=e.clientX})
  on('pointermove',e=>{if(!locked&&!e.target?.closest?.('.pane-control')&&(e.pointerType!=='touch'||Math.abs(e.clientX-touchX)>5))show(locate(e),e.pointerType!=='touch'||!stay)})
  on('pointerleave',()=>{if(!locked)reset()})
  on('click',e=>{
    if(e.target?.closest?.('.rights-mark,.pane-control,select,button'))return
    const i=locate(e)
    if(locked&&i===active){reset();return}
    locked=true;show(i,!stay);onPick?.(i)
  })
  on('keydown',e=>{
    if(e.target?.closest?.('.pane-control,select,button'))return
    if(e.key==='Escape'){reset();return}
    if(e.key==='Enter'){locked=true;show(active,!stay);onPick?.(active);return}
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
    e.preventDefault()
    locked=true
    show(e.key==='Home'?0:e.key==='End'?count-1:active+(e.key==='ArrowLeft'?-1:1))
    if(stay)onPick?.(active)
  })
  if(stay)show(active,false)
  if(Number.isInteger(options.select)&&options.select>=0&&options.select<count){
    locked=true;show(options.select)
  }else if(keyAt&&pinnedByHost.has(host)){
    const key=pinnedByHost.get(host)
    pinnedByHost.delete(host)
    for(let i=0;i<count;i++)if(keyAt(i)===key){locked=true;show(i);break}
  }
  return ()=>controller.abort()
}
