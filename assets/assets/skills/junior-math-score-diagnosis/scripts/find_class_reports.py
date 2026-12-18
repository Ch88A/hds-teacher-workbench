#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从一个年级压缩包 / 文件夹里，自动找出某个班某学科的全套七天报表。

七天网络导出的 8 张表（文件名固定前缀）：
    题组分析表 小题得分表 一分四率表 综合成绩表
    成绩分段表 卷面分析表 排名分段表 试题分析表

用法：
    python find_class_reports.py --src 九年级.zip --class 九年级7班
    python find_class_reports.py --src 七年级成绩 --class 七年级3班 --subject 数学 --json
    python find_class_reports.py --src 九年级.zip --class 九年级7班 --copy-to data/raw

退出码：0 = 8 张齐全；1 = 缺表（缺哪张会列出来）
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
import zipfile

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

TYPES = ["题组分析表", "小题得分表", "一分四率表", "综合成绩表",
         "成绩分段表", "卷面分析表", "排名分段表", "试题分析表"]


def norm(s: str) -> str:
    return re.sub(r"\s+", "", s or "")


def match(path_name: str, cls: str, subject: str):
    """文件名是否符合「<类型>-<学科>-<班级>-...xlsx」。"""
    base = os.path.basename(path_name)
    if not base.lower().endswith(".xlsx"):
        return None
    n = norm(base)
    if norm(cls) not in n:
        return None
    if subject and norm(subject) not in n:
        return None
    for t in TYPES:
        if n.startswith(t):
            return t
    return None


NAME_RE = re.compile(r'^(?:' + '|'.join(TYPES) + r')-([^-]+)-([^-]+)-')


def list_classes(paths):
    """从文件名里抽出 (学科, 班级) 组合，给「分析哪个班」用。"""
    seen = set()
    for name in paths:
        base = os.path.basename(name)
        m = NAME_RE.match(norm(base))
        if m:
            seen.add((m.group(1), m.group(2)))
    return sorted(seen)


def scan_dir(root: str, cls: str, subject: str):
    hits = {}
    for dirpath, _dirs, files in os.walk(root):
        for f in files:
            t = match(f, cls, subject)
            if t:
                hits.setdefault(t, []).append(os.path.join(dirpath, f))
    return hits


def scan_zip(path: str, cls: str, subject: str):
    hits = {}
    with zipfile.ZipFile(path) as z:
        for info in z.infolist():
            if info.is_dir():
                continue
            name = info.filename
            if "__MACOSX" in name:
                continue
            t = match(name, cls, subject)
            if t:
                hits.setdefault(t, []).append(name)
    return hits


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="定位某班全套七天报表")
    ap.add_argument("--src", required=True, help="年级压缩包或解压后的文件夹")
    ap.add_argument("--class", dest="cls", default="")
    ap.add_argument("--subject", default="数学")
    ap.add_argument("--copy-to", help="把找到的表复制到这个目录")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--list-classes", action="store_true", help="只列出包里有哪些学科/班级")
    a = ap.parse_args(argv)

    src = os.path.abspath(a.src)
    if not os.path.exists(src):
        print(f"找不到：{src}")
        return 2

    if a.list_classes:
        if zipfile.is_zipfile(src):
            with zipfile.ZipFile(src) as z:
                names = [i.filename for i in z.infolist() if not i.is_dir()]
        else:
            names = [os.path.join(dp, f) for dp, _d, fs in os.walk(src) for f in fs]
        rows = list_classes(names)
        if a.json:
            print(json.dumps([{"subject": s, "class": c} for s, c in rows], ensure_ascii=False, indent=2))
        else:
            print(f"共 {len(rows)} 个学科/班级组合：")
            for s, c in rows:
                print(f"  {s} · {c}")
        return 0

    if not a.cls:
        print("需要 --class（或用 --list-classes 先看有哪些班）")
        return 2

    hits = scan_zip(src, a.cls, a.subject) if zipfile.is_zipfile(src) else scan_dir(src, a.cls, a.subject)
    # 同名文件在多个目录各一份（班级报表/学校报表）只算一份；只按文件名区分重复
    found, dup = {}, {}
    for t, paths in hits.items():
        by_name = {}
        for p in paths:
            by_name.setdefault(os.path.basename(p), p)
        found[t] = [by_name[k] for k in sorted(by_name)]
        if len(found[t]) > 1:
            dup[t] = found[t]
    missing = [t for t in TYPES if t not in found]

    copied = {}
    if a.copy_to:
        os.makedirs(a.copy_to, exist_ok=True)
        if zipfile.is_zipfile(src):
            with zipfile.ZipFile(src) as z:
                for t, names in found.items():
                    name = names[0]
                    out = os.path.join(a.copy_to, os.path.basename(name))
                    with z.open(name) as f, open(out, "wb") as g:
                        shutil.copyfileobj(f, g)
                    copied[t] = out
        else:
            for t, paths in found.items():
                out = os.path.join(a.copy_to, os.path.basename(paths[0]))
                shutil.copy2(paths[0], out)
                copied[t] = out

    result = {"src": src, "class": a.cls, "subject": a.subject,
              "found": found, "missing": missing, "duplicates": dup,
              "copied": copied, "complete": not missing}
    if a.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(f"班级：{a.cls}｜学科：{a.subject}｜来源：{src}")
        for t in TYPES:
            v = found.get(t)
            print(f"  {'✅' if v else '✗'} {t:<6} {os.path.basename(v[0]) if v else '缺'}")
        if dup:
            print("⚠ 同类型有多份，已取第一份：")
            for t, v in dup.items():
                print(f"   {t}: {[os.path.basename(x) for x in v]}")
        if copied:
            print(f"已复制到：{a.copy_to}")
        print("结论：" + ("8 张齐全，可以开始分析" if not missing else f"缺 {len(missing)} 张：{missing}"))
    return 0 if not missing else 1


if __name__ == "__main__":
    sys.exit(main())
