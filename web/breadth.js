// Exchange selectors and cache status share the existing multi-factor page.
import {S,esc,date,icon,num} from './ui.js'

const names={cn:'全 A',hk:'全港'}
export const wide=key=>key==='cn'||key==='hk'
export const config=p=>wide(p.pool)?S.info.breadth?.[p.pool]:null
export const currency=r=>r.region==='hk'?'港元':'元'
export const metricsFor=r=>S.info.breadth?.[r.region||r.pool]?.metrics||S.info.blend.metrics
export function switcher(p){
  if(!S.info.breadth)return ''
  return `<nav class="mix-scope" aria-label="选择选股市场">${Object.entries({fixed:'样本与分组',...names}).map(([k,v])=>{
    const active=k==='fixed'?!wide(p.pool):k===p.pool
    return `<a href="#strategies/blend${k==='fixed'?'':'/'+k}" ${active?'aria-current="page"':''}>${v}</a>`
  }).join('')}</nav>`
}
export function rangeStart(end,first,years){
  if(years==='all')return first
  const d=new Date(end+'T00:00:00Z'),m=d.getUTCMonth()
  d.setUTCFullYear(d.getUTCFullYear()-Number(years))
  if(d.getUTCMonth()!==m)d.setUTCDate(0)
  const start=d.toISOString().slice(0,10)
  return start<first?first:start
}
export const startLimit=(p,status)=>p.benchmark==='hs300'&&status.benchmarks?.hs300||status.signals[0]
export const benchmarkName=(p,status)=>p.pool==='hk'?'恒生指数':p.benchmark==='sh'||
  (p.benchmark==='auto'&&p.start<status.benchmarks?.hs300)?'上证指数':'沪深 300'
export const marketBases={available:'可核验财报',strict:'严格时点',lagged:'滞后四季',revised:'含修订 · 探索回看'}
export const lotModes={dated:'仅用历史记录',estimate:'缺失时按目录估算'}
export const ratioTiming={recent:'当日或此前 15 天',exact:'仅选股当日'}
export const benchmarks={auto:'自动',sh:'上证指数',hs300:'沪深 300（2005 年起）'}
// Preserve the requested interval when an older archive is temporarily active.
// Null means there was no usable saved range. An empty intersection is distinct.
export function restoredRange(stored,begin,end){
  const cut=stored?.latest?end:stored?.end
  if(![stored?.start,cut].every(s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)))return null
  const start=stored.full||stored.start<begin?begin:stored.start
  const last=cut>end?end:cut
  if(start>=last)return {empty:true}
  return {start,end:last,clipped:(!stored.full&&start!==stored.start)||cut!==last}
}
export function marketParams(spec,stored,status={}){
  const defaults=spec.defaults
  const begin=status.signals?.[0]||S.info.start,end=status.through||S.info.end
  const p={...defaults,start:begin,end}
  if(status.ready&&status.version===1){
    if(p.pool==='cn'){p.basis='strict';if(p.benchmark)p.benchmark='hs300'}
    if(p.timing)p.timing='exact'
    if(p.lotMode)p.lotMode='estimate'
  }
  if(!stored||stored.pool!==p.pool)return p
  if(Object.hasOwn(spec.boards,stored.board))p.board=stored.board
  if(p.pool==='cn'&&Object.hasOwn(marketBases,stored.basis)&&
      (stored.basis!=='available'||defaults.benchmark&&status.version!==1))p.basis=stored.basis
  if(defaults.benchmark&&status.version!==1&&Object.hasOwn(benchmarks,stored.benchmark))p.benchmark=stored.benchmark
  if(defaults.timing&&status.version!==1&&Object.hasOwn(ratioTiming,stored.timing))p.timing=stored.timing
  if(defaults.lotMode&&status.version!==1&&Object.hasOwn(lotModes,stored.lotMode))p.lotMode=stored.lotMode
  if(stored.weights&&typeof stored.weights==='object'&&Object.keys(stored.weights).length&&
    Object.entries(stored.weights).every(([k,w])=>Object.hasOwn(spec.metrics,k)&&Number.isInteger(w)&&w>=1&&w<=100))
    p.weights=stored.weights
  const range=restoredRange(stored,begin,end)
  if(range&&!range.empty){p.start=range.start;p.end=range.end}
  if(p.benchmark==='hs300'&&p.start<status.benchmarks?.hs300){
    if(p.end<=status.benchmarks.hs300)p.benchmark='auto'
    else p.start=status.benchmarks.hs300
  }
  for(const [k,min,max,integer] of [['slots',1,30,true],['coverage',0,100,true],['liquidity',0,1000000,true],
          ['capital',10000,100000000,true],['commission',0,30],['minimum',0,30],['slip',0,100]]){
    const x=stored[k]
    if(Number.isFinite(x)&&x>=min&&x<=max&&(!integer||Number.isInteger(x)))p[k]=x
  }
  return p
}

const action=(key,label,cls='link',disabled=false)=>`<button type="button" data-mix="${key}" class="${cls}" ${disabled?'disabled':''}>${label}</button>`
const mb=n=>n>=1073741824?num(n/1073741824,2)+' GiB':num((n||0)/1048576,1)+' MiB'
export function updateView(s){
  const sync=s.partial?'继续同步':s.version===1?'扩展历史数据':s.ready?'检查收盘更新':'同步收盘数据'
  const current=s.ready&&s.through?'可用至 '+date(s.through):'等待首批数据'
  const pending=s.pendingEnd&&s.pendingEnd!==s.through?' · 目标 '+date(s.pendingEnd):''
  return `<div class="mix-update" role="status">
    ${s.running||s.external?`<div class="mix-sync"><i class="spinner"></i>${esc(s.external?'本机正在同步'+(s.label?' · '+s.label:'收盘数据'):s.label||'检查交易日历')}${s.progress?' · 本步 '+num(s.progress,1)+'%':''}${s.external?'':action('pause','暂停','btn')}</div>
      <progress aria-label="当前步骤进度" max="100" ${s.progress?`value="${Number(s.progress)}"`:''}></progress><p>${esc(current+pending)}。校验通过后切换。</p>`:
      `<div class="mix-sync">${s.invalid?'':action('sync',icon('refresh',16)+(s.busy?'另一市场正在同步':sync),'btn primary',s.busy)}
        ${s.size&&!s.busy?action('clear','清理该市场缓存'):''}</div>`}
    ${s.error?'<p class="warntext">'+esc(s.error)+'</p>':''}
    ${!s.running&&!s.external&&s.partial?'<p>已保留上次进度。'+(s.ready?'页面仍可查看上次完整结果。':'完成后可查看排名和回测。')+'</p>':''}
  </div>`
}

export function intro(p,s){
  const hk=p.pool==='hk',spec=config(p)
  const rows=[
    ['可选因子',Object.keys(spec.metrics).length+' 项 · '+Object.keys(spec.presets).length+' 套方案'],
    ['月末回测',hk?'1998 年起 · 按可用数据':'1990 年起 · 按可用数据'],
    ['基准与币种',hk?'恒生指数 · 港元':'上证指数或沪深 300 · 人民币'],
    ['本机缓存上限',mb(s.cap)]
  ]
  return `<section class="panel mix-onboard mix-prepare">
    <div><h2>${hk?'全港选股':'全 A 选股'}</h2>
    <p>${hk?'覆盖港元主板、GEM 和投资公司。':'覆盖沪深主板、科创板、创业板和北交所。'}同步后可按估值、财务和量价打分，按月回测。</p>
    <p>首次同步需数小时，流量可达数 GB。支持暂停续传，完成后可离线回测。</p>
    <div data-sync>${updateView(s)}</div></div>
    <dl>${rows.map(([key,value])=>`<div><dt>${key}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
  </section>`
}

function verification(s,hk){
  if(!s.ready||!s.audit)return ''
  const a=s.audit,f=s.finance||{},t=s.identities?.transfers
  const notes=hk?[
    t&&`同一证券转板或换码 ${num(t,0)} 组。身份和日期都能核实才接续持仓，换码前后的行情与财报按原代码保留。`,
    f.statementReports&&`${num(f.statementReports,0)} 条记录由资产负债表或利润表补充，须匹配同一报告期的业绩公告。`,
    a.rawLegacy&&`早期香港行情有 ${num(a.rawLegacy,0)} 个交易记录经腾讯与新浪交叉核对，另有 ${num(a.unmatchedLegacy||0,0)} 条缺少同日对应价格，已剔除。`,
    a.resumptionReferences&&`按公告和港交所资料重算 ${num(a.resumptionReferences,0)} 次长期停牌期间的合股及发售参考价。临时柜台交易、特殊分派和早期价格单位可能仍有遗漏。`,
    a.offerReferences&&`${num(a.offerReferences,0)} 次供股或公开发售按条款重算除权参考价。仅折算原持仓，未模拟实际缴款或新股到账。`,
    (a.offerConflict||a.resumptionConflict)&&`另有 ${num((a.offerConflict||0)+(a.resumptionConflict||0),0)} 次交易日期或前收不符，保留行情源参考价。`,
    s.sourceErrors?.ratios&&`估值数据仍有 ${num(s.sourceErrors.ratios,0)} 个来源分片未取得。不同采样区间有重叠，以每日实际可用的记录为准。`
  ]:[
    a.exReviewed&&`独立复权序列覆盖 ${num(a.exReviewed,0)} 个代码，其中 ${num(a.exReferences||0,0)} 条除权参考价已修正。成交使用市场原价。`,
    s.sourceErrors?.actions&&`另有 ${num(s.sourceErrors.actions,0)} 个代码缺少独立复权序列，沿用日线来源的参考价。`
  ]
  const lines=notes.filter(Boolean)
  return lines.length?`<details class="mix-audit"><summary>历史数据核对记录</summary>${lines.map(x=>`<p>${esc(x)}</p>`).join('')}</details>`:''
}
export function marketSource(p,s){
  const hk=p.pool==='hk',spec=config(p),c=s.coverage||{},identity=s.identities||{}
  const cells=[['当前目录',s.total],['当日有效日线',c.traded],[hk?'一年内已披露':'有两类报表',c.reports]]
  const breakdown=Object.entries(spec.boards).filter(([k])=>s.boards?.[k]).map(([k,v])=>v+' '+num(s.boards[k],0)).join('　')
  return `<div class="mix-drawer">
    ${s.ready?`<div class="mix-line">${cells.map(([label,n])=>`<div><small>${label}</small><strong>${num(n,0)}</strong></div>`).join('')}</div>
      <section><h3>${date(s.through)} 收盘</h3><p>${breakdown}</p>
      <p>目录核对日 ${date(s.date)}。按代码计，${num(c.tapes,0)} 只取得日线文件，${num(s.total-c.tapes,0)} 只缺日线。当日有效日线要求有成交量和有效开高低收，缺开盘价的记录不计入。实际参评数随所选因子变化。
      ${hk?'当日有成交的证券中，同日匹配到 PE '+num(c.pe||0,0)+' 条、PB '+num(c.pb||0,0)+' 条。'+
        (c.peRecent!=null?'允许向前取 15 天时分别为 '+num(c.peRecent,0)+' 和 '+num(c.pbRecent||0,0)+' 条。':'')+'以上计数含非正值。':''}</p></section>`:''}
    <section><h3>本机缓存 · ${mb(s.size)} / ${mb(s.cap)}</h3>
      <p>${s.signals?.length?date(s.signals[0])+' 至 '+date(s.through)+'，含 '+num(s.signals.length,0)+' 个收盘截面。':''}${s.version===1?'当前仍在使用旧版短区间，完成历史扩展后切换。':''}更新会暂存新库，校验后替换旧版。可暂停续传，关闭网页后本机服务仍会继续。</p>
      <div data-sync>${updateView(s)}</div>
      ${verification(s,hk)}
      <p>首次同步可能需要数小时，流量可达数 GB。调权、翻页和回测均可离线使用。</p></section>
    <section><h3>名单与历史边界</h3>
      ${s.ready?`<p>另核对 ${num(s.archive||0,0)} 个已离开当前目录的代码，其中 ${num(c.archiveTraded||0,0)} 个有月末成交记录。${c.archiveReports!=null?'有财报记录的 '+num(c.archiveReports,0)+' 个，两类记录都有的 '+num(c.archiveBoth||0,0)+' 个。':''}${c.removed?'已核对 '+num(c.removed,0)+' 个摘牌日期。':''}</p>`:''}
      ${hk?`<p>港交所港元股本名单包含主板、GEM 和投资公司。排除人民币双柜台、非港元证券、ETF、信托、衍生品和非上市交易证券。临时柜台（02900–02999、08551–08600）及股权${s.ready?'共 '+num(c.temporary||0,0)+' 只，':''}不参与排名。</p>
      ${s.ready&&s.archive&&c.archiveReports===0?'<p class="warntext">已离开目录的证券暂未匹配到有效财报，使用财务因子时，这些证券不会入选。</p>':''}
      <p>核对披露易历史代码、上市和除牌日期。同一代码只保留可区分的最近一段，部分历史发行人和早期退市记录缺失，存在幸存者偏差。</p>
      ${identity.snapshots?`<p>自 2008 年末起核对 ${num(identity.snapshots,0)} 期历史名单，${num(identity.lots,0)} 个代码有历史手数，检测到 ${num(identity.changes,0)} 次变化。默认只用截至选股日已有的手数记录。可在回测设置中允许按目录估算，相关交易会单独标明。</p>
      <p>历史名单、每手股数与除牌日期参考 David M. Webb 的 Webb-site 数据（<a href="https://creativecommons.org/licenses/by/4.0/" class="link" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>），由 <a href="https://webb-database.com/dbpub/mcaphist.asp" class="link" target="_blank" rel="noopener noreferrer">Webb-database</a> 提供，已按本库代码与日期整理。</p>`:''}`:
      `<p>沪深名单来自交易所，北交所使用东方财富当日估值中的 920 代码。历史按上市与终止日期重建，没有完整日期时只用当月可核对的证券。北交所从开市日起计。${c.unmapped?'未能映射的北交所旧代码共 '+c.unmapped+' 条。':''}</p>
      <p>最新观察排除风险警示和退市整理股。${s.ready?`本次排除 ${num(c.risk||0,0)} 只。${c.szRisk?'深市按简称变更日处理。':'深市简称变更表暂不可用。'}${c.shQuarters?'沪市根据 '+num(c.shQuarters,0)+' 个季度的公告核对。'+(c.shConfirmed?'另有 '+num(c.shConfirmed,0)+' 条带日期的状态记录，优先使用交易所资料与公告原文。':'')+'其余生效日按公告推算。':'沪市风险警示公告暂不可用。'}`:'历史结合深市简称变更和沪市风险警示公告。'}北交所只采用已核对的历史公告。已知退市整理首日不限幅，后续按板块限幅。风险事件可能遗漏，特殊停复牌也会造成日期偏差。历史只排除当时已知的风险，简称按现有信息展示，退市与换股可能有遗漏。</p>`}
      ${hk?'<p>已核对恒生银行等 10 宗现金退出。自生效公告后的下一交易日起计入应收款，预计付款期限日收盘后才能用于调仓。若有现金和换股两种选择，模拟采用现金。</p>':''}
      <p>无成交、窗口不完整或缺少所选因子时不补零。覆盖率低于要求的月末目标为空仓，持仓若无法卖出则顺延。停牌持仓按最后可得收盘价估值。已确认摘牌、对价未核实的持仓按零估值，实际回收金额可能更高。</p>
    </section>
    <section><h3>估值与量价</h3>
      ${hk?`<p>PE、PB 使用百度股市通的历史观测。可只用选股当日，或向前取最近 15 个自然日内的值，已匹配的业绩公告从次日起使旧估值失效。东方财富的财务指标须与披露易的业绩公告匹配，从公告次日算起，报告期距选股日不超过一年。历史修订版本无法逐项确认。</p>
        <p>新浪港股日线和前复权系数用于还原收益。成交规模按收盘价乘股数估算，仅用于流动性筛选与下单限额。没有精确成交额或换手率时不提供相关因子。</p>`:
      `<p>新浪与搜狐日线交叉核对，东方财富提供合并报表、历史股本和月末市值。总市值须与未复权收盘价核对，市净率扣除其他权益工具。滚动利润使用已公告的本期、上年末和上年同期。</p>
        <p>可核验财报使用选股日前已能确认、且两表齐备的最近报告期，最远回溯 730 天。严格时点只看最新已公告报告期。两者都要求公告和版本日期早于选股日。滞后四季使用上年同期报表。含修订模式只用于探索，存在前视偏差。</p>`}
    </section>
    <section><h3>成交与对照</h3>
      <p>月末按完整样本打分，次日开盘先卖后买。延续持仓不强制等权，不递补。新买入不超过近 20 个交易日日均成交规模的 5%，未模拟排队、卖出冲击或实际分红到账。</p>
      <p>${hk?'以港元记账。印花税、交易、结算及监管费用按成交日历史费率估算，早期场景考虑当时的最低佣金。':'以人民币记账，按成交日期和板块估算限幅、新股首日规则、佣金与税费。北交所按 30% 限幅，科创板至少买入 200 股。'}</p>
      <p>对照使用相同候选、初始资金和费用。${benchmarkName(p,s)}为价格指数，股票按除权参考价近似再投。历史模拟不保证未来收益。</p>
    </section>
  </div>`
}

export function pages(total,current,limit=50){
  const last=Math.ceil(total/limit)
  if(last<=1)return ''
  const go=(key,label,title,off)=>`<button data-mix="turn" data-key="${key}" type="button" aria-label="${title}" ${off?'disabled':''}>${label}</button>`
  return `<div class="mix-pages">${go(current-1,icon('left',13),'上一页',current<=0)}
    <select data-select="page" aria-label="跳转排名页">${Array.from({length:last},(_,j)=>`<option value="${j}" ${j===current?'selected':''}>${j*limit+1} – ${Math.min(total,(j+1)*limit)}</option>`).join('')}</select>
    ${go(current+1,icon('right',13),'下一页',current>=last-1)}</div>`
}
