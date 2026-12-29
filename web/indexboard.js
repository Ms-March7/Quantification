import {quoteIssue} from './quoteclock.js'
// The market prefix is part of an index ID. Stock and ETF keys remain numeric.
import {S,$,api,button,cash,css,date,empty,esc,ext,icon,notify,num,opts,signed,tag,tone} from './ui.js'
import {lots} from './livechart.js'
import {qualifiedCode} from './watchlist.js'
import {bindOrder,indexStars,moveItem,starButton} from './stars.js'

const orders={amount:'成交额 ↓',up:'涨幅优先',down:'跌幅优先',price:'最新价 ↓',volume:'成交量 ↓',code:'代码 ↑'}
const pct=b=>b?.prev>0&&b.last>0?(b.last/b.prev-1)*100:null
const pctText=move=>move==null?'—':signed(move)+'%'
const norm=s=>s.normalize('NFKC').trim().replace(/[\s·\-]/g,'').toLowerCase()
const titleAt=b=>b?.quote_at?' · '+b.quote_at.slice(0,19).replace('T',' ')+(quoteIssue(b)||b.delayed?' · 时间待核':''):''
const priceText=b=>b?.last>0?num(b.last):'—'
const symbolText=item=>item.symbol.slice(2)
const more=item=>{
  const id=symbolText(item)
  if(item.mode==='hk')return ext('https://www.hsi.com.hk/schi/indexes/all-indexes/'+id.toLowerCase(),'恒生指数公司')
  if(item.provider==='BSE')return ext('https://www.bse.cn/bse_indices_news/200013831.html?flag=bse_bz50','北交所')
  if(item.provider==='CNI')return ext('https://www.cnindex.com.cn/module/index-detail.html?act-menu=2&activeName=2&indexCode='+id,'国证指数')
  if(item.provider==='SSE')return ext('https://etf.sse.com.cn/fundlist/','上交所基金列表')
  return ext('https://www.csindex.com.cn/#/indices/family/detail?indexCode='+id,'中证指数')
}
export function supportedPeriod(item,p){
  if(['day','week','month'].includes(p))return p
  if(p==='line'&&item.mode!=='daily'||item.mode==='cn'&&/^m(1|5|15|30|60)$/.test(p))return p
  return 'day'
}
export function indexRoute(item,period,selected){
  const fund=item.funds.find(f=>f.code===selected)
  const p=supportedPeriod(fund?{mode:'cn'}:item,period)
  return '#live/index/'+item.symbol+'/'+p+(fund?'/'+fund.code:'')
}
export function indexMatches(items,query='',section='',includeFunds=true){
  const key=qualifiedCode(norm(query)),hits=[]
  for(const item of items){
    if(section&&section!==item.group)continue
    const name=norm(item.name),code=symbolText(item).toLowerCase()
    const words=(item.keywords||'').split(' ')
    const alias=/^(?:sz)?(399\d{3})$/.exec(key)
    const exact=key&&(name===key||code===key||item.symbol.toLowerCase()===key||alias&&words.includes(alias[1]))
    const direct=!key||exact||[name,item.symbol,item.group||'',...words].some(s=>norm(s).includes(key))
    if(direct)hits.push({item,value:item.symbol,rank:exact?0:1})
    if(includeFunds&&key&&(!direct||key.length>=4)){
      for(const f of item.funds){
        if(f.code.includes(key)||norm(f.name).includes(key))hits.push({item,fund:f,value:item.symbol+'/'+f.code,rank:f.code===key?0:2})
      }
    }
  }
  return key?hits.sort((a,b)=>a.rank-b.rank):hits
}
export function sortFunds(funds,books,order){
  const value=b=>order==='price'?b?.last:order==='up'||order==='down'?pct(b):order==='volume'?b?.volume:b?.amount
  return funds.slice().sort((a,b)=>{
    const tie=a.code.localeCompare(b.code)
    if(order==='code')return tie
    const x=value(books.get(a.code)),y=value(books.get(b.code))
    if(x==null||y==null)return (x==null)-(y==null)||tie
    return (order==='down'?x-y:y-x)||tie
  })
}
function update(el,html){
  if(!el||el._render===html)return
  const {scrollLeft,scrollTop}=el,active=el.contains(document.activeElement)?document.activeElement.dataset:null
  el._render=html
  css(el,html)
  if(active?.a)Array.from(el.querySelectorAll('button')).find(b=>b.dataset.a===active.a&&b.dataset.v===active.v)?.focus({preventScroll:true})
  el.scrollLeft=scrollLeft;el.scrollTop=scrollTop
}
function reveal(box,row){
  if(!box||!row)return
  const a=row.getBoundingClientRect(),b=box.getBoundingClientRect()
  if(a.top<b.top||a.bottom>b.bottom)box.scrollTop+=a.top-b.top-(b.height-a.height)/2
  if(a.left<b.left||a.right>b.right)box.scrollLeft+=a.left-b.left-(b.width-a.width)/2
}
// Same-snapshot position inside today's high/low. Never infer an intraday path.
export function sessionRange(book){
  if(!book||book.delayed||![book.high,book.low,book.last].every(Number.isFinite))return null
  const {high,low,last}=book
  if(low<=0||high<=low||last<low||last>high)return null
  return Math.round((last-low)/(high-low)*100)
}
export function marketStrip(el,rows,quotes,selected,closes,revealId){
  const map=new Map(quotes.map(b=>[b.code,b]))
  const n=rows.length
  const newest=rows.map(i=>map.get(i.symbol)?.quote_at?.slice(0,10)||'').sort().at(-1)
  const columns=max=>n?Math.ceil(n/Math.ceil(n/max)):1
  el.style.setProperty('--ix-count',columns(8))
  el.style.setProperty('--ix-small',columns(4))
  el.classList.toggle('few',n<=5)
  el.classList.toggle('many',n>8)
  const focus=revealId||(selected!==el.dataset.current?selected:null)
  el.dataset.current=selected||''
  el.classList.toggle('none',!n)
  el.classList.add('index-strip')
  if(!n){
    update(el,'<span class="empty-strip">已隐藏指数</span>')
    return
  }
  update(el,rows.map(i=>{
    const b=map.get(i.symbol)||closes.get(i.symbol)?.book,move=pct(b)
    const unavailable=!b&&closes.get(i.symbol)?.failed
    const dated=i.mode==='daily'||b?.quote_at&&b.quote_at.slice(0,10)!==newest
    const level=dated||quoteIssue(b)||i.name.length>6?null:sessionRange(b)
    const gauge=level==null?'':`<i aria-hidden="true" class="ix-range ${tone(move)}" style="--level:${level}%"></i>`
    const description=level==null?'':` · 日内低点 ${num(b.low)}　高点 ${num(b.high)} · 圆点表示最新点位在高低区间的位置`
    const hint=i.name+' '+symbolText(i)+titleAt(b)+(unavailable?' · 收盘数据暂缺':'')+description+' · 查看走势和对应 ETF'
    return `<button class="ix-tile" data-a="openIndex" data-v="${i.symbol}" aria-current="${selected===i.symbol}" title="${esc(hint)}">
      <span><span>${esc(i.name)}</span>${gauge}${dated?'<em class="daily-label">'+(b?.quote_at?.slice(5,10)||(unavailable?'暂缺':'收盘'))+'</em>':quoteIssue(b)||b?.delayed?'<em>待核</em>':''}</span>
      <b class="${tone(move)}">${priceText(b)}</b><small class="${tone(move)}">${pctText(move)}</small></button>`
  }).join(''))
  if(focus)reveal(el,el.querySelector('[data-v="'+focus+'"]'))
}
export function indexSummary(item,b){
  const move=pct(b),delta=move==null?null:b.last-b.prev,hk=item.mode==='hk'
  const daily=item.closeOnly
  const venue=item.symbol==='sz399001'?'深市':''
  const pair=(label,v,cls='')=>`<div><span>${label}</span><strong class="${cls}">${v}</strong></div>`
  const price=(label,x)=>pair(label,x?num(x):'—',x&&b?.prev?tone(x-b.prev):'')
  const amplitude=b?.high&&b?.low&&b.prev>0?num(100*(b.high-b.low)/b.prev)+'%':'—'
  const kind=item.symbol==='sh000680'?'全收益':item.symbol==='sh000681'?'价格指数':hk?'港股指数':'指数'
  return `<div class="quote-top index-summary"><div>
    <div class="quote-name"><h2 title="${esc(item.name)}">${esc(item.name)}</h2>${tag(kind,'soft')}<span>${symbolText(item)}</span>${starButton('indexStar',item.symbol,item.name,indexStars.has(item.symbol),'title-star')}</div>
    <div class="last ${tone(delta)}"><b>${priceText(b)}</b><div><span>${signed(delta)}</span><span>${pctText(move)}</span></div></div>
    </div><div class="stat-grid">
      ${daily?'':price('今开',b?.open)+price('最高',b?.high)+price('最低',b?.low)}${price('昨收',b?.prev)}
      ${pair(venue+'成交额'+(hk?' · 港元':''),cash(b?.amount))}${!hk?pair(venue+'成交量',lots(b?.volume)):''}
      ${daily?'':pair('振幅',amplitude)}${pair('跟踪 ETF',item.funds.length?item.funds.length+' 只':'—')}
    </div></div>`
}
function starTabs(action,active,n){
  const tab=(key,title,pressed)=>`<button data-a="${action}" data-v="${key}" class="${pressed?'selected':''}" aria-pressed="${pressed}">${title}</button>`
  return tab('all','全部',!active)+tab('stars',icon('star',14)+'已标星 <small>'+n+'</small>',active)
}
function sortLink(group,n){
  return n>1?button('starred',group,icon('sort',14)+'排序','link','拖动或点击上下箭头调整顺序'):'名称'
}
function indexRow(hit,books,active,selected,missing,ranked,saved){
  const {item,fund,value}=hit
  if(fund)return `<div class="idx-entry"><button class="idx-hit" data-a="openIndex" data-v="${value}" aria-current="${selected===fund.code}">
    <span><b>${esc(fund.name)}</b><small>${fund.code}　跟踪 ${esc(item.name)}</small></span></button>${starButton('watchStar',fund.code,fund.name,saved)}</div>`
  const b=books.get(item.symbol),move=pct(b),closing=item.mode==='daily'
  const note=closing?b?' · '+b.quote_at.slice(5,10):missing?' · 暂缺':item.closeOnly?' · 收盘':' · 日 K':quoteIssue(b)||b?.delayed?' · 待核':''
  const drag=ranked?' draggable="true" data-rank="'+value+'"':''
  return `<div class="idx-entry"${drag}><button class="idx-row" data-a="openIndex" data-v="${value}" aria-current="${active===item.symbol}"
    title="${esc(item.name+' '+symbolText(item)+titleAt(b)+(closing?' · 收盘数据':''))}">
    <span><b>${esc(item.name)}</b><small>${symbolText(item)}${note}</small></span>
    <strong class="${tone(move)}">${priceText(b)}</strong><span class="${tone(move)}">${pctText(move)}</span>
    </button>${starButton('indexStar',value,item.name,indexStars.has(value))}</div>`
}
function fundRow(f,b,selected,saved,order,ranked){
  const move=pct(b)
  const extra=order==='volume'?lots(b?.volume):cash(b?.amount)
  const title=f.name+' '+f.code+titleAt(b)+' · '+(order==='volume'?'成交量':'成交额')+' '+extra
  const drag=ranked?' draggable="true" data-rank="'+f.code+'"':''
  return `<div class="fund-row" data-fund="${f.code}" aria-current="${selected===f.code}"${drag}>
    <button data-a="selectTicker" data-v="${f.code}" title="${esc(title)}">
      <span><b>${esc(f.name)}</b><small>${f.code}　${extra}</small></span>
      <span class="fund-price ${tone(move)}"><strong>${num(b?.last,3)}</strong><small>${pctText(move)}</small></span>
    </button>${starButton('watchStar',f.code,f.name,saved)}</div>`
}

export class IndexBoard{
  constructor(){
    this.items=[]
    this.section=''
    this.query=''
    this.order='amount'
    this.starred=false
    try{this.starred=sessionStorage.getItem('gl.indexTab')==='stars'}catch{}
    this.bookOpen=false
    this.closes=new Map()
    this.pending=new Set()
    this.back='#live/list/my'
    this.last=''
  }
  catalog(info){
    this.items=info.benchmarks||[]
    this.asOf=info.fundsAsOf
  }
  get(symbol){return this.items.find(i=>i.symbol===symbol)}
  parent(code){return this.items.find(i=>i.funds.some(f=>f.code===code))}
  showStars(on){
    this.starred=on
    try{sessionStorage.setItem('gl.indexTab',on?'stars':'all')}catch{}
  }
  onlyStars(){return this.starred&&!this.query.trim()}
  hits(){
    if(!this.onlyStars()){
      const list=this.customList&&!this.query.trim()?this.customList.map(id=>this.get(id)).filter(Boolean):this.items
      return indexMatches(list,this.query,this.section)
    }
    return indexMatches(indexStars.ids.map(id=>this.get(id)).filter(Boolean))
  }
  savedFunds(L){
    const funds=new Map(L.index.funds.map(f=>[f.code,f]))
    return L.personal.map(code=>funds.get(code)).filter(Boolean)
  }
  funds(L){return this.order==='stars'?this.savedFunds(L):sortFunds(L.index.funds,L.books,this.order)}
  start(item,selected){
    if(this.last!==item.symbol&&this.order==='stars')this.order=this.lastOrder||'amount'
    this.last=item.symbol
    this.bookOpen=false
    if(!this.hits().some(h=>h.item===item)){
      this.section='';this.query='';this.position=0
      if(!indexStars.has(item.symbol))this.showStars(false)
    }
    this.align=true;this.alignFund=selected!==item.symbol
  }
  stop(){
    const list=$('#idxRows')
    if(list)this.position=list.scrollTop
    this.observer?.disconnect();this.observer=null
  }
  sidebar(){
    const sections={'':'全部分类',...Object.fromEntries(this.items.map(i=>[i.group,i.group]))}
    return `<aside class="panel watchlist idx-list" aria-label="指数目录">
      <div class="idx-heading"><h2>指数 <small id="idxCount"></small></h2>
        <div id="idxTabs" class="segment star-switch" aria-label="指数列表"></div></div>
      <label class="idx-find">${icon('search',16)}<input type="search" id="idxFind" maxlength="30" autocomplete="off"
        value="${esc(this.query)}" placeholder="指数、ETF 或公司名" aria-label="查找指数、ETF 或公司" aria-controls="idxSuggest" aria-expanded="false"></label>
      <div id="idxSuggest" hidden></div>
      <div class="idx-label"><div>
        <select id="idxSection" aria-label="指数分类">${opts(sections,this.section)}</select>
        <span id="idxSort" hidden></span></div>
        <span>点位</span><span>涨跌幅</span></div>
      <div id="idxRows" class="idx-scroll"></div></aside>`
  }
  change(L,key,value){
    if(key==='etfOrder'){
      if(!Object.hasOwn(orders,value)&&value!=='stars')return
      if(this.order!=='stars'&&value==='stars')this.lastOrder=this.order
      this.order=value
      const el=$('#fundRows')
      if(el)el.scrollTop=0
      this.alignFund=L.selected!==L.index.symbol
      this.paintFunds(L)
      return
    }
    if(key==='idxTab'){
      this.showStars(value==='stars')
      this.query=this.section=''
    }
    if(key==='idxSection')this.section=value
    if(key==='idxFind')this.query=value
    if(key==='resetIndex'||key==='idxFind'&&value.trim())this.section=''
    if(key==='resetIndex')this.query=''
    $('#idxFind').value=this.query;$('#idxSection').value=this.section
    $('#idxRows').scrollTop=0;$('#idxRows').scrollLeft=0;this.position=0
    this.paintList(L)
  }
  paintList(L){
    const box=$('#idxRows')
    if(!box)return
    if(box.classList.contains('sorting'))return
    const hits=this.hits(),books=new Map(L.books),stars=this.onlyStars()
    for(const [key,{book}] of this.closes)if(book&&!books.has(key))books.set(key,book)
    const count=hits.filter(h=>!h.fund).length
    update($('#idxTabs'),starTabs('idxTab',stars,indexStars.ids.length))
    $('#idxSection').hidden=stars||!!this.query.trim()
    const sort=$('#idxSort')
    sort.hidden=!$('#idxSection').hidden
    update(sort,stars?sortLink('indices',count):'搜索结果')
    $('.idx-label').classList.toggle('no-index',(!count&&!!this.query.trim())||!hits.length)
    $('#idxCount').textContent=stars?'':this.query.trim()?hits.length+' 项':count+' 个'
    const ranked=stars&&count>1
    if(!box.ondrop)bindOrder(box,(id,step)=>{
      const ids=indexStars.ids,next=moveItem(ids,id,step)
      if(next===ids)return
      try{indexStars.reorder(next)}
      catch(e){notify(e.message);return}
      this.paintList(L)
      const row=box.querySelector('[data-rank="'+id+'"]')
      row?.querySelector('.idx-row')?.focus({preventScroll:true})
      reveal(box,row)
    })
    let heading=''
    const html=hits.map(h=>{
      const group=stars||this.customList||this.section||this.query.trim()?'':h.item.group
      const title=group!==heading?' <h3>'+esc(group)+'</h3>':''
      heading=group
      return title+indexRow(h,books,L.index.symbol,L.selected,this.closes.get(h.item.symbol)?.failed,ranked,h.fund&&L.personal.includes(h.fund.code))
    }).join('')||(stars?
      '<div class="idx-empty star-empty">'+icon('star',25)+'<strong>还没有标星指数</strong><span>点指数旁的星星，就能放到这里</span>'+button('idxTab','all','浏览全部指数','link')+'</div>':
      this.customList?.length===0&&!this.query.trim()?
      '<div class="idx-empty">栏目内还没有指数'+button('sections','index','添加指数','link')+'</div>':
      '<div class="idx-empty">没有匹配的指数或基金'+button('idxTab','all','查看全部','link')+'</div>')
    const changed=box._render!==html
    update(box,html)
    if(this.align){
      box.scrollTop=this.position||0
      reveal(box,box.querySelector('[aria-current=true]'))
      this.align=false
    }
    if(changed||!this.observer)this.observeCloses(L,box)
  }
  // Request only visible day-close records and share them with the configurable strip.
  // Check again when a queued request starts. Fast scrolling should not fetch the whole catalog.
  visible(key){
    for(const id of ['marketIndex','idxRows']){
      const box=$('#'+id)
      const item=box?.querySelector('[data-v="'+key+'"]')
      if(!item)continue
      const row=item.getBoundingClientRect(),frame=box.getBoundingClientRect()
      if(row.bottom>frame.top&&row.top<frame.bottom&&row.right>frame.left&&row.left<frame.right)return true
    }
    return false
  }
  loadClose(L,key,paintStrip){
    const cached=this.closes.get(key)
    if(L.stopped||document.hidden||L.selected===key||this.pending.has(key)||L.books.has(key)||cached?.until>Date.now())return
    this.pending.add(key)
    this.closeQueue=(this.closeQueue||Promise.resolve()).then(async()=>{
      try{
        if(L.stopped||document.hidden||L.selected===key||L.books.has(key)||!this.visible(key))return
        const book=await api('index-close?code='+key).catch(()=>null)
        const value=book||cached?.book
        this.closes.set(key,{book:value,failed:!book,until:Date.now()+(book?600000:180000)})
        if(!L.stopped&&L.index&&$('#idxRows'))this.paintList(L)
        if(!L.stopped)paintStrip?.()
      }finally{this.pending.delete(key)}
    })
  }
  observeCloses(L,box){
    const rows=box.querySelectorAll('[data-v^="cs"].idx-row,[data-v^="cn"].idx-row')
    // Some browsers defer the first intersection callback. Prime only visible rows.
    // loadClose also checks visibility when dequeuing and deduplicates in-flight requests.
    for(const row of rows)if(this.visible(row.dataset.v))this.loadClose(L,row.dataset.v,this.paintStrip)
    if(!globalThis.IntersectionObserver)return
    this.observer?.disconnect()
    this.observer=new IntersectionObserver(entries=>{
      if(!box.isConnected||L.stopped)return
      for(const {isIntersecting,target} of entries)if(isIntersecting&&target.isConnected)
        this.loadClose(L,target.dataset.v,this.paintStrip)
    },{root:box})
    rows.forEach(el=>this.observer.observe(el))
  }
  fundPanel(L){
    const item=L.index,n=item.funds.length
    const also={sz399106:'sz399001',sh000985:'sh000510',cn980138:'sz980017',cs931723:'cs931160',cn980115:'sz980030'}[item.symbol]
    const nearby=also&&this.get(also)
    const head=`<div class="idx-heading"><h2>对应 ETF <small>${n? n+' 只':''}</small></h2>
      ${n?'<div id="fundStars" class="segment star-switch" aria-label="对应 ETF 列表"></div>':''}</div>`
    const body=n?`<div id="fundStamp" hidden></div><div class="fund-label"><div>
      <select aria-label="ETF 排序" id="etfOrder">${opts(orders,this.order)}</select>
      <span id="fundSort" hidden></span></div><span>价格 / 涨跌幅</span></div>
      <div id="fundRows" class="idx-scroll"></div>`:
      `<div class="idx-empty">${icon('search',24)}<strong>暂未核到直接跟踪的场内 ETF</strong>
      <span>${nearby?'可切换到其他指数查看基金':'可在左侧选择其他指数'}</span>
      ${nearby?button('openIndex',also,'切换到'+esc(nearby.name)+icon('right',14),'link'):''}</div>`
    const pick=S.info?.library?.baskets[item.symbol]
    const foot=pick?button('page','pool/industry/'+item.symbol,'选成分股 '+pick.size+icon('right',13),'link','查看指数成分并筛选'):'<span>基金目录 · '+date(this.asOf)+'</span>'
    return head+body+`<div class="fund-foot">${foot}${more(item)}</div>`
  }
  paintFunds(L){
    const el=$('#fundRows')
    if(!el||el.classList.contains('sorting'))return
    const today=L.books.get(L.index.symbol)?.quote_at||L.data?.reference?.quote_at
    const dates=[...new Set(L.index.funds.map(f=>L.books.get(f.code)?.quote_at?.slice(0,10)).filter(Boolean))].sort()
    const stamp=$('#fundStamp')
    const missing=L.packet?L.index.funds.filter(f=>!L.books.has(f.code)).length:0
    const notes=[]
    if(dates.length&&(L.index.mode==='hk'||dates.length>1||today&&today.slice(0,10)!==dates[0]))
      notes.push('ETF 行情 '+dates.map(d=>d.slice(5)).join(' / ')+' · 人民币')
    if(missing)notes.push(missing+' 只报价暂缺')
    if(stamp){stamp.hidden=!notes.length;stamp.textContent=notes.join(' · ')}
    const saved=this.savedFunds(L),stars=this.order==='stars'
    update($('#fundStars'),starTabs('etfTab',stars,saved.length))
    $('#etfOrder').hidden=stars
    if(!stars)$('#etfOrder').value=this.order
    $('#fundSort').hidden=!stars
    update($('#fundSort'),sortLink('funds/'+L.index.symbol,saved.length))
    if(!el.ondrop)bindOrder(el,async(id,step)=>{
      const ids=this.savedFunds(L).map(f=>f.code)
      const next=moveItem(ids,id,step)
      if(next===ids||this.order!=='stars')return
      try{await this.reorderFunds(next)}
      catch(e){notify(e.message);return}
      if(!el.isConnected)return
      const row=el.querySelector('[data-rank="'+id+'"]')
      row?.querySelector('button')?.focus({preventScroll:true})
      reveal(el,row)
    })
    $('.fund-label').hidden=stars&&!saved.length
    const rows=stars?saved:this.funds(L)
    update(el,rows.map(f=>fundRow(f,L.books.get(f.code),L.selected,L.personal.includes(f.code),this.order,stars&&rows.length>1)).join('')||
      '<div class="idx-empty star-empty">'+icon('star',25)+'<strong>这个指数还没有标星 ETF</strong><span>点基金旁的星星，加入我的自选</span>'+button('etfTab','all','浏览对应 ETF','link')+'</div>')
    if(this.alignFund){
      reveal(el,el.querySelector('[aria-current=true]'))
      if(L.packet)this.alignFund=false
    }
  }
  right(L,b,depth){
    const el=$('#depth'),child=L.selected!==L.index.symbol
    const showDepth=child&&this.bookOpen
    const key=[L.index.symbol,child,showDepth].join('/')
    if(el.dataset.layout!==key){
      el.dataset.layout=key
      el.classList.toggle('show-depth',showDepth)
      const tabs=child?`<div class="fund-tabs">
        <button data-a="fundTab" data-v="funds" aria-pressed="${!showDepth}">跟踪基金</button>
        <button data-a="fundTab" data-v="depth" aria-pressed="${showDepth}">五档盘口</button></div>`:''
      css(el,tabs+(showDepth?'<div class="fund-depth"></div>':this.fundPanel(L)))
      if(child)this.alignFund=true
    }
    if(showDepth)update($('.fund-depth'),b?depth(b):empty('暂无五档报价'))
    else this.paintFunds(L)
  }
}
