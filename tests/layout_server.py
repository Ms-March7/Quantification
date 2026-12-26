"""Optional isolated, read-only HTML rendering harness for narrow viewports. No account or UI control."""
from http.server import ThreadingHTTPServer
from urllib.parse import urlsplit,parse_qs
from app import Handler,WEB

SCENES={"live","test","cases","replay","night","proof","trades","fees","guide","depth","pool",
        "weights","groups","strategies","labnight","labform","saved","save","indices","list",
        "tech","minute","more","signal","signalflow","factor","factorcase","factorform","cross",
        "hfq","rights","replayrights","locate","replayband","lowtest","lowscan","factorcompare",
        "chartsettings","paneedit","zoomweek","tiny","allbars","multiday","fullchart","linepanes","signalreplay","storage","storagedark",
        "quotesort","quotegrid","quotenight","quotecols","quotecompact","quoteback","quotelong","quoteedit",
        "quotehk","quotehkonly","quotehkmemory","quotehkhide","quotehkdetail","quotehknone","quotehksearch","quotehkreset",
        "hkall","hkgem","hkfocus","hklast","hkfind","hkrank","hkreturn","hkempty","hkerror",
        "ixpick","ixdark","ixcustom","ixempty","ixfind","ixdepth","ixback","ixsearch","ixdup",
        "ixnew","ixcompany","ixetf","ixfromlist","ixchart","ixfilter","ixunchecked","ixstatus","ixall","ixclose","ixoffline","ixrestore","ixquick","ixbrief",
        "ixstars","ixstarsdark","ixstarsnone","ixstarsort","ixstarfunds","ixstarwatch","ixstarlab",
        "ixstarpool","ixstarlist","ixstarpick","ixstarfind","ixstarmove","ixstarlablist","ixstarzero",
        "ixstarpicker","ixstarscope","ixstarselected","ixstarflow","ixstarmini","ixstarcase",
        "ixmatchexits","ixmatchopts","ixmatchbase","ixmatchroll","ixmatchcustom","ixmatch3y","ixmatchgap",
        "ixfolders","ixfolderlist","ixcompare","ixcomparedark","ixbatch","ixbatchstart","ixlayout","ixdetailwide","ixlarge",
        "ixsettings","ixsettingsquotes","ixsettingschart","ixsettingsdata","ixsettingslive","ixsettingsdark","ixsettingsprice",
        "ixdense","ixoil","ixdarkquote","ixwindow","ixfindhome","ixfindstock","ixfindrule","ixsort","ixmaster","ixmom","ixreverse","ixrevfactor","ixplaysar","ixplaymulti","ixplayconnors",
        "ixmatch","ixmatchday","ixmatchall","ixmatchnone","ixmatchshort","ixmatchtrades",
        "ixmatchmethod","ixmatchrule","ixmatchpick","ixmatchlive","ixmatchetf","ixmatchhk","ixlabmore","ixlabdark","ixtry","ixtryexit","ixtryswitch","ixtrylink","ixtryline","ixtrytrix","ixconcentrated","ixreplayext","ixreplaykc","ixstudyselect"}


class RenderHTTP(ThreadingHTTPServer):
    request_queue_size=32


class RenderOnly(Handler):
    # Only this disposable localhost harness allows the same origin to frame its own page.
    def send_header(self,k,v):
        if k=="Content-Security-Policy":
            v=v.replace("frame-ancestors 'none'","frame-ancestors 'self'")
        if k=="X-Frame-Options":
            v="SAMEORIGIN"
        super().send_header(k,v)

    def dispatch(self,post):
        req=urlsplit(self.path)
        if req.path=="/viewport":
            width=max(320,min(1600,int(parse_qs(req.query).get("w",["390"])[0])))
            page=parse_qs(req.query).get("page",["live"])[0]
            if page not in SCENES:
                raise ValueError("unrecognized render")
            markup=f"""<!doctype html><meta charset="UTF-8"><style>
            body{{background:#ddd;margin:0}}iframe{{display:block;border:0;width:{width}px;height:100vh;background:white}}
            </style><iframe src="/fixture?mode={page}"></iframe>"""
            self.send_bytes(markup.encode(),"text/html")
        elif req.path=="/fixture":
            mode=parse_qs(req.query).get("mode",["live"])[0]
            if mode not in SCENES:
                raise ValueError("unrecognized render")
            doc=(WEB/"index.html").read_text("utf-8").replace('src="/app.js"',f'src="/fixture.js?mode={mode}"')
            self.send_bytes(doc.encode(),"text/html")
        elif req.path=="/fixture.js":
            script="""
            import {S,api} from './ui.js'
            import {renderCases} from './cases.js'
            import {renderTab} from './dashboard.js'
            import {settingsAction} from './settings.js'
            import {liveAction,liveChange,suggestions} from './live.js'
            import {chartSettings,loadProfile,expandChart} from './chartprefs.js'
            import {windowOf} from './viewport.js'
            const mode=new URL(import.meta.url).searchParams.get('mode')
            if(['night','labnight','storagedark','quotenight'].includes(mode))document.documentElement.classList.add('dark')
            const scenes={ixfolders:'folders',ixfolderlist:'live/list/my/gchip',ixcompare:'compare/601857',
              ixcomparedark:'compare/603986',ixbatch:'live/list/my',ixbatchstart:'batch',ixlayout:'settings/layout',
              ixdetailwide:'live/603986/day/my/gchip',ixlarge:'live/list/my',
              ixsettings:'settings',ixsettingsdark:'settings',ixsettingsquotes:'settings/quotes',
              ixsettingschart:'settings/chart',ixsettingslive:'live/601857/day/000001',ixsettingsprice:'live/index/sh000510/day',
              ixsettingsdata:'settings/data',ixdense:'live/list/memory',ixoil:'live/601857/day/000001',ixdarkquote:'live/603986/day/memory',ixwindow:'test',
              ixfindhome:'live/list/my',ixfindstock:'live/list/my',ixfindrule:'live/list/my',ixstars:'live/index/sh000510/day',ixstarsdark:'live/index/sh000510/day',
              ixconcentrated:'live/quote/300750/day/match',ixreplayext:'replay/000829/2021-07-30',
              ixreplaykc:'replay/000829/2021-07-30',ixstudyselect:'live/quote/688981/day/match',
              ixtry:'live/601857/day/000001',ixtryexit:'live/601857/day/000001',ixtryswitch:'live/601857/day/000001',
              ixtrylink:'live/quote/601857/day/match',ixtryline:'live/601857/line/000001',ixtrytrix:'live/603986/day/memory',
              ixmatchexits:'live/601857/day/000001',ixmatchopts:'live/601857/day/000001',ixmatchroll:'live/601857/day/000001',
              ixmatchbase:'live/601857/day/000001',ixmatchcustom:'live/601857/day/000001',
              ixmatch3y:'live/601857/day/000001',ixmatchgap:'live/601857/day/000001',
              ixsort:'strategies/turtle',ixmaster:'strategies/turtle',ixmom:'strategies/multi',ixreverse:'strategies/stochrsi',ixrevfactor:'strategies/reversal',
              ixplaysar:'replay/601857/2026-08-05',ixplaymulti:'replay/601857/2026-08-05',ixplayconnors:'replay/601857/2026-08-05',
              ixmatch:'live/601857/day/000001',ixmatchday:'live/601857/day/000001',ixmatchall:'live/601857/day/000001',
              ixmatchnone:'live/603986/day/memory',ixmatchshort:'live/688825/day/memory',ixmatchtrades:'live/601857/day/000001',
              ixmatchmethod:'live/601857/day/000001',ixmatchrule:'live/601857/day/000001',ixmatchpick:'strategies/kama',
              ixmatchlive:'live/603986/day/memory',ixmatchetf:'live/quote/159995/day',ixmatchhk:'live/00700/day/my',
              ixlabmore:'strategies/supertrend',ixlabdark:'strategies/emv',
              ixstarsnone:'live/index/sh000510/day',ixstarsort:'live/index/sh000510/day',ixstarfunds:'live/index/sh000510/day/563800',
              ixstarwatch:'live/list/my',ixstarlist:'live/list/my',ixstarmove:'live/list/my',
              ixstarlab:'strategies/cross',ixstarlablist:'strategies/cross',ixstarpool:'pool',ixstarpick:'live/index/sh000510/day',
              ixstarfind:'live/list/my',ixstarzero:'live/index/sh000001/day',
              ixstarscope:'live/index/sh000510/day',ixstarpicker:'live/index/sh000510/day',ixstarselected:'pool/stars',
              ixstarflow:'live/index/sh000510/day',ixstarmini:'live/index/cs950125/day',ixstarcase:'strategies/macd',
              ixpick:'live/index/sh000001/day',ixdark:'live/index/sh000510/day',
              ixcustom:'live/list/memory',ixempty:'live/index/sz399106/week',ixfind:'live/index/sh000300/day',
              ixdepth:'live/index/sh000510/day',ixback:'live/list/memory',ixsearch:'live/list/my',
              ixdup:'live/list/memory',ixnew:'live/quote/600000/day',ixcompany:'live/index/sh000001/day',
              ixetf:'live/index/sh000300/day',ixfromlist:'live/list/my',ixchart:'live/index/sh000680/day',
              ixfilter:'live/index/cn980115/day',ixunchecked:'live/list/memory',ixstatus:'live/index/hkHSTECH/day',ixall:'live/list/memory',
              ixclose:'live/index/cs931723/day',ixoffline:'live/index/cs931743/day',ixrestore:'live/list/memory',
              ixquick:'live/list/my',ixbrief:'live/index/sh000510/day',hkall:'live/list/hk',hkgem:'live/list/hk/gem',hkfocus:'live/list/hk/focus',
              hklast:'live/list/hk',hkfind:'live/list/hk',hkempty:'live/list/hk',hkerror:'live/list/hk',
              hkreturn:'live/list/hk',hkrank:'live/list/hk/gem',quotehk:'live/list/my',quotehkonly:'live/list/my',quotehkmemory:'live/list/memory',
              quotehkhide:'live/list/my',quotehkdetail:'live/list/my',quotehknone:'live/list/my',
              quotehksearch:'live/list/my',quotehkreset:'live/list/my',quotesort:'live/list/memory',quotegrid:'live/list/my',quotenight:'live/list/memory',
              quotecols:'live/list/memory',quotecompact:'live/list/memory',quoteback:'live/list/memory',quotelong:'live/list/my',
              quoteedit:'live/list/my',storagedark:'storage',chartsettings:'live/688825/week/memory',paneedit:'live/600519/day/my',
              zoomweek:'live/688825/week/memory',tiny:'live/688825/month/memory',allbars:'live/600519/day/my',
              multiday:'live/300308/day/optics',fullchart:'live/300308/day/optics',
              linepanes:'live/600519/line/my',signalreplay:'replay/000829/2021-07-30'}
            const page=scenes[mode]||({factor:'strategies/momentum',factorform:'strategies/lowvol',cross:'strategies/cross',
                factorcase:'strategies/lowvol',lowtest:'test',lowscan:'test',factorcompare:'test',
                locate:'live/300502/day/optics',replayband:'replay/300502/2026-06-11',hfq:'live/600519/day/000016',rights:'live/300502/day/optics',replayrights:'replay/600519/2026-12-18',night:'live/300308/day',proof:'cases',trades:'test',fees:'test',guide:'live',depth:'live/688825/day',weights:'pool/000001',groups:'live/601318/day/000016',labnight:'strategies',labform:'strategies',saved:'strategies',save:'strategies',indices:'live/600519/day/000016',list:'live',tech:'pool/optics',minute:'live/300308/m15/optics',more:'live',signal:'live/300308/day/optics',signalflow:'live/600519/day/000016'})[mode]||mode
            history.replaceState(null,'','#'+page)
            if(mode==='proof')S.caseTab='validation'
            if(mode==='trades')S.tab='compare'
            if(mode==='ixwindow'){S.zoom=61;S.shown.equal=true}
            if(mode==='ixdense')localStorage.setItem('gl.quoteGrid.v1',JSON.stringify({compact:true,mode:'value'}))
            const override={ixplaysar:'sar',ixplaymulti:'multi',ixplayconnors:'connors',ixreplayext:'trix',ixreplaykc:'keltner'}[mode]
            if(override){
              const info=await api('info'),original=window.fetch.bind(window)
              info.settings={...info.settings,model:override,filters:'g'}
              window.fetch=(url,...args)=>url==='/api/info'?Promise.resolve(Response.json(info)):original(url,...args)
            }
            const scope=page.split('/')[2]
            const cfg={
                ixoil:{panels:['volume','macd'],size:'compact',count:80},ixdarkquote:{panels:['volume'],count:60},
                linepanes:{panels:['volume','amount']},zoomweek:{count:8,style:'hollow',panels:['volume','macd']},
                tiny:{count:1,panels:[],main:'none'},allbars:{count:0,main:'none',panels:['volume']},
                chartsettings:{count:8},paneedit:{panels:['volume','macd','rsi','cci']},
                signal:{panels:['activity'],signals:true},signalflow:{panels:['flow'],signals:true},
                multiday:{panels:['volume','macd','kdj'],main:'boll',size:'compact',signals:true},
                fullchart:{panels:['volume','macd','rsi'],main:'ema',count:140},
            }[mode]
            if(cfg)localStorage.setItem('gl.view.'+scope,JSON.stringify(cfg))
            if(mode==='multiday')document.documentElement.classList.add('dark')
            if(mode.startsWith('ix')){
              const {personal}=await import('./watchlist.js')
              personal.request=async obj=>{if(obj.action!=='watchRead')throw Error('read-only fixture');return {codes:['600519','588170','000001','00700','00981'],revision:'fixture'}}
              if(['ixfolders','ixfolderlist','ixcompare','ixcomparedark','ixbatch','ixbatchstart','ixlayout','ixdetailwide','ixlarge'].includes(mode)){
                const codes=['601857','603986','688825','688008','300308']
                const folders=[{id:'gchip',name:'存储与光模块',codes:codes.slice(1)},{id:'gfollow',name:'重点跟踪',codes:codes.slice(0,3)}]
                personal.request=async obj=>{if(obj.action!=='watchRead')throw Error('read-only fixture');return {codes,folders,revision:'fixture'}}
                if(mode==='ixcomparedark')localStorage.setItem('gl.theme','dark')
                if(['ixdetailwide','ixlarge'].includes(mode))localStorage.setItem('gl.layout.v1',JSON.stringify({font:'large',colors:'green',left:300,right:230}))
              }
              if(['ixsettingsdark','ixsettingslive'].includes(mode)){
                localStorage.setItem('gl.theme','dark')
                localStorage.setItem('gl.poll',JSON.stringify({delay:10,auto:true}))
                localStorage.setItem('gl.view.day',JSON.stringify({panels:['volume','macd','rsi'],size:'compact',count:88}))
              }
              if(['ixdark','ixstarsdark','ixmatchday','ixmatchnone','ixlabdark','ixreverse','ixmatchbase','ixplaysar','ixfindrule','ixoil','ixdarkquote'].includes(mode))document.documentElement.classList.add('dark')
              if(mode.startsWith('ixstar')&&!['ixstarzero','ixstarsnone'].includes(mode)){
                const {starKeys}=await import('./stars.js')
                localStorage.setItem(starKeys.indices,JSON.stringify(['sh000510','sh000001','sz399006','hkHSTECH','sh000680','sh000300','sz399001','cs931723']))
                localStorage.setItem(starKeys.strategies,JSON.stringify(['cross','momentum','macd','composite','rsi']))
                let codes=['600519','588170','000001','563800','00700','00981','159338','300308','603986','300502','159516','159995','563360']
                personal.request=async obj=>{
                  if(mode==='ixstarmove'&&obj.action==='watchSave')codes=obj.codes
                  else if(obj.action!=='watchRead')throw Error('read-only fixture')
                  return {codes,revision:'fixture'}
                }
              }
              if(mode==='ixcustom')localStorage.setItem('gl.indices',JSON.stringify(['sz399001','hkHSI','sh000510','cn980115','cn980138','sh000680']))
              if(mode==='ixunchecked')localStorage.setItem('gl.indices','[]')
              if(mode==='ixall')localStorage.setItem('gl.indices',JSON.stringify((await api('info')).benchmarks.map(i=>i.symbol)))
              if(mode==='ixrestore'){
                const {saveChoices,moveIndex}=await import('./markettools.js')
                saveChoices(moveIndex(['sh000001','sz399006','hkHSI','cn980138'],'hkHSI',-1))
              }
              if(mode==='ixoffline'){
                const original=window.fetch
                window.fetch=(path,...args)=>String(path).startsWith('/api/index-')?Promise.reject(Error('行情源暂不可用')):original(path,...args)
              }
            }
            if(mode.startsWith('hk')){
              const {personal}=await import('./watchlist.js')
              personal.request=async obj=>{if(obj.action!=='watchRead')throw Error('read-only fixture');return {codes:['600000'],revision:'fixture'}}
              if(mode==='hkgem')document.documentElement.classList.add('dark')
              if(mode==='hkerror'){
                const original=window.fetch
                window.fetch=(path,...args)=>path==='/api/hk-names'?Promise.reject(Error('offline')):original(path,...args)
              }
            }
            if(mode.startsWith('quotehk')){
              const {personal}=await import('./watchlist.js')
              const codes=mode==='quotehknone'?['00700']:['600519','000001','688981','00700','00981','01810']
              personal.request=async obj=>{if(obj.action!=='watchRead')throw Error('read-only fixture');return {codes,revision:'fixture'}}
            }
            if(mode==='quotelong'){
              const {personal}=await import('./watchlist.js')
              const info=await api('info')
              const codes=[...new Set(Object.values(info.groups).flat().map(r=>r.code))]
              personal.request=async obj=>{if(obj.action!=='watchRead')throw Error('read-only fixture');return {codes,revision:'fixture'}}
            }
            const app=await import('./app.js')
            if(mode.startsWith('ix')){
              const find=s=>document.querySelector(s)
              const when=(selector,run)=>{
                if(!find(selector)){setTimeout(()=>when(selector,run),75);return}
                run(find(selector))
              }
              if(mode==='ixbatch')when('#gridRows',async()=>{
                const {showBatch}=await import('./studies.js')
                await showBatch()()
              })
              if(['ixsettingslive','ixsettingsprice'].includes(mode))when('#chartControls .chart-tools',async()=>{
                const {showPreferences}=await import('./preferences.js')
                showPreferences('chart',()=>{})
              })
              if(mode==='ixsort')when('.lab-sheet',async sheet=>{
                const {labAction}=await import('./strategies.js')
                sheet.open=true
                await labAction('labOrder','drawdown')
                sheet.scrollIntoView({block:'start'})
              })
              if(mode.startsWith('ixtry')&&mode!=='ixtrylink'){
                const {matchAction}=await import('./matcher.js')
                when('.match-launch',async()=>{
                  const saved=localStorage.getItem('gl.view.day')
                  await matchAction('matchCurrent')
                  const key=mode==='ixtrytrix'?'trix':'macd'
                  matchAction('matchFocus',key)
                  matchAction('matchStudy',key)
                  when('.match-trial',()=>{
                    if(mode==='ixtryswitch')liveAction('neighbor','1')
                    if(mode==='ixtryline'||mode==='ixtryexit')liveAction('endStudy','')
                    setTimeout(()=>{
                      if(localStorage.getItem('gl.view.day')!==saved)document.body.textContent='ERROR · modified saved chart'
                    },500)
                  })
                })
              }
              if(['ixfindhome','ixfindstock','ixfindrule'].includes(mode)){
                when('.find-open',()=>app.quickFind(mode==='ixfindrule'?'动量':mode==='ixfindstock'?'000001':''))
              }
              if(mode.startsWith('ixmatch')&&mode!=='ixmatchlive'){
                const {matchAction}=await import('./matcher.js')
                if(mode==='ixmatchpick')when('.lab-list',()=>matchAction('matchPick'))
                else when('.match-launch',async()=>{
                  await matchAction('matchCurrent')
                  if(['ixmatchopts','ixmatchbase','ixmatch3y','ixmatchcustom','ixmatchgap'].includes(mode)){
                    matchAction('matchConfig')
                    if(mode==='ixmatchbase')matchAction('matchCatalog','base')
                    else if(mode==='ixmatch3y')matchAction('matchPeriod','3y')
                    else{
                      matchAction('matchPeriod','custom')
                      find('#matchFrom').value=mode==='ixmatchgap'?'2025-06-01':'2023-01-01'
                      find('#matchTo').value='2025-12-31'
                    }
                    if(mode!=='ixmatchopts')await matchAction('matchApply')
                  }
                  const tab={ixmatchroll:'rolling',ixmatchbase:'rolling',ixmatchday:'day',ixmatchrule:'rule',ixmatchtrades:'trades'}[mode]
                  if(tab)matchAction('matchTab',tab)
                  if(mode==='ixmatchexits'){
                    matchAction('matchTab','rule')
                    find('.match-exits').open=true
                    find('.match-exits').scrollIntoView({block:'nearest'})
                  }
                  if(mode==='ixmatchall')matchAction('matchList','all')
                  if(mode==='ixmatchmethod')matchAction('matchMethod')
                })
              }
              if(mode.startsWith('ixstar')){
                const {showStars,toggleStar}=await import('./starred.js')
                if(mode==='ixstarselected')when('#poolBody tr',()=>showStars('watch/pool'))
                if(mode==='ixstarscope')when('.fund-row',()=>{liveAction('etfTab','stars');showStars('funds/sh000510')})
                if(mode==='ixstarpicker')when('.idx-row',()=>{liveAction('idxTab','stars');liveAction('chooseIndices','')})
                if(mode==='ixstarflow')when('.idx-row',async()=>{
                  const {indexStars,moveItem}=await import('./stars.js')
                  await toggleStar('indexStar','sh000905')
                  indexStars.reorder(moveItem(indexStars.ids,'sh000905',-6))
                  await toggleStar('indexStar','cs931723')
                  liveAction('idxTab','stars')
                })
                if(['ixstars','ixstarsdark','ixstarsort','ixstarsnone','ixstarfunds'].includes(mode))when('.idx-row',()=>{
                  liveAction('idxTab','stars')
                  if(mode==='ixstarfunds')liveAction('etfTab','stars')
                  if(mode==='ixstarsort')showStars('indices')
                })
                if(mode==='ixstarzero')when('.idx-row',()=>showStars('indices'))
                if(mode==='ixstarlist')when('#gridRows tr',()=>showStars('watch'))
                if(mode==='ixstarlablist')when('.lab-list',()=>showStars('strategies'))
                if(mode==='ixstarfind')when('#watchInput',input=>{input.focus();input.value='上证';suggestions()})
                if(mode==='ixstarmove')when('#gridRows tr',async()=>{
                  const {editWatch}=await import('./live.js')
                  await editWatch('reorder',['159338','563800','588170'])
                  showStars('funds')
                })
              }
              if(mode==='ixpick'||mode==='ixstarpick')when('.idx-row',()=>liveAction('chooseIndices',''))
              if(mode==='ixquick')when('#watchInput',input=>{
                input.focus();input.value='中际旭创';suggestions()
                when('#suggest [data-v="300308"]',()=>liveAction('openResult','300308'))
              })
              if(mode==='ixdepth')when('.fund-row',()=>{
                liveAction('selectTicker','563800');liveAction('fundTab','depth')
              })
              if(mode==='ixfind'||mode==='ixcompany')when('#idxFind',input=>{
                input.focus();input.value=mode==='ixfind'?'588170':'浦东发展银行';liveChange('idxFind',input.value)
              })
              if(mode==='ixsearch'||mode==='ixdup')when('#watchInput',input=>{
                input.focus();input.value=mode==='ixsearch'?'中芯国际':'000001';suggestions()
              })
              if(mode==='ixetf')when('.idx-row',()=>liveAction('openIndex','sh000510/563800'))
              if(mode==='ixback'||mode==='ixfromlist')when('#gridRows tr',()=>{
                liveAction('openIndex','sh000300')
                if(mode==='ixback')when('.idx-row',()=>liveAction('watchHome',''))
              })
              if(mode==='ixchart')when('#tape svg',()=>chartSettings({scope:'day',fund:'index',cfg:loadProfile('day','index'),view:windowOf(1600,90),apply(){}}))
              if(mode==='ixfilter')when('.idx-row',()=>liveChange('idxSection','科技'))
            }
            if(['hkfind','hklast','hkreturn','hkrank','hkempty'].includes(mode)){
              const loaded=()=>{
                if(!document.querySelector('.hk-pager')){setTimeout(loaded,40);return}
                if(['hkfind','hkempty'].includes(mode)){
                  const text=mode==='hkfind'?'腾讯':'no match zzzz'
                  document.querySelector('#hkQuery').value=text
                  liveChange('hkQuery',text)
                }
                if(mode==='hklast')liveChange('hkPage',9999)
                if(mode==='hkrank')liveAction('watchSort','amount')
                if(mode==='hkreturn'){
                  liveAction('hkStep','1')
                  const code=document.querySelector('#gridRows tr').dataset.v
                  liveAction('selectTicker',code)
                  liveAction('watchHome','')
                }
              }
              loaded()
            }
            if(mode.startsWith('quotehk')&&mode!=='quotehknone'){
              const market=()=>{
                if(!document.querySelector('#showHK')){setTimeout(market,50);return}
                liveChange('showHK',true)
                if(mode==='quotehkonly')liveAction('market','hk')
                if(mode==='quotehkdetail'||mode==='quotehkhide'){
                  liveAction('selectTicker','00981')
                  if(mode==='quotehkhide')liveChange('showHK',false)
                }
                if(mode==='quotehkreset'){
                  liveAction('watchSort','pb')
                  liveAction('watchSort','')
                }
                if(mode==='quotehksearch'){
                  const input=document.querySelector('#watchInput')
                  input.value='中芯国际';suggestions()
                }
              }
              market()
            }else if(mode.startsWith('quote')&&mode!=='quotehknone'){
              const ready=()=>{
                const key=document.querySelector('#gridHead')
                if(!key?.firstElementChild||!document.querySelector('.q-table td.q-price:not(.is-blank)')){
                  setTimeout(ready,80);return
                }
                if(mode==='quotecols')liveAction('gridSettings','')
                if(mode==='quoteedit')liveAction('manage','')
                if(['quotenight','quotesort','quotecompact','quoteback'].includes(mode)){
                  liveAction('gridMode','value')
                  liveAction('watchSort','pe')
                  liveAction('watchSort','pe')
                  if(['quotecompact','quoteback'].includes(mode)){
                    liveAction('selectTicker','688825')
                    liveAction('period','day')
                    if(mode==='quoteback')liveAction('watchHome','')
                  }
                }
                if(mode==='quotelong'){
                  const sc=document.getElementById('quoteScroll')
                  sc.scrollTop=580
                  const prior=sc.scrollTop
                  liveAction('selectTicker','300502')
                  liveAction('watchHome','')
                  if(document.getElementById('quoteScroll').scrollTop!==prior)document.body.textContent='scroll restoration failed'
                }
              }
              ready()
            }
            if(['chartsettings','paneedit','fullchart'].includes(mode)){
              const ready=()=>{
                const input=document.getElementById('barCount')
                if(!input?.value){setTimeout(ready,75);return}
                if(mode==='fullchart'){expandChart(document.querySelector('.middle'));return}
                chartSettings({scope,view:windowOf(+input.max,+input.value),cfg:loadProfile(scope),
                    panelsFirst:mode==='paneedit',apply:()=>{}})
              }
              ready()
            }
            if(['lowtest','lowscan','factorcompare','factorcase'].includes(mode)){
              const wait=async()=>{
                if(!S.info){setTimeout(wait,35);return}
                const cfg=await api('validate',{...S.params,model:'lowvol'})
                S.lastStudy=S.params;S.params=cfg
                S.scenario='models'
                S.tab=mode==='lowscan'?'scan':mode==='factorcompare'?'compare':'trades'
                const data=await api('run',cfg)
                S.data=data
                if(mode==='factorcase'){
                  S.trade=data.trades[0]
                  location.hash='replay/'+S.trade.code+'/'+S.trade.signal
                }else{
                  if(mode==='factorcompare')S.compare=await api('compare',cfg)
                  ;(await import('./dashboard.js')).renderTest()
                }
              }
              wait()
            }
            if(mode==='replayband'){
              const wait=async()=>{
                if(!S.stock||!document.querySelector('#candles svg')){setTimeout(wait,55);return}
                S.params={...S.params,model:'breakout',filters:'g'}
                S.adjust='qfq'
                ;(await import('./cases.js')).renderReplay(S.epoch)
              }
              wait()
            }
            if(['hfq','rights','replayrights','locate'].includes(mode)){
              const wait=async()=>{
                if(!document.querySelector(mode==='replayrights'?'#candles svg':'#tape svg')){setTimeout(wait,80);return}
                if(mode==='hfq')(await import('./live.js')).liveChange('basis','hfq')
                if(mode==='rights')liveAction('distribution','')
                if(mode==='locate')liveAction('locateAction','2026-06-11')
                if(mode==='replayrights')(await import('./cases.js')).caseAction('distribution','2026-12-18')
              }
              wait()
            }
            if(['labform','saved','save','factorform'].includes(mode)){
              const wait=async()=>{
                if(!S.lab){setTimeout(wait,40);return}
                if(['labform','factorform'].includes(mode))(await import('./settings.js')).form(S.lab,'lab')
                else (await import('./presets.js')).planAction(mode==='save'?'planSave':'planList','')
              }
              wait()
            }
            if(mode==='more'||mode==='tech'){
              const wait=async()=>{if(!S.info||mode==='tech'&&!document.getElementById('poolBody')){setTimeout(wait,40);return}
                if(mode==='tech')(await import('./pool.js')).poolAction('poolView','study')
                if(mode==='more')(await import('./app.js')).more()
              }
              wait()
            }
            if(mode==='groups'){
              const wait=()=>{if(S.info)liveAction('groupInfo','');else setTimeout(wait,40)}
              wait()
            }
            if(mode==='fees'||mode==='guide'){
              const wait=()=>{if(S.info)settingsAction(mode==='fees'?'settings':'about');else setTimeout(wait,40)}
              wait()
            }
            """
            self.send_bytes(script.encode(),"text/javascript")
        else:
            return super().dispatch(post)


if __name__=="__main__":
    server=RenderHTTP(("127.0.0.1",8877),RenderOnly)
    server.hosts={"127.0.0.1:8877"}
    try:
        server.serve_forever()
    finally:
        server.server_close()
