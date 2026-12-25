# -*- coding: utf-8 -*-
"""裁剪自检：检查每道题裁图是否包含本题题号、是否混入别题、是否漏掉本题末尾内容
用法: python crop_qa.py <pages_dir> <crops.json> <out_qa.json>
"""
import sys, os, json, glob, re
from PIL import Image
from rapidocr_onnxruntime import RapidOCR

def main():
    pages_dir, crops_f, out_f = sys.argv[1], sys.argv[2], sys.argv[3]
    crops = json.load(open(crops_f, encoding='utf-8-sig'))
    files = sorted(glob.glob(os.path.join(pages_dir, '*.png')) + glob.glob(os.path.join(pages_dir, '*.jpg')))
    ocr = RapidOCR()
    cache = None
    cache_f = os.path.join(os.path.dirname(os.path.abspath(crops_f)), 'pages_ocr_cache.json')
    try:
        if os.path.exists(cache_f):
            cache = json.load(open(cache_f, encoding='utf-8')).get('pages') or {}
    except Exception:
        cache = None
    page_lines = {}
    for pi, f in enumerate(files, 1):
        im = Image.open(f); W, H = im.size
        if cache and str(pi) in cache:
            ls = []
            for it in cache[str(pi)]:
                t = str(it[4] or '').strip()
                if not t: continue
                ls.append({'y0': float(it[1]), 'y1': float(it[3]), 'x0': float(it[0]), 'x1': float(it[2]), 't': t})
            page_lines[pi] = (W, H, ls)
            continue
        try: rr, _ = ocr(f)
        except Exception: rr = []
        ls = []
        for it in (rr or []):
            box = it[0]; t = str(it[1] or '').strip()
            if not t: continue
            x0 = min(q[0] for q in box); x1 = max(q[0] for q in box)
            y0 = min(q[1] for q in box); y1 = max(q[1] for q in box)
            ls.append({'y0': y0, 'y1': y1, 'x0': x0, 'x1': x1, 't': t})
        page_lines[pi] = (W, H, ls)
    if cache is None:
        try:
            json.dump({'pages': {str(pi): [[L['x0'], L['y0'], L['x1'], L['y1'], L['t']] for L in page_lines[pi][2]] for pi in page_lines}}, open(cache_f, 'w', encoding='utf-8'), ensure_ascii=False)
        except Exception:
            pass
    Q_RE = re.compile(r'^([0-9]{1,2})\s*[\.、．]')
    issues = []
    fixed = []
    crops_dir = sys.argv[4] if len(sys.argv) > 4 else ''
    # 如图题：自动把图区纳入裁剪（向下扩展到图片/文字最后一行，遇到下一题或页底为止）
    if crops_dir:
        try:
            import numpy as _np
            from PIL import Image as _Im
            imgs = {i + 1: _Im.open(f) for i, f in enumerate(files)}
            for key, cr in crops.items():
                pg = int(cr.get('page') or 1); bx0, by0, bx1, by1 = [int(v) for v in cr['box']]
                W, H, ls = page_lines.get(pg, (0, 0, []))
                txt = ' '.join(L['t'] for L in ls if bx0 - 2 <= (L['x0'] + L['x1']) / 2 <= bx1 + 2 and by0 - 2 <= (L['y0'] + L['y1']) / 2 <= by1 + 2)
                if '如图' not in txt and '图1' not in txt and '图2' not in txt:
                    continue
                below_starts = [L for L in ls if Q_RE.match(L['t'] and L['t']) and L['y0'] > by1 - 2 and abs((L['x0'] + L['x1']) / 2 - (bx0 + bx1) / 2) < (bx1 - bx0) / 2 + 8]
                limit = int(min([L['y0'] for L in below_starts]) - 2) if below_starts else H - 4
                im = imgs.get(pg)
                if im is None: continue
                arr = _np.asarray(im.convert('L'))
                strip = arr[max(0, by1):min(H, limit), max(0, bx0):min(W, bx1)]
                if strip.size:
                    rows = (strip < 200).sum(axis=1)
                    nz = _np.where(rows > 2)[0]
                    if len(nz):
                        last = int(nz[-1]) + max(0, by1) + 6
                        if last > by1 + 2:
                            cr['box'][3] = min(H, last); fixed.append(key)
                            im.crop((bx0, max(0, by0), bx1, min(H, last))).save(os.path.join(crops_dir, 'q' + str(key) + '.png'))
            if fixed:
                json.dump(crops, open(crops_f, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        except Exception as e:
            issues.append({'no': '-', 'type': '自动扩图失败', 'detail': str(e)[:80]})
    for key, cr in crops.items():
        pg = int(cr.get('page') or 1)
        fb = cr.get('fit_box') if (isinstance(cr.get('fit_box'), list) and len(cr.get('fit_box')) >= 4) else cr['box']
        bx0, by0, bx1, by1 = [float(v) for v in fb]
        W, H, ls = page_lines.get(pg, (0, 0, []))
        nums = ((lambda s: [n for n in range(int(s[0]), int(s[1]) + 1)])(str(key).split('-')[:2]) if '-' in str(key) else [int(str(key))])
        inner = [L for L in ls if bx0 - 2 <= (L['x0'] + L['x1']) / 2 <= bx1 + 2 and by0 - 2 <= (L['y0'] + L['y1']) / 2 <= by1 + 2]
        starts = []
        for L in inner:
            m = Q_RE.match(L['t'])
            if m: starts.append(int(m.group(1)))
        own = [n for n in nums if n in starts]
        if not own:
            # 整页 OCR 漏字很常见：再直接 OCR 裁图本身确认，避免把清晰的裁图误报成缺题号。
            try:
                _cp = os.path.join(crops_dir, 'q' + str(key) + '.png') if crops_dir else ''
                if _cp and os.path.isfile(_cp):
                    _rr, _ = ocr(_cp)
                    _tx = ' '.join(str(it[1] or '') for it in (_rr or []))
                    if any(re.search(r'(?<!\d)' + str(np) + r'(?!\d)', _tx) for np in nums):
                        own = nums[:]
            except Exception:
                pass
        if not own:
            issues.append({'no': key, 'type': '缺题号', 'detail': '裁图里找不到本题题号 ' + '/'.join(str(np) for np in nums)})
        foreign = [s for s in starts if s not in nums]
        if foreign:
            issues.append({'no': key, 'type': '混入别题', 'detail': '裁图里出现了第 ' + '、'.join(str(f) for f in sorted(set(foreign))) + ' 题'})
        # 溢出检查：框下方同一栏内、紧邻的下一行若仍是正文（非下一题题号），说明可能裁短
        colmid = (bx0 + bx1) / 2.0
        below = sorted([L for L in ls if abs((L['x0'] + L['x1']) / 2.0 - colmid) < (bx1 - bx0) / 2 + 6 and L['y0'] > by1 + 2], key=lambda z: z['y0'])
        if below:
            nxt = below[0]
            gap = nxt['y0'] - by1
            if gap < 40 and not Q_RE.match(nxt['t']) and not re.match(r'^[一二三四五六七八九十]+、', nxt['t']):
                issues.append({'no': key, 'type': '疑似裁短', 'detail': '下方不到 40px 还有文字：' + nxt['t'][:24]})
        # 多裁检查：框顶上方紧邻文字属于上一题且框高远超内容
        if by1 - by0 > H * 0.62 and len(inner) <= 3:
            issues.append({'no': key, 'type': '疑似多裁', 'detail': '框高占页面 %.0f%%，但内容只有 %d 行' % ((by1 - by0) * 100.0 / H, len(inner))})
    res = {'ok': len(issues) == 0, 'checked': len(crops), 'fixed': fixed, 'issues': issues}
    json.dump(res, open(out_f, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('cropQA checked=%d issues=%d' % (len(crops), len(issues)))

if __name__ == '__main__':
    main()
