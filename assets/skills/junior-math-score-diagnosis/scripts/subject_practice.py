#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""非数学学科同类型变式题组：教师版（含答案/解析）+ 学生版 + 按学生薄弱板块生成个人练习。

读取 subject_expert.json + subject_variants.json + diagnosis.json；输出到 practice/。
变式由同类型题组构成：阅读/实验/材料/写作等以完整材料+2–3 小题呈现；选择题以题组呈现，均在 stem 内自洽。
"""
from __future__ import annotations
import argparse, json, os, re, sys, datetime
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
from docx import Document
from docx.shared import Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
try:
    from PIL import Image
except Exception:
    Image = None

def load(p, default=None):
    try:
        with open(p, 'r', encoding='utf-8-sig') as f:
            return json.load(f)
    except Exception:
        return default

def set_run_font(run, size=10.5, bold=False, color=None, name='宋体'):
    run.font.name = name
    run._element.rPr.rFonts.set(qn('w:eastAsia'), name)
    run.font.size = Pt(size)
    run.bold = bold
    if color:
        run.font.color.rgb = RGBColor(*color)

def para(doc, text='', size=10.5, bold=False, color=None, align=None, space_after=3, first_indent=False):
    p = doc.add_paragraph()
    if align is not None:
        p.alignment = align
    p.paragraph_format.space_after = Pt(space_after)
    p.paragraph_format.line_spacing = 1.25
    if first_indent:
        p.paragraph_format.first_line_indent = Pt(21)
    if text:
        r = p.add_run(str(text))
        set_run_font(r, size, bold, color)
    return p

def safe_name(s):
    s = re.sub(r'[\\/:*?"<>|\r\n]+', '_', str(s or '')).strip(' ._')
    return s[:60] or '学生'

def add_header(doc, title, sub, note=''):
    para(doc, title, 18, True, (31, 59, 87), WD_ALIGN_PARAGRAPH.CENTER, 6)
    if sub:
        para(doc, sub, 10.5, False, (90, 98, 110), WD_ALIGN_PARAGRAPH.CENTER, 4)
    if note:
        para(doc, note, 9.5, False, (120, 120, 120), WD_ALIGN_PARAGRAPH.CENTER, 8)

def render_variant(doc, v, with_answer=True, start_no=1):
    typ = str(v.get('type') or '题组')
    lvl = str(v.get('level') or '')
    full = v.get('full')
    meta = ('【' + typ + (' · ' + lvl + '层' if lvl else '') + ((' · 约' + str(full) + '分') if full else '') + '】')
    para(doc, meta, 10, True, (180, 83, 9), None, 2)
    stem = str(v.get('stem') or '').strip()
    for ln in stem.split('\n'):
        if ln.strip():
            para(doc, ln.rstrip(), 10.5, False, None, None, 2)
    opts = v.get('options') if isinstance(v.get('options'), list) else []
    for o in opts:
        if isinstance(o, dict):
            para(doc, '    ' + str(o.get('key') or '') + '. ' + str(o.get('text') or ''), 10.5, False, None, None, 1)
    subs = v.get('sub_questions') if isinstance(v.get('sub_questions'), list) else []
    for i, q in enumerate(subs):
        if isinstance(q, dict):
            para(doc, '(' + str(i + 1) + ') ' + str(q.get('q') or q.get('stem') or ''), 10.5, False, None, None, 2)
    if with_answer:
        para(doc, '', 6, False, None, None, 2)
        para(doc, '【参考答案】', 10.5, True, (18, 128, 138), None, 2)
        for ln in str(v.get('answer') or '').split('\n'):
            if ln.strip():
                para(doc, ln, 10.5, False, (20, 20, 20), None, 1)
        para(doc, '【解析】', 10.5, True, (18, 128, 138), None, 2)
        for ln in str(v.get('analysis') or '').split('\n'):
            if ln.strip():
                para(doc, ln, 10.5, False, (60, 60, 60), None, 1)
    else:
        for _ in range(4):
            para(doc, ' ', 10.5, False, None, None, 6)

BANK_KEYS = {'英语': ['single', 'vocab'], '语文': ['accumulate'], '物理': ['basic', 'choice'], '化学': ['choice', 'fill'], '道德与法治': ['choice'], '道法': ['choice'], '政治': ['choice'], '历史': ['choice'], '地理': ['choice'], '生物': ['choice']}
SUBJECT_STRATEGY = {
 '英语': '阅读/完形用完整新语篇+全套小题；单选做语法微专题；写作按审题—提纲—范文片段。',
 '语文': '阅读给完整新文本+3–4题；古诗文给完整选文；积累做字词病句微练；写作给审题提纲。',
 '物理': '实验探究与综合计算给完整情境；基础/选择做概念与单位微练。',
 '化学': '化学用语、实验探究与方程式计算给完整情境；选择做易混辨析。',
 '道法': '材料分析给完整时政/生活材料+多问；按观点+材料+结论规范表达。',
 '历史': '材料解析给完整史料+分层设问；观点探究给史实提纲与论证要求。',
 '地理': '区域综合题给完整文字/表格情境+多问；训练区域认知与综合思维。',
 '生物': '实验/生理题给完整资料与数据+多问；训练变量、对照、结论规范。',
}

def _crop_paths(d, no):
    """返回该失分题的原题裁图：优先 q<题号>.png；合并题号兼容 q16-20.png，否则取 q16..q20.png。"""
    base = os.path.join(d, 'crops')
    if not os.path.isdir(base):
        return []
    n = str(no or '').strip()
    direct = os.path.join(base, 'q' + safe_name(n) + '.png')
    if os.path.exists(direct) and os.path.getsize(direct) > 0:
        return [direct]
    m = re.match(r'^(\d+)\s*-\s*(\d+)$', n)
    if m:
        a, b = int(m.group(1)), int(m.group(2))
        out = []
        for k in range(a, min(b, a + 30) + 1):
            p = os.path.join(base, 'q' + str(k) + '.png')
            if os.path.exists(p) and os.path.getsize(p) > 0:
                out.append(p)
        return out
    return []

def _ocr_for(d, no):
    ocr = load(os.path.join(d, 'ocr-text.json'), {}) or {}
    n = str(no or '').strip()
    if ocr.get(n):
        return str(ocr.get(n))
    m = re.match(r'^(\d+)\s*-\s*(\d+)$', n)
    if m:
        a, b = int(m.group(1)), int(m.group(2))
        parts = []
        for k in range(a, min(b, a + 30) + 1):
            t = str(ocr.get(str(k)) or '').strip()
            if t:
                parts.append(t)
        return '\n'.join(parts)
    return ''

def render_originals(doc, items, d):
    """逐人练习 - 原题重做：从 diagnosis 的 lost_items 取失分题，优先嵌入原卷裁图，无图回退 OCR。"""
    lost = [it for it in (items or []) if isinstance(it, dict) and float(it.get('lost') or 0) > 0]
    if not lost:
        return
    para(doc, '一、原题重做（仅精选可独立成题的失分点）', 14, True, (31, 59, 87), None, 4)
    para(doc, '以下为适合整题重做的精选失分题，共 ' + str(len(lost)) + ' 题。先遮住答案独立重做；阅读、完形、实验、材料、写作等需要完整情境的板块，不按单个选项入错题库，请看后面的学科专项训练。', 9.5, False, (100, 100, 100), None, 6)
    for i, it in enumerate(lost, 1):
        no = str(it.get('no') or '').strip()
        topic = str(it.get('topic') or '').strip()
        typ = str(it.get('type') or '').strip()
        full = float(it.get('full') or 0)
        lv = float(it.get('lost') or 0)
        head = str(i) + '. 第' + no + '题' + (' · ' + topic if topic else '') + (' · ' + typ if typ else '') + '（满分 ' + ('%g' % full) + ' 分，失 ' + ('%g' % lv) + ' 分）'
        para(doc, head, 10.5, True, (31, 59, 87), None, 3)
        paths = _crop_paths(d, no)
        placed = 0
        for p in paths:
            try:
                if Image is None:
                    break
                with Image.open(p) as im:
                    iw, ih = im.size
                if iw < 5 or ih < 5:
                    continue
                ratio = ih / float(iw)
                max_w, max_h = 16.2, 15.0
                w_cm = min(max_w, max_h / ratio if ratio > 0 else max_w)
                pp = doc.add_paragraph(); pp.alignment = WD_ALIGN_PARAGRAPH.CENTER
                pp.paragraph_format.space_after = Pt(2)
                pp.add_run().add_picture(p, width=Cm(w_cm))
                placed += 1
            except Exception:
                continue
        if not placed:
            txt = _ocr_for(d, no)
            if txt:
                para(doc, '（原题图片暂缺，以下为原卷 OCR 文字，请以原卷为准）', 9, False, (150, 100, 40), None, 2)
                for ln in txt.split('\n')[:10]:
                    if ln.strip():
                        para(doc, ln.strip()[:320], 10.5, False, None, None, 1)
            else:
                para(doc, '（原题图片与 OCR 文字暂缺，请对照原卷重做第' + no + '题，并在下方写出解答。）', 9.5, False, (150, 100, 40), None, 3)
        para(doc, '答：', 10.5, False, (50, 50, 50), None, 1)
        for _ in range(3):
            para(doc, '_' * 58, 10.5, False, (120, 120, 120), None, 2)
        para(doc, '', 4, False, None, None, 2)

def make_doc(heading, sub, sections, variants, teacher=True, note='', name='', class_name='', exam='', weak_line='', original_items=None, data_dir=''):
    doc = Document()
    sec = doc.sections[0]
    sec.top_margin = Cm(1.8); sec.bottom_margin = Cm(1.8); sec.left_margin = Cm(2.0); sec.right_margin = Cm(2.0)
    st0 = doc.styles['Normal']; st0.font.name = '宋体'; st0.font.size = Pt(10.5)
    st0._element.rPr.rFonts.set(qn('w:eastAsia'), '宋体')
    add_header(doc, heading, sub, note)
    if not teacher:
        para(doc, '姓名：____________　　班级：____________　　学号：____________', 10.5, False, (40, 40, 40), None, 8)
    if weak_line:
        para(doc, weak_line, 10, False, (180, 83, 9), None, 8)
    if original_items:
        render_originals(doc, original_items, data_dir)
        if sections:
            doc.add_page_break()
    for idx, s in enumerate(sections):
        key = s.get('key'); arr = variants.get(key) or []
        if not arr:
            continue
        if idx > 0:
            doc.add_page_break()
        label = s.get('label') or key
        rate = s.get('rate')
        ev = '原卷 ' + str(s.get('range') or '') + '｜满分 ' + str(s.get('full') or '') + ' 分｜得分率 ' + (str(rate) + '%' if rate is not None else '—') + '｜合计失分 ' + str(s.get('lost') or 0) + ' 分'
        para(doc, str(idx + 1) + '. ' + label, 14, True, (31, 59, 87), None, 3)
        if teacher:
            para(doc, ev, 9.5, False, (100, 100, 100), None, 3)
            if s.get('weak_items'):
                para(doc, '重点失分题：' + '、'.join('第' + str(x.get('no')) + '题（' + str(x.get('rate')) + '%）' for x in s.get('weak_items', [])[:4]), 9.5, False, (100, 100, 100), None, 3)
            if s.get('points'):
                para(doc, '同类型考点：' + '；'.join(s.get('points') or [])[:400], 9.5, False, (100, 100, 100), None, 5)
        for v in arr:
            render_variant(doc, v, with_answer=teacher)
    if teacher:
        para(doc, '', 6)
        para(doc, '使用建议：先讲评原卷同类型失分题，再用本变式题组当堂限时练；学生版可作课后作业，个人练习按每人薄弱板块打印。', 9.5, False, (90, 98, 110), None, 3)
    return doc

def main(argv=None):
    ap = argparse.ArgumentParser(description='非数学学科同类型变式题组 → Word 教师版/学生版/个人练习')
    ap.add_argument('--dir', required=True)
    ap.add_argument('--out-dir', default='')
    ap.add_argument('--subject', default='')
    ap.add_argument('--class-name', default='')
    ap.add_argument('--exam-name', default='')
    a = ap.parse_args(argv)
    d = a.dir
    expert = load(os.path.join(d, 'subject_expert.json'), {}) or {}
    variants_raw = load(os.path.join(d, 'subject_variants.json'), {}) or {}
    items = variants_raw.get('items') if isinstance(variants_raw.get('items'), dict) else {}
    subj = a.subject or expert.get('subject') or '学科'
    exam = a.exam_name or (expert.get('exam') or {}).get('name') or ''
    cls = a.class_name or ''
    sections = expert.get('sections') or []
    by_key = {str(s.get('key')): s for s in sections}
    bank_keys = BANK_KEYS.get(str(subj).strip()) or ['choice']
    no_key = {}
    for s in sections:
        for no in (s.get('items') or []):
            no_key[str(no)] = str(s.get('key') or '')
    ordered = []
    for s in (expert.get('priority_sections') or []):
        k = str(s.get('key'))
        if items.get(k):
            ordered.append(by_key.get(k) or s)
    for s in sections:
        k = str(s.get('key'))
        if items.get(k) and s not in ordered:
            ordered.append(s)
    if not ordered:
        print('没有可用的学科变式数据')
        return 2
    out_dir = a.out_dir or os.path.join(d, 'practice')
    personal = os.path.join(out_dir, '个人练习')
    os.makedirs(personal, exist_ok=True)
    subtitle = (cls + ' · ' if cls else '') + (exam or '本次考试') + ' · ' + subj
    files = []
    teach_name = '同类型变式题组-教师版.docx'
    stud_name = '同类型变式练习-学生版.docx'
    teacher_doc = make_doc(subj + ' · 学科提分专项训练（教师版）', subtitle, ordered, items, True, '按本班失分最重板块生成｜按学科专家设计的提分任务，不是原题｜答案与解析仅供教师使用', class_name=cls, exam=exam)
    tp = os.path.join(out_dir, teach_name); teacher_doc.save(tp); files.append(teach_name)
    student_doc = make_doc(subj + ' · 学科提分专项训练（学生版）', subtitle, ordered, items, False, '先独立完成，再对照教师版答案订正', class_name=cls, exam=exam)
    sp = os.path.join(out_dir, stud_name); student_doc.save(sp); files.append(stud_name)
    # 按学生薄弱板块生成个人练习
    per = []
    actions = expert.get('student_actions') or []
    diag = load(os.path.join(d, 'diagnosis.json'), {}) or {}
    diag_by_name = {str(x.get('name') or '').strip(): x for x in (diag.get('students') or []) if isinstance(x, dict)}
    label_to_key = {str(s.get('label')): str(s.get('key')) for s in sections}
    all_keys = [str(s.get('key')) for s in ordered]
    for st in actions:
        nm = str(st.get('name') or '').strip()
        if not nm:
            continue
        weak_keys = []
        for w in (st.get('weak_sections') or []):
            k = label_to_key.get(str(w.get('section')))
            if k and k in all_keys and k not in weak_keys:
                weak_keys.append(k)
        if not weak_keys:
            weak_keys = all_keys[:2]
        pick = [by_key[k] for k in weak_keys if k in by_key and items.get(k)][:2] or ordered[:2]
        if not pick:
            continue
        weak_line = '本次薄弱板块：' + '、'.join(str(w.get('section')) + ('（' + str(w.get('rate')) + '%）' if w.get('rate') is not None else '') for w in (st.get('weak_sections') or [])[:3]) if st.get('weak_sections') else ''
        dstu = diag_by_name.get(nm) or {}
        all_lost = dstu.get('lost_items') or []
        original_items = [it0 for it0 in all_lost if float(it0.get('lost') or 0) > 0 and (not no_key or no_key.get(str(it0.get('no'))) in bank_keys)]
        doc = make_doc(subj + ' · 学生补弱练习（个人版）', subtitle, pick, items, False, '先独立重做精选的独立成题失分点，再完成本学科的专项提分训练；做完对照教师版订正。' + (SUBJECT_STRATEGY.get(str(subj), '')), class_name=cls, exam=exam, weak_line=weak_line, original_items=original_items, data_dir=d)
        # 在姓名行填入姓名
        for p0 in doc.paragraphs:
            if p0.text.startswith('姓名：'):
                p0.text = '姓名：' + nm + '　　' + ('班级：' + cls if cls else '班级：____________') + '　　学号：____________'
                break
        fn = '补弱练习-' + safe_name(nm) + '.docx'
        doc.save(os.path.join(personal, fn))
        per.append({'name': nm, 'file': '个人练习/' + fn, 'sections': [s.get('label') for s in pick], 'originals': len([it for it in original_items if float(it.get('lost') or 0) > 0])})
    manifest = {'subject': subj, 'exam': exam, 'className': cls, 'generatedAt': datetime.datetime.now().strftime('%Y-%m-%d %H:%M'), 'teacherDoc': teach_name, 'studentDoc': stud_name, 'classFiles': files, 'perStudent': per, 'count': len(per), 'sections': [s.get('label') for s in ordered], 'bankKeys': bank_keys, 'strategy': SUBJECT_STRATEGY.get(str(subj), '')}
    with open(os.path.join(out_dir, 'manifest.json'), 'w', encoding='utf-8') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print(f'✅ {subj}同类型变式：{len(ordered)} 个板块；教师版/学生版已生成；个人练习 {len(per)} 份（含原题重做） → {out_dir}')
    return 0

if __name__ == '__main__':
    sys.exit(main())
