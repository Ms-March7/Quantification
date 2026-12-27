// Primary-market counts come exclusively from a user-selected cumulative snapshot.
// Never turn turnover, IOPV or the change in an ETF's outstanding units into gross orders.
const stampFormat=/^(\d{4}-\d{2}-\d{2})[T ](\d\d:\d\d:\d\d)(?:\+08:00)?$/
const required=['ts_code','trade_time','buy_vol','sell_vol']
export const flowLimit=2*1024*1024

function csvRow(s){
  const cols=[]
  let val='',inQuote=false,closed=false
  for(let i=0;i<s.length;i++){
    const c=s[i]
    if(inQuote){
      if(c!=='"')val+=c
      else if(s[i+1]==='"'){val+=c;i++}
      else{inQuote=false;closed=true}
    }else if(c===','){cols.push(val.trim());val='';closed=false}
    else if(c==='"'&&!val&&!closed)inQuote=true
    else if(c==='"'||closed&&c.trim())throw Error('CSV 引号格式有误')
    else val+=c
  }
  if(inQuote)throw Error('CSV 引号未闭合')
  return [...cols,val.trim()]
}

function rowsOf(text){
  if(/^[{[]/.test(text)){
    let data
    try{data=JSON.parse(text)}catch{throw Error('请检查 JSON 格式')}
    return Array.isArray(data)?data:[data]
  }
  const [header,...lines]=text.split(/\r?\n/).filter(s=>s.trim())
  if(!header)return []
  const keys=csvRow(header)
  if(new Set(keys).size!==keys.length||!required.every(k=>keys.includes(k)))
    throw Error('CSV 表头须含 '+required.join('、'))
  return lines.map(line=>{
    const row=csvRow(line)
    if(row.length!==keys.length)throw Error('CSV 数据列与表头不一致')
    return Object.fromEntries(keys.map((k,i)=>[k,row[i]]))
  })
}

function volume(x,optional=false){
  if(optional&&(x===''||x==null))return null
  if(typeof x==='string'&&/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?$/.test(x))x=Number(x.replaceAll(',',''))
  if(!Number.isSafeInteger(x)||x<0)throw Error('申赎须为非负整数，累计份额的单位为份')
  return x
}

export function parseFlows(text,funds,now=Date.now()){
  if(typeof text!=='string'||text.length>flowLimit)throw Error('文件上限 2 MiB')
  const rows=rowsOf(text.trim())
  if(!rows.length||rows.length>12000)throw Error('请选择含 1 至 12,000 条累计记录的快照')
  const byCode=new Map()
  for(const r of rows){
    if(!r||!required.every(k=>Object.hasOwn(r,k)))throw Error('快照缺少必要字段')
    const id=String(r.ts_code).toUpperCase().match(/^([15]\d{5})(?:\.(SH|SZ))?$/)
    if(!id||id[2]&&id[2]!== (id[1][0]==='5'?'SH':'SZ'))throw Error('请核对沪深 ETF 代码与市场')
    const code=id[1],m=String(r.trade_time).match(stampFormat)
    if(!m)throw Error('时间应为北京时间 YYYY-MM-DD HH:mm:ss')
    const stamp=m[1]+'T'+m[2]+'+08:00',at=Date.parse(stamp)
    if(!Number.isFinite(at)||new Date(at+28800000).toISOString().slice(0,19)!==stamp.slice(0,19)||at>now+5000)
      throw Error('快照中有无效或未来时间')
    const buy=volume(r.buy_vol),sell=volume(r.sell_vol)
    const snapshot={code,stamp,at,buy,sell,net:buy-sell,buyCount:volume(r.buy_num,true),sellCount:volume(r.sell_num,true)}
    if(!Object.hasOwn(funds,code))continue
    const prev=byCode.get(code)
    if(prev?.at===at&&JSON.stringify(snapshot)!==JSON.stringify(prev))throw Error(code+' 同一时刻有矛盾数据')
    if(!prev||at>prev.at)byCode.set(code,snapshot)
  }
  if(!byCode.size)throw Error('快照中没有匹配本机目录的沪深 ETF')
  return byCode
}

export function flowStatus(item,day,trading,now=Date.now()){
  if(!item)return '无记录'
  if(item.stamp.slice(0,10)!==day)return '异日快照'
  if(!trading)return '收盘外快照'
  return now-item.at>90000?'更新滞后':'盘中快照'
}

export const isBurst=r=>r?.amount>=5e7&&r?.multiple>=2&&r.n>=2

// Keep exchange dates independent. Exclude earlier rows instead of silently summing them.
export function monitorStats(rows,expected){
  const day=rows.reduce((d,r)=>r.day>d?r.day:d,'')
  const quotes=rows.filter(r=>r.day===day&&Number.isFinite(r.amount))
  const slots=rows.filter(r=>r.slot&&r.pulseDay===day)
  const time=slots.reduce((t,r)=>r.slot.time>t?r.slot.time:t,'')
  const comparable=slots.filter(r=>r.slot.time===time&&Number.isFinite(r.slot.multiple))
  const shares=rows.filter(r=>expected&&r.share?.date===expected&&Number.isFinite(r.share?.delta))
  return {day,time,count:quotes.length,amount:quotes.length?quotes.reduce((a,r)=>a+r.amount,0):null,
    comparable:comparable.length,bursts:comparable.filter(r=>isBurst(r.slot)).map(r=>r.code),
    reports:shares.length,positive:shares.filter(r=>r.share.delta>0).length}
}

// Group by the actual date and clock. Multiple products can track the same index.
export function burstHistory(rows,day,indices){
  const slots=new Map()
  for(const r of rows){
    if(!day||r.pulseDay!==day)continue
    for(const x of r.slots){
      if(!isBurst(x))continue
      if(!slots.has(x.time))slots.set(x.time,[])
      slots.get(x.time).push({...x,code:r.code})
    }
  }
  return Array.from(slots,([time,trades])=>({
    time,amount:trades.reduce((sum,v)=>sum+v.amount,0),
    breadth:new Set(trades.map(x=>indices.get(x.code)).filter(Boolean)).size,
    trades:trades.sort((a,b)=>b.amount-a.amount)
  })).sort((a,b)=>b.time.localeCompare(a.time))
}
