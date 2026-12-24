#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""非数学学科错题重测卷：按错题库勾选的考试 → 对应薄弱板块的同类型变式题组 → Word 重测卷（题组卷，不含答案）。

spec: {title, subtitle, out, timeMinutes, exams:[{examName, short, subject, dir, items:[{no,topic,type,score}]}]}
变式来自各考试目录的 subject_variants.json；没有变式时不编造，明确报错。
"""
from __future__ import annotations
import argparse, json, os, sys, math
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
from docx import Document
from docx.shared import Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn

def load(p, default=None):
    try:
        with open(p, 'r', encoding='utf-8-sig') as f: return json.load(f)
    except Exception: return default

def set_font(run, size=10.5, bold=False, color=None, name='宋体'):
    run.font.name = name; run._element.rPr.rFonts.set(qn('w:eastAsia'), name); run.font.size = Pt(size); run.bold = bold
    if color: run.font.color.rgb = RGBColor(*color)

def para(doc, text='', size=10.5, bold=False, color=None, align=None, after=3, before=0):
    p = doc.add_paragraph(); p.paragraph_format.space_after = Pt(after); p.paragraph_format.space_before = Pt(before); p.paragraph_format.line_spacing = 1.25
    if align is not None: p.alignment = align
    if text:
        r = p.add_run(str(text)); set_font(r, size, bold, color)
    return p

def main(argv=None):
    ap = argparse.ArgumentParser(); ap.add_argument('spec'); a = ap.parse_args(argv)
    spec = load(a.spec, {}) or {}
    out = spec.get('out') or os.path.join(os.path.dirname(os.path.abspath(a.spec)), '错题重测卷.docx')
    exams = spec.get('exams') or []
    groups = []; seen = set(); missing = []
    for ex in exams:
        d = str(ex.get('dir') or ''); subj = str(ex.get('subject') or '学科'); exname = str(ex.get('examName') or '')
        exp = load(os.path.join(d, 'subject_expert.json'), {}) or {}
        vj = load(os.path.join(d, 'subject_variants.json'), {}) or {}
        vitems = vj.get('items') if isinstance(vj.get('items'), dict) else {}
        secs = exp.get('sections') or []
        item_sec = {}
        for s in secs:
            for no in (s.get('items') or []): item_sec[str(no)] = s
        if not ex.get('subject'): subj = exp.get('subject') or subj
        for it in (ex.get('items') or []):
            no = str(it.get('no') or '')
            s = item_sec.get(no)
            if s is None:
                for s0 in secs:
                    if str(s0.get('label')) == str(it.get('topic') or ''): s = s0; break
            if s is None:
                missing.append(f'{exname} 第{no}题（找不到所属板块）'); continue
            key = str(s.get('key') or '')
            gkey = exname + '|' + key
            if gkey in seen:
                for g0 in groups:
                    if g0['examName'] == exname and g0['key'] == key:
                        g0['nos'].append(no); break
                continue
            arr = vitems.get(key)
            if not isinstance(arr, list) or not arr:
                missing.append(f'{exname} · {s.get("label")}（该板块同类型变式未生成）'); continue
            seen.add(gkey)
            groups.append({'examName': exname, 'short': ex.get('short') or exname, 'subject': subj, 'key': key, 'label': s.get('label') or key, 'nos': [no], 'variant': arr[0], 'full': float(s.get('full') or 0), 'order': len(secs)})
    # 同 exam+section 的多题号合并 nos
    byk = {}
    for g in groups:
        k = g['examName'] + '|' + g['key']
        if k in byk: byk[k]['nos'] = sorted(set(byk[k]['nos'] + g['nos']), key=lambda x: (len(x), x))
    # 按学科—板块顺序整理
    subj_order = []
    for g in groups:
        if g['subject'] not in subj_order: subj_order.append(g['subject'])
    sec_order = {}
    for g in groups:
        d = next((e.get('dir') for e in exams if e.get('examName') == g['examName']), '')
        exp = load(os.path.join(str(d), 'subject_expert.json'), {}) or {}
        keys = [str(s.get('key')) for s in (exp.get('sections') or [])]
        sec_order[(g['subject'], g['key'])] = keys.index(g['key']) if g['key'] in keys else 99
    groups.sort(key=lambda g: (subj_order.index(g['subject']), sec_order.get((g['subject'], g['key']), 99), g['examName']))
    if not groups:
        print('ERROR 没有可用的同类型变式题组：' + ('；'.join(missing[:6]) if missing else '请先完成含变式题组的成绩分析'))
        return 2
    doc = Document(); sec = doc.sections[0]
    sec.top_margin = Cm(1.8); sec.bottom_margin = Cm(1.8); sec.left_margin = Cm(2.0); sec.right_margin = Cm(2.0)
    st0 = doc.styles['Normal']; st0.font.name = '宋体'; st0.font.size = Pt(10.5); st0._element.rPr.rFonts.set(qn('w:eastAsia'), '宋体')
    title = spec.get('title') or ('九年级' + ('/'.join(subj_order)) + '错题重测卷')
    para(doc, title, 19, True, (31, 59, 87), WD_ALIGN_PARAGRAPH.CENTER, 4)
    subtitle = spec.get('subtitle') or ('（' + ' · '.join([str(e.get('short') or e.get('examName') or '') for e in exams]) + ' 错题重组）')
    para(doc, subtitle, 11, False, (90, 98, 110), WD_ALIGN_PARAGRAPH.CENTER, 4)
    total_score = round(sum(g['full'] for g in groups), 1)
    time_min = int(spec.get('timeMinutes') or max(30, min(90, round(total_score * 0.8))))
    para(doc, f'说明：1．本卷共 {len(groups)} 组同类型变式题，满分 {total_score:g} 分，建议用时 {time_min} 分钟；2．请将答案写在题目下方空白处，主观题分点/分步作答；3．考试结束后只交本卷。', 9.5, False, (80, 80, 80), None, 8)
    cn = '一二三四五六七八九十'
    for i, g in enumerate(groups):
        if i > 0: doc.add_page_break()
        num = cn[i] if i < len(cn) else str(i + 1)
        para(doc, f'{num}、{g["label"]}（{g["subject"]} · 同类型变式题组）', 13, True, (31, 59, 87), None, 2, 0)
        para(doc, f'对应：{g["short"]} 第{"、".join(g["nos"])}题｜满分 {g["full"]:g} 分（同考点、同题型变式，非原题）', 9, False, (120, 120, 120), None, 5)
        v = g['variant'] or {}
        for ln in str(v.get('stem') or '').split('\n'):
            if ln.strip(): para(doc, ln.rstrip(), 10.5, False, None, None, 2)
        for o in (v.get('options') if isinstance(v.get('options'), list) else []):
            if isinstance(o, dict): para(doc, '    ' + str(o.get('key') or '') + '. ' + str(o.get('text') or ''), 10.5, False, None, None, 1)
        for j, q in enumerate(v.get('sub_questions') if isinstance(v.get('sub_questions'), list) else []):
            if isinstance(q, dict): para(doc, '(' + str(j + 1) + ') ' + str(q.get('q') or q.get('stem') or ''), 10.5, False, None, None, 2)
        for _ in range(7): para(doc, ' ', 10.5, False, None, None, 12)
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    doc.save(out)
    info = {'ok': True, 'out': out, 'pages': len(groups), 'count': len(groups), 'totalScore': total_score, 'subject': '/'.join(subj_order), 'groups': [{'seq': i + 1, 'subject': g['subject'], 'label': g['label'], 'exam': g['examName'], 'origNos': g['nos'], 'full': g['full']} for i, g in enumerate(groups)], 'missing': missing[:12]}
    with open(os.path.join(os.path.dirname(os.path.abspath(out)), 'paper_info.json'), 'w', encoding='utf-8') as f: json.dump(info, f, ensure_ascii=False, indent=1)
    print('OK ' + json.dumps(info, ensure_ascii=False))
    return 0

if __name__ == '__main__':
    sys.exit(main())
