import assert from 'node:assert/strict'
import test from 'node:test'
import {extraFields,fields,gridOptions,ordered,reading} from '../web/watchgrid.js'
import {financialSeries,overview,statements} from '../web/quotedetail.js'

const quote={code:'sh603986',currency:'CNY',last:100,prev:98,pe:22.85,pe_dynamic:20.01,pe_static:24.34,pb:2.1}
const row=(end,profit,edits={})=>({start:end.slice(0,4)+'-01-01',end,currency:'CNY',
  revenue:100,profit,cash:34,recurring:7,gross:43,roe:12,net:10,debt:25,...edits})

test('dynamic PE is distinct, visible by default and does not override chosen fields',()=>{
  const grid=gridOptions()
  assert.deepEqual(extraFields(grid,'stocks'),['pe','pe_dynamic','pb','market_cap'])
  assert.deepEqual(extraFields(grid,'stocks',true),['pe','pb','market_cap','float_cap'])
  assert.equal(extraFields(grid,'funds').includes('pe_dynamic'),false)
  for(const mode of ['overview','value']){
    assert.ok(fields(gridOptions({mode})).includes('pe_dynamic'))
    const hk=fields(gridOptions({mode,market:'hk'}))
    assert.equal(hk.includes('pe_dynamic'),false)
    assert.equal(hk.filter(k=>k==='pe_static').length,1)
  }
  assert.ok(fields(gridOptions({mode:'custom',market:'hk',custom:['pe_dynamic']})).includes('pe_dynamic'))
  const mine=['pe_static','average','ratio','pb']
  assert.deepEqual(extraFields(gridOptions({stocks:mine}),'stocks',true),mine)
  assert.deepEqual(fields(gridOptions({mode:'custom',custom:['pb','pe_static']})),['price','pb','pe_static'])
  const html=overview(quote,'stocks')
  assert.match(html,/动态 PE<\/span><b [^>]*>20\.01/)
  assert.match(html,/PE \(TTM\)<\/span><b [^>]*>22\.85/)
  assert.match(html,/静态 PE<\/span><b [^>]*>24\.34/)
  assert.doesNotMatch(overview({...quote,code:'hk00700',currency:'HKD'},'stocks'),/动态 PE/)
  assert.doesNotMatch(overview({...quote,code:'sh588170'},'funds'),/动态 PE|滚动市盈率|静态 PE/)
})

test('losses and missing dynamic PE never precede positive valuations when sorting',()=>{
  const books=new Map([[1,{pe_dynamic:null}],[2,{pe_dynamic:-5}],[3,{pe_dynamic:40}],[4,{pe_dynamic:17}]])
  assert.equal(reading(books.get(1),'pe_dynamic'),'—')
  assert.equal(reading(books.get(2),'pe_dynamic'),'亏损')
  for(const asc of [true,false]){
    assert.deepEqual(ordered([1,2,3,4],books,{order:'pe_dynamic',asc}),asc?[4,3,2,1]:[3,4,2,1])
  }
})

test('single quarters subtract only adjacent same-year same-currency flows',()=>{
  const rows=[row('2026-09-30',8),row('2026-06-30',12),row('2026-03-31',4),row('2025-12-31',37)]
  const values=rs=>financialSeries(rs,0,'profit','quarter').map(p=>p.value)
  assert.deepEqual(values(rows),[null,4,8,-4])
  assert.deepEqual(values(rows.filter((_,i)=>i!==1)),[null,4,null,null])
  assert.deepEqual(values(rows.map((p,i)=>i===1?{...p,currency:'USD'}:p)),[null,4,null,null])
  assert.deepEqual(values(rows.map((p,i)=>i===1?{...p,profit:null}:p)),[null,4,null,null])
  assert.deepEqual(financialSeries(rows,0,'roe','quarter'),[])
})

test('annual and same periods respect fiscal dates, selected period and currency',()=>{
  const rows=[row('2026-06-30',15),row('2025-12-31',27),row('2025-06-30',10),
    row('2024-06-30',4,{currency:'USD'}),row('2023-06-30',8,{start:'2023-04-01'})]
  assert.deepEqual(financialSeries(rows,0,'profit').map(p=>p.value),[10,15])
  assert.equal(financialSeries(rows,0,'profit').at(-1).change,'+50.00%')
  assert.deepEqual(financialSeries(rows,2,'profit').map(p=>p.value),[10])
  assert.deepEqual(financialSeries(rows,0,'profit','annual').map(p=>p.value),[27])
  const hk=[row('2026-03-31',59,{start:'2025-04-01',currency:'HKD'}),row('2025-03-31',45,{start:'2024-04-01',currency:'HKD'})]
  assert.deepEqual(financialSeries(hk,0,'profit','annual').map(p=>p.value),[45,59])
})

test('loss transitions, margins and rolling totals keep their own units',()=>{
  const rows=[row('2026-06-30',15,{profit_ttm:27,gross:13}),row('2025-06-30',-5,{gross:10})]
  assert.equal(financialSeries(rows,0,'profit').at(-1).change,'扭亏')
  assert.equal(financialSeries(rows,0,'gross').at(-1).change,'+3.00 个百分点')
  assert.deepEqual(financialSeries(rows,0,'profit','ttm').map(p=>p.value),[null,null,null,null,27])
  assert.deepEqual(financialSeries(rows,0,'gross','ttm'),[])
  const html=statements(quote,rows,0,{key:'profit'})
  assert.match(html,/经营现金流 \/ 营收/)
  assert.match(html,/扣非 \/ 归母净利/)
  assert.match(html,/fin-point negative/)
  assert.match(html,/逐期对照/)
  assert.match(html,/经营现金流净额<\/th>/)
  assert.match(html,/data-trend="quarter"/)
  assert.doesNotMatch(html,/NaN|Infinity/)
})

test('revenue headline and chart agree when only the matched period can supply growth',()=>{
  const reports=[row('2026-09-30',14,{revenue:132,cash:3}),row('2025-09-30',6,{cash:-4})]
  const html=statements(quote,reports,0)
  assert.match(html,/data-fin-key="revenue"[^]*?<strong class="up">\+32\.00%/)
  assert.equal(financialSeries(reports,0,'revenue').at(-1).change,'+32.00%')
  assert.equal(financialSeries(reports,0,'cash').at(-1).change,'增减 +7.00')
})

test('Hong Kong shows native amounts only when known and offers no mainland quarter bridge',()=>{
  const book={code:'hk00700',currency:'HKD'}
  const r=row('2026-06-30',45,{currency:'USD',recurring:undefined})
  const html=statements(book,[r],0)
  assert.match(html,/美元/)
  assert.doesNotMatch(html,/data-trend="quarter"|data-trend="ttm"|data-fin-key="recurring"/)
  const unknown=statements(book,[{...r,currency:null}],0)
  assert.match(unknown,/币种待核/)
  assert.match(unknown,/毛利率/)
  assert.doesNotMatch(unknown,/data-fin-key|value="revenue"|经营现金流 \/ 营收/)
})

test('zero flow, isolated period, and missing annual history render without invalid charts',()=>{
  const reports=[row('2026-03-31',0)]
  const chart=statements(quote,reports,0,{key:'profit'})
  assert.match(chart,/fin-point zero/)
  assert.match(chart,/仅一期有数据/)
  assert.doesNotMatch(chart,/NaN|Infinity/)
  assert.match(statements(quote,reports,0,{mode:'annual'}),/没有可比数据/)
})
