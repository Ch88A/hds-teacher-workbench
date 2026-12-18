# -*- coding: utf-8 -*-
"""按 OCR 框 + 墨迹空白自动生成每道题的裁切坐标 crops.json
用法: python auto_crops.py <pages_dir> <out_crops.json> [--merge 11-14,16-18]
要点：跳过注意事项/页眉区；题号漏识别时按墨迹空白把区间分给缺失的题号；绝不跨栏。
"""
import sys, os, re, json, glob
from PIL import Image
import numpy as np
from rapidocr_onnxruntime import RapidOCR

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
    """把墨迹带按最大的 need 个空隙切开，返回每个子区间的 (top, bottom) 列表（长度 need+1）"""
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
    """对缺号区间做一次放大 OCR，找出以「缺号.」开头的行所在 y。"""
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
        m = re.match(r'^(\d{1,2})\s*[\.、．](?!\d)', txt)
        if not m: continue
        no = int(m.group(1))
        if no in want and no not in found:
            found[no] = min(q[1] for q in box) / sc + ya
    return found

def main():
    pages_dir, out = sys.argv[1], sys.argv[2]
    merges = []
    for i, a in enumerate(sys.argv):
        if a == '--merge' and i + 1 < len(sys.argv):
            merges = [m.strip() for m in sys.argv[i + 1].split(',') if m.strip()]
    files = sorted(glob.glob(os.path.join(pages_dir, '*.png')) + glob.glob(os.path.join(pages_dir, '*.jpg')))
    ocr = RapidOCR()
    crops = {}
    ocr_cache = {}
    prevMax = 0
    for pi, f in enumerate(files, 1):
        im = Image.open(f); W, H = im.size
        gray = np.asarray(im.convert('L'))
        try: rr, _ = ocr(f)
        except Exception: rr = []
        page_text = ' '.join(str(it[1] or '') for it in (rr or []))
        if any(k in page_text for k in ('考生禁填', '缺考', '答题卡', '密封线')):
            continue
        ncol = 2
        edges = [0, W // 2, W]
        cols = [[] for _ in range(ncol)]
        for it in (rr or []):
            box = it[0]; txt = str(it[1] or '').strip()
            if not txt: continue
            x0 = min(q[0] for q in box); x1 = max(q[0] for q in box)
            y0 = min(q[1] for q in box); y1 = max(q[1] for q in box)
            cx = (x0 + x1) / 2.0
            ci = 0
            for k in range(ncol):
                if edges[k] <= cx < edges[k + 1]: ci = k; break
            cols[ci].append({'y0': y0, 'y1': y1, 'x0': x0, 'x1': x1, 't': txt})
            ocr_cache.setdefault(str(pi), []).append([x0, y0, x1, y1, txt])
        for ci in range(ncol):
            lines = sorted(cols[ci], key=lambda z: z['y0'])
            if not lines: continue
            # 只有每页第 1 栏的顶部可能有「注意事项」：跳过该栏第一个大题标题以上的文字
            floorY = 0
            if pi == 1 and ci == 0:
                for L in lines:
                    if re.match(r'^[一二三四五六七八九十]+\s*[、.．]', L['t'].strip()):
                        floorY = L['y0']; break
            starts = []
            for L in lines:
                if L['y0'] <= floorY: continue
                t = L['t'].strip()
                if re.match(r'^[（(]', t): continue
                m = re.match(r'^(\d{1,2})\s*[\.、．](?!\d)', t)
                if not m: continue
                no = int(m.group(1))
                if no < 1 or no > 30: continue
                if starts and no <= starts[-1][0]: continue
                starts.append((no, L['y0']))
            if not starts: continue
            x0 = int(edges[ci]); x1 = int(edges[ci + 1])
            # 题号漏识别（每题首行 OCR 读不到）：对缺号区间放大 OCR 再找「缺号.」标题行
            found_titles = {}
            try:
                ranges = []
                for k in range(1, len(starts)):
                    pno, py0 = starts[k - 1]
                    no2, ny0 = starts[k]
                    if no2 - pno > 1:
                        ranges.append((pno + 1, no2 - 1, py0, ny0))
                if prevMax + 1 < starts[0][0]:
                    ranges.append((prevMax + 1, starts[0][0] - 1, max(0, floorY - 2), starts[0][1]))
                for a2, b2, ya2, yb2 in ranges:
                    want = set(range(a2, b2 + 1))
                    got = find_titles_in_region(ocr, im, x0, x1, max(0, ya2 - 4), min(H, yb2 - 2), want)
                    if got: found_titles.update(got)
            except Exception:
                found_titles = {}
            lastY = H - 12
            # 收集所有"题号 -> 上边界"（含缺号按墨迹空白切分）
            tops = {}
            for k, (no, y0) in enumerate(starts):
                nxtY = starts[k + 1][1] if k + 1 < len(starts) else lastY
                # 与上一题的间距里有缺号：用墨迹空白切分
                if k > 0:
                    prevNo, prevY = starts[k - 1]
                    miss = no - prevNo - 1
                    if miss > 0:
                        bands = ink_bands(gray, x0, x1, prevY, y0)
                        parts = split_missing(bands, miss) if bands else None
                        if parts and len(parts) >= miss + 1:
                            for j2 in range(miss):
                                tops[prevNo + 1 + j2] = parts[j2 + 1][0]
                top = max(0, int(y0) - 6)
                if no in tops: top = min(top, tops[no])
                tops[no] = top
            # 首个题号之前若有缺号（仅当与上一栏/页的题号连续时）：用墨迹带切
            firstNo = starts[0][0]
            if firstNo > prevMax + 1:
                bands = ink_bands(gray, x0, x1, floorY, starts[0][1])
                parts = split_missing(bands, firstNo - prevMax - 1) if bands else None
                if parts and len(parts) >= firstNo - prevMax - 1:
                    for j2 in range(firstNo - prevMax - 1):
                        tops[prevMax + 1 + j2] = parts[j2][0]
                elif floorY > 0:
                    for j2 in range(firstNo - prevMax - 1):
                        tops[prevMax + 1 + j2] = floorY
            for mn, yy in found_titles.items():
                tops[int(mn)] = max(0, int(yy) - 6)
            keys = sorted(tops.keys())
            for idx, no in enumerate(keys):
                yTop = int(tops[no])
                yBot = int(tops[keys[idx + 1]]) - 2 if idx + 1 < len(keys) else lastY
                if yBot - yTop < 30: yBot = min(H, yTop + 50)
                box = [x0, max(0, yTop), x1, min(H, yBot)]
                key = str(no)
                if key in crops and crops[key]['page'] == pi:
                    pb = crops[key]['box']
                    box = [min(pb[0], box[0]), min(pb[1], box[1]), max(pb[2], box[2]), max(pb[3], box[3])]
                crops[key] = {'page': pi, 'box': box}
            if keys:
                prevMax = max(prevMax, int(keys[-1]))
    # 合并题号
    for mg in merges:
        if '-' not in mg: continue
        a, b = mg.split('-')[:2]
        ks = [str(k) for k in range(int(a), int(b) + 1) if str(k) in crops]
        if not ks: continue
        pg = crops[ks[0]]['page']
        bs = [crops[k]['box'] for k in ks if crops[k]['page'] == pg]
        if not bs: continue
        x0 = min(z[0] for z in bs); x1 = max(z[2] for z in bs)
        crops[mg] = {'page': pg, 'box': [x0, min(z[1] for z in bs), x1, max(z[3] for z in bs)]}
        for k in ks: crops.pop(k, None)
    json.dump(crops, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    try:
        json.dump({'pages': ocr_cache}, open(os.path.join(os.path.dirname(os.path.abspath(out)), 'pages_ocr_cache.json'), 'w', encoding='utf-8'), ensure_ascii=False)
    except Exception:
        pass
    print('auto crops', len(crops), 'pages', len(files))

if __name__ == '__main__':
    main()
