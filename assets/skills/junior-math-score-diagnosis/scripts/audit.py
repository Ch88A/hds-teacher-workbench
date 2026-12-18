#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""技能自检：查数据一致性、命名与重复建设，输出可执行的修复清单。

每类检查只读；`--fix` 只做安全动作（删无主题图、补 index 缺失字段）。

用法：
    python audit.py                      # 体检，打印问题
    python audit.py --fix                # 顺手修安全项
    python audit.py --json               # 机器可读
"""
from __future__ import annotations

import argparse
import glob
import io
import json
import os
import re
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

HERE = os.path.dirname(os.path.abspath(__file__))
SKILL = os.path.dirname(HERE)
WORKSPACE = os.path.dirname(os.path.dirname(os.path.dirname(SKILL)))  # .agents/skills/x -> 仓库根
BANK_ROOT = os.environ.get("DSH_BANK_ROOT") or os.path.join(os.getcwd(), "错题库")
LIB_ROOT = os.environ.get("DSH_LIB_ROOT") or os.path.join(os.getcwd(), "题库", "九年级")


def add(issues, level, code, msg, path=""):
    issues.append({"level": level, "code": code, "msg": msg, "path": path})


def check_banks(issues, fix=False):
    if not os.path.isdir(BANK_ROOT):
        return
    metas = {}
    for d in sorted(os.listdir(BANK_ROOT)):
        if d.startswith("_") or "旧版" in d:
            add(issues, "info", "bank.legacy", f"{d} 是旧版归档，未纳入检查", d)
            continue
        root = os.path.join(BANK_ROOT, d)
        idx_p = os.path.join(root, "index.json")
        if not os.path.isfile(idx_p):
            continue
        try:
            idx = json.load(io.open(idx_p, encoding="utf-8"))
        except Exception:
            add(issues, "err", "bank.json", f"{d}/index.json 读不了", root)
            continue
        items = idx.get("items") or []
        qdir = os.path.join(root, "题目")
        json_nos = set()
        for it in items:
            no = str(it.get("no"))
            jp = os.path.join(qdir, f"第{no}题.json")
            pp = os.path.join(qdir, f"第{no}题.png")
            if not os.path.isfile(jp):
                add(issues, "err", "bank.item", f"{d} 第{no}题 缺 JSON", root)
            else:
                json_nos.add(no)
                try:
                    card = json.load(io.open(jp, encoding="utf-8"))
                except Exception:
                    card = {}
                if not card.get("stem") and not card.get("image_only"):
                    add(issues, "warn", "bank.text", f"{d} 第{no}题 没有题干文字", jp)
            if not os.path.isfile(pp):
                add(issues, "warn", "bank.img", f"{d} 第{no}题 缺题图", root)
        # 无主题图
        for png in glob.glob(os.path.join(qdir, "第*题.png")):
            no = os.path.basename(png)[1:-len("题.png")]
            if no not in json_nos:
                add(issues, "warn", "bank.orphan", f"{d} 第{no}题.png 没有对应 JSON", png)
                if fix:
                    os.remove(png)
        meta = {"exam": idx.get("exam"), "threshold": idx.get("threshold"),
                "class": idx.get("class"), "date": idx.get("date")}
        if not meta.get("class") or not meta.get("date"):
            add(issues, "info", "bank.meta", f"{d} 缺 class/date 元信息（组卷时不好区分）", root)
            if fix:
                idx.setdefault("class", re.findall(r"[\u4e00-\u9fa5]?\d*班|（\d）", d)[-1] if re.search(r"\d", d) else "")
                idx.setdefault("date", idx.get("generated", ""))
                io.open(idx_p, "w", encoding="utf-8").write(json.dumps(idx, ensure_ascii=False, indent=2))
        key = (meta.get("exam"), d)
        metas[key] = meta["threshold"]
    # 同一考试多套阈值
    by_exam = {}
    for d in os.listdir(BANK_ROOT):
        m = re.match(r"^(.*?)(?:（\d）)?$", d)
        if os.path.isfile(os.path.join(BANK_ROOT, d, "index.json")):
            by_exam.setdefault(m.group(1), []).append(d)
    for base, ds in by_exam.items():
        if len(ds) > 1:
            add(issues, "info", "bank.dup", f"同名不同班级/阈值并存：{'、'.join(ds)}", BANK_ROOT)


def check_library(issues):
    if not os.path.isdir(LIB_ROOT):
        return                     # 工作目录下没有资源库，不算问题（可能从别处调用）
    idx_p = os.path.join(LIB_ROOT, "索引", "index.json")
    if not os.path.isfile(idx_p):
        add(issues, "warn", "lib.none", "九年级资源库没有索引", LIB_ROOT)
        return
    idx = json.load(io.open(idx_p, encoding="utf-8"))
    files = idx.get("files") or []
    missing = [r for r in files if not os.path.exists(os.path.join(LIB_ROOT, r["file"]))]
    if missing:
        add(issues, "warn", "lib.stale", f"索引里有 {len(missing)} 个文件已不存在", LIB_ROOT)
    if idx.get("count") != len(files):
        add(issues, "info", "lib.count", "index.count 与实际条数不一致", idx_p)


def check_works(issues):
    pat = os.path.join(os.path.dirname(BANK_ROOT), "九年级*班-数学*")
    for w in glob.glob(pat):
        man = os.path.join(w, "practice", "manifest.json")
        if not os.path.isfile(man):
            continue
        try:
            m = json.load(io.open(man, encoding="utf-8"))
        except Exception:
            continue
        docs = glob.glob(os.path.join(w, "practice", "个人练习", "*.docx"))
        n = len(m) if isinstance(m, list) else len(m.get("items") or m.get("students") or [])
        if n and abs(n - len(docs)) > 0:
            add(issues, "warn", "work.manifest",
                f"{os.path.basename(w)} 清单 {n} 人，实际练习 {len(docs)} 份", w)


def check_skill(issues):
    sk = io.open(os.path.join(SKILL, "SKILL.md"), encoding="utf-8").read()
    for m in re.finditer(r"scripts/([a-z_0-9]+\.py)", sk):
        p = os.path.join(SKILL, "scripts", m.group(1))
        if os.path.isfile(p):
            continue
        brothers = glob.glob(os.path.join(os.path.dirname(SKILL), "*", "scripts", m.group(1)))
        if brothers:
            continue                      # 另一技能里的脚本，属正常引用
        add(issues, "err", "skill.script", f"SKILL 提到 {m.group(1)}，脚本不存在", p)
    log = os.path.join(SKILL, "references", "evolution-log.md")
    ver_p = os.path.join(SKILL, "VERSION")
    ver = io.open(ver_p, encoding="utf-8-sig").read().strip() if os.path.isfile(ver_p) else ""
    if os.path.isfile(log):
        text = io.open(log, encoding="utf-8-sig").read()
        vers = re.findall(r"v(\d+\.\d+\.\d+)", text)
        def _key(v):
            return tuple(int(x) for x in v.split("."))
        latest = max(vers, key=_key) if vers else ""
        if latest and latest != ver:
            add(issues, "info", "skill.version", f"VERSION {ver} 与日志最新 {latest} 不一致", log)


def check_threshold(issues):
    """错题库口径必须一致：脚本默认值 = SKILL 与 error-bank.md 里写的百分比。"""
    src_p = os.path.join(SKILL, "scripts", "build_error_bank.py")
    if not os.path.isfile(src_p):
        return
    src = io.open(src_p, encoding="utf-8").read()
    m = (re.search(r"^GRADE_MAX_RATE\s*=\s*([\d.]+)", src, re.M)
         or re.search(r'"--max-rate"[^)]*default=([\d.]+)', src))
    if not m:
        return
    want = f"≤{round(float(m.group(1)) * 100)}%"
    for rel in ("SKILL.md", os.path.join("references", "error-bank.md")):
        p = os.path.join(SKILL, rel)
        if not os.path.isfile(p):
            continue
        text = re.sub(r"\s+", "", io.open(p, encoding="utf-8-sig").read())
        if want not in text:
            add(issues, "warn", "skill.threshold",
                f"{rel} 的错题库口径不是 {want}（须与 build_error_bank.py 默认值一致）", p)



def check_answer_sample(issues, n=3):
    """从错题库/题库随机抽 n 题，写一份待验算清单（人工回代核对）。"""
    import random
    from datetime import date
    pool = []
    for root in glob.glob(os.path.join(BANK_ROOT, "*", "题目")):
        for p in glob.glob(os.path.join(root, "第*题.json")):
            try:
                d = json.load(io.open(p, encoding="utf-8"))
            except Exception:
                continue
            if d.get("answer"):
                pool.append({"src": p, "no": d.get("no"), "topic": d.get("topic"),
                             "stem": d.get("stem", ""), "answer": d.get("answer"),
                             "analysis": d.get("analysis", "")})
    for p in (glob.glob(os.path.join(LIB_ROOT, "..", "..", "题库", "**", "*.json"), recursive=True) if not pool else []):
        try:
            d = json.load(io.open(p, encoding="utf-8"))
        except Exception:
            continue
        for sec in (d.get("sections") or []):
            for it in (sec.get("items") or []):
                if it.get("answer"):
                    pool.append({"src": p, "no": "", "topic": d.get("topic"),
                                 "stem": it.get("stem", ""), "answer": it.get("answer"),
                                 "analysis": it.get("analysis", "")})
    if not pool:
        add(issues, "info", "answer.none", "题库里没有可抽检的答案")
        return []
    rng = random.Random(date.today().isoformat())
    sample = rng.sample(pool, min(n, len(pool)))
    out = os.path.join(BANK_ROOT, "答案抽检.md")
    lines = [f"# 答案抽检（{date.today().isoformat()}）", "",
             "每题请把答案代回原题验算一遍，通过打 ✓，不通过记下来并修正题库。", ""]
    for i, it in enumerate(sample, 1):
        lines += [f"## {i}. {it['topic'] or ''}", "",
                  f"- 题干：{it['stem'][:200].replace(chr(10), ' ')}",
                  f"- 答案：{it['answer']}",
                  f"- 解析：{str(it['analysis'])[:200]}",
                  f"- 出处：{it['src']}", "- 验算：[ ] 通过　[ ] 不通过", ""]
    io.open(out, "w", encoding="utf-8").write("\n".join(lines))
    add(issues, "info", "answer.sample", f"答案抽检 {len(sample)} 题 -> {out}", out)
    return sample



def check_figures(issues):
    """题库里写「如图」却没有 figure 的题，出卷必缺图。"""
    pat = os.path.join(os.path.dirname(BANK_ROOT), "九年级*班-数学*", "data", "practice-*.json")
    bad = 0
    for f in glob.glob(pat):
        try:
            d = json.load(io.open(f, encoding="utf-8"))
        except Exception:
            continue
        for sec in d.get("sections") or []:
            for it in sec.get("items") or []:
                stem = str(it.get("stem") or "")
                if "如图" in stem and not it.get("figure"):
                    bad += 1
    for vf in glob.glob(os.path.join(BANK_ROOT, "*", "variants.json")):
        try:
            vd = json.load(io.open(vf, encoding="utf-8"))
        except Exception:
            continue
        for no, items in (vd.get("items") or {}).items():
            for it in items:
                st = str(it.get("stem") or "")
                if ("如图" in st) and not it.get("figure") and ("上方原题图" not in st):
                    bad += 1
    if bad:
        add(issues, "warn", "figure.missing", "题库/变式里有 %d 道「如图」题没有配图" % bad)
    return bad


def main(argv=None):
    ap = argparse.ArgumentParser(description="技能自检")
    ap.add_argument("--fix", action="store_true")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)

    issues = []
    check_banks(issues, a.fix)
    check_library(issues)
    check_works(issues)
    check_skill(issues)
    check_answer_sample(issues, 3)
    check_figures(issues)
    check_threshold(issues)

    if a.json:
        print(json.dumps(issues, ensure_ascii=False, indent=2))
        return 0

    errs = [i for i in issues if i["level"] == "err"]
    warns = [i for i in issues if i["level"] == "warn"]
    infos = [i for i in issues if i["level"] == "info"]
    print(f"自检：{len(errs)} 错误 / {len(warns)} 警告 / {len(infos)} 提示")
    for tag, group in (("✗", errs), ("⚠", warns), ("·", infos)):
        for i in group[:12]:
            print(f"  {tag} [{i['code']}] {i['msg']}")
    if a.fix:
        print("已执行安全修复（删无主题图、补元信息）")
    return 1 if errs else 0


if __name__ == "__main__":
    sys.exit(main())
