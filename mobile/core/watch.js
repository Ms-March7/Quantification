// Data-only projection for the ArkUI list. Selection and sorting stay in the shared session.
const fmt=(n,p=2)=>Number(n).toLocaleString('zh-CN',{minimumFractionDigits:p,maximumFractionDigits:p})
function row(b,k='',name=''){
  const ok=b?.prev>0&&b?.last>0,change=ok?(b.last/b.prev-1)*100:0
  return {code:k||b?.code||'',label:b?.name||name,last:ok?fmt(b.last,/^[15]/.test(k)?3:2):'—',
    percent:ok?(change>0?'+':'')+fmt(change,Math.abs(change)<.005&&change!==0?3:2)+'%':'—',
    sign:Math.sign(change),date:b?.quote_at.slice(0,10)||''}
}
export function listState(l,visible,groups,order,names){
  const p=l.packet,offline=!!p?.offline
  const quotes=order.map(k=>row(l.books.get(k),k,names[k]||k))
  const newest=p?.books.map(b=>b.quote_at).sort().at(-1)||''
  const warning=p?.trading&&p?.books.some(b=>b.flags.some(f=>/非当日|滞后|倒退|超前/.test(f)))
  const status=l.error?'更新失败':!p?'正在连接':offline?'离线收盘':!l.auto?'已暂停':warning?'时间待核':p.trading?'盘中刷新':'收盘 / 快照'
  const stamp=offline?newest.slice(0,10):newest.slice(5,19).replace('T',' ')
  return JSON.stringify({visible,status,stamp,offline,attention:!!(l.error||warning||offline),
    delay:l.auto?String(l.delay):'pause',groups:['我的自选',...Object.keys(groups)],group:l.group,
    header:offline?'收盘价':'最新价',sort:l.order||'',asc:!!l.asc,quotes,
    indices:(p?.indices||[]).map(b=>row(b))})
}
