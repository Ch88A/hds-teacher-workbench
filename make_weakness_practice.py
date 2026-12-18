# -*- coding: utf-8 -*-
"""按《补弱练习生成提示词》生成 A3 双栏两页个人补弱练习。"""
import sys, os, json, re
from docx import Document
from docx.shared import Cm, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.section import WD_SECTION
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

dg_path, task_dir, out_dir = sys.argv[1], sys.argv[2], sys.argv[3]
cls_name = sys.argv[4] if len(sys.argv) > 4 else ''
exam_name = sys.argv[5] if len(sys.argv) > 5 else ''
NAVY = RGBColor(0x1F, 0x3B, 0x57)
d = json.load(open(dg_path, encoding='utf-8-sig'))
ocr = {}
try: ocr = json.load(open(os.path.join(task_dir, 'ocr-text.json'), encoding='utf-8-sig'))
except Exception: pass
variants = {}
vt = os.path.join(task_dir, 'variants.json')
if os.path.exists(vt):
    try:
        raw = json.load(open(vt, encoding='utf-8-sig'))
        if isinstance(raw, dict) and isinstance(raw.get('items'), dict):
            for k, arr in raw['items'].items():
                if isinstance(arr, list) and arr:
                    variants[str(k)] = arr[0]
        elif isinstance(raw, dict):
            variants = raw
    except Exception:
        variants = {}

TOPIC_KEYS = [('二次函数','二次函数'),('抛物线','二次函数'),('反比例','反比例函数'),('一次函数','一次函数'),('相似','相似三角形'),('全等','全等三角形'),('旋转','图形旋转'),('圆','圆'),('切线','圆的切线'),('概率','概率'),('统计','统计'),('平均数','统计'),('中位数','统计'),('方差','统计'),('解直角','解直角三角形'),('三角函数','解直角三角形'),('方程','方程与不等式'),('不等式','方程与不等式'),('四边形','四边形'),('平行四边形','四边形'),('矩形','四边形'),('菱形','四边形'),('三角形','三角形'),('因式分解','整式与分式'),('分式','整式与分式'),('实数','实数运算'),('网格','图形变换'),('坐标','平面直角坐标系')]
def guess_topic(no, text):
    t = str(text or '')
    for k, v in TOPIC_KEYS:
        if k in t: return v
    return '未标注知识点'

def clean(t):
    bad = ('九年级数学', '注意事项', '数学试卷满分', '考试时间为', '本试卷包括', '页码', '题号', '姓名', '得分')
    return ' '.join(x.strip() for x in str(t or '').split('\n') if x.strip() and not any(b in x for b in bad))

def two_col(sec):
    cols = sec._sectPr.xpath('./w:cols')
    if cols:
        c = cols[0]
    else:
        c = OxmlElement('w:cols'); sec._sectPr.append(c)
    c.set(qn('w:num'), '2'); c.set(qn('w:space'), '425'); c.set(qn('w:sep'), '1')

def setup(sec):
    sec.page_width = Cm(29.7); sec.page_height = Cm(42)
    sec.top_margin = Cm(1.3); sec.bottom_margin = Cm(1.3)
    sec.left_margin = Cm(1.2); sec.right_margin = Cm(1.2)
    two_col(sec)

class_counter = d.get('class_stats') or {}
class_avg = class_counter.get('avg') or ''
students = [s for s in (d.get('students') or []) if not s.get('absent')]
os.makedirs(out_dir, exist_ok=True)
manifest, specs = {}, {}
made = 0
for s in students:
    lost = [it for it in (s.get('lost_items') or []) if (it.get('lost') or 0) > 0]
    for it in lost:
        if not it.get('topic') or it.get('topic') == '未标注知识点':
            it = it
            it['topic'] = guess_topic(str(it.get('no')), ocr.get(str(it.get('no')), ''))
    lost = sorted(lost, key=lambda it: -(it.get('lost') or 0))[:5]
    if not lost:
        continue
    doc = Document()
    setup(doc.sections[0])
    # 页首（照模板）
    p = doc.add_paragraph(); p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run(str(s.get('name', '')) + ' · 数学定向补弱练习'); r.bold = True; r.font.size = Pt(18); r.font.color.rgb = NAVY
    p2 = doc.add_paragraph(); p2.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r2 = p2.add_run('%s｜%s｜层次：%s' % (cls_name or s.get('class', ''), exam_name, s.get('band_name') or s.get('band_label') or '')); r2.font.size = Pt(10); r2.font.color.rgb = RGBColor(0x59, 0x59, 0x59)
    p3 = doc.add_paragraph(); p3.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p3.add_run('姓名：%s　｜　得分：%s　｜　建议用时：30 分钟' % (s.get('name', ''), s.get('total', ''))).font.size = Pt(10)
    doc.add_paragraph()
    def _bullet(txt):
        bp = doc.add_paragraph(); br = bp.add_run('· ' + txt); br.font.size = Pt(9.5); br.font.color.rgb = RGBColor(0x59, 0x59, 0x59)
        bp.paragraph_format.space_after = Pt(1)
    _bullet('先独立做，做完对照答案；错题打★，第二天只重做★题。')
    _bullet('本卷对应关系：' + '；'.join('%s题（%s·%s，得分率%s%%）→ 一、%d' % (it.get('no'), it.get('type') or '', it.get('topic') or '未标注知识点', int(round((it.get('class_rate') or 0) * 100)), i + 1) for i, it in enumerate(lost)))
    _bullet('题目来源：原卷原题 + 同型同考变式')
    _bullet('每题都保留原题、变式，且与考题完全一致。')
    doc.add_paragraph()
    # 一、错题重做 + 同型变式
    h = doc.add_paragraph(); hr = h.add_run('一、错题重做 + 同型变式'); hr.bold = True; hr.font.size = Pt(12); hr.font.color.rgb = NAVY
    answers = []
    for i, it in enumerate(lost, 1):
        no = str(it.get('no'))
        pt = doc.add_paragraph(); pr = pt.add_run('%d. 【原题】第 %s 题（原卷原题）' % (i, no))
        pr.bold = True; pr.font.size = Pt(10.5)
        crop = os.path.join(task_dir, 'crops', 'q' + no + '.png')
        if (not os.path.exists(crop)) and '-' in no:
            try:
                from PIL import Image as _I
                cj = json.load(open(os.path.join(task_dir, 'crops.json'), encoding='utf-8-sig'))
                a, b2 = no.split('-')[:2]
                ks = [str(k) for k in range(int(a), int(b2) + 1) if str(k) in cj]
                if ks:
                    pg = cj[ks[0]]['page']
                    boxes = [cj[k]['box'] for k in ks if cj[k]['page'] == pg]
                    first = cj[ks[0]]['box'] if cj[ks[0]]['page'] == pg else boxes[0]
                    x0 = first[0]; x1 = first[2]
                    y0 = min(b[1] for b in boxes); y1 = max(b[3] for b in boxes)
                    im = _I.open(os.path.join(task_dir, 'pages', 'p%02d.png' % pg))
                    y0 = max(0, y0 - 6); y1 = min(im.height, y1 + 4)
                    out = im.crop((x0, y0, x1, y1))
                    crop = os.path.join(task_dir, 'crops', 'q' + no + '.png'); out.save(crop)
            except Exception: pass
        if os.path.exists(crop):
            try: doc.add_picture(crop, width=Cm(12.6))
            except Exception: pass
        else:
            doc.add_paragraph('（原卷未裁出本题图，请对照原卷）')
        v = variants.get(no)
        if v and (v.get('stem') or v.get('options')):
            vp = doc.add_paragraph(); vr = vp.add_run('【变式】'); vr.bold = True; vr.font.size = Pt(10.5)
            vp.add_run(str(v.get('stem') or '')).font.size = Pt(10.5)
            if isinstance(v.get('options'), list):
                otxt = '　'.join('%s. %s' % (o.get('key', ''), o.get('text', '')) if isinstance(o, dict) else str(o) for o in v['options']).strip()
                if otxt:
                    op = doc.add_paragraph(otxt)
                    if op.runs: op.runs[0].font.size = Pt(10.5)
            answers.append('%d. 变式答案：%s；解析：%s' % (i, str(v.get('answer') or '未提供'), str(v.get('analysis') or '')))
        else:
            exp = clean(ocr.get(no, ''))
            ep = doc.add_paragraph(); er = ep.add_run('【同类拓展】'); er.bold = True; er.font.size = Pt(10.5)
            ep.add_run(exp or '（未识别到题干文字，请对照原卷）').font.size = Pt(10.5)
            answers.append('%d. 同类拓展：原题见上，答案见原卷。' % i)
        if (it.get('full') or 0) >= 8:
            doc.add_paragraph('答：')
            doc.add_paragraph('　' * 10)
        doc.add_paragraph()
    # 答案区（第二页末尾）
    if answers:
        doc.add_page_break()
        ah = doc.add_paragraph(); ar = ah.add_run('参考答案与解析'); ar.bold = True; ar.font.size = Pt(9)
        for a in answers:
            ap = doc.add_paragraph(); ap.add_run(a).font.size = Pt(8)
    ans_pages = sorted([f for f in os.listdir(task_dir + '/answer-pages') if f.lower().endswith('.png')]) if os.path.isdir(task_dir + '/answer-pages') else []
    if ans_pages:
        doc.add_page_break()
        ah2 = doc.add_paragraph(); ar2 = ah2.add_run('参考答案（取自上传的试卷答案）'); ar2.bold = True; ar2.font.size = Pt(12); ar2.font.color.rgb = NAVY
        for apf in ans_pages:
            try: doc.add_picture(os.path.join(task_dir, 'answer-pages', apf), width=Cm(12.6))
            except Exception: pass
    foot = doc.add_paragraph(); foot.alignment = WD_ALIGN_PARAGRAPH.CENTER
    foot.add_run('做完把 ★ 题重做一遍再交给老师').font.size = Pt(8)
    name = str(s.get('name') or s.get('id'))
    fn = '补弱练习-' + name + '.docx'
    try:
        doc.save(os.path.join(out_dir, fn))
    except Exception as e:
        print('skip', name, e)
        continue
    manifest[name] = {'file': fn, 'weak': [it.get('topic') or '未标注知识点' for it in lost], 'count': len(lost) * 2 if variants else len(lost)}
    specs[name] = [{'no': str(it.get('no')), 'lost': it.get('lost'), 'full': it.get('full'), 'type': it.get('type')} for it in lost]
    made += 1
json.dump(manifest, open(os.path.join(out_dir, 'manifest.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
json.dump(specs, open(os.path.join(out_dir, 'specs.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('weakness practice', made)
