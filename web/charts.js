export * from './plots.js'
export {breakoutLevels,guides} from './technicals.js'
export {candleChart} from './livechart.js'
import {area,grid,dash,dot,shade,path,line,poly,plot,pos,ticks,txt,dateTicks} from './plots.js'
const num = (n,p=2)=>Number(n).toFixed(p)
const pct = n=>(n>0?'+':'')+num(100*n)+'%'
const date = s=>s.replaceAll('-','.')
export function performanceChart(host,w,h,data,shown,from=0){
  const rows=data.curve.slice(from)
  const n=rows.length,small=w<580
  const L=small?40:52,R=w-(small?9:16),T=14,DD=h-76,B=DD-33,D=h-28
  const x=i=>L+pos(i,n)*(R-L)
  const curves=[
    {key:'nav',label:'策略',color:'var(--blue)',values:rows.map(a=>a[1]-1)},
    {key:'bench',label:'沪深300',color:'var(--gold)',values:rows.map(a=>a[2]-1)},
    {key:'equal',label:'同池等权',color:'var(--pool)',values:data.equal.slice(from).map(v=>v-1)}
  ].filter(s=>shown[s.key])
  const all=curves.flatMap(s=>s.values)
  const axis=ticks(Math.min(-.001,...all),Math.max(.001,...all),5)
  const y=v=>T+(axis.hi-v)/(axis.hi-axis.lo)*(B-T)
  const dd=rows.map(r=>r[3]), low=Math.min(-.001,...dd)
  const yd=v=>DD+(v/low)*(D-DD)
  let body=`<defs>${shade('navFill','var(--blue)',.16)}</defs>`
  for(const t of axis.list){
    body+=line(L,y(t),R,y(t),Math.abs(t)<1e-8?dash:grid)
    body+=txt(L-9,y(t)+4,num(100*t,axis.step<.01?1:0)+'%','end')
  }
  if(shown.nav)body+=area(poly(curves[0].values,x,y)+`L${R} ${B} L${L} ${B}Z`,'url(#navFill)')
  for(const s of curves.slice().reverse()){
    body+=path(poly(s.values,x,y),s.color,s.key==='nav'?2.3:1.6)
    body+=dot(R,y(s.values.at(-1)),s.key==='nav'?4:3,s.color)
  }
  body+=txt(L,DD-10,'策略回撤','start','class="sub-label"')
  body+=txt(R,DD-10,'区间低点  '+pct(low===-.001&&Math.min(...dd)>-.001?Math.min(...dd):low),'end')
  body+=line(L,DD,R,DD,grid)+line(L,D,R,D,grid)
  body+=area(poly(dd,x,yd)+`L${R} ${DD}L${L} ${DD}Z`,'var(--ddfill)')
  body+=path(poly(dd,x,yd),'var(--ddline)',1.2)
  body+=dateTicks(rows,x,h-5,w,0,s=>date(s).slice(0,n<200?10:7))
  function cursor(i){
    const xx=x(i),d=rows[i]
    let svg=line(xx,T,xx,D,dash)+dot(xx,yd(d[3]),3,'var(--ddline)')
    let html=`<b>${date(d[0])}</b>`
    for(const s of curves){
      svg+=dot(xx,y(s.values[i]),4,s.color)
      html+=`<div><i style="background:${s.color}"></i>${s.label}<strong>${pct(s.values[i])}</strong></div>`
    }
    html+=`<hr><div>回撤 <strong>${pct(d[3])}</strong></div><div>持仓 ${d[5]} 只<strong>${num(d[4]*100,1)}%</strong></div>`
    return {x:xx,svg,html}
  }
  return plot(host,w,h,body,{left:L,right:R,count:n,cursor,desc:'累计收益和策略回撤，单位百分比'})
}
export function spark(values,w=100,h=30){
  if(!values.length)return ''
  const low=Math.min(...values),high=Math.max(...values)
  const d=poly(values,i=>pos(i,values.length)*w,v=>h-2-(v-low)/(high-low||1)*(h-4))
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${path(d,'currentColor',1.6)}</svg>`
}
