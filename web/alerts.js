// Rules and their last hit are browser-local. No timer runs outside the visible quote board.
import {api} from './ui.js'
import {valid,symbol,quoteBatches} from './watchlist.js'
import {acceptQuote,recordPacket,usableTick,quoteIssue} from './quoteclock.js'

export const alertKey='gl.alerts.v1'
export const conditions={above:'价格达到',below:'价格跌至',gain:'涨幅达到',loss:'跌幅达到',crossUp:'向上穿过',crossDown:'向下穿过'}
export const averages=[5,10,20,60]
export const crossing=kind=>kind==='crossUp'||kind==='crossDown'
export const relative=kind=>kind==='gain'||kind==='loss'
export const ruleKey=r=>r.code+'/'+r.kind+'/'+r.value
const positive=p=>Number.isFinite(p)&&p>0
export function validRule(r){
  return valid(r?.code)&&typeof r.kind==='string'&&Object.hasOwn(conditions,r.kind)&&typeof r.enabled==='boolean'&&
    positive(r.value)&&(!crossing(r.kind)||averages.includes(r.value))&&
    (r.kind!=='loss'||r.value<=100)&&typeof r.name==='string'&&r.name.length<=64&&
    (!r.since||typeof r.since==='string'&&Number.isFinite(Date.parse(r.since)))&&
    (!r.hit||!r.enabled&&positive(r.hit.price)&&typeof r.hit.at==='string'&&Number.isFinite(Date.parse(r.hit.at)))
}
export function readRules(raw){
  try{
    const rows=JSON.parse(raw||'[]')
    if(!Array.isArray(rows))return []
    return [...new Map(rows.filter(validRule).map(r=>[ruleKey(r),r])).values()]
  }catch{return []}
}

// The continuous series is rebased to the quote's ex-right reference. Today's live price
// counts exactly once. A missing preceding session, insufficient samples or warning blocks the rule.
export function averagesFor(code,day,data){
  if(data?.code!==code||data.nextSession!==day||data.warning||!Array.isArray(data.rows))return null
  const rows=data.rows.slice(1-averages.at(-1))
  if(!rows.length||rows.some((r,i)=>!Array.isArray(r)||!positive(r[1])||
    typeof r[0]!=='string'||r[0]>=day||i&&r[0]<=rows[i-1][0]))return null
  const anchor=rows.at(-1)[1],sums={}
  for(const n of averages)if(rows.length>=n-1){
    sums[n]=rows.slice(1-n).reduce((acc,row)=>acc+row[1]/anchor,0)
  }
  return {day,sums}
}

const sampleOf=b=>({t:Date.parse(b.quote_at),ref:b.prev,price:b.last})
export function inspectTick(rule,book,prior,base,now=performance.now()){
  if(!rule.enabled||book?.code!==symbol(rule.code)||!usableTick(book,now))return null
  const {kind,value}=rule,at=book.quote_at,t=Date.parse(at)
  if(rule.since&&t<=Date.parse(rule.since)||prior&&t<=prior.t)return null
  let hit=false,level=value
  if(crossing(kind)){
    if(!positive(book.prev)||base?.day!==at.slice(0,10)||!positive(base.sums?.[value]))return null
    const mean=price=>(base.sums[value]*book.prev+price)/value
    level=mean(book.last)
    if(prior&&t-prior.t<=65000&&prior.ref===book.prev){
      const before=Math.round((prior.price-mean(prior.price))*1e8),after=Math.round((book.last-level)*1e8)
      hit=kind==='crossUp'?before<=0&&after>0:before>=0&&after<0
    }
  }else if(relative(kind)){
    if(!positive(book.prev))return null
    level=100*(book.last/book.prev-1)
    hit=kind==='gain'?level+1e-9>=value:level-1e-9<=-value
  }else hit=kind==='above'?book.last>=value:book.last<=value
  return {hit,sample:sampleOf(book),at,price:book.last,level}
}

export class AlertDesk extends EventTarget{
  constructor(request=api){
    super()
    this.request=request
    this.rules=[]
    this.ticks=new Map()
    this.seen=new Map()
    this.bases=new Map()
    this.failures=new Map()
  }
  setup(context,store){
    this.context=context
    try{
      this.store=store||localStorage
      this.reload()
    }catch{this.temporary=true}
  }
  reload(){
    if(this.temporary)return
    try{
      const raw=this.store.getItem(alertKey)
      if(raw===this.raw)return
      this.raw=raw
      this.rules=readRules(raw)
      this.ticks.clear()
      this.changed()
    }catch{this.temporary=true}
  }
  changed(){
    const active=this.rules.filter(r=>r.enabled)
    const codes=new Set(active.map(r=>r.code)),keys=new Set(active.map(ruleKey))
    for(const k of this.ticks.keys())if(!keys.has(k))this.ticks.delete(k)
    for(const k of this.seen.keys())if(!codes.has(k))this.seen.delete(k)
    for(const [code,base] of this.bases)if(!active.some(r=>r.code===code&&crossing(r.kind))){
      base.task?.abort()
      this.bases.delete(code)
    }
    for(const k of this.failures.keys())if(!codes.has(k))this.failures.delete(k)
    this.sync()
    this.dispatchEvent(new Event('change'))
  }
  save(){
    this.raw=JSON.stringify(this.rules)
    try{this.store.setItem(alertKey,this.raw);this.temporary=false}catch{this.temporary=true}
    this.changed()
  }
  armed(code){return this.rules.some(r=>r.enabled&&r.code===code)}
  current(code){return this.context?.book(code)||this.seen.get(code)}
  arm(rule){
    const code=rule.code,b=this.current(code),key=ruleKey(rule)
    const fresh=b?.code===symbol(code)&&!this.failures.has(code)&&usableTick(b)
    rule.enabled=true
    rule.since=fresh?b.quote_at:rule.hit?.at
    rule.hit=null
    this.ticks.delete(key)
    // A fresh quote visible when arming can be the first side of a cross. Keep its
    // raw price while history is loading. Never reuse it after a pause or a gap.
    if(fresh&&this.enabled()&&crossing(rule.kind)&&positive(b.prev)){
      this.ticks.set(key,sampleOf(b))
      this.history(code,b.quote_at.slice(0,10))
    }
  }
  add(rule){
    if(!validRule(rule))throw Error('请填写有效的提醒条件')
    this.reload()
    const id=ruleKey(rule)
    if(this.rules.some(r=>ruleKey(r)===id&&r.enabled))throw Error('这条提醒已开启')
    const next={...rule,hit:this.rules.find(r=>ruleKey(r)===id)?.hit}
    this.rules=[next,...this.rules.filter(r=>ruleKey(r)!==id)]
    this.arm(next)
    this.save()
  }
  change(id,action){
    this.reload()
    const r=this.rules.find(r=>ruleKey(r)===id)
    if(!r)return
    if(action==='delete')this.rules=this.rules.filter(q=>q!==r)
    else if(action==='on')this.arm(r)
    else if(action==='off'){r.enabled=false;r.hit=null}
    else return
    this.save()
  }
  enabled(){return !!this.context?.enabled()}
  state(r){
    if(r.hit)return '已触发'
    if(!r.enabled)return '已停用'
    if(!this.enabled())return '等待看板刷新'
    const b=this.current(r.code)
    if(this.failures.has(r.code))return '报价暂缺'
    if(!b)return '等待报价'
    if(!b.trading||b.offline)return '等待开市'
    if(!usableTick(b))return quoteIssue(b)||'报价待核'
    if(crossing(r.kind)){
      const base=this.bases.get(r.code)
      if(!base||base.task)return '核对日线'
      if(!base.sums?.[r.value])return '日线待补'
      if(!this.ticks.has(ruleKey(r)))return '等待下一笔'
    }
    return '监测中'
  }
  async history(code,day){
    const previous=this.bases.get(code)
    if(previous?.day===day&&(previous.task||previous.due>Date.now()))return
    previous?.task?.abort()
    const task=new AbortController()
    const item={day,task}
    this.bases.set(code,item)
    let ready
    try{
      ready=averagesFor(code,day,await this.request('closes?code='+code,undefined,task.signal))
    }catch{} // No raw-price fallback when the adjustment or trading day is uncertain.
    if(task.signal.aborted||this.bases.get(code)!==item)return
    this.bases.set(code,{day,sums:ready?.sums,due:ready?Infinity:Date.now()+300000})
    const b=this.current(code)
    if(b&&ready&&!this.failures.has(code))this.observe([b])
    this.dispatchEvent(new Event('status'))
  }
  missing(codes){
    const set=new Set(codes)
    for(const r of this.rules)if(r.enabled&&set.has(r.code)){
      this.failures.set(r.code,true)
      this.ticks.delete(ruleKey(r))
    }
    this.dispatchEvent(new Event('status'))
  }
  observe(books,issues={}){
    if(!this.enabled()||!this.rules.length)return
    this.reload()
    if(Object.keys(issues).length)this.missing(Object.keys(issues).map(s=>s.slice(2)))
    const input=new Map(books.map(b=>[b.code,b])),hits=[]
    for(const r of this.rules){
      if(!r.enabled)continue
      const incoming=input.get(symbol(r.code))
      if(!incoming)continue
      this.failures.delete(r.code)
      const id=ruleKey(r),b=acceptQuote(incoming,this.seen.get(r.code))
      this.seen.set(r.code,b)
      if(!usableTick(b)){this.ticks.delete(id);continue}
      if(crossing(r.kind))this.history(r.code,b.quote_at.slice(0,10))
      const result=inspectTick(r,b,this.ticks.get(id),this.bases.get(r.code))
      if(!result)continue
      this.ticks.set(id,result.sample)
      if(result.hit){
        r.enabled=false
        r.hit={at:result.at,price:result.price,level:result.level}
        hits.push(r)
      }
    }
    if(hits.length){this.save();this.context.hit(hits)}
    else this.dispatchEvent(new Event('status'))
  }

  // Reuse every symbol already covered by the board. Only armed symbols outside it
  // need an extra batched request, with the same pause and session timing.
  sync(){
    const on=this.enabled()
    if(!on){
      this.ticks.clear()
      for(const [code,item] of this.bases)if(item.task){
        item.task.abort()
        this.bases.delete(code)
      }
    }
    const covered=new Set(on?this.context.watch():[])
    const other=on?[...new Set(this.rules.filter(r=>r.enabled&&!covered.has(r.code)).map(r=>r.code))]:[]
    const key=other.length?other.join(',')+'/'+this.context.delay():''
    if(this.key===key)return
    this.key=key
    clearTimeout(this.timer)
    this.task?.abort()
    if(!key)return
    const task=this.task=new AbortController()
    const active=()=>!task.signal.aborted&&this.enabled()
    const request=async path=>recordPacket(await this.request(path,undefined,task.signal))
    const update=async()=>{
      if(!active())return
      const start=performance.now()
      let p
      try{
        p=await quoteBatches(other,request,active,[])
        if(active()&&p)this.observe(p.books,p.issues)
      }catch{if(active())this.missing(other)}
      if(active()){
        const delay=this.context.schedule(p,this.context.delay(),performance.now()-start,!p)
        this.timer=setTimeout(update,delay)
      }
    }
    update()
  }
}

export const alerts=new AlertDesk()
