import {S,$,$$,api,button,cash,date,drawer,empty,esc,ext,icon,main,notify,num,pageTitle,pct,saveCSV,tag,tone} from './ui.js'
import {personal} from './watchlist.js'
import {acceptQuote,quoteIssue,recordPacket} from './quoteclock.js'
import {readPoll} from './watchgrid.js'
import {starButton} from './stars.js'
import {fundRecords,chipReports,policy,companies,reviewed} from './disclosures.js'
import {burstHistory,flowLimit,flowStatus,isBurst,monitorStats,parseFlows} from './fundflow.js'

const core=Object.keys(fundRecords).sort((a,b)=>fundRecords[a].order-fundRecords[b].order)
const themes=['159516','588170','159995']
const marketURL=k=>k[0]==='5'?'https://www.sse.com.cn/market/funddata/volumn/etfvolumn/':'https://www.szse.cn/market/fund/volume/etf/index.html'
const routes={watch:'宽基观察',positions:'个股持仓',reports:'公开披露',flows:'ETF 申赎'}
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
    <h3>为什么关注这 10 只</h3>
    <p>所选宽基 ETF 的 2025 年年报列有中央汇金投资有限责任公司和中央汇金资产管理有限责任公司。仅记录期末具名持有，不推算当前仓位。个股持仓另按两期股东名单核对。</p>
    <h3>同段放量</h3>
    <p>将最近一个完整的 5 分钟时段与前 4 个可用交易日的同段成交额中位数比较。至少 2 个有效对照日、倍数 ≥ 2 且成交额 ≥ 5,000 万元时标记。开盘段包含集合竞价。成交可能来自套利、调仓或不同投资者，无法由此识别交易方向和机构。</p>
    <h3>交易所份额</h3>
    <p>取相邻交易日披露份额之差，5 日变化取首尾差。拆分、合并、转托管等也可能改变场内份额。日期缺失不补零。份额变化、盘中累计申赎和二级市场成交额分别展示。</p>
    <p>${ext(marketURL('5'),'上交所基金规模')}　${ext(marketURL('1'),'深交所基金规模')}</p>
    <h3>折溢价</h3>
    <p>同期成交价 ÷ 参考净值（IOPV）− 1。沪市取同一快照，深市取可配对的最近同一分钟。参考净值并非最终净值，跨境 ETF 还会受到时差、汇率与休市影响。</p>
    <h3>更新与范围</h3>
    <p>行情和分时取自腾讯。行情按看板刷新设置更新，盘中参考净值约 5 至 20 秒、分时约 1 分钟、场内份额约 5 分钟，后台暂停。资料手工核对至 ${date(reviewed)}，只选部分代表性样本。${anchor('national/reports','查看披露原文')}</p>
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
        const qty=x=>`<td title="${num(x,0)} 份">${num(x/1e8)}</td>`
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

function seriesView(r,mode){
  const levels=mode==='daily'
  const data=levels?r.history.slice().reverse().filter(x=>x.delta!=null):r.slots
  const label=x=>levels?short(x.date):x.time
  const id=levels?'份额':'同段成交'
  if(!data.length)return `<div class="nt-blank">${levels?'暂无相邻日期的份额数据':'暂无已完成的五分钟时段'}</div>`
  const max=Math.max(1,...data.flatMap(x=>levels?[Math.abs(x.delta)]:[x.amount,x.baseline||0]))
  const n=data.length,bar=x=>Math.min(100,Math.abs(x)/max*100)
  const title=x=>levels?`${x.date}　${size(x.delta,true,'份')}（${pct(x.pct)}）`:
    `${x.time}　${cash(x.amount)}元　${x.n} 日同段中位数 ${cash(x.baseline)}　${times(x.multiple)}`
  const b=(x,i)=>{
    const height=bar(levels?x.delta:x.amount)*(levels ? .5 : 1)
    const base=levels?x.delta>=0?50:50-height:0
    return `<button data-bar="${i}" aria-label="${esc(title(x))}" title="${esc(title(x))}">
      <i class="${levels?tone(x.delta):isBurst(x)?'burst':''}" style="height:${height}%;bottom:${base}%"></i>
      ${levels||x.baseline==null?'':`<em style="bottom:${bar(x.baseline)}%"></em>`}</button>`
  }
  const axis=data.map((x,i)=>`<span>${levels||!i||i===n-1||n>18&&i===Math.floor(n/2)?label(x):''}</span>`).join('')
  return `<div class="nt-mini ${levels?'daily':'pulse'}" aria-label="${id}">
    <div class="nt-readout" data-id="readout">${title(data[n-1])}</div>
    <div class="nt-bars" data-id="bars">${data.map(b).join('')}</div>
    <div class="nt-axis ${!levels&&n<8?'few':''}">${axis}</div></div>`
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
    <p>投资公司 ${num(p.invest/1e8)} 亿份 ${divider} 资管公司 ${num(p.asset/1e8)} 亿份</p>
    <p class="nt-meta">截至 2025.12.31 · 不代表当前持仓</p>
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
  return codes.map(code=>{
    const book=store.books.get(code),pulse=store.pulse?.table[code],entry=store.shares?.table[code]
    const history=entry?.rows||[],share=history[0],slots=pulse?.rows||[],slot=slots.at(-1)
    return {code,book,change:ratio(book?.last,book?.prev),amount:book?.amount,day:book?.quote_at?.slice(0,10)||'',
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

export function renderNational(path,focus){
  const funds=S.info.library.funds
  const route=Object.hasOwn(routes,path)?path:Object.hasOwn(funds,path)?'flows':'watch'
  const flow=route==='flows',observation=flow||route==='watch'
  const current=Object.hasOwn(funds,path)?path:focus
  let selected=flow?(Object.hasOwn(funds,current)?current:themes[0]):core.includes(current)?current:core[0]
  const all=[...new Set([...(flow?[...themes,...personal.codes,'510300','510500','159915']:core)])].filter(k=>Object.hasOwn(funds,k)).slice(0,16)
  if(!all.includes(selected)){all.unshift(selected);all.splice(16)}
  const epoch=S.epoch,controller=new AbortController(),signal=controller.signal,active=()=>S.epoch===epoch&&!signal.aborted
  const store={books:new Map(),shares:null,pulse:null,packet:null,ref:null,raw:null}
  let flowOrder='net',flowUp=false,flowPage=0
  const pending=new Set(),failures=new Set(),schedule=new Map(),timers=new Map()
  const settings=readPoll()
  let mode=flow?'daily':'pulse',order='',asc=false,quoteCycle=0,fileCycle=0,refCycle=0,refRequest,market,source,fileError=''
  const intro={watch:'汇金历史披露的 10 只宽基 ETF · 成交与份额变化无法识别买方',
    flows:'可查询任意沪深 ETF · 自选与主题样本不代表机构持有',
    positions:'国新、诚通等具名股东 · 两期报告逐项核对',reports:'年报持有人、机构公告与政策表态 · 各项均可查看原文'}
  const menu=Object.entries(routes).map(([id,label])=>anchor('national'+(id==='watch'?'':'/'+id),label,id===route?'on':'')).join('')
  S.assetCode=observation?selected:null
  S.assetModel=null
  main().innerHTML=`<div class="invest nt">
    ${pageTitle('国家队动向',intro[route],`<div class="inv-chips nt-nav">${menu}</div>${btn('help','',icon('help',17),'iconbtn','title="数据口径" aria-label="数据口径"')}`)}
    <div id="ntBody"></div></div>`
  const root=$('#ntBody')
  S.disposePage=()=>{
    controller.abort();refRequest?.abort();market?.abort()
    for(const t of timers.values())clearTimeout(t)
    fileCycle++;store.raw=null;source=null
  }
  $('[data-nat=help]',main()).onclick=explain
  if(route==='reports'){renderReports(root);return officialFeed(root,route,signal)}
  if(route==='positions')return positions(root)
  const pickETF=`<div class="nt-search"><label class="search">${icon('search',15)}
    <input type="search" autocomplete="off" id="ntQuery" placeholder="搜索沪深 ETF 或代码" aria-label="搜索沪深 ETF 或代码"></label>
    <div id="ntChoices" hidden></div></div>`
  root.innerHTML=`<div class="nt-columns">
    <section class="panel nt-board">
      <div class="nt-top">
        <div class="nt-line"><h2>${flow?'ETF 观察组':'宽基成交与份额'}</h2>
          ${flow?pickETF:''}
          <div class="nt-tools"><small id="ntStatus">读取行情…</small>
           ${btn('pause','','','iconbtn')+btn('reload','',icon('refresh',16),'iconbtn','aria-label="刷新" title="刷新"')+btn('csv','',icon('download',16),'iconbtn','aria-label="导出当前表格" title="导出当前表格"')}</div></div>
        <div id="ntStats"></div>
      </div>
      ${flow?'':latestNote()}
      <div class="nt-wrap"><table class="nt-list"><thead><tr>${Object.entries(columns).map(([id,label])=>
        `<th class="${['minute','five'].includes(id)?'nt-more-col':''}">${btn('sort',id,esc(label)+'<i></i>')}</th>`).join('')}</tr></thead>
        <tbody id="ntTable"></tbody></table></div>
      <div class="nt-foot"><div id="ntCoverage"></div>
        ${btn('events','','全天放量记录'+icon('right',12),'link')}　${btn('help','','放量规则','link')}　5 分钟 ≥ 5,000 万元且 ≥ 同段中位数的 2 倍 · 增减单位为份</div>
      <div id="ntConnected"></div>
    </section>
    <aside class="panel nt-side">
      <div class="nt-section">
        <div id="ntHeading"></div><div id="ntQuote"></div>
        <div id="ntRef"></div>
      </div>
      <div id="ntRaw"></div>
      <section class="nt-section"><div class="nt-line" id="ntModes"></div><div id="ntChart"></div>
        <div id="ntShare"></div>
      </section>
      <section class="nt-section nt-record" id="ntRecord"></section>
    </aside>
  </div>`
  const table=$('#ntTable'),side=$('.nt-side'),status=$('#ntStatus')
  const rows=()=>infoRows(all,store)
  const sorted=()=>orderedRows(rows(),order,asc)
  function header(){
    S.assetCode=selected
    $('#ntHeading').innerHTML=`<div class="inv-name"><h2>${esc(fundName(selected))}</h2><span>${selected}</span>${mark(selected)}</div>
      <div class="nt-links">${onK(selected)}${S.info.volumeFactors?button('volumeProfile',selected,'量价','link'):''}${anchor('etf/'+selected,'ETF 库')}${anchor('test/one/'+selected+'/cross','回测')}
      ${flow?btn('import','','接入申赎','link'):anchor('national/'+selected,'申赎详情')}</div>`
    $('#ntRecord').innerHTML=recordView(selected)
    $('#ntModes').innerHTML=tabs('mode',{pulse:'同段成交',daily:'份额变化'},mode)+ext(marketURL(selected),'交易所')
  }
  const place=(q,content)=>{
    const el=$(q,root)
    if(el._nt!==content){el.innerHTML=content;el._nt=content}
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
    const records=rows(),r=records.find(r=>r.code===selected),expected=store.shares?.expected
    const stats=monitorStats(records,expected),trading=!!store.packet?.trading
    const latest=records.map(r=>r.book?.quote_at||'').sort().at(-1)
    const state=failures.has('q')?'报价未更新':trading?settings.auto?settings.delay+' 秒刷新':'盘中快照':store.packet?'休市快照':pending.has('q')?'加载中':'暂无报价'
    status.textContent=(latest?short(latest)+' '+latest.slice(11,19)+' · ':'')+(settings.auto?'':'已暂停 · ')+state
    const toggle=$('[data-nat=pause]',root)
    toggle.innerHTML=icon(settings.auto?'pause':'play',15)
    toggle.title=settings.auto?'暂停本页刷新':'继续本页刷新'
    toggle.setAttribute('aria-label',toggle.title)
    place('#ntStats',metrics(records,stats,expected,flow))
    const focused=table.contains(document.activeElement)?document.activeElement.dataset.id:''
    const targets=orderedRows(records,order,asc)
    const existing=new Map(Array.from(table.children,tr=>[tr.dataset.pick,tr]))
    for(const [i,item] of targets.entries()){
      const html=tableRow(item,selected,stats,expected)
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
    if(pending.has('p')&&!store.pulse)coverage.push('读取五日分时…')
    else if(!stats.comparable||stats.comparable<all.length)coverage.push('同段可比 '+stats.comparable+'/'+all.length)
    if(pending.has('s')&&!store.shares)coverage.push('核对交易所份额…')
    else if(stats.reports<all.length)coverage.push('当期份额 '+stats.reports+'/'+all.length)
    if(failures.size)coverage.push('部分数据暂缺，可刷新重试')
    place('#ntCoverage',esc(coverage.join(' · ')))
    place('#ntQuote',`<div class="nt-price"><strong>${colour(r.change,num(r.book?.last,3))}</strong>${colour(r.change,pct(r.change))}
      <small>${stamp(r.book?.quote_at)} ${esc(quoteIssue(r.book))}</small></div>`)
    place('#ntRef',referenceView(store.ref,pending.has('ref')))
    place('#ntConnected',rawRows(stats,trading))
    place('#ntRaw',flowView(r,!!source,!!source?.getFile,trading,fileError))
    place('#ntChart',seriesView(r,mode))
    const day=r.share?.date,title=day?date(day)+(day!==expected?' · 上期':''):'暂缺'
    const note=mode==='pulse'?`<p class="nt-meta">${date(r.pulseDay)} · 线标为同段中位数 · 累计 ${times(r.slot?.pace)}</p>`:''
    place('#ntShare',`${note}<div class="nt-line nt-daily"><b>场内份额</b><small>${title}</small><b>${size(r.share?.shares)}</b></div>
      <div class="nt-line"><span>日增减　${colour(r.delta,size(r.delta,true))}</span><span>5 日　${colour(r.five,size(r.five,true))}</span></div>`)
  }

  function later(key){
    clearTimeout(timers.get(key))
    if(!active()||document.hidden||!settings.auto)return
    const trading=store.packet?.trading!==false
    const delay={q:trading?settings.delay:60,s:300,p:trading?60:300,
      ref:trading?(selected[0]==='5'?Math.max(5,settings.delay):Math.max(20,settings.delay)):90,file:settings.delay}
    if(key==='file'&&!source?.getFile)return
    timers.set(key,setTimeout(()=>schedule.get(key)?.(),delay[key]*1000))
  }
  function task(key,request,valid,complete){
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
        if(key==='s')store.shares=null
        if(key==='p')store.pulse=null
        if(key==='ref')store.ref=null
      }finally{
        if(valid()&&active()){pending.delete(key);refresh();later(key)}
      }
    }
    schedule.set(key,start)
    start()
  }
  function watch(){
    market?.abort()
    market=new AbortController()
    const cycle=++quoteCycle,ok=()=>cycle===quoteCycle
    const query='?codes='+all.join(','),request=key=>api(key+query,undefined,market.signal)
    for(const key of ['q','s','p']){pending.delete(key);clearTimeout(timers.get(key))}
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
  function select(k){
    if(!Object.hasOwn(funds,k)||!flow&&!core.includes(k))return
    if(!all.includes(k)){
      all.unshift(k)
      if(all.length>16)all.pop()
      watch()
    }
    selected=k
    history.replaceState(null,'','#national/'+(flow?'':'watch/')+k)
    header();reference();refresh()
    if(window.matchMedia('(max-width: 940px)').matches)side.scrollIntoView({block:'start'})
  }
  const manual=()=>{for(const run of schedule.values())run()}
  function exportRows(){
    const rows=sorted().map(r=>[r.code,fundName(r.code),r.book?.quote_at,r.book?.last,r.change,r.amount,r.pulseDay,r.slot?.time,
      r.minute,r.slot?.baseline,r.slot?.n,r.multiple,r.share?.date,r.share?.shares,r.delta,r.five])
    saveCSV(flow?'ETF观察组':'宽基市场观察',[['ETF','名称','报价时间','价格','涨跌幅(小数)','成交额(元)','分时日期','五分钟终点',
      '五分钟成交额(元)','同段中位数(元)','对照日数','同段倍数','披露日期','场内份额(份)','日增减(份)','5日增减(份)'],...rows])
  }
  function bursts(){
    const data=rows(),day=monitorStats(data,store.shares?.expected).day
    const indices=new Map()
    for(const index of S.info.benchmarks)for(const f of index.funds)indices.set(f.code,index.symbol)
    const periods=burstHistory(data,day,indices)
    const multiple=periods.filter(p=>p.breadth>=2).length
    drawer('全天放量记录',`<div class="drawer-body nt-help">
      <p>${periods.length} 个时段触发，${multiple} 个时段涉及多个已匹配的跟踪指数。仅统计观察组中有完整同段对照的 ETF。</p>
      <p>5 分钟成交额至少 5,000 万元，且达到同段中位数的 2 倍。倍数基于交易额，无法确定买方或申赎方向。</p>
      ${periods.map(p=>`<article class="nt-burst">
        <h3>${p.time} <small>${p.trades.length} 只 · 放量标的合计 ${cash(p.amount)}元</small></h3>
        ${p.trades.map(t=>btn('pulsePick',t.code,`<b>${esc(fundName(t.code))}</b><span>${cash(t.amount)}</span><strong>${times(t.multiple)}</strong>`,'',`data-t="${p.time}"`)).join('')}
      </article>`).join('')||empty(day?'暂未匹配到放量记录':'等待行情与分时数据')}</div>`,date(day)+' · 点击基金查看该时段')
    for(const el of $$('[data-nat=pulsePick]',$('#drawer')))el.onclick=()=>{
      $('#drawer').close()
      mode='pulse';select(el.dataset.id)
      const bar=$$('[data-bar]',side).find(t=>t.title.startsWith(el.dataset.t))
      if(bar)bar.focus()
    }
  }
  function pickSort(k){
    if(order===k&&asc){order='';asc=false}
    else{asc=order===k;order=k}
    for(const el of $$('[data-nat=sort]',root)){
      const chosen=el.dataset.id===order
      el.parentElement.setAttribute('aria-sort',chosen?asc?'ascending':'descending':'none')
      $('i',el).textContent=chosen?asc?' ↑':' ↓':''
    }
    refresh()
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
    if(nat==='flowOrder'){flowUp=flowOrder===id&&!flowUp;flowOrder=id;flowPage=0;refresh()}
    if(nat==='flowPage'){flowPage+=Number(id);refresh()}
    if(nat==='select')select(id)
    if(nat==='choose'){closeSearch();select(id)}
    if(nat==='mode'){mode=id;header();refresh()}
    if(nat==='reload')manual()
    if(nat==='pause'){
      settings.auto=!settings.auto
      if(settings.auto)manual()
      else for(const t of timers.values())clearTimeout(t)
      refresh()
    }
    if(nat==='csv')exportRows()
    if(nat==='events')bursts()
    if(nat==='help')explain()
    if(nat==='import')showConnector(!!source,attach,disconnect)
  },{signal})
  function chartTip(e){
    const t=e.target.closest('[data-bar]'),target=$('[data-id=readout]',root)
    if(target&&t)target.textContent=t.title
  }
  root.addEventListener('pointerover',chartTip,{signal})
  root.addEventListener('focusin',chartTip,{signal})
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
  header();watch();reference();refresh()
  if(!flow)officialFeed(root,route,signal)
}
