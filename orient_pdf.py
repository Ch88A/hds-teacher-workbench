# -*- coding: utf-8 -*-
"""扫描/照片版 PDF 自动转正：OCR 对 0/90/180/270 四向打分，选出文字横向且识别最多的一向；输出已转正 PDF。使用：orient_pdf.py <in.pdf> <out.pdf>"""
import sys, os, io, re, json
import fitz
from PIL import Image
from rapidocr_onnxruntime import RapidOCR

def _score(img, ocr):
    try:
        rr, _ = ocr(__import__('numpy').array(img.convert('RGB')))
    except Exception:
        return 0.0
    sc = 0.0
    for it in (rr or []):
        try:
            box = it[0]; t = str(it[1] or ''); conf = float(it[2] or 0.5)
            xs = [float(p[0]) for p in box]; ys = [float(p[1]) for p in box]
            w = max(xs) - min(xs); h = max(ys) - min(ys)
            chars = len(re.findall(r'[A-Za-z0-9\u4e00-\u9fff]', t))
            if chars < 2: continue
            aspect = w / max(h, 1.0)
            factor = 1.3 if aspect >= 1.15 else (0.72 if aspect < 0.85 else 1.0)
            sc += chars * max(0.05, conf) * factor
        except Exception:
            continue
    return sc

def detect(img, ocr):
    w, h = img.size
    scale = min(1.0, 1100.0 / max(w, h))
    small = img.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.LANCZOS) if scale < 1 else img
    scores = {}
    for ang in (0, 90, 180, 270):
        rim = small.rotate(ang, expand=True) if ang else small
        scores[ang] = _score(rim, ocr)
    best = max(scores, key=lambda k: scores[k])
    if best != 0 and scores[best] < max(scores.get(0, 0) * 1.18, 8.0):
        best = 0
    return best, scores

def main():
    src, dst = sys.argv[1], sys.argv[2]
    ocr = RapidOCR(); doc = fitz.open(src); out = fitz.open(); info = {}
    for i, page in enumerate(doc):
        txt = (page.get_text('text') or '').strip()
        mat = fitz.Matrix(150.0 / 72.0, 150.0 / 72.0)
        pix = page.get_pixmap(matrix=mat, alpha=False)
        img = Image.frombytes('RGB', (pix.width, pix.height), pix.samples)
        ang = 0; scores = {}
        if len(txt) < 20:
            ang, scores = detect(img, ocr)
        info[str(i + 1)] = {'angle': ang, 'scores': scores, 'text_len': len(txt)}
        if ang:
            rim = img.rotate(ang, expand=True)
            bio = io.BytesIO(); rim.save(bio, format='PNG')
            npg = out.new_page(width=rim.width * 72.0 / 150.0, height=rim.height * 72.0 / 150.0)
            npg.insert_image(npg.rect, stream=bio.getvalue())
            print('page', i + 1, 'rotated', ang, scores)
        else:
            out.insert_pdf(doc, from_page=i, to_page=i)
    out.save(dst, garbage=3, deflate=True); out.close(); doc.close()
    try:
        json.dump(info, open(os.path.splitext(dst)[0] + '-orient.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    except Exception:
        pass
    print('orient done', src, '->', dst)

if __name__ == '__main__':
    main()
