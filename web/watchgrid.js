import {starButton} from './stars.js'
import {S,$,$$,button,drawer,esc,icon,num,opts,remember,signed,tone} from './ui.js'
import {digits} from './livechart.js'
import {quoteIssue} from './quoteclock.js'
import {hk,symbol} from './watchlist.js'

export const gridKey='gl.quoteGrid.v1'
export const pollKey='gl.poll'
export const speeds={3:'3 秒',5:'5 秒',10:'10 秒',30:'30 秒'}
export function readPoll(store){
  try{
    const p=JSON.parse((store||localStorage).getItem(pollKey))
    if(Number.isInteger(p?.delay)&&Object.hasOwn(speeds,p.delay)&&typeof p.auto==='boolean')
      return {delay:p.delay,auto:p.auto}
  }catch{}
  return {delay:5,auto:true}
}
export const labels={
  price:'最新价',change:'涨跌幅',move:'涨跌额',amount:'成交额',volume:'成交量',
  turnover:'换手率',ratio:'量比',amplitude:'振幅',pe:'PE (TTM)',pb:'PB',market_cap:'总市值',
  float_cap:'流通市值',pe_dynamic:'动态 PE',pe_static:'静态 PE',
  open:'今开',high:'最高',low:'最低',prev:'昨收',average:'均价',upper:'涨停价',lower:'跌停价',quote_at:'行情时间',
  shares:'总股本',float_shares:'流通股本',dividend_yield:'股息率',high52:'52 周高',low52:'52 周低',
  outer:'外盘',inner:'内盘',imbalance:'委比',order_diff:'委差',spread:'买卖价差',
  ret5:'5 日涨幅',ret10:'10 日涨幅',ret20:'20 日涨幅',ret60:'60 日涨幅',ret180:'180 日涨幅',ytd:'今年以来'
}
const tips={
  pe:'滚动市盈率 · 最近四个季度',pb:'市净率 · 非正值排在正值之后',pe_dynamic:'动态市盈率 · 行情源动态口径',pe_static:'静态市盈率 · 最近年报',
  volume:'成交股数或基金份数，沪深每手按 100 股或份折算',amount:'沪深为人民币，港股为港元',
  market_cap:'股票总市值，场内基金显示份额市值',float_cap:'流通市值，港股以港元计',
  quote_at:'来源时间 · 东八区',shares:'总股本，ETF 显示基金份数',float_shares:'沪深流通股本，港股指港股股数',
  dividend_yield:'行情源公布的股息率',outer:'按卖价成交的量，单位为手',inner:'按买价成交的量，单位为手',
  imbalance:'五档买卖委托量差额占比',order_diff:'五档委买手数减委卖手数',spread:'卖一价减买一价'
}
const presets={
  overview:['price','change','amount','turnover','pe_dynamic','pe','pb','market_cap','volume','move','ratio','amplitude'],
  activity:['price','change','amount','volume','turnover','ratio','amplitude','open','high','low','prev','average'],
  value:['price','change','pe_dynamic','pe','pe_static','pb','market_cap','float_cap','dividend_yield','shares','float_shares','turnover','amount']
}
const modes={overview:'综合',activity:'量价',value:'估值',custom:'自定义'}
const sets={
  '价格与涨跌':['change','move','open','high','low','prev','average','upper','lower','quote_at'],
  '成交与波动':['amount','volume','turnover','ratio','amplitude'],
  '估值与规模':['pe','pb','pe_dynamic','pe_static','market_cap','float_cap','dividend_yield','shares','float_shares'],
  '盘口与委托':['outer','inner','spread','imbalance','order_diff'],
  '阶段涨跌':['ret5','ret10','ret20','ret60','ret180','ytd','high52','low52']
}
const ratios=['pe','pe_dynamic','pe_static']
export const returns=['ret5','ret10','ret20','ret60','ret180','ytd']
export const valueSide=grid=>grid.metric==='pe'||grid.metric==='pb'
export const extraDefaults={
  stocks:['pe','pe_dynamic','pb','market_cap'],
  funds:['average','ratio','high52','low52']
}
export const extraOptions=type=>[...(type==='funds'?['shares','market_cap']:sets['估值与规模']),
  'average','ratio','upper','lower',...sets['盘口与委托'],...sets['阶段涨跌']]
export function extraFields(grid,type,hk=false){
  const keys=grid?.[type],allow=extraOptions(type)
  return Array.isArray(keys)&&keys.length===4&&new Set(keys).size===4&&keys.every(k=>allow.includes(k))?
    [...keys]:hk&&type==='stocks'?['pe','pb','market_cap','float_cap']:[...extraDefaults[type]]
}
export function fieldLabel(k,type,hk=false){
  const alias=type==='funds'?{shares:'行情份额',market_cap:'份额市值'}:hk?{float_shares:'港股股数',float_cap:'港股市值'}:{}
  return alias[k]||labels[k]
}
export function gridOptions(raw={}){
  const custom=Array.isArray(raw?.custom)?[...new Set(raw.custom.filter(k=>typeof k==='string'&&Object.hasOwn(labels,k)&&k!=='price'))]:presets.overview.slice(1)
  const extras={}
  for(const type of ['stocks','funds']){
    const selected=extraFields(raw,type)
    if(selected.join()!==extraDefaults[type].join())extras[type]=selected
  }
  return {mode:Object.hasOwn(modes,raw?.mode)?raw.mode:'overview',custom,...extras,
    compact:raw?.compact===true,showRange:raw?.showRange!==false,showSpark:raw?.showSpark!==false,
    market:['cn','all','hk'].includes(raw?.market)?raw.market:'cn',
    metric:Object.hasOwn(labels,raw?.metric)&&raw.metric!=='price'?raw.metric:'change',
    order:['name','code',...Object.keys(labels)].includes(raw?.order)?raw.order:'',asc:raw?.asc===true}
}
export function readGrid(){
  try{return gridOptions(JSON.parse(localStorage.getItem(gridKey)))}catch{return gridOptions()}
}
export function saveGrid(grid){
  return remember(gridKey,JSON.stringify(gridOptions(grid)))
}
export function fields(grid){
  const keys=grid.mode==='custom'?['price',...grid.custom]:[...presets[grid.mode]]
  if((grid.hkOnly||grid.market==='hk')&&grid.mode!=='custom'&&keys.includes('pe_dynamic')){
    const i=keys.indexOf('pe_dynamic')
    if(keys.includes('pe_static'))keys.splice(i,1)
    else keys[i]='pe_static'
  }
  if(grid.order&&grid.order!=='name'&&grid.order!=='code'&&!keys.includes(grid.order))keys.splice(1,0,grid.order)
  return keys
}
export function nextSort(grid,key){
  if(key===''){grid.order='';grid.asc=false;return}
  if(!['name','code',...Object.keys(labels)].includes(key))return
  const first=['name','code'].includes(key)
  if(grid.order!==key){grid.order=key;grid.asc=first}
  else if(grid.asc===first)grid.asc=!first
  else{grid.order='';grid.asc=false}
  if(key&&Object.hasOwn(labels,key)&&key!=='price')grid.metric=key
}
// Some IPO snapshots reuse the issue-price return for every missing window.
// Sparse daily coverage from the local inventory or an already opened chart
// is enough to suppress those fields. Never fetch history for a list refresh.
const shortSeries=new Map()
export function recordHistory(tape){
  if(tape?.period!=='day'||tape.index||!tape.rows?.length)return false
  const key=tape.code.slice(2),rows=tape.rows
  const prior=shortSeries.get(key)||S.info?.shortSeries?.[key]
  const next=[rows[0].time,rows.at(-1).time,rows.length]
  if(!prior&&rows.length>260||prior&&prior[1]>next[1]||prior&&prior.join()===next.join())return false
  if(shortSeries.size>=128)shortSeries.delete(shortSeries.keys().next().value)
  shortSeries.set(key,next)
  return true
}
export function coverage(b){
  if(!b?.code||!b.quote_at)return null
  const code=b.code.slice(2)
  const span=shortSeries.get(code)||S.info?.shortSeries?.[code]
  if(!span||!span[0]||!span[1])return null
  const [first,last,count]=span,day=b.quote_at.slice(0,10)
  const gap=(Date.parse(day)-Date.parse(last))/86400000
  if(!Number.isFinite(gap)||gap<0||gap>7)return null
  return {first,count:count+(gap>0?1:0),ytd:first.slice(0,4)<day.slice(0,4)}
}
export function metric(b,k){
  if(!b)return null
  if(k==='quote_at')return b.quote_at||null
  if(returns.includes(k)){
    const span=coverage(b)
    if(span&&(k==='ytd'?!span.ytd:span.count<=Number(k.slice(3))))return null
  }
  const ok=b.last>0&&b.prev>0
  if(k==='change')return ok?(b.last/b.prev-1)*100:null
  if(k==='move')return ok?b.last-b.prev:null
  if(k==='volume')return Number.isFinite(b.volume)?Math.round(b.volume*(b.volume_unit==='股'?1:100)):null
  if(k==='imbalance'||k==='order_diff'){
    if(b.depth===false||!b.bids||!b.asks)return null
    const sum=side=>side.reduce((total,row)=>total+(row?.[1]||0),0)
    const buy=sum(b.bids),sell=sum(b.asks)
    if(!buy&&!sell)return null
    return k==='imbalance'?(buy-sell)/(buy+sell)*100:buy-sell
  }
  if(k==='spread'){
    const buy=b.bids?.[0]?.[0],sell=b.asks?.[0]?.[0]
    return buy>0&&sell>=buy?sell-buy:null
  }
  const v=k==='price'?b.last:b[k]
  if(['price','prev','open','high','low','average','upper','lower','market_cap','float_cap','shares','float_shares','high52','low52'].includes(k)&&!(v>0))return null
  return Number.isFinite(v)?v:null
}
const collator=new Intl.Collator('zh-CN')
export function ordered(codes,books,grid,names=k=>k){
  const {order:k,asc}=grid
  if(!k)return codes.slice()
  const score=code=>k==='name'?(books.get(code)?.name||names(code)):k==='code'?code:metric(books.get(code),k)
  const values=new Map(codes.map(c=>[c,score(c)]))
  return codes.slice().sort((a,b)=>{
    const x=values.get(a),y=values.get(b)
    // Missing fields stay at the bottom. Losses never appear as cheap positive multiples.
    if(x==null||y==null)return (x==null)-(y==null)
    if((ratios.includes(k)||k==='pb')&&(x<=0||y<=0)){
      const group=Number(x<=0)-Number(y<=0)
      if(group||k!=='pb')return group
    }
    const diff=typeof x==='string'?collator.compare(x,y):x-y
    return asc?diff:-diff
  })
}
// Global ordering is opt-in. Keep a single in-memory snapshot tied to a
// particular membership and market filter, never the user's original order.
export class ColumnOrder{
  constructor(){
    this.source=[]
    this.rows=null
    this.sort=null
    this.snapshot=null
    this.pending=null
    this.counts=null
    this.coverage=0
  }
  attach(scope,codes){
    if(this.scope!==scope||codes.length!==this.source.length||codes.some((c,i)=>this.source[i]!==c)){
      this.reset()
      this.scope=scope
      this.source=codes.slice()
    }
    return this.rows||codes
  }
  cancel(){
    this.pending?.controller.abort()
    this.pending=null
  }
  reset(){
    this.cancel()
    this.sort=this.rows=this.snapshot=this.counts=null
    this.coverage=0
  }
  async apply(grid,{request,paint=()=>{},names=k=>k,force=false,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}){
    this.cancel()
    const {order,asc,metric:field}=grid
    if(!order){this.reset();return true}
    const codes=this.source
    if(!codes.length)return false
    const numeric=order!=='code'&&order!=='name'
    let snap=this.snapshot
    if(numeric&&(force||!snap||Date.now()-snap.at>90000)){
      const task=this.pending={controller:new AbortController(),done:0,total:codes.length}
      const alive=()=>this.pending===task&&!task.controller.signal.aborted
      const books=new Map(),sessions=new Map()
      let first='',last=''
      try{
        paint()
        for(let i=0;i<codes.length;i+=48){
          if(!alive())return false
          const batch=codes.slice(i,i+48)
          const part=await request('quotes?codes='+batch.join(','),undefined,task.controller.signal)
          if(!alive())return false
          if(!Array.isArray(part?.books)||!part.received)throw Error('报价未完整返回')
          if(!first||part.received<first)first=part.received
          if(part.received>last)last=part.received
          for(const r of part.books){
            const key=r.code?.slice(2)
            if(!batch.includes(key)||r.code!==symbol(key)||!(r.last>0)||!Number.isFinite(Date.parse(r.quote_at)))continue
            const market=hk(key),day=r.quote_at.slice(0,10)
            if(day>(sessions.get(market)||''))sessions.set(market,day)
            books.set(key,r)
          }
          task.done+=batch.length
          paint()
          if(task.done<codes.length)await wait(250)
        }
        if(!alive())return false
        // A suspended or stale quote from a different session must not win today's ranking.
        for(const [key,r] of books)if(r.quote_at.slice(0,10)!==sessions.get(hk(key)))books.delete(key)
        const counts=[0,0,0]
        for(const {last,prev} of books.values())if(prev>0)counts[last>prev?0:last===prev?1:2]++
        const time=day=>day.slice(11,19)
        snap={books,counts,at:Date.now(),asof:time(first)+(time(first)!==time(last)?'–'+time(last):''),
          dates:[...new Set(sessions.values())].sort().join(' / ')}
      }catch(err){
        if(!alive())return false
        throw Error('全栏排序未完成，保留原顺序 · '+err.message)
      }finally{
        if(this.pending===task){this.pending=null;paint()}
      }
    }
    const books=numeric?snap.books:new Map()
    const covered=numeric?codes.reduce((n,k)=>n+Number(metric(books.get(k),order)!=null),0):codes.length
    if(!covered)throw Error('没有可用于此项排序的数值，保留原顺序')
    this.snapshot=snap
    this.counts=numeric?snap.counts:null
    this.coverage=covered
    this.sort={order,asc,metric:field}
    this.rows=ordered(codes,books,this.sort,names)
    return true
  }
}
function short(v){
  return v>=1e12?num(v/1e12)+'万亿':v>=1e8?num(v/1e8)+'亿':v>=1e4?num(v/1e4)+'万':num(v,Number.isInteger(v)?0:2)
}
export function reading(b,k){
  const v=metric(b,k)
  if(v==null)return '—'
  if(ratios.includes(k)&&v<0)return '亏损'
  if(k==='change'||returns.includes(k)||k==='imbalance')return signed(v,Math.abs(v)<.005&&v!==0?3:2)+'%'
  if(k==='move')return signed(v,digits(b))
  if(['amount','volume','shares','float_shares','outer','inner'].includes(k))return short(v)
  if(k==='order_diff')return (v>0?'+':v<0?'-':'')+short(Math.abs(v))
  if(k==='market_cap'||k==='float_cap')return short(v*1e8)
  if(k==='quote_at')return v.slice(5,19).replace('T',' ')
  if(['turnover','amplitude','dividend_yield'].includes(k))return num(v)+'%'
  if(k==='ratio'||ratios.includes(k)||k==='pb')return num(v)
  return num(v,digits(b))
}
// Keep 万/亿 in the narrow quote rail. The table and tooltip use the full reading.
export function sideReading(b,k,full=reading(b,k)){
  if(k==='quote_at')return b?.quote_at?.slice(11,19)||'—'
  if(!['amount','volume','shares','float_shares','outer','inner','order_diff','market_cap','float_cap'].includes(k))return full
  const v=metric(b,k)
  if(v==null)return '—'
  const sign=v<0?'-':v>0&&k==='order_diff'?'+':''
  const value=Math.abs(v)*(k==='market_cap'||k==='float_cap'?1e8:1)
  const [base,suffix]=value>=1e12?[1e12,'万亿']:value>=1e8?[1e8,'亿']:value>=1e4?[1e4,'万']:[1,'']
  const scaled=value/base,places=scaled>=1000?0:scaled>=100?1:2
  if(scaled>=9999.5&&base<1e12)return sign+'1'+(base===1?'万':base===1e4?'亿':'万亿')
  return sign+Number(scaled.toFixed(places))+suffix
}
// Only show a marker when high, low and last form a consistent intraday range.
export function dayPosition(b){
  if(!b||![b.low,b.high,b.last].every(v=>Number.isFinite(v)&&v>0))return null
  if(b.low>=b.high||b.last<b.low||b.last>b.high)return null
  return (b.last-b.low)/(b.high-b.low)*100
}
function fieldCell(b,k,grid){
  const v=metric(b,k),text=reading(b,k)
  const color=v==null?'is-blank':['price','change','move'].includes(k)?tone(metric(b,'change')):returns.includes(k)?tone(v):''
  const money=['price','amount','market_cap','float_cap','move','prev','open','high','low','average','upper','lower'].includes(k)
  const currency=money?(b?.currency==='HKD'?' 港元':' 元'):''
  const value=['volume','shares','float_shares'].includes(k)?(v==null?'':num(v,0)+(/^sh5|^sz1/.test(b?.code)?' 份':' 股')):
    ['outer','inner','order_diff'].includes(k)?num(v,0)+' 手':text+currency
  const estimate=k==='pb'&&b?.valuation_at?' · '+b.valuation_source+' '+b.valuation_at.slice(0,19).replace('T',' '):''
  const position=k==='price'&&grid.showRange?dayPosition(b):null
  const range=position==null?'':' · 日内最低 '+reading(b,'low')+' 至最高 '+reading(b,'high')
  const marker=position==null?'':`<i class="day-range" aria-hidden="true" style="--marker:${position.toFixed(2)}%"></i>`
  const tooltip=v==null?'暂无可用数据':value+estimate+range
  return `<td class="q-${k} ${color}" title="${esc(tooltip)}"><span>${esc(text)}</span>${marker}</td>`
}
function headerButton(grid,k,label){
  const selected=grid.order===k
  const dir=selected?(grid.asc?'↑':'↓'):''
  const left=k==='name'||k==='code'
  return button('watchSort',k,label+`<span class="q-dir">${dir||(!left?'↕':'')}</span>`,
    selected?'sorted':'', (tips[k]||label)+' · 点击切换排序')
}
function gridColumns(grid,spark){
  const keys=fields(grid)
  if(spark)keys.splice(keys.includes('change')?keys.indexOf('change')+1:1,0,'spark')
  return keys
}
export function gridHead(grid,edit,spark=false){
  const sort=k=>grid.order===k?(grid.asc?'ascending':'descending'):'none'
  return `<tr><th scope="col" aria-sort="${sort(grid.order==='code'?'code':'name')}"><div>${headerButton(grid,'name','名称')}<i></i>${headerButton(grid,'code','代码')}</div></th>
    ${gridColumns(grid,spark).map(k=>k==='spark'?'<th scope="col" class="q-spark" title="按本日已收到的分时点缩放，虚线为昨收参考价。在列设置中可关闭">分时走势</th>':`<th scope="col" aria-sort="${sort(k)}">${headerButton(grid,k,labels[k])}</th>`).join('')}
    ${edit?'<th class="q-action">移除</th>':''}</tr>`
}
export function freshness(book,now){
  const label=quoteIssue(book,now)
  if(!label)return ''
  return `<span class="quote-age" title="来源时间 ${esc((book.quote_at||'').replace('T',' ').slice(0,19))}">${label}</span>`
}

export function ageSlot(code,book){
  const notice=freshness(book)
  return book?.trading&&!book.offline&&!globalThis.GuanlanMobile?
    `<span data-quoted="${esc(code)}">${notice}</span>`:notice
}
export function gridRows(codes,books,grid,{edit,own,issues,names,saved,selected,date,spark=false,armed}){
  const keys=gridColumns(grid,spark)
  return codes.map(code=>{
    const b=books.get(code)
    const market=symbol(code).slice(0,2).toUpperCase()
    const missing=issues?.[symbol(code)]
    const other=b&&date&&date!==b.quote_at.slice(0,10)
    const suffix=missing?' · 缺报':other?' · '+b.quote_at.slice(5,10).replace('-','.'):''
    const label=esc(b?.name||names(code))
    const isSaved=!own&&saved(code)
    const star=own?'':starButton('watchStar',code,b?.name||names(code),isSaved)
    const marked=armed?.has(code)
    const alert=!armed||edit?'':button('alerts',code,icon('bell',15),'q-alert'+(marked?' armed':''),
      (marked?'查看已开启的行情提醒':'设置行情提醒')+' · '+(b?.name||names(code))+' '+code)
    const name=`<span class="stockname"><b>${label}</b><small><span class="venue venue-${market}">${market} ${code}${suffix}</span>${missing?'':ageSlot(code,b)}</small></span>`
    return `<tr data-a="selectTicker" data-v="${code}" class="${selected===code?'q-last':''}"><td><div>${star}
       <button type="button" title="${label} · ${code}" aria-label="查看${label} ${code} 的行情" data-a="selectTicker" data-v="${code}">${name}</button>${alert}
       </div></td>${keys.map(k=>k==='spark'?`<td class="q-spark" data-spark="${code}">—</td>`:fieldCell(b,k,grid)).join('')}${edit?'<td class="q-action">'+button('remove',code,icon('minus',16),'q-remove','移除 '+code)+'</td>':''}</tr>`
  }).join('')
}
// Reuse rows by code so refreshes preserve focus and only repaint cells whose content changed.
export function patchGrid(body,codes,books,grid,options,empty){
  if(!codes.length){if(body.innerHTML!==empty)body.innerHTML=empty;return}
  const prior=new Map(Array.from(body.rows,row=>[row.dataset.v,row]))
  const scratch=document.createElement('tbody')
  let cursor=body.firstElementChild
  for(const code of codes){
    const html=gridRows([code],books,grid,options)
    let row=prior.get(code)
    if(!row||row._quote!==html){
      scratch.innerHTML=html
      const next=scratch.firstElementChild
      if(!row)row=next
      else if(row.cells.length!==next.cells.length)row.innerHTML=next.innerHTML
      else{
        const cells=Array.from(next.cells)
        cells.forEach((cell,i)=>{
          if(cell.dataset.spark&&cell.dataset.spark===row.cells[i].dataset.spark)return
          if(!cell.isEqualNode(row.cells[i]))row.cells[i].replaceWith(cell)
        })
      }
      row.className=next.className
      row._quote=html
    }
    prior.delete(code)
    if(row!==cursor)body.insertBefore(row,cursor)
    cursor=row.nextElementSibling
  }
  for(const row of prior.values())row.remove()
}
export function gridModes(grid){
  return Object.fromEntries(Object.entries(modes).filter(([k])=>k!=='custom'||grid.mode===k||grid.custom.join()!==presets.overview.slice(1).join()))
}
export const folderButton=title=>button('folders','','<span>'+esc(title)+'</span>'+icon('down',15),'folder-select',title+' · 切换或管理自选分组')
export const watchTools=edit=>edit?button('manage','','完成','link manage-done'):
  `<button type="button" class="watch-organize" data-watch-tools aria-expanded="false"
    aria-label="管理自选" title="自选排序、分组和移除">管理${icon('down',14)}</button>`
export function gridBar(group,count,grid,search,edit,own,heading=''){
  const valuation=S.info?.disclosedPB&&grid.mode==='value'
  return `<div class="q-toolbar">
    <div class="q-caption">${heading||`<h2>${own?folderButton(group):esc(group)} <small>${count} 只</small></h2>
      <div class="groupstats" id="groupStats"></div>`}</div>
    <div class="q-tools">${search}
      <div class="q-study">${button(valuation?'compareListValues':'compareQuotes','',icon('chart',16)+'<span>对比</span>','link',valuation?'按当前排序带入前 6 只股票，比较估值':'多股走势与估值对比')+
        button('batchMatch','',icon('target',16)+'<span>批量优选</span>','link','逐只筛选并验证策略')}</div>
      <div class="segment q-modes">${Object.entries(gridModes(grid)).map(([k,v])=>button('gridMode',k,v,k===grid.mode?'selected':'')).join('')}</div>
      ${button('gridSettings','',icon('sliders',16)+'<span>列设置</span>','btn q-columns','列设置 · 选择行情列和显示顺序')}
      ${!heading&&own?watchTools(edit):''}
      ${button('refresh','',icon('refresh',16),'iconbtn watch-reload','刷新行情')}</div>
    </div>`
}
export function gridFooter(grid,hasHK,issues,stamp=''){
  const reset=grid.order?button('watchSort','','恢复默认顺序','link'):''
  return `<span>${issues?'<span class="warntext">'+issues+' 只缺报</span>　':''}${reset}${reset?'　':''}点行看图，右键更多操作${grid.showRange?'　·　圆点表示日内价格位置':''}</span>
    <span>${stamp?'<strong class="q-dates">'+esc(stamp)+'</strong>　·　':''}${hasHK?'港股以港元计，可能延迟，排序未换汇　·　':''}成交量按股或份显示${stamp?'':'　·　缺失值排在最后'}</span>`
}
export function compactHeading(grid){
  const valuation=valueSide(grid),k=valuation?'pb':grid.metric
  const options=Object.fromEntries(Object.entries(labels).filter(([key])=>key!=='price'))
  const toggle=button('sideMode',valuation?'change':'pe',valuation?'行情':'估值','q-swap'+(valuation?' on':''),valuation?'显示最新价和涨跌幅':'同时显示 PE 和 PB')
  return '<div class="q-side-title">'+headerButton(grid,'name','名称')+toggle+'</div>'+
    (valuation?headerButton(grid,'pe','PE'):headerButton(grid,'price','最新价'))+
    `<div class="q-field">${headerButton(grid,k,({pe:'PE',quote_at:'时间',pe_static:'静 PE',pe_dynamic:'动 PE',float_cap:'流通值',float_shares:'流通股',ret5:'5 日',ret10:'10 日',ret20:'20 日',ret60:'60 日',ret180:'180 日',ytd:'今年',high52:'52 周高',low52:'52 周低',spread:'价差'})[k]||labels[k])}<label>${icon('down',12)}<select id="compactMetric" aria-label="切换侧栏指标">${opts(options,k)}</select></label></div>`
}
export function configureGrid(grid,apply){
  let draft=fields(grid).filter(k=>k!=='price')
  drawer('行情列设置',`<div class="drawer-body quote-editor">
    <section><h3>列表显示</h3><div class="q-options q-layout">
      <label><input id="qCompact" type="checkbox" ${grid.compact?'checked':''}>紧凑行距</label>
      <label><input id="qRange" type="checkbox" ${grid.showRange?'checked':''}>日内价格位置</label>
      <label><input id="qSpark" type="checkbox" ${grid.showSpark?'checked':''}>自选分时图</label></div>
      <p>价格下方的圆点表示日内位置。自选分时图按需加载，虚线为昨收参考价。</p></section>
    <section><h3>显示顺序</h3><p>名称和最新价固定在左侧。拖动或用左右箭头调整其余列。</p><div id="qSequence"></div></section>
    ${Object.entries(sets).map(([g,keys])=>`<section><h3>${g}</h3><div class="q-options">${keys.map(k=>
      `<label title="${esc(tips[k]||labels[k])}"><input type="checkbox" value="${k}" ${draft.includes(k)?'checked':''}>${labels[k]}</label>`).join('')}</div></section>`).join('')}
    <p>PE (TTM) 为滚动市盈率，PB 为市净率。亏损股排在盈利股之后。估值来自腾讯。港股 PB 缺失或滚动 PE 非正时，采用东方财富同日同价的 PB，无法核实时显示“—”。</p>
    </div><div class="drawer-foot"><button id="qReset" class="btn">恢复综合列</button>
    <button class="btn primary" id="qApply">应用</button></div>`,'仅影响看盘列表')
  const seq=$('#qSequence'),checks=$$('.quote-editor .q-options:not(.q-layout) input')
  function render(target){
    seq.innerHTML=draft.map(k=>`<button type="button" data-key="${k}" draggable="true" title="左右移动，按 Delete 移除">${labels[k]}<span aria-hidden="true">×</span></button>`).join('')||'<small>仅显示名称和最新价</small>'
    checks.forEach(el=>el.checked=draft.includes(el.value))
    if(target)seq.querySelector('[data-key="'+target+'"]')?.focus()
  }
  const move=(k,n)=>{
    if(n<0||n>=draft.length||!draft.includes(k))return
    draft.splice(draft.indexOf(k),1);draft.splice(n,0,k);render(k)
  }
  const drop=k=>{draft=draft.filter(v=>v!==k);render()}
  $('.quote-editor').onchange=e=>{
    if(!checks.includes(e.target))return
    if(e.target.checked){draft.push(e.target.value);render()}
    else drop(e.target.value)
  }
  seq.onclick=e=>{if(e.target.matches('span'))drop(e.target.parentElement.dataset.key)}
  seq.onkeydown=e=>{
    const k=e.target.dataset.key
    if(e.key==='Delete')drop(k)
    if(['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();move(k,draft.indexOf(k)+(e.key==='ArrowLeft'?-1:1))
    }
  }
  let held
  seq.ondragstart=e=>{held=e.target.closest('button')?.dataset.key}
  seq.ondragover=e=>e.preventDefault()
  seq.ondrop=e=>{e.preventDefault();move(held,draft.indexOf(e.target.closest('button')?.dataset.key));held=null}
  $('#qReset').onclick=()=>{draft=presets.overview.slice(1);render()}
  $('#qApply').onclick=()=>{
    const layout={compact:$('#qCompact').checked,showRange:$('#qRange').checked,showSpark:$('#qSpark').checked}
    $('#drawer').close()
    apply(draft,layout)
  }
  render()
}
