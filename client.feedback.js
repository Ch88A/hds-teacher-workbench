window.__ModuleLoader__.load({
  id: 'hds-teacher-workbench',
  chunk: 'client.feedback.js',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef } = React;
    const FB_EMOJI_GROUPS = [
      ['常用', ['😀', '😄', '😂', '🥰', '😍', '🤔', '😅', '😊', '👍', '👏', '🙏', '❤️', '💡', '🎉', '🔥', '🌟', '📌', '✅', '😭', '🤝']],
      ['笑脸', ['😁', '😆', '😉', '😋', '😎', '😇', '🥳', '🤩', '😘', '🙂', '🙃', '😌', '😢', '😤', '😡', '😱', '🤯', '🥺', '😴', '🤠']],
      ['手势', ['👋', '🤚', '✋', '🖐️', '✌️', '🤞', '🤟', '🤘', '👌', '👈', '👉', '👆', '👇', '☝️', '✊', '👊', '🤛', '🤜', '🙌', '👐']],
      ['爱心', ['🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '💟', '💌', '💋', '😻', '❤️‍🔥']],
      ['学习', ['📚', '📖', '📝', '✏️', '✒️', '📐', '📏', '🧮', '🎓', '🏫', '🧑‍🏫', '👩‍🏫', '👨‍🏫', '📊', '📈', '📉', '🗂️', '📍', '📎', '🔍']],
      ['自然', ['🌈', '🌞', '☀️', '🌙', '⭐', '✨', '☁️', '⛅', '🌧️', '❄️', '🌸', '🌼', '🌻', '🌱', '🍀', '🌳', '🐱', '🐶', '🐼', '🐰']],
      ['庆祝', ['🎊', '🎁', '🏆', '🥇', '🥈', '🥉', '💯', '🎈', '🎯', '🚀', '🎨', '🎵', '🎶', '☕', '🍎', '💤', '👑', '🪄', '🎬', '🌟']],
    ];
    const FB_EMOJIS = FB_EMOJI_GROUPS.flatMap((g) => g[1]);
    const fbPad = (n) => String(n).padStart(2, '0');
    function fbWhen(v) {
      if (!v) return '';
      const d = new Date(v);
      if (isNaN(d.getTime())) return String(v).replace('T', ' ').slice(0, 16);
      return d.getFullYear() + '-' + fbPad(d.getMonth() + 1) + '-' + fbPad(d.getDate()) + ' ' + fbPad(d.getHours()) + ':' + fbPad(d.getMinutes());
    }
    function fbDayKey(v) {
      const d = new Date(v);
      if (isNaN(d.getTime())) return '';
      return d.getFullYear() + '-' + fbPad(d.getMonth() + 1) + '-' + fbPad(d.getDate());
    }

    function FeedbackWidget({ data, actions, open, onClose }) {
      const [text, setText] = useState(() => { try { return localStorage.getItem('wb.feedback.draft') || ''; } catch (e) { return ''; } });
      const [checking, setChecking] = useState(false);
      const [thread, setThread] = useState(null);
      const [err, setErr] = useState('');
      const [sending, setSending] = useState(false);
      const [emojiOpen, setEmojiOpen] = useState(false);
      const [replyEmojiId, setReplyEmojiId] = useState('');
      const [inbox, setInbox] = useState(null);
      const [devFilter, setDevFilter] = useState('all');
      const [devQuery, setDevQuery] = useState('');
      const [devSel, setDevSel] = useState('');
      const [replyDraft, setReplyDraft] = useState({});
      const [inboxBusy, setInboxBusy] = useState(false);
      const [confirmDelId, setConfirmDelId] = useState('');
      const taRef = useRef(null);
      const cardRef = useRef(null);
      const lic = (data && data.license) || {};
      const mc = String(lic.machineCode || (data && data.machineCode) || '');
      const prof = (data && data.profile) || {};
      const isOwner = !!(data && data.ownerMode);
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
        const t = setTimeout(() => { try { if (!isOwner && taRef.current) taRef.current.focus(); } catch (e) { /* 忽略 */ } }, 180);
        try { if (isOwner) loadInbox(); else loadReplies(); } catch (e) { /* 忽略 */ }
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
        try { const r = await actions.postRaw('feedback/send', { message: msg, anonymous: false, signed: true }); if (!r || !r.ok) throw new Error((r && r.reason) || '发送失败'); setThread({ ok: true, found: true, thread: r.thread }); setText(''); try { localStorage.removeItem('wb.feedback.draft'); } catch (e) { /* 忽略 */ } actions.toast('已发送给开发者，可在下方查看回复', false, 3000); }
        catch (e) { setErr(String((e && e.message) || e)); }
        finally { setSending(false); }
      }
      function copyMessage() {
        const msg = String(text || '').trim(); const full = msg + '\n\n（机器码：' + (mc || '未读取') + ' · v' + pluginVer + '）';
        try { navigator.clipboard.writeText(full).then(() => actions.toast('已复制留言'), () => actions.toast('复制失败', true)); } catch (e) { actions.toast('复制失败', true); }
      }
      function emojiPanel(onPick) { return h('div', { className: 'wb-fb-emojipanel' }, FB_EMOJI_GROUPS.map(([name, arr]) => h('div', { key: name, className: 'wb-fb-emojigroup' }, h('div', { className: 'wb-fb-emojigroupname' }, name), h('div', { className: 'wb-fb-emojigrid' }, arr.map((em, i) => h('button', { key: name + '-' + i, type: 'button', className: 'wb-fb-emoji', title: '添加表情 ' + em, onClick: () => onPick(em) }, em)))))); }
      function insertEmoji(em) { setText((prev) => String(prev || '') + em); try { setTimeout(() => { if (taRef.current) taRef.current.focus(); }, 0); } catch (e) { /* 忽略 */ } }
      function appendReplyEmoji(id, em) { setReplyDraft((prev) => Object.assign({}, prev, { [id]: String(prev[id] || '') + em })); }
      async function loadInbox() {
        if (!isOwner) return;
        setInboxBusy(true); setErr('');
        try { const r = await actions.getRaw('feedback/inbox'); if (!r || !r.ok) throw new Error((r && r.reason) || '读取收件箱失败'); const items = r.items || []; setInbox(items); setDevSel((prev) => (prev && items.some((t) => t.id === prev)) ? prev : (items.length ? items[0].id : '')); }
        catch (e) { setErr(String((e && e.message) || e)); }
        finally { setInboxBusy(false); }
      }
      async function sendReply(id) {
        const t = String(replyDraft[id] || '').trim(); if (!t) { actions.toast('请先写回复内容', true); return; }
        setInboxBusy(true); setErr('');
        try { const r = await actions.postRaw('feedback/reply', { id: id, text: t }); if (!r || !r.ok) throw new Error((r && r.reason) || '回复失败'); setReplyDraft((prev) => Object.assign({}, prev, { [id]: '' })); setReplyEmojiId(''); await loadInbox(); actions.toast('回复已发送，用户刷新后可见', false, 3000); }
        catch (e) { setErr(String((e && e.message) || e)); }
        finally { setInboxBusy(false); }
      }
      async function deleteConversation(id) {
        if (!id || !isOwner) return;
        setInboxBusy(true); setErr('');
        try { const r = await actions.postRaw('feedback/delete', { id: id }); if (!r || !r.ok) throw new Error((r && r.reason) || '删除失败'); setConfirmDelId(''); setReplyDraft((prev) => { const nx = Object.assign({}, prev); delete nx[id]; return nx; }); await loadInbox(); actions.toast('对话已删除', false, 3000); }
        catch (e) { setErr(String((e && e.message) || e)); }
        finally { setInboxBusy(false); }
      }
      if (!open) return null;
      if (isOwner) {
        const all = Array.isArray(inbox) ? inbox : [];
        const q = String(devQuery || '').trim().toLowerCase();
        const statAll = all.length;
        const statPending = all.filter((t) => !(t.replies && t.replies.length)).length;
        const statAnswered = all.filter((t) => t.replies && t.replies.length).length;
        const todayKey = fbDayKey(new Date());
        const statToday = all.filter((t) => fbDayKey(t.createdAt) === todayKey).length;
        const list = all.filter((t) => {
          if (devFilter === 'pending' && t.replies && t.replies.length) return false;
          if (devFilter === 'answered' && !(t.replies && t.replies.length)) return false;
          if (!q) return true;
          return [t.senderName, t.message, t.machineCode, t.grade, t.subject, t.textbook, t.pluginVersion].join(' ').toLowerCase().indexOf(q) >= 0;
        });
        const sel = list.find((t) => t.id === devSel) || list[0] || null;
        const filters = [['all', '全部', statAll], ['pending', '待回复', statPending], ['answered', '已回复', statAnswered]];
        const statDefs = [['全部', statAll, ''], ['待回复', statPending, ' hot'], ['已回复', statAnswered, ''], ['今日', statToday, '']];
        const who = (t) => String((t && t.senderName) || '').trim() || (t && t.anonymous ? '匿名用户' : '未署名用户');
        const initial = (t) => { const n = String((t && t.senderName) || '').trim(); return n ? n.slice(0, 1) : '匿'; };
        const userAva = (t, cls) => h('div', { className: 'wb-fb-userava ' + (cls || ''), 'aria-hidden': 'true' }, initial(t));
        const isReplied = (t) => !!(t && t.replies && t.replies.length);
        return h('div', { className: 'wb-fb-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': '开发者反馈收件箱', onClick: (e) => { if (e.target === e.currentTarget) onClose(); } },
          h('div', { className: 'wb-fb-card wb-fb-dev-card wb-fb-qq-card', ref: cardRef },
            h('div', { className: 'wb-fb-head wb-fb-dev-head' },
              h('div', null, h('div', { className: 'wb-fb-title' }, '💬 用户留言'), h('div', { className: 'wb-fb-sub' }, '开发者客服 · 查看留言，直接回复')),
              h('button', { type: 'button', className: 'wb-fb-close', onClick: () => onClose(), title: '关闭（Esc）' }, '✕')),
            h('div', { className: 'wb-fb-qq-body' },
              h('aside', { className: 'wb-fb-qq-side' },
                h('div', { className: 'wb-fb-qq-searchrow' },
                  h('input', { className: 'wb-fb-search', type: 'search', value: devQuery, placeholder: '搜索用户 / 内容 / 学科…', 'aria-label': '搜索用户留言', onChange: (e) => setDevQuery(e.target.value) }),
                  h('button', { type: 'button', className: 'wb-fb-qq-refresh', onClick: loadInbox, disabled: inboxBusy, title: '刷新留言' }, inboxBusy ? '…' : '↻')),
                h('div', { className: 'wb-fb-seg wb-fb-qq-tabs' }, filters.map(([k, label, n]) => h('button', { key: k, type: 'button', className: 'wb-fb-filter' + (devFilter === k ? ' on' : ''), onClick: () => setDevFilter(k) }, label + ' ' + n))),
                h('div', { className: 'wb-fb-qq-stats' }, statDefs.map(([label, n, extra]) => h('div', { key: label, className: 'wb-fb-qq-stat' + extra }, h('b', null, String(n)), h('span', null, label)))),
                err ? h('div', { className: 'wb-fb-err' }, err) : null,
                h('div', { className: 'wb-fb-qq-list' },
                  inboxBusy && !inbox ? h('div', { className: 'wb-fb-dev-empty' }, '读取收件箱中…') : null,
                  inbox && !list.length ? h('div', { className: 'wb-fb-dev-empty' }, all.length ? '没有符合筛选条件的留言' : '收件箱还没有留言') : null,
                  list.map((t) => h('button', { key: t.id, type: 'button', className: 'wb-fb-thread' + (sel && sel.id === t.id ? ' on' : ''), title: '查看并回复这条留言', onClick: () => { setDevSel(t.id); setConfirmDelId(''); } },
                    userAva(t, 'list'),
                    h('div', { className: 'wb-fb-threadbody' },
                      h('div', { className: 'wb-fb-threadtop' }, h('b', { className: 'wb-fb-threadname' }, who(t)), h('span', { className: 'wb-fb-threadtime' }, fbWhen(t.createdAt))),
                      h('div', { className: 'wb-fb-threadmeta' }, ([t.grade, t.subject].filter(Boolean).join(' · ') || '未填写学段学科') + ' · v' + String(t.pluginVersion || '?')),
                      h('div', { className: 'wb-fb-threadmsg' }, t.message || ''),
                      h('div', { className: 'wb-fb-threadbottom' }, h('span', { className: 'wb-fb-status' + (isReplied(t) ? ' ok' : '') }, isReplied(t) ? '已回复' : '待回复')))))),
              ),
              h('main', { className: 'wb-fb-qq-main' },
                !sel ? h('div', { className: 'wb-fb-dev-empty' }, '选择左侧的一条留言开始聊天') : h('div', { className: 'wb-fb-chat wb-fb-qq-chat' },
                  h('div', { className: 'wb-fb-chathead' },
                    userAva(sel, 'big'),
                    h('div', { className: 'wb-fb-chatwho' },
                      h('div', { className: 'wb-fb-chatname' }, who(sel)),
                      h('div', { className: 'wb-fb-chatmeta' }, ([sel.grade, sel.subject].filter(Boolean).join(' · ') || '未填写学段学科') + ' · v' + String(sel.pluginVersion || '?'))),
                    h('div', { className: 'wb-fb-chatact' },
                      h('span', { className: 'wb-fb-status' + (isReplied(sel) ? ' ok' : '') }, isReplied(sel) ? '已回复' : '待回复'),
                      h('button', { type: 'button', className: 'wb-fb-delbtn', disabled: inboxBusy, title: '删除这条对话（不可恢复）', onClick: () => setConfirmDelId(sel.id) }, '🗑 删除'))),
                  confirmDelId === sel.id ? h('div', { className: 'wb-fb-delconfirm' }, h('span', null, '删除这条对话？删除后无法恢复。'), h('button', { type: 'button', className: 'wb-fb-delok', disabled: inboxBusy, onClick: () => deleteConversation(sel.id) }, '确认删除'), h('button', { type: 'button', className: 'wb-fb-delno', onClick: () => setConfirmDelId('') }, '取消')) : null,
                  h('div', { className: 'wb-fb-chatsession' }, '用户ID：' + String(sel.machineCode || '未读取') + ' | 会话ID：' + String(sel.id || '')),
                  h('div', { className: 'wb-fb-chatlog' },
                    h('div', { className: 'wb-fb-chatday' }, '最近留言 · ' + fbWhen(sel.createdAt)),
                    h('div', { className: 'wb-fb-chatrow user' },
                      userAva(sel, 'small'),
                      h('div', { className: 'wb-fb-chatcol' }, h('div', { className: 'wb-fb-bubble user' }, sel.message || ''), h('div', { className: 'wb-fb-bubbletime' }, fbWhen(sel.createdAt)))),
                    (sel.replies || []).map((r, i) => h('div', { key: i, className: 'wb-fb-chatrow dev' },
                      h('div', { className: 'wb-fb-chatcol' }, h('div', { className: 'wb-fb-bubble dev' }, r.text), h('div', { className: 'wb-fb-bubbletime' }, '开发者 · ' + fbWhen(r.at))),
                      h('div', { className: 'wb-fb-userava dev small', 'aria-hidden': 'true' }, '我')))),
                  h('div', { className: 'wb-fb-dev-composer' },
                    h('textarea', { className: 'wb-fb-dev-reply', rows: 3, maxLength: 2000, placeholder: '输入回复内容…（支持表情，Ctrl+Enter 快速发送）', value: replyDraft[sel.id] || '', onChange: (e) => setReplyDraft((prev) => Object.assign({}, prev, { [sel.id]: e.target.value })), onKeyDown: (ev) => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); sendReply(sel.id); } } }),
                    h('div', { className: 'wb-fb-emojibar' },
                      h('button', { type: 'button', className: 'wb-fb-mini wb-fb-emojitoggle', onClick: () => setReplyEmojiId((prev) => prev === sel.id ? '' : sel.id) }, replyEmojiId === sel.id ? '收起表情' : '😊 表情'),
                      replyEmojiId === sel.id ? emojiPanel((em) => appendReplyEmoji(sel.id, em)) : null),
                    h('div', { className: 'wb-fb-devreplybtns' }, h('span', { className: 'wb-fb-dev-tip' }, 'Ctrl+Enter 发送'), h('button', { type: 'button', className: 'wb-fb-send wb-fb-devsend', disabled: inboxBusy, onClick: () => sendReply(sel.id) }, inboxBusy ? '发送中…' : '发送')))))
            ),
            h('div', { className: 'wb-fb-foot' }, '仅开发者本机可见：留言保存在加密 feedback.json；旧留言中的匿名记录保持原样。'),
          ),
        );
      }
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
            h('span', { className: 'wb-fb-chip' }, [prof.grade, prof.subject].filter(Boolean).join(' · ') || '未填学科')),
          h('textarea', { ref: taRef, className: 'wb-fb-textarea', value: text, maxLength: 2000, placeholder: '写下你的建议、遇到的不顺手，或想看到的新功能…\n（可编辑，草稿会自动保存在本机）', onChange: (e) => setText(e.target.value) }),
          h('div', { className: 'wb-fb-countrow' }, h('span', null, '✎ 可编辑 · 草稿自动保存'), h('span', null, text.length + ' / 2000')),
          h('div', { className: 'wb-fb-emojibar' },
            h('button', { type: 'button', className: 'wb-fb-mini wb-fb-emojitoggle', onClick: () => setEmojiOpen((v) => !v) }, emojiOpen ? '收起表情' : '😊 添加表情'),
            emojiOpen ? emojiPanel(insertEmoji) : null),
          h('div', { className: 'wb-fb-btns' },
            h('button', { type: 'button', className: 'wb-fb-mini', onClick: () => setText('') }, '清空'),
            h('button', { type: 'button', className: 'wb-fb-mini', onClick: copyMessage }, '📋 复制留言'),
            h('button', { type: 'button', className: 'wb-fb-send', disabled: sending, onClick: sendToHost }, sending ? '发送中…' : '📨 发送给开发者')),
          theThread ? h('div', { className: 'wb-fb-hint ok' }, '已发送给开发者。开发者回复后会出现在下面，点「刷新开发者回复」即可看到。') : h('div', { className: 'wb-fb-hint' }, '点击「发送给开发者」会直接提交到本机 DSH 服务，不需要 GitHub 账号，也不会上传到第三方。'),
          h('div', { className: 'wb-fb-replies' },
            h('div', { className: 'wb-fb-replieshead' }, h('b', null, '💬 开发者回复'), h('span', { style: { flex: '1 1 auto' } }),
              h('button', { type: 'button', className: 'wb-fb-mini', onClick: loadReplies, disabled: checking }, checking ? '读取中…' : '刷新开发者回复')),
            err ? h('div', { className: 'wb-fb-err' }, err) : null,
            checking && !thread ? h('div', { className: 'wb-fb-hint' }, '正在查看这台机器的留言记录…') : null,
            theThread ? h('div', null,
              h('div', { className: 'wb-fb-issue' }, '最近留言 · ' + fbWhen(theThread.createdAt) + ' · ' + (theThread.message || '').slice(0, 70)),
              replies.length ? replies.map((c, i) => h('div', { key: i, className: 'wb-fb-reply dev' },
                h('div', { className: 'wb-fb-replywho' }, '💬 开发者回复' + (c.at ? ' · ' + fbWhen(c.at) : '')),
                h('div', { className: 'wb-fb-replybody' }, c.text))) : h('div', { className: 'wb-fb-hint' }, '开发者还没有回复。点「刷新开发者回复」查看最新状态。'),
            ) : (thread ? h('div', { className: 'wb-fb-hint' }, '还没有找到这台机器的留言记录。发送后会显示在这里。') : null),
          ),
          h('div', { className: 'wb-fb-foot' }, '留言保存在本机 DSH 服务的加密 feedback.json 中，不上传 GitHub 或第三方。会带上当前署名、机器码、版本和任教信息；不会包含学生姓名或成绩。'),
        ),
      );
    }

    return { FeedbackWidget };
  },
});
