#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""自测：造一个班的模拟成绩 -> 跑完整链路 -> 校验产物。

只测班级链路（load → diagnose → practice → Word/Excel），不做年级或跨班对比。

用途：
  1) 改完脚本先跑它，确认没有把主流程改坏（回归测试）
  2) 没有真实数据时，用它生成可交付样例给用户看效果

用法：
    python self_test.py --out 数学成绩分析示例
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random
import subprocess
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

HERE = os.path.dirname(os.path.abspath(__file__))
PY = sys.executable

# ---------------------------------------------------------------- 三套卷的结构

def paper_spec(grade):
    """返回 (items, full)。items: [(no, type, full, topic, diff)]"""
    items = []
    no = 1
    if grade == "七年级":
        # 100 分：选择 10×3=30，填空 4×3=12，解答 7 题 58
        sel = [("有理数", .20), ("整式的加减", .35), ("一元一次方程", .45), ("几何图形初步", .50),
               ("相交线与平行线", .55), ("有理数", .40), ("一元一次方程", .55), ("数据的收集整理", .45),
               ("整式的加减", .50), ("一元一次方程", .60)]
        fill = [("有理数", .55), ("几何图形初步", .60), ("一元一次方程", .65), ("相交线与平行线", .70)]
        ans = [("一元一次方程", 8, .50), ("整式的加减", 8, .58), ("几何图形初步", 8, .62),
               ("相交线与平行线", 8, .68), ("一元一次方程", 10, .70), ("数据的收集整理", 8, .60),
               ("一元一次方程", 8, .78)]
        full = 100
    elif grade == "八年级":
        # 120 分：选择 10×3=30，填空 4×4=16，解答 8 题 74
        sel = [("二次根式", .25), ("全等三角形", .40), ("轴对称", .45), ("整式的乘法", .45),
               ("分式", .50), ("一次函数", .55), ("全等三角形", .60), ("勾股定理", .55),
               ("分式", .60), ("一次函数", .65)]
        fill = [("二次根式", .55), ("整式的乘法", .60), ("一次函数", .65), ("全等三角形", .70)]
        ans = [("分式", 8, .55), ("全等三角形", 8, .60), ("一次函数", 8, .65), ("轴对称", 8, .68),
               ("勾股定理", 10, .66), ("分式", 10, .72), ("一次函数", 12, .74), ("全等三角形", 10, .80)]
        full = 120
    else:
        # 150 分：选择 10×4=40，填空 4×5=20，解答 9 题 90
        sel = [("实数与二次根式", .20), ("一元二次方程", .35), ("二次函数", .45), ("圆", .55),
               ("相似三角形", .60), ("概率与统计", .40), ("反比例函数", .50), ("锐角三角函数", .55),
               ("四边形", .50), ("一次函数", .45)]
        fill = [("二次函数", .62), ("圆", .60), ("一元二次方程", .55), ("相似三角形", .65)]
        ans = [("一元二次方程", 8, .50), ("二次函数", 8, .58), ("圆", 8, .64), ("相似三角形", 8, .70),
               ("概率与统计", 10, .62), ("反比例函数", 10, .66), ("二次函数", 12, .74),
               ("圆", 12, .76), ("二次函数与几何综合", 14, .80)]
        full = 150

    for topic, diff in sel:
        items.append((str(no), "选择", 4 if full == 150 else 3, topic, diff))
        no += 1
    for topic, diff in fill:
        items.append((str(no), "填空", 5 if full == 150 else (4 if full == 120 else 3), topic, diff))
        no += 1
    for topic, pts, diff in ans:
        items.append((str(no), "解答", pts, topic, diff))
        no += 1
    assert sum(i[2] for i in items) == full, (grade, sum(i[2] for i in items))
    return items, full


# 年级 -> [(班级, 教师, 人数, 能力偏移)]
CLASSES = {
    "七年级": [("七年级1班", "王芳", 45, 0.02), ("七年级2班", "王芳", 45, -0.01), ("七年级3班", "李强", 44, -0.06)],
    "八年级": [("八年级1班", "张敏", 46, 0.01), ("八年级2班", "张敏", 45, -0.03), ("八年级3班", "陈刚", 45, -0.05)],
    "九年级": [("九年级1班", "刘洋", 48, 0.05), ("九年级2班", "刘洋", 47, 0.00), ("九年级3班", "赵磊", 46, -0.07)],
}

SURNAME = "王李张刘陈杨赵黄周吴徐孙马朱胡郭何高林罗郑谢韩曹许邓冯曾彭蒋沈田董潘袁于蔡余杜叶程苏吕丁任卢"
GIVEN = ("梓涵 奕辰 雨桐 子轩 思远 欣怡 一鸣 诗涵 俊熙 梦琪 浩然 可欣 文博 雨萱 晨曦 子豪 静怡 天宇 芷若 嘉懿 "
         "宇航 雨桐 泽宇 佳怡 博文 紫涵 俊杰 雅静 家豪 雨薇 子墨 雨欣 浩宇 思彤 明轩 佳宁 文杰 诗雨 天乐 心怡 "
         "子航 雅涵 嘉豪 雨嘉 思远 晨曦 浩宇 雨萱 博涛 梦瑶").split()


def clamp(x, lo=0.0, hi=1.0):
    return max(lo, min(hi, x))


def gen_students(grade, seed):
    rng = random.Random(seed)
    items, full = paper_spec(grade)
    rows = []
    idx = 0
    for cls, teacher, n, shift in CLASSES[grade]:
        for i in range(n):
            name = SURNAME[rng.randrange(len(SURNAME))] + GIVEN[idx % len(GIVEN)]
            idx += 1
            ability = clamp(rng.gauss(0.78 + shift, 0.13), 0.05, 0.99)
            scores = {}
            for no, typ, pts, topic, diff in items:
                p = 1 / (1 + math.exp(-(ability - diff) * 7))
                if typ in ("选择", "填空"):
                    got = pts if rng.random() < p else 0
                else:
                    got = round(pts * clamp(p + rng.gauss(0, 0.12), 0, 1), 1)
                scores[no] = got
            total = round(sum(scores.values()), 1)
            absent = (i == n - 1 and cls.endswith("3班"))  # 每级留 1 个缺考
            rows.append({"id": f"{rng.randrange(10000000, 99999999)}", "name": name,
                         "class": cls, "teacher": teacher,
                         "total": None if absent else total,
                         "scores": {} if absent else scores, "absent": absent})
    return rows, items, full


def write_xlsx(path, rows, items, teacher_col=True):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    wb = Workbook()
    wb.remove(wb.active)
    head = ["学号", "姓名", "班级"] + (["任课教师"] if teacher_col else []) + ["总分"] + \
           [f"{no}（{pts}分）" for no, _, pts, _, _ in items]
    groups = {}
    for r in rows:
        groups.setdefault(r["class"], []).append(r)
    for cls, rs in groups.items():
        ws = wb.create_sheet(cls)
        ws.append(head)
        for c in ws[1]:
            c.font = Font(bold=True, color="FFFFFF")
            c.fill = PatternFill("solid", start_color="1F3B57")
            c.alignment = Alignment(horizontal="center", wrap_text=True)
        for r in rs:
            base = [r["id"], r["name"], r["class"]] + ([r["teacher"]] if teacher_col else [])
            ws.append(base + [r["total"]] + [r["scores"].get(no) for no, _, _, _, _ in items])
        ws.column_dimensions["B"].width = 11
        ws.freeze_panes = "F2"
    wb.save(path)


def write_paper(path, grade, items, full):
    paper = {
        "exam": {"name": f"2026 秋{grade}第一次月考（模拟）", "subject": "数学",
                 "full_score": full, "date": "2026-10-09"},
        "grade": grade,
        "items": [{"no": no, "type": typ, "full": pts, "topic": topic,
                   "difficulty": "易" if diff < 0.45 else ("中" if diff < 0.68 else "难"),
                   "tags": [topic]} for no, typ, pts, topic, diff in items],
    }
    with open(path, "w", encoding="utf-8") as f:
        json.dump(paper, f, ensure_ascii=False, indent=2)
    return paper


PRACTICE_SPEC = {
    "title": "二次函数 · 定向补弱练习",
    "subtitle": "九年级数学｜配合第一次月考诊断｜A 概念 → B 图象 → C 综合",
    "topic": "二次函数",
    "minutes": 30,
    "notes": ["先做 A 层，全对再做 B 层；C 层允许翻课本找公式，但要独立完成。",
              "每题做完在旁边写一句「这题考的是什么」，写不出来就回去看解析。"],
    "sections": [
        {"name": "A 基础巩固 ★☆☆", "goal": "套顶点式、套对称轴公式，一步出答案", "space": 2,
         "items": [
             {"stem": "抛物线 y = 2(x − 1)² + 3 的顶点坐标是______，对称轴是______。",
              "answer": "(1, 3)；直线 x = 1",
              "analysis": "顶点式 y = a(x − h)² + k 的顶点为 (h, k)，对称轴为 x = h；本题 h = 1，k = 3。",
              "pitfall": "把括号里的 −1 直接当成顶点横坐标 −1，忽略「x 减 h」的符号。"},
             {"stem": "二次函数 y = −x² + 4x − 1 的开口方向是______，对称轴是______。",
              "answer": "向下；直线 x = 2",
              "analysis": "a = −1 < 0 开口向下；对称轴 x = −b/(2a) = −4/(2 × (−1)) = 2。",
              "pitfall": "算 −b/(2a) 时把 a 的负号丢掉，得到 x = −2。"},
             {"stem": "已知抛物线 y = x² − 2x − 3，它与 x 轴交点的坐标是______。",
              "answer": "(−1, 0) 和 (3, 0)",
              "analysis": "令 y = 0 得 x² − 2x − 3 = 0，因式分解 (x + 1)(x − 3) = 0，所以 x = −1 或 3。",
              "pitfall": "把交点写成 (−1, 3)，把两个横坐标当成了一个点。"},
         ]},
        {"name": "B 能力提升 ★★☆", "goal": "图象与系数互推、平移、最值", "space": 3,
         "items": [
             {"stem": "把抛物线 y = x² 先向右平移 2 个单位，再向下平移 3 个单位，所得抛物线的解析式是______。",
              "answer": "y = (x − 2)² − 3",
              "analysis": "左右平移改变 h 且「左加右减」，上下平移改变 k 且「上加下减」；右移 2 得 y = (x − 2)²，下移 3 得 y = (x − 2)² − 3。",
              "pitfall": "右移时写成 (x + 2)²，方向记反。"},
             {"stem": "二次函数 y = x² − 4x + 5 的最小值是______，此时 x = ______。",
              "answer": "1；x = 2",
              "analysis": "配方得 y = (x − 2)² + 1，开口向上，故 x = 2 时取最小值 1。",
              "pitfall": "直接把常数项 5 当成最小值，没有配方。"},
             {"stem": "若二次函数 y = ax² + bx + c 的图象经过点 (1, 0)、(3, 0)、(0, 3)，求它的解析式。",
              "answer": "y = x² − 4x + 3",
              "analysis": "与 x 轴交于 1、3，设 y = a(x − 1)(x − 3)；代入 (0, 3) 得 3 = 3a，a = 1，展开即得。",
              "pitfall": "设成 y = a(x + 1)(x + 3)，把交点坐标的符号代反。"},
         ]},
        {"name": "C 拓展挑战 ★★★", "goal": "图象与方程、不等式的综合", "space": 5,
         "items": [
             {"stem": "已知抛物线 y = x² − 2x − 3。\n(1) 当 x 取何值时，y < 0？\n(2) 若直线 y = x + m 与抛物线有两个交点，求 m 的取值范围。",
              "answer": "(1) −1 < x < 3；(2) m > −21/4",
              "analysis": "(1) 由 (x + 1)(x − 3) < 0 得 −1 < x < 3。\n(2) 联立得 x² − 3x − 3 − m = 0，Δ = 9 + 4(3 + m) = 21 + 4m > 0，解得 m > −21/4。",
              "pitfall": "第 (2) 问只写 Δ > 0 就结束，忘记把 m 解出来；或把 Δ 展开时漏掉常数项。"},
             {"stem": "某商品每件成本 40 元，售价 60 元时每周卖 300 件；售价每降 1 元，每周多卖 20 件。设售价降 x 元。\n(1) 写出每周利润 w 与 x 的函数关系；\n(2) 售价定为多少时利润最大？最大利润是多少？",
              "answer": "(1) w = −20x² + 100x + 6000（0 ≤ x ≤ 20）；(2) 售价 57.5 元，最大利润 6125 元",
              "analysis": "单件利润 (20 − x) 元，销量 (300 + 20x) 件，w = (20 − x)(300 + 20x) = −20x² + 100x + 6000；配方得 w = −20(x − 2.5)² + 6125，x = 2.5 时最大。",
              "pitfall": "把「降 x 元」写成售价 (60 + x) 元，方向反了；或忘记写 x 的取值范围。"},
         ]},
    ],
    "footer": "做完对照答案，错题在题号前打★，第二天只重做★题。",
}

PRACTICE_SPEC_CIRCLE = {
    "title": "圆 · 定向补弱练习",
    "subtitle": "九年级数学｜配合第一次月考诊断｜垂径 → 圆周角 → 切线",
    "topic": "圆",
    "minutes": 30,
    "notes": ["几何题先画图，把已知条件标在图上再动笔。",
              "证明题每一步都要写依据，只写结论不给分。"],
    "sections": [
        {"name": "A 基础巩固 ★☆☆", "goal": "直接套垂径定理、圆周角定理、弧长公式", "space": 2,
         "items": [
             {"stem": "⊙O 的半径是 5，弦 AB = 8，则圆心 O 到弦 AB 的距离是______。",
              "answer": "3",
              "analysis": "作 OC ⊥ AB 于 C，由垂径定理 AC = 4；在 Rt△OAC 中 OC = √(5² − 4²) = 3。",
              "pitfall": "把弦长 8 直接当斜边，算出 √(64−25)；忘记先取一半。"},
             {"stem": "AB 是 ⊙O 的直径，点 C 在圆上，∠CAB = 35°，则 ∠ABC = ______。",
              "answer": "55°",
              "analysis": "直径所对的圆周角 ∠ACB = 90°，所以 ∠ABC = 90° − 35° = 55°。",
              "pitfall": "把 ∠CAB 当成圆心角，用 2 倍关系去算。"},
             {"stem": "半径为 3 的圆中，圆心角为 120° 的弧长是______。",
              "answer": "2π",
              "analysis": "弧长 l = nπr/180 = 120 × π × 3 ÷ 180 = 2π。",
              "pitfall": "套成扇形面积公式 nπr²/360。"},
         ]},
        {"name": "B 能力提升 ★★☆", "goal": "圆内接四边形、切线、圆锥侧面展开", "space": 3,
         "items": [
             {"stem": "圆内接四边形 ABCD 中，∠A = 105°，则 ∠C = ______。",
              "answer": "75°",
              "analysis": "圆内接四边形对角互补，∠A + ∠C = 180°，故 ∠C = 75°。",
              "pitfall": "记成邻角互补，用 180° − 105° 去解释同旁内角。"},
             {"stem": "PA 切 ⊙O 于点 A，OP = 5，⊙O 的半径为 3，则 PA = ______。",
              "answer": "4",
              "analysis": "切线垂直于过切点的半径，∠OAP = 90°，PA = √(OP² − OA²) = √(25 − 9) = 4。",
              "pitfall": "把 OP 当成直角边，算出 √(25 − 9) 后方向写反。"},
             {"stem": "圆锥的底面半径为 3，母线长为 5，则它的侧面积是______。",
              "answer": "15π",
              "analysis": "圆锥侧面积 = πrl = π × 3 × 5 = 15π（母线是展开扇形的半径）。",
              "pitfall": "用底面积 πr² = 9π；或把母线当成高。"},
         ]},
        {"name": "C 拓展挑战 ★★★", "goal": "切线 + 特殊角、平行弦的分类讨论", "space": 5,
         "items": [
             {"stem": "AB 是 ⊙O 的直径，半径为 2，点 C 在圆上，∠ABC = 30°。过点 C 作 ⊙O 的切线，交 AB 的延长线于点 D。求 CD 的长。",
              "answer": "2√3",
              "analysis": "连 OC。∠AOC = 2∠ABC = 60°，故 ∠COB = 120°，∠COD = 60°；切线得 ∠OCD = 90°，在 Rt△OCD 中 CD = OC·tan60° = 2√3。",
              "pitfall": "不连半径 OC 就找不到直角；把 ∠COD 当成 120° 直接算。"},
             {"stem": "⊙O 的半径为 5，弦 AB ∥ CD，AB = 8，CD = 6，求 AB 与 CD 之间的距离。",
              "answer": "1 或 7",
              "analysis": "圆心到 AB 的距离为 3，到 CD 的距离为 4；两弦在圆心同侧时距离 4 − 3 = 1，在异侧时 4 + 3 = 7。",
              "pitfall": "只画一种位置就写答案，漏掉分类讨论。"},
         ]},
    ],
    "footer": "两解的题必须画两张图，图上标清圆心在哪一侧。",
}

PRACTICE_SPEC_COMPOSITE = {
    "title": "二次函数与几何综合 · 定向补弱练习",
    "subtitle": "九年级数学｜配合第一次月考诊断｜交点 → 面积 → 存在性",
    "topic": "二次函数与几何综合",
    "minutes": 35,
    "notes": ["先求点坐标，再算长度，最后列方程——顺序不要乱。",
              "存在性问题先写「假设存在」，算出结果后必须回头检验。"],
    "sections": [
        {"name": "A 基础巩固 ★☆☆", "goal": "求交点、顶点、对称轴", "space": 2,
         "items": [
             {"stem": "抛物线 y = x² − 2x − 3 与 x 轴交点的坐标是______。",
              "answer": "(−1, 0) 和 (3, 0)",
              "analysis": "令 y = 0，x² − 2x − 3 = (x + 1)(x − 3) = 0，得 x = −1 或 3。",
              "pitfall": "把两个横坐标写成一个点 (−1, 3)。"},
             {"stem": "抛物线 y = x² − 2x − 3 的顶点坐标是______。",
              "answer": "(1, −4)",
              "analysis": "配方得 y = (x − 1)² − 4，顶点为 (1, −4)。",
              "pitfall": "直接取 (−1, −3) 之类的系数当顶点。"},
             {"stem": "抛物线 y = x² − 2x − 3 的对称轴是______。",
              "answer": "直线 x = 1",
              "analysis": "对称轴 x = −b/(2a) = 2/2 = 1，也可由顶点式直接读。",
              "pitfall": "写成 y = 1 或 x = −1。"},
         ]},
        {"name": "B 能力提升 ★★☆", "goal": "面积、动点、直线与抛物线交点", "space": 3,
         "items": [
             {"stem": "抛物线 y = x² − 2x − 3 与 x 轴交于 A、B 两点（A 在左），与 y 轴交于点 C。求 △ABC 的面积。",
              "answer": "6",
              "analysis": "A(−1,0)、B(3,0)、C(0,−3)；AB = 4，C 到 x 轴距离 3，S = ½ × 4 × 3 = 6。",
              "pitfall": "把 C 的纵坐标 −3 当负面积，或忘记乘 ½。"},
             {"stem": "抛物线 y = x² − 2x − 3 上有一点 P，使 S△PAB = 8（A(−1,0)、B(3,0)）。求点 P 的坐标。",
              "answer": "P(1, −4) 或 (1 + 2√2, 4) 或 (1 − 2√2, 4)",
              "analysis": "AB = 4，由 ½ × 4 × |y| = 8 得 |y| = 4。y = 4 时 x² − 2x − 7 = 0，x = 1 ± 2√2；y = −4 时 x = 1。",
              "pitfall": "只解 y = 4 一种，漏掉 P 在 x 轴下方的情况。"},
             {"stem": "直线 y = x − 3 与抛物线 y = x² − 2x − 3 的交点坐标是______。",
              "answer": "(0, −3) 和 (3, 0)",
              "analysis": "联立得 x² − 2x − 3 = x − 3，即 x² − 3x = 0，x = 0 或 3，代回求 y。",
              "pitfall": "联立后两边同除 x，丢掉 x = 0 这个解。"},
         ]},
        {"name": "C 拓展挑战 ★★★", "goal": "存在性判断、周长最小", "space": 5,
         "items": [
             {"stem": "抛物线 y = x² − 2x − 3 上是否存在点 P，使 △PAB 是以 AB 为底边的等腰三角形（A(−1,0)、B(3,0)）？若存在，求出 P 的坐标。",
              "answer": "存在，P(1, −4)",
              "analysis": "以 AB 为底则 PA = PB，P 在 AB 的垂直平分线 x = 1 上；代入抛物线得 y = −4，故 P(1, −4)。",
              "pitfall": "只写「存在」不给点，或把垂直平分线写成 y = 1。"},
             {"stem": "抛物线 y = x² − 2x − 3 与 y 轴交于 C(0, −3)，与 x 轴正半轴交于 B(3, 0)。在对称轴上找一点 M，使 MB + MC 最小，求点 M 的坐标。",
              "answer": "M(1, −2)",
              "analysis": "B(3, 0) 与 C(0, −3) 分别在对称轴 x = 1 的两侧，线段 BC 与对称轴的交点即为所求。直线 BC：y = x − 3，令 x = 1 得 y = −2，故 M(1, −2)。（两点在同侧时才需要先作对称点。）",
              "pitfall": "不管两点在不在同侧就去作对称点，算出轴外的点 (1, −6)。"},
         ]},
    ],
    "footer": "存在性题做完必须把点代回原抛物线检验。",
}


def run(args, cwd=None):
    r = subprocess.run([PY] + args, capture_output=True, text=True,
                       encoding="utf-8", errors="replace", cwd=cwd)
    if r.returncode != 0:
        print(r.stdout[-3000:])
        print(r.stderr[-3000:])
        raise SystemExit(f"命令失败：{' '.join(args)}")
    return r.stdout


def check(desc, cond, detail=""):
    print(f"   {'✅' if cond else '✗'} {desc}" + (f"（{detail}）" if detail else ""))
    if not cond:
        raise SystemExit(f"校验失败：{desc}")


def single_class_flow(out):
    print("【班级】九年级1班 单班诊断链路")
    rows, items, full = gen_students("九年级", 101)
    rows = [r for r in rows if r["class"] == "九年级1班"]
    x = os.path.join(out, "data", "九年级1班-月考.xlsx")
    write_xlsx(x, rows, items)
    sj = os.path.join(out, "data", "scores-九1.json")
    run([os.path.join(HERE, "load_scores.py"), "--input", x, "--all-sheets",
         "--exam", "2026秋九年级第一次月考", "--date", "2026-10-09", "--out", sj])

    paper = os.path.join(out, "data", "paper-九年级.json")
    write_paper(paper, "九年级", items, full)
    diag = os.path.join(out, "diagnosis.json")
    cal_out = run([os.path.join(HERE, "calibrate.py"), "--scores", sj, "--paper", paper])
    check("数据校准通过", "可以继续诊断" in cal_out)

    run([os.path.join(HERE, "diagnose.py"), "--scores", sj, "--paper", paper, "--out", diag])

    with open(diag, "r", encoding="utf-8") as f:
        d = json.load(f)
    check("学生数 = 48", len(d["students"]) == 48, len(d["students"]))
    check("分段人数合计 = 参考人数", sum(d["class_stats"]["bands"].values()) == d["class_stats"]["present"])

    spec = os.path.join(out, "data", "practice-spec.json")
    with open(spec, "w", encoding="utf-8") as f:
        json.dump(PRACTICE_SPEC, f, ensure_ascii=False, indent=2)
    pf = os.path.join(out, "practice", "练习-二次函数.docx")
    run([os.path.join(HERE, "build_practice.py"), "--spec", spec, "--out", pf])

    # 按诊断的 practice_plan 分组出练习：一个薄弱点一份，学生共用
    specs = {"二次函数": PRACTICE_SPEC, "圆": PRACTICE_SPEC_CIRCLE,
             "二次函数与几何综合": PRACTICE_SPEC_COMPOSITE}
    groups, banks = [], []
    for plan in d.get("practice_plan", [])[:4]:
        topic = plan["topic"]
        if topic not in specs:
            continue
        sp = json.loads(json.dumps(specs[topic], ensure_ascii=False))
        sp["title"] = f"{topic} · 定向补弱练习"
        sp["for_students"] = [s["name"] for s in plan["students"]]
        spath = os.path.join(out, "data", f"practice-{topic}.json")
        with open(spath, "w", encoding="utf-8") as f:
            json.dump(sp, f, ensure_ascii=False, indent=2)
        banks.append(spath)
        fpath = os.path.join(out, "practice", f"练习-{topic}.docx")
        run([os.path.join(HERE, "build_practice.py"), "--spec", spath, "--out", fpath])
        groups.append({"topic": topic, "file": fpath,
                       "items": sum(len(sec["items"]) for sec in sp["sections"]),
                       "students": [{"name": s["name"]} for s in plan["students"]]})
    mf = os.path.join(out, "practice", "manifest.json")
    with open(mf, "w", encoding="utf-8") as f:
        json.dump({"groups": groups}, f, ensure_ascii=False, indent=2)
    check("练习分组", len(groups) >= 2, f"{len(groups)} 组")

    # 每人一份个人练习（写名字），并把卷面内嵌进 Excel
    indiv_mf = os.path.join(out, "practice", "manifest-individual.json")
    specs_out = os.path.join(out, "practice", "specs.json")
    run([os.path.join(HERE, "build_student_practice.py"), "--diag", diag, "--banks"] + banks +
        ["--out-dir", os.path.join(out, "practice", "个人练习"),
         "--manifest", indiv_mf, "--specs-out", specs_out, "--class-name", "九年级1班"])
    with open(indiv_mf, encoding="utf-8") as f:
        n_indiv = len(json.load(f).get("groups", []))
    check("个人练习逐人一份", n_indiv == len(d["students"]), f"{n_indiv} 份")

    docx_out = os.path.join(out, "数学成绩诊断报告.docx")
    xlsx_out = os.path.join(out, "数学成绩诊断数据.xlsx")
    run([os.path.join(HERE, "build_report.py"), "--diag", diag,
         "--out-docx", docx_out, "--out-xlsx", xlsx_out, "--practice-manifest", indiv_mf,
         "--class-paper", pf, "--student-specs", specs_out])
    check("单班 Word 报告", os.path.getsize(docx_out) > 20 * 1024, f"{os.path.getsize(docx_out) // 1024} KB")
    check("单班 Excel", os.path.getsize(xlsx_out) > 10 * 1024, f"{os.path.getsize(xlsx_out) // 1024} KB")

    from openpyxl import load_workbook
    wb = load_workbook(xlsx_out)
    check("Excel 内嵌个人练习表", "个人练习" in wb.sheetnames, wb.sheetnames)
    check("Excel 练习清单表", "练习清单" in wb.sheetnames)
    return docx_out, xlsx_out, pf


def main(argv=None):
    ap = argparse.ArgumentParser(description="技能自测 / 样例生成（只跑班级链路）")
    ap.add_argument("--out", default="数学成绩分析示例")
    a = ap.parse_args(argv)
    out = os.path.abspath(a.out)
    for sub in ("data", "practice"):
        os.makedirs(os.path.join(out, sub), exist_ok=True)

    docx_out, xlsx_out, pf = single_class_flow(out)

    print("\n全部通过。")
    for m in (docx_out, xlsx_out, pf):
        print(f"   {m}（{os.path.getsize(m) // 1024} KB）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
