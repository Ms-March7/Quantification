import {api,esc,tone} from './ui.js'
import {symbol} from './watchlist.js'
import {quoteIssue,usableTick} from './quoteclock.js'

// Time on the x axis excludes the lunch break. Missing minutes are never filled with a made-up price.
export function minuteSlot(time,hk){
  if(!/^\d{2}:\d{2}$/.test(time))return -1
  const hours=Number(time.slice(0,2)),minutes=Number(time.slice(3))
  if(minutes>59)return -1
  const t=hours*60+minutes,mid=hk?720:690
  if(t>=570&&t<=mid)return t-570
  return t>=780&&t<=(hk?960:900)?mid-570+1+t-780:-1
}

export function minuteSeries(day,hk){
  return {day,hk,points:new Map(),end:-1,version:0,due:0}
}
function setPoint(s,time,price,replace){
  const i=minuteSlot(time,s.hk)
  if(i<0||!Number.isFinite(price)||price<=0)return
  if(!replace&&s.points.has(i)||s.points.get(i)?.price===price)return
  s.points.set(i,{time,price})
  s.end=Math.max(s.end,i)
  s.version++
}
export function seedMinutes(s,tape){
  if(tape?.period!=='line'||s.day!==tape.date||!Array.isArray(tape.rows))return false
  for(const r of tape.rows)setPoint(s,r.time,r.c,false)
  return s.points.size>1
}
export function addTick(s,b){
  if(!usableTick(b)||b.quote_at.slice(0,10)!==s.day)return
  const time=b.quote_at.slice(11,16)
  if(minuteSlot(time,s.hk)>=s.end)setPoint(s,time,b.last,true)
}

export function sparkHTML(s,prev){
  if(s.points.size<2)return ''
  const points=[...s.points].sort(([a],[b])=>a-b)
  const [a,first]=points[0],[z,last]=points.at(-1)
  const base=prev>0&&Number.isFinite(prev)?prev:null
  let low=base??first.price,high=low
  for(const [,p] of points){low=Math.min(low,p.price);high=Math.max(high,p.price)}
  const x=i=>+(2+(i-a)*96/(z-a)).toFixed(1)
  const y=p=>high===low?16:+(28-(p-low)*24/(high-low)).toFixed(1)
  const baseline=base?`<path d="M1 ${y(base)}H99" class="mini-ref"/>`:''
  const gap=points.some(([i],j)=>j&&i-points[j-1][0]>3)
  const path=points.map(([i,p],j)=>(!j||i-points[j-1][0]>3?'M':'L')+x(i)+' '+y(p.price)).join('')
  if(!path.includes('L'))return ''
  const note=s.day+' · '+first.time+' 至 '+last.time+' · '+s.points.size+' 个分时点'+
    (base?' · 虚线为昨收参考价 '+base:'')+(gap?' · 部分时段缺报':'')
  const cls=base?tone(last.price-base):''
  return `<svg viewBox="0 0 100 32" class="mini-line ${cls}" role="img" aria-label="${esc(note)}">
    <title>${esc(note)}</title>${baseline}
    ${gap?'':`<path d="${path}V31H2Z" class="mini-area"/>`}
    <path d="${path}" class="mini-trace"/><circle cx="98" cy="${y(last.price)}" r="1.8"/></svg>`
}

// Only intersecting cells may request history. The shared quote loop keeps the current minute updated.
export class MinuteView {
  constructor(read=api){
    this.read=read
    this.cache=new Map()
    this.loading=new Map()
    this.cells=new Set()
    this.visible=new Set()
  }
  entry(code,day){
    let s=this.cache.get(code)
    if(s?.day!==day)s=minuteSeries(day,code.length===5)
    this.cache.delete(code)
    this.cache.set(code,s)
    if(this.cache.size>96)this.cache.delete(this.cache.keys().next().value)
    return s
  }
  seed(code,tape){
    if(tape?.code!==symbol(code)||!tape.date)return
    const s=this.entry(code,tape.date)
    if(seedMinutes(s,tape))s.due=Date.now()+300000
  }
  clear(){
    this.observer?.disconnect()
    this.observer=null
    this.visible.clear();this.cells.clear()
    clearTimeout(this.timer)
    for(const signal of this.loading.values())signal.abort()
    this.loading.clear()
    this.root=null
  }
  sync(root,books,auto){
    if(!root||typeof IntersectionObserver==='undefined')return this.clear()
    if(this.root!==root){
      this.clear()
      this.root=root
      this.observer=new IntersectionObserver(entries=>{
        if(this.root!==root)return
        for(const r of entries){
          if(r.isIntersecting&&r.intersectionRatio>0&&this.cells.has(r.target))this.visible.add(r.target)
          else this.visible.delete(r.target)
        }
        this.schedule()
      },{threshold:[0,.02]})
    }
    this.books=books;this.auto=auto
    const next=new Set(root.querySelectorAll('[data-spark]'))
    for(const cell of this.cells)if(!next.has(cell)){this.visible.delete(cell);this.observer.unobserve(cell)}
    for(const cell of next)if(!this.cells.has(cell))this.observer.observe(cell)
    this.cells=next
    this.schedule()
  }
  schedule(){
    clearTimeout(this.timer)
    if(!document.hidden&&this.visible.size)this.timer=setTimeout(()=>this.paint(),120)
  }
  paint(){
    if(!this.root?.isConnected||document.hidden)return
    for(const cell of this.visible){
      const code=cell.dataset.spark,b=this.books.get(code)
      if(!cell.isConnected)continue
      if(!b?.quote_at||b.offline||b.last<=0){
        if(cell._sig){cell.textContent='—';cell._sig=''}
        continue
      }
      const s=this.entry(code,b.quote_at.slice(0,10))
      const slot=minuteSlot(b.quote_at.slice(11,16),s.hk)
      if(b.trading&&s.end>=0&&slot-s.end>3&&s.due===Infinity)s.due=0
      if(s.trading!==undefined&&s.trading!==b.trading)s.due=0
      s.trading=b.trading
      addTick(s,b)
      const signature=[s.day,s.version,b.prev].join('/')
      if(cell._sig!==signature){
        cell.innerHTML=sparkHTML(s,b.prev)||'—'
        cell._sig=signature
      }
      cell.classList.toggle('is-old',!!quoteIssue(b))
      if(!this.auto||b.refreshFailed||s.due>Date.now()||this.loading.has(code)||this.loading.size>=2)continue
      this.load(code,s)
    }
  }
  async load(code,s){
    const task=new AbortController()
    this.loading.set(code,task)
    s.due=Date.now()+120000
    try{
      const data=await this.read('tape?period=line&code='+code,undefined,task.signal)
      if(!task.signal.aborted&&data?.code===symbol(code)&&seedMinutes(s,data))s.due=Infinity
    }catch{} // Missing intraday data leaves a dash until a retry or two genuine samples.
    finally{
      if(this.loading.get(code)===task){
        this.loading.delete(code)
        this.schedule()
      }
    }
  }
}
