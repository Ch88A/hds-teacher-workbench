#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""英语学科专家分析：把原始分报表（逐题得分）转成英语题型板块得分、高频考点、提分优先级、四周行动与分层建议。

只依赖 scores.json / diagnosis.json；有原卷 PDF 时用 PyMuPDF 文本层补充试卷复现词与书面表达题面，没有也能完整分析。
输出 english_expert.json，供 build_report.py 写入英语成绩诊断报告 Word/Excel。
"""
from __future__ import annotations
import argparse, json, os, re, sys
from collections import Counter

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

# 安徽中考/九年级 120 分常见结构（按题号与满分自动校验；不匹配时会自动归并/补充其他题）
SECTIONS = [
    dict(key='listening', label='听力理解', lo=1, hi=15, points=['场景信息抓取：时间/地点/数字/人物关系', '转折词 but/however 后的真实意图', '同义转述与近义表达'], train='每天 10 分钟听短对话，先圈题干关键词，再听转折词；错题回听并跟读。'),
    dict(key='listen_fill', label='听力填空', lo=16, hi=20, points=['数字、时间、价格拼写', '星期/月份/人名拼写', '单复数与大小写', '听前预测词性'], train='听前 30 秒预测词性；听写数字、星期、月份；每天 5 个填空词听写，订正单复数与大小写。'),
    dict(key='single', label='单项选择', lo=21, hi=35, points=['时态：一般现在/过去/现在完成/过去进行', '被动语态', '非谓语动词 to do / doing / done', '宾语从句、定语从句与连词', '情景交际与固定搭配'], train='按“时态—语态—非谓语—从句—连词”做 5 组微专题，每组 8 题；错题标出题干时间标志词与语法依据。'),
    dict(key='cloze', label='完形填空', lo=36, hi=55, points=['上下文语境词义辨析', '动词时态与主谓一致', '名词/形容词/副词转换', '逻辑连接与固定搭配', '首尾呼应、情感主线'], train='先通读抓主线，再逐空定词性；每天 1 篇 10 空限时 8 分钟，错题写出“原文依据句”。'),
    dict(key='reading', label='阅读理解', lo=56, hi=72, points=['细节理解与原文定位', '推理判断', '主旨大意与标题', '词义猜测', '数字计算与篇章结构'], train='限时 1 篇 5 分钟；每道错题写“原文定位句 + 错因”；主旨题看首尾段与各段首句。'),
    dict(key='task_read', label='任务型阅读', lo=73, hi=75, points=['信息定位与原文对应', '同义转换/词形变化', '不超过规定词数', '语法与大小写'], train='先圈问题关键词，再回原文定位；答案写完检查词数、单复数、时态和大小写。'),
    dict(key='vocab', label='词汇运用', lo=76, hi=80, points=['单词拼写与词形转换', '名词单复数/动词时态', '形容词、副词比较级', '固定搭配与介词'], train='每天 10 个高频词形转换（动词→名词→形容词→副词）；错词进入“拼写/变形”双栏本，周末复测。'),
    dict(key='writing', label='书面表达', lo=81, hi=81, points=['审题：体裁、人称、时态、要点', '三段式结构与连接词', '高级句型 2–3 个（从句/非谓语/被动）', '词数、拼写、标点与卷面'], train='用“审题表”先列要点；背 5 个万能连接句和 3 个高级句型；每周 1 篇限时 15 分钟，同桌按要点/时态/连接逐项互评。'),
]


def load_json(p, default=None):
    try:
        with open(p, 'r', encoding='utf-8-sig') as f:
            return json.load(f)
    except Exception:
        return default


def item_nos(it):
    raw = str(it.get('no') or '')
    parts = [x.strip() for x in re.split(r'[,，、]', raw) if x.strip()]
    out = []
    for p in parts:
        m = re.match(r'^(\d+)\s*[-–—~至]\s*(\d+)$', p)
        if m:
            a, b = int(m.group(1)), int(m.group(2))
            if b - a <= 30:
                out.extend(str(x) for x in range(a, b + 1))
            continue
        m2 = re.match(r'^(\d+)$', p)
        if m2:
            out.append(m2.group(1))
    return out or [raw]


def section_of(it):
    nos = item_nos(it)
    try:
        n = int(nos[0])
    except Exception:
        n = 0
    for sec in SECTIONS:
        if sec['lo'] <= n <= sec['hi']:
            return sec
    return None


def pct(v):
    return None if v is None else round(float(v) * 100, 1)


def status_of(rate):
    if rate is None:
        return '无数据'
    if rate < 0.60:
        return '急需补漏'
    if rate < 0.78:
        return '重点提升'
    if rate < 0.90:
        return '巩固提高'
    return '优势保持'


def priority_of(lost, rate):
    if lost <= 0:
        return '低'
    if rate is not None and rate < 0.60:
        return '高'
    if rate is not None and rate < 0.78:
        return '中高'
    return '中'


def read_paper_text(paths):
    texts = []
    used = []
    for p in (paths or []):
        if not p or not os.path.exists(p):
            continue
        try:
            import fitz
            doc = fitz.open(p)
            t = '\n'.join((pg.get_text('text') or '') for pg in doc)
            doc.close()
            if t.strip():
                texts.append(t)
                used.append(os.path.basename(p))
        except Exception:
            continue
    return '\n'.join(texts), used


STOP = set('the a an and or but to of in on at for from with as by is are was were be been being this that these those it its he she they we you i my your his her their our not no do does did have has had can could may might will would should must what which who whom whose when where why how than then so if because about into over after before also more most some any many much very there here one two three first second last'.split())


def extract_vocab(text, limit=18):
    if not text:
        return []
    words = re.findall(r"[A-Za-z][A-Za-z'-]{3,}", text)
    cnt = Counter(w.lower().strip("'-") for w in words)
    rows = []
    for w, c in cnt.most_common(120):
        if len(w) < 4 or w in STOP:
            continue
        rows.append({'word': w, 'count': c})
        if len(rows) >= limit:
            break
    return rows


def extract_writing_prompt(text):
    if not text:
        return ''
    t = re.sub(r'[ \t]+', ' ', text)
    m = re.search(r'(书面表达|Writing|书面表达[：:]?)(.{20,700})', t, flags=re.S | re.I)
    if not m:
        return ''
    s = re.sub(r'\s+', ' ', m.group(0)).strip()
    return s[:420]


def main(argv=None):
    ap = argparse.ArgumentParser(description='英语学科专家分析 → english_expert.json')
    ap.add_argument('--diag', required=True)
    ap.add_argument('--scores', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--paper', action='append', default=[])
    ap.add_argument('--answer', action='append', default=[])
    a = ap.parse_args(argv)
    dg = load_json(a.diag, {}) or {}
    sc = load_json(a.scores, {}) or {}
    exam = sc.get('exam') or dg.get('exam') or {}
    cs = dg.get('class_stats') or {}
    full = float(exam.get('full_score') or cs.get('full_score') or 120)
    items = sc.get('items') or []
    students = [s for s in (sc.get('students') or []) if not s.get('absent')]
    diag_students = {str(x.get('name')): x for x in (dg.get('students') or [])}
    n = len(students) or 1
    # 板块：标准题号；如果整卷不符合标准结构，把未归类的题目并入“其他题型”
    buckets = {sec['key']: [] for sec in SECTIONS}
    extras = []
    for it in items:
        sec = section_of(it)
        if sec is not None:
            buckets[sec['key']].append(it)
        else:
            extras.append(it)
    sections = []
    for sec in SECTIONS:
        its = buckets.get(sec['key']) or []
        if not its:
            continue
        fulls = sum(float(x.get('full') or 0) for x in its)
        per = []
        for st in students:
            sm = 0.0
            for it in its:
                v = (st.get('scores') or {}).get(str(it.get('no')))
                try:
                    sm += float(v) if v is not None else 0.0
                except Exception:
                    pass
            per.append(sm)
        avg = round(sum(per) / n, 2)
        rate = round(avg / fulls, 4) if fulls else None
        zero = sum(1 for x in per if x <= 1e-9)
        lost = round((fulls - avg) * n, 1)
        weak = []
        for it in its:
            r = float(it.get('rate') or 0)
            if r >= 0.82:
                continue
            weak.append({'no': str(it.get('no')), 'full': float(it.get('full') or 0), 'rate': pct(r), 'zero': int(it.get('zero') or 0), 'avg': it.get('avg')})
        weak.sort(key=lambda x: (x['rate'] if x['rate'] is not None else 100))
        sections.append({
            'key': sec['key'], 'label': sec['label'], 'range': (str(its[0].get('no')) + ('–' + str(its[-1].get('no')) if len(its) > 1 and its[0].get('no') != its[-1].get('no') else '')),
            'items': [str(x.get('no')) for x in its], 'full': round(fulls, 1), 'avg': avg, 'rate': pct(rate),
            'zero': zero, 'lost': lost, 'priority': priority_of(lost, rate), 'status': status_of(rate),
            'weak_items': weak[:4], 'points': sec['points'], 'train': sec['train'],
            'lost_per_student': round(lost / n, 2),
        })
    if extras:
        fulls = sum(float(x.get('full') or 0) for x in extras)
        per = []
        for st in students:
            sm = 0.0
            for it in extras:
                v = (st.get('scores') or {}).get(str(it.get('no')))
                try:
                    sm += float(v) if v is not None else 0.0
                except Exception:
                    pass
            per.append(sm)
        avg = round(sum(per) / n, 2)
        rate = round(avg / fulls, 4) if fulls else None
        sections.append({'key': 'other', 'label': '其他题型', 'range': '、'.join(str(x.get('no')) for x in extras), 'items': [str(x.get('no')) for x in extras], 'full': round(fulls, 1), 'avg': avg, 'rate': pct(rate), 'zero': sum(1 for x in per if x <= 1e-9), 'lost': round((fulls - avg) * n, 1), 'priority': priority_of(round((fulls - avg) * n, 1), rate), 'status': status_of(rate), 'weak_items': [], 'points': ['按题号逐题定位失分'], 'train': '按错题回看原卷与答案，逐题订正。', 'lost_per_student': round((fulls - avg), 2)})
    # 排序：按失分总量；同时给出“先讲什么”
    by_lost = sorted(sections, key=lambda x: -(x.get('lost') or 0))
    priority_sections = [x for x in by_lost if (x.get('lost') or 0) > 0][:4]
    for i, s in enumerate(priority_sections):
        s['order'] = i + 1
    avg_all = cs.get('avg')
    rate_all = round(float(avg_all) / full, 4) if avg_all is not None and full else None
    strong = [s for s in sorted(sections, key=lambda x: -(x.get('rate') or 0))[:2] if (s.get('rate') or 0) >= 80]
    weak = [s for s in sorted(sections, key=lambda x: (x.get('rate') if x.get('rate') is not None else 100))[:3] if (s.get('rate') or 0) < 85]
    # 高频考点：取失分最重的板块，按板块列出，带本班证据
    hf = []
    for s in priority_sections:
        for point in s.get('points') or []:
            hf.append({'section': s['label'], 'point': point, 'sections_key': s['key'], 'evidence': f"{s['label']}得分率 {s['rate']}%，零分 {s['zero']} 人，合计失 {s['lost']} 分" if s.get('rate') is not None else '暂无数据', 'train': s.get('train'), 'rate': s.get('rate')})
    # 学生分层
    tiers = [('高优层', cs.get('top_line', round(full * 0.9, 1)), None, '冲刺压轴与书面表达高分', '保持阅读手感；每周 1 篇范文仿写；错题只记高频陷阱。'),
             ('优秀层', cs.get('good_line', round(full * 0.8, 1)), cs.get('top_line', round(full * 0.9, 1)), '把优秀变高优', '完形/阅读限时训练；书面表达升级 2 个高级句型；每周追踪薄弱板块。'),
             ('及格层', cs.get('pass_line', round(full * 0.6, 1)), cs.get('good_line', round(full * 0.8, 1)), '保及格冲优秀', '先保听力、单选、词汇基础分；每天 10 分钟高频词形与固定搭配；阅读只练细节定位。'),
             ('待提升层', None, cs.get('pass_line', round(full * 0.6, 1)), '先补基础与学习习惯', '从听力填空、词汇拼写、单选高频时态开始；小步复测，每次只追 5 分；作业面批。')]
    tier_rows = []
    for label, lo, hi, focus, action in tiers:
        names = []
        for st in students:
            v = float(st.get('total') or 0)
            ok = (lo is None or v >= lo) and (hi is None or v < hi)
            if ok:
                names.append(str(st.get('name') or ''))
        tier_rows.append({'tier': label, 'count': len(names), 'names': names, 'focus': focus, 'action': action})
    # 每位学生的薄弱板块与下一步
    student_actions = []
    for st in students:
        nm = str(st.get('name') or '')
        my = []
        for s in sections:
            sm = 0.0
            for it in (sc.get('items') or []):
                if str(it.get('no')) in s.get('items', []):
                    v = (st.get('scores') or {}).get(str(it.get('no')))
                    try:
                        sm += float(v) if v is not None else 0.0
                    except Exception:
                        pass
            if s.get('full') and sm / s['full'] < 0.75:
                my.append((s['label'], round(sm / s['full'] * 100, 1)))
        my.sort(key=lambda x: x[1])
        stg = diag_students.get(nm) or {}
        weak_topics = []
        for t in (stg.get('weak_topics') or [])[:3]:
            weak_topics.append(t.get('topic') if isinstance(t, dict) else str(t))
        next_step = ('先抓 ' + '、'.join(x[0] for x in my[:2]) + '，每天按老师给的专项清单过关。') if my else '各板块较均衡：保持限时训练，重点打磨书面表达与阅读推理。'
        student_actions.append({'name': nm, 'total': st.get('total'), 'weak_sections': [{'section': x[0], 'rate': x[1]} for x in my[:3]], 'weak_topics': weak_topics, 'next_step': next_step})
    # 四周行动：按优先级动态分配
    weak_names = [s['label'] for s in priority_sections] or [s['label'] for s in by_lost[:2]]
    plan = [
        {'week': '第 1 周', 'focus': '先把最可提分的板块讲透', 'actions': f"主攻 {weak_names[0] if weak_names else '薄弱板块'}：回归原题，按“题干信号→定位依据→排除干扰”示范 2 道；当堂同类 3 题。", 'check': f"{weak_names[0] if weak_names else '本板块'}当堂正确率比本次提高 ≥ 10 个百分点"},
        {'week': '第 2 周', 'focus': '词汇/听力/基础语法天天清', 'actions': '每天 10 分钟听力填空听写 + 10 个高频词形转换；单项选择按“时态/语态/非谓语/从句”做微专题。', 'check': '听写与词形小测均分 ≥ 85%；单选基础题正确率 ≥ 80%' },
        {'week': '第 3 周', 'focus': '阅读与完形限时训练', 'actions': '每天 1 篇完形（8 分钟）+ 1 篇阅读（5 分钟）；错题写“原文依据 + 错因”，每周汇总一次高频陷阱。', 'check': '阅读/完形合计得分率提高 ≥ 8 个百分点；零分人数下降 30%' },
        {'week': '第 4 周', 'focus': '书面表达与整卷套练', 'actions': '审题表 + 三段式 + 2 个高级句型；每周 1 篇批改并重写；周末 1 次限时整卷，按板块复盘。', 'check': '书面表达平均提高 ≥ 2 分；整卷达线人数增加' },
    ]
    # 原卷文本补充（可选）
    ptext, used_pdfs = read_paper_text(a.paper)
    vocab = extract_vocab(ptext)
    writing_prompt = extract_writing_prompt(ptext)
    overview = []
    overview.append(f"本卷满分 {full:g} 分，参考 {n} 人，班均 {avg_all if avg_all is not None else '—'} 分" + (f"（得分率 {pct(rate_all)}%）" if rate_all is not None else '') + "。")
    if strong:
        overview.append('优势板块：' + '、'.join(f"{s['label']}（{s['rate']}%）" for s in strong) + '；这些板块保持手感、不额外加量。')
    if weak:
        overview.append('优先突破：' + '、'.join(f"{s['label']}（{s['rate']}%）" for s in weak) + '。按“先抓失分最多、再抓最容易得分”的顺序安排讲评。')
    if priority_sections:
        overview.append('第一讲：' + ' → '.join(f"{s['label']}（失 {s['lost']} 分）" for s in priority_sections[:3]) + '。')
    overview.append('英语提分不是只听懂，而是“题干信号词—定位依据—准确输出”三件事；每天 15–20 分钟专项 + 每周 1 篇写作，比整套刷卷更有效。')
    out = {
        'subject': '英语', 'generated_at': __import__('datetime').datetime.now().strftime('%Y-%m-%d %H:%M'),
        'exam': {'name': exam.get('name') or '', 'full_score': full, 'students': n, 'avg': avg_all, 'rate': pct(rate_all), 'pass_line': cs.get('pass_line'), 'good_line': cs.get('good_line'), 'top_line': cs.get('top_line')},
        'overview': overview, 'sections': sections, 'priority_sections': priority_sections, 'high_freq_points': hf,
        'teaching_plan': plan, 'tiers': tier_rows, 'student_actions': student_actions,
        'vocab_high_freq': vocab, 'writing_prompt': writing_prompt, 'paper_text_pdfs': used_pdfs,
        'band_bands': cs.get('bands') or {},
    }
    os.makedirs(os.path.dirname(os.path.abspath(a.out)) or '.', exist_ok=True)
    # 题号 → 英语板块名称：供 diagnose.py 生成更有意义的学生薄弱知识点/失分题标签（如“听力填空”“书面表达”）
    topics_items = []
    for it in items:
        sec = section_of(it)
        topics_items.append({'no': str(it.get('no')), 'topic': (sec['label'] if sec else '其他题型'), 'type': it.get('type') or '', 'full': it.get('full')})
    try:
        _tp = os.path.join(os.path.dirname(os.path.abspath(a.out)) or '.', 'english_topics.json')
        with open(_tp, 'w', encoding='utf-8') as f:
            json.dump({'exam': {'name': exam.get('name') or '', 'subject': '英语'}, 'items': topics_items}, f, ensure_ascii=False, indent=2)
    except Exception:
        pass
    with open(a.out, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
    print(f"✅ 英语专家分析：{len(sections)} 个板块、{len(hf)} 条高频考点 → {a.out}")
    return 0


if __name__ == '__main__':
    sys.exit(main())
