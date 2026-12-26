/**
 * HDS教师工作台（my-workbench）· 宿主半 v0.2
 *
 * 职责
 *   1. 读写 <工作区>/teaching/my-workbench/data.json（班级/课程/考试/错题库/分析记录）
 *   2. 开接口给面板用：/my-workbench/api/*
 *   3. 注册工具，让 AI 能在对话里记名单、记课、存考试成绩、建错题库
 *   4. 「学情分析」：收上传文件 → 开新会话把任务交给 AI → 记录产物目录
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, readdirSync, statSync, copyFileSync, rmSync, renameSync, realpathSync, cpSync } from 'node:fs';
import { join, dirname, extname, basename, resolve, relative, isAbsolute } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, createHash, scryptSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { getLicenseStatus, saveStoredLicenseKey } from './license.mjs';
import { sealBackup, openBackup } from './backup-crypto.mjs';
import { checkOfficialIntegrity } from './integrity.mjs';
import { AI_LESSON_FILL_PY, STUDENT_OVERVIEW_PY, OCR_PY, LESSON_AUTO_PY, FOURRATE_PY, WINOCR_PS1, GEN_PRACTICE_PY, LESSON_PY, PPTX_DRAFT_PY, ANA_CHECK_PY, FOURRATE_PDF_PY, PPTX_TEXT_PY, SHUOTI_TEXT_PY, EXPORT_PY, SHUOTI_IMG_PY, DPAPI_UNWRAP_PS, DPAPI_WRAP_PS, WINOCR_PREP_PY } from './python-scripts.mjs';
import { STUDENT_INFO_COLUMNS, STUDENT_OVERVIEW_COLUMNS, STUDENT_PROFILE_LABELS, STUDENT_PROFILE_LIMITS, STUDENT_PROFILE_CORE_FIELDS, STUDENT_PHONE_FIELDS, STUDENT_SMALLTABLE_FIELDS, STUDENT_PROFILE_EXTRA_FIELDS } from './student-columns.mjs';
import { WB_RUNTIME_PACKAGES, TEACHER_AVATAR_GROUPS, SHEETS_JOB, WB_SUBJECT_ALIASES, WB_COMMON_SUBJECTS, PALETTE, WB_CN_NUM, WB_LESSON_TEMPLATE_SHA256, WB_LOOPBACK_HOSTS, WB_INSTALL_COUNTER_KEY, WB_INSTALL_COUNTER_BASE, UPDATE_REPO, CUSTOM_AVATAR_RE, WB_PREP_SEEDS } from './constants.mjs';
import { loginQitian, listQitianExams, fetchQitianScores, fetchPaperImages, fetchItemStats, qitianState, fetchQitianTeacherProfile } from './qitian.mjs';

/** 班级名拆成 { 年级, 班号 }：支持小学/初中/高中，如「三（1）班」「3年级1班」「九年级6班」「高一(2)班」；兼容「九（6）」「6班」。 */

function wbNumToken(tok) {
  const t = String(tok || '').trim();
  if (/^\d+$/.test(t)) return String(Number(t));
  if (t.length === 1 && WB_CN_NUM[t]) return String(WB_CN_NUM[t]);
  if (/^十[一二三四五六七八九]?$/.test(t)) return String(10 + (WB_CN_NUM[t[1]] || 0));
  return '';
}
function classToken(name) {
  const s = String(name || '').normalize('NFKC').replace(/\s+/g, '');
  let grade = '';
  let m = /^初([一二三])/.exec(s);
  if (m) grade = String(6 + WB_CN_NUM[m[1]]);
  if (!grade) { m = /^高([一二三])/.exec(s); if (m) grade = String(9 + WB_CN_NUM[m[1]]); }
  if (!grade) { m = /([一二三四五六七八九])年级/.exec(s) || /^([一二三四五六七八九])/.exec(s); if (m) grade = String(WB_CN_NUM[m[1]]); }
  if (!grade) { m = /(\d{1,2})年级/.exec(s); if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) grade = String(Number(m[1])); }
  const no = (() => {
    let mm = /[（(](\d{1,2}|[一二三四五六七八九十]{1,3})[)）]/.exec(s);
    if (mm) return wbNumToken(mm[1]);
    mm = /(\d{1,2}|[一二三四五六七八九十]{1,3})班/.exec(s);
    if (mm) return wbNumToken(mm[1]);
    mm = /(\d{1,2})$/.exec(s);
    if (mm) return String(Number(mm[1]));
    return '';
  })();
  return { grade, no };
}
function gradeFullName(g) {
  const n = Number(g);
  if (n >= 1 && n <= 9) return ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'][n] + '年级';
  if (n >= 10 && n <= 12) return ['', '', '', '', '', '', '', '', '', '', '高一', '高二', '高三'][n];
  return '';
}
/** 转成七天网络/阅卷报表常见的「三年级1班」「九年级6班」「高一1班」格式。 */
function classDisplayName(name) {
  const t = classToken(name);
  const gs = gradeFullName(t.grade);
  if (!gs || !t.no) return String(name || '').trim();
  return gs + String(Number(t.no)) + '班';
}
/** 平台班级名与本地班级是否同一个班 */
function sameClass(aName, bName) {
  const a = classToken(aName);
  const b = classToken(bName);
  if (!a.no || !b.no) return false;
  if (a.no !== b.no) return false;
  if (a.grade && b.grade && a.grade !== b.grade) return false;
  return true;
}

/** 统一班级命名：把「九年级7班」「九(7)」「九（7）」「九7班」「九年级（7）班」等规范成「九（7）班」，小学/初中用年级简称，高中用「高一（2）班」。 */
function wbCanonicalClassName(raw) {
  let s = String(raw == null ? '' : raw).normalize('NFKC').replace(/\s+/g, '');
  let grade = ''; let no = '';
  let mh = /^(高[一二三])(?:年级)?(?:\((\d{1,2})\)|(\d{1,2}))班?$/.exec(s);
  let m = /^(初[一二三]|初[一二三]年级|[一二三四五六七八九]|[1-9]|1[0-2])(?:年级)?(?:\((\d{1,2})\)|(\d{1,2}))班?$/.exec(s);
  if (mh) { grade = mh[1]; no = mh[2] || mh[3]; }
  else if (m) {
    const gp = m[1]; no = m[2] || m[3];
    if (gp.startsWith('初')) { const k = { '一': 7, '二': 8, '三': 9 }[gp[1]] || 0; grade = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'][k] || ''; }
    else if (/^\d+$/.test(gp)) { const n0 = Number(gp); grade = n0 >= 1 && n0 <= 9 ? ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'][n0] : ''; }
    else grade = gp;
  }
  if (!grade || !no || !/^\d{1,2}$/.test(String(no)) || Number(no) < 1 || Number(no) > 99) return '';
  return grade + '（' + String(Number(no)) + '）班';
}

/** 现有班级名一次性规范化（幂等）：同时同步 data 内所有 className、profile.classes 与课程表，班级 id 不变。 */
function wbNormalizeAllClassNames(rootDir) {
  try {
    const { data } = readData(rootDir);
    const classes = data.classes || [];
    const map = {}; const idMap = {}; const changes = [];
    const used = new Set(classes.map((c) => c.name));
    for (const cls of classes) {
      const to = wbCanonicalClassName(cls.name);
      if (!to || to === cls.name) continue;
      if (classes.some((c) => c !== cls && c.name === to)) continue;
      map[cls.name] = to; idMap[cls.id] = to; used.delete(cls.name); used.add(to); changes.push([cls.name, to]);
    }
    /* 即使班级名已规范，也修复之前改名遗留的旧 className 引用（按 classId 以当前班级名为准）。 */
    if (!changes.length) {
      let stale = 0;
      const idCur = {}; for (const cls of classes) idCur[cls.id] = cls.name;
      const w0 = (x) => { if (!x || typeof x !== 'object') return; if (Array.isArray(x)) { x.forEach(w0); return; } if (x.classId && idCur[x.classId] && typeof x.className === 'string' && x.className !== idCur[x.classId]) { x.className = idCur[x.classId]; stale += 1; } for (const k of Object.keys(x)) w0(x[k]); };
      w0(data);
      if (stale > 0) { writeData(rootDir, data); return { changed: 0, changes: [], refsFixed: stale }; }
      return { changed: 0, changes: [] };
    }
    for (const cls of classes) { if (map[cls.name]) cls.name = map[cls.name]; }
    const idCur2 = {}; for (const c of classes) idCur2[c.id] = c.name;
    if (data.settings && data.settings.profile && Array.isArray(data.settings.profile.classes)) {
      data.settings.profile.classes = data.settings.profile.classes.map((x) => map[x] || x);
    }
    const seen = new WeakSet();
    const walk = (x) => {
      if (!x || typeof x !== 'object' || seen.has(x)) return; seen.add(x);
      if (Array.isArray(x)) { x.forEach(walk); return; }
      if (x.classId && idCur2[x.classId] && typeof x.className === 'string') x.className = idCur2[x.classId];
      else if (typeof x.className === 'string' && map[x.className]) x.className = map[x.className];
      for (const k of Object.keys(x)) { if (k !== 'settings') walk(x[k]); }
    };
    walk(data);
    try {
      const ctFile = join(rootDir, 'teaching', 'course-table', 'data.json');
      if (existsSync(ctFile)) {
        const ct = wbReadVaultJson(ctFile, rootDir, 'course');
        if (ct) {
          let hit = 0; const cwalk = (x) => { if (!x || typeof x !== 'object') return; if (Array.isArray(x)) { x.forEach(cwalk); return; } if (typeof x.className === 'string' && map[x.className]) { x.className = map[x.className]; hit += 1; } for (const k of Object.keys(x)) cwalk(x[k]); };
          cwalk(ct);
          if (hit) wbWriteVaultJson(ctFile, ct, rootDir, 'course');
        }
      }
    } catch { /* 课程表同步失败不阻止班级迁移 */ }
    writeData(rootDir, data);
    return { changed: changes.length, changes };
  } catch (e) { return { changed: 0, changes: [], reason: String((e && e.message) || e).slice(0, 140) }; }
}

/** 把任意「九年级 / 九 / 高一 / 某班名」转成标准年级名（九年级 / 高一）。 */
function wbGradeFullFromText(v) {
  const t = classToken(String(v || ''));
  if (!t.grade) return '';
  return gradeFullName(t.grade);
}
/**
 * 解析「用户所在年级」：只允许生成本年级报告，不跨年级。优先级：显式传参 → 用户资料 grade → 资料任教班级 →
 * 本次考试名里的年级 → 全部班级（仅当只有一个年级时）。无法唯一确定则拒绝生成并提示去个人资料填写。
 */
function wbResolveUserGrade(rootDir, opts) {
  let data = {};
  try { data = readData(rootDir).data || {}; } catch { data = {}; }
  const o = opts || {}; const prof = (data.settings && data.settings.profile) || {};
  const one = (v) => wbGradeFullFromText(v);
  const uniqueOf = (arr) => { const gs = new Set((Array.isArray(arr) ? arr : []).map((x) => one(x)).filter(Boolean)); return gs.size === 1 ? Array.from(gs)[0] : ''; };
  if (o.grade) { const g0 = one(o.grade); if (g0) return g0; }
  if (o.classId) { const cc = (data.classes || []).find((c) => c.id === o.classId); if (cc) { const g1 = one(cc.name); if (g1) return g1; } }
  if (o.className) { const g2 = one(o.className); if (g2) return g2; }
  if (prof.grade) { const g3 = one(prof.grade); if (g3) return g3; }
  /* 任教班级只有同一个年级时才用它推断；跨年级任教且没填年级则必须显式带本次考试/班级，不猜。 */
  let g4 = uniqueOf(prof.classes); if (g4) return g4;
  let g5 = uniqueOf(o.classNames); if (g5) return g5;
  if (o.examName) { const g6 = one(o.examName); if (g6) return g6; }
  let g7 = uniqueOf(o.examNames); if (g7) return g7;
  return uniqueOf((data.classes || []).map((c) => c.name));
}

/* ================= 多学科支持 ================= *//* ================= 多学科支持 ================= *//** 在班级列表里按等价写法找班：精确名 → 规范名 → sameClass → 包含匹配。工具层统一用它，兼容「九(6)班」「九年级6班」等输入。 */
function wbFindClassByName(classes, want) {
  const w = String(want || '').trim();
  if (!w) return null;
  const arr = Array.isArray(classes) ? classes : [];
  const can = wbCanonicalClassName(w);
  let c = arr.find((x) => x.name === w) || (can ? arr.find((x) => x.name === can) : null);
  if (!c) c = arr.find((x) => sameClass(x.name, w));
  if (!c) c = arr.find((x) => x.name.includes(w) || (can && x.name.includes(can)));
  return c || null;
}

/** 上传材料自动分类：只对 PDF/Word 附件判断原卷/答案，成绩包 xlsx/zip 永远是 report；避免数学/英语用户已传原卷仍被追问。 */
function wbGuessUploadKind(name, requested) {
  const rq = String(requested || '').trim();
  if (rq === 'paper' || rq === 'answer' || rq === 'sheet') return rq;
  const s = String(name || '');
  if (!/\.(pdf|docx?)$/i.test(s)) return 'report';
  if (/答题卡|answer[-_ ]?sheet|sheet[-_ ]/i.test(s)) return 'sheet';
  if (/答案|answer|参考答案|解析/i.test(s)) return 'answer';
  if (/原卷|试卷|试题|题卷|paper|exam[-_ ]?paper/i.test(s)) return 'paper';
  return 'report';
}

/* ================= 多学科支持 ================= */

function wbNormSubject(v, fallback = '') {
  let s = String(v == null ? '' : v).normalize('NFKC').replace(/\s+/g, '').replace(/[（(].*?[)）]/g, '').trim();
  if (!s) return fallback;
  s = WB_SUBJECT_ALIASES[s] || s;
  return s.slice(0, 16);
}
function wbExamSubjects(exam) {
  const raw = Array.isArray(exam && exam.subjects) ? exam.subjects : [];
  const out = [];
  for (const x of raw) { const s = wbNormSubject(x); if (s && out.indexOf(s) < 0) out.push(s); }
  return out;
}
/* 学科判定：用户明确选择 > 上次选择 > 教师资料中的任教学科（当本次考试发布了该学科）> 本次考试发布学科 > 资料学科 > 数学。
   7天账号的考试 PublishKms 是本次可用学科的真实来源，避免把英语/物理考试硬按数学分析。 */
function wbResolveSubject(explicit, exam, data, fallback = '数学') {
  const xs = wbExamSubjects(exam);
  const prof = wbNormSubject((((data || {}).settings || {}).profile || {}).subject || '');
  const last = wbNormSubject(((data || {}).settings || {}).analysisSubject || '');
  const req = wbNormSubject(explicit || '');
  if (req) return req;
  if (last && (!xs.length || xs.indexOf(last) >= 0)) return last;
  const teach = wbNormSubject((((data || {}).settings || {}).qitian || {}).teachingSubject || '');
  if (teach && (!xs.length || xs.indexOf(teach) >= 0)) return teach;
  if (prof && (!xs.length || xs.indexOf(prof) >= 0)) return prof;
  if (xs.length) return xs.find((s) => s !== '体育' && s !== '音乐' && s !== '美术') || xs[0];
  return prof || fallback;
}
function wbSubjectFileStem(subject) { return wbNormSubject(subject, '数学') + '成绩诊断'; }

const name = 'my-workbench';
const inject = ['tools', 'systemPrompt'];

/** 后台版本号：前台据此判断是否需要重启 DSH */
const HOST_VERSION = '1.9.23';
const BUILD_TAG = 'student-fields-2';
const STUDENT_API_VERSION = 5;

const UPDATE_TTL_MS = 6 * 60 * 60 * 1000;
let PLUGIN_VERSION = '2.0.6';
let PLUGIN_OFFICIAL_VERSION = PLUGIN_VERSION;
try { const _pj0 = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')); PLUGIN_VERSION = String(_pj0.version || PLUGIN_VERSION); PLUGIN_OFFICIAL_VERSION = String(_pj0.hdsOfficialVersion || _pj0.version || PLUGIN_VERSION); } catch { /* 保留内置版本号 */ }
let WB_INTEGRITY_CACHE = null;
function wbIntegrityCheck() {
  if (!WB_INTEGRITY_CACHE) WB_INTEGRITY_CACHE = checkOfficialIntegrity(WB_PLUGIN_DIR, PLUGIN_VERSION);
  return WB_INTEGRITY_CACHE;
}

function wbVersionParts(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/i.exec(String(v || '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function wbCompareVersions(a, b) {
  const x = wbVersionParts(a), y = wbVersionParts(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
}
/** 读取在线更新状态的纯版本比较会导出给隔离测试使用。 */
let textbookCache = { at: 0, payload: null };
let wbPrepCatalogCache = null;

function wbPrepNormTextbook(s) {
  const t = String(s || '').replace(/\s+/g, '').replace(/版$/, '');
  if (/人教|PEP/i.test(t)) return '人教'; return t;
}
let wbPrepBriefsCache = null;
let wbPrepBookIndexCache = null;
const wbPrepDetailCache = {};
let wbPrepIndexRefreshAt = 0;
function wbPrepIndexFromOfficialList(all, version) {
  const stages = ['小学', '初中']; const grades = ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级', '七年级', '八年级', '九年级'];
  const subjSet = new Set(['语文', '数学', '英语', '物理', '化学', '生物学', '生物', '道德与法治', '历史', '地理', '科学', '信息技术', '体育与健康', '音乐', '美术', '劳动', '艺术', '心理健康']);
  const map = new Map();
  for (const x of (Array.isArray(all) ? all : [])) {
    const tags = (x.tag_list || []).map((t) => String(t && t.tag_name || '')); if (!tags.includes('电子教材')) continue;
    const stage = stages.find((t) => tags.includes(t)); if (!stage) continue; if (tags.some((t) => /盲校|聋校|特殊教育|培智/.test(t))) continue;
    const subj = tags.find((t) => subjSet.has(t)) || ''; const grade = grades.find((g) => tags.includes(g)) || ''; const edition = tags.find((t) => /版$/.test(t)) || ''; const volume = tags.find((t) => t === '上册' || t === '下册' || t === '全一册') || '';
    if (!subj || !grade || !volume) continue; const pv = Object.values((x.custom_properties || {}).preview || {}); if (!pv.length) continue;
    const base = String(pv[0]).replace(/\/\d+\.jpg$/, '/');
    map.set(x.id, { id: String(x.id), title: String(x.title || (x.global_title && x.global_title.zh) || x.global_title || '').slice(0, 120), subject: subj === '生物' ? '生物学' : subj, stage, grade, edition, volume, pages: 0, pagesBase: base, updateTime: String(x.update_time || ''), onlineTime: String(x.online_time || ''), size: Number((x.custom_properties || {}).size || 0) });
  }
  return { schema: 1, generatedAt: new Date().toISOString(), source: '国家中小学智慧教育平台', sourceVersion: String(version || ''), books: Array.from(map.values()) };
}
async function wbPrepRefreshBookIndex() {
  try {
    const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 20000);
    let m = null; try { const r = await fetch('https://s-file-1.ykt.cbern.com.cn/zxx/ndrs/resources/tch_material/version/data_version.json', { headers: { 'user-agent': 'Mozilla/5.0' }, signal: ac.signal }); if (r.ok) m = await r.json(); } finally { clearTimeout(tm); }
    if (!m || !m.urls) return { ok: false, reason: '官方目录版本接口暂不可用' };
    wbPrepReadBookIndex(); if (wbPrepBookIndexCache && String(wbPrepBookIndexCache.sourceVersion || '') === String(m.module_version || '')) { wbPrepIndexRefreshAt = Date.now(); return { ok: true, changed: false, version: String(m.module_version || ''), count: (wbPrepBookIndexCache.books || []).length }; }
    const urls = String(m.urls).split(',').filter(Boolean); const chunks = [];
    for (const u of urls) {
      const ac2 = new AbortController(); const tm2 = setTimeout(() => ac2.abort(), 90000);
      try { const r = await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: ac2.signal }); if (!r.ok) throw new Error('分片 HTTP ' + r.status); chunks.push(await r.json()); } finally { clearTimeout(tm2); }
    }
    const all = [].concat(...chunks.map((c) => Array.isArray(c) ? c : [])); const idx = wbPrepIndexFromOfficialList(all, m.module_version);
    if (!idx.books.length) return { ok: false, reason: '官方目录返回空' };
    wbPrepBookIndexCache = idx; wbPrepIndexRefreshAt = Date.now();
    return { ok: true, changed: true, version: idx.sourceVersion, count: idx.books.length, at: idx.generatedAt };
  } catch (e) { return { ok: false, reason: String((e && e.message) || e).slice(0, 140) }; }
}
function wbPrepReadBookIndex() {
  if (!wbPrepBookIndexCache) {
    try { wbPrepBookIndexCache = JSON.parse(readFileSync(join(WB_PLUGIN_DIR, 'prep-book-index.json'), 'utf8')); } catch { wbPrepBookIndexCache = { books: [] }; }
  }
  return wbPrepBookIndexCache;
}
function wbPrepNormSubjectAll(s) {
  const t = String(s || '').replace(/\s+/g, '');
  if (/道法|思想品德|思想政治|政治|思政/.test(t)) return '道德与法治';
  if (t === '生物' || t === '生物学' || t === '生命科学') return '生物学';
  if (t === '外语' || t === '英文') return '英语';
  return t;
}
function wbPrepNormGradeAll(s) {
  let t = String(s || '').replace(/\s+/g, '');
  t = t.replace('初一', '七年级').replace('初二', '八年级').replace('初三', '九年级');
  if (/^[一二三四五六七八九]年级/.test(t)) return t.slice(0, 3);
  if (/^[一二三四五六七八九]年/.test(t)) return t.slice(0, 3) + '级';
  return t;
}
function wbPrepStageOfGrade(g) {
  const m = /^([一二三四五六七八九])年级/.exec(g || '');
  if (!m) return '';
  return '一二三四五六'.indexOf(m[1]) >= 0 ? '小学' : '初中';
}
function wbPrepAllEditionFor(subject, textbook) {
  const idx = wbPrepReadBookIndex(); const em = new Map();
  for (const b of (idx.books || [])) if (b.subject === subject) em.set(b.edition, (em.get(b.edition) || 0) + 1);
  const editions = Array.from(em.keys()).filter(Boolean);
  const raw = String(textbook || '').replace(/\s+/g, '').replace(/出版社$/, '');
  if (!raw) return '';
  if (/统编|部编/.test(raw)) return editions.includes('统编版') ? '统编版' : '';
  let base = raw.replace(/版$/, ''); if (base === '人教') base = '人教';
  let exact = editions.find((e) => e === base + '版');
  if (exact) return exact;
  if (['语文', '道德与法治', '历史'].includes(subject) && /^人教/.test(raw)) return editions.includes('统编版') ? '统编版' : '';
  return editions.find((e) => e.indexOf(base) === 0) || editions.find((e) => e.indexOf(base) >= 0) || '';
}
async function wbPrepFetchDetail(id) {
  if (wbPrepDetailCache[id] && Date.now() - wbPrepDetailCache[id].at < 6 * 3600 * 1000) return wbPrepDetailCache[id].j;
  const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 12000);
  try {
    const r = await fetch('https://s-file-2.ykt.cbern.com.cn/zxx/ndrv2/resources/tch_material/details/' + encodeURIComponent(id) + '.json', { headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://basic.smartedu.cn/' }, signal: ac.signal });
    if (!r.ok) return null;
    const j = await r.json(); wbPrepDetailCache[id] = { at: Date.now(), j }; return j;
  } catch { return null; } finally { clearTimeout(tm); }
}
let wbPrepTocsCache = null;
const wbPrepDeepPending = new Set();
function wbPrepDeepCachePath(rootDir) { return join(rootDir, 'teaching', 'my-workbench', 'prep-briefs-deep.json'); }
function wbPrepReadDeep(rootDir) { try { return JSON.parse(readFileSync(wbPrepDeepCachePath(rootDir), 'utf8')); } catch { return {}; } }
function wbPrepDeepPrompt(grade, subject, chapterTitle, itemTitle) {
  return ['你是资深' + String(grade || '') + String(subject || '') + '教研员。请为「' + String(chapterTitle || '') + ' → ' + String(itemTitle || '') + '」写一份精写教研卡。', '只输出合法 JSON，字段：standards（新课标要求，≤100字）；keyPoints（2–3条重点）；difficulties（1–2条难点）；examples（1–2个经典例题，每个{title,problem,method}，method要写出思路或答案）；examPoints（2–3条必考/高频考点）；summary（≤60字教研提示）。', '使用《义务教育' + String(subject || '') + '课程标准（2022年版）》的学科术语；紧扣本节课标题，不要串到别的年级或课节。不要编造年份、地区、中考真题出处、原文字句。', '例题可选教材典型题或最经典的题型；问题要完整，解答要准确简洁。'].join('\n');
}
async function wbPrepScheduleDeep(rootDir, ctx, bookId, grade, subject, chapterTitle, itemTitle, itemId) {
  try {
    if (!itemId || wbPrepDeepPending.has(itemId)) return; const exist = wbPrepReadDeep(rootDir); if (exist[itemId]) return;
    const route = wbVariantDirectRoute(ctx); if (!route) return;
    wbPrepDeepPending.add(itemId);
    const pr = await wbStreamVariantText(ctx, route, wbPrepDeepPrompt(grade, subject, chapterTitle, itemTitle), 45000, 1600);
    if (pr && pr.ok) { try { const o = wbShuotiExtractJson(pr.text); const b = wbPrepBriefFromAI(o); if (b) { const cur = wbPrepReadDeep(rootDir); cur[itemId] = b; writeFileSync(wbPrepDeepCachePath(rootDir), JSON.stringify(cur), 'utf8'); } } catch { /* 忽略 */ } }
    wbPrepDeepPending.delete(itemId);
  } catch { wbPrepDeepPending.delete(itemId); }
}
function wbPrepReadTocs() {
  if (!wbPrepTocsCache) { try { wbPrepTocsCache = JSON.parse(readFileSync(join(WB_PLUGIN_DIR, 'prep-toc.json'), 'utf8')); } catch { wbPrepTocsCache = { books: {} }; } }
  return wbPrepTocsCache;
}
async function wbPrepBuildDynamicCatalog(data) {
  const p = data.profile || (data.settings && data.settings.profile) || {};
  const idx = wbPrepReadBookIndex();
  const subj = wbPrepNormSubjectAll(p.subject); const grade = wbPrepNormGradeAll(p.grade); const stage = wbPrepStageOfGrade(grade);
  if (!stage || !subj) return { ok: true, found: false, profile: { grade: p.grade || '', subject: p.subject || '', textbook: p.textbook || '' }, reason: '个人资料还没有填完整的任教年级和任教学科，请先到「个人资料」填写。' };
  const allForSubj = (idx.books || []).filter((b) => b.subject === subj && b.stage === stage);
  if (!allForSubj.length) return { ok: true, found: false, profile: { grade, subject: subj, textbook: p.textbook || '' }, reason: '国家中小学智慧教育平台当前未检索到「' + stage + ' · ' + subj + '」的电子教材。' };
  const edition = wbPrepAllEditionFor(subj, p.textbook);
  if (!edition) return { ok: true, found: false, profile: { grade, subject: subj, textbook: p.textbook || '' }, availableEditions: Array.from(new Set(allForSubj.map((b) => b.edition).filter(Boolean))), reason: '没有找到与「' + String(p.textbook || '未填') + '」对应的官方教材版本；可在个人资料里选择该学科常用版本（如 ' + Array.from(new Set(allForSubj.map((b) => b.edition).filter(Boolean))).slice(0, 4).join(' / ') + '），或到国家中小学智慧教育平台查看。' };
  let booklist = allForSubj.filter((b) => b.edition === edition && b.grade === grade);
  if (!booklist.length) {
    const gl = Array.from(new Set(allForSubj.filter((b) => b.edition === edition).map((b) => b.grade).filter(Boolean)));
    return { ok: true, found: false, profile: { grade, subject: subj, textbook: p.textbook || '' }, reason: '官方平台「' + edition + ' · ' + subj + '」暂未收录「' + grade + '」电子教材' + (gl.length ? '（当前有：' + gl.slice(0, 5).join('、') + '）' : '') + '。' };
  }
  const dedupe = new Map();
  for (const b of booklist) { const k = b.edition + '|' + b.volume; const old0 = dedupe.get(k); if (!old0 || (Date.parse(b.updateTime || 0) || 0) > (Date.parse(old0.updateTime || 0) || 0)) dedupe.set(k, b); }
  booklist = Array.from(dedupe.values()).sort((a, b) => ({ '上册': 0, '全一册': 1, '下册': 2 }[a.volume] ?? 9) - ({ '上册': 0, '全一册': 1, '下册': 2 }[b.volume] ?? 9));
  const volumes = [];
  for (const b of booklist) {
    const toc = wbPrepReadTocs().books[b.id];
    const j = await wbPrepFetchDetail(b.id);
    let pages = Number(b.pages || (toc && toc.pages) || 0); let base = b.pagesBase || ''; let upd = b.updateTime || '';
    if (j) {
      const im = (j.ti_items || []).find((x) => x.ti_file_flag === 'image'); const req = (im && im.custom_properties && im.custom_properties.requirements) || [];
      pages = Number((req.find((x) => x.name === 'pagesize') || {}).value || pages);
      const pv = Object.values(j.custom_properties && j.custom_properties.preview || {}); if (pv[0]) base = String(pv[0]).replace(/\/\d+\.jpg$/, '/');
      upd = String(j.update_time || upd);
    }
    if (!pages) pages = 1;
    const hasToc = !!(toc && Array.isArray(toc.chapters) && toc.chapters.length);
    volumes.push({ id: b.id, volume: b.volume, title: b.title, edition: b.edition, year: '国家平台当前版本', pages, pageOffset: hasToc ? (Number(toc.pageOffset) || 0) : 0, pagesBase: base, updateTime: upd, updatedOnline: b.onlineTime || '', tocVerified: hasToc, tocUnverified: !hasToc, tocStatus: hasToc ? 'verified' : 'pending', coverage: hasToc ? (toc.coverage || 'full') : 'pending', coverageNote: hasToc ? String(toc.coverageNote || '') : '', chapters: hasToc ? toc.chapters : [{ id: 'toc-pending-' + b.id, title: b.title, items: [{ id: 'full-' + b.id, title: '整本教材（逐页阅读）', page: 1, kind: 'full' }] }] });
  }
  return { ok: true, found: true, profile: { name: p.name || '', grade, subject: subj, textbook: String(p.textbook || ''), effectiveEdition: edition, classes: p.classes || [] }, catalog: { schema: 2, subject: subj, grade, textbook: String(p.textbook || ''), edition, source: { name: '国家中小学智慧教育平台', site: 'https://basic.smartedu.cn/', note: '按个人资料自动匹配国家平台官方电子教材。' }, checkedAt: new Date().toISOString(), tocUnverified: volumes.every((v) => v.tocUnverified), tocStatus: volumes.every((v) => v.tocVerified) ? 'verified' : 'partial', volumes } };
}

function wbPrepReadBriefs() {
  if (!wbPrepBriefsCache) {
    try { wbPrepBriefsCache = JSON.parse(readFileSync(join(WB_PLUGIN_DIR, 'prep-briefs.json'), 'utf8')); } catch { wbPrepBriefsCache = {}; }
  }
  return wbPrepBriefsCache;
}
function wbPrepReadCatalog() {
  if (!wbPrepCatalogCache) {
    try { wbPrepCatalogCache = JSON.parse(readFileSync(join(WB_PLUGIN_DIR, 'prep-catalog.json'), 'utf8')); } catch { wbPrepCatalogCache = null; }
  }
  return wbPrepCatalogCache;
}
function wbPrepCatalogPayload(data) {
  const p = data.profile || (data.settings && data.settings.profile) || {};
  const cat = wbPrepReadCatalog();
  const subj = String(p.subject || '').trim(); const grade = String(p.grade || '').trim(); const tb = wbPrepNormTextbook(p.textbook);
  if (!cat) return { ok: false, reason: '电子备课目录数据文件缺失（prep-catalog.json）' };
  const matched = /数学/.test(subj) && /九年级/.test(grade) && tb === '人教';
  if (!matched) return { ok: true, found: false, profile: { name: p.name || '', grade, subject: subj, textbook: String(p.textbook || '') }, reason: '当前已接入「人教·数学·九年级」官方电子教材目录；你的个人资料是「' + (grade || '未填') + '·' + (subj || '未填') + '·' + (p.textbook || '未填') + '」，暂未收录该版本。可到国家中小学智慧教育平台查看，或把个人资料的教材版本改为「人教」。' };
  return { ok: true, found: true, profile: { name: p.name || '', grade, subject: subj, textbook: String(p.textbook || ''), classes: p.classes || [] }, catalog: cat };
}
function wbPrepFindItem(cat, bookId, itemId) {
  for (const vol of cat.volumes || []) { if (bookId && vol.id !== bookId) continue; for (const ch of vol.chapters || []) for (const item of ch.items || []) if (item.id === itemId) return { vol, ch, item }; }
  return null;
}
function wbPrepFallbackBrief(vol, ch, item) {
  const title = String(item.title || '').replace(/^\d+(?:\.\d+)*[.．、]?\s*/, '');
  return { standards: '参照《义务教育数学课程标准（2022年版）》与教材「' + title + '」的相关要求，落实核心素养与学段目标。', keyPoints: ['理解「' + title + '」的核心概念和关键结论', '能在教材例题、习题中识别并应用，规范表达推理与运算过程'], difficulties: ['从题目条件中提取关键关系，选择恰当方法', '书写推理或运算过程时注意符号、单位与分类讨论'], examples: [], examPoints: ['本节是后续学习的基础，重点关注概念辨析与典型应用'], summary: 'AI 教研建议暂未生成，先给通用框架；可点「重试生成」获取本节详细建议。' };
}
function wbPrepBriefFromAI(o) {
  if (!o || typeof o !== 'object') return null;
  const str = (v) => String(v == null ? '' : v).trim();
  const arr = (v, n) => Array.from(new Set((Array.isArray(v) ? v : []).map((x) => String(x == null ? '' : x).trim()).filter(Boolean))).slice(0, n);
  const standards = str(o.standards || o.standard); if (!standards) return null;
  const examples = (Array.isArray(o.examples) ? o.examples : []).slice(0, 2).map((e) => ({ title: str(e && e.title) || '典型例题', problem: str(e && e.problem), method: str(e && e.method) })).filter((e) => e.problem && e.method);
  return { standards: standards.slice(0, 260), keyPoints: arr(o.keyPoints, 3), difficulties: arr(o.difficulties, 2), examples, examPoints: arr(o.examPoints, 3), summary: str(o.summary).slice(0, 160) };
}
function wbPrepLessonPrompt(vol, ch, item) {
  return [
    '你是资深初中数学教研员。请依据《义务教育数学课程标准（2022年版）》和下面这本国家中小学智慧教育平台官方教材，为「一节课」写备课教研卡。',
    '教材：《' + String(vol.title || '') + '》（' + String(vol.year || '') + '，人教版九年级）。章节：' + String(ch.title || '') + '。课节：' + String(item.title || '') + '（教材第 ' + String(item.page || '') + ' 页起）。',
    '请只输出合法 JSON，不要 Markdown 围栏、不要解释。字段固定为：',
    '{"standards":"新课标要求，≤80字","keyPoints":["重点1","重点2"],"difficulties":["难点1","难点2"],"examples":[{"title":"典型例题","problem":"题目≤100字","method":"思路与答案≤120字"}],"examPoints":["必考/高频考点1","考点2"],"summary":"一句话教研提示≤60字"}',
    '要求：keyPoints 2–3条；difficulties 1–2条；examples 1–2题（优先用教材中的典型题或本课最经典的题，可改数字，不要编造“某年真题”出处）；examPoints 2–3条。',
    '严格贴合本课节内容，不要串到未学的章节；不编造年份、地区、分值或教材页码，教材内容以官方页面为准。',
  ].join('\n');
}
async function wbPrepVerifyOfficial(cat) {
  const out = { checkedAt: new Date().toISOString(), ok: true, volumes: [], changed: false };
  for (const vol of cat.volumes || []) {
    try {
      const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 15000);
      let j = null;
      try { const r = await fetch('https://s-file-2.ykt.cbern.com.cn/zxx/ndrv2/resources/tch_material/details/' + encodeURIComponent(vol.id) + '.json', { headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://basic.smartedu.cn/' }, signal: ac.signal }); if (r.ok) j = await r.json(); } finally { clearTimeout(tm); }
      if (!j) { out.volumes.push({ id: vol.id, volume: vol.volume, ok: false }); out.ok = false; continue; }
      const ni = (j.ti_items || []).find((x) => x.ti_file_flag === 'image'); const req = (ni && ni.custom_properties && ni.custom_properties.requirements) || []; const pages = Number((req.find((x) => x.name === 'pagesize') || {}).value || 0);
      const ut = String(j.update_time || ''); const changed = (ut && ut !== vol.updateTime) || (pages && pages !== vol.pages);
      if (changed) out.changed = true;
      out.volumes.push({ id: vol.id, volume: vol.volume, ok: true, updateTime: ut, pages: pages || vol.pages, changed: !!changed });
    } catch (e) { out.ok = false; out.volumes.push({ id: vol.id, volume: vol.volume, ok: false, reason: String((e && e.message) || e).slice(0, 80) }); }
  }
  return out;
}
const wbPrepVideoCache = new Map();
const text = (t) => [{ type: 'text', text: t }];

const newId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const pad = (n) => String(n).padStart(2, '0');
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
function todayStr(input) {
  if (isDate(input)) return String(input);
  const d = new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
const nowIso = () => new Date().toISOString();

function svcOf(ctx, n) {
  try { if (ctx[n] && typeof ctx[n] === 'object') return ctx[n]; } catch { /* 忽略 */ }
  try { return typeof ctx.get === 'function' ? ctx.get(n) : undefined; } catch { return undefined; }
}

let WB_ROOT = '';
const wbRoot = () => WB_ROOT || process.cwd();

function saveRec(data, cls, examName, dir, dirName, files, steps, status, meta) {
  let m = meta || {};
  if (!m.subject && dir) { try { m = Object.assign({}, JSON.parse(readFileSync(join(dir, 'analysis-meta.json'), 'utf8')) || {}, m); } catch { /* 旧记录或尚未写入 */ } }
  const rec = {
    id: 'a_' + Date.now().toString(36),
    classId: cls ? cls.id : '', className: cls ? cls.name : '',
    examId: '', examName: String(examName || ''), dir,
    files: (files || []).map((x) => {
      const fp = String((x && x.path) || x || '');
      const nm = String((x && x.name) || basename(fp));
      const kd = (x && x.kind) || (/^sheet-/i.test(nm) || /sheet-[^\\/]+\.(jpg|jpeg|png|webp)$/i.test(nm) ? 'sheet' : (/^paper-/i.test(nm) ? 'paper' : (/^answer-/i.test(nm) ? 'answer' : 'report')));
      return { path: fp, name: nm, kind: kd };
    }),
    status: status || 'done',
    sessionId: '', sourceZip: '', chainStarted: '',
    steps, createdAt: nowIso(),
    at: nowIso(),
    name: (cls ? cls.name + ' · ' : '') + String(examName || '成绩分析'),
    subject: wbNormSubject(m.subject || '', '') || undefined,
    reportDocx: String(m.docx || ''),
    reportXlsx: String(m.xlsx || ''),
    variantDoc: String(m.variantDoc || ''),
    syncedAt: '',
  };
  try {
    const recSubj = wbNormSubject(rec.subject || '', '数学');
    data.analyses = (data.analyses || []).filter((x) => !(x.classId === rec.classId && x.examName === rec.examName && wbNormSubject(x.subject || '', '数学') === recSubj));
    data.analyses.push(rec);
    writeData(wbRoot(), data);
  } catch (e) { /* 忽略 */ }
  return rec;
}

function summarizePracticeOut(out) {
  try {
    const t = String(out || '');
    const morig = t.match(/第[^\s:：]+题缺原题裁图/g) || [];
    const mvar = t.match(/第[^\s:：]+题缺变式/g) || [];
    const uniqO = Array.from(new Set(morig.map((x) => x.replace(/缺原题裁图$/, ''))));
    const uniqV = Array.from(new Set(mvar.map((x) => x.replace(/缺变式$/, ''))));
    if (uniqO.length) return '原题裁图未生成：' + uniqO.join('、') + '（可点“重新生成补弱练习”自动重裁）';
    if (uniqV.length) return '还缺变式：' + uniqV.join('、');
    return t.replace(/\s+/g, ' ').trim().slice(0, 220);
  } catch { return ''; }
}
function normExamKey(s) { return String(s || '').replace(/[^0-9A-Za-z\u4e00-\u9fa5]/g, ''); }
/* 成绩分析完成后，自动把本次成绩同步进多班对比（data.exams）：同班同场考试（忽略标点差异）只保留一条，已存在则更新，不重复记录 */
function syncExamsFromAnalyses(data) {
  try {
    if (!data) return false;
    if (!Array.isArray(data.exams)) data.exams = [];
    const exams = data.exams;
    const normCls = (x) => String(x || '').replace(/[（）()\s]/g, '').replace(/年级/g, '').replace(/班/g, '');
    let changed = false;
    for (const a of (data.analyses || [])) {
      if (!a || a.status !== 'done' || !a.dir) continue;
      let sc = null;
      try { sc = JSON.parse(readFileSync(join(a.dir, 'scores.json'), 'utf8')); } catch { sc = null; }
      if (!sc || !Array.isArray(sc.students)) {
        try { const dg = JSON.parse(readFileSync(join(a.dir, 'diagnosis.json'), 'utf8')); if (dg && Array.isArray(dg.students)) sc = { exam: dg.exam || {}, students: dg.students }; } catch { sc = null; }
      }
      if (!sc || !Array.isArray(sc.students)) continue;
      const present = sc.students.filter((s) => s && s.name && !s.absent && s.total != null && Number.isFinite(Number(s.total)));
      if (!present.length) continue;
      const students = present.map((s) => ({ name: String(s.name).trim(), score: Number(s.total), no: String(s.id || s.no || '') })).filter((s) => s.name);
      const exm = sc.exam || {};
      const examName = String(a.examName || exm.name || '').trim();
      const key = normExamKey(examName);
      if (!examName || !key) continue;
      const subjSync = wbNormSubject(a.subject || exm.subject || '数学', '数学');
      const full = Number(exm.full_score) || 150;
      const cls = (data.classes || []).find((x) => x.id === a.classId) || (data.classes || []).find((x) => x.name === a.className) || null;
      const classId = String(a.classId || (cls && cls.id) || '');
      const className = String((cls && cls.name) || a.className || '');
      const at = String(a.at || a.syncedAt || a.createdAt || nowIso());
      let idx = -1;
      for (let i = 0; i < exams.length; i += 1) {
        const e = exams[i];
        if (!e || normExamKey(e.name) !== key) continue;
        if (wbNormSubject(e.subject || '数学', '数学') !== subjSync) continue;
        const sameCls = classId && e.classId ? e.classId === classId
          : (normCls(e.className) && normCls(className) && normCls(e.className) === normCls(className));
        if (sameCls) { idx = i; break; }
      }
      if (idx >= 0) {
        const e = exams[idx];
        const before = JSON.stringify([e.classId, e.className, e.name, e.full, e.students || [], e.analysisId || '', e.analysisAt || '']);
        e.classId = classId || e.classId || '';
        e.className = className || e.className || '';
        e.name = examName;
        e.full = full || e.full || 150;
        e.subject = subjSync;
        e.students = students;
        if (!e.date) e.date = todayStr(at);
        e.analysisId = a.id;
        e.analysisAt = at;
        if (!e.source) e.source = 'analysis';
        const after = JSON.stringify([e.classId, e.className, e.name, e.full, e.students || [], e.analysisId || '', e.analysisAt || '']);
        if (before !== after) changed = true;
      } else {
        exams.push({
          id: newId('e_'), classId, className, name: examName, date: todayStr(at),
          subject: subjSync, full,
          source: 'analysis', examGuid: '', summary: '', analysisAt: at, analysisId: a.id,
          skillRuns: [], skill: null, students, createdAt: at,
        });
        changed = true;
      }
    }
    return changed;
  } catch { return false; }
}
function findGlobalVariant(examName) {
  try {
    const vdir = join(wbRoot(), 'teaching', 'my-workbench', 'variants');
    if (!existsSync(vdir)) return '';
    const want = normExamKey(examName);
    if (!want) return '';
    const files = readdirSync(vdir).filter((n) => /\.json$/i.test(n));
    for (const n of files) { if (normExamKey(n.replace(/\.json$/i, '')) === want) return join(vdir, n); }
    for (const n of files) {
      const nn = normExamKey(n.replace(/\.json$/i, ''));
      if (nn && (nn.indexOf(want) >= 0 || want.indexOf(nn) >= 0)) return join(vdir, n);
    }
  } catch { /* 忽略 */ }
  return '';
}
function expandQNo(no) {
  const q = String(no || '');
  if (q.indexOf('-') > 0) {
    const ab = q.split('-');
    const A = parseInt(ab[0], 10); const B = parseInt(ab[1], 10);
    if (A > 0 && B >= A) { const out = []; for (let i = A; i <= B; i += 1) out.push(String(i)); return out; }
  }
  return [q];
}

/* 本次考试有哪些计分单元有人失分（★）、哪些单元还缺变式 */
function lostUnitsOf(dir) {
  try {
    const dg = JSON.parse(readFileSync(join(dir, 'diagnosis.json'), 'utf8'));
    const lost = new Set();
    for (const st of (dg.students || [])) for (const L of (st.lost_items || [])) { if (Number(L.lost || 0) > 0) lost.add(String(L.no)); }
    const units = [];
    for (const it of (dg.item_stats || [])) {
      const no = String(it.no);
      if (!lost.has(no)) continue;
      units.push({ no, subs: expandQNo(no), type: it.type || '', full: it.full || 0, topic: it.topic || '' });
    }
    return { units, dg };
  } catch { return { units: [], dg: {} }; }
}
function missingVariantUnits(dir) {
  const { units, dg } = lostUnitsOf(dir);
  let items = {};
  try { const v = JSON.parse(readFileSync(join(dir, 'variants.json'), 'utf8')); items = (v && v.items) || {}; } catch { items = {}; }
  const miss = [];
  for (const u of units) {
    const have = u.subs.some((n) => Array.isArray(items[n]) && items[n].length > 0);
    if (!have) miss.push(u);
  }
  return { miss, units, dg };
}

/* 缺变式时：自动开 1~2 个 AI 会话并行补齐（各负责一部分题号，分别写 variants-part-*.json；插件自动合并成 variants.json），
   某组超时/没交就针对仍缺的题号自动补开新会话（最多 3 轮）；全部齐了才继续出练习。失败原因会显示到页面。 */
const VAR_JOBS = new Map();      /* dir -> { createdAt, parts:[{file, startedAt, ok}], retries, lastAttemptAt, cwd } */
const VAR_LAST_ERR = new Map();  /* dir -> 最近一次变式补齐失败原因（显示到页面，方便定位） */
let ANALYSIS_JOB_ACTIVE = false;   /* 本进程内是否有分析任务在跑（服务重启后自动失效，避免陈旧标记卡住页面） */
   /* 答题卡下载任务（后台进行，前端轮询进度） */

function _readVarItems(fp) {
  try { const j = JSON.parse(readFileSync(fp, 'utf8')); const it = j && j.items; return (it && typeof it === 'object') ? it : {}; } catch { return {}; }
}
function mergeVariantParts(dir) {
  const items = {};
  const add = (src) => { for (const k of Object.keys(src || {})) { const v = src[k]; if (Array.isArray(v) && v.length) items[k] = v; } };
  add(_readVarItems(join(dir, 'variants.json')));
  let files = [];
  try { files = readdirSync(dir).filter((f) => /^variants-(part|retry)-.*\.json$/.test(f)).sort(); } catch { files = []; }
  for (const f of files) add(_readVarItems(join(dir, f)));
  return items;
}
function writeMergedVariants(dir, examName) {
  const items = mergeVariantParts(dir);
  const n = Object.keys(items).length;
  if (n > 0) {
    try { writeFileSync(join(dir, 'variants.json'), JSON.stringify({ exam: String(examName || ''), items }, null, 1), 'utf8'); } catch { /* 忽略 */ }
  }
  return n;
}
function cleanupVariantParts(dir) {
  try { for (const f of readdirSync(dir)) if (/^variants-(part|retry)-.*\.json$/.test(f)) { try { rmSync(join(dir, f), { force: true }); } catch { /* 忽略 */ } } } catch { /* 忽略 */ }
}

/* ---------------- 直接模型快速出同构变式（比完整 Agent 会话快得多；失败自动回退旧会话流程） ---------------- */
function wbVariantDirectRoute(ctx) {
  try {
    const llm = svcOf(ctx, 'llm'); if (!llm || typeof llm.stream !== 'function') return null;
    let sel = null; try { sel = svcOf(ctx, 'agentDefaultModel')?.currentSelection?.(); } catch { sel = null; }
    if (!sel || !sel.provider || !sel.model) return null;
    return { llm, provider: String(sel.provider), model: String(sel.model), reasoningEffort: sel.reasoningEffort || '' };
  } catch { return null; }
}
function wbVariantImagesForUnits(dir, units) {
  const out = [];
  for (const u of units) {
    const r = [];
    const cp = join(dir, 'crops', 'q' + u.no + '.png');
    if (existsSync(cp)) r.push(cp);
    else if (u.subs.length > 1) { for (const n of u.subs) { const q = join(dir, 'crops', 'q' + n + '.png'); if (existsSync(q)) r.push(q); } }
    for (const p of r) out.push({ no: String(u.no), path: p });
  }
  return out;
}
function wbVariantDirectPrompt(dir, examName, className, units, imgs) {
  const ocr = (function () { try { return JSON.parse(readFileSync(join(dir, 'ocr-text.json'), 'utf8')); } catch { return {}; } })();
  const lostCount = {};
  for (const st of ((missingVariantUnits(dir).dg || {}).students || [])) for (const L of (st.lost_items || [])) { if (Number(L.lost || 0) > 0) { const k = String(L.no); lostCount[k] = (lostCount[k] || 0) + 1; } }
  const unitsTxt = [];
  for (const u of units) {
    const subTxt = u.subs.length > 1 ? ('（合并计分块：必须分别给出题号 ' + u.subs.join('、') + ' 各 1 道变式）') : '';
    const im = imgs.map((x, i) => x.no === String(u.no) ? ('图' + (i + 1)) : '').filter(Boolean).join('、');
    const ot = String(ocr[u.no] || '').replace(/\s+/g, ' ').slice(0, 650);
    unitsTxt.push('【第' + u.no + '题】' + (u.type || '') + '｜' + (u.full || 0) + '分｜考点：' + (u.topic || '') + '｜失分人数 ' + (lostCount[u.no] || 0) + subTxt + (im ? '｜参考原图：' + im : '') + '\nOCR文字：' + (ot || '（无OCR文字，请直接看随附原题图）'));
  }
  const fmt = '{"exam":"' + String(examName || '').replace(/"/g, '\\"') + '","items":{"1":[{"type":"选择","full":4,"level":"A","for_question":"1","topic":"…","stem":"完整变式题干…","options":[{"key":"A","text":"…"},{"key":"B","text":"…"},{"key":"C","text":"…"},{"key":"D","text":"…"}],"answer":"A","analysis":"逐步解析…"}],"11":[{"type":"填空","full":5,"level":"B","for_question":"11","topic":"…","stem":"…","options":[],"answer":"…","analysis":"…"}]}}';
  const lines = [
    '你是严谨的初中数学命题老师。请为以下每个失分题号各出 1 道同构变式。只输出一个合法 JSON 对象：不要 Markdown 代码围栏，不要解释，不要聊天。',
    '【考试】' + (examName || '本次考试') + '　【班级】' + className,
    imgs.length ? ('【随附原题裁图】共 ' + imgs.length + ' 张，按顺序：' + imgs.map((x, i) => '图' + (i + 1) + '=第' + x.no + '题').join('；') + '。请逐张读图，题干/图形以原图为准。') : '【注意】本次没有随附裁图，只能依据 OCR 文字；若信息不足不要凭空编造。',
    '【你负责覆盖的题号】' + Array.from(new Set(units.flatMap((u) => u.subs))).join('、'),
    ...unitsTxt,
    '【输出 JSON 格式】' + fmt,
    '【硬性要求】',
    '1. items 的键只放你负责的题号；每道题必须是数组且至少 1 个对象，不能漏题（合并题块的每个小题号都要有）。',
    '2. 同题型、同考点、同结构、同分值，只换数据或设问，不抄原题；数字好算，答案必须唯一且可验证。',
    '3. 选择题 options 必须恰好 A、B、C、D 四个对象；填空题 options 写 []；解答题 options 写 []。',
    '4. 每个对象都要有 type/full/topic/stem/options/answer/analysis；answer 不能写略，analysis 要有实质步骤且自己算一遍验算。',
    '5. 若原题含图，要把变式所需的图形关系在题干或用文字条件写完整，不能写“如图”依赖原图；题目需自洽。',
    '6. 解析用中文、简洁但完整。现在直接输出 JSON。'
  ];
  return lines.join('\n');
}
function wbExtractVariantJson(text) {
  let t = String(text || '').trim().replace(/^\uFEFF/, '');
  t = t.replace(/^```[a-zA-Z0-9_-]*\s*/, '').replace(/\s*```\s*$/, '').trim();
  const tries = [t];
  const a = t.indexOf('{'); const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) tries.push(t.slice(a, b + 1));
  for (const s0 of tries) {
    for (const s1 of [s0, s0.replace(/,\s*([}\]])/g, '$1')]) {
      try { const j = JSON.parse(s1); if (j && typeof j === 'object') return j; } catch { /* 继续 */ }
    }
  }
  return null;
}
function wbVariantItemValid(v, u, n) {
  try {
    if (!v || typeof v !== 'object') return false;
    const st = String(v.stem || '').trim(); const ans = String(v.answer || '').trim(); const ana = String(v.analysis || '').trim();
    if (st.length < 8 || !ans || ans.length > 300 || /^(略|见解析|见答案|无|不会)$/.test(ans)) return false;
    if (ana.length < 8 || /^(略|见解析|见答案)$/.test(ana)) return false;
    const typ = String(v.type || u.type || '');
    if (/选择/.test(typ)) {
      const op = Array.isArray(v.options) ? v.options : [];
      if (op.length < 4) return false;
      if (!op.every((o) => o && String(o.key || '').trim() && String(o.text || '').trim())) return false;
      if (!/[A-Da-d]/.test(ans)) return false;
    }
    if (Number(v.full) && Number(u.full) && Number(v.full) !== Number(u.full) && !String(u.no).includes('-')) return false;
    return true;
  } catch { return false; }
}
function wbFilterVariantItems(obj, units) {
  const src = (obj && obj.items && typeof obj.items === 'object') ? obj.items : {};
  const out = {}; const missing = []; const invalid = [];
  for (const u of units) for (const n0 of u.subs) {
    const arr = Array.isArray(src[n0]) ? src[n0] : [];
    const good = [];
    for (let v of arr) {
      if (!v || typeof v !== 'object') continue;
      v = { ...v, type: v.type || u.type || '', full: v.full || u.full || 0, for_question: v.for_question || n0, topic: v.topic || u.topic || '' };
      if (wbVariantItemValid(v, u, n0)) good.push(v); else invalid.push(String(n0));
    }
    if (good.length) out[n0] = good.slice(0, 2); else missing.push(String(n0));
  }
  return { items: out, missing, invalid };
}
async function wbStreamVariantText(ctx, route, content, timeoutMs, maxTokens) {
  const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), timeoutMs);
  let text = ''; let finish = null;
  try {
    const reqObj = { provider: route.provider, model: route.model, messages: [{ role: 'user', content }], maxTokens: Number(maxTokens) || 16000, signal: ac.signal };
    if (route.reasoningEffort) reqObj.reasoningEffort = route.reasoningEffort;
    for await (const ch of route.llm.stream(reqObj)) {
      if (!ch) continue;
      if (ch.type === 'text-delta') text += ch.text || '';
      else if (ch.type === 'block-end' && ch.block && ch.block.type === 'text' && !text) text += ch.block.text || '';
      else if (ch.type === 'finish') finish = ch.reason;
    }
  } catch (e) { return { ok: false, reason: '模型连接失败：' + String((e && e.message) || e).slice(0, 140) }; }
  finally { clearTimeout(tm); }
  if (ac.signal.aborted) return { ok: false, reason: '直接生成超时（' + Math.round(timeoutMs / 1000) + ' 秒）' };
  if (!finish || finish.kind !== 'stop') {
    let fd = ''; try { fd = JSON.stringify(finish || {}).slice(0, 300); } catch { fd = ''; }
    return { ok: false, reason: '模型返回未完成：' + String(finish && finish.kind || '无结束标记') + (fd && fd !== '{}' ? '（' + fd + '）' : '') };
  }
  if (!String(text).trim()) return { ok: false, reason: '模型没有返回文字' };
  return { ok: true, text };
}
async function wbDirectVariantPart(ctx, dir, examName, className, units, outName, route) {
  try {
    let info = null; try { info = await route.llm.resolveModelInfo(route.provider, route.model); } catch { info = null; }
    const eff = { ...route };
    /* 没有显式选推理强度时，配题这步用模型的 low 档降延迟；严格验收+失败回退会话保证质量。 */
    if (!eff.reasoningEffort && info && info.reasoning && Array.isArray(info.reasoning.efforts) && info.reasoning.efforts.some((e) => e.id === 'low')) eff.reasoningEffort = 'low';
    const imgs = wbVariantImagesForUnits(dir, units);
    let content = [{ type: 'text', text: wbVariantDirectPrompt(dir, examName, className, units, imgs) }];
    let attached = 0;
    try {
      const att = svcOf(ctx, 'attachments');
      const allowImg = !!(info && Array.isArray(info.inputModalities) && info.inputModalities.includes('image'));
      if (allowImg && att && typeof att.saveImages === 'function' && imgs.length) {
        const refs = await att.saveImages(imgs.map((x) => ({ data: new Uint8Array(readFileSync(x.path)), mediaType: 'image/png', name: '原题-' + x.no + '.png' })));
        content = content.concat(refs.map((r) => ({ type: 'image', attachment: r }))); attached = refs.length;
      }
    } catch { attached = 0; /* 附件不可用则退回纯OCR文字；不会开新会话 */ }
    let sr = await wbStreamVariantText(ctx, eff, content, 120000);
    if (!sr.ok && attached && !/超时/.test(String(sr.reason || ''))) { try { sr = await wbStreamVariantText(ctx, eff, [{ type: 'text', text: wbVariantDirectPrompt(dir, examName, className, units, []) }], 80000); } catch { /* 下面报错 */ } }
    if (!sr.ok) return { ok: false, reason: sr.reason };
    const obj = wbExtractVariantJson(sr.text);
    if (!obj) return { ok: false, reason: '模型返回的JSON无法解析', text: String(sr.text).slice(0, 600) };
    const flt = wbFilterVariantItems(obj, units);
    if (!Object.keys(flt.items).length) return { ok: false, reason: '模型返回的变式缺字段或不合格（' + (flt.invalid.slice(0, 8).join('、') || '题号不符') + '；缺' + flt.missing.slice(0, 10).join('、') + '）', text: String(sr.text).slice(0, 600) };
    writeFileSync(join(dir, outName), JSON.stringify({ exam: examName || '', items: flt.items }, null, 1), 'utf8');
    return { ok: true, items: flt.items, missing: flt.missing };
  } catch (e) { return { ok: false, reason: String((e && e.message) || e).slice(0, 160) }; }
}
/* 只负责“后台直接生成变式”（不创建任何 DSH 会话，不打断用户当前对话）。 */
async function launchVariants(ctx, dir, examName, className, markFn) {
  try {
    const m0 = missingVariantUnits(dir);
    if (!m0.miss.length) return { ok: true, started: false, miss: [] };
    if (VAR_JOBS.has(dir)) return { ok: true, started: true, already: true, miss: m0.miss };
    const units = m0.miss.slice();
    const cwd = resolve(dir, '..', '..', '..', '..');   /* <工作区>/teaching/my-workbench/analysis/<本次> → 上 4 级 = 工作区 */
    /* 无头后台：直接调用当前账号的 LLM 服务（不打开会话、不询问审批）。没有可用模型时如实跳过，绝不新开对话。 */
    const route = wbVariantDirectRoute(ctx);
    if (!route) {
      const reason = '后台模型服务不可用，已跳过自动生成变式（不会新开会话，也不影响成绩诊断报告）';
      VAR_LAST_ERR.set(dir, reason);
      if (markFn) markFn('variants', '生成同构变式', 'skip', reason);
      return { ok: false, started: false, miss: m0.miss, reason };
    }
    const job = { createdAt: Date.now(), lastAttemptAt: Date.now(), retries: 0, parts: [], cwd, examName: examName || '', className: className || '', mode: 'llm', directPending: 0 };
    VAR_JOBS.set(dir, job);
    const nG = Math.max(1, Math.min(6, Math.ceil(units.length / 3)));
    const size = Math.ceil(units.length / nG);
    const groupsD = []; for (let i = 0; i < units.length; i += size) groupsD.push(units.slice(i, i + size));
    for (let gi = 0; gi < groupsD.length; gi += 1) {
      const outName = 'variants-part-' + (gi + 1) + '.json';
      const part = { file: outName, units: groupsD[gi].map((u) => u.no), startedAt: Date.now(), sessionId: '', ok: true, reason: '', direct: true, done: false };
      job.parts.push(part); job.directPending += 1;
      Promise.resolve().then(() => wbDirectVariantPart(ctx, dir, examName, className, groupsD[gi], outName, route)).then((r) => {
        part.done = true; part.ok = !!(r && r.ok); part.reason = String((r && r.reason) || '');
        if (r && r.ok) { try { writeMergedVariants(dir, examName); } catch { /* 忽略 */ } }
        else { try { appendFileSync(join(dir, 'variants-direct-errors.log'), new Date().toISOString() + ' 组' + (gi + 1) + ' [' + groupsD[gi].map((u) => u.no).join(',') + '] ' + part.reason + (r && r.text ? '\n返回片段: ' + r.text : '') + '\n', 'utf8'); } catch { /* 忽略 */ } }
      }).catch((e) => { part.done = true; part.ok = false; part.reason = String((e && e.message) || e).slice(0, 140); }).finally(() => { job.directPending -= 1; try { writeMergedVariants(dir, examName); } catch { /* 忽略 */ } });
    }
    if (markFn) markFn('variants', '生成同构变式', 'doing', '已启动后台 AI 直接生成 ' + groupsD.length + ' 组共 ' + units.length + ' 个单元的变式（不新开会话、不询问审批；后台运行）…');
    return { ok: true, started: true, miss: m0.miss, direct: true };
  } catch (e) {
    const reason = String((e && e.message) || e).slice(0, 160);
    VAR_JOBS.delete(dir);
    VAR_LAST_ERR.set(dir, reason);
    return { ok: false, started: false, miss: [], reason };
  }
}

/* 确保变式齐全：只等后台直接模型（LLM）返回并合并 part 文件；不创建会话、不重试开新会话。 */
async function ensureVariants(ctx, dir, examName, className, markFn) {
  try {
    const m0 = missingVariantUnits(dir);
    if (!m0.miss.length) {
      const j0 = VAR_JOBS.get(dir); if (j0) { try { writeMergedVariants(dir, examName); cleanupVariantParts(dir); } catch { /* 忽略 */ } VAR_JOBS.delete(dir); }
      VAR_LAST_ERR.delete(dir); return { ok: true, miss: [] };
    }
    if (!VAR_JOBS.has(dir)) {
      const lp = await launchVariants(ctx, dir, examName, className, markFn);
      if (!lp.ok) return { ok: false, miss: m0.miss, reason: lp.reason || '后台模型服务不可用，已跳过变式生成（不新开会话）' };
    }
    const job = VAR_JOBS.get(dir);
    const deadline = job.createdAt + 10 * 60 * 1000;
    let lastMark = 0;
    while (Date.now() < deadline) {
      await new Promise((r2) => setTimeout(r2, 3000));
      writeMergedVariants(dir, examName);
      const m1 = missingVariantUnits(dir);
      if (!m1.miss.length) {
        cleanupVariantParts(dir); VAR_JOBS.delete(dir); VAR_LAST_ERR.delete(dir);
        return { ok: true, miss: [] };
      }
      if (job.directPending === 0) break;
      const nowT = Date.now();
      if (markFn && nowT - lastMark > 10000) {
        lastMark = nowT;
        markFn('variants', '生成同构变式', 'doing', '后台 AI 直接生成中，已等 ' + Math.round((nowT - job.createdAt) / 1000) + ' 秒（还缺 ' + m1.miss.map((u) => '第' + u.no + '题').join('、') + '；不会新开会话）');
      }
    }
    writeMergedVariants(dir, examName);
    const m2 = missingVariantUnits(dir);
    VAR_JOBS.delete(dir);
    if (!m2.miss.length) { cleanupVariantParts(dir); VAR_LAST_ERR.delete(dir); return { ok: true, miss: [] }; }
    const reason = '后台模型生成变式不齐，仍缺：' + m2.miss.map((u) => '第' + u.no + '题').join('、') + '（未新开会话；已生成的变式保留）';
    VAR_LAST_ERR.set(dir, reason);
    return { ok: false, miss: m2.miss, reason };
  } catch (e) {
    const reason = String((e && e.message) || e).slice(0, 160);
    VAR_JOBS.delete(dir);
    VAR_LAST_ERR.set(dir, reason);
    return { ok: false, miss: [], reason };
  }
}

/* ================= 非数学学科「同类型变式题组」：不依赖原卷裁图，直接调后台 LLM 生成；不新开会话 ================= */
/* 学科错题库准入：只把“可独立成题、裁剪后题干完整”的题型放进错题库；
   阅读/完形/实验/计算/材料/写作等需要完整情境的板块不按单个选项入错题库，改到学科专项训练里整套练。数学不使用本表。 */
const WB_SUBJECT_BANK_KEYS = {
  '英语': ['single', 'vocab'],
  '语文': ['accumulate'],
  '物理': ['basic', 'choice'],
  '化学': ['choice', 'fill'],
  '道德与法治': ['choice'], '道法': ['choice'], '政治': ['choice'],
  '历史': ['choice'],
  '地理': ['choice'],
  '生物': ['choice'],
};
function wbSubjectBankAllowedKeys(subject) {
  const k = String(subject || '').trim();
  return WB_SUBJECT_BANK_KEYS[k] || WB_SUBJECT_BANK_KEYS[wbNormSubject(k)] || ['choice'];
}
const WB_SUBJECT_PRACTICE_GUIDE = {
  '英语': '按英语技能配套完整训练：单项选择出5–6道语法/词汇单项题（A–D选项、每题一个考点）；完形填空给一篇完整新语篇+10个空+解析；阅读理解给一篇完整新语篇+3–4道选择题（细节/推理/主旨），严禁只出一个选项或孤立单题；任务型阅读给完整短文+3–4个任务；词汇运用出5个词形变换/拼写并用句子给语境；书面表达给新作文题+审题+提纲+范文。听力理解/听力填空给“教师朗读稿+题目+答案”，不得依赖音频。',
  '语文': '按语文题型配套训练：积累与运用给5道字词/病句/默写/文学常识；阅读与鉴赏给一篇完整的新课外文本（记叙/说明/议论任选）+3–4道概括、赏析、作用、主旨题；古诗文阅读给一篇完整文言文或古诗+3道实词、翻译、情感赏析；写作给新作文题+审题立意+提纲+范文片段。不得把阅读单题做变式。',
  '物理': '按物理能力配套：基础填空给5个概念/单位填空；单项选择给5道带情景的题；实验探究给完整目的/器材/步骤/数据表+3问（控制变量、结论、误差）；综合计算给完整力学或电学情境+2问，写已知/公式/代入/单位。不出脱离情景的孤立计算。',
  '化学': '按化学用语与实验配套：选择给5道；填空与简答给化学用语、方程式或一幅文字化数据表+3问；实验探究给完整实验目的、操作、现象/数据+3问（结论、评价、改进）；化学计算给完整方程式情境+2问。化学式、条件、单位必须规范自洽。',
  '道法': '按法治与材料能力配套：单项选择给5道；情境简答/材料分析给一则完整时政或生活材料+2–3问，答案按“教材观点+材料分析+结论”要点化；实践探究给完整活动任务+3问（目的、步骤、建议）。不编造时政数据。',
  '历史': '按史料实证素养配套：单选给5道；识图与列举提供文字描述的地图/图片/年代信息+2问；材料解析给2则完整史料+3问（原因/影响/比较）；探究题给观点论述题，配史实提纲和论证示范。不得出现“见图”等缺图题。',
  '地理': '按地理综合思维配套：选择给5道；综合题用“文字+数据表+区域简图描述”给完整区域情境+3问，覆盖位置、自然/人文要素、人地关系；不得出现无法作答的“见图”。',
  '生物': '按生命观念与探究能力配套：选择给5道；非选择给完整实验或生理过程资料/数据+3问，必须含变量、对照、结论与规范术语；不得把单个实验小问当变式。',
};

const SUBJ_VAR_JOBS = new Map();
const SUBJ_VAR_LAST_ERR = new Map();
function wbSubjectLabelOfDir(dir) {
  try { const ex = JSON.parse(readFileSync(join(dir, 'subject_expert.json'), 'utf8')); return String(ex.subject || ex.subject_key || '学科'); } catch { return '学科'; }
}
function subjectVariantUnits(dir) {
  try {
    const ex = JSON.parse(readFileSync(join(dir, 'subject_expert.json'), 'utf8'));
    const secs = Array.isArray(ex.sections) ? ex.sections.slice() : [];
    let units = secs.filter((s) => (Number(s.lost) || 0) > 0).sort((a, b) => (Number(b.lost) || 0) - (Number(a.lost) || 0));
    if (!units.length) units = secs.slice().sort((a, b) => (a.rate == null ? 100 : a.rate) - (b.rate == null ? 100 : b.rate)).slice(0, 2);
    units = units.slice(0, 8).map((s) => ({ key: String(s.key || ''), label: String(s.label || s.key || ''), range: String(s.range || ''), full: Number(s.full) || 0, rate: s.rate, lost: Number(s.lost) || 0, points: Array.isArray(s.points) ? s.points : [], weak_items: Array.isArray(s.weak_items) ? s.weak_items : [], train: String(s.train || '') })).filter((u) => u.key);
    return { units, ex };
  } catch { return { units: [], ex: {} }; }
}
function missingSubjectVariantUnits(dir) {
  const { units, ex } = subjectVariantUnits(dir);
  let items = {}; try { const v = JSON.parse(readFileSync(join(dir, 'subject_variants.json'), 'utf8')); items = (v && v.items) || {}; } catch { items = {}; }
  const miss = units.filter((u) => !Array.isArray(items[u.key]) || !items[u.key].length);
  return { miss, units, ex, items };
}
function wbSubjectVariantValid(v, u) {
  try {
    if (!v || typeof v !== 'object') return false;
    const st = String(v.stem || '').trim(); const ans = String(v.answer || '').trim(); const ana = String(v.analysis || '').trim();
    if (st.length < 25) return false;
    if (!ans || ans.length > 8000 || /^(略|见解析|见答案|无|不会)$/.test(ans)) return false;
    if (ana.length < 10 || /^(略|见解析|见答案)$/.test(ana)) return false;
    if (Array.isArray(v.options) && v.options.length && v.options.length < 2) return false;
    return true;
  } catch { return false; }
}
function wbFilterSubjectVariantItems(obj, units) {
  const src = (obj && obj.items && typeof obj.items === 'object') ? obj.items : {};
  const out = {}; const missing = []; const invalid = [];
  for (const u of units) {
    const arr = Array.isArray(src[u.key]) ? src[u.key] : [];
    const good = [];
    for (let v of arr) {
      if (!v || typeof v !== 'object') continue;
      v = { ...v, type: v.type || '题组', full: v.full || u.full || 0, topic: v.topic || u.label || '' };
      if (wbSubjectVariantValid(v, u)) good.push(v); else invalid.push(u.key);
    }
    if (good.length) out[u.key] = good.slice(0, 1); else missing.push(u.key);
  }
  return { items: out, missing, invalid };
}
function wbSubjectVariantPrompt(dir, examName, className, units, ex) {
  const subj = String((ex && ex.subject) || wbSubjectLabelOfDir(dir) || '学科');
  let ptext = ''; try { ptext = readFileSync(join(dir, 'paper_text.txt'), 'utf8'); } catch { ptext = ''; }
  const lines = [
    '你是严谨的初中' + subj + '学科专家。请根据本班失分最重的板块，各出 1 组“学科提分专项训练”：围绕同一失分考点，以该学科真正能提分的方式安排练习，不是把数学的同类型变式机械套过来，也不是照抄原题。只输出一个合法 JSON 对象：不要 Markdown 代码围栏，不要解释，不要聊天。',
    '【学科】' + subj + '　【考试】' + (examName || '本次考试'),
    ptext ? ('【原卷文字（仅用于判断原题题型/设问方式/难度；若内容与本学科不符或不可用，以板块考点为准）】\n' + ptext.replace(/\s+/g, ' ').slice(0, 4200)) : '【无原卷文字】请按板块考点与初中常见中考题型命题，题目必须自洽，不能依赖原图、原听力音频或原阅读材料。',
    ...units.map((u) => '【板块 ' + u.key + '｜' + u.label + '】原卷题号 ' + (u.range || '—') + '｜满分 ' + u.full + ' 分｜得分率 ' + (u.rate == null ? '—' : u.rate + '%') + '｜合计失分 ' + u.lost + ' 分｜同类型考点：' + ((u.points || []).join('；') || '按原卷同类型') + (u.weak_items.length ? '｜重点失分题：' + u.weak_items.slice(0, 4).map((x) => '第' + x.no + '题（' + x.rate + '%）').join('、') : '')),
    '【输出 JSON 格式】{"exam":"' + String(examName || '').replace(/"/g, '\\"') + '","subject":"' + subj + '","items":{"板块key":[{"type":"题组","full":' + (units[0] ? units[0].full : 20) + ',"level":"B","topic":"板块/考点","stem":"完整材料+2–3道小题…","options":[],"answer":"完整参考答案（不能写略）","analysis":"逐题解析与思路"}]}}',
    '【硬性要求】',
    '1. items 的键只放上面列出的板块 key（如 ' + units.map((u) => u.key).join('、') + '）；每个板块至少 1 个对象，不能漏板块。',
    '2. 每个板块只出 1 组，但必须是完整可用的提分训练。按学科学法：' + (WB_SUBJECT_PRACTICE_GUIDE[subj] || WB_SUBJECT_PRACTICE_GUIDE[wbNormSubject(subj)] || '围绕失分考点出完整材料/情境+2–3道小题；选择题给5道并写选项；主观题写评分要点；不能出缺条件题、看图题或单选项。') + ' 所有题必须自洽，不写“如图”“见原卷”。',
    '3. 围绕同一失分考点和相近难度；练习形式由学科决定（英语重完整语篇与专项语法，语文重文本阅读与写作，物理化学重实验与规范计算，道法历史重材料论证，地理生物重图表与探究），不能只换材料照搬原题；答案必须明确、可核对。',
    '4. 每个对象必须有 type/full/level/topic/stem/options/answer/analysis；answer 不能写“略/见解析/无”；analysis 要有实质解析（选择题/填空题写依据，主观题写评分要点）。',
    '5. 不使用超出初中课标的知识；不编造教材没有的史实、实验现象或数据。现在直接输出 JSON。'
  ];
  return lines.join('\n');
}
async function wbDirectSubjectVariantPart(ctx, dir, examName, className, units, outName, route) {
  try {
    let info = null; try { info = await route.llm.resolveModelInfo(route.provider, route.model); } catch { info = null; }
    const eff = { ...route };
    if (!eff.reasoningEffort && info && info.reasoning && Array.isArray(info.reasoning.efforts) && info.reasoning.efforts.some((e) => e.id === 'low')) eff.reasoningEffort = 'low';
    const ex = subjectVariantUnits(dir).ex || {};
    const prompt = wbSubjectVariantPrompt(dir, examName, className, units, ex);
    let sr = await wbStreamVariantText(ctx, eff, [{ type: 'text', text: prompt }], 180000);
    if (!sr.ok) return { ok: false, reason: sr.reason };
    const obj = wbExtractVariantJson(sr.text);
    if (!obj) return { ok: false, reason: '模型返回的JSON无法解析', text: String(sr.text).slice(0, 600) };
    const flt = wbFilterSubjectVariantItems(obj, units);
    if (Object.keys(flt.items).length) {
      writeFileSync(join(dir, outName), JSON.stringify({ exam: examName || '', subject: ex.subject || '', items: flt.items }, null, 1), 'utf8');
      return { ok: true, items: flt.items, missing: flt.missing };
    }
    return { ok: false, reason: '模型返回的变式不合格（' + (flt.invalid.slice(0, 8).join('、') || '题号不符') + '；缺' + flt.missing.slice(0, 10).join('、') + '）', text: String(sr.text).slice(0, 600) };
  } catch (e) { return { ok: false, reason: String((e && e.message) || e).slice(0, 160) }; }
}
function mergeSubjectVariantParts(dir, examName) {
  const items = {};
  const add = (src) => { for (const k of Object.keys(src || {})) { const v = src[k]; if (Array.isArray(v) && v.length) items[k] = v; } };
  try { add(_readVarItems(join(dir, 'subject_variants.json'))); } catch { /* 忽略 */ }
  let files = []; try { files = readdirSync(dir).filter((f) => /^subject_variants-part-.*\.json$/.test(f)).sort(); } catch { files = []; }
  for (const f of files) { try { add(_readVarItems(join(dir, f))); } catch { /* 忽略 */ } }
  const n = Object.keys(items).length;
  if (n > 0) { try { writeFileSync(join(dir, 'subject_variants.json'), JSON.stringify({ exam: String(examName || ''), items }, null, 1), 'utf8'); } catch { /* 忽略 */ } }
  return n;
}
async function launchSubjectVariants(ctx, dir, examName, className, markFn) {
  try {
    const m0 = missingSubjectVariantUnits(dir);
    if (!m0.units.length) return { ok: false, skipped: true, reason: '没有可生成变式的失分板块' };
    if (!m0.miss.length) return { ok: true, started: false, miss: [] };
    if (SUBJ_VAR_JOBS.has(dir)) return { ok: true, started: true, already: true, miss: m0.miss };
    const route = wbVariantDirectRoute(ctx);
    if (!route) return { ok: false, skipped: true, reason: '后台模型服务不可用，已跳过同类型变式（不新开会话，不影响成绩诊断报告）' };
    const units = m0.miss.slice();
    const job = { createdAt: Date.now(), directPending: 0, parts: [] };
    SUBJ_VAR_JOBS.set(dir, job);
    const nG = Math.max(1, Math.min(4, Math.ceil(units.length / 2)));
    const size = Math.ceil(units.length / nG);
    const groups = []; for (let i = 0; i < units.length; i += size) groups.push(units.slice(i, i + size));
    for (let gi = 0; gi < groups.length; gi += 1) {
      const outName = 'subject_variants-part-' + (gi + 1) + '.json';
      const part = { file: outName, units: groups[gi].map((u) => u.key), done: false, ok: true, reason: '' };
      job.parts.push(part); job.directPending += 1;
      Promise.resolve().then(() => wbDirectSubjectVariantPart(ctx, dir, examName, className, groups[gi], outName, route)).then((r) => {
        part.done = true; part.ok = !!(r && r.ok); part.reason = String((r && r.reason) || '');
        if (r && r.ok) { try { mergeSubjectVariantParts(dir, examName); } catch { /* 忽略 */ } }
        else { try { appendFileSync(join(dir, 'subject_variants-errors.log'), new Date().toISOString() + ' 组' + (gi + 1) + ' [' + groups[gi].map((u) => u.key).join(',') + '] ' + part.reason + (r && r.text ? '\n返回片段: ' + r.text : '') + '\n', 'utf8'); } catch { /* 忽略 */ } }
      }).catch((e) => { part.done = true; part.ok = false; part.reason = String((e && e.message) || e).slice(0, 140); }).finally(() => { job.directPending -= 1; try { mergeSubjectVariantParts(dir, examName); } catch { /* 忽略 */ } });
    }
    if (markFn) markFn('variants', '生成同类型变式', 'doing', '已启动后台 AI 生成 ' + groups.length + ' 组共 ' + units.length + ' 个板块的同类型变式（不新开会话、不询问审批；后台运行）…');
    return { ok: true, started: true, miss: m0.miss };
  } catch (e) { const reason = String((e && e.message) || e).slice(0, 160); SUBJ_VAR_LAST_ERR.set(dir, reason); return { ok: false, reason }; }
}
async function ensureSubjectVariants(ctx, dir, examName, className, markFn) {
  try {
    const m0 = missingSubjectVariantUnits(dir);
    if (!m0.units.length) return { ok: false, skipped: true, reason: '没有可生成变式的失分板块' };
    if (!m0.miss.length) return { ok: true, miss: [] };
    if (!SUBJ_VAR_JOBS.has(dir)) {
      const lp = await launchSubjectVariants(ctx, dir, examName, className, markFn);
      if (!lp.ok) return { ok: false, skipped: !!lp.skipped, miss: m0.miss, reason: lp.reason || '后台模型服务不可用，已跳过同类型变式' };
    }
    const job = SUBJ_VAR_JOBS.get(dir);
    const deadline = job.createdAt + 8 * 60 * 1000; let lastMark = 0;
    while (Date.now() < deadline) {
      await new Promise((r2) => setTimeout(r2, 3000));
      mergeSubjectVariantParts(dir, examName);
      const m1 = missingSubjectVariantUnits(dir);
      if (!m1.miss.length) { SUBJ_VAR_JOBS.delete(dir); SUBJ_VAR_LAST_ERR.delete(dir); return { ok: true, miss: [] }; }
      if (job.directPending === 0) break;
      const nowT = Date.now();
      if (markFn && nowT - lastMark > 10000) { lastMark = nowT; markFn('variants', '生成同类型变式', 'doing', '后台 AI 生成同类型变式中，已等 ' + Math.round((nowT - job.createdAt) / 1000) + ' 秒（还缺 ' + m1.miss.map((u) => u.label).join('、') + '；不会新开会话）'); }
    }
    mergeSubjectVariantParts(dir, examName);
    const m2 = missingSubjectVariantUnits(dir);
    SUBJ_VAR_JOBS.delete(dir);
    if (!m2.miss.length) { SUBJ_VAR_LAST_ERR.delete(dir); return { ok: true, miss: [] }; }
    const reason = '后台模型生成的同类型变式不齐，仍缺：' + m2.miss.map((u) => u.label).join('、') + '（未新开会话；已生成的变式保留）';
    SUBJ_VAR_LAST_ERR.set(dir, reason); return { ok: false, miss: m2.miss, reason };
  } catch (e) { const reason = String((e && e.message) || e).slice(0, 160); SUBJ_VAR_JOBS.delete(dir); SUBJ_VAR_LAST_ERR.set(dir, reason); return { ok: false, reason }; }
}

/* 按考试名里的日期（如 2026109… / 20261126… / 2026.11.26…）判断考试先后；解析不到就用目录名/修改时间 */
function parseExamYmd(name) {
  const dg = String(name || '').replace(/[^0-9]/g, '');
  if (dg.length < 7) return 0;
  const y = Number(dg.slice(0, 4));
  if (y < 2000 || y > 2100) return 0;
  const rest = dg.slice(4);
  let mo = 0; let dd = 0;
  if (rest.length >= 4) { mo = Number(rest.slice(0, 2)); dd = Number(rest.slice(2, 4)); }
  else if (rest.length === 3) {
    mo = Number(rest.slice(0, 2)); dd = Number(rest.slice(2, 3));
    if (!(mo >= 1 && mo <= 12)) { mo = Number(rest.slice(0, 1)); dd = Number(rest.slice(1, 3)); }
  } else return 0;
  if (!(mo >= 1 && mo <= 12) || !(dd >= 1 && dd <= 31)) return 0;
  return Date.UTC(y, mo - 1, dd);
}
function analysisExamTime(dir, examName) {
  const t1 = parseExamYmd(examName);
  if (t1) return t1;
  const mm = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(basename(dir));
  if (mm) return Date.UTC(Number(mm[1]), Number(mm[2]) - 1, Number(mm[3]), Number(mm[4]), Number(mm[5]));
  try { return statSync(dir).mtimeMs; } catch { return 0; }
}
/* 找同班的上一次分析：按考试日期早于本次、且离本次最近的一次；找不到返回 null */
function findPrevAnalysis(data, cls, curDir, curExam) {
  const curT = analysisExamTime(curDir, curExam);
  const cands = [];
  const seen = new Set();
  for (const a of (data.analyses || [])) {
    if (!a.dir || a.dir === curDir || !existsSync(a.dir)) continue;
    if (cls && !(a.classId === cls.id || a.className === cls.name)) continue;
    if (seen.has(a.dir)) continue;
    seen.add(a.dir);
    let ex = a.examName || '';
    if (!ex) { try { ex = String((JSON.parse(readFileSync(join(a.dir, 'diagnosis.json'), 'utf8')).exam || {}).name || ''); } catch { /* 忽略 */ } }
    cands.push({ dir: a.dir, examName: ex, t: analysisExamTime(a.dir, ex) });
  }
  try {
    const abase = dirname(curDir);   /* <工作区>/teaching/my-workbench/analysis：模块级函数不能依赖闭包里的 root() */
    const want = cls ? String(cls.name || '').replace(/\s+/g, '') : '';
    for (const n of readdirSync(abase)) {
      const dir = join(abase, n);
      if (dir === curDir || seen.has(dir)) continue;
      if (want && n.replace(/\s+/g, '').indexOf(want) < 0) continue;
      let ex = '';
      try { ex = String((JSON.parse(readFileSync(join(dir, 'diagnosis.json'), 'utf8')).exam || {}).name || ''); } catch { continue; }
      if (!ex) continue;
      seen.add(dir);
      cands.push({ dir, examName: ex, t: analysisExamTime(dir, ex) });
    }
  } catch { /* 忽略 */ }
  const prevs = cands.filter((x) => x.t && curT && x.t < curT - 6 * 3600 * 1000).sort((a, b) => b.t - a.t);
  return prevs.length ? prevs[0] : null;
}
function prevCompareArgs(prev) {
  const out = [];
  if (!prev || !prev.dir) return out;
  try {
    const ps = ['scores.json', 'diagnosis.json'].map((f) => join(prev.dir, f)).find((p) => existsSync(p));
    if (ps) out.push('--prev-scores', ps);
    const pr = (existsSync(join(prev.dir, 'raw')) ? readdirSync(join(prev.dir, 'raw')) : []).find((n) => /综合成绩表.*\.xlsx$/i.test(n));
    if (pr) out.push('--prev-school-rank', join(prev.dir, 'raw', pr));
  } catch { /* 忽略 */ }
  return out;
}

/* 分析结束后的「自动同步」：把最新分析交付物同步进工作台数据（班级名单、错题库、整体学情缓存标记、诊断趋势兜底），
   让班级学情/座位表/错题库/工作台不用刷新就能看到最新结果。可重复调用（幂等）。 */
function syncAnalysisDeliverables(rootDir, rec, cls) {
  try {
    if (!rec || !rec.dir || !existsSync(rec.dir)) return { ok: false, reason: '分析目录不存在' };
    const data = readData(rootDir).data;
    const dir = rec.dir;
    const dgFile = join(dir, 'diagnosis.json');
    let dg = null;
    try { dg = JSON.parse(readFileSync(dgFile, 'utf8')); } catch { dg = null; }
    const examName = String(rec.examName || (dg && dg.exam && dg.exam.name) || '');
    let clsNow = null;
    const cid0 = String(rec.classId || (cls && cls.id) || '');
    const cn0 = String(rec.className || (cls && cls.name) || '');
    if (cid0) clsNow = (data.classes || []).find((c) => c.id === cid0) || null;
    if (!clsNow && cn0) clsNow = (data.classes || []).find((c) => c.name === cn0) || null;
    /* 1) 班级名单：从最新一次诊断同步 */
    let names = [];
    if (dg) names = (dg.students || []).filter((x) => x && !x.absent && x.total != null).map((x) => String(x.name || '').trim()).filter(Boolean);
    if (clsNow && names.length) clsNow.students = names;
    /* 2) 诊断趋势兜底：缺 trend 且有上一次分析 → 带 --history 补跑一次诊断 */
    let trendFixed = false;
    try {
      if (dg && !dg.trend && existsSync(join(dir, 'scores.json'))) {
        const prev = findPrevAnalysis(data, clsNow || cls || null, dir, examName);
        if (prev) {
          const ps0 = ['scores.json', 'diagnosis.json'].map((f) => join(prev.dir, f)).find((p0) => existsSync(p0));
          if (ps0) {
            const sk = join(rootDir, 'teaching', 'my-workbench', 'skills', 'junior-math-score-diagnosis', 'scripts');
            const aArgs = [join(sk, 'diagnose.py'), '--scores', join(dir, 'scores.json'), '--out', join(dir, 'diagnosis.json'), '--history', ps0];
            if (existsSync(join(dir, 'topics.json'))) aArgs.push('--paper', join(dir, 'topics.json'));
            const rr = runPy(aArgs, dir);
            if (rr && rr.ok) { try { dg = JSON.parse(readFileSync(dgFile, 'utf8')); } catch { /* 忽略 */ } trendFixed = true; }
          }
        }
      }
    } catch { /* 忽略 */ }
    /* 3) 错题库：本次考试 → data.errorBank（同班同考试覆盖，保留其它考试） */
    let bankN = 0;
    try {
      const bankDir = join(dir, '错题库');
      const cards = [];
      const walkB = (p0, depth) => {
        if (depth > 4) return;
        let ns = [];
        try { ns = readdirSync(p0); } catch { return; }
        for (const nm of ns) {
          const f0 = join(p0, nm);
          let st;
          try { st = statSync(f0); } catch { continue; }
          if (st.isDirectory()) { if (nm === '原卷') continue; walkB(f0, depth + 1); }
          else if (nm.endsWith('.json') && f0.indexOf('题目') >= 0) {
            try { const c0 = JSON.parse(readFileSync(f0, 'utf8')); if (c0 && c0.no) cards.push({ c: c0, f: f0 }); } catch { /* 忽略 */ }
          }
        }
      };
      if (existsSync(bankDir)) walkB(bankDir, 0);
      const subjNow = wbNormSubject(String(rec.subject || (dg && dg.exam && dg.exam.subject) || '数学'), '数学');
      const cidNow = clsNow ? clsNow.id : cid0;
      const cnNow = clsNow ? clsNow.name : (rec.className || cn0 || '');
      const kept = (data.errorBank || []).filter((x) => !(x.classId === cidNow && x.examName === examName && wbNormSubject(x.subject || '数学', '数学') === subjNow));
      if (!cards.length && subjNow !== '数学') { data.errorBank = kept; bankN = 0; }
      if (cards.length) {
        const tNow = nowIso();
        /* 裁图 / OCR 题干（供错题库页面展开显示错题卡片，点击看大图） */
        const cropsDir = join(dir, 'crops');
        let cropKeys = [];
        try { cropKeys = readdirSync(cropsDir).filter((f) => /^q.*\.png$/i.test(f)).map((f) => f.replace(/^q/, '').replace(/\.png$/i, '')); } catch { cropKeys = []; }
        let ocrMap = {};
        try { ocrMap = JSON.parse(readFileSync(join(dir, 'ocr-text.json'), 'utf8')); } catch { ocrMap = {}; }
        /* OCR 按题号切段：合并计分题（11-14）的 OCR 常合在一起，按“题号.”边界拆开，错题详情只显示该题的题干 */
        const ocrSegs = (function () {
          const segs = {};
          for (const k0 of Object.keys(ocrMap)) {
            const txt = String(ocrMap[k0] || '');
            const re = /(?:^|\n)\s*(\d{1,2})\s*[.、．]/g;
            const ms = []; let m0;
            while ((m0 = re.exec(txt)) !== null) ms.push({ no: m0[1], idx: m0.index, end: m0.index + m0[0].length });
            for (let i = 0; i < ms.length; i += 1) {
              const end0 = i + 1 < ms.length ? ms[i + 1].idx : txt.length;
              const seg = txt.slice(ms[i].end, end0).replace(/\s+/g, ' ').trim();
              if (seg && !segs[ms[i].no]) segs[ms[i].no] = (ms[i].no + '．' + seg).slice(0, 600);
            }
          }
          return segs;
        })();
        /* 合并计分题（如 11-14）对应成绩分析里那张合并裁图 q11-14.png */
        const mergedRangesOf = (no) => {
          const n0 = Number(no);
          for (const k0 of cropKeys) {
            if (k0.indexOf('-') > 0) {
              const ab = k0.split('-');
              if (n0 >= Number(ab[0]) && n0 <= Number(ab[1])) return { key: k0, a: Number(ab[0]), b: Number(ab[1]) };
            }
          }
          return null;
        };
        const findCrop = (no) => {
          const noS = String(no);
          const mr = mergedRangesOf(noS);
          if (mr) {
            const f0 = join(cropsDir, 'q' + mr.key + '.png');
            if (existsSync(f0)) return f0;
          }
          if (cropKeys.indexOf(noS) >= 0) return join(cropsDir, 'q' + noS + '.png');
          for (const k0 of cropKeys) {
            if (k0.indexOf('-') > 0) {
              const ab = k0.split('-');
              if (Number(noS) >= Number(ab[0]) && Number(noS) <= Number(ab[1])) return join(cropsDir, 'q' + k0 + '.png');
            }
          }
          return '';
        };
        for (const it0 of cards) {
          const c0 = it0.c;
          const noS = String(c0.no);
          const full = Number(c0.full) || 0;
          const rate = Number(c0.class_rate) || 0;
          const zc = (c0.students || []).filter((x) => Number(x.got) === 0).length;
          /* 错题裁图：优先 crops/q<题号>.png（合并题 11-14 会映射到 q11-14.png）；再找题目目录里的 第X题.png */
          let img = findCrop(noS);
          if (!img) { try { const rel = String(c0.image || c0.png || ''); if (rel) { const cand = join(dirname(it0.f), rel); if (existsSync(cand)) img = cand; } } catch { /* 忽略 */ } }
          let ocr = '';
          try {
            const mr0 = mergedRangesOf(noS);
            if (mr0) {
              /* 合并题：OCR 也取这一整块（与合并裁图一致，都是原卷错题文字，不含变式） */
              const segs0 = [];
              for (let n0 = mr0.a; n0 <= mr0.b; n0 += 1) { const s0 = ocrSegs[String(n0)] || ''; if (s0) segs0.push(s0); }
              ocr = segs0.join(String.fromCharCode(10)).slice(0, 900);
              if (!ocr) { for (const k0 of Object.keys(ocrMap)) { if (k0 === mr0.key) { ocr = String(ocrMap[k0] || '').replace(/\s+/g, ' ').trim().slice(0, 900); if (ocr) break; } } }
            } else {
              ocr = ocrSegs[noS] || '';
              if (!ocr) ocr = String(ocrMap[noS] || '').replace(/\s+/g, ' ').trim().slice(0, 600);
            }
          } catch { ocr = ''; }
          const cardText = String(c0.text || '').trim();
          kept.push({
            id: newId('b_'), classId: cidNow, className: cnNow, examId: '', examName,
            no: noS, type: String(c0.type || ''), topic: String(c0.topic || ''),
            score: full, rate, avg: Math.round(full * rate * 10) / 10, zeroCount: zc,
            file: it0.f, image: img || '', dir: dir, ocr: cardText || ocr, textKind: cardText ? String(c0.text_kind || 'info') : 'ocr', subject: subjNow, scope: 'class',
            answer: String(c0.answer || ''), analysis: String(c0.analysis || ''), answerSource: (c0.answer ? String(c0.answer_source || (String(c0.text_kind || '') === 'info' ? '上传答案' : '原卷答案')) : ''),
            createdAt: tNow,
          });
        }
        data.errorBank = kept;
        bankN = cards.length;
      }
    } catch { /* 忽略 */ }
    /* 4) 标记同步时间与记录 */
    const tSync = nowIso();
    let recNow = null;
    try {
      recNow = (data.analyses || []).find((x) => (rec.id && x.id === rec.id) || (x.dir && x.dir === dir)) || null;
      if (recNow) {
        recNow.at = recNow.at || recNow.createdAt || tSync;
        recNow.name = recNow.name || ((recNow.className || cn0 ? (recNow.className || cn0) + ' · ' : '') + (examName || '成绩分析'));
        recNow.syncedAt = recNow.createdAt || tSync;
      }
    } catch { /* 忽略 */ }
    data.settings = data.settings || {};
    data.settings.analysisSyncAt = tSync;
    data.settings.analysisSync = { classId: clsNow ? clsNow.id : cid0, className: clsNow ? clsNow.name : cn0, examName, dir, at: tSync, students: names.length, bank: bankN, examId: recNow ? recNow.id : '' };
    /* 分析完成即同步到多班对比（同场考试去重/覆盖） */
    try { syncExamsFromAnalyses(data); } catch { /* 忽略 */ }
    writeData(rootDir, data);
    return { ok: true, students: names.length, bank: bankN, examName, cls: clsNow ? clsNow.name : cn0, trendFixed };
  } catch (e) {
    return { ok: false, reason: String((e && e.message) || e).slice(0, 120) };
  }
}

/* 整年级质量分析报告产物（多班对比页的「打开/下载」按钮用）：扫描报告目录里的 docx/xlsx/pptx，不依赖用户手工登记 */
function gradeReportDirs(rootDir) {
  const out = [];
  const seen = new Set();
  for (const base of [String(rootDir || ''), join(String(rootDir || ''), '2026-11期中分析'), join(String(rootDir || ''), 'teaching', 'my-workbench', 'grade-reports')]) {
    if (!base) continue;
    let names = [];
    try { names = readdirSync(base); } catch { names = []; }
    for (const nm of names) {
      if (!/^质量分析报告/.test(nm)) continue;
      const dir = resolve(join(base, nm));
      if (seen.has(dir.toLowerCase())) continue;
      let st;
      try { st = statSync(dir); } catch { continue; }
      if (!st.isDirectory()) continue;
      let has = false;
      try { has = readdirSync(dir).some((f) => /\.(pptx|docx|xlsx|pdf)$/i.test(f)); } catch { has = false; }
      if (!has) continue;
      seen.add(dir.toLowerCase());
      out.push({ dir, name: nm, mtime: st.mtimeMs || 0 });
    }
  }
  out.sort((a, b) => b.mtime - a.mtime);
  return out;
}
function gradeReports(rootDir) {
  const reports = [];
  const order = ['pptx', 'docx', 'xlsx'];
  for (const d of gradeReportDirs(rootDir)) {
    const byStem = new Map();
    let files = [];
    try { files = readdirSync(d.dir); } catch { files = []; }
    for (const fn of files) {
      const m = /^(.*)\.(pptx|docx|xlsx)$/i.exec(fn);
      if (!m) continue;
      let st;
      try { st = statSync(join(d.dir, fn)); } catch { continue; }
      if (!st.isFile()) continue;
      const kind = m[2].toLowerCase();
      if (!byStem.has(m[1])) byStem.set(m[1], []);
      byStem.get(m[1]).push({ kind, name: fn, path: join(d.dir, fn), size: st.size, mtime: st.mtime.toISOString() });
    }
    for (const [stem, fsx] of byStem.entries()) {
      fsx.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
      const kinds = fsx.map((f) => f.kind);
      if (!kinds.includes('pptx') && !kinds.includes('docx')) continue;
      reports.push({
        id: d.name + '|' + stem,
        title: stem,
        dir: d.dir,
        updatedAt: fsx[0].mtime,
        files: fsx,
        kinds,
        hasAll: order.every((k) => kinds.includes(k)),
      });
    }
  }
  reports.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return reports;
}
function isGradeReportPath(rootDir, fullPath) {
  try {
    const fp = resolve(String(fullPath || ''));
    if (!/\.(pptx|docx|xlsx|pdf)$/i.test(fp)) return false;
    const lower = fp.toLowerCase();
    for (const d of gradeReportDirs(rootDir)) {
      const dl = d.dir.toLowerCase();
      if (lower.startsWith(dl + '\\')) return true;
    }
  } catch { /* 忽略 */ }
  return false;
}

function stepOk(a) {
  return !!(a && Array.isArray(a.steps) && a.steps.length && a.steps.every((x) => x.status === 'done'));
}

const SHEET_JOBS = new Map();

function workspaceRoot(ctx) {
  const reg = svcOf(ctx, 'workspaceRegistry');
  let listed = [];
  try { listed = (reg && typeof reg.list === 'function' ? reg.list() : []) || []; } catch { listed = []; }
  const norm = (p) => String(p || '').replace(/[\\/]+$/, '').toLowerCase();
  const known = (p) => !listed.length || listed.some((w) => w && norm(w.path) === norm(p));
  try {
    const sc = svcOf(ctx, 'sessionController');
    const cur = sc && typeof sc.current === 'function' ? sc.current() : undefined;
    const wid = cur && (cur.workspaceId || (cur.workspace && cur.workspace.id));
    if (wid && reg && typeof reg.get === 'function') {
      const w = reg.get(wid);
      if (w && w.path && known(w.path)) return w.path;
    }
    const p = cur && (cur.workspacePath || (cur.workspace && cur.workspace.path));
    if (p && known(p)) return p;
  } catch { /* 下一个 */ }
  try {
    const hit = listed.find((w) => w && w.path);
    if (hit) return hit.path;
  } catch { /* 忽略 */ }
  return process.cwd();
}

const dataFile = (root) => join(root, 'teaching', 'my-workbench', 'data.json');
const uploadsDir = (root) => join(root, 'teaching', 'my-workbench', 'uploads');

/* ================= 静态数据加密（AES-256-GCM，主密钥由 Windows DPAPI 封装） =================
 * data.json 与课程表数据以随机 IV + 认证标签的密文形式落盘；主密钥只以当前 Windows 用户的
 * DPAPI 密文保存在 my-workbench/.vault-key.json，不随页面/API 返回，也不写入日志。
 * 这是“本机同一 Windows 用户”级保护：可阻止直接拿文件、换账号或简单离线查看，不能替代杀毒/系统补丁。
 */
const VAULT_FORMAT = 'my-workbench-vault';
const VAULT_VERSION = 1;
const VAULT_KEY_WRAP = 'dpapi-currentuser';
const VAULT_KEY_FILE = '.vault-key.json';
const VAULT_KEY_CACHE = new Map();

function wbVaultKeyPath(root) { return join(root, 'teaching', 'my-workbench', VAULT_KEY_FILE); }
function wbDpapi(buf, protect) {
  const ps = join(process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const exe = existsSync(ps) ? ps : 'powershell.exe';
  try {
    const out = execFileSync(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', protect ? DPAPI_WRAP_PS : DPAPI_UNWRAP_PS], {
      input: buf.toString('base64'), encoding: 'utf8', timeout: 20000, windowsHide: true, maxBuffer: 1024 * 1024,
    });
    return Buffer.from(String(out || '').replace(/\s+/g, ''), 'base64');
  } catch (e) {
    throw new Error('系统密钥保护失败（Windows DPAPI 不可用）：' + String((e && e.message) || e).slice(0, 120));
  }
}
function wbVaultKey(root, create) {
  const kp = wbVaultKeyPath(root);
  const cacheKey = kp.toLowerCase();
  if (VAULT_KEY_CACHE.has(cacheKey)) return VAULT_KEY_CACHE.get(cacheKey);
  if (existsSync(kp)) {
    let j = null;
    try { j = JSON.parse(readFileSync(kp, 'utf8')); } catch { /* 下面统一报错 */ }
    if (!j || j.format !== 'my-workbench-vault-key' || j.wrap !== VAULT_KEY_WRAP || typeof j.wrappedKey !== 'string') throw new Error('数据密钥文件损坏或格式不对');
    const key = wbDpapi(Buffer.from(j.wrappedKey, 'base64'), false);
    if (!key || key.length !== 32) throw new Error('数据密钥解封失败（长度不符）');
    VAULT_KEY_CACHE.set(cacheKey, key);
    return key;
  }
  if (!create) throw new Error('找不到加密数据的主密钥');
  const key = randomBytes(32);
  const wrapped = wbDpapi(key, true);
  const kf = { format: 'my-workbench-vault-key', version: 1, wrap: VAULT_KEY_WRAP, wrappedKey: wrapped.toString('base64'), createdAt: nowIso() };
  mkdirSync(dirname(kp), { recursive: true });
  writeFileSync(kp, JSON.stringify(kf, null, 2), { encoding: 'utf8', mode: 0o600 });
  VAULT_KEY_CACHE.set(cacheKey, key);
  return key;
}
function wbVaultAad(label) { return Buffer.from('my-workbench-vault|' + String(label || 'data') + '|v1', 'utf8'); }
function wbVaultEncrypt(obj, root, label) {
  const key = wbVaultKey(root, true);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(wbVaultAad(label));
  const ct = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(obj), 'utf8')), cipher.final()]);
  return JSON.stringify({ format: VAULT_FORMAT, version: VAULT_VERSION, alg: 'AES-256-GCM', keyId: createHash('sha256').update(key).digest('hex').slice(0, 16), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: ct.toString('base64') });
}
function wbVaultDecrypt(text, root, label) {
  let env = null;
  try { env = JSON.parse(text); } catch { throw new Error('加密数据文件不是合法 JSON'); }
  if (!env || env.format !== VAULT_FORMAT) return null;
  if (env.version !== VAULT_VERSION || env.alg !== 'AES-256-GCM') throw new Error('不支持的加密数据版本');
  const key = wbVaultKey(root, false);
  const keyId = createHash('sha256').update(key).digest('hex').slice(0, 16);
  if (env.keyId && env.keyId !== keyId) throw new Error('加密数据的密钥不匹配');
  const iv = Buffer.from(String(env.iv || ''), 'base64');
  const tag = Buffer.from(String(env.tag || ''), 'base64');
  if (iv.length !== 12 || tag.length !== 16) throw new Error('加密数据格式错误');
  try {
    const d = createDecipheriv('aes-256-gcm', key, iv);
    d.setAAD(wbVaultAad(label));
    d.setAuthTag(tag);
    const pt = Buffer.concat([d.update(Buffer.from(String(env.data || ''), 'base64')), d.final()]);
    return JSON.parse(pt.toString('utf8'));
  } catch { throw new Error('加密数据完整性校验失败（可能被篡改或密钥不匹配）'); }
}
function wbReadVaultJson(file, root, label) {
  if (!existsSync(file)) return null;
  const text = readFileSync(file, 'utf8');
  const plain = wbVaultDecrypt(text, root, label);
  return plain === null ? JSON.parse(text) : plain;
}
function wbAtomicWrite(file, body) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid + '-' + randomBytes(4).toString('hex');
  writeFileSync(tmp, body, { encoding: 'utf8', mode: 0o600 });
  try {
    for (let i = 0; i < 10; i += 1) {
      try { renameSync(tmp, file); return; } catch (e) {
        const until = Date.now() + 30 * (i + 1);
        while (Date.now() < until) { /* 等文件锁释放 */ }
      }
    }
    throw new Error('替换加密数据文件失败');
  } finally { try { if (existsSync(tmp)) rmSync(tmp, { force: true }); } catch { /* 忽略 */ } }
}
function wbWriteVaultJson(file, obj, root, label) {
  const sealed = wbVaultEncrypt(obj, root, label);
  wbAtomicWrite(file, sealed);
  return sealed;
}
/* 旧版学生信息导入原表（xlsx/csv 明文）启动时自动迁入密文金库并删除明文；旧导出临时明细 JSON 一并清理。 */
function wbHardenLegacyStudentFiles(rootDir) {
  let moved = 0;
  try {
    const up = join(rootDir, 'teaching', 'my-workbench', 'uploads');
    if (existsSync(up)) {
      for (const day of readdirSync(up)) {
        const d0 = join(up, day); let st0 = null; try { st0 = statSync(d0); } catch { continue; } if (!st0 || !st0.isDirectory()) continue;
        for (const n of readdirSync(d0)) {
          if (!/^student-import-.*\.(xlsx|xlsm|csv|xls)$/i.test(n)) continue;
          const fp = join(d0, n); if (!existsSync(fp)) continue;
          let buf = null; try { buf = readFileSync(fp); } catch { continue; }
          const out = fp + '.wbvault';
          try {
            const sealed = wbVaultEncrypt({ kind: 'student-import-file', name: n, size: buf.length, data: buf.toString('base64') }, rootDir, 'student-import');
            const back = wbVaultDecrypt(sealed, rootDir, 'student-import');
            if (!back || Buffer.from(back.data, 'base64').equals(buf)) {
              writeFileSync(out, sealed, 'utf8');
              rmSync(fp, { force: true }); moved += 1;
            }
          } catch { /* 单文件失败不破坏原文件 */ }
        }
      }
    }
    const ex = join(rootDir, 'teaching', 'my-workbench', 'exports');
    if (existsSync(ex)) {
      for (const n of readdirSync(ex)) { if (/^student-overview-export-.*\.json$/i.test(n)) { try { rmSync(join(ex, n), { force: true }); } catch { /* 忽略 */ } } }
    }
  } catch { /* 忽略 */ }
  return moved;
}

/* 首次加载新版：把旧明文 data.json / 课程表改为密文；旧明文只保存在内存，不另留明文备份。迁移前先做完整解密回读。 */
function wbMigrateVaultFiles(rootDir) {
  const jobs = [
    { file: dataFile(rootDir), label: 'data', normalizeData: true },
    { file: join(rootDir, 'teaching', 'course-table', 'data.json'), label: 'course', normalizeData: false },
  ];
  const migrated = [];
  for (const job of jobs) {
    if (!existsSync(job.file)) continue;
    const rawText = readFileSync(job.file, 'utf8');
    let obj = JSON.parse(rawText);
    if (obj && obj.format === VAULT_FORMAT) continue;
    if (job.normalizeData) obj = normalize(obj);
    if (job.label === 'course' && (!obj || !Array.isArray(obj.periods) || !Array.isArray(obj.courses))) throw new Error('课程表数据格式不对，跳过加密迁移');
    const sealed = wbVaultEncrypt(obj, rootDir, job.label);
    const back = wbVaultDecrypt(sealed, rootDir, job.label);
    if (!back || JSON.stringify(back) !== JSON.stringify(obj)) throw new Error('加密迁移回读校验失败：' + job.label);
    const dirB = join(rootDir, 'teaching', 'my-workbench', 'backups', 'vault');
    mkdirSync(dirB, { recursive: true });
    const stamp = nowIso().replace(/[:.]/g, '-');
    writeFileSync(join(dirB, job.label + '-' + stamp + '.enc.json'), sealed, { encoding: 'utf8', flag: 'wx' });
    wbAtomicWrite(job.file, sealed);
    migrated.push(job.label);
  }
  return migrated;
}

/* ---------------- 数据 ---------------- */

/* ================= 教师头像（32 张：用户提供的透明底 PNG，16 学科×男/女） =================
 * 学科×男/女。这里保存公开元数据；实际图片在 assets/avatars/，通过只读接口供页面显示。
 * 用户自定义头像不入磁盘图片目录，而是 320px WebP data URL 随已加密的 profile 一起保存。
 */
const WB_PLUGIN_DIR = dirname(fileURLToPath(import.meta.url));
const WB_AVATAR_DIR = join(WB_PLUGIN_DIR, 'assets', 'avatars');

/* 教案模板按需下载：2.5MB 的 docx 占旧安装包 70%，不随每次更新下发；第一次用教案工坊时下载并缓存到工作区。 */
const WB_LESSON_TEMPLATE_SIZE = 2632070;

const wbLessonTemplatePending = new Map();
async function wbEnsureLessonTemplate(rootDir) {
  const cache = join(rootDir, 'teaching', 'my-workbench', 'lesson-template.docx');
  const good = (p) => {
    try { return existsSync(p) && statSync(p).size === WB_LESSON_TEMPLATE_SIZE && createHash('sha256').update(readFileSync(p)).digest('hex') === WB_LESSON_TEMPLATE_SHA256; } catch { return false; }
  };
  if (good(cache)) return cache;
  const bundled = join(WB_PLUGIN_DIR, 'lesson-template.docx');
  if (good(bundled)) return bundled;
  const old = wbLessonTemplatePending.get(cache); if (old) return old;
  const p = (async () => {
    const base = 'https://raw.githubusercontent.com/' + UPDATE_REPO + '/v' + PLUGIN_VERSION + '/lesson-template.docx';
    const urls = ['https://gh-proxy.com/' + base, base];
    let last = '';
    for (const u of urls) {
      try {
        const r = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(60000), headers: { 'User-Agent': 'my-workbench/' + PLUGIN_VERSION } });
        if (!r.ok) { last = 'HTTP ' + r.status; continue; }
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length !== WB_LESSON_TEMPLATE_SIZE || createHash('sha256').update(buf).digest('hex') !== WB_LESSON_TEMPLATE_SHA256) { last = 'SHA-256 校验失败'; continue; }
        mkdirSync(dirname(cache), { recursive: true });
        const tmp = cache + '.tmp-' + Date.now();
        writeFileSync(tmp, buf, { mode: 0o600 });
        try { rmSync(cache, { force: true }); } catch { /* 忽略 */ }
        renameSync(tmp, cache);
        return cache;
      } catch (e) { last = String((e && e.message) || e).slice(0, 100); }
    }
    throw new Error('教案模板下载失败：' + (last || '网络不可用'));
  })();
  wbLessonTemplatePending.set(cache, p);
  try { return await p; } finally { wbLessonTemplatePending.delete(cache); }
}
/* 市场安装副本位于 profile/node_modules，不在 <工作区>/my-workbench。插件自带脚本必须用自身目录定位。 */
function ensureBundledSkills(rootDir) {
  /* 每次启动与插件更新都做增量同步：新增/修改的技能脚本必须覆盖工作区旧副本，否则新版本分析脚本不会生效。 */
  try {
    const src = join(WB_PLUGIN_DIR, 'assets', 'skills', 'junior-math-score-diagnosis');
    const dst = join(rootDir, 'teaching', 'my-workbench', 'skills', 'junior-math-score-diagnosis');
    if (!existsSync(join(src, 'SKILL.md'))) return false;
    mkdirSync(dst, { recursive: true });
    let changed = 0;
    const walk = (rel) => {
      const sd = rel ? join(src, rel) : src;
      let ents = []; try { ents = readdirSync(sd, { withFileTypes: true }); } catch { return; }
      for (const ent of ents) {
        if (ent.name === '__pycache__') continue;
        const r = rel ? join(rel, ent.name) : ent.name;
        if (ent.isDirectory()) { walk(r); continue; }
        const sf = join(src, r); const df = join(dst, r);
        let same = false;
        try { if (existsSync(df)) { const ba = readFileSync(sf); const bb = readFileSync(df); same = ba.length === bb.length && createHash('sha256').update(ba).digest('hex') === createHash('sha256').update(bb).digest('hex'); } } catch { /* 比较失败就重拷 */ }
        if (!same) { mkdirSync(dirname(df), { recursive: true }); cpSync(sf, df, { force: true }); changed += 1; }
      }
    };
    walk('');
    return changed > 0;
  } catch { return false; }
}

const TEACHER_AVATARS = TEACHER_AVATAR_GROUPS.flatMap(([code, subject]) => [
  { id: 'teacher-' + code + '-m', code, subject, gender: '男', label: subject + ' · 男老师', file: 'teacher-' + code + '-m.png' },
  { id: 'teacher-' + code + '-f', code, subject, gender: '女', label: subject + ' · 女老师', file: 'teacher-' + code + '-f.png' },
]);
const TEACHER_AVATAR_BY_ID = Object.fromEntries(TEACHER_AVATARS.map((a) => [a.id, a]));
const OLD_AVATAR_IDS = new Set(['cat', 'bear', 'fox', 'panda', 'rabbit', 'penguin']);

const CUSTOM_AVATAR_MAX = 900 * 1024;
function defaultTeacherAvatar(subject) {
  const s = String(subject || '');
  let code = '';
  if (/道法|政治|思想品德|思政/.test(s)) code = 'morality';
  else if (/信息科技|信息技术/.test(s)) code = 'it';
  else if (/综合实践|实践/.test(s)) code = 'practice';
  else if (/心理健康|心理/.test(s)) code = 'morality'; /* 新素材包未单列心理/书法，用相近学科兜底 */
  else if (/书法/.test(s)) code = 'chinese';
  else if (/劳动/.test(s)) code = 'labor';
  else if (/历史/.test(s)) code = 'history';
  else if (/科学/.test(s)) code = 'science';
  const hit = code ? TEACHER_AVATAR_GROUPS.find(([c2]) => c2 === code) : TEACHER_AVATAR_GROUPS.find(([, label]) => s.indexOf(label) >= 0);
  return hit ? ('teacher-' + hit[0] + '-m') : 'teacher-math-m';
}
function validCustomAvatar(s) {
  const v = String(s || '');
  if (!CUSTOM_AVATAR_RE.test(v) || v.length > CUSTOM_AVATAR_MAX) return false;
  try {
    const raw = Buffer.from(v.slice(v.indexOf(',') + 1), 'base64');
    if (raw.length < 100 || raw.length > CUSTOM_AVATAR_MAX) return false;
    if (/^data:image\/png/.test(v)) return raw[0] === 0x89 && raw[1] === 0x50 && raw[2] === 0x4E && raw[3] === 0x47;
    if (/^data:image\/jpeg/.test(v)) return raw[0] === 0xFF && raw[1] === 0xD8;
    if (/^data:image\/webp/.test(v)) return raw.slice(0, 4).toString('ascii') === 'RIFF' && raw.slice(8, 12).toString('ascii') === 'WEBP';
    return false;
  } catch { return false; }
}
function normalizeAvatar(v, subject) {
  const s = String(v || '');
  if (TEACHER_AVATAR_BY_ID[s]) return s;
  if (validCustomAvatar(s)) return s;
  /* 旧版 cat/bear/... 不再作为首选：升级后自动落到按学科匹配的新教师头像；用户可随时换。 */
  return defaultTeacherAvatar(subject);
}

/* ---------------- 学生个人信息：字段白名单、校验与生命周期 ---------------- */

const STUDENT_PROFILE_FIELDS = STUDENT_PROFILE_CORE_FIELDS.concat(STUDENT_SMALLTABLE_FIELDS, STUDENT_PROFILE_EXTRA_FIELDS);

function cleanStudentText(v, max, multiline) {
  let s = (typeof v === 'string' || typeof v === 'number') ? String(v) : '';
  s = s.replace(/\r\n?/g, '\n');
  if (multiline) s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\n{3,}/g, '\n\n');
  else s = s.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ');
  return s.trim().slice(0, max);
}
function validStudentBirthDate(s) {
  const v = String(s || '');
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}
function studentAgeFromBirth(bd) {
  try {
    if (!validStudentBirthDate(bd)) return '';
    const [y, mo, d] = String(bd).split('-').map(Number);
    const now = new Date(); const ny = now.getFullYear(), nmo = now.getMonth() + 1, nd = now.getDate();
    let age = ny - y - ((nmo < mo || (nmo === mo && nd < d)) ? 1 : 0);
    return age >= 0 && age <= 60 ? age : '';
  } catch { return ''; }
}
function validStudentIdCard(s) {
  const v = String(s || '').toUpperCase();
  if (!/^[1-9]\d{5}(18|19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[0-9X]$/.test(v)) return false;
  const y = Number(v.slice(6, 10)), mo = Number(v.slice(10, 12)), d = Number(v.slice(12, 14));
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return false;
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const codes = '10X98765432';
  let sum = 0; for (let i = 0; i < 17; i += 1) sum += Number(v[i]) * weights[i];
  return codes[sum % 11] === v[17];
}
function normalizeStudentIdCard(v) { return cleanStudentText(v, 18, false).replace(/\s+/g, '').toUpperCase(); }
function normalizeStudentBankCard(v) { return cleanStudentText(v, STUDENT_PROFILE_LIMITS.bankCard, false).replace(/[\s-]/g, ''); }
function validStudentPhone(s) { const d = String(s || '').replace(/\D/g, ''); return d.length >= 7 && d.length <= 20; }
function cleanStoredStudentFields(p) {
  const src = p || {};
  const gender = ['男', '女'].indexOf(String(src.gender || '').trim()) >= 0 ? String(src.gender).trim() : '';
  const idCard0 = normalizeStudentIdCard(src.idCard);
  let bd = String(src.birthDate || '').trim();
  /* 出生日期以身份证号为准：有合法身份证就自动取第 7–14 位，旧的/导入口填的不一致时也改回身份证日期。 */
  if (validStudentIdCard(idCard0)) bd = idCard0.slice(6, 10) + '-' + idCard0.slice(10, 12) + '-' + idCard0.slice(12, 14);
  else if (!validStudentBirthDate(bd)) bd = '';
  const yesNo = (v) => (['是', '否'].indexOf(String(v || '').trim()) >= 0 ? String(v).trim() : '');
  const smallTable = yesNo(src.smallTable);
  return {
    rollStatus: cleanStudentText(src.rollStatus, STUDENT_PROFILE_LIMITS.rollStatus, false),
    rollNo: cleanStudentText(src.rollNo, STUDENT_PROFILE_LIMITS.rollNo, false),
    idCard: idCard0,
    gender,
    leftBehind: yesNo(src.leftBehind),
    boarding: yesNo(src.boarding),
    migrant: yesNo(src.migrant),
    relation: cleanStudentText(src.relation, STUDENT_PROFILE_LIMITS.relation, false),
    economic: cleanStudentText(src.economic, STUDENT_PROFILE_LIMITS.economic, false),
    parentContact: cleanStudentText(src.parentContact, STUDENT_PROFILE_LIMITS.parentContact, false),
    smallTable,
    smallTableName: smallTable === '是' ? cleanStudentText(src.smallTableName, STUDENT_PROFILE_LIMITS.smallTableName, false) : '',
    smallTableAddress: smallTable === '是' ? cleanStudentText(src.smallTableAddress, STUDENT_PROFILE_LIMITS.smallTableAddress, false) : '',
    smallTableFloor: smallTable === '是' ? cleanStudentText(src.smallTableFloor, STUDENT_PROFILE_LIMITS.smallTableFloor, false) : '',
    address: cleanStudentText(src.address, STUDENT_PROFILE_LIMITS.address, false),
    guardian: cleanStudentText(src.guardian, STUDENT_PROFILE_LIMITS.guardian, false),
    guardianPhone: cleanStudentText(src.guardianPhone != null ? src.guardianPhone : src.phone, STUDENT_PROFILE_LIMITS.guardianPhone, false),
    father: cleanStudentText(src.father, STUDENT_PROFILE_LIMITS.father, false),
    fatherPhone: cleanStudentText(src.fatherPhone, STUDENT_PROFILE_LIMITS.fatherPhone, false),
    fatherIdCard: normalizeStudentIdCard(src.fatherIdCard),
    mother: cleanStudentText(src.mother, STUDENT_PROFILE_LIMITS.mother, false),
    motherPhone: cleanStudentText(src.motherPhone, STUDENT_PROFILE_LIMITS.motherPhone, false),
    motherIdCard: normalizeStudentIdCard(src.motherIdCard),
    familySituation: cleanStudentText(src.familySituation, STUDENT_PROFILE_LIMITS.familySituation, true),
    cardHolder: cleanStudentText(src.cardHolder, STUDENT_PROFILE_LIMITS.cardHolder, false),
    bankCard: normalizeStudentBankCard(src.bankCard != null ? src.bankCard : src.bankCardNo),
    birthDate: bd,
    age: (function () { if (validStudentBirthDate(bd)) return String(studentAgeFromBirth(bd)); const ag = String(src.age == null ? '' : src.age).replace(/\D/g, ''); const n0 = Number(ag); return ag && n0 >= 3 && n0 <= 40 ? String(n0) : ''; })(),
    note: cleanStudentText(src.note, STUDENT_PROFILE_LIMITS.note, true),
  };
}
/* 核心字段共 19 项；选择「住小饭桌」时再加上名称 / 地址 / 楼层 3 项。 */
function studentProfileProgress(p) {
  const x = p || {};
  const keys = STUDENT_PROFILE_CORE_FIELDS.concat(x.smallTable === '是' ? STUDENT_SMALLTABLE_FIELDS : []);
  const filled = keys.filter((k) => !!String(x[k] || '').trim()).length;
  return { filled, total: keys.length, complete: keys.length > 0 && filled === keys.length };
}
function countStudentProfileFields(p) { return studentProfileProgress(p).filled; }
function hasStudentProfileData(p) { const x = p || {}; return STUDENT_PROFILE_FIELDS.some((k) => !!String(x[k] || '').trim()); }
/* 只更新请求里出现的字段：面板整表提交可清空单项，AI 工具可以只补一个字段；旧字段 phone 仍映射为 guardianPhone。 */
function buildStudentProfileFields(body, existing) {
  const b = body || {}, old = existing || {};
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const pick = (k) => (has(k) ? b[k] : old[k]);
  const g = cleanStudentText(pick('gender'), 8, false);
  if (g && g !== '男' && g !== '女') return { ok: false, reason: '性别只能选「男」「女」或留空' };
  const out = { gender: g };
  const enumPick = (k) => cleanStudentText(pick(k), 8, false);
  for (const k of ['leftBehind', 'boarding', 'smallTable', 'migrant']) {
    const v = enumPick(k);
    if (v && v !== '是' && v !== '否') return { ok: false, reason: STUDENT_PROFILE_LABELS[k] + '只能选「是」「否」或留空' };
    out[k] = v;
  }
  const textKeys = ['rollStatus', 'rollNo', 'guardian', 'father', 'mother', 'address', 'smallTableName', 'smallTableAddress', 'smallTableFloor', 'familySituation', 'cardHolder', 'note', 'relation', 'economic'];
  for (const k of textKeys) {
    const v = pick(k);
    if (v != null && typeof v !== 'string' && typeof v !== 'number') return { ok: false, reason: STUDENT_PROFILE_LABELS[k] + '格式不正确' };
    const s = (v == null ? '' : String(v)).replace(/\r\n?/g, '\n');
    if (s.length > STUDENT_PROFILE_LIMITS[k]) return { ok: false, reason: STUDENT_PROFILE_LABELS[k] + '最多 ' + STUDENT_PROFILE_LIMITS[k] + ' 个字' };
    out[k] = cleanStudentText(s, STUDENT_PROFILE_LIMITS[k], k === 'note' || k === 'familySituation');
  }
  for (const k of STUDENT_PHONE_FIELDS) {
    const v = (k === 'guardianPhone' && has('guardianPhone')) ? b.guardianPhone : (k === 'guardianPhone' && !has('guardianPhone') && has('phone')) ? b.phone : pick(k);
    if (v != null && typeof v !== 'string' && typeof v !== 'number') return { ok: false, reason: STUDENT_PROFILE_LABELS[k] + '格式不正确' };
    const s = (v == null ? '' : String(v)).replace(/\r\n?/g, '\n');
    if (s.length > STUDENT_PROFILE_LIMITS[k]) return { ok: false, reason: STUDENT_PROFILE_LABELS[k] + '最多 ' + STUDENT_PROFILE_LIMITS[k] + ' 个字' };
    out[k] = cleanStudentText(s, STUDENT_PROFILE_LIMITS[k], false);
    if (out[k] && !validStudentPhone(out[k])) return { ok: false, reason: STUDENT_PROFILE_LABELS[k] + '应为 7–20 位数字（可含 +、-、空格或括号），或留空' };
  }
  const idRaw = pick('idCard');
  if (idRaw != null && typeof idRaw !== 'string' && typeof idRaw !== 'number') return { ok: false, reason: '身份证号格式不正确' };
  const idText = (idRaw == null ? '' : String(idRaw)).replace(/\s+/g, '');
  if (idText.length > 18) return { ok: false, reason: '身份证号应为 18 位，不能多于 18 位' };
  const idCard = normalizeStudentIdCard(idText);
  if (idCard && !validStudentIdCard(idCard)) return { ok: false, reason: '身份证号格式或校验位不正确（应为 18 位居民身份证号）' };
  out.idCard = idCard;
  const idBirth0 = validStudentIdCard(idCard) ? (idCard.slice(6, 10) + '-' + idCard.slice(10, 12) + '-' + idCard.slice(12, 14)) : '';
  for (const k of ['fatherIdCard', 'motherIdCard']) {
    const pidRaw = pick(k);
    if (pidRaw != null && typeof pidRaw !== 'string' && typeof pidRaw !== 'number') return { ok: false, reason: STUDENT_PROFILE_LABELS[k] + '格式不正确' };
    const pidText = (pidRaw == null ? '' : String(pidRaw)).replace(/\s+/g, '');
    if (pidText.length > 18) return { ok: false, reason: STUDENT_PROFILE_LABELS[k] + '不能多于 18 位（没有可填「无」）' };
    const pid = normalizeStudentIdCard(pidText);
    if (pid && pid !== '无' && !validStudentIdCard(pid)) return { ok: false, reason: STUDENT_PROFILE_LABELS[k] + '格式或校验位不正确（应为 18 位居民身份证号；没有可填「无」）' };
    out[k] = pid;
  }
  const bankRaw = pick('bankCard');
  if (bankRaw != null && typeof bankRaw !== 'string' && typeof bankRaw !== 'number') return { ok: false, reason: '银行卡账号格式不正确' };
  const bankText = bankRaw == null ? '' : String(bankRaw);
  if (bankText.length > 40) return { ok: false, reason: '银行卡账号最多 40 个字符' };
  out.bankCard = normalizeStudentBankCard(bankText);
  if (out.bankCard && !/^\d{12,19}$/.test(out.bankCard)) return { ok: false, reason: '银行卡账号应为 12–19 位数字，或留空' };
  let bd = String(pick('birthDate') == null ? '' : pick('birthDate')).trim();
  if (idBirth0) bd = idBirth0;
  else if (bd && !validStudentBirthDate(bd)) return { ok: false, reason: '出生日期格式不正确（应为有效的年-月-日）' };
  out.birthDate = bd;
  if (bd) out.age = String(studentAgeFromBirth(bd));
  else {
    const agRaw = pick('age');
    if (agRaw != null && agRaw !== '' && !/^\d{1,2}$/.test(String(agRaw).trim())) return { ok: false, reason: '年龄应为 3–40 的整数或留空' };
    const agN = Number(String(agRaw == null ? '' : agRaw).trim());
    if (String(agRaw == null ? '' : agRaw).trim() && !(agN >= 3 && agN <= 40)) return { ok: false, reason: '年龄应为 3–40 的整数或留空' };
    out.age = String(agRaw == null ? '' : agRaw).trim() === '' ? '' : String(agN);
  }
  if (out.smallTable !== '是') { for (const k of STUDENT_SMALLTABLE_FIELDS) out[k] = ''; }
  /* 26 列表头只保留「小饭桌」一列；小饭桌=是 时名称/地址/楼层改为可选，保留旧字段读写。 */
  return { ok: true, fields: out };
}
function findStudentProfile(data, classId, name) {
  return (data.studentProfiles || []).find((p) => p.classId === classId && p.name === name) || null;
}
/* ================= 学生信息 26 列：导出 / 导入解析 / 模板 / 校验 ================= */

function studentInfoColumnsSpec() { return STUDENT_INFO_COLUMNS.map((c) => ({ key: c.key, label: c.label, width: c.width, wide: !!c.wide, aliases: c.aliases || [] })); }
function studentInfoColumnLabel(key) { const c = STUDENT_INFO_COLUMNS.find((x) => x.key === key); return c ? c.label : (STUDENT_PROFILE_LABELS[key] || String(key || '')); }
function wbStuNameKey(v) { return String(v == null ? '' : v).normalize('NFKC').replace(/\s+/g, '').trim(); }
function wbStuYesNo(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return '';
  if (['是', '是的', '有', '需要', '住', '住宿', '住宿生', '留守儿童', '留守', '随迁', '随迁子女', 'y', 'yes', 'true', '1', '✓'].indexOf(s) >= 0) return '是';
  if (['否', '不是', '无', '没有', '不住', '走读', '非留守', '非留守儿童', '非随迁', 'n', 'no', 'false', '0', '×', 'x'].indexOf(s) >= 0) return '否';
  return '';
}
function wbNormalizeImportDate(v) {
  let s = String(v == null ? '' : v).trim().replace(/\s+/g, '');
  if (!s) return '';
  if (/^\d{5}$/.test(s)) { const n = Number(s); if (n >= 30000 && n <= 60000) { const dt = new Date(Date.UTC(1899, 11, 30) + n * 86400000); s = dt.getUTCFullYear() + '-' + pad(dt.getUTCMonth() + 1) + '-' + pad(dt.getUTCDate()); } }
  let m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(s);
  if (!m) m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (!m) return '';
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const out = y + '-' + pad(mo) + '-' + pad(d);
  return validStudentBirthDate(out) ? out : '';
}
function wbCropExpectedNos(dir) {
  /* 从 scores.json 的计分题号（含 16-20 等合并区间）得到本场考试应覆盖的题号全集；auto_crops 用它填补 OCR 漏识别/卷尾题号。 */
  try {
    const sc = JSON.parse(readFileSync(join(dir, 'scores.json'), 'utf8'));
    const out = new Set();
    for (const it of (sc.items || [])) {
      const no = String(it && it.no != null ? it.no : '').trim();
      let m = /^\d+$/.exec(no);
      if (m) { out.add(Number(no)); continue; }
      m = /^(\d+)[.．]\d+(?:[.．]\d+)*$/.exec(no);
      if (m) { out.add(Number(m[1])); continue; }
      m = /^(\d+)\s*[-–—~至]\s*(\d+)$/.exec(no);
      if (m) { const a = Number(m[1]), b = Number(m[2]); for (let n = a; n <= b && n - a < 60; n += 1) out.add(n); }
    }
    return Array.from(out).filter((n) => n >= 1 && n <= 120).sort((a, b) => a - b);
  } catch { return []; }
}
function wbStudentImportScript() { return join(WB_PLUGIN_DIR, 'scripts', 'student_info.py'); }
function wbStudentImportWorkDir(rootDir) { const d = join(rootDir, 'teaching', 'my-workbench', 'imports'); mkdirSync(d, { recursive: true }); return d; }
function wbStudentResolveImportFile(body, rootDir) {
  const b = body || {};
  const teaching = join(rootDir, 'teaching');
  let fp = ''; let fileName = '';
  if (b.path) {
    fp = resolve(String(b.path)); fileName = basename(fp).replace(/\.wbvault$/i, '');
    if (!wbIsInside(teaching, fp)) return { ok: false, reason: '只能导入工作区内的文件' };
    if (!existsSync(fp)) return { ok: false, reason: '导入文件不存在，请重新选择' };
    return { ok: true, path: fp, fileName };
  }
  let data = String(b.dataBase64 || b.data || '');
  data = data.replace(/^data:[^;,]*(;base64)?,/i, '').replace(/\s+/g, '');
  if (!data) return { ok: false, reason: '请选择要导入的 Excel / CSV 文件' };
  let buf = null; try { buf = Buffer.from(data, 'base64'); } catch { buf = null; }
  if (!buf || !buf.length) return { ok: false, reason: '导入文件内容为空或 base64 解码失败' };
  if (buf.length > 30 * 1024 * 1024) return { ok: false, reason: '导入文件超过 30MB，请精简后再导入' };
  let fname = String(b.fileName || b.name || '学生信息导入.xlsx').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120);
  let ext = extname(fname).toLowerCase();
  if (!ext) { ext = '.xlsx'; fname += ext; }
  if (['.xlsx', '.xlsm', '.csv', '.xls'].indexOf(ext) < 0) return { ok: false, reason: '只支持 .xlsx / .xlsm / .csv（.xls 请在 WPS/Excel 另存为 .xlsx）' };
  const day = todayStr();
  const dir = join(rootDir, 'teaching', 'my-workbench', 'uploads', day); mkdirSync(dir, { recursive: true });
  const stamp = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  fp = join(dir, 'student-import-' + stamp + '-' + fname + '.wbvault');
  /* 原始导入表含身份证、住址、家长电话等：立即用金库 AES-256-GCM 加密，磁盘不留明文原表。 */
  try { writeFileSync(fp, wbVaultEncrypt({ kind: 'student-import-file', name: fname, size: buf.length, data: buf.toString('base64') }, rootDir, 'student-import'), 'utf8'); }
  catch (e) { return { ok: false, reason: '导入文件加密保存失败：' + String((e && e.message) || e).slice(0, 120) }; }
  fileName = fname;
  return { ok: true, path: fp, fileName, encrypted: true };
}
function wbStudentMaterializeInput(rawPath, rootDir) {
  /* 学生信息导入源文件以 AES-256-GCM 加密金库保存；解析时只短暂解密成临时副本，解析后立即删除。 */
  let text = ''; try { text = readFileSync(rawPath, 'utf8'); } catch { return { path: rawPath, temp: '', name: basename(rawPath) }; }
  let env = null; try { env = JSON.parse(text); } catch { env = null; }
  if (!env || env.format !== VAULT_FORMAT || env.alg !== 'AES-256-GCM') return { path: rawPath, temp: '', name: basename(rawPath) };
  let obj = null; for (const lab of ['student-import', 'student-export']) { try { obj = wbVaultDecrypt(text, rootDir, lab); } catch { obj = null; } if (obj) break; }
  if (!obj || typeof obj.data !== 'string') throw new Error('加密的学生信息文件无法解密（密钥或文件校验失败）');
  const wd = wbStudentImportWorkDir(rootDir); const nm = String(obj.name || basename(rawPath)).replace(/[\\/:*?"<>|]/g, '_');
  const ext = /\.xlsx$/i.test(nm) ? '.xlsx' : (/\.csv$/i.test(nm) ? '.csv' : (/\.xlsm$/i.test(nm) ? '.xlsm' : '.xlsx'));
  const temp = join(wd, 'student-info-plain-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6) + ext);
  writeFileSync(temp, Buffer.from(obj.data, 'base64'), { flag: 'wx' });
  return { path: temp, temp, name: nm };
}
function wbStudentImportParse(rawPath, rootDir) {
  let tempPlain = '';
  try {
    const wd = wbStudentImportWorkDir(rootDir);
    const colsF = join(wd, 'student-info-columns.json'); writeFileSync(colsF, JSON.stringify(studentInfoColumnsSpec()), 'utf8');
    const outF = join(wd, 'student-info-parsed-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6) + '.json');
    const mat = wbStudentMaterializeInput(rawPath, rootDir); tempPlain = mat.temp || ''; rawPath = mat.path;
    const r = runPy([wbStudentImportScript(), 'parse', '--input', rawPath, '--columns', colsF, '--out', outF], wd);
    if (!r.ok || !existsSync(outF)) return { ok: false, reason: '解析失败：' + String((r && r.out) || '未知错误').replace(/^ERR\s*/, '').slice(0, 220) };
    let parsed = null; try { parsed = JSON.parse(readFileSync(outF, 'utf8')); } catch { parsed = null; }
    try { rmSync(outF, { force: true }); } catch { /* 忽略 */ }
    if (!parsed || !parsed.ok) return { ok: false, reason: '解析失败：文件内容无法读取' };
    return { ok: true, parsed };
  } catch (e) { return { ok: false, reason: '解析失败：' + String((e && e.message) || e).slice(0, 200) }; }
  finally { if (tempPlain) { try { rmSync(tempPlain, { force: true }); } catch { /* 忽略 */ } } }
}
function buildStudentImportPreview(data, cls, parsed, meta) {
  const existingMap = new Map();
  for (const p of (data.studentProfiles || [])) if (p && p.classId === cls.id && p.name) existingMap.set(p.name, p);
  const roster = Array.isArray(cls.students) ? cls.students : [];
  const rosterByName = new Map();
  for (const sn of roster) { const k = wbStuNameKey(sn); if (k && !rosterByName.has(k)) rosterByName.set(k, sn); }
  const rowsIn = Array.isArray(parsed.rows) ? parsed.rows : [];
  const nameCount = new Map();
  for (const rr of rowsIn) { const k = wbStuNameKey(cleanStudentText(rr.values && rr.values.name, 60, false)); if (k) nameCount.set(k, (nameCount.get(k) || 0) + 1); }
  const seenNames = new Map();
  const rows = []; const issues = [];
  for (const rr of rowsIn) {
    const rowNo = Number(rr.row) || 0;
    const values = rr.values || {};
    const row = { row: rowNo, name: '', matched: false, isNew: false, action: 'skip', fields: {}, raw: rr.raw || {}, values: Object.assign({}, values), issues: [], skippedFields: [] };
    const rawName = cleanStudentText(values.name, 60, false);
    row.name = rawName;
    const addIssue = (field, level, code, message, value) => {
      const it = { row: rowNo, name: rawName, field: field || '', label: field === 'name' ? '学生姓名' : studentInfoColumnLabel(field), value: value == null ? '' : String(value), message, level, severity: level, code };
      row.issues.push(it); issues.push(it);
    };
    const raw = (k) => String(values[k] == null ? '' : values[k]).trim();
    if (!rawName) { addIssue('name', 'error', 'NAME_REQUIRED', '学生姓名为空，已跳过该行', ''); rows.push(row); continue; }
    const nk = wbStuNameKey(rawName);
    const prev = seenNames.get(nk) || 0; seenNames.set(nk, prev + 1);
    if (prev > 0) { addIssue('name', 'error', 'DUPLICATE_NAME', '文件内该姓名重复，只导入第一行，本行已跳过', rawName); rows.push(row); continue; }
    const rosterName = rosterByName.get(nk);
    if (rosterName) { row.matched = true; row.name = rosterName; }
    else { row.isNew = true; addIssue('name', 'warn', 'NOT_IN_ROSTER', '本班名单中没有「' + rawName + '」，确认导入后会新增到班级名单', rawName); }
    const existing = rosterName ? (existingMap.get(rosterName) || null) : null;
    const fields = {};
    const bad = (field, code, msg, val) => { if (row.skippedFields.indexOf(field) < 0) row.skippedFields.push(field); addIssue(field, 'error', code, msg, val); };
    // 性别
    let g = raw('gender');
    if (g) {
      const gm = { '男': '男', '男性': '男', '男生': '男', 'M': '男', 'MALE': '男', '女': '女', '女性': '女', '女生': '女', 'F': '女', 'FEMALE': '女' };
      const gv = gm[g] || gm[g.toUpperCase()];
      if (!gv) bad('gender', 'GENDER_INVALID', '性别无法识别（应为 男 / 女）', g); else fields.gender = gv;
    }
    // 是/否
    for (const k of ['boarding', 'smallTable', 'leftBehind', 'migrant']) {
      const v = raw(k); if (!v) continue;
      const nv = wbStuYesNo(v);
      if (!nv) bad(k, 'YESNO_INVALID', studentInfoColumnLabel(k) + '只能填「是」或「否」', v); else fields[k] = nv;
    }
    // 身份证 + 出生日期：身份证有效时，出生日期一律由身份证第 7–14 位自动取得，不再依赖表格里的出生日期列。
    const idRaw = raw('idCard'); let idBirth = ''; let idValid = false;
    if (idRaw) {
      const id = normalizeStudentIdCard(idRaw);
      if (!validStudentIdCard(id)) bad('idCard', 'IDCARD_INVALID', '身份证号码格式或校验位不正确（应为 18 位居民身份证号）', idRaw);
      else { fields.idCard = id; idValid = true; idBirth = id.slice(6, 10) + '-' + id.slice(10, 12) + '-' + id.slice(12, 14); fields.birthDate = idBirth; }
    }
    const bdRaw = raw('birthDate');
    if (bdRaw) {
      const nb = wbNormalizeImportDate(bdRaw);
      if (!nb) { if (!idValid) bad('birthDate', 'BIRTHDATE_INVALID', '出生日期非法（应为有效日期，如 2012-03-04）', bdRaw); else addIssue('birthDate', 'warn', 'BIRTHDATE_IGNORED', '出生日期无法识别，已按身份证号码自动填为 ' + idBirth, bdRaw); }
      else if (idValid && nb !== idBirth) addIssue('birthDate', 'warn', 'BIRTHDATE_CORRECTED', '出生日期已按身份证号码自动更正为 ' + idBirth + '（原填 ' + nb + '）', bdRaw);
      else if (!idValid) fields.birthDate = nb;
    }
    // 年龄：有出生日期（含身份证自动取得）时一律按出生日期计算；无出生日期时才用表格里的年龄
    const agRaw = raw('age'); let agIn = '';
    if (agRaw) {
      if (!/^\d{1,2}$/.test(agRaw)) bad('age', 'AGE_INVALID', '年龄应为 3–40 的整数或留空', agRaw);
      else { const an = Number(agRaw); if (an < 3 || an > 40) bad('age', 'AGE_INVALID', '年龄应为 3–40 的整数或留空', agRaw); else agIn = String(an); }
    }
    if (fields.birthDate) {
      const da = String(studentAgeFromBirth(fields.birthDate) || '');
      if (da) { if (agIn && agIn !== da) addIssue('age', 'warn', 'AGE_MISMATCH', '按出生日期计算为 ' + da + ' 岁，已采用计算值（填写为 ' + agIn + '）', agRaw); fields.age = da; }
    } else if (agIn) fields.age = agIn;
    // 电话
    for (const k of ['guardianPhone', 'fatherPhone', 'motherPhone', 'parentContact']) {
      let v = raw(k); if (!v) continue;
      v = cleanStudentText(v, STUDENT_PROFILE_LIMITS[k], false);
      if (!validStudentPhone(v)) bad(k, 'PHONE_INVALID', studentInfoColumnLabel(k) + '应为 7–20 位数字（可含 +、-、空格或括号），或留空', raw(k)); else fields[k] = v;
    }
    // 父母身份证
    for (const [k, code] of [['fatherIdCard', 'FATHER_IDCARD_INVALID'], ['motherIdCard', 'MOTHER_IDCARD_INVALID']]) {
      const vRaw = raw(k); if (!vRaw) continue;
      const v = normalizeStudentIdCard(vRaw);
      if (v === '无') fields[k] = '无';
      else if (!validStudentIdCard(v)) bad(k, code, studentInfoColumnLabel(k) + '格式或校验位不正确（应为 18 位；没有可填「无」）', vRaw);
      else fields[k] = v;
    }
    // 银行账号
    const bankRaw = raw('bankCard');
    if (bankRaw) { const bank = normalizeStudentBankCard(bankRaw); if (!/^\d{12,19}$/.test(bank)) bad('bankCard', 'BANK_INVALID', '账号应为 12–19 位数字，或留空', bankRaw); else fields.bankCard = bank; }
    // 文本
    for (const k of ['rollStatus', 'rollNo', 'guardian', 'relation', 'economic', 'familySituation', 'address', 'father', 'mother', 'cardHolder']) {
      const v = raw(k); if (!v) continue;
      const lim = STUDENT_PROFILE_LIMITS[k] || 200;
      const nv = cleanStudentText(v, lim, k === 'familySituation');
      if (nv) fields[k] = nv;
    }
    // 覆盖已有值提醒
    if (existing) {
      for (const k of Object.keys(fields)) {
        const ov = existing[k] == null ? '' : String(existing[k]).trim();
        if (ov && ov !== fields[k]) addIssue(k, 'warn', 'OVERWRITE', '将覆盖已有' + studentInfoColumnLabel(k) + '：「' + ov + '」→「' + fields[k] + '」', fields[k]);
      }
      if (existing.smallTable === '是' && fields.smallTable === '否' && (existing.smallTableName || existing.smallTableAddress || existing.smallTableFloor)) addIssue('smallTable', 'warn', 'SMALLTABLE_DETAILS_CLEARED', '小饭桌改为「否」后，原小饭桌名称/地址/楼层将被清空', '否');
    }
    row.fields = fields;
    if (row.isNew) row.action = 'create';
    else if (Object.keys(fields).length) row.action = 'update';
    else row.action = 'skip';
    rows.push(row);
  }
  const mapped = rows.filter((r) => r.matched).map((r) => ({ row: r.row, name: r.name, studentName: r.name, hasProfile: existingMap.has(r.name), action: r.action }));
  const unmapped = rows.filter((r) => r.isNew).map((r) => ({ row: r.row, name: r.name, studentName: r.name, action: 'create' }));
  const errorRowSet = new Set(); const warnRowSet = new Set();
  for (const it of issues) { if (it.level === 'error') errorRowSet.add(it.row); else warnRowSet.add(it.row); }
  const issueRowSet = new Set([...errorRowSet, ...warnRowSet]);
  const mappedColumns = (parsed.mappedColumns || []).map((c) => ({ source: c.source, field: c.key, label: studentInfoColumnLabel(c.key), index: c.index }));
  const unmappedColumns = (parsed.unmappedColumns || []).map((c) => ({ source: c.source, index: c.index }));
  const counts = {
    total: rows.length, rows: rows.length, mapped: mapped.length, matched: mapped.length, unmapped: unmapped.length, newStudents: unmapped.length,
    willUpdate: rows.filter((r) => r.action === 'update').length, willCreate: rows.filter((r) => r.action === 'create').length,
    willSkip: rows.filter((r) => r.action === 'skip').length,
    errorRows: errorRowSet.size, warnRows: warnRowSet.size, issueRows: issueRowSet.size, errors: issues.filter((x) => x.level === 'error').length, warnings: issues.filter((x) => x.level === 'warn').length,
  };
  return {
    ok: true, apiVersion: 5, classId: cls.id, className: cls.name, path: meta.path || '', fileName: meta.fileName || '', format: parsed.format || '', sheetName: parsed.sheetName || '', headerRow: parsed.headerRow || 0,
    headers: parsed.headers || [], columns: mappedColumns, mappedColumns, unmappedColumns,
    mapped, unmapped, rows, issues, counts,
  };
}
function wbStudentImportPreviewFromFile(data, cls, importRes, rootDir) {
  const pr = wbStudentImportParse(importRes.path, rootDir);
  if (!pr.ok) return pr;
  return buildStudentImportPreview(data, cls, pr.parsed, { path: importRes.path, fileName: importRes.fileName });
}
function wbStudentImportApply(data, cls, preview, ignoreIssues) {
  if (!ignoreIssues && preview.issues.length) return Object.assign({}, preview, { ok: false, needConfirm: true, code: 'NEED_CONFIRM' });
  let created = 0, updated = 0, skipped = 0, addedToRoster = 0, fieldsApplied = 0, fieldSkipped = 0;
  cls.students = Array.isArray(cls.students) ? cls.students : [];
  for (const row of preview.rows) {
    fieldSkipped += (row.skippedFields || []).length;
    if (!row.name || row.action === 'skip') { skipped += 1; continue; }
    const targetName = row.name;
    if (row.isNew) {
      const nk = wbStuNameKey(targetName);
      if (!cls.students.some((s) => wbStuNameKey(s) === nk)) { cls.students.push(targetName); addedToRoster += 1; }
      created += 1;
      if (Object.keys(row.fields || {}).length) {
        const rr = saveStudentProfileInData(data, cls, targetName, row.fields);
        if (rr.ok) fieldsApplied += Object.keys(row.fields).length; else skipped += 1;
      }
      continue;
    }
    if (Object.keys(row.fields || {}).length) {
      const rr = saveStudentProfileInData(data, cls, targetName, row.fields);
      if (rr.ok) { updated += 1; fieldsApplied += Object.keys(row.fields).length; } else skipped += 1;
    } else skipped += 1;
  }
  return {
    ok: true, apiVersion: 5, imported: true, ignored: !!ignoreIssues, needConfirm: false,
    classId: cls.id, className: cls.name, updated, created, skipped, addedToRoster, fieldsApplied, fieldSkipped,
    totalStudents: cls.students.length, students: cls.students.slice(), issues: preview.issues,
  };
}
function wbStudentExportRows(data, cls, opts) {
  const o = opts || {};
  const allCols = STUDENT_INFO_COLUMNS;
  let cols = allCols;
  if (Array.isArray(o.columns)) {
    const want = new Set(o.columns.map(String)); cols = allCols.filter((c) => want.has(c.key));
  }
  const allNames = (cls.students || []).slice();
  let names = allNames.slice();
  if (Array.isArray(o.studentNames)) {
    const allow = new Set(allNames); const seen = new Set(); names = [];
    for (const n of o.studentNames) { const nm = String(n || ''); if (allow.has(nm) && !seen.has(nm)) { seen.add(nm); names.push(nm); } }
  }
  const pmap = new Map();
  for (const p of (data.studentProfiles || [])) if (p && p.classId === cls.id && p.name) pmap.set(p.name, p);
  const rows = names.map((nm) => {
    const p = pmap.get(nm) || {}; const ord = allNames.indexOf(nm);
    return cols.map((c) => {
      if (c.key === '_no') return ord + 1;
      if (c.key === 'name') return nm;
      if (c.key === 'age') return String(studentAgeFromBirth(p.birthDate) || p.age || '');
      return p[c.key] == null ? '' : String(p[c.key]);
    });
  });
  return { rows, cols, built: pmap.size, names, allCount: allNames.length };
}
function wbStudentTemplateFile(rootDir) {
  try {
    const tdir = join(rootDir, 'teaching', 'my-workbench', 'templates'); mkdirSync(tdir, { recursive: true });
    const colsF = join(tdir, 'student-info-columns.json'); writeFileSync(colsF, JSON.stringify(studentInfoColumnsSpec()), 'utf8');
    const out = join(tdir, '学生信息导入模板.xlsx');
    const r = runPy([wbStudentImportScript(), 'template', '--columns', colsF, '--out', out], tdir);
    if (!r.ok || !existsSync(out)) return { ok: false, reason: '模板生成失败：' + String((r && r.out) || '').slice(0, 200) };
    return { ok: true, path: out, name: '学生信息导入模板.xlsx' };
  } catch (e) { return { ok: false, reason: String((e && e.message) || e).slice(0, 200) }; }
}

function createStudentInClass(data, cls, studentName) {
  if (!cls) return { ok: false, status: 404, reason: '没有找到这个班级' };
  const sname = cleanStudentText(studentName, 60, false);
  if (!sname) return { ok: false, status: 400, reason: '请填写学生姓名' };
  if ((cls.students || []).indexOf(sname) >= 0) return { ok: false, status: 409, reason: '「' + sname + '」已经在 ' + cls.name + ' 的名单里' };
  cls.students = Array.isArray(cls.students) ? cls.students : [];
  cls.students.push(sname);
  return { ok: true, name: sname };
}
/* 删除学生：移出班级名单并删除个人档案；历史考试成绩保留，座位表里同名占位清空。 */
function deleteStudentInData(data, cls, sname0) {
  if (!cls) return { ok: false, status: 404, reason: '没有找到这个班级' };
  const sname = String(sname0 || '').trim();
  if (!sname) return { ok: false, status: 400, reason: '缺少学生姓名' };
  const before = (cls.students || []).length;
  cls.students = (cls.students || []).filter((s) => s !== sname);
  if (cls.students.length === before) return { ok: false, status: 404, reason: '「' + sname + '」不在 ' + cls.name + ' 的名单里' };
  data.studentProfiles = (data.studentProfiles || []).filter((p) => !(p.classId === cls.id && p.name === sname));
  try {
    const seats = data.seats && Array.isArray(data.seats[cls.id]) ? data.seats[cls.id] : [];
    seats.forEach((st) => { if (st && Array.isArray(st.layout)) st.layout = st.layout.map((row) => (Array.isArray(row) ? row.map((x) => (x === sname ? '' : x)) : row)); });
  } catch { /* 清理座位占位失败不影响删除 */ }
  return { ok: true, removed: before - cls.students.length };
}
function saveStudentProfileInData(data, cls, studentName, body) {
  const sname = String(studentName || '').trim();
  if (!cls) return { ok: false, reason: '没有找到这个班级' };
  if (!sname) return { ok: false, reason: '请选择或填写学生姓名' };
  if ((cls.students || []).indexOf(sname) < 0) return { ok: false, reason: '「' + sname + '」不在 ' + cls.name + ' 的班级名单里，请先维护名单' };
  data.studentProfiles = Array.isArray(data.studentProfiles) ? data.studentProfiles : [];
  const idx = data.studentProfiles.findIndex((p) => p.classId === cls.id && p.name === sname);
  const old = idx >= 0 ? data.studentProfiles[idx] : null;
  const checked = buildStudentProfileFields(body, old);
  if (!checked.ok) return checked;
  const fields = checked.fields;
  if (!hasStudentProfileData(fields)) {
    /* 普通保存没有可保存内容时绝不悄悄删档案；只有明确的 clear=true（确认清空）才移除。 */
    if (!body || body.clear !== true) return { ok: false, code: 'EMPTY_FORM', reason: '没有可保存的内容。若要清空已有资料，请点「清空资料」并确认；若刚更新过工作台，请完全退出 DSH 重开后重试。' };
    if (idx >= 0) data.studentProfiles.splice(idx, 1);
    return { ok: true, removed: true, fields, profile: null };
  }
  const now = nowIso();
  const rec = old
    ? { ...old, ...fields, className: cls.name, updatedAt: now }
    : { id: newId('sp_'), classId: cls.id, className: cls.name, name: sname, ...fields, createdAt: now, updatedAt: now };
  if (idx >= 0) data.studentProfiles[idx] = rec; else data.studentProfiles.push(rec);
  return { ok: true, removed: false, profile: rec, fields };
}
function studentProfileBrief(cls, name, p) {
  const x = p || {};
  const prog = studentProfileProgress(x);
  const yes = (v) => v === '是' ? '是' : v === '否' ? '否' : '未填写';
  const pair = (label, key) => x[key] ? (label + ' ' + x[key]) : '';
  const bits = [];
  bits.push(pair('性别', 'gender')); bits.push(pair('出生日期', 'birthDate')); bits.push(pair('年龄', studentAgeFromBirth(x.birthDate) || x.age || '')); bits.push(pair('身份证号码', 'idCard'));
  bits.push('留守儿童 ' + yes(x.leftBehind));
  bits.push(pair('学籍', 'rollStatus')); bits.push(pair('学籍号', 'rollNo'));
  bits.push('是否住宿 ' + yes(x.boarding));
  bits.push('小饭桌 ' + yes(x.smallTable) + (x.smallTable === '是' ? '（' + [x.smallTableName, x.smallTableAddress, x.smallTableFloor].filter(Boolean).join('，') + '）' : ''));
  bits.push(pair('随迁子女', 'migrant')); bits.push(pair('经济困难', 'economic'));
  bits.push(pair('家庭地址', 'address')); bits.push(pair('家庭情况', 'familySituation'));
  bits.push(pair('父亲姓名', 'father')); bits.push(pair('父亲电话', 'fatherPhone')); bits.push(pair('父亲身份证号码', 'fatherIdCard'));
  bits.push(pair('母亲姓名', 'mother')); bits.push(pair('母亲电话', 'motherPhone')); bits.push(pair('母亲身份证号码', 'motherIdCard'));
  bits.push(pair('监护人', 'guardian')); bits.push(pair('与学生关系', 'relation')); bits.push(pair('联系方式', 'guardianPhone')); bits.push(pair('家长联系电话', 'parentContact'));
  bits.push(pair('账户名', 'cardHolder')); bits.push(pair('账号', 'bankCard'));
  bits.push(x.note ? ('备注 ' + x.note.replace(/\n/g, ' / ')) : '');
  const body = bits.filter(Boolean).join('；');
  return (cls.name + '｜' + name + '｜已填 ' + prog.filled + '/' + prog.total + ' 项' + (prog.complete ? '（资料齐全）' : '') + (body ? '\n' + body : '\n（还没有填写个人信息）'));
}

function emptyData() {
  return {
    version: 3,
    classes: [], courses: [], timetable: [], timetableImports: [], exams: [], errorBank: [], analyses: [], seats: {}, todos: [], deliverables: [], shuotiTasks: [], retestPapers: [], studentProfiles: [],
    analysisJob: null,
    analysisRunning: null,
    settings: {
      qitian: { account: '', password: '', role: '', lastLoginAt: '', teachingSubject: '', teachingGrade: '', teachingTextbook: '', teachingSchool: '', teachingAt: '' },
      profile: { name: '', grade: '', subject: '', textbook: '', avatar: 'teacher-math-m', school: '', done: false, updatedAt: '' },
      reminder: { enabled: false, morningBrief: true, advance: 10, channel: 'system', webhook: '', token: '', email: { host: 'smtp.qq.com', port: 465, user: '', pass: '', to: '' }, remindUntil: '', planAt: '', asked: false, memoEnabled: false, memoTime: '20:00', lastMemoReminder: '' },
      weather: { at: 0, city: '', place: null, payload: null },
      ai: { baseUrl: 'https://api.deepseek.com', key: '', model: 'deepseek-chat' },
    },
  };
}

function normalize(raw) {
  const d = emptyData();
  if (!raw || typeof raw !== 'object') return d;
  /* 四率表自动导入的已读文件标记；不保留会在下次读取时丢掉，导致每次重复解析。 */
  if (raw.settings && Array.isArray(raw.settings.fourrateSeen)) d.settings.fourrateSeen = raw.settings.fourrateSeen.map(String).slice(-80);
  /* v2.12：保留全年级任课教师映射（四率表按 学科+班级 存储，不要求班级已在 data.classes）。 */
  wbPreserveTeacherMaps(raw, d);
  if (Array.isArray(raw.classes)) {
    d.classes = raw.classes.map((c, i) => ({
      id: String(c.id || newId('c_')),
      name: String(c.name || '班级' + (i + 1)).trim() || '班级' + (i + 1),
      color: String(c.color || PALETTE[i % PALETTE.length]),
      students: Array.isArray(c.students) ? c.students.map((s) => String(s).trim()).filter(Boolean) : [],
      teacher: String(c.teacher || '').trim(),
      createdAt: c.createdAt || nowIso(),
    }));
  }
  /* 学生个人信息跟班级 id 绑定；班级改名后展示当前班名，缺字段/坏日期从旧数据读入时静默修正。 */
  if (Array.isArray(raw.studentProfiles)) {
    const spMap = new Map();
    for (const p0 of raw.studentProfiles) {
      if (!p0 || typeof p0 !== 'object') continue;
      const cls = d.classes.find((c) => c.id === String(p0.classId || '')) || d.classes.find((c) => c.name === String(p0.className || ''));
      const sname = String(p0.name || p0.studentName || '').trim().slice(0, 60);
      if (!cls || !sname) continue;
      const fields = cleanStoredStudentFields(p0);
      if (!hasStudentProfileData(fields)) continue;
      const rec = {
        id: String(p0.id || newId('sp_')), classId: cls.id, className: cls.name, name: sname, ...fields,
        createdAt: String(p0.createdAt || p0.updatedAt || ''), updatedAt: String(p0.updatedAt || p0.createdAt || ''),
      };
      const key = cls.id + '\u0000' + sname;
      const prev = spMap.get(key);
      if (!prev || String(rec.updatedAt) >= String(prev.updatedAt)) spMap.set(key, rec);
    }
    d.studentProfiles = Array.from(spMap.values());
  }
  const classIdOf = (nm) => {
    const hit = d.classes.find((c) => c.name === String(nm || '').trim());
    return hit ? hit.id : '';
  };
  if (Array.isArray(raw.courses)) {
    d.courses = raw.courses.map((c) => ({
      id: String(c.id || newId('l_')),
      date: todayStr(c.date),
      start: String(c.start || ''),
      end: String(c.end || ''),
      classId: String(c.classId || classIdOf(c.className) || ''),
      className: String(c.className || ''),
      subject: String(c.subject || '数学'),
      note: String(c.note || (c.period ? '原第 ' + c.period + ' 节' : '')),
    }));
  } else if (Array.isArray(raw.lessons)) {
    /* v1 → v2 迁移 */
    d.courses = raw.lessons.map((l) => ({
      id: String(l.id || newId('l_')),
      date: todayStr(l.date),
      start: '',
      end: '',
      classId: classIdOf(l.className),
      className: String(l.className || ''),
      subject: String(l.subject || '数学'),
      note: l.period ? '原第 ' + l.period + ' 节' : '',
    }));
  }
  if (Array.isArray(raw.timetable)) {
    d.timetable = raw.timetable.map((t) => ({
      id: String(t.id || newId('t_')),
      weekday: Math.min(7, Math.max(1, Number(t.weekday) || 1)),
      period: Number(t.period) || 0,
      classId: String(t.classId || ''),
      className: String(t.className || ''),
      subject: String(t.subject || '数学'),
      start: String(t.start || '08:00'),
      end: String(t.end || '08:45'),
    }));
  }
  if (raw.settings && raw.settings.reminder) {
    const r = raw.settings.reminder;
    d.settings.reminder = {
      enabled: !!r.enabled,
      morningBrief: r.morningBrief !== false,
      advance: Math.min(120, Math.max(0, Number(r.advance) || 10)),
      channel: String(r.channel || 'system'),
      webhook: String(r.webhook || ''),
      token: String(r.token || ''),
      email: {
        host: String((r.email && r.email.host) || 'smtp.qq.com'),
        port: Number((r.email && r.email.port) || 465),
        user: String((r.email && r.email.user) || ''),
        pass: String((r.email && r.email.pass) || ''),
        to: String((r.email && r.email.to) || ''),
      },
      remindUntil: String(r.remindUntil || ''),
      planAt: String(r.planAt || ''),
      asked: !!r.asked,
      memoEnabled: !!r.memoEnabled,
      memoTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(r.memoTime || '')) ? String(r.memoTime) : '20:00',
      lastMemoReminder: String(r.lastMemoReminder || ''),
    };
  }
  if (raw.settings && raw.settings.ai) {
    const a = raw.settings.ai;
    d.settings.ai = {
      baseUrl: String(a.baseUrl || 'https://api.deepseek.com'),
      key: String(a.key || ''),
      model: String(a.model || 'deepseek-chat'),
    };
  }
  if (raw.settings && raw.settings.weather) {
    d.settings.weather = {
      at: Number(raw.settings.weather.at) || 0,
      city: String(raw.settings.weather.city || ''),
      place: raw.settings.weather.place || null,
      payload: raw.settings.weather.payload || null,
    };
  }
  if (raw.settings && raw.settings.profile) {
    const p = raw.settings.profile;
    d.settings.profile = {
      name: String(p.name || ''),
      grade: String(p.grade || ''),
      subject: String(p.subject || ''),
      textbook: String(p.textbook || ''),
      avatar: normalizeAvatar(p.avatar, p.subject),
      school: String(p.school || ''),
      classes: Array.isArray(p.classes) ? p.classes.map((x) => String(x)).filter(Boolean) : [],
      done: !!p.done,
      updatedAt: String(p.updatedAt || ''),
    };
  }
  if (Array.isArray(raw.deliverables)) {
    d.deliverables = raw.deliverables.map((x) => ({
      id: String(x.id || newId('d_')),
      name: String(x.name || ''),
      path: String(x.path || ''),
      kind: String(x.kind || 'file'),
      source: String(x.source || ''),
      at: String(x.at || ''),
    })).filter((x) => x.path).slice(-200);
  }
  if (Array.isArray(raw.retestPapers)) {
    d.retestPapers = raw.retestPapers.map((x) => ({
      id: String(x.id || newId('rt_')),
      name: String(x.name || ''),
      path: String(x.path || ''),
      pdfPath: String(x.pdfPath || ''),
      pdfName: String(x.pdfName || ''),
      scope: x.scope === 'class' ? 'class' : 'grade',
      classId: String(x.classId || ''),
      className: String(x.className || ''),
      examNames: Array.isArray(x.examNames) ? x.examNames.map(String) : [],
      subject: String(x.subject || ''),
      kind: String(x.kind || 'math'),
      count: Number(x.count) || 0,
      totalScore: Number(x.totalScore) || 0,
      pages: Number(x.pages) || 0,
      at: String(x.at || ''),
    })).filter((x) => x.path).slice(-30);
  }
  if (Array.isArray(raw.todos)) {
    d.todos = raw.todos.map((t) => ({
      id: String(t.id || newId('t_')),
      text: String(t.text || ''),
      done: !!t.done,
      at: String(t.at || ''),
    })).filter((t) => t.text);
  }
  if (raw.seats && typeof raw.seats === 'object') {
    /* 每班最多 5 张座位表（旧格式单个对象自动升级为 1 张的数组）；按创建时间从早到晚存，超出留最新 5 张 */
    d.seats = {};
    const normSeat = (s, cid, i0) => {
      if (!s || typeof s !== 'object') return null;
      const at = String(s.at || '');
      return {
        id: String(s.id || ('st_' + cid + '_' + i0 + '_' + (Date.parse(at) || Date.now()))),
        rows: Number(s.rows) || 0,
        layout: Array.isArray(s.layout) ? s.layout.map((row) => (Array.isArray(row) ? row.map((x) => String(x || '')) : [])) : [],
        teacherDesk: !!s.teacherDesk,
        at,
        createdAt: String(s.createdAt || at || ''),
      };
    };
    for (const [cid, s] of Object.entries(raw.seats)) {
      const arr = Array.isArray(s) ? s : [s];
      let list = arr.map((x, i0) => normSeat(x, cid, i0)).filter((x) => x && x.layout.length);
      list.sort((a, b) => (Date.parse(a.createdAt || a.at || 0) || 0) - (Date.parse(b.createdAt || b.at || 0) || 0));
      if (list.length > 5) list = list.slice(-5);
      if (list.length) d.seats[cid] = list;
    }
  }
  if (Array.isArray(raw.timetableImports)) {
    d.timetableImports = raw.timetableImports.map((x) => ({
      id: String(x.id || newId('i_')),
      createdAt: String(x.createdAt || nowIso()),
      status: String(x.status || 'pending'),
      sessionId: String(x.sessionId || ''),
      dir: String(x.dir || ''),
      count: Number(x.count) || 0,
      doneAt: String(x.doneAt || ''),
      files: Array.isArray(x.files) ? x.files : [],
      note: String(x.note || ''),
    }));
  }
  if (Array.isArray(raw.exams)) {
    d.exams = raw.exams.map((e) => {
      const students = Array.isArray(e.students) ? e.students.map((s) => ({
        name: String((s && s.name) || '').trim(),
        score: Number((s && s.score) != null ? s.score : s) || 0,
        no: String((s && s.no) || ''),
      })).filter((s) => s.name) : [];
      return {
        id: String(e.id || newId('e_')),
        classId: String(e.classId || ''),
        className: String(e.className || ''),
        name: String(e.name || '未命名考试'),
        date: todayStr(e.date),
        subject: String(e.subject || '数学'),
        full: Number(e.full) || 150,
        source: String(e.source || 'manual'),
        teacher: String(e.teacher || ''),
        gradeName: String(e.gradeName || ''),
        updatedAt: String(e.updatedAt || e.createdAt || ''),
        examGuid: String(e.examGuid || ''),
        summary: String(e.summary || ''),
        analysisAt: String(e.analysisAt || ''),
        skillRuns: Array.isArray(e.skillRuns) ? e.skillRuns.slice(-12).map((r) => ({
          at: String(r.at || ''), dir: String(r.dir || ''), docx: String(r.docx || ''), xlsx: String(r.xlsx || ''),
          table: r.table || null, practice: r.practice || null, practiceList: r.practiceList || null,
          count: Number(r.count) || 0, avg: Number(r.avg) || 0, passRate: Number(r.passRate) || 0,
        })) : [],
        skill: (e.skill && typeof e.skill === 'object') ? {
          dir: String(e.skill.dir || ''), docx: String(e.skill.docx || ''), xlsx: String(e.skill.xlsx || ''),
          at: String(e.skill.at || ''), table: e.skill.table || null,
        } : null,
        students,
        createdAt: e.createdAt || nowIso(),
      };
    });
  }
  if (Array.isArray(raw.errorBank)) {
    d.errorBank = raw.errorBank.map((b) => ({
      id: String(b.id || newId('b_')),
      scope: String(b.scope || 'class'),
      classId: String(b.classId || ''),
      examId: String(b.examId || ''),
      examName: String(b.examName || ''),
      no: String(b.no || ''),
      type: String(b.type || ''),
      topic: String(b.topic || ''),
      score: Number(b.score) || 0,
      rate: Number(b.rate) || 0,
      avg: Number(b.avg) || 0,
      zeroCount: Number(b.zeroCount) || 0,
      file: String(b.file || ''),
      className: String(b.className || ''),
      image: String(b.image || ''),
      dir: String(b.dir || ''),
      ocr: String(b.ocr || ''),
      textKind: String(b.textKind || 'ocr'),
      subject: String(b.subject || ''),
      answer: String(b.answer || ''),
      analysis: String(b.analysis || ''),
      answerSource: String(b.answerSource || ''),
      createdAt: b.createdAt || nowIso(),
    }));
  }
  if (raw.analysisRunning && typeof raw.analysisRunning === 'object') {
    const r0 = raw.analysisRunning;
    d.analysisRunning = { classId: String(r0.classId || ''), className: String(r0.className || ''), examName: String(r0.examName || ''), subject: wbNormSubject(r0.subject || '数学', '数学'), startedAt: Number(r0.startedAt) || 0, dirName: String(r0.dirName || ''), status: String(r0.status || 'running'), steps: Array.isArray(r0.steps) ? r0.steps.map((x) => ({ key: String(x.key || ''), label: String(x.label || ''), status: String(x.status || 'wait'), detail: String(x.detail || '').slice(0, 200), at: x.at || '' })) : [] };
  }
  /* 分析失败的真实原因必须能落盘并被前端读到（旧版 normalize 把它丢了，页面只能显示含糊的“没有产生结果”）。 */
  if (raw.lastAnalysisError && typeof raw.lastAnalysisError === 'object') {
    const le0 = raw.lastAnalysisError;
    d.lastAnalysisError = { at: Number(le0.at) || 0, classId: String(le0.classId || ''), className: String(le0.className || ''), subject: wbNormSubject(le0.subject || '数学', '数学'), reason: String(le0.reason || '').slice(0, 400), steps: Array.isArray(le0.steps) ? le0.steps.slice(0, 60).map((x) => ({ key: String(x.key || ''), label: String(x.label || ''), status: String(x.status || 'wait'), detail: String(x.detail || '').slice(0, 300), at: x.at || '' })) : [] };
  }
  if (raw.analysisJob && typeof raw.analysisJob === 'object') {
    const j = raw.analysisJob;
    d.analysisJob = {
      id: String(j.id || ''),
      classId: String(j.classId || ''),
      examId: String(j.examId || ''),
      status: String(j.status || 'idle'),
      startedAt: String(j.startedAt || ''),
      finishedAt: String(j.finishedAt || ''),
      reportFiles: Array.isArray(j.reportFiles) ? j.reportFiles.map((f) => ({ path: String(f.path || ''), name: String(f.name || '') })) : [],
      steps: Array.isArray(j.steps) ? j.steps.map((s) => ({
        key: String(s.key || ''), label: String(s.label || ''), status: String(s.status || 'wait'), detail: String(s.detail || ''),
      })) : [],
    };
  }
  if (Array.isArray(raw.analyses)) {
    d.analyses = raw.analyses.map((a) => ({
      id: String(a.id || newId('a_')),
      classId: String(a.classId || ''),
      className: String(a.className || ''),
      examId: String(a.examId || ''),
      examName: String(a.examName || ''),
      dir: String(a.dir || ''),
      files: Array.isArray(a.files) ? a.files : [],
      status: String(a.status || 'handoff'),
      sessionId: String(a.sessionId || ''),
      sourceZip: String(a.sourceZip || ''),
      chainStarted: String(a.chainStarted || ''),
      steps: Array.isArray(a.steps) ? a.steps.map((x) => ({
        key: String(x.key || ''), label: String(x.label || ''),
        status: String(x.status || 'wait'), detail: String(x.detail || ''), at: x.at || '',
      })) : [],
      createdAt: a.createdAt || nowIso(),
      at: a.at || a.createdAt || nowIso(),
      name: String(a.name || ''),
      subject: wbNormSubject(a.subject || '', ''),
      reportDocx: String(a.reportDocx || ''),
      reportXlsx: String(a.reportXlsx || ''),
      variantDoc: String(a.variantDoc || ''),
      syncedAt: String(a.syncedAt || ''),
    }));
  }
  /* 同一班、同一场考试只保留一条；每次分析的结果存在 skillRuns 里 */
  (function dedupeExams() {
    const map = new Map();
    for (const e of d.exams) {
      const k = (e.classId || e.className || '') + '|' + normExamKey(e.name) + '|' + wbNormSubject(e.subject || '', '数学');
      const prev = map.get(k);
      if (!prev) { map.set(k, e); continue; }
      const score = (x) => Date.parse(x.analysisAt || x.createdAt || 0) || 0;
      const newer = score(e) >= score(prev) ? e : prev;
      const older = newer === e ? prev : e;
      newer.skillRuns = (newer.skillRuns || []).concat(older.skillRuns || []).map((r) => r).slice(-12);
      if (!newer.summary && older.summary) newer.summary = older.summary;
      if ((!newer.students || !newer.students.length) && older.students && older.students.length) newer.students = older.students;
      map.set(k, newer);
    }
    d.exams = Array.from(map.values());
  })();

  if (raw.settings && raw.settings.qitian) {
    d.settings.qitian = {
      account: String(raw.settings.qitian.account || ''),
      password: String(raw.settings.qitian.password || ''),
      role: String(raw.settings.qitian.role || ''),
      lastLoginAt: String(raw.settings.qitian.lastLoginAt || ''),
      teachingSubject: wbNormSubject(raw.settings.qitian.teachingSubject || '', ''),
      teachingGrade: String(raw.settings.qitian.teachingGrade || ''),
      teachingTextbook: String(raw.settings.qitian.teachingTextbook || ''),
      teachingSchool: String(raw.settings.qitian.teachingSchool || ''),
      teachingAt: String(raw.settings.qitian.teachingAt || ''),
    };
  }
  if (raw.settings) {
    if (raw.settings.analysisSubject) d.settings.analysisSubject = wbNormSubject(raw.settings.analysisSubject, '');
    if (raw.settings.analysisEpoch) d.settings.analysisEpoch = Number(raw.settings.analysisEpoch) || 0;
    if (raw.settings.analysisSyncAt) d.settings.analysisSyncAt = String(raw.settings.analysisSyncAt || '');
    if (raw.settings.analysisSync && typeof raw.settings.analysisSync === 'object') {
      const y0 = raw.settings.analysisSync;
      d.settings.analysisSync = { classId: String(y0.classId || ''), className: String(y0.className || ''), examName: String(y0.examName || ''), dir: String(y0.dir || ''), at: String(y0.at || ''), students: Number(y0.students) || 0, bank: Number(y0.bank) || 0, examId: String(y0.examId || '') };
    }
  }
  return d;
}

const DATA_CACHE = new Map();
const WEAK_CACHE = { key: '', payload: null };

function readData(root) {
  const licGate = getLicenseStatus();
  if (!licGate.valid) { const le = new Error('工作台许可证未激活或已失效：' + licGate.reason); le.code = 'LICENSE_REQUIRED'; throw le; }
  const file = dataFile(root);
  if (!existsSync(file)) return { file, exists: false, data: emptyData() };
  let lastErr = null;
  for (let i = 0; i < 6; i += 1) {
    try {
      const plain = wbReadVaultJson(file, root, 'data');
      const data = normalize(plain);
      DATA_CACHE.set(file, data);
      return { file, exists: true, data };
    } catch (e) {
      lastErr = e;
      const msg = String((e && e.message) || e);
      /* 认证标签/密钥错误是确定性的篡改信号：立即拒绝使用（fail closed），不能拿缓存继续、更不能把旧数据写回去掩盖。 */
      if (/完整性校验|密钥|加密数据|不支持的加密/.test(msg)) throw new Error('数据文件安全校验失败，已拒绝使用：' + msg);
      const until = Date.now() + 25 * (i + 1);
      while (Date.now() < until) { /* 等写盘完成再读 */ }
    }
  }
  const last = DATA_CACHE.get(file);
  if (last) return { file, exists: true, data: last, error: '读取抖动，已用上次缓存' };
  return { file, exists: true, data: emptyData(), error: '数据文件读取失败：' + String((lastErr && lastErr.message) || lastErr) };
}

function writeData(root, data) {
  const file = dataFile(root);
  const out = normalize(data);
  /* 数据只以加密信封落盘：随机 IV + GCM 认证标签，临时文件也同样是密文，随后原子改名。 */
  wbWriteVaultJson(file, out, root, 'data');
  return file;
}

/* ---------------- 统计 ---------------- */
function examStats(e) {
  const scores = (e.students || []).map((s) => s.score).filter((n) => Number.isFinite(n));
  const full = Number(e.full) || 150;
  if (!scores.length) return { count: 0, avg: 0, max: 0, min: 0, passRate: 0, excellentRate: 0, full };
  const sum = scores.reduce((a, b) => a + b, 0);
  const avg = sum / scores.length;
  const pass = scores.filter((n) => n >= full * 0.6).length;
  const excellent = scores.filter((n) => n >= full * 0.85).length;
  return {
    count: scores.length,
    avg: Math.round(avg * 10) / 10,
    max: Math.max.apply(null, scores),
    min: Math.min.apply(null, scores),
    passRate: Math.round((pass / scores.length) * 1000) / 10,
    excellentRate: Math.round((excellent / scores.length) * 1000) / 10,
    full,
  };
}

/* 课表里“班级实际课程”：只保留任教班级的课（教研/会议等非班级条目不算），用于提醒次数与早报统计 */
function actualClassCourses(ct, data) {
  try {
    const taught = Array.from(new Set((((data.settings || {}).profile || {}).classes || []).filter(Boolean)));
    const normCls = (x) => String(x || '').replace(/[（）()]/g, '').replace(/\s+/g, '').replace(/晚$/, '');
    const taughtN = taught.map(normCls).filter(Boolean);
    const guessSubj = String(((data.settings || {}).profile || {}).subject || '');
    const list = (ct && ct.courses) || [];
    return list.filter((c) => {
      const cn = String(c.className || '');
      if (/教研|会议|培训|值日|班会|活动/.test(cn)) return false;
      if (taughtN.length) {
        const x = normCls(cn);
        return taughtN.some((t) => x === t || x.indexOf(t) >= 0 || t.indexOf(x) >= 0);
      }
      const sub = String(c.subject || '').trim();
      return !!sub && (!guessSubj || sub === guessSubj || sub === '晚' || /晚/.test(sub));
    });
  } catch { return []; }
}

/* 教学备忘卡片的未完成事项：提醒时直接把真实内容拿出来，已完成/空内容不提醒。 */
function pendingMemoTexts(data) {
  return ((data && data.todos) || [])
    .filter((t) => t && !t.done && String(t.text || '').trim())
    .map((t) => String(t.text || '').replace(/\s+/g, ' ').trim());
}
function memoReminderLine(data) {
  const items = pendingMemoTexts(data);
  return items.length ? ('备忘录：' + items.join('；')) : '';
}
function courseReminderText(t, lead, includeMemo, data) {
  const nl = String.fromCharCode(10);
  let msg = String(t.start || '') + (t.end ? '–' + String(t.end) : '') + ' ' + (t.className || '') + ' ' + (t.subject || '') + '，' + (lead === 0 ? '现在上课' : ('还有 ' + lead + ' 分钟'));
  if (includeMemo) {
    const memoLine = memoReminderLine(data);
    if (memoLine) msg += nl + memoLine;
  }
  return msg;
}

/* 给提醒设置弹窗用的课表统计：今天几节、按周几分布（用于算“到几号共提醒几次”） */
function reminderInfoFor(root, dataOverride) {
  try {
    const data = dataOverride || readData(root).data;
    const ctF = join(root, 'teaching', 'course-table', 'data.json');
    if (!existsSync(ctF)) return null;
    const ct = wbReadVaultJson(ctF, root, 'course');
    if (!ct) return null;
    const ps = ct.periods || [];
    const all = (ct.courses || []);
    const actual = actualClassCourses(ct, data).map((c) => {
      const p0 = ps.find((q) => q.id === c.periodStartId) || {};
      const p1 = ps.find((q) => q.id === c.periodEndId) || p0;
      return { weekday: Number(c.weekday) || 1, start: String(p0.start || ''), end: String(p1.end || p0.end || ''), className: String(c.className || ''), subject: String(c.subject || '') };
    });
    const now = new Date();
    const wd = now.getDay() === 0 ? 7 : now.getDay();
    const pad2 = (x) => String(x).padStart(2, '0');
    const weekdayCounts = {};
    for (let i = 1; i <= 7; i += 1) weekdayCounts[i] = actual.filter((c) => c.weekday === i).length;
    const todayList = actual.filter((c) => c.weekday === wd).sort((a, b) => String(a.start).localeCompare(String(b.start)));
    return { weekday: wd, date: now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate()), weekdayCounts, todayList, total: actual.length, excluded: all.length - actual.length };
  } catch { return null; }
}

/* 脱敏后再发给浏览器：密码/令牌只回“是否已保存”，前端不回显明文；保存时留空由后端保留原密文值。 */
function redactReminderForClient(r) {
  const x = Object.assign({}, r || {});
  x.hasToken = !!x.token; x.token = '';
  x.hasWebhook = !!x.webhook; x.webhook = '';
  const em = Object.assign({}, x.email || {});
  em.hasPass = !!em.pass; em.pass = '';
  x.email = em;
  delete x.sent;
  if (!Array.isArray(x.alerts)) x.alerts = [];
  return x;
}
function redactSettingsForClient(s) {
  const x = JSON.parse(JSON.stringify(s || {}));
  if (x.qitian) { x.qitian.hasPassword = !!x.qitian.password; x.qitian.password = ''; }
  if (x.reminder) x.reminder = redactReminderForClient(x.reminder);
  if (x.ai) { x.ai.hasKey = !!x.ai.key; x.ai.key = ''; }
  return x;
}

function publicData(root, dOverride) {
  const { file, exists, data, error } = dOverride ? { file: dataFile(root), exists: true, data: dOverride, error: null } : readData(root);
  return {
    file,
    exists,
    hostVersion: HOST_VERSION,
    version: HOST_VERSION,
    pluginVersion: PLUGIN_VERSION,
    studentApiVersion: STUDENT_API_VERSION,
    license: getLicenseStatus(),
    build: BUILD_TAG,
    error: error || null,
    workspace: root,
    runtime: wbRuntimeView(),
    ownerMode: wbIsOwner(),
    classes: data.classes,
    studentProfiles: data.studentProfiles || [],
    courses: data.courses,
    timetable: data.timetable,
    retestPapers: data.retestPapers || [],
    seats: data.seats,
    todos: data.todos,
    deliverables: data.deliverables,
    timetableImports: data.timetableImports,
    analysisJob: data.analysisJob,
    profile: data.settings.profile,
    reminder: redactReminderForClient(data.settings.reminder),
    reminderInfo: reminderInfoFor(root, data),
    exams: data.exams.map((e) => ({ ...e, stats: examStats(e) })),
    errorBank: data.errorBank,
    analyses: data.analyses,
    settings: redactSettingsForClient(data.settings),
  };
}

/* ---------------- HTTP 小工具 ---------------- */
function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 60 * 1024 * 1024) { reject(new Error('请求体太大（>60MB）')); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('JSON 解析失败')); }
    });
    req.on('error', reject);
  });
}

function json(res, status, payload) {
  try {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.end(JSON.stringify(payload));
  } catch { /* 忽略 */ }
}

function localFence(req) {
  const h = (req && req.headers) || {};
  const rawHost = String(h.host || '').trim().toLowerCase();
  if (!rawHost) return true;
  const hostNoPort = rawHost.replace(/:\d+$/, '');
  if (WB_LOOPBACK_HOSTS.indexOf(hostNoPort) < 0) return true;
  /* 浏览器跨站请求的补充围栏（DSH 自身登录态是第一道门；这里防 DNS 重绑定 / 跨站提交）。 */
  const site = String(h['sec-fetch-site'] || '').toLowerCase();
  if (site && site !== 'same-origin' && site !== 'none') return true;
  const origin = String(h.origin || '').trim();
  if (origin) {
    try {
      const o = new URL(origin);
      if (o.protocol !== 'http:' && o.protocol !== 'https:') return true;
      if (String(o.host || '').toLowerCase() !== rawHost) return true;
      if (WB_LOOPBACK_HOSTS.indexOf(String(o.hostname || '').toLowerCase()) < 0) return true;
    } catch { return true; }
  }
  return false;
}
/* 严格判断 target 是否在 base 目录之内：同时检查 resolve 后的相对路径与真实路径（防 ../ 与目录联接/符号链接逃逸）。 */
function wbIsInside(base, target) {
  try {
    const b = resolve(String(base || ''));
    const t = resolve(String(target || ''));
    const insideLex = (from, to) => { const r = relative(from, to); return r === '' || (!isAbsolute(r) && r !== '..' && !r.startsWith('..\\') && !r.startsWith('../')); };
    if (!insideLex(b, t)) return false;
    if (existsSync(b) && existsSync(t)) {
      try { return insideLex(realpathSync(b), realpathSync(t)); } catch { return false; }
    }
    return true;
  } catch { return false; }
}

/* ---------------- Excel / CSV 课表解析（不依赖 AI） ---------------- */
const pad2 = (n) => String(n).padStart(2, '0');

const SHEET2JSON_PY = [
  'import sys, json, os',
  'src, out = sys.argv[1], sys.argv[2]',
  'ext = os.path.splitext(src)[1].lower()',
  'sheets = []',
  "if ext in ('.xlsx', '.xlsm'):",
  '    import openpyxl',
  '    wb = openpyxl.load_workbook(src, data_only=True)',
  '    for ws in wb.worksheets:',
  "        rows = [[('' if c is None else str(c)) for c in row] for row in ws.iter_rows(values_only=True)]",
  "        sheets.append({'name': ws.title, 'rows': rows})",
  "elif ext == '.xls':",
  '    import xlrd',
  '    wb = xlrd.open_workbook(src)',
  '    for sh in wb.sheets():',
  '        rows = [[str(sh.cell_value(r, c)) for c in range(sh.ncols)] for r in range(sh.nrows)]',
  "        sheets.append({'name': sh.name, 'rows': rows})",
  "elif ext == '.pdf':",
  '    import pdfplumber',
  '    with pdfplumber.open(src) as pdf:',
  '        for i, page in enumerate(pdf.pages):',
  '            tables = page.extract_tables() or []',
  '            got = False',
  '            for t in tables:',
  "                rows = [[('' if c is None else str(c)) for c in row] for row in t if any(row)]",
  '                if rows:',
  "                    sheets.append({'name': 'PDF第%d页' % (i + 1), 'rows': rows})",
  '                    got = True',
  '            if not got:',
  "                txt = (page.extract_text() or '').splitlines()",
  '                rows = [[ln] for ln in txt if ln.strip()]',
  "                if rows: sheets.append({'name': 'PDF第%d页' % (i + 1), 'rows': rows})",
  "json.dump({'sheets': sheets}, open(out, 'w', encoding='utf-8'), ensure_ascii=False)",
].join('\n');

/** 修正常量里被双重转义的换行：只在引号外把 \n 变成真换行，引号内保留转义 */
function pySource(src) {
  let out = '';
  let q = '';
  let esc = false;
  const t = String(src || '');
  for (let i = 0; i < t.length; i += 1) {
    const ch = t[i];
    if (esc) { out += ch; esc = false; continue; }
    if (ch === '\\') {
      if (t[i + 1] === 'n' && !q) { out += String.fromCharCode(10); i += 1; continue; }
      out += ch; esc = true; continue;
    }
    if (q) { if (ch === q) q = ''; out += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; out += ch; continue; }
    out += ch;
  }
  return out;
}

/** 从注册表 App Paths 里找 WPS 的主程序（HKCU 优先），找不到返回空 */
function wpsExe(name) {
  try {
    const r = execFileSync('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\' + name, '/ve'],
      { encoding: 'utf8', timeout: 3000, windowsHide: true });
    const m = /REG_SZ\s+(.+\.exe)/i.exec(r);
    if (m && existsSync(m[1].trim())) return m[1].trim();
  } catch { /* 忽略 */ }
  return '';
}

/** 用 WPS 打开（按扩展名选 wps/wpp/et），没有 WPS 就交给系统默认程序 */
function openWithWps(filePath) {
  const ext = extname(String(filePath)).toLowerCase();
  const want = ['.pptx', '.ppt'].includes(ext) ? 'wpp.exe' : (['.xlsx', '.xls'].includes(ext) ? 'et.exe' : 'wps.exe');
  let exe = wpsExe(want);
  if (!exe) exe = wpsExe('wps.exe');
  if (exe) {
    const cp = spawn(exe, [String(filePath)], { detached: true, stdio: 'ignore', windowsHide: false });
    cp.unref();
    return 'wps';
  }
  execFileSync('cmd.exe', ['/c', 'start', '', String(filePath)], { windowsHide: true, timeout: 8000 });
  return 'default';
}

function pythonCandidates() {
  const out = [];
  if (process.env.DSH_PYTHON) out.push(process.env.DSH_PYTHON);
  try { out.push(join(dirname(process.execPath), '..', '..', 'python', 'python.exe')); } catch { /* 忽略 */ }
  if (process.env.USERPROFILE) out.push(join(process.env.USERPROFILE, '.dsh', 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe'));
  try { out.push(join(wbRoot(), 'runtime', 'python', 'python.exe')); } catch { /* 忽略 */ }
  out.push('python');
  out.push('python3');
  return out.filter(Boolean);
}

function workbookToJson(filePath, workDir) {
  const py = join(workDir, 'sheet2json.py');
  writeFileSync(py, SHEET2JSON_PY, 'utf8');
  const out = join(workDir, 'sheet-' + basename(filePath).replace(/[^\w.\-]/g, '_') + '.json');
  for (const bin of pythonCandidates()) {
    try {
      if (!existsSync(bin) && bin.indexOf('python') === 0) {
        execFileSync(bin, ['-c', 'import sys'], { stdio: 'ignore', timeout: 8000 });
      }
      execFileSync(bin, [py, filePath, out], { stdio: 'ignore', timeout: 30000 });
      if (existsSync(out)) return JSON.parse(readFileSync(out, 'utf8'));
    } catch { /* 换下一个解释器 */ }
  }
  return null;
}

/* ---------------- 粘贴文本的课表解析 ---------------- */

/* Windows 自带 OCR（WinRT）兜底：新用户没装 rapidocr_onnxruntime / winsdk 时，用系统中文 OCR；不上传图片。 */

function winOCRImage(filePath, workDir) {
  try {
    const ps1 = join(workDir, 'winocr.ps1'); writeFileSync(ps1, WINOCR_PS1, 'utf8');
    let imgPath = filePath;
    try {
      const prep = join(workDir, 'winocr-prep.py'); writeFileSync(prep, WINOCR_PREP_PY, 'utf8');
      const enhanced = join(workDir, 'winocr-' + basename(filePath).replace(/[^\w.\-]/g, '_') + '.png');
      for (const bin of pythonCandidates()) { try { execFileSync(bin, [prep, filePath, enhanced], { stdio: 'ignore', timeout: 20000, windowsHide: true }); if (existsSync(enhanced)) { imgPath = enhanced; break; } } catch { /* 试下一个解释器；失败则 OCR 原图 */ } }
    } catch { /* 图片增强失败则用原图 */ }
    const out = join(workDir, 'winocr-' + basename(filePath).replace(/[^\w.\-]/g, '_') + '.json');
    try { rmSync(out, { force: true }); } catch { /* 忽略 */ }
    const sysPs = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    for (const exe of [sysPs, 'powershell.exe']) {
      try { execFileSync(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1, String(imgPath).replace(/\//g, '\\'), String(out).replace(/\//g, '\\')], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 90000, windowsHide: true }); if (existsSync(out)) break; } catch { /* 换 PowerShell；都失败返回 null，不影响其他导入 */ }
    }
    if (!existsSync(out)) return null;
    const j = JSON.parse(readFileSync(out, 'utf8'));
    if (!j || !j.ok) return null;
    const strip = (s) => String(s || '').replace(/\s+/g, '');
    const words = [];
    for (const ln of (j.lines || [])) {
      const ws = Array.isArray(ln.words) ? ln.words : [];
      if (!ws.length) continue;
      const x0 = Math.min.apply(null, ws.map((w0) => Number(w0.x) || 0));
      const y0 = Math.min.apply(null, ws.map((w0) => Number(w0.y) || 0));
      const x1 = Math.max.apply(null, ws.map((w0) => (Number(w0.x) || 0) + (Number(w0.w) || 0)));
      const y1 = Math.max.apply(null, ws.map((w0) => (Number(w0.y) || 0) + (Number(w0.h) || 0)));
      const t = strip(ln.t); if (!t) continue;
      words.push({ t, x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) });
    }
    if (!words.length) return null;
    return { ok: true, engine: 'windows', text: words.map((w0) => w0.t).join('\n'), words, cols: [] };
  } catch { return null; }
}

/* 把 OCR 的文字框按横纵坐标还原成课表 rows（不依赖第三方 OCR）。 */
function ocrTableRowsFromWords(ocr) {
  const norm = (s) => String(s || '').normalize('NFKC').replace(/\s+/g, '').replace(/曰/g, '日');
  const W = ((ocr && Array.isArray(ocr.words)) ? ocr.words : []).map((w0) => ({ t: norm(w0.t), x: Number(w0.x) || 0, y: Number(w0.y) || 0, w: Number(w0.w) || 0, h: Number(w0.h) || 0 })).filter((w0) => w0.t);
  const wdOf = (s) => { const m = /(?:周|星期|礼拜)([一二三四五六日天1-7])/.exec(norm(s)); if (!m) return 0; const ch = m[1]; let z = '一二三四五六日天'.indexOf(ch); if (z < 0 && ch >= '1' && ch <= '7') z = Number(ch) - 1; return z >= 0 ? (z % 7) + 1 : 0; };
  const cands = W.map((w0) => ({ w: w0, wd: wdOf(w0.t), yc: w0.y + w0.h / 2 })).filter((z) => z.wd > 0 && z.w === z.w);
  if (cands.length < 2) return [];
  const topY = Math.min.apply(null, cands.map((z) => z.w.y));
  const top = cands.filter((z) => z.w.y <= topY + 80);
  const byDay = {}; for (const z of top) { if (!byDay[z.wd] || z.w.y < byDay[z.wd].w.y) byDay[z.wd] = z; }
  const hdr = Object.keys(byDay).map((k) => byDay[k]).sort((a, b) => (a.w.x + a.w.w / 2) - (b.w.x + b.w.w / 2));
  if (hdr.length < 2) return [];
  const hy = Math.min.apply(null, hdr.map((z) => z.w.y));
  let centers = hdr.map((z) => z.w.x + z.w.w / 2);
  /* 网格线定列：OCR 返回了竖线中心 cols。表头某天（尤其周日）漏识别但下方仍有课时，
     用网格列中心补回该列，不让整列课被吞；只在表头全部对得上网格线时启用。 */
  try {
    const rawCols = (Array.isArray(ocr && ocr.cols) ? ocr.cols : []).map(Number).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    const gc = [];
    for (let gi = 0; gi + 1 < rawCols.length; gi += 1) if (rawCols[gi + 1] - rawCols[gi] > 20) gc.push((rawCols[gi] + rawCols[gi + 1]) / 2);
    const dc = gc.slice(1); /* 第一列是节次/时间标签列，其余才是星期列 */
    if (dc.length > hdr.length && dc.length <= 7) {
      const knownAt = new Array(dc.length).fill(0); let gOK = true;
      for (let hi = 0; hi < hdr.length; hi += 1) {
        let bi = -1;
        for (let gi = 0; gi < dc.length; gi += 1) if (bi < 0 || Math.abs(dc[gi] - centers[hi]) < Math.abs(dc[bi] - centers[hi])) bi = gi;
        if (bi < 0 || knownAt[bi] || Math.abs(dc[bi] - centers[hi]) > 45) { gOK = false; break; }
        knownAt[bi] = hdr[hi].wd;
      }
      const fillArr = []; let fillOK = gOK; const usedDays = new Set(knownAt.filter(Boolean));
      for (let ui = 0; ui < dc.length && fillOK; ui += 1) {
        if (knownAt[ui]) continue;
        let pi = ui - 1; while (pi >= 0 && !knownAt[pi]) pi -= 1;
        let ni = ui + 1; while (ni < dc.length && !knownAt[ni]) ni += 1;
        let cand = 0;
        if (pi >= 0) cand = knownAt[pi] + (ui - pi);
        else if (ni < dc.length) cand = knownAt[ni] - (ni - ui);
        if (!cand || cand < 1 || cand > 7 || usedDays.has(cand)) fillOK = false;
        else if (ni < dc.length && cand >= knownAt[ni]) fillOK = false;
        else if (pi >= 0 && cand <= knownAt[pi]) fillOK = false;
        else { fillArr.push([ui, cand]); usedDays.add(cand); }
      }
      if (fillOK) {
        for (const [ui, cand] of fillArr) {
          const cx0 = dc[ui]; const dw = '一二三四五六日'[cand - 1];
          hdr.push({ wd: cand, w: { t: '周' + dw, x: cx0 - 10, y: hy, w: 20, h: 10 }, inferred: true });
        }
        hdr.sort((a, b) => (a.w.x + a.w.w / 2) - (b.w.x + b.w.w / 2));
        centers = hdr.map((z) => z.w.x + z.w.w / 2);
      }
    }
  } catch (e0) { /* 网格列推断失败：退回表头定列 */ }
  const leftEdge = hdr[0].w.x - 12;
  const gap = centers.length > 1 ? Math.abs(centers[1] - centers[0]) : 200;
  const hdrSet = new Set(hdr.map((z) => z.w));
  const T_RE = /(\d{1,2})\s*[:：]\s*(\d{2})\s*[~～—–—−一至到-]+\s*(\d{1,2})\s*[:：]\s*(\d{2})/;
  const left = W.filter((w0) => w0.x < leftEdge && w0.y > hy + 30 && w0.y < hy + 4096).sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2));
  let anchors = left.filter((w0) => T_RE.test(w0.t)).map((w0) => ({ line: w0, y: w0.y, yc: w0.y + w0.h / 2 }));
  anchors.sort((a, b) => a.y - b.y);
  anchors = anchors.filter((a, i) => i === 0 || Math.abs(a.y - anchors[i - 1].y) > Math.max(8, a.line.h * 0.6));
  if (anchors.length < 2) return [];
  const specialRe = /早读|早自习|晨读|午读|午练|晚自习|晚修|大课间/;
  const labelFor = (i) => {
    const a = anchors[i]; const lo = i === 0 ? hy + 50 : (anchors[i - 1].yc + a.yc) / 2; const hi = i + 1 < anchors.length ? (a.yc + anchors[i + 1].yc) / 2 : a.yc + 100;
    const tx = left.filter((w0) => w0 !== a.line && !T_RE.test(w0.t) && w0.y + w0.h / 2 >= lo && w0.y + w0.h / 2 < hi).sort((p, q) => p.x - q.x || p.y - q.y).map((w0) => w0.t).join('');
    let label = ''; const sm = specialRe.exec(tx); if (sm) label = sm[0].replace('早自习', '早读').replace('晚修', '晚自习');
    if (!label) { const nm = /(?:第)?([0-9一二三四五六七八九十]{1,3})节/.exec(tx); if (nm) { const nv = wbNumToken(nm[1]); if (nv) label = '第' + nv + '节'; } }
    const sec = /上午/.test(tx) ? '上午' : (/下午/.test(tx) ? '下午' : (/晚上|晚自习|晚修/.test(tx) ? '晚上' : ''));
    const m = T_RE.exec(a.line.t); let tm = a.line.t;
    if (m) { let st0 = Number(m[1]) * 60 + Number(m[2]); let en0 = Number(m[3]) * 60 + Number(m[4]); if (en0 < st0 && st0 - en0 <= 240) { const sw0 = st0; st0 = en0; en0 = sw0; } tm = String(Math.floor(st0 / 60)).padStart(2, '0') + ':' + String(st0 % 60).padStart(2, '0') + '~' + String(Math.floor(en0 / 60)).padStart(2, '0') + ':' + String(en0 % 60).padStart(2, '0'); }
    return [sec, label, tm].filter(Boolean).join(' ');
  };
  const rows = [['节次/时间'].concat(hdr.map((z) => '周' + '一二三四五六日'[z.wd - 1]))];
  for (let i = 0; i < anchors.length; i += 1) {
    const a = anchors[i]; const ay = a.yc;
    const prevY = i > 0 ? (anchors[i - 1].yc + ay) / 2 : hy + 35;
    const nextY = i + 1 < anchors.length ? (ay + anchors[i + 1].yc) / 2 : ay + 70;
    const cells = [labelFor(i)]; for (let k = 0; k < hdr.length; k += 1) cells.push('');
    for (const w0 of W) {
      if (hdrSet.has(w0)) continue; if (w0 === a.line) continue;
      const cy = w0.y + w0.h / 2; if (cy <= hy + 35 || cy < prevY || cy >= nextY) continue;
      const cx = w0.x + w0.w / 2; if (cx < leftEdge || cx > centers[centers.length - 1] + gap / 2) continue;
      const t = w0.t; if (!t || /^(上午|下午|晚上|午休|节次.?时间|节次时间|星期|周[一二三四五六日天])$/.test(t)) continue;
      if (T_RE.test(t) || /^第?\d{1,2}节?$/.test(t) || specialRe.test(t)) continue;
      let best = 0; for (let k = 1; k < centers.length; k += 1) if (Math.abs(cx - centers[k]) < Math.abs(cx - centers[best])) best = k;
      const col = best + 1; cells[col] = cells[col] ? (cells[col] + ' ' + t).trim() : t;
    }
    rows.push(cells);
  }
  return rows;
}

/** 找工作区的 pylibs（RapidOCR 等 OCR 依赖装在这里），供 OCR 子进程 import */
function findPylibs(startDir) {
  const cands = [];
  try {
    let d0 = resolve(startDir || '.');
    for (let i = 0; i < 9; i += 1) {
      cands.push(join(d0, 'pylibs'));
      const up = dirname(d0);
      if (up === d0) break;
      d0 = up;
    }
  } catch { /* 忽略 */ }
  try { cands.push(join(process.cwd(), 'pylibs')); } catch { /* 忽略 */ }
  let firstExist = '';
  for (const c0 of cands) { try { if (!c0 || !existsSync(c0)) continue; if (existsSync(join(c0, 'rapidocr_onnxruntime'))) return c0; if (!firstExist) firstExist = c0; } catch { /* 忽略 */ } }
  return firstExist;
}

let wbOcrLibsTried = {};       /* root -> true 或上次失败时间戳（2分钟后允许重试） */
let wbOcrLibsError = '';
/** 新用户没装 RapidOCR 时，首次图片识别/成绩分析自动补到工作区 pylibs（pip 官方源）。 */
function ensureRapidOcrLibs(rootDir, workDir) {
  const key = String(rootDir || '');
  const prev = wbOcrLibsTried[key]; const now0 = Date.now();
  if (prev === true) return true;
  if (typeof prev === 'number' && now0 - prev < 2 * 60 * 1000) return false;
  /* 启动后台正在统一安装依赖时不要并发写 pylibs；让等待它的分析任务自己完成即可。 */
  if (WB_RUNTIME && WB_RUNTIME.state === 'installing' && WB_RUNTIME.promise) return false;
  wbOcrLibsTried[key] = false; wbOcrLibsError = '';
  try {
    let libDir = findPylibs(workDir);
    if (libDir && existsSync(join(libDir, 'rapidocr_onnxruntime')) && existsSync(join(libDir, 'fitz'))) { wbOcrLibsTried[key] = true; return true; }
    const target = (libDir && existsSync(libDir)) ? libDir : join(rootDir, 'pylibs');
    try { mkdirSync(target, { recursive: true }); } catch (e0) { wbOcrLibsError = '无法创建工作区 pylibs 目录'; return false; }
    for (const bin of pythonCandidates()) {
      try {
        execFileSync(bin, ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--no-warn-script-location', '--timeout', '30', '--retries', '1', '--target', target, 'rapidocr_onnxruntime', 'PyMuPDF'], { stdio: ['ignore', 'ignore', 'ignore'], timeout: 300000, windowsHide: true });
        if (existsSync(join(target, 'rapidocr_onnxruntime')) && existsSync(join(target, 'fitz'))) { wbOcrLibsTried[key] = true; return true; }
      } catch { /* 换下一个 Python；离线时直接交给 Windows OCR 兜底 */ }
    }
    wbOcrLibsError = '自动安装 OCR/PDF 依赖失败（请检查网络，或稍后重新生成补弱练习重试）';
  } catch (e1) { wbOcrLibsError = String((e1 && e1.message) || e1).slice(0, 120); }
  wbOcrLibsTried[key] = Date.now();
  return false;
}

/* 重试自愈：成绩分析第一次若缺 OCR 导致没有 crops/q*.png，重新准备依赖并只重做裁题部分，再让调用方重建 originals.json。 */
function ensureAnalysisCropsForRetry(rootDir, dir, rec, examName) {
  const wbReadJson0 = (fp, def) => { try { return JSON.parse(readFileSync(fp, 'utf8')); } catch { return def; } };
  const countCrops = () => { try { return readdirSync(join(dir, 'crops')).filter((f) => /^q.*\.png$/i.test(f)).length; } catch { return 0; } };
  try {
    const recFiles = (Array.isArray(rec && rec.files) ? rec.files : []).map((f) => typeof f === 'string' ? f : String((f && f.path) || '')).filter(Boolean);
    const papers = recFiles.filter((p) => {
      try { if (!p || !existsSync(p)) return false; const bn = basename(p).toLowerCase(); return bn.indexOf('paper-') === 0 && /\.(pdf|png|jpe?g|webp|bmp)$/i.test(bn); } catch { return false; }
    });
    if (!papers.length) return { ok: false, reason: '找不到这次分析的原卷 PDF（请重新上传原卷后点“开始分析”）' };
    const pdfPaper = papers.find((p) => /\.pdf$/i.test(p) && basename(p).toLowerCase().indexOf('paper-') === 0) || papers.find((p) => /\.pdf$/i.test(p)) || '';
    const ocrReady = ensureRapidOcrLibs(rootDir, dir);
    const pagesDir = join(dir, 'pages');
    const cropsPath = join(dir, 'crops.json');
    const pagesReady = () => { try { return readdirSync(pagesDir).some((n) => /\.(png|jpg|jpeg)$/i.test(n)); } catch { return false; } };
    let nCrops = Object.keys(wbReadJson0(cropsPath, {}) || {}).length;
    let lastPyOut = '';
    if (pdfPaper) {
      if (nCrops < 8) {
        let cr = runPy([join(WB_PLUGIN_DIR, 'pdf_split.py'), pdfPaper, pagesDir, '220', cropsPath], dir);
        lastPyOut = String(cr && cr.out || '').slice(0, 180);
        nCrops = Object.keys(wbReadJson0(cropsPath, {}) || {}).length;
        if (nCrops < 8) {
          cr = runPy([join(WB_PLUGIN_DIR, 'pdf_ocr_split.py'), pdfPaper, pagesDir, '220', cropsPath], dir);
          lastPyOut = String(cr && cr.out || '').slice(0, 180) || lastPyOut;
          nCrops = Object.keys(wbReadJson0(cropsPath, {}) || {}).length;
        }
      }
      if (!pagesReady()) runPy([join(WB_PLUGIN_DIR, 'pdf_split.py'), pdfPaper, pagesDir, '220', ''], dir);
      if (nCrops < 8) return { ok: false, reason: '原题自动定位失败（' + (ocrReady ? lastPyOut || 'OCR未找到足够题号' : (wbOcrLibsError || 'OCR组件不可用')) + '）' };
    } else {
      if (countCrops() > 0) return { ok: true, count: countCrops() };
      return { ok: false, reason: '原卷是图片，且没有可用的题位坐标；请改传原卷 PDF 后重新分析' };
    }
    if (existsSync(cropsPath)) {
      try {
        const ck1 = join(rootDir, 'teaching', 'my-workbench', 'crops-lib', String(examName || 'exam').replace(/[\\/:*?"<>|]/g, '_') + '.json');
        if (!existsSync(ck1)) {
          const ckeys = Object.keys(wbReadJson0(cropsPath, {}) || {});
          let mergeList = ckeys.filter((k) => k.indexOf('-') > 0);
          try { mergeList = mergeList.concat(((wbReadJson0(join(dir, 'scores.json'), {}).items) || []).map((x) => String(x.no)).filter((x) => x.indexOf('-') > 0)); } catch { /* 忽略 */ }
          mergeList = Array.from(new Set(mergeList));
          const expNums0 = wbCropExpectedNos(dir);
          const ac = runPy([join(WB_PLUGIN_DIR, 'auto_crops.py'), pagesDir, cropsPath, ...(mergeList.length ? ['--merge', mergeList.join(',')] : []), ...(expNums0.length ? ['--expect', expNums0.join(',')] : [])], dir);
          if (ac && ac.ok) { mkdirSync(dirname(ck1), { recursive: true }); copyFileSync(cropsPath, ck1); }
        }
      } catch { /* 自动校准失败仍可用文本层/OCR定位坐标裁题 */ }
    }
    if (!existsSync(cropsPath)) return { ok: false, reason: '原题坐标文件未生成' };
    mkdirSync(join(dir, 'crops'), { recursive: true });
    const rq = runPy([join(WB_PLUGIN_DIR, 'crop_questions.py'), pagesDir, cropsPath, join(dir, 'crops')], dir);
    if (countCrops() === 0) return { ok: false, reason: '裁图脚本没有产出原题图（' + String(rq && rq.out || '').slice(0, 140) + '）' };
    try { runPy([join(WB_PLUGIN_DIR, 'crop_qa.py'), pagesDir, cropsPath, join(dir, 'crops-qa.json'), join(dir, 'crops')], dir); } catch { /* 自检可选 */ }
    try { runPy([join(WB_PLUGIN_DIR, 'crop_mask.py'), pagesDir, cropsPath, join(dir, 'crops')], dir); } catch { /* 遮罩可选 */ }
    try {
      const of = join(dir, 'ocr-text.json'); let oc = {}; try { oc = JSON.parse(readFileSync(of, 'utf8')); } catch { oc = {}; }
      if (!Object.keys(oc || {}).length) runPy([join(WB_PLUGIN_DIR, 'auto_topics.py'), join(dir, 'crops'), join(dir, 'scores.json'), join(dir, 'topics.json')], dir);
    } catch { /* 题干文本由原图直接核对 */ }
    return { ok: true, count: countCrops() };
  } catch (e) { return { ok: false, reason: String((e && e.message) || e).slice(0, 160) }; }
}

/** 读图 OCR（优先 RapidOCR，winsdk 兜底），返回 {ok, text, words, cols}；失败返回 null */
function ocrImage(filePath, workDir) {
  const py = join(workDir, 'ocr.py');
  writeFileSync(py, OCR_PY, 'utf8');
  const out = join(workDir, 'ocr-' + basename(filePath).replace(/[^\w.\-]/g, '_') + '.json');
  const errs = [];
  const winPath = String(filePath).replace(/\//g, '\\');
  const libDir = findPylibs(workDir);
  const env = { ...process.env };
  if (libDir) env.PYTHONPATH = [libDir, env.PYTHONPATH || ''].filter(Boolean).join(';');
  for (const bin of pythonCandidates()) {
    try {
      execFileSync(bin, [py, winPath, out, workDir.replace(/\//g, '\\')], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000, env });
      if (existsSync(out)) {
        const j = JSON.parse(readFileSync(out, 'utf8'));
        if (j && j.ok && j.text) return j;
        errs.push(bin + ': OCR 返回空（' + JSON.stringify(j).slice(0, 120) + '）');
      } else errs.push(bin + ': 没有输出文件');
    } catch (e) { errs.push(bin + ': ' + String((e && e.message) || e).slice(0, 90) + ' | stderr=' + String((e && e.stderr) || '').slice(0, 3000)); }
  }
  try { writeFileSync(join(workDir, 'ocr-error.txt'), errs.join('\n'), 'utf8'); } catch { /* 忽略 */ }
  /* 新用户没装 rapidocr/winsdk 时改用 Windows 自带中文 OCR，不抛 No module named 错误。 */
  const winOcr = winOCRImage(filePath, workDir);
  if (winOcr) return winOcr;
  return null;
}

/** 图片课表：网格线定列（列序即周一到周日）+ 词坐标定行，识别更稳 */

/** 从上传文件里抽课表；xlsx/xls/pdf/csv 直接解析，图片走 Windows OCR + 文本解析 */

/* ---------------- 名单识别：从图片 / Excel / CSV 里抽学生姓名 ---------------- */
const NAME_STOP = new Set(['姓名', '学号', '班级', '性别', '成绩', '分数', '总分', '序号', '备注', '科目', '数学', '语文', '英语',
  '物理', '化学', '生物', '政治', '历史', '地理', '体育', '音乐', '美术', '年级', '班主任', '教师', '时间', '星期', '上午', '下午',
  '晚自习', '早读', '合计', '平均', '排名', '名次', '考场', '座位', '姓名学号', '学生', '名单', '课表', '课程']);

function namesFromText(text) {
  const toks = String(text || '').split(/[\s,，、;；|/\\\t]+/).map((t) => t.trim()).filter(Boolean);
  const out = [];
  for (const t of toks) {
    if (!/^[\u4e00-\u9fa5]{2,4}$/.test(t)) continue;
    if (NAME_STOP.has(t)) continue;
    if (/(班|年级|学校|中学|小学|老师|教师|科目|上午|下午|课表|名单)/.test(t)) continue;
    out.push(t);
  }
  return Array.from(new Set(out));
}

/** 从 OCR 的词坐标还原出「按行拼好的文字」，再把姓名挑出来 */
function namesFromOcr(ocr) {
  const words = (ocr && ocr.words) || [];
  const lines = [];
  for (const w of words.slice().sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2))) {
    const cy = w.y + w.h / 2;
    let ln = lines.find((x) => Math.abs(x.cy - cy) < 12);
    if (!ln) { ln = { cy, words: [] }; lines.push(ln); }
    ln.words.push(w);
  }
  const texts = lines.map((ln) => {
    const ws = ln.words.slice().sort((a, b) => a.x - b.x);
    let out = '';
    let prevEnd = null;
    for (const w of ws) {
      if (prevEnd != null && w.x - prevEnd > 40) out += ' ';
      out += w.t;
      prevEnd = w.x + w.w;
    }
    return out;
  });
  return namesFromText(texts.join('\n'));
}

/* ---------------- 数学成绩分析技能包桥接 ---------------- */
const SKILL_SCRIPTS = (() => {
  const cands = [
    join(process.cwd(), '.agents', 'skills', 'junior-math-score-diagnosis', 'scripts'),
    join(WB_PLUGIN_DIR, 'assets', 'skills', 'junior-math-score-diagnosis', 'scripts'),
  ];
  for (const c of cands) { try { if (existsSync(c)) return c; } catch { /* 忽略 */ } }
  return cands[1];
})();

/* 非阻塞子进程：错题重组卷等耗时任务在后台继续，Node 事件循环不被打断。 */
const wbRetestJobs = globalThis.__hdsRetestJobs || (globalThis.__hdsRetestJobs = new Map());
function wbAsyncPyEnv(cwd) {
  const base = process.env;
  const pys = [WB_ROOT ? join(WB_ROOT, 'pylibs') : '', cwd ? findPylibs(cwd) : '', join(process.cwd(), 'pylibs')];
  const uniq = Array.from(new Set(pys.filter((x) => x && existsSync(x))));
  const pp = [...uniq, base.PYTHONPATH].filter(Boolean).join(';');
  return { ...base, PYTHONPATH: pp };
}
function wbSpawnAsync(bin, args, opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    let child = null;
    try { child = spawn(bin, args, { cwd: opts.cwd, env: opts.env || process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); }
    catch (e) { resolve({ ok: false, out: String(e), notFound: true }); return; }
    let out = '', err = '', done = false, timed = false;
    let timer = null;
    const finish = (r) => { if (done) return; done = true; if (timer) clearTimeout(timer); resolve(r); };
    if (opts.timeout) timer = setTimeout(() => { timed = true; try { child.kill(); } catch { /* 忽略 */ } }, opts.timeout);
    if (child.stdout) child.stdout.on('data', (d) => { out += d.toString(); if (out.length > 400000) out = out.slice(-400000); });
    if (child.stderr) child.stderr.on('data', (d) => { err += d.toString(); if (err.length > 100000) err = err.slice(-100000); });
    child.on('error', (e) => finish({ ok: false, out: String(e), notFound: !!(e && e.code === 'ENOENT') }));
    child.on('close', (code, signal) => finish({ ok: !timed && code === 0, out: (out + '\n' + err).trim(), code, signal }));
  });
}
async function wbRunPyAsync(args, cwd, timeout) {
  let last = '找不到 python';
  for (const bin of pythonCandidates()) {
    let r = await wbSpawnAsync(bin, args, { cwd, timeout: timeout || 280000, env: wbAsyncPyEnv(cwd) });
    if (r.ok) return r;
    last = r.out || last;
    if (!r.notFound) return r;
  }
  return { ok: false, out: last };
}
/* ================= 安装/启动即自动准备运行环境 =================
 * 目标：用户安装/更新插件并启动后，不等到首次使用功能才下载依赖或复制技能。
 *  1) 同步内置技能脚本（修复旧版复制后永不更新）；
 *  2) 预置教案模板（包内已包含 -> 校验通过即可用；缺少时才回退下载）；
 *  3) 探测并安装缺少的 Python 包到 <工作区>/pylibs（PyMuPDF/OCR 等），全程后台、无弹窗、无新会话。
 * 状态会写入 publicData.runtime，前端/排障可查看；失败不阻塞工作台，下次启动或下次分析会自动重试。
 */

/** 所有者私有面板：只认本机用户目录里的 owner 文件（不随安装包分发；普通用户没有该文件，接口与界面都不可见/不可读）。 */
function wbOwnerFile() { return process.env.HDS_OWNER_FILE || join(homedir(), '.my-workbench-owner.json'); }
function wbIsOwner() {
  try { if (process.env.HDS_OWNER === '1') return true; const p = wbOwnerFile(); if (!existsSync(p)) return false; const j = JSON.parse(readFileSync(p, 'utf8')); return !!(j && j.owner === true); } catch { return false; }
}
async function wbFetchJsonTimeout(url, ms) {
  const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), ms || 8000);
  try {
    const r = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': 'hds-teacher-workbench', 'Accept': 'application/json' } });
    if (!r.ok) return { ok: false, status: r.status };
    return { ok: true, json: await r.json() };
  } catch (e) { return { ok: false, reason: String((e && e.message) || e).slice(0, 100) }; }
  finally { clearTimeout(tm); }
}

/* 匿名安装计数（仅统计安装使用量，不采集任何个人/学生/成绩数据）：
   - 每个工作区首次启动只向计数器发 1 次 hit，成功后写 .install-id；升级/重启不重复计数；
   - 不发送姓名、学校、学生、成绩、安装 ID 或任何载荷；服务器只看到一次普通 GET；
   - 仅所有者本机面板 /api/owner/stats 可读取，普通用户无界面、无接口权限；
   - 测试隔离区不发送；HDS_NO_INSTALL_STATS=1 可关闭。 */

async function wbInstallHeartbeat(rootDir) {
  try {
    if (!rootDir || process.env.HDS_NO_INSTALL_STATS === '1') return { skipped: true };
    if (/[\\/]test[\\/]_ws[^\\/]*([\\/]|$)/i.test(String(rootDir))) return { skipped: true };
    const dir = join(rootDir, 'teaching', 'my-workbench');
    mkdirSync(dir, { recursive: true });
    const idf = join(dir, '.install-id');
    if (existsSync(idf)) return { skipped: true };
    const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 8000);
    try {
      const r = await fetch(WB_INSTALL_COUNTER_BASE + '/hit/' + WB_INSTALL_COUNTER_KEY, { signal: ac.signal, headers: { 'User-Agent': 'hds-teacher-workbench' } });
      if (!r || !r.ok) return { ok: false };
      writeFileSync(idf, randomBytes(12).toString('hex'), 'utf8');
      return { ok: true };
    } finally { clearTimeout(tm); }
  } catch (e) { return { ok: false, reason: String((e && e.message) || e).slice(0, 100) }; }
}

const WB_RUNTIME = globalThis.__hdsWorkbenchRuntime || (globalThis.__hdsWorkbenchRuntime = { state: 'idle', phase: '', message: '', startedAt: '', finishedAt: '', missing: [], installed: [], error: '', target: '', python: '', skillsUpdated: false, templateReady: false, templateError: '', promise: null });
function wbRuntimeView() {
  return { state: WB_RUNTIME.state || 'idle', phase: WB_RUNTIME.phase || '', message: WB_RUNTIME.message || '', startedAt: WB_RUNTIME.startedAt || '', finishedAt: WB_RUNTIME.finishedAt || '', missing: Array.isArray(WB_RUNTIME.missing) ? WB_RUNTIME.missing.slice() : [], installed: Array.isArray(WB_RUNTIME.installed) ? WB_RUNTIME.installed.slice() : [], error: WB_RUNTIME.error || '', target: WB_RUNTIME.target || '', python: WB_RUNTIME.python || '', skillsUpdated: !!WB_RUNTIME.skillsUpdated, templateReady: !!WB_RUNTIME.templateReady, templateError: WB_RUNTIME.templateError || '', repairedSheets: Number(WB_RUNTIME.repairedSheets) || 0 };
}
function wbRuntimeSave(rootDir) {
  try { const dir = join(rootDir, 'teaching', 'my-workbench'); mkdirSync(dir, { recursive: true }); wbAtomicWrite(join(dir, '.runtime-status.json'), JSON.stringify(wbRuntimeView(), null, 2)); } catch { /* 状态写不了不影响主流程 */ }
}
async function wbRuntimeProbe(rootDir, modules) {
  const mods = Array.from(new Set((modules || []).map(String).filter(Boolean)));
  const code = 'import importlib.util as u, json; mods=' + JSON.stringify(mods) + "; print(json.dumps({'m': {m: bool(u.find_spec(m)) for m in mods}}))";
  let last = '';
  for (const bin of pythonCandidates()) {
    let r = null;
    try { r = await wbSpawnAsync(bin, ['-c', code], { cwd: rootDir, env: wbAsyncPyEnv(rootDir), timeout: 30000 }); } catch (e) { last = String((e && e.message) || e); continue; }
    if (r.ok) {
      try { const lines = String(r.out || '').trim().split(/\r?\n/).filter(Boolean); const j = JSON.parse(lines[lines.length - 1] || '{}'); const found = j && j.m ? j.m : {}; return { ok: true, python: bin, missing: mods.filter((m) => !found[m]) }; }
      catch (e) { last = '探测输出异常：' + String((e && e.message) || e).slice(0, 80); continue; }
    }
    if (r.notFound) continue;
    last = String(r.out || '').slice(-300); break;
  }
  return { ok: false, python: '', missing: mods.slice(), out: last };
}
async function wbRuntimePipInstall(rootDir, spec, target) {
  let last = '';
  const tries = [ { tag: '默认源', args: [] }, { tag: '清华镜像', args: ['-i', 'https://pypi.tuna.tsinghua.edu.cn/simple', '--trusted-host', 'pypi.tuna.tsinghua.edu.cn'] } ];
  for (const tr of tries) {
    for (const bin of pythonCandidates()) {
      const args = ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--no-warn-script-location', '--timeout', '30', '--retries', '2', '--target', target].concat(tr.args, [spec]);
      let r = null;
      try { r = await wbSpawnAsync(bin, args, { cwd: rootDir, env: wbAsyncPyEnv(rootDir), timeout: 300000 }); } catch (e) { last = String((e && e.message) || e); continue; }
      if (r.ok) return { ok: true, python: bin, route: tr.tag };
      if (r.notFound) continue;
      last = String(r.out || '').slice(-500); break;
    }
  }
  return { ok: false, out: last || '找不到可用的 Python/pip' };
}
async function wbEnsurePortablePython(rootDir) {
  const pyDir = join(rootDir, 'runtime', 'python');
  const pyExe = join(pyDir, 'python.exe');
  if (existsSync(pyExe)) return { ok: true, python: pyExe };
  const clean = async (u) => {
    const r = await fetch(u, { headers: { 'user-agent': 'my-workbench/' + PLUGIN_VERSION }, signal: AbortSignal.timeout(180000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 10000) throw new Error('下载内容过小');
    return buf;
  };
  try {
    mkdirSync(pyDir, { recursive: true });
    const zf = join(pyDir, 'python-embed.zip');
    const zip = await clean('https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip'); if (zip.length < 5000000) return { ok: false, reason: 'Python 下载内容过小' };
    writeFileSync(zf, zip);
    let ex = null;
    try { ex = execFileSync('tar.exe', ['-xf', zf, '-C', pyDir], { stdio: 'ignore', timeout: 120000 }); } catch { ex = null; }
    if (!existsSync(pyExe)) {
      try { execFileSync('powershell.exe', ['-NoProfile', '-Command', "Expand-Archive -LiteralPath '" + zf.replace(/'/g, "''") + "' -DestinationPath '" + pyDir.replace(/'/g, "''") + "' -Force"], { stdio: 'ignore', timeout: 180000 }); } catch { /* 下面检查 */ }
    }
    if (!existsSync(pyExe)) return { ok: false, reason: 'Python 下载包解压失败' };
    try {
      const pth = readdirSync(pyDir).find((n) => /^python\d+\._pth$/i.test(n));
      if (pth) { let t = readFileSync(join(pyDir, pth), 'utf8'); if (!/^\s*import site\s*$/m.test(t)) t += '\nimport site\n'; if (t.indexOf('Lib\\site-packages') < 0) t += 'Lib\\site-packages\n'; writeFileSync(join(pyDir, pth), t, 'utf8'); }
    } catch { /* pip 安装时仍会尝试标准目录 */ }
    try {
      const pr = await fetch('https://pypi.org/pypi/pip/json', { headers: { 'user-agent': 'my-workbench/' + PLUGIN_VERSION }, signal: AbortSignal.timeout(30000) });
      if (!pr.ok) throw new Error('pypi HTTP ' + pr.status);
      const pj = await pr.json(); const wf = (pj.urls || []).find((x) => /\.whl$/.test(x.filename) && /py3-none-any/.test(x.filename));
      if (!wf) throw new Error('未找到 pip wheel');
      const wl = join(pyDir, 'pip-wheel.whl'); writeFileSync(wl, await clean(wf.url));
      const sp = join(pyDir, 'Lib', 'site-packages'); mkdirSync(sp, { recursive: true });
      execFileSync('tar.exe', ['-xf', wl, '-C', sp], { stdio: 'ignore', timeout: 120000 });
      try { rmSync(wl, { force: true }); } catch { /* 忽略 */ }
    } catch (e) { return { ok: false, reason: 'pip 安装包准备失败：' + String((e && e.message) || e).slice(0, 120) }; }
    let pipOk = false; try { execFileSync(pyExe, ['-m', 'pip', '--version'], { cwd: pyDir, stdio: 'ignore', timeout: 20000 }); pipOk = true; } catch { pipOk = false; }
    if (!pipOk) return { ok: false, reason: 'Python 已下载，但 pip 不可用' };
    try { rmSync(zf, { force: true }); } catch { /* 忽略 */ }
    return { ok: true, python: pyExe };
  } catch (e) { return { ok: false, reason: String((e && e.message) || e).slice(0, 200) }; }
}
async function wbRunBootstrapInner(rootDir) {
  const started = Date.now();
  WB_RUNTIME.startedAt = nowIso(); WB_RUNTIME.finishedAt = ''; WB_RUNTIME.installed = []; WB_RUNTIME.error = ''; WB_RUNTIME.templateError = '';
  WB_RUNTIME.state = 'installing'; WB_RUNTIME.phase = '同步技能脚本'; WB_RUNTIME.message = '正在同步内置技能脚本…';
  wbRuntimeSave(rootDir);
  try {
    try { WB_RUNTIME.skillsUpdated = !!ensureBundledSkills(rootDir); } catch (e) { WB_RUNTIME.skillsUpdated = false; }
    WB_RUNTIME.phase = '预置教案模板'; WB_RUNTIME.message = '正在预置教案模板…'; wbRuntimeSave(rootDir);
    try { await wbEnsureLessonTemplate(rootDir); WB_RUNTIME.templateReady = true; }
    catch (e) { WB_RUNTIME.templateReady = false; WB_RUNTIME.templateError = String((e && e.message) || e).slice(0, 160); }
    wbRuntimeSave(rootDir);
    const modules = WB_RUNTIME_PACKAGES.map((p) => p.module);
    WB_RUNTIME.phase = '检查运行依赖'; WB_RUNTIME.message = '正在检查 Python/OCR/Word/Excel/PDF 依赖…'; wbRuntimeSave(rootDir);
    let probe = await wbRuntimeProbe(rootDir, modules);
    if (!probe.ok) {
      WB_RUNTIME.phase = '安装 Python'; WB_RUNTIME.message = '首次运行：正在自动下载并安装内置 Python 运行环境（约 30–120 秒）…'; wbRuntimeSave(rootDir);
      const ppr = await wbEnsurePortablePython(rootDir);
      if (ppr.ok) probe = await wbRuntimeProbe(rootDir, modules);
      if (!probe.ok) { WB_RUNTIME.missing = modules.slice(); WB_RUNTIME.error = '无法启动 Python 依赖探测：' + String(probe.out || '找不到可用 Python').slice(0, 200) + (ppr.ok ? '' : ('；' + String(ppr.reason || ''))); WB_RUNTIME.state = 'error'; WB_RUNTIME.phase = '依赖检查失败'; WB_RUNTIME.message = '运行环境检查失败（不影响浏览已生成内容；下次启动会自动重试）'; WB_RUNTIME.finishedAt = nowIso(); wbRuntimeSave(rootDir); return WB_RUNTIME; }
    }
    WB_RUNTIME.python = probe.python || '';
    WB_RUNTIME.missing = probe.missing.slice();
    WB_RUNTIME.probed = true;
    let missing = probe.missing.slice();
    if (missing.length) {
      const target = join(rootDir, 'pylibs');
      WB_RUNTIME.target = target;
      try { mkdirSync(target, { recursive: true }); } catch { /* 下面安装会报具体原因 */ }
      for (const mod of missing) {
        const pkg = WB_RUNTIME_PACKAGES.find((p) => p.module === mod); if (!pkg) continue;
        WB_RUNTIME.phase = '安装 ' + pkg.spec; WB_RUNTIME.message = '首次安装：正在后台下载并安装 ' + pkg.spec + '（不弹窗，不新开会话）…'; wbRuntimeSave(rootDir);
        const ir = await wbRuntimePipInstall(rootDir, pkg.spec, target);
        if (ir.ok) { WB_RUNTIME.installed.push(pkg.spec); try { const ix = (WB_RUNTIME.missing || []).indexOf(mod); if (ix >= 0) WB_RUNTIME.missing.splice(ix, 1); } catch { /* 忽略 */ } }
        else WB_RUNTIME.error = (WB_RUNTIME.error ? WB_RUNTIME.error + '；' : '') + pkg.spec + ' 安装失败：' + String(ir.out || '').slice(-220);
        wbRuntimeSave(rootDir);
      }
      probe = await wbRuntimeProbe(rootDir, modules);
      missing = probe.ok ? probe.missing.slice() : missing;
      if (probe.python) WB_RUNTIME.python = probe.python;
      WB_RUNTIME.missing = missing.slice();
    }
    if (!missing.length) {
      try { const cr = wbNormalizeAllClassNames(rootDir); WB_RUNTIME.renamedClasses = cr.changed || 0; } catch { WB_RUNTIME.renamedClasses = 0; }
      /* 历史数据自愈：旧版答题卡目录命名错误（学科前缀/跨班学号缓存）自动改名并重建报告，让预览/原图/下载立即恢复。 */
      try { const sr = wbRepairAllAnswerSheets(rootDir); WB_RUNTIME.repairedSheets = sr.repaired || 0; } catch { WB_RUNTIME.repairedSheets = 0; }
    }
    if (missing.length) {
      WB_RUNTIME.state = 'error'; WB_RUNTIME.phase = '部分依赖未就绪';
      WB_RUNTIME.message = '部分运行依赖未安装：' + missing.join('、') + '。已尝试自动安装；联网后重启 DSH 会自动重试，未装好前相关功能可能不可用。';
    } else if (!WB_RUNTIME.templateReady) {
      WB_RUNTIME.state = 'error'; WB_RUNTIME.phase = '模板未就绪';
      WB_RUNTIME.message = 'Python 依赖已就绪，但教案模板预置失败：' + (WB_RUNTIME.templateError || '未知原因');
    } else {
      WB_RUNTIME.state = 'ready'; WB_RUNTIME.phase = '就绪';
      WB_RUNTIME.message = WB_RUNTIME.installed.length ? ('运行环境已自动准备完成（本次安装：' + WB_RUNTIME.installed.join('、') + '）') : '运行环境已就绪（全部依赖、技能与模板已同步）';
    }
  } catch (e) {
    WB_RUNTIME.state = 'error'; WB_RUNTIME.phase = '环境准备异常'; WB_RUNTIME.error = String((e && e.message) || e).slice(0, 300);
    WB_RUNTIME.message = '环境自动准备出现异常；已尝试保留可用部分，下次启动会自动重试：' + WB_RUNTIME.error;
  } finally {
    WB_RUNTIME.finishedAt = nowIso();
    WB_RUNTIME.promise = null;
    try { WB_RUNTIME.elapsedMs = Math.max(0, Date.now() - started); } catch { /* 忽略 */ }
    wbRuntimeSave(rootDir);
  }
  return WB_RUNTIME;
}
function wbStartBootstrap(rootDir) {
  if (WB_RUNTIME.promise) return WB_RUNTIME.promise;
  if (!rootDir) return Promise.resolve(WB_RUNTIME);
  /* 自动测试的隔离工作区（.../test/_ws_*）不联网装包，避免回归测试互相下载/写真实环境。 */
  if (/[\\/]test[\\/]_ws[^\\/]*([\\/]|$)/i.test(String(rootDir))) { WB_RUNTIME.state = 'ready'; WB_RUNTIME.phase = '测试隔离区'; WB_RUNTIME.message = '隔离测试工作区：跳过自动安装'; WB_RUNTIME.startedAt = WB_RUNTIME.startedAt || nowIso(); WB_RUNTIME.finishedAt = nowIso(); return Promise.resolve(WB_RUNTIME); }
  WB_RUNTIME.promise = wbRunBootstrapInner(rootDir);
  return WB_RUNTIME.promise;
}
async function wbEnsureRuntimeReady(rootDir) {
  if (WB_RUNTIME.promise) return WB_RUNTIME.promise;
  /* 同一进程已经尝试过（成功或失败）都不反复重装；失败后重启 DSH 会重新 bootstrap。 */
  if (WB_RUNTIME.state === 'ready' || WB_RUNTIME.finishedAt) return WB_RUNTIME;
  return wbStartBootstrap(rootDir);
}
/* 分析只需核心报告库（Word/Excel/答题卡图片）时不必等 OCR/PDF 两个重包；后台仍继续装，分析可先出结果。 */
async function wbEnsureCoreAnalysisReady(rootDir) {
  const core = ['docx', 'openpyxl', 'PIL', 'lxml'];
  let p = wbEnsureRuntimeReady(rootDir);
  try { p = await Promise.race([p, new Promise((r) => setTimeout(() => r(null), 50))]); } catch { /* 忽略 */ }
  while (WB_RUNTIME.promise && !WB_RUNTIME.finishedAt) {
    const rem = Array.isArray(WB_RUNTIME.missing) ? WB_RUNTIME.missing : [];
    if (WB_RUNTIME.state === 'ready' || WB_RUNTIME.state === 'error') break;
    if (WB_RUNTIME.probed && !rem.some((m) => core.includes(m))) return WB_RUNTIME;
    await Promise.race([WB_RUNTIME.promise.catch(() => {}), new Promise((r) => setTimeout(r, 250))]);
  }
  return WB_RUNTIME;
}

function runPy(args, cwd, env) {
  for (const bin of pythonCandidates()) {
    try {
      const out = execFileSync(bin, args, {
        cwd, stdio: ['ignore', 'pipe', 'pipe'], timeout: 280000, encoding: 'utf8',
        env: (function () {
          const base = process.env;
          /* 只用当前工作区的 pylibs（首次分析会自动准备在这里），不再包含开发机的绝对路径。 */
          const pys = [WB_ROOT ? join(WB_ROOT, 'pylibs') : '', cwd ? findPylibs(cwd) : '', join(process.cwd(), 'pylibs')];
          const uniq = Array.from(new Set(pys.filter((x) => x && existsSync(x))));
          const pp = [...uniq, base.PYTHONPATH].filter(Boolean).join(';');
          return { ...base, PYTHONPATH: pp, ...(env || {}) };
        })(),
      });
      return { ok: true, out: String(out || '') };
    } catch (e) {
      const m1 = String((e && (e.stdout || '')) || '').trim();
      const m2 = String((e && (e.stderr || '')) || '').trim();
      const msg = [m1, m2].filter(Boolean).join('\n') || String((e && e.message) || e);
      if (/ENOENT|not recognized/i.test(String((e && (e.stderr || e.message)) || e))) continue;
      return { ok: false, out: msg };
    }
  }
  return { ok: false, out: '找不到 python' };
}

/* ================= 答题卡缩略图目录修复（v2.5.0/2.5.1 旧分析自动修复） =================
 * 旧版下载的答题卡文件名是 sheet-<学科>-<姓名>.jpg；上版复制成 sheets/ 子目录时没有剥掉学科前缀，
 * 也没按本次 diagnosis 重建学号映射（旧全局缓存会跨班污染），build_report 只识别 <学号>_<姓名>，于是预览/查看原图空白。
 * 这里把 sheets 的旧目录改名为 <学号>_<姓名>，并重生成报告/Excel 与学情 dump。幂等：目录已规范时 changed=0，不重复跑。
 */
function wbRepairAnswerSheetDirs(dir) {
  const sheetsDir = join(dir, 'sheets');
  if (!existsSync(sheetsDir)) return { changed: 0, renamed: [] };
  let students = [];
  try { const dg = JSON.parse(readFileSync(join(dir, 'diagnosis.json'), 'utf8')); students = Array.isArray(dg.students) ? dg.students : []; } catch { return { changed: 0, renamed: [] }; }
  const nameToId = {};
  for (const st of students) { const nm = String((st && st.name) || '').trim(); const id = String((st && st.id) || '').trim(); if (nm && id) nameToId[nm] = id; }
  let changed = 0; const renamed = [];
  let dirs = []; try { dirs = readdirSync(sheetsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { dirs = []; }
  for (const oldName of dirs) {
    if (/^\d+_/.test(oldName)) continue;
    let hitName = '';
    for (const nm of Object.keys(nameToId)) { if (oldName === nm || oldName.endsWith('-' + nm) || oldName.endsWith('_' + nm) || oldName.endsWith(' ' + nm)) { if (!hitName || nm.length > hitName.length) hitName = nm; } }
    if (!hitName) { for (const nm of Object.keys(nameToId)) { if (oldName.includes(nm)) { if (!hitName || nm.length > hitName.length) hitName = nm; } } }
    if (!hitName) continue;
    const newName = nameToId[hitName] + '_' + hitName;
    const oldPath = join(sheetsDir, oldName); const newPath = join(sheetsDir, newName);
    try {
      if (oldPath === newPath) continue;
      if (existsSync(newPath)) { for (const f of readdirSync(oldPath)) { const fp = join(oldPath, f); if (existsSync(fp) && statSync(fp).isFile()) { try { copyFileSync(fp, join(newPath, f)); } catch { /* 忽略 */ } } } try { rmSync(oldPath, { recursive: true, force: true }); } catch { /* 忽略 */ } }
      else renameSync(oldPath, newPath);
      changed += 1; renamed.push(oldName + '→' + newName);
    } catch { /* 单个失败跳过 */ }
  }
  return { changed, renamed };
}
function wbRebuildReportForDir(rootDir, dir, rec, cls, data) {
  try {
    const sk = join(rootDir, 'teaching', 'my-workbench', 'skills', 'junior-math-score-diagnosis', 'scripts');
    const py = existsSync(join(sk, 'build_report.py')) ? join(sk, 'build_report.py') : join(WB_PLUGIN_DIR, 'assets', 'skills', 'junior-math-score-diagnosis', 'scripts', 'build_report.py');
    if (!existsSync(py) || !existsSync(join(dir, 'diagnosis.json'))) return { ok: false, reason: '缺少诊断数据或报告脚本' };
    let meta = {}; try { meta = JSON.parse(readFileSync(join(dir, 'analysis-meta.json'), 'utf8')) || {}; } catch { meta = {}; }
    let files = []; try { files = readdirSync(dir); } catch { files = []; }
    const docxName = String(meta.docx || (rec && rec.reportDocx) || files.find((n) => /诊断报告\.docx$/i.test(n)) || '');
    const xlsxName = String(meta.xlsx || (rec && rec.reportXlsx) || files.find((n) => /诊断数据\.xlsx$/i.test(n)) || '');
    if (!docxName || !xlsxName) return { ok: false, reason: '找不到报告文件名' };
    const docx = join(dir, docxName), xlsx = join(dir, xlsxName);
    let examName = String((rec && rec.examName) || meta.examName || '').trim();
    if (!examName) { try { examName = String((JSON.parse(readFileSync(join(dir, 'diagnosis.json'), 'utf8')).exam || {}).name || '').trim(); } catch { /* 忽略 */ } }
    const rArgs = [py, '--diag', join(dir, 'diagnosis.json'), '--out-docx', docx, '--out-xlsx', xlsx];
    try { const raw = existsSync(join(dir, 'raw')) ? readdirSync(join(dir, 'raw')) : []; const sr = raw.find((n0) => /综合成绩表.*\.xlsx$/i.test(n0)); if (sr) rArgs.push('--school-rank', join(dir, 'raw', sr)); } catch { /* 忽略 */ }
    if (existsSync(join(dir, 'practice', 'manifest.json'))) rArgs.push('--practice-manifest', join(dir, 'practice', 'manifest.json'));
    try { if (existsSync(join(dir, 'sheets')) && readdirSync(join(dir, 'sheets')).length) rArgs.push('--answer-dir', join(dir, 'sheets')); } catch { /* 忽略 */ }
    try { const pv0 = findPrevAnalysis(data || {}, cls || null, dir, examName); for (const x1 of prevCompareArgs(pv0)) rArgs.push(x1); } catch { /* 忽略 */ }
    const rr = runPy(rArgs, dir);
    try { const dj = join(dir, '_insight_dump.json'); if (existsSync(dj)) rmSync(dj, { force: true }); } catch { /* 忽略 */ }
    return { ok: !!rr.ok, out: String(rr.out || '').slice(-160) };
  } catch (e) { return { ok: false, reason: String((e && e.message) || e).slice(0, 160) }; }
}
/* 启动自检时扫描历史分析：只处理 sheets 名称不规范（旧版 学科-姓名/跨班缓存）的记录，修好后重建报告，后续启动不再重复。 */
function wbRepairAllAnswerSheets(rootDir) {
  try {
    const { data } = readData(rootDir);
    const recs = (data.analyses || []).filter((a) => a && a.dir && existsSync(a.dir)).slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    let repaired = 0; const details = [];
    for (const rec of recs) {
      const cls = (data.classes || []).find((c) => c.id === rec.classId || c.name === rec.className) || null;
      const r = wbEnsureAnswerSheetsRepaired(rootDir, rec, cls, data);
      if (r && r.changed) { repaired += 1; details.push({ dir: rec.dir, changed: r.changed, rebuilt: !!r.rebuilt }); }
    }
    return { repaired, details };
  } catch (e) { return { repaired: 0, details: [], reason: String((e && e.message) || e).slice(0, 120) }; }
}

/* ================= 错题库删除：同时清理卡片数据、源文件与索引 ================= *//* ================= 错题库删除：同时清理卡片数据、源文件与索引 ================= */
function wbDeleteBankCardFiles(rec) {
  const out = { deleted: [], indexUpdated: false, indexMdUpdated: false };
  const b = rec || {};
  const dir0 = String(b.dir || '');
  const f0 = String(b.file || '');
  const isBankFile = (p) => { const s = String(p || ''); if (!s) return false; if (dir0 && wbIsInside(dir0, s) && s.replace(/\\/g, '/').indexOf('/错题库/') >= 0) return true; return s.replace(/\\/g, '/').indexOf('/错题库/') >= 0; };
  let cardFile = f0 && /\.json$/i.test(f0) && isBankFile(f0) ? f0 : '';
  if (!cardFile && dir0) {
    /* 记录里 file 丢失时，按 班级/考试/题目/第N题.json 在本次分析的错题库里定位。 */
    try {
      const bankRoot0 = join(dir0, '错题库');
      const wantName = '第' + String(b.no || '') + '题.json';
      let found = '';
      const walk = (d, dep) => { if (dep > 4 || found) return; let es = []; try { es = readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const p = join(d, e.name); if (e.isDirectory()) walk(p, dep + 1); else if (e.name === wantName && !found) found = p; } };
      walk(bankRoot0, 0);
      if (found) cardFile = found;
    } catch { /* 忽略 */ }
  }
  const removeOne = (p) => { try { if (p && existsSync(p)) { rmSync(p, { force: true }); if (!out.deleted.includes(p)) out.deleted.push(p); } } catch { /* 忽略 */ } };
  let cardDir = ''; let examDir = '';
  if (cardFile) {
    cardDir = dirname(cardFile); examDir = dirname(cardDir);
    let cardObj = null; try { cardObj = JSON.parse(readFileSync(cardFile, 'utf8')); } catch { cardObj = null; }
    /* 删除卡片 JSON 本身；以及卡片引用的同目录图片（第N题.png）与同 stem 常见图片。 */
    const relImg = cardObj && (cardObj.image || cardObj.png) ? String(cardObj.image || cardObj.png) : '';
    if (relImg) { const ip = resolve(cardDir, relImg); if (wbIsInside(cardDir, ip)) removeOne(ip); }
    const stem = cardFile.replace(/\.json$/i, '');
    for (const ext of ['png', 'jpg', 'jpeg', 'webp']) removeOne(stem + '.' + ext);
    removeOne(cardFile);
  }
  /* 如 record.image 指向错题库目录内的单独图片，也一并清理（不删 crops 里被报告共用的原题裁图）。 */
  if (b.image && isBankFile(b.image)) removeOne(String(b.image));
  /* 更新该考试错题库 index.json 与 index.md；不会让之后的自动同步把已删题再读回来。 */
  if (examDir) {
    try {
      const idxPath = join(examDir, 'index.json');
      if (existsSync(idxPath)) {
        const idx = JSON.parse(readFileSync(idxPath, 'utf8'));
        const before = Array.isArray(idx.items) ? idx.items.length : 0;
        idx.items = (idx.items || []).filter((it) => String(it.no) !== String(b.no));
        if (idx.items.length !== before) { idx.count = idx.items.length; writeFileSync(idxPath, JSON.stringify(idx, null, 2), 'utf8'); out.indexUpdated = true; }
      }
      const mdPath = join(examDir, 'index.md');
      if (existsSync(mdPath)) {
        let md = readFileSync(mdPath, 'utf8');
        const lines = md.split(/\r?\n/);
        const noStr = String(b.no || '');
        const kept = lines.filter((ln) => { const m = /^\|\s*([^|]+?)\s*\|/.exec(ln); return !(m && m[1] === noStr); });
        let changedMd = kept.length !== lines.length;
        let outMd = kept.join('\n');
        if (changedMd) {
          const idxPath2 = join(examDir, 'index.json');
          let nItems = null; try { const ij = JSON.parse(readFileSync(idxPath2, 'utf8')); nItems = Array.isArray(ij.items) ? ij.items.length : null; } catch { nItems = null; }
          if (nItems != null) outMd = outMd.replace(/题目：\d+ 道/, '题目：' + nItems + ' 道');
          writeFileSync(mdPath, outMd, 'utf8'); out.indexMdUpdated = true;
        }
      }
    } catch { /* 索引更新失败不影响删除 */ }
  }
  return out;
}

/* 服务端读取班级学情前调用：发现旧版非 学号_姓名 目录则修正并重建该次报告，后续请求直接复用。 *//* 服务端读取班级学情前调用：发现旧版非 学号_姓名 目录则修正并重建该次报告，后续请求直接复用。 */
function wbEnsureAnswerSheetsRepaired(rootDir, rec, cls, data) {
  try {
    if (!rec || !rec.dir || !existsSync(rec.dir)) return { changed: 0, rebuilt: false };
    const rep = wbRepairAnswerSheetDirs(rec.dir);
    if (!rep.changed) return { changed: 0, rebuilt: false };
    const rb = wbRebuildReportForDir(rootDir, rec.dir, rec, cls, data);
    try { console.log('[my-workbench] 答题卡目录已修复 ' + rep.changed + ' 人并重建报告：' + basename(rec.dir) + ' ' + (rb.ok ? 'ok' : ('失败 ' + (rb.reason || rb.out || '')))); } catch { /* 忽略 */ }
    return { changed: rep.changed, rebuilt: !!rb.ok, reason: rb.reason || '' };
  } catch { return { changed: 0, rebuilt: false }; }
}

const ANA_PROCS = new Map();   /* dir -> Set(pid)：用于「清除进度」中断 */

/* ── 说题课件结构：四段骨架 + 12 个必答页 ─────────────────────────── */

/** x^2 → x²、t^3 → t³：模型爱写 ^，PPT 里不好看 */

/** 把模型返回的文案整理成渲染器认得的 spec：保证封面、目录、分节页与 12 个必答页都在 */
/* 中考说题 AI：OCR → 模型写五段式说题稿 → 用 making-zhongkao-shuoti 模板/主题排 26 页 → 自检交付 */
function wbShuotiRefPrompt(part, ocr, facts, context, subject) {
  const subj = String(subject || '').trim() || '数学';
  const isMath = /数学|通用/.test(subj);
  const common = [
    '你是一位资深初中' + subj + '教研员，正在为“中考说题”制作一份“真题研究型”课件。风格参考安徽省中考数学真题研究专题：课标要求与高频考点 → 考情分析 → 真题深度解读 → 常考模型/题型总结 → 易错分析与备考建议 五大板块。',
    '本次学科：' + subj + '。不是只写标准答案，也不是泛泛的资料汇总：既要讲清这一道真题的思路、规范与多解，也要提炼模型/题型、变式、易错和备考策略。若原题只有一问（如语文阅读的一题、英语语法填空、数学测量应用题），不要硬套“第(1)(2)(3)问”，统一用“问题/条件/步骤/设问”等本学科自然表述。',
    '学科语言要贴合：语文用文本/文体/设问/答案要点/评分标准；英语用语篇/语境/语篇类型/关键词/句型/评分要点；物理化学用模型/公式/实验/证据；道法历史用材料/观点/史实/论证；数学用模型/辅助线/函数/推理。绝对不能把数学的仰角俯角、AE、函数等强套到语文、英语等其他学科。',
    '只输出合法 JSON（不要 Markdown 围栏、不要解释）。每个 page 必须自带 section/layout/key/title/kicker/note/tip；布局只允许 twocol / cards / errors / table / content / stem。本次不要使用 figure（渲染器只有数学图，不适合本次研究型课件），cover_fig 一律 null。',
    '版面字数硬限制（超了会溢出）：title≤20字；kicker≤24字；tip≤32字；note 用“建议 40 秒｜这页只讲：…”≤55字。',
    'twocol：left/right 各为 {"head":"≤12字","paras":["≤68字",最多2条],"bullets":["≤22字",2–3条]}；',
    'cards：cards 3 张，每张 {"t":"≤10字","d":"≤68字"}，可带 para≤55字；errors：cards 4 张，每张 {"t":"≤10字","d":"≤68字"}。',
    'table：head 3–4 列（每列≤8字），rows 3–4 行，每格≤16字，可带 para≤55字。',
    'content：para≤110字 + bullets 2–4 条（每条≤30字）。',
    'stem：渲染器自动展示本页上传的原题图片；cards 3 张（t≤10字，d≤45字），不要写大段 para。',
    '必须用纯文本符号（°、√、≈、⊥、△、x²、→ 或该学科常用符号），不要 LaTeX、不要 Markdown、不要星号加粗。',
    '【真实性底线】年份、题号、分值、地区、真题出处必须以原题截图或【已核实资料】为准；查不到就写“同类设问/近年趋势”，绝不编造；没有资料时不要写“近十年统计”的具体数字。',
    isMath ? '数学题必须逐字核对 OCR 中的条件、字母、坐标、符号、数据；有错字按数学常识修正，但拿不准的数值不能编；每一步推理/运算自己回代检验。' : '非数学题必须扣住文本/语料/材料中的原句、关键词或证据；不要编造原文、作者、出处、史实或数据；答案要给出可核对的答题要点。',
    '【本题核心模型/方法】必须由你从 OCR 题面中自行识别，不得照搬任何固定例题。先在心里写一句“本题只考什么模型/方法”，再逐页围绕它展开。',
  ];
  if (facts) common.push('【已核实真题资料（只可引用这里出现过的年份/题号/分值）】' + facts);
  if (part === 1) {
    const pages = [
      '1. section=立题 layout=twocol key=p1 title=课标要求与命题定位 kicker=先定位：这道题对应课标哪条要求、考什么能力 | 左：课标要求与核心素养（标“课标要求”，不要逐字编原文）；右：本题的命题定位（为什么值得讲）。用' + subj + '课标语言。',
      '2. section=立题 layout=cards key=p2 title=高频考点与关键能力 kicker=这个考点/题型在中考里处于什么位置 | 3 张卡：①核心知识/概念 ②关键能力/思维 ③常见考法/题型。每张 d 写“考什么+怎么考+课堂切口”，用' + subj + '术语。',
      '3. section=立题 layout=table key=p3 title=近年考情扫描 kicker=从真题档案看命题频率与载体变化 | 若【已核实资料】或原题截图有年份、题位、分值、情境，就逐条填进表格（head：年份·题位｜分值｜考查模型/题型｜情境载体，4 列，3–4 行）；没有资料就只列“同类设问”的通用观察，不得编年份。',
      '4. section=立题 layout=twocol key=p4 title=命题趋势：为什么这样考 kicker=从一道题看见一类题的考法 | 左：分值稳定与题型核心（结合 OCR/已核实资料，不编数字）；右：命题趋势（情境化、素养化、跨学科、综合化等，写成教学启示）。',
      '5. section=考情 layout=stem key=p5 title=真题呈现 kicker=原题图片自动显示在上方；请按 OCR 逐字核对题面、条件、设问与关键词 | cards 3 张：已知条件/材料（t=已知，d=≤45字）、所求/任务（t=任务，d=≤45字）、核心模型/方法（t=核心，d=≤45字）。',
      '6. section=考情 layout=table key=p6 title=信息解码：题目→条件→模型 kicker=把题面信息翻译成解题要素 | head：题面信息｜学科翻译｜解题作用｜方法/依据；rows 4 行，每格≤16字；对应本题的关键词、条件或证据。',
      '7. section=考情 layout=cards key=p7 title=命题意图与关键能力 kicker=命题人想考的不是死记硬背，而是素养 | 3 张卡：学科核心素养点、思维/推理能力、迁移应用或表达能力。用' + subj + '课标语言。',
      '8. section=解题 layout=twocol key=p8 title=核心模型与解题框架 kicker=把这道题提炼成一个可迁移的模型/框架 | 左：模型/结构识别（点明本题的核心模型、题型或文本结构）；右：解题路径/步骤（用' + subj + '术语给出可操作的框架）。',
      '9. section=解题 layout=content key=p9 title=思路一：关键第一步 kicker=从题面到突破口 | para：说明如何从已知出发、圈出关键词/条件、确定切入方法（≤110字）；bullets：3–4 条分步动作，指向本题核心模型。',
      '10. section=解题 layout=content key=p10 title=思路一：推理与求解 kicker=把关键步骤写完整 | para：按本题真实数据/文本，给出主要推理、计算或答案要点（≤110字）；bullets：3–4 条关键步骤、结论与检验（不编题外事实）。',
      '11. section=解题 layout=content key=p11 title=思路二：另一种方法 kicker=同一道题，换一个角度 | para：给出另一条可行解法、答题路径或解读角度（≤110字），并说明它与思路一的区别；bullets：3–4 条关键步骤/依据/结论。',
    ];
    common.push('【本段任务】输出顶层字段 title、subtitle、meta、structure、cover_fig(null)、section_notes(立题/考情/解题/变式/收束 各≤18字)、closing{subtitle}、note，以及这 11 页 pages（key 依次 p1…p11）：');
    common.push(...pages);
    common.push('meta 示例："九年级 · ' + subj + ' · 真题研究型说题"（可据 OCR 调整）；title 用本题的主题名，不要空话。输出必须是合法 JSON。');
    common.push('【题面转写（OCR，可能有错字；先在心里逐字复述题面，再作答）】' + ocr.slice(0, 3200));
  } else {
    const pages = [
      '12. section=解题 layout=twocol key=p12 title=一题多解对比：方法A vs 方法B kicker=同一道题，两条路径，比思路与普适性 | 左：方法A（适用条件、优点、注意点）；右：方法B（适用条件、优点、注意点）。方法必须来自本题，不要写空泛套话。',
      '13. section=解题 layout=table key=p13 title=规范解答与评分要点 kicker=要拿满分，步骤与依据都要写 | head：步骤｜依据｜规范表达｜关键得分点；rows 3–4 行，按' + subj + '的答题规范写，覆盖关键步骤、答案、术语/单位/格式。',
      '14. section=解题 layout=errors key=p14 title=解题易错警示 kicker=会做但丢分，往往错在这四处 | 4 张卡：紧扣' + subj + '本题的典型错误（审题、概念、方法、表达），每张 d 写错因+对策。',
      '15. section=变式 layout=cards key=p15 title=条件变式：换条件、换设问 kicker=换一个条件或设问，模型还成立吗 | 3 张卡：变式1换材料/数据/条件；变式2换设问/任务；变式3换难度或综合方式。每题写出新条件、思路与答案要点，数字/文本必须自洽。',
      '16. section=变式 layout=cards key=p16 title=情境变式：从本题到新情境 kicker=同一个模型/题型，换一个真实背景 | 3 张卡：结合' + subj + '的常见真实情境、跨学科或本地文化素材，写清“变什么、不变什么、对应思路”。',
      '17. section=变式 layout=twocol key=p17 title=变式深读：答案与思路对照 kicker=变式的答案不是重点，思路迁移才是 | 左：给出前面变式1/2的答案要点与关键步骤；右：回看本题，指出“变与不变”的核心模型/方法。',
      '18. section=变式 layout=cards key=p18 title=常考模型/题型家族：四个母题 kicker=把一道题升格为一类题 | 4 张卡：列出' + subj + '中与本题同源的四类题型/模型/文体，每张写“识别标志+关键方法/答题路径”。',
      '19. section=收束 layout=errors key=p19 title=易错点剖析与教学对策 kicker=学生的错，既有知识缺漏也有表达/审题问题 | 4 张卡：概念/知识混淆、审题/读图、方法缺失、表达/规范问题；每张写问题+你的教学对策。',
      '20. section=收束 layout=cards key=p20 title=分层作业：基础·提升·挑战 kicker=一节课的收尾，是三层次作业 | 3 张卡：基础题（同模型同设问）、提升题（改条件/改问法）、挑战题（真实情境或跨学科）；每题写出题目要求、答案要点或评分点。',
      '21. section=收束 layout=twocol key=p21 title=板书设计与课堂小结 kicker=把方法留在黑板上，把模型带出课堂 | 左：板书三栏（识模型/题型—定方法—规范表达）；右：课堂小结三句话，回到本题的核心模型/方法与素养。',
      '22. section=收束 layout=cards key=p22 title=备考策略：提分行动清单 kicker=下一阶段怎么练、怎么查、怎么提分 | 3 张卡：回扣本学科本周可做的三件事（审题/模型/规范/变式训练），写具体可执行动作与检查方式。',
    ];
    common.push('【上段已定稿的主线与标题（保持术语一致，仅输出本段；学科仍为' + subj + '）】' + String(context || '').slice(0, 1800));
    common.push('【本段任务】只输出 {"pages":[...]}，共 11 页，key 依次 p12…p22。');
    common.push(...pages);
    common.push('【题面转写（OCR，供核对；不要重抄整段）】' + ocr.slice(0, 1600));
  }
  return common.join('\n');
}

function wbShuotiExtractJson(text) {
  let t = String(text || '').trim().replace(/^\uFEFF/, '');
  const fence = String.fromCharCode(96).repeat(3);
  if (t.startsWith(fence)) t = t.slice(fence.length).replace(/^[a-zA-Z0-9_-]*\s*/, '');
  if (t.endsWith(fence)) t = t.slice(0, -fence.length).trim();
  const tries = [t];
  const a = t.indexOf('{'); const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) tries.push(t.slice(a, b + 1));
  for (const x of tries) { try { const o = JSON.parse(x); if (o && typeof o === 'object') return o; } catch { /* 试下一个 */ } }
  return null;
}

async function wbShuotiAskModel(ctx, dshRoute, ai, prompt, maxTokens) {
  let lastReason = '';
  if (dshRoute) {
    let eff = dshRoute;
    try {
      if (!eff.reasoningEffort && typeof eff.llm.resolveModelInfo === 'function') {
        const info = await eff.llm.resolveModelInfo(eff.provider, eff.model);
        const efforts = info && info.reasoning && Array.isArray(info.reasoning.efforts) ? info.reasoning.efforts.map((x) => x && x.id) : [];
        if (efforts.indexOf('low') >= 0) eff = Object.assign({}, eff, { reasoningEffort: 'low' });
      }
    } catch { /* 不支持就不设置 */ }
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      /* 重试时调低输出预算，降低长响应在模型通道里 TRANSPORT 断流的概率。 */
      const budget = attempt === 1 ? maxTokens : Math.min(maxTokens, 5000);
      const sr = await wbStreamVariantText(ctx, eff, prompt, 180000, budget);
      if (sr && sr.ok) return sr;
      lastReason = String((sr && sr.reason) || '模型调用失败');
      if (attempt < 3) await new Promise((r) => setTimeout(r, 1200 * attempt));
    }
  }
  if (ai && ai.key) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 180000);
        let j = null;
        try {
          const r = await fetch((ai.baseUrl || 'https://api.deepseek.com') + '/chat/completions', {
            method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ai.key }, signal: ac.signal,
            body: JSON.stringify({ model: ai.model || 'deepseek-chat', temperature: 0.3, max_tokens: maxTokens, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt }] }),
          });
          j = await r.json();
          if (!r.ok) { lastReason = 'API HTTP ' + r.status + '：' + JSON.stringify(j).slice(0, 160); }
          else { const tx = String((j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || ''); if (tx.trim()) return { ok: true, text: tx }; lastReason = 'API 返回空内容'; }
        } finally { clearTimeout(tm); }
      } catch (e) { lastReason = 'API 调用失败：' + String((e && e.message) || e).slice(0, 140); }
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1200));
    }
  }
  return { ok: false, reason: lastReason || '没有可用的模型' };
}

function wbShuotiCompactPrompt(part, ocr, context, subject) {
  const subj = String(subject || '通用').trim() || '通用';
  const list1 = ['p1｜立题｜课标要求与命题定位', 'p2｜立题｜高频考点与关键能力', 'p3｜立题｜近年考情与常见考法', 'p4｜立题｜命题趋势与教学启示', 'p5｜考情｜真题呈现与题干信息', 'p6｜考情｜题目信息解码', 'p7｜考情｜命题意图与关键能力', 'p8｜解题｜核心模型与解题框架', 'p9｜解题｜思路一：关键第一步', 'p10｜解题｜思路一：推理与规范表达', 'p11｜解题｜思路二：另一种思路'];
  const list2 = ['p12｜解题｜两种解法对比', 'p13｜解题｜规范解答与评分要点', 'p14｜解题｜解题易错警示', 'p15｜变式｜条件变式', 'p16｜变式｜情境变式', 'p17｜变式｜变式答案与思路对照', 'p18｜变式｜同类型题型家族', 'p19｜收束｜易错点剖析与教学对策', 'p20｜收束｜分层作业', 'p21｜收束｜板书设计与课堂小结', 'p22｜收束｜备考与提分行动'];
  const lines = [];
  lines.push('你是初中' + subj + '教研员。请根据OCR题面写一份中考真题研究型说题课件稿，本次只写' + (part === 1 ? '第1段（11页）' : '第2段（11页）') + '，只输出合法JSON。');
  lines.push('不要编造年份、题号、分值、出处；紧扣题面，用' + subj + '学科语言；不是只给答案，要讲思路、依据、易错和变式。');
  if (part === 1) {
    lines.push('顶层字段：title、subtitle、meta、structure、cover_fig:null、section_notes{立题,考情,解题,变式,收束}、closing{subtitle}、note、pages(11项)。');
    lines.push('每页只可用字段：section, layout:"content", key, title, kicker, para(≤90字), bullets(3条,每条≤26字), tip(≤32字), note(≤50字)。不要用 figure，也不要使用表格布局。');
    lines.push('页序：' + list1.join('；'));
    lines.push('【OCR题面】' + ocr.slice(0, 1800));
  } else {
    lines.push('只输出 {"pages":[...11项]}。每页字段同前：section, layout:"content", key, title, kicker, para(≤90字), bullets(3条,每条≤26字), tip, note。');
    lines.push('页序：' + list2.join('；'));
    lines.push('【上段已定稿主线（保持术语一致）】' + String(context || '').slice(0, 1600));
    lines.push('【OCR题面摘录】' + ocr.slice(0, 900));
  }
  return lines.join('\n');
}
function wbShuotiFallbackSpec(subject, ocr) {
  const subj = String(subject || '通用').trim() || '通用';
  const packs = {
    '语文': ['文本细读', '关键词句与情感主旨', '规范分点作答', '原文依据'], '数学': ['条件与设问', '模型与推理', '规范步骤', '回代检验'], '英语': ['语篇语境', '关键词与句型', '语法与拼写', '答题要点'],
    '物理': ['物理模型', '公式与实验', '证据与单位', '规范表达'], '化学': ['化学式与方程式', '实验现象', '条件与结论', '规范表达'], '生物': ['结构与功能', '实验证据', '生命观念', '规范表述'],
    '历史': ['史料证据', '时空背景', '史实与观点', '论证逻辑'], '地理': ['图文信息', '区域要素', '成因与影响', '规范表达'], '道德与法治': ['材料观点', '设问指向', '知识点与论证', '价值导向'],
  };
  const k = packs[subj] || ['题目情境', '关键信息', '学科依据', '规范表达'];
  const ex = String(ocr || '').replace(/\s+/g, ' ').trim().slice(0, 64);
  const defs = [
    ['立题', 'p1', '课标要求与命题定位', '结合' + subj + '课标要求，定位本题所考查的核心素养、关键能力与命题价值。', ['说清本题考查的核心素养', '明确本题的命题定位', '确定本课的学习目标']],
    ['立题', 'p2', '高频考点与关键能力', '从本题提炼高频考点与关键能力，建立“考什么、怎么考、怎样教”的联系。', ['核心考点：' + k[0], '关键能力：' + k[1], '常见考法：' + k[2]]],
    ['立题', 'p3', '近年考情与常见考法', '基础版不编造年份、分值和出处；请用本地真题资料核对，再补充考情数据。', ['核对本地真题的年份与分值', '关注题型、情境与设问方式', '同类题按考查要点归类']],
    ['立题', 'p4', '命题趋势与教学启示', '从一道真题看一类题：情境更真实、设问更综合、表达更重依据与规范。', ['从解题走向解决问题', '注重' + k[1], '把步骤与依据说清楚']],
    ['考情', 'p5', '真题呈现', '原题图片自动展示在上方，请逐字核对题干、条件与设问。', ['先读题面，圈画关键信息', '再明确任务与限制条件', '最后提炼考查核心']],
    ['考情', 'p6', '题目信息解码', ex ? ('题面摘录：' + ex) : '请结合原题图片逐句审题，圈画关键词、限制条件与设问任务。', ['区分已知信息与作答任务', '圈出关键词与限制条件', '把信息对应到' + k[2]]],
    ['考情', 'p7', '命题意图与关键能力', '本题不只考记忆，还考查在真实情境中提取信息、分析判断与规范表达的能力。', ['信息获取与整合', '分析与论证', '规范表达与检查']],
    ['解题', 'p8', '核心模型与解题框架', '把本题提炼为“审题定位 → 找依据 → 组织答案 → 检查修正”的可迁移框架。', ['先审清题问与限制', '再回到' + subj + '知识依据', '最后按规范组织答案']],
    ['解题', 'p9', '思路一：关键第一步', '从题面关键词和设问任务出发，先确定切入点，再调取相应知识或方法。', ['圈出题眼与约束条件', '判断题型和作答方向', '写出关键步骤或要点']],
    ['解题', 'p10', '思路一：推理与规范表达', '结合原题信息逐步展开，确保每一步有依据、表达完整、术语和格式规范。', ['按分值分点作答', '写清依据或推理过程', '回看题目检查遗漏']],
    ['解题', 'p11', '思路二：另一种解答路径', '换一个角度理解题目，或从另一种表达方式入手，比较不同路径的适用条件。', ['尝试从另一关键词切入', '比较两种思路的步骤', '说明各自适用情境']],
    ['解题', 'p12', '两种解法对比', '两种路径都回到同一核心知识，但切入角度、表达顺序或证据组织不同。', ['比较切入点与依据', '比较步骤与表达难度', '选择更稳妥的规范路径']],
    ['解题', 'p13', '规范解答与评分要点', '按' + subj + '答题规范组织答案：要点完整、层次清楚、术语准确，写出关键依据。', ['分点编号，先主后次', '关键术语与依据不可少', '书写工整，检查分值']],
    ['解题', 'p14', '解题易错警示', '常见失分不一定不会做，而是审题不清、依据不足、表达不全或格式不规范。', ['漏看限制词或设问角度', '只写结论不写依据', '术语不规范、要点不全']],
    ['变式', 'p15', '条件变式：换条件、换设问', '改变一个条件或设问方式，模型还成立吗？先写清新条件，再给出思路。', ['换材料、数据或情境条件', '换设问角度与任务', '说明“变什么、不变什么”']],
    ['变式', 'p16', '情境变式：从本题到新情境', '把同一个核心知识放入新的真实情境，保持考查要点不变，调整材料与设问。', ['换真实生活或跨学科情境', '保留核心知识与方法', '按新情境重新组织答案']],
    ['变式', 'p17', '变式答案与思路对照', '回看本题与变式，比较条件、设问和依据的变化，只迁移方法，不照搬答案。', ['变式先列思路再作答', '对照原题说清变与不变', '用依据检验结论']],
    ['变式', 'p18', '同类型题型家族', '把一道题归入一类题：识别标志是题面信号，关键方法是共同的思维路径。', ['识别同类题的题干标志', '用同一方法解决不同载体', '整理同源题的答题要点']],
    ['收束', 'p19', '易错剖析与教学对策', '从知识混淆、审题偏差、方法缺失、表达不规范四方面做错因分析。', ['归因后给出具体对策', '用变式对比纠正混淆', '把检查方法写进习惯']],
    ['收束', 'p20', '分层作业：基础·提升·挑战', '作业分层：基础题练规范，提升题练迁移，挑战题练真实情境中的综合表达。', ['基础：同模型同设问', '提升：改条件或改提问', '挑战：新情境跨学科']],
    ['收束', 'p21', '板书设计与课堂小结', '板书用“题眼—依据—步骤—检查”四栏呈现，课堂小结回到核心知识。', ['题眼：圈出关键词', '依据：回到' + subj + '知识', '步骤：规范作答再检查']],
    ['收束', 'p22', '备考与提分行动', '下一阶段的复习要落实到每天可检查的动作：审题、依据、规范和变式。', ['每天练一题并说依据', '错题写清错因与对策', '用变式检验是否真会']],
  ];
  const pages = defs.map(([sec, key, title, para, bullets]) => {
    const pg = { section: sec, layout: key === 'p5' ? 'stem' : 'content', key: key, title: title, kicker: subj + ' · 中考真题研究', para: para, bullets: bullets, tip: '观察→依据→表达', note: '建议 40 秒｜本页只讲：' + title };
    if (key === 'p5') pg.cards = [{ t: '已知', d: '见上方原题图片' }, { t: '任务', d: '依据原题设问完整作答' }, { t: '核心', d: k[0] + '与' + k[1] }];
    return pg;
  });
  return { subject: subj, title: (subj === '通用' ? '中考真题研究型说题' : '中考' + subj + '真题研究型说题'), subtitle: '本地基础版：请结合原题核对后使用', meta: '九年级 · ' + subj + ' · 基础版', structure: '真题研读 → 规范作答 → 方法提炼 → 变式迁移', cover_fig: null, section_notes: { 立题: '课标与考点', 考情: '考情分析', 解题: '真题深度解读', 变式: '常考模型与变式', 收束: '易错与备考' }, closing: { subtitle: '以上为本地基础版说题框架，可稍后重试生成 AI 完整版。' }, note: '本地基础版：模型暂不可用时自动生成，请教师结合原题核对与补充。', pages: pages };
}

function wbDetectShuotiSubject(text, fileName, chosen) {
  const c0 = String(chosen || '').trim();
  if (c0 && c0 !== 'auto' && c0 !== '自动识别') return c0;
  const t = String(text || '') + ' ' + String(fileName || '');
  const rules = [
    ['英语', /(英语|English|完形填空|语法填空|书面表达|单词拼写|听力选择|passage|blank|grammar|vocabulary)/i],
    ['语文', /(语文|文言文|古诗词|诗歌鉴赏|现代文阅读|名著阅读|作文题|病句|默写|综合性学习)/],
    ['数学', /(数学|锐角三角函数|函数|方程|不等式|三角形|几何|勾股|抛物线|概率|统计|相似)/],
    ['物理', /(物理|电路|电流|电阻|压强|浮力|杠杆|折射|反射|光路|功率|机械效率|加速度|物态变化)/],
    ['化学', /(化学|溶液|溶质|化学式|化学方程式|酸碱盐|氧气|二氧化碳|实验操作|元素周期表)/],
    ['道德与法治', /(道德与法治|道法|政治|宪法|法治|权利与义务|国情|时政|社会主义核心价值观)/],
    ['历史', /(历史|朝代|史料|史实|战争|改革|文明|条约|近代化|抗日战争)/],
    ['地理', /(地理|经纬网|等高线|气候|地形|人口分布|区域地理|农业|工业|交通)/],
    ['生物', /(生物|细胞|基因|遗传|生态系统|光合作用|呼吸作用|人体|植物|动物)/],
  ];
  const sc = [];
  for (const [subj, re] of rules) { const m = t.match(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g')); sc.push([subj, m ? m.length : 0]); }
  const ew = (t.match(/[A-Za-z]{4,}/g) || []).length;
  if (ew >= 3) sc.push(['英语', 2]);
  // 分数相同且没有命中时保留「通用」，不强行套数学
  sc.sort((a, b) => b[1] - a[1]);
  return sc[0][1] > 0 ? sc[0][0] : '通用';
}
async function shuotiAiGenerate(rootDir, src, manualText, ctx, subjectChosen) {
  const steps = [
    { key: 'ocr', label: '① OCR 转写题面', status: 'wait', detail: '' },
    { key: 'write', label: '② 模型写说题稿', status: 'wait', detail: '' },
    { key: 'deck', label: '③ 按模板生成课件', status: 'wait', detail: '' },
    { key: 'check', label: '④ 自检交付', status: 'wait', detail: '' },
  ];
  const secOf = (t0) => Math.max(1, Math.round((Date.now() - t0) / 1000));
  const BT = String.fromCharCode(96);
  const NL = String.fromCharCode(10);
  if (!src || !existsSync(src)) return { ok: false, reason: '没收到文件', steps };
  const { data } = readData(rootDir);
  const ai = (data.settings && data.settings.ai) || {};
  /* 新用户不需要再单独填 API Key：优先直接使用 DSH 当前选用的对话模型（和英语变式题同一条 DSH 模型通道）；只有 DSH 路由不可用时才回退到旧的手填 API Key。 */
  const dshRoute = wbVariantDirectRoute(ctx);
  if (!dshRoute && !ai.key) return { ok: false, reason: '当前 DSH 没有可用的对话模型，请先在 DSH 里选好模型（不需要填写 AI Key）', steps };
  const work = join(rootDir, 'teaching', 'my-workbench', 'shuoti', 'ai-' + Date.now());
  mkdirSync(work, { recursive: true });
  const manual = String(manualText || '').trim();
  const usedManual = manual.length > 20;
  const subject0 = wbDetectShuotiSubject(manualText || '', basename(src || ''), subjectChosen);
  let ocr = usedManual ? manual : '';
  if (!usedManual) try {
    const o0 = ocrImage(src, work);
    ocr = typeof o0 === 'string' ? o0 : (o0 && (o0.text || o0.raw || (Array.isArray(o0.lines) ? o0.lines.join(NL) : ''))) || '';
    ocr = String(ocr);
  } catch { ocr = ''; }
  steps[0].status = ocr ? 'done' : 'fail';
  steps[0].detail = ocr ? ((usedManual ? '用老师核定题面 ' : '识别 ') + ocr.replace(/\s+/g, '').length + ' 字 · 学科：' + subject0) : '没识别出文字';
  if (!ocr) return { ok: false, reason: 'OCR 没识别出题面文字', steps, ocr };

  let spec = null;
  let usedFallback = false;
  let modelFailure = '';
  const tModel0 = Date.now();
  try {
    let facts = '';
    try {
      const fp = join(rootDir, 'teaching', 'my-workbench', 'exam-facts.md');
      if (existsSync(fp)) facts = readFileSync(fp, 'utf8').slice(0, 4200);
    } catch { /* 忽略 */ }
    const askP = async (part, context) => wbShuotiAskModel(ctx, dshRoute, ai, wbShuotiRefPrompt(part, ocr, facts, context, subject0), 8000);
    let s1 = await askP(1, '');
    let compact = false;
    if (!s1.ok) {
      const c1 = await wbShuotiAskModel(ctx, dshRoute, ai, wbShuotiCompactPrompt(1, ocr, '', subject0), 5000);
      if (c1.ok) { s1 = c1; compact = true; }
    }
    if (!s1.ok) throw new Error('第1段模型调用失败（已重试3次）：' + String(s1.reason || '').slice(0, 180));
    const o1 = wbShuotiExtractJson(s1.text);
    if (!o1 || !Array.isArray(o1.pages) || o1.pages.length < 8) throw new Error('第1段返回解析失败或页数不足（' + (o1 && o1.pages ? o1.pages.length : 0) + '）');
    const ctx1 = JSON.stringify({ title: o1.title || '', structure: o1.structure || '', pages: (o1.pages || []).map((p) => ({ key: p.key, title: p.title })) }).slice(0, 1800);
    let s2 = await askP(2, ctx1);
    if (!s2.ok) {
      const c2 = await wbShuotiAskModel(ctx, dshRoute, ai, wbShuotiCompactPrompt(2, ocr, ctx1, subject0), 5000);
      if (c2.ok) { s2 = c2; compact = true; }
    }
    if (!s2.ok) throw new Error('第2段模型调用失败（已重试3次）：' + String(s2.reason || '').slice(0, 160));
    const o2 = wbShuotiExtractJson(s2.text);
    if (!o2 || !Array.isArray(o2.pages) || o2.pages.length < 7) throw new Error('第2段返回解析失败或页数不足（' + (o2 && o2.pages ? o2.pages.length : 0) + '）');
    const allPages = [].concat(o1.pages || [], o2.pages || []).filter((x) => x && typeof x === 'object' && String(x.title || '').trim()).slice(0, 22);
    if (allPages.length < 18) throw new Error('两段合计仅 ' + allPages.length + ' 页，少于 18 页');
    spec = {
      subject: subject0,
      title: String(o1.title || '中考 · 真题研究型说题'),
      subtitle: String(o1.subtitle || ''),
      meta: String(o1.meta || ''),
      structure: String(o1.structure || ''),
      cover_fig: null,
      section_notes: o1.section_notes || {},
      closing: o1.closing || {},
      note: String(o1.note || ''),
      pages: allPages,
    };
    steps[1].status = 'done';
    steps[1].detail = '说题稿 ' + allPages.length + ' 页（' + (compact ? '精简提示重试成功' : '分两段生成') + '，' + secOf(tModel0) + 's）' + (spec.structure ? '｜主线：' + spec.structure.slice(0, 22) : '');
  } catch (e) {
    usedFallback = true;
    modelFailure = String((e && e.message) || e).slice(0, 200);
    spec = wbShuotiFallbackSpec(subject0, ocr);
    steps[1].status = 'done';
    steps[1].detail = '模型暂不可用，已用本地学科框架生成基础版（22页，可稍后重试完整AI版）：' + modelFailure.slice(0, 110);
  }

  try {
    const sj = join(work, 'slides.json');
    writeFileSync(sj, JSON.stringify(spec), 'utf8');
    const skillDir = join(rootDir, '.agents', 'skills', 'making-zhongkao-shuoti', 'scripts');
    const sc = runPy([join(skillDir, 'scaffold.py'), work, '--sample'], work);
    if (!sc.ok) { steps[2].status = 'fail'; steps[2].detail = String(sc.out || '模板脚手架失败').slice(0, 160); return { ok: false, reason: '模板准备失败', steps, ocr }; }
    const out = join(work, 'deck.pptx');
    const tDeck0 = Date.now();
    const rp = runPy([join(WB_PLUGIN_DIR, 'shuoti_ai_deck.py'), work, sj, src, out], work);
    if (!rp.ok || !existsSync(out)) { steps[2].status = 'fail'; steps[2].detail = String(rp.out || '').slice(0, 180); return { ok: false, reason: '出片失败', steps, ocr, work }; }
    const ptxt = String(rp.out || '');
    const pm = /OK\s+(\d+)/.exec(ptxt);
    const nPages = pm ? Number(pm[1]) : 0;
    const ovm = /OVERFLOW\s+(\d+)/.exec(ptxt);
    const ovN = ovm ? Number(ovm[1]) : 0;
    steps[2].status = 'done';
    steps[2].detail = '页数 ' + nPages + '（' + secOf(tDeck0) + 's）' + (nPages >= 22 && nPages <= 28 ? '' : '（超出 22–28，建议调整）');
    const dDir = join(rootDir, 'teaching', 'my-workbench', 'deliverables');
    mkdirSync(dDir, { recursive: true });
    const target = join(dDir, '说题-' + basename(src).replace(/\.(png|jpe?g|webp|bmp)$/i, '') + '.pptx');
    copyFileSync(out, target);
    steps[3].status = 'done';
    steps[3].detail = basename(target) + '｜' + nPages + ' 页 · ' + (ovN ? ('溢出自检提示 ' + ovN + ' 处') : '溢出自检通过') + ' · 含讲稿备注与配图';
    return { ok: true, subject: subject0, path: target, name: basename(target), steps, ocr: ocr.slice(0, 1500), pages: nPages, overflow: ovN, fallback: usedFallback, fallbackReason: usedFallback ? modelFailure : '' };
  } catch (e) {
    steps[2].status = 'fail'; steps[2].detail = String((e && e.message) || e).slice(0, 160);
    return { ok: false, reason: '出片异常', steps, ocr, work };
  }
}

const FOURRATE_PY_FIXED = String(FOURRATE_PY).replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
const FOURRATE_PDF_PY_FIXED = String(FOURRATE_PDF_PY).replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');

/* ================= 上传成绩包：多班同步 / 四率表教师映射（compare/sync 与 autoImportFourRate 共用） ================= */
function wbSameSubject(a, b) {
  const x = wbNormSubject(a || ''), y = wbNormSubject(b || '');
  if (!x || !y) return false;
  if (x === y) return true;
  const grp = (v) => (v === '政治' || v === '道德与法治' ? '政治' : v);
  return grp(x) === grp(y);
}
function wbClassCanon(raw) { const c = wbCanonicalClassName(raw); return c || String(raw || '').trim(); }
function wbExamNameKey(s) {
  return String(s || '').normalize('NFKC').replace(/\s+/g, '')
    .replace(/^20\d{2}[.\-年]?\d{1,2}[.\-月]?\d{1,2}日?/, '')
    .replace(/原始分报告|成绩报告|考试$/g, '').replace(/^[（(].*?[)）]/g, '').trim();
}
function wbExamNamesMatch(a, b) {
  const x = String(a || '').trim(), y = String(b || '').trim();
  if (!x || !y) return false;
  if (x === y) return true;
  const kx = wbExamNameKey(x), ky = wbExamNameKey(y);
  if (!kx || !ky) return false;
  return kx === ky || kx.indexOf(ky) >= 0 || ky.indexOf(kx) >= 0;
}
function wbExamDateFromName(name) {
  const m = /^(20\d{2})(\d{1,2})(\d{1,2})/.exec(String(name || '').replace(/[.\-年]/g, '').trim());
  if (!m) return '';
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
  return y + '-' + pad(mo) + '-' + pad(d);
}
function wbGradeLabelFromName(name) {
  const m = /(初[一二三]|[一二三四五六七八九]年级|[1-9]年级|高[一二三])/.exec(String(name || ''));
  return m ? m[1] : '';
}
function wbSubjectFromText(text) {
  const t = String(text || '');
  for (const s of ['道德与法治', '语文', '数学', '英语', '物理', '化学', '生物', '政治', '历史', '地理', '科学', '信息技术', '体育', '音乐', '美术']) {
    if (t.indexOf(s) >= 0) return wbNormSubject(s);
  }
  if (/道法/.test(t)) return wbNormSubject('政治');
  return '';
}
function wbParseExamNameFromFile(fp) {
  const b = basename(String(fp || '')).replace(/\.(xlsx?|xlsm)$/i, '').replace(/\s*[（(]\d+[)）]\s*$/, '');
  const parts = b.split('-').map((x) => x.trim()).filter(Boolean);
  if (parts.length >= 3 && parts[0] !== '') {
    const last = parts[parts.length - 1];
    if (/^原始分报告/.test(last)) return parts[parts.length - 2] || '';
    return last;
  }
  return b;
}
/* 从四率表文件更新教师映射：subject+class 维度持久化；不要求班级已在 data.classes。 */
function wbApplyFourRateRows(data, rows, fallbackSubject) {
  if (!data) return { applied: 0, classes: 0, subjects: [] };
  data.settings = data.settings || {};
  if (!data.settings.teacherByClass || typeof data.settings.teacherByClass !== 'object' || Array.isArray(data.settings.teacherByClass)) data.settings.teacherByClass = {};
  if (!data.settings.teacherBySubject || typeof data.settings.teacherBySubject !== 'object' || Array.isArray(data.settings.teacherBySubject)) data.settings.teacherBySubject = {};
  const fallback = wbNormSubject(fallbackSubject || '');
  let applied = 0; const classes = new Set(); const subjects = new Set();
  for (const r0 of (Array.isArray(rows) ? rows : [])) {
    const rawCls = String((r0 && r0.className) || '').trim();
    const teacher = String((r0 && r0.teacher) || '').trim();
    const subj = wbNormSubject((r0 && r0.subject) || fallback || '');
    if (!rawCls || !teacher || !subj || subj === '总分' || /全校|合计/.test(rawCls)) continue;
    if (teacher === '-' || teacher === '—') continue;
    const cls = (data.classes || []).find((c) => sameClass(c.name, rawCls) || c.name === rawCls) || null;
    const canon = cls ? cls.name : wbClassCanon(rawCls);
    if (!data.settings.teacherBySubject[subj] || typeof data.settings.teacherBySubject[subj] !== 'object') data.settings.teacherBySubject[subj] = {};
    data.settings.teacherBySubject[subj][canon] = teacher;
    data.settings.teacherByClass[canon] = teacher;
    data.settings.teacherByClass[rawCls] = teacher;
    if (cls) cls.teacher = teacher;
    for (const ex of (data.exams || [])) {
      if (!ex || !wbSameSubject(ex.subject || '数学', subj)) continue;
      if (sameClass(ex.className || '', rawCls) || sameClass(ex.className || '', canon) || ex.className === canon || ex.className === rawCls) ex.teacher = teacher;
    }
    applied += 1; classes.add(subj + '|' + canon); subjects.add(subj);
  }
  return { applied, classes: classes.size, subjects: Array.from(subjects) };
}
function wbTeacherForClass(data, subject, rawClass) {
  const subj = wbNormSubject(subject || ''); const raw = String(rawClass || '').trim();
  if (!raw) return '';
  const bySub = (((data || {}).settings || {}).teacherBySubject || {})[subj] || {};
  for (const k of Object.keys(bySub)) { if (sameClass(k, raw) || k === raw || wbClassCanon(k) === wbClassCanon(raw)) return String(bySub[k] || ''); }
  const byCls = (((data || {}).settings || {}).teacherByClass || {});
  for (const k of Object.keys(byCls)) { if (sameClass(k, raw) || k === raw || wbClassCanon(k) === wbClassCanon(raw)) return String(byCls[k] || ''); }
  const cls = ((data || {}).classes || []).find((c) => sameClass(c.name, raw) || c.name === raw);
  return cls ? String(cls.teacher || '') : '';
}
function wbTeacherStats(data) {
  const bySub = (((data || {}).settings || {}).teacherBySubject || {});
  const keys = new Set(); const subjs = new Set();
  for (const subj of Object.keys(bySub)) { const m = bySub[subj] || {}; for (const k of Object.keys(m)) { if (String(m[k] || '').trim()) { keys.add(subj + '|' + wbClassCanon(k)); subjs.add(subj); } } }
  const flat = (((data || {}).settings || {}).teacherByClass || {});
  for (const k of Object.keys(flat)) { if (String(flat[k] || '').trim()) keys.add('*|' + wbClassCanon(k)); }
  const clsWith = ((data || {}).classes || []).filter((c) => String(c.teacher || '').trim()).length;
  return { withTeacher: keys.size || clsWith, classes: keys.size, teachers: keys.size, subjects: Array.from(subjs), classTeachers: clsWith };
}
/* 让 normalize 保留教师映射，避免保存后丢失。 */
function wbPreserveTeacherMaps(raw, d) {
  try {
    const src = (raw && raw.settings) || {};
    if (src.teacherByClass && typeof src.teacherByClass === 'object' && !Array.isArray(src.teacherByClass)) {
      const m = {}; for (const k of Object.keys(src.teacherByClass)) { const v = String(src.teacherByClass[k] || '').trim(); if (k && v) m[String(k)] = v; }
      d.settings.teacherByClass = m;
    }
    if (src.teacherBySubject && typeof src.teacherBySubject === 'object' && !Array.isArray(src.teacherBySubject)) {
      const m = {};
      for (const s0 of Object.keys(src.teacherBySubject)) { const v0 = src.teacherBySubject[s0]; if (!v0 || typeof v0 !== 'object' || Array.isArray(v0)) continue; const mm = {}; for (const k of Object.keys(v0)) { const v = String(v0[k] || '').trim(); if (k && v) mm[String(k)] = v; } if (Object.keys(mm).length) m[wbNormSubject(s0) || s0] = mm; }
      d.settings.teacherBySubject = m;
    }
  } catch { /* 忽略 */ }
}
/* 扫描上传的成绩包（解压目录：含「学校报表」或「班级报表」），按最近修改/上传优先。 */
function wbFindGradePackages(rootDir) {
  const out = []; const seen = new Set();
  const visit = (dir0, depth) => {
    if (depth > 6) return;
    let real = dir0; try { real = realpathSync(dir0); } catch { real = dir0; }
    if (seen.has(real)) return; seen.add(real);
    let ents = []; try { ents = readdirSync(dir0, { withFileTypes: true }); } catch { return; }
    const hasSchool = ents.some((e) => e.isDirectory() && e.name === '学校报表');
    const hasClass = ents.some((e) => e.isDirectory() && e.name === '班级报表');
    if (hasSchool || hasClass) { let mt = 0; try { mt = statSync(dir0).mtimeMs; } catch { /* 忽略 */ } out.push({ dir: dir0, name: basename(dir0), mtime: mt }); return; }
    for (const e of ents) { if (!e.isDirectory()) continue; if (['node_modules', '.git', '__pycache__', 'tmp', 'pylibs'].indexOf(e.name) >= 0) continue; visit(join(dir0, e.name), depth + 1); }
  };
  for (const base of [join(rootDir, 'teaching', 'my-workbench', 'uploads'), join(rootDir, 'teaching', 'my-workbench', 'analysis')]) { try { visit(base, 0); } catch { /* 忽略 */ } }
  out.sort((a, b) => (b.mtime - a.mtime) || String(b.name).localeCompare(String(a.name)));
  return out;
}
function wbListFourRateFiles(pkgDir) {
  const out = [];
  const walk = (d0, depth) => {
    if (depth > 8) return;
    let ents = []; try { ents = readdirSync(d0, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const full = join(d0, e.name);
      if (e.isDirectory()) { walk(full, depth + 1); continue; }
      if (!e.isFile()) continue;
      if (!/四率|一分四率/i.test(e.name)) continue;
      if (!/\.(xlsx|xls|pdf)$/i.test(e.name)) continue;
      out.push(full);
    }
  };
  walk(pkgDir, 0);
  out.sort((a, b) => Number(b.indexOf('学校报表') >= 0) - Number(a.indexOf('学校报表') >= 0));
  return out;
}
/* 从上传包里找某学科的全年级成绩：优先 学校报表/<学科>/小题得分表；否则按 班级报表/<班>/<学科>/小题得分表 汇总。 */
function wbPackageSubjectData(pkgDir, subject) {
  const target = wbNormSubject(subject || '');
  const out = { subject: target, schoolFile: '', classFiles: [], examName: '', examNames: [] };
  if (!target) return out;
  const schoolDir = join(pkgDir, '学校报表');
  try {
    if (existsSync(schoolDir)) {
      for (const d0 of readdirSync(schoolDir)) {
        if (!wbSameSubject(d0, target)) continue;
        const sd = join(schoolDir, d0); let st = null; try { st = statSync(sd); } catch { continue; }
        if (!st.isDirectory()) continue;
        for (const f0 of readdirSync(sd)) {
          if (!/^小题得分表.*\.xlsx$/i.test(f0)) continue;
          const fp = join(sd, f0); const en = wbParseExamNameFromFile(fp);
          if (en) out.examNames.push(en);
          if (!out.schoolFile) { out.schoolFile = fp; out.examName = en || out.examName; }
        }
      }
    }
  } catch { /* 忽略 */ }
  const classDir = join(pkgDir, '班级报表');
  try {
    if (existsSync(classDir)) {
      for (const c0 of readdirSync(classDir)) {
        const cd = join(classDir, c0); let st = null; try { st = statSync(cd); } catch { continue; }
        if (!st.isDirectory()) continue;
        for (const s0 of readdirSync(cd)) {
          if (!wbSameSubject(s0, target)) continue;
          const sd = join(cd, s0); let st2 = null; try { st2 = statSync(sd); } catch { continue; }
          if (!st2.isDirectory()) continue;
          for (const f0 of readdirSync(sd)) {
            if (!/^小题得分表.*\.xlsx$/i.test(f0)) continue;
            const fp = join(sd, f0); const en = wbParseExamNameFromFile(fp);
            let rawCls = c0; const m = /^小题得分表-[^-]+-([^-]+)-/.exec(f0); if (m && m[1]) rawCls = m[1];
            out.classFiles.push({ file: fp, classRaw: rawCls, examName: en });
            if (en) out.examNames.push(en);
            if (!out.examName && en) out.examName = en;
          }
        }
      }
    }
  } catch { /* 忽略 */ }
  out.examNames = Array.from(new Set(out.examNames.filter(Boolean)));
  if (!out.examName && out.examNames.length) out.examName = out.examNames[0];
  return out;
}

/* 学生信息总览：导出列定义（顺序 = Excel 总表列顺序，页面总表的字段集合与之一一对应） */

/* 学生信息总览 Excel 生成器：openpyxl，标题/分组表头/筛选/冻结窗格/下拉选项，输出后可用 WPS 直接编辑 */

/** 读诊断 xlsx 的「诊断总表」前 80 行 */
function readDiagnosisTable(xlsxPath, workDir) {
  const py = join(workDir, 'read_diag.py');
  writeFileSync(py, [
    'import sys, json, openpyxl',
    'wb = openpyxl.load_workbook(sys.argv[1], data_only=True)',
    'ws = next((w for w in wb.worksheets if "诊断" in w.title), wb.worksheets[0])',
    'rows = []',
    'for r in ws.iter_rows(values_only=True):',
    "    rows.append([('' if c is None else str(c)) for c in r])",
    "    if len(rows) >= 400: break",
    "extra = {}",
    "for name in wb.sheetnames:",
    "    if '练习' in name and '清单' in name:",
    "        w2 = wb[name]; rr = []",
    "        for r in w2.iter_rows(values_only=True):",
    "            rr.append([('' if c is None else str(c)) for c in r])",
    "            if len(rr) >= 120: break",
    "        extra['practiceList'] = {'sheet': name, 'rows': rr}",
    "json.dump({'sheet': ws.title, 'rows': rows, 'extra': extra}, open(sys.argv[2], 'w', encoding='utf-8'), ensure_ascii=False)",
  ].join('\n'), 'utf8');
  const out = join(workDir, 'diag-table.json');
  const r = runPy([py, xlsxPath, out], workDir);
  if (!r.ok || !existsSync(out)) return null;
  try { return JSON.parse(readFileSync(out, 'utf8')); } catch { return null; }
}

/* ---------------- 天气文本 ---------------- */
function wmoText(code) {
  const c = Number(code);
  if (c === 0) return '晴';
  if (c === 1) return '基本晴';
  if (c === 2) return '多云';
  if (c === 3) return '阴';
  if (c === 45 || c === 48) return '雾';
  if (c >= 51 && c <= 57) return '毛毛雨';
  if (c >= 61 && c <= 67) return '雨';
  if (c >= 71 && c <= 77) return '雪';
  if (c >= 80 && c <= 82) return '阵雨';
  if (c >= 85 && c <= 86) return '阵雪';
  if (c >= 95) return '雷雨';
  return '多云';
}

function weatherAdvice(temp, code, pop, tmax, tmin) {
  const out = [];
  if (pop >= 50 || (code >= 51 && code <= 82) || code >= 95) out.push('带伞');
  if (Number(tmin) <= 3) out.push('早晚很冷，穿厚外套');
  else if (Number(tmin) <= 10) out.push('早晚凉，加件外套');
  if (Number(tmax) >= 33) out.push('天气热，注意防暑补水');
  if (Number.isFinite(Number(tmax)) && Number.isFinite(Number(tmin)) && Number(tmax) - Number(tmin) >= 10) out.push('昼夜温差大');
  if (code >= 95) out.push('雷雨天气注意出行安全');
  return out.length ? out.join('；') : '天气平稳，注意喝水';
}

/* ---------------- 成绩分层与分析 ---------------- */
function bandsOf(full) {
  const f = Number(full) || 150;
  return [
    { key: 'A', name: '优秀', min: f * 0.9, color: '#D64557' },
    { key: 'B', name: '良好', min: f * 0.8, color: '#E8A33D' },
    { key: 'C', name: '及格', min: f * 0.6, color: '#4C7DF0' },
    { key: 'D', name: '待提高', min: -1, color: '#8F959E' },
  ];
}

function bandOf(score, full) {
  const list = bandsOf(full);
  for (const b of list) if (Number(score) >= b.min) return b;
  return list[list.length - 1];
}

/** 生成班级考试简介 + 个人学情行 */
function analyzeExam(cls, exam) {
  const full = Number(exam.full) || 150;
  const rows = (exam.students || []).slice().sort((a, b) => b.score - a.score);
  const n = rows.length;
  if (!n) return { summary: '', personal: [] };
  const scores = rows.map((r) => r.score);
  const sum = scores.reduce((a, b) => a + b, 0);
  const avg = Math.round((sum / n) * 10) / 10;
  const max = scores[0];
  const min = scores[n - 1];
  const mid = n % 2 ? scores[(n - 1) / 2] : (scores[n / 2 - 1] + scores[n / 2]) / 2;
  const pass = scores.filter((s) => s >= full * 0.6).length;
  const good = scores.filter((s) => s >= full * 0.8).length;
  const excellent = scores.filter((s) => s >= full * 0.9).length;
  const bands = bandsOf(full).map((b) => {
    const cnt = rows.filter((r) => bandOf(r.score, full).key === b.key).length;
    return { ...b, count: cnt };
  });
  const personal = rows.map((r, i) => ({
    name: r.name,
    score: r.score,
    rank: i + 1,
    diff: Math.round((r.score - avg) * 10) / 10,
    band: bandOf(r.score, full).key,
    bandName: bandOf(r.score, full).name,
  }));
  const lines = [
    (cls ? cls.name : '本班') + ' · ' + exam.name + '（' + exam.date + '）',
    '参考 ' + n + ' 人｜均分 ' + avg + '｜最高 ' + max + '｜最低 ' + min + '｜中位数 ' + mid,
    '及格率 ' + (Math.round((pass / n) * 1000) / 10) + '%｜优良率 ' + (Math.round((good / n) * 1000) / 10) + '%｜优秀率 ' + (Math.round((excellent / n) * 1000) / 10) + '%',
    '分数段：' + bands.map((b) => b.name + ' ' + b.count + ' 人').join('｜'),
    '与班均差：高于均分 ' + personal.filter((p) => p.diff > 0).length + ' 人，低于均分 ' + personal.filter((p) => p.diff < 0).length + ' 人；'
      + '待提高段 ' + (bands[3] ? bands[3].count : 0) + ' 人是接下来补差的重点。',
  ];
  return { summary: lines.join('\n'), personal, bands, avg };
}

/* ---------------- 交给 AI ---------------- */
async function handoff(ctx, promptText, cwd) {
  const sc = svcOf(ctx, 'sessionController');
  if (!sc || typeof sc.create !== 'function' || typeof sc.prompt !== 'function') {
    return { ok: false, reason: '当前环境无法自动开新对话，请把任务文本粘贴到对话框继续。', prompt: promptText };
  }
  const errs = [];
  let created = null;
  let used = '';
  const tryCreate = async (req, tag) => {
    try {
      const r = await sc.create(req);
      if (r && r.sessionId) { created = r; used = tag; return true; }
      errs.push(tag + ': 没返回 sessionId');
      return false;
    } catch (e) { errs.push(tag + ': ' + String((e && e.message) || e).slice(0, 140)); return false; }
  };
  if (cwd) {
    if (await tryCreate({ cwd }, 'cwd')) { /* 成功：会话直接建在工作区 */ }
    else {
      /* 兼容：通过工作区注册表用 workspaceId 建会话（同样落在工作区，可写分析目录） */
      try {
        const reg = svcOf(ctx, 'workspaceRegistry');
        const list = (reg && typeof reg.list === 'function') ? reg.list() : [];
        const lp = String(cwd).toLowerCase();
        const hit = list.find((w) => String((w && w.path) || '').toLowerCase() === lp);
        if (hit && hit.id) await tryCreate({ workspaceId: hit.id }, 'workspaceId');
        else errs.push('workspaceRegistry: 没找到工作区 ' + cwd);
      } catch (e) { errs.push('registry: ' + String((e && e.message) || e).slice(0, 100)); }
    }
  } else {
    await tryCreate({}, 'default');
  }
  if (!created) {
    const reason = '开不出工作区内的 AI 会话（' + (errs.join('；') || '未知原因') + '）';
    try { ctx.logger?.warn?.('my-workbench: handoff 失败 ' + reason); } catch { /* 忽略 */ }
    return { ok: false, reason, prompt: promptText };
  }
  const sessionId = created.sessionId;
  try {
    await sc.prompt({
      requestId: 'my-wb-' + Date.now() + '-' + Math.random().toString(16).slice(2),
      sessionId,
      mode: 'queue',
      content: [{ type: 'text', text: promptText }],
    }, new AbortController().signal);
  } catch (e) {
    return { ok: false, sessionId, reason: '会话已开但发送任务失败：' + String((e && e.message) || e).slice(0, 120) };
  }
  try { ctx.logger?.info?.('my-workbench: handoff 成功 ' + sessionId + ' via ' + used + ' cwd=' + (cwd || '')); } catch { /* 忽略 */ }
  return { ok: true, sessionId, usedCwd: used };
}

/* ============================ 插件主体 ============================ */
export function apply(ctx) {
  const log = (m) => { try { ctx.logger?.info?.('my-workbench: ' + m); } catch { /* 忽略 */ } };
  const done = { routes: 0, tools: 0, prompt: 'no' };
  const root = () => workspaceRoot(ctx);
  const save = (data) => writeData(root(), data);
  /* ---------- 强制更新检查：联网成功时过期即拦截；断网/限流 fail-open，保留离线宽限 ---------- */
  let wbUpdateState = null;
  let wbUpdateInFlight = null;
  const updateCacheFile = () => join(root(), 'teaching', 'my-workbench', '.update-check.json');
  const readUpdateCache = () => {
    try { const st = JSON.parse(readFileSync(updateCacheFile(), 'utf8')); if (st && wbVersionParts(st.latestVersion)) return st; } catch { /* 没有可用的检查缓存 */ }
    return null;
  };
  const writeUpdateCache = (st) => { try { wbAtomicWrite(updateCacheFile(), JSON.stringify(st)); } catch { /* 缓存写不了不影响主流程 */ } };
  const updatePublicState = (st) => {
    const latestVersion = String((st && st.latestVersion) || '');
    /* 以“官方基线版本”而不是本机可被修改的 package.json version 判断是否需要更新；
       否则用户改个更高的本地版本号（自定义版）就会永远收不到官方更新。 */
    const outdated = !!latestVersion && wbCompareVersions(latestVersion, PLUGIN_OFFICIAL_VERSION) > 0;
    const okCheck = !!(st && st.checkStatus === 'ok');
    return {
      ok: true, currentVersion: PLUGIN_VERSION, officialBaseVersion: PLUGIN_OFFICIAL_VERSION, customBuild: PLUGIN_VERSION !== PLUGIN_OFFICIAL_VERSION, latestVersion,
      latestTag: String((st && st.latestTag) || ''),
      updateUrl: String((st && st.updateUrl) || ('https://github.com/' + UPDATE_REPO + '/releases/latest')),
      publishedAt: String((st && st.publishedAt) || ''),
      checkedAt: st && st.checkedAtMs ? new Date(st.checkedAtMs).toISOString() : '',
      checkStatus: okCheck ? 'ok' : 'offline',
      outdated, mustUpdate: outdated, canContinue: !outdated,
      grace: !okCheck && !outdated,
      reason: okCheck ? '' : (outdated ? '已确认当前版本过旧；暂时无法联网，但更新后才能继续使用。' : '暂时无法连接更新服务，已允许继续使用当前版本。'),
    };
  };
  async function wbFetchLatestUpdate() {
    const ac = new AbortController();
    const tm = setTimeout(() => ac.abort(), 4500);
    try {
      const resp = await fetch('https://api.github.com/repos/' + UPDATE_REPO + '/releases/latest', {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'my-workbench/' + PLUGIN_VERSION }, signal: ac.signal,
      });
      if (!resp.ok) throw new Error('update-http-' + resp.status);
      const j = await resp.json();
      const tag = String(j && j.tag_name || '').trim();
      if (!j || j.draft || !wbVersionParts(tag)) throw new Error('update-bad-release');
      const fallbackUrl = 'https://github.com/' + UPDATE_REPO + '/releases/latest';
      const hu = String(j.html_url || '');
      return {
        latestVersion: tag.replace(/^v/i, ''), latestTag: tag,
        updateUrl: /^https:\/\/github\.com\//.test(hu) ? hu : fallbackUrl,
        publishedAt: String(j.published_at || ''), checkedAtMs: Date.now(), checkStatus: 'ok',
        assets: (Array.isArray(j.assets) ? j.assets : []).map((a) => ({ name: String(a && a.name || ''), size: Number(a && a.size) || 0, url: /^https:\/\/github\.com\//.test(String(a && a.browser_download_url || '')) ? String(a.browser_download_url) : '', digest: String(a && a.digest || '') })).filter((a) => a.name && a.url),
      };
    } finally { clearTimeout(tm); }
  }
  async function wbCheckUpdate(force) {
    const now = Date.now();
    const freshOk = !!(wbUpdateState && wbUpdateState.checkStatus === 'ok' && now - wbUpdateState.checkedAtMs < UPDATE_TTL_MS);
    if (!force && freshOk) return wbUpdateState;
    const offlineThrottled = !!(wbUpdateState && wbUpdateState.checkStatus === 'offline' && now - (wbUpdateState.lastAttemptMs || 0) < 2 * 60 * 1000);
    if (!force && offlineThrottled) return wbUpdateState;
    if (wbUpdateInFlight) return wbUpdateInFlight;
    wbUpdateInFlight = (async () => {
      try {
        const fresh = await wbFetchLatestUpdate();
        wbUpdateState = fresh; writeUpdateCache(fresh); return wbUpdateState;
      } catch (e) {
        const last = (wbUpdateState && wbUpdateState.latestVersion) ? wbUpdateState : readUpdateCache();
        wbUpdateState = Object.assign({ latestVersion: '', latestTag: '', updateUrl: 'https://github.com/' + UPDATE_REPO + '/releases/latest', publishedAt: '', checkedAtMs: 0 }, last || {}, { checkStatus: 'offline', lastAttemptMs: Date.now(), errorCode: (e && e.name === 'AbortError') ? 'timeout' : 'unreachable' });
        return wbUpdateState;
      } finally { wbUpdateInFlight = null; }
    })();
    return wbUpdateInFlight;
  }
  /* ---------- 更新门：下载 → 下载完成后由用户确认 → 重启安装 ---------- */
  let wbAutoState = null;
  let wbAutoRunning = false;
  let wbAutoAbort = null;
  let wbAutoTimer = null;
  const wbAutoStateFile = () => join(root(), 'teaching', 'my-workbench', '.auto-update.json');
  const wbAutoRead = () => {
    /* 每次先读盘：热安装期间旧模块还在写这份状态，新加载的模块不能一直用自己缓存的旧进度。 */
    try { const j = JSON.parse(readFileSync(wbAutoStateFile(), 'utf8')); if (j && typeof j === 'object') wbAutoState = j; } catch { /* 还没有升级记录，保留内存状态或 idle */ }
    if (!wbAutoState) wbAutoState = { ok: true, state: 'idle' };
    return wbAutoState;
  };
  const wbAutoWrite = (patch) => {
    wbAutoState = Object.assign({ ok: true, state: 'idle' }, wbAutoRead(), patch || {});
    try { wbAtomicWrite(wbAutoStateFile(), JSON.stringify(wbAutoState)); } catch { /* 升级状态写不了不阻断下载 */ }
    return wbAutoState;
  };
  const wbAutoPublic = () => Object.assign({}, wbAutoRead(), { ok: true, currentVersion: PLUGIN_VERSION });
  /* 更新包下载顺序：优先国内镜像，镜像都不可用才回退 GitHub 官方线路。国内镜像优先；不设总下载时限，仅60秒无字节进度才切换下一线路；SHA-256 校验一致才采用。 */
  const WB_UPDATE_MIRRORS = [
    ['https://gh-proxy.com/', '国内镜像 1'],
    ['https://ghfast.top/', '国内镜像 2'],
    ['https://ghproxy.net/', '国内镜像 3'],
  ];
  const wbAutoSources = (url) => {
    const a = [];
    if (/^https:\/\/github\.com\//.test(url)) {
      for (const [base, route] of WB_UPDATE_MIRRORS) a.push({ url: base + url, route });
    }
    a.push({ url, route: 'GitHub 官方线路' });
    return a;
  };
  const wbAutoFileSha = (file) => { try { return createHash('sha256').update(readFileSync(file)).digest('hex'); } catch { return ''; } };
  const wbAutoPruneDownloads = (dir, keepName) => { /* 不再删除旧 tgz：安装后 profile 的依赖可能指向本地 file: tgz，删掉会让下次启动重装失败。保留约 1MB/版的安装包。 */ };
  const wbAutoPickAsset = (st) => {
    const arr = (st && Array.isArray(st.assets)) ? st.assets : [];
    const want = 'hds-teacher-workbench-' + String((st && st.latestVersion) || '') + '.tgz';
    return arr.find((a) => a && a.name === want && /^https:\/\/github\.com\//.test(String(a.url || '')))
      || arr.find((a) => a && a.name === 'hds-teacher-workbench.tgz' && /^https:\/\/github\.com\//.test(String(a.url || '')))
      || null;
  };
  async function wbAutoOwnedBundle() {
    const pm = svcOf(ctx, 'pluginManager');
    if (!pm || typeof pm.listBundles !== 'function') return null;
    let list = [];
    try { list = await pm.listBundles({}); } catch { list = []; }
    if (!Array.isArray(list)) list = Array.isArray(list && list.entries) ? list.entries : [];
    const owned = list.filter((x) => x && x.installed && (x.name === 'hds-teacher-workbench' || (Array.isArray(x.rows) && x.rows.some((r) => r && r.moduleName === 'hds-teacher-workbench'))));
    return owned.find((x) => x.enabled) || owned[0] || null;
  }
  function wbAutoRuntimeInfo() {
    /* DSH Desktop 把 [runtimeDir, profileDir, ...] 交给 Host；打包的 DSH CLI 在 runtimeDir 内。仅桌面版能自动重启。 */
    const runtimeDir = String(process.argv[2] || '');
    const profileDir = String(process.argv[3] || '');
    const cli = join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
    const helper = join(WB_PLUGIN_DIR, 'restart-helper.mjs');
    if (!runtimeDir || !profileDir || !existsSync(cli) || !existsSync(helper)) return null;
    return { cli, runtimeDir, profileDir, profileName: basename(profileDir), exe: process.execPath, mainPid: process.ppid, hostPid: process.pid, helper, pnpmPath: String(process.argv[5] || ''), nodeBin: String(process.argv[6] || '') };
  }
  function wbAutoBeginRestartInstall() {
    const st = wbAutoRead();
    if (!st || st.state !== 'downloaded') throw new Error(st && st.state === 'restarting' ? '已经在重启安装了，请稍候。' : '当前没有已下载完成的安装包，请先下载最新版。');
    const file = String(st.filePath || ''); const version = String(st.latestVersion || ''); const expected = String(st.sha256 || '').toLowerCase();
    if (!file || !existsSync(file)) throw new Error('下载的安装包不存在，请重新下载。');
    if (!expected || wbAutoFileSha(file) !== expected) throw new Error('安装包校验信息不匹配，请重新下载。');
    const info = wbAutoRuntimeInfo();
    if (!info) throw new Error('当前 DSH 环境不支持自动重启安装。请完全退出 DSH 后重新打开，再试一次。');
    const logFile = join(root(), 'teaching', 'my-workbench', '.auto-update.restart.log');
    const payload = Object.assign({ file, expectedName: 'hds-teacher-workbench', version, bundleName: String(st.bundleName || ''), stateFile: wbAutoStateFile(), logFile, backupRoot: join(root(), 'teaching', 'my-workbench', 'updates', 'before-official-update') }, info);
    wbAutoWrite({ state: 'restarting', phase: 'restart', message: '正在重启 DSH 并安装 v' + version + '…', error: '', restartStartedAt: nowIso() });
    let child;
    try {
      child = spawn(info.exe, [info.helper, JSON.stringify(payload)], { detached: true, stdio: 'ignore', windowsHide: true, env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }) });
      child.on('error', (e) => { try { wbAutoWrite({ state: 'error', phase: 'error', message: '重启安装没有启动', error: String((e && e.message) || e).slice(0, 500) }); } catch { /* 忽略 */ } });
      child.unref();
    } catch (e) {
      wbAutoWrite({ state: 'error', phase: 'error', message: '重启安装没有启动', error: String((e && e.message) || e).slice(0, 500) });
      throw e;
    }
    return true;
  }
  function wbAutoLocalRelease(version) {
    try {
      const dir = join(root(), 'teaching', 'my-workbench', 'updates', 'local-release');
      const f = join(dir, 'hds-teacher-workbench-' + String(version) + '.tgz');
      return existsSync(f) ? f : '';
    } catch { return ''; }
  }
  async function wbAutoUpdateRun(forceOfficial) {
    try {
      const check = await wbCheckUpdate(true);
      const pub = updatePublicState(check);
      /* 已被本地改动时，即使版本号是“最新”也允许重新下载/安装官方带签名包来修复。 */
      if (!pub.mustUpdate && !forceOfficial) {
        wbAutoWrite({ state: 'done', message: '当前已是最新版本，无需更新。', latestVersion: pub.latestVersion || PLUGIN_VERSION, completedAt: nowIso() });
        return;
      }
      const asset = wbAutoPickAsset(check);
      if (!asset) throw new Error('发布中没有找到可下载的安装包（hds-teacher-workbench-' + pub.latestVersion + '.tgz）');
      const wantSha = String(asset.digest || '').replace(/^sha256:/i, '').toLowerCase();
      /* 开发主机：打包时把同名 tgz 放到 updates/local-release，点击更新直接复用，不下载任何字节。 */
      try {
        const localFile = wbAutoLocalRelease(pub.latestVersion);
        if (localFile) {
          const lst = statSync(localFile); const lsha = wbAutoFileSha(localFile);
          if (lst.size >= 50000 && (!Number(asset.size) || lst.size === Number(asset.size)) && (!wantSha || lsha === wantSha)) {
            let lbName = ''; try { const ob = await wbAutoOwnedBundle(); lbName = ob ? String(ob.name || '') : ''; } catch { /* 忽略 */ }
            wbAutoWrite({ state: 'downloaded', phase: 'downloaded', latestVersion: pub.latestVersion, currentVersion: pub.currentVersion, downloaded: lst.size, total: lst.size, percent: 100, filePath: localFile, fileName: basename(localFile), sha256: lsha, route: '本地发布包', bundleName: lbName, message: '下载已完成（本地发布包）', downloadedAt: nowIso(), error: '' });
            return;
          }
        }
      } catch { /* 本地包不可用就走线上 */ }
      const dir = join(root(), 'teaching', 'my-workbench', 'updates'); mkdirSync(dir, { recursive: true });
      const safeName = basename(asset.name).replace(/[^\w.\-]+/g, '_');
      const file = join(dir, safeName);
      /* 上次已经完整下载过：哈希一致就直接标记为下载完成，等待用户确认，不自动安装。 */
      try {
        if (existsSync(file) && statSync(file).size >= 50000) {
          const csize = statSync(file).size; const csha = wbAutoFileSha(file);
          if ((!Number(asset.size) || csize === Number(asset.size)) && (!wantSha || csha === wantSha)) {
            let bName = ''; try { const ob = await wbAutoOwnedBundle(); bName = ob ? String(ob.name || '') : ''; } catch { /* 忽略 */ }
            wbAutoWrite({ state: 'downloaded', phase: 'downloaded', latestVersion: pub.latestVersion, currentVersion: pub.currentVersion, downloaded: csize, total: csize, percent: 100, filePath: file, fileName: safeName, sha256: csha, route: '本地缓存', bundleName: bName, message: '下载已完成', downloadedAt: nowIso(), error: '' });
            wbAutoPruneDownloads(dir, safeName);
            return;
          }
        }
      } catch { /* 缓存不可用就重新下载 */ }
      wbAutoWrite({ state: 'downloading', phase: 'download', latestVersion: pub.latestVersion, currentVersion: pub.currentVersion, assetName: asset.name, total: Number(asset.size) || 0, downloaded: 0, percent: 0, message: '正在下载 v' + pub.latestVersion + '…', error: '', startedAt: nowIso(), route: '' });
      const ac = new AbortController(); wbAutoAbort = ac;
      /* 不设总下载时限。只有 60 秒没有任何字节进度（或连不上/卡住）才中止当前线路并切换下一线路；只要持续有数据就一直下载完。 */
      const STALL_MS = 30 * 1000;
      let currentTry = null; let activeReader = null; let stalledThisTry = false;
      const armStall = () => { if (wbAutoTimer) clearTimeout(wbAutoTimer); wbAutoTimer = setTimeout(() => { stalledThisTry = true; try { if (activeReader && typeof activeReader.cancel === 'function') Promise.resolve(activeReader.cancel('stalled')).catch(() => {}); } catch { /* 忽略 */ } try { if (currentTry) currentTry.abort(); else ac.abort(); } catch { /* 忽略 */ } }, STALL_MS); };
      /* 优先走国内 GitHub 加速镜像；镜像失败或卡住不动才回退到 GitHub 官方线路。全程只信官方 GitHub API 给出的 asset.digest（SHA-256），镜像被换包会校验失败。 */
      const sources = wbAutoSources(asset.url); const sourceErr = [];
      let chunksOut = null; let gotN = 0; let gotSha = '';
      for (let si = 0; si < sources.length; si += 1) {
        const src = sources[si];
        currentTry = new AbortController(); stalledThisTry = false; activeReader = null;
        try {
          let sig = currentTry.signal;
          try { if (typeof AbortSignal.any === 'function') sig = AbortSignal.any([ac.signal, currentTry.signal]); } catch { /* 用尝试信号 */ }
          armStall();
          const rr = await fetch(src.url, { redirect: 'follow', signal: sig, headers: { Accept: 'application/octet-stream', 'User-Agent': 'my-workbench/' + PLUGIN_VERSION, 'Accept-Encoding': 'identity' } });
          if (!rr.ok) { sourceErr.push(src.route + ' HTTP ' + rr.status); try { await rr.body.cancel(); } catch { /* 忽略 */ } continue; }
          armStall();
          wbAutoWrite({ route: src.route, message: '正在下载 v' + pub.latestVersion + '（' + src.route + '）…', downloaded: 0, percent: 0 });
          const total = Number(asset.size) || Number(rr.headers.get('content-length')) || 0;
          const chunks = []; const hasher = createHash('sha256'); let got = 0; let last = 0;
          if (rr.body && typeof rr.body.getReader === 'function') {
            const reader = rr.body.getReader(); activeReader = reader;
            while (true) {
              const r = await reader.read(); if (r.done) break;
              armStall();
              const buf = Buffer.from(r.value); chunks.push(buf); got += buf.length; hasher.update(buf);
              const now = Date.now();
              if (now - last > 200) { last = now; wbAutoWrite({ state: 'downloading', downloaded: got, total, percent: total ? Math.min(100, Math.round(got / total * 100)) : 0 }); }
            }
          } else {
            const buf = Buffer.from(await rr.arrayBuffer()); chunks.push(buf); got = buf.length; hasher.update(buf);
          }
          if (stalledThisTry) throw new Error('stalled');
          chunksOut = chunks; gotN = got; gotSha = hasher.digest('hex');
          break;
        } catch (e) {
          if (ac.signal.aborted) throw new Error('下载已取消');
          if (currentTry && (currentTry.signal.aborted || stalledThisTry)) { sourceErr.push(src.route + '：连续30秒没有任何下载进度，已切换下一线路'); continue; }
          sourceErr.push(src.route + '：' + String((e && e.message) || e).slice(0, 100));
        }
      }
      if (!chunksOut) throw new Error('下载失败：' + (sourceErr.join('；') || '没有可用下载线路'));
      clearTimeout(wbAutoTimer); wbAutoTimer = null; wbAutoAbort = null;
      const total = Number(asset.size) || gotN;
      if (total && gotN !== total) throw new Error('下载不完整：收到 ' + gotN + ' / ' + total + ' 字节');
      if (wantSha && gotSha !== wantSha) throw new Error('安装包校验失败（SHA-256 不一致），已停止安装');
      if (gotN < 50000) throw new Error('下载的安装包异常（只有 ' + gotN + ' 字节）');
      writeFileSync(file, Buffer.concat(chunksOut), { mode: 0o600 });
      let ownedNow = null; try { ownedNow = await wbAutoOwnedBundle(); } catch { /* 忽略 */ }
      wbAutoWrite({ state: 'downloaded', phase: 'downloaded', latestVersion: pub.latestVersion, currentVersion: pub.currentVersion, downloaded: gotN, total: gotN, percent: 100, filePath: file, fileName: safeName, sha256: gotSha, bundleName: ownedNow ? String(ownedNow.name || '') : '', message: '下载已完成', downloadedAt: nowIso(), error: '' });
      wbAutoPruneDownloads(dir, safeName);
    } catch (e) {
      if (wbAutoTimer) { try { clearTimeout(wbAutoTimer); } catch { /* 忽略 */ } wbAutoTimer = null; }
      if (wbAutoAbort) { try { wbAutoAbort.abort(); } catch { /* 忽略 */ } wbAutoAbort = null; }
      wbAutoWrite({ state: 'error', message: '自动更新没有完成', error: String((e && e.message) || e).slice(0, 300) });
    }
  }
  try { WB_ROOT = root(); } catch (e) { /* 忽略 */ }
  try { writeFileSync(join(root(), 'teaching', 'my-workbench', '.last-apply.json'), JSON.stringify({ at: nowIso(), hostVersion: HOST_VERSION, avatars: TEACHER_AVATARS.length }), 'utf8'); } catch { /* 启动标记不可写不影响使用 */ }
  try { ensureBundledSkills(root()); } catch { /* 自带技能复制失败不阻断启动 */ }
  /* 启动即把旧版明文 data.json 与课程表迁移为 AES-256-GCM 密文（迁移前做加密回读校验；只留加密副本）。 */
  try { const mv0 = wbMigrateVaultFiles(root()); if (mv0.length) log('已启用静态加密：' + mv0.join('、')); } catch (e) { log('静态加密初始化失败：' + String((e && e.message) || e)); }
  try { const hm0 = wbHardenLegacyStudentFiles(root()); if (hm0) log('已加密学生信息导入原表：' + hm0 + ' 个'); } catch { /* 忽略 */ }

  /* ---------- 路由 ---------- */
  const registerRoutes = () => {
    const ws = svcOf(ctx, 'webServer');
    if (!ws || typeof ws.register !== 'function') { log('webServer 不可用'); return; }
    const disposers = [];
    const licenseExempt = new Set(['/my-workbench/api/license/status', '/my-workbench/api/license/activate', '/my-workbench/api/data', '/my-workbench/api/update/status', '/my-workbench/api/update/auto', '/my-workbench/api/update/auto/status', '/my-workbench/api/update/auto/restart']);
    const add = (path, methods, handler) => disposers.push(ws.register({
      kind: 'exact',
      path,
      // DSH >= 0.2.3 route admission: require a live, authenticated Host Peer.
      auth: 'required',
      handler: (req, res) => {
        if (localFence(req)) { json(res, 403, { ok: false, reason: '只允许本机访问' }); return; }
        const _ig0 = wbIntegrityCheck();
        const _igAllow = path === '/my-workbench/api/data' || path.indexOf('/my-workbench/api/update/') === 0 || path.indexOf('/my-workbench/api/license/') === 0;
        if (!_ig0.ok && !_igAllow) { json(res, 403, { ok: false, integrityFailed: true, reason: '检测到非官方修改，已暂停使用；请重新安装官方版。' }); return; }
        const m = String(req.method || 'GET').toUpperCase();
        if (!methods.includes(m)) { json(res, 405, { ok: false, reason: '方法不允许' }); return; }
        if (m === 'POST' && !/^application\/json\b/i.test(String((req.headers || {})['content-type'] || ''))) { json(res, 415, { ok: false, reason: '请求类型必须是 application/json' }); return; }
        try { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('Cross-Origin-Resource-Policy', 'same-origin'); } catch { /* 忽略 */ }
        if (!licenseExempt.has(path)) {
          const licNow = getLicenseStatus();
          if (!licNow.valid) { json(res, 402, { ok: false, licenseRequired: true, license: licNow, reason: licNow.reason || '工作台许可证未激活' }); return; }
        }
        Promise.resolve()
          .then(() => handler(req, res))
          .catch((e) => json(res, 500, { ok: false, reason: String((e && e.message) || e) }));
      },
    }));

    /* 许可证：状态/激活是唯一未激活时仍允许访问的接口（仅返回机器码与提示，不读取工作台数据）。 */
    add('/my-workbench/api/license/status', ['GET'], (req, res) => {
      try { json(res, 200, { ok: true, license: getLicenseStatus() }); } catch (e) { json(res, 200, { ok: false, reason: '许可证状态读取失败' }); }
    });
    add('/my-workbench/api/license/activate', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const key = String((b && (b.key || b.licenseKey)) || '').trim();
        if (!key) { json(res, 200, { ok: false, reason: '请输入授权密钥', license: getLicenseStatus() }); return; }
        if (key.length > 8192) { json(res, 200, { ok: false, reason: '授权密钥格式不对', license: getLicenseStatus() }); return; }
        const v = saveStoredLicenseKey(key);
        if (!v.valid) { json(res, 200, { ok: false, reason: v.reason || '授权密钥验证失败', license: getLicenseStatus() }); return; }
        json(res, 200, { ok: true, license: getLicenseStatus() });
      } catch (e) { json(res, 200, { ok: false, reason: '激活失败，请确认密钥完整后重试', license: getLicenseStatus() }); }
    });

    /* 强制更新检查：只读取公开的 GitHub Release 版本信息，不含任何本机数据。 */
    add('/my-workbench/api/update/status', ['GET'], async (req, res) => {
      try {
        const u = new URL(String(req.url || '/'), 'http://127.0.0.1');
        const force = u.searchParams.get('force') === '1';
        const st = await wbCheckUpdate(force);
        json(res, 200, updatePublicState(st));
      } catch (e) {
        /* 任何异常都不能锁死工作台：按“暂时无法检查”放行。 */
        json(res, 200, { ok: true, currentVersion: PLUGIN_VERSION, officialBaseVersion: PLUGIN_OFFICIAL_VERSION, customBuild: PLUGIN_VERSION !== PLUGIN_OFFICIAL_VERSION, latestVersion: '', latestTag: '', updateUrl: 'https://github.com/' + UPDATE_REPO + '/releases/latest', publishedAt: '', checkedAt: '', checkStatus: 'offline', outdated: false, mustUpdate: false, canContinue: true, grace: true, reason: '暂时无法连接更新服务，已允许继续使用当前版本。' });
      }
    });

    /* 一键更新：点按钮后本页内下载 → 进度 → DSH 插件管理器热安装 → 自动刷新。 */
    add('/my-workbench/api/update/auto/status', ['GET'], async (req, res) => {
      try { json(res, 200, wbAutoPublic()); }
      catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 140) }); }
    });
    add('/my-workbench/api/update/auto', ['POST'], async (req, res) => {
      try {
        /* 不读取请求体，避免影响既有 update/auto 调用；本地已改动时 wbIntegrityCheck 必然失败，自动允许重装官方最新版。 */
        let igBad = false; try { igBad = !wbIntegrityCheck().ok; } catch { /* 按未损坏处理 */ }
        let forceQuery = false; try { forceQuery = new URL(String(req.url || '/'), 'http://local').searchParams.get('force') === '1'; } catch { /* 忽略 */ }
        const forceOfficial = igBad || forceQuery;
        if (wbAutoRunning) { json(res, 200, Object.assign({ started: false, busy: true }, wbAutoPublic())); return; }
        wbAutoRunning = true;
        wbAutoWrite({ state: 'checking', phase: 'check', message: '正在确认最新版本…', error: '', latestVersion: '', checkedFor: '', downloaded: 0, total: 0, percent: 0, startedAt: nowIso() });
        json(res, 200, Object.assign({ started: true }, wbAutoPublic()));
        setTimeout(() => {
          wbAutoUpdateRun(forceOfficial).catch((e) => { try { wbAutoWrite({ state: 'error', message: '自动更新没有完成', error: String((e && e.message) || e).slice(0, 300) }); } catch { /* 忽略 */ } }).finally(() => { wbAutoRunning = false; });
        }, 30);
      } catch (e) {
        wbAutoRunning = false;
        json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 160) });
      }
    });

    /* 下载完成后由用户点击：只写『正在重启安装』并把后续动作交给独立助手，绝不在运行中的 DSH 里 removeBundle。 */
    add('/my-workbench/api/update/auto/restart', ['POST'], async (req, res) => {
      try {
        if (wbAutoRunning) { json(res, 200, { ok: false, reason: '下载仍在进行，请稍候再试。' }); return; }
        wbAutoBeginRestartInstall();
        json(res, 200, Object.assign({ started: true }, wbAutoPublic()));
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 240) }); }
    });

    /* 说题：停止/删除任务（记录 + 文件） */
    add('/my-workbench/api/shuoti/delete', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const { data } = readData(root());
        const id = String(b.id || '');
        const paths = Array.isArray(b.paths) ? b.paths : [];
        if (id) data.deliverables = (data.deliverables || []).filter((x) => x.id !== id);
        const teaching = join(root(), 'teaching');
        for (const p0 of paths) {
          try {
            const fp = resolve(String(p0));
            if (wbIsInside(teaching, fp) && existsSync(fp)) rmSync(fp, { force: true });
          } catch { /* 忽略 */ }
        }
        save(data);
        json(res, 200, { ok: true });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 120) }); }
    });

        /* 课程表（my-workbench 内置功能）：读写 teaching/course-table/data.json */
    const CT_DIR = () => join(root(), 'teaching', 'course-table');
    const CT_FILE = () => join(CT_DIR(), 'data.json');
    const ctRead = () => { try { const d = wbReadVaultJson(CT_FILE(), root(), 'course'); if (d && Array.isArray(d.periods) && Array.isArray(d.courses)) return d; } catch { /* 忽略 */ } return null; };
    add('/my-workbench/api/course/data', ['GET'], (req, res) => {
      json(res, 200, { ok: true, data: ctRead() });
    });
    add('/my-workbench/api/course/save', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const d = b && b.data;
        if (!d || !Array.isArray(d.periods) || !Array.isArray(d.courses)) { json(res, 200, { ok: false, reason: '数据格式不对（需要 periods 和 courses 数组）' }); return; }
        mkdirSync(CT_DIR(), { recursive: true });
        const oldCt = ctRead();
        if (oldCt) {
          /* 旧版这里会复制明文 .bak；现在备份也走同一 AES-GCM 密文，避免加密后的数据被旧备份绕过 */
          try { wbWriteVaultJson(join(CT_DIR(), 'backup', 'data.' + new Date().toISOString().replace(/[:.]/g, '-') + '.enc.json'), oldCt, root(), 'course'); } catch { /* 备份失败不阻断保存 */ }
        }
        wbWriteVaultJson(CT_FILE(), d, root(), 'course');
        const back = ctRead();
        if (!back || !Array.isArray(back.periods)) { json(res, 200, { ok: false, reason: '回读校验失败' }); return; }
        try { wbSyncCourseAlarms(root()); } catch { /* 闹钟同步失败不阻断保存 */ }
        json(res, 200, { ok: true, savedAt: nowIso() });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 140) }); }
    });

    /* 课程表导入：xlsx/xls/csv/txt/docx 解析，图片/PDF 走 RapidOCR */
    add('/my-workbench/api/course/import', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const name = String(b.name || '').toLowerCase();
        const buf = Buffer.from(String(b.data || '').replace(/^data:[^;]+;base64,/, ''), 'base64');
        const work = join(root(), 'teaching', 'course-table', 'import-tmp');
        mkdirSync(work, { recursive: true });
        const fp = join(work, 'imp-' + Date.now() + '-' + name.replace(/[^\w.\-]/g, '_'));
        writeFileSync(fp, buf);
        /* 图片课表：优先 RapidOCR（若本机装有 pylibs），缺失时用 Windows 自带 OCR 兜底，并按坐标还原行列。 */
        if (/\.(png|jpe?g|webp|bmp)$/.test(name)) {
          let ocr = null;
          try { ocr = ocrImage(fp, work); } catch { ocr = null; }
          /* 没装 RapidOCR 的新用户：首次尝试自动准备（成功则精度更高）；装不上或离线继续使用上面的 Windows OCR。 */
          if (!ocr || ocr.engine !== 'rapidocr') {
            let upgraded = false; try { upgraded = ensureRapidOcrLibs(root(), work); } catch { upgraded = false; }
            if (upgraded) { try { const o2 = ocrImage(fp, work); if (o2 && o2.engine === 'rapidocr') ocr = o2; } catch { /* 保留 Windows OCR 结果 */ } }
          }
          if (ocr && Array.isArray(ocr.words) && ocr.words.length) {
            const rows = ocrTableRowsFromWords(ocr);
            if (rows && rows.length >= 2) { json(res, 200, { ok: true, rows, kind: 'ocr', engine: ocr.engine || '' }); return; }
            json(res, 200, { ok: false, reason: '图片识别出了文字，但没有还原出课表：请确认图片包含“周一…周五”、节次时间和课程格子，并尽量截图更清晰完整。' }); return;
          }
          json(res, 200, { ok: false, reason: '图片识别失败：当前电脑的 Windows 中文 OCR 不可用。请安装系统中文语言包，或改用 Excel/CSV 文件导入。' }); return;
        }

                if (/\.(csv|txt)$/.test(name)) {
          const text = buf.toString('utf8').replace(/^\uFEFF/, '');
          const rows = text.split(/\r?\n/).map((l) => l.split(/[,\t]/).map((c2) => c2.trim())).filter((r) => r.some(Boolean));
          json(res, 200, { ok: true, rows, kind: 'text' });
          return;
        }
        if (/\.json$/.test(name)) { json(res, 200, { ok: true, rows: [], json: JSON.parse(buf.toString('utf8')), kind: 'json' }); return; }
        const pyFile = join(work, 'imp.py');
        const code = String.raw`import sys, json, os
path, name = sys.argv[1], sys.argv[2].lower()
out = {'rows': [], 'kind': 'table'}
try:
    if name.endswith(('.xlsx', '.xlsm')):
        import openpyxl
        wb = openpyxl.load_workbook(path, data_only=True)
        ws = wb.worksheets[0]
        rows = []
        for r in ws.iter_rows(values_only=True):
            rows.append(['' if v is None else str(v).strip() for v in r])
        out['rows'] = rows
    elif name.endswith('.docx'):
        from docx import Document
        doc = Document(path)
        rows = []
        for t in doc.tables:
            for r in t.rows:
                rows.append([c.text.strip() for c in r.cells])
        if not rows:
            for p2 in doc.paragraphs:
                if p2.text.strip(): rows.append([p2.text.strip()])
        out['rows'] = rows
    elif name.endswith(('.png', '.jpg', '.jpeg', '.webp', '.bmp', '.pdf')):
        if name.endswith('.pdf'):
            import fitz
            doc = fitz.open(path)
            imgs = []
            for i, pg in enumerate(doc):
                pix = pg.get_pixmap(dpi=200)
                ip = path + '-%d.png' % i
                pix.save(ip); imgs.append(ip)
            img_paths = imgs
        else:
            img_paths = [path]
        from rapidocr_onnxruntime import RapidOCR
        ocr = RapidOCR()
        lines = []
        for ip in img_paths:
            try: rr, _ = ocr(ip)
            except Exception: rr = []
            for it in (rr or []):
                box = it[0]; txt = str(it[1] or '').strip()
                if txt: lines.append((round(min(q[1] for q in box) / 10), round(min(q[0] for q in box) / 10), txt))
        # 第二遍：灰度 + 自动对比度 + 二值化后再 OCR，补回彩色/浅底格子里漏掉的字
        from PIL import Image as _PILImage, ImageOps as _ImageOps
        for ip in img_paths:
            try:
                gi = _PILImage.open(ip).convert('L')
                gi = _ImageOps.autocontrast(gi)
                bw = gi.point(lambda v: 255 if v > 170 else 0)
                ip2 = ip + '.bw.png'; bw.save(ip2)
            except Exception:
                continue
            try: rr2, _ = ocr(ip2)
            except Exception: rr2 = []
            for it in (rr2 or []):
                box2 = it[0]; t2 = str(it[1] or '').strip()
                if not t2: continue
                y2 = round(min(q[1] for q in box2) / 10); x2 = round(min(q[0] for q in box2) / 10)
                dup = None
                for i3, L in enumerate(lines):
                    if abs(L[0] - y2) <= 3 and abs(L[1] - x2) <= 6: dup = i3; break
                if dup is None: lines.append((y2, x2, t2))
                elif len(t2) > len(lines[dup][2]): lines[dup] = (y2, x2, t2)
        lines.sort()
        # 把 OCR 文字拼回课表：表头“星期/周X”定列，左侧时间范围行定行
        import re as _re
        hdr = [t for t in lines if _re.search(r'(?:周|星期|礼拜)\s*[一二三四五六日天1-7]', t[2].replace('曰', '日'))]
        if len(hdr) >= 2:
            hdr.sort(key=lambda z: z[1])
            anchors = [(z[1], z[2].strip()) for z in hdr]
            hy = min(z[0] for z in hdr)
            colx = [a[0] for a in anchors]
            def _col(cx):
                k = 0; best = 1e9
                for idx, x in enumerate(colx):
                    if abs(cx - x) < best: best = abs(cx - x); k = idx
                return k
            T_RE = _re.compile(r'([0-9]{1,2})[:：]([0-9]{2})\s*[~～—–\-]\s*([0-9]{1,2})[:：]([0-9]{2})')
            left = [t for t in lines if t[1] < colx[0] - 12 and t[0] > hy + 5]
            left.sort(key=lambda z: z[0])
            anchors2 = []
            for t in left:
                m = T_RE.search(t[2])
                if not m: continue
                label = ''
                for q in left:
                    if q is t or not (t[0] - 46 <= q[0] <= t[0] + 12): continue
                    mm = _re.search(r'([1-9]\d?)\s*节', q[2])
                    if mm: label = '第' + mm.group(1) + '节'
                    if '晚自习' in q[2]: label = '晚自习'
                tm = '%02d:%02d~%02d:%02d' % (int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4)))
                if any(z[1].endswith(tm) for z in anchors2): continue
                anchors2.append((t[0], (label + ' ' + tm).strip()))
            if len(anchors2) >= 2:
                anchors2.sort()
                hdr_set = set(id(z) for z in hdr)
                rows = [['节次/时间'] + [a[1] for a in anchors]]
                for i2, (ay, lab) in enumerate(anchors2):
                    cells = [lab] + [''] * len(anchors)
                    prev_y = (anchors2[i2 - 1][0] + ay) / 2.0 if i2 > 0 else ay - 34
                    next_y = (ay + anchors2[i2 + 1][0]) / 2.0 if i2 + 1 < len(anchors2) else ay + 40
                    for t in lines:
                        if id(t) in hdr_set: continue
                        if t[0] <= hy + 2 or t[1] < colx[0] - 12: continue
                        if not (prev_y <= t[0] < next_y): continue
                        tx = t[2].strip()
                        if '午休' in tx or tx in ('上午', '下午', '星期', '节次'): continue
                        if T_RE.search(tx) or _re.search(r'^[1-9]\d?\s*节$', tx) or '晚自习' == tx: continue
                        k = _col(t[1]) + 1
                        cells[k] = (cells[k] + ' ' + tx).strip() if cells[k] else tx
                    rows.append(cells)
                merged = []; seen = {}
                for r0 in rows:
                    key = r0[0]
                    m2 = T_RE.search(key)
                    if m2: key = key[m2.start():]
                    if key in seen:
                        old = merged[seen[key]]
                        for j2 in range(1, len(r0)):
                            if r0[j2] and (not old[j2] or len(r0[j2]) > len(old[j2])): old[j2] = r0[j2]
                    else:
                        seen[key] = len(merged); merged.append(list(r0))
                out['rows'] = merged
            else:
                out['rows'] = [[t[2]] for t in lines]
        else:
            out['rows'] = [[t[2]] for t in lines]
        out['kind'] = 'ocr'
except Exception as e:
    out['error'] = str(e)
open(sys.argv[3], 'w', encoding='utf-8').write(json.dumps(out, ensure_ascii=False))`;
        writeFileSync(pyFile, code, 'utf8');
        const outJson = fp + '.out.json';
        const r = runPy([pyFile, fp, name, outJson], work);
        let parsed = null;
        try { parsed = JSON.parse(readFileSync(outJson, 'utf8')); } catch (e) { parsed = null; }
        if (!parsed) { json(res, 200, { ok: false, reason: '解析失败：' + String((r && r.out) || '').slice(0, 160) }); return; }
        if (parsed.error) { json(res, 200, { ok: false, reason: '解析出错：' + String(parsed.error).slice(0, 160) }); return; }
        json(res, 200, { ok: true, rows: parsed.rows || [], kind: parsed.kind || 'table' });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 160) }); }
    });

    /* 课程表提醒：Server酱代理发送 */
    add('/my-workbench/api/course/push', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const key = String(b.key || '').trim();
        if (!/^SCT/i.test(key)) { json(res, 200, { ok: false, reason: 'SendKey 应以 SCT 开头' }); return; }
        const body = new URLSearchParams({ title: String(b.title || '课程提醒'), desp: String(b.desp || '') });
        const r = await fetch('https://sctapi.ftqq.com/' + encodeURIComponent(key) + '.send', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
        const js = await r.json().catch(() => ({}));
        json(res, 200, { ok: !!r.ok && (js.code === 0 || js.code === undefined), out: String(js.message || js.msg || ('HTTP ' + r.status)).slice(0, 120) });
      } catch (e) { json(res, 200, { ok: false, reason: '发送失败：' + String((e && e.message) || e).slice(0, 120) }); }
    });

    /* 班级学情：取该班最近一次分析的交付物（Word 报告摘要 + 诊断数据 Excel 表） */
    /* 真实逐人失分统计（按班级 + 知识点聚合；同一知识点多题/多场 → 至少失一题的人数并集） */
    add('/my-workbench/api/analysis/weak-topics', ['GET'], async (req, res) => {
      try {
        const { data } = readData(root());
        const eb = data.errorBank || [];
        /* 缓存键：错题库签名 + 参与统计的 diagnosis.json 的 mtime/size；任一变化才重算 */
        let wkey = JSON.stringify(eb.map((b) => [b.id || '', b.classId || '', b.className || '', b.examName || '', b.topic || '', b.no || '', b.rate || 0]));
        try {
          for (const a of (data.analyses || [])) {
            if (!a || a.status !== 'done' || !a.dir) continue;
            const fp0 = join(a.dir, 'diagnosis.json');
            if (existsSync(fp0)) { const st0 = statSync(fp0); wkey += '|' + String(a.id || '') + ':' + st0.mtimeMs + ':' + st0.size; }
          }
        } catch (e0) { /* 忽略缓存键细节 */ }
        if (WEAK_CACHE.key === wkey && WEAK_CACHE.payload) { json(res, 200, WEAK_CACHE.payload); return; }
        const classKeys = new Map();
        for (const b of eb) {
          const cid = String(b.classId || ''); const cname = String(b.className || '');
          const ck = cid || cname; if (!ck) continue;
          if (!classKeys.has(ck)) classKeys.set(ck, { id: cid, name: cname });
          else if (!classKeys.get(ck).name && cname) classKeys.get(ck).name = cname;
        }
        const info = {};
        for (const b of eb) {
          const ck = String(b.classId || b.className || ''); const en = String(b.examName || '');
          if (!ck || !en) continue;
          const k = ck + '|' + en; if (info[k]) continue;
          const cinfo = classKeys.get(ck) || {};
          const recs = (data.analyses || []).filter((a) => a.status === 'done' && a.dir && String(a.examName || '') === en
            && (String(a.classId || '') === ck || (cinfo.name && String(a.className || '') === cinfo.name)))
            .sort((a, b2) => String(b2.at || b2.createdAt || '').localeCompare(String(a.at || a.createdAt || '')));
          let got = null;
          for (const a of recs) {
            const fp = join(a.dir, 'diagnosis.json');
            if (!existsSync(fp)) continue;
            try { const dg = JSON.parse(readFileSync(fp, 'utf8')); got = { dg, rec: a }; break; } catch (e) { /* 试下一条 */ }
          }
          if (!got) continue;
          const dg = got.dg;
          const valid = [];
          for (const st of (dg.students || [])) {
            if (st.absent) continue;
            const uid = String(st.id || st.name || '');
            const lost = new Set();
            for (const it of (st.lost_items || [])) {
              const loss = Number(it.lost != null ? it.lost : (it.loss != null ? it.loss : ((Number(it.full) || 0) - (Number(it.got) || 0)))) || 0;
              if (loss > 0) lost.add(String(it.no));
            }
            valid.push({ uid, lost });
          }
          const itemMap = {};
          for (const it of (dg.item_stats || [])) itemMap[String(it.no)] = { zero: Number(it.zero) || 0 };
          info[k] = { valid, itemMap, itemNos: Object.keys(itemMap), totalStudents: valid.length };
        }
        const mapNo = (no, itemNos) => {
          no = String(no);
          if (itemNos.indexOf(no) >= 0) return no;
          for (const k of itemNos) {
            const m = /^(\d+)\s*[-–—]\s*(\d+)$/.exec(k);
            if (m && Number(no) >= Number(m[1]) && Number(no) <= Number(m[2])) return k;
          }
          return null;
        };
        const build = (group, onlyExam) => {
          const perExam = {};
          for (const g of group) {
            const ck = String(g.classId || g.className || ''); const en = String(g.examName || '');
            if (onlyExam && en !== onlyExam) continue;
            const inf = info[ck + '|' + en]; if (!inf) continue;
            const mn = mapNo(g.no, inf.itemNos); if (!mn) continue;
            if (!perExam[en]) perExam[en] = new Set();
            perExam[en].add(mn);
          }
          const ens = Object.keys(perExam);
          if (!ens.length) return null;
          const lost = new Set(); const total = new Set(); let zero = 0; let merged = false; const mapped = [];
          for (const en of ens) {
            const inf = info[String(group[0].classId || group[0].className || '') + '|' + en]; if (!inf) continue;
            const nos = Array.from(perExam[en]);
            for (const s of inf.valid) {
              total.add(s.uid);
              for (const no of nos) { if (s.lost.has(no)) { lost.add(s.uid); break; } }
            }
            for (const no of nos) { zero += (inf.itemMap[no] || {}).zero || 0; if (/-/.test(no)) merged = true; mapped.push(en + ':' + no); }
          }
          return { lostStudents: lost.size, zero, totalStudents: total.size, real: true, merged, mapped: mapped.length };
        };
        const byClass = {};
        for (const [ck, cinfo] of classKeys) {
          const list = eb.filter((b) => String(b.classId || b.className || '') === ck);
          const exams = Array.from(new Set(list.map((b) => String(b.examName || '')).filter(Boolean)));
          const allGroups = new Map();
          for (const b of list) { const tp = String(b.topic || ('第' + b.no + '题')); if (!allGroups.has(tp)) allGroups.set(tp, []); allGroups.get(tp).push(b); }
          const topicsAll = {};
          for (const [tp, arr] of allGroups) { const st = build(arr, null); if (st) topicsAll[tp] = st; }
          const allTotal = new Set();
          for (const en of exams) { const inf = info[ck + '|' + en]; if (inf) for (const st of inf.valid) allTotal.add(st.uid); }
          const byExam = {};
          for (const en of exams) {
            const rows = list.filter((b) => String(b.examName || '') === en);
            const groups = new Map();
            for (const b of rows) { const tp = String(b.topic || ('第' + b.no + '题')); if (!groups.has(tp)) groups.set(tp, []); groups.get(tp).push(b); }
            const topics = {};
            for (const [tp, arr] of groups) { const st = build(arr, en); if (st) topics[tp] = st; }
            byExam[en] = { topics, totalStudents: (info[ck + '|' + en] || {}).totalStudents || 0 };
          }
          byClass[ck] = { id: cinfo.id || '', name: cinfo.name || '', all: { topics: topicsAll, totalStudents: allTotal.size }, byExam };
        }
        const outWeak = { ok: true, generatedAt: nowIso(), byClass };
        WEAK_CACHE.key = wkey; WEAK_CACHE.payload = outWeak;
        json(res, 200, outWeak);
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 160) }); }
    });

    add('/my-workbench/api/class/insight', ['GET'], async (req, res) => {
      try {
        const u = new URL(req.url, 'http://local');
        const classId = u.searchParams.get('classId') || '';
        const aid = String(u.searchParams.get('analysisId') || '');
        const { data } = readData(root());
        const cls = (data.classes || []).find((x) => x.id === classId) || null;
        if (!cls) { json(res, 200, { ok: true, found: false, reason: '班级不存在' }); return; }
        const list = (data.analyses || []).filter((a) => a.classId === classId || a.className === cls.name).sort((a, b) => ((Date.parse(b.createdAt || 0) || 0) - (Date.parse(a.createdAt || 0) || 0)));
        /* 指定 analysisId（最近分析点进来）优先；找不到再回退最新一次 */
        let rec = aid ? (list.find((a) => a.dir && existsSync(a.dir) && (String(a.id) === aid || String(a.dir) === aid)) || null) : null;
        if (!rec) rec = list.find((a) => a.dir && existsSync(a.dir));   /* 最新一次分析（按创建时间倒序） */
        if (!rec) {
          /* 记录被清过：按分析目录名（含班级名）找最近一次 */
          try {
            const abase = join(root(), 'teaching', 'my-workbench', 'analysis');
            const want = String(cls.name || '').replace(/\s+/g, '');
            const hit = readdirSync(abase).filter((n0) => n0.replace(/\s+/g, '').indexOf(want) >= 0).sort().pop();
            if (hit) {
              const mm = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(hit);
              const localDate = mm ? (mm[1] + '-' + mm[2] + '-' + mm[3] + ' ' + mm[4] + ':' + mm[5]) : '';
              rec = { id: 'dir:' + hit, className: cls.name, examName: '', createdAt: localDate || new Date(statSync(join(abase, hit)).mtime).toISOString(), dir: join(abase, hit) };
            }
          } catch { /* 忽略 */ }
        }
        if (!rec) { json(res, 200, { ok: true, found: false, className: cls.name }); return; }
        /* 自动同步：最新分析若还没同步过（旧记录/刚分析完），或错题库缺裁图/来源（旧版数据），把该班各次分析都同步好 */
        try {
          const ebCls = (data.errorBank || []).filter((b) => b.classId === cls.id || b.className === cls.name);
          const weakBank = ebCls.length > 0 && ebCls.some((b) => !b.image || !b.dir);
          if (!rec.at || !rec.name || !rec.syncedAt || rec.syncedAt !== rec.createdAt || weakBank) {
            let any0 = false;
            for (const r0 of list.slice().reverse()) {
              try { const sy0 = syncAnalysisDeliverables(root(), r0, cls); if (sy0 && sy0.ok) any0 = true; } catch { /* 忽略 */ }
            }
            if (any0) { try { const d3 = readData(root()).data; rec = (d3.analyses || []).find((x) => x.dir === rec.dir) || rec; } catch { /* 忽略 */ } }
          }
        } catch { /* 忽略 */ }
        const dir = rec.dir;
        /* 旧版答题卡目录命名错误（学科前缀/跨班学号缓存）自动修复，并重建本次报告/Excel，让预览和原图立即可见。 */
        try { wbEnsureAnswerSheetsRepaired(root(), rec, cls, data); } catch { /* 修复失败不阻断读取 */ }
        const pyF = join(dir, '_insight_dump.py');
        const outJ = join(dir, '_insight_dump.json');
        const code = String.raw`import sys, json, glob, os, base64
d = sys.argv[1]
out = {'xlsx': None, 'docx': None}
try:
    import openpyxl
    xs = sorted(glob.glob(os.path.join(d, '*诊断数据*.xlsx')) + glob.glob(os.path.join(d, '*.xlsx')))
    if xs:
        wb = openpyxl.load_workbook(xs[0], data_only=False)
        sheets = []
        for ws in wb.worksheets:
            rows = []
            for r in ws.iter_rows(values_only=True):
                rows.append(['' if v is None else str(v).strip() for v in r])
            links = {}
            try:
                for row in ws.iter_rows():
                    for c in row:
                        try:
                            if c.hyperlink:
                                tg = str(getattr(c.hyperlink, 'target', '') or '')
                                lc = str(getattr(c.hyperlink, 'location', '') or '')
                                if tg or lc:
                                    links[str(c.row - 1) + ':' + str(c.column - 1)] = {'t': tg, 'l': lc}
                        except Exception:
                            pass
            except Exception:
                pass
            images = []
            try:
                for im in getattr(ws, '_images', []):
                    fr = getattr(im.anchor, '_from', None)
                    if fr is None:
                        continue
                    try:
                        data = im._data()
                    except Exception:
                        continue
                    images.append({'r': int(fr.row), 'c': int(fr.col), 'src': 'data:image/jpeg;base64,' + base64.b64encode(data).decode('ascii')})
            except Exception:
                pass
            merges = []
            try:
                for m in ws.merged_cells.ranges:
                    merges.append([int(m.min_row) - 1, int(m.min_col) - 1, int(m.max_row) - 1, int(m.max_col) - 1])
            except Exception:
                pass
            sheets.append({'name': ws.title, 'rows': rows[:200], 'links': links, 'images': images[:200], 'merges': merges})
        out['xlsx'] = {'file': os.path.basename(xs[0]), 'sheets': sheets}
except Exception as e:
    out['xlsx_err'] = str(e)
try:
    from docx import Document
    ds = sorted(glob.glob(os.path.join(d, '*诊断报告*.docx')) + glob.glob(os.path.join(d, '*.docx')))
    if ds:
        doc = Document(ds[0])
        paras = [p.text.strip() for p in doc.paragraphs if p.text.strip()]
        tables = []
        for t in doc.tables[:4]:
            rows = []
            for r in t.rows:
                rows.append([c.text.strip() for c in r.cells])
            tables.append(rows[:12])
        out['docx'] = {'file': os.path.basename(ds[0]), 'paras': paras[:60], 'tables': tables}
except Exception as e:
    out['docx_err'] = str(e)
open(sys.argv[2], 'w', encoding='utf-8').write(json.dumps(out, ensure_ascii=False))`;
        /* 缓存：xlsx/docx 没有比 _insight_dump.json 更新时，直接复用现成 dump，不再每次重跑 Python */
        let needDump = true;
        try {
          if (existsSync(outJ)) {
            const outT = statSync(outJ).mtimeMs;
            const docT = readdirSync(dir).filter((n0) => /\.(xlsx|xlsm|docx)$/i.test(n0)).reduce((mx, n0) => Math.max(mx, statSync(join(dir, n0)).mtimeMs), 0);
            if (outT >= docT) needDump = false;
          }
        } catch (e0) { needDump = true; }
        let rr = { ok: true };
        if (needDump) {
          try { if (!existsSync(pyF) || readFileSync(pyF, 'utf8') !== code) writeFileSync(pyF, code, 'utf8'); } catch (e0) { /* 忽略 */ }
          rr = runPy([pyF, dir, outJ], dir);
        }
        let dump = null;
        try { dump = JSON.parse(readFileSync(outJ, 'utf8')); } catch { dump = null; }
        if (!dump && !needDump) {
          try { rr = runPy([pyF, dir, outJ], dir); dump = JSON.parse(readFileSync(outJ, 'utf8')); } catch (e0) { /* 忽略 */ }
        }
        let dateStr = String(rec.createdAt || '');
        try { const dt = new Date(rec.createdAt); if (!isNaN(dt.getTime())) { const pp = (n) => String(n).padStart(2, '0'); dateStr = dt.getFullYear() + '-' + pp(dt.getMonth() + 1) + '-' + pp(dt.getDate()) + ' ' + pp(dt.getHours()) + ':' + pp(dt.getMinutes()); } } catch { /* 忽略 */ }
                /* 计算班级整体学情概括（基于最近一次分析的 diagnosis.json） */
        let overview = null;
        try {
          const dg0 = JSON.parse(readFileSync(join(dir, 'diagnosis.json'), 'utf8'));
          const cs0 = dg0.class_stats || {};
          const st0 = (dg0.students || []).filter((x) => x.total != null);
          const sorted0 = st0.slice().sort((a, b) => Number(b.total) - Number(a.total));
          const weakTopics0 = (dg0.topic_stats || []).filter((t) => t.rate != null).slice().sort((a, b) => a.rate - b.rate).slice(0, 6);
          const weakItems0 = (dg0.item_stats || []).filter((i) => i.rate != null && i.rate <= 0.75).slice().sort((a, b) => a.rate - b.rate).slice(0, 8);
          const top5 = sorted0.slice(0, 5).map((x) => ({ name: x.name, total: x.total }));
          const low5 = sorted0.slice(-5).reverse().map((x) => ({ name: x.name, total: x.total }));
          const pct = (v) => (v == null ? '—' : (Math.round(v * 1000) / 10) + '%');
          const actualFull = Number((dg0.exam || {}).full_score || cs0.full_score) || 150;
          const one = (x) => Math.round(Number(x) * 10) / 10;
          const fullQ = actualFull / 150;
          const bandCuts = [one(130 * fullQ), one(120 * fullQ), one(110 * fullQ), one(90 * fullQ)];
          const bandList = [
            { key: 'red', label: '≥' + bandCuts[0] + ' 分', color: '#E5484D' },
            { key: 'yellow', label: bandCuts[1] + '–' + bandCuts[0] + ' 分', color: '#E8A33D' },
            { key: 'blue', label: bandCuts[2] + '–' + bandCuts[1] + ' 分', color: '#4C7DF0' },
            { key: 'gray', label: bandCuts[3] + '–' + bandCuts[2] + ' 分', color: '#8A94A6' },
            { key: 'pink', label: bandCuts[3] + ' 分以下', color: '#EE7DA2' },
          ].map((b) => ({ label: b.label, color: b.color, count: Number((cs0.bands || {})[b.key] || 0) }));
          const sentences = [];
          if (cs0.present != null) {
            sentences.push('本次考试参考 ' + cs0.present + ' 人，平均分 ' + (cs0.avg != null ? cs0.avg : '—') + ' 分（满分 ' + actualFull + ' 分），最高分 ' + (cs0.max != null ? cs0.max : '—') + ' 分，最低分 ' + (cs0.min != null ? cs0.min : '—') + ' 分，中位数 ' + (cs0.median != null ? cs0.median : '—') + ' 分；及格率（≥' + (cs0.pass_line != null ? cs0.pass_line : one(actualFull * 0.6)) + ' 分）' + (cs0.pass_rate != null ? cs0.pass_rate + '%' : '—') + '，优秀率（≥' + (cs0.good_line != null ? cs0.good_line : one(actualFull * 0.8)) + ' 分）' + (cs0.good_rate != null ? cs0.good_rate + '%' : '—') + '。');
            const bs = bandList.map((b) => b.label + ' ' + b.count + ' 人').join('，');
            sentences.push('分数段分布：' + bs + '。');
          }
          if (weakTopics0.length) sentences.push('相对薄弱的考点：' + weakTopics0.map((t) => t.topic + '（得分率 ' + pct(t.rate) + '）').join('、') + '。');
          if (weakItems0.length) sentences.push('得分率偏低的题目：' + weakItems0.map((i) => '第 ' + i.no + ' 题（' + (i.type || '') + '·' + (i.topic || '') + '，得分率 ' + pct(i.rate) + '）').join('；') + '。');
          if (low5.length) sentences.push('需要重点关注的同学：' + low5.map((x) => x.name + '（' + x.total + ' 分）').join('、') + '。');
          if (top5.length) sentences.push('表现较好的同学：' + top5.map((x) => x.name + '（' + x.total + ' 分）').join('、') + '。');
          const examTitle = rec.examName || (dump && dump.docx && dump.docx.paras && dump.docx.paras[0]) || '';
          overview = {
            examName: examTitle,
            stats: { n: cs0.present, avg: cs0.avg, max: cs0.max, min: cs0.min, median: cs0.median, passRate: cs0.pass_rate, goodRate: cs0.good_rate },
            bands: bandList,
            weakTopics: weakTopics0.map((t) => ({ topic: t.topic, rate: t.rate, full: t.full })),
            weakItems: weakItems0.map((i) => ({ no: i.no, type: i.type, topic: i.topic, rate: i.rate })),
            topStudents: top5,
            lowStudents: low5,
            sentences,
          };
        } catch { overview = null; }
        /* 个人练习交付物：最近一次分析的「补弱练习-姓名.docx」清单（分析/重建练习后自动更新到页面） */
        let practice = { dir: '', files: [], count: 0, examName: rec.examName || '', at: rec.syncedAt || rec.createdAt || '' };
        try {
          const pdir = join(dir, 'practice');
          const pref = join(pdir, '个人练习');
          const bdir = existsSync(pref) ? pref : pdir;
          if (existsSync(bdir)) {
            const fl = [];
            for (const fn of readdirSync(bdir)) {
              if (!/^补弱练习-.*\.docx$/i.test(fn)) continue;
              const fp = join(bdir, fn);
              let st = null;
              try { st = statSync(fp); } catch { st = null; }
              fl.push({ name: fn.replace(/^补弱练习-/, '').replace(/\.docx$/i, ''), file: fn, path: fp, size: st ? st.size : 0, mtime: st ? new Date(st.mtimeMs).toISOString() : '' });
            }
            fl.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
            let manAt = '';
            try { const mf0 = JSON.parse(readFileSync(join(pdir, 'manifest.json'), 'utf8')); manAt = String(mf0.generated_at || mf0.at || ''); } catch { /* 忽略 */ }
            practice = { dir: bdir, files: fl, count: fl.length, examName: rec.examName || '', at: rec.syncedAt || rec.createdAt || '', manifestAt: manAt };
          }
        } catch (e0) { practice = { dir: '', files: [], count: 0, error: String((e0 && e0.message) || e0).slice(0, 80) }; }
        json(res, 200, { ok: true, found: true, analysis: { id: rec.id, examName: rec.examName, date: dateStr, dir }, dump, overview, practice });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 160) }); }
    });

    /* 班级最近一次分析（用于页面重新打开/任务完成后恢复结果） */
    add('/my-workbench/api/analysis/latest', ['GET'], async (req, res) => {
      try {
        const u = new URL(req.url, 'http://local');
        const classId = u.searchParams.get('classId') || '';
        const subjectQ = wbNormSubject(u.searchParams.get('subject') || '', '');
        const { data } = readData(root());
        const cls = (data.classes || []).find((c) => c.id === classId) || null;
        /* classId 为空时表示“当前这次分析（不限定班级）”——页面已不显示班级选择，班级由报表文件名自动识别 */
        const run0 = data.analysisRunning;
        /* 只有本进程任务在跑、或标记还很新时才认为“正在分析”；服务重启后的陈旧标记直接忽略 */
        const runFresh = !!(run0 && (ANALYSIS_JOB_ACTIVE || !run0.startedAt || (Date.now() - Number(run0.startedAt || 0) < 45 * 1000)));
        if (run0 && runFresh && (!cls || run0.classId === cls.id || run0.className === cls.name) && (!subjectQ || wbNormSubject(run0.subject || '数学', '数学') === subjectQ) && (Date.now() - Number(run0.startedAt || 0) < 30 * 60 * 1000)) {
          json(res, 200, { ok: true, found: false, running: true, classId: run0.classId || '', className: run0.className || '', subject: wbNormSubject(run0.subject || '数学', '数学'), startedAt: run0.startedAt, examName: run0.examName || '', steps: Array.isArray(run0.steps) ? run0.steps : [] });
          return;
        }
        let rec = (data.analyses || []).filter((a) => (cls ? (a.classId === cls.id || a.className === cls.name) : true))
          .filter((a) => !subjectQ || wbNormSubject(a.subject || '数学', '数学') === subjectQ)
          .sort((a, b) => ((Date.parse(b.createdAt || 0) || 0) - (Date.parse(a.createdAt || 0) || 0)))
          .find((a) => a.dir && existsSync(a.dir));
        if (!rec && cls) {
          try {
            const abase = join(root(), 'teaching', 'my-workbench', 'analysis');
            const want = String(cls.name || '').replace(/\s+/g, '');
            const cands = readdirSync(abase).filter((n0) => n0.replace(/\s+/g, '').indexOf(want) >= 0).sort().reverse();
            for (const hit of cands) {
              const dd0 = join(abase, hit);
              /* 目录名看不出学科；必须按本目录的 analysis-meta / scores 学科匹配，绝不能用数学旧目录冒充英语结果。 */
              if (subjectQ) {
                let sj0 = '';
                try { sj0 = String((JSON.parse(readFileSync(join(dd0, 'analysis-meta.json'), 'utf8')) || {}).subject || ''); } catch { /* 忽略 */ }
                if (!sj0) { try { sj0 = String(((JSON.parse(readFileSync(join(dd0, 'scores.json'), 'utf8')) || {}).exam || {}).subject || ''); } catch { /* 忽略 */ } }
                if (wbNormSubject(sj0 || '数学', '数学') !== subjectQ) continue;
              }
              const mm = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(hit);
              rec = { id: 'dir:' + hit, classId: cls.id, className: cls.name, examName: '', dir: dd0, status: 'done', steps: [], subject: subjectQ || '数学', createdAt: mm ? (mm[1] + '-' + mm[2] + '-' + mm[3] + 'T' + mm[4] + ':' + mm[5] + ':00') : new Date().toISOString() };
              break;
            }
          } catch { /* 忽略 */ }
        }
        const le0 = data.lastAnalysisError;
        let errRecent = null;
        if (le0 && (Date.now() - Number(le0.at || 0) < 25 * 60 * 1000)) {
          const leSubj = wbNormSubject(le0.subject || '数学', '数学');
          const sameCls = !cls || !le0.classId && !le0.className || le0.classId === cls.id || le0.className === cls.name;
          if (sameCls && (!subjectQ || leSubj === subjectQ)) errRecent = le0;
        }
        /* 本次失败时间晚于旧的同名旧分析 → 必须把真实错误交给页面，不能拿旧记录把失败掩盖成“没有产生结果”。 */
        if (errRecent && (!rec || Number(errRecent.at || 0) > (Date.parse(rec.createdAt || 0) || 0))) {
          json(res, 200, { ok: true, found: false, error: errRecent });
          return;
        }
        if (!rec) {
          json(res, 200, { ok: true, found: false, error: null });
          return;
        }
        let answerCount = Number(rec.answerCount) || 0;
        try { const sd0 = join(rec.dir, 'sheets'); if (existsSync(sd0)) answerCount = readdirSync(sd0, { withFileTypes: true }).filter((e0) => e0.isDirectory()).length; } catch { /* 忽略 */ }
        let metaRec = {};
        try { metaRec = JSON.parse(readFileSync(join(rec.dir, 'analysis-meta.json'), 'utf8')) || {}; } catch { metaRec = {}; }
        let filesRec = []; try { filesRec = readdirSync(rec.dir); } catch { /* 忽略 */ }
        const subjectRec = wbNormSubject(metaRec.subject || rec.subject || '', '') || '数学';
        const docxRec = String(metaRec.docx || rec.reportDocx || filesRec.find((n) => /诊断报告\.docx$/.test(n)) || '');
        const xlsxRec = String(metaRec.xlsx || rec.reportXlsx || filesRec.find((n) => /诊断数据\.xlsx$/.test(n)) || '');
        const variantDocRec = String(metaRec.variantDoc || rec.variantDoc || (existsSync(join(rec.dir, 'practice', '同类型变式题组-教师版.docx')) ? 'practice\\同类型变式题组-教师版.docx' : ''));
        json(res, 200, { ok: true, found: true, running: false, analysis: { id: rec.id, classId: rec.classId, className: rec.className, examName: rec.examName, date: rec.createdAt, status: rec.status || 'done', dir: rec.dir, steps: rec.steps || [], answerCount, subject: subjectRec, docxName: docxRec, xlsxName: xlsxRec, variantDoc: variantDocRec } });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 140) }); }
    });

    /* 下载最近一次分析的 Excel / Word 原文件 */
    add('/my-workbench/api/analysis/file', ['GET'], async (req, res) => {
      try {
        const u = new URL(req.url, 'http://local');
        const classId = u.searchParams.get('classId') || '';
        const kind = String(u.searchParams.get('kind') || 'xlsx');
        const aid = String(u.searchParams.get('analysisId') || '');
        const { data } = readData(root());
        const cls = (data.classes || []).find((x) => x.id === classId) || null;
        /* 直接下载/打开报告前，若存在旧版答题卡目录命名问题先自动修复并重建。 */
        try { const fixRec = (data.analyses || []).find((a0) => a0.dir && existsSync(a0.dir) && ((aid && (String(a0.id) === aid || String(a0.dir) === aid)) || (!aid && a0.dir === latestDirForClass(cls)))); if (fixRec) wbEnsureAnswerSheetsRepaired(root(), fixRec, cls, data); } catch { /* 忽略 */ }
        if (!cls) { res.statusCode = 404; res.end('class not found'); return; }
        let dir = '';
        if (aid) { const recA = (data.analyses || []).find((a) => a.dir && existsSync(a.dir) && (String(a.id) === aid || String(a.dir) === aid)); if (recA) dir = recA.dir; }
        if (!dir) dir = latestDirForClass(cls);
        if (!dir) { res.statusCode = 404; res.end('no analysis'); return; }
        const all = readdirSync(dir);
        const fname = kind === 'docx' ? all.find((n) => /诊断报告\.docx$/.test(n)) : all.find((n) => /诊断数据\.xlsx$/.test(n));
        if (!fname) { res.statusCode = 404; res.end('file not found'); return; }
        const buf = readFileSync(join(dir, fname));
        res.statusCode = 200;
        res.setHeader('Content-Type', kind === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(fname));
        res.end(buf);
      } catch (e) { res.statusCode = 500; res.end(String((e && e.message) || e)); }
    });

    /* 分析产物内联访问：图片/PDF 直接看；Word 练习先转成网页预览，再一键用 WPS 打开 */
    /* 该班所有分析目录（最新的排最前）——查看原图/Word/Excel/预览一律按最新分析，避免错拿旧考试的文件 */
    function analysisDirsForClass(cls) {
      try {
        const out = [];
        const { data } = readData(root());
        const recs = (data.analyses || []).filter((a) => a.classId === cls.id || a.className === cls.name).sort((a, b) => ((Date.parse(b.createdAt || 0) || 0) - (Date.parse(a.createdAt || 0) || 0)));
        for (const a of recs) { if (a.dir && existsSync(a.dir) && out.indexOf(a.dir) < 0) out.push(a.dir); }
        try {
          const abase = join(root(), 'teaching', 'my-workbench', 'analysis');
          const want = String(cls.name || '').replace(/\s+/g, '');
          for (const n of readdirSync(abase).filter((n0) => n0.replace(/\s+/g, '').indexOf(want) >= 0).sort().reverse()) {
            const d0 = join(abase, n);
            if (existsSync(d0) && out.indexOf(d0) < 0) out.push(d0);
          }
        } catch { /* 忽略 */ }
        return out;
      } catch { return []; }
    }
    function latestDirForClass(cls) {
      const list = analysisDirsForClass(cls);
      return list.length ? list[0] : '';
    }
    add('/my-workbench/api/analysis/serve', ['GET'], async (req, res) => {
      try {
        const u = new URL(req.url, 'http://local');
        const classId = u.searchParams.get('classId') || '';
        const rel = String(u.searchParams.get('path') || '');
        const dl = u.searchParams.get('download') === '1';
        const { data } = readData(root());
        const cls = (data.classes || []).find((x) => x.id === classId) || null;
        if (!cls) { res.statusCode = 404; res.end('class not found'); return; }
        const dirs0 = analysisDirsForClass(cls);
        if (!dirs0.length) { res.statusCode = 404; res.end('no analysis'); return; }
        let target = ''; let okPath = false;
        for (const d0 of dirs0) {
          const t0 = resolve(/^[A-Za-z]:[\\/]/.test(rel) ? rel : join(d0, rel));
          const b0 = resolve(d0);
          if (wbIsInside(d0, t0) && existsSync(t0)) { target = t0; okPath = true; break; }
        }
        if (!okPath || !target) { res.statusCode = 404; res.end('file not found'); return; }
        const ext = (target.split('.').pop() || '').toLowerCase();
        const mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', json: 'application/json', txt: 'text/plain; charset=utf-8' }[ext] || 'application/octet-stream';
        res.statusCode = 200;
        res.setHeader('Content-Type', mime);
        if (dl) res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(basename(target)));
        res.end(readFileSync(target));
      } catch (e) { res.statusCode = 500; res.end(String((e && e.message) || e)); }
    });
    add('/my-workbench/api/analysis/doc', ['GET'], async (req, res) => {
      try {
        const u = new URL(req.url, 'http://local');
        const classId = u.searchParams.get('classId') || '';
        const rel = String(u.searchParams.get('path') || '');
        const { data } = readData(root());
        const cls = (data.classes || []).find((x) => x.id === classId) || null;
        if (!cls) { json(res, 200, { ok: false, reason: '班级不存在' }); return; }
        const dirs0 = analysisDirsForClass(cls);
        if (!dirs0.length) { json(res, 200, { ok: false, reason: '还没有分析结果' }); return; }
        let dir = ''; let target = '';
        for (const d0 of dirs0) {
          const t0 = resolve(/^[A-Za-z]:[\\/]/.test(rel) ? rel : join(d0, rel));
          const b0 = resolve(d0);
          if (wbIsInside(d0, t0) && existsSync(t0)) { dir = d0; target = t0; break; }
        }
        if (!dir || !target) { json(res, 200, { ok: false, reason: '文件不存在：' + rel }); return; }
        const pyF = join(dir, '_doc_preview.py');
        const outJ = join(dir, '_doc_preview.json');
        writeFileSync(pyF, "import sys, json, base64, os, html\nfrom docx import Document\nfrom docx.oxml.ns import qn\npath = sys.argv[1]\nout = {'ok': False}\ntry:\n    doc = Document(path)\n    rels = doc.part.related_parts\n    parts = []\n    for child in doc.element.body.iterchildren():\n        if child.tag == qn('w:p'):\n            imgs = []\n            for blip in child.findall('.//' + qn('a:blip')):\n                rid = blip.get(qn('r:embed'))\n                if rid and rid in rels:\n                    try:\n                        imgs.append('data:image/png;base64,' + base64.b64encode(rels[rid].blob).decode('ascii'))\n                    except Exception:\n                        pass\n            txt = ''.join((t.text or '') for t in child.iter(qn('w:t'))).strip()\n            if txt:\n                parts.append('<p>' + html.escape(txt) + '</p>')\n            for im in imgs:\n                parts.append('<div class=\"imgwrap\"><img src=\"' + im + '\"/></div>')\n        elif child.tag == qn('w:tbl'):\n            rows_html = []\n            for tr in child.findall(qn('w:tr')):\n                cells_html = []\n                for tc in tr.findall(qn('w:tc')):\n                    ct = ''.join((t.text or '') for t in tc.iter(qn('w:t'))).strip()\n                    cells_html.append('<td>' + html.escape(ct) + '</td>')\n                rows_html.append('<tr>' + ''.join(cells_html) + '</tr>')\n            parts.append('<table class=\"tbl\">' + ''.join(rows_html) + '</table>')\n    out = {'ok': True, 'html': ''.join(parts), 'name': os.path.basename(path), 'abs': os.path.abspath(path)}\nexcept Exception as e:\n    out = {'ok': False, 'reason': str(e)[:200]}\njson.dump(out, open(sys.argv[2], 'w', encoding='utf-8'), ensure_ascii=False)", 'utf8');
        const rr = runPy([pyF, target, outJ], dir);
        let out = null;
        try { out = JSON.parse(readFileSync(outJ, 'utf8')); } catch { out = null; }
        if (!out || !out.ok) { json(res, 200, { ok: false, reason: '文档预览失败：' + String((out && out.reason) || (rr && rr.out) || '').slice(0, 160) }); return; }
        json(res, 200, { ok: true, name: out.name, abs: out.abs, html: out.html });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 160) }); }
    });
    /* 重新生成补弱练习（补齐变式后不必重跑整个分析） */
    add('/my-workbench/api/analysis/rebuild-practice', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const classId = String(b.classId || '');
        const { data } = readData(root());
        let dir0 = String(b.dir || '');
        let cls = (data.classes || []).find((c) => c.id === classId) || null;
        let rec = null;
        if (dir0 && existsSync(dir0)) {
          rec = (data.analyses || []).find((a) => a.dir === dir0) || null;
        } else {
          dir0 = '';
          rec = (data.analyses || []).filter((a) => (cls ? (a.classId === classId || a.className === cls.name) : true)).sort((a, bb) => ((Date.parse(a.createdAt || 0) || 0) - (Date.parse(bb.createdAt || 0) || 0))).find((a) => a.dir && existsSync(a.dir));
        }
        if (!cls && rec) cls = (data.classes || []).find((c) => c.id === rec.classId || c.name === rec.className) || null;
        if (!cls) { json(res, 200, { ok: false, reason: '找不到这次分析的班级' }); return; }
        let dir = dir0 || (rec ? rec.dir : '');
        if (!dir) {
          const abase = join(root(), 'teaching', 'my-workbench', 'analysis');
          const want = String(cls.name || '').replace(/\s+/g, '');
          const hit = readdirSync(abase).filter((n0) => n0.replace(/\s+/g, '').indexOf(want) >= 0).sort().pop();
          if (hit) dir = join(abase, hit);
        }
        if (!dir) { json(res, 200, { ok: false, reason: '还没有分析结果，先跑一次成绩分析' }); return; }
        const sk = join(root(), 'teaching', 'my-workbench', 'skills', 'junior-math-score-diagnosis', 'scripts');
        const plat = classDisplayName(cls.name);
        let examName = String((rec && rec.examName) || '').trim();
        if (!examName) { try { examName = String((JSON.parse(readFileSync(join(dir, 'diagnosis.json'), 'utf8')).exam || {}).name || '').trim(); } catch { /* 忽略 */ } }
        if (!existsSync(join(dir, 'variants.json'))) {
          const vg = findGlobalVariant(examName);
          if (vg && existsSync(vg)) copyFileSync(vg, join(dir, 'variants.json'));
        }
        /* 自愈：老流程若缺原题裁图，点“重新生成补弱练习”时先自动准备 OCR/重新裁原卷，再重建 originals.json。 */
        try {
          let dgR = null; try { dgR = JSON.parse(readFileSync(join(dir, 'diagnosis.json'), 'utf8')); } catch { dgR = null; }
          const missingCropNos = [];
          for (const itR of (dgR && dgR.item_stats || [])) {
            const noR = String(itR.no); if (!existsSync(join(dir, 'crops', 'q' + noR + '.png'))) missingCropNos.push(noR);
          }
          if (missingCropNos.length) {
            const crR = ensureAnalysisCropsForRetry(root(), dir, rec, examName);
            const still = [];
            for (const noR of missingCropNos) if (!existsSync(join(dir, 'crops', 'q' + noR + '.png'))) still.push(noR);
            if (!crR.ok || still.length) {
              json(res, 200, { ok: false, missing: false, reason: '原题裁图未生成：' + (crR.reason || ('仍缺第' + still.join('、') + '题')) + '（可再次点“重新生成补弱练习”重试）' });
              return;
            }
          }
          if (dgR && Array.isArray(dgR.item_stats) && dgR.item_stats.length) {
            let ocr0R = {}; try { ocr0R = JSON.parse(readFileSync(join(dir, 'ocr-text.json'), 'utf8')); } catch { ocr0R = {}; }
            const orgR = {};
            for (const itR of dgR.item_stats) {
              const noR = String(itR.no); const cpR = join(dir, 'crops', 'q' + noR + '.png');
              orgR[noR] = { type: itR.type || '', full: itR.full || 0, stem: '第 ' + noR + ' 题（原卷原题）', answer: '', analysis: '', figure: existsSync(cpR) ? cpR : '', ocr: String(ocr0R[noR] || '').slice(0, 300) };
            }
            writeFileSync(join(dir, 'originals.json'), JSON.stringify({ exam: examName || '', items: orgR }, null, 1), 'utf8');
          }
        } catch (eCropR) { json(res, 200, { ok: false, missing: false, reason: '原题裁图修复失败：' + String((eCropR && eCropR.message) || eCropR).slice(0, 150) }); return; }
        /* 变式不齐（缺某些失分单元）时：自动开 AI 会话补齐并等它写完；仍缺则报明缺哪几题 */
        try {
          let mvR = missingVariantUnits(dir);
          if (mvR.miss.length) {
            const evR = await ensureVariants(ctx, dir, examName, cls.name || '');
            mvR = missingVariantUnits(dir);
            if (mvR.miss.length) { json(res, 200, { ok: false, missing: true, reason: '缺变式：' + mvR.miss.map((u) => '第' + u.no + '题').join('、') + '（已自动发起补齐，稍后再点一次「重新生成补弱练习」）' }); return; }
          }
        } catch { /* 忽略 */ }
        const weakDir = join(dir, 'practice', '个人练习');
        const bankArgs = readdirSync(dir).filter((n0) => /^bank-spec-\d+\.json$/.test(n0)).map((n0) => join(dir, n0));
        const pkgArgs = [join(sk, 'build_student_practice.py'), '--diag', join(dir, 'diagnosis.json')];
        if (bankArgs.length) pkgArgs.push('--banks', ...bankArgs); /* 无题库不伪装成 diagnosis.json，直接走原题+变式 */
        pkgArgs.push('--originals', join(dir, 'originals.json'), '--variants', join(dir, 'variants.json'), '--a3', '--class-name', plat, '--exam-name', examName || '本次考试', '--out-dir', weakDir, '--manifest', join(dir, 'practice', 'manifest.json'), '--specs-out', join(dir, 'practice', 'specs.json'));
        if (existsSync(join(dir, '错题库'))) pkgArgs.push('--cards-root', join(dir, '错题库'));
        const wr = runPy(pkgArgs, dir);
        const rpDocs = (function () { try { return readdirSync(weakDir).filter((f) => /^补弱练习-.*\.docx$/.test(f)).length; } catch { return 0; } })();
        if (!(wr.ok && rpDocs > 0)) {
          json(res, 200, { ok: false, missing: /缺原题或变式/.test(String(wr.out || '')), reason: summarizePracticeOut(wr && wr.out) || '补弱练习生成失败' });
          return;
        }
        try {
          for (const fn1 of readdirSync(weakDir)) {
            if (/^补弱练习-.*\.docx$/.test(fn1)) { try { copyFileSync(join(weakDir, fn1), join(dir, 'practice', fn1)); } catch { /* 忽略 */ } }
          }
        } catch { /* 忽略 */ }
        try {
          const raw = existsSync(join(dir, 'raw')) ? readdirSync(join(dir, 'raw')) : [];
          const sr = raw.find((n0) => /综合成绩表.*\.xlsx$/i.test(n0));
          const rArgs = [join(sk, 'build_report.py'), '--diag', join(dir, 'diagnosis.json'), '--out-docx', join(dir, '数学成绩诊断报告.docx'), '--out-xlsx', join(dir, '数学成绩诊断数据.xlsx')];
          if (sr) rArgs.push('--school-rank', join(dir, 'raw', sr));
          if (existsSync(join(dir, 'practice', 'manifest.json'))) rArgs.push('--practice-manifest', join(dir, 'practice', 'manifest.json'));
          if (existsSync(join(dir, 'sheets')) && readdirSync(join(dir, 'sheets')).length) rArgs.push('--answer-dir', join(dir, 'sheets'));
          try { const pv0 = findPrevAnalysis(data, cls, dir, examName); for (const x1 of prevCompareArgs(pv0)) rArgs.push(x1); } catch { /* 忽略 */ }
          runPy(rArgs, dir);
        } catch { /* 忽略 */ }
        let nw = 0;
        try { nw = Object.keys(JSON.parse(readFileSync(join(weakDir, 'manifest.json'), 'utf8'))).length; } catch { nw = 0; }
        try {
          const fresh = readData(root()).data;
          const rr = (fresh.analyses || []).find((a) => a.dir === dir);
          if (rr) {
            rr.steps = (rr.steps || []).map((x) => x.key === 'practice' ? { ...x, status: 'done', detail: '每人补弱练习已生成（' + nw + ' 份，A3 双栏；原题=原卷裁图）', at: nowIso() } : x);
            rr.status = 'done';
            save(fresh);
            /* 补弱练习重建完成 → 再次自动同步整体学情/名单/错题库 */
            try { syncAnalysisDeliverables(root(), rr, cls); } catch { /* 忽略 */ }
          }
        } catch { /* 忽略 */ }
        json(res, 200, { ok: true, n: nw, dir });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 160) }); }
    });
    /* 多班对比页：整年级质量分析报告产物（Word/Excel/PPT），供打开/下载 */
    add('/my-workbench/api/grade-reports', ['GET'], (req, res) => {
      try { json(res, 200, { ok: true, reports: gradeReports(root()) }); }
      catch (e) { json(res, 200, { ok: false, reports: [], reason: String((e && e.message) || e) }); }
    });
    /* 多班对比页「生成质量分析报告」：用当前整年级的小题得分表生成 Word / Excel / PPT。
       上传成绩包里有四率表时，先生成班级任课老师映射，再写进报告数据。 */
    add('/my-workbench/api/grade-reports/generate', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const examName = String(b.examName || '').trim();
        const cand = Array.from(new Set((Array.isArray(b.examNames) ? b.examNames : [examName]).map((x) => String(x || '').trim()).filter(Boolean)));
        if (!examName && !cand.length) { json(res, 200, { ok: false, reason: '请先选择要生成报告的考试' }); return; }
        const normName = (s) => String(s || '').replace(/[\s.。·•_\-—–/\\:：;；]/g, '').toLowerCase();
        const wanted = new Set(cand.concat([examName]).map(normName));
        try { await autoImportFourRate(); } catch { /* 后面仍可用已填老师生成 */ }
        const { data } = readData(root());
        const subject = wbNormSubject(b.subject || (data.settings.profile || {}).subject || '数学', '数学');
        /* 只生成用户所在年级：不跨年级、不把其他年级放进同一份报告。 */
        const grade = wbResolveUserGrade(root(), { grade: b.grade, classId: b.classId, className: b.className, examName, examNames: cand, classNames: b.classNames });
        if (!grade) { json(res, 200, { ok: false, reason: '无法确定您所在年级。请先在「个人资料」填写年级或选择任教班级，再生成报告（只分析本年级，不跨年级）' }); return; }
        const ans = (data.analyses || []).filter((a) => wanted.has(normName(a.examName))).sort((a, b2) => String(b2.at || b2.createdAt || '').localeCompare(String(a.at || a.createdAt || '')));
        let sourceFile = '';
        for (const a of ans) {
          const fsx = (a.files || []).slice();
          const pref = fsx.filter((f) => /小题得分表/.test(String(f.name || f.path)) && String(f.path || f.name || '').indexOf(subject) >= 0);
          const school = pref.find((f) => String(f.path || '').indexOf('学校报表') >= 0);
          if (school || pref[0]) { sourceFile = String((school || pref[0]).path || ''); break; }
        }
        if (!sourceFile || !existsSync(sourceFile)) { json(res, 200, { ok: false, reason: '这次成绩分析的上传记录里没有找到整年级「' + subject + '」的「小题得分表」。请确认成绩包里包含学校报表的' + subject + '小题得分表后再试。' }); return; }
        const cut = sourceFile.search(/[\\/](学校报表|班级报表)[\\/]/);
        const reportRoot = cut >= 0 ? sourceFile.slice(0, cut) : dirname(dirname(dirname(sourceFile)));
        const scriptsDir = join(WB_PLUGIN_DIR, 'assets', 'skills', 'junior-math-score-diagnosis', 'scripts');
        const prep = join(scriptsDir, 'prepare_grades.py');
        const builder = join(scriptsDir, 'build_grade_report.py');
        if (!existsSync(prep) || !existsSync(builder)) { json(res, 200, { ok: false, reason: '报告生成脚本缺失，请重新安装/更新工作台' }); return; }
        const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
        const work = join(root(), 'teaching', 'my-workbench', 'tmp', 'grade-report-' + stamp);
        mkdirSync(work, { recursive: true });
        const prepArgs = [prep, '--src', reportRoot, '--subject', subject, '--out', work, '--exam', examName || (ans[0] && ans[0].examName) || '本次考试', '--force', '--grades', grade];
        let rp = runPy(prepArgs, work);
        if (!rp.ok) { json(res, 200, { ok: false, reason: '整年级成绩整理失败：' + String(rp.out || '').slice(-240) }); return; }
        /* 兜底：即使解析脚本多写出别的年级，也绝不进入后续报告。 */
        const scoreFiles = readdirSync(work).filter((f) => /^scores-.+\.json$/.test(f) && f.indexOf(grade) >= 0);
        if (!scoreFiles.length) { json(res, 200, { ok: false, reason: '成绩包里没有找到「' + grade + '」可用的整年级小题得分表（只生成您所在年级，不跨年级；' + String(rp.out || '').slice(-120) + '）' }); return; }
        let teacherFilled = 0;
        for (const sf of scoreFiles) {
          const sfPath = join(work, sf);
          let sd; try { sd = JSON.parse(readFileSync(sfPath, 'utf8')); } catch { continue; }
          for (const st of (sd.students || [])) {
            const cls = (data.classes || []).find((c) => sameClass(c.name, st.class));
            const tname = cls ? String(cls.teacher || '').trim() : '';
            if (tname) { st.teacher = tname; teacherFilled++; }
          }
          writeFileSync(sfPath, JSON.stringify(sd, null, 2), 'utf8');
        }
        const safeName = (examName || '本次考试').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_');
        const outDir = join(root(), 'teaching', 'my-workbench', 'grade-reports', '质量分析报告-' + safeName);
        mkdirSync(outDir, { recursive: true });
        for (const f of readdirSync(outDir)) if (/\.(docx|xlsx|pptx)$/i.test(f)) rmSync(join(outDir, f), { force: true });
        const rb = runPy([builder, '--data-dir', work, '--out-dir', outDir, '--title', examName || '本次考试', '--prefix', '质量分析报告', '--grades', grade], work);
        if (!rb.ok) { json(res, 200, { ok: false, reason: '报告生成失败：' + String(rb.out || '').slice(-240) }); return; }
        const made = readdirSync(outDir).filter((f) => /\.(docx|xlsx|pptx)$/i.test(f));
        if (!made.some((f) => /\.pptx$/i.test(f))) { json(res, 200, { ok: false, reason: '没有生成 PPT：' + String(rb.out || '').slice(-240) }); return; }
        json(res, 200, { ok: true, dir: outDir, files: made, teacherFilled, grade, reports: gradeReports(root()) });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 240) }); }
    });
    add('/my-workbench/api/runtime/status', ['GET'], (req, res) => {
      try { json(res, 200, { ok: true, runtime: wbRuntimeView() }); } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 140) }); }
    });
    /* 所有者私有运营面板：安装数来自匿名安装计数（每个工作区首次启动 1 次），下载数来自 GitHub Release 公开下载计数。
       普通用户没有本机 owner 文件：本接口 403，前端也不渲染入口；不向用户展示。 */
    add('/my-workbench/api/owner/stats', ['GET'], async (req, res) => {
      if (!wbIsOwner()) { json(res, 403, { ok: false, reason: '仅平台所有者可见' }); return; }
      try {
        const out = { ok: true, generatedAt: nowIso(), ownerName: '', installs: null, downloads: { totalVersioned: 0, alias: 0, byVersion: [], currentVersion: '', currentVersionDownloads: null } };
        try { const of = JSON.parse(readFileSync(wbOwnerFile(), 'utf8')); out.ownerName = String((of && of.name) || ''); } catch { /* 忽略 */ }
        let curVer = ''; try { curVer = String((JSON.parse(readFileSync(join(WB_PLUGIN_DIR, 'package.json'), 'utf8')) || {}).version || ''); } catch { /* 忽略 */ }
        out.downloads.currentVersion = curVer;
        const ci = await wbFetchJsonTimeout(WB_INSTALL_COUNTER_BASE + '/get/' + WB_INSTALL_COUNTER_KEY, 7000);
        if (ci.ok && ci.json && typeof ci.json.value === 'number') out.installs = ci.json.value;
        else if (ci.status === 404) out.installs = 0;
        else { out.installsError = '计数服务暂不可用'; }
        const gr = await wbFetchJsonTimeout('https://api.github.com/repos/H-LOVE-C/hds-teacher-workbench/releases?per_page=100', 9000);
        if (gr.ok && Array.isArray(gr.json)) {
          for (const rel of gr.json) {
            const ver = String(rel.tag_name || '').replace(/^v/, '');
            let nVer = 0, nAlias = 0;
            for (const a of (rel.assets || [])) {
              const nm = String(a.name || ''); const dc = Number(a.download_count) || 0;
              if (nm === 'hds-teacher-workbench.tgz' || nm === 'my-workbench.tgz') nAlias += dc;
              else if (/^(?:hds-teacher-workbench|my-workbench)-\d.*\.tgz$/.test(nm)) nVer += dc;
            }
            out.downloads.totalVersioned += nVer; out.downloads.alias += nAlias;
            out.downloads.byVersion.push({ version: ver, downloads: nVer, aliasDownloads: nAlias, publishedAt: rel.published_at || '', name: rel.name || '' });
            if (ver === curVer) out.downloads.currentVersionDownloads = nVer + nAlias;
          }
          out.downloads.byVersion.sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));
        } else out.downloadsError = gr.reason || ('GitHub API ' + (gr.status || '不可用'));
        out.installStatsEnabled = true;
        out.updatedAt = nowIso();
        out.note = '使用用户为匿名安装计数：每个工作区首次启动计 1 次，升级/重启不重复，不含任何个人数据；安装包下载来自 GitHub，下载≠用户。仅所有者本机可见。';
        json(res, 200, out);
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 180) }); }
    });
    add('/my-workbench/api/data', ['GET'], (req, res) => {
      const licData = getLicenseStatus();
      if (!licData.valid) { json(res, 200, { ok: true, licenseRequired: true, license: licData, hostVersion: HOST_VERSION, version: HOST_VERSION, build: BUILD_TAG }); return; }
      const integrity0 = wbIntegrityCheck();
      if (!integrity0.ok) { json(res, 200, { ok: true, integrityBlocked: true, integrity: integrity0, license: licData, hostVersion: HOST_VERSION, version: PLUGIN_VERSION, build: BUILD_TAG }); return; }
      /* 统一班级命名：历史数据「九年级7班 / 九（6）」一次性迁成「九（7）班 / 九（6）班」，并同步全部引用。幂等。 */
      try { wbNormalizeAllClassNames(root()); } catch { /* 忽略 */ }
      /* 多班对比自动同步：把已完成的成绩分析同步进 exams（同班同场考试去重）；老数据打开页面也会自动补齐，无需手动再录 */
      try { const dSync = readData(root()).data; if (syncExamsFromAnalyses(dSync)) writeData(root(), dSync); } catch { /* 忽略 */ }
      /* 自愈：错题库记录若缺裁图/来源目录（旧版数据），先从各次分析自动补齐再返回，错题库页直接有图 */
      try {
        const dR = readData(root()).data;
        /* 只对数学错题库自愈裁图；非数学学科本就无原卷裁图，不能因为 image='' 就反复重同步（会把非数学错题库清空）。 */
        const need = (dR.errorBank || []).some((b) => (b.classId || b.className) && wbNormSubject(b.subject || '数学', '数学') === '数学' && (!b.image || !b.dir));
        if (need) {
          const recs0 = (dR.analyses || []).slice().sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
          for (const r0 of recs0) {
            const c0 = (dR.classes || []).find((c) => c.id === r0.classId || c.name === r0.className) || null;
            try { syncAnalysisDeliverables(root(), r0, c0); } catch { /* 忽略 */ }
          }
        }
      } catch { /* 忽略 */ }
      try {
        const ctF0 = join(root(), 'teaching', 'course-table', 'data.json');
        if (existsSync(ctF0)) {
          const ct0 = wbReadVaultJson(ctF0, root(), 'course');
          const ctRem = ct0.reminder || {};
          const { data: d0 } = readData(root());
          const curR0 = d0.settings.reminder || {};
          const ctOnlyServer = !!ctRem.sctKey && !curR0.token && (!curR0.channel || curR0.channel === 'system');
          d0.settings.reminder = {
            ...curR0,
            enabled: !!(ctRem.desktop || ctRem.wechat),
            advance: Number(ctRem.defaultMinutes) || curR0.advance || 10,
            /* 只在没有显式保存过渠道时沿用旧课表的 SendKey；用户在工作台选过的渠道不能被覆盖 */
            channel: ctOnlyServer ? 'serverchan' : (curR0.channel || 'system'),
            token: String(curR0.token || ctRem.sctKey || ''),
            /* 教学备忘提醒与课前提醒共用渠道和截止日，但开关/提醒时间完全独立 */
            memoEnabled: !!curR0.memoEnabled,
            memoTime: curR0.memoTime || '20:00',
          };
          res.statusCode = 200; res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: true, ...publicData(root(), d0) })); return;
        }
      } catch { /* 忽略 */ }
      json(res, 200, { ok: true, ...publicData(root()) });
    });

    /* 班级 */
    add('/my-workbench/api/classes/save', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const { data } = readData(root());
        const rawName = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        if (!rawName) { json(res, 400, { ok: false, reason: '班级名不能为空' }); return; }
        const nm = wbCanonicalClassName(rawName);
        if (!nm) { json(res, 400, { ok: false, reason: '班级名称请统一写成「九（7）班」这种格式（年级+（班号）+班），例如：九（7）班、八（3）班、高一（2）班' }); return; }
        const byId = b.id ? data.classes.find((c) => c.id === String(b.id)) : null;
        if (b.id && !byId) { json(res, 404, { ok: false, reason: '找不到要修改的班级（可能已被删除），请刷新后重试' }); return; }
        /* 新建时若同名/等价写法已存在（如已有「九（7）班」，又输入「九年级7班」），提示重复，不覆盖原班名单；只有带 id 才是改名。 */
        if (!byId) {
          const dup0 = data.classes.find((c) => c.name === nm || sameClass(c.name, nm));
          if (dup0) { json(res, 400, { ok: false, reason: '已经有「' + dup0.name + '」这个班级了，不要重复创建' }); return; }
        }
        let cls = byId || null;
        const existed = !!cls;
        const dup = data.classes.find((c) => c !== cls && (c.name === nm || sameClass(c.name, nm)));
        if (dup) { json(res, 400, { ok: false, reason: '已经有「' + dup.name + '」这个班级了，不要重复创建' }); return; }
        const hasStudents = b.students !== undefined && b.students !== null;
        const parsedStudents = hasStudents ? (Array.isArray(b.students) ? b.students.map((x) => String(x).trim()).filter(Boolean) : String(b.students || '').split(/[、,，;；\n\r\t\s]+/).map((x) => x.trim()).filter(Boolean)) : null;
        let oldName = '';
        if (cls) {
          oldName = cls.name;
          cls.name = nm;
          if (hasStudents) cls.students = parsedStudents;
          if (b.color) cls.color = String(b.color);
          if (b.teacher !== undefined) cls.teacher = String(b.teacher || '');
        } else {
          cls = { id: newId('c_'), name: nm, color: String(b.color || PALETTE[data.classes.length % PALETTE.length]), students: parsedStudents || [], createdAt: nowIso() };
          data.classes.push(cls);
        }
        let prof0 = data.settings.profile || (data.settings.profile = {});
        if (!Array.isArray(prof0.classes)) prof0.classes = [];
        if (oldName && oldName !== nm) {
          /* 改名：个人资料的任教班级、考试/错题/分析/学生档案/课程表引用一次性同步，班级 id 保持不变。 */
          prof0.classes = prof0.classes.map((x) => (x === oldName ? nm : x));
          try {
            const seen = new WeakSet();
            const walk = (x) => {
              if (!x || typeof x !== 'object' || seen.has(x)) return; seen.add(x);
              if (Array.isArray(x)) { x.forEach(walk); return; }
              if (x !== data && x !== data.settings && x !== data.settings.profile) {
                if (x.classId === cls.id && typeof x.className === 'string') x.className = nm;
                else if (x.className === oldName) x.className = nm;
              }
              for (const k of Object.keys(x)) { if (k !== 'settings') walk(x[k]); }
            };
            walk(data);
          } catch { /* 引用同步失败不阻止改名保存 */ }
          try {
            const ct = ctRead();
            if (ct && Array.isArray(ct.courses)) {
              let hit = 0;
              for (const cc0 of ct.courses) if (cc0.className === oldName) { cc0.className = nm; hit += 1; }
              if (hit) wbWriteVaultJson(CT_FILE(), ct, root(), 'course');
            }
          } catch { /* 课表同步失败不阻止改名 */ }
        }
        /* 新建的班级自动加入“我的任教班级”；改名后保持原任教选择；只调整名单不会改变任教选择。 */
        if (!existed && !prof0.classes.includes(nm)) prof0.classes.push(nm);
        data.studentProfiles = (data.studentProfiles || []).map((p) => (p.classId === cls.id ? { ...p, className: cls.name } : p));
        save(data);
        json(res, 200, { ok: true, class: cls, renamed: !!(oldName && oldName !== nm) });
      } catch (e) { json(res, 400, { ok: false, reason: String((e && e.message) || e).slice(0, 140) }); }
    });

    add('/my-workbench/api/classes/delete', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const before = data.classes.length;
      const gone = data.classes.find((c) => c.id === b.id) || null;
      data.classes = data.classes.filter((c) => c.id !== b.id);
      if (gone && data.settings && data.settings.profile && Array.isArray(data.settings.profile.classes)) data.settings.profile.classes = data.settings.profile.classes.filter((x) => x !== gone.name);
      data.courses = data.courses.filter((c) => c.classId !== b.id);
      data.exams = data.exams.filter((e) => e.classId !== b.id);
      data.errorBank = data.errorBank.filter((x) => x.classId !== b.id);
      data.studentProfiles = (data.studentProfiles || []).filter((p) => p.classId !== b.id);
      save(data);
      json(res, 200, { ok: data.classes.length < before, removed: before - data.classes.length });
    });

    /* 学生个人信息：按「班级 + 姓名」唯一保存，只接受班级名单里的学生。请求中省略的字段保持原值，传空字符串可清空。 */
    add('/my-workbench/api/student/save', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const cid = String(b.classId || '').trim();
      const cname = String(b.className || '').trim();
      const cls = data.classes.find((c) => c.id === cid) || data.classes.find((c) => c.name === cname);
      if (!cls) { json(res, 404, { ok: false, reason: '没有找到这个班级' }); return; }
      const sname = String(b.studentName || b.name || '').trim();
      const r = saveStudentProfileInData(data, cls, sname, b);
      if (!r.ok) { json(res, 400, { ok: false, reason: r.reason }); return; }
      save(data);
      const prog = studentProfileProgress(r.fields || {});
      json(res, 200, { ok: true, removed: !!r.removed, profile: r.profile || null, className: cls.name, studentName: sname, filled: prog.filled, total: prog.total, complete: !!prog.complete });
    });

    /* 新增学生：写入班级名单（空档案随列表即时出现）；同名只在本班内禁止。 */
    add('/my-workbench/api/student/create', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const cid = String(b.classId || '').trim();
      const cname = String(b.className || '').trim();
      const cls = data.classes.find((c) => c.id === cid) || data.classes.find((c) => c.name === cname);
      const r = createStudentInClass(data, cls, b.studentName || b.name);
      if (!r.ok) { json(res, r.status || 400, { ok: false, reason: r.reason }); return; }
      save(data);
      json(res, 200, { ok: true, classId: cls.id, className: cls.name, studentName: r.name, count: cls.students.length });
    });

    /* 删除学生：移出本班名单并删除个人档案；历史成绩保留。 */
    add('/my-workbench/api/student/delete', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const cid = String(b.classId || '').trim();
      const cname = String(b.className || '').trim();
      const cls = data.classes.find((c) => c.id === cid) || data.classes.find((c) => c.name === cname);
      const r = deleteStudentInData(data, cls, b.studentName || b.name);
      if (!r.ok) { json(res, r.status || 400, { ok: false, reason: r.reason }); return; }
      save(data);
      json(res, 200, { ok: true, classId: cls.id, className: cls.name, studentName: String(b.studentName || b.name || '').trim(), removed: r.removed, count: cls.students.length });
    });

    /* 学生信息总览导出：全部学生全部列；也可按当前筛选结果 + 当前勾选的显示列导出（隐藏列绝不会出现在工作簿里）。 */
    add('/my-workbench/api/student/export', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const { data } = readData(root());
        const cid = String(b.classId || '').trim(); const cname = String(b.className || '').trim();
        const cls = data.classes.find((c) => c.id === cid) || (cname ? wbFindClassByName(data.classes, cname) : null);
        if (!cls) { json(res, 404, { ok: false, reason: '没有找到这个班级' }); return; }
        const allKeys = STUDENT_INFO_COLUMNS.map((c) => c.key);
        let wantCols = null;
        if (Array.isArray(b.columns)) {
          const clean = []; for (const k of b.columns) { let kk = String(k || ''); if (kk === '_age') kk = 'age'; if (allKeys.indexOf(kk) >= 0 && clean.indexOf(kk) < 0) clean.push(kk); }
          if (!clean.length) { json(res, 200, { ok: false, reason: '请至少勾选一列要下载的学生信息' }); return; }
          wantCols = clean;
        }
        const scope = b.scope === 'current' ? 'current' : 'all';
        let studentNames = null;
        if (scope === 'current') {
          if (!Array.isArray(b.studentNames) || !b.studentNames.length) { json(res, 200, { ok: false, reason: '当前页面没有可下载的学生，请调整搜索/筛选条件' }); return; }
          const allowed = new Set(cls.students || []); studentNames = [];
          for (const n of b.studentNames) { const nm = String(n || ''); if (allowed.has(nm) && studentNames.indexOf(nm) < 0) studentNames.push(nm); }
          if (!studentNames.length) { json(res, 200, { ok: false, reason: '当前页面的学生不在本班名单里，无法导出' }); return; }
        }
        const builtRows = wbStudentExportRows(data, cls, { columns: wantCols || undefined, studentNames: studentNames || undefined });
        if (!builtRows.rows.length) { json(res, 200, { ok: false, reason: '这个班还没有学生，请先新增学生后再下载' }); return; }
        const now = new Date(); const p2 = (n) => String(n).padStart(2, '0');
        const stamp = '' + now.getFullYear() + p2(now.getMonth() + 1) + p2(now.getDate()) + '-' + p2(now.getHours()) + p2(now.getMinutes()) + p2(now.getSeconds());
        const work = join(root(), 'teaching', 'my-workbench', 'exports'); mkdirSync(work, { recursive: true });
        const safeCls = String(cls.name || '班级').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
        const fname = (scope === 'current' ? '学生信息当前页面-' : '学生信息总览-') + safeCls + '-' + stamp + '.xlsx';
        const out = join(work, fname); const sp = join(work, 'student-overview-export-' + stamp + '.json');
        writeFileSync(sp, JSON.stringify({ columns: builtRows.cols, rows: builtRows.rows, out }), 'utf8');
        let rp = null;
        try { rp = runPy([wbStudentImportScript(), 'export', '--spec', sp], work); }
        finally { try { rmSync(sp, { force: true }); } catch { /* 临时明细 JSON 不留在磁盘 */ } }
        if (!rp || !rp.ok || !existsSync(out)) { json(res, 200, { ok: false, reason: '导出失败：' + String(rp.out || '').slice(0, 200) }); return; }
        try { recordDeliverable(root(), { name: fname, path: out, kind: 'xlsx', source: scope === 'current' ? '学生信息当前页面' : '学生信息总览' }); } catch { /* 忽略 */ }
        json(res, 200, { ok: true, path: out, name: fname, count: builtRows.rows.length, allCount: builtRows.allCount, scope, columnCount: builtRows.cols.length, columns: builtRows.cols.map((c) => c.key), generatedAt: now.toISOString(), apiVersion: 5 });
      } catch (e) { json(res, 500, { ok: false, reason: String((e && e.message) || e).slice(0, 200) }); }
    });

    /* 学生信息表格导入：preview 不写数据；commit 校验通过（或 ignoreIssues）才写入 */
    add('/my-workbench/api/student/import/preview', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const { data } = readData(root());
        const cid = String(b.classId || '').trim(); const cname = String(b.className || '').trim();
        const cls = data.classes.find((c) => c.id === cid) || (cname ? wbFindClassByName(data.classes, cname) : null);
        if (!cls) { json(res, 200, { ok: false, reason: '没有找到这个班级' }); return; }
        const imp = wbStudentResolveImportFile(b, root());
        if (!imp.ok) { json(res, 200, { ok: false, reason: imp.reason }); return; }
        const pv = wbStudentImportPreviewFromFile(data, cls, imp, root());
        if (!pv.ok) { json(res, 200, pv); return; }
        json(res, 200, pv);
      } catch (e) { json(res, 200, { ok: false, reason: '导入预览失败：' + String((e && e.message) || e).slice(0, 200) }); }
    });

    add('/my-workbench/api/student/import/commit', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const { data } = readData(root());
        const cid = String(b.classId || '').trim(); const cname = String(b.className || '').trim();
        const cls = data.classes.find((c) => c.id === cid) || (cname ? wbFindClassByName(data.classes, cname) : null);
        if (!cls) { json(res, 200, { ok: false, reason: '没有找到这个班级' }); return; }
        const imp = wbStudentResolveImportFile(b, root());
        if (!imp.ok) { json(res, 200, { ok: false, reason: imp.reason }); return; }
        const pv = wbStudentImportPreviewFromFile(data, cls, imp, root());
        if (!pv.ok) { json(res, 200, pv); return; }
        const r = wbStudentImportApply(data, cls, pv, !!b.ignoreIssues);
        if (r.needConfirm) { json(res, 200, r); return; }
        if (!r.ok) { json(res, 200, r); return; }
        save(data);
        json(res, 200, r);
      } catch (e) { json(res, 200, { ok: false, reason: '导入失败：' + String((e && e.message) || e).slice(0, 200) }); }
    });

    /* 标准导入模板：GET 返回 xlsx 二进制（前端 a.download 直开）；POST 返回 {ok,path,name} */
    add('/my-workbench/api/student/import/template', ['GET', 'POST'], async (req, res) => {
      try {
        const r = wbStudentTemplateFile(root());
        if (!r.ok) { json(res, 200, { ok: false, reason: r.reason || '模板生成失败' }); return; }
        if (String(req.method || 'GET').toUpperCase() === 'POST') { json(res, 200, { ok: true, path: r.path, name: r.name, apiVersion: 5 }); return; }
        const buf = readFileSync(r.path);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Length', String(buf.length));
        res.setHeader('Content-Disposition', 'attachment; filename="student-import-template.xlsx"; filename*=UTF-8\'\'' + encodeURIComponent(r.name));
        res.end(buf);
      } catch (e) { json(res, 200, { ok: false, reason: '模板生成失败：' + String((e && e.message) || e).slice(0, 180) }); }
    });

    /* 在页面里直接看文件：只放行工作区 teaching/ 下的东西 */
    add('/my-workbench/api/file', ['GET'], (req, res) => {
      try {
        const u = new URL(String(req.url || '/'), 'http://127.0.0.1');
        const rel = String(u.searchParams.get('path') || '');
        const root0 = root();
        const teaching = join(root0, 'teaching');
        const full = resolve(rel);
        let allowed = wbIsInside(teaching, full);
        /* 主密钥、金库备份与技能脚本目录绝不通过下载接口暴露（即使误调也不要越界） */
        try {
          const priv = [join(root0, 'teaching', 'my-workbench', VAULT_KEY_FILE), join(root0, 'teaching', 'my-workbench', 'backups'), join(root0, 'teaching', 'my-workbench', 'skills')];
          if (priv.some((p0) => wbIsInside(p0, full))) allowed = false;
        } catch { allowed = false; }
        if (!allowed) {
          /* 白名单：交付物 / 说题任务里登记过的文件，允许下载（不受根目录差异影响） */
          try {
            const { data: d0 } = readData(root());
            const pool = [].concat(d0.deliverables || [], d0.shuotiTasks || [], d0.analyses || []);
            allowed = pool.some((x) => {
              if (!x) return false;
              if (x.path && resolve(String(x.path)) === full) return true;
              if (x.deck && resolve(String(x.deck)) === full) return true;
              return false;
            });
          } catch { /* 忽略 */ }
        }
        if (!allowed) {
          /* 质量分析报告产物（报告目录下的 docx/xlsx/pptx）也放行，供多班对比页打开/下载 */
          try { if (isGradeReportPath(root0, full)) allowed = true; } catch { /* 忽略 */ }
        }
        if (!allowed) { json(res, 403, { ok: false, reason: '越界' }); return; }
        if (!existsSync(full)) { json(res, 404, { ok: false, reason: '文件不存在' }); return; }
        const ext = extname(full).toLowerCase();
        const types = {
          '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
          '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          '.doc': 'application/msword',
          '.ppt': 'application/vnd.ms-powerpoint',
          '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
        };
        const buf = readFileSync(full);
        res.statusCode = 200;
        res.setHeader('Content-Type', types[ext] || 'application/octet-stream');
        res.setHeader('Content-Length', String(buf.length));
        const dl = u.searchParams.get('download');
        if (dl) res.setHeader('Content-Disposition', 'attachment; filename="' + encodeURIComponent(basename(full)) + '"');
        res.end(buf);
      } catch (e) {
        json(res, 500, { ok: false, reason: String((e && e.message) || e) });
      }
    });

    /* 在资源管理器里定位 */
    add('/my-workbench/api/reveal', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const p = resolve(String(b.path || ''));
      if (!existsSync(p)) { json(res, 404, { ok: false, reason: '路径不存在' }); return; }
      if (!wbIsInside(join(root(), 'teaching'), p)) { json(res, 403, { ok: false, reason: '只能定位工作区内的文件' }); return; }
      try {
        execFileSync('explorer.exe', ['/select,' + p], { stdio: 'ignore' });
        json(res, 200, { ok: true });
      } catch (e) {
        json(res, 200, { ok: false, reason: String((e && e.message) || e) });
      }
    });

    /* 取某个学生的答题卡图（七天网络） */
    add('/my-workbench/api/qitian/paper', ['POST'], async (req, res) => {
      const b = await readJson(req);
      if (!qitianState().loggedIn) {
        const { data } = readData(root());
        const q = data.settings.qitian || {};
        if (q.account && q.password) await loginQitian({ account: q.account, password: q.password });
      }
      const args = { examGuid: String(b.examGuid || ''), km: String(b.km || '数学'), studentCode: String(b.studentCode || '') };
      let urls = [];
      try {
        urls = await fetchPaperImages(args);
      } catch (e) {
        /* 登录失效 → 用记住的密码重登一次再试 */
        if (e && (e.code === 'EXPIRED' || /登录/.test(String(e.message || '')))) {
          const { data } = readData(root());
          const q = data.settings.qitian || {};
          if (q.account && q.password) {
            const lg = await loginQitian({ account: q.account, password: q.password });
            if (lg.ok) { try { urls = await fetchPaperImages(args); } catch (e2) { urls = []; } }
          }
        }
      }
      json(res, 200, { ok: urls.length > 0, urls, reason: urls.length ? '' : '没取到答题卡（可能没上传扫描件或登录失效）' });
    });

    /* 座位表保存 */
    /* 座位表保存：每班最多 5 张；传 id 则更新该张，不传则新建；超过 5 张自动覆盖最早的那张 */
    add('/my-workbench/api/seats/save', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const { data } = readData(root());
        const cid = String(b.classId || '');
        if (!cid) { json(res, 400, { ok: false, reason: '缺少班级' }); return; }
        if (!data.seats || typeof data.seats !== 'object') data.seats = {};
        let list = Array.isArray(data.seats[cid]) ? data.seats[cid].filter((x) => x && typeof x === 'object') : (data.seats[cid] && typeof data.seats[cid] === 'object' ? [data.seats[cid]] : []);
        const layout = Array.isArray(b.layout) ? b.layout.map((row) => (Array.isArray(row) ? row.map((x) => String(x || '')) : [])) : [];
        const rows = Number(b.rows) || layout.length || 0;
        /* 删除：明确 delete，或旧写法 rows=0 且没有内容 */
        const isDel = b.delete === true || (!b.id && rows === 0 && !layout.length);
        if (isDel) {
          const did = String(b.id || '');
          list = did ? list.filter((x) => String(x.id || '') !== did) : [];
          data.seats[cid] = list;
          save(data);
          json(res, 200, { ok: true, deleted: true, seats: list });
          return;
        }
        if (!layout.length || rows <= 0) { json(res, 200, { ok: false, reason: '空座位表不保存' }); return; }
        const now = nowIso();
        const wantId = String(b.id || '');
        let seat = wantId ? list.find((x) => String(x.id || '') === wantId) : null;
        if (seat) {
          seat.rows = rows; seat.layout = layout; seat.teacherDesk = !!b.teacherDesk; seat.at = now;
          if (!seat.createdAt) seat.createdAt = now;
        } else {
          seat = { id: newId('st_'), rows, layout, teacherDesk: !!b.teacherDesk, at: now, createdAt: now };
          list.push(seat);
        }
        /* 超出容量：淘汰「创建时间最早」的那张（新保存的覆盖最早的） */
        const evicted = [];
        while (list.length > 5) {
          let oi = -1; let ot = Infinity;
          for (let i = 0; i < list.length; i += 1) {
            if (list[i] === seat) continue;
            const t0 = Date.parse(list[i].createdAt || list[i].at || 0) || 0;
            if (t0 < ot) { ot = t0; oi = i; }
          }
          if (oi < 0) break;
          evicted.push(list[oi].id);
          list.splice(oi, 1);
        }
        data.seats[cid] = list;
        save(data);
        json(res, 200, { ok: true, seat, seats: list, evicted, max: 5 });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 140) }); }
    });

    /* 座位表删除：删指定一张（不传 id 则清空该班全部） */
    add('/my-workbench/api/seats/delete', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const { data } = readData(root());
        const cid = String(b.classId || '');
        const id = String(b.id || '');
        if (!cid) { json(res, 400, { ok: false, reason: '缺少班级' }); return; }
        if (!data.seats || typeof data.seats !== 'object') data.seats = {};
        let list = Array.isArray(data.seats[cid]) ? data.seats[cid] : [];
        const before = list.length;
        list = id ? list.filter((x) => String(x.id || '') !== id) : [];
        data.seats[cid] = list;
        save(data);
        json(res, 200, { ok: true, removed: before - list.length, seats: list });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 140) }); }
    });

    /* 名单同步：从该班最近一次成绩分析里取学生名单（并带回成绩，供座位表按成绩排位） */
    add('/my-workbench/api/classes/roster/sync', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const { data } = readData(root());
        const cls = data.classes.find((c) => c.id === b.classId) || null;
        if (!cls) { json(res, 404, { ok: false, reason: '班级不存在' }); return; }
        let dir = '';
        let rec = null;
        const recs = (data.analyses || []).filter((x) => x.classId === cls.id || x.className === cls.name).sort((x, y) => ((Date.parse(y.createdAt || 0) || 0) - (Date.parse(x.createdAt || 0) || 0)));
        for (const x of recs) { if (x.dir && existsSync(x.dir)) { rec = x; dir = x.dir; break; } }
        if (!dir) {
          try {
            const abase = join(root(), 'teaching', 'my-workbench', 'analysis');
            const want = String(cls.name || '').replace(/\s+/g, '');
            const hit = readdirSync(abase).filter((n) => n.replace(/\s+/g, '').indexOf(want) >= 0).sort().pop();
            if (hit) dir = join(abase, hit);
          } catch { /* 忽略 */ }
        }
        let students = [];
        let examName = '';
        let at = '';
        if (dir) {
          try {
            const dg = JSON.parse(readFileSync(join(dir, 'diagnosis.json'), 'utf8'));
            students = (dg.students || []).filter((x) => x.total != null).map((x) => ({ name: String(x.name || '').trim(), total: Number(x.total) })).filter((x) => x.name);
            examName = String((dg.exam || {}).name || (rec && rec.examName) || '');
            at = String((dg.generated_at || (dg.meta && dg.meta.generated_at) || (rec && rec.createdAt) || ''));
          } catch { /* 忽略 */ }
          if (!students.length) {
            try {
              const sc = JSON.parse(readFileSync(join(dir, 'scores.json'), 'utf8'));
              students = (sc.students || []).filter((x) => !x.absent && x.total != null).map((x) => ({ name: String(x.name || '').trim(), total: Number(x.total) })).filter((x) => x.name);
              examName = String((sc.exam || {}).name || examName || (rec && rec.examName) || '');
            } catch { /* 忽略 */ }
          }
        }
        let changed = false;
        if (students.length) {
          const before = cls.students || [];
          const names = students.map((x) => x.name);
          changed = before.length !== names.length || names.some((n, i) => before[i] !== n);
          cls.students = names;
          save(data);
        }
        json(res, 200, { ok: true, count: students.length || (cls.students || []).length, changed, examName, at, students, dir });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 160) }); }
    });

    /* 从本地已上传的成绩压缩包同步整年级同学科各班成绩（用于多班对比；不再依赖七天登录）。 */
    add('/my-workbench/api/compare/sync', ['POST'], async (req, res) => {
      let tmpDir = '';
      try {
        const b = await readJson(req);
        const { data } = readData(root());
        const prof = (data.settings && data.settings.profile) || {};
        const subject = wbNormSubject(b.subject || (data.settings && data.settings.analysisSubject) || prof.subject || '数学', '数学') || '数学';
        const packages = wbFindGradePackages(root());
        if (!packages.length) {
          json(res, 200, { ok: false, reason: '本地还没有上传成绩压缩包。请先在「班级成绩分析」上传七天网络原始分报告（.zip 或解压目录），再点「同步成绩」。' });
          return;
        }
        const candidates = packages.map((p) => Object.assign({}, p, { sd: wbPackageSubjectData(p.dir, subject) })).filter((x) => x.sd.schoolFile || x.sd.classFiles.length);
        if (!candidates.length) {
          const avail = Array.from(new Set(packages.flatMap((p) => { const d0 = join(p.dir, '学校报表'); try { return readdirSync(d0).map((n) => wbNormSubject(n)).filter(Boolean); } catch { return []; } })));
          json(res, 200, { ok: false, reason: '上传的成绩压缩包里没有找到「' + subject + '」的小题得分表' + (avail.length ? '（包内有：' + avail.join('、') + '）' : '') + '。请确认上传的是包含该学科的七天网络原始分报告。' });
          return;
        }
        const want = String(b.examName || '').trim();
        let pick = null;
        if (want) {
          pick = candidates.find((x) => (x.sd.examNames || []).some((n) => wbExamNamesMatch(n, want)) || wbExamNamesMatch(x.sd.examName, want)) || null;
          if (!pick) { json(res, 200, { ok: false, reason: '上传的成绩包里没有找到这场考试：' + want + '（' + subject + '）。' }); return; }
        } else pick = candidates[0];
        const pkg = pick.dir; const sd = pick.sd;
        let examName = sd.examName || want || '';
        tmpDir = join(root(), 'teaching', 'my-workbench', 'tmp', 'compare-sync-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6));
        mkdirSync(tmpDir, { recursive: true });
        /* 1) 先读这个包内的四率表（仅当前学科），把全年级 8 个班的任课教师写入映射（不要求班级已在 data.classes）。 */
        let teacherRows = [];
        try {
          const frFiles = wbListFourRateFiles(pkg).filter((fr) => wbSameSubject(wbSubjectFromText(fr), subject));
          for (let i = 0; i < frFiles.length; i += 1) {
            const fr = frFiles[i];
            const isPdf = /\.pdf$/i.test(fr);
            const pyF = join(tmpDir, isPdf ? 'fourrate_pdf.py' : 'fourrate.py');
            writeFileSync(pyF, isPdf ? FOURRATE_PDF_PY_FIXED : FOURRATE_PY_FIXED, 'utf8');
            const outJ = join(tmpDir, 'fourrate-' + i + '.json');
            const rp = runPy([pyF, fr, outJ], tmpDir);
            if (rp.ok && existsSync(outJ)) { try { teacherRows = teacherRows.concat(JSON.parse(readFileSync(outJ, 'utf8')) || []); } catch { /* 忽略单个坏表 */ } }
          }
        } catch { /* 四率表失败不影响成绩同步 */ }
        const applied = wbApplyFourRateRows(data, teacherRows, subject);
        /* 2) 解析全年级成绩：优先 学校报表/<学科>/小题得分表（含全年级所有班）；否则逐班 班级报表 汇总。 */
        let loadScript = join(root(), 'teaching', 'my-workbench', 'skills', 'junior-math-score-diagnosis', 'scripts', 'load_qitian.py');
        if (!existsSync(loadScript)) loadScript = join(WB_PLUGIN_DIR, 'assets', 'skills', 'junior-math-score-diagnosis', 'scripts', 'load_qitian.py');
        const examDate = wbExamDateFromName(examName);
        const parseScoreFile = (file, idx) => {
          const outJ = join(tmpDir, 'scores-' + idx + '.json');
          const r = runPy([loadScript, '--input', file, '--out', outJ, '--exam', examName || '本次考试', '--subject', subject, '--date', examDate || ''], tmpDir);
          if (!r.ok || !existsSync(outJ)) return null;
          try { return JSON.parse(readFileSync(outJ, 'utf8')); } catch { return null; }
        };
        const scoreSets = [];
        if (sd.schoolFile) {
          const j = parseScoreFile(sd.schoolFile, 0); if (j) scoreSets.push({ j, rawCls: '' });
        } else {
          for (let i = 0; i < sd.classFiles.length; i += 1) {
            const cf = sd.classFiles[i]; const j = parseScoreFile(cf.file, i); if (j) scoreSets.push({ j, rawCls: cf.classRaw || '' });
          }
        }
        if (!scoreSets.length) { json(res, 200, { ok: false, reason: '找到了「' + subject + '」的小题得分表，但成绩解析失败。请确认文件是完整的七天网络原始分报告。' }); return; }
        const groups = new Map();
        let fullScore = 0;
        for (const ss of scoreSets) {
          const j = ss.j; fullScore = Math.max(fullScore, Number(j && j.exam && j.exam.full_score) || 0);
          for (const st of (j.students || [])) {
            if (!st || !st.name) continue;
            const rawCls = String(st.class || st.className || ss.rawCls || '').trim();
            if (!rawCls) continue;
            if (!groups.has(rawCls)) groups.set(rawCls, []);
            groups.get(rawCls).push({ name: String(st.name).trim(), score: Number(st.total) || 0, no: String(st.id || st.no || '') });
          }
        }
        if (!groups.size) { json(res, 200, { ok: false, reason: '成绩表里没有解析到学生成绩（' + subject + '）。' }); return; }
        fullScore = fullScore || Number(b.full) || 100;
        const classes = Array.from(groups.keys());
        const grade = wbGradeLabelFromName(examName) || wbGradeLabelFromName(classes[0] || '') || String(b.grade || prof.grade || '').trim();
        let mappedExisting = 0, newClasses = 0;
        const ordered = classes.slice().sort((a, c) => { const ta = classToken(a), tc = classToken(c); const ga = Number(ta.grade) || 0, gc = Number(tc.grade) || 0; return (ga - gc) || ((Number(ta.no) || 0) - (Number(tc.no) || 0)) || String(a).localeCompare(String(c)); });
        const teacherKeys = new Set();
        for (const rawCls of ordered) {
          const list = groups.get(rawCls);
          if (!list.length) continue;
          const canon = wbClassCanon(rawCls);
          const cls = (data.classes || []).find((c) => sameClass(c.name, rawCls) || sameClass(c.name, canon) || c.name === canon) || null;
          let classId = '';
          if (cls) { classId = cls.id; mappedExisting += 1; } else { classId = 'vc_' + createHash('sha1').update('upload-grade|' + canon).digest('hex').slice(0, 10); newClasses += 1; }
          const teacher = wbTeacherForClass(data, subject, rawCls) || wbTeacherForClass(data, subject, canon) || (cls ? String(cls.teacher || '') : '');
          if (teacher) teacherKeys.add(canon);
          const exClass = cls ? cls.name : canon;
          const matches = (data.exams || []).filter((e) => e && wbSameSubject(e.subject || '数学', subject) && wbExamNamesMatch(e.name, examName) && (e.classId === classId || sameClass(e.className || '', rawCls) || sameClass(e.className || '', canon) || e.className === canon));
          matches.sort((x, y) => ((y.analysisId ? 1 : 0) - (x.analysisId ? 1 : 0)) || ((Date.parse(y.analysisAt || y.updatedAt || '') || 0) - (Date.parse(x.analysisAt || x.updatedAt || '') || 0)) || String(y.id || '').localeCompare(String(x.id || '')));
          const ex = matches[0] || null;
          for (let i = 1; i < matches.length; i += 1) { const ix = data.exams.indexOf(matches[i]); if (ix >= 0) data.exams.splice(ix, 1); }
          if (ex) {
            ex.classId = classId; ex.className = exClass; ex.name = examName; ex.full = fullScore; ex.subject = subject;
            ex.students = list; ex.teacher = teacher; ex.source = 'uploaded'; ex.gradeName = grade; ex.updatedAt = nowIso();
            if (examDate) ex.date = examDate;
          } else {
            data.exams.push({
              id: newId('e_'), classId, className: exClass, name: examName, date: examDate || todayStr(), full: fullScore,
              subject, students: list, teacher, source: 'uploaded', gradeName: grade, examGuid: '', summary: '', createdAt: nowIso(), updatedAt: nowIso(),
            });
          }
        }
        save(data);
        json(res, 200, {
          ok: true, classes: groups.size, students: Array.from(groups.values()).reduce((n, a) => n + a.length, 0),
          grade, subject, full: fullScore, examName, examKey: examName + '|' + subject, examCanon: wbExamNameKey(examName),
          teacherCount: teacherKeys.size, source: 'uploaded', package: basename(pkg), packageDir: pkg,
          mappedClasses: mappedExisting, newClasses, teachersApplied: applied.applied,
        });
      } catch (e) {
        json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 240) });
      } finally { if (tmpDir) { try { rmSync(tmpDir, { recursive: true, force: true }); } catch { /* 忽略 */ } } }
    });
    /* 登录后预取：本班学生已批阅答题卡清单（供 Excel 嵌入） */
    add('/my-workbench/api/qitian/prefetch-sheets', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const q = (data.settings && data.settings.qitian) || {};
      if (!qitianState().loggedIn) {
        if (!q.account || !q.password) { json(res, 200, { ok: false, reason: '还没登录' }); return; }
        const lg = await loginQitian({ account: q.account, password: q.password });
        if (!lg.ok) { json(res, 200, { ok: false, reason: lg.reason || '登录失败' }); return; }
      }
      try {
        const list = await listQitianExams();
        if (!list.ok) { json(res, 200, { ok: false, reason: list.reason || '取考试列表失败' }); return; }
        const wantName = String(b.examName || '');
        const scoreOf = (e) => {
          const n = String(e.examName || '');
          let sc = 0;
          if (wantName && n === wantName) sc += 100;
          if (wantName && n.indexOf(wantName) >= 0) sc += 60;
          if (/折合/.test(n)) sc -= 50;   /* 折合成绩没有扫描图 */
          if (/期中|月考|期末|模拟/.test(n)) sc += 5;
          return sc;
        };
        const exam = (b.examGuid
          ? list.exams.find((e) => e.examGuid === b.examGuid)
          : list.exams.slice().sort((x, y) => scoreOf(y) - scoreOf(x))[0]) || list.exams[0];
        const sc = await fetchQitianScores({ examGuid: exam.examGuid, km: String(b.subject || '数学') });
        const cls = data.classes.find((c) => sameClass(c.name, String(b.className || '')))
          || data.classes.find((c) => sc.classNameSet.some((n) => sameClass(c.name, n))) || null;
        const rows = cls ? sc.rows.filter((r) => sameClass(cls.name, r.className)) : [];
        const sheets = [];
        for (const r of rows.slice(0, 200)) {
          try {
            const urls = await fetchPaperImages({ examGuid: exam.examGuid, km: String(b.subject || '数学'), studentCode: r.studentCode });
            if (urls.length) sheets.push({ name: r.studentName, code: r.studentCode, url: urls[0] });
          } catch { /* 单个失败跳过 */ }
        }
        data.settings.sheetsCache = {
          at: nowIso(), exam: { guid: exam.examGuid, name: exam.examName },
          className: cls ? cls.name : '', count: rows.length, sheets,
        };
        save(data);
        json(res, 200, { ok: true, exam: exam.examName, className: cls ? cls.name : '', students: rows.length, sheets: sheets.length });
      } catch (e) {
        json(res, 200, { ok: false, reason: String((e && e.message) || e) });
      }
    });

    /* 路线 B：OCR → 模型写页 → 出片（四步日志） */
    add('/my-workbench/api/shuoti/ai', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const r = await shuotiAiGenerate(root(), String(b.path || ''), String(b.text || ''), ctx, String(b.subject || ''));
        if (r && r.ok && r.path && r.name) {
          try { recordDeliverable(root(), { name: r.name, path: r.path, kind: 'pptx', source: '中考说题' }); } catch { /* 忽略 */ }
        }
        json(res, 200, r);
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 200) }); }
    });

    /* 中考说题（路线 A）：收文件 → 排队 → 等待生成 → 完成可下载 */
    add('/my-workbench/api/shuoti/submit', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const files = (Array.isArray(b.files) ? b.files : []).map((f) => ({ path: String(f.path || ''), name: String(f.name || '') })).filter((f) => f.path);
      if (!files.length) { json(res, 200, { ok: false, reason: '没有收到文件' }); return; }
      const { data } = readData(root());
      const task = { id: 'st_' + Date.now(), files, status: 'pending', at: nowIso(), deck: '', note: '' };
      data.shuotiTasks = (data.shuotiTasks || []).concat([task]).slice(-50);
      save(data);
      json(res, 200, { ok: true, task });
    });

    add('/my-workbench/api/shuoti/tasks', ['GET'], async (req, res) => {
      const { data } = readData(root());
      json(res, 200, { ok: true, tasks: (data.shuotiTasks || []).slice().reverse() });
    });

    add('/my-workbench/api/shuoti/attach', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const t = (data.shuotiTasks || []).find((x) => x.id === String(b.id || ''));
      if (!t) { json(res, 200, { ok: false, reason: '任务不存在' }); return; }
      t.deck = String(b.path || '');
      t.note = String(b.note || '');
      t.status = t.deck ? 'done' : 'pending';
      t.finishedAt = nowIso();
      save(data);
      if (t.deck) recordDeliverable(root(), { name: basename(t.deck), path: t.deck, kind: 'pptx', source: '中考说题' });
      json(res, 200, { ok: true, task: t });
    });

    /* 说题课件：base64 直出（最稳，前端转 Blob 下载） */
    add('/my-workbench/api/shuoti/blob', ['GET'], (req, res) => {
      try {
        const u = new URL(String(req.url || '/'), 'http://127.0.0.1');
        const j = shuotiJobs[String(u.searchParams.get('id') || '')];
        if (!j || !j.path || !existsSync(j.path)) { json(res, 404, { ok: false, reason: '还没有生成好的文件' }); return; }
        const buf = readFileSync(j.path);
        json(res, 200, { ok: true, name: basename(j.path), size: buf.length, data: buf.toString('base64') });
      } catch (e) { json(res, 500, { ok: false, reason: String((e && e.message) || e) }); }
    });

    add('/my-workbench/api/shuoti/file', ['GET'], (req, res) => {
      try {
        const u = new URL(String(req.url || '/'), 'http://127.0.0.1');
        const j = shuotiJobs[String(u.searchParams.get('id') || '')];
        const p = j && j.path;
        if (!p || !existsSync(p)) { res.statusCode = 404; res.end('no file'); return; }
        const buf = readFileSync(p);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
        res.setHeader('Content-Length', String(buf.length));
        if (u.searchParams.get('download')) {
          const nm = basename(p);
          res.setHeader('Content-Disposition',
            'attachment; filename="shuoti.pptx"; filename*=UTF-8\'\'' + encodeURIComponent(nm));
        }
        res.end(buf);
      } catch (e) { res.statusCode = 500; res.end('err'); }
    });

    /* 说题任务进度 */
    add('/my-workbench/api/shuoti/job', ['GET'], async (req, res) => {
      const u = new URL(String(req.url || '/'), 'http://127.0.0.1');
      const j = shuotiJobs[String(u.searchParams.get('id') || '')];
      json(res, 200, j ? { ok: true, job: j } : { ok: false, reason: '任务不存在' });
    });

    /* 交付物：删除（可选连文件一起删） */
    add('/my-workbench/api/deliverable/delete', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const item = (data.deliverables || []).find((x) => x.id === b.id);
      data.deliverables = (data.deliverables || []).filter((x) => x.id !== b.id);
      save(data);
      if (item && b.withFile && item.path && existsSync(item.path)) {
        try {
          const dir0 = dirname(item.path);
          rmSync(item.path, { force: true });
          /* 顺带清掉 lessons/<时间戳> 这种临时目录，避免磁盘里留垃圾 */
          if (dir0.includes('my-workbench') && dir0.includes('lessons') && basename(dir0) !== 'lessons') {
            try { rmSync(dir0, { recursive: true, force: true }); } catch { /* 忽略 */ }
          }
        } catch { /* 忽略 */ }
      }
      json(res, 200, { ok: !!item, removed: item ? item.name : '' });
    });

    /* 中考说题：搭骨架 + 生成 28 页说题课件 */
    add('/my-workbench/api/shuoti/build', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const text = String(b.text || '');
      const uploads = Array.isArray(b.files) ? b.files : [];
      const work = join(root(), 'teaching', 'my-workbench', 'shuoti', 'j-' + Date.now());
      mkdirSync(work, { recursive: true });
      const jobId = 'st_' + Date.now();
      shuotiJobs[jobId] = { id: jobId, status: 'running', pct: 0, steps: [
        { key: 'scaffold', label: '准备课件骨架', status: 'doing', detail: '' },
        { key: 'material', label: '写入题目与附件', status: 'wait', detail: '' },
        { key: 'build', label: '生成 28 页课件', status: 'wait', detail: '' },
        { key: 'check', label: '自检与交付', status: 'wait', detail: '' },
      ], path: '', name: '', reason: '' };
      json(res, 200, { ok: true, jobId });
      const mark = (k, st, detail) => {
        const j = shuotiJobs[jobId]; if (!j) return;
        const s = j.steps.find((x) => x.key === k); if (s) { s.status = st; s.detail = detail || ''; }
        j.pct = Math.round((j.steps.filter((x) => x.status === 'done').length / j.steps.length) * 100);
      };
      const skill = join(root(), '.agents', 'skills', 'making-zhongkao-shuoti', 'scripts');
      const sc = runPy([join(skill, 'scaffold.py'), work, '--sample'], work);
      if (!sc.ok) { mark('scaffold', 'fail', String(sc.out || '搭骨架失败').slice(0, 160)); shuotiJobs[jobId].status = 'failed'; shuotiJobs[jobId].reason = '搭骨架失败'; return; }
      mark('scaffold', 'done', '骨架就绪');
      const absDir = join(work, '原件');
      if (uploads.length) {
        mkdirSync(absDir, { recursive: true });
        for (const f of uploads) {
          const p0 = String((f && f.path) || '');
          if (p0 && existsSync(p0)) {
            try { copyFileSync(p0, join(absDir, basename(p0))); } catch { /* 忽略 */ }
          }
        }
      }
      mark('material', 'done', uploads.length ? ('附件 ' + uploads.length + ' 个') : '文字素材');
      const fileLines = uploads.map((f) => '附件：' + String((f && f.name) || ''));
      if (text.trim() || fileLines.length) writeFileSync(join(work, '说题素材.txt'), text + (fileLines.length ? String.fromCharCode(10) + fileLines.join(String.fromCharCode(10)) : ''), 'utf8');
      mark('build', 'doing', '正在排 28 页…');
      const dk = runPy([join(work, 'deck.py')], work);
      if (!dk.ok) { mark('build', 'fail', String(dk.out || '生成失败').slice(0, 160)); shuotiJobs[jobId].status = 'failed'; shuotiJobs[jobId].reason = '生成课件失败'; return; }
      mark('build', 'done', '课件已生成');
      let pptx = '';
      try {
        for (const n of readdirSync(work)) if (/\.pptx$/i.test(n)) pptx = join(work, n);
      } catch { /* 忽略 */ }
      if (!pptx) { mark('check', 'fail', '没找到 pptx'); shuotiJobs[jobId].status = 'failed'; return; }
      /* 把用户放进去的题目图片作为「附：原题」页加进课件 */
      try {
        let img = '';
        if (uploads.length) {
          const p0 = String((uploads[0] && uploads[0].path) || '');
          if (p0 && /\.(png|jpe?g|webp|bmp)$/i.test(p0) && existsSync(p0)) img = p0;
        }
        if (img) {
          const pyI = join(work, 'add_img.py');
          writeFileSync(pyI, SHUOTI_IMG_PY, 'utf8');
          runPy([pyI, pptx, img], work);
          /* 后端 OCR：读题并把转写文本加成「原题转写」页 */
          try {
            const o = ocrImage(img, work);
            const oTxt = o ? String((o && (o.text || o.raw)) || (Array.isArray(o && o.lines) ? o.lines.join(String.fromCharCode(10)) : '')).trim() : '';
            if (oTxt) {
              const tf = join(work, '题干.txt');
              writeFileSync(tf, oTxt, 'utf8');
              const pyT = join(work, 'add_text.py');
              writeFileSync(pyT, SHUOTI_TEXT_PY, 'utf8');
              runPy([pyT, pptx, tf], work);
            }
          } catch { /* 忽略 */ }
        }
      } catch (e) { /* 忽略 */ }
      /* 按原图/课题重命名，避免看起来还是范例模板 */
      try {
        const base = uploads.length ? basename(String(uploads[0].name || '题目')).replace(/\.(png|jpe?g|webp|bmp|pdf)$/i, '') : '题目';
        const newName = ('说题-' + base + '.pptx').replace(/[\\/:*?"<>|]/g, '_');
        const newPath = join(work, newName);
        if (newPath !== pptx) {
          copyFileSync(pptx, newPath);
          pptx = newPath;
        }
      } catch { /* 忽略 */ }
      /* 交付前校验：能否正常打开、页数是否大于 20 */
      let okFile = false, slides = 0;
      try {
        const pyV = join(work, 'verify.py');
        writeFileSync(pyV, 'import sys\nfrom pptx import Presentation\nprs=Presentation(sys.argv[1])\nprint(len(prs.slides.__iter__.__self__._sldIdLst))\n', 'utf8');
        const v = runPy([pyV, pptx], work);
        slides = parseInt(String(v.out || '0').trim(), 10) || 0;
        okFile = v.ok && slides >= 20;
      } catch { okFile = false; }
      if (!okFile) {
        mark('check', 'fail', '生成的课件打不开（页数 ' + slides + '）');
        shuotiJobs[jobId].status = 'failed';
        shuotiJobs[jobId].reason = '课件校验未通过';
        return;
      }
      /* 复制到稳定的交付目录，保证通用 /file 接口能下载 */
      let finalPath = pptx;
      try {
        const dDir = join(root(), 'teaching', 'my-workbench', 'deliverables');
        mkdirSync(dDir, { recursive: true });
        const target = join(dDir, basename(pptx));
        copyFileSync(pptx, target);
        finalPath = target;
      } catch { /* 忽略 */ }
      mark('check', 'done', '完成（' + slides + ' 页）');
      shuotiJobs[jobId].status = 'done';
      shuotiJobs[jobId].pct = 100;
      shuotiJobs[jobId].path = finalPath;
      shuotiJobs[jobId].name = basename(finalPath);
      recordDeliverable(root(), { name: basename(finalPath), path: finalPath, kind: 'pptx', source: '中考说题' });
    });

    /* 模板 + 课件 → AI 写字段并回填（保留模板版式） */
    add('/my-workbench/api/lesson/ai-fill', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const tplRaw = String(b.tpl || '');
      const ppt = String(b.ppt || '');
      let tpl = (tplRaw && existsSync(tplRaw)) ? tplRaw : '';
      if (!tpl) {
        try { tpl = await wbEnsureLessonTemplate(root()); }
        catch (e) { json(res, 200, { ok: false, reason: '内置教案模板尚未下载成功：' + String((e && e.message) || e).slice(0, 120) }); return; }
      }
      if (!tpl || !existsSync(tpl)) { json(res, 200, { ok: false, reason: '找不到教案模板（内置模板缺失）' }); return; }
      if (!ppt || !existsSync(ppt)) { json(res, 200, { ok: false, reason: '还没上传课件 PPT' }); return; }
      const { data } = readData(root());
      const ai = (data.settings && data.settings.ai) || {};
      if (!ai.key) { json(res, 200, { ok: false, reason: '还没配置 AI Key' }); return; }
      const work = join(root(), 'teaching', 'my-workbench', 'lessons', String(Date.now()));
      mkdirSync(work, { recursive: true });
      const pyT = join(work, 'pptx_text.py');
      writeFileSync(pyT, PPTX_TEXT_PY, 'utf8');
      const outJ = join(work, 'slides.json');
      const rt = runPy([pyT, ppt, outJ], work);
      if (!rt.ok || !existsSync(outJ)) { json(res, 200, { ok: false, reason: String(rt.out || '读课件失败').slice(0, 160) }); return; }
      let lines = [];
      try { lines = JSON.parse(readFileSync(outJ, 'utf8')); } catch { lines = []; }
      const src = lines.join(String.fromCharCode(10)).slice(0, 9000);
      if (src.replace(/\s+/g, '').length < 80) { json(res, 200, { ok: false, reason: '课件里没读到文字' }); return; }
      const sys = [
        '你是初中数学备课组长。只能依据课件原文写教案字段，课件没写的写“课件未涉及”，不许编造。',
        '只输出一个 JSON 对象：',
        '{"course":"课题+课时","type":"新授课/复习课","hours":"1","goals":["目标1","目标2","目标3"],',
        ' "key":"教学重点","hard":"教学难点","analysis":"学情分析","methods":"教学方法","aids":"教具准备","board":"板书设计","homework":"作业布置",',
        ' "steps":[{"name":"情景导入","teacher":"师生互动的具体做法","intent":"设计意图","adjust":"内容调整及原因"}]}',
        '要求：',
        '1) goals 3 条，每条 ≤40 字，用“能说出/会/理解/经历”开头；key ≤50 字；hard ≤60 字（写出学生具体会错在哪）。',
        '1b) analysis 2–3 句（学生已有的基础 + 本课会卡在哪）；methods 2–3 个方法名；aids 具体教具；board 一行板书设计；homework 1–2 句。',
        '2) steps 必须正好用这些 name：情景导入、新知探究、典例精析、练习、当堂检测、课堂总结/板书、布置作业。',
        '3) teacher 2–4 句、60–120 字，写清“教师做什么、学生做什么、用什么题”；intent 1–2 句、30–60 字，写为什么这样设计；',
        '   adjust 1–2 句、30–60 字，写出课件里要改的地方（错字/缺数据/顺序）及原因；没问题的写“无需调整”。',
        '4) 引用课件里的例题编号、数据、原句时要与原文一致。',
      ].join(String.fromCharCode(10));
      let obj = null;
      try {
        const r = await fetch((ai.baseUrl || 'https://api.deepseek.com') + '/chat/completions', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ai.key },
          body: JSON.stringify({
            model: ai.model || 'deepseek-chat',
            temperature: 0.3,
            max_tokens: 3000,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: sys },
              { role: 'user', content: '课件原文（逐页）：' + src },
            ],
          }),
        });
        const j = await r.json();
        if (!r.ok) { json(res, 200, { ok: false, reason: '模型失败：' + JSON.stringify(j).slice(0, 120) }); return; }
        let txt = String((j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '');
        txt = txt.split(String.fromCharCode(96)).join('');
        obj = JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1));
      } catch (e) {
        json(res, 200, { ok: false, reason: '模型返回解析失败：' + String((e && e.message) || e).slice(0, 100) }); return;
      }
      const reqJ = join(work, 'fields.json');
      writeFileSync(reqJ, JSON.stringify(obj), 'utf8');
      const pyF = join(work, 'fill.py');
      writeFileSync(pyF, AI_LESSON_FILL_PY, 'utf8');
      const outDocx = join(work, '教案.docx');
      const rf = runPy([pyF, tpl, reqJ, outDocx], work);
      if (!rf.ok || !existsSync(outDocx)) { json(res, 200, { ok: false, reason: String(rf.out || '回填失败').slice(0, 160) }); return; }
      let info = {};
      try { info = JSON.parse(String(rf.out || '').trim().split(String.fromCharCode(10)).pop() || '{}'); } catch { info = {}; }
      const dDir = join(root(), 'teaching', 'my-workbench', 'deliverables');
      mkdirSync(dDir, { recursive: true });
      const title = String(obj.course || '教案').replace(/[\\/:*?"<>|]/g, '').slice(0, 40);
      const target = join(dDir, title + '-教案.docx');
      copyFileSync(outDocx, target);
      recordDeliverable(root(), { name: basename(target), path: target, kind: 'docx', source: '教案工坊' });
      json(res, 200, { ok: true, path: target, name: basename(target), filled: info.filled || [], course: obj.course || '' });
    });

    /* 用系统默认程序打开（Word 等） */
    add('/my-workbench/api/open', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const p0 = String(b.path || '');
      if (!p0 || !existsSync(p0)) { json(res, 200, { ok: false, reason: '文件不存在' }); return; }
      const teaching = join(root(), 'teaching');
      let canOpen = wbIsInside(teaching, p0);
      if (!canOpen) { try { canOpen = isGradeReportPath(root(), p0); } catch { canOpen = false; } }
      if (!canOpen) { json(res, 200, { ok: false, reason: '只能打开工作区内或质量分析报告目录的文件' }); return; }
      try {
        const via = openWithWps(p0);
        json(res, 200, { ok: true, via });
      } catch (e) {
        try {
          const { spawn: spawn0 } = await import('node:child_process');
          const ch = spawn0('cmd.exe', ['/c', 'start', '', p0], { detached: true, stdio: 'ignore', windowsHide: true });
          ch.unref();
          json(res, 200, { ok: true, via: 'start' });
        } catch (e2) {
          json(res, 200, { ok: false, reason: '系统打开失败，请手动在文件夹中打开' });
        }
      }
    });

    /* 课件 → 草拟课题/目标/重难点 */
    add('/my-workbench/api/lesson/pptx-draft', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const src = String(b.path || '');
      if (!src || !existsSync(src)) { json(res, 200, { ok: false, reason: '没收到课件文件' }); return; }
      const work = join(root(), 'teaching', 'my-workbench', 'lessons', 'draft-' + Date.now());
      mkdirSync(work, { recursive: true });
      const pyF = join(work, 'draft.py');
      writeFileSync(pyF, PPTX_DRAFT_PY, 'utf8');
      const rp = runPy([pyF, src], work);
      if (!rp.ok) { json(res, 200, { ok: false, reason: String(rp.out || '读课件失败').slice(0, 200) }); return; }
      let info = {};
      try { info = JSON.parse(String(rp.out || '').trim().split(String.fromCharCode(10)).pop() || '{}'); } catch { info = {}; }
      json(res, 200, { ok: true, ...info });
    });

    /* 读课件 PPTX 的文字（供教案工坊自动提炼内容） */
    add('/my-workbench/api/lesson/pptx', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const src = String(b.path || '');
      if (!src || !existsSync(src)) { json(res, 200, { ok: false, reason: '没收到课件文件' }); return; }
      const work = join(root(), 'teaching', 'my-workbench', 'lessons', 'pptx-' + Date.now());
      mkdirSync(work, { recursive: true });
      const pyF = join(work, 'pptx_text.py');
      writeFileSync(pyF, PPTX_TEXT_PY, 'utf8');
      const out = join(work, 'slides.json');
      const rp = runPy([pyF, src, out], work);
      if (!rp.ok || !existsSync(out)) { json(res, 200, { ok: false, reason: String(rp.out || '读不了这个课件').slice(0, 200) }); return; }
      let lines = [];
      try { lines = JSON.parse(readFileSync(out, 'utf8')); } catch { lines = []; }
      json(res, 200, { ok: true, lines, text: lines.join(String.fromCharCode(10)), slides: lines.filter((x) => /^第\d+页/.test(x)).length });
    });

    /* 按 Word 模板补空表（用 filling-lesson-plan-tables 的脚本，保证版式不变） */
    add('/my-workbench/api/lesson/fill-template', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const tpl = String(b.path || '');
      const text = String(b.text || '');
      if (!tpl || !existsSync(tpl)) { json(res, 200, { ok: false, reason: '还没选 Word 模板' }); return; }
      if (!text.trim()) { json(res, 200, { ok: false, reason: '还没粘贴教案内容' }); return; }
      const work = join(root(), 'teaching', 'my-workbench', 'lessons', String(Date.now()));
      mkdirSync(work, { recursive: true });
      /* .doc 老格式先用 Word 转成 .docx */
      let tplUse = tpl;
      if (/\.doc$/i.test(tpl) && !/\.docx$/i.test(tpl)) {
        const conv = join(work, '模板.docx');
        try {
          execFileSync('powershell.exe', ['-NoProfile', '-Command',
            "$w=New-Object -ComObject Word.Application; $w.Visible=$false; $d=$w.Documents.Open('" + tpl.replace(/'/g, "''") + "'); $d.SaveAs2('" + conv.replace(/'/g, "''") + "',16); $d.Close(); $w.Quit()"], { stdio: 'ignore', timeout: 120000 });
          if (existsSync(conv)) tplUse = conv;
        } catch { /* 转换失败就用原文件 */ }
      }
      /* 从内容里提课题，用来给产出命名（如「12.1反比例函数」→ 12.1反比例函数共案.docx） */
      let title = '';
      const mTitle = /课题\s*[:：]\s*([^\n]{2,40})/.exec(text);
      if (mTitle) title = mTitle[1].trim();
      if (!title) {
        const m2 = /^\s*(\d+(?:\.\d+)?\s*[^\n]{2,25})/.exec(text.trim());
        if (m2) title = m2[1].trim();
      }
      title = title.replace(/[\\/:*?"<>|]/g, '').slice(0, 40);
      const baseName = title ? (title + '共案') : '教案（已填写）';
      const txt = join(work, 'content.txt');
      writeFileSync(txt, text, 'utf8');
      const scriptDir = join(root(), '.agents', 'skills', 'filling-lesson-plan-tables', 'scripts');
      const pyF = join(work, 'lesson_auto.py');
      writeFileSync(pyF, pySource(LESSON_AUTO_PY), 'utf8');
      const spec = join(work, 'spec.json');
      const out = join(work, baseName + '.docx');
      const rp = runPy([pyF, tplUse, txt, out, spec, scriptDir], work);
      if (!rp.ok) { json(res, 200, { ok: false, reason: String(rp.out || '执行失败').slice(0, 300) }); return; }
      let info = {};
      try { info = JSON.parse(String(rp.out || '').trim().split(String.fromCharCode(10)).pop() || '{}'); } catch { info = {}; }
      if (!info.fills) { json(res, 200, { ok: false, reason: '模板里没匹配到可填的格子（检查字段名是否和模板栏目一致）', raw: String(rp.out).slice(0, 300) }); return; }
      recordDeliverable(root(), { name: baseName + '.docx', path: out, kind: 'docx', source: '教案工坊' });
      json(res, 200, { ok: true, path: out, name: baseName + '.docx', fills: info.fills, verify: info.verify || '', verifyRc: info.verify_rc });
    });

    /* 教案工坊：粘贴教案文本 → 结构化 docx（缺的字段标「待补充」） */
    add('/my-workbench/api/lesson/build', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const text = String(b.text || '');
      if (!text.trim()) { json(res, 200, { ok: false, reason: '还没粘贴教案内容' }); return; }
      const work = join(root(), 'teaching', 'my-workbench', 'lessons', String(Date.now()));
      mkdirSync(work, { recursive: true });
      const txt = join(work, 'lesson.txt');
      writeFileSync(txt, text, 'utf8');
      const pyF = join(work, 'build_lesson.py');
      writeFileSync(pyF, pySource(LESSON_PY), 'utf8');
      const out = join(work, '教学设计.docx');
      const rp = runPy([pyF, txt, out], work);
      if (!rp.ok || !existsSync(out)) { json(res, 200, { ok: false, reason: String(rp.out || '生成失败').slice(0, 200) }); return; }
      let meta = { missing: [], filled: [] };
      try { meta = JSON.parse(readFileSync(out + '.json', 'utf8')); } catch { /* 忽略 */ }
      recordDeliverable(root(), { name: '教学设计.docx', path: out, kind: 'docx', source: '教案工坊' });
      json(res, 200, { ok: true, path: out, missing: meta.missing || [], filled: meta.filled || [] });
    });

    /* 立即扫描一次下载目录里的四率表 */
    add('/my-workbench/api/compare/fourrate/auto', ['POST'], async (req, res) => {
      await autoImportFourRate();
      const { data } = readData(root());
      const st0 = wbTeacherStats(data);
      json(res, 200, { ok: true, withTeacher: st0.withTeacher, total: st0.classes || st0.withTeacher || 0, classTeachers: st0.classTeachers, subjects: st0.subjects });
    });

    /* 解析七天网络「一分四率表」xlsx，把任课教师写进班级 */
    add('/my-workbench/api/compare/fourrate', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const src = String(b.path || '');
      if (!src || !existsSync(src)) { json(res, 200, { ok: false, reason: '没收到文件' }); return; }
      const work = join(root(), 'teaching', 'my-workbench', 'tmp');
      mkdirSync(work, { recursive: true });
      const isPdf = /\.pdf$/i.test(src);
      const pyF = join(work, isPdf ? 'fourrate_pdf.py' : 'fourrate.py');
      writeFileSync(pyF, isPdf ? FOURRATE_PDF_PY_FIXED : FOURRATE_PY_FIXED, 'utf8');
      const out = join(work, 'fourrate.json');
      const rp = runPy([pyF, src, out], work);
      if (!rp.ok || !existsSync(out)) { json(res, 200, { ok: false, reason: '解析失败：' + String(rp.out || '').slice(0, 160) }); return; }
      const rows = JSON.parse(readFileSync(out, 'utf8'));
      if (!rows.length) { json(res, 200, { ok: false, reason: '没找到「班级 + 任课教师」两列' }); return; }
      const { data } = readData(root());
      const fallbackSub = wbNormSubject(b.subject || '') || wbSubjectFromText(src) || wbNormSubject(((data.settings || {}).profile || {}).subject || '');
      /* 用统一映射：不要求班级已在 data.classes；同时回写已有班级 teacher 与已有考试 teacher。 */
      const applied = wbApplyFourRateRows(data, rows, fallbackSub);
      save(data);
      json(res, 200, { ok: true, matched: applied.applied, total: rows.length, rows, teachers: applied.applied, subjects: applied.subjects });
    });

    /* 成绩单导出 Excel */
    add('/my-workbench/api/scores/export', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const cls = data.classes.find((c) => c.id === b.classId) || null;
      const ex = data.exams.find((e) => e.id === b.examId)
        || (data.exams || []).filter((e) => e.classId === (cls ? cls.id : '')).slice(-1)[0] || null;
      if (!cls || !ex) { json(res, 200, { ok: false, reason: '还没有班级或考试' }); return; }
      const list = (ex.students || []).slice().sort((a, b2) => b2.score - a.score);
      if (!list.length) { json(res, 200, { ok: false, reason: '这场考试还没有学生成绩' }); return; }
      const full = Number(ex.full) || 150;
      const avg = list.reduce((s, x) => s + Number(x.score || 0), 0) / list.length;
      const rows = list.map((s, i) => [
        s.name, Number(s.score) || 0, i + 1,
        Math.round((Number(s.score) - avg) * 10) / 10,
        Number(s.score) >= full * 0.9 ? '优秀' : Number(s.score) >= full * 0.6 ? '及格' : '待提高',
      ]);
      const work = join(root(), 'teaching', 'my-workbench', 'exports');
      mkdirSync(work, { recursive: true });
      const jp = join(work, 'export.json');
      writeFileSync(jp, JSON.stringify({ title: cls.name + '-' + ex.name, heads: ['姓名', '总分', '班名次', '与班均差', '等级'], rows }, null, 2), 'utf8');
      const pyF = join(work, 'gen_export.py');
      writeFileSync(pyF, EXPORT_PY, 'utf8');
      const out = join(work, cls.name + '-' + ex.name + '.xlsx');
      const rp = runPy([pyF, jp, out], work);
      if (rp.ok && existsSync(out)) {
        recordDeliverable(root(), { name: basename(out), path: out, kind: 'xlsx', source: '成绩单' });
        json(res, 200, { ok: true, path: out, count: rows.length });
      }
      else json(res, 200, { ok: false, reason: String(rp.out || '导出失败').slice(0, 200) });
    });

    /* 待办：加 / 勾选 / 删 */
    add('/my-workbench/api/todos/add', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const text = String(b.text || '').trim();
      if (!text) { json(res, 400, { ok: false, reason: '内容不能为空' }); return; }
      data.todos = (data.todos || []).concat([{ id: newId('t_'), text, done: false, at: nowIso() }]);
      save(data);
      json(res, 200, { ok: true });
    });
    add('/my-workbench/api/todos/toggle', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const t = (data.todos || []).find((x) => x.id === b.id);
      if (t) { t.done = !t.done; save(data); }
      json(res, 200, { ok: !!t });
    });
    add('/my-workbench/api/todos/delete', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      data.todos = (data.todos || []).filter((x) => x.id !== b.id);
      save(data);
      json(res, 200, { ok: true });
    });

    /* 鼓励语：每次打开工作台联网抓取一条正能量句子并归档（cheers.json）；断网/限流时回退到往期收录或前端内置句 */
    add('/my-workbench/api/cheer', ['GET'], async (req, res) => {
      let exclude = '';
      try { const u0 = new URL(String(req.url || '/'), 'http://127.0.0.1'); exclude = String(u0.searchParams.get('exclude') || '').trim().slice(0, 80); } catch (e) { /* 忽略 */ }
      const ARCHIVE = join(root(), 'teaching', 'my-workbench', 'cheers.json');
      let archive = [];
      try { const a0 = JSON.parse(readFileSync(ARCHIVE, 'utf8')); if (Array.isArray(a0)) archive = a0.filter((x) => x && typeof x.text === 'string'); } catch (e) { archive = []; }
      const cleanT = (t) => String(t || '').replace(/\s+/g, ' ').replace(/^["'“”‘’「」『』\s]+|["'“”‘’「」『』\s]+$/g, '').trim();
      const BAD = /(死|自杀|抑郁|绝望|痛苦|悲伤|难过|眼泪|孤独|凄凉|离别|诀别|遗憾|错过|失去|哀伤|哀愁|忧愁|哭|疾病|癌|墓|坟|奈何|醉|酒|相思|失恋|分手|恨|地狱|血|杀|鬼|魂|瘾|毒|散场|断肠|破碎|心碎|命苦|受苦|劳累|疲惫|放弃|失败|认输|败北|衰败|BUG|代码|编程|爱恋|恋爱|情人|恋人|亲吻|拥抱|嫁|娶|左肩|右肩|傻白甜)/;
      const POS = /(希望|梦想|未来|努力|坚持|勇敢|勇气|相信|热爱|成长|光芒|阳光|温暖|力量|前行|远方|青春|奋斗|加油|进步|改变|开始|出发|值得|美好|温柔|认真|耐心|从容|底气|花开|星辰|山海|晨光|春风|拼搏|脚踏实地|不负|向前|向上|起飞|勤奋|积累|厚积薄发|追光|奔赴|种子|生根|发芽|开花|结果|耕耘|收获|播种|读书|学习|知识|课堂|学生|孩子|老师|教师|少年|信念|方向|目标|理想|坚强|坚韧|幸福|精彩|奇迹|时光|岁月|付出|回报|脚步|步伐|前进|沉淀|只争朝夕|披荆斩棘|乘风破浪|长风破浪|桃李|园丁|陪伴|守护|同行|自信|乐观|积极)/;
      const goodT = (t, maxLen) => {
        const x = cleanT(t);
        if (x.length < 8 || x.length > (maxLen || 58)) return '';
        if (!/[\u4e00-\u9fff]/.test(x) || /[<>]|https?:\/\//i.test(x)) return '';
        if (BAD.test(x)) return '';
        return x;
      };
      const fetchJ = async (url, ms) => {
        const ac = new AbortController();
        const tm = setTimeout(() => { try { ac.abort(); } catch (e) {} }, ms);
        try {
          const r = await fetch(url, { headers: { 'user-agent': 'DSH-MyWorkbench/1.0', accept: 'application/json' }, signal: ac.signal });
          if (!r || !r.ok) return null;
          return await r.json();
        } catch (e) { return null; }
        finally { clearTimeout(tm); }
      };
      const ts = Date.now();
      const pad2d = (n) => String(n).padStart(2, '0');
      const dayKey = (dt) => dt.getFullYear() + '-' + pad2d(dt.getMonth() + 1) + '-' + pad2d(dt.getDate());
      const dayKeys = [];
      for (let k = 0; k < 3; k++) { const dd = new Date(Date.now() - k * 86400000); dayKeys.push(dayKey(dd)); }
      const jobs = [
        fetchJ('https://uapis.cn/api/v1/saying/random?tag=' + encodeURIComponent('励志') + '&_=' + ts + 'a' + Math.floor(Math.random() * 999), 2600),
        fetchJ('https://uapis.cn/api/v1/saying/random?tag=' + encodeURIComponent('成长') + '&_=' + ts + 'b' + Math.floor(Math.random() * 999), 2600),
        fetchJ('https://v1.hitokoto.cn/?c=k&c=d&c=i&encode=json&_=' + ts + 'a' + Math.floor(Math.random() * 999), 2400),
      ];
      for (const dk of dayKeys) jobs.push(fetchJ('https://open.iciba.com/dsapi/?date=' + dk + '&_=' + ts, 2400));
      const fetched = await Promise.all(jobs);
      const [u1, u2, h1] = fetched;
      const ics = fetched.slice(3);
      const cands = [];
      const addC = (text, source, from, maxLen, allowWarm) => {
        const x = goodT(text, maxLen);
        if (!x) return;
        const warm = allowWarm && /(暖|温柔|陪伴|守护|亲手|微笑|幸福|清晨|阳光|花开|星|海|山|光|希望|善良|美好|热爱)/.test(x);
        if (!(POS.test(x) || warm)) return;
        if (!cands.some((c) => c.text === x)) cands.push({ text: x, source, from: from || '' });
      };
      if (u1 && u1.content) addC(u1.content, 'UAPI 一言 · 励志', cleanT(u1.author || u1.source || ''));
      if (u2 && u2.content) addC(u2.content, 'UAPI 一言 · 成长', cleanT(u2.author || u2.source || ''));
      if (h1 && h1.hitokoto) addC(h1.hitokoto, '一言 · ' + (h1.type === 'k' ? '哲思' : h1.type === 'i' ? '诗词' : '文学'), cleanT(h1.from_who || h1.from || ''));
      for (const ic of ics) { if (ic && ic.note) addC(ic.note, '金山词霸 · 每日一句', '', 50, true); }
      const archived = (x) => archive.some((a) => a.text === x);
      let pick = null;
      const freshNew = cands.filter((c) => c.text !== exclude && !archived(c.text));
      if (freshNew.length) pick = freshNew[Math.floor(Math.random() * freshNew.length)];
      if (!pick && archive.length >= 2) {
        const freshOld = cands.filter((c) => c.text !== exclude && archived(c.text));
        if (freshOld.length) pick = freshOld[Math.floor(Math.random() * freshOld.length)];
      }
      if (!pick && archive.length >= 2) {
        const pool = archive.filter((a) => a.text !== exclude);
        if (pool.length) { const a = pool[Math.floor(Math.random() * pool.length)]; json(res, 200, { ok: true, text: a.text, source: a.source || '往期收录', from: a.from || '', mode: 'archive', at: nowIso(), count: archive.length }); return; }
      }
      if (!pick) { json(res, 200, { ok: false, mode: 'offline', at: nowIso(), count: archive.length }); return; }
      const wasArchived = archived(pick.text);
      if (!wasArchived) {
        archive.push({ text: pick.text, source: pick.source, from: pick.from || '', at: nowIso() });
        archive = archive.slice(-400);
        try { writeFileSync(ARCHIVE, JSON.stringify(archive, null, 1), 'utf8'); } catch (e) { /* 收录失败不影响返回 */ }
      }
      json(res, 200, { ok: true, text: pick.text, source: pick.source, from: pick.from || '', mode: wasArchived ? 'archive' : 'online', at: nowIso(), count: archive.length });
    });

    /* 天气：先用本机缓存，30 分钟过期；自动按 IP 定位 */
    add('/my-workbench/api/weather', ['GET'], async (req, res) => {
      const { data } = readData(root());
      const cache = (data.settings && data.settings.weather) || {};
      let force = false;
      try {
        const u0 = new URL(String(req.url || '/'), 'http://127.0.0.1');
        force = u0.searchParams.get('refresh') === '1';
      } catch { /* 忽略 */ }
      const fresh = !force && cache.payload && cache.payload.v === 2 && (Date.now() - Number(cache.at || 0) < 10 * 60 * 1000);
      if (fresh) { json(res, 200, { ok: true, cached: true, ...cache.payload }); return; }
      try {
        const place = (data.settings.weather && data.settings.weather.place) || null;
        let lat = place && place.lat, lon = place && place.lon, city = place && place.name ? place.name : (cache.city || '');
        if (!lat || !lon) {
          const loc = await (await fetch('https://ipwho.is/', { headers: { 'user-agent': 'DSH-MyWorkbench' } })).json();
          if (loc && loc.success !== false && loc.latitude) { lat = loc.latitude; lon = loc.longitude; city = loc.city || ''; }
        }
        if (!lat || !lon) { json(res, 200, { ok: false, reason: '定位失败' }); return; }
        const u = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon
          + '&current=temperature_2m,weather_code,relative_humidity_2m,wind_speed_10m,wind_direction_10m,apparent_temperature,precipitation,cloud_cover,pressure_msl'
          + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,sunrise,sunset'
          + '&hourly=temperature_2m,weather_code,precipitation_probability,uv_index'
          + '&timezone=auto&forecast_days=2';
        const w = await (await fetch(u, { headers: { 'user-agent': 'DSH-MyWorkbench' } })).json();
        if (!w || !w.current) { json(res, 200, { ok: false, reason: '取天气失败' }); return; }
        const code = Number(w.current.weather_code);
        const txt = wmoText(code);
        const d0 = (w.daily || {});
        const hh = (w.hourly || {});
        const hTimes = Array.isArray(hh.time) ? hh.time : [];
        let hi = 0;
        try {
          const nn = new Date();
          const pad2w = (x) => String(x).padStart(2, '0');
          const keyW = String((w.current && w.current.time) || '').slice(0, 13) || (nn.getFullYear() + '-' + pad2w(nn.getMonth() + 1) + '-' + pad2w(nn.getDate()) + 'T' + pad2w(nn.getHours()));
          const kk = hTimes.findIndex((t) => String(t).slice(0, 13) >= keyW);
          if (kk >= 0) hi = kk;
        } catch (e) { /* 忽略 */ }
        const hourly = [];
        for (let k = hi; k < Math.min(hTimes.length, hi + 4); k++) {
          hourly.push({
            time: String(hTimes[k]).slice(11, 16),
            temp: (hh.temperature_2m || [])[k],
            text: wmoText(Number((hh.weather_code || [])[k])),
            pop: (hh.precipitation_probability || [])[k],
          });
        }
        const uvArr = Array.isArray(hh.uv_index) ? hh.uv_index : [];
        const uvNow = uvArr.length ? uvArr[Math.min(hi, uvArr.length - 1)] : null;
        const payload = {
          v: 2,
          hourly,
          ok: true, lat, lon, city,
          current: {
            temp: w.current.temperature_2m, code, text: txt, humidity: w.current.relative_humidity_2m, wind: w.current.wind_speed_10m,
            feelsLike: w.current.apparent_temperature, windDir: w.current.wind_direction_10m, precipitation: w.current.precipitation,
            cloud: w.current.cloud_cover, pressure: w.current.pressure_msl, uv: uvNow,
          },
          today: {
            max: (d0.temperature_2m_max || [])[0], min: (d0.temperature_2m_min || [])[0], pop: (d0.precipitation_probability_max || [])[0],
            text: wmoText(Number((d0.weather_code || [])[0])), uvMax: (d0.uv_index_max || [])[0], sunrise: (d0.sunrise || [])[0], sunset: (d0.sunset || [])[0],
          },
          tomorrow: {
            max: (d0.temperature_2m_max || [])[1], min: (d0.temperature_2m_min || [])[1], pop: (d0.precipitation_probability_max || [])[1],
            text: wmoText(Number((d0.weather_code || [])[1])), uvMax: (d0.uv_index_max || [])[1],
          },
          advice: weatherAdvice(w.current.temperature_2m, code, Number((d0.precipitation_probability_max || [])[1]), Number((d0.temperature_2m_max || [])[1]), Number((d0.temperature_2m_min || [])[1])),
          at: nowIso(),
        };
        data.settings.weather = { at: Date.now(), city, place: (data.settings.weather && data.settings.weather.place) || null, payload };
        save(data);
        json(res, 200, payload);
      } catch (e) {
        json(res, 200, { ok: false, reason: '连不上天气服务：' + String((e && e.message) || e) });
      }
    });

    /* 手动设置城市（定位不准时用） */
    add('/my-workbench/api/weather/place', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const name = String(b.name || '').trim();
      const { data } = readData(root());
      if (!name) {
        data.settings.weather.place = null;
        data.settings.weather.at = 0;
        save(data);
        json(res, 200, { ok: true, place: null });
        return;
      }
      try {
        const g = await (await fetch('https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(name) + '&count=8&language=zh&format=json', {
          headers: { 'user-agent': 'DSH-MyWorkbench' },
        })).json();
        const list = (g && g.results) || [];
        /* 同名乡镇很多，取人口最多的那个（通常是地级市/县） */
        const hit = list.slice().sort((a, b) => (Number(b.population) || 0) - (Number(a.population) || 0))[0];
        if (!hit) { json(res, 200, { ok: false, reason: '找不到这个城市' }); return; }
        data.settings.weather.place = {
          name: String(hit.name || name),
          lat: hit.latitude,
          lon: hit.longitude,
          admin1: String(hit.admin1 || ''),
        };
        data.settings.weather.at = 0;
        save(data);
        json(res, 200, { ok: true, place: data.settings.weather.place });
      } catch (e) {
        json(res, 200, { ok: false, reason: '查城市失败：' + String((e && e.message) || e) });
      }
    });

    /* 课前提醒设置 / 测试 */
    add('/my-workbench/api/reminder/save', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      /* 提醒到几号（YYYY-MM-DD，含当天）：没传/不合法则默认到本月最后一天 */
      const nowD = new Date();
      const pad2r = (x) => String(x).padStart(2, '0');
      const monthEnd = nowD.getFullYear() + '-' + pad2r(nowD.getMonth() + 1) + '-' + pad2r(new Date(nowD.getFullYear(), nowD.getMonth() + 1, 0).getDate());
      let until = String(b.remindUntil || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) until = monthEnd;
      const planAt = nowIso();
      const memoTime0 = String(b.memoTime || '20:00').trim();
      const memoTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(memoTime0) ? memoTime0 : '20:00';
      const prevRem = data.settings.reminder || {};
      const prevEmail = prevRem.email || {};
      const allowedChannels = ['system', 'serverchan', 'pushplus', 'email', 'webhook'];
      const nextChannel = allowedChannels.indexOf(String(b.channel || 'system')) >= 0 ? String(b.channel || 'system') : 'system';
      /* 浏览器不回显已保存的密钥：留空 = 保留同一渠道下已加密保存的旧值；换渠道未填新值则清掉旧渠道凭据；切回系统通知等渠道会清除不适用凭据。 */
      const inputToken = String(b.token || '').trim();
      const nextToken = (nextChannel === 'serverchan' || nextChannel === 'pushplus') ? (inputToken || (prevRem.channel === nextChannel ? String(prevRem.token || '') : '')) : '';
      const inputWebhook = String(b.webhook || '').trim();
      const nextWebhook = nextChannel === 'webhook' ? (inputWebhook || (prevRem.channel === 'webhook' ? String(prevRem.webhook || '') : '')) : '';
      const inputPass = String((b.email && b.email.pass) || '');
      const nextPass = nextChannel === 'email' ? (inputPass || (prevRem.channel === 'email' ? String(prevEmail.pass || '') : '')) : '';
      data.settings.reminder = {
        enabled: !!b.enabled,
        morningBrief: b.morningBrief !== false,
        advance: Math.min(120, Math.max(0, Number(b.advance) || 0)),
        channel: nextChannel,
        webhook: nextWebhook,
        token: nextToken,
        email: {
          host: String((b.email && b.email.host) || 'smtp.qq.com'),
          port: Number((b.email && b.email.port) || 465),
          user: String((b.email && b.email.user) || ''),
          pass: nextPass,
          to: String((b.email && b.email.to) || ''),
        },
        remindUntil: until,
        planAt,
        asked: true,
        memoEnabled: !!b.memoEnabled,
        memoTime,
        lastMemoReminder: prevRem.lastMemoReminder || '',
        sent: (prevRem.sent && typeof prevRem.sent === 'object') ? prevRem.sent : {},
        alerts: Array.isArray(prevRem.alerts) ? prevRem.alerts : [],
      };
      /* 保存设置不再清空已发记录，避免同一天重复提醒；相同课程/同一备忘时间/同一早报用持久化 key 去重。 */
      data.settings.reminderPlanAt = planAt;
      save(data);
      /* 双向对接：工作台提醒设置即课程表提醒设置 */
      try {
        const ctF = join(root(), 'teaching', 'course-table', 'data.json');
        if (existsSync(ctF)) {
          const ct = wbReadVaultJson(ctF, root(), 'course');
          if (!ct) throw new Error('课程表数据不可读');
          ct.reminder = {
            ...(ct.reminder || {}),
            desktop: !!data.settings.reminder.enabled,
            /* 只有“课前提醒”真正开启才把微信通道记为开启；备忘提醒单独开启时不能反向把课前提醒打开 */
            wechat: !!(data.settings.reminder.enabled && data.settings.reminder.channel === 'serverchan'),
            defaultMinutes: data.settings.reminder.advance || 10,
            /* 课程表侧只在工作台选中的渠道就是 Server酱时保留 SendKey，其他渠道不能沿用旧密钥把渠道改回去 */
            sctKey: data.settings.reminder.channel === 'serverchan' ? String(data.settings.reminder.token || '') : '',
          };
          wbWriteVaultJson(ctF, ct, root(), 'course');
        }
      } catch { /* 忽略 */ }
      try { wbSyncCourseAlarms(root()); } catch { /* 闹钟同步失败不阻断保存 */ }
      json(res, 200, { ok: true, reminder: redactReminderForClient(data.settings.reminder) });
    });

    add('/my-workbench/api/reminder/test', ['POST'], async (req, res) => {
      try {
        const { data } = readData(root());
        const r = data.settings.reminder || {};
        const now = new Date();
        const mins = now.getHours() * 60 + now.getMinutes();
        /* 用“今日课程”卡片里的真实下一节课和“教学备忘”卡片里的真实未完成事项，生成与正式提醒同格式的测试预览 */
        const info = reminderInfoFor(root(), data) || { todayList: [] };
        const nextCourse = (info.todayList || []).map((c) => {
          const mm = /^(\d{1,2}):(\d{2})$/.exec(String(c.start || ''));
          return { ...c, startMin: mm ? Number(mm[1]) * 60 + Number(mm[2]) : -1 };
        }).filter((c) => c.startMin > mins).sort((a, b) => a.startMin - b.startMin)[0] || null;
        const memoLine = memoReminderLine(data);
        const lead = Math.max(0, Number(r.advance || 10));
        const lines = [];
        if (r.enabled && nextCourse) {
          lines.push('【测试预览】' + courseReminderText(nextCourse, lead, !!r.memoEnabled, data));
        } else if (r.enabled) {
          lines.push('【测试】今天没有待上的课程。');
          if (r.memoEnabled && memoLine) lines.push(memoLine);
        } else if (r.memoEnabled) {
          lines.push('【教学备忘提醒】（测试）');
          lines.push(memoLine || '备忘录：暂无未完成事项');
        } else {
          lines.push('这是一条提醒通道测试。当前没有开启课前提醒或教学备忘提醒。');
        }
        const sayTest = (r.enabled && nextCourse) ? ('测试预览：' + wbVoiceCourse(nextCourse, lead) + (r.memoEnabled ? ' ' + wbVoiceMemo(data) : '')) : (r.memoEnabled ? ('测试预览：叮咚！' + wbVoiceMemo(data).replace(/^另外，/, '')) : '这是一条提醒测试，祝你工作顺利！');
        const sent = await sendReminder(lines.join(String.fromCharCode(10)), '提醒测试', undefined, sayTest);
        json(res, 200, sent);
      } catch (e) { json(res, 200, { ok: false, err: String((e && e.message) || e).slice(0, 180) }); }
    });

    add('/my-workbench/api/reminder/alarm-test', ['POST'], async (req, res) => {
      try {
        const sent = await sendReminder(['【系统闹钟测试】', '这是电脑提醒测试：系统提示音 + 桌面通知。'].join(String.fromCharCode(10)), '提醒测试', true, '叮咚！这是一条系统闹钟测试。以后上课前，我会用可爱童声提醒你哦。');
        json(res, 200, sent);
      } catch (e) { json(res, 200, { ok: false, err: String((e && e.message) || e).slice(0, 180) }); }
    });

    /* 错题重组：按本班/年级错题库生成一份重做卷（数学=原题裁图；非数学=同类型变式题组重测卷）。 */
    add('/my-workbench/api/analysis/retest', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const { data } = readData(root());
        const scope = String(b.scope || 'grade') === 'class' ? 'class' : 'grade';
        const all = data.errorBank || [];
        let cls = null;
        if (scope === 'class') {
          cls = (data.classes || []).find((c) => c.id === b.classId || c.name === b.classId) || null;
          if (!cls) { json(res, 200, { ok: false, reason: '请选择班级' }); return; }
        }
        const pool = all.filter((x) => scope === 'grade' || x.classId === cls.id || x.className === cls.name);
        const availKeys = new Set(pool.map((x) => String(x.examName || '') + '|' + wbNormSubject(x.subject || '数学', '数学')));
        const wantKeys = Array.isArray(b.examKeys) ? b.examKeys.map(String).filter(Boolean)
          : (Array.isArray(b.examNames) ? b.examNames.map(String).filter(Boolean).map((n) => n + '|数学') : []);
        const picked = Array.from(new Set(wantKeys.filter((k) => availKeys.has(k))));
        if (!picked.length) { json(res, 200, { ok: false, reason: '请至少勾选一场考试' }); return; }
        const subjectSet = Array.from(new Set(picked.map((k) => k.slice(k.lastIndexOf('|') + 1))));
        if (subjectSet.length > 1) { json(res, 200, { ok: false, reason: '请选择同一学科的考试再生成重测卷（当前勾选了：' + subjectSet.join('、') + '）；一次生成一份学科重测卷' }); return; }
        const subject = subjectSet[0] || '数学';
        const isMath = subject === '数学';
        /* 每场考试：同班同题号只保留最新一份 */
        const shortName = (nm) => {
          let s0 = String(nm || '').trim();
          s0 = s0.replace(/^20\d{2}[.\-]?\d{1,2}[.\-]?\d{1,2}/, '').replace(/^20\d{6,8}/, '');
          s0 = s0.replace(/(?:[一二三四五六七八九]|\d{1,2})年级|初[一二三]|高[一二三]/g, '').replace(/原始分报告/g, '').replace(/考试$/, '').trim();
          return s0 || '考试';
        };
        const exams = picked.map((key) => {
          const i = key.lastIndexOf('|'); const examName = key.slice(0, i); const subj = key.slice(i + 1);
          const rows = pool.filter((y) => String(y.examName || '') === examName && wbNormSubject(y.subject || '数学', '数学') === subj);
          const byNo = new Map();
          for (const x of rows) {
            const k = String(x.classId || x.className || '') + '|' + String(x.no);
            const prev = byNo.get(k);
            if (!prev || String(x.createdAt || '') >= String(prev.createdAt || '')) byNo.set(k, x);
          }
          const items = Array.from(byNo.values()).map((x) => ({
            no: String(x.no || ''), type: String(x.type || ''), score: Number(x.score) || 0,
            topic: String(x.topic || ''), image: String(x.image || ''), dir: String(x.dir || ''), examName,
          }));
          const dir = String((rows[0] || {}).dir || '');
          return { key, examName, short: shortName(examName), subject: subj, dir, items };
        });
        const label = scope === 'grade' ? '年级' : (cls.name || '班级');
        const now = new Date(); const pad2 = (n) => String(n).padStart(2, '0');
        const stamp = now.getFullYear() + pad2(now.getMonth() + 1) + pad2(now.getDate()) + '-' + pad2(now.getHours()) + pad2(now.getMinutes());
        const shortList = exams.map((e) => e.short);
        const totalScore0 = exams.reduce((sum, e) => sum + e.items.reduce((s1, it) => s1 + (Number(it.score) || 0), 0), 0);
        const timeMinutes = totalScore0 > 170 ? 120 : 90;
        const baseName = ('错题重组卷-' + (isMath ? '' : subject + '-') + label + '-' + shortList.join('+')).replace(/[\\/:*?"<>|\s]/g, '');
        const baseDir = join(root(), 'teaching', 'my-workbench', 'retest');
        const work = join(baseDir, baseName + '-' + stamp); mkdirSync(work, { recursive: true });
        const outDocx = join(work, baseName + '-' + stamp + '.docx');
        const outPdf = join(work, baseName + '-' + stamp + '.pdf');
        const specPath = join(work, 'spec.json');
        const subtitle = '（' + shortList.join(' · ') + ' 错题重组）';
        const spec = isMath ? { title: '九年级数学错题重组卷', subtitle, timeMinutes, scopeLabel: label, out: outDocx, exams }
          : { title: '九年级' + subject + '错题重测卷', subtitle, timeMinutes, scopeLabel: label, out: outDocx, exams: exams.map((e) => ({ examName: e.examName, short: e.short, subject: e.subject, dir: e.dir, items: e.items })) };
        writeFileSync(specPath, JSON.stringify(spec), 'utf8');
        const jobId = 'rtj_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
        const job = { id: jobId, status: 'running', scope, label, subject, examNames: exams.map((e) => e.examName), startedAt: nowIso(), name: basename(outDocx) };
        wbRetestJobs.set(jobId, job);
        json(res, 200, { ok: true, queued: true, jobId });
        /* 关键是别在这里 await：响应已经发出，子进程异步跑；其它页面/接口仍由 Node 正常响应。 */
        (async () => {
          try {
            const script = isMath ? join(WB_PLUGIN_DIR, 'build_retest_paper.py') : join(root(), 'teaching', 'my-workbench', 'skills', 'junior-math-score-diagnosis', 'scripts', 'build_subject_retest.py');
            const rp = await wbRunPyAsync([script, specPath], work, 280000);
            if (!rp.ok || !existsSync(outDocx)) throw new Error('生成失败：' + String((rp && rp.out) || '').slice(-260));
            let info = {};
            try { info = JSON.parse(readFileSync(join(work, 'paper_info.json'), 'utf8')); } catch { info = {}; }
            /* 同时导出 PDF（WPS Writer COM；异步执行，失败也不影响 Word 交付） */
            try { await wbSpawnAsync('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(WB_PLUGIN_DIR, 'docx_to_pdf.ps1'), outDocx, outPdf], { timeout: 120000 }); } catch { /* 忽略 */ }
            const paper = {
              id: 'rt_' + Date.now(), name: basename(outDocx), path: outDocx,
              pdfPath: existsSync(outPdf) ? outPdf : '', pdfName: existsSync(outPdf) ? basename(outPdf) : '',
              scope, classId: cls ? cls.id : '', className: cls ? cls.name : '',
              examNames: exams.map((e) => e.examName), subject, kind: isMath ? 'math' : 'subject',
              count: info.count || 0, totalScore: info.totalScore || 0, pages: info.pages || 0, at: nowIso(),
            };
            /* 完成时重新读盘，避免把用户后台使用期间的新修改覆盖掉。 */
            const fresh = readData(root()).data;
            fresh.retestPapers = [paper, ...(fresh.retestPapers || [])].slice(0, 30);
            save(fresh);
            try { recordDeliverable(root(), { name: paper.name, path: paper.path, kind: 'docx', source: '错题重组' }); } catch { /* 忽略 */ }
            Object.assign(job, { status: 'done', paper, finishedAt: nowIso() });
          } catch (e) {
            Object.assign(job, { status: 'failed', reason: String((e && e.message) || e).slice(0, 300), finishedAt: nowIso() });
          }
        })();
      } catch (e) {
        json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 200) });
      }
    });

    /* 错题重组后台任务查询（只读内存任务表；页面切换不影响任务）。 */
    add('/my-workbench/api/analysis/retest/status', ['GET'], (req, res) => {
      try {
        const u = new URL(String(req.url || '/'), 'http://127.0.0.1');
        const id = String(u.searchParams.get('id') || '');
        if (id) {
          const j = wbRetestJobs.get(id);
          if (!j) { json(res, 200, { ok: false, reason: '生成任务不存在（可能程序重启过）' }); return; }
          json(res, 200, { ok: true, job: j, status: j.status, paper: j.paper || null, reason: j.reason || '' });
          return;
        }
        const jobs = Array.from(wbRetestJobs.values()).slice(-30).map((j) => ({ id: j.id, status: j.status, scope: j.scope, label: j.label, examNames: j.examNames, startedAt: j.startedAt, finishedAt: j.finishedAt || '', reason: j.reason || '', paper: j.paper || null }));
        json(res, 200, { ok: true, jobs });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 200) }); }
    });
    /* 删除一份错题重组卷（连同 Word/PDF 文件） */
    add('/my-workbench/api/retest/delete', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const id = String(b.id || '');
        const { data } = readData(root());
        const it = (data.retestPapers || []).find((x) => x.id === id) || null;
        if (!it) { json(res, 200, { ok: false, reason: '记录不存在' }); return; }
        data.retestPapers = (data.retestPapers || []).filter((x) => x.id !== id);
        data.deliverables = (data.deliverables || []).filter((x) => x.path !== it.path);
        save(data);
        try {
          const root0 = root();
          const teaching = join(root0, 'teaching');
          for (const p0 of [it.path, it.pdfPath]) {
            if (!p0) continue;
            const fp = resolve(String(p0));
            if (wbIsInside(teaching, fp) && existsSync(fp)) rmSync(fp, { force: true });
          }
          const d0 = it.path ? dirname(resolve(String(it.path))) : '';
          if (d0 && wbIsInside(join(teaching, 'my-workbench', 'retest'), d0) && existsSync(d0)) { try { rmSync(d0, { recursive: true, force: true }); } catch { /* 忽略 */ } }
        } catch { /* 忽略 */ }
        json(res, 200, { ok: true });
      } catch (e) {
        json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 160) });
      }
    });

    /* 内置教师头像（用户提供的 zip → 320px WebP）。只读白名单，不读取任意文件。 */
    add('/my-workbench/api/avatar/builtin', ['GET'], (req, res) => {
      try {
        const u = new URL(String(req.url || '/'), 'http://127.0.0.1');
        const id = String(u.searchParams.get('id') || '');
        const meta = TEACHER_AVATAR_BY_ID[id];
        if (!meta) { json(res, 404, { ok: false, reason: '头像不存在' }); return; }
        const fp = join(WB_AVATAR_DIR, meta.file);
        if (!existsSync(fp)) { json(res, 404, { ok: false, reason: '头像素材缺失' }); return; }
        const buf = readFileSync(fp);
        res.statusCode = 200;
        res.setHeader('Content-Type', /\.png$/i.test(meta.file) ? 'image/png' : 'image/webp');
        res.setHeader('Content-Length', String(buf.length));
        res.setHeader('Cache-Control', 'private, max-age=86400');
        res.end(buf);
      } catch (e) { json(res, 500, { ok: false, reason: String((e && e.message) || e).slice(0, 120) }); }
    });

    /* 用户资料 */
    add('/my-workbench/api/profile/save', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const p = data.settings.profile || {};
      const nextSubject = String(b.subject || p.subject || '').trim();
      const nextTextbook = String(b.textbook != null ? b.textbook : (p.textbook || '')).trim();
      if (!nextTextbook) { json(res, 200, { ok: false, reason: '教材版本为必填：请选择或填写你实际使用的教材版本' }); return; }
      data.settings.profile = {
        name: String(b.name || p.name || '').trim(),
        grade: String(b.grade || p.grade || '').trim(),
        subject: nextSubject,
        textbook: nextTextbook,
        avatar: normalizeAvatar(b.avatar || p.avatar || '', nextSubject),
        school: String(b.school != null ? b.school : (p.school || '')).trim(),
        classes: Array.isArray(b.classes) ? b.classes.map((x) => String(x)).filter(Boolean) : (p.classes || []),
        done: b.done === false ? false : true,
        updatedAt: nowIso(),
      };
      save(data);
      json(res, 200, { ok: true, profile: data.settings.profile });
    });

    /* 教材版本：先试教育部官网用书目录，取不到就列常用版本 */
    add('/my-workbench/api/textbooks', ['GET', 'POST'], async (req, res) => {
      const url = new URL(String(req.url || '/'), 'http://127.0.0.1');
      let subject = String(url.searchParams.get('subject') || '数学');
      let grade = String(url.searchParams.get('grade') || '九年级');
      if (String(req.method || 'GET').toUpperCase() === 'POST') {
        const body = await readJson(req).catch(() => ({}));
        subject = String(body.subject || subject);
        grade = String(body.grade || grade);
      }
      if (textbookCache.payload && Date.now() - textbookCache.at < 10 * 60 * 1000) {
        json(res, 200, { ok: true, ...textbookCache.payload });
        return;
      }
      const builtin = [
        '人教版', '北师大版', '沪科版', '华东师大版', '苏科版', '浙教版',
        '湘教版', '冀教版', '青岛版', '北京版', '鲁教版', '沪教版',
      ];
;
      /* 旧版会 HTTP 访问教育部目录页；实测该页不含出版社文本（PDF/翻页），取不到任何版本，还触发静态扫描的“未加密连接”。改为纯内置常用版本，不再发这条请求。 */
      const versions = builtin;
      const source = 'builtin';
      const note = '常用教材版本（可下拉选择，也可手填版本名；以学校实际使用的版本为准）。';
      const payload = { subject, grade, versions, source, note, checkedAt: nowIso() };
      textbookCache = { at: Date.now(), payload };
      json(res, 200, { ok: true, ...payload });
    });

    add('/my-workbench/api/prep/index/refresh', ['POST'], async (req, res) => { try { json(res, 200, await wbPrepRefreshBookIndex()); } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 140) }); } });
    /* ================= 加密备份与恢复（口令派生密钥，可跨电脑） ================= */
    const wbLegacyBackupZips = () => { try { return readdirSync(root()).filter((n) => /\.zip$/i.test(n) && /备份|backup|archive/i.test(n)).map((n) => ({ name: n, size: statSync(join(root(), n)).size })); } catch { return []; } };
    add('/my-workbench/api/backup/export', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req); const password = String(b.password || '');
        if (password.length < 8) { json(res, 400, { ok: false, reason: '备份口令至少 8 位' }); return; }
        const rootDir = root(); const data0 = wbReadVaultJson(dataFile(rootDir), rootDir, 'data'); const course0 = wbReadVaultJson(join(rootDir, 'teaching', 'course-table', 'data.json'), rootDir, 'course');
        const payload = { product: 'my-workbench', schema: 1, version: PLUGIN_VERSION, exportedAt: nowIso(), data: data0, course: course0 };
        const text = sealBackup(payload, password, { appVersion: PLUGIN_VERSION }); const stamp = nowIso().replace(/[:.]/g, '-').slice(0, 19);
        json(res, 200, { ok: true, filename: 'hds-workbench-backup-' + stamp + '.wbbackup', text, bytes: Buffer.byteLength(text) });
      } catch (e) { json(res, 500, { ok: false, reason: '导出备份失败：' + String((e && e.message) || e).slice(0, 120) }); }
    });
    add('/my-workbench/api/backup/restore', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req); const password = String(b.password || ''); const payload = openBackup(b.text, password);
        if (!payload || payload.product !== 'my-workbench' || payload.schema !== 1 || !payload.data || typeof payload.data !== 'object') throw new Error('备份内容不完整');
        const rootDir = root(); const stamp = nowIso().replace(/[:.]/g, '-');
        const bd = join(rootDir, 'teaching', 'my-workbench', 'backups', 'vault'); mkdirSync(bd, { recursive: true });
        for (const [file, tag] of [[dataFile(rootDir), 'data'], [join(rootDir, 'teaching', 'course-table', 'data.json'), 'course']]) { try { if (existsSync(file)) copyFileSync(file, join(bd, 'pre-restore-' + tag + '-' + stamp + '.json')); } catch { /* 忽略 */ } }
        wbWriteVaultJson(dataFile(rootDir), payload.data, rootDir, 'data');
        if (payload.course && typeof payload.course === 'object') wbWriteVaultJson(join(rootDir, 'teaching', 'course-table', 'data.json'), payload.course, rootDir, 'course');
        try { DATA_CACHE.clear(); } catch { /* 忽略 */ }
        json(res, 200, { ok: true, restored: true, backupAt: String(payload.exportedAt || ''), classes: Array.isArray(payload.data.classes) ? payload.data.classes.length : 0, exams: Array.isArray(payload.data.exams) ? payload.data.exams.length : 0, message: '备份已恢复；恢复前的数据自动备份在 backups/vault/pre-restore-*' });
      } catch (e) { json(res, 400, { ok: false, reason: String((e && e.message) || e).slice(0, 160) }); }
    });
    add('/my-workbench/api/backup/scan', ['GET'], (req, res) => { try { json(res, 200, { ok: true, items: wbLegacyBackupZips() }); } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 100) }); } });
    add('/my-workbench/api/backup/legacy-seal', ['POST'], async (req, res) => {
      try {
        const rootDir = root(); let done = 0; const errors = [];
        for (const it of wbLegacyBackupZips()) { try { const fp = join(rootDir, it.name); const buf = readFileSync(fp); const env = wbVaultEncrypt({ kind: 'legacy-backup-zip', name: it.name, size: buf.length, data: buf.toString('base64') }, rootDir, 'legacy-backup'); writeFileSync(fp + '.wbvault', env, { encoding: 'utf8', flag: 'wx' }); rmSync(fp, { force: true }); done += 1; } catch (e) { errors.push(it.name + '：' + String((e && e.message) || e).slice(0, 80)); } }
        json(res, 200, { ok: true, sealed: done, errors, remaining: wbLegacyBackupZips().length });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 120) }); }
    });

    /* ================= 我有话说：GitHub Issue 留言 → 开发者回复 ================= */
    /* ================= 我有话说：本机主机反馈收件箱（加密存储，无 GitHub） ================= */
    const wbFeedbackPath = () => join(root(), 'teaching', 'my-workbench', 'feedback.json');
    const wbFeedbackRead = () => { try { const o = wbReadVaultJson(wbFeedbackPath(), root(), 'feedback'); return (o && Array.isArray(o.threads)) ? o : { version: 1, threads: [] }; } catch { return { version: 1, threads: [] }; } };
    const wbFeedbackWrite = (o) => wbWriteVaultJson(wbFeedbackPath(), o, root(), 'feedback');
    const wbFeedbackView = (t) => ({ id: t.id, createdAt: t.createdAt, updatedAt: t.updatedAt || t.createdAt, machineCode: t.machineCode || '', senderName: t.senderName || '', anonymous: t.anonymous !== false, grade: t.grade || '', subject: t.subject || '', textbook: t.textbook || '', pluginVersion: t.pluginVersion || '', message: t.message || '', replies: Array.isArray(t.replies) ? t.replies : [] });
    add('/my-workbench/api/feedback/send', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req); const message = String(b.message || '').trim().slice(0, 2000);
        if (!message) { json(res, 400, { ok: false, reason: '请先写点想说的话' }); return; }
        const lic = getLicenseStatus(); const prof = (readData(root()).data.settings.profile || {});
        const now = nowIso(); const senderName = String(prof.name || '').trim().slice(0, 40); const thread = { id: 'fb-' + Date.now().toString(36) + '-' + randomBytes(3).toString('hex'), createdAt: now, updatedAt: now, machineCode: String(lic.machineCode || ''), senderName, anonymous: false, grade: String(prof.grade || ''), subject: String(prof.subject || ''), textbook: String(prof.textbook || ''), pluginVersion: PLUGIN_VERSION, message, replies: [] };
        const db = wbFeedbackRead(); db.threads.push(thread); if (db.threads.length > 500) db.threads = db.threads.slice(-500); wbFeedbackWrite(db);
        json(res, 200, { ok: true, thread: wbFeedbackView(thread) });
      } catch (e) { json(res, 500, { ok: false, reason: '发送失败：' + String((e && e.message) || e).slice(0, 120) }); }
    });
    add('/my-workbench/api/feedback/last', ['GET'], (req, res) => {
      try {
        const u = new URL(String(req.url || '/'), 'http://local'); const mc = String(u.searchParams.get('machine') || '').trim().slice(0, 100);
        if (!mc) { json(res, 200, { ok: true, found: false, reason: '还没读取到机器码' }); return; }
        const db = wbFeedbackRead(); const mine = db.threads.filter((t) => String(t.machineCode || '') === mc).sort((x, y) => String(y.createdAt || '').localeCompare(String(x.createdAt || '')));
        if (!mine.length) { json(res, 200, { ok: true, found: false }); return; }
        json(res, 200, { ok: true, found: true, thread: wbFeedbackView(mine[0]) });
      } catch (e) { json(res, 200, { ok: false, reason: '读取主机回复失败：' + String((e && e.message) || e).slice(0, 80) }); }
    });
    add('/my-workbench/api/feedback/inbox', ['GET'], (req, res) => {
      try { if (!wbIsOwner()) { json(res, 403, { ok: false, reason: '仅管理员可查看反馈' }); return; } const db = wbFeedbackRead(); const items = db.threads.slice().sort((x, y) => String(y.createdAt || '').localeCompare(String(x.createdAt || ''))).map(wbFeedbackView); json(res, 200, { ok: true, items }); }
      catch (e) { json(res, 500, { ok: false, reason: String((e && e.message) || e).slice(0, 120) }); }
    });
    add('/my-workbench/api/feedback/reply', ['POST'], async (req, res) => {
      try {
        if (!wbIsOwner()) { json(res, 403, { ok: false, reason: '仅管理员可回复反馈' }); return; }
        const b = await readJson(req); const id = String(b.id || ''); const text = String(b.text || '').trim().slice(0, 2000);
        if (!id || !text) { json(res, 400, { ok: false, reason: '缺少反馈编号或回复内容' }); return; }
        const db = wbFeedbackRead(); const th = db.threads.find((t) => String(t.id || '') === id); if (!th) { json(res, 404, { ok: false, reason: '找不到这条反馈' }); return; }
        th.replies = Array.isArray(th.replies) ? th.replies : []; th.replies.push({ at: nowIso(), by: 'host', text }); th.updatedAt = nowIso(); wbFeedbackWrite(db);
        json(res, 200, { ok: true, thread: wbFeedbackView(th) });
      } catch (e) { json(res, 500, { ok: false, reason: String((e && e.message) || e).slice(0, 120) }); }
    });

    add('/my-workbench/api/feedback/delete', ['POST'], async (req, res) => {
      try {
        if (!wbIsOwner()) { json(res, 403, { ok: false, reason: '仅管理员可删除反馈对话' }); return; }
        const b = await readJson(req); const id = String(b.id || '').trim().slice(0, 120);
        if (!id) { json(res, 400, { ok: false, reason: '缺少反馈对话编号' }); return; }
        const db = wbFeedbackRead(); const before = db.threads.length; db.threads = (Array.isArray(db.threads) ? db.threads : []).filter((t) => String(t.id || '') !== id);
        if (db.threads.length === before) { json(res, 404, { ok: false, reason: '找不到这条反馈对话' }); return; }
        wbFeedbackWrite(db);
        json(res, 200, { ok: true, deletedId: id, remaining: db.threads.length });
      } catch (e) { json(res, 500, { ok: false, reason: '删除失败：' + String((e && e.message) || e).slice(0, 120) }); }
    });

    /* ================= 一键备课（电子教材目录 + 教研卡 + 视频搜索） ================= */
    add('/my-workbench/api/prep/catalog', ['GET', 'POST'], async (req, res) => {
      try {
        let b = {}; if (String(req.method || 'GET').toUpperCase() === 'POST') b = await readJson(req).catch(() => ({}));
        const refresh = b.refresh === true || b.refresh === 1 || b.refresh === '1' || b.refresh === 'true';
        /* 所有学科、所有册次统一走官方索引 + 官方章节树目录，按个人资料里的教材版本精确匹配（不再先用旧的数学固定目录）。 */
        let payload = null;
        try { payload = await wbPrepBuildDynamicCatalog(readData(root()).data); } catch (e) { payload = null; }
        if (!payload || !payload.ok) { try { payload = wbPrepCatalogPayload(readData(root()).data); } catch { /* 保留动态错误 */ } }
        if (payload && !payload.ok) payload = Object.assign({}, payload, { reason: String(payload.reason || '读取电子教材目录失败').slice(0, 200) });
        if (refresh && payload.ok && payload.found) {
          const ver = await wbPrepVerifyOfficial(payload.catalog);
          payload.verify = ver;
          if (ver.ok && !ver.changed) { payload.catalog.checkedAt = ver.checkedAt; wbPrepCatalogCache = payload.catalog; }
          else if (ver.changed) payload.warning = '国家中小学智慧教育平台显示教材元数据已更新（时间/页数有变化）。当前目录为已核对版本，请以平台官方电子教材页为准；如章节有调整，请点「刷新」后按官方页更新。';
          else payload.warning = '暂未连上国家中小学智慧教育平台，已保留本机已核对目录；可稍后重试刷新。';
        }
        json(res, 200, payload);
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 200) }); }
    });

    add('/my-workbench/api/prep/lesson', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const cat = wbPrepReadCatalog(); let found = cat ? wbPrepFindItem(cat, String(b.bookId || ''), String(b.itemId || '')) : null;
        if (!found) {
          const tBook = wbPrepReadTocs().books[String(b.bookId || '')];
          if (tBook) for (const tc of (tBook.chapters || [])) for (const ti of (tc.items || [])) if (ti.id === String(b.itemId || '')) found = { vol: { id: String(b.bookId || ''), volume: tBook.volume || '', title: tBook.label || '', pageOffset: tBook.pageOffset || 0, pages: tBook.pages || 0 }, ch: tc, item: ti };
        }
        if (!found) { json(res, 200, { ok: false, reason: '找不到这一课节，请刷新目录' }); return; }
        if (!wbPrepFindItem(cat || { volumes: [] }, String(b.bookId || ''), String(b.itemId || ''))) {
          const tBook2 = wbPrepReadTocs().books[String(b.bookId || '')]; const tItem = found.item;
          const deepCache = wbPrepReadDeep(root()); const deep0 = deepCache[tItem.id];
          const brief2 = deep0 || wbPrepReadBriefs()[tItem.id];
          if (brief2) {
            if (!deep0) { wbPrepScheduleDeep(root(), ctx, String(b.bookId || ''), tBook2.grade || '', tBook2.subject || '', found.ch.title, tItem.title, tItem.id).catch(() => {}); }
            json(res, 200, { ok: true, cached: true, source: deep0 ? 'ai-deep' : 'basic', brief: brief2, item: Object.assign({}, tItem, { chapter: found.ch.title, chapterId: found.ch.id, volume: tBook2.volume || '', bookId: String(b.bookId || ''), imagePage: Number(tItem.page || 1) + Number(tBook2.pageOffset || 0), pages: tBook2.pages || 0 }) }); return;
          }
        }
        const { vol, ch, item } = found; const key = vol.id + ':' + item.id;
        const meta = Object.assign({}, item, { chapter: ch.title, chapterId: ch.id, volume: vol.volume, bookId: vol.id, imagePage: Number(item.page || 1) + Number(vol.pageOffset || 0), pages: vol.pages, pagesBase: vol.pagesBase });
        const preBriefs = wbPrepReadBriefs();
        if (preBriefs[item.id]) { json(res, 200, { ok: true, cached: true, source: 'builtin', brief: preBriefs[item.id], item: meta }); return; }
        const rootDir = root(); const cp0 = join(rootDir, 'teaching', 'my-workbench', 'prep_cache.json');
        let cache = {}; try { cache = JSON.parse(readFileSync(cp0, 'utf8')); } catch { cache = {}; }
        if (cache[key]) { json(res, 200, { ok: true, cached: true, source: 'ai-cache', brief: cache[key], item: meta }); return; }
        if (WB_PREP_SEEDS[item.id]) { json(res, 200, { ok: true, cached: true, source: 'seed', brief: WB_PREP_SEEDS[item.id], item: meta }); return; }
        const prompt = wbPrepLessonPrompt(vol, ch, item); const route = wbVariantDirectRoute(ctx);
        if (!route) { json(res, 200, { ok: true, cached: false, fallback: true, brief: wbPrepFallbackBrief(vol, ch, item), reason: '当前 DSH 没有可用的对话模型，先显示通用备课框架；在 DSH 选好模型后点「重试生成」。', item: meta }); return; }
        let sr = null;
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          sr = await wbStreamVariantText(ctx, route, prompt, 30000, 1800);
          if (sr && sr.ok) break;
          if (attempt < 2) await new Promise((r) => setTimeout(r, 900));
        }
        let brief = null; let parseErr = '';
        if (sr && sr.ok) { try { const o = wbShuotiExtractJson(sr.text); brief = wbPrepBriefFromAI(o); if (!brief) parseErr = '返回格式不符合要求'; } catch (e) { parseErr = '解析失败'; } }
        if (brief) { cache[key] = brief; try { mkdirSync(dirname(cp0), { recursive: true }); writeFileSync(cp0, JSON.stringify(cache), 'utf8'); } catch { /* 忽略 */ } json(res, 200, { ok: true, cached: false, source: 'ai', brief, item: meta }); return; }
        json(res, 200, { ok: true, cached: false, fallback: true, brief: wbPrepFallbackBrief(vol, ch, item), reason: '本次 AI 详细建议未返回完整内容，已先显示本节基础导读；点「重新生成」会再试一次。', item: meta });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 200) }); }
    });

    add('/my-workbench/api/prep/videos', ['GET'], async (req, res) => {
      try {
        const u = new URL(String(req.url || '/'), 'http://local'); const q = String(u.searchParams.get('q') || '').trim().slice(0, 80);
        if (!q) { json(res, 200, { ok: true, items: [] }); return; }
        const grade = String(u.searchParams.get('grade') || '').trim().slice(0, 12);
        const subject = String(u.searchParams.get('subject') || '').trim().slice(0, 12);
        const textbook = String(u.searchParams.get('textbook') || '').trim().slice(0, 20);
        const volume = String(u.searchParams.get('volume') || '').trim().slice(0, 8);
        const lesson = String(u.searchParams.get('lesson') || '').trim().slice(0, 40);
        const cacheKey = [q, grade, subject, textbook, volume, lesson].join('|');
        const hit = wbPrepVideoCache.get(cacheKey); if (hit && Date.now() - hit.at < 10 * 60 * 1000) { json(res, 200, { ok: true, cached: true, items: hit.items }); return; }
        const strip = (x) => String(x || '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'").slice(0, 240);
        const SUBJ_ALIASES = {
          '语文': ['语文', '作文'], '数学': ['数学'], '英语': ['英语', '英文', 'English'], '物理': ['物理'], '化学': ['化学'],
          '生物': ['生物'], '生物学': ['生物'], '历史': ['历史'], '地理': ['地理'], '道德与法治': ['道德与法治', '道法', '政治', '思想品德', '思政'],
          '政治': ['政治', '道德与法治', '道法', '思想品德', '思政'], '科学': ['科学'], '信息技术': ['信息技术', '信息科技', '编程'], '体育与健康': ['体育'], '音乐': ['音乐'], '美术': ['美术'], '劳动': ['劳动'], '心理健康': ['心理健康'], '艺术': ['艺术'],
        };
        const subjAlias = (SUBJ_ALIASES[subject] || (subject ? [subject] : [])).map((x) => String(x).toLowerCase());
        const gnum = (function () { const map = { '一年级': '1', '二年级': '2', '三年级': '3', '四年级': '4', '五年级': '5', '六年级': '6', '七年级': '7', '八年级': '8', '九年级': '9' }; return map[grade] || ''; })();
        const gradeTokens = [];
        if (grade) {
          gradeTokens.push(grade); if (gnum) gradeTokens.push(gnum + '年级');
          if (gnum === '7') gradeTokens.push('初一', '七上', '七下'); if (gnum === '8') gradeTokens.push('初二', '八上', '八下'); if (gnum === '9') gradeTokens.push('初三', '九上', '九下');
          if (gnum) { const cn = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'][Number(gnum)]; if (Number(gnum) <= 6) gradeTokens.push(cn + '上', cn + '下'); }
        }
        const stage = /^[一二三四五六]年级$/.test(grade) ? '小学' : (/^[七八九]年级$/.test(grade) ? '初中' : (/^高[一二三]$/.test(grade) ? '高中' : ''));
        const allowedGrade = gradeTokens.concat(stage ? [stage] : []);
        const GRADE_RE = /小学|初中|高中|高[一二三]|初[一二三]|[一二三四五六七八九1-9]年级|[一二三四五六七八九][上下]/g;
        const mentions = (text) => { const a = []; let m; GRADE_RE.lastIndex = 0; while ((m = GRADE_RE.exec(text)) && a.length < 20) a.push(m[0]); return a; };
        const badGrade = (text) => { if (!allowedGrade.length) return false; const ms = mentions(text); if (!ms.length) return false; return ms.some((m) => !allowedGrade.some((ok) => ok === m || (ok.length > m.length && ok.indexOf(m) === 0) || (m.length > ok.length && m.indexOf(ok) === 0))); };
        const cnNum = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
        const lessonTokens = String(lesson || '').replace(/^\d+(?:\.\d+)*[.．、]?\s*/, '').split(/[\s，。、；：:,.!?！？（）()《》]+/).filter((x) => x.length >= 2).slice(0, 4);
        const classify = (x) => {
          const title = strip(x.title); const tag = strip(x.tag); const desc = String(x.description || '').slice(0, 200); const text = title + ' ' + tag + ' ' + desc;
          if (!subjAlias.length) return { ok: true, score: 1 };
          const hasSubj = subjAlias.some((w) => text.toLowerCase().indexOf(w) >= 0); if (!hasSubj) return { ok: false, why: 'subject' };
          if (grade && badGrade(text)) return { ok: false, why: 'grade' };
          if (grade && allowedGrade.length && !allowedGrade.some((w) => text.indexOf(w) >= 0)) return { ok: false, why: 'no-grade' };
          let score = 1; if (title.toLowerCase().indexOf(subjAlias[0]) >= 0) score += 2;
          if (allowedGrade.some((w) => title.indexOf(w) >= 0)) score += 2;
          for (const lt of lessonTokens) if (text.indexOf(lt) >= 0) score += 1;
          if (textbook && text.indexOf(textbook.replace(/版$/, '')) >= 0) score += 1;
          if (volume && text.indexOf(volume) >= 0) score += 1;
          return { ok: true, score };
        };
        const fetchBili = async (kw) => {
          const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 12000);
          try {
            const rr = await fetch('https://api.bilibili.com/x/web-interface/search/type?search_type=video&page=1&page_size=20&keyword=' + encodeURIComponent(kw), { headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://search.bilibili.com/', origin: 'https://search.bilibili.com' }, signal: ac.signal });
            if (!rr.ok) return null; const ct = String(rr.headers.get('content-type') || ''); if (ct.indexOf('json') < 0) return null; return await rr.json();
          } catch { return null; } finally { clearTimeout(tm); }
        };
        const aliasGrade = gnum === '7' ? '初一' : (gnum === '8' ? '初二' : (gnum === '9' ? '初三' : grade));
        const queries = [];
        const addQ = (x) => { const z = String(x || '').trim(); if (z && queries.indexOf(z) < 0) queries.push(z); };
        if (grade && subject) {
          addQ([grade, subject, volume].filter(Boolean).join(''));
          addQ(grade + subject + ' 教学视频');
          addQ(aliasGrade + subject + ' 教学视频');
          addQ((grade + subject + volume + ' ' + lesson).trim());
        }
        if (grade) addQ([grade, subject, volume].filter(Boolean).join(' ') + ' 教学视频');
        addQ(q);
        let j = null; let lastErr = ''; const pool = [];
        for (const kw of queries.slice(0, 4)) {
          const r = await fetchBili(kw); if (!r) { lastErr = '网络无响应'; continue; }
          if (r.code !== 0) { lastErr = String(r.message || ('code ' + r.code)); continue; }
          j = r; for (const x of (r.data && Array.isArray(r.data.result) ? r.data.result : [])) if (x && x.bvid) pool.push(x);
          const filteredNow = pool.filter((x) => classify(x).ok); if (filteredNow.length >= 4) break;
        }
        if (!j) { json(res, 200, { ok: false, reason: '视频搜索暂不可用（' + String(lastErr || '网络无响应') + '）', items: [] }); return; }
        const seen = new Set(); const filtered = [];
        for (const x of pool) { if (seen.has(x.bvid)) continue; seen.add(x.bvid); const cl = classify(x); if (cl.ok) filtered.push({ x, score: cl.score }); }
        filtered.sort((a, b) => (b.score - a.score) || ((Number(b.x.play) || 0) - (Number(a.x.play) || 0)));
        const items = filtered.slice(0, 8).map(({ x }) => ({ bvid: String(x.bvid), title: strip(x.title), author: strip(x.author), duration: String(x.duration || ''), play: Number(x.play || 0), pic: String(x.pic || ''), url: 'https://www.bilibili.com/video/' + x.bvid, embed: 'https://player.bilibili.com/player.html?bvid=' + encodeURIComponent(x.bvid) + '&page=1&isOutside=true&autoplay=1&high_quality=1&qn=80&as_wide=1&danmaku=0' }));
        if (!items.length) { json(res, 200, { ok: false, reason: '没有找到符合「' + (grade || '') + (subject || '') + '」的准确视频，请换一个课节关键词或稍后重试。', items: [] }); return; }
        wbPrepVideoCache.set(cacheKey, { at: Date.now(), items }); if (wbPrepVideoCache.size > 80) wbPrepVideoCache.delete(wbPrepVideoCache.keys().next().value);
        json(res, 200, { ok: true, items, filtered: true, total: pool.length, kept: items.length });
      } catch (e) { json(res, 200, { ok: false, reason: '视频搜索失败：' + String((e && e.message) || e).slice(0, 100), items: [] }); }
    });

    /* 课程表（每周模板） */
    

    /* 解析 Excel / CSV 课表：当场出结果，不经过 AI */

    /* 导入课程表：收图 → 交 AI 识别 → AI 调 wb_save_timetable */

    /* 名单识别：图片 / Excel / CSV → 学生姓名数组 */
    add('/my-workbench/api/classes/roster/parse', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const files = Array.isArray(b.files) ? b.files : [];
      const workDir = join(root(), 'teaching', 'my-workbench', 'roster', 'p-' + Date.now());
      mkdirSync(workDir, { recursive: true });
      const names = [];
      const warnings = [];
      for (const f of files) {
        const p = String((f && f.path) || '');
        const nm = String((f && f.name) || (p ? basename(p) : '文件'));
        if (!p || !existsSync(p)) { warnings.push(nm + '：文件不在了'); continue; }
        const ext = extname(p).toLowerCase();
        try {
          if (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp' || ext === '.bmp') {
            const o = ocrImage(p, workDir);
            if (!o) { warnings.push(nm + '：图上看不清文字'); continue; }
            names.push(...namesFromOcr(o));
          } else if (ext === '.csv' || ext === '.tsv' || ext === '.txt') {
            const buf = readFileSync(p);
            let txt = buf.toString('utf8');
            if (txt.indexOf(String.fromCharCode(0xFFFD)) >= 0) { try { txt = new TextDecoder('gbk').decode(buf); } catch { /* 保持 */ } }
            names.push(...namesFromText(txt));
          } else if (ext === '.xlsx' || ext === '.xls' || ext === '.xlsm') {
            const j = workbookToJson(p, workDir);
            if (!j) {
              const buf = readFileSync(p);
              let txt = buf.toString('utf8');
              if (txt.indexOf(String.fromCharCode(0xFFFD)) >= 0) { try { txt = new TextDecoder('gbk').decode(buf); } catch { /* 保持 */ } }
              names.push(...namesFromText(txt));
            } else {
              const flat = [];
              for (const s of j.sheets || []) for (const r2 of s.rows || []) flat.push((r2 || []).join(' '));
              names.push(...namesFromText(flat.join(String.fromCharCode(10))));
            }
          } else {
            warnings.push(nm + '：这种格式读不了名单');
          }
        } catch (e) { warnings.push(nm + '：' + String((e && e.message) || e)); }
      }
      const uniq = Array.from(new Set(names));
      json(res, 200, { ok: uniq.length > 0, names: uniq, count: uniq.length, warnings });
    });

    /* 课程 */
    add('/my-workbench/api/courses/save', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const cls = data.classes.find((c) => c.id === b.classId);
      const rec = {
        id: String(b.id || newId('l_')),
        date: todayStr(b.date),
        start: String(b.start || ''),
        end: String(b.end || ''),
        classId: cls ? cls.id : String(b.classId || ''),
        className: cls ? cls.name : String(b.className || ''),
        subject: String(b.subject || '数学'),
        note: String(b.note || ''),
      };
      const i = data.courses.findIndex((c) => c.id === rec.id);
      if (i >= 0) data.courses[i] = rec; else data.courses.push(rec);
      save(data);
      json(res, 200, { ok: true, course: rec });
    });

    add('/my-workbench/api/courses/delete', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const n = data.courses.length;
      data.courses = data.courses.filter((c) => c.id !== b.id);
      save(data);
      json(res, 200, { ok: data.courses.length < n });
    });

    /* 考试 */
    add('/my-workbench/api/exams/save', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const cls = data.classes.find((c) => c.id === b.classId) || data.classes.find((c) => c.name === b.className);
      const ex = {
        id: String(b.id || newId('e_')),
        classId: cls ? cls.id : '',
        className: cls ? cls.name : String(b.className || ''),
        name: String(b.name || '未命名考试'),
        date: todayStr(b.date),
        subject: String(b.subject || '数学'),
        full: Number(b.full) || 150,
        source: String(b.source || 'manual'),
        students: (Array.isArray(b.students) ? b.students : []).map((s) => ({
          name: String((s && s.name) || '').trim(),
          no: String((s && s.no) || ''),
          score: Number((s && s.score) || 0),
        })).filter((s) => s.name),
        createdAt: nowIso(),
      };
      const i = data.exams.findIndex((e) => e.id === ex.id);
      if (i >= 0) data.exams[i] = ex; else data.exams.push(ex);
      /* 导入成绩时自动补齐班级名单 */
      if (cls && ex.students.length) {
        const have = new Set(cls.students.map((s) => String(s).trim()));
        for (const s of ex.students) if (!have.has(s.name)) { cls.students.push(s.name); have.add(s.name); }
      }
      save(data);
      json(res, 200, { ok: true, exam: { ...ex, stats: examStats(ex) } });
    });

    add('/my-workbench/api/exams/delete', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      data.exams = data.exams.filter((e) => e.id !== b.id);
      data.errorBank = data.errorBank.filter((x) => x.examId !== b.id);
      save(data);
      json(res, 200, { ok: true });
    });

    /* 错题库 */
    add('/my-workbench/api/bank/save', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const cls = data.classes.find((c) => c.id === b.classId) || data.classes.find((c) => c.name === b.className);
      const items = Array.isArray(b.items) ? b.items : [];
      let added = 0;
      for (const it of items) {
        const rec = {
          id: newId('b_'),
          classId: cls ? cls.id : '',
          examId: String(b.examId || ''),
          examName: String(b.examName || ''),
          no: String(it.no || ''),
          type: String(it.type || ''),
          topic: String(it.topic || ''),
          score: Number(it.score) || 0,
          rate: Number(it.rate) || 0,
          avg: Number(it.avg) || 0,
          zeroCount: Number(it.zeroCount) || 0,
          file: String(it.file || ''),
          createdAt: nowIso(),
        };
        const dup = data.errorBank.findIndex((x) => x.classId === rec.classId && x.examName === rec.examName && x.no === rec.no);
        if (dup >= 0) data.errorBank[dup] = rec; else data.errorBank.push(rec);
        added++;
      }
      save(data);
      json(res, 200, { ok: true, added, total: data.errorBank.length });
    });

    /* 错题库裁图：按错题记录 id 返回该题原卷裁图（小卡片/大图展示）。
       优先“单题裁图”（crops/q<题号>.png 或 题目/第X题.png），其次才用合并裁图；旧记录缺 image/dir 时从卡片位置反推。 */
    add('/my-workbench/api/bank/image', ['GET'], async (req, res) => {
      try {
        const u = new URL(req.url, 'http://local');
        const id = u.searchParams.get('id') || '';
        const { data } = readData(root());
        const b0 = (data.errorBank || []).find((x) => String(x.id || '') === id) || null;
        if (!b0) { res.statusCode = 404; res.end('no record'); return; }
        const noS = String(b0.no || '');
        const dirsToTry = [];
        if (b0.dir) dirsToTry.push(String(b0.dir));
        let cardDir = '';
        const cardPngs = [];
        const cropSingles = [];
        const mergedCands = [];
        if (b0.file) {
          cardDir = dirname(String(b0.file));
          dirsToTry.push(dirname(dirname(dirname(cardDir))));
          cardPngs.push(join(cardDir, '第' + noS + '题.png'));
          try {
            const cj = JSON.parse(readFileSync(String(b0.file), 'utf8'));
            const rel = String(cj.image || cj.png || '');
            if (rel && rel.indexOf('-') < 0) cardPngs.push(join(cardDir, rel));
          } catch { /* 忽略 */ }
        }
        for (const d0 of dirsToTry) {
          const cdir = join(d0, 'crops');
          cropSingles.push(join(cdir, 'q' + noS + '.png'));
          try {
            for (const f of readdirSync(cdir)) {
              if (!/^q.*\.png$/i.test(f)) continue;
              const k0 = f.replace(/^q/, '').replace(/\.png$/i, '');
              if (k0.indexOf('-') > 0) { const ab = k0.split('-'); if (Number(noS) >= Number(ab[0]) && Number(noS) <= Number(ab[1])) { mergedCands.push(join(cdir, f)); break; } }
            }
          } catch { /* 忽略 */ }
        }
        const cands = [];
        /* 顺序：合并裁图（11-14 用 q11-14.png）→ 记录里保存的裁图（成绩分析出的 crop）→ 单题 crop → 题目目录图 */
        for (const x of mergedCands) cands.push(x);
        if (b0.image) cands.push(String(b0.image));
        for (const x of cropSingles) cands.push(x);
        for (const x of cardPngs) cands.push(x);
        const img = cands.find((x) => x && existsSync(x)) || '';
        if (!img) { res.statusCode = 404; res.end('no image'); return; }
        const ext = (img.split('.').pop() || 'png').toLowerCase();
        const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }[ext] || 'application/octet-stream';
        res.statusCode = 200;
        res.setHeader('Content-Type', mime);
        res.setHeader('Cache-Control', 'no-store');
        res.end(readFileSync(img));
      } catch (e) { res.statusCode = 500; res.end(String((e && e.message) || e)); }
    });

    add('/my-workbench/api/bank/delete', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const { data } = readData(root());
        const idx0 = (data.errorBank || []).findIndex((x) => String(x.id) === String(b.id));
        if (idx0 < 0) { json(res, 200, { ok: false, reason: '这道题已不在错题库里，可能已被删除或同步更新' }); return; }
        const rec = data.errorBank[idx0];
        const del = wbDeleteBankCardFiles(rec);
        data.errorBank = (data.errorBank || []).filter((x) => String(x.id) !== String(b.id));
        /* 错题库总数/同步标记一并更新，避免页面仍显示旧题数。 */
        try { if (data.settings && data.settings.analysisSync && rec.classId && data.settings.analysisSync.classId === rec.classId) data.settings.analysisSync.bank = data.errorBank.filter((x) => x.classId === rec.classId).length; } catch { /* 忽略 */ }
        save(data);
        /* 重建该次分析的题库总索引（若脚本存在），索引里也不再残留已删题。 */
        try {
          if (rec.dir) {
            const bankRoot = join(rec.dir, '错题库');
            const bi = join(root(), 'teaching', 'my-workbench', 'skills', 'junior-math-score-diagnosis', 'scripts', 'bank_index.py');
            if (existsSync(bankRoot) && existsSync(bi)) runPy([bi, 'build'], bankRoot, { DSH_BANK_ROOT: bankRoot, PYTHONIOENCODING: 'utf-8' });
          }
        } catch { /* 忽略 */ }
        json(res, 200, { ok: true, removed: 1, filesDeleted: del.deleted.length, indexUpdated: !!del.indexUpdated });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 160) }); }
    });

    /* 上传：base64 存盘 */
    add('/my-workbench/api/upload', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const kindReq0 = String(b.kind || 'other');
      const kindReq = /^[a-zA-Z0-9_-]{1,24}$/.test(kindReq0) ? kindReq0 : 'other';
      const aid0 = String(b.analysisId || todayStr());
      /* analysisId 只能是单段目录名，不能带 ../、盘符或分隔符 */
      const aid = /^[a-zA-Z0-9_-]{1,64}$/.test(aid0) ? aid0 : todayStr();
      const fname = String(b.name || 'file').replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '_').slice(0, 120);
      /* 即使用户在主拖拽区把原卷/答案一起拖进来，也自动归到 paper/answer，不再让用户重复上传。 */
      const kind = wbGuessUploadKind(fname, kindReq);
      const b64 = String(b.data || '');
      if (!b64) { json(res, 400, { ok: false, reason: '没有文件内容' }); return; }
      if (b64.length > 90 * 1024 * 1024) { json(res, 413, { ok: false, reason: '单个文件太大' }); return; }
      const buf = Buffer.from(b64.replace(/^data:[^;]+;base64,/, ''), 'base64');
      const dir = join(uploadsDir(root()), aid);
      mkdirSync(dir, { recursive: true });
      const file = join(dir, kind + '-' + fname);
      writeFileSync(file, buf);
      if (/\.zip$/i.test(fname)) {
        const outDir = join(dir, kind + '-' + fname.replace(/\.zip$/i, ''));
        try {
          execFileSync('powershell.exe', ['-NoProfile', '-Command',
            "Expand-Archive -LiteralPath '" + file.replace(/'/g, "''") + "' -DestinationPath '" + outDir.replace(/'/g, "''") + "' -Force"], { stdio: 'ignore', timeout: 120000 });
          const files = [];
          const walk = (d0, depth) => {
            if (depth > 8) return;
            let ns = [];
            try { ns = readdirSync(d0); } catch { return; }
            for (const n of ns) {
              const full = join(d0, n);
              let st = null;
              try { st = statSync(full); } catch { continue; }
              if (st && st.isDirectory()) walk(full, depth + 1);
              else if (/\.(xlsx|xls|pdf|csv)$/i.test(n)) files.push(full);
            }
          };
          walk(outDir, 0);
          /* 顺手从压缩包里的四率表读取全年级任课教师（按学科映射，不要求班级已在 data.classes）。 */
          let teachers = 0;
          try {
            const { data } = readData(root());
            const frFiles = wbListFourRateFiles(outDir).filter((x) => /\.(xlsx|xls|pdf)$/i.test(x));
            const frTmp = join(dir, 'fr-tmp'); mkdirSync(frTmp, { recursive: true });
            for (let i = 0; i < frFiles.length; i += 1) {
              const f2 = frFiles[i]; const isPdf = /\.pdf$/i.test(f2);
              const pyF = join(frTmp, isPdf ? 'fr_pdf.py' : 'fr.py');
              writeFileSync(pyF, isPdf ? FOURRATE_PDF_PY_FIXED : FOURRATE_PY_FIXED, 'utf8');
              const outJ = join(frTmp, 'fr-' + i + '.json');
              const rp = runPy([pyF, f2, outJ], frTmp);
              if (!rp.ok || !existsSync(outJ)) continue;
              let rows2 = []; try { rows2 = JSON.parse(readFileSync(outJ, 'utf8')) || []; } catch { continue; }
              const ap = wbApplyFourRateRows(data, rows2, wbSubjectFromText(f2) || wbSubjectFromText(dirname(f2)));
              teachers += ap.applied;
            }
            if (teachers) save(data);
          } catch { /* 忽略 */ }          json(res, 200, { ok: true, path: file, kind, name: fname, size: buf.length, zipDir: outDir, files, count: files.length, teachers });
          return;
        } catch (e) {
          json(res, 200, { ok: true, path: file, kind, name: fname, size: buf.length, zipError: String((e && e.message) || e) });
          return;
        }
      }
      json(res, 200, { ok: true, path: file, kind, name: fname, size: buf.length });
    });

    /* 清除进度：停掉与这次分析相关的进程，删目录与记录 */
    add('/my-workbench/api/analysis/cancel', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const dir = String(b.dir || '');
      const base = join(root(), 'teaching', 'my-workbench', 'analysis');
      if (!dir || !wbIsInside(base, dir)) {
        json(res, 200, { ok: false, reason: '目录不合法' }); return;
      }
      let killed = 0;
      try {
        const set0 = ANA_PROCS.get(dir);
        if (set0) {
          for (const pid of Array.from(set0)) { try { process.kill(pid); killed += 1; } catch { /* 已退出 */ } }
          ANA_PROCS.delete(dir);
        }
      } catch { /* 忽略 */ }
      try {
        const ps = execFileSync('powershell', ['-NoProfile', '-Command',
          "Get-CimInstance Win32_Process -Filter \"Name='python.exe'\" | Where-Object { $_.CommandLine -like '*" + dir.replace(/'/g, "''") + "*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; $_.ProcessId }",
        ], { encoding: 'utf8', timeout: 15000 });
        killed = String(ps || '').split(/\s+/).filter(Boolean).length;
      } catch { /* 没进程 */ }
      try {
        const { data } = readData(root());
        const before = (data.analyses || []).length;
        data.analyses = (data.analyses || []).filter((x) => x.dir !== dir);
        save(data);
        if (before === data.analyses.length) { /* 记录已不在 */ }
      } catch { /* 忽略 */ }
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* 占用 */ }
      json(res, 200, { ok: true, killed, removed: existsSync(dir) ? false : true });
    });

    /* 知识点映射：每场考试一份，题号 -> 考点 */
    add('/my-workbench/api/analysis/topics', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const examName = String(b.examName || '').trim();
      if (!examName) { json(res, 200, { ok: false, reason: '缺少考试名' }); return; }
      const tp = join(root(), 'teaching', 'my-workbench', 'topics');
      mkdirSync(tp, { recursive: true });
      const file = join(tp, examName.replace(/[\\/:*?"<>|]/g, '_') + '.json');
      if (b.text != null) {
        const map = {};
        for (const line of String(b.text).split(/\r?\n/)) {
          const m = /^\s*([0-9]{1,2}(?:-[0-9]{1,2})?)\s*[:：]\s*(.+?)\s*$/.exec(line);
          if (m) map[m[1]] = m[2];
        }
        writeFileSync(file, JSON.stringify(map, null, 1), 'utf8');
        json(res, 200, { ok: true, count: Object.keys(map).length, file });
        return;
      }
      let map = {};
      try { map = JSON.parse(readFileSync(file, 'utf8')); } catch { map = {}; }
      json(res, 200, { ok: true, map });
    });

    /* 分析目录实时进度：看技能跑到哪了（按产物文件判断） */
    add('/my-workbench/api/analysis/progress', ['GET'], async (req, res) => {
      try {
        const u = new URL(String(req.url || '/'), 'http://127.0.0.1');
        const dir = String(u.searchParams.get('dir') || '');
        const base = join(root(), 'teaching', 'my-workbench', 'analysis');
        if (!dir || !wbIsInside(base, dir)) {
          json(res, 200, { ok: false, reason: '目录不合法' }); return;
        }
        if (!existsSync(dir)) { json(res, 200, { ok: true, exists: false, files: [] }); return; }
        const files = [];
        const walk = (d0, depth) => {
          if (depth > 3 || files.length > 400) return;
          let ns = [];
          try { ns = readdirSync(d0); } catch { return; }
          for (const n of ns) {
            const full = join(d0, n);
            let st = null;
            try { st = statSync(full); } catch { continue; }
            if (st.isDirectory()) walk(full, depth + 1);
            else files.push({ name: n, size: st.size, mtime: st.mtimeMs, rel: full.slice(dir.length + 1) });
          }
        };
        walk(dir, 0);
        files.sort((a, b) => b.mtime - a.mtime);
        const names = files.map((f) => f.name);
        const { data: dd } = readData(root());
        const rec = (dd.analyses || []).find((x) => x.dir === dir) || null;
        if (rec && rec.status === 'running' && !rec.chainStarted
          && (!rec.steps || !rec.steps.length || rec.steps.every((x) => x.status === 'wait'))) {
          rec.chainStarted = nowIso();
          save(dd);
          const chainLog = join(base, 'job-errors.log');
          setTimeout(() => Promise.resolve()
            .then(() => runSkillChain(rec.id, rec.dir, String(rec.sourceZip || ''), rec.className, rec.examName))
            .catch((e) => {
              const msg = String((e && e.message) || e);
              try { appendFileSync(chainLog, nowIso() + ' chain: ' + String((e && e.stack) || e) + '\n'); } catch { /* 忽略 */ }
              try {
                const { data } = readData(root());
                const r1 = (data.analyses || []).find((x) => x.id === rec.id);
                if (r1) {
                  r1.status = 'failed';
                  r1.steps = (r1.steps && r1.steps.length ? r1.steps : [{ key: 'reports', label: '找 8 张报表' }]);
                  r1.steps[0] = { key: 'reports', label: '找 8 张报表', status: 'fail', detail: '启动失败：' + msg.slice(0, 120), at: nowIso() };
                  save(data);
                }
              } catch { /* 忽略 */ }
            }), 0);
        }
        /* 记录里没有步骤时，用磁盘产物反推，避免“已完成但四步全等待” */
        let stepsOut = rec ? (rec.steps || []) : [];
        if (rec && (!stepsOut.length || stepsOut.every((x) => x.status === 'wait'))) {
          const hasScores = names.includes('scores.json');
          const hasDiag = names.includes('diagnosis.json');
          const hasDocx = names.some((n) => /诊断报告.*\.docx$/.test(n));
          const hasXls = names.some((n) => /\.xlsx$/i.test(n));
          const repFiles = names.filter((n) => /报表|得分表|一分四率|分段表|综合成绩/.test(n)).length;
          stepsOut = [
            { key: 'reports', label: '找 8 张报表', status: repFiles || hasScores ? 'done' : (files.length ? 'doing' : 'wait'), detail: repFiles ? ('目录里有 ' + repFiles + ' 张报表') : '' },
            { key: 'scores', label: '解析小题得分表', status: hasScores ? 'done' : (repFiles ? 'doing' : 'wait'), detail: '' },
            { key: 'diagnose', label: '逐人逐题诊断', status: hasDiag ? 'done' : (hasScores ? 'doing' : 'wait'), detail: '' },
            { key: 'report', label: '生成 Word / Excel', status: (hasDocx && hasXls) ? 'done' : (hasDiag ? 'doing' : 'wait'), detail: (hasDocx && hasXls) ? '报告与 Excel 已生成' : '' },
          ];
        }
        const docxFile = files.find((f) => /诊断报告.*\.docx$/.test(f.name));
        const xlsxFile = files.find((f) => /\.xlsx$/i.test(f.name));
        json(res, 200, {
          ok: true, exists: true, dir,
          docxPath: docxFile ? join(dir, docxFile.rel) : '',
          xlsxPath: xlsxFile ? join(dir, xlsxFile.rel) : '',
          steps: stepsOut,
          status: rec ? rec.status : '',
          count: files.length,
          hasReport: names.some((n) => /诊断报告.*\.docx$/.test(n)),
          hasXlsx: names.some((n) => /\.xlsx$/i.test(n)),
          hasPractice: files.some((f) => /练习/.test(f.rel)),
          recent: files.slice(0, 6).map((f) => ({ name: f.name, rel: f.rel, size: f.size })),
        });
      } catch (e) {
        json(res, 200, { ok: false, reason: String((e && e.message) || e) });
      }
    });

    /* 从七天网络取「小题分析」（每题×每班得分率），补原始分报告里缺的小题得分 */
    add('/my-workbench/api/analysis/items', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const { data } = readData(root());
        const q = data.settings.qitian || {};
        if (!qitianState().loggedIn) {
          if (!q.account || !q.password) { json(res, 200, { ok: false, needLogin: true, reason: '还没登录七天网络' }); return; }
          const lg = await loginQitian({ account: q.account, password: q.password });
          if (!lg.ok) { json(res, 200, { ok: false, needLogin: true, reason: lg.reason || '登录失败' }); return; }
        }
        const cls = data.classes.find((c) => c.id === b.classId) || null;
        const cn = cls ? cls.name : '';
        const grade = gradeFullName(classToken(cn).grade) || '九年级';
        const platName = classDisplayName(cn);
        const examName = String(b.examName || '').replace(/^20\d{2}[.\-]?\d{1,2}[.\-]?\d{1,2}/, '').replace(/[（(].*?[)）]/g, '') || '期中';
        const itemSubject = wbNormSubject(b.subject || (data.settings.profile || {}).subject || '数学', '数学');
        const r = await fetchItemStats({ km: itemSubject, examName, examGuid: String(b.examGuid || ''), noConverted: true });
        if (!r.ok) { json(res, 200, { ok: false, reason: r.reason || '平台上没有小题分析' }); return; }
        const st = (r.stats && (r.stats[platName] || r.stats['全校'])) || {};
        const rows = r.items.map((it) => ({ no: it.no, full: it.full, type: it.type, rate: Math.round(((st[it.no] || {}).rate || 0) * 1000) / 10, avg: (st[it.no] || {}).avg || 0 }));
        json(res, 200, { ok: true, subject: itemSubject, exam: r.exam, className: platName, items: rows, weak: rows.filter((x) => x.rate > 0 && x.rate <= 70), students: (r.students || []).length });
      } catch (e) {
        json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 160) });
      }
    });

    /* 把上面取到的薄弱题写进错题库 */
    add('/my-workbench/api/analysis/items-bank', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const cls = data.classes.find((c) => c.id === b.classId) || null;
      const examName = String(b.examName || '');
      const weak = Array.isArray(b.items) ? b.items : [];
      if (!cls || !weak.length) { json(res, 200, { ok: false, reason: '没有可入库的题' }); return; }
      const keep = (data.errorBank || []).filter((x) => !(x.classId === cls.id && x.examName === examName));
      for (const it of weak) {
        keep.push({
          id: newId('b_'), scope: 'class', classId: cls.id, examId: '', examName,
          no: String(it.no || ''), type: String(it.type || ''), topic: String(it.type || '') + '题',
          score: Number(it.full) || 0, rate: Number(it.rate) / 100, avg: Number(it.avg) || 0,
          zeroCount: 0, file: '', createdAt: nowIso(),
        });
      }
      data.errorBank = keep;
      save(data);
      json(res, 200, { ok: true, added: weak.length });
    });

    /* 兜底：把 uploads 里已经解压好的报告文件列出来（前端上传回调拿不到列表时用） */
    add('/my-workbench/api/upload/scan', ['POST'], async (req, res) => {
      try {
        const upDir = join(root(), 'teaching', 'my-workbench', 'uploads');
        const days = readdirSync(upDir).sort().slice(-2);
        const found = [];
        const walk = (d0, depth) => {
          if (depth > 8 || found.length > 3000) return;
          let ns = [];
          try { ns = readdirSync(d0); } catch { return; }
          for (const n of ns) {
            const full = join(d0, n);
            let st = null;
            try { st = statSync(full); } catch { continue; }
            if (st && st.isDirectory()) walk(full, depth + 1);
            else if (/\.(xlsx|xls|pdf|csv)$/i.test(n) && !/^~\$/.test(n)) found.push({ path: full, name: n });
          }
        };
        const b = await readJson(req).catch(() => ({}));
        const want = String(b.examName || '');
        const hits = [];
        for (const day of days) {
          let list = [];
          try { list = readdirSync(join(upDir, day)); } catch { continue; }
          for (const n of list) if (n.startsWith('report-')) hits.push(join(upDir, day, n));
        }
        const digits = (want.match(/\d{8}/) || [])[0]
          || (want.match(/20\d{2}\D{1,2}\D{1,2}/) || [''])[0].replace(/\D/g, '');
        const picked = want ? hits.filter((d0) => {
          const nm = basename(d0);
          return digits ? nm.indexOf(digits) >= 0 : nm.indexOf(want.slice(0, 8)) >= 0;
        }) : [];
        const useDirs = (picked.length ? picked : hits).slice().sort((x, y) => {
          try { return statSync(y).mtimeMs - statSync(x).mtimeMs; } catch { return 0; }
        }).slice(0, 1);
        for (const d0 of useDirs) walk(d0, 0);
        json(res, 200, { ok: true, files: found, days, dirs: useDirs.map((x) => basename(x)) });
      } catch (e) {
        json(res, 200, { ok: false, reason: String((e && e.message) || e) });
      }
    });

    /* 开始分析：建目录 + 记录 + 交给 AI */
    add('/my-workbench/api/analysis/start', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const cls = data.classes.find((c) => c.id === b.classId) || data.classes.find((c) => c.name === b.className);
      const exam = data.exams.find((e) => e.id === b.examId);
      void String(b.scope || '');
      const stamp = new Date();
      const dirName = stamp.getFullYear() + pad(stamp.getMonth() + 1) + pad(stamp.getDate()) + '-' + pad(stamp.getHours()) + pad(stamp.getMinutes()) + '-' + (cls ? cls.name : '未选班级');
      const startSubject = wbResolveSubject(b.subject, exam, data);
      const a = {
        id: newId('a_'),
        classId: cls ? cls.id : '',
        className: cls ? cls.name : '',
        examId: exam ? exam.id : '',
        examName: exam ? exam.name : '',
        dir: join(root(), 'teaching', 'my-workbench', 'analysis', dirName),
        files: Array.isArray(b.files) ? b.files : [],
        status: 'handoff',
        sessionId: '',
        createdAt: nowIso(),
        subject: startSubject,
        reportDocx: wbSubjectFileStem(startSubject) + '报告.docx',
        reportXlsx: wbSubjectFileStem(startSubject) + '数据.xlsx',
      };
      mkdirSync(a.dir, { recursive: true });
      a.steps = [
        { key: 'reports', label: '找 8 张报表', status: 'wait', detail: '' },
        { key: 'scores', label: '解析小题得分表', status: 'wait', detail: '' },
        { key: 'diagnose', label: '逐人逐题诊断', status: 'wait', detail: '' },
        { key: 'report', label: '生成 Word / Excel', status: 'wait', detail: '' },
      ];
      const allP = (Array.isArray(b.files) ? b.files : []).map((f) => String((f && f.path) || f));
      let zipPath = allP.find((x) => /\.zip$/i.test(x)) || '';
      if (!zipPath && allP.length) {
        /* 上传的是解压后的 xlsx：往上找 report-* 目录当数据源 */
        let d0 = dirname(allP[0]);
        for (let i = 0; i < 6; i += 1) {
          if (/report-/.test(basename(d0))) { zipPath = d0; break; }
          const up = dirname(d0);
          if (!up || up === d0) break;
          d0 = up;
        }
      }
      a.sourceZip = zipPath;
      a.status = 'running';
      /* 同一场考试只留最新一次分析：先移出同班同考的旧记录 */
      data.analyses = (data.analyses || []).filter((x) => !(x.classId === a.classId
        && (String(x.examId || '') === String(a.examId || '') || String(x.examName || '') === String(a.examName || ''))));
      a.chainStarted = nowIso();
      data.analyses.push(a);
      save(data);
      try { await runSkillChain(a.id, a.dir, zipPath, a.className, a.examName); } catch (e) { log('分析链异常：' + String((e && e.message) || e)); }
      const { data: d2 } = readData(root());
      const a2 = (d2.analyses || []).find((x) => x.id === a.id) || a;
      json(res, 200, { ok: true, analysis: a2, handoff: { ok: stepOk(a2) } });
    });

        /* 从七天网络自动下载本班已批改答题卡，作为本次分析的答题卡 */
    add('/my-workbench/api/analysis/sheets-status', ['GET'], async (req, res) => {
      const u = new URL(String(req.url || '/'), 'http://127.0.0.1');
      const j = SHEET_JOBS.get(String(u.searchParams.get('id') || ''));
      json(res, 200, j || { ok: false, reason: '任务不存在' });
    });

    /* 答题卡下载：后台任务 + 进度轮询（先并发取每人图片地址，再并发下载图片；切页面/刷新不影响） */
    add('/my-workbench/api/analysis/qitian-sheets', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const { data } = readData(root());
        const q = data.settings.qitian || {};
        const wantG = String(b.examGuid || '');
        const wantC = String(b.classId || '');
        const reqSubject = wbNormSubject(b.subject || '');
        /* 已有下载在跑：不重复启动 */
        if (SHEETS_JOB.running && (Date.now() - SHEETS_JOB.startedAt < 6 * 60 * 1000)) {
          json(res, 200, { ok: true, started: true, already: true, total: SHEETS_JOB.total, done: SHEETS_JOB.done, exam: SHEETS_JOB.examName });
          return;
        }
        /* 同一考试同一班级 10 分钟内下过且文件都在：直接复用，不再重复下载 */
        try {
          if (wantG && SHEETS_JOB.examGuid === wantG && SHEETS_JOB.classId === wantC && (!reqSubject || SHEETS_JOB.subject === reqSubject) && SHEETS_JOB.finishedAt && (Date.now() - SHEETS_JOB.finishedAt < 10 * 60 * 1000) && SHEETS_JOB.files.length && SHEETS_JOB.files.every((f) => existsSync(f.path))) {
            json(res, 200, { ok: true, done: true, cached: true, subject: SHEETS_JOB.subject, exam: SHEETS_JOB.examName, got: SHEETS_JOB.files.length, total: SHEETS_JOB.total, files: SHEETS_JOB.files, failed: SHEETS_JOB.failed || [], reason: '' });
            return;
          }
        } catch { /* 忽略 */ }
        if (!qitianState().loggedIn) {
          if (!q.account || !q.password) { json(res, 200, { ok: false, needLogin: true, reason: '还没登录七天网络' }); return; }
          const lg = await loginQitian({ account: q.account, password: q.password });
          if (!lg.ok) { json(res, 200, { ok: false, needLogin: true, reason: lg.reason || '登录失败' }); return; }
        }
        const cls = data.classes.find((c) => c.id === b.classId) || null;
        const cn = cls ? cls.name : '';
        const platName = classDisplayName(cn);
        let examWant = String(b.examName || '').trim();
        examWant = examWant.replace(/^20\d{2}[.\-]?\d{1,2}[.\-]?\d{1,2}/, '')
          .replace(/[（(]\d+[)）]/, '').replace(/[（(].*?原始分报告.*?[)）]/, '').replace(/原始分报告|\.?[a-z]+$/gi, '').replace(/(?:[一二三四五六七八九]|\d{1,2})年级|初[一二三]|高[一二三]/g, '').trim() || '';
        const all = await listQitianExams();
        const exs = ((all && all.exams) || []).filter((e) => !/折合/.test(String(e.examName || '')));
        let hit = b.examGuid ? exs.find((e) => e.examGuid === b.examGuid) : null;
        if (!hit && examWant) hit = exs.find((e) => String(e.examName || '').includes(examWant));
        if (!hit && examWant) {
          const nums = (examWant.match(/[\u4e00-\u9fa5]+(?=(第|期中|期末|月考|检测|模拟))/g) || []);
          hit = exs.find((e) => nums.some((k) => k.length >= 3 && String(e.examName || '').includes(k)));
        }
        if (!hit) hit = b.examGuid ? exs.find((e) => e.examGuid === b.examGuid) : null;
        if (!hit) hit = exs[0];
        if (!hit) { json(res, 200, { ok: false, reason: '平台上没找到考试' }); return; }
        const sheetSubject = wbResolveSubject(b.subject, hit, data);
        if (Array.isArray(hit.subjects) && hit.subjects.length && hit.subjects.indexOf(sheetSubject) < 0) {
          json(res, 200, { ok: false, reason: '这场考试的「' + hit.examName + '」没有发布「' + sheetSubject + '」学科，可选：' + hit.subjects.join('、') });
          return;
        }
        const sc = await fetchQitianScores({ examGuid: hit.examGuid, km: sheetSubject });
        const rows = (sc && Array.isArray(sc.rows) ? sc.rows : []).filter((r) => !platName || r.className === platName);
        if (!rows.length) {
          const have = [...new Set(((sc && sc.rows) || []).map((r) => r.className))].slice(0, 6).join('、');
          json(res, 200, { ok: false, reason: '「' + sheetSubject + '」这场考试里没有 ' + platName + ' 的成绩（平台里是：' + (have || '空') + '）' });
          return;
        }
        const outDir = uploadsDir(root()) + '\\' + todayStr();
        mkdirSync(outDir, { recursive: true });
        const logQ = join(root(), 'teaching', 'my-workbench', 'analysis', 'qitian-sheets.log');
        const safeName = (s0) => String(s0 || '').replace(/[\\/:*?"<>|]/g, '_');
        const targets = rows.map((r, ri) => {
          const nm = String(r.studentName || r.studentCode || ('学生' + (ri + 1)));
          const code = String(r.studentCode || '').trim();
          /* 文件名同时带学号与姓名：彻底避免同名/同名次覆盖、纯学号被误截尾；分析端可双键匹配。 */
          return { r, name: nm, code, fp: outDir + '\\sheet-' + safeName(sheetSubject) + '-' + safeName(code || ('idx' + (ri + 1))) + '-' + safeName(nm) + '.jpg' };
        });
        const job = SHEETS_JOB;
        job.running = true; job.startedAt = Date.now(); job.finishedAt = 0;
        job.examGuid = String(hit.examGuid || ''); job.examName = String(hit.examName || '');
        job.classId = cls ? cls.id : ''; job.className = cn; job.subject = sheetSubject;
        job.total = targets.length; job.done = 0; job.files = []; job.failed = []; job.error = '';
        json(res, 200, { ok: true, started: true, total: targets.length, exam: hit.examName, subject: sheetSubject });
        /* 后台下载：阶段一并发取每人的图片地址（10 路），阶段二并发下载图片（14 路），边下边更新进度 */
        (async () => {
          try {
            const urls = new Array(targets.length).fill('');
            let idx = 0;
            await Promise.all(Array.from({ length: Math.min(10, targets.length) }, async () => {
              while (true) {
                const i = idx; idx += 1;
                if (i >= targets.length) break;
                const tg = targets[i];
                try {
                  const us = await fetchPaperImages({ examGuid: hit.examGuid, km: sheetSubject, studentCode: tg.r.studentCode });
                  urls[i] = (us && us[0]) || '';
                } catch (e) {
                  urls[i] = '';
                  try { appendFileSync(logQ, nowIso() + ' ' + tg.name + ' 取图地址失败: ' + String((e && e.message) || e).slice(0, 100) + '\n'); } catch { /* 忽略 */ }
                }
              }
            }));
            const filesIdx = new Array(targets.length).fill(null);
            let doneN = 0; idx = 0;
            await Promise.all(Array.from({ length: Math.min(14, targets.length) }, async () => {
              while (true) {
                const i = idx; idx += 1;
                if (i >= targets.length) break;
                const tg = targets[i];
                try {
                  if (!urls[i]) throw new Error('没有图片地址');
                  const resp = await fetch(urls[i], { redirect: 'follow', signal: AbortSignal.timeout(45000) });
                  if (!resp.ok) throw new Error('HTTP ' + resp.status);
                  const buf = Buffer.from(await resp.arrayBuffer());
                  if (buf.length < 2000) throw new Error('图片太小 ' + buf.length);
                  writeFileSync(tg.fp, buf);
                  filesIdx[i] = { path: tg.fp, name: tg.name + '.jpg', kind: 'sheet', code: tg.code, studentName: tg.name };
                } catch (e) {
                  job.failed.push(tg.name);
                  try { appendFileSync(logQ, nowIso() + ' ' + tg.name + ': ' + String((e && e.message) || e).slice(0, 120) + '\n'); } catch { /* 忽略 */ }
                } finally {
                  doneN += 1; job.done = doneN;
                }
              }
            }));
            job.files = filesIdx.filter(Boolean);
            job.error = job.files.length ? '' : '平台没有这场考试的答题卡图片（可能未扫描或需管理员账号）';
            /* 写下载清单：记录每张学号→图片路径，分析时按清单精确匹配，不依赖文件名是否规范。 */
            try {
              const entries = targets.map((tg, ti) => ({ path: tg.fp, code: tg.code, name: tg.name, index: ti + 1 })).filter((x) => x.path);
              writeFileSync(join(outDir, 'sheet-manifest-' + safeName(String(cls ? cls.id : 'class')) + '-' + safeName(String(hit.examGuid || 'exam')) + '.json'), JSON.stringify({ classId: cls ? cls.id : '', className: cn, examGuid: String(hit.examGuid || ''), examName: String(hit.examName || ''), subject: sheetSubject, at: nowIso(), entries }, null, 1), 'utf8');
            } catch { /* 清单失败不影响下载 */ }
          } catch (e) {
            job.error = String((e && e.message) || e).slice(0, 160);
          } finally {
            job.running = false; job.finishedAt = Date.now();
          }
        })();
      } catch (e) {
        json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 160) });
      }
    });

    add('/my-workbench/api/analysis/qitian-sheets/status', ['GET'], async (req, res) => {
      try {
        json(res, 200, { ok: true, running: SHEETS_JOB.running, startedAt: SHEETS_JOB.startedAt, finishedAt: SHEETS_JOB.finishedAt, examGuid: SHEETS_JOB.examGuid, examName: SHEETS_JOB.examName, classId: SHEETS_JOB.classId, className: SHEETS_JOB.className, subject: SHEETS_JOB.subject || '', total: SHEETS_JOB.total, done: SHEETS_JOB.done, files: SHEETS_JOB.running ? [] : SHEETS_JOB.files, failed: SHEETS_JOB.failed || [], error: SHEETS_JOB.error || '' });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 140) }); }
    });

    add('/my-workbench/api/analysis/variants-status', ['GET'], async (req, res) => {
      try {
        const u = new URL(String(req.url || '/'), 'http://127.0.0.1');
        const dir = String(u.searchParams.get('dir') || '');
        const base = join(root(), 'teaching', 'my-workbench', 'analysis');
        if (!dir || !wbIsInside(base, dir)) { json(res, 200, { ok: false, reason: '目录不合法' }); return; }
        const vf = join(dir, 'variants.json');
        if (!existsSync(vf)) { json(res, 200, { ok: true, done: false }); return; }
        /* 变式已就绪：重建补弱练习 */
        const weakDir = join(dir, 'practice', '个人练习');
        const wr = await Promise.resolve(runPy([join(WB_PLUGIN_DIR, 'make_weakness_practice.py'), join(dir, 'diagnosis.json'), dir, weakDir, u.searchParams.get('plat') || '', u.searchParams.get('exam') || ''], dir));
        json(res, 200, { ok: true, done: true, practiceOk: wr.ok && existsSync(join(weakDir, 'manifest.json')) });
      } catch (e) { json(res, 200, { ok: false, reason: String((e && e.message) || e).slice(0, 140) }); }
    });

    /* 成绩分析改为“后台任务”：POST 立即返回，分析在服务端继续跑（切换页面/刷新/请求断开都不影响）；
       客户端轮询 /analysis/latest 获取进度、步骤与结果。 */
    add('/my-workbench/api/analysis/rebuild-run', ['POST'], async (req, res) => {
      try {
        const b = await readJson(req);
        const { data: d0 } = readData(root());
        const cls0 = (d0.classes || []).find((c) => c.id === b.classId) || null;
        const className0 = cls0 ? cls0.name : String(b.className || '');
        if (ANALYSIS_JOB_ACTIVE) {
          /* 已有分析在跑：不重复启动，让客户端轮询现有任务 */
          json(res, 200, { ok: true, started: true, already: true, startedAt: Number((d0.analysisRunning || {}).startedAt) || Date.now() });
          return;
        }
        ANALYSIS_JOB_ACTIVE = true;
        const startedAt = Date.now();
        try {
          const cur0 = readData(root()).data;
          cur0.analysisRunning = { classId: cls0 ? cls0.id : '', className: className0, examName: '', startedAt, dirName: '', status: 'running', steps: [] };
          delete cur0.lastAnalysisError;
          save(cur0);
        } catch { /* 忽略 */ }
        json(res, 200, { ok: true, started: true, startedAt });
        /* 不 await：后台继续执行（先把响应发出去） */
        setTimeout(() => {
          const fakeRes = { statusCode: 200, setHeader() {}, end(s0) { try { fakeRes._last = JSON.parse(String(s0)); } catch { fakeRes._last = { ok: false, reason: String(s0 || '').slice(0, 200) }; } } };
          runRebuildInner(b, fakeRes).then(() => {
            ANALYSIS_JOB_ACTIVE = false;
            try {
              const fr = readData(root()).data;
              if (fr.analysisRunning) {
                fr.lastAnalysisError = { at: Date.now(), classId: cls0 ? cls0.id : '', className: className0, subject: wbNormSubject(b.subject || '数学', '数学'), reason: (fakeRes._last && fakeRes._last.reason) || '分析没有产生结果', steps: (fakeRes._last && fakeRes._last.steps) || [] };
                delete fr.analysisRunning;
                save(fr);
              }
            } catch { /* 忽略 */ }
          }).catch((e0) => {
            ANALYSIS_JOB_ACTIVE = false;
            try {
              const fr = readData(root()).data;
              fr.lastAnalysisError = { at: Date.now(), classId: cls0 ? cls0.id : '', className: className0, subject: wbNormSubject(b.subject || '数学', '数学'), reason: '服务端出错：' + String((e0 && e0.message) || e0).slice(0, 160), steps: [] };
              delete fr.analysisRunning;
              save(fr);
            } catch { /* 忽略 */ }
          });
        }, 20);
      } catch (e) {
        json(res, 200, { ok: false, started: false, reason: String((e && e.message) || e).slice(0, 140) });
      }
    });

    /* 原同步分析逻辑：现在由上面的后台任务调用；res 用假对象接住最后返回（结果以记录为准，客户端轮询 /analysis/latest） */
    async function runRebuildInner(b, res) {
      const t0 = Date.now();
      const steps = [];
      let runDirName = '';
      let runExamName = '';
      const mark = (key, label, status, detail) => {
        const old = steps.find((x) => x.key === key);
        if (old) { old.status = status; old.detail = String(detail || '').slice(0, 200); old.at = nowIso(); }
        else steps.push({ key, label, status, detail: String(detail || '').slice(0, 200), at: nowIso() });
        try {
          if (runDirName) {
            const fr = readData(root()).data;
            if (fr.analysisRunning && fr.analysisRunning.dirName === runDirName) {
              fr.analysisRunning.steps = steps;
              if (runExamName) fr.analysisRunning.examName = runExamName;
              save(fr);
            }
          }
        } catch { /* 忽略 */ }
      };
      let a = null;
      try {
        /* 先只等核心报告库（Word/Excel/图片）；OCR/PDF 重包可继续后台装，不拖住英语等学科出结果。 */
        try { await wbEnsureCoreAnalysisReady(root()); } catch { /* 依赖准备失败也先按现有能力尝试 */ }
        const { data } = readData(root());
        let cls = data.classes.find((c) => c.id === b.classId) || (data.classes || []).find((c) => c.name === b.className) || null;
        let className = cls ? cls.name : String(b.className || '');
        const allP = (Array.isArray(b.files) ? b.files : []).map((f) => String((f && f.path) || f)).filter(Boolean);
        /* 数据源：zip 或解压后的 report-* 目录 */
        let src = allP.find((x) => /\.zip$/i.test(x)) || '';
        if (!src) {
          /* 不限第一个文件：任意一个成绩包文件往上找到 report-* 目录 */
          for (const cand of allP) {
            if (/^sheet-|\\sheet-|paper-|answer-/.test(cand)) continue;
            let d0 = dirname(cand);
            for (let i = 0; i < 6; i += 1) {
              if (/report-/.test(basename(d0))) { src = d0; break; }
              const up = dirname(d0);
              if (!up || up === d0) break;
              d0 = up;
            }
            if (src) break;
          }
        }
        if (!src) { json(res, 200, { ok: false, reason: '没有找到成绩包或解压目录', steps }); return; }
        const st = new Date();
        /* 目录名带秒：同一分钟内连续分析语文/物理/化学/道法/历史时不会落到同一目录互相覆盖。 */
        let dirName = st.getFullYear() + pad(st.getMonth() + 1) + pad(st.getDate()) + '-' + pad(st.getHours()) + pad(st.getMinutes()) + pad(st.getSeconds()) + '-' + className;
        runDirName = dirName;
        let dir = join(root(), 'teaching', 'my-workbench', 'analysis', dirName);
        mkdirSync(dir, { recursive: true });
        let examName = String(b.examName || '').trim();
        try {
          const cur0 = readData(root()).data;
          cur0.analysisRunning = { classId: cls ? cls.id : '', className, examName, subject: wbNormSubject(b.subject || '', ''), startedAt: Date.now(), dirName, steps: [] };
          save(cur0);
        } catch { /* 忽略 */ }
        const sk = join(root(), 'teaching', 'my-workbench', 'skills', 'junior-math-score-diagnosis', 'scripts');
        let exec = (args) => runPy(args, dir);
        /* 本次分析学科：优先用户所选 → 成绩包文件名里的真实学科 → 教师资料/上次选择。
           这样七天账号里发布的英语/物理/化学等考试不会再被硬按数学处理。 */
        let analysisSubject = wbNormSubject(b.subject || '');
        let detectedSubjects = [];
        try {
          const lr = exec([join(sk, 'find_class_reports.py'), '--src', src, '--list-classes', '--json']);
          const rawL = String(lr.out || '');
          const jsL = JSON.parse(rawL.slice(rawL.indexOf('[')));
          detectedSubjects = Array.from(new Set((Array.isArray(jsL) ? jsL : []).map((x) => wbNormSubject(x && x.subject)).filter(Boolean)));
        } catch { /* 旧包或无法列出时仍按用户选择/资料学科 */ }
        if (!analysisSubject) {
          const profS = wbNormSubject(((data.settings || {}).profile || {}).subject || '');
          const lastS = wbNormSubject(((data.settings || {}).analysisSubject) || '');
          const teachS = wbNormSubject((((data.settings || {}).qitian || {}).teachingSubject) || '');
          if (lastS && (!detectedSubjects.length || detectedSubjects.indexOf(lastS) >= 0)) analysisSubject = lastS;
          if (!analysisSubject && teachS && (!detectedSubjects.length || detectedSubjects.indexOf(teachS) >= 0)) analysisSubject = teachS;
          if (!analysisSubject && profS && (!detectedSubjects.length || detectedSubjects.indexOf(profS) >= 0)) analysisSubject = profS;
          if (!analysisSubject) analysisSubject = detectedSubjects[0] || teachS || profS || '数学';
        }
        analysisSubject = wbNormSubject(analysisSubject, '数学');
        const isMathSubject = analysisSubject === '数学';
        /* 数学需要 PDF/OCR 重包；等后台装好再裁题。非数学不阻塞。 */
        if (isMathSubject) { try { await wbEnsureRuntimeReady(root()); } catch { /* 忽略 */ } }
        const reportStem = wbSubjectFileStem(analysisSubject);
        if (detectedSubjects.length && detectedSubjects.indexOf(analysisSubject) < 0) {
          const msgS = '成绩包里没有「' + analysisSubject + '」学科的报表，只找到：' + detectedSubjects.join('、') + '。请选择对应学科或上传该学科的成绩包。';
          mark('reports', '找 8 张报表', 'fail', msgS);
          a = saveRec(data, cls, examName, dir, dirName, allP, steps, 'failed', { subject: analysisSubject });
          try { const f1 = readData(root()).data; delete f1.analysisRunning; save(f1); } catch { /* 忽略 */ }
          json(res, 200, { ok: false, reportOk: false, practiceOk: false, analysis: a, steps, reason: msgS });
          return;
        }
        data.settings.analysisSubject = analysisSubject;
        try { const fsx = readData(root()).data; fsx.settings.analysisSubject = analysisSubject; save(fsx); } catch { /* 忽略 */ }
        try { writeFileSync(join(dir, 'analysis-meta.json'), JSON.stringify({ subject: analysisSubject, examName, docx: reportStem + '报告.docx', xlsx: reportStem + '数据.xlsx', at: nowIso() }, null, 2), 'utf8'); } catch { /* 忽略 */ }
        try { const runNowD = readData(root()).data; if (runNowD.analysisRunning) { runNowD.analysisRunning.subject = analysisSubject; save(runNowD); } } catch { /* 忽略 */ }

        let plat = classDisplayName(className);
        /* 变式按考试复用：本目录没有时从全局变式库取 */
        try {
          if (String(examName || '').trim() && !existsSync(join(dir, 'variants.json'))) {
            const vg = findGlobalVariant(examName);
            if (vg && existsSync(vg)) copyFileSync(vg, join(dir, 'variants.json'));
          }
        } catch { /* 忽略 */ }
        mark('reports', '找 8 张报表', 'doing', '');
        let r = exec([join(sk, 'find_class_reports.py'), '--src', src, '--class', plat, '--subject', analysisSubject, '--copy-to', join(dir, 'raw'), '--json']);
        let hasRep = /"小题得分表"/.test(r.out);
        /* 成绩包里的报表带了班级名：如果按当前班没找到，就按报表文件名自动识别是哪个班（页面不再让用户选班级） */
        if (!hasRep) {
          try {
            const anaBase = join(root(), 'teaching', 'my-workbench', 'analysis');
            for (const c2 of (data.classes || [])) {
              if (cls && c2.id === cls.id) continue;
              const plat2 = classDisplayName(c2.name);
              try { for (const f2 of (existsSync(join(dir, 'raw')) ? readdirSync(join(dir, 'raw')) : [])) rmSync(join(dir, 'raw', f2), { force: true }); } catch { /* 忽略 */ }
              let r2 = null;
              try { r2 = exec([join(sk, 'find_class_reports.py'), '--src', src, '--class', plat2, '--subject', analysisSubject, '--copy-to', join(dir, 'raw'), '--json']); } catch { r2 = null; }
              if (r2 && /"小题得分表"/.test(r2.out)) {
                cls = c2; className = c2.name; plat = plat2; r = r2; hasRep = true;
                try {
                  const dn2 = dirName.replace(/-[^-]+$/, '-' + className);
                  if (dn2 !== dirName && !existsSync(join(anaBase, dn2))) { renameSync(dir, join(anaBase, dn2)); dir = join(anaBase, dn2); dirName = dn2; runDirName = dirName; }
                } catch { /* 忽略 */ }
                try { const f3 = readData(root()).data; if (f3.analysisRunning) { f3.analysisRunning.classId = cls.id; f3.analysisRunning.className = className; f3.analysisRunning.dirName = dirName; save(f3); } } catch { /* 忽略 */ }
                break;
              }
            }
          } catch { /* 忽略 */ }
        }
        mark('reports', '找 8 张报表', hasRep ? 'done' : 'fail', hasRep ? ('已找到报表（' + plat + '）') : ('没找到 ' + plat + ' 的报表：' + r.out.slice(0, 120)));
        /* 前端没传考试名时，从 raw 报表文件名里解析（如 …-2026109九年级第一次月考-原始分报告.xlsx） */
        if (!String(examName || '').trim()) {
          try {
            for (const n0 of readdirSync(join(dir, 'raw'))) {
        const escSub = analysisSubject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const mm = new RegExp('-' + escSub + '-[^-]+-(.+?)-原始分报告').exec(n0);
              if (mm && mm[1]) { examName = mm[1].trim(); runExamName = examName; break; }
            }
          } catch { /* 忽略 */ }
        }
        /* 只有考试名非空才复用按考试的校准坐标（examName 此时已从报表文件名解析出来） */
        try {
          if (String(examName || '').trim()) {
            const cdir0 = join(root(), 'teaching', 'my-workbench', 'crops-lib');
            const ck0 = join(cdir0, String(examName).replace(/[\\/:*?"<>|]/g, '_') + '.json');
            if (existsSync(ck0)) copyFileSync(ck0, join(dir, 'crops.json'));
          }
        } catch { /* 忽略 */ }
        /* 变式按考试复用（examName 此时已解析） */
        try {
          const vg = findGlobalVariant(examName);
          if (String(examName || '').trim() && !existsSync(join(dir, 'variants.json')) && vg && existsSync(vg)) copyFileSync(vg, join(dir, 'variants.json'));
        } catch { /* 忽略 */ }
        if (!hasRep) { a = saveRec(data, cls, examName, dir, dirName, allP, steps, 'failed'); try { const f1 = readData(root()).data; delete f1.analysisRunning; save(f1); } catch { /* 忽略 */ } json(res, 200, { ok: false, reportOk: false, practiceOk: false, analysis: a, steps, reason: steps.find((x) => x.status === 'fail').detail }); return; }

        mark('scores', '解析小题得分表', 'doing', '');
        let sheet = '';
        const walk = (d0, depth) => {
          if (depth > 4 || sheet) return;
          for (const n of readdirSync(d0)) {
            const f = join(d0, n);
            let stt = null; try { stt = statSync(f); } catch { continue; }
            if (stt.isDirectory()) walk(f, depth + 1);
            else if (/小题得分表.*\.xlsx$/i.test(n)) sheet = f;
          }
        };
        walk(join(dir, 'raw'), 0);
        if (!sheet) { mark('scores', '解析小题得分表', 'fail', '包内没有「小题得分表」'); a = saveRec(data, cls, examName, dir, dirName, allP, steps, 'failed'); try { const f2 = readData(root()).data; delete f2.analysisRunning; save(f2); } catch { /* 忽略 */ } json(res, 200, { ok: false, reportOk: false, practiceOk: false, analysis: a, steps, reason: '包内没有小题得分表' }); return; }
        r = exec([join(sk, 'load_qitian.py'), '--input', sheet, '--out', join(dir, 'scores.json'), '--exam', examName || '本次考试', '--subject', analysisSubject]);
        if (!r.ok) r = exec([join(sk, 'load_scores.py'), '--input', sheet, '--out', join(dir, 'scores.json'), '--exam', examName || '本次考试', '--subject', analysisSubject]);
        const hasScores = existsSync(join(dir, 'scores.json')) && r.ok;
        mark('scores', '解析小题得分表', hasScores ? 'done' : 'fail', hasScores ? (r.out.split(/\r?\n/).find((x) => x.trim()) || '已解析').replace(/^.*已写出\s*/, '') : r.out.slice(0, 120));
        if (!hasScores) { a = saveRec(data, cls, examName, dir, dirName, allP, steps, 'failed'); json(res, 200, { ok: false, analysis: a, steps, reason: '小题得分解析失败' }); return; }

        mark('diagnose', '逐人逐题诊断', 'doing', '');
        const dArgs = [join(sk, 'diagnose.py'), '--scores', join(dir, 'scores.json'), '--out', join(dir, 'diagnosis.json')];
        const topicsFile = join(root(), 'teaching', 'my-workbench', 'topics', String(examName || '').replace(/[\\/:*?"<>|]/g, '_') + '.json');
        if (existsSync(topicsFile)) dArgs.push('--paper', topicsFile);
        let prevPkg = null;
        try {
          prevPkg = findPrevAnalysis(data, cls, dir, examName);
          if (prevPkg) {
            const ps0 = ['scores.json', 'diagnosis.json'].map((f) => join(prevPkg.dir, f)).find((p0) => existsSync(p0));
            if (ps0) dArgs.push('--history', ps0);
          }
        } catch { /* 忽略 */ }
        r = exec(dArgs);
        const hasDiag = r.ok && existsSync(join(dir, 'diagnosis.json'));
        mark('diagnose', '逐人逐题诊断', hasDiag ? 'done' : 'fail', hasDiag ? '诊断完成' : r.out.slice(0, 120));
        if (!hasDiag) { a = saveRec(data, cls, examName, dir, dirName, allP, steps, 'failed'); json(res, 200, { ok: false, analysis: a, steps, reason: '诊断失败' }); return; }

        const allF = (Array.isArray(b.files) ? b.files : []);
        /* 兜底：今天上传过的原卷/答题卡/答案若没随请求带上，也从 uploads 目录捡回来 */
        try {
          const upToday = join(root(), 'teaching', 'my-workbench', 'uploads', todayStr());
          if (existsSync(upToday)) {
            for (const n of readdirSync(upToday)) {
              const mm = /^(paper|sheet|answer)-(.+)$/.exec(n);
              if (!mm) continue;
              const fp = join(upToday, n);
              let st3 = null; try { st3 = statSync(fp); } catch { continue; }
              if (!st3 || st3.isDirectory()) continue;
              const kind = mm[1];
              if (allF.some((x) => String(x.path) === fp)) continue;
              /* 答题卡是多文件：不能因为请求里已有 1 张就跳过其余；原卷/答案沿用单件兜底。 */
              if (kind !== 'sheet' && allF.some((x) => x && x.kind === kind)) continue;
              allF.push({ path: fp, name: mm[2], kind });
              if (allP.indexOf(fp) < 0) allP.push(fp);
            }
          }
          for (const x of allF) if (x && x.path && allP.indexOf(String(x.path)) < 0 && x.kind === 'report') allP.push(String(x.path));
        } catch { /* 忽略 */ }
        /* 所有学科都生成专家分析：数学按选择/填空/解答给专家建议；语文/英语/物理/化学/道法/历史按学科板块。 */
        if (hasDiag) {
          const exKey = analysisSubject === '英语' ? 'english' : (isMathSubject ? 'math_expert' : 'subject_expert');
          const exLabel = analysisSubject + '学科专家分析（题型板块 × 高频考点）';
          mark(exKey, exLabel, 'doing', '');
          try {
            const attach0 = (Array.isArray(allF) ? allF : []).filter((f) => f && (f.kind === 'paper' || f.kind === 'answer')).map((f) => String(f.path || '')).filter(Boolean);
            const exArgs = [join(sk, 'subject_expert.py'), '--subject', analysisSubject, '--diag', join(dir, 'diagnosis.json'), '--scores', join(dir, 'scores.json'), '--out', join(dir, 'subject_expert.json')];
            if (!isMathSubject) for (const p0 of attach0) exArgs.push(/paper/i.test(basename(p0)) ? '--paper' : '--answer', p0);
            let exr = exec(exArgs);
            /* 非数学：用学科板块（如语文阅读/作文、物理实验/计算、化学用语/实验等）重跑一次诊断，让学生薄弱知识点与失分题不再是“第N题”；数学保留原知识点。 */
            if (!isMathSubject) try {
              const et = join(dir, 'subject_topics.json');
              if (existsSync(et)) {
                const d2 = dArgs.slice(); const ip = d2.indexOf('--paper'); if (ip >= 0) d2.splice(ip, 2); d2.push('--paper', et);
                const dr2 = exec(d2);
                if (dr2.ok && existsSync(join(dir, 'diagnosis.json'))) exr = exec(exArgs);
              }
            } catch { /* 保留第一轮专家分析 */ }
            const exOk = exr.ok && existsSync(join(dir, 'subject_expert.json'));
            if (exOk) {
              try { if (analysisSubject === '英语') { copyFileSync(join(dir, 'subject_expert.json'), join(dir, 'english_expert.json')); copyFileSync(join(dir, 'subject_topics.json'), join(dir, 'english_topics.json')); } } catch { /* 忽略 */ }
            }
            mark(exKey, exLabel, exOk ? 'done' : 'fail', exOk ? ('已生成：' + analysisSubject + '板块得分、高频考点、四周提分行动、分层建议（薄弱点已按学科板块标注）') : String(exr.out || '').slice(0, 120));
          } catch (eEx) { mark(exKey, exLabel, 'fail', String((eEx && eEx.message) || eEx).slice(0, 120)); }
        }
        /* 非数学学科错题库：有原卷时先走原卷裁图；只有没有原卷（或裁图未产出题卡）时，才在下面回退到不伪造裁图的学科信息卡。 */
        let subjectBankN = 0;
        /* 非数学：专家分析完成后立刻在后台调用当前模型生成同类型变式题组（与报告生成并行；不新开会话）。 */
        let subjectVarLaunch = null;
        let subjectVariantDoc = '';
        let subjectPracticeOk = false;
        if (!isMathSubject) {
          try { subjectVarLaunch = await launchSubjectVariants(ctx, dir, examName, className, mark); if (subjectVarLaunch && subjectVarLaunch.skipped) mark('variants', '生成同类型变式', 'skip', subjectVarLaunch.reason || ''); } catch (eV) { subjectVarLaunch = { ok: false, skipped: true, reason: String((eV && eV.message) || eV).slice(0, 120) }; mark('variants', '生成同类型变式', 'skip', subjectVarLaunch.reason); }
        }
        /* 数学：错题库 + 每人练习；其他学科：同类型变式题组 + 分层练习（后面生成）。 */
        if (isMathSubject) mark('practice', '建错题库 + 每人练习', 'doing', '');
        else mark('practice', '同类型变式题 + 分层练习', 'wait', '准备生成学科同类型变式题组…');
        /* 所有学科上传的原卷都走同一套原卷裁图/错题库；数学保留旧兜底（无 paper 时把 pdf/docx 当原卷）。 */
        let paperFiles = allF.filter((f) => f && f.kind === 'paper').map((f) => String(f.path || '')).filter(Boolean);
        const attachFiles = allF.filter((f) => f && (f.kind === 'paper' || f.kind === 'answer')).map((f) => String(f.path || '')).filter(Boolean);
        if (isMathSubject && !paperFiles.length) {
          for (const x of allP) if (/\.(pdf|docx)$/i.test(x) && paperFiles.indexOf(x) < 0) paperFiles.push(x);
        }
        /* 新用户第一次成绩分析：先自动准备 OCR 依赖（装到 <工作区>/pylibs），否则裁题、自动考点、解析图片全都会静默失败。 */
        if (paperFiles.length) { try { ensureRapidOcrLibs(root(), dir); } catch { /* 下面会如实报缺少裁图 */ } }
        const bankDir = join(dir, '错题库');
        const practiceDir = join(dir, 'practice');
        let banksN = 0;
        let bankOut = '';
        if (paperFiles.length) {
          /* build_error_bank 的 --paper 要的是「试卷结构 JSON」（items: no/full/type/topic），不是 PDF；
             这里用诊断结果里的题目清单生成那份结构，原卷文件留作附件与整页图来源 */
          try {
            const dg = JSON.parse(readFileSync(join(dir, 'diagnosis.json'), 'utf8'));
            const itemsP = (dg.item_stats || []).map((it) => ({ no: String(it.no), full: Number(it.full) || 0, type: it.type || '', topic: it.topic || '' }));
            if (itemsP.length) writeFileSync(join(dir, 'paper.json'), JSON.stringify({ items: itemsP }, null, 1), 'utf8');
          } catch (e2) { bankOut += '生成 paper.json 失败：' + String((e2 && e2.message) || e2) + ' '; }
          const paperJson = join(dir, 'paper.json');
          /* 原卷 PDF → 整页图 + 题位坐标 */
          let cropsPath = '';
          let cropsAutoRan = false;
          /* 原卷优先取 paper-*.pdf；排除 answer/答案（答案卷里常附答题卡，会裁错） */
          let pdfPaper = paperFiles.find((x) => /\.pdf$/i.test(x) && /(^|[\\/])paper-/i.test(String(x))) || paperFiles.find((x) => /\.pdf$/i.test(x) && !/answer|答案/i.test(String(x)));
          /* 原卷是手机照片/JPG/PNG 时先整理成 PDF（处理 EXIF 旋转）；所有学科都先做 OCR 四向打分转正，修掉“Q34/Q43/Q45 裁成竖条/侧字”的根因。 */
          if (!pdfPaper) {
            const pImgs = paperFiles.filter((x) => /\.(jpg|jpeg|png|webp|bmp)$/i.test(String(x)));
            if (pImgs.length) {
              try { const ipdf = join(dir, 'paper-from-images.pdf'); const ir = runPy([join(WB_PLUGIN_DIR, 'images_to_pdf.py'), ipdf, ...pImgs], dir); if (ir && ir.ok && existsSync(ipdf)) pdfPaper = ipdf; } catch { /* 保留原无 PDF 路径 */ }
            }
          }
          if (pdfPaper) {
            try { const opdf = join(dir, 'paper-oriented.pdf'); const orr = runPy([join(WB_PLUGIN_DIR, 'orient_pdf.py'), pdfPaper, opdf], dir); if (orr && orr.ok && existsSync(opdf)) pdfPaper = opdf; } catch { /* 方向校正失败继续原流程 */ }
          }
          let pagesDir = join(dir, 'pages');
          if (pdfPaper) {
            try {
              if (!existsSync(join(dir, 'crops.json'))) {
                /* 没有校准坐标：先用 PDF 文字层找题位（统一按 220dpi 渲染，坐标与页面像素一致） */
                let cr = await Promise.resolve(runPy([join(WB_PLUGIN_DIR, 'pdf_split.py'), pdfPaper, pagesDir, '220', join(dir, 'crops.json')], dir));
                let nCrops = 0;
                try { nCrops = Object.keys(JSON.parse(readFileSync(join(dir, 'crops.json'), 'utf8'))).length; } catch { nCrops = 0; }
                /* 扫描件没有文字层 → 用 OCR 找题号位置 */
                if (nCrops < 8) {
                  cr = await Promise.resolve(runPy([join(WB_PLUGIN_DIR, 'pdf_ocr_split.py'), pdfPaper, pagesDir, '220', join(dir, 'crops.json')], dir));
                  try { nCrops = Object.keys(JSON.parse(readFileSync(join(dir, 'crops.json'), 'utf8'))).length; } catch { nCrops = 0; }
                  bankOut += ' OCR 题位 ' + nCrops + ' 个；';
                }
                bankOut += String(cr && cr.out || '').slice(0, 80);
              } else {
                /* 已有校准坐标：只把原卷 PDF 拆成 220dpi 整页图（供裁图用），绝不动 crops.json */
                if (!existsSync(pagesDir) || !readdirSync(pagesDir).some((n) => /\.(png|jpg)$/i.test(n))) {
                  await Promise.resolve(runPy([join(WB_PLUGIN_DIR, 'pdf_split.py'), pdfPaper, pagesDir, '220', ''], dir));
                }
              }
              if (existsSync(join(dir, 'crops.json'))) cropsPath = join(dir, 'crops.json');
          if (cropsPath) {
                const qdir = join(dir, 'crops');
                /* 没有该场考试的校准坐标时：用 OCR 自动裁切（分栏、按题号起止、不跨栏），再裁图 */
          try {
            const cdir1 = join(root(), 'teaching', 'my-workbench', 'crops-lib');
            const ck1 = join(cdir1, String(examName || '').replace(/[\\/:*?"<>|]/g, '_') + '.json');
            /* 所有学科都做一次基于 OCR/墨迹的题位校准：英语等长卷 1–120 题、多栏版式不再只依赖文字层/前30题。 */
            /* 非数学每次都用新的墨迹分栏/转正结果重算，避免沿用旧版 crops-lib 缓存里的半栏/错栏坐标。 */
            if ((!existsSync(ck1) || !isMathSubject) && existsSync(join(dir, 'crops.json')) && (existsSync(pagesDir) || existsSync(join(dir, 'pages')))) {
              const mergeList = (function () {
                const fromScores = (function () { try { return (JSON.parse(readFileSync(join(dir, 'scores.json'), 'utf8')).items || []).map((x) => String(x.no)).filter((x) => x.indexOf('-') > 0); } catch { return []; } })();
                const fromCrops = Object.keys(JSON.parse(readFileSync(join(dir, 'crops.json'), 'utf8'))).filter((k) => k.indexOf('-') > 0);
                return Array.from(new Set(fromScores.concat(fromCrops)));
              })();
              const expNums0 = wbCropExpectedNos(dir);
              const ac = runPy([join(WB_PLUGIN_DIR, 'auto_crops.py'), join(dir, 'pages'), join(dir, 'crops.json'), ...(mergeList.length ? ['--merge', mergeList.join(',')] : []), ...(expNums0.length ? ['--expect', expNums0.join(',')] : [])], dir);
              if (ac.ok) { cropsAutoRan = true; mkdirSync(cdir1, { recursive: true }); copyFileSync(join(dir, 'crops.json'), ck1); }
            }
          } catch { /* 忽略 */ }
          const rq = await Promise.resolve(runPy([join(WB_PLUGIN_DIR, 'crop_questions.py'), pagesDir, cropsPath, qdir], dir));
          try {
            /* 裁剪自检 + 如图题扩图（先做：扩图后的坐标/图片再进遮罩；同时把页面 OCR 结果缓存给 crop_mask 复用） */
            const qaR = runPy([join(WB_PLUGIN_DIR, 'crop_qa.py'), pagesDir, cropsPath, join(dir, 'crops-qa.json'), join(dir, 'crops')], dir);
            let qaNote = '';
            try { const qj = JSON.parse(readFileSync(join(dir, 'crops-qa.json'), 'utf8')); qaNote = qj && qj.ok ? '裁剪自检通过' : ('裁剪自检发现 ' + ((qj && qj.issues || []).length) + ' 处待核对：' + (qj.issues || []).slice(0, 3).map((x) => '第' + x.no + '题 ' + x.type).join('；')); } catch { qaNote = '裁剪自检未产出'; }
            try { rq.out = String(rq.out || '') + ' | ' + qaNote; } catch { /* 忽略 */ }
          } catch { /* 忽略 */ }
          try {
            /* 遮罩式（不规则）裁剪：框内混入的别题文字/页眉页脚涂白，保留本题图形（此时扩图已完成，不会被覆盖） */
            runPy([join(WB_PLUGIN_DIR, 'crop_mask.py'), pagesDir, cropsPath, join(dir, 'crops')], dir);
          } catch { /* 忽略 */ }
                bankOut += ' 裁图=' + String(rq && rq.out || '').trim().slice(0, 40);
              }
            } catch { /* 忽略 */ }
          }
          /* 没有原卷 PDF（原卷是图片）时：把原卷图片当整页图；已有 crops.json 也照常裁图 */
          if (!cropsPath && existsSync(join(dir, 'crops.json'))) {
            try {
              if (!existsSync(pagesDir) || !readdirSync(pagesDir).some((n) => /\.(png|jpg)$/i.test(n))) {
                const pImgs = paperFiles.filter((x) => /\.(jpg|jpeg|png|webp)$/i.test(String(x)));
                if (pImgs.length) { mkdirSync(pagesDir, { recursive: true }); pImgs.forEach((f2, i2) => { try { copyFileSync(f2, join(pagesDir, 'p' + String(i2 + 1).padStart(2, '0') + '.png')); } catch { /* 忽略 */ } }); }
              }
              cropsPath = join(dir, 'crops.json');
            } catch { /* 忽略 */ }
          }
          /* 没有考点表时：按裁图 OCR 自动标考点，并重跑诊断，使报告/Excel/练习都带上考点 */
          try {
            const tpKey = isMathSubject ? String(examName || '').replace(/[\\/:*?"<>|]/g, '_') : '';
            const tpFile = join(root(), 'teaching', 'my-workbench', 'topics', tpKey + '.json');
            if (tpKey && !existsSync(tpFile) && existsSync(join(dir, 'crops'))) {
              const tp = runPy([join(WB_PLUGIN_DIR, 'auto_topics.py'), join(dir, 'crops'), join(dir, 'scores.json'), join(dir, 'topics.json')], dir);
              if (tp.ok && existsSync(join(dir, 'topics.json'))) {
                mkdirSync(dirname(tpFile), { recursive: true });
                copyFileSync(join(dir, 'topics.json'), tpFile);
                exec([join(sk, 'diagnose.py'), '--scores', join(dir, 'scores.json'), '--paper', join(dir, 'topics.json'), '--out', join(dir, 'diagnosis.json')]);
                try {
                  const dgT = JSON.parse(readFileSync(join(dir, 'diagnosis.json'), 'utf8'));
                  writeFileSync(join(dir, 'paper.json'), JSON.stringify({ items: (dgT.item_stats || []).map((it) => ({ no: it.no, full: it.full, type: it.type, topic: it.topic })) }, null, 1), 'utf8');
                } catch { /* 忽略 */ }
              }
            }
          } catch { /* 忽略 */ }
          /* 变式：尽早开 AI 会话（与错题库/报告并行跑），后面只需等它写完 */
          if (isMathSubject) { try { await launchVariants(ctx, dir, examName, className, mark); } catch { /* 忽略 */ } }
          if (existsSync(paperJson)) {
            let bankPaper = paperJson;
            if (!isMathSubject) {
              try {
                const exjP = JSON.parse(readFileSync(join(dir, 'subject_expert.json'), 'utf8'));
                const allowedP = wbSubjectBankAllowedKeys(analysisSubject);
                const secOfNo = {};
                for (const secP of (exjP.sections || [])) for (const noP0 of (secP.items || [])) secOfNo[String(noP0)] = String(secP.key || '');
                const tmpP = JSON.parse(readFileSync(paperJson, 'utf8'));
                const keepP = (tmpP.items || []).filter((itP) => allowedP.indexOf(secOfNo[String(itP.no)]) >= 0);
                bankPaper = join(dir, 'paper-bank.json');
                writeFileSync(bankPaper, JSON.stringify({ items: keepP, subject: analysisSubject, bankPolicy: allowedP }, null, 1), 'utf8');
              } catch { /* 策略异常时保持旧行为 */ }
            }
            const bArgs = [join(sk, 'build_error_bank.py'), '--diag', join(dir, 'diagnosis.json'), '--paper', bankPaper, '--exam', examName || '本次考试', '--out', bankDir, '--max-rate', '0.7', '--subject', analysisSubject];
            if (existsSync(join(dir, 'pages'))) bArgs.push('--pages-dir', join(dir, 'pages'));
            if (cropsPath) bArgs.push('--crops', cropsPath);
            /* 原卷错题库消费上传答案：只写当前学科已通过相关性校验的答案键（数学不传）。 */
            try {
              const exj0 = JSON.parse(readFileSync(join(dir, 'subject_expert.json'), 'utf8'));
              const am0 = {};
              if (!isMathSubject && exj0 && exj0.answer_used) for (const x0 of (exj0.answer_key || [])) if (x0 && x0.no) am0[String(x0.no)] = String(x0.answer || '');
              if (Object.keys(am0).length) { writeFileSync(join(dir, 'answer-key.json'), JSON.stringify(am0, null, 1), 'utf8'); bArgs.push('--answers', join(dir, 'answer-key.json')); }
            } catch { /* 无答案键时保持空答案 */ }
            const br = await Promise.resolve(exec(bArgs));
            bankOut += String(br && br.out || '').slice(0, 240);
          }
        }
        const bankSpecs = [];
        let bankViaCrop = false;
        const walkB = (d0, depth) => {
          if (depth > 4 || !existsSync(d0)) return;
          for (const n of readdirSync(d0)) {
            const f = join(d0, n);
            let st2 = null; try { st2 = statSync(f); } catch { continue; }
            if (st2.isDirectory()) walkB(f, depth + 1);
            else if (/\.json$/i.test(n) && /题目/.test(f)) bankSpecs.push(f);
          }
        };
        walkB(bankDir, 0);
        banksN = bankSpecs.length;
        bankViaCrop = banksN > 0;
        /* 非数学无原卷（或原卷裁图未产出题卡）时，才回退到不伪造裁图的学科信息错题库；有裁图卡时不混入 info 卡。 */
        if (!banksN && !isMathSubject) {
          try {
            exec([join(sk, 'build_subject_bank.py'), '--diag', join(dir, 'diagnosis.json'), '--scores', join(dir, 'scores.json'), '--expert', join(dir, 'subject_expert.json'), '--out', bankDir, '--exam', examName || '本次考试', '--subject', analysisSubject, '--max-rate', '0.70']);
            bankSpecs.length = 0; walkB(bankDir, 0); banksN = bankSpecs.length;
            try { subjectBankN = Number((JSON.parse(readFileSync(join(bankDir, 'index.json'), 'utf8')) || {}).count) || banksN; } catch { subjectBankN = banksN; }
          } catch { subjectBankN = 0; banksN = 0; }
        }
        if (!isMathSubject) {
          if (banksN) mark('bank', '学科错题库', 'done', (bankViaCrop ? '原卷裁图错题库：' : '学科信息错题库（未产出裁图，回退）：') + banksN + ' 题');
          else mark('bank', '学科错题库', 'skip', '本次没有可入错题库的题目（或未生成）');
        }
        let practiceOk = false;
        let practiceNote = '';
        if (banksN && isMathSubject) {
          exec([join(sk, 'bank_index.py'), '--root', bankDir]);
          /* 把错题库题卡转成 build_student_practice 需要的「题库 spec」：按知识点分组 + sections(A/B/C) */
          const specFiles = [];
          try {
            const byTopicP = {};
            for (const cf of bankSpecs) {
              let cd = null; try { cd = JSON.parse(readFileSync(cf, 'utf8')); } catch { continue; }
              if (!cd || !cd.no) continue;
              const t0 = String(cd.topic || '未标注知识点');
              (byTopicP[t0] = byTopicP[t0] || []).push(cd);
            }
            let ni = 0;
            for (const t0 of Object.keys(byTopicP)) {
              const items0 = byTopicP[t0].map((c2) => {
                const noS = String(c2.no || '');
                let stem = String(c2.stem || '');
                if (!stem) stem = String((globalThis.__wbOcrText || {})[noS] || '').trim();
                if (!stem) {
                  try {
                    const ocrFile = join(dir, 'ocr-text.json');
                    if (existsSync(ocrFile)) {
                      globalThis.__wbOcrText = JSON.parse(readFileSync(ocrFile, 'utf8'));
                      stem = String((globalThis.__wbOcrText || {})[noS] || '').trim();
                    }
                  } catch { /* 忽略 */ }
                }
                const opts = [];
                const optRe = /(?:^|\n)\s*([A-D])\s*[.、．]\s*([^\n]+)/g;
                let mm2 = null;
                while ((mm2 = optRe.exec(stem)) !== null) opts.push({ key: mm2[1], text: mm2[2].trim() });
                return {
                  no: noS, full: Number(c2.full) || 0, type: c2.type || '',
                  stem, options: opts.length ? opts : (c2.options || []), answer: String(c2.answer || ''),
                  analysis: String(c2.analysis || ''), image: (function () { const cq = join(dir, 'crops', 'q' + noS + '.png'); return existsSync(cq) ? cq : String(c2.png || c2.image || ''); })(), rate: c2.class_rate,
                };
              });
              const secs = [
                { name: 'A 基础', items: items0.filter((_, i) => i % 3 === 0) },
                { name: 'B 中档', items: items0.filter((_, i) => i % 3 === 1) },
                { name: 'C 提升', items: items0.filter((_, i) => i % 3 === 2) },
              ].filter((x2) => x2.items.length);
              const sf = join(dir, 'bank-spec-' + (ni++) + '.json');
              writeFileSync(sf, JSON.stringify({ topic: t0, sections: secs }, null, 1), 'utf8');
              specFiles.push(sf);
            }
          } catch (e3) { practiceNote = '题库 spec 生成失败：' + String((e3 && e3.message) || e3); }
          /* 统一走技能包：必须带 originals（题号→原卷裁图）+ variants + cards-root，才是原题+变式，不再退同类拓展 */
          try {
            const dg0 = JSON.parse(readFileSync(join(dir, 'diagnosis.json'), 'utf8'));
            const ocr0 = existsSync(join(dir, 'ocr-text.json')) ? JSON.parse(readFileSync(join(dir, 'ocr-text.json'), 'utf8')) : {};
            const org0 = {};
            for (const it0 of (dg0.item_stats || [])) {
              const no0 = String(it0.no); const cp0 = join(dir, 'crops', 'q' + no0 + '.png');
              org0[no0] = { type: it0.type || '', full: it0.full || 0, stem: '第 ' + no0 + ' 题（原卷原题）', answer: '', analysis: '', figure: existsSync(cp0) ? cp0 : '', ocr: String(ocr0[no0] || '').slice(0, 300) };
            }
            writeFileSync(join(dir, 'originals.json'), JSON.stringify({ exam: examName || '', items: org0 }, null, 1), 'utf8');
          } catch { /* 忽略 */ }
          /* variants-lib-copy：全局变式库按考试名复制进任务目录 */
          try {
            const vf = join(dir, 'variants.json');
            if (!existsSync(vf)) {
              const ve = (examName || '').replace(/[\\/:*?"<>|]/g, '_');
              const vg = join(root(), 'teaching', 'my-workbench', 'variants', ve + '.json');
              if (existsSync(vg)) copyFileSync(vg, vf);
            }
          } catch { /* 忽略 */ }
          const pArgs = [join(sk, 'build_student_practice.py'), '--diag', join(dir, 'diagnosis.json')];
          if (specFiles.length) pArgs.push('--banks', ...specFiles);
          pArgs.push('--originals', join(dir, 'originals.json'), '--out-dir', practiceDir, '--manifest', join(practiceDir, 'manifest.json'), '--specs-out', join(dir, 'practice', 'specs.json'), '--a3', '--class-name', plat, '--exam-name', examName || '本次考试');
          if (existsSync(join(dir, 'variants.json'))) pArgs.push('--variants', join(dir, 'variants.json'));
          if (existsSync(join(dir, '错题库'))) pArgs.push('--cards-root', join(dir, '错题库'));
          /* 个人练习统一由后面的「原题+变式」环节生成（等变式补齐后只生成一次），这里不重复跑 */
          practiceOk = true;
          practiceNote = '等变式就绪后统一生成个人练习';
        } else if (!paperFiles.length) {
          practiceNote = isMathSubject ? '未上传原卷：已跳过班级错题库、变式与个人练习；报告、Excel（含答题卡）不受影响，需要时可补传原卷后重新分析' : ('非数学学科（' + analysisSubject + '）：数学错题库、同构变式与补弱练习不适用，已跳过；' + analysisSubject + '学科板块、高频考点、四周行动与分层提升已写入诊断报告与 Excel');
        } else {
          practiceNote = '原卷已收到（' + basename(paperFiles[0]) + '），但错题库未产出题卡：' + (bankOut.replace(/\s+/g, ' ').slice(0, 120) || '无输出');
        }
        if (isMathSubject) mark('practice', '建错题库 + 每人练习', !paperFiles.length ? 'skip' : (practiceOk ? 'done' : 'fail'), practiceNote);

        mark('report', '生成 Word / Excel', 'doing', '');
        const docxName = reportStem + '报告.docx';
        const xlsxName = reportStem + '数据.xlsx';
        const docx = join(dir, docxName);
        const xlsx = join(dir, xlsxName);
        const man = join(dir, 'practice', 'manifest.json');
    /* 答题卡：整理成「每生一个子目录 + p01.jpg」的结构，传给报告做缩略图/查看原图 */
        let sheetFiles = allF.filter((f) => f && f.kind === 'sheet').map((f) => String(f.path || '')).filter(Boolean);
        const sheetsDir = join(dir, 'sheets');
        /* 答题卡匹配：1) 下载清单 sheet-manifest（学号+姓名→路径）优先；2) 文件名兼容 学号/姓名/学号-姓名/学科-学号-姓名；3) 姓名或学号包含；不再盲截姓名末尾数字。 */
        const sheetMetaByPath = {};
        try {
          const upRoot = join(root(), 'teaching', 'my-workbench', 'uploads');
          for (const day of (existsSync(upRoot) ? readdirSync(upRoot) : [])) {
            const d0 = join(upRoot, day); let stDay = null; try { stDay = statSync(d0); } catch { continue; } if (!stDay || !stDay.isDirectory()) continue;
            for (const fn of readdirSync(d0)) {
              if (!/^sheet-manifest-.*\.json$/i.test(fn)) continue;
              try {
                const mf = JSON.parse(readFileSync(join(d0, fn), 'utf8'));
                if (mf.classId && cls && mf.classId !== cls.id) continue;
                if (!mf.classId && mf.className && className && mf.className !== className) continue;
                if (mf.subject && analysisSubject && mf.subject !== analysisSubject) continue;
                if (mf.examName && examName && normExamKey(mf.examName) !== normExamKey(examName)) continue;
                for (const e of (mf.entries || [])) {
                  if (!e || !e.path) continue;
                  const ep = String(e.path); let stE = null; try { stE = statSync(ep); } catch { /* 不存在 */ }
                  if (!stE || !stE.isFile()) continue;
                  sheetMetaByPath[ep] = e;
                  if (!sheetFiles.some((x) => String(x) === ep)) sheetFiles.push(ep);
                }
              } catch { /* 忽略单个清单 */ }
            }
          }
        } catch { /* 忽略清单扫描 */ }
        const stuInfo0 = [];
        try { const dgs = JSON.parse(readFileSync(join(dir, 'diagnosis.json'), 'utf8')); for (const st0 of (dgs.students || [])) { const nm0 = String((st0 && st0.name) || '').trim(); const id0 = String((st0 && st0.id) || '').trim(); if (nm0) stuInfo0.push({ name: nm0, id: id0, raw: st0 }); } } catch { /* 忽略 */ }
        const normSheetKey = (s) => String(s == null ? '' : s).normalize('NFKC').replace(/[\s\-_()（）·.、,，]/g, '').toLowerCase();
        const byNameNorm = new Map(); const byId0 = new Map();
        for (const st0 of stuInfo0) { if (st0.name) byNameNorm.set(normSheetKey(st0.name), st0); if (st0.id) byId0.set(String(st0.id).trim(), st0); }
        function matchSheetStudent(sf) {
          const meta = sheetMetaByPath[String(sf)] || null;
          const cands = [];
          if (meta) { if (meta.code) cands.push(String(meta.code)); if (meta.name) cands.push(String(meta.name)); }
          let base = basename(sf).replace(/\.[^.]+$/, '').replace(/^(sheet|paper|answer)-/i, '');
          base = base.replace(/^(?:语文|数学|英语|物理|化学|生物|政治|历史|地理|道德与法治|科学|信息技术|体育|音乐|美术)-/, '');
          if (analysisSubject && base.startsWith(analysisSubject + '-')) base = base.slice(analysisSubject.length + 1);
          base = base.replace(/[-_ ]?(?:p|P)\d{1,2}$/, '');
          cands.push(base);
          for (const p of base.split(/[-_\s]+/).filter(Boolean)) cands.push(p);
          cands.push(base.replace(/[-_]\d{1,3}$/, ''));
          for (const c0 of cands) {
            const k0 = normSheetKey(c0); if (!k0) continue;
            if (byNameNorm.has(k0)) return byNameNorm.get(k0);
            if (byId0.has(String(c0).trim())) return byId0.get(String(c0).trim());
          }
          const nb = normSheetKey(base);
          for (const st0 of stuInfo0) {
            const idk = normSheetKey(st0.id); if (idk && idk.length >= 3 && nb.includes(idk)) return st0;
            const nk = normSheetKey(st0.name); if (nk && nk.length >= 2 && nb.includes(nk)) return st0;
          }
          return null;
        }
        const sheetFor = new Map(); const unmatchedSheets = [];
        for (const sf of sheetFiles) {
          if (!/\.(jpg|jpeg|png|webp|bmp)$/i.test(sf)) continue;
          const st0 = matchSheetStudent(sf);
          if (!st0) { unmatchedSheets.push(basename(sf)); continue; }
          sheetFor.set(st0.id ? ('id:' + st0.id) : ('name:' + st0.name), { sf, st: st0 });
        }
        /* 本次分析新建的 sheets 目录先清空，避免上次同分钟重跑遗留旧命名/旧图片。 */
        try { if (existsSync(sheetsDir)) rmSync(sheetsDir, { recursive: true, force: true }); } catch { /* 忽略 */ }
        let sheetsMapped = 0;
        for (const st0 of stuInfo0) {
          const hit = sheetFor.get(st0.id ? ('id:' + st0.id) : ('name:' + st0.name)); if (!hit) continue;
          let stu = st0.id ? (st0.id + '_' + st0.name) : st0.name;
          try {
            const sd = join(sheetsDir, stu); mkdirSync(sd, { recursive: true });
            if (/p\d+\./i.test(basename(hit.sf))) copyFileSync(hit.sf, join(sd, basename(hit.sf)));
            else copyFileSync(hit.sf, join(sd, 'p01.jpg'));
            sheetsMapped += 1;
          } catch { /* 单张失败不影响其他 */ }
        }
        /* 旧格式 PDF 答题卡：复制进 sheets 目录（build_report 支持整卷 PDF） */
        for (const sf of sheetFiles) {
          if (!/\.pdf$/i.test(sf)) continue;
          try { mkdirSync(sheetsDir, { recursive: true }); copyFileSync(sf, join(sheetsDir, basename(sf))); } catch { /* 忽略 */ }
        }
        try { writeFileSync(join(dir, 'sheets-match.json'), JSON.stringify({ mapped: sheetsMapped, totalStudents: stuInfo0.length, sheetFiles: sheetFiles.length, unmatchedSheets: unmatchedSheets.slice(0, 80), at: nowIso() }, null, 1), 'utf8'); } catch { /* 忽略 */ }
        let sheetCount = 0;
        try { sheetCount = existsSync(sheetsDir) ? readdirSync(sheetsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).length : 0; } catch { sheetCount = 0; }
        const hasAnswerDir = sheetCount > 0;

        const rArgs = [join(sk, 'build_report.py'), '--diag', join(dir, 'diagnosis.json'), '--out-docx', docx, '--out-xlsx', xlsx];
        for (const n of (existsSync(join(dir, 'raw')) ? readdirSync(join(dir, 'raw')) : [])) {
          if (/综合成绩表.*\.xlsx$/i.test(n)) { rArgs.push('--school-rank', join(dir, 'raw', n)); break; }
        }
        if (existsSync(man)) rArgs.push('--practice-manifest', man);
        if (hasAnswerDir) rArgs.push('--answer-dir', sheetsDir);
        else {
          const pdf = sheetFiles.find((x) => /\.pdf$/i.test(x));
          if (pdf) rArgs.push('--answer-pdf', pdf);
        }
        try {
          for (const x0 of prevCompareArgs(prevPkg)) rArgs.push(x0);
        } catch { /* 忽略 */ }
        r = exec(rArgs);
        let okRep = r.ok && existsSync(docx) && existsSync(xlsx);
        mark('report', '生成 Word / Excel', okRep ? 'done' : 'fail', okRep ? ('报告与 Excel 已生成' + (sheetCount ? '（含答题卡 ' + sheetCount + ' 张）' : '')) : r.out.slice(0, 150));
                if (isMathSubject) {
        if (!paperFiles.length) {
          mark('variants', '生成同构变式', 'skip', '未上传原卷：本次不生成变式与个人练习（报告、Excel、答题卡不受影响）');
        } else {
          /* 变式：缺哪个单元就自动开 AI 会话补齐（已有部分变式也会补齐），最多等 10 分钟 */
          try {
            const mv0 = missingVariantUnits(dir);
            if (mv0.miss.length) {
              const ev0 = await ensureVariants(ctx, dir, examName, className, mark);
              mark('variants', '生成同构变式', ev0.ok ? 'done' : 'fail', ev0.ok ? '变式已补齐' : ('自动补齐变式失败：' + (ev0.reason || ('仍缺 ' + (ev0.miss || []).map((u) => '第' + u.no + '题').join('、')))));
            }
          } catch { /* 忽略 */ }
          /* 变式是否齐全（按失分单元核对，不只看文件存在） */
          try {
            const mv1 = missingVariantUnits(dir);
            let nVarKeys = 0;
            try { const v1 = JSON.parse(readFileSync(join(dir, 'variants.json'), 'utf8')); nVarKeys = v1 && v1.items ? Object.keys(v1.items).length : 0; } catch { nVarKeys = 0; }
            if (!mv1.miss.length && nVarKeys > 0) mark('variants', '生成同构变式', 'done', '变式已就绪（' + nVarKeys + ' 个题号，覆盖全部失分单元）');
            else {
              const evNote = VAR_LAST_ERR.get(dir) || '';
              mark('variants', '生成同构变式', 'fail', '缺变式：' + mv1.miss.map((u) => '第' + u.no + '题').join('、') + '（' + (evNote ? '自动补齐失败：' + evNote : '补弱练习未生成；补齐后可点「重新生成补弱练习」') + '）');
            }
          } catch { /* 忽略 */ }
        }
        } else {
          /* 非数学学科：等待后台同类型变式 → 生成教师版/学生版/逐人变式练习（不依赖数学原卷裁图）。 */
          try {
            const ev = await ensureSubjectVariants(ctx, dir, examName, className, mark);
            if (ev.ok) {
              let nv = 0; try { const sv = JSON.parse(readFileSync(join(dir, 'subject_variants.json'), 'utf8')); nv = sv && sv.items ? Object.keys(sv.items).length : 0; } catch { nv = 0; }
              mark('variants', '生成同类型变式', 'done', '已生成 ' + nv + ' 个板块的同类型变式题组（' + analysisSubject + '，含答案与解析）');
              const pr = await Promise.resolve(runPy([join(sk, 'subject_practice.py'), '--dir', dir, '--out-dir', join(dir, 'practice'), '--subject', analysisSubject, '--class-name', className || '', '--exam-name', examName || ''], dir));
              let man = null; try { man = JSON.parse(readFileSync(join(dir, 'practice', 'manifest.json'), 'utf8')); } catch { man = null; }
              const vd = join(dir, 'practice', '同类型变式题组-教师版.docx');
              subjectPracticeOk = !!(pr.ok && man && existsSync(vd));
              if (subjectPracticeOk) {
                subjectVariantDoc = 'practice\\同类型变式题组-教师版.docx';
                mark('practice', '同类型变式题 + 分层练习', 'done', '已生成同类型变式教师版/学生版 + 每人变式练习 ' + String(man.count || 0) + ' 份（' + analysisSubject + '）');
              } else {
                mark('practice', '同类型变式题 + 分层练习', 'fail', '变式题已生成，但练习文档未生成：' + String((pr && pr.out) || '').replace(/\s+/g, ' ').slice(0, 120));
              }
            } else if (ev.skipped) {
              mark('variants', '生成同类型变式', 'skip', ev.reason || '后台模型不可用，跳过同类型变式');
              mark('practice', '同类型变式题 + 分层练习', 'skip', '未生成同类型变式练习：' + (ev.reason || '模型不可用'));
            } else {
              mark('variants', '生成同类型变式', 'fail', ev.reason || '同类型变式生成失败');
              mark('practice', '同类型变式题 + 分层练习', 'fail', '同类型变式未齐全：' + (ev.reason || '请重试'));
            }
          } catch (eV2) { mark('variants', '生成同类型变式', 'fail', String((eV2 && eV2.message) || eV2).slice(0, 120)); mark('practice', '同类型变式题 + 分层练习', 'fail', '同类型变式/练习生成异常'); }
        }
        /* 考点兜底：若 topics.json 缺失或仍是自动标注的泛化词（选择题/填空/解答…），用变式自带的考点补齐 */
        try {
          const vf = join(dir, 'variants.json');
          if (existsSync(vf)) {
            const vj = JSON.parse(readFileSync(vf, 'utf8'));
            const vitems = (vj && vj.items) || {};
            const sj = JSON.parse(readFileSync(join(dir, 'scores.json'), 'utf8'));
            let curT = {};
            try { const tj0 = JSON.parse(readFileSync(join(dir, 'topics.json'), 'utf8')); for (const x0 of (tj0.items || [])) curT[String(x0.no)] = String(x0.topic || ''); } catch { curT = {}; }
            const badRe = /^(选择题?|填空题?|解答题?|计算题?|判断题?|综合题?|其他|未标注知识点)$/;
            const sItems = (sj.items || []);
            const needFix = sItems.some((it) => { const tp = String(curT[String(it.no)] || '').trim(); return !tp || badRe.test(tp); });
            if (needFix) {
              const tItems = sItems.map((it) => {
                const no = String(it.no);
                let tp = String(curT[no] || '').trim();
                if (!tp || badRe.test(tp)) {
                  const arr = vitems[no];
                  if (Array.isArray(arr) && arr[0] && arr[0].topic) tp = String(arr[0].topic);
                  else if (no.indexOf('-') > 0) {
                    const ab = no.split('-'); const ts = [];
                    for (let q = Number(ab[0]); q <= Number(ab[1]); q += 1) { const a2 = vitems[String(q)]; if (Array.isArray(a2) && a2[0] && a2[0].topic) ts.push(String(a2[0].topic)); }
                    if (ts.length) tp = '填空综合（' + Array.from(new Set(ts)).slice(0, 2).join('、') + '）';
                  }
                }
                if (!tp) tp = '未标注知识点';
                return { no, full: it.full, type: it.type || '', topic: tp };
              });
              const outT2 = { exam: { name: examName || (sj.exam || {}).name || '', subject: analysisSubject }, items: tItems };
              writeFileSync(join(dir, 'topics.json'), JSON.stringify(outT2, null, 1), 'utf8');
              try {
                const tpKey2 = String(examName || '').replace(/[\\/:*?"<>|]/g, '_');
                if (tpKey2) { const tpDir = join(root(), 'teaching', 'my-workbench', 'topics'); mkdirSync(tpDir, { recursive: true }); writeFileSync(join(tpDir, tpKey2 + '.json'), JSON.stringify(outT2, null, 1), 'utf8'); }
              } catch { /* 忽略 */ }
            }
          }
        } catch { /* 忽略 */ }
        /* AI 写的考点表：统一成标准格式；若考点有变化则重跑诊断 + 题库 + 报告 */
        try {
          const tfile = join(dir, 'topics.json');
          if (existsSync(tfile)) {
            const tj = JSON.parse(readFileSync(tfile, 'utf8'));
            const scores0 = JSON.parse(readFileSync(join(dir, 'scores.json'), 'utf8'));
            let items0 = [];
            if (tj && Array.isArray(tj.items)) items0 = tj.items.map((x) => ({ no: String(x.no), topic: String(x.topic || ''), full: x.full, type: x.type }));
            else if (tj && typeof tj === 'object') items0 = Object.keys(tj).filter((k) => /^\d+(-\d+)?$/.test(k)).map((k) => ({ no: k, topic: String(tj[k] && tj[k].topic ? tj[k].topic : tj[k]) }));
            if (items0.length) {
              const baseMap = {};
              for (const it0 of (scores0.items || [])) baseMap[String(it0.no)] = it0;
              const normItems = items0.filter((x) => baseMap[x.no]).map((x) => ({ no: x.no, full: baseMap[x.no].full, type: baseMap[x.no].type || x.type || '', topic: x.topic || '未标注知识点' }));
              if (normItems.length) {
                const outT = { exam: { name: examName || (scores0.exam || {}).name || '', subject: analysisSubject }, items: normItems };
                writeFileSync(tfile, JSON.stringify(outT, null, 1), 'utf8');
                const dgNow = JSON.parse(readFileSync(join(dir, 'diagnosis.json'), 'utf8'));
                const nowMap = {};
                for (const it1 of (dgNow.item_stats || [])) nowMap[String(it1.no)] = it1.topic;
                const changed = normItems.some((x) => nowMap[x.no] && nowMap[x.no] !== x.topic);
                if (changed) {
                  exec([join(sk, 'diagnose.py'), '--scores', join(dir, 'scores.json'), '--paper', tfile, '--out', join(dir, 'diagnosis.json')]);
                  const dgNew = JSON.parse(readFileSync(join(dir, 'diagnosis.json'), 'utf8'));
                  writeFileSync(join(dir, 'paper.json'), JSON.stringify({ items: (dgNew.item_stats || []).map((it1) => ({ no: it1.no, full: it1.full, type: it1.type, topic: it1.topic })) }, null, 1), 'utf8');
                  try {
                    exec([join(sk, 'build_error_bank.py'), '--diag', join(dir, 'diagnosis.json'), '--paper', join(dir, 'paper.json'), '--exam', examName || '本次考试', '--out', join(dir, '错题库'), '--pages-dir', join(dir, 'pages'), '--crops', join(dir, 'crops.json')]);
                  } catch { /* 忽略 */ }
                  try {
                    const org1 = {};
                    for (const it1 of (dgNew.item_stats || [])) { const no1 = String(it1.no); const cp1 = join(dir, 'crops', 'q' + no1 + '.png'); org1[no1] = { type: it1.type || '', full: it1.full || 0, stem: '第 ' + no1 + ' 题（原卷原题）', answer: '', analysis: '', figure: existsSync(cp1) ? cp1 : '', ocr: '' }; }
                    writeFileSync(join(dir, 'originals.json'), JSON.stringify({ exam: examName || '', items: org1 }, null, 1), 'utf8');
                  } catch { /* 忽略 */ }
                  try { exec([join(WB_PLUGIN_DIR, 'make_bank_specs.py'), dir]); } catch { /* 忽略 */ }
                  try { r = exec(rArgs); okRep = r.ok && existsSync(docx) && existsSync(xlsx); mark('report', '生成 Word / Excel', okRep ? 'done' : 'fail', okRep ? '报告与 Excel 已生成（按新考点）' : String(r.out || '').slice(0, 150)); } catch { /* 忽略 */ }
                }
              }
            }
          }
        } catch { /* 忽略 */ }
        /* 变式同步到全局库（供以后同场考试复用） */
        try {
          if (existsSync(join(dir, 'variants.json'))) {
            const vdir = join(root(), 'teaching', 'my-workbench', 'variants');
            mkdirSync(vdir, { recursive: true });
            copyFileSync(join(dir, 'variants.json'), join(vdir, String(examName || '').replace(/[\\/:*?"<>|]/g, '_') + '.json'));
          }
        } catch { /* 忽略 */ }

/* 本任务产出的 topics.json 同步到全局，供下次诊断（--paper）使用 */
        try {
          if (existsSync(join(dir, 'topics.json'))) {
            const tp2 = join(root(), 'teaching', 'my-workbench', 'topics');
            mkdirSync(tp2, { recursive: true });
            copyFileSync(join(dir, 'topics.json'), join(tp2, String(examName || '').replace(/[\\/:*?"<>|]/g, '_') + '.json'));
          }
        } catch { /* 忽略 */ }
        /* 旧的「错题重做」逐人卷已由后面的 A3 补弱练习替代，不再重复生成（省时） */
        /* 按《补弱练习生成提示词》生成 A3 双栏两页个人补弱练习 */
        let weakOk = false;
        if (paperFiles.length && isMathSubject) try {
          const weakDir = join(dir, 'practice', '个人练习');
          /* 答案 PDF → 页图，附在每份练习结尾 */
          try {
            if (!existsSync(join(dir, 'answer-pages'))) {
              const upDay = join(root(), 'teaching', 'my-workbench', 'uploads', todayStr());
              let ansPdf = '';
              if (existsSync(upDay)) { const n0 = readdirSync(upDay).find((n) => /^answer-.*\.pdf$/i.test(n)); if (n0) ansPdf = join(upDay, n0); }
              if (!ansPdf) ansPdf = allP.find((x) => /answer-.*\.pdf$/i.test(x)) || '';
              if (ansPdf && existsSync(ansPdf)) {
                const pr3 = await Promise.resolve(runPy([join(WB_PLUGIN_DIR, 'pdf_split.py'), ansPdf, join(dir, 'answer-pages'), '110'], dir));
              }
            }
          } catch { /* 忽略 */ }
          /* 用技能包的 build_student_practice.py + build_practice.py 生成（与模板一致的 A3 双栏） */
          try {
            const dg0 = JSON.parse(readFileSync(join(dir, 'diagnosis.json'), 'utf8'));
            const ocr0 = existsSync(join(dir, 'ocr-text.json')) ? JSON.parse(readFileSync(join(dir, 'ocr-text.json'), 'utf8')) : {};
            const org0 = {};
            for (const it0 of (dg0.item_stats || [])) {
              const no0 = String(it0.no); const cp0 = join(dir, 'crops', 'q' + no0 + '.png');
              org0[no0] = { type: it0.type || '', full: it0.full || 0, stem: '第 ' + no0 + ' 题（原卷原题）', answer: '', analysis: '', figure: existsSync(cp0) ? cp0 : '', ocr: String(ocr0[no0] || '').slice(0, 300) };
            }
            writeFileSync(join(dir, 'originals.json'), JSON.stringify({ exam: examName || '', items: org0 }, null, 1), 'utf8');
          } catch { /* 忽略 */ }
          const bankArgs = (function () { try { return readdirSync(dir).filter((n0) => /^bank-spec-\d+\.json$/.test(n0)).map((n0) => join(dir, n0)); } catch { return []; } })();
          const pkgArgs = [join(root(), 'teaching', 'my-workbench', 'skills', 'junior-math-score-diagnosis', 'scripts', 'build_student_practice.py'), '--diag', join(dir, 'diagnosis.json')];
          if (bankArgs.length) pkgArgs.push('--banks', ...bankArgs); /* 新用户尚无题库：不要把 diagnosis.json 当题库传，原题裁图+同构变式足以生成 */
          pkgArgs.push('--originals', join(dir, 'originals.json'), '--variants', join(dir, 'variants.json'), '--a3', '--class-name', plat, '--exam-name', examName || '本次考试', '--out-dir', weakDir, '--manifest', join(dir, 'practice', 'manifest.json'), '--specs-out', join(dir, 'practice', 'specs.json'));
          if (existsSync(join(dir, '错题库'))) pkgArgs.push('--cards-root', join(dir, '错题库'));
          const wr = await Promise.resolve(runPy(pkgArgs, dir));
          /* 成功判定：脚本正常退出 + 个人练习目录里确有文档 + 清单存在（清单可能写在 practice/manifest.json 或 个人练习/manifest.json） */
          const weakDocs = (function () { try { return readdirSync(weakDir).filter((f) => /^补弱练习-.*\.docx$/.test(f)).length; } catch { return 0; } })();
          const weakMan = [join(weakDir, 'manifest.json'), join(dir, 'practice', 'manifest.json')].find((p0) => existsSync(p0)) || '';
          weakOk = !!(wr.ok && weakDocs > 0 && weakMan);
          if (!weakOk) {
            practiceNote = summarizePracticeOut(wr && wr.out) || '补弱练习未生成';
            mark('practice', '建错题库 + 每人练习', 'fail', '补弱练习未生成：' + practiceNote + (VAR_LAST_ERR.get(dir) ? '（' + VAR_LAST_ERR.get(dir) + '）' : ''));
          } else {
            mark('practice', '建错题库 + 每人练习', 'done', '每人补弱练习已生成（' + weakDocs + ' 份，A3 双栏；原题=原卷裁图）');
          }
          let nw = weakDocs;
          if (weakOk) {
            try {
              for (const fn0 of readdirSync(join(dir, 'practice'))) {
                if (/^补弱练习-.*\.docx$/.test(fn0)) {
                  const full0 = join(dir, 'practice', fn0);
                  if (/个人练习/.test(full0)) continue;
                  try { rmSync(full0, { force: true }); } catch { /* 忽略 */ }
                }
              }
            } catch { /* 忽略 */ }
            try {
              for (const fn1 of readdirSync(weakDir)) {
                if (/^补弱练习-.*\.docx$/.test(fn1)) {
                  try { copyFileSync(join(weakDir, fn1), join(dir, 'practice', fn1)); } catch { /* 忽略 */ }
                }
              }
              /* 清单保持 build_student_practice 的原格式（报告按它生成练习清单），确保它在 practice 根（不能被清理步骤删掉） */
              try { if (weakMan && !existsSync(join(dir, 'practice', 'manifest.json'))) copyFileSync(weakMan, join(dir, 'practice', 'manifest.json')); } catch { /* 忽略 */ }
            } catch { /* 忽略 */ }
                        mark('practice', '建错题库 + 每人练习', 'done', '每人补弱练习已生成（' + nw + ' 份，A3 双栏；原题=原卷裁图）');
          }
        } catch { /* 忽略 */ }
                const variantsReady = existsSync(join(dir, 'variants.json'));
        /* 练习生成成功后，重建一次报告/Excel，让「练习清单」与链接生效 */
        if (weakOk) { try { r = exec(rArgs); okRep = r.ok && existsSync(docx) && existsSync(xlsx); } catch { /* 忽略 */ } }
        const practiceOptional = !paperFiles.length || !isMathSubject;   /* 数学：没传原卷可跳过数学练习；非数学：数学错题库/同构变式/补弱练习不适用，走学科变式练习 */
        const allOk = okRep && (weakOk || practiceOptional);   /* 有原卷仍要求补弱练习成功；缺变式时如实报错，不再假装完成 */
        const runMeta = { subject: analysisSubject, examName, docx: docxName, xlsx: xlsxName, variantDoc: subjectVariantDoc, at: nowIso() };
        try { writeFileSync(join(dir, 'analysis-meta.json'), JSON.stringify(runMeta, null, 2), 'utf8'); } catch { /* 忽略 */ }
        a = saveRec(data, cls, examName, dir, dirName, allF, steps, allOk ? 'done' : 'failed', { subject: analysisSubject, docx: docxName, xlsx: xlsxName, variantDoc: subjectVariantDoc });
        try { a.answerCount = sheetCount; } catch { /* 忽略 */ }
        /* 结束即自动同步：整体学情（最新分析）、班级名单、错题库、诊断趋势——页面无需刷新即可看到 */
        let synced = { ok: false };
        try {
          mark('sync', '同步整体学情 / 名单 / 错题库', 'doing', '');
          synced = syncAnalysisDeliverables(root(), a, cls);
          const syncMsg = synced.ok
            ? ('已自动同步：整体学情/个人学情、班级名单 ' + synced.students + ' 人、错题库 ' + synced.bank + ' 题')
            : ('同步提示：' + (synced.reason || '部分未同步'));
          mark('sync', '同步整体学情 / 名单 / 错题库', 'done', syncMsg);
          a.steps = steps;
          a.syncedAt = a.createdAt;
          a.at = a.at || a.createdAt;
          a.name = a.name || ((cls ? cls.name + ' · ' : '') + (examName || '成绩分析'));
        } catch { /* 忽略 */ }
        try {
          /* 以磁盘最新数据为准再合并一次记录（保留同步写入的名单/错题库/同步标记），避免长任务期间其它写入被覆盖 */
          const fresh = readData(root()).data;
          fresh.analyses = (fresh.analyses || []).filter((x) => x.id !== a.id && !(x.classId === a.classId && x.examName === a.examName && wbNormSubject(x.subject || '数学', '数学') === wbNormSubject(a.subject || '数学', '数学')));
          fresh.analyses.push(a);
          delete fresh.analysisRunning;
          save(fresh);
        } catch { /* 忽略 */ }
        const failDetail = ((steps.find((x) => x.status === 'fail') || {}).detail || '');
        json(res, 200, { ok: allOk, reportOk: okRep, practiceOk: weakOk || practiceOptional, waiting: false, variantsReady, analysis: a, steps, reason: allOk ? '' : (failDetail || (okRep ? '部分步骤未完成' : '报告未生成')), elapsed: Math.round((Date.now() - t0) / 1000) });
      } catch (e) {
        const msg = String((e && e.message) || e);
        try { appendFileSync(join(root(), 'teaching', 'my-workbench', 'analysis', 'job-errors.log'), nowIso() + ' rebuild-run: ' + String((e && e.stack) || e) + '\n'); } catch { /* 忽略 */ }
        try { const fr0 = readData(root()).data; delete fr0.analysisRunning; save(fr0); } catch { /* 忽略 */ }
        json(res, 200, { ok: false, reportOk: false, practiceOk: false, reason: '服务端出错：' + msg.slice(0, 160), steps });
      }
    }

    /* 一键分析：分步流水线（前端能看到每一步） */
    add('/my-workbench/api/analysis/run', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const cls = data.classes.find((c) => c.id === b.classId) || null;
      const exam = data.exams.find((e) => e.id === b.examId) || null;
      const job = {
        id: newId('j_'),
        classId: cls ? cls.id : '',
        examId: exam ? exam.id : '',
        scope: String(b.scope || '') === 'grade' ? 'grade' : 'class',
        wantBank: b.wantBank !== false,
        status: 'running',
        startedAt: nowIso(),
        finishedAt: '',
        reportFiles: (Array.isArray(b.reportFiles) ? b.reportFiles : []).map((f) => ({ path: String(f.path || ''), name: String(f.name || '') })),
        steps: [
          { key: 'login', label: '登录七天网络', status: 'wait', detail: '' },
          { key: 'scores', label: '拉取学生成绩', status: 'wait', detail: '' },
          { key: 'materials', label: '下载试卷 / 答题卡', status: 'wait', detail: '' },
          { key: 'stats', label: '统计分数段与名次', status: 'wait', detail: '' },
          { key: 'summary', label: '生成班级考试简介', status: 'wait', detail: '' },
          { key: 'prepare', label: '取数据（上传报告 / 七天网络）', status: 'wait', detail: '' },
          { key: 'diagnose', label: '逐人逐题诊断', status: 'wait', detail: '' },
          { key: 'report', label: '生成 Word / Excel 诊断', status: 'wait', detail: '' },
        ],
      };
      /* 新一次分析开始前，清掉这个班旧的分析记录 + 旧目录（只删 analysis 下的，别的地方不碰） */
      const anaBase = join(root(), 'teaching', 'my-workbench', 'analysis');
      const inAna = (p0) => {
        try { return wbIsInside(anaBase, p0); } catch { return false; }
      };
      const oldOnes = (data.analyses || []).filter((a) => a.classId === job.classId);
      for (const a of oldOnes) {
        try { if (a.dir && inAna(a.dir) && existsSync(a.dir)) rmSync(a.dir, { recursive: true, force: true }); } catch { /* 忽略 */ }
      }
      if (data.analysisJob && data.analysisJob.id && data.analysisJob.id !== job.id) {
        const oldWork = join(anaBase, 'skill-' + data.analysisJob.id);
        try { if (existsSync(oldWork)) rmSync(oldWork, { recursive: true, force: true }); } catch { /* 忽略 */ }
      }
      data.analyses = (data.analyses || []).filter((a) => a.classId !== job.classId);
      try {
        data.analysisJob = job;
        save(data);
        json(res, 200, { ok: true, job });
        runAnalysisJob(job.id);
      } catch (e) {
        json(res, 200, { ok: false, reason: '启动分析失败：' + String((e && e.message) || e).slice(0, 120) });
      }
    });

    /* 七天网络 */
    add('/my-workbench/api/qitian/login', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const account = String(b.account || '').trim();
      let password = String(b.password || '');
      if (!password) {
        const { data: d0 } = readData(root());
        const q = d0.settings.qitian || {};
        if (q.account === account && q.password) password = q.password;
      }
      if (!account || !password) { json(res, 400, { ok: false, reason: '账号和密码都要填' }); return; }
      const r = await loginQitian({ account, password, role: String(b.role || 'teacher') });
      if (r.ok) {
        const { data } = readData(root());
        const oldQ = data.settings.qitian || {};
        const keep = b.remember !== false ? password : '';
        /* 教师 App 接口才带任教学科（fx/User/Info 没有）；失败不阻断网页登录。 */
        let tp = null;
        try { tp = await fetchQitianTeacherProfile({ account, password }); } catch { tp = null; }
        const sameAcc = oldQ.account === account;
        const tOk = !!(tp && tp.ok);
        data.settings.qitian = {
          account,
          password: keep,
          role: String(b.role || 'teacher'),
          lastLoginAt: nowIso(),
          teachingSubject: tOk ? wbNormSubject(tp.subject || '', '') : (sameAcc ? (oldQ.teachingSubject || '') : ''),
          teachingGrade: tOk ? String(tp.gradeName || '') : (sameAcc ? (oldQ.teachingGrade || '') : ''),
          teachingTextbook: tOk ? String(tp.textbookName || '') : (sameAcc ? (oldQ.teachingTextbook || '') : ''),
          teachingSchool: tOk ? String(tp.schoolName || '') : (sameAcc ? (oldQ.teachingSchool || '') : ''),
          teachingAt: tOk ? nowIso() : (sameAcc ? (oldQ.teachingAt || '') : ''),
        };
        save(data);
        if (tOk) { r.teachingSubject = data.settings.qitian.teachingSubject; r.teachingGrade = data.settings.qitian.teachingGrade; r.teachingTextbook = data.settings.qitian.teachingTextbook; }
      }
      json(res, 200, r);
    });

    add('/my-workbench/api/qitian/status', ['GET'], async (req, res) => {
      const { data } = readData(root());
      const q = data.settings.qitian || {};
      json(res, 200, {
        ok: true,
        loggedIn: qitianState().loggedIn,
        account: q.account || '',
        hasPassword: !!q.password,
        role: q.role || 'teacher',
        lastLoginAt: q.lastLoginAt || '',
        teachingSubject: wbNormSubject(q.teachingSubject || '', ''),
        teachingGrade: String(q.teachingGrade || ''),
        teachingTextbook: String(q.teachingTextbook || ''),
        teachingSchool: String(q.teachingSchool || ''),
      });
    });

    add('/my-workbench/api/qitian/exams', ['GET'], async (req, res) => {
      if (!qitianState().loggedIn) {
        const { data } = readData(root());
        const q = data.settings.qitian || {};
        if (q.account && q.password) await loginQitian({ account: q.account, password: q.password });
      }
      const r = await listQitianExams();
      /* 若旧版本只存了网页登录，补取一次教师 App 资料（任教学科/年级/教材），供默认分析学科。 */
      try {
        const { data: dq } = readData(root());
        const qq = dq.settings.qitian || {};
        let teachS = wbNormSubject(qq.teachingSubject || '', '');
        if (qq.account && qq.password && (!teachS || !qq.teachingAt)) {
          const tp = await fetchQitianTeacherProfile({ account: qq.account, password: qq.password });
          if (tp && tp.ok) {
            dq.settings.qitian.teachingSubject = wbNormSubject(tp.subject || '', '');
            dq.settings.qitian.teachingGrade = String(tp.gradeName || '');
            dq.settings.qitian.teachingTextbook = String(tp.textbookName || '');
            dq.settings.qitian.teachingSchool = String(tp.schoolName || '');
            dq.settings.qitian.teachingAt = nowIso();
            save(dq); teachS = dq.settings.qitian.teachingSubject;
          }
        }
        if (r && r.ok) { r.teachingSubject = teachS; r.teachingGrade = String((dq.settings.qitian || {}).teachingGrade || ''); }
      } catch { /* 取不到不影响考试列表 */ }
      json(res, 200, r);
    });

    /* 选了一场考试 → 直接从七天网络拉成绩，匹配到本班后入库 */
    add('/my-workbench/api/qitian/importScores', ['POST'], async (req, res) => {
      const b = await readJson(req);
      const { data } = readData(root());
      const cls = data.classes.find((c) => c.id === b.classId) || data.classes.find((c) => c.name === b.className);
      const km = wbNormSubject(b.km || (data.settings.profile || {}).subject || '数学', '数学');
      /* 没登录但记住了密码 → 自动登录 */
      if (!qitianState().loggedIn) {
        const q = data.settings.qitian || {};
        if (q.account && q.password) {
          const lg = await loginQitian({ account: q.account, password: q.password });
          if (!lg.ok) {
            json(res, 200, { ok: false, code: lg.code || 'LOGIN', reason: '自动登录失败：' + (lg.reason || '') });
            return;
          }
        }
      }
      let fetched;
      try {
        fetched = await fetchQitianScores({ examGuid: String(b.examGuid || ''), km });
      } catch (e) {
        json(res, 200, { ok: false, code: (e && e.code) || 'ERROR', reason: String((e && e.message) || e) });
        return;
      }
      const plat = String(b.platformClassName || '').trim();
      let matched = fetched.rows;
      if (plat) matched = fetched.rows.filter((r) => String(r.className) === plat);
      else if (cls) matched = fetched.rows.filter((r) => sameClass(r.className, cls.name));
      if (!matched.length) {
        json(res, 200, {
          ok: false,
          code: 'NO_CLASS_MATCH',
          reason: '没有匹配到班级「' + (cls ? cls.name : '') + '」的成绩。平台上的班级名：' + fetched.classNameSet.join('、'),
          classes: fetched.classNameSet,
        });
        return;
      }
      const students = matched.map((r) => ({ name: r.studentName, score: r.score, no: r.studentCode }));
      const exam = {
        id: newId('e_'),
        classId: cls ? cls.id : '',
        className: cls ? cls.name : '',
        name: String(b.examName || '七天网络考试'),
        date: todayStr(b.date),
        subject: km,
        full: Number(b.full) || 150,
        source: 'qitian',
        examGuid: String(b.examGuid || ''),
        students,
        createdAt: nowIso(),
      };
      const dup = data.exams.findIndex((x) => x.classId === exam.classId && x.name === exam.name);
      if (dup >= 0) data.exams[dup] = exam; else data.exams.push(exam);
      save(data);
      json(res, 200, { ok: true, imported: students.length, exam: { ...exam, stats: examStats(exam) }, classes: fetched.classNameSet });
    });

    /* 选了一场考试 → 开新会话，让 AI 用七天网络技能把成绩拉回来 */
    /* 旧版「让 AI 开新会话去导成绩」已停用：不再在用户会话列表里新建对话，也不向用户追问。
       成绩导入统一走当前账号直接读取（compare/sync、qitian/importScores、qitian-sheets）。 */
    add('/my-workbench/api/qitian/import', ['POST'], async (req, res) => {
      json(res, 200, { ok: false, reason: '此导入方式已停用（不再新开对话询问）。请点「同步成绩」或「选择考试」导入，系统会在后台直接读取该七天账号的学科成绩。' });
    });

    try { ctx.effect?.(() => disposers, 'my-workbench: routes'); } catch { /* 忽略 */ }
    done.routes = disposers.length;
  };

  /* ---------- 分析任务执行器 ---------- */
  const patchJob = (jobId, fn) => {
    try {
      const r0 = workspaceRoot(ctx);
      const { data } = readData(r0);
      const job = data.analysisJob;
      if (!job || job.id !== jobId) return null;
      fn(job, data);
      writeData(r0, data);
      return { job, data };
    } catch (e) {
      try { console.warn('[my-workbench] patchJob 失败：' + String((e && e.message) || e)); } catch { /* 忽略 */ }
      return null;
    }
  };

  async function runAnalysisJob(jobId) {
    const r0 = workspaceRoot(ctx);
    const mark = (key, status, detail) => patchJob(jobId, (job) => {
      const s = job.steps.find((x) => x.key === key);
      if (s) { s.status = status; if (detail != null) s.detail = detail; }
    });
    try {
      const { data } = readData(r0);
      const job = data.analysisJob;

      /* 1. 登录 */
      mark('login', 'doing', '');
      let loggedIn = qitianState().loggedIn;
      if (!loggedIn) {
        const q = data.settings.qitian || {};
        if (q.account && q.password) {
          const lg = await loginQitian({ account: q.account, password: q.password });
          loggedIn = !!lg.ok;
          mark('login', lg.ok ? 'done' : 'fail', lg.ok ? '已自动登录 ' + q.account : (lg.reason || '登录失败'));
        } else {
          mark('login', 'skip', '没保存账号密码，可先到「成绩单 → 从七天网络导入」登录一次');
        }
      } else mark('login', 'done', '已登录');

      /* 2. 成绩 */
      mark('scores', 'doing', '');
      patchJob(jobId, (j, d) => {
        const ex = d.exams.find((e) => e.id === job.examId);
        if (!ex) return;
        if (ex.students && ex.students.length) {
          const st = analyzeExam(d.classes.find((c) => c.id === job.classId), ex);
          const s = j.steps.find((x) => x.key === 'scores');
          if (s) { s.status = 'done'; s.detail = '已有 ' + ex.students.length + ' 人成绩'; }
        }
      });
      let cur = readData(r0).data;
      let exam = cur.exams.find((e) => e.id === job.examId);
      if (exam && (!exam.students || !exam.students.length) && loggedIn && exam.examGuid) {
        try {
          const f = await fetchQitianScores({ examGuid: exam.examGuid, km: exam.subject || '数学' });
          const cls = cur.classes.find((c) => c.id === job.classId);
          const rows = cls ? f.rows.filter((r) => sameClass(r.className, cls.name)) : f.rows;
          if (rows.length) {
            patchJob(jobId, (j, d) => {
              const ex = d.exams.find((e) => e.id === job.examId);
              ex.students = rows.map((r) => ({ name: r.studentName, score: r.score, no: r.studentCode }));
              const s = j.steps.find((x) => x.key === 'scores');
              if (s) { s.status = 'done'; s.detail = '拉取 ' + rows.length + ' 人'; }
            });
          } else {
            mark('scores', 'fail', '平台上没匹配到这个班的成绩');
          }
        } catch (e) {
          mark('scores', 'fail', String((e && e.message) || e));
        }
      } else if (!exam || !exam.students || !exam.students.length) {
        mark('scores', 'skip', '这场考试没有成绩，也没有可用的平台考试号');
      }

      /* 3. 材料：教师端没有「整卷下载」权限，改走「查看答卷」逐人取图 */
      mark('materials', 'doing', '正在从七天网络取答题卡（教师端逐人）…');
      try {
        const qm = (readData(r0).data.settings.qitian || {});
        if (qm.account && qm.password) {
          if (!qitianState().loggedIn) await loginQitian({ account: qm.account, password: qm.password });
          const list = await listQitianExams();
          const want = String((exam && exam.name) || '');
          /* 按名字相似度挑平台考试；「折合后」那种是合成成绩，没有扫描图，要排在后面 */
          const score = (e) => {
            const n = String(e.examName || '');
            let sc = 0;
            if (n === want) sc += 100;
            if (want && n.indexOf(want) >= 0) sc += 60;
            if (want && want.length >= 12 && n.indexOf(want.slice(0, 12)) >= 0) sc += 30;
            if (/折合/.test(n)) sc -= 50;
            return sc;
          };
          const targets = (list && list.ok ? list.exams : []).filter((e) => score(e) > 0)
            .sort((a, b) => score(b) - score(a)).slice(0, 2);
          let got = 0;
          let total = 0;
          const dirS = join(r0, 'teaching', 'my-workbench', 'analysis', 'skill-' + jobId, 'sheets');
          mkdirSync(dirS, { recursive: true });
          const clsName = (function () {
            const c0 = (readData(r0).data.classes || []).find((x) => x.id === job.classId);
            return c0 ? c0.name : '';
          })();
          for (const target of targets) {
            /* 直接按平台成绩表拿「姓名 + 考号」，不依赖本地 students 是否带考号 */
            let rows = [];
            try {
              const f = await fetchQitianScores({ examGuid: target.examGuid, km: (exam && exam.subject) || '数学' });
              rows = ((f && f.ok ? f.rows : []) || []).filter((r) => !clsName || sameClass(r.className, clsName));
            } catch { rows = []; }
            if (!rows.length) continue;
            total = rows.length;
            for (const r of rows) {
              try {
                const urls = await fetchPaperImages({ examGuid: target.examGuid, km: (exam && exam.subject) || '数学', studentCode: r.studentCode });
                if (!urls || !urls.length) continue;
                const buf = Buffer.from(await (await fetch(urls[0])).arrayBuffer());
                writeFileSync(join(dirS, String(r.studentName || r.studentCode) + '.jpg'), buf);
                got += 1;
                if (got % 5 === 0) mark('materials', 'doing', '答题卡 ' + got + '/' + total + ' 人…');
              } catch { /* 单人失败跳过 */ }
            }
            if (got) break;
          }
          mark('materials', got ? 'done' : 'skip',
            got ? ('已取到 ' + got + '/' + (total || got) + ' 人答题卡')
              : '平台没给到答卷图：可能这场还没扫描，或需要学校管理员账号（ks.7net.cc）才有整卷');
        } else {
          mark('materials', 'skip', '没保存七天网络账号，跳过答题卡；可手动上传试卷/答案/答题卡');
        }
      } catch (e) {
        mark('materials', 'skip', '取答题卡失败：' + String((e && e.message) || e).slice(0, 80));
      }

      /* 4. 统计 */
      mark('stats', 'doing', '');
      cur = readData(r0).data;
      exam = cur.exams.find((e) => e.id === job.examId);
      const clsNow = cur.classes.find((c) => c.id === job.classId);
      if (!exam || !exam.students || !exam.students.length) {
        mark('stats', 'fail', '没有学生成绩，算不了');
        mark('summary', 'skip', '');
        patchJob(jobId, (j) => { j.status = 'failed'; j.finishedAt = nowIso(); });
        return;
      }
      const a = analyzeExam(clsNow, exam);
      mark('stats', 'done', '均分 ' + a.avg + '｜' + a.personal.length + ' 人');

      /* 5. 简介 */
      mark('summary', 'doing', '');
      patchJob(jobId, (j, d) => {
        const ex = d.exams.find((e) => e.id === job.examId);
        if (ex) { ex.summary = a.summary; ex.analysisAt = nowIso(); }
        const s = j.steps.find((x) => x.key === 'summary');
        if (s) { s.status = 'done'; s.detail = '已生成'; }
      });

      /* 6-8. 技能包：清洗 → 诊断 → 出 Word/Excel */
      const jobNow = readData(r0).data.analysisJob || {};
      const clsJob = (readData(r0).data.classes || []).find((c) => c.id === jobNow.classId) || null;
      let reportFiles = (jobNow.reportFiles || []).filter((f) => f.path && existsSync(f.path));
      /* 兜底：前端没把文件传过来，但 uploads 里已经有解压好的报告，就自动捡起来用 */
      if (!reportFiles.length) {
        try {
          const upDir = join(r0, 'teaching', 'my-workbench', 'uploads');
          const days = readdirSync(upDir).sort().slice(-2);
          const found = [];
          const walk = (d0, depth) => {
            if (depth > 8) return;
            let ns = [];
            try { ns = readdirSync(d0); } catch { return; }
            for (const n of ns) {
              const full = join(d0, n);
              let st = null;
              try { st = statSync(full); } catch { continue; }
              if (st && st.isDirectory()) walk(full, depth + 1);
              else if (/\.(xlsx|xls|pdf|csv)$/i.test(n)) found.push(full);
            }
          };
          const exName = String((jobNow.examName) || (exam && exam.name) || '');
          const digits = (exName.match(/\d{8}/) || [])[0]
            || (exName.match(/20\d{2}\D{1,2}\D{1,2}/) || [''])[0].replace(/\D/g, '');
          const repDirs = [];
          for (const day of days) {
            let list = [];
            try { list = readdirSync(join(upDir, day)); } catch { continue; }
            for (const n of list) if (n.startsWith('report-')) repDirs.push(join(upDir, day, n));
          }
          const pickedDirs = digits ? repDirs.filter((d0) => basename(d0).indexOf(digits) >= 0) : [];
          const useDirs = (pickedDirs.length ? pickedDirs : repDirs).slice().sort((x, y) => {
            try { return statSync(y).mtimeMs - statSync(x).mtimeMs; } catch { return 0; }
          }).slice(0, 1);
          for (const d0 of useDirs) walk(d0, 0);
          reportFiles = found.slice(0, 3000).map((f) => ({ path: f, name: basename(f) }));
        } catch { /* 忽略 */ }
      }
      const work = join(r0, 'teaching', 'my-workbench', 'analysis', 'skill-' + jobId);
      mkdirSync(join(work, 'raw'), { recursive: true });
      const dataDir = join(work, 'data');
      const scoresList = [];

      /* 6. 取数据：优先用上传的原始分报告；没有就自己去七天网络取 */
      mark('prepare', 'doing', '');
      let copied = 0;
      for (const f of reportFiles) {
        try { copyFileSync(f.path, join(work, 'raw', basename(f.path))); copied++; } catch { /* 单个失败忽略 */ }
      }
      if (copied) {
        const rp = runPy([join(SKILL_SCRIPTS, 'prepare_grades.py'), '--src', join(work, 'raw'), '--subject', (exam && exam.subject) || '数学', '--out', dataDir], work);
        if (rp.ok && existsSync(dataDir)) {
          for (const n of readdirSync(dataDir)) if (/^scores-.*\.json$/.test(n)) scoresList.push(join(dataDir, n));
        }
        mark('prepare', scoresList.length ? 'done' : 'fail', scoresList.length ? ('已解析 ' + copied + ' 份报告') : String(rp.out || '').slice(0, 180));
      } else {
        const q = (readData(r0).data.settings.qitian || {});
        if (q.account && q.password) {
          const tk = classToken(clsJob && clsJob.name);
          const gradeName = tk.grade === '8' ? '八年级' : tk.grade === '7' ? '七年级' : '九年级';
          const nm = String((exam && exam.name) || '');
          let keyword = '期中';
          for (const k of ['期中', '期末', '月考', '模拟', '联考']) if (nm.includes(k)) { keyword = k; break; }
          mark('prepare', 'doing', '正在从七天网络取「' + gradeName + keyword + '」的数据…');
          const rf = runPy([join(SKILL_SCRIPTS, 'fetch_qitian_items.py'),
            '--grade', gradeName, '--subject', (exam && exam.subject) || '数学',
            '--exam-name', keyword, '--no-converted', '--out', dataDir], work, { QITIAN_PHONE: q.account, QITIAN_PWD: q.password });
          if (rf.ok && existsSync(dataDir)) {
            for (const n of readdirSync(dataDir)) if (/^scores-.*\.json$/.test(n)) scoresList.push(join(dataDir, n));
          }
          const rfOut = String(rf.out || '');
          if (!scoresList.length && /No module named 'requests'/.test(rfOut)) {
            mark('prepare', 'skip', '本机 Python 缺 requests 库，七天网络自动取数不可用；请把「原始分报告」压缩包拖进来（这一步就能解析）。');
          } else {
            mark('prepare', scoresList.length ? 'done' : 'fail',
              scoresList.length ? ('已从七天网络取到 ' + gradeName + ' 数据') : rfOut.slice(-180));
          }
        } else {
          mark('prepare', 'skip', '没保存七天网络账号，也没有上传原始分报告');
        }
      }

      if (scoresList.length) {
        /* 7. 诊断：只留「当前班级」，绝不把整年级算进来 */
        let scoresUse = scoresList[0];
        try {
          const raw = JSON.parse(readFileSync(scoresUse, 'utf8'));
          const keep = (raw.students || []).filter((s) => sameClass(s.class, (clsJob && clsJob.name) || ''));
          if (keep.length && keep.length < (raw.students || []).length) {
            const ck = keep[0].class;
            const stats = (raw.item_stats || {})[ck] || (raw.item_stats || {})['全校'] || {};
            raw.students = keep;
            raw.item_stats = { 全校: stats };
            raw.exam = Object.assign({}, raw.exam || {}, { name: ((raw.exam && raw.exam.name) || '') + ' · ' + ck });
            const fp = join(work, 'data', 'scores-class.json');
            writeFileSync(fp, JSON.stringify(raw), 'utf8');
            scoresUse = fp;
          }
        } catch { /* 过滤失败就用原文件 */ }
        mark('diagnose', 'doing', '');
        const diag = runPy([join(SKILL_SCRIPTS, 'diagnose.py'), '--scores', scoresUse, '--out', join(work, 'diagnosis.json')], work);
        mark('diagnose', diag.ok ? 'done' : 'fail', diag.ok ? '诊断完成' : String(diag.out || '').slice(0, 180));

        if (diag.ok && (readData(r0).data.analysisJob || {}).wantBank !== false) {
          try {
            const dj = JSON.parse(readFileSync(join(work, 'diagnosis.json'), 'utf8'));
            const diagNames = (dj.students || []).map((s) => String(s.name || s.student || '').trim()).filter(Boolean);
            if (diagNames.length) {
              patchJob(jobId, (j, d) => {
                const cc = d.classes.find((c) => c.id === j.classId);
                if (!cc) return;
                const have = new Set(cc.students.map((x) => String(x).trim()));
                for (const n of diagNames) have.add(n);
                cc.students = Array.from(have);
              });
            }
            const lowItems = (dj.items || []).filter((it) => Number(it.rate) <= 0.7 && Number(it.rate) >= 0);
            if (lowItems.length) {
              patchJob(jobId, (j, d) => {
                const ex = d.exams.find((e) => e.id === j.examId);
                const cc = d.classes.find((c) => c.id === j.classId);
                const keep = (d.errorBank || []).filter((b) => !(b.classId === (cc ? cc.id : '') && b.examName === (ex ? ex.name : '')));
                const jobScope = (j.scope === 'grade') ? 'grade' : 'class';
                for (const it of lowItems) {
                  keep.push({
                    id: newId('b_'), scope: jobScope, classId: cc ? cc.id : '', examId: ex ? ex.id : '', examName: ex ? ex.name : '',
                    no: String(it.no || ''), type: String(it.type || ''), topic: String(it.topic || ''),
                    score: Number(it.full) || 0, rate: Number(it.rate) || 0, avg: Number(it.avg) || 0,
                    zeroCount: Number(it.zero) || 0, file: '', createdAt: nowIso(),
                  });
                }
                d.errorBank = keep;
              });
            }
          } catch { /* 忽略 */ }
        }

        /* 8. 出 Word / Excel */
        mark('report', 'doing', '');
        try {
        if (diag.ok) {
          const outXlsx = join(work, '数学成绩诊断数据.xlsx');
          const outDocx = join(work, '数学成绩诊断报告.docx');
          const rr2 = runPy([join(SKILL_SCRIPTS, 'build_report.py'), '--diag', join(work, 'diagnosis.json'),
            '--out-docx', outDocx, '--out-xlsx', outXlsx], work);
          if (rr2.ok && existsSync(outXlsx)) {
            const table = readDiagnosisTable(outXlsx, work);
            let practice = null;
            try {
              const genPy = join(work, 'gen_practice.py');
              writeFileSync(genPy, GEN_PRACTICE_PY, 'utf8');
              const gp = runPy([genPy, join(work, 'diagnosis.json'), join(work, 'practice', 'individual')], work);
              const mf = join(work, 'practice', 'individual', 'manifest.json');
              if (gp.ok && existsSync(mf)) practice = { dir: join(work, 'practice', 'individual'), manifest: JSON.parse(readFileSync(mf, 'utf8')) };
            } catch { /* 练习失败不影响报告 */ }
            patchJob(jobId, (j, d) => {
              const ex = d.exams.find((e) => e.id === j.examId);
              if (ex) {
                let runCount = 0, runAvg = 0, runPass = 0;
                try {
                  const rr0 = (table && table.rows) || [];
                  const hi = rr0[0] ? rr0[0].findIndex((h) => String(h).indexOf('总分') >= 0) : -1;
                  const vals = hi >= 0 ? rr0.slice(1).map((r) => Number(String(r[hi]).replace(/[^\d.-]/g, ''))).filter((n) => Number.isFinite(n)) : [];
                  runCount = vals.length;
                  if (runCount) {
                    runAvg = Math.round((vals.reduce((a, b) => a + b, 0) / runCount) * 10) / 10;
                    runPass = Math.round((vals.filter((v) => v >= 90).length / runCount) * 1000) / 10;
                  }
                } catch { /* 忽略 */ }
                const runRec = {
                  at: nowIso(), dir: work, docx: existsSync(outDocx) ? outDocx : '', xlsx: outXlsx,
                  table, practice,
                  count: runCount, avg: runAvg, passRate: runPass,
                  practiceList: (table && table.extra && table.extra.practiceList) ? table.extra.practiceList : null,
                };
                ex.skillRuns = (ex.skillRuns || []).concat([runRec]).slice(-12);
                ex.skill = {
                  dir: work, docx: existsSync(outDocx) ? outDocx : '', xlsx: outXlsx, at: nowIso(), table, practice,
                  practiceList: (table && table.extra && table.extra.practiceList) ? table.extra.practiceList : null,
                };
              }
              const s = j.steps.find((x) => x.key === 'report');
              if (s) { s.status = 'done'; s.detail = 'Word + Excel 已生成'; }
            });
          } else {
            mark('report', 'fail', String(rr2.out || '').slice(0, 180));
          }
        } else {
          mark('report', 'skip', '诊断没成功，跳过出报告');
        }
        } catch (eR) {
          mark('report', 'fail', '出报告出错：' + String((eR && eR.message) || eR).slice(0, 140));
        }
      } else {
        mark('diagnose', 'skip', '没有可诊断的数据');
        mark('report', 'skip', '');
      }
      patchJob(jobId, (j) => { j.status = 'done'; j.finishedAt = nowIso(); });

    } catch (e) {
      try {
        const lg = join(r0, 'teaching', 'my-workbench', 'analysis', 'job-errors.log');
        writeFileSync(lg, '[' + nowIso() + '] ' + String((e && e.stack) || e) + String.fromCharCode(10), { flag: 'a', encoding: 'utf8' });
      } catch { /* 忽略 */ }
      patchJob(jobId, (j) => {
        j.status = 'failed';
        j.finishedAt = nowIso();
        j.error = String((e && e.message) || e || '未知错误').slice(0, 200);
        const st = j.steps.find((x) => x.status === 'doing');
        if (st) { st.status = 'fail'; st.detail = j.error.slice(0, 120); }
      });
    }
  }

  /* ---------- 课前提醒 ---------- */
  const sentToday = new Map();   /* key: date|courseId */
  
  function wbAlarmWavBuffer() {
    const sr = 44100; const secs = 1.8; const n = Math.round(sr * secs);
    const buf = Buffer.alloc(44 + n * 2);
    buf.write('RIFF', 0, 'ascii'); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8, 'ascii'); buf.write('fmt ', 12, 'ascii');
    buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
    buf.write('data', 36, 'ascii'); buf.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i += 1) {
      const t = i / sr; let v = 0;
      for (let c = 0; c < 3; c += 1) {
        const t0 = c * 0.6;
        for (const [off, dur, fr] of [[0, 0.22, 880], [0.3, 0.22, 1175]]) {
          const a = t0 + off; if (t >= a && t < a + dur) { const env = Math.min(1, (t - a) / 0.006, (a + dur - t) / 0.006); v += Math.sin(2 * Math.PI * fr * t) * 0.58 * Math.max(0, env); }
        }
      }
      buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), 44 + i * 2);
    }
    return buf;
  }
  function wbVoiceSayScriptText() {
    return [
      'param([Parameter(Mandatory=$true)][string]$VoiceFile)',
      "$ErrorActionPreference='SilentlyContinue'",
      '$v = Get-Content -Raw -Encoding UTF8 -LiteralPath $VoiceFile | ConvertFrom-Json',
      '$text = [string]$v.voiceText; if (-not $text) { $text = [string]$v.text }',
      'if (-not $text) { exit 0 }',
      "$mp3 = Join-Path $env:TEMP ('hds-voice-' + [guid]::NewGuid().ToString('N') + '.mp3')",
      '$ok = $false',
      'try {',
      '  $psi = New-Object System.Diagnostics.ProcessStartInfo',
      '  $psi.FileName = [string]$v.python',
      "  $psi.Arguments = '\"{0}\" \"{1}\" \"{2}\"' -f (Join-Path $PSScriptRoot 'voice-tts.py'), $VoiceFile, $mp3",
      '  $psi.UseShellExecute = $false',
      '  $psi.CreateNoWindow = $true',
      '  $psi.EnvironmentVariables["PYTHONPATH"] = [string]$v.pythonPath',
      '  $p = [System.Diagnostics.Process]::Start($psi)',
      '  $p.WaitForExit(35000) | Out-Null',
      '  if ((Test-Path $mp3) -and ((Get-Item $mp3).Length -gt 2000)) { $ok = $true }',
      '} catch {}',
      'if ($ok) {',
      '  try {',
      '    Add-Type -AssemblyName PresentationCore',
      '    $mp = New-Object System.Windows.Media.MediaPlayer',
      '    $mp.Open([Uri]$mp3)',
      '    $mp.Play()',
      '    $secs = [Math]::Max(4, [Math]::Min(28, [int]($text.Length * 0.23 + 2)))',
      '    Start-Sleep -Seconds $secs',
      '    $mp.Stop(); $mp.Close()',
      '  } catch {}',
      '}',
      'if (-not $ok) {',
      '  try {',
      '    Add-Type -AssemblyName System.Speech',
      '    $s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
      '    $zh = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like "zh-CN*" } | Select-Object -First 1',
      '    if ($zh) { $s.SelectVoice($zh.VoiceInfo.Name) }',
      '    $s.Rate = 2; $s.Speak($text)',
      '  } catch {}',
      '}',
      'try { Remove-Item -LiteralPath $mp3 -Force } catch {}',
    ].join('\r\n');
  }
  function wbVoiceTtsPy() {
    return [
      'import sys, json, asyncio',
      'from pathlib import Path',
      'import edge_tts',
      'async def main():',
      '    v = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))',
      '    text = v.get("voiceText") or v.get("text") or ""',
      '    if not text: return',
      '    out = sys.argv[2]',
      '    for attempt in range(2):',
      '        try:',
      '            c = edge_tts.Communicate(text, "zh-CN-XiaoyiNeural", rate="+8%", pitch="+50Hz")',
      '            await c.save(out)',
      '            return',
      '        except Exception:',
      '            if attempt == 1: raise',
      '            await asyncio.sleep(0.8)',
      'asyncio.run(main())',
    ].join('\n');
  }
  function wbWriteVoiceSayScript(dir) {
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'voice-say.ps1'), '\uFEFF' + wbVoiceSayScriptText(), 'utf8');
      writeFileSync(join(dir, 'voice-tts.py'), wbVoiceTtsPy(), 'utf8');
      return join(dir, 'voice-say.ps1');
    } catch { return ''; }
  }
  function wbVoicePayload(voiceText) {
    let py = 'python';
    try { py = pythonCandidates().find((b) => existsSync(b)) || 'python'; } catch { /* 默认 python */ }
    const pys = [join(root(), 'pylibs'), process.env.PYTHONPATH].filter(Boolean).join(';');
    return { voiceText: String(voiceText || '').slice(0, 600), python: py, pythonPath: pys };
  }
  function wbVoiceClock(hh, mm) {
    const H = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
    const num = Number(hh); const m = Number(mm); if (!Number.isFinite(num) || !Number.isFinite(m)) return String(hh) + '点' + String(mm) + '分';
    const period = num < 6 ? '凌晨' : num < 8 ? '早上' : num < 12 ? '上午' : num === 12 ? '中午' : num < 18 ? '下午' : '晚上';
    const h12 = num % 12 === 0 ? 12 : num % 12;
    let minute = '';
    if (m === 0) minute = '整';
    else if (m < 10) minute = '零' + H[m] + '分';
    else if (m < 20) minute = '十' + (m > 10 ? H[m - 10] : '') + '分';
    else minute = H[Math.floor(m / 10)] + '十' + (m % 10 ? H[m % 10] : '') + '分';
    return period + H[h12] + '点' + minute;
  }
  function wbVoiceCount(n) { const a = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十']; return n >= 0 && n <= 10 ? a[n] : String(n); }
  function wbVoiceCourse(t, lead) {
    try {
      const m = /^(\d{1,2}):(\d{2})/.exec(String(t.start || '')); const startCn = m ? wbVoiceClock(m[1], m[2]) : String(t.start || '');
      const cls = String(t.className || '').replace(/（/g, '').replace(/）/g, '') || '你们班';
      const subj = String(t.subject || '').trim();
      const what = startCn + '，你有' + cls + (subj ? '的' + subj + '课' : '的课');
      if (Number(lead) === 0) return '叮咚！' + what + '，现在就要开始啦，快去上课吧！';
      return '叮咚！' + what + '，还有' + wbVoiceCount(Number(lead)) + '分钟，记得准备哦！';
    } catch { return ''; }
  }
  function wbVoiceMemo(data) {
    try {
      const items = pendingMemoTexts(data); if (!items.length) return '';
      const list = items.slice(0, 3).join('；') + (items.length > 3 ? '等' : '');
      return '另外，你今天还有' + wbVoiceCount(items.length) + '件待办事情没有做：' + list + '，记得完成哦！';
    } catch { return ''; }
  }
  async function sendReminder(text, title0, forceSystem, voiceText) {
    const title = String(title0 || '上课提醒');
    const { data } = readData(workspaceRoot(ctx));
    const r = (data.settings && data.settings.reminder) || {};
    const channel = forceSystem ? 'system' : r.channel;
    if (channel === 'serverchan' && r.token) {
      try {
        const res = await fetch('https://sctapi.ftqq.com/' + encodeURIComponent(r.token) + '.send', {
          method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ title, desp: text }).toString(),
        });
        const j = await res.json().catch(() => ({}));
        if (res.ok && (j.code === 0 || j.code === undefined)) return { ok: true, via: 'serverchan' };
        return { ok: false, via: 'serverchan', err: 'Server酱返回：' + JSON.stringify(j).slice(0, 160) };
      } catch (e) {
        return { ok: false, via: 'serverchan', err: '连不上 Server酱：' + String((e && e.message) || e) };
      }
    }
    if (channel === 'pushplus' && r.token) {
      try {
        const res = await fetch('https://www.pushplus.plus/send', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token: r.token, title, content: text, template: 'txt' }),
        });
        const j = await res.json().catch(() => ({}));
        if (res.ok && (j.code === 200 || j.code === undefined)) return { ok: true, via: 'pushplus' };
        return { ok: false, via: 'pushplus', err: 'PushPlus返回：' + JSON.stringify(j).slice(0, 160) };
      } catch (e) {
        return { ok: false, via: 'pushplus', err: '连不上 PushPlus：' + String((e && e.message) || e) };
      }
    }
    if (channel === 'email' && r.email && r.email.user && r.email.pass && r.email.to) {
      try {
        const py = [
          'import smtplib, ssl, sys',
          'from email.mime.text import MIMEText',
          'host, port, user, pwd, to, body, title = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4], sys.argv[5], sys.argv[6], sys.argv[7]',
          'msg = MIMEText(body, "plain", "utf-8")',
          'msg["Subject"] = title',
          'msg["From"] = user',
          'msg["To"] = to',
          'ctx = ssl.create_default_context()',
          'with smtplib.SMTP_SSL(host, port, context=ctx) as s:',
          '    s.login(user, pwd)',
          '    s.sendmail(user, [to], msg.as_string())',
          'print("ok")',
        ].join(String.fromCharCode(10));
        const dir0 = join(workspaceRoot(ctx), 'teaching', 'my-workbench', 'tmp');
        mkdirSync(dir0, { recursive: true });
        const f = join(dir0, 'mail.py');
        writeFileSync(f, py, 'utf8');
        const rp = runPy([f, r.email.host, String(r.email.port || 465), r.email.user, r.email.pass, r.email.to, text, title], dir0);
        if (rp.ok) return { ok: true, via: 'email' };
        return { ok: false, via: 'email', err: String(rp.out || '发信失败').slice(0, 200) };
      } catch (e) {
        return { ok: false, via: 'email', err: String((e && e.message) || e) };
      }
    }
    if (channel === 'webhook' && r.webhook) {
      const url = String(r.webhook);
      try {
        const body = /qyapi\.weixin\.qq\.com/.test(url)
          ? { msgtype: 'text', text: { content: text } }
          : /oapi\.dingtalk\.com/.test(url)
            ? { msgtype: 'text', text: { content: text } }
            : /open\.feishu\.cn/.test(url)
              ? { msg_type: 'text', content: { text } }
              : { text };
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        if (res.ok) return { ok: true, via: 'webhook' };
        return { ok: false, via: 'webhook', err: 'HTTP ' + res.status };
      } catch (e) {
        return { ok: false, via: 'webhook', err: String((e && e.message) || e) };
      }
    }
    /* 系统通知（本机，最私密）：写 ps1 文件执行，失败自动退回托盘气泡 */
    try {
      const safe = String(text).replace(/[<>&]/g, ' ');
      const safeTitle = String(title).replace(/[<>&'\r\n]/g, ' ').slice(0, 40);
        const sayText = String(voiceText || '').trim();
      const ps1 = [
        "$ErrorActionPreference='Stop'",
        'try {',
        '  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null',
        '  $xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
        "  $xml.LoadXml('<toast duration=\"long\"><visual><generic binding=\"template\" template=\"ToastGeneric\"><text>" + safeTitle + "</text><text>" + safe + "</text></generic></visual><audio src=\"ms-winsoundevent:Notification.Looping.Alarm\" loop=\"true\"/></toast>')",
        '  $t = [Windows.UI.Notifications.ToastNotification]::new($xml)',
        "  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('HDS教师工作台').Show($t)",
        "  try { (New-Object System.Media.SoundPlayer (Join-Path $PSScriptRoot 'alarm.wav')).PlaySync() } catch { try { [System.Media.SystemSounds]::Exclamation.Play(); [console]::Beep(880, 250) } catch {} }",
        "  if (Test-Path (Join-Path $PSScriptRoot 'voice-say.ps1')) { & (Join-Path $PSScriptRoot 'voice-say.ps1') (Join-Path $PSScriptRoot 'voice.json') }",
        '  exit 0',
        '} catch {',
        '  Add-Type -AssemblyName System.Windows.Forms',
        '  Add-Type -AssemblyName System.Drawing',
        '  $n = New-Object System.Windows.Forms.NotifyIcon',
        '  $n.Icon = [System.Drawing.SystemIcons]::Information',
        '  $n.Visible = $true',
        "  $n.ShowBalloonTip(8000, '" + safeTitle + "', '" + safe.replace(/'/g, "''") + "', [System.Windows.Forms.ToolTipIcon]::Info)",
        "  try { (New-Object System.Media.SoundPlayer (Join-Path $PSScriptRoot 'alarm.wav')).PlaySync() } catch { try { [System.Media.SystemSounds]::Exclamation.Play(); [console]::Beep(880, 250) } catch {} }",
        "  if (Test-Path (Join-Path $PSScriptRoot 'voice-say.ps1')) { & (Join-Path $PSScriptRoot 'voice-say.ps1') (Join-Path $PSScriptRoot 'voice.json') }",
        '  Start-Sleep -Seconds 8',
        '  $n.Visible = $false',
        '  exit 0',
        '}',
      ].join(String.fromCharCode(13, 10));
      const dir0 = join(workspaceRoot(ctx), 'teaching', 'my-workbench', 'tmp');
      mkdirSync(dir0, { recursive: true });
      try { writeFileSync(join(dir0, 'alarm.wav'), wbAlarmWavBuffer()); } catch { /* 声音失败仍发通知 */ }
      try { writeFileSync(join(dir0, 'voice.json'), JSON.stringify(wbVoicePayload(sayText)), 'utf8'); wbWriteVoiceSayScript(dir0); } catch { /* 语音失败仍发通知 */ }
      const f = join(dir0, 'toast.ps1');
      writeFileSync(f, String.fromCharCode(0xFEFF) + ps1, 'utf8');
      execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f], { stdio: 'ignore', timeout: 60000 });
      return { ok: true, via: 'system' };
    } catch (e) {
      return { ok: false, via: 'system', err: '系统通知被拦截（可改用邮件或 Server酱）' };
    }
  }

  const mins0 = (d) => d.getHours() * 60 + d.getMinutes();

  /* ---------- Windows 任务计划「电脑闹钟」：DSH 全关也能在课程提醒点弹系统通知/响铃 ---------- */
  function wbSyncCourseAlarms(root0) {
    if (/[\\/]test[\\/]_ws/i.test(String(root0)) && process.env.HDS_TEST_ALARMS !== '1') return { skipped: 'test', count: 0, tasks: [] };
    const dir = join(root0, 'teaching', 'my-workbench', 'updates', 'alarms');
    const stateFile = join(dir, 'tasks.json'); mkdirSync(dir, { recursive: true });
    let prev = [];
    try { prev = JSON.parse(readFileSync(stateFile, 'utf8')).tasks || []; } catch { /* none */ }
    for (const name of prev) { try { execFileSync('schtasks.exe', ['/Delete', '/TN', String(name), '/F'], { stdio: 'ignore', timeout: 8000 }); } catch { /* already gone */ } }
    let out = { at: nowIso(), tasks: [], errors: [], count: 0 };
    try {
      const data = readData(root0).data || {}; const r = (data.settings && data.settings.reminder) || {};
      let ct = null; try { ct = wbReadVaultJson(join(root0, 'teaching', 'course-table', 'data.json'), root0, 'course'); } catch { ct = null; }
      const cr = (ct && ct.reminder) || {};
      const enabled = ct && Array.isArray(ct.courses) && ct.courses.length ? !!(cr.desktop || cr.wechat) : !!r.enabled;
      if (!enabled || !ct) { writeFileSync(stateFile, JSON.stringify(out), 'utf8'); return out; }
      const ps = Array.isArray(ct.periods) ? ct.periods : []; const ccAll = actualClassCourses(ct, data);
      const groups = new Map();
      const memoVoice = r.memoEnabled ? wbVoiceMemo(data) : '';
      const memoLine = r.memoEnabled ? memoReminderLine(data) : '';
      for (const cc of ccAll) {
        if (cc.remind === false) continue;
        const p0 = ps.find((q) => q.id === cc.periodStartId) || {}; const p1 = ps.find((q) => q.id === cc.periodEndId) || p0;
        const sm = /^(\d{1,2}):(\d{2})$/.exec(String(p0.start || '')); if (!sm) continue;
        const startMin = Number(sm[1]) * 60 + Number(sm[2]);
        let lead = cc.remindMinutes != null ? Number(cc.remindMinutes) : Number(cr.defaultMinutes || r.advance || 10); if (!Number.isFinite(lead)) lead = 10;
        const am = startMin - Math.max(0, lead); if (am < 0 || am >= 1440) continue;
        const wd = Number(cc.weekday); if (!(wd >= 1 && wd <= 7)) continue;
        const hhmm = String(Math.floor(am / 60)).padStart(2, '0') + ':' + String(am % 60).padStart(2, '0');
        const key = wd + '|' + hhmm; if (!groups.has(key)) groups.set(key, { wd, hhmm, lines: [], voices: [] });
        groups.get(key).lines.push(String(p0.start || '') + (p1.end ? '–' + String(p1.end) : '') + ' ' + String(cc.className || '') + ' ' + String(cc.subject || '') + '，' + (lead === 0 ? '现在上课' : ('还有 ' + lead + ' 分钟')));
        const vline = wbVoiceCourse({ start: String(p0.start || ''), className: cc.className, subject: cc.subject }, lead); if (vline) groups.get(key).voices.push(vline);
      }
      if (!groups.size) { writeFileSync(stateFile, JSON.stringify(out), 'utf8'); return out; }
      const scriptPath = join(dir, 'alarm-toast.ps1');
      const psScript = [
        'param([Parameter(Mandatory=$true)][string]$PayloadFile)',
        "$ErrorActionPreference='SilentlyContinue'",
        "$p = Get-Content -Raw -Encoding UTF8 -LiteralPath $PayloadFile | ConvertFrom-Json",
        '$title = [string]$p.title; $text = [string]$p.text',
        'try { [System.Media.SystemSounds]::Exclamation.Play() } catch {}',
        'try {',
        '  Add-Type -AssemblyName System.Windows.Forms',
        '  Add-Type -AssemblyName System.Drawing',
        "  try { (New-Object System.Media.SoundPlayer (Join-Path $PSScriptRoot 'alarm.wav')).PlaySync() } catch {}",
'  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null',
        '  $xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
        '  $safe = [System.Security.SecurityElement]::Escape($text); $st = [System.Security.SecurityElement]::Escape($title)',
        "  $xml.LoadXml('<toast duration=\"long\"><visual><generic binding=\"template\" template=\"ToastGeneric\"><text>' + $st + '</text><text>' + $safe + '</text></generic></visual><audio src=\"ms-winsoundevent:Notification.Looping.Alarm\" loop=\"true\"/></toast>')",
        '  $t = [Windows.UI.Notifications.ToastNotification]::new($xml)',
        "  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('HDS教师工作台').Show($t)",
        "  try { (New-Object System.Media.SoundPlayer (Join-Path $PSScriptRoot 'alarm.wav')).PlaySync() } catch { try { [System.Media.SystemSounds]::Exclamation.Play(); [console]::Beep(880, 250) } catch {} }",
        "  try { & (Join-Path $PSScriptRoot 'voice-say.ps1') $PayloadFile } catch {}",
        '  exit 0',
        '} catch {',
        '  try {',
        '    Add-Type -AssemblyName System.Windows.Forms',
        '    [System.Windows.Forms.MessageBox]::Show($text, $title, [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Information, [System.Windows.Forms.MessageBoxDefaultButton]::Button1, [System.Windows.Forms.MessageBoxOptions]::DefaultDesktopOnly) | Out-Null',
        '  } catch {}',
        '}',
      ].join('\r\n');
      try { writeFileSync(join(dir, 'alarm.wav'), wbAlarmWavBuffer()); } catch { /* 声音失败不阻断 */ }
      writeFileSync(scriptPath, '\uFEFF' + psScript, 'utf8');
      try { wbWriteVoiceSayScript(dir); } catch { /* 语音脚本失败不阻断 */ }
      let i = 0;
      const DAY = ['', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
      for (const g of groups.values()) {
        i += 1; const name = 'HDSWorkbench-CourseAlarm-' + i;
        const payloadFile = join(dir, 'alarm-' + i + '.json');
        const msgText = g.lines.concat(memoLine ? [memoLine] : []).join('\n');
        const sayText = g.voices.concat(memoVoice ? [memoVoice] : []).join(' ');
        writeFileSync(payloadFile, JSON.stringify(Object.assign({ title: '课程提醒', text: msgText }, wbVoicePayload(sayText))), 'utf8');
        const tr = 'powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + scriptPath + '" "' + payloadFile + '"';
        try { execFileSync('schtasks.exe', ['/Create', '/TN', name, '/TR', tr, '/SC', 'WEEKLY', '/D', DAY[g.wd], '/ST', g.hhmm, '/F'], { stdio: 'ignore', timeout: 15000 }); out.tasks.push(name); out.count += 1; }
        catch (e) { out.errors.push(g.hhmm + ' ' + String((e && e.message) || e).slice(0, 100)); }
      }
    } catch (e) { out.errors.push(String((e && e.message) || e).slice(0, 120)); }
    try { writeFileSync(stateFile, JSON.stringify(out), 'utf8'); } catch { /* ignore */ }
    return out;
  }

  function startReminderLoop() {
    const reminderMarkSent = (root0, key) => {
      sentToday.set(key, true);
      try {
        const d1 = readData(root0); d1.data.settings.reminder = d1.data.settings.reminder || {};
        const sm = Object.assign({}, d1.data.settings.reminder.sent || {}); sm[key] = nowIso();
        const ks = Object.keys(sm).sort((a, b) => String(sm[a]).localeCompare(String(sm[b])));
        for (let i = 0; i < Math.max(0, ks.length - 300); i += 1) delete sm[ks[i]];
        d1.data.settings.reminder.sent = sm; writeData(root0, d1.data);
      } catch { /* 下一次 tick 仍用内存 sentToday 去重 */ }
    };
    const reminderPushAlert = (root0, title, text) => {
      try {
        const d1 = readData(root0); d1.data.settings.reminder = d1.data.settings.reminder || {};
        const arr = Array.isArray(d1.data.settings.reminder.alerts) ? d1.data.settings.reminder.alerts.slice(-19) : [];
        arr.push({ id: 'al-' + Date.now().toString(36) + '-' + randomBytes(2).toString('hex'), at: nowIso(), title: String(title || '提醒'), text: String(text || '').slice(0, 1200) });
        d1.data.settings.reminder.alerts = arr; writeData(root0, d1.data);
      } catch { /* 忽略 */ }
    };
    const tick = async () => {
      try {
        const root0 = workspaceRoot(ctx);
        const { data } = readData(root0);
        const r = (data.settings && data.settings.reminder) || {};
        /* 以课程表数据为准：节次时间、课程、提前分钟、Server酱 SendKey */
        let ct = null;
        try { ct = wbReadVaultJson(join(root0, 'teaching', 'course-table', 'data.json'), root0, 'course'); } catch { ct = null; }
        let timetable = (data.timetable || []).filter((t) => { const cn0 = String(t.className || ''); return cn0 && !/教研|会议|培训|值日|班会|活动/.test(cn0); });
        let advance = Number(r.advance || 10);
        let courseEnabled = !!r.enabled;
        if (ct && Array.isArray(ct.courses) && Array.isArray(ct.periods) && ct.courses.length) {
          const ps0 = ct.periods;
          /* 只按“班级实际课程”提醒（教研/会议等非班级条目不算），有 N 节课就提醒 N 次 */
          timetable = actualClassCourses(ct, data).map((cc) => {
            const p0 = ps0.find((q) => q.id === cc.periodStartId) || {};
            const p1 = ps0.find((q) => q.id === cc.periodEndId) || p0;
            return { id: cc.id, weekday: cc.weekday, start: p0.start || '', end: p1.end || p0.end || '', className: cc.className || '', subject: cc.subject || '', note: cc.note || '', remind: cc.remind !== false, remindMinutes: cc.remindMinutes };
          });
          const cr = ct.reminder || {};
          if (Number(cr.defaultMinutes)) advance = Number(cr.defaultMinutes);
          /* 课表界面也能设置上课提醒：以课表侧的开关为准；已经显式保存过其他渠道时不被旧的 sctKey 改回 Server酱 */
          if (cr.sctKey && !r.token) { r.token = String(cr.sctKey); if (!r.channel || r.channel === 'system') r.channel = 'serverchan'; }
          courseEnabled = !!(cr.desktop || cr.wechat);
        }
        /* 两路提醒相互独立：只开教学备忘提醒时，不要求课前提醒也勾着 */
        const memoEnabled = !!r.memoEnabled;
        if (!courseEnabled && !memoEnabled) return;
        const now = new Date();
        const wd = now.getDay() === 0 ? 7 : now.getDay();
        const pad2 = (n) => String(n).padStart(2, '0');
        const today = now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate());
        const mins = now.getHours() * 60 + now.getMinutes();
        /* 提醒截止日（含当天）：超过后不再提醒；未设置则默认到本月最后一天 */
        const untilStr = (function () {
          const u = String(r.remindUntil || '').slice(0, 10);
          if (/^\d{4}-\d{2}-\d{2}$/.test(u)) return u;
          return now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate());
        })();
        if (today > untilStr) return;

        /* 每天 07:00 一条早报：天气 + 上午第一节课（顺带列今天全部课） */
        const sentStore = (r.sent && typeof r.sent === 'object') ? r.sent : {};
        if (courseEnabled && r.morningBrief !== false) {
          const lastBrief = (data.settings.lastMorningBrief || '');
          const nowMin = mins0(now);
          const briefKey = today + '|brief';
          if (lastBrief !== today && !sentToday.has(briefKey) && !sentStore[briefKey] && nowMin >= 7 * 60 && nowMin < 9 * 60) {
            const todays = timetable.filter((t) => Number(t.weekday) === wd)
              .slice().sort((a, b) => String(a.start).localeCompare(String(b.start)));
            if (todays.length) {
              const wObj = (data.settings.weather || {});
              const p = wObj.payload || {};
              const fresh = (Date.now() - Number(wObj.at || 0)) < 6 * 3600 * 1000;
              const lines = ['【今日早报】' + today];
              if (p && p.ok && fresh) {
                lines.push('天气：' + (p.city || '本地') + ' ' + p.current.text + ' ' + p.current.temp + '°C，'
                  + Math.round(p.today.min) + '~' + Math.round(p.today.max) + '°C'
                  + (p.today.pop != null ? '（降水 ' + p.today.pop + '%）' : '')
                  + '；明天 ' + Math.round(p.tomorrow.min) + '~' + Math.round(p.tomorrow.max) + '°C ' + p.tomorrow.text);
                if (p.advice) lines.push('建议：' + p.advice);
              }
              lines.push('上午第一节：' + todays[0].start + ' ' + (todays[0].className || '') + ' ' + (todays[0].subject || ''));
              lines.push('今天共 ' + todays.length + ' 节：' + todays.map((t) => t.start + ' ' + (t.className || '')).join('；'));
              const briefText = lines.join(String.fromCharCode(10));
              const sent = await sendReminder(briefText);
              if (sent && sent.ok) {
                reminderMarkSent(root0, briefKey);
                const d1 = readData(root0); d1.data.settings.lastMorningBrief = today; writeData(root0, d1.data);
                reminderPushAlert(root0, '今日早报', briefText);
              }
            }
          }
        }

        let memoIncludedNow = false;
        if (courseEnabled) for (const t of timetable) {
          if (Number(t.weekday) !== wd) continue;
          const m = /^(\d{1,2}):(\d{2})$/.exec(String(t.start || ''));
          if (!m) continue;
          const startMin = Number(m[1]) * 60 + Number(m[2]);
          const lead = startMin - mins;
          if (t.remind === false) continue;
          /* 在“上课前 0..advance 分钟”窗口内只发一次：即使 tick 延迟或错过整分钟也会补到；过点上课后不补。 */
          if (lead < 0 || lead > Number(advance ?? 10)) continue;
          const key = today + '|' + (t.id || (t.className + t.start)) + '|' + String(t.start || '');
          if (sentToday.has(key) || sentStore[key]) continue;
          /* 与“今日课程”“教学备忘”两张卡片同源：第1行是即将开始的课程，第2行（若开启备忘提醒且有未完成项）是实际备忘内容 */
          const msg = courseReminderText(t, lead, memoEnabled, data);
          const sayCourse = wbVoiceCourse(t, lead) + (memoEnabled ? (' ' + wbVoiceMemo(data)) : '');
          const sentCourse = await sendReminder(msg, undefined, undefined, sayCourse);
          if (sentCourse && sentCourse.ok) {
            reminderMarkSent(root0, key);
            if (memoEnabled && memoReminderLine(data)) memoIncludedNow = true;
            reminderPushAlert(root0, '上课提醒', msg);
          } else { try { log('课程提醒发送失败：' + String((sentCourse && sentCourse.err) || '').slice(0, 120)); } catch { /* 忽略 */ } }
        }

        /* 教学备忘提醒：只在每天设定时间的那一分钟触发，过时不补；把未完成备忘的真实内容拿出来 */
        if (memoEnabled) {
          const mt = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(r.memoTime || '20:00'));
          const memoMin = mt ? Number(mt[1]) * 60 + Number(mt[2]) : 20 * 60;
          const memoKey = today + '|memo|' + String(r.memoTime || '20:00');
          /* 到点后（同日）仍未发过就补发；到点前不发。用持久化 key 防重启/重复轮询/重保存造成重复。 */
          if (mins >= memoMin && !sentToday.has(memoKey) && !sentStore[memoKey]) {
            const memoLine = memoReminderLine(data);
            if (!memoLine) {
              reminderMarkSent(root0, memoKey);
              const dNil = readData(root0); dNil.data.settings.reminder.lastMemoReminder = today; writeData(root0, dNil.data);
            } else if (memoIncludedNow) {
              reminderMarkSent(root0, memoKey);
              const dDup = readData(root0); dDup.data.settings.reminder.lastMemoReminder = today; writeData(root0, dDup.data);
            } else {
              const nl = String.fromCharCode(10); const memoText = ['【教学备忘提醒】', memoLine].join(nl);
              const sayMemo = '叮咚！' + wbVoiceMemo(data).replace(/^另外，/, '');
              const sentMemo = await sendReminder(memoText, '教学备忘提醒', undefined, sayMemo);
              if (sentMemo && sentMemo.ok) {
                reminderMarkSent(root0, memoKey);
                const d1 = readData(root0); d1.data.settings.reminder.lastMemoReminder = today; writeData(root0, d1.data);
                reminderPushAlert(root0, '教学备忘提醒', memoText);
              } else { try { log('备忘提醒发送失败：' + String((sentMemo && sentMemo.err) || '').slice(0, 120)); } catch { /* 忽略 */ } }
            }
          }
        }
      } catch { /* 忽略 */ }
    };
    setInterval(tick, 60000);
    setTimeout(tick, 8000);
  }

  /* ---------- 自动导入四率表：下载/桌面的四率表 + 上传成绩包里的四率表（全学科、全年级教师映射） ---------- */
  let fourRateTimer = null;
  async function autoImportFourRate() {
    try {
      const root0 = workspaceRoot(ctx);
      const { data } = readData(root0);
      data.settings = data.settings || {};
      if (!Array.isArray(data.settings.fourrateSeen)) data.settings.fourrateSeen = [];
      const seen = data.settings.fourrateSeen.slice(-80);
      const work = join(root0, 'teaching', 'my-workbench', 'tmp');
      mkdirSync(work, { recursive: true });
      let appliedTotal = 0; let seenChanged = false;
      const parseFile = (full) => {
        const isPdf = /\.pdf$/i.test(full);
        const pyF = join(work, isPdf ? 'fourrate_pdf.py' : 'fourrate.py');
        writeFileSync(pyF, isPdf ? FOURRATE_PDF_PY_FIXED : FOURRATE_PY_FIXED, 'utf8');
        const out = join(work, 'fourrate.json');
        try { rmSync(out, { force: true }); } catch { /* 忽略 */ }
        const rp = runPy([pyF, full, out], work);
        if (!rp.ok || !existsSync(out)) return [];
        try { const rows = JSON.parse(readFileSync(out, 'utf8')); return Array.isArray(rows) ? rows : []; } catch { return []; }
      };
      const home = process.env.USERPROFILE || process.env.HOME || '';
      const dirs = [join(home, 'Downloads'), join(home, 'Desktop')].filter(Boolean);
      for (const d0 of dirs) {
        let names = [];
        try { names = readdirSync(d0); } catch { continue; }
        for (const n of names) {
          if (!/四率|一分四率/i.test(n)) continue;
          if (!/\.(xlsx|xls|pdf)$/i.test(n)) continue;
          const full = join(d0, n);
          let st = null; try { st = statSync(full); } catch { continue; }
          const key = n + '|' + st.size + '|' + Math.round(st.mtimeMs);
          if (seen.indexOf(key) >= 0) continue;
          const rows = parseFile(full);
          const ap = wbApplyFourRateRows(data, rows, wbSubjectFromText(n) || wbNormSubject(((data.settings || {}).profile || {}).subject || ''));
          if (ap.applied) { appliedTotal += ap.applied; log('四率表自动导入：' + ap.applied + ' 条任课老师（' + n + '）'); }
          seen.push(key); seenChanged = true;
        }
      }
      /* 扫描上传的成绩包与历史分析目录中的四率表；优先使用 学校报表 的四率表（一张表覆盖全年级、全学科），避免重复解析班级副本。 */
      const found = [];
      for (const pkg of wbFindGradePackages(root0)) {
        let schoolFr = [];
        try { schoolFr = wbListFourRateFiles(join(pkg.dir, '学校报表')); } catch { schoolFr = []; }
        if (schoolFr.length) found.push(...schoolFr);
        else { try { found.push(...wbListFourRateFiles(pkg.dir)); } catch { /* 忽略 */ } }
      }
      const seenFound = new Set();
      for (let i = found.length - 1; i >= 0; i -= 1) { if (seenFound.has(found[i])) found.splice(i, 1); else seenFound.add(found[i]); }      found.sort((a, b) => (Number(b.indexOf('学校报表') >= 0) - Number(a.indexOf('学校报表') >= 0)) || String(b).localeCompare(String(a)));
      for (const full of found) {
        let st = null; try { st = statSync(full); } catch { continue; }
        const key = 'upload-v3|' + full + '|' + st.size + '|' + Math.round(st.mtimeMs);
        if (seen.indexOf(key) >= 0) continue;
        const n = basename(full);
        const rows = parseFile(full);
        const fallback = wbSubjectFromText(full) || wbSubjectFromText(dirname(full)) || '';
        const ap = wbApplyFourRateRows(data, rows, fallback);
        if (ap.applied) { appliedTotal += ap.applied; log('四率表自动导入（成绩包）：' + ap.applied + ' 条任课老师（' + n + '）'); }
        seen.push(key); seenChanged = true;
      }
      if (seenChanged) data.settings.fourrateSeen = seen.slice(-80);
      if (appliedTotal || seenChanged) save(data);
    } catch (e) { log('四率表自动导入失败：' + String((e && e.message) || e)); }
  }
  try { fourRateTimer = setInterval(() => { autoImportFourRate(); }, 120000); setTimeout(() => { autoImportFourRate(); }, 15000); } catch (e) { log(String((e && e.message) || e)); }

  /* 上次没跑完的进度：DSH 重启后标为中断，避免一直显示「进行中」 */
  try {
    const { data } = readData(root());
    const j = data.analysisJob;
    if (j && j.status === 'running') {
      j.status = 'failed';
      j.error = '上次运行被中断（DSH 重启或进程退出）';
      j.finishedAt = j.finishedAt || nowIso();
      const st = (j.steps || []).find((x) => x.status === 'doing');
      if (st) { st.status = 'fail'; st.detail = j.error; }
      save(data);
      log('分析任务标记为中断：' + j.error);
    } else if (j && j.finishedAt && (Date.now() - Date.parse(j.finishedAt)) > 5 * 60 * 1000) {
      /* 结束超过 5 分钟：进度自动清空，下次分析从零显示 */
      data.analysisJob = null;
      save(data);
      log('分析进度已过期清理');
    }
  } catch (e) { log('分析任务恢复失败：' + String((e && e.message) || e)); }

  /* 旧版遗留的 running 记录（没有 steps）标为失败，避免界面一直转 */
  try {
    const { data } = readData(root());
    let n = 0;
    for (const a of (data.analyses || [])) {
      if (a.status === 'running' && (!Array.isArray(a.steps) || !a.steps.length)) { a.status = 'failed'; n += 1; }
    }
    if (n) { save(data); log('清理旧版分析记录 ' + n + ' 条'); }
  } catch (e) { log('清理旧记录失败：' + String((e && e.message) || e)); }

  /* 服务端直接执行 junior-math-score-diagnosis 的脚本链 */
  async function runSkillChain(analysisId, dir, zipPath, className, examName) {
    const r0 = root();
    const setStep = (key, status, detail) => {
      try {
        const { data } = readData(r0);
        const a = (data.analyses || []).find((x) => x.id === analysisId);
        if (!a) return;
        a.steps = a.steps || [];
        const st = a.steps.find((x) => x.key === key);
        if (st) { st.status = status; st.detail = String(detail || '').slice(0, 160); st.at = nowIso(); }
        if (status === 'done') a.status = 'done';
        save(data);
      } catch (e) { /* 忽略 */ }
    };
    const skDir = join(r0, 'teaching', 'my-workbench', 'skills', 'junior-math-score-diagnosis', 'scripts');
    const run = (args) => runPy(args, dir);   /* 同步执行，稳定优先 */
    try {
      if (!zipPath) {
        try {
          const { data: dd } = readData(r0);
          const rec = (dd.analyses || []).find((x) => x.id === analysisId);
          const first = rec && rec.files && rec.files[0] && rec.files[0].path;
          if (first) {
            let d0 = dirname(String(first));
            for (let i = 0; i < 5; i += 1) {
              if (/report-/.test(basename(d0))) { zipPath = d0; break; }
              const up = dirname(d0);
              if (!up || up === d0) break;
              d0 = up;
            }
          }
        } catch { /* 忽略 */ }
      }
      if (!zipPath) { setStep('reports', 'fail', '没拿到压缩包/报表目录，无法开始'); return; }
      const platName = classDisplayName(className);
      setStep('reports', 'doing', '正在从压缩包里找 8 张报表…');
      const rp = await run([join(skDir, 'find_class_reports.py'), '--src', zipPath, '--class', platName, '--subject', '数学', '--copy-to', join(dir, 'raw'), '--json']);
      const found = /"小题得分表"/.test(String(rp.out || ''));
      setStep('reports', found ? 'done' : 'fail', found ? ('已找到报表（' + platName + '）') : '没找到该班报表：' + String(rp.out || '').slice(0, 100));
      if (!found) return;

      setStep('scores', 'doing', '解析小题得分表…');
      const rawDir = join(dir, 'raw');
      let sheet = '';
      const walk = (d0, depth) => {
        if (depth > 3 || sheet) return;
        for (const n of readdirSync(d0)) {
          const f = join(d0, n);
          let st = null; try { st = statSync(f); } catch { continue; }
          if (st.isDirectory()) walk(f, depth + 1);
          else if (/小题得分表.*\.xlsx$/i.test(n)) sheet = f;
        }
      };
      walk(rawDir, 0);
      if (!sheet) { setStep('scores', 'fail', '压缩包里没有小题得分表'); return; }
      /* 七天网络「小题得分表」优先用专用解析器 load_qitian，失败再退回通用 load_scores */
      let rs = await run([join(skDir, 'load_qitian.py'), '--input', sheet, '--out', join(dir, 'scores.json'), '--exam', examName || '本次考试']);
      let okScores = /已写出/.test(String(rs.out || ''));
      if (!okScores) {
        rs = await run([join(skDir, 'load_scores.py'), '--input', sheet, '--out', join(dir, 'scores.json'), '--exam', examName || '本次考试']);
        okScores = /已写出/.test(String(rs.out || ''));
      }
      setStep('scores', okScores ? 'done' : 'fail', okScores ? String(rs.out).split('\n')[0] : String(rs.out || '').slice(0, 120));
      if (!okScores) return;

      setStep('diagnose', 'doing', '逐人逐题诊断…');
      let topicsFile = '';
      try {
        const tp = join(r0, 'teaching', 'my-workbench', 'topics');
        const key = String(examName || '').replace(/[\\/:*?"<>|]/g, '_');
        const cand = join(tp, key + '.json');
        if (existsSync(cand)) topicsFile = cand;
      } catch { /* 忽略 */ }
      const dArgs = [join(skDir, 'diagnose.py'), '--scores', join(dir, 'scores.json'), '--out', join(dir, 'diagnosis.json')];
      if (topicsFile) dArgs.push('--paper', topicsFile);
      let rd = await run(dArgs);
      if (!rd.ok && topicsFile) rd = run(dArgs.slice(0, 4));   /* 映射格式不合就回退 */
      const okDiag = rd.ok && /诊断完成/.test(String(rd.out || ''));
      setStep('diagnose', okDiag ? 'done' : 'fail', okDiag ? '诊断完成' : String(rd.out || '').slice(0, 120));
      if (!okDiag) return;

      setStep('report', 'doing', '生成每人练习…');
      const practiceDir = join(dir, 'practice');
      const man = join(practiceDir, 'manifest.json');
      await run([join(skDir, 'build_student_practice.py'), '--diag', join(dir, 'diagnosis.json'), '--out-dir', practiceDir, '--manifest', man, '--class-name', platName, '--exam-name', examName || '']) ;

      setStep('report', 'doing', '生成 Word 报告与 Excel…');
      const docx = join(dir, '数学成绩诊断报告.docx');
      const xlsx = join(dir, '数学成绩诊断数据.xlsx');
      /* 综合成绩表给「数学校内排名」；练习清单给 Excel 的练习列 */
      let rankFile = '';
      try {
        for (const n of readdirSync(rawDir)) if (/综合成绩表.*\.xlsx$/i.test(n)) { rankFile = join(rawDir, n); break; }
      } catch { /* 忽略 */ }
      const args = [join(skDir, 'build_report.py'), '--diag', join(dir, 'diagnosis.json'), '--out-docx', docx, '--out-xlsx', xlsx];
      if (rankFile) args.push('--school-rank', rankFile);
      if (existsSync(man)) args.push('--practice-manifest', man);
      if (existsSync(join(dir, 'sheets'))) args.push('--answer-dir', join(dir, 'sheets'));
      const rr = run(args);
      let okRep = rr.ok && existsSync(docx);
      let checkNote = '';
      if (okRep) {
        try {
          const cpy = join(dir, 'check.py');
          writeFileSync(cpy, ANA_CHECK_PY, 'utf8');
          const cj = join(dir, 'check.json');
          writeFileSync(cj, JSON.stringify({ xlsx, docx, practice: practiceDir, students: (function () { try { return (JSON.parse(readFileSync(join(dir, 'scores.json'), 'utf8')).students || []).length; } catch { return 0; } })() }), 'utf8');
          const rc = await run([cpy, cj]);
          const res = JSON.parse(String(rc.out || '{}').trim().split(String.fromCharCode(10)).pop() || '{}');
          if ((res.errors || []).length) { okRep = false; checkNote = '自检未通过：' + res.errors.join('；'); }
          else checkNote = (res.warns || []).length ? ('（自检通过，提示：' + res.warns.join('；') + '）') : '（自检通过）';
        } catch (e) { checkNote = '（自检脚本失败：' + String((e && e.message) || e).slice(0, 60) + '）'; }
      }
      setStep('report', okRep ? 'done' : 'fail', okRep ? ('报告 + Excel' + (existsSync(man) ? ' + 每人练习' : '') + checkNote) : (checkNote || String(rr.out || '').slice(0, 120)));

      /* 有原卷但没有知识点映射：不再新开会话/追问用户；保留现有诊断的逐题结果即可。 */

      /* 有原卷才建错题库（没原卷不编造题目图） */
      try {
        const { data: d3 } = readData(r0);
        const rec3 = (d3.analyses || []).find((x) => x.id === analysisId);
        const paper = (rec3 && rec3.files || []).map((f) => String(f.path || '')).find((x) => /\.(pdf|docx)$/i.test(x));
        if (paper && existsSync(paper)) {
          const bankDir = join(dir, '错题库');
          const rb = await run([join(skDir, 'build_error_bank.py'), '--diag', join(dir, 'diagnosis.json'), '--paper', paper,
            '--exam', examName || '本次考试', '--out', bankDir, '--max-rate', '0.7']);
          if (rb.ok) await run([join(skDir, 'bank_index.py'), '--root', bankDir]);
          setStep('report', 'done', '报告 + Excel + 每人练习 + 班级错题库 已生成');
        }
      } catch { /* 错题库失败不影响主产物 */ }
    } catch (e) {
      try { appendFileSync(join(dir, 'chain-error.log'), nowIso() + ' ' + String((e && e.stack) || e) + '\n'); } catch { /* 忽略 */ }
      setStep('reports', 'fail', '执行出错：' + String((e && e.message) || e).slice(0, 100));
    }
  }

  /* 分析记录去重：同一场考试分析过多次时，只保留最新一条 */
  try {
    const { data } = readData(root());
    const before = (data.analyses || []).length;
    const seen = new Set();
    const keep = [];
    for (let i = before - 1; i >= 0; i -= 1) {
      const a = data.analyses[i];
      const k = String(a.classId || '') + '|' + String(a.examName || a.examId || a.id || '');
      if (seen.has(k)) continue;
      seen.add(k);
      keep.unshift(a);
    }
    if (keep.length !== before) {
      data.analyses = keep;
      save(data);
      log('分析记录去重：' + before + ' → ' + keep.length);
    }
  } catch (e) { log('分析记录去重失败：' + String((e && e.message) || e)); }

  const shuotiJobs = {};
  /* ---------- 交付物记录 ---------- */
  function recordDeliverable(rootDir, rec) {
    try {
      const { data } = readData(rootDir);
      data.deliverables = (data.deliverables || []).concat([{
        id: newId('d_'),
        name: String(rec.name || basename(rec.path || '')),
        path: String(rec.path || ''),
        kind: String(rec.kind || 'file'),
        source: String(rec.source || ''),
        at: nowIso(),
      }]).slice(-200);
      writeData(rootDir, data);
    } catch { /* 忽略 */ }
  }

  /* ---------- 工具 ---------- */
  const registerTools = () => {
    const toolsSvc = svcOf(ctx, 'tools');
    if (!toolsSvc || typeof toolsSvc.register !== 'function') { log('tools 服务不可用'); return; }
    const root = () => workspaceRoot(ctx);

    toolsSvc.register({
      name: 'wb_classes',
      description: 'HDS教师工作台·查名单：不带参数列所有班级；带 className 返回该班名单；再带 studentName 检查某人在不在班。',
      parameters: {
        type: 'object',
        properties: {
          className: { type: 'string', description: '班级名，如 九(6)班' },
          studentName: { type: 'string', description: '学生姓名（可选）' },
        },
      },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute(rawArgs) {
        const args = rawArgs || {};
        const { data } = readData(root());
        const classes = data.classes;
        if (!classes.length) return Promise.resolve({ text: '还没有班级。可以说：创建班级 九(6)班，名单：张三、李四。', classes: [] });
        if (!args.className) {
          const lines = ['班级：共 ' + classes.length + ' 个'];
          for (const c of classes) lines.push('- ' + c.name + '｜' + c.students.length + ' 人');
          return Promise.resolve({ text: lines.join('\n'), classes: classes.map((c) => ({ id: c.id, name: c.name, count: c.students.length })) });
        }
        const want = String(args.className).trim();
        const hit = classes.find((c) => c.name === want) || classes.find((c) => c.name.includes(want));
        if (!hit) return Promise.resolve({ text: '没有找到班级「' + want + '」。现有：' + classes.map((c) => c.name).join('、') });
        if (args.studentName) {
          const who = String(args.studentName).trim();
          const has = hit.students.some((s) => s === who || s.includes(who));
          return Promise.resolve({ text: hit.name + '｜' + (has ? '在册：' + who : '名单里没有：' + who), found: has, className: hit.name });
        }
        return Promise.resolve({ text: hit.name + '｜' + hit.students.length + ' 人\n' + hit.students.join('、'), className: hit.name, students: hit.students });
      },
      presentCall: () => ({ card: 'generic', title: 'HDS教师工作台 · 班级', kind: 'read' }),
    });

    toolsSvc.register({
      name: 'wb_save_class',
      description: 'HDS教师工作台·记名单：新建或覆盖一个班的名单（同名整班替换）。students 可传数组或「张三、李四」字符串。',
      parameters: {
        type: 'object',
        properties: {
          className: { type: 'string' },
          students: { type: 'string' },
          color: { type: 'string', description: '色系，如 #4C7DF0（可选）' },
        },
        required: ['className', 'students'],
      },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute(rawArgs) {
        const args = rawArgs || {};
        const rawName = String(args.className || '').trim();
        const nm = wbCanonicalClassName(rawName);
        if (!rawName || !nm) return Promise.resolve({ text: '班级名请统一写成「九（7）班」这种格式（年级+（班号）+班），例如：九（7）班、八（3）班、高一（2）班', ok: false });
        const names = Array.isArray(args.students) ? args.students.map(String) : String(args.students || '').split(/[、,，;；\s]+/);
        const students = names.map((s) => s.trim()).filter(Boolean);
        if (!students.length) return Promise.resolve({ text: '班级名单为空', ok: false });
        const { data } = readData(root());
        let cls = wbFindClassByName(data.classes, nm);
        if (cls) { cls.name = nm; cls.students = students; }
        else { cls = { id: newId('c_'), name: nm, color: String(args.color || PALETTE[data.classes.length % PALETTE.length]), students, createdAt: nowIso() }; data.classes.push(cls); }
        writeData(root(), data);
        return Promise.resolve({ text: '已记下：' + nm + '｜' + students.length + ' 人', ok: true, className: nm, count: students.length });
      },
      presentCall: (a) => ({ card: 'generic', title: '记名单：' + String((a && a.className) || ''), kind: 'edit' }),
    });

    toolsSvc.register({
      name: 'wb_student_get',
      description: 'HDS教师工作台·查学生个人信息：给 className 列该班每个学生的填写情况（已填/齐全/待填写）；再给 studentName 返回该生完整档案：学籍、姓名、性别、身份证号码、出生日期、年龄、是否住宿、小饭桌、留守儿童、监护人、与学生关系、联系方式、随迁子女、经济困难、家庭情况、家庭地址、父亲姓名/电话/身份证号码、母亲姓名/电话/身份证号码、家长联系电话、账户名、账号、备注。不给 className 列出各班已建档人数。',
      parameters: {
        type: 'object',
        properties: {
          className: { type: 'string', description: '班级名，如 九(6)班；可选' },
          studentName: { type: 'string', description: '学生姓名；给出时返回个人资料' },
        },
      },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute(rawArgs) {
        const args = rawArgs || {};
        const { data } = readData(root());
        const classes = data.classes;
        if (!classes.length) return Promise.resolve({ text: '还没有班级，先记班级名单。', classes: [] });
        const labelOf = (p) => { const pr = studentProfileProgress(p); return pr.complete ? '资料齐全' : hasStudentProfileData(p) ? ('已填 ' + pr.filled + '/' + pr.total + ' 项') : '待填写'; };
        if (!args.className) {
          const rows = classes.map((c) => {
            const filled = c.students.filter((s) => hasStudentProfileData(findStudentProfile(data, c.id, s))).length;
            return { id: c.id, name: c.name, count: c.students.length, filled };
          });
          return Promise.resolve({ text: ['班级学生信息：共 ' + classes.length + ' 个班'].concat(rows.map((c) => '- ' + c.name + '｜' + c.count + ' 人｜已建档 ' + c.filled + ' 人')).join('\n'), ok: true, classes: rows });
        }
        const want = String(args.className).trim();
        const cls = classes.find((c) => c.name === want) || classes.find((c) => c.name.includes(want));
        if (!cls) return Promise.resolve({ text: '没有找到班级「' + want + '」。现有：' + classes.map((c) => c.name).join('、'), ok: false });
        if (args.studentName) {
          const who = String(args.studentName).trim();
          const nameHit = cls.students.find((s) => s === who) || cls.students.find((s) => s.includes(who));
          if (!nameHit) return Promise.resolve({ text: '「' + who + '」不在 ' + cls.name + ' 的名单里。', ok: false, className: cls.name });
          const p = findStudentProfile(data, cls.id, nameHit);
          const prog = studentProfileProgress(p);
          return Promise.resolve({ text: studentProfileBrief(cls, nameHit, p), ok: true, className: cls.name, studentName: nameHit, filled: prog.filled, total: prog.total, complete: prog.complete, hasData: hasStudentProfileData(p), profile: p });
        }
        const rows = cls.students.map((s) => { const p = findStudentProfile(data, cls.id, s); const prog = studentProfileProgress(p); return { name: s, filled: prog.filled, total: prog.total, complete: prog.complete, hasData: hasStudentProfileData(p), profile: p }; });
        const lines = [cls.name + '｜' + cls.students.length + ' 人｜已建档 ' + rows.filter((x) => x.hasData).length + ' 人｜资料齐全 ' + rows.filter((x) => x.complete).length + ' 人'];
        rows.forEach((x) => lines.push('- ' + x.name + '｜' + labelOf(x.profile)));
        return Promise.resolve({ text: lines.join('\n'), ok: true, className: cls.name, students: rows });
      },
      presentCall: (a) => ({ card: 'generic', title: '学生信息：' + String((a && a.studentName) || (a && a.className) || '查询'), kind: 'read' }),
    });

    toolsSvc.register({
      name: 'wb_student_save',
      description: 'HDS教师工作台·记学生个人信息：className、studentName 必填。字段：性别 gender（男/女）、出生日期 birthDate（YYYY-MM-DD）、年龄 age（可空；有出生日期时自动计算）、身份证号码 idCard、留守儿童 leftBehind（是/否）、学籍 rollStatus、学籍号 rollNo、是否住宿 boarding（是/否）、小饭桌 smallTable（是/否；名称/地址/楼层可选）、小饭桌名称 smallTableName、地址 smallTableAddress、住宿楼层 smallTableFloor、家庭地址 address、家庭情况 familySituation、父亲姓名 father、父亲电话 fatherPhone、父亲身份证号码 fatherIdCard、母亲姓名 mother、母亲电话 motherPhone、母亲身份证号码 motherIdCard、监护人 guardian、与学生关系 relation、联系方式 guardianPhone、家长联系电话 parentContact、随迁子女 migrant（是/否）、经济困难 economic、账户名 cardHolder、账号 bankCard、备注 note。旧字段兼容；空字符串清空；全部清空移除资料。',
      parameters: {
        type: 'object',
        properties: {
          className: { type: 'string', description: '班级名，如 九(6)班' },
          studentName: { type: 'string', description: '学生姓名（须在班级名单中）' },
          rollStatus: { type: 'string', description: '学籍，如 在籍 / 借读 / 休学' },
          rollNo: { type: 'string', description: '学籍号' },
          idCard: { type: 'string', description: '18 位居民身份证号（校验位合法）；可留空' },
          gender: { type: 'string', description: '男、女或留空' },
          leftBehind: { type: 'string', description: '是否留守儿童：是、否或留空' },
          boarding: { type: 'string', description: '是否住宿：是、否或留空' },
          smallTable: { type: 'string', description: '是否住小饭桌：是、否或留空' },
          smallTableName: { type: 'string', description: '小饭桌名称（smallTable=是 时必填）' },
          smallTableAddress: { type: 'string', description: '小饭桌地址（smallTable=是 时必填）' },
          smallTableFloor: { type: 'string', description: '住宿楼层（smallTable=是 时必填）' },
          address: { type: 'string', description: '家庭地址' },
          guardian: { type: 'string', description: '监护人姓名' },
          relation: { type: 'string', description: '与学生关系，如 父亲 / 母亲 / 祖父' },
          guardianPhone: { type: 'string', description: '联系方式（7–20 位电话；旧称监护人手机号）' },
          parentContact: { type: 'string', description: '家长联系电话（7–20 位；可另留一个家长电话）' },
          phone: { type: 'string', description: '旧字段别名，等同 guardianPhone' },
          migrant: { type: 'string', description: '随迁子女：是、否或留空' },
          economic: { type: 'string', description: '经济困难情况（文本）' },
          father: { type: 'string', description: '父亲姓名' },
          fatherPhone: { type: 'string', description: '父亲电话' },
          fatherIdCard: { type: 'string', description: '父亲身份证号码（18 位；没有可填「无」）' },
          mother: { type: 'string', description: '母亲姓名' },
          motherPhone: { type: 'string', description: '母亲电话' },
          motherIdCard: { type: 'string', description: '母亲身份证号码（18 位；没有可填「无」）' },
          familySituation: { type: 'string', description: '家庭情况' },
          cardHolder: { type: 'string', description: '账户名（持卡人）' },
          bankCard: { type: 'string', description: '账号（12–19 位数字）' },
          birthDate: { type: 'string', description: '出生日期 YYYY-MM-DD，可选' },
          age: { type: 'string', description: '年龄（可空；有出生日期时自动计算）' },
          note: { type: 'string', description: '备注（旧版扩展字段，可选）' },
        },
        required: ['className', 'studentName'],
      },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute(rawArgs) {
        const args = rawArgs || {};
        const wanted = String(args.className || '').trim();
        const sname = String(args.studentName || '').trim();
        const { data } = readData(root());
        const cls = data.classes.find((c) => c.name === wanted) || data.classes.find((c) => c.name.includes(wanted));
        const r = saveStudentProfileInData(data, cls, sname, Object.assign({}, args, { clear: true }));
        if (!r.ok) return Promise.resolve({ text: r.reason, ok: false });
        writeData(root(), data);
        const prog = studentProfileProgress(r.fields || {});
        if (r.removed) return Promise.resolve({ text: '已清空 ' + cls.name + '｜' + sname + ' 的个人信息', ok: true, removed: true, filled: 0, total: prog.total, complete: false });
        return Promise.resolve({ text: '已保存 ' + cls.name + '｜' + sname + ' 的个人信息（' + prog.filled + '/' + prog.total + ' 项' + (prog.complete ? '，资料齐全' : '') + '）', ok: true, removed: false, profile: r.profile, filled: prog.filled, total: prog.total, complete: prog.complete });
      },
      presentCall: (a) => ({ card: 'generic', title: '记学生信息：' + String((a && a.studentName) || ''), kind: 'edit' }),
    });

    toolsSvc.register({
      name: 'wb_add_lesson',
      description: 'HDS教师工作台·记一节课：date 缺省今天，start/end 是上课时间段（如 14:20/15:05），className 给哪个班上，subject 科目。',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string' },
          period: { type: 'number', description: '第几节（可选）' },
          start: { type: 'string', description: '开始时间 HH:MM' },
          end: { type: 'string', description: '结束时间 HH:MM' },
          className: { type: 'string' },
          subject: { type: 'string' },
        },
        required: ['className'],
      },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute(rawArgs) {
        const args = rawArgs || {};
        const { data } = readData(root());
        const cls = wbFindClassByName(data.classes, args.className);
        const rec = {
          id: newId('l_'),
          date: todayStr(args.date),
          start: String(args.start || ''),
          end: String(args.end || ''),
          classId: cls ? cls.id : '',
          className: cls ? cls.name : String(args.className || ''),
          subject: String(args.subject || '数学'),
          note: args.period ? '第 ' + args.period + ' 节' : '',
        };
        data.courses.push(rec);
        writeData(root(), data);
        return Promise.resolve({ text: '已记课：' + rec.date + ' ' + (rec.start || '') + ' ' + rec.className + ' ' + rec.subject, ok: true });
      },
      presentCall: (a) => ({ card: 'generic', title: '记课：' + String((a && a.className) || ''), kind: 'edit' }),
    });

    toolsSvc.register({
      name: 'wb_lessons',
      description: 'HDS教师工作台·查课：返回某天（缺省今天）的课。',
      parameters: { type: 'object', properties: { date: { type: 'string' } } },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute(rawArgs) {
        const date = todayStr((rawArgs || {}).date);
        const { data } = readData(root());
        const list = data.courses.filter((c) => c.date === date).sort((a, b) => String(a.start).localeCompare(String(b.start)));
        if (!list.length) return Promise.resolve({ text: date + ' 还没有课。', date, count: 0 });
        return Promise.resolve({ text: date + '｜' + list.length + ' 节\n' + list.map((l) => '- ' + (l.start || '') + '-' + (l.end || '') + ' ' + l.className + ' ' + l.subject).join('\n'), date, count: list.length });
      },
      presentCall: () => ({ card: 'generic', title: 'HDS教师工作台 · 今日课程', kind: 'read' }),
    });

    toolsSvc.register({
      name: 'wb_exam_save',
      description: 'HDS教师工作台·存一次考试成绩：className、name（考试名）、date、full（满分）、students（[{name,score}]）。用于七天网络导入或手工录入。',
      parameters: {
        type: 'object',
        properties: {
          className: { type: 'string' },
          name: { type: 'string' },
          date: { type: 'string' },
          full: { type: 'number' },
          students: { type: 'array', description: '[{name, score}]' },
        },
        required: ['className', 'name', 'students'],
      },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute(rawArgs) {
        const args = rawArgs || {};
        const { data } = readData(root());
        const cls = wbFindClassByName(data.classes, args.className);
        const ex = {
          id: newId('e_'),
          classId: cls ? cls.id : '',
          className: cls ? cls.name : String(args.className || ''),
          name: String(args.name || '未命名考试'),
          date: todayStr(args.date),
          subject: '数学',
          full: Number(args.full) || 150,
          source: 'chat',
          students: (Array.isArray(args.students) ? args.students : []).map((s) => ({ name: String((s && s.name) || ''), no: String((s && s.no) || ''), score: Number((s && s.score) || 0) })).filter((s) => s.name),
          createdAt: nowIso(),
        };
        /* 同一班同一场考试（忽略标点差异）只留一条：已有则更新，不再重复 push */
        const kNow = normExamKey(ex.name);
        const sameCls = (e) => (ex.classId && e.classId ? e.classId === ex.classId : String(e.className || '') === String(ex.className || ''));
        const dupIdx = data.exams.findIndex((e) => e && normExamKey(e.name) === kNow && sameCls(e));
        let savedEx = ex;
        if (dupIdx >= 0) {
          const old = data.exams[dupIdx];
          ex.id = old.id || ex.id;
          if (old.examGuid) ex.examGuid = old.examGuid;
          if (old.source) ex.source = old.source;
          if (old.analysisAt) ex.analysisAt = old.analysisAt;
          if (old.analysisId) ex.analysisId = old.analysisId;
          if (!ex.classId) ex.classId = old.classId || '';
          if (!ex.className) ex.className = old.className || '';
          ex.createdAt = old.createdAt || ex.createdAt;
          data.exams[dupIdx] = ex;
          savedEx = ex;
        } else {
          data.exams.push(ex);
        }
        writeData(root(), data);
        const st = examStats(savedEx);
        return Promise.resolve({ text: '已存考试：' + savedEx.className + '｜' + savedEx.name + '｜' + st.count + ' 人｜均分 ' + st.avg + '｜及格率 ' + st.passRate + '%', ok: true, examId: savedEx.id, stats: st });
      },
      presentCall: (a) => ({ card: 'generic', title: '存成绩：' + String((a && a.name) || ''), kind: 'edit' }),
    });

    toolsSvc.register({
      name: 'wb_bank_save',
      description: 'HDS教师工作台·写班级错题库：className、examName、items（[{no,topic,type,score,rate,avg,zeroCount,file}]）。同一考试同一题号会覆盖。',
      parameters: {
        type: 'object',
        properties: {
          className: { type: 'string' },
          examName: { type: 'string' },
          items: { type: 'array', description: '[{no,topic,type,score,rate,avg,zeroCount,file}]' },
        },
        required: ['className', 'examName', 'items'],
      },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute(rawArgs) {
        const args = rawArgs || {};
        const items = Array.isArray(args.items) ? args.items : [];
        if (!items.length) return Promise.resolve({ text: 'items 为空', ok: false, added: 0 });
        const { data } = readData(root());
        const cls = wbFindClassByName(data.classes, args.className);
        let added = 0;
        for (const it of items) {
          const rec = {
            id: newId('b_'), classId: cls ? cls.id : '', examId: '', examName: String(args.examName || ''),
            no: String(it.no || ''), type: String(it.type || ''), topic: String(it.topic || ''),
            score: Number(it.score) || 0, rate: Number(it.rate) || 0, avg: Number(it.avg) || 0,
            zeroCount: Number(it.zeroCount) || 0, file: String(it.file || ''), createdAt: nowIso(),
          };
          const dup = data.errorBank.findIndex((x) => x.classId === rec.classId && x.examName === rec.examName && x.no === rec.no);
          if (dup >= 0) data.errorBank[dup] = rec; else data.errorBank.push(rec);
          added++;
        }
        writeData(root(), data);
        return Promise.resolve({ text: '错题库已写入 ' + added + ' 题（班级：' + (cls ? cls.name : '未匹配') + '）', ok: true, added });
      },
      presentCall: (a) => ({ card: 'generic', title: '错题库：' + String((a && a.examName) || ''), kind: 'edit' }),
    });

    toolsSvc.register({
      name: 'wb_save_timetable',
      description: 'HDS教师工作台·写课程表：把识别/整理好的每周课程写进工作台。items 每项 {weekday:1-7（周一到周日）, period, className, subject, start:"08:00", end:"08:45"}；replace=true 先清空再写（导入课程表用），false 追加。',
      parameters: {
        type: 'object',
        properties: {
          items: { type: 'array', description: '[{weekday, period, className, subject, start, end}]' },
          replace: { type: 'boolean', description: 'true = 先清空整张课程表再写' },
        },
        required: ['items'],
      },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute(rawArgs) {
        const args = rawArgs || {};
        const items = Array.isArray(args.items) ? args.items : [];
        if (!items.length) return Promise.resolve({ text: 'items 为空', ok: false, added: 0 });
        const root = workspaceRoot(ctx);
        const { data } = readData(root);
        if (args.replace === true) data.timetable = [];
        for (const it of items) {
          const cls = wbFindClassByName(data.classes, it.className);
          data.timetable.push({
            id: newId('t_'),
            weekday: Math.min(7, Math.max(1, Number(it.weekday) || 1)),
            period: Number(it.period) || 0,
            classId: cls ? cls.id : '',
            className: cls ? cls.name : String(it.className || ''),
            subject: String(it.subject || '数学'),
            start: String(it.start || '08:00'),
            end: String(it.end || '08:45'),
          });
        }
        const t = nowIso();
        data.timetableImports = (data.timetableImports || []).map((x) => (x.status === 'pending'
          ? { ...x, status: 'done', doneAt: t, count: data.timetable.length }
          : x));
        writeData(root, data);
        return Promise.resolve({ text: '课程表已写入 ' + items.length + ' 节（当前共 ' + data.timetable.length + ' 节）', ok: true, added: items.length });
      },
      presentCall: () => ({ card: 'generic', title: 'HDS教师工作台 · 课程表', kind: 'edit' }),
    });

    done.tools = 9;
  };

  /* ---------- 系统提示词 ---------- */
  const registerPrompt = () => {
    const sp = svcOf(ctx, 'systemPrompt');
    if (!sp || typeof sp.section !== 'function') return;
    sp.section({
      name: 'tool:my-workbench',
      order: 3000,
      text: () => [
        '用户自建的小工作台（my-workbench v0.2）已装配，数据在 <工作区>/teaching/my-workbench/data.json。',
        '- 班级名单：wb_classes 查、wb_save_class 记；',
        '- 学生个人信息：wb_student_get 查（按班级/姓名），wb_student_save 记（学籍、学籍号、身份证号、住宿、小饭桌、监护人/父母、家庭情况、银行卡等；空字符串清空该项）；增删学生在面板「学生信息」操作；',
        '- 课程表：wb_save_timetable 写每周模板（weekday 1-7），wb_add_lesson 记单次课、wb_lessons 查某天；',
        '- 用户资料与教材版本在 settings.profile（面板首次打开会要求填写）；',
        '- 考试成绩：wb_exam_save 存（七天网络导入或手工录入后都走它）；',
        '- 错题库：wb_bank_save 写（同一考试同一题号覆盖）。',
        '- 成绩分析会在后台自动完成并把材料目录整理好；不再新开对话、不向用户追问。分析结束时用 wb_exam_save 存分、wb_bank_save 入错题库。',
        '- 数据只通过工具读写，不要手改 JSON。',
      ].join('\n'),
    });
    done.prompt = 'ok';
  };

  try { registerRoutes(); } catch (e) { log('routes 失败：' + String((e && e.message) || e)); }
  try {
    setTimeout(() => { wbPrepRefreshBookIndex().catch(() => {}); }, 5000);
    const _prepTimer = setInterval(() => { wbPrepRefreshBookIndex().catch(() => {}); }, 24 * 3600 * 1000); if (_prepTimer && _prepTimer.unref) _prepTimer.unref();
  } catch (e) { /* 忽略 */ }
  try { registerTools(); } catch (e) { log('tools 失败：' + String((e && e.message) || e)); }
  try { registerPrompt(); } catch (e) { log('prompt 失败：' + String((e && e.message) || e)); }
  try { startReminderLoop(); } catch (e) { log('提醒引擎失败：' + String((e && e.message) || e)); }
  try { setTimeout(() => { try { wbSyncCourseAlarms(root()); } catch { /* 首次启动同步闹钟失败，保存课表时会重试 */ } }, 3500); } catch { /* 忽略 */ }
  /* 安装完成/启动即后台自动准备环境与资源；不阻塞 DSH 启动，不弹窗、不新开会话。 */
  try { setTimeout(() => { try { Promise.resolve(wbStartBootstrap(root())).catch((e) => log('环境自动准备失败：' + String((e && e.message) || e))); } catch (e) { log('环境自动准备启动失败：' + String((e && e.message) || e)); } }, 800); } catch { /* 忽略 */ }
  /* 匿名安装计数：每工作区首次启动 1 次；不携带任何数据、不阻塞、不弹窗；测试隔离区跳过。 */
  try { setTimeout(() => { wbInstallHeartbeat(root()).catch(() => {}); }, 2500); } catch { /* 忽略 */ }
  log('已加载 ' + JSON.stringify(done));
}

export { readData, writeData, inject, name, classToken, sameClass, classDisplayName, wbVersionParts, wbCompareVersions, ocrTableRowsFromWords, winOCRImage, ocrImage, wbExtractVariantJson, wbFilterVariantItems, wbVariantItemValid, wbVariantDirectPrompt, wbVariantImagesForUnits, wbDirectVariantPart, wbStreamVariantText, wbVariantDirectRoute, ensureAnalysisCropsForRetry, wbEnsureLessonTemplate, ensureBundledSkills, wbStartBootstrap, wbEnsureRuntimeReady, wbRuntimeView, wbRuntimeProbe, wbRuntimePipInstall, wbAsyncPyEnv, findPylibs, wbSpawnAsync, launchVariants, ensureVariants, wbRepairAnswerSheetDirs, wbEnsureAnswerSheetsRepaired, wbRepairAllAnswerSheets, wbDeleteBankCardFiles, wbCanonicalClassName, wbNormalizeAllClassNames, wbGradeFullFromText, wbResolveUserGrade };
export default { apply, inject, name };
