import {S,$,$$,api,cash,date,drawer,empty,esc,ext,icon,notify,num,saveCSV,tone} from './ui.js'
import {watchPlot,plot,line,txt,path,bar,dot,ticks,dateTicks,grid,dash,clamp,area,shade} from './plots.js'
import {broadUniverse} from './fundflow.js'

const kinds={all:'全 A ETF',wide:'宽基',industry:'行业主题',style:'风格策略',active:'主动'}
const periods={5:'5 日',20:'20 日',60:'60 日',ytd:'今年',y1:'近 1 年',y3:'近 3 年',y5:'近 5 年',all:'全部'}
const measures={net:'估算净流入',total:'累计净流入',amount:'成交额',marketValue:'期末场内市值',units:'基金份额'}
const steps={day:'日',week:'周',month:'月',year:'年'}
export function historyRoute(k,span){
  const base='#national/history'+(k&&k!=='all'||span?'/'+(k||'all'):'')
  if(!span)return base
  if(Object.hasOwn(periods,span.period))return base+'/'+(span.period==='all'?'full':span.period)
  return base+'/'+span.start+(span.start===span.end?'':'/'+span.end)
}
const route=k=>historyRoute(k,interval.period==='60'?null:interval)
const link=(k,t,cls='link',span)=>`<a class="${cls}" href="${span?historyRoute(k,span):route(k)}">${t}</a>`
const act=(a,label,cls='link',attrs='')=>`<button type="button" class="${cls}" data-eh="${a}" ${attrs}>${label}</button>`
const money=(x,sign=false)=>x==null?'—':(sign&&x>0?'+':'')+(Math.abs(x)>=1e12?num(x/1e12,2)+' 万亿':cash(x))
const net=x=>`<span class="${tone(x)}">${money(x,true)}</span>`
const times=x=>x==null?'—':num(x,2)+'×'
const units=x=>x==null?'—':cash(x)+'份'
const range=(a,b)=>a===b?date(a):date(a)+' – '+date(b)
const chip=(key,id,label,on)=>act(key,label,on?'on':'',`data-value="${id}" aria-pressed="${on}"`)
const size=n=>num(n/1048576,Number.isInteger(n/1048576)?0:1)+' MiB'
const basisLabel=d=>d.basis==='average'?'成交均价':'收盘价'
let interval={period:'60'},returnURL='#national/history',preferredBasis='average'

export function bounds(days,period){
  const end=days.at(-1)
  if(!end)return {}
  let start=days[0]
  if(/^\d+$/.test(period))start=days[Math.max(0,days.length-Number(period))]
  else if(period==='ytd')start=days.find(d=>d.slice(0,4)===end.slice(0,4))
  else if(/^y[135]$/.test(period)){
    const cutoff=String(Number(end.slice(0,4))-Number(period[1]))+end.slice(4)
    start=days.find(d=>d>cutoff)||days[0]
  }
  return {start,end}
}

export function linkedPeriod(days,start,end=start){
  const valid=d=>/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d
  if(!valid(start)||!valid(end)||start<days[0]||end>days.at(-1)||!days.some(d=>start<=d&&d<=end))return null
  return {period:'custom',start,end}
}

function periodKey(d,unit){
  if(unit==='week'){
    const t=new Date(d+'T00:00:00Z')
    t.setUTCDate(t.getUTCDate()-(t.getUTCDay()+6)%7)
    return t.toISOString().slice(0,10)
  }
  return d.slice(0,unit==='year'?4:unit==='month'?7:10)
}

export function grouped(series,unit){
  const bins=[]
  let total=0
  for(const p of series){
    const key=periodKey(p.day,unit)
    if(key!==bins.at(-1)?.key)bins.push({key,start:p.day,net:null,amount:null,days:0,valid:0,adjusted:0,uncertain:0,observed:0,count:0})
    const row=bins.at(-1)
    if(p.net!=null){row.net=(row.net??0)+p.net;total+=p.net;row.valid++}
    if(p.amount!=null)row.amount=(row.amount??0)+p.amount
    row.days++
    row.day=p.day
    row.total=row.valid?total:null
    row.units=p.units
    row.marketValue=p.marketValue
    row.valued=p.valued
    row.lastCount=p.count
    row.ratio=unit==='day'?p.ratio:null
    for(const k of ['observed','count','adjusted','uncertain'])row[k]+=p[k]||0
  }
  return bins
}

export function sorted(rows,key,asc=false){
  return [...rows].sort((a,b)=>{
    if(a[key]==null||b[key]==null)return Number(a[key]==null)-Number(b[key]==null)
    const s=typeof a[key]==='string'?a[key].localeCompare(b[key],'zh-CN'):a[key]-b[key]
    return asc?s:-s
  })
}

export function tickDigits(step,unit){
  for(let d=0;d<6;d++){
    const scaled=step/unit*10**d
    if(scaled>=1&&Math.abs(scaled-Math.round(scaled))<1e-7)return d
  }
  return 6
}

export function dayWindow(days,day,direction){
  const i=days.indexOf(day)
  if(i<0||![-1,0,1].includes(direction))return null
  if(direction)return linkedPeriod(days,days[i+direction])
  return linkedPeriod(days,days[Math.max(0,i-10)],days[Math.min(days.length-1,i+10)])
}

function chart(host,w,h,bins,metric,pick,single,unpick,selected){
  const values=bins.map(p=>p[metric]),usable=values.filter(Number.isFinite)
  if(!usable.length){host.innerHTML=empty('这段时间暂无可用数据');return}
  const low=Math.min(...usable),high=Math.max(...usable)
  const bars=metric==='net',volume=metric==='amount'
  const level=metric==='units'||metric==='marketValue'
  const base=level?Math.max(0,low-(high-low||low)*.12):Math.min(0,low)
  const scale=ticks(base,Math.max(0,high)||(!low?1:0),5)
  const divisor=Math.max(Math.abs(low),Math.abs(high))
  const [unit,label]=divisor>=1e12?[1e12,'万亿']:divisor>=1e8?[1e8,'亿']:divisor>=1e4?[1e4,'万']:[1,'']
  const digits=tickDigits(scale.step,unit)
  const width=Math.max(46,...scale.list.map(t=>num(t/unit,digits).length*7+14))
  const left=width,right=w-14,top=15,bottom=h-30
  const stride=(right-left)/values.length
  const x=i=>left+(i+.5)*stride,y=t=>top+(scale.hi-t)/(scale.hi-scale.lo)*(bottom-top)
  const bw=clamp(.68*stride,.7,38),tint='var(--blue)'
  const hot=i=>volume&&bins[i].ratio>=1.5
  let svg=scale.list.map(t=>line(left,y(t),right,y(t),t===0?'stroke="var(--mutebar)"':grid)+
    txt(left-9,y(t)+4,num(t/unit,digits),'end')).join('')
  const long=bins[0].start.slice(0,4)!==bins.at(-1).day.slice(0,4)
  const format=d=>d.length===4?d:d.length===7?date(d):date(d.slice(long?2:5))
  svg+=dateTicks(bins,x,bottom+21,right-left,bins[0].key.length===10?'start':'key',format)
  if(bars||volume){
    svg+=values.map((v,i)=>v==null?'':bar(x(i),Math.min(y(v),y(0)),bw,Math.abs(y(v)-y(0)),
      volume?(hot(i)?'var(--gold)':tint):v>0?'var(--up)':v<0?'var(--down)':'var(--mutebar)','opacity=".82"')).join('')
  }else{
    svg+=' <defs>'+shade('ehFill',tint,.16)+'</defs>'
    let i=0
    while(i<values.length){
      if(values[i]==null){i++;continue}
      const start=i
      let d=''
      while(i<values.length&&values[i]!=null){
        d+=(i===start?'M':'L')+x(i).toFixed(2)+' '+y(values[i]).toFixed(2)
        i++
      }
      const base=y(level?scale.lo:0)
      svg+=area(d+`L${x(i-1)} ${base}L${x(start)} ${base}Z`,'url(#ehFill)')+path(d,tint,2)
      if(i===values.length||i===start+1)svg+=dot(x(i-1),y(values[i-1]),3.8,tint)
    }
  }
  const display=$('#ehUnit')
  if(display)display.textContent=label+(metric==='units'?'份':'元')
  return plot(host,w,h,svg,{left:x(0),right:x(values.length-1),count:values.length,desc:measures[metric],
    select:selected?bins.findIndex(p=>p.start<=selected&&p.day>=selected):-1,
    onPick:i=>pick(bins[i]),onLeave:unpick,cursor(i){
      const p=bins[i],v=values[i]
      const cell=(t,c)=>`<div>${t}<strong>${c}</strong></div>`
      const html=`<b>${range(p.start,p.day)}</b>`+
        cell('估算净流入',net(p.net))+cell('累计净流入',net(p.total))+cell('成交额',money(p.amount))+
        (p.marketValue!==undefined?cell('期末市值',money(p.marketValue)):'')+
        (metric==='marketValue'&&!single?cell('市值覆盖',p.valued+' / '+p.lastCount+' 只'):'')+
        (single?cell('期末份额',units(p.units)):'')+(p.ratio!=null?cell('成交倍数',times(p.ratio)):'')+
        (p.valid<p.days?cell('可估算',p.valid+' / '+p.days+' 日'):'')
      return {x:x(i),svg:line(x(i),top,x(i),bottom,dash)+(v!=null?dot(x(i),y(v),4,bars&&v?'var(--'+tone(v)+')':tint):''),html}
    }})
}


function metric(label,value,note){
  return `<div><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`
}

function summary(d){
  const t=d.totals
  const top=sorted(d.series,'amount')[0]
  const share=t.validDays?t.positiveDays/t.validDays:0
  const sizeText=d.single?(d.series.at(-1).units?units(d.series.at(-1).units):'—'):num(t.funds,0)+' 只'
  const basis=d.basis?`<select id="ehBasis" title="切换估算价格" aria-label="净流入估算价格">
    <option value="average" ${d.basis==='average'?'selected':''}>成交均价</option>
    <option value="close" ${d.basis==='close'?'selected':''}>收盘价</option></select>`:''
  return metric('区间估算净流入'+basis,net(t.net),t.validDays?`日均 ${net(t.net/t.validDays)}`:'缺少可比份额')+
    metric('区间成交额',money(t.amount),top.amount?`峰值 ${date(top.day)} · ${money(top.amount)}`:'暂无有效成交')+
    metric('净流入天数',t.validDays?`${num(t.positiveDays,0)} <em>/ ${num(t.validDays,0)} 天</em>`:'—',
      t.validDays?`<span class="eh-meter"><i style="width:${share*100}%"></i></span>${num(share*100,1)}%`:'暂无可估算日')+
    metric(d.single?'期末份额':'区间 ETF 数',sizeText,
      d.single?`折算校正 ${t.adjusted} 次`:t.count?`<span title="可估算 ${num(t.observed,0)} 条，共 ${num(t.count,0)} 条">估算覆盖 ${num(t.observed*100/t.count,2)}%</span>`:'区间内暂无记录')
}

function rankBars(items,all,hasOthers){
  const max=Math.max(1,...items.map(r=>Math.abs(r.net||0)))
  return items.map(r=>{
    const title=`<span title="${esc(r.name)}">${esc(r.name)}${all?`<small>${r.funds} 只</small>`:''}</span>`
    const body=title+`<i class="eh-axis"><i class="${tone(r.net)}" style="width:${Math.abs(r.net||0)/max*49}%"></i></i>${net(r.net)}`
    const key=r.code||r.scope
    return key==='other'&&!hasOthers?`<div class="eh-rank">${body}</div>`:link(key,body,'eh-rank')
  }).join('')
}

function sidePanel(d){
  const {single,totals:t,series}=d
  const valid=series.filter(p=>p.net!=null)
  const headline=single?'关键交易日':d.scope==='all'?'分类净流入':d.scope==='wide'?'宽基指数净流入':'资金变化较大'
  let body=''
  if(single){
    const days=sorted(valid,'net')
    const row=(label,p,val)=>p?act('inspect',`<span>${label}</span><small>${date(p.day)}</small>${val}`,'eh-event',`data-start="${p.day}" data-end="${p.day}"`):''
    const high=days[0],low=days.at(-1),peak=sorted(series,'amount')[0]
    const split=valid.filter(p=>p.adjusted).at(-1)
    body=(high?.net>0?row('最大净流入',high,net(high.net)):'')+(low?.net<0?row('最大净流出',low,net(low.net)):'')+
      (peak?.amount?row('成交峰值',peak,money(peak.amount)):'')+(split?row('最近折算',split,'1 → '+num(split.multiple,4).replace(/\.?0+$/,'')):'')
    body+=d.former?'<p class="inv-note">历史产品 · 仅展示存续期内的记录</p>':`<div class="eh-links"><a class="link" href="#live/quote/${d.scope}/day">${icon('bars',15)}查看日 K</a>
      <a class="link" href="#national/${d.scope}">申赎与折溢价${icon('right',14)}</a></div>`
  }else{
    const rows=sorted(d.groups.length?d.groups:d.funds,'net').filter(r=>r.net!=null)
    const list=d.groups.length?rows:rows.length<=6?rows:[...rows.slice(0,3),...rows.slice(-3)]
    body=rankBars(list,d.scope==='all',!!d.basis)
  }
  const gross=t.inflow+t.outflow
  return `<div class="eh-side-top"><h2>${headline}</h2>${!single?'<small>估算 · 点击查看</small>':''}</div>
    <div class="eh-ranks${d.scope==='all'?' eh-categories':''}">${body||empty('区间内暂无可比记录')}</div>
    <div class="eh-sharebox"><div><span>份额增加折合</span><span>份额减少折合</span></div>
      <div><b class="up">${money(t.observed?t.inflow:null)}</b><b class="down">${money(t.observed?t.outflow:null)}</b></div>
      <i>${gross?`<u style="width:${100*t.inflow/gross}%"></u>`:''}</i></div>`
}

export function explainHistory(){
  drawer('ETF 资金统计口径',`<div class="eh-doc">
    <h3>当日行情</h3>
    <p>打开即取腾讯行情，显示当前范围内最近交易日的场内成交额与涨跌分布。盘中小范围按行情页设置刷新，超过 64 只每 30 秒、超过 480 只每 60 秒刷新一次。分批取价可能有时差，悬停可看时间范围。切到后台暂停取价。</p>
    <p>首次需手动建立历史。打开本页并开启刷新后，每 15 分钟检查一次交易所披露，自动续接最近 5 个交易日内的缺口。间隔更长时点「更新」。当日申赎尚未披露时，成交额照常显示。</p>
    <h3>如何计算资金变化</h3>
    <p>以每只基金相邻交易日的已披露份额差乘当日价格，再按区间加总。默认用成交额除以实际成交份数得到的成交均价，也可在首张卡片切换到未复权收盘价。份额折算日先按披露比例还原到旧份额，再计算当日增减。增加和减少两项分别汇总逐只、逐日的正负变化。</p>
    <p>这是份额变动的金额估算。成交额来自场内交易。两者都无法辨认买方，也不能据此确认具体机构的净申购额。</p>
    <p>场内市值按已披露份额乘未复权收盘价估算，折算日使用同一份额口径。它随价格和份额变化，与按净值计算的基金资产规模可能有差异。周、月、年只取区间内最后一个交易日，有缺报时不沿用旧值。</p>
    <h3>统计范围</h3>
    <p>按沪深 ETF 目录和已核实的历史产品统计境内股票类 ETF，含宽基、行业主题、风格策略和主动类。宽基与异动页采用相同的指数归类。剔除跨境、债券、货币及商品类。已退出当前目录的产品标为“历史”，只在有记录的日期计入。未能确认分类或取得行情的产品仍可能遗漏。</p>
    <p>指数分组按目录中的直接跟踪关系划分，增强型和暂未单列指数的宽基产品归入「其他宽基」。名称和分类按已核实目录回看，历史上改名、改跟踪指数的产品可能与当时的分类有差异。</p>
    <p>只统计实际有份额或成交记录的基金。早期部分交易日成交稀疏。若两家行情源均无当日成交记录、前后收盘价能对上且份额未变，该基金不阻挡整日入库，仍不计入资金估算。估算覆盖率按可估算记录数占全部记录数计算，每只基金每天记一条。缺前一日或当日份额、无成交价、折算待核时，净流入留空，仍单独保留可用成交额。区间合计只计有效记录。</p>
    <h3>放量怎么判断</h3>
    <p>当日成交额除以前 20 个交易日成交额的中位数。达到 1.5 倍以金色标记。历史不满 20 天或有缺报时留空。排名中的倍数取所选区间末日。实时 5 分钟异动另有盘中规则。</p>
    <h3>数据来源</h3>
    <p>${ext('https://www.sse.com.cn/market/funddata/volumn/etfvolumn/','上海证券交易所')}　${ext('https://www.szse.cn/market/fund/volume/etf/index.html','深圳证券交易所')}　${ext('https://fund.eastmoney.com/data/fundchaifen.html','基金拆分与折算')}</p>
    <p>收盘价与成交额来自新浪、腾讯及搜狐的日行情。按行情口径比较成交额，不另加大宗交易金额，可能与交易所汇总有差异。两市公布份额的时间可能不同。历史按交易日统计，手动更新只补未完成的数据。</p></div>`)
}

function choices(d){
  const options=[['net','净流入'],['total','累计'],['amount','成交额']]
  if('marketValue'in d.totals)options.push(['marketValue','场内市值'])
  if(d.single)options.push(['units','份额'])
  return options
}



const PAGE=10
function headers(d,byDay){
  const list=byDay?[['day','交易日'],['net','估算净流入'],['total','累计净流入'],['amount','成交额'],['ratio','成交倍数']]:
    [['name','基金名称'],['net','估算净流入'],['amount','成交额'],['ratio','期末成交倍数'],['raised','净流入天数']]
  if('marketValue'in d.totals)list.push(['marketValue',byDay?'场内市值':'期末市值'])
  if(d.single){
    if(d.basis)list.push(['average','成交均价'])
    list.push(['close','收盘价'],['units','期末份额'])
  }
  else list.push(['observed',byDay?'可估算 / 当日只数':'可估算 / 有记录日'])
  return list
}

const csvColumn=([key,label])=>{
  if(key==='units')return label+'（份）'
  if(key==='coverage')return label+'（小数）'
  return ['net','total','inflow','outflow','amount','marketValue','average','close'].includes(key)?label+'（元）':label
}

function rowCells(d,r,byDay,exporting=false){
  const nums=byDay?[r.net,r.total,r.amount,r.ratio]:[r.net,r.amount,r.ratio,r.raised]
  const hasValue='marketValue'in d.totals
  if(hasValue)nums.push(r.marketValue)
  const more=d.single?[...(d.basis?[r.average]:[]),r.close,r.units]:[r.observed,r.count]
  if(exporting)return [...(byDay?[r.day]:[r.code,r.name,kinds[r.kind]]),...nums,...more,
    ...(byDay?[d.single?r.multiple||'':r.missing?null:r.adjusted,r.missing?'份额或日行情不足':r.uncertain?'折算待核':r.observed?'':'暂无可比份额']:[])]
  const badge=r.adjusted?'折算':r.uncertain?'待核':r.missing?'缺报':''
  const mark=badge?`<small class="eh-badge" title="${r.adjusted?'已校正 '+r.adjusted+' 次份额折算':'相关记录未计入估算'}">${badge}</small>`:''
  const title=byDay?(d.single?date(r.day):act('inspect',date(r.day),'eh-day',`data-start="${r.day}" data-end="${r.day}"`)):
    link(r.code,`<b>${esc(r.name)}</b><small>${r.code} · ${kinds[r.kind]}${r.former?' · 历史':''}</small>`,'eh-fund',d.start!==interval.start||d.end!==interval.end?d:null)
  return `<td><div>${title}${mark}</div></td><td>${net(r.net)}</td>${byDay?`<td>${net(r.total)}</td>`:''}
    <td>${money(r.amount)}</td><td><span class="${r.ratio>=1.5?'eh-hot':''}">${times(r.ratio)}</span></td>
    ${byDay?'':`<td>${r.observed?r.raised:'—'}</td>`}
    ${hasValue?`<td title="${byDay&&!d.single?'市值覆盖 '+r.valued+' / '+r.count+' 只':'按当日收盘价和份额估算'}">${money(r.marketValue)}</td>`:''}${d.single?
    `${d.basis?'<td>'+ (r.average?num(r.average,4):'—')+'</td>':''}<td>${r.close?num(r.close,3):'—'}</td><td>${units(r.units)}</td>`:
    `<td>${r.count?num(r.observed,0)+' / '+num(r.count,0):'—'}</td>`}`
}

const groupLabel=d=>d.scope==='all'?'分类':'指数'
const groupHeaders=d=>[['name',groupLabel(d)],['funds','ETF 数'],['net','估算净流入'],['inflow','份额增加折合'],
  ['outflow','份额减少折合'],['amount','成交额'],['marketValue','期末市值'],['coverage','估算覆盖']]
function groupCells(d,r,exporting=false){
  const inc=r.observed?r.inflow:null,dec=r.observed?r.outflow:null
  if(exporting)return [r.name,r.funds,r.net,inc,dec,r.amount,r.marketValue,r.coverage]
  return `<td>${link(r.scope,esc(r.name),'eh-day',d)}</td><td>${r.funds}</td><td>${net(r.net)}</td>
    <td>${money(inc)}</td><td>${money(dec)}</td><td>${money(r.amount)}</td><td>${money(r.marketValue)}</td>
    <td>${r.coverage==null?'—':num(r.coverage*100,2)+'%'}</td>`
}

function rowsFor(d,mode,search,key,asc){
  let rows
  if(mode==='groups'){
    rows=d.groups.map(r=>({...r,coverage:r.count?r.observed/r.count:null}))
  }else if(mode==='funds'){
    const q=search.trim().toLowerCase()
    rows=q?d.funds.filter(r=>(r.code+r.name).toLowerCase().includes(q)):d.funds
  }else{
    let total=0
    rows=d.series.map(p=>({...p,total:p.net==null?null:(total+=p.net)}))
    if(mode==='hot')rows=rows.filter(p=>p.ratio>=1.5)
  }
  return sorted(rows,key,asc)
}

export function monthlySeries(series){
  const months=grouped(series,'month')
  const annual=grouped(series,'year').reverse()
  const byMonth=new Map(months.map(m=>[m.key,m]))
  return annual.map(summary=>({summary,months:Array.from({length:12},(_,i)=>
    byMonth.get(summary.key+'-'+String(i+1).padStart(2,'0'))||null)}))
}

function calendarGrid(source,metric){
  const years=monthlySeries(source.series)
  const flows=metric==='net',level=metric==='marketValue'
  const annualLabel=level?'年内期末':'年度合计'
  const values=years.flatMap(year=>year.months.map(m=>Math.abs(m?.[metric]||0)))
  const largest=Math.max(1,...values)
  const [denom,unit]=largest>=1e8?[1e8,'亿元']:[1e4,'万元']
  function cell(p,year=false){
    if(p?.[metric]==null)return '<td class="eh-no-month">—</td>'
    const v=p[metric],amount=Math.abs(v)/denom
    const s=(v<0?'−':flows&&v>0?'+':'')+(amount>0&&amount<.01?'<0.01':num(amount,amount>=100?0:amount>=10?1:2))
    const desc=range(p.start,p.day)+' · '+measures[metric]+' '+money(v,flows)+' · '+(level?p.valued+' / '+p.lastCount+' 只有效':p.valid+' / '+p.days+' 日可估算')
    const cls=flows?tone(v):'eh-turn'
    const shade=year?0:4+Math.round(19*Math.sqrt(Math.abs(v)/largest))
    return `<td>${act('month',esc(s),cls,`title="${esc(desc)}" aria-label="${esc(desc)}" data-start="${p.start}" data-end="${p.day}" style="--shade:${shade}%"`)}</td>`
  }
  const rows=years.map(({summary,months})=>`<tr><th scope="row">${summary.key}</th>
    ${months.map(p=>cell(p)).join('')}${cell(summary,true)}</tr>`).join('')
  return `<div class="eh-monthnote"><span>${esc(source.name)} · 全部可用历史 · ${range(source.start,source.end)}</span>
    <span>${measures[metric]}（${unit}）${flows?' · '+basisLabel(source):''} · 只计有效记录</span></div>
    <div class="eh-grid"><table class="eh-months" aria-label="按月汇总">
    <thead><tr><th>年份</th>${Array.from({length:12},(_,i)=>`<th scope="col">${i+1} 月</th>`).join('')}<th scope="col">${annualLabel}</th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    <div class="eh-monthnote"><span>点击月份或年份右侧的数值，查看对应交易日</span><span>${flows?'正值为净流入，负值为净流出':level?'取各期最后一个交易日的市值':'颜色越深，成交额越高'}</span></div>`
}

function header(d,pick,mode,filter,calendarMetric){
  const selected=pick?act('clear',range(pick.start,pick.day)+' · 返回区间'+icon('close',14),'eh-picked','aria-label="取消图中选择，返回区间"'):''
  return `<div class="eh-detail-top">
    <div class="inv-chips">${!d.single?chip('mode','funds','ETF 排名',mode==='funds'):''}
      ${d.basis&&['all','wide'].includes(d.scope)?chip('mode','groups',groupLabel(d)+'统计',mode==='groups'):''}
      ${chip('mode','days','每日明细',mode==='days')}${chip('mode','hot','放量日',mode==='hot')}${chip('mode','calendar','月度统计',mode==='calendar')}</div>
    ${selected}<span class="eh-spacer"></span>
    ${mode==='calendar'?`<div class="inv-chips eh-cycle">${chip('cycle','net','净流入',calendarMetric==='net')}${chip('cycle','amount','成交额',calendarMetric==='amount')}
        ${'marketValue'in d.totals?chip('cycle','marketValue','期末市值',calendarMetric==='marketValue'):''}</div>`:''}
    ${mode==='funds'?`<label class="search">${icon('search',14)}<input type="search" id="ehFilter" value="${esc(filter)}" placeholder="筛选名称或代码" aria-label="筛选本表"></label>`:''}
    ${act('csv',icon('download',16)+'导出','link','title="导出当前筛选的所有行"')}</div>
    <div id="ehTable"></div>`
}

function table(d,mode,rows,key,asc,page){
  const groups=mode==='groups',byDay=!groups&&mode!=='funds',count=rows.length
  if(!count)return empty(mode==='hot'?'未发现达到前 20 日成交中位数 1.5 倍的日期':'该范围内暂无匹配记录')
  const start=page*PAGE
  const head=(groups?groupHeaders(d):headers(d,byDay)).map(([id,t])=>`<th aria-sort="${id===key?asc?'ascending':'descending':'none'}">${
    act('sort',t+(id===key?(asc?' ↑':' ↓'):''),id===key?'on':'',`data-value="${id}"`)}</th>`).join('')
  const body=rows.slice(start,start+PAGE).map(r=>`<tr>${groups?groupCells(d,r):rowCells(d,r,byDay)}</tr>`).join('')
  const pages=Math.ceil(count/PAGE)
  return `<div class="eh-grid"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>
    <div class="eh-pages"><span>${num(count,0)} ${groups?'组':byDay?'个交易日':'只 ETF'}</span>
    <span>${groups?'点击'+groupLabel(d)+'名称查看明细':mode==='hot'?'当日成交额达到前 20 日中位数的 1.5 倍':'金额按元、万、亿显示'}</span>
    ${pages>1?act('previous',icon('left',16),'iconbtn',`aria-label="上一页" ${page?'':'disabled'}`)+
    `<span>${page+1} / ${pages}</span>`+act('next',icon('right',16),'iconbtn',`aria-label="下一页" ${page>=pages-1?'disabled':''}`):''}</div>`
}

function setup(doc){
  const running=doc.job.running
  return `<section class="panel eh-intro"><span class="eh-symbol">${icon('chart',25)}</span>
    <h2>${running?'正在建立 ETF 资金历史':'建立本地 ETF 资金历史'}</h2>
    <p>按交易日查看沪深 ETF 的估算净流入、成交额和排名。<br>首次建库需要联网，可以暂停续传。${doc.limit?'历史库上限 '+size(doc.limit)+'。':''}</p>
    <div id="ehSync"></div></section>`
}

export function initialSpan(from,today=new Date().toISOString().slice(0,10)){
  if(from==='full'||from==='all')return 'all'
  if(/^y[135]$/.test(from))return from.slice(1)
  if(/^\d{4}-\d\d-\d\d$/.test(from)){
    for(const years of [1,3,5]){
      if(from>=String(Number(today.slice(0,4))-years)+today.slice(4))return String(years)
    }
    return 'all'
  }
  return '1'
}

function syncControls(doc,preferred='1'){
  const s=doc.job
  if(s.running&&s.span==='daily'){
    return `<small>已至 ${date(doc.end)}</small><span class="eh-progress" role="status">正在核对份额</span>${act('pause','暂停','link')}`
  }
  if(s.running){
    return `${doc.ready?`<small>已至 ${date(doc.end)}</small>`:''}<span class="eh-progress" role="status">${esc(s.stage)}${s.total?' · '+s.done+' / '+s.total:''}</span>
      ${s.received?`<small>已接收 ${size(s.received)}</small>`:''}<progress max="${s.total||1}" ${s.total?'value="'+s.done+'"':''}></progress>
      ${act('pause','暂停','link')}`
  }
  const dateText=doc.ready?date(doc.first)+' – '+date(doc.end):''
  const need=s.stage==='请手动更新'?'<span class="eh-pending">请手动更新</span>':doc.latest>doc.end?`<span class="eh-pending">${date(doc.latest)} 待核对</span>`:''
  const pending=!!s.error||s.stage==='已暂停'
  const enlarge=!doc.ready||doc.first>'2017-01-03'
  return `${doc.ready?`<small title="本地历史 · ${size(doc.bytes)}">${dateText}</small>${need}`:''}
    ${s.error?`<span class="warntext">${esc(s.error)}</span>`:''}
    ${enlarge?`<select aria-label="更新历史长度" id="ehSpan">
      ${Object.entries({1:doc.ready?'保留现有范围':'近 1 年',3:'近 3 年',5:'近 5 年',all:'全部可用历史'}).map(([k,n])=>
        `<option value="${k}" ${k===(s.span||preferred)?'selected':''}>${n}</option>`).join('')}</select>`:''}
    ${act('sync',icon('refresh',15)+(pending?'继续更新':doc.ready?'更新':'建立历史'),doc.ready?'link':'btn primary','title="联网补齐 ETF 份额和日线，已保存的历史会保留"')}`
}

function controls(scope,groups,doc){
  const group=groups.get(scope),family=group?'wide':scope
  const tabs=Object.entries(kinds).map(([k,n])=>link(k,n,family===k?'on':'')).join('')
  const toolbar=`<section class="panel eh-tools">
    <div class="eh-row">
      <div class="eh-kinds">${tabs}</div>
      <select id="ehGroup" aria-label="查看宽基指数"><option value="wide">宽基指数</option>
        ${[...groups].map(([id,g])=>`<option value="${id}" ${scope===id?'selected':''}>${esc(g.name)}</option>`).join('')}</select>
      <div class="eh-search"><label class="search">${icon('search',15)}
        <input id="ehFind" type="search" role="combobox" aria-label="查找 ETF 或指数" aria-autocomplete="list" aria-controls="ehOptions"
          aria-expanded="false" placeholder="查找 ETF 或指数" autocomplete="off"></label>
        <div id="ehOptions" role="listbox" hidden></div></div>
      <span class="eh-spacer"></span>
      ${doc.ready?`<div id="ehSync">${syncControls(doc)}</div>`:''}
    </div>`
  if(!doc.ready)return toolbar+'</section>'+setup(doc)
  return `${toolbar}
    <div class="eh-row eh-period">
      <div class="inv-chips" id="ehPresets"></div>
      <form id="ehDates">
        <input type="date" lang="zh-CN" id="ehStart" aria-label="起始日期" min="${doc.first}" max="${doc.end}" required>
        <span>至</span>
        <input type="date" lang="zh-CN" id="ehEnd" aria-label="截止日期" min="${doc.first}" max="${doc.end}" required>
        <button type="submit" class="btn">查询</button>
      </form>
    </div>
  </section>
  <div id="ehSummary" aria-live="polite"></div><div id="ehReport"></div>`
}


export async function renderHistory(root,focus,signal,from,until){
  const funds={...S.info.library.funds}
  const groups=broadUniverse(funds,S.info.benchmarks,[]).groups
  const eligible=k=>funds[k]&&Object.values(kinds).includes(funds[k][1])
  let scope='all'
  function eligibleDays(){
    const life=doc.ranges?.[scope]
    return life?doc.days.filter(d=>d>=life[0]&&d<=life[1]):doc.days
  }
  function choosePeriod(period){
    return {period,...bounds(eligibleDays(),period)}
  }
  const $h=q=>$(q,root)
  let doc,report,detail,pick,stopChart,timer,sequence=0,ticket=0,fullHistory,calendarMetric='net'
  let page=0,key='net',asc=false,mode='funds',filter='',metricKey='net',unit='day',matches=[],cursor=-1
  const open=()=>!signal.aborted&&root.isConnected
  const fail=e=>{if(open())notify(e.message||'历史暂不可用')}
  const busy=()=>'<div class="eh-loading"><span class="spinner"></span>读取 ETF 资金历史…</div>'
  const read=(start,end,basis=preferredBasis)=>api('etf-history?'+
    new URLSearchParams({scope,start,end,...(doc.version>=2?{basis}:{})}),undefined,signal)
  signal.addEventListener('abort',()=>{clearTimeout(timer);stopChart?.()},{once:true})

  function periodsUI(){
    $h('#ehPresets').innerHTML=Object.entries(periods).map(([id,text])=>
      chip('period',id,text,id===interval.period)).join('')
    $h('#ehStart').value=interval.start
    $h('#ehEnd').value=interval.end
  }

  function updateHint(){
    const host=$h('#ehLegend')
    const last=report.series.at(-1)
    const hint={net:'按当日'+basisLabel(report)+'估算',total:'按'+basisLabel(report)+'估算 · 仅计有效记录',units:'各期末基金份额',
      amount:unit==='day'?'金色为成交放量日':'区间成交额合计',
      marketValue:`期末估算 ${money(last.marketValue)}${report.single?'':' · 覆盖 '+last.valued+' / '+last.count+' 只'}`}[metricKey]
    const target=report.single?'明细':'排名'
    if(report.start===report.end){
      const days=eligibleDays(),at=report.start,i=days.indexOf(at)
      const shift=(n,label)=>act('step',label,'link',`data-value="${n}" ${i<0||i+n<0||i+n>=days.length||days.length<2?'disabled':''}`)
      host.innerHTML=`<span>${date(at)}</span><span>${shift(-1,icon('left',14)+'前一日')}${shift(0,'前后 10 日')}${shift(1,'后一日'+icon('right',14))}</span>`
    }else if(pick){
      host.innerHTML=`<span class="eh-active-range">${range(pick.start,pick.day)}</span><span>${
        act('zoom',pick.start!==pick.day?'展开这段时间':'只看当日')}${act('jump','查看'+target+icon('down',14))}${act('clear','返回区间')}</span>`
    }else{
      const by={day:'当日',week:'当周',month:'当月',year:'当年'}[unit]
      host.innerHTML=`<span>${hint}</span><span>点击图表查看${by}${target}</span>`
    }
  }

  function draw(){
    stopChart?.()
    const bins=grouped(report.series,unit)
    const title=`${report.name}${report.single?' · '+scope:''}${report.former?' · 历史':''}`
    $h('#ehHead').innerHTML=`<h2>${report.single?`<a href="${returnURL}" class="link eh-back">${icon('left',16)}返回</a>`:''}${esc(title)}</h2><small id="ehUnit"></small>
      <div class="inv-chips">${choices(report).map(([id,n])=>chip('metric',id,n,metricKey===id)).join('')}</div>
      <select id="ehUnitSelect" aria-label="图表周期">${Object.entries(steps).map(([id,n])=>
        `<option value="${id}" ${unit===id?'selected':''}>按${n}</option>`).join('')}</select>`
    updateHint()
    stopChart=watchPlot($h('#ehPlot'),(el,w,h)=>chart(el,w,h,bins,metricKey,
      p=>{if(report.start!==report.end)inspect(p,true)},report.single,
      ()=>{if(pick?.chart){clearPick();updateHint()}},pick?.start))
  }

  async function drawCalendar(){
    const box=$h('#ehTable')
    const {start,end}=choosePeriod('all')
    if(!fullHistory||fullHistory.updated!==doc.updated||fullHistory.basis!==report.basis){
      box.innerHTML=busy()
      try{
        const next=report.start===start&&report.end===end?report:await read(start,end)
        if(!open()||box!==$h('#ehTable'))return
        fullHistory=next
      }catch(e){
        if(open())box.innerHTML=empty(e.message)+act('mode','重试','btn','data-value="calendar"')
        return
      }
    }
    box.innerHTML=calendarGrid(fullHistory,calendarMetric)
  }

  function grid(){
    if(mode==='calendar')return drawCalendar()
    const rows=rowsFor(detail,mode,filter,key,asc)
    page=clamp(page,0,Math.max(0,Math.ceil(rows.length/PAGE)-1))
    $h('#ehTable').innerHTML=table(detail,mode,rows,key,asc,page)
  }

  function showMode(id){
    mode=id
    key=mode==='funds'||mode==='groups'?'net':mode==='days'?'day':'ratio'
    asc=false
    page=0
    filter=''
    $h('#ehDetail').innerHTML=header(detail,pick,mode,filter,calendarMetric)
    grid()
  }

  async function inspect(p,chart=false){
    const id=++ticket
    if(!p||(pick&&pick.start===p.start&&pick.day===p.day)){
      pick=null
      detail=report
      $h('#ehDetail').removeAttribute('aria-busy')
      draw()
      showMode(report.single?'days':'funds')
      return
    }
    const host=$h('#ehDetail')
    host.setAttribute('aria-busy','true')
    try{
      const data=await read(p.start,p.day)
      if(!open()||id!==ticket)return
      pick={...p,chart:true}
      detail=data
      if(chart)updateHint()
      else draw()
      showMode(report.single?'days':'funds')
      if(!report.single&&data.totals.net<0){asc=true;grid()}
    }catch(e){fail(e)}
    finally{if(id===ticket)host.removeAttribute('aria-busy')}
  }

  function paint(preserve=false){
    const d=report,t=d.totals
    pick=null
    detail=d
    if(!preserve)unit=t.days>1500?'month':t.days>300?'week':'day'
    $h('#ehSummary').innerHTML=summary(d)
    const gaps=d.series.filter(p=>p.missing).length,quality=[]
    if(gaps)quality.push(`${gaps} 日缺报`)
    if(t.uncertain)quality.push(`${t.uncertain} 条折算待核`)
    if(t.validDays<t.days)quality.push(`${t.days-t.validDays} 日无估算`)
    const foot=`<div class="eh-foot"><span>${range(d.start,d.end)} · ${num(t.days,0)} 个交易日 · ${d.single?(d.former?'历史产品':'场内 ETF'):'含 '+d.funds.filter(r=>r.former).length+' 只历史产品'}</span>
      <span>${quality.length?`<b class="warntext">${quality.join(' · ')}</b>　`:''}仅计有效记录　${act('help','统计口径'+icon('info',14))}</span></div>`
    $h('#ehReport').innerHTML=`<div class="eh-duo">
        <section class="panel eh-main"><div id="ehHead"></div><div class="plot" id="ehPlot"></div><div id="ehLegend"></div></section>
        <section class="panel eh-side">${sidePanel(d)}</section>
      </div>${foot}<section class="panel" id="ehDetail"></section>`
    draw()
    showMode(preserve?mode:d.single?'days':'funds')
  }

  async function loadRange(next,basis=preferredBasis){
    const id=++sequence
    ticket++
    const old=interval,changing=basis!==preferredBasis
    interval=next
    periodsUI()
    const box=$h('#ehReport')
    box.setAttribute('aria-busy','true')
    if(!report)box.innerHTML=busy()
    try{
      const data=await read(next.start,next.end,basis)
      if(!open()||id!==sequence)return
      if(data.basis)preferredBasis=data.basis
      if(changing||fullHistory?.updated!==data.updated)fullHistory=null
      report=data
      const url=route(scope)
      if(!report.single)returnURL=url
      if(location.hash!==url)history.replaceState(history.state,'',url)
      paint(changing)
      return true
    }catch(e){
      if(!open()||id!==sequence)return
      if(!report)box.innerHTML=empty(e.message)
      else {interval=old;periodsUI();$h('#ehSummary').innerHTML=summary(report);fail(e)}
    }finally{if(id===sequence)box.removeAttribute('aria-busy')}
  }

  let todayHost,updateToday,nextDaily=0,checkingDaily=false
  async function checkDaily(){
    if(!open()||document.hidden||checkingDaily||!doc?.ready||doc.job.running||
        doc.job.stage==='已暂停'||Date.now()<nextDaily)return
    nextDaily=Date.now()+900000
    checkingDaily=true
    try{
      const {job}=await api('etf-history',{action:'daily'},signal)
      if(!open())return
      if(job.running)renderStatus({...doc,job})
      else await refresh()
    }catch(e){if(open())nextDaily=Date.now()+60000}
    finally{checkingDaily=false}
  }

  function renderToday(){
    if(!S.info.etfToday||doc.former?.[scope])return
    if(!todayHost){
      todayHost=document.createElement('section')
      todayHost.className='panel et-today'
      todayHost.id='ehToday'
      todayHost.setAttribute('aria-label','当日 ETF 行情')
      import('./etftoday.js').then(module=>{
        if(open())updateToday=module.mountToday(todayHost,{funds:S.info.library.funds,
          benchmarks:S.info.benchmarks,scope,doc,signal,checkHistory:checkDaily})
      }).catch(()=>{if(open())todayHost.innerHTML=empty('最新行情加载失败，刷新页面重试')})
    }
    if(!todayHost.isConnected)$h('.eh-tools').after(todayHost)
    updateToday?.(doc)
  }

  function renderStatus(next){
    const changed=!doc||doc.ready!==next.ready||doc.updated!==next.updated||doc.end!==next.end
    const finished=doc?.job.running&&!next.job.running
    doc=next
    clearTimeout(timer)
    if(changed){
      stopChart?.()
      report=null
      Object.assign(funds,doc.former)
      if(doc.version>=2)groups.set('other',{name:'其他宽基'})
      scope=groups.has(focus)||Object.hasOwn(kinds,focus)||eligible(focus)?focus:'all'
      root.innerHTML=controls(scope,groups,doc)
    }
    if(!doc.ready){
      $h('.eh-intro h2').textContent=doc.job.running?'正在建立 ETF 资金历史':'建立本地 ETF 资金历史'
      $h('#ehSync').innerHTML=syncControls(doc,initialSpan(from))
    }else if(changed){
      const preset=from==='full'?'all':from
      const linked=from&&(!until&&Object.hasOwn(periods,preset)?choosePeriod(preset):linkedPeriod(doc.days,from,until))
      if(from&&!linked)notify('该日期没有可用记录，已显示可用区间')
      from=until=undefined
      const valid=interval.period==='custom'&&interval.start>=doc.first&&interval.end<=doc.end
      const period=interval.period==='custom'?'60':interval.period
      const life=doc.ranges?.[scope]
      const overlap=!life||interval.start<=life[1]&&interval.end>=life[0]
      loadRange(linked||(valid&&overlap?interval:choosePeriod(valid?'all':period)))
    }else $h('#ehSync').innerHTML=syncControls(doc)
    renderToday()
    if(doc.job.running)timer=setTimeout(refresh,1700)
    else if(finished&&doc.job.span!=='daily'&&!doc.job.error&&doc.job.stage!=='已暂停'){
      notify(doc.latest>doc.end?'已核对到 '+date(doc.end)+'，后续数据待补齐':'ETF 资金历史已更新')
    }
  }

  async function refresh(){
    try{
      if(doc?.job.running){
        const {job}=await api('etf-history?view=job',undefined,signal)
        if(!open())return
        if(job.running){renderStatus({...doc,job});return}
      }
      const next=await api('etf-history?view=status',undefined,signal)
      if(open())renderStatus(next)
    }catch(e){
      if(!open())return
      if(!doc)root.innerHTML=empty(e.message)+act('retry','重新读取','btn')
      else {fail(e);timer=setTimeout(refresh,6500)}
    }
  }

  function exportRows(){
    if(mode==='calendar'){
      if(!fullHistory)return notify('正在汇总月份')
      const fields=['月份','首个交易日','最后交易日','估算净流入（元）','成交额（元）','可估算天数','区间交易日数']
      const months=grouped(fullHistory.series,'month')
      const rows=months.map(r=>[r.key,r.start,r.day,r.net,r.amount,r.valid,r.days])
      if(fullHistory.single){
        fields.push('期末份额（份）')
        rows.forEach((row,i)=>row.push(months[i].units))
      }
      if('marketValue'in fullHistory.totals){
        fields.push('期末场内市值（元）','期末市值有效只数','期末记录只数')
        rows.forEach((row,i)=>row.push(months[i].marketValue,months[i].valued,months[i].lastCount))
      }
      saveCSV(fullHistory.name+'_月度统计_'+basisLabel(fullHistory)+'_'+fullHistory.end,[fields,...rows])
      return
    }
    if(mode==='groups'){
      const cols=groupHeaders(detail).map(csvColumn)
      const data=rowsFor(detail,mode,'',key,asc)
      if(!data.length)return notify('没有可导出的记录')
      saveCSV(`${detail.name}_${detail.start}_${detail.end}_${basisLabel(detail)}_${groupLabel(detail)}统计`,
        [cols,...data.map(row=>groupCells(detail,row,true))])
      return
    }
    const byDay=mode!=='funds'
    const cols=headers(detail,byDay).map(csvColumn)
    if(!detail.single)cols.splice(-1,1,'可估算记录数','总记录数')
    if(byDay)cols.push(detail.single?'折算比例':'已校正折算只数','备注')
    else cols.splice(0,1,'代码','基金名称','类别')
    const data=rowsFor(detail,mode,filter,key,asc)
    if(!data.length)return notify('没有可导出的记录')
    const label=mode==='funds'?'ETF排名':mode==='hot'?'放量日':'每日明细'
    saveCSV(`${detail.name}_${detail.start}_${detail.end}_${basisLabel(detail)}_${label}`,
      [cols,...data.map(row=>rowCells(detail,row,byDay,true))])
  }

  function suggest(input){
    const q=input.value.trim().toLowerCase()
    const ids=[...groups].map(([id,v])=>[id,v.name])
    const search=([code,n])=>(code+n).toLowerCase().includes(q)
    const list=q?[...ids.filter(search),...Object.entries(funds).filter(([id])=>eligible(id)&&(!doc.former?.[id]||doc.ranges?.[id])).map(([id,f])=>[id,f[0]]).filter(search)]:[]
    matches=list.slice(0,8)
    cursor=-1
    const picker=$h('#ehOptions')
    picker.hidden=!q
    input.setAttribute('aria-expanded',String(!!q))
    input.removeAttribute('aria-activedescendant')
    picker.innerHTML=matches.map(([id,n],i)=>`<a href="${route(id)}" role="option" id="ehOpt${i}" tabindex="-1">${esc(n)}<small>${groups.has(id)?'指数':id+(doc.former?.[id]?' · 历史':'')}</small></a>`).join('')||'<small>未找到匹配的境内股票 ETF 或指数</small>'
  }

  root.addEventListener('keydown',e=>{
    if(e.target.id!=='ehFind')return
    if(e.key==='Escape')return e.target.blur()
    if(!matches.length||e.isComposing)return
    if(e.key==='Enter'){e.preventDefault();location.hash=route(matches[Math.max(0,cursor)][0]);return}
    if(!['ArrowDown','ArrowUp'].includes(e.key))return
    e.preventDefault()
    cursor=clamp(cursor+(e.key==='ArrowDown'?1:-1),0,matches.length-1)
    $$('#ehOptions a',root).forEach((n,i)=>n.setAttribute('aria-selected',String(i===cursor)))
    e.target.setAttribute('aria-activedescendant','ehOpt'+cursor)
  },{signal})
  root.addEventListener('focusin',e=>{if(e.target.id==='ehFind')suggest(e.target)},{signal})
  root.addEventListener('focusout',e=>{
    if(e.target.id==='ehFind'&&!e.relatedTarget?.closest('#ehOptions')){
      e.target.setAttribute('aria-expanded','false')
      $h('#ehOptions').hidden=true
      matches=[]
    }
  },{signal})
  root.addEventListener('input',e=>{
    if(e.target.id==='ehFilter'){filter=e.target.value;page=0;grid()}
    if(e.target.id==='ehFind')suggest(e.target)
  },{signal})
  root.addEventListener('change',e=>{
    if(e.target.id==='ehBasis'){
      e.target.disabled=true
      loadRange(interval,e.target.value)
      return
    }
    if(e.target.id==='ehGroup')location.hash=route(e.target.value)
    if(e.target.id==='ehUnitSelect'){unit=e.target.value;clearPick();draw()}
  },{signal})
  root.addEventListener('submit',e=>{
    if(e.target.id!=='ehDates')return
    e.preventDefault()
    const start=$h('#ehStart').value,end=$h('#ehEnd').value
    if(!start||!end||start>end)return notify('起始日期不能晚于截止日期')
    if(!doc.days.some(d=>d>=start&&d<=end))return notify('区间内没有交易日')
    loadRange({period:'custom',start,end})
  },{signal})

  function clearPick(){
    ticket++
    $h('#ehDetail')?.removeAttribute('aria-busy')
    if(!pick)return
    pick=null;detail=report
    showMode(report.single?'days':'funds')
  }

  root.addEventListener('click',async e=>{
    const target=e.target.closest('[data-eh]')
    if(!target)return
    const {eh,value,start,end}=target.dataset
    if(eh==='help')return explainHistory()
    if(eh==='retry')return refresh()
    if(eh==='sync'||eh==='pause'){
      target.disabled=true
      try{
        await api('etf-history',{action:eh,span:$h('#ehSpan')?.value||'all'},signal)
        if(open())await refresh()
      }catch(error){target.disabled=false;fail(error)}
      return
    }
    if(eh==='period')return loadRange(choosePeriod(value))
    if(!report)return
    if(eh==='step'){
      const at=report.start,next=dayWindow(eligibleDays(),at,Number(value))
      if(next&&await loadRange(next)&&value==='0')await inspect({start:at,day:at})
      return
    }
    if(eh==='metric'){metricKey=value;clearPick();draw();return}
    if(eh==='inspect')return inspect({start,day:end})
    if(eh==='clear')return inspect(null)
    if(eh==='jump')return $h('#ehDetail').scrollIntoView({block:'start',behavior:'smooth'})
    if(eh==='zoom'&&pick)return loadRange({period:'custom',start:pick.start,end:pick.day})
    if(eh==='cycle'){calendarMetric=value;showMode('calendar');return}
    if(eh==='month'){
      metricKey=calendarMetric
      await loadRange({period:'custom',start,end})
      if(open())$h('#ehSummary').scrollIntoView({block:'start',behavior:'smooth'})
      return
    }
    if(eh==='mode'){
      if(value!=='funds'&&value!=='groups'&&pick){clearPick();draw()}
      showMode(value)
      return
    }
    if(eh==='csv')return exportRows()
    if(eh==='sort'){
      asc=value===key?!asc:value==='name'
      key=value
      page=0
    }else if(eh==='next'||eh==='previous')page+=eh==='next'?1:-1
    else return
    grid()
  },{signal})
  root.innerHTML=busy()
  await refresh()
}
