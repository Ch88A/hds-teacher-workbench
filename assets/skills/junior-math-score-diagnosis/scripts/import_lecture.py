#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""拆「解析版」讲义（学科网专题复习讲义这类）：题干后紧跟【答案】【分析】【详解】。

与 import_papers.py 的区别：
    - 答案不在卷末，而是每题后面内联；
    - 按「题型N.xxx」「一、单选题」等标题分组；
    - 自动跳过「核心知识梳理」「易错提醒」这些非题目段落。

用法：
    python import_lecture.py --src 讲义.docx --bank 题库/学科网 --topic 二次函数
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

Q_RE = re.compile(r"^\s*(\d{1,2})\s*[．.、]\s*(.+)$")
OPT_RE = re.compile(r"^\s*([A-D])\s*[．.、]\s*(.*)$")
SEC_RE = re.compile(r"^\s*(?:题型\s*\d+[.．、]\s*)?(.+)$")
HEAD_RE = re.compile(r"^\s*(题型\s*\d+[.．、]\s*.+|一、单选题|二、填空题|三、解答题|四、|分层专项训练|典例精讲)")
STOP_RE = re.compile(r"^\s*✵|^\s*(核心知识梳理|易错提醒|复习目标)")


def read_docx(path):
    from docx import Document
    doc = Document(path)
    lines = [p.text.strip() for p in doc.paragraphs if p.text.strip()]
    for t in doc.tables:
        for row in t.rows:
            cells = []
            for c in row.cells:
                txt = " ".join(x.text.strip() for x in c.paragraphs if x.text.strip())
                if txt:
                    cells.append(txt)
            if cells:
                lines.append(" | ".join(cells))
    return lines


def parse(lines, fallback_topic):
    # 只处理「典例精讲」之后的部分
    try:
        start = next(i for i, l in enumerate(lines) if "典例精讲" in l)
    except StopIteration:
        start = 0

    records = []
    section = ""
    group = "典例精讲"
    cur = None

    def close():
        nonlocal cur
        if cur and "".join(cur["stem"]).strip() and cur["answer"].strip():
            records.append(cur)
        cur = None

    for i in range(start, len(lines)):
        l = lines[i]
        if STOP_RE.match(l):
            close()
            group = "分层专项训练" if "分层" in l else group
            continue
        if l.startswith("题型") and re.match(r"^题型\s*\d+", l):
            close()
            section = re.sub(r"^题型\s*\d+[.．、]\s*", "", l).strip()
            group = "典例精讲"
            continue
        if re.match(r"^[一二三四]、", l):
            close()
            section = l.strip("、 ")
            group = "分层专项训练"
            continue
        m = Q_RE.match(l)
        if m and len(m.group(2)) > 4:
            # 只有后面很快出现【答案】才算题目
            nxt = next((j for j in range(i + 1, min(i + 14, len(lines)))
                        if lines[j].startswith("【答案】")), None)
            if nxt is not None:
                close()
                cur = {"no": int(m.group(1)), "section": section or "未分组",
                       "group": group, "stem": [m.group(2)], "options": [],
                       "answer": "", "analysis": [], "full": 0.0}
                sm = re.search(r"[（(]\s*(\d+(?:\.\d+)?)\s*分\s*[）)]", m.group(2))
                if sm:
                    cur["full"] = float(sm.group(1))
                continue
        if cur is None:
            continue
        if l.startswith("【答案】"):
            cur["answer"] = l.replace("【答案】", "").strip()
        elif l.startswith("【分析】") or l.startswith("【详解】") or l.startswith("【点睛】"):
            cur["analysis"].append(l)
        elif l.startswith("【"):
            cur["analysis"].append(l)
        else:
            om = OPT_RE.match(l)
            if om and not cur["answer"]:
                cur["options"].append(f"{om.group(1)}．{om.group(2)}".strip())
            elif not cur["answer"]:
                cur["stem"].append(l)
            else:
                cur["analysis"].append(l)
    close()

    out = []
    for r in records:
        stem = "\n".join(r["stem"]).strip()
        if r["options"]:
            typ = "选择"
        elif "____" in stem or "＿＿" in stem or "___" in stem:
            typ = "填空"
        else:
            typ = "解答"
        body = re.sub(r"[A-D]．", "", "".join(r["options"]))
        body = re.sub(r"\s", "", body)
        incomplete = bool(r["options"]) and not body
        out.append({
            "stem": stem, "options": r["options"], "answer": r["answer"],
            "incomplete": incomplete,
            "analysis": "\n".join(r["analysis"]).strip(), "type": typ,
            "full": r["full"] or {"选择": 4.0, "填空": 5.0, "解答": 10.0}[typ],
            "group": r["group"], "section": r["section"], "no": r["no"],
        })
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description="解析版讲义 -> 题库")
    ap.add_argument("--src", required=True)
    ap.add_argument("--bank", required=True)
    ap.add_argument("--topic", required=True)
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)

    files = [a.src] if os.path.isfile(a.src) else []
    if os.path.isdir(a.src):
        files = glob.glob(os.path.join(a.src, "**", "*.docx"), recursive=True)
    os.makedirs(a.bank, exist_ok=True)

    total, groups = 0, {}
    for p in files:
        try:
            qs = parse(read_docx(p), a.topic)
        except Exception as exc:
            print(f"⚠ {os.path.basename(p)}：{exc}")
            continue
        if not qs:
            print(f"⚠ {os.path.basename(p)}：没拆出题目")
            continue
        sections = {}
        for q in qs:
            sections.setdefault(q["section"], []).append(q)
        spec = {"topic": a.topic, "source": os.path.basename(p),
                "sections": [{"name": f"{sec}（{len(items)}题）",
                              "items": [{k: q[k] for k in
                                         ("stem", "options", "answer", "analysis", "type", "full", "incomplete")}
                                        for q in items]}
                             for sec, items in sections.items()]}
        out = os.path.join(a.bank, os.path.splitext(os.path.basename(p))[0][:40] + ".json")
        with open(out, "w", encoding="utf-8") as f:
            json.dump(spec, f, ensure_ascii=False, indent=2)
        total += len(qs)
        for q in qs:
            groups[q["type"]] = groups.get(q["type"], 0) + 1
        print(f"✅ {os.path.basename(p)[:30]}… → {len(qs)} 题 / {len(sections)} 个分区")
        for sec, items in sections.items():
            print(f"     {sec}: {len(items)}")

    print(f"共 {total} 题（{groups}）-> {a.bank}")
    if a.json:
        print(json.dumps({"questions": total, "by_type": groups}, ensure_ascii=False))
    return 0 if total else 1


if __name__ == "__main__":
    sys.exit(main())
