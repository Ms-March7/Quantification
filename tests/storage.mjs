import test from 'node:test'
import assert from 'node:assert/strict'
import {preferences,restore} from '../web/storage.js'
import {profile} from '../web/chartprefs.js'

class Store{
  constructor(){
    this.content=new Map([['unrelated','preserve'],['gl.future','preserve']])
    this.reads=[]
  }
  getItem(k){this.reads.push(k);return this.content.get(k)??null}
  setItem(k,v){
    if(this.failOnce===k){this.failOnce=null;throw Error('simulated quota failure')}
    this.content.set(k,String(v))
  }
  removeItem(k){this.content.delete(k)}
}
const example=s=>({
  ...preferences(s),watch:['000001','300308'],group:'存储',theme:'dark',period:'m5',
  price:{basis:'qfq',marks:false},charts:{replay:profile('replay',{count:111,panels:[]}),
    day:profile('day',{lengths:[9,11,30],hidden:[11],panels:['volume','kdj','rsi']})},
  plans:[{name:'测试',settings:{model:'cross'}}]
})

test('Empty profile reads only named app keys and never writes',()=>{
  const s=new Store(),p=preferences(s)
  assert.equal(s.content.size,2)
  assert.ok(!s.reads.includes('gl.future')&&!s.reads.includes('unrelated'))
  assert.deepEqual(p.watch,['600519','000001','300750','000829','510300'])
  assert.deepEqual(p.plans,[])
  assert.deepEqual(p.charts,{})
})
test('Restore switches theme, watchlist, price basis, chart layouts and saved plans',()=>{
  const s=new Store(),p=example(s)
  s.setItem('gl.view.week','{}')
  restore(s,p)
  assert.deepEqual(preferences(s),p)
  assert.ok(!s.content.has('gl.view.week'))
  assert.equal(s.getItem('unrelated'),'preserve')
  assert.equal(s.getItem('gl.future'),'preserve')
})
test('Partial storage write is rolled back without clearing other settings',()=>{
  const s=new Store()
  s.setItem('gl.view.week','{}')
  s.setItem('gl.theme','light')
  const before=new Map(s.content)
  s.failOnce='gl.view.day'
  assert.throws(()=>restore(s,example(s)),/已恢复原设置/)
  assert.deepEqual(s.content,before)
})
test('Unknown layout names cannot set new browser keys',()=>{
  const s=new Store(),p=example(s)
  p.charts['future']={count:808}
  p.extra='x'
  restore(s,p)
  assert.ok(!s.content.has('extra')&&!s.content.has('gl.view.future'))
  assert.equal(s.getItem('gl.future'),'preserve')
})

test('A backup can move or clear both star lists, while an older backup preserves existing stars',()=>{
  const s=new Store(),values=example(s)
  values.stars={indices:['hkHSI','sh000001'],strategies:['lowvol','cross']}
  values.indices=['sz399001']
  restore(s,values)
  assert.deepEqual(preferences(s),values)
  const older={...values,indices:[]}
  delete older.stars
  restore(s,older)
  assert.deepEqual(preferences(s).stars,values.stars)
  assert.deepEqual(preferences(s).indices,[])
  const before=new Map(s.content)
  s.failOnce='gl.stars.strategies'
  assert.throws(()=>restore(s,{...values,stars:{indices:[],strategies:[]}}),/已恢复原设置/)
  assert.deepEqual(s.content,before)
  restore(s,{...values,stars:{indices:[],strategies:[]}})
  assert.deepEqual(preferences(s).stars,{indices:[],strategies:[]})
})
