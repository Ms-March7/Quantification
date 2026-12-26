import {round} from './market.js'

export function symbol(k){
  if(/^[56]\d{5}$/.test(k))return 'sh'+k
  if(/^[013]\d{5}$/.test(k))return 'sz'+k
  if(/^(?:sh[56]|sz[013])\d{5}$/.test(k))return k
  throw Error('仅支持六位沪深股票及常用场内基金代码')
}
export const china=(ms=Date.now())=>new Date(ms+28800000).toISOString().slice(0,19)+'+08:00'
export function session(meta,iso){
  const date=iso.slice(0,10),y=date.slice(0,4),holidays=meta.holidays[y]
  const dow=new Date(date).getUTCDay(),md=+date.slice(5).replace('-','')
  if(!dow||dow>=6||holidays?.some(([a,b])=>md>=a&&md<=b))return '休市日'
  const hm=iso.slice(11,16)
  if((hm>='09:30'&&hm<'11:30')||(hm>='13:00'&&hm<'14:57'))return holidays?'常规连续竞价时段':'常规时段·节假日未核'
  return '非连续竞价时段'
}
export function isoDate(val){
  const s=String(val)
  if(!/^\d{8}$/.test(s))throw Error('来源日期无效')
  const day=s.slice(0,4)+'-'+s.slice(4,6)+'-'+s.slice(6)
  if(!Number.isFinite(+new Date(day))||new Date(day).toISOString().slice(0,10)!==day)throw Error('来源日期无效')
  return day
}
function time(s){
  if(!/^\d{14}$/.test(s)||+s.slice(8,10)>23||+s.slice(10,12)>59||+s.slice(12)>59)throw Error('来源时间无效')
  return isoDate(s.slice(0,8))+'T'+s.slice(8,10)+':'+s.slice(10,12)+':'+s.slice(12)+'+08:00'
}
export function price(x){
  if(x==null||String(x).trim()===''||!Number.isFinite(+x)||+x<0)throw Error('价格或数量异常')
  return +x
}
function levels(f,i){
  return Array.from({length:5},(_,j)=>{
    const p=price(f[i+2*j]),n=price(f[i+2*j+1])
    if(!Number.isInteger(n)||(!p&&n))throw Error('盘口量价不匹配')
    return p?[p,n]:null
  })
}
export function detail(code,f=[]){
  const at=i=>{try{return price(f[i])}catch{return null}}
  const volume=at(36)??at(6),wan=at(57)??at(37),average=at(51)
  let amount=wan==null?null:round(wan*1e4)
  const exact=f[35]?.split('/')?.[2]
  if(exact&&+exact>=0&&Number.isFinite(+exact)&&(amount==null||Math.abs(+exact-amount)<=10000))amount=+exact
  const ratio=volume&&average&&amount?amount/(volume*average):0
  const unit=ratio>.8&&ratio<1.2?100:ratio>80&&ratio<120?1:/^sh68[89]/.test(code)?100:1
  const lots=v=>v==null?null:round(v/unit)
  return {volume:lots(volume),amount,amt_unit:'元',volume_divisor:unit,volume_unit:'手',
    turnover:at(38),amplitude:at(43),upper:at(47),lower:at(48),ratio:at(49),average,
    outer:lots(at(7)),inner:lots(at(8)),market_cap:at(45),float_cap:at(44)}
}

export function parseQuotes(raw,meta,requested,withIndex,ms=Date.now()){
  const entries=new Map(),bad=new Set()
  const received=china(ms),market=session(meta,received),trading=market.startsWith('常规')
  for(const row of raw.split(/\r?\n/)){
    const parsed=/^v_((?:sz|sh)\d{6})="([^"]*)";?$/.exec(row.trim())
    if(!parsed)continue
    const code=parsed[1],f=parsed[2].split('~')
    if(f[2]!==code.slice(2)||entries.has(code)){bad.add(code);continue}
    entries.set(code,f)
  }
  const decode=(code,index)=>{
    const f=entries.get(code)
    if(!f||bad.has(code)||f.length<31)throw Error('未取得有效记录')
    const quote_at=time(f[30]),age_s=round((ms-Date.parse(quote_at))/1000)
    const last=price(f[3]),prev=price(f[4]),name=f[1]
    const key={code,name,last,prev,quote_at}
    if(index){
      if(!last||!prev)throw Error('无有效指数')
      return {...key,delayed:age_s< -2||trading&&age_s>15}
    }
    if(f.length<35)throw Error('报价字段不足')
    const bids=levels(f,9),asks=levels(f,19),flags=[]
    if(!trading)flags.push(market+'·仅快照')
    else if(!meta.holidays[received.slice(0,4)])flags.push('节假日未核')
    if(quote_at.slice(0,10)!==received.slice(0,10))flags.push('非当日')
    if(age_s< -2)flags.push('来源时钟超前')
    if(trading&&age_s>15)flags.push('来源时间滞后超过15秒')
    if(last<=0)flags.push('无有效最新价')
    if([...bids,...asks].includes(null))flags.push('盘口不足五档')
    for(const [side,sign] of [[bids,-1],[asks,1]]){
      const ps=side.filter(Boolean)
      if(ps.some((v,i)=>i&&(v[0]-ps[i-1][0])*sign<=0))flags.push('档位次序异常')
    }
    if(bids[0]&&asks[0]&&bids[0][0]>=asks[0][0])flags.push('买卖价交叉或相等')
    return {...key,bids,asks,open:price(f[5]||0),high:price(f[33]||0),low:price(f[34]||0),
      age_s,flags,...detail(code,f)}
  }
  const books=[],issues={},indices=[]
  for(const code of requested){
    try{books.push(decode(code,false))}catch(e){issues[code]=e.message}
  }
  if(withIndex)for(const code of meta.indices){
    try{indices.push(decode(code,true))}catch{}
  }
  if(!books.length)throw Error('该批报价未返回有效记录')
  return {books,issues,indices,received,session:market,trading,source:'qt.gtimg.cn'}
}

export async function quotes(meta,feed,query){
  const codes=[...new Set((query.get('codes')||'').split(',').map(symbol))]
  const indices=query.get('indices')==='1'
  if(codes.length>12)throw Error('最多同时查看 12 只股票')
  const requested=indices?[...new Set([...codes,...meta.indices])]:codes
  const start=Date.now()
  const text=await feed('quotes',requested.join(','))
  const packet=parseQuotes(text,meta,codes,indices)
  packet.http_ms=Date.now()-start
  return packet
}
