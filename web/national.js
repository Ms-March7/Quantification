import {S,$,$$,api,button,cash,date,drawer,empty,esc,ext,icon,main,notify,num,pageTitle,pct,saveCSV,tag,tone} from './ui.js'
import {personal} from './watchlist.js'
import {acceptQuote,quoteIssue,recordPacket} from './quoteclock.js'
import {readPoll} from './watchgrid.js'
import {starButton} from './stars.js'
import {fundRecords,chipReports,policy,companies,reviewed} from './disclosures.js'
import {broadUniverse,burstHistory,flowLimit,flowStatus,isBurst,mergePulse,monitorStats,parseFlows,
  completedPulse,pulseCandidates,pulseClock,pulseCoverage,pulseDue,pulseInterval,pulseSeries,rankSignals,readBatches,signalOf} from './fundflow.js'

const core=Object.keys(fundRecords).sort((a,b)=>fundRecords[a].order-fundRecords[b].order)
const themes=['159516','588170','159995']
const marketURL=k=>k[0]==='5'?'https://www.sse.com.cn/market/funddata/volumn/etfvolumn/':'https://www.szse.cn/market/fund/volume/etf/index.html'
const routes={watch:'宽基 ETF 异动',history:'ETF 资金',flows:'ETF 申赎',positions:'个股持仓',reports:'公开披露'}
const btn=(key,value,label,cls='',attrs='')=>`<button type="button" class="${cls}" data-nat="${key}" data-id="${esc(value)}" ${attrs}>${label}</button>`
const anchor=(path,label,cls='link')=>button('page',path,label,cls)
const onK=k=>anchor('live/quote/'+k+'/day',icon('bars',15)+'日 K')
const stamp=v=>v?date(v.slice(0,10))+' '+v.slice(11,19):'—'
const short=v=>v?v.slice(5,10).replace('-','/'):'—'
const size=(x,sign=false,end='')=>x==null?'—':(sign&&x>0?'+':'')+(Math.abs(x)>=1e4?cash(x):num(x,0))+end
const times=x=>Number.isFinite(x)?num(x,x>=100?1:2)+'×':'—'
const ratio=(x,y)=>Number.isFinite(x)&&y>0?x/y-1:null
const colour=(n,s)=>`<span class="${tone(n)}">${s}</span>`
const stat=(label,value,note)=>`<div class="inv-stat"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`
const tabs=(name,items,active)=>`<div class="inv-chips">${Object.entries(items).map(([id,text])=>btn(name,id,text,active===id?'on':'',`aria-pressed="${active===id}"`)).join('')}</div>`
const fundName=k=>S.info.library.funds[k]?.[0]||k
const mark=k=>starButton('watchStar',k,fundName(k),personal.codes.includes(k))
const rDate=url=>url.match(/\/(\d{4}-\d\d-\d\d)\//)?.[1]||''
const divider='<span class="nt-dot" aria-hidden="true">·</span>'
const smallSource=(url,title)=>ext(url,title+' '+short(rDate(url)))

function explain(){
  drawer('如何读这组数据',`<div class="drawer-body nt-help">
    <h3>观察范围与持仓披露</h3>
    <p>覆盖基金目录中的宽基 ETF 及主要宽基指数的直接跟踪产品。标有「披露」的 ${core.length} 只在 2025 年年报前十名持有人中列有汇金投资或汇金资管。其余基金可能尚未核对。仅记录期末具名持有，不推算当前仓位。个股持仓另按两期股东名单核对。</p>
    <h3>同段放量</h3>
    <p>将当日每个完整的 5 分钟时段与前 4 个可用交易日的同段成交额中位数比较。至少 2 个有效对照日、倍数 ≥ 2 且成交额 ≥ 5,000 万元时标记。开盘段包含集合竞价。成交可能来自套利、调仓或不同投资者，无法由此识别交易方向和机构。</p>
    <p>横轴按上午和下午分别排列，午休处断开。灰色竖条表示已过时段的数据缺失，不按零处理。悬停预览，点击固定时段。可用左右方向键逐段查看，Home / End 跳至首尾，Esc 回到放量峰值。</p>
    <p>点「分时回看」切换近期交易日。分时源最多返回 5 日，回看图只与当时更早的日期比较。对照少于 2 日时保留实际成交，不评定放量。列表、报价和下方的日终份额仍显示各自标注的日期。</p>
    <h3>累计放量</h3>
    <p>当日开盘至最近完整时段的累计成交额至少 1 亿元，且达到前 4 个交易日同期中位数的 2 倍，至少 2 个对照日。当日任意单段或累计达标就进入全天放量列表，每只只计一次。累计放量数只统计最新时段仍达标的 ETF。按累计或单段超出中位数的最大金额排序。</p>
    <p>先查报价，累计成交不足 5,000 万元的 ETF 暂不逐只核对分时。切换到对应页或点选即可查看。逐段核对已结束的时段，缺失时段会重查，历史样本不足的时段不判定放量。榜单保留已核实的异动，缺段时仍可能有遗漏。指数成交额、跟踪 ETF 成交额分开统计。</p>
    <h3>交易所份额</h3>
    <p>取相邻交易日披露份额之差，5 日变化取首尾差。拆分、合并、转托管等也可能改变场内份额。日期缺失不补零。份额变化、盘中累计申赎和二级市场成交额分别展示。</p>
    <p>${ext(marketURL('5'),'上交所基金规模')}　${ext(marketURL('1'),'深交所基金规模')}</p>
    <h3>折溢价</h3>
    <p>同期成交价 ÷ 参考净值（IOPV）− 1。沪市取同一快照，深市取可配对的最近同一分钟。参考净值并非最终净值，跨境 ETF 还会受到时差、汇率与休市影响。</p>
    <h3>更新与范围</h3>
    <p>行情和分时取自腾讯。当前页报价按看板设置更新，盘中宽基清单约每分钟扫描一次，分时按五分钟时段核对，参考净值约 5 至 20 秒、场内份额约 5 分钟，后台暂停。资料手工核对至 ${date(reviewed)}，只选部分代表性样本。${anchor('national/reports','查看披露原文')}</p>
  </div>`,'机构身份以具名披露为准')
}

function officialFeed(root,route,signal){
  const holder=route==='watch'?$('.nt-dispatch',root):$('#ntBulletins',root)
  if(!holder)return
  let pending=false,expires=0
  async function poll(){
    if(pending||signal.aborted||document.hidden||Date.now()<expires)return
    pending=true
    try{
      const {sources}=await api('officials',undefined,signal)
      if(signal.aborted)return
      const rows=Object.values(sources).flatMap(x=>x?.rows||[]).sort((a,b)=>b.date.localeCompare(a.date))
      const missing=Object.keys(sources).filter(k=>!sources[k])
      const recent=rows.filter(r=>r.date>reviewed)
      const latest=recent[0]
      const summary=latest?`<b>${date(latest.date)}</b>${ext(latest.url,latest.source+' · '+latest.title)}`:''
      const fail=missing.length?esc(missing.join('、'))+' 暂未连通':''
      if(route==='watch'){
        if(latest)holder.innerHTML=icon('book',16)+'<span>官网标题</span>'+summary+anchor('national/reports','查看全部')
        holder.title=fail||'已检查三家官网的相关标题'
        if(fail&&!latest&&!$('.nt-off',holder))holder.insertAdjacentHTML('beforeend','<small class="nt-off">部分官网未连通</small>')
        if(!fail)$('.nt-off',holder)?.remove()
      }else{
        const checks=Object.entries(sources).map(([name,data])=>`<small>${name} · ${data?stamp(data.checked):'检查失败'}</small>`).join('')
        holder.innerHTML=`<details ${recent.length?'open':''}>
          <summary>官网相关标题 · ${rows.length} 条${recent.length?' · '+recent.length+' 条待核':''}${fail?' · '+fail:''}</summary>
          <div>${checks}</div>
          <p>从证监会和中国诚通首页、中国国新公告栏匹配关键词，约半小时检查一次。标题可能是转载，范围有限，独立于下方人工核对的事件。</p>
          ${rows.map(t=>`<p><small>${date(t.date)} · ${esc(t.source)}</small>${ext(t.url,t.title)}</p>`).join('')}</details>`
      }
      expires=Date.now()+(fail?60000:1800000)
    }catch{
      if(signal.aborted)return
      if(route==='reports')holder.textContent='官网检查失败，仍可查阅下方历史记录。'
      else if(!$('.nt-off',holder))holder.insertAdjacentHTML('beforeend','<small class="nt-off">官网检查失败</small>')
      expires=Date.now()+60000
    }finally{pending=false}
  }
  poll()
  const timer=setInterval(poll,60000)
  document.addEventListener('visibilitychange',poll,{signal})
  signal.addEventListener('abort',()=>clearInterval(timer),{once:true})
}

function latestNote(){
  const p=policy[0]
  return `<div class="nt-dispatch">${icon('book',16)}<b>${date(p.date)}</b><span>${esc(p.title)}</span>${anchor('national/reports','看披露'+icon('right',14))}</div>`
}

function themeNote(k){
  const p=chipReports[k]
  if(!p)return ''
  if(!p.shares)return `<p class="nt-meta">2025 年末前十名持有人未列示汇金。未上榜不代表持有量为零。</p>`
  return `<p>${esc(p.holder)}</p>
    <p>2025.12.31　<b title="${num(p.shares,0)} 份">${size(p.shares)}份</b> · 占上市份额 ${pct(p.weight,2,false)}</p>
    <p class="nt-meta">${ext(p.prior,'2025.06.30')}　${size(p.before)}份 · 占 ${pct(p.priorWeight,2,false)}。两期份额差为 ${size(p.shares-p.before,true)}份，不能据此判断成交时点或当前仓位。</p>`
}

function renderReports(root){
  root.innerHTML=`<div class="nt-columns reports">
    <section class="panel nt-sources">
      <div class="nt-line"><h2>汇金具名持有</h2>${tag('2025.12.31 · 年报')}</div>
      <p class="nt-desc">汇金投资、汇金资管为两家独立披露的持有人。2026 年中报列为整只基金的期末份额，不能据其变化推算任一家机构的交易。</p>
      <div class="nt-wrap"><table><thead><tr><th>ETF / 代码</th><th>汇金投资<br>亿份</th><th>汇金资管<br>亿份</th><th>中报总份额<br>亿份</th><th>公开文件</th></tr></thead>
      <tbody>${core.map(k=>{
        const p=fundRecords[k]
        const qty=x=>x==null?'<td title="前十名未列示，不等于零持有">未列示</td>':`<td title="${num(x,0)} 份">${num(x/1e8)}</td>`
        return `<tr><td>${anchor('national/watch/'+k,esc(fundName(k)))}<small>${k}</small></td>${[p.invest,p.asset,p.end].map(qty).join('')}
          <td>${smallSource(p.annual,'年报')} ${smallSource(p.interim,'中报')}</td></tr>`
      }).join('')}</tbody></table></div>
      <p class="nt-foot">年报统计日为 2025.12.31，中报为 2026.06.30。右列为 2026 年公告日期。点击基金名查看该基金的场内份额与成交。</p>
      <div class="nt-chip-proof"><div class="nt-line"><h3>半导体主题 ETF</h3><small>2025.12.31 · 年报</small></div>
        <p class="nt-desc">单一资管计划与上表的直接持有人分列。未列入前十名不代表零持有。</p>
        <div class="nt-wrap"><table><thead><tr><th>ETF / 代码</th><th>汇金相关名称</th><th>持有份额</th><th>原表</th></tr></thead>
        <tbody>${themes.map(k=>{
          const t=chipReports[k]
          return `<tr><td>${anchor('national/'+k,esc(fundName(k)))}<small>${k}</small></td>
            <td>${t.holder?'汇金资管单一计划':'前十未列示'}</td>
            <td>${t.shares?size(t.shares)+'份':'—'}</td><td>${ext(t.annual,'年报')}</td></tr>`
        }).join('')}</tbody></table></div>
      </div>
    </section>
    <section class="panel nt-sources">
      <div class="nt-line"><h2>机构与政策</h2><small>手工核对至 ${date(reviewed)}</small></div>
      <div id="ntBulletins">正在检查官网…</div>
      <div class="nt-timeline">${policy.map(p=>`<article><div><small>${date(p.date)}</small>${tag(p.kind)}</div>
        <h3>${esc(p.title)}</h3><p>${esc(p.detail)}</p>${ext(p.url,p.source)}</article>`).join('')}</div>
    </section>
  </div>`
}

function positions(root){
  let filter='全部'
  const draw=()=>{
    const candidates=companies.filter(c=>filter==='全部'||c.group===filter)
    root.innerHTML=`<section class="panel nt-sources">
      <div class="nt-line"><h2>上市公司披露的持仓</h2>${tabs('owner',Object.fromEntries([...new Set(['全部',...companies.map(c=>c.group)])].map(k=>[k,k])),filter)}</div>
      <p class="nt-desc">2026 年中报与三季报同一具名股东对照 · 单位为万股。上期未列示时，无法知道其原持股数，不能当作零持仓。这里只列已核对的样本。</p>
      <div class="nt-wrap"><table class="nt-company"><thead><tr><th>证券 / 代码</th><th>具名股东</th><th>06.30</th><th>09.30</th><th>数量变化</th><th>报告原文</th><th>研究</th></tr></thead>
      <tbody>${candidates.map(c=>{
        const diff=c.before===null?null:c.after-c.before
        const cell=q=>q===null?'<td>未列示</td>':`<td title="${num(q,0)} 股">${num(q/10000)}</td>`
        return `<tr><td>${anchor('live/quote/'+c.code+'/day',esc(c.name))}<small>${c.code} · ${esc(c.sector)}</small></td>
          <td>${esc(c.holder)}<small>${esc(c.list)}</small></td>${cell(c.before)}${cell(c.after)}
          <td title="${diff===null?'无法计算增量':num(diff,0)+' 股'}">${diff===null?tag('本期上榜'):colour(diff,(diff>0?'+':'')+num(diff/10000))}</td>
          <td>${smallSource(c.half,'中报')} ${smallSource(c.quarter,'三季报')}</td>
          <td>${onK(c.code)} ${anchor('strategies/one/'+c.code,'策略')} ${anchor('test/one/'+c.code+'/cross','回测')}</td></tr>`
      }).join('')}</tbody></table></div>
      <p class="nt-foot">只比较表内主体，不合并其他账户。数量变化可能受送转、配股等影响，无法定位买卖日期、成本和目的。右列日期为公告日，持仓日为报告期末。${ext('https://static.sse.com.cn/disclosure/bond/announcement/company/c/new/2026-04-29/244976_20260429_W69U.pdf#page=168','国新子企业名录')}</p>
    </section>`
    for(const el of $$('[data-nat="owner"]',root))el.onclick=()=>{filter=el.dataset.id;draw()}
  }
  draw()
}

function shareSeries(r){
  const data=r.history.slice().reverse().filter(x=>x.delta!=null)
  if(!data.length)return '<div class="nt-blank">暂无相邻日期的份额数据</div>'
  const max=Math.max(1,...data.map(x=>Math.abs(x.delta)))
  const title=x=>`${x.date}　${size(x.delta,true,'份')}（${pct(x.pct)}）`
  const bars=data.map((x,i)=>{
    const height=Math.abs(x.delta)/max*50
    return `<button data-bar="${i}" aria-label="${esc(title(x))}" title="${esc(title(x))}">
      <i class="${tone(x.delta)}" style="height:${height}%;bottom:${x.delta>=0?50:50-height}%"></i></button>`
  })
  return `<div class="nt-mini daily" aria-label="份额变化">
    <div class="nt-readout" data-id="readout">${title(data.at(-1))}</div>
    <div class="nt-bars">${bars.join('')}</div>
    <div class="nt-axis">${data.map(x=>`<span>${short(x.date)}</span>`).join('')}</div></div>`
}

const chartX=i=>(i+(i>=24?2:0))*10
const chartTime=(chart,s)=>chart.cumulative?'截至 '+s.time:pulseInterval(s.time)
const chartValue=(n)=>n>=1e8?num(n/1e8,1)+'亿':n>=1e4?num(n/1e4,0)+'万':num(n,0)
function chartReadout(chart,s){
  const range=chartTime(chart,s)
  if(s.state!=='known')return `<b>${range}</b><span>该时段数据暂缺</span>`
  const metric=chart.cumulative?'累计':'同段'
  const base=s.base!=null?`${s.n} 日${metric}中位 ${cash(s.base)}`:'历史同期样本不足'
  return `<b>${range}</b><strong>${cash(s.value)}</strong>
    <b class="${s.hot?'nt-peak':'nt-multiple'}">${times(s.multiple)}</b>
    <small>${base}</small>${s.hot?'<small class="nt-peak">'+(chart.cumulative?'累计':'单段')+'放量</small>':''}`
}

function chartMarkup(chart,day){
  const {slots,cumulative,max,count,peak,first,last,missing,comparable}=chart
  const y=v=>(128-v/max*121).toFixed(2)
  const valid=slots.filter(s=>s.state==='known')
  // Split paths at lunch and missing samples. Neither a missing value nor recess is a trade.
  function lines(field,cls){
    const segments=[]
    let run=[]
    for(const s of slots){
      if(s.i===24||s[field]==null)run=[]
      if(s[field]==null)continue
      if(!run.length)segments.push(run)
      run.push(s)
    }
    return segments.map(points=>{
      const a=chartX(points[0].i)+5,b=chartX(points.at(-1).i)+5
      const d=points.length===1?`M${a-3},${y(points[0][field])}h6`:
        'M'+points.map(s=>(chartX(s.i)+5)+','+y(s[field])).join('L')
      const area=field==='value'?`<path class="nt-area" d="${d}L${b},128H${a}Z"/>`:''
      return area+`<path class="${cls}" d="${d}"/>`
    }).join('')
  }
  const gaps=slots.filter(s=>s.state!=='known').map(s=>
    `<rect class="nt-${s.state}" x="${chartX(s.i)+1}" y="7" width="8" height="121"/>`).join('')
  const bars=valid.map(s=>{
    const x=chartX(s.i),v=y(s.value)
    if(cumulative)return s.hot?`<circle class="nt-qualify" cx="${x+5}" cy="${v}" r="2.7"/>`:''
    return `<rect class="${s.hot?'nt-qualify':'nt-volume'}" x="${x+1.3}" y="${v}" width="7.4" height="${128-v}" rx="1.2"/>`
  }).join('')
  const targets=slots.filter(s=>s.state!=='future').map(s=>{
    const label=chartTime(chart,s)+(s.state==='known'?` 成交额 ${cash(s.value)}元，中位数 ${cash(s.base)}，${times(s.multiple)}`:' 数据暂缺')
    return `<button type="button" data-bar="${s.i}" data-time="${s.time}" tabindex="-1" style="left:${chartX(s.i)/5}%" aria-label="${esc(label)}"></button>`
  }).join('')
  const jump=(slot,label)=>btn('jump',slot.time,label+' '+slot.time,'link')
  const quick=peak?jump(peak,cumulative?'累计超额峰值':'放量峰值'):''
  return `<div class="nt-pulse">
    <div class="nt-readout" data-id="readout" role="status"></div>
    <div class="nt-pulse-legend"><span>${cumulative?'累计成交额':'5 分钟成交额'}</span><span>同期中位</span><span>${comparable?'放量 '+count+(cumulative?' 次':' 段'):'暂无对照'}</span></div>
    <div class="nt-plot" role="group" aria-label="${date(day)} 成交额，左右方向键切换时段，Home 和 End 跳至首尾">
      <span class="nt-scale">${chartValue(max)}</span><span class="nt-scale mid">${chartValue(max/2)}</span>
      <svg viewBox="0 0 500 130" aria-hidden="true" preserveAspectRatio="none">
        <path class="nt-gridline" d="M0 7H500M0 67.5H500M0 128H500"/>
        <rect x="240" y="7" width="20" height="121" class="nt-lunch"/>
        ${gaps}${cumulative?lines('value','nt-total'):''}${bars}${lines('base','nt-normal')}
      </svg>
      <div class="nt-targets">${targets}</div>
    </div>
    <div class="nt-clocks"><span>09:30</span><span>10:30</span><span>11:30 / 13:00</span><span>14:00</span><span>15:00</span></div>
    <div class="nt-jumps">${first&&first!==peak?jump(first,'首次'):''}${quick}
      ${last&&last!==peak?jump(last,'最新'):''}</div>
    <div class="nt-meta">${date(day)} · ${comparable} 段可比${missing?' · 缺 '+missing+' 段':''}${cumulative?' · 按 5 分钟核对':''}</div>
  </div>`
}

function referenceView(snapshot,waiting){
  const t=snapshot?.pair
  if(!t)return `<div class="nt-line nt-empty">${waiting?'正在读取参考净值…':'暂缺同一时点的价格和参考净值'}</div>`
  const age=(Date.parse(snapshot.clock)-Date.parse(t.stamp))/1000
  const delayed=snapshot.trading&&age>120||age< -5
  return `<div class="inv-stats">
    ${stat('同刻价格',num(t.price,3),'元')}${stat('IOPV',num(t.iopv,4),'参考净值')}
    ${stat('折溢价',colour(t.premium,pct(t.premium)),t.premium>0?'溢价':t.premium<0?'折价':'平价')}
    </div><p class="nt-meta ${delayed?'warntext':''}">${t.code[0]==='5'?'上交所':'深交所'} · ${t.resolution} · ${stamp(t.stamp)}${delayed?' · 时间待核':''}</p>`
}

function flowView(r,connected,live,trading,error){
  const f=r.raw
  const status=error?'读取失败':f?flowStatus(f,r.day,trading):connected?'本只无记录':'未接入'
  const control=btn('import','',connected?'数据连接':'接入快照','link')
  return `<section class="nt-section"><div class="nt-line"><h3>盘中申赎 <small>${status}</small></h3>${control}</div>${!f?
    `<p class="nt-meta">${error?esc(error):connected?'选择快照包含的 ETF，或更换文件。':'需有授权的当日累计申赎记录。公开行情可直接看折溢价和每日份额。'}</p>`:
    `<div class="inv-stats">${stat('累计申购',size(f.buy),f.buyCount==null?'份':num(f.buyCount,0)+' 笔')}
      ${stat('累计赎回',size(f.sell),f.sellCount==null?'份':num(f.sellCount,0)+' 笔')}
      ${stat('申购减赎回',colour(f.net,size(f.net,true)),'份')}</div>
      <p class="nt-meta">本机${live?'文件':'单次'} · ${stamp(f.stamp)} · 单位为份</p>`}</section>`
}

function recordView(k){
  const p=fundRecords[k]
  if(chipReports[k])return `<div class="nt-line"><h3>年报持有人核对</h3>${ext(chipReports[k].annual,'2025 年报')}</div>${themeNote(k)}`
  if(!p)return `<p class="nt-meta">该基金仅供自行观察，本页没有收录它的汇金持仓证据。</p>`
  return `<div class="nt-line"><h3>汇金历史持有</h3>${ext(p.annual,'2025 年报')}</div>
    <p>汇金投资 ${num(p.invest/1e8)} 亿份 ${divider} ${p.asset==null?'占上市份额 '+pct(p.weight,2,false):'汇金资管 '+num(p.asset/1e8)+' 亿份'}</p>
    <p class="nt-meta">2025.12.31 · ${p.asset==null?'汇金资管未列入前十 · ':''}不代表当前持仓</p>
    ${p.subs!=null?`<details><summary>2026 上半年全基金申赎</summary><p>申购 ${size(p.subs)}份，赎回 ${size(p.redeems)}份。${ext(p.interim,'中报')}</p>
    <p class="nt-meta">含全部持有人，报告份额范围可能与场内数据不同。</p></details>`:''}`
}

function metrics(rows,stats,expected,isFlow){
  const {day,time,count,amount,bursts,comparable,reports,positive}=stats
  const all=rows.length
  const pending=(statsKey,x)=>statsKey?x:'—'
  const extra=(n,what)=>n===all?what:`覆盖 ${n} / ${all} 只`
  const sorted=rows.filter(r=>r.pulseDay===day&&r.slot?.time===time&&r.slot.multiple!=null)
    .sort((a,b)=>b.slot.multiple-a.slot.multiple)
  const top=sorted[0]
  return `<div class="nt-metrics">
    ${stat(isFlow?'观察组成交额':'宽基成交额',cash(amount),extra(count,date(day)+' · '+all+' 只'))}
    ${stat('同段放量',pending(comparable,btn('events','',bursts.length+' 只','link','title="查看全天放量时段"')),extra(comparable,'截至 '+time+' · 5 分钟'))}
    ${stat('最高成交倍数',top?btn('select',top.code,times(top.slot.multiple),'link'):'—',top?esc(fundName(top.code)):'等待同段对照')}
    ${stat('份额增加',pending(reports,positive+' / '+reports+' 只'),expected?date(expected)+' 交易所':'等待交易所份额')}
  </div>`
}

const watchColumns={fund:'基金 / 代码',change:'涨跌幅',amount:'成交额',pace:'累计倍数',hitCount:'放量时段',multiple:'最近 5 分',delta:'份额日增减'}
const pageSize=10

function watchMetrics(rows,day,group,through){
  const {count,amount,time,bursts,comparable}=monitorStats(rows,null,day,through)
  const hot=rows.filter(r=>r.strength>0),lasting=hot.filter(r=>r.sustained&&r.slot.time===time)
  const any=rows.some(r=>r.hitCount!=null||r.pace!=null)
  const pending=rows.filter(r=>r.day===day&&r.amount>=5e7&&!r.coverage.complete).length
  const cumulative=rows.some(r=>r.slot?.time===time&&r.pace!=null)
  return `<div class="nt-metrics">
    ${stat((group?esc(group.name):'宽基')+' ETF 成交额',cash(amount),short(day)+' · 覆盖 '+count+' / '+rows.length+' 只')}
    ${stat('全天放量',btn('events','',any?hot.length+' 只':'—','link','title="查看全天放量记录"'),pending?pending+' 只尚未核全':'单段或累计达标')}
    ${stat('当前累计放量',cumulative?lasting.length+' 只':'—','累计 ≥ 1 亿且 ≥ 2 倍')}
    ${stat('最近 5 分钟',comparable?bursts.length+' 只':'—',time?'截至 '+time:'等待同段数据')}
  </div>`
}

function focusNote(r,group,universe,tape,index,day,loading){
  let overview=''
  if(group){
    const link=anchor('live/index/'+group.symbol+'/day',esc(group.name)+icon('right',14))
    const bars=tape?.code===group.symbol?tape.rows:[]
    const live=index?.code===group.symbol&&index.quote_at?.slice(0,10)===day
    const now=live?{time:day,v:index.volume,a:index.amount}:bars.at(-1)
    const prev=bars.at(-1)?.time===day?bars.at(-2):bars.at(-1)
    const comparison=(value,prior)=>!Number.isFinite(value)||!(prior>0)?'—':
      live&&index.trading?'占昨全天 '+pct(value/prior,2,false):'较上日 '+pct(ratio(value,prior))
    const detail=now&&now.time===day&&now.a!=null?
      `<span>指数成交额 <b>${cash(now.a)}</b></span><span>${comparison(now.a,prev?.a)}</span>
        <span>成交量${comparison(now.v,prev?.v)}</span>`:
      `<span>${loading?'正在核对指数成交…':'当日指数成交暂缺'}</span>`
    overview=`<div class="nt-spot index">${link}${detail}${btn('group','','全部宽基','link')}</div>`
  }
  if(!r?.strength)return overview+`<div class="nt-spot">${icon('pulse',16)}${loading?'正在核对各只 ETF 的历史同期成交额…':'可比时段内暂无放量记录'}${btn('help','','放量规则','link')}</div>`
  const item=universe.groups.get(universe.indices.get(r.code))
  const point=r.peak||r.surge,period=r.peak?pulseInterval(point.time):'累计超额峰值 '+point.time
  const target=`data-t="${point.time}" data-mode="${r.peak?'pulse':'cumulative'}"`
  return overview+`<div class="nt-spot">
    <span class="nt-label">${icon('pulse',16)}放量焦点</span>
    ${btn('point',r.code,esc(fundName(r.code)),'nt-spot-name',target)}
    ${btn('point',r.code,period+' · '+cash(r.peak?point.amount:point.total)+
      ' <b class="nt-peak">'+times(r.peak?point.multiple:point.pace)+'</b>','nt-focus-clock',target)}
    ${!group&&item?btn('group',item.symbol,esc(item.name)+' · '+item.members.length+' 只'+icon('right',13),'link'):btn('events','','看记录'+icon('right',13),'link')}
  </div>`
}

function watchRow(r,selected,stats,expected,group){
  const k=r.code,t=r.slot,issue=quoteIssue(r.book)
  const same=r.pulseDay===stats.day,latest=same&&t?.time===stats.time
  const label=issue||r.day&&r.day!==stats.day&&short(r.day)
  const {peak,surge}=r,lag=t&&!latest?(same?'':short(r.pulseDay)+' ')+t.time:''
  const partial=r.coverage.missing||r.coverage.short
  const absent=partial&&r.amount>=5e7?(r.coverage.missing?'待补时段':'样本不足'):''
  const age=r.share?.date&&r.share.date!==expected?short(r.share.date):''
  const ref=r.pace>0?`截至 ${t.time} · ${t.n} 日同期中位数 ${cash(t.total/r.pace)}元`:'暂无累计对照'
  return `<tr data-pick="${k}" class="${k===selected?'chosen':''}">
    <td>${btn('select',k,esc(fundName(k)),'nt-fund',`aria-pressed="${k===selected}" title="${esc(fundName(k))}"`)}
      <small>${k}${label?' · '+esc(label):group?' · '+esc(group.name):''}${fundRecords[k]?'<span class="nt-known" title="2025 年报列有汇金投资或汇金资管">披露</span>':''}</small></td>
    <td title="${stamp(r.book?.quote_at)}">${colour(r.change,pct(r.change))}<small>${num(r.book?.last,3)}</small></td>
    <td title="${num(r.amount,0)} 元">${cash(r.amount)}</td>
    <td class="nt-ratio" title="${ref}"><span class="${r.sustained?'nt-hot':''}">${times(r.pace)}</span>${lag&&same?' <small>'+lag+'</small>':''}</td>
    <td title="${peak?'最大放量时段 '+peak.time+' · '+cash(peak.amount)+'元 · '+times(peak.multiple):surge?surge.time+' 累计达标 · '+cash(surge.total)+'元 · '+times(surge.pace):''}">
      ${peak?btn('point',k,`<b class="nt-peak">${partial?'≥ ':''}${r.hitCount} 段</b><small>${pulseInterval(peak.time)}</small>`,'nt-at',`data-t="${peak.time}" data-mode="pulse"`):
        surge?btn('point',k,`<b class="nt-peak">累计达标</b><small>截至 ${surge.time}</small>`,'nt-at',`data-t="${surge.time}" data-mode="cumulative"`):
          absent?'<small>'+absent+'</small>':r.hitCount==null?'—':'0 段'}</td>
    <td class="nt-more-col" title="${t?date(r.pulseDay)+' '+t.time+' · '+t.n+' 日同段中位数 '+cash(t.baseline):'暂无分时'}">
      <span class="${latest&&isBurst(t)?'nt-peak':''}">${times(r.multiple)}</span><small>${lag||cash(r.minute)}</small></td>
    <td title="${date(r.share?.date)} · 单位为份">${colour(r.delta,size(r.delta,true))}${age?'<small>'+age+'</small>':''}</td></tr>`
}

const columns={fund:'基金 / 代码',change:'涨跌幅',amount:'成交额',minute:'5 分钟成交',multiple:'同段倍数',delta:'日增减',five:'5 日增减'}
const sortValue=(r,k)=>k==='fund'?fundName(r.code):r[k]
export function orderedRows(list,order,asc){
  if(!order)return list
  return [...list].sort((a,b)=>{
    const x=sortValue(a,order),y=sortValue(b,order)
    if(x==null||y==null)return (x==null)-(y==null)
    return (asc?1:-1)*(typeof x==='string'?x.localeCompare(y,'zh-CN'):x-y)
  })
}

function tableRow(r,selected,stats,expected){
  const k=r.code,t=r.slot,issue=quoteIssue(r.book)
  const current=t&&r.pulseDay===stats.day&&t.time===stats.time
  const hot=current&&isBurst(t)
  const deltaDay=r.share?.date
  const sizeCol=(value,cls='')=>`<td class="${cls}" title="${date(deltaDay)}　${value==null?'暂无':num(value,0)+' 份'}">
    ${colour(value,size(value,true))}${deltaDay&&deltaDay!==expected?`<small>${short(deltaDay)}</small>`:''}</td>`
  return `<tr data-pick="${k}" class="${k===selected?'chosen':''}">
    <td>${btn('select',k,esc(fundName(k)),'nt-fund',`aria-pressed="${k===selected}"`)}<small>${k}${issue?' · '+esc(issue):r.day&&r.day!==stats.day?' · '+short(r.day):''}</small></td>
    <td title="${stamp(r.book?.quote_at)}">${colour(r.change,pct(r.change))}<small>${num(r.book?.last,3)}</small></td>
    <td title="${num(r.amount,0)} 元">${cash(r.amount)}</td>
    <td class="nt-more-col">${cash(r.minute)}</td>
    <td class="nt-ratio" title="${t?date(r.pulseDay)+' '+t.time+' · '+t.n+' 日同段中位数 '+cash(t.baseline):'暂无分时'}">
      <span class="${hot?'nt-hot':''}">${times(r.multiple)}</span>${r.multiple!=null&&current?`<em style="--fill:${Math.min(100,r.multiple*40)}%" class="${hot?'hot':''}"></em>`:''}${t&&!current?`<small>${short(r.pulseDay)} ${t.time}</small>`:''}</td>
    ${sizeCol(r.delta)}${sizeCol(r.five,'nt-more-col')}</tr>`
}

function infoRows(codes,store){
  const day=codes.reduce((value,k)=>{
    const stamp=store.books.get(k)?.quote_at?.slice(0,10)||''
    return stamp>value?stamp:value
  },'')
  const through=pulseClock(store.packet?.received,day)
  return codes.map(code=>{
    const book=store.books.get(code),pulse=store.pulse?.table[code],entry=store.shares?.table[code]
    const history=entry?.rows||[],share=history[0],slots=completedPulse(pulse,store.packet?.received,day),slot=slots.at(-1)
    return {code,book,change:ratio(book?.last,book?.prev),amount:book?.amount,day:book?.quote_at?.slice(0,10)||'',
      coverage:pulseCoverage(pulse,day,through),
      history,share,delta:share?.delta,five:entry?.five,pulseDay:pulse?.date,slots,slot,minute:slot?.amount,
      multiple:slot?.multiple,raw:store.raw?.get(code)}
  })
}

function showConnector(connected,attach,disconnect){
  const canFollow=typeof window.showOpenFilePicker==='function'
  drawer('接入盘中申赎',`<div class="drawer-body nt-help">
    <h3>使用已授权的行情终端导出</h3>
    <p>选择只包含行情的 UTF-8 CSV 或 JSON 数组。每行是该 ETF 截至指定时刻的当日累计值，按代码取最新一行。请先将万份或手换成份，不要选择交易账户、委托明细或密钥文件。</p>
    <code>ts_code,trade_time,buy_vol,sell_vol</code>
    <p>沪深 ETF 代码（如 159516.SZ）、北京时间 YYYY-MM-DD HH:mm:ss、申购份额、赎回份额。可附加 buy_num、sell_num 表示累计笔数。空值不作零处理。</p>
    <p>${ext('https://tushare.pro/document/2?doc_id=454','深市授权数据字段参考')} · 请先确认终端权限与单位</p>
    <h3>仅在本页读取</h3>
    <p>最多 2 MiB。文件内容不上传、不写入观澜。${canFollow?'跟随文件会按看板刷新间隔重读同一文件，请让终端持续覆盖更新。':'当前浏览器仅支持单次导入。'}离开页面自动断开。</p>
    <div class="nt-connect">${canFollow?btn('follow','','跟随文件','btn primary'):''}
      ${btn('once','','读取一次','btn')}${connected?btn('forget','','断开','link'):''}
      <input type="file" accept=".csv,.json" hidden></div>
    <p id="ntFileErr" class="warntext" role="status"></p>
  </div>`,'公开行情中没有这两项累计记录')
  const dlg=$('#drawer'),err=$('#ntFileErr'),file=$('input[type=file]',dlg)
  const read=async choose=>{
    try{
      const f=await choose()
      if(!f||!err.isConnected)return
      await attach(f)
      if(err.isConnected)dlg.close()
    }catch(e){
      if(e.name!=='AbortError')err.textContent=e.name==='Error'?e.message:'读取未完成，请检查文件格式与访问权限'
    }
  }
  if(canFollow)$('[data-nat=follow]',dlg).onclick=()=>read(async()=>{
    const [h]=await window.showOpenFilePicker({multiple:false,types:[{description:'行情快照',accept:{'text/csv':['.csv'],'application/json':['.json']}}]})
    return h
  })
  $('[data-nat=once]',dlg).onclick=()=>file.click()
  file.onchange=()=>{const f=file.files[0];file.value='';read(()=>f)}
  if(connected)$('[data-nat=forget]',dlg).onclick=()=>{disconnect();dlg.close()}
}

export function renderNational(path,focus,from,until){
  const funds=S.info.library.funds
  const route=Object.hasOwn(routes,path)?path:Object.hasOwn(funds,path)?'flows':'watch'
  const flow=route==='flows',observation=flow||route==='watch'
  const current=Object.hasOwn(funds,path)?path:focus
  const universe=broadUniverse(funds,S.info.benchmarks,core)
  const all=flow?[...new Set([...themes,...personal.codes,'510300','510500','159915'])].filter(k=>Object.hasOwn(funds,k)).slice(0,16):universe.codes
  let group=flow?null:universe.groups.get(current),scope='all',query='',page=0
  let pinned=flow||all.includes(current),reveal=!flow&&pinned
  let selected=flow?(Object.hasOwn(funds,current)?current:themes[0]):pinned?current:group?.members[0]||all[0]
  if(flow&&!all.includes(selected)){all.unshift(selected);all.splice(16)}
  let visible=[selected],tape,idxRequest,scanDate='',scanAt=0
  const epoch=S.epoch,controller=new AbortController(),signal=controller.signal,active=()=>S.epoch===epoch&&!signal.aborted
  const store={books:new Map(),shares:null,pulse:null,packet:null,ref:null,raw:null}
  let flowOrder='net',flowUp=false,flowPage=0
  const pending=new Set(),failures=new Set(),schedule=new Map(),timers=new Map()
  const settings=readPoll()
  let mode=flow?'daily':'pulse',order='',asc=false,quoteCycle=0,fileCycle=0,refCycle=0,refRequest,market,source,fileError=''
  let plot,chartCode='',pinnedTime='',manualMode=flow,chartDate=''
  let replayDay='',replay,replayRequest=0
  const intro={watch:`跟踪 ${all.length} 只宽基 ETF · 成交放量无法识别买方，汇金持仓以定期披露为准`,
    history:'按交易日追踪沪深股票 ETF · 份额变化无法辨认买方',
    flows:'可查询任意沪深 ETF · 自选与主题样本不代表机构持有',
    positions:'国新、诚通等具名股东 · 两期报告逐项核对',reports:'年报持有人、机构公告与政策表态 · 各项均可查看原文'}
  const menu=Object.entries(routes).filter(([id])=>id!=='history'||S.info.etfHistory).map(([id,label])=>anchor('national'+(id==='watch'?'':'/'+id),label,id===route?'on':'')).join('')
  S.assetCode=observation?selected:null
  S.assetModel=null
  main().innerHTML=`<div class="invest nt">
    ${pageTitle(route==='history'?'ETF 资金':'国家队动向',intro[route],`<a href="#strategies" class="btn">${icon('left',15)}策略库</a>
      <div class="inv-chips nt-nav">${menu}</div>${btn('help','',icon('help',17),'iconbtn','title="数据口径" aria-label="数据口径"')}`)}
    <div id="ntBody"></div></div>`
  const root=$('#ntBody')
  S.disposePage=()=>{
    controller.abort();refRequest?.abort();market?.abort();idxRequest?.abort()
    for(const t of timers.values())clearTimeout(t)
    fileCycle++;store.raw=null;source=null
  }
  if(route==='history'){
    if(!S.info.etfHistory){root.innerHTML=empty('请启动新版研究台后查看资金历史');return}
    if(!$('#ehStyle')){
      const style=document.createElement('link')
      style.id='ehStyle';style.rel='stylesheet';style.href='/etfhistory.css'
      document.head.append(style)
    }
    return import('./etfhistory.js').then(view=>{
      if(!active())return
      $('[data-nat=help]',main()).onclick=view.explainHistory
      return view.renderHistory(root,focus,signal,from,until)
    })
  }
  $('[data-nat=help]',main()).onclick=explain
  if(route==='reports'){renderReports(root);return officialFeed(root,route,signal)}
  if(route==='positions')return positions(root)
  const pickETF=`<div class="nt-search"><label class="search">${icon('search',15)}
    <input type="search" autocomplete="off" id="ntQuery" placeholder="搜索沪深 ETF 或代码" aria-label="搜索沪深 ETF 或代码"></label>
    <div id="ntChoices" hidden></div></div>`
  const watchTools=flow?'':`<div id="ntLead"></div>
    <div class="nt-filters">
      ${tabs('scope',{all:'全部',hot:'放量',known:'汇金披露'},scope)}
      <select id="ntGroup" aria-label="跟踪指数"><option value="">全部指数</option>
        ${[...universe.groups.values()].map(g=>`<option value="${esc(g.symbol)}" ${group===g?'selected':''}>${esc(g.name)} · ${g.members.length} 只</option>`).join('')}
      </select>
      <label class="search">${icon('search',15)}<input type="search" id="ntFilter" autocomplete="off" placeholder="代码、基金或指数" aria-label="筛选宽基 ETF"></label>
    </div>`
  root.innerHTML=`<div class="nt-columns ${flow?'':'nt-watch'}">
    <section class="panel nt-board">
      <div class="nt-top">
        <div class="nt-line"><h2>${flow?'ETF 观察组':'宽基成交异动'}</h2>
          ${flow?pickETF:S.info.etfHistory?`<a id="ntHistory" class="link" href="#national/history/${group?.symbol||'wide'}">${icon('calendar',15)}历史统计</a>`:''}
          <div class="nt-tools"><small id="ntStatus">读取行情…</small>
           ${btn('pause','','','iconbtn')+btn('reload','',icon('refresh',16),'iconbtn','aria-label="刷新" title="刷新"')+btn('csv','',icon('download',16),'iconbtn','aria-label="导出当前表格" title="导出当前表格"')}</div></div>
        <div id="ntStats"></div>
      </div>
      ${watchTools}
      <div class="nt-wrap"><table class="nt-list ${flow?'':'nt-wide'}"><thead><tr>${Object.entries(flow?columns:watchColumns).map(([id,label])=>
        `<th class="${(flow?['minute','five'].includes(id):id==='multiple')?'nt-more-col':''}">${!flow&&id==='delta'?label:btn('sort',id,esc(label)+'<i></i>')}</th>`).join('')}</tr></thead>
        <tbody id="ntTable"></tbody></table></div>
      ${flow?'':'<div id="ntPages"></div>'}
      <div class="nt-foot"><div id="ntCoverage"></div>
        ${btn('events','','全天放量记录'+icon('right',12),'link')}　${btn('help','','放量规则','link')}　${flow?'5 分钟 ≥ 5,000 万元且 ≥ 同段中位数的 2 倍':'单段 ≥ 5,000 万元或累计 ≥ 1 亿元，且 ≥ 同期中位数的 2 倍'} · 增减单位为份</div>
      ${flow?'':latestNote()}
      <div id="ntConnected"></div>
    </section>
    <aside class="panel nt-side">
      <div class="nt-section">
        <div id="ntHeading"></div><div id="ntQuote"></div>
        ${flow?'<div id="ntRef"></div>':''}
      </div>
      ${flow?'<div id="ntRaw"></div>':''}
      <section class="nt-section nt-measures"><div class="nt-line" id="ntModes"></div><div id="ntChart"></div>
        <div id="ntShare"></div>
      </section>
      ${flow?'':'<div class="nt-section" id="ntRef"></div><div id="ntRaw"></div>'}
      <section class="nt-section nt-record" id="ntRecord"></section>
    </aside>
  </div>`
  const table=$('#ntTable'),side=$('.nt-side'),status=$('#ntStatus')
  const rows=()=>infoRows(all,store)
  const normalize=x=>x.normalize('NFKC').replace(/\s/g,'').toLowerCase()
  const category=k=>universe.groups.get(universe.indices.get(k))
  const match=new Map(all.map(k=>[k,normalize(k+funds[k].join('')+(category(k)?.name||''))]))
  const indexTerms=new Map()
  for(const g of universe.groups.values()){
    for(const term of [g.name,g.name+'指数',g.symbol,g.symbol.slice(2)])indexTerms.set(normalize(term),g)
  }
  function inScope(records){
    const exact=indexTerms.get(query)
    return records.filter(r=>(!group||category(r.code)===group)&&
      (!query||(exact?category(r.code)===exact:match.get(r.code).includes(query))))
  }
  const filterList=records=>records.filter(r=>scope==='all'||(scope==='hot'?r.strength>0:!!fundRecords[r.code]))
  function view(){
    const records=rows(),day=monitorStats(records).day
    const base=flow?records:inScope(rankSignals(records,day))
    return {records,base,day,sorted:orderedRows(flow?base:filterList(base),order,asc)}
  }
  function header(){
    S.assetCode=selected
    if(chartCode!==selected){
      chartCode=selected;pinnedTime='';manualMode=flow||mode==='daily'
      replayDay='';replay=null;replayRequest++
    }
    $('#ntHeading').innerHTML=`<div class="inv-name"><h2>${esc(fundName(selected))}</h2><span>${selected}</span>${mark(selected)}</div>
      <div class="nt-links">${onK(selected)}${S.info.etfHistory&&['宽基','行业主题','风格策略','主动'].includes(funds[selected]?.[1])?anchor('national/history/'+selected,'资金历史'):''}${S.info.volumeFactors?button('volumeProfile',selected,'量价','link'):''}${anchor('etf/'+selected,'ETF 库')}${anchor('test/one/'+selected+'/cross','回测')}
      ${flow?btn('import','','接入申赎','link'):anchor('national/'+selected,'申赎详情')}</div>`
    $('#ntRecord').innerHTML=recordView(selected)
  }
  const place=(q,content)=>{
    const el=$(q,root)
    if(el._nt!==content){el.innerHTML=content;el._nt=content}
  }
  function pointAt(time,focus=false){
    if(!plot)return
    const target=$('[data-time="'+time+'"]',side)
    if(!target)return
    const current=$('.nt-targets .on',side)
    if(current!==target){
      if(current){current.classList.remove('on');current.tabIndex=-1;current.removeAttribute('aria-current')}
      target.classList.add('on');target.tabIndex=0;target.setAttribute('aria-current','true')
      $('[data-id=readout]',side).innerHTML=chartReadout(plot,plot.slots[+target.dataset.bar])
      for(const b of $$('[data-nat=jump]',side))b.classList.toggle('on',b.dataset.id===time)
    }
    if(focus)target.focus({preventScroll:true})
  }
  function defaultTime(){
    return pinnedTime||plot?.peak?.time||plot?.last?.time
  }
  async function showReplay(day){
    pinned=true
    manualMode=true
    pinnedTime=''
    replayDay=day
    const code=selected,id=++replayRequest
    refresh()
    if(!day||replay?.days.some(x=>x.date===day))return
    try{
      const data=await api('etf-replay?code='+code,undefined,signal)
      if(!active()||id!==replayRequest||selected!==code)return
      if(data.code!==code||!data.days.some(x=>x.date===day))throw Error('分时日期已更新，请重新选择')
      replay=data
    }catch(e){
      if(!active()||id!==replayRequest||selected!==code)return
      replayDay=''
      notify(e.message||'近期分时暂不可用')
    }
    refresh()
    $('#ntReplay')?.focus({preventScroll:true})
  }

  function chartView(r,day){
    const sample=store.pulse?.table[selected]
    const dates=S.info.etfReplay&&sample?.history||[]
    if(replayDay&&!dates.includes(replayDay)){replayDay='';replayRequest++}
    if(replayDay)day=replayDay
    if(chartDate!==day){pinnedTime='';chartDate=day}
    if(!manualMode){
      const signal=signalOf(r,day)
      mode=signal.surge&&!signal.peak?'cumulative':'pulse'
    }
    const picker=mode!=='daily'&&dates.length?`<select id="ntReplay" aria-label="分时回看" title="仅切换分时图，列表和报价保持最新">
      <option value="">${replayDay?'返回最新':'分时回看'}</option>${dates.map(d=>`<option value="${esc(d)}" ${replayDay===d?'selected':''}>${short(d)}${replayDay===d?' · 回看':''}</option>`).join('')}</select>`:ext(marketURL(selected),'交易所')
    place('#ntModes',tabs('mode',{pulse:'5 分钟',cumulative:'累计成交',daily:'份额变化'},mode)+picker)
    if(mode==='daily'){plot=null;place('#ntChart',shareSeries(r));return}
    if(replayDay){
      const past=replay?.days.find(x=>x.date===replayDay)
      if(!past){plot=null;place('#ntChart','<div class="nt-blank">读取近期分时…</div>');return}
      r={pulseDay:past.date,slots:past.rows}
    }
    const through=replayDay?'15:00':pulseClock(store.packet?.received,day)
    plot=pulseSeries(r,day,through,mode)
    if(!plot?.last){
      const notice=r.pulseDay&&day&&day!==r.pulseDay?'最新交易日分时暂缺':
        !through?'等待首个完整的 5 分钟时段':pending.has('p')?'正在核对同期成交额…':'分时数据暂缺，未按零成交处理'
      place('#ntChart','<div class="nt-blank">'+notice+'</div>')
      return
    }
    const chart=$('#ntChart'),content=chartMarkup(plot,day)
    if(chart._nt===content)return
    const focused=chart.contains(document.activeElement)&&document.activeElement.hasAttribute('data-time')
    place('#ntChart',content)
    if(pinnedTime&&!$('[data-time="'+pinnedTime+'"]',chart))pinnedTime=''
    pointAt(defaultTime(),focused)
  }
  function rawRows(stats,trading){
    if(!store.raw?.size)return ''
    const byTime=[...store.raw.values()].sort((a,b)=>b.at-a.at)
    const day=byTime[0].stamp.slice(0,10)
    const today=byTime.filter(x=>x.stamp.startsWith(day))
    const keys={buy:'申购',sell:'赎回',net:'申购减赎回'}
    today.sort((a,b)=>(a[flowOrder]-b[flowOrder])*(flowUp?1:-1))
    const pages=Math.ceil(today.length/10)
    flowPage=Math.min(pages-1,Math.max(0,flowPage))
    const entries=today.slice(flowPage*10,flowPage*10+10).map(x=>`<tr>
      <td>${btn('select',x.code,esc(fundName(x.code)),'link')}<small>${x.code}</small></td>
      <td>${x.stamp.slice(11,19)}<small>${flowStatus(x,stats.day,trading)}</small></td>
      <td>${size(x.buy)}</td><td>${size(x.sell)}</td><td>${colour(x.net,size(x.net,true))}</td></tr>`)
    return `<div class="nt-line"><h3>盘中申赎 · 本机文件</h3><small>${date(day)} · ${today.length} 只 · 单位为份</small>${btn('import','','管理','link')}</div>
      <div class="nt-wrap"><table><thead><tr><th>基金 / 代码</th><th>数据时间</th>
      ${Object.entries(keys).map(([k,v])=>`<th>${btn('flowOrder',k,v+(flowOrder===k?flowUp?' ↑':' ↓':''))}</th>`).join('')}
      </tr></thead><tbody>${entries.join('')}</tbody></table></div>
      <div class="nt-foot">只展示文件内最新日期 · 各基金取各自最近的累计值 ${pages>1?
        btn('flowPage','-1','上一页','link',flowPage?'':'disabled')+' '+(flowPage+1)+' / '+pages+' '+btn('flowPage','1','下一页','link',flowPage===pages-1?'disabled':''):''}</div>`
  }
  function refresh(){
    if(!active())return
    const {records,base,sorted,day:quoteDay}=view(),expected=store.shares?.expected
    const through=pulseClock(store.packet?.received,quoteDay)
    const stats=monitorStats(records,expected,quoteDay,through),trading=!!store.packet?.trading
    const overview=scope==='known'?filterList(base):base
    const pages=Math.max(1,Math.ceil(sorted.length/pageSize))
    if(reveal){
      const index=sorted.findIndex(r=>r.code===selected)
      if(index>=0)page=Math.floor(index/pageSize)
      if(store.pulse&&!pending.has('p')&&!pending.has('q'))reveal=false
    }
    page=Math.min(pages-1,Math.max(0,page))
    const targets=flow?sorted:sorted.slice(page*pageSize,(page+1)*pageSize)
    visible=targets.map(r=>r.code)
    const next=targets[0]
    if(!flow&&!pinned&&next&&next.code!==selected&&(next.strength>0||group||query||scope!=='all'||!pending.has('q'))){
      selected=next.code
      header();reference()
    }
    const r=records.find(x=>x.code===selected)
    const latest=records.map(r=>r.book?.quote_at||'').sort().at(-1)
    const state=failures.has('q')?'报价未更新':trading?settings.auto?settings.delay+' 秒刷新':'盘中快照':store.packet?'休市快照':pending.has('q')?'加载中':'暂无报价'
    status.textContent=(latest?short(latest)+' '+latest.slice(11,19)+' · ':'')+(settings.auto?'':'已暂停 · ')+state
    const toggle=$('[data-nat=pause]',root)
    toggle.innerHTML=icon(settings.auto?'pause':'play',15)
    toggle.title=settings.auto?'暂停本页刷新':'继续本页刷新'
    toggle.setAttribute('aria-label',toggle.title)
    place('#ntStats',flow?metrics(records,stats,expected,flow):watchMetrics(overview,quoteDay,group,through))
    if(!flow){
      place('#ntLead',focusNote(overview[0],group,universe,tape,store.index,quoteDay,pending.has('p')||pending.has('q')||pending.has('index')))
      const counts={all:base.length,hot:base.filter(x=>x.strength>0).length,known:base.filter(x=>fundRecords[x.code]).length}
      for(const b of $$('[data-nat=scope]',root)){
        const on=scope===b.dataset.id
        b.setAttribute('aria-pressed',on)
        b.classList.toggle('on',on)
        b.dataset.count=counts[b.dataset.id]
      }
      place('#ntPages',`<div class="nt-line">
        <small>${sorted.length?'共 '+sorted.length+' 只 · '+(order?watchColumns[order]+(asc?'升序':'降序'):'放量优先'):'暂无符合条件的 ETF'}</small>
        ${group||query||scope!=='all'?btn('reset','','清除筛选','link'):''}
        ${pages>1?`<div>${btn('page','-1',icon('left',14),'iconbtn',`aria-label="上一页" ${page?'':'disabled'}`)}${page+1} / ${pages}${btn('page','1',icon('right',14),'iconbtn',`aria-label="下一页" ${page+1===pages?'disabled':''}`)}</div>`:''}
      </div>`)
    }
    const focused=table.contains(document.activeElement)?document.activeElement.dataset.id:''
    const existing=new Map(Array.from(table.children,tr=>[tr.dataset.pick,tr]))
    for(const [i,item] of targets.entries()){
      const html=flow?tableRow(item,selected,stats,expected):watchRow(item,selected,stats,expected,category(item.code))
      let tr=existing.get(item.code)
      existing.delete(item.code)
      if(!tr||tr._nt!==html){
        const temp=document.createElement('tbody')
        temp.innerHTML=html
        const next=temp.firstElementChild
        if(tr)tr.replaceWith(next)
        tr=next;tr._nt=html
      }
      if(tr!==table.children[i])table.insertBefore(tr,table.children[i]||null)
    }
    for(const el of existing.values())el.remove()
    if(focused)$('[data-id="'+focused+'"]',table)?.focus({preventScroll:true})
    const coverage=[]
    if(flow){
      if(pending.has('p')&&!store.pulse)coverage.push('读取五日分时…')
      else if(!stats.comparable||stats.comparable<all.length)coverage.push('同段可比 '+stats.comparable+'/'+all.length)
      if(pending.has('s')&&!store.shares)coverage.push('核对交易所份额…')
      else if(stats.reports<all.length)coverage.push('当期份额 '+stats.reports+'/'+all.length)
    }else{
      const candidates=overview.filter(r=>r.day===quoteDay&&r.amount>=5e7)
      const checked=candidates.filter(r=>r.coverage.complete).length
      const gaps=candidates.filter(r=>r.coverage.missing).length
      const weak=candidates.filter(r=>r.coverage.short&&!r.coverage.missing).length
      coverage.push(`腾讯分时 ${short(quoteDay)} ${through||'等待首段'} · 成交达 5,000 万元 ${candidates.length} 只`)
      if(through){
        coverage.push(`逐段核全 ${checked} 只`)
        if(gaps)coverage.push((pending.has('p')?'核对中 ':'缺段 ')+gaps+' 只')
        if(weak)coverage.push('样本不足 '+weak+' 只')
      }
      if(!scanAt||pending.has('q')&&fullScanDue())coverage.push('扫描宽基行情…')
      else coverage.push('上次扫描 '+short(scanDate)+' '+scanDate.slice(11,19))
    }
    if(failures.size){
      const types={q:'报价',p:'分时',s:'份额',ref:'参考净值',file:'申赎'}
      coverage.push('部分'+[...failures].map(k=>types[k]||'数据').join('、')+'暂缺，可刷新重试')
    }
    place('#ntCoverage',esc(coverage.join(' · ')))
    const peer=category(selected),members=peer?.members
    const peers=!flow&&peer?records.filter(x=>members.includes(x.code)&&x.day===quoteDay&&Number.isFinite(x.amount)):[]
    const total=peers.reduce((sum,x)=>sum+x.amount,0)
    const weight=peers.length===members?.length&&members.length>1&&total>0&&r.day===quoteDay&&Number.isFinite(r.amount)?
      `<div class="nt-peers">${btn('group',peer.symbol,esc(peer.name)+' · '+members.length+' 只'+icon('right',12),'link')}
        <span>占同指数 ETF 成交额 <b>${pct(r.amount/total,2,false)}</b></span></div>`:''
    place('#ntQuote',`<div class="nt-price"><strong>${colour(r.change,num(r.book?.last,3))}</strong>${colour(r.change,pct(r.change))}
      <small>${stamp(r.book?.quote_at)} ${esc(quoteIssue(r.book))}</small></div>${weight}`)
    place('#ntRef',referenceView(store.ref,pending.has('ref')))
    place('#ntConnected',rawRows(stats,trading))
    place('#ntRaw',flowView(r,!!source,!!source?.getFile,trading,fileError))
    chartView(r,quoteDay)
    const day=r.share?.date,title=day?date(day)+(day!==expected?' · 上期':''):'暂缺'
    const {peak,surge,pace}=signalOf(r,quoteDay)
    const note=replayDay?`<div class="nt-replay-note"><span>${date(replayDay)} · 仅分时图回看</span>
      ${plot&&!plot.comparable?'<span>早期对照不足</span>':''}${btn('now','','返回最新','link')}</div>`:mode!=='daily'&&plot?.last?`<div class="nt-cross">
      ${mode==='cumulative'?
        peak?btn('point',r.code,`单段峰值 ${peak.time}　${times(peak.multiple)}`+icon('right',12),'link',`data-mode="pulse" data-t="${peak.time}"`):'':
        surge?btn('point',r.code,`累计超额峰值 ${surge.time}　${times(surge.pace)}`+icon('right',12),'link',`data-mode="cumulative" data-t="${surge.time}"`):''}
      <span>截至 ${plot.last.time}　累计 ${times(pace)}</span></div>`:''
    place('#ntShare',`${note}<div class="nt-line nt-daily"><b>场内份额</b><small>${title}</small><b>${size(r.share?.shares)}</b></div>
      <div class="nt-line"><span>日增减　${colour(r.delta,size(r.delta,true))}</span><span>5 日　${colour(r.five,size(r.five,true))}</span></div>`)
  }

  function later(key){
    clearTimeout(timers.get(key))
    if(!active()||document.hidden||!settings.auto)return
    const trading=flow?store.packet?.trading!==false:!!store.packet?.trading
    const delay={q:trading?settings.delay:60,s:300,p:trading?60:300,
      ref:trading?(selected[0]==='5'?Math.max(5,settings.delay):Math.max(20,settings.delay)):90,file:settings.delay}
    if(key==='file'&&!source?.getFile)return
    timers.set(key,setTimeout(()=>schedule.get(key)?.(),delay[key]*1000))
  }
  function task(key,request,valid,complete,immediate=true){
    const start=async()=>{
      if(!active()||!valid()||pending.has(key))return
      pending.add(key)
      try{
        const value=await request()
        if(!active()||!valid())return
        failures.delete(key)
        complete(value)
      }catch(e){
        if(!active()||!valid()||e.name==='AbortError')return
        failures.add(key)
        if(key==='file'){store.raw=null;fileError='未能重新读取快照，请检查文件和授权。'}
        if(key==='q')for(const b of store.books.values())b.refreshFailed=true
        if(flow&&key==='s')store.shares=null
        if(flow&&key==='p')store.pulse=null
        if(key==='ref')store.ref=null
      }finally{
        if(valid()&&active()){pending.delete(key);refresh();later(key)}
      }
    }
    schedule.set(key,start)
    if(immediate)start()
  }
  // Keep fast quote polling small. Scan the universe in batches, then verify actual five-day tapes.
  const lastShare=new Map(),lastPulse=new Map()
  let pauseCycle=0
  const fullScanDue=()=>!scanAt||Date.now()-scanAt>=(
    !store.packet?.trading&&scanDate.slice(11,16)>='15:01'?295000:55000)
  const focusCodes=()=>[...new Set([selected,...visible])]
  const requestDetails=()=>{
    if(!flow){
      schedule.get('p')?.()
      schedule.get('s')?.()
    }
  }
  function watchBroad(ok){
    const request=(key,codes)=>api(key+'?codes='+codes.join(','),undefined,market.signal)
    function running(){
      const cycle=pauseCycle
      return ()=>active()&&ok()&&!document.hidden&&cycle===pauseCycle
    }
    task('q',async()=>{
      const available=running(),sweep=fullScanDue()
      const codes=sweep?[...new Set([...focusCodes(),...all])]:focusCodes()
      const missed=new Set()
      const symbol=group?.mode==='cn'?group.symbol:''
      const read=batch=>api('quotes?codes='+batch.join(',')+(symbol&&batch[0]===codes[0]?'&selected='+symbol:''),undefined,market.signal)
      const receive=(packet,batch)=>{
        const seen=new Set()
        if(packet){
          recordPacket(packet)
          const index=packet.indices?.find(b=>b.code===group?.symbol)
          if(index)store.index=acceptQuote(index,store.index?.code===index.code?store.index:null)
          if(!store.packet||packet.received>=store.packet.received)store.packet=packet
          for(const book of packet.books){
            const k=book.code.slice(2)
            if(!batch.includes(k))continue
            seen.add(k)
            missed.delete(k)
            store.books.set(k,acceptQuote(book,store.books.get(k)))
          }
        }
        for(const k of batch)if(!seen.has(k)){
          missed.add(k)
          const b=store.books.get(k)
          if(b)b.refreshFailed=true
        }
      }
      await readBatches(codes,64,read,receive,available,2)
      // Retry a partial outage once. A total failure waits for the next scheduled refresh.
      if(missed.size&&missed.size<codes.length)await readBatches([...missed],48,read,receive,available)
      if(sweep&&available()&&missed.size<codes.length){
        scanAt=Date.now()
        scanDate=store.packet?.received||''
      }
      return {sweep:sweep&&available(),missed:missed.size}
    },ok,({sweep,missed})=>{
      if(missed)failures.add('q')
      refresh()
      if(sweep){
        requestDetails()
        if(group&&(!tape||tape.date<monitorStats(rows()).day)&&!pending.has('index'))indexTape()
      }
    })
    task('p',async()=>{
      const records=rows(),day=monitorStats(records).day
      if(!day)return
      const available=running(),end=pulseClock(store.packet?.received,day)
      const wanted=[...new Set([selected,...pulseCandidates(records,day),...core,...visible])]
      const due=k=>pulseDue(store.pulse?.table[k],day,end,lastPulse.has(k)?Date.now()-lastPulse.get(k):null)
      const codes=wanted.filter(due)
      store.pulse??={table:{}}
      const missing=new Set()
      const receive=(packet,batch)=>{
        for(const k of batch){
          const data=packet?.table?.[k]
          lastPulse.set(k,Date.now())
          if(!data||data.date!==day){missing.add(k);continue}
          missing.delete(k)
          store.pulse.table[k]=mergePulse(store.pulse.table[k],data)
        }
        refresh()
      }
      // Show the most likely alerts first instead of waiting for the entire market.
      const read=batch=>request('etf-pulse',batch)
      await readBatches(codes.slice(0,3),3,read,receive,available)
      await readBatches(codes.slice(3),12,read,receive,available)
      if(available()){
        const retry=missing.size<codes.length?[...missing]:[]
        const extra=[...new Set([...focusCodes().filter(due),...retry])]
        if(extra.length)await readBatches(extra,12,read,receive,available)
        schedule.get('s')?.()
      }
      return missing.size
    },ok,missing=>{if(missing)failures.add('p')},false)
    task('s',async()=>{
      let missing=false
      const available=running(),due=k=>Date.now()-(lastShare.get(k)||0)>=280000
      for(let pass=0;pass<2&&available();pass++){
        const codes=focusCodes().filter(due)
        if(!codes.length)break
        await readBatches(codes,16,batch=>request('etf-shares',batch),(packet,batch)=>{
          if(packet){
            store.shares??={table:{}}
            store.shares.expected=packet.expected
          }
          for(const k of batch){
            lastShare.set(k,Date.now())
            if(packet?.table?.[k])store.shares.table[k]=packet.table[k]
            else missing=true
          }
        },available)
      }
      return missing
    },ok,missing=>{if(missing)failures.add('s')},false)
  }
  function indexTape(){
    idxRequest?.abort()
    tape=null
    pending.delete('index')
    if(!group)return
    idxRequest=new AbortController()
    const req=idxRequest,symbol=group.symbol
    pending.add('index')
    api('index-tape?code='+symbol+'&period=day',undefined,req.signal)
      .then(r=>{if(active()&&idxRequest===req)tape=r})
      .catch(()=>{})
      .finally(()=>{if(active()&&idxRequest===req){pending.delete('index');refresh()}})
  }
  function watch(){
    market?.abort()
    market=new AbortController()
    const cycle=++quoteCycle,ok=()=>cycle===quoteCycle
    for(const key of ['q','s','p']){pending.delete(key);clearTimeout(timers.get(key))}
    if(!flow)return watchBroad(ok)
    const suffix='?codes='+all.join(','),request=key=>api(key+suffix,undefined,market.signal)
    task('q',()=>request('quotes'),ok,packet=>{
      store.packet=recordPacket(packet)
      const next=new Map()
      for(const b of packet.books){
        const k=b.code.slice(2)
        if(all.includes(k))next.set(k,acceptQuote(b,store.books.get(k)))
      }
      store.books=next
    })
    task('s',()=>request('etf-shares'),ok,data=>store.shares=data)
    task('p',()=>request('etf-pulse'),ok,data=>store.pulse=data)
  }
  function reference(){
    store.ref=null
    refRequest?.abort()
    refRequest=new AbortController()
    const cycle=++refCycle,k=selected
    pending.delete('ref');clearTimeout(timers.get('ref'))
    task('ref',()=>api('etf-reference?code='+k,undefined,refRequest.signal),()=>cycle===refCycle,
      r=>{if(r.code===k)store.ref=r})
  }
  const disconnect=()=>{
    fileCycle++;source=null;store.raw=null;fileError=''
    schedule.delete('file');pending.delete('file');failures.delete('file');clearTimeout(timers.get('file'))
    refresh()
  }
  async function readFile(h){
    const file=h.getFile?await h.getFile():h
    if(file.size>flowLimit)throw Error('文件上限 2 MiB')
    return parseFlows(await file.text(),funds)
  }
  const attach=async h=>{
    const map=await readFile(h)
    if(!active())return
    disconnect()
    store.raw=map;source=h
    if(h.getFile){
      const cycle=fileCycle
      task('file',()=>readFile(h),()=>cycle===fileCycle,m=>{store.raw=m;fileError=''})
    }
    refresh()
    notify('已读取 '+map.size+' 只 ETF · '+(h.getFile?'跟随文件':'单次快照'))
  }
  function select(k,metric='',time=''){
    if(!Object.hasOwn(funds,k)||!flow&&!all.includes(k))return
    pinned=true
    if(!all.includes(k)){
      all.unshift(k)
      if(all.length>16)all.pop()
      watch()
    }
    const changed=selected!==k
    selected=k;reveal=!flow
    replayDay='';replayRequest++
    history.replaceState(null,'','#national/'+(flow?'':'watch/')+k)
    header()
    if(metric){manualMode=true;mode=metric;pinnedTime=time}
    if(changed)reference()
    refresh()
    if(time)pointAt(time)
    requestDetails()
    if(window.matchMedia('(max-width: 940px)').matches)side.scrollIntoView({block:'start'})
  }
  function manual(){
    if(!flow){
      scanAt=0
      lastPulse.clear()
      lastShare.clear()
      indexTape()
    }
    for(const [key,run] of schedule)if(flow||key!=='p'&&key!=='s')run()
  }
  function filter(symbol,reset=false){
    if(flow)return
    const prev=group
    group=universe.groups.get(symbol)
    $('#ntGroup').value=group?.symbol||''
    if($('#ntHistory'))$('#ntHistory').href='#national/history/'+(group?.symbol||'wide')
    const input=$('#ntFilter')
    if(reset){input.value='';scope='all'}
    query=normalize(input.value)
    pinned=false;reveal=false
    page=0
    if(group!==prev){store.index=null;indexTape()}
    history.replaceState(null,'','#national'+(group?'/watch/'+group.symbol:''))
    refresh()
    requestDetails()
  }
  function exportRows(){
    const rows=view().sorted.map(r=>[r.code,fundName(r.code),r.book?.quote_at,r.book?.last,r.change,r.amount,r.pulseDay,r.slot?.time,
      r.minute,r.slot?.baseline,r.slot?.n,r.multiple,r.share?.date,r.share?.shares,r.delta,r.five,
      ...flow?[]:[category(r.code)?.name,fundRecords[r.code]?'年报列示':'未收录',r.pace,r.hitCount,r.peak?.time,r.peak?.amount,r.peak?.multiple,
        r.surge?.time,r.surge?.total,r.surge?.pace]])
    saveCSV(flow?'ETF观察组':'宽基市场观察',[['ETF','名称','报价时间','价格','涨跌幅(小数)','成交额(元)','分时日期','五分钟终点',
      '五分钟成交额(元)','同段中位数(元)','对照日数','同段倍数','披露日期','场内份额(份)','日增减(份)','5日增减(份)',
      ...flow?[]:['跟踪指数','汇金持有(2025年报)','累计倍数','单段达标数','放量峰值终点','峰值成交额(元)','峰值同段倍数','累计超额峰值时间','当时累计额(元)','当时累计倍数']],...rows])
  }
  function bursts(){
    const {sorted:data,day}=view(),indices=universe.indices
    const cumulative=data.filter(r=>r.surge)
    const periods=burstHistory(data,day,indices)
    const multiple=periods.filter(p=>p.breadth>=2).length
    drawer('全天放量记录',`<div class="drawer-body nt-help">
      ${cumulative.length?`<article class="nt-burst"><h3>累计放量 <small>${cumulative.length} 只 · 超出同期中位数金额最大时</small></h3>
        ${cumulative.map(({code,surge})=>btn('pulsePick',code,`<b>${esc(fundName(code))}</b><span>${surge.time} · ${cash(surge.total)}</span><strong>${times(surge.pace)}</strong>`,'',`data-mode="cumulative" data-t="${surge.time}"`)).join('')}</article>`:''}
      <p>${periods.length} 个时段触发，${multiple} 个时段涉及多个已匹配的跟踪指数。仅统计当前筛选中有完整同段对照的 ETF。</p>
      <p>5 分钟至少 5,000 万元或累计至少 1 亿元，且达到同期中位数的 2 倍。倍数基于交易额，无法确定买方或申赎方向。</p>
      ${periods.map(p=>`<article class="nt-burst">
        <h3>${pulseInterval(p.time)} <small>${p.trades.length} 只 · 放量标的合计 ${cash(p.amount)}元</small></h3>
        ${p.trades.map(t=>btn('pulsePick',t.code,`<b>${esc(fundName(t.code))}</b><span>${cash(t.amount)}</span><strong>${times(t.multiple)}</strong>`,'',`data-t="${p.time}"`)).join('')}
      </article>`).join('')||(cumulative.length?'':empty(day?'暂未匹配到放量记录':'等待行情与分时数据'))}</div>`,date(day)+' · 点击基金查看该时段')
    for(const el of $$('[data-nat=pulsePick]',$('#drawer')))el.onclick=()=>{
      $('#drawer').close()
      select(el.dataset.id,el.dataset.mode||'pulse',el.dataset.t)
      pointAt(el.dataset.t,true)
    }
  }
  function pickSort(k){
    reveal=false
    if(order===k&&asc){order='';asc=false}
    else{asc=order===k;order=k}
    for(const el of $$('[data-nat=sort]',root)){
      const chosen=el.dataset.id===order
      el.parentElement.setAttribute('aria-sort',chosen?asc?'ascending':'descending':'none')
      $('i',el).textContent=chosen?asc?' ↑':' ↓':''
    }
    page=0
    if(!flow&&order)pinned=true
    refresh()
    requestDetails()
  }
  if(!flow){
    $('#ntFilter').oninput=()=>filter($('#ntGroup').value)
    $('#ntFilter').onkeydown=e=>{
      if(e.key!=='Enter'||e.isComposing)return
      if(indexTerms.has(query))filter(indexTerms.get(query).symbol,true)
      else if(visible.length)select(visible[0])
    }
    $('#ntGroup').onchange=e=>filter(e.target.value,true)
  }
  root.addEventListener('click',e=>{
    const b=e.target.closest('[data-nat]')
    if(!b){
      const tr=e.target.closest('tr[data-pick]')
      if(tr&&!window.getSelection()?.toString())select(tr.dataset.pick)
      return
    }
    const {nat,id}=b.dataset
    if(nat==='sort')pickSort(id)
    if(nat==='scope'){scope=id;filter(group?.symbol)}
    if(nat==='group'||nat==='reset')filter(id,true)
    if(nat==='page'){
      page+=Number(id)
      pinned=true;reveal=false
      refresh()
      requestDetails()
    }
    if(nat==='flowOrder'){flowUp=flowOrder===id&&!flowUp;flowOrder=id;flowPage=0;refresh()}
    if(nat==='flowPage'){flowPage+=Number(id);refresh()}
    if(nat==='select')select(id)
    if(nat==='point')select(id,b.dataset.mode,b.dataset.t)
    if(nat==='jump'){pinnedTime=id;pointAt(id,true)}
    if(nat==='now')showReplay('')
    if(nat==='choose'){closeSearch();select(id)}
    if(nat==='mode'){
      manualMode=true
      if(mode!==id){
        if(id==='daily'){replayDay='';replayRequest++}
        mode=id;pinnedTime='';refresh()
        $('[data-nat=mode][data-id="'+id+'"]',side)?.focus({preventScroll:true})
      }
    }
    if(nat==='reload')manual()
    if(nat==='pause'){
      settings.auto=!settings.auto
      if(settings.auto)manual()
      else{
        pauseCycle++
        for(const t of timers.values())clearTimeout(t)
      }
      refresh()
    }
    if(nat==='csv')exportRows()
    if(nat==='events')bursts()
    if(nat==='help')explain()
    if(nat==='import')showConnector(!!source,attach,disconnect)
  },{signal})
  $('#ntModes').addEventListener('change',e=>{
    if(e.target.id==='ntReplay')showReplay(e.target.value)
  },{signal})
  function chartTip(e){
    const t=e.target.closest('[data-bar]'),target=$('[data-id=readout]',root)
    if(t?.dataset.time){pointAt(t.dataset.time);return}
    if(target&&t)target.textContent=t.title
  }
  root.addEventListener('pointerover',chartTip,{signal})
  root.addEventListener('focusin',chartTip,{signal})
  $('#ntChart').addEventListener('pointerleave',()=>{
    const t=document.activeElement
    pointAt(side.contains(t)&&t.dataset.time||defaultTime())
  },{signal})
  $('#ntChart').addEventListener('click',e=>{
    const b=e.target.closest('[data-time]')
    if(b){pinnedTime=b.dataset.time;pointAt(pinnedTime,true)}
  },{signal})
  $('#ntChart').addEventListener('keydown',e=>{
    const b=e.target.closest('[data-time]')
    if(!b||!plot||e.altKey||e.ctrlKey||e.metaKey)return
    const cells=$$('.nt-targets button',side),i=+b.dataset.bar
    const to={ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:cells.length-1}
    if(e.key==='Escape')pinnedTime=''
    else if(Object.hasOwn(to,e.key))pinnedTime=cells[Math.min(cells.length-1,Math.max(0,to[e.key]))].dataset.time
    else return
    e.preventDefault();e.stopPropagation()
    pointAt(defaultTime(),true)
  },{signal})
  const input=$('#ntQuery'),menuEl=$('#ntChoices')
  function closeSearch(){
    if(!input)return
    input.value='';menuEl.hidden=true
  }
  if(flow){
    const norm=x=>x.normalize('NFKC').replace(/\s/g,'').toLowerCase()
    const candidates=Object.entries(funds).map(([k,fields])=>[k,norm(k+fields.join(''))])
    function suggest(){
      const q=norm(input.value)
      const codes=q?candidates.filter(([,t])=>t.includes(q)).map(([k])=>k):
        [...new Set([...(store.raw?.keys()||[]),...themes,...personal.codes,...core])].filter(k=>Object.hasOwn(funds,k))
      menuEl.innerHTML=codes.slice(0,10).map(k=>btn('choose',k,`<span>${esc(fundName(k))}</span><small>${k}${store.raw?.has(k)?' · 快照':''}</small>`)).join('')||
        '<p>未找到对应 ETF</p>'
      menuEl.hidden=false
    }
    input.addEventListener('input',suggest,{signal})
    input.addEventListener('focus',suggest,{signal})
    input.addEventListener('keydown',e=>{
      if(e.key==='Escape'){closeSearch();input.blur()}
      if(e.key==='Enter'){e.preventDefault();$('button',menuEl)?.click()}
      if(e.key==='ArrowDown'){e.preventDefault();$('button',menuEl)?.focus()}
    },{signal})
    document.addEventListener('pointerdown',e=>{if(!e.target.closest('.nt-search'))closeSearch()},{signal})
    $('.nt-search').addEventListener('focusout',e=>{
      if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget))closeSearch()
    },{signal})
  }
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&settings.auto)manual()
    else for(const t of timers.values())clearTimeout(t)
  },{signal})
  S.refreshLibrary=()=>{if(active()){header();refresh()}}
  header();watch();reference();indexTape();refresh()
  if(!flow)officialFeed(root,route,signal)
}
