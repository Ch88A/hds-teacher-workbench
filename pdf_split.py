# -*- coding: utf-8 -*-
"""原卷 PDF -> 整页图 + 题位裁切坐标（供错题库 --pages-dir/--crops 使用）。

v2: 支持 1..120 题；按内容动态识别 1/2/4 栏（横版多栏/竖版两栏/单栏），
每道题写入 col_x0/col_x1（本栏左右边界），crop_questions 据此不再固定半栏、不跨栏。
用法: python pdf_split.py <pdf> <out_dir> [dpi] [crops.json] [--max 120] [--cols auto|1|2|4] [--merge 16-20,71-75]
"""
import sys, os, json, re
import fitz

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
    """返回 [{'x0','x1'}]；按文字行左边界聚类，动态判断 4/2/1 栏。"""
    narrow = [it for it in items if 3 < (it['x1'] - it['x0']) < 0.55 * W]
    mode = str(mode or 'auto').lower()
    cand = []
    if mode in ('1', '2', '3', '4'):
        cand = [int(mode)]
    elif mode in ('0', 'auto', ''):
        cand = [4, 2, 1] if W > H * 1.2 else [2, 1]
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
        need_gap = max(0.07 * W, 30)
        if all(g > need_gap for g in gaps):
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

def _noise_line(t):
    s = str(t or '').strip()
    if not s: return True
    if re.match(r'^(注意事项|考试时间|考试说明|本试卷|第\s*\d+\s*页|英语试卷|English\s+(Test|Exam)|Part\s+[IVX]+)', s, re.I):
        return True
    return False

pos, max_no, cols_mode, merges = parse_args(sys.argv[1:])
pdf, out_dir = pos[0], pos[1]
dpi = int(pos[2]) if len(pos) > 2 else 150
crops_path = pos[3] if len(pos) > 3 else ''

os.makedirs(out_dir, exist_ok=True)
doc = fitz.open(pdf)
scale = dpi / 72.0
pages = []
for pi, page in enumerate(doc):
    pix = page.get_pixmap(dpi=dpi)
    pix.save(os.path.join(out_dir, 'p%02d.png' % (pi + 1)))
    W, H = pix.width, pix.height
    lines = []
    d = page.get_text('dict')
    for b in d.get('blocks', []):
        for l in b.get('lines', []):
            txt = ''.join(s.get('text', '') for s in l.get('spans', [])).strip()
            if not txt: continue
            bx0, by0, bx1, by1 = l.get('bbox') or [0, 0, 0, 0]
            lines.append({'x0': bx0 * scale, 'x1': bx1 * scale, 'y0': by0 * scale, 'y1': by1 * scale, 't': txt})
    cols = detect_columns(lines, W, H, cols_mode)
    pages.append({'W': W, 'H': H, 'lines': lines, 'cols': cols})

crops = {}
last_no = 0
for pi, pd in enumerate(pages, 1):
    W, H = pd['W'], pd['H']
    for ci, col in enumerate(pd['cols']):
        x0, x1 = int(col['x0']), int(col['x1'])
        # 用左边界归栏，宽标题归到首栏但不当作题号
        its = [l for l in pd['lines'] if (x0 - 1) <= l['x0'] < x1]
        its.sort(key=lambda z: (z['y0'], z['x0']))
        if not its: continue
        starts = []
        for l in its:
            txt = l['t'].strip()
            if _noise_line(txt): continue
            mr = re.match(r'^[（(]?(\d{1,3})\s*[-–—~至]\s*(\d{1,3})\s*[.、．]', txt)
            if mr:
                a, b = int(mr.group(1)), int(mr.group(2))
                if 1 <= a < b <= max_no and a > last_no:
                    starts.append({'no': a, 'end': b, 'key': str(a) + '-' + str(b), 'y': float(l['y0'])})
                    last_no = b
                continue
            m = re.match(r'^[（(]?(\d{1,3})\s*[.、．](?!\d)', txt)
            if not m: continue
            n = int(m.group(1))
            if not (1 <= n <= max_no): continue
            if n <= last_no: continue
            starts.append({'no': n, 'end': n, 'key': str(n), 'y': float(l['y0'])})
            last_no = n
        if not starts: continue
        starts.sort(key=lambda z: z['y'])
        content = [l['y1'] for l in its if l['y1'] < H * 0.94] or [l['y1'] for l in its] or [H]
        col_bottom = min(H, int(max(content) + 10))
        for i, s in enumerate(starts):
            y = int(s['y'])
            y2 = int(starts[i + 1]['y']) - 3 if i + 1 < len(starts) else col_bottom
            if y2 - y < 30: y2 = min(H, y + 50)
            y2 = max(y + 20, min(H, y2))
            crops[s['key']] = {'page': pi, 'box': [x0, max(0, y - 4), x1, y2], 'col_x0': x0, 'col_x1': x1}

# 可选题号合并（如 16-20 这五题合为一题）：只合并同页题号。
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

if crops_path:
    json.dump(crops, open(crops_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('pages', len(doc), 'questions', len(crops), 'cols', ','.join(str(len(p['cols'])) for p in pages))
