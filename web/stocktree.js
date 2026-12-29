import {api,esc,icon,loading,opts,date} from './ui.js'
import {pageMenu} from './sections.js'

const norm=x=>String(x).normalize('NFKC').replace(/\s/g,'').toLowerCase()
const board=k=>k.startsWith('920')?'北交所':k[0]==='6'?k.startsWith('68')?'科创板':'沪市主板':
  k[0]==='3'?'创业板':'深市主板'
const counted=n=>n.toLocaleString('zh-CN')
const unique=items=>[...new Set(items)]

// A stock is a single selection, however many industry, region or index paths
// lead to it. Every branch stores its own deduplicated descendants.
export function buildTree(data,info={}){
  const stocks=new Map(data.stocks.map(([code,name,sector,area])=>[code,
    {code,name,sector:sector||'暂未分类',area,board:board(code),search:norm(name+' '+code)}]))
  const codes=[...stocks.keys()],nodes=new Map()
  function add(id,name,children=[],values=[],note=''){
    const members=children.length?unique(children.flatMap(c=>c.codes)):unique(values.filter(k=>stocks.has(k)))
    if(!members.length)return null
    const node={id,name,children,codes:members,note}
    nodes.set(id,node)
    return node
  }
  function by(key){
    const map=new Map()
    for(const s of stocks.values()){
      if(!map.has(s[key]))map.set(s[key],[])
      map.get(s[key]).push(s.code)
    }
    return map
  }
  const boards=by('board'),areas=by('area'),sectors=by('sector')
  const listing=name=>add('board-'+name,name,[],boards.get(name))
  const market=add('market','市场板块',[
    add('sh','上交所',['沪市主板','科创板'].map(listing).filter(Boolean)),
    add('sz','深交所',['深市主板','创业板'].map(listing).filter(Boolean)),
    listing('北交所')
  ].filter(Boolean))
  const industries=[]
  for(const [name,labels] of Object.entries(data.sectors)){
    const children=[]
    for(const label of labels){
      if(!sectors.has(label))continue
      const leaf=add('sector-'+label,label,[],sectors.get(label))
      sectors.delete(label)
      children.push(leaf)
    }
    if(children.length)industries.push(children.length===1&&children[0].name===name?
      children[0]:add('industry-'+name,name,children))
  }
  if(sectors.size)industries.push(add('other','其他行业',[...sectors].map(([name,values])=>add('sector-'+name,name,[],values))))
  const industry=add('industry','行业分类',industries,[],'按细分行业归纳')
  const area=add('area','注册地区',[...areas].filter(([region])=>region)
    .sort((a,b)=>b[1].length-a[1].length).map(([region,values])=>add('area-'+region,region,[],values)),
    [],'沪深交易所名录 · '+date(data.regionDate))
  const groups=new Map()
  for(const item of info.benchmarks||[]){
    const list=data.baskets?.[item.symbol]
    if(!list)continue
    const leaf=add('index-'+item.symbol,item.name,[],list.codes,'指数成分中的 A 股 · '+date(list.date))
    if(!leaf)continue
    leaf.alias=norm(item.symbol+' '+(item.keywords||''))
    if(!groups.has(item.group))groups.set(item.group,[])
    groups.get(item.group).push(leaf)
  }
  const index=add('index','指数成分',[...groups].map(([name,items])=>add('indices-'+name,name,items)))
  const topics=Object.entries(info.groups||{}).filter(([,rows])=>!rows[0]?.weight)
    .map(([name,rows])=>add('theme-'+name,name,[],rows.map(r=>r.code),'按业务环节预选 · 仅列 A 股')).filter(Boolean)
  const theme=add('theme','产业主题',topics)
  // Sorting applies to the preview only. Stored members always retain their order.
  for(const node of nodes.values())node.codes.sort()
  const root=add('all','全部 A 股',[market,industry,area,index,theme].filter(Boolean))
  root.codes=codes.slice().sort()
  return {root,nodes,stocks}
}

export function searchTree({nodes,stocks},text){
  const q=norm(text)
  if(!q)return null
  // Six-digit stock and index identifiers overlap. A bare A-share code always
  // means that exact stock (000001 is 平安银行, not every 上证指数 member).
  if(stocks.has(q))return {hits:new Set([q]),found:new Set()}
  const hits=new Set()
  for(const stock of stocks.values())if(stock.search.includes(q))hits.add(stock.code)
  const found=new Set()
  for(const node of nodes.values()){
    if(!norm(node.name).includes(q)&&(/^\d+$/.test(q)||!node.alias?.includes(q)))continue
    found.add(node.id)
    for(const k of node.codes)hits.add(k)
  }
  return {hits,found}
}

export function checkState(selected,codes){
  let n=0
  for(const k of codes)if(selected.has(k))n++
  return {checked:n>0&&n===codes.length,indeterminate:n>0&&n<codes.length}
}

export function toggleCodes(selected,codes,checked){
  for(const k of codes)checked?selected.add(k):selected.delete(k)
}

export function mergeSelection(existing,selected){
  const seen=new Set(existing)
  const added=[...selected].filter(k=>!seen.has(k))
  return {codes:[...seen,...added],added:added.length,overlap:selected.size-added.length}
}

const pageSize=48
const mark=(id,label)=>`<input type="checkbox" data-branch="${esc(id)}" aria-label="选择${esc(label)}">`
function applyMark(el,selection,codes){
  const state=checkState(selection,codes)
  el.checked=state.checked
  el.indeterminate=state.indeterminate
}

// The editor owns the draft and persistence. The picker only submits a merged
// copy on confirmation. Closing/back and asynchronous failures are side-effect free.
export async function mountTree(host,options){
  const {info,targets,initial,direct,apply,cancel}=options
  let tree,data
  host.innerHTML=loading('正在读取沪深北分类…')
  try{
    data=await api('stock-tree')
    if(!host.isConnected)return
    tree=buildTree(data,info)
  }catch(e){
    if(!host.isConnected)return
    host.innerHTML=`<div class="gl-tree-failure"><h3>暂时无法读取分类</h3><p>${esc(e.message)}</p>
      <button type="button" class="btn">返回</button> <button type="button" class="btn primary">重试</button></div>`
    host.querySelector('.btn').onclick=cancel
    host.querySelector('.primary').onclick=()=>mountTree(host,options)
    return
  }
  const {nodes,root,stocks}=tree
  const expanded=new Set(['all','market'])
  const selected=new Set()
  const labels=Object.fromEntries(targets.map(t=>[t.id,t.name]))
  const where=targets.some(t=>t.id===initial)?initial:'my'
  host.innerHTML=`<div class="gl-tree-toolbar">
    <label class="search">${icon('search',17)}<input type="search" id="stockTreeSearch" autocomplete="off"
      aria-label="搜索全部分类或股票" placeholder="搜行业、地区、指数、股票名称或代码"></label>
    <button type="button" class="gl-tree-filter" aria-pressed="false">${icon('check',15)}已选 <b>0</b></button>
    <button type="button" class="link gl-tree-clear" disabled>清空</button>
  </div>
  <div class="gl-tree-main">
    <aside><div class="gl-tree-title"><strong>分类目录</strong><small>勾选上级含全部下级</small></div>
      <div class="gl-tree-nav" aria-label="分类目录"></div>
      <div class="gl-tree-source" title="沪深交易所及东方财富收盘名单，行业大类由观澜归纳。地区仅覆盖沪深。">
      ${icon('database',13)} 名单 · ${date(data.date)}</div></aside>
    <section><div class="gl-tree-title gl-tree-current"></div>
      <div class="gl-tree-columns"><label>${mark('view','当前范围')}股票名称</label><span>市场</span><span>细分行业</span><span>注册地</span></div>
      <div class="gl-tree-stocks" aria-label="股票列表"></div>
      <div class="gl-tree-page"></div></section>
  </div>
  <div class="gl-tree-destination">
    <label>加入到<select id="stockTreeTarget">${opts({my:labels.my,new:'＋ 新建栏目',...labels},where)}</select></label>
    <input id="stockTreeName" type="text" placeholder="请输入新栏目名称" autocomplete="off" maxlength="20" aria-label="新栏目名称" hidden>
    <small class="gl-tree-result" role="status"></small>
  </div>
  <div class="drawer-foot"><div class="gl-tree-note"></div>
    <div><button type="button" class="btn gl-tree-back">${direct?'取消':'返回编辑'}</button>
    <button type="button" class="btn primary gl-tree-apply" disabled>${direct?'加入并查看':'加入栏目'}</button></div></div>`
  const get=q=>host.querySelector(q)
  const nav=get('.gl-tree-nav'),list=get('.gl-tree-stocks'),target=get('#stockTreeTarget'),input=get('#stockTreeName')
  const search=get('#stockTreeSearch'),filter=get('.gl-tree-filter'),save=get('.gl-tree-apply'),clear=get('.gl-tree-clear')
  const note=get('.gl-tree-note'),back=get('.gl-tree-back'),checkAll=get('[data-branch="view"]')
  let active=root,query=null,preview=[],review=false,page=0,busy=false,customName=false
  const scope=node=>query?node.codes.filter(k=>query.hits.has(k)):node.codes
  const base=()=>targets.find(t=>t.id===target.value)?.codes||[]
  const chosen=()=>mergeSelection(base(),selected)
  function navRows(){
    const old=nav.scrollTop
    function row(node,level){
      const count=scope(node).length
      if(!count&&node!==root)return ''
      const open=expanded.has(node.id)
      const children=node.children.length>0
      return `<div class="gl-tree-branch${active===node&&!review?' active':''}${query?.found.has(node.id)?' matched':''}" style="--level:${level}" data-node="${esc(node.id)}">
        ${children?`<button type="button" data-expand aria-label="${open?'收起':'展开'}${esc(node.name)}" aria-expanded="${open}">${icon(open?'down':'right',14)}</button>`:'<i></i>'}
        ${mark(node.id,node.name)}
        <button type="button" class="gl-tree-name" title="${esc(node.name)}" ${active===node&&!review?'aria-current="true"':''}>
          <span>${esc(node.name)}</span><small>${counted(count)}</small></button></div>`+
        (children&&open?node.children.map(child=>row(child,level+1)).join(''):'')
    }
    nav.innerHTML=row(root,0)
    nav.scrollTop=old
  }
  function previewRows(){
    preview=review?[...selected].filter(k=>!query||query.hits.has(k)):scope(active)
    const pages=Math.max(1,Math.ceil(preview.length/pageSize))
    page=Math.min(page,pages-1)
    const start=page*pageSize,chunk=preview.slice(start,start+pageSize)
    const subtitle=query?'勾选范围仅含搜索结果':review?'已按代码去重':active.note||''
    get('.gl-tree-current').innerHTML=`<strong>${review?'本次已选':esc(active.name)} <b>${counted(preview.length)} 只</b></strong>
      <small>${esc(subtitle)}</small>`
    const prior=new Set(base())
    list.innerHTML=chunk.map(k=>{
      const s=stocks.get(k)
      return `<label class="gl-tree-stock"><span><input type="checkbox" data-stock="${k}" aria-label="${esc(s.name+' '+k)}">
        <span><strong>${esc(s.name)}</strong><small>${k}${prior.has(k)?' · 已有':''}</small></span></span>
        <span>${s.board}</span><span>${esc(s.sector)}</span><span>${esc(s.area||'—')}</span></label>`
    }).join('')||`<div class="gl-tree-empty">${icon('search',23)}${query?'没有匹配的股票':'暂无已选股票'}
      <button type="button" class="link">${query?'清除搜索':'浏览全部'}</button></div>`
    list.scrollTop=0
    get('.gl-tree-page').innerHTML=`<span>${preview.length?'第 '+counted(start+1)+' – '+counted(start+chunk.length)+' 只':'共 0 只'}</span>
      <div><button type="button" class="iconbtn" aria-label="上一页" data-turn="-1" ${page?'':'disabled'}>${icon('left',15)}</button>
      ${pageMenu('stockTreePage',page+1,pages,'跳转股票预览页码')}
      <button type="button" class="iconbtn" aria-label="下一页" data-turn="1" ${page+1<pages?'':'disabled'}>${icon('right',15)}</button></div>`
  }
  function summary(){
    const isNew=target.value==='new',merged=chosen()
    input.hidden=!isNew
    if(isNew&&!customName){
      const suggestion=selected.size===1?stocks.get(selected.values().next().value).name:
        selected.size===root.codes.length?root.name:active!==root?active.name:''
      input.value=suggestion.slice(0,20)
    }
    const duplicate=isNew&&targets.some(t=>norm(t.name)===norm(input.value))
    get('.gl-tree-result').innerHTML=selected.size?
      (merged.overlap?'重复 '+counted(merged.overlap)+' 只 · ':'')+
      `<b>新增 ${counted(merged.added)} 只</b>`+(isNew?'':' · 合计 '+counted(merged.codes.length)+' 只'):
      '保留原有成员和顺序'
    note.classList.toggle('warntext',duplicate)
    note.textContent=duplicate?'栏目名已存在，请更换名称或选择已有栏目':
      !selected.size?'点分类名预览，勾选后可逐只调整':!merged.added?'已选股票均在目标中':
      isNew&&!input.value.trim()?'请填写栏目名称':
      direct?'按当前名单加入，保留原成员和顺序':'回到编辑后，点击「保存并查看」生效'
    save.disabled=busy||!merged.added||duplicate||(isNew&&!input.value.trim())
  }
  function marks(){
    for(const el of nav.querySelectorAll('[data-branch]'))applyMark(el,selected,scope(nodes.get(el.dataset.branch)))
    for(const el of list.querySelectorAll('[data-stock]'))el.checked=selected.has(el.dataset.stock)
    applyMark(checkAll,selected,preview)
    checkAll.disabled=!preview.length
    filter.querySelector('b').textContent=counted(selected.size)
    filter.setAttribute('aria-pressed',String(review))
    clear.disabled=!selected.size
    summary()
  }
  function render(){
    navRows()
    previewRows()
    marks()
  }
  function choose(node){
    active=node
    review=false
    page=0
    if(node.children.length)expanded.add(node.id)
  }
  nav.onclick=e=>{
    const el=e.target.closest('button')
    if(!el)return
    const node=nodes.get(el.closest('[data-node]').dataset.node)
    if(el.hasAttribute('data-expand')){
      expanded.has(node.id)?expanded.delete(node.id):expanded.add(node.id)
      navRows();marks()
    }else{choose(node);render()}
    const current=Array.from(nav.querySelectorAll('[data-node]')).find(r=>r.dataset.node===node.id)
    current?.querySelector(el.hasAttribute('data-expand')?'[data-expand]':'.gl-tree-name')?.focus({preventScroll:true})
  }
  host.onchange=e=>{
    const el=e.target
    if(el.id==='stockTreePage'){page=Number(el.value)-1;previewRows();marks();return}
    if(el===target){previewRows();marks();return}
    if(el.dataset.stock)toggleCodes(selected,[el.dataset.stock],el.checked)
    else if(el===checkAll)toggleCodes(selected,preview,el.checked)
    else if(el.dataset.branch){
      const node=nodes.get(el.dataset.branch)
      toggleCodes(selected,scope(node),el.checked)
      choose(node);render()
      Array.from(nav.querySelectorAll('[data-branch]')).find(r=>r.dataset.branch===node.id)?.focus({preventScroll:true})
      return
    }else return
    if(review){
      const y=list.scrollTop
      previewRows()
      list.scrollTop=y
    }
    marks()
  }
  get('.gl-tree-page').onclick=e=>{
    const button=e.target.closest('[data-turn]')
    if(!button||button.disabled)return
    page+=Number(button.dataset.turn)
    previewRows();marks()
  }
  function find(){
    query=searchTree(tree,search.value)
    const match=query?.found.size===1?nodes.get([...query.found][0]):null
    active=match&&match.codes.length===query.hits.size?match:root
    if(!review&&query?.found.size){
      function reveal(node){
        const below=node.children.map(reveal).some(Boolean)
        if(below)expanded.add(node.id)
        return below||query.found.has(node.id)
      }
      reveal(root)
    }
    page=0
    render()
    nav.scrollTop=0
    nav.querySelector('.matched')?.scrollIntoView({block:'nearest'})
  }
  search.oninput=find
  list.onclick=e=>{
    if(!e.target.closest('.gl-tree-empty button'))return
    if(query){search.value='';find()}
    else{choose(root);render()}
  }
  input.oninput=()=>{customName=true;summary()}
  filter.onclick=()=>{review=!review;page=0;render()}
  clear.onclick=()=>{selected.clear();review=false;render()}
  back.onclick=cancel
  save.onclick=async()=>{
    if(busy||save.disabled)return
    busy=save.disabled=back.disabled=true
    try{
      await apply(target.value,input.value.trim(),chosen().codes,stocks)
    }catch(e){
      busy=back.disabled=false
      summary()
      note.classList.add('warntext')
      note.textContent=e.message
    }
  }
  render()
  search.focus()
}
