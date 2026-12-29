import assert from 'node:assert/strict'
import test from 'node:test'
import {bounds,dayWindow,grouped,historyRoute,initialSpan,linkedPeriod,monthlySeries,sorted,tickDigits} from '../web/etfhistory.js'
import {quickResults} from '../web/quickfind.js'
import {savedPage} from '../web/layout.js'

test('History routes remain distinct from single-day pulse, live ETF and stock selection',()=>{
  for(const page of ['#national/history','#national/history/wide','#national/history/159516',
    '#national/history/wide/full','#national/history/all/y5','#national/history/cs931643/20',
    '#national/history/sh000905','#national/history/other','#national/history/all/2026-12-24',
    '#national/history/sh000905/2026-10-08/2026-10-30','#national/history/cs932000','#national/flows','#national/watch/sh000905']){
    assert.equal(savedPage(page),page)
  }
  assert.equal(savedPage('#national/history/600000'),'')
  assert.equal(savedPage('#national/history/wide/y9'),'')
  assert.equal(savedPage('#national/history/all/full/2026-01-01'),'')
  assert.equal(savedPage('#national/history/510500/2026-12-23/bad'),'')
  assert.equal(savedPage('#national/history/../../elsewhere'),'')
  assert.equal(quickResults('ETF 资金',{})[0].key,'national/history')
  assert.equal(quickResults('全ＡＥＴＦ',{})[0].key,'national/history')
  assert.equal(quickResults('全A',{})[0].key,'strategies/blend/cn')
  assert.equal(quickResults('ETF 申赎',{})[0].key,'national/flows')
})

test('Deep links preselect the requested initial history without starting a sync',()=>{
  assert.equal(initialSpan('full'),'all')
  assert.equal(initialSpan('y5'),'5')
  assert.equal(initialSpan('ytd'),'1')
  assert.equal(initialSpan(undefined),'1')
  assert.equal(initialSpan('2024-02-29','2026-12-28'),'3')
  assert.equal(initialSpan('2017-01-03','2026-12-28'),'all')
})

test('Windows use the archived trading calendar and calendar-year boundaries',()=>{
  const days=['2022-11-03','2024-05-12','2025-12-28','2025-12-29','2026-01-05','2026-12-28']
  assert.deepEqual(bounds(days,'5'),{start:'2024-05-12',end:'2026-12-28'})
  assert.equal(bounds(days,'ytd').start,'2026-01-05')
  assert.equal(bounds(days,'y1').start,'2025-12-29')
  assert.equal(bounds(days,'y3').start,'2024-05-12')
  assert.equal(bounds(days,'all').start,'2022-11-03')
  assert.equal(bounds(days,'60').start,days[0])
  assert.deepEqual(bounds([],'all'),{})
})

test('Links preserve inspected sessions, custom periods and the previous valid calendar',()=>{
  const days=['2026-07-02','2026-07-03','2026-07-06','2026-07-07']
  const one=linkedPeriod(days,'2026-07-03')
  assert.equal(historyRoute('wide',one),'#national/history/wide/2026-07-03')
  assert.equal(historyRoute('all',one),'#national/history/all/2026-07-03')
  const range=linkedPeriod(days,'2026-07-03','2026-07-06')
  assert.equal(historyRoute('159516',range),'#national/history/159516/2026-07-03/2026-07-06')
  assert.equal(historyRoute('all'),'#national/history')
  assert.equal(historyRoute('wide',{period:'all'}),'#national/history/wide/full')
  assert.equal(historyRoute('all',{period:'y5'}),'#national/history/all/y5')
  for(const missing of ['2026-07-04','2026-07-01','2026-02-30','2026-07-10','invalid']){
    assert.equal(linkedPeriod(days,missing),null)
  }
  assert.equal(linkedPeriod(days,days[3],days[0]),null)
})

test('Step through sessions, skip weekends and keep tick labels exact at fractional steps',()=>{
  const days=['2026-07-02','2026-07-03','2026-07-06','2026-07-07']
  assert.equal(dayWindow(days,days[1],1).start,days[2])
  assert.equal(dayWindow(days,days[0],-1),null)
  assert.equal(dayWindow(days,days.at(-1),1),null)
  assert.deepEqual(dayWindow(days,days[2],0),linkedPeriod(days,days[0],days[3]))
  assert.equal(tickDigits(150000000,100000000),1)
  assert.equal(tickDigits(2500000,100000000),3)
  assert.equal(tickDigits(200000000,100000000),0)
})

const daily=[
  {day:'2025-12-31',net:45,amount:2000,units:150},
  {day:'2026-01-02',net:0,amount:3000,units:150},
  {day:'2026-01-05',net:null,amount:null,units:null},
  {day:'2026-01-06',net:-25,amount:3500,units:125,ratio:1.6},
  {day:'2026-02-03',net:100,amount:7000,units:225}
]
test('Each point links back to actual dates and keeps missing values distinct from zero',()=>{
  const days=grouped(daily,'day')
  assert.deepEqual(days.map(r=>r.total),[45,45,null,20,120])
  assert.equal(days[3].ratio,1.6)
  assert.equal(days[2].net,null)
  assert.equal(days[1].net,0)
  const weeks=grouped(daily,'week')
  assert.equal(weeks[0].start,'2025-12-31')
  assert.equal(weeks[0].day,'2026-01-02')
  assert.equal(weeks[1].valid,1)
  assert.equal(weeks[1].ratio,null)
})

test('Period totals add disclosures and turnover but do not sum outstanding units',()=>{
  const months=grouped(daily,'month')
  assert.deepEqual(months.map(r=>r.net),[45,-25,100])
  assert.deepEqual(months.map(r=>r.units),[150,125,225])
  const years=grouped(daily,'year')
  assert.deepEqual(years.map(r=>r.net),[45,75])
  assert.deepEqual(years.map(r=>r.amount),[2000,13500])
  assert.equal(years[1].days,4)
  assert.equal(years[1].valid,3)
  assert.equal(years[1].units,225)
})

test('Closing valuation is taken on the last actual date and missing values are never carried',()=>{
  const days=daily.map((r,i)=>({...r,marketValue:[600,750,810,null,700][i],valued:i===3?0:1,count:1}))
  const [year]=monthlySeries(days)
  assert.equal(year.months[0].marketValue,null)
  assert.equal(year.months[0].valued,0)
  assert.equal(year.summary.marketValue,700)
  assert.equal(year.summary.valued,1)
  assert.equal(year.summary.lastCount,1)
  assert.equal(grouped(days,'week')[0].marketValue,750)
})

test('Both directions keep unknown flows last and never change the source order',()=>{
  assert.deepEqual(sorted(daily,'net').map(d=>d.net),[100,45,0,-25,null])
  assert.deepEqual(sorted(daily,'net',true).map(d=>d.net),[-25,0,45,100,null])
  assert.equal(daily[0].net,45)
})

test('Annual overview reserves all twelve columns and only includes observed months',()=>{
  const annual=monthlySeries(daily)
  assert.deepEqual(annual.map(r=>r.summary.key),['2026','2025'])
  assert.equal(annual[0].summary.amount,13500)
  assert.equal(annual[0].months.length,12)
  assert.equal(annual[0].months[0].net,-25)
  assert.equal(annual[0].months[1].start,'2026-02-03')
  assert.equal(annual[0].months[2],null)
  assert.equal(annual[1].months[11].day,'2025-12-31')
})
