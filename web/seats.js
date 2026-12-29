import {S,$,api,cash,date,empty,esc,ext,icon,main,num,pageTitle,pct,tone} from './ui.js'

const source='https://data.eastmoney.com/stock/tradedetail.html'
const btn=(action,key,label,cls='',attrs='')=>`<button type="button" class="${cls}" data-seat="${action}" data-id="${esc(key)}" ${attrs}>${label}</button>`
const money=(n,sign=false)=>(sign&&n>0?'+':'')+cash(n)
const amount=(n,cls='',sign=false)=>`<b class="${cls}" title="${n==null?'未披露':num(n)+' 元'}">${money(n,sign)}</b>`
const stockName=r=>`<span class="st-name"><b>${esc(r.name)}</b><small>${r.market} ${r.code}</small></span>`
const width=(v,max)=>max>0&&v?Math.max(.5,100*Math.abs(v)/max).toFixed(2):0
const special=r=>r.kind==='groups'?'投资者分类':r.kind==='credit'?'融资融券':''
export const seatReason=r=>special(r)||r.reasons[0].replaceAll('涨跌幅限制','').match(/换手率|振幅|上涨|下跌|涨幅|跌幅|新股/)?.[0]||'交易异动'
const branchKey=r=>r.id+'@'+r.name

export function rankSeats(items,query,order,asc){
  const term=query.trim().toLowerCase()
  return items.filter(r=>!term||[r.name,r.code,...r.reasons||[]].join(' ').toLowerCase().includes(term))
    .sort((a,b)=>{
      if(a[order]==null||b[order]==null)return Number(a[order]==null)-Number(b[order]==null)
      return (a[order]-b[order])*(asc?1:-1)
    })
}

function disclosure(r,rows,offices){
  const alternate=rows.find(i=>i.code===r.code&&i.period!==r.period)
  const swap=alternate?btn('stock',alternate.id,`查看${alternate.period==='day'?'单日榜':'多日榜'}${icon('right',13)}`,'link'):''
  const label=special(r)
  const max=Math.max(1,...[...r.buyers,...r.sellers].map(x=>x.amount))
  function side(entries,isBuy){
    const name=isBuy?'买':'卖',color=isBuy?'up':'down'
    const entriesHtml=entries.map((s,i)=>{
      const id=offices.get(branchKey(s))
      const link=id!=null&&r.period==='day'&&!label
      const content=`<em>${i+1}</em><span title="${esc(s.name)}">${esc(s.name)}</span>
        <span class="st-size" style="--w:${width(s.amount,max)}%">${amount(s.amount)}</span>${link?icon('right',13):''}`
      return link?btn('office',id,content,'st-line',`title="查看${esc(s.name)}的单日上榜个股"`):`<div class="st-line">${content}</div>`
    }).join('')
    return `<section class="st-side st-${color}"><h3>${name}${label?'方':'榜'} <small>${entries.length} ${label?'项':'席'}</small><small>${name}${isBuy?'入':'出'}额</small></h3>
      ${entriesHtml||'<p class="st-muted">暂无该侧明细</p>'}</section>`
  }
  const compare=!label&&r.buy!=null&&r.sell!=null&&r.buy+r.sell>0
  return `<header class="st-inspect">
      <div>${stockName(r)}<span class="${tone(r.change)}">${num(r.close)}　${pct(r.change)}</span></div>
      ${btn('quote',r.code,icon('bars',15)+'查看行情','btn')}
    </header>
    <div class="st-disclosure">
      <div class="st-caption"><b>${r.period==='day'?'单日榜':'多日榜'}${label?' · '+label:''}</b>${swap}</div>
      <ul>${r.reasons.map(t=>`<li>${esc(t)}</li>`).join('')}</ul>
    </div>
    <div class="st-totals">
      <div><small>榜单买入</small>${amount(r.buy,'up')}</div>
      <div><small>榜单卖出</small>${amount(r.sell,'down')}</div>
      <div><small>榜单净额</small>${amount(r.net,tone(r.net),true)}</div>
    </div>
    ${compare?`<div class="st-meter"><i style="width:${width(r.buy,r.buy+r.sell)}%"></i></div>`:''}
    ${label?`<p class="st-note">${r.kind==='groups'?'投资者类别存在包含关系，金额不可相加。':'融资融券专项披露，单边金额不作为榜单净额。'}</p>`:''}
    ${side(r.buyers,true)}${side(r.sellers,false)}`
}

function coverage(office,stocks){
  const rows=office.stocks.slice().sort((a,b)=>Math.max(b.buy,b.sell)-Math.max(a.buy,a.sell))
  const max=Math.max(...rows.flatMap(r=>[r.buy,r.sell]))
  return `<header class="st-office-title"><small>单日上榜 · ${office.count} 只</small><h2>${esc(office.name)}</h2></header>
    <div class="st-totals st-sums"><div><small>买榜买入额</small>${amount(office.buy,'up')}</div>
    <div><small>卖榜卖出额</small>${amount(office.sell,'down')}</div></div>
    <div class="st-grid st-coverage"><span>关联个股</span><span>买入额</span><span>卖出额</span><span></span></div>
    ${rows.map(r=>{
      const s=stocks.get(r.code)
      return btn('stock',s.id,`${stockName(s)}
        <span class="st-size st-up" style="--w:${width(r.buy,max)}%">${amount(r.buy)}</span>
        <span class="st-size st-down" style="--w:${width(r.sell,max)}%">${amount(r.sell)}</span>${icon('right',14)}`,'st-grid st-coverage')
    }).join('')}
    <p class="st-muted">仅统计该部门分别进入买榜、卖榜时披露的金额。未上该侧榜单显示为 — 。</p>`
}

function notes(packet){
  return `<footer class="st-notes">
    <details><summary>统计口径</summary>
      <p>榜单按沪深北 A 股披露日归集。单日和多日分列，涨跌幅取披露当日。同一股票同一口径、金额一致的多条理由合并显示。榜单净额使用来源汇总值，不代表全市场资金流。净额为零或未披露的记录不计入净买卖比例。</p>
      <p>买榜仅列买入额，卖榜仅列卖出额，买卖双方可能有相同席位。榜单汇总值还可能包含对侧成交，因此不能直接用下方两列相减还原。</p>
      <p>沪、深、北分别按已披露的股票代码去重。横线表示暂未收到该市场记录，可能仍在更新。席位按来源实际列示，少于五席时不补足。最近披露日随数据源更新。${S.info?.seatRefresh?'手动刷新共用 15 秒内的结果。':'当前服务会复用本机缓存。'}</p>
      <p>活跃营业部按单日覆盖股票数排序，仅计可识别的营业部、分公司及总部。机构专用、股通、融资融券专项、投资者分类和多日榜不参与汇总。${packet.excluded?`另有 ${packet.excluded} 只单日金额口径不同，未计入。`:''}</p>
    </details>
    <span>同一席位可能对应多位客户，无法据此确定游资身份。</span>
    <span>${ext(source,'东方财富 · 龙虎榜')}　${esc(packet.fetched.slice(0,16).replace('T',' '))} 采集</span>
  </footer>`
}

export function renderSeats(code,go){
  const epoch=S.epoch
  let packet,request,view='day',order='net',asc=false,query='',current='',selected='',stop=false
  let grouped,offices,stocks,visible,byId
  S.assetCode=S.assetModel=null
  main().innerHTML='<div class="invest seats"></div>'
  const root=$('.seats',main())
  const section=(mode)=>mode==='branches'?'活跃营业部':mode==='day'?'单日榜':'多日榜'
  const isOffice=()=>view==='branches'
  const key=r=>isOffice()?String(offices.get(branchKey(r))):r.id
  const heading=(day,data)=>{
    const numbers=data?.markets||(data?.rows&&Object.fromEntries(['SH','SZ','BJ'].map(k=>
      [k,new Set(data.rows.filter(r=>r.market===k).map(r=>r.code)).size])))
    const covered=numbers?['沪','深','北'].map((name,i)=>name+' '+(numbers[['SH','SZ','BJ'][i]]||'—')).join('　'):''
    const release=data?.rows.length&&data.day===data.today?'今日分批披露':'披露日'
    return pageTitle('游资观察',`A 股龙虎榜 <em>·</em> ${day?release+' '+date(day):'盘后交易公开信息'}
        ${covered?`<span class="st-markets" title="各市场已披露的股票数，横线表示尚未收到该市场记录">${covered}</span>`:''}`,
    `<a class="btn" href="#strategies">${icon('left',15)}策略库</a>
      <div class="st-date"><label>${icon('calendar',15)}${esc(day)||'选择日期'}
      <input type="date" aria-label="披露日期" value="${esc(day)}" max="${packet?.today||''}"></label>
     ${btn('date','','最新','', 'title="查看最近披露日"')}</div>
     ${data?btn('refresh','',icon('refresh',16),'iconbtn','aria-label="重新核对披露" title="重新核对披露，保留筛选与选择"'):''}`)
  }
  const warning=message=>`<div class="st-alert" role="status">${icon('info',15)}${esc(message)}</div>`
  function legend(items){
    if(isOffice())return `<span>单日覆盖 ${items.length} 家</span><span>仅计买榜买入、卖榜卖出</span>`
    const pos=items.filter(r=>r.net>0).length,neg=items.filter(r=>r.net<0).length,total=pos+neg
    return `<span>${view==='day'?'单日':'多日'} ${new Set(items.map(r=>r.code)).size} 只</span>
      <span class="up">净买入 ${pos}</span><div class="st-meter ${total?'':'st-quiet'}"><i style="width:${width(pos,total)}%"></i></div>
      <span class="down">净卖出 ${neg}</span>`
  }
  function drawList(reset=false){
    const list=$('.st-list',root)
    const top=reset?0:list.scrollTop
    const branch=isOffice(),items=grouped[view]
    visible=rankSeats(items,query,order,asc)
    const max=Math.max(1,...visible.map(r=>Math.abs(r.net||0)))
    const sort=(field,label)=>btn('sort',field,label+(order===field?(asc?' ↑':' ↓'):''),order===field?'st-sorted':'',`aria-label="按${label}排序"`)
    const columns=branch?`<span>营业部 / 分支机构</span>${sort('count','股票数')}${sort('buy','买榜买入')}${sort('sell','卖榜卖出')}`:
      `<span>上榜个股</span>${sort('change','当日涨跌')}${sort('net','榜单净额')}<span>上榜原因</span>`
    const html=visible.map(r=>{
      const id=key(r)
      const content=branch?`<span class="st-branch" title="${esc(r.name)}">${esc(r.name)}</span><b>${r.count}</b>${amount(r.buy,'up')}${amount(r.sell,'down')}`:
        `${stockName(r)}<span class="${tone(r.change)}">${pct(r.change)}</span><span class="st-net">
        <i class="st-delta ${tone(r.net)}" style="--w:${width(r.net,max)/2}%"></i>${amount(r.net,tone(r.net),true)}</span>
        <span class="st-reason" title="${esc(r.reasons.join(' · '))}">${seatReason(r)}${r.reasons.length>1?' +'+(r.reasons.length-1):''}</span>`
      return btn('row',id,content,'st-grid st-row',`aria-pressed="${selected===id}"`)
    }).join('')
    $('.st-stats',root).innerHTML=legend(visible)
    if(!visible.length){
      list.innerHTML=empty(query?'没有匹配的记录':'暂无对应披露')+(!branch&&/^[0-9]{6}$/.test(query.trim())?
        btn('lookup',query.trim(),'查该股最近上榜日期','btn'):'')
    }else list.innerHTML=`<div class="st-grid st-head">${columns}</div>${html}`
    list.scrollTop=top
  }
  function show(id,drill=false){
    const row=id&&(isOffice()?packet.branches[Number(id)]:byId.get(id))
    const detail=$('.st-detail',root)
    $('.st-row[aria-pressed=true]',root)?.setAttribute('aria-pressed','false')
    selected=row?key(row):''
    const button=$('.st-row[data-id="'+selected+'"]',root)
    button?.setAttribute('aria-pressed','true')
    if(button){
      const list=$('.st-list',root)
      const y=button.getBoundingClientRect().top-list.getBoundingClientRect().top
      if(y<42||y+button.offsetHeight>list.clientHeight)list.scrollTop+=y-list.clientHeight*.35
    }
    detail.innerHTML=row?btn('close','',icon('left',15)+'返回榜单','link st-back')+
      (isOffice()?coverage(row,stocks):disclosure(row,packet.rows,offices)):empty('选择记录查看明细')
    detail.scrollTop=0
    if(drill&&row)root.classList.add('st-drill')
  }
  function changeView(next,id='',drill=false,prior=null){
    view=next;selected=id
    if(!prior){query='';order=isOffice()?'count':'net';asc=false}
    root.classList.remove('st-drill')
    $('.st-tabs',root).innerHTML=Object.keys(grouped).map(k=>btn('tab',k,section(k),view===k?'on':'',`aria-pressed="${view===k}"`)).join('')
    $('.st-list',root).classList.toggle('st-offices',isOffice())
    const search=$('.st-search input',root)
    search.value=query
    search.placeholder=isOffice()?'营业部或地区':'股票、代码或原因'
    search.setAttribute('aria-label',search.placeholder)
    drawList(true)
    if(prior){
      const match=visible.find(r=>isOffice()?branchKey(r)===prior.branch:r.id===prior.id)
        ||(!isOffice()&&visible.find(r=>r.code===prior.code))
      id=match?key(match):''
    }
    show(id||(visible.length?key(visible[0]):''),drill)
    if(prior)$('.st-list',root).scrollTop=prior.top
    if(prior&&id)$('.st-detail',root).scrollTop=prior.detail
  }
  function snapshot(){
    if(!packet?.rows.length||!$('.st-list',root))return null
    const branch=isOffice()&&selected!==''&&packet.branches[+selected]
    return {branch:branch&&branchKey(branch),id:selected,code:byId.get(selected)?.code,
      drill:root.classList.contains('st-drill'),top:$('.st-list',root).scrollTop,detail:$('.st-detail',root).scrollTop}
  }
  function render(prior=null){
    const {rows,branches,day,dates,focus}=packet
    grouped={day:rows.filter(r=>r.period==='day'),multi:rows.filter(r=>r.period==='multi'),branches}
    stocks=new Map(grouped.day.filter(r=>r.kind==='seats').map(r=>[r.code,r]))
    offices=new Map(branches.map((r,i)=>[branchKey(r),String(i)]))
    byId=new Map(rows.map(r=>[r.id,r]))
    const first=grouped.day.find(r=>r.code===focus)||grouped.multi.find(r=>r.code===focus)
    const alerts=(packet.stale?warning('本次未取得更完整的披露，已保留缓存。请核对披露日和采集时间。'):'')+
      (packet.missing?.length?warning(`${packet.missing.join('、')}明细暂不可用，营业部仅显示已取得的席位。`):
        packet.incomplete?warning(`有 ${packet.incomplete} 条披露缺少部分席位，营业部统计可能不完整。`):'')+
      (focus&&!first?warning(`未查到 ${focus} 对应的上榜记录，当前显示 ${date(day)} 全榜。`):'')
    const datesBar=dates.length?`<div class="st-dates"><span>近期披露</span>${dates.slice(0,5).map(d=>btn('date',d,d.slice(5).replace('-','/'),day===d?'on':'',`title="${d}"`)).join('')}</div>`:''
    root.innerHTML=heading(day,packet)+alerts+(rows.length?
      `<div class="st-layout">
        <section class="panel st-master" aria-label="龙虎榜列表">
          <div class="st-tools"><div class="inv-chips st-tabs"></div>
            <label class="st-search">${icon('search',15)}<input type="search" autocomplete="off" maxlength="40"></label>
          </div>
          <div class="st-stats" aria-live="polite"></div>
          <div class="st-list"></div>${datesBar}
        </section>
        <section class="panel st-detail" aria-label="上榜明细" aria-live="polite"></section>
      </div>`:`<div class="panel st-empty">${empty(date(day)+' 暂无 A 股龙虎榜披露')}${datesBar}</div>`)+notes(packet)
    if(rows.length){
      if(prior)changeView(view,'',prior.drill,prior)
      else changeView(first?.period||(grouped[view].length?view:'day'),first?.id,!!first)
    }
  }
  async function load(day='',focus='',refresh=false){
    request?.abort()
    const controller=request=new AbortController()
    const active=()=>!stop&&S.epoch===epoch&&!controller.signal.aborted
    const reload=refresh&&packet&&$('[data-seat=refresh]',root)
    if(reload){
      reload.disabled=true
      reload.setAttribute('aria-busy','true')
      $('.st-retry',root)?.remove()
    }else{
      current=day
      root.classList.remove('st-drill')
      root.innerHTML=heading(day)+`<div class="panel st-empty" role="status">正在读取${focus?esc(focus)+' 最近上榜记录':'交易公开信息'}…</div>`
    }
    const params=new URLSearchParams()
    if(day)params.set('date',day)
    if(focus)params.set('code',focus)
    if(refresh&&S.info?.seatRefresh)params.set('refresh','1')
    try{
      const result=await api('seats?'+params,undefined,controller.signal)
      if(!active())return
      const prior=reload&&packet.day===result.day?snapshot():null
      if(reload&&packet.rows.length&&!result.rows.length)throw Error('未取得新的披露')
      packet=result;current=day
      render(prior)
    }catch(e){
      if(!active())return
      if(reload){
        reload.disabled=false;reload.removeAttribute('aria-busy')
        $('.page-title',root).insertAdjacentHTML('afterend','<div class="st-retry">'+warning('本次刷新失败，保留 '+date(packet.day)+' 已读取的披露，可重新刷新。')+'</div>')
        return
      }
      root.innerHTML=heading(current)+`<section class="panel st-empty" role="alert">
        <p>${esc(e.message||'暂时无法读取龙虎榜')}</p>
        ${btn('retry',focus,'重新加载','btn')}${ext(source,'查看来源')}</section>`
    }
  }
  root.addEventListener('click',event=>{
    const target=event.target.closest('[data-seat]')
    if(!target)return
    const {seat,id}=target.dataset
    if(seat==='date')load(id,'',id===''||id===packet?.day)
    if(seat==='refresh')load(packet.day,packet.focus,true)
    if(seat==='retry')load(current,id)
    if(seat==='tab')changeView(id)
    if(seat==='sort'){
      asc=order===id?!asc:false;order=id
      drawList(true)
      if(visible.length)show(key(visible[0]))
    }
    if(seat==='row')show(id,true)
    if(seat==='office')changeView('branches',id,true)
    if(seat==='stock')changeView(byId.get(id).period,id,true)
    if(seat==='quote')go('live/quote/'+id+'/day')
    if(seat==='lookup')go('strategies/seats/'+id)
    if(seat==='close')root.classList.remove('st-drill')
  })
  root.addEventListener('change',event=>{
    if(event.target.type==='date'&&event.target.value)load(event.target.value)
  })
  root.addEventListener('input',event=>{
    if(event.target.type!=='search')return
    query=event.target.value
    drawList(true)
    show(visible.length?key(visible[0]):'')
  })
  S.disposePage=()=>{stop=true;request?.abort()}
  return load('',code||'')
}
