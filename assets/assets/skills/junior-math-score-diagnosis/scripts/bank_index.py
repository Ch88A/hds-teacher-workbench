#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""错题库总索引：把各班级/各考试的错题库汇总成一份，供组卷与练习脚本查询。

    python bank_index.py build            # 重建 错题库/总索引.json + 总索引.md
    python bank_index.py query --class 九年级6班 --topic 二次函数 --max-rate 0.7
    python bank_index.py log --bank "2026九（6）" --note "第一次月考后建库"

每次建库都会往 错题库/build-log.jsonl 记一行，方便回溯「每次错题记录」。
"""
from __future__ import annotations

import argparse
import glob
import io
import json
import os
import sys
from datetime import datetime

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

BANK_ROOT = os.environ.get("DSH_BANK_ROOT") or os.path.join(os.getcwd(), "错题库")
TOTAL = os.path.join(BANK_ROOT, "总索引.json")
TOTAL_MD = os.path.join(BANK_ROOT, "总索引.md")
LOGFILE = os.path.join(BANK_ROOT, "build-log.jsonl")


def _banks():
    """返回 (展示名, 目录)：支持 错题库/<考试>/ 与 错题库/<班级>/<考试>/ 两层。"""
    out = []
    LEGACY = ("班级错题库", "七年级错题库", "八年级错题库", "九年级错题库", "答案")
    for d in sorted(os.listdir(BANK_ROOT)):
        if d.startswith("_") or "旧版" in d or d in LEGACY:
            continue
        top = os.path.join(BANK_ROOT, d)
        if not os.path.isdir(top):
            continue
        if os.path.isfile(os.path.join(top, "index.json")):
            out.append((d, top))
            continue
        for e in sorted(os.listdir(top)):
            sub = os.path.join(top, e)
            if e.startswith("_") or "旧版" in e:
                continue
            if os.path.isdir(sub) and os.path.isfile(os.path.join(sub, "index.json")):
                out.append((f"{d}/{e}", sub))
    return out


def build():
    banks, items = [], []
    for d, root in _banks():
        idx_p = os.path.join(root, "index.json")
        if not os.path.isfile(idx_p):
            continue
        try:
            idx = json.load(io.open(idx_p, encoding="utf-8"))
        except Exception:
            continue
        qdir = os.path.join(root, "题目")
        meta = {"bank": d, "exam": idx.get("exam") or d, "class": idx.get("class") or "",
                "date": idx.get("date") or "", "threshold": idx.get("threshold"),
                "count": len(idx.get("items") or []), "path": root}
        banks.append(meta)
        for it in idx.get("items") or []:
            no = str(it.get("no"))
            jp = os.path.join(qdir, f"第{no}题.json")
            pp = os.path.join(qdir, f"第{no}题.png")
            card = {}
            if os.path.isfile(jp):
                try:
                    card = json.load(io.open(jp, encoding="utf-8"))
                except Exception:
                    card = {}
            items.append({"bank": d, "exam": meta["exam"], "class": meta["class"],
                          "no": no, "topic": it.get("topic") or card.get("topic") or "",
                          "type": it.get("type") or card.get("type") or "",
                          "full": it.get("full"), "rate": card.get("class_rate"),
                          "lost": it.get("lost_students"), "json": jp if os.path.isfile(jp) else "",
                          "png": pp if os.path.isfile(pp) else ""})
    data = {"generated": datetime.now().strftime("%Y-%m-%d %H:%M"), "banks": banks, "items": items}
    io.open(TOTAL, "w", encoding="utf-8").write(json.dumps(data, ensure_ascii=False, indent=2))

    lines = ["# 错题库总索引", "",
             f"- 生成：{data['generated']}　库：{len(banks)} 个　题卡：{len(items)} 张", "",
             "| 错题库 | 考试 | 班级 | 阈值 | 题数 |", "|---|---|---|---|---|"]
    for b in banks:
        lines.append(f"| {b['bank']} | {b['exam']} | {b['class']} | "
                     f"{(b['threshold'] or 0):.0%} | {b['count']} |")
    lines += ["", "| 题号 | 考点 | 题型 | 分值 | 得分率 | 所属库 |", "|---|---|---|---|---|---|"]
    for it in items:
        r = f"{(it['rate'] or 0) * 100:.0f}%" if it["rate"] is not None else "—"
        lines.append(f"| {it['no']} | {it['topic']} | {it['type']} | {it['full'] or ''} | {r} | {it['bank']} |")
    io.open(TOTAL_MD, "w", encoding="utf-8").write("\n".join(lines) + "\n")
    return data


def load():
    if not os.path.isfile(TOTAL):
        return build()
    return json.load(io.open(TOTAL, encoding="utf-8"))


def query(cls="", topic="", max_rate=None, typ=""):
    d = load()
    rows = d["items"]
    if cls:
        rows = [r for r in rows if cls in (r["class"] or "") or cls in (r["bank"] or "")]
    if topic:
        rows = [r for r in rows if topic in (r["topic"] or "")]
    if typ:
        rows = [r for r in rows if typ == (r["type"] or "")]
    if max_rate is not None:
        rows = [r for r in rows if r["rate"] is not None and r["rate"] <= max_rate]
    rows.sort(key=lambda r: (r["rate"] if r["rate"] is not None else 1))
    return rows


def main(argv=None):
    ap = argparse.ArgumentParser(description="错题库总索引")
    ap.add_argument("cmd", choices=["build", "query", "log"])
    ap.add_argument("--class", dest="cls", default="")
    ap.add_argument("--topic", default="")
    ap.add_argument("--type", default="", choices=["", "选择", "填空", "解答"])
    ap.add_argument("--max-rate", type=float)
    ap.add_argument("--bank", default="")
    ap.add_argument("--note", default="")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)

    if a.cmd == "build":
        d = build()
        print(f"✅ 总索引：{len(d['banks'])} 个库，{len(d['items'])} 张题卡 -> {TOTAL}")
        return 0
    if a.cmd == "log":
        rec = {"time": datetime.now().strftime("%Y-%m-%d %H:%M"),
               "bank": a.bank, "note": a.note}
        with io.open(LOGFILE, "a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
        print("已记录", rec)
        return 0

    rows = query(a.cls, a.topic, a.max_rate, a.type)
    if a.json:
        print(json.dumps(rows, ensure_ascii=False, indent=2))
        return 0
    print(f"命中 {len(rows)} 张题卡")
    for r in rows[:30]:
        rate = f"{(r['rate'] or 0) * 100:.0f}%" if r["rate"] is not None else "—"
        print(f"  {r['class'] or r['bank']} 第{r['no']}题 [{r['type']}] {r['topic']} {rate}  {r['png']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
