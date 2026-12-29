import assert from 'node:assert/strict'
import test from 'node:test'
import {cadence,quoteDue,quoteSummary,rankToday,shareNotice,todayPool} from '../web/etftoday.js'

const funds={
  '510500':['指数样例','宽基'],'159516':['行业样例','行业主题'],'512000':['宽基样例','宽基'],
  '511000':['债券样例','债券'],'513000':['跨境样例','跨境'],'560000':['红利','风格策略'],
  '159000':['主动样例','主动'],'510501':['另一指数','行业主题']
}
const benchmarks=[{group:'主要指数',symbol:'sh000905',funds:[{code:'510500'},{code:'510501'},{code:'560000'}]}]
const book=(code,price,amount,stamp='2026-12-29T10:02:03')=>({
  code,last:price,prev:2,amount,ratio:1.75,quote_at:stamp+'+08:00'
})
const pack=(...books)=>({trading:true,received:'2026-12-29T10:02:08+08:00',books})

test('Today uses the current equity directory and honours the broad-index mapping',()=>{
  const pool=scope=>todayPool(funds,benchmarks,scope).sort()
  assert.deepEqual(pool('all'),['159000','159516','510500','510501','512000','560000'])
  assert.deepEqual(pool('wide'),['510500','510501','512000'])
  assert.deepEqual(pool('sh000905'),['510500','510501'])
  assert.deepEqual(pool('other'),['512000'])
  assert.deepEqual(pool('industry'),['159516'])
  assert.deepEqual(pool('active'),['159000'])
  assert.deepEqual(pool('style'),['560000'])
  assert.deepEqual(pool('159516'),['159516'])
  assert.deepEqual(pool('missing'),[])
  assert.deepEqual(pool('511000'),[])
})

test('Only the freshest matching book on the newest quoted date counts, keeping delays explicit',()=>{
  const packet=pack(book('sh510500',2.1,100),book('sh510500',2,80,'2026-12-29T10:02:01'),
    book('sh510501',1.9,50,'2026-12-29T10:01:00'),book('sz159516',2,0),
    book('sz159000',1,900,'2026-12-28T15:00:00'),book('sh512000',2,300,'2026-12-29T10:03:00'),
    book('sz510500',4,500),book('sh560000',0,700),book('sh511000',9,12000))
  const s=quoteSummary(packet,todayPool(funds,benchmarks,'all'))
  assert.equal(s.count,6)
  assert.deepEqual([s.first,s.last],['10:01:00','10:02:03'])
  assert.deepEqual([s.amount,s.up,s.flat,s.down,s.delayed,s.priced],[150,1,1,1,1,3])
  assert.equal(s.high,3)
  assert.equal(s.label,'盘中行情')
  assert.equal(quoteSummary(packet,['511999']),null)
  assert.equal(quoteSummary({...packet,received:''},['510500']),null)
})

test('Missing fields are distinct from actual zero turnover, and sort after valid values',()=>{
  const unknown={...book('sh510500',3,null),prev:null,ratio:-1}
  const s=quoteSummary(pack(unknown,book('sz159516',2,0)),['159516','510500'])
  assert.deepEqual([s.amount,s.priced,s.up,s.flat,s.down],[0,1,0,1,0])
  assert.equal(s.rows[0].ratio,null)
  assert.deepEqual([s.high,s.ratios],[1,1])
  for(const up of [true,false])assert.equal(rankToday(s.rows,'amount',up)[1].code,'510500')
  assert.equal(rankToday(s.rows,'price')[0].code,'510500')
  assert.equal(rankToday(s.rows,'price',true)[0].code,'159516')
  assert.equal(quoteSummary(pack(unknown),['510500']).amount,null)
})

test('A previous session is never presented as live. A close carries the quote date',()=>{
  const p=pack(book('sh510500',2,1,'2026-12-28T15:02:18'))
  const s=quoteSummary(p,['510500'])
  assert.equal(s.label,'最近快照')
  assert.equal(s.trading,false)
  assert.equal(quoteSummary({...p,trading:false,received:'2026-12-28T16:00:00+08:00'},
    ['510500']).label,'收盘快照')
})

test('Daily shares are distinct from live trades and only reported dates are linked',()=>{
  const doc={ready:true,first:'2026-12-01',end:'2026-12-28',missing:['2026-12-10'],
    disclosed:{sh:'2026-12-29',sz:'2026-12-28'}}
  const codes=['510500','159516'],day='2026-12-29'
  assert.equal(shareNotice(null,day,codes),'未建立份额历史')
  assert.equal(shareNotice(doc,day,codes),'沪已到 · 深待披露')
  assert.equal(shareNotice(doc,day,['159516']),'份额待披露')
  assert.equal(shareNotice(doc,day,['510500']),'份额已到 · 待核算')
  assert.equal(shareNotice(doc,doc.end,codes),'已入库')
  assert.equal(shareNotice(doc,'2026-12-10',codes),'历史待补')
  assert.equal(shareNotice(doc,'2026-12-30',codes),'份额待披露')
})

test('Market hours, midday break, final refreshes and per-scope polling budgets',()=>{
  assert.deepEqual([1,64,65,379,480,481,1383].map(n=>cadence(n,3)),[3,3,30,30,30,60,60])
  const due=(hm,last,day=2)=>quoteDue({date:'2026-12-29',hm,day},'2026-12-29T'+last+':00+08:00')
  assert.equal(due('09:10','08:00'),false)
  assert.equal(due('09:30','09:00'),true)
  assert.equal(due('11:35','11:30'),true)
  assert.equal(due('11:40','11:35'),false)
  assert.equal(due('13:00','11:35'),true)
  assert.equal(due('15:15','14:57'),true)
  assert.equal(due('19:15','15:15'),false)
  assert.equal(due('10:00','09:59',6),false)
})
