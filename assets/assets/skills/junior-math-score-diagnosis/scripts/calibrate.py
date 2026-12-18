#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""数据校准：诊断之前先给成绩数据做一次体检。

检查项（任何一项不过，报告里的结论都不可信）：
    1. 满分一致性    各题分值合计 vs 试卷满分
    2. 总分一致性    每人小题分合计 vs 总分（差 >0.5 分即列出）
    3. 分数越界      小于 0 或大于该题满分
    4. 缺考与缺项    整行空 = 缺考；部分空 = 缺项，按 0 计
    5. 重名 / 重号   同名或同学号会串数据
    6. 题号覆盖      试卷映射与成绩表题号是否对得上

用法：
    python calibrate.py --scores data/scores.json
    python calibrate.py --scores data/scores.json --paper data/paper.json --out data/calibration.json
    python calibrate.py --scores data/scores.json --json     # 机器可读

退出码：0 = 可以继续诊断；1 = 有致命问题，先修数据
"""
from __future__ import annotations

import argparse
import json
import os
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

import color_bands as cb


def load(path):
    with open(path, encoding="utf-8-sig") as f:
        return json.load(f)


def calibrate(scores, paper=None):
    exam = scores.get("exam") or {}
    items = scores.get("items") or []
    students = scores.get("students") or []
    pmeta = {}
    if paper:
        for it in paper.get("items") or []:
            pmeta[str(it.get("no"))] = it

    full = float(exam.get("full_score") or 0) or None
    item_full = {}
    for it in items:
        no = str(it.get("no"))
        f = it.get("full")
        if (not f) and pmeta.get(no, {}).get("full"):
            f = pmeta[no]["full"]
        item_full[no] = float(f) if f else None

    issues = []   # (level, code, text); level: fatal / warn / info

    # 1 满分
    known = [v for v in item_full.values() if v]
    item_sum = sum(known) if known else None
    if item_sum and full and abs(item_sum - full) > 0.01:
        issues.append(("fatal", "full_mismatch",
                       f"各题分值合计 {item_sum:g} ≠ 试卷满分 {full:g}"))
    elif item_sum:
        issues.append(("info", "full_ok", f"各题分值合计 {item_sum:g}，与满分一致"))

    # 2/3/4 逐人
    mism, out_of_range, partial, absent = [], [], [], []
    for s in students:
        sc = s.get("scores") or {}
        name = s.get("name")
        if s.get("absent") or (not sc and s.get("total") is None):
            absent.append(name)
            continue
        got = [float(v) for v in sc.values() if v is not None]
        missing = [no for no, v in sc.items() if v is None]
        if missing:
            partial.append((name, len(missing)))
        for no, v in sc.items():
            f = item_full.get(str(no))
            if v is None:
                continue
            if float(v) < -1e-9 or (f and float(v) > f + 1e-9):
                out_of_range.append((name, no, v, f))
        total = s.get("total")
        if got and total is not None and abs(sum(got) - float(total)) > 0.51:
            mism.append((name, float(total), round(sum(got), 2)))

    if mism:
        level = "fatal" if len(mism) > max(2, len(students) * 0.1) else "warn"
        issues.append((level, "total_mismatch",
                       f"{len(mism)} 人小题合计与总分不符（如 {mism[:3]}）"))
    if out_of_range:
        issues.append(("fatal", "out_of_range",
                       f"{len(out_of_range)} 处分数越界（如 {out_of_range[:3]}）"))
    if partial:
        issues.append(("warn", "partial", f"{len(partial)} 人有缺项（按 0 计）"))
    if absent:
        issues.append(("info", "absent", f"缺考 {len(absent)} 人：{'、'.join(absent[:6])}"))

    # 5 重名 / 重号
    seen_name, seen_id = {}, {}
    dup_name, dup_id = [], []
    for s in students:
        n, i = s.get("name"), s.get("id")
        if n in seen_name:
            dup_name.append(n)
        seen_name[n] = 1
        if i and i in seen_id:
            dup_id.append(i)
        if i:
            seen_id[i] = 1
    if dup_name:
        issues.append(("fatal", "dup_name", f"重名：{'、'.join(dup_name[:5])}"))
    if dup_id:
        issues.append(("fatal", "dup_id", f"重复学号：{'、'.join(dup_id[:5])}"))

    # 6 题号覆盖
    s_nos = {str(i.get("no")) for i in items}
    p_nos = set(pmeta)
    if p_nos:
        only_p = sorted(p_nos - s_nos, key=lambda x: (len(x), x))
        only_s = sorted(s_nos - p_nos, key=lambda x: (len(x), x))
        if only_p:
            issues.append(("warn", "paper_only", f"试卷有、成绩表没有的题号：{only_p}"))
        if only_s:
            issues.append(("warn", "scores_only", f"成绩表有、试卷映射没有的题号：{only_s}"))
        if not only_p and not only_s:
            issues.append(("info", "items_ok", f"{len(s_nos)} 个计分单元与试卷映射完全对应"))

    # 7 分布（信息项，方便一眼看出满分是否填错）
    totals = [float(s["total"]) for s in students
              if not s.get("absent") and s.get("total") is not None]
    bands = {b["key"]: 0 for b in cb.BANDS}
    for v in totals:
        bands[cb.band_for(v, full or 150)["key"]] += 1

    fatal = [i for i in issues if i[0] == "fatal"]
    return {
        "exam": exam.get("name"), "students": len(students), "present": len(totals),
        "full_score": full, "item_full_sum": item_sum,
        "bands": bands, "issues": [{"level": l, "code": c, "text": t} for l, c, t in issues],
        "ok": not fatal,
        "summary": {"mismatch": len(mism), "out_of_range": len(out_of_range),
                    "partial": len(partial), "absent": len(absent),
                    "dup_name": len(dup_name), "dup_id": len(dup_id)},
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description="成绩数据校准")
    ap.add_argument("--scores", required=True)
    ap.add_argument("--paper")
    ap.add_argument("--out")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)

    r = calibrate(load(a.scores), load(a.paper) if a.paper else None)
    if a.out:
        with open(a.out, "w", encoding="utf-8") as f:
            json.dump(r, f, ensure_ascii=False, indent=2)

    if a.json:
        print(json.dumps(r, ensure_ascii=False, indent=2))
        return 0 if r["ok"] else 1

    icon = {"fatal": "✗", "warn": "⚠", "info": "✅"}
    print(f"数据校准：{r['exam']}｜{r['present']}/{r['students']} 人｜满分 {r['full_score']:g}")
    print("分段人数：" + " ".join(f"{b['name']}{r['bands'][b['key']]}" for b in cb.BANDS))
    for i in r["issues"]:
        print(f"  {icon[i['level']]} {i['text']}")
    print("结论：" + ("可以继续诊断" if r["ok"] else "先修数据，否则结论不可信"))
    return 0 if r["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
