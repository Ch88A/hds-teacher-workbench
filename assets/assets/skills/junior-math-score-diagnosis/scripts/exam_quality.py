#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""试卷质量指标：难度 P、区分度 D、信度 α、分布形态、易中难结构。

从 load_scores.py / load_7net.py 产出的 scores JSON 直接算，用于质量分析报告的
"试卷质量"一章——先判断卷子，再谈学生。

用法：
    python exam_quality.py --scores data/scores-九年级.json
    python exam_quality.py --scores a.json b.json c.json --json
"""
from __future__ import annotations

import argparse
import json
import math
import statistics
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

PASS, GOOD, LOW, FULL = 90.0, 120.0, 60.0, 150.0


def load(path):
    with open(path, "r", encoding="utf-8-sig") as f:
        return json.load(f)


def quality(d):
    items = d.get("items") or []
    students = [s for s in d.get("students") or [] if not s.get("absent") and s.get("total") is not None]
    totals = [float(s["total"]) for s in students]
    n = len(totals)
    full = float((d.get("exam") or {}).get("full_score") or FULL)
    if n < 10:
        raise SystemExit("样本太少，无法估计信度/区分度")
    m = statistics.fmean(totals)
    m2 = sum((v - m) ** 2 for v in totals) / n
    m3 = sum((v - m) ** 3 for v in totals) / n
    m4 = sum((v - m) ** 4 for v in totals) / n
    sd = math.sqrt(m2)

    # 信度：Cronbach α
    var_sum, k = 0.0, 0
    for it in items:
        vals = [(s.get("scores") or {}).get(str(it["no"])) for s in students]
        vals = [float(v) for v in vals if v is not None]
        if len(vals) < 2:
            continue
        k += 1
        mm = statistics.fmean(vals)
        var_sum += sum((v - mm) ** 2 for v in vals) / len(vals)
    alpha = k / (k - 1) * (1 - var_sum / (sd * sd)) if sd and k > 1 else None

    # 区分度：高低分组 27%
    ranked = sorted(students, key=lambda s: -(s.get("total") or 0))
    cut = max(1, int(n * 0.27))
    top, bot = ranked[:cut], ranked[-cut:]
    rows, easy, mid, hard = [], 0, 0, 0
    easy_p = mid_p = hard_p = 0.0
    for it in items:
        no = str(it["no"])
        f = float(it["full"])
        vals = [(s.get("scores") or {}).get(no) or 0 for s in students]
        p = sum(vals) / n / f if f else 0
        tp = sum((s.get("scores") or {}).get(no) or 0 for s in top) / cut / f if f else 0
        bp = sum((s.get("scores") or {}).get(no) or 0 for s in bot) / cut / f if f else 0
        dsc = round(tp - bp, 2)
        rows.append({"no": no, "type": it.get("type"), "topic": it.get("topic"),
                     "full": f, "P": round(p, 3), "D": dsc,
                     "zero": sum(1 for v in vals if v <= 1e-9)})
        if p >= 0.7:
            easy += 1
            easy_p += f
        elif p >= 0.4:
            mid += 1
            mid_p += f
        else:
            hard += 1
            hard_p += f

    return {
        "exam": (d.get("exam") or {}).get("name"), "n": n, "full": full,
        "avg": round(m, 1), "P": round(m / full, 3),
        "sd": round(sd, 1), "cv": round(sd / m * 100, 1) if m else None,
        "skew": round(m3 / m2 ** 1.5, 2) if m2 else 0,
        "kurt": round(m4 / m2 ** 2 - 3, 2) if m2 else 0,
        "alpha": round(alpha, 2) if alpha is not None else None,
        "easy": easy, "mid": mid, "hard": hard,
        "easy_pct": round(easy_p / full * 100), "mid_pct": round(mid_p / full * 100),
        "hard_pct": round(hard_p / full * 100),
        "d_avg": round(statistics.fmean([r["D"] for r in rows]), 2) if rows else None,
        "d_min": min((r["D"] for r in rows), default=None),
        "weak_items": [r["no"] for r in rows if r["D"] < 0.2],
        "items": rows,
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description="试卷质量指标")
    ap.add_argument("--scores", nargs="+", required=True)
    ap.add_argument("--json", action="store_true", help="输出完整 JSON")
    a = ap.parse_args(argv)
    out = []
    for p in a.scores:
        q = quality(load(p))
        out.append(q)
        if not a.json:
            print(f"=== {q['exam']}（{q['n']} 人，满分 {q['full']:g}）")
            print(f"  难度 P={q['P']}｜均分 {q['avg']}｜SD {q['sd']}｜CV {q['cv']}%"
                  f"｜偏度 {q['skew']:+.2f}｜峰度 {q['kurt']:+.2f}｜信度 α={q['alpha']}")
            print(f"  易:中:难 题数 {q['easy']}:{q['mid']}:{q['hard']}"
                  f"｜分值占比 {q['easy_pct']}:{q['mid_pct']}:{q['hard_pct']}%"
                  f"｜区分度均值 {q['d_avg']}（最低 {q['d_min']}）")
            if q["weak_items"]:
                print(f"  ⚠ 区分度<0.2：第{'、'.join(q['weak_items'])}题（对总分区分弱，复盘命题）")
            verdict = ("偏难" if q["P"] < 0.55 else ("偏易" if q["P"] > 0.65 else "难度合适"))
            print(f"  判断：{verdict}"
                  + ("；低分率含命题因素，不宜全归因学生" if q["P"] < 0.55 else "")
                  + ("；区分度下降，排名要谨慎看" if q["P"] > 0.65 else ""))
    if a.json:
        print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
