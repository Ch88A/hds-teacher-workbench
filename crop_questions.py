# -*- coding: utf-8 -*-
"""按 crops.json 裁出原卷错题图。

v3: 使用每题 col_x0/col_x1 的栏边界 + 相邻题间距自适应边界：
- 不再固定半栏；
- 向下/向上外扩不会越过上一题/下一题的题位；
- 在 crops.json 写入 fit_box（实际裁切区域），crop_mask 与 crop_qa 共用，保证不裁短、不多裁。
用法: python crop_questions.py <pages_dir> <crops.json> <out_dir>
"""
import sys, os, json
from PIL import Image

pages_dir, crops_json, out_dir = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(out_dir, exist_ok=True)
crops = json.load(open(crops_json, encoding='utf-8-sig'))
pages = sorted(f for f in os.listdir(pages_dir) if f.lower().endswith(('.png', '.jpg', '.jpeg')))
imgs = {i + 1: Image.open(os.path.join(pages_dir, f)) for i, f in enumerate(pages)}
PAD_X = 24
PAD_TOP = 12
PAD_BOTTOM = 8

def col_limits(im, c):
    if isinstance(c, dict) and c.get('col_x0') is not None and c.get('col_x1') is not None:
        try:
            x0 = max(0, min(im.width, int(c['col_x0'])))
            x1 = max(0, min(im.width, int(c['col_x1'])))
            if x1 - x0 >= 10:
                return x0, x1
        except Exception:
            pass
    half = im.width // 2
    bx0 = int(c['box'][0]) if isinstance(c, dict) else int(c[0])
    return (half, im.width) if bx0 >= half - 5 else (0, half)

covered = set()
for k in crops.keys():
    if '-' in str(k):
        try:
            a, b = [int(x) for x in str(k).split('-')[:2]]
            covered.update(range(a, b + 1))
        except Exception:
            pass

# 参与相邻计算的题：跳过被合并区间覆盖的单题
items = []
for no, c in crops.items():
    if '-' not in str(no):
        try:
            if int(no) in covered:
                continue
        except Exception:
            pass
    pg = int((c.get('page') if isinstance(c, dict) else 1) or 1)
    im = imgs.get(pg)
    if not im:
        continue
    bx = c.get('box') if isinstance(c, dict) else c
    if not bx or len(bx) < 4:
        continue
    cx0, cx1 = col_limits(im, c)
    items.append({'no': no, 'c': c, 'pg': pg, 'bx': [int(v) for v in bx], 'cx0': cx0, 'cx1': cx1})

# 同页同栏排序，按相邻题位夹住上下边界
groups = {}
for it in items:
    groups.setdefault((it['pg'], it['cx0'], it['cx1']), []).append(it)
for g in groups.values():
    g.sort(key=lambda z: z['bx'][1])
    for i, it in enumerate(g):
        im = imgs[it['pg']]
        bx0, by0, bx1, by1 = it['bx']
        cx0, cx1 = it['cx0'], it['cx1']
        x0 = min(cx0, max(cx0, bx0 - PAD_X)) if False else max(cx0, bx0 - PAD_X)
        x1 = min(cx1, bx1 + PAD_X)
        if bx1 - bx0 >= (cx1 - cx0) - 2:
            x0, x1 = cx0, cx1
        y0 = max(0, by0 - PAD_TOP)
        y1 = min(im.height, by1 + PAD_BOTTOM)
        if i > 0 and i < len(g):
            pass
        prev = g[i - 1] if i > 0 else None
        nxt = g[i + 1] if i + 1 < len(g) else None
        if prev is not None:
            y0 = max(y0, min(int(prev['bx'][3]) + 4, by0))
        else:
            y0 = max(y0, max(0, by0 - PAD_TOP))
        if nxt is not None:
            y1 = min(y1, max(int(nxt['bx'][1]) - 4, by1))
        if y1 - y0 < 30:
            y1 = min(im.height, y0 + 30)
        it['fit'] = [int(x0), int(y0), int(x1), int(y1)]

for it in items:
    it['c']['fit_box'] = it['fit']
try:
    json.dump(crops, open(crops_json, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
except Exception:
    pass

for it in items:
    im = imgs[it['pg']]
    im.crop(tuple(it['fit'])).save(os.path.join(out_dir, 'q%s.png' % it['no']))
print('cropped', len(items))
