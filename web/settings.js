import {S,categories,category,isFactor,factorMetric,frequency,study,$,$$,api,button,cash,css,date,drawer,esc,ext,icon,name,notify,num,opts,modelOptions,saveCSV,tag} from './ui.js'
import {filteredOrders} from './dashboard.js'

const select=(key,title,items,v)=>`<label>${title}<select name="${key}">${(key==='model'?modelOptions:opts)(items,v)}</select></label>`
const input=(key,title,v,min,max,step=1)=>`<label>${title}<input type="number" name="${key}" min="${min}" max="${max}" step="${step}" value="${v}" required></label>`
export function form(p,mode='run'){
  const lab=mode==='lab'
  const i=S.info,ranked=isFactor(p.model)
  const labels=Object.fromEntries(categories[category(p.model)].keys.map(k=>[k,i.models[k]]))
  const day=k=>`<input type="date" name="${k}" min="${i.start}" max="${i.end}" value="${p[k]}" required>`
  const content=`<form id="configuration" data-mode="${mode}"><div class="drawer-body">
    <section><h3>时间和股票池</h3><div class="fields">
    <label>起始日期${day('start')}</label><label>截止日期${day('end')}</label></div>
    <div class="presets">${button('dates','all','全部区间','mini-btn')+button('dates','front','截至 2024 年','mini-btn')+button('dates','back','2025 年起','mini-btn')+button('dates','year',i.end.slice(0,4)+' 年','mini-btn')+(i.referenceEnd&&i.end>i.referenceEnd?button('dates','original','原始样本','mini-btn'):'')}</div>
    ${select('scope','固定股票池',i.scopes,p.scope)}
    <p>采用 2022 年中报披露时的持仓名单。每次运行从空仓开始，均线会使用区间前的历史。</p></section>
    ${ranked?`<section><h3>因子选股</h3>
      <div class="fields">${select('model','排序依据',labels,p.model)}${input('slots','目标持仓数',p.slots,1,30)}</div>
      <p>低波动按季末排名，其余因子按月末排名。下一交易日开盘换入新成员，留在名单中的持仓不重置权重。</p></section>`:`<section><h3>触发条件</h3>
      <div class="fields">${select('model','G / S 模型',labels,p.model)}
        ${select('filters','指标组合',i.filters,p.filters)}
        ${input('activity','活跃度下限 ≥',p.activity,0,30,.1)}
        ${input('window','G 窗口 · 含当日',p.window,0,60)}
        ${select('flow','资金代理',i.flows,p.flow)}${input('floor','资金门槛 >',p.floor,-100,100,.1)}</div>
      <p>活跃度 3 对应紫柱起点假设，6 对应大牛线假设。窗口填 1 表示同日，填 0 表示等到 S 前首次满足。</p>
    </section>`}
    <details class="advanced"><summary>${ranked?'资金与交易成本':'仓位、退出与交易成本'} ${icon('down',15)}</summary>
    <section><h3>${ranked?'资金与成交':'仓位和退出'}</h3>
      ${input('capital','初始资金 · 元',p.capital,10000,100000000)}
      ${ranked?'':`<div class="fields">${input('slots','最大持仓数',p.slots,1,30)}${input('hold','最长交易日 · 0 仅等 S',p.hold,0,252)}</div>`}
      <p>${ranked?'新仓按组合权益除以目标持仓数预算。':'按成交额排序，等额分配预算。'}次日开盘先卖后买，每笔至少 100 股。开盘封板时买涨停、卖跌停的订单受限。</p>
    </section>
    <section><h3>每笔单边成本</h3><div class="fields">
    ${input('commission','佣金 · bp',p.commission,0,30,.1)}
    ${input('minimum','最低佣金 · 元',p.minimum,0,30,.01)}
    ${input('slip','滑点 · bp',p.slip,0,100,.1)}
    <label>过户费 · bp<input disabled value="0.1"></label></div>
    <p>1 bp 等于 0.01%。另计卖出印花税，2023-08-28 起由 10 bp 降为 5 bp。</p></section>
    </details>
    <p class="warntext" id="formError" role="alert"></p>
   </div><div class="drawer-foot">${button('defaults','',icon('reset',15)+'恢复默认','subtle')}<button class="btn primary" type="submit" id="runTest">${lab?'比较策略':'运行回测'} ${icon('arrow',15)}</button></div></form>`
  drawer(lab?'调整比较条件':'调整回测参数',content.replaceAll('<button data-a=','<button type="button" data-a='),lab?'统一调整「'+categories[category(p.model)].name+'」组的比较条件':'参数可在回测页另存为策略')
  const el=$('#configuration'),extra=el.querySelector('.advanced')
  el.addEventListener('invalid',e=>{if(extra.contains(e.target))extra.open=true},true)
  // Keep the other parameter values so switching combinations never loses edits.
  const refresh=()=>{
    const only=el.elements.filters.value
    for(const [field,ignored] of Object.entries({activity:['g','gf'],flow:['g','ga'],floor:['g','ga'],window:['g']})){
      const input=el.elements[field]
      input.closest('label').hidden=ignored.includes(only)
    }
  }
  if(!ranked){el.elements.filters.addEventListener('change',refresh);refresh()}
}
export function readForm(){
  const entries=Object.fromEntries(new FormData($('#configuration')))
  for(const k in entries)if(typeof S.info.settings[k]==='number')entries[k]=Number(entries[k])
  return entries
}
function about(){
  const x=S.info,usage=x.storage
  const mb=n=>num(n/1048576,2)+' MiB'
  const storage=x.mobile?`<section><h3>手机数据</h3>
    <p>内置 ${x.series} 条证券与指数序列，${num(x.bars,0)} 条日线，截至 ${x.end}。未压缩 ${mb(usage.bytes)}，直接从安装包按需读取。离线可回测和复盘，联网后恢复行情。分时、盘口和新增日线仅在内存中使用。</p></section>`:`<section><div class="section-top"><h3>本机空间</h3>${button('storage','','本地管理 '+icon('right',14),'link')}</div>
    <p>项目文件 ${mb(usage.bytes)}，其中本地数据 ${mb(usage.localBytes)}。报价和页面回测留在内存。自选自动写入 local/watchlist.json。顶部指数、图表和策略保存在浏览器，可在本地管理中一起备份。</p></section>`
  drawer('方法与数据',`<div class="drawer-body about">
   <section><h3>观澜 ${tag('本地研究版','soft')}</h3>
    <p>依据同花顺决策先锋的公开案例重建候选规则。供应商模型、逐笔委托和完整信号历史均未取得。仅供研究，无账户连接或下单功能。</p>
    <p>${ext('https://mams.10jqka.com.cn/new/server/html/105904.html','产品介绍')}　${ext('https://u.thsi.cn/imgsrc/sns/674232b82d7fb3b03227068204c2707a_744_1121.png','示例图')}</p>
   </section>
   ${storage}
   ${x.volumeFactors?`<section><h3>量价与 ETF</h3>
    <p>在行情点「量价」看单只证券的历史分位。在策略库点「量价因子」看固定股票池的月度分组与 Rank IC。均按已收盘日线计算。未接入同花顺 iFinD 付费接口。</p>
    <p>「ETF 轮动」以月度等权为基准。「国家队动向」将具名披露与市场成交、交易所份额分开。申赎快照仅读取你选择的授权文件。</p></section>`:''}
   <section><h3>策略库</h3><p>共 ${Object.keys(S.info.models).length} 套规则，包括 ${categories.factors.keys.length} 套因子、${categories.classic.keys.length} 套经典技术和 2 套先锋候选规则。${S.info.mobile?'':'在行情详情或策略库点「个股优选」，按时间分段比较单只证券。因子策略需要多只股票排名，仅用于组合回测。'}选主策略，点加号可对照最多 3 条曲线。调整条件只改变当前比较，进入回测后再应用。方案保存在当前浏览器，可导出 JSON。</p>
   <p>因子组合只做多。按期末收盘排名，在下一交易日开盘卖出落选股，等额预算买入新成员，留在名单中的持仓继续持有。个股图上的 G/S 只作技术参考，不是因子组合的调仓依据。</p></section>
   <section><h3>预选观察池</h3><p>60 只股票按产业环节及指数权重分组。收盘对比截至 ${x.end}，点击名称查看行情，点击业务环节查看半年报。两套指数权重截至 2026-11-30。分组涨跌为所列股票的中位数，不代表整个板块或指数。名单独立于历史回测。</p></section>
   ${x.benchmarks?.length?`<section><h3>查行情与选指数</h3>
    <p>输入中文名或代码，点候选看图，点星标才会加入自选。沪深北公司也可试试拼音首字母。名称表按需读取，输入内容只在本机匹配。</p>
    <p>在「选择指数」里勾选，拖动已选名称可排序。点顶部指数看走势和对应 ETF。基金目录截至 ${x.fundsAsOf}，收录 ${x.benchmarks.length} 个指数和 ${x.benchmarks.reduce((n,i)=>n+i.funds.length,0)} 只场内 ETF，可能遗漏近期变更。</p>
    <p>指数行情来自腾讯、中证或国证。标有「收盘」的指数按日更新，光通信仅有收盘线。指数不做个股复权。港股指数和沪深上市的 ETF 可能对应不同交易日。</p></section>`:''}
   <section><h3>行情看板</h3><p>沪深北五档和港股快照来自腾讯公开行情。港股可能延迟，按港元和股显示，不提供五档。港股 PB 与分钟 K 来自东方财富。北京时间连续竞价时段按所选间隔轮询，页面隐藏或离开后停止。新鲜度由来源时间判断，盘中超过 15 秒会提示。已按交易所日历处理 2026、2027 年休市日。公开行情不保证低延迟或可交易性。</p>
   <p>沪深北股票分时截至 15:00，量按手显示，成交额折算成元。累计均价为成交额除以成交手数再除以 100。默认均线周期为 5、10、20、60，MACD 参数为 12、26、9。</p>
   <p>在 K 线上滚轮或双指缩放，拖动平移。输入根数按 Enter 确认。单击锁定十字线，左右键逐根移动，Page Up 和 Page Down 翻页，0 回最新，F 展开，Esc 退出。</p>
   <p>「设置」可改主图样式、均线周期和副图顺序。点副图名称更换指标，点右侧 × 移除。图表和复盘各自记住布局。日线 G/S 使用除权调整后的价格计算，切换显示口径不会重算信号。</p>
   <p>沪深北个股日 K 优先读取本地日线，缺少的历史从搜狐按需读取。前复权以最新一天为基准，后复权以首个可用交易日为基准。先按收盘价和参考价等比折算，再合并周、月 K。盘口和量额保留实际值。</p>
   <p>点「息」或「权」查看除权日、登记日、实施公告日及每 10 股分派。方案来自东方财富和新浪财经。「参」只表示参考价变化。可在复权菜单内隐藏标记。</p></section>
   <section><h3>三项信号</h3>
   <p><b>趋势</b>　默认将 3、7、13、27 日均线取平均。加权价位于均线上方并通过强势 K 线确认时标 G，跌到下方且弱势确认时标 S，仅在状态发生变化时标注。</p>
   <p><b>活跃度</b>　从影线、日内实体和跳空等价格幅度估算。紫柱阈值 3 和大牛线阈值 6 属于公开候选解释。该数值不能确认买方身份。</p>
   <p><b>资金</b>　按涨跌、实体和相对成交均价偏离计算有符号压力分。日线无法区分拆单、明盘与暗盘资金，分数不能换算为净流入金额。</p>
   <p>${ext('https://www.zhihu.com/tardis/bd/art/577196955','趋势参考')}　${ext('https://www.gupang.com/202401/66470.html','活跃度参考')}　${ext('https://www.darkflow.work/netflow-ranking','第三方资金榜')}</p></section>
   <section><h3>组合模拟</h3>
    <p>${date(x.start)} – ${date(x.end)}，固定使用两份 2022 年中报于 8 月 30 日披露的前 50 与前 100 只股票。保留后来合并和退市的标的，名称按历史名单显示。股票池偏向大盘股和创业板。</p>
    <p>收盘决定信号，次日开盘按等额预算模拟，先卖后买。实际可买手数用开盘价估计。跌停或停牌时卖单顺延，买单遇涨停或停牌即撤销。已知风险警示股不新增买入。按当日除权参考价近似折算持仓，期末以收盘计，未扣未来卖出费。</p>
    <p>沪深 300 为价格指数。同池等权为首日收盘等权持有、分红近似再投、无费用的参考线。超额为收益率之差。夏普采用零无风险利率和 252 个交易日。分段重跑只用于诊断，模型选择用到 2026 年案例。</p>
    <p>${ext('https://www.sse.com.cn/disclosure/fund/announcement/c/new/2022-08-30/510100_20220830_1_t5DxUU91.pdf','上证 50 组')}　${ext('https://notice.10jqka.com.cn/api/pdf/355816ca5a4fad3e.pdf','创业板组')}　${ext('https://q.stock.sohu.com/cn/600519/lshq.shtml','历史行情')}</p>
   </section>
   ${x.mobile?'':`<section><h3>本地服务</h3><p>默认仅在本机 127.0.0.1 运行。停用后可双击“启动研究台.cmd”重新打开。</p>${button('stop','',icon('stop',16)+'停止本地服务','btn')}</section>`}
  </div>`,'末次历史样本 '+date(x.end))
}
function exportMenu(){
  const choices=[['trades','已平仓明细','包括建仓、退出、费用、收益和信号日期'],['open','期末持仓','末日按收盘价估值，保留成本与股数'],
    ['curve','逐日净值','策略、沪深 300、同池等权、现金和仓位'],['log','执行日志','撤销、顺延与股数调整'],['variants','对照实验','各组参数、分段收益与风险'],['params','当前参数','日期、信号、费用和组合约束']]
  drawer('导出本次回测',`<div class="drawer-body">${choices.map(([k,title,desc])=>`<button class="choice" data-a="csv" data-v="${k}" ${k==='variants'&&S.info.mobile&&!S.compare?'disabled':''}><div><b>${title}</b><small>${desc}</small></div>${icon('download')}</button>`).join('')}</div>`,S.info.mobile?'CSV · UTF-8 · 选择保存位置':'CSV · UTF-8 · 下载到浏览器设置的位置')
}
function download(v){
  const d=S.data
  let title,arr
  if(v==='curve'){
    title='逐日净值'
    arr=[['日期','策略净值','沪深300净值','同池等权净值','回撤','仓位','持仓数','总权益_元','现金_元'],...d.curve.map((r,i)=>[...r.slice(0,3),d.equal[i],...r.slice(3)])]
  }else if(v==='trades'||v==='open'){
    title=v==='trades'?'已平仓明细':'期末持仓'
    const rows=$('#drawer').open?d[v]:filteredOrders(v==='open')
    const ranked=isFactor(S.params.model)
    arr=[['代码','名称',ranked?'调仓排名':'G日期','信号日','买入日','买入价','手数','调整后股数','买入含费成本','触发退出','卖出日','估值日','卖出或估值价','总费用','盈亏额','收益率','持有交易日','原因','顺延次数',...(ranked?[factorMetric(S.params.model)]:['活跃度','资金估计'])],
      ...rows.map(r=>[r.code,name(r.code),ranked?r.rank:r.anchor,r.signal,r.entry,r.entryPrice,r.units/100,r.qty,r.cost,r.due,r.exit,r.asof,r.price,r.fees,r.pnl,r.ret,r.days,r.reason,r.delays,...(ranked?[r.score]:[r.activity,r.flow])])]
  }else if(v==='variants'){
    if(!S.compare)return
    title='对照实验'
    arr=[['方案','开始','结束','累计收益','年化','最大回撤','夏普','胜率','已平仓','单边滑点_bp','参数'],...S.compare.variants.map(r=>[r.label,r.start,r.end,r.total,r.annual,r.drawdown,r.sharpe,r.win,r.trades,r.settings.slip,JSON.stringify(r.settings)])]
  }else if(v==='log'){
    title='执行日志';arr=[['日期','代码','类型','原因','信号日'],...d.log]
  }else{
    title='回测参数';arr=[['字段','取值'],...Object.entries(S.params)]
  }
  saveCSV('观澜-'+title+'-'+S.params.model+'-'+S.params.end,arr)
}
export async function settingsAction(a,v,rerun){
  if(a==='settings')form(['replay','cases'].includes(S.page)?study():S.params)
  if(a==='defaults'){
    const el=$('#configuration')
    const model=el?.elements.model.value||S.info.settings.model
    form({...S.info.settings,model,...(category(model)==='classic'?{filters:'g'}:{})},el?.dataset.mode||'run')
  }
  if(a==='dates'){
    const f=$('#configuration').elements
    f.start.value=({back:'2025-01-01',year:S.info.end.slice(0,4)+'-01-01'})[v]||S.info.start
    f.end.value=v==='front'?'2024-12-31':v==='original'?S.info.referenceEnd:S.info.end
  }
  if(a==='quick')return rerun({...S.params,hold:Number(v)})
  if(a==='csv')download(v)
  if(a==='export')exportMenu()
  if(a==='about'){S.info.storage=(await api('info')).storage;about()}
  if(a==='stop')drawer('停止服务',`<div class="drawer-body"><p>同一台电脑上已打开的研究台页面都会停止更新。回测保存在内存中，若需要留存请先导出。</p></div>
    <div class="drawer-foot">${button('close','','取消','btn')}${button('stopYes','','确定停止','btn primary')}</div>`)
  if(a==='stopYes'){
    S.stopLive?.()
    await api('stop',{stop:true})
    $('#drawer').close()
    $('#main').innerHTML=`<section class="loading"><h2>本地服务已停止</h2><p>双击“启动研究台.cmd”即可重新使用。</p></section>`
  }
}
