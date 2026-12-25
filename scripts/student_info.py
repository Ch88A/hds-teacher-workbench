# -*- coding: utf-8 -*-
"""HDS 学生信息 26 列：导入解析 / 标准模板 / 导出（openpyxl，青绿色风格）。
用法：student_info.py parse --input file --columns cols.json --out parsed.json
      student_info.py template --columns cols.json --out template.xlsx
      student_info.py export --spec spec.json
"""
import sys, os, json, re, unicodedata, csv, io, datetime, argparse
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, Alignment, PatternFill, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

FONT_CN = "微软雅黑"
TEAL = "0E6E76"; TEAL2 = "12808A"; PALE = "EDF7F6"; PALE2 = "F4FAF9"; LINE = "C7E3E0"
DESCS = {
    "_no": "序号，导出时自动编号；导入时忽略。",
    "rollStatus": "学籍，如 在籍 / 借读 / 休学。",
    "name": "学生姓名，必填；按姓名匹配本班名单，名单中没有的学生在确认导入后会新增到班级名单。",
    "gender": "性别：男 / 女（下拉选择）。",
    "idCard": "18 位居民身份证号码，校验位必须正确；与出生日期需一致。",
    "birthDate": "出生日期，建议格式 YYYY-MM-DD；也支持 YYYY/M/D、YYYYMMDD、日期单元格。",
    "age": "年龄，可留空；填写出生日期时按出生日期自动计算，可导入整数。",
    "boarding": "是否住宿：是 / 否（下拉选择）。",
    "smallTable": "小饭桌：是 / 否（下拉选择）。填「是」时小饭桌名称/地址/楼层可在学生信息里补充，不强制。",
    "leftBehind": "留守儿童：是 / 否（下拉选择）。",
    "guardian": "监护人姓名。",
    "relation": "监护人与学生的关系，如 父亲 / 母亲 / 祖父 / 外祖母 等。",
    "guardianPhone": "联系方式（监护人/主要联系人电话），7–20 位数字，可含 +、-、空格或括号。",
    "migrant": "随迁子女：是 / 否（下拉选择）。",
    "economic": "经济困难情况，文本，如 低保家庭 / 建档立卡 / 无。",
    "familySituation": "家庭情况（可多行文本）。",
    "address": "家庭地址。",
    "father": "父亲姓名。",
    "fatherPhone": "父亲电话，7–20 位数字。",
    "fatherIdCard": "父亲身份证号码：18 位；没有可填「无」。",
    "mother": "母亲姓名。",
    "motherPhone": "母亲电话，7–20 位数字。",
    "motherIdCard": "母亲身份证号码：18 位；没有可填「无」。",
    "parentContact": "家长联系电话，7–20 位数字，可另留一个家长联系方式。",
    "cardHolder": "账户名（银行卡持卡人）。",
    "bankCard": "账号（银行卡号），12–19 位数字。",
}
YESNO = {"boarding", "smallTable", "leftBehind", "migrant"}

def norm_header(s):
    s = unicodedata.normalize("NFKC", str(s or ""))
    s = re.sub(r"[（(][^（）()]*[）)]", "", s)
    s = re.sub(r"\s+", "", s)
    s = s.replace("\u3000", "")
    s = s.replace("的", "")
    s = re.sub(r"[*＊:：、，,。.\-_—/\\|【】\[\]\"\'“”‘’ ]+", "", s)
    s = s.replace("与否", "").replace("是否", "") if False else s
    return s.upper()

def load_cols(path):
    with open(path, encoding="utf-8-sig") as f:
        return json.load(f)

def _all_cols_for_import(cols):
    return list(cols) + [
        {'key': 'rollNo', 'label': '学籍号', 'aliases': ['学籍编号', '学生学籍号', '全国学籍号', '国网学籍号', '安徽学籍号', '学籍号码', '学籍ID', '学籍id']},
    ]

def build_alias_map(cols):
    am = {}
    for col in _all_cols_for_import(cols):
        for a in [col.get('label', ''), col.get('key', '')] + list(col.get('aliases') or []):
            n = norm_header(a)
            if n and n not in am: am[n] = col['key']
    return am

def norm_cell(v):
    if v is None: return ''
    if isinstance(v, (datetime.datetime, datetime.date)):
        return v.strftime('%Y-%m-%d')
    if isinstance(v, bool): return '是' if v else '否'
    if isinstance(v, int): return str(v)
    if isinstance(v, float):
        if v.is_integer(): return str(int(v))
        return ('%.6f' % v).rstrip('0').rstrip('.')
    s = str(v).replace('\r\n', '\n').replace('\r', '\n')
    return s.strip()

def read_csv(path):
    raw = open(path, 'rb').read()
    if raw.startswith(b'\xef\xbb\xbf'): raw = raw[3:]
    for enc in ('utf-8-sig', 'utf-8', 'gb18030', 'gbk', 'utf-16'):
        try:
            txt = raw.decode(enc); break
        except Exception: txt = None
    if txt is None: txt = raw.decode('utf-8', errors='replace')
    first = ''
    for ln in txt.splitlines():
        if ln.strip(): first = ln; break
    delim = '\t' if '\t' in first else (';' if first.count(';') > first.count(',') else ',')
    rows = list(csv.reader(io.StringIO(txt), delimiter=delim))
    return rows, 'CSV'

def read_xlsx(path):
    '读取工作簿内全部工作表（最多 12 个）；很多学生信息表把基础信息与学籍/身份证信息放在不同 sheet。'
    wb = load_workbook(path, data_only=True, read_only=True)
    sheets = []; names = []
    for ws in wb.worksheets[:12]:
        names.append(ws.title); rows = []
        for i, row in enumerate(ws.iter_rows(values_only=True)):
            if i > 3000: break
            rows.append([norm_cell(v) for v in row])
        sheets.append(rows)
    return sheets, names

def _header_variants(n):
    out = [n]
    for pre in ('学生本人', '学生', '本人', '该生'):
        if n.startswith(pre) and len(n) > len(pre) + 1: out.append(n[len(pre):])
    for v in list(out):
        for suf in ('详细信息', '基本信息', '信息', '资料'):
            if v.endswith(suf) and len(v) > len(suf) + 1: out.append(v[:-len(suf)])
    return list(dict.fromkeys(out))

def match_header(cell, cols, amap):
    '表头匹配：精确/同义别名优先；再按包含关系做同类型模糊匹配，防止把“学籍号/父亲身份证”误填到别的字段。'
    n = norm_header(cell)
    if not n: return None
    if n in amap: return amap[n]
    variants = _header_variants(n)
    allcols = _all_cols_for_import(cols)
    cands = []
    for col in allcols:
        key = col['key']
        for alias in [col.get('label', '')] + list(col.get('aliases') or []):
            an = norm_header(alias)
            if not an: continue
            for v in variants:
                if v == an: return key
                if len(an) >= 2 and (an in v or v in an):
                    if ('号' in v or '编号' in v) and key == 'rollStatus': continue
                    role = ('父亲' if '父' in v else '') + ('母亲' if '母' in v else '') + ('监护人' if '监护' in v else '') + ('家长' if '家长' in v else '')
                    kl = key.lower()
                    key_role = ('父亲' if '父' in kl else '') + ('母亲' if '母' in kl else '') + ('监护人' if '监护' in kl else '') + ('家长' if '家长' in kl else '')
                    if role and key_role and role != key_role: continue
                    if role and key in ('guardianPhone', 'parentContact') and key_role == '': continue
                    if key == 'guardianPhone' and ('父' in v or '母' in v): continue
                    if key == 'parentContact' and ('父' in v or '母' in v): continue
                    score = min(len(an), len(v)) / float(max(len(an), len(v))) + (0.12 if v.startswith(an) else 0.0)
                    cands.append((score, key, an))
    if not cands: return None
    cands.sort(reverse=True)
    best = cands[0]
    if best[0] < 0.55: return None
    for sc, key, an in cands[1:]:
        if key != best[1] and sc >= best[0] - 0.04: return None
    return best[1]

def _detect_sheet(rows, cols, amap):
    best_i = -1; best_score = 0; best_cols = []
    for i, row in enumerate(rows[:30]):
        cols_i = []
        for j, cell in enumerate(row):
            if not str(cell or '').strip(): continue
            k = match_header(cell, cols, amap)
            if not k: continue
            cols_i.append({'index': j, 'key': k, 'source': str(cell).strip()})
        score = len(set(c['key'] for c in cols_i)) + (3 if any(c['key'] == 'name' for c in cols_i) else 0)
        if score > best_score: best_score = score; best_i = i; best_cols = cols_i
    ok = best_i >= 0 and any(c['key'] == 'name' for c in best_cols) and len(set(c['key'] for c in best_cols)) >= 2
    return ok, best_i, best_cols

def read_rows(path, cols):
    ext = os.path.splitext(path)[1].lower()
    amap = build_alias_map(cols)
    if ext == '.csv':
        sheets = [read_csv(path)[0]]; sheet_names = ['CSV']; fmt = 'csv'
    elif ext in ('.xlsx', '.xlsm'):
        sheets, sheet_names = read_xlsx(path); fmt = 'xlsx'
    elif ext == '.xls':
        try:
            import xlrd
        except Exception:
            raise ValueError('暂不支持旧版 .xls，请在 WPS/Excel 中另存为 .xlsx 或 .csv 后再导入')
        book = xlrd.open_workbook(path); sh = book.sheet_by_index(0); sheet_names = [sh.name]; fmt = 'xls'
        allrows = []
        for r in range(min(sh.nrows, 3000)): allrows.append([norm_cell(sh.cell_value(r, c)) for c in range(sh.ncols)])
        sheets = [allrows]
    else:
        raise ValueError('只支持 .xlsx / .xlsm / .csv（.xls 需另存为 .xlsx）')
    # 每个工作表独立找表头；多个工作表识别到时按姓名合并
    sheet_plans = []
    for si, rows0 in enumerate(sheets):
        ok0, hi, bcols = _detect_sheet(rows0, cols, amap)
        if ok0: sheet_plans.append((si, rows0, hi, bcols))
    if not sheet_plans:
        raise ValueError('没有识别到有效的学生信息表头（需含「学生姓名」及至少 1 个可识别字段）；已尝试同义/同类型表头和全部工作表，请检查表头或使用标准模板')
    merged = {}; order = []; mapped_cols = []; unmapped_cols = []
    for si, rows0, hi, bcols in sheet_plans:
        sn = sheet_names[si] if si < len(sheet_names) else ('Sheet' + str(si + 1))
        header = [norm_cell(x) for x in rows0[hi]]
        key_by_idx = {c['index']: c['key'] for c in bcols}
        idxs_by_key = {}
        for c in bcols: idxs_by_key.setdefault(c['key'], []).append(c['index'])
        for c in bcols:
            mapped_cols.append({'index': c['index'], 'key': c['key'], 'source': header[c['index']] if c['index'] < len(header) else '', 'sheet': sn})
        for j in range(len(header)):
            if j not in key_by_idx and str(header[j]).strip():
                unmapped_cols.append({'index': j, 'source': header[j], 'sheet': sn})
        seen_occ = {}
        for i in range(hi + 1, len(rows0)):
            row = rows0[i]
            vals = {}; raw = {}
            for k, idxs in idxs_by_key.items():
                for j in idxs:
                    v = row[j] if j < len(row) else ''
                    if str(v).strip() != '':
                        vals[k] = v; raw[k] = v; break
            if not any(str(v).strip() for v in vals.values()): continue
            nm = str(vals.get('name') or '').strip()
            if not nm:
                # 保留空姓名行，让导入预览明确报 NAME_REQUIRED，而不是悄悄跳过（多工作表时也各报各的）
                mk = ('__blank__', len(order)); merged[mk] = {'row': i + 1, 'values': vals, 'raw': raw, 'sheet': sn, 'sheets': [sn]}; order.append(mk); continue
            nk = re.sub(r'\s+', '', unicodedata.normalize('NFKC', nm)).upper()
            occ = seen_occ.get(nk, 0); seen_occ[nk] = occ + 1
            mk = (nk, occ)
            if mk not in merged:
                merged[mk] = {'row': i + 1, 'values': {}, 'raw': {}, 'sheet': sn, 'sheets': [sn]}
                order.append(mk)
            tgt = merged[mk]
            if sn not in tgt['sheets']: tgt['sheets'].append(sn)
            for k, v in vals.items():
                if k == 'name':
                    if not tgt['values'].get('name'): tgt['values']['name'] = v
                    continue
                old = tgt['values'].get(k, '')
                if str(old).strip() == '' and str(v).strip() != '':
                    tgt['values'][k] = v; tgt['raw'][k] = raw.get(k, v)
    out_rows = [merged[k] for k in order]
    for rr in out_rows:
        if not rr['raw'].get('name') and rr['values'].get('name'): rr['raw']['name'] = rr['values']['name']
    used_names = [sheet_names[p[0]] for p in sheet_plans]
    primary_sheet = sheet_names[sheet_plans[0][0]]
    primary_header = [norm_cell(x) for x in sheet_plans[0][1][sheet_plans[0][2]]]
    return {'ok': True, 'format': fmt,
            'sheetName': ('多工作表合并：' + '、'.join(str(s) for s in used_names)) if len(sheet_plans) > 1 else primary_sheet,
            'headerRow': sheet_plans[0][2] + 1, 'headers': primary_header,
            'mappedColumns': mapped_cols, 'unmappedColumns': unmapped_cols, 'rows': out_rows,
            'sheetsUsed': [{'name': sheet_names[p[0]], 'headerRow': p[2] + 1, 'mapped': len(p[3]), 'rows': len(p[1]) - p[2] - 1} for p in sheet_plans]}

def style_sheet(ws, cols, data_rows, template=False):
    ncol = len(cols); last = 1 + len(data_rows)
    thin = Side(style="thin", color=LINE)
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    for j, col in enumerate(cols, 1):
        c = ws.cell(row=1, column=j, value=col["label"])
        c.font = Font(name=FONT_CN, size=10.5, bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor=TEAL)
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        c.border = border
        ws.column_dimensions[get_column_letter(j)].width = col.get("width", 12)
    ws.row_dimensions[1].height = 32
    for i, row in enumerate(data_rows):
        r = 2 + i
        fill = PatternFill("solid", fgColor=("F7FCFB" if i % 2 == 0 else "FFFFFF"))
        for j, col in enumerate(cols, 1):
            v = row[j - 1] if j - 1 < len(row) else ""
            c = ws.cell(row=r, column=j, value=v)
            c.font = Font(name=FONT_CN, size=10, color="22353A")
            c.fill = fill; c.border = border; c.number_format = "@"
            wide = bool(col.get("wide"))
            c.alignment = Alignment(horizontal=("left" if wide else "center"), vertical="center", wrap_text=wide)
        ws.row_dimensions[r].height = 22
    # 只有模板才预铺 400 行空白底纹；实际导出（尤其“只下载当前页面”）必须严格只有真实数据行，不能多带 200 个空行
    if template:
        fill_row = 2 + len(data_rows)
        for r in range(fill_row, max(fill_row + 200, 400)):
            fill = PatternFill("solid", fgColor=("F7FCFB" if (r - 2) % 2 == 0 else "FFFFFF"))
            for j in range(1, ncol + 1):
                c = ws.cell(row=r, column=j)
                c.fill = fill; c.border = border; c.font = Font(name=FONT_CN, size=10, color="22353A")
    ws.freeze_panes = "B2"
    ws.auto_filter.ref = f"A1:{get_column_letter(ncol)}{max(last, 2)}"
    for key, formula in [("gender", '"男,女"'), ("boarding", '"是,否"'), ("smallTable", '"是,否"'), ("leftBehind", '"是,否"'), ("migrant", '"是,否"')]:
        for j, col in enumerate(cols, 1):
            if col["key"] == key:
                dv = DataValidation(type="list", formula1=formula, allow_blank=True)
                dv.error = "请选择下拉选项"; dv.errorTitle = "输入有误"; dv.prompt = "请选择 " + col["label"]; dv.promptTitle = col["label"]
                ws.add_data_validation(dv); dv.add(f"{get_column_letter(j)}2:{get_column_letter(j)}1000")
    ws.sheet_view.showGridLines = False
    ws.page_setup.orientation = "landscape"
    ws.sheet_properties.pageSetUpPr.fitToPage = True; ws.page_setup.fitToWidth = 1; ws.page_setup.fitToHeight = 0
    ws.print_title_rows = "1:1"

def add_instructions(wb, cols):
    ws = wb.create_sheet("填写说明")
    ws.sheet_view.showGridLines = False
    ws.column_dimensions["A"].width = 22; ws.column_dimensions["B"].width = 88
    ws.merge_cells("A1:B1")
    c = ws.cell(row=1, column=1, value="学生信息导入模板 · 填写说明")
    c.font = Font(name=FONT_CN, size=16, bold=True, color="FFFFFF"); c.fill = PatternFill("solid", fgColor=TEAL)
    c.alignment = Alignment(horizontal="left", vertical="center", indent=1); ws.row_dimensions[1].height = 34
    notes = ["1. 只需在「学生信息」表第 1 行表头下方填写；不要删除或修改表头。可不按列顺序填写，系统会自动识别表头。",
             "2. 学生姓名必填；按姓名匹配本班名单。名单里没有的学生，确认导入后会新增到班级名单。",
             "3. 带下拉的列（性别、是否住宿、小饭桌、留守儿童、随迁子女）请点单元格右侧箭头选择。",
             "4. 身份证号码、出生日期、电话、银行账号会逐项校验；问题会在导入预览里列出，可选择修改后重导或忽略问题继续导入。",
             "5. 空白单元格不会覆盖已有资料；已有非空资料被新值覆盖时会在预览里提示。",
             "6. 表中有问题的行/字段：忽略问题导入时会跳过无效字段，其余可识别内容照常写入，并给出问题清单。"]
    for i, t in enumerate(notes):
        r = 2 + i; ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=2)
        c = ws.cell(row=r, column=1, value=t); c.font = Font(name=FONT_CN, size=10, color="234D53"); c.fill = PatternFill("solid", fgColor=PALE)
        c.alignment = Alignment(horizontal="left", vertical="center", indent=1, wrap_text=True); ws.row_dimensions[r].height = 24
    hr = 2 + len(notes) + 1
    for j, (t, w) in enumerate([("列名", 22), ("填写说明", 88)], 1):
        c = ws.cell(row=hr, column=j, value=t); c.font = Font(name=FONT_CN, size=10.5, bold=True, color="FFFFFF"); c.fill = PatternFill("solid", fgColor=TEAL2)
        c.alignment = Alignment(horizontal="center", vertical="center"); c.border = Border(bottom=Side(style="thin", color=LINE))
    for i, col in enumerate(cols):
        r = hr + 1 + i
        a = ws.cell(row=r, column=1, value=col["label"]); a.font = Font(name=FONT_CN, size=10, bold=True, color="0F5C65")
        a.fill = PatternFill("solid", fgColor=("F7FCFB" if i % 2 == 0 else "FFFFFF")); a.alignment = Alignment(horizontal="left", vertical="center", indent=1)
        b = ws.cell(row=r, column=2, value=DESCS.get(col["key"], "")); b.font = Font(name=FONT_CN, size=10, color="22353A")
        b.fill = PatternFill("solid", fgColor=("F7FCFB" if i % 2 == 0 else "FFFFFF")); b.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True, indent=1)
        ws.row_dimensions[r].height = 24

def make_template(cols, out):
    wb = Workbook(); ws = wb.active; ws.title = "学生信息"
    style_sheet(ws, cols, [], template=True); add_instructions(wb, cols); wb.save(out)

def make_export(spec):
    cols = spec["columns"]; rows = spec["rows"]; out = spec["out"]
    wb = Workbook(); ws = wb.active; ws.title = "学生信息"
    style_sheet(ws, cols, rows, template=False); add_instructions(wb, cols); wb.save(out)

def main(argv=None):
    ap = argparse.ArgumentParser(); sub = ap.add_subparsers(dest="cmd", required=True)
    p1 = sub.add_parser("parse"); p1.add_argument("--input", required=True); p1.add_argument("--columns", required=True); p1.add_argument("--out", required=True)
    p2 = sub.add_parser("template"); p2.add_argument("--columns", required=True); p2.add_argument("--out", required=True)
    p3 = sub.add_parser("export"); p3.add_argument("--spec", required=True)
    a = ap.parse_args(argv)
    if a.cmd == "parse":
        cols = load_cols(a.columns)
        res = read_rows(a.input, cols)
        with open(a.out, "w", encoding="utf-8") as f: json.dump(res, f, ensure_ascii=False)
        print("OK " + str(len(res["rows"])))
    elif a.cmd == "template":
        make_template(load_cols(a.columns), a.out); print("OK")
    else:
        spec = json.load(open(a.spec, encoding="utf-8")); make_export(spec); print("OK " + str(len(spec.get("rows") or [])))

if __name__ == "__main__":
    try: main()
    except Exception as e:
        print("ERR " + str(e)); sys.exit(2)
