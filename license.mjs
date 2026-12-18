/* HDS教师工作台 · 离线许可证验证（Ed25519）。私钥不在插件内，绝不随发行包分发。 */
import { createPublicKey, verify, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, hostname, userInfo } from 'node:os';
import { execFileSync } from 'node:child_process';

export const LICENSE_PRODUCT = 'my-workbench';
export const LICENSE_VERSION = 1;
export const LICENSE_PREFIX = 'MWB1';
export const LICENSE_PUBLIC_KEY_PEM = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAtiK8NIvOAILww4dGz10IQ4/Nv5MFWYj15bCOysPcgeo=\n-----END PUBLIC KEY-----\n";
let machineCache = '';
export function machineCode() {
  if (machineCache) return machineCache;
  let raw = '';
  try {
    const reg = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
    const out = execFileSync(existsSync(reg) ? reg : 'reg.exe', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    const m = /MachineGuid\s+REG_\w+\s+([0-9a-fA-F-]{36})/.exec(out);
    if (m) raw = m[1];
  } catch { /* 注册表读不到时用主机名+用户名作次选机器标识 */ }
  if (!raw) { try { raw = hostname() + '|' + userInfo().username; } catch { raw = 'unknown'; } }
  const h = createHash('sha256').update('my-workbench-license-machine-v1|' + raw).digest('hex').slice(0, 16).toUpperCase();
  machineCache = 'MW-' + (h.match(/.{1,4}/g) || []).join('-');
  return machineCache;
}

export function verifyLicenseKey(key, opts) {
  const text = String(key || '').trim();
  if (!text) return { valid: false, code: 'EMPTY', reason: '请输入授权密钥' };
  if (text.length > 8192) return { valid: false, code: 'TOO_LONG', reason: '授权密钥格式不对' };
  const parts = text.split('.');
  if (parts.length !== 3 || parts[0] !== LICENSE_PREFIX) return { valid: false, code: 'FORMAT', reason: '授权密钥格式不对' };
  let payload; let sig;
  try { payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); sig = Buffer.from(parts[2], 'base64url'); }
  catch { return { valid: false, code: 'FORMAT', reason: '授权密钥格式不对' }; }
  try {
    const ok = verify(null, Buffer.from(parts[1], 'utf8'), createPublicKey(LICENSE_PUBLIC_KEY_PEM), sig);
    if (!ok) return { valid: false, code: 'BAD_SIGNATURE', reason: '授权密钥无效（签名校验失败）' };
  } catch { return { valid: false, code: 'BAD_SIGNATURE', reason: '授权密钥无效（签名校验失败）' }; }
  if (!payload || payload.v !== LICENSE_VERSION || payload.product !== LICENSE_PRODUCT || typeof payload.id !== 'string' || !payload.id.trim()) return { valid: false, code: 'WRONG_PRODUCT', reason: '这不是本工作台的授权密钥' };
  const mc = (opts && opts.machineCode) || machineCode();
  if (payload.machine && String(payload.machine).toUpperCase() !== String(mc).toUpperCase()) return { valid: false, code: 'WRONG_MACHINE', reason: '此密钥不是发给这台电脑的，请复制本机机器码重新申请' };
  if (payload.expiresAt) {
    const exp = Date.parse(payload.expiresAt);
    if (!Number.isFinite(exp)) return { valid: false, code: 'BAD_EXPIRY', reason: '授权密钥格式不对（有效期无效）' };
    if (Date.now() > exp) return { valid: false, code: 'EXPIRED', reason: '授权已过期，请联系平台创始人续期' };
  }
  return { valid: true, code: 'OK', id: String(payload.id), holder: String(payload.holder || ''), plan: String(payload.plan || 'standard'), issuedAt: String(payload.issuedAt || ''), expiresAt: String(payload.expiresAt || ''), machineBound: !!payload.machine, machineCode: mc };
}

export function licenseDir() {
  return process.env.MY_WORKBENCH_LICENSE_DIR ? String(process.env.MY_WORKBENCH_LICENSE_DIR) : join(homedir(), '.my-workbench');
}
export function licenseFile() { return join(licenseDir(), 'license.json'); }
export function readStoredLicenseKey() {
  try { const j = JSON.parse(readFileSync(licenseFile(), 'utf8')); return String((j && j.key) || '').trim(); } catch { return ''; }
}
export function getLicenseStatus() {
  const mc = machineCode();
  const key = readStoredLicenseKey();
  if (!key) return { valid: false, required: true, code: 'LICENSE_REQUIRED', reason: '尚未激活。请输入授权密钥。', machineCode: mc };
  const v = verifyLicenseKey(key, { machineCode: mc });
  if (!v.valid) return { valid: false, required: true, code: v.code, reason: v.reason, machineCode: mc };
  return { valid: true, required: false, code: 'OK', id: v.id, holder: v.holder, plan: v.plan, issuedAt: v.issuedAt, expiresAt: v.expiresAt, machineBound: v.machineBound, machineCode: mc };
}
export function saveStoredLicenseKey(key) {
  const v = verifyLicenseKey(key, { machineCode: machineCode() });
  if (!v.valid) return v;
  const dir = licenseDir(); mkdirSync(dir, { recursive: true });
  const file = licenseFile(); const tmp = file + '.tmp-' + process.pid;
  writeFileSync(tmp, JSON.stringify({ key: String(key).trim(), activatedAt: new Date().toISOString() }), { encoding: 'utf8', mode: 0o600 });
  try { renameSync(tmp, file); } finally { try { if (existsSync(tmp)) rmSync(tmp, { force: true }); } catch { /* 忽略 */ } }
  return v;
}
