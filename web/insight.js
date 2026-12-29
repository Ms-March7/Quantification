// A shared time axis for the fund and capital views, using the desktop chart controls.
import {esc,num,cash,tone,date,empty} from './ui.js'
import {watchPlot,plot,shade,ticks,bar,area,grid,dash,line,dot,txt,path,pos,clamp} from './plots.js'

export const unitPct=(v,p=2,signed=true)=>Number.isFinite(v)?(v>0&&signed?'+':'')+num(v,p)+'%':'—'
export const amount=v=>Number.isFinite(v)?(v>0?'+':'')+cash(v):'—'
export function stats(list){
  return list.map(([label,value,sign])=>`<div><span>${label}</span><b class="${tone(sign)}">${value}</b></div>`).join('')
}
export function strip(label,items,value,attr){
  return `<div class="gl-seg" role="group" aria-label="${esc(label)}">${Object.entries(items).map(([k,t])=>
    `<button type="button" data-${attr}="${esc(k)}" aria-pressed="${String(k)===String(value)}">${esc(t)}</button>`).join('')}</div>`
}

// Keep extrema in each pixel bucket. Pointer and keyboard queries always use
// the original series, including all points in a multi-decade history.
export function sample(points,width){
  if(points.length<=width*2)return points
  const out=[]
  for(let head=0;head<points.length;){
    let end=head+1,lo=head,hi=head
    const at=Math.floor(points[head].x)
    while(end<points.length&&Math.floor(points[end].x)===at){
      if(points[end].y<points[lo].y)lo=end
      if(points[end].y>points[hi].y)hi=end
      end++
    }
    for(const i of new Set([head,Math.min(lo,hi),Math.max(lo,hi),end-1]))out.push(points[i])
    head=end
  }
  return out
}

export function timeline(host,rows,opts){
  const vals=rows.map(r=>r.value).filter(Number.isFinite)
  if(!vals.length){
    host.innerHTML=empty('该区间没有可绘制的数据')
    return ()=>{}
  }
  const bars=opts.bars,blue=opts.color||'var(--blue)'
  const low=Math.min(...vals),high=Math.max(...vals)
  const pad=high===low?Math.max(.0001,Math.abs(low)*.01):0
  return watchPlot(host,(el,w,h)=>{
    const top=15,end=h-28,bottom=bars?Math.round(h*.52):end
    const scale=ticks(low-pad,high+pad,bars?3:4)
    const fmt=opts.format
    const labels=scale.list.map(n=>fmt(n))
    const l=Math.max(bars?57:35,10+Math.max(...labels.map(t=>t.length))*6.3),right=w-10
    const width=Math.max(20,right-l),count=rows.length,dist=width/Math.max(1,count)
    const x=i=>l+(bars?dist*(i+.5):pos(i,count)*width)
    const y=v=>bottom-(v-scale.lo)/(scale.hi-scale.lo)*(bottom-top)
    const base=opts.underwater?y(0):bottom
    const fill=opts.underwater?shade('gl-area',blue,.2).replace('y1="0"','y1="1"').replace('y2="1"','y2="0"'):shade('gl-area',blue,.18)
    let art=`<defs>${fill}</defs>`
    scale.list.forEach((v,i)=>{
      art+=txt(l-10,y(v)+4,labels[i],'end')+line(l,y(v),right,y(v),v===0?dash:grid)
    })
    const segment=[]
    function flush(){
      if(segment.length){
        const d=sample(segment,width).map(({x,y},i)=>(i?'L':'M')+x.toFixed(2)+' '+y.toFixed(2)).join('')
        art+=area(d+`L${segment.at(-1).x} ${base} L${segment[0].x} ${base}Z`,'url(#gl-area)')+path(d,blue,count>450?1.55:2.05)
        if(segment.length===1)art+=dot(segment[0].x,segment[0].y,3.5,blue)
        segment.length=0
      }
    }
    rows.forEach((r,i)=>{
      if(!Number.isFinite(r.value))flush()
      else segment.push({x:x(i),y:y(r.value)})
    })
    flush()
    if(opts.markers)rows.forEach((r,i)=>{
      if(r.event&&Number.isFinite(r.value))art+=dot(x(i),y(r.value),3.5,'var(--gold)')
    })
    const last=rows.at(-1).value
    if(Number.isFinite(last))art+=dot(x(count-1),y(last),4,blue)
    if(bars){
      const cap=Math.max(1,...rows.map(r=>Math.abs(r.bar||0)))
      const start=bottom+35,zero=(start+end)/2,span=(end-start)/2
      const label=v=>Math.abs(v)>=1e8?num(v/1e8,1)+'亿':Math.abs(v)>=1e4?num(v/1e4,0)+'万':num(v,0)
      art+=txt(l,bottom+20,esc(opts.barLabel),'start','class="sub-label"')
      for(const s of [1,0,-1]){
        const at=zero-s*span
        art+=txt(l-10,at+4,label(s*cap),'end')+line(l,at,right,at,s?grid:'stroke="var(--dim)" opacity=".6"')
      }
      rows.forEach(({bar:v},i)=>{
        if(!v||!Number.isFinite(v))return
        const size=Math.abs(v)/cap*span
        art+=bar(x(i),v>0?zero-size:zero,clamp(dist*.66,1,18),size,v>0?'var(--up)':'var(--down)','fill-opacity=".83"')
      })
    }
    const long=rows[0].date.slice(0,4)!==rows.at(-1).date.slice(0,4)
    const year=Number(rows.at(-1).date.slice(0,4))-Number(rows[0].date.slice(0,4))>2
    const ticksN=Math.min(count,Math.max(2,Math.floor(width/(long?102:79))+1),7)
    for(let j=0;j<ticksN;j++){
      const i=Math.round(pos(j,ticksN)*(count-1)),d=date(rows[i].date)
      art+=txt(x(i),h-6,year?d.slice(0,7):long?d.slice(2):d.slice(5),ticksN===1?'middle':j===0?'start':j===ticksN-1?'end':'middle')
    }
    const cursor=i=>{
      const r=rows[i]
      const svg=line(x(i),top,x(i),end,dash)+(Number.isFinite(r.value)?dot(x(i),y(r.value),4.8,blue):'')
      return {x:x(i),svg,html:`<strong>${date(r.date)}</strong>${opts.tip(r)}`}
    }
    return plot(el,w,h,art,{desc:opts.label,count,left:x(0),right:x(count-1),cursor,keyAt:i=>rows[i].date,
      select:opts.selected?rows.findIndex(r=>r.date===opts.selected):-1,
      onPick:i=>opts.pick?.(rows[i]),onHover:i=>opts.hover?.(rows[i]),onLeave:()=>opts.hover?.(null)})
  })
}
