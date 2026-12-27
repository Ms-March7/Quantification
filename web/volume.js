// A stock or ETF against its own past. Never add the current watchlist to an old universe.
import {S,$,api,button,date,drawer,empty,esc,factorValue,icon,loading,num,pct,tag,tone} from './ui.js'
import {area,dash,dateTicks,dot,grid,line,path,plot,pos,txt,watchPlot} from './plots.js'

const levels={low:'低位',middle:'中间',high:'高位'}
const metrics={relvol:'相对成交量',pvlink:'量价相关',volbias:'涨跌量差',vwapedge:'收盘强度',turn20:'日均换手率',impact:'价格冲击'}
const label=v=>v==null?'—':pct(v,1,false)
const value=(key,v)=>factorValue(key,v)
const option=(k,v,html,on)=>`<button type="button" data-vol="${k}" data-id="${v}" class="${on?'on':''}" aria-pressed="${on}">${html}</button>`

export function profileChart(host,w,h,rows,key){
  const L=43,R=w-9,T=10,B=h-23
  const x=i=>L+(R-L)*pos(i,rows.length),y=v=>B-(B-T)*v
  const range=(hi,lo)=>area(`M${L},${y(hi)} H${R} V${y(lo)} H${L}Z`,'var(--sunken)')
  let svg=range(1,.8)+range(.2,0),d='',started=false
  for(const v of [0,.2,.5,.8,1]){
    svg+=line(L,y(v),R,y(v),v===.2||v===.8?dash:grid)+txt(L-7,y(v)+4,num(v*100,0)+'%','end')
  }
  rows.forEach(([,raw,p],i)=>{
    if(p==null){started=false;return}
    d+=(started?'L':'M')+x(i)+' '+y(p)
    started=true
    if(rows[i-1]?.[2]==null&&rows[i+1]?.[2]==null)svg+=dot(x(i),y(p),3.4,'var(--blue)')
  })
  svg+=path(d,'var(--blue)',1.8)+dateTicks(rows,x,h-3,w-L,0,s=>date(s).slice(5))
  const last=rows.at(-1)[2]
  if(last!=null)svg+=dot(R,y(last),3.8,'var(--blue)')
  return plot(host,w,h,svg,{left:L,right:R,count:rows.length,desc:metrics[key]+'历史分位变化',keyAt:i=>rows[i][0],cursor:i=>{
    const [day,raw,rank]=rows[i],xx=x(i)
    return {x:xx,svg:line(xx,T,xx,B,dash)+(rank!=null?dot(xx,y(rank),4,'var(--blue)'):''),
      html:`<b>${date(day)}</b><div>${metrics[key]}<strong>${value(key,raw)}</strong></div><div>历史分位<strong>${label(rank)}</strong></div>`}
  }})
}

export function eventTable(row,term){
  const events=row.events[term],live=events[row.level]
  const last=live?.last
  const tr=Object.entries(levels).map(([key,l])=>{
    const r=events[key],active=key===row.level
    return `<tr class="${active?'current':''}"><td>${l} ${active?tag('本期','soft'):''}</td>
      <td>${r.n}</td><td class="${tone(r.mean)}">${pct(r.mean)}</td>
      <td class="${tone(r.median)}">${pct(r.median)}</td><td>${label(r.positive)}</td></tr>`
  }).join('')
  const blocked=Object.values(events).reduce((n,r)=>n+r.blocked,0)
  const tip=!row.level?'当前有效历史不足，暂无分位。':live.n<12?'同档只有 '+live.n+' 个有效窗口，样本偏少。':''
  return `<div class="scroll"><table><thead><tr><th>历史分位</th><th>次数</th><th>平均收益</th><th>中位数</th><th>上涨占比</th></tr></thead>
    <tbody>${tr}</tbody></table></div>
    ${tip?'<p class="warntext">'+tip+'</p>':''}
    ${last?`<p>最近一次已到期的同档信号为 ${date(last.signal)}。开盘至开盘 ${date(last.entry)} – ${date(last.exit)}，毛收益 <b class="${tone(last.ret)}">${pct(last.ret)}</b>。</p>`:''}
    ${blocked?'<p>缺交易日或触及交易限制，跳过 '+blocked+' 个窗口。</p>':''}`
}

export async function showVolume(code,name){
  const dialog=$('#drawer'),req=new AbortController()
  let key='relvol',term=5,stop
  drawer(esc(name)+' · 量价',`<div class="drawer-body" id="volumeStudy">${loading('读取已收盘日线…')}</div>`,
         code+'　与自身历史比较')
  const box=$('#volumeStudy')
  dialog.addEventListener('close',()=>{req.abort();stop?.()},{once:true})
  let data
  try{data=await api('volume-profile?code='+code,undefined,req.signal)}
  catch(e){
    if(box.isConnected&&dialog.open)box.innerHTML=empty(e.message)+button('volumeProfile',code,'重试','btn')
    return
  }
  if(!box.isConnected||!dialog.open)return
  function paint(){
    stop?.()
    const row=data.rows[key],rule=S.info.volumeFactors[key]
    const first=row.series.findIndex(r=>r[2]!=null)
    const series=row.series.slice(Math.max(first,0))
    const chart=first!==-1
    const tags=Object.entries(data.rows).map(([k,r])=>option('metric',k,
      `<span>${metrics[k]}</span><strong>${value(k,r.value)}</strong><small>${r.value==null?'缺有效数据':r.rank==null?'历史不足':'分位 '+label(r.rank)}</small>`,key===k)).join('')
    const terms=[1,5,20].map(h=>option('term',h,h+' 日',h===term)).join('')
    const latest=chart?`<div id="volumePlot" class="inv-plot"></div>`:
      `<p>历史分位至少需要此前 ${data.minimum} 个有效值。当前可用 ${row.count} 个。${row.value==null?'本期缺少足够的有效量价数据。':''}</p>`
    box.innerHTML=`<section class="vo-top">
      <div class="one-title"><b>收盘日 ${date(data.asOf)}</b><small>${esc(data.source)} · ${data.count} 日</small></div>
      ${data.warning?'<p class="warntext">'+esc(data.warning)+'</p>':''}
      <div class="vo-tiles">${tags}</div>
      <p>${esc(rule.formula)}</p>
      <div class="one-title"><h3>${metrics[key]} · 历史分位</h3>
       <small>此前 ${row.count} 个有效值 ${row.level?' · '+levels[row.level]:''}</small></div>${latest}
      </section>
      <section><div class="one-title"><h3>历史分位与后续收益</h3><div class="inv-chips">${terms}</div></div>
        ${eventTable(row,term)}
        <details><summary>样本和算法</summary>
          <p>日线从 ${date(data.start)} 到 ${date(data.asOf)}。每个收盘值在此前至多 ${data.lookback} 个交易日中比较，同值按中间位置计算。低位不超过 20%，高位不低于 80%，其余归中间。图显示最近至多 126 日。</p>
          <p>各档按时间先后取互不重叠的窗口，不同档之间可能重叠。信号次日开盘起算，${term} 个交易日后按复权开盘价计算毛收益，不含费用。已知缺日不跨越。${data.market==='cn'?'按已知风险警示和开盘涨跌停过滤。':'未模拟逐笔流动性或涨跌停。'}</p>
          <p>${esc(rule.risk)} 历史分布仅描述样本，不构成收益预测。</p>
        </details>
        ${data.market==='hk'?'<p>港股按后复权行情的有效交易日计，不用原始港元成交额推算复权均价或人民币冲击。</p>':''}
      </section>
      <div class="vo-actions">${button('page','live/quote/'+code+'/day',icon('bars',15)+'日 K','btn')}
        ${button('page','strategies/one/'+code,'单只策略','btn')}
        ${button('page','strategies/factors/'+key,'固定股票池因子研究'+icon('arrow',14),'link')}</div>`
    if(chart)stop=watchPlot($('#volumePlot'),(el,w,h)=>profileChart(el,w,h,series,key))
  }
  box.addEventListener('click',e=>{
    const el=e.target.closest('[data-vol]')
    if(!el)return
    if(el.dataset.vol==='metric')key=el.dataset.id
    else term=+el.dataset.id
    const opened=$('details',box)?.open,top=dialog.scrollTop
    paint()
    if(opened)$('details',box).open=true
    dialog.scrollTop=top
    $('[data-vol="'+el.dataset.vol+'"][data-id="'+el.dataset.id+'"]',box)?.focus({preventScroll:true})
  })
  paint()
}
