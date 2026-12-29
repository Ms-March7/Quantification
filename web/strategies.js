import {S,benchmarkGap,category,categories,families,family,isFactor,frequency,ext,$,api,button,cash,css,date,empty,esc,icon,loading,main,notify,num,pageTitle,pct,segment,signed,tag,tone} from './ui.js'
import {area,shade,watchPlot,plot,ticks,txt,line,path,grid,dash,poly,dot,pos} from './charts.js'
import {starButton,strategyStars} from './stars.js'
import {researchLink} from './diagnostics.js'
import {savedItems,sameConfig} from './presets.js'

export const descriptions={
  turtle:['海龟系统二 · 55 / 20','收盘高于此前 55 个交易日的最高价。','收盘跌破此前 20 个交易日的最低价。','仅取多头通道规则，改为收盘确认。未模拟原系统的加仓、头寸与止损管理。'],
  sar:['抛物线 · 0.02 / 0.20','下行时，日内最高价升破 SAR，方向转多。','上行时，日内最低价跌破 SAR。','盘后确认方向变化。遇到震荡行情，频繁翻向可能累积交易成本。'],
  elder:['脉冲系统 · 13 日','EMA13 与 MACD 柱同时上升，首次转为多头。','EMA13 与 MACD 柱同时下降。','两项方向不同则保留原状态。这里把脉冲颜色转为交易规则，未加入周线过滤。'],
  connors:['短期回调 · 2 / 5 / 200','收盘高于 200 日均价、低于 5 日均价，且两日 RSI 低于 5。','收盘高于 5 日均价，或低于 200 日均价。','只在长期均线之上寻找超跌。极端读数可能持续，急跌时仍可能亏损。'],
  mom63:['绝对动量 · 63 日','近 63 个交易日复权收益率由非正转正。','同一收益率由非负转负。','只比较自身的前后价格。窗口起点大涨或大跌也会改变信号。'],
  multi:['方向共识 · 21 / 63 / 126','近 21、63 和 126 个交易日的复权收益率同时为正。','三个周期中至少两个的收益率不再为正。','要求三个周期方向一致，入场可能较晚，也可能在盘整期间频繁退出。'],
  tsi:['真实强度 · 25 / 13','价格变动与其绝对值分别做两次 EMA 平滑，二者比值上穿零线。','真实强度指数下穿零线。','两次平滑会减弱短线波动，也会延迟趋势转向信号。'],
  kst:['四档动量 · 9 日信号','平滑 10、15、20、30 日涨幅，按 1 至 4 加权求和。KST 上穿自身 9 日均线。','KST 下穿自身 9 日均线。','长周期涨幅权重更高。多次平滑可能错过较快的反弹。'],
  williams:['区间位置 · 14 日','威廉 %R 从 −80 或以下向上穿过 −80。','威廉 %R 从 −20 或以上向下穿过 −20。','股价可能长时间贴近区间低点，首次回升不代表底部已经形成。'],
  stochrsi:['随机强弱 · 14 / 14','把 RSI(14) 在近 14 日的相对位置换算到 0 至 100，向上穿过 20。','随机 RSI 向下穿过 80。','指标衡量 RSI 的相对位置。对小幅波动敏感，震荡时交易较多。'],
  bias:['均线偏离 · 6 日','收盘相对 6 日均价的乖离率从 −6% 或以下回到 −6% 与 0 之间。','收盘回到均线或以上，或乖离率再度低于 −6%。','固定阈值未按个股波动率调整。低波动品种可能很少触发。'],
  streak:['连跌反弹 · 3 / 10','至少连续 3 日收跌后首次收涨，且收盘仍低于 10 日均价。','收盘回到 10 日均价或以上，或跌破此前 5 日最低价。','一次收涨可能只是暂时反弹，向下跳空可能扩大亏损。'],
  reversal:['短期反转 · 每月','月末按刚结束月份的复权涨跌幅从低到高排名，优先选择排名靠前的股票。','下月末重新排名，保留仍入选的持仓，卖出落选股。','跌幅靠前的股票可能继续下跌。若全部上涨，也会选当月涨幅较小的股票。'],
  aroon:['高低点时距 · 25 日','近期高点比低点更近，Aroon 上线 ≥ 70 且下线 ≤ 30。','下线超过上线。','只测新高和新低出现的时间，不能反映涨跌幅度。'],
  roc:['变化率 · 20 日','20 日涨幅上穿 3%。','20 日涨幅下穿 0%。','大幅波动的旧价格移出计算窗口时，也可能触发信号。'],
  trix:['三重指数平滑 · 15 / 9','三重 15 日 EMA 的单日变化率上穿其 9 日指数均线。','变化率下穿信号线。','多次平滑能削弱短期噪声，也会放大转向时的滞后。'],
  kama:['自适应均线 · 10 / 2 / 30','收盘站在上行的 KAMA 之上。','收盘落到下行的 KAMA 之下。','按 10 日净变化与路径长度的比值调整速度，急跌时仍可能反应较慢。'],
  supertrend:['超级趋势 · 10 日 × 3','收盘突破跟随上轨，趋势转多。','收盘跌破跟随下轨。','以高低价中点和 3 倍 ATR 构造跟随轨道，跳空可能扩大损失。'],
  keltner:['波动通道 · 20 / 10','收盘突破 20 日 EMA 加 2 倍 10 日 ATR 的上轨。','收盘跌破 20 日 EMA。','放量跳空后通道可能变宽，回到中线时已有明显回撤。'],
  chandelier:['波动止盈 · 22 日 × 3','收盘同时高于 22 日 EMA 和吊灯线。','收盘低于 22 日最高价减去 3 倍 22 日 ATR。','吊灯线按滚动高点重算，波动放大时也可能下移。'],
  nr7:['窄幅突破 · 7 / 10','昨日振幅为近 7 日最小，今日收盘突破昨高并高于 10 日均价。','收盘跌破 10 日均价。','这里的振幅取日内高低价差，区间收窄后也可能出现假突破。'],
  mfi:['资金流量 · 14 日','MFI 从 20 或以下向上穿过 20。','MFI 从 80 或以上向下穿过 80。','用典型价和成交量估算强弱，无法识别真实资金流向。'],
  cmf:['蔡金资金流 · 20 日','20 日 CMF 首次超过 0.05。','CMF 降至 −0.05 以下。','以收盘在日内区间的位置加权成交量，可能忽略隔夜跳空。'],
  force:['劲道指数 · 2 / 13','13 日劲道为正，2 日劲道从非正转正。','13 日劲道转负。','价差与成交量相乘，单日放量可能长时间影响判断。'],
  emv:['简易波动 · 14 / 20','14 日 EMV 上穿零轴且收盘站上 20 日均价。','14 日 EMV 低于零。','用区间中点移动、日内振幅和成交量估算，低成交量可能放大读数。'],
  macd:['双线交叉 · 12 / 26 / 9','从第 34 根日 K 起，DIF 上穿信号线 DEA。','DIF 下穿 DEA。','指数均线会滞后，横盘时频繁交叉容易增加成本。'],
  dmi:['方向强度 · 14 日','ADX 至少为 25，且正方向线 +DI 高于 −DI，首次满足时进入。','−DI 高于 +DI，或 ADX 降到 20 以下。','ADX 只衡量趋势强弱，方向来自 +DI 和 −DI。'],
  donchian:['前高前低 · 20 / 10','收盘价首次突破此前 20 个交易日的最高价。','收盘价跌破此前 10 个交易日的最低价。','通道不含当日。连续跳空或封板可能使信号无法成交。'],
  obv:['量价确认 · 20 日','OBV 首次超过过去 20 日的最高值，同时收盘站上 20 日均线。','OBV 跌破自身 20 日均线。','按收盘涨跌方向累计成交量，无法区分真实买卖方。'],
  rsi:['相对强弱 · 14 日','RSI 从 30 或以下回升到 30 以上。','RSI 从 70 或以上回落到 70 以下。','持续下跌后可能多次短暂反弹。强势行情中 RSI 也可能长期在高位。'],
  kdj:['随机指标 · 9 / 3 / 3','K 线上穿 D 线，先用 9 日区间计算 RSV，再逐日平滑。','K 线下穿 D 线。','J 线用于观察偏离，单独越过 0 或 100 不触发交易。'],
  cci:['顺势指标 · 20 日','CCI 从 −100 或以下向上穿过 −100。','CCI 从 100 或以上向下穿过 100。','使用典型价格偏离均值的程度，极端行情中偏离可能延续。'],
  boll:['均值回归 · 20 日','前收盘在下轨或以下，今日收盘重回下轨与中轨之间。','收盘触及中轨或更高，或再次跌破下轨。','上下轨距离 20 日均价各 2 个总体标准差。单边下行时回归可能失效。'],
  momentum:['趋势延续 · 每月','跳过最近一个月，按此前 11 个月复权涨幅从高到低选股。','月末更新名单，保留仍入选的持仓，卖出落选股。','趋势突然反转时，排名可能来不及反映变化。'],
  lowvol:['波动控制 · 每季','过去 252 个交易日的日收益波动率越低，排名越靠前。','季末更新名单，留下仍入选的股票，卖出落选股。','低波动组合可能集中在少数行业，在快速上涨时也可能跑输。'],
  high52:['相对强度 · 每月','收盘价除以近 252 个交易日最高收盘价，按比例从高到低选股。','月末更新名单，落选时退出，入选时无需突破新高。','股价接近前高可能延续趋势，也可能反转。换手率会影响净收益。'],
  confirm:['趋势确认','加权价站上复合均线，K 线满足向上确认，首次转强记 G。','加权价回到均线下方并满足向下确认。','同时看前一日高低点和当日实体，信号会晚于简单穿线。'],
  composite:['均线交叉','加权价从复合均线下方或线上穿到上方。','加权价从线上或上方穿到下方。','以 3、7、13、27 日均价的平均值作参照，震荡时容易反复切换。'],
  band:['趋势通道','收盘价首次高于 10 日均价的 103%。','收盘价低于 10 日均价的 97%。','上下轨之间维持原方向，反转时可能滞后。'],
  breakout:['区间突破','收盘价高于此前 5 个交易日的最高价。','收盘价低于此前 5 个交易日的最低价。','以此前区间的极值为门槛，开盘跳空可能改变实际成交价。'],
  cross:['均线交叉','5 日均线上穿 10 日均线。','5 日均线下穿 10 日均线。','比较两条收盘均线，转折后仍需要多日价格确认。'],
  fast:['价格穿线','收盘价从下方或线上穿过 5 日均线。','收盘价从上方或线上跌破 10 日均线。','持仓中重复出现的 G 不加仓，同日冲突时以 S 为准。']
}
const indicatorDoc='https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/'
const reference=(label,href,source='Fidelity')=>[source+' · '+label,href.startsWith('https://')?href:indicatorDoc+href,'参考指标定义。买卖条件和持仓限制由本项目设定，可在复盘中逐日核对。']
const chartSchool=(name,slug,group='technical-indicators')=>reference(name,'https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/'+group+'/'+slug,'StockCharts')
export const sources={
  turtle:['Curtis Faith · 海龟规则','https://therobusttrader.com/wp-content/uploads/OriginalTurtle-Trading-Rules.pdf#page=23','采用系统二的 55 日入场和 20 日退出。统一按下一交易日开盘执行，只做多，不加仓。'],
  sar:['Welles Wilder · SAR','https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-overlays/parabolic-sar','采用 0.02 步长，上限 0.20，约束于前两日高低点。以首两日收盘方向初始化，转空时只平仓。'],
  elder:['Alexander Elder · 脉冲系统','https://chartschool.stockcharts.com/table-of-contents/chart-analysis/chart-types/elder-impulse-system','沿用 EMA13 和 MACD 柱的方向。项目将转绿和转红简化为入场与退出信号。'],
  connors:['Larry Connors · RSI(2)','https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/rsi-2','参考 RSI(2) 与 200 日趋势条件。项目增加跌破长期均线退出，次日开盘执行。'],
  mom63:['AQR · Time Series Momentum','https://www.aqr.com/insights/research/journal-article/time-series-momentum','参考自身过去收益方向，改用 63 个交易日的个股收益。未扣无风险利率，不做空或波动率配仓。'],
  multi:['AQR · 多周期趋势','https://www.aqr.com/insights/research/journal-article/a-century-of-evidence-on-trend-following-investing','借鉴多周期趋势思路。21、63、126 日窗口和投票条件由项目设定。'],
  tsi:chartSchool('TSI','true-strength-index'),
  kst:chartSchool('KST','prings-know-sure-thing-kst'),
  williams:chartSchool('Williams %R','williams-r'),
  stochrsi:chartSchool('StochRSI','stochrsi'),
  bias:['山东大学 · 乖离率','https://www.econ.sdu.edu.cn/jrtzx/info/1386/25057.htm','按收盘价相对移动均线的偏离计算。6 日窗口和 −6% 阈值由项目设定。'],
  streak:['TradingMarkets · 连跌天数','https://tradingmarkets.com/glossary/days_in_a_row','参考连续下跌天数的定义。首涨确认、均线和退出条件均由项目设定。'],
  reversal:['Kenneth R. French · 短期反转','https://mba.tuck.dartmouth.edu/Pages/Faculty/Ken.French/Data_Library/det_st_rev_factor.html','参考上月收益排序。在固定 A 股池中只买入排名靠前的一端，省去市值分层和空头组合。'],
  aroon:chartSchool('Aroon','aroon'),
  roc:chartSchool('ROC','rate-of-change-roc'),
  trix:chartSchool('TRIX','trix'),
  kama:chartSchool('KAMA','kaufmans-adaptive-moving-average-kama','technical-overlays'),
  supertrend:reference('超级趋势','https://www.tradingview.com/support/solutions/43000634738-supertrend/','TradingView'),
  keltner:chartSchool('肯特纳通道','keltner-channels','technical-overlays'),
  chandelier:chartSchool('吊灯止盈','chandelier-exit','technical-overlays'),
  nr7:reference('NR7','https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/narrow-range-day-nr7','StockCharts'),
  mfi:chartSchool('MFI','money-flow-index-mfi'),
  cmf:chartSchool('CMF','chaikin-money-flow-cmf'),
  force:chartSchool('劲道指数','force-index'),
  emv:chartSchool('EMV','ease-of-movement-emv'),
  macd:reference('MACD','macd'),
  rsi:reference('RSI','RSI'),
  boll:reference('布林带','bollinger-bands'),
  cci:reference('CCI','cci'),
  obv:reference('OBV','obv'),
  dmi:reference('ADX 与方向指标','https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-indicators/average-directional-index-adx','StockCharts'),
  kdj:reference('KDJ 随机指标','https://support.futunn.com/topic149?from_platform=1&lang=zh-cn','富途'),
  donchian:reference('唐奇安通道','https://www.incrediblecharts.com/indicators/donchian_channels.php','Incredible Charts'),
  momentum:['Kenneth R. French · 动量因子','https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/data_library/det_mom_factor.html','沿用 12−1 个月的排序窗口，只做多，不使用市值分层和多空组合。'],
  lowvol:['标普道琼斯 · 低波动指数方法','https://www.spglobal.com/spdji/en/documents/methodologies/methodology-sp-low-volatility-indices.pdf#page=11','参考一年波动率排序。使用固定 A 股池和等额新仓，未采用指数的波动率倒数权重。'],
  high52:['George & Hwang · 2004','https://onlinelibrary.wiley.com/doi/10.1111/j.1540-6261.2004.00695.x','使用距近一年收盘高点的相对位置。改为月度多头组合，不构造空头或重叠持仓。']
}
const motif={
  turtle:['M2 17L7 12L12 15L17 7L22 3','M2 9H16V5H22 M2 20H12V18H22'],
  sar:['M2 16L7 18L11 12L16 10L22 4','M2 9H3 M6 11H7 M10 19H11 M15 16H16 M20 12H21'],
  elder:['M2 16Q9 18 14 10T22 5','M3 12V13 M7 12V16 M11 12V14 M15 12V9 M19 12V6'],
  connors:['M2 5L7 10L10 9L14 19L19 10L22 9','M2 16L22 12 M2 21H22'],
  mom63:['M2 19L7 17L12 10L15 13L21 4','M2 12H22'],
  multi:['M2 19L8 17L13 11L17 13L22 4','M2 14L11 12L22 7 M2 10L22 9'],
  tsi:['M2 17Q7 21 12 12T22 6','M2 12H22'],
  kst:['M2 17Q7 5 12 12T22 4','M2 10Q9 15 13 13T22 9'],
  williams:['M2 7L6 9L10 19L15 14L17 6L22 9','M2 6H22 M2 17H22'],
  stochrsi:['M2 9L6 3L10 18L13 20L18 4L22 11','M2 7H22 M2 17H22'],
  bias:['M2 9L6 11L9 19L12 17L17 8L22 7','M2 10H22 M2 16H22'],
  streak:['M2 5L7 9L12 14L16 19L22 10','M2 9L22 12 M3 21H22'],
  reversal:['M2 5L7 10L12 19L17 15L22 6','M2 8L12 13L22 9'],
  aroon:['M3 18L7 15V10L11 13V7L17 11V4L21 7','M3 4L8 10V6L14 15V10L21 20'],
  roc:['M2 17L7 19L10 10L13 15L18 5L22 7','M2 12H22'],
  trix:['M2 17C8 17 8 5 14 7S18 16 22 14','M2 12C6 18 10 12 13 10S19 7 22 11'],
  kama:['M2 18Q7 18 10 14T16 8L22 6','M2 15L6 12L10 16L14 4L18 9L22 3'],
  supertrend:['M2 6H8V10H12M12 19H16V15H22','M2 11L7 17L11 14L16 6L19 9L22 4'],
  keltner:['M2 14L6 13L10 16L14 9L17 12L22 3','M2 7L10 9L22 6M2 19L11 21L22 17'],
  chandelier:['M2 17L7 9L11 12L15 5L21 18','M2 21H7V17H15V13H22'],
  nr7:['M3 6V19M7 9V17M11 11V15M15 9V12M20 3V9','M2 3L16 8M2 22L16 15'],
  mfi:['M2 8L7 16L11 18L15 10L19 13L22 5','M2 6H22M2 17H22'],
  cmf:['M3 12V19M7 12V16M12 12V9M16 12V4M21 12V7','M2 12H22'],
  force:['M2 17L8 9L11 15L15 4L18 14L22 9','M2 18Q11 8 22 12'],
  emv:['M2 14L5 10L10 17L13 11L18 9L22 4','M3 17V21M7 14V21M11 19V21M15 16V21M19 12V21'],
  macd:['M3 10 Q9 18 13 10T22 6','M3 13 V19 M7 14 V21 M11 12 V18 M15 11 V5 M19 11 V3'],
  dmi:['M3 18L8 13L12 16L17 8L22 5','M3 6L9 9L13 7L18 16L22 18'],
  donchian:['M2 18L8 13L10 15L16 10L21 3','M2 9H8V7H22 M2 21H13V18H22'],
  obv:['M3 17L8 11L12 14L17 9L21 5','M3 19V21 M8 15V21 M13 17V21 M17 12V21 M21 8V21'],
  rsi:['M3 7Q7 12 8 17T15 14L21 5','M3 6H21 M3 17H21'],
  kdj:['M3 15Q7 18 12 11T21 12','M3 6Q8 4 12 13T21 16'],
  cci:['M2 7L7 16L11 19L17 7L22 4','M2 6H22 M2 15H22'],
  boll:['M2 12L8 17L13 11L17 13L22 9','M2 5Q12 9 22 3 M2 20Q12 16 22 19'],
  momentum:['M2 20L7 14L11 16L16 9L22 4','M2 14L9 11L15 12L22 8'],
  lowvol:['M2 12L6 10L10 13L14 10L18 12L22 9','M2 18L7 4L14 20L22 4'],
  high52:['M2 20L6 15L10 17L16 7L19 11L22 6','M2 5L22 5'],
  confirm:['M2 19L7 13L13 15L18 9L22 6','M2 13L8 15L16 13L22 12'],
  composite:['M2 20L8 15L13 16L22 3','M2 11L9 10L17 14L22 13'],
  band:['M2 16L7 13L11 15L17 12L22 4','M2 9L22 6 M2 20L22 17'],
  breakout:['M2 16L6 10L11 15L16 11L22 3','M2 8L22 8 M2 18L22 18'],
  cross:['M2 17Q9 18 14 11T22 4','M2 8Q9 8 14 13T22 17'],
  fast:['M2 18L7 9L12 15L17 7L22 11','M2 13L22 11 M2 17L22 15']
}
const palette={
  turtle:'var(--blue)',sar:'var(--pine)',elder:'var(--gold)',connors:'var(--purple)',
  mom63:'var(--blue)',multi:'var(--purple)',tsi:'var(--pine)',kst:'var(--gold)',
  williams:'var(--pine)',stochrsi:'var(--blue)',bias:'var(--gold)',streak:'var(--rose)',reversal:'var(--purple)',
  aroon:'var(--pine)',roc:'var(--blue)',trix:'var(--purple)',kama:'var(--gold)',
  supertrend:'var(--blue)',keltner:'var(--pine)',chandelier:'var(--gold)',nr7:'var(--purple)',
  mfi:'var(--purple)',cmf:'var(--blue)',force:'var(--rose)',emv:'var(--pine)',
  macd:'var(--blue)',dmi:'var(--gold)',obv:'var(--pool)',donchian:'var(--blue)',
  rsi:'var(--blue)',kdj:'var(--gold)',cci:'var(--pine)',boll:'var(--purple)',momentum:'var(--blue)',lowvol:'var(--pine)',high52:'var(--gold)',confirm:'var(--blue)',composite:'var(--pool)',band:'var(--gold)',breakout:'var(--purple)',cross:'var(--pine)',fast:'var(--rose)',bench:'var(--muted)'}
const volumeMarks={
  relvol:['M2 19L8 15L14 16L22 4','M4 14V8M10 11V7M16 11V4'],
  quietvol:['M2 6L8 10L14 8L22 17','M3 20V12M9 20V14M15 20V15'],
  pvlink:['M2 17L8 10L13 14L21 5','M2 21L8 14L13 18L21 9'],
  volbias:['M3 12H21M6 12V6M10 12V3M15 12V18M19 12V16','M3 20L11 14L15 17L22 9'],
  vwapedge:['M2 16L7 11L12 14L17 4L22 6','M2 14L22 10'],
  turn20:['M2 9L7 17L12 13L18 16L22 14','M2 5H22M2 20H22'],
  impact:['M2 13L6 9L10 15L14 12L18 14L22 13','M2 6L22 11M2 20L22 15']
}
export function registerVolumeRules(rules){
  const accents=['blue','pine','purple','gold','rose']
  Object.entries(rules||{}).forEach(([key,r],i)=>{
    descriptions[key]=['量价 · '+(r.low?'从低到高':'从高到低'),r.formula+(r.low?'低值优先。':'高值优先。'),
      '月末重新排名，次日开盘换入。保留仍入选的持仓，调出时卖出。',r.risk]
    motif[key]=volumeMarks[key]
    palette[key]='var(--'+accents[i%accents.length]+')'
  })
}
const keys=()=>categories[category(S.lab.model)].keys
function factorGroups(){
  if(!isFactor(S.lab.model)||!S.info.volumeFactors)return
  return {base:{name:'常用因子',keys:keys().filter(k=>!S.info.volumeFactors[k])},
          volume:{name:'量价因子',keys:Object.keys(S.info.volumeFactors)}}
}
const factorGroup=()=>S.info.volumeFactors?.[S.lab.model]?'volume':'base'
const focusKeys=()=>factorGroups()?.[factorGroup()]?.keys||families[family(S.lab.model)]?.keys||keys()
// Preserve distinct line colours when two pinned strategies share an accent.
function plotColor(k){
  const others=['var(--blue)','var(--gold)','var(--pine)','var(--purple)','var(--rose)']
  const used=[]
  for(const key of S.labPins||[]){
    const color=used.includes(palette[key])?others.find(c=>!used.includes(c)):palette[key]
    if(k===key)return color
    used.push(color)
  }
  return palette[k]
}
const current=()=>S.labStats?.models?.[S.lab.model]
const settingsKey=p=>category(p.model)+JSON.stringify(Object.keys(S.info.settings).filter(k=>k!=='model').map(k=>p[k]))
const mark=(key,active)=>`<span class="lab-mark${active?' focus':''}" style="--ink:${plotColor(key)}">
 <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
 <path d="${motif[key][1]}" stroke-width="1.5" opacity=".46"/><path d="${motif[key][0]}" stroke-width="2.1"/></svg></span>`

export function raceChart(el,w,h,paths,models){
  const benchmark=paths.benchmarkName||'沪深 300'
  const n=paths.days.length,small=w<560
  const L=small?45:54,R=w-11,T=13,B=h-30
  const parts=[...models,'bench'].map(key=>({
    key,color:key===models[0]&&paths.primaryColor||plotColor(key),name:key==='bench'?benchmark:S.info.models[key],
    data:(key==='bench'?paths.benchmark:paths.models[key].nav).map(x=>100*(x-1))
  }))
  const values=parts.flatMap(r=>r.data)
  const min=Math.min(0,...values),max=Math.max(0,...values),pad=Math.max(.25,(max-min)*.04)
  const axis=ticks(min-pad,max+pad,small?4:5)
  const x=i=>L+pos(i,n)*(R-L),y=v=>T+(axis.hi-v)/(axis.hi-axis.lo)*(B-T)
  let svg=''
  for(const v of axis.list){
    svg+=line(L,y(v),R,y(v),v===0?dash:grid)
    svg+=txt(L-7,y(v)+4,num(v,axis.step<1?1:0)+'%','end')
  }
  const last=n-1
  const top=Math.min(n,small?3:5)
  for(let j=0;j<top;j++){
    const i=Math.round(pos(j,top)*last)
    const d=date(paths.days[i]).slice(n>130?2:5)
    svg+=txt(x(i),h-6,d,j===0?'start':j===top-1?'end':'middle')
  }
  const highlight=!S.info.mobile&&el.id==='race'
  for(const p of parts)p.d=poly(p.data,x,y)
  if(highlight){
    svg+='<defs>'+shade('strategyFill',parts[0].color,.13)+'</defs>'
    svg+=area(parts[0].d+`L${R} ${B}L${L} ${B}Z`,'url(#strategyFill)')
  }
  for(const p of [...parts].reverse()){
    const active=p.key===models[0]
    svg+=path(p.d,p.color,active?2.2:1.45,p.key==='bench'?'stroke-dasharray="4 3" opacity=".82"':highlight&&!active?'opacity=".82"':'')
    svg+=dot(R,y(p.data[last]),active?4.2:3,p.color)
  }
  function cursor(i){
    const xx=x(i)
    const html='<b>'+date(paths.days[i])+'</b>'+parts.map(a=>`<div><span style="color:${a.color}">${a.name}</span><strong>${pct(a.data[i]/100)}</strong></div>`).join('')
    return {x:xx,html,svg:line(xx,T,xx,B,dash)+parts.map(a=>dot(xx,y(a.data[i]),4,a.color)).join('')}
  }
  return plot(el,w,h,svg,{left:L,right:R,count:n,cursor,desc:'所选策略与'+benchmark+'的累计收益对比'})
}

function title(){
  const p=S.lab
  const controls=(S.info.mobile?'':button('matchPick','',icon('target',16)+'个股优选','btn match-launch'))+
    button('planList','',icon('bookmark',16)+'我的策略','btn')+
    button('labCustomize','',icon('sliders',16)+'调整条件','btn')
  return pageTitle('策略库'+tag(Object.keys(S.info.models).length+' 套 · 历史模拟','soft')+researchLink('strategies'),
   `<span>${date(p.start)} – ${date(p.end)}</span><em>·</em><span>${S.info.scopes[p.scope]}</span><em>·</em><span>${p.slots} 仓</span><em>·</em><span>单边滑点 ${p.slip} bp</span>`,controls)
}
function marketViews(){
  if(S.info.mobile||!S.info.allocations)return ''
  const views=[
    ['national','target','国家队动向','宽基 ETF 异动与披露'],
    S.info.capitalFlow&&['strategies/flow','pulse','主力资金流向','股价与分单净额'],
    S.info.seatWatch&&['strategies/seats','layers','游资观察','龙虎榜与活跃营业部']
  ].filter(Boolean)
  return `<div class="gl-observe" role="navigation" aria-label="市场观察">${views.map(([key,pic,name,desc])=>
    button('page',key,`<i>${icon(pic,18)}</i><span><b>${name}</b><small>${desc}</small></span>${icon('right',15)}`,'gl-view')).join('')}</div>`
}
function selector(){
  const p=S.lab
  const cat=category(p.model),choices=Object.fromEntries(Object.entries(categories).map(([k,f])=>[k,f.name+(S.info.mobile?'':'<small class="category-number">'+f.keys.length+'</small>')]))
  const filter=cat==='factors'?'按期排名　·　仅做多　·　最多 '+p.slots+' 只':
    Object.entries({all:'三项共振',ga:'G ＋ 活跃度',gf:'G ＋ 资金',g:'仅 G'}).map(([k,title])=>button('labFilters',k,title,p.filters===k?'chosen':'')).join('')
  const stars=S.info.mobile?'':button('starred','strategies',icon('star',15)+'已标星 <small id="strategyCount">'+strategyStars.ids.length+'</small>','lab-stars','查看和排序已标星的策略')
  return `<div class="lab-filter"><div><h3>策略分类</h3>${segment('labCategory',choices,cat)}${stars}</div>
    <span class="family-filter">${S.info.mobile||cat==='factors'?'':'<span class="filter-label">入场条件</span>'}${filter}</span></div>`
}
function sourceNote(){
  const p=S.lab,cat=category(p.model),source=sources[p.model]
  if(S.info.volumeFactors?.[p.model])return `<div class="lab-reference"><div class="lab-source-head"><b>量价研究</b>${button('page','strategies/factors/'+p.model,'查看分组与 IC '+icon('right',14),'link')}</div>
    <p>观察不同排名组的后续收益，再比较当前组合的扣费结果。使用固定样本，未做行业或市值中性化。</p></div>`
  const chosen=cat==='pioneer'
  const title=source?cat==='classic'&&family(p.model)!=='masters'?'指标来源':'方法来源':chosen?'公开案例核验':'使用提示'
  const filters=[['ga','all'].includes(p.filters)?'活跃度 ≥ '+p.activity:'',
      ['gf','all'].includes(p.filters)?S.info.flows[p.flow]+' > '+p.floor:'',
      p.filters==='g'?'不叠加活跃度和资金条件':p.window===1?'同日满足':p.window?'含 G 日共 '+p.window+' 个交易日':'到 S 前首次满足'].filter(Boolean).join(' · ')
  const note=source?source[2]:chosen?'两套复合均线都是候选规则。可逐条核对公开日期，查看哪些信号对不上。':'均线和突破规则按日更新。默认只使用 G/S，也可以加上活跃度或资金方向。'
  const bottom=source?ext(source[1],source[0]):chosen?button('page','cases','查看案例 '+icon('right',14),'link'):''
  return `<div class="lab-reference"><div class="lab-source-head"><b>${title}</b>${bottom}</div><p>${note}</p>
    ${cat==='factors'?'':'<p class="'+(p.filters==='g'?'lab-default-filter':'')+'">'+filters+'</p>'}</div>`
}
function list(){
  const compare=S.info.available.strategies
  const factors=factorGroups()
  const group=!S.info.mobile&&families[family(S.lab.model)]||categories[category(S.lab.model)]
  return `<aside class="panel lab-list">
   <div class="lab-lefthead"><h2>${group.name} <small>${group.keys.length} 种</small></h2><small>${compare?'累计收益':'规则预览'}</small></div>
   ${factors?'<div class="classic-groups">'+segment('labFactorSet',Object.fromEntries(Object.entries(factors).map(([k,g])=>[k,g.name+' '+g.keys.length])),factorGroup())+'</div>':''}
   ${family(S.lab.model)?'<div class="classic-groups">'+segment('labGroup',Object.fromEntries(Object.entries(families).map(([k,g])=>[k,g.name])),family(S.lab.model))+'</div>':''}
   <div class="lab-choices" style="--choices:${focusKeys().length}">${focusKeys().map(k=>{
     const s=S.labStats?.models[k],active=k===S.lab.model,pin=S.labPins.includes(k)
     return `<div class="lab-choice${active?' focus':''}">
     <button class="lab-select" data-a="labFocus" data-v="${k}" aria-pressed="${active}">
     ${mark(k,active)}<span><b>${S.info.models[k]}</b><small>${descriptions[k][0]}</small></span>
     ${compare?`<strong class="${tone(s?.total)}">${s?pct(s.total):'—'}</strong>`:''}</button>
     ${S.info.mobile?'':starButton('strategyStar',k,S.info.models[k],strategyStars.has(k))}
     ${compare?`<button class="lab-toggle" data-a="labPin" data-v="${k}" aria-pressed="${pin}" aria-label="${S.info.models[k]}${pin?'移出':'加入'}曲线对比" title="${active?'当前主策略':pin?'移出对比':'加入对比'}" style="--ink:${plotColor(k)}" ${active?'disabled':''}>
      <span>${pin?icon('check',13):icon('plus',13)}</span>
     </button>`:''}</div>`
   }).join('')}</div>
   ${sourceNote()}
   ${compare?`<div class="lab-listfoot"><span>曲线对比　${S.labPins.length} / 3</span>${button('labReset','','仅看当前','link')}</div>`:''}
   </aside>`
}
function stats(s){
  const metric=(title,value,style='')=>`<div><small>${title}</small><b class="${style}">${value}</b></div>`
  return `<div class="lab-figures">
    ${metric('累计收益',pct(s?.total),tone(s?.total))}
    ${metric('年化收益',pct(s?.annual),tone(s?.annual))}
    ${metric('最大回撤',pct(s?.drawdown))}
    ${metric('平仓胜率',pct(s?.win,1,false))}
    ${metric('已平仓',s?num(s.trades,0)+' 笔':'—')}
    ${metric('夏普比率',num(s?.sharpe))}</div>`
}
function detail(){
  const p=S.lab,k=p.model
  const [family,enter,exit,hint]=descriptions[k]
  const same=sameConfig(p,S.params)
  const saved=savedItems().find(r=>sameConfig(r.settings,p))
  const compare=S.info.available.strategies
  const subtitle=!compare?'规则预览':saved?'已保存 · '+esc(saved.name):same?'当前回测':'待应用'
  const labels=[...S.labPins,'bench'].map(t=>{
    const label=t==='bench'?'沪深 300':S.info.models[t]
    const total=t==='bench'?(S.labStats?S.labStats.benchmark.at(-1)-1:null):S.labStats?.models[t]?.total
    const text='<i style="background:'+plotColor(t)+'"></i>'+label+
      (total==null||S.info.mobile?'':' <b class="legend-value">'+pct(total)+'</b>')
    return t===k||t==='bench'?'<span>'+text+'</span>':button('labPin',t,text+icon('close',11),'lab-unpin','移出对比 · '+label)
  }).join('')
  const spread=!S.info.mobile&&benchmarkGap(current()?.excess)
  const emptyMsg=S.labError,statsNow=current()
  const checks=statsNow&&!S.info.mobile?`<div class="lab-diagnostics">
    <span>平均仓位 <b>${pct(statsNow.exposure,1,false)}</b></span><span>费用及滑点 <b>${cash(statsNow.charges)} 元</b></span>
    <span>平仓 <b>${statsNow.trades} 笔</b></span>${statsNow.trades<10?'<small class="risk-chip">交易样本偏少</small>':statsNow.drawdown<=-.3?'<small class="risk-chip">回撤较大</small>':''}
    </div>`:''
  return `<article class="panel lab-detail${compare?'':' lab-preview'}">
    <div class="lab-top"><div><h2>${S.info.models[k]}</h2><span class="lab-current">${subtitle}</span></div>
     <div>${button('planSave','',icon('bookmark',16)+'保存策略','btn')+
       (compare?`<button class="btn primary" data-a="labRun" ${current()?'':'disabled'}>进入回测 ${icon('arrow',15)}</button>`:'')}</div></div>
    ${compare?`${stats(current())}
    ${current()&&isFactor(k)&&!current().counts.reviews?'<p class="warntext">区间内没有已完成的'+frequency(k)+'评估日，组合保持现金。</p>':''}
    <div class="lab-chartTitle"><h3>累计收益对比${spread?'<small class="return-gap">'+spread+'</small>':''}</h3><div>${labels}</div></div>
    <div class="plot" id="race">${current()?'':emptyMsg?empty(emptyMsg):loading('按相同条件计算本组策略…')}</div>`:''}
    ${checks}<div class="lab-logic">
      <div><b>${isFactor(k)?icon("filter",15)+"选股":"<i>G</i>入场"}</b><p>${enter}</p></div>
      <div><b>${isFactor(k)?icon('refresh',15)+'调仓':'<i>S</i>退出'}</b><p>${exit}${isFactor(k)?'':p.hold?'另设 '+p.hold+' 日持仓上限。':'无持仓天数上限。'}</p></div>
    </div>
    <div class="lab-caveat">${icon('info',15)}<span>${hint} 触发后按次日开盘模拟成交。</span></div>
    ${compare?'':S.setupNotice}
  </article>`
}

const columns={group:'策略名称',total:'累计收益',annual:'年化收益',drawdown:'最大回撤',sharpe:'夏普',
  win:'平仓胜率',trades:'平仓笔数',holding:'平均持有日',exposure:'平均仓位',charges:'费用及滑点 · 元',excess:'累计超额'}

export function orderedModels(items,stats,order){
  if(!order||order.key==='group'||!Object.hasOwn(columns,order.key))return items
  return [...items].sort((a,b)=>{
    const x=stats[a][order.key],y=stats[b][order.key]
    if(!Number.isFinite(x)||!Number.isFinite(y))return Number(Number.isFinite(y))-Number(Number.isFinite(x))
    return order.ascending?x-y:y-x
  })
}
function columnHeader(key){
  const label=key==='excess'&&!S.info.mobile?'收益差（百分点）':columns[key]
  if(S.info.mobile)return '<th>'+label+'</th>'
  const active=key!=='group'&&S.labOrder?.key===key
  const direction=active?(S.labOrder.ascending?'ascending':'descending'):'none'
  const glyph=key==='group'?'':icon(!active?'sort':S.labOrder.ascending?'up':'down',12)
  const title=key==='group'?'恢复分类顺序':'按'+label+'排序'
  return `<th aria-sort="${direction}">${button('labOrder',key,label+glyph,'lab-order',title)}</th>`
}

function compareRows(){
  if(!current())return ''
  const ref=S.labStats.benchmark.at(-1)-1
  const rows=orderedModels(keys(),S.labStats.models,S.labOrder).map(key=>{
    const s=S.labStats.models[key]
    const active=S.lab.model===key
    const subtitle=!S.info.mobile&&family(key)?'<small class="lab-family-name">'+families[family(key)].name+'</small>':''
    return `<tr class="${active?'selected-model':''} clickable" data-a="labFocus" data-v="${key}"><td>${button('labFocus',key,S.info.models[key],'stock-btn')}${subtitle}</td>
      <td class="${tone(s.total)}">${pct(s.total)}</td><td>${pct(s.annual)}</td><td>${pct(s.drawdown)}</td>
      <td>${num(s.sharpe)}</td><td>${pct(s.win,1,false)}</td><td>${num(s.trades,0)}</td>
      <td>${num(s.holding,1)}</td><td>${pct(s.exposure,1,false)}</td><td>${cash(s.charges)}</td>
      <td>${S.info.mobile?pct(s.excess):signed(s.excess*100)}</td><td>${button('labRun',key,'回测 '+icon('right',13),'link')}</td></tr>`
  }).join('')
  return `<details class="panel lab-sheet">
    <summary class="section-top"><h2>完整对照表 <small>${keys().length} 套</small></h2><div><small>同期沪深 300　${pct(ref)}</small>${icon('down',15)}</div></summary>
    <div class="scroll"><table><thead><tr>${Object.keys(columns).map(columnHeader).join('')}<th></th></tr></thead><tbody>${rows}</tbody></table></div></details>`
}
function draw(){
  if(S.page!=='strategies')return
  S.stopPlot?.()
  main().innerHTML=title()+marketViews()+selector()+`<div class="grid lab-body">${list()}${detail()}</div>`+compareRows()+
    `<div class="hint-line">${icon('info',15)}<span>${isFactor(S.lab.model)?'公开方法的 A 股多头版本，使用固定历史股票池，调仓频率依策略而定。':category(S.lab.model)==='pioneer'?'复现规则参考了区间内的公开案例，仍需独立验证。':'经典策略采用同一股票池、筛选条件和费用假设。'}曲线已扣除估算交易成本，沪深 300 为价格指数。历史表现不代表未来收益。</span></div>`
  if(current())S.stopPlot=watchPlot($('#race'),(el,w,h)=>raceChart(el,w,h,S.labStats,S.labPins))
}
export async function renderLab(){
  registerVolumeRules(S.info.volumeFactors)
  if(!S.lab)S.lab={...S.params}
  const link=location.hash.split('/')[1]
  if(link&&Object.hasOwn(S.info.models,link)&&S.lab.model!==link){
    const defaults=category(link)===category(S.lab.model)?S.lab:S.info.settings
    S.lab={...defaults,model:link}
    if(category(link)==='classic'&&defaults===S.info.settings)S.lab.filters='g'
    if(isFactor(link)){S.lab.filters='g';S.lab.hold=0}
    S.labPins=null
  }
  const id=S.labSeq=(S.labSeq||0)+1
  const epoch=S.epoch
  const key=settingsKey(S.lab)
  const pins=(S.labPins||[]).filter(k=>keys().includes(k)&&k!==S.lab.model)
  if(!pins.length&&S.labCategory!==category(S.lab.model))pins.push(focusKeys().find(k=>k!==S.lab.model))
  S.labCategory=category(S.lab.model)
  S.labPins=[S.lab.model,...pins].slice(0,3)
  if(S.labKey!==key)S.labStats=null
  S.labError=''
  draw()
  if(!S.info.available.strategies||S.labStats)return
  try{
    const result=await api('models',S.lab)
    if(S.labSeq!==id||epoch!==S.epoch)return
    S.labStats=result;S.labKey=key
  }catch(e){
    if(S.labSeq!==id||epoch!==S.epoch)return
    S.labError=e.message
  }
  draw()
}
export function loadLab(p){
  S.lab={...p}
  history.replaceState(null,'','#strategies/'+p.model)
  S.labPins=[p.model,...(S.labPins||[]).filter(k=>k!==p.model)].slice(0,3)
  return renderLab()
}
export async function labAction(action,v,rerun){
  const p=S.lab
  if(action==='labOrder'&&current()&&Object.hasOwn(columns,v)&&!S.info.mobile){
    S.labOrder=v==='group'?null:{key:v,ascending:S.labOrder?.key===v?!S.labOrder.ascending:v==='charges'}
    const sheet=$('.lab-sheet'),scroll=$('.scroll',sheet)
    const left=scroll.scrollLeft
    const fragment=document.createElement('template')
    fragment.innerHTML=compareRows()
    scroll.replaceChildren(fragment.content.querySelector('table'))
    scroll.scrollTop=0
    scroll.scrollLeft=left
    $('[data-a="labOrder"][data-v="'+v+'"]',sheet).focus({preventScroll:true})
    return
  }
  if(action==='labCategory'&&Object.hasOwn(categories,v)){
    if(v===category(p.model))return
    S.labHistory??={}
    S.labHistory[category(p.model)]={...p}
    const remembered=S.labHistory[v]
    const key=remembered?.model||categories[v].keys[0]
    const defaults=S.info.settings
    const config={...p,model:key}
    for(const arg of ['activity','window','flow','floor','hold','filters'])config[arg]=remembered?.[arg]??defaults[arg]
    if(v==='factors'||(v==='classic'&&!remembered))config.filters='g'
    if(v==='factors')config.hold=0
    S.lab=config;S.labPins=focusKeys().filter(k=>k!==key).slice(0,1)
    history.replaceState(null,'','#strategies/'+key)
    return renderLab()
  }
  if(action==='labFactorSet'&&Object.hasOwn(factorGroups()||{},v)){
    if(factorGroup()===v)return
    const next=factorGroups()[v].keys
    const key=S.labPins.find(k=>next.includes(k))||next[0]
    S.labPins=[key,...S.labPins.slice(1).filter(k=>k!==key)].slice(0,3)
    S.lab={...p,model:key}
    history.replaceState(null,'','#strategies/'+key)
  }else if(action==='labGroup'&&family(p.model)&&Object.hasOwn(families,v)){
    if(family(p.model)===v)return
    const next=families[v].keys
    const model=S.labPins.find(k=>next.includes(k))||next[0]
    S.lab={...p,model}
    S.labPins=[model,...S.labPins.slice(1).filter(k=>k!==model)].slice(0,3)
    history.replaceState(null,'','#strategies/'+model)
  }else if(action==='labFocus'&&keys().includes(v)){
    const pinned=S.labPins.includes(v)
    S.labPins=[v,...S.labPins.filter(k=>k!==v&&(pinned||k!==p.model))].slice(0,3)
    S.lab={...p,model:v}
    history.replaceState(null,'','#strategies/'+v)
  }else if(action==='labPin'&&keys().includes(v)&&v!==p.model){
    if(S.labPins.includes(v))S.labPins=S.labPins.filter(k=>k!==v)
    else if(S.labPins.length<3)S.labPins.push(v)
    else {notify('最多同时对比 3 条策略曲线，请先移除一条');return}
  }else if(action==='labReset')S.labPins=[p.model]
  else if(action==='labFilters'&&Object.hasOwn(S.info.filters,v)){
    S.lab={...p,filters:v}
    return renderLab()
  }else if(action==='labCustomize'){
    const {form}=await import('./settings.js')
    form(S.lab,'lab');return
  }else if(action==='labRun'&&current()){
    const cfg=keys().includes(v)?{...p,model:v}:p
    S.tab='trades'
    return rerun({...cfg})
  }else return
  const target=document.activeElement?.dataset.a
  const open=$('.lab-sheet')?.open
  draw()
  if(open&&$('.lab-sheet'))$('.lab-sheet').open=true
  if(target==='labPin'||target==='labFocus')$('#main [data-a="'+target+'"][data-v="'+v+'"]')?.focus({preventScroll:true})
  if(action==='labFocus'&&window.matchMedia('(max-width:920px)').matches) $('.lab-detail')?.scrollIntoView({block:'nearest'})
}
