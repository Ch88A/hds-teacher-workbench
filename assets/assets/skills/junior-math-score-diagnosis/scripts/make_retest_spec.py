#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""按原卷结构生成「错题重测卷」骨架（题号/题型/分值/考点与错题档案对齐）。

不写题目内容——内容由命题者（模型）按骨架填，保证高质量、同考点。
填完后用 build_exam.py 渲染试卷与答题卡。

用法：
    python make_retest_spec.py --paper data/paper.json --errors data/errors.json \
        --out data/retest-spec.json --class 九年级6班
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import date

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# 七天报表把 11–14 合并成一列；这里按原卷拆回 4 个 5 分填空
FILL_SPLIT = {
    "11": "二次函数图象翻折",
    "12": "一元二次方程根与系数",
    "13": "一元二次方程面积应用",
    "14": "二次函数与正方形综合",
}


def expand(items):
    out = []
    for it in items:
        no = str(it.get("no"))
        if "-" in no:
            lo, hi = no.split("-")
            nums = list(range(int(lo), int(hi) + 1))
            each = float(it.get("full") or 0) / max(1, len(nums))
            for n in nums:
                out.append({"no": str(n), "full": round(each, 2),
                            "type": it.get("type") or "填空",
                            "topic": FILL_SPLIT.get(str(n)) or it.get("topic") or "",
                            "source_no": no})
        else:
            out.append(dict(it, source_no=no))
    return out


def build(paper, errors, cls, title=None):
    items = expand(paper.get("items") or [])
    err_by_no = {}
    for rec in (errors or {}).get("by_item") or []:
        no = str(rec.get("no"))
        if "-" in no:
            lo, hi = no.split("-")
            for n in range(int(lo), int(hi) + 1):
                err_by_no[str(n)] = rec
        else:
            err_by_no[no] = rec

    sections = {"选择": [], "填空": [], "解答": []}
    for it in items:
        typ = it.get("type") or "解答"
        if typ not in sections:
            typ = "解答"
        rec = err_by_no.get(str(it["no"]))
        entry = {
            "no": int(it["no"]),
            "full": float(it.get("full") or 0),
            "topic": it.get("topic") or "",
            "targets": [it.get("source_no") or it["no"]],
            "focus": bool(rec),
            "lost_students": (rec or {}).get("n", 0),
            "stem": "",
            "answer": "",
            "analysis": "",
        }
        if typ == "选择":
            entry["options"] = ["A. ", "B. ", "C. ", "D. "]
        if typ in ("解答", "计算", "证明"):
            entry["space"] = max(6, int(float(it.get("full") or 8) * 0.9))
        sections[typ].append(entry)

    sec_list = []
    if sections["选择"]:
        n = len(sections["选择"])
        sec_list.append({"name": "一、选择题",
                         "note": f"本题共 {n} 小题，每小题 4 分，共 {n * 4} 分。",
                         "items": sections["选择"]})
    if sections["填空"]:
        n = len(sections["填空"])
        each = sections["填空"][0]["full"]
        sec_list.append({"name": "二、填空题",
                         "note": f"本题共 {n} 小题，每小题 {each:g} 分，共 {n * each:g} 分。",
                         "items": sections["填空"]})
    if sections["解答"]:
        n = len(sections["解答"])
        total = sum(x["full"] for x in sections["解答"])
        sec_list.append({"name": "三、解答题",
                         "note": f"本题共 {n} 小题，共 {total:g} 分。",
                         "items": sections["解答"]})

    total = sum(x["full"] for sec in sec_list for x in sec["items"])
    focus_n = sum(1 for sec in sec_list for x in sec["items"] if x["focus"])
    name = title or f"{cls} · 错题重测卷"
    return {
        "title": name,
        "subtitle": f"{paper.get('exam', {}).get('name') or '本次考试'} · 同结构同考点",
        "full_score": total,
        "meta": [f"满分 {total:g} 分", "考试时间 120 分钟",
                 f"覆盖本次错题 {focus_n} 个考点", f"生成日期 {date.today().isoformat()}"],
        "notes": ["题型、题号、分值与考试原卷一致；题目为同考点变式，不重复原题。"],
        "sections": sec_list,
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description="按原卷结构生成错题卷骨架")
    ap.add_argument("--paper", required=True)
    ap.add_argument("--errors", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--class", dest="cls", default="")
    ap.add_argument("--title")
    a = ap.parse_args(argv)

    with open(a.paper, encoding="utf-8-sig") as f:
        paper = json.load(f)
    with open(a.errors, encoding="utf-8-sig") as f:
        errors = json.load(f)
    spec = build(paper, errors, a.cls, a.title)

    os.makedirs(os.path.dirname(os.path.abspath(a.out)) or ".", exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(spec, f, ensure_ascii=False, indent=2)

    n = sum(len(s["items"]) for s in spec["sections"])
    focus = sum(1 for s in spec["sections"] for i in s["items"] if i["focus"])
    print(f"✅ 骨架已生成：{a.out}")
    print(f"   {len(spec['sections'])} 个大题 / {n} 小题 / 满分 {spec['full_score']:g}"
          f"｜覆盖错题考点 {focus} 个")
    for s in spec["sections"]:
        print(f"   {s['name']}：{len(s['items'])} 题，{s['note']}")
    print("   下一步：按骨架填 stem / options / answer / analysis，再用 build_exam.py 渲染。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
