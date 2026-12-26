// HDS 教师工作台：官方发布文件完整性校验
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
export function checkOfficialIntegrity(dir, version) {
  try {
    const mf = JSON.parse(readFileSync(join(dir, 'integrity.json'), 'utf8'));
    const files = (mf && mf.files && typeof mf.files === 'object') ? mf.files : {};
    const changed = []; const missing = [];
    for (const rel of Object.keys(files)) {
      try {
        let buf = readFileSync(join(dir, rel));
        if (rel === 'package.json') buf = Buffer.from(buf.toString('utf8').replace(/\s+$/, ''), 'utf8');
        const got = createHash('sha256').update(buf).digest('hex');
        if (got !== String(files[rel]).toLowerCase()) changed.push(rel);
      } catch { missing.push(rel); }
    }
    const verOk = String(mf && mf.version || '') === String(version || '');
    const ok = changed.length === 0 && missing.length === 0 && verOk;
    return { ok, changed: changed.slice(0, 20), missing: missing.slice(0, 20), version: String(mf && mf.version || ''), checkedAt: new Date().toISOString(), reason: ok ? '' : '安装文件与官方发布包不一致，已暂停使用' };
  } catch (e) {
    return { ok: false, changed: [], missing: ['integrity.json'], version: '', checkedAt: new Date().toISOString(), reason: '缺少或损坏官方校验清单 integrity.json' };
  }
}
