#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""按学生逐个生成「个人补弱练习」，卷首写姓名、成绩与薄弱点。

与 build_practice.py 的区别：
    build_practice.py     一份 spec -> 一份卷（班级共用）
    build_student_practice.py  诊断结果 + 若干题库 -> 每人一份，按分数段选题

选题规则（同一题库，不同人拿到的题不一样）：
    基础（<90）    A 层 3 题 + B 层 1 题
    提升（90–109） A 层 2 + B 层 2 + C 层 1
    中上（110–129）A 层 1 + B 层 2 + C 层 2
    拔高（≥130）   B 层 2 + C 层 2（不重复做基础题）
第一薄弱点取满额，第二薄弱点补 2 题，总数控制在 6–8 题。

用法：
    python build_student_practice.py --diag diagnosis.json \
        --banks data/practice-二次函数与几何综合.json data/practice-填空综合.json ... \
        --out-dir practice/individual --manifest practice/manifest.json
"""
from __future__ import annotations

import argparse
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_practice as bp  # noqa: E402

TIERS = [
    ("基础", 90.0, {"A": 3, "B": 1, "C": 0}),
    ("提升", 110.0, {"A": 2, "B": 2, "C": 1}),
    ("中上", 130.0, {"A": 1, "B": 2, "C": 2}),
    ("拔高", 1e9, {"A": 0, "B": 2, "C": 2}),
]
SECOND_QUOTA = {"A": 1, "B": 1, "C": 0}


def tier_of(score, full=150.0):
    s = float(score) * 150.0 / float(full or 150.0)
    for name, hi, quota in TIERS:
        if s < hi:
            return name, quota
    return TIERS[-1][0], TIERS[-1][2]


def section_letter(name: str) -> str:
    for ch in ("A", "B", "C"):
        if name.strip().upper().startswith(ch):
            return ch
    return "A"


def pick(bank, quota, skip_ids=None):
    """按 A/B/C 配额从题库里选题；bank 为 spec 结构（sections）。"""
    skip_ids = set(skip_ids or [])
    chosen = []
    for sec in bank.get("sections", []):
        letter = section_letter(sec.get("name", ""))
        want = quota.get(letter, 0)
        if not want:
            continue
        for it in sec.get("items", []):
            key = (sec.get("name"), it.get("stem", "")[:40])
            if key in skip_ids:
                continue
            chosen.append({"section": sec.get("name", ""), "letter": letter, "item": it, "key": key})
            if len([c for c in chosen if c["letter"] == letter]) >= want:
                break
    return chosen


def infer_type(it):
    if it.get("options"):
        return "选择"
    stem = str(it.get("stem") or "")
    if "____" in stem or "＿＿" in stem or "___" in stem:
        return "填空"
    return "解答"


def _bank_items(bank, typ=None):
    out = []
    for sec in bank.get("sections") or []:
        letter = section_letter(sec.get("name", ""))
        for it in sec.get("items") or []:
            if typ and infer_type(it) != typ:
                continue
            out.append({"section": sec.get("name", ""), "letter": letter, "item": it})
    return out


def _rank(letter, target):
    order = {"A": 0, "B": 1, "C": 2}
    return abs(order.get(letter, 0) - order.get(target, 0))


def build_spec(student, banks, class_name, class_avg, top_topic, source_note="",
               exam_name="", cards=None, variants=None, originals=None):
    full = 150.0
    tier, quota = tier_of(student.get("total") or 0, full)
    cards = cards or {}
    variants = variants or {}
    originals = originals or {}

    lost = [l for l in (student.get("lost_items") or []) if float(l.get("lost") or 0) > 0]
    lost.sort(key=lambda x: -float(x["lost"]))
    # 取全部失分题（不限前5题）

    final = []      # (lost_item, practice_item)
    for L in lost:
        typ = L.get("type") or ""
        no = str(L["no"])
        orig = originals.get(no)
        card = cards.get(no)
        if orig:
            final.append((L, {"stem": "【原题】" + str(orig.get("stem") or ""),
                              "options": orig.get("options") or [],
                              "answer": orig.get("answer") or "见答案卷",
                              "analysis": orig.get("analysis") or "",
                              "figure": orig.get("figure") or "", "is_card": True,
                              "full": float(L.get("full") or 0)}))
        elif card and card.get("png") and os.path.exists(card["png"]):
            final.append((L, {"stem": f"【原题】第 {no} 题（原卷题图）",
                              "answer": card.get("answer") or "见答案卷",
                              "analysis": card.get("analysis") or "",
                              "figure": card["png"], "is_card": True,
                              "full": float(L.get("full") or 0)}))

        nos = [no]
        if "-" in no:
            a, b = no.split("-")
            nos = [str(x) for x in range(int(a), int(b) + 1)]
        vs = []
        for n in nos:
            vs += variants.get(n) or []
        for v in (vs[:2] if len(nos) > 1 else vs[:1]):
            final.append((L, {"stem": "【变式】" + str(v.get("stem") or ""),
                              "options": v.get("options") or [],
                              "answer": v.get("answer") or "见解析",
                              "analysis": v.get("analysis") or "",
                              "figure": v.get("figure") or "",
                              "full": float(v.get("full") or (L.get("full") or 0))}))

        if not any(x[0] is L for x in final):      # 没有原题也没有变式，退回题库
            bank = banks.get(L.get("topic") or "") or banks.get(top_topic) or {}
            pool = _bank_items(bank, typ) or _bank_items(bank)
            for p in pool[:1]:
                final.append((L, {"stem": "【同类拓展】" + str(p["item"].get("stem") or ""),
                                  "options": p["item"].get("options") or [],
                                  "answer": p["item"].get("answer") or "见解析",
                                  "analysis": p["item"].get("analysis") or "",
                                  "figure": p["item"].get("figure") or "",
                                  "full": float(p["item"].get("full") or L.get("full") or 0)}))

    sections = []
    if final:
        sec = {"name": "一、错题重做 + 同型变式",
               "note": "每题先做【原题】，紧接着做【变式】；同题型、同考点、同难度",
               "space": 0, "items": [it for _L, it in final]}
        sections.append(sec)

    # 对应关系
    pos, lines_map, mapping_out = 1, [], []
    idx = 0
    for L in lost:
        cnt = sum(1 for x in final if x[0] is L)
        if not cnt:
            continue
        labels = [f"一、{pos + i}" for i in range(cnt)]
        pos += cnt
        mapping_out.append({"no": L["no"], "type": L.get("type"), "topic": L.get("topic"),
                            "rate": float(L.get("rate") or 0), "items": labels})
        lines_map.append(f"第{L['no']}题（{L.get('type') or '—'}·{L.get('topic')}"
                         f"，得分率{(float(L.get('rate') or 0)) * 100:.0f}%）→ {'、'.join(labels)}")

    notes = ["先独立做，做完对照答案；错题打★，第二天只重做★题。"]
    if lines_map:
        notes.append("本卷对应关系：" + "；".join(lines_map[:5]))
    if source_note:
        notes.append("题目来源：" + source_note)
    _has_orig = any(str(it.get("stem") or "").startswith("【原题】") for _L, it in final)
    if _has_orig:
        notes.append("每题都是先原题、后变式，两题考法完全一致。")
    else:
        notes.append("该场考试尚未录入原题与变式，本卷先给同考点拓展题；原题重做见错题库。")

    lost_txt = "；".join(f"第{x['no']}题 −{float(x['lost']):g}分" for x in lost[:4]) or "无"
    weak = [w for w in (student.get("weak_topics") or [])][:2]
    weak_txt = "；".join(f"{w['topic']}（得分率 {w['rate'] * 100:.0f}%）" for w in weak) or "—"

    return {
        "title": f"{student['name']} · 数学定向补弱练习",
        "subtitle": f"{class_name}｜{exam_name or '九年级考试'}｜{tier}层",
        "topic": (lost[0].get("topic") if lost else top_topic),
        "for_students": [student["name"]],
        "minutes": 25 if tier == "基础" else (30 if tier in ("提升", "中上") else 35),
        "meta_note": {
            "姓名": student["name"], "班级": class_name,
            "本次得分": f"{student.get('total'):g} 分（班均 {class_avg:g}）",
            "主要失分": lost_txt, "薄弱点": weak_txt,
        },
        "mapping": mapping_out,
        "notes": notes,
        "sections": sections,
        "footer": f"{student['name']}，把★题重做一遍再交给老师。",
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description="按学生生成个人补弱练习")
    ap.add_argument("--diag", required=True)
    ap.add_argument("--banks", nargs="*", default=[], help="题库 spec（含 topic 字段）；可省略（首次使用尚无题库时，直接用原题裁图 + 同构变式）")
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--manifest", help="输出 student -> file 的清单 JSON")
    ap.add_argument("--specs-out", help="把每人的卷面内容另存为 JSON（供 Excel 内嵌阅读）")
    ap.add_argument("--class-name", default="")
    ap.add_argument("--prefix", default="补弱练习")
    ap.add_argument("--a3", action="store_true", help="A3 版式")
    ap.add_argument("--exam-name", default="", help="本次考试名，用于副标题与题号核对")
    ap.add_argument("--originals", default="", help="原题文字版 JSON（题干+图形）")
    ap.add_argument("--variants", default="", help="逐题同构变式 JSON（for_no -> 题）")
    ap.add_argument("--cards-root", default="", help="错题库某场考试目录（含 题目/ 与 index.json）")
    ap.add_argument("--source-note", default="", help="题目来源说明，如 九年级资源库 / 全网经典题")
    a = ap.parse_args(argv)

    with open(a.diag, encoding="utf-8") as f:
        d = json.load(f)
    originals = {}
    if a.originals and os.path.exists(a.originals):
        originals = (json.load(open(a.originals, encoding="utf-8")).get("items") or {})

    variants = {}
    if a.variants and os.path.exists(a.variants):
        _vd = json.load(open(a.variants, encoding="utf-8"))
        variants = _vd.get("items") or {}

    cards = {}
    if a.cards_root:
        import glob as _glob
        for jp in _glob.glob(os.path.join(a.cards_root, "题目", "第*题.json")):
            no = os.path.basename(jp)[1:-len("题.json")]
            cd = json.load(open(jp, encoding="utf-8"))
            png = os.path.join(a.cards_root, "题目", f"第{no}题.png")
            cards[str(no)] = {"png": png if os.path.exists(png) else "",
                              "answer": cd.get("answer", ""),
                              "analysis": cd.get("analysis", ""),
                              "type": cd.get("type", "")}

    banks = {}
    for p in (a.banks or []):
        with open(p, encoding="utf-8-sig") as f:
            spec = json.load(f)
        # 首次使用可能还没有题库；也防止旧调用把 diagnosis.json 当题库传进来。
        if not isinstance(spec, dict) or not spec.get("topic") or not isinstance(spec.get("sections"), list):
            print("⚠ 忽略无效题库文件：" + os.path.basename(p) + "（缺 topic/sections，继续用原题+变式生成）")
            continue
        banks[spec["topic"]] = spec
        for _a in spec.get("aliases") or []:
            banks.setdefault(_a, spec)

    exam = d.get("exam") or {}
    class_name = a.class_name or next((s.get("class") for s in d["students"] if s.get("class")), "")
    class_avg = (d.get("class_stats") or {}).get("avg") or 0
    top_topic = (d.get("topic_stats") or [{}])[0].get("topic") or "二次函数"

    # 硬性要求：每道失分题都必须有【原题】裁图 + 【变式】；缺任何一项就报错停下，绝不静默只出原题
    missing = []
    for s0 in d.get("students") or []:
        if s0.get("absent"): continue
        for L0 in s0.get("lost_items") or []:
            if float(L0.get("lost") or 0) <= 0: continue
            no0 = str(L0.get("no"))
            o0 = originals.get(no0)
            if not o0 or not (o0.get("figure") and os.path.exists(o0.get("figure"))):
                missing.append(s0.get("name", "") + ":第" + no0 + "题缺原题裁图")
            nos0 = [no0]
            if "-" in no0:
                a0, b0 = no0.split("-")[:2]
                nos0 = [str(x) for x in range(int(a0), int(b0) + 1)]
            vs0 = []
            for n0 in nos0:
                vs0 += variants.get(n0) or []
            if not vs0:
                missing.append(s0.get("name", "") + ":第" + no0 + "题缺变式")
    if missing:
        uniq = sorted(set(missing))
        print("✗ 有失分题缺原题或变式，已停止生成：")
        for m0 in uniq[:30]:
            print("   - " + m0)
        print("（请先补全 variants.json / originals.json 后再运行）")
        return 2

    os.makedirs(a.out_dir, exist_ok=True)
    groups, made, specs = [], [], []
    for s in d.get("students") or []:
        if s.get("absent"):
            continue
        spec = build_spec(s, banks, class_name, class_avg, top_topic, a.source_note,
                      a.exam_name, cards, variants, originals)
        errs, _ = bp.validate(spec)
        if errs:
            print(f"✗ {s['name']}：{errs[:2]}")
            continue
        out = os.path.join(a.out_dir, f"{a.prefix}-{s['name']}.docx")
        n = bp.build(spec, out, a3=a.a3)
        made.append(out)
        groups.append({"topic": spec["topic"], "file": out, "items": n,
                       "students": [{"name": s["name"]}]})
        specs.append({"name": s["name"], "class": class_name,
                      "total": s.get("total"), "spec": spec})

    if a.specs_out:
        with open(a.specs_out, "w", encoding="utf-8") as f:
            json.dump(specs, f, ensure_ascii=False, indent=2)

    if a.manifest:
        with open(a.manifest, "w", encoding="utf-8") as f:
            json.dump({"groups": groups}, f, ensure_ascii=False, indent=2)
    missing_bank = sorted({w["topic"] for s in d.get("students") or [] if not s.get("absent")
                           for w in (s.get("weak_topics") or []) if w["topic"] not in banks})
    print(f"✅ 生成 {len(made)} 份个人练习 -> {a.out_dir}")
    if missing_bank and banks:
        print(f"⚠ 这些薄弱点没有对应题库，已回退到班级第一薄弱点：{missing_bank}")
    elif not banks:
        print("ℹ 本场暂无题库，个人练习只用原题裁图 + 同构变式生成")
    if a.manifest:
        print(f"   清单：{a.manifest}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
