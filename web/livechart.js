import {line,txt,dot,area,grid,dash,shade,path,bar,poly,ticks,dateTicks,plot,clamp,pos} from './plots.js'
import {num,signed,cash,tone,esc} from './ui.js'
import {enrich,overlays,guides,inks,barColor,guideFields} from './technicals.js'
export {enrich} from './technicals.js'
import {drawPanels,panelLayout,alignModelPane} from './panels.js'
import {windowOf} from './viewport.js'
import {markRights,bases} from './rights.js'
import {quoteIssue} from './quoteclock.js'

export const maColors={5:'var(--blue)',10:'var(--gold)',20:'var(--purple)',60:'var(--pool)'}
export const lots=(v,hk=false)=>v==null?'—':(v>=1e8?num(v/1e8,2)+' 亿':v>=1e4?num(v/10000,2)+' 万':num(v,Number.isInteger(v)?0:2)+' ')+(hk?'股':'手')
export const digits=b=>!b?.index&&/^(sh5|sz1|hk)/.test(b?.code)?3:2

// A provider can return a shorter page and still label it as all available history.
export function coversHistory(next,current){
  return (next.history==='all'||next.history==='partial')&&
    !!next.historyStart&&next.historyStart<=current.historyStart&&next.date>=current.date&&
    next.rows?.length>=current.rows.length
}

// A partial prefix can be expensive. While the quote is unchanged, or the
// latest A-share daily bar can be updated locally, let manual retry take priority.
export function historyRefreshDelay(data,stamp){
  if(!data?.extended||data.history!=='partial')return 30000
  if(stamp&&stamp.slice(0,10)>data.date)return 30000
  if(!stamp||stamp===data.quoted)return 300000
  return data.period==='day'&&!data.index&&!data.code?.startsWith('hk')?300000:30000
}

export function buildTape(data,book,trace=null,lengths,view){
  const rows=data.rows.map(r=>{
    const study=data.period==='day'?trace?.get(r.time):null
    return study?{...r,study}:{...r}
  })
  if(!rows.length)return rows
  const last=rows.at(-1)
  const hk=data.code?.startsWith('hk')
  const match=!data.index&&!hk&&(!data.code||data.code===book?.code)&&book?.quote_at?.slice(0,10)===data.date&&
    !quoteIssue(book)&&!book?.flags?.some(s=>/倒退|超前|滞后/.test(s))
  const scale=data.basis==='hfq'?data.scale:1
  if(data.period==='day'&&Number.isFinite(scale)&&scale>0&&match&&book.last>0&&book.open>0&&book.high>=Math.max(book.last,book.open)&&book.low>0&&book.low<=Math.min(book.last,book.open)&&
    (book.volume==null||last.v==null||book.volume+1>=last.v)){
    Object.assign(last,{c:book.last*scale,o:book.open*scale,h:book.high*scale,l:book.low*scale,
      v:book.volume??last.v,a:book.amount??last.a,turn:book.turnover??last.turn,
      change:book.prev>0?book.last/book.prev-1:last.change})
  }
  if(data.period==='line'&&match&&book.last>0&&book.volume>0&&book.amount>0){
    const ts=book.quote_at.slice(11,16)
    if(ts>=last.time&&ts<='15:00'&&((ts>='09:30'&&ts<='11:30')||ts>='13:00')&&book.volume>=last.volume&&(!last.amount||book.amount+1>=last.amount)){
      const avg=book.amount/book.volume/100,tick=10**(-digits(book))
      if(!Number.isFinite(avg)||book.low>0&&avg<book.low-tick||book.high>0&&avg>book.high+tick){
        // A unit or timestamp mismatch must not rescale the price axis or create phantom volume.
        last.disputed=true
        return enrich(rows,lengths,view)
      }
      const prev=ts===last.time?rows.at(-2):last
      const sample={time:ts,c:book.last,volume:book.volume,amount:book.amount,avg,
        v:Math.max(0,book.volume-(prev?.volume||0)),a:Math.max(0,book.amount-(prev?.amount||0)),partial:true}
      if(ts===last.time)rows[rows.length-1]=sample
      else rows.push(sample)
    }
  }
  return enrich(rows,lengths,view)
}
function intradayScale(hk,half,small){
  const size=half?150:hk?331:241
  const x=s=>{
    const [a,b]=s.split(':').map(Number)
    return (60*a+b-(a<13?570:hk?629:659))/size
  }
  const ticks=half?[[0,'09:30'],[1/3,'10:20'],[2/3,'11:10'],[1,'12:00']]:
    hk?[[0,'09:30'],[75/331,'10:45'],[150/331,small?'午休':'12:00 / 13:00'],[241/331,'14:30'],[1,'16:00']]:
    [[0,'09:30'],[.25,'10:30'],[.5,small?'午休':'11:30 / 13:00'],[.75,'14:00'],[1,'15:00']]
  return {size,x,ticks}
}

// Keep the adjustment basis of trading rules distinct from the user's display preference.
export function prepareReplay(all,o){
  const adjusted=all[0]?.aux?all.map(b=>b.aux):enrich(all.map(b=>({c:b.c*b.factor,h:b.h*b.factor,l:b.l*b.factor,v:b.volume})))
  const rows=all.map((b,i)=>{
    const scale=o.adjusted==='raw'?1:b.factor/o.anchor
    const r={time:b.d,change:b.ref>0?b.c/b.ref-1:null,c:b.c*scale,h:b.h*scale,l:b.l*scale,o:b.o*scale,v:b.volume,
      a:b.amount==null?null:b.amount*1e4,events:b.events,
      study:{event:b[o.model],activity:b.activity,flow:b[o.flow]}}
    const aux=adjusted[i],source={...b}
    for(const k of guideFields){
      if(Number.isFinite(aux[k]))source[k]=aux[k]/b.factor
    }
    guides(source,o.model).forEach(([,v],j)=>{if(Number.isFinite(v))r['guide'+j]=v*scale})
    return r
  })
  enrich(rows,o.cfg?.lengths)
  alignModelPane(rows,adjusted,o.model)
  return rows
}
export function candleChart(host,w,h,all,o){
  const cfg=o.cfg||{panels:['activity','flow'],signals:true,main:'strategy',hidden:[]}
  const data=o.prepared?all:prepareReplay(all,o)
  return tapeChart(host,w,h,data,{...o,cfg,period:'replay',replay:true,
    data:{basis:o.adjusted},flowLabel:o.flowName,count:o.count??data.length})
}

// Only the price axis is logarithmic. All values, tooltips and lower panes stay in original units.
export function logPrices(min,max,count,digits){
  if(!(min>0&&max>=min&&Number.isFinite(max)))return null
  const lo=Math.log(min),hi=Math.log(max)
  const pad=Math.max((hi-lo)*.045,Math.min(.02,10**(-digits)/min))
  const bottom=lo-pad,top=hi+pad,step=(top-bottom)/count
  const low=Math.exp(bottom),high=Math.exp(top)
  if(!(low>0&&high>low&&Number.isFinite(high)))return null
  let list=[]
  if(high/low<2.5){
    list=ticks(low,high,count).list.filter(v=>v>=low&&v<=high)
  }else{
    for(const ticks of [[1,1.5,2,3,5,7],[1,2,5],[1,3],[1]]){
      list=[]
      for(let p=Math.floor(Math.log10(low));p<=Math.ceil(Math.log10(high));p++){
        for(const k of ticks){
          const n=k*10**p
          if(n>=low&&n<=high)list.push(n)
        }
      }
      if(list.length<=count+2)break
    }
  }
  if(list.length<2)list=Array.from({length:count+1},(_,i)=>Math.exp(bottom+step*i))
  return {list,step:list[1]-list[0],position:v=>(top-Math.log(v))/(top-bottom)}
}
// Keep every event available in the detail list and crosshair. Only share a
// glyph when two would occupy the same few pixels at the current zoom.
export function actionMarkers(rows,x,left,right){
  const groups=[]
  for(let i=0;i<rows.length;i++){
    const events=rows[i].events
    if(!events?.length)continue
    const xx=clamp(x(i),left+6,right-6),last=groups.at(-1)
    if(last&&xx-last.x<9)last.events.push(...events)
    else groups.push({x:xx,events:events.slice()})
  }
  for(const [i,m] of groups.entries()){
    m.small=m.events.length>1||m.x-groups[i-1]?.x<20||groups[i+1]?.x-m.x<20
      ||groups.length>(right-left)/27
  }
  return groups
}
// Retain first, last and both extrema in each pixel column in their original
// order. Missing observations break the path even within a single pixel.
export function pixelLine(rows,key,x,y){
  let path='',column=-1,start=-1,low=-1,high=-1,connected=false
  const point=i=>{
    path+=(connected?'L':'M')+x(i).toFixed(1)+' '+y(rows[i][key]).toFixed(2)
    connected=true
  }
  function flush(end){
    if(start<0)return
    const isolated=!connected&&start===end&&!Number.isFinite(rows[end+1]?.[key])
    point(start)
    const a=Math.min(low,high),b=Math.max(low,high)
    if(a>start&&a<end)point(a)
    if(b!==a&&b>start&&b<end)point(b)
    if(end>start)point(end)
    if(isolated)path+='h.1'
    start=-1
  }
  for(let i=0;i<rows.length;i++){
    const value=rows[i][key]
    if(!Number.isFinite(value)){flush(i-1);connected=false;continue}
    const next=Math.floor(x(i))
    if(next!==column||start<0){
      flush(i-1)
      column=next
      start=low=high=i
    }else if(value<rows[low][key])low=i
    else if(value>rows[high][key])high=i
  }
  flush(rows.length-1)
  return path
}

function candles(rows,x,y,width,hollow,thin){
  const bodies=['',''],wicks=['','']
  for(let i=0;i<rows.length;i++){
    const r=rows[i],color=+(r.c<r.o),xx=x(i).toFixed(2)
    if(thin){
      // Wick and body have identical subpixel strokes at this zoom.
      const hi=y(r.h)
      wicks[color]+='M'+xx+' '+hi.toFixed(2)+'V'+Math.max(hi+1,y(r.l)).toFixed(2)
      continue
    }
    const top=Math.min(y(r.o),y(r.c)),bottom=Math.max(top+1,y(r.o),y(r.c))
    wicks[color]+='M'+xx+' '+y(r.h).toFixed(2)+'V'+y(r.l).toFixed(2)
    if(!color&&hollow&&width>2){
      bodies[color]+='M'+(x(i)-width/2).toFixed(2)+' '+top.toFixed(2)+'h'+width+'V'+bottom.toFixed(2)+'h-'+width+'Z'
    }else bodies[color]+='M'+xx+' '+top.toFixed(2)+'V'+bottom.toFixed(2)
  }
  let svg=''
  for(const i of [0,1]){
    const color=i?'var(--down)':'var(--up)'
    if(!wicks[i])continue
    svg+=path(wicks[i],color,Math.min(width,1.1))
    if(thin)continue
    const outline=!i&&hollow&&width>2
    svg+=`<path d="${bodies[i]}" fill="${outline?'var(--paper)':'none'}" stroke="${color}" stroke-width="${outline?1.3:width}"/>`
  }
  return svg
}
export function tapeChart(host,w,h,raw,options){
  const {data,book,period,metric,mas={},onHover,offset,replay=false,cfg}=options
  const intra=period==='line',small=w<595,asLine=data.closeOnly||cfg?.style==='close'
  const view=windowOf(raw.length,intra?0:options.count,intra?0:offset)
  const rows=raw.slice(view.start,view.end)
  if(!rows.length){host.innerHTML='';return ()=>{}}
  const hk=data.code?.startsWith('hk')||false,unit=hk?'港元':'元'
  const timeline=intradayScale(hk,hk&&data.close==='12:00',small)
  const N=rows.length,digitsN=digits(book||data),fixed=v=>Number(v).toFixed(digitsN)
  const panels=cfg?.panels??[metric||'volume']
  const L=small?47:58,R=w-(intra?(small?49:60):10),T=replay?33:15
  const {B,stride,F}=panelLayout(h,w,panels.length,cfg?.size)
  const step=(R-L)/(intra?timeline.size:N)
  const x=intra?(i=>L+timeline.x(rows[i].time)*(R-L)):(i=>L+(i+.5)*step)
  const actions=!intra&&options.marks!==false?actionMarkers(rows,x,L,R):[]
  const floor=actions.length?B-(B-T<155?19:26):B
  const charts=intra?[]:cfg?.main==='strategy'?guides({},options.model).map(([t],i)=>['guide'+i,t]):
    cfg?overlays(cfg.main,cfg.lengths).filter(([k])=>!cfg.hidden?.includes(+k.replace(/^\D+/,''))||!['ma','ema'].includes(cfg.main)):
    overlays('ma').filter(([k])=>mas[k.slice(2)])
  const ink=key=>inks[(cfg&&['ma','ema'].includes(cfg.main)?cfg.lengths.indexOf(+key.replace(/^\D+/,'')):charts.findIndex(([k])=>k===key))%inks.length]||'var(--blue)'
  const pre=book?.prev>0&&book.quote_at.slice(0,10)===data.date?book.prev:null
  // Multi-decade windows and eight averages can exceed engine limits on spread arguments.
  let min=Infinity,max=-Infinity
  for(const r of rows){
    if(intra){
      min=Math.min(min,r.c,r.avg||r.c);max=Math.max(max,r.c,r.avg||r.c)
    }else{
      min=Math.min(min,asLine?r.c:r.l);max=Math.max(max,asLine?r.c:r.h)
      for(const [k] of charts){
        const value=r[k]??r.c
        min=Math.min(min,value);max=Math.max(max,value)
      }
    }
  }
  const center=pre||rows[0].c,span=Math.max(max-center,center-min,center*.001,10**(-digitsN)*2)*1.065
  const pad=Math.max((max-min)*.045,10**(-digitsN))
  const log=!intra&&cfg?.logPrice?logPrices(min,max,floor-T<220?4:6,digitsN):null
  const label=log?'对数坐标':!intra&&cfg?.logPrice?'含非正值 · 线性坐标':''
  options.onScale?.(label)
  const axis=log||(intra?{lo:center-span,hi:center+span,list:[-1,-.5,0,.5,1].map(q=>center+q*span)}:
    ticks(min-pad,max+pad,floor-T<220?4:6))
  if(!log&&!intra&&min>=0){
    // A few decades of growth can otherwise add a whole negative tick below zero.
    axis.lo=Math.max(0,axis.lo)
    axis.hi=Math.min(axis.hi,max+2*pad)
    axis.list=axis.list.filter(v=>v>=axis.lo&&v<=axis.hi)
  }
  const y=log?v=>T+log.position(v)*(floor-T):v=>T+(axis.hi-v)/(axis.hi-axis.lo)*(floor-T)
  const series=(key,func,color,width,extra='')=>{
    if(!intra&&step<.22){
      const d=pixelLine(rows,key,x,func)
      return d?path(d,color,width,extra):''
    }
    let d='',cont=false
    for(let i=0;i<N;i++){
      const value=rows[i][key]
      if(!Number.isFinite(value)){cont=false;continue}
      d+=(cont?'L':'M')+x(i).toFixed(1)+' '+func(value).toFixed(2)
      if(!cont&&!Number.isFinite(rows[i+1]?.[key]))d+='h.1'
      cont=true
    }
    return d?path(d,color,width,extra):''
  }
  let graph=`<defs>${shade('priceFill','var(--blue)',.16)}</defs>`
  if(replay){
    let at=L
    for(const [k,t] of charts){
      if(at>R-40)break
      graph+=line(at,11,at+12,11,`stroke="${ink(k)}" stroke-width="2"`)+txt(at+16,15,t)
      at+=t.length*9+28
    }
    if(at<R-36)graph+=txt(R,15,(label?label+' · ':'')+(bases[options.adjusted]||'不复权'),'end')
    const trade=options.trade
    if(trade){
      const first=rows.findIndex(r=>r.time>=trade.entry),last=rows.findLastIndex(r=>r.time<=trade.asof)
      if(first>=0&&last>=first)graph+=`<rect x="${x(first)-step/2}" y="${T}" width="${(last-first+1)*step}" height="${B-T}" fill="var(--blue)" opacity=".055"/>`
    }
  }
  const priceY=y(rows.at(-1).c),sameAxis=axis.step<10**(-digitsN)
  const priceTone=barColor(rows.at(-1))
  for(const t of axis.list){
    const col=intra&&pre?tone(t-pre):''
    graph+=line(L,y(t),R,y(t),intra&&t===center?dash:grid)
    const tick=log?String(+t.toFixed(Math.min(6,Math.max(digitsN,1-Math.floor(Math.log10(t)))))):sameAxis?t.toFixed(digitsN+1):fixed(t)
    if(intra||Math.abs(y(t)-priceY)>15)graph+=txt(L-7,y(t)+4,tick,'end',`class="${col}"`)
    if(intra&&pre)graph+=txt(R+6,y(t)+4,signed((t/pre-1)*100,2)+'%','start',`class="${col}"`)
  }
  if(!intra){
    graph+=line(L,priceY,R,priceY,`stroke="${priceTone}" opacity=".55" stroke-dasharray="3 4"`)
    graph+=`<rect x="0" y="${priceY-9}" width="${L-3}" height="18" rx="3" fill="${priceTone}"/>`
    graph+=txt((L-3)/2,priceY+3.8,fixed(rows.at(-1).c),'middle','class="price-flag"')
  }
  if(intra){
    for(const [i,label] of timeline.ticks){
      const xx=L+(R-L)*i
      graph+=line(xx,T,xx,B,grid)+txt(xx,h-5,label,i===0?'start':i===1?'end':'middle')
    }
  }
  if(intra||asLine){
    graph+=area(poly(rows.map(r=>r.c),x,y)+` L${x(N-1)} ${floor} L${x(0)} ${floor} Z`,'url(#priceFill)')
    graph+=series('c',y,'var(--blue)',1.9)
    if(intra&&!data.index)graph+=series('avg',y,'var(--gold)',1.5)
    graph+=dot(x(N-1),y(rows.at(-1).c),4.2,'var(--blue)')
  }
  if(!intra){
    let highest=0,lowest=0
    for(let i=0;i<N;i++){
      if(rows[i].h>rows[highest].h)highest=i
      if(rows[i].l<rows[lowest].l)lowest=i
    }
    if(!asLine)graph+=candles(rows,x,y,+clamp(step*.65,.75,26).toFixed(2),cfg?.style==='hollow',step<.42)
    for(const [k] of charts){
      if(k==='sarLine'||(cfg?.main==='strategy'&&options.model==='sar')){
        const radius=clamp(step*.24,1,2.4)
        graph+=`<g fill="${ink(k)}" data-series="sar">`
        for(let i=0;i<N;i++)if(Number.isFinite(rows[i][k]))
          graph+=`<circle cx="${x(i).toFixed(1)}" cy="${y(rows[i][k]).toFixed(2)}" r="${radius}"/>`
        graph+='</g>'
      }else graph+=series(k,y,ink(k),1.35)
    }
    // Retain every event. Dense neighbours use dots to keep the candles readable.
    const markers=[]
    for(let i=N-1;i>=0;i--){
      const r=rows[i],signal=cfg?.signals===false?null:r.study?.event
      if(signal!=='G'&&signal!=='S')continue
      const up=signal==='G',xx=x(i),yy=clamp(y(asLine?r.c:up?r.l:r.h)+(up?15:-15),T-2,floor+5)
      const dense=markers.some(m=>Math.abs(m.x-xx)<17&&Math.abs(m.y-yy)<16)
      const color=up?'var(--up)':'var(--down)'
      const radius=dense?3.1:8.1
      graph+=dot(xx,yy,radius,color)
      if(!dense){
        markers.push({x:xx,y:yy})
        graph+=txt(xx,yy+3.55,r.study.fill?(up?'B':'S'):signal,'middle','class="badge-text"')
      }
    }
    for(let i=0;i<N;i++){
      const r=rows[i],obs=options.observed?.get(r.time),trade=options.trade
      const stamp=trade?.entry===r.time?'建仓':trade?.exit&&trade.asof===r.time?'退出':obs?.gs?'◆ '+obs.gs:''
      if(stamp)graph+=txt(clamp(x(i),L+15,R-15),T+11,stamp,'middle','class="observed-label"')
    }
    if(!asLine)for(const [idx,key,dy] of [[highest,'h',-5],[lowest,'l',13]]){
      const xx=x(idx),val=rows[idx][key],dir=xx>R-68?-1:1
      const tx=xx+dir*5,ty=clamp(y(val)+dy,10,actions.length?floor+3:B+12)
      if(!markers.some(m=>Math.abs(m.x-(tx+dir*16))<29&&Math.abs(m.y-ty)<16)){
        graph+=txt(tx,data.index?Math.min(ty,B-2):ty,fixed(val),dir<0?'end':'start','class="extreme"')
      }
    }
    for(const m of actions){
      graph+=markRights(m.x,B-6,m.events[0],m.small||B-T<155,m.events)
    }
    const first=rows[0].time,last=rows.at(-1).time
    const years=Number(last.slice(0,4))-Number(first.slice(0,4))
    graph+=dateTicks(rows,x,h-4,R-L,'time',s=>{
      if(s.length>10)return first.slice(0,10)===last.slice(0,10)?s.slice(11):s.slice(5,10)+' '+s.slice(11)
      if(years>=2)return (R-L<340?s.slice(0,7):s).replaceAll('-','.')
      return s.slice(2).replaceAll('-','.')
    })
  }
  const panes=drawPanels(panels,rows,options,{L,R,x,N,step,stride,B,series,pre,intra})
  graph+=panes.svg
  const macd=panels.includes('macd')
  function cursor(i){
    const r=rows[i],xx=x(i),yy=y(r.c)
    const svg=line(xx,T,xx,F,dash)+line(L,yy,R,yy,dash)+dot(xx,yy,4,'var(--blue)')
    const cells=intra?[[data.index?'点位':'最新',fixed(r.c)],...(data.index?[]:[['均价',r.avg?fixed(r.avg):'—']]),
      ...(data.index&&hk?[]:[['累计量',lots(r.volume,hk)]]),['累计额',r.amount==null?'—':cash(r.amount)+unit]]:
      data.closeOnly?[['收盘',fixed(r.c)]]:[['开盘',fixed(r.o)],['最高',fixed(r.h)],['最低',fixed(r.l)],['收盘',fixed(r.c)]]
    const change=intra?pre?r.c/pre-1:null:r.change
    if(Number.isFinite(change))cells.push(['涨跌幅','<span class="'+tone(change)+'">'+signed(change*100)+'%</span>'])
    if(Number.isFinite(r.turn))cells.push(['换手率',num(r.turn)+'%'])
    if(!data.index||!hk)cells.push([intra?'分时量':'成交量',lots(r.v,hk)])
    if(r.a!=null)cells.push([intra?'分时额':'成交额',cash(r.a)+unit])
    if(macd)cells.push(['DIF',num(r.dif,3)],['DEA',num(r.dea,3)],['MACD',num(r.macd,3)])
    if(options.marks!==false)for(const e of r.events||[])cells.push([e.date.slice(5)+' '+(({'参':'参考','息':'除息','折':'折算','拆':'拆分'}[e.kind]||'除权')),esc(e.text)])
    if(r.study?.fill)cells.push(['开盘模拟',r.study.event==='G'?'买入':'卖出'])
    else if(r.study){
      if(r.study.event&&cfg?.signals!==false)cells.push([r.study.partial?'盘中试算':'趋势标记',r.study.event])
      cells.push(['活跃度',num(r.study.activity)],[options.flowLabel||'资金估计',signed(r.study.flow)])
    }
    return {x:xx,svg,html:'<b>'+r.time+(r.partial||r.study?.partial?' · 盘中':'')+'</b>'+cells.map(([t,v])=>`<div>${t}<strong>${v}</strong></div>`).join('')}
  }
  const keyPrefix=[data.code||book?.code,period,intra?data.date:''].join('/')+'/'
  let current=rows.at(-1),update=()=>{}
  function hover(i){
    current=rows[i]
    update(current)
    onHover?.(replay?i:current)
  }
  const stop=plot(host,w,h,graph,{left:x(0),right:x(N-1),count:N,cursor,
    initial:options.focusIndex,stay:replay,onPick:options.onPick,
    select:options.focusTime?rows.findIndex(r=>r.time===options.focusTime):-1,
    keyAt:replay?null:i=>keyPrefix+rows[i].time,nearest:intra?px=>{
      let l=0,r=N-1
      while(l<r){const i=(l+r)>>1;if((x(i)+x(i+1))/2<px)l=i+1;else r=i}
      return l
    }:null,onHover:hover,onLeave:()=>hover(N-1),
    desc:[intra?data.index?'指数分时走势':'分时走势、累计均价':asLine?'收盘线':'蜡烛图',...charts.map(([,t])=>t),...panes.names].join('、')})
  update=panes.controls(host)
  update(current)
  return stop
}
