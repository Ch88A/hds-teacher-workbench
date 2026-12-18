#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""考试快照：把每次分析的结果存下来，下次自动找到「上一次」并询问是否对比。

用法：
    python snapshot.py --scores data/scores-九年级.json --dir history          # 存快照
    python snapshot.py --dir history --list                                    # 列出历史
    python snapshot.py --dir history --find --subject 数学 --grades 九年级      # 找上一次
    python snapshot.py --dir history --find --subject 数学 --grades 九年级 --json

快照里只存聚合数据（班级、板块、题目、分数段）和学生总分（不含姓名），
用于下次做对比；不做个人排名展示。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from datetime import datetime

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

PASS, GOOD, LOW = 90.0, 120.0, 60.0
FULL = 150.0


def load(p):
    with open(p, "r", encoding="utf-8-sig") as f:
        return json.load(f)


def brief(d):
    """scores JSON -> 快照（聚合 + 学生总分映射）。"""
    exam = dict(d.get("exam") or {})
    items = d.get("items") or []
    students = [s for s in d.get("students") or [] if not s.get("absent") and s.get("total") is not None]
    n = len(students)
    if not n:
        raise SystemExit("没有有效学生")
    full = float(exam.get("full_score") or FULL)
    totals = [float(s["total"]) for s in students]
    avg = sum(totals) / n
    grade = exam.get("grade") or ""
    if not grade:
        for s in students:
            if s.get("grade"):
                grade = s["grade"]
                break
    # 班级
    classes = {}
    for s in students:
        classes.setdefault(s.get("class") or "未分班", []).append(float(s["total"]))
    crow = []
    for c, vals in classes.items():
        cn = len(vals)
        t = next((s for s in students if (s.get("class") or "未分班") == c), {})
        crow.append({"class": c, "teacher": t.get("teacher") or "", "n": cn,
                     "avg": round(sum(vals) / cn, 1),
                     "pass_rate": round(sum(1 for v in vals if v >= full * PASS / FULL) * 100 / cn, 1),
                     "good_rate": round(sum(1 for v in vals if v >= full * GOOD / FULL) * 100 / cn, 1),
                     "low_rate": round(sum(1 for v in vals if v < full * LOW / FULL) * 100 / cn, 1)})
    crow.sort(key=lambda x: -x["avg"])
    for i, r in enumerate(crow, 1):
        r["rank"] = i
    # 题目
    irow = []
    for it in items:
        no = str(it["no"])
        vals = [(s.get("scores") or {}).get(no) for s in students]
        vals = [float(v) for v in vals if v is not None]
        if not vals:
            continue
        a = sum(vals) / len(vals)
        irow.append({"no": no, "type": it.get("type") or "", "topic": it.get("topic") or "",
                     "full": float(it["full"]), "avg": round(a, 2),
                     "rate": round(a / float(it["full"]), 3) if it["full"] else None,
                     "zero": sum(1 for v in vals if v <= 1e-9)})
    # 板块
    tp = {}
    for x in irow:
        t = tp.setdefault(x["topic"] or (x["type"] or "") + "题",
                          {"topic": x["topic"] or (x["type"] or "") + "题", "lost": 0.0, "got": 0.0})
        t["lost"] += (x["full"] - x["avg"]) * n
        t["got"] += x["avg"] * n
    trow = [{"topic": k, "lost": round(v["lost"], 1),
             "per": round(v["lost"] / n, 1),
             "rate": round(v["got"] / (v["got"] + v["lost"]), 3) if (v["got"] + v["lost"]) else None}
            for k, v in tp.items()]
    trow.sort(key=lambda x: -x["lost"])
    # 分数段
    tens = [0] * 15
    for v in totals:
        tens[min(int(v // 10), 14)] += 1
    # 学生总分（不含姓名），用于进步/退步人数统计
    st = {}
    for s in students:
        key = str(s.get("id") or "")
        if key:
            st[key] = round(float(s["total"]), 1)

    return {
        "saved_at": datetime.now().isoformat(timespec="seconds"),
        "exam": {"name": exam.get("name") or "", "date": exam.get("date") or "",
                 "subject": exam.get("subject") or "数学", "full_score": full, "grade": grade},
        "n": n, "avg": round(avg, 1),
        "pass_rate": round(sum(1 for v in totals if v >= full * PASS / FULL) * 100 / n, 1),
        "good_rate": round(sum(1 for v in totals if v >= full * GOOD / FULL) * 100 / n, 1),
        "low_rate": round(sum(1 for v in totals if v < full * LOW / FULL) * 100 / n, 1),
        "max": max(totals), "min": min(totals),
        "tens": tens, "classes": crow, "items": irow, "topics": trow,
        "students_total": st,
    }


def index_path(d):
    return os.path.join(d, "index.json")


def save(d, snap):
    os.makedirs(d, exist_ok=True)
    key = f"{snap['exam']['date'] or snap['saved_at'][:10]}-{snap['exam']['grade'] or '全年级'}-{snap['exam']['subject']}"
    slug = hashlib.md5(key.encode("utf-8")).hexdigest()[:8]
    fname = f"{key}-{slug}.json".replace("/", "_").replace(" ", "")
    path = os.path.join(d, fname)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(snap, f, ensure_ascii=False, indent=2)
    idx = []
    if os.path.exists(index_path(d)):
        idx = load(index_path(d))
    idx = [x for x in idx if x.get("file") != fname]
    idx.append({"file": fname, "exam": snap["exam"], "saved_at": snap["saved_at"],
                "n": snap["n"], "avg": snap["avg"]})
    idx.sort(key=lambda x: (x["exam"].get("date") or "", x["saved_at"]))
    with open(index_path(d), "w", encoding="utf-8") as f:
        json.dump(idx, f, ensure_ascii=False, indent=2)
    return path


def find(d, subject=None, grades=None, exclude=None):
    """返回同科目、同年级、最近的一份快照（按考试日期）。"""
    idx = load(index_path(d)) if os.path.exists(index_path(d)) else []
    cand = []
    for x in idx:
        e = x["exam"]
        if subject and e.get("subject") != subject:
            continue
        if grades and e.get("grade") not in grades:
            continue
        if exclude and x["file"] == exclude:
            continue
        cand.append(x)
    if not cand:
        return None
    cand.sort(key=lambda x: (x["exam"].get("date") or "", x["saved_at"]))
    last = cand[-1]
    return {"meta": last, "snapshot": load(os.path.join(d, last["file"]))}


def main(argv=None):
    ap = argparse.ArgumentParser(description="考试快照：存 / 列 / 找上一次")
    ap.add_argument("--scores", nargs="*", help="一份或多份 scores JSON")
    ap.add_argument("--dir", default="history")
    ap.add_argument("--subject")
    ap.add_argument("--grades", nargs="*", help="年级过滤，如 九年级")
    ap.add_argument("--exclude", help="排除某个快照文件名（避免和自己比）")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--find", action="store_true")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)

    if a.scores:
        for p in a.scores:
            snap = brief(load(p))
            path = save(a.dir, snap)
            print(f"✅ 已存快照：{path}（{snap['exam']['name']}｜{snap['n']} 人）")
        return 0

    if a.list:
        idx = load(index_path(a.dir)) if os.path.exists(index_path(a.dir)) else []
        if not idx:
            print("（还没有历史快照）")
        for x in idx:
            e = x["exam"]
            print(f"{e.get('date') or '—'}｜{e.get('grade') or '—'}｜{e.get('subject')}｜"
                  f"{e.get('name')}｜{x['n']} 人｜均分 {x['avg']}")
        return 0

    if a.find:
        hit = find(a.dir, a.subject, a.grades, a.exclude)
        if not hit:
            print("没有找到可对比的历史快照")
            return 0
        if a.json:
            print(json.dumps(hit, ensure_ascii=False, indent=2))
        else:
            e = hit["meta"]["exam"]
            print(f"找到上一次：{e.get('name')}（{e.get('date')}｜{e.get('grade')}｜{e.get('subject')}）"
                  f"｜{hit['snapshot']['n']} 人｜均分 {hit['snapshot']['avg']}")
            print(f"文件：{os.path.join(a.dir, hit['meta']['file'])}")
        return 0

    print("用 --scores 存快照，或 --list / --find 查询")
    return 0


if __name__ == "__main__":
    sys.exit(main())
