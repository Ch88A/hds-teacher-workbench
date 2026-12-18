# -*- coding: utf-8 -*-
"""原卷 PDF -> 整页图 + 题位裁切坐标（供错题库 --pages-dir/--crops 使用）"""
import sys, os, json, re
import fitz

pdf = sys.argv[1]
out_dir = sys.argv[2]
dpi = int(sys.argv[3]) if len(sys.argv) > 3 else 150
crops_path = sys.argv[4] if len(sys.argv) > 4 else ''

os.makedirs(out_dir, exist_ok=True)
doc = fitz.open(pdf)
scale = dpi / 72.0
starts = []
for pi, page in enumerate(doc):
    pix = page.get_pixmap(dpi=dpi)
    pix.save(os.path.join(out_dir, 'p%02d.png' % (pi + 1)))
    d = page.get_text('dict')
    for b in d.get('blocks', []):
        for l in b.get('lines', []):
            txt = ''.join(s.get('text', '') for s in l.get('spans', [])).strip()
            m = re.match(r'^(\d{1,2})\s*[.、．]', txt)
            if m:
                y = l['bbox'][1] * scale
                starts.append((pi + 1, int(m.group(1)), y))
starts.sort(key=lambda x: (x[0], x[2]))
crops = {}
for i, (pg, no, y) in enumerate(starts):
    nxt = starts[i + 1] if i + 1 < len(starts) else None
    page_h = int(doc[pg - 1].rect.height * scale)
    y2 = int(nxt[2]) if nxt and nxt[0] == pg else page_h
    if y2 - y < 20:
        y2 = min(page_h, y + 120)
    crops[str(no)] = {'page': pg, 'box': [0, max(0, int(y) - 4), int(doc[pg - 1].rect.width * scale), y2 - 2]}
if crops_path:
    json.dump(crops, open(crops_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('pages', len(doc), 'questions', len(crops))
