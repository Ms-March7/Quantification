import assert from 'node:assert/strict'
import test from 'node:test'
import {curve,interval,premium,shareSnapshot} from '../web/fundroom.js'
import {financialSeries,statements} from '../web/quotedetail.js'

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} differs from ${b}`)

test('161725 early NAVs with placeholder zero changes preserve the actual peak and dip',()=>{
  const rows=[['2015-05-27',1,1,0,''],['2015-05-29',.995,.995,0,''],
    ['2015-06-04',.997,.997,0,''],['2015-06-05',1.012,1.012,1.5045,'']]
  const result=curve(rows)
  near(result.gain,1.2)
  near(result.drawdown,-.5)
  near(result.data[1].change,-.5)
  assert.equal(result.data[1].reportedChange,0)
  assert.equal(result.verified,2)
  assert.deepEqual(result.decline,{start:rows[0][0],end:rows[1][0],level:1,recovery:rows[3][0]})
})

test('110011 declared cash distribution and an absent event marker both avoid a fake loss',()=>{
  const early=['2021-02-24',9.4782,10.3682,.13,'']
  for(const tag of ['分红','']){
    const r=curve([early,['2021-02-25',8.4677,10.2577,-1.17,tag]])
    near(r.gain,-1.17)
    near(r.drawdown,-1.17)
    assert.equal(r.data[1].basis,tag?'event':'reported')
  }
  const split=curve([['a',2,2,0],['b',1,2,0],['c',1.1,2.2,10]])
  near(split.gain,10)
  near(split.drawdown,0)
  assert.equal(split.verified,0)
  assert.equal(split.reported,1)
})

test('missing or unreliable disclosures suppress return metrics and money funds stay separate',()=>{
  const money=curve([['a',.2,.73,null],['b',.17,.71,null]],true)
  assert.equal(money.drawdown,null)
  assert.equal(money.gain,null)
  assert.equal(money.missingAt,'')
  for(const value of [null,NaN,-100]){
    const result=curve([['a',1,1,0],['b',.86,1,value,'折算'],['c',.88,1.02,2.33]])
    assert.equal(result.drawdown,null)
    assert.equal(result.gain,null)
    assert.equal(result.missingAt,'b')
  }
  const subset=interval([['2025-02-28',1,1,0],['2025-03-31',.8,1,0,'分红'],['2025-04-30',.88,1.08,10]],'1m')
  near(curve(subset).gain,10)
})

test('fund headline uses the latest complete disclosure and never imports a different share',()=>{
  const share={code:'161725',money:false,day:'2026-12-29',nav:1.08,cum:2.2,change:.35}
  const older={code:share.code,money:false,rows:[['2026-12-28',1.05,2.15,.28]]}
  assert.deepEqual(shareSnapshot(share,older),{when:share.day,nav:1.08,cum:2.2,change:.35,cash:false,ahead:true,conflict:false})
  const revised={...older,rows:[[share.day,1.07,2.19,null]]}
  assert.equal(shareSnapshot(share,revised).conflict,true)
  assert.equal(shareSnapshot(share,revised).change,null)
  assert.equal(shareSnapshot(share,{...revised,code:'501018'}).nav,1.08)
  for(const flag of ['offline','refreshFailed','stale']){
    const quote={last:1.1,quote_at:'2026-12-29T15:00:00',[flag]:true}
    assert.equal(premium(quote,share.nav,share.day),null)
  }
})

test('expanded financial history covers all quarters and changes the cutoff with selected report',()=>{
  const reports=Array.from({length:52},(_,i)=>{
    const q=3-i%4,y=2025-Math.floor(i/4)
    return {start:y+'-01-01',end:y+'-'+['03-31','06-30','09-30','12-31'][q],currency:'CNY',
      revenue:1000*(q+1),profit:75*(q+1),roe:11}
  })
  const book={code:'sh603986',currency:'CNY'}
  const rows=financialSeries(reports,0,'profit','quarter')
  assert.equal(rows.length,52)
  assert.equal(rows[0].end,'2013-03-31')
  assert.equal(rows.at(-1).value,75)
  const render=(index,expanded)=>statements(book,reports,index,{mode:'quarter',expanded})
  const brief=render(0,false),full=render(0,true),old=render(1,true)
  assert.equal(brief.match(/data-point=/g).length,12)
  assert.equal(brief.match(/<th scope="row">/g).length,52)
  assert.equal(full.match(/data-point=/g).length,52)
  assert.equal(old.match(/data-point=/g).length,51)
  assert.doesNotMatch(old,/2025\.12\.31/)
  assert.equal(financialSeries(reports,0,'revenue','annual').length,13)
  const hk=statements({code:'hk00700',currency:'HKD'},reports,0,{mode:'quarter',expanded:true})
  assert.doesNotMatch(hk,/data-trend="quarter"|data-trend="ttm"/)
  assert.match(hk,/人民币/)
})
