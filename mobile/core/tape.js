// Feed identifiers are also checked and expanded by the two native clients.
import {refPrice,round} from './market.js'
import {china,detail,isoDate,price,session,symbol} from './quotes.js'

const step=(day,n)=>new Date(Date.parse(day)+86400000*n).toISOString().slice(0,10)
const compact=d=>d.replaceAll('-','')
const during=t=>t>='09:30'&&t<='11:30'||t>='13:00'&&t<='15:00'
function clock(s){
  if(!/^\d{4}$/.test(s)||+s.slice(0,2)>23||+s.slice(2)>59)throw Error('分钟时间异常')
  return s.slice(0,2)+':'+s.slice(2)
}

export function minutes(data,unit=1){
  const date=isoDate(data.date),rows=[]
  let v0=0,a0=0,after=null
  for(const raw of data.data){
    const cells=raw.trim().split(/\s+/)
    if(cells.length<3)continue
    const time=clock(cells[0]),c=price(cells[1])
    const volume=round(price(cells[2])/unit),amount=cells[3]&&cells[3]!=='-'&&cells[3]!=='--'?price(cells[3]):null
    if(time>'15:00'){after={time,volume,amount,price:c};continue}
    if(!during(time)||!c||time<=rows.at(-1)?.time)continue
    const v=volume>=v0?round(volume-v0):null
    const a=amount!=null&&a0!=null&&amount>=a0?round(amount-a0):null
    const avg=amount&&volume?amount/volume/100:null
    rows.push({time,c,v,a,volume,amount,avg})
    v0=volume;a0=amount
  }
  if(!rows.length)throw Error('暂无可用分时数据')
  return {date,rows,after}
}

const consistent=(o,c,h,l)=>l>0&&l<=Math.min(o,c)&&Math.max(o,c)<=h
export function candles(raw,unit){
  const rows=[]
  for(const r of raw){
    if(r.length<6)continue
    const s=String(r[0]),time=isoDate(s.slice(0,8))+' '+clock(s.slice(8))
    const [o,c,h,l,v]=r.slice(1,6).map(price)
    if(!consistent(o,c,h,l)||time<=rows.at(-1)?.time)throw Error('分钟 K 线数据异常')
    rows.push({time,o,c,h,l,v:round(v/unit),a:null})
  }
  if(!rows.length)throw Error('暂无分钟 K 线')
  return {rows,date:rows.at(-1).time.slice(0,10)}
}

export function parseDaily(raw,code,through){
  const blob=JSON.parse(raw)[0],rows=[]
  if(blob?.code!=='cn_'+code||blob?.status!==0)throw Error('日线源没有该代码')
  for(const r of blob.hq){
    const d=isoDate(compact(r[0]))
    const [o,c,delta,l,h,v,amount]=[1,2,3,5,6,7,8].map(i=>Number(String(r[i]).replaceAll(',','')))
    const turn=['-','--',''].includes(r[9])?null:Number(String(r[9]).replace('%',''))
    const ref=round(c-delta,/^[15]/.test(code)?3:2)
    if(![o,c,l,h,v,amount,ref,turn??0].every(Number.isFinite)||!consistent(o,c,h,l)||v<0||ref<=0||amount<0||d<=rows.at(-1)?.d)throw Error('日线记录异常')
    if(v&&d<=through)rows.push({d,o,c,l,h,ref,v,amount,turn})
  }
  if(!rows.length)throw Error('无有效日线')
  return rows
}

export function quoteBar(b){
  const {open:o,last:c,high:h,low:l,prev:ref,volume:v,amount}=b
  if(![o,c,h,l,ref,v,amount].every(x=>Number.isFinite(x)&&x>0&&x<1e16))throw Error('本日量价未齐')
  if(!consistent(o,c,h,l)||round(v)!==v)throw Error('快照量价不一致')
  const avg=amount/(100*v)
  if(avg<l*.98||avg>h*1.02)throw Error('量额口径待核')
  if(b.quote_at.slice(11,16)<'09:30')throw Error('尚未进入连续竞价')
  return {d:b.quote_at.slice(0,10),o,c,h,l,ref,v,amount:amount/10000,turn:b.turnover??null}
}

export function dailyBars(raw,basis,events=[],digits=2){
  if(!raw.length)throw Error('无可用日线')
  const labels=new Map()
  for(const e of events){
    const day=e.at||e.date
    if(!labels.has(day))labels.set(day,[])
    labels.get(day).push(e)
  }
  let factor=1
  const factors=raw.map((b,i)=>factor*=basis==='raw'?1:refPrice(raw[i-1],b))
  const anchor=basis==='qfq'?factor:1
  const rows=raw.map((b,i)=>{
    const scale=factors[i]/anchor
    const [o,c,h,l]=[b.o,b.c,b.h,b.l].map(x=>round(x*scale,6))
    const r={time:b.d,o,c,h,l,v:b.v,a:round(b.amount*10000),turn:b.turn,change:b.c/b.ref-1}
    const prior=raw[i-1]?.c
    if(labels.has(b.d))r.events=labels.get(b.d)
    else if(i&&Math.abs(prior-b.ref)>=.5*10**(-digits)){
      r.events=[{date:b.d,kind:'参',text:`参考价 ${prior.toFixed(digits)} → ${b.ref.toFixed(digits)}`}]
    }
    return r
  })
  return {rows,scale:factor/anchor}
}

export function aggregate(rows,period){
  if(period==='day')return rows
  const groups=[]
  let group,bucket
  for(const r of rows){
    const k=period==='month'?r.time.slice(0,7):step(r.time,-((new Date(r.time).getUTCDay()+6)%7))
    if(bucket!==k){
      bucket=k
      group={o:r.o,h:r.h,l:r.l,v:0,a:0,change:0}
      groups.push(group)
    }
    group.time=r.time;group.c=r.c;group.h=Math.max(group.h,r.h);group.l=Math.min(group.l,r.l)
    group.change=(1+group.change)*(1+r.change)-1
    group.v=round(group.v+r.v)
    group.a=r.a==null||group.a==null?null:round(group.a+r.a)
    if(r.events)(group.events??=[]).push(...r.events)
  }
  return groups
}

function gap(meta,start,through){
  for(let d=through;d>start;d=step(d,-1)){
    if(session(meta,d+'T10:00:00+08:00')!=='休市日')return true
  }
  return false
}

export class History{
  constructor(store,feed){
    this.store=store
    this.feed=feed
    this.books=new Map()
    this.days=new Map()
  }
  async history(code,through){
    const key=code+through
    if(!this.days.has(key)){
      if(this.days.size>=4)this.days.delete(this.days.keys().next().value)
      this.days.set(key,this.load(code,through).then(data=>{
        if(data.warning)this.days.delete(key)
        return data
      },e=>{this.days.delete(key);throw e}))
    }
    return this.days.get(key)
  }
  async load(code,through){
    const meta=await this.store.meta()
    const raw=(await this.store.raw(code)).filter(b=>b.d<=through)
    const local={raw,source:'内置日线',warning:''}
    const last=raw.at(-1)
    if(last&&!gap(meta,last.d,through))return local
    try{
      const args=[code,compact(last?.d||'2021-01-01'),compact(through)]
      const fresh=parseDaily(await this.feed('daily',args.join(',')),code,through)
      if(!last)return {raw:fresh,source:'搜狐日线',warning:''}
      if(fresh[0].d===last.d&&fresh[0].c===last.c){
        return {raw:raw.concat(fresh.slice(1)),source:'内置 + 搜狐日线',warning:''}
      }
    }catch{
      if(!last)throw Error('日线暂不可用，请联网后重试')
    }
    return {...local,warning:'最近交易日未补齐'}
  }
  async chart(code,period,basis,received){
    const meta=await this.store.meta(),today=received.slice(0,10),hm=received.slice(11,16)
    const trading=session(meta,received)!=='休市日'
    const through=trading&&hm<'15:10'?step(today,-1):today
    let {raw,source,warning}=await this.history(code,through)
    if(trading&&hm>='09:30'&&raw.at(-1).d<today&&!warning){
      const book=this.books.get(symbol(code))
      if(book?.quote_at?.startsWith(today)&&!book.offline){
        try{raw=raw.concat(quoteBar(book));source+=' + 快照'}catch{warning='今日快照量价待核'}
      }else warning='暂缺今日快照'
    }
    const date=raw.at(-1).d,fund=/^[15]/.test(code)
    const record=(await this.store.json('events'))[code]
    const {rows,scale}=dailyBars(raw,basis,record?.events,fund?3:2)
    const anchor=basis==='qfq'?date:basis==='hfq'?raw[0].d:null
    const actionIssue=fund?'场内基金仅标记参考价变化':!record?.complete||date>meta.end?'超出已核记录的日期仅标参考价变化':''
    return {rows:aggregate(rows,period),date,source,basis,anchor,scale,warning,actionIssue}
  }
  async tape(query,received=china()){
    const code=symbol(query.get('code')),period=query.get('period'),basis=query.get('basis')||'raw'
    if(!['raw','qfq','hfq'].includes(basis))throw Error('复权方式无效')
    const common={period,code,received}
    if(['day','week','month'].includes(period)){
      return {...common,...await this.chart(code.slice(2),period,basis,received)}
    }
    if(!['line','m1','m5','m15','m30','m60'].includes(period))throw Error('周期无效')
    const line=period==='line'
    const blob=JSON.parse(await this.feed(line?'line':'minute',line?code:code+','+period))
    const data=blob?.data?.[code]
    if(blob.code!==0||!data)throw Error('数据源暂无该标的')
    const divisor=detail(code,data.qt?.[code]).volume_divisor
    const series=line?minutes(data.data,divisor):candles(data[period],divisor)
    return {...common,...series,basis:'raw',source:line?'web.ifzq.gtimg.cn':'ifzq.gtimg.cn'}
  }
}
export const previousDate=d=>step(d,-1)
