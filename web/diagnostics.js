import {S,$,api,button,cash,date,drawer,esc,icon,loading,num,pct,signed,tone} from './ui.js'
import {area,grid,dash,dot,shade,path,line,poly,plot,pos,ticks,txt,dateTicks} from './plots.js'

export const points=n=>Number.isFinite(n)?signed(n*100)+' 个百分点':'—'
export const metric=(label,value,note='',cls='')=>`<div class="inv-stat"><span>${label}</span><strong class="${cls}">${value}</strong>${note?'<small>'+note+'</small>':''}</div>`
export const researchLink=page=>S.info.mobile?'':button('oneAsset',page,icon('target',16)+'单只证券','go-industry','切换到股票或 ETF 研究')+
  (S.info.allocations?button('page','test/rotation',icon('chart',15)+'ETF 轮动','go-industry','四种 ETF 配置方法与月度等权对比'):'')+
  (S.info.volumeFactors?button('page','strategies/factors/'+(S.info.volumeFactors[S.lab?.model]?S.lab.model:S.factorState?.model||'relvol'),
    icon('bars',15)+'量价因子','go-industry','分组收益、Rank IC 与因子排名'):'')+
  (S.info.blend?button('page','strategies/blend',icon('layers',15)+'多因子选股','go-industry','估值、财务和量价组合回测'):'')
export const trackColors=['var(--blue)','var(--gold)','var(--pool)']
export function trackStats(returns){
  let peak=1,dd=0,index=0,low=0,high=0
  const drops=returns.map((r,i)=>{
    if(1+r>=peak){peak=1+r;index=i}
    const current=(1+r)/peak-1
    if(current<dd){dd=current;high=index;low=i}
    return current
  })
  const moves=returns.slice(1).map((r,i)=>(1+r)/(1+returns[i])-1)
  const mean=moves.reduce((a,b)=>a+b,0)/moves.length
  const volatility=moves.length>1?Math.sqrt(moves.reduce((s,r)=>s+(r-mean)**2,0)*252/(moves.length-1)):null
  return {total:returns.at(-1),dd,high,low,drops,volatility}
}

// Keep zero in view, without allocating a whole tick above a drawdown or below a total loss.
export function trackRange(values,bands,drop=false){
  let min=Math.min(0,...values),max=Math.max(0,...values)
  if(min===max){min=-.0001;max=drop?0:.0001}
  const range=ticks(min,max,bands)
  if(min>=-1&&range.lo< -1){
    range.lo=-1
    range.list=range.list.filter(t=>t>=-1)
    if(range.list[0]+1>=range.step*.6)range.list.unshift(-1)
  }
  return range
}

// Inputs are already rebased on the same dates. No merging of asynchronous calendars here.
export function trackChart(host,w,h,dates,lines,desc,events=[],showMarkers=true){
  const L=w<420?48:59,R=w-13,T=16,B=h-27,n=dates.length
  const values=lines.flatMap(s=>s.values)
  const range=trackRange(values,h<250?3:5,lines[0].drop)
  const x=i=>L+pos(i,n)*(R-L),y=v=>T+(range.hi-v)/(range.hi-range.lo)*(B-T)
  const color=j=>lines[j].color||trackColors[j]
  const points=new Map(events.map(e=>[e.date,e]))
  let body='<defs>'+shade('glTrack',color(0),.15)+'</defs>'
  for(const v of range.list)body+=line(L,y(v),R,y(v),v===0?dash:grid)+txt(L-8,y(v)+4,pct(v,range.step>=.01?0:range.step>=.001?1:2,false),'end')
  body+=area(poly(lines[0].values,x,y)+'L'+R+' '+B+'L'+L+' '+B+'Z','url(#glTrack)')
  for(let j=lines.length-1;j>=0;j--){
    const s=lines[j]
    const dashed=s.dashed??(j!==0)
    body+=path(poly(s.values,x,y),color(j),j===0?2.15:1.7,dashed?'stroke-dasharray="5 3"':'')
    body+=dot(R,y(s.values.at(-1)),j?3:3.7,color(j))
  }
  if(showMarkers&&events.length){
    const lookup=new Map(dates.map((d,i)=>[d,i]))
    const radius=events.length*18>R-L?2.6:3.6
    for(const e of events){
      const i=lookup.get(e.date)
      if(i==null)continue
      const yy=y(lines[0].values[i]),c=e.buy?'var(--up)':'var(--down)'
      body+=dot(x(i),yy,radius,c)
    }
  }
  const label=d=>w<455&&n<=120?date(d).slice(5):date(d).slice(0,n>170||w<455?7:10)
  body+=dateTicks(dates.map(d=>[d]),x,h-5,R-L,0,label)
  return plot(host,w,h,body,{left:L,right:R,count:n,keyAt:i=>dates[i],desc,cursor:i=>{
    const xx=x(i),trade=points.get(dates[i])
    return {x:xx,svg:line(xx,T,xx,B,dash)+lines.map((s,j)=>dot(xx,y(s.values[i]),4,color(j))).join(''),
      html:'<b>'+date(dates[i])+'</b>'+lines.map((s,j)=>'<div><i style="background:'+color(j)+'"></i>'+esc(s.name)+'<strong>'+pct(s.values[i])+'</strong></div>').join('')+
        (trade?'<hr><div>模拟'+(trade.buy?'买入':'卖出')+'<strong>'+num(trade.price,trade.digits)+'</strong></div>':'')}
  }})
}

export function portfolioNote(data){
  const s=data.summary
  if(S.info.mobile)return ''
  const gap=s.total-data.equal.at(-1)+1
  const description=(value,name)=>Math.abs(value)<.00005?'与'+name+'持平':(value>0?'领先':'落后')+name+' '+num(Math.abs(value)*100)+' 个百分点'
  const caution=s.trades<10?'平仓少于 10 笔':s.exposure<.1?'平均仓位低于 10%':s.drawdown<=-.3?'最大回撤超过 30%':''
  return `<div class="inv-verdict">${icon('shield',16)}<span>${description(gap,'同池等权')}<em>·</em>平均仓位 ${pct(s.exposure,1,false)}<em>·</em>费用及滑点 ${cash(s.charges)} 元</span>
    ${caution?'<small class="risk-chip">'+caution+'</small>':''}
    ${button('portfolioChecks','','分段与成本检验'+icon('right',15),'link')}</div>`
}
export async function showChecks(){
  const config=S.params,data=S.data
  if(!data)return
  drawer('分段与成本检验','<div id="portfolioChecks" class="drawer-body">'+loading('正在按相同规则独立复算…')+'</div>',esc(S.info.models[config.model])+' · '+date(config.start)+' – '+date(config.end))
  const box=$('#portfolioChecks')
  try{
    const check=await api('checks',config)
    if(!box.isConnected)return
    const cards=[['完整区间',data.summary],['前 70%',check.first],['后 30%',check.last],['加费后全期',check.stressed]]
    const back=check.last,base=data.summary
    const line=(label,s)=>s?`<tr><td>${label}<small>${date(s.start)} – ${date(s.end)}</small></td><td class="${tone(s.total)}">${pct(s.total)}</td><td>${pct(s.drawdown)}</td><td>${signed(s.excess*100)}</td><td>${s.trades}</td><td>${cash(s.charges)}</td></tr>`:''
    box.innerHTML=`<div class="checks-top">${metric('后段净收益',pct(back.total),'沪深 300　'+pct(back.total-back.excess),tone(back.total))}
      ${metric('后段回撤',pct(back.drawdown),back.trades+' 笔平仓')}
      ${metric('加费影响 · 百分点',check.stressed?signed((check.stressed.total-base.total)*100):'—','每边增加 '+num(check.extra,1)+' bp 滑点')}</div>
      <div class="scroll"><table><thead><tr><th>区间</th><th>净收益</th><th>最大回撤</th><th>超额 · 百分点</th><th>平仓</th><th>费用 · 元</th></tr></thead>
      <tbody>${cards.map(([title,r])=>line(title,r)).join('')}</tbody></table></div>
      <p>按交易日切分，每段从现金重新开始，沿用相同规则与股票池。前段持仓不会带入后段，两段收益不能直接拼接。</p>
      <p>${back.trades<10?'后段平仓不足 10 笔，少数交易就可能改变结果。':''}超额按策略净收益减同期沪深 300 价格指数收益计算。固定样本有选择偏差，反复调参后的后段也不能视为独立样本外证据。</p>
      <p>${check.extra?'加费后重算全期下单数量和成交，变化以百分点计。':'当前滑点已达上限，不再增加费用。'}同池等权按期初等额买入、无费用、不调仓的假设计算。</p>`
  }catch(e){box.innerHTML='<p>'+esc(e.message)+'</p>'}
}
