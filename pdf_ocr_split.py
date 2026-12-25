# -*- coding: utf-8 -*-
"""扫描版原卷 OCR：按栏排序识别题号，生成 crops.json 与 ocr-text.json。

v2: 支持 1..120 题；按页面内容动态识别 4 栏（横版）/ 2 栏（竖版）/ 1 栏；
每道题记录 col_x0/col_x1；支持“16-20.”合并题号；题号 1..max 都可识别。
用法: python pdf_ocr_split.py <pdf> <out_dir> [dpi] [crops.json] [--max 120] [--cols auto|1|2|4] [--merge 16-20,71-75]
"""
import sys, os, json, re
import fitz
from rapidocr_onnxruntime import RapidOCR

def parse_args(argv):
    max_no, cols_mode, merges, pos = 120, 'auto', [], []
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == '--max' and i + 1 < len(argv):
            try: max_no = max(1, int(argv[i + 1]))
            except Exception: pass
            i += 2; continue
        if a == '--cols' and i + 1 < len(argv):
            cols_mode = str(argv[i + 1]).strip().lower(); i += 2; continue
        if a == '--merge' and i + 1 < len(argv):
            merges = [m.strip() for m in argv[i + 1].split(',') if m.strip()]; i += 2; continue
        if a == '--dpi' and i + 1 < len(argv):
            pos.append(argv[i + 1]); i += 2; continue
        if a.startswith('--'):
            i += 1; continue
        pos.append(a); i += 1
    return pos, max_no, cols_mode, merges

def _kmeans_items(items, key, k):
    vals = sorted(float(it[key]) for it in items)
    if k <= 1 or len(vals) < k:
        return [items] if k <= 1 else [items]
    centers = [vals[min(len(vals) - 1, int((j + 0.5) * len(vals) / k))] for j in range(k)]
    groups = [[] for _ in range(k)]
    for _ in range(25):
        groups = [[] for _ in range(k)]
        for it in items:
            j = min(range(k), key=lambda z: abs(float(it[key]) - centers[z]))
            groups[j].append(it)
        new = [sum(float(x[key]) for x in groups[j]) / len(groups[j]) if groups[j] else centers[j] for j in range(k)]
        if max(abs(new[j] - centers[j]) for j in range(k)) < 0.5:
            centers = new; break
        centers = new
    order = sorted(range(k), key=lambda j: centers[j])
    return [groups[j] for j in order]

def detect_columns(items, W, H, mode='auto'):
    narrow = [it for it in items if 3 < (it['x1'] - it['x0']) < 0.55 * W]
    mode = str(mode or 'auto').lower()
    if mode in ('1', '2', '3', '4'):
        cand = [int(mode)]
    else:
        cand = [4, 2, 1] if W > H * 1.2 else [2, 1]
    chosen = None
    for k in cand:
        if k == 1:
            chosen = 1; break
        if len(narrow) < k * 2:
            continue
        gs = _kmeans_items(narrow, 'x0', k)
        if any(len(g) < 2 for g in gs):
            continue
        centers = [sum(float(x['x0']) for x in g) / len(g) for g in gs]
        gaps = [centers[j + 1] - centers[j] for j in range(k - 1)]
        if all(g > max(0.07 * W, 30) for g in gaps):
            chosen = k; break
    if chosen is None:
        chosen = 1
    if chosen == 1:
        return [{'x0': 0, 'x1': int(W)}]
    gs = _kmeans_items(narrow, 'x0', chosen)
    bounds = [0]
    for j in range(chosen - 1):
        left = gs[j]; right = gs[j + 1]
        if not left or not right:
            bounds.append(int(W * (j + 1) / chosen)); continue
        max_left_x1 = max(float(x['x1']) for x in left)
        min_right_x0 = min(float(x['x0']) for x in right)
        c_left = sum(float(x['x0']) for x in left) / len(left)
        c_right = sum(float(x['x0']) for x in right) / len(right)
        if min_right_x0 >= max_left_x1 + 2:
            b0 = int((max_left_x1 + min_right_x0) / 2.0)
        else:
            b0 = int(min(min_right_x0 - 2, (c_left + c_right) / 2.0))
        b0 = max(1, min(int(W) - 1, b0))
        if b0 <= bounds[-1]:
            b0 = int(W * j / chosen)
        bounds.append(max(bounds[-1] + 2, b0))
    bounds.append(int(W))
    return [{'x0': int(bounds[j]), 'x1': int(bounds[j + 1])} for j in range(chosen)]

FIX = str.maketrans({'O': '0', 'o': '0', 'l': '1', 'I': '1', '|': '1', '，': '.', '。': '.', '·': '.'})
NOISE = ('注意事项', '数学试卷满分', '考试时间', '本试卷包括', '在答题卷上答题', '考试结束后', '英语试卷', 'Part I', 'Part II')

def noisy(t):
    s = str(t or '').strip()
    if not s: return True
    if any(k in s for k in NOISE): return True
    if re.match(r'^第\s*\d+\s*页', s): return True
    if re.match(r'^九年级数学', s): return True
    return False

pos, max_no, cols_mode, merges = parse_args(sys.argv[1:])
pdf, out_dir = pos[0], pos[1]
dpi = int(pos[2]) if len(pos) > 2 else 220
crops_path = pos[3] if len(pos) > 3 else ''
os.makedirs(out_dir, exist_ok=True)
doc = fitz.open(pdf)
ocr = RapidOCR()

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
        items.append({'x0': x0, 'x1': x1, 'y0': y0, 'y1': y1, 't': txt})
    cols = detect_columns(items, W, H, cols_mode)
    pages_data.append({'W': W, 'H': H, 'items': items, 'cols': cols})

try:
    _cache_f = os.path.join(os.path.dirname(os.path.abspath(crops_path or os.path.join(out_dir, 'crops.json'))), 'pages_ocr_cache.json')
    json.dump({'pages': {str(pi + 1): [[float(it['x0']), float(it['y0']), float(it['x1']), float(it['y1']), it['t']] for it in pd['items']] for pi, pd in enumerate(pages_data)}}, open(_cache_f, 'w', encoding='utf-8'), ensure_ascii=False)
except Exception:
    pass

crops, texts = {}, {}
last_no = 0
for pi, pd in enumerate(pages_data):
    W, H = pd['W'], pd['H']
    for ci, col in enumerate(pd['cols']):
        x0c, x1c = int(col['x0']), int(col['x1'])
        its = [x for x in pd['items'] if (x0c - 1) <= x['x0'] < x1c]
        its.sort(key=lambda z: (z['y0'], z['x0']))
        if not its: continue
        starts = []
        for it in its:
            head = it['t'][:14].translate(FIX).strip()
            if noisy(it['t']): continue
            mr = re.match(r'^[（(]?(\d{1,3})\s*[-–—~至]\s*(\d{1,3})\s*[.、．,，:：)）]', head)
            if mr:
                a, b = int(mr.group(1)), int(mr.group(2))
                if 1 <= a < b <= max_no and a > last_no:
                    starts.append({'no': a, 'end': b, 'key': str(a) + '-' + str(b), 'y': float(it['y0'])})
                    last_no = b
                continue
            m = re.match(r'^[（(]?(\d{1,3})\s*[.、．,，:：)）](?!\d)', head)
            if not m: continue
            n = int(m.group(1))
            if not (1 <= n <= max_no): continue
            if n <= last_no: continue
            starts.append({'no': n, 'end': n, 'key': str(n), 'y': float(it['y0'])})
            last_no = n
        starts.sort(key=lambda z: z['y'])
        if not starts: continue
        content = [x['y1'] for x in its if x['y1'] < H * 0.95] or [x['y1'] for x in its] or [H]
        col_bottom = min(H, int(max(content) + 8))
        for i, s in enumerate(starts):
            y = int(s['y']); y2 = int(starts[i + 1]['y']) - 3 if i + 1 < len(starts) else col_bottom
            if y2 - y < 50: y2 = min(H, y + 160)
            y2 = max(y + 30, min(H, y2))
            crops[s['key']] = {'page': pi + 1, 'box': [x0c, max(0, y - 6), x1c, y2], 'col_x0': x0c, 'col_x1': x1c}
            texts[s['key']] = '\n'.join(x['t'] for x in its if y - 2 <= x['y0'] < y2 and not noisy(x['t']))

for mg in merges:
    mm = re.match(r'^(\d+)\s*-\s*(\d+)$', str(mg).strip())
    if not mm: continue
    a, b = int(mm.group(1)), int(mm.group(2))
    ks = [str(k) for k in range(a, b + 1) if str(k) in crops]
    if not ks: continue
    pg = crops[ks[0]]['page']
    bs = [crops[k] for k in ks if crops[k]['page'] == pg]
    if not bs: continue
    crops[str(a) + '-' + str(b)] = {
        'page': pg,
        'box': [min(z['box'][0] for z in bs), min(z['box'][1] for z in bs), max(z['box'][2] for z in bs), max(z['box'][3] for z in bs)],
        'col_x0': min(z.get('col_x0', z['box'][0]) for z in bs),
        'col_x1': max(z.get('col_x1', z['box'][2]) for z in bs),
    }
    texts[str(a) + '-' + str(b)] = '\n'.join(texts.get(k, '') for k in ks if texts.get(k))
    for k in ks: crops.pop(k, None); texts.pop(k, None)

if crops_path:
    json.dump(crops, open(crops_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    tp = os.path.join(os.path.dirname(os.path.abspath(crops_path)), 'ocr-text.json')
    json.dump(texts, open(tp, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('ocr pages', len(doc), 'questions', len(crops), 'cols', ','.join(str(len(p['cols'])) for p in pages_data), 'nos', ','.join(sorted(crops, key=lambda x: (int(re.sub(r'\D', '', x) or 0), x))))
