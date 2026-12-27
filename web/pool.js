import {isFavorite} from './live.js'
import {personal} from './watchlist.js'
import {starButton} from './stars.js'
import {S,breadth,study,isFactor,$,$$,segment,button,css,date,empty,esc,ext,groupFromId,groupIds,icon,main,num,opts,pageTitle,saveCSV,signed,tag,tone} from './ui.js'

const P={view:'quotes',group:'全部',sort:'position',asc:true,query:''}
const base='全部',stars='已标星'
const pct=x=>x==null?'—':signed(x)+'%'
const col=(x,v)=>`<span class="${tone(x)}">${v}</span>`
const billions=x=>num(x/1e8)
const ma=()=>study().model
const flow=()=>study().flow
const groupKeys=()=>Object.keys(S.info.groups)
const directoryOnly=()=>S.info.available?.pool===false
const metricNames=()=>({position:P.group===stars?'自选顺序':'预选顺序',close:'收盘价',change:'当日涨跌',five:'5 日涨跌',twenty:'20 日涨跌',amount:'成交额',relative:'量能倍数',activity:'活跃度',flow:S.info.flows[flow()]})
const sum=xs=>xs.reduce((s,x)=>s+x,0)
function middle(xs){
  const arr=xs.filter(Number.isFinite).sort((a,b)=>a-b)
  return arr.length?(arr[(arr.length-1)>>1]+arr[arr.length>>1])/2:null
}
function members(g){
  const seen=new Map()
  for(const key of (g===base||g===stars?groupKeys():[g])){
    for(const r of S.info.groups[key]){
      if(seen.has(r.code))continue
      if(directoryOnly()){
        seen.set(r.code,{...r,group:key,position:seen.size})
        continue
      }
      const b=S.pool.rows[r.code]
      if(!b)continue
      const [status,when]=b.trend[ma()]||['','']
      seen.set(r.code,{...r,...b,group:key,position:seen.size,flow:b.flows[flow()],status,when})
    }
  }
  if(g===stars)return personal.codes.map(k=>seen.get(k)).filter(Boolean).map((r,position)=>({...r,position}))
  return [...seen.values()]
}
function selected(){
  const q=P.query.trim().toLowerCase()
  const list=members(P.group).filter(r=>(r.name+r.code+r.group+r.role).toLowerCase().includes(q))
  return list.sort((a,b)=>{
    const x=a[P.sort],y=b[P.sort]
    if(x==null||y==null)return (x==null)-(y==null)
    return ((x-y)*(P.asc?1:-1))||a.position-b.position
  })
}
function spark(r){
  const ys=r.path.filter(Number.isFinite)
  if(ys.length<2)return '—'
  const lo=Math.min(...ys),hi=Math.max(...ys)
  const y=v=>hi===lo?15:27-24*(v-lo)/(hi-lo)
  let trace='',inLine=false
  r.path.forEach((v,i)=>{
    if(!Number.isFinite(v)){inLine=false;return}
    trace+=(inLine?'L':'M')+(2+4.2*i).toFixed(1)+' '+y(v).toFixed(1)
    inLine=true
  })
  return `<svg class="spark ${tone(ys.at(-1)-ys[0])}" width="88" height="30" viewBox="0 0 88 30" aria-label="近 20 个交易日走势"><path d="M1 ${y(ys[0])}H87" stroke="var(--line)" stroke-dasharray="3 2" fill="none"/><path d="${trace}" stroke="currentColor" stroke-linejoin="round" stroke-width="1.65" fill="none"/><circle cx="86" cy="${y(ys.at(-1))}" r="2" fill="currentColor"/></svg>`
}
function groups(){
  return [base,...(S.info.mobile?[]:[stars]),...groupKeys()].map(g=>{
    const rs=members(g),m=middle(rs.map(r=>r.change))
    return `<button data-a="poolGroup" data-v="${g}" aria-pressed="${g===P.group}" title="${g} · ${rs.length} 只${m==null?'':' · 当日中位数 '+pct(m)}">${g===stars?icon('star',14):''}${g}<small>${rs.length}</small></button>`
  }).join('')
}
function openLive(r){
  const link='#live/'+r.code+'/day/'+groupIds[r.group]
  return `<a href="${link}" class="stock-btn" title="打开${esc(r.name)}行情"><span class="stockname"><b>${esc(r.name)}</b><small>${r.code}<span class="pool-sub"> · ${r.weight?r.weight+'%':r.group}</span></small></span></a>`
}
function status(r){
  if(!r.status)return '—'
  const today=r.when===S.pool.date
  return `<span title="上次触发于 ${r.when}">${tag(r.status+(today?' · 当日':' 区间'),r.status==='G'?'long':'short')}</span>`
}
function role(r){
  const label=r.weight?'权重 '+r.weight+'%':r.role
  return r.source?ext(r.source,label):esc(label)
}
function poolTable(rs){
  if(!rs.length)return P.group===stars&&!P.query?
    '<div class="idx-empty star-empty">'+icon('star',24)+'<strong>预选池里还没有标星的股票</strong>'+button('poolGroup',base,'查看全部预选股','link')+'</div>':empty('当前组没有匹配项')
  if(directoryOnly())return `<div class="scroll" id="poolScroll"><table class="pool-table pool-directory">
    <thead><tr><th>股票</th><th>分组</th><th>业务 / 权重</th><th>资料日期</th><th>行情</th></tr></thead>
    <tbody>${rs.map(r=>`<tr data-a="poolStock" data-v="${r.code}" class="clickable">
      <td><div class="pool-name">${starButton('watchStar',r.code,r.name,isFavorite(r.code))}${openLive(r)}</div></td>
      <td>${esc(r.group)}</td><td>${role(r)}</td><td>${date(r.published||r.asof)}</td>
      <td>${button('poolStock',r.code,'查看行情'+icon('right',14),'link')}</td></tr>`).join('')}</tbody>
    </table></div>`
  const headings=metricNames(),tech=P.view==='study'
  const head=(k,t)=>button('poolSort',k,(t||headings[k])+(P.sort===k?(P.asc?' ↑':' ↓'):''),P.sort===k?'pool-order active':'pool-order')
  const intro=[head('position','股票'),'业务 / 权重',head('close','收盘价'),head('change','涨跌幅')]
  const cols=tech?[...intro,'趋势',head('activity'),head('flow'),head('relative','量能倍数'),'']:
    [...intro,head('amount','成交额 · 亿'),head('five','5 日涨跌'),head('twenty','20 日涨跌'),'20 日走势']
  const line=r=>{
    const jump=button('stock',r.code+':'+S.pool.date,'复盘'+icon('right',13),'link')
    const act=`<b class="${r.activity>=study().activity?'active-val':''}">${num(r.activity)}</b>`
    const saved=isFavorite(r.code)
    const favorite=starButton('watchStar',r.code,r.name,saved)
    const name=`<div class="pool-name">${favorite}${openLive(r)}</div>`
    const cells=[name,role(r),num(r.close),col(r.change,pct(r.change))]
    if(tech)cells.push(status(r),act,col(r.flow,signed(r.flow)),r.relative==null?'—':num(r.relative)+'×',jump)
    else cells.push(billions(r.amount),col(r.five,pct(r.five)),col(r.twenty,pct(r.twenty)),spark(r))
    return `<tr data-a="poolStock" data-v="${r.code}" class="clickable">${cells.map(c=>'<td>'+c+'</td>').join('')}</tr>`
  }
  return `<div class="scroll" id="poolScroll"><table class="pool-table ${tech?'pool-tech':''}"><thead><tr>${cols.map(s=>'<th>'+s+'</th>').join('')}</tr></thead><tbody>${rs.map(line).join('')}</tbody></table></div>`
}
function draw(){
  if(!$('#poolBody'))return
  const rs=selected(),size=rs.length
  const up=rs.filter(x=>x.change>0).length,down=rs.filter(x=>x.change<0).length
  const current=rs.filter(x=>x.status==='G'&&x.when===S.pool?.date).length
  const tech=P.view==='study'
  const allowed=tech?['position','close','change','activity','flow','relative']:['position','close','change','amount','five','twenty']
  const defSort=allowed.map(k=>[k,metricNames()[k]+(k===P.sort?(P.asc?' ↑':' ↓'):'')])
  css($('#poolSort'),opts(Object.fromEntries(defSort),P.sort))
  const bar=$('#poolGroups')
  css(bar,groups())
  const active=bar.querySelector('[aria-pressed="true"]')
  if(active&&bar.scrollWidth>bar.clientWidth)bar.scrollLeft+=active.getBoundingClientRect().left-bar.getBoundingClientRect().left-(bar.clientWidth-active.offsetWidth)/2
  if(!directoryOnly())css($('#poolViews'),segment('poolView',{quotes:'行情',study:'指标'},P.view))
  const mid=middle(rs.map(r=>r.change))
  const flat=rs.filter(x=>x.change===0).length
  const distribution=S.info.mobile?`<span class="dist"><b class="up">${up} 涨</b>　${flat} 平　<b class="down">${down} 跌</b></span>`:breadth(up,flat,down)
  css($('#poolStats'),directoryOnly()?'当前显示 '+size+' 只　·　点业务或权重查看资料来源':`${distribution}
   <span>中位数 ${col(mid,pct(mid))}</span>
   <span>${tech?'当日 G '+current:'成交额 '+billions(sum(rs.map(r=>r.amount)))+' 亿'}</span>`)
  const hold=$('#poolScroll')
  const focus=hold?.contains(document.activeElement)?document.activeElement.dataset.v:null
  const x=hold?.scrollLeft||0,y=hold?.scrollTop||0
  css($('#poolBody'),poolTable(rs))
  if($('#poolScroll')){
    $('#poolScroll').scrollLeft=x;$('#poolScroll').scrollTop=y
    if(focus&&/^\d+$/.test(focus))$('#poolScroll [data-a="watchStar"][data-v="'+focus+'"]')?.focus({preventScroll:true})
  }
  $('#poolReorder').hidden=P.group!==stars||size<2
  for(const b of $$('.page-title [data-a="poolLive"],.page-title [data-a="poolExport"]'))b.disabled=!size
  const extra=P.group===stars?' 仅列出自选中属于预选池的股票。':rs[0]?.weight&&P.group!==base?' 权重取自 2026.11.30 成份权重表，月报仅显示两位小数。':''
  const note=directoryOnly()?'产业股标注报告披露日，指数权重标注统计日。准备本地日线后可查看涨跌、成交额和历史走势。':tech?(isFactor(S.params.model)?'技术参考 · ':'')+S.info.models[ma()]+' · 活跃度 ≥ '+num(study().activity,1)+' · '+S.info.flows[flow()]+'为日线估计。量能倍数与前 5 个交易日均量比较。':'点星标加入自选，点股票查看行情。分组中位数仅代表所选股票。'
  css($('#poolFoot'),`<span>${note}${extra}</span>`)
}
export function renderPool(){
  const g=groupFromId(location.hash.split('/')[1])
  P.group=!S.info.mobile&&location.hash==='#pool/stars'?stars:groupKeys().includes(g)?g:base
  S.refreshPoolStars=action=>{
    if(action==='reorder'&&P.group===stars){P.sort='position';P.asc=true}
    draw()
  }
  P.query=''
  const catalog=directoryOnly()
  const secondary=catalog?button('setup','',icon('database',16)+'历史数据','btn'):button('poolExport','',icon('export',16)+'导出','btn')
  const actions='<button class="btn" id="poolReorder" data-a="starred" data-v="watch/pool" hidden>'+icon('sort',16)+'调整自选顺序</button>'+secondary+button('poolLive','',icon('pulse',16)+'查看行情','btn primary')
  main().innerHTML=pageTitle('预选池'+(S.info.mobile?'':button('page','pool/industry','行业选股 '+icon('right',14),'go-industry')),(catalog?'证券目录':date(S.pool.date)+' 收盘')+' <em>·</em> 6 个产业组，2 个权重组',actions)+
  `<div id="poolGroups" aria-label="筛选行业或指数"></div>
   <section class="panel pool-panel">
    <div class="pool-top"><div id="poolViews"></div><div id="poolStats"></div><div class="pool-tools">
    <label class="search">${icon('search',16)}<input type="search" id="poolSearch" maxlength="30" placeholder="代码、名称或环节" aria-label="搜索预选股"></label>
    ${catalog?'':`<select id="poolSort" aria-label="排序方式"></select>
    <button data-a="poolReverse" class="iconbtn" aria-label="切换正序或倒序" title="切换正序或倒序">${icon('sort')}</button>`}</div></div>
    <div id="poolBody"></div></section><div id="poolFoot" class="hint-line"></div>`
  draw()
}
export function poolSearch(value){P.query=value;draw()}
export function poolAction(action,value,go){
  if(action==='poolStock'){
    const r=members(P.group).find(q=>q.code===value)
    if(r)go('live/'+r.code+'/day/'+groupIds[r.group])
    return
  }
  if(action==='poolView'){
    P.view=value;P.sort='position';P.asc=true
    if($('#poolScroll'))$('#poolScroll').scrollLeft=0
  }else if(action==='poolGroup'&&(value===base||value===stars||groupKeys().includes(value))){
    if(value===stars){P.sort='position';P.asc=true}
    P.group=value;P.query='';$('#poolSearch').value=''
    history.replaceState(null,'','#pool'+(value===stars?'/stars':groupIds[value]?'/'+groupIds[value]:''))
    if($('#poolScroll'))$('#poolScroll').scrollLeft=0
  }else if(action==='poolSort'&&Object.hasOwn(metricNames(),value)){
    P.asc=P.sort===value?!P.asc:value==='position'
    P.sort=value
  }else if(action==='poolReverse')P.asc=!P.asc
  else if(action==='poolLive'){
    const r=selected()[0]||members(P.group)[0]
    return go(r?'live/'+r.code+'/day/'+groupIds[r.group]:'live')
  }else if(action==='poolExport'){
    return saveCSV('预选池_'+P.group+'_'+S.pool.date,[['交易日','代码','名称','组别','环节','权重百分比','权重日','收盘','当日涨跌%','5日%','20日%','成交量手','成交额元','换手率%','量能倍数',S.info.models[ma()]+'最近信号','触发日','活跃度',S.info.flows[flow()]+'估计','资料链接'],
       ...selected().map(r=>[S.pool.date,r.code,r.name,r.group,r.role,r.weight,r.weight?r.asof:'',r.close,r.change,r.five,r.twenty,r.volume,r.amount,r.turnover,r.relative,r.status,r.when,r.activity,r.flow,r.source])])
  }
  draw()
}
