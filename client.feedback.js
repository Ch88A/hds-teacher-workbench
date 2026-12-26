window.__ModuleLoader__.load({
  id: 'hds-teacher-workbench',
  chunk: 'client.feedback.js',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef } = React;

    function FeedbackWidget({ data, actions, open, onClose }) {
      const [text, setText] = useState(() => { try { return localStorage.getItem('wb.feedback.draft') || ''; } catch (e) { return ''; } });
      const [checking, setChecking] = useState(false);
      const [thread, setThread] = useState(null);
      const [err, setErr] = useState('');
      const [sending, setSending] = useState(false);
      const [anon, setAnon] = useState(true);
      const [signed, setSigned] = useState(false);
      const [inbox, setInbox] = useState(null);
      const [inboxOpen, setInboxOpen] = useState(false);
      const [replyDraft, setReplyDraft] = useState({});
      const [inboxBusy, setInboxBusy] = useState(false);
      const taRef = useRef(null);
      const cardRef = useRef(null);
      const lic = (data && data.license) || {};
      const mc = String(lic.machineCode || (data && data.machineCode) || '');
      const prof = (data && data.profile) || {};
      const pluginVer = String((data && data.pluginVersion) || (data && data.version) || '?');
      useEffect(() => { try { localStorage.setItem('wb.feedback.draft', text); } catch (e) { /* 忽略 */ } }, [text]);
      async function loadReplies() {
        if (!mc) { setThread({ ok: true, found: false }); return; }
        setChecking(true); setErr('');
        try { const r = await actions.getRaw('feedback/last?machine=' + encodeURIComponent(mc)); setThread(r || { ok: true, found: false }); if (r && r.ok === false) setErr(String(r.reason || '读取开发者回复失败')); }
        catch (e) { setErr(String((e && e.message) || e)); }
        finally { setChecking(false); }
      }
      useEffect(() => {
        if (!open) return undefined;
        const prevFocus = document.activeElement; const prevOverflow = document.body.style.overflow;
        try { document.body.style.overflow = 'hidden'; } catch (e) { /* 忽略 */ }
        const t = setTimeout(() => { try { taRef.current && taRef.current.focus(); } catch (e) { /* 忽略 */ } }, 180);
        try { loadReplies(); } catch (e) { /* 忽略 */ }
        const onKey = (e) => {
          if (e.key === 'Escape') { onClose(); return; }
          if (e.key !== 'Tab' || !cardRef.current) return;
          const list = Array.from(cardRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')).filter((x) => x.offsetParent !== null);
          if (!list.length) return; const first = list[0], last = list[list.length - 1];
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        };
        document.addEventListener('keydown', onKey, true);
        return () => { clearTimeout(t); document.removeEventListener('keydown', onKey, true); try { document.body.style.overflow = prevOverflow; } catch (e) { /* 忽略 */ } try { prevFocus && prevFocus.focus && prevFocus.focus(); } catch (e) { /* 忽略 */ } };
      }, [open]);
      async function sendToHost() {
        const msg = String(text || '').trim();
        if (!msg) { actions.toast('先写点想说的话吧', true); try { taRef.current && taRef.current.focus(); } catch (e) { /* 忽略 */ } return; }
        setSending(true); setErr('');
        try { const r = await actions.postRaw('feedback/send', { message: msg, anonymous: anon, signed: signed }); if (!r || !r.ok) throw new Error((r && r.reason) || '发送失败'); setThread({ ok: true, found: true, thread: r.thread }); setText(''); try { localStorage.removeItem('wb.feedback.draft'); } catch (e) { /* 忽略 */ } actions.toast('已发送给开发者，可在下方查看回复', false, 3000); }
        catch (e) { setErr(String((e && e.message) || e)); }
        finally { setSending(false); }
      }
      function copyMessage() {
        const msg = String(text || '').trim(); const full = msg + '\n\n（机器码：' + (mc || '未读取') + ' · v' + pluginVer + '）';
        try { navigator.clipboard.writeText(full).then(() => actions.toast('已复制留言'), () => actions.toast('复制失败', true)); } catch (e) { actions.toast('复制失败', true); }
      }
      async function loadInbox() {
        if (!data || !data.ownerMode) return;
        setInboxBusy(true); setErr('');
        try { const r = await actions.getRaw('feedback/inbox'); if (!r || !r.ok) throw new Error((r && r.reason) || '读取收件箱失败'); setInbox(r.items || []); }
        catch (e) { setErr(String((e && e.message) || e)); }
        finally { setInboxBusy(false); }
      }
      async function sendReply(id) {
        const t = String(replyDraft[id] || '').trim(); if (!t) { actions.toast('请先写回复内容', true); return; }
        setInboxBusy(true); setErr('');
        try { const r = await actions.postRaw('feedback/reply', { id: id, text: t }); if (!r || !r.ok) throw new Error((r && r.reason) || '回复失败'); setReplyDraft((prev) => Object.assign({}, prev, { [id]: '' })); await loadInbox(); await loadReplies(); actions.toast('回复已发送，用户刷新后可见', false, 3000); }
        catch (e) { setErr(String((e && e.message) || e)); }
        finally { setInboxBusy(false); }
      }
      if (!open) return null;
      const replies = (thread && thread.found && thread.thread && Array.isArray(thread.thread.replies)) ? thread.thread.replies : [];
      const theThread = (thread && thread.found && thread.thread) ? thread.thread : null;
      return h('div', { className: 'wb-fb-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': '我有话说', onClick: (e) => { if (e.target === e.currentTarget) onClose(); } },
        h('div', { className: 'wb-fb-card', ref: cardRef },
          h('div', { className: 'wb-fb-head' },
            h('div', null, h('div', { className: 'wb-fb-title' }, '💬 我有话说'), h('div', { className: 'wb-fb-sub' }, '哪里不好用、还缺什么功能，都可以直接告诉开发者')),
            h('button', { type: 'button', className: 'wb-fb-close', onClick: () => onClose(), title: '关闭（Esc）' }, '✕')),
          h('div', { className: 'wb-fb-meta' },
            h('span', { className: 'wb-fb-chip', title: mc }, '🔐 机器码 ' + (mc ? mc.slice(0, 12) + (mc.length > 12 ? '…' : '') : '未读取')),
            h('span', { className: 'wb-fb-chip' }, 'v' + pluginVer),
            h('span', { className: 'wb-fb-chip' }, [prof.grade, prof.subject].filter(Boolean).join(' · ') || '未填学科'),
          ),
          h('textarea', { ref: taRef, className: 'wb-fb-textarea', value: text, maxLength: 2000, placeholder: '写下你的建议、遇到的不顺手，或想看到的新功能…\n（可编辑，草稿会自动保存在本机）', onChange: (e) => setText(e.target.value) }),
          h('div', { className: 'wb-fb-countrow' }, h('span', null, '✎ 可编辑 · 草稿自动保存'), h('span', null, text.length + ' / 2000')),
          h('div', { className: 'wb-fb-checks' },
            h('label', { className: 'wb-fb-check' }, h('input', { type: 'checkbox', checked: anon, onChange: (e) => setAnon(e.target.checked) }), '匿名留言（默认不附任教信息）'),
            h('label', { className: 'wb-fb-check' }, h('input', { type: 'checkbox', checked: signed, onChange: (e) => setSigned(e.target.checked) }), '希望署名（附称呼）')),
          h('div', { className: 'wb-fb-btns' },
            h('button', { type: 'button', className: 'wb-fb-mini', onClick: () => setText('') }, '清空'),
            h('button', { type: 'button', className: 'wb-fb-mini', onClick: copyMessage }, '📋 复制留言'),
            h('button', { type: 'button', className: 'wb-fb-send', disabled: sending, onClick: sendToHost }, sending ? '发送中…' : '📨 发送给开发者'),
          ),
          theThread ? h('div', { className: 'wb-fb-hint ok' }, '已发送给开发者。开发者回复后会出现在下面，点「刷新开发者回复」即可看到。') : h('div', { className: 'wb-fb-hint' }, '点击「发送给开发者」会直接提交到本机 DSH 服务，不需要 GitHub 账号，也不会上传到第三方。'),
          h('div', { className: 'wb-fb-replies' },
            h('div', { className: 'wb-fb-replieshead' }, h('b', null, '💬 开发者回复'), h('span', { style: { flex: '1 1 auto' } }),
              h('button', { type: 'button', className: 'wb-fb-mini', onClick: loadReplies, disabled: checking }, checking ? '读取中…' : '刷新开发者回复')),
            err ? h('div', { className: 'wb-fb-err' }, err) : null,
            checking && !thread ? h('div', { className: 'wb-fb-hint' }, '正在查看这台机器的留言记录…') : null,
            theThread ? h('div', null,
              h('div', { className: 'wb-fb-issue' }, '最近留言 · ' + String(theThread.createdAt || '').replace('T', ' ').slice(0, 16) + ' · ' + (theThread.message || '').slice(0, 70)),
              replies.length ? replies.map((c, i) => h('div', { key: i, className: 'wb-fb-reply dev' },
                h('div', { className: 'wb-fb-replywho' }, '💬 开发者回复' + (c.at ? ' · ' + String(c.at).replace('T', ' ').slice(0, 16) : '')),
                h('div', { className: 'wb-fb-replybody' }, c.text))) : h('div', { className: 'wb-fb-hint' }, '开发者还没有回复。点「刷新开发者回复」查看最新状态。'),
            ) : (thread ? h('div', { className: 'wb-fb-hint' }, '还没有找到这台机器的留言记录。发送后会显示在这里。') : null),
          ),
          data && data.ownerMode ? h('div', { style: { margin: '12px 18px 0', borderTop: '1px dashed #dbe8e9', paddingTop: '10px' } },
            h('button', { type: 'button', className: 'wb-fb-mini', disabled: inboxBusy, onClick: () => { const nx = !inboxOpen; setInboxOpen(nx); if (nx) loadInbox(); } }, inboxOpen ? '📥 收起反馈收件箱' : '📥 反馈收件箱'),
            inboxOpen ? h('div', { style: { marginTop: '8px', maxHeight: '260px', overflow: 'auto' } },
              inboxBusy && !inbox ? h('div', { className: 'wb-fb-hint' }, '读取收件箱中…') : null,
              inbox && inbox.length ? inbox.map((t) => h('div', { key: t.id, className: 'wb-fb-reply', style: { marginBottom: '6px' } },
                h('div', { className: 'wb-fb-replywho' }, '机器码 ' + String(t.machineCode || '').slice(0, 14) + '… · v' + String(t.pluginVersion || '?') + ' · ' + String(t.createdAt || '').replace('T', ' ').slice(0, 16) + (t.signedName ? ' · ' + t.signedName : '') + (t.anonymous ? ' · 匿名' : '')),
                h('div', { className: 'wb-fb-replybody' }, t.message || ''),
                (t.replies || []).map((r, i) => h('div', { key: i, className: 'wb-fb-replybody', style: { color: '#0F6F78', marginTop: '3px' } }, '↳ ' + r.text)),
                h('div', { style: { display: 'flex', gap: '5px', marginTop: '5px' } },
                  h('input', { type: 'text', value: replyDraft[t.id] || '', placeholder: '写回复…', onChange: (e) => setReplyDraft((prev) => Object.assign({}, prev, { [t.id]: e.target.value })), style: { flex: '1 1 auto', minWidth: 0, border: '1px solid #d4e5e6', borderRadius: '7px', padding: '5px 7px', fontSize: '12px' } }),
                  h('button', { type: 'button', className: 'wb-fb-mini', disabled: inboxBusy, onClick: () => sendReply(t.id) }, '回复')),
              )) : (inbox ? h('div', { className: 'wb-fb-hint' }, '收件箱还没有反馈。') : null),
            ) : null,
          ) : null,
          h('div', { className: 'wb-fb-foot' }, '留言保存在本机 DSH 服务的加密 feedback.json 中，不上传 GitHub 或第三方。包含机器码、版本与你选择附带的任教信息；不会包含学生姓名或成绩。'),
        ),
      );
    }

    return { FeedbackWidget };
  },
});
