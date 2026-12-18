#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""两次考试对比：上次快照 × 本次成绩 -> 对比报告（Word + Excel）。

用法：
    python compare_report.py --prev history/xxx.json --cur data/scores-九年级.json --out 对比
    python compare_report.py --history history --grades 九年级 --cur data/scores-九年级.json --out 对比

对比口径：
    - 四率、均分、分数段：直接可比（同满分折算）；
    - 班级：按班名对齐，看均分/排名/及格率/低分率变化；
    - 板块（知识点）：按名称对齐，看人均失分变化（负值=进步）；
    - 题目：只有同卷（题数、分值一致）才逐题比，否则注明“不同卷，仅供参照”；
    - 学生：只统计进步/持平/退步人数，不列姓名与排名。
"""
from __future__ import annotations

import argparse
import json
import os
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

from docx import Document
from docx.enum.section import WD_ORIENT
from docx.shared import Cm, Pt
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

import snapshot as snap_mod

NAVY = (0x1F, 0x3B, 0x57)
INK = (0x24, 0x30, 0x3B)
GRAY = (0x5B, 0x67, 0x70)
RED = (0xB4, 0x23, 0x18)
AMBER = (0x92, 0x40, 0x0E)
GREEN = (0x16, 0x65, 0x34)

FULL_FALLBACK = 150.0


def _run(run, text, size=9, bold=False, color=None, east="宋体"):
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Pt
    run.text = str(text)
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.name = "Times New Roman"
    if color:
        from docx.shared import RGBColor
        run.font.color.rgb = RGBColor(*color)
    rpr = run._element.get_or_add_rPr()
    rf = rpr.find(qn("w:rFonts"))
    if rf is None:
        rf = OxmlElement("w:rFonts")
        rpr.append(rf)
    rf.set(qn("w:ascii"), "Times New Roman")
    rf.set(qn("w:hAnsi"), "Times New Roman")
    rf.set(qn("w:eastAsia"), east)


def cell(c, text, size=8.5, bold=False, color=None, align="center"):
    from docx.enum.table import WD_ALIGN_VERTICAL
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Pt
    c.text = ""
    p = c.paragraphs[0]
    p.alignment = {"center": WD_ALIGN_PARAGRAPH.CENTER, "left": WD_ALIGN_PARAGRAPH.LEFT,
                   "right": WD_ALIGN_PARAGRAPH.RIGHT}[align]
    p.paragraph_format.space_before = Pt(1)
    p.paragraph_format.space_after = Pt(1)
    _run(p.add_run(), text, size, bold, color)
    c.vertical_alignment = WD_ALIGN_VERTICAL.CENTER


def shade(c, fill):
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    tcPr = c._tc.get_or_add_tcPr()
    for old in tcPr.findall(qn("w:shd")):
        tcPr.remove(old)
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    tcPr.append(shd)


def para(doc, text="", size=9.5, bold=False, color=None, align=None, before=3, after=3):
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Pt
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(before)
    p.paragraph_format.space_after = Pt(after)
    p.paragraph_format.line_spacing = 1.3
    if align == "center":
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    if text:
        _run(p.add_run(), text, size, bold, color)
    return p


def h1(doc, text):
    p = para(doc, text, 13, True, NAVY, before=12, after=5)
    p.paragraph_format.keep_with_next = True
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    pPr = p._p.get_or_add_pPr()
    bdr = OxmlElement("w:pBdr")
    b = OxmlElement("w:bottom")
    b.set(qn("w:val"), "single")
    b.set(qn("w:sz"), "12")
    b.set(qn("w:space"), "2")
    b.set(qn("w:color"), "1F3B57")
    bdr.append(b)
    pPr.append(bdr)
    return p


def h2(doc, text):
    p = para(doc, text, 10.5, True, NAVY, before=8, after=3)
    p.paragraph_format.keep_with_next = True
    return p


def table(doc, headers, rows, widths, size=8.5, head_fill="007A8F"):
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Cm
    t = doc.add_table(rows=1, cols=len(headers))
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    tblPr = t._tbl.tblPr
    lay = OxmlElement("w:tblLayout")
    lay.set(qn("w:type"), "fixed")
    tblPr.append(lay)
    for i, (h, w) in enumerate(zip(headers, widths)):
        c = t.rows[0].cells[i]
        c.width = Cm(w)
        t.columns[i].width = Cm(w)
        shade(c, head_fill)
        cell(c, h, size, True, (0xFF, 0xFF, 0xFF))
    trPr = t.rows[0]._tr.get_or_add_trPr()
    th = OxmlElement("w:tblHeader")
    th.set(qn("w:val"), "true")
    trPr.append(th)
    for row in rows:
        cells = t.add_row().cells
        cs = OxmlElement("w:cantSplit")
        cs.set(qn("w:val"), "true")
        t.rows[-1]._tr.get_or_add_trPr().append(cs)
        for i, (v, w) in enumerate(zip(row, widths)):
            cells[i].width = Cm(w)
            cell(cells[i], v, size)
    return t


def load(p):
    with open(p, "r", encoding="utf-8-sig") as f:
        return json.load(f)


def cur_snapshot(scores_path):
    return snap_mod.brief(load(scores_path))


def delta(a, b, unit="分"):
    if a is None or b is None:
        return "—"
    return f"{b - a:+.1f}{unit}"


def pdelta(a, b):
    if a is None or b is None:
        return "—"
    return f"{b - a:+.1f}pt"


def compare(prev, cur):
    same_paper = (len(prev["items"]) == len(cur["items"]) and
                  all(abs(float(p["full"]) - float(c["full"])) < 1e-6
                      for p, c in zip(prev["items"], cur["items"])))
    out = {
        "prev": prev["exam"], "cur": cur["exam"], "same_paper": same_paper,
        "overall": {
            "n": (prev["n"], cur["n"]),
            "avg": (prev["avg"], cur["avg"]),
            "pass": (prev["pass_rate"], cur["pass_rate"]),
            "good": (prev["good_rate"], cur["good_rate"]),
            "low": (prev["low_rate"], cur["low_rate"]),
            "max": (prev["max"], cur["max"]), "min": (prev["min"], cur["min"]),
        },
        "tens": [(i, prev["tens"][i], cur["tens"][i]) for i in range(15)],
    }

    # 班级
    pc = {c["class"]: c for c in prev["classes"]}
    rows = []
    for c in cur["classes"]:
        p = pc.get(c["class"])
        rows.append({
            "class": c["class"], "teacher": c.get("teacher") or (p or {}).get("teacher", ""),
            "n_prev": (p or {}).get("n"), "n": c["n"],
            "avg_prev": (p or {}).get("avg"), "avg": c["avg"],
            "d_avg": round(c["avg"] - p["avg"], 1) if p and p.get("avg") is not None else None,
            "rank_prev": (p or {}).get("rank"), "rank": c["rank"],
            "d_rank": (p["rank"] - c["rank"]) if p and p.get("rank") else None,
            "pass_prev": (p or {}).get("pass_rate"), "pass": c["pass_rate"],
            "d_pass": round(c["pass_rate"] - p["pass_rate"], 1) if p and p.get("pass_rate") is not None else None,
            "low_prev": (p or {}).get("low_rate"), "low": c["low_rate"],
            "d_low": round(c["low_rate"] - p["low_rate"], 1) if p and p.get("low_rate") is not None else None,
        })
    out["classes"] = rows

    # 板块
    pt = {t["topic"]: t for t in prev["topics"]}
    trows = []
    for t in cur["topics"]:
        p = pt.get(t["topic"])
        trows.append({"topic": t["topic"], "per_prev": (p or {}).get("per"), "per": t["per"],
                      "d_per": round(t["per"] - p["per"], 1) if p and p.get("per") is not None else None,
                      "rate_prev": (p or {}).get("rate"), "rate": t["rate"],
                      "d_rate": round((t["rate"] - p["rate"]) * 100, 1)
                      if p and p.get("rate") is not None and t.get("rate") is not None else None})
    trows.sort(key=lambda x: (x["d_per"] is None, x["d_per"] or 0))
    out["topics"] = trows

    # 题目（仅同卷）
    if same_paper:
        prows = []
        for p, c in zip(prev["items"], cur["items"]):
            prows.append({"no": c["no"], "topic": c.get("topic") or "",
                          "rate_prev": p.get("rate"), "rate": c.get("rate"),
                          "d_rate": round((c["rate"] - p["rate"]) * 100, 1)
                          if p.get("rate") is not None and c.get("rate") is not None else None})
        prows.sort(key=lambda x: (x["d_rate"] is None, x["d_rate"] or 0))
        out["items"] = prows
    else:
        out["items"] = []

    # 学生进退（只统计人数）
    ps, cs = prev.get("students_total") or {}, cur.get("students_total") or {}
    common = set(ps) & set(cs)
    up = sum(1 for k in common if cs[k] - ps[k] > 0.5)
    down = sum(1 for k in common if cs[k] - ps[k] < -0.5)
    flat = len(common) - up - down
    out["students"] = {"common": len(common), "up": up, "down": down, "flat": flat}
    return out


def build_docx(cmp, out):
    doc = Document()
    sec = doc.sections[0]
    sec.orientation = WD_ORIENT.LANDSCAPE
    w, h = sec.page_width, sec.page_height
    if w < h:
        sec.page_width, sec.page_height = h, w
    sec.top_margin = Cm(1.4)
    sec.bottom_margin = Cm(1.2)
    sec.left_margin = Cm(1.5)
    sec.right_margin = Cm(1.5)

    pname = cmp["prev"].get("name") or "上次考试"
    cname = cmp["cur"].get("name") or "本次考试"
    para(doc, f"{cname} × {pname}", 17, True, NAVY, "center", before=0, after=2)
    para(doc, "两次考试对比分析（只看班级/板块/题目，不列学生姓名与排名）", 9.5, False, GRAY, "center", after=2)
    kind = "同卷（可逐题对比）" if cmp["same_paper"] else "不同卷（四率与板块可比，题目仅作参照）"
    para(doc, f"对比口径：{kind}｜上次 {cmp['prev'].get('date') or '—'}｜本次 {cmp['cur'].get('date') or '—'}",
         8.5, False, GRAY, "center", after=8)

    h1(doc, "一、总体变化")
    o = cmp["overall"]
    rows = [
        ["参考人数", o["n"][0], o["n"][1], f"{o['n'][1] - o['n'][0]:+d}"],
        ["均分", o["avg"][0], o["avg"][1], delta(*o["avg"])],
        ["及格率", f"{o['pass'][0]}%", f"{o['pass'][1]}%", pdelta(*o["pass"])],
        ["优秀率", f"{o['good'][0]}%", f"{o['good'][1]}%", pdelta(*o["good"])],
        ["低分率", f"{o['low'][0]}%", f"{o['low'][1]}%", pdelta(*o["low"])],
        ["最高分", o["max"][0], o["max"][1], delta(*o["max"])],
        ["最低分", o["min"][0], o["min"][1], delta(*o["min"])],
    ]
    table(doc, ["指标", "上次", "本次", "变化"], rows, [6.0, 6.0, 6.0, 6.0])
    avg_d = o["avg"][1] - o["avg"][0]
    pass_d = o["pass"][1] - o["pass"][0]
    low_d = o["low"][1] - o["low"][0]
    para(doc, f"均分{'上升' if avg_d >= 0 else '下降'} {abs(avg_d):.1f} 分，"
              f"及格率{'上升' if pass_d >= 0 else '下降'} {abs(pass_d):.1f} 个百分点，"
              f"低分率{'上升' if low_d >= 0 else '下降'} {abs(low_d):.1f} 个百分点。"
              + (" 四率同向变好，说明整体在进步。" if avg_d > 0 and pass_d > 0 and low_d < 0 else ""),
         9, False, GRAY)

    h1(doc, "二、分数段迁移")
    labels = [f"{i * 10}–{i * 10 + 10}" for i in range(15)]
    rows = [[labels[idx], a, b, f"{b - a:+d}"] for idx, a, b in cmp["tens"]]
    table(doc, ["分数段", "上次人数", "本次人数", "变化"], rows, [5.0, 4.5, 4.5, 4.0], size=8)

    h1(doc, "三、班级变化")
    rows = []
    for c in cmp["classes"]:
        rows.append([c["class"], c["teacher"], c["n_prev"] or "—", c["n"], c["avg_prev"] or "—", c["avg"],
                     delta(c["avg_prev"], c["avg"]), c["rank_prev"] or "—", c["rank"],
                     f"{c['d_rank']:+d}" if c["d_rank"] is not None else "—",
                     pdelta(c["pass_prev"], c["pass"]), pdelta(c["low_prev"], c["low"])])
    table(doc, ["班级", "教师", "上次人数", "本次人数", "上次均分", "本次均分", "均分变化",
                "上次排名", "本次排名", "排名变化", "及格率变化", "低分率变化"], rows,
          [2.6, 2.0, 1.7, 1.7, 1.8, 1.8, 1.8, 1.6, 1.6, 1.7, 1.9, 1.9], size=8)
    best = min((c for c in cmp["classes"] if c["d_avg"] is not None), key=lambda x: x["d_avg"], default=None)
    worst = max((c for c in cmp["classes"] if c["d_avg"] is not None), key=lambda x: x["d_avg"], default=None)
    if best and worst:
        best_txt = (f"进步最大：{best['class']}（{best['d_avg']:+.1f} 分）" if best["d_avg"] > 0
                    else f"退步最小：{best['class']}（{best['d_avg']:+.1f} 分）")
        worst_txt = (f"进步最小：{worst['class']}（{worst['d_avg']:+.1f} 分）" if worst["d_avg"] > 0
                     else f"退步最大：{worst['class']}（{worst['d_avg']:+.1f} 分）")
        para(doc, f"{best_txt}；{worst_txt}。排名变化以正数为进步（上次第 3 → 本次第 1 记 +2）。", 9, False, GRAY)

    h1(doc, "四、板块变化（知识点人均失分）")
    rows = [[t["topic"], t["per_prev"] if t["per_prev"] is not None else "—", t["per"],
             (f"{t['d_per']:+.1f}" if t["d_per"] is not None else "—"),
             f"{round((t['rate_prev'] or 0) * 100, 1)}%" if t["rate_prev"] is not None else "—",
             f"{round((t['rate'] or 0) * 100, 1)}%" if t["rate"] is not None else "—",
             (f"{t['d_rate']:+.1f}pt" if t["d_rate"] is not None else "—")]
            for t in cmp["topics"]]
    table(doc, ["知识点板块", "上次人均失", "本次人均失", "变化（负=进步）", "上次得分率", "本次得分率", "得分率变化"],
          rows, [6.4, 3.0, 3.0, 3.4, 3.0, 3.0, 3.2])
    improved = [t for t in cmp["topics"] if t["d_per"] is not None and t["d_per"] < 0][:2]
    worsened = [t for t in cmp["topics"] if t["d_per"] is not None and t["d_per"] > 0][:2]
    if improved:
        para(doc, "进步板块：" + "；".join(f"{t['topic']}（人均少失 {abs(t['d_per'])} 分）" for t in improved),
             9, False, GREEN)
    if worsened:
        para(doc, "退步板块：" + "；".join(f"{t['topic']}（人均多失 {t['d_per']} 分）" for t in worsened),
             9, False, RED)

    if cmp["items"]:
        h1(doc, "五、逐题得分率变化（同卷）")
        rows = [[x["no"], x["topic"], f"{round((x['rate_prev'] or 0) * 100, 1)}%",
                 f"{round((x['rate'] or 0) * 100, 1)}%",
                 f"{x['d_rate']:+.1f}pt" if x["d_rate"] is not None else "—"] for x in cmp["items"]]
        table(doc, ["题号", "知识点", "上次得分率", "本次得分率", "变化"], rows,
              [2.0, 9.0, 4.0, 4.0, 3.5], size=8)

    h1(doc, ("六、" if cmp["items"] else "五、") + "学生进退（只统计人数）")
    st = cmp["students"]
    para(doc, f"两次都在的 {st['common']} 人中：进步 {st['up']} 人、持平 {st['flat']} 人、退步 {st['down']} 人"
              f"（按总分变化 ±0.5 分判定）。名单与个别谈话由任课教师线下掌握。", 9)
    if st["common"]:
        para(doc, f"进步面 {round(st['up'] * 100 / st['common'], 1)}%，退步面 {round(st['down'] * 100 / st['common'], 1)}%。",
             9, False, GRAY)

    h1(doc, "说明")
    for n in [
        "1. 对比只在同科目、同年级内进行；不同卷时题目对比不展示，板块按名称对齐。",
        "2. 四率按 150 分制（及格 90、优秀 120、低分 60）；满分不同的卷子已按比例折算。",
        "3. 学生进退只给人数，不含姓名、分数与排名。",
        "4. 上次数据来自 history/ 下的快照，由 snapshot.py 生成。",
    ]:
        para(doc, n, 8.5, False, GRAY, after=1)

    doc.save(out)
    return out


def build_xlsx(cmp, out):
    wb = Workbook()
    wb.remove(wb.active)
    thin = Side(style="thin", color="BFBFBF")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    head = PatternFill("solid", start_color="1F3B57")
    hf = Font(color="FFFFFF", bold=True, size=10)

    def sh(title, headers, rows, widths):
        ws = wb.create_sheet(title)
        ws.append(headers)
        for i in range(1, len(headers) + 1):
            c = ws.cell(row=1, column=i)
            c.fill, c.font, c.border = head, hf, border
            c.alignment = Alignment(horizontal="center", vertical="center")
        for r in rows:
            ws.append(r)
            for i in range(1, len(headers) + 1):
                ws.cell(row=ws.max_row, column=i).border = border
        for i, wd in enumerate(widths, 1):
            ws.column_dimensions[get_column_letter(i)].width = wd

    o = cmp["overall"]
    sh("总体", ["指标", "上次", "本次", "变化"],
       [["参考人数", o["n"][0], o["n"][1], o["n"][1] - o["n"][0]],
        ["均分", o["avg"][0], o["avg"][1], round(o["avg"][1] - o["avg"][0], 1)],
        ["及格率", o["pass"][0], o["pass"][1], round(o["pass"][1] - o["pass"][0], 1)],
        ["优秀率", o["good"][0], o["good"][1], round(o["good"][1] - o["good"][0], 1)],
        ["低分率", o["low"][0], o["low"][1], round(o["low"][1] - o["low"][0], 1)]],
       [14, 10, 10, 10])
    sh("班级", ["班级", "教师", "上次均分", "本次均分", "均分变化", "上次排名", "本次排名", "排名变化",
                "及格率变化", "低分率变化"],
       [[c["class"], c["teacher"], c["avg_prev"], c["avg"], c["d_avg"], c["rank_prev"], c["rank"],
         c["d_rank"], c["d_pass"], c["d_low"]] for c in cmp["classes"]],
       [12, 10, 10, 10, 10, 10, 10, 10, 12, 12])
    sh("板块", ["知识点", "上次人均失", "本次人均失", "变化", "上次得分率", "本次得分率", "得分率变化"],
       [[t["topic"], t["per_prev"], t["per"], t["d_per"], t["rate_prev"], t["rate"], t["d_rate"]]
        for t in cmp["topics"]], [24, 12, 12, 10, 12, 12, 12])
    if cmp["items"]:
        sh("逐题", ["题号", "知识点", "上次得分率", "本次得分率", "变化"],
           [[x["no"], x["topic"], x["rate_prev"], x["rate"], x["d_rate"]] for x in cmp["items"]],
           [8, 24, 12, 12, 10])
    sh("分数段", ["分数段", "上次", "本次", "变化"],
       [[f"{i * 10}-{i * 10 + 10}", cmp["tens"][i][1], cmp["tens"][i][2],
         cmp["tens"][i][2] - cmp["tens"][i][1]] for i in range(15)], [12, 10, 10, 10])
    wb.save(out)
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description="两次考试对比报告")
    ap.add_argument("--prev", help="上次快照 JSON")
    ap.add_argument("--history", help="历史目录（配合 --grades 自动找上一次）")
    ap.add_argument("--grades", nargs="*", help="年级过滤")
    ap.add_argument("--cur", required=True, help="本次 scores JSON")
    ap.add_argument("--out", required=True, help="输出文件名前缀（不含扩展名）")
    ap.add_argument("--docx-only", action="store_true")
    a = ap.parse_args(argv)

    if a.prev:
        prev = load(a.prev)
    elif a.history:
        hit = snap_mod.find(a.history, None, a.grades)
        if not hit:
            raise SystemExit("history 里没有可对比的上一次")
        prev = hit["snapshot"]
    else:
        raise SystemExit("需要 --prev 或 --history")

    cur = cur_snapshot(a.cur)
    cmp = compare(prev, cur)
    docx_out = a.out + ".docx"
    xlsx_out = a.out + ".xlsx"
    build_docx(cmp, docx_out)
    if not a.docx_only:
        build_xlsx(cmp, xlsx_out)
    print(f"✅ {docx_out}")
    if not a.docx_only:
        print(f"✅ {xlsx_out}")
    print(f"   上次：{cmp['prev'].get('name')}｜本次：{cmp['cur'].get('name')}｜"
          f"{'同卷' if cmp['same_paper'] else '不同卷'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
