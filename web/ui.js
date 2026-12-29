export const outcomeLabels={both:'两项改善',return:'收益领先',risk:'回撤改善',tie:'收益持平'}
export const S={page:'test',info:null,data:null,params:null,compare:null,evidence:null,tab:'trades',
  code:'000829',date:'2021-07-30',trade:null,stock:null,active:0,adjust:'raw',marks:true,caseTab:'gs',caseFilter:'',
  query:'',filter:'',sort:'exit',ascending:false,tablePage:0,scan:null,scanDate:'',scenario:'filters',
  shown:{nav:true,bench:true,equal:false},zoom:0,live:null,stopPlot:null,stopLive:null}
export const families={
  trend:{name:'趋势跟随',keys:['cross','fast','macd','dmi']},
  channel:{name:'通道量价',keys:['band','breakout','donchian','obv']},
  reversal:{name:'震荡反转',keys:['rsi','kdj','cci','boll']},
  ...globalThis.GuanlanMobile?{}:{
    momentum:{name:'趋势动量',keys:['aroon','roc','trix','kama']},
    volatility:{name:'波动突破',keys:['supertrend','keltner','chandelier','nr7']},
    volume:{name:'量价强弱',keys:['mfi','cmf','force','emv']},
    masters:{name:'名家方法',keys:['turtle','sar','elder','connors']},
    series:{name:'时序动量',keys:['mom63','multi','tsi','kst']},
    rebound:{name:'短线反转',keys:['williams','stochrsi','bias','streak']}
  }
}
export const family=k=>Object.keys(families).find(c=>families[c].keys.includes(k))
export const categories={
  factors:{name:'因子选股',get keys(){return ['momentum','lowvol','high52',...globalThis.GuanlanMobile?[]:['reversal',...Object.keys(S.info?.volumeFactors||{})]]}},
  classic:{name:'经典技术',keys:Object.values(families).flatMap(g=>g.keys)},
  pioneer:{name:'先锋复现',keys:['confirm','composite']}
}
export const category=k=>Object.keys(categories).find(c=>categories[c].keys.includes(k))
export const isFactor=k=>category(k)==='factors'
export const factorMetric=k=>S.info?.volumeFactors?.[k]?.metric||({momentum:'区间动量',reversal:'单月涨跌幅',lowvol:'年化波动率',high52:'收盘 / 52 周高点'})[k]
export function factorValue(k,value){
  if(!Number.isFinite(value))return '—'
  const unit=S.info?.volumeFactors?.[k]?.unit
  if(unit==='multiple')return num(value,2)+'×'
  if(unit==='correlation')return signed(value,3)
  return pct(value,k==='impact'?4:2,unit==='signed'||['momentum','reversal'].includes(k))
}
export const frequency=k=>k==='lowvol'?'季末':'月末'
// Ranking a portfolio is different from showing a single stock's technical overlay.
export const study=()=>isFactor(S.params.model)?(S.lastStudy||S.info.settings):S.params
export const $=(q,root=document)=>root.querySelector(q)
export const $$=(q,root=document)=>Array.from(root.querySelectorAll(q))
export const main=()=>$('#main')
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]))
// Thousands of quotes share a handful of numeric formats on every refresh.
const formats=new Map()
export const num=(x,p=2)=>{
  if(x==null||!Number.isFinite(+x))return '—'
  if(!formats.has(p))formats.set(p,new Intl.NumberFormat('zh-CN',{minimumFractionDigits:p,maximumFractionDigits:p}))
  return formats.get(p).format(Number(x))
}
export const signed=(x,p=2)=>x==null?'—':(x>0?'+':'')+num(x,p)
export const pct=(x,p=2,sign=true)=>x==null?'—':(sign?signed(100*x,p):num(100*x,p))+'%'
export function benchmarkGap(excess){
  if(!Number.isFinite(excess))return ''
  if(!excess)return '与沪深 300 持平'
  if(Math.abs(excess)<.00005)return '与沪深 300 相差不足 0.01 个百分点'
  return '比沪深 300 '+(excess>0?'高 ':'低 ')+num(Math.abs(excess)*100)+' 个百分点'
}
export const tone=x=>x>0?'up':x<0?'down':''
export const cash=x=>x==null?'—':Math.abs(x)>=1e8?num(x/1e8,2)+' 亿':Math.abs(x)>=10000?num(x/10000,2)+' 万':num(x,2)
export function breadth(up,flat,down,hint='按当前列表中有效报价统计'){
  const counts=[up,flat,down],total=up+flat+down
  if(!total)return '暂无有效报价'
  const segments=counts.map((n,i)=>n?' <i class="'+['up','flat','down'][i]+'" style="flex:'+n+'"></i>':'').join('')
  return `<span class="breadth" title="${esc(hint)}">
    <span class="breadth-count"><b class="up">涨 ${up}</b><b>平 ${flat}</b><b class="down">跌 ${down}</b></span>
    <span class="breadth-meter" aria-hidden="true">${segments}</span></span>`
}
export const date=d=>d?String(d).replaceAll('-','.'):'—'
export const name=k=>S.breadthNames?.[k]||S.info.symbols[k]||k
export const css=(el,h)=>{if(el)el.innerHTML=h}
export const button=(a,v,text,cls='ghost',title='')=>`<button data-a="${a}" data-v="${esc(v)}" class="${cls}" ${title?'aria-label="'+esc(title)+'" title="'+esc(title)+'"':''}>${text}</button>`
export const ext=(url,label)=>`<a class="link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}${icon('external',13)}</a>`
export const tag=(text,type='')=>`<span class="tag ${type}">${esc(text)}</span>`
export const opts=(o,selected)=>Object.entries(o).map(([k,t])=>`<option value="${esc(k)}" ${String(selected)===k?'selected':''}>${esc(t)}</option>`).join('')
export const ticker=k=>`<span class="stockname"><b>${esc(name(k))}</b><small>${k}</small></span>`
export const empty=t=>`<div class="empty">${icon('search',24)}<span>${esc(t)}</span></div>`
export const loading=t=>`<div class="empty"><i class="spinner"></i>${esc(t)}</div>`
export const row=(a,b)=>`<div class="pair"><span>${a}</span><b>${b}</b></div>`
export const pageTitle=(title,desc,actions='')=>`<div class="page-title"><div><h1>${title}</h1><div class="caption">${desc}</div></div><div class="actions">${actions}</div></div>`
// 技术模型多时按策略库中的同一组名排列，保留已有的 option 值与默认项。
export function modelOptions(items,selected){
  if(globalThis.GuanlanMobile||Object.keys(items).length<=6)return opts(items,selected)
  const groups=[categories.pioneer,...Object.values(families),categories.factors]
  const rest=new Set(Object.keys(items))
  const sections=groups.map(({name,keys})=>{
    const inGroup=keys.filter(k=>rest.delete(k))
    return inGroup.length?`<optgroup label="${esc(name)}">${opts(Object.fromEntries(inGroup.map(k=>[k,items[k]])),selected)}</optgroup>`:''
  })
  return opts(Object.fromEntries([...rest].map(k=>[k,items[k]])),selected)+sections.join('')
}
export const segment=(action,items,active)=>`<div class="segment">${Object.entries(items).map(([k,v])=>button(action,k,v,String(active)===k?'selected':'')).join('')}</div>`
export const groupIds={'我的自选':'my','港股观察':'hk','存储':'memory','光模块':'optics','PCB':'pcb','半导体设备':'equipment','算力':'compute','制造封测':'foundry','上证综指':'000001','上证50':'000016'}
export const groupFromId=id=>Object.keys(groupIds).find(g=>groupIds[g]===id)
export const codeButton=(k,d,html)=>button('stock',k+':'+d,html||ticker(k),'stock-btn')
export const icons={
  edit:'M13 6l5 5M4 20l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L5 15z',
  funds:'M3 9h18M5 9V6l7-3 7 3v3M5 12v6m5-6v6m4-6v6m5-6v6M3 21h18',
  up:'m6 15 6-6 6 6',minus:'M4 12h16',collapse:'M9 3v6H3m18 0h-6V3M3 15h6v6m6 0v-6h6',
  menu:'M4 6h16M4 12h16M4 18h16',
  more:'M4 12h.1M12 12h.1M20 12h.1',
  star:'M12 3l2.7 5.9 6.3.8-4.7 4.5 1.2 6.3-5.5-3.1-5.6 3.1 1.1-6.3-4.6-4.5 6.4-.8z',
  bookmark:'M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4z',
  bell:'M6 10a6 6 0 0 1 12 0c0 5 2 6 2 7H4c0-1 2-2 2-7Zm4 10a2.5 2.5 0 0 0 4 0M12 2v2',
  trash:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  target:'M21 12a9 9 0 1 1-9-9m5 9a5 5 0 1 1-5-5m0 5 9-9m-1 1h-4m4 0v4',
  layers:'M12 3L2 8l10 5 10-5-10-5zM2 12l10 5 10-5M2 16l10 5 10-5',
  chart:'M3 3v18h18M6 15l4-5 4 3 6-8m-5 0h5v5',
  bars:'M6 3v4m0 8v6M3.5 7h5v8h-5zM17 3v8m0 6v4m-3-10h6v6h-6z',
  book:'M12 6C9 3 5 3 2 4v15c3-1 7-1 10 2 3-3 7-3 10-2V4c-3-1-7-1-10 2v15',
  pulse:'M2 12h5l3-9 4 18 3-9h5',
  moon:'M21 14a9 9 0 1 1-11-11 8 8 0 0 0 11 11Z',
  sun:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-9v.3',
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 2.9c-1 .6-1 1.1-1 2.1m0 3v.2',
  gear:'M10 2h4l.55 2.32 1.72.72 2.02-1.26 2.83 2.83-1.24 2.03.7 1.7L23 11v2l-2.42.66-.7 1.7 1.24 2.03-2.83 2.83-2.02-1.26-1.72.72L14 22h-4l-.55-2.32-1.72-.72-2.02 1.26-2.83-2.83 1.24-2.03-.7-1.7L1 13v-2l2.42-.66.7-1.7-1.24-2.03 2.83-2.83 2.02 1.26 1.72-.72Z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  monitor:'M3 4h18v13H3zM12 17v4m-5 0h10',
  sliders:'M4 7h7m5 0h4M4 17h4m5 0h7M16 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M13 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  export:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  calendar:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2-2v4m10-4v4M3 10h18',
  left:'M15 6l-6 6 6 6',right:'M9 6l6 6-6 6',down:'m6 9 6 6 6-6',arrow:'M4 12h16m-6-6 6 6-6 6',
  check:'m4 12 5 5L20 6',close:'M6 6l12 12M18 6 6 18',plus:'M4 12h16M12 4v16',
  refresh:'M20 9a8 8 0 0 0-14-3L3 9m0-5v5h5m-4 6a8 8 0 0 0 14 3l3-3m0 5v-5h-5',
  filter:'M3 5h18l-7 8v6l-4 2v-8Z',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  folder:'M3 19V5h7l2 3h9v11H3zM3 10h18',
  shield:'M12 3 4 6v6q0 6 8 9 8-3 8-9V6zM8.5 12l2.5 2.5L16 9',
  database:'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0Zm0 0v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0',
  external:'M14 4h6v6M20 4 10 14M9 5H4v15h15v-5',
  stop:'M12 2v10M6 5a9 9 0 1 0 12 0',download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  sort:'M7 20V4L3 8m14-4v16l4-4',play:'m7 4 12 8-12 8Z',pause:'M8 5v14m8-14v14',
  reset:'M4 10a8 8 0 1 1 1 7M4 4v6h6',expand:'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6'
}
export function icon(k,size=17){
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" class="icon"><path d="${icons[k]||''}"/></svg>`
}
export async function api(path,payload,signal){
  if(globalThis.GuanlanMobile)return globalThis.GuanlanMobile.api(path,payload,signal)
  const r=await fetch('/api/'+path,{signal,...(payload===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})})
  const j=await r.json()
  if(!r.ok)throw Error(j.error||'请求失败')
  return j
}
export function notify(t){
  const e=$('#toast')
  e.textContent=t;e.classList.add('show')
  clearTimeout(S.notice)
  S.notice=setTimeout(()=>e.classList.remove('show'),3700)
}
export function remember(key,value){
  try{localStorage.setItem(key,value);return true}
  catch{
    if(typeof document!=='undefined'){
      const message='仅本次生效，浏览器未能保存设置'
      const status=$('#drawer[open] #preferenceStatus')
      if(status){status.textContent=message;status.classList.add('warntext')}
      else if($('#toast'))notify(message)
    }
    return false
  }
}
export function saveCSV(title,rows){
  const file=rows.map(r=>r.map(v=>{
    const x=typeof v==='string'&&/^[=+@-]/.test(v)?"'"+v:String(v??'')
    return '"'+x.replaceAll('"','""')+'"'
  }).join(',')).join('\r\n')
  if(globalThis.GuanlanMobile?.save)return globalThis.GuanlanMobile.save(title+'.csv','\ufeff'+file)
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob(['\ufeff',file],{type:'text/csv;charset=utf-8'}))
  a.download=title+'.csv';a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
export function paginate(arr,size=10){
  const total=Math.max(1,Math.ceil(arr.length/size))
  const i=S.tablePage=Math.min(Math.max(0,S.tablePage),total-1)
  const slice=arr.slice(i*size,i*size+size)
  const footer=`<div class="pager"><span>共 ${num(arr.length,0)} 条</span><div><button data-a="prev" aria-label="上一页" ${i===0?'disabled':''}>${icon('left')}</button>${i+1} / ${total}<button data-a="next" aria-label="下一页" ${i>=total-1?'disabled':''}>${icon('right')}</button></div></div>`
  return {slice,footer}
}
export function table(head,rows,cls=''){
  return `<div class="scroll"><table class="${cls}"><thead><tr>${head.map(t=>' <th>'+t+'</th>').join('')}</tr></thead><tbody>${rows}</tbody></table></div>`
}
export const search=(label='搜索代码或名称')=>`<label class="search">${icon('search',16)}<input type="search" id="query" placeholder="${label}" aria-label="${label}" value="${esc(S.query)}" autocomplete="off"></label>`
export const filtered=k=>!S.query.trim()||((k+name(k)).toLowerCase().includes(S.query.trim().toLowerCase()))
export function drawer(title,html,note=''){
  const el=$('#drawer')
  const origin=el.open&&(el.querySelector('#workspaceSettings')?.dataset.section||el.querySelector('.prefs-back')?.dataset.v)
  el.setAttribute('aria-labelledby','drawerTitle')
  el.innerHTML=`<div class="drawer-top"><div><h2 id="drawerTitle">${title}</h2>${note?' <p>'+note+'</p>':''}</div>${button('close','',icon('close',21),'iconbtn','关闭')}</div>${html}`
  if(origin&&!el.querySelector('#workspaceSettings')){
    const back=button('preferences',origin,icon('left',14)+'设置','link prefs-back','返回设置')
    el.querySelector('.drawer-top').insertAdjacentHTML('afterbegin',back)
  }
  if(!el.open)el.showModal()
  el.scrollTop=0
}
export function resetTable(){
  S.tablePage=0;S.query='';S.filter='';S.caseFilter='';S.ascending=false
}
