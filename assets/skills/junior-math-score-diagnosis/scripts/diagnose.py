#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""诊断引擎：成绩 JSON + 试卷映射 JSON -> 诊断 JSON。

算出四层结论：
  1) 班级层：均分/中位/分段人数/及格率/优秀率/逐题得分率
  2) 题目层：哪些题全班都没拿到（教学漏洞），哪些题是个人失误
  3) 学生层：总分、排名、班均差、逐题失分、薄弱知识点、归因、建议
  4) 行动层：练习分组（同一薄弱点的人合并成一份练习）

用法：
    python diagnose.py --scores scores.json --paper paper.json --out diagnosis.json
    python diagnose.py --scores scores.json --paper paper.json --history 上次.json --out d.json
    python diagnose.py --help
"""
from __future__ import annotations

import argparse
import json
import os
import re
import statistics
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

import color_bands as cb

PASS_RATIO = 0.60     # 及格线 = 满分 × 60%（150 分制 → 90）
GOOD_RATIO = 0.80     # 优秀线 = 满分 × 80%（150 分制 → 120）
TOP_RATIO = 0.90      # 高优线 = 满分 × 90%（150 分制 → 135）

# 兼容旧调用：150 分制下的绝对值
PASS_LINE = 150.0 * PASS_RATIO
GOOD_LINE = 150.0 * GOOD_RATIO
TOP_LINE = 150.0 * TOP_RATIO


def lines_for(full, exam=None):
    """按满分折算三条线，exam 里显式给了 pass_line/good_line/top_line 时以显式为准。"""
    exam = exam or {}
    full = float(full or 150.0)
    def pick(key, ratio):
        v = exam.get(key)
        try:
            return float(v) if v not in (None, "") else full * ratio
        except (TypeError, ValueError):
            return full * ratio
    return pick("pass_line", PASS_RATIO), pick("good_line", GOOD_RATIO), pick("top_line", TOP_RATIO)


# 非数学学科使用中性表述：分数、题目统计与诊断算法完全复用，只把数学专属的归因文字/提示换掉。
GENERIC_CAUSE_LABEL = {
    "concept": "基础概念与规则不清", "calc": "基础技能或表达失误",
    "model": "审题与理解偏差", "reasoning": "分析与推理链条不完整",
    "norm": "答题规范或细节丢分", "time": "时间分配或放弃作答",
    "approach": "思路方法不足", "unknown": "失分原因需结合卷面确认",
}
GENERIC_CAUSE_ACTIONS = {
    "concept": ["回看课本/笔记中「{topic}」的定义、规则和例题，合上书用自己的话复述要点", "把「{topic}」相关错题重做一遍，写清每一步依据"],
    "calc": ["把「{topic}」失分题的过程重写一遍，每步只做一件事，对照标准答案检查", "限时做 5-8 道同类基础题（{topic}），先求准确再求速度"],
    "model": ["读题时圈出题干关键词和限制条件，先用自己的话复述题目再作答", "把「{topic}」的 2-3 道错题重读题干，标出导致失分的关键信息"],
    "reasoning": ["把「{topic}」失分题的推理或论证过程拆成步骤，每一步写出依据", "重做失分题时不看答案，卡住超过 5 分钟再看提示，看完立刻独立重写"],
    "norm": ["对照评分标准重写「{topic}」失分题，检查关键词、步骤、单位、书写是否齐全", "整理最近 3 次同类丢分，列出自己最容易漏掉的规范要求"],
    "time": ["按题型分段限时训练，给基础题留足时间，遇到卡题先标记跳过", "练一套同结构题并计时，记录每部分实际用时，找出时间安排薄弱处"],
    "approach": ["先看标准答案的第一步思路，再合上答案独立做一遍「{topic}」同类题", "把「{topic}」失分题按题型归类，先保证基础题拿分，再攻难题"],
    "unknown": ["把「{topic}」失分题对照标准答案或找老师面批，确认是知识问题、审题问题还是表达问题"],
}
SUBJECT_IS_MATH = True

def apply_subject_mode(subject):
    global SUBJECT_IS_MATH, CAUSE_LABEL, CAUSE_ACTIONS, TOPIC_TIPS
    SUBJECT_IS_MATH = '数学' in str(subject or '')
    if not SUBJECT_IS_MATH:
        CAUSE_LABEL = GENERIC_CAUSE_LABEL
        CAUSE_ACTIONS = GENERIC_CAUSE_ACTIONS
        TOPIC_TIPS = []

CAUSE_LABEL = {
    "concept": "概念与辨析不清",
    "calc": "计算与运算失误",
    "model": "审题与建模偏差",
    "reasoning": "推理/证明链条断裂",
    "norm": "步骤与书写规范丢分",
    "time": "时间不足或放弃作答",
    "approach": "解题思路缺失（难题不会入手）",
    "unknown": "失分原因需看卷面确认",
}

CAUSE_ACTIONS = {
    "concept": [
        "把「{topic}」的定义、判定、性质各用自己的话写一遍，写完对照课本改",
        "做 8 道只考概念的判断/选择，要求说出每个错误选项错在哪",
        "给同学讲一遍这道题为什么这样做，讲不清的地方就是没懂的地方",
    ],
    "calc": [
        "把「{topic}」的失分题计算过程重写一遍，每一步只做一件事，不跳步",
        "限时 10 分钟做 10 道同类纯计算（{topic}），只求全对不求快",
        "整理最近 5 次计算错误，标出是符号、去括号、通分还是移项出的错",
    ],
    "model": [
        "把题目条件逐条圈出来，改写成「已知 / 求 / 关系」三栏",
        "同一道应用题先用算术方法解一遍，再列方程，比较两种思路",
        "做 3 道同类情境题，只列式不计算，专门练「把话翻译成式子」",
    ],
    "reasoning": [
        "把证明过程补成「因为…所以…」的完整链条，每步写出依据",
        "先画图，把已知条件标在图上，再找全等/相似/平行的入口",
        "重做失分题时不看答案，卡住超过 5 分钟再看提示，看完立刻重写一遍",
    ],
    "norm": [
        "按中考评分标准重写一遍过程：设、列、解、答、单位、结论缺一不可",
        "把「会做但被扣分」的题集中抄一遍标准答案，比较自己少了哪一步",
        "每次作业先写解题格式再算数，养成先框架后计算的顺序",
    ],
    "time": [
        "按「选择填空 35 分钟、中档题 40 分钟、压轴 25 分钟」分段限时训练",
        "考试时先扫一遍全卷，把没思路的题标记跳过，最后回头攻",
        "练一套同结构卷子并计时，记录每道大题实际用时，找出时间黑洞",
    ],
    "approach": [
        "先看答案的第一步：这类题通常从「设点坐标」或「作辅助线」入手，把第一步抄下来再独立做一遍",
        "同位置压轴题只练前两问，先保证拿到 4–6 分基础分，再攻最后一问",
        "把标准答案整理成流程图：已知 → 设元 → 列式 → 求解 → 检验，背下这个流程再做题",
    ],
    "unknown": ["把这道题的卷面拍照或找老师面批，确认是思路问题还是执行问题"],
}

TOPIC_TIPS = [
    # 具体板块在前，单元级通用建议在后：顺序决定命中哪一条
    (r"填空综合", "填空 11–14 常考四类：图象翻折、根与系数、面积型应用、抛物线过特殊点；按这四类各练 2 题，每题限时 3 分钟"),
    (r"几何综合|与几何", "抓「设点—表示线段—列函数—求最值」四步，压轴题先画图分类，再按「点在哪条边上」分段讨论，每段写出取值范围"),
    (r"图象变换|系数判断|平移|翻折", "平移记「左加右减、上加下减」，翻折把 y 换成 −y（或 x 换成 −x）；系数符号按「a 定开口、对称轴定 b、y 轴交点定 c」三步判，每题先画草图"),
    (r"新定义", "新定义题分三步：读定义圈关键词 → 代一个数验证理解 → 再按定义列式；做完把结果代回定义检验"),
    (r"概念与解析式|待定系数", "待定系数法：设一般式或顶点式 → 代入已知点 → 解方程组 → 回代检验；每天 1 道「给两点或三点求解析式」"),
    (r"图象与性质|性质", "抓顶点式与一般式互化、对称轴与增减性、与一元二次方程根的关系，每天 1 道图象判断题"),
    (r"应用", "抓「设未知数—找等量关系—列式—检验」四步，增长率用 a(1+x)²、利润用「单件利润×销量」，解完必须取舍并写「答」"),
    (r"判别式|根与系数", "判别式先算 Δ=b²−4ac 再判根的情况；根与系数用 x₁+x₂=−b/a、x₁x₂=c/a，注意先确认二次项系数不为 0"),
    (r"解法|解方程", "四种解法按顺序选：因式分解 → 直接开平方 → 配方 → 公式法；含参方程先问二次项系数能否为 0"),
    (r"二次函数", "重点抓顶点式与一般式互化、对称轴与增减性、与一元二次方程根的关系，每天 1 道图象判断题"),
    (r"圆", "抓垂径定理、圆周角与圆心角、切线的判定与性质三条主线，证明题先标出半径和直角"),
    (r"相似|位似", "抓「两角对应相等」找相似、对应边成比例列式，先练找对应角再练计算"),
    (r"锐角三角函数|三角函数|解直角三角形", "背熟 30°/45°/60° 三组值，抓「找直角三角形—选比值—代数据」三步"),
    (r"反比例函数", "抓 k 的几何意义（矩形/三角形面积）、图象所在象限，多练看图写结论"),
    (r"一次函数", "抓 k、b 与图象的对应关系、待定系数法求解析式，练 5 道图象平移题"),
    (r"概率|统计", "抓列表/树状图求概率、平均数方差的实际意义，注意「放回/不放回」的区别"),
    (r"全等|三角形", "抓五种判定（SSS/SAS/ASA/AAS/HL）的适用条件，先找已知边角再选判定"),
    (r"四边形|平行四边形|菱形|矩形|正方形", "抓判定与性质的互推，画图时把相等/平行/直角标全，再写依据"),
    (r"勾股|实数|二次根式", "抓化简与估算，二次根式先化最简再合并，勾股题先确认直角位置"),
    (r"方程|不等式", "抓「设未知数—找等量关系—列式—检验」四步，检验要回代原题情境"),
    (r"整式|因式分解|分式", "抓公式结构与符号，因式分解先提公因式再套公式，分式注意分母不为零"),
    (r"坐标|旋转|对称", "抓点的坐标变换规律，画网格图逐个点验证，不靠背结论"),
]


# ---------------------------------------------------------------- 工具

def load_json(path):
    with open(path, "r", encoding="utf-8-sig") as f:
        return json.load(f)


def pct(x):
    return None if x is None else round(x * 100, 1)


def rank_of(values):
    """竞争排名：同分同名次，1,2,2,4。values 为 [(key, score)]。"""
    ordered = sorted(values, key=lambda kv: (-(kv[1] if kv[1] is not None else -1),))
    ranks, prev, prev_rank = {}, None, 0
    for i, (k, v) in enumerate(ordered, 1):
        if v != prev:
            prev_rank = i
            prev = v
        ranks[k] = prev_rank
    return ranks


def topic_tip(topic):
    for pat, tip in TOPIC_TIPS:
        if re.search(pat, topic or ""):
            return tip
    return ""


# ---------------------------------------------------------------- 主流程

def build(scores, paper=None, history=None, topn=3, full_score=None):
    exam = dict(scores.get("exam") or {})
    apply_subject_mode(exam.get("subject") or "数学")
    full = float(full_score or exam.get("full_score") or 150.0)
    exam["full_score"] = full

    items = [dict(i) for i in scores.get("items") or []]
    pmeta = {}
    if paper:
        for it in paper.get("items") or []:
            pmeta[str(it.get("no"))] = it
        p_exam = paper.get("exam") or {}
        for k in ("name", "subject", "date"):
            if p_exam.get(k) and not exam.get(k):
                exam[k] = p_exam[k]
        if paper.get("full_score"):
            exam["paper_full_score"] = paper["full_score"]

    for it in items:
        p = pmeta.get(str(it["no"]), {})
        it["topic"] = p.get("topic") or it.get("topic") or "未标注知识点"
        it["type"] = p.get("type") or it.get("type") or ""
        it["difficulty"] = p.get("difficulty") or ""
        it["tags"] = p.get("tags") or []
        if p.get("full"):
            it["full"] = float(p["full"])

    if not SUBJECT_IS_MATH:
        for it in items:
            if not it.get("topic") or str(it.get("topic")).strip() in ("", "未标注知识点", "全卷（无逐题数据）"):
                it["topic"] = "第" + str(it["no"]) + "题"
    missing = [no for no in pmeta if no not in {str(i["no"]) for i in items}]
    students = [s for s in scores.get("students") or []]
    present = [s for s in students if not s.get("absent") and s.get("total") is not None]

    # 小题分与总分不一致的核对
    item_full = {str(i["no"]): float(i.get("full") or 0) for i in items}
    mismatched = []
    for s in present:
        sc = s.get("scores") or {}
        if not sc:
            continue
        sm = sum((v or 0) for v in sc.values())
        if abs(sm - float(s["total"])) > 0.51:
            mismatched.append({"name": s["name"], "total": s["total"], "item_sum": round(sm, 2)})

    # --- 逐题统计
    item_stats = []
    for it in items:
        no = str(it["no"])
        vals, zeros, fulls = [], 0, 0
        for s in present:
            v = (s.get("scores") or {}).get(no)
            if v is None:
                continue
            vals.append(float(v))
            if float(v) <= 1e-9:
                zeros += 1
            if float(v) >= item_full[no] - 1e-9:
                fulls += 1
        avg = statistics.fmean(vals) if vals else None
        rate = (avg / item_full[no]) if (avg is not None and item_full[no]) else None
        item_stats.append({
            "no": no, "topic": it["topic"], "type": it["type"], "difficulty": it["difficulty"],
            "full": item_full[no], "avg": round(avg, 2) if avg is not None else None,
            "rate": round(rate, 3) if rate is not None else None,
            "answered": len(vals), "zero": zeros, "full_marks": fulls,
        })

    # --- 知识点统计
    topics = {}
    for st in item_stats:
        t = topics.setdefault(st["topic"], {"topic": st["topic"], "full": 0.0,
                                            "got": 0.0, "items": [], "zero": 0})
        t["full"] += st["full"]
        t["got"] += (st["avg"] or 0) * st["answered"]
        t["items"].append(st["no"])
        t["zero"] += st["zero"]
    topic_stats = []
    for t in topics.values():
        rate = (t["got"] / (t["full"] * len(present))) if (t["full"] and present) else None
        topic_stats.append({"topic": t["topic"], "full": round(t["full"], 1),
                            "rate": round(rate, 3) if rate is not None else None,
                            "zero": t["zero"], "items": sorted(t["items"], key=lambda x: (len(x), x)),
                            "lost": round(t["full"] * len(present) - t["got"], 1)})
    topic_stats.sort(key=lambda x: (x["rate"] if x["rate"] is not None else 1))
    topic_rate = {t["topic"]: t["rate"] for t in topic_stats}

    # --- 班级统计
    totals = [float(s["total"]) for s in present]
    avg = statistics.fmean(totals) if totals else None
    med = statistics.median(totals) if totals else None
    band_counts = {b["key"]: 0 for b in cb.BANDS}
    for v in totals:
        band_counts[cb.band_for(v, full)["key"]] += 1
    pass_line, good_line, top_line = lines_for(full, exam)
    class_stats = {
        "n": len(students), "present": len(present), "absent": len(students) - len(present),
        "avg": round(avg, 1) if avg is not None else None,
        "median": round(med, 1) if med is not None else None,
        "max": max(totals) if totals else None, "min": min(totals) if totals else None,
        "stdev": round(statistics.pstdev(totals), 1) if len(totals) > 1 else 0.0,
        "pass_line": round(pass_line, 1), "good_line": round(good_line, 1), "top_line": round(top_line, 1),
        "pass_rate": pct(sum(1 for v in totals if v >= pass_line) / len(totals)) if totals else None,
        "good_rate": pct(sum(1 for v in totals if v >= good_line) / len(totals)) if totals else None,
        "top_rate": pct(sum(1 for v in totals if v >= top_line) / len(totals)) if totals else None,
        "bands": band_counts,
        "full_score": full,
    }

    # --- 学生诊断
    ranks = rank_of([(s["id"] or s["name"], s["total"]) for s in present])
    n_present = len(present)
    out_students = []
    for s in students:
        key = s["id"] or s["name"]
        if s.get("absent") or s.get("total") is None:
            out_students.append({"id": s.get("id"), "name": s["name"], "class": s.get("class"),
                                 "total": None, "absent": True, "rank": None,
                                 "band": cb.NONE_BAND["key"], "band_label": cb.NONE_BAND["label"],
                                 "weak_topics": [], "suggestions": []})
            continue
        total = float(s["total"])
        sc = s.get("scores") or {}
        lost_items, topic_acc = [], {}
        for it in items:
            no = str(it["no"])
            got = sc.get(no)
            if got is None:
                got = 0.0
            got = float(got)
            f = item_full[no]
            lost = round(f - got, 2)
            if lost > 1e-9:
                st = next((x for x in item_stats if x["no"] == no), {})
                lost_items.append({"no": no, "topic": it["topic"], "type": it["type"],
                                   "full": f, "got": got, "lost": lost,
                                   "class_rate": st.get("rate")})
            t = topic_acc.setdefault(it["topic"], {"full": 0.0, "got": 0.0, "lost": [], "n": 0})
            t["full"] += f
            t["got"] += got
            t["n"] += 1
            if lost > 1e-9:
                st2 = next((x for x in item_stats if x["no"] == no), {})
                t["lost"].append({"no": no, "type": it["type"], "got": got, "full": f,
                                  "class_rate": st2.get("rate")})

        weak = []
        for name, acc in topic_acc.items():
            if not acc["full"]:
                continue
            rate = acc["got"] / acc["full"]
            cr = topic_rate.get(name)
            gap = (cr - rate) if cr is not None else 0.0
            lost_pts = acc["full"] - acc["got"]
            severe = rate < 0.55
            relative = gap >= 0.20 and rate < 0.85
            should_have = (cr or 0) >= 0.70 and rate <= 0.50
            if not (severe or relative or should_have):
                continue
            n_lost = len(acc["lost"])
            weight = lost_pts * (1 + max(gap, 0) * 2) * (1.2 if severe else 1.0) * (1 + 0.1 * max(n_lost - 1, 0))
            cause = infer_cause(acc["lost"], name)
            weak.append({
                "topic": name, "rate": round(rate, 3), "class_rate": cr,
                "gap": round(gap, 3), "lost": round(lost_pts, 1),
                "items": sorted((x["no"] for x in acc["lost"]), key=lambda x: (len(x), x)),
                "cause": cause["key"], "cause_label": CAUSE_LABEL[cause["key"]],
                "weight": round(weight, 2),
            })
        weak.sort(key=lambda x: -x["weight"])
        # 高分学生往往没有"达标"的薄弱点，但仍要指出失分最集中的地方（标 relative）
        if not weak:
            ranked = sorted(topic_acc.items(), key=lambda kv: -(kv[1]["full"] - kv[1]["got"]))
            for tname, tacc in ranked:
                lost_pts = tacc["full"] - tacc["got"]
                if lost_pts <= 1e-9:
                    continue
                trate = tacc["got"] / tacc["full"]
                tcr = topic_rate.get(tname)
                tcause = infer_cause(tacc["lost"], tname)
                weak.append({
                    "topic": tname, "rate": round(trate, 3), "class_rate": tcr,
                    "gap": round((tcr - trate) if tcr is not None else 0.0, 3),
                    "lost": round(lost_pts, 1),
                    "items": sorted((x["no"] for x in tacc["lost"]), key=lambda x: (len(x), x)),
                    "cause": tcause["key"], "cause_label": CAUSE_LABEL[tcause["key"]],
                    "weight": round(lost_pts, 2), "relative": True,
                })
                if len(weak) >= 2:
                    break
        weak = weak[:topn]

        # 只按「第一薄弱点」的原因给建议，避免概念问题和计算问题混在一起、自相矛盾
        causes = [weak[0]["cause"]] if weak and weak[0]["cause"] != "unknown" else []
        suggestions = []
        if weak and all(w.get("relative") for w in weak):
            # 没有达到薄弱阈值：失分只是压轴题的正常区分，不要给「重写计算」这类降级建议
            top = weak[0]
            if SUBJECT_IS_MATH:
                suggestions = [
                    f"本次失分集中在{top['topic']}（得分率 {top['rate'] * 100:.0f}%），"
                    f"属压轴题正常区分，每周 2 道同类压轴题保持手感即可",
                    "保持基础题全对：每天 10 分钟限时选择填空，目标 100%",
                ]
            else:
                suggestions = [
                    f"本次失分集中在{top['topic']}（得分率 {top['rate'] * 100:.0f}%），建议对照标准答案复盘失分点，再做 2-3 道同类基础题巩固",
                    "把基础题做全对、减少审题和表达丢分，限时训练保持手感",
                ]
            tip = topic_tip(top["topic"])
            if tip:
                suggestions.append(tip)
            weak_suggestions_done = True
        else:
            weak_suggestions_done = False
        if not weak_suggestions_done:
            for c in causes:
                suggestions += [a.format(topic=weak[0]["topic"]) for a in CAUSE_ACTIONS.get(c, [])][:2]
            if not weak:
                suggestions = ["本次无明显薄弱知识点，保持节奏，可向压轴题和高阶综合题推进"] if SUBJECT_IS_MATH else ["本次各题得分较均衡，继续保持；可把失分题按题号/知识点归类复盘"]
            tips = [topic_tip(w["topic"]) for w in weak]
            tips = [t for t in tips if t]
            if tips:
                suggestions.append(tips[0])
            if len(weak) >= 2:
                tips2 = [topic_tip(w["topic"]) for w in weak[1:]]
                tips2 = [t for t in tips2 if t]
                if tips2:
                    suggestions.append(tips2[0])

        b = cb.band_for(total, full)
        out_students.append({
            "id": s.get("id"), "name": s["name"], "class": s.get("class"),
            "total": total, "absent": False,
            "rank": ranks.get(key), "rank_total": n_present,
            "avg_diff": round(total - (avg or 0), 1),
            "percentile": pct(((n_present - ranks.get(key, n_present)) / max(n_present - 1, 1))) if n_present > 1 else 100.0,
            "band": b["key"], "band_label": b["label"], "band_name": b["name"],
            "lost_points": round(sum(x["lost"] for x in lost_items), 1),
            "lost_items": sorted(lost_items, key=lambda x: -x["lost"]),
            "weak_topics": weak,
            "suggestions": suggestions[:4],
        })

    out_students.sort(key=lambda s: (-(s["total"] if s["total"] is not None else -1), s["name"]))

    # --- 练习分组：按第一薄弱点合并，人数少的并入「综合薄弱」
    groups = {}
    for s in out_students:
        if s.get("absent") or not s.get("weak_topics"):
            continue
        t = s["weak_topics"][0]["topic"]
        groups.setdefault(t, []).append({"id": s["id"], "name": s["name"],
                                         "rate": s["weak_topics"][0]["rate"],
                                         "cause": s["weak_topics"][0]["cause_label"]})
    practice_plan = []
    for t, members in sorted(groups.items(), key=lambda kv: -len(kv[1])):
        practice_plan.append({"topic": t, "count": len(members), "students": members,
                              "tip": topic_tip(t)})
    # 人少的知识点提示合并（由模型决定是否合并成一份「综合」练习）
    small = [p for p in practice_plan if p["count"] < 2]
    if len(practice_plan) > 6:
        practice_plan = practice_plan[:6]

    # --- 趋势
    trend = None
    if history:
        trend = build_trend(history + [scores], full)

    diagnosis = {
        "exam": exam,
        "generated_from": {"scores": scores.get("exam", {}).get("source"),
                           "paper_items": len(pmeta)},
        "class_stats": class_stats,
        "item_stats": item_stats,
        "topic_stats": topic_stats,
        "students": out_students,
        "practice_plan": practice_plan,
        "trend": trend,
        "warnings": list(scores.get("warnings") or []),
    }
    if missing:
        diagnosis["warnings"].append(f"试卷里有但成绩表没有的题号：{missing}")
    if mismatched:
        diagnosis["warnings"].append(
            f"{len(mismatched)} 人小题分合计与总分不符（如前 3 人：{mismatched[:3]}），"
            f"排名按总分、失分分析按小题，请核对原始表")
    return diagnosis


def infer_cause(lost_list, topic):
    """按「主导失分题 + 该题班级得分率」推断失分原因（推断，不是结论）。

    先找出占总失分 60% 以上的主导题，再看这些题是「全班都会」还是「全班都难」：
    - 全班都会而该生丢了 → 计算/看错；
    - 全班都难且解答题整题 0 分 → 不会入手（approach），不是计算失误；
    - 解答题拿到部分分 → 难题偏推理链条，容易题偏步骤规范；
    - 选择填空在难题上丢 → 概念辨析。
    """
    if not lost_list:
        return {"key": "unknown"}

    def _lost(x):
        return float(x.get("full", 0)) - float(x.get("got", 0))

    total_lost = sum(_lost(x) for x in lost_list) or 1.0
    ordered = sorted(lost_list, key=lambda x: -_lost(x))
    dom, acc = [], 0.0
    for x in ordered:
        dom.append(x)
        acc += _lost(x)
        if acc >= 0.6 * total_lost:
            break

    rates = [x["class_rate"] for x in dom if x.get("class_rate") is not None]
    avg_rate = sum(rates) / len(rates) if rates else None
    types = {x.get("type") or "" for x in dom}
    solution = any(t in ("解答", "证明", "计算", "简答") for t in types)
    zeros = [x for x in dom if x["got"] <= 1e-9 and
             (x.get("type") in ("解答", "证明", "计算", "简答"))]

    if avg_rate is not None and avg_rate >= 0.75:
        return {"key": "calc"}                      # 大家都拿到的分丢了
    if solution and zeros:
        return {"key": "approach"} if (avg_rate or 0) < 0.45 else {"key": "time"}
    if solution:
        dom_full = sum(float(x.get("full", 0)) for x in dom) or 1.0
        dom_got = sum(float(x.get("got", 0)) for x in dom)
        stu_rate = dom_got / dom_full
        if stu_rate <= 0.35:                     # 解答题只拿到三成，谈不上「格式」
            return {"key": "model"} if "应用" in (topic or "") else {"key": "reasoning"}
        return {"key": "reasoning"} if (avg_rate or 1) < 0.6 else {"key": "norm"}
    if "填空" in types or "选择" in types:
        dom_full = sum(float(x.get("full", 0)) for x in dom) or 1.0
        dom_got = sum(float(x.get("got", 0)) for x in dom)
        if dom_got / dom_full <= 0.45:
            return {"key": "concept"}               # 这个板块基本没拿到分
        return {"key": "calc"} if (avg_rate or 0) >= 0.5 else {"key": "concept"}
    return {"key": "unknown"}


def build_trend(score_jsons, full):
    exams = []
    per = []
    for sj in score_jsons:
        exam = sj.get("exam") or {}
        present = [s for s in sj.get("students") or [] if not s.get("absent") and s.get("total") is not None]
        ranks = rank_of([(s.get("id") or s["name"], s["total"]) for s in present])
        exams.append({"name": exam.get("name") or "未命名考试", "avg": round(statistics.fmean(
            [float(s["total"]) for s in present]), 1) if present else None})
        per.append({(s.get("id") or s["name"]): {"total": float(s["total"]),
                                                 "rank": ranks.get(s.get("id") or s["name"]),
                                                 "name": s["name"]} for s in present})

    keys = set(per[0]) if per else set()
    for p in per[1:]:
        keys &= set(p)
    rows = []
    for k in keys:
        seq = [p[k] for p in per]
        rows.append({
            "id": k, "name": seq[-1]["name"],
            "totals": [x["total"] for x in seq],
            "ranks": [x["rank"] for x in seq],
            "delta": round(seq[-1]["total"] - seq[-2]["total"], 1) if len(seq) >= 2 else None,
            "rank_delta": (seq[-2]["rank"] - seq[-1]["rank"]) if len(seq) >= 2 else None,
            "band": cb.band_for(seq[-1]["total"], full)["key"],
        })
    rows.sort(key=lambda r: (-(r["delta"] if r["delta"] is not None else -999)))
    return {"exams": exams, "students": rows, "n": len(rows)}


def main(argv=None):
    ap = argparse.ArgumentParser(description="数学成绩诊断引擎")
    ap.add_argument("--scores", required=True, help="load_scores.py 产出的 JSON")
    ap.add_argument("--paper", help="试卷映射 JSON（题号→知识点/分值）")
    ap.add_argument("--out", required=True)
    ap.add_argument("--history", nargs="*", default=None,
                    help="更早的 scores JSON，按时间从旧到新排列")
    ap.add_argument("--topn", type=int, default=3, help="每人最多几个薄弱知识点")
    ap.add_argument("--full-score", type=float, help="覆盖满分")
    a = ap.parse_args(argv)

    scores = load_json(a.scores)
    paper = load_json(a.paper) if a.paper else None
    hist = [load_json(p) for p in a.history] if a.history else None
    d = build(scores, paper, hist, a.topn, a.full_score)
    d["generated_from"]["scores_json"] = os.path.abspath(a.scores)

    os.makedirs(os.path.dirname(os.path.abspath(a.out)) or ".", exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, indent=2)

    cs = d["class_stats"]
    print(f"✅ 诊断完成 -> {a.out}")
    print(f"   人数 {cs['present']}/{cs['n']}｜均分 {cs['avg']}｜中位 {cs['median']}"
          f"｜及格 {cs['pass_rate']}%｜优秀 {cs['good_rate']}%")
    print("   分段人数：" + " ".join(f"{b['name']}{cs['bands'][b['key']]}" for b in cb.BANDS))
    worst = [t for t in d["topic_stats"] if t["rate"] is not None][:3]
    if worst:
        print("   班级最薄弱知识点：" + "；".join(f"{t['topic']}({t['rate'] * 100:.0f}%)" for t in worst))
    print(f"   失分最多：" + "；".join(
        f"{s['name']}{s['lost_points']:g}分" for s in sorted(
            [x for x in d["students"] if not x.get("absent")],
            key=lambda x: -x["lost_points"])[:3]))
    print(f"   练习分组 {len(d['practice_plan'])} 组：" +
          "；".join(f"{p['topic']}x{p['count']}" for p in d["practice_plan"]))
    for w in d["warnings"]:
        print("⚠ " + w)
    return 0


if __name__ == "__main__":
    sys.exit(main())
