import {$,$$,S,api,css,esc,ext,icon,loading,num,notify} from './ui.js'

export const fields={
  pe:['PE (TTM)','滚动市盈率'],
  pe_static:['静态 PE','静态市盈率'],
  pb:['PB','市净率'],
  ps:['PS','滚动市销率'],
  pcf:['PCF','市现率']
}
const date=s=>esc(s).replaceAll('-','.')
const median=sorted=>{
  const n=sorted.length,i=Math.floor(n/2)
  return n?(sorted[i]+sorted[n-i-1])/2:null
}
const multiple=v=>v==null?'—':num(v,Math.abs(v)>=10000?0:2)
const positive=v=>Number.isFinite(v)&&v>0
const MIN_SAMPLE=60

// Only compare the last observation with earlier positive values of the same series.
// A tied observation contributes half a rank. Missing values never become zero.
export function distribution(points){
  const last=points.at(-1)?.value
  const sample=points.slice(0,-1).map(p=>p.value).filter(positive).sort((a,b)=>a-b)
  const n=sample.length
  const rank=positive(last)&&n>=MIN_SAMPLE?
    100*sample.reduce((s,v)=>s+(v<last?1:v===last?0.5:0),0)/n:null
  return {n,rank,median:median(sample),last}
}

export function series(data,key,years,basis='source',through=data.rows.at(-1)?.[0]){
  const col=data.keys.indexOf(key),notice=basis==='notice'&&key==='pb'
  if(col<0||!through||notice&&!data.pbNotice)return []
  const cutoff=Number(through.slice(0,4))-years+through.slice(4),points=[]
  for(const [i,r] of data.rows.entries()){
    if(r[0]<=cutoff||r[0]>through)continue
    const raw=Number.isFinite(r[2+col])?r[2+col]:null
    const p={day:r[0],price:r[1],value:raw}
    if(notice){
      const {indices,reports,values}=data.pbNotice
      p.raw=raw
      p.report=reports[indices[i]]||null
      p.cap=data.caps?.[i]
      p.value=Number.isFinite(values[i])?values[i]:null
    }
    points.push(p)
  }
  return points
}

export async function valuationData(code,key,basis='source',signal){
  const notice=basis==='notice'&&key==='pb'
  const data=await api('valuation?code='+encodeURIComponent(code)+'&metric='+key+(notice?'&basis=notice':''),undefined,signal)
  if(data.code!==code||!data.keys?.includes(key)||!data.rows?.length)throw Error('未能匹配股票和估值指标')
  if(notice&&(!data.pbNotice?.reports?.length||[data.pbNotice.indices,data.pbNotice.values,data.caps].some(a=>a?.length!==data.rows.length)))
    throw Error('未取得按公告日核对的市净率')
  return data
}

export function peersFor(book,books){
  const hk=book.code.startsWith('hk'),selected=new Map()
  for(const b of [book,...books]){
    if(!b||b.offline||b.refreshFailed||!positive(b.last)||!(hk?/^hk[0-9]{5}$/:/^(?:(?:sh6|sz[03])[0-9]{5}|bj920[0-9]{3})$/).test(b.code))continue
    const code=b.code.slice(2)
    if(!selected.has(code))selected.set(code,{code,name:b.name||code})
    if(selected.size===6)break
  }
  return [...selected.values()]
}

export function listComparison(book,books,key){
  if(!['pe','pe_static','pb'].includes(key)||!positive(book[key])||!book.quote_at||book.refreshFailed||book.offline)return null
  const hk=book.code.startsWith('hk'),day=book.quote_at.slice(0,10)
  const entries=new Map()
  for(const b of books){
    if(!b||b.offline||b.refreshFailed||!positive(b.last)||!positive(b[key])||b.quote_at?.slice(0,10)!==day)continue
    if(!(hk?/^hk[0-9]{5}$/:/^(?:(?:sh6|sz[03])[0-9]{5}|bj920[0-9]{3})$/).test(b.code))continue
    entries.set(b.code,b[key])
  }
  if(entries.size<3||entries.get(book.code)!==book[key])return null
  const values=[...entries.values()].sort((a,b)=>a-b)
  return {n:values.length,rank:values.indexOf(book[key])+1,median:median(values)}
}

function bounds(values){
  let min=Math.min(...values),max=Math.max(...values)
  const log=min>0&&max/min>25
  if(min===max){
    const pad=Math.max(.01,Math.abs(min)*.06)
    min-=pad;max+=pad
  }
  const scale=v=>log?Math.log(v):v
  const lo=scale(min),hi=scale(max)
  return {min,max,log,mid:log?Math.sqrt(min*max):(min+max)/2,ratio:v=>(scale(v)-lo)/(hi-lo)}
}

const W=468,H=180,X=61,R=W-8,TOP=13,BOTTOM=H-12
const fixed=v=>Number(v.toFixed(2))
const tick=v=>Math.abs(v)>=100000?num(v/10000,1)+'万':multiple(v)
const rowText=(p,key,hk)=>`<time>${date(p.day)}</time><span>收盘 <b>${num(p.price,hk?3:2)}</b></span>
  <span>${fields[key][0]} <b>${multiple(p.value)}</b></span>${'report' in p?'<span>'+reportHint(p)+(p.raw!=null&&p.value!=null&&multiple(p.raw)!==multiple(p.value)?' · 行情源 '+multiple(p.raw):'')+'</span>':''}`

function draw(points,mid,key,hk){
  const valid=points.map(p=>p.value).filter(Number.isFinite)
  if(!valid.length)return '<p class="qd-missing">区间内没有有效观测</p>'
  const b=bounds(valid)
  const x=i=>points.length===1?(R+X)/2:fixed(X+(R-X)*i/(points.length-1))
  const y=v=>fixed(BOTTOM-(BOTTOM-TOP)*b.ratio(v))
  const pos=points.map((p,i)=>({x:x(i),y:p.value==null?null:y(p.value),v:p.value}))
  const lines=[]
  let path=[]
  function finish(){
    if(!path.length)return
    const first=path[0],last=path.at(-1)
    const cls=first.v<0?'vq-negative':'vq-positive'
    const d='M'+path.map(p=>p.x+','+p.y).join('L')
    lines.push(path.length===1?`<circle class="${cls}" cx="${first.x}" cy="${first.y}" r="1.5"/>`:
      `<path class="${cls}" d="${d}"/>`)
    if(first.v>=0&&b.min>=0&&path.length>1)
      lines.unshift(`<path fill="url(#vqTint)" d="${d}V${BOTTOM}H${first.x}Z"/>`)
    path=[]
  }
  for(const p of pos){
    if(p.v==null||(path.length&&(p.v<0)!==(path.at(-1).v<0)))finish()
    if(p.v!=null)path.push(p)
  }
  finish()
  const crosses=b.min<0&&b.max>0
  const center=crosses&&Math.abs(b.ratio(0)-.5)<.3?0:b.mid
  const ticks=[b.max,center,b.min].map(v=>`<line class="vq-grid" x1="${X}" x2="${R}" y1="${y(v)}" y2="${y(v)}"/>
    <text x="${X-9}" y="${y(v)+4}" text-anchor="end">${tick(v)}</text>`).join('')
  const zero=crosses?`<path class="vq-zero" d="M${X} ${y(0)}H${R}"/>`:''
  const medianLine=mid==null?'':`<path class="vq-mid" d="M${X} ${y(mid)}H${R}"/>`
  const last=pos.at(-1)
  const marks=points.map((p,i)=>i&&p.report&&p.report!==points[i-1].report?
    `<path class="vq-disclosure" d="M${x(i)} ${TOP+1}v${BOTTOM-TOP-1}"/><g data-switch="${i}"><path class="vq-flag" d="M${x(i)-3.5} ${BOTTOM+2}l3.5 -5 3.5 5Z"/><rect x="${x(i)-6}" y="${BOTTOM-11}" width="12" height="19" fill="transparent"/></g>`:'').join('')
  const graphic=`<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">
    <defs><linearGradient id="vqTint" x1="0" x2="0" y1="0" y2="1">
      <stop offset="0%" stop-color="var(--blue)" stop-opacity=".16"/><stop offset="100%" stop-color="var(--blue)" stop-opacity=".01"/>
    </linearGradient></defs>${ticks}${zero}${lines.join('')}${medianLine}${marks}
    <line class="vq-guide" x1="${last.x}" x2="${last.x}" y1="${TOP}" y2="${BOTTOM}"/>
    <circle class="vq-dot" cx="${last.x}" cy="${last.y??0}" r="4.5" opacity="${last.y==null?0:1}"/></svg>`
  const note=[b.log?'对数轴':'',b.min<0?'灰线为负值':'',marks?'▴ 报表切换':''].filter(Boolean).join(' · ')
  return `<div class="vq-readout">${rowText(points.at(-1),key,hk)}</div>
    <div class="vq-chart" tabindex="0" role="slider" aria-label="按左右键逐日查看${fields[key][1]}" aria-valuemin="1"
      aria-valuemax="${points.length}" aria-valuenow="${points.length}">${graphic}</div>
    <div class="vq-axis"><time>${date(points[0].day)}</time><span>${note}</span><time>${date(points.at(-1).day)}</time></div>`
}

function bindChart(root,points,key,hk){
  const chart=$('.vq-chart',root)
  if(!chart)return
  const svg=$('svg',chart),line=$('.vq-guide',chart),dot=$('.vq-dot',chart),out=$('.vq-readout',root)
  const b=bounds(points.map(p=>p.value).filter(Number.isFinite))
  const end=points.length-1
  let current=-1,pinned=end
  const show=i=>{
    i=Math.max(0,Math.min(end,i))
    if(current===i)return
    current=i
    const p=points[i],x=end?X+i*(R-X)/end:(X+R)/2
    line.setAttribute('x1',x);line.setAttribute('x2',x)
    dot.setAttribute('opacity',p.value==null?0:1)
    dot.setAttribute('cx',x)
    if(p.value!=null)dot.setAttribute('cy',BOTTOM-(BOTTOM-TOP)*b.ratio(p.value))
    css(out,rowText(p,key,hk))
    chart.setAttribute('aria-valuenow',i+1)
    chart.setAttribute('aria-valuetext',out.textContent)
  }
  chart.onpointermove=e=>{
    const box=svg.getBoundingClientRect()
    if(box.width>0)show(Math.round(((e.clientX-box.left)*W/box.width-X)*end/(R-X)))
  }
  chart.onpointerleave=chart.onblur=()=>show(pinned)
  chart.onkeydown=e=>{
    const i={ArrowLeft:current-1,ArrowRight:current+1,Home:0,End:end}[e.key]
    if(Number.isInteger(i)){e.preventDefault();e.stopPropagation();show(i)}
  }
  show(end)
  return point=>{
    pinned=point?points.indexOf(point):end
    show(pinned)
  }
}

function comparison(book,books,key,last,source){
  if(!['pe','pe_static','pb'].includes(key))return ''
  const value=book[key],name=fields[key][0],hk=book.currency==='HKD'
  const live=key==='pb'&&book.valuation_at
  const stamp=live||book.quote_at
  const provider=live?'东方财富':book.offline?'内置日线':'腾讯行情'
  const dateText=stamp?stamp.slice(0,16).replace('T',' '):''
  const list=listComparison(book,books,key)
  const peers=list?`<div class="vq-list">
    <span>当前列表中位数（${hk?'港股':'沪深北'}）<b>${multiple(list.median)}</b></span>
    <span>由低到高 <b>${list.rank} / ${list.n}</b></span></div>`:''
  const mismatch=Number.isFinite(value)&&Number.isFinite(last.value)&&multiple(value)!==multiple(last.value)
  const aligned=stamp?.slice(0,10)===last.day&&book.last===last.price
  const note=mismatch&&'report' in last?'行情 PB 与按公告日计算的收盘 PB 不同，分位使用后者。':mismatch?(aligned?`同日同价，两个来源的估值不同。分位按${esc(source)}的历史序列计算。`:
    '行情快照与收盘估值的日期或价格不同，分位按历史收盘数据计算。'):''
  return `<div class="vq-compare">
    <div><span>行情 ${name} <b>${multiple(value)}</b></span><small>${provider} · ${esc(dateText)}</small></div>
    ${peers}${note?'<p>'+note+'</p>':''}</div>`
}

function result(data,key,points,hk,notice){
  const {n,rank,median:mid,last}=distribution(points)
  const lastDay=points.at(-1).day
  const reason=last==null?'当日数据缺失':last<=0?(last<0&&key.startsWith('pe')?'当期亏损':'当日估值非正'):'可比日不足 60 个'
  const caption=key==='pb'&&!hk&&S.info?.disclosedPB?'市净率':key==='pcf'&&!hk?'市现率 · 经营现金流 TTM':fields[key][1]+({pb:hk?'':' · MRQ',ps:' · TTM'}[key]||'')
  const rankText=rank==null?'—':num(rank,1)+'%'
  const rankNote=rank==null?reason:n+' 个可比日'
  const url=hk?'https://gushitong.baidu.com/stock/hk-'+data.code:'https://data.eastmoney.com/gzfx/detail/'+data.code+'.html'
  const basis=hk?'港股估值采用百度股市通原值，只保留能匹配腾讯不复权日线且有成交的日期。市现率沿用来源口径。':
    '沪深北市净率采用最近一期净资产。滚动市盈率、市销率和经营现金流市现率采用过去十二个月数据，静态市盈率采用年度数据。'
  const controls=key==='pb'&&!hk&&S.info?.disclosedPB?`<div class="vq-basis" role="group" aria-label="市净率口径">
    <button type="button" data-basis="notice" aria-pressed="${notice}">按公告日</button>
    <button type="button" data-basis="source" aria-pressed="${!notice}">行情源</button></div>`:''
  const gaps=points.filter(p=>p.value==null).length
  const rule=notice?'按公告后首个交易日更新。市净率等于当日总市值除以归母权益扣除其他权益工具后的金额。报表后续更新使早期数值无法核对时，该段留空。':
    key==='pb'&&!hk?'使用行情源历史原值，可能从报告期末提前反映尚未公告的净资产。':basis
  return `<div class="vq-caption"><span>${caption}</span>${controls}${ext(url,data.source)}</div>
    <div class="vq-stats">
      <div><span>收盘估值</span><b>${multiple(last)}</b><small>${date(lastDay)}</small></div>
      <div class="vq-rank"><span>历史分位</span><b>${rankText}</b><small>${rankNote}</small></div>
      <div><span>历史中位数</span><b>${multiple(mid)}</b><small>${mid==null?'无可比正值':rank==null?n+' 个可比日':'正值样本'}</small></div></div>
    ${draw(points,mid,key,hk)}
    ${notice?'<div class="vq-proof"></div>':''}
    ${gaps?`<p class="vq-gap">${gaps} 日${notice?'无法核对当时报表或市值':'缺少有效数据'}，已留空。</p>`:''}
    ${controls&&!notice?'<p class="vq-gap">行情源可能把公告后的净资产回填到报告期末。</p>':''}
    <div class="vq-live"></div>
    ${!hk&&S.info?.disclosedPB&&['pe','ps','pcf'].includes(key)?`<button type="button" class="vq-ttm link" data-ttm>核对滚动估值与扣非 PE ${icon('right',13)}</button>`:''}
    <details class="vq-method"><summary>数据口径与计算方法</summary>
      <p>${rule} 收盘价单位为${hk?'港元':'人民币'}，图中估值单位为倍。缺失值与正负值切换处断线。</p>
      <p>本区间共 ${points.length} 个交易日。收盘估值与此前 ${n} 个正值比较，分位为低于该收盘估值的占比，数值相同时按一半计入。此前不足 ${MIN_SAMPLE} 个正值或当日估值非正、缺失时不计算分位。历史中位数同样排除当日。</p>
      <p>列表比较采用同一市场、同一报价日的有效正值，含当前股票，至少 3 只才展示。并列使用相同名次。历史估值可能随财报修订，不用于回测。</p>
    </details>`
}

function ranges(data,hk){
  const [first,last]=[data.rows[0][0],data.rows.at(-1)[0]]
  const days=(Date.parse(last)-Date.parse(first))/86400000
  const choices=hk?[1,3]:[1,3,5]
  const offered=choices.filter(y=>y===1||first<=Number(last.slice(0,4))-(y-2)+last.slice(4))
  if(offered.length===1)return `<small>${series(data,data.keys[0],1).length} 个交易日</small>`
  return offered.map(y=>`<button type="button" data-window="${y}">${days<y*365-9?'全部':y+' 年'}</button>`).join('')
}

export function valuationView(root,getBook,getPeers,initial,active){
  const book=getBook(),hk=book.currency==='HKD',code=book.code.slice(2)
  const choices=Object.keys(fields).filter(k=>!hk||k!=='ps')
  let key=choices.includes(initial)?initial:'pb',years=1,sequence=0,current
  let basis=!hk&&S.info?.disclosedPB?'notice':'source'
  const cache=new Map()
  function refresh(){
    const el=$('.vq-live',root)
    if(!el||!current||!active())return
    css(el,comparison(getBook(),getPeers?.()||[],key,current.last,current.source))
  }
  function display(data){
    const tools=$('.vq-years',root)
    const controls=ranges(data,hk)
    if(!tools.firstChild)css(tools,controls)
    const options=$$('button',tools)
    const duration=options.some(b=>+b.dataset.window===years)?years:1
    options.forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.window===duration)))
    const notice=key==='pb'&&basis==='notice'
    const points=series(data,key,duration,notice?'notice':'source')
    current={last:points.at(-1),source:data.source,data,duration}
    css($('.vq-content',root),result(data,key,points,hk,notice))
    const pin=bindChart(root,points,key,hk)
    proof(root,points,pin)
    $$('[data-basis]',root).forEach(b=>b.onclick=()=>{
      if(basis===b.dataset.basis)return
      basis=b.dataset.basis;select(key)
    })
    refresh()
  }
  async function select(next){
    key=next
    current=null
    const notice=key==='pb'&&basis==='notice'
    const id=++sequence,group=hk?key:notice?'notice':'all',target=$('.vq-content',root)
    $$('.vq-keys button',root).forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.metric===key)))
    css($('.vq-years',root),'')
    if(!cache.has(group)){
      const request=valuationData(code,next,notice?'notice':'source').then(data=>{
        if(notice)cache.set('all',Promise.resolve(data))
        return data
      }).catch(e=>{cache.delete(group);throw e})
      cache.set(group,request)
    }
    css(target,loading('正在核对估值与交易日…'))
    try{
      const data=await cache.get(group)
      if(id!==sequence||!active())return
      display(data)
      $$('.vq-years button',root).forEach(b=>b.onclick=()=>{
        years=+b.dataset.window
        display(data)
      })
    }catch(e){
      if(id!==sequence||!active())return
      css(target,`<div class="qd-missing"><b>暂未取得${fields[key][1]}走势</b><p>${esc(e.message)}</p>
        <button class="btn" type="button">重新读取</button>
        ${notice?'<button class="link" type="button" data-source>查看行情源原值</button>':''}</div>`)
      $('button',target).onclick=()=>select(key)
      if(notice)$('[data-source]',target).onclick=()=>{basis='source';select(key)}
    }
  }
  function show(){
    css(root,`<div class="vq-keys" role="group" aria-label="选择估值指标">
      ${choices.map(k=>`<button type="button" data-metric="${k}" title="${fields[k][1]}">${fields[k][0]}</button>`).join('')}</div>
      <div class="vq-head"><h3>历史估值${S.info?.disclosedPB?'<button type="button" class="vq-group" title="带入当前股票和列表内同市场的前五只其他股票">'+icon('chart',14)+'列表对比</button>':''}</h3><div class="vq-years" role="group" aria-label="估值区间"></div></div>
      <div class="vq-content"></div>`)
    $$('.vq-keys button',root).forEach(b=>b.onclick=()=>{if(key!==b.dataset.metric)select(b.dataset.metric)})
    const group=$('.vq-group',root)
    if(group)group.onclick=async()=>{
      try{
        const {showComparison}=await import('./studies.js')
        if(!active())return
        const picks=peersFor(getBook(),getPeers?.()||[])
        showComparison(code,picks,{key,basis,years:current?.duration||years,data:current?.data})
      }catch{if(active())notify('对比暂时无法打开')}
    }
    select(key)
  }
  return {show,refresh}
}

const periodLabel=s=>s.slice(0,4)+' '+({'03':'一季报','06':'中报','09':'三季报','12':'年报'}[s.slice(5,7)]||'报表')
function reportHint(p){
  if(!p.report)return '缺报表'
  if(!p.report.updated||p.report.updated>=p.day)return '版本待核'
  if(p.value==null)return '待核对'
  return esc(periodLabel(p.report.end))
}

export function reportMoves(points,window){
  const last=points.at(-1)
  if(!last||!positive(last.value))return null
  let a,b=last
  if(window==='report'){
    const i=points.findIndex(p=>p.report===last.report)
    if(i<1)return null
    a=points[i-1];b=points[i]
  }else if(window==='20')a=points.at(-21)
  else if(window==='all')a=points[0]
  if(!a||a.day>=b.day||![a,b].every(p=>positive(p.value)&&positive(p.cap)&&positive(p.report?.equity)&&positive(p.price)))return null
  return {a,b,price:b.price/a.price-1,cap:b.cap/a.cap-1,equity:b.report.equity/a.report.equity-1,pb:b.value/a.value-1}
}

export function reportEvents(points){
  const intervals=[]
  for(let i=1;i<points.length;i++){
    const curr=points[i],prev=points[i-1]
    if(!curr.report||curr.report.end===prev.report?.end)continue
    const m=reportMoves([prev,curr],'report')
    if(m)intervals.push(m)
  }
  return intervals.reverse()
}

function proof(root,points,pin){
  const holder=$('.vq-proof',root)
  if(!holder)return
  const p=points.at(-1),r=p.report
  const events=reportEvents(points)
  const validLatest=r&&r.equity&&p.cap&&p.value!=null
  if(!validLatest&&!events.length)return
  const amount=v=>num(v/1e8)+' 亿'
  const changes=[['report','披露前后'],['20','近 20 日'],['all','图示区间']].map(([key,label])=>
    ({key,label,m:key==='report'?events[0]:reportMoves(points,key)})).filter(o=>o.m)
  const summary=point=>point===p&&!validLatest?'历史报表':
    `${reportHint(point)} <small>${date(point.report.notice)} 公告</small>`
  css(holder,`<details><summary><span>${summary(p)}</span>
    <b>${changes.length?'变动拆解':'核对 PB'}${icon('down',13)}</b></summary>
    <div class="vq-reason">
      ${changes.length?`<div class="vq-lens" role="group" aria-label="拆解区间">${changes.map(o=>
        `<button type="button" data-lens="${o.key}">${o.label}</button>`).join('')}</div>
        <div class="vq-select" hidden><label for="vqFiling">选择披露</label>
          <select id="vqFiling">${events.map(({b},i)=>`<option value="${i}">${reportHint(b)} · ${date(b.report.notice)}</option>`).join('')}</select>
        </div><div class="vq-moves"></div>`:''}
      <div class="vq-formula"></div><p></p>
    </div></details>`)
  const selector=$('#vqFiling',holder),details=$('details',holder)
  let selected=changes[0]
  function formula(point){
    const record=point.report
    css($('.vq-formula',holder),`<b>${date(point.day)} 的 PB</b><span>${amount(point.cap)} ÷ ${amount(record.equity)} = ${multiple(point.value)}</span>`)
    css($('.vq-reason p',holder),(record.other?'归母权益 '+amount(record.parent)+'，扣除其他权益工具 '+amount(record.other)+'。':'')+
      '市值和净资产以人民币计。总市值按当日 A 股收盘价与总股本核对。')
  }
  function paint(o){
    selected=o
    const byEvent=o.key==='report'
    const {a,b,...d}=byEvent?events[+selector.value]:o.m
    $('.vq-select',holder).hidden=!byEvent||events.length<2
    css($('summary span',holder),summary(b))
    formula(b)
    pin(b)
    const cell=(title,x,y,v)=>`<div><span>${title}</span><span>${x}</span><span>${y}</span>
      <b>${v>0?'+':''}${num(v*100)}%</b></div>`
    css($('.vq-moves',holder),`<div class="vq-move-heading"><span></span><span>${date(a.day)}</span><span>${date(b.day)}</span><span>变化</span></div>
      ${cell('收盘价',num(a.price),num(b.price),d.price)}
      ${cell('总市值',amount(a.cap),amount(b.cap),d.cap)}
      ${cell('普通股净资产',amount(a.report.equity),amount(b.report.equity),d.equity)}
      ${cell('市净率',multiple(a.value),multiple(b.value),d.pb)}`)
    $$('[data-lens]',holder).forEach(btn=>btn.setAttribute('aria-pressed',String(o.key===btn.dataset.lens)))
  }
  if(changes.length){
    $$('[data-lens]',holder).forEach((btn,i)=>btn.onclick=()=>paint(changes[i]))
    selector.onchange=()=>paint(changes[0])
    details.ontoggle=()=>{
      if(details.open)paint(selected)
      else{
        css($('summary span',holder),summary(p))
        pin(null)
      }
    }
    const svg=$('.vq-chart svg',root)
    for(const [i,{b}] of events.entries()){
      const mark=$('[data-switch="'+points.indexOf(b)+'"]',svg)
      if(!mark)continue
      mark.classList.add('vq-jump')
      mark.onclick=()=>{
        selector.value=i
        details.open=true
        paint(changes[0])
        details.scrollIntoView({block:'nearest'})
      }
    }
  }else formula(p)
}
