# -*- coding: utf-8 -*-
"""按裁图 OCR 关键词自动给各题标考点；输出 paper 结构 JSON
用法: python auto_topics.py <crops_dir> <scores.json> <out_topics.json>
"""
import sys, os, json, glob
from rapidocr_onnxruntime import RapidOCR

RULES = [
    ('特征数', '二次函数新定义'),
    ('综合与实践', '二次函数的实际应用'),
    ('利润', '二次函数的实际应用'),
    ('增长率', '二次函数的实际应用'),
    ('售价', '二次函数的实际应用'),
    ('一元四次', '换元法解一元二次方程'),
    ('换元', '换元法解一元二次方程'),
    ('配方法', '解一元二次方程——配方法'),
    ('因式分解', '解一元二次方程——因式分解法'),
    ('解方程', '解一元二次方程'),
    ('实数根', '一元二次方程根的判别式与根与系数'),
    ('两个根', '一元二次方程根的判别式与根与系数'),
    ('根与系数', '一元二次方程根的判别式与根与系数'),
    ('动点', '一元二次方程的应用——动点面积问题'),
    ('矩形', '一元二次方程的应用——动点面积问题'),
    ('种植区', '一元二次方程的实际应用——面积问题'),
    ('道路', '一元二次方程的实际应用——面积问题'),
    ('一次函数', '二次函数与一次函数的综合'),
    ('对称轴', '二次函数图象与对称轴'),
    ('翻折', '二次函数图象的翻折'),
    ('平移', '二次函数图象的平移'),
    ('抛物线', '二次函数图象与性质'),
    ('二次函数', '二次函数图象与性质'),
    ('方程', '一元二次方程'),
]

def guess(text, typ):
    t = text or ''
    for k, v in RULES:
        if k in t:
            return v
    return {'选择': '选择题', '填空': '填空题', '解答': '解答题'}.get(typ, '未标注知识点')

def main():
    crops_dir, scores_f, out_f = sys.argv[1], sys.argv[2], sys.argv[3]
    scores = json.load(open(scores_f, encoding='utf-8'))
    o = RapidOCR()
    text = {}
    for f in sorted(glob.glob(os.path.join(crops_dir, 'q*.png'))):
        k = os.path.basename(f)[1:-4]
        try:
            rr, _ = o(f)
        except Exception:
            rr = []
        text[k] = ' '.join((it[1] or '') for it in (rr or []))
    items = []
    for it in scores.get('items') or []:
        no = str(it.get('no'))
        typ = it.get('type') or ''
        topic = guess(text.get(no, ''), typ)
        items.append({'no': no, 'full': it.get('full'), 'type': typ, 'topic': topic})
    out = {'exam': {'name': (scores.get('exam') or {}).get('name') or ''}, 'items': items}
    json.dump(out, open(out_f, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    try:
        json.dump(text, open(os.path.join(os.path.dirname(os.path.abspath(out_f)), 'ocr-text.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    except Exception:
        pass
    print('auto topics', len(items))

if __name__ == '__main__':
    main()
