#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""按「原卷结构」渲染试卷与答题卡（Word）。

与 build_practice 的区别：这里追求**题型、题号、分值、版面与原卷一致**，
适合周考卷 / 错题重测卷。

spec JSON：
{
  "title": "九年级6班 · 错题重测卷",
  "subtitle": "2026 秋第一次月考 · 同结构同考点",
  "meta": ["满分 150 分", "考试时间 120 分钟", "命题范围：第一次月考错题"],
  "notes": ["本卷题型、分值与原卷一致，题目为同考点变式。"],
  "sections": [
    {"name": "一、选择题", "note": "本题共 10 小题，每小题 4 分，共 40 分。",
     "items": [{"no": 1, "stem": "…", "options": ["A. …", "B. …", "C. …", "D. …"],
                "full": 4, "answer": "B", "analysis": "…"}]},
    {"name": "二、填空题", "note": "本题共 4 小题，每小题 5 分，共 20 分。",
     "items": [{"no": 11, "stem": "…", "full": 5, "answer": "…", "analysis": "…"}]},
    {"name": "三、解答题", "note": "本题共 9 小题，共 90 分。",
     "items": [{"no": 15, "stem": "…", "full": 8, "space": 8, "answer": "…", "analysis": "…"}]}
  ]
}

用法：
    python build_exam.py --spec retest.json --out 错题重测卷.docx --answer-sheet 答题卡.docx
    python build_exam.py --check --spec retest.json
"""
from __future__ import annotations

import argparse
import json
import os
import sys

try:
    from docx import Document
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt, RGBColor
except ImportError:
    raise SystemExit("缺少 python-docx")

BODY, HEAD, ASCII = "宋体", "黑体", "Times New Roman"
GRAY = RGBColor(0x59, 0x59, 0x59)
DARK = RGBColor(0x1F, 0x3B, 0x57)
RED = RGBColor(0x9C, 0x00, 0x06)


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
    rf.set(qn("w:ascii"), ASCII)
    rf.set(qn("w:hAnsi"), ASCII)
    rf.set(qn("w:eastAsia"), east)


def para(doc, text="", east=BODY, size=10.5, bold=False, color=None, align=None,
         before=0, after=4, line=1.35, indent=None):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.space_before = Pt(before)
    pf.space_after = Pt(after)
    pf.line_spacing = line
    if indent is not None:
        pf.left_indent = Cm(indent)
    if align == "center":
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    elif align == "right":
        p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    if text:
        set_run(p.add_run(), text, east, size, bold, color)
    return p


def shade(p, fill):
    pPr = p._p.get_or_add_pPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    pPr.append(shd)


def blank_lines(doc, n, height=None):
    for _ in range(max(0, int(n))):
        p = doc.add_paragraph()
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.line_spacing = height or Pt(22)
        set_run(p.add_run(), "", size=10.5)


def setup(doc, landscape=False):
    s = doc.sections[0]
    s.page_width, s.page_height = Cm(21.0), Cm(29.7)
    s.top_margin, s.bottom_margin = Cm(1.9), Cm(1.7)
    s.left_margin, s.right_margin = Cm(2.0), Cm(2.0)
    st = doc.styles["Normal"]
    st.font.name = ASCII
    st.font.size = Pt(10.5)
    st.element.rPr.rFonts.set(qn("w:eastAsia"), BODY)


def header_block(doc, spec):
    para(doc, spec.get("title") or "数学试卷", HEAD, 18, True, DARK, "center", after=2)
    if spec.get("subtitle"):
        para(doc, spec["subtitle"], BODY, 10, False, GRAY, "center", after=6)
    meta = [str(m) for m in spec.get("meta") or [] if str(m).strip()]
    if meta:
        p = para(doc, "　｜　".join(meta), BODY, 9.5, False, GRAY, "center", after=4)
    for n in spec.get("notes") or []:
        para(doc, "· " + str(n), BODY, 9, False, GRAY, after=2, line=1.3)


def render_item(doc, item, section_letter):
    no = item.get("no")
    full = item.get("full")
    stem = str(item.get("stem") or "").strip()
    opts = item.get("options") or []
    mark = f"（{full:g}分）" if full and section_letter == "解答" else ""
    lines = stem.split("\n")
    p = para(doc, f"{no}. {lines[0]}{mark}", BODY, 10.5, after=2, line=1.45)
    for extra in lines[1:]:
        para(doc, extra, BODY, 10.5, after=2, line=1.45, indent=0.5)
    if opts:
        # 两列排布，短选项也可一列
        pairs = [opts[i:i + 2] for i in range(0, len(opts), 2)]
        for pair in pairs:
            para(doc, "　　".join(pair), BODY, 10.5, after=2, line=1.4, indent=0.5)
    if section_letter == "解答":
        blank_lines(doc, item.get("space", 6))
    elif section_letter == "填空":
        pass


def build_paper(spec, out):
    doc = Document()
    setup(doc)
    header_block(doc, spec)
    no = 0
    answers = []
    for sec in spec.get("sections") or []:
        name = str(sec.get("name") or "").strip()
        letter = "选择" if "选择" in name else ("填空" if "填空" in name else "解答")
        p = para(doc, name, HEAD, 12, True, DARK, before=10, after=2)
        shade(p, "E8EEF6")
        if sec.get("note"):
            para(doc, str(sec["note"]), BODY, 9, False, GRAY, after=4, line=1.3)
        for it in sec.get("items") or []:
            no += 1
            it.setdefault("no", no)
            render_item(doc, it, letter)
            answers.append(it)
    if spec.get("answers", True):
        doc.add_page_break()
        para(doc, "参考答案与评分要点", HEAD, 15, True, DARK, "center", after=8)
        for it in answers:
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(6)
            p.paragraph_format.space_after = Pt(2)
            p.paragraph_format.line_spacing = 1.35
            set_run(p.add_run(), f"{it.get('no')}. ", BODY, 10.5, True, DARK)
            set_run(p.add_run(), "答案：" + str(it.get("answer") or "—"), BODY, 10.5, True)
            if it.get("analysis"):
                para(doc, "解析：" + str(it["analysis"]), BODY, 10, indent=0.5, after=2)
    os.makedirs(os.path.dirname(os.path.abspath(out)) or ".", exist_ok=True)
    doc.save(out)
    return out, no


def build_answer_sheet(spec, out):
    doc = Document()
    setup(doc)
    para(doc, (spec.get("title") or "数学") + " · 答题卡", HEAD, 17, True, DARK, "center", after=4)
    para(doc, spec.get("subtitle") or "", BODY, 9.5, False, GRAY, "center", after=8)

    t = doc.add_table(rows=2, cols=4)
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    heads = [("姓名", 3.5), ("班级", 4.0), ("考号", 4.5), ("得分", 3.0)]
    for i, (h, w) in enumerate(heads):
        c = t.rows[0].cells[i]
        c.width = Cm(w)
        c.text = ""
        set_run(c.paragraphs[0].add_run(), h, BODY, 9, True)
        c.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER
        c2 = t.rows[1].cells[i]
        c2.width = Cm(w)
        c2.text = ""
        c2.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER

    para(doc, "注意事项：选择题用 2B 铅笔填涂；填空题、解答题用 0.5 mm 黑色签字笔书写，超出答题区域无效。",
         BODY, 8.5, False, GRAY, before=6, after=6, line=1.3)

    # 选择题涂卡区
    sel = [it for sec in spec.get("sections") or [] if "选择" in str(sec.get("name"))
           for it in sec.get("items") or []]
    if sel:
        p = para(doc, "一、选择题（填涂）", HEAD, 11, True, DARK, before=6, after=4)
        shade(p, "E8EEF6")
        cols = min(5, max(1, len(sel)))
        rows = (len(sel) + cols - 1) // cols
        grid = doc.add_table(rows=rows * 2, cols=cols)
        grid.alignment = WD_TABLE_ALIGNMENT.CENTER
        for idx, it in enumerate(sel):
            r, c = (idx // cols) * 2, idx % cols
            c0 = grid.rows[r].cells[c]
            c0.text = ""
            set_run(c0.paragraphs[0].add_run(), f"{it.get('no')}", BODY, 9, True)
            c0.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER
            c1 = grid.rows[r + 1].cells[c]
            c1.text = ""
            set_run(c1.paragraphs[0].add_run(), "A □  B □\nC □  D □", BODY, 8)
            c1.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER

    # 填空
    fill = [it for sec in spec.get("sections") or [] if "填空" in str(sec.get("name"))
            for it in sec.get("items") or []]
    if fill:
        p = para(doc, "二、填空题", HEAD, 11, True, DARK, before=8, after=4)
        shade(p, "E8EEF6")
        for it in fill:
            para(doc, f"{it.get('no')}. ____________________________________________",
                 BODY, 10.5, after=8, line=1.4)

    # 解答题框
    solve = [it for sec in spec.get("sections") or [] if "解答" in str(sec.get("name"))
             for it in sec.get("items") or []]
    if solve:
        p = para(doc, "三、解答题", HEAD, 11, True, DARK, before=8, after=4)
        shade(p, "E8EEF6")
        for it in solve:
            para(doc, f"{it.get('no')}.（{it.get('full', 0):g}分）", BODY, 10, True, after=2)
            box = doc.add_table(rows=1, cols=1)
            box.style = "Table Grid"
            box.alignment = WD_TABLE_ALIGNMENT.CENTER
            cell = box.rows[0].cells[0]
            cell.width = Cm(17)
            cell.text = ""
            tr = box.rows[0]._tr
            trPr = tr.get_or_add_trPr()
            h = OxmlElement("w:trHeight")
            h.set(qn("w:val"), str(int(float(it.get("space", 8)) * 220)))
            h.set(qn("w:hRule"), "atLeast")
            trPr.append(h)
            para(doc, "", BODY, 4, after=0)

    os.makedirs(os.path.dirname(os.path.abspath(out)) or ".", exist_ok=True)
    doc.save(out)
    return out


def validate(spec):
    errs, warns = [], []
    if not isinstance(spec, dict):
        return ["spec 必须是 JSON 对象"], warns
    secs = spec.get("sections") or []
    if not secs:
        errs.append("缺少 sections")
    total = 0
    for sec in secs:
        items = sec.get("items") or []
        if not items:
            errs.append(f"{sec.get('name')} 没有题目")
        for i, it in enumerate(items, 1):
            tag = f"{sec.get('name')} 第{i}题"
            if not str(it.get("stem") or "").strip():
                warns.append(f"{tag} 题干为空（骨架模式可忽略）")
            total += float(it.get("full") or 0)
    if total and abs(total - float(spec.get("full_score") or total)) > 0.01:
        warns.append(f"分值合计 {total:g} 与 full_score 不一致")
    return errs, warns


def main(argv=None):
    ap = argparse.ArgumentParser(description="按原卷结构渲染试卷与答题卡")
    ap.add_argument("--spec")
    ap.add_argument("--out")
    ap.add_argument("--answer-sheet")
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)

    if not a.spec:
        raise SystemExit("需要 --spec")
    with open(a.spec, encoding="utf-8-sig") as f:
        spec = json.load(f)
    errs, warns = validate(spec)
    for w in warns[:8]:
        print("⚠ " + w)
    if errs:
        for e in errs:
            print("✗ " + e)
        return 1
    if a.check:
        print("✅ spec 校验通过")
        return 0
    made = []
    if a.out:
        path, n = build_paper(spec, a.out)
        made.append((path, f"{n} 题"))
    if a.answer_sheet:
        made.append((build_answer_sheet(spec, a.answer_sheet), "答题卡"))
    for p, note in made:
        print(f"✅ {p}（{note}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
