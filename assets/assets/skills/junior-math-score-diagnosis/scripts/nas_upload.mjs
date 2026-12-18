// 飞牛 fnOS 错题库自动上传（Edge headless + CDP）
// node nas_upload.mjs --src <目录> [--exam 考试名] [--user 账号] [--pass 密码] [--dry-run]
// 未登录时依次尝试：--user/--pass → 环境变量 → .nas_credentials.json → 交互询问
// 退出码：0 成功；2 需要登录；3 账号或密码错误；1 其他错误
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const argv = process.argv.slice(2);
const arg = (k, d = "") => {
  const i = argv.indexOf(`--${k}`);
  if (i < 0) return d;
  const v = argv[i + 1];
  return v && !v.startsWith("--") ? v : d;
};
const flag = (k) => argv.includes(`--${k}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SRC = arg("src");
const EXAM = arg("exam");
const USER = arg("user") || process.env.NAS_USER || "";
const PASS = arg("pass") || process.env.NAS_PASS || "";
const PROFILE = arg("profile", path.join(process.env.TEMP || ".", "dsh-nas-profile"));
const PORT = Number(arg("port", "9222"));
const DRY = flag("dry-run");
const BASE = "https://nas.huashi168.cn";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const CRED_FILE = path.join(HERE, ".nas_credentials.json");

if (!SRC || !fs.existsSync(SRC)) { console.error("缺少 --src 或目录不存在:", SRC); process.exit(1); }

// ---------- CDP ----------
async function alive() { try { return (await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok; } catch { return false; } }
async function ensureBrowser() {
  if (await alive()) return;
  const cands = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe"];
  const exe = cands.find((p) => fs.existsSync(p));
  if (!exe) throw new Error("找不到 Edge/Chrome");
  fs.mkdirSync(PROFILE, { recursive: true });
  const child = spawn(exe, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
    "--ignore-certificate-errors", "--no-first-run", "--disable-blink-features=AutomationControlled", "about:blank"],
    { detached: true, stdio: "ignore" });
  child.unref();
  for (let i = 0; i < 40; i++) { await sleep(500); if (await alive()) return; }
  throw new Error("浏览器启动超时");
}
async function connect() {
  const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const mid = ++id; pending.set(mid, { resolve, reject }); ws.send(JSON.stringify({ id: mid, method, params, sessionId }));
  });
  return { send };
}
async function openPage(cdp, url) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const s = (m, p) => cdp.send(m, p, sessionId);
  await s("Page.enable"); await s("Runtime.enable"); await s("DOM.enable");
  await s("Page.navigate", { url });
  await sleep(6000);
  const page = { s, targetId };
  page.eval = async (expr) => {
    const r = await s("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result.value;
  };
  return page;
}
async function closePage(cdp, page) { try { await cdp.send("Target.closeTarget", { targetId: page.targetId }); } catch {} }

// ---------- 页面动作 ----------
const clickText = (page, name) => page.eval(`
(() => { const el = Array.from(document.querySelectorAll('div,span,button,td,a,li'))
  .find(e => (e.innerText||'').trim() === ${JSON.stringify(name)} && e.offsetParent !== null);
  if (!el) return 'notfound'; el.click(); return 'ok'; })()`);
const dblText = (page, name) => page.eval(`
(() => { const el = Array.from(document.querySelectorAll('div,span,td'))
  .find(e => (e.innerText||'').trim() === ${JSON.stringify(name)} && e.offsetParent !== null);
  if (!el) return 'notfound';
  for (const t of ['mousedown','mouseup','click','mousedown','mouseup','click','dblclick'])
    el.dispatchEvent(new MouseEvent(t, {bubbles:true, cancelable:true, view:window, detail: t==='dblclick'?2:1}));
  return 'ok'; })()`);
const text = (page) => page.eval("document.body.innerText");
const has = async (page, t) => (await text(page)).includes(t);

async function typeInto(page, sel, value) {
  const r = await page.eval(`(() => { const e=document.querySelector(${JSON.stringify(sel)}); const x=e.getBoundingClientRect(); return {x:x.x+x.width/2,y:x.y+x.height/2}; })()`);
  for (const type of ["mousePressed", "mouseReleased"]) { await page.s("Input.dispatchMouseEvent", { type, x: r.x, y: r.y, button: "left", clickCount: 1 }); await sleep(60); }
  await page.s("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 });
  await page.s("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 });
  await page.s("Input.insertText", { text: value });
  await sleep(200);
}
async function login(page, user, pass) {
  await typeInto(page, "#username", user);
  await typeInto(page, "#password", pass);
  const r = await page.eval(`(() => { const b=document.querySelector('button[type=submit]'); const x=b.getBoundingClientRect(); return {x:x.x+x.width/2,y:x.y+x.height/2}; })()`);
  for (const type of ["mousePressed", "mouseReleased"]) { await page.s("Input.dispatchMouseEvent", { type, x: r.x, y: r.y, button: "left", clickCount: 1 }); await sleep(100); }
  await sleep(9000);
  return !(await page.eval("location.href")).includes("/login");
}
async function ensureFolder(page, name) {
  const exists = async () => page.eval(`Array.from(document.querySelectorAll('div,span,td')).some(e => (e.innerText||'').trim() === ${JSON.stringify(name)} && e.offsetParent !== null)`);
  if (await exists()) return true;
  if ((await clickText(page, "新建文件夹")) !== "ok") return false;
  await sleep(1200);
  await page.eval(`
  (() => { const c = Array.from(document.querySelectorAll('input')).filter(e => e.type==='text' && e.offsetParent!==null);
    const inp = c.find(e => (e.placeholder||'').includes('文件夹名称')) || c[c.length-1];
    if (!inp) return 'no';
    const d = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
    d.call(inp, ${JSON.stringify(name)});
    inp.dispatchEvent(new Event('input',{bubbles:true})); inp.dispatchEvent(new Event('change',{bubbles:true}));
    return 'ok'; })()`);
  await sleep(400);
  await page.eval(`(() => { const b=Array.from(document.querySelectorAll('button')).find(e=>(e.innerText||'').trim()==='确定' && e.offsetParent!==null); if(!b) return 'no'; b.click(); return 'ok'; })()`);
  await sleep(3000);
  return exists();
}
async function uploadFiles(page, files) {
  if ((await clickText(page, "上传")) !== "ok") return "no-upload";
  await sleep(1200);
  await clickText(page, "上传文件");
  await sleep(800);
  const { root } = await page.s("DOM.getDocument", { depth: -1 });
  const { nodeId } = await page.s("DOM.querySelector", { nodeId: root.nodeId, selector: "input[type=file]" });
  if (!nodeId) return "no-input";
  await page.s("DOM.setFileInputFiles", { files, nodeId });
  await page.eval(`(() => { document.querySelectorAll('input[type=file]').forEach(el => { el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); }); return true; })()`);
  await sleep(1500);
  if (await has(page, "同名文件处理")) { await clickText(page, "上传并覆盖"); await sleep(1000); }
  for (let i = 0; i < 80; i++) {
    await sleep(2000);
    if (!(await has(page, "将文件拖拽到此处"))) {
      await sleep(1500);
      return "ok";
    }
  }
  return "timeout";
}

// ---------- 凭据 ----------
function readCredFile() {
  try { const j = JSON.parse(fs.readFileSync(CRED_FILE, "utf8")); return { user: j.user || "", pass: j.pass || "" }; } catch { return { user: "", pass: "" }; }
}
async function askCred() {
  if (!process.stdin.isTTY) return { user: "", pass: "" };
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const q = (t) => new Promise((res) => rl.question(t, res));
  const user = (await q("NAS 登录账号：")).trim();
  const pass = (await q("NAS 登录密码：")).trim();
  rl.close();
  return { user, pass };
}

// ---------- 主流程 ----------
async function main() {
  const plan = [];
  for (const g of ["七年级错题库", "八年级错题库", "九年级错题库"]) {
    const d = path.join(SRC, g);
    if (fs.existsSync(d)) plan.push({ folder: g, files: fs.readdirSync(d).map((f) => path.join(d, f)) });
  }
  const ans = path.join(SRC, "答案");
  if (fs.existsSync(ans)) plan.push({ folder: "答案", files: fs.readdirSync(ans).map((f) => path.join(ans, f)) });
  const rootFiles = fs.readdirSync(SRC).filter((f) => /\.(xlsx|docx|pdf)$/i.test(f)).map((f) => path.join(SRC, f));
  if (rootFiles.length) plan.push({ folder: "", files: rootFiles });

  console.log("源目录:", SRC);
  for (const p of plan) console.log(`  ${p.folder || "(根)"}: ${p.files.length} 个文件`);
  if (DRY) { console.log("--dry-run: 不上传"); return 0; }
  if (!plan.length) { console.log("没有可上传的文件"); return 0; }

  await ensureBrowser();
  const cdp = await connect();
  let page = await openPage(cdp, BASE + "/");

  if ((await page.eval("location.href")).includes("/login")) {
    let { user, pass } = { user: USER, pass: PASS };
    if (!user || !pass) ({ user, pass } = readCredFile());
    if (!user || !pass) ({ user, pass } = await askCred());
    if (!user || !pass) {
      console.error("\n需要登录：请提供账号与密码（--user/--pass，或 NAS_USER/NAS_PASS，或 .nas_credentials.json）。");
      return 2;
    }
    console.log("登录中…");
    if (!(await login(page, user, pass))) { console.error("登录失败：账号或密码错误"); return 3; }
    console.log("登录成功");
  } else console.log("已登录（复用会话）");

  // 建考试目录（可选）
  await clickText(page, "文件管理");
  await sleep(5500);
  if ((await dblText(page, "学校错题库")) !== "ok") { console.error("找不到 学校错题库"); return 4; }
  await sleep(3500);
  if (EXAM) {
    const ok = await ensureFolder(page, EXAM);
    console.log(`考试目录 ${EXAM}: ${ok ? "就绪" : "创建失败"}`);
    if (ok) { await dblText(page, EXAM); await sleep(3000); }
  }
  await closePage(cdp, page);

  let done = 0;
  for (const p of plan) {
    // 每组开新页面，从根逐级进入，避免返回导航出错
    page = await openPage(cdp, BASE + "/");
    await clickText(page, "文件管理");
    await sleep(5500);
    await dblText(page, "学校错题库");
    await sleep(3000);
    if (EXAM) { await dblText(page, EXAM); await sleep(2500); }
    if (p.folder) {
      const ok = await ensureFolder(page, p.folder);
      if (!ok) { console.error(`${p.folder}: 目录不可用`); await closePage(cdp, page); continue; }
      await dblText(page, p.folder);
      await sleep(3000);
    }
    const res = await uploadFiles(page, p.files);
    console.log(`${p.folder || "(根)"}: ${res} (${p.files.length} 个)`);
    if (res === "ok") done += p.files.length;
    await closePage(cdp, page);
  }
  console.log(`完成：${done}/${plan.reduce((s, p) => s + p.files.length, 0)} 个文件`);
  return done === plan.reduce((s, p) => s + p.files.length, 0) ? 0 : 5;
}

main().then((c) => process.exit(c)).catch((e) => { console.error("ERR", e.message); process.exit(1); });
