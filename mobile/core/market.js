// GL1 columns match research/codec.py. The last four columns are G and S masks, not trades.
const signed=x=>(x>>>1)^-(x&1)
const dateCache=new Map()
const ordinal=n=>{
  if(!dateCache.has(n))dateCache.set(n,new Date((n-719163)*86400000).toISOString().slice(0,10))
  return dateCache.get(n)
}
// Python's round uses ties-to-even. A binary float can be an exact decimal
// halfway value only when |x| * 2^(d+1) is an odd integer (for example 1.125).
export function round(v,d=2){
  const twice=Math.abs(v)*2**(d+1)
  if(Number.isSafeInteger(twice)&&twice%4===1){
    const factor=10**d
    return Math.trunc(v*factor)/factor
  }
  return Number(v.toFixed(d))
}
export const refPrice=(prev,bar)=>prev?prev.c/bar.ref:1
export function rawBars(data,offset,n){
  if(n<1||!Number.isSafeInteger(n)||offset<0||offset+n*44>data.byteLength)throw Error('历史记录长度错误')
  const u=new Uint8Array(data,offset,n*44)
  const rows=[]
  let last=0,date=0
  const get=(i,k)=>u[i+n*k]+u[i+n*(k+1)]*256+u[i+n*(k+2)]*65536+u[i+n*(k+3)]*16777216
  for(let i=0;i<n;i++){
    date+=get(i,0)
    const ref=last+signed(get(i,20)),o=ref+signed(get(i,4)),c=o+signed(get(i,8))
    const h=Math.max(o,c)+get(i,12),l=Math.min(o,c)-get(i,16)
    const v=get(i,24),amt=get(i,28)+get(i,32)*4294967296,turn=get(i,36)|0
    const mask=get(i,40)
    if(!Number.isSafeInteger(amt)||ref<=0||l<=0||h<l)throw Error('无法解析历史价格')
    rows.push({d:ordinal(date),o:o/100,c:c/100,h:h/100,l:l/100,ref:ref/100,v,amount:amt/100,
      turn:turn===-1?null:turn/100,g:mask&65535,s:mask>>>16})
    last=c
  }
  return rows
}
export function measures(b){
  const {c,o,h,l,ref,v,amount}=b
  const body=c/o-1,top=h/Math.max(o,c)-1,bottom=Math.min(o,c)/l-1
  const activity=round(120*Math.max(bottom+top,c/ref-1,body+Math.max(bottom,top),o/ref-1),8)
  const span=Math.max(h,ref)-Math.min(l,ref)
  const mid=Math.min(h,Math.max(l,v?amount*100/v:c))
  const pressure=span<1e-9?0:round(100*(.55*(c-ref)+.35*(c-o)+.20*(c-mid))/(1.1*span),8)
  return {activity,pressure,clv:h>l?round(100*(2*c-h-l)/(h-l),8):0,change:100*(c/ref-1)}
}
export function signal(b,bit){return b.g&bit?'G':b.s&bit?'S':''}
export function replay(code,rows,meta,distribution){
  const keys=['d','o','c','h','l','ref','volume','amount','turn','factor','ma5','ma10','basis',
    'weighted','activity','pressure','clv','change','relative',...meta.maskOrder]
  let factor=1
  const close=[]
  const mean=n=>close.length<n?0:close.slice(-n).reduce((a,b)=>a+b,0)/n/factor
  const bars=rows.map((b,i)=>{
    factor*=refPrice(rows[i-1],b)
    close.push(b.c*factor)
    const basis=i<26?0:(mean(3)+mean(7)+mean(13)+mean(27))/4
    const v=i<5?0:rows.slice(i-5,i).reduce((sum,r)=>sum+r.v,0)
    const {pressure,activity,clv,change}=measures(b)
    return [b.d,b.o,b.c,b.h,b.l,b.ref,b.v,b.amount,b.turn,round(factor,10),round(mean(5),6),round(mean(10),6),
      round(basis,6),round((b.h+b.l+2*b.o+6*b.c)*.1,6),round(activity,6),round(pressure,4),
      round(clv,4),round(change,5),round(v?5*b.v/v:0,4),...meta.maskOrder.map((_,j)=>signal(b,1<<j))]
  })
  return {code,name:meta.symbols[code],keys,bars,...distribution}
}
export class DataStore{
  constructor(read){
    this.read=read
    this.files=new Map()
    this.cache=new Map()
  }
  json(name){
    if(!this.cache.has(name))this.cache.set(name,this.read(name+'.json',false).catch(e=>{this.cache.delete(name);throw e}))
    return this.cache.get(name)
  }
  async meta(){
    const info=await this.json('info')
    if(info.format!=='GL1+GS4'||info.maskOrder.length>16||info.version!==1)throw Error('请使用匹配的历史数据包')
    return info
  }
  async raw(code){
    const meta=await this.meta()
    if(!Object.hasOwn(meta.files,code))return []
    const [name,offset,n]=meta.files[code]
    if(!this.files.has(name)){
      if(this.files.size>=2)this.files.delete(this.files.keys().next().value)
      this.files.set(name,this.read(name,true).catch(e=>{this.files.delete(name);throw e}))
    }
    return rawBars(await this.files.get(name),offset,n)
  }
  async stock(code){
    const meta=await this.meta(),rows=await this.raw(code)
    if(code==='hs300'||!rows.length)throw Error('该股票不在离线复盘范围内')
    return replay(code,rows,meta,(await this.json('events'))[code])
  }
  async panel(){
    this.pending??=this.loadPanel().catch(e=>{this.pending=null;throw e})
    return this.pending
  }
  release(){
    this.pending=null
    this.files.clear()
    for(const k of ['momentum','lowvol','high52'])this.cache.delete(k)
  }
  async loadPanel(){
    const meta=await this.meta()
    const bench=new Map((await this.raw('hs300')).map(r=>[r.d,r.c]))
    const days=[...bench.keys()].filter(d=>d>=meta.start&&d<=meta.end)
    const stocks=new Map(),signals={}
    for(const name of meta.maskOrder)signals[name]=new Map(days.map(d=>[d,[]]))
    for(const code of Object.keys(meta.universe).sort()){
      const rows=await this.raw(code),pool=new Map()
      let factor=1
      for(let i=0;i<rows.length;i++){
        const r=rows[i]
        const adjust=refPrice(rows[i-1],r)
        factor*=adjust
        if(r.d<meta.start||r.d>meta.end)continue
        const b={code,d:r.d,c:r.c,o:r.o,ref:r.ref,v:r.v,amount:r.amount,g:r.g,s:r.s,adjust,factor,...measures(r)}
        pool.set(r.d,b)
        if(b.g)for(let j=0;j<meta.maskOrder.length;j++){
          if(b.g&(1<<j))signals[meta.maskOrder[j]].get(r.d).push(b)
        }
      }
      stocks.set(code,pool)
    }
    for(const group of Object.values(signals))for(const list of group.values()){
      list.sort((a,b)=>b.amount-a.amount||a.code.localeCompare(b.code))
    }
    return {meta,bench,days,signals,stocks,ranking:k=>this.json(k)}
  }
}
