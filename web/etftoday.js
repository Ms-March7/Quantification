// Live turnover is kept out of the settled share-change series.
import {api,cash,date,esc,icon,num,pct,tone} from './ui.js'
import {quoteBatches} from './watchlist.js'
import {readPoll} from './watchgrid.js'
import {broadUniverse} from './fundflow.js'

const kinds={wide:'宽基',industry:'行业主题',style:'风格策略',active:'主动'}
const pageSize=8
const highVolume=row=>row.ratio!=null&&row.ratio>=1.5
const money=n=>n>=1e12?num(n/1e12,2)+' 万亿':cash(n)

export function todayPool(funds,benchmarks,scope){
  if(Object.hasOwn(funds,scope))return Object.values(kinds).includes(funds[scope][1])?[scope]:[]
  const broad=broadUniverse(funds,benchmarks,[])
  const wide=new Set(broad.codes)
  return Object.keys(funds).filter(k=>{
    const type=funds[k][1]
    if(!Object.values(kinds).includes(type))return false
    if(scope==='all')return true
    if(scope==='other')return wide.has(k)&&!broad.indices.has(k)
    if(broad.indices.has(k)&&broad.indices.get(k)===scope)return true
    return kinds[scope]===(wide.has(k)?'宽基':type)
  })
}

export function cadence(n,seconds){
  return n<=64?seconds:Math.max(n<=480?30:60,seconds)
}

export function quoteSummary(packet,codes){
  const allowed=new Set(codes),valid=new Map()
  const clock=Date.parse(packet.received)
  if(!Number.isFinite(clock))return null
  let day=''
  for(const q of packet.books){
    const k=q.code.slice(2),t=Date.parse(q.quote_at)
    if(!allowed.has(k)||q.code!==(k.startsWith('5')?'sh':'sz')+k||
      !Number.isFinite(t)||t>clock+2000||!(q.last>0)||!Number.isFinite(q.last)||q.offline)continue
    if(valid.get(k)?.quote_at>=q.quote_at)continue
    valid.set(k,q)
    if(q.quote_at.slice(0,10)>day)day=q.quote_at.slice(0,10)
  }
  if(!day)return null
  const rows=[]
  let up=0,flat=0,down=0,amount=0,priced=0,delayed=0,last='',first=''
  for(const [code,q] of valid){
    if(q.quote_at.slice(0,10)!==day)continue
    if(!first||q.quote_at<first)first=q.quote_at
    if(q.quote_at>last)last=q.quote_at
    const change=q.prev>0&&Number.isFinite(q.prev)?q.last/q.prev-1:null
    if(change!=null){if(change>0)up++;else if(change<0)down++;else flat++}
    const value=Number.isFinite(q.amount)&&q.amount>=0?q.amount:null
    if(value!=null){amount+=value;priced++}
    const stale=packet.trading&&day===packet.received.slice(0,10)&&(clock-Date.parse(q.quote_at)>15000||q.flags?.some(v=>v.includes('滞后')))
    if(stale)delayed++
    rows.push({code,price:q.last,change,amount:value,ratio:q.ratio>0&&Number.isFinite(q.ratio)?q.ratio:null,
      time:q.quote_at.slice(11,19),delayed:stale})
  }
  const current=day===packet.received.slice(0,10)
  const trading=!!packet.trading&&current
  const label=trading?(delayed===rows.length?'延迟行情':'盘中行情'):!current?'最近快照':
    last.slice(11,16)>='15:00'?'收盘快照':'行情快照'
  return {day,high:rows.filter(highVolume).length,ratios:rows.filter(r=>r.ratio!=null).length,first:first.slice(11,19),last:last.slice(11,19),label,trading,received:packet.received,
    closed:packet.session==='休市日',rows,up,flat,down,amount:priced?amount:null,priced,delayed,count:codes.length}
}

export function shareNotice(doc,day,codes){
  if(!doc?.ready)return '未建立份额历史'
  if(day<=doc.end&&day>=doc.first&&!doc.missing?.includes(day))return '已入库'
  const sources=[['sh','5','沪'],['sz','1','深']].filter(([,prefix])=>codes.some(c=>c.startsWith(prefix)))
  if(day<doc.end)return '历史待补'
  const ready=sources.filter(([key])=>doc.disclosed?.[key]>=day)
  if(!ready.length)return '份额待披露'
  if(ready.length===sources.length)return '份额已到 · 待核算'
  return sources.map(([key,,name])=>name+(doc.disclosed?.[key]>=day?'已到':'待披露')).join(' · ')
}

export function rankToday(rows,key,ascending=false){
  return [...rows].sort((a,b)=>{
    if(a[key]==null||b[key]==null)return Number(a[key]==null)-Number(b[key]==null)
    const c=(ascending?1:-1)*(a[key]-b[key])
    return c||a.code.localeCompare(b.code)
  })
}

const body=(list,p,order,asc,funds,total)=>{
  const header=[['price','最新价'],['change','涨跌幅'],['amount','成交额'],['ratio','量比']]
  return `<div class="eh-grid"><table><thead><tr><th>基金名称</th>${header.map(([k,label])=>
    `<th aria-sort="${k===order?asc?'ascending':'descending':'none'}"><button data-now-sort="${k}" class="${order===k?'on':''}">${label}${k===order?asc?' ↑':' ↓':''}</button></th>`).join('')}<th>成交占比</th><th>行情时间</th></tr></thead>
    <tbody>${list.slice(p*pageSize,(p+1)*pageSize).map(r=>
      `<tr><td><a class="eh-fund" href="#national/history/${r.code}"><b>${esc(funds[r.code][0])}</b><small>${r.code}</small></a></td>
      <td class="${tone(r.change)}">${num(r.price,3)}</td><td class="${tone(r.change)}">${pct(r.change)}</td>
      <td>${money(r.amount)}</td><td>${r.ratio==null?'—':num(r.ratio,2)+'×'}</td>
      <td>${total>0&&r.amount!=null?pct(r.amount/total,2,false):'—'}</td>
      <td class="${r.delayed?'warntext':''}">${r.time}</td></tr>`
    ).join('')}</tbody></table></div>`
}

function clockInChina(){
  const iso=new Date(Date.now()+8*3600*1000).toISOString()
  return {date:iso.slice(0,10),hm:iso.slice(11,16),day:new Date(iso).getUTCDay()}
}

export function quoteDue({date,hm,day},received){
  if(day===0||day===6)return false
  if(hm>='09:25'&&hm<='11:31'||hm>='13:00'&&hm<='15:01')return true
  const latest=received?.slice(0,10)===date?received.slice(11,16):''
  return hm>='15:02'?latest<'15:02':hm>='11:32'&&latest<'11:32'
}

// Small, short-lived in-memory snapshots. Moving between subsets does not
// repeatedly download the same universe. A partial sweep never mixes dates.
let cache=null
export function mountToday(host,{funds,benchmarks,scope,doc,signal,checkHistory}){
  const codes=todayPool(funds,benchmarks,scope)
  if(!codes.length){host.hidden=true;return ()=>{}}
  const single=codes.length===1
  const poll=readPoll(),seconds=cadence(codes.length,poll.delay)
  let enabled=poll.auto,data,open=false,hot=false,order='amount',asc=false,page=0
  let timer,controller,failed=false,status=doc
  const alive=()=>!signal.aborted&&host.isConnected
  const q=s=>host.querySelector(s)
  host.innerHTML=`<div class="et-strip">
    <div class="et-reading" data-now-info><span>正在读取最新行情…</span></div>
    <div class="et-actions">
      <button class="iconbtn" type="button" data-now="toggle"></button>
      <button class="iconbtn" type="button" data-now="refresh" aria-label="刷新当日行情" title="刷新当日行情">${icon('refresh',14)}</button>
      ${single?`<a class="link" href="#live/quote/${codes[0]}/day">查看行情${icon('right',14)}</a>`:
        '<button class="link" data-now="expand" aria-expanded="false" aria-controls="etRank" disabled>当日排行</button>'}
    </div></div>
    <div id="etRank" hidden>
      <div class="et-sortbar"><button data-now="high" aria-pressed="false" title="仅看行情源量比达到 1.5 的 ETF"></button>
      <span>点击名称查看资金历史</span>
      <input type="search" placeholder="筛选名称或代码" aria-label="筛选当日 ETF 排行"></div>
      <div data-now-table></div>
      <div class="eh-pages"><span data-now-count></span><button class="iconbtn" data-now="prev" aria-label="排行上一页">${icon('left',14)}</button>
      <span data-now-page></span><button class="iconbtn" data-now="next" aria-label="排行下一页">${icon('right',14)}</button></div>
    </div>`
  function rank(){
    if(!open||!data)return
    const filter=q('input').value.trim().toLowerCase()
    const only=q('[data-now=high]')
    only.textContent=data.ratios?'量比 ≥ 1.5　'+data.high+' 只':'暂无量比'
    only.setAttribute('aria-pressed',String(hot))
    only.disabled=!hot&&!data.ratios
    const list=rankToday(data.rows.filter(r=>(!hot||highVolume(r))&&
      (r.code+funds[r.code][0]).toLowerCase().includes(filter)),order,asc)
    const pages=Math.max(1,Math.ceil(list.length/pageSize))
    page=Math.max(0,Math.min(page,pages-1))
    q('[data-now-table]').innerHTML=list.length?body(list,page,order,asc,funds,data.amount):'<div class="et-empty">没有匹配的 ETF</div>'
    q('[data-now-count]').textContent=date(data.day)+' · '+list.length+' 只 · 占比按当前范围有效成交额计算'
    q('[data-now-page]').textContent=(page+1)+' / '+pages
    q('[data-now=prev]').disabled=!page
    q('[data-now=next]').disabled=page+1===pages
  }
  function paint(){
    if(!alive())return
    const btn=q('[data-now=toggle]')
    const label=enabled?'暂停行情和自动补齐':'恢复行情和自动补齐'
    btn.setAttribute('aria-label',label)
    btn.title=label
    btn.innerHTML=icon(enabled?'pause':'play',13)
    q('[data-now=refresh]').disabled=!!controller
    const info=q('[data-now-info]')
    if(!data){
      info.textContent=failed?'最新行情暂不可用，历史仍可查看':!enabled&&!controller?'已暂停自动刷新':'正在读取最新行情…'
      return
    }
    const {day,last,first,trading,rows,up,flat,down,amount,priced,count,delayed}=data
    const state=failed?'上次快照':!enabled?'已暂停':data.label
    const cls=failed?'warntext':trading&&enabled&&delayed<rows.length?'et-hot':''
    const valid=priced===count?'':`<span class="et-coverage">${priced}/${count} 只</span>`
    const note=shareNotice(status,day,codes)
    const hint=`腾讯行情 · ${date(day)} ${first} – ${last} · 成交额可用 ${priced} / ${count} 只`
    const b=rows[0]
    info.innerHTML=`${single?`<b class="et-name">${esc(funds[b.code][0])} <small>${b.code}</small></b>`:''}
      <span class="et-time ${cls}" title="${hint}"><i></i>${state}<time>${date(day).slice(5)} ${last}</time></span>
      ${single?`<strong class="${tone(b.change)}">${num(b.price,3)}　${pct(b.change)}</strong>`:''}
      <span title="当日场内累计成交额，不能据此推算净申购">成交额 <strong>${money(amount)}</strong>${valid}</span>
      ${single?`<span>量比 <b>${b.ratio==null?'—':num(b.ratio,2)+'×'}</b></span>`:
        `<span class="et-breadth"><b class="up">涨 ${up}</b><b>平 ${flat}</b><b class="down">跌 ${down}</b></span>`}
      <span class="et-disclosure" title="日终净流入采用交易所披露份额，盘中成交额单列">申赎　${note==='已入库'?
        `<a class="link" href="#national/history/${scope}/${day}">当日数据${icon('right',12)}</a>`:note}</span>
      ${failed?'<span class="warntext">更新失败</span>':delayed?`<span class="warntext">${delayed} 只延迟</span>`:''}
      ${!failed&&trading&&enabled?`<small>${seconds} 秒刷新</small>`:''}`
    if(!single){
      q('[data-now=expand]').disabled=false
      q('[data-now=expand]').innerHTML=(open?'收起排行':'当日排行')+icon('down',14)
      q('[data-now=expand]').setAttribute('aria-expanded',String(open))
    }
    q('#etRank').hidden=!open
    rank()
  }
  function stop(){
    clearTimeout(timer)
    controller?.abort()
    controller=null
  }
  function schedule(){
    clearTimeout(timer)
    if(!alive()||!enabled||document.hidden)return
    const trading=data?.trading&&!failed
    const interval=failed?60:trading?seconds:30
    timer=setTimeout(()=>{
      if(!alive()||document.hidden)return
      checkHistory()
      const now=clockInChina()
      const holiday=data?.closed&&data.received.slice(0,10)===now.date
      if(failed||trading||!holiday&&quoteDue(now,data?.received))load(true)
      else schedule()
    },interval*1000)
  }
  async function load(force=false){
    if(!alive()||controller||document.hidden)return
    const source=controller=new AbortController()
    const live=()=>alive()&&controller===source&&!source.signal.aborted
    if(enabled)checkHistory()
    q('[data-now=refresh]').disabled=true
    if(!data)paint()
    try{
      const ttl=cache?.packet.trading?seconds*1000:180000
      const fresh=cache&&Date.now()-cache.at<ttl
      const hit=!force&&fresh&&codes.every(k=>cache.codes.has(k))&&
        (cache.packet.trading||cache.packet.session==='休市日'||!quoteDue(clockInChina(),cache.packet.received))
      const packet=hit?cache.packet:await quoteBatches(codes,path=>api(path,undefined,source.signal),live,[])
      if(!live())return
      const next=quoteSummary(packet,codes)
      if(!next||data&&(next.day<data.day||next.day===data.day&&next.last<data.last))throw Error('行情时间回退')
      data=next
      if(!hit&&packet.books.length===codes.length)cache={at:Date.now(),packet,codes:new Set(codes)}
      failed=false
    }catch(e){if(live())failed=true}
    finally{
      if(live()){
        controller=null
        paint()
        schedule()
      }
    }
  }
  host.addEventListener('click',e=>{
    const action=e.target.closest('[data-now]')?.dataset.now
    const key=e.target.closest('[data-now-sort]')?.dataset.nowSort
    if(key){
      asc=key===order?!asc:false
      order=key
      page=0
      return rank()
    }
    if(action==='refresh')return load(true)
    if(action==='toggle'){
      enabled=!enabled
      stop()
      paint()
      if(enabled)load(true)
    }
    if(action==='expand'){open=!open;paint()}
    if(action==='high'){hot=!hot;page=0;rank()}
    if(action==='next'||action==='prev'){page+=action==='next'?1:-1;rank()}
  },{signal})
  q('input').addEventListener('input',()=>{page=0;rank()},{signal})
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)stop()
    else if(enabled)load()
  },{signal})
  signal.addEventListener('abort',stop,{once:true})
  paint()
  if(!document.hidden)load()
  return next=>{
    const before=data&&shareNotice(status,data.day,codes)
    status=next
    if(data&&before!==shareNotice(status,data.day,codes))paint()
  }
}
