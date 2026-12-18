# -*- coding: utf-8 -*-
"""错题重组卷生成器：从错题库调用原卷裁图，按 A3 横向两栏标准试卷排版。
用法: python build_retest_paper.py spec.json
spec: {title, subtitle, out, exams:[{examName, short, items:[{no,type,score,topic,image,dir}]}], ...}
"""
import sys, os, json, re, math, glob, hashlib, time
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from docx import Document
from docx.shared import Cm, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

WB = os.path.dirname(os.path.abspath(__file__))
CACHE_F = os.path.join(WB, 'retest_ocr_cache.json')
try:
    CACHE = json.load(open(CACHE_F, encoding='utf-8'))
except Exception:
    CACHE = {}
_OCR = None

def ocr_lines(path):
    global _OCR
    try:
        raw = open(path, 'rb').read()
        h = hashlib.md5(raw).hexdigest()
    except Exception:
        return []
    if h in CACHE:
        return CACHE[h]
    from rapidocr_onnxruntime import RapidOCR
    if _OCR is None:
        _OCR = RapidOCR()
    res, _ = _OCR(path)
    lines = []
    for it in (res or []):
        box = it[0]
        t = str(it[1] or '').strip()
        if not t:
            continue
        xs = [float(p[0]) for p in box]
        ys = [float(p[1]) for p in box]
        lines.append([min(xs), min(ys), max(xs), max(ys), t])
    lines.sort(key=lambda z: (z[1], z[0]))
    CACHE[h] = lines
    try:
        json.dump(CACHE, open(CACHE_F, 'w', encoding='utf-8'), ensure_ascii=False)
    except Exception:
        pass
    return lines

# ---------------- 图片清理 ----------------
def clean_src(path, out_path):
    """去扫描边框线、底部右下角孤立水印/杂块，裁掉多余白边。"""
    im = Image.open(path).convert('RGB')
    arr = np.asarray(im).copy()
    g = np.asarray(im.convert('L'))
    dark = g < 200
    H, W = dark.shape
    keep = dark.copy()
    # 先清掉紧贴边缘的扫描边框/残线（只动最外侧 12px，避免误伤图里的坐标轴）
    for x in list(range(0, 12)) + list(range(max(0, W - 14), W)):
        if dark[:, x].mean() > 0.14:
            keep[:, x] = False; arr[:, x] = 255
    for y in list(range(0, 7)) + list(range(max(0, H - 7), H)):
        if dark[y, :].mean() > 0.22:
            keep[y, :] = False; arr[y, :] = 255
    kill_cols = dark.mean(axis=0) > 0.72
    kill_rows = dark.mean(axis=1) > 0.72
    if kill_cols.any():
        keep[:, kill_cols] = False
        arr[:, kill_cols] = 255
    if kill_rows.any():
        keep[kill_rows, :] = False
        arr[kill_rows, :] = 255
    rows = np.where(keep.any(axis=1))[0]
    bands = []
    if len(rows):
        s = p = rows[0]
        for r in rows[1:]:
            if r - p <= 3:
                p = r
            else:
                bands.append((s, p))
                s = p = r
        bands.append((s, p))
    # 把相邻小带（水印由二维码+文字多带组成）合并成块，再判断末尾块是否像右下角水印
    blocks = []
    for bd in bands:
        if blocks and bd[0] - blocks[-1][1] <= 12:
            blocks[-1] = (blocks[-1][0], bd[1])
        else:
            blocks.append(bd)
    if len(blocks) >= 2:
        y0, y1 = blocks[-1]
        _, p1 = blocks[-2]
        gap = y0 - p1
        xs = np.where(keep[y0:y1 + 1].any(axis=0))[0]
        if len(xs):
            bw = xs.max() - xs.min() + 1
            if (y1 - y0 + 1) <= 120 and gap >= 12 and xs.min() >= 0.58 * W and bw <= 0.42 * W and y0 >= 0.35 * H:
                keep[y0:y1 + 1, :] = False
                arr[y0:y1 + 1, :] = 255
    ys, xs = np.where(keep)
    if not len(ys):
        im.save(out_path)
        return out_path
    pad = 16
    x0 = max(0, int(xs.min()) - pad)
    x1 = min(W - 1, int(xs.max()) + pad)
    y0 = max(0, int(ys.min()) - pad)
    y1 = min(H - 1, int(ys.max()) + pad)
    Image.fromarray(arr[y0:y1 + 1, x0:x1 + 1]).save(out_path)
    return out_path

def cut_after_question(path, orig_no):
    """原卷裁图若误把下一题也带进来（如 2018 q21 连到 q22），按下一题的题号行切断。"""
    try:
        lines = ocr_lines(path)
        if not lines:
            return
        im = Image.open(path)
        W_, H_ = im.size
        first_no = int(re.sub(r'\D', '', str(orig_no)) or 0)
        # 1) 顶部：裁到本题题号那一行（去掉上面的上一题残片/大题标题）；若本题图在文字上方（有“第N题图”在题号上方）则保留图
        own = [L for L in lines if re.match(r'^\s*%d\s*[.．、]' % first_no, L[4])] if first_no else []
        if own:
            y_own = min(L[1] for L in own)
            has_label_above = any(re.match(r'^第\s*%d\s*题图' % first_no, L[4]) and L[1] < y_own - 2 for L in lines)
            if y_own > 12 and not has_label_above:
                im = im.crop((0, max(0, int(y_own - 7)), W_, H_))
                W_, H_ = im.size
                im.save(path)
                # OCR 坐标同步平移
                lines = [[x0, y0 - max(0, int(y_own - 7)), x1, y1 - max(0, int(y_own - 7)), t] for (x0, y0, x1, y1, t) in lines]
        # 2) 底部：若误带入下一题（出现更大题号行），切断
        cut_y = None
        for (x0, y0, x1, y1, t) in lines:
            m = re.match(r'^\s*(\d{1,2})\s*[.．、]', t)
            if m and first_no:
                n = int(m.group(1))
                if n > first_no:
                    if cut_y is None or y0 < cut_y:
                        cut_y = y0
        if cut_y is not None and cut_y > 0.22 * H_:
            im = Image.open(path).crop((0, 0, W_, max(20, int(cut_y - 6))))
            im.save(path)
    except Exception:
        pass

def erase_number(path):
    """把图里原本的题号抹掉（新题号统一写在左侧栏，避免重复/串号）。"""
    im = Image.open(path).convert('RGB')
    lines = ocr_lines(path)
    cands = []
    for (x0, y0, x1, y1, t) in lines:
        m = re.match(r'^\s*(\d{1,2})\s*([.．、])', t)
        if m:
            cands.append((y0, x0, x1, y1, t, m))
    if not cands:
        return False
    cands.sort(key=lambda z: (z[0], z[1]))
    y0, x0, x1, y1, t, m = cands[0]
    h = max(14.0, y1 - y0)
    w = len(m.group(1)) * 0.40 * h + (0.52 if m.group(2) in '．' else 0.28) * h + 2
    d = ImageDraw.Draw(im)
    d.rectangle([x0 - 2, y0 - 3, x0 + w, y1 + 3], fill=(255, 255, 255))
    # 用 OCR 文本行定位：去掉最上方混入的上一题残片 & 最下方混入的下一题残片
    try:
        W_, H_ = im.size
        arr = np.asarray(im.convert('L'))
        first_y = min(L[1] for L in lines)
        last_y = max(L[3] for L in lines)
        tc = int(first_y - 7)
        # 只有“贴在最上面的一条薄残片”才清掉；图在文字上方的题（如第14题图）保留图形
        if 2 < tc <= 64 and (arr[:tc] < 200).any():
            d.rectangle([0, 0, W_, tc], fill=(255, 255, 255))
        bc = int(last_y + 12)
        rest = H_ - bc
        if 3 <= rest <= 56 and (arr[bc:] < 200).any():
            d.rectangle([0, bc, W_, H_], fill=(255, 255, 255))
    except Exception:
        pass
    im.save(path)
    return True

# ---------------- 合并题（11-14）拆成单题 ----------------
def split_merged(dirpath, key, nos, outdir, tag):
    crops_f = os.path.join(dirpath, 'crops.json')
    cache_f = os.path.join(dirpath, 'pages_ocr_cache.json')
    if not os.path.exists(crops_f) or not os.path.exists(cache_f):
        return {}
    crops = json.load(open(crops_f, encoding='utf-8-sig'))
    cr = crops.get(key)
    if not cr:
        return {}
    pages = sorted(glob.glob(os.path.join(dirpath, 'pages', '*.png')) + glob.glob(os.path.join(dirpath, 'pages', '*.jpg')))
    pg = int(cr['page'])
    if pg < 1 or pg > len(pages):
        return {}
    bx0, by0, bx1, by1 = [float(v) for v in cr['box']]
    im = Image.open(pages[pg - 1]).convert('RGB')
    Wp, Hp = im.size
    bx1 = min(bx1, Wp)
    by1 = min(by1, Hp)
    ix0, iy0, ix1, iy1 = int(bx0), int(by0), int(bx1), int(by1)
    cache = json.load(open(cache_f, encoding='utf-8')).get('pages') or {}
    lines = []
    for L in (cache.get(str(pg)) or []):
        x0, y0, x1, y1 = [float(v) for v in L[:4]]
        t = str(L[4] or '')
        cx = (x0 + x1) / 2
        if bx0 - 24 <= cx <= bx1 + 24 and by0 - 30 <= (y0 + y1) / 2 <= by1 + 30:
            lines.append({'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1, 't': t})
    a, b = [int(x) for x in key.split('-')[:2]]
    starts = {}
    for n in range(a, b + 1):
        pat = re.compile(r'^\s*%d\s*[.、．]' % n)
        cs = [L['y0'] for L in lines if pat.match(L['t'])]
        if cs:
            starts[n] = min(cs)
    if len(starts) < 2:
        return {}
    dark_page = np.asarray(im.convert('L')) < 200
    def chain_lines(n):
        ytop = starts[n] - 4
        ybot = (starts[n + 1] - 4) if (n + 1) in starts else (iy1 - 1)
        ls = [L for L in lines if ytop <= L['y0'] < ybot
              and not re.match(r'^第\s*\d+\s*题图', L['t'])
              and not re.match(r'^[一二三四五六七八九十]+\s*[、.．]', L['t'])]
        firsts = [L for L in ls if re.match(r'^\s*%d\s*[.、．]' % n, L['t'])]
        cur = max([L['y1'] for L in firsts] or [starts[n] + 40])
        inc = list(firsts)
        for L in sorted(ls, key=lambda z: (z['y0'], z['x0'])):
            if L['y0'] < starts[n] - 2:
                continue
            if L['y0'] <= cur + 44:
                inc.append(L)
                cur = max(cur, L['y1'])
        return inc
    def text_end(n):
        inc = chain_lines(n)
        return max([L['y1'] for L in inc] or [starts[n] + 40])
    def gap_row(n1, n2):
        y_lo = max(iy0, int(starts[n2]) - 12)
        y_hi = min(iy1 - 1, int(starts[n2]) + 8)
        best = None
        for y in range(y_lo, y_hi + 1):
            cnt = int(dark_page[y, ix0:ix1].sum())
            if best is None or cnt < best[0]:
                best = (cnt, y)
        return best[1] if best else int(starts[n2] - 1)
    above = {}; below = {}; hasfig = {}
    labels = {}
    for L in lines:
        mm = re.match(r'^第\s*(\d+)\s*题图', L['t'])
        if mm:
            labels[int(mm.group(1))] = L
    if labels and (a + 1) in labels and (a + 2) in labels:
        # 合并区间里两道带图题：用两个“第N题图”标注定位左右分界，再分别扫出真正的图形范围
        lb1 = labels[a + 1]; lb2 = labels[a + 2]
        splitX = (lb1['x1'] + lb2['x0']) / 2.0
        qlines = chain_lines(a + 1)
        last13 = max(qlines, key=lambda z: (z['y0'], z['x1'])) if qlines else {'y0': starts[a + 1], 'x1': bx0 + (bx1 - bx0) * 0.3}
        te13 = text_end(a + 1)
        y_scan0 = int(te13 + 2)
        y_scan1 = int(starts[a + 2] - 1)
        xl1 = int(splitX)
        if y_scan1 > y_scan0 + 8 and xl1 > ix0 + 20:
            sub = dark_page[y_scan0:y_scan1, ix0:xl1]
            ys, xs = np.where(sub)
            if len(ys):
                below[a + 1] = (ix0 + int(xs.min()), ix0 + int(xs.max()) + 1, y_scan0 + int(ys.min()), y_scan0 + int(ys.max()) + 1)
                hasfig[a + 1] = True
            xr0 = int(max(splitX, last13['x1'] + 8))
            y0s = int(max(iy0, last13['y0']))
            sub2 = dark_page[y0s:y_scan1, xr0:ix1]
            ys2, xs2 = np.where(sub2)
            if len(ys2):
                above[a + 2] = (xr0 + int(xs2.min()), xr0 + int(xs2.max()) + 1, y0s + int(ys2.min()), y0s + int(ys2.max()) + 1)
                hasfig[a + 1] = True
    else:
        for n in range(a, b):
            if (n + 1) not in starts:
                continue
            te = text_end(n)
            band_top = int(te + 8)
            band_bot = int(starts[n + 1] - 6)
            if band_bot - band_top < 30:
                continue
            reg = dark_page[band_top:band_bot, ix0:ix1]
            colhas = reg.any(axis=0)
            cols = np.where(colhas)[0]
            if not len(cols):
                continue
            cols_abs = np.where(colhas)[0] + ix0
            runs = []
            s = p_ = int(cols_abs[0])
            for cc in cols_abs[1:]:
                cc = int(cc)
                if cc - p_ <= 2:
                    p_ = cc
                else:
                    runs.append((s, p_)); s = p_ = cc
            runs.append((s, p_))
            runs = [r for r in runs if (r[1] - r[0] + 1) >= 8]
            if not runs:
                continue
            if len(runs) >= 2:
                gaps = [(runs[k + 1][0] - runs[k][1], k) for k in range(len(runs) - 1)]
                gaps.sort(reverse=True)
                g0, gi = gaps[0]
                if g0 >= 36:
                    cut = int((runs[gi][1] + runs[gi + 1][0]) / 2)
                    lx = [runs[0][0], cut]
                    rx = [cut, runs[-1][1]]
                else:
                    cx = (runs[0][0] + runs[-1][1]) / 2.0
                    if cx > bx0 + (bx1 - bx0) * 0.52:
                        lx = None; rx = [runs[0][0], runs[-1][1]]
                    else:
                        lx = [runs[0][0], runs[-1][1]]; rx = None
            else:
                lx = [runs[0][0], runs[0][1]]; rx = None
            if lx:
                below[n] = (lx[0], lx[1], band_top, band_bot); hasfig[n] = True
            if rx:
                above[n + 1] = (rx[0], rx[1], band_top, band_bot); hasfig[n] = True
    top_of = {a: max(iy0, int(starts[a] - 8))}
    bottom_of = {}
    for n in range(a, b):
        if not hasfig.get(n) and (n + 1) in starts:
            g = gap_row(n, n + 1)
            bottom_of[n] = g
            top_of[n + 1] = g
        else:
            bottom_of[n] = min(iy1, int(text_end(n) + 6))
            if (n + 1) in starts:
                top_of[n + 1] = min(iy1 - 20, int(starts[n + 1] - 1))
    bottom_of[b] = min(iy1, int(text_end(b) + 6))
    out = {}
    Wb = int(bx1 - bx0)
    for n in range(a, b + 1):
        if n not in starts:
            continue
        text_top = max(iy0, int(top_of.get(n, starts[n] - 8)))
        text_bot = max(text_top + 24, min(iy1, int(bottom_of.get(n, starts[n] + 40))))
        txt = im.crop((ix0, text_top, ix1, text_bot))
        pieces_top = []; pieces_bot = []
        if n in above:
            x0, x1, y0, y1 = above[n]
            pieces_top.append((im.crop((x0, y0, x1, y1)), x0 - ix0))
        if n in below:
            x0, x1, y0, y1 = below[n]
            pieces_bot.append((im.crop((x0, y0, x1, y1)), x0 - ix0))
        gap = 8
        h_top = sum(p[0].size[1] for p in pieces_top) + (gap * len(pieces_top) if pieces_top else 0)
        h_bot = sum(p[0].size[1] for p in pieces_bot) + (gap * len(pieces_bot) if pieces_bot else 0)
        Hc = h_top + txt.size[1] + h_bot + (gap if pieces_top else 0) + (gap if pieces_bot else 0)
        canvas = Image.new('RGB', (Wb, max(Hc, txt.size[1])), (255, 255, 250))
        yy = 0
        for p, xoff in pieces_top:
            canvas.paste(p, (max(0, min(Wb - p.size[0], xoff)), yy))
            yy += p.size[1] + gap
        canvas.paste(txt, (0, yy))
        yy += txt.size[1] + (gap if pieces_bot else 0)
        for p, xoff in pieces_bot:
            canvas.paste(p, (max(0, min(Wb - p.size[0], xoff)), yy))
            yy += p.size[1] + gap
        fp = os.path.join(outdir, 'split-%s-%d.png' % (tag, n))
        canvas.save(fp)
        out[str(n)] = fp
    return out

# ---------------- 组装题目 ----------------
SECTIONS = [('选择', '一、选择题', '选择'), ('填空', '二、填空题', '填空'), ('解答', '三、解答题', '解答')]
def norm_type(t):
    s = str(t or '')
    if '选择' in s or '单选' in s or '多选' in s:
        return '选择'
    if '填空' in s:
        return '填空'
    return '解答'

def main():
    spec = json.load(open(sys.argv[1], encoding='utf-8'))
    out_docx = spec['out']
    work = os.path.dirname(os.path.abspath(out_docx))
    imgdir = os.path.join(work, 'paper_imgs')
    os.makedirs(imgdir, exist_ok=True)
    items = []   # {type, score, examIdx, no, src, clean, path}
    src_counter = [0]
    for ei, ex in enumerate(spec.get('exams') or []):
        recs = ex.get('items') or []
        groups = {}
        for r in recs:
            img = str(r.get('image') or '')
            key = img
            groups.setdefault(key, []).append(r)
        for img, rs in groups.items():
            rs.sort(key=lambda r: (int(re.sub(r'\D', '', str(r.get('no') or '0')) or 0)))
            base = os.path.basename(img)
            m = re.match(r'^q(\d+)-(\d+)\.png$', base, re.I)
            dirp = str(rs[0].get('dir') or '')
            if m and os.path.exists(img):
                a, b = int(m.group(1)), int(m.group(2))
                nos = [str(n) for n in range(a, b + 1)]
                splits = split_merged(dirp, '%d-%d' % (a, b), nos, imgdir, 'e%d' % ei)
                byno = {str(r.get('no')): r for r in rs}
                for n in range(a, b + 1):
                    r = byno.get(str(n))
                    if not r:
                        continue
                    sp = splits.get(str(n))
                    src = sp if sp else img
                    src_counter[0] += 1
                    cp = os.path.join(imgdir, 'item-%03d.png' % src_counter[0])
                    if os.path.exists(src):
                        clean_src(src, cp)
                    else:
                        continue
                    items.append({'type': norm_type(r.get('type')), 'score': float(r.get('score') or 0), 'examIdx': ei, 'no': int(n), 'path': cp, 'origNo': str(n), 'topic': str(r.get('topic') or ''), 'examName': ex.get('examName') or ''})
            else:
                r = rs[0]
                if not img or not os.path.exists(img):
                    continue
                src_counter[0] += 1
                cp = os.path.join(imgdir, 'item-%03d.png' % src_counter[0])
                clean_src(img, cp)
                no_s = str(r.get('no') or '')
                items.append({'type': norm_type(r.get('type')), 'score': float(r.get('score') or 0), 'examIdx': ei, 'no': int(re.sub(r'\D', '', no_s) or 0), 'path': cp, 'origNo': no_s, 'topic': str(r.get('topic') or ''), 'examName': ex.get('examName') or ''})
    if not items:
        print('NO_ITEMS'); return
    # 排序：题型 → 考试顺序 → 题号
    torder = {'选择': 0, '填空': 1, '解答': 2}
    items.sort(key=lambda z: (torder.get(z['type'], 3), z['examIdx'], z['no']))
    # 切掉误带入的下一题，再抹掉原题号（新题号写在左侧栏）
    for it in items:
        try:
            cut_after_question(it['path'], it['origNo'])
            erase_number(it['path'])
        except Exception as e:
            print('ERASE_WARN', it['path'], str(e)[:80])
        it['im'] = Image.open(it['path'])
    for i, it in enumerate(items, 1):
        it['seq'] = i
    total_score = sum(it['score'] for it in items)
    n_q = len(items)
    # 大题
    secs = []
    for key, title, _ in SECTIONS:
        arr = [it for it in items if it['type'] == key]
        if not arr:
            continue
        scores = [it['score'] for it in arr]
        allsame = len(set(scores)) == 1
        stotal = sum(scores)
        if allsame:
            head = '%s（本大题共 %d 小题，每小题 %s 分，满分 %s 分）' % (title, len(arr), fmt_num(scores[0]), fmt_num(stotal))
        else:
            head = '%s（本大题共 %d 小题，满分 %s 分）' % (title, len(arr), fmt_num(stotal))
        if key == '解答' and not allsame:
            head = '%s（本大题共 %d 小题，满分 %s 分。解答应写出文字说明、证明过程或演算步骤）' % (title, len(arr), fmt_num(stotal))
        secs.append({'key': key, 'head': head, 'items': arr, 'total': stotal})
    # 版面参数
    COL_W = 18.55          # cm，单元格内可用宽度
    IMG_W = 17.35          # cm，题目图片宽度（所有题一致字号）
    NUM_W = 0.98
    GAP_IMG = 0.10
    HEAD_H = 0.92
    def answer_gap(it):
        if it['type'] == '选择':
            return 0.95
        if it['type'] == '填空':
            return 1.10
        return 4.10 + max(0.0, it['score'] - 8.0) * 0.60
    units = []
    for sec in secs:
        first = True
        for it in sec['items']:
            w, h = it['im'].size
            ih = IMG_W * h / float(w or 1)
            gap = answer_gap(it) + 0.22
            hh = (HEAD_H + 0.18 if first else 0.0)
            if first:
                # 把大题标题和第一题绑定成一个单元，避免标题落在栏底
                units.append({'head': sec['head'], 'items': [it], 'h': hh + ih + gap, 'first': True})
            else:
                units.append({'head': None, 'items': [it], 'h': ih + gap, 'first': False})
            first = False
    # 分栏分页
    H_FIRST = 23.9
    H_OTHER = 26.9
    pages = []   # [{'cols': [[unit,...],[...]]}]
    cur_page = {'cols': [[], []]}
    cur_col = 0
    used = 0.0
    maxh = H_FIRST
    def col_used(col):
        return sum(u['h'] for u in col)
    def advance():
        nonlocal cur_page, cur_col, used, maxh
        if cur_col == 0:
            cur_col = 1
            used = col_used(cur_page['cols'][1])
        else:
            pages.append(cur_page)
            cur_page = {'cols': [[], []]}
            cur_col = 0
            used = 0.0
            maxh = H_OTHER
    for u in units:
        if used + u['h'] > maxh + 0.02 and cur_page['cols'][cur_col]:
            advance()
        # 若新栏也放不下（单元超高），直接放（后续不再塞）
        cur_page['cols'][cur_col].append(u)
        used += u['h']
    # 收尾页
    if cur_page['cols'][0] or cur_page['cols'][1]:
        pages.append(cur_page)
    # 末页平衡：若只有左栏，把单元尽量均分到两栏
    if pages:
        lp = pages[-1]
        if lp['cols'][0] and not lp['cols'][1]:
            us = lp['cols'][0]
            tot = sum(u['h'] for u in us)
            best = None
            acc = 0.0
            for k in range(1, len(us)):
                acc = sum(u['h'] for u in us[:k])
                if acc <= H_OTHER + 0.02 and (tot - acc) <= H_OTHER + 0.02:
                    diff = abs(acc - (tot - acc))
                    if best is None or diff < best[0]:
                        best = (diff, k)
            if best:
                k = best[1]
                lp['cols'][0] = us[:k]
                lp['cols'][1] = us[k:]
    n_pages = len(pages)
    # ---------------- 写 Word ----------------
    doc = Document()
    sec0 = doc.sections[0]
    sec0.page_width = Cm(42.0)
    sec0.page_height = Cm(29.7)
    sec0.orientation = 1
    sec0.left_margin = Cm(1.55)
    sec0.right_margin = Cm(1.55)
    sec0.top_margin = Cm(1.35)
    sec0.bottom_margin = Cm(1.0)
    sec0.header_distance = Cm(0.55)
    sec0.footer_distance = Cm(0.42)
    # 默认样式
    st = doc.styles['Normal']
    st.font.name = '宋体'
    st.font.size = Pt(10.5)
    st.element.rPr.rFonts.set(qn('w:eastAsia'), '宋体')
    st.paragraph_format.space_before = Pt(0)
    st.paragraph_format.space_after = Pt(0)
    st.paragraph_format.line_spacing = 1.0
    def set_run(run, font='宋体', size=10.5, bold=False, color=None):
        run.font.name = font
        run.font.size = Pt(size)
        run.font.bold = bold
        rPr = run._element.get_or_add_rPr()
        rf = rPr.find(qn('w:rFonts'))
        if rf is None:
            rf = OxmlElement('w:rFonts'); rPr.insert(0, rf)
        rf.set(qn('w:eastAsia'), font)
        rf.set(qn('w:ascii'), font)
        rf.set(qn('w:hAnsi'), font)
        if color:
            run.font.color.rgb = RGBColor(*color)
    def add_par(container, text='', font='宋体', size=10.5, bold=False, align='left', before=0, after=0, line=None, color=None):
        p = container.add_paragraph()
        p.alignment = {'left': WD_ALIGN_PARAGRAPH.LEFT, 'center': WD_ALIGN_PARAGRAPH.CENTER, 'right': WD_ALIGN_PARAGRAPH.RIGHT, 'justify': WD_ALIGN_PARAGRAPH.JUSTIFY}.get(align, WD_ALIGN_PARAGRAPH.LEFT)
        pf = p.paragraph_format
        pf.space_before = Pt(before); pf.space_after = Pt(after)
        if line:
            pf.line_spacing = line
        if text != '':
            r = p.add_run(text)
            set_run(r, font, size, bold, color)
        return p
    def bottom_border(p, sz=8, color='333333'):
        pPr = p._p.get_or_add_pPr()
        pbdr = OxmlElement('w:pBdr')
        b = OxmlElement('w:bottom')
        b.set(qn('w:val'), 'single'); b.set(qn('w:sz'), str(sz)); b.set(qn('w:space'), '2'); b.set(qn('w:color'), color)
        pbdr.append(b); pPr.append(pbdr)
    def no_table_borders(tbl):
        tblPr = tbl._tbl.tblPr
        b = OxmlElement('w:tblBorders')
        for tag in ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']:
            el = OxmlElement('w:' + tag); el.set(qn('w:val'), 'nil'); b.append(el)
        tblPr.append(b)
        lay = OxmlElement('w:tblLayout'); lay.set(qn('w:type'), 'fixed'); tblPr.append(lay)
    def set_table_width(tbl, widths_cm):
        tbl.autofit = False
        tblPr = tbl._tbl.tblPr
        for el in list(tblPr.findall(qn('w:tblW'))):
            tblPr.remove(el)
        tw = OxmlElement('w:tblW'); tw.set(qn('w:w'), str(int(sum(widths_cm) * 567))); tw.set(qn('w:type'), 'dxa'); tblPr.append(tw)
        for el in list(tblPr.findall(qn('w:tblLayout'))):
            tblPr.remove(el)
        lay = OxmlElement('w:tblLayout'); lay.set(qn('w:type'), 'fixed'); tblPr.append(lay)
        grid = tbl._tbl.find(qn('w:tblGrid'))
        if grid is not None:
            for gc in list(grid):
                grid.remove(gc)
            for w in widths_cm:
                gc = OxmlElement('w:gridCol'); gc.set(qn('w:w'), str(int(w * 567))); grid.append(gc)
        for j, w in enumerate(widths_cm):
            try: tbl.columns[j].width = Cm(w)
            except Exception: pass
        for row in tbl.rows:
            for j, w in enumerate(widths_cm):
                try: row.cells[j].width = Cm(w)
                except Exception: pass
    def cell_margins(cell, top=0.02, bottom=0.02, left=0.02, right=0.02):
        tcPr = cell._tc.get_or_add_tcPr()
        mar = OxmlElement('w:tcMar')
        for tag, v in (('top', top), ('bottom', bottom), ('left', left), ('right', right)):
            el = OxmlElement('w:' + tag); el.set(qn('w:w'), str(int(v * 567))); el.set(qn('w:type'), 'dxa'); mar.append(el)
        tcPr.append(mar)
    def cell_valign(cell, v='top'):
        tcPr = cell._tc.get_or_add_tcPr()
        va = OxmlElement('w:vAlign'); va.set(qn('w:val'), v); tcPr.append(va)
    def rm_paras(cell):
        for p in list(cell.paragraphs):
            p._element.getparent().remove(p._element)
    def add_field(par, instr):
        r = par.add_run()
        f1 = OxmlElement('w:fldChar'); f1.set(qn('w:fldCharType'), 'begin')
        it = OxmlElement('w:instrText'); it.set(qn('xml:space'), 'preserve'); it.text = ' %s ' % instr
        f2 = OxmlElement('w:fldChar'); f2.set(qn('w:fldCharType'), 'separate')
        t = OxmlElement('w:t'); t.text = '1'
        f3 = OxmlElement('w:fldChar'); f3.set(qn('w:fldCharType'), 'end')
        r._r.append(f1); r._r.append(it); r._r.append(f2); r._r.append(t); r._r.append(f3)
    # 页眉页脚
    sec0.different_first_page_header_footer = True
    hdr = sec0.header
    hp = hdr.paragraphs[0]
    hp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    hr = hp.add_run('九年级数学错题重组卷')
    set_run(hr, '宋体', 8.5, False, (0x66, 0x66, 0x66))
    for ft in (sec0.first_page_footer, sec0.footer):
        fp = ft.paragraphs[0]
        fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r1 = fp.add_run('第 '); set_run(r1, '宋体', 8.5, False, (0x55, 0x55, 0x55))
        add_field(fp, 'PAGE')
        r2 = fp.add_run(' 页  共 '); set_run(r2, '宋体', 8.5, False, (0x55, 0x55, 0x55))
        add_field(fp, 'NUMPAGES')
        r3 = fp.add_run(' 页'); set_run(r3, '宋体', 8.5, False, (0x55, 0x55, 0x55))
    # 标题区（只在第 1 页正文开头）
    title = spec.get('title') or '九年级数学错题重组卷'
    subtitle = spec.get('subtitle') or ''
    tp = add_par(doc, title, '黑体', 20, True, 'center', before=0, after=2)
    tp.paragraph_format.line_spacing = 1.0
    if subtitle:
        add_par(doc, subtitle, '宋体', 11.5, False, 'center', before=0, after=3)
    ip = add_par(doc, '班级：______________　　姓名：______________　　得分：______________', '宋体', 10.5, False, 'center', before=2, after=3)
    note = '说明：1．本卷共 %d 题，满分 %s 分，建议用时 %d 分钟；2．请将答案写在题目下方空白处，解答应写出必要的文字说明、证明过程或演算步骤；3．考试结束后只交本卷。' % (n_q, fmt_num(total_score), int(spec.get('timeMinutes') or 90))
    np_ = add_par(doc, note, '宋体', 9, False, 'left', before=0, after=6)
    bottom_border(np_, sz=8, color='222222')
    def add_page_table(page_idx, page):
        if page_idx > 0:
            bp = doc.add_paragraph()
            bp.paragraph_format.page_break_before = True
            bp.paragraph_format.space_before = Pt(0); bp.paragraph_format.space_after = Pt(0)
            bp.paragraph_format.line_spacing_rule = WD_LINE_SPACING.EXACTLY
            bp.paragraph_format.line_spacing = Pt(1)
            rr = bp.add_run(''); set_run(rr, '宋体', 1)
        tbl = doc.add_table(rows=1, cols=3)
        tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
        tbl.autofit = False
        no_table_borders(tbl)
        widths = [19.0, 0.72, 19.0]
        set_table_width(tbl, widths)
        row = tbl.rows[0]
        trPr = row._tr.get_or_add_trPr()
        cant = OxmlElement('w:cantSplit'); trPr.append(cant)
        for ci, wd in enumerate(widths):
            cell_margins(row.cells[ci], 0.02, 0.02, 0.10 if ci != 1 else 0.0, 0.10 if ci != 1 else 0.0)
            cell_valign(row.cells[ci], 'top')
        for ci in (0, 1, 2):
            pass
        for cidx, col_units in ((0, page['cols'][0]), (2, page['cols'][1])):
            cell = row.cells[cidx]
            rm_paras(cell)
            if not col_units:
                cell.add_paragraph()
                continue
            for ui, u in enumerate(col_units):
                if u.get('head'):
                    hp = cell.add_paragraph()
                    hp.paragraph_format.space_before = Pt(2); hp.paragraph_format.space_after = Pt(3)
                    hp.paragraph_format.line_spacing = 1.15
                    hp.paragraph_format.keep_with_next = True
                    hr = hp.add_run(u['head']); set_run(hr, '黑体', 10.5, True)
                for it in u['items']:
                    # 小题：左题号 + 右图
                    nt = cell.add_table(rows=1, cols=2)
                    nt.alignment = WD_TABLE_ALIGNMENT.LEFT
                    nt.autofit = False
                    no_table_borders(nt)
                    set_table_width(nt, [NUM_W, IMG_W + 0.12])
                    nrow = nt.rows[0]
                    ntrPr = nrow._tr.get_or_add_trPr()
                    nt_cant = OxmlElement('w:cantSplit'); ntrPr.append(nt_cant)
                    c0, c1 = nrow.cells
                    cell_margins(c0, 0.0, 0.0, 0.0, 0.0); cell_valign(c0, 'top')
                    cell_margins(c1, 0.0, 0.0, 0.0, 0.0); cell_valign(c1, 'top')
                    rm_paras(c0); rm_paras(c1)
                    pn = c0.add_paragraph()
                    pn.paragraph_format.space_before = Pt(1); pn.paragraph_format.space_after = Pt(0)
                    pn.paragraph_format.line_spacing = 1.05
                    rn = pn.add_run('%d．' % it['seq']); set_run(rn, '宋体', 11.5, True)
                    if it['type'] == '解答':
                        ps_ = c0.add_paragraph()
                        ps_.paragraph_format.space_before = Pt(1); ps_.paragraph_format.space_after = Pt(0)
                        ps_.paragraph_format.line_spacing = 1.0
                        rs = ps_.add_run('（%s分）' % fmt_num(it['score'])); set_run(rs, '宋体', 8.5, False, (0x44, 0x44, 0x44))
                    pimg = c1.add_paragraph()
                    pimg.paragraph_format.space_before = Pt(0); pimg.paragraph_format.space_after = Pt(0)
                    pimg.paragraph_format.line_spacing = 1.0
                    run_img = pimg.add_run()
                    run_img.add_picture(it['path'], width=Cm(IMG_W))
                    # 答题空白
                    gap_cm = answer_gap(it)
                    gp = cell.add_paragraph()
                    gp.paragraph_format.space_before = Pt(0); gp.paragraph_format.space_after = Pt(0)
                    gp.paragraph_format.line_spacing_rule = WD_LINE_SPACING.EXACTLY
                    gp.paragraph_format.line_spacing = Pt(gap_cm * 28.3465)
                    gr = gp.add_run(''); set_run(gr, '宋体', 1)
            # 保证单元格最后有段落
            lp = cell.paragraphs[-1] if cell.paragraphs else None
            if lp is None:
                lp = cell.add_paragraph()
            lp.paragraph_format.space_before = Pt(0); lp.paragraph_format.space_after = Pt(0)
            lp.paragraph_format.line_spacing_rule = WD_LINE_SPACING.EXACTLY
            lp.paragraph_format.line_spacing = Pt(1)
            rr = lp.add_run(''); set_run(rr, '宋体', 1)
    for pi, page in enumerate(pages):
        add_page_table(pi, page)
    doc.save(out_docx)
    info = {'ok': True, 'out': out_docx, 'pages': n_pages, 'count': n_q, 'totalScore': total_score,
            'sections': [{'key': s['key'], 'n': len(s['items']), 'total': s['total']} for s in secs],
            'items': [{'seq': it['seq'], 'type': it['type'], 'score': it['score'], 'exam': it['examName'], 'origNo': it['origNo']} for it in items]}
    print('OK ' + json.dumps(info, ensure_ascii=False))
    try:
        json.dump(info, open(os.path.join(work, 'paper_info.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    except Exception:
        pass

def fmt_num(x):
    try:
        v = float(x)
    except Exception:
        return str(x)
    if abs(v - round(v)) < 1e-6:
        return str(int(round(v)))
    return ('%.2f' % v).rstrip('0').rstrip('.')

if __name__ == '__main__':
    main()
