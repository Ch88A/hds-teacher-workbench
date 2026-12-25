#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""多学科专家级成绩分析：把逐题得分转成学科板块得分、高频考点、四周行动、分层与逐生下一步。

覆盖：英语、语文、物理、化学、道法（政治/道德与法治）、历史；其他学科自动按选择题/非选择题通用分析。
只依赖 scores.json / diagnosis.json；英语有原卷 PDF 时可补充高频复现词与书面表达原题。
输出 subject_expert.json，并写 subject_topics.json 供 diagnose.py 把学生薄弱知识点标成学科板块。
"""
from __future__ import annotations
import argparse, json, os, re, sys
from collections import Counter

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

def _sec(key, label, lo, hi, points, train, typ=''):
    return {'key': key, 'label': label, 'lo': lo, 'hi': hi, 'points': points, 'train': train, 'type': typ}

PROFILES = {
 '英语': {'label': '英语', 'mantra': '英语提分不是只听懂，而是“题干信号词—定位依据—准确输出”三件事；每天 15–20 分钟专项 + 每周 1 篇写作，比整套刷卷更有效。', 'sections': [
  _sec('listening','听力理解',1,15,['场景信息抓取：时间/地点/数字/人物关系','转折词 but/however 后的真实意图','同义转述与近义表达'],'每天 10 分钟听短对话，先圈题干关键词，再听转折词；错题回听并跟读。'),
  _sec('listen_fill','听力填空',16,20,['数字、时间、价格拼写','星期/月份/人名拼写','单复数与大小写','听前预测词性'],'听前 30 秒预测词性；听写数字、星期、月份；每天 5 个填空词听写，订正单复数与大小写。'),
  _sec('single','单项选择',21,35,['时态：一般现在/过去/现在完成/过去进行','被动语态','非谓语动词 to do / doing / done','宾语从句、定语从句与连词','情景交际与固定搭配'],'按“时态—语态—非谓语—从句—连词”做 5 组微专题，每组 8 题；错题标出题干时间标志词与语法依据。'),
  _sec('cloze','完形填空',36,55,['上下文语境词义辨析','动词时态与主谓一致','名词/形容词/副词转换','逻辑连接与固定搭配','首尾呼应、情感主线'],'先通读抓主线，再逐空定词性；每天 1 篇 10 空限时 8 分钟，错题写出“原文依据句”。'),
  _sec('reading','阅读理解',56,72,['细节理解与原文定位','推理判断','主旨大意与标题','词义猜测','数字计算与篇章结构'],'限时 1 篇 5 分钟；每道错题写“原文定位句 + 错因”；主旨题看首尾段与各段首句。'),
  _sec('task_read','任务型阅读',73,75,['信息定位与原文对应','同义转换/词形变化','不超过规定词数','语法与大小写'],'先圈问题关键词，再回原文定位；答案写完检查词数、单复数、时态和大小写。'),
  _sec('vocab','词汇运用',76,80,['单词拼写与词形转换','名词单复数/动词时态','形容词、副词比较级','固定搭配与介词'],'每天 10 个高频词形转换（动词→名词→形容词→副词）；错词进入“拼写/变形”双栏本，周末复测。'),
  _sec('writing','书面表达',81,81,['审题：体裁、人称、时态、要点','三段式结构与连接词','高级句型 2–3 个（从句/非谓语/被动）','词数、拼写、标点与卷面'],'用“审题表”先列要点；背 5 个万能连接句和 3 个高级句型；每周 1 篇限时 15 分钟，同桌按要点/时态/连接逐项互评。'),
 ]},
 '语文': {'label': '语文', 'mantra': '语文提分要“积累天天清、阅读按题型答、作文有结构有素材”；阅读题先回原文找依据，再分点作答；每周至少 1 篇限时作文并面批。', 'sections': [
  _sec('accumulate','积累与运用',1,3,['字音字形与词语运用','名句默写/古诗文积累','病句修改、标点与衔接','综合性学习与名著阅读'],'每天 10 分钟字词与名句默写；错字整理成“易错字本”；综合性学习按“审题—分点—语言得体”练 2 题。'),
  _sec('reading','阅读与鉴赏',4,14,['信息筛选与要点概括','段落作用与行文思路','句子赏析与表达效果','人物形象与主旨探究','非连续性文本/图表信息'],'先读题干圈关键词，再回原文定位；答案分点、用原文词句支撑；每周 2 篇现代文限时训练，错题重写答案。'),
  _sec('classical','古诗文阅读',15,16,['文言实词、虚词与通假字','句子翻译（留/换/调/补）','断句与内容理解','古诗词意象、情感与手法'],'每天 1 篇课内文言文重点句翻译；实词虚词按义项卡片记忆；古诗词按“意象—画面—情感—手法”四步答题。'),
  _sec('writing','写作',17,17,['审题立意与选材','开头结尾与结构','细节描写与真情实感','语言表达与书写规范','字数与卷面'],'每周 1 篇限时作文；先列提纲（立意+3 个素材/细节）；面批后修改开头、结尾和一个细节段落；积累 3 个可迁移素材。'),
 ]},
 '物理': {'label': '物理', 'mantra': '物理不靠背结论，靠“情景—模型—公式—单位—验算”；错题必须画图并写清研究对象和物理过程。', 'sections': [
  _sec('basic','基础填空',1,10,['物理量估测与单位换算','声、光、热基础概念','力学基础：受力/运动/压强浮力','电能与能量基础'],'每天 10 分钟基础概念小测；公式卡片注明每个物理量单位；课本插图与课后基础题过关。'),
  _sec('choice','单项选择',11,17,['受力分析与平衡','电路识别与欧姆定律','电功率与安全用电','功、功率、机械效率','物态变化与比热容'],'按“力/电/热/光”做 4 组选择微专题；每题写排除理由；每天 8 题限时 8 分钟。'),
  _sec('experiment','实验探究',18,20,['实验原理与器材选择','控制变量与多次测量','读数、作图与数据分析','故障分析与误差评估'],'把课本必做实验按“目的—原理—步骤—现象—结论—误差”重构；每天练 1 个实验小问，规范写结论。'),
  _sec('calculation','综合计算',21,23,['力学综合：受力+压强浮力+功','电学综合：欧姆定律+电功率','热学/效率计算','单位换算与结果合理性'],'计算题按“已知—公式—代入—结果—单位—检验”六步；每天 1 道综合题，限时 10 分钟并互批步骤分。'),
 ]},
 '化学': {'label': '化学', 'mantra': '化学先过“化学用语”关：元素符号、化学式、方程式会写会配平，再谈实验与计算；错题按“概念/用语/实验/计算”归类。', 'sections': [
  _sec('choice','单项选择',1,12,['物质性质、用途与变化','化学用语与化学式','空气、氧气与水','碳及碳的氧化物','金属、溶液、酸碱盐','实验基本操作与安全'],'每天 10 个化学式/方程式默写；选择题按主题限时 10 分钟；错题写出知识点与易混点。'),
  _sec('fill','填空与简答',13,15,['化学式、化合价与化学方程式','物质推断与转化关系','溶解度曲线与溶液配制','生活化学与性质解释'],'每天 1 组化学用语+推断；方程式写条件、配平、气体/沉淀符号；简答按“现象—原理—结论”作答。'),
  _sec('experiment','实验探究',16,16,['气体制取发生/收集装置','实验操作与现象描述','对比实验与控制变量','实验方案评价与改进'],'按“原理—装置—操作—现象—结论—评价”整理 4 类气体制取；每天 1 个探究小问，答题用“因为…所以…”完整表述。'),
  _sec('calculation','化学计算',17,17,['化学方程式计算','质量分数/溶质质量分数','图表数据读取与过量判断','规范解题步骤与单位'],'计算题按“设—方程式—相关量—比例式—结果—答”六步；每天 1 题，先找纯量再列比例。'),
 ]},
 '道法': {'label': '道法', 'mantra': '道法不是背句子，而是“材料关键词→教材观点→结合材料分析→结论落地”；每条答案要有关键词、有材料、有逻辑。', 'sections': [
  _sec('choice','单项选择',1,12,['成长中的我：情绪/挫折/生命','道德与规则、诚信与责任','宪法与法律基础','权利与义务、未成年人保护','国情国策与新时代发展','时政热点与价值判断'],'每天 5 道选择＋10 个核心观点默写；错题标出“材料关键词—对应考点”；关注近一年时政热词。'),
  _sec('short','情境简答',13,13,['情境判断与价值选择','教材观点+材料结合','分点作答与规范表达'],'审题先圈“谁、做了什么、问什么”；每题至少 2 个要点，每点“观点+材料分析”；每周 3 题面批。'),
  _sec('material','材料分析',14,15,['材料主旨提取与分层','多角度分析（个人/社会/国家）','教材术语与规范表达','对策建议与实际做法'],'用“分层划线—概括层意—对应考点—组织答案”四步；每周 2 道材料题，答案要点化、序号化。'),
  _sec('inquiry','实践探究',16,17,['活动设计、调查与倡议书','观点辨析与论证','时政热点综合探究','开放题规范表达'],'每个探究题型准备一个答题模板；结合本地/校园实际练 2 题；注意“观点明确—理由充分—行动具体”。'),
 ]},
 '数学': {'label': '数学', 'mantra': '数学提分不是盲目刷题：先把“概念—模型—计算—规范”四关过一遍；选择/填空抓准确率，解答题抓步骤分与压轴题第一问。', 'sections': [
  _sec('choice','选择题',0,9999,['概念辨析与命题判断','基础计算与代数变形','函数图像与性质','几何图形与空间想象','统计概率与实际问题'],'每天 8–10 道选择限时 10 分钟；错题写清考点、错因和排除理由；每周统计一次选择正确率。', typ='选择'),
  _sec('fill','填空题',0,9999,['计算准确性与检验','分类讨论与多解','规律探究与代数式','图形折叠/动点与最值','实际应用建模'],'填空每天 6 道限时 8 分钟；易错点写出“漏解/符号/单位/范围”检查清单；计算题必须验算。', typ='填空'),
  _sec('solve','解答题',0,9999,['方程不等式与函数综合','几何证明与辅助线','统计概率与数据分析','实际应用建模','压轴综合：动点/最值/存在性'],'解答题按“审题标条件—模型转化—规范书写—检验作答”四步；每天 1 道中档解答 + 每周 2 道压轴第一问；错题按模型归类。', typ='解答'),
 ]},
 '历史': {'label': '历史', 'mantra': '历史靠“时间线 + 因果链 + 史料实证”：先定位时空，再从材料提取信息，最后用史实说明原因/影响。', 'sections': [
  _sec('choice','单项选择',1,15,['中国古代史：朝代/制度/经济文化','中国近代史：侵略与探索','中国现代史：建设与改革开放','世界史：工业革命/战争/格局','时空观念与史料判断'],'每天 10 分钟时间线默写；选择题圈时间、地点、人物限定词；错题写“时空—考点—错因”。'),
  _sec('short','识图与列举',16,16,['历史地图/图片信息提取','重大事件与人物对应','列举类答题规范'],'按专题整理“时间—事件—人物—意义”表；每天默写 1 个专题的 5 个关键事件。'),
  _sec('material','材料解析',17,18,['史料信息提取与概括','原因/影响/意义分析','对比与变化趋势','结合所学评价历史人物/事件'],'先读设问再读材料；每段材料用“时间/地点/人物/事件/观点”圈点；答案“材料信息+所学史实+结论”分点写。'),
  _sec('inquiry','探究与综合',19,19,['主题式综合探究','历史观点论证','联系现实与启示','开放性试题规范表达'],'每周 1 道探究题；按“观点—史实（2–3 个）—论证—结论”写小论文；注意史论结合、语句通顺。'),
 ]},
}
ALIASES = {'道德与法治': '道法', '政治': '道法', '道法': '道法', '思想政治': '道法', '思想品德': '道法', '英语': '英语', '语文': '语文', '物理': '物理', '化学': '化学', '历史': '历史'}

def profile_of(subj):
    key = ALIASES.get(str(subj or '').strip()) or str(subj or '').strip()
    if key in PROFILES:
        return key, PROFILES[key]
    return str(subj or '学科').strip() or '学科', {'label': str(subj or '学科').strip() or '学科', 'mantra': '先抓客观题基础，再抓主观题规范；每天 15 分钟基础小练 + 每周 1 次限时套练，错题按板块归类。', 'sections': [
        _sec('choice','选择题',0,9999,['基础概念与核心事实','易混辨析与条件判断','材料信息提取'],'每天 10 分钟基础选择小测；错题写清考点与错因。', typ='选择'),
        _sec('nonchoice','非选择题',0,9999,['审题与信息提取','分点作答与术语规范','综合应用与表达'],'按“审题—找依据—分点作答—检查”四步练主观题；每周 1 次面批。', typ='非选择'),
    ]}

def load_json(p, default=None):
    try:
        with open(p, 'r', encoding='utf-8-sig') as f:
            return json.load(f)
    except Exception:
        return default

def base_no(it):
    m = re.match(r'(\d+)', str(it.get('no') or ''))
    return int(m.group(1)) if m else 0

def section_of(it, prof):
    t = str(it.get('type') or '')
    for sec in prof.get('sections') or []:
        typ = sec.get('type') or ''
        if typ == '选择' and t != '选择':
            continue
        if typ == '非选择' and t == '选择':
            continue
        if typ not in ('', '选择', '非选择') and t != typ:
            continue
        n = base_no(it)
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

# 参考答案：仅用于当前学科；先做内容相关性守卫，避免把数学答案误用于英语等学科。
ANSWER_CUES = {
    '语文': ['语文','作文','阅读','文言','古诗','默写','修辞','描写','赏析','小说','散文','说明文','议论文','字音','字形','病句','名著','标点','衔接'],
    '物理': ['物理','实验','电路','电压','电流','电阻','电功率','压强','浮力','重力','机械','物态','比热容','欧姆','透镜','惯性','二力平衡','动能','势能'],
    '化学': ['化学','化学式','方程式','溶液','氧气','二氧化碳','金属','酸碱盐','配平','化合价','质量分数','催化剂','燃烧','溶解度','过滤','蒸发'],
    '道法': ['道德与法治','道德','法治','宪法','权利','义务','社会','国家','法律','未成年人','文明','发展','观点','建议','启示','材料','个人','集体'],
    '历史': ['历史','朝代','战争','革命','改革','世纪','年代','事件','意义','影响','材料','史实','文明','变法','运动','条约','王朝','时期'],
}
OTHER_SUBJECTS = ['数学','语文','英语','物理','化学','历史','道法','道德与法治','政治']

def read_answer_text(paths):
    texts, used, skipped = [], [], []
    for p in (paths or []):
        if not p or not os.path.exists(p):
            continue
        ext = os.path.splitext(p)[1].lower(); t = ''
        try:
            if ext == '.pdf':
                import fitz
                doc = fitz.open(p)
                t = '\n'.join((pg.get_text('text') or '') for pg in doc)
                doc.close()
            elif ext in ('.txt', '.md'):
                with open(p, 'r', encoding='utf-8-sig', errors='ignore') as f:
                    t = f.read()
            elif ext == '.docx':
                import zipfile, html
                with zipfile.ZipFile(p) as z:
                    xml = z.read('word/document.xml').decode('utf-8', 'ignore')
                t = html.unescape(re.sub(r'<[^>]+>', '', re.sub(r'</w:p>', '\n', xml)))
        except Exception:
            continue
        if t.strip():
            texts.append(t); used.append(os.path.basename(p))
        else:
            skipped.append(os.path.basename(p))
    return '\n'.join(texts), used, skipped

def answer_relevant(subj_label, text, paths):
    t = str(text or '')
    if not t.strip():
        return False, '答案文件未能抽取到文字（可能是扫描图片，无文字层），未用于学科解析'
    base = ' '.join(os.path.basename(str(p)) for p in (paths or []))
    key = profile_of(subj_label)[0]
    if key == '英语':
        letters = len(re.findall(r'[A-Za-z]', t)); cjk = len(re.findall(r'[\u4e00-\u9fff]', t)); nonspace = len(re.sub(r'\s+', '', t)) or 1
        others = [n for n in OTHER_SUBJECTS if n != '英语' and n in base]
        if others:
            return False, '答案文件名指向其他学科（' + '、'.join(others) + '），未用于英语解析'
        if letters >= 30 and letters >= max(20, cjk * 0.9) and letters >= nonspace * 0.22:
            return True, ''
        return False, '答案内容看起来不是英语答案（英文内容不足或混入其他学科内容），未用于英语解析'
    cues = ANSWER_CUES.get(key) or []
    hits = [c for c in cues if c in t]
    explicit = (key in t) or (key == '道法' and ('道德与法治' in t or '政治' in t))
    others = [n for n in OTHER_SUBJECTS if n != key and n in t and (n not in ('道法', '道德与法治', '政治') or key != '道法')]
    if others and not explicit:
        return False, '答案内容出现其他学科标记（' + '、'.join(others[:3]) + '），未用于当前学科解析'
    if explicit or len(hits) >= 2:
        return True, ''
    return False, '答案内容与当前学科不匹配（缺少' + key + '学科特征），未用于解析'

def parse_answer_items(text, subject=''):
    t = str(text or '').replace('\r', '\n')
    seen = {}
    for raw in t.split('\n'):
        line = re.sub(r'[ \t]+', ' ', raw).strip()
        if not line:
            continue
        inline = list(re.finditer(r'(?<!\d)(\d{1,2})\s*[.、．]\s*([A-D])(?![A-Za-z])', line))
        if len(inline) >= 2:
            for m in inline:
                seen.setdefault(m.group(1), m.group(2))
            continue
        m2 = re.match(r'^(\d{1,2})\s*[-~—至]\s*(\d{1,2})\s*[:：.、]?\s*([A-Da-d]{2,})\s*$', line)
        if m2:
            a, b = int(m2.group(1)), int(m2.group(2)); letters = m2.group(3).upper()
            if b - a + 1 == len(letters):
                for i, ch in enumerate(letters):
                    seen.setdefault(str(a + i), ch)
                continue
        m = re.match(r'^(\d{1,2})\s*[.、．:：)）]\s*(.+)$', line)
        if m:
            no, val = m.group(1), m.group(2).strip()
            if val and re.sub(r'[^\w\u4e00-\u9fff]+', '', val):
                seen.setdefault(no, val[:900])
    return [{'no': k, 'answer': v} for k, v in sorted(seen.items(), key=lambda kv: (int(kv[0]) if kv[0].isdigit() else 999, kv[0]))][:100]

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
    return re.sub(r'\s+', ' ', m.group(0)).strip()[:420]

def main(argv=None):
    ap = argparse.ArgumentParser(description='多学科专家成绩分析 → subject_expert.json')
    ap.add_argument('--subject', default='英语')
    ap.add_argument('--diag', required=True)
    ap.add_argument('--scores', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--paper', action='append', default=[])
    ap.add_argument('--answer', action='append', default=[])
    a = ap.parse_args(argv)
    profile_key, prof = profile_of(a.subject)
    subj_label = prof.get('label') or profile_key or '学科'
    dg = load_json(a.diag, {}) or {}
    sc = load_json(a.scores, {}) or {}
    exam = sc.get('exam') or dg.get('exam') or {}
    cs = dg.get('class_stats') or {}
    full = float(exam.get('full_score') or cs.get('full_score') or 100)
    items = sc.get('items') or []
    students = [s for s in (sc.get('students') or []) if not s.get('absent')]
    diag_students = {str(x.get('name')): x for x in (dg.get('students') or [])}
    n = len(students) or 1
    buckets = {sec['key']: [] for sec in prof.get('sections') or []}
    extras = []
    for it in items:
        sec = section_of(it, prof)
        if sec is not None:
            buckets.setdefault(sec['key'], []).append(it)
        else:
            extras.append(it)
    sections = []
    for sec in (prof.get('sections') or []):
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
        sections.append({'key': sec['key'], 'label': sec['label'], 'range': (str(its[0].get('no')) + ('–' + str(its[-1].get('no')) if len(its) > 1 and its[0].get('no') != its[-1].get('no') else '')), 'items': [str(x.get('no')) for x in its], 'full': round(fulls, 1), 'avg': avg, 'rate': pct(rate), 'zero': zero, 'lost': lost, 'priority': priority_of(lost, rate), 'status': status_of(rate), 'weak_items': weak[:4], 'points': sec['points'], 'train': sec['train'], 'lost_per_student': round(lost / n, 2)})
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
    by_lost = sorted(sections, key=lambda x: -(x.get('lost') or 0))
    priority_sections = [x for x in by_lost if (x.get('lost') or 0) > 0][:4]
    for i, s in enumerate(priority_sections):
        s['order'] = i + 1
    avg_all = cs.get('avg')
    rate_all = round(float(avg_all) / full, 4) if avg_all is not None and full else None
    strong = [s for s in sorted(sections, key=lambda x: -(x.get('rate') or 0))[:2] if (s.get('rate') or 0) >= 80]
    weak = [s for s in sorted(sections, key=lambda x: (x.get('rate') if x.get('rate') is not None else 100))[:3] if (s.get('rate') or 0) < 85]
    hf = []
    for s in priority_sections:
        for point in s.get('points') or []:
            hf.append({'section': s['label'], 'point': point, 'sections_key': s['key'], 'evidence': (f"{s['label']}得分率 {s['rate']}%，零分 {s['zero']} 人，合计失 {s['lost']} 分" if s.get('rate') is not None else '暂无数据'), 'train': s.get('train'), 'rate': s.get('rate')})
    tiers = [('高优层', cs.get('top_line', round(full * 0.9, 1)), None, '冲刺压轴与综合表达', '保持题感；每周 1 次限时套练；错题只记高频陷阱与规范。'),
             ('优秀层', cs.get('good_line', round(full * 0.8, 1)), cs.get('top_line', round(full * 0.9, 1)), '把优秀变高优', '针对最弱 2 个板块做限时微专题；每周复盘 1 次；主观题请老师面批。'),
             ('及格层', cs.get('pass_line', round(full * 0.6, 1)), cs.get('good_line', round(full * 0.8, 1)), '保及格冲优秀', '先保基础小题与必背考点；每天 10–15 分钟基础小练；错题当天订正。'),
             ('待提升层', None, cs.get('pass_line', round(full * 0.6, 1)), '先补基础与习惯', '从最容易拿分的基础板块开始；小步复测，每次只追 3–5 分；作业面批。')]
    tier_rows = []
    for label, lo, hi, focus, action in tiers:
        names = []
        for st in students:
            v = float(st.get('total') or 0)
            if (lo is None or v >= lo) and (hi is None or v < hi):
                names.append(str(st.get('name') or ''))
        tier_rows.append({'tier': label, 'count': len(names), 'names': names, 'focus': focus, 'action': action})
    student_actions = []
    for st in students:
        nm = str(st.get('name') or '')
        my = []
        for s in sections:
            sm = 0.0
            for it in items:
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
        next_step = ('先抓 ' + '、'.join(x[0] for x in my[:2]) + '，每天按老师给的专项清单过关。') if my else '各板块较均衡：保持限时训练，重点打磨综合题与规范表达。'
        student_actions.append({'name': nm, 'total': st.get('total'), 'weak_sections': [{'section': x[0], 'rate': x[1]} for x in my[:3]], 'weak_topics': weak_topics, 'next_step': next_step})
    weak_names = [s['label'] for s in priority_sections] or [s['label'] for s in by_lost[:2]]
    w0 = weak_names[0] if weak_names else '最弱板块'
    w1 = weak_names[1] if len(weak_names) > 1 else w0
    plan = [
        {'week': '第 1 周', 'focus': '先把最可提分的板块讲透', 'actions': f"主攻 {w0}：回归原题，按“审题—找依据—规范作答”示范 2 道；当堂同类 3 题，错题当天订正。", 'check': f"{w0}当堂正确率比本次提高 ≥ 10 个百分点"},
        {'week': '第 2 周', 'focus': '基础与必背考点天天清', 'actions': f"每天 10–15 分钟基础小练：{w0} 必背/必会清单 + {w1} 高频考点；每周一次小测并登记错题。", 'check': '基础小测均分 ≥ 85%；错题订正率 100%'},
        {'week': '第 3 周', 'focus': '中档题限时训练', 'actions': f"围绕 {w1} 与次弱板块做限时专项；主观题按要点/步骤给分，同学互批 + 老师抽批。", 'check': '中档题得分率提高 ≥ 8 个百分点；零分人数下降 30%'},
        {'week': '第 4 周', 'focus': '整卷套练与规范表达', 'actions': '周末 1 次限时整卷；按板块复盘，重点查审题、步骤/要点、术语与书写规范；个别学生面批。', 'check': '达线人数增加；班级均分提高 ≥ 3 分'},
    ]
    ptext, used_pdfs = read_paper_text(a.paper)
    try:
        if ptext:
            _pt = os.path.join(os.path.dirname(os.path.abspath(a.out)) or '.', 'paper_text.txt')
            with open(_pt, 'w', encoding='utf-8') as _pf:
                _pf.write(ptext[:200000])
    except Exception:
        pass
    atext, used_answers, skipped_answers = read_answer_text(a.answer)
    answer_used = False; answer_ignored_reason = ''; answer_key = []
    try:
        if atext:
            _at = os.path.join(os.path.dirname(os.path.abspath(a.out)) or '.', 'answer_text.txt')
            with open(_at, 'w', encoding='utf-8') as _af:
                _af.write(atext[:200000])
    except Exception:
        pass
    if a.answer:
        if atext.strip():
            _rel, _why = answer_relevant(subj_label, atext, a.answer)
            if _rel:
                answer_used = True
                answer_key = parse_answer_items(atext, subj_label)
            else:
                answer_ignored_reason = _why
        else:
            answer_ignored_reason = '答案文件未能抽取到文字（扫描图片/无文字层）' + (('：' + '、'.join(skipped_answers)) if skipped_answers else '')
    vocab = extract_vocab(ptext) if subj_label == '英语' else []
    writing_prompt = extract_writing_prompt(ptext) if subj_label == '英语' else ''
    overview = []
    overview.append(f"本卷满分 {full:g} 分，参考 {n} 人，班均 {avg_all if avg_all is not None else '—'} 分" + (f"（得分率 {pct(rate_all)}%）" if rate_all is not None else '') + "。")
    if strong:
        overview.append('优势板块：' + '、'.join(f"{s['label']}（{s['rate']}%）" for s in strong) + '；保持手感、不额外加量。')
    if weak:
        overview.append('优先突破：' + '、'.join(f"{s['label']}（{s['rate']}%）" for s in weak) + '。按“先抓失分最多、再抓最容易得分”的顺序安排讲评。')
    if priority_sections:
        overview.append('第一讲：' + ' → '.join(f"{s['label']}（失 {s['lost']} 分）" for s in priority_sections[:3]) + '。')
    overview.append(prof.get('mantra') or '')
    if a.answer:
        if answer_used:
            overview.append('已读取参考答案：' + ('、'.join(used_answers) or '上传答案') + '，答案要点已用于错题库/解析与报告（仅当前学科）。')
        else:
            overview.append('参考答案未用于解析：' + (answer_ignored_reason or '答案与当前学科不匹配') + '。')
    out = {'subject': subj_label, 'subject_key': profile_key, 'generated_at': __import__('datetime').datetime.now().strftime('%Y-%m-%d %H:%M'), 'exam': {'name': exam.get('name') or '', 'full_score': full, 'students': n, 'avg': avg_all, 'rate': pct(rate_all), 'pass_line': cs.get('pass_line'), 'good_line': cs.get('good_line'), 'top_line': cs.get('top_line')}, 'overview': [x for x in overview if x], 'sections': sections, 'priority_sections': priority_sections, 'high_freq_points': hf, 'teaching_plan': plan, 'tiers': tier_rows, 'student_actions': student_actions, 'vocab_high_freq': vocab, 'writing_prompt': writing_prompt, 'paper_text_pdfs': used_pdfs, 'answer_sources': used_answers, 'answer_used': answer_used, 'answer_ignored_reason': answer_ignored_reason, 'answer_key': answer_key, 'answer_excerpt': (re.sub(r'\s+', ' ', atext).strip()[:1600] if answer_used else ''), 'band_bands': cs.get('bands') or {}}
    os.makedirs(os.path.dirname(os.path.abspath(a.out)) or '.', exist_ok=True)
    topics_items = []
    for it in items:
        sec = section_of(it, prof)
        topics_items.append({'no': str(it.get('no')), 'topic': (sec['label'] if sec else '其他题型'), 'type': it.get('type') or '', 'full': it.get('full')})
    try:
        _tp = os.path.join(os.path.dirname(os.path.abspath(a.out)) or '.', 'subject_topics.json')
        with open(_tp, 'w', encoding='utf-8') as f:
            json.dump({'exam': {'name': exam.get('name') or '', 'subject': subj_label}, 'items': topics_items}, f, ensure_ascii=False, indent=2)
    except Exception:
        pass
    with open(a.out, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
    print(f"✅ {subj_label}专家分析：{len(sections)} 个板块、{len(hf)} 条高频考点 → {a.out}")
    return 0

if __name__ == '__main__':
    sys.exit(main())
