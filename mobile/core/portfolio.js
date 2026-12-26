// Device-side execution of the same next-open rules as research/backtest.py.
import {round} from './market.js'
import {describe,mean,median,pathStats,sum} from './stats.js'

export function validate(meta,input={}){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!Object.hasOwn(meta.settings,k)))throw Error('未知回测参数')
  const p={...meta.settings,...input}
  for(const [k,allowed] of [['model',meta.models],['flow',meta.flows],['scope',meta.scopes],['filters',meta.filters]]){
    if(typeof p[k]!=='string'||!Object.hasOwn(allowed,p[k]))throw Error('无效选项 '+k)
  }
  for(const d of [p.start,p.end]){
    if(typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d)throw Error('日期应为 YYYY-MM-DD')
  }
  if(p.start<meta.start||p.end>meta.end||p.start>=p.end)throw Error('请在 '+meta.start+' 至 '+meta.end+' 内选择起止日期')
  for(const [k,lo,hi] of [['window',0,60],['slots',1,30],['hold',0,252],['capital',10000,1e8],
    ['activity',0,30],['floor',-100,100],['slip',0,100],['commission',0,30],['minimum',0,30]]){
    if(!Number.isFinite(p[k])||p[k]<lo||p[k]>hi)throw Error('参数 '+k+' 应在 '+lo+'–'+hi)
    if(['window','slots','hold','capital'].includes(k)&&!Number.isInteger(p[k]))throw Error('需要整数 '+k)
  }
  if(Object.hasOwn(meta.factors,p.model))Object.assign(p,{filters:'g',window:1,hold:0,activity:6,flow:'pressure',floor:0})
  return p
}
function warned(m,k,d){
  const r=m.risk[k]
  return r&&d>=r[0]&&d<r[1]
}
const inScope=(p,k)=>p.scope==='all'||(p.scope==='510100')===k.startsWith('6')
const eligible=(m,p,k,d)=>inScope(p,k)&&!warned(m,k,d)
const qualifies=(p,b)=>((p.filters!=='ga'&&p.filters!=='all')||b.activity>=p.activity)
  &&((p.filters!=='gf'&&p.filters!=='all')||b[p.flow]>p.floor)

function blocked(m,k,d,b,buy){
  if(!b||b.v<=0)return '停牌或缺行情'
  if(buy&&warned(m,k,d))return '风险警示'
  if(k==='300630'&&d==='2025-04-28')return ''
  const band=k.startsWith('3')||k.startsWith('688')?20:warned(m,k,d)&&d<'2026-07-06'?5:10
  const price=Math.round(b.ref*100)
  const limit=Math.floor((price*(100+(buy?band:-band))+50)/100)/100
  return buy?b.o>=limit-1e-8?'开盘涨停':'':b.o<=limit+1e-8?'开盘跌停':''
}
function costs(x,d,buy,p){
  if(x<=0)return [0,0,0,0]
  return [Math.max(p.minimum,x*p.commission/1e4),x*.00001,buy?0:x*(d<'2023-08-28'?.001:.0005),x*p.slip/1e4].map(n=>round(n+1e-10))
}
function unitsFor(budget,b,d,p){
  for(let n=Math.floor(budget/(100*b.o));n>0;n--){
    const x=b.o*n*100
    if(x+sum(costs(x,d,true,p))<=budget+1e-7)return n*100
  }
  return 0
}
function record(lot,date,index,price,cost=0,closed=true){
  const l=lot,value=round(price*l.qty),pnl=round(value-cost-l.paid)
  return {code:l.code,symbol:l.symbol,anchor:l.anchor,signal:l.signal,entry:l.entry,
    rank:l.rank,score:l.score,entryPrice:l.price,units:l.units,qty:round(l.qty,6),cost:l.paid,
    activity:round(l.activity,4),flow:round(l.flow,3),due:l.due,exit:closed?date:'',asof:date,
    price,days:index-l.start+(closed?0:1),delays:l.delays,ex:l.ex,reason:l.reason||'持有中',
    fees:round(l.fees+cost),pnl,ret:pnl/l.paid,value}
}
const daysIn=(m,p)=>m.days.filter(d=>p.start<=d&&d<=p.end)
const bit=(m,p)=>1<<m.meta.maskOrder.indexOf(p.model)
function setup(m,p,waiting,d,i){
  const fresh=m.signals[p.model].get(d).filter(b=>eligible(m.meta,p,b.code,d))
  if(p.window===1)return {fresh,hits:fresh.filter(b=>qualifies(p,b)).map(b=>[b,d])}
  for(const b of fresh)waiting.set(b.code,[d,i])
  const hits=[]
  for(const [k,[origin,index]] of waiting){
    const b=m.stocks.get(k).get(d)
    if((p.window&&i-index>=p.window)||warned(m.meta,k,d)||(b&&(b.s&bit(m,p))))waiting.delete(k)
    else if(b&&qualifies(p,b)){
      hits.push([b,origin]);waiting.delete(k)
    }
  }
  hits.sort(([a],[b])=>b.amount-a.amount||a.code.localeCompare(b.code))
  return {fresh,hits}
}
async function review(m,p){
  if(!Object.hasOwn(m.meta.factors,p.model))return null
  const table=await m.ranking(p.model)
  const result=new Map()
  for(const [d,rows] of Object.entries(table)){
    if(d>=p.start&&d<=p.end)result.set(d,rows.filter(([k])=>eligible(m.meta,p,k,d)))
  }
  return result
}

export async function run(m,params){
  const {meta,stocks,bench}=m,p=validate(meta,params)
  const days=daysIn(m,p)
  if(days.length<2)throw Error('区间内至少需要两个交易日')
  const ref=bench.get(days[0]),reviews=await review(m,p)
  const lots=new Map(),waiting=new Map(),curve=[],closed=[],log=[],fees=[0,0,0,0]
  const counts={g:0,passed:0,orders:0,entries:0,skipped:0,deferred:0,capacity:0,owned:0,rights:0,stale:0,pending:0}
  if(reviews)Object.assign(counts,{reviews:0,evaluated:0,retained:0})
  let cash=p.capital,top=1,traded=0,peakWeight={weight:0,date:'',code:''},pending=[],selected=new Map()
  const charge=(x,d,buy)=>{
    const line=costs(x,d,buy,p)
    for(let j=0;j<4;j++)fees[j]+=line[j]
    traded+=x
    return sum(line)
  }
  const [original,merger,newCode,ratio]=meta.merger,[delist,expired]=meta.delist,mask=bit(m,p)
  for(let i=0;i<days.length;i++){
    const d=days[i]
    for(const [k,l] of lots){
      const convert=l.symbol===original&&d>=merger
      if(convert){
        l.symbol=newCode;l.qty*=ratio;l.last/=ratio;l.due||=d;l.reason='换股上市'
        counts.mergers=(counts.mergers||0)+1
        log.push([d,k,'换股','按 '+ratio+' 转入 '+newCode,l.signal])
      }
      if(k===delist&&d>=expired){
        l.due||=d;l.reason='摘牌计零'
        closed.push(record(l,d,i,0));lots.delete(k)
        counts.writtenOff=(counts.writtenOff||0)+1
        log.push([d,k,'核销','摘牌后按零估值',l.signal]);continue
      }
      const b=stocks.get(l.symbol).get(d)
      if(b&&b.adjust!==1&&!convert){
        l.qty*=b.adjust;l.last/=b.adjust;l.ex++;counts.rights++
        log.push([d,k,'调整','参考价折算 × '+b.adjust.toFixed(6),l.signal])
      }
      if(!l.due&&warned(meta,l.symbol,d)){l.due=d;l.reason='风险警示'}
      if(l.due){
        const why=blocked(meta,l.symbol,d,b,false)
        if(why){l.delays++;counts.deferred++;log.push([d,k,'卖出顺延',why,l.signal])}
        else{
          if(i<=l.start)throw Error('交易日期顺序异常')
          const value=round(b.o*l.qty),fee=charge(value,d,false)
          cash=round(cash+value-fee)
          closed.push(record(l,d,i,b.o,fee));lots.delete(k);continue
        }
      }
      if(!b)counts.stale++
    }
    for(const {source,origin,budget} of pending){
      const k=source.code,b=stocks.get(k).get(d)
      let why=blocked(meta,k,d,b,true)
      if(!why&&lots.size>=p.slots)why='卖单顺延，仓位不足'
      if(!why&&(lots.has(k)||[...lots.values()].some(l=>l.symbol===k)))why='已有持仓'
      const units=why?0:unitsFor(Math.min(cash,budget),b,d,p)
      if(!why&&units<100)why='不足一手'
      if(why){log.push([d,k,'买单取消',why,source.d]);counts.skipped++;continue}
      const value=round(b.o*units),fee=charge(value,d,true)
      cash=round(cash-value-fee);counts.entries++
      const [rank,score]=reviews?selected.get(k):[null,null]
      lots.set(k,{code:k,symbol:k,signal:source.d,entry:d,start:i,price:b.o,units,qty:units,paid:round(value+fee),
        fees:fee,last:b.o,activity:source.activity,flow:source[p.flow],anchor:origin,due:'',reason:'',
        delays:0,ex:0,rank,score})
    }
    if(cash<-.001||lots.size>p.slots)throw Error('现金或仓位校验失败')
    const rebalance=reviews?.get(d)
    if(rebalance){
      selected=new Map(rebalance.slice(0,p.slots).map(([k,s],j)=>[k,[j+1,s]]))
      counts.reviews++;counts.evaluated+=rebalance.length
      for(const k of selected.keys())if(lots.has(k)&&!lots.get(k).due)counts.retained++
    }
    let value=0,biggest=0,symbol=''
    for(const [k,l] of lots){
      const b=stocks.get(l.symbol).get(d)
      if(b)l.last=b.c
      if(!l.due){
        if(reviews){
          if(rebalance&&!selected.has(k)){l.due=d;l.reason='调出组合'}
        }else if(b&&(b.s&mask)){l.due=d;l.reason='S 信号'}
        else if(p.hold&&i-l.start+1>=p.hold){l.due=d;l.reason='到期'}
      }
      value+=round(l.last*l.qty)
      if(l.last*l.qty>biggest){biggest=l.last*l.qty;symbol=l.symbol}
    }
    value=round(value)
    const equity=round(cash+value),nav=equity/p.capital
    if(reviews&&equity>0&&round(biggest)/equity>peakWeight.weight)
      peakWeight={weight:round(biggest)/equity,date:d,code:symbol}
    top=Math.max(top,nav)
    curve.push([d,nav,bench.get(d)/ref,nav/top-1,equity?value/equity:0,lots.size,equity,cash])
    pending=[]
    const free=p.slots-[...lots.values()].filter(l=>!l.due).length
    const {fresh,hits}=reviews?{fresh:[],hits:rebalance?[...selected.keys()].map(k=>[stocks.get(k).get(d),d]):[]}:
      setup(m,p,waiting,d,i)
    counts.g+=fresh.length
    for(const [b,origin] of hits){
      counts.passed++
      if(lots.has(b.code))counts.owned++
      else if(pending.length>=free)counts.capacity++
      else pending.push({source:b,origin,budget:equity/p.slots})
    }
    if(i<days.length-1)counts.orders+=pending.length
    else counts.pending=pending.length
  }
  const opened=[...lots.values()].map(l=>record(l,days.at(-1),days.length-1,l.last,0,false))
  if(counts.entries!==opened.length+closed.length||counts.orders!==counts.entries+counts.skipped)throw Error('交易清单核对失败')
  const info=describe(curve,closed,opened,counts,fees,traded)
  if(round(info.summary.realized+info.summary.floating+p.capital)!==curve.at(-1)[6])throw Error('资产核对失败')
  if(reviews)Object.assign(info.summary,{peakWeight,reviews:[...reviews.keys()]})
  return {settings:p,...info,curve,trades:closed,open:opened,log,
    next:pending.map(x=>({code:x.source.code,signal:x.source.d,budget:round(x.budget),anchor:x.origin}))}
}

function passive(m,p,days){
  const keys=[...m.stocks.keys()].filter(k=>inScope(p,k))
  const total=new Float64Array(days.length)
  const [original,merger,newCode,ratio]=m.meta.merger,[delist,expired]=m.meta.delist
  for(const code of keys){
    let bars=m.stocks.get(code)
    const start=bars.get(days[0])
    if(!start||!eligible(m.meta,p,code,days[0])){
      for(let i=0;i<days.length;i++)total[i]+=1
      continue
    }
    let qty=1/start.c,value=1
    for(let i=0;i<days.length;i++){
      const d=days[i]
      if(i){
        const convert=code===original&&d===merger
        if(convert){bars=m.stocks.get(newCode);qty*=ratio}
        if(code===delist&&d>=expired)value=0
        else if(bars.has(d)){
          const b=bars.get(d)
          if(!convert)qty*=b.adjust
          value=b.c*qty
        }
      }
      total[i]+=value
    }
  }
  return Array.from(total,v=>v/keys.length)
}

export async function analyze(m,params){
  const result=await run(m,params),p=result.settings
  const days=result.curve.map(r=>r[0]),equal=passive(m,p,days)
  result.equal=equal
  result.summary.equal=pathStats(equal,days)
  result.layers={}
  if(!Object.hasOwn(m.meta.factors,p.model)){
    for(const filters of ['g','ga','gf','all']){
      const config={...p,filters},wait=new Map()
      let n=0
      for(let i=0;i<days.length;i++)n+=setup(m,config,wait,days[i],i).hits.length
      result.layers[filters]=n
    }
  }
  return result
}

export async function scan(m,params,day){
  const p=validate(m.meta,params)
  if(typeof day!=='string'||day<p.start||day>p.end)throw Error('所选日期超出回测区间')
  const reviews=await review(m,p)
  if(reviews){
    const d=[...reviews.keys()].filter(x=>x<=day).at(-1)
    if(!d)return {date:null,count:0,rows:[]}
    const rows=reviews.get(d).map(([code,score],i)=>{
      const b=m.stocks.get(code).get(d)
      return {code,rank:i+1,score,close:b.c,change:b.change,passed:i<p.slots,amount:b.amount}
    })
    return {date:d,rows,count:Math.min(rows.length,p.slots)}
  }
  const days=m.days.filter(d=>d>=p.start&&d<=day)
  if(!days.length)throw Error('区间内没有已完成的交易日')
  const waiting=new Map(),d=days.at(-1)
  let candidates
  for(let i=0;i<days.length;i++)candidates=setup(m,p,waiting,days[i],i)
  const hit=new Map(candidates.hits.map(([b,g])=>[b.code,[b,g]]))
  const passed=new Set(hit.keys())
  for(const b of candidates.fresh)if(!hit.has(b.code))hit.set(b.code,[b,d])
  const rows=[...hit.values()].map(([b,anchor])=>({code:b.code,close:b.c,change:b.change,activity:b.activity,
    flow:b[p.flow],anchor,passed:passed.has(b.code),amount:b.amount}))
  rows.sort((a,b)=>Number(b.passed)-Number(a.passed)||b.amount-a.amount||a.code.localeCompare(b.code))
  return {date:d,count:passed.size,rows}
}

function horizons(m,p){
  const days=daysIn(m,p),waiting=new Map()
  const stats=[1,5,10,20].map(n=>({days:n,samples:[],unpriced:0}))
  for(let i=0;i<days.length-1;i++){
    const {hits}=setup(m,p,waiting,days[i],i)
    for(const [b] of hits){
      const series=m.stocks.get(b.code),day=days[i+1],entry=series.get(day)
      if(blocked(m.meta,b.code,day,entry,true))continue
      for(const h of stats){
        const last=days[i+1+h.days]
        if(!last)continue
        const final=series.get(last)
        if(blocked(m.meta,b.code,last,final,false)){h.unpriced++;continue}
        const x=p.capital/p.slots
        const sale=x*(final.o*final.factor)/(entry.o*entry.factor)
        h.samples.push((sale-sum(costs(sale,last,false,p)))/(x+sum(costs(x,day,true,p)))-1)
      }
    }
  }
  return stats.map(({days,samples,unpriced})=>({days,n:samples.length,unpriced,avg:mean(samples),
    median:median(samples),positive:mean(samples.map(v=>Number(v>0)))}))
}
const yieldUI=()=>new Promise(resolve=>setTimeout(resolve,0))
export async function models(m,params){
  const p=validate(m.meta,params),days=daysIn(m,p)
  const result={days,models:{},benchmark:days.map(d=>round(m.bench.get(d)/m.bench.get(days[0]),9))}
  for(const model of Object.keys(Object.hasOwn(m.meta.factors,p.model)?m.meta.factors:m.meta.trends)){
    const r=await run(m,{...p,model})
    result.models[model]={...r.summary,nav:r.curve.map(row=>round(row[1],9))}
    await yieldUI()
  }
  return result
}

export async function compare(m,params){
  const p=validate(m.meta,params),ranked=Object.hasOwn(m.meta.factors,p.model)
  const plan=[]
  if(!ranked)for(const [filters,label] of Object.entries(m.meta.filters))plan.push(['filters',label,{filters}])
  for(const [model,label] of Object.entries(ranked?m.meta.factors:m.meta.trends))plan.push(['models',label,{model}])
  const stress=ranked?
    [...[5,10,20].map(slots=>['持仓 '+slots+' 只',{slots}]),...[0,10,20].map(slip=>['滑点 '+slip+' bp',{slip}])]:
    [['紫柱 ≥ 3',{activity:3}],['大牛线 ≥ 6',{activity:6}],['仅当日',{window:1}],['G 后 5 日内',{window:5}],
      ['G 区间首次',{window:0}],['涨跌代替资金',{flow:'change',floor:0}],['收盘在上半区',{flow:'clv',floor:0}],
      ['压力分大于 30',{flow:'pressure',floor:30}],['仅 S 退出',{hold:0}],...[5,10,40].map(hold=>['最长 '+hold+' 日',{hold}]),
      ['无滑点',{slip:0}],...[10,20].map(slip=>['滑点 '+slip+' bp',{slip}])]
  for(const [label,over] of stress)plan.push(['stress',label,over])
  for(const [label,start,end] of [['前段',p.start,p.end<'2024-12-31'?p.end:'2024-12-31'],['后段',p.start>'2025-01-01'?p.start:'2025-01-01',p.end]]){
    if(start<end&&daysIn(m,{start,end}).length>1)plan.push(['split',label,{start,end}])
  }
  const variants=[]
  for(const [group,label,change] of plan){
    const {summary,settings}=await run(m,{...p,...change})
    variants.push({...summary,group,label,settings,selected:Object.keys(settings).every(k=>p[k]===settings[k])})
    await yieldUI()
  }
  return {variants,events:ranked?[]:horizons(m,p)}
}
