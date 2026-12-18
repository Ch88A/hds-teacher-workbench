#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""九年级题库资源库：扫描 / 建索引 / 检索 / 增量添加。

资源库结构：
    题库/九年级/
        原始资料/<批次>/...docx|pdf
        索引/index.json      机器可读
        索引/catalog.md      人看的总表

用法：
    python library.py scan --root 题库/九年级
    python library.py list --root 题库/九年级 --topic 二次函数
    python library.py search --root 题库/九年级 --keyword 最值 --type 试卷
    python library.py add --root 题库/九年级 --src 新资料.zip
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import zipfile
from datetime import date

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

EXTS = (".docx", ".doc", ".pdf", ".pptx")

# 新教材人教版九年级 章节关键词（按先命中先归类）
CHAPTERS = [
    ("一元二次方程", ["一元二次方程", "根的判别", "根与系数", "配方法", "公式法", "因式分解法"]),
    ("二次函数", ["二次函数", "抛物线", "顶点式", "最值问题", "图象变换"]),
    ("旋转", ["旋转", "中心对称", "图形变换"]),
    ("圆", ["圆", "圆周角", "垂径", "切线", "扇形", "弧长", "正多边形"]),
    ("概率初步", ["概率", "随机事件", "列举法", "频率"]),
    ("反比例函数", ["反比例函数"]),
    ("相似", ["相似", "位似", "平行线分线段成比例"]),
    ("锐角三角函数", ["锐角三角函数", "正弦", "余弦", "正切", "解直角三角形"]),
    ("投影与视图", ["投影", "视图"]),
    ("综合/期末", ["期末", "中考", "模拟", "一模", "二模", "三模", "阶段检测", "月考试卷"]),
]

KIND_RULES = [
    ("答案", ["答案", "解析版", "参考答案"]),
    ("试卷", ["试卷", "检测", "月考", "期中", "期末", "模拟", "真题", "三模", "一模", "二模"]),
    ("讲义", ["讲义", "复习", "专题", "章末", "突破", "专训", "通关", "举一反三", "培优"]),
    ("课件", ["课件", "pptx"]),
]


def md5(path, chunk=4 << 20):
    if hasattr(hashlib, "file_digest"):
        with open(path, "rb") as f:
            return hashlib.file_digest(f, "md5").hexdigest()
    h = hashlib.md5()
    with open(path, "rb") as f:
        while True:
            b = f.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def classify(name, path):
    low = name.lower()
    chapter = "未分类"
    for ch, keys in CHAPTERS:
        if any(k in name for k in keys):
            chapter = ch
            break
    kind = "资料"
    for kd, keys in KIND_RULES:
        if any(k in name for k in keys):
            kind = kd
            break
    return chapter, kind


def docx_stats(path):
    """题数（按题号）、答案标记数、公式对象数（OMML）。"""
    import zipfile as zf
    try:
        with zf.ZipFile(path) as z:
            xml = z.read("word/document.xml").decode("utf-8", "ignore")
    except Exception:
        return 0, 0, 0, 0
    text = re.sub(r"<[^>]+>", "", xml)
    qs = len(re.findall(r"(?:^|[\s　])\d{1,2}[．.、]\s*\S", text))
    ans = text.count("【答案】") + text.count("参考答案")
    omml = xml.count("<m:oMath")
    return qs, ans, omml, len(text)


def scan(root):
    raw = os.path.join(root, "原始资料")
    out = os.path.join(root, "索引")
    os.makedirs(out, exist_ok=True)

    prev = {}
    prev_p = os.path.join(out, "index.json")
    if os.path.exists(prev_p):
        try:
            for r in (json.load(open(prev_p, encoding="utf-8")).get("files") or []):
                prev[r.get("file")] = r
        except Exception:
            prev = {}

    records, todo = [], []
    for dirpath, _d, files in os.walk(raw):
        for f in files:
            if not f.lower().endswith(EXTS):
                continue
            p = os.path.join(dirpath, f)
            chapter, kind = classify(f, p)
            st = os.stat(p)
            rel = os.path.relpath(p, root)
            old = prev.get(rel) or {}
            hit = (old.get("md5") and old.get("size") == st.st_size
                   and old.get("mtime") == st.st_mtime)
            rec = {"file": rel, "name": f, "batch": os.path.basename(dirpath),
                   "chapter": chapter, "kind": kind, "size": st.st_size,
                   "mtime": st.st_mtime, "md5": old.get("md5") if hit else None,
                   "questions": 0, "answers": 0, "omml": 0, "chars": 0, "_path": p}
            if hit:
                for k in ("questions", "answers", "omml", "chars"):
                    rec[k] = old.get(k, 0)
            else:
                todo.append(rec)
            records.append(rec)

    # 未命中的：并行算 md5 + 解析
    def _work(rec):
        rec["md5"] = md5(rec["_path"])
        if rec["name"].lower().endswith(".docx"):
            qs, ans, omml, chars = docx_stats(rec["_path"])
            rec["questions"] = max(qs, ans)
            rec["answers"], rec["omml"], rec["chars"] = ans, omml, chars
        return rec

    if todo:
        if len(todo) >= 8:
            from concurrent.futures import ThreadPoolExecutor
            with ThreadPoolExecutor(max_workers=min(8, len(todo))) as ex:
                list(ex.map(_work, todo))
        else:
            for rec in todo:
                _work(rec)

    for rec in records:
        rec.pop("_path", None)

    seen, uniq, dup = set(), [], 0
    for r in records:
        if r["md5"] in seen:
            dup += 1
            continue
        seen.add(r["md5"])
        uniq.append(r)
    index = {"root": root, "generated": date.today().isoformat(),
             "count": len(uniq), "duplicates": dup, "files": uniq}
    with open(os.path.join(out, "index.json"), "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=2)

    from collections import Counter
    by_ch = Counter(r["chapter"] for r in uniq)
    by_kind = Counter(r["kind"] for r in uniq)
    lines = [f"# 九年级数学题库资源库", "",
             f"- 生成：{index['generated']}　文件：{len(uniq)}（重复 {dup}）",
             f"- 章节分布：" + "，".join(f"{k} {v}" for k, v in by_ch.most_common()),
             f"- 类型分布：" + "，".join(f"{k} {v}" for k, v in by_kind.most_common()), "",
             "| 章节 | 类型 | 题数 | 公式对象 | 文件 |", "|---|---|---|---|---|"]
    for r in sorted(uniq, key=lambda x: (x["chapter"], x["kind"], x["name"])):
        lines.append(f"| {r['chapter']} | {r['kind']} | {r['questions']} | {r['omml']} | {r['name'][:60]} |")
    with open(os.path.join(out, "catalog.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    return index


def load(root):
    p = os.path.join(root, "索引", "index.json")
    if not os.path.exists(p):
        raise SystemExit(f"没有索引：{p}，先跑 scan")
    return json.load(open(p, encoding="utf-8"))


def add(root, src):
    """把新压缩包/文件夹解到 原始资料/<批次>，再重建索引。"""
    dst = os.path.join(root, "原始资料", os.path.splitext(os.path.basename(src))[0] or "新资料")
    os.makedirs(dst, exist_ok=True)
    n = 0
    if os.path.isdir(src):
        for f in os.listdir(src):
            if f.lower().endswith(EXTS):
                target = os.path.join(dst, f)
                if not os.path.exists(target):
                    with open(os.path.join(src, f), "rb") as a, open(target, "wb") as b:
                        b.write(a.read())
                    n += 1
    else:
        with zipfile.ZipFile(src) as z:
            for info in z.infolist():
                if info.is_dir() or "__MACOSX" in info.filename:
                    continue
                name = os.path.basename(info.filename)
                if not name.lower().endswith(EXTS):
                    continue
                target = os.path.join(dst, name)
                if not os.path.exists(target):
                    with open(target, "wb") as f:
                        f.write(z.read(info))
                    n += 1
    idx = scan(root)
    print(f"新增 {n} 个文件 -> {dst}；库内共 {idx['count']} 个（重复 {idx['duplicates']}）")
    return idx


def main(argv=None):
    ap = argparse.ArgumentParser(description="九年级题库资源库")
    ap.add_argument("cmd", choices=["scan", "list", "search", "add"])
    ap.add_argument("--root", default=os.path.abspath("题库/九年级"))
    ap.add_argument("--src")
    ap.add_argument("--topic")
    ap.add_argument("--type")
    ap.add_argument("--keyword")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)

    if a.cmd == "add":
        return 0 if add(a.root, a.src) else 1
    if a.cmd == "scan":
        idx = scan(a.root)
        print(f"✅ {idx['count']} 个文件（重复 {idx['duplicates']}）-> {os.path.join(a.root, '索引')}")
        return 0

    idx = load(a.root)
    rows = idx["files"]
    if a.topic:
        rows = [r for r in rows if a.topic in r["chapter"] or a.topic in r["name"]]
    if a.type:
        rows = [r for r in rows if a.type in r["kind"]]
    if a.keyword:
        rows = [r for r in rows if a.keyword in r["name"]]
    if a.json:
        print(json.dumps(rows, ensure_ascii=False, indent=2))
        return 0
    print(f"命中 {len(rows)} 个文件")
    for r in rows[:40]:
        print(f"  [{r['chapter']}/{r['kind']}] 题{r['questions']:>3} 公式{r['omml']:>3}  {r['name'][:60]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
