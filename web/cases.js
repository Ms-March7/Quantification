import {S,study,isFactor,$,$$,api,button,cash,codeButton,css,date,empty,esc,ext,filtered,icon,loading,main,name,notify,num,
  opts,pageTitle,paginate,pct,row,search,segment,signed,table,tag,ticker,tone} from './ui.js'
import {candleChart,watchPlot,clamp,guides} from './charts.js'
import {bases,eventDialog,markEvents,priceMenu,referenceChanges,setPriceView} from './rights.js'

import {prepareReplay} from './livechart.js'
import {centered} from './viewport.js'
import {strategyPane,enrich,guideFields} from './technicals.js'
import {modelLines,indicatorValue} from './panels.js'
import {bindViewer,bindSize,chartTools,paneButtons,loadProfile,hasProfile,saveProfile,profile,scrubBar,zoomBar,updateZoom} from './chartprefs.js'

function annotate(all){
  const scaled=enrich(all.map(b=>({c:b.c*b.factor,h:b.h*b.factor,l:b.l*b.factor,v:b.volume})))
  return all.map((b,i)=>{
    const aux=scaled[i]
    for(const k of guideFields)if(Number.isFinite(aux[k]))b[k]=aux[k]/b.factor
    b.aux=aux
    return b
  })
}

const measure=(r)=>r?num(r.hits,0)+' / '+num(r.n,0):'—'
const good=b=>b?tag('符合','soft'):tag('未满足')
const sign=v=>v>0?'流入':v<0?'流出':'未知'
const marker=(m)=>m?tag(m,m==='G'?'long':'short'):'—'
const groupName={develop:'探索记录',check:'后续记录',same_day:'同日转述',ambiguous:'原文有歧义'}
const quickStock=(k,d)=>button('stock',k+':'+d,esc(name(k)),'mini-btn')
const options=()=>Object.entries(S.info.symbols).filter(([k])=>k!=='hs300').map(([k,n])=>`<option value="${k}">${esc(n)}</option>`).join('')
let reportMarks=new Map()
function anchor(){
  const rows=S.stock.rows
  if(S.adjust==='hfq')return rows[0].factor
  return rows.at(-1).factor
}
async function distributions(selected){
  const stock=S.stock
  if(!stock||S.page!=='replay')return
  let issue=''
  if(!stock.complete){
    try{
      const {events}=await api('actions?code='+stock.code)
      if(S.stock!==stock||S.page!=='replay')return
      const byDate=new Map(stock.events.map(e=>[e.date,e]))
      for(const event of events){
        if(event.date<stock.rows[0].d)continue
        const at=stock.rows.find(r=>r.d>=event.date)?.d
        if(!at)continue
        if(at!==event.date&&byDate.get(at)?.kind==='参')byDate.delete(at)
        byDate.set(event.date,at===event.date?event:{...event,at})
      }
      stock.events=[...byDate.values()]
      stock.rows=markEvents(stock.rows,stock.events)
      stock.complete=true
      drawReplay(viewer)
    }catch(e){issue=e.message}
  }
  if(S.stock===stock&&S.page==='replay')eventDialog(stock.code,stock.events,selected,issue,true)
}
function inspectDate(b){
  const p=study(),model=p.model,sig=b[model],flow=b[p.flow]
  const amt=b.amount*10000
  const scale=S.adjust==='raw'?1:b.factor/anchor()
  const evt=S.marks&&b.events?.[0]
  const ob=reportMarks.get(b.d)
  const ok=sig==='G'&&(p.filters==='gf'||p.filters==='g'||b.activity>=p.activity)&&(p.filters==='ga'||p.filters==='g'||flow>p.floor)
  const check=(label,value,on,desc)=>`<div class="criterion"><div><b>${label}</b>${on===null?tag('未启用'):good(on)}</div>
    <strong>${value}</strong><span>${desc}</span></div>`
  const levels=guides(b,model)
  if(['confirm','composite'].includes(model))levels.unshift(['加权价',b.weighted])
  const values=modelLines(model)
  const modelNote=values.length?values.map(([field,key])=>key+' '+indicatorValue(model,b.aux[field])).join(' · '):
    levels.map(([label,value])=>label+' '+(value?num(value*scale):model==='nr7'&&label==='窄幅日高'?'—':'预热中')).join(' · ')
  css($('#ohlc'),`<b>${date(b.d)}</b>${[['开',b.o],['高',b.h],['低',b.l],['收',b.c]].map(([t,n])=>`<span>${t} <b class="${tone(n-b.ref)}">${num(n*scale)}</b></span>`).join('')}
    <b class="${tone(b.change)}">${signed(b.change)}%</b><span>量 ${cash(b.volume)}手</span><span>额 ${cash(amt)}元</span>${evt?button('distribution',evt.date,esc(evt.text),'link'):''}`)
  const ref=ob?`<div class="observed"><h3>${ob.kind}</h3>
      ${ob.gs?row('原记录',marker(ob.gs)):''}
      ${ob.purple!=null?row('可见紫柱',ob.purple?'有':'无'):''}
      ${ob.height!=null?row('量取柱高',num(ob.height)):''}
      ${ob.flow!==undefined?row('资金方向',sign(ob.flow)):''}
      ${ob.hint?'<p>'+esc(ob.hint)+'</p>':''}
      ${ext(ob.source,'查看来源')}</div>`:''
  css($('#checks'),`<div class="section-top"><h2>${isFactor(S.params.model)?'技术参考':date(b.d)}</h2>${tag(ok?'同日触发':'同日未触发',ok?'soft':'')}</div>
    ${check('01　趋势切换',sig==='G'?'G · 转强':sig==='S'?'S · 转弱':'无新信号',sig==='G',modelNote)}
    ${check('02　活跃度估算',num(b.activity),['g','gf'].includes(p.filters)?null:b.activity>=p.activity,
      '门槛 ≥ '+p.activity+' · '+(b.activity>=6?'超过大牛线':b.activity>=3?'出现紫柱':'未出现紫柱'))}
    ${check('03　资金方向估计',signed(flow),['g','ga'].includes(p.filters)?null:flow>p.floor,
      S.info.flows[p.flow]+' > '+p.floor+' · '+(flow>0?'偏流入':flow<0?'偏流出':'中性'))}
    ${ref||'<div class="insight">'+icon('info',15)+'<span>未找到当天可核对的公开标注。资金分数不代表实际净流入额。</span></div>'}
    ${p.window!==1?'<p class="finenote">本面板核对单日条件。回测另按 G 窗口跟踪首次达标。</p>':''}`)
}
let viewer,prepared=null
const replayAnchor=()=>viewer?.count>1?(S.active-viewer.start)/(viewer.count-1):.5
function replayControls(){
  css($('#replayActions'),paneButtons('replay',S.replayCfg)+zoomBar())
  $('#adjust').outerHTML=priceMenu('adjust',S.adjust,S.marks)
  bindSize($('#candles'),S.replayCfg)
}
function drawReplay(next=null){
  S.stopPlot?.()
  const all=S.stock.rows,p=study(),cfg=S.replayCfg
  if(!cfg)return
  const o={model:p.model,flow:p.flow,threshold:p.activity,floor:p.floor,adjusted:S.adjust,anchor:anchor(),cfg,
    marks:S.marks,observed:reportMarks,trade:S.trade,flowName:S.info.flows[p.flow]}
  const key=[p.model,p.flow,S.adjust,cfg.lengths.join(',')].join('/')
  if(prepared?.source!==all||prepared.key!==key)prepared={source:all,key,values:prepareReplay(all,o)}
  viewer=next||centered(all.length,cfg.count,S.active,.58)
  const {start,end,skip,count}=viewer
  S.active=clamp(S.active,start,end-1)
  S.date=all[S.active].d
  $('#reviewDate').value=S.date
  updateZoom(viewer)
  const nav=()=>{for(const b of $$('[data-a="shiftDay"]'))b.disabled=+b.dataset.v<0?S.active===0:S.active===all.length-1}
  nav()
  S.stopPlot=watchPlot($('#candles'),(el,w,h)=>candleChart(el,w,h,prepared.values,{...o,prepared:true,
    count,offset:skip,focusIndex:S.active-start,
    onHover:j=>inspectDate(all[start+j]),onPick:j=>{
      S.active=start+j;S.date=all[S.active].d;$('#reviewDate').value=S.date
      nav()
    }}))
  const base=S.adjust==='raw'?'':' · '+bases[S.adjust]+'基准 '+date(S.adjust==='hfq'?all[0].d:all.at(-1).d)
  css($('#visibleDates'),date(all[start].d)+' – '+date(all[end-1].d)+base)
}
function setupReplay(){
  const osc=strategyPane(study().model)
  S.replayCfg=loadProfile('replay')
  if(osc&&!hasProfile('replay'))S.replayCfg.panels=['volume',osc]
  replayControls()
  drawReplay()
  const move=(next,all=false)=>{
    if(all||viewer.count!==next.count)S.replayCfg=saveProfile('replay',{...S.replayCfg,count:all?0:next.count})
    drawReplay(next)
  }
  S.stopViewer=bindViewer($('.candlepanel'),{
    state:()=>({scope:'replay',cfg:S.replayCfg,view:viewer,anchor:replayAnchor()}),
    move,reset:()=>move(centered(viewer.total,profile('replay').count,S.active,.58)),
    apply:cfg=>{
      const same=cfg.count===S.replayCfg.count
      S.replayCfg=cfg
      replayControls()
      drawReplay(same?viewer:null)
    }
  })
}
function jumpDay(d){
  const all=S.stock.rows
  const idx=all.findLastIndex(x=>x.d<=d)
  if(idx<0){$('#reviewDate').value=S.date;return notify('该股本地日线始于 '+all[0].d)}
  S.active=idx
  S.date=all[S.active].d
  if(d!==S.date)notify('已定位到可用交易日 '+S.date)
  drawReplay()
}
function context(){
  const t=S.trade
  if(t){
    const jump=(title,d)=>button('jumpDay',d,title+' '+date(d),'mini-btn')
    return `<div class="trade-context"><div><b>${t.exit?'已平仓':'持有中'} <span class="${tone(t.ret)}">${pct(t.ret)}</span></b>
      ${jump(t.rank?'入选第 '+t.rank+' 名':'G',t.anchor)}${t.anchor!==t.signal?jump('达标',t.signal):''}${jump('建仓',t.entry)}${t.due?jump('触发退出',t.due):''}
      ${jump(t.exit?'退出':'估值',t.asof)}${button('page','test','返回回测 '+icon('arrow',13),'link')}</div>
     <small>${num(t.entryPrice)} 元 × ${num(t.units,0)} 股　${t.reason}　${t.exit?'退出价':'估值价'} ${num(t.price)}　费用 ${num(t.fees)} 元　参考价调整 ${t.ex} 次　净盈亏 ${signed(t.pnl)} 元</small></div>`
  }
  const labels=S.evidence.external.rows.filter(r=>r.code===S.code)
  const anchor=S.code==='000829'?['2021-06-24','2021-07-19','2021-07-30']:[]
  const dates=[...anchor,...labels.map(y=>y.date)]
  if(dates.length)return `<div class="trade-context"><div><b>有记录的信号</b>${dates.map(d=>button('jumpDay',d,date(d),'mini-btn')).join('')}${button('page','cases','案例核验 '+icon('arrow',13),'link')}</div></div>`
  return ''
}
function buildMarks(code){
  const e=S.evidence
  reportMarks=new Map()
  if(code==='000829')for(const p of e.chart.points)reportMarks.set(p.date,{...p,kind:'同花顺图例 · 读数',source:e.chart.url})
  for(const set of [e.flow.discovery,e.flow.validation]){
    for(const p of set.rows)if(code===p.code)reportMarks.set(p.date,{kind:'第三方资金记录',flow:p.net,source:'https://www.darkflow.work/stock/'+code})
  }
  for(const p of e.external.rows)if(p.code===code){
    const prior=reportMarks.get(p.date)||{}
    reportMarks.set(p.date,{...prior,gs:p.gs,kind:groupName[p.group],source:p.source,
       hint:p.group==='ambiguous'?'原文字样有歧义，未用于计分。':p.other?'另有 '+p.other+' 暗盘流入描述，合计方向未知。':'公开整理于 '+p.published+'，无完整连续信号。'})
  }
}
export async function renderReplay(epoch){
  const k=S.code
  if(S.stock?.code!==k){
    const data=await api('stock?code='+k)
    if(S.epoch!==epoch)return
    const rows=annotate(data.bars.map(r=>Object.fromEntries(data.keys.map((key,i)=>[key,r[i]]))))
    const events=data.events||referenceChanges(rows)
    S.stock={code:k,events,complete:data.complete,rows:markEvents(rows,events)}
  }
  const all=S.stock.rows,p=study()
  buildMarks(k)
  const target=all.findLastIndex(b=>b.d<=S.date)
  if(target<0){
    main().innerHTML=pageTitle(esc(name(k))+' · 个股复盘',date(S.date))+
      `<section class="panel mix-empty"><div><h3>这一天没有可供复盘的日线</h3>
        <p>固定样本中的本地日线始于 ${date(all[0].d)}。</p>
        <a class="btn" href="#replay/${k}/${all[0].d}">查看首日行情</a></div></section>`
    return
  }
  S.active=target
  if(S.date!==all[target].d)notify('所选日期无记录，已定位到此前最近交易日 '+all[target].d)
  S.date=all[target].d
  const switcher=`<form id="reviewStock" class="search">${icon('search',16)}
    <input type="search" list="symbols" id="find" aria-label="切换个股" placeholder="搜索名称或代码" autocomplete="off" maxlength="14">
    <datalist id="symbols">${options()}</datalist><button type="submit" aria-label="打开股票">${icon('arrow',16)}</button></form>`
  const title=esc(name(k))+'<small class="bigcode">'+k+'</small>'+tag(S.info.universe[k]?'回测池内':'观察样本','soft')
  const model=button('settings','',icon('sliders')+'调整模型','btn')
  main().innerHTML=pageTitle(title,(isFactor(S.params.model)?'个股复盘 · 技术参考':'个股复盘')+' <em>·</em> '+S.info.models[p.model]+' <em>·</em> 截至 '+date(all.at(-1).d),switcher+model)+context()+
    `<div class="grid testgrid replay"><section class="panel candlepanel">
      <div class="candle-tools">
        <div class="lineup">${button('shiftDay','-1',icon('left',15),'btn mini','前一交易日')}
        <input id="reviewDate" type="date" min="${all[0].d}" max="${all.at(-1).d}" value="${S.date}" aria-label="指定交易日">
        ${button('shiftDay','1',icon('right',15),'btn mini','后一交易日')}</div>
        <div class="lineup">${button('distribution','','分红送转','link')}${priceMenu('adjust',S.adjust,S.marks)}</div><div id="replayActions"></div>${chartTools()}
      </div>
      <div id="ohlc"></div>
      <div class="plot" id="candles"></div>${scrubBar()}
      <div class="chartSource"><span id="visibleDates"></span><span>◆ 公开标记　● 公开柱高与方向　单击锁定</span></div>
    </section><aside id="checks" class="panel checks"></aside></div>
    <section class="panel quick"><h2>快捷定位</h2>${quickStock('000829','2021-07-30')}${quickStock('000012','2026-02-24')}
      ${quickStock('601068','2026-02-25')}${quickStock('603172','2026-02-25')}${quickStock('300308',S.info.end)}${quickStock('600519',S.info.end)}
      ${button('jumpDay',all.at(-1).d,'最新交易日 '+icon('arrow',13),'link')}</section>
    <div class="hint-line">${icon('info',14)}<span>前后复权按本地参考价比例折算，分别以样本末日和首日为准。标记「参」仅表示参考价变动，以公司实施公告为准。切换图价不改变信号和真实成交价。</span></div>`
  setupReplay()
}
export function findStock(open){
  const q=$('#find').value.toLowerCase().trim()
  if(!q)return
  const items=Object.entries(S.info.symbols).filter(([k,n])=>k!=='hs300'&&(k===q||n.toLowerCase().includes(q)))
  const chosen=items.find(([k,n])=>n===q||k===q)||items[0]
  if(!chosen){notify('本地未收录该标的，可在行情看板按六位代码查找');return}
  open(chosen[0],S.info.end)
}

function splitCard(key,title,v,desc){
  return `<button class="proofcard panel ${key===S.caseTab?'current':''}" data-a="proof" data-v="${key}">
    <div><h2>${title}</h2>${icon('right',17)}</div><strong>${v}</strong><span>${desc}</span></button>`
}
function caseHeader(){
  const e=S.evidence,obs=e.external.groups.all,score=e.flow.validation[study().flow]
  return pageTitle('案例核验','公开图例、第三方转述和模型信号分开计数。点击股票查看日线。',button('settings','',icon('sliders')+'切换模型','btn'))+
    `<div class="proofgrid">
      ${splitCard('gs','G 信号同日重合',obs.hits[study().model]+' / '+obs.n,'外部正例 · '+S.info.models[study().model])}
      ${splitCard('chart','活跃度紫柱',measure(e.chart.purple),'天音控股 · 61 个交易日 · 阈值 3')}
      ${splitCard('validation','资金方向复核',measure(score),'独立抽取 36 只 · '+S.info.flows[study().flow])}
    </div>`
}
function caseIntro(){
  const e=S.evidence,g=e.external.groups,m=study().model,f=study().flow
  if(S.caseTab==='gs'){
    return `<div class="proofintro"><div><h2>图外 G 记录 ${tag('只含正例','warn')}</h2><p>2 月和 7 月两份公开转述共 41 条，1 条歧义排除。同日推荐的 5 条按原日期严格比对。记录未涵盖所有交易日，不能据此估计误报率或盈利概率。</p>
      <p>${ext('https://m.tgb.cn/a/2pJd2qW1TVC','2 月公开记录')}　${ext('https://www.sina.cn/news/detail/5324963662793743.html','7 月公开记录')}　${ext(e.external.table,'整理表原图')}</p></div>
      <div class="facts">${row('用于探索',g.develop.hits[m]+' / '+g.develop.n)+row('后续核对',g.check.hits[m]+' / '+g.check.n)+row('同日转述',g.same_day.hits[m]+' / '+g.same_day.n)}</div></div>`
  }
  if(S.caseTab==='chart'){
    const c=e.chart
    return `<div class="proofintro"><div><h2>天音控股 000829　${tag('同一张图的两个版本','soft')}</h2>
      <p>按价格高低点和交易日推定 2021.06.17 – 09.09。两次 G、一次 S。7 月 30 日收盘 8.40 元，下一交易日开盘 8.70 元。图示 232% 取事后最高点，不能当作可成交收益。</p>
      <p>${ext(c.url,'公开图例 A')}　${ext('https://i.thsi.cn/staticS3/mobileweb-upload-static-server.img/appid_2/sunmao/9620357a-faf0-4f48-8ca6-6be57976cc90.jpg','公开图例 B')}　${codeButton('000829','2021-07-30','定位第二个 G '+icon('arrow',14))}</p></div>
      <div class="facts">${row('G / S 同向 · 额外',c.gs[m].hits+' / 3 · '+c.gs[m].extra+' 次')+row('可辨资金柱',measure(c.flow[f]))+row('48 柱高度平均绝对误差',num(c.heights.mae,3))}</div></div>`
  }
  const z=e.flow[S.caseTab],a=z[f]
  const first=S.caseTab==='discovery'
  const parts=key=>{
    const sample=z.rows.filter(t=>t[key]!==0)
    const count=col=>sample.filter(t=>(t[key]>0)===(t[col]>0)).length
    return `${count(f)} / ${sample.length}（涨跌方向 ${count('change')}）`
  }
  return `<div class="proofintro"><div><h2>资金方向 ${tag(first?'探索集':'独立股票组','soft')}</h2><p>${first?'从热门榜单收集 29 只、284 条。选择日线压力模型时看过这组记录。':'从 2022 年两份中报各取前 25 名、排除已看过的 3 只。47 只里有 36 只可查，11 只无可用记录。固定模型后核对。'}第三方的合计方向取明盘与暗盘净额之和。下表按合计方向核验，无法证明资金金额。</p>
    <p>把同一模型与分项对照，剔除分项为零的记录。暗盘一致 ${parts('dark')}，明盘一致 ${parts('visible')}。</p>
    <p>${ext('https://www.darkflow.work/netflow-ranking','榜单口径')}　${button('proof',first?'validation':'discovery',first?'看独立组 320 条':'看探索组 284 条','link')}</p></div>
    <div class="facts">${row('方向一致',measure(a))+row('只按涨跌判断',measure(z.change))+row('误判流入 / 误判流出',a.fp+' / '+a.fn)+row('平衡准确率',pct(a.balanced,1,false))}</div></div>`
}
export function renderCases(){
  main().innerHTML=caseHeader()+`<section class="panel lower proofs">
    <div class="tabstrip">${Object.entries({gs:'G 信号记录',chart:'原图逐日核对',validation:'资金独立组',discovery:'资金探索组'}).map(([k,t])=>button('proof',k,t,k===S.caseTab?'active':'')).join('')}</div>
    ${caseIntro()}<div class="table-tools">
      ${S.caseTab==='chart'?'':search()}
      <select id="caseFilter" aria-label="按一致性筛选">${opts({'':'全部记录',match:'一致',mismatch:'不一致',...S.caseTab==='gs'?{ambiguous:'歧义项'}:{}},S.caseFilter)}</select>
      <span>${S.caseTab==='chart'?'筛选按紫柱有无判定':'按记录日期核对，不平移模型信号'}</span>
    </div><div id="caseList"></div></section>`
  caseList()
}
export function caseList(){
  const e=S.evidence,m=study().model,f=study().flow,k=S.caseTab,mode=S.caseFilter
  let records,cols,build
  if(k==='gs'){
    records=e.external.rows.map(r=>({...r,match:r.group==='ambiguous'?null:r.signals[m]===r.gs})).sort((a,b)=>b.date.localeCompare(a.date))
    cols=['股票','记录日期','记录','模型当天','前一交易日','来源类型','判定','']
    build=r=>`<td>${codeButton(r.code,r.date)}</td><td>${date(r.date)}</td><td>${marker(r.gs)}</td>
      <td>${marker(r.signals[m])}</td><td>${date(r.prev)} ${marker(r.prior[m])}</td><td>${groupName[r.group]}</td>`
  }else if(k==='chart'){
    records=e.chart.points.map(r=>({...r,code:'000829',match:r.purple==null?null:(r.purple===1)===(r.estimate>=3)}))
    cols=['日期','收盘','图例 / 模型','有无紫柱','柱高读数','活跃估算','资金读数','压力分','紫柱判定','']
    build=r=>`<td>${codeButton(r.code,r.date,date(r.date))}</td><td>${num(r.close)}</td><td>${marker(r.gs)} / ${marker(r.signals[m])}</td>
      <td>${r.purple?'有':'无'}</td><td>${num(r.height)}</td><td>${num(r.estimate)}</td><td>${sign(r.flow)}</td>
      <td class="${tone(r.pressure)}">${signed(r.pressure)}</td>`
  }else{
    records=e.flow[k].rows.map(r=>({...r,match:(r.net===1)===(r[f]>0)}))
    cols=['股票','记录日期','暗盘','明盘','合计','当日涨跌','模型分值','判定','']
    build=r=>`<td>${codeButton(r.code,r.date)}</td><td>${date(r.date)}</td><td>${sign(r.dark)}</td><td>${sign(r.visible)}</td>
      <td>${sign(r.net)}</td><td class="${tone(r.change)}">${signed(r.change)}%</td><td>${signed(r[f])}</td>`
  }
  const rows=records.filter(r=>filtered(r.code)&&(!mode||r.match===(mode==='ambiguous'?null:mode==='match')))
  const {slice,footer}=paginate(rows,12)
  const body=slice.map(r=>`<tr class="clickable" data-a="stock" data-v="${r.code}:${r.date}">${build(r)}
      <td>${r.match===null?tag('不计分'):r.match?tag('一致','soft'):tag('不一致','warn')}</td>
      <td>${icon('right',14)}</td></tr>`).join('')
  css($('#caseList'),rows.length?table(cols,body)+footer:empty('没有符合条件的记录'))
}
export function caseAction(a,v,open){
  if(a==='proof'){S.caseTab=v;S.tablePage=0;S.caseFilter='';S.query='';renderCases()}
  if(a==='distribution')return distributions(v)
  if(a==='locateAction'){
    $('#drawer').close();setPriceView(S.adjust,true)
    $('#adjust').outerHTML=priceMenu('adjust',S.adjust,S.marks)
    jumpDay(S.stock.events.find(e=>e.date===v)?.at||v)
  }
  if(a==='jumpDay')jumpDay(v)
  if(a==='shiftDay'){
    const i=clamp(S.active+Number(v),0,S.stock.rows.length-1)
    jumpDay(S.stock.rows[i].d)
  }
}
export function caseChange(id,v,open){
  if(id==='reviewDate'&&v)jumpDay(v)
  if(id==='adjust'){
    if(Object.hasOwn(bases,v))setPriceView(v)
    else if(v==='marks')setPriceView(S.adjust,!S.marks)
    $('#adjust').outerHTML=priceMenu('adjust',S.adjust,S.marks)
    if(v==='distributions')return distributions('')
    drawReplay(viewer)
  }
  if(id==='caseFilter'){S.caseFilter=v;S.tablePage=0;caseList()}
}
