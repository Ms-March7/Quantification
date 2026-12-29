// Desktop shortcut. Load missing public catalogues only for specific searches.
// Each result uses the same action as its original screen, without adding to the watchlist.
import { readFundMarks } from './stars.js'
import { $, categories, category, esc, families, family, groupIds, icon, notify } from './ui.js'

const shortcuts=[
  ['我的自选','live/list/my','star','自选股 股票'],
  ['指数与 ETF','live/index/sh000001/day','chart','基金 宽基 指数'],
  ['策略优选','matchPick','target','个股优选 自动选策略'],
  ['走势对比','compareQuotes','chart','多股对比 叠加 指数比较'],
  ['ETF 库','etf','funds','场内基金 行业主题 筛选 T+0 T+1'],
  ['场外公募','funds/otc','book','基金库 基金净值 开放式 货币基金 指数联接'],
  ['场内 LOF','funds/lof','funds','基金库 LOF 上市开放式 场内基金 净值'],
  ['主力资金流向','strategies/flow','pulse','大单 超大单 净流入 净流出 主力资金'],
  ['游资观察','strategies/seats','layers','龙虎榜 营业部 席位 游资'],
  ['国家队动向','national','target','汇金 宽基异动 放量 国家队 成交 证金'],
  ['公开披露','national/reports','book','国家队 汇金公告 稳市 政策'],
  ['个股持仓','national/positions','layers','国新 诚通 证金 国家队持股 股东'],
  ['ETF 申赎','national/flows','funds','申购 赎回 折溢价 iopv 份额 ETF申购'],
  ['ETF 轮动','test/rotation','chart','配置 资产 轮动'],
  ['多因子选股','strategies/blend','layers','财务因子 估值因子 量价选股 价值 质量 盈利 组合 回测 权重 PE PB ROE'],
  ['全 A 选股','strategies/blend/cn','layers','全A 全A股 全市场选股 沪深北选股 A股多因子 A股回测'],
  ['全港选股','strategies/blend/hk','layers','全港股 港股选股 港股多因子 港股回测 GEM'],
  ['量价因子','strategies/factors/relvol','bars','量价 选股 因子分析 放量 缩量 换手率 流动性 RankIC IC ICIR 分组收益 因子检验'],
  ['ETF 资金','national/history','chart','全AETF 宽基资金 ETF历史 ETF净流入 放量 份额 申赎 历史统计'],
  ['行业选股','pool/industry','filter','成分股 按行业筛选'],
  ['编辑栏目','sections','edit','菜单 添加栏目 排序'],
  ['行情提醒','alerts','bell','价格提醒 涨跌幅 均线 穿越 到价 预警'],
  ['批量优选','batchMatch','target','自选策略 批量选策略'],
  ['策略回测','test','bars','组合 模拟'],
  ['预选池','pool','filter','行业 主题'],
  ['策略库','strategies','layers','选策略'],
  ['已标星','starred','star','收藏 排序'],
  ['自选分组','folders','folder','新建分组 自定义分组 管理分组'],
  ['我的策略','planList','bookmark','导入 参数'],
  ['个股复盘','replay','bars','交易记录'],
  ['案例核验','cases','book','先锋复现'],
  ['设置','appearance','gear','偏好 主题 浅色 深色 外观 刷新 自动刷新 间隔'],
  ['看板布局','layout','layers','字号 双击 侧栏宽度 涨跌配色 恢复上次页面'],
  ['行情列表设置','quotes','sliders','行距 列设置 价格位置 自选分时图 顶部指数'],
  ['K 线与副图','chart','bars','图表设置 均线 复权 前复权 后复权 不复权 分红 除权 副图 K线根数'],
  ['本地管理','storage','database','备份 数据 缓存 更新日线 增量补齐'],
  ['方法与数据','about','info','说明 帮助']
]
const normalize=s=>s.normalize('NFKC').toLowerCase().replace(/\s/g,'')
const direct=new Set(['storage','starred','folders','planList','about','matchPick','replay','compareQuotes','batchMatch','alerts','sections'])
// A text prefix is the only cold search that requests both catalogues.
// Ordinary keystrokes use local marks and directories already open in this tab.
export function fundQuery(text){
  const raw=text.normalize('NFKC').trim().toLowerCase()
  const match=raw.match(/^(基金|场外|lof|净值)(?:[\s/:]+|(?=\d{6}$))(.+)$/)
  const scope=match?.[1]
  return {q:normalize(match?.[2]||raw),scoped:!!scope,
    kinds:scope==='lof'?['lof']:scope==='场外'?['otc']:['otc','lof']}
}
export function directoryTargets(query,quotes){
  const {q,kinds,scoped}=fundQuery(query)
  if(scoped)return kinds
  if(!/^\d{6}$/.test(q))return []
  if(quotes.some(row=>row.lof&&row.code===q))return ['lof']
  // Shenzhen equities and OTC shares can share a code. Keep both destinations.
  if(q.startsWith('0')||!quotes.some(row=>!row.unconfirmed&&row.code===q))return ['otc']
  return []
}
function shareMatches(query,directory,preferFunds){
  const {q,kinds,scoped}=fundQuery(query)
  if(!q)return []
  const marks=new Map(readFundMarks()),hits=new Map(),byRank=new Map()
  const limit=scoped?12:5
  function add(market,code,name,search=''){
    if(!kinds.includes(market))return
    const id=market+'/'+code
    if(!code.includes(q)&&!search.includes(q)&&!normalize(name).includes(q))return
    const label=normalize(name),fav=marks.has(id)
    const rank=code===q?(preferFunds?-1:0):label===q?1:label.startsWith(q)||code.startsWith(q)?3:
      label.includes(q)?4:code.includes(q)?5:6
    if(!fav){
      const taken=byRank.get(rank)||0
      if(taken>=limit)return
      byRank.set(rank,taken+1)
    }
    hits.set(id,{name,kind:market==='lof'?'LOF净值':'场外基金',key:'funds/'+id,action:'route',
      detail:code,rank,pic:'book',fav})
  }
  for(const [id,name] of marks)add(id.slice(0,3),id.slice(4),name)
  if(directory)for(const market of kinds){
    for(const row of directory(market)){
      if(row.search.includes(q))add(market,row.code,row.name,row.search)
    }
  }
  return [...hits.values()].sort((a,b)=>a.rank-b.rank||Number(b.fav)-Number(a.fav)).slice(0,limit)
}
export function quickResults(query,models,quotes=[],tabs=[],allocations={},directory,preferFunds=false){
  const q=normalize(query)
  const routes=shortcuts.map(([name,key,pic,words])=>({
    name,kind:'功能',key,pic,words,action:['appearance','quotes','chart','layout'].includes(key)?'preferences':direct.has(key)?key:'route'
  }))
  if(!q)return routes.slice(0,4)
  const shares=shareMatches(query,directory,preferFunds)
  if(fundQuery(query).scoped)return shares
  const rows=quotes.filter(r=>!r.unconfirmed||!shares.some(s=>s.detail===r.code)).map(r=>({
    name:r.name,kind:r.index?'指数':r.lof?'LOF':r.fund?'ETF':r.market==='HK'?'港股':r.market==='SH'?'沪市':r.market==='BJ'?'北交所':'深市',
    key:r.code,action:r.index?'openIndex':'openResult',detail:r.index?r.code.slice(2):r.code,
    rank:r.unconfirmed?8:r.rank,pic:r.index?'chart':'pulse',fav:r.fav
  }))
  rows.push(...shares)
  for(const [id,name] of Object.entries(models)){
    const group=families[family(id)]?.name||categories[category(id)]?.name||'策略库'
    routes.push({name,kind:'策略',detail:group,key:'strategies/'+id,action:'route',words:id+' '+group,pic:'layers'})
  }
  for(const [id,name] of Object.entries(allocations)){
    routes.push({name,kind:'策略',detail:'ETF 轮动',key:'test/rotation/'+id,action:'route',words:'资产配置 ETF轮动 '+id,pic:'chart'})
  }
  const titles={hk:'港股市场','000001':'沪指权重','000016':'上证50权重'}
  for(const [group,id] of Object.entries(groupIds)){
    if(id!=='my')routes.push({name:titles[id]||group,kind:'分组',key:'live/list/'+id,action:'route',
      pic:'filter',words:id==='hk'?'港股观察 港股':titles[id]?group+'权重':''})
  }
  for(const item of tabs){
    const path=({index:'live/index/sh000001/day',etf:'etf',industry:'pool/industry'})[item.id]||'live/list/'+item.id
    const group=routes.find(r=>r.key===path)
    if(group){
      if(group.name!==item.name){group.words+=' '+group.name;group.name=item.name}
      if(item.id==='index'&&item.codes?.length)group.key='live/index/'+item.codes[0]+'/day'
    }else if(item.id.startsWith('u')){
      routes.push({name:item.name,kind:'栏目',key:path,action:'route',pic:'layers',words:'自建栏目'})
    }
  }
  for(const item of routes){
    const name=normalize(item.name),aliases=item.words.toLowerCase().split(' ')
    const rank=name===q||aliases.includes(q)?1:name.startsWith(q)?2:name.includes(q)?4:aliases.some(a=>a.includes(q))?5:9
    if(rank<9)rows.push({...item,rank})
  }
  return rows.sort((a,b)=>a.rank-b.rank).slice(0,12)
}

export function showQuickFind({models,search,load,choose,tabs,allocations,funds,preferFunds},initial=''){
  if(document.querySelector('dialog[open]'))return
  const box=document.createElement('dialog')
  box.id='quickFind'
  box.setAttribute('aria-label','全局搜索')
  box.innerHTML=`<div class="find-input">${icon('search',21)}
    <input id="findText" role="combobox" aria-label="搜索证券、基金、指数、策略或功能" aria-controls="findList"
       aria-expanded="true" aria-autocomplete="list" placeholder="搜股票、基金、指数、策略或功能" maxlength="48" autocomplete="off" spellcheck="false" autofocus>
    <button type="button" aria-label="关闭搜索">Esc</button></div>
    <div class="find-status" role="status"></div><div id="findList" role="listbox" aria-label="搜索结果"></div>
    <div class="find-keys"><span><kbd>↑</kbd> <kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 打开</span><span>${funds?'输入「基金 白酒」查基金净值':'支持代码、中文名和拼音首字母'}</span></div>`
  document.body.append(box)
  const input=$('input',box),list=$('#findList',box),status=$('.find-status',box)
  let active=-1,rows=[],version=0,moved=false
  const controller=new AbortController(),requests=new Map()
  function requestDirectory(kind){
    if(!requests.has(kind))requests.set(kind,funds.loadFundDirectory(kind,controller.signal).finally(()=>requests.delete(kind)))
    return requests.get(kind)
  }
  function select(index){
    list.children[active]?.setAttribute('aria-selected','false')
    active=index
    const row=list.children[index]
    if(!row){input.removeAttribute('aria-activedescendant');return}
    row.setAttribute('aria-selected','true')
    input.setAttribute('aria-activedescendant',row.id)
    row.scrollIntoView({block:'nearest',behavior:'instant'})
  }
  function draw(query,quotes,notice='',preserve=false){
    const previous=preserve&&moved&&rows[active]
    rows=quickResults(query,models,quotes,tabs,allocations,funds?.cachedFundDirectory,preferFunds)
    status.textContent=notice||(!query?'快捷入口':rows.length?'搜索结果':'没有匹配项，试试简称或证券代码')
    list.innerHTML=rows.map((r,i)=>`<div role="option" id="hit-${i}" aria-selected="false" data-hit="${i}">
      <span class="find-kind">${icon(r.pic,16)}${r.kind}</span>
      <b>${esc(r.name)}</b>${r.fav?icon('star',14):''}<small>${esc(r.detail)}</small>${icon('right',15)}</div>`).join('')
    const kept=previous?rows.findIndex(r=>r.action===previous.action&&r.key===previous.key):-1
    select(rows.length?Math.max(0,kept):-1)
  }
  function refresh(){
    const query=input.value.trim(),ticket=++version
    moved=false
    const {scoped}=fundQuery(query)
    const matches=()=>query&&!scoped?search(query):[]
    const quotes=matches(),jobs=[]
    const pending=query&&!scoped&&load(query)
    if(pending)jobs.push(pending)
    if(funds)for(const kind of directoryTargets(query,quotes)){
      if(!funds.cachedFundDirectory(kind).length)jobs.push(requestDirectory(kind))
    }
    const loadingFunds=jobs.length>Number(!!pending)
    draw(query,loadingFunds?quotes.filter(r=>!r.unconfirmed):quotes,
      loadingFunds?'正在查找基金净值…':pending?'正在补全证券名称…':'')
    if(jobs.length)Promise.allSettled(jobs).then(results=>{
      if(ticket!==version||!box.open||input.value.trim()!==query)return
      const missing=results.some(r=>r.status==='rejected')
      draw(query,matches(),missing?'部分目录暂不可用，已显示可用结果':'',true)
    })
  }
  async function open(index){
    const hit=rows[index]
    if(!hit)return
    box.close()
    try{await choose(hit.action,hit.key)}catch(e){notify(e.message)}
  }
  box.onclose=()=>{controller.abort();box.remove()}
  $('button',box).onclick=()=>box.close()
  box.onclick=e=>{
    if(e.target!==box)return
    const b=box.getBoundingClientRect()
    if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)box.close()
  }
  list.onclick=e=>{const hit=e.target.closest('[data-hit]');if(hit)open(+hit.dataset.hit)}
  input.oninput=e=>{if(!e.isComposing)refresh()}
  input.oncompositionend=refresh
  input.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229)return
    if(e.key==='Enter'){e.preventDefault();open(active)}
    if(rows.length&&['ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault()
      moved=true
      select((active+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length)
    }
  }
  input.value=initial
  box.showModal()
  refresh()
}
