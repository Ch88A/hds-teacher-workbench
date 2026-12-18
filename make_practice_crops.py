# -*- coding: utf-8 -*-
"""按学生失分题裁图生成「错题重做」练习 docx（原题=原卷裁图，同类拓展=OCR 文字）"""
import sys, os, json
from docx import Document
from docx.shared import Cm, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH

dg_path, task_dir, out_dir = sys.argv[1], sys.argv[2], sys.argv[3]
cls_name = sys.argv[4] if len(sys.argv) > 4 else ''
exam_name = sys.argv[5] if len(sys.argv) > 5 else ''
d = json.load(open(dg_path, encoding='utf-8-sig'))
ocr = {}
try:
    ocr = json.load(open(os.path.join(task_dir, 'ocr-text.json'), encoding='utf-8-sig'))
except Exception:
    pass
import re
def clean(t):
    lines = [x.strip() for x in str(t or '').split('\n') if x.strip()]
    bad = ('九年级数学', '注意事项', '数学试卷满分', '考试时间为', '本试卷包括', '得分', '页码', '题号')
    out = []
    for x in lines:
        if any(b in x for b in bad):
            continue
        out.append(x)
    return '\n'.join(out)

os.makedirs(out_dir, exist_ok=True)
manifest = {}
made = 0
for s in d.get('students') or []:
    if s.get('absent'):
        continue
    lost = s.get('lost_items') or []
    if not lost:
        continue
    doc = Document()
    st = doc.styles['Normal']
    st.font.size = Pt(10.5)
    sec = doc.sections[0]
    sec.left_margin = Cm(1.3); sec.right_margin = Cm(1.3); sec.top_margin = Cm(1.2); sec.bottom_margin = Cm(1.2)
    h = doc.add_paragraph()
    h.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = h.add_run('错题重做 · ' + str(s.get('name', '')))
    r.bold = True; r.font.size = Pt(15)
    sub = doc.add_paragraph('班级：' + (cls_name or s.get('class', '')) + '　｜　本次得分：' + str(s.get('total', '')) + '　｜　考试：' + exam_name)
    sub.alignment = WD_ALIGN_PARAGRAPH.CENTER
    tbl = doc.add_table(rows=2, cols=2); tbl.style = 'Table Grid'
    tbl.cell(0, 0).text = '主要失分'
    nums = '；'.join('%s题（-%s）' % (it.get('no'), it.get('lost')) for it in lost)
    tbl.cell(0, 1).text = nums
    tbl.cell(1, 0).text = '本题对应'
    tbl.cell(1, 1).text = '以下每题均为「' + '、'.join('%s题' % it.get('no') for it in lost) + '」的原卷裁图，后附同类拓展。'
    doc.add_paragraph()
    for idx, it in enumerate(lost, 1):
        no = str(it.get('no'))
        p = doc.add_paragraph()
        rr = p.add_run('%d. 【原题】第 %s 题（-%s 分）' % (idx, no, it.get('lost')))
        rr.bold = True; rr.font.size = Pt(11)
        crop = os.path.join(task_dir, 'crops', 'q' + no + '.png')
        if os.path.exists(crop):
            try:
                doc.add_picture(crop, width=Cm(16))
            except Exception:
                pass
        else:
            doc.add_paragraph('（原卷未裁出本题图，请对照原卷）')
        txt = clean(ocr.get(no, ''))
        if txt:
            q = doc.add_paragraph()
            q.add_run('【同类拓展】').bold = True
            q.add_run(txt.replace('\n', ' '))
        doc.add_paragraph('答：' + '　' * 20)
        doc.add_paragraph('')
    name = str(s.get('name') or s.get('id') or ('学生' + str(made + 1)))
    fn = name + '.docx'
    doc.save(os.path.join(out_dir, fn))
    manifest[name] = fn
    made += 1
json.dump(manifest, open(os.path.join(out_dir, 'manifest.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('practice docs', made)
