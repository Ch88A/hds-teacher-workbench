// HDS 教师工作台：官方发布文件完整性校验（SHA-256 + Ed25519 官方签名 + 禁止私自新增运行时文件）
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, verify } from 'node:crypto';

/* 开发者私钥仅保存在工作区外，不随插件/仓库发布；用户无法重签被修改的 integrity.json。 */
const OFFICIAL_INTEGRITY_PUBLIC_KEY = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA44bOS9emw5U1JFE5pawhOiaRkPY0fPI2bN1fQGSXCgw=\n-----END PUBLIC KEY-----\n";
const ALLOWED_EXTRA_FILES = new Set(['integrity.json', 'integrity.sig', '.gitignore', 'CLIENT_SPLIT_DESIGN.md', 'MAINTENANCE.md', 'VERSION', '.DS_Store', 'Thumbs.db']);
const IGNORED_DIRS = new Set(['.git', '.github', 'node_modules', 'test', '__pycache__']);

export function checkOfficialIntegrity(dir, version) {
  const checkedAt = new Date().toISOString();
  try {
    const manifestBuf = readFileSync(join(dir, 'integrity.json'));
    let mfRaw = null; try { mfRaw = JSON.parse(manifestBuf.toString('utf8')); } catch { /* 签名后会报错 */ }
    let sigOk = false;
    try {
      const sigTxt = readFileSync(join(dir, 'integrity.sig'), 'utf8').trim();
      const sig = Buffer.from(sigTxt, 'base64');
      sigOk = sig.length > 0 && verify(null, manifestBuf, OFFICIAL_INTEGRITY_PUBLIC_KEY, sig);
    } catch { sigOk = false; }
    if (!sigOk) return { ok: false, signatureOk: false, changed: [], missing: [], extra: [], version: String((mfRaw && mfRaw.version) || ''), checkedAt, reason: '官方签名校验失败：安装清单被替换或未由开发者签名，已暂停使用。' };
    const mf = mfRaw;
    const files = (mf && mf.files && typeof mf.files === 'object') ? mf.files : {};
    const changed = []; const missing = []; const extra = [];
    for (const rel of Object.keys(files)) {
      try {
        let buf = readFileSync(join(dir, rel));
        if (rel === 'package.json') buf = Buffer.from(buf.toString('utf8').replace(/\s+$/, ''), 'utf8');
        const got = createHash('sha256').update(buf).digest('hex');
        if (got !== String(files[rel]).toLowerCase()) changed.push(rel);
      } catch { missing.push(rel); }
    }
    /* 防止在官方插件目录内偷偷塞入新文件来扩展功能；仓库/测试/缓存目录不属于运行时插件内容。 */
    const walk = (d, rel) => {
      let ents = []; try { ents = readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        if (e.isDirectory()) { if (!IGNORED_DIRS.has(e.name)) walk(join(d, e.name), rel ? rel + '/' + e.name : e.name); continue; }
        if (!e.isFile()) continue;
        const r = rel ? rel + '/' + e.name : e.name;
        if (!Object.prototype.hasOwnProperty.call(files, r) && !ALLOWED_EXTRA_FILES.has(r)) extra.push(r);
      }
    };
    try { walk(dir, ''); } catch { /* 遍历异常不会让校验通过 */ }
    const verOk = String(mf && mf.version || '') === String(version || '');
    const ok = sigOk && changed.length === 0 && missing.length === 0 && extra.length === 0 && verOk;
    return { ok, signatureOk: sigOk, changed: changed.slice(0, 20), missing: missing.slice(0, 20), extra: extra.slice(0, 20), version: String(mf && mf.version || ''), checkedAt, reason: ok ? '' : '安装文件与官方发布包不一致（检测到本地改动或未经授权的缓存/新增文件），工作台已暂停使用。' };
  } catch (e) {
    return { ok: false, signatureOk: false, changed: [], missing: ['integrity.json'], extra: [], version: '', checkedAt, reason: '缺少或损坏官方校验清单 integrity.json / integrity.sig' };
  }
}
