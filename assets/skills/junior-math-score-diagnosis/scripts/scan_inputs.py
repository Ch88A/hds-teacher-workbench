#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""扫描成绩包（zip / 文件夹），先回答一件事：**哪张表真有逐题得分**。

七天网络的「小题得分表」文件名字都一样，但内容可能只有 7 列总分（没有逐题）。
本脚本按表头判断，而不是按文件名判断：表头有「一.1(满分4分…)」这类列才算逐题，
并顺带给出题数、分值合计、参考人数，用来决定能分析到多深。

用法：
    python scan_inputs.py --src 期中成绩包.zip
    python scan_inputs.py --src 导出目录 --subject 数学
    python scan_inputs.py --src xx.zip --json out.json
"""
from __future__ import annotations

import argparse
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

QRE = re.compile(r"^[一二三四五六七八九十]\.(\d+(?:-\d+)?)\s*[（(]\s*满分\s*(\d+(?:\.\d+)?)\s*分")
GRADES = ["七年级", "八年级", "九年级"]


def norm(v) -> str:
    return "" if v is None else re.sub(r"\s+", "", str(v))


def grade_of(path: str) -> str:
    for g in GRADES:
        if g in path:
            return g
    m = re.search(r"([七八九])年级", path)
    return (m.group(1) + "年级") if m else "未知年级"


def read_head(path: str, rows: int = 3):
    wb = load_workbook(path, data_only=True, keep_links=False)
    ws = wb.worksheets[0]
    head = []
    for i, r in enumerate(ws.iter_rows(values_only=True)):
        head.append(list(r))
        if i + 1 >= rows:
            break
    info = {"sheet": ws.title, "max_row": ws.max_row, "max_col": ws.max_column, "head": head}
    wb.close()
    return info


def analyze_item_sheet(path: str):
    """返回 {has_items, items:[{no,full}], full_sum, students, class_col, name_col}"""
    info = read_head(path, 3)
    head = info["head"]
    hdr = head[1] if len(head) > 1 else head[0] if head else []
    hdr = [norm(c) for c in hdr]
    items = []
    for j, h in enumerate(hdr):
        m = QRE.match(h)
        if m:
            items.append({"no": m.group(1), "full": float(m.group(2))})
    students = max(0, info["max_row"] - 3)
    obj_full = sub_full = None
    for h in hdr:
        m = re.match(r"客观题得分.*?满分\s*(\d+(?:\.\d+)?)", h)
        if m:
            obj_full = float(m.group(1))
        m = re.match(r"主观题得分.*?满分\s*(\d+(?:\.\d+)?)", h)
        if m:
            sub_full = float(m.group(1))
    return {
        "obj_full": obj_full, "sub_full": sub_full,
        "has_items": bool(items),
        "items": items,
        "item_count": len(items),
        "full_sum": round(sum(x["full"] for x in items), 2) if items else None,
        "students": students,
        "has_class_col": "班级" in hdr,
    }


def diagnose_total_only(path: str):
    """没有逐题列时，判断根因：整卷被当成一道主观题录入？"""
    d = os.path.dirname(path)
    notes = []
    try:
        for f in os.listdir(d):
            if f.startswith("卷面分析表"):
                wb = load_workbook(os.path.join(d, f), data_only=True, keep_links=False)
                ws = wb.worksheets[0]
                rows = [list(r) for r in ws.iter_rows(values_only=True)]
                wb.close()
                for r in rows[:4]:
                    cells = ["" if c is None else str(c) for c in r]
                    obj = next((c for c in cells if "客观题得分" in c), "")
                    sub = next((c for c in cells if "主观题得分" in c), "")
                    if obj or sub:
                        m = re.search(r"满分\s*(\d+(?:\.\d+)?)", obj)
                        if m and float(m.group(1)) == 0:
                            notes.append("整卷被当成一道主观题录入（客观题满分 0 分）")
                        break
                break
        for f in os.listdir(d):
            if f.startswith("试题分析表"):
                wb = load_workbook(os.path.join(d, f), data_only=True, keep_links=False)
                ws = wb.worksheets[0]
                rows = sum(1 for _ in ws.iter_rows(values_only=True))
                wb.close()
                if rows <= 4:
                    notes.append(f"试题分析表只有 {rows} 行、唯一数据行是「总分」")
                break
    except Exception:
        pass
    return notes


def collect(root: str, subject: str):
    """返回 {年级: {"grade_file": …, "class_files": {班:路径}}}"""
    out = {}
    for p in glob.glob(os.path.join(root, "**", "*.xlsx"), recursive=True):
        base = os.path.basename(p)
        if "小题得分表" not in base:
            continue
        if subject and subject not in base:
            continue
        g = grade_of(p)
        e = out.setdefault(g, {"grade_file": None, "class_files": {}})
        if os.sep + "学校报表" + os.sep in p:
            e["grade_file"] = p
        else:
            m = re.search(r"(?:班级报表)" + re.escape(os.sep) + r"([^" + re.escape(os.sep) + r"]+)", p)
            e["class_files"][m.group(1) if m else base] = p
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description="扫描成绩包：哪张表真有逐题得分")
    ap.add_argument("--src", required=True, help="zip 或已解压目录")
    ap.add_argument("--subject", default="", help="只看某学科（默认：所有学科都扫）")
    ap.add_argument("--json", help="把结果写成 JSON")
    a = ap.parse_args(argv)
    t0 = time.time()

    tmp = None
    src = os.path.abspath(a.src)
    if os.path.isfile(src) and zipfile.is_zipfile(src):
        tmp = tempfile.mkdtemp(prefix="dsh-grade-")
        with zipfile.ZipFile(src) as z:
            z.extractall(tmp)
        root = tmp
    else:
        root = src

    subjects = [a.subject] if a.subject else [""]
    report = {}
    for subj in subjects:
        for g, e in sorted(collect(root, subj).items(), key=lambda kv: (GRADES.index(kv[0]) if kv[0] in GRADES else 9, kv[0])):
            row = {"grade": g, "subject": subj or "混合", "classes": len(e["class_files"])}
            gf = e["grade_file"]
            if gf:
                info = analyze_item_sheet(gf)
                row.update({"source": gf, "has_items": info["has_items"],
                            "item_count": info["item_count"], "full_sum": info["full_sum"],
                            "students": info["students"],
                            "obj_full": info.get("obj_full"), "sub_full": info.get("sub_full")})
            else:
                # 没有年级表，退而看班级表
                best = None
                for cls, cp in sorted(e["class_files"].items()):
                    info = analyze_item_sheet(cp)
                    if info["has_items"]:
                        best = (cls, cp, info)
                        break
                if best:
                    row.update({"source": best[1], "has_items": True,
                                "item_count": best[2]["item_count"], "full_sum": best[2]["full_sum"],
                                "students": None})
                else:
                    row.update({"source": None, "has_items": False, "item_count": 0,
                                "full_sum": None, "students": None})
            row["depth"] = "逐题" if row["has_items"] else "仅总分"
            if not row["has_items"] and row.get("source"):
                notes = []
                if row.get("obj_full") == 0:
                    notes.append(f"整卷被当成一道主观题录入（客观题满分 0／主观题 {row.get('sub_full'):g} 分）")
                row["root_cause"] = notes + diagnose_total_only(row["source"])
            report[f"{subj or '全部'}|{g}"] = row
            print(f"{row['subject']:<4} {g:<4} 班 {row['classes']:>2}  "
                  f"逐题列 {'有' if row['has_items'] else '无'}  "
                  f"{('题数 %d｜合计 %g' % (row['item_count'], row['full_sum'])) if row['has_items'] else '——':<22}"
                  f" 人数 {row['students'] if row['students'] is not None else '—'}  → {row['depth']}"
                  + (f"（{'；'.join(row['root_cause'])}）" if row.get("root_cause") else ""))

    ok = [r for r in report.values() if r["has_items"]]
    print()
    if ok:
        print(f"✅ 有逐题数据的年级：{'、'.join(r['grade'] for r in ok)}"
              f"（{'、'.join(r['subject'] for r in ok)}）→ 直接做逐题分析，不用再从七天网络下载")
    if len(ok) < len(report):
        miss = [f"{r['grade']}{r['subject']}" for r in report.values() if not r["has_items"]]
        if miss:
            print(f"⚠ 只有总分：{'、'.join(miss)} → 这些年级要补导「含小题列」的小题得分表，否则只能做总分口径")
    print(f"扫描耗时 {time.time() - t0:.1f}s")
    if a.json:
        os.makedirs(os.path.dirname(os.path.abspath(a.json)) or ".", exist_ok=True)
        with open(a.json, "w", encoding="utf-8") as f:
            json.dump(report, f, ensure_ascii=False, indent=2)
        print("已写出", a.json)
    if tmp:
        import shutil
        shutil.rmtree(tmp, ignore_errors=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
