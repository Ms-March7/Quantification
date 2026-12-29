import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildTape,enrich,tapeChart,digits,lots} from '../web/livechart.js'
import {ticks,performanceChart,breakoutLevels,candleChart,guides} from '../web/charts.js'
import {S,groupFromId,groupIds} from '../web/ui.js'
import {pollDelay} from '../web/live.js'
import {markEvents,markRights,priceMenu,referenceChanges,setPriceView,eventDates} from '../web/rights.js'

test('quote polling observes interval, network time, and backoff',()=>{
  const packet={trading:true}
  assert.equal(pollDelay(packet,5,300),4700)
  assert.equal(pollDelay(packet,3,3200),1000)
  assert.equal(pollDelay(packet,5,300,true),15000)
  assert.equal(pollDelay(undefined,30,250,true),29750)
})

test('pause until the next session in Shanghai time, independent of device time zone',()=>{
  const at=(time,session='非连续竞价时段')=>({trading:false,session,received:'2026-12-25T'+time+'+08:00'})
  assert.equal(pollDelay(at('09:29:00'),5),61000)
  assert.equal(pollDelay(at('11:31:30'),5),5311000)
  assert.equal(pollDelay(at('12:59:45'),5,1000),15000)
  assert.equal(pollDelay(at('14:57:00'),5),241000)
  assert.equal(pollDelay(at('15:32:00'),5),64681000)
  assert.equal(pollDelay(at('09:30:01','休市日'),5),86400000)
  assert.equal(pollDelay(at('09:30:01','休市日'),5,0,true),15000)
  assert.equal(pollDelay({trading:false},5),15000)
})

const day='2026-12-25'
const bar=(c,time=day)=>({time,o:c-.2,c,h:c+.1,l:c-.3,v:120,a:c*12000})
const book={code:'sh600519',quote_at:day+'T10:03:18+08:00',last:13.5,open:12,high:13.7,low:11.5,
  prev:12,volume:124,amount:155000}
const data={date:day,period:'line',rows:[{time:'10:01',c:12,volume:96,amount:115200,avg:12,v:96,a:115200},
  {time:'10:02',c:12.5,volume:110,amount:133400,avg:12.12727,v:14,a:18200}]}
function surface(){
  const focus={},tip={style:{},offsetWidth:140},events={}
  const svg={querySelector:()=>focus}
  const host={querySelector:k=>k==='svg'?svg:tip,setAttribute(){},getBoundingClientRect:()=>({left:0}),
    addEventListener:(key,callback)=>events[key]=callback}
  return {host,tip,focus,events}
}

test('MA periods, warmup and fixed MACD reference',()=>{
  const rows=enrich(Array.from({length:80},(_,i)=>bar(i+1)))
  assert.equal(rows[3].ma5,undefined)
  assert.equal(rows[4].ma5,3)
  assert.equal(rows.at(-1).ma5,78)
  assert.equal(rows[59].ma60,30.5)
  assert.equal(rows[59].ma20,50.5)
  assert.equal(rows[59].ma10,55.5)
  assert.ok(Math.abs(rows[1].dif-(2/13-2/27))<1e-12)
  assert.ok(Math.abs(rows[1].dea-.2*rows[1].dif)<1e-12)
  assert.ok(Math.abs(rows[1].macd-1.6*rows[1].dif)<1e-12)
  for(const row of enrich(Array.from({length:80},()=>bar(10))))assert.equal(row.macd,0)
})

test('daily patch is immutable, time aligned and nondecreasing in volume',()=>{
  const src={date:day,rows:[bar(12)],period:'day'}
  const next=buildTape(src,book)
  assert.equal(src.rows[0].c,12)
  assert.equal(next[0].c,13.5)
  assert.equal(next[0].v,124)
  assert.equal(next[0].a,155000)
  for(const edit of [{quote_at:'2026-12-24T15:00:00+08:00'},{volume:12},{flags:['来源时间倒退']},{open:15}]){
    assert.equal(buildTape(src,{...book,...edit})[0].c,12)
  }
})

test('live updates respect the chosen price basis without scaling share volume',()=>{
  const src={date:day,rows:[bar(24)],period:'day',basis:'hfq',scale:2}
  const [r]=buildTape(src,book)
  assert.deepEqual([r.o,r.h,r.l,r.c,r.v,r.a],[24,27.4,23,27,124,155000])
  assert.equal(buildTape({...src,scale:undefined},book)[0].c,24)
  assert.equal(buildTape({...src,basis:'qfq',scale:1},book)[0].c,13.5)
  assert.equal(book.last,13.5)
  assert.equal(src.rows[0].c,24)
})

test('fund K-line events distinguish effective dates, split bases and cash payment dates',()=>{
  assert.match(priceMenu('basis','raw',true,true),/基金分红与折算/)
  assert.match(eventDates({base:'2026-07-03',date:'2026-07-06',kind:'拆'}),/基准日 2026.07.03/)
  assert.match(eventDates({base:'2021-12-31',date:'2022-01-04',paid:'2022-01-05',kind:'息'}),/基金除息 2021.12.31.+发放 2022.01.05/)
})
test('distribution marker preserves the legal ex-date and can be hidden',()=>{
  const src=[{d:'2026-12-23',c:14,ref:13},{d:day,c:12,ref:11}]
  const event={date:'2026-12-24',kind:'权',at:day,text:'10转3股'}
  assert.equal(referenceChanges(src)[0].kind,'参')
  for(const ref of [undefined,null,NaN,0,-1])assert.deepEqual(referenceChanges([src[0],{...src[1],ref}]),[])
  assert.deepEqual(markEvents(src,[event])[1].events,[event])
  assert.match(markRights(10,10,event),/data-a="distribution" data-v="2026-12-24"/)
  assert.match(markRights(10,10,{...event,text:'<img>'}),/&lt;img&gt;/)
  assert.match(priceMenu('basis','qfq',false),/显示除权标记/)
  const data={date:day,period:'day',rows:[{...bar(12),events:[event]}]}
  for(const marks of [true,false]){
    const {host,events,tip}=surface()
    const stop=tapeChart(host,350,365,buildTape(data,book),{metric:'amount',period:'day',
      mas:{},count:90,offset:0,book,data,marks})
    assert.equal(host.innerHTML.includes('rights-mark'),marks)
    events.keydown({key:'End',preventDefault(){}})
    assert.equal(tip.innerHTML.includes('10转3股'),marks)
    stop()
  }
})

test('changing the shared viewer preferences does not change portfolio settings',()=>{
  const initial=S.params
  setPriceView('hfq',false)
  assert.deepEqual([S.adjust,S.marks],['hfq',false])
  setPriceView('bad',true)
  assert.deepEqual([S.adjust,S.marks],['hfq',false])
  assert.equal(S.params,initial)
  setPriceView('raw',true)
})

test('locating a distribution pins the right candle through a redraw',()=>{
  const src={date:day,period:'day',code:'sh600519',rows:[bar(14,'2026-12-23'),
      {...bar(12,'2026-12-24'),events:[{date:'2026-12-24',kind:'息',text:'10派20元'}]},bar(13)]}
  const {host,tip,events}=surface()
  const render=focusTime=>tapeChart(host,380,360,buildTape(src,null),{data:src,metric:'volume',
    period:'day',mas:{},count:90,offset:0,focusTime})
  let stop=render('2026-12-24')
  assert.equal(tip.hidden,false)
  assert.match(tip.innerHTML,/10派20元/)
  stop();stop=render()
  assert.match(tip.innerHTML,/2026-12-24/)
  events.keydown({key:'Escape'})
  assert.equal(tip.hidden,true)
  stop()
})

test('technical replay guides compare past levels on the same adjusted price basis',()=>{
  const past=Array.from({length:5},(_,i)=>({factor:1,h:110+i,l:90+i,c:100,o:96}))
  const all=breakoutLevels([...past,{factor:2,h:120,l:22,c:50,o:49,ma10:50,ma5:52,basis:48}])
  const b=all.at(-1)
  assert.deepEqual(guides(b,'breakout'),[['前 5 日高',57],['前 5 日低',45]])
  assert.deepEqual(guides(b,'band').map(r=>r[1]),[51.5,48.5])
  assert.deepEqual(guides(b,'cross').map(r=>r[1]),[52,50])
  assert.equal(all[4].upper5,undefined)
  for(const model of ['breakout','cross','fast','band','confirm','composite']){
    const {host}=surface()
    const rows=all.map((r,i)=>({...r,d:'2026-12-2'+i,activity:3,pressure:0}))
    const release=candleChart(host,330,430,rows,{model,flow:'pressure',threshold:6,
      adjusted:'qfq',anchor:2,focusIndex:5,floor:0,flowName:'压力'})
    assert.doesNotMatch(host.innerHTML,/NaN|Infinity|undefined/)
    for(const [label] of guides(b,model))assert.ok(host.innerHTML.includes(label))
    release()
  }
})

test('minute totals do not compound when refresh lands inside the same minute',()=>{
  const fresh=buildTape(data,book)
  assert.equal(fresh.length,3)
  assert.equal(fresh[2].v,14)
  assert.equal(fresh[2].a,21600)
  assert.equal(fresh[2].avg,12.5)
  const again=buildTape({...data,rows:fresh},{...book,volume:140,amount:175000})
  assert.equal(again.length,3)
  assert.equal(again[2].v,30)
  assert.equal(again[2].a,41600)
  for(const clock of ['09:58','12:50','15:05']){
    assert.equal(buildTape(data,{...book,quote_at:day+'T'+clock+':00+08:00'}).length,2)
  }
  assert.equal(buildTape(data,{...book,amount:110000}).length,2)
})

test('ticker precision, group addresses and axis bounds',()=>{
  assert.equal(digits({code:'sh510300'}),3)
  assert.equal(digits(book),2)
  assert.equal(lots(12345),'1.23 万手')
  assert.equal(lots(null),'—')
  for(const [name,key] of Object.entries(groupIds))assert.equal(groupFromId(key),name)
  for(const [lo,hi] of [[.04,.05],[0,0],[-5,1],[351,1125],[1,1]]){
    const t=ticks(lo,hi)
    assert.ok(t.lo<=lo&&t.hi>=hi&&t.hi>t.lo)
    assert.ok(t.list.every(Number.isFinite))
  }
})

test('SVG charts, hover with missing minutes and keyboard navigation',()=>{
  const sparse={...data,rows:[{...data.rows[0],time:'09:30'},{...data.rows[1],time:'09:31'},
                    {...data.rows[1],time:'15:00'}]}
  for(const src of [sparse,{date:day,rows:[bar(12)],period:'day'},
          {date:day,rows:Array.from({length:90},(_,i)=>bar(12+.5*Math.sin(i))),period:'day'}]){
    for(const metric of ['volume','amount','macd']){
      const {host,tip,events}=surface()
      const dispose=tapeChart(host,350,365,buildTape(src,book),{metric,period:src.period,data:src,
        mas:{5:true,10:true,20:true,60:true},count:90,offset:0,book})
      assert.match(host.innerHTML,/role="img"/)
      assert.doesNotMatch(host.innerHTML,/Infinity|undefined|NaN/)
      events.pointermove({clientX:60,pointerType:'mouse'})
      assert.equal(tip.hidden,false)
      if(src===sparse)assert.match(tip.innerHTML,/09:31/)
      events.keydown({key:'End',preventDefault(){}})
      assert.ok(tip.innerHTML.includes(src.rows.at(-1).time))
      events.keydown({key:'Escape'})
      assert.equal(tip.hidden,true)
      dispose()
    }
  }
})

test('close-only index colors follow the return even when the view excludes the previous close',()=>{
  const src={date:day,period:'day',index:true,code:'cs931723',closeOnly:true,
    rows:[{time:'2026-12-24',c:100,v:2,a:80},{time:day,c:90,v:5,a:110,change:-.1}]}
  const {host,tip,events}=surface()
  const stop=tapeChart(host,350,365,buildTape(src,null),{metric:'volume',period:'day',
    data:src,mas:{},count:1,offset:0})
  assert.match(host.innerHTML,/fill="var\(--down\)"/)
  assert.match(host.innerHTML,/stroke="var\(--down\)" stroke-width=/)
  assert.doesNotMatch(host.innerHTML,/Infinity|NaN|undefined/)
  events.keydown({key:'End',preventDefault(){}})
  assert.doesNotMatch(tip.innerHTML,/开盘|最高|最低/)
  assert.match(tip.innerHTML,/收盘/)
  stop()
})

test('locked crosshair survives a new bar but resets across symbols and sessions',()=>{
  const {host,events,tip}=surface()
  const render=(src,ticker='sh600519')=>{
    const datum={...src,code:ticker}
    tip.hidden=true
    return tapeChart(host,420,360,buildTape(datum,null),{period:'line',data:datum,metric:'volume',mas:{},count:90,offset:0})
  }
  let stop=render(data)
  events.keydown({key:'End',preventDefault(){}})
  assert.match(tip.innerHTML,/10:02/)
  const fresh={...data,rows:[...data.rows,{...data.rows[1],time:'10:03'}]}
  stop();stop=render(fresh)
  assert.equal(tip.hidden,false)
  assert.match(tip.innerHTML,/10:02/)
  events.keydown({key:'Escape'})
  stop();stop=render(fresh)
  assert.equal(tip.hidden,true)
  events.keydown({key:'Home',preventDefault(){}})
  stop();stop=render(fresh,'sh600036')
  assert.equal(tip.hidden,true)
  events.keydown({key:'End',preventDefault(){}})
  stop();stop=render({...fresh,date:'2026-12-28'},'sh600036')
  assert.equal(tip.hidden,true)
  stop()
})

test('daily signal panel uses exact dates, preserves gaps and never leaks into other periods',()=>{
  const first='2026-12-22',gap='2026-12-23'
  const data={date:day,period:'day',rows:[bar(12,first),bar(13,gap),bar(12.5)]}
  const trace=new Map([[first,{event:'G',activity:7,flow:25}],[day,{event:'S',activity:3,flow:-12,partial:true}]])
  const daily=buildTape(data,book,trace)
  assert.equal(daily[0].study.event,'G')
  assert.equal(daily[1].study,undefined)
  assert.equal(daily[2].study.flow,-12)
  assert.equal(data.rows[2].study,undefined)
  assert.equal(buildTape({...data,period:'week'},book,trace)[2].study,undefined)
  assert.equal(buildTape(data,book)[0].study,undefined)
  for(const metric of ['activity','flow']){
    const {host,tip,events}=surface()
    const dispose=tapeChart(host,335,330,daily,{data,period:'day',book,metric,mas:{},threshold:6,flowLabel:'日线压力',count:90,offset:0})
    assert.match(host.innerHTML,/badge-text">G/)
    assert.match(host.innerHTML,/badge-text">S/)
    assert.match(host.innerHTML,metric==='flow'?/日线压力 · 方向估计/:/参考线 6.0/)
    assert.doesNotMatch(host.innerHTML,/Infinity|undefined|NaN/)
    events.keydown({key:'End',preventDefault(){}})
    assert.match(tip.innerHTML,/盘中试算/)
    assert.match(tip.innerHTML,/-12.00/)
    events.keydown({key:'ArrowLeft',preventDefault(){}})
    assert.doesNotMatch(tip.innerHTML,/活跃度|日线压力/)
    dispose()
  }
})

test('flat and negative net-value plots remain drawable at narrow widths',()=>{
  const {host}=surface()
  const rows=[['2026-12-23',1,1,0,.2,1,1000000,800000],['2026-12-24',.95,.98,-.05,.4,1,950000,570000],
    [day,.99,1.1,-.01,.55,1,990000,445500]]
  const stop=performanceChart(host,320,360,{curve:rows,equal:[1,1,1]},{nav:true,bench:true,equal:true})
  assert.doesNotMatch(host.innerHTML,/NaN|Infinity|undefined/)
  stop()
})

test('Untrusted snapshots never overwrite the last valid point or flatten the price axis',()=>{
  for(const change of [{trading:true,age_s:28},{refreshFailed:true},{trading:true,age_s:1,flags:['非当日']}]){
    assert.equal(buildTape(data,{...book,...change}).length,data.rows.length)
  }
  assert.equal(buildTape({...data,code:'sh600000'},book).length,data.rows.length)
  const bad=buildTape(data,{...book,amount:15500000})
  assert.equal(bad.length,data.rows.length)
  assert.equal(bad.at(-1).avg,data.rows.at(-1).avg)
  assert.equal(bad.at(-1).disputed,true)
  assert.equal(data.rows.at(-1).disputed,undefined)
})
