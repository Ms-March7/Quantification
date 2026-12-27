import {S,button,date,drawer,empty,esc,ext,icon,num,opts,remember,tag} from './ui.js'

export const bases={raw:'不复权',qfq:'前复权',hfq:'后复权'}
try{
  const saved=JSON.parse(localStorage.getItem('gl.price')||'null')
  if(typeof saved?.basis==='string'&&Object.hasOwn(bases,saved.basis))S.adjust=saved.basis
  if(typeof saved?.marks==='boolean')S.marks=saved.marks
}catch{}
export function setPriceView(basis=S.adjust,marks=S.marks){
  if(!Object.hasOwn(bases,basis)||typeof marks!=='boolean')return
  S.adjust=basis;S.marks=marks
  return remember('gl.price',JSON.stringify({basis,marks}))
}
export function priceMenu(id,basis,visible){
  const labels={...bases,distributions:'分红送转记录',marks:visible?'隐藏除权标记':'显示除权标记'}
  return `<select class="compact" id="${id}" aria-label="复权方式与分红标记" title="复权方式与分红送转">${opts(labels,basis)}</select>`
}
export function referenceChanges(rows){
  return rows.flatMap((r,i)=>{
    const prev=rows[i-1]
    if(!prev||Math.abs(r.ref-prev.c)<.005)return []
    return [{kind:'参',date:r.d,record:null,year:'',text:'参考价 '+num(prev.c)+' → '+num(r.ref)}]
  })
}
export function markEvents(rows,events){
  const table=new Map()
  for(const e of events){
    const key=e.at||e.date
    if(!table.has(key))table.set(key,[])
    table.get(key).push(e)
  }
  return rows.map(b=>({...b,events:table.get(b.d)||[]}))
}
export function markRights(x,y,event,compact=false){
  const real=event.kind!=='参',s=real?event.kind:'参'
  const fill=real?'var(--gold)':'var(--muted)'
  const size=compact?5:8.5
  return `<g class="rights-mark" data-a="distribution" data-v="${esc(event.date)}">
   <title>${esc(event.date+' · '+event.text)}</title>
   <circle cx="${x}" cy="${y}" r="${size}" stroke="var(--paper)" stroke-width="1.4" fill="${fill}"/>
   ${compact?'':'<text x="'+x+'" y="'+(y+3.6)+'" text-anchor="middle" class="badge-text">'+esc(s)+'</text>'}
   <circle cx="${x}" cy="${y}" r="11" fill="transparent"/></g>`
}
export function eventDialog(code,events,selected='',issue='',replay=false){
  const rows=[...events].sort((a,b)=>a.date===selected?-1:b.date===selected?1:b.date.localeCompare(a.date))
  const list=rows.map(e=>`<section class="distribution-line ${e.date===selected?'emphasized':''}">
    <div><b>${date(e.date)} ${tag(e.kind==='参'?'参考价变动':e.kind==='权'?'除权送转':'除息','soft')}</b>
    ${button('locateAction',e.date,'定位 '+icon('right',13),'link')}</div>
    <strong>${esc(e.text)}</strong>
    <small>${e.kind==='参'?'仅据历史参考价推算，分配方案未核实':[e.record?'登记 '+date(e.record):'',e.announced?'公告 '+date(e.announced):''].filter(Boolean).join('　·　')}</small>
    ${e.at?'<small>除权日无交易，标在 '+date(e.at)+' 的 K 线上</small>':''}
  </section>`).join('')
  const stock=/^(?:[036]\d{5}|920\d{3})$/.test(code)
  const source=stock?ext('https://www.cninfo.com.cn/new/snapshot/companyDetailCn?code='+code,'查看公司披露'):''
  const note=replay?'复盘采用本地日线参考价比例折算。前复权锚定样本末日，后复权锚定样本首日。':'复权按相邻日收盘价和参考价等比计算。盘口、量额始终按实际行情显示。'
  drawer('分红送转',`<div class="drawer-body rights-list">
    <p>${note} ${source}</p>
    ${issue?'<p class="warntext">'+esc(issue)+'</p>':''}
    ${list||empty('当前数据范围未见分配记录')}
    <p>按除权除息日排序。派息为每 10 股税前金额，「权」含送转或配股，「参」仅表示参考价变化。数据来自东方财富和新浪财经，具体以公司实施公告为准。</p>
  </div>`,code+' · '+(replay?'历史样本':'已载入的 K 线')+' · '+rows.length+' 条记录')
}
