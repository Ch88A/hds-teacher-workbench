#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从错题库题卡生成练习卷（题图 + 答案），支持全班主题卷与按人补弱。

    python build_bank_practice.py --topic 二次函数 --out 二次函数错题练习.docx
    python build_bank_practice.py --class 九年级6班 --topic 二次函数 --out 6班专项.docx
    python build_bank_practice.py --diag data/diagnosis.json --class 九年级6班 --out-dir 个人练习

题卡来自 错题库/总索引.json（先跑 bank_index.py build）。
"""
from __future__ import annotations

import argparse
import io
import json
import os
import sys

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bank_index  # noqa: E402

BODY, HEAD, ASCII = "宋体", "黑体", "Times New Roman"
DARK = RGBColor(0x1F, 0x3B, 0x57)
GRAY = RGBColor(0x59, 0x59, 0x59)


def set_run(run, text, east=BODY, size=10.5, bold=False, color=None):
    run.text = str(text)
    run.font.name = ASCII
    run.font.size = Pt(size)
    run.font.bold = bold
    if color is not None:
        run.font.color.rgb = color
    rpr = run._element.get_or_add_rPr()
    rf = rpr.find(qn("w:rFonts"))
    if rf is None:
        rf = OxmlElement("w:rFonts")
        rpr.append(rf)
    for k in ("w:ascii", "w:hAnsi"):
        rf.set(qn(k), ASCII)
    rf.set(qn("w:eastAsia"), east)


def para(doc, text="", east=BODY, size=10.5, bold=False, color=None, align=None,
         before=0, after=4, line=1.3):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.space_before = Pt(before)
    pf.space_after = Pt(after)
    pf.line_spacing = line
    if align == "center":
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    if text:
        set_run(p.add_run(), text, east, size, bold, color)
    return p


def render(title, subtitle, cards, out, with_answers=True, name_line=False):
    doc = Document()
    s = doc.sections[0]
    s.top_margin = s.bottom_margin = Cm(1.7)
    s.left_margin = s.right_margin = Cm(1.9)
    doc.styles["Normal"].font.name = ASCII
    doc.styles["Normal"].font.size = Pt(10.5)

    para(doc, title, HEAD, 16, True, DARK, "center", after=2)
    if subtitle:
        para(doc, subtitle, BODY, 9.5, False, GRAY, "center", after=6)
    if name_line:
        para(doc, "姓名：______________　　班级：______________　　得分：__________",
             BODY, 10, False, None, after=8)

    for c in cards:
        src = f"{c['class'] or c['bank']} 第{c['no']}题"
        para(doc, f"{c['no']}．（{c['full'] or ''}分）　〔{c['topic']}｜原卷 {src}〕",
             BODY, 9.5, True, DARK, before=6, after=2)
        if c.get("png") and os.path.exists(c["png"]):
            doc.add_picture(c["png"], width=Cm(16.4))
            doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.LEFT
        para(doc, "", after=4)

    if with_answers:
        doc.add_page_break()
        para(doc, "参考答案", HEAD, 14, True, DARK, "center", after=8)
        for c in cards:
            card = {}
            if c.get("json") and os.path.exists(c["json"]):
                card = json.load(io.open(c["json"], encoding="utf-8"))
            p = doc.add_paragraph()
            p.paragraph_format.space_after = Pt(3)
            set_run(p.add_run(), f"{c['no']}．", BODY, 10, True, DARK)
            set_run(p.add_run(), str(card.get("answer") or "—"), BODY, 10)
            if card.get("analysis"):
                para(doc, "解析：" + str(card["analysis"]).replace("\n", " ")[:180],
                     BODY, 9, False, GRAY, after=2)

    doc.save(out)
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description="错题库题卡 -> 练习卷")
    ap.add_argument("--class", dest="cls", default="")
    ap.add_argument("--topic", default="")
    ap.add_argument("--max-rate", type=float)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--out")
    ap.add_argument("--diag")
    ap.add_argument("--out-dir")
    ap.add_argument("--title", default="")
    a = ap.parse_args(argv)

    if a.diag:
        diag = json.load(io.open(a.diag, encoding="utf-8"))
        os.makedirs(a.out_dir, exist_ok=True)
        made = 0
        for stu in diag.get("students") or []:
            if stu.get("absent"):
                continue
            topics = [w["topic"] for w in (stu.get("weak_topics") or [])][:3]
            cards = []
            for t in topics:
                rows = bank_index.query(a.cls, t, a.max_rate)
                for r in rows:
                    if r["png"] and r not in cards:
                        cards.append(r)
            cards = cards[: a.limit or 6]
            if not cards:
                continue
            safe = stu["name"].replace("/", "_")
            out = os.path.join(a.out_dir, f"错题练习-{safe}.docx")
            render(f"{stu['name']} · 错题重练", f"{a.cls or ''}｜薄弱点：{'、'.join(topics)}",
                   cards, out, name_line=True)
            made += 1
        print(f"✅ 生成 {made} 份个人错题练习 -> {a.out_dir}")
        return 0 if made else 1

    cards = bank_index.query(a.cls, a.topic, a.max_rate)
    cards = [c for c in cards if c["png"]]
    if a.limit:
        cards = cards[: a.limit]
    if not cards:
        print("没有可用题卡：先跑 bank_index.py build，或放宽 --class/--topic")
        return 1
    title = a.title or f"{(a.cls + ' · ') if a.cls else ''}{a.topic or '错题'} 专项练习"
    out = a.out or "错题专项练习.docx"
    render(title, f"共 {len(cards)} 题｜题目来自班级错题库（原题图）", cards, out)
    print(f"✅ {out}（{len(cards)} 题）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
