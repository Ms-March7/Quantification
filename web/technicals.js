// Indicator values are calculated over the full loaded series, never just the visible bars.
export const baseLengths=[5,10,20,60]
export const inks=['var(--blue)','var(--gold)','var(--purple)','var(--pool)','var(--rose)','var(--pine)','var(--mid)','var(--warn)']
export const oscillator={macd:'MACD',rsi:'RSI',kdj:'KDJ',cci:'CCI',obv:'OBV',dmi:'DMI',
  ...globalThis.GuanlanMobile?{}:{aroon:'Aroon',roc:'ROC',trix:'TRIX',mfi:'MFI',cmf:'CMF',force:'劲道指数',emv:'EMV',
    connors:'RSI(2)',mom63:'季度动量',multi:'多周期动量',tsi:'TSI',kst:'KST',
    williams:'威廉 %R',stochrsi:'随机 RSI',bias:'乖离率',streak:'连跌天数'}}
export const strategyPane=k=>k==='elder'?'macd':Object.hasOwn(oscillator,k)?k:''
export const paneNames={volume:'成交量',amount:'成交额',...oscillator,atr:'ATR',activity:'活跃度',flow:'资金估计'}
export const panesFor=(scope,fund=false)=>Object.fromEntries(Object.entries(paneNames).filter(([k])=>
  fund==='close-index'&&!['volume','amount','macd','rsi','obv'].includes(k)?false:
  fund==='hk-index'&&['volume','obv','mfi','cmf','force','emv'].includes(k)?false:
  scope==='line'?['volume','amount','macd','rsi','obv'].includes(k):
    ['activity','flow'].includes(k)?!fund&&(scope==='day'||scope==='replay'):true))
export function enrich(rows,lengths=baseLengths,view){
  if(!rows.length)return rows
  // The default long chart needs the chosen averages and raw activity only.
  // Any price overlay or technical pane outside this set uses the full calculation.
  const basic=view&&['none','ma','ema'].includes(view.main)
    &&view.panels?.every(k=>['volume','amount','flow','activity'].includes(k))
  const totals={},emas={}
  const windows=basic?(view.main==='none'?[]:lengths):[...new Set([...baseLengths,22,...globalThis.GuanlanMobile?[]:[6,13,200],...lengths])]
  for(const k of windows){totals[k]=0;emas[k]=rows[0].c}
  let f=rows[0].c,s=f,e=0,gain=0,loss=0,k=50,d=50,obv=0,sumObv=0,tr=0,upSum=0,downSum=0,adx=0
  for(let i=0;i<rows.length;i++){
    const r=rows[i],prev=rows[i-1],c=r.c,h=r.h??c,l=r.l??c
    for(const n of windows){
      totals[n]+=c-(rows[i-n]?.c||0)
      emas[n]+=(c-emas[n])*2/(n+1)
      if(i>=n-1){r['ma'+n]=totals[n]/n;r['ema'+n]=emas[n]}
    }
    if(basic)continue
    f+=(c-f)*2/13;s+=(c-s)*2/27
    r.dif=f-s;e+=(r.dif-e)*.2;r.dea=e;r.macd=(r.dif-e)*2
    r.typical=(c+h+l)/3
    if(i){
      const delta=c-prev.c
      if(Math.abs(delta)>1e-9)obv+=Math.sign(delta)*(r.v||0)
      const up=h-(prev.h??prev.c),down=(prev.l??prev.c)-l
      const range=Math.max(h,prev.c)-Math.min(l,prev.c)
      const inertia=i>14?13/14:1
      gain=gain*inertia+Math.max(delta,0)
      loss=loss*inertia+Math.max(-delta,0)
      tr=tr*inertia+range
      upSum=upSum*inertia+(up>down&&up>0?up:0)
      downSum=downSum*inertia+(down>up&&down>0?down:0)
      if(i>=14){
        r.rsi=gain+loss?100*gain/(gain+loss):50
        r.atr=tr/14
        r.pdi=tr?100*upSum/tr:0;r.mdi=tr?100*downSum/tr:0
        const dx=upSum+downSum?100*Math.abs(upSum-downSum)/(upSum+downSum):0
        adx=adx* (i>27?13/14:1)+dx
        if(i>=27)r.adx=adx/14
      }
    }
    r.obv=obv
    sumObv+=obv-(rows[i-20]?.obv||0)
    if(i>=8){
      let high=h,low=l
      for(let j=i-8;j<i;j++){
        high=Math.max(high,rows[j].h??rows[j].c)
        low=Math.min(low,rows[j].l??rows[j].c)
      }
      const rsv=high===low?50:100*(c-low)/(high-low)
      k=(2*k+rsv)/3;d=(2*d+k)/3
      r.k=k;r.dLine=d;r.j=3*k-2*d
    }
    if(i>=19){
      let sq=0,mean=0,dev=0
      for(let j=i-19;j<=i;j++){
        sq+=(rows[j].c-r.ma20)**2
        mean+=rows[j].typical
      }
      mean/=20
      for(let j=i-19;j<=i;j++)dev+=Math.abs(rows[j].typical-mean)
      r.cci=dev>1e-10?(r.typical-mean)/(.015*dev/20):0
      const sd=Math.sqrt(sq/20)
      r.bollUp=r.ma20+2*sd;r.bollLow=r.ma20-2*sd
      r.obvMean=sumObv/20
    }
    if(i>=5){
      let upper=-Infinity,lower=Infinity,highest=-Infinity
      for(let j=i-1;j>=Math.max(0,i-20);j--){
        const p=rows[j]
        upper=Math.max(upper,p.h??p.c)
        highest=Math.max(highest,p.obv)
        if(i-j<=10)lower=Math.min(lower,p.l??p.c)
        if(i-j===5){r.upper5=upper;r.lower5=lower}
      }
      if(i>=20){r.dcHigh=upper;r.dcLow=lower;r.obvHigh=highest}
    }
  }
  if(!basic&&!globalThis.GuanlanMobile){additional(rows);approachLines(rows)}
  return rows
}

// 补齐择时规则在历史复盘中的读数，计算范围与主图均线一致。
const EPS=1e-9
const smooth=(old,value,n,size)=>size<n?old+value:size===n?(old+value)/n:old+(value-old)/n
export const guideFields=['dcHigh','dcLow','ma20','upper5','lower5','bollUp','bollLow',
  'kamaLine','ema20','ema22','kcHigh','kcLow','trendBand','exitLine','nrCeiling',
  'sarLine','high55','low20','ema13','ma6','ma200']
export const newOverlays={kama:'自适应均线 KAMA',supertrend:'超级趋势',keltner:'肯特纳通道',chandelier:'吊灯止盈',
  turtle:'海龟通道 55 / 20',sar:'抛物线 SAR'}
const priceLines={
  turtle:[['high55','前 55 日高'],['low20','前 20 日低']],sar:[['sarLine','SAR']],
  kama:[['kamaLine','KAMA']],supertrend:[['trendBand','超级趋势']],
  keltner:[['kcHigh','上轨'],['ema20','中轨'],['kcLow','下轨']],
  chandelier:[['ema22','EMA22'],['exitLine','吊灯线']]
}
function additional(rows){
  let e1=rows[0].c,e2=e1,e3=e1,signal,kama,atr10=0,atr22=0,upper,lower,bull=false,force2=0,force13=0
  for(let i=0;i<rows.length;i++){
    const r=rows[i],y=rows[i-1],c=r.c,h=r.h??c,l=r.l??c,prev=y?.c??c
    if(i>=20&&rows[i-20].c>0)r.roc=100*(c/rows[i-20].c-1)
    if(i>=25){
      let high=h,low=l,up=100,down=100
      for(let j=1;j<=25;j++){
        const b=rows[i-j]
        if((b.h??b.c)>high){high=b.h??b.c;up=100-4*j}
        if((b.l??b.c)<low){low=b.l??b.c;down=100-4*j}
      }
      r.aroonUp=up;r.aroonDown=down
    }
    const before=e3
    e1+=(c-e1)/8;e2+=(e1-e2)/8;e3+=(e2-e3)/8
    if(i>=43&&before){
      r.trix=100*(e3/before-1)
      signal??=r.trix
      signal+=(r.trix-signal)*.2
      r.trixSignal=signal
    }
    if(i===9)kama=r.kamaLine=r.ma10
    if(i>=10){
      let path=0
      for(let j=i-9;j<=i;j++)path+=Math.abs(rows[j].c-rows[j-1].c)
      const er=path>EPS?Math.abs(c-rows[i-10].c)/path:0
      kama+=(er*(2/3-2/31)+2/31)**2*(c-kama)
      r.kamaLine=kama
    }
    const range=Math.max(h,prev)-Math.min(l,prev)
    atr10=smooth(atr10,range,10,i+1);atr22=smooth(atr22,range,22,i+1)
    if(i>=9){
      const up=(h+l)/2+3*atr10,dn=(h+l)/2-3*atr10
      if(upper==null||up<upper||prev>upper)upper=up
      if(lower==null||dn>lower||prev<lower)lower=dn
      bull=bull?c>=lower-EPS:c>upper+EPS
      r.trendBand=bull?lower:upper
      const width=y.h-y.l
      let narrow=true
      for(let j=i-7;j<i-1;j++)if(rows[j].h-rows[j].l<width-EPS)narrow=false
      if(narrow&&Number.isFinite(y.h))r.nrCeiling=y.h
    }
    if(i>=19){
      r.kcHigh=r.ema20+2*atr10;r.kcLow=r.ema20-2*atr10
      let volume=0,flow=0
      for(let j=i-19;j<=i;j++){
        const b=rows[j],v=b.v||0
        volume+=v
        if(b.h-b.l>EPS)flow+=v*(2*b.c-b.h-b.l)/(b.h-b.l)
      }
      r.cmf=volume?flow/volume:0
    }
    if(i>=21){
      let peak=h
      for(let j=i-21;j<i;j++)peak=Math.max(peak,rows[j].h??rows[j].c)
      r.exitLine=peak-3*atr22
    }
    const impulse=(c-prev)*(r.v||0)
    force2+=(impulse-force2)*2/3;force13+=(impulse-force13)/7
    if(i>=14){
      r.force2=force2;r.force13=force13
      let pos=0,neg=0,moves=0
      for(let j=i-13;j<=i;j++){
        const b=rows[j],a=rows[j-1],v=b.v||0
        if(b.typical>a.typical+EPS)pos+=b.typical*v
        if(b.typical<a.typical-EPS)neg+=b.typical*v
        if(v&&b.h!=null&&a.h!=null)moves+=(b.h+b.l-a.h-a.l)/2*(b.h-b.l)*1e6/v
      }
      r.mfi=pos+neg?100*pos/(pos+neg):50
      r.emv=moves/14
    }
  }
}

// 与 research/approaches.py 相同的先后顺序。突破线排除当日，振荡指标包含当日。
function approachLines(rows){
  let rising=false,extreme=0,af=.02,up=0,down=0,delta25=0,abs25=0,delta13=0,abs13=0
  const lookback=[10,15,20,30],smoothBy=[10,10,10,15],sums=[0,0,0,0]
  const high=r=>r.h??r.c,low=r=>r.l??r.c
  rows[0].downCount=0
  for(let i=1;i<rows.length;i++){
    const r=rows[i],y=rows[i-1],c=r.c,h=high(r),l=low(r),change=c-y.c
    r.downCount=change < -EPS?y.downCount+1:0
    if(i===1){
      rising=c>=y.c
      const top=Math.max(h,high(y)),bottom=Math.min(l,low(y))
      r.sarLine=rising?bottom:top
      extreme=rising?top:bottom
      delta25=delta13=change;abs25=abs13=Math.abs(change)
    }else{
      const level=y.sarLine+af*(extreme-y.sarLine),prior=rows[i-2]
      r.sarLine=rising?Math.min(level,low(y),low(prior)):Math.max(level,high(y),high(prior))
      if(rising?l<r.sarLine-EPS:h>r.sarLine+EPS){
        rising=!rising
        r.sarLine=rising?Math.min(extreme,l):Math.max(extreme,h)
        extreme=rising?h:l;af=.02
      }else if(rising?h>extreme+EPS:l<extreme-EPS){
        extreme=rising?h:l;af=Math.min(.2,af+.02)
      }
    }
    if(i>=55){
      let peak=-Infinity,floor=Infinity
      for(let j=1;j<=55;j++){
        const b=rows[i-j]
        peak=Math.max(peak,high(b))
        if(j<=20)floor=Math.min(floor,low(b))
      }
      r.high55=peak;r.low20=floor
    }
    up=smooth(up,Math.max(0,change),2,i);down=smooth(down,Math.max(0,-change),2,i)
    if(i>=2)r.rsi2=up+down>EPS?100*up/(up+down):50
    if(i>=21)r.mom21=100*(c/rows[i-21].c-1)
    if(i>=63)r.mom63=100*(c/rows[i-63].c-1)
    if(i>=126)r.mom126=100*(c/rows[i-126].c-1)
    delta25+=(change-delta25)/13;abs25+=(Math.abs(change)-abs25)/13
    delta13+=(delta25-delta13)/7;abs13+=(abs25-abs13)/7
    if(i>=37)r.tsi=abs13>EPS?100*delta13/abs13:0
    for(let j=0;j<4;j++){
      const n=lookback[j],m=smoothBy[j]
      if(i>=n)sums[j]+=100*(c/rows[i-n].c-1)
      if(i>=n+m)sums[j]-=100*(rows[i-m].c/rows[i-m-n].c-1)
    }
    if(i>=44)r.kst=sums.reduce((value,x,j)=>value+(j+1)*x/smoothBy[j],0)
    if(i>=52){
      let sum=0
      for(let j=i-8;j<=i;j++)sum+=rows[j].kst
      r.kstSignal=sum/9
    }
    if(i>=5)r.bias=100*(c/r.ma6-1)
    if(i>=13){
      let top=h,bottom=l,minRsi=Infinity,maxRsi=-Infinity
      for(let j=i-13;j<=i;j++){
        const b=rows[j]
        top=Math.max(top,high(b));bottom=Math.min(bottom,low(b))
        if(i>=27){minRsi=Math.min(minRsi,b.rsi);maxRsi=Math.max(maxRsi,b.rsi)}
      }
      r.williams=top-bottom>EPS?-100*(top-c)/(top-bottom):-50
      if(i>=27)r.stochrsi=maxRsi-minRsi>EPS?100*(r.rsi-minRsi)/(maxRsi-minRsi):50
    }
  }
}

// Close-only series have no candle body. Use the period return instead of comparing with null.
export function barColor(row){
  const delta=Number.isFinite(row.o)?row.c-row.o:row.change
  if(!Number.isFinite(delta))return 'var(--muted)'
  return delta<0?'var(--down)':'var(--up)'
}

export function overlays(main,periods=baseLengths){
  if(Object.hasOwn(priceLines,main))return priceLines[main]
  if(main==='boll')return [['bollUp','上轨'],['ma20','中轨'],['bollLow','下轨']]
  if(main==='donchian')return [['dcHigh','高 20'],['dcLow','低 10']]
  if(main==='none')return []
  return periods.map(n=>[main+n,main.toUpperCase()+n])
}

// Use the full history, including warm-up bars before the visible window.
export function breakoutLevels(rows){
  return rows.map((r,i)=>{
    if(i<5)return r
    const prior=rows.slice(i-5,i)
    return {...r,upper5:Math.max(...prior.map(x=>x.h*x.factor))/r.factor,
      lower5:Math.min(...prior.map(x=>x.l*x.factor))/r.factor}
  })
}
export function guides(r,model){
  if(Object.hasOwn(priceLines,model))return priceLines[model].map(([field,name])=>[name,r[field]])
  switch(model){
    case 'elder':return [['EMA13',r.ema13]]
    case 'connors':return [['MA5',r.ma5],['MA200',r.ma200]]
    case 'bias':return [['MA6',r.ma6]]
    case 'streak':return [['MA10',r.ma10],['前 5 日低',r.lower5]]
    case 'mom63':case 'multi':case 'tsi':case 'kst':case 'williams':case 'stochrsi':
      return [['MA20',r.ma20]]
    case 'nr7':return [['窄幅日高',r.nrCeiling],['MA10',r.ma10]]
    case 'aroon':case 'roc':case 'trix':case 'mfi':case 'cmf':case 'force':case 'emv':return [['MA20',r.ma20]]
    case 'breakout':return [['前 5 日高',r.upper5],['前 5 日低',r.lower5]]
    case 'band':return [['上轨 +3%',r.ma10*1.03],['下轨 −3%',r.ma10*.97]]
    case 'cross':case 'fast':return [['MA5',r.ma5],['MA10',r.ma10]]
    case 'donchian':return [['前 20 日高',r.dcHigh],['前 10 日低',r.dcLow]]
    case 'boll':return [['上轨',r.bollUp],['中轨',r.ma20],['下轨',r.bollLow]]
    case 'dmi':case 'macd':case 'rsi':case 'obv':case 'cci':case 'kdj':return [['MA20',r.ma20]]
    default:return [['复合均线',r.basis]]
  }
}
