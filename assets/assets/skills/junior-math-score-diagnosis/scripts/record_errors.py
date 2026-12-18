#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""留存学生「失分 ≥ 阈值」的题目，形成错题档案。

默认阈值 30%：某题失分 ≥ 该题分值的 30%，就记进档案。
档案同时按「题」和按「人」两种视角存，后面生成错题卷、周考卷都用它。

用法：
    python record_errors.py --diag data/diagnosis.json --out data/errors.json
    python record_errors.py --diag data/diagnosis.json --threshold 0.3 --json
"""
from __future__ import annotations

import argparse
import json
import os
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def build(diag, threshold=0.3):
    items = {str(it["no"]): it for it in diag.get("item_stats") or []}
    by_item = {}
    by_student = {}

    for s in diag.get("students") or []:
        if s.get("absent"):
            continue
        name = s["name"]
        for it in s.get("lost_items") or []:
            no = str(it["no"])
            full = float(it.get("full") or 0)
            lost = float(it.get("lost") or 0)
            if not full or lost <= 0:
                continue
            if lost / full < threshold:
                continue
            meta = items.get(no, {})
            rec = by_item.setdefault(no, {
                "no": no, "topic": meta.get("topic") or it.get("topic") or "",
                "type": meta.get("type") or it.get("type") or "",
                "full": full, "class_rate": meta.get("rate"), "students": [],
            })
            rec["students"].append({
                "id": s.get("id"), "name": name, "total": s.get("total"),
                "got": it.get("got"), "lost": lost, "rate": round(lost / full, 3),
            })
            by_student.setdefault(name, {"id": s.get("id"), "total": s.get("total"), "items": []})
            by_student[name]["items"].append({"no": no, "topic": rec["topic"], "full": full,
                                              "lost": lost, "rate": round(lost / full, 3)})

    for rec in by_item.values():
        rec["students"].sort(key=lambda x: -(x.get("lost") or 0))
        rec["n"] = len(rec["students"])
    for rec in by_student.values():
        rec["items"].sort(key=lambda x: (-x["rate"], -x["lost"]))
        rec["n"] = len(rec["items"])

    return {
        "exam": diag.get("exam"),
        "threshold": threshold,
        "by_item": sorted(by_item.values(), key=lambda x: (-x["n"], -(x.get("full") or 0))),
        "by_student": by_student,
        "summary": {"items": len(by_item), "students": len(by_student)},
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description="生成错题档案")
    ap.add_argument("--diag", required=True)
    ap.add_argument("--out")
    ap.add_argument("--threshold", type=float, default=0.3, help="失分占该题分值的比例，默认 0.3")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)

    with open(a.diag, encoding="utf-8-sig") as f:
        diag = json.load(f)
    d = build(diag, a.threshold)

    if a.out:
        with open(a.out, "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False, indent=2)

    if a.json:
        print(json.dumps(d, ensure_ascii=False, indent=2))
        return 0

    print(f"错题档案：{d['exam'].get('name')}｜阈值 失分≥{a.threshold:.0%} 题分")
    print(f"  涉及题目 {d['summary']['items']} 道，学生 {d['summary']['students']} 人")
    print("  按题（前 8）：")
    for r in d["by_item"][:8]:
        print(f"    第{r['no']:>5}题 {r['topic'][:14]:<16} {r['full']:>3g}分 全班{r['n']:>2}人失分≥{a.threshold:.0%}")
    if a.out:
        print(f"  -> {os.path.abspath(a.out)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
