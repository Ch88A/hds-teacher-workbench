#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""七天网络「原始分报告」的小题得分表 -> 规范 scores.json。

适配格式（学校常直接导出的那种）：
    第 1 行  标题
    第 2 行  姓名 | 考号 | 班级 | 原始分 | 客观题 | 主观题 | 一.1(满分4分，正确答案：B) | (空) | 一.2(...) ...
    第 3 行  (空)  | (空) | (空)  | (空)   | (空)   | (空)   | 得分 | 作答 | 得分 | 作答 | ...
    第 4 行起 数据

要点：
- 选择题是「得分 + 作答」两列，主观题只有「得分」一列；
- 题号形如 一.1、一.15；填空 11–14 常合并成一列「一.11-14(满分20分)」，无法拆到单题，按一个 20 分块统计；
- 作答列不参与计分，只用来核对得分。

用法：
    python load_qitian.py --input 小题得分表.xlsx --exam "2026秋九年级第一次月考" --out data/scores.json
    python load_qitian.py --input 小题得分表.xlsx --preview
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# 兼容「一.1」「一.1.1」「一.1-2」：语文/化学/道法/历史等主观题常按小问给分，不能只认最外层数字。
Q_RE = re.compile(r"^[一二三四五六七八九十]\.(\d+(?:\.\d+)*(?:-\d+)?)\s*[（(]\s*满分\s*(\d+(?:\.\d+)?)\s*分")


def norm(v) -> str:
    return "" if v is None else re.sub(r"\s+", "", str(v))


def to_num(v):
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip()
    if s in ("", "-", "—", "/", "缺考", "缺"):
        return None
    m = re.search(r"-?\d+(?:\.\d+)?", s)
    return float(m.group()) if m else None


def parse(rows):
    """返回 (header_idx, items, data_start)。items = [{no, full, col, answered}]"""
    header_idx = None
    for i, r in enumerate(rows[:12]):
        if any(norm(c) == "姓名" for c in r):
            header_idx = i
            break
    if header_idx is None:
        raise SystemExit("没找到含「姓名」的表头行")

    header = rows[header_idx]
    sub = rows[header_idx + 1] if header_idx + 1 < len(rows) else []
    items = []
    for j, cell in enumerate(header):
        m = Q_RE.match(norm(cell))
        if not m:
            continue
        answered = j + 1 < len(sub) and norm(sub[j + 1]) == "作答"
        items.append({"no": m.group(1), "full": float(m.group(2)),
                      "col": j, "answered": answered})
    if not items:
        raise SystemExit("表头里没有识别到「一.1(满分X分)」这样的题号列")

    # 题型：有作答列 = 选择/判断；合并块（含 -）= 填空块；5 分及以下 = 填空；其余解答
    for it in items:
        if it["answered"]:
            it["type"] = "选择"
        elif "-" in it["no"]:
            it["type"] = "填空"
        elif it["full"] <= 5:
            it["type"] = "填空"
        else:
            it["type"] = "解答"
    return header_idx, items, header_idx + 2


def main(argv=None):
    ap = argparse.ArgumentParser(description="七天网络小题得分表 -> scores.json")
    ap.add_argument("--input", required=True)
    ap.add_argument("--out")
    ap.add_argument("--exam", help="考试名称，默认取文件名")
    ap.add_argument("--subject", default="数学")
    ap.add_argument("--date")
    ap.add_argument("--full-score", type=float, default=None, help="不传则自动按各题分值合计（数学150、英语120、物理70等）")
    ap.add_argument("--preview", action="store_true")
    a = ap.parse_args(argv)

    try:
        from openpyxl import load_workbook
    except ImportError:
        raise SystemExit("缺少 openpyxl：请用技能文档里的 python 路径")

    wb = load_workbook(a.input, data_only=True)
    ws = wb.worksheets[0]
    rows = [list(r) for r in ws.iter_rows(values_only=True)]
    header_idx, items, start = parse(rows)

    # 定位「原始分」列与元数据列
    header = [norm(c) for c in rows[header_idx]]
    col_name = header.index("姓名") if "姓名" in header else 0
    col_id = header.index("考号") if "考号" in header else 1
    col_class = header.index("班级") if "班级" in header else 2
    col_total = next((i for i, h in enumerate(header) if h.startswith("原始分")), 3)

    students, warns = [], []
    for r in rows[start:]:
        if not r or not norm(r[col_name] if col_name < len(r) else None):
            continue
        name = norm(r[col_name])
        if name in ("平均分", "合计", "全校", "班级"):
            continue
        scores, missing = {}, 0
        for it in items:
            v = to_num(r[it["col"]] if it["col"] < len(r) else None)
            if v is None:
                missing += 1
            scores[it["no"]] = v
        total = to_num(r[col_total] if col_total < len(r) else None)
        absent = total is None and missing == len(items)
        students.append({
            "id": norm(r[col_id] if col_id < len(r) else "") or name,
            "name": name,
            "class": norm(r[col_class] if col_class < len(r) else ""),
            "total": None if absent else total,
            "scores": {} if absent else scores,
            "absent": absent,
        })

    full = sum(it["full"] for it in items)
    if a.full_score is not None and abs(full - a.full_score) > 0.01:
        warns.append(f"各题分值合计 {full:g} 与满分 {a.full_score:g} 不一致，请核对")
    no_answer = [it["no"] for it in items if it.get("answered") is None]
    merged = [it["no"] for it in items if "-" in it["no"]]
    if merged:
        warns.append(f"以下题号在报表里是合并计分，无法拆到单题：{merged}")

    exam = {
        "name": a.exam or os.path.splitext(os.path.basename(a.input))[0],
        "subject": a.subject,
        "full_score": full or a.full_score or 150.0,
        "date": a.date or "",
        "source": os.path.abspath(a.input),
        "sheet": ws.title,
    }
    data = {"exam": exam,
            "items": [{"no": it["no"], "full": it["full"], "type": it["type"]} for it in items],
            "students": students, "warnings": warns}

    if a.preview or not a.out:
        print(f"考试：{exam['name']}｜学生 {len(students)} 人｜计分单元 {len(items)} 个｜合计 {full:g} 分")
        print("单元：" + " ".join(f"{it['no']}({it['full']:g}{it['type']})" for it in items))
        for s in students[:5]:
            print(f"  {s['id']:>6} {s['name']:<5} {s['class']:<8} 总分 {s['total']}")
        for w in warns:
            print("⚠ " + w)
        if not a.out:
            return 0

    out = os.path.abspath(a.out)
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    print(f"✅ 已写出 {out}（{len(students)} 人，{len(items)} 个计分单元）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
