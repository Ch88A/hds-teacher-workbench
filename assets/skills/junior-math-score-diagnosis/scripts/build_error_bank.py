#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把「全班失分 ≥30%」的题目切成错题库，按考试分文件夹，方便后期组卷。

目录结构：
    错题库/<考试名>/
        index.json          # 机器可读索引（组卷脚本读它）
        index.md            # 人看的清单
        题目/第23题.json     # 单题档案：考点、分值、得分率、失分学生、题干/答案/解析占位
        原卷/第1页.png ...    # 原卷整页图（可选，帮你人工定位题目位置）

用法：
    python build_error_bank.py --errors data/errors.json --paper data/paper.json `
        --exam "2026109九年级第一次月考" --out 错题库 --pages-dir 原卷页图
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
from datetime import date

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

GRADE_MAX_RATE = 0.65    # 年级错题库口径：年级得分率 ≤65%（SKILL.md / error-bank.md 同一口径）

FILL_SPLIT = {"11": "二次函数图象翻折", "12": "一元二次方程根与系数",
              "13": "一元二次方程面积应用", "14": "二次函数与正方形综合"}


def safe(name: str) -> str:
    return re.sub(r'[\\/:*?"<>|]+', "_", (name or "未命名考试").strip())


def expand_paper(paper):
    """把 11-14 这类合并块拆成单题，便于按题入错题库。"""
    out = []
    for it in paper.get("items") or []:
        no = str(it.get("no"))
        if "-" in no:
            lo, hi = no.split("-")
            nums = range(int(lo), int(hi) + 1)
            each = float(it.get("full") or 0) / max(1, len(nums))
            for n in nums:
                out.append({"no": str(n), "full": round(each, 2),
                            "type": it.get("type") or "填空",
                            "topic": FILL_SPLIT.get(str(n)) or it.get("topic") or ""})
        else:
            out.append({"no": no, "full": float(it.get("full") or 0),
                        "type": it.get("type") or "", "topic": it.get("topic") or ""})
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description="生成错题库")
    ap.add_argument("--errors")
    ap.add_argument("--diag")
    ap.add_argument("--max-rate", type=float, default=GRADE_MAX_RATE,
                    help="按得分率筛选，默认 ≤0.65（年级口径；班级补差另用 build_class_bank.py 的 0.70）")
    ap.add_argument("--paper", required=True)
    ap.add_argument("--exam", required=True)
    ap.add_argument("--out", default="错题库")
    ap.add_argument("--pages-dir", help="原卷整页图目录（可选，复制进错题库）")
    ap.add_argument("--crops", help='逐题裁切坐标 JSON：{"23":{"page":2,"box":[x0,y0,x1,y1]}}')
    ap.add_argument("--answers", help='可选：参考答案 JSON（{no: answer} 或 [{no,answer}]），只用于当前学科原卷错题卡')
    ap.add_argument("--subject", default="", help="学科（写入错题卡，供前端/同步区分）")
    ap.add_argument("--keep-students", type=int, default=12, help="每题留多少条学生失分记录")
    a = ap.parse_args(argv)

    if a.diag:
        diag = json.load(open(a.diag, encoding="utf-8-sig"))
        items, stu_map = [], {}
        for it in diag.get("item_stats") or []:
            rate = it.get("rate")
            if rate is None or rate > a.max_rate:
                continue
            items.append({"no": str(it["no"]), "topic": it.get("topic") or "",
                          "type": it.get("type") or "", "full": it.get("full") or 0,
                          "class_rate": rate, "students": []})
        for s2 in diag.get("students") or []:
            for li in s2.get("lost_items") or []:
                stu_map.setdefault(str(li["no"]), []).append(
                    {"id": s2.get("id"), "name": s2.get("name"), "total": s2.get("total"),
                     "got": li.get("got"), "lost": li.get("lost")})
        for it in items:
            it["students"] = stu_map.get(it["no"], [])
        errors = {"exam": {"name": diag.get("exam", {}).get("name")},
                  "threshold": a.max_rate, "by_item": items}
    else:
        with open(a.errors, encoding="utf-8-sig") as f:
            errors = json.load(f)
    with open(a.paper, encoding="utf-8-sig") as f:
        paper = json.load(f)
    answer_map = {}
    if a.answers and os.path.exists(a.answers):
        try:
            _aj = json.load(open(a.answers, encoding="utf-8-sig"))
            if isinstance(_aj, dict):
                for _k, _v in _aj.items():
                    answer_map[str(_k)] = str(_v.get('answer') if isinstance(_v, dict) else _v)
            elif isinstance(_aj, list):
                for _x in _aj:
                    if isinstance(_x, dict) and _x.get('no') is not None:
                        answer_map[str(_x.get('no'))] = str(_x.get('answer') or '')
        except Exception:
            answer_map = {}

    exam_name = safe(a.exam)
    root = os.path.join(os.path.abspath(a.out), exam_name)
    qdir = os.path.join(root, "题目")
    os.makedirs(qdir, exist_ok=True)

    # 合并块 -> 单题，并让 errors 的合并记录能落到每个小题上
    pmap = {it["no"]: it for it in expand_paper(paper)}
    merged_hits = {}
    for rec in errors.get("by_item") or []:
        no = str(rec["no"])
        if "-" in no:
            lo, hi = no.split("-")
            for n in range(int(lo), int(hi) + 1):
                merged_hits[str(n)] = rec

    index = []
    for rec in errors.get("by_item") or []:
        no = str(rec["no"])
        nos = [no] if "-" not in no else [str(n) for n in range(int(no.split("-")[0]), int(no.split("-")[1]) + 1)]
        for one in nos:
            meta = pmap.get(one) or {}
            hit = merged_hits.get(one, rec) if "-" in no else rec
            students = hit.get("students") or []
            lost_sum = round(sum(x.get("lost") or 0 for x in students), 1)
            item = {
                "no": one,
                "topic": meta.get("topic") or rec.get("topic") or "",
                "type": meta.get("type") or rec.get("type") or "",
                "full": meta.get("full") or rec.get("full") or 0,
                "class_rate": rec.get("class_rate"),
                "lost_students": len(students),
                "lost_points_total": lost_sum,
                "students": students[: a.keep_students],
                "exam": exam_name,
                "stem": "",
                "image_only": True,
                "subject": a.subject or "",
                "options": [],
                "answer": str(answer_map.get(one, answer_map.get(no, "")) or ""),
                "analysis": "",
                "source": {"paper": "原卷", "note": "题干/答案可照原卷录入，或由模型转写"},
            }
            path = os.path.join(qdir, f"第{one}题.json")
            with open(path, "w", encoding="utf-8") as f:
                json.dump(item, f, ensure_ascii=False, indent=2)
            index.append({"no": one, "topic": item["topic"], "type": item["type"],
                          "full": item["full"], "lost_students": len(students),
                          "lost_points_total": lost_sum, "file": os.path.relpath(path, root)})

    # 原卷页图
    pages = []
    if a.pages_dir and os.path.isdir(a.pages_dir):
        dst = os.path.join(root, "原卷")
        os.makedirs(dst, exist_ok=True)
        for f in sorted(os.listdir(a.pages_dir)):
            if f.lower().endswith((".png", ".jpg", ".jpeg")):
                shutil.copy2(os.path.join(a.pages_dir, f), os.path.join(dst, f))
                pages.append(f)
    else:
        os.makedirs(os.path.join(root, "原卷"), exist_ok=True)

    # 逐题裁图（有坐标才裁）
    if a.crops and os.path.exists(a.crops) and pages:
        try:
            from PIL import Image
        except ImportError:
            Image = None
        crops = json.load(open(a.crops, encoding="utf-8-sig"))
        for no, c in crops.items():
            # 合并题（如 16-20）在错题库里会展开成单题卡：把这整块原卷图分别裁给每个小题卡，避免“暂无截图”。
            targets = []
            if '-' in str(no):
                try:
                    _lo, _hi = [int(x) for x in str(no).split('-')[:2]]
                    targets = [str(n) for n in range(_lo, _hi + 1) if os.path.exists(os.path.join(qdir, f'第{n}题.json'))]
                except Exception:
                    targets = []
            elif os.path.exists(os.path.join(qdir, f'第{no}题.json')):
                targets = [str(no)]
            elif os.path.isdir(qdir) and re.match(r'^\d+$', str(no)):
                # 道法/语文等主观题按 14.1、14.2 计分，pdf 裁图键是父题号 14：把整题图挂到各小问卡。
                pref = f'第{no}.'
                targets = [n[1:n.index('题.json')] for n in os.listdir(qdir) if n.startswith(pref) and n.endswith('题.json')]
            if not targets:
                continue
            box = c.get('box') if isinstance(c, dict) else c
            page = (c.get('page') if isinstance(c, dict) else 1) or 1
            if not box or Image is None:
                continue
            page_img = os.path.join(root, '原卷', pages[min(int(page) - 1, len(pages) - 1)])
            if not os.path.exists(page_img):
                continue
            src_im = Image.open(page_img).convert('L')
            x0, y0, x1, y1 = (int(v) for v in box)

            def _empty(y):
                if y < 0 or y >= src_im.height:
                    return False
                row = [src_im.getpixel((x, y)) for x in range(max(0, x0),
                                                              min(src_im.width, x1), 4)]
                return sum(1 for v in row if v < 128) <= 2

            def _snap(y, limit=26):
                for d in range(0, limit):
                    for cand in (y - d, y + d):
                        if _empty(cand):
                            return cand
                return y

            sy0, sy1 = _snap(y0), _snap(y1)
            if sy1 - sy0 < 12:
                sy0, sy1 = int(box[1]), int(box[3])
            im = src_im.crop((x0, sy0, x1, sy1))
            for one in targets:
                out_png = os.path.join(qdir, f'第{one}题.png')
                im.save(out_png)
                qj = os.path.join(qdir, f'第{one}题.json')
                if os.path.exists(qj):
                    dj = json.load(open(qj, encoding='utf-8'))
                    dj['image'] = os.path.basename(out_png)
                    json.dump(dj, open(qj, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)

    data = {"exam": exam_name, "generated": date.today().isoformat(),
            "threshold": errors.get("threshold", 0.3), "count": len(index),
            "items": sorted(index, key=lambda x: (len(x["no"]), x["no"])),
            "pages": pages}
    with open(os.path.join(root, "index.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

    lines = [f"# {exam_name} · 错题库", "",
             f"- 阈值：失分 ≥ {data['threshold']:.0%} 题分",
             f"- 题目：{len(index)} 道；原卷页图：{len(pages)} 张", "",
             "| 题号 | 考点 | 题型 | 分值 | 全班失分人数 | 全班失分合计 |",
             "|---|---|---|---|---|---|"]
    for it in data["items"]:
        lines.append(f"| {it['no']} | {it['topic']} | {it['type']} | {it['full']:g} | "
                     f"{it['lost_students']} | {it['lost_points_total']:g} |")
    with open(os.path.join(root, "index.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")

    print(f"✅ 错题库：{root}")
    print(f"   {len(index)} 道题｜原卷页图 {len(pages)} 张｜索引 index.json / index.md")
    return 0


if __name__ == "__main__":
    sys.exit(main())
