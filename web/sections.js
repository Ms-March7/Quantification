import {S,$,$$,api,opts,loading,esc,icon,drawer,groupIds,groupFromId,notify,remember} from './ui.js'
import {personal,valid,hk,hkGroup,liveGroups} from './watchlist.js'
import {bindOrder,moveItem} from './stars.js'

export const sectionKey='gl.sections.v1'
const custom=id=>/^u[a-z0-9]{5,32}$/.test(id)
export const sectionId=g=>groupIds[g]||(custom(g)?g:'')
export const sectionGroup=id=>groupFromId(id)||(custom(id)?id:null)
const shortcuts={etf:'ETF 库',industry:'行业选股'}
const title={hk:'港股市场','000001':'沪指权重','000016':'上证50权重'}
const stockTab=x=>x.id!=='index'&&!Object.hasOwn(shortcuts,x.id)
const safe=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=20&&!/[\x00-\x1f\x7f]/.test(s)

export function defaultSections(info){
  const groups=Object.keys(liveGroups(info.groups||{},info.hkStocks,true))
  const visible=[{id:'my',name:'我的自选'},...info.benchmarks?.length?[{id:'index',name:'指数与 ETF'}]:[],
    ...groups.map(g=>({id:groupIds[g],name:title[groupIds[g]]||g})).filter(x=>x.id)]
  return [...visible.map(x=>({...x,show:true})),...Object.entries(shortcuts).map(([id,name])=>({id,name,show:false}))]
}
export function validateSections(rows,info){
  if(!Array.isArray(rows)||!rows.some(r=>r?.show&&stockTab(r)))throw Error('请至少显示一个证券栏目')
  const ids=new Set(),names=new Set(),base=defaultSections(info).map(x=>x.id)
  for(const r of rows){
    if(!r||Object.keys(r).some(k=>!['id','name','show','codes'].includes(k))||typeof r.id!=='string'||(!base.includes(r.id)&&!custom(r.id))||ids.has(r.id)||typeof r.show!=='boolean')throw Error('栏目编号异常')
    if(!safe(r.name))throw Error('请输入 1 到 20 个字的栏目名')
    if(names.has(r.name.toLowerCase()))throw Error('栏目名称不能重复')
    if(r.codes!==undefined){
      const allowed=k=>r.id==='index'?info.benchmarks?.some(x=>x.symbol===k):
        valid(k)&&(r.id!=='hk'||hk(k))
      if(!Array.isArray(r.codes)||!r.codes.every(allowed)||!stockTab(r)&&r.id!=='index'||r.id==='my'||
         new Set(r.codes).size!==r.codes.length)throw Error('栏目成员无效或重复')
    }
    ids.add(r.id);names.add(r.name.toLowerCase())
  }
  if(base.some(id=>!ids.has(id)))throw Error('缺少内置栏目')
  return rows
}
export function sections(info,store){
  const base=defaultSections(info)
  if(info.mobile)return base
  try{
    const saved=JSON.parse((store||localStorage).getItem(sectionKey))
    return validateSections(saved,info)
  }catch{return base}
}
export function configuredGroups(info,rows,show=true){
  const groups=liveGroups(info.groups||{},info.hkStocks,show)
  const out={...groups}
  for(const r of rows){
    if(!stockTab(r)||r.id==='my'||r.id==='hk'&&!show)continue
    const key=sectionGroup(r.id)
    if(!key||!custom(r.id)&&r.codes===undefined)continue
    const defaults=new Map((groups[key]||[]).map(row=>[row.code,row]))
    out[key]=(r.codes||[]).filter(k=>show||!hk(k)).map(code=>defaults.get(code)||{
      code,name:info.library?.funds[code]?.[0]||info.symbols[code]||code,role:'自定义成员'})
  }
  return out
}
export const sectionLabel=(rows,g)=>rows?.find(r=>r.id===sectionId(g))?.name||g
// A large saved column remains one list. Only quote and sort a bounded page
// at a time, as the quote endpoint accepts 48 securities per request.
export function quotePage(codes,scope,previous,target,requested){
  const size=144
  if(codes.length<=size)return null
  const pages=Math.ceil(codes.length/size),i=target?codes.indexOf(target):-1
  const wanted=requested||(scope===previous?.scope?previous.page:1)
  const page=i>=0?Math.floor(i/size)+1:Math.max(1,Math.min(wanted,pages))
  const start=(page-1)*size
  return {scope,page,pages,size,start,codes,visible:codes.slice(start,start+size)}
}
export function pageMenu(id,page,pages,label){
  const options=Object.fromEntries(Array.from({length:pages},(_,i)=>[i+1,(i+1)+' / '+pages]))
  return `<select class="stock-page-menu" id="${id}" aria-label="${label}" ${pages===1?'disabled':''}>${opts(options,String(page))}</select>`
}
export function sectionRoute(section){
  const id=section.id
  if(id==='index')return 'live/index/'+(section.codes?.[0]||'sh000001')+'/day'
  return id==='etf'?'etf':id==='industry'?'pool/industry':'live/list/'+id
}
function initialCodes(r,info){
  if(r.id==='my')return personal.codes.slice()
  if(r.codes)return r.codes.slice()
  if(r.id==='index')return (info.benchmarks||[]).map(i=>i.symbol)
  if(r.id==='hk')return []
  return (liveGroups(info.groups,info.hkStocks,true)[sectionGroup(r.id)]||[]).map(x=>x.code)
}
function ctrl(op,key,label,cls='',tip='',disabled=false){
  return `<button type="button" class="${cls}" data-edit="${op}" data-id="${esc(key)}" ${tip?'title="'+esc(tip)+'" aria-label="'+esc(tip)+'"':''} ${disabled?'disabled':''}>${label}</button>`
}
function arrows(key,i,n,name){
  return ctrl('up',key,icon('up',14),'iconbtn','上移'+name,!i)+ctrl('down',key,icon('down',14),'iconbtn','下移'+name,i===n-1)
}
const grip='<span aria-hidden="true" class="tab-grip">⠿</span>'

export async function editSections(current,go,seed=null){
  const {matchNames,loadMatchNames,starName,loadStarNames,memberDirectory,editWatch,useMemberOrder,watchPreferences,showAddedStocks}=await import('./live.js')
  const info=S.info,defaults=defaultSections(info)
  const direct=info.stockTree&&current?.startsWith('tree-')
  if(direct)current=current.slice(5)
  let rows=seed?.draft||sections(info),selected=rows.find(r=>r.id===current)||rows[0]
  const before=localStorage.getItem(sectionKey),revision=personal.revision
  const names=new Map([...Object.values(info.groups).flat(),...(info.hkStocks||[]),...(seed?.items||[])].map(r=>[r.code,r.name]))
  const indexMap=new Map((info.benchmarks||[]).map(i=>[i.symbol,i]))
  let watch=personal.codes.slice(),draft=seed?.items?.map(r=>r.code).filter(valid)||[]
  const reordered=new Set()
  const fromTree=new Set()
  let memberPage=0
  const memberSize=100
  const symbols=()=>selected.id==='my'?watch:initialCodes(selected,info)
  const canEdit=()=>!Object.hasOwn(shortcuts,selected.id)
  function setCodes(codes){
    if(selected.id==='my')watch=codes
    else selected.codes=codes
  }
  function moveMember(k,step){
    setCodes(moveItem(symbols(),k,step))
    memberPage=Math.max(0,Math.floor(symbols().indexOf(k)/memberSize))
    reordered.add(selected.id)
    list()
  }
  function create(label='新栏目',codes=[]){
    let name=label.slice(0,20),i=1
    while(rows.some(r=>r.name===name))name=label.slice(0,16)+' '+(++i)
    selected={id:'u'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),show:true,name,codes:[...new Set(codes)]}
    rows.splice(Math.max(1,rows.findLastIndex(r=>r.show)+1),0,selected)
  }
  if(seed)create(seed.name,draft)
  const created=seed&&selected
  drawer('编辑行情栏目',`<div class="section-edit">
    <aside><div class="section-toolbar"><b>显示与排序</b>${ctrl('new','',icon('plus',15)+'新建','link')}</div>
      <div id="tabRows"></div></aside><section id="tabContents"></section></div>
    <div class="drawer-foot"><div id="sectionTip" role="status">拖动或用箭头排序，保存后生效</div>
      <div>${ctrl('cancel','','取消','btn')}${ctrl('save','','保存并查看','btn primary')}</div></div>`)
  const box=$('#tabRows'),panel=$('#tabContents'),root=$('#drawer .section-edit')
  const tip=(s,error=false)=>{const el=$('#sectionTip');if(el){el.textContent=s;el.classList.toggle('warntext',error)}}
  function nav(){
    box.innerHTML=rows.map((r,i)=>`<div draggable="true" data-rank="${r.id}" class="section-row ${selected===r?'current':''}">
      ${grip}<input type="checkbox" data-show="${r.id}" aria-label="显示${esc(r.name)}" ${r.show?'checked':''}>
      ${ctrl('choose',r.id,esc(r.name||'未命名'),'tab-pick')}${arrows(r.id,i,rows.length,r.name)}</div>`).join('')
  }
  const titleFor=k=>indexMap.get(k)?.name||names.get(k)||starName(k)||info.library?.funds[k]?.[0]||k
  function list(){
    const codes=symbols(),host=$('#tabMembers',panel)
    if(!host)return
    memberPage=Math.min(memberPage,Math.max(0,Math.ceil(codes.length/memberSize)-1))
    const start=memberPage*memberSize
    $('#tabSize',panel).textContent=selected.id==='hk'&&!selected.codes?'全市场':codes.length+' 项'
    const pager=$('.tab-member-pages',panel)
    pager.hidden=codes.length<=memberSize
    pager.innerHTML=pager.hidden?'':ctrl('page','-1',icon('left',14),'iconbtn','上一页成员',!start)+
      pageMenu('memberPage',memberPage+1,Math.ceil(codes.length/memberSize),'跳转成员页码')+
      ctrl('page','1',icon('right',14),'iconbtn','下一页成员',start+memberSize>=codes.length)
    const old=host.scrollTop
    host.innerHTML=codes.slice(start,start+memberSize).map((k,i)=>{
      const name=titleFor(k)
      return `<div class="section-row" draggable="true" data-rank="${k}">${grip}
        <b>${esc(name)}</b><small>${esc(indexMap.has(k)?k.slice(2):k)}</small>
        ${arrows(k,start+i,codes.length,name)}${ctrl('remove',k,icon('minus',15),'iconbtn','移除'+name)}</div>`
    }).join('')||`<p class="section-hint">${selected.id==='hk'&&!selected.codes?'显示港股市场全表。加入港股后只显示所选名单，可随时恢复。':'用上方搜索添加成员'}</p>`
    host.scrollTop=old
  }
  function search(){
    const el=$('#sectionQuery',panel)
    if(!el)return
    const q=el.value.trim(),picked=new Set(symbols()),isIndex=selected.id==='index'
    const results=$('#sectionFound',panel)
    let items=[]
    if(q){
      items=isIndex?[...indexMap].filter(([k,x])=>(k+x.name+x.keywords).toLowerCase().includes(q.toLowerCase())).map(([code,x])=>({code,name:x.name})):
        matchNames(q).filter(r=>selected.id!=='hk'||hk(r.code))
    }
    results.hidden=!q
    results.innerHTML=items.slice(0,7).map(({code:k,name})=>{
      if(name!=='按代码查看')names.set(k,name)
      if(picked.has(k)&&picked.size>memberSize)
        return ctrl('locate',k,`<b>${esc(titleFor(k))}</b><small>${esc(k)}</small>定位成员`,'link')
      return ctrl('add',k,`<b>${esc(name)}</b><small>${esc(k)}</small>${picked.has(k)?'已加入':icon('plus',15)}`,'','',picked.has(k))
    }).join('')||'<p>未匹配，可输入完整代码</p>'
  }
  function bulk(){
    const row=selected,idx=row.id==='index',hkOnly=row.id==='hk'
    const lists=info.library?.baskets||{}
    const quick={memory:'cn980138',optics:'cs931723',pcb:'cn980115',equipment:'cs931743',
      compute:'cs930713',foundry:'csH30184','000001':'sh000001','000016':'sh000016'}
    const start=lists[quick[row.id]]?quick[row.id]:row.id==='my'||symbols().length&&symbols().every(k=>info.library.funds[k])?'etf':'watch'
    const sources=hkOnly?{hk:'港股名录',focus:'常看港股和自选'}:{...(row.id!=='my'?{watch:'我的自选'}:{}),etf:'ETF 库',cn:'沪深北股票',hk:'港股名录',...Object.fromEntries(
      [...indexMap].filter(([k])=>lists[k]).map(([k,x])=>[k,x.name+' · '+lists[k].size+' 只']))}
    const source=idx?'指数清单':
      `<select id="memberSource" aria-label="批量选股范围">${opts(sources,hkOnly?'hk':start)}</select>`
    panel.innerHTML=`<div class="section-toolbar"><b>${esc(row.name)} <small id="tabSize"></small></b>
      ${ctrl('back','','返回成员列表','link')}</div>
      <div class="pick-scope">${source}</div><div class="member-picker"></div>
      <small class="member-note">勾选加入，取消勾选移出。切换范围保留选择。保存后生效。</small>`
    const size=()=>{$('#tabSize',panel).textContent=symbols().length+' 项'}
    const host=$('.member-picker',panel),select=$('#memberSource',panel)
    let request=0
    async function load(){
      const id=++request,src=select?.value
      host.innerHTML=loading('正在读取名单…')
      let items,partial=false
      try{
        if(idx)items=[...indexMap].map(([code,i])=>({code,name:i.name}))
        else if(src==='hk'||src==='cn')({items,partial}=await memberDirectory(src))
        else if(src==='focus')items=[...new Set([...symbols(),...watch.filter(hk),...info.hkStocks.map(x=>x.code)])].map(code=>({code,name:titleFor(code)}))
        else if(src==='watch')items=watch.map(code=>({code,name:titleFor(code)}))
        else if(src==='etf'){
          const pool=new Set(['159516','588170','159995',...watch,...Object.keys(info.library.funds)])
          items=[...pool].filter(code=>info.library.funds[code]).map(code=>({code,name:info.library.funds[code][0]}))
        }else{
          const group=await api('constituents?code='+encodeURIComponent(src))
          items=Object.entries(group.members).map(([code,name])=>({code,name}))
        }
      }catch(e){
        if(id===request&&host.isConnected)host.textContent=e.message
        return
      }
      if(id!==request||!host.isConnected||row!==selected)return
      $('.member-note',panel).textContent=partial?'当前名录为缓存或部分数据，可返回用代码补充。':'勾选加入，取消勾选移出。切换范围保留选择。保存后生效。'
      for(const r of items)names.set(r.code,r.name)
      chooseMembers(host,items,symbols,next=>{setCodes(next);size()},idx)
    }
    if(select)select.onchange=load
    size();load()
  }
  async function openTree(){
    const dialog=$('#drawer')
    if($('.stocktree',dialog))return
    const host=document.createElement('div')
    host.className='stocktree'
    dialog.append(host)
    $('#drawerTitle',dialog).textContent='分类选股'
    const close=()=>{
      host.remove()
      if(direct){dialog.close();return}
      $('#drawerTitle',dialog).textContent='编辑行情栏目'
      $('[data-edit="tree"]',panel)?.focus()
    }
    const targets=rows.filter(r=>stockTab(r)&&r.id!=='hk').map(r=>({
      id:r.id,name:r.name,codes:r.id==='my'?watch:initialCodes(r,info)
    }))
    async function apply(id,label,codes,stocks){
      if(!host.isConnected||!dialog.open)return
      const prior=selected,priorRows=rows.slice(),priorWatch=watch
      const dest=rows.find(r=>r.id===id),snapshot=dest&&{...dest}
      if(id==='new')create(label,codes)
      else{selected=dest;selected.show=true;setCodes(codes)}
      fromTree.add(selected.id)
      for(const code of codes)if(stocks.has(code))names.set(code,stocks.get(code).name)
      if(!direct){
        close();draw()
        tip('已加入「'+selected.name+'」草稿，点击保存后生效')
        return
      }
      try{await save()}
      catch(error){
        fromTree.delete(selected.id)
        if(dest){delete dest.codes;Object.assign(dest,snapshot)}
        rows=priorRows;watch=priorWatch;selected=prior
        throw error
      }
    }
    try{
      const {mountTree}=await import('./stocktree.js')
      if(host.isConnected&&dialog.open)await mountTree(host,{info,targets,initial:selected.id,direct,apply,cancel:close})
    }catch(err){
      close()
      notify('分类目录暂不可用 · '+err.message)
    }
  }
  function draw(){
    memberPage=0
    nav()
    const r=selected,idx=r.id==='index'
    panel.innerHTML=`<div class="section-toolbar"><label>栏目名称 <input id="tabLabel" maxlength="20" value="${esc(r.name)}"></label>
      ${custom(r.id)?ctrl('delete','','删除栏目','link'):ctrl('restore','','恢复默认','link')}</div>
      ${seed&&r===created?`<label class="to-tab">${draft.length} 只证券加入
      <select id="appendTo"><option value="">新栏目</option>${rows.filter(o=>o!==r&&stockTab(o)&&o.id!=='hk').map(o=>'<option value="'+o.id+'">'+esc(o.name)+'</option>').join('')}</select></label>`:''}
      ${canEdit()?`<div class="section-toolbar"><b>${idx?'指数列表':'栏目成员'} <small id="tabSize"></small></b>
        <div class="tab-links">${info.stockTree&&!idx&&r.id!=='hk'?ctrl('tree','',icon('layers',14)+'分类选股','link'):''}
        ${ctrl('browse','',idx?'批量选择':'批量选股','link')}
        ${r.id!=='my'?ctrl('clear','','清空','link'):''}</div></div>
        <div class="member-query"><label class="search">${icon('search',16)}<input id="sectionQuery" type="search" autocomplete="off" placeholder="${idx?'搜索指数名称或代码':r.id==='hk'?'港股名称或代码':'股票、ETF 名称或代码'}" aria-label="搜索添加栏目成员"></label>
        <div id="sectionFound" hidden></div></div><div id="tabMembers"></div>
        <small class="tab-member-pages" hidden></small>
        <small class="member-note">${r.id==='my'?'同步修改我的自选，移除后也会退出相应自选分组。':idx?'编辑左侧指数列表。顶部指数条和星标保持独立。':'只调整本栏目，不改变我的自选或回测样本。'}</small>`:
        '<p class="section-hint">这是独立目录的快捷入口。可在目录内筛选并保存为行情栏目。</p>'}`
    if(!canEdit())return
    list()
    const el=$('#sectionQuery',panel)
    if(!idx)loadStarNames(symbols().filter(k=>!names.has(k)))?.then(()=>{
      if(el.isConnected)list()
    }).catch(()=>{})
    el.oninput=()=>{
      search()
      if(!idx&&el.value.trim()&&!/^\d+$/.test(el.value.trim())){
        Promise.resolve(loadMatchNames(el.value)).then(()=>{if(el.isConnected)search()}).catch(()=>{})
      }
    }
    el.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing){e.preventDefault();$('#sectionFound:not([hidden]) button:not(:disabled)',panel)?.click()}
    }
    bindOrder($('#tabMembers',panel),moveMember)
  }
  function moveTab(k,step){
    const next=moveItem(rows,rows.find(r=>r.id===k),step)
    rows=next;nav()
  }
  bindOrder(box,moveTab)
  root.oninput=e=>{
    const el=e.target
    if(el.id==='memberPage'){
      memberPage=Number(el.value)-1;list()
      $('#tabMembers',panel).scrollTop=0
    }
    if(el.id==='tabLabel'){selected.name=el.value;nav()}
    if(el.dataset.show)rows.find(r=>r.id===el.dataset.show).show=el.checked
    if(el.id==='appendTo'&&el.value){
      const target=rows.find(r=>r.id===el.value)
      const add=symbols()
      rows=rows.filter(r=>r!==created)
      selected=target;target.show=true
      setCodes([...new Set([...symbols(),...add])]);draw()
      tip('已合并到「'+target.name+'」，点击保存后生效')
    }
  }
  async function save(){
    if(before!==localStorage.getItem(sectionKey))throw Error('其他页面已修改栏目，请重新打开')
    for(const row of rows)row.name=row.name.trim()
    validateSections(rows,info)
    if(!watch.length)throw Error('我的自选需至少保留一只证券')
    const changed=JSON.stringify(watch)!==JSON.stringify(original)
    if(changed&&personal.revision!==revision)throw Error('自选已更新，请重新打开')
    const raw=JSON.stringify(rows)
    if(!remember(sectionKey,raw))throw Error('无法保存，请检查浏览器空间')
    try{
      if(changed){
        const kept=new Set(watch)
        const folders=personal.folders.map(g=>({...g,codes:g.codes.filter(k=>kept.has(k))}))
        await editWatch('folders',{revision,codes:watch,folders})
      }
    }catch(err){
      if(localStorage.getItem(sectionKey)===raw){
        if(before===null)localStorage.removeItem(sectionKey)
        else localStorage.setItem(sectionKey,before)
      }
      throw err
    }
    if(!root.isConnected)return
    const target=selected.show?selected:rows.find(r=>r.show&&stockTab(r))
    if(fromTree.size){
      S.assetNames??=new Map()
      for(const [code,name] of names)S.assetNames.set(code,name)
      if(fromTree.has(target.id))showAddedStocks()
    }
    let note='已保存栏目和顺序'
    if(stockTab(target)){
      remember('gl.group',sectionGroup(target.id))
      const kept=target.id==='my'?watch:target.codes||[]
      const market=watchPreferences().grid.market
      if(kept.some(hk)&&kept.some(k=>!hk(k))){
        if(market==='cn')note='已保存 · 勾选「显示港股」可查看全部成员'
        if(market==='hk')note='已保存 · 关闭「只看港股」可查看全部成员'
      }
      if(reordered.has(target.id))useMemberOrder()
    }
    if(target.id==='index')S.revealIndexList=true
    $('#drawer').close()
    notify(note)
    go(sectionRoute(target))
  }
  const original=personal.codes.slice()
  const handle=async e=>{
    const b=e.target.closest('[data-edit]')
    if(!b||b.disabled)return
    const {edit:op,id}=b.dataset
    if(op==='cancel'){$('#drawer').close();return}
    if(op==='save'){
      b.disabled=true
      try{await save()}catch(err){tip(err.message,true)}finally{b.disabled=false}
      return
    }
    if(op==='browse'){bulk();return}
    if(op==='tree'){await openTree();return}
    if(op==='page'){
      memberPage+=Number(id);list()
      $('#tabMembers',panel).scrollTop=0
      return
    }
    if(op==='locate'){
      memberPage=Math.floor(symbols().indexOf(id)/memberSize)
      $('#sectionQuery',panel).value='';search();list()
      const moved=$('[data-rank="'+id+'"]',$('#tabMembers',panel))
      moved?.scrollIntoView({block:'center'})
      if(moved){moved.tabIndex=-1;moved.focus({preventScroll:true})}
      return
    }
    if(op==='back'){draw();return}
    if(op==='new'){
      create();draw();$('#tabLabel').select()
      $('[data-rank="'+selected.id+'"]',box)?.scrollIntoView({block:'nearest'})
    }else if(op==='choose'){selected=rows.find(r=>r.id===id);draw()}
    else if(op==='restore'){
      Object.assign(selected,defaults.find(r=>r.id===selected.id))
      delete selected.codes
      reordered.delete(selected.id)
      if(selected.id==='my')watch=original.slice()
      draw()
    }
    else if(op==='delete'){
      rows=rows.filter(r=>r!==selected);selected=rows[0];draw();tip('保存后删除该自建栏目，可取消以放弃改动')
    }else if(op==='clear'){setCodes([]);list();search()}
    else if(op==='up'||op==='down'){
      const step=op==='up'?-1:1
      const host=box.contains(b)?box:$('#tabMembers')
      if(host===box)moveTab(id,step)
      else moveMember(id,step)
      const moved=$('[data-rank="'+id+'"]',host)
      moved?.scrollIntoView({block:'nearest'})
      $('[data-edit="'+op+'"]',moved)?.focus({preventScroll:true})
    }else if(op==='remove'){setCodes(symbols().filter(k=>k!==id));list();search()}
    else if(op==='add'){
      setCodes([...new Set([...symbols(),id])])
      memberPage=Math.floor((symbols().length-1)/memberSize)
      list()
      const el=$('#sectionQuery',panel)
      el.value='';el.focus();search()
      const host=$('#tabMembers',panel);host.scrollTop=host.scrollHeight
    }
  }
  root.onclick=handle
  $('#drawer .drawer-foot').onclick=handle
  if(direct)return openTree()
  draw()
  if(seed)$('#tabLabel').select()
}

// Keep business tabs independent from the watchlist and the full-market views.
export function assignMember(row,code,include,info){
  if(!row||!valid(code)||!stockTab(row)||row.id==='my'||row.id==='hk'&&(!hk(code)||!row.codes))return
  const prior=initialCodes(row,info)
  if(prior.includes(code)===include)return
  row.codes=include?[...prior,code]:prior.filter(k=>k!==code)
}
export function chooseSections(code,name,go){
  if(!valid(code))return
  const info=S.info,before=localStorage.getItem(sectionKey),rows=sections(info)
  const targets=rows.filter(r=>stockTab(r)&&r.id!=='my'&&(r.id!=='hk'||r.codes&&hk(code)))
  const starting=new Map(targets.map(r=>[r.id,initialCodes(r,info).includes(code)]))
  drawer('所属行情栏目',`<div id="chooseSections" class="drawer-body">
    <p class="inv-note">一只证券可以放在多个栏目。勾选加入，取消勾选移出。自选和星标保持原样。</p>
    <div class="member-options">${targets.map(r=>`<label><input type="checkbox" value="${r.id}" ${starting.get(r.id)?'checked':''}>
    <span>${esc(r.name)}</span><small>${r.show?'':'已隐藏'}</small></label>`).join('')}</div>
    <p role="alert" id="memberError" class="warntext"></p></div>
    <div class="drawer-foot">${ctrl('createMember','',icon('plus',15)+'新建栏目','link')}
    <div>${ctrl('cancel','','取消','btn')}${ctrl('apply','','保存','btn primary')}</div></div>`,esc(name)+(name===code?'':' · '+code))
  const box=$('#chooseSections')
  function read(){
    if(before!==localStorage.getItem(sectionKey))throw Error('其他页面已修改栏目，请重新打开')
    for(const el of $$('input',box))assignMember(targets.find(r=>r.id===el.value),code,el.checked,info)
    return validateSections(rows,info)
  }
  $('#drawer .drawer-foot').onclick=e=>{
    const op=e.target.closest('button')?.dataset.edit
    if(!op)return
    if(op==='cancel'){$('#drawer').close();return}
    try{
      const draft=read()
      if(op==='createMember')return editSections('my',go,{items:[{code,name}],name:'新栏目',draft}).catch(e=>notify(e.message))
      if(!remember(sectionKey,JSON.stringify(draft)))throw Error('浏览器未能保存栏目')
      $('#drawer').close()
      go(location.hash.slice(1))
      notify('已更新所属栏目')
    }catch(err){$('#memberError').textContent=err.message}
  }
}

// Paginate the selection list only. The actual selection can span sources and pages.
export function chooseMembers(host,items,selected,update,index=false){
  const available=k=>index||valid(k)
  const size=40
  let page=0,matches=items
  host.innerHTML=`<label class="search">${icon('search',15)}<input type="search" aria-label="筛选候选证券" placeholder="筛选名称或代码"></label>
    <div class="pick-tools"><label><input type="checkbox" data-pick-all>本页全选</label><small></small>
      <button type="button" data-step="-1" class="iconbtn" aria-label="上一页">${icon('left',14)}</button>
      <span></span><button type="button" data-step="1" class="iconbtn" aria-label="下一页">${icon('right',14)}</button></div>
    <div class="pick-list"></div>`
  const box=$('.pick-list',host),all=$('[data-pick-all]',host),query=$('input[type=search]',host)
  const current=()=>matches.slice(page*size,(page+1)*size)
  function marks(){
    const ids=new Set(selected()),pageItems=current().filter(r=>available(r.code))
    const count=pageItems.filter(r=>ids.has(r.code)).length
    all.disabled=!pageItems.length
    all.checked=!!count&&count===pageItems.length
    all.indeterminate=!!count&&!all.checked
    for(const el of $$('[data-pick-code]',box))el.checked=ids.has(el.dataset.pickCode)
  }
  function show(){
    const n=Math.max(1,Math.ceil(matches.length/size))
    $('.pick-tools small',host).textContent=matches.length+' 项'
    $('.pick-tools span',host).textContent=(page+1)+' / '+n
    $('[data-step="-1"]',host).disabled=!page
    $('[data-step="1"]',host).disabled=page+1>=n
    box.innerHTML=current().map(({code:k,name})=>
      `<label><input type="checkbox" data-pick-code="${esc(k)}" ${available(k)?'':'disabled'}>
        <b>${esc(name)}</b><small>${index?esc(k.slice(2)):esc(k)}${available(k)?'':' · 仅名单'}</small></label>`).join('')||
      '<p class="section-hint">未匹配到证券</p>'
    box.scrollTop=0;marks()
  }
  query.oninput=()=>{
    const text=query.value.normalize('NFKC').trim().toLowerCase()
    matches=items.filter(r=>(r.code+' '+r.name).toLowerCase().includes(text))
    page=0;show()
  }
  for(const b of $$('[data-step]',host))b.onclick=()=>{page+=Number(b.dataset.step);show()}
  host.onchange=e=>{
    const b=e.target
    if(b!==all&&!b.dataset.pickCode)return
    const next=new Set(selected())
    for(const {code} of current())if((b===all||code===b.dataset.pickCode)&&available(code)){
      if(b.checked)next.add(code);else next.delete(code)
    }
    update([...next]);marks()
  }
  show()
}
