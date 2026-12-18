#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""追加一条进化日志（技能的"记忆"）。

每次真实使用后，把「遇到的新格式 / 误判 / 新话术」记一条；同一类问题出现两次，
就该改规则而不是再加日志——SKILL.md 里有判定标准。

用法：
    python log_evolution.py --kind 修正 --title "两行表头识别失败" \
        --trigger "成绩表第一行是选择题/非选择题分组" \
        --detail "题号列被当成未知列" --detail "改为下行题号优先、上行作题型" \
        --detail "self_test 增加两行表头用例" --version 0.2.0
    python log_evolution.py --show 5
"""
from __future__ import annotations

import argparse
import os
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
LOG = os.path.join(ROOT, "references", "evolution-log.md")
VERSION_FILE = os.path.join(ROOT, "VERSION")


def read_version():
    try:
        with open(VERSION_FILE, "r", encoding="utf-8-sig") as f:
            return f.read().strip()
    except OSError:
        return "0.1.0"


def write_version(v):
    with open(VERSION_FILE, "w", encoding="utf-8") as f:
        f.write(v.strip() + "\n")


def append(kind, title, trigger="", details=(), version=None, lesson=""):
    v = version or read_version()
    if version:
        write_version(version)
    lines = [f"### {date.today().isoformat()} · v{v} · {kind} · {title}", ""]
    if trigger:
        lines.append(f"- 触发：{trigger}")
    for d in details:
        lines.append(f"- {d}")
    if lesson:
        lines.append(f"- 沉淀：{lesson}")
    lines.append("")
    entry = "\n".join(lines)
    if not os.path.exists(LOG):
        with open(LOG, "w", encoding="utf-8") as f:
            f.write("# 进化日志\n\n> 每用一次就长一点。同类问题出现两次 = 该改规则了。\n\n")
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(entry)
    return entry


def main(argv=None):
    ap = argparse.ArgumentParser(description="追加进化日志")
    ap.add_argument("--kind", default="发现", choices=["新增", "修正", "发现", "验证", "话术"])
    ap.add_argument("--title", required=False)
    ap.add_argument("--trigger", default="")
    ap.add_argument("--detail", action="append", default=[])
    ap.add_argument("--lesson", default="")
    ap.add_argument("--version", help="同时更新 VERSION 文件")
    ap.add_argument("--show", type=int, nargs="?", const=3, help="查看最近 N 条")
    a = ap.parse_args(argv)

    if a.show:
        if not os.path.exists(LOG):
            print("（还没有日志）")
            return 0
        with open(LOG, "r", encoding="utf-8") as f:
            text = f.read()
        blocks = [b for b in text.split("\n### ") if b.strip()]
        for b in blocks[-a.show:]:
            print("### " + b.strip() if not b.startswith("###") else b.strip())
            print()
        print(f"当前版本：v{read_version()}")
        return 0

    if not a.title:
        print("需要 --title（或用 --show 查看历史）")
        return 1
    append(a.kind, a.title, a.trigger, a.detail, a.version, a.lesson)
    print(f"✅ 已记录：{a.kind} · {a.title}（v{read_version()}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
