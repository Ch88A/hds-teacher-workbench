window.__ModuleLoader__.load({
  id: 'hds-teacher-workbench',
  chunk: 'client.prep.js',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef } = React;

    function PrepView({ data, actions, onBack }) {
          const prof = data.profile || {};
          const tbLabel = (function () { const tt = String(prof.textbook || '').trim(); return !tt ? '' : (/版$/.test(tt) ? tt : tt + '版'); })();
          const profTag = [prof.grade, prof.subject, tbLabel].filter(Boolean).join(' ');
          const myClasses = (data.classes || []).filter((cl) => (prof.classes || []).includes(cl.name));
          const [tab, setTab] = useState('book');
          const [cat, setCat] = useState(null);
          const [catErr, setCatErr] = useState('');
          const [catLoading, setCatLoading] = useState(true);
          const [verifying, setVerifying] = useState(false);
          const [verifyMsg, setVerifyMsg] = useState('');
          const [bookId, setBookId] = useState('');
          const [itemId, setItemId] = useState('');
          const [bookPage, setBookPage] = useState(1);
          const [openCh, setOpenCh] = useState({});
          const [dirCh, setDirCh] = useState('');
          const [sideTab, setSideTab] = useState('brief');
          const [showDir, setShowDir] = useState(false);
          const [sideOpen, setSideOpen] = useState(true);
          const [zoomPct, setZoomPct] = useState(100);
          const [brief, setBrief] = useState(null);
          const [briefLoad, setBriefLoad] = useState(false);
          const [briefErr, setBriefErr] = useState('');
          const [briefFallback, setBriefFallback] = useState(false);
          const [briefReason, setBriefReason] = useState('');
          const [briefSource, setBriefSource] = useState('');
          const [briefNonce, setBriefNonce] = useState(0);
          const [vq, setVq] = useState('');
          const [videos, setVideos] = useState([]);
          const [videosLoad, setVideosLoad] = useState(false);
          const [videosErr, setVideosErr] = useState('');
          const [video, setVideo] = useState(null);
          const [weakCls, setWeakCls] = useState('');
          const [ins, setIns] = useState(null);
          const [insLoad, setInsLoad] = useState(false);
          const [insErr, setInsErr] = useState('');
          const videoRef = useRef(null);
          const readerScrollRef = useRef(null);
          const readerCardRef = useRef(null);
          const videoSearchSeq = useRef(0);
    
          const myClassKey = myClasses.map((cl) => cl.id).join('|');
          const weakSig = (data.analyses || []).map((a) => [a.id, a.status, a.syncedAt || '', a.createdAt || ''].join(':')).join('|') + '|' + String(data.settings && data.settings.analysisSyncAt || '');
          useEffect(() => { if (!weakCls && myClasses.length) setWeakCls(myClasses[0].id || ''); }, [myClassKey]);
          useEffect(() => { if (!myClassKey) return; if (!myClassKey.split('|').includes(weakCls)) setWeakCls(myClasses[0].id || ''); }, [myClassKey]);
    
          useEffect(() => {
            let alive = true;
            (async () => {
              try {
                const r = await actions.getRaw('prep/catalog');
                if (alive) { setCat(r || null); if (!r || !r.ok) setCatErr((r && r.reason) || '读取电子教材目录失败'); }
              } catch (e) { if (alive) setCatErr(String((e && e.message) || e)); }
              finally { if (alive) setCatLoading(false); }
            })();
            return () => { alive = false; };
          }, []);
    
          useEffect(() => {
            if (tab !== 'weak' || !weakCls) return undefined;
            let alive = true; setInsLoad(true); setInsErr('');
            (async () => {
              try {
                const r = await actions.getRaw('class/insight?classId=' + encodeURIComponent(weakCls));
                if (alive) setIns(r || null);
              } catch (e) { if (alive) setInsErr(String((e && e.message) || e)); }
              finally { if (alive) setInsLoad(false); }
            })();
            return () => { alive = false; };
          }, [tab, weakCls, weakSig]);
    
          const catData = (cat && cat.ok && cat.found && cat.catalog) ? cat.catalog : null;
          let selVol = null, selCh = null, selItem = null;
          if (catData && bookId) {
            selVol = (catData.volumes || []).find((v) => v.id === bookId) || null;
            if (selVol) { for (const ch of selVol.chapters || []) { const hit = (ch.items || []).find((it) => it.id === itemId); if (hit) { selCh = ch; selItem = hit; break; } } }
          }
    
          useEffect(() => {
            if (!catData || bookId) return;
            const v = (catData.volumes || [])[0]; if (!v) return;
            const ch = (v.chapters || [])[0]; if (!ch) return;
            const it = (ch.items || []).find((x) => x.kind === 'section') || (ch.items || [])[0];
            setBookId(v.id); setOpenCh({ [ch.id]: true }); setDirCh(ch.id);
            if (it) { setItemId(it.id); setBookPage(Number(it.page || 1) + Number(v.pageOffset || 0)); }
          }, [catData, bookId]);
    
          useEffect(() => { if (catData && selCh && !dirCh) setDirCh(selCh.id); }, [catData, dirCh, selCh && selCh.id]);

          /* 翻页即同步课节：按教材印刷页找「起始页 ≤ 当前页」的最近一个课节；进入下一节（如数学从 25.1 翻到 25.2）时自动换教研卡和视频查询词，不改当前页码。 */
          useEffect(() => {
            if (tab !== 'book' || !selVol) return;
            const curPage = Math.max(1, Math.min(Number(selVol.pages) || 99999, Number(bookPage) || 1));
            const printed = curPage - Number(selVol.pageOffset || 0);
            const anchors = [];
            for (const ch of (selVol.chapters || [])) for (const it of (ch.items || [])) { const pg = Number(it.page) || 0; if (pg > 0 && pg <= printed) anchors.push({ ch, it, pg }); }
            if (!anchors.length) return;
            const bestPg = Math.max.apply(null, anchors.map((x) => x.pg));
            const same = anchors.filter((x) => x.pg === bestPg);
            const keep = same.find((x) => x.it.id === itemId);
            const pick = keep || same[0];
            if (pick && pick.it.id !== itemId) {
              setItemId(pick.it.id); setDirCh(pick.ch.id);
              setOpenCh((prev) => (prev[pick.ch.id] ? prev : Object.assign({}, prev, { [pick.ch.id]: true })));
            }
          }, [tab, bookId, bookPage, itemId, catData && selVol && selVol.id]);

    
          useEffect(() => {
            if (tab !== 'book' || !bookId || !itemId) return undefined;
            if (selItem && selItem.kind === 'full') { setBriefLoad(false); setBriefErr(''); setBrief(null); setBriefFallback(false); setBriefReason(''); return undefined; }
            let alive = true; setBriefLoad(true); setBriefErr(''); setBrief(null); setBriefFallback(false); setBriefReason('');
            (async () => {
              try {
                const r = await actions.postRaw('prep/lesson', { bookId, itemId });
                if (!alive) return;
                if (r && r.ok) { setBrief(r.brief || null); setBriefFallback(!!r.fallback); setBriefReason(r.reason || ''); setBriefSource(r.source || ''); }
                else setBriefErr((r && r.reason) || '教研卡读取失败');
              } catch (e) { if (alive) setBriefErr(String((e && e.message) || e)); }
              finally { if (alive) setBriefLoad(false); }
            })();
            return () => { alive = false; };
          }, [tab, bookId, itemId, briefNonce]);
    
          useEffect(() => { try { if (readerScrollRef.current) readerScrollRef.current.scrollTop = 0; } catch (e) { /* 忽略 */ } }, [bookPage]);
          useEffect(() => {
            if (tab !== 'book' || showDir) return undefined;
            const onKey = (e) => {
              const tg = e.target; const tag = tg && tg.tagName ? String(tg.tagName).toLowerCase() : '';
              if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
              if (e.key === 'ArrowLeft') { setBookPage((p) => Math.max(1, Number(p) - 1)); }
              else if (e.key === 'ArrowRight') { setBookPage((p) => Math.min(Number(selVol && selVol.pages ? selVol.pages : 9999), Number(p) + 1)); }
            };
            window.addEventListener('keydown', onKey);
            return () => { try { window.removeEventListener('keydown', onKey); } catch (e) { /* 忽略 */ } };
          }, [tab, showDir, selVol && selVol.id, selVol && selVol.pages]);
    
          useEffect(() => {
            if (!selItem) return;
            setVq([prof.grade, prof.subject, selVol && selVol.volume].filter(Boolean).join('') + (String(selItem.title || '').replace(/^\d+(?:\.\d+)*[.．、]?\s*/, '') ? ' ' + String(selItem.title || '').replace(/^\d+(?:\.\d+)*[.．、]?\s*/, '') : '') + ' 教学视频');
            setVideos([]); setVideosErr(''); setVideo(null);
          }, [itemId]);

          /* 当前在视频页时，翻到新课时自动重新搜索；切到视频标签也会按当前课时补搜，避免仍显示上一课的视频。 */
          useEffect(() => {
            if (tab !== 'book' || sideTab !== 'video' || !selItem || selItem.kind === 'full') return;
            const qNow = [prof.grade, prof.subject, selVol && selVol.volume].filter(Boolean).join('') + (String(selItem.title || '').replace(/^\d+(?:\.\d+)*[.．、]?\s*/, '') ? ' ' + String(selItem.title || '').replace(/^\d+(?:\.\d+)*[.．、]?\s*/, '') : '') + ' 教学视频';
            searchVideos(qNow);
          }, [itemId, sideTab]);
    
          function openUrl(u) { try { window.open(u, '_blank', 'noopener,noreferrer'); } catch (e) { actions.toast('打开链接失败', true); } }
          function copyText(t) { try { navigator.clipboard.writeText(t).then(() => actions.toast('已复制：' + t), () => actions.toast('复制失败', true)); } catch (e) { actions.toast('复制失败', true); } }
          function selectItem(vol, ch, it) {
            setBookId(vol.id); setItemId(it.id); setBookPage(Number(it.page || 1) + Number(vol.pageOffset || 0));
            setOpenCh((prev) => Object.assign({}, prev, { [ch.id]: true })); setDirCh(ch.id); setSideTab('brief'); setShowDir(false);
            setTimeout(() => { try { const el = document.getElementById('wb-prep-book-anchor'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { /* 忽略 */ } }, 120);
          }
          function changeVol(v) {
            const ch = (v.chapters || [])[0]; const it = ch ? ((ch.items || []).find((x) => x.kind === 'section') || (ch.items || [])[0]) : null;
            if (ch && it) { selectItem(v, ch, it); return; }
            setBookId(v.id); setOpenCh({}); setDirCh(ch ? ch.id : '');
            if (ch) setOpenCh({ [ch.id]: true });
            setItemId(it ? it.id : ''); setBookPage(it ? Number(it.page || 1) + Number(v.pageOffset || 0) : 1); setShowDir(false);
          }
          async function refreshCatalog() {
            if (verifying) return; setVerifying(true); setVerifyMsg('');
            try {
              const r = await actions.postRaw('prep/catalog', { refresh: true });
              if (r && r.ok) { setCat(r); setVerifyMsg(r.warning || ((r.verify && r.verify.ok && !r.verify.changed) ? '已与官方平台核对：教材版本、页数与更新时间一致。' : '已刷新')); }
              else setVerifyMsg((r && r.reason) || '核对失败');
            } catch (e) { setVerifyMsg(String((e && e.message) || e)); }
            finally { setVerifying(false); }
          }
          async function searchVideos(qArg) {
            const q0 = String(typeof qArg === 'string' ? qArg : (vq || '')).trim(); if (!q0) return;
            const seq = ++videoSearchSeq.current;
            setVideosLoad(true); setVideosErr(''); setVideos([]); setVideo(null);
            try {
              const url = 'prep/videos?q=' + encodeURIComponent(q0) + '&grade=' + encodeURIComponent(prof.grade || '') + '&subject=' + encodeURIComponent(prof.subject || '') + '&textbook=' + encodeURIComponent(tbLabel || '') + '&volume=' + encodeURIComponent(String((selVol && selVol.volume) || '')) + '&lesson=' + encodeURIComponent(String((selItem && selItem.title) || ''));
              const r = await actions.getRaw(url); if (seq !== videoSearchSeq.current) return;
              if (r && r.ok) setVideos(r.items || []); else { setVideos([]); setVideosErr((r && r.reason) || '视频搜索失败'); }
            }
            catch (e) { if (seq === videoSearchSeq.current) setVideosErr(String((e && e.message) || e)); }
            finally { if (seq === videoSearchSeq.current) setVideosLoad(false); }
          }
          function fullReader() {
            try {
              const el = readerCardRef.current; if (!el) return;
              if (document.fullscreenElement) { document.exitFullscreen(); return; }
              if (el.requestFullscreen) el.requestFullscreen(); else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
            } catch (e) { /* 忽略 */ }
          }
          function toggleFullscreen() {
            const el = videoRef.current; if (!el) return;
            try {
              if (document.fullscreenElement) { document.exitFullscreen(); return; }
              if (el.requestFullscreen) el.requestFullscreen(); else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
            } catch (e) { actions.toast('当前窗口不支持全屏', true); }
          }
          function localBankCount(clsId, topic) {
            const clsName = (myClasses.find((x) => x.id === clsId) || {}).name || '';
            const t0 = String(topic || '').replace(/\s+/g, '').slice(0, 10);
            return (data.errorBank || []).filter((b) => (b.classId === clsId || b.className === clsName) && t0 && String(b.topic || '').replace(/\s+/g, '').includes(t0)).length;
          }
    
          const topbar = h('div', { className: 'wb-prep-topbar wb-prep-topbar-rich' },
            h('button', { type: 'button', className: 'wb-prep-backglass', onClick: onBack, title: '返回工作台' }, '← 返回'),
            h('div', { className: 'wb-prep-tabs wb-prep-tabstop wb-prep-tabstop-left' },
              h('button', { type: 'button', title: '电子教材、教研卡与教学视频', className: 'wb-prep-tab' + (tab === 'book' ? ' on' : ''), onClick: () => setTab('book') }, '① 电子备课'),
              h('button', { type: 'button', title: '从班级学情薄弱点出发，找练习与微课', className: 'wb-prep-tab' + (tab === 'weak' ? ' on' : ''), onClick: () => setTab('weak') }, '② 薄弱击破'),
            ),
            h('span', { className: 'wb-prep-topicon' }, '⚡'),
            h('span', { className: 'wb-prep-toptitle' }, '一键备课'),
            h('span', { className: 'wb-prep-topline' }),
            h('span', { className: 'wb-prep-topmeta', title: '来自个人资料；修改后自动更新' }, '👩‍🏫 ' + (prof.name || '老师') + '　' + (prof.grade || '未填年级') + ' · ' + (prof.subject || '未填学科') + ' · ' + (prof.textbook || '未填教材版本') + ' · 任教 ' + myClasses.length + ' 个班'),
            h('span', { style: { flex: '1 1 auto' } }),
          );
    
          let body = null;
          if (tab === 'weak') {
            const ov = (ins && ins.overview) || {};
            const weakTopics = Array.isArray(ov.weakTopics) ? ov.weakTopics : [];
            const examName = (ins && ins.analysis && ins.analysis.examName) || '';
            const clsNow = myClasses.find((x) => x.id === weakCls);
            const localCounts = weakTopics.map((w) => localBankCount(weakCls, w.topic));
            const localTotal = localCounts.reduce((a0, b0) => a0 + b0, 0);
            const minRate = weakTopics.length ? Math.min.apply(null, weakTopics.map((w) => Number(w.rate) || 0)) : 0;
            const ratePctOf = (r) => Math.round((Number(r) || 0) * 1000) / 10;
    
            let listEl;
            if (insLoad && !ins) listEl = h('div', { className: 'wb-prep-wempty' }, '正在读取本班最近一次成绩分析的薄弱点…');
            else if (insErr) listEl = h('div', { className: 'wb-prep-wempty err' }, '读取班级学情失败：' + insErr);
            else if (!ins || !ins.found) listEl = h('div', { className: 'wb-prep-wempty' }, '这个班还没有可用的成绩分析。请先在「班级成绩分析」完成一次分析，薄弱点会自动出现在这里。');
            else if (!weakTopics.length) listEl = h('div', { className: 'wb-prep-wempty' }, '本次分析没有识别到薄弱知识点（需要逐题得分/知识点数据）。');
            else listEl = h('div', { className: 'wb-prep-weaklist' }, weakTopics.map((w, i) => {
              const topic = String(w.topic || '').trim();
              const ratePct = ratePctOf(w.rate);
              const baseKey = [profTag, topic].filter(Boolean).join(' ');
              const kwPractice = baseKey + ' 同步练习 作业';
              const kwMicro = baseKey + ' 微课 视频';
              const zxPractice = 'https://search.zxxk.com/doc/?kw=' + encodeURIComponent(kwPractice);
              const zxMicro = 'https://search.zxxk.com/doc/?kw=' + encodeURIComponent(kwMicro);
              const bingVideo = 'https://cn.bing.com/videos/search?q=' + encodeURIComponent(baseKey + ' 教学示范课 优质课 比赛 视频');
              const localN = localCounts[i] || 0;
              return h('article', { className: 'wb-prep-wcard' + (i < 2 ? ' priority' : ''), key: w.topic || ('weak' + i) },
                h('div', { className: 'wb-prep-whead' },
                  h('span', { className: 'wb-prep-wrank' }, String(i + 1).padStart(2, '0')),
                  h('div', { className: 'wb-prep-wmainbox' },
                    h('div', { className: 'wb-prep-wtitle' }, topic),
                    h('div', { className: 'wb-prep-wmeta' }, i < 2 ? '建议优先讲评' : '建议安排针对性练习', localN ? h('button', { type: 'button', className: 'wb-prep-inlinelink', onClick: () => actions.go({ name: 'bank' }) }, ' · 📚 本地错题 ' + localN + ' 道 →') : h('span', null, ' · 暂无本地错题')),
                  ),
                  h('div', { className: 'wb-prep-wscore' }, h('b', null, ratePct + '%'), h('span', null, '得分率')),
                ),
                h('div', { className: 'wb-prep-wbar' }, h('i', { style: { width: Math.max(3, Math.min(100, ratePct)) + '%' } })),
                h('div', { className: 'wb-prep-wactions' },
                  h('button', { type: 'button', className: 'wb-prep-wbtn primary', title: '打开学科网搜索同步练习作业（沿用浏览器已登录会员账号）', onClick: () => openUrl(zxPractice) }, '📝 找练习'),
                  h('button', { type: 'button', className: 'wb-prep-wbtn', title: '打开学科网搜索本课时微课', onClick: () => openUrl(zxMicro) }, '🎬 找微课'),
                  h('button', { type: 'button', className: 'wb-prep-wbtn', title: '用 Bing 搜教学示范课/优质课比赛视频', onClick: () => openUrl(bingVideo) }, '▶ 教学视频'),
                ),
                h('div', { className: 'wb-prep-wkw' },
                  h('span', { className: 'wb-prep-wkwlabel' }, '🔍'),
                  h('span', { className: 'wb-prep-wkwtext', title: kwPractice }, kwPractice),
                  h('button', { type: 'button', className: 'wb-prep-copybtn', title: '复制检索词', onClick: () => copyText(kwPractice) }, '复制'),
                ),
              );
            }));
    
            body = h('div', { className: 'wb-prep-weakwrap' },
              h('div', { className: 'wb-prep-weaktop' },
                h('div', { className: 'wb-prep-classbar' },
                  h('span', { className: 'wb-prep-classlabel' }, '任教班级'),
                  h('select', { className: 'wb-prep-classsel', value: weakCls, onChange: (e) => setWeakCls(e.target.value) },
                    myClasses.length ? myClasses.map((cl) => h('option', { key: cl.id, value: cl.id }, cl.name + '（' + ((cl.students || []).length) + ' 人）')) : h('option', { value: '' }, '暂无任教班级')),
                  examName ? h('span', { className: 'wb-prep-examchip' }, '最近考试 · ' + examName) : h('span', { className: 'wb-prep-examchip' }, '最近一次分析'),
                ),
                h('span', { style: { flex: '1 1 auto' } }),
                h('button', { type: 'button', className: 'wb-prep-weaktoplink', onClick: () => actions.go({ name: 'class', classId: weakCls }) }, '查看班级学情 →'),
              ),
              h('div', { className: 'wb-prep-weakhead' },
                h('div', { className: 'wb-prep-weakheadmain' },
                  h('div', { className: 'wb-prep-weakheadtitle' }, '🎯 薄弱击破'),
                  h('div', { className: 'wb-prep-weakheaddesc' }, (clsNow ? clsNow.name + ' · ' : '') + (examName || '最近一次分析') + ' · 按得分率从低到高，先讲评最低分再练同类题'),
                ),
                h('div', { className: 'wb-prep-weakmetrics' },
                  h('span', { className: 'wb-prep-wmetric' }, h('b', null, weakTopics.length || '—'), ' 个薄弱点'),
                  h('span', { className: 'wb-prep-wmetric' }, h('b', null, weakTopics.length ? ratePctOf(minRate) + '%' : '—'), ' 最低得分率'),
                  h('span', { className: 'wb-prep-wmetric' }, h('b', null, localTotal || '—'), ' 道本地错题'),
                ),
              ),
              insLoad ? h('div', { className: 'wb-prep-wloading' }, '正在刷新薄弱点…') : null,
              listEl,
              h('div', { className: 'wb-prep-weakfoot' },
                h('span', null, '💡 练习/微课/视频链接在浏览器打开，沿用你已登录的学科网会员账号；工作台不保存账号密码。'),
                h('span', { style: { flex: '1 1 auto' } }),
                weakTopics.length ? h('button', { type: 'button', className: 'wb-prep-weaktoplink', onClick: () => copyText(weakTopics.map((w) => w.topic).join('；')) }, '⧉ 复制薄弱点清单') : null,
                weakCls && weakTopics.length ? h('button', { type: 'button', className: 'wb-prep-weaktoplink solid', onClick: () => { setTab('book'); } }, '去电子备课 →') : null,
              ),
            );
          } else if (catLoading && !cat) {
            body = h('div', { className: 'wb-panel' }, h('div', { className: 'wb-note' }, '正在读取官方电子教材目录…'));
          } else if (catErr) {
            body = h('div', { className: 'wb-panel' }, h('div', { className: 'wb-note', style: { color: '#b4232c' } }, catErr), h('button', { type: 'button', className: 'wb-prep-resbtn', onClick: () => location.reload() }, '重新加载'));
          } else if (!catData) {
            body = h('div', { className: 'wb-panel' },
              h('h2', { style: { marginTop: 0, fontSize: '17px', color: '#1e474e' } }, '这个教材版本还没有电子目录'),
              h('p', { className: 'wb-prep-note', style: { fontSize: '13px' } }, (cat && cat.reason) || '当前已收录「人教·数学·九年级」的官方电子教材目录。'),
              h('div', { className: 'wb-prep-resbtns' },
                h('button', { type: 'button', className: 'wb-prep-resbtn primary', onClick: () => openUrl('https://basic.smartedu.cn/') }, '打开国家中小学智慧教育平台'),
                h('button', { type: 'button', className: 'wb-prep-resbtn', onClick: () => openUrl('https://www.pep.com.cn/') }, '打开人教社官网'),
              ),
              h('div', { className: 'wb-prep-note', style: { marginTop: '12px' } }, '如需我继续收录其他教材版本，请告诉我版本名；电子教材仅接入官方公开页面，不复制、不传播整本教材。'),
            );
          } else if (!selVol) {
            body = h('div', { className: 'wb-panel' }, h('div', { className: 'wb-note' }, (catData.volumes || []).length ? '正在打开电子教材…' : '当前版本暂无可用的电子教材册次'));
          } else {
            const vlist = (catData.volumes || []).map((v) =>
              h('button', { type: 'button', key: v.id, className: 'wb-prep-vol' + (selVol && v.id === selVol.id ? ' on' : ''), onClick: () => changeVol(v) }, v.volume));
            const dirChapters = selVol ? (selVol.chapters || []) : [];
            const dirChNow = dirChapters.find((x) => x.id === dirCh) || selCh || dirChapters[0] || null;
            const chapterTabs = h('div', { className: 'wb-prep-chaptertabs' }, dirChapters.map((ch) =>
              h('button', { key: ch.id, type: 'button', className: 'wb-prep-chaptertab' + (dirChNow && ch.id === dirChNow.id ? ' on' : ''), title: '点击直接跳到本章第一课', onClick: () => { const first = (ch.items || []).find((x) => x.kind === 'section') || (ch.items || [])[0]; if (first) selectItem(selVol, ch, first); else setDirCh(ch.id); } }, ch.title)));
            const lessonTiles = dirChNow ? h('div', { className: 'wb-prep-lesson-tiles' }, (dirChNow.items || []).map((it) =>
              h('button', { key: it.id, type: 'button', className: 'wb-prep-lessontile' + (it.id === itemId ? ' on' : '') + (it.kind !== 'section' ? ' aux' : ''), onClick: () => selectItem(selVol, dirChNow, it) },
                h('span', { className: 'wb-prep-lesstitle' }, it.title),
                h('span', { className: 'wb-prep-lesspg' }, 'p.' + it.page + (it.kind !== 'section' ? ' · 拓展' : '')))) ) : null;
    
            const pageNo = Math.max(1, Math.min(Number(selVol ? selVol.pages : 1) || 1, Number(bookPage) || 1));
            const tocPending = !!(catData.tocUnverified || (selVol && selVol.tocUnverified));
            const itemStartPage = selItem ? Math.max(1, Math.min(selVol.pages, Number(selItem.page || 1) + Number(selVol.pageOffset || 0))) : 1;
            const pageImg = selVol && itemId ? h('img', {
              src: selVol.pagesBase + pageNo + '.jpg',
              alt: (selItem ? selItem.title + ' · ' : '') + '教材第 ' + Math.max(1, pageNo - Number(selVol.pageOffset || 0)) + ' 页',
              draggable: false,
              loading: 'eager',
              decoding: 'async',
              onDoubleClick: () => setZoomPct((z) => (z >= 150 ? 100 : 160)),
              title: '双击切换 100% / 160% 高清阅读',
              onError: (e) => { try { e.currentTarget.style.opacity = '0.2'; } catch (e2) { /* 忽略 */ } },
            }) : null;
            const bookTop = selItem ? h('div', { className: 'wb-prep-booktop' },
              h('b', null, selItem.title),
              h('span', { className: 'wb-prep-tag', style: { padding: '2px 7px' } }, selVol.volume + ' · 人教版'),
              h('span', { className: 'wb-prep-note' }, '教材第 ' + selItem.page + ' 页起'),
              h('span', { style: { flex: '1 1 auto' } }),
              h('button', { type: 'button', className: 'wb-prep-resbtn', disabled: pageNo <= 1, onClick: () => setBookPage(pageNo - 1) }, '‹ 上一页'),
              h('span', { className: 'wb-prep-pageno' }, '第 ' + pageNo + ' / ' + selVol.pages + ' 页'),
              h('button', { type: 'button', className: 'wb-prep-resbtn', disabled: pageNo >= selVol.pages, onClick: () => setBookPage(pageNo + 1) }, '下一页 ›'),
            ) : null;
    
            const briefEls = brief ? [
              h('div', { key: 'st', className: 'wb-prep-brief' },
                h('div', { style: { display: 'flex', gap: '8px', alignItems: 'flex-start', flexWrap: 'wrap' } },
                  h('div', { style: { flex: '1 1 220px' } }, h('h2', null, '📌 ' + selItem.title), h('div', { className: 'wb-prep-note' }, '官方教材第 ' + selItem.page + ' 页起 · 教研卡供备课参考')),
                  h('span', { className: 'wb-prep-tag', style: { background: '#E4F4F1', color: '#0E6A6B', borderColor: '#bfe1de' } }, (briefSource === 'builtin' || briefSource === 'seed') ? '精备教研卡' : (briefSource === 'basic' ? '学科基础导读' : (briefSource === 'ai-deep' ? 'AI 精写教研卡' : (briefFallback ? '基础导读 · 可重试' : 'AI 教研卡')))),
                ),
                briefFallback && briefReason ? h('div', { className: 'wb-prep-note', style: { background: '#fff5e6', border: '1px solid #f1dcb6', borderRadius: '9px', padding: '8px 10px', marginTop: '9px', color: '#8a550e' } }, briefReason) : null,
                h('h3', null, '📘 新课标要求'), h('p', null, brief.standards || '—'),
                h('h3', null, '⭐ 教学重点'), h('ul', null, (brief.keyPoints || []).map((x, i) => h('li', { key: i }, x))),
                h('h3', null, '🧗 教学难点'), h('ul', null, (brief.difficulties || []).map((x, i) => h('li', { key: i }, x))),
                h('h3', null, '🧩 经典例题'), (brief.examples && brief.examples.length) ? brief.examples.map((ex, i) => h('div', { key: i, className: 'wb-prep-ex' },
                  h('b', null, '例 ' + (i + 1) + ' · ' + (ex.title || '典型例题')), h('p', null, ex.problem || ''), h('div', { className: 'ans' }, '思路与解答：' + (ex.method || ''))) ) : h('p', { className: 'wb-prep-note' }, '这一节暂未生成例题，可看教材页上的例题；点下方「重试生成」可再试。'),
                h('h3', null, '🔥 必考 / 高频考点'), h('div', { className: 'wb-prep-tags' }, (brief.examPoints || []).map((x, i) => h('span', { key: i, className: 'wb-prep-tag' }, x))),
                brief.summary ? h('div', { className: 'wb-prep-note', style: { marginTop: '12px', background: '#f4faf9', borderLeft: '3px solid #76c2bc', borderRadius: '0 8px 8px 0', padding: '8px 10px' } }, '💡 ' + brief.summary) : null,
                h('div', { style: { display: 'flex', gap: '8px', marginTop: '12px', flexWrap: 'wrap', alignItems: 'center' } },
                  h('button', { type: 'button', className: 'wb-prep-resbtn', onClick: () => setBriefNonce((x) => x + 1) }, briefFallback ? '🔄 重试生成 AI 教研卡' : '🔄 重新生成'),
                  h('span', { className: 'wb-prep-note' }, '教研卡内容请结合学情选用；教材原文以官方页面为准。'),
                ),
              ),
            ] : null;
    
            const videoPanel = h('div', { className: 'wb-prep-video' },
              h('div', { className: 'wb-prep-videohead' },
                h('b', null, '🎬 教学视频'),
                h('span', { style: { flex: '1 1 auto' } }),
                h('span', { className: 'wb-prep-note', style: { fontSize: '11px' } }, '站内播放 · 不跳转网页'),
              ),
              h('div', { className: 'wb-prep-videosearch' },
                h('input', { value: vq, placeholder: '输入课节关键词，找教学视频', onChange: (e) => setVq(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') searchVideos(); } }),
                h('button', { type: 'button', onClick: () => searchVideos(), disabled: videosLoad }, videosLoad ? '搜索中…' : '站内搜'),
              ),
              h('div', { className: 'wb-prep-videoframe', ref: videoRef },
                video ? h('iframe', { src: video.embed, title: video.title, allowFullScreen: true, allow: 'autoplay; fullscreen; encrypted-media; picture-in-picture', sandbox: 'allow-scripts allow-same-origin allow-presentation', frameBorder: '0' })
                  : h('div', { style: { textAlign: 'center', padding: '18px 10px' } },
                      h('div', { style: { fontSize: '34px', lineHeight: 1, color: '#2AB3A6', marginBottom: '7px' } }, '▶'),
                      h('div', { style: { fontSize: '13px', fontWeight: 700, color: '#d8f0ed' } }, '点「站内搜」找到本节教学视频'),
                      h('div', { style: { fontSize: '11px', color: '#8fb4b5', marginTop: '4px' } }, '小窗播放，可一键全屏')),
              ),
              video ? h('div', { className: 'wb-prep-videotitle' }, '▶ ' + video.title) : null,
              h('div', { className: 'wb-prep-videobtns' },
                video ? h('button', { type: 'button', className: 'wb-prep-darkbtn', onClick: toggleFullscreen }, '⛶ 一键全屏') : null,
                h('span', { className: 'wb-prep-note', style: { fontSize: '11px' } }, '倍速与清晰度请在播放器内选择（高清优先）'),
              ),
              videosErr ? h('div', { className: 'wb-prep-note', style: { color: '#ffd28a', padding: '0 13px 8px' } }, videosErr) : null,
              videos.length ? h('div', { className: 'wb-prep-videolist' }, videos.slice(0, 6).map((v) => h('button', { key: v.bvid, type: 'button', className: 'wb-prep-vitembtn', onClick: () => { setVideo(v); } }, '▶ ' + v.title + (v.author ? ' — ' + v.author : '')))) : (videosLoad ? h('div', { className: 'wb-prep-note', style: { padding: '0 13px 10px' } }, '正在搜索全网教学视频…') : null),
              h('div', { className: 'wb-prep-note', style: { padding: '0 13px 12px', color: '#91b7b5' } }, '视频来自 B 站公开搜索，仅作备课参考；版权归原作者。播放已锁定在本页内，点击播放器标题/站点链接不会跳出页面；倍速、清晰度在播放器内选择。'),
            );
    
            const sideTabs = h('div', { className: 'wb-prep-sidetabs' },
              h('button', { type: 'button', className: 'wb-prep-sidetab' + (sideTab === 'brief' ? ' on' : ''), onClick: () => setSideTab('brief') }, '📌 教研卡'),
              h('button', { type: 'button', className: 'wb-prep-sidetab' + (sideTab === 'video' ? ' on' : ''), onClick: () => setSideTab('video') }, '🎬 教学视频'),
            );
            const fullPending = selItem && selItem.kind === 'full';
            const sideContent = sideTab === 'brief' ? (fullPending ? h('div', { className: 'wb-prep-brief' },
                h('h2', null, '📌 ' + (selVol ? selVol.title : '整本教材')),
                h('div', { className: 'wb-prep-note', style: { marginTop: '4px' } }, '该教材已按个人资料匹配到国家平台官方电子教材，但目前章节目录还没有完成核验收录，所以先提供「整本教材（逐页阅读）」。'),
                h('div', { className: 'wb-prep-note', style: { marginTop: '8px' } }, '核验完成后，这里会按每一课节显示：新课标要求、教学重点、教学难点、经典例题、必考/高频考点。'),
                h('div', { className: 'wb-prep-tags', style: { marginTop: '10px' } }, h('span', { className: 'wb-prep-tag' }, '已匹配：' + (catData.edition || selVol.edition || '官方版本')), h('span', { className: 'wb-prep-tag' }, '年级：' + (catData.grade || '')), h('span', { className: 'wb-prep-tag' }, '学科：' + (catData.subject || ''))),
                h('div', { className: 'wb-prep-note', style: { marginTop: '10px' } }, '请点左侧「📚 电子教材目录」确认册次；直接用工具栏翻页或键盘 ← / → 查看教材内容。'),
              ) : h('div', null,
                briefLoad && !brief ? h('div', { className: 'wb-prep-brief' }, h('div', { className: 'wb-prep-note', style: { fontSize: '13px' } }, '⏳ 正在生成这一节的「重点·难点·新课标·经典例题·高频考点」教研卡…'), h('div', { className: 'wb-prep-note', style: { marginTop: '6px' } }, '第一次点击该课节会等几秒；生成后会缓存，下次秒开。')) : null,
                briefErr ? h('div', { className: 'wb-prep-brief' }, h('div', { className: 'wb-prep-note', style: { color: '#b4232c' } }, '教研卡读取失败：' + briefErr), h('button', { type: 'button', className: 'wb-prep-resbtn', onClick: () => setBriefNonce((x) => x + 1) }, '重试')) : null,
                briefEls,
              )) : videoPanel;
    
            const readerBar = h('div', { className: 'wb-prep-readerbar' },
              h('div', { className: 'wb-prep-barline wb-prep-barnav' },
                h('button', { type: 'button', className: 'wb-prep-resbtn primary', onClick: () => setShowDir(true), title: '打开电子教材目录' }, '📚 教材目录'),
                h('span', { style: { flex: '1 1 auto' } }),
                h('button', { type: 'button', className: 'wb-prep-resbtn', disabled: pageNo <= 1, onClick: () => setBookPage(pageNo - 1), title: '上一页（键盘 ←）' }, '‹ 上一页'),
                h('span', { className: 'wb-prep-pageno', title: '当前页 / 总页数' }, pageNo + ' / ' + selVol.pages),
                h('button', { type: 'button', className: 'wb-prep-resbtn', disabled: pageNo >= selVol.pages, onClick: () => setBookPage(pageNo + 1), title: '下一页（键盘 →）' }, '下一页 ›'),
                h('button', { type: 'button', className: 'wb-prep-resbtn', onClick: fullReader, title: '全屏阅读教材页' }, '⛶ 全屏'),
              ),
              h('div', { className: 'wb-prep-barline wb-prep-barview' },
                h('button', { type: 'button', className: 'wb-prep-resbtn', onClick: () => setBookPage(itemStartPage), title: '回到本节开始的教材页' }, '节首 p.' + itemStartPage),
                h('span', { className: 'wb-prep-vsep' }),
                h('button', { type: 'button', className: 'wb-prep-resbtn', onClick: () => setZoomPct((z) => Math.max(60, z - 10)), title: '缩小页面' }, 'A−'),
                h('span', { className: 'wb-prep-zoomval' }, zoomPct + '%'),
                h('button', { type: 'button', className: 'wb-prep-resbtn', onClick: () => setZoomPct((z) => Math.min(300, z + 10)), title: '放大页面，可左右滚动' }, 'A+'),
                h('button', { type: 'button', className: 'wb-prep-resbtn', onClick: () => setZoomPct(100), title: '适合宽度：页图占满阅读区宽度' }, '适宽'),
                h('span', { style: { flex: '1 1 auto' } }),
                h('button', { type: 'button', className: 'wb-prep-resbtn', onClick: () => { setZoomPct(150); setSideOpen(false); }, title: '高清大图：放大教材并收起右侧栏' }, '高清大图'),
                h('button', { type: 'button', className: 'wb-prep-resbtn', onClick: () => setSideOpen((v) => !v), title: '在宽屏阅读与教研卡侧栏间切换' }, sideOpen ? '宽屏阅读' : '展开教研卡'),
              ),
            );
            const dirModal = showDir ? h('div', { className: 'wb-prep-dirbackdrop', onClick: (e) => { if (e.target === e.currentTarget) setShowDir(false); } },
              h('div', { className: 'wb-prep-dirmodal' },
                h('div', { className: 'wb-prep-dirhead' },
                  h('div', { style: { flex: '1 1 300px' } }, h('div', { style: { fontSize: '18px', fontWeight: 800, color: '#173d44' } }, '📚 选择电子教材课题'), h('div', { className: 'wb-prep-note' }, '点册次、章节或课节都会立即翻开对应课本页并跳转，不用二次点击。')),
                  h('button', { type: 'button', className: 'wb-prep-resbtn', onClick: () => setShowDir(false) }, '✕ 关闭'),
                ),
                h('div', { className: 'wb-prep-dirhead', style: { marginTop: '8px' } }, h('div', { style: { flex: '1 1 auto' } }, h('span', { className: 'wb-prep-note' }, '册次：')), h('div', { className: 'wb-prep-vols', style: { marginBottom: 0, flex: '0 0 auto' } }, vlist)),
                chapterTabs,
                lessonTiles,
                h('div', { className: 'wb-prep-note', style: { marginTop: '9px' } }, tocPending ? '💡 该教材的官方章节目录尚未核验完成，目前可先「整本教材（逐页阅读）」。' : '💡 目录按国家中小学智慧教育平台官方电子教材目录页核对，页码为教材印刷页。'),
              ),
            ) : null;
    
            body = h('div', null,
              h('div', { className: 'wb-prep-bookhead' },
                h('div', { style: { flex: '1 1 360px' } },
                  h('div', { style: { fontSize: '16px', fontWeight: 800, color: '#173d44', display: 'flex', gap: '7px', alignItems: 'center', flexWrap: 'wrap' } }, '📗 电子课本', h('span', { className: 'wb-prep-tag', style: { padding: '2px 8px', background: '#E6F4F3', color: '#0F6F78', borderColor: '#bfe1de' } }, '人教 · 九年级 · ' + selVol.volume)),
                  h('div', { className: 'wb-prep-source' }, tocPending ? ('国家平台官方电子教材已匹配 · 章节目录待核验 · 可先「整本教材（逐页阅读）」 · 键盘 ← / → 翻页') : ((catData.source && catData.source.name || '国家中小学智慧教育平台') + ' · 官方元数据已核对 ' + String(catData.checkedAt || '').slice(0, 10) + ' · 键盘 ← / → 也可翻页' + (selVol && selVol.coverage === 'partial' ? (' · ⚠ ' + String(selVol.coverageNote || '部分章节待补录')) : ''))),
                ),
                h('button', { type: 'button', className: 'wb-prep-resbtn', disabled: verifying, onClick: refreshCatalog }, verifying ? '核对中…' : '🔄 与官方平台核对/刷新'),
              ),
              verifyMsg ? h('div', { className: 'wb-prep-note', style: { marginBottom: '8px', color: '#0c6e72', background: '#ecf8f7', border: '1px solid #c9e7e4', borderRadius: '8px', padding: '6px 10px' } }, verifyMsg) : null,
    
              h('div', { className: 'wb-prep-study-grid' + (sideOpen ? '' : ' wide') },
                h('div', { className: 'wb-prep-reader', id: 'wb-prep-book-anchor', ref: readerCardRef },
                  readerBar,
                  h('div', { className: 'wb-prep-readerscroll', ref: readerScrollRef },
                    pageImg ? h('div', { className: 'wb-prep-pagesheet', style: { width: zoomPct + '%' } }, pageImg)
                      : h('div', { className: 'wb-prep-note', style: { padding: '30px' } }, '请点上方「电子教材目录」选择课节'),
                  ),
                  h('div', { className: 'wb-prep-readerfoot' },
                    h('button', { type: 'button', className: 'wb-prep-pagebtn', disabled: pageNo <= 1, onClick: () => setBookPage(pageNo - 1) }, '‹ 上一页'),
                    h('span', { className: 'wb-prep-pageno' }, '第 ' + pageNo + ' 页 · 教材第 ' + Math.max(1, pageNo - Number(selVol.pageOffset || 0)) + ' 页'),
                    h('button', { type: 'button', className: 'wb-prep-pagebtn', disabled: pageNo >= selVol.pages, onClick: () => setBookPage(pageNo + 1) }, '下一页 ›'),
                    h('span', { style: { flex: '1 1 auto' } }),
                    h('span', { className: 'wb-prep-note' }, '点目录换课题 · 旁边可收起/展开教研卡'),
                  ),
                ),
                sideOpen ? h('div', { className: 'wb-prep-side' }, sideTabs, sideContent) : null,
              ),
              h('div', { className: 'wb-prep-note', style: { marginTop: '7px', padding: '0 4px' } }, '教材页图来自国家中小学智慧教育平台官方公开页面；仅供个人备课时查看，请勿复制、传播或用于商业用途。'),
              dirModal,
            );
          }
          return h('div', null, topbar, body);
        }

    return { PrepView };
  },
});
