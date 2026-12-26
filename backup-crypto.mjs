// HDS 教师工作台：口令备份信封（scrypt + AES-256-GCM）
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
export const BACKUP_FORMAT = 'my-workbench-portable-backup';
export function deriveBackupKey(password, salt) { return scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }); }
export function sealBackup(payload, password, opts) {
  const o = opts || {}; const salt = randomBytes(16); const iv = randomBytes(12); const key = deriveBackupKey(password, salt);
  const cipher = createCipheriv('aes-256-gcm', key, iv); cipher.setAAD(Buffer.from('my-workbench-backup|v1', 'utf8'));
  const ct = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(payload), 'utf8')), cipher.final()]);
  return JSON.stringify({ format: BACKUP_FORMAT, version: 1, kdf: 'scrypt', n: 16384, r: 8, p: 1, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: ct.toString('base64'), createdAt: o.createdAt || new Date().toISOString(), appVersion: o.appVersion || '' });
}
export function openBackup(text, password) {
  let env = null; try { env = JSON.parse(String(text || '')); } catch { throw new Error('这不是工作台备份文件'); }
  if (!env || env.format !== BACKUP_FORMAT || env.version !== 1) throw new Error('备份文件格式不支持');
  if (!password) throw new Error('请输入备份口令');
  const salt = Buffer.from(String(env.salt || ''), 'base64'); const iv = Buffer.from(String(env.iv || ''), 'base64'); const tag = Buffer.from(String(env.tag || ''), 'base64');
  if (salt.length < 8 || iv.length !== 12 || tag.length !== 16) throw new Error('备份文件损坏');
  const key = deriveBackupKey(password, salt);
  try { const d = createDecipheriv('aes-256-gcm', key, iv); d.setAAD(Buffer.from('my-workbench-backup|v1', 'utf8')); d.setAuthTag(tag); const pt = Buffer.concat([d.update(Buffer.from(String(env.data || ''), 'base64')), d.final()]); return JSON.parse(pt.toString('utf8')); } catch { throw new Error('口令不对，或备份已被改动'); }
}
