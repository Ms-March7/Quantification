import {button,esc,icon,num,opts} from './ui.js'
import {queryCode} from './watchlist.js'
import {labels,metric,ordered} from './watchgrid.js'

export const scopes={all:'全部',main:'主板',gem:'创业板',focus:'观察'}
export const pageSize=48
const isCode=k=>/^[0-9]{5}$/.test(k)
const wait=ms=>new Promise(done=>setTimeout(done,ms))
const numeric=key=>key&&!['code','name'].includes(key)
const emptySort=()=>({order:'',asc:false})

// A directory can be loaded independently of any quote. Sorting by a price field
// takes a separate, bounded snapshot of every match. Only the visible page polls.
export class HKMarket{
  constructor(){
    this.codes=[];this.gem=new Set();this.names={};this.focus=[]
    this.scope='all';this.query='';this.page=1;this.sort=emptySort()
    this.rows=[];this.ranks=new Map();this.covered=new Set()
    this.date='';this.failure=false;this.pending=null;this.asof='';this.ticket=0
  }
  setFocus(list){
    this.focus=list.map(r=>r.code).filter(isCode)
    this.core=Object.fromEntries(list.map(r=>[r.code,r.name]))
    this.aliases=Object.fromEntries(list.filter(r=>r.aliases).map(r=>[r.code,r.aliases.split(' ')]))
  }
  install(data){
    const codes=Object.keys(data.names).filter(isCode).sort()
    if(!codes.length)throw Error('没有可用的港股名单')
    this.names=data.names;this.codes=codes;this.gem=new Set(data.gem||[])
    this.date=data.date;this.stale=Boolean(data.stale);this.failure=false
  }
  get ready(){return !!this.codes.length}
  get pages(){return Math.max(1,Math.ceil(this.rows.length/pageSize))}
  get from(){return (this.page-1)*pageSize}
  get ranked(){return numeric(this.sort.order)&&this.rows.length>pageSize}
  get filter(){return this.failure?'focus':this.scope}
  get pageCodes(){return this.rows.slice(this.from,this.from+pageSize)}
  get count(){return this.rows.length}
  get key(){return [this.filter,this.query,this.sort.order,this.sort.asc,this.page].join('/')}
  namesFor(k){
    const names=this.names[k]||[this.core?.[k]||k]
    return this.aliases?.[k]?[...names,...this.aliases[k]]:names
  }
  matches(){
    let codes=this.filter==='focus'?this.focus:this.codes
    if(this.filter==='main'||this.filter==='gem')codes=codes.filter(k=>this.gem.has(k)===(this.filter==='gem'))
    const q=queryCode(this.query.normalize('NFKC')).replace(/^(?:hk)?(\d{1,5})(?:\.hk)?$/,'$1')
    if(!q)return codes
    const full=/^[0-9]{1,5}$/.test(q)?q.padStart(5,'0'):''
    return codes.filter(k=>k===full||k.startsWith(q)||this.namesFor(k).some(n=>n.toLowerCase().includes(q)))
      .sort((a,b)=>Number(b===full)-Number(a===full))
  }
  show(scope,query='',page=1){
    this.cancel()
    this.scope=Object.hasOwn(scopes,scope)?scope:'all'
    this.query=query.slice(0,24);this.page=page
    this.arrange()
  }
  arrange(target){
    let codes=this.matches()
    if(target&&isCode(target)&&(!this.ready||Object.hasOwn(this.names,target))&&!codes.includes(target)){
      this.query='';this.scope='all';codes=this.matches()
      if(!this.ready&&!this.failure&&!codes.includes(target))codes=[target,...codes]
    }
    if(numeric(this.sort.order)&&codes.length>pageSize&&!codes.every(k=>this.covered.has(k)))this.sort=emptySort()
    this.rows=ordered(codes,this.ranks,this.sort,k=>this.namesFor(k)[0])
    if(target&&this.rows.includes(target))this.page=Math.floor(this.rows.indexOf(target)/pageSize)+1
    this.go(this.page)
  }
  go(n){this.page=Math.max(1,Math.min(this.pages,Number.isInteger(+n)?+n:1))}
  cancel(){this.ticket++;this.controller?.abort();this.controller=null;this.pending=null}
  clearSort(){this.cancel();this.sort=emptySort();this.page=1;this.arrange()}
  async applySort(next,request,paint,force=false,pause=wait){
    this.cancel()
    const key=next.order,codes=this.matches()
    const global=numeric(key)&&codes.length>pageSize
    if(global&&['upper','lower','pe_dynamic','spread','imbalance','order_diff','outer','inner'].includes(key))throw Error('港股暂无该指标，试试滚动 PE 或成交额')
    const includePB=key==='pb'
    if(global&&(force||(includePB&&!this.pbChecked)||Date.now()-this.fetched>90000||!codes.every(k=>this.covered.has(k)))){
      const ticket=this.ticket
      const controller=this.controller=new AbortController()
      const ranks=new Map(),covered=new Set()
      let newest='',oldest=''
      this.pending={key,n:0,total:codes.length}
      // Overlap an optional valuation lookup with the next request. The service
      // serializes primary feed reads. Do not start more than two requests at once.
      let cursor=0
      const worker=async()=>{
        while(cursor<codes.length&&!controller.signal.aborted){
          const page=codes.slice(cursor,cursor+64)
          cursor+=64
          const res=await request('hk-rank?codes='+page.join(',')+(force?'&refresh=1':'')+(includePB?'&pb=1':''),undefined,controller.signal)
          if(ticket!==this.ticket||controller.signal.aborted)return
          if(!Array.isArray(res?.books)||!res.received)throw Error('缺少排序快照')
          if(!oldest||res.received<oldest)oldest=res.received
          if(res.received>newest)newest=res.received
          for(const r of res.books){
            const k=r.code?.slice(2)
            if(r.code==='hk'+k&&page.includes(k)&&r.last>0)ranks.set(k,r)
          }
          page.forEach(k=>covered.add(k))
          this.pending.n=covered.size
          paint()
          if(cursor<codes.length)await pause(250)
        }
      }
      try{
        paint()
        await Promise.all([worker(),worker()])
        if(ticket!==this.ticket)return false
        if(!ranks.size)throw Error('本次没有有效报价')
        this.ranks=ranks;this.covered=covered;this.pbChecked=includePB;this.fetched=Date.now()
        const a=oldest.slice(11,19),b=newest.slice(11,19)
        this.asof=a===b?a:a+'–'+b
      }catch(e){
        controller.abort()
        if(ticket!==this.ticket)return false
        throw Error('未完成全范围排序，保留原顺序 · '+e.message)
      }finally{
        if(ticket===this.ticket){this.pending=null;this.controller=null;paint()}
      }
    }
    this.sort={order:key,asc:next.asc}
    this.page=1;this.arrange()
    return true
  }
  coverage(){
    return this.rows.reduce((n,k)=>n+Number(metric(this.ranks.get(k),this.sort.order)!=null),0)
  }
}

export function marketHeading(m){
  const size=m.failure?'仅观察 '+num(m.count,0)+' 只':m.ready?num(m.count,0)+' 只':'读取中'
  const tabs=Object.entries(scopes).map(([key,label])=>{
    const selected=m.filter===key
    return `<button data-a="hkScope" data-v="${key}" aria-pressed="${selected}" class="${selected?'selected':''}"
      ${m.failure&&key!=='focus'?'disabled':''}>${label}${key==='focus'?' '+m.focus.length:''}</button>`
  }).join('')
  return `<h2>港股 <small title="港元股本证券代码数，含临时交易代码">${size}</small></h2><div class="segment hk-scopes" aria-label="港股范围">${tabs}</div>`
}
export function marketSearch(m){
  return `<label class="search hk-find">${icon('search',16)}<input type="search" id="hkQuery"
    aria-label="筛选港股名称或代码" value="${esc(m.query)}" placeholder="筛选名称或代码" maxlength="24" autocomplete="off"></label>`
}
export function marketEmpty(m){
  if(!m.ready&&!m.failure)return '正在读取港交所证券名单…'
  return '没有匹配的港股　'+button('hkReset','',m.failure?'查看观察股':'查看全部','link')
}
export function marketFooter(m,missing){
  const {page,pages,count}=m,sort=m.sort.order
  if(m.pending){
    const {key,n,total}=m.pending
    return `<div class="hk-loading" role="status">${labels[key]} · 正在获取排序快照
      <progress max="${total}" value="${n}"></progress>${num(n,0)} / ${num(total,0)}</div>${button('hkCancel','','取消排序','link')}`
  }
  const reset=sort?button('watchSort','','恢复默认顺序','link'):''
  const status=m.failure?'<span class="warntext">名单读取失败，暂时仅显示观察股</span>'+button('hkReload','','重试','link'):
    m.ranked?`<span title="分批获取行情，排名依据为各批次接收时的数值，翻页后显示当前报价。缺失值排在最后。">${labels[sort]}覆盖 ${num(m.coverage(),0)} / ${num(count,0)} · 排序快照 ${m.asof}</span> ${button('hkRerank','','更新排名','link')}`:
    m.ready?'港交所名单 '+esc(m.date)+' · 港元 · 可能延迟 · 仅刷新本页':'正在读取名单…'
  const pager=count>pageSize?`<div class="hk-pager"><span>${num(m.from+1,0)}–${num(Math.min(m.from+pageSize,count),0)} / ${num(count,0)}</span>
    <button data-a="hkStep" data-v="-1" aria-label="上一页" ${page<=1?'disabled':''}>${icon('left',16)}</button>
    <select id="hkPage" aria-label="跳转页码">${opts(Object.fromEntries(Array.from({length:pages},(_,i)=>[i+1,(i+1)+' / '+pages])),String(page))}</select>
    <button data-a="hkStep" data-v="1" aria-label="下一页" ${page>=pages?'disabled':''}>${icon('right',16)}</button></div>`:''
  const stale=m.stale?'<span class="warntext">名单更新失败 · 暂用上次名单</span>'+button('hkReload','','重试','link'):''
  return `<div class="hk-info">${reset}${stale}${status}${missing?'<span class="warntext">本页 '+missing+' 只缺报</span>':''}</div>${pager}`
}
