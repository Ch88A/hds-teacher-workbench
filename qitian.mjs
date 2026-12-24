/**
 * 七天网络（7net）适配层 v0.2
 *
 * 依据实测：门户登录 https://www.7net.cc/User/Login 用 form-urlencoded，
 * phone/password 各做 AES-256-ECB + Base64；成功后种 Cookie「7netticket」。
 * 该 Cookie 在 fx.7net.cc 那边直接当 token 用（JSON body / query 里透传），ks.7net.cc 用 Cookie。
 * 全程零依赖，只用 Node 内置 crypto 与 fetch。
 */
import { createCipheriv } from 'node:crypto';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const WWW = 'https://www.7net.cc';
const FX = 'https://fx.7net.cc/fx';
const KS = 'https://ks.7net.cc/api';
const AES_KEY = 'septnet0000000000000000000000000';

const aes = (s) => {
  const c = createCipheriv('aes-256-ecb', Buffer.from(AES_KEY, 'utf8'), null);
  return Buffer.concat([c.update(Buffer.from(String(s), 'utf8')), c.final()]).toString('base64');
};

/* 进程内会话（不落盘、不记密码） */
const session = { ticket: '', cookie: '', at: 0, globalRole: 2, school: null };

function absorbCookies(res) {
  const jar = {};
  try {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const line of list) {
      const pair = String(line).split(';')[0];
      const i = pair.indexOf('=');
      if (i > 0) jar[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
    }
  } catch { /* 忽略 */ }
  if (!jar['7netticket']) {
    const raw = String((res.headers && res.headers.get && res.headers.get('set-cookie')) || '');
    const m = /7netticket=([^;]+)/.exec(raw);
    if (m) jar['7netticket'] = m[1];
  }
  return jar;
}

async function timedFetch(url, init, ms = 25000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctrl.signal, redirect: 'follow' }); }
  finally { clearTimeout(t); }
}

/* ---------------- 登录 ---------------- */
export async function loginQitian({ account, password }) {
  try {
    const body = new URLSearchParams({ phone: aes(account), password: aes(password) });
    const res = await timedFetch(WWW + '/User/Login', {
      method: 'POST',
      headers: {
        'User-Agent': UA,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: WWW + '/build/home/index/index.html',
      },
      body,
    });
    const js = await res.json().catch(() => ({}));
    if (js.status !== 200) {
      const bad = js.status === 403 || String(js.message || '').includes('密码');
      return { ok: false, code: bad ? 'BAD_PASSWORD' : 'LOGIN_FAILED', reason: js.message || ('status ' + js.status) };
    }
    const jar = absorbCookies(res);
    const ticket = jar['7netticket'] || '';
    if (!ticket) {
      return { ok: false, code: 'NO_TICKET', reason: '登录返回成功，但没拿到 7netticket（可能平台改了登录响应的跳转方式）', raw: { status: js.status, data: js.data } };
    }
    session.ticket = ticket;
    session.cookie = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
    session.at = Date.now();
    return { ok: true, code: 'OK', account, warning: js.warning || null };
  } catch (e) {
    return { ok: false, code: 'NETWORK', reason: '连不上七天网络：' + String((e && e.message) || e) };
  }
}

/* ---------------- 教师身份（App 接口，返回任教学科） ----------------
 * 网页 fx/User/Info 没有任教学科；教师 App 的 User/GetUserInfo（teacherapi）带回 data.teaching.subject / gradeName / 教材。
 * 该信息只用于“默认本次分析学科”，教师仍可在成绩分析界面手动选择其他已发布学科。
 */
const TEACHERAPI = 'https://teacherapi.7net.cc/api';
export async function fetchQitianTeacherProfile({ account, password }) {
  const headers = { 'User-Agent': 'okhttp/3.10.0', version: '3.3.4', 'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json' };
  try {
    const lr = await timedFetch(TEACHERAPI + '/User/Login', { method: 'POST', headers, body: JSON.stringify({ userCode: aes(account), password: aes(password) }) }, 15000);
    const lj = await lr.json().catch(() => ({}));
    const token = String((lj && lj.data && lj.data.token) || '');
    if (Number(lj.status) !== 200 || !token) return { ok: false, reason: (lj && lj.message) || ('teacherapi login ' + lj.status) };
    const ir = await timedFetch(TEACHERAPI + '/User/GetUserInfo', { method: 'POST', headers: { ...headers, token }, body: '{}' }, 15000);
    const ij = await ir.json().catch(() => ({}));
    const d = (ij && ij.data) || {};
    const t = d.teaching || {};
    return { ok: true, subject: String(t.subject || '').trim(), gradeName: String(t.gradeName || '').trim(), textbookName: String(t.textBookName || '').trim(), textbookPress: String(t.textBookPressName || '').trim(), schoolName: String(d.schoolName || '').trim() };
  } catch (e) { return { ok: false, reason: String((e && e.message) || e).slice(0, 160) }; }
}

/* ---------------- fx 通用调用 ---------------- */
async function fxCall(method, path, opts = {}) {
  if (!session.ticket) throw Object.assign(new Error('还没登录'), { code: 'NOT_LOGGED_IN' });
  const u = new URL(FX + '/' + path.replace(/^\/+/, ''));
  u.searchParams.set('token', session.ticket);
  u.searchParams.set('v', String(Date.now()));
  for (const [k, v] of Object.entries(opts.params || {})) u.searchParams.set(k, String(v));
  const init = {
    method,
    headers: {
      'User-Agent': UA,
      'Content-Type': 'application/json; charset=utf-8',
      Origin: 'https://fx.7net.cc',
      Referer: 'https://fx.7net.cc/',
    },
  };
  if (opts.body) init.body = JSON.stringify({ ...opts.body, token: session.ticket });
  const res = await timedFetch(u, init);
  if (res.status === 401) {
    session.ticket = '';
    throw Object.assign(new Error('七天网络登录已失效，请重新登录'), { code: 'EXPIRED' });
  }
  const js = await res.json().catch(() => ({}));
  if (js.status !== 200) throw Object.assign(new Error(js.message || ('fx ' + path + ' -> ' + js.status)), { code: js.status });
  return js.data;
}

/* ---------------- 考试列表 ---------------- */
export async function listQitianExams() {
  if (!session.ticket) return { ok: false, code: 'NOT_LOGGED_IN', reason: '还没登录。', exams: [] };
  try {
    const info = await fxCall('GET', 'User/Info');
    const roles = Array.isArray(info && info.GlobalRoles) ? info.GlobalRoles : [];
    session.globalRole = roles.length ? roles[0] : 2;

    const tenants = await fxCall('GET', 'User/TenantList', { params: { pageIndex: 1, pageSize: 50, codeOrName: '', globalRole: session.globalRole } });
    const school = (tenants && tenants.list && tenants.list[0]) || null;
    if (!school) return { ok: false, code: 'NO_SCHOOL', reason: '这个账号没有可进入的学校', exams: [] };
    session.school = school;
    await fxCall('POST', 'User/EntryTenant', { body: { code: school.Code, globalRole: session.globalRole } });

    const years = await fxCall('GET', 'ExamInfo/GetSchoolUpGradeList');
    const starts = (Array.isArray(years) ? years : []).map((y) => y.StartTime).filter(Boolean).sort();
    const ends = (Array.isArray(years) ? years : []).map((y) => y.EndTime).filter(Boolean).sort();
    const startTime = starts[0] || '2020-08-01';
    const endTime = ends[ends.length - 1] || new Date().toISOString().slice(0, 10);

    const exams = [];
    const seen = new Set();
    for (let page = 1; page <= 10; page++) {
      const d = await fxCall('POST', 'ExamInfo/List', {
        body: { pageIndex: page, pageSize: 100, examName: '', grade: '', examType: '', startTime, endTime },
      });
      const list = (d && d.list) || [];
      for (const e of list) {
        const id = e.Guid;
        if (!id || seen.has(id)) continue;
        seen.add(id);
        exams.push({
          examGuid: String(id),
          examName: String(e.Name || ''),
          gradeName: String(e.Grade || ''),
          gradeCode: String(e.GradeCode || ''),
          createdTime: String(e.PublishTime || ''),
          subjects: Array.isArray(e.PublishKms) ? e.PublishKms : [],
        });
      }
      if (!list.length || page * 100 >= Number(d.total || 0)) break;
    }
    exams.sort((a, b) => String(b.createdTime).localeCompare(String(a.createdTime)));
    return { ok: true, exams, school: { code: school.Code, name: school.Name }, user: String((info && info.Name) || '') };
  } catch (e) {
    return { ok: false, code: e.code || 'ERROR', reason: String((e && e.message) || e), exams: [] };
  }
}

/* ---------------- 某场考试的班级成绩 ---------------- */
export async function fetchQitianScores({ examGuid, km }) {
  if (!session.ticket) throw Object.assign(new Error('还没登录'), { code: 'NOT_LOGGED_IN' });
  const rules = await fxCall('POST', 'ExamInfo/ExamInfoRuleList', { body: { examGuid: examGuid } });
  const rule = (rules && rules.list && rules.list[0]) || null;
  const ruleGuid = rule ? String(rule.RuleGuid || '') : '';

  const rows = [];
  const seen = new Set();
  for (let page = 1; page <= 30; page++) {
    const d = await fxCall('POST', 'ComprehensiveScore/ComprehensiveScoreListV2', {
      body: {
        Km: km, Schooles: [], Classes: [], ClassType: 2, StudentNameOrCode: '',
        SelectCombination: -1, PageIndex: page, PageSize: 200,
        ExamGuid: examGuid, RuleGuid: ruleGuid, OrderBy: '',
      },
    });
    const t = (d && d.Table) || {};
    const items = t.Items || [];
    for (const it of items) {
      const code = String(it.StudentCode || '');
      if (!code || seen.has(code)) continue;
      seen.add(code);
      const kmItem = (it.JiFenKmItems || []).find((x) => x.Km === km) || {};
      const raw = kmItem.OriginalScoreText != null ? kmItem.OriginalScoreText : kmItem.PaperScoreText;
      rows.push({
        studentCode: code,
        studentName: String(it.StudentName || ''),
        className: String(it.ClassName || ''),
        classId: String(it.ClassId || ''),
        score: Number(raw) || 0,
        scoreText: String(raw == null ? '' : raw),
        classRank: it.FirstOrgRankText || it.ClassRank || '',
        schoolRank: it.SecondOrgRankText || it.SchoolRank || '',
      });
    }
    if (!items.length || page * 200 >= Number(t.Total || 0)) break;
  }
  return { ruleGuid, rows, classNameSet: Array.from(new Set(rows.map((r) => r.className))) };
}

/** 学生答题卡拼版图（fx 水印版，原样回传 URL，别改 x-oss-process） */
export async function fetchPaperImages({ examGuid, km, studentCode }) {
  if (!session.ticket) throw Object.assign(new Error('还没登录'), { code: 'NOT_LOGGED_IN' });
  const ruCode = session.school && session.school.Code ? String(session.school.Code) : '';
  const d = await fxCall('POST', 'ComprehensiveScore/StudentPaperImages', {
    body: { examRuCode: ruCode, examGuid: examGuid, Km: km || '数学', StudentCode: String(studentCode) },
  });
  return (d && d.Papers) || [];
}

export function qitianState() {
  return { loggedIn: !!session.ticket, at: session.at, school: session.school };
}


/* ---------------- 小题分析（每题 × 每班 得分率，聚合口径） ---------------- */
async function examRuleGuid(examGuid) {
  try {
    const d = await fxCall('POST', 'ExamInfo/ExamInfoRuleList', { body: { examGuid } });
    const lst = (d && d.list) || [];
    if (lst.length) return String(lst[0].RuleGuid || lst[0].Guid || '');
  } catch (e) { /* 忽略 */ }
  return '';
}

/** 拉「小题分析」：返回 { exam, items, stats:{班级:{题号:{avg,rate}}}, students } */
export async function fetchItemStats({ km = '数学', examName = '期中', examGuid = '', noConverted = true } = {}) {
  if (!session.ticket) return { ok: false, code: 'NOT_LOGGED_IN', reason: '还没登录七天网络' };
  try {
    const list = await listQitianExams();
    const all = (list && list.exams) || [];
    let exam = null;
    if (examGuid) exam = all.find((e) => e.examGuid === examGuid) || null;
    if (!exam) {
      const cands = all.filter((e) => (!noConverted || !/折合/.test(String(e.examName || '')))
        && String(e.examName || '').includes(String(examName || '')));
      exam = cands[0] || null;
    }
    if (!exam) return { ok: false, reason: '平台上没找到匹配的考试' };

    const rule = await examRuleGuid(exam.examGuid);
    const students = [];
    for (let page = 1; page <= 30; page += 1) {
      const d = await fxCall('POST', 'ComprehensiveScore/ComprehensiveScoreListV2', {
        body: {
          Km: km, Schooles: [], Classes: [], ClassType: 2, StudentNameOrCode: '',
          SelectCombination: '', PageIndex: page, PageSize: 200,
          ExamGuid: exam.examGuid, RuleGuid: rule, OrderBy: '',
        },
      });
      const table = (d && d.Table) || {};
      const items = table.Items || [];
      for (const it of items) {
        let total = null;
        const arrs = [].concat(it.JiFenKmItems || [], it.NoJiFenKmItems || []);
        for (const a of arrs) {
          if (String(a.Km) === km) {
            const n = Number(String(a.OriginalScoreText || a.PaperScoreText || '').replace(/[^\d.-]/g, ''));
            total = Number.isFinite(n) ? n : null;
            break;
          }
        }
        students.push({ id: String(it.StudentCode || ''), name: it.StudentName || '', class: it.ClassName || '', total });
      }
      if (!items.length || page * 200 >= (table.Total || 0)) break;
    }

    const sq = await fxCall('POST', 'WebPaperAnalysis/SmallQuestionAnalysis', {
      body: { ExamGuid: exam.examGuid, Km: km, RuleGuid: rule },
    });
    const t = (sq && sq.Table) || {};
    const heads = (t.Headers || []).map((h) => String(h.Title || ''));
    const classCols = heads.slice(6);
    const rows = t.Items || [];
    const items = [];
    const stats = {};
    for (const r of rows) {
      const rawNo = String(r.Th || '');
      const no = rawNo.replace(/^[一二三四五六七八九十]\./, '');
      const full = Number(r.FullScore) || 0;
      const type = String(r.ItemType || '').includes('单选') ? '选择' : (no.includes('-') || full <= 5 ? '填空' : '解答');
      items.push({ no, full, type, topic: type + '题' });
      const cells = r.ThItems || [];
      if (!cells.length) continue;
      stats['全校'] = stats['全校'] || {};
      stats['全校'][no] = { avg: cells[0].Avg, rate: (Number(cells[0].Rate) || 0) / 100 };
      classCols.forEach((cls, i) => {
        if (cls === '全校' || i + 1 >= cells.length) return;
        const c = cells[i + 1];
        stats[cls] = stats[cls] || {};
        stats[cls][no] = { avg: c.Avg, rate: (Number(c.Rate) || 0) / 100 };
      });
    }
    return {
      ok: true, exam: exam.examName, examGuid: exam.examGuid, km,
      items, stats, students,
      classes: Object.keys(stats).filter((x) => x !== '全校'),
    };
  } catch (e) {
    return { ok: false, reason: String((e && e.message) || e).slice(0, 160) };
  }
}
