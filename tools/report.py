"""Rebuild only the named, compact research outputs. No downloads or historical copies."""
from __future__ import annotations

import csv
import io
import shutil
from statistics import median

from research.evidence import evidence, PICKS, RELAY, PICTURE
from research.experiments import analyze, compare, compact
from research.classic import GROUPS
from research.indicators import MODELS
from research.market import BASE, membership
from research.rules import FACTORS,Settings
from research.storage import MIB, MIN_FREE, save_bytes
from research.paths import DOCS, REPORTS, LEDGERS, ensure_directory
from research.themes import overview, watchlists

FAMILIES={"filters":"条件拆分","models":"趋势模型","stress":"敏感性","split":"分段重跑"}


def pct(x):
    return "—" if x is None else f"{x:+.2%}"


def frac(x):
    return "—" if x is None else f"{x:.2%}"


def table(head,rows):
    def line(row):
        return "| "+" | ".join(map(str,row))+" |"
    return "\n".join([line(head),line(["---"]+["---:"]*(len(head)-1)),*(line(r) for r in rows)])


def csv_data(header,rows):
    buffer=io.StringIO(newline="")
    out=csv.writer(buffer)
    out.writerow(header)
    for row in rows:
        out.writerow([("'"+v if isinstance(v,str) and v.startswith(("=","+","@","-")) else v) for v in row])
    return buffer.getvalue().encode("utf-8-sig")


def ledgers(a,c):
    names=membership()
    files={}
    files["组合净值.csv"]=csv_data(["交易日","策略净值","沪深300价格净值","同池等权净值","回撤","收盘仓位","持股数","资产元","现金元"],
        ([r[0],round(r[1],9),round(r[2],9),round(eq,9),round(r[3],9),round(r[4],8),*r[5:]]
         for r,eq in zip(a["curve"],a["equal"],strict=True)))
    rows=sorted(a["trades"]+a["open"],key=lambda t:(t["entry"],t["code"]))
    files["交易清单.csv"]=csv_data(
        ["原代码","名称","估值代码","G日","信号日","入场日","买入价","买入股数","调整后股数","含买入费用成本元","活跃度","压力",
         "退出指令日","卖出日","估值日","卖价或末值","持有交易日","卖出顺延","调整次数","原因","状态","费用及滑点元","盈亏元","收益率小数"],
        ([t["code"],names[t["code"]],*(t[k] for k in ("symbol","anchor","signal","entry","entryPrice","units","qty","cost",
          "activity","flow","due","exit","asof","price","days","delays","ex","reason")),
          "平仓" if t["exit"] else "持仓",t["fees"],t["pnl"],round(t["ret"],9)] for t in rows))
    files["对照实验.csv"]=csv_data(
        ["类别","说明","对应默认","首个交易日","末个交易日","累计收益","年化收益","最大回撤","平仓胜率","平仓数","夏普","平均仓位","超额","费用及滑点元",*a["settings"].keys()],
        ([FAMILIES[v["group"]],v["label"],"是" if v["selected"] else "否",v["start"],v["end"],
          *(round(v[k],9) if v[k] is not None else None for k in ("total","annual","drawdown","win","trades","sharpe","exposure","excess","charges")),
          *(v["settings"][k] for k in a["settings"])] for v in c["variants"]))
    return files


def classic_table():
    rows=[]
    for group,keys in GROUPS.items():
        for model in keys:
            def stats(**kwargs):
                return compact(Settings(model=model,filters="g",**kwargs))[0]
            s=stats()
            lead=stats(end="2024-12-31")
            later=stats(start="2025-01-01")
            stress=stats(slip=10)
            rows.append([group,MODELS[model],pct(s["total"]),pct(s["annual"]),pct(s["drawdown"]),
                         frac(s["win"]),s["trades"],pct(lead["total"]),pct(later["total"]),pct(stress["total"])])
    return table(["分类","技术规则","累计","年化","最大回撤","平仓胜率","平仓数","前段","后段","10 bp 滑点"],rows)


def factor_tables():
    names=membership()
    stats=[]
    tests=[]
    risk={}
    settings=["持仓 5 只","持仓 10 只","持仓 20 只","滑点 0 bp","滑点 10 bp","滑点 20 bp","前段","后段"]
    for model,name in FACTORS.items():
        cfg=Settings(model=model)
        s=analyze(cfg)["summary"]
        w=s["peakWeight"]
        stats.append([name,pct(s["total"]),pct(s["annual"]),pct(s["drawdown"]),len(s["reviews"]),
                      s["trades"],s["open"],frac(w["weight"]),names.get(w["code"],"—"),w["date"]])
        changes={x["label"]:x["total"] for x in compare(cfg)["variants"]}
        tests.append([name,*(pct(changes[k]) for k in settings)])
        risk[model]=(s,w)
    low=risk["lowvol"][0]
    heavy=risk["momentum"][1]
    return "\n\n".join([
        table(["规则","累计","年化","最大回撤","选股期数","平仓数","期末持有","最高单股占比","股票","发生日期"],stats),
        f"低波动共平仓 {low['trades']} 笔，期末仍持有 {low['open']} 只。中期动量在 {heavy['date']} "
        f"对{names[heavy['code']]}的收盘权重达到 {frac(heavy['weight'])}。等额开新仓不能限制持仓后续的集中度。",
        "### 改变持仓数、滑点和区间后的累计收益",
        table(["规则",*settings],tests),
        "每列单独重跑。未替换的参数保持默认，前后段以 2025 年为界各自从空仓开始。"
        "四种方法均采用本项目的股票池和交易约束。样本短，行业集中、持仓漂移和个别大幅波动都会影响结果。"
    ])


def report(a,c,e):
    s=a["summary"]
    n=s["counts"]
    fee=s["fees"]
    ref=s["benchmark"]
    eq=s["equal"]
    labels=e["external"]["groups"]
    picture=e["chart"]
    h=picture["heights"]
    names=membership()
    variants=c["variants"]
    lookup={v["label"]:v for v in variants}
    def test(t):
        return pct(lookup[t]["total"])
    def comparison(which):
        return table(["方案","累计","年化","最大回撤","平仓胜率","平仓数","均仓"],
            ([v["label"],pct(v["total"]),pct(v["annual"]),pct(v["drawdown"]),frac(v["win"]),v["trades"],frac(v["exposure"])]
             for v in variants if v["group"]==which))
    def count(g):
        x=labels[g]
        return f"{x['hits']['confirm']}/{x['n']}"
    def segment(name,k):
        x=e["flow"][name][k]
        return f"{x['hits']}/{x['n']}（{x['hits']/x['n']:.1%}）"
    def example(t):
        return [f"{names[t['code']]} {t['code']}",t["signal"],t["entry"],t["exit"],t["reason"],pct(t["ret"]),f"{t['pnl']:,.2f}"]
    deals=sorted(a["trades"],key=lambda x:x["pnl"])
    years=table(["年份","策略","沪深 300"],([year,pct(x),pct(y)] for year,x,y in a["yearly"]))
    examples=table(["股票","信号","开盘买入","开盘退出","原因","收益率","净盈亏（元）"],
                   [example(deals[0]),example(deals[1]),example(deals[-2]),example(deals[-1])])
    flow=table(["数据集","股票数","日线压力","仅看涨跌","收盘区间"],
        ([label,e["flow"][g]["symbols"],segment(g,"pressure"),segment(g,"change"),segment(g,"clv")]
         for label,g in (("探索","discovery"),("留出股票","validation"))))
    breakdown=[]
    for title,key in (("暗盘","dark"),("明盘","visible"),("合计","net")):
        items=[r for r in e["flow"]["validation"]["rows"] if r[key]!=0]
        correctly=lambda r,model:(r[key]>0)==(r[model]>0)
        win=sum(correctly(r,"pressure") and not correctly(r,"change") for r in items)
        lost=sum(not correctly(r,"pressure") and correctly(r,"change") for r in items)
        breakdown.append([title,len(items),sum(correctly(r,"pressure") for r in items),
                          sum(correctly(r,"change") for r in items),win,lost])
    components=table(["留出目标","非零条数","压力命中","涨跌命中","压力独对","涨跌独对"],breakdown)
    horizons=table(["持有交易日","有效次数","目标开盘受阻","平均","中位数","正收益占比"],
        ([v["days"],v["n"],v["unpriced"],pct(v["avg"]),pct(v["median"]),frac(v["positive"])] for v in c["events"]))
    detail=table(["模型","图上命中","图上多报","外部日期命中"],
          ([label,f"{picture['gs'][k]['hits']}/3",picture["gs"][k]["extra"],
            f"{labels['all']['hits'][k]}/{labels['all']['n']}"] for k,label in MODELS.items()))
    metrics=table(["组合","累计收益","年化收益","最大回撤","年化波动","夏普"],
        ([label,pct(row["total"]),pct(row["annual"]),pct(row["drawdown"]),frac(row["volatility"]),f"{row['sharpe']:.2f}"]
         for label,row in (("三项共振，已扣摩擦",s),("沪深 300 价格指数",ref),("固定池等权，未扣费",eq))))
    groups=watchlists()
    stats=overview()
    rows=[]
    for label,items in groups.items():
        points=[(r["name"],stats["rows"][r["code"]]) for r in items if r["code"] in stats["rows"]]
        liquid=sorted(points,key=lambda x:-x[1]["amount"])[:2]
        rows.append([label,len(points),f"{median(q['change'] for _,q in points):+.2f}%",
                     f"{sum(q['amount'] for _,q in points)/1e8:,.2f}","、".join(k for k,_ in liquid)])
    sectors=table(["组别","家数","涨跌中位数","合计成交额（亿）","组内成交额前二"],rows)
    return f"""# 观澜 · 决策先锋三项指标复现与回测

固定数据截至 **{s['end']}**　｜　[打开策略研究台](http://127.0.0.1:8765/#test)　｜　[方法与公式](method.md)　｜　[原始资料索引](../data/sources/README.md)

**结论**　复合均线确认模型能解释一部分公开标记。默认三项共振组合累计 **{pct(s['total'])}**，最大回撤 **{pct(s['drawdown'])}**。在当前样本与规则下，资金条件没有进一步减少信号。现有证据不足以确认原厂公式，也不支持用这套规则直接交易。

## 1　公开标记能解释多少

[同花顺示例]({PICTURE}) 的两张公开版本展示同一段走势。以极值和逐日价格对齐到天音控股 000829，推定为 2021-06-17 至 2021-09-09，共 61 根日线。可辨识的趋势标记为 06-24 的 G、07-19 的 S 和 07-30 的 G。最后一次标记当天收盘 8.40 元，下一交易日开盘 8.70 元，图上的后续高点不能作为预先指定的卖出价。

{detail}

[2 月记录]({RELAY}) 和 [7 月记录]({PICKS}) 合计 41 条，1 条日期有歧义，未计分。默认模型在开发组命中 {count('develop')}，同一公开表的后段核对组 {count('check')}，推荐日与标记日相同的组 {count('same_day')}。后者 5 条都在前一交易日出现模型 G，仍按原日期计为未命中。总体为 **{count('all')}**。这些都是别人挑出的正例，缺少完整反例与 S 序列，无法推断全市场准确率、误报率或盈利概率。计算收益前已根据这些案例选择趋势模型，分段重跑也不属于真正的样本外检验。

**活跃度**　以价格振幅候选式和阈值 3 识别紫柱，{picture['purple']['hits']}/61 个日期一致，其中 2 日模型判有、图上未读出。前五日均量的 1.5 倍规则仅 {picture['volume']['hits']}/61。对能测量的 {h['n']} 根柱，绝对误差均值 {h['mae']:.3f}、最大 {h['worst']:.3f}。阈值 6 作为独立筛选参数，未由一张图证实。

**资金方向**　图上可判读的 {picture['flow']['pressure']['n']} 日中，压力分和直接取涨跌方向均命中 {picture['flow']['pressure']['hits']} 日。另用[第三方方向标签](https://www.darkflow.work/netflow-ranking)核对，不同平台的统计口径可能不同。

{flow}

探索和留出组没有重复股票。留出组 47 只候选仅 36 只有可见记录。320 个观测里，压力分只比涨跌方向多吻合一次。样本有缺失且时间相关，无法据此还原逐笔净额、隐蔽委托或判断真实交易主体。

按第三方分项分别检验同一模型。分项为零时没有方向，予以剔除。表末两列给出两个模型判断不同且只有其一吻合的次数。

{components}

## 2　持仓回测

区间 {s['start']} 至 {s['end']}，共 {s['sessions']:,} 个交易日。以 2022 年半年报已披露的两只 ETF 前 50、100 只持仓组成固定观察样本。起始 100 万元，最多 8 仓。同日 G、活跃度 ≥ 6、压力 > 0，信号日成交额优先。下一交易日开盘模拟买入，S 或持满 20 个交易日后的下一开盘退出，含费用、滑点和开盘可成交限制。期末不强平。

{metrics}

策略相对沪深 300 的累计差为 {100*s['excess']:+.2f} 个百分点，回撤区间 {s['peak']} 至 {s['trough']}。平均仓位 {frac(s['exposure'])}。基准和同池等权的股息及成本口径不同，不能把差额直接解释成选股能力。

{years}

首尾年份均按实际覆盖区间。年度收益继承上年头寸，以下分段实验各自从空仓开始。

### 成交和账目

- {n['g']:,} 条 G 中，{n['passed']:,} 条满足全部条件，{n['capacity']:,} 条受仓位限制，形成 {n['orders']:,} 条已到开盘的委托，取消 {n['skipped']} 条，实际建仓 {n['entries']} 次。出现 {n['rights']} 次参考价折算。
- 平仓 {s['trades']} 笔，胜率 {frac(s['win'])}，单笔收益中位数 {pct(s['medianReturn'])}。末日 {s['open']} 笔持仓按收盘价估值。
- 初始 1,000,000.00 元，加已实现 {s['realized']:+,.2f} 元、浮动 {s['floating']:+,.2f} 元，等于期末 **{s['net']:,.2f} 元**，其中现金 {s['cash']:,.2f} 元。
- 佣金 {fee['broker']:,.2f}、过户费 {fee['transfer']:,.2f}、印花税 {fee['tax']:,.2f}、滑点 {fee['slip']:,.2f} 元，共 {s['charges']:,.2f} 元，均已扣除。调整摩擦会改变之后的可买股数与成交路径。

以已实现净盈亏金额选取最差与最好各两笔，方便逐笔复查。

{examples}

## 3　对照实验

{comparison('filters')}

压力大于零与趋势规则的阳线确认高度重叠。单用 G 共 {a['layers']['g']:,} 次，加压力仍为 {a['layers']['gf']:,} 次。加活跃度过滤后为 {a['layers']['ga']:,} 次，叠加压力仍为 {a['layers']['all']:,} 次。

### 叠加活跃度与资金条件后替换趋势规则

保留三项共振的其他参数，只替换 G/S 模型。经典策略在策略库中默认单独运行，见下表之后的独立比较。

{comparison('models')}

### 经典技术策略独立比较

使用[策略库](http://127.0.0.1:8765/#strategies/macd)的「仅 G」配置。统一使用固定 150 只股票、8 个仓位、单边滑点 5 bp，按 S 或最多 20 个交易日退出。前段截至 2024 年末，后段自 2025 年开始，分别从空仓重启。最后一列将全区间单边滑点提高到 10 bp。

{classic_table()}

名家方法按日线多头规则改写。海龟突破没有加仓，埃尔德脉冲只看日线，康纳斯 RSI(2) 增加长期均线退出。四套方法均受统一的次日成交和 20 日持仓上限约束。参见[规则与来源](method.md#经典技术的计算口径)。

表中仅改变技术规则、指定时段或滑点，未逐个寻找最优参数。信号多的模型尤其容易受成本影响。分段收益无法直接相加，事后对照多套规则也会放大选择偏差。[公式及公开说明](method.md)

### 逐项改变门槛、窗口、退出或滑点

{comparison('stress')}

只等 S 退出得到 {test('仅 S 退出')}，活跃度阈值改为 3 得到 {test('紫柱 ≥ 3')}。这些实验表明结果对假设敏感。多次选择中表现最好的参数有明显选择偏差。

### 从空仓独立重启

{comparison('split')}

前段截至 2024-12-31，后段从 2025 年首个可交易日开始。两段之间不传递仓位或待成交订单。

## 4　固定期限事件研究

{horizons}

每次信号独立以单仓名义金额计算，入场为次日开盘，退出为入场后第 N 个交易日开盘。含估算费用，忽略整手、仓位上限及 S 退出，略去入场失败、终点不足或退出开盘受阻的样本。多笔重叠，均值不可复利。5 日收益均值和中位数异号，少数右尾事件会抬高平均值。

## 5　因子选股对照

用同一段历史、150 只研究股和相同交易成本比较四种多头排序方法。中期动量、接近 52 周高点和月度反转在月末选股，低波动在季末选股。默认取前 8 名，下一交易日开盘卖出落选股、买入新入选股。留在名单中的股票继续持有，未成交不递补。因子策略独立运行，不使用 G/S 过滤和 20 日到期条件。详见[排序口径](method.md)与[策略库](http://127.0.0.1:8765/#strategies/lowvol)。

{factor_tables()}

## 6　另列的当期观察池

{sectors}

截至 {stats['date']}，每行仅代表该组股票。组间有重叠，共 {len(stats['rows'])} 只。前二只按当日成交额列出。两套上证权重取自 2026-11-30，行业角色来自 2026 年半年报。未将这些事后可见的名单用于上述回测。[预选池](http://127.0.0.1:8765/#pool) · [完整分组](../data/watch.csv)

在项目目录运行 `python -B -m tools.report` 可在 `local/reports/` 生成默认三项组合的 `组合净值.csv`、`交易清单.csv` 和 `对照实验.csv`。启动服务后可以打开[案例核验](http://127.0.0.1:8765/#cases)。

CSV 中收益、回撤、仓位按小数记录，股票代码请按文本导入。对照表有 {len(variants)} 行，含各实验组重复列出的默认项。
"""


def main():
    cfg=Settings()
    a=analyze(cfg)
    c=compare(cfg)
    e=evidence()
    files=ledgers(a,c)
    files["复现与回测.md"]=report(a,c,e).encode("utf-8")
    size=sum(map(len,files.values()))
    if size>MIB or shutil.disk_usage(BASE).free<MIN_FREE+size+MIB:
        raise RuntimeError("本次输出超过 1 MiB 或磁盘余量不足 2 GiB")
    ensure_directory(REPORTS)
    ensure_directory(DOCS)
    if set(files) != {*LEDGERS,"复现与回测.md"}:
        raise RuntimeError("输出清单不符合预期")
    for name,blob in files.items():
        dest=(REPORTS if name in LEDGERS else DOCS)/name
        save_bytes(dest,blob)
    print(f"{len(files)} outputs, {size/1024:.1f} KiB, net {a['summary']['net']:.2f}")


if __name__=="__main__":
    main()
