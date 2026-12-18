#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""题库检索：按「考点 + 题型 + 分值」找可用题目。

支持两类来源：
    1. local（默认）  本地 JSON 题库：题库 spec（sections[].items[]）或错题库（题目/*.json）
    2. zxxk          学科网适配器——**需要账号授权**，无公开 API；未配置时明确报错，不假装能搜

配置学科网（可选）：%LOCALAPPDATA%\\qitian-panel\\zxxk.json
    {"cookie": "从浏览器复制的登录 Cookie", "ua": "可选"}
没有配置就用 local；也可以把学科网组卷结果人工导出为 JSON，用 --import-dir 入库。

用法：
    python search_bank.py --topic 二次函数 --type 选择 --full 4
    python search_bank.py --topic 根与系数 --bank 错题库 题库 --json
    python search_bank.py --topic 圆 --provider zxxk
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def load_items(path, include_empty=False):
    """从一个 JSON 里抽出题目列表：支持题库 spec 与单题档案。"""
    try:
        d = json.load(open(path, encoding="utf-8-sig"))
    except Exception:
        return []
    if isinstance(d, dict) and d.get("sections"):
        topic = d.get("topic") or ""
        out = []
        for sec in d["sections"]:
            name = str(sec.get("name") or "")
            # 练习类题库用 A/B/C 分层，不代表题型；没有 type 就记「练习」
            if "选择" in name:
                typ = "选择"
            elif "填空" in name:
                typ = "填空"
            elif "解答" in name:
                typ = "解答"
            else:
                typ = "练习"
            for it in sec.get("items") or []:
                if not include_empty and not str(it.get("stem") or "").strip():
                    continue
                it_type = it.get("type") or typ
                out.append({"topic": topic, "type": it_type,
                            "full": float(it.get("full") or 0),
                            "stem": it.get("stem"), "options": it.get("options") or [],
                            "answer": it.get("answer"), "analysis": it.get("analysis"),
                            "file": path})
        return out
    if isinstance(d, dict) and (d.get("stem") or include_empty) and d.get("no"):
        return [{"topic": d.get("topic") or "", "type": d.get("type") or "",
                 "full": float(d.get("full") or 0), "stem": d.get("stem"),
                 "options": d.get("options") or [], "answer": d.get("answer"),
                 "analysis": d.get("analysis"), "file": path}]
    return []


def search(banks, topic="", typ="", full=None, limit=20, include_empty=False):
    hits = []
    for b in banks:
        paths = []
        if os.path.isdir(b):
            paths = glob.glob(os.path.join(b, "**", "*.json"), recursive=True)
        elif b.endswith(".json"):
            paths = [b]
        for p in paths:
            for it in load_items(p, include_empty):
                if topic and topic not in (it["topic"] or ""):
                    continue
                if typ and typ not in (it["type"] or ""):
                    continue
                if full and abs(float(it["full"]) - float(full)) > 0.51:
                    continue
                hits.append(it)
    hits.sort(key=lambda x: (0 if topic and topic in (x["topic"] or "") else 1, x["topic"]))
    return hits[:limit]


def zxxk_search(topic, typ, full):
    cfg = os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"),
                       "qitian-panel", "zxxk.json")
    if not os.path.exists(cfg):
        print("学科网适配器未配置：", cfg)
        print("说明：学科网没有公开 API，题目检索需要付费账号授权。")
        print("两条可行路径：")
        print("  1) 把 zxxk.json 里写 {\"cookie\": \"浏览器登录后的 Cookie\"}（注意遵守平台条款，仅自用）；")
        print("  2) 在学科网/组卷网人工组卷后导出 JSON，用 search_bank.py --import-dir 入库，再按 local 检索。")
        return 2
    print("已检测到学科网配置，但本机没有可用的检索接口实现（平台接口未公开、会随版本变化）。")
    print("建议把检索结果导出为 JSON 后用 --import-dir 入库，保证可复现。")
    return 2


def import_dir(src, bank_dir):
    os.makedirs(bank_dir, exist_ok=True)
    n = 0
    for p in glob.glob(os.path.join(src, "*.json")):
        items = load_items(p)
        if not items:
            continue
        dst = os.path.join(bank_dir, os.path.basename(p))
        with open(dst, "w", encoding="utf-8") as f:
            json.dump({"topic": items[0]["topic"], "sections": [
                {"name": "导入", "items": [{k: it[k] for k in
                                           ("stem", "options", "answer", "analysis", "full")}
                                          for it in items]}]}, f, ensure_ascii=False, indent=2)
        n += 1
    print(f"✅ 导入 {n} 个文件 -> {bank_dir}")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description="题库检索")
    ap.add_argument("--topic", default="")
    ap.add_argument("--type", default="", choices=["", "选择", "填空", "解答"])
    ap.add_argument("--full", type=float)
    ap.add_argument("--bank", nargs="*", default=[], help="题库目录或 JSON")
    ap.add_argument("--provider", default="local", choices=["local", "zxxk"])
    ap.add_argument("--import-dir", help="把导出目录里的 JSON 入库")
    ap.add_argument("--limit", type=int, default=20)
    ap.add_argument("--include-empty", action="store_true", help="把还没录题干的错题库条目也列出来")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)

    if a.import_dir:
        return import_dir(a.import_dir, os.path.join(os.path.abspath("题库"), "导入"))

    if a.provider == "zxxk":
        return zxxk_search(a.topic, a.type, a.full)

    banks = a.bank or [os.path.abspath(".")]
    hits = search(banks, a.topic, a.type, a.full, a.limit, a.include_empty)
    if a.json:
        print(json.dumps(hits, ensure_ascii=False, indent=2))
        return 0
    if not hits:
        print("没找到匹配题目。可放宽考点/分值，或先 --import-dir 扩充题库。")
        return 1
    print(f"命中 {len(hits)} 题（考点={a.topic or '不限'} 题型={a.type or '不限'} 分值={a.full or '不限'}）")
    for it in hits:
        print(f"  [{it['type']} {it['full']:g}分] {it['topic']} | {str(it['stem'])[:46]}... | {os.path.basename(it['file'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
