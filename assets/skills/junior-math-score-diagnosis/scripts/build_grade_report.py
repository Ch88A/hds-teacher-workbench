#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""三个年级数学月考：年级小题得分 + 班级小题得分 + 班级学情 -> Word / Excel / PPT。

数据来源：load_7net.py 产出的 scores-<年级>.json（已含 teacher/grade）。
不输出学生个人分数与排名，只到「年级 / 班级 / 题目」三层。
"""
from __future__ import annotations

import json
import os
import statistics
import sys
from datetime import datetime

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.table import WD_ALIGN_VERTICAL, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor as PRGB
from pptx.enum.chart import XL_CHART_TYPE, XL_LABEL_POSITION, XL_LEGEND_POSITION
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn as pqn
from pptx.util import Inches, Pt as PPt
from lxml import etree

BASE = ""
DATA = ""
OUT = ""
GRADES = ["七年级", "八年级", "九年级"]
GRADE_ORDER = {g: i for i, g in enumerate(GRADES)}
FULL = 150.0
PASS, GOOD, LOW, TOP = 90.0, 120.0, 60.0, 135.0
def _fl(x): return f"{round(float(x),1):g}"
def _crit():
    w = 5.0 * FULL / 150.0
    return [(max(0.0, PASS-w), PASS, '及格临界'), (max(0.0, GOOD-w), GOOD, '优秀临界'), (max(0.0, LOW-w), LOW, '低分临界')]
def _crit_range(i):
    lo, hi, _ = _crit()[i]
    return _fl(lo) + '–' + _fl(hi - 0.1)

TITLE = ""
SUBJ = "数学"
NAVY = (0x1F, 0x3B, 0x57)       # 标题/主文字（白底 11.5:1）
INK = (0x24, 0x30, 0x3B)        # 正文
GRAY = (0x5B, 0x67, 0x70)       # 次要文字（白底 5.8:1）
RED = (0xB4, 0x23, 0x18)        # 预警红（白底 6.6:1）
AMBER = (0x92, 0x40, 0x0E)      # 提醒棕（白底 6.4:1）
GREEN = (0x16, 0x65, 0x34)      # 正向绿（白底 7.1:1）
BLUE = (0x1D, 0x4E, 0xD8)


# ---------------------------------------------------------------- 数据

def pct(v):
    return None if v is None else round(v * 100, 1)


def pretty_class(n):
    """班级显示名统一成用户班级格式：九年级8班 / 九8班 -> 九（8）班；高一2班 -> 高一（2）班。"""
    import re as _re
    s = str(n or '').strip().replace(' ', '')
    m = _re.match(r'^(初?[一二三]|高[一二三]|[一二三四五六七八九]|[1-9]|1[0-2])年级?(?:[（(](\d{1,2})[）)]|(\d{1,2}))班?$', s)
    if not m:
        return s
    gp, no = m.group(1), m.group(2) or m.group(3)
    if gp.startswith('初'):
        gp = {'一': '七', '二': '八', '三': '九'}.get(gp[1], gp)
    elif gp.isdigit():
        gp = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'][int(gp)] if 1 <= int(gp) <= 9 else gp
    return f"{gp}（{int(no)}）班"


def load_grade(g):
    with open(os.path.join(DATA, f"scores-{g}.json"), "r", encoding="utf-8") as f:
        d = json.load(f)
    d["grade"] = g
    d["exam"] = d.get("exam") or {}
    for s in d["students"]:
        s["grade"] = g
        s["class"] = pretty_class(s.get("class"))
    return d


def item_key(it):
    return str(it["no"])


def stats_block(students, items):
    present = [s for s in students if not s.get("absent") and s.get("total") is not None]
    totals = [float(s["total"]) for s in present]
    n = len(totals)
    st = {
        "n": n, "absent": len(students) - n,
        "avg": round(statistics.fmean(totals), 1) if n else None,
        "median": round(statistics.median(totals), 1) if n else None,
        "max": max(totals) if n else None, "min": min(totals) if n else None,
        "stdev": round(statistics.pstdev(totals), 1) if n > 1 else 0.0,
        "pass_n": sum(1 for v in totals if v >= PASS),
        "good_n": sum(1 for v in totals if v >= GOOD),
        "low_n": sum(1 for v in totals if v < LOW),
        "top_n": sum(1 for v in totals if v >= TOP),
    }
    st["pass_rate"] = round(st["pass_n"] * 100 / n, 1) if n else None
    st["good_rate"] = round(st["good_n"] * 100 / n, 1) if n else None
    st["low_rate"] = round(st["low_n"] * 100 / n, 1) if n else None
    st["top_rate"] = round(st["top_n"] * 100 / n, 1) if n else None
    # 十分段
    tens = [0] * 15
    for v in totals:
        i = min(int(v // 10), 14)
        tens[i] += 1
    st["tens"] = tens
    st["peak"] = max(range(15), key=lambda i: tens[i])
    item_stats = []
    for it in items:
        no = item_key(it)
        vals = [(s.get("scores") or {}).get(no) for s in present]
        vals = [float(v) for v in vals if v is not None]
        avg = statistics.fmean(vals) if vals else None
        item_stats.append({
            "no": no, "full": float(it["full"]), "type": it.get("type") or "",
            "topic": it.get("topic") or (it.get("type") or "") + "题",
            "avg": round(avg, 2) if avg is not None else None,
            "rate": round(avg / float(it["full"]), 3) if avg is not None and it["full"] else None,
            "zero": sum(1 for v in vals if v <= 1e-9),
            "full_marks": sum(1 for v in vals if v >= float(it["full"]) - 1e-9),
            "answered": len(vals),
        })
    st["items"] = item_stats

    # ---- 试卷质量：难度 / 区分度 / 信度 / 分布形态 / 易中难结构
    if n >= 10:
        m = statistics.fmean(totals)
        m2 = sum((v - m) ** 2 for v in totals) / n
        m3 = sum((v - m) ** 3 for v in totals) / n
        m4 = sum((v - m) ** 4 for v in totals) / n
        sd = m2 ** 0.5
        var_sum = 0.0
        for x in item_stats:
            vals = [(s.get("scores") or {}).get(x["no"]) for s in present]
            vals = [float(v) for v in vals if v is not None]
            if len(vals) > 1:
                mm = statistics.fmean(vals)
                var_sum += sum((v - mm) ** 2 for v in vals) / len(vals)
        k = len(item_stats)
        alpha = k / (k - 1) * (1 - var_sum / (sd * sd)) if sd and k > 1 else 0
        ranked = sorted(present, key=lambda s: -(s.get("total") or 0))
        cut = max(1, int(len(ranked) * 0.27))
        top, bot = ranked[:cut], ranked[-cut:]
        ds, easy, mid, hard, easy_p, mid_p, hard_p = [], 0, 0, 0, 0, 0, 0
        for x in item_stats:
            p = x["rate"] or 0
            tp = sum((s.get("scores") or {}).get(x["no"]) or 0 for s in top) / cut / x["full"]
            bp = sum((s.get("scores") or {}).get(x["no"]) or 0 for s in bot) / cut / x["full"]
            ds.append(round(tp - bp, 2))
            if p >= 0.7:
                easy += 1; easy_p += x["full"]
            elif p >= 0.4:
                mid += 1; mid_p += x["full"]
            else:
                hard += 1; hard_p += x["full"]
        for x, dv in zip(item_stats, ds):
            x["discrimination"] = dv
        st["paper"] = {
            "P": round(m / FULL, 3), "sd": round(sd, 1),
            "cv": round(sd / m * 100, 1) if m else None,
            "skew": round(m3 / m2 ** 1.5, 2) if m2 else 0,
            "kurt": round(m4 / m2 ** 2 - 3, 2) if m2 else 0,
            "alpha": round(alpha, 2),
            "easy": easy, "mid": mid, "hard": hard,
            "easy_p": round(easy_p), "mid_p": round(mid_p), "hard_p": round(hard_p),
            "d_avg": round(statistics.fmean(ds), 2) if ds else None,
            "d_min": min(ds) if ds else None,
            "weak_items": [x["no"] for x in item_stats if (x.get("discrimination") or 0) < 0.2],
        }
    return st, present


def topic_table(item_stats):
    """按知识点聚合：失分总量、得分率、涉及题号。"""
    g = {}
    for x in item_stats:
        t = g.setdefault(x["topic"], {"topic": x["topic"], "full": 0.0, "got": 0.0,
                                      "lost": 0.0, "items": [], "zero": 0})
        t["full"] += x["full"]
        t["got"] += (x["avg"] or 0) * x["answered"]
        t["lost"] += (x["full"] - (x["avg"] or 0)) * x["answered"]
        t["items"].append(x["no"])
        t["zero"] += x["zero"]
    rows = []
    for t in g.values():
        base = t["got"] + t["lost"]
        n = _answered_of(item_stats)
        rows.append({"topic": t["topic"], "lost": round(t["lost"], 1),
                     "per": round(t["lost"] / n, 1),
                     "rate": round(t["got"] / base, 3) if base else None,
                     "full": t["full"], "items": t["items"], "zero": t["zero"]})
    rows.sort(key=lambda x: -x["lost"])
    return rows


def _answered_of(item_stats):
    return max((x.get("answered") or 1) for x in item_stats) if item_stats else 1


def half_lost(item_stats, k=30):
    rows = [x for x in item_stats if x["rate"] is not None and x["rate"] <= 0.5]
    rows.sort(key=lambda x: (x["rate"], -(x["full"] - (x["avg"] or 0)) * x["answered"]))
    out = []
    for x in rows[:k]:
        out.append({**x, "lost": round((x["full"] - (x["avg"] or 0)) * x["answered"], 1)})
    return out


def class_rows(d):
    items = d["items"]
    present_all = [s for s in d["students"] if not s.get("absent") and s.get("total") is not None]
    classes = sorted({s["class"] for s in d["students"] if s.get("class")},
                     key=lambda c: int("".join(ch for ch in c if ch.isdigit()) or 0))
    rows = []
    for c in classes:
        ss = [s for s in d["students"] if s.get("class") == c]
        st, present = stats_block(ss, items)
        teachers = sorted({s.get("teacher") or "" for s in ss if s.get("teacher")})
        st["class"] = c
        st["grade"] = d["grade"]
        st["teacher"] = "、".join(teachers) or "未标注"
        st["half"] = half_lost(st["items"])
        st["topics"] = topic_table(st["items"])
        st["near_pass"] = sum(1 for s in present if PASS > s["total"] >= PASS - 15)
        st["near_good"] = sum(1 for s in present if GOOD > s["total"] >= GOOD - 10)
        rows.append(st)
    rows.sort(key=lambda x: -(x["avg"] or 0))
    for i, r in enumerate(rows, 1):
        r["rank"] = i
        r["rank_total"] = len(rows)
    # 及格率排名（高→低）与低分率排名（低→高，越靠前越好）
    for key, attr, rev in (("pass_rate", "pass_rank", True), ("low_rate", "low_rank", False)):
        order = sorted(rows, key=lambda x: (-(x[key] or 0) if rev else (x[key] or 0)))
        for i, r in enumerate(order, 1):
            r[attr] = i
    # 按均分断层分层（相邻差 > 15 分视为换层）：分层编班的学校必须同层比
    layers, cur = [], []
    for r in rows:
        if cur and (cur[-1]["avg"] or 0) - (r["avg"] or 0) > 15:
            layers.append(cur)
            cur = []
        cur.append(r)
    if cur:
        layers.append(cur)
    for li, layer in enumerate(layers, 1):
        for r in layer:
            r["layer"] = li
            r["layer_n"] = len(layer)
    return rows, layers


# ---------------------------------------------------------------- 文案

def teach_focus(c, gst):
    """给一个班「主抓哪一部分 + 具体动作」，用本班与年级的得分率差值说话。"""
    grade_rate = {x["no"]: (x["rate"] or 0) for x in gst["items"]}
    half = c["half"]
    if half:
        # 按知识点聚合失分（没有知识点时退化为题型），主抓失分最重的板块
        groups = {}
        for x in half:
            groups.setdefault(x.get("topic") or (x["type"] or "解答") + "题", []).append(x)
        topic, items = max(groups.items(), key=lambda kv: sum(x["lost"] for x in kv[1]))
        picks = sorted(items, key=lambda x: x["rate"])[:4]
        nos = "、".join(x["no"] for x in picks)
        top = picks[0]
        r = (top["rate"] or 0) * 100
        gr = grade_rate.get(top["no"], 0) * 100
        zonal = any(x["type"] in ("选择", "填空") for x in picks[:2])
        target = min(85, int(r) + 20) if zonal else min(80, int(r) + 15)
        focus = f"{topic}（第{nos}题）"
        if zonal:
            action = (f"「{topic}」本班第{nos}题得分率 {r:.0f}%（年级 {gr:.0f}%）："
                      f"每天 10 分钟同类基础小测，错题当天面批，目标提到 {target}%。")
        else:
            action = (f"「{topic}」本班第{nos}题得分率 {r:.0f}%（年级 {gr:.0f}%）："
                      f"按步骤拆解，只做前两问，目标提到 {target}%；每次作业收前两问。")
    else:
        focus = "中档题与过程规范"
        action = "抓得分率 50%–70% 的中档题，练步骤完整与单位、答句。"

    if (c["pass_rate"] or 0) < (gst["pass_rate"] or 0):
        action += f" 保底：及格线下 15 分内 {c.get('near_pass', 0)} 人，作业只查前 15 题。"
    if (c["low_rate"] or 0) >= (gst["low_rate"] or 0):
        action += f" 低分 {c['low_n']} 人，先不碰压轴。"
    if (c["good_rate"] or 0) >= (gst["good_rate"] or 0) + 8:
        action += " 上游稳，可加 1 道压轴拆解。"
    return focus, action


def fmt_range(layer):
    hi = layer[0]["avg"]
    lo = layer[-1]["avg"]
    names = "、".join(c["class"].replace("年级", "") for c in layer)
    if len(layer) == 1:
        return f"{names}（{hi}）"
    return f"{names}（{lo}–{hi}）"


def advice_for(c, grade_st):
    adv = []
    half = c["half"]
    if half:
        head = half[:3]
        nos = "、".join(x["no"] for x in head)
        rates = "、".join(f"第{x['no']}题{pct(x['rate'])}%" for x in head)
        adv.append(f"【回炉】全班失分过半的题 {len(half)} 道，最重的是第 {nos} 题（{rates}）。"
                   f"用 1 课时只讲这几题：原题重做→变式 2 题→当堂检测，正确率要到 80%。")
    else:
        adv.append("【巩固】没有失分过半的题，按原节奏推进，重点保解答题的过程分。")
    if c["near_pass"]:
        adv.append(f"【保及格】{c['near_pass']} 人差 15 分以内到及格线：作业只查前 15 题，"
                   f"周五同结构小卷复测，目标及格人数再提 {max(1, c['near_pass'] // 3)} 人。")
    if c["near_good"] >= 2:
        adv.append(f"【冲优秀】{c['near_good']} 人距优秀线不足 10 分：每周 2 道中档解答题面批，"
                   f"重点查「设、列、解、答」四步是否写全。")
    if c["low_n"] and (c["low_rate"] or 0) > (grade_st["low_rate"] or 0):
        adv.append(f"【托底】低分 {c['low_n']} 人：只练选择前 8 题＋填空前 2 题＋解答第 1 题，"
                   f"每天 10 分钟，连续两周。")
    easy = [x for x in half if x["type"] in ("选择", "填空")]
    if easy:
        adv.append(f"【捡分】第{'、'.join(x['no'] for x in easy[:4])}题是客观题却失分过半，"
                   f"安排 15 分钟限时基础小测，这几分必须拿满。")
    if c["stdev"] and grade_st["stdev"] and c["stdev"] >= grade_st["stdev"] * 1.15:
        adv.append("【分层】班内分化大：作业分 A/B 两层，B 层只做基础题并面批，两层都当堂清。")
    return adv[:4]


def narrative(c, grade_st):
    d = (c["avg"] or 0) - (grade_st["avg"] or 0)
    shape = []
    if (c["low_rate"] or 0) - (grade_st["low_rate"] or 0) >= 8:
        shape.append("低分群体明显比年级厚")
    if (grade_st["good_rate"] or 0) - (c["good_rate"] or 0) >= 8:
        shape.append("优秀层偏薄")
    if c["stdev"] and grade_st["stdev"] and c["stdev"] >= grade_st["stdev"] * 1.15:
        shape.append("班内分化大")
    if not shape:
        shape.append("分布与年级基本同形")
    return (f"{c['class']}（{c['teacher']}）参考 {c['n']} 人，均分 {c['avg']}，"
            f"比年级均分（{grade_st['avg']}）{'高' if d >= 0 else '低'} {abs(d):.1f} 分，"
            f"班内第 {c['rank']}/{c['rank_total']}；及格 {c['pass_n']} 人（{c['pass_rate']}%）、"
            f"优秀 {c['good_n']} 人（{c['good_rate']}%）、低分 {c['low_n']} 人（{c['low_rate']}%）。"
            f"结构：{'，'.join(shape)}；人数最多在 {c['peak'] * 10}–{c['peak'] * 10 + 10} 分段"
            f"（{c['tens'][c['peak']]} 人）。")


# ---------------------------------------------------------------- Word

def set_run(run, text, size=9, bold=False, color=None, east="宋体"):
    run.text = str(text)
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.name = "Times New Roman"
    if color:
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
    c.text = ""
    p = c.paragraphs[0]
    p.alignment = {"center": WD_ALIGN_PARAGRAPH.CENTER, "left": WD_ALIGN_PARAGRAPH.LEFT,
                   "right": WD_ALIGN_PARAGRAPH.RIGHT}[align]
    p.paragraph_format.space_before = Pt(1)
    p.paragraph_format.space_after = Pt(1)
    r = p.add_run()
    set_run(r, text, size, bold, color)
    c.vertical_alignment = WD_ALIGN_VERTICAL.CENTER


def shade(c, fill):
    tcPr = c._tc.get_or_add_tcPr()
    for old in tcPr.findall(qn("w:shd")):
        tcPr.remove(old)
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    tcPr.append(shd)


def para(doc, text="", size=9.5, bold=False, color=None, align=None, before=3, after=3):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(before)
    p.paragraph_format.space_after = Pt(after)
    p.paragraph_format.line_spacing = 1.3
    if align == "center":
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    if text:
        r = p.add_run()
        set_run(r, text, size, bold, color)
    return p


def h1(doc, text):
    p = para(doc, text, 13, True, NAVY, before=12, after=5)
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


def h2(doc, text):
    p = para(doc, text, 10.5, True, NAVY, before=8, after=3)
    p.paragraph_format.keep_with_next = True
    return p


def table(doc, headers, rows, widths, size=8.5, head_fill="007A8F", row_h=None):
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
        trPr = t.rows[-1]._tr.get_or_add_trPr()
        cs = OxmlElement("w:cantSplit")
        cs.set(qn("w:val"), "true")
        trPr.append(cs)
        for i, (v, w) in enumerate(zip(row, widths)):
            cells[i].width = Cm(w)
            if isinstance(v, tuple):
                txt, kw = v
                cell(cells[i], txt, size, kw.get("bold", False), kw.get("color"), kw.get("align", "center"))
            else:
                cell(cells[i], v, size)
    return t


def keep_table_together(t):
    """让整张表尽量不被分页拆开（只对短表用，长表会留大片空白）。"""
    for r in t.rows[:-1]:
        for c in r.cells:
            for p in c.paragraphs:
                p.paragraph_format.keep_with_next = True
    return t


def build_docx(data, out):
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

    para(doc, (TITLE + " · " if TITLE else "") + f"初中{SUBJ}质量分析", 19, True, NAVY, "center", before=0, after=2)
    para(doc, f"{' / '.join(g['grade'] for g in data)}｜满分 {FULL:g}｜逐题得分 + 逐班失分分析｜不列学生个人分数",
         9.5, False, GRAY, "center", after=2)
    total = sum(g["stats"]["n"] for g in data)
    para(doc, f"参考 {total} 人｜{len(data)} 个年级｜{sum(len(g['classes']) for g in data)} 个教学班"
              f"｜生成时间 {datetime.now().strftime('%Y-%m-%d %H:%M')}", 8.5, False, GRAY, "center", after=6)

    h1(doc, f"一、{' / '.join(g['grade'] for g in data)}总体情况")
    rows = []
    for g in data:
        s = g["stats"]
        rows.append([g["grade"], len(g["classes"]), s["n"], s["avg"], s["median"], s["max"], s["min"],
                     f"{s['pass_n']}（{s['pass_rate']}%）", f"{s['good_n']}（{s['good_rate']}%）",
                     f"{s['low_n']}（{s['low_rate']}%）", s["stdev"]])
    table(doc, ["年级", "班数", "人数", "均分", "中位数", "最高", "最低", "及格（率）",
                "优秀（率）", "低分（率）", "标准差"], rows,
          [2.0, 1.3, 1.4, 1.5, 1.6, 1.4, 1.4, 3.0, 3.0, 3.0, 1.5])
    best = max(data, key=lambda g: g["stats"]["avg"] or 0)
    worst = min(data, key=lambda g: g["stats"]["avg"] or 0)
    para(doc, f"均分最高 {best['grade']}（{best['stats']['avg']}），最低 {worst['grade']}"
              f"（{worst['stats']['avg']}），差 {(best['stats']['avg'] or 0) - (worst['stats']['avg'] or 0):.1f} 分。"
              f"及格率最高 {max(data, key=lambda g: g['stats']['pass_rate'] or 0)['grade']}，"
              f"低分率最高 {max(data, key=lambda g: g['stats']['low_rate'] or 0)['grade']}。", 9, False, GRAY)

    h1(doc, "二、试卷质量分析（先看卷子，再看学生）")
    para(doc, "难度 P = 均分 ÷ 满分（0.55–0.65 合适）；区分度用高低分组 27% 法；信度用 Cronbach α；"
              "易中难按单题 P 值划分（≥0.7 易、0.4–0.7 中、<0.4 难）。", 8.5, False, GRAY)
    rows = []
    for g in data:
        q = g["stats"].get("paper") or {}
        rows.append([g["grade"], f"{g['stats']['avg']}／{FULL:g}", q.get("P"), q.get("cv"),
                     f"{q.get('skew'):+.2f}" if q.get("skew") is not None else "—",
                     f"{q.get('kurt'):+.2f}" if q.get("kurt") is not None else "—",
                     q.get("alpha"), f"{q.get('easy')}:{q.get('mid')}:{q.get('hard')}",
                     f"{round((q.get('easy_p') or 0)/FULL*100)}:{round((q.get('mid_p') or 0)/FULL*100)}:{round((q.get('hard_p') or 0)/FULL*100)}",
                     f"{q.get('d_avg')}（最低 {q.get('d_min')}）"])
    table(doc, ["年级", "均分/满分", "难度 P", "变异系数 CV%", "偏度", "峰度", "信度 α",
                "易:中:难（题数）", "易:中:难（占比%）", "区分度均值（最低）"], rows,
          [1.7, 2.4, 1.5, 2.3, 1.4, 1.4, 1.4, 3.0, 3.0, 3.6])
    for g in data:
        q = g["stats"].get("paper") or {}
        bad = [x for x in g["stats"]["items"] if (x.get("discrimination") or 0) < 0.2]
        txt = (f"{g['grade']}：P={q.get('P')}，"
               + ("偏难" if (q.get("P") or 0) < 0.55 else ("偏易" if (q.get("P") or 0) > 0.65 else "难度合适"))
               + f"；易中难分值比 {q.get('easy_p')}:{q.get('mid_p')}:{q.get('hard_p')}"
               + f"；信度 α={q.get('alpha')}；区分度均值 {q.get('d_avg')}。")
        if (q.get("P") or 0) < 0.55:
            txt += " 卷子偏难，低分率里有相当部分来自命题难度，不宜全部归因于学生或教师。"
        if bad:
            txt += f" 区分度 <0.2 的题：第{'、'.join(x['no'] for x in bad)}题（对总分区分弱，建议复盘命题）。"
        para(doc, txt, 8.6, False, None, after=2)

    h1(doc, "三、逐题得分" if len(data) == 1 else "三、逐年级小题得分")
    para(doc, "题号 11-14 为填空题合并计分（20 分）；得分率 = 年级均分 ÷ 该题满分；知识点按原卷逐题对应。",
         8.5, False, GRAY)
    for g in data:
        h2(doc, f"{g['grade']}（{g['stats']['n']} 人，均分 {g['stats']['avg']}，满分 {FULL:g}）")
        rows = []
        for x in g["stats"]["items"]:
            rows.append([x["no"], x["type"] or "—", x.get("topic") or "—", f"{x['full']:g}",
                         f"{x['avg']:g}" if x["avg"] is not None else "—",
                         f"{pct(x['rate'])}%", x["zero"], x["full_marks"]])
        table(doc, ["题号", "题型", "知识点", "满分", "年级均分", "得分率", "零分人数", "满分人数"], rows,
              [1.6, 1.6, 5.6, 1.4, 2.2, 1.9, 2.1, 2.1])
        # 板块失分
        h3 = para(doc, f"{g['grade']}板块失分（按失分总量排序）", 9.2, True, NAVY, before=5, after=2)
        h3.paragraph_format.keep_with_next = True
        trows = [[t["topic"], "、".join(t["items"]), f"{t['lost']:g}", f"{t['per']:g}",
                  f"{pct(t['rate'])}%", t["zero"]] for t in g["stats"]["topics"]]
        table(doc, ["知识点板块", "涉及题号", "板块失分（合计）", "人均失分", "得分率", "零分人次"], trows,
              [6.6, 8.2, 3.0, 2.2, 2.2, 2.2])

    h1(doc, "四、同年级班级对比（人数 / 均分 / 及格率 / 低分率）")
    for g in data:
        h2(doc, f"{g['grade']}（年级：{g['stats']['n']} 人，均分 {g['stats']['avg']}，"
                f"及格率 {g['stats']['pass_rate']}%，低分率 {g['stats']['low_rate']}%）")
        rows = []
        for c in g["classes"]:
            dv = (c["avg"] or 0) - (g["stats"]["avg"] or 0)
            rows.append([c["class"], c["teacher"], f"{c['n']}",
                         c["avg"], f"{c['rank']}",
                         f"{c['pass_n']}／{c['pass_rate']}%", f"{c['pass_rank']}",
                         f"{c['low_n']}／{c['low_rate']}%", f"{c['low_rank']}",
                         f"{dv:+.1f}"])
        rows.append([("年级平均", {"bold": True}), "—", str(g["stats"]["n"]),
                     (str(g["stats"]["avg"]), {"bold": True}), "—",
                     f"{g['stats']['pass_n']}／{g['stats']['pass_rate']}%", "—",
                     f"{g['stats']['low_n']}／{g['stats']['low_rate']}%", "—", "—"])
        table(doc, ["班级", "任教老师", "考试人数", "均分", "均分排名",
                    "及格（人数／率）", "及格率排名", "低分（人数／率）", "低分率排名", "与年级差"],
              rows, [2.9, 2.2, 1.7, 1.5, 1.7, 3.2, 2.0, 3.2, 2.0, 1.7])
        for c in doc.tables[-1].rows[-1].cells:
            shade(c, "E6F4F7")
        keep_table_together(doc.tables[-1])
        para(doc, "注：均分/及格率排名越靠前越好（1 = 最好）；低分率排名按低分率从低到高排（1 = 低分最少）。",
             8, False, GRAY, after=4)

        para(doc, "班级学情（一句话）：", 9, True, NAVY, before=5, after=2)
        for c in g["classes"]:
            top = "、".join(x["no"] for x in c["half"][:3])
            tail = (f"失分过半 {len(c['half'])} 道，先讲第 {top} 题"
                    if c["half"] else "没有失分过半的题，重点保过程分")
            para(doc, f"· {c['class']}（{c['teacher']}）：考试 {c['n']} 人，均分 {c['avg']}（第 {c['rank']}），"
                      f"及格 {c['pass_n']} 人（{c['pass_rate']}%，第 {c['pass_rank']}），"
                      f"低分 {c['low_n']} 人（{c['low_rate']}%，第 {c['low_rank']}）；{tail}。", 8.6, after=1)

        para(doc, "班级教学建议（主抓哪一部分）：", 9, True, NAVY, before=6, after=2)
        trows = []
        for c in g["classes"]:
            focus, action = teach_focus(c, g["stats"])
            trows.append([c["class"], focus, action])
        table(doc, ["班级", "主抓板块", "具体动作"], trows, [3.2, 8.0, 14.6], size=8.4)

        if len(g.get("layers") or []) > 1:
            desc = "；".join(
                f"第{i}层 {fmt_range(layer)}（{len(layer)} 个班）" for i, layer in enumerate(g["layers"], 1))
            para(doc, f"注：按均分断层可分为 {len(g['layers'])} 层——{desc}。"
                      f"班际差距主要反映生源分层时，应看同层对比与增值，不宜直接当作教师差异。", 8.5, False, GRAY)

    h1(doc, "五、逐班学情（只讲失分过半的题）")
    para(doc, "失分过半 = 该题全班得分率 ≤ 50%。表内只列这些题，按得分率从低到高；"
              "没有则说明全卷得分率都在 50% 以上。", 8.5, False, GRAY)
    for g in data:
        for c in g["classes"]:
            p = para(doc, f"{c['class']}｜{c['teacher']}｜均分 {c['avg']}｜班内 {c['rank']}/{c['rank_total']}",
                     10.5, True, NAVY, before=9, after=2)
            p.paragraph_format.keep_with_next = True
            para(doc, narrative(c, g["stats"]), 8.8)
            if c["half"]:
                rows = [[x["no"], x["type"] or "—", f"{x['full']:g}",
                         f"{x['avg']:g}" if x["avg"] is not None else "—",
                         f"{pct(x['rate'])}%", x["zero"], f"{x['lost']:g}"] for x in c["half"]]
                table(doc, ["题号", "题型", "满分", "班均", "得分率", "零分人数", "全班失分"], rows,
                      [1.8, 2.0, 1.8, 2.2, 2.2, 2.4, 2.4])
                para(doc, f"共 {len(c['half'])} 道题失分过半，合计失 "
                          f"{sum(x['lost'] for x in c['half']):g} 分，是下一节课的讲评清单。", 8.5, False, GRAY)
            else:
                para(doc, "本次没有全班失分过半的题，讲解重点放在得分率 50%–70% 的中档题。", 8.5, False, GRAY)
            for a in advice_for(c, g["stats"]):
                para(doc, "· " + a, 8.8, after=1)

    h1(doc, "说明")
    for n in [
        f"1. 统计口径：及格 ≥{PASS:g}（{FULL:g}×60%）、优秀 ≥{GOOD:g}（80%）、低分 <{LOW:g}（40%）；缺考不计入分母。",
        "2. 题号 11-14 为七天网络填空题合并列（20 分），无法拆到单题，分析时按一个板块看。",
        "3. 失分过半 = 全班得分率 ≤ 50%；「全班失分」= 该题满分 × 参考人数 − 实际得分合计。",
        "4. 报告含临界生名单（仅限内部教学使用），不含排名；个别辅导由任课教师线下掌握。",
        "5. 小题得分与总分已逐生校验，合计一致；题型/难度来自七天网络试题分析表。",
        "6. 班级均分差距较大时，先看是否为分层编班：分层校应在同层内比，"
        "并用「入口—出口」增值判断教学效果；跨层比较没有意义。",
    ]:
        para(doc, n, 8.2, False, GRAY, after=1)

    os.makedirs(os.path.dirname(os.path.abspath(out)) or ".", exist_ok=True)
    doc.save(out)
    return out


# ---------------------------------------------------------------- Excel

def append_critical_sheet(path, data):
    """工作簿追加「临界生名单」：到班到人到分。"""
    from openpyxl import load_workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    wb = load_workbook(path)
    if "临界生名单" in wb.sheetnames:
        del wb["临界生名单"]
    ws = wb.create_sheet("临界生名单")
    ws.append(["年级", "班级", "任教老师", "姓名", "分数", "临界类型"])
    cats = _crit()
    for g in data:
        for s in g["students"]:
            v = s.get("total")
            if v is None:
                continue
            for lo, hi, name in cats:
                if lo <= v < hi:
                    ws.append([g["grade"], s["class"], s.get("teacher", ""), s["name"], v, name])
    thin = Side(style="thin", color="BFBFBF")
    for row in ws.iter_rows():
        for c in row:
            c.border = Border(left=thin, right=thin, top=thin, bottom=thin)
            c.alignment = Alignment(horizontal="center", vertical="center")
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", start_color="007A8F")
    for col, w in zip("ABCDEF", [9, 12, 10, 12, 8, 12]):
        ws.column_dimensions[col].width = w
    ws.freeze_panes = "A2"
    wb.save(path)


def build_xlsx(data, out):
    wb = Workbook()
    wb.remove(wb.active)
    thin = Side(style="thin", color="BFBFBF")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    head = PatternFill("solid", start_color="1F3B57")
    hf = Font(color="FFFFFF", bold=True, size=10)
    wrap = Alignment(wrap_text=True, vertical="center")

    def sheet(title, headers, rows, widths):
        ws = wb.create_sheet(title)
        ws.append(headers)
        for i in range(1, len(headers) + 1):
            c = ws.cell(row=1, column=i)
            c.fill, c.font, c.border = head, hf, border
            c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        for r in rows:
            ws.append(r)
            for i in range(1, len(headers) + 1):
                ws.cell(row=ws.max_row, column=i).border = border
                ws.cell(row=ws.max_row, column=i).alignment = wrap
        for i, w in enumerate(widths, 1):
            ws.column_dimensions[get_column_letter(i)].width = w
        ws.freeze_panes = "A2"
        return ws

    rows = []
    for g in data:
        s = g["stats"]
        rows.append([g["grade"], len(g["classes"]), s["n"], s["avg"], s["median"], s["max"], s["min"],
                     s["stdev"], s["pass_n"], s["pass_rate"], s["good_n"], s["good_rate"],
                     s["low_n"], s["low_rate"]])
    sheet("年级总体", ["年级", "班数", "人数", "均分", "中位数", "最高", "最低", "标准差",
                       "及格人数", "及格率%", "优秀人数", "优秀率%", "低分人数", "低分率%"],
          rows, [10, 7, 7, 8, 8, 7, 7, 8, 9, 9, 9, 9, 9, 9])

    rows = []
    for g in data:
        for x in g["stats"]["items"]:
            rows.append([g["grade"], x["no"], x["type"], x.get("topic"), x["full"], x["avg"], x["rate"],
                         x["zero"], x["full_marks"], x["answered"]])
    ws = sheet("年级小题得分", ["年级", "题号", "题型", "知识点", "满分", "年级均分", "得分率",
                                "零分人数", "满分人数", "作答人数"],
               rows, [10, 8, 8, 24, 7, 9, 9, 9, 9, 9])
    for r in range(2, ws.max_row + 1):
        c = ws.cell(row=r, column=7)
        c.number_format = "0.0%"
        v = c.value or 0
        c.fill = PatternFill("solid", start_color="FFC7CE" if v < 0.5 else ("FFEB9C" if v < 0.7 else "E2EFDA"))

    rows = []
    for g in data:
        for c in g["classes"]:
            for x in c["items"]:
                rows.append([g["grade"], c["class"], c["teacher"], x["no"], x["type"], x.get("topic"),
                             x["full"], x["avg"], x["rate"], x["zero"]])
    ws = sheet("班级小题得分", ["年级", "班级", "任教老师", "题号", "题型", "知识点", "满分", "班均",
                                "得分率", "零分人数"],
               rows, [10, 12, 10, 8, 8, 24, 7, 8, 9, 9])
    for r in range(2, ws.max_row + 1):
        c = ws.cell(row=r, column=9)
        c.number_format = "0.0%"
        v = c.value or 0
        c.fill = PatternFill("solid", start_color="FFC7CE" if v < 0.5 else ("FFEB9C" if v < 0.7 else "E2EFDA"))

    rows = []
    for g in data:
        for c in g["classes"]:
            top = "、".join(x["no"] for x in c["half"][:3])
            note = (f"比年级{'高' if (c['avg'] or 0) >= (g['stats']['avg'] or 0) else '低'} "
                    f"{abs((c['avg'] or 0) - (g['stats']['avg'] or 0)):.1f} 分；"
                    + (f"失分过半 {len(c['half'])} 道，先讲第 {top} 题" if c["half"]
                       else "无失分过半题，重点保过程分"))
            rows.append([g["grade"], c["class"], c["teacher"], c["n"], c["avg"],
                         c["pass_n"], c["pass_rate"], c["pass_rank"],
                         c["low_n"], c["low_rate"], c["low_rank"],
                         c["good_n"], c["good_rate"],
                         round((c["avg"] or 0) - (g["stats"]["avg"] or 0), 1), c["rank"],
                         len(c["half"]), note])
    sheet("班级汇总", ["年级", "班级", "任教老师", "考试人数", "均分", "及格人数", "及格率%", "及格率排名",
                       "低分人数", "低分率%", "低分率排名", "优秀人数", "优秀率%", "与年级差", "均分排名",
                       "失分过半题数", "学情要点"],
          rows, [10, 12, 10, 9, 8, 9, 9, 10, 9, 9, 10, 9, 9, 9, 9, 12, 46])

    rows = []
    for g in data:
        for c in g["classes"]:
            for x in c["half"]:
                rows.append([g["grade"], c["class"], c["teacher"], x["no"], x["type"], x["full"],
                             x["avg"], x["rate"], x["zero"], x["lost"]])
    sheet("失分过半题", ["年级", "班级", "任教老师", "题号", "题型", "满分", "班均", "得分率", "零分人数", "全班失分"],
          rows, [10, 12, 10, 8, 8, 7, 8, 9, 9, 10])

    os.makedirs(os.path.dirname(os.path.abspath(out)) or ".", exist_ok=True)
    wb.save(out)
    return out


# ---------------------------------------------------------------- PPT

FONT = "微软雅黑"


# 学校统一 PPT 背景（来自用户提供的校方模板）：封面用原图，内容页用同一背景（去掉封面右下角日期/学校/汇报人，避免重复遮挡）。
_PPT_ASSET_DIR = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets'))
_PPT_BG = os.path.join(_PPT_ASSET_DIR, 'grade-report-bg.png')
_PPT_BG_CONTENT = os.path.join(_PPT_ASSET_DIR, 'grade-report-bg-content.png')


def _add_school_bg(slide, cover=False):
    p = _PPT_BG if cover else _PPT_BG_CONTENT
    if os.path.exists(p):
        slide.shapes.add_picture(p, 0, 0, width=Inches(13.333), height=Inches(7.5))



def _ea(run):
    rPr = run._r.get_or_add_rPr()
    ea = rPr.find(pqn("a:ea"))
    if ea is None:
        ea = etree.SubElement(rPr, pqn("a:ea"))
    ea.set("typeface", FONT)


def stext(slide, x, y, w, h, s, size=16, bold=False, color=INK,
          align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, line=1.15):
    if 6.5 <= size < 12:
        size = min(12.0, size * 1.12)
    box = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = box.text_frame
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = Inches(0.02)
    tf.vertical_anchor = anchor
    lines = s if isinstance(s, (list, tuple)) else [s]
    for i, t in enumerate(lines):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = align
        p.line_spacing = line
        r = p.add_run()
        r.text = str(t)
        r.font.size = PPt(size)
        r.font.bold = bold
        r.font.name = FONT
        r.font.color.rgb = PRGB(*color)
        _ea(r)
    return box


def srect(slide, x, y, w, h, fill=(0xF2, 0xF5, 0xF9), radius=True):
    from pptx.enum.shapes import MSO_SHAPE
    sp = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE if radius else MSO_SHAPE.RECTANGLE,
                                Inches(x), Inches(y), Inches(w), Inches(h))
    sp.fill.solid()
    sp.fill.fore_color.rgb = PRGB(*fill)
    sp.line.fill.background()
    sp.shadow.inherit = False
    spPr = sp._element.spPr
    for old in spPr.findall(pqn("a:effectLst")):
        spPr.remove(old)
    spPr.append(spPr.makeelement(pqn("a:effectLst"), {}))
    return sp


def sheader(slide, title, kicker=""):
    # 学校 logo 在左上角：标题从 logo 右侧起排，正文仍然从 0.62 起。
    srect(slide, 2.42, 0.34, 0.09, 0.56, BRAND, radius=False)
    stext(slide, 2.62, 0.26, 9.35, 0.72, title, 25, True, NAVY)
    if kicker:
        stext(slide, 2.64, 0.98, 9.35, 0.38, kicker, 11.3, False, GRAY)
    srect(slide, 0.62, 1.43, 12.1, 0.015, (0xD6, 0xDF, 0xEA), radius=False)


def sfooter(slide, page):
    # 底部彩色条属于学校模板背景；页码放右上角，避免压住背景。
    stext(slide, 12.12, 0.31, 0.58, 0.32, f"{page:02d}", 9.5, True, BRAND, PP_ALIGN.RIGHT)


def schart(slide, kind, x, y, w, h, cats, series, fmt="0.0", maxv=None, legend=None,
           ref_line=None, colors=None, red_below=50):
    cd = CategoryChartData()
    cd.categories = cats
    for name, vals in series:
        cd.add_series(name, vals)
    if ref_line is not None:
        cd.add_series(f"年级平均 {ref_line:g}", [ref_line] * len(cats))
    n_series = len(series) + (1 if ref_line is not None else 0)
    c = slide.shapes.add_chart(kind, Inches(x), Inches(y), Inches(w), Inches(h), cd).chart
    c.has_title = False
    c.font.size = PPt(11)
    c.font.name = FONT
    if (legend or ref_line is not None) and n_series > 1:
        c.has_legend = True
        c.legend.position = XL_LEGEND_POSITION.BOTTOM
        c.legend.include_in_layout = False
    else:
        c.has_legend = False
    p = c.plots[0]
    try:
        p.gap_width = 50
    except Exception:
        pass
    p.has_data_labels = True
    dl = p.data_labels
    dl.number_format = fmt
    dl.number_format_is_linked = False
    dl.font.size = PPt(10)
    try:
        if ref_line is not None:
            dl.position = XL_LABEL_POSITION.INSIDE_END
            dl.font.color.rgb = PRGB(0xFF, 0xFF, 0xFF)
            dl.font.bold = True
        else:
            dl.position = XL_LABEL_POSITION.OUTSIDE_END
    except Exception:
        pass
    if maxv:
        c.value_axis.maximum_scale = maxv
    c.value_axis.minimum_scale = 0
    c.value_axis.has_major_gridlines = True
    c.value_axis.major_gridlines.format.line.color.rgb = PRGB(0xE8, 0xED, 0xF2)
    for i, s in enumerate(c.series):
        palette = colors or [(0x0E, 0x74, 0x90), NAVY, AMBER, GREEN]
        col = palette[i % len(palette)]
        s.format.fill.solid()
        s.format.fill.fore_color.rgb = PRGB(*col)
        s.format.line.color.rgb = PRGB(*col)
        # 单系列柱图：<50% 的点标红，其余用主色
        if len(series) == 1 and i == 0 and red_below is not None:
            try:
                for j, p in enumerate(list(s.points)):
                    p.format.fill.solid()
                    p.format.fill.fore_color.rgb = PRGB(
                        *(RED if (series[0][1][j] < 50) else (0x0E, 0x74, 0x90)))
            except Exception:
                pass
    if ref_line is not None:
        _make_ref_line(c, ref_line)
    return c


def _make_ref_line(chart, value):
    """把最后一个序列改成一条横向虚线（年级平均线），与柱图共轴。"""
    from lxml import etree
    from pptx.oxml.ns import qn as _qn
    plot = chart._chartSpace.chart.plotArea
    bar = plot.find(_qn("c:barChart"))
    if bar is None:
        return
    sers = bar.findall(_qn("c:ser"))
    if len(sers) < 2:
        return
    ser = sers[-1]
    spPr = ser.find(_qn("c:spPr"))
    if spPr is None:
        spPr = etree.SubElement(ser, _qn("c:spPr"))
    for child in list(spPr):
        spPr.remove(child)
    etree.SubElement(spPr, _qn("a:noFill"))
    ln = etree.SubElement(spPr, _qn("a:ln"))
    ln.set("w", str(int(1.5 * 12700)))
    fill = etree.SubElement(ln, _qn("a:solidFill"))
    clr = etree.SubElement(fill, _qn("a:srgbClr"))
    clr.set("val", "B42318")
    alpha = etree.SubElement(clr, _qn("a:alpha"))
    alpha.set("val", "70000")
    dash = etree.SubElement(ln, _qn("a:prstDash"))
    dash.set("val", "dash")
    marker = etree.Element(_qn("c:marker"))
    sym = etree.SubElement(marker, _qn("c:symbol"))
    sym.set("val", "none")
    ser.insert(list(ser).index(spPr) + 1, marker)

    bar.remove(ser)
    line = etree.Element(_qn("c:lineChart"))
    g = etree.SubElement(line, _qn("c:grouping"))
    g.set("val", "standard")
    vc = etree.SubElement(line, _qn("c:varyColors"))
    vc.set("val", "0")
    line.append(ser)
    mk = etree.SubElement(line, _qn("c:marker"))
    mk.set("val", "0")
    sm = etree.SubElement(line, _qn("c:smooth"))
    sm.set("val", "0")
    for ax in bar.findall(_qn("c:axId")):
        n = etree.SubElement(line, _qn("c:axId"))
        n.set("val", ax.get("val"))
    idx = list(plot).index(bar)
    plot.insert(idx, line)


_LAYOUT = None
HEAD_FILL = (0x00, 0x7A, 0x8F)   # 表头底色（白字 5.0:1，投影也清楚）
_TPL_MODE = False
BRAND = (0x00, 0x7A, 0x8F)
BRAND_LINE = (0x00, 0x9D, 0xC1)  # 细装饰线，不承载文字


def _slide(prs, cover=False):
    s = prs.slides.add_slide(_LAYOUT or prs.slide_layouts[6])
    _add_school_bg(s, cover=cover)
    return s


def _set_shape_text(sh, text):
    tf = sh.text_frame
    if tf.paragraphs and tf.paragraphs[0].runs:
        tf.paragraphs[0].runs[0].text = text
        for r in tf.paragraphs[0].runs[1:]:
            r.text = ""
    else:
        tf.text = text


def _fill_template_cover(cover, data, title=""):
    import re as _re
    today = datetime.now().strftime("%Y.%m.%d")
    for sh in cover.shapes:
        if not sh.has_text_frame:
            continue
        t = sh.text_frame.text.strip()
        if _re.fullmatch(r"\d{4}\.\d{2}\.\d{2}", t):
            _set_shape_text(sh, today)
        elif t.startswith("汇报人"):
            _set_shape_text(sh, f"汇报人：{SUBJ}备课组")
    grades = " / ".join(g["grade"] for g in data)
    total = sum(g["stats"]["n"] for g in data)
    stext(cover, 0.9, 1.7, 11.4, 0.45, f"初中{SUBJ} · 考后质量分析", 15, False, GRAY)
    stext(cover, 0.9, 2.2, 11.4, 1.0, title or "质量分析", 38, True, NAVY)
    stext(cover, 0.9, 3.35, 11.4, 0.5, f"{grades} · {SUBJ} · 逐年级小题 + 逐班失分诊断", 16, False, GRAY)
    stext(cover, 0.9, 3.95, 11.4, 0.4,
          f"{total} 人｜{sum(len(g['classes']) for g in data)} 个教学班｜满分 {FULL:g}", 12, False, GRAY)


def _open_template(path):
    """用模板做底：保留封面，删掉示例页，返回母版里的内容版式（带页脚标语）。"""
    prs = Presentation(path)
    cover = prs.slides[0]
    lst = prs.slides._sldIdLst
    for sld in list(lst)[1:]:
        prs.part.drop_rel(sld.rId)
        lst.remove(sld)
    layout = None
    for l in prs.slide_layouts:
        if l.name == "标题幻灯片":
            layout = l
            break
    if layout is None:
        layout = prs.slide_layouts[6]
    return prs, cover, layout


def slide_bands(prs, data, page):
    """分数段分布：看结构，不只看均分。"""
    s = _slide(prs)
    _bhi, _b2, _b3, _b4 = FULL * 0.8, FULL * 0.7, FULL * 0.6, FULL * 0.4
    sheader(s, "分数段分布", f"同一卷同一标尺：≥{_fl(_bhi)} / {_fl(_b2)}–{_fl(_bhi)} / {_fl(_b3)}–{_fl(_b2)} / {_fl(_b4)}–{_fl(_b3)} / <{_fl(_b4)}（占比 %）")
    _bhi, _b2, _b3, _b4 = FULL * 0.8, FULL * 0.7, FULL * 0.6, FULL * 0.4
    bands = [(_bhi, 999, '≥' + _fl(_bhi)), (_b2, _bhi, _fl(_b2) + '–' + _fl(_bhi)), (_b3, _b2, _fl(_b3) + '–' + _fl(_b2)), (_b4, _b3, _fl(_b4) + '–' + _fl(_b3)), (0, _b4, '<' + _fl(_b4))]
    cats = [g["grade"] for g in data]
    series = []
    for _, _, name in bands:
        series.append((name, []))
    for g in data:
        tot = [x["total"] for x in g["students"] if x.get("total") is not None]
        n = len(tot) or 1
        for (lo, hi, name), ser in zip(bands, series):
            ser[1].append(round(sum(1 for v in tot if lo <= v < hi) / n * 100, 1))
    if len(data) == 1:
        # 单一年级：直接画五个分数段的占比柱，信息更清楚，不画一根占满的堆叠柱。
        one = series[0][1] if series else []
        schart(s, XL_CHART_TYPE.COLUMN_CLUSTERED, 0.62, 1.55, 12.1, 4.0, [b[2] for b in bands],
               [("占比%", [ser[1][0] for ser in series])], fmt="0.0", maxv=100, legend=False,
               colors=[(0x0E, 0x74, 0x90)], red_below=None)
    else:
        schart(s, XL_CHART_TYPE.COLUMN_STACKED, 0.62, 1.55, 12.1, 4.0, cats, series, fmt="0.0", maxv=100,
               legend=True, colors=[(0x0E, 0x74, 0x90), NAVY, GREEN, AMBER, RED], red_below=None)
    notes = []
    for g in data:
        tot = [x["total"] for x in g["students"] if x.get("total") is not None]
        n = len(tot) or 1
        low = sum(1 for v in tot if v < _b4) / n * 100
        mid = sum(1 for v in tot if _b4 <= v < _b3) / n * 100
        notes.append(f"{g['grade']}：<{_fl(_b4)} 占 {low:.1f}%，{_fl(_b4)}–{_fl(_b3)} 占 {mid:.1f}%")
    stext(s, 0.66, 5.72, 12.0, 0.5, "结构：" + "；".join(notes), 11.2, False, INK)
    stext(s, 0.66, 6.3, 12.0, 0.6,
          [f"怎么用：<{_fl(_b4)} 段大 → 先补基础、降难度、抓作业完成；{_fl(_b4)}–{_fl(_b3)} 段大 → 提中档题得分率，重点在「会而不对」。",
           "两段都大 → 分层作业：基础组做课本例题变式，提升组做中档综合，别用同一套卷子。"],
          10.2, False, GRAY, line=1.3)
    sfooter(s, page)
    return page + 1


def slide_critical(prs, data, page):
    """临界生：最值得盯的一批人。"""
    s = _slide(prs)
    sheader(s, "临界生", "差一点就及格/优秀的人，是最容易转化的教学增量")
    x0, y0, w = 0.62, 1.55, 12.1
    colw = [1.6, 3.2, 3.2, 3.2]
    srect(s, x0, y0, w, 0.38, HEAD_FILL, radius=False)
    cx = x0
    for htxt, cw in zip(["年级", "及格临界（" + _crit_range(0) + "）", "优秀临界（" + _crit_range(1) + "）", "低分临界（" + _crit_range(2) + "）"], colw):
        stext(s, cx + 0.05, y0 + 0.07, cw - 0.1, 0.26, htxt, 9.2, True, (0xFF, 0xFF, 0xFF), PP_ALIGN.CENTER)
        cx += cw
    for i, g in enumerate(data):
        tot = [x["total"] for x in g["students"] if x.get("total") is not None]
        _c0, _c1, _c2 = _crit()
        p1 = sum(1 for v in tot if _c0[0] <= v < _c0[1])
        p2 = sum(1 for v in tot if _c1[0] <= v < _c1[1])
        p3 = sum(1 for v in tot if _c2[0] <= v < _c2[1])
        ry = y0 + 0.38 + i * 0.55
        if i % 2 == 1:
            srect(s, x0, ry, w, 0.55, (0xF7, 0xF9, 0xFC), radius=False)
        vals = [g["grade"], f"{p1} 人（{p1/len(tot)*100:.1f}%）" if tot else "—",
                f"{p2} 人（{p2/len(tot)*100:.1f}%）" if tot else "—",
                f"{p3} 人（{p3/len(tot)*100:.1f}%）" if tot else "—"]
        cx = x0
        for j, (v, cw) in enumerate(zip(vals, colw)):
            stext(s, cx + 0.05, ry + 0.12, cw - 0.1, 0.3, v, 10.6, j == 0, INK, PP_ALIGN.CENTER)
            cx += cw
    stext(s, 0.66, 3.42, 12.0, 0.45, "怎么用：把及格临界生列成名单，每人盯 2–3 个必考题型；优秀临界生加一道压轴小问。", 11.2, False, NAVY)
    cats = [g["grade"] for g in data]
    s1, s2, s3 = [], [], []
    for g in data:
        tot = [x["total"] for x in g["students"] if x.get("total") is not None]
        _c0, _c1, _c2 = _crit()
        s1.append(sum(1 for v in tot if _c0[0] <= v < _c0[1]))
        s2.append(sum(1 for v in tot if _c1[0] <= v < _c1[1]))
        s3.append(sum(1 for v in tot if _c2[0] <= v < _c2[1]))
    schart(s, XL_CHART_TYPE.COLUMN_CLUSTERED, 0.62, 3.95, 12.1, 2.35, cats,
           [("及格临界", s1), ("优秀临界", s2), ("低分临界", s3)], fmt="0", legend=True, red_below=None)
    stext(s, 0.66, 6.42, 12.0, 0.6,
          [f"优先转化顺序：低分临界（{_crit_range(2)}）→ 及格临界（{_crit_range(0)}）→ 优秀临界（{_crit_range(1)}）。",
           "转化一个及格临界生 ≈ 班级及格率 +1.5～2 个百分点，比追平均分更划算。"], 9.8, False, GRAY, line=1.25)
    sfooter(s, page)
    return page + 1


def slide_topics(prs, g, page):
    """知识点板块失分：按主题聚合，看该讲什么。"""
    s = _slide(prs)
    st = g["stats"]
    sheader(s, f"{g['grade']}知识点板块失分", "人均失分 = 该板块满分 − 人均得分；按人均失分从高到低")
    tops = st.get("topics") or []
    tops = sorted(tops, key=lambda t: -(t.get("per") or 0))[:6]
    if tops:
        cats = [t["topic"] for t in tops]
        vals = [round(t.get("per") or 0, 1) for t in tops]
        schart(s, XL_CHART_TYPE.BAR_CLUSTERED, 0.55, 1.55, 12.2, 3.6, cats,
               [("人均失分", vals)], fmt="0.0", legend=False, red_below=None)
        lines = [f"{t['topic']}：人均失 {t.get('per'):g} 分（得分率 {pct(t.get('rate'))}%）" for t in tops[:4]]
        stext(s, 0.66, 5.35, 12.0, 0.9, ["该先讲：" + "；".join(lines[:2]), "其次：" + "；".join(lines[2:])],
              10.6, False, INK, line=1.4)
        stext(s, 0.66, 6.15, 12.0, 0.5, "动作：每个板块配 1 组基础变式 + 1 组中档综合，当堂检测得分率是否过 60%。", 9.5, False, GRAY)
    else:
        stext(s, 0.66, 1.7, 12.0, 0.5, "本题库没有知识点标注（缺试题卷），板块失分暂缺。", 11, False, GRAY)
    sfooter(s, page)
    return page + 1


def _cls_stats(students, full=150.0):
    by = {}
    for s in students:
        if s.get("total") is None:
            continue
        by.setdefault(s["class"], []).append(s["total"])
    out = {}
    for c, v in by.items():
        n = len(v)
        out[c] = {"n": n, "avg": round(sum(v) / n, 1),
                  "pass": round(sum(1 for x in v if x >= FULL * 0.6) / n * 100, 1),
                  "low": round(sum(1 for x in v if x < FULL * 0.4) / n * 100, 1)}
    return out


def slide_compare(prs, data, prev, page):
    """与上次考试对比：均分/及格率变化 + 班级排名变化。"""
    s = _slide(prs)
    sheader(s, "与上次考试对比", "同年级同口径：均分、及格率、低分率的变化；班级排名按本次与上次各自年级内排名相减")
    x0, y0, w = 0.62, 1.5, 12.1
    colw = [1.5, 2.6, 2.6, 2.6, 2.6]
    srect(s, x0, y0, w, 0.38, HEAD_FILL, radius=False)
    cx = x0
    for htxt, cw in zip(["年级", "均分（上次→本次）", "及格率（上次→本次）", "低分率（上次→本次）", "一句话"], colw):
        stext(s, cx + 0.04, y0 + 0.07, cw - 0.08, 0.26, htxt, 9.4, True, (0xFF, 0xFF, 0xFF), PP_ALIGN.CENTER)
        cx += cw
    for i, g in enumerate(data):
        pg = prev.get(g["grade"])
        cur = g["stats"]
        ry = y0 + 0.38 + i * 0.62
        if i % 2 == 1:
            srect(s, x0, ry, w, 0.62, (0xF7, 0xF9, 0xFC), radius=False)
        if not pg:
            vals = [g["grade"], f"{cur['avg']}", f"{cur['pass_rate']}%", f"{cur['low_rate']}%", "无上次数据"]
            colors = [INK] * 5
        else:
            ps = pg["stats"]
            d_avg = round(cur["avg"] - ps["avg"], 1)
            d_pass = round(cur["pass_rate"] - ps["pass_rate"], 1)
            d_low = round(cur["low_rate"] - ps["low_rate"], 1)
            sign = lambda x: ("+" if x > 0 else "") + f"{x:g}"
            msg = []
            msg.append("均分" + ("上升" if d_avg > 0.5 else ("下降" if d_avg < -0.5 else "持平")))
            msg.append("及格率" + ("上升" if d_pass > 1 else ("下降" if d_pass < -1 else "持平")))
            vals = [g["grade"], f"{ps['avg']} → {cur['avg']}（{sign(d_avg)}）",
                    f"{ps['pass_rate']}% → {cur['pass_rate']}%（{sign(d_pass)}pt）",
                    f"{ps['low_rate']}% → {cur['low_rate']}%（{sign(d_low)}pt）", "、".join(msg)]
            colors = [INK, GREEN if d_avg >= 0 else RED, GREEN if d_pass >= 0 else RED,
                      RED if d_low > 0 else GREEN, INK]
        cx = x0
        for j, (v, cw) in enumerate(zip(vals, colw)):
            stext(s, cx + 0.04, ry + 0.14, cw - 0.08, 0.34, str(v), 10.4, j <= 3, colors[j], PP_ALIGN.CENTER)
            cx += cw

    # 班级排名变化：按年级列出上升/下降最多的班
    lines = []
    for g in data:
        pg = prev.get(g["grade"])
        if not pg:
            continue
        cur_rank = {c["class"]: c["rank"] for c in g["classes"]}
        prev_list = sorted(pg["classes"], key=lambda c: -c["avg"])
        prev_rank = {c["class"]: i + 1 for i, c in enumerate(prev_list)}
        moves = []
        for c in cur_rank:
            if c in prev_rank:
                moves.append((cur_rank[c] - prev_rank[c], c))
        up = [f"{c}(↑{d})" for d, c in sorted(moves)[:2] if d < 0]
        down = [f"{c}(↓{-d})" for d, c in sorted(moves, reverse=True)[:2] if d > 0]
        lines.append(f"{g['grade']}：上升 " + ("、".join(up) or "—") + "；下降 " + ("、".join(down) or "—"))
    stext(s, 0.66, 3.72, 12.0, 0.42, "班级排名变化（括号内为名次变化）", 11.6, True, NAVY)
    stext(s, 0.66, 4.15, 12.0, 1.2, lines, 10.6, False, INK, line=1.45)
    stext(s, 0.66, 5.45, 12.0, 0.8,
          ["怎么用：均分上升但及格率不升 → 提优了没补差；及格率升、低分率也升 → 中间层被拉下来了。",
           "排名变化只看趋势，班额小（50 人左右）时 1–2 个名次波动属正常。"], 10.2, False, GRAY, line=1.35)
    sfooter(s, page)
    return page + 1


def slide_class_critical(prs, g, page):
    """每班临界生：直接派给班主任。"""
    s = _slide(prs)
    st = g["stats"]
    sheader(s, f"{g['grade']}各班临界生", "差一点就及格/优秀的人，按班列出来")
    x0, y0, w = 0.62, 1.5, 12.1
    colw = [2.6, 1.4, 2.9, 2.9, 2.1]
    srect(s, x0, y0, w, 0.36, HEAD_FILL, radius=False)
    cx = x0
    for htxt, cw in zip(["班级", "人数", "及格临界 " + _crit_range(0), "优秀临界 " + _crit_range(1), "低分临界 " + _crit_range(2)], colw):
        stext(s, cx + 0.04, y0 + 0.06, cw - 0.08, 0.26, htxt, 9.4, True, (0xFF, 0xFF, 0xFF), PP_ALIGN.CENTER)
        cx += cw
    rows = []
    for c in g["classes"]:
        tot = [x["total"] for x in g["students"] if x.get("total") is not None and x["class"] == c["class"]]
        _c0, _c1, _c2 = _crit()
        p1 = sum(1 for v in tot if _c0[0] <= v < _c0[1])
        p2 = sum(1 for v in tot if _c1[0] <= v < _c1[1])
        p3 = sum(1 for v in tot if _c2[0] <= v < _c2[1])
        rows.append([c["class"].replace("年级", "") + " " + c["teacher"], c["n"], f"{p1} 人（{p1/len(tot)*100:.1f}%）" if tot else "—",
                     f"{p2} 人（{p2/len(tot)*100:.1f}%）" if tot else "—",
                     f"{p3} 人（{p3/len(tot)*100:.1f}%）" if tot else "—"])
    n = len(rows)
    rh = 0.36 if n > 9 else 0.42
    for i, r in enumerate(rows):
        ry = y0 + 0.36 + i * rh
        if i % 2 == 1:
            srect(s, x0, ry, w, rh, (0xF7, 0xF9, 0xFC), radius=False)
        cx = x0
        for j, (v, cw) in enumerate(zip(r, colw)):
            stext(s, cx + 0.04, ry + 0.05, cw - 0.08, rh - 0.06, str(v), 10.0, j == 0, INK, PP_ALIGN.CENTER)
            cx += cw
    stext(s, 0.66, 6.45, 12.0, 0.4, "动作：每班把及格临界生名单交给班主任，任课教师认领 2–3 个必考题型，两周后复测。", 10.5, False, GRAY)
    sfooter(s, page)
    return page + 1


def slide_critical_names(prs, g, cat, page):
    """每个年级每个临界段一页：按班列出姓名与分数。"""
    lo, hi, label, hint = cat
    s = _slide(prs)
    names = {}
    for x in g["students"]:
        v = x.get("total")
        if v is None or not (lo <= v < hi):
            continue
        names.setdefault(x["class"], []).append((x["name"], v))
    total = sum(len(v) for v in names.values())
    sheader(s, f"{g['grade']}临界生名单 · {label}",
            f"共 {total} 人；按班列出姓名与分数，仅限内部教学使用")
    classes = sorted(names, key=lambda c: (-len(names[c]), c))
    cols = [classes[: (len(classes) + 1) // 2], classes[(len(classes) + 1) // 2:]]
    for ci, col in enumerate(cols):
        x = 0.62 + ci * 6.2
        y = 1.55
        for c in col:
            tea = next((z.get("teacher") for z in g["students"] if z["class"] == c and z.get("teacher")), "")
            arr = sorted(names[c], key=lambda z: -z[1])
            stext(s, x, y, 5.9, 0.3, f"{c.replace('年级', '')}（{tea}）", 11, True, NAVY)
            body = "、".join(f"{n} {v:g}" for n, v in arr)
            lines = max(1, (len(body) // 34) + 1)
            stext(s, x, y + 0.33, 5.9, lines * 0.3, body, 9.2, False, INK, line=1.3)
            y += 0.36 + lines * 0.31 + 0.12
    stext(s, 0.62, 6.62, 12.2, 0.3, hint, 9.2, False, GRAY)
    sfooter(s, page)
    return page + 1


def _critical_names(g, lo, hi):
    names = {}
    for x in g["students"]:
        v = x.get("total")
        if v is None or not (lo <= v < hi):
            continue
        names.setdefault(x["class"], []).append((x["name"], v))
    return names


_FONT_CACHE = {}


def _text_lines(body, size_pt, width_cm):
    """按微软雅黑度量估算行数（返回行数）。"""
    try:
        from PIL import ImageFont
        if "f" not in _FONT_CACHE:
            _FONT_CACHE["f"] = ImageFont.truetype(r"C:\Windows\Fonts\msyh.ttc", 100)
        f = _FONT_CACHE["f"]
        w_pt = f.getlength(body) * size_pt / 100.0
        return max(1, int(w_pt / (width_cm * 28.35) * 1.02) + 1)
    except Exception:
        return max(1, len(body) // 30 + 1)


def _pack_tokens(tokens, per_line=30):
    lines, cur = [], ""
    for tok in tokens:
        if len(cur) + len(tok) <= per_line:
            cur += tok
        else:
            if cur:
                lines.append(cur)
            cur = tok
    if cur:
        lines.append(cur)
    return [ln.lstrip("；、").rstrip("、；") for ln in lines]


def slide_critical_cat(prs, g, cat, page):
    """兼容旧接口：单独一段一页（不再默认使用）。"""
    return _slide_critical_one(prs, g, [cat], page)


def _crit_by_class(prs, g, page, part=0):
    """按班罗列：每班一段，列及格/优秀/低分；每页 4 个班。"""
    s = _slide(prs)
    buckets = {}
    for lo, hi, nm in _crit():
        short = nm.replace('临界', '')
        for c, arr in _critical_names(g, lo, hi).items():
            buckets.setdefault(c, {})[short] = sorted(arr, key=lambda z: -z[1])
    classes = sorted(buckets, key=lambda c: int("".join(ch for ch in c if ch.isdigit()) or 0))
    total = sum(len(v) for d in buckets.values() for v in d.values())
    chunk = 4
    parts = [classes[i:i + chunk] for i in range(0, len(classes), chunk)] or [[]]
    part = min(part, len(parts) - 1)
    sel = parts[part]
    sheader(s, f"{g['grade']}临界生名单（按班）", f"全年级 {total} 人；本页第 {part + 1}/{len(parts)} 组，仅限内部教学使用")
    y = 1.48
    for c in sel:
        tea = next((z.get("teacher") for z in g["students"] if z["class"] == c and z.get("teacher")), "")
        n = sum(len(v) for v in buckets[c].values())
        stext(s, 0.55, y, 12.2, 0.28, f"【{c.replace('年级', '')}】{tea}　共 {n} 人", 11.0, True, NAVY)
        y += 0.31
        for short in ("及格", "优秀", "低分"):
            if short not in buckets[c]:
                continue
            arr = buckets[c][short]
            tokens = [f"{nm}{v:g}、" if j < len(arr) - 1 else f"{nm}{v:g}" for j, (nm, v) in enumerate(arr)]
            lines = _pack_tokens(tokens, 40)
            stext(s, 0.72, y, 1.35, 0.24, short, 9.4, True, (0x0E, 0x74, 0x90))
            stext(s, 2.05, y, 10.7, len(lines) * 0.26, "\n".join(lines), 9.4, False, INK, line=1.05)
            y += len(lines) * 0.26 + 0.04
        y += 0.10
    stext(s, 0.55, 6.78, 12.2, 0.2, "动作：班主任按名单逐人认领目标题型；及格临界保基础、优秀临界冲压轴、低分临界先补计算。", 8.6, False, GRAY)
    sfooter(s, page)
    return page + 1


def build_pptx(data, out, template=None, title="", prev=None):
    global _LAYOUT, HEAD_FILL, _TPL_MODE
    # 学校统一模板背景：封面用用户提供的原图；内容页沿用同一背景（去掉只属于封面的日期/学校/汇报人，防止正文压字）。
    _LAYOUT = None
    _TPL_MODE = False
    HEAD_FILL = BRAND
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    grades = " / ".join(g["grade"] for g in data)
    total = sum(g["stats"]["n"] for g in data)
    n_classes = sum(len(g["classes"]) for g in data)

    # 封面：直接铺学校原图；标题放在左侧留白区，避开左上 logo 和右下日期/学校/汇报人。
    s = _slide(prs, cover=True)
    stext(s, 0.92, 1.33, 9.4, 0.42, f"初中{SUBJ} · 考后质量分析", 14.5, True, BRAND)
    srect(s, 0.94, 1.88, 0.76, 0.06, BRAND, radius=False)
    cover_main = (TITLE or "").strip() or (title.split(" · ")[0] if title else "质量分析")
    stext(s, 0.9, 2.02, 9.85, 1.0, cover_main, 36 if len(cover_main) <= 18 else 30, True, NAVY)
    sub_cover = (f"{SUBJ}质量分析 · 逐题得分 + 逐班失分诊断 + 试卷质量" if len(data) == 1
                 else f"{grades} · {SUBJ} · 逐年级小题 + 逐班失分诊断")
    stext(s, 0.92, 3.42, 9.7, 0.52, sub_cover, 17, False, GRAY)
    stext(s, 0.92, 4.04, 9.7, 0.42, f"{total} 人｜{n_classes} 个教学班｜满分 {FULL:g}", 12.5, False, NAVY)
    stext(s, 0.92, 6.48, 7.6, 0.34, "只到年级/班级/题目，不列学生个人分数", 9.5, False, GRAY)

    page = 2

    # 总体
    s = _slide(prs)
    grade_span = " / ".join(g["grade"] for g in data)
    sheader(s, f"{grade_span}总体", f"同一标尺：及格 ≥{PASS:g}、优秀 ≥{GOOD:g}、低分 <{LOW:g}")
    if len(data) == 1:
        # 单个年级（只分析用户所在年级）：顶部 KPI 卡片 + 三率横向条形图 + 年级画像，避免单柱大图显得空。
        g = data[0]
        st = g["stats"]
        cards = [("参考人数", f"{st['n']} 人", BRAND), ("均分", str(st['avg']), NAVY), ("及格率", f"{st['pass_rate']}%", GREEN),
                 ("优秀率", f"{st['good_rate']}%", BRAND), ("低分率", f"{st['low_rate']}%", RED),
                 ("最高 / 最低", f"{st['max']} / {st['min']}", NAVY)]
        gap0 = 0.14; cw0 = (12.1 - gap0 * (len(cards) - 1)) / len(cards)
        for i, (lab, val, col) in enumerate(cards):
            x = 0.62 + i * (cw0 + gap0)
            soft = (0xFD, 0xF3, 0xF2) if i == 4 else (0xF2, 0xF8, 0xFA)
            srect(s, x, 1.6, cw0, 1.12, soft)
            srect(s, x + 0.16, 1.73, 0.34, 0.045, col, radius=False)
            stext(s, x + 0.16, 1.82, cw0 - 0.28, 0.3, lab, 9.2, False, GRAY)
            stext(s, x + 0.16, 2.13, cw0 - 0.28, 0.44, val, 21 if i != 5 else 16.5, True, col)
        stext(s, 0.62, 2.92, 6.0, 0.32, "三项比例（占参考人数）", 11, True, NAVY)
        schart(s, XL_CHART_TYPE.BAR_CLUSTERED, 0.5, 3.22, 6.05, 2.55, ["及格率", "优秀率", "低分率"],
               [("占比%", [st['pass_rate'] or 0, st['good_rate'] or 0, st['low_rate'] or 0])],
               fmt="0.0", maxv=100, legend=False, red_below=None)
        # 右侧：年级画像（数据密度高，但保持 4 行短句，不溢出版面）
        srect(s, 6.92, 3.22, 5.8, 2.55, (0xF7, 0xFA, 0xFC))
        tot = [x["total"] for x in g["students"] if x.get("total") is not None]
        lowp = sum(1 for v in tot if v < LOW) / (len(tot) or 1) * 100
        midp = sum(1 for v in tot if LOW <= v < PASS) / (len(tot) or 1) * 100
        stext(s, 7.14, 3.4, 5.35, 0.35, "年级画像", 12.5, True, NAVY)
        stext(s, 7.14, 3.85, 5.35, 1.65, [
            f"· 参考 {st['n']} 人（缺考 {st.get('absent', 0)} 人），共 {len(g['classes'])} 个教学班；年级均分 {st['avg']} / {FULL:g}。",
            f"· 中位数 {st['median']}，标准差 {st['stdev']}，最高 {st['max']}、最低 {st['min']}；低分占比 {lowp:.1f}%，{LOW:g}–{PASS:g} 分段占 {midp:.1f}%。",
            f"· 及格 {st['pass_n']} 人（{st['pass_rate']}%）、优秀 {st['good_n']} 人（{st['good_rate']}%）、低分 {st['low_n']} 人（{st['low_rate']}%）。",
        ], 10.2, False, INK, line=1.45)
        stext(s, 0.62, 6.12, 12.1, 0.42, "看结构、看班级、看题目：后续依次展开分数段、临界生、班级对比、试卷质量与逐题失分诊断。", 10.0, False, GRAY)
    else:
        for i, g in enumerate(data):
            st = g["stats"]
            x = 0.62 + i * 4.1
            srect(s, x, 1.6, 3.9, 1.55, (0xF2, 0xF5, 0xF9))
            stext(s, x + 0.2, 1.7, 3.5, 0.4, g["grade"], 13, True, NAVY)
            stext(s, x + 0.2, 2.05, 1.8, 0.6, f"{st['avg']}", 26, True, NAVY)
            stext(s, x + 0.2, 2.6, 3.4, 0.35, f"均分｜及格率 {st['pass_rate']}%｜低分率 {st['low_rate']}%",
                  10, False, GRAY)
        rows = []
        for g in data:
            st = g["stats"]
            rows.append([g["grade"], len(g["classes"]), st["n"], st["avg"], st["pass_rate"],
                         st["good_rate"], st["low_rate"], st["max"], st["min"]])
        cats = [r[0] for r in rows]
        schart(s, XL_CHART_TYPE.COLUMN_CLUSTERED, 0.62, 3.35, 12.1, 3.25, cats,
               [("及格率%", [r[4] for r in rows]), ("优秀率%", [r[5] for r in rows]),
                ("低分率%", [r[6] for r in rows])], maxv=100, legend=True)
    sfooter(s, page); page += 1

    page = slide_bands(prs, data, page)
    page = slide_critical(prs, data, page)
    if prev and any(g["grade"] in prev for g in data):
        page = slide_compare(prs, data, prev, page)

    # 试卷质量
    s = _slide(prs)
    sheader(s, "试卷质量", "难度 P、区分度、信度 α、易中难结构：先判断卷子，再谈学生")
    x0, y0, w = 0.5, 1.55, 12.3
    colw = [1.1, 1.9, 1.15, 1.55, 1.0, 1.0, 1.1, 1.9, 1.6]
    srect(s, x0, y0, w, 0.36, HEAD_FILL, radius=False)
    cx = x0
    for htxt, cw in zip(["年级", "均分/满分", "难度 P", "变异系数 CV", "偏度", "峰度", "信度 α",
                         "易:中:难（占比%）", "区分度均值"], colw):
        stext(s, cx + 0.04, y0 + 0.06, cw - 0.08, 0.26, htxt, 8.6, True, (0xFF, 0xFF, 0xFF), PP_ALIGN.CENTER)
        cx += cw
    for i, g in enumerate(data):
        q = g["stats"].get("paper") or {}
        ry = y0 + 0.36 + i * 0.55
        if i % 2 == 1:
            srect(s, x0, ry, w, 0.55, (0xF7, 0xF9, 0xFC), radius=False)
        vals = [g["grade"], f"{g['stats']['avg']} / {FULL:g}", q.get("P"),
                f"{q.get('cv')}%", (f"{q.get('skew'):+.2f}" if q.get('skew') is not None else "—"), (f"{q.get('kurt'):+.2f}" if q.get('kurt') is not None else "—"), q.get("alpha"),
                f"{round((q.get('easy_p') or 0)/FULL*100)}:{round((q.get('mid_p') or 0)/FULL*100)}:{round((q.get('hard_p') or 0)/FULL*100)}",
                f"{q.get('d_avg')}（{q.get('d_min')}）"]
        cx = x0
        for j, (v, cw) in enumerate(zip(vals, colw)):
            col = INK
            if j == 2 and (q.get("P") or 0) < 0.55:
                col = RED
            stext(s, cx + 0.04, ry + 0.1, cw - 0.08, 0.3, str(v), 8.8, j == 0, col, PP_ALIGN.CENTER)
            cx += cw
    y = 1.55 + 0.36 + len(data) * 0.55 + 0.35
    notes = []
    for g in data:
        q = g["stats"].get("paper") or {}
        p = q.get("P") or 0
        tag = "偏难" if p < 0.55 else ("偏易" if p > 0.65 else "难度合适")
        notes.append(f"{g['grade']}：P={q.get('P')}（{tag}）、α={float(q.get('alpha') or 0):.2f}、"
                     f"易中难={round((q.get('easy_p') or 0)/FULL*100)}:"
                     f"{round((q.get('mid_p') or 0)/FULL*100)}:{round((q.get('hard_p') or 0)/FULL*100)}%、"
                     f"区分度均值 {q.get('d_avg')}（最低 {q.get('d_min')}）")
    stext(s, 0.6, y, 12.2, 0.4, "读卷结论", 11.5, True, NAVY)
    stext(s, 0.6, y + 0.35, 12.2, 1.6, [f"· {x}" for x in notes], 10.6, False, INK, line=1.35)
    concl = []
    for g in data:
        q = g["stats"].get("paper") or {}
        pv = q.get("P") or 0
        tg = "偏难" if pv < 0.55 else ("偏易" if pv > 0.65 else "难度合适")
        concl.append(f"{g['grade']}：P={pv}（{tg}）、α={float(q.get('alpha') or 0):.2f}；"
                     f"易中难={round((q.get('easy_p') or 0)/FULL*100)}:"
                     f"{round((q.get('mid_p') or 0)/FULL*100)}:{round((q.get('hard_p') or 0)/FULL*100)}%；"
                     f"区分度均值 {q.get('d_avg')}（最低 {q.get('d_min')}）。")
    if len(data) == 1:
        concl.append("教学建议：把「没学会」和「没学过/超进度」分开，别把命题难度算到学生头上。")
    else:
        concl.append("跨年级只作参考：不同年级生源与进度不同；教学建议要把「没学会」和「没学过/超进度」分开，别把命题难度算到学生头上。")
    concl_y = (y + 1.35) if len(data) == 1 else 5.55
    stext(s, 0.6, concl_y, 12.2, 0.95, concl, 10.1, False, NAVY, line=1.36)
    stext(s, 0.6, (concl_y + 1.0) if len(data) == 1 else 6.5, 12.2, 0.5,
          "P<0.55 偏难：低分率高有命题因素；P>0.65 偏易：区分度会下降，排名要谨慎看。", 9, False, GRAY)
    sfooter(s, page); page += 1

    # 每年级小题得分率
    for g in data:
        s = _slide(prs)
        st = g["stats"]
        sheader(s, f"{g['grade']}逐题得分率", f"{st['n']} 人｜均分 {st['avg']}｜"
                                                   f"低于 50% 的题用红色标出")
        items = st["items"]
        cats = [x["no"] for x in items]
        vals = [round((x["rate"] or 0) * 100, 1) for x in items]
        schart(s, XL_CHART_TYPE.COLUMN_CLUSTERED, 0.62, 1.55, 12.1, 3.8, cats,
               [("得分率%", vals)], fmt="0.0", maxv=100)
        half = [x for x in items if (x["rate"] or 1) <= 0.5]
        msg = ("失分过半：" + "、".join(f"第{x['no']}题 {pct(x['rate'])}%" for x in half)) if half \
            else "没有失分过半的题"
        stext(s, 0.66, 5.45, 12.0, 0.6, msg, 12.5, True, RED if half else GREEN)
        low = sorted(items, key=lambda x: x["rate"] if x["rate"] is not None else 1)[:3]
        stext(s, 0.66, 6.05, 12.0, 0.6,
              "最需要讲的三题：" + "；".join(
                  f"第{x['no']}题（{x['topic']}，{x['full']:g}分，得分率 {pct(x['rate'])}%，"
                  f"{x['zero']} 人零分）" for x in low), 10.0, False, GRAY)
        top_t = "；".join(f"{t['topic']}人均失 {t['per']:g} 分" for t in st["topics"][:2])
        stext(s, 0.66, 6.6, 12.0, 0.35, "板块失分最重：" + top_t, 10.2, False, (0x1F, 0x3B, 0x57))
        sfooter(s, page); page += 1
        page = slide_topics(prs, g, page)

    # 每年级：对比表（含排名）+ 学情
    for g in data:
        s = _slide(prs)
        sheader(s, f"{g['grade']}各班对比", "人数 / 均分 / 及格率 / 低分率，括号内为年级内排名")
        cats = [c["class"].replace("年级", "") for c in g["classes"]]
        schart(s, XL_CHART_TYPE.COLUMN_CLUSTERED, 0.5, 1.55, 6.2, 3.35, cats,
               [("班均分", [c["avg"] for c in g["classes"]])], fmt="0.0", maxv=FULL,
               legend=True, ref_line=g["stats"]["avg"])
        x0, y0, w = 6.95, 1.6, 5.85
        colw = [2.15, 0.62, 1.05, 1.02, 0.98]
        srect(s, x0, y0, w, 0.33, HEAD_FILL, radius=False)
        cx = x0
        for htxt, cw in zip(["班级/老师", "人数", "均分(名)", "及格率(名)", "低分率(名)"], colw):
            stext(s, cx + 0.03, y0 + 0.04, cw - 0.06, 0.26, htxt, 9.2, True, (0xFF, 0xFF, 0xFF), PP_ALIGN.CENTER)
            cx += cw
        for i, c in enumerate(g["classes"]):
            ry = y0 + 0.33 + i * 0.315
            if i % 2 == 1:
                srect(s, x0, ry, w, 0.315, (0xF7, 0xF9, 0xFC), radius=False)
            vals = [c["class"].replace("年级", "") + " " + c["teacher"], c["n"], f"{c['avg']} ({c['rank']})",
                    f"{c['pass_rate']}% ({c['pass_rank']})", f"{c['low_rate']}% ({c['low_rank']})"]
            cx = x0
            for j, (v, cw) in enumerate(zip(vals, colw)):
                col = INK
                if j == 4 and (c["low_rate"] or 0) >= (g["stats"]["low_rate"] or 0):
                    col = RED
                stext(s, cx + 0.03, ry + 0.03, cw - 0.06, 0.27, str(v), 9.4, j == 0, col,
                      PP_ALIGN.CENTER if j else PP_ALIGN.LEFT)
                cx += cw

        weak = sorted(g["classes"], key=lambda c: (c["pass_rate"] or 0))[:3]
        stext(s, 0.55, 5.05, 12.3, 0.3,
              f"{g['grade']}学情：及格率最低 " + "、".join(
                  f"{c['class']}（{c['pass_rate']}%，第{c['pass_rank']}）" for c in weak), 10.5, True, RED)
        lows = sorted(g["classes"], key=lambda c: -(c["low_rate"] or 0))[:3]
        stext(s, 0.55, 5.42, 12.3, 0.6,
              "低分率最高：" + "、".join(
                  f"{c['class']} {c['low_rate']}%（{c['teacher']}，第{c['low_rank']}）" for c in lows)
              + "；失分过半题最多：" + "、".join(
                  f"{c['class']} {len(c['half'])} 道" for c in
                  sorted(g["classes"], key=lambda c: -len(c["half"]))[:3]), 10.2, False, GRAY)
        if len(g.get("layers") or []) > 1:
            stext(s, 0.55, 6.1, 12.3, 0.6,
                  f"按均分断层可分 {len(g['layers'])} 层（" + "；".join(
                      fmt_range(l) for l in g["layers"]) + "）。分层编班先同层比，再看入口—出口增值。",
                  9.8, False, GRAY)
        sfooter(s, page); page += 1

        page = slide_class_critical(prs, g, page)
        _parts = 2 if len({c for lo, hi, _n in _crit() for c in _critical_names(g, lo, hi)}) <= 8 else 3
        for _p in range(_parts):
            page = _crit_by_class(prs, g, page, _p)

    # 每年级：教学建议（主抓哪一部分）
    for g in data:
        s = _slide(prs)
        sheader(s, f"{g['grade']}班级教学建议", "主抓板块 = 该班失分最重的知识点；动作落到每天做什么")
        x0, y0, w = 0.5, 1.55, 12.35
        colw = [1.55, 3.5, 7.3]
        srect(s, x0, y0, w, 0.35, HEAD_FILL, radius=False)
        cx = x0
        for htxt, cw in zip(["班级", "主抓板块", "具体动作"], colw):
            stext(s, cx + 0.05, y0 + 0.06, cw - 0.1, 0.26, htxt, 9.5, True, (0xFF, 0xFF, 0xFF), PP_ALIGN.CENTER)
            cx += cw
        n = len(g["classes"])
        rh = 0.46 if n > 9 else 0.5
        for i, c in enumerate(g["classes"]):
            focus, action = teach_focus(c, g["stats"])
            ry = y0 + 0.35 + i * rh
            if i % 2 == 1:
                srect(s, x0, ry, w, rh, (0xF7, 0xF9, 0xFC), radius=False)
            stext(s, x0 + 0.05, ry + 0.07, colw[0] - 0.1, rh - 0.1, c["class"].replace("年级", ""), 9, True,
                  INK, PP_ALIGN.CENTER)
            stext(s, x0 + colw[0] + 0.05, ry + 0.06, colw[1] - 0.1, rh - 0.08, focus, 8.8, True, NAVY)
            stext(s, x0 + colw[0] + colw[1] + 0.05, ry + 0.05, colw[2] - 0.1, rh - 0.06, action, 8.4, False,
                  INK, PP_ALIGN.LEFT)
        sfooter(s, page); page += 1
    # 行动
    s = _slide(prs)
    sheader(s, "共性问题与四周行动", "每条都可检测：谁做、做什么、怎么算做到了")
    rows = [
        ("第 1 周", "备课组", "按本年级「失分过半」的题集体备课，统一讲法与例题", "同题异构 + 当堂检测"),
        ("第 1 周", "任课教师", "本班失分过半题原题重做，收齐批改", "重做正确率 ≥ 80%"),
        ("第 2 周", "任课教师", "每天 10 分钟基础小测（选择前 8 + 填空前 2）", "小测均分 ≥ 85%"),
        ("第 3 周", "备课组", "同结构变式卷限时训练（选择填空 35 分钟）", "基础题得分率 +5pt"),
        ("第 4 周", "年级组", "回看数据：低分人数、及格率、失分过半题数", "低分人数下降 ≥ 20%"),
    ]
    for i, r in enumerate(rows):
        ry = 1.65 + i * 0.62
        srect(s, 0.62, ry, 12.1, 0.55, (0xF7, 0xF9, 0xFC) if i % 2 else (0xF2, 0xF5, 0xF9), radius=False)
        stext(s, 0.72, ry + 0.12, 1.4, 0.35, r[0], 10, True, NAVY)
        stext(s, 2.1, ry + 0.12, 1.6, 0.35, r[1], 10, False, GRAY)
        stext(s, 3.7, ry + 0.12, 6.4, 0.35, r[2], 10, False, INK)
        stext(s, 10.2, ry + 0.12, 2.4, 0.35, r[3], 10, False, GREEN)
    stext(s, 0.62, 5.35, 12.1, 1.2,
          [f"数据口径：失分过半 = 该班该题得分率 ≤ 50%；最大失分板块 = 满分 × 人数 − 实得；均分、及格率、低分率均按 {FULL:g} 分制（及格 {PASS:g}、优秀 {GOOD:g}、低分 {LOW:g}）。",
           "分层编班的年级先同层比、再看入口—出口增值；本报告到年级/班级/题目/临界生名单四层，名单仅限内部教学使用。"],
          10, False, GRAY, line=1.45)
    sfooter(s, page)

    prs.save(out)
    return out


# ---------------------------------------------------------------- main

def main(argv=None):
    import argparse
    import glob

    ap = argparse.ArgumentParser(description="多班/多年级质量分析：Word + Excel + PPT")
    ap.add_argument("--data-dir", required=True,
                    help="放 scores-<年级>.json 的目录（load_7net.py / load_scores.py 的产出）")
    ap.add_argument("--out-dir", help="输出目录，默认 data-dir 的上一级")
    ap.add_argument("--grades", help="年级列表，逗号分隔；默认按目录里 scores-*.json 自动识别")
    ap.add_argument("--template", help="PPT 模板（默认 assets/template.pptx，存在就用）")
    ap.add_argument("--no-template", action="store_true", help="不用模板，用纯色封面")
    ap.add_argument("--title", default="", help="报告标题（默认取数据里的考试名）")
    ap.add_argument("--prev-dir", help="上一次考试的 data 目录（含 scores-<年级>.json），用于进退步对比")
    ap.add_argument("--prefix", default="质量分析", help="输出文件名前缀")
    ap.add_argument("--save-history", metavar="DIR",
                    help="分析完把本次各年级存成快照，供下次对比（建议 history）")
    ap.add_argument("--full-score", type=float, default=150.0)
    ap.add_argument("--pass-line", type=float, default=90.0)
    ap.add_argument("--good-line", type=float, default=120.0)
    ap.add_argument("--low-line", type=float, default=60.0)
    a = ap.parse_args(argv)

    global DATA, OUT, GRADES, GRADE_ORDER, FULL, PASS, GOOD, LOW, TOP
    DATA = os.path.abspath(a.data_dir)
    OUT = os.path.abspath(a.out_dir or os.path.dirname(DATA))
    if a.grades:
        GRADES = [x.strip() for x in a.grades.split(",") if x.strip()]
    else:
        found = []
        for p in glob.glob(os.path.join(DATA, "scores-*.json")):
            name = os.path.basename(p)[len("scores-"):-len(".json")]
            if name not in ("1", "2", "3", "4", "5"):
                found.append(name)
        order = {"七": 1, "八": 2, "九": 3}
        GRADES = sorted(found, key=lambda x: (order.get(x[0], 9), x))
    if not GRADES:
        raise SystemExit(f"{DATA} 下没有 scores-*.json")
    GRADE_ORDER = {g: i for i, g in enumerate(GRADES)}
    FULL, PASS, GOOD, LOW = a.full_score, a.pass_line, a.good_line, a.low_line
    TOP = round(FULL * 0.9, 1)

    data = [load_grade(g) for g in GRADES]
    global TITLE, SUBJ
    TITLE = (a.title or (data[0].get("exam") or {}).get("name") or "").strip()
    SUBJ = str((data[0].get("exam") or {}).get("subject") or "数学").strip() or "数学"
    _exam_full = float((data[0].get("exam") or {}).get("full_score") or 0)
    if _exam_full and (abs(a.full_score - 150.0) < 0.01 or abs(_exam_full - a.full_score) < 0.01):
        FULL = _exam_full
        PASS, GOOD, LOW, TOP = round(FULL * 0.6, 1), round(FULL * 0.8, 1), round(FULL * 0.4, 1), round(FULL * 0.9, 1)
    for d in data:
        st, _ = stats_block(d["students"], d["items"])
        st["topics"] = topic_table(st["items"])
        d["stats"] = st
        d["classes"], d["layers"] = class_rows(d)
    total = sum(d["stats"]["n"] for d in data)
    print(f"数据：{len(data)} 个年级，{sum(len(d['classes']) for d in data)} 个班，{total} 人")
    for d in data:
        st = d["stats"]
        print(f"  {d['grade']}：{st['n']} 人｜均分 {st['avg']}｜及格 {st['pass_rate']}%"
              f"｜优秀 {st['good_rate']}%｜低分 {st['low_rate']}%")

    tag = GRADES[0] if len(GRADES) == 1 else ("".join(g[0] for g in GRADES) + f"{len(GRADES)}年级")
    stem = f"{a.prefix}-{tag}"
    docx_out = os.path.join(OUT, stem + ".docx")
    xlsx_out = os.path.join(OUT, stem + ".xlsx")
    pptx_out = os.path.join(OUT, stem + ".pptx")
    build_docx(data, docx_out)
    build_xlsx(data, xlsx_out)
    append_critical_sheet(xlsx_out, data)
    tpl = None
    if not a.no_template:
        tpl = a.template or os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                         "..", "assets", "template.pptx")
    title = ""
    if TITLE:
        title = TITLE + " · " + SUBJ + "质量分析"
    elif tpl:
        name = (data[0].get("exam") or {}).get("name") or ""
        for g in GRADES:
            name = name.replace(g, "")
        title = (name.strip(" ·-") + " · " + SUBJ + "质量分析") if name.strip(" ·-") else (SUBJ + "质量分析")
    prev = {}
    if a.prev_dir:
        for g in GRADES:
            pp = os.path.join(a.prev_dir, f"scores-{g}.json")
            if os.path.isfile(pp):
                prev[g] = json.load(open(pp, encoding="utf-8"))
                prev[g]["grade"] = g
                prev[g]["exam"] = prev[g].get("exam") or {}
                for s0 in prev[g].get("students", []):
                    s0["class"] = pretty_class(s0.get("class"))
                prev[g]["stats"], _prev_present = stats_block(prev[g]["students"], prev[g]["items"])
                prev[g]["classes"], prev[g]["layers"] = class_rows(prev[g])
    build_pptx(data, pptx_out, template=tpl, title=title, prev=prev)
    for p in (docx_out, xlsx_out, pptx_out):
        print(f"✅ {p}（{os.path.getsize(p) // 1024} KB）")

    if a.save_history:
        import snapshot as snap
        for g in GRADES:
            path = os.path.join(DATA, f"scores-{g}.json")
            if os.path.exists(path):
                sp = snap.save(a.save_history, snap.brief(load_grade(g)))
                print(f"🗂 已存快照：{sp}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
