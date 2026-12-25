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
        # 优先使用 crop_questions 写入的 fit_box（已按相邻题位/栏边界夹好）。旧坐标才自行扩边。
        if cr.get('fit_box') and len(cr['fit_box']) >= 4:
            ex0, ey0, ex1, ey1 = [int(v) for v in cr['fit_box']]
            ex0, ex1 = max(0, min(Wp, ex0)), max(0, min(Wp, ex1))
            ey0, ey1 = max(0, min(Hp, ey0)), max(0, min(Hp, ey1))
        else:
            try:
                if cr.get('col_x0') is not None and cr.get('col_x1') is not None and int(cr['col_x1']) - int(cr['col_x0']) >= 10:
                    cx0, cx1 = max(0, min(Wp, int(cr['col_x0']))), max(0, min(Wp, int(cr['col_x1'])))
                else:
                    raise ValueError('no col')
            except Exception:
                half = Wp // 2
                right_col = bx0 >= half - 5
                cx0, cx1 = (half, Wp) if right_col else (0, half)
            PAD = 24
            ex0 = max(cx0, int(bx0) - PAD); ex1 = min(cx1, int(bx1) + PAD)
            ey0 = max(0, int(by0) - 12); ey1 = min(Hp, int(by1) + 8)
        nums = ((lambda s: [n for n in range(int(s[0]), int(s[1]) + 1)])(str(key).split('-')[:2]) if '-' in str(key) else [int(str(key))])
        ls = page_lines.get(pg, [])
        inside = [L for L in ls if ex0 - 2 <= (L['x0'] + L['x1']) / 2 <= ex1 + 2 and L['y1'] > ey0 + 2 and L['y0'] < ey1 - 2]
        draw = ImageDraw.Draw(im)
        changed = False
        for L in inside:
            m = Q_RE.match(L['t'])
            is_foreign_start = bool(m and int(m.group(1)) not in nums)
            is_noise = bool(SEC_RE.match(L['t'])) or bool(re.search(r'第\s*\d+\s*页|参考答案|注意事项', L['t']))
            # 只擦掉明确识别为别题题号/大题号/页眉页脚的行；不再根据低置信度 OCR 的“上方还有字”去抹掉裁切框顶行，避免把本题题干擦缺。
            if is_foreign_start or is_noise:
                pad = 4
                ry0 = max(ey0, L['y0'] - pad); ry1 = min(ey1, L['y1'] + pad)
                if ry1 > ry0:
                    draw.rectangle([max(ex0, L['x0'] - pad), ry0, min(ex1, L['x1'] + pad), ry1], fill=(255, 255, 255))
                    changed = True
        if changed:
            masked.append(key)
        im.crop((int(ex0), int(ey0), int(ex1), int(ey1))).save(os.path.join(out_dir, 'q' + str(key) + '.png'))
    print('crop_mask done', len(crops), 'masked', len(masked))

if __name__ == '__main__':
    main()
