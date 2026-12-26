import {dot,grid,dash,line,txt,path,clamp} from './plots.js'
import {inks,paneNames,panesFor,barColor,strategyPane} from './technicals.js'
import {button,esc,icon,opts,num,cash,signed} from './ui.js'

const definitions={
  volume:{title:'成交量 · 手',bars:'v'},amount:{title:'成交额 · 元',bars:'a'},
  macd:{title:'MACD (12, 26, 9)',bars:'macd',lines:[['dif','DIF'],['dea','DEA']],symmetric:true},
  kdj:{title:'KDJ (9, 3, 3)',lines:[['k','K'],['dLine','D'],['j','J']],zones:[20,80],base:[0,100]},
  rsi:{title:'RSI (14)',lines:[['rsi','RSI']],zones:[30,70],base:[0,100]},
  cci:{title:'CCI (20)',lines:[['cci','CCI']],zones:[-100,100],base:[-100,100]},
  obv:{title:'OBV (20)',lines:[['obv','OBV'],['obvMean','MA20']]},
  dmi:{title:'DMI (14)',lines:[['pdi','+DI'],['mdi','−DI'],['adx','ADX']],zones:[25],base:[0,30]},
  aroon:{title:'Aroon (25)',lines:[['aroonUp','上'],['aroonDown','下']],zones:[30,70],base:[0,100]},
  roc:{title:'ROC (20)',lines:[['roc','ROC']],zones:[0,3]},
  trix:{title:'TRIX (15, 9)',lines:[['trix','TRIX'],['trixSignal','信号']],zones:[0]},
  mfi:{title:'MFI (14)',lines:[['mfi','MFI']],zones:[20,80],base:[0,100]},
  cmf:{title:'CMF (20)',lines:[['cmf','CMF']],zones:[-.05,.05]},
  force:{title:'劲道指数 (2, 13)',lines:[['force2','快线'],['force13','慢线']],zones:[0]},
  emv:{title:'EMV (14)',lines:[['emv','EMV']],zones:[0]},
  connors:{title:'RSI (2)',lines:[['rsi2','RSI2']],zones:[5],base:[0,100]},
  mom63:{title:'季度动量 (63)',lines:[['mom63','63 日']],zones:[0]},
  multi:{title:'多周期动量',lines:[['mom21','21 日'],['mom63','63 日'],['mom126','126 日']],zones:[0]},
  tsi:{title:'TSI (25, 13)',lines:[['tsi','TSI']],zones:[0]},
  kst:{title:'KST (9)',lines:[['kst','KST'],['kstSignal','信号']],zones:[0]},
  williams:{title:'威廉 %R (14)',lines:[['williams','%R']],zones:[-80,-20],base:[-100,0]},
  stochrsi:{title:'随机 RSI (14, 14)',lines:[['stochrsi','StochRSI']],zones:[20,80],base:[0,100]},
  bias:{title:'乖离率 (6)',lines:[['bias','BIAS']],zones:[-6,0]},
  streak:{title:'连跌天数',lines:[['downCount','连跌']],zones:[3],base:[0,3]},
  atr:{title:'ATR (14)',lines:[['atr','ATR']],base:[0]},
  activity:{title:'活跃度估算',bars:'activity'},
  flow:{title:'方向估计',bars:'flow',symmetric:true}
}
export const modelLines=k=>definitions[strategyPane(k)]?.lines||[]
export function alignModelPane(rows,adjusted,model){
  const pane=strategyPane(model)
  if(!pane)return
  const {bars,lines}=definitions[pane]
  const fields=lines.map(([key])=>key)
  if(bars)fields.push(bars)
  for(let i=0;i<rows.length;i++)for(const key of fields)rows[i][key]=adjusted[i][key]
}
const value=(r,k)=>['flow','activity'].includes(k)?r.study?.[k]:r[k]
const scaled=(v,k)=>Math.abs(v)>=10000?cash(v).replace(' ',''):num(v,k==='macd'?3:2)
export function indicatorValue(model,value){
  if(!Number.isFinite(value))return '—'
  if(['mom63','multi','bias','roc'].includes(model))return signed(value)+'%'
  if(model==='streak')return num(value,0)+' 日'
  return scaled(value,strategyPane(model)||model)
}
const palette=(k,i)=>k==='dmi'?['var(--up)','var(--down)','var(--blue)'][i]:inks[i]
const getTitle=(k,o)=>k==='flow'?(o.flowLabel||'资金')+' · 方向估计':definitions[k].title
export function showReading(k,r,hk=false){
  const {bars,lines=[]}=definitions[k]
  const plain=bars?value(r,bars):null
  const v=plain==null?'—':k==='volume'||k==='amount'?cash(plain).replace(' ','')+(k==='volume'?(hk?'股':'手'):(hk?'港元':'元')):
    k==='flow'?signed(plain):scaled(plain,k)
  const suffix=lines.map(([key,label],i)=>`<span style="color:${palette(k,i)}">${label} <b>${indicatorValue(k,r[key])}</b></span>`).join('')
  return (bars?' <span>'+v+'</span>':'')+suffix
}
export function panelLayout(height,width,n,density='normal'){
  const F=height-25
  const preferred={compact:88,normal:112,large:142}[density]||112
  const room=n===1&&density==='normal'?Math.max(86,F*.35):Infinity
  const stride=n?Math.min(preferred+(width>=650?12:0),room,Math.max(0,(F-Math.min(175,F*.51))/n)):0
  return {B:F-n*stride,stride,F}
}
// Group equal-colour bars into paths so zooming out to every trading day stays inexpensive.
export function drawPanels(panels,rows,o,box){
  const {L,R,x,N,step,stride,B,series,pre,intra}=box
  let svg=''
  const heads=[],names=[],hk=o.data?.code?.startsWith('hk')
  for(const [index,k] of panels.entries()){
    const def=definitions[k]
    if(!def)continue
    const {bars,lines=[],symmetric}=def
    const top=B+index*stride,V=top+Math.min(32,stride*.34),F=top+stride
    const title=hk&&k==='volume'?'成交量 · 股':hk&&k==='amount'?'成交额 · 港元':getTitle(k,o)
    const zones=k==='activity'?[o.threshold??6]:k==='flow'&&o.floor?[o.floor]:def.zones||[]
    const values=rows.flatMap(r=>[...(bars?[value(r,bars)]:[]),...lines.map(([key])=>r[key])]).filter(Number.isFinite)
    const points=[...values,...(def.base||[]),...zones]
    if(bars)points.push(0)
    let low=Math.min(...points),high=Math.max(...points)
    if(!points.length){low=0;high=1}
    if(symmetric){high=Math.max(Math.abs(low),Math.abs(high),k==='flow'?1:.001)*1.09;low=-high}
    else if(k==='activity'){high=Math.max(6,high)*1.12}
    else if(bars){high=Math.max(1,high)*1.04}
    else if(k!=='rsi'){
      const gap=(high-low||Math.abs(high)||1)*.08
      low-=gap;high+=gap
    }
    const y=v=>F-(v-low)/(high-low||1)*(F-V)
    const axis=v=>k==='volume'||k==='amount'||k==='obv'||k==='force'||k==='emv'?cash(v).replace(' ',''):num(v,k==='macd'?3:Math.abs(v)>=10?0:2)
    svg+=`<g class="subgraph" data-panel="${k}"><title>${esc(title)}</title>`
    svg+=line(L,V,R,V,grid)+line(L,F,R,F,grid)
    if(values.length){
      svg+=txt(L-7,V+7,axis(high),'end')+txt(L-7,F,axis(low),'end')
      if(low<0&&high>0)svg+=line(L,y(0),R,y(0),grid)
      for(const z of zones){
        svg+=line(L,y(z),R,y(z),dash)
        if(k==='activity')svg+=txt(R,y(z)-3,'参考线 '+num(z,1),'end','class="limit-label"')
      }
    }
    if(bars&&values.length){
      const barsByColor={}
      const add=(i,v,from,col)=>{
        if(v===from)return
        const xx=x(i).toFixed(1)
        barsByColor[col]=(barsByColor[col]||'')+'M'+xx+' '+y(from).toFixed(1)+'V'+y(v).toFixed(1)
      }
      for(let i=0;i<N;i++){
        const r=rows[i],v=value(r,bars)
        if(!Number.isFinite(v))continue
        if(k==='activity'){
          add(i,Math.min(v,3),0,v>=3?'var(--up)':'var(--mutebar)')
          if(v>3)add(i,v,3,'var(--purple)')
        }else if(symmetric||intra){
          const up=symmetric?v>=0:r.c>=(rows[i-1]?.c??pre??r.c)
          add(i,v,0,up?'var(--up)':'var(--down)')
        }else add(i,v,0,barColor(r))
        const obs=o.observed?.get(r.time)
        if(k==='activity'&&obs?.height!=null)svg+=dot(x(i),y(obs.height),2.4,'var(--text)')
        if(k==='flow'&&obs?.flow)svg+=dot(x(i),obs.flow===1?V+4:F-4,2.8,'var(--text)')
      }
      for(const [col,d] of Object.entries(barsByColor)){
        const width=clamp(step*(k==='macd'?.34:.66),.65,k==='macd'?3:17)
        svg+=`<path d="${d}" fill="none" stroke="${col}" stroke-width="${width}" opacity=".86"/>`
      }
    }
    for(const [i,[key]] of lines.entries())svg+=series(key,y,palette(k,i),1.45)
    if(!values.length){
      const msg=bars?k==='amount'?'当前周期不提供成交额':k==='activity'||k==='flow'?'本段无试算数据':'暂无数据':'历史根数不足，等待指标预热'
      svg+=txt((L+R)/2,(V+F)/2+4,msg,'middle')
    }else if(k==='amount'&&values.length<N)svg+=txt(R,V+12,'缺失金额留空','end')
    svg+='</g>'
    heads.push({index,k,top:top+3,title});names.push(title)
  }
  function controls(host){
    if(!host.insertAdjacentHTML)return ()=>{}
    const options=panesFor(o.replay?'replay':o.period,o.data.closeOnly?'close-index':o.data.index?(hk?'hk-index':'index'):/^(sh5|sz1|hk)/.test(o.data.code||''))
    const html=heads.map(({index,k,top,title})=>`<div class="pane-control" style="top:${top}px">
     <label title="${esc(title)}">${paneNames[k]}${o.replay&&strategyPane(o.model)===k?' · 策略':''}${icon('down',12)}
       <select class="panel-select" data-index="${index}" aria-label="第 ${index+1} 幅副图">${opts(options,k)}</select>
     </label>
     <div class="pane-readings" data-metric="${k}"></div>
     ${button('paneRemove',index,icon('close',14),'drop-pane','移除'+paneNames[k])}
     </div>`).join('')
    host.insertAdjacentHTML('beforeend',html)
    const readings=[...host.querySelectorAll('.pane-readings')]
    return r=>{for(const el of readings)el.innerHTML=showReading(el.dataset.metric,r,hk)}
  }
  return {svg,controls,names}
}
