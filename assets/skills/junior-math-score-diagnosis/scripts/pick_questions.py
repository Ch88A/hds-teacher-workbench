#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""为「薄弱点练习」挑题：先查本地（错题库 + 题库 JSON + 九年级资料库），查不到再交给全网搜索。

用法：
    python pick_questions.py --topic 二次函数 --type 选择 --full 4 --count 4
    python pick_questions.py --topic 二次函数 --mode web

退出码：
    0 本地找到（stdout 是 JSON）
    3 本地没有，需要全网搜索
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

LIB_ROOT = os.environ.get("DSH_LIB_ROOT") or os.path.join(os.getcwd(), "题库", "九年级")
ERR_ROOTS = [os.environ.get("DSH_BANK_ROOT") or os.path.join(os.getcwd(), "错题库")]


def load_json(p):
    try:
        return json.load(open(p, encoding="utf-8-sig"))
    except Exception:
        return None


def from_error_bank(topic, typ, full, limit):
    hits = []
    for root in ERR_ROOTS:
        for p in glob.glob(os.path.join(root, "**", "题目", "第*题.json"), recursive=True):
            d = load_json(p)
            if not d or not d.get("stem"):
                continue
            if topic and topic not in (d.get("topic") or ""):
                continue
            if typ and typ != (d.get("type") or ""):
                continue
            if full and abs(float(d.get("full") or 0) - full) > 0.51:
                continue
            hits.append({"source": "错题库", "topic": d.get("topic"), "type": d.get("type"),
                         "full": d.get("full"), "stem": d.get("stem", "")[:80],
                         "image": os.path.join(os.path.dirname(p), f"第{d['no']}题.png"),
                         "answer": d.get("answer", ""), "file": p})
    return hits[:limit]


def from_banks(topic, typ, full, limit):
    hits = []
    paths = glob.glob(os.path.join(LIB_ROOT, "**", "*.json"), recursive=True)
    for p in set(paths):
        if os.path.basename(p) in ("index.json",):
            continue
        d = load_json(p)
        if not isinstance(d, dict) or not d.get("sections"):
            continue
        for sec in d["sections"]:
            for it in sec.get("items") or []:
                stem = str(it.get("stem") or "").strip()
                if not stem:
                    continue
                t = it.get("topic") or d.get("topic") or ""
                if topic and topic not in t:
                    continue
                if typ and it.get("type") and typ != it["type"]:
                    continue
                if full and it.get("full") and abs(float(it["full"]) - full) > 0.51:
                    continue
                hits.append({"source": "题库", "topic": t, "type": it.get("type"),
                             "full": it.get("full"), "stem": stem[:80],
                             "answer": it.get("answer", ""), "file": p})
    return hits[:limit]


def from_library(topic, limit=8):
    idx = load_json(os.path.join(LIB_ROOT, "索引", "index.json"))
    if not idx:
        return []
    keys = [topic] if topic else []
    hits = []
    for r in idx.get("files") or []:
        name = r["name"]
        if keys and not (any(k in name for k in keys) or r["chapter"] == topic):
            continue
        hits.append({"source": "资料库", "file": os.path.join(LIB_ROOT, r["file"]),
                     "chapter": r["chapter"], "kind": r["kind"],
                     "questions": r["questions"], "omml": r["omml"]})
    hits.sort(key=lambda x: (-x["questions"], x["omml"]))
    return hits[:limit]


def main(argv=None):
    ap = argparse.ArgumentParser(description="挑题：本地优先，失败再全网")
    ap.add_argument("--topic", default="")
    ap.add_argument("--type", default="", choices=["", "选择", "填空", "解答"])
    ap.add_argument("--full", type=float)
    ap.add_argument("--count", type=int, default=5)
    ap.add_argument("--mode", choices=["library", "web"], default="library")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)

    if a.mode == "web":
        print(json.dumps({"found": False, "mode": "web", "action": "web_search"}, ensure_ascii=False))
        return 3

    qs = from_error_bank(a.topic, a.type, a.full, a.count)
    qs += from_banks(a.topic, a.type, a.full, a.count)
    files = from_library(a.topic)
    out = {"found": bool(qs), "topic": a.topic, "type": a.type, "full": a.full,
           "questions": qs, "files": files}
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0 if qs else 3


if __name__ == "__main__":
    sys.exit(main())
