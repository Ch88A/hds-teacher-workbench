# -*- coding: utf-8 -*-
"""按班级生成「学情错题库」：班级得分率 ≤ 阈值（默认 70%）的题。

用法：
    python build_class_bank.py --data scores-八年级.json --class 八年级8班 --bank 错题库 --thr 70
输出：
    <bank>/班级错题库/<班级>/index.json、题图/、错题册-<班级>.docx
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
from datetime import date

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor
from PIL import Image

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

NAVY = RGBColor(0x1F, 0x3B, 0x57)
GRAY = RGBColor(0x5B, 0x67, 0x70)
RED = RGBColor(0xB4, 0x23, 0x18)
BORDER = "D5DEE5"


def run(p, text, size=10, bold=False, color=None):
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
        rf = OxmlElement("w:rFonts")
        rPr.append(rf)
    rf.set(qn("w:eastAsia"), "宋体")


def center(doc, text, size=10, bold=False, color=None, after=0):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_after = Pt(after)
    run(p, text, size, bold, color)


def card_borders(table):
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{edge}")
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), "6")
        el.set(qn("w:color"), BORDER)
        borders.append(el)
    table._tbl.tblPr.append(borders)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True, help="scores-<年级>.json")
    ap.add_argument("--class", dest="klass", required=True)
    ap.add_argument("--bank", required=True, help="年级错题库根目录（含 index.json）")
    ap.add_argument("--thr", type=float, default=70.0)
    ap.add_argument("--out", help="输出目录，默认 <bank>/班级错题库/<班级>")
    a = ap.parse_args(argv)

    d = json.load(open(a.data, encoding="utf-8"))
    stu = [s for s in d["students"] if s.get("class") == a.klass and s.get("total") is not None]
    if not stu:
        print(f"班级 {a.klass} 没有成绩记录", file=sys.stderr)
        return 1
    grade = d.get("grade") or a.klass[:3]
    items = {str(it["no"]): it for it in d["items"]}
    rows = []
    for no, it in items.items():
        vals = [(s.get("scores") or {}).get(no) for s in stu]
        vals = [float(v) for v in vals if v is not None]
        if not vals:
            continue
        avg = sum(vals) / len(vals)
        rate = avg / float(it["full"]) * 100
        if rate <= a.thr:
            rows.append({"no": no, "type": it.get("type") or "", "full": float(it["full"]),
                         "topic": it.get("topic") or "", "avg": round(avg, 2), "rate": round(rate, 1),
                         "zero": sum(1 for v in vals if v <= 1e-9), "n": len(vals)})
    rows.sort(key=lambda r: ({"选择": 0, "填空": 1}.get(r["type"], 2), r["rate"]))

    bank_index = {}
    idx_path = os.path.join(a.bank, "index.json")
    if os.path.isfile(idx_path):
        for rec in json.load(open(idx_path, encoding="utf-8")).get("items", []):
            bank_index[(rec["grade"], str(rec["no"]))] = rec

    out = a.out or os.path.join(a.bank, "班级错题库", a.klass)
    img_dir = os.path.join(out, "题图")
    os.makedirs(img_dir, exist_ok=True)
    for r in rows:
        src = None
        rec = bank_index.get((grade, r["no"]))
        if rec and os.path.isfile(os.path.join(a.bank, rec["bank_file"])):
            src = os.path.join(a.bank, rec["bank_file"])
        else:
            alt = os.path.join(a.bank, "_crops_final", f"{grade}_Q{r['no']}.png")
            if os.path.isfile(alt):
                src = alt
        if src:
            dst = os.path.join(img_dir, f"{a.klass}-Q{r['no']}.png")
            shutil.copy2(src, dst)
            r["image"] = os.path.relpath(dst, out)
        else:
            r["image"] = ""

    os.makedirs(out, exist_ok=True)
    json.dump({"class": a.klass, "grade": grade, "threshold": a.thr,
               "built_at": date.today().isoformat(), "items": rows},
              open(os.path.join(out, "index.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=2)

    # 错题册
    doc = Document()
    sec = doc.sections[0]
    sec.top_margin = Cm(1.5)
    sec.bottom_margin = Cm(1.4)
    sec.left_margin = Cm(1.8)
    sec.right_margin = Cm(1.8)
    center(doc, f"{a.klass} 学情错题库", 20, True, NAVY, after=2)
    center(doc, f"{grade}｜班级得分率 ≤{a.thr:g}%｜共 {len(rows)} 题｜{date.today().isoformat()}", 9, False, GRAY, after=10)

    for r in rows:
        t = doc.add_table(rows=1, cols=1)
        t.alignment = WD_TABLE_ALIGNMENT.CENTER
        t.autofit = False
        t.columns[0].width = Cm(17.2)
        card_borders(t)
        cell = t.rows[0].cells[0]
        cell.width = Cm(17.2)
        p = cell.paragraphs[0]
        run(p, f"第 {r['no']} 题", 11, True, NAVY)
        run(p, f"　{r['type']}　{r['full']:g} 分", 9.5, False, GRAY)
        run(p, f"　　班级得分率 {r['rate']}%　{r['topic']}", 9.5, True, RED if r["rate"] < 50 else GRAY)
        p2 = cell.add_paragraph()
        p2.alignment = WD_ALIGN_PARAGRAPH.CENTER
        if r["image"]:
            img = os.path.join(out, r["image"])
            im = Image.open(img)
            w = 16.2
            h = w * im.height / im.width
            if h > 21:
                h = 21
                w = h * im.width / im.height
            p2.add_run().add_picture(img, width=Cm(w))
        else:
            run(p2, "（此题不在年级错题库中，题图待补）", 9.5, False, GRAY)
        p3 = cell.add_paragraph()
        run(p3, f"班均 {r['avg']:g}　零分 {r['zero']} 人　人数 {r['n']}", 8.5, False, GRAY)
        doc.add_paragraph().paragraph_format.space_after = Pt(0)

    book = os.path.join(out, f"错题册-{a.klass}.docx")
    doc.save(book)
    missing = sum(1 for r in rows if not r["image"])
    print(f"✅ {book}（{len(rows)} 题，缺图 {missing} 题）")
    for r in rows:
        print(f"   Q{r['no']} {r['type']} {r['full']:g}分 班率{r['rate']}% {r['topic']}{'' if r['image'] else ' [缺图]'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
