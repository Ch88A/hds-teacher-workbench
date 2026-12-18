# -*- coding: utf-8 -*-
"""遮罩式（不规则）裁剪：保留本题内容与图形，把框内混入的其他题文字/页眉页脚涂白
用法: python crop_mask.py <pages_dir> <crops.json> <crops_dir>
"""
import sys, os, json, glob, re
from PIL import Image, ImageDraw
from rapidocr_onnxruntime import RapidOCR

Q_RE = re.compile(r'^([0-9]{1,2})\s*[\.、．]')
SEC_RE = re.compile(r'^[一二三四五六七八九十]+\s*[、.．]')

def main():
    pages_dir, crops_f, out_dir = sys.argv[1], sys.argv[2], sys.argv[3]
    crops = json.load(open(crops_f, encoding='utf-8-sig'))
    files = sorted(glob.glob(os.path.join(pages_dir, '*.png')) + glob.glob(os.path.join(pages_dir, '*.jpg')))
    ocr = RapidOCR()
    page_imgs = {i + 1: Image.open(f).convert('RGB') for i, f in enumerate(files)}
    page_lines = {}
    cache = None
    try:
        cache_f = os.path.join(os.path.dirname(os.path.abspath(crops_f)), 'pages_ocr_cache.json')
        if os.path.exists(cache_f):
            cache = json.load(open(cache_f, encoding='utf-8')).get('pages') or {}
    except Exception:
        cache = None
    for pi, f in enumerate(files, 1):
        if cache and str(pi) in cache:
            ls = []
            for it in cache[str(pi)]:
                t = str(it[4] or '').strip()
                if not t: continue
                ls.append({'x0': float(it[0]), 'x1': float(it[2]), 'y0': float(it[1]), 'y1': float(it[3]), 't': t})
            page_lines[pi] = ls
            continue
        try: rr, _ = ocr(f)
        except Exception: rr = []
        ls = []
        for it in (rr or []):
            box = it[0]; t = str(it[1] or '').strip()
            if not t: continue
            ls.append({'x0': min(q[0] for q in box), 'x1': max(q[0] for q in box),
                       'y0': min(q[1] for q in box), 'y1': max(q[1] for q in box), 't': t})
        page_lines[pi] = ls
    masked = []
    for key, cr in crops.items():
        pg = int(cr.get('page') or 1); bx0, by0, bx1, by1 = [float(v) for v in cr['box']]
        im0 = page_imgs.get(pg)
        if im0 is None: continue
        im = im0.copy()   # 每道题在副本上遮罩，避免互相污染
        Wp, Hp = im.size
        half = Wp // 2
        right_col = bx0 >= half - 5
        cx0, cx1 = (half, Wp) if right_col else (0, half)
        PAD = 26
        ex0 = max(cx0, int(bx0) - PAD); ex1 = min(cx1, int(bx1) + PAD)
        ey0 = max(0, int(by0) - PAD); ey1 = min(Hp, int(by1) + PAD)
        nums = ((lambda s: [n for n in range(int(s[0]), int(s[1]) + 1)])(str(key).split('-')[:2]) if '-' in str(key) else [int(str(key))])
        ls = page_lines.get(pg, [])
        inside = [L for L in ls if ex0 - 2 <= (L['x0'] + L['x1']) / 2 <= ex1 + 2 and ey0 - 2 <= (L['y0'] + L['y1']) / 2 <= ey1 + 2]
        own_starts = [L for L in inside if Q_RE.match(L['t']) and int(Q_RE.match(L['t']).group(1)) in nums]
        own_y = min(L['y0'] for L in own_starts) if own_starts else (by0 + 6)
        foreign_y = min([L['y0'] for L in inside if Q_RE.match(L['t']) and int(Q_RE.match(L['t']).group(1)) not in nums] + [1e9])
        draw = ImageDraw.Draw(im)
        changed = False
        for L in inside:
            m = Q_RE.match(L['t'])
            is_foreign_start = bool(m and int(m.group(1)) not in nums)
            is_above_own = L['y0'] < own_y - 6
            is_below_foreign = (not is_above_own) and L['y1'] > foreign_y + 4 and foreign_y < 1e9
            is_noise = bool(SEC_RE.match(L['t'])) or bool(re.search(r'第\s*\d+\s*页|参考答案|数学试卷|注意事项', L['t']))
            if is_foreign_start or is_above_own or is_below_foreign or is_noise:
                pad = 5
                ry0 = max(0, L['y0'] - pad); ry1 = L['y1'] + pad
                # 遮罩矩形不要压到本题/别题的分界线内，避免把本题第一行或下一题题干擦掉
                if is_above_own: ry1 = min(ry1, own_y - 2)
                if is_below_foreign and foreign_y < 1e9: ry0 = max(ry0, foreign_y - 2)
                if ry1 > ry0:
                    draw.rectangle([max(0, L['x0'] - pad), ry0, L['x1'] + pad, ry1], fill=(255, 255, 255))
                    changed = True
        if changed:
            masked.append(key)
        im.crop((int(ex0), int(ey0), int(ex1), int(ey1))).save(os.path.join(out_dir, 'q' + str(key) + '.png'))
    print('crop_mask done', len(crops), 'masked', len(masked))

if __name__ == '__main__':
    main()
