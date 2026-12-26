#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""非数学学科错题库：按班级得分率 ≤ 阈值（默认 0.70）的题目生成错题卡，结构与数学错题库兼容（错题库/题目/第X题.json）。

不伪造原卷：非数学无裁图时不写 image，只写准确的题号、板块、题型、满分、得分率、零分人数与失分学生；
题干/裁图请对照原卷；同类型变式由 subject_variants.json 提供。写入后由 syncAnalysisDeliverables 自动同步到 data.errorBank。
"""
from __future__ import annotations
import argparse, json, os, re, sys, datetime
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

BANK_KEYS = {'英语': ['single', 'vocab'], '语文': ['accumulate'], '物理': ['basic', 'choice'], '化学': ['choice', 'fill'], '道德与法治': ['choice'], '道法': ['choice'], '政治': ['choice'], '历史': ['choice'], '地理': ['choice'], '生物': ['choice']}

def load(p, default=None):
    try:
        with open(p, 'r', encoding='utf-8-sig') as f: return json.load(f)
    except Exception: return default

def safe(s):
    return re.sub(r'[\\/:*?"<>|]+', '_', str(s or '')).strip() or '题'

def main(argv=None):
    ap = argparse.ArgumentParser(description='非数学学科错题库')
    ap.add_argument('--diag', required=True)
    ap.add_argument('--scores', required=True)
    ap.add_argument('--expert', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--exam', default='')
    ap.add_argument('--subject', default='')
    ap.add_argument('--max-rate', type=float, default=0.70)
    a = ap.parse_args(argv)
    dg = load(a.diag, {}) or {}; sc = load(a.scores, {}) or {}; ex = load(a.expert, {}) or {}
    subj = a.subject or ex.get('subject') or (sc.get('exam') or {}).get('subject') or '学科'
    exam = a.exam or (sc.get('exam') or {}).get('name') or (dg.get('exam') or {}).get('name') or '本次考试'
    items = sc.get('items') or []
    full_map = {str(it.get('no')): float(it.get('full') or 0) for it in items}
    item_sec = {}; sec_by_key = {}
    for sec in (ex.get('sections') or []):
        sec_by_key[str(sec.get('key'))] = sec
        for no in (sec.get('items') or []):
            item_sec[str(no)] = sec
    allowed_keys = BANK_KEYS.get(str(subj).strip()) or ['choice']
    students = [s for s in (sc.get('students') or []) if not s.get('absent')]
    dg_students = {str(x.get('name')): x for x in (dg.get('students') or [])}
    answer_map = {}
    for x in (ex.get('answer_key') or []):
        if isinstance(x, dict) and x.get('no') is not None:
            answer_map[str(x.get('no'))] = str(x.get('answer') or '')
    cards = []
    for it in (dg.get('item_stats') or []):
        rate = it.get('rate')
        if rate is None or float(rate) > a.max_rate:
            continue
        no = str(it.get('no'))
        sec = item_sec.get(no, {})
        if str(sec.get('key') or '') not in allowed_keys:
            continue
        full = float(it.get('full') or full_map.get(no) or 0)
        label = str(sec.get('label') or it.get('topic') or '未标注板块')
        key = str(sec.get('key') or '')
        lost_rows = []
        for st in students:
            v = (st.get('scores') or {}).get(no)
            if v is None:
                continue
            try:
                got = float(v)
            except Exception:
                continue
            lost = round(full - got, 2)
            if lost <= 0:
                continue
            ds = dg_students.get(str(st.get('name'))) or {}
            lost_rows.append({'name': str(st.get('name') or ''), 'got': got, 'lost': lost, 'total': st.get('total')})
        lost_rows.sort(key=lambda x: (-x['lost'], x['name']))
        ans = answer_map.get(no, '')
        info = (f"第{no}题 · {label}\n"
                f"题型：{it.get('type') or '—'}｜满分：{full:g} 分｜班级得分率：{round(float(rate) * 100, 1)}%｜零分 {sum(1 for x in lost_rows if x['got'] <= 0)} 人｜失分 {sum(x['lost'] for x in lost_rows):g} 分\n"
                f"说明：{subj}学科本卡只收录可独立成题的失分点；题干请对照原卷，本题已归入「{label}」错题，可在学科专项训练中做同考点训练。" + (('\n参考答案：' + ans[:500]) if ans else ''))
        card = {'no': no, 'topic': label, 'type': it.get('type') or '', 'full': full, 'class_rate': float(rate), 'avg': round(full * float(rate), 2), 'students': lost_rows[:20], 'lost_students': len(lost_rows), 'lost_points_total': round(sum(x['lost'] for x in lost_rows), 2), 'image': '', 'text': info, 'text_kind': 'info', 'section_key': key, 'section': label, 'subject': subj, 'examName': exam, 'answer': ans, 'answer_source': ('上传答案' if ans else '')}
        cards.append(card)
    out = a.out
    qdir = os.path.join(out, '题目'); os.makedirs(qdir, exist_ok=True)
    for c in cards:
        fn = '第' + safe(c['no']) + '题.json'
        with open(os.path.join(qdir, fn), 'w', encoding='utf-8') as f: json.dump(c, f, ensure_ascii=False, indent=1)
    idx = {'exam': exam, 'subject': subj, 'generatedAt': datetime.datetime.now().strftime('%Y-%m-%d %H:%M'), 'maxRate': a.max_rate, 'count': len(cards), 'items': [{'no': c['no'], 'topic': c['topic'], 'type': c['type'], 'full': c['full'], 'rate': c['class_rate'], 'lost_students': c['lost_students'], 'lost_points_total': c['lost_points_total'], 'section_key': c['section_key']} for c in cards]}
    with open(os.path.join(out, 'index.json'), 'w', encoding='utf-8') as f: json.dump(idx, f, ensure_ascii=False, indent=1)
    with open(os.path.join(out, 'index.md'), 'w', encoding='utf-8') as f:
        f.write(f"# {subj}错题库 · {exam}\n\n- 口径：班级得分率 ≤ {int(a.max_rate * 100)}%\n- 共 {len(cards)} 题\n- 说明：非数学学科无原卷裁图，错题卡记录准确的题号/板块/得分率/失分学生；题干请对照原卷。\n\n| 题号 | 板块 | 题型 | 满分 | 得分率 | 失分人数 | 合计失分 |\n|---|---|---|---|---|---|---|\n")
        for c in cards:
            f.write(f"| {c['no']} | {c['topic']} | {c['type']} | {c['full']:g} | {round(c['class_rate'] * 100, 1)}% | {c['lost_students']} | {c['lost_points_total']:g} |\n")
    print(f"✅ {subj}错题库：{len(cards)} 题（得分率≤{int(a.max_rate * 100)}%，含失分学生）→ {out}")
    return 0

if __name__ == '__main__':
    sys.exit(main())
