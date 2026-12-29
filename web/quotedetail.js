import {$,$$,S,api,button,cash,css,date,drawer,esc,ext,icon,loading,notify,num,opts,pct,signed,tone} from './ui.js'
import {digits,lots} from './livechart.js'
import {extraFields,extraOptions,fieldLabel,metric,reading,returns,coverage} from './watchgrid.js'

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
  const hk=book.currency==='HKD',fund=type==='funds',lof=fund&&S.info?.library?.lof?.[book.code?.slice(2)]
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
  const valuationRow=hk?item('pe')+item('pe_static')+item('pb')+cell('每手股数',book.lot_size>0?num(book.lot_size,0)+' 股':missing):
    item('pe_dynamic')+item('pe')+item('pe_static')+item('pb')
  const value=fund?section('交易概况',grid(item('ratio')+item('turnover')+item('amplitude')),lof?'LOF':'ETF'):
    section('估值与股本',grid(valuationRow+item('dividend_yield')+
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
  const note=book.offline?'离线日线仅提供部分数据。':lof?'场内成交价和基金披露净值的日期可能不同。':fund?'可在“净值与份额”查看交易所配对的折溢价和带日期的份额变化。':
    'PE (TTM) 按近四季利润，静态 PE 按最近年报，PB 为市净率。'+(hk?'港股市值按该股港股股数计算，未换汇。':'动态 PE 直接取行情源动态值。负市盈率显示为亏损，悬停可看原值。')+valuation
  return value+performance+market+`<p class="qd-source">${book.offline?'':'腾讯行情 · '}${note}缺失或不适用的项目显示为“—”。</p>`
}

export async function financialData(code,signal,expanded=false){
  const data=await api('financials?code='+encodeURIComponent(code)+(expanded?'&depth=long':''),undefined,signal)
  if(data.code!==code||!data.reports?.length)throw Error('暂无可核验的报表')
  return data
}

const lastYear=d=>String(+d.slice(0,4)-1)+d.slice(4)
const priorPeriod=(reports,r)=>reports.find(p=>p.end===lastYear(r.end)&&p.start===lastYear(r.start)&&p.currency===r.currency)

// Negative and zero bases do not support the usual percentage comparison.
// Match the complete prior period in the same statement currency.
export function earningsChange(reports,r,key='profit'){
  const now=r[key],base=r[key+'_yoy']
  const prior=r.currency&&priorPeriod(reports,r)
  const prev=prior?.[key]
  if(!Number.isFinite(now))return {value:null,label:'—'}
  if(Number.isFinite(prev)){
    if(!prev)return {value:null,label:'上期为零'}
    if(prev<0)return {value:null,label:now>0?'扭亏':now===0?'盈亏平衡':now>prev?'亏损收窄':now<prev?'亏损扩大':'亏损持平'}
    if(now<0)return {value:null,label:'转亏'}
  }
  if(now<0)return {value:null,label:'亏损'}
  const value=Number.isFinite(base)?base:prev>0?100*(now/prev-1):null
  return {value,label:rate(value,true)}
}

const financialMetrics={revenue:'营业收入',profit:'归母净利润',recurring:'扣非净利润',cash:'经营现金流净额',
  gross:'毛利率',net:'净利率',roe:'ROE',debt:'资产负债率'}
const flowKeys=['revenue','profit','recurring','cash']
const quarters=['03-31','06-30','09-30','12-31']
const trendModes={same:'历年同期',annual:'年报',quarter:'单季',ttm:'近 12 个月'}
const fiscalYear=r=>[364,365].includes((Date.parse(r.end)-Date.parse(r.start))/86400000)
const changePP=(now,prev)=>[now,prev].every(Number.isFinite)?signed(now-prev)+' 个百分点':missing

// A negative cash flow is not an earnings loss. Where a percentage is not
// meaningful, report the change in original currency instead.
function flowChange(reports,r,key,field=key){
  if(key==='profit'||key==='recurring')return earningsChange(reports,r,field)
  const now=r[field],prev=priorPeriod(reports,r)?.[field],source=r[field+'_yoy']
  if(!Number.isFinite(now))return {value:null,label:missing}
  if(Number.isFinite(prev)&&prev<=0)return {value:null,label:'增减 '+(now>prev?'+':'')+units(now-prev,'')}
  const value=Number.isFinite(source)?source:prev>0?(now/prev-1)*100:null
  return {value,label:rate(value,true)}
}

// Only subtract adjacent year-to-date flows from the same fiscal year. Ratios
// and per-share values cannot be differenced. TTM comes from the API bridge.
export function financialSeries(reports,index,key,mode='same'){
  const r=reports[index],amount=flowKeys.includes(key)
  if(!r||(amount&&!r.currency)||(!amount&&['quarter','ttm'].includes(mode)))return []
  const rows=reports.filter(v=>v.end<=r.end&&v.currency===r.currency)
  const points=rows.filter(v=>{
    if(mode==='annual')return fiscalYear(v)
    if(mode==='same')return v.end.slice(5)===r.end.slice(5)&&v.start.slice(5)===r.start.slice(5)&&
      +v.end.slice(0,4)-v.start.slice(0,4)===+r.end.slice(0,4)-r.start.slice(0,4)
    return v.start===v.end.slice(0,4)+'-01-01'&&quarters.includes(v.end.slice(5))
  }).map(v=>{
    const q=quarters.indexOf(v.end.slice(5)),year=v.end.slice(0,4)
    let value=v[key],yoy=v[key+'_yoy']
    if(mode==='ttm'){value=v[key+'_ttm'];yoy=null}
    if(mode==='quarter'&&q>0){
      const prev=rows.find(p=>p.start===v.start&&p.end===year+'-'+quarters[q-1])?.[key]
      value=Number.isFinite(value)&&Number.isFinite(prev)?value-prev:null
      yoy=null
    }
    const label=year+(['ttm','quarter'].includes(mode)?' Q'+(q+1):'')
    return {start:v.start,end:v.end,currency:v.currency,label,value:Number.isFinite(value)?value:null,value_yoy:yoy}
  }).sort((a,b)=>a.end.localeCompare(b.end))
  // Preserve spacing even if an intermediate disclosure is absent or in a
  // different currency. Never interpolate the missing monetary amount.
  let visible=points
  if(visible.length&&['quarter','ttm'].includes(mode)){
    const ordinal=p=>+p.end.slice(0,4)*4+quarters.indexOf(p.end.slice(5))
    const last=ordinal(visible.at(-1)),count=last-ordinal(visible[0])+1
    visible=Array.from({length:count},(_,i)=>{
      const n=last-count+i+1,year=Math.floor(n/4),q=n%4
      return points.find(p=>ordinal(p)===n)||{end:year+'-'+quarters[q],label:year+' Q'+(q+1),value:null}
    })
  }
  return visible.map(p=>{
    if(p.value==null)return {...p,change:missing}
    const change=amount?flowChange(points,p,key,'value').label:changePP(p.value,priorPeriod(points,p)?.value)
    return {...p,change}
  })
}

function financialChart(points,key,unit,windowButton){
  const values=points.map(p=>p.value).filter(Number.isFinite)
  if(!values.length)return '<p class="fin-empty">当前区间没有可比数据，请切换指标或报告期。'+windowButton+'</p>'
  const amount=flowKeys.includes(key)
  const format=v=>amount?units(v,''):rate(v)
  const high=Math.max(0,...values),low=Math.min(0,...values),span=high-low||1
  const y=v=>high===low?100:100*(high-v)/span
  const ticks=(high&&low?[high,0,low]:[high,(high+low)/2,low])
    .filter((v,i,a)=>a.indexOf(v)===i&&(v===0||Math.abs(v)/span>=.14))
  const mark=ticks.map(v=>`<span class="fin-tick${v===0?' baseline':''}" style="top:${y(v)}%"><i>${v===0?'0':format(v)}</i></span>`).join('')
  const end=points.length-1, dense=points.length>6,long=points.length>12
  const columns=points.map((p,i)=>{
    const v=p.value,label=format(v)
    const detail=`${date(p.end)} · ${financialMetrics[key]} ${label}${amount?' '+unit:''} · 同比 ${p.change}`
    const h=v==null?0:Math.abs(v)/span*100
    const cls=v==null?'missing':v===0?'zero':v<0?'negative':''
    const tick=dense&&p.label.includes('Q')?p.label.slice(2).replace(' ',''):p.label
    const labelAt=n=>Math.round(n*end/5)
    const markX=!long||[0,1,2,3,4,5].some(n=>i===labelAt(n))
    return `<button type="button" class="fin-point ${cls}" aria-pressed="${i===end}" tabindex="${i===end?0:-1}"
      aria-label="${esc(detail)}" data-point="${i}" style="--start:${y(Math.max(0,v))}%;--size:${h}%">
      <i></i>${dense?'':`<b>${label}</b>`}${markX?`<span>${tick}</span>`:''}</button>`
  }).join('')
  const readouts=points.map((p,i)=>`<span data-readout="${i}"${i===end?'':' hidden'}>
    ${date(p.end)}<b>${format(p.value)}</b>同比 ${p.change}</span>`).join('')
  return `<div class="fin-readout">${readouts}<small>${esc(amount?unit:'百分比')}</small>${windowButton}</div>
    <div class="fin-plot ${dense?'dense':''} ${long?'long':''}" role="group" aria-label="${financialMetrics[key]}趋势，使用左右方向键逐期查看">
      ${mark}${columns}</div>`
}

function periodsTable(reports,index,key,mode,keys,points,unit){
  const amount=flowKeys.includes(key),valid=points.filter(p=>p.value!=null).length
  if(!valid)return ''
  const columns=keys.filter(k=>flowKeys.includes(k)===amount)
    .map(k=>[k,k===key?points:financialSeries(reports,index,k,mode)])
    .filter(([,series])=>series.some(p=>p.value!=null))
  const head=columns.map(([k])=>`<th scope="col">${financialMetrics[k]}</th>`).join('')
  const rows=points.map((p,i)=>`<tr><th scope="row">${date(p.end)}</th>${columns.map(([k,series])=>{
    const v=series[i]?.value
    return `<td${k===key?' class="current"':''} title="${num(v)}${v==null?'':amount?esc(unit):'%'}">${amount?units(v,''):rate(v)}</td>`
  }).join('')}</tr>`).reverse().join('')
  const note={same:'匹配各年相同起止月日',annual:'按完整财年列示',quarter:'首季用原值，其余取相邻累计值之差',ttm:'截至每季末的近 12 个月合计'}[mode]
  return `<details class="fin-history"><summary><span>逐期对照 · ${valid} 期有值 ${icon('down',13)}</span>
    <small>${note}${valid===1?' · 仅一期有数据':''}${points.length!==valid?' · 缺报留空':''}</small></summary>
    <div><table aria-label="${trendModes[mode]} · ${esc(amount?unit:'百分比')}"><thead><tr><th scope="col">期末</th>${head}</tr></thead>
    <tbody>${rows}</tbody></table></div></details>`
}

function trend(reports,index,hk,options={}){
  const r=reports[index],keys=Object.keys(financialMetrics).filter(k=>
    (!flowKeys.includes(k)||r.currency)&&reports.some(v=>v.end<=r.end&&v.currency===r.currency&&Number.isFinite(v[k])))
  const key=keys.includes(options.key)?options.key:keys[0]
  if(!key)return '<p class="fin-empty">暂无可比较的财务指标。</p>'
  const modes=['same','annual']
  if(!hk&&flowKeys.includes(key)){
    modes.push('quarter')
    if(r.currency==='CNY')modes.push('ttm')
  }
  const mode=modes.includes(options.mode)?options.mode:'same'
  const points=financialSeries(reports,index,key,mode)
  // Older annual-only disclosures cannot yield a single quarter. Keep those
  // gaps in the comparison table without drawing years of empty leading bars.
  const first=points.findIndex(p=>Number.isFinite(p.value))
  const available=points.slice(Math.max(0,first))
  const shown=options.expanded?available:points.slice(-12)
  const more=available.length>12?`<button type="button" class="link fin-window" data-window aria-pressed="${!!options.expanded}">${options.expanded?'近 12 期':'全部区间'}</button>`:''
  const unit=money[r.currency]||r.currency
  const buttons=modes.map(k=>`<button type="button" data-trend="${k}" aria-pressed="${mode===k}">${trendModes[k]}</button>`).join('')
  const choices=Object.fromEntries(keys.map(k=>[k,financialMetrics[k]]))
  return `<section class="fin-trend" aria-label="财务趋势">
    <div class="fin-controls"><select id="qdMetric" aria-label="财务趋势指标">${opts(choices,key)}</select>
      <div role="group" aria-label="趋势口径">${buttons}</div></div>
    ${financialChart(shown,key,unit,more)}${periodsTable(reports,index,key,mode,keys,points,unit)}</section>`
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

function profitability(reports,r,hk){
  const prior=priorPeriod(reports,r)
  const fraction=(n,d)=>Number.isFinite(n)&&d>0?100*n/d:null
  const fields=[
    [hk?'平均 ROE':'加权 ROE',v=>v.roe],['毛利率',v=>v.gross],['净利率',v=>v.net],['资产负债率',v=>v.debt],
    ['经营现金流 / 营收',v=>fraction(v.cash,v.revenue)],['扣非 / 归母净利',v=>fraction(v.recurring,v.profit)]
  ].filter(([,read],i)=>i<4||r.currency&&[r,prior].some(v=>v&&Number.isFinite(read(v))))
  const list=fields.map(([label,read])=>{
    const now=read(r),prev=prior&&read(prior)
    const change=[now,prev].every(Number.isFinite)?signed(now-prev):missing
    return `<div><span>${label}</span><b>${rate(now)}</b>${prior?`<small title="上年同期 ${rate(prev)}">${change}</small>`:''}</div>`
  }).join('')
  return section('盈利质量与负债',grid(list,fields.length===4?'fin-quality qd-trading':'fin-quality'),
    prior?'较上年同期 · 百分点':'报告期数据 · 未年化')
}

export function statements(book,reports,index,options){
  const r=reports[index],hk=book.currency==='HKD'
  const currency=money[r.currency]||r.currency
  const unit=r.currency?currency+' · 报告期累计':'币种待核，仅展示比率'
  const growth=(label,k)=>{
    const {value,label:text}=flowChange(reports,r,k)
    const available=Number.isFinite(r[k])
    return `<button type="button" class="qd-metric" data-fin-key="${k}"${available?'':' disabled'} title="${available?'查看'+label+'趋势':'本期未披露'}"><span>${label}</span>
      <b>${units(r[k],'')}</b><small>同比 <strong class="${tone(value)}">${text}</strong></small></button>`
  }
  const headline=r.currency?`<div class="qd-stats ${hk?'hk':''}">${growth('营业收入','revenue')}
     ${growth('归母净利润','profit')}${hk?'':growth('扣非净利润','recurring')}</div>`:''
  const rateGrid=profitability(reports,r,hk)
  const perShare=[['基本每股收益','eps'],['每股净资产','bps'],['每股经营现金流','cash_ps'],['每股未分配利润','retained_ps'],
    ['每股资本公积','reserve_ps'],['经营现金流净额','cash']].filter(([,k])=>Object.hasOwn(r,k))
  const shares=r.currency&&perShare.length?section(perShare.some(([,k])=>k.startsWith('cash'))?'每股数据与现金流':'每股数据',grid(perShare.map(([l,k])=>cell(l,k==='cash'?units(r[k],''):num(r[k],3))).join('')),currency):''
  const symbol=book.code.toUpperCase()
  const url=hk?'https://quote.eastmoney.com/'+book.code+'.html':'https://emweb.securities.eastmoney.com/PC_HSF10/NewFinanceAnalysis/Index?code='+symbol+'&type=web'
  return `<div class="qd-times"><span>${date(r.start)} 至 ${date(r.end)}${r.announced?' · 公告 '+date(r.announced):''}</span><b>${esc(unit)}</b></div>${headline}
    ${trend(reports,index,hk,options)}${rateGrid}
    <div class="qd-roll">${index===0?multiples(book,reports):''}</div>
    ${shares}
    <p class="qd-source">${ext(url,'东方财富')+ (r.announced?' · 公告日 '+date(r.announced):'')}<br>
     ${hk?(r.currency?'金额按财报原币列示，和港元股价分开。':'未确认报表币种，不显示金额。'):'滚动估值仅按最新财报与当前市值计算，可能与行情源有差异。'}ROE 未年化，资产负债率取期末值。现金流与扣非占比在分母非正时留空。历史报表可能修订，仅用于查看。</p>`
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
  const directReport=history==='report'
  if(directReport)history=undefined
  const code=initial.code.slice(2),fund=type==='funds',hk=initial.currency==='HKD'
  const lof=fund&&S.info?.library?.lof?.[code]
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
        <button type="button" data-tab="report"${directReport?' autofocus':''}>${lof?'基金净值':fund?'净值与份额':'财务分析'}</button>
        <button type="button" data-tab="edit">${icon('sliders',14)}编辑常显</button></div>
      <div class="qd-body"></div></div>`)
  const panel=$('#quoteDetails'),dialog=$('#drawer'),body=$('.qd-body',panel)
  const alive=()=>panel.isConnected&&dialog.open
  const current=id=>alive()&&part==='report'&&request===id
  const chart={}
  function bindTrend(){
    const root=$('.fin-trend',body)
    if(!root)return
    const metric=$('#qdMetric',root)
    chart.key=metric.value
    chart.mode=$('[data-trend][aria-pressed=true]',root).dataset.trend
    function change(patch,focus){
      const expanded=$('.fin-history',root)?.open
      Object.assign(chart,patch)
      root.outerHTML=trend(reports,period,hk,chart)
      bindTrend()
      const table=$('.fin-history',body)
      if(expanded&&table)table.open=true
      if(focus)$(focus,body)?.focus({preventScroll:true})
    }
    metric.onchange=()=>change({key:metric.value},'#qdMetric')
    const horizon=$('[data-window]',root)
    if(horizon)horizon.onclick=()=>change({expanded:!chart.expanded},'[data-window]')
    $$('[data-trend]',root).forEach(b=>b.onclick=()=>change({mode:b.dataset.trend},'[data-trend][aria-pressed=true]'))
    $$('[data-fin-key]',body).forEach(b=>{
      b.setAttribute('aria-pressed',String(b.dataset.finKey===chart.key))
      b.onclick=()=>change({key:b.dataset.finKey})
    })
    const bars=$$('[data-point]',root),details=$$('[data-readout]',root)
    bars.forEach((bar,i)=>{
      const select=()=>bars.forEach((b,j)=>{
        b.tabIndex=i===j?0:-1
        b.setAttribute('aria-pressed',String(i===j))
        details[j].hidden=i!==j
      })
      bar.onpointerenter=bar.onclick=bar.onfocus=select
      bar.onkeydown=e=>{
        const dest={ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:bars.length-1}[e.key]
        if(!Number.isInteger(dest))return
        e.preventDefault()
        bars[dest]?.focus()
      }
    })
  }
  function paintFinance(){
    const expanded=$('.fin-history',body)?.open
    css($('.qd-fin',body),statements(book,reports,period,chart))
    bindTrend()
    const table=$('.fin-history',body)
    if(expanded&&table)table.open=true
  }
  function renderReports(){
    const choices=Object.fromEntries(reports.map(r=>[r.end,periodName(r)]))
    css(body,`<div class="qd-fin-head"><h3>关键指标 <small>${reports.length} 期</small></h3>
      <div class="fin-period"><button type="button" data-step="1" title="上一报告期" aria-label="上一报告期">${icon('left',16)}</button>
      <select aria-label="选择报告期" id="qdPeriod">${opts(choices,reports[period].end)}</select>
      <button type="button" data-step="-1" title="下一报告期" aria-label="下一报告期">${icon('right',16)}</button></div></div>
      ${chart.short?'<div class="fin-warning">长历史暂不可用，显示近期报表。<button type="button" class="link" data-full>重试长历史</button></div>':''}
      <div class="qd-fin"></div>`)
    const field=$('#qdPeriod',body),steps=$$('[data-step]',body)
    const select=i=>{
      if(!reports[i])return
      period=i
      field.value=reports[period].end
      for(const b of steps)b.disabled=!reports[i+Number(b.dataset.step)]
      paintFinance()
    }
    field.onchange=()=>select(reports.findIndex(r=>r.end===field.value))
    for(const b of steps)b.onclick=()=>select(period+Number(b.dataset.step))
    const retryLong=$('[data-full]',body)
    if(retryLong)retryLong.onclick=()=>loadReports(true)
    select(period)
    if(showCheck){
      showCheck=false
      const check=$('.qd-check',body)
      if(check){
        check.open=true
        check.closest('.qd-roll').scrollIntoView({block:'nearest'})
      }else notify('当前缺少可核对的近 12 个月数据或报价')
    }
  }
  async function loadReports(reload=false){
    if(reports&&!reload){renderReports();return}
    const old=reports?.[period]?.end
    const id=++request
    css(body,loading('正在核对报告期和财报币种…'))
    try{
      const full=!!S.info?.reportDepth
      let data
      try{
        data=await financialData(code,undefined,full)
        if(!current(id))return
        chart.short=false
      }catch(error){
        if(!full||!current(id))throw error
        data=reports?{reports}:await financialData(code)
        if(!current(id))return
        chart.short=true
      }
      if(!current(id))return
      reports=data.reports
      period=Math.max(0,reports.findIndex(r=>r.end===old))
      renderReports()
    }catch(e){
      if(current(id))css(body,retry('暂未取得财务数据',e.message))
    }
  }
  async function loadFund(){
    const id=++request
    if(lof){
      css(body,loading('读取基金净值…'))
      const data=await api('fund-history?code='+code).catch(()=>null)
      if(!current(id))return
      const r=data?.code===code&&!data.money?data.rows?.at(-1):null
      const values=r?grid(cell('单位净值',num(r[1],4))+cell('累计净值',num(r[2],4))+cell('净值日涨幅',rate(r[3],true),tone(r[3]))):
        '<p class="qd-source">暂时无法核对该份额的净值。<button type="button" class="link" data-retry>重试</button></p>'
      css(body,section('场内 LOF · 基金净值',values,r?date(r[0]):'')+
        '<p class="qd-source">'+(data?.stale?'上次成功读取的快照。':data?.recentUnavailable?'近期披露暂未核对。':'')+'天天基金披露净值，日期可能早于场内报价。</p>'+
        button('page','funds/lof/'+code,'查看基金走势'+icon('right',14),'btn'))
      return
    }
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
    let reset=false
    const read=()=>picks.map(x=>x.value)
    let previous=read()
    picks.forEach((s,i)=>s.onchange=()=>{
      reset=false
      const j=previous.indexOf(s.value)
      if(j!==-1&&j!==i)picks[j].value=previous[i]
      previous=read()
    })
    $('[data-reset]',body).onclick=()=>{
      const defaults=extraFields({},type,hk)
      picks.forEach((s,i)=>s.value=defaults[i])
      reset=true
      previous=read()
    }
    $('[data-apply]',body).onclick=()=>{
      dialog.close()
      apply(reset?null:read())
    }
  }
  function show(tab){
    part=tab
    panel.dataset.finance=String(tab==='report'&&!fund)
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
      if(!block)return
      if(!ratios||!$('.qd-check',block))css(block,multiples(book,reports))
      else{
        $('h3 small',block).textContent='总市值 '+num(book.market_cap)+' 亿'
        css($('.qd-facts',block),liveRatios(reports[0],ratios))
      }
    }
  })
  show(directReport?'report':enabled&&history?'value':'main')
}
