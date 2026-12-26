// HDS 教师工作台：我有话说 —— 按机器码查询 GitHub Issue 和开发者回复
export async function fetchFeedbackThread(mc0) {
  const mc = String(mc0 || '').trim().slice(0, 100);
  if (!mc) return { ok: true, found: false, reason: '还没读取到机器码' };
  const hdr = { 'User-Agent': 'hds-teacher-workbench-feedback', Accept: 'application/vnd.github+json' };
  let issue = null;
  try {
    const sr = await fetch('https://api.github.com/search/issues?q=' + encodeURIComponent('repo:H-LOVE-C/hds-teacher-workbench "' + mc + '"') + '&sort=created&order=desc&per_page=5', { headers: hdr, signal: AbortSignal.timeout(15000) });
    if (sr.ok) { const sj = await sr.json(); const arr = Array.isArray(sj.items) ? sj.items : []; issue = arr.find((x) => !x.pull_request && /\[我有话说\]/.test(String(x.title || ''))) || arr.find((x) => !x.pull_request) || null; }
  } catch { /* 搜索失败再走列表 */ }
  if (!issue) {
    try {
      const lr = await fetch('https://api.github.com/repos/H-LOVE-C/hds-teacher-workbench/issues?state=all&sort=created&direction=desc&per_page=100', { headers: hdr, signal: AbortSignal.timeout(15000) });
      if (lr.ok) { const arr = await lr.json(); issue = (Array.isArray(arr) ? arr : []).find((x) => !x.pull_request && (String(x.title || '').includes(mc) || String(x.body || '').includes(mc))) || null; }
    } catch { /* 忽略 */ }
  }
  if (!issue) return { ok: true, found: false };
  let comments = [];
  try {
    const cr = await fetch('https://api.github.com/repos/H-LOVE-C/hds-teacher-workbench/issues/' + issue.number + '/comments?per_page=50', { headers: hdr, signal: AbortSignal.timeout(15000) });
    if (cr.ok) { const arr = await cr.json(); comments = (Array.isArray(arr) ? arr : []).slice(-12).map((c) => ({ author: String((c.user && c.user.login) || ''), body: String(c.body || '').slice(0, 2000), createdAt: String(c.created_at || ''), isDeveloper: String((c.user && c.user.login) || '').toLowerCase() === 'ch88a' })); }
  } catch { /* 忽略 */ }
  return { ok: true, found: true, issue: { number: issue.number, title: String(issue.title || ''), url: String(issue.html_url || ''), state: String(issue.state || ''), createdAt: String(issue.created_at || '') }, comments };
}
