# -*- coding: utf-8 -*-
"""按「错题库/题目/*.json」重建 build_student_practice 需要的 bank-spec-*.json（考点变化/重跑错题库后调用）"""
import sys, os, json, glob, re

def main():
    d = sys.argv[1]
    bank_dir = os.path.join(d, '错题库')
    cards = []
    for f in glob.glob(os.path.join(bank_dir, '**', '*.json'), recursive=True):
        if os.sep + '题目' + os.sep not in f and '/题目/' not in f.replace(os.sep, '/'):
            continue
        try:
            c = json.load(open(f, encoding='utf-8-sig'))
        except Exception:
            continue
        if c and c.get('no'):
            cards.append(c)
    ocr = {}
    try:
        ocr = json.load(open(os.path.join(d, 'ocr-text.json'), encoding='utf-8-sig'))
    except Exception:
        pass
    by_topic = {}
    for c in cards:
        t0 = str(c.get('topic') or '未标注知识点')
        by_topic.setdefault(t0, []).append(c)
    for old in glob.glob(os.path.join(d, 'bank-spec-*.json')):
        try:
            os.remove(old)
        except Exception:
            pass
    n = 0
    for t0 in by_topic:
        items = []
        for c in by_topic[t0]:
            noS = str(c.get('no') or '')
            stem = str(c.get('stem') or '')
            if not stem:
                stem = str(ocr.get(noS) or '').strip()
            opts = []
            for mm in re.finditer(r'(?:^|\n)\s*([A-D])\s*[.、．]\s*([^\n]+)', stem):
                opts.append({'key': mm.group(1), 'text': mm.group(2).strip()})
            cq = os.path.join(d, 'crops', 'q' + noS + '.png')
            img = cq if os.path.exists(cq) else str(c.get('png') or c.get('image') or '')
            items.append({'no': noS, 'full': float(c.get('full') or 0), 'type': c.get('type') or '', 'stem': stem,
                          'options': opts if opts else (c.get('options') or []), 'answer': str(c.get('answer') or ''),
                          'analysis': str(c.get('analysis') or ''), 'image': img, 'rate': c.get('class_rate')})
        secs = [
            {'name': 'A 基础', 'items': [it for i, it in enumerate(items) if i % 3 == 0]},
            {'name': 'B 中档', 'items': [it for i, it in enumerate(items) if i % 3 == 1]},
            {'name': 'C 提升', 'items': [it for i, it in enumerate(items) if i % 3 == 2]},
        ]
        secs = [s for s in secs if s['items']]
        sf = os.path.join(d, 'bank-spec-%d.json' % n)
        json.dump({'topic': t0, 'sections': secs}, open(sf, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        n += 1
    print('bank specs:', n, 'topics:', len(by_topic), 'cards:', len(cards))

if __name__ == '__main__':
    main()
