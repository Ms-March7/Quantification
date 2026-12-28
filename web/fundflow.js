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
export function monitorStats(rows,expected,day=rows.reduce((d,r)=>r.day>d?r.day:d,'')){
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

// Disclosure is a tag, not the watch list. Use verified index membership instead of name matching.
export function broadUniverse(funds,benchmarks,disclosed){
  const codes=new Set(disclosed.filter(k=>Object.hasOwn(funds,k)))
  for(const [k,f] of Object.entries(funds))if(f[1]==='宽基')codes.add(k)
  const groups=new Map(),indices=new Map()
  for(const index of benchmarks){
    const broad=['主要指数','宽基'].includes(index.group)
    const members=index.funds.map(f=>f.code).filter(k=>funds[k]?.[1]==='宽基'||
      broad&&Object.hasOwn(funds,k)&&funds[k][1]!=='风格策略')
    if(!members.length)continue
    groups.set(index.symbol,{...index,members})
    for(const k of members){
      indices.set(k,index.symbol)
      codes.add(k)
    }
  }
  return {codes:[...codes],groups,indices}
}

// The quote is a cheap necessary condition, never evidence of a burst by itself.
export function pulseCandidates(rows,day){
  const score=r=>(r.amount||0)*Math.max(1,r.book?.ratio||1)
  return rows.filter(r=>r.day===day&&r.amount>=5e7).sort((a,b)=>score(b)-score(a)).map(r=>r.code)
}

export function signalOf(r,day){
  const slots=day&&r.pulseDay===day?r.slots:[]
  const last=slots.at(-1)
  const valid=x=>x.n>=2&&Number.isFinite(x.multiple)
  const hits=slots.filter(isBurst)
  const peak=hits.reduce((best,x)=>!best||x.amount>best.amount?x:best,null)
  const pace=last?.n>=2&&Number.isFinite(last.pace)?last.pace:null
  const sustained=pace>=2&&last.total>=1e8
  const excess=x=>x.total-x.total/x.pace
  const qualified=slots.filter(x=>x.n>=2&&Number.isFinite(x.pace)&&x.pace>=2&&x.total>=1e8)
  const surge=qualified.reduce((best,x)=>!best||excess(x)>excess(best)?x:best,null)
  const strength=hits.reduce((best,x)=>Math.max(best,x.amount-x.amount/x.multiple),surge?excess(surge):0)
  return {pace,sustained,surge,peak,strength,hitCount:slots.some(valid)?hits.length:null}
}

export function rankSignals(rows,day){
  return rows.map(r=>({...r,...signalOf(r,day)})).sort((a,b)=>
    b.strength-a.strength||Number(b.day===day)-Number(a.day===day)||(b.amount||0)-(a.amount||0))
}

// Mirrors the server's completed 5-minute checkpoints, including lunch and the closing auction.
export function pulseClock(received,day){
  if(!day||!received)return ''
  if(received.slice(0,10)>day)return '15:00'
  const clock=received.slice(11,19)
  if(clock>='15:00:30')return '15:00'
  if(clock<'09:36:00')return ''
  if(clock>='11:31:00'&&clock<'13:06:00')return '11:30'
  const [h,m]=clock.split(':').map(Number)
  const end=Math.floor((h*60+m-1)/5)*5
  return String(Math.floor(end/60)).padStart(2,'0')+':'+String(end%60).padStart(2,'0')
}

// A retry may contain fewer checkpoints. Never splice two trading days or erase a verified slot.
export function mergePulse(before,after){
  if(!before||after?.date>before.date)return after
  if(!after||after.date<before.date)return before
  const slots=new Map(before.rows.map(x=>[x.time,x]))
  for(const x of after.rows){
    const old=slots.get(x.time)
    if(!(old?.n>=2)||x.n>=2)slots.set(x.time,x)
  }
  return {...after,rows:[...slots.values()].sort((a,b)=>a.time.localeCompare(b.time))}
}

// Isolate failed batches. Stop queuing work on navigation, pause or cancellation.
export async function readBatches(codes,limit,read,receive,valid,lanes=1){
  let cursor=0,missed=0
  async function worker(){
    while(valid()&&cursor<codes.length){
      const batch=codes.slice(cursor,cursor+limit)
      cursor+=limit
      let data
      try{data=await read(batch)}
      catch(e){
        if(!valid()||e.name==='AbortError')return
        missed+=batch.length
      }
      if(valid())receive(data,batch)
    }
  }
  await Promise.all(Array.from({length:lanes},worker))
  return missed
}
