import {DataStore,round} from './market.js'
import {china,quotes,symbol} from './quotes.js'
import {History} from './tape.js'
import {evaluate} from './preview.js'
import {analyze,compare,models,scan,validate} from './portfolio.js'

export async function readPack(name,binary){
  if(!/^(?:[a-z0-9]+\.json|bars\d+\.dat)$/.test(name))throw Error('未知历史文件')
  const res=await fetch(new URL('../../pack/'+name,import.meta.url))
  if(!res.ok)throw Error('内置行情读取失败')
  return binary?res.arrayBuffer():res.json()
}
async function readFeed(kind,token){
  const abort=new AbortController()
  const timer=setTimeout(()=>abort.abort(),10500)
  try{
    const r=await fetch('/feed/'+kind+'/'+token,{cache:'no-store',signal:abort.signal,credentials:'omit'})
    if(!r.ok)throw Error('数据源异常')
    return new TextDecoder(['quotes','daily'].includes(kind)?'gb18030':'utf-8').decode(await r.arrayBuffer())
  }catch{throw Error('网络或行情源暂不可用，请稍后重试')}
  finally{clearTimeout(timer)}
}

async function fallback(store,meta,query){
  const books=[],issues={}
  const codes=(query.get('codes')||'').split(',').map(symbol)
  if(codes.length>12)throw Error('最多查看 12 只股票')
  for(const code of codes){
    const k=code.slice(2),b=(await store.raw(k)).at(-1)
    if(!b){issues[code]='无内置收盘数据';continue}
    books.push({code,name:meta.symbols[k],last:b.c,prev:b.ref,high:b.h,low:b.l,open:b.o,
      volume:b.v,amount:round(b.amount*10000),turnover:b.turn,average:b.v?b.amount*100/b.v:null,
      bids:Array(5).fill(null),asks:Array(5).fill(null),quote_at:b.d+'T15:00:00+08:00',offline:true,
      flags:['内置收盘价 · 无盘口'],amplitude:b.ref?(b.h-b.l)/b.ref*100:null})
  }
  if(!books.length)throw Error('未取得报价，且该组没有内置日线')
  const ix=(await store.raw('hs300')).at(-1)
  const indices=query.get('indices')==='1'&&ix?[{name:'沪深 300 · 收盘',last:ix.c,prev:ix.ref,code:'sh000300',
    quote_at:ix.d+'T15:00:00+08:00',delayed:false}]:[]
  return {offline:true,books,indices,issues,received:china(),trading:false,session:'离线',source:'历史包'}
}

export async function compute(store,kind,payload){
  const panel=await store.panel()
  if(kind==='scan')return scan(panel,payload.settings,payload.day)
  if(kind==='run')return analyze(panel,payload)
  if(kind==='models')return models(panel,payload)
  if(kind==='compare')return compare(panel,payload)
  throw Error('无效的计算类型')
}

// One lazy worker per foreground session. Browsers lacking module workers use the same local engine.
export class Engine{
  constructor(store){
    this.store=store;this.waiting=new Map();this.seq=0
    this.local=typeof Worker==='undefined'
  }
  reset(){
    if(this.waiting.size)return
    this.worker?.terminate()
    this.worker=null
    this.store.release()
  }
  start(){
    const worker=this.worker=new Worker(new URL('./compute.js',import.meta.url),{type:'module'})
    worker.onmessage=({data:{id,result,error}})=>{
      const task=this.waiting.get(id)
      if(!task)return
      this.waiting.delete(id)
      if(error)task.reject(Error(error))
      else task.resolve(result)
    }
    worker.onerror=()=>{
      this.local=true
      const pending=[...this.waiting.values()]
      this.waiting.clear()
      this.reset()
      for(const t of pending)compute(this.store,t.kind,t.payload).then(t.resolve,t.reject)
    }
  }
  async send(kind,payload){
    if(!this.worker&&!this.local){
      try{this.start()}catch{this.local=true}
    }
    if(this.local)return compute(this.store,kind,payload)
    const id=++this.seq
    return new Promise((resolve,reject)=>{
      this.waiting.set(id,{kind,payload,resolve,reject})
      this.worker.postMessage({id,kind,payload})
    })
  }
}

export class Client{
  constructor(read=readPack,feed=readFeed){
    this.feed=feed
    this.store=new DataStore(read)
    this.history=new History(this.store,feed)
    this.engine=new Engine(this.store)
  }
  async api(path,payload,signal){
    const [topic,params]=path.split('?'),q=new URLSearchParams(params)
    const meta=await this.store.meta()
    if(signal?.aborted)throw new DOMException('已切换','AbortError')
    switch(topic){
      case 'info':return meta
      case 'pool':case 'evidence':return this.store.json(topic)
      case 'stock':return this.store.stock(q.get('code'))
      case 'actions':{
        const rec=(await this.store.json('events'))[q.get('code')]
        if(!rec)throw Error('没有该证券的内置分红明细')
        return rec
      }
      case 'quotes':{
        let packet
        try{packet=await quotes(meta,this.feed,q)}
        catch(e){
          const ids=(q.get('codes')||'').split(',').map(symbol)
          if(!ids.some(k=>this.history.books.has(k)&&!this.history.books.get(k).offline)){
            packet=await fallback(this.store,meta,q)
          }else throw e
        }
        this.history.books=new Map(packet.books.map(b=>[b.code,b]))
        return packet
      }
      case 'tape':return this.history.tape(q)
      case 'indicator':return evaluate(this.history,payload)
      case 'validate':return validate(meta,payload)
      case 'scan':case 'models':case 'run':case 'compare':{
        const res=await this.engine.send(topic,payload)
        if(signal?.aborted)throw new DOMException('已切换','AbortError')
        return res
      }
      default:throw Error('手机端暂不支持此操作')
    }
  }
}
