// The local server timestamps each packet. Age continues to advance even if a poll hangs.
const arrivals=new WeakMap()
export const staleAfter=15

// Quote dates come from the exchange timestamps, not the wall clock or HTTP receipt.
export function snapshotDays(packet){
  let cn='',hk=''
  for(const book of packet?.books||[]){
    const day=book.quote_at?.slice(0,10)
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day))continue
    if(book.code.startsWith('hk')){if(day>hk)hk=day}
    else if(day>cn)cn=day
  }
  const latest=cn>hk?cn:hk
  const year=packet?.received?.slice(0,4)||latest.slice(0,4)
  const short=day=>day.startsWith(year)?day.slice(5).replace('-','/'):day
  const mixed=cn&&hk&&cn!==hk
  return {latest,label:mixed?'沪深 '+cn+' · 港股 '+hk:latest,
    brief:mixed?'沪深 '+short(cn)+' · 港股 '+short(hk):latest&&!packet?.trading?'行情 '+short(latest):''}
}

export function recordPacket(packet,now=performance.now()){
  const served=Date.parse(packet.served_at||packet.received)
  for(const list of [packet.books,packet.indices]){
    for(const b of list||[]){
      if(!b||arrivals.has(b))continue
      const elapsed=(served-Date.parse(b.quote_at))/1000
      const age=Number.isFinite(b.age_s)?b.age_s:elapsed
      // Include time spent in the server cache or fetching supplementary fields.
      arrivals.set(b,{now,age:Number.isFinite(elapsed)?Math.max(age,elapsed):age})
    }
  }
  return packet
}

export function quoteAge(book,now=performance.now()){
  const sample=arrivals.get(book)
  if(!sample)return Number.isFinite(book?.age_s)?book.age_s:NaN
  return sample.age+Math.max(0,now-sample.now)/1000
}

export function acceptQuote(book,previous,now=performance.now()){
  if(!previous||book===previous||book.offline||previous.offline)return book
  const before=Date.parse(previous.quote_at),next=Date.parse(book.quote_at)
  // A bad future clock must not prevent a later, correctly timed quote from recovering.
  if(previous.flags?.some(s=>/超前/.test(s))||quoteAge(previous,now)<-2)return book
  if(Number.isFinite(before)&&(!Number.isFinite(next)||next<before)){
    // Keep the entire last snapshot together. Never pair a newer price with an older book.
    const flags=[...new Set([...(previous.flags||[]),'来源时间倒退'])]
    const held={...previous,flags,trading:book.trading??previous.trading}
    arrivals.set(held,{now,age:quoteAge(previous,now)})
    return held
  }
  if(next===before&&book.trading){
    book.flags=[...new Set([...(book.flags||[]),'来源时间未变'])]
    const old=quoteAge(previous,now),age=quoteAge(book,now)
    if(Number.isFinite(old)&&old>age)arrivals.set(book,{now,age:old})
  }
  return book
}

export function quoteIssue(book,now=performance.now()){
  if(!book||book.offline||book.closing)return ''
  if(book.refreshFailed)return '上次快照'
  const flags=book.flags||[]
  if(flags.some(s=>/倒退|超前/.test(s)))return '待核'
  if(!book.trading)return ''
  const age=quoteAge(book,now)
  if(age>staleAfter||flags.some(s=>/滞后|非当日/.test(s))){
    const seconds=Math.ceil(age)
    return seconds>=3600?'旧报':seconds>=60?'滞后 '+Math.floor(seconds/60)+' 分':seconds>0?'滞后 '+seconds+' 秒':'滞后'
  }
  if(age < -2||!Number.isFinite(age)||book.delayed||flags.some(s=>/时间待核|异常|交叉|无有效|节假日未核/.test(s)))return '待核'
  return ''
}

// Never fire on a closing snapshot, an unverified session or a stale/delayed tick.
export function usableTick(book,now=performance.now()){
  return Boolean(book?.trading&&!book.offline&&!book.closing&&!book.index&&
    Number.isFinite(book.last)&&book.last>0&&Number.isFinite(Date.parse(book.quote_at))&&
    !quoteIssue(book,now)&&!book.delayed)
}
