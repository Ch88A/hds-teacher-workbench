#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""诊断 JSON -> Word 报告 + Excel 工作簿（含分数段配色与练习下载链接）。

用法：
    python build_report.py --diag diagnosis.json --out-docx 诊断报告.docx \
        --out-xlsx 诊断数据.xlsx --practice-manifest practice/manifest.json
    python build_report.py --diag diagnosis.json --only docx
"""
from __future__ import annotations

import argparse
import json
import os
import tempfile
import re
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
from datetime import datetime
from pathlib import Path

import color_bands as cb

def band_label_scaled(b, full):
    q = float(full or 150) / 150.0
    fmt = lambda v: f"{round(v * q, 1):g}"
    lo, hi = b.get('lo'), b.get('hi')
    if lo is not None and hi is not None:
        return fmt(lo) + '–' + fmt(hi - 0.1)
    if lo is not None:
        return '≥' + fmt(lo)
    if hi is not None:
        return '<' + fmt(hi)
    return str(b.get('label') or '')

try:
    from docx import Document
    from docx.enum.section import WD_ORIENT
    from docx.enum.table import WD_ALIGN_VERTICAL, WD_TABLE_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.opc.constants import RELATIONSHIP_TYPE as RT
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt, RGBColor
except ImportError:
    raise SystemExit("缺少 python-docx")

BODY = "宋体"
HEAD = "黑体"
ASCII = "Times New Roman"
DARK = RGBColor(0x1F, 0x3B, 0x57)
GRAY = RGBColor(0x59, 0x59, 0x59)
LINK = RGBColor(0x05, 0x63, 0xC1)


# ---------------------------------------------------------------- docx 基础工具

LINK_BASE = os.getcwd()


def set_link_base(path):
    """以「报告所在目录」为基准算相对路径。"""
    global LINK_BASE
    LINK_BASE = os.path.dirname(os.path.abspath(path)) or os.getcwd()


def link_target(path):
    """优先相对路径；不在同一棵树才退回绝对路径。

    不用 file:/// —— WPS 对带中文/百分号编码的 file URI 支持很差，
    会报「无法打开指定的文件」。
    """
    p = os.path.abspath(path)
    try:
        rel = os.path.relpath(p, LINK_BASE)
    except ValueError:          # 跨盘符
        return p
    if rel.startswith(".."):
        return p
    return rel.replace(os.sep, "/")


def set_run(run, text, east=BODY, size=9, bold=False, color=None, underline=False):
    run.text = str(text)
    run.font.name = ASCII
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.underline = underline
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


def shade(cell, hexfill):
    tcPr = cell._tc.get_or_add_tcPr()
    for old in tcPr.findall(qn("w:shd")):
        tcPr.remove(old)
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hexfill)
    tcPr.append(shd)


def cell_text(cell, text, size=9, bold=False, color=None, align="left", east=BODY):
    cell.text = ""
    p = cell.paragraphs[0]
    p.paragraph_format.space_before = Pt(1)
    p.paragraph_format.space_after = Pt(1)
    p.paragraph_format.line_spacing = 1.05
    p.alignment = {"left": WD_ALIGN_PARAGRAPH.LEFT, "center": WD_ALIGN_PARAGRAPH.CENTER,
                   "right": WD_ALIGN_PARAGRAPH.RIGHT}[align]
    r = p.add_run()
    set_run(r, text, east=east, size=size, bold=bold, color=color)
    cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER


def cell_hyperlink(cell, uri, text, size=9):
    cell.text = ""
    p = cell.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(1)
    p.paragraph_format.space_after = Pt(1)
    cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
    part = cell.part
    r_id = part.relate_to(uri, RT.HYPERLINK, is_external=True)
    h = OxmlElement("w:hyperlink")
    h.set(qn("r:id"), r_id)
    r = OxmlElement("w:r")
    rPr = OxmlElement("w:rPr")
    rf = OxmlElement("w:rFonts")
    rf.set(qn("w:ascii"), ASCII)
    rf.set(qn("w:hAnsi"), ASCII)
    rf.set(qn("w:eastAsia"), BODY)
    rPr.append(rf)
    col = OxmlElement("w:color")
    col.set(qn("w:val"), "0563C1")
    rPr.append(col)
    u = OxmlElement("w:u")
    u.set(qn("w:val"), "single")
    rPr.append(u)
    sz = OxmlElement("w:sz")
    sz.set(qn("w:val"), str(int(size * 2)))
    rPr.append(sz)
    r.append(rPr)
    t = OxmlElement("w:t")
    t.set(qn("xml:space"), "preserve")
    t.text = str(text)
    r.append(t)
    h.append(r)
    p._p.append(h)


def repeat_header(row):
    trPr = row._tr.get_or_add_trPr()
    el = OxmlElement("w:tblHeader")
    el.set(qn("w:val"), "true")
    trPr.append(el)


def no_split(row):
    """整行不跨页断开。"""
    trPr = row._tr.get_or_add_trPr()
    el = OxmlElement("w:cantSplit")
    el.set(qn("w:val"), "true")
    trPr.append(el)


def no_split(row):
    """禁止行跨页拆分：否则会出现半行残字 + 底色丢失。"""
    trPr = row._tr.get_or_add_trPr()
    el = OxmlElement("w:cantSplit")
    el.set(qn("w:val"), "true")
    trPr.append(el)


def add_page_field(paragraph, size=8):
    run = paragraph.add_run()
    set_run(run, "", size=size, color=GRAY)
    f1 = OxmlElement("w:fldChar")
    f1.set(qn("w:fldCharType"), "begin")
    it = OxmlElement("w:instrText")
    it.set(qn("xml:space"), "preserve")
    it.text = " PAGE "
    f2 = OxmlElement("w:fldChar")
    f2.set(qn("w:fldCharType"), "end")
    run._r.append(f1)
    run._r.append(it)
    run._r.append(f2)


def fix_table_layout(table, widths=None):
    tblPr = table._tbl.tblPr
    layout = OxmlElement("w:tblLayout")
    layout.set(qn("w:type"), "fixed")
    tblPr.append(layout)
    if widths:
        # 1 cm ≈ 567 twips：钉死总宽，否则含超链接的窄列会被内容撑开
        for old in tblPr.findall(qn("w:tblW")):
            tblPr.remove(old)
        tw = OxmlElement("w:tblW")
        tw.set(qn("w:w"), str(int(sum(widths) * 567)))
        tw.set(qn("w:type"), "dxa")
        tblPr.append(tw)


def make_table(doc, headers, widths, n_rows, header_fill="1F3B57", size=9):
    """建表并逐行 yield 单元格列表，调用方按需填内容。"""
    t = doc.add_table(rows=1, cols=len(headers))
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    fix_table_layout(t)
    hdr = t.rows[0]
    repeat_header(hdr)
    no_split(hdr)
    for i, (h, w) in enumerate(zip(headers, widths)):
        c = hdr.cells[i]
        c.width = Cm(w)
        t.columns[i].width = Cm(w)
        shade(c, header_fill)
        cell_text(c, h, size=size, bold=True, color=RGBColor(0xFF, 0xFF, 0xFF), align="center")
    for _ in range(int(n_rows)):
        cells = t.add_row().cells
        no_split(t.rows[-1])
        for i, w in enumerate(widths):
            cells[i].width = Cm(w)
        yield cells


def add_doc_link(doc, uri, text, size=9):
    """段落级超链接（用于「班级共性卷」这类单独一条的下载入口）。"""
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    part = p.part
    r_id = part.relate_to(uri, RT.HYPERLINK, is_external=True)
    h = OxmlElement("w:hyperlink")
    h.set(qn("r:id"), r_id)
    r = OxmlElement("w:r")
    rPr = OxmlElement("w:rPr")
    rf = OxmlElement("w:rFonts")
    rf.set(qn("w:ascii"), ASCII)
    rf.set(qn("w:hAnsi"), ASCII)
    rf.set(qn("w:eastAsia"), BODY)
    rPr.append(rf)
    col = OxmlElement("w:color")
    col.set(qn("w:val"), "0563C1")
    rPr.append(col)
    u = OxmlElement("w:u")
    u.set(qn("w:val"), "single")
    rPr.append(u)
    sz = OxmlElement("w:sz")
    sz.set(qn("w:val"), str(int(size * 2)))
    rPr.append(sz)
    r.append(rPr)
    t = OxmlElement("w:t")
    t.set(qn("xml:space"), "preserve")
    t.text = str(text)
    r.append(t)
    h.append(r)
    p._p.append(h)
    return p


def para(doc, text="", east=BODY, size=10, bold=False, color=None, align=None,
         before=4, after=4, line=1.3):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(before)
    p.paragraph_format.space_after = Pt(after)
    p.paragraph_format.line_spacing = line
    if align == "center":
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    elif align == "right":
        p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    if text:
        r = p.add_run()
        set_run(r, text, east=east, size=size, bold=bold, color=color)
    return p


def h1(doc, text):
    p = para(doc, text, HEAD, 13, True, DARK, before=14, after=6)
    p.paragraph_format.keep_with_next = True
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


def short(text, n):
    s = str(text or "").replace("\n", " ").strip()
    return s if len(s) <= n else s[: n - 1] + "…"


# ---------------------------------------------------------------- Word

def save_with_fallback(save_fn, path):
    """保存；若文件被 Word/Excel 占用，依次尝试 -新版1/-新版2… 直到能写进去。"""
    try:
        save_fn(path)
        return path
    except PermissionError:
        base, ext = os.path.splitext(path)
        for i in range(1, 10):
            alt = f"{base}-新版{i}{ext}"
            try:
                save_fn(alt)
                print(f"⚠ {os.path.basename(path)} 正被占用，已另存为 {os.path.basename(alt)}")
                return alt
            except PermissionError:
                continue
        raise


def add_english_expert_docx(doc, expert):
    """英语学科专家页：板块得分 → 高频考点 → 四周行动 → 分层提升（只对英语专家 JSON 生效，数学等原有报告不变）。"""
    if not expert:
        return
    ex = expert.get('exam') or {}
    _esubj = str(expert.get('subject') or '英语').strip() or '英语'
    h1(doc, f"八、{_esubj}学科专家提分建议")
    for line in (expert.get('overview') or []):
        para(doc, "· " + str(line), BODY, 9.4, False, DARK, after=3)
    para(doc, "（一）题型板块得分与失分", HEAD, 10.5, True, DARK, before=8, after=3)
    secs = expert.get('sections') or []
    heads = ["板块", "题号", "满分", "班均", "得分率", "零分人数", "合计失分", "诊断与优先级"]
    gen = make_table(doc, heads, [2.8, 2.2, 1.3, 1.4, 1.7, 1.8, 1.8, 9.0], len(secs))
    for s in secs:
        row = next(gen)
        cell_text(row[0], s.get('label') or '', bold=True)
        cell_text(row[1], str(s.get('range') or ''), align="center")
        cell_text(row[2], f"{s.get('full'):g}", align="center")
        cell_text(row[3], f"{s.get('avg'):g}", align="center")
        rate = s.get('rate')
        cell_text(row[4], f"{rate}%" if rate is not None else '—', bold=True, align="center",
                  color=RGBColor(0x9C, 0x00, 0x06) if rate is not None and rate < 60 else (RGBColor(0x7F, 0x60, 0x00) if rate is not None and rate < 78 else RGBColor(0x1E, 0x6B, 0x33)))
        cell_text(row[5], str(s.get('zero', 0)), align="center")
        cell_text(row[6], f"{s.get('lost', 0):g}", align="center")
        cell_text(row[7], f"{s.get('status') or ''}｜{s.get('priority') or ''}优先级：" + '、'.join(x.get('no', '') for x in (s.get('weak_items') or [])[:3]))
    para(doc, "说明：失分合计 =（板块满分 − 班均分）× 参考人数；优先级综合得分率与失分总量；「重点题」为得分率低于 82% 的题号。", BODY, 8.2, False, GRAY, before=4, after=2)
    para(doc, "（二）高频考点 × 本班证据 × 专项训练", HEAD, 10.5, True, DARK, before=8, after=3)
    hf = expert.get('high_freq_points') or []
    gen = make_table(doc, ["板块", "高频考点", "本班证据", "专项训练"], [2.6, 8.0, 5.6, 9.6], len(hf))
    for x in hf:
        row = next(gen)
        cell_text(row[0], x.get('section') or '', bold=True)
        cell_text(row[1], x.get('point') or '')
        cell_text(row[2], x.get('evidence') or '', color=GRAY)
        cell_text(row[3], x.get('train') or '')
    para(doc, "（三）四周提分行动（按本班最失分板块先讲）", HEAD, 10.5, True, DARK, before=8, after=3)
    gen = make_table(doc, ["周次", "主攻", "课堂 / 作业动作", "可检测目标"], [2.0, 4.6, 13.0, 6.2], len(expert.get('teaching_plan') or []))
    for x in (expert.get('teaching_plan') or []):
        row = next(gen)
        cell_text(row[0], x.get('week') or '', bold=True)
        cell_text(row[1], x.get('focus') or '', bold=True)
        cell_text(row[2], x.get('actions') or '')
        cell_text(row[3], x.get('check') or '', color=RGBColor(0x1E, 0x6B, 0x33))
    para(doc, "（四）分层提升建议", HEAD, 10.5, True, DARK, before=8, after=3)
    tiers = expert.get('tiers') or []
    gen = make_table(doc, ["层次", "人数", "学生名单", "提分重点与行动"], [2.0, 1.2, 11.0, 11.6], len(tiers))
    for x in tiers:
        row = next(gen)
        cell_text(row[0], x.get('tier') or '', bold=True)
        cell_text(row[1], str(x.get('count', 0)), align="center")
        nm = x.get('names') or []
        cell_text(row[2], '、'.join(nm[:30]) + (' 等' if len(nm) > 30 else ''), size=8.2)
        cell_text(row[3], (x.get('focus') or '') + '：' + (x.get('action') or ''), size=8.2)
    vc = expert.get('vocab_high_freq') or []
    if vc:
        para(doc, "（五）原卷高频复现词（可用于课前 5 分钟听写/词形转换）", HEAD, 10.5, True, DARK, before=8, after=3)
        para(doc, '；'.join(f"{x.get('word')}（{x.get('count')}次）" for x in vc), BODY, 9.4, False, DARK, after=3)
    wp = expert.get('writing_prompt') or ''
    if wp:
        para(doc, "书面表达原题（审题用）：" + wp, BODY, 8.8, False, GRAY, before=4, after=2)
    ak = expert.get('answer_key') or []
    if expert.get('answer_used') and (ak or expert.get('answer_excerpt')):
        para(doc, "（六）参考答案要点（来自上传答案文件，用于原卷订正与讲评）", HEAD, 10.5, True, DARK, before=8, after=3)
        if ak:
            for x in ak[:30]:
                para(doc, '第' + str(x.get('no')) + '题：' + str(x.get('answer') or '')[:320], BODY, 8.8, False, DARK, after=2)
            if len(ak) > 30:
                para(doc, '（其余 ' + str(len(ak) - 30) + ' 题答案见 answer_text.txt）', BODY, 8.4, False, GRAY, after=2)
        else:
            para(doc, str(expert.get('answer_excerpt') or '')[:1200], BODY, 8.8, False, DARK, after=2)


def add_english_expert_xlsx(wb, expert, head_fill, head_font, border, wrap, full=120):
    if not expert:
        return
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter
    _esubj = str(expert.get('subject') or '英语').strip() or '英语'
    def sheet(title, headers, rows, widths):
        ws = wb.create_sheet(title)
        ws.append(headers)
        for i in range(1, len(headers) + 1):
            c = ws.cell(row=1, column=i)
            c.fill, c.font, c.border = head_fill, head_font, border
            c.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
        for r in rows:
            ws.append(r)
            for i in range(1, len(headers) + 1):
                ws.cell(row=ws.max_row, column=i).border = border
                ws.cell(row=ws.max_row, column=i).alignment = wrap
        for i, w in enumerate(widths, 1):
            ws.column_dimensions[get_column_letter(i)].width = w
        ws.freeze_panes = 'A2'
        return ws
    rows = []
    for s in (expert.get('sections') or []):
        rows.append([s.get('label'), s.get('range'), s.get('full'), s.get('avg'), s.get('rate'), s.get('zero'), s.get('lost'), s.get('priority'), s.get('status'), s.get('train'), '、'.join(x.get('no', '') for x in (s.get('weak_items') or []))])
    sheet(f'{_esubj}板块得分', ['板块', '题号', '满分', '班均', '得分率%', '零分人数', '合计失分', '优先级', '诊断', '专项训练', '重点题号'], rows, [14, 12, 8, 8, 10, 10, 10, 8, 14, 56, 28])
    rows = []
    for x in (expert.get('high_freq_points') or []):
        rows.append([x.get('section'), x.get('point'), x.get('evidence'), x.get('train')])
    sheet(f'{_esubj}高频考点', ['板块', '高频考点', '本班证据', '专项训练'], rows, [14, 40, 40, 56])
    rows = []
    for x in (expert.get('tiers') or []):
        rows.append([x.get('tier'), x.get('count'), '、'.join(x.get('names') or []), x.get('focus'), x.get('action')])
    sheet(f'{_esubj}分层提升', ['层次', '人数', '学生名单', '提分重点', '行动'], rows, [12, 8, 64, 28, 56])
    rows = []
    for x in (expert.get('student_actions') or []):
        wsx = '；'.join(f"{w.get('section')} {w.get('rate')}%" for w in (x.get('weak_sections') or []))
        rows.append([x.get('name'), x.get('total'), wsx, '、'.join(x.get('weak_topics') or []), x.get('next_step')])
    sheet(f'{_esubj}学生提升', ['姓名', '总分', '薄弱板块（得分率）', '主要失分题', '下一步'], rows, [12, 8, 42, 28, 56])
    rows = []
    for x in (expert.get('teaching_plan') or []):
        rows.append([x.get('week'), x.get('focus'), x.get('actions'), x.get('check')])
    sheet(f'{_esubj}四周行动', ['周次', '主攻', '课堂/作业动作', '可检测目标'], rows, [12, 28, 68, 44])
    if expert.get('vocab_high_freq'):
        sheet(f'{_esubj}高频词', ['单词', '原卷出现次数'], [[x.get('word'), x.get('count')] for x in expert.get('vocab_high_freq')], [16, 16])
    if expert.get('answer_used') and (expert.get('answer_key') or expert.get('answer_excerpt')):
        arows = [[x.get('no'), x.get('answer')] for x in (expert.get('answer_key') or [])]
        if not arows:
            arows = [['摘要', expert.get('answer_excerpt')]]
        sheet(f'{_esubj}参考答案', ['题号', '参考答案'], arows, [12, 100])


def add_answer_preview_docx(doc, d, answer_dir):
    """Word 附录：把已匹配的答题卡缩略图按 3 列嵌入报告正文，避免只有 Excel 有图。"""
    if not answer_dir or not os.path.isdir(answer_dir):
        return 0
    try:
        from PIL import Image as _PIL
    except Exception:
        return 0
    index = {}
    for dname in os.listdir(answer_dir):
        m = re.match(r"^(\d+)_(.+)$", dname)
        p = os.path.join(answer_dir, dname, "p01.jpg")
        if m and os.path.isfile(p):
            index[m.group(1)] = p
            index.setdefault("name:" + m.group(2), p)
    rows = []
    for st in (d.get("students") or []):
        if st.get("absent"):
            continue
        p = index.get(str(st.get("id"))) or index.get("name:" + str(st.get("name")))
        if p:
            rows.append((st, p))
    if not rows:
        return 0
    doc.add_page_break()
    h1(doc, "附：答题卡影像（批改后缩略图）")
    para(doc, "共嵌入 " + str(len(rows)) + " 张已匹配的答题卡缩略图；原始大图可在 Excel 的「答题卡」页点击「查看原图」。", BODY, 9, False, GRAY, None, 4)
    table = doc.add_table(rows=0, cols=3)
    for j in range(0, len(rows), 3):
        cells = table.add_row().cells
        for k in range(3):
            if j + k >= len(rows):
                continue
            st, p = rows[j + k]
            cp = cells[k].paragraphs[0]
            cp.alignment = WD_ALIGN_PARAGRAPH.CENTER
            try:
                cp.add_run().add_picture(p, width=Cm(4.8))
            except Exception:
                cp.add_run("（图片嵌入失败）")
            cap = cells[k].add_paragraph()
            cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
            rr = cap.add_run(str(st.get("id") or "") + " " + str(st.get("name") or ""))
            set_run(rr, "答题卡", size=8, color=GRAY)
    return len(rows)


def build_docx(d, manifest, commentary, out, class_paper=None, english_expert=None, answer_dir=None):
    set_link_base(out)
    doc = Document()
    st = doc.styles["Normal"]
    st.font.name = ASCII
    st.font.size = Pt(10)
    st.element.rPr.rFonts.set(qn("w:eastAsia"), BODY)

    sec = doc.sections[0]
    sec.orientation = WD_ORIENT.LANDSCAPE
    w, h = sec.page_width, sec.page_height
    if w < h:
        sec.page_width, sec.page_height = h, w
    sec.top_margin = Cm(1.5)
    sec.bottom_margin = Cm(1.4)
    sec.left_margin = Cm(1.6)
    sec.right_margin = Cm(1.6)

    exam = d.get("exam") or {}
    subj = str(exam.get("subject") or "数学").strip() or "数学"
    cs = d.get("class_stats") or {}
    full = float(exam.get("full_score") or 150)
    students = [s for s in d.get("students") or [] if not s.get("absent")]
    absent = [s for s in d.get("students") or [] if s.get("absent")]

    # 标题
    para(doc, exam.get("name") or (subj + "成绩诊断报告"), HEAD, 20, True, DARK, "center", before=0, after=2)
    para(doc, f"{subj}｜满分 {full:g} 分｜诊断报告",
         BODY, 10.5, False, GRAY, "center", after=8)

    info = [f"参考人数 {cs.get('present', 0)} 人"]
    if absent:
        info.append(f"缺考 {cs.get('absent', 0)} 人")
    info.append(f"生成时间 {datetime.now().strftime('%Y-%m-%d %H:%M')}")
    para(doc, "　".join(info), BODY, 9, False, GRAY, "center", after=6)

    # 图例
    t = doc.add_table(rows=2, cols=len(cb.BANDS))
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    fix_table_layout(t)
    for i, b in enumerate(cb.BANDS):
        c0 = t.rows[0].cells[i]
        c0.width = Cm(3.2)
        shade(c0, b["fill"])
        cell_text(c0, band_label_scaled(b, full), size=9, bold=True,
                  color=RGBColor.from_string(b["font"]), align="center")
        c1 = t.rows[1].cells[i]
        c1.width = Cm(3.2)
        cell_text(c1, f"{b['name']}｜{cs.get('bands', {}).get(b['key'], 0)} 人",
                  size=8.5, color=GRAY, align="center")
    para(doc, "颜色说明：总分单元格按上表分段着色（人数为该段人数）", BODY, 8.5, False, GRAY, "center", after=2)

    # 一、班级概览
    h1(doc, "一、班级整体情况")
    metrics = [
        ("平均分", f"{cs.get('avg')}"), ("中位数", f"{cs.get('median')}"),
        ("最高分", f"{cs.get('max')}"), ("最低分", f"{cs.get('min')}"),
        ("标准差", f"{cs.get('stdev')}"), (f"及格率(≥{cs.get('pass_line', round(full * 0.6, 1)):g})", f"{cs.get('pass_rate')}%"),
        (f"优秀率(≥{cs.get('good_line', round(full * 0.8, 1)):g})", f"{cs.get('good_rate')}%"), (f"高优率(≥{cs.get('top_line', round(full * 0.9, 1)):g})", f"{cs.get('top_rate')}%"),
    ]
    t = doc.add_table(rows=4, cols=4)
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    fix_table_layout(t)
    for i, (k, v) in enumerate(metrics):
        col = i % 4
        row = i // 4
        ck = t.rows[row * 2].cells[col]
        ck.width = Cm(6.0)
        shade(ck, "EEF3F9")
        cell_text(ck, k, size=8.5, color=GRAY, align="center")
        cv = t.rows[row * 2 + 1].cells[col]
        cv.width = Cm(6.0)
        cell_text(cv, v, size=12, bold=True, align="center")

    # 二、逐题得分率
    h1(doc, "二、逐题得分率（找全班共性漏洞）")
    rows = []
    item_stats = d.get("item_stats") or []
    gen = make_table(doc, ["题号", "题型", "知识点", "满分", "班均", "得分率", "零分人数", "满分人数"],
                     [1.5, 2.0, 6.5, 1.4, 1.6, 2.0, 2.0, 2.0], len(item_stats))
    for it in item_stats:
        cells = next(gen)
        rate = it.get("rate")
        cell_text(cells[0], it["no"], align="center")
        cell_text(cells[1], it.get("type") or "—", align="center")
        cell_text(cells[2], it.get("topic") or "—")
        cell_text(cells[3], f"{it.get('full'):g}", align="center")
        cell_text(cells[4], f"{it.get('avg')}", align="center")
        if rate is None:
            cell_text(cells[5], "—", align="center")
        else:
            color = RGBColor(0x9C, 0x00, 0x06) if rate < 0.6 else (
                RGBColor(0x7F, 0x60, 0x00) if rate < 0.8 else RGBColor(0x1E, 0x6B, 0x33))
            cell_text(cells[5], f"{rate * 100:.0f}%", bold=True, color=color, align="center")
            shade(cells[5], "FFC7CE" if rate < 0.6 else ("FFEB9C" if rate < 0.8 else "E2EFDA"))
        cell_text(cells[6], it.get("zero"), align="center",
                  color=RGBColor(0x9C, 0x00, 0x06) if it.get("zero") else None)
        cell_text(cells[7], it.get("full_marks"), align="center")

    # 三、学生诊断总表
    h1(doc, "三、学生诊断总表")
    para(doc, "按总分从高到低；总分单元格颜色见首页图例；「练习」列可直接点开对应练习文档。",
         BODY, 8.5, False, GRAY, after=6)
    widths = [2.2, 1.8, 1.5, 1.7, 1.3, 3.4, 2.8, 8.9, 2.4]
    headers = ["学号", "姓名", "总分", "班均差", "班排名",
               "薄弱知识点", "主要失分题", "练习（表内）", "Word 版"]
    t = doc.add_table(rows=1, cols=len(headers))
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    fix_table_layout(t)
    repeat_header(t.rows[0])
    for i, (hd, wd) in enumerate(zip(headers, widths)):
        c = t.rows[0].cells[i]
        c.width = Cm(wd)
        t.columns[i].width = Cm(wd)
        shade(c, "1F3B57")
        cell_text(c, hd, bold=True, color=RGBColor(0xFF, 0xFF, 0xFF), align="center")

    link_map = {}
    for g in (manifest or {}).get("groups", []):
        for s in g.get("students", []):
            name = s if isinstance(s, str) else s.get("name")
            if name and name not in link_map:
                link_map[name] = g.get("file")

    for s in students + absent:
        cells = t.add_row().cells
        no_split(t.rows[-1])
        for i, wd in enumerate(widths):
            cells[i].width = Cm(wd)
        b = cb.band_for(s.get("total"), full)
        cell_text(cells[0], s.get("id") or "—", size=8, align="center")
        cell_text(cells[1], s.get("name") or "—", size=9, bold=True)
        total_txt = "缺考" if s.get("absent") else f"{s.get('total'):g}"
        cell_text(cells[2], total_txt, size=10, bold=True,
                  color=RGBColor.from_string(b["font"]), align="center")
        shade(cells[2], b["fill"])
        cell_text(cells[3], f"{s.get('avg_diff'):+}" if s.get("avg_diff") is not None else "—",
                  size=8.5, align="center")
        cell_text(cells[4], s.get("rank") or "—", size=8.5, align="center")
        weak = s.get("weak_topics") or []
        if weak:
            txt = "；".join(
                ("相对·" if w.get("relative") else "") +
                f"{w['topic']}({w['rate'] * 100:.0f}%)" for w in weak[:2])
            cell_text(cells[5], txt, size=8.5)
        else:
            cell_text(cells[5], "无明显薄弱点" if not s.get("absent") else "—", size=8.5, color=GRAY)
        lost = s.get("lost_items") or []
        if lost:
            txt = "；".join(f"{x['no']}题−{x['lost']:g}" for x in lost[:2])
            cell_text(cells[6], txt, size=8.5)
        else:
            cell_text(cells[6], "—", size=8.5, color=GRAY)
        sugg = s.get("suggestions") or []
        cell_text(cells[7], short(sugg[0], 60) if sugg else "—", size=8.5)
        f = link_map.get(s.get("name"))
        if f and os.path.exists(f):
            cell_hyperlink(cells[8], link_target(f), "下载", size=9)
        else:
            cell_text(cells[8], "—", size=8.5, color=GRAY, align="center")

    # 四、班级薄弱知识点
    h1(doc, "四、班级薄弱知识点排行（先讲这些）")
    top_topics = (d.get("topic_stats") or [])[:10]
    gen = make_table(doc, ["排名", "知识点", "涉及题号", "班级得分率", "全班失分", "零分人次", "教学建议"],
                     [1.2, 4.8, 4.8, 2.2, 1.8, 1.6, 10.0], len(top_topics))
    for i, tp in enumerate(top_topics, 1):
        cells = next(gen)
        cell_text(cells[0], i, align="center")
        cell_text(cells[1], tp["topic"], bold=True)
        cell_text(cells[2], "、".join(tp.get("items") or []) or "—", size=8.5)
        rate = tp.get("rate")
        cell_text(cells[3], f"{rate * 100:.0f}%" if rate is not None else "—",
                  bold=True, align="center",
                  color=RGBColor(0x9C, 0x00, 0x06) if (rate or 1) < 0.6 else None)
        cell_text(cells[4], f"{tp.get('lost'):g}", align="center")
        cell_text(cells[5], tp.get("zero"), align="center")
        from diagnose import topic_tip  # 复用建议库
        cell_text(cells[6], short(topic_tip(tp["topic"]), 58) or "—", size=8.5)

    # 五、练习清单
    groups = (manifest or {}).get("groups", [])
    if groups or class_paper:
        h1(doc, "五、配套练习文档")
        para(doc, "班级共性卷全班共用；个人练习按学生逐份生成，卷首写姓名与本次失分，链接指向本机文件。",
             BODY, 8.5, False, GRAY, after=4)
        if class_paper and os.path.exists(class_paper):
            para(doc, "① 班级共性失分重测卷（全班统一做）", BODY, 9, True, DARK, before=2, after=2)
            add_doc_link(doc, link_target(class_paper),
                         "打开：" + os.path.basename(class_paper), size=9)
            para(doc, "", BODY, 6, after=0)
        if len(groups) > 10:
            para(doc, f"② 个人练习共 {len(groups)} 份（一人一份，已按分数段选题），"
                      f"每份的下载入口见「三、学生诊断总表」最后一列「练习」。",
                 BODY, 9, after=4)
        else:
            para(doc, "② 个人练习", BODY, 9, True, DARK, before=2, after=2)
            gen = make_table(doc, ["序号", "练习文档", "对应薄弱点", "适用学生", "题量"],
                             [1.2, 8.0, 4.0, 8.5, 1.6], len(groups))
            for i, g in enumerate(groups, 1):
                cells = next(gen)
                cell_text(cells[0], i, align="center")
                f = g.get("file")
                if f and os.path.exists(f):
                    cell_hyperlink(cells[1], link_target(f),
                                   os.path.basename(f), size=8.5)
                else:
                    cell_text(cells[1], os.path.basename(f) if f else "—", size=8.5)
                cell_text(cells[2], g.get("topic") or "—", size=8.5)
                names = [s if isinstance(s, str) else s.get("name") for s in g.get("students", [])]
                cell_text(cells[3], short("、".join(n for n in names if n), 60), size=8.5)
                cell_text(cells[4], g.get("items", "—"), align="center", size=8.5)

    # 六、趋势
    tr = d.get("trend")
    if tr and tr.get("students"):
        h1(doc, "六、多次考试趋势")
        names = [e["name"] for e in tr["exams"]]
        para(doc, "均分走势：" + " → ".join(
            f"{e['name']} {e['avg']}" for e in tr["exams"]), BODY, 9, after=6)
        head = ["姓名"] + [short(n, 8) for n in names] + ["本次变化", "排名变化"]
        widths = [2.6] + [2.6] * len(names) + [2.4, 2.4]
        gen = make_table(doc, head, widths, len(tr["students"]), size=8.5)
        for r in tr["students"]:
            cells = next(gen)
            cell_text(cells[0], r["name"], size=8.5, bold=True)
            for j, v in enumerate(r["totals"]):
                b = cb.band_for(v, full)
                cell_text(cells[1 + j], f"{v:g}", size=9, align="center",
                          color=RGBColor.from_string(b["font"]))
                shade(cells[1 + j], b["fill"])
            dlt = r.get("delta")
            cell_text(cells[1 + len(names)], f"{dlt:+g}" if dlt is not None else "—",
                      size=9, bold=True, align="center",
                      color=RGBColor(0x1E, 0x6B, 0x33) if (dlt or 0) > 0 else (
                          RGBColor(0x9C, 0x00, 0x06) if (dlt or 0) < 0 else None))
            rd = r.get("rank_delta")
            cell_text(cells[2 + len(names)], f"{rd:+d}" if rd is not None else "—",
                      size=9, align="center")

    # 七、重点学生个案
    focus = sorted(students, key=lambda x: -(x.get("lost_points") or 0))[:8]
    if focus:
        doc.add_page_break()
        h1(doc, "七、重点学生个案")
        para(doc, "按「总失分」从多到少取前 8 人；归因为得分结构推断，需结合卷面确认。",
             BODY, 8.5, False, GRAY, after=6)
        for s in focus:
            p = para(doc, f"{s['name']}　{s.get('total'):g} 分　班均 {s.get('avg_diff'):+}　"
                          f"排名 {s.get('rank')}/{s.get('rank_total')}",
                     HEAD, 11, True, DARK, before=8, after=3)
            if s.get("weak_topics"):
                for wtt in s["weak_topics"]:
                    para(doc, f"· {wtt['topic']}：个人得分率 {wtt['rate'] * 100:.0f}%，"
                              f"班级 {wtt['class_rate'] * 100:.0f}%，失 {wtt['lost']:g} 分；"
                              f"推断原因：{wtt['cause_label']}",
                         BODY, 9, after=2)
            if s.get("lost_items"):
                para(doc, "失分明细：" + "；".join(
                    f"第{x['no']}题({x['topic']}) -{x['lost']:g}" for x in s["lost_items"]), BODY, 8.5,
                    False, GRAY, after=2)
            for sug in (s.get("suggestions") or [])[:3]:
                para(doc, "→ " + sug, BODY, 9, after=2)

    # 英语学科专家建议（仅英语；数学等原有报告不出现本段）
    add_english_expert_docx(doc, english_expert)

    # 说明
    h1(doc, "说明")
    para(doc, "1. 颜色只表示总分所处区间（" + "、".join(band_label_scaled(b, full) + " " + b["name"] for b in cb.BANDS) + "），不代表好坏评价。",
         BODY, 8.5, False, GRAY, after=2)
    para(doc, "2. 「薄弱知识点」判定 = 个人得分率偏低 / 与班级同知识点差距≥20% / 高得分率题却失分，三者取权重排序，不是简单看低分。",
         BODY, 8.5, False, GRAY, after=2)
    para(doc, "3. 「推断原因」由题型与班级得分率推出（如大家都对的题做错 → 偏计算失误），最终以卷面为准。",
         BODY, 8.5, False, GRAY, after=2)

    if commentary:
        h1(doc, "附：教师观察")
        for block in commentary.split("\n"):
            line = block.strip()
            if not line:
                continue
            if line.startswith("##"):
                para(doc, line.lstrip("# ").strip(), HEAD, 10.5, True, DARK, before=6, after=2)
            elif line.startswith(("-", "*")):
                para(doc, "· " + line[1:].strip(), BODY, 9, after=2)
            else:
                para(doc, line, BODY, 9, after=3)

    try:
        add_answer_preview_docx(doc, d, answer_dir)
    except Exception:
        pass

    # 页脚页码
    footer = sec.footer.paragraphs[0]
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    _foot_title = subj + "成绩诊断报告 · 第 "
    r = footer.add_run(_foot_title)
    set_run(r, _foot_title, size=8, color=GRAY)
    add_page_field(footer, size=8)
    r2 = footer.add_run(" 页")
    set_run(r2, " 页", size=8, color=GRAY)

    os.makedirs(os.path.dirname(os.path.abspath(out)) or ".", exist_ok=True)
    return save_with_fallback(doc.save, out)


# ---------------------------------------------------------------- Excel

def add_practice_sheet(wb, student_specs, wrap, border, head_fill, head_font):
    """把每人的练习卷面写进同一个工作簿的「个人练习」表，返回 姓名 -> 起始行。"""
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.worksheet.pagebreak import Break

    thin = Side(style="thin", color="D9D9D9")
    ws = wb.create_sheet("个人练习")
    ws.column_dimensions["A"].width = 4
    ws.column_dimensions["B"].width = 110
    row, row_map = 1, {}

    for idx, entry in enumerate(student_specs):
        spec = entry.get("spec") or {}
        if idx:
            ws.row_breaks.append(Break(id=row - 1))
        start = row
        row_map[entry.get("name")] = start

        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=2)
        c = ws.cell(row=row, column=1, value=spec.get("title") or entry.get("name"))
        c.font = Font(bold=True, size=15, color="1F3B57")
        c.alignment = Alignment(horizontal="center", vertical="center")
        row += 1

        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=2)
        c = ws.cell(row=row, column=1, value=spec.get("subtitle") or "")
        c.font = Font(size=9, color="595959")
        c.alignment = Alignment(horizontal="center")
        row += 1

        meta = spec.get("meta_note") or {}
        if meta:
            ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=2)
            c = ws.cell(row=row, column=1,
                        value="　｜　".join(f"{k}：{v}" for k, v in meta.items()))
            c.font = Font(size=9)
            c.alignment = Alignment(wrap_text=True, vertical="center")
            c.fill = PatternFill("solid", start_color="F2F6FB")
            row += 1
        row += 1

        no = 0
        answers = []
        for sec in spec.get("sections") or []:
            ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=2)
            c = ws.cell(row=row, column=1, value=sec.get("name") or "练习")
            c.font = Font(bold=True, size=11, color="1F3B57")
            c.fill = PatternFill("solid", start_color="E8EEF6")
            row += 1
            if sec.get("goal"):
                ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=2)
                c = ws.cell(row=row, column=1, value=sec["goal"])
                c.font = Font(size=9, color="7F7F7F")
                row += 1
            for it in sec.get("items") or []:
                no += 1
                c = ws.cell(row=row, column=2, value=f"{no}. {it.get('stem', '')}")
                c.font = Font(size=10)
                c.alignment = Alignment(wrap_text=True, vertical="top")
                row += 1
                ws.cell(row=row, column=2, value="").border = Border(bottom=thin)
                row += 1
                answers.append((no, it))

        row += 1
        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=2)
        c = ws.cell(row=row, column=1, value="参考答案与解析")
        c.font = Font(bold=True, size=11, color="1F3B57")
        c.fill = PatternFill("solid", start_color="E8EEF6")
        row += 1
        for n, it in answers:
            txt = f"{n}. 答案：{it.get('answer', '')}"
            if it.get("analysis"):
                txt += f"　解析：{it['analysis']}"
            if it.get("pitfall"):
                txt += f"　易错：{it['pitfall']}"
            c = ws.cell(row=row, column=2, value=txt)
            c.font = Font(size=9)
            c.alignment = Alignment(wrap_text=True, vertical="top")
            row += 1
        row += 1

    ws.sheet_view.showGridLines = False
    return ws, row_map


def add_answer_sheet(wb, students, answer_dir, class_name, pdf_path, full,
                     head_fill, head_font, border, wrap):
    """把每人批改后的答题卡缩略图嵌进工作簿，点「查看原图」开大图。"""
    import shutil
    import tempfile
    from openpyxl.drawing.image import Image as XLImage
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter
    from PIL import Image as PILImage

    # 目录名形如 24101_丁轩豪
    index = {}
    for d in os.listdir(answer_dir):
        p = os.path.join(answer_dir, d, "p01.jpg")
        if not os.path.isfile(p):
            continue
        m = re.match(r"^(\d+)_(.+)$", d)
        if m:
            index[m.group(1)] = p
            index.setdefault("name:" + m.group(2), p)

    ws = wb.create_sheet("答题卡")
    widths = [10, 10, 8, 52, 12]
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w

    ws.merge_cells("A1:E1")
    c = ws.cell(row=1, column=1,
                value=f"{class_name} · 批改后的答题卡（一人一页，含评分水印）")
    c.font = Font(bold=True, size=13, color="1F3B57")
    c.alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[1].height = 24

    if pdf_path and os.path.exists(pdf_path):
        ws.merge_cells("A2:E2")
        c = ws.cell(row=2, column=1, value="整卷 PDF（打印用）")
        c.hyperlink = link_target(pdf_path)
        c.font = Font(color="0563C1", underline="single", size=10)
        c.alignment = Alignment(horizontal="left", vertical="center")
    else:
        ws.merge_cells("A2:E2")
        ws.cell(row=2, column=1, value="未提供整卷 PDF，仅嵌入单页原图").font = Font(size=9, color="7F7F7F")

    heads = ["学号", "姓名", "总分", "答题卡（缩略图）", "原图"]
    ws.row_dimensions[3].height = 22
    for i, h in enumerate(heads, 1):
        c = ws.cell(row=3, column=i, value=h)
        c.fill, c.font, c.border = head_fill, head_font, border
        c.alignment = Alignment(horizontal="center", vertical="center")
    ws.freeze_panes = "A4"

    tmpdir = tempfile.mkdtemp(prefix="qitian-cards-")
    row = 4
    missing = []
    if True:
        for st in students:
            if st.get("absent"):
                continue
            sid, name = str(st.get("id") or ""), st.get("name") or ""
            src = index.get(sid) or index.get("name:" + name)
            ws.cell(row=row, column=1, value=sid).alignment = Alignment(horizontal="center", vertical="center")
            ws.cell(row=row, column=2, value=name).alignment = Alignment(horizontal="left", vertical="center")
            c = ws.cell(row=row, column=3, value=st.get("total"))
            c.alignment = Alignment(horizontal="center", vertical="center")
            b = cb.band_for(st.get("total"), full)
            c.fill = PatternFill("solid", start_color=b["fill"])
            c.font = Font(color=b["font"], bold=True)
            for i in range(1, 6):
                ws.cell(row=row, column=i).border = border
            ws.row_dimensions[row].height = 158

            if src:
                thumb = os.path.join(tmpdir, f"{sid or name}.jpg")
                im = PILImage.open(src)
                w, h = im.size
                target_w = 300
                im = im.resize((target_w, int(h * target_w / w)), PILImage.LANCZOS)
                im.convert("RGB").save(thumb, "JPEG", quality=68)
                ws.add_image(XLImage(thumb), f"D{row}")
                c = ws.cell(row=row, column=5, value="查看原图")
                c.hyperlink = link_target(src)
                c.font = Font(color="0563C1", underline="single", size=9)
                c.alignment = Alignment(horizontal="center", vertical="center")
            else:
                ws.cell(row=row, column=4, value="未找到答题卡").font = Font(size=9, color="9C0006")
                missing.append(name)
            row += 1

    if missing:
        ws.cell(row=row + 1, column=1,
                value=f"缺答题卡 {len(missing)} 人：{'、'.join(missing[:8])}").font = Font(size=9, color="9C0006")
    return len(index), tmpdir



def parse_school_rank(path, subject="数学"):
    """从七天「综合成绩表」取指定学科单科校内排名：考号/姓名 -> 名次。"""
    from openpyxl import load_workbook
    wb = load_workbook(path, data_only=True)
    ws = wb.worksheets[0]
    rows = [list(r) for r in ws.iter_rows(values_only=True)]
    math_col = None
    for i, r in enumerate(rows[:6]):
        for j, c in enumerate(r):
            if str(c).strip() == str(subject):
                math_col = j
                hdr_i = i
                break
        if math_col is not None:
            break
    if math_col is None:
        return {}
    sub = rows[hdr_i + 1]
    rank_col = None
    for j in range(math_col, min(math_col + 4, len(sub))):
        if "校内排名" in str(sub[j]):
            rank_col = j
            break
    out = {}
    for r in rows[hdr_i + 2:]:
        if not r or len(r) <= max(math_col, rank_col or 0):
            continue
        sid, name = str(r[0] or "").strip(), str(r[1] or "").strip()
        v = r[rank_col] if rank_col is not None else None
        if not name or v is None:
            continue
        try:
            v = int(float(v))
        except Exception:
            continue
        out[sid] = v
        out[name] = v
    return out


def build_xlsx(d, manifest, out, class_paper=None, student_specs=None,
                answer_dir=None, answer_pdf=None, school_rank=None, prev_total=None, prev_rank=None, english_expert=None):
    set_link_base(out)
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    exam = d.get("exam") or {}
    subj = str(exam.get("subject") or "数学").strip() or "数学"
    cs = d.get("class_stats") or {}
    full = float(exam.get("full_score") or 150)
    students = d.get("students") or []
    thin = Side(style="thin", color="BFBFBF")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    head_fill = PatternFill("solid", start_color="1F3B57")
    head_font = Font(color="FFFFFF", bold=True, size=10)
    wrap = Alignment(wrap_text=True, vertical="center")

    link_map = {}
    for g in (manifest or {}).get("groups", []):
        for s in g.get("students", []):
            name = s if isinstance(s, str) else s.get("name")
            if name and name not in link_map:
                link_map[name] = g.get("file")

    wb = Workbook()

    practice_ws, practice_rows = (None, {})
    if student_specs:
        practice_ws, practice_rows = add_practice_sheet(
            wb, student_specs, wrap, border, head_fill, head_font)

    # --- 1 诊断总表（含与上次考试的学情对比）
    ws = wb.active
    ws.title = "诊断总表"
    headers = ["姓名", "学情变化", "总分", "上次总分", "总分变化", "校排名",
               "上次校排名", "排名变化", "班均差", "答题卡\n预览", "查看原图\n(点击)",
               "薄弱知识点", "主要失分题", "Word 版"]

    ws.append(headers)
    for i in range(1, len(headers) + 1):
        c = ws.cell(row=1, column=i)
        c.fill, c.font, c.border = head_fill, head_font, border
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

    CHG = {
        "重点关注": ("FFC7CE", "9C0006"),
        "关注": ("FCD5B4", "974706"),
        "进步显著": ("FFFF99", "7F6000"),
        "稳定": ("FFFFFF", "404040"),
    }
    stat = {"重点关注": [], "关注": [], "进步显著": [], "稳定": []}

    # ---- 对比口径：优先用“本学科单科校排名”（综合成绩表）；两次都没有校排名时改用“班排名”口径 ----
    _cur_totals = {}
    for _s0 in students:
        if not _s0.get("absent") and _s0.get("total") is not None:
            _cur_totals[_s0["name"]] = float(_s0["total"])
    _prev_totals = {k: float(v) for k, v in (prev_total or {}).items() if v is not None}

    def _class_rank_map(tmap):
        items = sorted(tmap.items(), key=lambda kv: -kv[1])
        out = {}
        prev_v = None
        rk = 0
        for i, (nm, v) in enumerate(items, 1):
            if v != prev_v:
                rk = i
                prev_v = v
            out[nm] = rk
        return out

    _cur_sr = {k: v for k, v in (school_rank or {}).items() if v not in (None, "")}
    _prev_sr = {k: v for k, v in (prev_rank or {}).items() if v not in (None, "")}

    def _sr_of(name, sid, mp):
        v = mp.get(str(sid)) if sid is not None else None
        if v in (None, ""):
            v = mp.get(name)
        return v

    _has_school_pair = False
    for _s0 in students:
        _nm0 = _s0.get("name")
        if _nm0 not in _prev_totals:
            continue
        if _sr_of(_nm0, _s0.get("id"), _cur_sr) not in (None, "") and _sr_of(_nm0, _s0.get("id"), _prev_sr) not in (None, ""):
            _has_school_pair = True
            break
    if not _prev_totals:
        rank_mode = None
    elif _has_school_pair:
        rank_mode = "校排名"
    else:
        rank_mode = "班排名"
    _cur_cr = _class_rank_map(_cur_totals) if rank_mode == "班排名" else {}
    _prev_cr = _class_rank_map(_prev_totals) if rank_mode == "班排名" else {}
    _n_rank_missing = 0

    def _chg(ta, tb, pr, ra):
        """pr=上次排名, ra=本次排名；rd = 上次排名 - 本次排名（正=进步，负=退步）。
        判断顺序：红（重点关注）→ 黄（进步显著）→ 橙（关注）→ 白（稳定），只取第一个命中的。"""
        d = tb - ta
        rd = (pr - ra) if (pr not in (None, "") and ra not in (None, "")) else None
        if rank_mode == "校排名":
            if d <= -8 or (rd is not None and rd <= -30) or tb < 95:
                return "重点关注", d, rd
            if d >= 8 or (rd is not None and rd >= 30):
                return "进步显著", d, rd
            if d <= -4 or (rd is not None and rd <= -15) or (ta < 110 and tb < 110):
                return "关注", d, rd
            return "稳定", d, rd
        # 班排名口径（两次都没有校排名时）
        if d <= -8 or (rd is not None and rd <= -12) or tb < 95:
            return "重点关注", d, rd
        if d >= 8 or (rd is not None and rd >= 10):
            return "进步显著", d, rd
        if d <= -4 or (rd is not None and rd <= -6) or (ta < 110 and tb < 110):
            return "关注", d, rd
        return "稳定", d, rd

    # 答题卡缩略图索引
    card_map = {}
    if answer_dir and os.path.isdir(answer_dir):
        for dname in os.listdir(answer_dir):
            m = re.match(r"^(\d+)_(.+)$", dname)
            if not m:
                continue
            p = os.path.join(answer_dir, dname, "p01.jpg")
            if os.path.isfile(p):
                card_map[m.group(1)] = p
                card_map.setdefault("name:" + m.group(2), p)

    from openpyxl.drawing.image import Image as XLImage
    from openpyxl.worksheet.hyperlink import Hyperlink

    for s in students:
        weak = s.get("weak_topics") or []
        lost = s.get("lost_items") or []
        name = s.get("name")
        tb = s.get("total") if not s.get("absent") else 0
        ra = (school_rank or {}).get(str(s.get("id"))) or (school_rank or {}).get(name) or ""
        ta = (prev_total or {}).get(name)
        pr = (prev_rank or {}).get(str(s.get("id"))) or (prev_rank or {}).get(name) or ""

        if ta is None:
            label, delta, rd, kind = "—", None, None, "无上次成绩"
        else:
            if rank_mode == "校排名":
                _pr0 = _sr_of(name, s.get("id"), _prev_sr)
                _ra0 = _sr_of(name, s.get("id"), _cur_sr)
                if _pr0 in (None, "") or _ra0 in (None, ""):
                    _n_rank_missing += 1
            elif rank_mode == "班排名":
                _pr0 = _prev_cr.get(name)
                _ra0 = _cur_cr.get(name)
            else:
                _pr0 = _ra0 = None
            kind, delta, rd = _chg(float(ta), float(tb), _pr0, _ra0)
            label = f"{kind} {delta:+.1f}"
        stat.setdefault(kind, []).append((name, delta, rd))

        ws.append([
            name,
            label,
            s.get("total") if not s.get("absent") else "缺考",
            ta if ta is not None else "—",
            round(delta, 1) if delta is not None else "—",
            ra if ra != "" else "—",
            pr if pr != "" else "—",
            (rd if rd is not None else "—"),
            s.get("avg_diff"),
            "", "",
            "；".join(("相对·" if w.get("relative") else "") +
                     f"{w['topic']}({w['rate'] * 100:.0f}%)" for w in weak[:2]),
            "；".join(f"{x['no']}题−{x['lost']:g}" for x in lost[:3]),
            "",
        ])
        r = ws.max_row

        b = cb.band_for(s.get("total"), full)
        c = ws.cell(row=r, column=3)
        c.fill = PatternFill("solid", start_color=b["fill"])
        c.font = Font(color=b["font"], bold=True, size=11)
        c.alignment = Alignment(horizontal="center", vertical="center")

        fill, font_color = CHG.get(kind, ("FFFFFF", "404040"))
        for col in [c for c in range(1, len(headers) + 1) if c != 3]:
            cc = ws.cell(row=r, column=col)
            cc.fill = PatternFill("solid", start_color=fill)
            cc.font = Font(color=font_color, bold=(col == 2 and kind == "重点关注"), size=9.5)
        ws.cell(row=r, column=2).alignment = Alignment(horizontal="center", vertical="center")
        _acc = {"重点关注": "C00000", "关注": "ED7D31", "进步显著": "BF9000", "稳定": "BFBFBF"}.get(kind, "BFBFBF")
        _b2 = ws.cell(row=r, column=2).border
        ws.cell(row=r, column=2).border = Border(left=Side(style="thick", color=_acc), right=_b2.right,
                                                 top=_b2.top, bottom=_b2.bottom)
        if delta is not None:
            _c5 = ws.cell(row=r, column=5)
            _c5.font = Font(bold=True, size=10,
                            color="C00000" if delta < 0 else ("2E7D32" if delta > 0 else "404040"))
            _c8 = ws.cell(row=r, column=8)
            if rd is None:
                _c8.value = "—"
                _c8.font = Font(bold=False, size=10, color="404040")
            else:
                _c8.value = f"{'↑' if rd > 0 else ('↓' if rd < 0 else '·')}{abs(rd)}"
                _c8.font = Font(bold=True, size=10,
                                color="C00000" if rd < 0 else ("2E7D32" if rd > 0 else "404040"))

        f = link_map.get(name)
        if f and os.path.exists(f):
            cl = ws.cell(row=r, column=14)
            cl.value = "Word"
            cl.hyperlink = link_target(f)
            cl.font = Font(color="0563C1", underline="single", size=9)
            cl.alignment = Alignment(horizontal="center", vertical="center")

        card = card_map.get(str(s.get("id"))) or card_map.get("name:" + str(name))
        if card:
            try:
                from PIL import Image as _PIL
                _td = os.path.join(tempfile.gettempdir(), "qitian-thumbs")
                os.makedirs(_td, exist_ok=True)
                _tp = os.path.join(_td, "t_" + str(s.get("id") or name) + ".jpg")
                if not os.path.exists(_tp):
                    _im = _PIL.open(card).convert("RGB")
                    _im.thumbnail((60, 44), _PIL.LANCZOS)
                    _im.save(_tp, quality=72)
                img = XLImage(_tp)
                ratio = img.height / img.width if img.width else 1.4
                img.height = 34
                img.width = min(64, max(14, int(34 / ratio)))
                ws.add_image(img, f"J{r}")
                ws.row_dimensions[r].height = 32
                ws.cell(row=r, column=10, value="")
                lk = ws.cell(row=r, column=11, value="查看原图")
                lk.hyperlink = link_target(card)
                lk.font = Font(color="0563C1", underline="single", size=9)
                lk.alignment = Alignment(horizontal="center", vertical="center")
            except Exception:
                ws.cell(row=r, column=10, value="见「答题卡」页")

        for i in range(1, len(headers) + 1):
            cc = ws.cell(row=r, column=i)
            cc.border = border
            if i not in (2, 3, 10, 11, 14, 15):
                cc.alignment = wrap

    for i, wd in enumerate([10, 15, 8, 9, 9, 8, 10, 9, 8, 14, 12, 34, 28, 8], 1):
        ws.column_dimensions[get_column_letter(i)].width = wd

    # 外框：中线
    medium = Side(style="medium", color="1F3B57")
    last_r, last_c = ws.max_row, len(headers)
    for c in range(1, last_c + 1):
        for rr in (1, last_r):
            cell = ws.cell(row=rr, column=c)
            b = cell.border
            cell.border = Border(left=b.left, right=b.right,
                                 top=medium if rr == 1 else b.top,
                                 bottom=medium if rr == last_r else b.bottom)
    for rr in range(1, last_r + 1):
        for cc in (1, last_c):
            cell = ws.cell(row=rr, column=cc)
            b = cell.border
            cell.border = Border(left=medium if cc == 1 else b.left,
                                 right=medium if cc == last_c else b.right,
                                 top=b.top, bottom=b.bottom)
    ws.freeze_panes = "C2"
    ws.auto_filter.ref = f"A1:N{ws.max_row}"
    ws.sheet_view.showGridLines = False
    ws.sheet_view.zoomScale = 90
    ws.sheet_properties.tabColor = "1F3B57"
    ws.row_dimensions[1].height = 40
    ws.page_setup.orientation = "landscape"
    from openpyxl.worksheet.properties import PageSetupProperties
    ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.print_title_rows = "1:1"
    for r in range(2, ws.max_row + 1):
        if ws.row_dimensions[r].height is None:
            ws.row_dimensions[r].height = 30
        ws.cell(row=r, column=1).font = Font(bold=True, size=10.5, color="1F2937")
        _thin = Side(style="thin", color="A6A6A6")
        for c in range(1, len(headers) + 1):
            cell = ws.cell(row=r, column=c)
            _left = _thin
            if c == 2:
                # 学情变化单元格左侧 4px 色条（红 C00000 / 橙 ED7D31 / 黄 BF9000 / 灰 BFBFBF）
                _v2 = str(ws.cell(row=r, column=2).value or "")
                _kk = _v2.split(" ")[0] if " " in _v2 else ""
                _acc2 = {"重点关注": "C00000", "关注": "ED7D31", "进步显著": "BF9000", "稳定": "BFBFBF"}.get(_kk)
                if _acc2:
                    _left = Side(style="thick", color=_acc2)
                else:
                    _left = Side(style="thick", color="BFBFBF")
            cell.border = Border(left=_left, right=_thin, top=_thin, bottom=_thin)
            if c in (2, 3, 4, 5, 6, 7, 8, 9, 10, 11):
                cell.alignment = Alignment(horizontal="center", vertical="center")

    # 学情变化说明（图例 + 分析）
    wsx = wb.create_sheet("学情变化说明")
    wsx.sheet_view.showGridLines = False
    wsx.sheet_view.zoomScale = 100
    wsx.sheet_properties.tabColor = "2E7D32"
    _class_nm = ""
    try:
        _class_nm = str((students[0] or {}).get("class") or "")
    except Exception:
        _class_nm = ""
    if not _class_nm:
        try:
            _src = str((d.get("exam") or {}).get("source") or (d.get("generated_from") or {}).get("scores_json") or "")
            _m = re.search(r"-" + re.escape(subj) + r"-([^-]+)-", _src)
            if _m:
                _class_nm = _m.group(1)
        except Exception:
            pass
    _title = f"学情变化 · {exam.get('name') or ''}" + (f" · {_class_nm}" if _class_nm else "")
    wsx.merge_cells("A1:D1")
    _t = wsx.cell(row=1, column=1, value=_title)
    _t.font = Font(bold=True, size=14, color="1F3B57")
    _t.alignment = Alignment(horizontal="left", vertical="center")
    wsx.row_dimensions[1].height = 30
    wsx.merge_cells("A2:D2")
    _n = len(students)
    _avg = (d.get("class_stats") or {}).get("avg") or 0
    _n_prev = sum(1 for s in students if s.get("name") in _prev_totals)
    _n_no_prev = _n - _n_prev
    _kpi = (f"共 {_n} 人　｜　班级均分 {_avg:.1f}　｜　"
            f"红 {len(stat.get('重点关注', []))} · 橙 {len(stat.get('关注', []))} · "
            f"黄 {len(stat.get('进步显著', []))} · 白 {len(stat.get('稳定', []))}")
    _k = wsx.cell(row=2, column=1, value=_kpi)
    _k.font = Font(size=11, bold=True, color="374151")
    _k.alignment = Alignment(horizontal="left", vertical="center")
    wsx.row_dimensions[2].height = 24
    wsx.column_dimensions["A"].width = 12
    wsx.column_dimensions["B"].width = 30
    wsx.column_dimensions["C"].width = 52
    wsx.column_dimensions["D"].width = 8
    # 判定口径说明（第 3 行）
    if rank_mode == "班排名":
        _mode_note = "两次考试缺少" + subj + "单科校排名，本表按“班排名”判定"
    elif rank_mode == "校排名":
        _mode_note = "按" + subj + "单科校排名判定"
        if _n_rank_missing:
            _mode_note += f"；校排名缺失 {_n_rank_missing} 人，仅按总分判定"
    else:
        _mode_note = "缺少上一次考试成绩，暂无法对比"
    _excl = (f"；无上次成绩 {_n_no_prev} 人（显示“—”，不计入四档统计）" if _n_no_prev else "")
    wsx.merge_cells("A3:D3")
    _mn = wsx.cell(row=3, column=1, value="说明：" + _mode_note + _excl)
    _mn.font = Font(size=9.5, color="6B7280")
    _mn.alignment = Alignment(horizontal="left", vertical="center")
    wsx.row_dimensions[3].height = 20
    wsx.append(["颜色", "含义", "判定口径（与上次考试比）", "人数"])
    for c in range(1, 5):
        cell = wsx.cell(4, c)
        cell.fill, cell.font, cell.border = head_fill, head_font, border
        cell.alignment = Alignment(horizontal="center", vertical="center")
    wsx.row_dimensions[4].height = 26
    if rank_mode == "班排名":
        rules = [("红", "重点关注：严重退步/掉队", "总分降≥8 或班排名降≥12 或本次<95", "重点关注"),
                 ("橙", "关注：小幅下滑或基础薄弱", "总分降≥4 或班排名降≥6 或两次<110", "关注"),
                 ("黄", "进步显著", "总分升≥8 或班排名升≥10", "进步显著"),
                 ("白", "稳定", "其余", "稳定")]
    else:
        rules = [("红", "重点关注：严重退步/掉队", "总分降≥8 或校排名降≥30 或本次<95", "重点关注"),
                 ("橙", "关注：小幅下滑或基础薄弱", "总分降≥4 或校排名降≥15 或两次<110", "关注"),
                 ("黄", "进步显著", "总分升≥8 或校排名升≥30", "进步显著"),
                 ("白", "稳定", "其余", "稳定")]
    for name_c, meaning, rule, key in rules:
        wsx.append([name_c, meaning, rule, len(stat.get(key, []))])
        row = wsx.max_row
        fill, fc = CHG[key]
        for c in range(1, 5):
            cell = wsx.cell(row, c)
            cell.fill = PatternFill("solid", start_color=fill)
            cell.font = Font(color=fc, size=10)
            cell.border = Border(left=Side(style="thin", color="A6A6A6"),
                                 right=Side(style="thin", color="A6A6A6"),
                                 top=Side(style="thin", color="A6A6A6"),
                                 bottom=Side(style="thin", color="A6A6A6"))
            cell.alignment = Alignment(horizontal="left" if c in (2, 3) else "center", vertical="center", wrap_text=True)
        wsx.row_dimensions[wsx.max_row].height = 30
    _lr, _lc = wsx.max_row, 4
    _mid = Side(style="medium", color="1F3B57")
    for c in range(1, _lc + 1):
        for rr in (4, _lr):
            cell = wsx.cell(row=rr, column=c)
            b = cell.border
            cell.border = Border(left=b.left, right=b.right,
                                 top=_mid if rr == 4 else b.top,
                                 bottom=_mid if rr == _lr else b.bottom)
    for rr in range(4, _lr + 1):
        for cc in (1, _lc):
            cell = wsx.cell(row=rr, column=cc)
            b = cell.border
            cell.border = Border(left=_mid if cc == 1 else b.left,
                                 right=_mid if cc == _lc else b.right,
                                 top=b.top, bottom=b.bottom)

    def _list(key, order="asc"):
        arr = [x for x in stat.get(key, []) if x[1] is not None]
        arr.sort(key=lambda x: x[1], reverse=(order == "desc"))
        return "、".join(f"{n}({d:+.1f})" for n, d, _ in arr) or "无"

    row = wsx.max_row + 2
    wsx.cell(row=row, column=1, value="分析").font = Font(bold=True, size=11, color="1F3B57")
    if not _prev_totals:
        lines = ["本次未提供上一次考试成绩，暂无法对比；补上上次「小题得分表 / 综合成绩表」后可自动生成。"]
    else:
        _rank_note = ""
        if rank_mode == "班排名":
            _rank_note = "（两次考试缺少" + subj + "单科校排名，本表按班排名判定）"
        elif _n_rank_missing:
            _rank_note = f"（校排名缺失：{_n_rank_missing} 人缺少本次或上次校排名，这部分学生仅按总分判定）"
        _sum_chk = (f"（四档人数合计 {_n_prev} 人 = 有上次成绩人数" +
                    (f"；无上次成绩 {_n_no_prev} 人显示“—”、不计入" if _n_no_prev else "") + "）")
        lines = [
            f"本次与上次相比：进步 {len(stat.get('进步显著', []))} 人、重点关注 {len(stat.get('重点关注', []))} 人、"
            f"小幅波动 {len(stat.get('关注', []))} 人、稳定 {len(stat.get('稳定', []))} 人。" + _sum_chk + _rank_note,
            "重点关注（红）：" + _list("重点关注", "asc"),
            "关注（橙）：" + _list("关注", "asc"),
            "进步显著（黄）：" + _list("进步显著", "desc"),
            "建议：红色的学生优先约谈，逐题核对上次到现在的新增失分；黄色的学生请他们讲一次自己的补法，把方法变成可复制的经验；橙色学生盯住基础题过程性失分即可。",
        ]
    for i, txt in enumerate(lines, 1):
        c = wsx.cell(row=row + i, column=1, value=txt)
        c.font = Font(size=10, color="1F2937")
        c.alignment = Alignment(wrap_text=True, vertical="top")
        wsx.merge_cells(start_row=row + i, start_column=1, end_row=row + i, end_column=4)
        _lines_est = max(1, int(len(txt) / 48) + 1)
        wsx.row_dimensions[row + i].height = 16 * _lines_est + 8

    # --- 2 小题得分矩阵
    ws2 = wb.create_sheet("小题得分矩阵")
    items = d.get("item_stats") or []
    ws2.append(["学号", "姓名", "总分"] + [f"{it['no']}\n({it['full']:g})" for it in items])
    for i in range(1, 4 + len(items)):
        c = ws2.cell(row=1, column=i)
        c.fill, c.font, c.border = head_fill, head_font, border
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    raw = {}
    sc_path = (d.get("generated_from") or {}).get("scores_json")
    if sc_path and os.path.exists(sc_path):
        try:
            with open(sc_path, "r", encoding="utf-8-sig") as f:
                raw = {str(s.get("name")): s.get("scores") or {} for s in json.load(f).get("students", [])}
        except Exception:
            raw = {}
    for s in students:
        scores = raw.get(str(s.get("name")), {})
        ws2.append([s.get("id") or "", s.get("name") or "",
                    s.get("total") if not s.get("absent") else "缺考"])
        r = ws2.max_row
        for j, it in enumerate(items, 4):
            v = scores.get(str(it["no"]))
            c = ws2.cell(row=r, column=j)
            c.value = v if v is not None else ""
            c.alignment = Alignment(horizontal="center", vertical="center")
            c.border = border
            if v is not None and it.get("full"):
                rate = float(v) / float(it["full"])
                fill = "FFC7CE" if rate <= 0.01 else ("FFEB9C" if rate < 0.6 else
                                                      ("E2EFDA" if rate >= 0.99 else "FFFFFF"))
                c.fill = PatternFill("solid", start_color=fill)
        for i in range(1, 4):
            ws2.cell(row=r, column=i).border = border
    ws2.column_dimensions["A"].width = 10
    ws2.column_dimensions["B"].width = 10
    ws2.column_dimensions["C"].width = 8
    for j in range(4, 4 + len(items)):
        ws2.column_dimensions[get_column_letter(j)].width = 6
    ws2.freeze_panes = "D2"

    # --- 3 知识点
    ws3 = wb.create_sheet("知识点得分率")
    ws3.append(["知识点", "涉及题号", "满分合计", "班级得分率", "全班失分", "零分人次", "教学建议"])
    for i in range(1, 8):
        c = ws3.cell(row=1, column=i)
        c.fill, c.font, c.border = head_fill, head_font, border
    from diagnose import topic_tip
    for tp in d.get("topic_stats") or []:
        ws3.append([tp["topic"], "、".join(tp.get("items") or []), tp.get("full"),
                    tp.get("rate"), tp.get("lost"), tp.get("zero"), topic_tip(tp["topic"])])
        r = ws3.max_row
        rate = tp.get("rate")
        c = ws3.cell(row=r, column=4)
        c.number_format = "0.0%"
        c.fill = PatternFill("solid", start_color="FFC7CE" if (rate or 0) < 0.6 else
                             ("FFEB9C" if (rate or 0) < 0.8 else "E2EFDA"))
        for i in range(1, 8):
            ws3.cell(row=r, column=i).border = border
            ws3.cell(row=r, column=i).alignment = wrap
    for i, wd in enumerate([26, 18, 10, 12, 10, 10, 60], 1):
        ws3.column_dimensions[get_column_letter(i)].width = wd

    # --- 4 班级统计
    ws4 = wb.create_sheet("班级统计")
    ws4.append(["指标", "数值"])
    for i in (1, 2):
        c = ws4.cell(row=1, column=i)
        c.fill, c.font, c.border = head_fill, head_font, border
    for k, v in [("考试", exam.get("name")), ("学科", exam.get("subject")),
                 ("满分", full), ("参考人数", cs.get("present")), ("缺考", cs.get("absent")),
                 ("平均分", cs.get("avg")), ("中位数", cs.get("median")),
                 ("最高分", cs.get("max")), ("最低分", cs.get("min")),
                 ("标准差", cs.get("stdev")), ("及格率(≥%g)" % cs.get('pass_line', round(full * 0.6, 1)), cs.get("pass_rate")),
                 ("优秀率(≥%g)" % cs.get('good_line', round(full * 0.8, 1)), cs.get("good_rate")), ("高优率(≥%g)" % cs.get('top_line', round(full * 0.9, 1)), cs.get("top_rate"))]:
        ws4.append([k, v])
    ws4.append(["分段人数", ""])
    for b in cb.BANDS:
        ws4.append([f"{band_label_scaled(b, full)}（{b['name']}）", cs.get("bands", {}).get(b["key"], 0)])
        r = ws4.max_row
        c = ws4.cell(row=r, column=2)
        c.fill = PatternFill("solid", start_color=b["fill"])
        c.font = Font(color=b["font"], bold=True)
    for r in range(1, ws4.max_row + 1):
        for i in (1, 2):
            ws4.cell(row=r, column=i).border = border
    ws4.column_dimensions["A"].width = 22
    ws4.column_dimensions["B"].width = 30

    # --- 5 趋势
    tr = d.get("trend")
    if tr and tr.get("students"):
        ws5 = wb.create_sheet("趋势")
        names = [e["name"] for e in tr["exams"]]
        ws5.append(["学号", "姓名"] + names + ["本次变化", "排名变化"])
        for i in range(1, 5 + len(names)):
            c = ws5.cell(row=1, column=i)
            c.fill, c.font, c.border = head_fill, head_font, border
        for r in tr["students"]:
            ws5.append([r["id"], r["name"]] + r["totals"] + [r.get("delta"), r.get("rank_delta")])
            row = ws5.max_row
            for j, v in enumerate(r["totals"], 3):
                b = cb.band_for(v, full)
                c = ws5.cell(row=row, column=j)
                c.fill = PatternFill("solid", start_color=b["fill"])
                c.font = Font(color=b["font"], bold=True)
            for i in range(1, 5 + len(names)):
                ws5.cell(row=row, column=i).border = border

    # 英语学科专家分析（板块/高频考点/分层/四周行动）
    add_english_expert_xlsx(wb, english_expert, head_fill, head_font, border, wrap, full)

    # （按要求不再生成「练习清单」表；每人补弱练习统一在 班级学情 → 个人练习 中查看）

    answer_tmp = None
    if answer_dir and os.path.isdir(answer_dir):
        _n, answer_tmp = add_answer_sheet(wb, students, answer_dir, exam.get("name") or "",
                                          answer_pdf, full, head_fill, head_font, border, wrap)
        if "答题卡" in wb.sheetnames:
            wb.move_sheet(wb["答题卡"], offset=1 - wb.sheetnames.index("答题卡"))

    if practice_ws is not None:
        wb.move_sheet(practice_ws, offset=len(wb.sheetnames) - 1 - wb.sheetnames.index(practice_ws.title))

    os.makedirs(os.path.dirname(os.path.abspath(out)) or ".", exist_ok=True)
    try:
        saved = save_with_fallback(wb.save, out)
    finally:
        if answer_tmp:
            import shutil as _sh
            _sh.rmtree(answer_tmp, ignore_errors=True)
    return saved


# ---------------------------------------------------------------- main

def main(argv=None):
    ap = argparse.ArgumentParser(description="诊断 JSON -> Word + Excel")
    ap.add_argument("--diag", required=True)
    ap.add_argument("--out-docx")
    ap.add_argument("--out-xlsx")
    ap.add_argument("--practice-manifest", help="练习分组清单 JSON")
    ap.add_argument("--class-paper", help="班级共性失分重测卷 docx（可选）")
    ap.add_argument("--student-specs", help="每人卷面内容 JSON（Excel 内嵌阅读用）")
    ap.add_argument("--answer-dir", help="答题卡原图目录（每生一个子目录，内含 p01.jpg）")
    ap.add_argument("--prev-scores", help="上一次考试 diagnosis/scores.json")
    ap.add_argument("--prev-school-rank", help="上一次考试综合成绩表（本学科校内排名）")
    ap.add_argument("--school-rank", help="综合成绩表（取本学科单科校内排名）")
    ap.add_argument("--answer-pdf", help="整卷答题卡 PDF（放个下载链接）")
    ap.add_argument("--commentary", help="教师观察稿（纯文本，## 小标题）")
    ap.add_argument("--english-expert", "--subject-expert", dest="english_expert", help="学科专家分析 JSON（默认自动读取 diag 同目录 subject_expert.json，兼容 english_expert.json）")
    ap.add_argument("--only", choices=["docx", "xlsx"])
    a = ap.parse_args(argv)

    with open(a.diag, "r", encoding="utf-8-sig") as f:
        d = json.load(f)
    manifest = None
    if a.practice_manifest and os.path.exists(a.practice_manifest):
        with open(a.practice_manifest, "r", encoding="utf-8-sig") as f:
            manifest = json.load(f)
    english_expert = None
    _edir = os.path.dirname(os.path.abspath(a.diag))
    _exp_path = a.english_expert or os.path.join(_edir, "subject_expert.json")
    if not os.path.exists(_exp_path):
        _exp_path = os.path.join(_edir, "english_expert.json")
    try:
        _subj0 = str((d.get("exam") or {}).get("subject") or "数学").strip() or "数学"
        if _exp_path and os.path.exists(_exp_path):
            with open(_exp_path, "r", encoding="utf-8-sig") as _ef:
                english_expert = json.load(_ef)
    except Exception:
        english_expert = None
    commentary = ""
    if a.commentary and os.path.exists(a.commentary):
        with open(a.commentary, "r", encoding="utf-8-sig") as f:
            commentary = f.read()
    student_specs = None
    if a.student_specs and os.path.exists(a.student_specs):
        with open(a.student_specs, "r", encoding="utf-8-sig") as f:
            student_specs = json.load(f)

    made = []
    _subject = str((d.get("exam") or {}).get("subject") or "数学").strip() or "数学"
    if a.only in (None, "docx") and a.out_docx:
        made.append(build_docx(d, manifest, commentary, a.out_docx, a.class_paper, english_expert, a.answer_dir))
    if a.only in (None, "xlsx") and a.out_xlsx:
        _sr = parse_school_rank(a.school_rank, _subject) if a.school_rank and os.path.exists(a.school_rank) else {}
        _pt, _pr = {}, {}
        if a.prev_scores and os.path.exists(a.prev_scores):
            _pj = json.load(open(a.prev_scores, encoding="utf-8"))
            for _st in (_pj.get("students") or []):
                if _st.get("total") is not None:
                    _pt[_st.get("name")] = _st["total"]
        if a.prev_school_rank and os.path.exists(a.prev_school_rank):
            _pr = parse_school_rank(a.prev_school_rank, _subject)
        made.append(build_xlsx(d, manifest, a.out_xlsx, a.class_paper, student_specs,
                              a.answer_dir, a.answer_pdf, _sr, _pt, _pr, english_expert))
    for m in made:
        print(f"✅ {m}（{os.path.getsize(m) // 1024} KB）")
    if not made:
        print("⚠ 没有指定 --out-docx / --out-xlsx")
    return 0


if __name__ == "__main__":
    sys.exit(main())
