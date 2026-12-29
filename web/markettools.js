import { $, api, button, css, drawer, esc, icon, notify } from './ui.js'
import { hk, qualifiedCode, queryCode, symbol, valid } from './watchlist.js'
import { indexMatches } from './indexboard.js'
import { bindOrder, indexStars, moveItem, starButton } from './stars.js'

export const choicesKey='gl.indices'
export function selectedIndices(items,selection,hongkong=false){
  if(!Array.isArray(selection))return items.filter(i=>i.group===(hongkong?'港股':'主要指数'))
  const map=new Map(items.map(i=>[i.symbol,i]))
  return [...new Set(selection)].map(id=>map.get(id)).filter(Boolean)
}
export function readChoices(store){
  try{
    const ids=JSON.parse((store||localStorage).getItem(choicesKey))
    if(Array.isArray(ids))return ids
  }catch{}
  return null
}
export function saveChoices(ids,store=localStorage){
  if(ids===null)store.removeItem(choicesKey)
  else store.setItem(choicesKey,JSON.stringify(ids))
}
export const moveIndex=moveItem
export function chooseIndices(items,initial,showHK,apply,starred=false){
  const get=id=>items.find(i=>i.symbol===id)
  let ids=selectedIndices(items,initial,showHK).map(i=>i.symbol)
  let previous,automatic=!Array.isArray(initial)
  drawer('选择指数',`<div class="idx-picker">
    <div class="picker-tools"><div class="picker-top"><b id="pickedCount"></b>
      <div>${button('clearChosen','','清空','link')}${button('standardChosen','','恢复默认','link')}</div></div>
      <div id="pickedIndices" aria-label="显示顺序"></div>
      <label class="search">${icon('search',16)}<input type="search" placeholder="搜索指数、代码或跟踪 ETF" aria-label="筛选可选指数" maxlength="32" autocomplete="off"></label>
    </div>
    <div class="picker-scope">
      <div class="segment star-switch"><button data-scope="all">全部指数</button>
      <button data-scope="stars" data-v="stars">${icon('star',14)}已标星 <small></small></button></div>
      <button class="link" data-use hidden>用星标替换顶部</button>
    </div>
    <div id="pickerChoices"></div>
    <div class="picker-foot"><span id="indexSaved" role="status">下次打开会保留选择</span>${button('close','','完成','btn primary')}</div>
    </div>`,'勾选即显示，拖动已选名称可排序')
  const root=$('.idx-picker'),summary=$('#pickedIndices'),filter=$('.idx-picker input[type=search]')
  const choices=$('#pickerChoices')
  function rank(id,step){
    const ids=indexStars.ids,next=moveItem(ids,id,step)
    if(next===ids)return
    try{indexStars.reorder(next)}
    catch(e){$('#indexSaved').textContent=e.message;return}
    const row=choices.querySelector('[data-rank="'+id+'"]')
    row?.querySelector('input')?.focus({preventScroll:true})
    row?.scrollIntoView({block:'nearest'})
    $('#indexSaved').textContent='星标顺序已保存'
  }
  bindOrder(choices,rank)
  function show(){
    const key=filter.value.trim(),scope=$('.picker-scope')
    for(const b of scope.querySelectorAll('button[data-scope]')){
      const active=(b.dataset.scope==='stars')===starred
      b.classList.toggle('selected',active)
      b.setAttribute('aria-pressed',String(active))
    }
    scope.querySelector('small').textContent=indexStars.ids.length
    const use=scope.querySelector('[data-use]')
    use.hidden=!starred||!indexStars.ids.length||!!key
    use.textContent=previous?'撤销替换':'用星标替换顶部'
    const matches=new Set(indexMatches(items,key).map(x=>x.item.symbol))
    const ranked=starred&&!key&&indexStars.ids.length>1
    choices.classList.toggle('ranked',ranked)
    const arrows=i=>{
      const id=i.symbol,name=esc(i.name)
      return `<div class="rank-controls">
        <button data-step="-1" aria-label="上移${name}" ${indexStars.ids[0]===id?'disabled':''}>${icon('up',17)}</button>
        <button data-step="1" aria-label="下移${name}" ${indexStars.ids.at(-1)===id?'disabled':''}>${icon('down',17)}</button></div>`
    }
    const sections=new Map()
    const order=starred?selectedIndices(items,indexStars.ids):items
    for(const i of order)if(matches.has(i.symbol)){
      const group=starred?'按星标顺序':i.group
      if(!sections.has(group))sections.set(group,[])
      sections.get(group).push(i)
    }
    css($('#pickerChoices'),[...sections].map(([title,rows])=>`<section>
      <h3>${esc(title)}<small>${rows.length}</small></h3>
      <div>${rows.map(i=>`<div class="choice-line"${ranked?' data-rank="'+i.symbol+'" draggable="true"':''}><label title="${esc(i.name+' '+i.symbol.slice(2))}">
        <input type="checkbox" value="${i.symbol}" ${ids.includes(i.symbol)?'checked':''}>
        <span>${esc(i.name)}${i.mode==='daily'?'<small>收盘</small>':''}</span></label>
        ${ranked?arrows(i):''}${starButton('indexStar',i.symbol,i.name,indexStars.has(i.symbol))}</div>`).join('')}</div></section>`).join('')||
      (starred&&!key?'<div class="idx-empty star-empty">'+icon('star',25)+'<strong>还没有标星指数</strong><span>在全部指数中点击星星即可加入</span><button class="link" data-scope="all">浏览全部指数</button></div>':'<p class="idx-empty">未找到匹配的指数</p>'))
  }
  function selected(){
    $('#pickedCount').textContent='已显示 '+ids.length+' 个'
    const top=summary.scrollTop
    css(summary,ids.map((id,i)=>{
      const name=get(id).name
      return `<span draggable="true" data-id="${id}">
        <button type="button" data-move="${id}" title="${esc(name)} · 点击前移，或按左右键调整顺序">${esc(name)}</button>
        <button type="button" data-drop="${id}" aria-label="隐藏${esc(name)}">${icon('close',12)}</button></span>`
    }).join('')||'<small>已隐藏顶部指数，勾选下方项目即可显示</small>')
    summary.scrollTop=top
  }
  function change(next,focus=''){
    previous=undefined;automatic=next===null
    $('.picker-scope [data-use]').textContent='用星标替换顶部'
    ids=selectedIndices(items,next,showHK).map(i=>i.symbol)
    try{
      saveChoices(next===null?null:ids)
      $('#indexSaved').textContent='已保存到当前浏览器'
    }catch{$('#indexSaved').textContent='保存失败，仅本次打开有效'}
    apply(next===null?null:ids)
    selected()
    for(const box of root.querySelectorAll('input[type=checkbox]'))box.checked=ids.includes(box.value)
    if(focus)summary.querySelector('[data-move="'+focus+'"]')?.focus({preventScroll:true})
  }
  $('#pickerChoices').addEventListener('starlist',()=>{
    const id=document.activeElement?.dataset.v
    show()
    if(get(id))$('#pickerChoices [data-v="'+id+'"]')?.focus({preventScroll:true})
  })
  filter.oninput=()=>{show();$('#pickerChoices').scrollTop=0}
  root.onchange=e=>{
    const box=e.target
    if(box.type!=='checkbox')return
    change(box.checked?[...ids,box.value]:ids.filter(id=>id!==box.value))
    if(box.checked)summary.scrollTop=summary.scrollHeight
  }
  root.onclick=e=>{
    const b=e.target.closest('button')
    if(!b)return
    const {a,move,drop,scope,use}=b.dataset
    if(b.dataset.step)rank(b.closest('[data-rank]').dataset.rank,Number(b.dataset.step))
    else if(scope){
      starred=scope==='stars'
      filter.value='';show();$('#pickerChoices').scrollTop=0
    }else if(use!==undefined){
      const current={selection:automatic?null:ids}
      if(previous)change(previous.selection)
      else if(indexStars.ids.length){change(indexStars.ids);previous=current}
      show()
    }else if(a==='clearChosen')change([])
    else if(a==='standardChosen'){filter.value='';change(null);show()}
    else if(drop)change(ids.filter(i=>i!==drop))
    else if(move)change(moveIndex(ids,move,-1),move)
  }
  summary.onkeydown=e=>{
    const id=e.target.dataset.move
    if(!id||!['ArrowLeft','ArrowRight'].includes(e.key))return
    e.preventDefault()
    change(moveIndex(ids,id,e.key==='ArrowLeft'?-1:1),id)
  }
  let moving=''
  summary.ondragstart=e=>{moving=e.target.closest('[data-id]')?.dataset.id||''}
  summary.ondragover=e=>{if(moving)e.preventDefault()}
  summary.ondrop=e=>{
    const target=e.target.closest('[data-id]')?.dataset.id
    if(!moving||!target)return
    e.preventDefault();change(moveIndex(ids,moving,ids.indexOf(target)-ids.indexOf(moving)),moving);moving=''
  }
  summary.ondragend=()=>{moving=''}
  selected();show()
  filter.focus({preventScroll:true})
}

const normalize=value=>String(value||'').normalize('NFKC').toLowerCase().replace(/[\s·．（）()]/g,'')
export function makeCompanies(info,mainland={},hongkong={},initials={}){
  const pool=new Map()
  function add(code,...names){
    if(!valid(code))return
    if(!pool.has(code))pool.set(code,new Set())
    for(const n of names)if(n)pool.get(code).add(n)
  }
  for(const [code,names] of Object.entries(mainland))add(code,...names,...(initials[code]||[]))
  for(const [code,name] of Object.entries(info.symbols||{}))add(code,name)
  for(const rows of Object.values(info.groups||{}))for(const {code,name} of rows)add(code,name)
  for(const {code,name,aliases} of info.hkStocks||[])add(code,name,...(aliases||'').split(' '))
  for(const [code,names] of Object.entries(hongkong))add(code,...names)
  for(const [code,[name]] of Object.entries(info.library?.funds||{}))add(code,name)
  for(const [code,name] of Object.entries(info.library?.lof||{}))add(code,name)
  for(const i of info.benchmarks||[])for(const f of i.funds)add(f.code,f.name)
  return [...pool].map(([code,names])=>{
    const [name]=names
    return {code,name,aliases:[...names].map(normalize),lof:!!info.library?.lof?.[code],fund:/^[15]/.test(code)&&!hk(code)}
  })
}
export function lookUp(text,companies,indices=[],known=new Map(),preferred=new Set(),preferHK=false,starred=new Set()){
  const raw=qualifiedCode(normalize(text)),q=queryCode(raw)
  if(!q)return []
  const explicit=raw!==q
  const found=[],seen=new Set()
  const add=({code,name,aliases,fund,lof,unconfirmed})=>{
    if(seen.has(code)||explicit&&symbol(code)!==raw)return
    const numeric=code.startsWith(q)
    if(!numeric&&!aliases.some(a=>a.includes(q)))return
    const rank=code===q?0:aliases.includes(q)?1:numeric||aliases[0].startsWith(q)?3:
      aliases[0].includes(q)?4:aliases.some(a=>a.startsWith(q))?5:6
    seen.add(code)
    found.push({code,name,rank,fund,lof,...unconfirmed?{unconfirmed:true}:{},fav:preferred.has(code),market:symbol(code).slice(0,2).toUpperCase()})
  }
  for(const x of companies)add(x)
  for(const [code,name] of known)if(valid(code)&&name)add({code,name,aliases:[normalize(name)],fund:/^[15]/.test(code)&&!hk(code)})
  const matching=raw.length>=2?indexMatches(indices,raw,'',false):[]
  const exactIndex=matching.some(i=>i.rank===0)
  if(valid(q)&&!seen.has(q)&&!exactIndex)add({code:q,name:'按代码查看',unconfirmed:true,aliases:[],fund:/^[15]/.test(q)&&!hk(q)})
  for(const {item,rank} of matching){
    const name=normalize(item.name)
    const alias=(item.keywords||'').split(' ').some(word=>normalize(word)===raw)
    found.push({code:item.symbol,name:item.name,market:'指数',index:true,fav:starred.has(item.symbol),
      rank:rank===0?1:alias?2:name.startsWith(raw)?3:name.includes(raw)?4:6})
  }
  const otherMarket=r=>Number((r.market==='HK')!==preferHK)
  return found.sort((a,b)=>a.rank-b.rank||Number(!!b.fav)-Number(!!a.fav)||
    Number(!!a.fund)-Number(!!b.fund)||Number(!!a.index)-Number(!!b.index)||
    (a.index?0:otherMarket(a)-otherMarket(b)||a.code.localeCompare(b.code))).slice(0,10)
}
export function searchMenu(rows,pending,failed,active=-1,folder=null){
  const note=pending?'正在补全市场名单…':failed?'部分名称暂不可用，可输入代码':!rows.length?'未找到匹配项，试试股票简称或代码':''
  return rows.map(({name,market,code,index,fund,lof,fav},i)=>{
    const title=market+' '+(index?code.slice(2):code)
    const id=esc(code)
    return `<div class="lookup-hit" data-place="${i}" data-active="${active===i}">
      <button type="button" data-a="${index?'openIndex':'openResult'}" data-v="${id}" title="${esc(name+' · '+title)}">
        <span class="lookup-market ${index?'is-index':market==='HK'?'is-hk':''}">${index?'指数':lof?'LOF':fund?'ETF':market==='HK'?'港股':market==='SH'?'沪市':market==='BJ'?'北交所':'深市'}</span>
        <span class="lookup-name">${esc(name)}</span><small>${index?code.slice(2):id}</small></button>
      ${index?starButton('indexStar',code,name,indexStars.has(code)):folder?button('saveResult',code,icon(folder.codes.includes(code)?'check':'plus',16),'iconbtn',folder.codes.includes(code)?'已在分组中':'加入「'+folder.name+'」'):starButton('saveResult',code,name,fav)}</div>`
  }).join('')+(note?'<div class="search-note">'+note+'</div>':'')
}

export class CompanySearch{
  constructor(){
    this.active=-1;this.rows=[];this.rebuild=true
  }
  directory(info,mainland,hongkong){
    if(this.info!==info||this.cn!==mainland||this.hk!==hongkong||this.rebuild){
      this.info=info;this.cn=mainland;this.hk=hongkong
      this.companies=makeCompanies(info,mainland,hongkong,this.initials)
      this.rebuild=false
    }
    return this.companies
  }
  load(L){
    if(L.companyRetry>Date.now())return
    L.companyPromise??=api('cn-names').then(data=>{
      L.cnNames=data.names
      L.cnPartial=!!data.stale?.length
      L.companyRetry=Date.now()+(L.cnPartial?180000:6*3600000)
    }).catch(()=>{
      L.cnPartial=true;L.companyRetry=Date.now()+60000
    }).finally(()=>{L.companyPromise=null})
    return L.companyPromise
  }
  loadInitials(){
    if(this.retryAt>Date.now())return
    this.aliasRequest??=api('cn-names?initials=1').then(data=>{
      this.initials=data.names
      this.rebuild=true
      this.retryAt=Date.now()+6*3600000
    }).catch(()=>{this.retryAt=Date.now()+180000}).finally(()=>{this.aliasRequest=null})
    return this.aliasRequest
  }
  paint(input,pop,info,L,loadHK){
    const text=input.value.trim()
    if(!text){this.close(input,pop);return}
    const indexField=input.id==='idxFind'
    const latin=/^[a-z]+$/.test(normalize(text))
    const waiting=[this.load(L),loadHK(),latin&&this.loadInitials()].filter(Boolean)
    const data=this.directory(info,L.cnNames,L.hkNames)
    const preferHK=L.grid?.market==='hk'||L.index?.mode==='hk'||hk(L.selected)&&L.detail&&!L.index
    const current=text===this.previous?this.rows[this.active]?.code:null
    const rows=lookUp(text,data,info.benchmarks,L.known,new Set(L.personal),preferHK,new Set(indexStars.ids))
    const listed=indexField&&indexMatches(info.benchmarks,text).length>0
    this.rows=indexField?listed&&rows[0]?.rank>1?[]:rows.filter(r=>!r.fund&&!r.index).slice(0,5):rows
    this.active=current?this.rows.findIndex(r=>r.code===current):-1
    this.previous=text
    const html=searchMenu(this.rows,waiting.length,L.cnPartial||!L.hkNames||latin&&!this.initials,this.active,L.searchFolder)
    pop.hidden=listed&&!this.rows.length
    css(pop,pop.hidden?'':html)
    input.setAttribute('aria-expanded',String(!pop.hidden))
    for(const promise of waiting)promise.then(()=>{
      if(input.isConnected&&document.activeElement===input&&input.value.trim()===text&&input.dataset.dismissed!==text)
        this.paint(input,pop,info,L,loadHK)
    })
  }
  close(input,pop){
    this.active=-1;this.rows=[];this.previous=''
    if(pop)pop.hidden=true
    if(input){input.setAttribute('aria-expanded','false');input.dataset.dismissed=input.value.trim()}
  }
  arrow(pop,step){
    if(!this.rows.length)return
    const n=this.rows.length
    this.active=this.active<0?(step===1?0:n-1):(this.active+step+n)%n
    pop.querySelectorAll('.lookup-hit').forEach((el,i)=>{el.dataset.active=String(i===this.active)})
    pop.querySelector('[data-active=true]')?.scrollIntoView({block:'nearest'})
  }
  choice(){
    const [a,b]=this.rows
    if(this.active>=0&&this.rows[this.active])return this.rows[this.active]
    if(!a){notify('请输入公司名称或代码，等候匹配结果');return}
    if(b&&(a.name===b.name||a.code===(b.index?b.code.slice(2):b.code))){
      notify('有多个市场或品种匹配，请点选或用上下键选择');return
    }
    return a
  }
}
