# -*- coding: utf-8 -*-
"""按知识点 / 按考试 / 按题号，从错题库组一份卷（Word，可附答案页）。

用法：
    python make_paper.py --by-topic 全等三角形 --out 重组卷
    python make_paper.py --by-exam 2026秋第一次月考 --grade 八年级 --out 重做卷
    python make_paper.py --ids 八年级:Q13 八年级:Q18 --out 错题小卷
    可选：--with-answers 附答案页；--title "自定义标题"
"""
import argparse
import json
import os
from datetime import date

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor
from PIL import Image

BASE = os.environ.get("ERROR_BANK_DIR", ".")
NAVY = RGBColor(0x1F, 0x3B, 0x57)
GRAY = RGBColor(0x5B, 0x67, 0x70)


def run(p, text, size=10, bold=False, color=None):
    p.alignment = p.alignment or WD_ALIGN_PARAGRAPH.LEFT
    r = p.add_run()
    r.text = text
    r.font.size = Pt(size)
    r.font.bold = bold
    r.font.name = "Times New Roman"
    if color is not None:
        r.font.color.rgb = color
    rPr = r._element.get_or_add_rPr()
    rf = rPr.find(qn("w:rFonts"))
    if rf is None:
        from docx.oxml import OxmlElement
        rf = OxmlElement("w:rFonts")
        rPr.append(rf)
    rf.set(qn("w:eastAsia"), "宋体")


def center(doc, text, size=10, bold=False, color=None, before=0, after=0):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(before)
    p.paragraph_format.space_after = Pt(after)
    run(p, text, size, bold, color)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bank", default=os.environ.get("ERROR_BANK_DIR", "."),
                    help="错题库根目录（含 index.json）")
    ap.add_argument("--by-topic")
    ap.add_argument("--by-exam")
    ap.add_argument("--ids", nargs="*")
    ap.add_argument("--grade")
    ap.add_argument("--title")
    ap.add_argument("--with-answers", action="store_true")
    ap.add_argument("--out", default="重组卷")
    a = ap.parse_args()
    global BASE
    BASE = os.path.abspath(a.bank)

    data = json.load(open(os.path.join(BASE, "index.json"), encoding="utf-8"))
    recs = data.get("items") or []
    sel = []
    if a.by_topic:
        sel = [r for r in recs if a.by_topic in (r.get("topic") or "")]
    elif a.by_exam:
        key = a.by_exam.replace(" ", "")
        for g in ("七年级", "八年级", "九年级"):
            key = key.replace(g, "")
        sel = [r for r in recs
               if key in (r.get("exam") or "").replace(" ", "").replace(r["grade"], "")
               or key in (r.get("exam") or "").replace(" ", "")]
    elif a.ids:
        want = {tuple(x.split(":", 1)) for x in a.ids}
        sel = [r for r in recs if (r["grade"], "Q" + str(r["no"])) in want
               or (r["grade"], str(r["no"])) in want]
    else:
        raise SystemExit("给 --by-topic / --by-exam / --ids 之一")
    if a.grade:
        sel = [r for r in sel if r["grade"] == a.grade]
    sel.sort(key=lambda r: ({"选择": 0, "填空": 1}.get(r["type"], 2), r["rate"]))
    if not sel:
        raise SystemExit("没有符合条件的题")

    doc = Document()
    sec = doc.sections[0]
    sec.top_margin = Cm(1.6)
    sec.bottom_margin = Cm(1.4)
    sec.left_margin = Cm(1.7)
    sec.right_margin = Cm(1.7)

    title = a.title or (f"{a.by_topic} · 错题重组卷" if a.by_topic else
                        (f"{a.by_exam} · 错题重做卷" if a.by_exam else "错题小卷"))
    center(doc, title, 18, True, NAVY, after=2)
    scope = "、".join(sorted({r["grade"] for r in sel}))
    center(doc, f"{scope}｜共 {len(sel)} 题｜组卷日期 {date.today().isoformat()}", 9, False, GRAY, after=4)
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run(p, "班级：__________　姓名：__________　得分：__________", 10)
    doc.add_paragraph()

    cur_type = None
    idx = 0
    for r in sel:
        if r["type"] != cur_type and r["type"] in ("选择", "填空", "解答"):
            cur_type = r["type"]
            head = {"选择": "一、选择题", "填空": "二、填空题", "解答": "三、解答题"}[cur_type]
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(8)
            run(p, head, 12, True, NAVY)
        idx += 1
        p = doc.add_paragraph()
        p.paragraph_format.space_before = Pt(4)
        run(p, f"{idx}. （原卷 {r['grade']} 第 {r['no']} 题，{r['full']:g} 分）", 9.5, False, GRAY)
        pic = doc.add_paragraph()
        pic.alignment = WD_ALIGN_PARAGRAPH.CENTER
        img = os.path.join(BASE, r["bank_file"])
        im = Image.open(img)
        w = 16.6
        h = w * im.height / im.width
        if h > 21:
            h = 21
            w = h * im.width / im.height
        pic.add_run().add_picture(img, width=Cm(w))
        if r["type"] == "解答":
            for _ in range(3):
                doc.add_paragraph("_" * 62)

    if a.with_answers:
        doc.add_page_break()
        center(doc, "参考答案", 16, True, NAVY, after=6)
        for g in sorted({r["grade"] for r in sel}):
            ans_dir = os.path.join(BASE, "答案")
            pages = sorted(f for f in os.listdir(ans_dir) if f.startswith(g) and f.endswith(".png"))
            for f in pages:
                pic = doc.add_paragraph()
                pic.alignment = WD_ALIGN_PARAGRAPH.CENTER
                pic.add_run().add_picture(os.path.join(ans_dir, f), width=Cm(16.6))

    out = a.out if a.out.lower().endswith(".docx") else a.out + ".docx"
    doc.save(out)
    print(f"✅ {out}（{len(sel)} 题）")
    for r in sel:
        print(f"   {r['grade']} 第{r['no']}题 {r['type']} {r['full']:g}分 {r['rate']}% {r['topic']}")


if __name__ == "__main__":
    main()
