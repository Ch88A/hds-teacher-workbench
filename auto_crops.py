# -*- coding: utf-8 -*-
"""按 OCR 框 + 墨迹空白自动生成每道题的裁切坐标 crops.json。

v2: 支持 1..120 题；每页按内容动态识别 4 栏（横版）/ 2 栏（竖版）/ 1 栏；
题号漏识别时按墨迹空白/放大 OCR 补齐；crops 写入 col_x0/col_x1；绝不跨栏。
用法: python auto_crops.py <pages_dir> <out_crops.json> [--merge 16-20,71-75] [--max 120] [--cols auto|1|2|4]
"""
import sys, os, re, json, glob
from PIL import Image
import numpy as np
from rapidocr_onnxruntime import RapidOCR

def parse_args(argv):
    max_no, cols_mode, merges, expect, pos = 120, 'auto', [], [], []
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
        if a == '--expect' and i + 1 < len(argv):
            expect = [x.strip() for x in argv[i + 1].split(',') if x.strip()]; i += 2; continue
        if a.startswith('--'):
            i += 1; continue
        pos.append(a); i += 1
    return pos, max_no, cols_mode, merges, expect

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

def detect_columns_ink(gray, W, H, mode='auto'):
    """按页面竖向空白沟（投影）找栏：扫描/旋转页比 OCR 框 x 聚类稳定得多。返回 None 表示未找到。"""
    try:
        a = np.asarray(gray)
        body = a[int(H * 0.06):int(H * 0.96), :]
        ink = (body < 180).sum(axis=0)
        thr = max(3, int(body.shape[0] * 0.0015))
        emp = ink <= thr
        runs = []
        st = None
        for i, v in enumerate(emp):
            if v and st is None: st = i
            if (not v) and st is not None:
                runs.append((st, i)); st = None
        if st is not None: runs.append((st, W))
        cuts = []
        minw = max(12, int(0.012 * W))
        for s0, e0 in runs:
            if s0 <= W * 0.025 or e0 >= W * 0.975: continue
            if e0 - s0 >= minw:
                cuts.append((s0 + e0) // 2)
        bounds = [0] + cuts + [W]
        cols = [bounds[j + 1] - bounds[j] for j in range(len(bounds) - 1)]
        if not cols or any(c < 0.12 * W for c in cols): return None
        if len(cols) > 4: return None
        m = str(mode or 'auto').lower()
        if m in ('1', '2', '3', '4'):
            if len(cols) != int(m): return None
        elif len(cols) < 2 and W > H * 1.1:
            pass
        return [{'x0': int(bounds[j]), 'x1': int(bounds[j + 1])} for j in range(len(cols))]
    except Exception:
        return None

def detect_columns_anchor(items, W, H, mode='auto'):
    """\u6309\u9898\u53f7\u951a\u70b9\u7684 x \u5206\u5e03\u805a\u7c7b\u8bc6\u522b\u680f\uff1a\u4e0d\u4f9d\u8d56\u58a8\u8ff9\u5782\u7ebf\uff0c\u907f\u514d\u771f\u5b9e\u5bfc\u5b66\u6848\u3001\u7b54\u9898\u6846\u3001\u5757\u95f4\u7a7a\u767d\u9020\u6210\u7684\u5047\u5206\u680f\u628a\u4e00\u680f\u9898\u76ee\u5207\u6210\u788e\u7247\u3002"""
    ax = [it for it in items if re.match(r'^\s*\d{1,3}\s*[\.\u3001\uff0e)]', str(it.get('t') or ''))]
    if len(ax) < 2:
        return None
    xs = sorted(float(it['x0']) for it in ax)
    gap = max(0.055 * W, 55.0)
    groups = []; cur = [xs[0]]
    for x in xs[1:]:
        if x - cur[-1] > gap:
            groups.append(cur); cur = [x]
        else:
            cur.append(x)
    groups.append(cur)
    m = str(mode or 'auto').lower()
    if len(groups) > 4:
        return None
    if m in ('1', '2', '3', '4') and len(groups) != int(m):
        return None
    if len(groups) == 1:
        return [{'x0': 0, 'x1': int(W)}]
    bounds = [0]
    for gi in range(len(groups) - 1):
        right_min = min(groups[gi + 1])
        b = int(right_min - max(28.0, 0.015 * W))
        b = max(bounds[-1] + int(0.10 * W), min(int(W) - 10, b))
        bounds.append(b)
    bounds.append(int(W))
    widths = [bounds[j + 1] - bounds[j] for j in range(len(bounds) - 1)]
    if any(w < 0.10 * W for w in widths):
        return None
    return [{'x0': bounds[j], 'x1': bounds[j + 1]} for j in range(len(bounds) - 1)]

def detect_columns(items, W, H, mode='auto', gray=None):
    anch = detect_columns_anchor(items, W, H, mode)
    if anch:
        return anch
    if gray is not None:
        ink = detect_columns_ink(gray, W, H, mode)
        if ink:
            return ink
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

def ink_bands(img_gray, x0, x1, y0, y1):
    arr = img_gray[max(0, int(y0)):int(y1), max(0, int(x0)):int(x1)]
    if arr.size == 0: return []
    dark = (arr < 128).sum(axis=1)
    bands = []; st = None
    for i, v in enumerate(dark):
        if v > 2 and st is None: st = i
        if v <= 2 and st is not None:
            if i - st >= 4: bands.append((int(y0) + st, int(y0) + i))
            st = None
    if st is not None: bands.append((int(y0) + st, int(y0) + len(dark)))
    return bands

def split_missing(bands, need):
    if not bands: return None
    if need <= 0: return [(bands[0][0], bands[-1][1])]
    gaps = [(bands[i + 1][0] - bands[i][1], i) for i in range(len(bands) - 1)]
    gaps.sort(reverse=True)
    cuts = sorted([i for _, i in gaps[:need]])
    if len(cuts) < need: return None
    out = []; prev = 0
    for cidx in cuts:
        out.append((bands[prev][0], bands[cidx][1])); prev = cidx + 1
    out.append((bands[prev][0], bands[-1][1]))
    return out

def find_titles_in_region(ocr, im, x0, x1, yA, yB, want):
    import tempfile
    try:
        xa = int(max(0, x0)); xb = int(min(im.size[0], x1))
        ya = int(max(0, yA)); yb = int(min(im.size[1], yB))
        if xb - xa < 30 or yb - ya < 25: return {}
        crop = im.crop((xa, ya, xb, yb))
        sc = 1.6
        crop = crop.resize((int(crop.size[0] * sc), int(crop.size[1] * sc)))
        tmp = tempfile.NamedTemporaryFile(suffix='.png', delete=False)
        tmp.close()
        crop.save(tmp.name)
        try:
            rr, _ = ocr(tmp.name)
        finally:
            try: os.remove(tmp.name)
            except Exception: pass
    except Exception:
        return {}
    found = {}
    for it in (rr or []):
        box = it[0]; txt = str(it[1] or '').strip()
        m = re.match(r'^(\d{1,3})\s*[\.、．](?!\d)', txt)
        if not m: continue
        no = int(m.group(1))
        if no in want and no not in found:
            found[no] = min(q[1] for q in box) / sc + ya
    return found

def main():
    pos, max_no, cols_mode, merges, expect_raw = parse_args(sys.argv[1:])
    exp_nums = []
    for _x in expect_raw:
        try:
            _n = int(_x)
            if 1 <= _n <= max_no: exp_nums.append(_n)
        except Exception: pass
    exp_nums = sorted(set(exp_nums)); exp_set = set(exp_nums)
    pages_dir, out = pos[0], pos[1]
    files = sorted(glob.glob(os.path.join(pages_dir, '*.png')) + glob.glob(os.path.join(pages_dir, '*.jpg')))
    ocr = RapidOCR()
    crops = {}
    ocr_cache = {}
    prevMax = 0
    page_data = {}
    for pi, f in enumerate(files, 1):
        im = Image.open(f); W, H = im.size
        gray = np.asarray(im.convert('L'))
        try: rr, _ = ocr(f)
        except Exception: rr = []
        page_text = ' '.join(str(it[1] or '') for it in (rr or []))
        if any(k in page_text for k in ('考生禁填', '缺考', '答题卡', '密封线')):
            continue
        items = []
        for it in (rr or []):
            box = it[0]; txt = str(it[1] or '').strip()
            if not txt: continue
            x0 = min(q[0] for q in box); x1 = max(q[0] for q in box)
            y0 = min(q[1] for q in box); y1 = max(q[1] for q in box)
            items.append({'x0': x0, 'x1': x1, 'y0': y0, 'y1': y1, 't': txt})
            ocr_cache.setdefault(str(pi), []).append([x0, y0, x1, y1, txt])
        cols = detect_columns(items, W, H, cols_mode, gray)
        page_data[pi] = {'W': W, 'H': H, 'gray': gray, 'items': items, 'cols': cols}
        for ci, colr in enumerate(cols):
            x0 = int(colr['x0']); x1 = int(colr['x1'])
            lines = [it for it in items if (x0 - 1) <= it['x0'] < x1]
            lines.sort(key=lambda z: (z['y0'], z['x0']))
            if not lines: continue
            floorY = 0
            if pi == 1 and ci == 0:
                for L in lines:
                    if re.match(r'^[一二三四五六七八九十]+\s*[、.．]', L['t'].strip()):
                        floorY = L['y0']; break
            starts = []
            last_local = prevMax
            for L in lines:
                if L['y0'] <= floorY: continue
                t = L['t'].strip()
                if re.match(r'^[（(]', t): continue
                mr = re.match(r'^(\d{1,3})\s*[-–—~至]\s*(\d{1,3})\s*[\.、．](?!\d)', t)
                if mr:
                    a0, b0 = int(mr.group(1)), int(mr.group(2))
                    if 1 <= a0 < b0 <= max_no and a0 > last_local:
                        starts.append({'no': a0, 'end': b0, 'key': str(a0) + '-' + str(b0), 'y': L['y0']})
                        last_local = b0
                    continue
                m = re.match(r'^(\d{1,3})\s*[\.、．](?!\d)', t)
                if not m: continue
                no = int(m.group(1))
                if no < 1 or no > max_no: continue
                if no <= last_local: continue
                starts.append({'no': no, 'end': no, 'key': str(no), 'y': L['y0']})
                last_local = no
            if not starts: continue
            # 题号漏识别：对缺号区间放大 OCR 再找「缺号.」标题行
            found_titles = {}
            try:
                ranges = []
                for k in range(1, len(starts)):
                    pno, pend, py0 = starts[k - 1]['no'], starts[k - 1]['end'], starts[k - 1]['y']
                    no2, ny0 = starts[k]['no'], starts[k]['y']
                    if no2 - pend > 1:
                        ranges.append((pend + 1, no2 - 1, py0, ny0))
                if prevMax + 1 < starts[0]['no']:
                    ranges.append((prevMax + 1, starts[0]['no'] - 1, max(0, floorY - 2), starts[0]['y']))
                for a2, b2, ya2, yb2 in ranges:
                    want = set(range(a2, b2 + 1))
                    got = find_titles_in_region(ocr, im, x0, x1, max(0, ya2 - 4), min(H, yb2 - 2), want)
                    if got: found_titles.update(got)
            except Exception:
                found_titles = {}
            lastY = H - 12
            tops = {}
            # 收集题号 -> 上边界；范围题号按 key 记录
            for k, s in enumerate(starts):
                pno, pend = s['no'], s['end']
                nxtY = starts[k + 1]['y'] if k + 1 < len(starts) else lastY
                if k > 0:
                    miss = s['no'] - starts[k - 1]['end'] - 1
                    if miss > 0:
                        bands = ink_bands(gray, x0, x1, starts[k - 1]['y'], s['y'])
                        parts = split_missing(bands, miss) if bands else None
                        if parts and len(parts) >= miss + 1:
                            for j2 in range(miss):
                                tops[str(starts[k - 1]['end'] + 1 + j2)] = parts[j2 + 1][0]
                top = max(0, int(s['y']) - 6)
                key = s['key']
                if key in tops: top = min(top, tops[key])
                tops[key] = top
            firstNo = starts[0]['no']
            if firstNo > prevMax + 1:
                miss = firstNo - prevMax - 1
                bands = ink_bands(gray, x0, x1, floorY, starts[0]['y'])
                parts = split_missing(bands, miss) if bands else None
                if parts and len(parts) >= miss + 1:
                    for j2 in range(miss):
                        tops[str(prevMax + 1 + j2)] = parts[j2][0]
                elif floorY > 0:
                    for j2 in range(miss):
                        tops[str(prevMax + 1 + j2)] = floorY
            for mn, yy in found_titles.items():
                if str(mn) not in tops:
                    tops[str(mn)] = max(0, int(yy) - 6)
            def _key_sort(k):
                m0 = re.match(r'^(\d+)', str(k))
                return (int(m0.group(1)) if m0 else 99999, str(k))
            keys = sorted(tops.keys(), key=_key_sort)
            for idx, key in enumerate(keys):
                yTop = int(tops[key])
                yBot = int(tops[keys[idx + 1]]) - 2 if idx + 1 < len(keys) else lastY
                if yBot - yTop < 30: yBot = min(H, yTop + 50)
                box = [x0, max(0, yTop), x1, min(H, yBot)]
                if key in crops and crops[key]['page'] == pi:
                    pb = crops[key]['box']
                    box = [min(pb[0], box[0]), min(pb[1], box[1]), max(pb[2], box[2]), max(pb[3], box[3])]
                crops[key] = {'page': pi, 'box': box, 'col_x0': x0, 'col_x1': x1}
            if starts:
                prevMax = max(prevMax, max(int(s['end']) for s in starts))
    # ---- 期望题号全覆盖 + 按实际 OCR 文本扩张每题的 x 范围（不再被可能过窄的栏边界截断） ----
    try:
        orig = {}
        for k, c in crops.items():
            if '-' in str(k):
                continue
            try: n = int(k)
            except Exception: continue
            if exp_nums and n not in exp_set: continue
            pg0 = int(c.get('page') or 1); st0 = page_data.get(pg0)
            if not st0: continue
            bb = c.get('box') or [0, 0, st0['W'], 0]
            orig[n] = {'page': pg0, 'x0': float(c.get('col_x0', bb[0])), 'x1': float(c.get('col_x1', bb[2])), 'y': float(bb[1]) + 6.0}
        if exp_nums:
            for n in exp_nums:
                if n in orig: continue
                pn = max([k for k in orig if k < n], default=None)
                nn = min([k for k in orig if k > n], default=None)
                if pn is not None and nn is not None:
                    p = orig[pn]; q = orig[nn]
                    if p['page'] == q['page'] and abs(p['x0'] - q['x0']) < 5 and abs(p['x1'] - q['x1']) < 5 and q['y'] > p['y'] + 20:
                        orig[n] = {'page': p['page'], 'x0': p['x0'], 'x1': p['x1'], 'y': p['y'] + (q['y'] - p['y']) * (n - pn) / (nn - pn)}
            tail_groups = {}
            for n in exp_nums:
                if n in orig: continue
                pn = max([k for k in orig if k < n], default=None)
                if pn is not None:
                    tail_groups.setdefault(pn, []).append(n)
                else:
                    nn = min([k for k in orig if k > n], default=None)
                    if nn is not None:
                        q = orig[nn]; orig[n] = {'page': q['page'], 'x0': q['x0'], 'x1': q['x1'], 'y': max(0.0, q['y'] - 45.0 * (nn - n))}
            for pn, ns in tail_groups.items():
                ns = sorted(ns); p = orig[pn]; st0 = page_data.get(p['page'])
                if not st0: continue
                H0 = st0['H']; y0 = p['y']; y1 = H0 - 12
                bands = ink_bands(st0['gray'], int(p['x0']), int(p['x1']), int(y0), int(y1))
                parts = split_missing(bands, len(ns)) if bands else None
                if parts and len(parts) >= len(ns) + 1:
                    ys = [parts[j + 1][0] for j in range(len(ns))]
                else:
                    ys = [y0 + (y1 - y0) * (j + 1) / (len(ns) + 1) for j in range(len(ns))]
                for n, yy in zip(ns, ys):
                    orig[n] = {'page': p['page'], 'x0': p['x0'], 'x1': p['x1'], 'y': yy}
        groups = {}
        for n, a in orig.items():
            groups.setdefault((a['page'], round(a['x0']), round(a['x1'])), []).append((n, a))
        newcrops = {}
        for (pg, x0, x1), arr in groups.items():
            st0 = page_data.get(pg); W0 = st0['W']; H0 = st0['H']; its0 = st0['items']
            arr.sort(key=lambda z: z[1]['y'])
            for i, (n, a) in enumerate(arr):
                yTop = max(0, int(a['y']) - 6)
                yBot = int(arr[i + 1][1]['y']) - 2 if i + 1 < len(arr) else H0 - 12
                if yBot - yTop < 24:
                    yBot = min(H0, max(yTop + 24, int(a['y']) + 40))
                ls = [it for it in its0 if it['x0'] >= x0 - 1 and it['x0'] < x1 and it['y1'] > yTop and it['y0'] < yBot]
                nx0 = float(x0); nx1 = float(x1)
                if ls:
                    nx0 = min(nx0, min(it['x0'] for it in ls) - 12.0)
                    nx1 = max(nx1, max(it['x1'] for it in ls) + 12.0)
                nx0 = max(0.0, nx0); nx1 = min(float(W0), nx1)
                newcrops[str(n)] = {'page': pg, 'box': [int(nx0), yTop, int(nx1), yBot], 'col_x0': int(nx0), 'col_x1': int(nx1)}
        if newcrops:
            crops = {**newcrops, **{k: v for k, v in crops.items() if '-' in str(k)}}
    except Exception as e:
        print('postfill warning', str(e)[:120])

    # 合并题号（只合并同页）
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
        for k in ks: crops.pop(k, None)
    json.dump(crops, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    try:
        json.dump({'pages': ocr_cache}, open(os.path.join(os.path.dirname(os.path.abspath(out)), 'pages_ocr_cache.json'), 'w', encoding='utf-8'), ensure_ascii=False)
    except Exception:
        pass
    print('auto crops', len(crops), 'pages', len(files))

if __name__ == '__main__':
    main()
