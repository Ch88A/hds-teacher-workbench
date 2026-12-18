# -*- coding: utf-8 -*-
import sys, os, json
from PIL import Image
pages_dir, crops_json, out_dir = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(out_dir, exist_ok=True)
crops = json.load(open(crops_json, encoding='utf-8-sig'))
pages = sorted(f for f in os.listdir(pages_dir) if f.lower().endswith(('.png', '.jpg', '.jpeg')))
imgs = {i + 1: Image.open(os.path.join(pages_dir, f)) for i, f in enumerate(pages)}
W, H = next(iter(imgs.values())).size if imgs else (0, 0)
PAD = 26   # 四边各外扩 26px（用户要求 20–40px），不跨栏

def col_limits(im, bx0, bx1):
    """按栏钳制 x 边界，绝不跨栏"""
    half = im.width // 2
    right_col = bx0 >= half - 5
    if right_col:
        return half, im.width
    return 0, half

def expand_box(im, bx0, by0, bx1, by1):
    cx0, cx1 = col_limits(im, bx0, bx1)
    x0 = max(cx0, int(bx0) - PAD)
    x1 = min(cx1, int(bx1) + PAD)
    y0 = max(0, int(by0) - PAD)
    y1 = min(im.height, int(by1) + PAD)
    return x0, y0, x1, y1

for no, c in crops.items():
    if '-' in str(no):
        pg = int(c.get('page') or 1); bx0, by0, bx1, by1 = [int(v) for v in c['box']]
        im = imgs.get(pg)
        if not im: continue
        x0, y0, x1, y1 = expand_box(im, bx0, by0, bx1, by1)
        im.crop((x0, y0, x1, y1)).save(os.path.join(out_dir, 'q%s.png' % no))

# 合并区间覆盖的题号不再单独插值
covered = set()
for k in crops.keys():
    if '-' in str(k):
        try:
            a, b = [int(x) for x in str(k).split('-')[:2]]
            covered.update(range(a, b + 1))
        except Exception:
            pass
cnt = 0
for no, c in crops.items():
    if '-' in str(no): continue
    pg = int((c.get('page') if isinstance(c, dict) else 1) or 1)
    if int(no) in covered: continue
    im = imgs.get(pg)
    if not im: continue
    bx0, by0, bx1, by1 = [int(v) for v in c['box']]
    x0, y0, x1, y1 = expand_box(im, bx0, by0, bx1, by1)
    if y1 - y0 < 40: y1 = min(im.height, y0 + 40)
    im.crop((x0, y0, x1, y1)).save(os.path.join(out_dir, 'q%s.png' % no))
    cnt += 1
print('cropped', cnt)
