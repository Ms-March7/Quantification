import {round} from './market.js'
export const sum=values=>values.reduce((a,b)=>a+b,0)
export const mean=values=>values.length?sum(values)/values.length:null
export function median(values){
  if(!values.length)return null
  const a=[...values].sort((x,y)=>x-y)
  const middle=a.length>>1
  return a.length%2?a[middle]:(a[middle-1]+a[middle])/2
}
export function pathStats(values,dates){
  const total=values.at(-1)/values[0]-1
  const returns=values.slice(1).map((v,i)=>values[i]?v/values[i]-1:0)
  const span=(Date.parse(dates.at(-1))-Date.parse(dates[0]))/86400000
  const annual=span>=30?(1+total)**(365.2425/span)-1:null
  const avg=mean(returns)
  const risk=returns.length>1?Math.sqrt(sum(returns.map(x=>(x-avg)**2))/(returns.length-1)):null
  let high=values[0],prior=dates[0],drawdown=0,peak=prior,trough=prior
  for(let i=0;i<values.length;i++){
    const v=values[i]
    if(v>=high){high=v;prior=dates[i]}
    if(v/high-1<drawdown){drawdown=v/high-1;peak=prior;trough=dates[i]}
  }
  return {total,annual,drawdown,peak,trough,volatility:risk==null?null:risk*Math.sqrt(252),
    sharpe:risk&&span>=30?avg/risk*Math.sqrt(252):null}
}
export function describe(curve,closed,opened,counts,fees,traded){
  const dates=curve.map(r=>r[0]),nav=curve.map(r=>r[1]),index=curve.map(r=>r[2])
  const stats=pathStats(nav,dates),benchmark=pathStats(index,dates)
  const returns=closed.map(t=>t.ret)
  const wins=closed.filter(l=>l.pnl>0)
  const gain=sum(wins.map(l=>l.pnl)),loss=-sum(closed.filter(l=>l.pnl<0).map(l=>l.pnl))
  const summary={...stats,benchmark,excess:stats.total-benchmark.total,counts,
    start:dates[0],end:dates.at(-1),sessions:dates.length,trades:closed.length,open:opened.length,
    net:curve.at(-1)[6],cash:curve.at(-1)[7],realized:round(sum(closed.map(l=>l.pnl))),
    floating:round(sum(opened.map(l=>l.pnl))),avgReturn:mean(returns),medianReturn:median(returns),
    win:closed.length?wins.length/closed.length:null,profitFactor:loss?gain/loss:null,
    holding:mean(closed.map(l=>l.days)),exposure:mean(curve.map(r=>r[4])),
    charges:round(sum(fees)),traded,
    fees:Object.fromEntries(['broker','transfer','tax','slip'].map((k,i)=>[k,round(fees[i])]))}
  const group=width=>{
    let n=1,b=1
    const data=[]
    dates.forEach((d,i)=>{
      if(d.slice(0,width)===dates[i+1]?.slice(0,width))return
      data.push([d.slice(0,width),n?nav[i]/n-1:null,index[i]/b-1])
      n=nav[i];b=index[i]
    })
    return data
  }
  return {summary,monthly:group(7),yearly:group(4)}
}
