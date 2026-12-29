import test from 'node:test'
import assert from 'node:assert/strict'
import {buildTree,searchTree,toggleCodes,checkState,mergeSelection} from '../web/stocktree.js'
import {quotePage,configuredGroups,defaultSections,validateSections} from '../web/sections.js'

const stocks=[
  ['000001','平安银行','银行','广东'],['300001','特锐德','电网设备','山东'],
  ['603986','兆易创新','半导体','北京'],['688008','澜起科技','半导体','上海'],
  ['920001','北交样本','未来行业','']
]
const data={
  date:'2026-12-25', regionDate:'2026-12-29',stocks,
  sectors:{电子:['半导体'],银行:['银行'],电力设备:['电网设备']},
  baskets:{
    sh000001:{codes:['603986','688008','900001'],date:'2026-12-25'},
    sh000300:{codes:['603986','000001'],date:'2026-12-25'}
  }
}
const info={
  symbols:{},groups:{存储:[{code:'603986',name:'兆易创新'},{code:'00700',name:'腾讯控股'}]},
  benchmarks:[
    {name:'上证指数',symbol:'sh000001',group:'主要指数',keywords:'沪指'},
    {name:'沪深300',symbol:'sh000300',group:'主要指数'}
  ]
}
const tree=buildTree(data,info)
const under=id=>tree.nodes.get(id).codes

test('root, boards and industry cover each sample once, unknown sectors remain selectable',()=>{
  assert.deepEqual(tree.root.codes,stocks.map(row=>row[0]))
  assert.deepEqual(under('market'),tree.root.codes)
  assert.deepEqual(under('industry'),tree.root.codes)
  assert.deepEqual(under('board-科创板'),['688008'])
  assert.deepEqual(under('sector-未来行业'),['920001'])
  assert.equal(under('area').length,4)
  assert.deepEqual(under('index'),['000001','603986','688008'])
  assert.deepEqual(under('theme'),['603986'])
})

test('checking the parent covers all children, overlap is unique, clearing one child shows partial state',()=>{
  const picked=new Set()
  toggleCodes(picked,tree.root.codes,true)
  assert.deepEqual(checkState(picked,under('sh')),{checked:true,indeterminate:false})
  toggleCodes(picked,under('board-科创板'),false)
  assert.deepEqual(checkState(picked,under('sh')),{checked:false,indeterminate:true})
  assert.equal(checkState(picked,tree.root.codes).indeterminate,true)
  toggleCodes(picked,under('industry-电子'),true)
  toggleCodes(picked,under('theme'),true)
  assert.equal(picked.size,5)
  toggleCodes(picked,tree.root.codes,false)
  assert.equal(picked.size,0)
})

test('search by sector, listed company or code respects index/stock overlap',()=>{
  assert.deepEqual([...searchTree(tree,'半导体').hits].sort(),under('sh'))
  assert.deepEqual([...searchTree(tree,'兆 易').hits],['603986'])
  assert.deepEqual([...searchTree(tree,'０００００１').hits],['000001'])
  assert.deepEqual([...searchTree(tree,'沪指').hits].sort(),under('sh'))
  assert.deepEqual([...searchTree(tree,'sh000001').hits].sort(),under('sh'))
  assert.equal(searchTree(tree,'不存在').hits.size,0)
  assert.equal(searchTree(tree,' '),null)
})

test('confirmation keeps original HK/ETF members and order and the source draft remains unchanged',()=>{
  const existing=['00700','159516','603986']
  const next=mergeSelection(existing,new Set(under('sh')))
  assert.deepEqual(next,{codes:['00700','159516','603986','688008'],added:1,overlap:1})
  assert.deepEqual(existing,['00700','159516','603986'])
  const rows=[...defaultSections(info),{id:'uabc123',name:'科技组合',show:true,codes:next.codes}]
  const saved=validateSections(JSON.parse(JSON.stringify(rows)),info)
  assert.deepEqual(configuredGroups(info,saved,true).uabc123.map(r=>r.code),next.codes)
  assert.deepEqual(configuredGroups(info,saved,false).uabc123.map(r=>r.code),next.codes.slice(1))
})

test('large watch pages cover every member, open search hits on their page and clamp after deletion',()=>{
  const all=Array.from({length:5585},(_,i)=>String(i+1).padStart(6,'0'))
  assert.equal(quotePage(all.slice(0,144),'a'),null)
  const first=quotePage(all,'a')
  assert.equal(first.page,1)
  assert.equal(first.visible.length,144)
  assert.equal(first.pages,39)
  const shown=Array.from({length:first.pages},(_,i)=>quotePage(all,'a',null,null,i+1).visible).flat()
  assert.deepEqual(shown,all)
  const end=quotePage(all,'a',first,all.at(-1))
  assert.equal(end.page,39)
  assert.equal(quotePage(all,'a',end).page,39)
  assert.equal(quotePage(all.slice(0,190),'a',end).page,2)
  assert.equal(quotePage(all,'b',end).page,1)
})
