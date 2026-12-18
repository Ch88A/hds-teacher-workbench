# -*- coding: utf-8 -*-
"""扫描版原卷 OCR：按栏（左右两栏）排序识别题号，生成 crops.json 与 ocr-text.json"""
import sys, os, json, re
import fitz
from rapidocr_onnxruntime import RapidOCR

pdf, out_dir = sys.argv[1], sys.argv[2]
dpi = int(sys.argv[3]) if len(sys.argv) > 3 else 220
crops_path = sys.argv[4] if len(sys.argv) > 4 else ''
os.makedirs(out_dir, exist_ok=True)
doc = fitz.open(pdf)
ocr = RapidOCR()
FIX = str.maketrans({'O': '0', 'o': '0', 'l': '1', 'I': '1', '|': '1', '，': '.', '。': '.', '·': '.'})
NOISE = ('注意事项', '数学试卷满分', '考试时间', '本试卷包括', '在答题卷上答题', '考试结束后', '第1页', '第2页', '第3页', '第4页')
def noisy(t):
    return any(k in t for k in NOISE) or bool(re.match(r'^九年级数学', t))

pages_data = []
for pi, page in enumerate(doc):
    pix = page.get_pixmap(dpi=dpi)
    img_path = os.path.join(out_dir, 'p%02d.png' % (pi + 1))
    pix.save(img_path)
    W, H = pix.width, pix.height
    try: res, _ = ocr(img_path)
    except Exception: res = []
    items = []
    for it in (res or []):
        box = it[0]; txt = str(it[1] or '').strip()
        if not txt: continue
        x0 = min(p[0] for p in box); x1 = max(p[0] for p in box)
        y0 = min(p[1] for p in box); y1 = max(p[1] for p in box)
        cx = (x0 + x1) / 2.0
        wide = (x1 - x0) > 0.6 * W
        ncol = 4 if W > H * 1.25 else 2   # 横版扫描件（两页并排）有 4 栏
        col = -1 if wide else min(ncol - 1, max(0, int(cx / (W / ncol))))
        items.append({'x0': x0, 'x1': x1, 'y0': y0, 'y1': y1, 't': txt, 'col': col})
    pages_data.append({'W': W, 'H': H, 'items': items})

try:
    _cache_f = os.path.join(os.path.dirname(os.path.abspath(crops_path or os.path.join(out_dir, 'crops.json'))), 'pages_ocr_cache.json')
    json.dump({'pages': {str(pi + 1): [[float(it['x0']), float(it['y0']), float(it['x1']), float(it['y1']), it['t']] for it in pd['items']] for pi, pd in enumerate(pages_data)}}, open(_cache_f, 'w', encoding='utf-8'), ensure_ascii=False)
except Exception:
    pass

crops, texts = {}, {}
for pi, pd in enumerate(pages_data):
    ncol = 4 if pd['W'] > pd['H'] * 1.25 else 2
    for col in range(ncol):
        its = [x for x in pd['items'] if x['col'] == col]
        its.sort(key=lambda z: z['y0'])
        starts = []
        for k, it in enumerate(its):
            head = it['t'][:8].translate(FIX)
            m = re.match(r'^[（(]?(\d{1,2})\s*[.、．,，:：)）]', head)
            if m:
                n = int(m.group(1))
                if 1 <= n <= 30:
                    starts.append((n, it['y0'], k))
        # 去重
        seen = set(); ded = []
        for n, y, k in starts:
            if n in seen: continue
            seen.add(n); ded.append((n, y, k))
        ded.sort(key=lambda t: t[1])
        cw = pd['W'] / ncol
        x0c = int(col * cw); x1c = int((col + 1) * cw)
        for i, (n, y, k) in enumerate(ded):
            y2 = ded[i + 1][1] if i + 1 < len(ded) else pd['H']
            if y2 - y < 120: y2 = min(pd['H'], y + 260)
            crops[str(n)] = {'page': pi + 1, 'box': [x0c, max(0, int(y) - 6), x1c, int(y2)]}
            texts[str(n)] = '\n'.join(x['t'] for x in its if y - 2 <= x['y0'] < y2 and not noisy(x['t']))

if crops_path:
    json.dump(crops, open(crops_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    tp = os.path.join(os.path.dirname(os.path.abspath(crops_path)), 'ocr-text.json')
    json.dump(texts, open(tp, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('ocr pages', len(doc), 'questions', len(crops), 'nos', ','.join(sorted(crops, key=lambda x: x)))
