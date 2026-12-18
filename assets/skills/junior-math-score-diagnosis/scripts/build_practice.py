#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""薄弱知识点练习卷 -> Word(.docx)。

一份卷子对准一个（或一组）薄弱知识点，A/B/C 三层递进，答案解析另起一页。

spec JSON：
{
  "title": "二次函数 · 定向补弱练习",
  "subtitle": "九年级数学｜配合 2026 秋第一次月考诊断",
  "topic": "二次函数",
  "for_students": ["张三", "李四"],
  "minutes": 30,
  "notes": ["先做 A 层，全对再进 B 层；C 层允许看提示。"],
  "sections": [
    {"name": "A 基础巩固", "goal": "套定义、套公式，一步出答案", "space": 2,
     "items": [{"stem": "...", "answer": "...", "analysis": "...", "pitfall": "..."}]}
  ],
  "footer": "做完对照答案，错题在题号前打★，第二天重做。"
}

用法：
    python build_practice.py --spec practice.json --out 练习-二次函数.docx
    python build_practice.py --check --spec practice.json
    python build_practice.py --print-spec
"""
from __future__ import annotations

import argparse
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

try:
    from docx import Document
    from docx.enum.section import WD_SECTION
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt, RGBColor
except ImportError:
    raise SystemExit("缺少 python-docx：请用技能文档里给出的 python 路径运行")

BODY = "微软雅黑"
HEAD = "微软雅黑"
ASCII = "微软雅黑"
GRAY = RGBColor(0x59, 0x59, 0x59)
DARK = RGBColor(0x1F, 0x3B, 0x57)
RED = RGBColor(0x9C, 0x00, 0x06)


def set_run(run, east=BODY, size=10.5, bold=False, color=None, ascii_font=ASCII):
    run.font.name = ascii_font
    run.font.size = Pt(size)
    run.font.bold = bold
    if color is not None:
        run.font.color.rgb = color
    rpr = run._element.get_or_add_rPr()
    rf = rpr.find(qn("w:rFonts"))
    if rf is None:
        rf = OxmlElement("w:rFonts")
        rpr.append(rf)
    rf.set(qn("w:ascii"), ascii_font)
    rf.set(qn("w:hAnsi"), ascii_font)
    rf.set(qn("w:eastAsia"), east)


def add_para(doc, text="", east=BODY, size=10.5, bold=False, color=None,
             align=None, before=0, after=6, line=1.4, indent=None):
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
        r = p.add_run(text)
        set_run(r, east, size, bold, color)
    return p


def shade_paragraph(p, hexfill):
    pPr = p._p.get_or_add_pPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hexfill)
    pPr.append(shd)


def add_blank_lines(doc, n, size=10.5):
    for _ in range(max(0, int(n))):
        p = doc.add_paragraph()
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.line_spacing = 1.0
        r = p.add_run("")
        set_run(r, size=size)


def validate(spec):
    errs, warns = [], []
    if not isinstance(spec, dict):
        return ["spec 顶层必须是 JSON 对象"], warns
    if not str(spec.get("title") or spec.get("topic") or "").strip():
        errs.append("缺少 title 或 topic")
    secs = spec.get("sections")
    if not isinstance(secs, list) or not secs:
        errs.append("缺少 sections 数组")
        return errs, warns
    total = 0
    for si, sec in enumerate(secs, 1):
        if not isinstance(sec, dict):
            errs.append(f"第 {si} 个 section 不是对象")
            continue
        items = sec.get("items")
        if not isinstance(items, list) or not items:
            errs.append(f"第 {si} 个 section（{sec.get('name', '?')}）没有 items")
            continue
        total += len(items)
        for ii, it in enumerate(items, 1):
            tag = f"{sec.get('name', '?')} 第 {ii} 题"
            if not str(it.get("stem") or "").strip():
                errs.append(f"{tag} 缺 stem")
            if not str(it.get("answer") or "").strip():
                errs.append(f"{tag} 缺 answer")
            if not str(it.get("analysis") or "").strip():
                warns.append(f"{tag} 缺 analysis（解析），建议补")
            if not str(it.get("pitfall") or "").strip():
                warns.append(f"{tag} 缺 pitfall（易错点），建议补")
    if total < 6:
        warns.append(f"全卷只有 {total} 题，建议 8–12 题（A 3 / B 3–4 / C 2–3）")
    if total > 16:
        warns.append(f"全卷 {total} 题偏多，一次补弱建议 ≤12 题")
    return errs, warns


def add_meta_table(doc, meta):
    """卷首个人信息表（个人练习用）：姓名 / 班级 / 本次得分 / 主要失分 / 薄弱点。"""
    items = [(str(k), str(v)) for k, v in meta.items() if str(v).strip()]
    if not items:
        return
    t = doc.add_table(rows=len(items), cols=2)
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    for i, (k, v) in enumerate(items):
        ck, cv = t.rows[i].cells
        ck.width = Cm(3.0)
        cv.width = Cm(13.5)
        ck.text = ""
        p = ck.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r = p.add_run(k)
        set_run(r, BODY, 9, True, DARK)
        shd = OxmlElement("w:shd")
        shd.set(qn("w:val"), "clear")
        shd.set(qn("w:color"), "auto")
        shd.set(qn("w:fill"), "EEF3F9")
        ck._tc.get_or_add_tcPr().append(shd)
        cv.text = ""
        p2 = cv.paragraphs[0]
        r2 = p2.add_run(v)
        set_run(r2, BODY, 9)
    add_para(doc, "", BODY, 2, after=0)


def infer_type(it):
    if it.get("options"):
        return "选择"
    st = str(it.get("stem") or "")
    if "____" in st or "＿＿" in st or "___" in st:
        return "填空"
    return "解答"


def build(spec, out, a3=False):
    secs = spec["sections"]
    doc = Document()
    st = doc.styles["Normal"]
    st.font.name = ASCII
    st.font.size = Pt(10.5)
    st.element.rPr.rFonts.set(qn("w:eastAsia"), BODY)

    s = doc.sections[0]
    if a3:
        from docx.oxml import OxmlElement as _OE
        from docx.oxml.ns import qn as _qn
        s.page_width, s.page_height = Cm(29.7), Cm(42.0)
        s.top_margin = s.bottom_margin = Cm(1.3)
        s.left_margin = s.right_margin = Cm(1.2)
        _cols = s._sectPr.find(_qn("w:cols"))
        if _cols is None:
            _cols = _OE("w:cols")
            s._sectPr.append(_cols)
        _cols.set(_qn("w:num"), "2")
        _cols.set(_qn("w:space"), "425")
        _cols.set(_qn("w:sep"), "1")
    else:
        s.page_width, s.page_height = Cm(21.0), Cm(29.7)
        s.top_margin = Cm(2.0)
        s.bottom_margin = Cm(1.8)
        s.left_margin = Cm(2.2)
        s.right_margin = Cm(2.2)

    title = str(spec.get("title") or f"{spec.get('topic', '')} · 定向补弱练习")
    add_para(doc, title, HEAD, 13 if a3 else 18, True, DARK, "center", after=1, line=1.05)
    sub = str(spec.get("subtitle") or "").strip()
    if sub:
        add_para(doc, sub, BODY, 8, False, GRAY, "center", after=1)

    meta = []
    students = spec.get("for_students") or []
    who = str((spec.get("meta_note") or {}).get("姓名") or "").strip()
    if who:
        meta.append(f"姓名：{who}")
        meta.append("得分：________")
    elif students:
        shown = "、".join(students[:6]) + ("等" if len(students) > 6 else "")
        meta.append(f"适用：{shown}")
    if spec.get("minutes"):
        meta.append(f"建议用时：{spec['minutes']} 分钟")
    if not who:
        meta.append("姓名：__________　得分：______")
    p = add_para(doc, "　｜　".join(meta), BODY, 8, False, None, "center", after=1)
    pPr = p._p.get_or_add_pPr()
    bdr = OxmlElement("w:pBdr")
    for side in ("top", "bottom"):
        e = OxmlElement(f"w:{side}")
        e.set(qn("w:val"), "single")
        e.set(qn("w:sz"), "6")
        e.set(qn("w:space"), "3")
        e.set(qn("w:color"), "8EA9C1")
        bdr.append(e)
    pPr.append(bdr)

    if spec.get("meta_note"):
        add_meta_table(doc, spec["meta_note"])

    for note in spec.get("notes") or []:
        add_para(doc, "· " + str(note), BODY, 7.5, False, GRAY, after=0, line=1.05)

    add_para(doc, "", BODY, 6, after=0)

    no = 0
    answers = []
    for sec in secs:
        name = str(sec.get("name") or "练习").strip()
        hp = add_para(doc, name, HEAD, 10, True, DARK, before=3, after=1)
        shade_paragraph(hp, "E8EEF6")
        if sec.get("goal"):
            add_para(doc, str(sec["goal"]), BODY, 8.5, False, GRAY, after=2, line=1.15)
        space = sec.get("space", 3)
        for it in sec.get("items") or []:
            no += 1
            stem = str(it.get("stem") or "").strip()
            lines = stem.split("\n")
            first = add_para(doc, f"{no}. {lines[0]}", BODY, 10.5, False, None,
                             before=4, after=2, line=1.45)
            first.paragraph_format.keep_with_next = True
            for extra in lines[1:]:
                add_para(doc, extra, BODY, 9 if a3 else 10.5, False, None, indent=0.6, after=0, line=1.08)
            def _optfmt(x):
                if isinstance(x, dict):
                    k = x.get("key") or x.get("label") or x.get("option") or ""
                    v = x.get("text") or x.get("content") or x.get("value") or ""
                    return ((str(k) + ". ") if k else "") + str(v)
                return str(x)
            opts = it.get("options") or []
            for i in range(0, len(opts), 2):
                add_para(doc, "　　".join(_optfmt(x) for x in opts[i:i + 2]),
                         BODY, 9 if a3 else 10.5, False, None, indent=0.6, after=0, line=1.05)
            fig = it.get("figure")
            if fig:
                cands = [fig,
                         os.path.join(HERE, "..", "assets", "figures", fig),
                         os.path.join(os.path.dirname(os.path.abspath(out)), fig)]
                for c in cands:
                    if os.path.exists(c):
                        if doc.paragraphs:
                            doc.paragraphs[-1].paragraph_format.keep_with_next = True
                        _w = Cm(12.6) if it.get("is_card") else Cm(9.6 if a3 else 10.0)
                        doc.add_picture(c, width=_w)
                        doc.paragraphs[-1].alignment = 1
                        add_para(doc, "", BODY, 2, after=0)
                        break
            _full = float(it.get("full") or 0)
            _is_solve = infer_type(it) == "解答"
            _lines = it.get("space")
            if _lines is None:
                _lines = (max(0, min(2, int(round(_full * 0.08)))) if _is_solve else 0) if a3 else (max(6, int(round(_full * 0.8))) if _is_solve else 0)
            add_blank_lines(doc, _lines, 4 if a3 else 10.5)
            answers.append({"no": no, "answer": str(it.get("answer") or "").strip(),
                            "analysis": str(it.get("analysis") or "").strip(),
                            "pitfall": str(it.get("pitfall") or "").strip()})

    foot = str(spec.get("footer") or "").strip()
    if foot:
        add_para(doc, foot, BODY, 8.5, False, GRAY, before=4, after=0)

    # ---- 答案页
    if a3:
        from docx.enum.text import WD_BREAK
        _bp = doc.add_paragraph()
        _bp.add_run().add_break(WD_BREAK.COLUMN)
        add_para(doc, "答案与解析", HEAD, 8.5, True, DARK, "center", after=0)
        for a in answers:
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(2)
            p.paragraph_format.space_after = Pt(1)
            p.paragraph_format.line_spacing = 1.15
            set_run(p.add_run(f"{a['no']}. "), BODY, 8, True, DARK)
            set_run(p.add_run("答案：" + a["answer"]), BODY, 8, False)
            if a["analysis"]:
                p2 = doc.add_paragraph()
                p2.paragraph_format.space_after = Pt(2)
                p2.paragraph_format.line_spacing = 1.1
                set_run(p2.add_run("解析：" + a["analysis"]), BODY, 7, False)
    else:
        doc.add_page_break()
        add_para(doc, "答案与解析", HEAD, 15, True, DARK, "center", after=8)
        for a in answers:
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(8)
            p.paragraph_format.space_after = Pt(3)
            p.paragraph_format.line_spacing = 1.4
            set_run(p.add_run(f"{a['no']}. "), BODY, 10.5, True, DARK)
            set_run(p.add_run("答案：" + a["answer"]), BODY, 10.5, True)
            if a["analysis"]:
                add_para(doc, "解析：" + a["analysis"], BODY, 10, indent=0.5, after=2)
            if a["pitfall"]:
                add_para(doc, "易错：" + a["pitfall"], BODY, 10, False, RED, indent=0.5, after=2)

    os.makedirs(os.path.dirname(os.path.abspath(out)) or ".", exist_ok=True)
    doc.save(out)
    return no


def main(argv=None):
    ap = argparse.ArgumentParser(description="薄弱点练习卷 -> docx")
    ap.add_argument("--spec")
    ap.add_argument("--out")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--print-spec", action="store_true")
    a = ap.parse_args(argv)

    if a.print_spec:
        print(json.dumps({
            "title": "二次函数 · 定向补弱练习",
            "subtitle": "九年级数学｜配合第一次月考诊断",
            "topic": "二次函数",
            "for_students": ["张三"],
            "minutes": 30,
            "notes": ["先 A 后 B，A 层全对再进 B 层。"],
            "sections": [
                {"name": "A 基础巩固", "goal": "套公式，一步出答案", "space": 2,
                 "items": [{"stem": "抛物线 y = 2(x − 1)² + 3 的顶点坐标是____。",
                            "answer": "(1, 3)",
                            "analysis": "顶点式 y = a(x − h)² + k 的顶点为 (h, k)。",
                            "pitfall": "把括号里的 −1 当成 −1 的顶点横坐标写成 (−1, 3)。"}]},
                {"name": "B 能力提升", "goal": "两步以上，识别易错点", "space": 3, "items": []},
                {"name": "C 拓展挑战", "goal": "综合与说理", "space": 4, "items": []},
            ],
            "footer": "做完对照答案，错题打★，第二天重做。",
        }, ensure_ascii=False, indent=2))
        return 0

    if not a.spec:
        raise SystemExit("需要 --spec（或用 --print-spec 看模板）")
    with open(a.spec, "r", encoding="utf-8-sig") as f:
        spec = json.load(f)
    errs, warns = validate(spec)
    for w in warns:
        print("⚠ " + w)
    if errs:
        for e in errs:
            print("✗ " + e)
        return 1
    if a.check:
        print("✅ spec 校验通过")
        return 0
    n = build(spec, a.out or (spec.get("topic", "练习") + "-练习.docx"))
    print(f"✅ 已生成 {os.path.abspath(a.out or '')}（{n} 题）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
