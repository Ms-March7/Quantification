import {enrich} from '../../web/technicals.js'
import {round,measures,refPrice} from './market.js'
import {symbol,china} from './quotes.js'
import {previousDate,quoteBar} from './tape.js'

const E=1e-9
function cross(a,b,up=0,down=0){
  return a<=up+E&&b>up+E?'G':a>=down-E&&b<down-E?'S':''
}
const sign=(a,b)=>a<=0&&b>0?'G':a>=0&&b<0?'S':''
function confirms({o,c,h,l,ref},high,low){
  const e=1e-8,body=c-o,tail=c-l,wick=h-c
  if(body>e)return [c>=high-e&&(wick<body-e||c>=1.02*ref-e),c<=.94*ref+e]
  if(body< -e)return [false,c<=low+e&&(tail< -body-e||c<=.98*ref+e)]
  return [c>=1.02*ref-e&&(wick<tail-e||c>=1.05*ref-e),c<=.98*ref+e&&(tail<wick-e||c<=.95*ref+e)]
}

// Mirror research/indicators.py on the same historical prefix plus one unsettled bar.
export function derive(raw,names){
  const held=new Set(),latest={},points=[]
  let factor=1,gap,delta
  function turn(k,buy,sell){
    if(held.has(k)){
      if(sell){held.delete(k);return 'S'}
    }else if(buy){held.add(k);return 'G'}
    return ''
  }
  const scaled=enrich(raw.map((b,i)=>{
    factor*=refPrice(raw[i-1],b)
    return {c:b.c*factor,h:b.h*factor,l:b.l*factor,v:b.v,factor}
  }),[3,7,13,27])
  for(let i=0;i<raw.length;i++){
    const b=raw[i],r=scaled[i],p=scaled[i-1],a=raw[i-1]
    const {o,c,h,l}=b,f=r.factor
    let basis=0
    const weighted=(h+l+2*o+6*c)*.1
    const signals=Object.fromEntries(names.map(k=>[k,'']))
    if(i>=9){
      const m5=r.ma5/f,m10=r.ma10/f
      const diff=round(m5-m10,9)
      signals.band=turn('band',c>m10*1.03+E,c<m10*.97-E)
      signals.cross=sign(delta,diff)
      delta=diff
      if(i>=10){
        const buy=a.c<=p.ma5/p.factor+E&&c>m5+E
        const sell=a.c>=p.ma10/p.factor-E&&c<m10-E
        signals.fast=sell?'S':buy?'G':''
      }
      signals.kdj=cross(p.k-p.dLine,r.k-r.dLine)
    }
    if(i>=26){
      basis=(r.ma3+r.ma7+r.ma13+r.ma27)*.25/f
      const diff=round(weighted-basis,9)
      if(gap!=null){
        signals.composite=sign(gap,diff)
        const [up,down]=confirms(b,p.h/f,p.l/f)
        signals.confirm=turn('confirm',diff>0&&up,diff<0&&down)
      }
      gap=diff
    }
    if(i>=5)signals.breakout=turn('breakout',r.c>r.upper5+E,r.c<r.lower5-E)
    if(i>=33)signals.macd=cross(p.dif-p.dea,r.dif-r.dea)
    if(i>=15)signals.rsi=cross(p.rsi,r.rsi,30,70)
    if(i>=20){
      signals.cci=cross(p.cci,r.cci,-100,100)
      signals.boll=turn('boll',p.c<=p.bollLow+E&&r.c>r.bollLow+E&&r.c<r.ma20-E,r.c>=r.ma20-E||r.c<r.bollLow-E)
      signals.donchian=turn('donchian',r.c>r.dcHigh+E,r.c<r.dcLow-E)
      signals.obv=turn('obv',r.obv>r.obvHigh&&r.c>r.ma20+E,r.obv<r.obvMean)
    }
    if(i>=27)signals.dmi=turn('dmi',r.adx>=25&&r.pdi>r.mdi+E,r.adx<20||r.pdi<r.mdi-E)
    for(const name of names)if(signals[name])latest[name]=[signals[name],b.d]
    const {activity,...flows}=measures(b)
    points.push({date:b.d,basis,weighted,signals,activity,flows})
  }
  return {points,latest}
}

export async function evaluate(history,book,now=Date.now()){
  const meta=await history.store.meta(),code=symbol(book.code).slice(2)
  if(!/^[036]/.test(code))throw Error('场内基金仅展示价格和技术图表')
  const at=Date.parse(book.quote_at),overlay=book.overlay
  if(!Number.isFinite(at)||at-now>10000)throw Error('行情时间异常')
  if(overlay&&(!meta.maskOrder.includes(overlay.model)||!Object.hasOwn(meta.flows,overlay.flow)))throw Error('叠加规则无效')
  const time=china(at),current=quoteBar({...book,quote_at:time})
  const {raw,warning}=await history.history(code,previousDate(current.d))
  if(warning)throw Error('缺少近期历史日线')
  if(raw.length<27)throw Error('历史预热不足 28 个交易日')
  const {points,latest}=derive(raw.concat(current),meta.maskOrder)
  const result={code,...points.pop(),time,closed:time.slice(11,16)>='15:00',prior:raw.at(-1).d,latest}
  if(overlay)result.trace=points.map(b=>[b.date,b.signals[overlay.model],round(b.activity,6),round(b.flows[overlay.flow],6)])
  return result
}
