#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""技能自检与沉淀：把 evolution-log 变成「待升级清单 + 经验手册」。

每次任务收尾跑一次；它只读日志，不改脚本，改不改由你判断。

用法：
    python evolve.py --review              # 打印统计 + 重复问题 + 自检清单
    python evolve.py --write-playbook      # 生成 references/playbook.md
    python evolve.py --json                # 机器可读
"""
from __future__ import annotations

import argparse
import difflib
import json
import os
import re
import sys
from collections import Counter

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
LOG = os.path.join(ROOT, "references", "evolution-log.md")
PLAYBOOK = os.path.join(ROOT, "references", "playbook.md")
VERSION = os.path.join(ROOT, "VERSION")

HEAD = re.compile(
    r"^#{2,3}\s*(?P<date>\d{4}-\d{2}-\d{2})\s*[·\-]\s*(?P<ver>v?[\d.]+)?\s*[·\-]\s*"
    r"(?P<kind>新增|修正|发现|验证|话术)\s*[·\-]\s*(?P<title>.+?)\s*$")
BULLET = re.compile(r"^\s*[-*]\s*(?P<text>.+?)\s*$")


def parse(path=LOG):
    if not os.path.exists(path):
        return []
    entries, cur = [], None
    for line in open(path, encoding="utf-8-sig"):
        m = HEAD.match(line.strip())
        if m:
            cur = {"date": m.group("date"), "version": (m.group("ver") or "").lstrip("v"),
                   "kind": m.group("kind"), "title": m.group("title").strip(), "notes": []}
            entries.append(cur)
            continue
        if cur:
            b = BULLET.match(line)
            if b:
                cur["notes"].append(b.group("text"))
            elif line.strip().startswith("<!--"):
                cur = None
    return entries


PCT = re.compile(r"≤\s*(\d{2})\s*%")


def clusters_of(entries, cut=0.62):
    """按标题相似度聚簇，只留 ≥2 条的组。"""
    clusters = []
    for e in entries:
        placed = False
        for c in clusters:
            if difflib.SequenceMatcher(None, e["title"], c["title"]).ratio() >= cut:
                c["items"].append(e)
                placed = True
                break
        if not placed:
            clusters.append({"title": e["title"], "items": [e]})
    return [c for c in clusters if len(c["items"]) >= 2]


def iterations(clusters):
    """同一条口径连续调阈值（55%→60%→65%）：是迭代，不是同题复发。"""
    return [c for c in clusters
            if len({m for e in c["items"] for m in PCT.findall(e["title"])}) >= 2]


def repeats(entries, cut=0.62):
    """真正需要升级的重复问题：去掉「口径迭代」那一类。"""
    cl = clusters_of(entries, cut)
    it = {id(c) for c in iterations(cl)}
    return [c for c in cl if id(c) not in it]


def review(entries):
    kinds = Counter(e["kind"] for e in entries)
    versions = [e["version"] for e in entries if e["version"]]
    ver = "?"
    if os.path.exists(VERSION):
        with open(VERSION, encoding="utf-8-sig") as f:   # 跳过可能的 BOM，避免 GBK 环境解码崩
            ver = f.read().strip()
    print(f"日志 {len(entries)} 条｜当前版本 {ver}")
    print("类型分布：" + "，".join(f"{k} {v}" for k, v in kinds.most_common()))
    if versions:
        print("版本线：" + " → ".join(dict.fromkeys(versions)))
    # 能力盘点：防止“优化”把已有能力删掉
    required = ["scripts/load_scores.py", "scripts/diagnose.py", "scripts/build_report.py",
                "scripts/build_grade_report.py", "scripts/exam_quality.py", "scripts/color_bands.py",
                "references/formal-analysis.md", "references/knowledge-map.md"]
    missing = [f for f in required if not os.path.exists(os.path.join(ROOT, f))]
    if missing:
        print("⚠ 能力盘点缺件：" + "、".join(missing) + "（被删或未建，确认是有意为之）")
    else:
        print("✅ 能力盘点完整（单班 + 多年级 + 试卷质量 + 参考资料）")
    print()
    for c in iterations(clusters_of(entries)):
        vs = "、".join(e["version"] or e["date"] for e in c["items"])
        print(f"· 口径迭代（同一口径连续调阈值，非同题复发）：{c['title']}（{len(c['items'])} 次：{vs}）")
    rep = repeats(entries)
    if rep:
        print(f"⚠ 重复出现的问题（{len(rep)} 组，按规则应升级而不是只记日志）：")
        for c in rep:
            vs = "、".join(e["version"] or e["date"] for e in c["items"])
            print(f"  · {c['title']}（{len(c['items'])} 次：{vs}）")
    else:
        print("✅ 没有重复出现的问题")
    print()
    print("收尾自检清单：")
    for q in [
        "① 用户的纠正/新格式，是否已经改到 scripts 或 references，而不是只记日志？",
        "② 改完跑过 scripts/self_test.py 吗（单班 + 多年级两条链路）？",
        "③ 新参数/新脚本是否写进 SKILL.md 的脚本速查表？",
        "④ 口径有变化时，references 里的公式/阈值是否同步？",
        "⑤ 版本号按 0.x.y 升了吗（话术 .y，规则/脚本 .x）？",
    ]:
        print("  " + q)
    return {"kinds": dict(kinds), "repeats": [{"title": c["title"], "n": len(c["items"])} for c in rep]}


def write_playbook(entries):
    lines = ["# 经验手册（由 evolve.py 生成，勿手改）",
             "",
             f"来源：`references/evolution-log.md`，共 {len(entries)} 条。",
             "用途：新任务开始前扫一眼，避免重复踩坑；同类问题出现两次即升级为规则。",
             ""]
    by_kind = {}
    for e in entries:
        by_kind.setdefault(e["kind"], []).append(e)
    for kind in ("修正", "新增", "发现", "验证", "话术"):
        rows = by_kind.get(kind) or []
        if not rows:
            continue
        lines += [f"## {kind}（{len(rows)} 条）", ""]
        for e in rows[-12:]:
            ver = f"v{e['version']}" if e["version"] else e["date"]
            lines.append(f"- **{e['title']}**（{ver}，{e['date']}）")
            for n in e["notes"][:3]:
                lines.append(f"  - {n}")
        lines.append("")
    rep = repeats(entries)
    if rep:
        lines += ["## 待升级（重复出现 ≥2 次）", ""]
        for c in rep:
            lines.append(f"- {c['title']}：出现 {len(c['items'])} 次，应固化成规则或脚本校验")
        lines.append("")
    os.makedirs(os.path.dirname(PLAYBOOK), exist_ok=True)
    open(PLAYBOOK, "w", encoding="utf-8").write("\n".join(lines))
    print(f"✅ 已生成 {PLAYBOOK}（{len(lines)} 行）")
    return PLAYBOOK


def main(argv=None):
    ap = argparse.ArgumentParser(description="技能自检与经验沉淀")
    ap.add_argument("--review", action="store_true")
    ap.add_argument("--write-playbook", action="store_true")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)
    entries = parse()
    out = review(entries)
    if a.write_playbook:
        write_playbook(entries)
    if a.json:
        print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
