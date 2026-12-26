import {Client} from './client.js'
import {listState} from './watch.js'

// The bridge only accepts tab state, HTTPS reference links and explicit user exports.
// It has no generic native fetch, filesystem access or code execution method.
const client=globalThis.GuanlanMobile=new Client()
const host=globalThis.GuanlanHost
const $=s=>document.querySelector(s)
const tabs=['live','pool','strategies','test']
const root=document.documentElement
if(!localStorage.getItem('gl.theme')&&matchMedia('(prefers-color-scheme: dark)').matches)root.classList.add('dark')

if(host){
  if(typeof host.watch==='function'){
    client.watch=(...args)=>host.watch(listState(...args))
    window.glWatch=async(action,value)=>{
      const api=await import('../../web/live.js')
      if(document.body.dataset.page!=='live')return
      if(action==='delay')api.liveChange('delay',value)
      if(['group','watchSort','selectTicker','refresh','groupInfo'].includes(action))api.liveAction(action,value)
      if(['more','theme'].includes(action))$('#tools [data-a="'+action+'"]')?.click()
    }
  }
  client.save=(name,body)=>{
    if(body.length>3*1024*1024)throw Error('文件太大，请缩短回测区间')
    host.save(name,body)
  }
  const update=()=>{
    const blocked=!!$('dialog[open],.panel.expanded')
    const page=document.body.dataset.page||'live'
    host.state(page,root.classList.contains('dark'),blocked)
    if(!root.classList.contains('device-tabs'))root.classList.add('device-tabs')
  }
  const observer=new MutationObserver(update)
  observer.observe(document.body,{attributes:true,attributeFilter:['data-page']})
  observer.observe(root,{attributes:true,attributeFilter:['class']})
  observer.observe($('#drawer'),{attributes:true,attributeFilter:['open']})
  const observeChart=new MutationObserver(list=>{
    if(list.some(x=>x.target.matches('.panel.middle,.panel.expanded')||x.oldValue?.split(' ').includes('expanded')))update()
  })
  observeChart.observe($('#main'),{attributes:true,subtree:true,attributeFilter:['class'],attributeOldValue:true})
  window.addEventListener('hashchange',update)
  document.addEventListener('click',event=>{
    const link=event.target.closest('a[target="_blank"]')
    if(!link)return
    event.preventDefault()
    if(event.isTrusted&&/^https:\/\//.test(link.href))host.openLink(link.href)
  })
  window.glNavigate=k=>{
    if(tabs.includes(k))$('#nav button[data-v="'+k+'"]')?.click()
  }
  window.glBack=()=>{
    if($('#drawer').open){$('#drawer').close();return true}
    const panel=$('.panel.expanded .chart-expand')
    if(panel){panel.click();return true}
    if(document.body.dataset.page==='live'&&$('#main.show-security')){
      $('[data-a="watchHome"]')?.click()
      return true
    }
    if(document.body.dataset.page!=='live'){window.glNavigate('live');return true}
    return false
  }
  update()
}
let idle
document.addEventListener('visibilitychange',()=>{
  clearTimeout(idle)
  if(document.hidden)idle=setTimeout(()=>client.engine.reset(),30000)
})
window.addEventListener('online',()=>$('#refresh')?.click())
import('../../web/app.js').catch(()=>{
  $('#main').textContent='无法载入研究台，请检查系统 Web 组件或重新安装。'
})
