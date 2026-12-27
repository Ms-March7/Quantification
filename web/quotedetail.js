import {$,$$,S,api,cash,css,date,drawer,esc,ext,icon,loading,num,opts,pct,signed,tone} from './ui.js'
import {digits,lots} from './livechart.js'
import {extraDefaults,extraOptions,fieldLabel,metric,reading,returns,coverage} from './watchgrid.js'

const missing='—'
const money={CNY:'人民币',HKD:'港元',USD:'美元',EUR:'欧元',JPY:'日元',GBP:'英镑'}
const stamp=s=>s?s.slice(0,19).replace('T',' '):missing
const rate=(n,sign=false)=>Number.isFinite(n)?(sign?signed(n):num(n))+'%':missing
const units=(n,t)=>Number.isFinite(n)?cash(n).replaceAll(' ','')+t:missing
const periodName=row=>row.end.slice(0,4)+' · '+((row.label||'').replace(/^\d{4}年?/,'').replace(/^年度报告$/,'年报')||row.end.slice(5))
const cell=(label,value,cls='',title='')=>`<div${title?' title="'+esc(title)+'"':''}><span>${esc(label)}</span><b class="${cls}">${esc(value)}</b></div>`
const section=(title,content,meta='')=>`<section class="qd-block"><h3>${title}${meta?'<small>'+esc(meta)+'</small>':''}</h3>${content}</section>`
const grid=(html,classes='')=>`<div class="qd-facts ${classes}">${html}</div>`
const retry=(title,message)=>`<div class="qd-missing"><b>${esc(title)}</b><p>${esc(message)}</p><button type="button" data-retry class="btn">重新读取</button></div>`

function snapshot(book,status){
  const hk=book.currency==='HKD'
  const change=metric(book,'change')
  return `<div class="qd-last ${tone(change)}"><b>${reading(book,'price')}</b><strong>${reading(book,'move')}</strong>
    <strong>${reading(book,'change')}</strong></div>
    <div class="qd-asof"><b>${esc(status)}</b>${esc(stamp(book.quote_at))}${hk?' · 港元':' · 人民币'}</div>`
}

function range(book){
  const bottom=metric(book,'low52'),top=metric(book,'high52'),last=metric(book,'price')
  if(!(top>bottom&&bottom>0))return ''
  const marker=last>=bottom&&last<=top?`<i style="left:${(100*(last-bottom)/(top-bottom)).toFixed(2)}%"></i>`:''
  return `<div class="qd-range"><span>52 周低 <b>${reading(book,'low52')}</b></span>
    <div title="圆点表示最新价在行情源 52 周区间中的位置">${marker}</div>
    <span>52 周高 <b>${reading(book,'high52')}</b></span></div>`
}

export function overview(book,type){
  const hk=book.currency==='HKD',fund=type==='funds'
  const item=k=>{
    const value=reading(book,k),v=metric(book,k)
    const price=['open','high','low','average','upper','lower'].includes(k)&&book.prev>0&&v>0
    const cls=price?tone(v-book.prev):returns.includes(k)?tone(v):''
    const label=fieldLabel(k,type,hk)
    let exact=value==='亏损'?'市盈率 '+num(v):''
    if(v!=null&&['shares','float_shares','market_cap','float_cap'].includes(k))
      exact=k.endsWith('_cap')?num(v)+' 亿'+money[book.currency]:num(v,0)+(fund?' 份':' 股')
    return cell(label,value,cls,exact)
  }
  const shares=hk?cell('每手股数',book.lot_size>0?num(book.lot_size,0)+' 股':missing):item('pe_dynamic')
  const value=fund?section('交易概况',grid(item('ratio')+item('turnover')+item('amplitude')),'ETF'):
    section('估值与股本',grid(item('pe')+item('pb')+item('dividend_yield')+item('pe_static')+shares+
      item('ratio')+item('market_cap')+item('float_cap')+item('shares')+item('float_shares')+
      item('turnover')+item('amplitude'),'qd-value'),hk?'港元 · 股':'人民币 · 股')
  const market=section('交易与盘口',grid(['open','high','low','prev'].map(item).join('')+
    cell('成交量',lots(book.volume,hk))+cell('成交额',units(book.amount,''))+item('average')+
    (hk?cell('行情货币','港元'):item('spread'))+
    (hk?'':
      ['upper','lower','outer','inner','imbalance','order_diff'].map(item).join('')+
      cell('买一',num(book.bids?.[0]?.[0],digits(book)))+cell('卖一',num(book.asks?.[0]?.[0],digits(book)))),'qd-trading'),
    hk?'公开快照 · 可能延迟':'量与委差按手显示')
  const span=coverage(book)
  const short=span&&(span.count<=180||!span.ytd)
  const performance=section('阶段涨跌',grid(returns.map(item).join(''),'qd-returns')+range(book),
    short?'日线始于 '+date(span.first)+' · 区间不足留空':'行情源口径')
  const valuation=book.valuation_at?'PB 取自东方财富同日同价快照（'+esc(stamp(book.valuation_at))+'）。':''
  const note=book.offline?'离线日线仅提供部分数据。':fund?'可在“净值与份额”查看交易所配对的折溢价和带日期的份额变化。':
    'PE (TTM) 为滚动市盈率，PB 为市净率。'+(hk?'港股市值按该股港股股数计算，未换汇。':'负市盈率显示为亏损，悬停可看原值。')+valuation
  return value+performance+market+`<p class="qd-source">${book.offline?'':'腾讯行情 · '}${note}缺失或不适用的项目显示为“—”。</p>`
}

export async function financialData(code,signal){
  const data=await api('financials?code='+encodeURIComponent(code),undefined,signal)
  if(data.code!==code||!data.reports?.length)throw Error('暂无可核验的报表')
  return data
}

// Negative and zero bases do not support the usual percentage comparison.
// Match the complete prior period in the same statement currency.
export function earningsChange(reports,r,key='profit'){
  const now=r[key],base=r[key+'_yoy']
  const lastYear=d=>String(+d.slice(0,4)-1)+d.slice(4)
  const prior=r.currency&&reports.find(p=>p.end===lastYear(r.end)&&p.start===lastYear(r.start)&&p.currency===r.currency)
  const prev=prior?.[key]
  if(!Number.isFinite(now))return {value:null,label:'—'}
  if(Number.isFinite(prev)){
    if(!prev)return {value:null,label:'上期为零'}
    if(prev<0)return {value:null,label:now>0?'扭亏':now===0?'盈亏平衡':now>prev?'亏损收窄':now<prev?'亏损扩大':'亏损持平'}
    if(now<0)return {value:null,label:'转亏'}
  }
  if(now<0)return {value:null,label:'亏损'}
  return {value:Number.isFinite(base)?base:null,label:rate(base,true)}
}

function samePeriod(reports,r){
  return reports.filter(v=>v.end<=r.end&&v.end.slice(5)===r.end.slice(5)&&v.start.slice(5)===r.start.slice(5)&&
    v.currency===r.currency&&Number.isFinite(v.revenue)&&Number.isFinite(v.profit)).slice(0,4).reverse()
}

function comparison(rows){
  if(rows.length<2)return ''
  const column=(key,label)=>{
    const data=rows.map(r=>r[key])
    const max=Math.max(1,...data.map(Math.abs))
    return `<div class="qd-series"><h4>${label}</h4>${rows.map((r,i)=>{
      const v=data[i],width=(100*Math.abs(v)/max).toFixed(2)
      return `<div title="${esc(r.end)} · ${num(v,0)}"><span>${r.end.slice(0,4)}</span>
        <div><i class="${v<0?'negative':''}" style="width:${width}%"></i></div><b>${units(v,'')}</b></div>`
    }).join('')}</div>`
  }
  return section('历年同期',`<div class="qd-bars">${column('revenue','营业收入')}${column('profit','归母净利润')}</div>`,'条长按各列绝对值缩放')
}

const trailing=[
  ['pe','滚动 PE','归母净利润','profit'],
  ['peCore','扣非 PE','扣非净利润','recurring'],
  ['ps','市销率 PS','营业收入','revenue'],
  ['pcf','市现率 PCF','经营现金流','cash']
]

export function trailingMultiples(book,report){
  if(!report?.announced||report.announced>(book.quote_at||'').slice(0,10)||
      book.currency!=='CNY'||report.currency!=='CNY'||!Number.isFinite(book.market_cap)||
      book.market_cap<=0||book.offline||book.refreshFailed)return null
  const result={}
  for(const [key,,,source] of trailing){
    const n=report[source+'_ttm']
    result[key]=Number.isFinite(n)&&n>0?book.market_cap*1e8/n:null
  }
  return Object.values(result).some(Number.isFinite)?result:null
}

function bridge(reports){
  const r=reports[0],year=Number(r.end.slice(0,4))
  const month=r.end.slice(5,7),annual=month==='12'
  const span=annual?year+' 年度':(year-1)+'.'+String(Number(month)+1).padStart(2,'0')+' 至 '+year+'.'+month
  const get=end=>reports.find(v=>v.end===end&&v.currency==='CNY')
  const parts=annual?[]:[
    [(year-1)+' 年报',get((year-1)+'-12-31')],
    ['＋ '+year+' 年 1–'+Number(month)+' 月',r],
    ['－ '+(year-1)+' 年 1–'+Number(month)+' 月',get((year-1)+r.end.slice(4))]
  ]
  const line=([label,row],total=false)=>`<tr><th scope="row">${label}</th>${trailing.map(([,,,key])=>{
    const n=row?.[key+(total?'_ttm':'')]
    return Number.isFinite(n)?`<td title="${num(n)} 元">${num(n/1e8)}</td>`:'<td>—</td>'
  }).join('')}</tr>`
  return `<details class="qd-check"><summary><span>${span}</span><b>核对计算 ${icon('down',13)}</b></summary>
    <div><table aria-label="滚动估值的分母计算，单位为亿元">
      <thead><tr><th scope="col">亿元</th>${trailing.map(([,,name])=>' <th scope="col">'+name+'</th>').join('')}</tr></thead>
      <tbody>${parts.map(x=>line(x)).join('')}${line([annual?year+' 年报':'近 12 个月',r],true)}</tbody></table></div>
    <p>总市值分别除以各列的近 12 个月合计。扣非 PE 使用扣除非经常性损益后的归母净利润。分母非正或缺报不计算倍数。</p></details>`
}

function liveRatios(r,ratios){
  return trailing.map(([k,label,name,source])=>{
    const n=r[source+'_ttm']
    const value=(k==='pe'||k==='peCore')&&n<0?'亏损':num(ratios[k])
    return cell(label,value,'',Number.isFinite(n)?'近 12 个月'+name+' '+num(n)+' 元':'')
  }).join('')
}

function multiples(book,reports){
  const r=reports[0],ratios=trailingMultiples(book,r)
  if(!ratios)return ''
  return section('滚动估值',grid(liveRatios(r,ratios),'qd-trading')+bridge(reports),'总市值 '+num(book.market_cap)+' 亿')
}

export function statements(book,reports,index){
  const r=reports[index],hk=book.currency==='HKD'
  const currency=money[r.currency]||r.currency
  const unit=r.currency?'单位 · '+currency:'币种待核，仅展示比率'
  const growth=(label,k)=>{
    const {value,label:text}=k==='revenue'?{value:r.revenue_yoy,label:rate(r.revenue_yoy,true)}:earningsChange(reports,r,k)
    return `<div class="qd-metric"><span>${label}</span>
      <b>${units(r[k],'')}</b><small>同比 <strong class="${tone(value)}">${text}</strong></small></div>`
  }
  const headline=r.currency?`<div class="qd-stats ${hk?'hk':''}">${growth('营业收入','revenue')}
     ${growth('归母净利润','profit')}${hk?'':growth('扣非净利润','recurring')}</div>`:''
  const rateGrid=section('盈利与负债',grid(cell(hk?'平均 ROE':'加权 ROE',rate(r.roe))+cell('毛利率',rate(r.gross))+
    cell('净利率',rate(r.net))+cell('资产负债率',rate(r.debt)),'qd-trading'),'报告期累计 · 未年化')
  const perShare=[['基本每股收益','eps'],['每股净资产','bps'],['每股经营现金流','cash_ps'],['每股未分配利润','retained_ps'],
    ['每股资本公积','reserve_ps'],['经营现金流净额','cash']].filter(([,k])=>Object.hasOwn(r,k))
  const shares=r.currency&&perShare.length?section(perShare.some(([,k])=>k.startsWith('cash'))?'每股数据与现金流':'每股数据',grid(perShare.map(([l,k])=>cell(l,k==='cash'?units(r[k],''):num(r[k],3))).join('')),currency):''
  const symbol=book.code.toUpperCase()
  const url=hk?'https://quote.eastmoney.com/'+book.code+'.html':'https://emweb.securities.eastmoney.com/PC_HSF10/NewFinanceAnalysis/Index?code='+symbol+'&type=web'
  return `<div class="qd-times"><span>${date(r.start)} 至 ${date(r.end)}</span><b>${esc(unit)}</b></div>${headline}
    <div class="qd-roll">${index===0?multiples(book,reports):''}</div>
    ${rateGrid}${shares}${r.currency?comparison(samePeriod(reports,r)):''}
    <p class="qd-source">${ext(url,'东方财富')+ (r.announced?' · 公告日 '+date(r.announced):'')}<br>
     ${hk?(r.currency?'金额按财报原币列示，和港元股价分开。':'未确认报表币种，不显示金额。'):'按已披露累计值展示。滚动估值仅按最新财报与当前市值计算，可能与行情源有差异。'}历史报表可能修订，仅用于查看。</p>`
}

function fundReference(pair,code){
  if(pair?.code!==code)return '<p>暂时没有可配对的价格与参考净值。</p>'
  return grid(cell('场内价',num(pair.price,3))+cell('参考净值 IOPV',num(pair.iopv,4))+
    cell('折溢价',pct(pair.premium),tone(pair.premium)))+
    `<p>${esc(stamp(pair.stamp))} · ${esc(pair.resolution)}配对，和顶部报价时间可能不同。</p>`
}

function fundShares(data){
  const history=data?.rows||[],latest=history[0]
  if(!latest)return '<p>交易所暂未公布可核验的份额。</p>'
  const change=n=>n==null?missing:(n>0?'+':'')+units(n,'')
  return grid(cell(date(latest.date)+' 份额',units(latest.shares,''))+cell('单日增减',change(latest.delta),tone(latest.delta))+
    cell('5 日增减',change(data.five),tone(data.five)))+
    `<div class="qd-days"><div><span>日期</span><span>份额</span><span>当日增减</span><span>变化率</span></div>
    ${history.map(r=>`<div><span>${date(r.date)}</span><b>${units(r.shares,'')}</b><b class="${tone(r.delta)}">${change(r.delta)}</b>
      <b class="${tone(r.pct)}">${pct(r.pct)}</b></div>`).join('')}</div>
    ${data.warning?'<p class="warntext">'+esc(data.warning)+'</p>':''}`
}

function editor(type,selected,hk){
  const fund=type==='funds'
  const groups=Object.fromEntries(extraOptions(type).map(k=>[k,fieldLabel(k,type,hk)]))
  return `<section class="qd-block qd-edit"><h3>股价旁的四项指标</h3>
    <p>${fund?'ETF 单独保存。行情份额和份额市值可能滞后，日终数据以交易所披露为准。':'适用于沪深北与港股。港股没有五档数据，部分指标会留空。'}选择重复指标会交换位置。</p>
    <div class="qd-choices">${selected.map((k,i)=>`<label>位置 ${i+1}<select name="headline${i}">${opts(groups,k)}</select></label>`).join('')}</div>
    <div class="qd-tools"><button type="button" class="link" data-reset>恢复默认</button>
      <button type="button" class="btn primary" data-apply>应用到${fund?' ETF':'股票'}</button></div></section>`
}

export function showDetails(initial,type,selected,apply,status,history,peers){
  const code=initial.code.slice(2),fund=type==='funds',hk=initial.currency==='HKD'
  const enabled=!fund&&S.info?.valuationHistory
  const canRank=enabled&&!hk&&Object.values(S.info.blend?.pools||{}).some(pool=>pool.codes.includes(code))
  const full=enabled&&S.info.breadth&&(hk?'hk':'cn')
  const target=full?full+'/'+code:canRank?code:''
  const rankLink=target?`<a class="link" href="#strategies/blend/${esc(target)}" title="查看${full?(hk?'全港':'全 A'):'样本'}多因子排名">${icon('layers',14)}多因子排名</a>`:''
  let book=initial,part='main',reports,period=0,request=0,valuation,showCheck=false
  drawer(esc(initial.name)+' <small>'+esc(initial.code.toUpperCase())+'</small>'+rankLink,
    `<div id="quoteDetails" class="drawer-body" data-code="${code}">
      <div class="qd-top">${snapshot(initial,status)}</div>
      <div class="qd-nav" role="group" aria-label="行情详情">
        <button type="button" data-tab="main">综合行情</button>
        ${enabled?'<button type="button" data-tab="value">估值走势</button>':''}
        <button type="button" data-tab="report">${fund?'净值与份额':'财务摘要'}</button>
        <button type="button" data-tab="edit">${icon('sliders',14)}编辑常显</button></div>
      <div class="qd-body"></div></div>`)
  const panel=$('#quoteDetails'),dialog=$('#drawer'),body=$('.qd-body',panel)
  const alive=()=>panel.isConnected&&dialog.open
  const current=id=>alive()&&part==='report'&&request===id
  const paintFinance=()=>css($('.qd-fin',body),statements(book,reports,period))
  function renderReports(){
    const choices=Object.fromEntries(reports.map(r=>[r.end,periodName(r)]))
    css(body,`<div class="qd-fin-head"><h3>财务指标</h3><select aria-label="选择报告期" id="qdPeriod">${opts(choices,reports[period].end)}</select></div>
      <div class="qd-fin"></div>`)
    $('#qdPeriod',body).onchange=e=>{
      const i=reports.findIndex(r=>r.end===e.target.value)
      if(i>=0){period=i;paintFinance()}
    }
    paintFinance()
    if(showCheck){
      showCheck=false
      const check=$('.qd-check',body)
      if(check){
        check.open=true
        check.closest('.qd-roll').scrollIntoView({block:'nearest'})
      }else notify('当前缺少可核对的近 12 个月数据或报价')
    }
  }
  async function loadReports(){
    if(reports){renderReports();return}
    const id=++request
    css(body,loading('正在核对报告期和财报币种…'))
    try{
      const data=await financialData(code)
      if(!current(id))return
      reports=data.reports
      renderReports()
    }catch(e){
      if(current(id))css(body,retry('暂未取得财务数据',e.message))
    }
  }
  async function loadFund(){
    const id=++request
    const exchange=code[0]==='5'?'上交所':'深交所'
    css(body,section('参考净值与折溢价','<div class="qd-ref">'+loading('读取价格与参考净值…')+'</div>',exchange)+
      section('场内份额','<div class="qd-fund">'+loading('核对交易所日终份额…')+'</div>','单位 · 份')+
      '<p class="qd-source">份额变化为日终净变化，无法据此识别盘中申赎或交易方。</p>'+
      '<button class="link" type="button" data-retry>刷新交易所数据</button>')
    await Promise.all([
      api('etf-reference?code='+code).catch(()=>null).then(x=>{
        if(current(id))css($('.qd-ref',body),fundReference(x?.pair,code))
      }),
      api('etf-shares?codes='+code).catch(()=>null).then(x=>{
        if(current(id))css($('.qd-fund',body),fundShares(x?.table?.[code]))
      })
    ])
  }
  async function showValuation(){
    if(valuation)return valuation.show()
    const id=++request
    css(body,loading('正在打开估值走势…'))
    try{
      const {valuationView}=await import('./valuation.js')
      if(!alive()||part!=='value'||id!==request)return
      valuation=valuationView(body,()=>book,peers,history,()=>alive()&&part==='value')
      valuation.show()
    }catch(e){
      if(alive()&&part==='value'&&id===request)css(body,retry('暂时无法打开估值走势',e.message))
    }
  }
  function paintEditor(){
    css(body,editor(type,selected,hk))
    const picks=$$('select',body)
    const read=()=>picks.map(x=>x.value)
    let previous=read()
    picks.forEach((s,i)=>s.onchange=()=>{
      const j=previous.indexOf(s.value)
      if(j!==-1&&j!==i)picks[j].value=previous[i]
      previous=read()
    })
    $('[data-reset]',body).onclick=()=>{
      picks.forEach((s,i)=>s.value=extraDefaults[type][i])
      previous=read()
    }
    $('[data-apply]',body).onclick=()=>{
      dialog.close()
      apply(read())
    }
  }
  function show(tab){
    part=tab
    if(part!=='report')showCheck=false
    $$('.qd-nav button',panel).forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===part)))
    dialog.scrollTop=0
    if(tab==='main')css(body,overview(book,type))
    if(tab==='value'&&enabled)return showValuation()
    if(tab==='report')return fund?loadFund():loadReports()
    if(tab==='edit')paintEditor()
  }
  panel.onclick=e=>{
    if(e.target.closest('[data-ttm]')){
      period=0
      showCheck=true
      return show('report')
    }
    const tab=e.target.closest('[data-tab]')?.dataset.tab
    if(tab&&part!==tab)show(tab)
    if(e.target.closest('[data-retry]'))show(part)
  }
  panel.addEventListener('unavailable',()=>{
    css($('.qd-top',panel),snapshot(book,'本次缺报 · 上次快照'))
  })
  panel.addEventListener('snapshot',e=>{
    if(!alive()||e.detail.book.code!==initial.code)return
    book=e.detail.book
    css($('.qd-top',panel),snapshot(book,e.detail.paused))
    if(part==='main')css(body,overview(book,type))
    else if(part==='value')valuation?.refresh()
    else if(part==='report'&&reports&&period===0){
      const block=$('.qd-roll',body),ratios=trailingMultiples(book,reports[0])
      if(!ratios||!$('.qd-check',block))css(block,multiples(book,reports))
      else{
        $('h3 small',block).textContent='总市值 '+num(book.market_cap)+' 亿'
        css($('.qd-facts',block),liveRatios(reports[0],ratios))
      }
    }
  })
  show(enabled&&history?'value':'main')
}
