# -*- coding: utf-8 -*-
"""中考说题 AI 课件排版器（使用 making-zhongkao-shuoti 模板与 theme 设计系统）
用法: python shuoti_ai_deck.py <workdir> <slides.json> <src_image> <out.pptx>
workdir 里需已有 scaffold 的 theme.py / deck.py / assets/bg_school.png。
"""
import sys, os, json, math, re, shutil
from PIL import Image, ImageDraw, ImageFont

WORK = os.path.abspath(sys.argv[1])
SLIDES_JSON = sys.argv[2]
SRC_IMG = sys.argv[3] if len(sys.argv) > 3 else ''
OUT = sys.argv[4] if len(sys.argv) > 4 else os.path.join(WORK, 'deck.pptx')
os.chdir(WORK)
sys.path.insert(0, WORK)

import theme
from theme import (slide, block, card, rect, table, textbox, R, P,
                   NAVY, DEEP, INK, BODY, GREEN, CYAN, RED, LIGHT, ZEBRA, LINE, MUTED, FAINT, WHITE,
                   FONT, LATIN, SW, SH, M, CW, PAGE, BLANK, bind)
import deck as skill_deck
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR

prs = Presentation()
theme.bind(prs)

# ---------------- 配图绘制（透明底 PNG，沿用说题配图风格） ----------------
MS = "C:/Windows/Fonts/msyh.ttc"
MSB = "C:/Windows/Fonts/msyhbd.ttc"
CAM = "C:/Windows/Fonts/cambria.ttc"
ITAL = "C:/Windows/Fonts/timesi.ttf"
C_NAVY = (27, 58, 107)
C_INK = (26, 31, 38)
C_GRAY = (107, 114, 128)
C_ACC = (196, 112, 60)
C_GREEN = (62, 124, 104)
C_GRID = (232, 237, 242)
CJK = re.compile("([\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+)")

def F(size, bold=False, math=False):
    if math:
        try:
            return ImageFont.truetype(ITAL, size)
        except Exception:
            return ImageFont.truetype(CAM, size, index=0)
    return ImageFont.truetype(MSB if bold else MS, size)

def _runs(s):
    out = []
    for part in CJK.split(s):
        if part:
            out.append((part, bool(CJK.fullmatch(part))))
    return out

def dtext(d, xy, s, size, color=C_INK, bold=False, math=False, anchor="la"):
    s = str(s)
    runs = _runs(s)
    if not runs:
        return
    fonts = [(seg, F(size, bold, math=(not is_cjk and math)), is_cjk) for seg, is_cjk in runs]
    widths = [f.getlength(seg) for seg, f, _ in fonts]
    total = sum(widths)
    x, y = xy
    if anchor[0] == "m":
        x -= total / 2
    elif anchor[0] == "r":
        x -= total
    base = "a" if anchor[1] == "a" else anchor[1]
    for (seg, f, _), wseg in zip(fonts, widths):
        d.text((x, y), seg, font=f, fill=color, anchor="l" + base)
        x += wseg

def darrow(d, p, q, color=C_INK, w=3, head=14):
    d.line([p, q], fill=color, width=w)
    ang = math.atan2(q[1] - p[1], q[0] - p[0])
    for s in (0.45, -0.45):
        x = q[0] - head * math.cos(ang - s)
        y = q[1] - head * math.sin(ang - s)
        d.line([(x, y), q], fill=color, width=w)

def fig_parabola(a, b, c, pts, xr, yr, out, W=1800, H=1200, title=None, roots=False):
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    L, R, T, B = 150, W - 90, 70, H - 120
    def X(x): return L + (x - xr[0]) / (xr[1] - xr[0]) * (R - L)
    def Y(y): return B - (y - yr[0]) / (yr[1] - yr[0]) * (B - T)
    for gx in range(int(math.ceil(xr[0])), int(xr[1]) + 1):
        d.line([(X(gx), T), (X(gx), B)], fill=C_GRID, width=2)
    for gy in range(int(math.ceil(yr[0])), int(yr[1]) + 1):
        d.line([(L, Y(gy)), (R, Y(gy))], fill=C_GRID, width=2)
    ox, oy = X(0), Y(0)
    darrow(d, (L - 40, oy), (R + 30, oy), C_INK, 3)
    darrow(d, (ox, B + 40), (ox, T - 30), C_INK, 3)
    dtext(d, (R + 26, oy + 8), "x", 34, C_INK, math=True)
    dtext(d, (ox + 12, T - 46), "y", 34, C_INK, math=True)
    dtext(d, (ox - 34, oy + 10), "O", 30, C_INK, math=True)
    xs = [xr[0] + i * (xr[1] - xr[0]) / 600.0 for i in range(601)]
    ys = [a * x * x + b * x + c for x in xs]
    d.line([(X(x), Y(y)) for x, y in zip(xs, ys)], fill=C_NAVY, width=6, joint="curve")
    for p in pts:
        x, y = p[0], p[1]
        lab = p[2] if len(p) > 2 else ""
        col = p[3] if len(p) > 3 else C_ACC
        if yr[0] < y < yr[1]:
            d.line([(X(x), Y(y)), (X(x), oy)], fill=(200, 200, 200), width=2)
        d.ellipse([X(x) - 11, Y(y) - 11, X(x) + 11, Y(y) + 11], fill=col, outline=(255, 255, 255), width=2)
        if lab:
            dx, dy = p[4] if len(p) > 4 else (14, -44)
            dtext(d, (X(x) + dx, Y(y) + dy), lab, 34, col, bold=True, math=True)
    if roots:
        D = b * b - 4 * a * c
        if D >= 0:
            for r in ((-b - math.sqrt(D)) / (2 * a), (-b + math.sqrt(D)) / (2 * a)):
                d.ellipse([X(r) - 8, oy - 8, X(r) + 8, oy + 8], fill=C_GREEN)
    if title:
        dtext(d, (L, 18), title, 40, C_NAVY, bold=True)
    im.save(out)

def fig_numberline(intervals, out, W=1800, H=420, xr=(-6, 7), marks=None, title=None):
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    L, R, base = 90, W - 90, H - 150
    def X(x): return L + (x - xr[0]) / (xr[1] - xr[0]) * (R - L)
    darrow(d, (L - 30, base), (R + 30, base), C_INK, 3)
    for t in range(int(math.ceil(xr[0])), int(xr[1]) + 1):
        d.line([(X(t), base - 10), (X(t), base + 10)], fill=C_INK, width=2)
        dtext(d, (X(t), base + 16), str(t), 26, C_GRAY, math=True, anchor="ma")
    for (p, q, lp, rp) in intervals:
        d.line([(X(p), base), (X(q), base)], fill=C_ACC, width=14)
        for v, closed in ((p, lp == "["), (q, rp == "]")):
            r0 = 15
            if closed:
                d.ellipse([X(v) - r0, base - r0, X(v) + r0, base + r0], fill=C_NAVY, outline=(255, 255, 255), width=2)
            else:
                d.ellipse([X(v) - r0, base - r0, X(v) + r0, base + r0], fill=(255, 255, 255), outline=C_NAVY, width=4)
    if marks:
        for mi, (v, lab, col) in enumerate(marks):
            up = 44 if mi % 2 else 0
            d.line([(X(v), base), (X(v), base - 90 - up)], fill=col, width=3)
            dtext(d, (X(v), base - 124 - up), lab, 27, col, bold=True, math=True, anchor="ma")
    if title:
        dtext(d, (L, 16), title, 34, C_NAVY, bold=True)
    im.save(out)

def fig_bars(cats, vals, out, W=1500, H=1000, title="", color=C_NAVY):
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    L, R, T, B = 140, W - 60, 110, H - 150
    vmax = max(vals) * 1.25 or 1
    for i in range(0, int(vmax) + 2):
        y = B - (i / vmax) * (B - T)
        d.line([(L, y), (R, y)], fill=C_GRID, width=2)
        dtext(d, (L - 24, y), str(i), 26, C_GRAY, math=True, anchor="rm")
    n = len(cats)
    step = (R - L) / n
    bw = step * 0.46
    for i, (cat, v) in enumerate(zip(cats, vals)):
        cx = L + step * (i + 0.5)
        y = B - (v / vmax) * (B - T)
        d.rectangle([cx - bw / 2, y, cx + bw / 2, B], fill=color)
        dtext(d, (cx, y - 46), str(v), 30, color, bold=True, math=True, anchor="ma")
        dtext(d, (cx, B + 22), cat, 26, C_INK, anchor="ma")
    if title:
        dtext(d, (L, 26), title, 36, C_NAVY, bold=True)
    im.save(out)

FIG_N = [0]
def draw_fig(fg, tag=""):
    if not fg or not isinstance(fg, dict):
        return None
    t = fg.get("type")
    FIG_N[0] += 1
    out = os.path.join(WORK, "assets", "_fig_%s%02d.png" % (tag, FIG_N[0]))
    try:
        if t == "parabola":
            a = float(fg.get("a")); b = float(fg.get("b")); c = float(fg.get("c"))
            pts = []
            for p in (fg.get("pts") or []):
                x, y = float(p[0]), float(p[1])
                if abs(a * x * x + b * x + c - y) > 0.8:
                    continue
                lab = p[2] if len(p) > 2 else ""
                col = (int(p[3]), int(p[4]), int(p[5])) if len(p) > 5 else C_ACC
                off = (int(p[6]), int(p[7])) if len(p) > 7 else (12, -44)
                pts.append([x, y, lab, col, off])
            fig_parabola(a, b, c, pts, fg.get("xr", [-6, 5]), fg.get("yr", [-10, 9]), out,
                         title=fg.get("title"), roots=bool(fg.get("roots")))
        elif t == "numberline":
            iv = [[float(i[0]), float(i[1]), i[2], i[3]] for i in (fg.get("intervals") or [])]
            marks = []
            for m in (fg.get("marks") or []):
                col = C_NAVY
                if len(m) > 2 and isinstance(m[2], str) and "," in m[2]:
                    col = tuple(int(v) for v in m[2].split(","))
                marks.append([float(m[0]), m[1], col])
            fig_numberline(iv, out, xr=tuple(fg.get("xr", [-6, 7])), marks=marks, title=fg.get("title"))
        elif t == "bars":
            fig_bars(fg.get("cats") or [], [float(v) for v in (fg.get("vals") or [])], out, title=fg.get("title", ""))
        else:
            return None
        return out if os.path.exists(out) else None
    except Exception:
        return None

# ---------------- 排版辅助 ----------------
def fit_picture(s, path, x, y, w, h, align='center'):
    try:
        iw, ih = Image.open(path).size
    except Exception:
        return 0
    ar = float(iw) / float(ih or 1)
    if ar >= float(w) / float(h):
        pw, ph = float(w), float(w) / ar
    else:
        ph, pw = float(h), float(h) * ar
    px = x + (w - pw) / 2 if align == 'center' else x
    py = y + (h - ph) / 2
    s.shapes.add_picture(path, Inches(px), Inches(py), width=Inches(pw), height=Inches(ph))
    return ph

def lead_text(s, text, y=1.28, size=12.5, color=BODY, width=None):
    t = str(text or '').strip()
    if not t:
        return 0.0
    w = width or CW
    lines = max(1, int(math.ceil(len(t) / 56.0)))
    h = min(0.9, max(0.30, lines * 0.29 + 0.06))
    textbox(s, M, y, w, h, [P(R(t, size=size, color=color), size=size, line=1.42)])
    return h

def bullet_paras(items, size=13, color=INK, gap=6, line=1.45, mark='▪ '):
    out = []
    for b in items:
        out.append(P(R(mark, size=size, color=GREEN, bold=True), R(str(b), size=size, color=color),
                     size=size, line=line, after=gap))
    return out

def numbered(s, x, y, w, h, items, size=14, start=0):
    if not items:
        return
    ps = []
    for i, b in enumerate(items):
        ps.append(P(R("%02d  " % (start + i + 1), size=size, bold=True, color=GREEN, latin=FONT),
                     R(str(b), size=size, color=INK), size=size, line=1.5, after=7))
    textbox(s, x, y, w, max(0.4, h), ps)

def tip_bar(s, tip):
    t = str(tip or '').strip()
    if not t:
        return
    rect(s, M, 6.18, CW, 0.44, fill=RGBColor(0xF2, 0xF6, 0xFA), line=LINE, lw=0.75, radius=0.16)
    rect(s, M, 6.18, 0.055, 0.44, fill=GREEN)
    textbox(s, M + 0.22, 6.18, CW - 0.38, 0.44,
            [P(R("一句话：", size=11.5, bold=True, color=GREEN), R(t, size=11.5, color=INK), size=11.5, line=1.2)],
            anchor=MSO_ANCHOR.MIDDLE)

NOTES = []

def add_note(s, txt):
    NOTES.append(str(txt or ''))

# ---------------- 各版式 ----------------
def render_twocol(s, pg):
    left = pg.get('left') or {}
    right = pg.get('right') or {}
    if not left and not right:
        return render_content(s, pg)
    y = 1.42
    h = 4.64
    xs = [M, 6.96]
    for i, blk in enumerate([left, right]):
        if not blk:
            continue
        ps = []
        for ptxt in (blk.get('paras') or []):
            ps.append(P(R(str(ptxt), size=15.5, color=BODY), size=15.5, line=1.58, after=9))
        for b in (blk.get('bullets') or []):
            ps.append(P(R('▪ ', size=14.5, color=GREEN, bold=True), R(str(b), size=14.5, color=INK), size=14.5, line=1.5, after=7))
        if not ps:
            ps = [P(R('本题未涉及', size=14, color=MUTED), size=14)]
        block(s, xs[i], y, 5.65, h, str(blk.get('head') or ''), ps, rule=True, head_size=18)

def render_cards(s, pg, is_errors=False):
    cards = pg.get('cards') or []
    if not cards:
        return render_content(s, pg)
    n = len(cards)
    y0 = 1.48
    lead = pg.get('para') or ''
    if lead:
        lh = lead_text(s, lead, 1.28, 12.5)
        y0 = 1.36 + lh + 0.12
    accents = [RED, GREEN, NAVY, CYAN] if is_errors else [GREEN, CYAN, NAVY, RED]
    def cfield(cd):
        return str(cd.get('t') or cd.get('title') or ''), str(cd.get('d') or cd.get('body') or '')
    if n == 3 and not is_errors:
        # 三条横条：序号/标题在左，说明在右，整页铺满
        gap = 0.18
        rh = min(1.34, (6.02 - y0 - 2 * gap) / 3)
        for i, cd in enumerate(cards):
            t, d = cfield(cd)
            x, y, w = M, y0 + i * (rh + gap), CW
            accent = accents[i % len(accents)]
            rect(s, x, y, w, rh, fill=LIGHT, line=LINE, lw=0.75)
            rect(s, x, y, 0.07, rh, fill=accent)
            textbox(s, x + 0.24, y + 0.14, 0.55, 0.34,
                    [P(R('%02d' % (i + 1), size=15, bold=True, color=accent, latin=FONT), size=15)])
            textbox(s, x + 0.86, y + 0.12, 2.35, rh - 0.20,
                    [P(R(t, size=16, bold=True, color=INK), size=16, line=1.25)], anchor=MSO_ANCHOR.MIDDLE)
            textbox(s, x + 3.22, y + 0.12, w - 3.42, rh - 0.20,
                    [P(R(d, size=13.2, color=BODY), size=13.2, line=1.52)], anchor=MSO_ANCHOR.MIDDLE)
        return
    if n == 4:
        cols, rows_n = 2, 2
        gapx, gapy = 0.20, 0.16
        cw = (CW - gapx) / 2
        ch = min(2.18, (5.96 - y0 - gapy) / 2)
    elif n <= 2:
        cols, rows_n = n, 1
        gapx, gapy = 0.20, 0.16
        cw = (CW - (n - 1) * gapx) / n
        ch = min(3.2, 6.02 - y0)
    else:
        cols, rows_n = 3, 2
        gapx, gapy = 0.18, 0.14
        cw = (CW - 2 * gapx) / 3
        ch = (6.02 - y0 - gapy) / 2
    body_size = 13.5 if ch >= 2.7 else (12.8 if ch >= 2.0 else 11.8)
    for i, cd in enumerate(cards):
        col = i % cols
        row = i // cols
        x = M + col * (cw + gapx)
        y = y0 + row * (ch + gapy)
        t, d = cfield(cd)
        accent = accents[i % len(accents)]
        rect(s, x, y, cw, ch, fill=LIGHT, line=LINE, lw=0.75)
        rect(s, x, y, cw, 0.05, fill=accent)
        textbox(s, x + 0.22, y + 0.14, cw - 0.44, 0.26,
                [P(R('%02d' % (i + 1), size=11.5, bold=True, color=accent, latin=FONT), size=11.5, line=1.1)])
        textbox(s, x + 0.22, y + 0.42, cw - 0.42, 0.38,
                [P(R(t, size=15.5 if ch >= 2.6 else 14.5, bold=True, color=INK), size=15.5 if ch >= 2.6 else 14.5, line=1.2)])
        textbox(s, x + 0.22, y + 0.86, cw - 0.42, ch - 0.98,
                [P(R(d, size=body_size, color=BODY), size=body_size, line=1.52)])



def render_table(s, pg):
    head = [str(x) for x in (pg.get('head') or [])]
    rows0 = pg.get('rows') or []
    rows = [[str(c) for c in r] for r in rows0]
    if not rows:
        return render_content(s, pg)
    ncol = max([len(head)] + [len(r) for r in rows])
    head = head + [''] * (ncol - len(head))
    rows = [r + [''] * (ncol - len(r)) for r in rows]
    y = 1.44
    lead = pg.get('para') or ''
    if lead:
        lh = lead_text(s, lead, 1.28, 12)
        y = 1.34 + lh + 0.10
    nr = len(rows)
    maxh = 6.04 - y
    head_h = 0.48
    row_h = (maxh - head_h) / max(1, nr)
    row_h = max(0.52, min(1.02, row_h))
    if row_h * nr + head_h > maxh + 0.02:
        row_h = max(0.44, (maxh - head_h) / max(1, nr))
    # 行数少时把表格在正文区里上下居中，避免下面一大块空白
    try:
        y = y + max(0.0, (6.04 - y - (head_h + row_h * nr)) * 0.42)
    except Exception:
        pass
    if ncol == 5:
        col_w = [1.60, 2.35, 2.80, 2.55, 2.60]
    elif ncol == 4:
        col_w = [1.45, 3.00, 3.85, 3.60]
    elif ncol == 3:
        col_w = [2.15, 4.90, 4.85]
    elif ncol == 2:
        col_w = [3.40, 8.50]
    else:
        col_w = [1.0] * ncol
    tot = sum(col_w) or 1
    col_w = [w * CW / tot for w in col_w]
    size = 13 if nr <= 5 else 12
    table(s, M, y, CW, [head] + rows, col_w, head_h=head_h, row_h=row_h, size=size, head_size=13)

def render_stem(s, pg):
    img = STEM_IMG
    cards = pg.get('cards') or []
    bullets = pg.get('bullets') or []
    y = 1.40
    if img and os.path.exists(img):
        ph = fit_picture(s, img, M, 1.38, CW, 2.55)
        y = 1.38 + ph + 0.16
    else:
        if pg.get('para'):
            lh = lead_text(s, pg.get('para'), y, 13)
            y += lh + 0.12
    if cards:
        n = len(cards)
        gapx = 0.18
        cw = (CW - (n - 1) * gapx) / n
        ch = min(1.55, max(0.95, 6.04 - y))
        for i, cd in enumerate(cards):
            x = M + i * (cw + gapx)
            t = str(cd.get('t') or cd.get('title') or '')
            d = str(cd.get('d') or cd.get('body') or '')
            accent = [GREEN, CYAN, RED][i % 3]
            rect(s, x, y, cw, ch, fill=LIGHT, line=LINE, lw=0.75)
            rect(s, x, y, cw, 0.05, fill=accent)
            textbox(s, x + 0.18, y + 0.15, cw - 0.36, 0.30,
                    [P(R(t, size=13, bold=True, color=INK), size=13, line=1.2)], anchor=MSO_ANCHOR.MIDDLE)
            textbox(s, x + 0.18, y + 0.50, cw - 0.36, ch - 0.60,
                    [P(R(d, size=11.5, color=BODY), size=11.5, line=1.38)])
        y += ch + 0.10
    if bullets and y < 5.95 and not cards:
        half = (len(bullets) + 1) // 2
        textbox(s, M, y, 5.8, 6.06 - y, bullet_paras(bullets[:half], 12.5))
        textbox(s, M + 6.1, y, 5.8, 6.06 - y, bullet_paras(bullets[half:], 12.5))

def render_figure(s, pg, figpath):
    para = pg.get('para') or ''
    bullets = pg.get('bullets') or []
    if not figpath:
        return render_content(s, pg)
    try:
        iw, ih = Image.open(figpath).size
        ar = float(iw) / float(ih or 1)
    except Exception:
        ar = 1.5
    if ar >= 2.35:
        ph = fit_picture(s, figpath, M, 1.40, CW, 2.70)
        y = 1.40 + ph + 0.14
        if para:
            lines = max(1, int(math.ceil(len(para) / 52.0)))
            h = min(1.15, max(0.40, lines * 0.30 + 0.08))
            textbox(s, M, y, CW, h, [P(R(para, size=13, color=BODY), size=13, line=1.48)])
            y += h + 0.10
        if bullets and y < 6.0:
            if len(bullets) > 2:
                half = (len(bullets) + 1) // 2
                textbox(s, M, y, 5.8, 6.06 - y, bullet_paras(bullets[:half], 12.5))
                textbox(s, M + 6.1, y, 5.8, 6.06 - y, bullet_paras(bullets[half:], 12.5))
            else:
                textbox(s, M, y, CW, 6.06 - y, bullet_paras(bullets, 13))
    else:
        fit_picture(s, figpath, M, 1.42, 6.0, 4.60)
        ps = []
        if para:
            ps.append(P(R(para, size=13.5, color=BODY), size=13.5, line=1.5, after=8))
        for b in bullets:
            ps.append(P(R('▪ ', size=13, color=GREEN, bold=True), R(str(b), size=13, color=INK), size=13, line=1.45, after=6))
        if ps:
            block(s, 7.02, 1.42, 5.60, 4.60, str(pg.get('side_head') or '思路与结论'), ps, rule=True, head_size=16)

def render_content(s, pg):
    para = pg.get('para') or ''
    bullets = pg.get('bullets') or []
    y = 1.46
    if para:
        lines = max(1, int(math.ceil(len(para) / 50.0)))
        h = min(2.35, max(0.70, lines * 0.35 + 0.36))
        rect(s, M, y, CW, h, fill=LIGHT, line=LINE, lw=0.75)
        rect(s, M, y, 0.06, h, fill=GREEN)
        textbox(s, M + 0.26, y + 0.15, CW - 0.48, h - 0.24,
                [P(R(para, size=15, color=INK), size=15, line=1.58)])
        y += h + 0.20
    avail = 6.04 - y
    if not bullets:
        return
    if len(bullets) in (2, 3, 4) and avail > 1.6:
        # 要点横条：序号 + 一句话，铺满正文区
        gap = 0.14
        row_h = max(0.56, min(1.25, (avail - (len(bullets) - 1) * gap) / len(bullets)))
        total = len(bullets) * row_h + (len(bullets) - 1) * gap
        y += max(0.0, (avail - total) / 2)
        accents = [GREEN, CYAN, NAVY, RED]
        for i, b in enumerate(bullets):
            yy = y + i * (row_h + gap)
            accent = accents[i % len(accents)]
            rect(s, M, yy, CW, row_h, fill=WHITE, line=LINE, lw=0.75)
            rect(s, M, yy, 0.065, row_h, fill=accent)
            textbox(s, M + 0.20, yy, 0.60, row_h,
                    [P(R('%02d' % (i + 1), size=15, bold=True, color=accent, latin=FONT), size=15)],
                    anchor=MSO_ANCHOR.MIDDLE)
            textbox(s, M + 0.86, yy + 0.06, CW - 1.04, row_h - 0.12,
                    [P(R(str(b), size=14.5, color=INK), size=14.5, line=1.42)],
                    anchor=MSO_ANCHOR.MIDDLE)
    elif len(bullets) >= 4 and avail > 2.0:
        half = (len(bullets) + 1) // 2
        numbered(s, M, y, 5.82, avail, bullets[:half], 13.5, 0)
        numbered(s, M + 6.08, y, 5.82, avail, bullets[half:], 13.5, half)
    else:
        numbered(s, M, y, CW, avail, bullets, 14.5 if len(bullets) <= 2 else 13.5, 0)


def render_cover(s, sp):
    rect(s, M, 1.42, 0.065, 1.60, fill=GREEN)
    textbox(s, M + 0.24, 1.30, 7.2, 0.36,
            [P(R(SUBJ_TAG, size=15, bold=True, color=GREEN), size=15)])
    title = str(sp.get('title') or ('中考' + (SUBJECT_NAME if SUBJECT_NAME != '通用' else '') + ' · 说题'))
    tsize = 40 if len(title) <= 10 else (34 if len(title) <= 15 else 30)
    textbox(s, M + 0.24, 1.74, 7.2, 1.55,
            [P(R(title, size=tsize, bold=True, color=DEEP), size=tsize, line=1.18)],
            anchor=MSO_ANCHOR.TOP, latin=FONT)
    sub = str(sp.get('subtitle') or '')
    if sub:
        textbox(s, M + 0.24, 3.36, 7.2, 0.86,
                [P(R(sub, size=16.5, color=RGBColor(0x5A, 0x65, 0x70)), size=16.5, line=1.42)])
    st = str(sp.get('structure') or '')
    if st:
        rect(s, M + 0.24, 4.32, 0.055, 0.78, fill=GREEN)
        textbox(s, M + 0.46, 4.30, 7.0, 0.86,
                [P(R('主线：', size=14, bold=True, color=GREEN), R(st, size=14, color=GREEN), size=14, line=1.48)])
    meta = str(sp.get('meta') or '')
    if meta:
        textbox(s, M + 0.24, 5.66, 7.0, 0.38, [P(R(meta, size=13.5, color=MUTED), size=13.5)])
    figp = COVER_FIG or STEM_IMG
    if figp and os.path.exists(figp):
        fit_picture(s, figp, 8.02, 1.20, 4.62, 4.55)

def render_section(s, idx, title, subtitle):
    rect(s, 0, 0, SW, SH, fill=NAVY)
    rect(s, 0, 0, 0.18, SH, fill=GREEN)
    textbox(s, 1.15, 2.22, 5.0, 0.95,
            [P(R('%02d' % idx, size=54, bold=True, color=RGBColor(0x6F, 0x93, 0xC4), latin=FONT), size=54)])
    textbox(s, 1.15, 3.28, 10.6, 0.85, [P(R(title, size=36, bold=True, color=WHITE), size=36)])
    rect(s, 1.18, 4.30, 1.30, 0.07, fill=GREEN)
    textbox(s, 1.15, 4.56, 10.4, 0.80,
            [P(R(subtitle, size=16, color=RGBColor(0xC9, 0xD7, 0xE8)), size=16, line=1.5)])
    textbox(s, 11.50, 6.98, 1.0, 0.28,
            [P(R('%02d' % PAGE['n'], size=10, color=RGBColor(0x9D, 0xB8, 0xDC), latin=FONT), size=10)], latin=FONT)

def render_closing(s, sp):
    rect(s, 0, 0, SW, SH, fill=NAVY)
    rect(s, 0, 0, 0.18, SH, fill=GREEN)
    textbox(s, 1.15, 2.42, 10.0, 0.42,
            [P(R('T H A N K S', size=15, bold=True, color=RGBColor(0x9D, 0xB8, 0xDC), latin=FONT), size=15)])
    textbox(s, 1.15, 2.90, 10.5, 1.05, [P(R('感谢聆听', size=46, bold=True, color=WHITE), size=46)])
    sub = str(sp.get('subtitle') or sp.get('structure') or '')
    if sub:
        textbox(s, 1.18, 4.40, 10.2, 0.90,
                [P(R(sub, size=18, color=RGBColor(0xD3, 0xDF, 0xEF)), size=18, line=1.5)])
    textbox(s, 1.18, 6.25, 8.0, 0.34,
            [P(R(SUBJ_TAG, size=12, color=RGBColor(0x9D, 0xB8, 0xDC)), size=12)])
    textbox(s, 11.50, 6.98, 1.0, 0.28,
            [P(R('%02d' % PAGE['n'], size=10, color=RGBColor(0x9D, 0xB8, 0xDC), latin=FONT), size=10)], latin=FONT)

# ---------------- 主流程 ----------------
spec = json.load(open(SLIDES_JSON, encoding='utf-8'))
SUBJECT_NAME = str(spec.get('subject') or '通用').strip() or '通用'
SUBJ_TAG = ('初中' + SUBJECT_NAME + ' · 中考说题') if SUBJECT_NAME != '通用' else '初中 · 中考说题'
STEM_IMG = ''
if SRC_IMG and os.path.exists(SRC_IMG):
    ext = os.path.splitext(SRC_IMG)[1] or '.png'
    STEM_IMG = os.path.join(WORK, 'assets', '_stem' + ext)
    try:
        shutil.copyfile(SRC_IMG, STEM_IMG)
    except Exception:
        STEM_IMG = ''
COVER_FIG = draw_fig(spec.get('cover_fig'), 'cover') if spec.get('cover_fig') else None

# 参考《锐角三角函数真题研究》专题的五大板块命名；section 键仍沿用旧键，保证旧 slides.json 兼容。
SECTIONS = [
    ('立题', '课标与考点', '课标要求 · 高频考点 · 命题定位'),
    ('考情', '考情分析', '真题档案 · 命题趋势 · 条件解码'),
    ('解题', '真题深度解读', '原题呈现 · 多解拆解 · 规范评分'),
    ('变式', '常考模型与变式', '模型提炼 · 条件变化 · 迁移应用'),
    ('收束', '易错与备考', '易错剖析 · 分层作业 · 提分策略'),
]
SEC_KEY = {'立题': '立题', '考情': '考情', '解题': '解题', '变式': '变式', '收束': '收束',
           '反思': '收束', '小结': '收束', '易错': '变式', '作业': '收束', '板书': '收束'}
def norm_sec(x):
    s0 = str(x or '').strip()
    for k, v in SEC_KEY.items():
        if k in s0:
            return v
    return '解题'

pages = [p for p in (spec.get('pages') or []) if isinstance(p, dict)]
for p in pages:
    p['_sec'] = norm_sec(p.get('section') or p.get('key'))
used = [s for s in SECTIONS if any(p['_sec'] == s[0] for p in pages)]
if not used:
    used = SECTIONS
sec_notes = spec.get('section_notes') or {}

# 1 封面
s = slide()
render_cover(s, spec)
add_note(s, spec.get('note') or ('【约 20 秒】开场只讲一句：' + (spec.get('structure') or spec.get('title') or '中考说题')))

# 2 目录
s = slide('课 件 目 录')
textbox(s, 9.5, 0.52, 2.7, 0.3, [P(R('C O N T E N T S', size=12, color=MUTED, latin=FONT), size=12)])
pos = [(0.83, 1.78), (4.86, 1.78), (8.89, 1.78), (0.83, 4.34), (4.86, 4.34), (8.89, 4.34)]
for i, (key, t, default_desc) in enumerate(used):
    x, y = pos[i % 6]
    rect(s, x, y, 3.61, 2.02, fill=LIGHT, line=LINE, lw=0.75)
    rect(s, x, y, 3.61, 0.06, fill=NAVY)
    textbox(s, x + 0.20, y + 0.38, 0.86, 0.66,
            [P(R('%02d' % (i + 1), size=30, bold=True, color=RGBColor(0xC2, 0xCF, 0xE0), latin=FONT), size=30)])
    textbox(s, x + 1.02, y + 0.42, 2.42, 0.66,
            [P(R(t, size=16, bold=True, color=INK), size=16, line=1.25)])
    desc = str(sec_notes.get(key) or default_desc)
    textbox(s, x + 0.20, y + 1.18, 3.24, 0.78,
            [P(R(desc, size=12, color=BODY), size=12, line=1.34)])
# 第 6 格：主线
if len(used) < 6:
    x, y = pos[5]
    rect(s, x, y, 3.61, 2.02, fill=NAVY)
    rect(s, x, y, 3.61, 0.06, fill=GREEN)
    textbox(s, x + 0.22, y + 0.30, 3.18, 0.30,
            [P(R('本 题 主 线', size=11.5, bold=True, color=RGBColor(0x9D, 0xB8, 0xDC), latin=FONT), size=11.5)])
    textbox(s, x + 0.22, y + 0.72, 3.18, 1.15,
            [P(R(str(spec.get('structure') or ''), size=12.5, color=WHITE), size=12.5, line=1.48)])
add_note(s, '【约 20 秒】报一遍五个板块，说明后面有变式与反思，不是只讲一道题。')

# 正文：按五段分组，先放分节页
page_no = 0
for si, (key, sec_title, sec_sub) in enumerate(used, 1):
    s = slide()
    render_section(s, si, sec_title, sec_sub)
    add_note(s, '【约 10 秒】过渡到「' + key + '」。')
    for pg in [p for p in pages if p['_sec'] == key]:
        page_no += 1
        layout = str(pg.get('layout') or pg.get('kind') or 'content').lower()
        s = slide(str(pg.get('title') or ''))
        kicker = str(pg.get('kicker') or '')
        if kicker:
            textbox(s, 3.10, 0.86, 9.35, 0.26, [P(R(kicker, size=11.5, color=MUTED), size=11.5)])
        if layout == 'twocol':
            render_twocol(s, pg)
        elif layout == 'cards':
            render_cards(s, pg)
        elif layout == 'errors':
            render_cards(s, pg, is_errors=True)
        elif layout == 'table':
            render_table(s, pg)
        elif layout == 'stem':
            render_stem(s, pg)
        elif layout == 'figure':
            fp = draw_fig(pg.get('fig'), 'p%d' % page_no) if pg.get('fig') else None
            render_figure(s, pg, fp)
        else:
            render_content(s, pg)
        tip_bar(s, pg.get('tip'))
        nt = pg.get('note') or ('【约 40 秒】' + (pg.get('tip') or pg.get('title') or ''))
        add_note(s, nt)

# 结尾
s = slide()
render_closing(s, spec.get('closing') or {})
add_note(s, '【约 10 秒】致谢，回到主线一句话收束。')

os.makedirs(os.path.dirname(os.path.abspath(OUT)) or '.', exist_ok=True)
prs.save(OUT)
try:
    for sl, nt in zip(prs.slides, NOTES):
        if nt:
            sl.notes_slide.notes_text_frame.text = nt
    prs.save(OUT)
except Exception:
    pass
try:
    skill_deck.inject_background(OUT, os.path.join(WORK, 'assets', 'bg_school.png'))
except Exception as e:
    print('BG_WARN', str(e)[:120])
n_slides = len(prs.slides)
print('OK %d' % n_slides)
issues = []
try:
    issues = skill_deck.check_overflow(OUT) or []
except Exception as e:
    print('CHECK_WARN', str(e)[:120])
print('OVERFLOW %d' % len(issues))
for it in issues[:8]:
    print('OV', str(it)[:150])
