// 发布前静态检查：语法、版本一致性、integrity 清单、关键文件。
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let fail = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail += 1; };
for (const f of readdirSync(root).filter((n) => /^client(?:\.[A-Za-z0-9._-]+)?\.js$/.test(n)).concat(['index.js', 'restart-helper.mjs', 'license.mjs'])) {
  const r = spawnSync(process.execPath, ['--check', join(root, f)], { encoding: 'utf8' });
  ok(r.status === 0, 'syntax ' + f + (r.status ? ' ' + (r.stderr || '').slice(0, 160) : ''));
}
const pj = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
ok(!!pj.version, 'package version exists'); ok(pj.version === pj.hdsOfficialVersion, 'version equals hdsOfficialVersion');
ok(Array.isArray(pj.files) && pj.files.includes('integrity.json'), 'integrity.json is packed');
ok(!!pj.scripts && !!pj.scripts.test && !!pj.scripts.check, 'test/check scripts exist');
for (const f of ['integrity.json', 'prep-toc.json', 'prep-briefs.json', 'prep-book-index.json', 'restart-helper.mjs']) ok(existsSync(join(root, f)), 'required file ' + f);
let mf = null; try { mf = JSON.parse(readFileSync(join(root, 'integrity.json'), 'utf8')); } catch (e) { ok(false, 'integrity.json readable'); }
if (mf) {
  ok(mf.version === pj.version, 'integrity version matches package');
  let bad = 0, missing = 0;
  for (const [rel, h] of Object.entries(mf.files || {})) {
    try { let buf = readFileSync(join(root, rel)); if (rel === 'package.json') buf = Buffer.from(buf.toString('utf8').replace(/\s+$/, ''), 'utf8'); if (createHash('sha256').update(buf).digest('hex') !== h) bad += 1; } catch (e) { missing += 1; }
  }
  ok(bad === 0, 'integrity hashes match (' + Object.keys(mf.files || {}).length + ' files)');
  ok(missing === 0, 'integrity files all present');
}
const { checkOfficialIntegrity } = await import('../integrity.mjs');
const ig = checkOfficialIntegrity(root, pj.version);
ok(!!ig && ig.ok === true, 'official Ed25519 signature, file hashes and no unauthorized extra files');
if (!ig || !ig.ok) console.log('  integrity detail: ', JSON.stringify({ signatureOk: ig && ig.signatureOk, changed: ig && ig.changed, missing: ig && ig.missing, extra: ig && ig.extra, reason: ig && ig.reason }).slice(0, 1200));

const readme = readFileSync(join(root, 'README.md'), 'utf8');
ok(readme.includes(pj.version), 'README mentions current version');
console.log(fail ? '\nRELEASE CHECK FAILED' : '\nRELEASE CHECK PASSED');
process.exit(fail ? 1 : 0);