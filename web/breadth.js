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
export function marketParams(spec,stored,status={}){
  const defaults=spec.defaults
  const begin=status.signals?.[0]||S.info.start,end=status.through||S.info.end
  const p={...defaults,start:begin,end}
  if(!stored||stored.pool!==p.pool)return p
  if(Object.hasOwn(spec.boards,stored.board))p.board=stored.board
  if(p.pool==='cn'&&['strict','lagged','revised'].includes(stored.basis))p.basis=stored.basis
  if(stored.weights&&typeof stored.weights==='object'&&Object.keys(stored.weights).length&&
    Object.entries(stored.weights).every(([k,w])=>Object.hasOwn(spec.metrics,k)&&Number.isInteger(w)&&w>=1&&w<=100))
    p.weights=stored.weights
  const cut=stored.latest?end:stored.end
  if([stored.start,cut].every(s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s))&&
      stored.start<cut&&cut<=end&&cut>begin){
    p.start=stored.full||stored.start<begin?begin:stored.start
    p.end=cut
  }
  for(const [k,min,max,integer] of [['slots',1,30,true],['coverage',0,100,true],['liquidity',0,1000000,true],
          ['capital',10000,100000000,true],['commission',0,30],['minimum',0,30],['slip',0,100]]){
    const x=stored[k]
    if(Number.isFinite(x)&&x>=min&&x<=max&&(!integer||Number.isInteger(x)))p[k]=x
  }
  return p
}

const action=(key,label,cls='link',disabled=false)=>`<button type="button" data-mix="${key}" class="${cls}" ${disabled?'disabled':''}>${label}</button>`
const mb=n=>num((n||0)/1048576,1)+' MiB'
export function updateView(s){
  const sync=s.partial?'继续同步':s.ready?'检查收盘更新':'同步收盘数据'
  return `<div class="mix-update" role="status">
    ${s.running||s.external?`<div class="mix-sync"><i class="spinner"></i>${esc(s.external?'本机正在同步'+(s.label?' · '+s.label:'收盘数据'):s.label||'检查交易日历')}${s.progress?' · '+num(s.progress,1)+'%':''}${s.external?'':action('pause','暂停','btn')}</div>
      <progress aria-label="收盘数据同步进度" max="100" ${s.progress?`value="${Number(s.progress)}"`:''}></progress>`:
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
    ['选股截面','13 个月末和最新收盘'],
    ['基准与币种',spec.benchmark+' · '+(hk?'港元':'人民币')],
    ['本机缓存上限',mb(s.cap)]
  ]
  return `<section class="panel mix-onboard mix-prepare">
    <div><h2>${hk?'全港选股':'全 A 选股'}</h2>
    <p>${hk?'覆盖港元主板、GEM 和投资公司。':'覆盖沪深主板、科创板、创业板和北交所。'}同步后可按估值、财务和量价打分，按月回测。</p>
    <p>首次同步可能需要一小时以上，下载量可达数百 MB。支持暂停续传，回测可离线使用。</p>
    <div data-sync>${updateView(s)}</div></div>
    <dl>${rows.map(([key,value])=>`<div><dt>${key}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
  </section>`
}

export function marketSource(p,s){
  const hk=p.pool==='hk',spec=config(p),c=s.coverage||{}
  const cells=[['当前目录',s.total],['当日有效日线',c.traded],['有财报记录',c.reports]]
  const breakdown=Object.entries(spec.boards).filter(([k])=>s.boards?.[k]).map(([k,v])=>v+' '+num(s.boards[k],0)).join('　')
  return `<div class="mix-drawer">
    ${s.ready?`<div class="mix-line">${cells.map(([label,n])=>`<div><small>${label}</small><strong>${num(n,0)}</strong></div>`).join('')}</div>
      <section><h3>${date(s.through)} 收盘</h3><p>${breakdown}</p>
      <p>目录核对日 ${date(s.date)}。按代码计，${num(c.tapes,0)} 只取得日线文件，${num(s.total-c.tapes,0)} 只缺日线。当日有效日线要求有成交量和有效开高低收，缺开盘价的记录不计入。实际参评数随所选因子变化。
      ${hk?'当日成交中匹配到 PB '+num(c.pb,0)+' 条、PE '+num(c.pe,0)+' 条，含非正值。':''}</p></section>`:''}
    <section><h3>本机缓存 · ${mb(s.size)} / ${mb(s.cap)}</h3>
      <p>只留最近 13 个完整月末和最新观察日的选股数据及撮合价格。更新期间另存一份临时数据，完成后替换旧版。同步可暂停，关闭网页后本机服务仍会继续。</p>
      <div data-sync>${updateView(s)}</div>
      <p>按需同步可能用时一小时以上，会下载数百 MB 公开行情。调权、翻页和回测均可离线使用。</p></section>
    <section><h3>名单与历史边界</h3>
      ${s.ready?`<p>另核对 ${num(s.archive||0,0)} 个已离开当前目录的代码，其中 ${num(c.archiveTraded||0,0)} 个有月末成交记录。</p>`:''}
      ${hk?`<p>港交所港元股本名单包含主板、GEM 和投资公司。排除人民币双柜台、非港元证券、ETF、信托、衍生品和非上市交易证券。临时柜台（02900–02999、08551–08600）及股权${s.ready?'共 '+num(c.temporary||0,0)+' 只，':''}不参与排名。</p>
      <p>历史按上市日期和实际成交核对，另查披露易已除牌代码。无法完全还原已退市及代码复用的证券，可能有幸存者偏差。</p>`:
      `<p>沪深名单来自交易所，北交所使用东方财富当日估值中的 920 代码。历史按当月估值文件重建。</p>
      <p>最新观察排除风险警示和退市整理股。${s.ready?`本次排除 ${num(c.risk||0,0)} 只。${c.szRisk?'深市按简称变更日处理。':'深市简称变更表暂不可用。'}${c.shQuarters?'沪市根据 '+num(c.shQuarters,0)+' 个季度的公告简称、实施及撤销公告推算生效日。':'沪市风险警示公告暂不可用。'}`:'历史结合深市简称变更和沪市风险警示公告。'}北交所只采用已核对的历史公告。已知退市整理首日不限幅，后续按板块限幅。风险事件可能遗漏，特殊停复牌也会造成日期偏差。历史只排除当时已知的风险，简称按现有信息展示，退市与换股可能有遗漏。</p>`}
      ${hk?'<p>恒生银行（00011）私有化按每股 155 港元处理。2026.01.27 计入应收款，按公告预计付款期限在 02.04 收盘后转为可用现金。其余未核实的退市结算可能缺失。</p>':''}
      <p>无成交、窗口不完整或缺少所选因子时不补零。覆盖率低于要求的月末目标为空仓，持仓若无法卖出则顺延。停牌、退市未结算的持仓按最后可得收盘价估值。</p>
    </section>
    <section><h3>估值与量价</h3>
      ${hk?`<p>PE、PB 使用百度股市通的当日历史值。东方财富的财务指标须与披露易的业绩公告匹配，从公告次日算起，报告期距选股日不超过一年。历史修订版本无法逐项确认。</p>
        <p>新浪港股日线和前复权系数用于还原收益。成交规模按收盘价乘股数估算，仅用于流动性筛选与下单限额。没有精确成交额或换手率时不提供相关因子。</p>`:
      `<p>搜狐日线、东方财富合并报表和月末市值。总市值须与未复权收盘价核对，市净率扣除其他权益工具。滚动利润使用已公告的本期、上年末和上年同期。</p>
        <p>严格时点要求公告、更新日都早于选股日。滞后四季使用上年同期报表。含修订模式只用于探索，存在前视偏差。</p>`}
    </section>
    <section><h3>成交与对照</h3>
      <p>月末按完整样本打分，次日开盘先卖后买。延续持仓不强制等权，不递补。新买入不超过近 20 个交易日日均成交规模的 5%，未模拟排队、卖出冲击或实际分红到账。</p>
      <p>${hk?'以港元记账，按当前每手股数估算。买卖双方各计 0.1% 印花税，进位到整港元，另计交易、结算及监管费用。历史每手股数可能不同。':'以人民币记账，按板块估算开盘涨跌停。北交所按 30% 限幅，科创板至少买入 200 股。'+(c.ipo?'查到上市日期的新股，沪深前五个交易日、北交所首日不限幅。':'上市日期暂不可用，未还原新股无限幅。')}</p>
      <p>对照使用相同候选、初始资金和费用。${spec.benchmark}为价格指数，股票按除权参考价近似再投。历史模拟不保证未来收益。</p>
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
