window.__ModuleLoader__.load({
  id: 'hds-teacher-workbench',
  chunk: 'client.backup.js',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef } = React;

    function BackupPanel({ actions }) {
          const [tab, setTab] = useState('export');
          const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('');
          const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
          const [legacy, setLegacy] = useState([]);
          const [restoreText, setRestoreText] = useState(''); const [restoreName, setRestoreName] = useState(''); const [restorePw, setRestorePw] = useState('');
          const fileRef = useRef(null);
          const last = (() => { try { return localStorage.getItem('mywb.lastBackupAt') || ''; } catch (e) { return ''; } })();
          async function scanLegacy() { try { const r = await actions.getRaw('backup/scan'); if (r && r.ok) setLegacy(r.items || []); } catch (e) { /* 忽略 */ } }
          useEffect(() => { scanLegacy(); }, []);
          async function doExport() {
            setErr(''); setMsg(''); if (pw.length < 8) { setErr('备份口令至少 8 位，请用自己记得住、又不容易被猜到的口令。'); return; } if (pw !== pw2) { setErr('两次输入的口令不一致'); return; }
            setBusy(true); try { const r = await actions.postRaw('backup/export', { password: pw }); if (!r || !r.ok) throw new Error((r && r.reason) || '导出失败'); const blob = new Blob([r.text], { type: 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = r.filename || 'hds-workbench-backup.wbbackup'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) { /* 忽略 */ } }, 1500); try { localStorage.setItem('mywb.lastBackupAt', new Date().toISOString()); } catch (e) { /* 忽略 */ } setMsg('已下载加密备份（' + r.filename + '）。请把它和口令分开保管：没有口令无法恢复。'); setPw(''); setPw2(''); } catch (e) { setErr(String((e && e.message) || e)); } finally { setBusy(false); }
          }
          async function pickFile(e) { const f = e.target.files && e.target.files[0]; if (!f) return; setErr(''); setMsg(''); try { setRestoreText(await f.text()); setRestoreName(f.name); } catch (er) { setErr('读取备份文件失败'); } }
          async function doRestore() {
            setErr(''); setMsg(''); if (!restoreText) { setErr('请先选择 .wbbackup 备份文件'); return; } if (!restorePw) { setErr('请输入备份口令'); return; } if (!window.confirm('恢复备份会覆盖当前工作台数据（恢复前会自动留一份当前密文备份）。确定继续吗？')) return;
            setBusy(true); try { const r = await actions.postRaw('backup/restore', { text: restoreText, password: restorePw }); if (!r || !r.ok) throw new Error((r && r.reason) || '恢复失败'); setMsg('恢复成功：' + (r.classes || 0) + ' 个班级、' + (r.exams || 0) + ' 场考试。'); setRestoreText(''); setRestoreName(''); setRestorePw(''); setTimeout(() => { try { actions.reload && actions.reload(); } catch (e) { /* 忽略 */ } }, 800); } catch (e) { setErr(String((e && e.message) || e)); } finally { setBusy(false); }
          }
          async function sealLegacy() { if (!window.confirm('把检测到的旧版明文备份 zip 加密成 .wbvault 并删除原 zip？确认后原 zip 不会保留。')) return; setBusy(true); setErr(''); try { const r = await actions.postRaw('backup/legacy-seal', {}); if (r && r.ok) setMsg('已加密 ' + r.sealed + ' 个旧备份' + (r.remaining ? '，还有 ' + r.remaining + ' 个未处理。' : '。')); else setErr((r && r.reason) || '处理失败'); await scanLegacy(); } catch (e) { setErr(String((e && e.message) || e)); } finally { setBusy(false); } }
          return h('div', { className: 'wb-bk' },
            h('div', { className: 'wb-bk-note' }, '备份文件用口令加密（AES-256-GCM + scrypt），可带到另一台电脑恢复。请把下载的 .wbbackup 和口令分开保存。', h('br'), '上次导出：' + (last ? String(last).replace('T', ' ').slice(0, 19) : '还没有记录')),
            h('div', { className: 'wb-bk-tabs' },
              h('button', { type: 'button', className: 'wb-bk-tab' + (tab === 'export' ? ' on' : ''), onClick: () => { setTab('export'); setErr(''); setMsg(''); } }, '导出加密备份'),
              h('button', { type: 'button', className: 'wb-bk-tab' + (tab === 'restore' ? ' on' : ''), onClick: () => { setTab('restore'); setErr(''); setMsg(''); } }, '从备份恢复')),
            tab === 'export' ? h('div', null,
              h('div', { className: 'wb-bk-field' }, h('label', null, '备份口令（至少 8 位）'), h('input', { type: 'password', value: pw, onChange: (e) => setPw(e.target.value), placeholder: '自己记住的口令，不上传' })),
              h('div', { className: 'wb-bk-field' }, h('label', null, '再输入一次口令'), h('input', { type: 'password', value: pw2, onChange: (e) => setPw2(e.target.value), placeholder: '确认口令' })),
              h('button', { type: 'button', className: 'wb-bk-primary', disabled: busy, onClick: doExport }, busy ? '处理中…' : '导出 .wbbackup 文件'))
            : h('div', null,
              h('div', { className: 'wb-bk-field' }, h('label', null, '选择备份文件'),
                h('input', { type: 'file', ref: fileRef, accept: '.wbbackup,.json,application/json', onChange: pickFile })), restoreName ? h('div', { className: 'wb-bk-picked' }, '已选：' + restoreName) : null,
              h('div', { className: 'wb-bk-field' }, h('label', null, '备份口令'), h('input', { type: 'password', value: restorePw, onChange: (e) => setRestorePw(e.target.value), placeholder: '导出时设置的口令' })),
              h('button', { type: 'button', className: 'wb-bk-primary', disabled: busy, onClick: doRestore }, busy ? '处理中…' : '恢复这份备份')),
            msg ? h('div', { className: 'wb-bk-msg ok' }, msg) : null, err ? h('div', { className: 'wb-bk-msg err' }, err) : null,
            h('div', { className: 'wb-bk-legacy' },
              h('b', null, '旧版明文备份清理'), h('span', { className: 'wb-bk-sub' }, legacy.length ? ('发现 ' + legacy.length + ' 个旧版 zip：' + legacy.slice(0, 3).map((x) => x.name).join('、') + (legacy.length > 3 ? ' 等' : '')) : '没有发现工作区根目录下的旧版明文 zip。'),
              legacy.length ? h('button', { type: 'button', className: 'wb-bk-mini', disabled: busy, onClick: sealLegacy }, '加密并清理旧备份') : null),
          );
        }

    return { BackupPanel };
  },
});
