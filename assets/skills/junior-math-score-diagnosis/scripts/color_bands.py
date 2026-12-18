#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""分数段与配色的唯一真源（Word / Excel / HTML 共用，改这里就全局生效）。

分段（按 150 分制，其他满分会先折算到 150 再判段）：
    >=130      红
    120 ~ 129  黄
    110 ~ 119  蓝
    90  ~ 109  灰
    <90        粉
区间左闭右开，无空档；129.5 算黄，119.5 算蓝。

用法：
    python color_bands.py --json          # 输出分段表（JSON）
    python color_bands.py --legend        # 输出文字图例
    python color_bands.py --check 128     # 判定单个分数的段
"""
from __future__ import annotations

import argparse
import json
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# fill = 单元格底纹（浅色，保证黑字可读）；font = 配套深色字体；solid = 纯色（--solid 模式用）
BANDS = [
    {"key": "red",    "name": "红", "label": "≥130",    "lo": 130.0, "hi": None,
     "fill": "F8CBCB", "font": "9C0006", "solid": "FF0000"},
    {"key": "yellow", "name": "黄", "label": "120–129", "lo": 120.0, "hi": 130.0,
     "fill": "FFEB9C", "font": "7F6000", "solid": "FFD400"},
    {"key": "blue",   "name": "蓝", "label": "110–119", "lo": 110.0, "hi": 120.0,
     "fill": "BDD7EE", "font": "1F4E79", "solid": "2E75B6"},
    {"key": "gray",   "name": "灰", "label": "90–109",  "lo": 90.0,  "hi": 110.0,
     "fill": "D9D9D9", "font": "404040", "solid": "A6A6A6"},
    {"key": "pink",   "name": "粉", "label": "<90",     "lo": None,  "hi": 90.0,
     "fill": "FFC7E0", "font": "9C0050", "solid": "FF9EC4"},
]

# 缺考/无成绩：不着色，浅灰字
NONE_BAND = {"key": "none", "name": "无", "label": "缺考", "lo": None, "hi": None,
             "fill": "FFFFFF", "font": "808080", "solid": "FFFFFF"}

BASE_FULL = 150.0


def band_for(score, full=BASE_FULL):
    """按满分折算后判段。score 为 None 时返回缺考段。"""
    if score is None or score == "":
        return dict(NONE_BAND)
    try:
        s = float(score)
    except (TypeError, ValueError):
        return dict(NONE_BAND)
    full = float(full or BASE_FULL)
    if full > 0 and abs(full - BASE_FULL) > 1e-9:
        s = s * BASE_FULL / full
    for b in BANDS:
        lo, hi = b["lo"], b["hi"]
        if (lo is None or s >= lo) and (hi is None or s < hi):
            return dict(b)
    return dict(BANDS[-1])


def fill_for(score, full=BASE_FULL, solid=False):
    b = band_for(score, full)
    return b["solid"] if solid else b["fill"]


def font_for(score, full=BASE_FULL):
    return band_for(score, full)["font"]


def legend_text() -> str:
    return " ｜ ".join(f"{b['label']} {b['name']}" for b in BANDS)


def legend_rows():
    """给 Word/Excel 图例表用：[(label, name, fill, font), ...]"""
    return [(b["label"], b["name"], b["fill"], b["font"]) for b in BANDS]


def main(argv=None):
    ap = argparse.ArgumentParser(description="分数段配色真源")
    ap.add_argument("--json", action="store_true", help="输出分段表 JSON")
    ap.add_argument("--legend", action="store_true", help="输出文字图例")
    ap.add_argument("--check", type=float, help="判定单个分数属于哪一段")
    ap.add_argument("--full", type=float, default=BASE_FULL, help="试卷满分，默认 150")
    a = ap.parse_args(argv)

    if a.check is not None:
        b = band_for(a.check, a.full)
        print(json.dumps({"score": a.check, "full": a.full, "band": b["key"],
                          "name": b["name"], "label": b["label"],
                          "fill": b["fill"], "font": b["font"]}, ensure_ascii=False))
        return 0
    if a.legend:
        print("分数段配色：" + legend_text())
        return 0
    print(json.dumps({"bands": BANDS, "none": NONE_BAND, "base_full": BASE_FULL},
                     ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
