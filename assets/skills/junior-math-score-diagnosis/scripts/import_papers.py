#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把合法下载的试卷（docx / txt / 可复制文字的 pdf）自动拆成题库 JSON。

典型用法：学科网「试题下载 / 组卷导出」得到 Word，放进一个文件夹，然后：

    python import_papers.py --src 下载的试卷 --bank 题库/学科网 --topic 二次函数
    python import_papers.py --src 试卷.docx --bank 题库/学科网 --topic 圆 --json

拆题规则：
    题号行  1. / 1、 / 1．
    选项    A. B. C. D.（同一行或分行都行）
    答案区  「参考答案」「答案与解析」「【答案】」之后
    分值    题干里的（x分）或 --full 统一给

产出：<bank>/<文件名>.json，结构与 practice-*.json 一致，可直接被 search_bank.py 检索。
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

Q_RE = re.compile(r"^\s*(\d{1,2})\s*[.、．]\s*(.+)$")
OPT_RE = re.compile(r"^\s*([A-D])\s*[.、．]\s*(.+)$")
ANS_HEAD = re.compile(r"(参考答案|答案与解析|【答案】|答案：)")
SCORE_RE = re.compile(r"[（(]\s*(\d+(?:\.\d+)?)\s*分\s*[）)]")


def read_docx(path):
    from docx import Document
    doc = Document(path)
    lines = [p.text.strip() for p in doc.paragraphs]
    for t in doc.tables:                       # 有些卷子题目在表格里
        for row in t.rows:
            for cell in row.cells:
                for p in cell.paragraphs:
                    if p.text.strip():
                        lines.append(p.text.strip())
    return lines


def read_pdf(path):
    try:
        import fitz  # pymupdf
    except ImportError:
        return []
    out = []
    with fitz.open(path) as d:
        for page in d:
            out.extend(page.get_text("text").splitlines())
    return [x.strip() for x in out if x.strip()]


def read_txt(path):
    for enc in ("utf-8-sig", "gbk", "utf-8"):
        try:
            return [x.strip() for x in open(path, encoding=enc).read().splitlines() if x.strip()]
        except UnicodeDecodeError:
            continue
    return []


def split_questions(lines, default_full=0.0):
    # 找答案区起点
    ans_at = next((i for i, l in enumerate(lines) if ANS_HEAD.search(l)), None)
    body = lines[:ans_at] if ans_at else lines
    ans_lines = lines[ans_at + 1:] if ans_at is not None else []

    questions, cur = [], None
    for l in body:
        m = Q_RE.match(l)
        if m and len(m.group(2)) > 1:
            if cur:
                questions.append(cur)
            cur = {"no": m.group(1), "stem": [m.group(2)], "options": [], "full": default_full}
            sm = SCORE_RE.search(m.group(2))
            if sm:
                cur["full"] = float(sm.group(1))
            continue
        if cur is None:
            continue
        om = OPT_RE.match(l)
        if om:
            cur["options"].append(f"{om.group(1)}. {om.group(2)}")
        else:
            cur["stem"].append(l)
    if cur:
        questions.append(cur)

    # 答案：按题号对齐
    answers = {}
    for l in ans_lines:
        m = Q_RE.match(l)
        if m:
            answers[m.group(1)] = m.group(2)
        elif answers:
            last = next(reversed(answers))
            answers[last] += " " + l

    out = []
    for q in questions:
        stem = "\n".join(q["stem"]).strip()
        typ = "选择" if q["options"] else ("填空" if "____" in stem or "＿＿" in stem else "解答")
        out.append({"no": int(q["no"]), "stem": stem, "options": q["options"],
                    "type": typ, "full": q["full"], "answer": answers.get(q["no"], ""),
                    "analysis": ""})
    # 题号连续重排，避免原文跳号
    for i, q in enumerate(out, 1):
        q["no"] = i
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description="试卷 -> 题库 JSON")
    ap.add_argument("--src", required=True, help="文件或文件夹")
    ap.add_argument("--bank", required=True, help="输出题库目录")
    ap.add_argument("--topic", required=True, help="这批题的考点，如 二次函数")
    ap.add_argument("--full", type=float, default=0.0, help="题干没写分值时统一给的分")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)

    files = []
    if os.path.isdir(a.src):
        for ext in ("*.docx", "*.pdf", "*.txt"):
            files += glob.glob(os.path.join(a.src, "**", ext), recursive=True)
    else:
        files = [a.src]
    os.makedirs(a.bank, exist_ok=True)

    total = 0
    for p in files:
        low = p.lower()
        try:
            if low.endswith(".docx"):
                lines = read_docx(p)
            elif low.endswith(".pdf"):
                lines = read_pdf(p)
            else:
                lines = read_txt(p)
        except Exception as exc:
            print(f"⚠ 跳过 {os.path.basename(p)}：{exc}")
            continue
        if not lines:
            print(f"⚠ {os.path.basename(p)} 没有可读文字（扫描件需 OCR），跳过")
            continue
        qs = split_questions(lines, a.full)
        if not qs:
            print(f"⚠ {os.path.basename(p)} 没拆出题目，检查题号格式")
            continue
        spec = {"topic": a.topic, "source": os.path.basename(p),
                "sections": [{"name": "导入", "items": [
                    {"stem": q["stem"], "options": q["options"], "answer": q["answer"],
                     "analysis": q["analysis"], "full": q["full"], "type": q["type"]}
                    for q in qs]}]}
        out = os.path.join(a.bank, os.path.splitext(os.path.basename(p))[0] + ".json")
        with open(out, "w", encoding="utf-8") as f:
            json.dump(spec, f, ensure_ascii=False, indent=2)
        total += len(qs)
        print(f"✅ {os.path.basename(p)} → {len(qs)} 题（{os.path.basename(out)}）")

    print(f"共导入 {total} 题 -> {a.bank}")
    if a.json:
        print(json.dumps({"files": len(files), "questions": total}, ensure_ascii=False))
    return 0 if total else 1


if __name__ == "__main__":
    sys.exit(main())
