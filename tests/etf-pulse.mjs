import assert from 'node:assert/strict'
import test from 'node:test'
import {completedPulse,isBurst,pulseClock,pulseInterval,pulseSeries,signalOf} from '../web/fundflow.js'

const day='2026-12-29'
const make=(time,values={})=>({time,amount:5e7,baseline:2.5e7,n:4,multiple:2,total:1e8,pace:2,...values})
const chart=(slots,end='15:00',mode='pulse')=>pulseSeries({pulseDay:day,slots},day,end,mode)

test('48 trading checkpoints and correct first / last intervals around lunch',()=>{
  const grid=chart([make('11:30'),make('12:30'),make('13:05')],'13:05')
  assert.equal(grid.slots.length,48)
  assert.equal(pulseInterval('09:35'),'09:30–09:35')
  assert.equal(pulseInterval('11:30'),'11:25–11:30')
  assert.equal(pulseInterval('12:30'),'')
  assert.equal(pulseInterval('13:05'),'13:00–13:05')
  assert.equal(pulseInterval('15:00'),'14:55–15:00')
  assert.equal(grid.slots[23].time,'11:30')
  assert.equal(grid.slots[24].time,'13:05')
  assert.equal(grid.slots[25].state,'future')
  assert.equal(grid.count,2)
  assert.equal(grid.missing,23)
})

test('missing, stale, in-progress and zero-trade cells remain distinct',()=>{
  const slots=[make('09:35',{amount:0,multiple:0}),make('09:45'),make('09:50')]
  const grid=chart(slots,'09:45')
  assert.equal(grid.slots[0].value,0)
  assert.equal(grid.slots[1].state,'missing')
  assert.equal(grid.slots[1].value,undefined)
  assert.equal(grid.missing,1)
  assert.equal(grid.count,1)
  assert.equal(grid.last.time,'09:45')
  assert.equal(grid.slots[3].state,'future')
  assert.equal(chart(slots,'').last,undefined)
  assert.equal(pulseSeries({pulseDay:'2026-12-28',slots},day,'15:00'),null)
  assert.equal(pulseClock('2026-12-28T15:02:00+08:00',day),'')
})

test('too few comparisons, unusable denominators and non-finite values cannot light up',()=>{
  const slots=[make('09:35',{n:1}),make('09:40',{baseline:0,multiple:null}),make('09:45',{amount:NaN})]
  const grid=chart(slots,'09:45')
  assert.equal(grid.comparable,0)
  assert.equal(grid.count,0)
  assert.equal(grid.slots[0].base,null)
  assert.equal(grid.slots[1].multiple,null)
  assert.equal(grid.missing,1)
  assert.equal(isBurst(make('10:00',{multiple:Infinity})),false)
  assert.equal(signalOf({pulseDay:day,slots:[make('11:00',{total:Infinity})]},day).sustained,false)
})

test('watch list, rankings and readout use the same clock even if a payload is ahead',()=>{
  const pulse={date:day,rows:[make('11:05',{pace:1.67}),make('11:10'),make('12:05'),make('15:00',{pace:3.77})]}
  const visible=completedPulse(pulse,day+'T11:08:10+08:00')
  assert.equal(visible.length,1)
  assert.equal(signalOf({pulseDay:day,slots:visible},day).pace,1.67)
  assert.equal(completedPulse(pulse,day+'T13:03:41+08:00').length,2)
  assert.equal(completedPulse(pulse,day+'T15:00:30+08:00').length,3)
})

test('CSI 500 on 2026-12-29: individual segment versus cumulative excess',()=>{
  const segment={time:'11:00',amount:133472521.07,baseline:19223726.165,n:4,multiple:6.94311394,total:839815425.39,pace:.99277571}
  const focus={time:'14:50',amount:14875474.96,baseline:7707718.945,n:4,multiple:1.92994517,total:689029663.2,pace:2.35624824}
  const close={time:'15:00',amount:5567615.21,baseline:20624014.95,n:4,multiple:.26995787,total:712362311.9,pace:2.17532397}
  assert.equal(chart([segment]).peak.time,'11:00')
  assert.equal(chart([segment],'15:00','cumulative').count,0)
  assert.equal(chart([focus,close]).count,0)
  const grid=chart([focus,close],'15:00','cumulative')
  assert.equal(grid.count,2)
  assert.equal(grid.peak.time,'14:50')
  assert.equal(grid.last.time,'15:00')
  assert.equal(grid.last.multiple.toFixed(2),'2.18')
  assert.equal(grid.last.base,close.total/close.pace)
})
