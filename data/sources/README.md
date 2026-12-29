# 数据与案例索引

[项目主页](../../README.md)　·　[研究方法](../../docs/method.md)　·　[回测报告](../../docs/复现与回测.md)

本目录只保存来源说明。相邻的 [evidence](../evidence/) 保存人工判读、方向标签、校验结果和出处。外站原图、原始公告、全量行情和个人自选均未打包。外部页面可能改版、变更访问权限或滚动更新，请按记录日期判断。

## 公开案例

| 用途 | 材料 | 记录和限制 |
| --- | --- | --- |
| 确定信号类型 | [同花顺产品介绍](https://mams.10jqka.com.cn/new/server/html/105904.html) · [筛选示意](https://i.thsi.cn/staticS3/mobileweb-upload-static-server.img/appid_2/sunmao/ff798e5a-5ef6-46f4-9bad-603042db6872.jpg) | 根据公开说明构建候选规则，不含产品内部公式 |
| 图形对齐 | [示意图 A](https://u.thsi.cn/imgsrc/sns/674232b82d7fb3b03227068204c2707a_744_1121.png) · [版本 B](https://i.thsi.cn/staticS3/mobileweb-upload-static-server.img/appid_2/sunmao/9620357a-faf0-4f48-8ca6-6be57976cc90.jpg) | 按低点 6.87、高点 27.85 和逐日价格推定为天音控股，2021-06-17 至 09-09。两图合计只算一个样本。[61 日标注](../evidence/chart.csv) |
| 外部日期 | [2026-02-26 记录](https://m.tgb.cn/a/2pJd2qW1TVC) · [2026-07-26 记录](https://www.sina.cn/news/detail/5324963662793743.html) · [7 月原表](https://wx1.sinaimg.cn/large/67a52ad2gy1ifhgpuk8frj20z10mjaqh.jpg) | [2 月 3 条](../evidence/reports.csv)与[7 月 38 条](../evidence/picks.csv)为第三方事后整理。保留推荐日、信号日和发布日期的区别，000948 日期歧义未计分 |
| 候选公式 | [复合均线讨论](https://www.zhihu.com/tardis/bd/art/577196955) · [活跃度讨论](https://www.gupang.com/202401/66470.html) | 公开讨论为规则线索，参数和阈值按本项目实现独立检验 |
| 资金方向 | [第三方资金榜](https://www.darkflow.work/netflow-ranking) | [探索组](../evidence/flow_signs.csv)和[留出组](../evidence/flow_validation.csv)只取 −1、0、1。按两只基金各前 25 名剔除探索组重叠股形成留出名单，保留[缺失记录](../evidence/coverage.csv)。口径与目标产品可能不同 |

图形比对与正例日期匹配均有选择偏差。未经核实的购买价格、宣传收益和评论没有进入回测。

## 股票池与行情

**历史池**　[上证 50 ETF 510100 中期报告](https://www.sse.com.cn/disclosure/fund/announcement/c/new/2022-08-30/510100_20220830_1_t5DxUU91.pdf#page=44)第 44–45 页和[创业板 ETF 159915 中期报告](https://notice.10jqka.com.cn/api/pdf/355816ca5a4fad3e.pdf#page=75)第 75–77 页。报告期末 2022-06-30，披露日 2022-08-30。[持仓清单](../universe.csv)保留基金代码、名次、报告权重与页码。基金权重仅用于确定样本，模拟交易按仓位预算分配。

**观察池**　[当期分组](../watch.csv)包括 47 只产业股与两个上证指数各前 10 名，跨组去重 60 只。产业分类参考 2026 年半年报，[逐家索引](../evidence/issuers.csv)列出公告日、页码、关键词及公告链接。业务归类由本项目整理，包含配套环节，不代表收入占比、公司指引或买入建议。

| 2026-11-30 权重快照 | 官方月报 | 收盘权重表 | 前十合计 |
| --- | --- | --- | ---: |
| 上证综指 000001 | [月报第 2 页](https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/indices/detail/files/zh_CN/000001factsheet.pdf#page=2) | [收盘表](https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/file/autofile/closeweight/000001closeweight.xls) | 26.708% |
| 上证 50 000016 | [月报第 2 页](https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/indices/detail/files/zh_CN/000016factsheet.pdf#page=2) | [收盘表](https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/file/autofile/closeweight/000016closeweight.xls) | 48.398% |

月报展示两位小数，收盘表保留三位小数。链接随时间更新，核验程序会比较日期和文件摘要，不能用新文件替代旧快照。沪市指数 000001 与深市股票 000001 分属不同市场。

### 指数与场内 ETF

[指数表](../indices.csv)中每个指数都有市场前缀，例如上证指数 `sh000001`、平安银行 `sz000001`。前缀用于区分行情代码。简称和关键词用于本地检索，不参与基金归属判断。

[基金对照表](../index-etfs.csv)按跟踪指数代码整理，参考[上交所基金列表](https://etf.sse.com.cn/fundlist/)、[中证指数的挂钩产品](https://www.csindex.com.cn/#/indices/family/detail?indexCode=000510)和[国证指数产品资料](https://www.cnindex.com.cn/module/index-detail.html?act-menu=2&activeName=2&indexCode=399001)。国证产品资料以 2026-11-30 月末为基准。按 2026-12-25 可核对的沪深场内交易代码和行情，目录共 68 个指数，62 个有已核实的对应 ETF，合计 498 只。剔除联接基金、增强产品及未核到报价的代码。港股指数下列的是沪深上市基金，以人民币计价。目录随代码版本维护，可能遗漏新发及更名产品。

- [上证科创板综合指数资料](https://etf.sse.com.cn/fundtrends/c/10808765/files/31409f49c20a4ca6944fb4cfd387cff8.pdf#page=1)区分全收益 000680 与价格指数 000681。两者与科创 50（000688）单独列示。
- 硬件方向示例包括 [588170](https://www.chinaamc.com.cn/fund/588170/) 对应 950125、[159516](https://www.szse.cn/disclosure/notice/fund/t20230724_602100.html) 对应 931743、[159995](https://disc.static.szse.cn/disc/disk03/finalpage/2026-07-21/5aa1d26b-37c7-4403-aa43-06ef9928945b.PDF#page=3) 对应 980017。
- [存储芯片](https://www.cnindex.com.cn/zh_information/notices_news/2026/202601/P020260120613047307033.pdf#page=1)、[光通信](https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/indices/detail/files/zh_CN/931723factsheet.pdf#page=1)及 [PCB](https://www.cnindex.com.cn/zh_information/notices_news/2025/202512/P020251223635182577139.pdf#page=1)均有独立指数入口。对尚未确认直跟产品的指数，切换到其他指数才能看到其他产品。产业观察组由项目选取，与官方指数成分分开。

[指数适配](../../research/benchmarks.py)按来源能力提供周期。周、月从日线合成。腾讯指数分时只画点位，港股指数行情不把金额当成交量。在交易日期不一致时，港股和境内基金分别标明日期。盘中报价、日线和公司名单都不写入历史库。

| 行情来源 | 数量 | 图表与口径 |
| --- | ---: | --- |
| [腾讯指数快照](https://qt.gtimg.cn/q=sh000001,sz399001,sh000680)及[指数日线](https://web.ifzq.gtimg.cn/appstock/app/newfqkline/get?param=sh000510,day,,,1600,) | 47 | 分时、日周月 K，其中 43 个沪深代码另有分钟 K。成交额从万元折算。来源不提供有效的量额时留空 |
| [中证指数](https://www.csindex.com.cn/#/indices/family/detail?indexCode=931723) | 19 | 日终更新。成交量由股折为手，成交额从亿元折为元。光通信 931723 只有收盘点位和量额，量额柱颜色按该周期涨跌显示 |
| [国证指数](https://www.cnindex.com.cn/module/index-detail.html?act-menu=2&activeName=2&indexCode=980138) | 2 | 日终更新。成交量从百万股折为手，成交额从亿元折为元 |

收盘数据随可见范围读取，打开图表时才请求长序列。服务在内存中短时复用最近的结果。来源限流时暂停请求，保留可用数据并标明日期。价格按指数自身口径展示，基金自身的复权和盘口独立处理。

### ETF 库与行业选股

[场内基金名录](../etf-library.csv)由[上交所基金列表](https://etf.sse.com.cn/fundlist/)与[深交所 ETF 列表](https://www.szse.cn/market/product/list/etfList/index.html)整理。截至 2026-12-29 共 1,766 只，沪市 979 只，深市 787 只。保留代码、名称、管理人和来源中的参考信息。类型标签根据目录和名称归纳，部分产品可能同时具有多个特征。名录可以包含增强和主动产品。基金与指数的直接跳转只使用上面的 498 条对照关系，不从简称或参考字段自动推断。

[场内交易标记](../fund-products.json)与 ETF 目录使用相同日期。T+0 / T+1 仅表示当天在二级市场买入后最早可卖时间。归类参考[上交所交易规则](https://www.sse.com.cn/lawandrules/sselawsrules2025/trade/universal/c/c_20260424_10816492.shtml)、[上交所 ETF 问答](https://www.sse.com.cn/assortment/fund/etf/question/c/c_20240118_5734755.shtml)与[深交所交易规则第 3.1.5 条](https://docs.static.szse.cn/www/lawrules/rule/trade/current/W020260424690713155663.pdf#page=8)。沪市按交易所产品类别区分，深市名录缺少逐只回转字段，使用[核对过的代码表](../../tools/refresh_funds.py)。含港股的沪港深股票组合不能仅凭名称归为跨境 T+0。交易前请核对当期公告。

[指数成分](../index-members.json)按指数分别记录日期和代码，证券名称只存一份。2026-12-25 版本覆盖 64 个指数、23,934 条成分关系、5,460 个不同代码。暂不含北证 50、恒生指数、恒生科技和恒生国企。成分中的北交所、B 股等未支持行情的代码只展示名单。成分变更、指数权重、基金实际持仓与权重需另查相应日期的披露。

- [159516 产品资料](https://st.gtfund.com/pis/www/CN_50010000_159516_FA010080_20240001_159516_20240620_090000_01.pdf#page=1)与[931743 样本表](https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/file/autofile/cons/931743cons.xls)
- [588170 产品资料](https://www.chinaamc.com/upload/resources/file/2026/03/23/2f7ea2d1d4ce40cab8c16c9d7882063d.pdf#page=1)与[950125 样本表](https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/file/autofile/cons/950125cons.xls)
- [159995 所跟踪的国证芯片指数样本](https://www.cnindex.com.cn/sample-detail/download?indexcode=980017&date=)

样本下载链接通常返回最新一期。运行应用直接使用仓库中的日期版本，打开选股页时按指数读取。维护者可在备有 `openpyxl` 和 `xlrd` 的环境中执行 `python -B -m tools.refresh_library` 联网核对，确认后追加 `--write` 更新 ETF、LOF、交易标记和指数成分。若只更新基金名录，可运行 `python -B -m tools.refresh_funds` 核对后追加 `--write`，仅需 `openpyxl`。直接跟踪关系需另行核对。桌面应用本身不依赖这些表格解析包。

### 基金净值与场内 LOF

[基金库](../../research/fundroom.py)使用[天天基金开放式基金净值](https://fund.eastmoney.com/fund.html)和[货币基金数据](https://fund.eastmoney.com/data/hbxfundranking.html)，按份额代码统计。先剔除 ETF，再按沪深交易所名录单列 403 只 LOF。场外列表包括符合条件的 ETF 联接基金。货币类按实际披露方式区分万份收益、七日年化和浮动净值。行情价格和披露净值可能分属不同日期。每日目录切换时，若超过四分之一的记录缺少日涨幅，列表显示后会按需读取[开放式基金排行](https://fund.eastmoney.com/data/fundranking.html)。按代码排序，分批核对页码、数量和份额顺序，重试时复用同一目录下已核对的页。仅在份额代码、净值日、单位净值和已有累计净值一致时补入日涨幅。历史详情也按同样的条件核对。标题中的分母只计有日期和单位净值的份额，按万份收益披露的货币基金另列。

历史曲线结合基金详情与近期净值表，样例见[招商中证白酒指数 A](https://fund.eastmoney.com/161725.html)及[天弘余额宝](https://fund.eastmoney.com/000198.html)。[收益计算](../../web/fundroom.js)在普通日期使用相邻净值比，遇分红、折算或比值与披露涨幅不符时优先采用披露涨幅。数据不足时不计算区间收益和回撤。净值表、走势及分单明细使用有容量上限的内存缓存，未作为历史因子入库。

### ETF 份额与公开持仓

- [上交所 ETF 份额](https://www.sse.com.cn/market/funddata/volumn/etfvolumn/)与[深交所 ETF 份额](https://www.szse.cn/market/fund/volume/etf/index.html)按交易日核对。份额以份为单位，单日或 5 日变化要求对应端点可用。场内价与 IOPV 按上交所同一快照或深交所同一分钟配对，折溢价为场内价除以 IOPV 再减一。价格配对时刻可能早于行情顶部的快照。
- [成交监测](../../research/etf_monitor.py)用腾讯五日分时核对每个已完成的 5 分钟成交额和同期累计额。午休前后分段，缺少必要分钟时跳过对应统计，缺失不记作零。单段至少 5,000 万元或累计至少 1 亿元，且达到前 4 个可用交易日对应中位数的 2 倍时提示，至少需要两个有效对照日。统计口径与排序见[前端计算](../../web/fundflow.js)。交易活动和日终份额都不能确定持有人身份。单独提供的授权盘中累计申赎文件只在浏览器解析。
- [宽基观察](../../web/national.js)合并基金目录中的宽基与主要宽基指数的直接跟踪产品，按[指数跟踪表](../index-etfs.csv)分组。盘中约每分钟分批检查报价，达到单段最低金额的基金按时段核对分时。当前页、选中基金及已收录持仓的 ETF 也可查看分时，交易所份额按需读取。报价与分时按交易日期匹配，分批失败会显示覆盖情况，临时结果只留在内存中。
- [持有人与政策事件索引](../../web/disclosures.js)逐条列出公告原文和日期。11 只宽基的具名份额对应 2025-12-31，2026-06-30 栏为整只基金份额。[嘉实中证 500 ETF 年报第 71 页](https://static.cninfo.com.cn/finalpage/2026-03-30/1225041540.PDF#page=71)列明中央汇金投资持有 2,310,720,380 份，占上市总份额 44.32%。汇金资管未列入前十名，留空处理。[中报第 58 页](https://static.cninfo.com.cn/finalpage/2026-08-31/1225528258.PDF#page=58)披露的是全基金份额变动。另收录 [159516 年报](https://static.cninfo.com.cn/finalpage/2026-03-30/1225039429.PDF#page=68)、[588170 年报](https://www.sse.com.cn/disclosure/fund/announcement/c/new/2026-03-31/588170_20260331_A4Q5.pdf#page=47) 和 [159995 年报](https://static.cninfo.com.cn/finalpage/2026-03-31/1225053744.PDF#page=60)。[公开消息](../../research/officials.py)按关键词查阅三家机构页面，可能漏报、重复或转引。

### 公司名称和股票行情

[分类选股](../../research/stocktree.py)如本地全 A 名单完整且晚于内置快照，则优先使用本地名单。[内置名单](../stock-tree.json)截至 2026-12-25 共 5,585 只，按东方财富板块名称分为 128 个细分行业，再归入 31 个浏览大类。指数分支只保留可匹配的 A 股。沪深注册地区来自 2026-12-29 的交易所名单，北交所和未匹配记录留空。维护者完成全 A 更新后，使用 [沪深上市公司目录](../../research/cn_directory.py)对应的文件运行 `python -B -m tools.refresh_stocktree --sh SSE.json --sz SZSE.xlsx --date YYYY-MM-DD`。传入日期为地区名单采集日，行业与证券名单日期从本地库读取。

**沪深名称**　按需读取[上交所股票名单](https://www.sse.com.cn/assortment/stock/list/share/)、[深交所股票列表](https://www.szse.cn/market/product/stock/list/index.html)的简称与公司全称，使用[巨潮资讯股票表](https://www.cninfo.com.cn/new/data/szse_stock.json)补充简称及拼音首字母。拼音表独立加载，沪深中文名单可先返回。独立读取两市数据，缺失时优先沿用本次服务中该市场的上次名单。部分别名、拼音或全称可能缺失。搜索在浏览器内匹配，不把输入的文字发往行情源。当前未纳入北交所个股。

**历史日线**　[搜狐历史行情示例](https://q.stock.sohu.com/hisHq?code=cn_000829&start=20210101&end=20261225&stat=0&order=A&period=d&rt=json)提供未复权价格、涨跌额、量额与换手率，取数从 2021-01-01 开始。每个序列保存来源、抓取时间和规范化记录摘要。压缩可无损解码。研究上界由 [ASOF](../../research/market.py) 固定，单独调整下载日期不改变回测上界。

以[腾讯 K 线](https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sz300308,day,,,420,)抽查 [12 个代码与日期区间](../evidence/prices.csv)。沪深 300 在 1,046 个交易日中有 9 个收盘差异，最大 0.01 点。个股抽查不等于全库核对。缺少日线的日期不插值补价，持仓按最近估值处理。

**行情列表**　沪深股票滚动、动态、静态 PE 和 PB 使用公开快照相应字段。ETF 的股票估值留空。行情表按股或份显示成交量，沪深详情保留手数。对比不同市场时不换算汇率。列表排序只用于看盘。

**港股名单**　市场列表与名称搜索使用[港交所证券名单](https://www.hkex.com.hk/Services/Trading/Securities/Securities-Lists?sc_lang=zh-CN)内以港元交易的主板和创业板股本证券，按五位交易代码计数。包括临时交易代码，排除人民币柜台、权证和 ETF。名单日期与报价日期独立。2026-12-26 读取的名单标注 2026-12-28，共 2,763 个代码，其中主板 2,459 个、创业板 304 个。[永丰集团控股 02901](https://www.hkex.com.hk/chi/market/sec_tradinfo/tradarng/tradarng_news/currentmonth/c2901w_261223.htm)和[比优控股 02902](https://www.hkex.com.hk/chi/market/sec_tradinfo/tradarng/tradarng_news/currentmonth/c9893c_261223.htm)从 12 月 28 日起启用，在此前不以零元计价。名单数量随交易所更新。

[港股观察](../hk-watch.csv)保留人工选取的 36 只股票，供快速浏览、产业对照和名单暂不可用时使用。Windows 用系统内置简繁转换支持简体查找。整份名单仅按需读入内存，未打包到仓库。观察股另补充[腾讯控股](https://www.hkexnews.hk/listedco/listconews/sehk/2026/0107/2026010700519_c.pdf#page=1)、[中芯国际](https://www1.hkexnews.hk/listedco/listconews/sehk/2026/1214/2026121400900_c.pdf#page=1)、[智谱](https://www.hkexnews.hk/listedco/listconews/sehk/2026/1104/2026110401759_c.pdf#page=1)的简繁体公司全称，便于按名称搜索。港股不计入沪深指数权重或固定回测样本。

**跨页排序**　价格和成交指标按腾讯公开行情分批取样。PB 排序使用与当前页相同的补查规则。页脚标明采集时间及可用数量。接收时间按批次记录，行情时间仍取自每只证券的行情源。缺失值排到末尾，行情源失败时保留原顺序。每批结果在内存中短时复用，未做全市场后台轮询。

**港股**　[腾讯港股报价示例](https://qt.gtimg.cn/q=hk00700)使用港元和股，滚动 PE 与静态 PE 的字段顺序与沪深不同。公开快照中的零数量不作为盘口。滚动 PE 为正时优先读腾讯快照的 PB。2026-12-26 对照[腾讯控股](https://www.futunn.com/stock/00700-HK?lang=zh-CN)、[中芯国际](https://www.futunn.com/stock/00981-HK?lang=zh-CN)和[智谱](https://www.futunn.com/stock/02513-HK?lang=zh-CN)等公开读数，发现几只亏损公司的 PB 跨来源差异较大。滚动 PE 非正、缺失或 PB 缺失时，改用[东方财富港股行情](https://quote.eastmoney.com/hk/00700.html)同代码、同交易日且同价的 PB，悬停单元格可见时间。补查使用 `RPT_HKF10_INFO_SECURITYINFO` 附带的行情列，校验市场、证券代码、行情时间和价格，每批最多 64 只。时间取报价时间戳，与报表日期无关。仅在来源时间与价格均未变化时复用。该显示规则用于处理公开数据差异，读数仍可能因报表口径不同而有别。没有可靠估值时显示缺失。分时、日线和复权价格来自腾讯，半日市去除来源午后重复填充值。港股分时和估值可能延迟。

**分钟图与成交额**　港股采用东方财富原周期 K 线。常规接口未返回数据时，可按交易时段汇总带有开高低收、成交量和成交额的 1 分钟记录，跳过有断点的周期和半日市午后，图下注明来源。分时收盘价不会当作分段最高、最低价。港股日线成交额从腾讯港股日线逐段查取，按日期和成交量与价格序列核对。沪深分钟 K 成交额取自[腾讯五日分时](https://web.ifzq.gtimg.cn/appstock/app/day/query?code=sh600519)的分段累计额之差，核对时间、收盘价、成交量与价量范围。两次累计量均按整手显示时允许相差一手。分钟成交量、成交额与日线按各自来源展示。

**即时行情**　[腾讯快照示例](https://qt.gtimg.cn/q=sh600519,sz300308)用于盘口及报价。分时、分钟和日周月线的适配在 [tape.py](../../research/tape.py)。同一请求短时复用内存结果，不建立逐笔或五档历史库。成交量根据量额与均价核查源站用股还是手，盘口数量保留页面手数。可用[上交所快照](https://yunhq.sse.com.cn:32042/v1/sh1/snap/600519?select=code,name,last,open,high,low,bid,ask)与[深交所快照](https://www.szse.cn/api/market/ssjjhq/getTimeData?marketId=1&code=000001)抽查最新价和对应档位价格。源站时钟不同，核对结果不表示委托量逐股相同或盘中延迟有保证。

### 个股财务与量价研究

[估值走势](../../research/valuation.py)按需读取，保存在有限的内存缓存中，按半小时区分缓存。切换股票或区间不会改写本地日线。沪深在北京时间 15:30 后才纳入当日，港股在 16:30 后、半日市在 12:30 后纳入，实际截止日以返回数据为准。

- [东方财富沪深估值分析](https://data.eastmoney.com/gzfx/detail/688825.html)的 `RPT_VALUEANALYSIS_DET` 最多取最近 1,300 行。核对完整证券代码和日期，读取 `CLOSE_PRICE`、`PE_TTM`、`PE_LAR`、`PB_MRQ`、`PS_TTM` 和 `PCF_OCF_TTM`，同一次请求供五个指标使用。另取 `TOTAL_MARKET_CAP`、`TOTAL_SHARES` 和 `BOARD_NAME` 核对当日市值和报表类型。
- 沪深「按公告日」PB 按需读取东方财富合并资产负债表，普通企业、银行、证券、保险对应 `RPT_F10_FINANCE_GBALANCE`、`BBALANCE`、`SBALANCE`、`IBALANCE`，后三者使用相同前缀。每只股票最多取 28 期，按小时缓存在内存。核对 `REPORT_DATE`、`NOTICE_DATE`、`UPDATE_DATE` 和人民币币种，读取 `TOTAL_PARENT_EQUITY` 与 `OTHER_EQUITY_TOOL`。普通股口径可参看[工商银行中报第 15 页](https://static.cninfo.com.cn/finalpage/2026-08-28/1225527600.PDF#page=15)。当前版本无法验证的历史区间不回填，计算方法和样例见[按公告日核对市净率](../../docs/method.md#按公告日核对市净率)。
- [百度股市通港股指标趋势](https://gushitong.baidu.com/stock/hk-02513)按指标读取近三年的市盈率（TTM）、静态市盈率、市净率或市现率。核对代码、指标名称和窗口，仅与腾讯港股不复权日 K 线有成交的日期配对。行情日缺值保留空白，剔除周末和休市日的重复读数。抽查中五年序列存在隔日采样，暂不采用。港股市现率沿用来源定义。
- 当[港股行情](https://quote.eastmoney.com/hk/02513.html)与历史口径不一致时，两者保留各自来源、日期和数值，盘中数值不进入历史分位。图表与当前列表的统计口径见[计算方法](../../docs/method.md#个股估值走势)。

[财务分析](../../research/financials.py)按需读取东方财富 [沪深财务分析](https://emweb.securities.eastmoney.com/PC_HSF10/NewFinanceAnalysis/Index?code=SH688825&type=web) 和[港股资料](https://quote.eastmoney.com/hk/00700.html)。个股详情最多请求最近 52 期，多股对比最多请求最近 13 期。按证券代码、报告起止日和币种核对。沪深使用 `RPT_F10_FINANCE_MAINFINADATA`，以公告日期排除未发布记录。归母利润、扣非归母利润、收入与经营现金流按各自的累计报表计算近十二个月合计。分母为正且报价日期不早于最新报告的公告日期时，才显示对应的滚动 PE、扣非 PE、PS 或 PCF。同期对比复用这些报表，按起止日期精确匹配。

港股指标源 `RPT_HKF10_FN_MAININDICATOR` 的交易币种不能代替报表原币。收入、归母利润及基本每股收益使用 `RPT_HKF10_FN_INCOME` 对应期间原币数值。缺失币种只显示比率。无法核对的每股数据和现金流省略。财务信息仅供当下阅读，可能发生追溯修订。近期股本、股息率、阶段涨幅和 52 周高低点来自腾讯行情，历史不足且能从本地日线或已打开的日 K 核实时，缺失的回报窗口留空。

[量价研究](../../research/price_volume.py)基于行情日线，无需同花顺账号。公开产品示例来自同花顺网页，项目未接入需账号授权的 [iFinD 接口](https://quantapi.51ifind.com/gwstatic/static/ds_web/quantapi-web/help-center/manual.html)。方法背景可查阅 [Amihud 的价格冲击研究](https://www.cis.upenn.edu/~mkearns/finread/amihud.pdf)、[Lee 与 Swaminathan 的量价研究](https://onlinelibrary.wiley.com/doi/10.1111/0022-1082.00280)以及 [Alphalens 的截面检验说明](https://alphalens.ml4trading.io/api-reference)。实际窗口、交易限制与排序方向按[本项目方法](../../docs/method.md)执行。

### 分单资金和龙虎榜

- [主力净额](../../research/capital.py)取[东方财富沪深 A 股资金流向](https://data.eastmoney.com/zjlx/603986.html)，并核对超大单和大单的合计。主源暂缺时尝试[证券之星](https://stock.quote.stockstar.com/capital_603986.shtml)近 10 日，按交易日配对不复权收盘价。跨源接续要求至少 3 个交易日重叠，日期须逐日相同，主力净额、四档金额、净占比及双方已有的收盘价均须在精度允许范围内。通过核对时优先保留东方财富原值，出现冲突时分开展示。
- [特大单净额](../../research/capital_trades.py)按[新浪财经的成交金额分档](https://finance.sina.com.cn/temp/guest4377.shtml)单独统计，不能和东方财富的主力净额拼接。两类曲线最多各 120 个交易日。[本地缓存](../../research/capital_store.py)按代码和统计口径区分，最多 96 组、压缩后至多 1 MiB。当天记录只在北京时间 15:05 后保存。
- [游资观察](../../research/seats.py)使用[东方财富龙虎榜](https://data.eastmoney.com/stock/tradedetail.html)的上榜明细和买卖席位。单日与多日记录分开统计。页面分别显示榜单日期和读取时间，更新失败时保留上一份可用数据。活跃营业部按披露的单日覆盖股票数排序，剔除非营业部席位及金额口径冲突的记录。公开榜单只覆盖触发披露条件的交易，无法据此推定交易者身份。上述数据不参与历史回测。

### 多因子历史数据

[同步模块](../../research/fundamentals.py)只在用户要求时读取东方财富[财务分析](https://emweb.securities.eastmoney.com/PC_HSF10/NewFinanceAnalysis/Index?code=SH603986&type=web)及[估值分析](https://data.eastmoney.com/gzfx/detail/603986.html)的公开数据。限定本地研究样本、季度末和月末交易日，另取一个最新观察日。历史行情来自同一份本地日线。原始响应、行情库、财报缓存与用户选择均不随源码发布。

| 用途 | 数据表 | 核对项 |
| --- | --- | --- |
| 累计收入、归母、扣非、经营现金流及盈利指标 | `RPT_F10_FINANCE_MAINFINADATA` | 证券、报告期、公告、更新、机构类型、人民币币种 |
| 资产、负债与普通股权益 | `RPT_F10_FINANCE_GBALANCE` 及银行、证券、保险的 B、S、I 同系表 | 按机构选表。归母权益扣减其他权益工具，核对优先股和永续债，不重复扣除 |
| 时点总市值 | `RPT_VALUEANALYSIS_DET` | 检查总股本乘收盘价与总市值一致，再核对本地未复权收盘。不会将现成 PE 直接填到历史日 |
| 停止上市证券的股本补充 | `RPT_F10_EH_EQUITY` | 仅在整段缺乏日市值时，取生效日不晚于观察日、公告日严格早于观察日的最近股本。可查[海通证券半年报](https://static.cninfo.com.cn/finalpage/2024-08-30/1221057656.PDF#page=103)及[普利制药转股公告](https://static.cninfo.com.cn/finalpage/2024-10-08/1221343104.PDF#page=1) |

数据源提供当前可查版本，无法保证所有历史更正均有记录。例如[兆易创新 2023 年三季报](https://static.cninfo.com.cn/finalpage/2023-10-25/1218134087.PDF#page=1)于 2023-10-25 公告，原报表年初至期末归母利润为 433,675,509.91 元。2026-12-27 读取到该指标与原公告一致，但整条记录标记在 2024-10-26 更新。严格时点不会仅凭该条记录把这组数值用于 2023 年的排名。后续本地观测到的版本差异另记首次发现日。详见[多因子组合](../../docs/method.md#32多因子组合)。

### 全市场收盘数据

[市场目录和日线](../../research/breadth_source.py)、[财务截面](../../research/breadth_facts.py)和[公告匹配](../../research/breadth_filings.py)只在明确同步时联网。网络异常、响应跳转和日期不匹配都不会用零或当前报价填补。缓存仅供本机研究，未随源码分发。公开页面会更改字段、访问限制与历史值，使用时需遵守来源的许可及服务条款。

- **沪深北**　核对[上交所](https://www.sse.com.cn/assortment/stock/list/)、[深交所](https://www.szse.cn/market/product/stock/list/index.html)股票名单与东方财富 `RPT_VALUEANALYSIS_DET`，按[北交所代码切换](https://www.bse.cn/service/code_mapping.html)后的 920 代码识别北交所。沪深使用交易所上市及终止日期，北交所结合 `RPTA_APP_IPOAPPLY`，不将精选层历史提前计入北交所。缺上市日期时仅采用估值文件可证实的月份。新浪 KLC_K2 与搜狐日线核对价格、成交量和除权参考价，前者补充缺失交易日。沪深市场日历取上证指数，与可用区间的沪深 300 日期交叉验证。月末估值文件从 2018 年 1 月起用作市值及原始估值对照，更早的总股本使用东方财富 `RPT_F10_EH_EQUITY`。
- **历史价格核对**　遇到涨跌额与涨跌幅错位，先检查与收盘价的换算关系。成交额、股数和高低价不一致的记录不能单独证明有效成交。上海早期股票的计价单位曾发生变化，参见[天宸股份沿革](https://q.stock.sohu.com/cn/600620/gsjj.shtml)和[上市公司档案](https://static.cninfo.com.cn/finalpage/2009-09-11/57040840.PDF#page=24)。只有前一有效日两源呈整十倍关系、当日收盘价重新一致且公布的涨跌幅和参考价相符时才修正单位。存托凭证按代码单独补充财报和股本，使用与普通股相同的公告时点约束。
- **风险标记**　深市按深交所简称变更表的生效日。沪市从[上交所公告](https://www.sse.com.cn/disclosure/listedinfo/announcement/)分季度提取公告当时简称与警示变动，排除仅拟申请、提示或进展类标题。停牌公告按公告当日或之后首个交易日的下一交易日估算，单独复牌公告取首个交易日。标题未明确变动时只保留已观察到的简称状态。遇到缺页、特殊停复牌或缺失的早期警示可能有偏差。
- **沪市警示日期**　[逐笔对照](../sh-risk.csv)用代码、交易日和来源定位状态变化。`sse:年份:页码` 见[上交所统计年鉴](https://www.sse.com.cn/aboutus/publication/factbook/)，`year:年份:页码` 见[上交所年报](https://www.sse.com.cn/aboutus/publication/yearly/)，`cninfo:` 后的路径相对 `https://static.cninfo.com.cn/finalpage/`。其余保留公告链接。首批整理至 2026-12-25，程序对新增公告继续做日期推算。未核实的特殊情形可能遗漏。
- **除权核对**　A 股使用新浪独立复权文件补查陈旧前收，港股核对腾讯同日原价、公告及港交所统计资料。见[价格单位、复牌和发售换算](../../docs/execution-history.md#价格单位与除权)。参考价不用于替代实际开盘价或收盘价。
- **北交所警示**　核对[云创数据](https://www.bse.cn/disclosure/2025/2025-04-29/9177c3a7d0bf4c0c861ffb63ae2e7691.pdf#page=1)、[同辉信息](https://www.bse.cn/disclosure/2026/2026-04-22/937aeae746cd4db5b899a1fc76cb8857.pdf#page=1)、[田野股份](https://www.bse.cn/disclosure/2026/2026-04-28/0b9675b13f1048a49f2d5852f18dbc02.pdf#page=1)、[康乐卫士](https://www.bse.cn/disclosure/2026/2026-04-29/d1dcff91d07842ba8115aceb72501fad.pdf#page=1)的生效日期。北交所历史终止记录另查[云创数据](https://www.bse.cn/disclosure/2026/2026-07-29/8a64d7d9ca1641609307b4f2aa5fecaf.pdf)和[广道数字](https://static.cninfo.com.cn/finalpage/2025-12-31/1224914410.PDF)。已有人工记录只覆盖至 2026-12-25，新的事件需另核。
- **退市整理期**　深市取简称变更日。另逐项记录 2026 年的[观典](https://www.chnfund.com/article/cab3f52c-d139-d638-a935-3a2128f6c401)、[华嵘等四家](https://finance.sina.com.cn/wm/2026-05-28/doc-inhznenk0039679.shtml)、[创兴](https://static.cninfo.com.cn/finalpage/2026-05-30/1225340296.PDF#page=1)、[沪科](https://www.stcn.com/article/detail/3934929.html)、[太和](https://static.cninfo.com.cn/finalpage/2026-06-10/1225360732.PDF#page=1)和[云创](https://www.bse.cn/disclosure/2026/2026-07-15/26c4ea08e3b549c5b531bb106870a9ec.pdf#page=1)。[事件表](../../research/breadth_risk.py)未用价格序列的终点推算生效日期。
- **港元股票**　以[港交所证券名单](https://www.hkex.com.hk/Services/Trading/Securities/Securities-Lists?sc_lang=zh-HK)为准，覆盖主板、GEM 和投资公司。ETF、信托、衍生品、人民币双柜台、其他非港元证券和非上市交易证券不在此口径。依据[代码编配](https://www.hkex.com.hk/-/media/HKEX-Market/Products/Securities/Stock-Code-Allocation-Plan/scap.pdf)，02900–02999 和 08551–08600 的临时柜台及股权可查但不入选。核对东方财富 `RPT_HKF10_INFO_SECURITYINFO` 与披露易已除牌代码，保留有历史数据的退市候选，无法完整重建当时的全部上市名单。
- **港股历史身份与交易单位**　David M. Webb 及 Webb-site.com 创建的公开数据，依据 [Webb-database 所列许可](https://webb-database.com/pages/aboutus.asp)及 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用。[港股历史对照表](../hk-history.csv)由本项目筛选、合并和压缩为截至 2026-12-24 的代码、发行标识、日期及交易单位变更，保留原数据许可，不含股价。读取[上市](https://webb-database.com/dbpub/listed.asp)、[除牌](https://webb-database.com/dbpub/delisted.asp)和[历期市值表](https://webb-database.com/dbpub/mcaphist.asp)，与披露易历史代码交叉核对并按日期整理。每手股数从 2008 年末起按发行标识记录变更，未将尚未披露的月末股本用于打分。例如[腾讯更改每手买卖单位的公告](https://www.hkexnews.hk/listedco/listconews/sehk/2009/0723/ltn20090723268.pdf)与 2009 年 7 月、8 月末的 200 股和 100 股一致。已复用代码最多保留一段可区分的身份，历史发行人并非全部可还原。
- **转板与更名**　按同一发行标识和连续上市日期识别一对一换码，例如[07841 与 02562 的代码说明](https://www1.hkexnews.hk/listedco/listconews/sehk/2024/1030/2024103001229.pdf#page=166)。历史手数来自 217 个截面，少数类别起点更晚，例如 00019、00087 的早期交易单位缺口仍保留。网页同步读取本项目整理后的对照表，不批量访问 Webb-site 各月份页面。
- **转板前的复权**　同一发行标识、换码日期连续且经过腾讯历史日线交叉核对的 37 个旧柜台，若新浪旧复权文件返回 404，才从新柜台的系数表取换码前记录。成交价和交易日始终取原柜台。旧版日期映射缺少初始系数时从第一条已知记录开始，空表不作零分红解释。08068 在 2007-01-08 之前的价格单位无法确认，这段不计入。
- **旧柜台 08261**　[海天水电 2015 年中报第 38 页](https://www1.hkexnews.hk/listedco/listconews/gem/2015/0811/gln20150811016_c.pdf#page=38)与[2016 年中报第 18 页](https://www1.hkexnews.hk/listedco/listconews/gem/2016/0811/gln20160811170_c.pdf#page=18)分别披露一拆二与一拆四。核对[腾讯后复权日线](https://web.ifzq.gtimg.cn/appstock/app/hkfqkline/get?param=hk08261,day,,2016-06-01,300,hfq)与[原柜台日线](https://finance.sina.com.cn/stock/hkstock/08261/klc_kl.js)，仅把 2015-06-09、2016-05-31 作为各自换单位后的首个可见成交日。临时柜台空档不补成交。若上游已补全系数则不重复计算。
- **已核实的现金注销**　[10 宗现金退出及公告依据](../../docs/execution-history.md#港股现金退出)。恒生银行（00011）[方案对价](https://www.hsbc.com/news-and-views/news/media-releases/2025/hsbc-and-hang-seng-bank-announce-despatch-of-scheme-document-on-proposed-privatisation)每股 155 港元。[生效与付款公告](https://www1.hkexnews.hk/listedco/listconews/sehk/2026/0126/2026012600414.pdf)确定 2026-01-26 生效，代名人预计最迟 2026-02-04 获付款。仅匹配对应发行人和 2026-01-14 或之前买入的持仓。估算在公告后的下一交易日转为应收款，预计付款期限日收盘转入可用现金。实际券商入账时间可能不同，其他公司事件按各自公告处理。
- **港股财报与价格**　东方财富 `RPT_HKF10_FN_MAININDICATOR` 按报告期及类别与[披露易](https://www1.hkexnews.hk/search/titlesearch.xhtml?lang=zh)业绩公告标题交叉匹配，保留原文链接。更正、盈利预警与董事会预告不能代替正式业绩。原始标题不含报告日期时可查[已人工核对的公告页码和报告期](../hk-results.csv)。对部分已除牌公司，再用东方财富 `RPT_HKF10_FN_BALANCE`、`RPT_HKF10_FN_INCOME` 补查基础报表，仅在报告期、币种、口径和公告日期能匹配时补充指标。港股 PE（TTM）、PB 取百度股市通多个历史区间，保留原观测日，同日优先较短区间。如果创业板旧代码的某项指标在存续期内完全没有记录，且能核实同一证券连续转板，可用新代码历史中日期早于转板日的记录补足，并在个股依据中标注来源代码。原记录即使是显式缺值也优先。恒生指数以腾讯历史交易日和新浪日线交叉核对。新浪港股日线与前复权系数用于价格和收益计算，[港股日线](../../research/sina_daily.py)与 [A 股日线](../../research/sina_mainland.py)读取器的字段格式参考 [AKShare](https://github.com/akfamily/akshare/blob/main/akshare/stock/cons.py)。只读取数据，不执行远程脚本。

### 复权与分红

[东方财富分红送转](https://data.eastmoney.com/yjfp/)的 `RPT_SHAREBONUS_DET` 表按代码分组读取实施结果、除权日、登记日、实施公告日及每 10 股分派。按日线参考价核对缺口后，用[新浪分红与配股记录](https://vip.stock.finance.sina.com.cn/corp/go.php/vISSUE_ShareBonus/stockid/600519.phtml)补充缺失日期。264 只研究和观察股票共 1,629 个分派日期，统计截至 2026-12-25。只保存必要字段的压缩索引，未保存网页或公告。没有索引时可在行情页按需联网查询，未核实的变动保留「参」标记。

核验示例包括[贵州茅台现金分红](https://static.cninfo.com.cn/finalpage/2026-12-12/1225720858.PDF#page=1)、[中际旭创中期分派](https://static.cninfo.com.cn/finalpage/2026-09-28/1225584867.PDF#page=1)、[新易盛分红与转增](https://static.cninfo.com.cn/finalpage/2026-06-04/1225351859.PDF#page=1)和[迈瑞医疗两期合并实施](https://disc.static.szse.cn/disc/disk03/finalpage/2026-05-20/5733b926-0c96-4cc1-8230-e6e99ce2aa75.PDF#page=1)。公告只作抽查。离线比对共发现 1,624 次参考价变化，都有对应日期的分派记录，其中 1 次记录落在无交易日期，与下一根有效日线对应。另有 5 次分配在按分取整的价格上没有可见变化。日期匹配不等于逐笔分派金额已经独立核实，具体以公司公告为准。

沪深[价格适配](../../research/tape.py)优先读取本地日线，缺少的行情从搜狐按需补取，分时和分钟 K 取自腾讯。价格复权按相邻收盘价与参考价等比折算，与上述分派表独立。周月图从同口径日线合并。[研究方法](../../docs/method.md)另列了三个排序因子的公开参考和本地改动。

**场内基金**　[分红与折算](../../research/fund_actions.py)从[基金档案](https://fundf10.eastmoney.com/fhsp_510300.html)读取。现金分红核对每份金额和除息日附近的参考价变化，份额折算核对比例和折算基准日后的首个交易日。例见[510300 分红](https://www.sse.com.cn/disclosure/fund/announcement/c/2021-01-11/510300_20210111_1.pdf)、159516 的[3 月折算](https://static.cninfo.com.cn/finalpage/2026-03-30/1225045464.PDF)及[7 月折算](https://static.cninfo.com.cn/finalpage/2026-07-10/1225417952.PDF)、[588170 折算](https://data.eastmoney.com/notices/detail/588170/AN202606291826547010.html)和[159995 折算](https://static.cninfo.com.cn/finalpage/2026-07-07/1225412524.PDF)。基金登记或净值除息日期可能早于场内价格变化。图上标注价格生效的交易日，详情保留原始日期。存在交易参考价时保留原值。早期缺少参考价时，只有折算系数与分派记录可互相核对才推算，并在详情标明。

**全 A 复权抽查**　2026-12-29 更新时，689009 的新浪复权系数表为空。对照下面的实施公告，按公告中的除息计算口径扣减上一交易日收盘价，四次结果均与本地回测库的参考价相符。实际派发金额和扣减额可能因差异化分红而不同。此项为离线复核，程序不写死这些数值。

| 除息日及公告 | 前收盘价（元） | 计算扣减额（元） | 参考价（元） |
|---|---:|---:|---:|
| [2024-05-24](https://pdf.dfcfw.com/pdf/H2_AN202405171633719984_1.pdf) | 40.03 | 0.2798 | 39.75 |
| [2025-06-13](https://static.cninfo.com.cn/finalpage/2025-06-07/1223803174.PDF) | 60.55 | 1.116 | 59.43 |
| [2025-10-31](https://static.cninfo.com.cn/finalpage/2025-10-25/1224734271.PDF) | 60.03 | 0.41873 | 59.61 |
| [2026-08-07](https://static.cninfo.com.cn/finalpage/2026-08-01/1225451185.PDF) | 42.60 | 1.22317 | 41.38 |

## 规则和事件

- 港股时段与休市日参考香港交易所的[证券市场交易时间](https://www.hkex.com.hk/Services/Trading-hours-and-Severe-Weather-Arrangements/Trading-Hours/Securities-Market?sc_lang=zh-cn)、[2026 年日历](https://www.hkex.com.hk/-/media/HKEX-Market/Services/Circulars-and-Notices/Participant-and-Members-Circulars/SEHK/2025/cc_SEHK_CT_075_2025.pdf)和[2027 年日历](https://www.hkex.com.hk/-/media/HKEX-Market/Services/Circulars-and-Notices/Participant-and-Members-Circulars/SEHK/2026/cc_SEHK_CT_077_2026.pdf)。临时停市与停牌以交易所公告为准。
- 沪深交易日历来自[深交所 2026 年休市安排](https://www.szse.cn/disclosure/notice/t20251222_618087.html)与[上交所 2027 年休市安排](https://www.sse.com.cn/disclosure/announcement/general/c/c_20261223_10841920.shtml)，其他年份只按周末与常规交易时段提示。
- 费用参考[证券交易印花税减半公告](https://fgk.chinatax.gov.cn/zcfgk/c102416/c5211343/content.html)及[中国结算收费项目](https://www.chinaclear.cn/zdjs/editor_file/20220701154723234.pdf#page=3)。佣金和滑点为可调情景。
- 交易限制参考[上交所交易规则](https://www.sse.com.cn/lawandrules/sselawsrules2025/trade/universal/c/c_20260424_10816492.shtml)与[深交所规则文件](https://docs.static.szse.cn/www/lawrules/service/member/W020260424702381159118.pdf#page=4)。
- 全市场回测另核对了[包头铝业、莱钢股份与大华农的换股实施公告及可流通日期](../../docs/execution-history.md#a-股换股)。
- 样本内事件见[海通证券换股](https://static.cninfo.com.cn/finalpage/2025-03-14/1222789432.PDF)、[普利制药风险提示](https://static.cninfo.com.cn/finalpage/2025-01-05/1222237959.pdf)及[摘牌公告](https://static.cninfo.com.cn/finalpage/2025-05-22/1223628733.PDF)、[闻泰科技风险警示](https://static.cninfo.com.cn/finalpage/2026-04-30/1225266560.PDF)、[易事特撤销警示](https://static.cninfo.com.cn/finalpage/2026-01-13/1224930762.PDF)。

## 可选核验工具

以下命令均从项目根目录运行，均不属于启动主程序的必要步骤。

| 命令 | 用途 |
| --- | --- |
| `python -B -m research.distributions` | 生成分红送转索引，建议在准备日线后运行，重复运行可复用完整索引 |
| `python -B -m tools.check_data` | 离线核验日线、日期、价格限制和摘要。有分红索引时同时统计日期对应关系。加 `--cross` 会联网并更新价格抽查表 |
| `python -B -m tools.check_quotes` | 联网抽查预选股盘口和量额单位，闭市时比较对应日线 |
| `python -B -m research.quotes --view --check` | 比较沪深交易所与看盘源的公开快照 |
| `python -B -m tools.check_weights` | 需 `xlrd`，在内存核对官方权重表 |
| `python -B -m tools.measure_chart` | 需 Pillow 与本地日线，核对两张示意图的文件摘要并量测图形 |
| `python -B -m tools.universe` | 需 `pdftotext`，从两份已知 PDF 重建历史持仓表，会覆盖 `universe.csv` |
| `python -B -m tools.verify_themes` | 需 `pdftotext`，查找产业公司半年报并补充引文 |

[探索组工具](../../tools/flow_cases.py)与[留出组工具](../../tools/check_panel.py)涉及滚动页面。重新采样前请单独保存研究版本，避免把后来可见的标签混入原样本。
