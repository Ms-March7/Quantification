"""离线复核固定股票池的个股优选。只读现有日线，不拉取数据或写入报告。"""
from __future__ import annotations

from collections import Counter
from math import isclose, prod

from research.indicators import MODELS
from research.market import ASOF, DB, connect, get, universe
from research.matcher import BASE_MODELS, MAX_DRAWDOWN, MAX_PICKS, evaluate


def check_outcome(stat, hold, passed, label):
    """Recompute the display category independently of the selection code."""
    higher = stat["total"] > hold["total"]
    saved = hold["drawdown"] - stat["drawdown"]
    improved = saved >= .02 and saved >= .20 * hold["drawdown"]
    expected = None
    if passed:
        if not (stat["total"] >= hold["total"] or improved):
            raise ValueError("验证收益与回撤都未达到门槛")
        expected = ("both" if improved else "return") if higher else ("risk" if improved else "tie")
    if expected != label:
        raise ValueError("通过原因与收益或回撤不符")


def check_years(path, days):
    years = path["years"]
    if not isclose(prod(1 + r["total"] for r in years), 1 + path["total"], abs_tol=1e-9):
        raise ValueError("分年收益无法还原验证期净值")
    start = 0
    for row in years:
        end = start + row["days"]
        if (row["start"] != days[start] or row["end"] != days[end-1]
                or row["start"][:4] != row["end"][:4]
                or end < len(days) and days[end][:4] == row["end"][:4]
                or not 0 <= row["drawdown"] <= path["drawdown"] + 1e-12):
            raise ValueError("年度区间或回撤异常")
        start = end
    if start != len(days):
        raise ValueError("年度对照缺少交易日")


def check(report):
    """Reconcile round trips to the final value and verify the preselection boundary."""
    if report["state"] == "short":
        if report["rows"] or report["picked"]:
            raise ValueError("短样本不应选出规则")
        return
    models = set(BASE_MODELS if report["catalog"] == "base" else MODELS)
    if (len(report["candidates"]) > MAX_PICKS or report["periods"][-1][1] >= report["split"]
            or {r["model"] for r in report["rows"]} != models):
        raise ValueError("初筛范围或日期不一致")
    families = [r["family"] for r in report["rows"] if r["selected"]]
    if len(families) != len(set(families)):
        raise ValueError("入围策略有重复类别")
    last = None
    for window in report["rolling"]:
        if not (window["start"] <= window["trainEnd"] < window["split"] <= window["end"] <= report["end"]
                and (not last or last < window["split"])
                and len(window["candidates"]) <= MAX_PICKS
                and set(window["stats"]) == models
                and set(window["picked"]) <= set(window["candidates"]) <= models
                and all(bool(s["reasons"]) == (k not in window["picked"]) for k,s in window["stats"].items())):
            raise ValueError("分期检验日期或名单不一致")
        for key, stat in window["stats"].items():
            check_outcome(stat, window["hold"], key in window["picked"], stat["outcome"])
        last = window["end"]
    if last and last != report["end"]:
        raise ValueError("分期检验缺少末段")
    check_years(report["hold"], report["days"])
    for row in report["rows"]:
        path = row["test"]
        check_years(path, report["days"])
        check_outcome(path, report["hold"], row["passed"], row["outcome"])
        legs = [t["net"] for t in path["trades"]]
        result = prod(1 + v for v in legs)
        if (not isclose(result, 1 + path["total"], abs_tol=1e-9)
                or not isclose(result, path["nav"][-1], abs_tol=1e-6)
                or not isclose(result / (1 + max([0., *legs])), 1 + path["withoutBest"], abs_tol=1e-9)
                or len(path["nav"]) != len(report["days"])):
            raise ValueError(f"{report['code']} {row['model']} 交易明细与净值不一致")
        if row["passed"] and (
                row["model"] not in report["candidates"] or report["warning"] or row["reasons"]
                or path["closed"] < 3 or path["wins"] < 2 or path["drawdown"] > MAX_DRAWDOWN
                or min(path["stress"], path["withoutBest"]) <= 0):
            raise ValueError("通过名单与验证条件不一致")


def audit(catalog="auto"):
    if not DB.is_file():
        raise ValueError("请先准备本地日线库")
    db = connect()
    counts = Counter()
    try:
        days = [r[0] for r in get(db, "hs300") if r[0] <= ASOF]
        for code in universe():
            report = evaluate(code, get(db, code), through=ASOF, sessions=days, catalog=catalog)
            check(report)
            counts["stocks"] += 1
            counts["windows"] += len(report["rolling"])
            counts["windowTrials"] += sum(len(w["stats"]) for w in report["rolling"])
            if report["state"] != "stale" and report["rolling"]:
                counts["repeated"] += int(any(
                    sum(k in w["picked"] for w in report["rolling"]) >= 2 for k in report["picked"]))
            counts["replays"] += len(report["rows"])
            counts[report["state"]] += 1
            if any(r["passed"] and r["test"]["total"] > report["hold"]["total"] for r in report["rows"]):
                counts["leading_stocks"] += 1
            for row in report["rows"]:
                if row["passed"]:
                    higher = row["test"]["total"] >= report["hold"]["total"]
                    counts["higher" if higher else "lower_risk"] += 1
    finally:
        db.close()
    return counts


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--catalog", choices=["auto","all","base"], default="auto")
    c = audit(parser.parse_args().catalog)
    print(f"截至 {ASOF}，{c['stocks']} 只股票，逐笔核对 {c['replays']} 组回测。")
    print(f"至少一套通过 {c['ok']} 只，未通过 {c['none']} 只，历史不足 {c['short']} 只，末段缺行情 {c['stale']} 只。")
    print(f"按证券去重，{c['leading_stocks']} 只至少有一套通过策略的收益严格高于持有。")
    print(f"通过的组合中，{c['higher']} 组收益不低于持有，另有 {c['lower_risk']} 组满足降低回撤的条件。")
    print(f"另核对 {c['windows']} 个滚动验证窗口、{c['windowTrials']} 组策略表现，"
          f"{c['repeated']} 只股票有末段通过的同一策略在至少两轮入围且通过。")
    print("本次为历史复核。规则设计参考过该样本，结果不能用于估计未来成功率。")
