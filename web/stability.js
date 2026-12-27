import {date,esc,num,pct,signed,tag,tone} from './ui.js'

const pp=x=>x==null?'—':signed(x*100)
const table=(cols,items)=>`<div class="inv-scroll"><table><thead><tr>${cols.map(t=>'<th>'+t+'</th>').join('')}</tr></thead>
  <tbody>${items.join('')}</tbody></table></div>`
const cell=(x,fmt=pct)=>`<td class="${tone(x)}">${fmt(x)}</td>`

export function rolling(days,a,b,w){
  const n=days.length
  if(n!==a.length||n!==b.length||!Number.isInteger(w)||w<1||n<w)return null
  const diffs=[]
  let wins=0,positive=0,low=Infinity,start='',end='',floor=Infinity
  for(let i=0;i+w<=n;i++){
    const last=i+w-1
    const r=a[last]/(i?a[i-1]:1)-1,ref=b[last]/(i?b[i-1]:1)-1
    if(!Number.isFinite(r)||!Number.isFinite(ref))return null
    const diff=r-ref
    if(diff>1e-10)wins++
    if(r>1e-10)positive++
    if(diff<low){low=diff;start=days[i];end=days[last]}
    if(r<floor)floor=r
    diffs.push(diff)
  }
  const count=diffs.length,j=Math.floor(count/2)
  diffs.sort((x,y)=>x-y)
  return {w,count,wins,positive,median:(diffs[j]+diffs[count-1-j])/2,low,start,end,floor}
}

export function rollingView(days,nav,benchmark,reference){
  const rows=[21,63,126,252].map(w=>rolling(days,nav,benchmark,w)).filter(Boolean)
  if(!rows.length)return '<p class="inv-note">至少需要 21 个评估交易日才能计算滚动表现。</p>'
  return `<h3>滚动窗口 <small>对照 ${esc(reference)}</small></h3>`+
    table(['窗口','样本数','盈利占比','跑赢占比','超额中位数','最低超额','最低超额区间','最差收益'],
      rows.map(r=>`<tr><td>${r.w} 日</td><td>${r.count}</td><td>${pct(r.positive/r.count,1,false)}</td>
        <td><span class="stable-meter"><i style="width:${r.wins/r.count*100}%"></i></span> ${pct(r.wins/r.count,1,false)}</td>
        ${cell(r.median,pp)}${cell(r.low,pp)}<td>${date(r.start)} – ${date(r.end)}</td>${cell(r.floor)}</tr>`))+
    '<p class="inv-note">每次向前移动一个交易日，沿用当时的仓位。超额按策略收益减去对照收益计算，单位为百分点。重叠窗口共享交易日，不能作为独立验证。</p>'
}

export function stabilityView(r){
  const s=r.stability,b=r.hold
  let body=rollingView(r.days,r.strategy.nav,b.nav,'买入持有')
  if(!s)return `<div class="stable">${body}</div>`
  const rules=[['rise','偏强'],['mixed','交错'],['fall','偏弱']]
  const range=rules.map(([k,name])=>{
    const x=s.regimes[k]
    return `<tr><td>${name}</td><td>${x.days}</td><td>${pct(x.days/r.days.length,1,false)}</td>
      ${x.days?cell(x.strategy,pp)+cell(x.hold,pp)+cell(x.strategy-x.hold,pp):'<td>—</td><td>—</td><td>—</td>'}</tr>`
  })
  const parts=s.parts.length?table(['分段','交易日','策略净收益','持有收益','相差 · 百分点','最大回撤','平仓笔数'],
    s.parts.map(x=>`<tr><td>${date(x.start)} – ${date(x.end)}</td><td>${x.days}</td>${cell(x.total)}${cell(x.hold)}
      ${cell(x.total-x.hold,pp)}<td>${pct(-x.drawdown)}</td><td>${x.closed}</td></tr>`))+
    '<p class="inv-note">按交易日数等分，各段独立从现金开始，保留此前指标预热。段末持仓按收盘估值，三段收益不可直接拼接。</p>':
    '<p class="inv-note">至少需要 60 个评估交易日才能分成三段。</p>'
  body+=`<h3>分段重算 <small>同一套参数</small></h3>${parts}
    <h3>行情与收益贡献 <small>占初始本金的百分点</small></h3>
    ${table(['标的状态','天数','交易日占比','策略贡献','持有贡献','相对贡献'],range)}
    <p class="inv-note">用前一日复权收盘和 20 日均线相对 60 日均线的位置分类，两者都在上方为偏强，都在下方为偏弱，其余为交错。各状态按每日净值变化加总，合计等于全程收益。</p>`
  if(s.sensitivity.length){
    const data=s.sensitivity
    const spread=Math.max(...data.map(d=>d.total))-Math.min(...data.map(d=>d.total))
    body+=`<h3>持有期限敏感性 <small>最高与最低收益相差 ${num(spread*100)} 个百分点</small></h3>`+
      table(['最长持有','收益','相对持有 · 百分点','回撤','持仓日占比','平仓笔数'],
        data.map(x=>`<tr><td>${x.limit?x.limit+' 日':'只按信号'} ${x.limit===r.settings.hold?tag('当前','soft'):''}</td>
          ${cell(x.total)}${cell(x.total-b.total,pp)}<td>${pct(-x.drawdown)}</td><td>${pct(x.invested,1,false)}</td>
          <td>${x.closed}</td></tr>`))+
      '<p class="inv-note">只改变最长持有天数，重新计算成交和成本。同一区间尝试多种参数会放大偶然表现，结果不参与策略优选。</p>'
  }else body+='<p class="inv-note">固定验证期不做持有期限调参，以保留验证口径。</p>'
  return `<div class="stable">${body}</div>`
}
