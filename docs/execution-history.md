# 全市场历史成交与费用

适用全 A、全港的组合、对照、压力测试。固定 150 只股票的费用规则仍见[原回测说明](method.md)。下文每项比例都按单边计算，金额以人民币或港元计。**结果是日线模拟，不能直接当作真实账户收益。**

## 成交与退出

- 调仓日收盘后排名、确定预算。下一交易日按开盘价先卖后买，卖出所得可用于当次买入。买单只有一次机会，缺价、开盘涨停或现金不足时放弃，不递补。新订单金额上限为信号日前含当日 20 日平均成交额的 5%。港股买入使用不晚于信号日的最近有效每手股数，默认缺少历史手数时排除该股。选「缺失时按目录估算」才允许用目录手数。汇总中的 `lotFallback` 仅计实际成交的回退买单。手数可能在两次快照之间变更，卖出按全部持仓股数估算。
- 停牌或缺价持仓沿用最近收盘价。开盘跌停、缺价，或卖出所得加现金仍不足支付费用时，卖单继续顺延。日志合并同一持仓连续同原因的顺延，明细和汇总保留实际交易日数。期末缺价另列最后估值日。缺价也可能来自源数据缺失。
- 前收盘价与当日参考价不同时，按两者之比调整已有持仓数量。这个近似允许碎股，没有还原每笔股息、税款、配股出资与零碎股清算。比较价格指数时，股息口径会影响超额收益。
- 已确认摘牌、无已核实对价的持仓，从摘牌日或此后的首个市场交易日起按零核销，释放仓位，不增加现金、不虚拟卖出费用。明细标为“摘牌计零”，汇总单列核销次数。这个保守假设可能低估换股、现金收购及后续清算的回收价值。无法确认摘牌日时保留缺价标记，不按停牌时长推断摘牌。
- 优先使用[已查证的特殊事件](../data/sources/README.md)。已核实的 A 股合并按下表结算。[恒生銀行](https://www1.hkexnews.hk/listedco/listconews/sehk/2026/0123/2026012300298_c.pdf#page=2)同时核对代码、发行人名称和持仓日期，注销在确认日后的首个交易日计应收，付款期限日收盘结转为可用现金。历史退市覆盖、曾用代码、风险警示期间与每手股数仍可能不完整。事后统计应结合各期覆盖率、缺价和核销记录阅读。

### A 股换股

对持有普通流通股的模拟账户，按最终实施比例换股，保留原始买入成本。原股停牌至新增股份上市前沿用最后成交价，不提前释放现金。新增股份可流通后按对应证券的开盘价和交易限制尝试卖出，无法成交时顺延。折算允许小数股，未还原现金选择权、零股分配和个别股东限售。图表旁的说明和导出数据分别标明换股及未核实对价的代码。

| 原持仓 | 换入证券 | 每股换入股数 | 新增流通股上市日 | 核对资料 |
| --- | --- | ---: | --- | --- |
| 600472 包头铝业 | 601600 中国铝业 | 1.48 | 2008-01-04 | [实施提示](https://static.cninfo.com.cn/finalpage/2007-12-27/36301702.PDF#page=1) · [上市公告](https://static.cninfo.com.cn/finalpage/2007-12-29/36385661.PDF#page=2) |
| 600102 莱钢股份 | 600022 济南钢铁 | 2.41 | 2012-03-08 | [实施结果，第 1 至 2 页](https://static.cninfo.com.cn/finalpage/2012-03-06/60629487.PDF#page=1) |
| 300186 大华农 | 300498 温氏股份 | 0.8070 | 2015-11-02 | [换股公告](https://static.cninfo.com.cn/finalpage/2015-10-29/1201740792.PDF#page=1) · [上市公告书](https://static.cninfo.com.cn/finalpage/2015-10-29/1201740786.PDF#page=7) |
| 600837 海通证券 | 601211 国泰君安 | 0.62 | 2025-03-17 | [上市公告](https://static.cninfo.com.cn/finalpage/2025-03-14/1222789432.PDF) |

### 港股现金退出

核对[历史证券身份](../data/hk-history.csv)、最后可交易日期、摘牌日与公司名称。表中现金价格链接到方案条款，确认公告链接到生效和付款安排。回测从公告后的下一交易日起确认应收款，预计付款期限日收盘转为可用现金，不提前投入下一轮选股。寄发支票的期限与券商实际到账日可能不同。全部金额按每股港元计。

| 原代码与公司 | 最后交易 | 每股现金 | 确认公告 | 模拟结算 |
| --- | --- | ---: | --- | --- |
| 00735 中国电力清洁能源 | 2019-07-16 | [5.45](https://www1.hkexnews.hk/listedco/listconews/sehk/2019/0328/ltn201903282227.pdf#page=2) | [2019-08-19](https://www1.hkexnews.hk/listedco/listconews/sehk/2019/0819/ltn20190819583.pdf#page=2) | 2019-08-28 |
| 00903 冠捷科技 | 2019-11-04 | [3.86](https://www1.hkexnews.hk/listedco/listconews/sehk/2019/0812/ltn20190812773.pdf#page=2) | [2019-11-13](https://www1.hkexnews.hk/listedco/listconews/sehk/2019/1113/2019111300185.pdf#page=2) | 2019-11-21 |
| 00161 中航国际控股 | 2020-03-11 | [9.00](https://www1.hkexnews.hk/listedco/listconews/sehk/2019/1002/2019100201606.pdf#page=3) | [2020-04-17](https://www1.hkexnews.hk/listedco/listconews/sehk/2020/0417/2020041701280.pdf#page=2) | 2020-04-28 |
| 00056 联合地产（香港） | 2020-08-14 | [1.92](https://www1.hkexnews.hk/listedco/listconews/sehk/2020/0420/2020042001582.pdf#page=2) | [2020-11-25](https://www1.hkexnews.hk/listedco/listconews/sehk/2020/1125/2020112500193.pdf#page=2) | 2020-12-04 |
| 02345 上海集优 | 2021-01-12 | [1.60](https://www1.hkexnews.hk/listedco/listconews/sehk/2020/1015/2020101501263.pdf#page=2) | [2021-01-20](https://www1.hkexnews.hk/listedco/listconews/sehk/2021/0120/2021012000067.pdf#page=2) | 2021-01-29 |
| 01296 国电科环 | 2022-05-23 | [1.08](https://www1.hkexnews.hk/listedco/listconews/sehk/2022/0124/2022012401183.pdf#page=2) | [2022-05-30](https://www1.hkexnews.hk/listedco/listconews/sehk/2022/0530/2022053000023.pdf#page=3) | 2022-06-09 |
| 00665 海通国际 | 2023-12-29 | [1.52](https://www1.hkexnews.hk/listedco/listconews/sehk/2023/1006/2023100601477.pdf#page=2) | [2024-01-10](https://www1.hkexnews.hk/listedco/listconews/sehk/2024/0110/2024011000038.pdf#page=2) | 2024-01-18 |
| 00207 大悦城地产 | 2025-11-18 | [0.62](https://www1.hkexnews.hk/listedco/listconews/sehk/2025/0731/2025073102020.pdf#page=2) | [2025-11-26](https://www1.hkexnews.hk/listedco/listconews/sehk/2025/1126/2025112600001.pdf#page=3) | 2025-12-04 |
| 00011 恒生银行 | 2026-01-14 | [155.00](https://www.hsbc.com/news-and-views/news/media-releases/2025/hsbc-and-hang-seng-bank-announce-despatch-of-scheme-document-on-proposed-privatisation) | [2026-01-26](https://www1.hkexnews.hk/listedco/listconews/sehk/2026/0126/2026012600414.pdf) | 2026-02-04 |
| 00626 大众金融控股 | 2026-11-24 | [2.50](https://www1.hkexnews.hk/listedco/listconews/sehk/2026/0908/2026090800612.pdf#page=2) | [2026-12-08](https://www1.hkexnews.hk/listedco/listconews/sehk/2026/1208/2026120800117.pdf#page=2) | 2026-12-16 |

00735 采用现金选择，00903 采用在香港上市的股份口径。00161 假设持有至合并生效，按 7 个营业日推算结算。00056 的每股 1.92 港元包含方案对价 0.42 和特别股息 1.50，最后交易后不重复计息。合并案例按普通股东收取现金估算，未模拟异议股东的特别程序。

[00692](https://www.hkex.com.hk/news/regulatory-announcements/2019/1912062news?sc_lang=zh-hk)、[00404](https://www.hkex.com.hk/News/Regulatory-Announcements/2019/191227news?sc_lang=zh-HK)、[01322](https://www.hkex.com.hk/news/regulatory-announcements/2020/201008news?sc_lang=zh-hk)、[01131](https://www.hkex.com.hk/News/Regulatory-Announcements/2022/220126news?sc_lang=zh-HK)、[00678](https://www.hkex.com.hk/News/Regulatory-Announcements/2023/230511news?sc_lang=zh-cn)、[00766](https://www.hkex.com.hk/News/Regulatory-Announcements/2023/2302152news?sc_lang=zh-HK)、[01859](https://www.hkex.com.hk/News/Regulatory-Announcements/2025/250128news?sc_lang=zh-HK) 的交易所公告确认了摘牌。若没有可核实的回收对价，回测按零核销，并在回测结果的估值说明中列出相应代码。这一保守假设可能低估实际回收额。

## 价格单位与除权

### 沪深北

[参考价核验](../research/breadth_actions.py)从新浪独立复权序列中提取相邻倍率变化。对 1993-04-07 之后有前收的交易日，按两次真实交易间的事件累乘，计算到分。日线已给出不同于前收的有效除权参考价时优先保留。新增、重拉和首次同步都检查停牌期间的分配。若已确认的权益事件尚未反映在独立序列中，日线参考价又沿用前收，保留其余进度并提示重试。若新旧日线重叠日的开盘价、收盘价或参考价不一致，重新核对该股完整记录。除权修正不改变实际成交价、成交量和交易日期。

分配表与实际交易日有出入时，只接受指定证券和日期同时匹配的记录。000011 的 1993-07-16 对应 07-19，600699 的 1994-04-14 对应 04-18，000409、000419、000430 的 1996-12-27 对应 12-30。各股都在后一个日期出现独立复权变化和不同于前收的参考价。600295 的 [2000 年度分红公告第二条](https://static.cninfo.com.cn/finalpage/2001-07-01/507659.html)明确排除流通 A 股，2001-07-11 不计入该股除息。1993-04-07 及以前的面值转换和分配日期缺少统一口径，仅采用已核对的日线及单位转换。000001、000002 在 1991 年的分配时间存在歧义。

| 代码 | 事件与依据 | 本地核对的未复权收盘价 → 参考价 |
| --- | --- | --- |
| 000993 | [每 10 股流通股获转增 7.3 股](https://disc.static.szse.cn/disc/disk01/finalpage/2009-08-06/8ff2b4ed-a451-470f-a42e-827ef57dbcb3.PDF#page=1) | 2006-08-02，6.33 → 3.66 |
| 600705 | [每 10 股获 8 股及定向转增 13 股](https://static.cninfo.com.cn/finalpage/2013-11-05/63236996.PDF#page=1) | 2012-08-30，4.44 → 1.43 |
| 300429 | [每 10 股转增 21 股](https://static.cninfo.com.cn/finalpage/2017-04-26/1203382031.PDF#page=33)，权益事件发生在停牌期间 | 2016-09-27 复牌，123.70 → 39.90 |

### 港股

[股价单位核验](../research/breadth_hk_prices.py)只处理能对应到同一发行标识的记录。对部分早期价格单位冲突的代码，腾讯和新浪都记录了成交才保留该日，要求两源在衔接处连续 12 个收盘价一致。样本稀少、识别冲突及缺少独立来源时仍可能有误。三处缺公告的早期单位变化（00211、00245、00286）仅在两源当日开盘和前收的比例交叉吻合时估算，单独计数。

早期手动核对了 [01114 和 00557 的红股](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2000/FB_2000.pdf#page=52)、[00557 的资本分派](https://www.hkexnews.hk/listedco/listconews/sehk/2001/0420/0557/f104.pdf#page=1)、[00273 的换股](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2003/FB_2003.pdf#page=48)、[00663 的公开发售除权日期](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2003/FB_2003.pdf#page=53)、[00577 的合股](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2004/FB_2004.pdf#page=49)和[同期发售](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2004/FB_2004.pdf#page=52)。这些记录均只影响参考价。

**长期停牌后复牌**　只在证券标识、前一交易日、前收及复牌日同时匹配时，按同一股数单位重算。令合股倍数为 M，每股合并股可认购 Q 股、获赠 B 股，认购价为 S。参考价为 `(前收 × M + Q × S) / (1 + Q + B)`，取到 0.001 港元。若发售后再次合股，先把股数及认购价换算到最终单位。例，00627 停牌前收 0.014 港元，100 合 1，另有 2 股红股及 5 股每股 0.15 港元的发售，参考价为 0.269 港元。未按复牌后的涨跌幅筛选或截断收益。这里估算的是复权收益，未逐笔模拟投入认购款、超额申请、认购失败或个别账户的资格。

| 核对代码 | 港交所依据（年度统计页码按 PDF 计） |
| --- | --- |
| 00689 | [2006 年合股](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2006/FB_2006.pdf#page=50)和[发售](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2006/FB_2006.pdf#page=52) |
| 00928、01220 | [00928 首次合股](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2010/FB_2010.pdf#page=58)、[2011 年合股](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2011/FB_2011.pdf#page=63)及[公开发售](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2011/FB_2011.pdf#page=66) |
| 00439、00456、01076、01139、02326、02336 | [2012 年合股](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2012/FB_2012.pdf#page=60)、[红股](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2012/FB_2012.pdf#page=61)及[公开发售](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2012/FB_2012.pdf#page=62)，另见 [00456 年报](https://www.hkexnews.hk/listedco/listconews/sehk/2014/0429/ltn20140429274.pdf#page=85) |
| 00627、01175、08148 | [2013 年红股](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2013/FB_2013.pdf#page=63)、[主板发售](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2013/FB_2013.pdf#page=64)及[GEM 发售](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2013/FB_2013.pdf#page=669) |
| 00334、00274、00865、02309 | [2015 年统计，第 70 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2015/FB_2015.pdf#page=70)、[2016 年统计，第 65 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2016/FB_2016.pdf#page=65)及[第 66 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2016/FB_2016.pdf#page=66) |
| 00948 | [2017 年统计，第 70 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2017/FB_2017.pdf#page=70)，[发行人给出的美元认购价折合港元数](https://www.hkexnews.hk/listedco/listconews/sehk/2017/0925/ltn20170925436.pdf#page=47) |
| 01007、01116 | [2018 年统计，第 74 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2018/FB_2018.pdf#page=74) |
| 08173、00254 | [08173 股本重组](https://www.hkex.com.hk/-/media/HKEX-Market/Services/Circulars-and-Notices/Participant-and-Members-Circulars/SEHK/2019/PMI2019106_c.pdf#page=1)、[优先发售价格与比例](https://www.hkex.com.hk/-/media/HKEX-Market/Services/Circulars-and-Notices/Participant-and-Members-Circulars/SEHK/2019/PMI2019108_c.pdf#page=1)、[00254 发售调整](https://www.hkex.com.hk/-/media/HKEX-Market/Services/Circulars-and-Notices/Participant-and-Members-Circulars/SEHK/2022/PMI2022020_e.pdf#page=1) |

**供股与公开发售**　某些历史倍率相当于用除权日收盘价折算认购权益。用它回放当天开盘成交会引入还不知道的收盘价。对已核对的 34 个代码、51 次发售，程序按[港交所的供股参考价公式](https://www.hkex.com.hk/-/media/HKEX-Market/Services/Circulars-and-Notices/Participant-and-Members-Circulars/SEHK/2020/PMI2020012_e.pdf#page=1)及上面的股数换算，在相邻交易日、前收和发行标识同时匹配时，按条款重算到厘。这里只改原持仓的折算比例。原始开盘、收盘、成交量和当日新买入的股数不变。

例如 00692 在 [2010-11-17](https://www1.hkexnews.hk/listedco/listconews/sehk/2010/1129/ltn20101129225.pdf) 每持有 1 股可按 0.05 港元认购 8 股，前收 0.237 港元，参考价为 `(0.237 + 8 × 0.05) / 9 ≈ 0.071` 港元。[2011-06-15](https://www1.hkexnews.hk/listedco/listconews/sehk/2011/0629/ltn20110629181.pdf) 每股可认购 22 股，前收 0.310 港元，参考价为 0.061 港元。两次都按理论除权价计回报，未模拟卖出供股权、全额缴款或新股到账等待期。

<details>
<summary>查看供股和公开发售的核对依据</summary>

日期按除权日，若普通柜台报价中断，则在下一条有成交的普通柜台记录折算。年度按港交所统计册归属，可能跨年。逐笔发生日、前收与条款见 [OFFERS](../research/breadth_hk_prices.py)。部分特殊例子包括 [00198 停牌期间发售](https://www1.hkexnews.hk/listedco/listconews/sehk/2009/0706/ltn20090706832.pdf)、[00275 认购后才合股](https://www1.hkexnews.hk/listedco/listconews/sehk/2011/0322/ltn20110322240.pdf)、[08108 每认购 5 股另送 1 股](https://www1.hkexnews.hk/listedco/listconews/gem/2016/0719/gln20160719009.pdf)、[08202 合股后发售](https://www1.hkexnews.hk/listedco/listconews/gem/2014/1111/gln20141111009.pdf)和 [08212 的 30 股发售](https://www1.hkexnews.hk/listedco/listconews/gem/2015/0623/gln20150623035.pdf)。附送认股权证与直接送股分开处理，[00275 的权证](https://www1.hkexnews.hk/listedco/listconews/sehk/2009/0220/ltn20090220089.pdf)没有当作红股。

| 统计年度 | 港交所年度统计页码及核对代码 |
| --- | --- |
| 2009 | [第 61 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2009/FB_2009.pdf#page=61) 00275、01174　[第 62 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2009/FB_2009.pdf#page=62) 00155、00198 |
| 2010 | [第 60 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2010/FB_2010.pdf#page=60) 00449、00885　[第 61 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2010/FB_2010.pdf#page=61) 00692　[第 601 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2010/FB_2010.pdf#page=601) 08171、08212、合股 |
| 2011 | [第 63 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2011/FB_2011.pdf#page=63) 合股　[第 65 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2011/FB_2011.pdf#page=65) 00275、00692、00885　[第 557 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2011/FB_2011.pdf#page=557) 08266 |
| 2012 | [第 62 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2012/FB_2012.pdf#page=62) 00692、02366　[第 523 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2012/FB_2012.pdf#page=523) 08212 |
| 2013 | [第 64 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2013/FB_2013.pdf#page=64) 00307、00885　[第 65 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2013/FB_2013.pdf#page=65) 00801　[第 669 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2013/FB_2013.pdf#page=669) 08108、08192、08351 |
| 2014 | [第 70 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2014/FB_2014.pdf#page=70) 01174、01249　[第 729 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2014/FB_2014.pdf#page=729) 合股　[第 730 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2014/FB_2014.pdf#page=730) 08165、08202、08212、08351 |
| 2015 | [第 67 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2015/FB_2015.pdf#page=67) 合股　[第 70 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2015/FB_2015.pdf#page=70) 01019　[第 71 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2015/FB_2015.pdf#page=71) 00221、00275、00705　[第 740 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2015/FB_2015.pdf#page=740) 合股　[第 741 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2015/FB_2015.pdf#page=741) 08116、08192、08212、08242、08265 |
| 2016 | [第 63 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2016/FB_2016.pdf#page=63) 合股　[第 65 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2016/FB_2016.pdf#page=65) 00275　[第 609 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2016/FB_2016.pdf#page=609) 合股　[第 610 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2016/FB_2016.pdf#page=610) 08108、08272 |
| 2017 | [第 70 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2017/FB_2017.pdf#page=70) 00706、01639　[第 826 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2017/FB_2017.pdf#page=826) 合股　[第 827 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2017/FB_2017.pdf#page=827) 08072、08165、08192、08212 |
| 2020 | [第 76 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2020/FB_2020.pdf#page=76) 合股　[第 78 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2020/FB_2020.pdf#page=78) 00572、00729、02868　[第 147 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2020/FB_2020.pdf#page=147) 08089 |
| 2021 | [第 87 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2021/FB_2021.pdf#page=87) 合股　[第 89 页](https://www.hkex.com.hk/-/media/HKEX-Market/Market-Data/Statistics/Consolidated-Reports/HKEX-Fact-Book/HKEx-Fact-Book-2021/FB_2021.pdf#page=89) 00997 |

</details>

临时柜台可能有交易而常用代码没有报价。临时股数、现金分派、附送期权和超长停牌的处理尚不完整。未核实的情形没有套用上表参数，读者可用逐笔交易、缺价标记和相关公告复核。

## 开盘价格限制

A 股以当日参考价计算涨跌停，按分四舍五入并保留至少一个最小变动单位。缺乏盘口队列时，涨停不模拟买入，跌停不模拟卖出。港股不套用 A 股日涨跌停规则。行情有开盘价并不能证明实际订单可以完全成交。

| 时段或板块 | 模拟规则与出处 |
| --- | --- |
| 沪深主板 | [1996-12-16 起](https://www.szse.cn/aboutus/research/secuities/documents/t20051123_530823.html)通常为 10%。此前各地制度多变，模型不加统一上限。按[价格最小单位规则](https://investor.szse.cn/knowledge/stock/deal/t20180801_553961.html)取整。 |
| 风险警示 | 禁止新增仓位并尝试退出。主板历史限幅 5%，[2026-07-06 起调整至 10%](https://star.sse.com.cn/aboutus/mediacenter/hotandd/c/c_20260424_10816474.shtml)。 |
| 创业板、科创板、北交所 | [创业板](https://www.szse.cn/aboutus/trends/conference/t20200821_580925.html)自 2020-08-24 由 10% 调为 20%，改革前已进入退市整理的仍按 10%。[科创板](https://www.sse.com.cn/lawandrules/sselawsrules2025/stocks/exchange/c/c_20260424_10816482.shtml)为 20%，[北交所](https://www.bse.cn/qt/200025234.html)为 30%。 |
| 上市与退市 | 使用已知上市时间和交易日历标记新股首日、适用注册制板块前五日等例外。未重建[旧发行价申报范围](https://www.sse.com.cn/aboutus/mediacenter/hotandd/c/c_20150912_3988762.shtml)，新股首日也没有前一日持仓信号。退市整理禁止新买，按[原制度](https://www.sse.com.cn/aboutus/mediacenter/hotandd/c/c_20191018_4929400.shtml)保留限幅，[2020 年底改革](https://www.sse.com.cn/aboutus/mediacenter/hotandd/c/c_20201231_5294528.shtml)后首日放开，次日起按[相应板块](https://www.szse.cn/www/investor/knowledge/stock/deal/t20210127_584470.html)处理，过渡个案可能不同。 |

## 费用

佣金率在自由协商阶段使用界面输入，单笔最低金额、滑点在整个样本沿用用户设定。1 个基点等于 0.01%。按日、单只股票、单笔成交估算，逐项取到分。实际券商的佣金减免、合单和代收费可能不同。[代码及分段表](../research/breadth_costs.py)可直接核对。

### 沪深与北交所

- [证监会 2002 年公报](https://www.csrc.gov.cn/csrc/c100024/c1492350/1492350/files/928bdd362fa24b79bdadb0072d67acee.pdf#page=34)记载调整前沪深 A 股固定佣金为 35 个基点。2002-05-01 前以该水平估计，之后使用用户费率。佣金按含交易经手、监管等费用理解。
- 印花税按[历次税率调整](https://finance.people.com.cn/n1/2023/0828/c1004-40065300.html)分段。深圳早期按 6‰，[1991-06-01 起按 3‰](https://www.sz.gov.cn/zfgb/1991/gb17/content/post_10029293.html)。上海采用[1991-10-10 起 3‰](https://www.sse.com.cn/aboutus/publication/actofcourt/law/list/c/10643469/files/c40443f8f0364e808e3dc15a46236284.pdf#page=4)的近似，之前未计。此后按 5‰、4‰、2‰、1‰、3‰、1‰ 调整。[2008-09-19 起仅卖方缴纳](https://www.mof.gov.cn/zhengwuxinxi/caizhengxinwen/200809/t20080919_76432.htm)，[2023-08-28 起减半](https://www.mof.gov.cn/jrttts/202308/t20230828_3904235.htm)至 0.5‰。
- 早期沪市过户费假设面值每股 1 元，按投资者合计负担估计。2012-06-01 前为面额的 1‰、最低 1 元，此后为 0.75‰，2012-09-01 起为 0.6‰。参见[证监会说明](https://www.csrc.gov.cn/csrc/c100028/c1002502/content.shtml)和[登记机构与券商两部分的区分](https://www.chinanews.com/stock/2013/02-06/4552949.shtml)。同期深市不另加过户费。[2015-08-01 起](https://www.sse.com.cn/aboutus/mediacenter/hotandd/c/c_20150912_3988866.shtml)改按成交额，沪深 0.02‰，北交所成立后 0.025‰，[2022-04-29 起](https://jrj.wuhan.gov.cn/ynzx_57/xwzx/202204/t20220429_1964160.shtml)统一为 0.01‰。

### 香港

- [最低佣金 25 个基点](https://www.hkex.com.hk/News/News-Release/2000-SEHK/0308?sc_lang=en)沿用到 [2003-04-01 取消下限](https://www.hkex.com.hk/News/News-Release/2003/0301152news?sc_lang=en)。
- 印花税按[香港税务局历年税率及进位规则](https://www.ird.gov.hk/eng/pdf/sd_stock_rates.pdf)双向计算。自样本起先后采用 0.125%、0.1125%、0.1%、0.13%，[2023-11-17 起恢复 0.1%](https://www.hkex.com.hk/-/media/HKEX-Market/Services/Circulars-and-Notices/Participant-and-Members-Circulars/SEHK/2023/ce_SEHK_CT_158_2023.pdf#page=1)。
- [2001 年交易费与征费拆分](https://www.hkex.com.hk/News/News-Release/2001/0107192news?sc_lang=en)前按 0.01% 合计估算。之后按[港交所费表](https://www.hkex.com.hk/Services/Rules-and-Forms-and-Fees/Fees/Securities-%28Hong-Kong%29/Trading/Transaction?sc_lang=en)和 [2010 年征费调整](https://www.hkex.com.hk/-/media/HKEX-Market/Services/Circulars-and-Notices/Participant-and-Members-Circulars/SEHK/2010/CTMO03710B.pdf)处理。假定交易系统使用费转嫁至投资者，[2023-01-01 起取消每笔 0.5 港元，交易费调至 0.00565%](https://www.hkex.com.hk/News/Market-Communications/2022/221101news?sc_lang=en)。
- 交收费用按每边成交额的 0.002%、最低 2 港元、最高 100 港元近似早期水平，[2025-06-30 起](https://www.hkex.com.hk/-/media/HKEX-Market/Services/Circulars-and-Notices/Participant-and-Members-Circulars/HKSCC/2025/ce_HKSCC_SET_022_2025.pdf#page=1)改为 0.0042%，取消最低和最高金额。
