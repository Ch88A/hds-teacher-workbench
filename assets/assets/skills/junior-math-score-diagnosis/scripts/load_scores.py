#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""成绩表（Excel/CSV）-> 规范化 JSON。

只做一件事：把各种"老师手里的表"变成统一的
    {"exam": {...}, "items": [{no, full, col, type}], "students": [...]}
后面的诊断、报告、练习全部基于这个 JSON。

用法：
    python load_scores.py --input 成绩.xlsx --exam "2026秋第一次月考" --out scores.json
    python load_scores.py --input 成绩.xlsx --sheet 九年级1班 --out c1.json
    python load_scores.py --input 成绩.xlsx --all-sheets --out 全年级.json
    python load_scores.py --input 成绩.xlsx --map map.json --out scores.json
    python load_scores.py --input 成绩.xlsx --preview        # 只看识别结果，不写文件

--map 是逃生舱：自动识别不准时手写列映射（列字母或 1 起序号）
    {"id": "B", "name": "C", "class": "D", "total": "E",
     "items": {"F": "1", "G": "2", "H": "21"}, "item_full": {"21": 10}}
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

import color_bands as cb

# ---------------------------------------------------------------- 表头识别规则

KNOWN = {
    "id": [r"^学号$", r"^考号$", r"^考生号$", r"^学生编号$", r"^编号$", r"^座号$", r"^准考证号$"],
    "name": [r"^姓名$", r"^学生姓名$", r"^名字$", r"^学生$"],
    "class": [r"^班级$", r"^班别$", r"^行政班$", r"^教学班$", r"^班$"],
    "grade": [r"^年级$", r"^年段$", r"^年级名称$"],
    "teacher": [r"^任课教师$", r"^数学教师$", r"^任课老师$", r"^科任教师$", r"^科任老师$",
                r"^教师$", r"^老师$", r"^任教教师$"],
    "total": [r"^总分$", r"^总成绩$", r"^总得分$", r"^合计$", r"^成绩$", r"^分数$"],
}
SKIP = [r"排名", r"名次", r"等级", r"百分位", r"班均", r"校均", r"平均", r"缺考",
        r"备注", r"签名", r"考场", r"性别", r"学籍", r"考勤"]
CATEGORY = r"选择|单选|多选|填空|解答|计算|证明|作图|简答|实验|综合|主观|客观"

ITEM_RE = re.compile(r"^(?:第)?(\d{1,2})\s*题?\s*[.、．]?\s*(?:[（(]\s*(\d+(?:\.\d+)?)\s*分?\s*[）)])?$")
ITEM_RE2 = re.compile(r"^[TQ](\d{1,2})\s*(?:[（(]\s*(\d+(?:\.\d+)?)\s*分?\s*[）)])?$", re.I)
SUMMARY_NAMES = {"平均分", "班级平均", "合计", "总计", "小计", "汇总", "平均", "最高分", "最低分"}


def norm(v) -> str:
    if v is None:
        return ""
    s = str(v).replace("\u3000", " ").strip()
    return re.sub(r"\s+", "", s)


def col_letter(idx: int) -> str:
    """0 起列下标 -> Excel 列字母。"""
    s = ""
    n = idx + 1
    while n:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


def col_index(ref) -> int:
    """列字母或 1 起序号 -> 0 起下标。"""
    if isinstance(ref, int):
        return ref - 1
    s = str(ref).strip().upper()
    if s.isdigit():
        return int(s) - 1
    n = 0
    for ch in s:
        if not ("A" <= ch <= "Z"):
            raise ValueError(f"列号不合法：{ref}")
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def to_num(v):
    if v is None:
        return None
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip()
    if s in ("", "-", "—", "——", "/", "\\", "×", "x", "X", "无", "缺考", "缺", "免考"):
        return None
    s = s.replace("分", "").replace(",", "").replace("，", "")
    m = re.search(r"-?\d+(?:\.\d+)?", s)
    return float(m.group()) if m else None


def match_known(h: str):
    for kind, pats in KNOWN.items():
        for p in pats:
            if re.match(p, h):
                return kind
    return None


def item_of(h: str):
    m = ITEM_RE.match(h) or ITEM_RE2.match(h)
    if not m:
        return None
    no = str(int(m.group(1)))
    full = float(m.group(2)) if m.group(2) else None
    return no, full


def read_tables(path: str):
    """返回 [(sheet_name, rows)]，rows 为二维列表。"""
    ext = os.path.splitext(path)[1].lower()
    out = []
    if ext in (".csv", ".txt"):
        for enc in ("utf-8-sig", "gbk", "utf-8"):
            try:
                with open(path, "r", encoding=enc, newline="") as f:
                    rows = [list(r) for r in csv.reader(f)]
                out.append(("csv", rows))
                break
            except UnicodeDecodeError:
                continue
        if not out:
            raise SystemExit(f"无法解码 CSV：{path}（试过 utf-8-sig / gbk）")
        return out

    try:
        from openpyxl import load_workbook
    except ImportError:
        raise SystemExit("缺少 openpyxl：请用技能自带的 python（load_workspace_dependencies 给出的路径）")
    wb = load_workbook(path, data_only=True)
    for ws in wb.worksheets:
        rows = [list(r) for r in ws.iter_rows(values_only=True)]
        if any(any(c is not None and str(c).strip() for c in r) for r in rows):
            out.append((ws.title, rows))
    return out


def pick_sheet(tables, sheet):
    if sheet is None:
        return tables[0]
    for name, rows in tables:
        if name == sheet:
            return name, rows
    if str(sheet).isdigit():
        idx = int(sheet)
        if 0 <= idx < len(tables):
            return tables[idx]
    raise SystemExit(f"找不到工作表：{sheet}（可选：{[t[0] for t in tables]}）")


def build_header(rows, i):
    """返回 (header 文本数组, 题型数组)。支持一行表头与两行表头。"""
    width = max(len(r) for r in rows[max(0, i - 1): i + 2]) if rows else 0
    h = [norm(rows[i][j]) if j < len(rows[i]) else "" for j in range(width)]
    cats = [""] * width
    if i + 1 < len(rows):
        nxt = [norm(rows[i + 1][j]) if j < len(rows[i + 1]) else "" for j in range(width)]
        cur_items = sum(1 for x in h if item_of(x))
        nxt_items = sum(1 for x in nxt if item_of(x))
        if nxt_items and nxt_items > cur_items:
            # 上行很可能是"选择题/填空题/解答题"分组，下行才是题号
            cats = list(h)
            h = [b if b else a for a, b in zip(h, nxt)]
            # 合并单元格：分组名只在首列，向右补齐
            last = ""
            for j in range(width):
                if cats[j] and re.search(CATEGORY, cats[j]):
                    last = cats[j]
                elif not cats[j] and last:
                    cats[j] = last
    return h, cats


def classify(header, cats):
    mapping = {}
    items = {}
    unknown = []
    for j, h in enumerate(header):
        if not h:
            continue
        kind = match_known(h)
        if kind and kind not in mapping:
            mapping[kind] = j
            continue
        if any(re.search(p, h) for p in SKIP):
            continue
        it = item_of(h)
        if it:
            no, full = it
            if no in items:          # 同一题号重复出现（如"1"与"第1题"）
                continue
            cat = cats[j] if j < len(cats) else ""
            typ = ""
            for k in ("选择", "多选", "单选", "填空", "解答", "计算", "证明", "作图",
                      "简答", "实验", "综合", "主观", "客观"):
                if k in cat:
                    typ = k
                    break
            items[no] = {"col": j, "full": full, "type": typ}
            continue
        unknown.append(h)
    return mapping, items, unknown


def detect_header(rows, width):
    best = None
    for i in range(min(15, len(rows))):
        h, cats = build_header(rows, i)
        mapping, items, unknown = classify(h, cats)
        if "name" not in mapping:
            continue
        score = 10 + len(items) * 2 + (3 if "id" in mapping else 0) + (3 if "total" in mapping else 0)
        if best is None or score > best[0]:
            best = (score, i, h, cats, mapping, items, unknown)
    return best


def load_one(name, rows, args, map_cfg):
    width = max((len(r) for r in rows), default=0)
    det = detect_header(rows, width)
    if det is None:
        raise SystemExit(f"工作表「{name}」里找不到含「姓名」的表头行；用 --map 手动指定列")
    _, hidx, header, cats, mapping, items, unknown = det

    if map_cfg:
        for k in ("id", "name", "class", "grade", "teacher", "total"):
            if map_cfg.get(k):
                mapping[k] = col_index(map_cfg[k])
        if map_cfg.get("items"):
            items = {}
            fulls = map_cfg.get("item_full") or {}
            for col, no in map_cfg["items"].items():
                no = str(no)
                items[no] = {"col": col_index(col), "full": to_num(fulls.get(no)),
                             "type": ""}
    if "name" not in mapping:
        raise SystemExit("没识别出「姓名」列，请用 --map 指定")

    students, warnings = [], []
    seen_ids, seen_names = {}, {}
    for ri in range(hidx + 1, len(rows)):
        row = rows[ri]
        if not row or not any(c is not None and str(c).strip() for c in row):
            continue

        def get(kind):
            j = mapping.get(kind)
            return row[j] if j is not None and j < len(row) else None

        name_v = norm(get("name"))
        if not name_v or name_v in SUMMARY_NAMES:
            continue
        if name_v in seen_names:
            warnings.append(f"第 {ri + 1} 行姓名重复：{name_v}（已按不同记录保留）")
        seen_names[name_v] = 1

        id_v = get("id")
        if isinstance(id_v, float) and id_v.is_integer():
            id_v = str(int(id_v))
        id_s = norm(id_v)

        class_v = norm(get("class")) or (name if name != "csv" else "")
        grade_v = norm(get("grade"))
        teacher_v = norm(get("teacher"))

        scores, absent_cells = {}, 0
        for no, meta in items.items():
            j = meta["col"]
            v = to_num(row[j]) if j < len(row) else None
            if v is None:
                absent_cells += 1
            scores[no] = v

        total = to_num(get("total"))
        if total is None:
            vals = [v for v in scores.values() if v is not None]
            total = round(sum(vals), 2) if vals else None

        absent = total is None and absent_cells == len(items)
        students.append({"id": id_s or name_v, "name": name_v, "class": class_v,
                         "grade": grade_v, "teacher": teacher_v,
                         "total": None if absent else total,
                         "scores": {} if absent else scores,
                         "absent": absent, "row": ri + 1})
        if id_s and id_s in seen_ids:
            warnings.append(f"学号重复：{id_s}（{seen_ids[id_s]} 与 {name_v}）")
        seen_ids[id_s] = name_v

    if not students:
        raise SystemExit("表里没有读到任何学生行，检查表头行是否在数据上方 15 行内")

    # 满分：题号分值齐全时以分值合计为准
    fulls = [m["full"] for m in items.values()]
    item_sum = sum(fulls) if fulls and all(f is not None for f in fulls) else None
    full_score = args.full_score or item_sum or 150.0
    if item_sum and args.full_score and abs(item_sum - args.full_score) > 0.01:
        warnings.append(f"各题分值合计 {item_sum:g} 与 --full-score {args.full_score:g} 不一致，"
                        f"已按 --full-score 计算得分率，请核对")
    if item_sum is None:
        warnings.append("部分题目没写分值，题分合计未知；缺分值的题按满分平均分摊")

    if not items:
        warnings.append("没有识别到小题分列，只能做总分分析")

    exam = {
        "name": args.exam or os.path.splitext(os.path.basename(args.input))[0],
        "subject": args.subject,
        "full_score": float(full_score),
        "source": os.path.abspath(args.input),
        "sheet": name,
        "date": args.date or "",
    }
    items_out = []
    for no in sorted(items, key=lambda x: (len(x), x)):
        meta = items[no]
        f = meta["full"]
        if f is None:
            f = (full_score / len(items)) if items else full_score
        items_out.append({"no": no, "full": float(f), "type": meta["type"],
                          "col": col_letter(meta["col"])})
    return exam, items_out, students, warnings


def main(argv=None):
    ap = argparse.ArgumentParser(description="成绩表 -> 规范 JSON")
    ap.add_argument("--input", required=True, help="xlsx / xlsm / csv")
    ap.add_argument("--out", help="输出 JSON 路径")
    ap.add_argument("--exam", help="考试名称，默认取文件名")
    ap.add_argument("--subject", default="数学")
    ap.add_argument("--date", help="考试日期 YYYY-MM-DD")
    ap.add_argument("--full-scor", "--full-score", dest="full_score", type=float,
                    help="试卷满分，默认按各题分值合计")
    ap.add_argument("--sheet", help="工作表名或序号（0 起）")
    ap.add_argument("--all-sheets", action="store_true", help="合并所有工作表（各班分表）")
    ap.add_argument("--map", help="列映射 JSON")
    ap.add_argument("--preview", action="store_true", help="只打印识别结果")
    a = ap.parse_args(argv)

    map_cfg = {}
    if a.map:
        with open(a.map, "r", encoding="utf-8") as f:
            map_cfg = json.load(f)

    tables = read_tables(a.input)
    if a.all_sheets:
        chosen = tables
    else:
        chosen = [pick_sheet(tables, a.sheet)]

    all_students, all_items, warns, exams = [], {}, [], []
    for name, rows in chosen:
        exam, items, students, w = load_one(name, rows, a, map_cfg)
        exams.append(exam)
        warns += [f"[{name}] {x}" for x in w]
        for s in students:
            s["class"] = s["class"] or name
        all_students += students
        for it in items:
            all_items.setdefault(it["no"], it)

    exam = dict(exams[0])
    if len(exams) > 1:
        exam["name"] = a.exam or exam["name"]
        exam["sheets"] = [e["sheet"] for e in exams]
        warns.append(f"已合并 {len(exams)} 个工作表：{[e['sheet'] for e in exams]}")
    items_out = [all_items[no] for no in sorted(all_items, key=lambda x: (len(x), x))]

    data = {"exam": exam, "items": items_out, "students": all_students,
            "bands": [b["key"] for b in cb.BANDS], "warnings": warns}

    if a.preview or not a.out:
        print(f"考试：{exam['name']}｜{exam['subject']}｜满分 {exam['full_score']:g}"
              f"｜学生 {len(all_students)} 人｜小题 {len(items_out)} 个")
        print("题号：" + " ".join(f"{i['no']}({i['full']:g})" for i in items_out))
        for s in all_students[:5]:
            print(f"  {s['id']:>8} {s['name']:<6} {s['class']:<8} 总分 {s['total']}"
                  f" 小题{len(s['scores'])}项")
        if len(all_students) > 5:
            print(f"  ... 共 {len(all_students)} 人")
        for w in warns:
            print("⚠ " + w)
        if not a.out:
            return 0

    out = os.path.abspath(a.out)
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    print(f"✅ 已写出 {out}（{len(all_students)} 人，{len(items_out)} 小题）")
    for w in warns:
        print("⚠ " + w)
    return 0


if __name__ == "__main__":
    sys.exit(main())
