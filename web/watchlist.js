import {api} from './ui.js'
import {mergeOrder} from './stars.js'

export const defaults=['600519','000001','300750','000829',globalThis.GuanlanMobile?'688981':'510300']
export const valid=k=>typeof k==='string'&&(/^[01356]\d{5}$/.test(k)||(!globalThis.GuanlanMobile&&/^(?:\d{5}|920\d{3})$/.test(k)))
export const hk=k=>k?.length===5
export const symbol=k=>(hk(k)?'hk':k.startsWith('920')?'bj':/^[56]/.test(k)?'sh':'sz')+k
export function qualifiedCode(value){
  const q=value.normalize('NFKC').trim().toLowerCase()
    .replace(/^(\d{6})\.(sh|sz|bj)$/,'$2$1').replace(/^(\d{1,5})\.hk$/,'hk$1')
  return q.replace(/^hk(\d{1,5})$/,(_,digits)=>'hk'+digits.padStart(5,'0'))
}
export function queryCode(value){
  const q=qualifiedCode(value)
  return /^(hk\d{5}|(?:sh|sz)\d{6}|bj920\d{3})$/.test(q)?q.slice(2):q
}
export const hkGroup='港股观察'

// Never mutate the dated mainland groups or use a display filter as a personal list.
export function liveGroups(mainland,stocks,show){
  if(!show||!stocks?.length)return mainland
  const result={[hkGroup]:[],...mainland}
  for(const r of stocks){
    if(!valid(r.code)||!hk(r.code))continue
    result[hkGroup].push(r)
    if(Object.hasOwn(mainland,r.group)&&!mainland[r.group].some(x=>x.weight))
      result[r.group]=[...result[r.group],r]
  }
  return result
}
export function marketCodes(codes,market){
  return codes.filter(k=>market==='all'||(market==='hk')===hk(k))
}
export function visibleMode(market,group,codes,target){
  if(group===hkGroup&&market==='cn')return 'all'
  if(target&&codes.includes(target)&&!marketCodes([target],market).length)return 'all'
  if(market==='hk'&&!codes.some(hk))return 'all'
  return market
}
export function matchingSymbols(text,names,titles,aliases={},mode='cn'){
  const q=queryCode(text.normalize('NFKC'))
  if(!q)return []
  const exact=valid(q)
  const pool={...titles,...names}
  const found=[],seen=new Set()
  function add(k,n,list=[]){
    if(!valid(k)||seen.has(k))return
    if(!exact&&((mode==='cn'&&hk(k))||(mode==='hk'&&!hk(k))))return
    const values=[n,titles[k],...list].filter(Boolean).map(x=>x.toLowerCase())
    const code=k.startsWith(q)
    const match=values.some(v=>v.includes(q))
    if(!code&&!match)return
    seen.add(k)
    const rank=k===q?0:values.includes(q)?1:code?2:3
    found.push([k,n,rank])
  }
  if(exact)add(q,pool[q]||aliases[q]?.[0]||'按代码查询')
  for(const [k,n] of Object.entries(pool))add(k,n,aliases[k])
  if(mode!=='cn')for(const [k,list] of Object.entries(aliases))add(k,names[k]||list[0],list)
  return found.sort((a,b)=>a[2]-b[2]||(mode==='hk'?Number(hk(b[0]))-Number(hk(a[0])):0))
    .slice(0,6).map(([k,n])=>[k,n])
}

const diskKey='gl.watch.disk'
function prior(store){
  try{
    const a=JSON.parse(store.getItem('gl.watch'))
    return Array.isArray(a)&&a.length&&a.every(valid)?[...new Set(a)]:null
  }catch{return null}
}

// The file belongs to this one local service. Only a pre-upgrade browser list is merged.
// A later reload must not resurrect a symbol removed on a different tab or browser.
export const folderKey='gl.watchFolders'
export function members(codes,folder){
  if(!folder)return codes
  const wanted=new Set(folder.codes)
  return codes.filter(k=>wanted.has(k))
}
export class PersonalList{
  constructor(store,request=obj=>api('storage',obj),mobile=false){
    this.store=store
    this.request=request
    this.mobile=mobile
    this.codes=prior(store)||[...defaults]
    this.folders=[]
    this.revision=null
    this.error=''
    this.queue=Promise.resolve()
  }
  commit(record){
    if(!record.codes.length||!record.codes.every(valid))throw Error('自选格式不正确')
    this.codes=[...record.codes]
    this.folders=record.folders||[]
    this.revision=record.revision
    this.error=''
    try{
      this.store.setItem('gl.watch',JSON.stringify(this.codes))
      this.store.setItem(folderKey,JSON.stringify(this.folders))
      this.store.setItem(diskKey,record.revision)
    }catch{} // A restricted browser can still rely on the local file.
    return this.codes
  }
  async open(){
    if(this.mobile)return this.codes
    const legacy=prior(this.store)
    let migrated=false
    try{migrated=!!this.store.getItem(diskKey)}catch{}
    try{
      const data=await this.request({action:'watchRead'})
      const merge=legacy&&(!migrated||!data.codes.length)
      this.codes=merge?[...new Set([...data.codes,...legacy])]:data.codes.length?data.codes:[...defaults]
      this.revision=data.revision
      if(merge&&this.codes.length>data.codes.length){
        this.commit(await this.request({action:'watchSave',revision:this.revision,codes:this.codes}))
      }else if(data.codes.length)this.commit(data)
      else this.error=''
    }catch(e){
      this.revision=null
      this.error=e.message||'本机自选暂不可用'
    }
    return this.codes
  }
  sync(){
    const read=async()=>{
      if(this.mobile||this.revision===null)return false
      const latest=await this.request({action:'watchRead'})
      if(latest.revision===this.revision||!latest.codes.length)return false
      this.commit(latest)
      return true
    }
    const update=this.queue.then(read)
    this.queue=update.catch(()=>{})
    return update
  }
  change(action,value,folders){
    const execute=async()=>{
      if(!this.mobile&&this.revision===null)throw Error('自选文件暂不可用，请刷新后重试')
      if(action==='folders'){
        if(value.revision!==this.revision)throw Error('名单已变化，请重新打开分组')
        return this.commit(await this.request({action:'watchSave',codes:value.codes||this.codes,folders:value.folders,revision:this.revision}))
      }
      const mutate=prior=>{
        if(action==='reorder'&&(!Array.isArray(value)||!value.every(valid)))throw Error('自选顺序无效')
        const codes=action==='add'?[...new Set([...prior,value])]:
          action==='reorder'?mergeOrder(prior,value):action==='insert'?prior.slice():
          action==='remove'?prior.filter(k=>k!==value):action==='replace'?[...value]:[]
        if(action==='insert'&&!codes.includes(value.code))codes.splice(value.at,0,value.code)
        if(!codes.length)throw Error('至少保留一只自选')
        if(!codes.every(valid))throw Error('自选代码无效')
        return codes
      }
      const codes=mutate(this.codes)
      if(this.mobile){
        this.store.setItem('gl.watch',JSON.stringify(codes))
        return this.codes=codes
      }
      const rejoin=groups=>action==='insert'&&value.memberships?.length?{folders:(groups||[]).map(g=>
        value.memberships.includes(g.id)?{...g,codes:[...new Set([...g.codes,value.code])]}:g)}:{}
      try{
        const extra=action==='replace'&&folders?{folders}:rejoin(this.folders)
        return this.commit(await this.request({action:'watchSave',codes,revision:this.revision,...extra}))
      }catch(e){
        // Never replace an entire list from an outdated restore preview. A single edit
        // or relative reorder can be reapplied to the latest version across tabs.
        if(action==='replace')throw e
        const latest=await this.request({action:'watchRead'}).catch(()=>null)
        if(!latest?.codes.length||latest.revision===this.revision)throw e
        return this.commit(await this.request({action:'watchSave',codes:mutate(latest.codes),revision:latest.revision,...rejoin(latest.folders)}))
      }
    }
    const update=this.queue.then(execute)
    this.queue=update.catch(()=>{})
    return update
  }
}

let store
try{store=globalThis.localStorage}catch{}
export const personal=new PersonalList(store,undefined,!!globalThis.GuanlanMobile)

// Split only the transport. A bad batch never replaces valid quotes in a different batch.
export async function quoteBatches(codes,request=api,active=()=>true,chosen=null,progress=null){
  const size=globalThis.GuanlanMobile?12:48
  if(!codes.length&&chosen?.length){
    if(!active())return null
    const p=await request('quotes?selected='+chosen.join(','))
    return active()?p:null
  }
  const indices=codes.some(hk)&&codes.some(k=>!hk(k))?'mixed':'1'
  const query=Array.isArray(chosen)?chosen.length?'selected='+chosen.join(',')+'&':'':'indices='+indices+'&'
  const chunks=[]
  for(let i=0;i<codes.length;i+=size)chunks.push(codes.slice(i,i+size))
  const results=new Array(chunks.length)
  let cursor=0
  async function worker(){
    while(cursor<chunks.length&&active()){
      const i=cursor++
      try{results[i]=await request('quotes?'+(i?'':query)+'codes='+chunks[i].join(','))}
      catch(err){results[i]={error:err.message||'报价暂不可用'}}
      if(progress&&chunks.length>1&&active()&&results[i].books?.length)
        progress(results[i],chunks[i],i===0)
    }
  }
  await Promise.all(Array.from({length:Math.min(3,chunks.length)},worker))
  if(!active())return null
  const good=results.filter(r=>r?.books?.length||r?.received&&Object.keys(r.issues||{}).length)
  if(!good.length)throw Error(results[0]?.error||'本轮没有可用报价')
  const books=[],issues={}
  for(const [i,r] of results.entries()){
    if(!r?.books?.length){
      for(const k of chunks[i])issues[symbol(k)]=r?.issues?.[symbol(k)]||r?.error||'报价缺失'
    }else{
      books.push(...r.books)
      Object.assign(issues,r.issues)
    }
  }
  const main=good.find(r=>r.trading)||good.find(r=>r.session!=='休市日')||good[0]
  return {...main,books,issues,indices:results[0]?.indices||[],received:good.map(r=>r.received).sort().at(-1),
    markets:Object.assign({},...good.map(r=>r.markets)),http_ms:Math.max(...good.map(r=>r.http_ms||0))}
}
