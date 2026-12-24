/* HDS 教师工作台：重启安装助手（独立进程，不属于被替换的插件）。
 * 用户点「自动重启 DSH 并安装」后，后端把安装包/校验/路径交给我们。
 * 我们等待界面收下响应，再关闭当前 DSH；安装新包后重新启动 DSH。
 * 不要在 DSH 还运行、旧插件仍在 HMR 树里时 removeBundle→installBundle：
 * 那会在安装完成前让插件入口消失。这个助手只改退出后的 profile。
 */
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join, delimiter } from 'node:path';
import { pathToFileURL } from 'node:url';

const job = JSON.parse(process.argv[2] || '{}');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function log(line) { try { appendFileSync(job.logFile, '[' + new Date().toISOString() + '] ' + line + '\n'); } catch { /* 日志不可写不影响安装 */ } }
function alive(pid) { try { if (!pid) return false; process.kill(pid, 0); return true; } catch { return false; } }
function writeState(patch) {
  try {
    let st = {};
    try { st = JSON.parse(readFileSync(job.stateFile, 'utf8')); } catch { /* new state */ }
    writeFileSync(job.stateFile, JSON.stringify(Object.assign({ ok: true }, st, patch)));
  } catch (e) { log('state write failed: ' + String(e && e.message || e)); }
}
function consoleDshProcesses() {
  try {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', "Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne " + process.pid + " } | Select-Object -ExpandProperty Id"], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
    return String(r.stdout || '').split(/\s+/).map(Number).filter((n) => n && n !== process.pid);
  } catch { return []; }
}
async function waitUntil(predicate, ms) { const until = Date.now() + ms; while (Date.now() < until) { if (predicate()) return true; await sleep(150); } return predicate(); }
async function main() {
  log('helper started v' + job.version + ' (pid ' + process.pid + ')');
  if (job.simulate) {
    log('simulation: skipping process stop');
  } else {
  await sleep(1400); /* 让 HTTP 响应与『正在重启』提示先回到界面 */
  try { process.kill(job.mainPid, 'SIGKILL'); } catch (e) { log('kill main: ' + String(e && e.message || e)); }
  await sleep(500);
  try { if (alive(job.hostPid)) process.kill(job.hostPid, 'SIGKILL'); } catch (e) { log('kill host: ' + String(e && e.message || e)); }
  /* main 被杀后退出可能较慢。必须等 DSH 真正全都退出，避免 pnpm 正在改文件时旧进程还在读。 */
  let others = [];
  for (let i = 0; i < 80; i += 1) {
    others = consoleDshProcesses();
    if (!others.length) break;
    await sleep(250);
  }
  if (others.length) { for (const pid of others) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } await sleep(500); }
  log('all DSH processes exited: ' + (!consoleDshProcesses().length));
  }
  let error = '';
  try {
    if (!existsSync(job.file)) throw new Error('安装包不存在：' + job.file);

    log('running DSH plugin add: ' + job.file);
    /* 用 DSH 自己的桌面插件管理通道（manageDesktopProfile 只允许 Electron 宿主调用），
     * 而不是直接调用 pnpm：它会把新 bundle 写进 profile 的启用列表并做兼容性判断。 */
    const exe = job.exe;
    const pm = job.pnpmPath ? { command: exe, args: ['--expose-internals', job.pnpmPath], env: { ELECTRON_RUN_AS_NODE: '1', DSH_DESKTOP_NODE_EXECUTABLE: exe, PATH: (job.nodeBin ? job.nodeBin + delimiter : '') + (process.env.PATH || '') } } : undefined;
    process.argv = [exe, 'dsh', 'plugin', '--profile', job.profileName, 'add', job.file];
    const chunks = []; const so = process.stdout.write; const se = process.stderr.write;
    try {
      process.stdout.write = (chunk) => { chunks.push(String(chunk)); return true; };
      process.stderr.write = (chunk) => { chunks.push(String(chunk)); return true; };
      const m = await import(pathToFileURL(job.cli).href);
      await m.runCli({ manageDesktopProfile: true, ...(pm ? { packageManager: pm } : {}) });
    } finally { process.stdout.write = so; process.stderr.write = se; }
    log('cli output: ' + chunks.join('').slice(-4000));
    if (process.exitCode) { const code = process.exitCode; process.exitCode = 0; throw new Error('dsh plugin add failed with exit ' + code); }
    const pkgFile = join(job.profileDir, 'package.json');
    const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
    const deps = pkg.dependencies || {};
    const name = job.expectedName;
    if (!Object.prototype.hasOwnProperty.call(deps, name)) throw new Error('安装后 profile 中没有找到 ' + name + ' 依赖');
    /* pnpm add 会按包名新建/更新依赖；旧版如果是从别名 my-workbench 安装的，去掉它的选择，避免一个面板装两份。 */
    const sel = pkg.dsh && pkg.dsh.profile && Array.isArray(pkg.dsh.profile.bundles) ? pkg.dsh.profile.bundles : [];
    const cleaned = sel.filter((x) => x !== job.bundleName || x === name);
    if (!cleaned.includes(name)) cleaned.push(name);
    pkg.dsh = pkg.dsh || {}; pkg.dsh.profile = pkg.dsh.profile || {}; pkg.dsh.profile.bundles = cleaned;
    if (job.bundleName && job.bundleName !== name && pkg.dependencies) { /* 旧依赖留着无危害；不删除，避免修改 pnpm 锁之外的状态 */ }
    writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n');
    const installedPackage = JSON.parse(readFileSync(join(job.profileDir, 'node_modules', name, 'package.json'), 'utf8'));
    if (String(installedPackage.version) !== String(job.version)) throw new Error('安装后的版本是 ' + installedPackage.version + '，不是 ' + job.version);
    log('installed ' + name + ' ' + installedPackage.version + ', bundle enabled');
    writeState({ state: 'done', phase: 'done', message: '已升级到 v' + job.version + '，正在刷新…', installedVersion: job.version, bundleName: name, application: 'applied', error: '', restartFinishedAt: new Date().toISOString() });
  } catch (e) {
    error = String(e && e.message || e);
    log('install failed: ' + error);
    writeState({ state: 'error', phase: 'error', message: '重启安装没有完成', error: error.slice(0, 800) });
  }
  if (job.simulate) { log('simulation: relaunch skipped'); return; }
  try {
    const child = spawn(job.exe, [], { detached: true, stdio: 'ignore', windowsHide: false, cwd: job.profileDir });
    child.on('error', (e) => log('relaunch error: ' + String(e && e.message || e)));
    child.unref();
    log('relaunch requested');
  } catch (e) { log('relaunch threw: ' + String(e && e.message || e)); }
}
main().catch((e) => { log('helper fatal: ' + String(e && e.message || e)); process.exitCode = 1; });
