import assert from 'node:assert/strict'
import test from 'node:test'
import {rankSeats,seatReason} from '../web/seats.js'

test('seat search includes all reasons, missing amounts sort last on both sides',()=>{
  const rows=[
    {name:'样本A',code:'000001',reasons:['日振幅达到15%','换手率达到20%'],net:17},
    {name:'样本B',code:'000002',net:null},
    {name:'样本C',code:'000003',net:-6}
  ]
  assert.deepEqual(rankSeats(rows,'样本','net',false).map(r=>r.net),[17,-6,null])
  assert.deepEqual(rankSeats(rows,'','net',true).map(r=>r.net),[-6,17,null])
  assert.deepEqual(rankSeats(rows,'换手率','net',false),[rows[0]])
  assert.deepEqual(rankSeats(rows,'000002','net',true),[rows[1]])
  assert.deepEqual(rankSeats([{name:'示例证券上海分公司',count:2}],' 上海 ','count',true).length,1)
})

test('a generic price-limit qualifier must not imply a negative move',()=>{
  const hint=s=>seatReason({reasons:['有价格涨跌幅限制的'+s]})
  assert.equal(hint('日价格振幅达到15%的前五只证券'),'振幅')
  assert.equal(hint('日收盘价格涨幅偏离值达到7%的前五只证券'),'涨幅')
  assert.equal(hint('日收盘价格跌幅偏离值达到7%的前五只证券'),'跌幅')
  assert.equal(seatReason({kind:'credit'}),'融资融券')
})
