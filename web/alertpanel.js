import {$,$$,css,drawer,esc,icon,num,opts,pct,tone} from './ui.js'
import {personal,valid,hk} from './watchlist.js'
import {studyContext,starName} from './live.js'
import {alerts,conditions,averages,crossing,relative,ruleKey} from './alerts.js'
import {quoteIssue} from './quoteclock.js'

const unit=k=>hk(k)?' 港元':' 元'
const places=k=>hk(k)||/^[15]/.test(k)?3:2
const leg=r=>conditions[r.kind]+' '+(crossing(r.kind)?'MA'+r.value:r.value+(relative(r.kind)?'%':unit(r.code)))
const label=k=>alerts.current(k)?.name||starName(k)||alerts.rules.find(r=>r.code===k)?.name||k

function renderRows(root){
  const rows=alerts.rules,active=rows.filter(r=>r.enabled).length
  $('#ruleCount',root).textContent=active+' 条已开启'
  $('#ruleStorage',root).textContent=alerts.temporary?'无法保存，刷新页面后本次更改会丢失。':'提醒保存在当前浏览器，关闭页面后保留设置。'
  $('#ruleStorage',root).classList.toggle('warntext',!!alerts.temporary)
  css($('#ruleList',root),rows.length?rows.map(r=>{
    const id=ruleKey(r),title=esc(label(r.code))
    const hit=r.hit?`<small class="rule-hit">${esc(r.hit.at.slice(5,19).replace('T',' '))} · ${num(r.hit.price,places(r.code))}${unit(r.code)}</small>`:''
    const action=r.enabled?'停用':r.hit?'重新开启':'开启'
    return `<div class="rule-row ${r.hit?'fired':r.enabled?'armed':''}" data-rule="${id}">
      <div><strong>${title}</strong><small>${r.code}</small><span class="rule-status"></span>
        <p>${esc(leg(r))}</p>${hit}</div>
      <button type="button" class="link" data-edit-rule="${r.enabled?'off':'on'}" aria-label="${action} ${title} ${esc(leg(r))}">${action}</button>
      <button type="button" class="iconbtn" data-edit-rule="delete" title="删除提醒" aria-label="删除 ${title} ${esc(leg(r))}">${icon('trash',16)}</button>
    </div>`
  }).join(''):'<p class="rule-empty">还没有提醒。也可以在行情列表里右键选择一只证券。</p>')
  status(root)
}
function status(root){
  const rules=new Map(alerts.rules.map(r=>[ruleKey(r),r]))
  for(const row of $$('[data-rule]',root)){
    const r=rules.get(row.dataset.rule)
    if(!r)continue
    const tag=$('.rule-status',row),text=alerts.state(r)
    if(tag.textContent!==text)tag.textContent=text
    row.classList.toggle('waiting',r.enabled&&text!=='监测中')
  }
  const field=$('#ruleCode',root)
  if(!field)return
  const code=field.value,b=alerts.current(code)
  const move=b?.prev>0&&b.last>0?b.last/b.prev-1:null
  const value=b?.last>0?`<b class="${tone(move)}">${num(b.last,places(code))}　${pct(move)}</b>
    <small>${esc(quoteIssue(b)||(!b.trading?'收盘快照':b.quote_at.slice(11,19)))}</small>`:'<small>等待报价</small>'
  const host=$('#ruleQuote',root)
  if(host._value!==value){css(host,value);host._value=value}
}
for(const event of ['change','status'])alerts.addEventListener(event,()=>{
  const root=$('#drawer[open] #quoteAlerts')
  if(root)(event==='change'?renderRows:status)(root)
})

export function showAlerts(code=''){
  alerts.reload()
  const ctx=studyContext()
  const codes=[...new Set([code,ctx.selected,...personal.codes,...ctx.codes,...alerts.rules.map(r=>r.code)].filter(valid))]
  const options=codes.map(k=>`<option value="${k}">${esc(label(k))} · ${k}</option>`).join('')
  drawer('行情提醒',`<div id="quoteAlerts" class="drawer-body">
    ${codes.length?`<section><form id="newRule">
      <div class="rule-head"><label for="ruleCode">选择证券</label><div id="ruleQuote"></div></div>
      <select id="ruleCode">${options}</select>
      <div class="rule-fields">
        <label>触发条件<select id="ruleKind">${opts(conditions,'above')}</select></label>
        <label id="ruleTarget"></label>
      </div>
      <small id="ruleHint"></small>
      <button type="submit" class="btn primary">${icon('plus',16)}添加提醒</button>
      <p id="ruleMessage" role="status" aria-live="polite"></p>
    </form></section>`:''}
    <section><div class="rule-head"><h3>我的提醒</h3><span id="ruleCount"></span></div><div id="ruleList"></div></section>
    <section class="rule-notes">${icon('info',15)}<p>仅在行情页可见且开启自动刷新时检查。切换分组后继续监测，休市或报价待核时暂停。港股行情可能延迟。<br>
      每条只提醒一次，触发后可重新开启。<span id="ruleStorage"></span></p></section>
  </div>`,'仅在本页提示 · 不发送系统通知')
  $('#alertRibbon')?.remove()
  const root=$('#quoteAlerts'),form=$('#newRule')
  renderRows(root)
  const msg=$('#ruleMessage')
  function message(text,failed=false){
    if(msg){msg.textContent=text;msg.classList.toggle('warntext',failed)}
  }
  root.onclick=e=>{
    const el=e.target.closest('[data-edit-rule]')
    if(!el)return
    const id=el.closest('[data-rule]').dataset.rule
    alerts.change(id,el.dataset.editRule)
    message('')
    $('[data-rule="'+id+'"] .link',root)?.focus({preventScroll:true})
  }
  if(!form)return
  const field=$('#ruleCode'),kind=$('#ruleKind')
  function target(){
    const key=kind.value,ma=crossing(key),percent=relative(key),k=field.value
    const suffix=percent?'%':unit(k).trim()
    const b=alerts.current(k)
    const sample=percent?'如 3':b?.last>0?'现价 '+num(b.last,places(k)):'输入价格'
    const choices=averages.map(n=>`<option value="${n}">MA${n} · ${n} 日</option>`).join('')
    css($('#ruleTarget'),ma?'日均线<select id="ruleValue">'+choices+'</select>':
      `${percent?'幅度':'目标价'}<div><input id="ruleValue" type="number" step="any" min="0" inputmode="decimal" placeholder="${sample}" required><span>${suffix}</span></div>`)
    $('#ruleHint').textContent=ma?'以前期收盘价和最新价试算。须观察到两笔报价穿越均线，缺少近期日线时暂停。':
      percent?'输入正数，涨跌幅按昨收参考价计算。':'下一笔有效报价达到或越过目标价时提醒。'
    message('')
    status(root)
  }
  field.onchange=kind.onchange=target
  target()
  form.onsubmit=e=>{
    e.preventDefault()
    const k=field.value,value=Number($('#ruleValue').value)
    if(!Number.isFinite(value)||value<=0)return message('请输入大于零的数值',true)
    if(kind.value==='loss'&&value>100)return message('跌幅不能大于 100%',true)
    try{
      alerts.add({code:k,name:String(label(k)).slice(0,64),kind:kind.value,value,enabled:true})
      if(!crossing(kind.value))$('#ruleValue').value=''
      message(alerts.temporary?'仅本次有效，浏览器未能保存提醒':'已添加 · '+label(k),!!alerts.temporary)
    }catch(err){message(err.message,true)}
  }
}
