#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""一个成绩包 → 每个年级一份 scores-<年级>.json（build_grade_report.py 的输入）。

自动按「表头有没有逐题列」决定深度：
- 年级表（学校报表）有逐题列  → 直接用它；
- 年级表没有、班级表有        → 合并各班；
- 都没有                       → 只出总分口径，并在 JSON 里标注。

带缓存：输出比源文件新就跳过（--force 强制重算）；多个年级并行解析。

用法：
    python prepare_grades.py --src 期中.zip --subject 数学 --out data
    python prepare_grades.py --src 导出目录 --out data --topics data/topics-八年级.json --force
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import glob
import json
import os
import re
import sys
import tempfile
import time
import zipfile

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

from openpyxl import load_workbook

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scan_inputs import QRE, collect, grade_of, norm  # noqa: E402

GRADES = ["七年级", "八年级", "九年级"]


def num(v):
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip()
    if s in ("", "-", "—", "/", "缺考", "缺"):
        return None
    m = re.search(r"-?\d+(?:\.\d+)?", s)
    return float(m.group()) if m else None


def exam_name(path: str) -> str:
    b = os.path.splitext(os.path.basename(path))[0]
    b = re.sub(r"^小题得分表[-_]?", "", b)
    b = re.sub(r"^[^-]*-", "", b)
    b = re.sub(r"[-_]?原始分报告$", "", b)
    return b.strip() or "考试成绩"


def parse_sheet(path: str, want_items: bool):
    """读一张小题得分表。返回 exam/items/students/warnings。"""
    wb = load_workbook(path, data_only=True, keep_links=False)
    ws = wb.worksheets[0]
    rows = [list(r) for r in ws.iter_rows(values_only=True)]
    wb.close()

    hi = None
    for i, r in enumerate(rows[:8]):
        if any(norm(c) == "姓名" for c in r if c):
            hi = i
            break
    if hi is None:
        raise SystemExit(f"{path}：没找到含「姓名」的表头行")
    hdr = [norm(c) for c in rows[hi]]
    sub = [norm(c) for c in rows[hi + 1]] if hi + 1 < len(rows) else []

    cn = hdr.index("姓名")
    ci = hdr.index("考号") if "考号" in hdr else (1 if len(hdr) > 1 else 0)
    cc = hdr.index("班级") if "班级" in hdr else (2 if len(hdr) > 2 else None)
    ct = next((i for i, h in enumerate(hdr) if h.startswith("原始分")), None)

    items = []
    if want_items:
        for j, h in enumerate(hdr):
            m = QRE.match(h)
            if not m:
                continue
            no, full = m.group(1), float(m.group(2))
            answered = j + 1 < len(sub) and sub[j + 1] == "作答"
            typ = "选择" if answered else ("填空" if (full <= 5 or "-" in no) else "解答")
            items.append({"no": no, "full": full, "col": j, "type": typ})

    students = []
    for r in rows[hi + 1:]:
        name = norm(r[cn]) if cn < len(r) else ""
        if not name or name in ("平均分", "合计", "全校", "班级"):
            continue
        sc, missing = {}, 0
        for it in items:
            v = num(r[it["col"]] if it["col"] < len(r) else None)
            sc[it["no"]] = v
            if v is None:
                missing += 1
        total = num(r[ct]) if ct is not None and ct < len(r) else None
        absent = (total is None or total == 0) and (not items or missing == len(items))
        students.append({
            "id": norm(r[ci]) if ci < len(r) else name,
            "name": name,
            "class": norm(r[cc]) if cc is not None and cc < len(r) else "",
            "total": None if absent else total,
            "scores": {} if absent else sc,
            "absent": absent,
        })
    return {"exam": exam_name(path), "items": items, "students": students}


def build_grade(task):
    grade, grade_file, class_files, topics, exam_override, subject = task
    t0 = time.time()
    src = grade_file
    data = None
    if grade_file:
        d = parse_sheet(grade_file, want_items=True)
        if d["items"]:
            data = d
    if data is None and class_files:
        merged = {"exam": None, "items": [], "students": []}
        seen = set()
        for cls, cp in sorted(class_files.items()):
            d = parse_sheet(cp, want_items=True)
            if not d["items"]:
                continue
            if not merged["items"]:
                merged["items"] = d["items"]
                merged["exam"] = d["exam"]
            key = lambda s: (s["id"], s["class"], s["name"])
            for s in d["students"]:
                if key(s) in seen:
                    continue
                seen.add(key(s))
                merged["students"].append(s)
        if merged["items"]:
            data = merged
    if data is None:
        d = parse_sheet(grade_file or list(class_files.values())[0], want_items=False)
        data = {"exam": d["exam"], "items": [], "students": d["students"]}
        data["total_only"] = True
    if not data["items"]:
        data["items"] = [{"no": "总分", "full": 150.0, "type": "全卷", "topic": "全卷（无逐题数据）"}]
        for s in data["students"]:
            if s["total"] is not None:
                s["scores"] = {"总分": s["total"]}
    for it in data["items"]:
        it.setdefault("type", "解答" if "-" not in it["no"] else "填空")
        it.setdefault("topic", topics.get(it["no"], it["type"] + "题"))
    if topics:
        for it in data["items"]:
            if it["no"] in topics:
                it["topic"] = topics[it["no"]]
    data["exam"] = {"name": exam_override or data["exam"] or grade, "subject": subject or "数学",
                    "full_score": round(sum(i["full"] for i in data["items"]), 2),
                    "date": "", "source": src or "", "sheet": ""}
    present = [s["total"] for s in data["students"] if not s["absent"]]
    return grade, data, {
        "students": len(data["students"]), "present": len(present),
        "classes": len({s["class"] for s in data["students"] if s["class"]}),
        "items": len(data["items"]), "avg": round(sum(present) / len(present), 1) if present else None,
        "depth": "逐题" if len(data["items"]) > 1 or data["items"][0]["no"] != "总分" else "仅总分",
        "secs": round(time.time() - t0, 2),
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description="成绩包 → scores-<年级>.json（自动判断深度 + 缓存 + 并行）")
    ap.add_argument("--src", required=True, help="zip 或已解压目录")
    ap.add_argument("--subject", default="数学")
    ap.add_argument("--out", required=True, help="输出目录")
    ap.add_argument("--grades", help="只处理这些年级，逗号分隔（七/八/九 或 七年级…）")
    ap.add_argument("--exam", help="考试名（默认取文件名）")
    ap.add_argument("--topics", action="append",
                    help="题号→考点 JSON，如 data/topics-八年级.json（可重复给）")
    ap.add_argument("--force", action="store_true", help="忽略缓存")
    a = ap.parse_args(argv)
    t0 = time.time()

    topics = {}
    for p in (a.topics or []):
        with open(p, encoding="utf-8") as f:
            topics.update(json.load(f))

    tmp = None
    src = os.path.abspath(a.src)
    if os.path.isfile(src) and zipfile.is_zipfile(src):
        tmp = tempfile.mkdtemp(prefix="dsh-grade-")
        with zipfile.ZipFile(src) as z:
            z.extractall(tmp)
        root = tmp
    else:
        root = src

    groups = collect(root, a.subject)
    keep = None
    if a.grades:
        keep = set()
        for g in a.grades.split(","):
            g = g.strip()
            keep.add(g if "年级" in g else g + "年级")
    os.makedirs(a.out, exist_ok=True)

    tasks, skipped = [], []
    for g, e in sorted(groups.items(), key=lambda kv: (GRADES.index(kv[0]) if kv[0] in GRADES else 9, kv[0])):
        if keep and g not in keep:
            continue
        out = os.path.join(a.out, f"scores-{g}.json")
        srcs = [p for p in [e["grade_file"]] if p] + list(e["class_files"].values())
        if not srcs:
            continue
        if (not a.force and os.path.exists(out)
                and os.path.getmtime(out) > max(os.path.getmtime(p) for p in srcs)):
            skipped.append((g, out))
            continue
        tasks.append((g, e["grade_file"], e["class_files"], topics, a.exam, a.subject))

    results = []
    if tasks:
        workers = min(4, len(tasks))
        with cf.ProcessPoolExecutor(max_workers=workers) as ex:
            for g, data, stat in ex.map(build_grade, tasks):
                out = os.path.join(a.out, f"scores-{g}.json")
                with open(out, "w", encoding="utf-8") as f:
                    json.dump(data, f, ensure_ascii=False, indent=2)
                results.append((g, stat, out))
    for g, out in skipped:
        print(f"{g}: 缓存命中，跳过（{os.path.basename(out)}）")
    for g, st, out in results:
        print(f"{g}: {st['present']}/{st['students']} 人｜{st['classes']} 个班｜{st['items']} 个计分单元"
              f"｜均分 {st['avg']}｜{st['depth']}｜{st['secs']}s → {out}")
    if not results and not skipped:
        print("没有找到可用的「小题得分表」")
    print(f"总耗时 {time.time() - t0:.1f}s")
    if tmp:
        import shutil
        shutil.rmtree(tmp, ignore_errors=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
