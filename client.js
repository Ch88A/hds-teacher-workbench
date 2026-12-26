/**
 * HDS教师工作台 · 面板半 v0.2
 * 卡片 → 卡片详情 → 设置；课程可设日期/时段/班级（按班级配色）；
 * 班级学情：整体学情 / 成绩单 / 成绩分析（上传试卷·答案·答题卡）/ 班级错题库；
 * 成绩可从七天网络导入（未登录先弹登录框）。
 */
window.__ModuleLoader__.load({
  id: 'hds-teacher-workbench',
  factory(require) {
    const React = require('react');
    let ReactDOM = null;
    try { ReactDOM = require('react-dom'); } catch (e) { ReactDOM = null; }
    const h = React.createElement;
    const { useState, useEffect, useCallback, useRef } = React;
    let WB_ANIM = true;
    let WB_LAST_CLICK = null;
    let WB_TIMETABLE_DIRTY = false; /* CourseTablePanel 未保存草稿标记；PanelApp 切页前用 */

    /* DSH 同包 chunk：首屏不加载「我有话说」「备份恢复」，点击时才 require.async。 */
    const WB_CHUNK_COMPONENTS = {};
    function wbLoadClientChunk(name) {
      if (WB_CHUNK_COMPONENTS[name]) return Promise.resolve(WB_CHUNK_COMPONENTS[name]);
      if (!require || typeof require.async !== 'function') return Promise.reject(new Error('当前 DSH 不支持客户端 chunk 加载'));
      return require.async('./client.' + name + '.js').then(function (m) { WB_CHUNK_COMPONENTS[name] = m; return m; });
    }

    function appUrl(rel) {
      const path = String(rel || '').replace(/^\/+/, '');
      try {
        const base = typeof document !== 'undefined' ? String(document.baseURI || '') : '';
        if (/^https?:/.test(base) || base.indexOf('dsh-app://app/') === 0) return new URL(path, base).href;
      } catch (e) { /* 忽略 */ }
      return '/' + path;
    }
    const API = appUrl('my-workbench/api/');
    /* 姓名输入框提示写“王老师”，已有老师后缀时不要再次拼接成“王老师 老师”。 */
    function wbTeacherLabel(name) { const s = String(name || '').trim(); return !s ? '老师' : (/(老师|教师)$/.test(s) ? s : s + ' 老师'); }

    /* 后台没更新时（新前台 + 旧后台）把资料暂存本机，重启后以后台为准 */
    const LS_KEY = 'mywb.profile.v1';
    function readLocalProfile() {
      try { return JSON.parse(window.localStorage.getItem(LS_KEY) || 'null'); } catch (e) { return null; }
    }
    function writeLocalProfile(p) {
      try { window.localStorage.setItem(LS_KEY, JSON.stringify(p)); } catch (e) { /* 忽略 */ }
    }
    const BUILTIN_VERSIONS = ['人教版', '北师大版', '沪科版', '华东师大版', '苏科版', '浙教版',
      '湘教版', '冀教版', '青岛版', '北京版', '鲁教版', '沪教版'];

    async function getJSON(path) {
      const r = await fetch(API + path, { headers: { Accept: 'application/json' }, cache: 'no-store' });
      const v = await r.json().catch(() => null);
      if (!r.ok || !v || v.ok !== true) throw new Error((v && v.reason) || ('HTTP ' + r.status));
      return v;
    }
    async function postJSON(path, body) {
      const r = await fetch(API + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body || {}),
      });
      const v = await r.json().catch(() => null);
      if (!r.ok || !v || v.ok !== true) throw new Error((v && v.reason) || ('HTTP ' + r.status));
      return v;
    }
    /** 下载：先 fetch 成 Blob 再落盘（桌面壳里 window.open 常被拦），失败再退回新窗口 */
    async function saveFile(path, name) {
      const url = API + 'file?path=' + encodeURIComponent(path) + '&download=1';
      try {
        const r = await fetch(url, { credentials: 'include', cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const blob = await r.blob();
        if (!blob || !blob.size) throw new Error('空文件');
        const u = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = u; a.download = String(name || path).split(/[\\/]/).pop() || 'download';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => { try { URL.revokeObjectURL(u); } catch (e) { /* 忽略 */ } }, 30000);
        return true;
      } catch (e) {
        window.open(url, '_blank');
        return false;
      }
    }

    function fmtTime(iso) {
      if (!iso) return '';
      const d = new Date(String(iso));
      if (isNaN(d.getTime())) return String(iso).slice(0, 16).replace('T', ' ');
      const p = (n) => String(n).padStart(2, '0');
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }
    

    
    let WB_STYLE_CSS = ''; let WB_STYLE_VER = '';
    function ensureStyle() {
      if (typeof document === 'undefined' || !WB_STYLE_CSS) return;
      const el = document.getElementById('wb-css');
      if (el && el.getAttribute('data-ver') === WB_STYLE_VER) return;
      if (!el) {
        const nel = document.createElement('style');
        nel.id = 'wb-css';
        nel.textContent = WB_STYLE_CSS;
        nel.setAttribute('data-ver', WB_STYLE_VER);
        document.head.appendChild(nel);
        return;
      }
      el.textContent = WB_STYLE_CSS;
      el.setAttribute('data-ver', WB_STYLE_VER);
    }

    /* ---------------- 小零件 ---------------- */
    class PanelBoundary extends React.Component {
      constructor(props) { super(props); this.state = { err: null }; }
      static getDerivedStateFromError(e) { return { err: e }; }
      componentDidCatch(e, info) { try { console.error('[my-workbench]', e, info); } catch (x) { /* 忽略 */ } }
      render() {
        const e = this.state.err;
        if (!e) return this.props.children;
        return h('div', { style: { padding: '22px', fontFamily: 'inherit' } },
          h('div', { style: { fontSize: '15px', fontWeight: 600, color: '#b4232c', marginBottom: '8px' } }, '工作台出错了'),
          h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: '12px', lineHeight: 1.6, color: '#4a5058' } },
            String((e && (e.stack || e.message)) || e).slice(0, 1200)),
          h('button', { type: 'button', className: 'wb-btn', style: { marginTop: '10px' }, onClick: () => this.setState({ err: null }) }, '重试'));
      }
    }

    /* 数字滚动动画：数据刷新时从旧值平滑滚到新值；关闭动效时立即显示 */
    function CountNum(props) {
      const target = Number(props.value) || 0;
      const [num, setNum] = useState(WB_ANIM ? 0 : target);
      const ref = useRef(WB_ANIM ? 0 : target);
      useEffect(() => {
        if (!WB_ANIM) { ref.current = target; setNum(target); return undefined; }
        const from = Number(ref.current) || 0;
        const to = target;
        if (from === to) { setNum(to); return undefined; }
        const dur = Number(props.duration) || 560;
        const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        let raf = 0;
        const step = (t) => {
          const p = Math.min(1, Math.max(0, (t - t0) / dur));
          const e = 1 - Math.pow(1 - p, 3);
          setNum(from + (to - from) * e);
          if (p < 1) raf = requestAnimationFrame(step); else ref.current = to;
        };
        raf = requestAnimationFrame(step);
        return () => cancelAnimationFrame(raf);
      }, [target, props.duration]);
      return String(Math.round(Number(num) || 0));
    }

    function Modal(props) {
      const [closing, setClosing] = useState(false);
      const close = () => {
        if (closing) return;
        setClosing(true);
        setTimeout(() => { try { props.onClose && props.onClose(); } catch (e) { /* 忽略 */ } }, 180);
      };
      const modalRef = useRef(null);
      useEffect(() => {
        const pm = modalRef.current; const prevFocus = document.activeElement; const prevOverflow = document.body.style.overflow;
        try { document.body.style.overflow = 'hidden'; } catch (e) { /* 忽略 */ }
        try { const first = pm && pm.querySelector('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'); (first || pm || {}).focus && (first || pm).focus(); } catch (e) { /* 忽略 */ }
        const onKey = (e) => {
          if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
          if (e.key !== 'Tab' || !pm) return;
          const list = Array.from(pm.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')).filter((x) => x.offsetParent !== null);
          if (!list.length) { e.preventDefault(); return; }
          const first = list[0], last = list[list.length - 1];
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        };
        document.addEventListener('keydown', onKey, true);
        return () => { document.removeEventListener('keydown', onKey, true); try { document.body.style.overflow = prevOverflow; } catch (e) { /* 忽略 */ } try { prevFocus && prevFocus.focus && prevFocus.focus(); } catch (e) { /* 忽略 */ } };
      }, []);
      const overlay = h('div', { className: 'wb-modal-bg' + ((closing || props.closing) ? ' closing' : ''), onClick: (e) => { if (e.target === e.currentTarget) close(); } },
        (function () {
          let st = props.width ? { width: props.width, maxWidth: '96vw' } : {};
          try {
            if (WB_LAST_CLICK && typeof window !== 'undefined' && window.innerWidth && window.innerHeight) {
              const ox = Math.max(8, Math.min(92, 50 + ((WB_LAST_CLICK.x - window.innerWidth / 2) / window.innerWidth) * 80));
              const oy = Math.max(8, Math.min(92, 50 + ((WB_LAST_CLICK.y - window.innerHeight / 2) / window.innerHeight) * 80));
              st = Object.assign({}, st, { '--wb-ox': ox + '%', '--wb-oy': oy + '%' });
            }
          } catch (e) { /* 忽略 */ }
          return h('div', { ref: modalRef, className: 'wb-modal', style: st, role: 'dialog', 'aria-modal': 'true', 'aria-label': String(props.title || '对话框'), tabIndex: -1 }, h('h3', null, props.title), props.children);
        })());
      /* 弹窗挂到 body：页面切换动画的 transform 会把 fixed 定位变成相对变换容器，导致弹窗跑到顶部被裁切 */
      try {
        if (ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined' && document.body) {
          return ReactDOM.createPortal(overlay, document.body);
        }
      } catch (e) { /* 回退到普通渲染 */ }
      return overlay;
    }
    function Field(props) {
      return h('label', { className: 'wb-field' }, h('span', null, props.label),
        props.children);
    }
    function Toast(props) {
      return h(React.Fragment, null,
        h('div', { className: 'wb-toast' + (props.err ? ' err' : '') }, props.text),
        props.err ? null : h('div', { className: 'wb-rail', 'aria-hidden': 'true' }, h('i'), h('span', { className: 'wb-rail-badge' }, '✓')));
    }

    /* 纸张翻页过渡：生成重测卷 / 一键排位时覆盖展示 */
    function PageFlip(props) {
      return h('div', { className: 'wb-flip-cover', role: 'status', 'aria-live': 'polite' },
        h('div', { className: 'wb-flip-stage' },
          h('div', { className: 'wb-flip-sheet s1' },
            h('span', { className: 'wb-flip-h' }), h('span', { className: 'wb-flip-l' }), h('span', { className: 'wb-flip-l short' }), h('span', { className: 'wb-flip-l' })),
          h('div', { className: 'wb-flip-sheet s2' },
            h('span', { className: 'wb-flip-h' }), h('span', { className: 'wb-flip-l' }), h('span', { className: 'wb-flip-l' }), h('span', { className: 'wb-flip-l short' })),
          h('div', { className: 'wb-flip-sheet s3' },
            h('span', { className: 'wb-flip-h' }), h('span', { className: 'wb-flip-l short' }), h('span', { className: 'wb-flip-l' })),
          h('div', { className: 'wb-flip-pencil' }, '✏️')),
        h('div', { className: 'wb-flip-txt' }, h('b', null, props.title || '正在处理…'), h('span', null, props.sub || '整理原卷 · 重新编号 · 自动排版')));
    }

    /* 共享元素转场：最近分析卡片 → 成绩分析报告 */
    function SharedMorph(props) {
      const m = props.m;
      const r = m.rect || (m.expanded ? m.full : m.origin);
      return h('div', {
        className: 'wb-shared' + (m.expanded ? ' expanded' : '') + (m.fade ? ' fade' : ''),
        style: { left: Math.round(r.left) + 'px', top: Math.round(r.top) + 'px', width: Math.round(r.width) + 'px', height: Math.round(r.height) + 'px' },
        'aria-hidden': 'true',
      },
        h('div', { className: 'wb-shared-in' },
          h('div', { className: 'wb-shared-ic' }, '📈'),
          h('div', { className: 'wb-shared-main' },
            h('div', { className: 'wb-shared-title' }, (m.a.className ? m.a.className + ' · ' : '') + m.a.short),
            h('div', { className: 'wb-shared-meta' }, m.a.meta || ''),
            h('div', { className: 'wb-shared-extra' },
              h('div', { className: 'wb-shared-block' },
                h('div', { className: 'wb-shared-row' }, h('i', { className: 'wb-shared-dot' }), h('span', { className: 'wb-shared-line' })),
                h('div', { className: 'wb-shared-row' }, h('i', { className: 'wb-shared-dot' }), h('span', { className: 'wb-shared-line short' })),
                h('div', { className: 'wb-shared-row' }, h('i', { className: 'wb-shared-dot' }), h('span', { className: 'wb-shared-line' }))),
              h('div', { className: 'wb-shared-block bars' },
                h('div', { className: 'wb-shared-bar' }, h('i', { style: { width: '72%' } })),
                h('div', { className: 'wb-shared-bar' }, h('i', { style: { width: '46%' } })),
                h('div', { className: 'wb-shared-bar' }, h('i', { style: { width: '84%' } })))),
            h('div', { className: 'wb-shared-tip' }, '正在展开成绩分析报告…'))),
        h('div', { className: 'wb-shared-shine' }));
    }

    /* 一键排位：座位小卡片依次落位的过渡（替代纸张翻页） */
    function SeatSweep() {
      const seats = [];
      for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) seats.push({ r, c, i: r * 6 + c });
      const tones = ['#DFF4F0', '#EAF1FE', '#FDF3D6', '#FBE9EE'];
      return h('div', { className: 'wb-seat-sweep', role: 'status', 'aria-live': 'polite' },
        h('div', { className: 'wb-seat-sweep-inner' },
          h('div', { className: 'wb-seat-sweep-card' },
            h('div', { className: 'wb-seat-sweep-head' },
              h('span', { className: 'wb-seat-sweep-ic' }, '🪑'),
              h('div', null, h('b', null, '正在一键排位…'), h('span', null, '按成绩自动排座 · 给每个孩子安排一个合适的位置'))),
            h('div', { className: 'wb-seat-grid' }, seats.map((s) => h('i', {
              key: s.i, className: 'wb-seat-chip' + (s.c === 2 ? ' aisle' : ''),
              style: { '--i': s.i, background: tones[(s.r + s.c) % tones.length] },
            }, String(s.i + 1)))),
            h('div', { className: 'wb-seat-sweep-tip' }, '排好后会直接打开座位表 · 可继续手动调整')),
          h('div', { className: 'wb-seat-sweep-bar' }, h('i'))));
    }

    /* 手绘小插画空状态：书 + 铅笔，线条缓慢画出 + 呼吸 */
    function EmptyDoodle(props) {
      return h('div', { className: 'wb-empty-doodle' + (props.compact ? ' compact' : '') },
        h('svg', { viewBox: '0 0 120 66', width: props.compact ? 78 : 110, height: props.compact ? 46 : 60, fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
          h('path', { d: 'M14 20 C28 17 40 19 54 23 L54 54 C40 50 28 48 14 51 Z', pathLength: 1, className: 'd1' }),
          h('path', { d: 'M54 23 C62 17 74 13 88 12 L86 43 C74 45 62 48 54 54 Z', pathLength: 1, className: 'd2' }),
          h('path', { d: 'M23 29 C29 28 35 29 41 31 M23 37 C29 36 35 37 41 39', pathLength: 1, className: 'd3' }),
          h('path', { d: 'M92 14 L104 19 L83 55 L70 58 L74 46 Z', pathLength: 1, className: 'd4' }),
          h('path', { d: 'M92 14 L89 25', pathLength: 1, className: 'd5' }),
          h('path', { d: 'M53 27 C50 36 50 44 54 53', pathLength: 1, className: 'd6' })),
        h('span', null, props.note));
    }

    /* 铅笔书写骨架屏 */
    function PencilSkeleton() {
      const ln = (arr, k) => arr.map((w, i) => h('div', { key: i, className: 'wb-pencil-line', style: { width: w + '%', animationDelay: (i * 0.13 + k * 0.1) + 's' } }));
      return h('div', { className: 'wb-pencil' },
        h('div', { className: 'wb-pencil-top' }, h('span', { className: 'wb-pencil-pen' }, '✏️'), h('b', null, '正在翻开今天的教案…'), h('span', null, '稍等一下，马上就好')),
        h('div', { className: 'wb-pencil-hero' }, ln([24, 40, 62], 0)),
        h('div', { className: 'wb-pencil-cols' },
          [0, 1, 2, 3].map((i) => h('div', { key: i, className: 'wb-pencil-card' + ((i === 0 || i === 2) ? ' tall' : '') },
            h('div', { className: 'wb-pencil-ic' }),
            ln(i % 2 ? [72, 48, 84, 56] : [54, 80, 38, 66], i + 1)))),
        h('div', { className: 'wb-pencil-stroke' }, h('i'), h('i'), h('i'), h('span', { className: 'wb-pencil-tip' }, '正在读取本地数据…')));
    }

    /* ================= 首页 ================= */
    function Card(props) {
      return h('div', Object.assign({
        className: 'wb-card wb-homecard' + (props.className ? ' ' + props.className : '') + (props.dragging ? ' dragging' : ''),
        style: props.style,
        role: 'button', tabIndex: 0, onClick: props.onOpen,
        onKeyDown: (e) => { const tg = e.target; if (tg && /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(tg.tagName || '')) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (props.onOpen) props.onOpen(); } },
      }, props.dragProps || {}),
        h('h2', null, props.icon ? h('span', { className: 'wb-cardic', style: props.iconStyle || undefined }, props.icon) : null, h('span', { className: 'wb-cardtitle' }, props.title), props.meta ? h('span', { className: 'meta' }, props.meta) : null, props.draggable ? h('span', { className: 'wb-drag-handle', title: '按住拖动调整卡片顺序' }, '⋮⋮') : null),
        props.children,
      );
    }

    /* 节日 / 二十四节气：按当天日期动态判断（农历用浏览器内置中国农历，节气用 21 世纪通用公式） */
    var WB_WX_TERMS = [
      { n: '小寒', m: 1, c: 5.4055, ic: '❄️' }, { n: '大寒', m: 1, c: 20.12, ic: '❄️' },
      { n: '立春', m: 2, c: 3.87, ic: '🌱' }, { n: '雨水', m: 2, c: 18.73, ic: '🌧️' },
      { n: '惊蛰', m: 3, c: 5.63, ic: '🌱' }, { n: '春分', m: 3, c: 20.646, ic: '🌸' },
      { n: '清明', m: 4, c: 4.81, ic: '🌿' }, { n: '谷雨', m: 4, c: 20.1, ic: '🌾' },
      { n: '立夏', m: 5, c: 5.52, ic: '🌿' }, { n: '小满', m: 5, c: 21.04, ic: '🌾' },
      { n: '芒种', m: 6, c: 5.678, ic: '🌾' }, { n: '夏至', m: 6, c: 21.37, ic: '☀️' },
      { n: '小暑', m: 7, c: 7.108, ic: '🌊' }, { n: '大暑', m: 7, c: 22.83, ic: '☀️' },
      { n: '立秋', m: 8, c: 7.5, ic: '🍂' }, { n: '处暑', m: 8, c: 23.13, ic: '🍃' },
      { n: '白露', m: 9, c: 7.646, ic: '💧' }, { n: '秋分', m: 9, c: 23.042, ic: '🍁' },
      { n: '寒露', m: 10, c: 8.318, ic: '🍂' }, { n: '霜降', m: 10, c: 23.438, ic: '🍁' },
      { n: '立冬', m: 11, c: 7.438, ic: '🍂' }, { n: '小雪', m: 11, c: 22.36, ic: '🌨️' },
      { n: '大雪', m: 12, c: 7.18, ic: '❄️' }, { n: '冬至', m: 12, c: 21.94, ic: '🥟' },
    ];
    var WB_LUNAR_FEST = { '1-1': ['春节', '🧧'], '1-15': ['元宵节', '🏮'], '2-2': ['龙抬头', '🐉'], '5-5': ['端午节', '🐲'], '7-7': ['七夕节', '💞'], '7-15': ['中元节', '🕯️'], '8-15': ['中秋节', '🥮'], '9-9': ['重阳节', '🍂'], '12-8': ['腊八节', '🥣'], '12-23': ['小年', '🧹'] };
    var WB_FIXED_FEST = { '1-1': ['元旦', '🎉'], '2-14': ['情人节', '💝'], '3-8': ['妇女节', '🌷'], '3-12': ['植树节', '🌳'], '5-1': ['劳动节', '🛠️'], '5-4': ['青年节', '🌟'], '6-1': ['儿童节', '🎈'], '7-1': ['建党节', '🚩'], '8-1': ['建军节', '🎖️'], '9-10': ['教师节', '🌹'], '10-1': ['国庆节', '🇨🇳'], '12-24': ['平安夜', '🎄'], '12-25': ['圣诞节', '🎄'] };
    var WB_LUNAR_MONTHS = { '正月': 1, '一月': 1, '二月': 2, '三月': 3, '四月': 4, '五月': 5, '六月': 6, '七月': 7, '八月': 8, '九月': 9, '十月': 10, '冬月': 11, '十一月': 11, '腊月': 12, '十二月': 12 };
    function wbLunarMD(d) {
      try {
        const parts = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' }).formatToParts(d);
        const ms = (parts.find((p) => p.type === 'month') || {}).value || '';
        const ds = (parts.find((p) => p.type === 'day') || {}).value || '';
        if (!ms || ms.indexOf('闰') === 0) return null;
        const mm = WB_LUNAR_MONTHS[ms] || 0; const dd = Number(ds) || 0;
        return mm && dd ? { m: mm, d: dd } : null;
      } catch (e) { return null; }
    }
    function wbDayFestival(now) {
      const m = now.getMonth() + 1, d = now.getDate();
      const f = WB_FIXED_FEST[m + '-' + d];
      if (f) return { name: f[0], icon: f[1], kind: 'festival' };
      const lm = wbLunarMD(now);
      if (lm && WB_LUNAR_FEST[lm.m + '-' + lm.d]) { const l = WB_LUNAR_FEST[lm.m + '-' + lm.d]; return { name: l[0], icon: l[1], kind: 'festival' }; }
      try {
        const tm = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12);
        const t = wbLunarMD(tm);
        if (t && t.m === 1 && t.d === 1) return { name: '除夕', icon: '🎆', kind: 'festival' };
      } catch (e) { /* 忽略 */ }
      return null;
    }
    function wbTermDate(year, t) {
      const Y = year % 100;
      const dd = Math.floor(Y * 0.2422 + t.c) - Math.floor(Y / 4);
      return new Date(year, t.m - 1, dd, 12, 0, 0);
    }
    function wbSolarInfo(now) {
      const y = now.getFullYear(); const base = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12).getTime();
      const all = [];
      for (const yy of [y, y + 1]) for (const t of WB_WX_TERMS) all.push({ t, date: wbTermDate(yy, t) });
      all.sort((a, b) => a.date - b.date);
      const today = all.find((x) => x.date.getTime() === base) || null;
      const next = all.find((x) => x.date.getTime() > base) || null;
      return { today, next: next ? { t: next.t, date: next.date, days: Math.round((next.date.getTime() - base) / 86400000) } : null };
    }

    /* 每天打开工作台时换一句鼓励话（随机且不连续重复） */
    var WB_CHEERS = [
      '把每一道错题，变成下一次的底气',
      '每一次认真，都会在学生的答卷上开花',
      '慢慢来，比较快；每天进步一点点',
      '你今天多看一眼的错题，就是明天少丢的一分',
      '好成绩不是一次考出来的，是一节一节课攒出来的',
      '别急，稳稳地走，每一步都算数',
      '把复杂的问题拆小，把简单的事情做好',
      '你认真备课的样子，学生都看得见',
      '今天也辛苦啦，记得给自己留一点温柔',
      '每个孩子都值得被看见，每道错题都值得被弄懂',
      '把每一次分析，变成下一次的从容',
      '你种下的耐心，终会变成他们的底气',
      '保持热爱，奔赴下一场山海',
      '愿你眼中有光，心中有爱，手中有方',
      '小小的坚持，会变成大大的不同',
      '今天的努力，是明天的惊喜',
    ];
    function wbPickCheer() {
      try {
        const last = window.sessionStorage.getItem('mywb.cheer') || '';
        let pool = WB_CHEERS.filter((x) => x !== last);
        if (!pool.length) pool = WB_CHEERS;
        const pick = pool[Math.floor(Math.random() * pool.length)];
        window.sessionStorage.setItem('mywb.cheer', pick);
        return pick;
      } catch (e) { return WB_CHEERS[Math.floor(Math.random() * WB_CHEERS.length)]; }
    }

    function HomeView({ data, actions, visitKey }) {
      const [ctData, setCtData] = useState(null);
      const ctSeqRef = useRef(0); /* 只接受最新一次课表拉取；保存广播/后一次刷新会让在途旧响应作废，避免旧课表盖回新课表 */
      const reloadCt = useCallback(async () => {
        const seq0 = ctSeqRef.current + 1; ctSeqRef.current = seq0;
        try { const r = await getJSON('course/data'); if (seq0 === ctSeqRef.current) setCtData(r && r.data ? r.data : null); } catch (e) { /* 忽略 */ }
      }, []);
      useEffect(() => {
        reloadCt();
        /* 首页常驻：除切回首页外，每 15 秒及窗口重新获得焦点时也同步一次课表，避免保存后仍显示旧课表。 */
        const t = setInterval(() => { try { if (typeof document === 'undefined' || document.visibilityState === 'visible') reloadCt(); } catch (e) { /* 忽略 */ } }, 15000);
        const onFocusCt = () => { try { if (typeof document === 'undefined' || document.visibilityState === 'visible') reloadCt(); } catch (e) { /* 忽略 */ } };
        try { window.addEventListener('focus', onFocusCt); document.addEventListener('visibilitychange', onFocusCt); } catch (e) { /* 忽略 */ }
        return () => { clearInterval(t); try { window.removeEventListener('focus', onFocusCt); document.removeEventListener('visibilitychange', onFocusCt); } catch (e) { /* 忽略 */ } };
      }, [visitKey, reloadCt]);
      /* 课程表页保存后立即广播给首页：不用刷新/重进，今日课程同步更新。 */
      useEffect(() => {
        const onCourseUpd = (e) => { ctSeqRef.current += 1; if (e && e.detail) setCtData(e.detail); };
        try { window.addEventListener('wb-course-table-updated', onCourseUpd); } catch (e0) { /* 忽略 */ }
        return () => { try { window.removeEventListener('wb-course-table-updated', onCourseUpd); } catch (e0) { /* 忽略 */ } };
      }, []);
      const homeRootRef = useRef(null);
      const [wx, setWx] = useState(null);
      const [wxErr, setWxErr] = useState('');
      const [wxBusy, setWxBusy] = useState(false);
      const [cheer, setCheer] = useState(() => ({ text: wbPickCheer(), source: '' }));
      const cheerMounted = useRef(false);
      const cheerSeq = useRef(0);
      const cheerLast = useRef(cheer.text);
      const cheerAt = useRef(0);
      /* 鼓励语：先立刻显示一句本地句，再联网向 /api/cheer 要一句实时收录的新句子；成功就替换并显示来源，失败保留本地句 */
      const fetchCheer = useCallback(async (exclude) => {
        const seq = ++cheerSeq.current;
        try {
          const r = await actions.getRaw('cheer' + (exclude ? '?exclude=' + encodeURIComponent(exclude) : ''));
          if (seq !== cheerSeq.current) return;
          if (r && r.ok && r.text && r.text !== exclude) {
            cheerLast.current = r.text;
            try { window.sessionStorage.setItem('mywb.cheer', r.text); } catch (e) { /* 忽略 */ }
            setCheer({ text: r.text, source: r.source || (r.mode === 'archive' ? '往期收录' : '') });
          }
        } catch (e) { /* 联网失败保留本地句 */ }
      }, []);
      const rotateCheer = useCallback(() => {
        const now = Date.now();
        if (now - cheerAt.current < 1200) return;
        cheerAt.current = now;
        const prev = cheerLast.current;
        const local = wbPickCheer();
        cheerLast.current = local;
        setCheer({ text: local, source: '' });
        fetchCheer(prev);
      }, [fetchCheer]);
      useEffect(() => {
        if (!cheerMounted.current) { cheerMounted.current = true; fetchCheer(cheerLast.current); return; }
        rotateCheer();
      }, [visitKey, rotateCheer, fetchCheer]);
      useEffect(() => {
        const onShow = () => { try { if ((typeof document === 'undefined' || document.visibilityState === 'visible') && homeRootRef.current && homeRootRef.current.offsetParent !== null) rotateCheer(); } catch (e) { /* 忽略 */ } };
        try { window.addEventListener('focus', onShow); document.addEventListener('visibilitychange', onShow); } catch (e) { /* 忽略 */ }
        return () => { try { window.removeEventListener('focus', onShow); document.removeEventListener('visibilitychange', onShow); } catch (e) { /* 忽略 */ } };
      }, [rotateCheer]);
      const loadWeather = useCallback(async (force) => {
        try {
          const r = await actions.getRaw('weather' + (force ? '?refresh=1' : ''));
          if (r && r.ok) { setWx(r); setWxErr(''); }
          else setWxErr((r && r.reason) || '天气取不到');
        } catch (e) { setWxErr(String((e && e.message) || e)); }
      }, []);
      useEffect(() => {
        loadWeather(false);
        const t = setInterval(() => { loadWeather(true); }, 10 * 60 * 1000);
        return () => clearInterval(t);
      }, [loadWeather]);
      const [showCity, setShowCity] = useState(false);
      const [cityInput, setCityInput] = useState('阜阳');
      const [weakClass, setWeakClass] = useState('');
      const [weakExam, setWeakExam] = useState('all');
      const [weakReal, setWeakReal] = useState(null);
      const [weakDrawer, setWeakDrawer] = useState(null);
      const [drawerClosing, setDrawerClosing] = useState(false);
      const [tip, setTip] = useState(null);
      const [folded, setFolded] = useState({ course: false, weak: false, recent: false });
      /* 教学备忘固定放在右栏「班级学情」下面；底部只剩错题库与座位表两张卡，可拖拽排序（兼容旧 localStorage 里的 todo 键） */
      const [cardOrder, setCardOrder] = useState(() => {
        try {
          const s = JSON.parse(localStorage.getItem('mywb.homeCards') || 'null');
          const valid = ['bank', 'seat'];
          if (Array.isArray(s)) {
            let ks = s.filter((k) => valid.indexOf(k) >= 0);
            ks = Array.from(new Set(ks));
            for (const k of valid) if (ks.indexOf(k) < 0) ks.push(k);
            if (ks.length === valid.length) return ks;
          }
        } catch (e) { /* 忽略 */ }
        return ['bank', 'seat'];
      });
      const [dragKey, setDragKey] = useState(null);
      const [todoExpand, setTodoExpand] = useState(false);
      const [settle, setSettle] = useState(false);
      const realSig = (data.errorBank || []).map((b) => String(b.id || '') + ':' + (Number(b.rate) || 0) + ':' + String(b.topic || '') + ':' + String(b.classId || b.className || '')).join('|');
      const anasSig = (data.analyses || []).map((a) => String(a.id || '') + ':' + String(a.status || '')).join('|');
      useEffect(() => {
        let alive = true;
        (async () => {
          try { const r = await actions.getRaw('analysis/weak-topics'); if (alive && r && r.ok) setWeakReal(r); } catch (e) { /* 忽略 */ }
        })();
        return () => { alive = false; };
      }, [realSig, anasSig]);
      const closeDrawer = () => {
        if (!weakDrawer || drawerClosing) return;
        setDrawerClosing(true); setTip(null);
        setTimeout(() => { setWeakDrawer(null); setDrawerClosing(false); }, 220);
      };
      useEffect(() => {
        if (!weakDrawer) return undefined;
        const onKey = (e) => { if (e.key === 'Escape') closeDrawer(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [weakDrawer, drawerClosing]);
      const toggleFold = (k) => setFolded((f) => Object.assign({}, f, { [k]: !f[k] }));
      const foldBtn = (k) => h('button', { type: 'button', className: 'wb-fold-btn' + (folded[k] ? ' closed' : ''), title: folded[k] ? '展开' : '收起', 'aria-expanded': !folded[k], onClick: () => toggleFold(k) }, h('span', null, folded[k] ? '▸' : '▾'));

      /* ---------- 天气 ---------- */
            const wxNow = (wx && wx.current) || {};
      const wxText = String(wxNow.text || '');
      const wxKind = (() => { const s = wxText; if (/雷/.test(s)) return 'storm'; if (/雪/.test(s)) return 'snow'; if (/雨/.test(s)) return 'rain'; if (/雾|霾/.test(s)) return 'fog'; if (/阴/.test(s)) return 'cloud'; if (/云/.test(s)) return 'partly'; return 'sun'; })();
      const wxAdvice = String((wx && wx.advice) || '天气平稳');
      const wxWarn = /雨|雪|雷|降温|冷|大风|霾|沙尘|加衣|添衣|带伞/.test(wxAdvice + wxText);
      const wxToday = (wx && wx.today) || {};
      const wxTom = (wx && wx.tomorrow) || {};
      const wxHours = (wx && Array.isArray(wx.hourly)) ? wx.hourly.slice(0, 3) : [];
      const wxRange = (o0) => (o0 && o0.min != null && o0.max != null) ? (Math.round(o0.min) + '~' + Math.round(o0.max) + '°C') : '—';
      const refreshWeather = async () => {
        const ctReload = reloadCt(); /* 先开始刷新课表：即使天气正在刷新，也不让这次点击失效 */
        if (wxBusy) { await ctReload; return; }
        setWxBusy(true);
        try {
          /* 这个刷新按钮不仅刷新天气，也同步 today 课程和主数据（用户一直误以为它只刷新天气）。 */
          await Promise.all([loadWeather(true), ctReload, (async () => { try { if (typeof actions.syncNow === 'function') await actions.syncNow(); } catch (e) { /* 忽略 */ } })()]);
        } finally { setTimeout(() => setWxBusy(false), 420); }
      };
      const wxFeels = wxNow.feelsLike != null ? Math.round(Number(wxNow.feelsLike)) : null;
      const wxDirText = (deg) => {
        if (deg == null || isNaN(Number(deg))) return '';
        const dirs = ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风'];
        return dirs[Math.round((((Number(deg) % 360) + 360) % 360) / 45) % 8];
      };
      const wxWindLevel = (kmh) => {
        if (kmh == null || isNaN(Number(kmh))) return '';
        const v = Number(kmh);
        const lv = v < 1 ? 0 : v < 6 ? 1 : v < 12 ? 2 : v < 20 ? 3 : v < 29 ? 4 : v < 39 ? 5 : v < 50 ? 6 : v < 62 ? 7 : v < 75 ? 8 : v < 89 ? 9 : v < 103 ? 10 : v < 118 ? 11 : 12;
        return lv + '级';
      };
      const wxUvLabel = (v) => {
        if (v == null || isNaN(Number(v))) return '';
        const n = Number(v);
        return n < 3 ? '弱' : n < 6 ? '中等' : n < 8 ? '强' : n < 11 ? '很强' : '极强';
      };
      const wxClock = (s) => { const m = /(\d{2}):(\d{2})/.exec(String(s || '')); return m ? (m[1] + ':' + m[2]) : ''; };
      const wxChars = Array.from(wxAdvice).map((ch, i) => h('span', { key: i, className: 'wb-wx-ch', style: { animationDelay: (i * 32) + 'ms' } }, ch));
      const wxFact = (label, val, extra) => (val == null || val === '') ? null : h('span', { key: label, className: 'wb-wx-fact' }, h('i', null, label), h('b', null, val), extra ? h('em', null, extra) : null);
      /* 精简文案：让全部天气事实在常见宽度下尽量一条排完，减少顶部占位 */
      const wxRangeShort = (w) => String(wxRange(w) || '').replace(/°C/g, '°');
      const wxTodayLine = wxRangeShort(wxToday) + (wxToday.text ? ' ' + wxToday.text : '');
      const wxTomLine = wxRangeShort(wxTom) + (wxTom.text ? ' ' + wxTom.text : '') + (wxTom.pop != null ? ' · ' + Math.round(Number(wxTom.pop)) + '%' : '');
      const wxFacts = [
        wxFact('今天', wxTodayLine),
        wxFact('明天', wxTomLine),
        wxFact('体感', wxFeels != null ? wxFeels + '°' : null),
        wxFact('湿度', wxNow.humidity != null ? Math.round(Number(wxNow.humidity)) + '%' : null),
        wxFact('风速', wxNow.wind != null ? (Number(wxNow.wind).toFixed(1) + 'km/h') : null, [wxDirText(wxNow.windDir), wxWindLevel(wxNow.wind)].filter(Boolean).join(' ')),
        wxFact('紫外线', wxNow.uv != null ? (Math.round(Number(wxNow.uv) * 10) / 10) + ' ' + wxUvLabel(wxNow.uv) : null, wxToday.uvMax != null ? '最高 ' + Math.round(Number(wxToday.uvMax)) : ''),
        wxFact('降水', wxToday.pop != null ? Math.round(Number(wxToday.pop)) + '%' : null),
        wxFact('云量', wxNow.cloud != null ? Math.round(Number(wxNow.cloud)) + '%' : null),
        wxFact('气压', wxNow.pressure != null ? Math.round(Number(wxNow.pressure)) + 'hPa' : null),
        wxFact('日出/落', (wxClock(wxToday.sunrise) || wxClock(wxToday.sunset)) ? ((wxClock(wxToday.sunrise) || '--') + '/' + (wxClock(wxToday.sunset) || '--')) : null),
      ].filter(Boolean);
      const wxNowD = new Date();
      const wxFest = wbDayFestival(wxNowD);
      const wxSolar = wbSolarInfo(wxNowD);
      const wxDayHot = !!(wxFest || (wxSolar && wxSolar.today));
      const wxDayText = wxDayHot
        ? '今日 · ' + [wxFest ? wxFest.name : '', (wxSolar && wxSolar.today) ? wxSolar.today.t.n : ''].filter(Boolean).join(' · ')
        : (wxSolar && wxSolar.next ? ('距' + wxSolar.next.t.n + ' ' + wxSolar.next.days + ' 天') : '');
      const wxDayIcon = wxFest ? wxFest.icon : ((wxSolar && wxSolar.today) ? wxSolar.today.t.ic : ((wxSolar && wxSolar.next) ? wxSolar.next.t.ic : '🌿'));
      /* 天气场景：按当天天气类型渲染不同动画（太阳闪耀 / 云朵下雨 / 落雪 / 雷雨 / 雾 / 多云） */
      const wxScene = h('div', { className: 'wb-wx-scene sc-' + wxKind, 'aria-hidden': 'true' },
        (wxKind === 'sun' || wxKind === 'partly') ? h('span', { className: 'wx-sun' }, h('i', { className: 'wx-rays' }), h('i', { className: 'wx-core' })) : null,
        wxKind === 'cloud' ? h('span', { className: 'wx-cloud c-back' }) : null,
        (wxKind === 'rain' || wxKind === 'storm' || wxKind === 'snow' || wxKind === 'cloud' || wxKind === 'partly') ? h('span', { className: 'wx-cloud c-main' }) : null,
        (wxKind === 'rain' || wxKind === 'storm') ? h('span', { className: 'wx-drops' }, [0, 1, 2, 3, 4].map((i) => h('i', { key: i }))) : null,
        wxKind === 'storm' ? h('span', { className: 'wx-bolt' }, '⚡') : null,
        wxKind === 'snow' ? h('span', { className: 'wx-snow' }, [0, 1, 2, 3, 4].map((i) => h('i', { key: i }))) : null,
        wxKind === 'fog' ? h('span', { className: 'wx-fog' }, [0, 1, 2].map((i) => h('i', { key: i }))) : null,
        wxKind === 'sun' ? h('span', { className: 'wx-sparkle' }, [0, 1, 2].map((i) => h('i', { key: i }))) : null,
        (wxKind === 'sun' || wxKind === 'partly' || wxKind === 'cloud' || wxKind === 'fog') ? h('span', { className: 'wx-windlines' }, [0, 1].map((i) => h('i', { key: i }))) : null,
      );
      const weatherCard = h('div', { className: 'wb-weather wb-wx-embedded wb-wx-' + wxKind + (wx ? '' : (wxErr ? ' wx-error' : ' wx-loading')) },
        wx ? h(React.Fragment, null,
          h('div', { className: 'wb-wx-bar' },
            h('div', { className: 'wb-wx-main' },
              h('div', { className: 'wb-wx-iconwrap', 'aria-label': '天气动画' }, wxScene),
              h('div', { className: 'wb-wx-info' },
                h('div', { className: 'wb-wx-line1' },
                  h('b', { className: 'wb-wx-city', title: '定位不准？点这里改城市', onClick: () => setShowCity(true) },
                    h('span', null, (wx.city || '本地') + ' '),
                    h('span', { className: 'wb-wx-temp' }, (wxNow.temp != null ? wxNow.temp + '°C' : '--')),
                    h('span', null, ' · ' + (wxText || '--') + ' ✎')),
                  h('span', { className: 'wb-wx-tag' + (wxWarn ? ' warn' : ''), title: wxAdvice }, h('span', { className: 'wb-wx-tagdot' }), wxChars)))),
            h('span', { className: 'wb-wx-fest' + (wxDayHot ? ' hot' : ''), title: wxDayHot ? '今天是节日或节气' : '下一个节气' }, h('span', { className: 'wb-wx-fest-ic' }, wxDayIcon), wxDayText),
            wxHours.length ? h('span', { className: 'wb-wx-hours-inline' },
              h('em', null, '后2时'),
              wxHours.map((hh, i) => h('span', { key: i, className: 'wb-wx-hchip', style: { '--i': i } },
                h('b', null, hh.time || ('+' + i + 'h')), h('span', null, (hh.temp != null ? Math.round(Number(hh.temp)) + '°' : '--') + ' ' + (hh.text || ''))))) : null,
            h('span', { className: 'wb-wx-upd' },
              h('button', { type: 'button', className: 'wb-wx-refresh' + (wxBusy ? ' busy' : ''), title: '更新于 ' + fmtTime(wx.at || new Date().toISOString()).slice(11) + ' · 立即刷新天气并同步今日课程', onClick: refreshWeather },
                h('span', { className: 'wb-wx-ref' }, '↻'),
                wxBusy ? h('span', { className: 'wb-wx-spin' }) : null,
                h('span', null, wxBusy ? '刷新中' : '刷新'))),
          ),
          wxFacts.length ? h('div', { className: 'wb-wx-facts' }, wxFacts) : null,
        ) : h('div', { className: 'wb-wx-info' },
            h('div', { className: 'wb-wx-line1' }, h('span', { style: { fontSize: '26px' } }, '🌤️'), h('span', { className: 'wb-note' }, wxErr || '正在获取天气…'))),
      );

      /* ---------- 今日课程数据 ---------- */
      const wd = (() => { const d = new Date().getDay(); return d === 0 ? 7 : d; })();
      let tt = data.timetable || [];
      if (ctData && Array.isArray(ctData.courses) && ctData.courses.length && Array.isArray(ctData.periods)) {
        tt = ctData.courses.map((cc) => {
          const p0 = ctData.periods.find((q) => q.id === cc.periodStartId) || {};
          const p1 = ctData.periods.find((q) => q.id === cc.periodEndId) || p0;
          return { weekday: cc.weekday, start: p0.start || '', end: p1.end || p0.end || '', className: cc.className || '', subject: cc.subject || '', color: cc.color || '', note: cc.note || '' };
        });
      }
      const todayItems = tt.filter((t) => t.weekday === wd).slice().sort((a, b) => String(a.start).localeCompare(String(b.start)));
      const colorMap = buildColorMap(data);
      const bankCount = data.errorBank.length;
      const examNames = new Set(data.errorBank.map((b) => b.examName));

      const cityModal = showCity ? h(Modal, { title: '设置城市', onClose: () => setShowCity(false) },
        h('div', { className: 'wb-note', style: { marginBottom: '8px' } }, '自动定位按网络出口 IP，有时会偏（比如显示合肥）。手动指定一次就会一直用它。'),
        h(Field, { label: '城市' }, h('input', { value: cityInput, placeholder: '如 阜阳', onChange: (e) => setCityInput(e.target.value) })),
        h('div', { className: 'wb-actions' },
          h('button', { type: 'button', className: 'wb-btn', onClick: async () => {
            try { await actions.postRaw('weather/place', { name: '' }); await loadWeather(true); setShowCity(false); } catch (e) { /* 忽略 */ }
          } }, '用自动定位'),
          h('button', { type: 'button', className: 'wb-btn primary', onClick: async () => {
            try {
              const r = await actions.postRaw('weather/place', { name: cityInput });
              if (r && r.ok) { await loadWeather(true); setShowCity(false); actions.toast('已设为 ' + ((r.place && r.place.name) || cityInput)); }
              else actions.toast((r && r.reason) || '设置失败', true);
            } catch (e) { actions.toast(String((e && e.message) || e), true); }
          } }, '确定'),
        ),
      ) : null;

      /* ---------- 欢迎横幅 ---------- */
      const hour = new Date().getHours();
      const hello = hour < 6 ? '凌晨好' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
      /* 首页只按“我任教的班级”统计和展示，其他班级默认不进入班级学情卡 */
      const homeProfile = data.profile || (data.settings && data.settings.profile) || {};
      const homeClassNames = Array.isArray(homeProfile.classes) ? homeProfile.classes.filter(Boolean) : [];
      const myClassesW = homeClassNames.length ? (data.classes || []).filter((c0) => homeClassNames.indexOf(c0.name) >= 0) : [];
      const totalStudents = myClassesW.reduce((s, c0) => s + (c0.students || []).length, 0);
      const lastAn = (data.analyses || []).filter((a) => a.status === 'done').slice().sort((a, b) => String(b.at || b.createdAt || '').localeCompare(String(a.at || a.createdAt || '')))[0] || null;
      const lastExam = lastAn || (data.exams || []).slice().sort((a, b) => String(b.analysisAt || b.createdAt || '').localeCompare(String(a.analysisAt || a.createdAt || '')))[0] || null;
      const lastExamName = lastAn ? (lastAn.examName || '成绩分析') : (lastExam ? lastExam.name : '');
      const lastExamCls = lastAn ? (lastAn.className || '') : (lastExam ? lastExam.className : '');
      const examShort = (nm) => String(nm || '').replace(/^20\d{2}[.\-]?\d{1,2}[.\-]?\d{1,2}/, '').replace(/^20\d{6,8}/, '').replace(/[七八九]年级/, '').replace(/原始分报告/g, '').replace(/考试$/, '').trim() || '考试';
      const prof2 = data.profile || {};
      const hero = h('div', { className: 'wb-hero' },
        weatherCard,
        h('div', { className: 'wb-hero-main' },
          h('div', { className: 'wb-hero-kicker' }, h('i'), '2026—2027 学年第一学期 · ' + (prof2.subject || '数学')),
          h('h2', null, hello + '，' + wbTeacherLabel(prof2.name), h('span', { className: 'wb-hero-emoji' }, '🌿')),
          h('p', { className: 'sub' },
            (lastExam ? '最近一次：' + examShort(lastExamName) + (lastExamCls ? '（' + lastExamCls + '）' : '') : '还没有分析过考试'),
            '　·　',
            h('span', { className: 'wb-cheer', key: cheer.text }, cheer.text),
            cheer.source ? h('span', { className: 'wb-cheer-src', title: '每次打开工作台联网实时收录' }, ' — ' + cheer.source) : null),
          h('div', { className: 'wb-hero-actions' },
            h('button', { type: 'button', className: 'wb-hero-btn primary', onClick: () => actions.go({ name: 'analysis', classId: ((myClassesW[0] || data.classes[0] || {}).id) || '' }) }, '开始一次成绩分析'))),
        h('div', { className: 'wb-hero-stat', title: '任教学生总数' },
          h('div', { className: 'wb-hero-stat-num' }, h('b', null, h(CountNum, { value: totalStudents, duration: 680 })), h('small', null, '名')),
          h('span', null, '学生 · ' + myClassesW.length + ' 个班'),
          h('i', { className: 'wb-hero-stat-paw', 'aria-hidden': 'true' }, '🐾')),
      );

      /* ---------- 最近分析 ---------- */
      const recent = (data.analyses || []).slice().sort((a, b) => String(b.at || b.createdAt || '').localeCompare(String(a.at || a.createdAt || ''))).slice(0, 5);
      const recentList = recent.length ? recent.map((a, i) => {
        const cid0 = a.classId || (data.classes[0] || {}).id || '';
        const exN = a.examName || '';
        const doneSt = a.status ? a.status === 'done' : true;
        const friendly = examShort(exN || a.name || '成绩分析');
        const titleTxt = (a.className ? a.className + ' · ' : '') + friendly;
        return h('div', {
          key: a.id || a.at, className: 'wb-recent-row wb-stagger-item', style: { '--i': i }, role: 'button', tabIndex: 0, title: a.name || titleTxt,
          onClick: (e) => actions.openReport(a, e.currentTarget),
          onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); actions.openReport(a, e.currentTarget); } },
        },
          h('span', { className: 'wb-recent-dot' }),
          h('div', { className: 'wb-recent-main' },
            h('div', { className: 'wb-recent-t' }, titleTxt),
            h('div', { className: 'wb-recent-m' }, (a.className ? a.className + ' · ' : '') + fmtTime(a.at || a.createdAt || ''))),
          h('span', { className: 'wb-recent-status' + (doneSt ? '' : ' doing') }, h('i'), doneSt ? '已完成' : '进行中'),
          h('div', { className: 'wb-recent-ops' },
            h('button', { type: 'button', className: 'wb-qact', onClick: (e) => { e.stopPropagation(); actions.openReport(a, e.currentTarget.closest('.wb-recent-row')); } }, '查看报告'),
            h('button', { type: 'button', className: 'wb-qact primary', onClick: (e) => {
              e.stopPropagation();
              if (exN) actions.go({ name: 'bank', autoRetest: { classId: cid0, examName: exN, nonce: Date.now() } });
              else actions.go({ name: 'bank' });
            } }, '生成重测卷')));
      }) : h(EmptyDoodle, { note: '还没有分析记录，开始一次成绩分析后会显示在这里' });

      /* ---------- 当前最薄弱（按知识点聚合；切换考试时条形平滑形变） ---------- */
      const clsOfBank = (b) => (data.classes || []).find((c0) => c0.id === b.classId || c0.name === b.className) || {};
      const clsLabelW = (name) => { const s0 = displayClass(name); return /班$/.test(s0) ? s0 : s0 + '班'; };
      const classHasBank = (c0) => (data.errorBank || []).some((b) => b.classId === c0.id || b.className === c0.name);
      const activeWeakCls = myClassesW.find((c0) => c0.id === weakClass) || myClassesW.find((c0) => classHasBank(c0)) || myClassesW[0] || null;
      const classPool = activeWeakCls ? (data.errorBank || []).filter((b) => b.classId === activeWeakCls.id || b.className === activeWeakCls.name) : [];
      const examKeys = Array.from(new Set(classPool.map((b) => String(b.examName || '')).filter(Boolean))).sort();
      const weakOpts = [{ key: 'all', label: '全部考试' }].concat(examKeys.map((k) => ({ key: k, label: examShort(k) })));
      const activeWeakExam = (weakExam === 'all' || examKeys.indexOf(weakExam) >= 0) ? weakExam : 'all';
      const weakPool = classPool.filter((b) => activeWeakExam === 'all' || String(b.examName || '') === activeWeakExam);
      const topicMap = new Map();
      for (const b of weakPool) {
        const tp = String(b.topic || ('第' + b.no + '题'));
        let g = topicMap.get(tp);
        if (!g) { g = { topic: tp, items: [], rateW: 0, wSum: 0, zero: 0 }; topicMap.set(tp, g); }
        g.items.push(b);
        const wgt = Number(b.score) || 1;
        g.rateW += (Number(b.rate) || 0) * wgt; g.wSum += wgt; g.zero += Number(b.zeroCount) || 0;
      }
      const clsReal = activeWeakCls ? (weakReal && weakReal.byClass ? (weakReal.byClass[activeWeakCls.id] || weakReal.byClass[activeWeakCls.name] || null) : null) : null;
      const realPack = activeWeakExam === 'all' ? (clsReal && clsReal.all) : (clsReal && clsReal.byExam ? clsReal.byExam[activeWeakExam] : null);
      const weak = Array.from(topicMap.values()).map((g) => {
        const rate = Math.max(0, Math.min(1, g.rateW / (g.wSum || 1)));
        const items = g.items.slice().sort((a, b) => (Number(a.rate) || 0) - (Number(b.rate) || 0));
        const rep = items[0];
        const cls0 = clsOfBank(rep);
        const rs = (realPack && realPack.topics) ? realPack.topics[g.topic] : null;
        const lostReal = !!(rs && rs.lostStudents != null);
        const total0 = (lostReal && rs.totalStudents) ? Number(rs.totalStudents) : ((cls0.students || []).length || 0);
        const zero0 = (lostReal && rs.zero != null) ? Number(rs.zero) : g.zero;
        const lost0 = lostReal ? Number(rs.lostStudents) : Math.max(g.zero, total0 ? Math.round((1 - rate) * total0) : 0);
        const examCount = new Set(items.map((x) => String(x.examName || ''))).size;
        return { key: g.topic, topic: g.topic, rate, pct: Math.round(rate * 100), low: rate < 0.20, items, rep, zero: zero0, lost: lost0, total: total0, lostReal, merged: !!(lostReal && rs.merged), examCount, className: cls0.name || rep.className || '', no: rep.no, type: rep.type || '', examName: rep.examName || '' };
      }).sort((a, b) => a.rate - b.rate);
      const weakTop = weak.slice(0, 6);
      const classNoBank = classPool.length === 0;
      const weakList = weakTop.length ? weakTop.map((w, i) => {
        const active = weakDrawer && weakDrawer.key === w.key;
        const openW = () => { setTip(null); setDrawerClosing(false); setWeakDrawer(w); };
        return h('div', {
          key: w.key, className: 'wb-weak-row wb-stagger-item' + (w.low ? ' low' : '') + (active ? ' active' : ''), style: { '--i': i }, role: 'button', tabIndex: 0,
          onClick: openW,
          onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openW(); } },
          onMouseMove: (e) => {
            if (typeof window === 'undefined') return;
            /* 浮窗改为 .wb-home 内绝对定位（不再被外层 transform 的 fixed 包含块带偏）：仍按鼠标视口坐标换算，紧贴指针 */
            const homeEl = homeRootRef.current;
            const hr = homeEl && homeEl.getBoundingClientRect ? homeEl.getBoundingClientRect() : { left: 0, top: 0 };
            const boxEl = homeEl && homeEl.closest ? homeEl.closest('.wb') : null;
            const br = boxEl && boxEl.getBoundingClientRect ? boxEl.getBoundingClientRect() : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
            const tw = 320; const th = 224;
            let vx = e.clientX + 16; let vy = e.clientY + 16;
            if (vx + tw > br.right - 8) vx = e.clientX - tw - 14;
            if (vy + th > br.bottom - 8) vy = e.clientY - th - 12;
            vx = Math.max(br.left + 8, Math.min(vx, br.right - tw - 8));
            vy = Math.max(br.top + 8, Math.min(vy, br.bottom - th - 8));
            const nx = vx - hr.left; const ny = vy - hr.top;
            setTip((t) => {
              if (t && t.w.key === w.key && Math.abs(t.x - nx) < 6 && Math.abs(t.y - ny) < 6) return t;
              return { w, x: nx, y: ny };
            });
          },
          onMouseLeave: () => setTip((t) => (t && t.w.key === w.key ? null : t)),
        },
          h('span', { className: 'wb-weak-rank' }, String(i + 1).padStart(2, '0')),
          h('span', { className: 'wb-weak-topic', title: w.topic }, w.topic),
          h('div', { className: 'wb-weak-bar', 'aria-hidden': 'true' }, h('i', { style: { width: Math.max(4, w.pct) + '%', '--bar-a': w.low ? '#FFC79E' : '#78d6cd', '--bar-b': w.low ? '#F0925D' : '#1BA7A0' } })),
          h('span', { className: 'wb-weak-pct' }, h(CountNum, { value: w.pct, duration: 620 }), '%'));
      }) : h('div', { className: 'wb-weak-emptywrap' },
          h(EmptyDoodle, { note: classNoBank
            ? ((activeWeakCls ? clsLabelW(activeWeakCls.name) : '这个班') + '还没有成绩分析或错题数据，完成一次成绩分析后会自动出现在这里')
            : '这个范围里还没有错题，换个考试看看' }),
          classNoBank && activeWeakCls ? h('div', { className: 'wb-weak-emptyact' },
            h('button', { type: 'button', className: 'wb-btn', onClick: () => actions.go({ name: 'analysis', classId: activeWeakCls.id }) }, '去开始成绩分析 →')) : null);

      /* ---------- 教学备忘 ---------- */
      const todos = (data.todos || []).slice().sort((a, b) => (a.done === b.done ? String(b.at || '').localeCompare(String(a.at || '')) : (a.done ? 1 : -1)));
      const todoAdd = async (inp) => {
        const v = String((inp && inp.value) || '').trim();
        if (!v) return;
        if (inp) inp.value = '';
        try {
          await actions.postRaw('todos/add', { text: v });
          await actions.reload();
          actions.toast('已记下这条备忘 🌿');
        } catch (err) { actions.toast('没保存上，再试一次', true); }
      };
      const openTodos = todos.filter((t) => !t.done);
      const todoOpenCount = openTodos.length;
      const doneTodoCount = todos.length - todoOpenCount;
      const miniTodos = todoExpand ? todos.slice(0, 8) : (openTodos.length ? openTodos.slice(0, 2) : todos.slice(0, 2));
      const showTodoToggle = todoExpand || todos.length > miniTodos.length;
      /* 备忘提醒状态与“提醒设置”弹窗共用同一条 data.reminder；弹窗保存并 reload 后这里立即同步 */
      const memoReminderCfg = (data.reminder || {});
      const memoReminderOn = !!memoReminderCfg.memoEnabled;
      const memoReminderTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(memoReminderCfg.memoTime || '')) ? String(memoReminderCfg.memoTime) : '20:00';
      const memoReminderState = memoReminderOn ? ('每天 ' + memoReminderTime + ' 提醒 · ' + (todoOpenCount ? (todoOpenCount + ' 条未完成') : '全部完成')) : '教学备忘提醒未开启';

      /* ---------- 今日课程 ---------- */
      const nowMin = (() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); })();
      const toMin = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : -1; };
      const coursePct = (t, st) => {
        if (st === 'done') return 100;
        if (st === 'now') { const a0 = toMin(t.start); const b0 = toMin(t.end); if (a0 >= 0 && b0 > a0) return Math.max(4, Math.min(100, Math.round((nowMin - a0) / (b0 - a0) * 100))); return 50; }
        return 0;
      };
      const courseEmptyCard = h('div', { className: 'wb-panel-card wb-course-emptycard' },
        h('div', { className: 'wb-course-empty-row' },
          h('span', { className: 'wb-course-empty-ic' }, '🗓'),
          h('div', { className: 'wb-course-empty-txt' }, h('b', null, '今日课程'), h('span', null, '还没有课程表，导入后这里会显示每天的课与进度')),
          h('button', { type: 'button', className: 'wb-btn', onClick: () => actions.go({ name: 'course' }) }, '导入课程表 →')));
      const courseCard = !tt.length ? courseEmptyCard : h('div', { className: 'wb-panel-card wb-course-card' },
        h('div', { className: 'wb-ph' },
          h('span', { className: 'ic', style: { background: '#E6F4F1', color: '#0d6e77' } }, '🗓'),
          h('b', null, '今日课程'),
          h('span', { className: 'sub' }, tt.length
            ? (todayItems.length ? ('今天 ' + todayItems.length + ' 节 · 已上 ' + todayItems.filter((t) => courseState(t) === 'done').length + ' 节') : ('本周 ' + tt.length + ' 节'))
            : ''),
          foldBtn('course'),
          h('button', { type: 'button', className: 'lnk', onClick: () => actions.go({ name: 'course' }) }, '课程表 →')),
        h('div', { className: 'wb-fold' + (folded.course ? ' collapsed' : '') }, h('div', null,
          tt.length
            ? (todayItems.length
                ? todayItems.map((t, i) => {
                    const st = courseState(t);
                    const done = st === 'done';
                    const nowOn = st === 'now';
                    const pct = coursePct(t, st);
                    return h('div', { key: String(i), className: 'wb-sched-row wb-stagger-item' + (done ? ' done' : '') + (nowOn ? ' now' : ''), style: { '--i': i } },
                      h('span', { className: 'wb-sched-time' }, (t.start || '--:--') + '–' + (t.end || '--:--')),
                      h('span', { className: 'wb-sched-dot', style: { background: done ? '#c3ccd2' : (t.color || colorOfName(colorMap, t.className)) } }),
                      h('span', { className: 'wb-sched-name' }, (t.className || '') + ' · ' + (t.subject || '')),
                      done ? h('span', { className: 'wb-sched-check', 'aria-hidden': 'true' }, h('svg', { viewBox: '0 0 24 24', width: 12, height: 12, fill: 'none', stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'round', strokeLinejoin: 'round' }, h('path', { d: 'M5 12.5 L10 17.5 L19 7', pathLength: 1 }))) : null,
                      done ? h('span', { className: 'wb-pill done' }, '已完成')
                        : nowOn ? h('span', { className: 'wb-pill now' }, h('i', { className: 'wb-live-dot' }), '正在上课')
                        : h('span', { className: 'wb-pill wait' }, '待上'),
                      h('span', { className: 'wb-sched-progress' + (done ? ' done' : '') }, h('i', { style: { width: pct + '%' } })));
                  })
                : h(EmptyDoodle, { compact: true, note: '今天没课；本周共 ' + tt.length + ' 节，好好休息一下 🌤' }))
            : h(EmptyDoodle, { compact: true, note: '还没有课程表，点右上角「课程表 →」导入或创建' }))),
      );

      /* ---------- 班级学情（原底部卡移到右栏，教学备忘缩为底部小卡） ---------- */
      const classRows = myClassesW.map((c0) => {
        const an = (data.analyses || []).filter((a) => a.classId === c0.id || a.className === c0.name).sort((a, b) => String(b.at || b.createdAt || '').localeCompare(String(a.at || a.createdAt || '')))[0] || null;
        return { c0, an };
      });
      const classPanelCard = h('div', { className: 'wb-panel-card wb-class-panel-card' },
        h('div', { className: 'wb-ph' },
          h('span', { className: 'ic', style: { background: '#EAF6F4', color: '#0d6e77' } }, '🏫'),
          h('b', null, '班级学情'),
          h('span', { className: 'sub' }, myClassesW.length ? (myClassesW.length + ' 个班 · ' + totalStudents + ' 名学生') : '还没有任教班级'),
          h('span', { style: { flex: '1 1 auto' } }),
          h('button', { type: 'button', className: 'lnk', onClick: () => actions.go({ name: 'class', classId: (myClassesW[0] || {}).id || '' }) }, '查看班级学情 →')),
        classRows.length
          ? h('div', { className: 'wb-class-panel-list' }, classRows.map((row) => h('div', {
              key: row.c0.id, className: 'wb-class-panel-row', role: 'button', tabIndex: 0, title: '打开 ' + row.c0.name + ' 班级学情',
              onClick: () => actions.go({ name: 'class', classId: row.c0.id }),
              onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); actions.go({ name: 'class', classId: row.c0.id }); } },
            },
              h('span', { className: 'wb-class-panel-dot', style: { background: row.c0.color || '#12808A' } }),
              h('div', { className: 'wb-class-panel-main' },
                h('b', null, displayClass(row.c0.name)),
                h('span', null, (row.c0.students || []).length + ' 人' + (row.an ? (' · 最近：' + examShort(row.an.examName || row.an.name || '成绩分析') + ' · ' + fmtTime(row.an.at || row.an.createdAt || '').slice(5, 16)) : ' · 还没有分析'))),
              h('span', { className: 'wb-class-panel-arrow' }, '→'))))
          : h('div', { className: 'wb-empty' }, h('button', { type: 'button', className: 'lnk', style: { border: 0, background: 'transparent', cursor: 'pointer', font: 'inherit' }, onClick: () => actions.openProfile && actions.openProfile() }, h('span', { className: 'plus' }, '＋'), (data.classes || []).length ? '还没有任教班级，点这里到个人资料选择' : '还没有班级，点这里创建第一个班级')),
      );

      /* ---------- 教学备忘：固定在右栏「班级学情」下面，利用右栏余出的空间 ---------- */
      const todoMiniBody = h('div', { className: 'wb-todo-mini' },
              h('div', { className: 'wb-todo-mini-remind' + (memoReminderOn ? ' on' : '') },
                h('span', { className: 'wb-todo-mini-remind-state', title: memoReminderState }, memoReminderState),
                h('button', { type: 'button', className: 'wb-todo-mini-remindbtn', title: '打开提醒设置：可开启教学备忘提醒、调整每天提醒时间', onClick: (e) => { e.stopPropagation(); if (actions.openReminder) actions.openReminder(); else actions.go({ name: 'home' }); } }, '提醒设置')),
              h('div', { className: 'wb-todo-mini-add' },
                h('input', {
                  className: 'wb-todo-mini-input', placeholder: '记一条教学备忘，回车保存…',
                  onKeyDown: async (e) => { e.stopPropagation(); if (e.key === 'Enter') await todoAdd(e.target); },
                }),
                h('button', { type: 'button', className: 'wb-todo-mini-btn', title: '添加备忘', onClick: (e) => { e.stopPropagation(); const inp = e.currentTarget.previousSibling; todoAdd(inp); } }, '＋')),
              miniTodos.length
                ? h('div', { className: 'wb-todo-mini-list' + (todoExpand ? ' expanded' : '') }, miniTodos.map((t) => h('div', { key: t.id, className: 'wb-todo-mini-item' + (t.done ? ' done' : '') },
                    h('input', {
                      type: 'checkbox', className: 'wb-todo-check', checked: !!t.done, title: t.done ? '取消完成' : '勾选完成',
                      onChange: async () => { try { await actions.postRaw('todos/toggle', { id: t.id }); await actions.reload(); } catch (e2) { /* 忽略 */ } },
                    }),
                    h('span', { className: 'wb-todo-mini-text' + (t.done ? ' done' : ''), title: t.text }, t.text),
                    h('button', {
                      type: 'button', className: 'wb-todo-del', title: '删除这条备忘',
                      onClick: async (e) => { e.stopPropagation(); if (!window.confirm('删除这条备忘？')) return; try { await actions.postRaw('todos/delete', { id: t.id }); await actions.reload(); } catch (e3) { /* 忽略 */ } },
                    }, '×'))))
                : h('div', { className: 'wb-todo-mini-empty' }, '还没有备忘，记下想提醒自己的事吧 🌱'),
              showTodoToggle ? h('button', { type: 'button', className: 'wb-todo-mini-more', onClick: (e) => { e.stopPropagation(); setTodoExpand((v) => !v); } },
                todoExpand ? '收起 ▴' : ('全部 ' + todos.length + ' 条' + (doneTodoCount ? '（已完成 ' + doneTodoCount + '）' : '') + ' · 展开 ▾')) : null,
            );
      const todoHomeCard = h(Card, {
        className: 'wb-stagger-item wb-todo-homecard', style: { '--i': 3 },
        title: '教学备忘', icon: '📝', iconStyle: { '--ic-bg': '#EAF6F4' }, meta: '未完成 ' + todoOpenCount + ' 条',
      }, todoMiniBody);

      const twoCol = h('div', { className: 'wb-home-2col' },
        h('div', { className: 'wb-col' },
          h('div', { className: 'wb-panel-card wb-weak-card' },
            h('div', { className: 'wb-ph' },
              h('span', { className: 'ic', style: { background: '#FDECE4', color: '#D2632C' } }, '🎯'),
              h('b', null, '当前最薄弱'),
              h('span', { className: 'sub' }, '掌握率从低到高'),
              foldBtn('weak')),
            h('div', { className: 'wb-weak-classrow' }, myClassesW.length ? myClassesW.map((c0) => h('button', {
              key: c0.id, type: 'button', title: c0.name,
              className: 'wb-class-pill' + (activeWeakCls && activeWeakCls.id === c0.id ? ' on' : ''),
              onClick: () => { setWeakClass(c0.id); setWeakExam('all'); setTip(null); setWeakDrawer(null); setDrawerClosing(false); },
            }, h('span', { className: 'wb-class-dot', style: { background: c0.color || '#12808A' } }), displayClass(c0.name), h('span', { className: 'wb-class-n' }, (c0.students || []).length + ' 人'))) : h('button', { type: 'button', className: 'lnk', style: { border: 0, background: 'transparent', cursor: 'pointer', font: 'inherit' }, onClick: () => actions.openProfile && actions.openProfile() }, '还没有任教班级，点这里去个人资料创建/选择')),
            examKeys.length ? h('div', { className: 'wb-weak-filter' }, weakOpts.map((o) => h('button', {
              key: o.key, type: 'button', className: 'wb-chip' + (activeWeakExam === o.key ? ' on' : ''),
              onClick: () => { setWeakExam(o.key); setTip(null); },
            }, o.label))) : null,
            h('div', { className: 'wb-fold' + (folded.weak ? ' collapsed' : '') }, h('div', null, weakList))),
          h('div', { className: 'wb-panel-card wb-recent-card' },
            h('div', { className: 'wb-ph' },
              h('span', { className: 'ic', style: { background: '#E8F0FE', color: '#4C7DF0' } }, '📈'),
              h('b', null, '最近分析'),
              h('span', { className: 'sub' }, '最新 ' + recent.length + ' 条'),
              foldBtn('recent')),
            h('div', { className: 'wb-fold' + (folded.recent ? ' collapsed' : '') }, h('div', null, recentList)))),
        h('div', { className: 'wb-col' },
          courseCard,
          classPanelCard,
          todoHomeCard),
      );

      /* ---------- 底部三张卡：可拖拽排序（localStorage 记忆） ---------- */
      const saveOrder = (next) => { setCardOrder(next); try { localStorage.setItem('mywb.homeCards', JSON.stringify(next)); } catch (e) { /* 忽略 */ } };
      const dragPropsFor = (key) => ({
        draggable: true,
        onDragStart: (e) => {
          const tg = e.target;
          if (tg && tg.closest && tg.closest('input, textarea, select, button, a')) { e.preventDefault(); return; }
          setDragKey(key); try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', key); } catch (err) { /* 忽略 */ }
        },
        onDragOver: (e) => {
          e.preventDefault();
          if (!dragKey || dragKey === key) return;
          const from = cardOrder.indexOf(dragKey); const to = cardOrder.indexOf(key);
          if (from < 0 || to < 0) return;
          const next = cardOrder.slice(); next.splice(from, 1); next.splice(to, 0, dragKey);
          setCardOrder(next);
        },
        onDrop: (e) => { e.preventDefault(); saveOrder(cardOrder); setDragKey(null); setSettle(true); setTimeout(() => setSettle(false), 480); },
        onDragEnd: () => { if (dragKey) saveOrder(cardOrder); setDragKey(null); },
      });
      const cardDefs = {
        bank: {
          title: '班级错题库', icon: '📚', iconBg: '#EAF3FB', meta: bankCount ? bankCount + ' 题' : '',
          onOpen: () => actions.go({ name: 'bank' }),
          body: bankCount
            ? h('div', null,
                h('div', { className: 'wb-card-statline' }, h('b', null, h(CountNum, { value: bankCount, duration: 640 })), ' 道错题', h('span', { className: 'sep' }, '·'), '来自 ' + examNames.size + ' 场考试'),
                h('div', { className: 'wb-homecard-foot' },
                  h('button', { type: 'button', className: 'wb-card-action', onClick: (e) => { e.stopPropagation(); actions.go({ name: 'bank', autoRetest: { mode: 'grade', nonce: Date.now() } }); } }, '一键重测卷'),
                  h('span', { className: 'wb-card-link', onClick: (e) => { e.stopPropagation(); actions.go({ name: 'bank' }); } }, '进错题库 →')))
            : h('div', { className: 'wb-empty' }, h('span', { className: 'plus' }, '＋'), '做完一次成绩分析，这里会自动建库'),
        },
        seat: {
          title: '座位表', icon: '🪑', iconBg: '#F3EEFB', meta: myClassesW.length ? myClassesW.length + ' 个班' : '',
          onOpen: () => actions.go({ name: 'seat' }),
          body: myClassesW.length
            ? h('div', null,
                h('div', { className: 'wb-card-desc' }, '按成绩自动排位，也可自己动手摆'),
                h('div', { className: 'wb-homecard-foot' },
                  h('button', { type: 'button', className: 'wb-card-action', onClick: (e) => { e.stopPropagation(); if (actions.seatTo) actions.seatTo(); else actions.go({ name: 'seat' }); } }, '一键排位'),
                  h('span', { className: 'wb-card-link', onClick: (e) => { e.stopPropagation(); actions.go({ name: 'seat' }); } }, '打开座位表 →')))
            : h('div', { className: 'wb-empty' }, h('span', { className: 'plus' }, '＋'), '先建班级，再来排座位'),
        },
      };
      const gridCards = cardOrder.map((k, idx) => {
        const d = cardDefs[k];
        return h(Card, Object.assign({
          key: k, className: 'wb-stagger-item' + (dragKey === k ? ' dragging' : ''), style: { '--i': idx + 3 },
          title: d.title, icon: d.icon, iconStyle: { '--ic-bg': d.iconBg }, meta: d.meta, onOpen: d.onOpen,
          draggable: true, dragProps: dragPropsFor(k), dragging: dragKey === k,
        }), d.body);
      });

      /* ---------- 知识点侧边抽屉 ---------- */
      const drawerEl = weakDrawer ? h(React.Fragment, null,
        h('div', { className: 'wb-drawer-mask' + (drawerClosing ? ' closing' : ''), onClick: closeDrawer }),
        h('aside', { className: 'wb-drawer' + (drawerClosing ? ' closing' : ''), role: 'dialog', 'aria-label': '知识点详情' },
          h('div', { className: 'wb-drawer-head' },
            h('span', { className: 'wb-drawer-ic' }, '🎯'),
            h('div', { style: { flex: '1 1 auto', minWidth: 0 } },
              h('b', null, weakDrawer.topic),
              h('span', null, (activeWeakCls ? displayClass(activeWeakCls.name) + ' · ' : '') + (activeWeakExam === 'all' ? '全部考试' : examShort(activeWeakExam)) + ' · ' + weakDrawer.items.length + ' 道题 · ' + weakDrawer.examCount + ' 场考试')),
            h('button', { type: 'button', className: 'wb-drawer-x', title: '关闭', onClick: closeDrawer }, '×')),
          h('div', { className: 'wb-drawer-stats' },
            h('div', { className: 'wb-dstat' + (weakDrawer.low ? ' low' : '') }, h('span', null, '掌握率'), h('b', null, h(CountNum, { value: weakDrawer.pct, duration: 540 }), '%')),
            h('div', { className: 'wb-dstat' }, h('span', null, '失分人数'), h('b', null, (weakDrawer.lostReal ? '' : '约 ') + weakDrawer.lost + ' 人')),
            h('div', { className: 'wb-dstat' }, h('span', null, '0 分人次'), h('b', null, weakDrawer.zero + ' 人次')),
            h('div', { className: 'wb-dstat' }, h('span', null, '涉及错题'), h('b', null, weakDrawer.items.length + ' 道'))),
          h('div', { className: 'wb-drawer-bar' + (weakDrawer.low ? ' low' : '') }, h('i', { style: { width: Math.max(4, weakDrawer.pct) + '%' } })),
          h('div', { className: 'wb-drawer-note' },
            weakDrawer.lostReal
              ? ('失分人数：按逐人小题得分逐生实际统计' + (weakDrawer.merged ? '（11–14 为合并计分题，按合并题整体统计）' : '') + '；0 分人次：按小题 0 分统计。')
              : '暂无逐人得分数据：失分人数按 (1−掌握率)×班级人数 估算；0 分人次按错题零分人数合计。'),
          h('div', { className: 'wb-drawer-sub' }, h('b', null, '该知识点错题'), h('span', null, '按得分率从低到高 · 点击可去错题库看原题')),
          h('div', { className: 'wb-drawer-list' }, weakDrawer.items.map((b, idx) => {
            const p = Math.round((Number(b.rate) || 0) * 100);
            return h('div', { key: b.id || idx, className: 'wb-drawer-item wb-stagger-item' + (idx === 0 ? ' top' : ''), style: { '--i': idx } },
              h('div', { className: 'wb-ditem-top' },
                h('b', null, '第' + b.no + '题'),
                h('span', { className: 'wb-ditem-tag' }, (b.type || '') + '题'),
                h('span', { className: 'wb-ditem-exam' }, examShort(b.examName)),
                idx === 0 ? h('span', { className: 'wb-ditem-flag' }, '典型') : null,
                h('span', { className: 'wb-ditem-pct' + (p < 20 ? ' low' : '') }, '得分率 ' + p + '%')),
              h('div', { className: 'wb-ditem-bar' }, h('i', { className: p < 20 ? 'low' : '', style: { width: Math.max(4, p) + '%' } })),
              h('div', { className: 'wb-ditem-meta' }, (weakDrawer.merged && ['11', '12', '13', '14'].indexOf(String(b.no)) >= 0)
                ? ('第' + b.no + '题属 11–14 合并计分题 · 均分 ' + (Number(b.avg) || 0) + '/' + (Number(b.score) || 0) + ' 分 · ' + (b.className || ''))
                : ('均分 ' + (Number(b.avg) || 0) + '/' + (Number(b.score) || 0) + ' 分 · 0 分 ' + (Number(b.zeroCount) || 0) + ' 人 · ' + (b.className || ''))));
          })),
          h('div', { className: 'wb-drawer-foot' },
            h('button', { type: 'button', className: 'wb-btn', onClick: () => { setWeakDrawer(null); setDrawerClosing(false); actions.go({ name: 'bank' }); } }, '查看错题库'),
            h('button', { type: 'button', className: 'wb-btn primary', onClick: () => {
              const b0 = weakDrawer.rep;
              setWeakDrawer(null); setDrawerClosing(false);
              actions.go({ name: 'bank', autoRetest: { classId: b0.classId, examName: b0.examName, nonce: Date.now() } });
            } }, '生成重测卷'))))
        : null;

      const tipEl = tip ? h('div', { className: 'wb-weak-tip wb-weak-tip-float', style: { left: tip.x + 'px', top: tip.y + 'px' } },
        h('div', { className: 'wb-weak-tip-h' }, h('b', null, tip.w.topic), h('span', { className: 'wb-weak-tip-rate' + (tip.w.low ? ' low' : '') }, '掌握率 ' + tip.w.pct + '%')),
        h('div', { className: 'wb-weak-tip-row' },
          h('span', null, '失分人数'), h('b', null, (tip.w.lostReal ? '' : '约 ') + tip.w.lost + ' 人' + (tip.w.lostReal ? '' : '（估算）')),
          h('span', { className: 'tip-sep' }, '·'), h('span', null, '0 分 ' + tip.w.zero + ' 人次')),
        h('div', { className: 'wb-weak-tip-row' },
          h('span', null, '涉及 ' + tip.w.items.length + ' 道题 · ' + tip.w.examCount + ' 场考试'),
          tip.w.merged ? h('span', { className: 'wb-weak-tip-note' }, '· 11–14 按合并题统计') : null),
        h('div', { className: 'wb-weak-tip-q' }, h('span', { className: 'tip-tag' }, '典型错题'),
          h('span', null, (tip.w.className || '') + ' 第' + tip.w.no + '题' + (tip.w.merged ? '（11–14 合并题）' : '') + (tip.w.type ? ' · ' + tip.w.type + '题' : '') + ' · ' + examShort(tip.w.examName) + '（得分率 ' + Math.round((Number(tip.w.rep.rate) || 0) * 100) + '%）')),
        h('div', { className: 'wb-weak-tip-foot' }, '点击查看该知识点错题 →')) : null;

      return h('div', { className: 'wb-home', ref: homeRootRef },
        cityModal,
        hero,
        twoCol,
        h('div', { className: 'wb-grid wb-homegrid wb-homegrid-2' + (settle ? ' wb-settle' : '') + (dragKey ? ' wb-dragging' : '') }, gridCards),
        drawerEl,
        tipEl,
      );
    }

    /* ================= 课程 ================= */
    
    /* ================= 班级学情 ================= */
    
        function ClassLearnView({ data, actions, onBack, classId, analysisId }) {
      const prof = (data.profile || (data.settings && data.settings.profile)) || {};
      const all = data.classes || [];
      const myNames = Array.isArray(prof.classes) ? prof.classes.filter(Boolean) : [];
      const mine = myNames.length ? all.filter((x) => myNames.indexOf(x.name) >= 0) : all;
      const [cid, setCid] = useState(classId || ((mine[0] || {}).id || ''));
      const cl = mine.find((x) => x.id === cid) || mine[0] || null;
      const [tab, setTab] = useState('overview');
      const [ins, setIns] = useState(null);
      const [loading, setLoading] = useState(false);
      const [sheet, setSheet] = useState(0);
      const [ptab, setPtab] = useState(false);   /* 个人练习 tab */
      const [pQ, setPQ] = useState('');
      const [q, setQ] = useState('');
      const [sort, setSort] = useState({ col: -1, dir: 0 });
      const [zoom, setZoom] = useState(100);
      const [selCell, setSelCell] = useState('');
      const [copied, setCopied] = useState('');
      const [viewer, setViewer] = useState(null);
      const [classDialog, setClassDialog] = useState(null);
      const wrapRef = useRef(null);
      const [wrapW, setWrapW] = useState(0);
      useEffect(() => {
        const el = wrapRef.current;
        if (!el) return undefined;
        const upd = () => { try { setWrapW(el.clientWidth || 0); } catch (e) { /* 忽略 */ } };
        upd();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(upd);
        ro.observe(el);
        return () => { try { ro.disconnect(); } catch (e) { /* 忽略 */ } };
      }, [sheet, tab, ins, q, sort.col, sort.dir, zoom, ptab]);
      const [iv, setIv] = useState({ s: 1, x: 0, y: 0 });
      const dragRef = useRef(null);
      const openImg = (src, title) => { dragRef.current = null; setIv({ s: 1, x: 0, y: 0 }); setViewer({ type: 'img', src, title }); };
      /* 自动刷新签名：分析记录（新增/完成/同步）、名单、错题库、同步时间任一变化 → 自动重新拉整体学情，无需手动刷新 */
      const syncMeta = ((data.settings || {}).analysisSync) || null;
      const syncAt = String(((data.settings || {}).analysisSyncAt) || '');
      const anaSig = (data.analyses || []).filter((a) => cl && (a.classId === cl.id || a.className === cl.name))
        .map((a) => [a.id, a.status, a.createdAt || '', a.syncedAt || '', (a.steps || []).map((s) => s.key + ':' + s.status).join('.')].join(':')).sort().join('|')
        + '|r' + ((cl && cl.students) || []).length + '|e' + ((data.errorBank || []).length) + '|s' + syncAt;
      const loadedAidRef = useRef(analysisId || '');
      useEffect(() => {
        if (!cl) { setIns(null); return undefined; }
        let alive = true;
        const curAid = analysisId || '';
        const aidChanged = loadedAidRef.current !== curAid;
        loadedAidRef.current = curAid;
        /* 指定了另一场分析：先清掉旧报告，避免先闪一下上一次的头/数据 */
        if (aidChanged) setIns(null);
        setLoading(true);
        (async () => {
          try {
            const r = await actions.getRaw('class/insight?classId=' + encodeURIComponent(cl.id) + (curAid ? '&analysisId=' + encodeURIComponent(curAid) : ''));
            if (alive) setIns(r || null); /* 自动刷新数据时只更新数据，不再重置当前 sheet/单词练习 tab（否则过一会跳回诊断总表） */
          } catch (e) {
            if (alive) setIns({ ok: false, reason: String((e && e.message) || e) });
          } finally {
            if (alive) setLoading(false);
          }
        })();
        return () => { alive = false; };
      }, [cl && cl.id, anaSig, analysisId]);

      /* 只有切换班级或切换分析时才回到诊断总表；后台数据自动刷新不动用户当前选择的 sheet。 */
      useEffect(() => { setSheet(0); setPtab(false); setQ(''); setSort({ col: -1, dir: 0 }); setSelCell(''); setZoom(100); }, [cl && cl.id, analysisId]);

      if (!cl) return h('div', { className: 'wb-panel' },
        h('div', { className: 'wb-head' }, h('button', { type: 'button', className: 'wb-btn ghost', onClick: onBack }, '← 返回'), h('h1', null, '班级学情')),
        h('div', { className: 'wb-empty' }, all.length ? '还没有选择任教班级：可以直接新建一个，或到「个人资料」勾选已经创建的班级。' : '还没有班级。先创建你的第一个班级，成绩分析、错题和学生信息就有归属了。'),
        h('div', { style: { display: 'flex', gap: '8px', justifyContent: 'center', marginTop: '10px' } }, h('button', { type: 'button', className: 'wb-btn primary', onClick: () => setClassDialog({}) }, '＋ 创建班级')),
        h('div', { className: 'wb-note', style: { textAlign: 'center', marginTop: '8px' } }, '创建后会自动加入任教班级，并立即在这里显示「班级学情」；班名和名单以后可在「个人资料」修改。'),
        classDialog ? h(ClassFormModal, { actions, initial: classDialog, onClose: () => setClassDialog(null), onSaved: (saved) => { setCid(saved.id); setClassDialog(null); } }) : null);

      const repAid = (ins && ins.analysis && ins.analysis.id) || analysisId || '';
      const dump = (ins && ins.dump) || null;
      const ov = (ins && ins.overview) || null;
      const sheets = (dump && dump.xlsx && dump.xlsx.sheets) || [];
      const practice = (ins && ins.practice) || { files: [], count: 0, dir: '', examName: '' };
      const cur = sheets[Math.min(sheet, Math.max(0, sheets.length - 1))] || null;
      const card = { background: '#fff', border: '1px solid #e7ebf0', borderRadius: '14px', padding: '16px 18px', boxShadow: '0 2px 10px rgba(15,23,42,.04)' };
      const kpiCard = { background: '#fff', border: '1px solid #e7ebf0', borderRadius: '12px', padding: '12px 14px', minWidth: '112px', flex: '1 1 112px' };
      const kpiVal = { fontSize: '22px', fontWeight: 700, color: '#1F3B57', lineHeight: 1.25 };
      const kpiLabel = { fontSize: '12px', color: '#6b7280', marginTop: '2px' };
      const barRow = (label, count, max, color, suffix) => h('div', { key: label, style: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' } },
        h('div', { style: { width: '130px', fontSize: '12.5px', color: '#4a5058', flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, label),
        h('div', { style: { flex: '1 1 auto', background: '#f0f3f7', borderRadius: '6px', height: '16px', overflow: 'hidden' } },
          h('div', { style: { width: Math.max(2, Math.round((count / Math.max(1, max)) * 100)) + '%', height: '100%', background: color, borderRadius: '6px' } })),
        h('div', { style: { width: '60px', textAlign: 'right', fontSize: '12.5px', color: '#1f2329', flexShrink: 0 } }, count + (suffix || '')));

      const renderOverview = () => {
        if (loading && !ins) return h('div', { className: 'wb-note' }, '正在读取成绩分析报告…');
        if (ins && ins.ok === false) return h('div', { className: 'wb-note' }, '读取失败：' + (ins.reason || ''));
        if (!ins || !ins.found) return h('div', { className: 'wb-empty' }, '这个班还没有成绩分析结果：先到「班级成绩分析」跑一次，这里会自动显示。');
        const headerCard = h('div', { 'data-wb-report-head': '1', 'data-wb-report-aid': (ins.analysis && ins.analysis.id) || '', style: { ...card, display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', padding: '12px 18px', background: 'linear-gradient(90deg,#f6f9ff,#ffffff)' } },
          h('span', { style: { fontSize: '12px', color: '#6b7280' } }, '成绩分析报告'),
          h('b', { 'data-wb-report-title': '1', style: { fontSize: '15px', color: '#1F3B57' } }, (ov && ov.examName) || (ins.analysis && ins.analysis.examName) || '班级诊断'),
          h('span', { style: { fontSize: '12px', color: '#8f959e' } }, String((ins.analysis && ins.analysis.date) || '').slice(0, 16)),
          h('span', { style: { fontSize: '11.5px', color: '#6b7280', whiteSpace: 'nowrap' } }, '班级名单 ' + ((cl.students || []).length) + ' 人 · 错题库 ' + ((data.errorBank || []).length) + ' 题' + (syncMeta && syncMeta.examName ? ' · 来源：' + syncMeta.examName : '')),
          h('span', { style: { marginLeft: 'auto' } }),
          h('a', { href: API + 'analysis/file?classId=' + encodeURIComponent(cl.id) + (repAid ? '&analysisId=' + encodeURIComponent(repAid) : '') + '&kind=xlsx', style: { fontSize: '12.5px', color: '#12808A', textDecoration: 'none', marginRight: '10px' } }, '下载 Excel'),
          h('a', { href: API + 'analysis/file?classId=' + encodeURIComponent(cl.id) + (repAid ? '&analysisId=' + encodeURIComponent(repAid) : '') + '&kind=docx', style: { fontSize: '12.5px', color: '#12808A', textDecoration: 'none' } }, '下载 Word'));
        if (!ov) return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } }, headerCard, h('div', { style: card }, h('div', { className: 'wb-note' }, '这一次分析的诊断数据不完整，无法生成统计概括。')));
        const kpis = [
          [ov.stats.avg, '平均分'], [ov.stats.median, '中位数'], [ov.stats.max, '最高分'], [ov.stats.min, '最低分'],
          [(ov.stats.passRate != null ? ov.stats.passRate + '%' : '—'), '及格率（≥90）'], [(ov.stats.goodRate != null ? ov.stats.goodRate + '%' : '—'), '优秀率（≥120）'],
          [ov.stats.n, '参考人数'],
        ];
        const kpiRow = h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '10px' } },
          kpis.map((pair) => h('div', { key: pair[1], style: kpiCard },
            h('div', { style: kpiVal }, String(pair[0] == null ? '—' : pair[0])),
            h('div', { style: kpiLabel }, pair[1]))));
        const sentenceCard = h('div', { style: card },
          h('div', { style: { fontSize: '13.5px', fontWeight: 700, color: '#1F3B57', marginBottom: '8px' } }, '班级整体评价'),
          (ov.sentences || []).map((t, i) => h('div', { key: i, style: { fontSize: '13px', lineHeight: 1.95, color: '#3a4350' } }, t)));
        const maxBand = Math.max.apply(null, (ov.bands || []).map((x) => x.count || 0).concat([1]));
        const bandCard = h('div', { style: { ...card, flex: '1 1 360px' } },
          h('div', { style: { fontSize: '13.5px', fontWeight: 700, color: '#1F3B57', marginBottom: '10px' } }, '分数段分布'),
          (ov.bands || []).map((b) => barRow(b.label, b.count, maxBand, b.color, ' 人')));
        const topicCard = h('div', { style: { ...card, flex: '1 1 360px' } },
          h('div', { style: { fontSize: '13.5px', fontWeight: 700, color: '#1F3B57', marginBottom: '10px' } }, '薄弱知识点（得分率从低到高）'),
          (ov.weakTopics || []).length
            ? (ov.weakTopics || []).map((t) => barRow(t.topic, Math.round((t.rate || 0) * 100), 100, (t.rate || 0) < 0.5 ? '#D64557' : '#4C7DF0', '%'))
            : h('div', { className: 'wb-note' }, '暂无知识点数据'));
        const itemCard = h('div', { style: { ...card, flex: '1 1 420px' } },
          h('div', { style: { fontSize: '13.5px', fontWeight: 700, color: '#1F3B57', marginBottom: '8px' } }, '得分率偏低的题目'),
          (ov.weakItems || []).length
            ? h('table', { className: 'wb-table' }, h('tbody', null, (ov.weakItems || []).map((it) => h('tr', { key: String(it.no) },
                h('td', { style: { width: '64px' } }, '第' + it.no + '题'),
                h('td', null, (it.type || '') + (it.topic ? '·' + it.topic : '')),
                h('td', { style: { textAlign: 'right', color: '#D64557', fontWeight: 600 } }, Math.round((it.rate || 0) * 1000) / 10 + '%')))))
            : h('div', { className: 'wb-note' }, '暂无明显低分题'));
        const lowCard = h('div', { style: { ...card, flex: '1 1 300px' } },
          h('div', { style: { fontSize: '13.5px', fontWeight: 700, color: '#1F3B57', marginBottom: '8px' } }, '需要重点关注的同学'),
          (ov.lowStudents || []).map((x) => h('div', { key: x.name, style: { display: 'flex', justifyContent: 'space-between', fontSize: '13px', padding: '4px 0', borderBottom: '1px dashed #eef2f6' } },
            h('span', null, x.name), h('b', { style: { color: '#D64557' } }, String(x.total) + ' 分'))));
        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
          headerCard, kpiRow, sentenceCard,
          h('div', { style: { display: 'flex', gap: '14px', flexWrap: 'wrap' } }, bandCard, topicCard),
          h('div', { style: { display: 'flex', gap: '14px', flexWrap: 'wrap' } }, itemCard, lowCard));
      };

      const openTarget = async (link, title) => {
        if (!link) return;
        const lc = String(link.l || '');
        const tg = String(link.t || '');
        if (lc) {
          const mm = /'?([^'!]+)'?!([A-Z]+)(\d+)/.exec(lc);
          if (mm) {
            const si = sheets.findIndex((sx) => sx.name === mm[1]);
            const rowNo = parseInt(mm[3], 10);
            if (si >= 0) {
              setSheet(si); setQ(''); setSort({ col: -1, dir: 0 });
              setTimeout(() => { const el = document.getElementById('wb-sheet-row-' + rowNo); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center' }); }, 180);
            }
          }
          return;
        }
        if (!tg) return;
        const low = tg.toLowerCase();
        if (/^data:image/.test(tg) || /\.(jpg|jpeg|png|gif|webp)$/.test(low)) {
          openImg(/^data:/.test(tg) ? tg : (API + 'analysis/serve?classId=' + encodeURIComponent(cl.id) + '&path=' + encodeURIComponent(tg)), title || '原图');
          return;
        }
        if (low.endsWith('.pdf')) { setViewer({ type: 'pdf', src: API + 'analysis/serve?classId=' + encodeURIComponent(cl.id) + '&path=' + encodeURIComponent(tg), title: title || 'PDF' }); return; }
        if (low.endsWith('.docx')) {
          setViewer({ type: 'doc', loading: true, title: title || '练习预览', path: tg });
          try {
            const r2 = await actions.getRaw('analysis/doc?classId=' + encodeURIComponent(cl.id) + '&path=' + encodeURIComponent(tg));
            if (r2 && r2.ok) setViewer({ type: 'doc', title: r2.name || title || '练习预览', html: r2.html, abs: r2.abs, path: tg });
            else setViewer({ type: 'doc', error: (r2 && r2.reason) || '预览失败', path: tg });
          } catch (e) { setViewer({ type: 'doc', error: String((e && e.message) || e), path: tg }); }
          return;
        }
        window.open(API + 'analysis/serve?classId=' + encodeURIComponent(cl.id) + '&path=' + encodeURIComponent(tg) + '&download=1', '_blank');
      };

      /* 个人练习：最近一次分析的「补弱练习-姓名.docx」交付物（自动同步、可预览/用 WPS 打开） */
      const renderPracticePanel = () => {
        const files = (practice && practice.files) || [];
        const kw = pQ.trim().toLowerCase();
        const shown = kw ? files.filter((f) => String(f.name || '').toLowerCase().indexOf(kw) >= 0) : files;
        const btnP2 = { padding: '5px 12px', borderRadius: '8px', border: '1px solid #12808A', background: '#fff', color: '#12808A', cursor: 'pointer', fontSize: '12.5px', whiteSpace: 'nowrap' };
        const btnS2 = { padding: '5px 10px', borderRadius: '8px', border: '1px solid #d9dde3', background: '#fff', color: '#1f2329', cursor: 'pointer', fontSize: '12px', whiteSpace: 'nowrap' };
        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', fontSize: '12.5px' } },
            h('input', { value: pQ, onChange: (e) => setPQ(e.target.value), placeholder: '搜索学生姓名…', style: { width: '220px', height: '30px', padding: '0 8px', borderRadius: '8px', border: '1px solid #d9dde3', fontSize: '12.5px' } }),
            h('span', { style: { color: '#6b7280' } }, '共 ' + files.length + ' 份补弱练习' + (kw ? '，匹配 ' + shown.length + ' 份' : '')),
            h('span', { style: { marginLeft: 'auto' } }),
            practice && practice.dir ? h('button', { type: 'button', style: btnS2, onClick: () => actions.postRaw('open', { path: practice.dir }) }, '打开练习文件夹') : null),
          files.length
            ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: '10px' } },
                shown.map((f) => h('div', { key: f.path, style: { border: '1px solid #e4eaf1', borderRadius: '10px', padding: '10px 12px', background: '#fff', display: 'flex', flexDirection: 'column', gap: '8px', boxShadow: '0 1px 3px rgba(20,30,60,.04)' } },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 } },
                    h('span', { style: { width: '26px', height: '26px', flex: '0 0 auto', borderRadius: '8px', background: '#E6F4F1', color: '#12808A', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px' } }, '练'),
                    h('b', { style: { fontSize: '13px', color: '#1F3B57', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, f.name)),
                  h('div', { className: 'wb-note', style: { fontSize: '11.5px' } }, '补弱练习-' + f.name + '.docx · ' + Math.max(1, Math.round((Number(f.size) || 0) / 1024)) + ' KB'),
                  h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
                    h('button', { type: 'button', style: btnP2, onClick: () => openTarget({ t: f.path }, '补弱练习-' + f.name) }, '页面预览'),
                    h('button', { type: 'button', style: btnS2, onClick: () => actions.postRaw('open', { path: f.path }) }, '用 WPS 打开')))))
            : h('div', { className: 'wb-empty' }, '这次分析还没有生成个人练习（可能当时补弱练习未生成）；到「班级成绩分析」点「重新生成补弱练习」后，这里会自动出现。'),
          h('div', { className: 'wb-note' }, '来源：最近一次分析的「个人练习」目录' + (practice && practice.dir ? '：' + practice.dir : '') + '　·　每次分析或重建练习结束会自动同步到这里，无需手动刷新'));
      };

      const renderPersonal = () => {
        if (loading && !ins) return h('div', { className: 'wb-note' }, '正在读取最近一次分析…');
        if (ins && ins.ok === false) return h('div', { className: 'wb-note' }, '读取失败：' + (ins.reason || ''));
        if (!ins || !ins.found) return h('div', { className: 'wb-empty' }, '这个班还没有成绩分析结果，暂时没有个人学情表。');
        if (!dump || !sheets.length) {
          if (ptab && practice && practice.count) return h('div', { style: { ...card, padding: '12px 14px' } }, renderPracticePanel());
          return h('div', { className: 'wb-note' }, '最近一次分析的诊断数据表还没生成（或读取失败）。');
        }
        const rows = (cur && cur.rows) || [];
        const mergesAll = (cur && cur.merges) || [];
        /* 表头行：第一条“有 2 个以上非空单元格”的行；它上面的行当作标题/说明（整行铺满） */
        let hdrIdx = 0;
        for (let ri = 0; ri < rows.length; ri += 1) {
          const nz = (rows[ri] || []).filter((x) => String(x == null ? '' : x).trim()).length;
          if (nz >= 2) { hdrIdx = ri; break; }
        }
        const titleRows = rows.slice(0, hdrIdx).filter((r0) => r0 && r0.some((x) => String(x == null ? '' : x).trim()));
        const head0 = rows[hdrIdx] || [];
        const bodyStart = hdrIdx + 1;
        const ncol = Math.max(head0.length, rows.reduce((mx, r0) => Math.max(mx, (r0 || []).length), 1));
        const bodyMerges = mergesAll.filter((m) => m[2] >= bodyStart);
        const canSort = !bodyMerges.length;
        const canSearch = !bodyMerges.length;
        let body = rows.slice(bodyStart);
        if (q.trim() && canSearch) {
          const kw = q.trim().toLowerCase();
          body = body.filter((r) => r.some((v) => String(v || '').toLowerCase().indexOf(kw) >= 0));
        }
        if (canSort && sort.col >= 0 && sort.dir) {
          body = body.slice().sort((ra, rb) => {
            const a0 = String(ra[sort.col] || '');
            const b0 = String(rb[sort.col] || '');
            const na = parseFloat(a0);
            const nb = parseFloat(b0);
            const isNum = !isNaN(na) && !isNaN(nb) && /^[-0-9.]+$/.test(a0.trim()) && /^[-0-9.]+$/.test(b0.trim());
            const cmp = isNum ? (na - nb) : a0.localeCompare(b0, 'zh');
            return cmp * sort.dir;
          });
        }
        const fs0 = 12.5 * zoom / 100;
        const lm = (cur && cur.links) || {};
        const imgMap = {};
        ((cur && cur.images) || []).forEach((x) => { if (x && x.src) imgMap[x.r + ':' + x.c] = x.src; });
        const copyAll = () => {
          const txt = [head0.join('\t')].concat(body.map((r) => r.join('\t'))).join('\n');
          try {
            navigator.clipboard.writeText(txt).then(() => setCopied('已复制当前表（' + body.length + ' 行）'), () => setCopied('复制失败'));
          } catch (e) { setCopied('复制失败'); }
          setTimeout(() => setCopied(''), 2500);
        };
        const tabBtnStyle = (on) => ({ padding: '6px 14px', borderRadius: '8px', border: '1px solid ' + (on ? '#12808A' : '#d9dde3'), background: on ? '#12808A' : '#fff', color: on ? '#fff' : '#1f2329', cursor: 'pointer', fontSize: '13px', fontWeight: on ? 600 : 400 });
        const tabBar = h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '10px', alignItems: 'center' } },
          sheets.map((s0, i) => h('button', { key: s0.name, type: 'button', onClick: () => { setSheet(i); setPtab(false); setSort({ col: -1, dir: 0 }); setQ(''); setSelCell(''); }, style: tabBtnStyle(!ptab && i === sheet) }, s0.name)),
          h('button', { key: '__practice', type: 'button', onClick: () => { setPtab(true); setSelCell(''); }, style: Object.assign({}, tabBtnStyle(ptab), { display: 'inline-flex', alignItems: 'center', gap: '6px' }) },
            '个人练习',
            practice.count ? h('span', { style: { fontSize: '11px', padding: '1px 6px', borderRadius: '999px', background: ptab ? 'rgba(255,255,255,.25)' : '#E6F4F1', color: ptab ? '#fff' : '#12808A', fontWeight: 600 } }, String(practice.count)) : null));
        const toolBar = h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '10px', fontSize: '12.5px' } },
          h('input', { value: q, placeholder: canSearch ? '搜索表中内容…' : '本表含合并单元格，暂不支持搜索/排序', disabled: !canSearch, onChange: (e) => setQ(e.target.value), style: { width: '240px', height: '30px', padding: '0 8px', borderRadius: '8px', border: '1px solid #d9dde3', fontSize: '12.5px', background: canSearch ? '#fff' : '#f4f6f9' } }),
          h('span', { style: { color: '#6b7280' } }, '共 ' + body.length + ' 行'),
          h('span', { style: { marginLeft: 'auto' } }),
          h('button', { type: 'button', onClick: () => setZoom((z) => Math.max(80, z - 10)), style: { width: '28px', height: '28px', borderRadius: '6px', border: '1px solid #d9dde3', background: '#fff', cursor: 'pointer' } }, '−'),
          h('span', { style: { minWidth: '46px', textAlign: 'center' } }, zoom + '%'),
          h('button', { type: 'button', onClick: () => setZoom((z) => Math.min(160, z + 10)), style: { width: '28px', height: '28px', borderRadius: '6px', border: '1px solid #d9dde3', background: '#fff', cursor: 'pointer' } }, '+'),
          h('button', { type: 'button', onClick: copyAll, style: { padding: '5px 12px', borderRadius: '8px', border: '1px solid #d9dde3', background: '#fff', cursor: 'pointer', fontSize: '12.5px' } }, '复制当前表'),
          h('a', { href: API + 'analysis/file?classId=' + encodeURIComponent(cl.id) + (repAid ? '&analysisId=' + encodeURIComponent(repAid) : '') + '&kind=xlsx', style: { padding: '5px 12px', borderRadius: '8px', border: '1px solid #12808A', background: '#fff', color: '#12808A', textDecoration: 'none', fontSize: '12.5px' } }, '下载 Excel'),
          copied ? h('span', { style: { color: '#12808A' } }, copied) : null);
        const manyCols = ncol > 10;
        /* 14 列的诊断总表在常见窗口宽度下必须能一屏看全：先按列用途给紧凑宽度，再把剩余宽度给长文本列。 */
        const colInfo = new Array(ncol).fill(0).map((_, j) => {
          const hTxt = String(head0[j] == null ? '' : head0[j]);
          const hFlat = hTxt.replace(/\s+/g, '');
          const hLen = hFlat.length;
          let cLen = 0; let numericCnt = 0; let total = 0; let hasImg = false;
          for (let k = bodyStart; k < rows.length; k += 1) {
            const raw0 = (rows[k] || [])[j];
            const v0 = String(raw0 == null ? '' : raw0);
            if (v0.length > cLen) cLen = Math.min(120, v0.length);
            if (v0 && /^[-+0-9.%]+$/.test(v0.trim())) numericCnt += 1;
            total += 1;
            if (imgMap[k + ':' + j]) hasImg = true;
          }
          if (hasImg || /答题卡|预览/.test(hFlat)) return { w: manyCols ? 88 : 124, long: false, flex: false, kind: 'image' };
          if (/原图/.test(hFlat)) return { w: manyCols ? 68 : 86, long: false, flex: false, kind: 'link' };
          if (/^Word|Word版|练习/.test(hFlat)) return { w: manyCols ? 58 : 78, long: false, flex: false, kind: 'link' };
          if (/^姓名$/.test(hFlat)) return { w: Math.min(manyCols ? 72 : 150, Math.max(58, cLen * 13 + 12)), long: cLen > 8, flex: false };
          if (/学情变化/.test(hFlat)) return { w: manyCols ? 72 : 96, long: false, flex: false };
          const numeric = total > 0 && numericCnt / total > 0.7;
          if (numeric) return { w: Math.min(manyCols ? 72 : 96, Math.max(manyCols ? 48 : 56, cLen * 8 + 14)), long: false, flex: false };
          if (cLen <= 8 && hLen <= 12) return { w: Math.max(50, Math.min(manyCols ? 110 : 160, Math.max(cLen, hLen) * 12 + 12)), long: cLen > 5 || hLen > 8, flex: false };
          const cap = manyCols ? 155 : 340;
          return { w: Math.max(118, Math.min(cap, cLen * 12)), long: true, flex: cLen >= 14 };
        });
        /* 按容器宽度把剩余空间分给“长文本列”（或图片列），让表格铺满、又不把短列拉出大空隙 */
        const sumFixed = colInfo.reduce((s0, c0) => s0 + (c0.flex ? 0 : c0.w), 0);
        const flexBase = colInfo.reduce((s0, c0) => s0 + (c0.flex ? c0.w : 0), 0);
        const extraW = (wrapW > 0 && flexBase > 0) ? Math.max(0, wrapW - 2 - sumFixed - flexBase) : 0;
        const finalW = colInfo.map((c0) => (c0.flex ? Math.max(c0.w, Math.round(c0.w + extraW * (c0.w / flexBase))) : c0.w));
        const totalW = finalW.reduce((s0, w0) => s0 + w0, 0);
        const titleEls = titleRows.map((tr, ti) => h('tr', { key: 't' + ti },
          h('td', { colSpan: ncol, style: ti === 0
            ? { background: '#1F3B57', color: '#fff', fontWeight: 700, fontSize: (fs0 + 1.5) + 'px', padding: '8px 10px', lineHeight: 1.4 }
            : { background: '#f1f5f9', color: '#3a4350', fontSize: fs0 + 'px', padding: '6px 10px', lineHeight: 1.45, whiteSpace: 'normal' } },
          tr.filter((x) => String(x == null ? '' : x).trim()).join('　'))));
        const thead = h('thead', null, ...titleEls, h('tr', null, new Array(ncol).fill(0).map((_, j) => h('th', { key: j,
          onClick: canSort ? () => setSort((s0) => ({ col: j, dir: s0.col === j ? -s0.dir : 1 })) : undefined,
          title: canSort ? '点击按此列排序' : '',
          style: { position: 'sticky', top: 0, zIndex: 3, background: '#1F3B57', color: '#fff', padding: (5 * zoom / 100) + 'px ' + (manyCols ? '6px' : '8px') + 'px', whiteSpace: 'normal', lineHeight: 1.3, textAlign: 'left', borderBottom: '1px solid #dbe3ec', cursor: canSort ? 'pointer' : 'default', userSelect: 'none', fontWeight: 600, fontSize: fs0 + 'px' } },
          String(head0[j] == null ? '' : head0[j]).replace(/\s*\n\s*/g, ' ').replace(/^查看原图\s*[（(].*[)）]$/, '查看原图') + (canSort && sort.col === j ? (sort.dir > 0 ? ' ▲' : ' ▼') : '')))));
        /* 合并单元格（如“分析”整行合并） */
        const mAnchor = {}; const mCover = {};
        for (const m of bodyMerges) {
          const r0 = Math.max(m[0], bodyStart); const c0 = m[1]; const r1 = m[2]; const c1 = Math.min(m[3], ncol - 1);
          if (c0 > c1 || r0 > r1) continue;
          mAnchor[r0 + ':' + c0] = { rs: r1 - r0 + 1, cs: c1 - c0 + 1 };
          for (let rr = r0; rr <= r1; rr += 1) for (let cc = c0; cc <= c1; cc += 1) { if (rr === r0 && cc === c0) continue; mCover[rr + ':' + cc] = 1; }
        }
        /* 学情变化配色（与「学情变化说明」一致）：红/橙/黄/白整行淡色 + 学情变化左侧色条；
           总分变化负红正绿加粗；排名变化 ↑绿 ↓红 */
        const cChg = head0.findIndex((h0) => /学情变化/.test(String(h0 == null ? '' : h0)));
        const cDelta = head0.findIndex((h0) => /总分变化/.test(String(h0 == null ? '' : h0)));
        const cRankChg = head0.findIndex((h0) => /排名变化/.test(String(h0 == null ? '' : h0)));
        const CHG_LOOK = {
          '重点关注': { bg: '#FFC7CE', fg: '#9C0006', bar: '#C00000' },
          '关注': { bg: '#FCD5B4', fg: '#974706', bar: '#ED7D31' },
          '进步显著': { bg: '#FFFF99', fg: '#7F6000', bar: '#BF9000' },
          '稳定': { bg: '#FFFFFF', fg: '#404040', bar: '#BFBFBF' },
        };
        const kindOfRow = (r0) => {
          if (cChg < 0) return '';
          const v0 = String(r0 && r0[cChg] != null ? r0[cChg] : '').trim();
          if (!v0 || v0 === '—') return '';
          const k0 = v0.split(' ')[0];
          return CHG_LOOK[k0] ? k0 : '';
        };
        const tbody = h('tbody', null, body.map((r, i) => {
          const absRow = bodyStart + i;
          const kind = kindOfRow(r);
          const look = kind ? CHG_LOOK[kind] : null;
          const rowBg = look ? look.bg : (i % 2 ? '#f8fafc' : '#fff');
          return h('tr', { key: i, id: 'wb-sheet-row-' + (absRow + 1), style: { background: rowBg } },
            new Array(ncol).fill(0).map((_, j) => {
              const akey = absRow + ':' + j;
              if (mCover[akey]) return null;
              const anc = mAnchor[akey];
              const link = lm[akey];
              const im0 = imgMap[akey];
              const ci = colInfo[j] || { w: 90, long: false };
              const v = r[j];
              const isChg = cChg >= 0 && j === cChg;
              const isDelta = cDelta >= 0 && j === cDelta;
              const isRankChg = cRankChg >= 0 && j === cRankChg;
              let txtColor = '';
              let txtBold = false;
              if (isChg) { if (look) { txtColor = look.fg; txtBold = true; } else { txtColor = '#8f959e'; } }
              else if (isDelta) {
                const n0 = parseFloat(String(v == null ? '' : v));
                if (!isNaN(n0) && n0 !== 0) { txtColor = n0 < 0 ? '#C00000' : '#1E7B34'; txtBold = true; }
              } else if (isRankChg) {
                const s0 = String(v == null ? '' : v);
                if (/^↑/.test(s0)) { txtColor = '#1E7B34'; txtBold = true; }
                else if (/^↓/.test(s0)) { txtColor = '#C00000'; txtBold = true; }
              }
              return h('td', { key: j, colSpan: anc && anc.cs > 1 ? anc.cs : undefined, rowSpan: anc && anc.rs > 1 ? anc.rs : undefined,
                onClick: () => setSelCell(i + ':' + j),
                style: { padding: (4 * zoom / 100) + 'px ' + (manyCols ? '6px' : '8px') + 'px', borderBottom: '1px solid #eef2f6', verticalAlign: 'middle', whiteSpace: ci.long ? 'normal' : 'nowrap', lineHeight: 1.38,
                  overflow: ci.long ? 'visible' : 'hidden', textOverflow: 'ellipsis', wordBreak: 'break-word',
                  position: j === 0 ? 'sticky' : 'static', left: j === 0 ? 0 : undefined, zIndex: j === 0 ? 2 : 1,
                  background: j === 0 ? rowBg : (look ? look.bg : (i % 2 ? '#f8fafc' : '#fff')),
                  fontWeight: (j === 0 || txtBold) ? (txtBold ? 700 : 600) : 400,
                  color: txtColor || undefined,
                  boxShadow: (isChg && look) ? ('inset 4px 0 0 ' + look.bar) : undefined,
                  paddingLeft: isChg ? '11px' : undefined,
                  outline: selCell === (i + ':' + j) ? '2px solid #12808A' : 'none', outlineOffset: '-2px' } },
                im0
                  ? h('img', { src: im0, title: '点击看大图（可拖动、滚轮缩放）', onClick: (e) => { e.stopPropagation(); openImg(im0, '答题卡缩略图（可拖动、滚轮缩放）'); }, style: { maxWidth: '100%', maxHeight: '96px', width: 'auto', height: 'auto', borderRadius: '6px', cursor: 'zoom-in', display: 'block', margin: '0 auto', objectFit: 'contain' } })
                  : (link
                      ? h('span', { title: '点击查看', onClick: (e) => { e.stopPropagation(); openTarget(link, link.t && /\.docx$/i.test(link.t) ? String(v || '查看练习') : '查看原图'); }, style: { color: '#12808A', textDecoration: 'underline', cursor: 'pointer' } }, String(v == null || v === '' ? '查看' : v))
                      : String(v == null ? '' : v)));
            }).filter(Boolean));
        }));
        const tableWrap = h('div', { ref: wrapRef, style: { overflow: 'auto', maxHeight: '74vh', width: '100%', border: '1px solid #dbe3ec', borderRadius: '10px', background: '#fff' } },
          h('table', { style: { borderCollapse: 'separate', borderSpacing: 0, fontSize: fs0 + 'px', tableLayout: 'fixed', width: Math.max(totalW, 1) + 'px' } },
            h('colgroup', null, finalW.map((w0, j) => h('col', { key: j, style: { width: w0 + 'px' } }))),
            thead, tbody));
        const footer = h('div', { className: 'wb-note', style: { marginTop: '2px' } }, '来源：' + ((dump.xlsx && dump.xlsx.file) || '数学成绩诊断数据.xlsx') + '（最近一次分析产出）　提示：点表头排序；蓝色文字可点击——「查看原图」开大图、「Word/补弱练习」直接在页面预览并可一键用 WPS 打开；答题卡缩略图点开看大图；表内可搜索、缩放、复制或下载 Excel。');
        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
          h('div', { style: { ...card, padding: '12px 14px' } }, tabBar, ptab ? renderPracticePanel() : h('div', null, toolBar, tableWrap)),
          ptab ? null : footer);
      };

      const body = tab === 'overview' ? renderOverview() : renderPersonal();
      const docCss = '.wb-docpreview p{margin:6px 0;font-size:13.5px;line-height:1.85;color:#2c3440;white-space:pre-wrap}.wb-docpreview .imgwrap img{max-width:100%;display:block;margin:8px 0}.wb-docpreview .tbl{border-collapse:collapse;margin:8px 0;font-size:12.5px}.wb-docpreview .tbl td{border:1px solid #dbe3ec;padding:4px 8px;color:#2c3440}';
      const btnS = { padding: '5px 10px', borderRadius: '8px', border: '1px solid #d9dde3', background: '#fff', color: '#1f2329', cursor: 'pointer', fontSize: '12px', whiteSpace: 'nowrap' };
      const btnP = { padding: '5px 12px', borderRadius: '8px', border: '1px solid #12808A', background: '#fff', color: '#12808A', cursor: 'pointer', fontSize: '12.5px', whiteSpace: 'nowrap' };
      const modal = viewer ? h('div', { onClick: () => setViewer(null), style: { position: 'fixed', inset: 0, background: 'rgba(15,23,42,.62)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '10px' } },
        h('div', { onClick: (e) => e.stopPropagation(), style: { background: '#fff', borderRadius: '14px', width: 'min(1560px, 97vw)', maxHeight: '97vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 24px 70px rgba(0,0,0,.4)' } },
          h('style', null, docCss),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', padding: '8px 14px', borderBottom: '1px solid #e7ebf0', flexShrink: 0, flexWrap: 'wrap' } },
            h('b', { style: { fontSize: '14px', color: '#1F3B57', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '32%' } }, viewer.title || '查看'),
            viewer.type === 'img' ? h('span', { style: { fontSize: '11.5px', color: '#8f959e' } }, '滚轮缩放 · 按住拖动 · 双击切换适应/100%') : null,
            h('span', { style: { marginLeft: 'auto' } }),
            viewer.type === 'img' ? h('button', { type: 'button', onClick: () => setIv((v) => ({ ...v, s: Math.max(0.4, +(v.s / 1.25).toFixed(3)) })), style: btnS }, '− 缩小') : null,
            viewer.type === 'img' ? h('span', { style: { fontSize: '12.5px', minWidth: '50px', textAlign: 'center', color: '#1F3B57', fontWeight: 600 } }, Math.round(iv.s * 100) + '%') : null,
            viewer.type === 'img' ? h('button', { type: 'button', onClick: () => setIv((v) => ({ ...v, s: Math.min(8, +(v.s * 1.25).toFixed(3)) })), style: btnS }, '+ 放大') : null,
            viewer.type === 'img' ? h('button', { type: 'button', onClick: () => setIv({ s: 1, x: 0, y: 0 }), style: btnS }, '适应窗口') : null,
            viewer.type === 'img' ? h('button', { type: 'button', onClick: () => setIv({ s: 2, x: 0, y: 0 }), style: btnS }, '100%') : null,
            viewer.abs ? h('button', { type: 'button', onClick: () => actions.postRaw('open', { path: viewer.abs }), style: btnP }, '用 WPS 打开') : null,
            viewer.type === 'doc' && viewer.path ? h('a', { href: API + 'analysis/serve?classId=' + encodeURIComponent(cl.id) + '&path=' + encodeURIComponent(viewer.path) + '&download=1', style: { ...btnS, textDecoration: 'none', color: '#1f2329' } }, '下载') : null,
            h('button', { type: 'button', onClick: () => setViewer(null), style: btnS }, '关闭')),
          viewer.type === 'img'
            ? h('div', {
                style: { position: 'relative', height: '85vh', overflow: 'hidden', background: '#101318', cursor: iv.s > 1 ? 'grab' : 'zoom-in', userSelect: 'none', touchAction: 'none' },
                onWheel: (e) => { e.preventDefault(); const k0 = e.deltaY < 0 ? 1.18 : 1 / 1.18; setIv((v) => ({ ...v, s: Math.min(8, Math.max(0.4, +(v.s * k0).toFixed(3))) })); },
                onMouseDown: (e) => { dragRef.current = { x: e.clientX, y: e.clientY, ox: iv.x, oy: iv.y }; },
                onMouseMove: (e) => { if (dragRef.current) { const d0 = dragRef.current; setIv((v) => ({ ...v, x: d0.ox + (e.clientX - d0.x), y: d0.oy + (e.clientY - d0.y) })); } },
                onMouseUp: () => { dragRef.current = null; },
                onMouseLeave: () => { dragRef.current = null; },
                onDoubleClick: () => setIv((v) => (v.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2, x: 0, y: 0 })),
              },
              h('img', { src: viewer.src, draggable: false, style: { position: 'absolute', left: '50%', top: '50%', maxWidth: '100%', maxHeight: '100%', transform: 'translate(-50%,-50%) translate(' + iv.x + 'px,' + iv.y + 'px) scale(' + iv.s + ')', transformOrigin: 'center center', userSelect: 'none', pointerEvents: 'none' } }))
            : h('div', { style: { overflow: 'auto', padding: '16px 20px', background: '#fff' } },
                viewer.type === 'pdf' ? h('iframe', { src: viewer.src, style: { width: '100%', height: '85vh', border: 'none' } })
                : viewer.error ? h('div', { className: 'wb-note' }, viewer.error)
                : viewer.loading ? h('div', { className: 'wb-note' }, '正在加载预览…')
                : h('div', { className: 'wb-docpreview', dangerouslySetInnerHTML: { __html: wbSafeDocHtml(viewer.html || '') } })))) : null;
      return h('div', { style: { padding: '0 6px' } },
        h('div', { className: 'wb-head' },
          h('button', { type: 'button', className: 'wb-btn ghost', onClick: onBack }, '← 返回'),
          h('h1', null, '班级学情'),
          h('span', { className: 'wb-note' }, cl.name + ' · ' + (cl.students || []).length + ' 人'),
          h('button', { type: 'button', className: 'wb-btn', style: { marginLeft: 'auto' }, onClick: () => setClassDialog(cl) }, '修改当前班级')),
        h('div', { className: 'wb-chips', style: { marginBottom: '10px' } },
          mine.map((x) => h('button', { key: x.id, type: 'button', className: 'wb-chip' + (x.id === cl.id ? ' on' : ''), onClick: () => setCid(x.id) },
            h('span', { className: 'wb-dot', style: { background: x.color } }), x.name, h('span', { className: 'n' }, (x.students || []).length + ' 人')))),
        h('div', { className: 'wb-sub', style: { marginBottom: '12px' } }, [['overview', '整体学情'], ['personal', '个人学情']].map(([id, label]) => h('button', { key: id, type: 'button', className: tab === id ? 'on' : '', onClick: () => setTab(id) }, label))),
        body, modal,
        classDialog ? h(ClassFormModal, { actions, initial: classDialog, onClose: () => setClassDialog(null), onSaved: (saved) => { setCid(saved.id); setClassDialog(null); } }) : null);
    }

    /* ================= 学生信息（学籍 / 家庭 / 住宿 / 银行） ================= */
    const STU_CORE_FIELDS = ['gender', 'idCard', 'leftBehind', 'rollStatus', 'rollNo', 'boarding', 'smallTable', 'address', 'familySituation', 'father', 'fatherPhone', 'fatherIdCard', 'mother', 'motherPhone', 'motherIdCard', 'guardian', 'guardianPhone', 'relation', 'parentContact', 'migrant', 'economic', 'cardHolder', 'bankCard'];
    const STU_SMALL_FIELDS = ['smallTableName', 'smallTableAddress', 'smallTableFloor'];
    const STU_EXTRA_FIELDS = ['birthDate', 'note', 'age'];
    const STU_FIELDS = STU_CORE_FIELDS.concat(STU_SMALL_FIELDS, STU_EXTRA_FIELDS);
    const STU_API_VERSION = 5;
    const STU_OLD_BACKEND_MSG = '后台仍是旧版本，本次保存未发出，学生资料没有被改动。请完全退出 DSH 后重新打开工作台（只刷新页面不算）。';
    const STU_EMPTY = {};
    STU_FIELDS.forEach((k) => { STU_EMPTY[k] = ''; });
    function stuInitial(name) { const s = String(name || '').trim(); return s ? s.slice(0, 1) : '?'; }
    function stuProgress(p) {
      const x = p || {}; const keys = STU_CORE_FIELDS.concat(x.smallTable === '是' ? STU_SMALL_FIELDS : []);
      const filled = keys.filter((k) => !!String(x[k] || '').trim()).length;
      return { filled, total: keys.length, complete: keys.length > 0 && filled === keys.length };
    }
    function stuHasData(p) { const x = p || {}; return STU_FIELDS.some((k) => !!String(x[k] || '').trim()); }
    function stuFormOf(p) { const x = p || {}; const out = {}; STU_FIELDS.forEach((k) => { out[k] = String(x[k] || ''); }); return out; }
    /* 年龄：有出生日期时按今天自动计算；导入表只给年龄时回退到 age。 */
    function stuAgeOf(p) {
      const x = p || {}; const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(x.birthDate || ''));
      if (m) { const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]); const now = new Date(); let age = now.getFullYear() - y; if (now.getMonth() + 1 < mo || (now.getMonth() + 1 === mo && now.getDate() < d)) age -= 1; if (age >= 3 && age <= 40) return String(age); }
      return String(x.age || '').replace(/\D/g, '').slice(0, 2);
    }

    function SmallTableDialog({ initial, onClose, onConfirm }) {
      const [d, setD] = useState(() => ({ name: (initial && initial.name) || '', address: (initial && initial.address) || '', floor: (initial && initial.floor) || '' }));
      const [err, setErr] = useState('');
      function submit(e) {
        if (e) e.preventDefault();
        const x = { name: d.name.trim(), address: d.address.trim(), floor: d.floor.trim() };
        if (!x.name || !x.address || !x.floor) { setErr('请完整填写小饭桌名称、地址和住宿楼层'); return; }
        onConfirm(x);
      }
      return h(Modal, { title: '小饭桌信息', onClose },
        h('form', { onSubmit: submit },
          h('p', { className: 'wb-stu-dialoghint' }, '「是否住小饭桌」选择「是」后，请补充以下信息；确认后再保存学生资料。'),
          h('div', { className: 'wb-stu-dialoggrid' },
            h('label', { className: 'wb-stu-field' }, h('span', null, '小饭桌名称'),
              h('input', { className: 'wb-stu-input', 'data-wb-stu-small': 'name', value: d.name, maxLength: 60, placeholder: '如：阳光小饭桌', onChange: (e) => { setD({ ...d, name: e.target.value }); if (err) setErr(''); } })),
            h('label', { className: 'wb-stu-field' }, h('span', null, '住宿楼层'),
              h('input', { className: 'wb-stu-input', 'data-wb-stu-small': 'floor', value: d.floor, maxLength: 40, placeholder: '如：2 楼 201', onChange: (e) => { setD({ ...d, floor: e.target.value }); if (err) setErr(''); } })),
            h('label', { className: 'wb-stu-field full' }, h('span', null, '小饭桌地址'),
              h('input', { className: 'wb-stu-input', 'data-wb-stu-small': 'address', value: d.address, maxLength: 200, placeholder: '街道、小区、楼栋 / 门牌号', onChange: (e) => { setD({ ...d, address: e.target.value }); if (err) setErr(''); } }))),
          err ? h('div', { className: 'wb-stu-dialogerr' }, err) : null,
          h('div', { className: 'wb-stu-dialogfoot' },
            h('button', { type: 'button', className: 'wb-stu-btn', onClick: onClose }, '取消'),
            h('button', { type: 'submit', className: 'wb-stu-btn primary' }, '确认填写'))));
    }

    function StudentAddDialog({ classChoices, defaultClassId, actions, onClose, onCreated }) {
      const firstId = defaultClassId || (classChoices[0] && classChoices[0].id) || '';
      const [cid, setCid] = useState(firstId);
      const [name, setName] = useState('');
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const pickId = classChoices.some((c) => c.id === cid) ? cid : firstId;
      async function submit(e) {
        if (e) e.preventDefault();
        const nm = name.trim(); if (!nm) { setErr('请填写学生姓名'); return; }
        if (busy) return; setBusy(true); setErr('');
        try {
          const r = await actions.postRaw('student/create', { classId: pickId, studentName: nm });
          if (!r || !r.ok) { setErr((r && r.reason) || '添加失败，请稍后重试'); return; }
          await actions.reload(); actions.toast('已添加学生：' + r.studentName); onCreated(r);
        } catch (e1) { setErr(String((e1 && e1.message) || e1)); }
        finally { setBusy(false); }
      }
      return h(Modal, { title: '新增学生', onClose },
        h('form', { onSubmit: submit },
          h('p', { className: 'wb-stu-dialoghint' }, '把学生加入班级名单后，即可在右侧逐项填写学籍、住宿、监护人、银行卡等资料。'),
          h('div', { className: 'wb-stu-dialoggrid' },
            h('label', { className: 'wb-stu-field' }, h('span', null, '所在班级'),
              h('div', { className: 'wb-stu-selectwrap' }, h('select', { className: 'wb-stu-input', value: pickId, onChange: (e) => setCid(e.target.value) },
                classChoices.map((c) => h('option', { key: c.id, value: c.id }, c.name + '（' + (c.students || []).length + ' 人）'))))),
            h('label', { className: 'wb-stu-field' }, h('span', null, '学生姓名'),
              h('input', { className: 'wb-stu-input', 'data-wb-stu-add-name': 1, value: name, maxLength: 60, autoFocus: true, autoComplete: 'off', placeholder: '如：张三', onChange: (e) => { setName(e.target.value); if (err) setErr(''); } }))),
          err ? h('div', { className: 'wb-stu-dialogerr' }, err) : null,
          h('div', { className: 'wb-stu-dialogfoot' },
            h('button', { type: 'button', className: 'wb-stu-btn', onClick: onClose }, '取消'),
            h('button', { type: 'submit', className: 'wb-stu-btn primary', disabled: busy }, busy ? '添加中…' : '添加学生'))));
    }

    function StudentDeleteDialog({ cls, studentName, actions, onClose, onDeleted }) {
      const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
      async function confirm() {
        if (busy) return; setBusy(true); setErr('');
        try {
          const r = await actions.postRaw('student/delete', { classId: cls.id, studentName });
          if (!r || !r.ok) { setErr((r && r.reason) || '删除失败，请稍后重试'); return; }
          await actions.reload(); actions.toast('已删除学生：' + studentName); onDeleted();
        } catch (e) { setErr(String((e && e.message) || e)); }
        finally { setBusy(false); }
      }
      return h(Modal, { title: '删除学生', onClose },
        h('div', { className: 'wb-stu-delbox' }, '确定要删除 ', h('b', null, studentName), ' 吗？', h('br'), '该操作会把学生从「' + cls.name + '」的班级名单和本页个人档案中移除；历史考试成绩保留，无法撤销。'),
        err ? h('div', { className: 'wb-stu-dialogerr' }, err) : null,
        h('div', { className: 'wb-stu-dialogfoot' },
          h('button', { type: 'button', className: 'wb-stu-btn', onClick: onClose }, '取消'),
          h('button', { type: 'button', className: 'wb-stu-btn danger', disabled: busy, onClick: confirm }, busy ? '删除中…' : '确认删除')));
    }

    function StudentProfileEditor({ cls, studentName, profile, actions, onDelete, apiReady, backendVersion, onSaved }) {
      const initial = stuFormOf(profile);
      const [form, setForm] = useState(() => stuFormOf(profile));
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const [confirmClear, setConfirmClear] = useState(false);
      const [smallOpen, setSmallOpen] = useState(false);
      const prog = stuProgress(form);
      const saved = stuProgress(profile);
      const dirty = STU_FIELDS.some((k) => String(form[k] || '').trim() !== String(initial[k] || '').trim());
      const setField = (k, v) => { setForm((prev) => Object.assign({}, prev, { [k]: v })); if (err) setErr(''); if (confirmClear) setConfirmClear(false); };
      function resetForm() { setForm(initial); setErr(''); setConfirmClear(false); }
      function chooseSmallTable(v) {
        /* 小饭桌只记录「是/否」；名称/地址/楼层均为选填（表头只有「小饭桌」一列），不再强制弹窗。 */
        setForm((prev) => Object.assign({}, prev, { smallTable: v, smallTableName: v === '是' ? prev.smallTableName : '', smallTableAddress: v === '是' ? prev.smallTableAddress : '', smallTableFloor: v === '是' ? prev.smallTableFloor : '' }));
        if (err) setErr(''); if (confirmClear) setConfirmClear(false);
      }
      function applySmall(d) {
        setForm((prev) => Object.assign({}, prev, { smallTable: '是', smallTableName: d.name, smallTableAddress: d.address, smallTableFloor: d.floor }));
        setSmallOpen(false); if (err) setErr(''); if (confirmClear) setConfirmClear(false);
      }
      async function save(clear) {
        if (busy) return;
        /* 前后台版本不一致时，旧后台会忽略所有新字段并把档案当成空白而误删，所以绝不能在旧后台提交。 */
        if (!apiReady) { setErr(STU_OLD_BACKEND_MSG); return; }
        /* 普通「保存资料」不负责清空：若表单被手动清空，先走「清空资料」二次确认，避免误删。 */
        if (!clear && !stuHasData(form)) { setErr(''); setConfirmClear(true); return; }
        setBusy(true); setErr(''); setConfirmClear(false);
        try {
          const payload = Object.assign({ classId: cls.id, studentName, clear: !!clear }, clear ? STU_EMPTY : form);
          const r = await actions.postRaw('student/save', payload);
          if (!r || !r.ok) { setErr((r && r.reason) || '保存失败，请稍后重试；若刚更新过工作台，请完全退出 DSH 重开后再试'); return; }
          if (r.removed && !clear) { await actions.reload(); setErr('保存异常：后台返回了“已清空”，本次未确认清空。请检查学生资料，并完全退出 DSH 重开后再试。'); return; }
          await actions.reload();
          actions.toast(r.removed ? ('已清空 ' + studentName + ' 的个人资料（仍在班级名单中）') : ('已保存 ' + studentName + ' 的学生信息'));
          if (typeof onSaved === 'function') onSaved(r);
        } catch (e) { setErr(String((e && e.message) || e)); }
        finally { setBusy(false); }
      }
      const textField = (key, label, placeholder, maxLength, full, extra) => h('label', { className: 'wb-stu-field' + (full ? ' full' : '') },
        h('span', null, label),
        h('input', Object.assign({ type: 'text', className: 'wb-stu-input', 'data-wb-stu-field': key, value: form[key], placeholder: placeholder || '', maxLength, autoComplete: 'off', onChange: (e) => setField(key, e.target.value) }, extra || {})));
      const selectField = (key, label, options) => h('label', { className: 'wb-stu-field' }, h('span', null, label),
        h('div', { className: 'wb-stu-selectwrap' }, h('select', { className: 'wb-stu-input', 'data-wb-stu-field': key, value: form[key], onChange: (e) => (key === 'smallTable' ? chooseSmallTable(e.target.value) : setField(key, e.target.value)) },
          options.map(([v, t]) => h('option', { key: v, value: v }, t)))));
      const section = (title, hint, body) => h('section', { className: 'wb-stu-section' },
        h('div', { className: 'wb-stu-secthead' }, h('i', { 'aria-hidden': 'true' }), h('h4', null, title), hint ? h('span', null, hint) : null),
        h('div', { className: 'wb-stu-sector' }, body));
      const progPct = prog.total ? Math.round((prog.filled / prog.total) * 100) : 0;
      const msg = err || (!apiReady ? STU_OLD_BACKEND_MSG : (dirty ? '有修改尚未保存' : (prog.complete ? '资料齐全，已保存' : (stuHasData(profile) ? '已保存，可继续完善' : '按实际情况填写，未填项可留空'))));
      const msgErr = !!err || !apiReady;
      const smallBox = form.smallTable === '是' ? h('div', { className: 'wb-stu-smallbox' },
        h('div', { className: 'wb-stu-smallicon', 'aria-hidden': 'true' }, '桌'),
        h('div', { style: { flex: '1 1 auto', minWidth: 0 } }, h('b', null, form.smallTableName || '小饭桌信息（选填）'), h('small', null, [form.smallTableAddress, form.smallTableFloor].filter(Boolean).join(' · ') || '可补充名称、地址与楼层，不填不影响保存')),
        h('button', { type: 'button', className: 'wb-stu-linkbtn', onClick: () => setSmallOpen(true) }, form.smallTableName ? '修改信息' : '补充信息')) : null;
      return h(React.Fragment, null,
        h('div', { className: 'wb-stu-detail', 'data-wb-student-detail': studentName },
          h('div', { className: 'wb-stu-detailtop' },
            h('div', { className: 'wb-stu-bigava', 'aria-hidden': 'true' }, stuInitial(studentName)),
            h('div', { className: 'wb-stu-titlewrap' },
              h('h3', null, studentName, h('span', { className: 'cls' }, cls.name), prog.complete ? h('span', { className: 'wb-stu-tag done' }, '资料齐全') : null, dirty ? h('span', { className: 'wb-stu-tag partial' }, '未保存') : null),
              h('div', { className: 'wb-stu-titledesc' }, profile && profile.updatedAt ? ('上次保存 ' + fmtTime(profile.updatedAt)) : '还没有保存过档案；填写后点「保存资料」'),
              h('div', { className: 'wb-stu-titlemeta' },
                form.boarding === '是' ? h('span', { className: 'wb-stu-tag' }, '住宿') : null,
                form.smallTable === '是' ? h('span', { className: 'wb-stu-tag partial' }, '住小饭桌') : null,
                h('span', { className: 'wb-stu-meta' }, '已填 ' + prog.filled + '/' + prog.total + ' 项')),
              h('div', { className: 'wb-stu-progbar' }, h('i', { style: { width: progPct + '%' } }))),
            h('div', { className: 'wb-stu-detailbtns' }, h('button', { type: 'button', className: 'wb-stu-btn danger sm', 'data-wb-stu-delete': 1, disabled: !apiReady, title: !apiReady ? '后台尚未重启，暂不能删除' : '从班级名单删除学生', onClick: onDelete }, '删除学生'))),
          h('form', { className: 'wb-stu-form', onSubmit: (e) => { e.preventDefault(); if (dirty && !busy) save(false); } },
            h('div', { className: 'wb-stu-formscroll' },
              !apiReady ? h('div', { className: 'wb-stu-updategate', 'data-wb-stu-needs-restart': 1 }, h('b', null, '后台尚未重启'), h('span', null, '页面已更新，但后台仍是旧版本' + (backendVersion ? '（' + backendVersion + '）' : '') + '；保存、删除已被暂时锁定，不会改动任何学生资料。请完全退出 DSH 后重新打开。')) : null,
              section('学生基本信息', '学籍、身份证号码、出生日期、年龄、留守儿童', h('div', { className: 'wb-stu-grid' },
                h('label', { className: 'wb-stu-field' }, h('span', null, '学生姓名'),
                  h('input', { type: 'text', className: 'wb-stu-input', value: studentName, readOnly: true, title: '学生姓名在班级名单中维护', style: { background: '#F5F9F9', color: '#436168' } })),
                textField('rollStatus', '学籍', '如：在籍 / 借读 / 休学', 40, false),
                selectField('gender', '性别', [['', '未填写'], ['男', '男'], ['女', '女']]),
                textField('idCard', '身份证号码', '18 位居民身份证号', 18, false),
                textField('birthDate', '出生日期', '', 10, false, { type: 'date', min: '1990-01-01', max: '2100-12-31' }),
                textField('age', '年龄', '有出生日期时自动计算', 2, false, { inputMode: 'numeric' }),
                selectField('leftBehind', '留守儿童', [['', '未填写'], ['是', '是'], ['否', '否']]))),
              section('住宿情况', '是否住宿 / 小饭桌（名称、地址、楼层选填）', h('div', { className: 'wb-stu-grid' },
                selectField('boarding', '是否住宿', [['', '未填写'], ['是', '是'], ['否', '否']]),
                selectField('smallTable', '小饭桌', [['', '未填写'], ['是', '是'], ['否', '否']]),
                smallBox)),
              section('家庭与监护', '监护人、与学生关系、联系方式与家庭情况', h('div', { className: 'wb-stu-grid' },
                textField('guardian', '监护人', '监护人姓名', 40, false),
                textField('relation', '与学生关系', '如：父亲 / 母亲 / 祖孙 / 其他', 40, false),
                textField('guardianPhone', '联系方式', '监护人联系电话', 40, false, { inputMode: 'tel' }),
                textField('parentContact', '家长联系电话', '家长联系电话（可填写另一常用号码）', 40, false, { inputMode: 'tel' }),
                selectField('migrant', '随迁子女', [['', '未填写'], ['是', '是'], ['否', '否']]),
                textField('economic', '经济困难', '如：是 / 否 / 低保 / 建档立卡', 80, false),
                h('label', { className: 'wb-stu-field full' }, h('span', null, '家庭情况'),
                  h('textarea', { className: 'wb-stu-input', 'data-wb-stu-field': 'familySituation', value: form.familySituation, maxLength: 500, placeholder: '如：单亲、低保、特困等需要关注的情况（选填）', onChange: (e) => setField('familySituation', e.target.value) })),
                textField('address', '家庭地址', '街道 / 小区 / 门牌号', 200, true))),
              section('父亲信息', '父亲姓名、电话、身份证号码（没有身份证可填「无」）', h('div', { className: 'wb-stu-grid' },
                textField('father', '父亲姓名', '父亲姓名', 40, false),
                textField('fatherPhone', '父亲电话', '父亲电话', 40, false, { inputMode: 'tel' }),
                textField('fatherIdCard', '父亲身份证号码', '18 位身份证号；没有可填「无」', 18, true))),
              section('母亲信息', '母亲姓名、电话、身份证号码（没有身份证可填「无」）', h('div', { className: 'wb-stu-grid' },
                textField('mother', '母亲姓名', '母亲姓名', 40, false),
                textField('motherPhone', '母亲电话', '母亲电话', 40, false, { inputMode: 'tel' }),
                textField('motherIdCard', '母亲身份证号码', '18 位身份证号；没有可填「无」', 18, true))),
              section('账户信息', '请核对账户名与账号', h('div', { className: 'wb-stu-grid' },
                textField('cardHolder', '账户名', '账户名 / 持卡人姓名', 50, false),
                textField('bankCard', '账号', '12–19 位数字，可含空格', 40, false, { inputMode: 'numeric' }))),
              section('其他补充', '学籍号、备注（选填）', h('div', { className: 'wb-stu-grid' },
                textField('rollNo', '学籍号', '学籍系统 / 学校学籍号（选填）', 40, true),
                h('label', { className: 'wb-stu-field full' }, h('span', null, '备注'),
                  h('textarea', { className: 'wb-stu-input', 'data-wb-stu-field': 'note', value: form.note, maxLength: 500, placeholder: '学习习惯、兴趣特长、家校沟通要点等（选填）', onChange: (e) => setField('note', e.target.value) }))))),
            h('div', { className: 'wb-stu-formfoot' },
              h('div', { className: 'wb-stu-footrow' },
                h('div', { className: 'wb-stu-msg' + (msgErr ? ' err' : '') }, msg),
                stuHasData(profile) ? h('button', { type: 'button', className: 'wb-stu-btn ghost sm', disabled: busy || !apiReady, onClick: () => setConfirmClear(true) }, '清空资料') : null,
                h('button', { type: 'button', className: 'wb-stu-btn sm', disabled: busy || !dirty, onClick: resetForm }, '重置'),
                h('button', { type: 'submit', className: 'wb-stu-btn primary', disabled: busy || !dirty || !apiReady, title: !apiReady ? '后台尚未重启，暂不能保存' : '', onClick: !apiReady ? (e) => { e.preventDefault(); setErr(STU_OLD_BACKEND_MSG); } : undefined }, busy ? '保存中…' : '保存资料')),
              confirmClear ? h('div', { className: 'wb-stu-confirm' },
                h('span', { style: { flex: '1 1 220px' } }, '清空全部字段并保存后，该生个人档案会被移除，学生仍在班级名单中。'),
                h('button', { type: 'button', className: 'wb-stu-btn sm', onClick: () => setConfirmClear(false) }, '取消'),
                h('button', { type: 'button', className: 'wb-stu-btn danger sm', onClick: () => save(true) }, '确定清空')) : null))),
        smallOpen ? h(SmallTableDialog, { initial: { name: form.smallTableName, address: form.smallTableAddress, floor: form.smallTableFloor }, onClose: () => setSmallOpen(false), onConfirm: applySmall }) : null);
    }

    /* ================= 学生信息总览：全班一页，实时同步，可增删改查、下载 Excel ================= */
    /* 学生信息 26 列：顺序和表头名称按用户指定清单（“目前亲姓名/家长身份证号码”按明显笔误规范为母亲姓名/母亲身份证号码）。 */
    const SOV_COLS = [
      { key: '_no', label: '序号', w: 62 },
      { key: 'rollStatus', label: '学籍', w: 104 },
      { key: 'name', label: '学生姓名', w: 108 },
      { key: 'gender', label: '性别', w: 92 },
      { key: 'idCard', label: '身份证号码', w: 174 },
      { key: 'birthDate', label: '出生日期', w: 134 },
      { key: '_age', label: '年龄', w: 58 },
      { key: 'boarding', label: '是否住宿', w: 122 },
      { key: 'smallTable', label: '小饭桌', w: 114 },
      { key: 'leftBehind', label: '留守儿童', w: 118 },
      { key: 'guardian', label: '监护人', w: 88 },
      { key: 'relation', label: '与学生关系', w: 104 },
      { key: 'guardianPhone', label: '联系方式', w: 122 },
      { key: 'migrant', label: '随迁子女', w: 86 },
      { key: 'economic', label: '经济困难', w: 104, long: true },
      { key: 'familySituation', label: '家庭情况', w: 154, long: true },
      { key: 'address', label: '家庭地址', w: 176, long: true },
      { key: 'father', label: '父亲姓名', w: 88 },
      { key: 'fatherPhone', label: '父亲电话', w: 118 },
      { key: 'fatherIdCard', label: '父亲身份证号码', w: 166 },
      { key: 'mother', label: '母亲姓名', w: 88 },
      { key: 'motherPhone', label: '母亲电话', w: 118 },
      { key: 'motherIdCard', label: '母亲身份证号码', w: 166 },
      { key: 'parentContact', label: '家长联系电话', w: 126 },
      { key: 'cardHolder', label: '账户名', w: 92 },
      { key: 'bankCard', label: '账号', w: 156 },
    ];
    const SOV_TOTAL_W = SOV_COLS.reduce((a, c) => a + c.w, 0) + 96;
    const SOV_EMPTY_FX = { gender: '', birthYear: '', idState: '', rollStatus: '', leftBehind: '', boarding: '', smallTable: '' };

    function StudentOverview({ data, actions, cls, apiReady, onBack, embedded, classChoices, onClassChange }) {
      const embed = !!embedded;
      const [query, setQuery] = useState('');
      const [importOpen, setImportOpen] = useState(false);
      const [filter, setFilter] = useState('all');
      const [fx, setFx] = useState(() => Object.assign({}, SOV_EMPTY_FX));
      const [editName, setEditName] = useState('');
      const [addOpen, setAddOpen] = useState(false);
      const [delTarget, setDelTarget] = useState('');
      const [busy, setBusy] = useState(false);
      const [lastExport, setLastExport] = useState(null);
      /* 列显示勾选：只在本次进入总览时有效，不写入本地存储；下次进入/切换班级自动恢复全部列。 */
      const [hiddenCols, setHiddenCols] = useState(() => new Set());
      const [exportAsk, setExportAsk] = useState(null);
      useEffect(() => { setHiddenCols(new Set()); setExportAsk(null); }, [cls.id]);
      const visibleCols = SOV_COLS.filter((c) => !hiddenCols.has(c.key));
      const visibleColKeys = visibleCols.map((c) => c.key);
      const toggleCol = (key) => setHiddenCols((prev) => {
        const nx = new Set(prev);
        if (nx.has(key)) nx.delete(key);
        else {
          if (visibleCols.length <= 1) { actions.toast('至少保留一列显示；需要全部再重新勾选即可', true, 1800); return prev; }
          nx.add(key);
        }
        return nx;
      });
      /* 横向滚动时固定：序号、学籍、学生姓名；性别/身份证号/出生日期/地址等其余列可随滚动隐藏。 */
      const SOV_STICKY_KEYS = ['_no', 'rollStatus', 'name'];
      const stickyCols = visibleCols.filter((v) => SOV_STICKY_KEYS.indexOf(v.key) >= 0);
      const stickyInfoOf = (key) => {
        const idx = stickyCols.findIndex((v) => v.key === key);
        if (idx < 0) return null;
        let left = 0; for (let k = 0; k < idx; k += 1) left += stickyCols[k].w;
        return { cls: 'wb-sov-stick' + (idx === stickyCols.length - 1 ? ' wb-sov-sticklast' : ''), left: left + 'px' };
      };

      /* 打开总览时每 4 秒静默同步一次数据；新增/编辑/删除保存后还会立刻 reload。 */
      useEffect(() => {
        const tick = () => { try { if (typeof document === 'undefined' || document.visibilityState === 'visible') { if (actions.syncNow) actions.syncNow(); } } catch (e) { /* 忽略 */ } };
        tick();
        const t = setInterval(tick, 4000);
        try { window.addEventListener('focus', tick); } catch (e) { /* 忽略 */ }
        return () => { clearInterval(t); try { window.removeEventListener('focus', tick); } catch (e) { /* 忽略 */ } };
      }, []);

      const students = cls.students || [];
      const profMap = {};
      (data.studentProfiles || []).forEach((p) => { if (p && p.classId === cls.id) profMap[p.name] = p; });
      const stats = students.map((name, i) => { const p = profMap[name] || null; const prog = stuProgress(p); return { name, p, prog, has: stuHasData(p), no: i + 1 }; });
      const total = stats.length;
      const built = stats.filter((x) => x.has).length;
      const complete = stats.filter((x) => x.prog.complete).length;
      const boarding = stats.filter((x) => x.p && x.p.boarding === '是').length;
      const smallCount = stats.filter((x) => x.p && x.p.smallTable === '是').length;
      const kw = query.trim().toLowerCase();
      const hayOf = (x) => { const p = x.p || {}; return [x.name, p.gender, p.birthDate, p.idCard, p.leftBehind, p.rollStatus, p.rollNo, p.boarding, p.smallTable, p.smallTableName, p.smallTableAddress, p.smallTableFloor, p.address, p.familySituation, p.father, p.fatherPhone, p.fatherIdCard, p.mother, p.motherPhone, p.motherIdCard, p.guardian, p.guardianPhone, p.cardHolder, p.bankCard, p.note].filter(Boolean).join(' ').toLowerCase(); };
      const setFxKey = (k, v) => setFx((prev) => Object.assign({}, prev, { [k]: v }));
      const fxCount = Object.values(fx).filter(Boolean).length;
      const anyFilter = !!(query.trim() || filter !== 'all' || fxCount);
      const rollOptions = Array.from(new Set(['在籍', '借读', '休学'].concat(stats.map((x) => (x.p && x.p.rollStatus) || '').filter(Boolean))));
      const birthYears = Array.from(new Set(stats.map((x) => (x.p && x.p.birthDate ? String(x.p.birthDate).slice(0, 4) : '')).filter(Boolean))).sort().reverse();
      const yesNoFilterOk = (v, want) => !want || (want === '未填' ? !String(v || '') : String(v || '') === want);
      const shown = stats.filter((x) => {
        if (kw && hayOf(x).indexOf(kw) < 0) return false;
        if (filter === 'todo' && x.prog.complete) return false;
        if (filter === 'done' && !x.prog.complete) return false;
        const p = x.p || {};
        /* 列头筛选：性别 / 出生年份 / 身份证是否已填 / 学籍 / 留守 / 住宿 / 小饭桌，与关键词、状态筛选 AND 叠加。 */
        if (fx.gender && (fx.gender === '未填' ? !!p.gender : p.gender !== fx.gender)) return false;
        if (fx.birthYear) { const by = String(p.birthDate || '').slice(0, 4); if (fx.birthYear === '未填' ? !!by : by !== fx.birthYear) return false; }
        if (fx.idState) { const hasId = !!String(p.idCard || '').trim(); if (fx.idState === '已填写' ? !hasId : hasId) return false; }
        if (fx.rollStatus) { const rs = String(p.rollStatus || ''); if (fx.rollStatus === '未填' ? !!rs : rs !== fx.rollStatus) return false; }
        if (!yesNoFilterOk(p.leftBehind, fx.leftBehind)) return false;
        if (!yesNoFilterOk(p.boarding, fx.boarding)) return false;
        if (!yesNoFilterOk(p.smallTable, fx.smallTable)) return false;
        return true;
      });
      const resetAll = () => { setQuery(''); setFilter('all'); setFx(Object.assign({}, SOV_EMPTY_FX)); };
      const filterDefs = [['all', '全部'], ['todo', '待完善'], ['done', '已完善']];
      const kpis = [['班级人数', total, ''], ['已建档', built, 'green'], ['资料齐全', complete, 'green'], ['住宿', boarding, ''], ['小饭桌', smallCount, 'orange']];
      const editingProfile = editName ? (profMap[editName] || null) : null;

      async function exportExcel(openWps, scope) {
        if (busy) return;
        if (!apiReady) { actions.toast('后台尚未重启，请完全退出 DSH 后重新打开再下载', true); return; }
        const isCurrent = scope === 'current';
        const exportCols = visibleCols.map((x) => x.key === '_age' ? 'age' : x.key);
        const payload = isCurrent ? { classId: cls.id, scope: 'current', columns: exportCols, studentNames: shown.map((x) => x.name) } : { classId: cls.id };
        if (isCurrent && (!payload.columns.length || !payload.studentNames.length)) { actions.toast('当前页面没有可下载的列或学生', true); return; }
        setBusy(true);
        try {
          const r = await actions.postRaw('student/export', payload);
          if (!r || !r.ok) { actions.toast((r && r.reason) || '导出失败，请稍后重试', true); return; }
          setLastExport({ path: r.path, name: r.name });
          if (openWps) {
            const op = await actions.postRaw('open', { path: r.path });
            if (op && op.ok) actions.toast('已用 WPS 打开：' + r.name);
            else actions.toast((op && op.reason) || '已导出，但 WPS 打开失败，请到下载目录查看', true);
          } else {
            try {
              const a = document.createElement('a');
              a.href = API + 'file?path=' + encodeURIComponent(r.path) + '&download=1';
              a.download = r.name || '';
              a.style.display = 'none';
              document.body.appendChild(a);
              a.click();
              setTimeout(() => { try { a.remove(); } catch (e2) { /* 忽略 */ } }, 800);
            } catch (e2) { /* 忽略 */ }
            actions.toast('已导出 ' + r.count + ' 人 · ' + (r.columnCount || SOV_COLS.length) + ' 列：' + r.name + (isCurrent ? '（当前页面筛选与显示列）' : '（全部学生 · 全部信息）') + '，可在 WPS 中打开编辑', false, 2600);
          }
        } catch (e) { actions.toast(String((e && e.message) || e), true); }
        finally { setBusy(false); }
      }

      function downloadTemplate() {
        try {
          const a = document.createElement('a');
          a.href = API + 'student/import/template?t=' + Date.now();
          a.download = '学生信息导入模板.xlsx'; a.style.display = 'none'; document.body.appendChild(a); a.click();
          setTimeout(() => { try { a.remove(); } catch (e2) { /* 忽略 */ } }, 800);
          actions.toast('已开始下载标准模板：学生信息导入模板.xlsx', false, 1800);
        } catch (e) { actions.toast('模板下载失败：' + String((e && e.message) || e), true); }
      }

      const renderCell0 = (x, c, i) => {
        if (c.key === '_no') return h('td', { key: c.key, className: 'wb-sov-num' }, String(x.no));
        if (c.key === 'name') return h('td', { key: c.key, className: '' },
          h('button', { type: 'button', className: 'wb-sov-namebtn', 'data-wb-ov-edit': x.name, title: '点击编辑 ' + x.name + ' 的学生信息（' + x.name + (x.p && x.p.updatedAt ? ' · 上次更新 ' + fmtTime(x.p.updatedAt) : '') + '）', onClick: () => setEditName(x.name) },
            h('span', { className: 'wb-sov-ava', 'aria-hidden': 'true' }, stuInitial(x.name)),
            h('span', { className: 'wb-sov-name' }, x.name)));
        if (c.key === '_progress') {
          if (!x.has) return h('td', { key: c.key }, h('span', { className: 'wb-sov-pill none' }, '待填写'));
          if (x.prog.complete) return h('td', { key: c.key }, h('span', { className: 'wb-sov-pill done' }, '资料齐全'));
          return h('td', { key: c.key, title: '已填 ' + x.prog.filled + '/' + x.prog.total + ' 项' }, h('span', { className: 'wb-sov-pill todo' }, x.prog.filled + '/' + x.prog.total));
        }
        const v = c.key === '_age' ? stuAgeOf(x.p) : (x.p ? String(x.p[c.key] || '') : '');
        if (c.key === 'boarding' || c.key === 'smallTable' || c.key === 'leftBehind' || c.key === 'migrant') {
          if (!v) return h('td', { key: c.key }, h('span', { className: 'wb-sov-dash' }, '—'));
          const tone = v === '是' ? (c.key === 'boarding' ? 'yes' : (c.key === 'leftBehind' ? 'care' : (c.key === 'migrant' ? 'yes' : 'small'))) : 'none';
          return h('td', { key: c.key }, h('span', { className: 'wb-sov-pill ' + tone }, v));
        }
        if (!v) return h('td', { key: c.key }, h('span', { className: 'wb-sov-dash' }, '—'));
        if (c.long) return h('td', { key: c.key, title: v }, h('div', { className: 'wb-sov-long' }, v));
        return h('td', { key: c.key, title: v }, v);
      };

      const renderCell = (x, c, i) => {
        const node = renderCell0(x, c, i);
        const st = stickyInfoOf(c.key);
        if (!st || !node) return node;
        return React.cloneElement(node, { className: ((node.props.className || '') + ' ' + st.cls).trim(), style: Object.assign({}, node.props.style || {}, { left: st.left }) });
      };
      const headFxKey = (k) => k === 'birthDate' ? 'birthYear' : (k === 'idCard' ? 'idState' : k);
      const headFilterOpts = {
        gender: [['男', '男'], ['女', '女'], ['未填', '未填']],
        birthDate: birthYears.map((y) => [y, y + '年']).concat([['未填', '未填']]),
        idCard: [['已填写', '已填写'], ['未填写', '未填写']],
        leftBehind: [['是', '是'], ['否', '否'], ['未填', '未填']],
        rollStatus: rollOptions.map((v) => [v, v]).concat([['未填', '未填']]),
        boarding: [['是', '是'], ['否', '否'], ['未填', '未填']],
        smallTable: [['是', '是'], ['否', '否'], ['未填', '未填']],
      };
      const headCell = (c) => {
        const opts = headFilterOpts[c.key];
        if (!opts) return c.label;
        const fk = headFxKey(c.key);
        const val = fx[fk] || '';
        return h('select', { className: 'wb-sov-hsel' + (val ? ' on' : ''), 'data-wb-ov-hfilter': fk, 'aria-label': '按' + c.label + '筛选', title: '按「' + c.label + '」筛选', value: val, onChange: (e) => setFxKey(fk, e.target.value) },
          [h('option', { key: '__all', value: '' }, c.label)].concat(opts.map(([v, t]) => h('option', { key: v, value: v }, c.label + '：' + t))));
      };

      const thead = h('thead', null,
        h('tr', { className: 'wb-sov-lrow' },
          visibleCols.map((c) => { const st = stickyInfoOf(c.key); return h('th', { key: c.key, className: st ? st.cls : '', style: st ? { left: st.left } : null },
            h('div', { className: 'wb-sov-thwrap' + (headFilterOpts[c.key] ? ' has-sel' : '') },
              headFilterOpts[c.key] ? headCell(c) : h('span', { className: 'wb-sov-thname' }, c.label),
              h('input', { type: 'checkbox', className: 'wb-sov-colcheck', 'data-wb-ov-colcheck': c.key, checked: !hiddenCols.has(c.key), title: '勾选显示「' + c.label + '」列；取消则隐藏这一列', 'aria-label': '显示「' + c.label + '」列', onChange: () => toggleCol(c.key) }))); }),
          h('th', { className: 'wb-sov-ops' }, '操作')));

      const visibleW = visibleCols.reduce((a, c) => a + c.w, 0) + 96;
      const table = h('div', { className: 'wb-sov-scroll', 'data-wb-ov-visible-cols': visibleColKeys.join(',') },
        h('table', { className: 'wb-sov-table', style: { width: visibleW + 'px' } },
          h('colgroup', null, visibleCols.map((c) => h('col', { key: c.key, style: { width: c.w + 'px' } })), h('col', { style: { width: '96px' } })),
          thead,
          h('tbody', null, shown.map((x, i) => h('tr', { key: x.name + '-' + x.no, 'data-wb-ov-row': x.name },
            visibleCols.map((c) => renderCell(x, c, i)),
            h('td', { key: '__ops', className: 'wb-sov-ops' },
              h('button', { type: 'button', className: 'wb-sov-opsbtn', 'data-wb-ov-rowedit': x.name, onClick: () => setEditName(x.name) }, '编辑'),
              h('button', { type: 'button', className: 'wb-sov-opsbtn del', 'data-wb-ov-rowdel': x.name, disabled: !apiReady, title: !apiReady ? '后台尚未重启，暂不能删除' : '从 ' + cls.name + ' 名单中删除该学生', onClick: () => { if (apiReady) setDelTarget(x.name); } }, '删除')))))));

      return h('div', { className: 'wb-stu wb-sov', 'data-wb-stu-overview': cls.id },
        h('div', { className: 'wb-sov-head' },
          (!embed && onBack) ? h('button', { type: 'button', className: 'wb-stu-btn ghost wb-sov-back', 'data-wb-ov-back': 1, onClick: onBack }, '← 返回学生信息') : null,
          h('div', { className: 'wb-sov-titlewrap' },
            h('h2', null, embed ? '学生信息' : '学生信息总览', h('span', { className: 'wb-sov-cls' }, h('i', { style: { background: cls.color || '#0F838A' } }), cls.name)),
            h('p', null, (embed ? '按班级管理学生档案：学籍、住宿、监护人和银行卡信息集中维护' : '全班 ' + total + ' 名学生的学籍、住宿、家庭、银行卡信息汇总') + ' · 数据实时同步 · 本机 AES-256-GCM 加密保存')),
          h('div', { className: 'wb-sov-topops' },
            h('span', { className: 'wb-stu-local' }, '实时同步'),
            h('button', { type: 'button', className: 'wb-stu-btn', 'data-wb-ov-download': 1, disabled: busy || !apiReady || !total, title: !apiReady ? '后台尚未重启，暂不能导出' : (!total ? '这个班还没有学生' : '下载学生信息：可选全部学生全部列，或只下载当前页面显示的筛选结果与勾选列'), onClick: () => setExportAsk({ openWps: false }) }, busy ? '正在生成…' : '⭳ 下载 Excel'),
            h('button', { type: 'button', className: 'wb-stu-btn', 'data-wb-ov-wps': 1, disabled: busy || !apiReady || !total, title: '选择下载全部学生全部列，或只下载当前页面显示的筛选结果与勾选列，然后用 WPS 打开', onClick: () => setExportAsk({ openWps: true }) }, '用 WPS 打开'),
            h('button', { type: 'button', className: 'wb-stu-btn primary', 'data-wb-ov-add': 1, disabled: !apiReady, title: !apiReady ? '后台尚未重启，暂不能新增学生' : '把学生加入 ' + cls.name + ' 的名单', onClick: () => { if (apiReady) setAddOpen(true); } }, '＋ 新增学生'))),
        !apiReady ? h('div', { className: 'wb-stu-updategate', 'data-wb-stu-needs-restart': 1 }, h('b', null, '后台尚未重启'), h('span', null, '页面已更新，但后台仍是 ' + String(data.hostVersion || '旧版本') + '。总览可查看；新增、删除、下载和保存已暂时锁定，请完全退出 DSH 后重新打开（只刷新页面无效）。')) : null,
        h('div', { className: 'wb-stu-kpis wb-sov-kpis' }, kpis.map(([label, val, tone]) => h('div', { key: label, className: 'wb-stu-kpi' + (tone ? ' ' + tone : '') }, h('b', null, String(val)), h('span', null, label)))),
        embed ? h('div', { className: 'wb-stu-classbar' },
          (classChoices || []).map((c0) => h('button', { key: c0.id, type: 'button', 'data-wb-stu-class': c0.id, className: 'wb-stu-classchip' + (c0.id === cls.id ? ' on' : ''), onClick: () => { if (onClassChange) onClassChange(c0.id); }, title: c0.name + ' · ' + (c0.students || []).length + ' 人' },
            h('span', { className: 'wb-dot', style: { background: c0.id === cls.id ? '#fff' : c0.color || '#12808A' } }), c0.name, h('span', { className: 'cnt' }, (c0.students || []).length + ' 人'))),
          h('span', { className: 'wb-sov-entrysep', 'aria-hidden': 'true' }),
          h('button', { type: 'button', className: 'wb-sov-entry', 'data-wb-stu-import': 1, title: '导入 Excel / CSV 表格，自动识别并填入本班学生信息', disabled: !apiReady, onClick: () => { if (!apiReady) { actions.toast('后台尚未重启，请完全退出 DSH 重开后再导入', true); return; } setImportOpen(true); } }, h('span', { className: 'wb-sov-entryic', 'aria-hidden': 'true' }, '⇪'), '导入表格'),
          h('button', { type: 'button', className: 'wb-sov-entry', 'data-wb-stu-template': 1, title: '下载带 26 列表头的标准 Excel 模板', onClick: downloadTemplate }, h('span', { className: 'wb-sov-entryic', 'aria-hidden': 'true' }, '⭳'), '下载标准模板')) : null,
        !total
          ? h('div', { className: 'wb-sov-card' }, h('div', { className: 'wb-sov-empty' }, h('b', null, '这个班还没有学生'), '点击右上角「＋ 新增学生」把学生加入 ' + cls.name + ' 的名单，随后可在这里统一填写并汇总。'))
          : h('div', { className: 'wb-sov-card' },
              h('div', { className: 'wb-sov-toolbar' },
                h('div', { className: 'wb-sov-search' }, h('input', { value: query, 'data-wb-ov-search': 1, 'aria-label': '搜索本班学生信息', placeholder: '搜索姓名、学籍号、身份证号、电话、地址、备注…', onChange: (e) => setQuery(e.target.value) })),
                h('div', { className: 'wb-sov-filters' }, filterDefs.map(([k, label]) => h('button', { key: k, type: 'button', 'data-wb-ov-filter': k, className: 'wb-stu-filter' + (filter === k ? ' on' : ''), onClick: () => setFilter(k), title: '筛选：' + label }, label))),
                h('span', { className: 'wb-sov-count' }, '显示 ' + shown.length + ' / ' + total + ' 人'),
                anyFilter ? h('button', { type: 'button', className: 'wb-stu-btn ghost sm', 'data-wb-ov-clear': 1, onClick: resetAll }, '重置筛选') : null,
                hiddenCols.size ? h('button', { type: 'button', className: 'wb-stu-btn ghost sm', 'data-wb-ov-colall': 1, title: '恢复显示全部 26 列', onClick: () => setHiddenCols(new Set()) }, '恢复隐藏的 ' + hiddenCols.size + ' 列') : null),
              shown.length ? table : h('div', { className: 'wb-sov-empty' }, h('b', null, '没有符合条件的学生'), '换个关键词，或点「重置筛选」查看全班。'),
              h('div', { className: 'wb-sov-foot' },
                h('span', null, '共 ' + SOV_COLS.length + ' 个字段 · 点姓名或「编辑」修改 · 表头勾选可隐藏该列（重新进入自动全部显示）· 横向滚动时序号/学籍/学生姓名固定 · 下载的 Excel 可在 WPS 中编辑（Excel 修改不会自动回写工作台）'),
                lastExport ? h('span', { className: 'wb-sov-last' }, '最近导出：' + lastExport.name) : null)),
        exportAsk ? h(Modal, { title: exportAsk.openWps ? '下载并用 WPS 打开学生信息' : '下载学生信息', width: '460px', onClose: () => setExportAsk(null) },
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px', width: '100%', boxSizing: 'border-box', fontFamily: 'inherit', color: '#1f2329' } },
            h('div', { style: { fontSize: '12.5px', color: '#65777e', lineHeight: 1.6 } }, '请选择下载范围：'),
            h('button', { type: 'button', 'data-wb-ov-export-all': 1, disabled: busy || !apiReady, style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px', width: '100%', padding: '11px 14px', border: '1px solid #BEDFDD', borderRadius: '12px', background: '#F6FBFA', color: '#20454b', cursor: (busy || !apiReady) ? 'not-allowed' : 'pointer', opacity: (busy || !apiReady) ? 0.5 : 1, textAlign: 'left', fontFamily: 'inherit', boxSizing: 'border-box' }, onClick: () => { const wps = !!(exportAsk && exportAsk.openWps); setExportAsk(null); exportExcel(wps, 'all'); } },
              h('b', { style: { fontSize: '14px', fontWeight: 700, color: '#0F5C65' } }, '下载全部学生信息'),
              h('span', { style: { fontSize: '12px', color: '#617981' } }, '全班 ' + total + ' 人 · 全部 ' + SOV_COLS.length + ' 个字段')),
            h('button', { type: 'button', 'data-wb-ov-export-current': 1, disabled: busy || !apiReady || !visibleCols.length || !shown.length, style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px', width: '100%', padding: '11px 14px', border: '1px solid #BEDFDD', borderRadius: '12px', background: '#F6FBFA', color: '#20454b', cursor: (busy || !apiReady || !visibleCols.length || !shown.length) ? 'not-allowed' : 'pointer', opacity: (busy || !apiReady || !visibleCols.length || !shown.length) ? 0.5 : 1, textAlign: 'left', fontFamily: 'inherit', boxSizing: 'border-box' }, onClick: () => { const wps = !!(exportAsk && exportAsk.openWps); setExportAsk(null); exportExcel(wps, 'current'); } },
              h('b', { style: { fontSize: '14px', fontWeight: 700, color: '#0F5C65' } }, '只下载当前页面信息'),
              h('span', { style: { fontSize: '12px', color: '#617981' } }, '当前 ' + shown.length + ' 人 · 已勾选 ' + visibleCols.length + ' 列')),
            h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: '2px' } }, h('button', { type: 'button', className: 'wb-stu-btn', style: { fontFamily: 'inherit' }, onClick: () => setExportAsk(null) }, '取消'))),
        ) : null,
        addOpen ? h(StudentAddDialog, { classChoices: [cls], defaultClassId: cls.id, actions, onClose: () => setAddOpen(false), onCreated: (r) => { setAddOpen(false); setQuery(''); setFilter('all'); setFx(Object.assign({}, SOV_EMPTY_FX)); if (r && r.studentName) setEditName(r.studentName); } }) : null,
        delTarget ? h(StudentDeleteDialog, { cls, studentName: delTarget, actions, onClose: () => setDelTarget(''), onDeleted: () => { setDelTarget(''); if (editName === delTarget) setEditName(''); } }) : null,
        editName ? h('div', { className: 'wb-sov-editmask', onClick: (e) => { if (e.target === e.currentTarget) setEditName(''); } },
          h('div', { className: 'wb-sov-editdialog', role: 'dialog', 'aria-label': '编辑学生信息' },
            h('div', { className: 'wb-sov-editbar' }, h('b', null, '编辑学生信息'), h('span', null, cls.name + ' · ' + editName), h('span', { style: { marginLeft: 'auto' } }), h('button', { type: 'button', className: 'wb-stu-btn sm', 'data-wb-ov-editclose': 1, onClick: () => setEditName('') }, '关闭')),
            h(StudentProfileEditor, { key: cls.id + '|' + editName + '|' + ((editingProfile && editingProfile.updatedAt) || 'none'), cls, studentName: editName, profile: editingProfile, actions, onDelete: () => { setDelTarget(editName); setEditName(''); }, apiReady, backendVersion: data.hostVersion || '', onSaved: () => setEditName('') }))) : null,
        importOpen ? h(StudentImportDialog, { cls, actions, apiReady, onClose: () => setImportOpen(false), onDone: () => { setQuery(''); setFilter('all'); setFx(Object.assign({}, SOV_EMPTY_FX)); setEditName(''); } }) : null);
    }

    /* 学生信息导入：选表 → 服务端严格识别/校验 → 有问题弹窗提示（可下载模板/重选/忽略直接导入）→ 写入并刷新名册。 */
    function StudentImportDialog({ cls, actions, apiReady, onClose, onDone }) {
      const [file, setFile] = useState(null);
      const [b64, setB64] = useState('');
      const [preview, setPreview] = useState(null);
      const [issues, setIssues] = useState([]);
      const [result, setResult] = useState(null);
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const inpRef = useRef(null);
      function resetPick() { setPreview(null); setResult(null); setErr(''); setFile(null); setB64(''); setIssues([]); try { if (inpRef.current) inpRef.current.value = ''; } catch (e) { /* 忽略 */ } }
      function downloadTemplate() {
        try {
          const a = document.createElement('a'); a.href = API + 'student/import/template?t=' + Date.now(); a.download = '学生信息导入模板.xlsx'; a.style.display = 'none'; document.body.appendChild(a); a.click();
          setTimeout(() => { try { a.remove(); } catch (e2) { /* 忽略 */ } }, 800);
          actions.toast('已开始下载标准模板：学生信息导入模板.xlsx', false, 1800);
        } catch (e) { actions.toast('模板下载失败：' + String((e && e.message) || e), true); }
      }
      async function pick(f) {
        if (!f || busy) return;
        if (!/\.(xlsx|xlsm|csv)$/i.test(f.name)) { setErr('请选择 .xlsx / .xlsm / .csv 表格文件（.xls 请先在 WPS/Excel 另存为 .xlsx）'); return; }
        if (f.size > 20 * 1024 * 1024) { setErr('文件超过 20MB，请精简后再导入'); return; }
        setBusy(true); setErr(''); setPreview(null); setResult(null); setFile(f); setIssues([]);
        try {
          const arr = new Uint8Array(await f.arrayBuffer()); let bin = '';
          for (let i = 0; i < arr.length; i += 4096) bin += String.fromCharCode.apply(null, arr.subarray(i, i + 4096));
          const dataBase64 = btoa(bin); setB64(dataBase64);
          const r = await actions.postRaw('student/import/preview', { classId: cls.id, fileName: f.name, dataBase64 });
          if (!r || !r.ok) { setErr((r && (r.reason || r.message)) || '表格无法识别，请检查文件格式或下载标准模板重新填写'); return; }
          setPreview(r); setIssues(Array.isArray(r.issues) ? r.issues : []);
        } catch (e) { setErr('读取表格失败：' + String((e && e.message) || e)); }
        finally { setBusy(false); }
      }
      async function commit() {
        if (!file || !b64 || busy) return;
        const ig = issues.length > 0;
        setBusy(true); setErr('');
        try {
          const r = await actions.postRaw('student/import/commit', { classId: cls.id, fileName: file.name, dataBase64: b64, ignoreIssues: ig });
          if (r && r.ok) {
            setResult(r); await actions.reload(); if (typeof onDone === 'function') onDone();
            actions.toast('已导入 ' + String(r.updated != null ? (Number(r.updated) + Number(r.created || 0)) : (r.imported || 0)) + ' 名学生的信息', false, 2200);
          } else if (r && r.needConfirm) {
            setPreview(r); setIssues(Array.isArray(r.issues) ? r.issues : issues); setErr('检测到需要确认的问题：请查看后选择「忽略问题，直接导入」或重新选择文件。');
          } else setErr((r && (r.reason || r.message)) || '导入失败，请稍后重试');
        } catch (e) { setErr('导入失败：' + String((e && e.message) || e)); }
        finally { setBusy(false); }
      }
      const cnt = (preview && preview.counts) || {};
      const rowsP = preview && Array.isArray(preview.rows) ? preview.rows : [];
      const colsP = preview && Array.isArray(preview.columns) ? preview.columns : [];
      const unmappedCols = preview && Array.isArray(preview.unmappedColumns) ? preview.unmappedColumns : [];
      const errN = issues.filter((x) => (x.level || x.severity) === 'error').length;
      const warnN = issues.length - errN;
      const previewCols = ['gender', 'idCard', 'birthDate', 'guardian', 'guardianPhone', 'relation'];
      const previewLabels = { gender: '性别', idCard: '身份证号码', birthDate: '出生日期', guardian: '监护人', guardianPhone: '联系方式', relation: '与学生关系' };
      const valOf = (r0, k) => { const f0 = (r0 && r0.fields) || {}; const v0 = f0[k] != null ? f0[k] : ((r0 && r0.values) || {})[k]; return String(v0 == null ? '' : v0); };
      const actionText = (a) => a === 'create' ? '新增学生' : (a === 'skip' ? '跳过' : '更新');
      const body = result ? h('div', null,
        h('div', { style: { padding: '14px 16px', borderRadius: '12px', background: '#EDF8F6', border: '1px solid #B9DEDF', color: '#0E5F66', fontSize: '13px', lineHeight: 1.8 } },
          h('b', { style: { fontSize: '15px' } }, '导入完成'),
          h('div', { style: { marginTop: '4px' } }, '已写入 ' + String(Number(result.updated || 0) + Number(result.created || 0)) + ' 名学生的信息' + (Number(result.created || 0) ? '（新增学生 ' + String(result.created) + ' 人）' : '') + (Number(result.skipped || 0) ? '；跳过 ' + String(result.skipped) + ' 行' : '') + '。'),
          result.ignored || issues.length ? h('div', { style: { marginTop: '4px', color: '#8A5A16' } }, '有 ' + String(issues.length || (result.issues || []).length) + ' 项问题按你的选择已忽略（问题字段未写入），请在名册中逐项核对修改。') : null),
        h('div', { className: 'wb-stu-dialogfoot' }, h('button', { type: 'button', className: 'wb-stu-btn primary', onClick: onClose }, '关闭并查看名册'))) : h('div', null,
        h('p', { className: 'wb-stu-dialoghint', style: { marginBottom: '10px' } }, '支持 .xlsx / .xlsm / .csv 表格（.xls 请先另存为 .xlsx）。系统会自动识别表头与标题行、匹配本班学生姓名，并校验身份证号码、出生日期、电话、账号等；有疑问会先列出，不会直接静默写入。'),
        !preview ? h('div', null,
          h('div', { style: { border: '1.5px dashed #8FC9C5', borderRadius: '12px', padding: '22px 16px', textAlign: 'center', background: '#F7FCFC', color: '#0E6F77' } },
            h('div', { style: { fontSize: '14px', fontWeight: 600 } }, '选择要导入的学生信息表格'),
            h('div', { style: { fontSize: '12px', color: '#6b8086', marginTop: '5px' } }, '建议先下载标准模板，按 26 列填写；已有自己格式的表格也可以直接上传，系统自动拾取对应列。'),
            h('div', { style: { marginTop: '12px', display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' } },
              h('button', { type: 'button', className: 'wb-stu-btn primary', disabled: busy, onClick: () => { if (inpRef.current) inpRef.current.click(); } }, busy ? '正在识别…' : '选择表格文件'),
              h('button', { type: 'button', className: 'wb-stu-btn', onClick: downloadTemplate }, '下载标准模板'))),
          h('input', { ref: inpRef, type: 'file', accept: '.xlsx,.xlsm,.csv', style: { display: 'none' }, onChange: (e) => { const f0 = e.target.files && e.target.files[0]; if (f0) pick(f0); e.target.value = ''; } }),
          h('div', { className: 'wb-stu-dialogfoot' }, h('button', { type: 'button', className: 'wb-stu-btn', onClick: onClose }, '取消'))) : h('div', null,
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', fontSize: '12px', color: '#4a5d62' } },
            h('b', { style: { color: '#0F5C65' } }, file ? file.name : ''),
            h('span', null, '识别到 ' + String(colsP.length) + ' 列' + (unmappedCols.length ? '；未识别列：' + unmappedCols.map((x) => x.source || x.header || x).join('、') : '')),
            h('span', { style: { marginLeft: 'auto' } }, '共 ' + String(cnt.total != null ? cnt.total : rowsP.length) + ' 行')),
          h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' } },
            h('span', { className: 'wb-sov-pill done' }, '可匹配 ' + String(cnt.mapped != null ? cnt.mapped : 0) + ' 人'),
            h('span', { className: 'wb-sov-pill none' }, '新增 ' + String(cnt.newStudents != null ? cnt.newStudents : (cnt.willCreate || 0)) + ' 人'),
            errN ? h('span', { className: 'wb-sov-pill todo' }, '错误 ' + String(errN) + ' 项') : null,
            warnN ? h('span', { className: 'wb-sov-pill todo' }, '提醒 ' + String(warnN) + ' 项') : null,
            (cnt.willSkip || 0) ? h('span', { className: 'wb-sov-pill none' }, '将跳过 ' + String(cnt.willSkip) + ' 行') : null),
          colsP.length ? h('div', { style: { fontSize: '11.5px', color: '#7f9095', marginTop: '6px', lineHeight: 1.6 } }, '已识别表头：' + colsP.map((x) => x.label || x.header || x.key).join(' · ')) : null,
          issues.length ? h('div', { style: { marginTop: '10px', border: '1px solid #F1D2A6', borderRadius: '10px', background: '#FFF9EF', padding: '10px 12px' } },
            h('div', { style: { fontSize: '12.5px', fontWeight: 700, color: '#8C4A12', marginBottom: '4px' } }, '识别结果有 ' + String(issues.length) + ' 项问题，建议先修改：' ),
            h('div', { style: { maxHeight: '150px', overflow: 'auto', fontSize: '12px', lineHeight: 1.75, color: '#6f4a20' } },
              issues.slice(0, 80).map((it, i) => h('div', { key: i }, '第 ' + String(it.row != null ? it.row : '?') + ' 行' + (it.name ? '「' + it.name + '」' : '') + '：' + String(it.message || it.code || '请核对') + '（' + ((it.level || it.severity) === 'error' ? '错误' : '提醒') + '）')),
              issues.length > 80 ? h('div', null, '……还有 ' + String(issues.length - 80) + ' 项，请下载模板对照修改或直接忽略导入后在名册中修改。') : null),
            h('div', { style: { fontSize: '11.5px', color: '#8A6A3F', marginTop: '6px' } }, '可点「重新选择文件」修改后再导入；也可点「忽略问题，直接导入」：有效字段会写入，问题字段会跳过并在导入后由你核对修改。')) : null,
          rowsP.length ? h('div', { style: { marginTop: '10px', border: '1px solid #E4EEF0', borderRadius: '10px', overflow: 'hidden' } },
            h('div', { style: { maxHeight: '180px', overflow: 'auto' } }, h('table', { className: 'wb-sov-table', style: { width: '100%', minWidth: '620px' } },
              h('thead', null, h('tr', { className: 'wb-sov-lrow' }, h('th', null, '行'), h('th', null, '学生姓名'), previewCols.map((k) => h('th', { key: k }, previewLabels[k])), h('th', null, '处理'))),
              h('tbody', null, rowsP.slice(0, 12).map((r0, i0) => h('tr', { key: i0 },
                h('td', null, String(r0.row != null ? r0.row : i0 + 2)),
                h('td', { style: { fontWeight: 600, color: '#0d5d66' } }, String(r0.name || r0.studentName || '')),
                previewCols.map((k) => h('td', { key: k }, valOf(r0, k) || '—')),
                h('td', null, actionText(r0.action))))))),
            rowsP.length > 12 ? h('div', { style: { padding: '5px 10px', fontSize: '11.5px', color: '#7f9095', background: '#FAFDFD' } }, '仅预览前 12 行，共 ' + String(rowsP.length) + ' 行') : null) : null,
          h('div', { className: 'wb-stu-dialogfoot', style: { justifyContent: 'space-between' } },
            h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
              h('button', { type: 'button', className: 'wb-stu-btn', onClick: downloadTemplate }, '下载标准模板'),
              h('button', { type: 'button', className: 'wb-stu-btn', disabled: busy, onClick: resetPick }, '重新选择文件')),
            h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
              h('button', { type: 'button', className: 'wb-stu-btn', disabled: busy, onClick: onClose }, '取消'),
              h('button', { type: 'button', className: 'wb-stu-btn ' + (issues.length ? '' : 'primary'), disabled: busy || !preview, onClick: commit }, busy ? '正在导入…' : (issues.length ? '忽略问题，直接导入' : '确认导入')))),
        err ? h('div', { className: 'wb-stu-dialogerr' }, err) : null));
      return h(Modal, { title: '导入学生信息 · ' + cls.name, onClose, width: result ? '480px' : '860px' }, body);
    }

    function StudentInfoView({ data, actions, classId }) {
      const all = data.classes || [];
      const prof = (data.profile || (data.settings && data.settings.profile)) || {};
      const myNames = Array.isArray(prof.classes) ? prof.classes.filter(Boolean) : [];
      const mine = myNames.length ? all.filter((x) => myNames.indexOf(x.name) >= 0) : all;
      const [cid, setCid] = useState(classId || (mine[0] || {}).id || (all[0] || {}).id || '');
      const cl = all.find((x) => x.id === cid) || mine[0] || all[0] || null;
      const apiReady = Number(data.studentApiVersion) >= STU_API_VERSION;
      const choices = mine.length ? (cl && !mine.some((x) => x.id === cl.id) ? [cl].concat(mine) : mine) : all;
      useEffect(() => { if (classId) setCid(classId); }, [classId]);
      if (!cl) return h('div', { className: 'wb-stu' },
        h('div', { className: 'wb-stu-head' }, h('div', null, h('h2', null, '学生信息'), h('p', null, '按班级管理学生档案：学籍、住宿、监护人和银行卡信息集中维护。'))),
        h('div', { className: 'wb-stu-empty' }, all.length ? '还没有选择任教班级：打开个人资料勾选已创建的班级，或直接创建新班级。' : '还没有班级。先创建班级并录入名单，再回来填写学生个人信息。'),
        h('div', { style: { textAlign: 'center', marginTop: '8px' } }, h('button', { type: 'button', className: 'wb-btn primary', onClick: () => actions.openProfile && actions.openProfile() }, '打开个人资料创建/选择班级')));
      /* 学生信息页直接使用 26 列学生名册（与总览同一套表格、编辑弹窗和导入功能），不再用左侧名单+右侧表单的旧版式。 */
      return h(StudentOverview, { key: cl.id, data, actions, cls: cl, apiReady, embedded: true, classChoices: choices, onClassChange: (id) => setCid(id) });
    }

    /* ================= 全局搜索 ================= */
    function SearchPanel({ data, actions, onClose }) {
      const [q, setQ] = useState('');
      const kw = q.trim();
      const clsHits = kw ? (data.classes || []).filter((c) => c.name.indexOf(kw) >= 0) : [];
      const stuHits = [];
      if (kw) {
        (data.classes || []).forEach((c) => {
          (c.students || []).forEach((s) => {
            const p = (data.studentProfiles || []).find((x) => x.classId === c.id && x.name === s) || {};
            const hay = [s, p.gender, p.birthDate, p.idCard, p.leftBehind, p.rollNo, p.familySituation, p.father, p.fatherPhone, p.fatherIdCard, p.mother, p.motherPhone, p.motherIdCard, p.guardian, p.guardianPhone].filter(Boolean).join(' ');
            if (hay.indexOf(kw) >= 0) stuHits.push({ name: s, classId: c.id, className: c.name, sub: c.name + (p.rollNo ? ' · 学籍号 ' + p.rollNo : '') + ' · 打开学生信息' });
          });
        });
      }
      const examHits = kw ? (data.exams || []).filter((e) => String(e.name).indexOf(kw) >= 0).slice(0, 12) : [];
      const go = (v) => { onClose(); actions.go(v); };
      const row = (label, sub, onPick) => h('div', {
        style: { padding: '10px 6px', borderBottom: '1px solid rgba(31,35,41,.06)', cursor: 'pointer', display: 'flex', gap: '10px', alignItems: 'center' },
        onClick: onPick,
      }, h('div', { style: { flex: '1 1 auto' } },
        h('div', { style: { fontSize: '13px', fontWeight: 600 } }, label),
        sub ? h('div', { style: { fontSize: '12px', color: '#8f959e' } }, sub) : null));

      return h(Modal, { title: '搜索', onClose },
        h('input', {
          autoFocus: true, value: q, placeholder: '搜班级、学生姓名/学籍号、考试名…',
          onChange: (e) => setQ(e.target.value),
        }),
        h('div', { style: { marginTop: '10px', maxHeight: '52vh', overflow: 'auto' } },
          !kw ? h('div', { className: 'wb-note', style: { padding: '10px' } }, '输入关键字，可用姓名、学籍号、手机号等查学生并打开「学生信息」')
            : h('div', null,
                clsHits.length ? h('div', null, h('div', { className: 'wb-note' }, '班级'), clsHits.map((c) => h('div', { key: c.id },
                  row(c.name, (c.students || []).length + ' 人', () => go({ name: 'class', classId: c.id }))))) : null,
                stuHits.length ? h('div', null, h('div', { className: 'wb-note', style: { marginTop: '8px' } }, '学生（' + stuHits.length + '）'),
                  stuHits.slice(0, 20).map((s, i) => h('div', { key: s.classId + s.name + i },
                    row(s.name, s.sub, () => go({ name: 'student', classId: s.classId, studentName: s.name }))))) : null,
                examHits.length ? h('div', null, h('div', { className: 'wb-note', style: { marginTop: '8px' } }, '考试'),
                  examHits.map((e) => h('div', { key: e.id },
                    row(e.name, (e.className || '') + ' · ' + (e.date || ''), () => go({ name: 'class', classId: e.classId }))))) : null,
                (!clsHits.length && !stuHits.length && !examHits.length) ? h('div', { className: 'wb-note', style: { padding: '10px' } }, '没找到匹配项') : null,
              )),
      );
    }

    /* 各功能页内的交付物列表（可按来源过滤） */
    
    /* 全局任务角标：任何页面都能看到后台还在跑的分析 */
    function RunningBadge({ data, actions, onOpen }) {
      const run = ((data && data.analyses) || []).filter((a) => a.status === 'running');
      const last = run.length ? run[run.length - 1] : null;
      const [prog, setProg] = useState(null);
      useEffect(() => {
        if (!last) return undefined;
        let alive = true;
        const tick = async () => {
          try {
            const r = await actions.getRaw('analysis/progress?dir=' + encodeURIComponent(last.dir));
            if (alive && r && r.ok) setProg(r);
          } catch (e) { /* 忽略 */ }
        };
        tick();
        const t = setInterval(tick, 3000);
        return () => { alive = false; clearInterval(t); };
      }, [last && last.dir]);
      if (!last) return null;
      const done = (prog && prog.steps ? prog.steps.filter((s) => s.status === 'done').length : 0);
      const total = (prog && prog.steps && prog.steps.length) || 4;
      const finished = prog && prog.hasReport && prog.hasXlsx;
      return h('div', {
        onClick: onOpen,
        title: '点这里回到分析进度',
        style: {
          position: 'fixed', right: '18px', bottom: '18px', zIndex: 60, cursor: 'pointer',
          background: finished ? '#12808A' : '#1F3B57', color: '#fff', borderRadius: '999px',
          padding: '8px 14px', fontSize: '12.5px', boxShadow: '0 6px 18px rgba(0,0,0,.22)',
        },
      }, (finished ? '分析已完成 ' : '成绩分析进行中 ') + done + '/' + total + (finished ? ' · 点这里查看' : '…'));
    }

    function CourseTablePanel(props) {
      const CT_DATA = props && props.data;
      const PALETTE = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#14B8A6', '#EC4899', '#22C55E', '#F97316', '#06B6D4'];
      const WD = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
      const pad = (n) => String(n).padStart(2, '0');
      const hm = (t) => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ''); return m ? (pad(m[1]) + ':' + m[2]) : t; };
      const toMin = (t) => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ''); return m ? (+m[1]) * 60 + (+m[2]) : NaN; };
      const fmt = (m) => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
      const dateStr = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
      const monday = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const w = (x.getDay() + 6) % 7; x.setDate(x.getDate() - w); return x; };
      const addDays = (d, n) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; };
      const [data, setData] = useState(undefined);
      const [draft, setDraft] = useState(null);
      const [edit, setEdit] = useState(false);
      const [week] = useState(() => monday(new Date()));
      const [msg, setMsg] = useState('');
      const [sel, setSel] = useState(null);        /* {w, p} 单格 */
      const [selBox, setSelBox] = useState(null);  /* {w0,w1,p0,p1} */
      const [clip, setClip] = useState(null);
      const [, setHist] = useState({ past: [], future: [] });
      const [palette, setPalette] = useState(PALETTE[0]);
      const [editing, setEditing] = useState(null);
      const [classColors, setClassColors] = useState({});
      const [pasteOpen, setPasteOpen] = useState(false);
      const [drag, setDrag] = useState(null);
      const [importRows, setImportRows] = useState(null);
      const [showRem, setShowRem] = useState(false);
      const [wizard, setWizard] = useState({ m: 4, a: 4, e: 0, dur: 45, gap: 10 });
      const [title, setTitle] = useState('我的课程表');
      const [termStart, setTermStart] = useState('');
      const draftRef = useRef(null); draftRef.current = draft;
      const remBaseRef = useRef('');
      const editingRef = useRef(null); editingRef.current = editing;

      useEffect(() => { (async () => {
        try {
          const remember = (window.localStorage.getItem('ct.sctKey') || '').trim();
          const r = await getJSON('course/data');
          let dd = r.data;
          if (dd && Array.isArray(dd.periods)) {
            let fx0 = 0;
            const fp0 = dd.periods.map((p) => { const st0 = toMin(p.start), en0 = toMin(p.end); if (st0 > en0 && en0 >= 0 && st0 - en0 <= 240) { fx0 += 1; return { ...p, start: p.end, end: p.start }; } return p; });
            if (fx0) { dd = { ...dd, periods: fp0 }; setMsg('已自动纠正 ' + fx0 + ' 处时间起止颠倒，请核对并点保存'); }
          }
          if (dd && dd.reminder && String(dd.reminder.sctKey || '').trim()) { try { window.localStorage.setItem('ct.sctKey', String(dd.reminder.sctKey).trim()); } catch (e) { /* 忽略 */ } }
          if (dd && !(dd.reminder && String(dd.reminder.sctKey || '').trim()) && remember) {
            dd = { ...dd, reminder: { ...(dd.reminder || {}), sctKey: remember } };
          }
          setData(dd);
          if (dd) { setDraft(dd); setTitle((dd.title) || '我的课程表'); setTermStart((dd.termStart) || ''); }
        } catch (e) { setData(null); setMsg('读取失败：' + String(e.message || e)); }
      })(); }, []);

      /* 编辑过程中的课表也实时广播给首页（不等点保存）；保存按钮仍负责落盘。 */
      useEffect(() => {
        if (!draft) return;
        try { window.dispatchEvent(new CustomEvent('wb-course-table-updated', { detail: { ...draft, title, termStart } })); } catch (e0) { /* 忽略 */ }
      }, [draft, title, termStart]);

      /* 提醒统一由后端 startReminderLoop 用持久去重发送；客户端不再另起一个 30 秒提醒循环，避免重复通知。 */

      const setD = (fn) => {
        const base = draftRef.current ? JSON.parse(JSON.stringify(draftRef.current)) : null;
        const next = typeof fn === 'function' ? fn(base) : fn;
        draftRef.current = next; /* 立即生效：同一轮事件里接着 save() 也能看到这处更正 */
        setDraft(next);
        return next;
      };
      const pushHist = () => setHist((hh) => ({ past: hh.past.concat([JSON.parse(JSON.stringify(draftRef.current))]).slice(-50), future: [] }));
      const undo = () => setHist((hh) => { if (!hh.past.length) return hh; const prev = hh.past[hh.past.length - 1]; setDraft(prev); return { past: hh.past.slice(0, -1), future: [JSON.parse(JSON.stringify(draftRef.current))].concat(hh.future) }; });
      const redo = () => setHist((hh) => { if (!hh.future.length) return hh; const nxt = hh.future[0]; setDraft(nxt); return { past: hh.past.concat([JSON.parse(JSON.stringify(draftRef.current))]), future: hh.future.slice(1) }; });

      const save = async () => {
        /* 用户改完表单/时间后直接点「保存」：先把格子里尚未按回车确认的编辑并入草稿，再落盘。 */
        if (editingRef.current) commitEdit(editingRef.current);
        let d = draftRef.current; if (!d) return false;
        /* 常见的是 OCR 起止颠倒（早读 08:00–07:50）。保存前自动交换 ≤4 小时的时间反转，改完继续保存，不再卡死。 */
        let fixedRev = 0;
        const fixedPeriods = (d.periods || []).map((p) => { const st = toMin(p.start), en = toMin(p.end); if (st > en && en >= 0 && st - en <= 240) { fixedRev += 1; return { ...p, start: p.end, end: p.start }; } return p; });
        if (fixedRev) { d = { ...d, periods: fixedPeriods }; setDraft(d); draftRef.current = d; }
        const ps = (d.periods || []).slice().sort((a, b) => toMin(a.start) - toMin(b.start));
        for (let i = 0; i < ps.length; i += 1) {
          const nm = ps[i].label || ('第 ' + (i + 1) + ' 节');
          if (!(toMin(ps[i].end) > toMin(ps[i].start))) { setMsg(nm + '的结束时间必须晚于开始时间，请检查开始/结束时间'); return false; }
          if (i > 0 && toMin(ps[i].start) < toMin(ps[i - 1].end)) { setMsg((ps[i - 1].label || ('第 ' + i + ' 节')) + '与' + nm + '时间重叠，请检查'); return false; }
        }
        try {
          await postJSON('course/save', { data: { ...d, title, termStart } });
          const savedNow = { ...d, title, termStart };
          setData(savedNow);
          try { window.dispatchEvent(new CustomEvent('wb-course-table-updated', { detail: savedNow })); } catch (e0) { /* 忽略 */ }
          try { if (props.actions && typeof props.actions.reload === 'function') await props.actions.reload(); } catch (e0) { /* 忽略 */ }
          const t = new Date();
          setMsg('已保存 ' + pad(t.getHours()) + ':' + pad(t.getMinutes()) + '，首页「今日课程」已同步' + (fixedRev ? '（已自动纠正 ' + fixedRev + ' 处时间起止颠倒）' : ''));
          return true;
        }
        catch (e) { setMsg('保存失败：' + String(e.message || e)); return false; }
      };

      useEffect(() => {
        const onKey = (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); return; }
          if (!edit) return;
          if (e.key === 'Escape') { setSel(null); setSelBox(null); return; }
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') { if (selBox) { const items = []; for (let w = selBox.w0; w <= selBox.w1; w += 1) for (let p = selBox.p0; p <= selBox.p1; p += 1) { const c = (draftRef.current.courses || []).find((x) => x.weekday === w && x.periodStartId === (draftRef.current.periods[p] || {}).id); if (c) items.push({ dw: w - selBox.w0, dp: p - selBox.p0, c: JSON.parse(JSON.stringify(c)) }); } setClip(items); setMsg('已复制 ' + items.length + ' 门课'); } return; }
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x') { if (selBox) { pushHist(); const keep = (draftRef.current.courses || []).filter((c) => !(c.weekday >= selBox.w0 && c.weekday <= selBox.w1 && (draftRef.current.periods.findIndex((p) => p.id === c.periodStartId) >= selBox.p0 && draftRef.current.periods.findIndex((p) => p.id === c.periodStartId) <= selBox.p1))); setD((d) => ({ ...d, courses: keep })); setMsg('已剪切'); } return; }
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') { if (clip && sel) { pasteAt(sel.w, sel.p); } return; }
          if (e.key === 'Delete' || e.key === 'Backspace') { if (selBox && !(e.target && /INPUT|TEXTAREA/.test(e.target.tagName))) { pushHist(); const keep = (draftRef.current.courses || []).filter((c) => !(c.weekday >= selBox.w0 && c.weekday <= selBox.w1 && (draftRef.current.periods.findIndex((p) => p.id === c.periodStartId) >= selBox.p0 && draftRef.current.periods.findIndex((p) => p.id === c.periodStartId) <= selBox.p1))); setD((d) => ({ ...d, courses: keep })); setMsg('已删除所选课程'); } return; }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [edit, sel, selBox, clip, save]);

      function pasteAt(w, p) {
        if (!clip || !clip.length) return;
        pushHist();
        setD((d) => {
          const periods = d.periods || []; const courses = (d.courses || []).slice();
          for (const it of clip) {
            const tw = w + it.dw; const tp = periods[p + it.dp]; if (!tw || tw > 7 || !tp) continue;
            const pi = periods.findIndex((x) => x.id === tp.id);
            for (let k = courses.length - 1; k >= 0; k -= 1) {
              const c = courses[k]; if (c.weekday === tw) { const sp = periods.findIndex((x) => x.id === c.periodStartId); const ep = periods.findIndex((x) => x.id === c.periodEndId); if (sp >= 0 && sp <= pi && pi <= (ep < 0 ? sp : ep)) courses.splice(k, 1); }
            }
            const nc = JSON.parse(JSON.stringify(it.c)); nc.id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); nc.weekday = tw; nc.periodStartId = tp.id; nc.periodEndId = tp.id; courses.push(nc);
          }
          return { ...d, courses };
        });
        setMsg('已粘贴');
      }

      async function handleImport(file) {
        /* 新用户还没有课表（data===null、draft===null）时，‘从文件导入’必须先给一个草稿壳，否则早退分支仍显示新建向导，识别结果/预检根本看不到，applyImport也会在 dd.periods 上崩。 */
        const ensureImportDraft = () => {
          if (draftRef.current) return;
          const nd = { version: 1, title: title || '我的课程表', termStart: termStart || '', weekdays: [1, 2, 3, 4, 5], periods: [], courses: [], reminder: { desktop: true, wechat: false, defaultMinutes: 10 } };
          draftRef.current = nd; setDraft(nd); setEdit(true);
        };
        const name = (file.name || '').toLowerCase();
        if (name.endsWith('.json')) { try { const j = JSON.parse(await file.text()); if (j && Array.isArray(j.periods)) { setDraft(j); setData(j); setMsg('已导入 JSON（请点保存）'); } else setMsg('这不是课表 JSON'); } catch (e) { setMsg('JSON 读不了：' + e.message); } return; }
        if (name.endsWith('.csv') || name.endsWith('.txt')) {
          const text = await file.text();
          const lines = text.split(/\r?\n/).map((l) => l.split(/[,\t]/).map((c) => c.trim())).filter((r) => r.some(Boolean));
          ensureImportDraft(); setImportRows(lines); setMsg('已读出 ' + lines.length + ' 行，请核对后生成课程表'); return;
        }
        if (/\.(xlsx|xlsm|xls|docx|png|jpg|jpeg|webp|bmp|pdf)$/.test(name)) {
          setMsg('正在识别 ' + file.name + ((/\.(png|jpe?g|webp|bmp)$/i.test(name)) ? ' …首次用图片识别时需准备 OCR 组件，请稍候（之后会复用）' : ' …'));
          ensureImportDraft();
          try {
            const buf = await file.arrayBuffer();
            const bytes = new Uint8Array(buf);
            let bin = '';
            for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
            const r = await postJSON('course/import', { name: file.name, data: btoa(bin) });
            if (r && r.rows && r.rows.length) { setImportRows(r.rows); setMsg('已识别出 ' + r.rows.length + ' 行' + (r.kind === 'ocr' ? '（图片/PDF OCR，请重点核对早读时间、上午/下午节数和周日列）' : '') + '，请在校对框修正后生成课表'); }
            else setMsg('没识别出内容：' + ((r && r.reason) || '文件里没有可用文字'));
          } catch (e) { setMsg('识别失败：' + String((e && e.message) || e)); }
          return;
        }
        setMsg('这种文件暂不支持，请用 xlsx/xls/csv/txt/图片/PDF/docx/json');
      }

      const normCls = (s) => String(s || '').normalize('NFKC').replace(/\s+/g, '').replace(/（/g, '(').replace(/）/g, ')').replace(/班$/, '');
      /* 从任意一段 OCR/文本中认出班级名：先匹配用户已建班级，再识别未建班级的「三年级1班/九(6)/初一(2)班」 */
      function canonCls(raw, text) {
        const nt = normCls(text);
        if (!nt) return '';
        for (const nm of ALLCLASSES) if (normCls(nm) === nt) return nm;
        const sorted = ALLCLASSES.slice().sort((a, b) => normCls(b).length - normCls(a).length);
        for (const nm of sorted) { const k0 = normCls(nm); if (k0 && nt.indexOf(k0) >= 0) return nm; }
        const rx = /(初[一二三]|高[一二三]|[一二三四五六七八九]|\d{1,2})年?级?[（(]?\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*[)）]?班?/;
        const m = rx.exec(nt);
        if (!m) return '';
        const tk = classToken(m[0]);
        if (!tk.no) return '';
        for (const nm of sorted) {
          const nt2 = classToken(nm);
          if (nt2.no !== tk.no) continue;
          if (tk.grade && nt2.grade && tk.grade !== nt2.grade) continue;
          return nm;
        }
        const gs = gradeShort(tk.grade);
        return (gs && tk.no) ? (gs + '(' + String(Number(tk.no)) + ')') : '';
      }
      function importHeader(rows) {
        let best = null;
        for (let i = 0; i < rows.length; i += 1) {
          const cols = [];
          const seen = {};
          for (let j = 0; j < rows[i].length; j += 1) {
            const s = String(rows[i][j] == null ? '' : rows[i][j]).normalize('NFKC').replace(/\s+/g, '').replace(/曰/g, '日');
            const m = /(?:周|星期|礼拜)\s*([一二三四五六日天1-7])/.exec(s);
            if (!m) continue;
            let w = '一二三四五六日天'.indexOf(m[1]);
            if (w < 0 && m[1] >= '1' && m[1] <= '7') w = Number(m[1]) - 1;
            if (w < 0) continue;
            const wd = (w % 7) + 1;
            if (seen[wd]) continue;
            seen[wd] = 1; cols.push({ j, w: wd });
          }
          if (cols.length >= 2 && (!best || cols.length > best.cols.length)) best = { index: i, cols };
        }
        return best;
      }
      /* 导入前的预检：只读地分析 textarea 当前内容，返回用户能一眼确认的“外观体检”。真正覆盖仍由 applyImport 做全部硬校验。 */
      function inspectImportRows(rows) {
        if (!Array.isArray(rows) || !rows.length) return { ok: false, error: '没有可导入的内容' };
        const hd = importHeader(rows);
        if (!hd || !hd.cols || !hd.cols.length) return { ok: false, error: '没有找到周一…周日这一行表头' };
        const days = Array.from(new Set(hd.cols.map((c) => c.w))).sort((a, b) => a - b);
        const bodyEntries = rows.slice(hd.index + 1).map((r, off) => ({ r, line: hd.index + 2 + off })).filter((x) => x.r && x.r.some((c) => String(c == null ? '' : c).trim()));
        const body = bodyEntries.map((x) => x.r);
        if (!body.length) return { ok: false, error: '找到表头了，但下面没有课程行' };
        const timeRx = /(\d{1,2})\s*[:：]\s*(\d{2})\s*[–—−~～一至到-]+\s*(\d{1,2})\s*[:：]\s*(\d{2})/;
        const readTime = (s) => {
          const tm = timeRx.exec(s);
          if (tm) { const h1 = Number(tm[1]), m1 = Number(tm[2]), h2 = Number(tm[3]), m2 = Number(tm[4]); if (h1 > 23 || h2 > 23 || m1 > 59 || m2 > 59) return [-1, -1]; return [h1 * 60 + m1, h2 * 60 + m2]; }
          const ts = String(s || '').match(/(?:[01]?\d|2[0-3])\s*[:：]\s*[0-5]\d/g) || [];
          if (ts.length >= 2) { const p0 = ts[0].split(/[:：]/).map(Number), p1 = ts[1].split(/[:：]/).map(Number); return [p0[0] * 60 + p0[1], p1[0] * 60 + p1[1]]; }
          return [-1, -1];
        };
        let regular = 0, morning = 0, afternoon = 0, evening = 0, early = 0, eve = 0, missing = 0;
        const missingRows = [];
        let firstRegularStart = Infinity, earlyStart = Infinity;
        for (const be of bodyEntries) {
          const r = be.r;
          const first = String(r[0] || '').normalize('NFKC').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
          let [st, en] = readTime(first);
          if (st >= 0 && en >= 0 && en < st && st - en <= 240) { const sw = st; st = en; en = sw; }
          if (!(st >= 0 && en > st)) { missing += 1; missingRows.push({ line: be.line, text: first.slice(0, 90) || '（空白节次，但这一行有课程）' }); }
          const isEarly = /早读|早自习|晨读/.test(first);
          const isEve = /晚自习|晚修|夜自修/.test(first);
          const otherSpecial = /午读|午练|午自习|大课间|课间操/.test(first);
          if (isEarly) { early += 1; if (st >= 0) earlyStart = Math.min(earlyStart, st); continue; }
          if (isEve) { eve += 1; continue; }
          if (otherSpecial) continue;
          regular += 1;
          if (st >= 0) firstRegularStart = Math.min(firstRegularStart, st);
          const sec = /上午/.test(first) ? 'm' : (/下午/.test(first) ? 'a' : (/晚上/.test(first) ? 'e' : (st >= 0 ? (st < 12 * 60 ? 'm' : (st < 18 * 60 ? 'a' : 'e')) : 'm')));
          if (sec === 'm') morning += 1; else if (sec === 'a') afternoon += 1; else evening += 1;
        }
        const badEarly = early > 0 && earlyStart < Infinity && firstRegularStart < Infinity && earlyStart >= firstRegularStart;
        const warnings = [];
        if (missing) warnings.push(missing + ' 行没有识别到完整时间');
        if (badEarly) warnings.push('早读时间不早于第一节，可能识别错了');
        if (days.indexOf(7) < 0) warnings.push('没有识别到周日列');
        const dayTxt = days.map((w) => '周' + '一二三四五六日'[w - 1]).join('、');
        let summary = '上课日：' + dayTxt + '（' + days.length + ' 天）；正课 ' + regular + ' 节（上午 ' + morning + '、下午 ' + afternoon + (evening ? '、晚上 ' + evening : '') + '）';
        summary += early ? '；早读 ' + early + ' 行' : '；未发现早读';
        summary += eve ? '；晚自习 ' + eve + ' 行（不计正课）' : '；未发现晚自习';
        return { ok: true, days, regular, morning, afternoon, evening, early, eve, missing, missingRows, badEarly, warnings, summary, blocked: missing > 0 || badEarly };
      }
      function addImportDay(w) {
        if (!importRows) return;
        const hd = importHeader(importRows); if (!hd) { setMsg('先把表头行补成“节次 周一 周二…”再添加星期列'); return; }
        if (hd.cols.some((c) => c.w === w)) return;
        const rows = importRows.map((r) => (Array.isArray(r) ? r.slice() : [String(r == null ? '' : r)]));
        const pos = Math.max.apply(null, hd.cols.map((c) => c.j)) + 1;
        for (const r of rows) { while (r.length < pos) r.push(''); r.splice(pos, 0, ''); }
        rows[hd.index][pos] = '周' + '一二三四五六日'[w - 1];
        setImportRows(rows);
        setMsg('已在表头补上“周' + '一二三四五六日'[w - 1] + '”列，请在新列填课程后确认。');
      }
      function applyImport(skipBad) {
        const rows = importRows || []; if (rows.length < 2) { setImportRows(null); return; }
        const hd = importHeader(rows);
        if (!hd || !hd.cols.length) { setMsg('没有找到“周一、周二…”这一行表头。请确认表头行任意一整行写着一周各天，例如：节次时间,周一,周二,周三,周四,周五（可在识别结果文本框里直接改）'); return; }
        const cols = hd.cols;
        const bodyRows = rows.slice(hd.index + 1).filter((r) => r.some((c) => String(c == null ? '' : c).trim()));
        if (!bodyRows.length) { setMsg('找到表头了，但下面没有课程行；请检查识别结果'); return; }
        let importCount = 0;
        bodyRows.forEach((r0) => cols.forEach((col) => { if (String(r0[col.j] == null ? '' : r0[col.j]).trim()) importCount += 1; }));
        const timeRx = /(\d{1,2})\s*[:：]\s*(\d{2})\s*[–—−~～一至到-]+\s*(\d{1,2})\s*[:：]\s*(\d{2})/;
        /* OCR/手输常见：早读 08:00-07:50（起止颠倒）、8:00--8:40（多横线）、两个时间之间没有横线。统一整理成分钟数。 */
        const readRange = (s) => {
          const tm = timeRx.exec(s);
          if (tm) { const h1 = Number(tm[1]), m1 = Number(tm[2]), h2 = Number(tm[3]), m2 = Number(tm[4]); if (h1 > 23 || h2 > 23 || m1 > 59 || m2 > 59) return [-1, -1]; return [h1 * 60 + m1, h2 * 60 + m2]; }
          const ts = String(s || '').match(/(?:[01]?\d|2[0-3])\s*[:：]\s*[0-5]\d/g) || [];
          if (ts.length >= 2) { const p0 = ts[0].split(/[:：]/).map(Number); const p1 = ts[1].split(/[:：]/).map(Number); return [p0[0] * 60 + p0[1], p1[0] * 60 + p1[1]]; }
          return [-1, -1];
        };
        const canonicalSpecial = (s) => {
          const t = String(s || '');
          if (/早读|早自习|晨读/.test(t)) return '早读';
          if (/午读|午练|午自习/.test(t)) return '午读';
          if (/晚自习|晚修|夜自修/.test(t)) return '晚自习';
          if (/大课间|课间操/.test(t)) return '大课间';
          return '';
        };
        const parsed = bodyRows.map((r0, orig) => {
          const first = String(r0[0] || '').normalize('NFKC').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
          let [startMin, endMin] = readRange(first);
          let swapped = false;
          /* 起止时间颠倒且相差不超过 4 小时（学校课表常见 OCR 把 07:50-08:00 读成 08:00-07:50）→ 自动交换并提示。 */
          if (startMin >= 0 && endMin >= 0 && endMin < startMin && startMin - endMin <= 240) { const sw = startMin; startMin = endMin; endMin = sw; swapped = true; }
          let label = ''; let section = '';
          const sm = /早读|早自习|晨读|午读|午练|午自习|晚自习|晚修|夜自修|大课间|课间操/.exec(first);
          if (sm) label = canonicalSpecial(sm[0]);
          if (!label) { const nm = /(?:第)?\s*([0-9一二三四五六七八九十]{1,3})\s*节/.exec(first); if (nm) { const nv = wbNumToken(nm[1]); if (nv) label = '第' + nv + '节'; } }
          if (/上午/.test(first)) section = 'morning'; else if (/下午/.test(first)) section = 'afternoon'; else if (/晚上|夜自修|晚自习|晚修/.test(first)) section = 'evening';
          return { r0, orig, startMin, endMin, label, section, swapped };
        });
        parsed.sort((a, b) => ((a.startMin < 0 ? 1e9 : a.startMin) - (b.startMin < 0 ? 1e9 : b.startMin)) || (a.orig - b.orig));
        /* 同一开始时间的重复行（OCR 有时在底部重复上一行）只保留最先出现的；早读通常 07:10 而不是 08:00，不会受影响。 */
        const seenStarts = {};
        const cleaned = parsed.filter((it) => { if (it.startMin < 0) return true; const k = String(it.startMin); if (seenStarts[k]) return false; seenStarts[k] = 1; return true; });
        if (cleaned.length && !cleaned[0].label && cleaned[0].startMin >= 0) {
          const firstNumberedStart = cleaned.reduce((m, it) => (it.startMin > cleaned[0].startMin + 15 && it.label ? Math.min(m, it.startMin) : m), 1e9);
          if (firstNumberedStart < 1e9) cleaned[0].label = '早读';
        }
        let regularNo = 0;
        cleaned.forEach((it) => {
          const sp = canonicalSpecial(it.label);
          if (sp && it.label !== sp) it.label = sp;
          if (sp) return;
          regularNo += 1; it.label = '第' + regularNo + '节';
        });
        const days = Array.from(new Set(cols.map((c) => c.w))).sort((a, b) => a - b);
        /* 时间/早读校验：识别不到就停下来让用户在校对框补，不再悄悄用旧时间/默认 08:00 顶上。 */
        const badTime = cleaned.filter((it) => !(it.startMin >= 0 && it.endMin >= 0 && it.endMin > it.startMin));
        if (badTime.length && !skipBad) {
          const badList = badTime.map((it) => {
            const txt = String(it.r0[0] || '').replace(/\s+/g, ' ').trim().slice(0, 34);
            return '第' + (hd.index + 2 + it.orig) + '行' + (txt ? '「' + txt + '」' : '');
          });
          setMsg('有 ' + badTime.length + ' 行没有识别到完整时间：' + badList.slice(0, 3).join('、') + '。可以直接改文本框，也可以点“跳过有问题的行，导入其余”。');
          return;
        }
        const skippedBad = skipBad ? badTime : [];
        const useRows = cleaned.filter((it) => skippedBad.indexOf(it) < 0);
        if (!useRows.length) { setMsg('问题行跳过之后，没有剩下可导入的完整时段。请至少补好一行时间。'); return; }
        /* 跳过没有时间的问题行后，连续编号，避免课表里出现跳号。 */
        let useRegularNo = 0;
        useRows.forEach((it) => { const sp = canonicalSpecial(it.label); if (sp) { it.label = sp; return; } useRegularNo += 1; it.label = '第' + useRegularNo + '节'; });
        importCount = 0; useRows.forEach((r0) => cols.forEach((col) => { if (String(r0[col.j] == null ? '' : r0[col.j]).trim()) importCount += 1; }));
        const earlyRow = useRows.find((it) => canonicalSpecial(it.label) === '早读');
        const firstRegular = useRows.find((it) => !canonicalSpecial(it.label));
        if (earlyRow && firstRegular && earlyRow.startMin >= firstRegular.startMin && !skipBad) {
          setMsg('早读时间 ' + pad(Math.floor(earlyRow.startMin / 60)) + ':' + pad(earlyRow.startMin % 60) + ' 不早于第一节，可能识别错了。请在「识别结果确认」里核对早读时间，或点“跳过提醒并导入”。');
          return;
        }
        pushHist();
        const nd = setD((dd) => {
          const oldPeriods = dd.periods || [];
          const periods = useRows.map((it, i) => {
            const old = oldPeriods[i] || {};
            const st = it.startMin >= 0 ? (pad(Math.floor(it.startMin / 60)) + ':' + pad(it.startMin % 60)) : (old.start || '08:00');
            const en = it.endMin >= 0 ? (pad(Math.floor(it.endMin / 60)) + ':' + pad(it.endMin % 60)) : (old.end || '08:45');
            const sec = it.section || (it.startMin < 0 ? (old.section || (i < 4 ? 'morning' : 'afternoon')) : (it.startMin < 12 * 60 ? 'morning' : (it.startMin < 18 * 60 ? 'afternoon' : 'evening')));
            return { id: old.id || ('p' + Date.now().toString(36) + i), index: i + 1, label: it.label, section: sec, start: st, end: en };
          });
          const courses = [];
          const colorFor = (nm) => classColor(nm);
          useRows.forEach((it, i) => {
            const r0 = it.r0; const p0 = periods[i]; if (!p0) return;
            cols.forEach((col) => {
              const v = String(r0[col.j] == null ? '' : r0[col.j]).trim(); if (!v) return;
              const flat = v.normalize('NFKC').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
              const cls = canonCls('', flat);
              let subj = '';
              if (cls) subj = flat.replace(/(?:初[一二三]|高[一二三]|[一二三四五六七八九]|\d{1,2})\s*年?\s*级?\s*[（(]?\s*(?:\d{1,2}|[一二三四五六七八九十]{1,3})\s*[)）]?\s*班?/g, '').replace(/[（）()]/g, '').replace(/\s+/g, ' ').trim();
              if (cls && subj) { const kn = normCls(cls); if (normCls(subj) === kn) subj = ''; }
              const nm = cls || flat;
              courses.push({ id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), weekday: col.w, periodStartId: p0.id, periodEndId: p0.id, className: nm, subject: subj || (cls ? USER_SUBJ : ''), color: colorFor(nm), note: '', remindMinutes: 10, remind: true });
            });
          });
          return { ...dd, weekdays: days, periods, courses };
        });
        const revFixed = useRows.filter((it) => it.swapped).length;
        const ndp = (nd && nd.periods) || [];
        const regs = ndp.filter((p) => !canonicalSpecial(p.label));
        const mornN = regs.filter((p) => p.section === 'morning').length;
        const aftN = regs.filter((p) => p.section === 'afternoon').length;
        const earlyN = ndp.filter((p) => canonicalSpecial(p.label) === '早读').length;
        const eveN = ndp.filter((p) => canonicalSpecial(p.label) === '晚自习').length;
        const dayNames = days.map((w) => '周' + '一二三四五六日'[w - 1]).join('、');
        let sum = '；上课日：' + dayNames + '（' + days.length + ' 天）';
        sum += '；正课 ' + regs.length + ' 节（上午 ' + mornN + '、下午 ' + aftN + (mornN + aftN < regs.length ? '、晚上 ' + (regs.length - mornN - aftN) : '') + '）';
        sum += earlyN ? '，早读 ' + earlyN + ' 行' : '，未发现早读';
        sum += eveN ? '，晚自习 ' + eveN + ' 行（不计正课）' : '，未发现晚自习';
        if (days.indexOf(7) < 0) sum += '；没有识别到周日列';
        const skippedNote = skippedBad.length ? '；已跳过 ' + skippedBad.length + ' 行没有完整时间的内容（' + skippedBad.map((it) => String(it.r0[0] || '').replace(/\s+/g, ' ').trim().slice(0, 24)).join('、') + '）' : '';
        setImportRows(null); setMsg('已识别 ' + cols.length + ' 天、' + useRows.length + ' 行，生成 ' + importCount + ' 门课' + skippedNote + (revFixed ? '；已自动纠正 ' + revFixed + ' 处起止颠倒的时间（如 早读 07:50–08:00）' : '') + sum + '。请确认下方课表后点保存（可 Ctrl+Z 撤销）');
      }

      function startWizard() {
        const { m, a, e, dur, gap } = wizard;
        const D = Math.max(20, Math.min(90, Number(dur) || 45));
        const G = Math.max(0, Math.min(60, Number(gap) || 10));
        const periods = []; let idx = 1; let no = 0;
        let t = toMin(wizard.startM || '08:00'); if (!Number.isFinite(t)) t = 8 * 60;
        if (wizard.early) {
          const es = toMin(wizard.earlyStart || '07:50'); const ee = toMin(wizard.earlyEnd || '08:00');
          if (!(es >= 0 && ee > es)) { setMsg('早读的结束时间必须晚于开始时间'); return; }
          if (ee > t) { setMsg('早读的结束时间不能晚于上午第1节开始时间'); return; }
          periods.push({ id: 'p' + idx, index: idx, section: 'morning', label: '早读', start: fmt(es), end: fmt(ee) }); idx += 1;
        }
        for (let i = 0; i < m; i += 1) { no += 1; periods.push({ id: 'p' + idx, index: idx, section: 'morning', label: '第' + no + '节', start: fmt(t), end: fmt(t + D) }); t += D + G; idx += 1; }
        t = toMin(wizard.startA || '13:30'); if (!Number.isFinite(t)) t = 13 * 60 + 30;
        for (let i = 0; i < a; i += 1) { no += 1; periods.push({ id: 'p' + idx, index: idx, section: 'afternoon', label: '第' + no + '节', start: fmt(t), end: fmt(t + D) }); t += D + G; idx += 1; }
        t = toMin(wizard.startE || '18:30'); if (!Number.isFinite(t)) t = 18 * 60 + 30;
        for (let i = 0; i < e; i += 1) { no += 1; periods.push({ id: 'p' + idx, index: idx, section: 'evening', label: '第' + no + '节', start: fmt(t), end: fmt(t + D) }); t += D + G; idx += 1; }
        const nd = { version: 1, title: title || '我的课程表', termStart: termStart || '', weekdays: [1, 2, 3, 4, 5], periods, courses: [], reminder: { desktop: true, wechat: false, defaultMinutes: 10 } };
        setDraft(nd); setEdit(true); setMsg('');
      }

      /* 草稿 vs 已保存数据：标题/学期开始/周几/节次/课程/提醒任一改动都算未保存，离开前确认。 */
      const timetableDirty = (() => {
        try {
          if (!draft) return false;
          if (!data) return true; /* 第一次生成/导入的草稿还没落过盘，也是未保存修改 */
          const sig = (o, tt, ts) => JSON.stringify([o.periods || [], o.courses || [], o.weekdays || [], o.reminder || null, tt || '', ts || '']);
          return sig(draft, title, termStart) !== sig(data, data.title || '我的课程表', data.termStart || '');
        } catch (e) { return false; }
      })();
      useEffect(() => { WB_TIMETABLE_DIRTY = !!timetableDirty; return () => { WB_TIMETABLE_DIRTY = false; }; }, [timetableDirty]);
      useEffect(() => {
        if (!timetableDirty) return undefined;
        const onBeforeUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => window.removeEventListener('beforeunload', onBeforeUnload);
      }, [timetableDirty]);
      if (data === undefined) return h('div', { style: { padding: 20 } }, '正在读取课程表…');

      if (data === null && !draft) {
        const inp = { width: 64, height: 32, padding: '0 8px', borderRadius: 8, border: '1px solid #d9dde3', background: '#fff', color: '#1f2329', fontSize: 13, textAlign: 'center' };
        const lab = { fontSize: 12.5, color: '#6b7280', marginBottom: 4 };
        const num = (key, label, min, max) => h('div', { key: key, style: { display: 'flex', flexDirection: 'column' } },
          h('div', { style: lab }, label),
          h('input', { type: 'number', min: min, max: max, value: wizard[key], style: inp, onChange: (e) => setWizard((w) => ({ ...w, [key]: Math.max(min, Math.min(max, Number(e.target.value) || 0)) })) }));
        const wDefault = { startM: '08:00', startA: '13:30', startE: '18:30', earlyStart: '07:50', earlyEnd: '08:00' };
        const tinput = (key, label) => h('div', { key: key, style: { display: 'flex', flexDirection: 'column' } },
          h('div', { style: lab }, label),
          h('input', { type: 'time', step: 60, value: wizard[key] || wDefault[key] || '', style: { ...inp, width: 96 }, onChange: (e) => setWizard((w) => ({ ...w, [key]: e.target.value || wDefault[key] })) }));
        const hint = { fontSize: 12, color: '#7b8a90', lineHeight: 1.6 };
        return h('div', { style: { padding: '28px 32px', maxWidth: 680 } },
          h('div', { style: { fontSize: 20, fontWeight: 700, marginBottom: 6 } }, '新建课程表'),
          h('div', { style: { fontSize: 13, color: '#6b7280', marginBottom: 18, lineHeight: 1.7 } }, '先设置每天几节课、每节课多长，以及上午 / 下午 / 晚上的开始时间。有早读请勾选并单独填起止时间（不计入上午节数）。之后可以在编辑界面里修改时间、增删行列、填班级。'),
          h('div', { style: { display: 'flex', gap: 14, flexWrap: 'wrap', marginBottom: 14 } },
            num('m', '上午节数', 1, 8), num('a', '下午节数', 1, 8), num('e', '晚上节数', 0, 8),
            num('dur', '每节分钟', 20, 90), num('gap', '课间分钟', 0, 60)),
          h('div', { style: { display: 'flex', gap: 14, flexWrap: 'wrap', marginBottom: 14 } },
            tinput('startM', '上午第1节开始'), tinput('startA', '下午第1节开始'), tinput('startE', '晚上第1节开始')),
          h('div', { style: { display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 18 } },
            h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5, color: '#374151', whiteSpace: 'nowrap' } },
              h('input', { type: 'checkbox', checked: !!wizard.early, onChange: (e) => setWizard((w) => ({ ...w, early: e.target.checked })) }), '有早读'),
            wizard.early ? tinput('earlyStart', '早读开始') : null,
            wizard.early ? tinput('earlyEnd', '早读结束') : null,
            h('span', { style: hint }, '有早读请勾选并单独填起止时间；早读不要算进「上午节数」。')),
          h('div', { style: { display: 'flex', gap: 14, marginBottom: 20, flexWrap: 'wrap' } },
            h('div', { style: { display: 'flex', flexDirection: 'column' } }, h('div', { style: lab }, '标题'),
              h('input', { value: title, style: { ...inp, width: 200, textAlign: 'left' }, onChange: (e) => setTitle(e.target.value) })),
            h('div', { style: { display: 'flex', flexDirection: 'column' } }, h('div', { style: lab }, '学期开始日期（选填，用于显示周次）'),
              h('input', { type: 'date', value: termStart, style: { ...inp, width: 170 }, onChange: (e) => setTermStart(e.target.value) }))),
          h('div', { style: { display: 'flex', gap: 10, alignItems: 'center' } },
            h('button', { type: 'button', onClick: startWizard, style: { padding: '9px 22px', background: '#12808A', color: '#fff', border: 0, borderRadius: 8, cursor: 'pointer', fontSize: 14, fontWeight: 600 } }, '生成课表'),
            h('label', { style: { padding: '8px 16px', border: '1px solid #d9dde3', borderRadius: 8, cursor: 'pointer', fontSize: 13, background: '#fff' } }, '从文件导入', h('input', { type: 'file', style: { display: 'none' }, onChange: (e) => { if (e.target.files[0]) handleImport(e.target.files[0]); } }))),
          msg ? h('div', { style: { marginTop: 12, color: '#b4232c', fontSize: 13 } }, msg) : null);
      }

      const d = draft || data;
      const wds = (d.weekdays || [1, 2, 3, 4, 5]);
      const periods = d.periods || [];
      const courses = d.courses || [];
      const dateOf = (w) => addDays(week, w - 1);
      const weekly = (w) => { if (!d.termStart) return ''; const s = monday(new Date(d.termStart + 'T00:00:00')); const wk = Math.floor((week - s) / 604800000) + 1; return '第' + wk + '周'; };
            const selPaint = (w, pIdx) => { const s = selBox || (sel ? { w0: sel.w, w1: sel.w, p0: sel.p, p1: sel.p } : null); return s && w >= s.w0 && w <= s.w1 && pIdx >= s.p0 && pIdx <= s.p1; };

      function cellMouseDown(e, w, pIdx) {
        if (!edit) return;
        if (e.button === 2) return;
        setSel({ w, p: pIdx }); setSelBox({ w0: w, w1: w, p0: pIdx, p1: pIdx }); setDrag({ w0: w, w1: w, p0: pIdx, p1: pIdx });
      }
      function cellMouseEnter(w, pIdx) { if (drag && edit) { const b = { w0: Math.min(drag.w0, w), w1: Math.max(drag.w0, w), p0: Math.min(drag.p0, pIdx), p1: Math.max(drag.p0, pIdx) }; setDrag(b); setSelBox(b); } }
      function cellMouseUp() { setDrag(null); }

      
      const ALLCLASSES = ((CT_DATA && CT_DATA.classes) || []).map((x) => x.name).filter(Boolean);
      const ALLCLS = (function () {
        try {
          const all = ((CT_DATA && CT_DATA.classes) || []).map((x) => x.name).filter(Boolean);
          const pf = (CT_DATA && (CT_DATA.profile || (CT_DATA.settings && CT_DATA.settings.profile))) || {};
          const mine = Array.isArray(pf.classes) ? pf.classes.filter(Boolean) : [];
          if (mine.length) {
            const hit = all.filter((n) => mine.indexOf(n) >= 0);
            if (hit.length) return hit;
            return mine;
          }
          return all;
        } catch (e) { return []; }
      })();
      const USER_SUBJ = (function () {
        try {
          const pf = (CT_DATA && (CT_DATA.profile || (CT_DATA.settings && CT_DATA.settings.profile))) || {};
          return String(pf.subject || '').trim();
        } catch (e) { return ''; }
      })();
      function classColor(name) {
        const i = ALLCLS.indexOf(name);
        if (i >= 0) return PALETTE[i % PALETTE.length];
        let hsh = 0; for (const ch of String(name || '')) hsh = (hsh * 31 + ch.charCodeAt(0)) % 997;
        return PALETTE[hsh % PALETTE.length];
      }
      function applyColor(color) {
        setPalette(color);
        const box = selBox || (sel ? { w0: sel.w, w1: sel.w, p0: sel.p, p1: sel.p } : null);
        if (!box) { setMsg('先点选一门课的格子，再点颜色'); return; }
        const classes = {};
        for (const cc of (draftRef.current.courses || [])) {
          const pi = (draftRef.current.periods || []).findIndex((q) => q.id === cc.periodStartId);
          if (cc.weekday >= box.w0 && cc.weekday <= box.w1 && pi >= box.p0 && pi <= box.p1 && cc.className) classes[cc.className] = true;
        }
        const names = Object.keys(classes);
        if (!names.length) { setMsg('选中的格子里没有课程，点一门课的格子再选颜色'); return; }
        pushHist();
        setD((dd) => ({ ...dd, courses: (dd.courses || []).map((cc) => (names.indexOf(cc.className) >= 0 ? { ...cc, color } : cc)) }));
        setClassColors((m) => { const nm = { ...m }; names.forEach((n2) => { nm[n2] = color; }); return nm; });
        setMsg('已把 ' + names.join('、') + ' 的颜色统一改为 ' + color);
      }
      function startEdit(w, pIdx) {
        if (!edit) return;
        const p = periods[pIdx]; if (!p) return;
        const cc = courses.find((x) => x.weekday === w && x.periodStartId === p.id);
        const defCls = cc ? (cc.className || '') : (ALLCLS.length === 1 ? ALLCLS[0] : '');
        setEditing({ w, pIdx, cls: defCls, subj: cc ? (cc.subject || USER_SUBJ) : USER_SUBJ });
      }
      function commitEdit(override) {
        const e = override || editingRef.current || editing;
        setEditing(null); editingRef.current = null; if (!e) return draftRef.current;
        pushHist();
        return setD((dd) => {
          const p = dd.periods[e.pIdx]; if (!p) return dd;
          const old = (dd.courses || []).find((x) => x.weekday === e.w && x.periodStartId === p.id);
          const cs = (dd.courses || []).filter((x) => !(x.weekday === e.w && x.periodStartId === p.id));
          const nm = String(e.cls || '').trim();
          if (nm) cs.push({ id: (old && old.id) || ('c' + Date.now().toString(36)), weekday: e.w, periodStartId: p.id, periodEndId: p.id, className: nm, subject: (String(e.subj || '').trim() || USER_SUBJ), color: (old && old.color) || classColors[nm] || (ALLCLS.length ? classColor(nm) : palette), note: '', remindMinutes: 10, remind: true });
          return { ...dd, courses: cs };
        });
      }
      /* 左侧节次一列：时间顺序排列并按新顺序重排 index；自动名「第N节」随顺序重编号，自定义的早读/晚自习等不动。 */
      function tidyPeriods(ps) {
        const sorted = ps.slice().sort((a, b) => ((toMin(a.start) || 0) - (toMin(b.start) || 0)));
        let no = 0;
        return sorted.map((p, i) => {
          const label = String(p.label || '').trim();
          let nextLabel = label;
          if (!label || /^第\s*(?:\d{1,2}|[一二三四五六七八九十]{1,3})\s*节$/.test(label)) { no += 1; nextLabel = '第' + no + '节'; }
          return { ...p, index: i + 1, label: nextLabel };
        });
      }
      function setPeriodLabel(idx, val) {
        const p = periods[idx]; if (!p) return;
        const label = String(val || '').trim().slice(0, 20) || ('第' + (idx + 1) + '节');
        if (label === String(p.label || '').trim()) return;
        pushHist();
        setD((dd) => { const ps = (dd.periods || []).map((x, i) => i === idx ? { ...x, label } : x); return { ...dd, periods: ps }; });
      }
      function addPeriod() {
        pushHist();
        setD((dd) => { const ps = (dd.periods || []).slice(); const last = ps[ps.length - 1]; const st = last ? toMin(last.end) + 10 : 8 * 60; const id = 'p' + (Date.now().toString(36)); ps.push({ id, index: ps.length + 1, label: '第' + (ps.length + 1) + '节', section: last ? last.section : 'morning', start: fmt(st), end: fmt(st + 45) }); return { ...dd, periods: ps }; });
      }
      function delPeriod(idx) {
        const p = periods[idx]; if (!p) return;
        const used = courses.filter((c) => c.periodStartId === p.id).length;
        if (used && !window.confirm('这一节有 ' + used + ' 门课，删除会一起删掉，确定？')) return;
        pushHist();
        setD((dd) => ({ ...dd, periods: tidyPeriods(dd.periods.filter((x) => x.id !== p.id)), courses: dd.courses.filter((x) => x.periodStartId !== p.id && x.periodEndId !== p.id) }));
      }
      function addDay(n) { pushHist(); setD((dd) => ({ ...dd, weekdays: Array.from(new Set((dd.weekdays || [1, 2, 3, 4, 5]).concat([n]))).sort((a, b) => a - b) })); }
      function delDay(n) {
        const used = courses.filter((c) => c.weekday === n).length;
        if (used && !window.confirm('周' + '一二三四五六日'[n - 1] + ' 有 ' + used + ' 门课，删除会一起删掉，确定？')) return;
        pushHist(); setD((dd) => ({ ...dd, weekdays: (dd.weekdays || []).filter((x) => x !== n), courses: (dd.courses || []).filter((c) => c.weekday !== n) }));
      }
      function setPeriodTime(idx, which, val) {
        const v = hm(val); if (!/^\d{2}:\d{2}$/.test(v)) return;
        pushHist(); setD((dd) => { const ps = dd.periods.slice(); const p = { ...ps[idx], [which]: v }; if (which === 'end' && ps[idx + 1]) { const ns = toMin(p.end) + 10; ps[idx + 1] = { ...ps[idx + 1], start: fmt(ns) }; } if (which === 'start' && ps[idx - 1]) { const pe = toMin(p.start) - 10; ps[idx - 1] = { ...ps[idx - 1], end: fmt(pe) }; } ps[idx] = p; return { ...dd, periods: tidyPeriods(ps) }; });
      }
            function clearAll() { if (!window.confirm('清空当前课表？此操作会删除所有课程和节次设置。')) return; pushHist(); setD((dd) => ({ ...dd, periods: [], courses: [] })); }
      function cancelReminder() {
        let base = {}; try { base = JSON.parse(remBaseRef.current || '{}'); } catch (e) { base = {}; }
        setD((dd) => ({ ...dd, reminder: base }));
        try { window.localStorage.setItem('ct.sctKey', String(base.sctKey || '')); } catch (e) { /* 忽略 */ }
        setShowRem(false); setMsg('已取消提醒设置修改');
      }
      async function confirmReminder() {
        const ok = await save();
        if (ok) setShowRem(false);
      }
      async function testNotify() {
        setMsg('正在发送系统闹钟测试…');
        try {
          const r = await postJSON('reminder/alarm-test', {});
          setMsg(r && r.ok ? '已发送系统闹钟测试：请听提示音并查看桌面通知' : ('测试失败：' + ((r && (r.err || r.reason)) || '未知错误')));
        } catch (e) { setMsg('测试失败：' + String((e && e.message) || e)); }
      }

      /* 紧凑版：整张课表尽量在一屏内看全 */
      const cellBase = { border: '1px solid #1f2937', borderRadius: 7, padding: '6px 6px', textAlign: 'center', verticalAlign: 'middle', minHeight: 60, lineHeight: 1.28, cursor: edit ? 'cell' : 'default', position: 'relative', transition: 'transform .08s ease, box-shadow .08s ease' };
      const thBase = { border: '1px solid #1f2937', borderRadius: 6, padding: '7px 6px', background: '#1F3B57', color: '#fff', fontWeight: 600, whiteSpace: 'nowrap', fontSize: 12.5, letterSpacing: 0.3 };

      const btnS = { padding: '5px 11px', borderRadius: 8, border: '1px solid #d9dde3', background: '#fff', cursor: 'pointer', fontSize: 13, color: '#1f2329' };
      const btnP = { padding: '5px 14px', borderRadius: 8, border: 0, background: '#12808A', color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 600 };
      const importPreview = importRows ? inspectImportRows(importRows) : null;
      const missingImportDays = importPreview && importPreview.ok ? [1, 2, 3, 4, 5, 6, 7].filter((w) => importPreview.days.indexOf(w) < 0) : [];
      return h('div', { onMouseUp: cellMouseUp, style: { padding: '12px 16px 8px', color: 'var(--dsw-alias-text-primary, #1f2329)' } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
          h('h2', { style: { margin: 0, fontSize: 18, fontWeight: 700 } }, d.title || '课程表'),
          h('span', { style: { color: '#8f959e', fontSize: 12 } }, weekly()),
          timetableDirty ? h('span', { style: { fontSize: 12, color: '#9a6700', background: '#FEF3C7', border: '1px solid #FDE68A', borderRadius: 999, padding: '2px 8px' } }, '有未保存的修改') : null,
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginLeft: 8 } },
            ALLCLS.map((nm) => h('span', { key: nm, style: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: '#4a5058' } },
              h('i', { style: { display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: classColors[nm] || (courses.find((z) => z.className === nm) || {}).color || classColor(nm) } }), nm))),
          h('div', { style: { flex: 1 } }),
          h('button', { type: 'button', onClick: () => { if (!edit) setEdit(true); save(); }, style: btnP }, '保存'),
          h('button', { type: 'button', onClick: () => { setEdit(!edit); setMsg(edit ? '' : '编辑模式：双击格子填班级/科目，改完直接点「保存」会自动确认当前格子；拖动可多选，Ctrl+C/V 复制粘贴，Ctrl+S 保存'); }, style: edit ? btnS : btnP }, edit ? '退出编辑' : '编辑'),
          h('button', { type: 'button', onClick: () => { if (showRem) { setShowRem(false); return; } try { remBaseRef.current = JSON.stringify((draftRef.current && draftRef.current.reminder) || {}); } catch (e) { remBaseRef.current = '{}'; } setShowRem(true); }, style: btnS }, '提醒设置'),
          h('label', { style: { ...btnS, display: 'inline-block' } }, '导入', h('input', { type: 'file', accept: '.xlsx,.xls,.csv,.txt,.docx,.png,.jpg,.jpeg,.webp,.pdf,.json', style: { display: 'none' }, onChange: (e) => { if (e.target.files[0]) handleImport(e.target.files[0]); e.target.value = ''; } })),
          h('button', { type: 'button', onClick: () => setPasteOpen(true), style: btnS, title: '粘贴截图识别课表' }, '粘贴图片'),
        ),
        edit ? h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8, fontSize: 12.5 } },
          h('span', { style: { color: '#6b7280' } }, '点某班的格 → 点颜色（该班全部统一变色）：'),
          PALETTE.map((pc) => h('button', { key: pc, title: pc, type: 'button', onClick: () => applyColor(pc), style: { width: 22, height: 22, borderRadius: 6, background: pc, border: palette === pc ? '2px solid #111' : '1px solid #d9dde3', cursor: 'pointer' } })),
          h('input', { type: 'color', value: palette, onChange: (e) => applyColor(e.target.value), title: '自定义颜色', style: { width: 30, height: 26, padding: 0, border: '1px solid #d9dde3', borderRadius: 6, background: 'transparent', cursor: 'pointer' } }),
          h('span', { style: { color: '#8f959e' } }, '同一班级自动同色；改一次，该班所有格子立即一起变。')) : null,
        msg ? h('div', { style: { marginBottom: 6, fontSize: 12.5, color: '#12808A' } }, msg) : null,
        showRem ? h('div', { style: { background: 'linear-gradient(135deg,#EFF9F8 0%,#FFFFFF 68%)', border: '1px solid #BFE3DF', borderRadius: 14, padding: '14px 16px', marginBottom: 12, fontSize: 13, color: '#23454B', boxShadow: '0 5px 16px rgba(15,111,120,.06)' } },
          h('div', { style: { fontWeight: 800, fontSize: 14.5, color: '#0F5C65', marginBottom: 8 } }, '⏰ 提醒设置'),
          h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 } }, '桌面弹窗 ', h('input', { type: 'checkbox', checked: !!(d.reminder && d.reminder.desktop), style: { accentColor: '#0F7A80', width: 16, height: 16 }, onChange: (e) => setD((dd) => ({ ...dd, reminder: { ...(dd.reminder || {}), desktop: e.target.checked } })) })),
          h('label', { style: { marginLeft: 14, display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 } }, '提前分钟 ', h('input', { type: 'number', min: 1, max: 120, value: (d.reminder && d.reminder.defaultMinutes) || 10, style: { width: 64, padding: '4px 6px', border: '1px solid #B8D9DC', borderRadius: 7, background: '#fff', color: '#214047' }, onChange: (e) => setD((dd) => ({ ...dd, reminder: { ...(dd.reminder || {}), defaultMinutes: Number(e.target.value) || 10 } })) })),
          h('button', { type: 'button', onClick: testNotify, style: { ...btnS, marginLeft: 12, color: '#0F6F78', borderColor: '#BFE3DF', background: '#fff' } }, '发送测试通知'),
          h('div', { style: { marginTop: 12 } },
            h('div', { style: { fontSize: 12.5, color: '#4a6268', marginBottom: 5 } }, 'Server酱 SendKey（可选；到 sct.ftqq.com/sendkey 扫码登录复制，SCT 开头，只保存在本机课表数据里）'),
            h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
              h('input', { value: (d.reminder && d.reminder.sctKey) || '', placeholder: 'SCT…（留空则不发微信）', onChange: (e) => { const v = e.target.value.trim(); try { window.localStorage.setItem('ct.sctKey', v); } catch (er) { /* 忽略 */ } setD((dd) => ({ ...dd, reminder: { ...(dd.reminder || {}), sctKey: v } })); }, style: { width: 260, padding: '5px 8px', fontSize: 12.5, border: '1px solid #B8D9DC', borderRadius: 8, background: '#fff', color: '#214047' } }),
              h('button', { type: 'button', style: { ...btnS, color: '#0F6F78', borderColor: '#BFE3DF', background: '#fff' }, onClick: async () => {
                const key = ((d.reminder && d.reminder.sctKey) || window.localStorage.getItem('ct.sctKey') || '').trim();
                if (!key) { setMsg('先在右边填 SendKey'); return; }
                setMsg('正在发送测试推送…');
                try { const r = await postJSON('course/push', { key, title: '课程表·测试推送', desp: '这是一条测试消息，收到说明 Server酱 配置成功。' }); setMsg(r && r.ok ? '测试推送已发送（看微信）' : ('发送失败：' + ((r && r.out) || ''))); }
                catch (e) { setMsg('发送失败：' + String((e && e.message) || e)); }
              } }, '发送微信测试'))),
          h('div', { style: { marginTop: 9, color: '#5f7c81', fontSize: 12, lineHeight: 1.7 } }, '说明：桌面通知由本机后台提醒服务发送（DSH 打开时生效，窗口最小化也可以）；DSH 完全关闭时不会即时提醒，重新打开后当天到点的备忘会补发一次。'),
          h('div', { style: { marginTop: 6, color: '#5f7c81', fontSize: 12, lineHeight: 1.7 } }, '微信推送：以上 Server酱 SendKey 是可用的（由 Server酱 转发到微信，需要先到 sct.ftqq.com 申请）；没填 SendKey 就只发桌面通知。'),
          h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end', alignItems: 'center', marginTop: 12, paddingTop: 10, borderTop: '1px dashed #CDE6E5' } },
            h('button', { type: 'button', onClick: cancelReminder, style: btnS }, '取消'),
            h('button', { type: 'button', onClick: confirmReminder, style: btnP }, '确认')),
          edit ? h('div', { style: { marginTop: 8 } }, h('button', { onClick: clearAll }, '清空课表')) : null) : null,
        importRows ? h('div', { style: { border: '1px solid #e5e7eb', borderRadius: 10, padding: 12, marginBottom: 10 } },
          h('div', { style: { fontWeight: 600, marginBottom: 6 } }, '识别结果确认（可回到文本编辑后再导入）'),
          h('textarea', { value: importRows.map((r) => r.join('\t')).join('\n'), onChange: (e) => setImportRows(e.target.value.split(/\r?\n/).map((l) => l.split(/\t|,|;|，/).map((x) => x.trim()))), rows: 8, style: { width: '100%', fontSize: 12.5, lineHeight: 1.6, fontFamily: 'inherit', padding: 8, borderRadius: 8, border: '1px solid #d9dde3', boxSizing: 'border-box' } }),
          importPreview ? (importPreview.ok ? h('div', { style: { marginTop: 8, padding: '8px 10px', borderRadius: 8, background: importPreview.blocked ? '#FFFBEB' : '#F0F8F8', border: '1px solid ' + (importPreview.blocked ? '#FDE68A' : '#B9DEDF'), fontSize: 12.5, lineHeight: 1.75, color: '#334155' } },
            h('div', { style: { fontWeight: 600, color: importPreview.blocked ? '#92400E' : '#0F5C65' } }, '识别预检'),
            h('div', { style: { marginTop: 3 } }, importPreview.summary),
            importPreview.warnings.length ? h('div', { style: { marginTop: 4, color: importPreview.blocked ? '#92400E' : '#9a6700' } }, '识别提醒：' + importPreview.warnings.join('；')) : null,
            importPreview.missingRows && importPreview.missingRows.length ? h('div', { style: { marginTop: 4, color: '#92400E', lineHeight: 1.65 } },
              importPreview.missingRows.slice(0, 5).map((x) => h('div', { key: x.line }, '第 ' + x.line + ' 行：' + x.text + '（缺完整起止时间）')),
              importPreview.missingRows.length > 5 ? '……还有 ' + (importPreview.missingRows.length - 5) + ' 行' : null) : null,
            importPreview.blocked ? h('div', { style: { marginTop: 4, color: '#92400E' } }, '这些只是识别提醒，不是卡死。可以回文本框改；不想改就点下面「跳过问题行，导入其余」，系统不会替这些行瞎填时间。') : null,
            missingImportDays.length ? h('div', { style: { marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 } },
              h('span', { style: { color: '#6b7280' } }, '缺星期列可补：'),
              missingImportDays.map((w) => h('button', { key: w, type: 'button', onClick: () => addImportDay(w), style: { padding: '4px 8px', border: '1px solid #d9dde3', borderRadius: 7, background: '#fff', color: '#1f2329', cursor: 'pointer', fontSize: 12 } }, '＋周' + '一二三四五六日'[w - 1]))) : null
          ) : h('div', { style: { marginTop: 8, color: '#b4232c', fontSize: 12.5 } }, importPreview.error || '预检未通过')) : null,
          h('div', { style: { fontSize: 12, color: '#6b7280', marginTop: 4 } }, '推荐格式：表头写全有课的星期（含周日，不能漏）；第一列每行写「早读 07:10-07:40」「第1节 08:00-08:40」「晚自习 17:50-21:00」。每行一节，用 Tab 或逗号分隔，可直接改。系统会先统计上课日、上午/下午各几节、早读和晚自习；早读、晚自习不计入正课。'),
          h('div', { style: { marginTop: 8, display: 'flex', gap: 8 } },
            h('button', { disabled: !importPreview || !importPreview.ok, onClick: () => applyImport(!!(importPreview && importPreview.blocked)) }, (importPreview && importPreview.blocked) ? (importPreview.missing > 0 ? ('跳过 ' + importPreview.missing + ' 个问题行，导入其余') : '确认提醒并导入') : '确认无误，覆盖当前课表'),
            h('button', { onClick: () => setImportRows(null) }, '取消'))) : null,
        h('div', { style: { overflowX: 'auto', background: '#f1f5f9', borderRadius: 12, padding: 6, border: '1px solid #1f2937', boxShadow: '0 4px 18px rgba(15,23,42,.06)' } },
          h('table', { style: { width: '100%', borderCollapse: 'separate', borderSpacing: '3px 3px', fontSize: 13, tableLayout: 'fixed' } },
            h('thead', null, h('tr', null,
              h('th', { style: { ...thBase, width: 94 } }, '节次 / 时间'),
              wds.map((w) => h('th', { key: w, style: thBase }, WD[w - 1] + ' ' + dateStr(dateOf(w)).slice(5)))),
              edit ? h('th', { style: { ...thBase, width: 36 } }, '+') : null),
            h('tbody', null,
              periods.map((p, pIdx) => h('tr', { key: p.id },
                h('td', { style: { border: '1px solid #1f2937', borderRadius: 7, padding: '5px 3px', textAlign: 'center', background: '#fff', whiteSpace: 'nowrap', lineHeight: 1.28 } },
                  h('div', { style: { fontSize: 11, color: '#6b7280' } }, (p.section === 'morning' ? '上午' : p.section === 'afternoon' ? '下午' : '晚上')),
                  edit ? h('input', {
                    key: p.id + '|' + (p.label || ''), defaultValue: p.label || ('第' + (pIdx + 1) + '节'), title: '节次名称可自定义，例如：第2节、晚自习', 'aria-label': '节次名称', maxLength: 20, placeholder: '第' + (pIdx + 1) + '节',
                    onBlur: (e) => setPeriodLabel(pIdx, e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') e.currentTarget.value = p.label || ('第' + (pIdx + 1) + '节'); },
                    style: { width: '82px', maxWidth: '100%', boxSizing: 'border-box', fontWeight: 600, fontSize: 12.5, textAlign: 'center', border: '1px solid #cbd5e1', borderRadius: 4, padding: '1px 2px', background: '#fff', color: '#1f2329' },
                  }) : h('div', { style: { fontWeight: 600, fontSize: 13 } }, p.label || ('第' + (pIdx + 1) + '节')),
                  edit ? h('div', { style: { display: 'flex', gap: 2, justifyContent: 'center' } },
                    h('input', { defaultValue: p.start, size: 5, style: { width: 44, fontSize: 11, textAlign: 'center' }, onBlur: (e) => setPeriodTime(pIdx, 'start', e.target.value) }),
                    h('span', null, '–'),
                    h('input', { defaultValue: p.end, size: 5, style: { width: 44, fontSize: 11, textAlign: 'center' }, onBlur: (e) => setPeriodTime(pIdx, 'end', e.target.value) }))
                    : h('div', { style: { fontSize: 11.5 } }, p.start + '–' + p.end),
                  edit ? h('button', { title: '删除这一节', onClick: () => delPeriod(pIdx), style: { fontSize: 10, marginTop: 2, color: '#b4232c', border: '1px solid #f0d5d5', borderRadius: 4, cursor: 'pointer', background: '#fff' } }, ' − 行 ') : null),
                wds.map((w) => {
                  const c = courses.find((x) => x.weekday === w && x.periodStartId === p.id);
                  const painted = edit && selPaint(w, pIdx);
                  const bg = c ? (c.color || '#EEF2FF') : (painted ? 'rgba(18,128,138,.14)' : '#ffffff');
                  const dark = c && /^#([0-9a-f]{2})/.test(c.color || '') && parseInt((c.color || '#ffffff').slice(1, 3), 16) * 0.299 + parseInt((c.color || '#ffffff').slice(3, 5), 16) * 0.587 + parseInt((c.color || '#ffffff').slice(5, 7), 16) * 0.114 < 140;
                  const cellStyle = { ...cellBase, background: bg, color: c && c.color ? (dark ? '#fff' : '#111') : undefined };
                  const isEdit = editing && editing.w === w && editing.pIdx === pIdx;
                  return h('td', { key: w, style: cellStyle, onMouseDown: (e) => cellMouseDown(e, w, pIdx), onMouseEnter: () => cellMouseEnter(w, pIdx), onDoubleClick: (e) => { e.stopPropagation(); startEdit(w, pIdx); }, onContextMenu: (e) => { if (!edit) return; e.preventDefault(); setSel({ w, p: pIdx }); setSelBox({ w0: w, w1: w, p0: pIdx, p1: pIdx }); setEditing(null); } },
                    isEdit ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 }, onBlur: (ev) => { if (ev.currentTarget.contains(ev.relatedTarget)) return; commitEdit(editingRef.current); } },
                      (ALLCLS.length > 1
                        ? h('select', { autoFocus: true, value: editing.cls, onChange: (e) => setEditing((ed) => ({ ...ed, cls: e.target.value })), onKeyDown: (e) => { if (e.key === 'Enter') commitEdit(); else if (e.key === 'Escape') setEditing(null); }, style: { width: '100%', fontSize: 12, padding: '2px 4px', boxSizing: 'border-box' } },
                            h('option', { value: '' }, '选择班级…'),
                            ALLCLS.map((nm) => h('option', { key: nm, value: nm }, nm)),
                            (editing.cls && ALLCLS.indexOf(editing.cls) < 0) ? h('option', { value: editing.cls }, editing.cls) : null)
                        : h('input', { autoFocus: true, value: editing.cls, placeholder: ALLCLS[0] || '班级', onChange: (e) => setEditing((ed) => ({ ...ed, cls: e.target.value })), onKeyDown: (e) => { if (e.key === 'Enter') commitEdit(); else if (e.key === 'Escape') setEditing(null); }, style: { width: '100%', fontSize: 12, padding: '2px 4px', textAlign: 'center', boxSizing: 'border-box' } })),
                      h('input', { value: editing.subj, placeholder: '科目(可空)', onChange: (e) => setEditing((ed) => ({ ...ed, subj: e.target.value })), onKeyDown: (e) => { if (e.key === 'Enter') commitEdit(); else if (e.key === 'Escape') setEditing(null); }, style: { width: '100%', fontSize: 11, padding: '2px 4px', textAlign: 'center', boxSizing: 'border-box' } }))
                    : (c ? h('div', null,
                        h('div', { style: { fontWeight: 700, fontSize: 13.5 } }, c.className || ''),
                        c.subject ? h('div', { style: { fontSize: 11.5 } }, c.subject) : null,
                        c.note ? h('div', { style: { fontSize: 10.5, opacity: .8 } }, c.note) : null)
                      : (edit ? h('div', { style: { fontSize: 10, color: '#cbd5e1' } }, '＋') : null)));
                }),
                edit ? h('td', { style: { border: '1px solid #e5e7eb', textAlign: 'center' } }, null) : null)),
              edit ? h('tr', null,
                h('td', { style: { border: '1px solid #e5e7eb', padding: 4, textAlign: 'center' } },
                  h('button', { onClick: addPeriod, style: { fontSize: 11 } }, '＋ 增加一节')),
                wds.map((w) => h('td', { key: 'u' + w, style: { border: '1px solid #e5e7eb', textAlign: 'center', padding: 2 } },
                  h('button', { title: '删除这一列', onClick: () => delDay(w), style: { fontSize: 10, border: '1px solid #e5e7eb', borderRadius: 4, cursor: 'pointer' } }, '删除列'))),
                h('td', { style: { border: '1px solid #e5e7eb', textAlign: 'center', padding: 2 } },
                  (wds.length < 7 ? h('button', { title: '增加星期', onClick: () => { const nxt = [1, 2, 3, 4, 5, 6, 7].find((x) => wds.indexOf(x) < 0); if (nxt) addDay(nxt); }, style: { fontSize: 10 } }, '＋列') : null))) : null)),
        pasteOpen ? h('div', { className: 'wb-modal-bg', onClick: () => setPasteOpen(false), style: { position: 'fixed', inset: 0, zIndex: 60 } },
          h('div', { className: 'wb-modal', onClick: (e) => e.stopPropagation(), style: { padding: 18 } },
            h('h3', { style: { margin: '0 0 8px', fontSize: 16 } }, '粘贴课表图片'),
            h('div', { tabIndex: 0, autoFocus: true,
              onPaste: (e) => {
                const items = (e.clipboardData && e.clipboardData.items) || [];
                for (let i = 0; i < items.length; i += 1) {
                  if (items[i].type && items[i].type.indexOf('image') === 0) {
                    const f = items[i].getAsFile();
                    if (f) { e.preventDefault(); setPasteOpen(false); handleImport(f); return; }
                  }
                }
              },
              onDrop: (e) => { e.preventDefault(); const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) { setPasteOpen(false); handleImport(f); } },
              onDragOver: (e) => e.preventDefault(),
              style: { border: '2px dashed #cbd5e1', borderRadius: 10, padding: '28px 16px', textAlign: 'center', color: '#6b7280', cursor: 'text', outline: 'none', fontSize: 13 },
            }, h('div', { style: { fontSize: 28, lineHeight: 1, marginBottom: 8, color: '#12808A' } }, '⌘'), h('div', null, '点一下这里，然后按 Ctrl+V 粘贴课表截图'), h('div', { style: { fontSize: 12, marginTop: 6 } }, '也可以把图片文件拖到这里')),
            h('div', { style: { marginTop: 10, display: 'flex', justifyContent: 'flex-end', gap: 8 } },
              h('button', { type: 'button', onClick: () => setPasteOpen(false), style: { padding: '6px 14px', borderRadius: 8, border: '1px solid #d9dde3', background: '#fff', cursor: 'pointer' } }, '取消'),
              h('label', { style: { padding: '6px 14px', borderRadius: 8, border: '1px solid #d9dde3', background: '#fff', cursor: 'pointer' } }, '选择文件', h('input', { type: 'file', accept: 'image/*', style: { display: 'none' }, onChange: (e) => { if (e.target.files[0]) { setPasteOpen(false); handleImport(e.target.files[0]); } } }))),
          )) : null));
    }

    /* ================= 班级成绩分析 ================= */
    /* 成绩分析运行状态持久化：切换视图、最小化、页面重载后都能恢复结果 */
    const WBA = { last: null, subs: new Set(), epoch: 0 };
    try {
      if (typeof window !== 'undefined' && window.localStorage) WBA.last = JSON.parse(window.localStorage.getItem('wb.analysis.last') || 'null');
    } catch (e) { WBA.last = null; }
    function wbaSave(patch) {
      WBA.last = Object.assign({}, WBA.last || {}, { epoch: WBA.epoch }, patch || {});
      try { if (typeof window !== 'undefined' && window.localStorage) window.localStorage.setItem('wb.analysis.last', JSON.stringify(WBA.last)); } catch (e) { /* 忽略 */ }
      try { WBA.subs.forEach((fn) => { try { fn(WBA.last); } catch (e) {} }); } catch (e) { /* 忽略 */ }
    }
    function ScoreAnalysisView({ data, actions, onBack, classId }) {
      const [files, setFiles] = useState([]);
      const [msg, setMsg] = useState('');
      const [busy, setBusy] = useState(false);
      const [t0, setT0] = useState(0);
      const [now, setNow] = useState(Date.now());
      const [steps, setSteps] = useState([]);
      const [result, setResult] = useState(null);
      const [rebuilding, setRebuilding] = useState(false);
      const [sheetAsk, setSheetAsk] = useState(false);
      const [sheetFetched, setSheetFetched] = useState(false);
      const [sheetMsg, setSheetMsg] = useState('');
      const [matStep, setMatStep] = useState(0);      /* 0 无 / 1 原卷 / 2 答案 */
      const [matStage, setMatStage] = useState('ask'); /* ask | upload */
      const [matList, setMatList] = useState([]);
      const [extras, setExtras] = useState([]);
      const [qtPwd, setQtPwd] = useState('');
      const [qtLogged, setQtLogged] = useState(null);
      const [qtAsk, setQtAsk] = useState(false);
      const [qtBusy, setQtBusy] = useState(false);
      const [upBusy, setUpBusy] = useState(false);
      const [examAsk, setExamAsk] = useState(false);
      const [qExams, setQExams] = useState([]);
      const [selExam, setSelExam] = useState(null);
      const [classAsk, setClassAsk] = useState(false);
      const [classPick, setClassPick] = useState('');
      const [qtClsId, setQtClsId] = useState('');
      const [qtAcc, setQtAcc] = useState((((data.settings || {}).qitian || {}).account) || '');
      const subjectInit0 = String(((((data.settings || {}).qitian || {}).teachingSubject || (data.settings || {}).analysisSubject || ((data.settings || {}).profile || {}).subject) || '数学')).trim() || '数学';
      const [subjectPick, setSubjectPick] = useState(subjectInit0);
      const [qtMsg, setQtMsg] = useState('');
      const prof0 = (data.profile || (data.settings && data.settings.profile)) || {};
      const myNames0 = Array.isArray(prof0.classes) ? prof0.classes.filter(Boolean) : [];
      const mine = myNames0.length ? (data.classes || []).filter((x) => myNames0.indexOf(x.name) >= 0) : (data.classes || []);
      const cls = mine.find((x) => x.id === qtClsId) || (data.classes || []).find((x) => x.id === classId) || (data.classes || [])[0] || null;
      const recentExam = (data.exams || []).filter((e) => cls && e.classId === cls.id).slice().sort((x, y) => String(y.date).localeCompare(String(x.date)))[0] || null;
      const hasReport = files.some((x) => !x.kind || x.kind === 'report');
      /* 多学科：首选本次七天账号所选考试的已发布学科，再保留教师资料学科和常见学科兜底。 */
      const subjectChoices = (function () {
        const out = [];
        const push = (s0) => { const v = String(s0 == null ? '' : s0).trim(); if (v && out.indexOf(v) < 0) out.push(v); };
        for (const s0 of (selExam && Array.isArray(selExam.subjects) ? selExam.subjects : [])) push(s0);
        push(prof0.subject);
        for (const s0 of ['语文', '数学', '英语', '物理', '化学', '生物', '政治', '历史', '地理', '道德与法治', '科学', '信息技术', '体育', '音乐', '美术']) push(s0);
        return out;
      })();
      /* 工作台清空/重置后 analysisEpoch 会变：旧的本地缓存（结果/进度/消息）一律作废，避免“新用户”看到旧记录 */
      WBA.epoch = Number(((data && data.settings) || {}).analysisEpoch || 0);
      /* 挂载时恢复上次分析界面状态；若上次分析仍在后台跑，轮询最新结果 */
      useEffect(() => {
        let last = WBA.last;
        if (last && Number(last.epoch || 0) !== WBA.epoch) {
          last = null; WBA.last = null;
          try { if (typeof window !== 'undefined' && window.localStorage) window.localStorage.removeItem('wb.analysis.last'); } catch (e0) { /* 忽略 */ }
        }
        if (last) {
          if (Array.isArray(last.steps)) setSteps(last.steps);
          if (last.result) setResult(last.result);
          if (last.msg) setMsg(last.msg);
          if (last.t0) setT0(last.t0);
          if (last.busy) setBusy(true);
        }
        let stop = false;
        (async () => {
          if (last && last.busy) {
            const startedAt = Number(last.startedAt || Date.now());
            let miss = 0;
            for (let i = 0; i < 400 && !stop; i += 1) {
              await new Promise((res2) => setTimeout(res2, 4000));
              if (stop) break;
              try {
                const r0 = await actions.getRaw('analysis/latest?classId=&subject=' + encodeURIComponent(subjectPick));
                if (r0 && r0.ok && r0.running) { if (!stop && Array.isArray(r0.steps) && r0.steps.length) setSteps(r0.steps); miss = 0; continue; }
                if (r0 && r0.ok && r0.found && r0.analysis) {
                  const recT = Date.parse(r0.analysis.date || r0.analysis.createdAt || 0) || 0;
                  if (recT && recT < startedAt - 60000) { miss += 1; if (miss >= 4) { if (!stop) { setBusy(false); setMsg('上次分析没有产生新结果（可能被中断），请重新点「开始分析」'); wbaSave({ busy: false, startedAt: 0 }); } break; } continue; }
                  const res0 = wbRecRes(r0.analysis);
                  const okAll = res0.ok;
                  if (!stop) {
                    setSteps(res0.steps); setResult(res0); setBusy(false);
                    const pFail0 = res0.steps.find((x) => x.key === 'practice' && x.status === 'fail') || null;
                    const m0 = okAll ? '分析完成（后台任务已结束，已恢复结果）' : ('报告已生成，但补弱练习未生成：' + (pFail0 ? pFail0.detail : ''));
                    setMsg(m0);
                    wbaSave({ classId: res0.analysis.classId || last.classId || '', busy: false, startedAt: 0, steps: res0.steps, result: res0, msg: m0 });
                  }
                  break;
                }
                if (r0 && r0.error && r0.error.reason && (Date.now() - Number(r0.error.at || 0) < 20 * 60 * 1000)) {
                  if (!stop) { setBusy(false); setSteps(r0.error.steps || []); setMsg('分析失败：' + r0.error.reason); wbaSave({ busy: false, startedAt: 0, steps: r0.error.steps || [], result: null, msg: '分析失败：' + r0.error.reason }); }
                  break;
                }
                miss += 1;
                if (miss >= 6) {
                  if (!stop) { setBusy(false); setMsg('上次分析没有产生结果（可能被中断），请重新点「开始分析」'); wbaSave({ busy: false, startedAt: 0 }); }
                  break;
                }
                if (Date.now() - startedAt > 30 * 60 * 1000) {
                  if (!stop) { setBusy(false); setMsg('上次分析已超时，可能中断，请重新开始'); wbaSave({ busy: false, startedAt: 0 }); }
                  break;
                }
              } catch (e2) { /* 继续等 */ }
            }
            return;
          }
          /* 没有本地进度时（或本地缓存的结果已过期，如后台补完了上次失败的分析）：从服务端取最近一次分析恢复 */
          try {
            const r0 = await actions.getRaw('analysis/latest?classId=&subject=' + encodeURIComponent(subjectPick));
            if (!stop && r0 && r0.ok && !r0.running && r0.found && r0.analysis) {
              const res0 = wbRecRes(r0.analysis);
              const lastRes = WBA.last && WBA.last.result;
              const sig = (x) => (x && x.ok ? '1' : '0') + '|' + ((x && x.analysis && x.analysis.answerCount) || 0) + '|' + ((x && x.steps) || []).map((s0) => s0.key + ':' + s0.status).join(',');
              const same = !!(lastRes && lastRes.analysis && res0.analysis && lastRes.analysis.id === res0.analysis.id && sig(lastRes) === sig(res0));
              if (!same) {
                const pFail = res0.steps.find((x) => x.key === 'practice' && x.status === 'fail') || null;
                setSteps(res0.steps); setResult(res0);
                const dt0 = String(r0.analysis.date || r0.analysis.createdAt || '').replace('T', ' ').slice(0, 16);
                const m0 = (res0.ok ? '已恢复该班最近一次分析的成果' : (pFail ? '已恢复该班最近一次分析（补弱练习未生成：' + pFail.detail + '）' : '最近一次分析未完成：' + (res0.reason || ''))) + '　' + dt0;
                setMsg(m0);
                wbaSave({ busy: false, startedAt: 0, steps: res0.steps, result: res0, msg: m0 });
              }
            }
          } catch (e3) { /* 忽略 */ }
        })();
        return () => { stop = true; };
      }, []);

      useEffect(() => {
        let alive = true;
        (async () => {
          try {
            const st = await actions.getRaw('qitian/status');
            const ok = !!(st && st.ok && st.loggedIn);
            if (!alive) return;
            setQtLogged(ok);
            if (ok && st && st.teachingSubject) setSubjectPick((cur) => (cur === '数学' || !cur) ? st.teachingSubject : cur);
            if (alive) {
              if (ok) {
                openExamPick();
                /* 若上次答题卡下载还在后台进行（例如刷新/切页面回来），接着显示进度并恢复结果 */
                try {
                  const st2 = await actions.getRaw('analysis/qitian-sheets/status');
                  if (alive && st2 && st2.ok && st2.running) trackSheets();
                } catch (e0) { /* 忽略 */ }
              } else setQtAsk(true);
            }
          } catch (e) { setQtLogged(false); setQtAsk(true); }
        })();
        return () => { alive = false; };
      }, []);

      /* 用户开始新一轮分析（登录成功 / 选考试 / 选班级 / 跳过）时，清掉上一次分析进度与结果 */
      function clearOldRun() {
        setSteps([]); setResult(null); setMsg(''); setT0(0); setNow(Date.now()); setBusy(false);
        try { wbaSave({ classId: '', busy: false, startedAt: 0, steps: [], result: null, msg: '' }); } catch (e) { /* 忽略 */ }
      }

      /* 把 /analysis/latest 返回的记录整理成页面用的结果对象（失败原因取第一个 fail 步骤） */
      function wbRecRes(an) {
        const st0 = (an && an.steps) || [];
        const fail0 = st0.find((x) => x.status === 'fail') || null;
        const pFail = st0.find((x) => x.key === 'practice' && x.status === 'fail') || null;
        const repStep = st0.find((x) => x.key === 'report') || null;
        const statusOk = (!an || an.status !== 'failed');
        const okAll = !!(statusOk && !fail0 && (!repStep || repStep.status !== 'fail'));
        return {
          ok: okAll,
          reportOk: !!(statusOk && (!repStep || repStep.status !== 'fail')),
          practiceOk: !pFail,
          reason: fail0 ? ((fail0.label ? fail0.label + '：' : '') + String(fail0.detail || '')) : '',
          analysis: { id: an.id, classId: an.classId || '', className: an.className || '', examName: an.examName, date: an.date || an.createdAt, dir: an.dir, answerCount: Number((an && an.answerCount) || 0), subject: an.subject || '', docxName: an.docxName || '', xlsxName: an.xlsxName || '' },
          steps: st0,
        };
      }

      async function doQtLogin() {
        setQtMsg('');
        try {
          const r = await actions.postRaw('qitian/login', { account: qtAcc, password: qtPwd, remember: true });
          if (!r || !r.ok) { setQtMsg('登录失败：' + ((r && r.reason) || '')); return; }
          setQtPwd(''); setQtLogged(true); setQtAsk(false);
          if (r.teachingSubject) setSubjectPick(r.teachingSubject);
          clearOldRun();
          await openExamPick();
        } catch (e) { setQtMsg('登录失败：' + String((e && e.message) || e)); }
      }

      async function openExamPick() {
        setQtMsg('正在读取七天网络考试列表…');
        try {
          const r = await actions.getRaw('qitian/exams');
          const list = ((r && r.exams) || []).filter((x) => !/折合/.test(String(x.examName || '')));
          setQExams(list);
          if (r && r.teachingSubject) setSubjectPick((cur) => (cur === '数学' || !cur) ? r.teachingSubject : cur);
          setExamAsk(true);
          setQtMsg('');
        } catch (e) { setQtMsg('取考试列表失败：' + String((e && e.message) || e)); }
      }

      /* 选完考试 → 弹出班级下拉框，选完班级再下载答题卡 */
      function chooseExam(guid) {
        const ex = qExams.find((x) => x.examGuid === guid) || {};
        const exSubs = Array.isArray(ex.subjects) ? ex.subjects.map((x) => String(x || '').trim()).filter(Boolean) : [];
        clearOldRun();
        setExamAsk(false);
        setSelExam({ examGuid: guid, examName: ex.examName || '', subjects: exSubs });
        if (exSubs.length) setSubjectPick((cur) => exSubs.indexOf(cur) >= 0 ? cur : (exSubs.indexOf(prof0.subject) >= 0 ? prof0.subject : (exSubs.find((s) => s !== '体育' && s !== '音乐' && s !== '美术') || exSubs[0])));
        setClassPick('');
        setClassAsk(true);
      }

      async function confirmClass() {
        if (!classPick) { actions.toast('先选一个班级', true); return; }
        if (!selExam) { setClassAsk(false); await openExamPick(); return; }
        const cid0 = classPick;
        clearOldRun();
        setQtClsId(cid0);
        setClassAsk(false);
        await downloadSheets(selExam, cid0);
      }

      /* 轮询答题卡后台下载进度；完成后把答题卡并入文件列表 */
      async function trackSheets() {
        setQtBusy(true);
        let st = null; let idle = 0;
        for (let i = 0; i < 400; i += 1) {
          try {
            const s2 = await actions.getRaw('analysis/qitian-sheets/status');
            if (s2 && s2.ok) { st = s2; idle = 0; } else idle += 1;
          } catch (e) { idle += 1; }
          if (st && st.running) {
            setQtMsg('正在从七天网络下载本班答题卡… 已下载 ' + st.done + '/' + st.total + '（可切到别的页面，下载不会中断）');
            await new Promise((r2) => setTimeout(r2, 900));
            continue;
          }
          if (st && st.finishedAt) break;
          if (idle >= 5) break;
          await new Promise((r2) => setTimeout(r2, 900));
        }
        setQtBusy(false);
        if (st && st.finishedAt && !st.running) {
          const fl = st.files || [];
          if (fl.length) {
            setFiles((prev) => { const b0 = prev.filter((x) => x.kind !== 'sheet'); const have = new Set(b0.map((x) => x.path)); return b0.concat(fl.filter((f) => !have.has(f.path))); });
            setSheetFetched(true);
            const failTxt = (st.failed && st.failed.length) ? ('，' + st.failed.length + ' 人没取到：' + st.failed.slice(0, 6).join('、')) : '';
            setQtMsg('已从七天网络取到答题卡 ' + fl.length + '/' + st.total + ' 人（考试：' + st.examName + '）' + failTxt);
            actions.toast('已从七天网络取到答题卡 ' + fl.length + '/' + st.total + ' 人', false, 1500);
          } else {
            setQtMsg('没取到答题卡：' + (st.error || '平台没有这场考试的答题卡图片'));
          }
          return;
        }
        setQtMsg('没取到答题卡：下载未开始或连接中断，请重新选择考试重试');
      }

      async function downloadSheets(arg, clsOverride) {
        const c0 = clsOverride ? (data.classes.find((x) => x.id === clsOverride) || cls) : cls;
        if (!c0) return;
        if (!arg) { if (selExam) arg = selExam; else { await openExamPick(); return; } }
        setQtBusy(true);
        setQtMsg('正在从七天网络下载本班答题卡…');
        const addFiles = (fl) => {
          setFiles((prev) => { const b0 = prev.filter((x) => x.kind !== 'sheet'); const have = new Set(b0.map((x) => x.path)); return b0.concat((fl || []).filter((f) => !have.has(f.path))); });
          setSheetFetched(true);
        };
        try {
          const r = await actions.postRaw('analysis/qitian-sheets', { classId: c0.id, examGuid: arg.examGuid || '', examName: arg.examName || '', subject: subjectPick });
          if (r && r.ok && r.done) {
            const fl = r.files || [];
            addFiles(fl);
            const failTxt = (r.failed && r.failed.length) ? ('，' + r.failed.length + ' 人没取到：' + r.failed.slice(0, 6).join('、')) : '';
            setQtMsg('已从七天网络取到答题卡 ' + (r.got || fl.length) + '/' + r.total + ' 人（考试：' + r.exam + '）' + failTxt);
            actions.toast('已从七天网络取到答题卡 ' + (r.got || fl.length) + '/' + r.total + ' 人', false, 1500);
            setQtBusy(false);
            return;
          }
          if (!r || !r.ok) {
            setQtBusy(false);
            setQtMsg('没取到答题卡：' + ((r && r.reason) || '后台接口未响应（请完全退出 DSH 再打开）'));
            return;
          }
          /* 后台下载已启动：轮询进度（切页面/刷新不影响后台下载） */
          await trackSheets();
        } catch (e) {
          /* 请求可能被中断：后台可能已经开跑，改为轮询；若确实没开始，trackSheets 会提示重试 */
          await trackSheets();
        }
      }

      useEffect(() => {
        if (!busy) return undefined;
        const t = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(t);
      }, [busy]);

      /* 分析进行中：每 3.5 秒向后台要一次当前步骤，页面能看到实时进度（含变式生成等待） */
      useEffect(() => {
        if (!busy) return undefined;
        let alive = true;
        const t2 = setInterval(async () => {
          try {
            if (!cls) return;
            const r0 = await actions.getRaw('analysis/latest?classId=&subject=' + encodeURIComponent(subjectPick));
            if (!alive) return;
            if (r0 && r0.ok && r0.running && Array.isArray(r0.steps) && r0.steps.length) setSteps(r0.steps);
          } catch (e) { /* 忽略 */ }
        }, 3500);
        return () => { alive = false; clearInterval(t2); };
      }, [busy]);

      function guessUploadKind(nm) {
        const s = String(nm || '');
        if (!/\.(pdf|docx?)$/i.test(s)) return 'report';
        if (/答题卡|answer[-_ ]?sheet|sheet[-_ ]/i.test(s)) return 'sheet';
        if (/答案|answer|参考答案|解析/i.test(s)) return 'answer';
        if (/原卷|试卷|试题|题卷|paper|exam[-_ ]?paper/i.test(s)) return 'paper';
        return 'report';
      }

      async function upload(list) {
        const arr = Array.from(list || []);
        if (!arr.length) return;
        setUpBusy(true);
        const got = [];
        for (let i = 0; i < arr.length; i += 1) {
          const f = arr[i];
          setMsg('正在上传 ' + (i + 1) + '/' + arr.length + '：' + f.name);
          try {
            const buf = await f.arrayBuffer();
            const bytes = new Uint8Array(buf);
            let bin = '';
            for (let k = 0; k < bytes.length; k += 4096) bin += String.fromCharCode.apply(null, bytes.subarray(k, k + 4096));
            const kGuess = guessUploadKind(f.name);
            const up = await actions.postRaw('upload', { kind: kGuess, name: f.name, data: btoa(bin) });
            if (!up || !up.ok) throw new Error((up && up.reason) || '上传失败');
            const paths = (up.files && up.files.length) ? up.files : [up.path];
            const kUse = (up && up.kind) || kGuess;
            for (const p0 of paths) { const bn0 = String(p0).split(/[\\/]/).pop(); const kEach = (up && up.kind && up.kind !== 'report') ? up.kind : guessUploadKind(bn0 || f.name); got.push({ path: p0, name: bn0, kind: kEach }); }
          } catch (e) { actions.toast('上传失败：' + String((e && e.message) || e), true); }
        }
        setUpBusy(false);
        if (!got.length) { setMsg('上传失败，没有文件入库'); return; }
        setFiles((prev) => prev.concat(got));
        setMsg('已收到 ' + got.length + ' 个文件，可以点「开始分析」了');
        setMsg('已上传成绩包 ' + got.length + ' 个文件，点「开始分析」继续');
      }

      async function extraUpload(list, kind) {
        const arr = Array.from(list || []);
        if (!arr.length) return;
        const got = [];
        for (const f of arr) {
          try {
            const buf = await f.arrayBuffer();
            const bytes = new Uint8Array(buf);
            let bin = '';
            for (let k = 0; k < bytes.length; k += 4096) bin += String.fromCharCode.apply(null, bytes.subarray(k, k + 4096));
            const up = await actions.postRaw('upload', { kind: kind || 'paper', name: f.name, data: btoa(bin) });
            if (up && up.ok) got.push({ path: up.path, name: up.name || f.name, kind: kind || 'paper' });
          } catch (e) { actions.toast('上传失败：' + String((e && e.message) || e), true); }
        }
        if (got.length) {
          if ((kind || 'paper') === 'sheet') { setFiles((prev) => prev.filter((x) => x.kind !== 'sheet').concat(got)); setSheetFetched(false); }
          else setFiles((prev) => prev.concat(got));
          if ((kind || 'paper') !== 'sheet') setExtras((prev) => prev.concat(got));
          setMatList((prev) => prev.concat(got.map((x) => x.name)));
          actions.toast('已加入 ' + got.length + ' 个附件', false, 1000);
        }
      }

      function start() {
        if (!cls || busy) return;
        if (!hasReport) { actions.toast('先把成绩包拖进来上传', true); return; }
        /* 开始 → 依次询问原卷 / 答案；所有学科统一走同一路径。答题卡由七天网络自动下载，不再弹窗询问。 */
        const hasSheet = sheetFetched || files.some((x) => x.kind === 'sheet' || /小题得分/.test(String(x.name || '')));
        if (!hasSheet) { setSheetAsk(true); setSheetMsg(''); return; }
        advanceMat(0);
      }

      function advanceMat(doneStep) {
        const hasPaper = files.some((x) => x.kind === 'paper');
        const hasAns = files.some((x) => x.kind === 'answer');
        if (!hasPaper && doneStep < 1) { setMatStep(1); setMatStage('ask'); return; }
        if (!hasAns && doneStep < 2) { setMatStep(2); setMatStage('ask'); return; }
        setMatStep(0); setMatStage('ask');
        runNow();
      }

      /* 轮询后台分析：POST 只负责启动任务，这里取回步骤与最终结果（页面切换/刷新/请求中断都不影响后台任务） */
      async function pollAnalysis(startedAt) {
        let miss = 0;
        for (let i = 0; i < 900; i += 1) {
          await new Promise((r2) => setTimeout(r2, 2500));
          try {
            const r0 = await actions.getRaw('analysis/latest?classId=&subject=' + encodeURIComponent(subjectPick));
            if (r0 && r0.ok && r0.running) {
              miss = 0;
              if (Array.isArray(r0.steps) && r0.steps.length) setSteps(r0.steps);
              setMsg('正在分析…（后台运行中，可切换页面或刷新，不会中断）');
              continue;
            }
            if (r0 && r0.ok && r0.found && r0.analysis) {
              const recT = Date.parse(r0.analysis.date || r0.analysis.createdAt || 0) || 0;
              if (recT && recT < startedAt - 60000 && r0.analysis.status !== 'failed') { miss += 1; if (miss >= 8) break; continue; }
              return wbRecRes(r0.analysis);
            }
            if (r0 && r0.error && r0.error.reason && (Date.now() - Number(r0.error.at || 0) < 20 * 60 * 1000)) {
              return { ok: false, reportOk: false, practiceOk: false, reason: r0.error.reason, steps: r0.error.steps || [], _err: true };
            }
            miss += 1;
            if (miss >= 8) break;
          } catch (e2) { /* 网络抖动/接口暂时不可用：继续等 */ }
        }
        return { ok: false, reportOk: false, practiceOk: false, reason: '分析没有产生结果（可能被中断或出错），请重新点「开始分析」', steps: [], _err: true };
      }

      function applyAnalysisResult(r, startedAt) {
        if (!r || r._err) {
          const mE = '分析失败：' + ((r && r.reason) || '未知原因');
          setSteps((r && r.steps) || []); setResult(null); setMsg(mE);
          wbaSave({ classId: cls && cls.id, busy: false, startedAt: 0, steps: (r && r.steps) || [], result: null, msg: mE });
          return;
        }
        setSteps(r.steps || []); setResult(r);
        const cidOut = (r.analysis && r.analysis.classId) || (cls && cls.id) || '';
        let m0 = '';
        if (r.ok) { const sk0 = (r.steps || []).find((x) => x.status === 'skip'); m0 = '分析完成（' + Math.round((Date.now() - startedAt) / 1000) + ' 秒）' + (sk0 && sk0.detail ? '；' + String(sk0.detail).slice(0, 120) : ''); }
        else if (r.reportOk) m0 = '报告已生成，但补弱练习未生成：' + String((r.reason || '').slice(0, 180) || '请查看分析进度');
        else m0 = '分析失败：' + ((r && r.reason) || '未知原因');
        setMsg(m0);
        wbaSave({ classId: cidOut, busy: false, startedAt: 0, steps: r.steps || [], result: r, msg: m0 });
        if (r.ok) { setFiles([]); setExtras([]); setMatList([]); }
        try { actions.reload(); } catch (e) { /* 忽略 */ }
      }

      async function runNow() {
        if (!cls || busy) return;
        setBusy(true); setResult(null); setSteps([]); setMsg('正在提交分析任务…');
        const t = Date.now(); setT0(t); setNow(t);
        const startedAt = Date.now();
        wbaSave({ classId: cls.id, busy: true, t0: t, startedAt, steps: [], result: null, msg: '正在分析…' });
        try {
          try {
            const r0 = await actions.postRaw('analysis/rebuild-run', { classId: cls.id, className: cls.name, examName: '', subject: subjectPick, files: files.map((f) => ({ path: f.path, name: f.name, kind: f.kind || 'report' })) });
            if (r0 && r0.started) setMsg('正在分析…（后台运行中，可切换页面或刷新，不会中断）');
          } catch (e0) {
            /* 请求可能被页面切换/刷新/网络抖动打断：后台任务可能已经启动，继续轮询结果即可 */
            setMsg('分析已提交，正在后台进行…（可切换页面或刷新，不会中断）');
          }
          const r = await pollAnalysis(startedAt);
          applyAnalysisResult(r, startedAt);
        } catch (e) {
          setMsg('分析失败：' + String((e && e.message) || e));
          wbaSave({ classId: cls.id, busy: false, startedAt: 0, msg: '分析失败：' + String((e && e.message) || e) });
        } finally { setBusy(false); }
      }

      async function rebuildPractice() {
        if (!cls || rebuilding) return;
        setRebuilding(true);
        try {
          const r = await actions.postRaw('analysis/rebuild-practice', { classId: cls.id, dir: (result && result.analysis && result.analysis.dir) || '' });
          if (r && r.ok) {
            const st1 = ((result && result.steps) || []).map((x) => (x.key === 'practice' ? Object.assign({}, x, { status: 'done', detail: '每人补弱练习已生成（' + (r.n || 0) + ' 份，A3 双栏；原题=原卷裁图）' }) : x));
            const res1 = Object.assign({}, result || {}, { ok: true, reportOk: true, practiceOk: true, reason: '', steps: st1 });
            if (st1.length) setSteps(st1);
            setResult(res1);
            const m1 = '补弱练习已生成（' + (r.n || 0) + ' 份）';
            setMsg(m1);
            wbaSave({ classId: cls.id, busy: false, startedAt: 0, steps: st1, result: res1, msg: m1 });
            await actions.reload();
          } else {
            setMsg('补弱练习生成失败：' + ((r && r.reason) || ''));
            if (r && r.missing) { /* 缺变式，提醒去生成变式 */ }
          }
        } catch (e) { setMsg('补弱练习生成失败：' + String((e && e.message) || e)); }
        finally { setRebuilding(false); }
      }

      async function openPath(path, isDir) {
        const r = await actions.postRaw(isDir ? 'reveal' : 'open', { path });
        if (!r || !r.ok) actions.toast('打开失败：' + ((r && r.reason) || '无响应'), true);
      }

      return h('div', null,
        h('div', { className: 'wb-head' },
          h('button', { type: 'button', className: 'wb-btn ghost', onClick: onBack }, '← 返回'),
          h('h1', null, '班级成绩分析'),
          h('span', { className: 'grow' }),
          h('span', { className: 'wb-note' }, 'v' + ((data && data.version) || '?') + ((data && data.hostVersion) ? ' · 后台 v' + data.hostVersion : '')),
        ),
        (qtAsk && !qtLogged) ? h('div', { className: 'wb-panel', style: { marginBottom: '10px' } },
          h('div', { style: { fontSize: '13px', fontWeight: 600, marginBottom: '6px' } }, '登录七天网络'),
          h('div', { style: { fontSize: '12px', color: '#6b7280', marginBottom: '8px' } }, '登录后自动获取学生已批改答题卡并嵌入分析表；跳过则本次不含答题卡。'),
          h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } },
            h('input', { value: qtAcc, placeholder: '手机号 / 账号', onChange: (e) => setQtAcc(e.target.value), style: { height: '32px', width: '160px', padding: '0 10px', borderRadius: '8px', border: '1px solid #d9dde3', background: '#fff', color: '#1f2329', fontSize: '12.5px' } }),
            h('input', { type: 'password', value: qtPwd, placeholder: '密码', onChange: (e) => setQtPwd(e.target.value), style: { height: '32px', width: '160px', padding: '0 10px', borderRadius: '8px', border: '1px solid #d9dde3', background: '#fff', color: '#1f2329', fontSize: '12.5px' } }),
            h('button', { type: 'button', className: 'wb-btn primary', onClick: doQtLogin }, '登录'),
            h('button', { type: 'button', className: 'wb-btn ghost', onClick: () => { setQtAsk(false); clearOldRun(); actions.toast('已跳过登录：直接上传成绩包时会按报表文件名自动识别班级', false, 2400); } }, '跳过，不带答题卡')),
          qtMsg ? h('div', { style: { color: '#b4232c', fontSize: '12px', marginTop: '6px' } }, qtMsg) : null) : null,
        examAsk ? h('div', { className: 'wb-panel', style: { marginBottom: '10px' } },
          h('div', { style: { fontSize: '13px', fontWeight: 600, marginBottom: '6px' } }, '选择这次要分析的考试'),
          h('div', { style: { fontSize: '12px', color: '#6b7280', marginBottom: '8px' } }, '选定考试后，下一步选择班级，随后自动下载该班已批改答题卡。'),
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
            h('select', {
              className: 'wb-select', style: { width: '320px', height: '32px', background: '#fff', color: '#1f2329' }, value: '',
              onChange: (e) => { if (e.target.value) chooseExam(e.target.value); },
            },
              h('option', { value: '' }, '请选择考试…'),
              qExams.map((x) => h('option', { key: x.examGuid, value: x.examGuid }, x.examName))),
            h('button', { type: 'button', className: 'wb-btn ghost', onClick: () => { setExamAsk(false); setQtMsg(''); clearOldRun(); actions.toast('已跳过选考试：直接上传成绩包时，班级会按报表文件名自动识别', false, 2400); } }, '先不选，直接上传成绩包'))) : null,
        classAsk ? h('div', { className: 'wb-panel', style: { marginBottom: '10px' } },
          h('div', { style: { fontSize: '13px', fontWeight: 600, marginBottom: '6px' } }, '选择要分析的班级'),
          h('div', { style: { fontSize: '12px', color: '#6b7280', marginBottom: '8px' } }, '已选考试：' + ((selExam && selExam.examName) || '') + '。选定班级后自动下载该班已批改答题卡，再上传原始分报告即可。'),
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
            h('select', { className: 'wb-select', style: { width: '260px', height: '32px', background: '#fff', color: '#1f2329' }, value: classPick, onChange: (e) => setClassPick(e.target.value) },
              h('option', { value: '' }, '请选择班级…'),
              mine.map((x) => h('option', { key: x.id, value: x.id }, x.name + ' · ' + (x.students || []).length + ' 人'))),
            h('button', { type: 'button', className: 'wb-btn primary', onClick: confirmClass }, '确定并下载答题卡'),
            h('button', { type: 'button', className: 'wb-btn ghost', onClick: () => { setClassAsk(false); clearOldRun(); actions.toast('已跳过选班：直接上传成绩包时会按报表文件名自动识别班级', false, 2400); } }, '跳过，直接上传成绩包'))) : null,
        (qtMsg && !(qtAsk && !qtLogged)) ? h('div', { style: { fontSize: '12px', color: '#4a5058', margin: '0 0 8px 2px' } }, qtMsg) : null,
        h('div', { className: 'wb-panel' },
          (selExam || qtClsId) ? h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px', flexWrap: 'wrap' } },
            selExam ? h('span', { style: { fontSize: '12.5px', color: '#6b7280' } }, '本次考试：' + selExam.examName) : null,
            qtClsId ? h('span', { style: { fontSize: '12.5px', color: '#6b7280' } }, '班级：' + ((mine.find((x) => x.id === qtClsId) || {}).name || '')) : null,
            (qtLogged && qExams.length) ? h('button', { type: 'button', className: 'wb-btn ghost', style: { padding: '3px 10px', fontSize: '12px' }, onClick: () => { setClassAsk(false); clearOldRun(); setExamAsk(true); } }, '重新选择考试') : null) : null,
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '10px', padding: '9px 11px', borderRadius: '9px', background: '#F0F8F8', border: '1px solid #B9DEDF' } },
            h('span', { style: { fontSize: '12.5px', fontWeight: 600, color: '#0F5C65' } }, '本次分析学科'),
            h('select', { className: 'wb-select', style: { width: '150px', height: '30px', background: '#fff', color: '#1f2329', fontWeight: 600 }, value: subjectPick, onChange: (e) => {
              const v = e.target.value; setSubjectPick(v);
              if (selExam && qtClsId) {
                setFiles((prev) => prev.filter((x) => x.kind !== 'sheet')); setSheetFetched(false);
                setQtMsg('学科已切换为「' + v + '」。请点上方「重新选择考试」再选一次班级，下载「' + v + '」答题卡；或直接上传该学科的原始分报告。');
              } else if (files.some((x) => x.kind === 'report')) { setQtMsg('学科已切换为「' + v + '」；请确认上传的是该学科的原始分报告（支持语文、数学、英语、物理、化学、生物、政治、历史、地理等）。'); }
            } }, subjectChoices.map((s0) => h('option', { key: s0, value: s0 }, s0))),
            h('span', { style: { fontSize: '11.5px', color: '#4a5058', lineHeight: 1.55 } }, (selExam && Array.isArray(selExam.subjects) && selExam.subjects.length) ? ('已读取七天账号这场考试发布的学科：' + selExam.subjects.join(' / ')) : '按七天账号所选考试的学科，或按上传报表文件名自动识别学科'),
          ),
          h('label', {
            style: { display: 'block', border: '1.5px dashed ' + (qtBusy ? '#b9c2cc' : 'rgba(18,128,138,.6)'), borderRadius: '12px', padding: '18px', textAlign: 'center', color: qtBusy ? '#9aa1ab' : '#12808A', cursor: qtBusy ? 'not-allowed' : 'pointer', background: qtBusy ? '#f4f6f8' : 'rgba(18,128,138,.06)' },
            onDragOver: (e) => { e.preventDefault(); },
            onDrop: (e) => { e.preventDefault(); if (qtBusy) { actions.toast('答题卡正在下载，下载完成后才能拖入成绩包', true); return; } upload(e.dataTransfer && e.dataTransfer.files); },
            onClick: (e) => {
              if (qtBusy) { actions.toast('答题卡正在下载，下载完成后才能选择成绩包', true); return; }
              if (e.target && e.target.tagName === 'INPUT') return;
              const inp = e.currentTarget.querySelector('input[type=file]');
              if (inp) { e.preventDefault(); inp.click(); }
            },
          },
            h('input', { type: 'file', multiple: true, style: { display: 'none' }, onChange: (e) => { upload(e.target.files); e.target.value = ''; } }),
            h('div', { style: { fontSize: '14px', fontWeight: 600 } }, '把七天网络的「原始分报告」压缩包拖进来，或点这块区域选择'),
            h('div', { style: { fontSize: '12px', color: '#8f959e', marginTop: '4px' } }, '按所选学科（' + subjectPick + '）读报表 → 逐人逐题诊断 → Word + Excel；' + '所有学科均含学科专家分析、错题库、同类型变式题组与逐人补弱练习；上传原卷后按原卷裁图建错题库。'),
          ),
          msg ? h('div', { style: { marginTop: '8px', fontSize: '12.5px', color: (result && result.ok === false) ? (result.reportOk ? '#b45309' : '#b4232c') : '#12808A' } }, msg) : null,
          qtMsg ? h('div', { style: { marginTop: '6px', fontSize: '12px', color: '#4a5058' } }, qtMsg) : null,
          extras.length ? h('div', { style: { marginTop: '8px', fontSize: '12px', color: '#4a5058' } },
            '已附加材料（会随本次分析提交）：' + extras.map((x) => (x.kind === 'paper' ? '原卷' : x.kind === 'sheet' ? '答题卡' : '答案') + '·' + x.name).join('、')) : null,
          h('div', { className: 'wb-actions', style: { marginTop: '10px' } },
            h('button', { type: 'button', className: 'wb-btn primary', disabled: busy || qtBusy || upBusy || !hasReport, onClick: start },
              busy ? ('正在分析… 已用 ' + Math.max(0, Math.round((now - t0) / 1000)) + ' 秒') : (upBusy ? '正在上传…' : (qtBusy ? '答题卡下载中…' : '开始分析'))),
          ),
        ),
        (steps.length || busy) ? h('div', { className: 'wb-panel', style: { marginTop: '10px' } },
          h('b', { style: { fontSize: '13px' } }, '分析进度'),
          h('div', { style: { marginTop: '8px', fontSize: '12.5px', lineHeight: 2, color: '#4a5058' } },
            steps.length ? steps.map((st, i) => h('div', { key: st.key || i, style: { color: st.status === 'fail' ? '#b4232c' : undefined } },
              (i + 1) + '. ' + st.label + '　' + (st.status === 'done' ? '✓' : st.status === 'fail' ? '✗ ' + (st.detail || '') : st.status === 'doing' ? '进行中…' : st.status === 'skip' ? '跳过' : '等待') + (st.status === 'done' && st.detail ? '（' + st.detail + '）' : '') + (st.status === 'skip' && st.detail ? '（' + st.detail + '）' : '')))
              : h('div', null, '正在执行…'),
            busy && !steps.length ? h('div', { className: 'wb-note' }, '已用 ' + Math.max(0, Math.round((now - t0) / 1000)) + ' 秒，请勿关闭页面') : null),
          result && result.analysis ? h('div', { className: 'wb-actions', style: { marginTop: '8px' } },
            h('button', { type: 'button', className: 'wb-btn primary', onClick: () => openPath(result.analysis.dir + '\\' + (result.analysis.docxName || ((result.analysis.subject || '数学') + '成绩诊断报告.docx'))) }, '打开 Word 报告'),
            (result.analysis.variantDoc ? h('button', { type: 'button', className: 'wb-btn', onClick: () => openPath(result.analysis.dir + '\\' + String(result.analysis.variantDoc)) }, '打开同类型变式题（教师版）') : null),
            h('button', { type: 'button', className: 'wb-btn', onClick: () => openPath(result.analysis.dir + '\\' + (result.analysis.xlsxName || ((result.analysis.subject || '数学') + '成绩诊断数据.xlsx'))) }, '打开 Excel'),
            (Number(result.analysis.answerCount || 0) > 0 ? h('button', { type: 'button', className: 'wb-btn', onClick: () => openPath(result.analysis.dir + '\\sheets', true) }, '查看答题卡（' + result.analysis.answerCount + ' 张）') : null),
            h('button', { type: 'button', className: 'wb-btn ghost', onClick: () => openPath(result.analysis.dir, true) }, '在文件夹中打开'),
            h('button', { type: 'button', className: 'wb-btn ghost', onClick: () => openPath(String(result.analysis.dir || '').replace(/[ \t]+$/, '').replace(/ \\/g, '\\') + '\\practice\\个人练习', true) }, '查看每人练习目录'),
            ((result.practiceOk === false || steps.some((x) => x.key === 'practice' && x.status === 'fail')) ? h('button', { type: 'button', className: 'wb-btn', disabled: rebuilding, onClick: rebuildPractice }, rebuilding ? '正在生成补弱练习…' : '重新生成补弱练习') : null)) : null,
        ) : null,
        sheetAsk ? h('div', { className: 'wb-panel', style: { marginTop: '10px' } },
          h('div', { style: { fontSize: '13px', fontWeight: 600, marginBottom: '6px' } }, '这份成绩包里没有「小题得分表」'),
          h('div', { style: { fontSize: '12px', color: '#6b7280', marginBottom: '8px' } }, '没有小题得分只能做总分分析（不能逐人逐题定位失分）。'),
          sheetMsg ? h('div', { style: { color: '#b4232c', fontSize: '12.5px', marginBottom: '6px' } }, sheetMsg) : null,
          h('div', { className: 'wb-actions' },
            h('button', { type: 'button', className: 'wb-btn', onClick: async () => {
              setSheetMsg('正在从七天网络取小题得分…');
              try {
                const r = await actions.postRaw('analysis/items', { classId: cls.id, examName: (recentExam && recentExam.name) || '', subject: subjectPick });
                if (r && r.ok) { setSheetMsg('已取到「' + r.exam + '」的 ' + r.items.length + ' 个小题得分率（' + r.weak.length + ' 题 ≤70%）'); setSheetFetched(true); setSheetAsk(false); advanceMat(0); }
                else setSheetMsg('没有找到这场的小题得分：' + ((r && r.reason) || ''));
              } catch (e) { setSheetMsg('没有找到这场的小题得分：' + String((e && e.message) || e)); }
            } }, '从七天网络补小题得分'),
            h('button', { type: 'button', className: 'wb-btn primary', onClick: () => { setSheetAsk(false); advanceMat(0); } }, '跳过，只做总分分析'),
          )
        ) : null,
        matStep ? h('div', { className: 'wb-panel', style: { marginTop: '10px' } },
          h('div', { style: { fontSize: '13px', fontWeight: 600, marginBottom: '6px' } },
            (matStep === 1 ? '有没有原卷（试卷）？' : '有没有试卷答案？')),
          matStage === 'ask' ? h('div', null,
            h('div', { style: { fontSize: '12px', color: '#6b7280', marginBottom: '8px' } },
              matStep === 1 ? '原卷用于切出错题图、建班级错题库；所有学科通用，没有就跳过。' : '答案用于错题库解析、专家分析与变式命题；没有就跳过，不影响成绩报告。'),
            h('div', { className: 'wb-actions' },
              h('button', { type: 'button', className: 'wb-btn primary', onClick: () => setMatStage('upload') }, '有，去上传'),
              h('button', { type: 'button', className: 'wb-btn ghost', onClick: () => { setMatList([]); setMatStage('ask'); advanceMat(matStep); } }, '没有，跳过'),
            )) : h('div', null,
              h('label', {
                style: { display: 'block', border: '1.5px dashed rgba(18,128,138,.45)', borderRadius: '10px', padding: '14px', textAlign: 'center', color: '#12808A', cursor: 'pointer', background: 'rgba(18,128,138,.04)' },
                onDragOver: (e) => { e.preventDefault(); },
                onDrop: (e) => { e.preventDefault(); extraUpload(e.dataTransfer && e.dataTransfer.files, matStep === 1 ? 'paper' : 'answer'); },
                onPaste: (e) => { const it = Array.from((e.clipboardData && e.clipboardData.files) || []); if (it.length) { e.preventDefault(); extraUpload(it, matStep === 1 ? 'paper' : 'answer'); } },
              },
                h('input', { type: 'file', multiple: true, style: { display: 'none' }, onChange: (e) => { extraUpload(e.target.files, matStep === 1 ? 'paper' : 'answer'); e.target.value = ''; } }),
                h('div', { style: { fontSize: '12.5px' } }, '点这块区域选择文件 / 拖进来 / Ctrl+V 粘贴'),
                matList.length ? h('div', { style: { fontSize: '12px', color: '#4a5058', marginTop: '4px' } }, '已加入：' + matList.join('、')) : null,
              ),
              h('div', { className: 'wb-actions', style: { marginTop: '10px' } },
                h('button', { type: 'button', className: 'wb-btn primary', onClick: () => { setMatList([]); setMatStage('ask'); advanceMat(matStep); } }, '上传完了，下一步'),
                h('button', { type: 'button', className: 'wb-btn ghost', onClick: () => { setMatStage('ask'); } }, '← 上一步'),
              )),
        ) : null,
      );
    }

    /* ================= 教案工坊 ================= */
    function LessonView({ data, actions, onBack }) {
      const [text, setText] = useState('');
      const [busy, setBusy] = useState(false);
      const [out, setOut] = useState(null);
      const [msg, setMsg] = useState('');
      const [tpl, setTpl] = useState(null);
      const [ppt, setPpt] = useState(null);

      async function build() {
        setBusy(true); setMsg('');
        try {
          const r = ppt
            ? await actions.postRaw('lesson/ai-fill', { tpl: tpl ? tpl.path : '', ppt: ppt.path })
            : (tpl
              ? await actions.postRaw('lesson/fill-template', { path: tpl.path, text })
              : await actions.postRaw('lesson/build', { text }));
          if (r && r.ok) { setOut(r); setMsg('已生成：' + (r.name || '') + (r.filled && r.filled.length ? '（回填 ' + r.filled.length + ' 项）' : '')); await actions.reload(); }
          else setMsg('生成失败：' + ((r && r.reason) || ''));
        } catch (e) { setMsg(String((e && e.message) || e)); }
        finally { setBusy(false); }
      }

      return h('div', null,
        h('div', { className: 'wb-head' },
          h('button', { type: 'button', className: 'wb-btn ghost', onClick: onBack }, '← 返回'),
          h('h1', null, '教案工坊'),
          h('span', { className: 'grow' }),
        ),
        h('div', { className: 'wb-panel' },
          h('div', { className: 'wb-note', style: { marginBottom: '6px' } },
            '两步：先选 Word 模板（保留它的表格与字体版式），再传课件 PPT；也可只传 PPT，用内置标准教案模板。没写的字段标「待补充」，不编内容。'),
          text ? h('div', { style: { marginBottom: '8px', padding: '8px 10px', borderRadius: '10px', background: 'rgba(18,128,138,.06)', fontSize: '12px', color: '#12808A' } },
            '已读取：' + text.replace(/\s+/g, '').length + ' 字' + (tpl ? '｜按「' + tpl.name + '」的版式填表' : '｜用内置标准教案模板'),
            h('button', { type: 'button', className: 'wb-mini', style: { marginLeft: '10px' }, onClick: () => setText('') }, '清空')) : null,
          h('div', { className: 'wb-row', style: { gap: '8px', flexWrap: 'wrap', marginBottom: '6px' } },
            h('label', { className: 'wb-btn', style: { cursor: 'pointer', display: 'inline-flex', alignItems: 'center' } },
              tpl ? ('模板：' + tpl.name) : '选择 Word 模板（.docx）',
              h('input', {
                type: 'file', accept: '.docx', style: { display: 'none' },
                onChange: async (e) => {
                  const f = e.target.files && e.target.files[0];
                  if (!f) return;
                  try {
                    const buf = await f.arrayBuffer();
                    const bytes = new Uint8Array(buf);
                    let bin = '';
                    for (let i = 0; i < bytes.length; i += 4096) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096));
                    const up = await actions.postRaw('upload', { kind: 'tpl', name: f.name, data: btoa(bin) });
                    if (up && up.ok) { setTpl({ path: up.path, name: f.name }); actions.toast('已选模板：' + f.name); }
                    else actions.toast((up && up.reason) || '上传失败', true);
                  } catch (err) { actions.toast(String((err && err.message) || err), true); }
                  e.target.value = '';
                },
              })),
            tpl ? h('button', { type: 'button', className: 'wb-mini', onClick: () => setTpl(null) }, '清除模板') : null,
            h('label', { className: 'wb-btn', style: { cursor: 'pointer', display: 'inline-flex', alignItems: 'center' } },
              '上传课件 PPTX',
              h('input', {
                type: 'file', accept: '.pptx', style: { display: 'none' },
                onChange: async (e) => {
                  const f = e.target.files && e.target.files[0];
                  if (!f) return;
                  try {
                    const buf = await f.arrayBuffer();
                    const bytes = new Uint8Array(buf);
                    let bin = '';
                    for (let i = 0; i < bytes.length; i += 4096) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096));
                    const up = await actions.postRaw('upload', { kind: 'ppt', name: f.name, data: btoa(bin) });
                    if (!up || !up.ok) { actions.toast((up && up.reason) || '上传失败', true); return; }
                    setPpt({ path: up.path, name: f.name });
                    const dr = await actions.postRaw('lesson/pptx-draft', { path: up.path });
                    if (dr && dr.ok) {
                      const draft = '课题：' + dr.title + '\n'
                        + dr.goals.join('\n') + '\n'
                        + '教学重点：' + dr.key + '\n'
                        + '教学难点：' + dr.hard + '\n';
                      setText((prev) => (String(prev || '') + '\n' + draft).trim());
                      actions.toast('已按课件草拟课题/目标/重难点（' + dr.slides + ' 页）');
                    }
                    const r2 = await actions.postRaw('lesson/pptx', { path: up.path });
                    if (r2 && r2.ok) {
                      setText((prev) => (String(prev || '') + String.fromCharCode(10) + String.fromCharCode(10)
                        + '【课件原文：' + f.name + '】' + String.fromCharCode(10) + r2.text).trim());
                      actions.toast('已读入课件 ' + r2.slides + ' 页文字，可继续补全');
                    } else actions.toast((r2 && r2.reason) || '读课件失败', true);
                  } catch (err) { actions.toast(String((err && err.message) || err), true); }
                  e.target.value = '';
                },
              })),
          ),
          h('div', { className: 'wb-actions' },
            h('button', { type: 'button', className: 'wb-btn primary', disabled: busy || !(ppt || String(text || '').trim()), onClick: build },
              busy ? '生成中…' : (tpl ? '生成标准教案（按模板）' : '生成标准教案（docx）')),
          ),
          msg ? h('div', { className: 'wb-note', style: { marginTop: '8px' } }, msg) : null,
          out && out.ok && out.name ? h('div', { className: 'wb-note', style: { marginTop: '4px' } }, '产出文件：' + out.name) : null,
          out && out.ok ? h('div', { style: { marginTop: '8px', display: 'flex', gap: '8px', flexWrap: 'wrap' } },
            h('button', { type: 'button', className: 'wb-btn', onClick: async () => { const r0 = await actions.postRaw('open', { path: out.path }); if (!r0 || !r0.ok) actions.toast((r0 && r0.reason) || '打开失败', true); } }, '打开 docx'),
            h('button', { type: 'button', className: 'wb-btn', onClick: () => saveFile(out.path, out.name || out.path) }, '下载'),
          ) : null,
        ),
      );
    }

    /* ================= 交付物 ================= */
    
    /* ================= 一键备课（薄弱击破 + 电子备课） ================= */
    

    /* ================= 中考说题 ================= */
    /* ================= 中考说题（v2：文件驱动 + Blob 下载） ================= */
    /* ================= 中考说题（只用既有接口：/upload + /data + /file） ================= */
    function ShuotiView({ data, actions, onBack }) {
      const [files, setFiles] = useState(() => {
        try { return JSON.parse(localStorage.getItem('wb.shuoti.files') || '[]'); } catch { return []; }
      });
      const [busy, setBusy] = useState(false);
      const [aiSteps, setAiSteps] = useState([]);
      const [aiErr, setAiErr] = useState('');
      const [aiOcr, setAiOcr] = useState('');
      const [stemText] = useState(() => { try { return localStorage.getItem('wb.shuoti.stem') || ''; } catch { return ''; } });
      const [subjectPick, setSubjectPick] = useState(() => { try { return localStorage.getItem('wb.shuoti.subject') || 'auto'; } catch { return 'auto'; } });

      async function runAI() {
        if (!files.length || busy) return;
        /* 题面只认图片：混有课件/文档时自动挑第一张题目图片（原逻辑取第一个文件，pptx 在前会导致 OCR 失败） */
        const isImg = (f) => /\.(png|jpe?g|webp|bmp)$/i.test(String(f.name || f.path || ''));
        const target = files.find(isImg);
        if (!target) { actions.toast('需要题目图片（png/jpg）作为题面：请加入题目截图/照片，或把非图片文件点 × 移除', true, 3200); return; }
        setBusy(true); setAiErr(''); setAiOcr('');
        setAiSteps([{ key: 'ocr', label: '① OCR 转写题面', status: 'doing', detail: '请求中…' }]);
        try {
          const r = await actions.postRaw('shuoti/ai', { path: target.path, text: stemText, subject: subjectPick === 'auto' ? '' : subjectPick });
          setAiSteps((r && r.steps) || []);
          if (r && r.ok) { setAiOcr(r.ocr || ''); if (r.fallback) actions.toast('模型连接中断，已生成基础版说题课件（可稍后重试获取 AI 完整版）', true, 5000); else actions.toast('课件已生成：' + r.name); await actions.reload(); saveFiles([]); }
          else setAiErr('失败：' + ((r && r.reason) || '未知'));
        } catch (e) { setAiErr(String((e && e.message) || e)); }
        finally { setBusy(false); }
      }

      const decks = (data.deliverables || []).filter((x) => x.source === '中考说题').slice().reverse();

      const saveFiles = (n) => { setFiles(n); try { localStorage.setItem('wb.shuoti.files', JSON.stringify(n)); } catch {} };

      async function pick(list) {
        for (const f of Array.from(list || [])) {
          try {
            const buf = await f.arrayBuffer();
            const bytes = new Uint8Array(buf);
            let bin = '';
            for (let i = 0; i < bytes.length; i += 4096) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096));
            const up = await actions.postRaw('upload', { kind: 'shuoti', name: f.name || ('题目' + Date.now() + '.png'), data: btoa(bin) });
            if (up && up.ok) saveFiles(files.concat([{ path: up.path, name: up.name || f.name }]));
            else actions.toast((up && up.reason) || '上传失败', true);
          } catch (e) { actions.toast(String((e && e.message) || e), true); }
        }
      }

      /* 删除某个已提交（待生成）的文件：从列表移除，同时删掉上传到本机的临时文件 */
      async function removeFile(idx) {
        const f = files[idx];
        if (!f) return;
        saveFiles(files.filter((_, i) => i !== idx));
        if (f.path) {
          try { await actions.postRaw('shuoti/delete', { id: '', paths: [f.path] }); } catch (e) { /* 忽略 */ }
        }
        actions.toast('已移除：' + (f.name || '文件'), false, 1200);
      }

      return h('div', null,
        h('div', { className: 'wb-head' },
          h('button', { type: 'button', className: 'wb-btn ghost', onClick: onBack }, '← 返回'),
          h('h1', null, '中考说题'),
          h('span', { className: 'grow' }),
        ),
        h('div', { className: 'wb-panel' },
          h('div', { style: { fontSize: '12px', color: '#8f959e', marginBottom: '6px' } },
            '把题目图片/文件拖进来、点一下框 Ctrl+V 粘贴、或点「选择文件」；文件后的 × 可以移除。支持语文、数学、英语、物理、化学、道德与法治、历史、地理、生物等学科；点「AI 生成说题课件」后在此看进度，生成完直接下载（题面自动取文件里的第一张题目图片）。'),
          h('div', {
            tabIndex: 0,
            style: { border: '1.5px dashed rgba(18,128,138,.45)', borderRadius: '12px', padding: '18px', textAlign: 'center', color: '#12808A', cursor: 'text', background: 'rgba(18,128,138,.04)' },
            onDragOver: (e) => e.preventDefault(),
            onDrop: (e) => { e.preventDefault(); pick(e.dataTransfer.files); },
            onPaste: (e) => { const it = Array.from((e.clipboardData && e.clipboardData.files) || []); if (it.length) { e.preventDefault(); pick(it); } },
            onClick: (e) => e.currentTarget && e.currentTarget.focus(),
          }, '拖拽文件到这里，或点一下框再 Ctrl+V 粘贴'),
          h('div', { style: { marginTop: '8px', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
            h('button', { type: 'button', className: 'wb-btn', onClick: () => { const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true; inp.onchange = () => pick(inp.files); inp.click(); } }, '选择文件'),
            files.map((f, i) => h('span', { key: (f.path || '') + ':' + i, className: 'wb-chip', style: { display: 'inline-flex', alignItems: 'center', gap: '4px', paddingRight: '4px' } },
              h('span', { style: { maxWidth: '260px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: f.name }, f.name),
              h('button', {
                type: 'button', title: '移除这个文件',
                onClick: (e) => { e.stopPropagation(); removeFile(i); },
                style: { border: 'none', background: 'transparent', cursor: 'pointer', color: '#8f959e', fontSize: '15px', lineHeight: 1, padding: '2px 5px', borderRadius: '50%' },
              }, '×'))),
          ),
          h('div', { style: { marginTop: '8px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
            h('span', { style: { fontSize: '12px', color: '#4f656e', fontWeight: 600 } }, '学科'),
            h('select', { className: 'wb-select', style: { width: '150px', height: '32px' }, value: subjectPick, 'data-wb-shuoti-subject': 1, onChange: (e) => { const v0 = e.target.value; setSubjectPick(v0); try { localStorage.setItem('wb.shuoti.subject', v0); } catch (e2) { /* 忽略 */ } } },
              [['auto', '自动识别'], ['语文', '语文'], ['数学', '数学'], ['英语', '英语'], ['物理', '物理'], ['化学', '化学'], ['道德与法治', '道德与法治'], ['历史', '历史'], ['地理', '地理'], ['生物', '生物']].map(([v0, t0]) => h('option', { key: v0, value: v0 }, t0))),
            h('span', { style: { fontSize: '11.5px', color: '#8f959e' } }, '自动识别按题面文字判断；可手动指定学科'),
          ),
          h('div', { className: 'wb-actions' },
            h('button', { type: 'button', className: 'wb-btn primary', disabled: !files.length || busy, onClick: runAI },
              busy ? 'AI 生成中…' : (files.length ? 'AI 生成说题课件' : '请先放入题目文件')),
          ),
          aiSteps.length ? h('div', { className: 'wb-panel', style: { marginTop: '10px' } },
            h('b', { style: { fontSize: '13px' } }, '生成步骤'),
            h('div', { style: { marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '3px' } },
              aiSteps.map((s) => h('div', { key: s.key, style: { fontSize: '12.5px', color: s.status === 'fail' ? '#b4232c' : '#4a5058' } },
                (s.status === 'done' ? '✓ ' : s.status === 'fail' ? '✗ ' : '· ') + s.label + (s.detail ? '｜' + s.detail : '')))),
            aiErr ? h('div', { style: { marginTop: '6px', fontSize: '12px', color: '#b4232c' } }, aiErr) : null,
            aiOcr ? h('div', { style: { marginTop: '8px', fontSize: '11.5px', color: '#8f959e', maxHeight: '120px', overflow: 'auto', whiteSpace: 'pre-wrap' } }, 'OCR 转写：' + aiOcr) : null,
          ) : null,
        ),
        decks.length ? h('div', { className: 'wb-panel', style: { marginTop: '10px' } },
          h('b', { style: { fontSize: '13px' } }, '已生成课件'),
          h('div', { style: { marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '6px' } },
            decks.map((d) => h('div', { key: d.id, style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', borderBottom: '1px solid rgba(31,35,41,.05)', padding: '5px 0' } },
              h('span', { style: { flex: '1 1 auto' } }, d.name),
              h('button', { type: 'button', className: 'wb-mini', onClick: async () => {
                try {
                  const r = await actions.postRaw('open', { path: d.path });
                  if (!r || !r.ok) actions.toast((r && r.reason) || '打开失败：可能没装 WPS/PowerPoint，可点「下载」后手动打开', true, 2800);
                } catch (e) { actions.toast(String((e && e.message) || e), true); }
              } }, '打开'),
              h('button', { type: 'button', className: 'wb-mini', onClick: () => saveFile(d.path, d.name) }, '下载'),
              h('button', { type: 'button', className: 'wb-mini', onClick: async () => {
                try { await actions.postRaw('shuoti/delete', { id: d.id, paths: [d.path] }); } catch (e) { /* 忽略 */ }
                await actions.reload();
                actions.toast('已删除该课件', false, 1000);
              } }, '删除'),
            ))),
        ) : null,
      );
    }

    /* 同一场考试可能因导入/同步来源不同而有不同写法：
       「2026.11.26九年级期中考试」与「20261126九年级期中考试」按名称里的日期和核心词归为同一组。
       归并只影响多班对比的选项；各组记录仍全部保留，选中后会合并展示所有班级。 */
    function wbExamCanon(nm) {
      let raw = String(nm || '');
      try { raw = raw.normalize('NFKC'); } catch (e) { /* 忽略 */ }
      raw = raw.trim().toLowerCase();
      let date = '';
      let rest = raw;
      const md = /^(20\d{2})\s*(?:[.\-_/年])?\s*(\d{1,2})\s*(?:[.\-_/月])?\s*(\d{1,2})\s*日?/.exec(raw);
      if (md) {
        const mo = Number(md[2]); const da = Number(md[3]);
        if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
          date = md[1] + String(mo).padStart(2, '0') + String(da).padStart(2, '0');
          rest = raw.slice(md[0].length);
        }
      }
      const cnNums = { '一': '1', '二': '2', '三': '3', '四': '4', '五': '5', '六': '6', '七': '7', '八': '8', '九': '9', '十': '10' };
      const core = rest.replace(/[\s\u3000]+/g, '')
        .replace(/[.。，,、·•_\-—–－~～・\/\\:：;；'"“”‘’（）()【\[\]】《》<>]/g, '')
        .replace(/第([一二三四五六七八九十]+)(次?)/g, (m0, n0, t0) => (cnNums[n0] ? ('第' + cnNums[n0] + (t0 || '')) : m0))
        .replace(/联考|考试|检测|测试|质量监测|质量调研/g, '');
      return date + '|' + core;
    }

    /* 返回去重后的考试组（按最近使用时间排序；label 采用组内最常见的原始写法） */
    function wbExamGroups(exams) {
      const by = new Map();
      for (const e of (exams || [])) {
        if (!e) continue;
        /* 同一场考试的不同学科必须分开对比，否则英语和数学成绩会混在一起。 */
        const subj = String(e.subject || '').trim() || '数学';
        const baseKey = wbExamCanon(e.name);
        const key = baseKey + '|' + subj;
        let g0 = by.get(key);
        if (!g0) { g0 = { key, baseKey, subject: subj, records: [], labelCounts: {}, latest: 0 }; by.set(key, g0); }
        g0.records.push(e);
        const nm = String(e.name || '');
        g0.labelCounts[nm] = (g0.labelCounts[nm] || 0) + 1;
        const t = Date.parse(e.analysisAt || e.updatedAt || e.createdAt || e.date || '') || 0;
        if (t > g0.latest) g0.latest = t;
      }
      return Array.from(by.values()).map((g0) => {
        const label = Object.keys(g0.labelCounts).sort((a, b) => (g0.labelCounts[b] - g0.labelCounts[a]) || a.length - b.length || a.localeCompare(b))[0] || '';
        return { key: g0.key, baseKey: g0.baseKey, subject: g0.subject, label, records: g0.records, latest: g0.latest };
      }).sort((a, b) => (b.latest - a.latest) || String(b.label).localeCompare(String(a.label)) || String(a.subject).localeCompare(String(b.subject)));
    }

    function CompareView({ data, actions, onBack }) {
      const classes = data.classes || [];
      const examsAll = data.exams || [];
      /* 下拉框按“同一场考试”归组：名称写法不同（日期分隔符等）也只显示一次；选中后合并该组全部班级成绩 */
      const examGroups = wbExamGroups(examsAll);
      const examGroupKeys = examGroups.map((g) => g.key);
      const [examKey, setExamKey] = useState(examGroups[0] ? examGroups[0].key : '');
      useEffect(() => {
        if (!examGroupKeys.length) { if (examKey) setExamKey(''); return; }
        if (examGroupKeys.indexOf(examKey) < 0) setExamKey(examGroupKeys[0]);
      }, [examGroupKeys.join('|')]);
      const activeExam = examGroups.find((g) => g.key === examKey) || examGroups[0] || null;
      const examName = activeExam ? activeExam.label : '';
      const [syncing, setSyncing] = useState(false);
      const [syncMsg, setSyncMsg] = useState('');
      const [loginOpen, setLoginOpen] = useState(false);
      const [lt, setLt] = useState((((data.settings || {}).qitian || {}).account) || '');
      const [lp, setLp] = useState('');
      const [remember, setRemember] = useState(true);
      const [loginBusy, setLoginBusy] = useState(false);
      const [examModal, setExamModal] = useState(false);
      const [qExams, setQExams] = useState([]);
      const [qLoading, setQLoading] = useState(false);
      const [pickSubject, setPickSubject] = useState(String((examGroups[0] && examGroups[0].subject) || ((data.settings || {}).qitian || {}).teachingSubject || ((data.settings || {}).profile || {}).subject || '数学'));
      const cmpSubjectNow = pickSubject;
      const cmpSubjectChoices = (function () {
        const out = [];
        const push = (s0) => { const v = String(s0 == null ? '' : s0).trim(); if (v && out.indexOf(v) < 0) out.push(v); };
        for (const g of examGroups) push(g.subject);
        for (const ex of qExams) for (const s0 of (Array.isArray(ex.subjects) ? ex.subjects : [])) push(s0);
        push(((data.settings || {}).qitian || {}).teachingSubject);
        push(((data.settings || {}).profile || {}).subject);
        for (const s0 of ['语文', '数学', '英语', '物理', '化学', '生物', '政治', '历史', '地理', '道德与法治', '科学', '信息技术', '体育', '音乐', '美术']) push(s0);
        return out;
      })();
      useEffect(() => { if (activeExam && activeExam.subject) setPickSubject(activeExam.subject); }, [examKey]);
      /* 整年级质量分析报告产物（Word/Excel/PPT）：由后端扫描报告目录，多班对比页直接给打开/下载按钮 */
      const [reports, setReports] = useState([]);
      const [reportMenu, setReportMenu] = useState('');
      const [reportBusy, setReportBusy] = useState(false);
      useEffect(() => {
        (async () => {
          try { const rr = await actions.getRaw('grade-reports'); if (rr && rr.ok) setReports(Array.isArray(rr.reports) ? rr.reports : []); } catch (e) { /* 旧后端没有该接口时静默 */ }
        })();
      }, []);
      useEffect(() => {
        if (!reportMenu) return undefined;
        const onDocDown = (e) => {
          try { if (e.target && e.target.closest && e.target.closest('.wb-cmp-report')) return; } catch (x) { /* 忽略 */ }
          setReportMenu('');
        };
        const onKey = (e) => { if (e.key === 'Escape') setReportMenu(''); };
        document.addEventListener('mousedown', onDocDown, true);
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('mousedown', onDocDown, true); document.removeEventListener('keydown', onKey); };
      }, [reportMenu]);

      useEffect(() => {
        /* 打开就取最新数据：成绩分析完成后后端已同步到 exams，这里 reload 后立即出现在对比里 */
        try { actions.reload(); } catch (e) { /* 忽略 */ }
        /* 自动补老师不能等七天登录状态：直接扫成绩分析上传包里的四率表。 */
        actions.postRaw('compare/fourrate/auto', {}).then((r0) => { if (r0 && r0.withTeacher) actions.reload(); }).catch(() => {});
        (async () => {
          try {
            const st = await actions.getRaw('qitian/status');
            /* 自动同步自成绩分析时不需要登录七天网络；只有用户点「同步/选择考试」才提示登录 */
            if (st && st.ok && !st.loggedIn) { /* 保持静默，等用户主动点需要七天的按钮 */ }
          } catch (e) { /* 忽略：没有登录也可以看已同步的成绩 */ }
        })();
      }, []);

      async function importExamFromQitian(ex) {
        setSyncMsg('正在导入：' + ex.examName + ' …');
        try {
          const subj0 = String(pickSubject || '').trim() || '数学';
          if (Array.isArray(ex.subjects) && ex.subjects.length && ex.subjects.indexOf(subj0) < 0) { actions.toast('这场考试没有发布「' + subj0 + '」学科，可选：' + ex.subjects.join('、'), true, 3600); return; }
          setSyncMsg('正在导入：' + ex.examName + ' · ' + subj0 + ' …');
          const r = await actions.postRaw('compare/sync', {
            examName: ex.examName,
            subject: subj0,
            grade: ex.gradeName || ((data.profile || {}).grade) || '',
          });
          if (r && r.ok) {
            await actions.reload();
            setExamKey(wbExamCanon(ex.examName) + '|' + (r.subject || subj0));
            setPickSubject(r.subject || subj0);
            setSyncMsg('已导入 ' + r.classes + ' 个班、' + r.students + ' 人（' + (r.grade || '') + ' · ' + (r.subject || '数学') + '）');
            setExamModal(false);
          } else {
            setSyncMsg('导入失败：' + ((r && r.reason) || '未知原因'));
            actions.toast((r && r.reason) || '导入失败', true);
          }
        } catch (e) { actions.toast(String((e && e.message) || e), true); }
      }

      /* 以成绩里的班级为准：既包括工作台班级，也包括只来自成绩分析的班级；同一场考试同班只取一条 */
      const examEntries = activeExam ? activeExam.records : [];
      const examRecTime = (e) => Date.parse(e.analysisAt || e.updatedAt || e.createdAt || e.date || '') || 0;
      /* 同班同场若有多条记录：优先取有成绩分析标记、时间更新、人数更完整的一条，避免重复分析导致分数回退 */
      const pickExamRec = (list) => list.slice().sort((a, b) => ((b.analysisAt ? 1 : 0) - (a.analysisAt ? 1 : 0)) || (examRecTime(b) - examRecTime(a)) || (((b.students || []).length) - ((a.students || []).length)) || String(b.id || '').localeCompare(String(a.id || '')))[0] || null;
      const rowClasses = classes.slice();
      for (const ex of examEntries) {
        if (ex.classId && !rowClasses.some((c2) => c2.id === ex.classId)) rowClasses.push({ id: ex.classId, name: ex.className || '未命名班级', color: '#3B82F6', teacher: ex.teacher || '' });
      }
      const rows = rowClasses.map((c) => {
        const ex = pickExamRec(examEntries.filter((e) => e.classId === c.id)) || pickExamRec(examEntries.filter((e) => !e.classId && e.className === c.name));
        const list = (ex && ex.students) || [];
        const full = (ex && Number(ex.full)) || 150;
        const scores = list.map((s) => Number(s.score)).filter((n) => Number.isFinite(n));
        const avg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
        const pass = scores.filter((s) => s >= full * 0.6).length;
        const low = scores.filter((s) => s < full * 0.4).length;
        const high = scores.filter((s) => s >= full * 0.85).length;
        return {
          id: c.id, name: displayClass(c.name), color: c.color || '#3B82F6', teacher: (ex && ex.teacher) || c.teacher || '', full,
          count: scores.length, avg: Math.round(avg * 10) / 10,
          max: scores.length ? Math.max(...scores) : 0, min: scores.length ? Math.min(...scores) : 0,
          passCount: pass, lowCount: low, highCount: high,
          passRate: scores.length ? Math.round((pass / scores.length) * 1000) / 10 : 0,
          lowRate: scores.length ? Math.round((low / scores.length) * 1000) / 10 : 0,
          excellentRate: scores.length ? Math.round((high / scores.length) * 1000) / 10 : 0,
        };
      }).filter((x) => x.count > 0).sort((a, b) => b.avg - a.avg);
      const examAuto = examEntries.some((e) => !!e.analysisId);
      /* 当前考试匹配的整年级报告：按考试名里的「期中/月考」关键字匹配（同一次联考）；未知关键字时展示全部 */
      const examTerm = /期中/.test(examName) ? '期中' : (/月考/.test(examName) ? '月考' : '');
      const myReports = reports.filter((r) => {
        if (!examTerm) return true;
        return (String(r.title || '') + ' ' + String(r.dir || '')).indexOf(examTerm) >= 0;
      });
      async function handleReport(rep, kind, dl) {
        const f = (rep.files || []).find((x) => x.kind === kind);
        const kk = String(kind || '').toUpperCase();
        if (!f) { actions.toast('未找到 ' + kk + ' 文件', true); return; }
        if (dl) {
          try { const ok = await saveFile(f.path, f.name); actions.toast(ok ? '已下载：' + f.name : '已在新窗口尝试打开，请查看下载', !ok); }
          catch (e) { actions.toast('下载失败：' + String((e && e.message) || e), true); }
          return;
        }
        try {
          actions.toast('正在用 WPS/默认程序打开 ' + kk + '…');
          const r = await actions.postRaw('open', { path: f.path });
          if (!r || !r.ok) { actions.toast('打开失败：' + ((r && r.reason) || '请点「下载」后手动打开'), true, 3200); return; }
          actions.toast('已请求打开 ' + f.name + '（' + String(r.via || '系统程序') + '）');
        } catch (e) { actions.toast('打开失败：' + String((e && e.message) || e) + '（也可点下载）', true); }
      }
      const reportFile = (rep, k) => (rep.files || []).find((x) => x.kind === k);

      async function generateGradeReport() {
        if (reportBusy) return;
        setReportBusy(true); setSyncMsg('正在生成整年级质量分析报告（Word / Excel / PPT）…');
        try {
          const r = await actions.postRaw('grade-reports/generate', {
            examName,
            subject: cmpSubjectNow,
            grade: ((data.profile || {}).grade) || '',
            examNames: (activeExam ? activeExam.records : []).map((e) => String((e && e.name) || '')),
          });
          if (r && r.ok) {
            await actions.reload();
            if (Array.isArray(r.reports)) setReports(r.reports);
            setSyncMsg('已生成 Word / Excel / PPT：可点上方「整年级报告」打开或下载' + (r.teacherFilled ? '（含 ' + r.teacherFilled + ' 条教师姓名）' : ''));
            actions.toast('已生成整年级质量分析报告（Word / Excel / PPT）');
          } else {
            const why = (r && r.reason) || '未知原因';
            setSyncMsg('生成失败：' + why);
            actions.toast('生成失败：' + why, true, 3600);
          }
        } catch (e) { setSyncMsg('生成失败：' + String((e && e.message) || e)); actions.toast('生成失败：' + String((e && e.message) || e), true); }
        finally { setReportBusy(false); }
      }
      const avgAll = rows.length
        ? Math.round((rows.reduce((s, x) => s + x.avg * x.count, 0) / rows.reduce((s, x) => s + x.count, 0)) * 10) / 10
        : 0;
      const rankOf = (key) => {
        const order = rows.slice().sort((a, b) => (key === 'lowRate' ? a[key] - b[key] : b[key] - a[key]));
        return (x) => order.findIndex((y) => y.id === x.id) + 1;
      };
      const rAvg = rankOf('avg'), rPass = rankOf('passRate'), rLow = rankOf('lowRate');
      const yMax = Math.max(10, Math.ceil(Math.max(...rows.map((r) => r.avg), 10) / 20) * 20);
      const ticks = [];
      for (let v = 0; v <= yMax; v += 20) ticks.push(v);
      const worstPass3 = rows.slice().sort((a, b) => a.passRate - b.passRate).slice(0, 3);
      const worstLow3 = rows.slice().sort((a, b) => b.lowRate - a.lowRate).slice(0, 3);
      const bestPass3 = rows.slice().sort((a, b) => b.passRate - a.passRate).slice(0, 2);
      const bestLow3 = rows.slice().sort((a, b) => a.lowRate - b.lowRate).slice(0, 2);
      const totalStudents = rows.reduce((s, x) => s + x.count, 0);
      const gradePassRate = totalStudents ? Math.round((rows.reduce((s, x) => s + x.passCount, 0) / totalStudents) * 1000) / 10 : 0;
      const gradeLowRate = totalStudents ? Math.round((rows.reduce((s, x) => s + x.lowCount, 0) / totalStudents) * 1000) / 10 : 0;
      const gradeExcellentRate = totalStudents ? Math.round((rows.reduce((s, x) => s + x.highCount, 0) / totalStudents) * 1000) / 10 : 0;
      const bestAvgRow = rows[0] || null;
      const worstAvgRow = rows[rows.length - 1] || null;
      const avgGap = rows.length ? Math.round((bestAvgRow.avg - worstAvgRow.avg) * 10) / 10 : 0;
      const belowAvgRows = rows.filter((x) => x.avg < avgAll);
      const aboveAvgRows = rows.filter((x) => x.avg > avgAll);
      const tierOf = (r2) => (r2.avg >= avgAll + 5 ? '第一梯队' : (r2.avg <= avgAll - 5 ? '第三梯队' : '第二梯队'));
      const tiers = ['第一梯队', '第二梯队', '第三梯队'].map((t) => ({ name: t, rows: rows.filter((x) => tierOf(x) === t) })).filter((x) => x.rows.length);
      const fmtDelta = (v) => (v > 0 ? '+' : '') + (Math.round(v * 10) / 10);

      async function syncFromQitian() {
        /* 成绩来源改为用户上传的成绩压缩包：整年级同学科所有班级一次导入，不再登录/选择七天考试。 */
        setSyncing(true);
        try {
          const r = await actions.postRaw('compare/sync', {
            subject: cmpSubjectNow,
            grade: ((data.profile || {}).grade) || '',
          });
          if (r && r.ok) {
            await actions.reload();
            const en = String(r.examName || '');
            if (en) setExamKey(wbExamCanon(en) + '|' + (r.subject || cmpSubjectNow));
            setPickSubject(r.subject || cmpSubjectNow);
            setSyncMsg('已同步 ' + r.classes + ' 个班、' + r.students + ' 人（' + (r.grade || '') + ' · ' + (r.subject || '数学') + ' · 来自上传的成绩压缩包）' + (r.teacherCount ? '；匹配任课教师 ' + r.teacherCount + ' 个班' : ''));
            actions.toast('已从成绩压缩包同步 ' + r.classes + ' 个班');
          } else {
            setSyncMsg('同步失败：' + String((r && r.reason) || '未知原因'));
            actions.toast((r && r.reason) || '同步失败', true);
          }
        } catch (e) { actions.toast(String((e && e.message) || e), true); }
        finally { setSyncing(false); }
      }

      async function loadQExams() {
        if (qLoading) return;
        setQLoading(true);
        try {
          const r = await actions.getRaw('qitian/exams');
          if (r && r.ok === false) { actions.toast(r.reason || '读取考试列表失败', true); setQExams([]); }
          else { setQExams(((r && r.exams) || []).filter((x) => !/折合/.test(String(x.examName || '')))); if (r && r.teachingSubject) setPickSubject((cur) => (cur === '数学' || !cur) ? r.teachingSubject : cur); }
        } catch (e) { actions.toast('读取考试列表失败：' + String((e && e.message) || e), true); }
        finally { setQLoading(false); }
      }

      async function doLogin() {
        if (loginBusy) return;
        if (!String(lt || '').trim() || !lp) { actions.toast('请填写手机号和密码', true); return; }
        setLoginBusy(true);
        try {
          const r = await actions.postRaw('qitian/login', { account: String(lt || '').trim(), password: lp, remember: !!remember });
          if (!r || !r.ok) { actions.toast('登录失败：' + ((r && r.reason) || ''), true); return; }
          setLoginOpen(false); setLp(''); actions.toast('登录成功');
          setExamModal(true); await loadQExams();
        } catch (e) { actions.toast('登录失败：' + String((e && e.message) || e), true); }
        finally { setLoginBusy(false); }
      }

      return h('div', null,
        h('div', { className: 'wb-head wb-cmp-head' },
          h('div', { className: 'wb-cmp-title' },
            h('button', { type: 'button', className: 'wb-btn ghost', onClick: onBack }, '← 返回'),
            h('h1', null, '各班对比'),
          ),
          h('div', { className: 'wb-cmp-tools' },
            h('button', { type: 'button', className: 'wb-btn primary', disabled: syncing, onClick: syncFromQitian, title: '从已上传的成绩压缩包同步本年级同学科全部班级成绩' },
              syncing ? '同步中…' : '同步成绩'),
            h('button', { type: 'button', className: 'wb-btn', disabled: reportBusy, onClick: generateGradeReport, title: '用当前整年级成绩生成 Word / Excel / PPT 质量分析报告' }, reportBusy ? '正在生成报告…' : '生成质量分析报告 PPT'),
            myReports.map((rep) => h('div', { key: 'rep-' + rep.id, className: 'wb-cmp-report' },
              h('button', {
                type: 'button', className: 'wb-cmp-report-trigger',
                title: rep.title + ' · Word / Excel / PPT 三件套（七、八、九整年级）',
                'aria-haspopup': 'menu', 'aria-expanded': reportMenu === rep.id,
                onClick: () => setReportMenu((v) => v === rep.id ? '' : rep.id),
              },
                h('span', { className: 'wb-cmp-report-ico', 'aria-hidden': 'true' }, '📑'),
                h('span', null, '整年级报告'),
                h('em', null, '已生成'),
                h('span', { className: 'wb-cmp-caret', 'aria-hidden': 'true' }, '▾')),
              reportFile(rep, 'pptx') ? h('button', { type: 'button', className: 'wb-btn primary wb-cmp-act', title: '用 WPS 或系统默认程序打开 PPT 讲评稿', onClick: () => handleReport(rep, 'pptx', false) }, '▶ PPT') : null,
              reportMenu === rep.id ? h('div', { className: 'wb-cmp-report-pop', role: 'menu', onClick: () => setReportMenu('') },
                h('div', { className: 'wb-cmp-pop-head' },
                  h('div', { className: 'wb-cmp-pop-title' }, String(rep.title || '').replace(/-/g, '-\n')),
                  h('div', { className: 'wb-cmp-pop-sub' }, '整年级质量分析报告 · Word / Excel / PPT 三件套')),
                h('div', { className: 'wb-cmp-pop-btns' },
                  reportFile(rep, 'pptx') ? h('button', { type: 'button', role: 'menuitem', className: 'wb-btn primary wb-cmp-popbtn', title: '用 WPS 或系统默认程序打开 PPT 讲评稿', onClick: () => handleReport(rep, 'pptx', false) }, '▶ 打开 PPT', h('span', { className: 'wb-cmp-poptype' }, 'PPTX')) : null,
                  reportFile(rep, 'pptx') ? h('button', { type: 'button', role: 'menuitem', className: 'wb-btn wb-cmp-popbtn', title: '下载 PPT 到本机', onClick: () => handleReport(rep, 'pptx', true) }, '⬇ 下载 PPT', h('span', { className: 'wb-cmp-poptype' }, 'PPTX')) : null,
                  reportFile(rep, 'docx') ? h('button', { type: 'button', role: 'menuitem', className: 'wb-btn wb-cmp-popbtn', title: '用 WPS 或系统默认程序打开 Word 报告', onClick: () => handleReport(rep, 'docx', false) }, '打开 Word', h('span', { className: 'wb-cmp-poptype' }, 'DOCX')) : null,
                  reportFile(rep, 'docx') ? h('button', { type: 'button', role: 'menuitem', className: 'wb-btn wb-cmp-popbtn', title: '下载 Word 报告到本机', onClick: () => handleReport(rep, 'docx', true) }, '下载 Word', h('span', { className: 'wb-cmp-poptype' }, 'DOCX')) : null,
                  reportFile(rep, 'xlsx') ? h('button', { type: 'button', role: 'menuitem', className: 'wb-btn wb-cmp-popbtn', title: '下载 Excel 数据工作簿到本机', onClick: () => handleReport(rep, 'xlsx', true) }, '下载 Excel', h('span', { className: 'wb-cmp-poptype' }, 'XLSX')) : null,
                ),
              ) : null,
            )),
            examName && reports.length && !myReports.length ? h('div', { className: 'wb-cmp-report-empty', title: '当前已生成「' + reports[0].title + '」。生成整年级报告后会自动显示打开/下载按钮。' }, '本场暂无匹配的整年级报告') : null,
          ),
        ),

        h('div', { className: 'wb-panel' },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' } },
            h('div', { style: { fontSize: '12px', color: '#8f959e', flex: '1 1 auto', minWidth: '260px' } },
              '括号内为年级内排名　｜　' + (examName || '未选考试') + ' · ' + cmpSubjectNow
              + '　｜　本地 ' + rows.length + ' 个班有成绩（共 ' + rowClasses.length + ' 个班）'
              + '　｜　' + (examEntries.some((e) => e && e.source === 'uploaded') ? '成绩来自已上传的成绩压缩包 · 同一场考试不重复记录' : (examAuto ? '成绩来自成绩分析 · 自动同步，同一场考试不重复记录' : '成绩来自考试导入'))),
            h('span', { style: { fontSize: '12px', fontWeight: 600, color: '#0F5C65' } }, '对比学科'),
            h('select', { className: 'wb-select', style: { width: '130px', height: '30px', background: '#fff', color: '#1f2329', fontWeight: 600 }, value: pickSubject, onChange: (e) => {
              const v = e.target.value; setPickSubject(v);
              const hitG = examGroups.find((g) => g.label === examName && g.subject === v);
              if (hitG) setExamKey(hitG.key); else actions.toast('本地还没有这场考试的「' + v + '」成绩；已选 ' + v + '，点「同步成绩」从已上传的成绩压缩包导入', false, 3400);
            } }, cmpSubjectChoices.map((s0) => h('option', { key: s0, value: s0 }, s0))),
          ),
          syncMsg ? h('div', { style: { fontSize: '12px', marginBottom: '8px', color: /失败/.test(syncMsg) ? '#b4232c' : '#12808A' } }, syncMsg) : null,

          rows.length ? h('div', null,
            /* ---- 概览指标：一眼看年级整体与班级差距 ---- */
            h('div', { className: 'wb-cmp-kpis' },
              [['参考人数', totalStudents + ' 人'], ['年级均分', String(avgAll)], ['及格率', gradePassRate + '%'], ['低分率', gradeLowRate + '%'], ['优秀率', gradeExcellentRate + '%'], ['班均极差', avgGap + ' 分']].map(([lab, val], i2) => h('div', { key: lab, className: 'wb-cmp-kpi' + (i2 === 1 ? ' main' : '') }, h('b', null, val), h('span', null, lab)))),
            /* ---- 柱状图（全宽，带纵轴刻度） ---- */
            h('div', { style: { position: 'relative', height: '210px', marginTop: '4px', paddingLeft: '40px', paddingBottom: '24px' } },
              ticks.map((v) => h('div', { key: 'g' + v, style: {
                position: 'absolute', left: '40px', right: '0', bottom: (24 + (v / yMax) * 160) + 'px',
                borderTop: v === 0 ? '1px solid #d6dae2' : '1px dashed #eef1f6',
              } },
                h('span', { style: { position: 'absolute', left: '-36px', bottom: '-6px', fontSize: '10px', color: '#a0a6b0' } }, String(v)))),
              h('div', { style: {
                position: 'absolute', left: '40px', right: '0', bottom: (24 + (avgAll / yMax) * 160) + 'px',
                borderTop: '2px dashed #E8505B', zIndex: 1,
              } },
                h('span', { style: { position: 'absolute', left: '6px', top: '-15px', fontSize: '10px', color: '#E8505B', background: '#fff', padding: '0 4px', borderRadius: '4px' } }, '年级平均 ' + avgAll)),
              h('div', { style: { display: 'flex', alignItems: 'flex-end', height: '160px', gap: '10px', paddingRight: '12px' } },
                rows.map((r2) => h('div', { key: r2.id, style: { flex: '1 1 0', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end' } },
                  h('div', { style: { fontSize: '11px', color: '#4a5058', marginBottom: '2px' } }, String(r2.avg)),
                  h('div', { style: { width: '46%', maxWidth: '38px', height: Math.max(4, (r2.avg / yMax) * 160) + 'px', background: r2.color, borderRadius: '3px 3px 0 0' } }),
                ))),
              h('div', { style: { display: 'flex', gap: '10px', paddingRight: '12px', marginTop: '2px' } },
                rows.map((r2) => h('div', { key: r2.id, style: { flex: '1 1 0', textAlign: 'center', fontSize: '11px', color: '#4a5058', lineHeight: 1.3 } }, r2.name))),
            ),
            h('div', { style: { display: 'flex', gap: '16px', fontSize: '11px', color: '#8f959e', margin: '4px 0 12px', paddingLeft: '34px' } },
              h('span', null, '■ 班均分'),
              h('span', { style: { color: '#E8505B' } }, '--- 年级平均 ' + avgAll)),

            /* ---- 明细表（全宽；名次徽标 + 与年级均分差 + 老师标签） ---- */
            h('div', { className: 'wb-cmp-tblwrap' },
              h('table', { className: 'wb-table bordered wb-cmp-table' },
                h('thead', null, h('tr', null, ['班级/老师', '人数', '均分(名)', '距年级均分', '及格率(名)', '低分率(名)'].map((t, ti) => h('th', {
                  style: { width: ['27%', '8%', '14%', '12%', '17%', '17%'][ti], textAlign: ti === 0 ? 'left' : 'center' }, key: t }, t)))),
                h('tbody', null, rows.map((r2, i2) => h('tr', { key: r2.id, className: i2 < 3 ? 'toprow' : '' },
                  h('td', null, h('div', { className: 'wb-cmp-cls' },
                    h('span', { className: 'wb-cmp-rank' + (i2 < 3 ? ' top' : ''), title: '均分排名第 ' + (i2 + 1) + ' 名' }, String(i2 + 1)),
                    h('span', { className: 'wb-dot', style: { background: r2.color } }), h('span', { className: 'wb-cmp-clsname' }, r2.name),
                    r2.teacher ? h('span', { className: 'wb-cmp-teacher', title: '任课教师：' + r2.teacher }, r2.teacher) : h('span', { className: 'wb-cmp-teacher none', title: '成绩包四率表中未匹配到该班任课教师' }, '未匹配老师'))),
                  h('td', { className: 'num', style: { color: '#4a5058' } }, String(r2.count)),
                  h('td', { className: 'num', style: { fontWeight: 700, color: '#1f3b57', fontSize: '13px' } }, h('span', null, String(r2.avg)), h('span', { className: 'wb-cmp-rk', title: '均分排名' }, '(' + rAvg(r2) + ')')),
                  h('td', { className: 'num' }, h('span', { className: 'wb-cmp-delta ' + (r2.avg >= avgAll ? 'up' : 'down') }, fmtDelta(r2.avg - avgAll))),
                  h('td', { className: 'num', style: r2.passRate < 35 ? { color: '#b4232c', fontWeight: 700 } : null }, h('span', null, r2.passRate + '%'), h('span', { className: 'wb-cmp-rk' }, '(第' + rPass(r2) + ')')),
                  h('td', { className: 'num', style: r2.lowRate > 40 ? { color: '#b4232c', fontWeight: 700 } : null }, h('span', null, r2.lowRate + '%'), h('span', { className: 'wb-cmp-rk' }, '(第' + rLow(r2) + ')')),
                ))),
              ),
            ),

            /* ---- 学情分析：比原来更具体，但保持一屏可读 ---- */
            h('div', { className: 'wb-cmp-insight' },
              h('div', { className: 'wb-cmp-insight-head' }, h('b', null, '学情分析'), h('span', null, '按均分 / 及格率 / 低分率 / 优秀率自动生成 · 括号内为年级排名')),
              h('div', { className: 'wb-cmp-insight-row' },
                h('span', { className: 'wb-cmp-insight-tag' }, '年级概况'),
                h('span', null, '参考 ' + totalStudents + ' 人、' + rows.length + ' 个班；年级均分 ' + avgAll + ' 分，及格率 ' + gradePassRate + '%，低分率 ' + gradeLowRate + '%，优秀率(≥85%) ' + gradeExcellentRate + '%。最高 ' + (bestAvgRow ? bestAvgRow.name + ' ' + bestAvgRow.avg + ' 分' : '—') + '，最低 ' + (worstAvgRow ? worstAvgRow.name + ' ' + worstAvgRow.avg + ' 分' : '—') + '，班均极差 ' + avgGap + ' 分。')),
              h('div', { className: 'wb-cmp-insight-row good' },
                h('span', { className: 'wb-cmp-insight-tag' }, '领先班级'),
                h('span', null, '均分前三：' + rows.slice(0, 3).map((x) => x.name + ' ' + x.avg + '（' + fmtDelta(x.avg - avgAll) + '）').join('、') + '；及格率最高：' + bestPass3.map((x) => x.name + ' ' + x.passRate + '%').join('、') + '；低分率最低：' + bestLow3.map((x) => x.name + ' ' + x.lowRate + '%').join('、') + '。')),
              h('div', { className: 'wb-cmp-insight-row warn' },
                h('span', { className: 'wb-cmp-insight-tag' }, '重点关注'),
                h('span', null, '及格率最低：' + worstPass3.map((x) => x.name + ' ' + x.passRate + '%（第' + rPass(x) + '）').join('、') + '；低分率最高：' + worstLow3.map((x) => x.name + ' ' + x.lowRate + '%（第' + rLow(x) + '）').join('、') + '。' + (belowAvgRows.length ? '低于年级均分：' + belowAvgRows.map((x) => x.name + '（' + fmtDelta(x.avg - avgAll) + '）').join('、') + '。' : '各班均不低于年级均分。'))),
              h('div', { className: 'wb-cmp-insight-row' },
                h('span', { className: 'wb-cmp-insight-tag' }, '分层情况'),
                h('span', null, tiers.map((t) => t.name + '（' + t.rows.map((x) => x.name + ' ' + x.avg).join('、') + '）').join('；') + '。')),
              h('div', { className: 'wb-cmp-insight-row tip' },
                h('span', { className: 'wb-cmp-insight-tag' }, '提分建议'),
                h('span', null, '先抓及格率最低的 ' + worstPass3.map((x) => x.name).join('、') + '，优先保基础题、必得分和规范作答；低分率最高的 ' + worstLow3.map((x) => x.name).join('、') + ' 要控低分、抓作业落实与错题订正；均分低于年级的班级可对照领先班级的课堂节奏、当堂检测与分层作业。')),
            ),
          ) : h('div', { className: 'wb-empty', style: { border: 0 } },
            '还没有可对比的成绩。完成一次成绩分析后会自动同步到这里；也可以先上传成绩压缩包，再点右上角「同步成绩」导入整年级同一学科全部班级的成绩。'),
        ),
        examModal ? h(Modal, { title: '选择要分析的考试（七天网络）', onClose: () => setExamModal(false) },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px', padding: '8px 10px', borderRadius: '8px', background: '#F0F8F8', border: '1px solid #B9DEDF' } },
            h('span', { style: { fontSize: '12px', fontWeight: 600, color: '#0F5C65' } }, '导入学科'),
            h('select', { className: 'wb-select', style: { width: '150px', height: '30px', background: '#fff', color: '#1f2329', fontWeight: 600 }, value: pickSubject, onChange: (e) => setPickSubject(e.target.value) }, cmpSubjectChoices.map((s0) => h('option', { key: s0, value: s0 }, s0))),
            h('span', { style: { fontSize: '11.5px', color: '#4a5058' } }, '按七天账号所选考试发布的学科导入，不再固定数学'),
          ),
          qLoading ? h('div', { className: 'wb-note' }, '正在读取七天网络考试列表…')
            : (qExams.length ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '52vh', overflow: 'auto' } },
                qExams.map((ex) => h('div', {
                  key: ex.examGuid,
                  style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 6px', borderBottom: '1px solid rgba(31,35,41,.06)' },
                },
                  h('div', { style: { flex: '1 1 auto', minWidth: 0 } },
                    h('div', { style: { fontSize: '13px', fontWeight: 600 } }, ex.examName),
                    h('div', { style: { fontSize: '11.5px', color: '#8f959e' } },
                      (ex.gradeName || '') + (ex.createdTime ? ' · ' + String(ex.createdTime).slice(0, 10) : '')
                      + (Array.isArray(ex.subjects) && ex.subjects.length ? ' · ' + ex.subjects.join('/') : ''))),
                  h('button', { type: 'button', className: 'wb-mini', onClick: () => importExamFromQitian(ex) }, '导入'),
                )),
              )
              : h('div', { className: 'wb-note' }, '没有读到考试，先确认登录状态')),
          h('div', { className: 'wb-actions' },
            h('button', { type: 'button', className: 'wb-btn', onClick: () => setExamModal(false) }, '关闭'),
          ),
        ) : null,
        loginOpen ? h(Modal, { title: '登录七天网络', onClose: () => setLoginOpen(false) },
          h('div', { style: { fontSize: '12px', color: '#8f959e', marginBottom: '8px' } },
            '从七天网络同步/选择整年级考试前，先登录一次（账号密码只存在本机）。已通过成绩分析自动同步的成绩无需登录即可查看。'),
          h(Field, { label: '手机号' }, h('input', { value: lt, onChange: (e) => setLt(e.target.value), placeholder: '登录七天网络的手机号' })),
          h(Field, { label: '密码' }, h('input', { type: 'password', value: lp, onChange: (e) => setLp(e.target.value), placeholder: '密码' })),
          h('label', { style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', color: '#4a5058', margin: '4px 0 2px' } },
            h('input', { type: 'checkbox', checked: remember, onChange: (e) => setRemember(e.target.checked) }),
            h('span', null, '记住密码（只存本机，下次免登录）'),
          ),
          h('div', { className: 'wb-actions' },
            h('button', { type: 'button', className: 'wb-btn', onClick: () => setLoginOpen(false) }, '稍后'),
            h('button', { type: 'button', className: 'wb-btn primary', disabled: loginBusy, onClick: doLogin },
              loginBusy ? '登录中…' : '登录'),
          ),
        ) : null,
      );
    }

    /* ================= 座位表 ================= */
    function SeatView({ data, actions, onBack }) {
      /* 只显示用户所在的班级（个人资料里勾选的任教班级） */
      const profS = (data.profile || (data.settings && data.settings.profile)) || {};
      const myNamesS = Array.isArray(profS.classes) ? profS.classes.filter(Boolean) : [];
      const classes = myNamesS.length ? (data.classes || []).filter((x) => myNamesS.indexOf(x.name) >= 0) : (data.classes || []);
      const [classId, setClassId] = useState((classes[0] || {}).id || '');
      const cls = classes.find((c) => c.id === classId) || classes[0] || null;
      const seatsRawS = (cls && data.seats && data.seats[cls.id]) || null;
      const seatList = (Array.isArray(seatsRawS) ? seatsRawS : (seatsRawS && typeof seatsRawS === 'object' ? [seatsRawS] : []))
        .slice().sort((a, b) => (Date.parse(b.createdAt || b.at || 0) || 0) - (Date.parse(a.createdAt || a.at || 0) || 0)).slice(0, 5);   /* 最新保存的排前面，最多展示 5 张 */
      const exams = (data.exams || []).filter((e) => cls && e.classId === cls.id);
      const [anStudents, setAnStudents] = useState([]);
      const [anExam, setAnExam] = useState('');
      const [anAt, setAnAt] = useState('');
      const syncedRef = useRef('');
      const [syncBusy, setSyncBusy] = useState(false);
      const [mode, setMode] = useState('menu');
      const [examId, setExamId] = useState('');
      const [students] = useState([]);
      const [cfg, setCfg] = useState({ left: 2, mid: 2, right: 2, rows: 7, teacherDesk: false });
      const [grid, setGrid] = useState([]);
      const [seatId, setSeatId] = useState('');     /* 当前编辑的是哪张已保存座位表（空=新表） */
      const [delAsk, setDelAsk] = useState('');     /* 列表里“确认删除”的那张 id */
      const [pickName, setPickName] = useState('');
      const [pending, setPending] = useState(null);   /* {r, c} 正在搬的座位 */
      const [moveMode, setMoveMode] = useState(true);
      const [addSeat, setAddSeat] = useState(false);
      const [msg, setMsg] = useState('');

      useEffect(() => {
        setMode('menu');
        setSeatId('');
        setGrid([]);
        setPickName('');
        setPending(null);
        setDelAsk('');
        setMsg('');
      }, [classId]);

      async function syncRoster(silent) {
        if (!cls) return;
        setSyncBusy(true);
        try {
          const r = await actions.postRaw('classes/roster/sync', { classId: cls.id });
          if (r && r.ok) {
            if (Array.isArray(r.students)) setAnStudents(r.students);
            setAnExam(String(r.examName || ''));
            setAnAt(String(r.at || ''));
            if (r.changed) await actions.reload();
            if (!silent) actions.toast('名单已同步：' + (r.count || 0) + ' 人' + (r.examName ? '（来自 ' + r.examName + '）' : ''), false, 2000);
            else if (r.changed) actions.toast('已自动同步名单：' + (r.count || 0) + ' 人', false, 1600);
          } else if (!silent) actions.toast('同步失败：' + ((r && r.reason) || '无响应'), true);
        } catch (e) { if (!silent) actions.toast('同步失败：' + String((e && e.message) || e), true); }
        finally { setSyncBusy(false); }
      }

      /* 点击班级 / 分析记录变化（新分析完成）时，自动从该班最近一次成绩分析同步名单 */
      const anaSigS = (data.analyses || []).filter((a) => cls && (a.classId === cls.id || a.className === cls.name)).map((a) => a.id + ':' + a.status + ':' + (a.createdAt || '')).sort().join('|');
      useEffect(() => {
        if (!cls) return;
        const key = cls.id + '|' + anaSigS;
        if (syncedRef.current === key) return;
        syncedRef.current = key;
        setAnStudents([]); setAnExam(''); setAnAt('');
        syncRoster(true);
      }, [cls && cls.id, anaSigS]);

      const roster = (cls && cls.students) || [];
      const rankedAnalysis = anStudents.length ? anStudents.slice().sort((a, b) => b.total - a.total) : [];
      const examStudents = (() => {
        if (examId === 'roster') return [];
        if (!examId && rankedAnalysis.length) return rankedAnalysis.map((x) => ({ name: x.name, score: x.total }));
        const ex = exams.find((e) => e.id === examId);
        return ex ? (ex.students || []).slice().sort((a, b) => b.score - a.score) : [];
      })();
      const pool = examStudents.length ? examStudents.map((s) => s.name) : roster;

      function buildAuto() {
        const names = pool.slice();
        if (!names.length) { setMsg('这个班还没有名单：先去成绩单导入成绩或设置里填名单'); return; }
        const totalCols = Math.max(1, Number(cfg.left) + Number(cfg.mid) + Number(cfg.right));
        const rows = Math.max(1, Number(cfg.rows));
        const g = [];
        for (let r = 0; r < rows; r++) g.push(new Array(totalCols).fill(''));
        /* 成绩从高到低，按列蛇形分配：每列成绩均衡 */
        let idx = 0;
        for (let c = 0; c < totalCols && idx < names.length; c++) {
          const order = c % 2 === 0 ? [...Array(rows).keys()] : [...Array(rows).keys()].reverse();
          for (const r of order) {
            if (idx >= names.length) break;
            g[r][c] = names[idx++];
          }
        }
        if (cfg.teacherDesk) {
          /* 讲台左右各一个座位：主座位排完后，多出来的学生坐到讲台两侧 */
          g.unshift(new Array(totalCols).fill(''));
          if (idx < names.length) g[0][0] = names[idx++];
          if (idx < names.length && totalCols > 1) g[0][totalCols - 1] = names[idx++];
        }
        setGrid(g);
        setMode('grid');
        setMsg('已按成绩排好：' + pool.length + ' 人，' + totalCols + ' 列 × ' + (g.length - (cfg.teacherDesk ? 1 : 0)) + ' 行' + (cfg.teacherDesk ? ' + 讲台两侧 2 座' : ''));
      }

      function buildBlank() {
        const totalCols = Math.max(1, Number(cfg.left) + Number(cfg.mid) + Number(cfg.right));
        const rows = Math.max(1, Number(cfg.rows));
        const g = [];
        for (let r = 0; r < rows; r++) g.push(new Array(totalCols).fill(''));
        if (cfg.teacherDesk) g.unshift(new Array(totalCols).fill(''));
        setGrid(g);
        setMode('grid');
        setMsg('空座位已生成：点右侧名字再点座位即可放人' + (cfg.teacherDesk ? '（讲台左右各一个座位）' : ''));
      }

      function setCell(r, c, v) {
        setGrid((prev) => prev.map((row, ri) => (ri === r ? row.map((x, ci) => (ci === c ? v : x)) : row)));
      }

      /** 点座位：加座 → 插入空位；搬动模式 → 拿起/放下（碰人自动交换） */
      function onSeatClick(r, c) {
        if (addSeat) {
          setGrid((prev) => prev.map((row, ri) => (ri === r ? row.slice(0, c + 1).concat(['']).concat(row.slice(c + 1)) : row)));
          setMsg('已在这里加了一个空座位');
          return;
        }
        if (!moveMode) return;
        if (pending) {
          if (pending.r === r && pending.c === c) { setPending(null); return; }
          const from = grid[pending.r] ? grid[pending.r][pending.c] : '';
          const to = grid[r][c];
          setGrid((prev) => prev.map((row, ri) => row.map((x, ci) => {
            if (ri === pending.r && ci === pending.c) return to || '';
            if (ri === r && ci === c) return from || '';
            return x;
          })));
          setPending(null);
          setMsg(to ? '两人已交换座位' : '已移动');
          return;
        }
        if (grid[r] && grid[r][c]) {
          setPending({ r, c });
          setMsg('已拿起「' + grid[r][c] + '」，点目标座位放下（会交换）');
        }
      }
      function addRow() { setGrid((prev) => prev.concat([new Array(prev[0] ? prev[0].length : 1).fill('')])); }
      function addCol() { setGrid((prev) => prev.map((row) => row.concat(['']))); }
      function delRow() { setGrid((prev) => prev.slice(0, Math.max(1, prev.length - 1))); }
      function delCol() { setGrid((prev) => prev.map((row) => row.slice(0, Math.max(1, row.length - 1)))); }

      function copyNames() {
        const text = grid.map((row) => row.map((x) => x || '空').join('\t')).join('\n');
        try { navigator.clipboard.writeText(text); setMsg('已复制座位表（按行）'); } catch (e) { setMsg('复制失败，请手动选择'); }
      }

      /* 打开某张已保存的座位表继续编辑 */
      function openSeat(rec) {
        if (!rec) return;
        const lay = Array.isArray(rec.layout) ? rec.layout.map((r0) => (Array.isArray(r0) ? r0.slice() : [])) : [];
        if (!lay.length) { setMsg('这张座位表是空的'); return; }
        setSeatId(String(rec.id || ''));
        setGrid(lay);
        setCfg((c0) => ({ ...c0, rows: Math.max(1, lay.length - (rec.teacherDesk ? 1 : 0)), teacherDesk: !!rec.teacherDesk }));
        setPickName(''); setPending(null); setDelAsk(''); setMsg('');
        setMode('grid');
      }

      async function delSeat(id) {
        if (!cls || !id) return;
        try {
          const r = await actions.mutate('seats/delete', { classId: cls.id, id }, '座位表已删除');
          if (r && r.ok === false) actions.toast('删除失败：' + ((r && r.reason) || '无响应'), true);
          if (seatId === String(id)) { setSeatId(''); setGrid([]); setMode('menu'); }
        } catch (e) { actions.toast(String((e && e.message) || e), true); }
        setDelAsk('');
      }

      async function save() {
        if (!cls) return;
        try {
          const r = await actions.mutate('seats/save', { classId: cls.id, id: seatId || '', rows: grid.length, layout: grid, teacherDesk: cfg.teacherDesk }, '');
          if (r && r.ok) {
            if (r.seat && r.seat.id) setSeatId(String(r.seat.id));
            const ev = (r.evicted || []).length;
            actions.toast(ev ? ('座位表已保存（每班最多 5 张，已覆盖最早的 ' + ev + ' 张）') : '座位表已保存', false, 2400);
          } else actions.toast('保存失败：' + ((r && r.reason) || '无响应'), true);
        } catch (e) { actions.toast(String((e && e.message) || e), true); }
      }

      if (!cls) {
        return h('div', null,
          h('div', { className: 'wb-head' },
            
            h('h1', null, '座位表')),
          h('div', { className: 'wb-panel' }, h('div', { className: 'wb-empty', style: { border: 0 } }, '还没有班级。先创建班级，座位表才有学生名单可用。'),
            h('div', { style: { display: 'flex', justifyContent: 'center', marginTop: '8px' } }, h('button', { type: 'button', className: 'wb-btn primary', onClick: () => actions.openProfile && actions.openProfile() }, '打开个人资料创建班级'))));
      }

      const head = h('div', { className: 'wb-head' },
        
        h('h1', null, '座位表'),
        h('span', { className: 'grow' }),
        h('button', { type: 'button', className: 'wb-btn', disabled: syncBusy, onClick: () => { syncedRef.current = ''; syncRoster(false); } }, syncBusy ? '同步中…' : '同步名单'),
      );

      const chips = h('div', { className: 'wb-chips', style: { marginBottom: '10px' } },
        classes.map((c) => h('button', {
          key: c.id, type: 'button', className: 'wb-chip' + (c.id === cls.id ? ' on' : ''),
          onClick: () => setClassId(c.id),
        }, h('span', { className: 'wb-dot', style: { background: c.color } }), c.name, h('span', { className: 'n' }, (c.students || []).length + ' 人'))),
      );

      if (mode === 'menu') {
        const fmtAt = (t0) => String(t0 || '').slice(0, 16).replace('T', ' ') || '—';
        const seatCards = seatList.length
          ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: '12px' } },
              seatList.map((rec) => {
                const lay = Array.isArray(rec.layout) ? rec.layout : [];
                const cols = Math.max(0, ...lay.map((r0) => (Array.isArray(r0) ? r0.length : 0)));
                const filled = lay.reduce((n0, r0) => n0 + (Array.isArray(r0) ? r0.filter(Boolean).length : 0), 0);
                return h('div', { key: rec.id, style: { border: '1px solid #dbe3ec', borderRadius: '12px', padding: '11px 12px', background: '#fff', display: 'flex', flexDirection: 'column', gap: '8px', boxShadow: '0 1px 3px rgba(20,30,60,.05)' } },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
                    h('b', { style: { fontSize: '13px', color: '#1F3B57' } }, '座位表 · ' + fmtAt(rec.at)),
                    h('span', { className: 'wb-note', style: { fontSize: '11.5px' } }, (rec.rows || lay.length) + ' 行 × ' + cols + ' 列 · ' + filled + ' 人' + (rec.teacherDesk ? ' · 讲台前坐人' : ''))),
                  h('div', { style: { background: '#f7f9fc', borderRadius: '8px', padding: '7px 6px', cursor: 'pointer', overflow: 'hidden' }, title: '点击打开这张座位表', onClick: () => openSeat(rec) },
                    h('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } },
                      lay.slice(0, 9).map((row, ri) => h('div', { key: ri, style: { display: 'flex', gap: '3px', justifyContent: 'center' } },
                        row.map((nm, ci) => h('span', { key: ci, style: { flex: '1 1 0', minWidth: 0, textAlign: 'center', fontSize: '10px', lineHeight: '19px', height: '19px', borderRadius: '4px', background: nm ? '#fff' : 'transparent', border: nm ? '1px solid #dbe3ec' : '1px dashed #e6ebf1', color: nm ? '#333a42' : '#c6ccd4', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', padding: '0 1px' } }, nm || '·'))))),
                    lay.length > 9 ? h('div', { style: { textAlign: 'center', fontSize: '10.5px', color: '#9aa3ad', marginTop: '2px' } }, '… 共 ' + lay.length + ' 行，点开看完整') : null),
                  h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
                    h('button', { type: 'button', className: 'wb-btn primary', style: { padding: '4px 12px', fontSize: '12.5px', height: '30px' }, onClick: () => openSeat(rec) }, '打开编辑'),
                    delAsk === rec.id
                      ? h('span', { style: { display: 'inline-flex', gap: '6px', alignItems: 'center' } },
                          h('span', { style: { fontSize: '12px', color: '#C0392B' } }, '确定删除？'),
                          h('button', { type: 'button', className: 'wb-mini', style: { color: '#fff', background: '#C0392B', borderColor: '#C0392B' }, onClick: () => delSeat(rec.id) }, '删除'),
                          h('button', { type: 'button', className: 'wb-mini', onClick: () => setDelAsk('') }, '取消'))
                      : h('button', { type: 'button', className: 'wb-mini', onClick: () => setDelAsk(rec.id) }, '删除'),
                    h('span', { style: { flex: '1 1 auto' } }),
                    h('span', { className: 'wb-note', style: { fontSize: '11px' } }, '编号 ' + String(rec.id || '').slice(-4))));
              }))
          : h('div', { className: 'wb-note', style: { padding: '10px 12px', border: '1px dashed #dbe3ea', borderRadius: '10px', background: '#fafbfd' } }, '还没有保存的座位表：点上面任一项开始排座，排好后点「保存」，就会出现在这里。');
        return h('div', null, head, chips,
          h('div', { className: 'wb-opt' },
            h('button', { type: 'button', className: 'wb-optcard', onClick: () => { setSeatId(''); setGrid([]); setMode('auto'); } },
              h('span', { className: 'big' }, '◱'), '按成绩自动排位',
              h('div', { className: 'wb-note', style: { marginTop: '6px' } }, '选一次考试，按成绩均衡分配到各列')),
            h('button', { type: 'button', className: 'wb-optcard', onClick: () => { setSeatId(''); setGrid([]); setMode('manual'); } },
              h('span', { className: 'big' }, '✋'), '自己排',
              h('div', { className: 'wb-note', style: { marginTop: '6px' } }, '自己定行列，把学生名字摆到座位上')),
          ),
          h('div', { className: 'wb-note', style: { marginTop: '10px' } }, anStudents.length
            ? ('名单已自动同步：' + anStudents.length + ' 人' + (anExam ? '（来自 ' + anExam + ' 的成绩分析' + (anAt ? ' · ' + String(anAt).slice(0, 10) : '') + '）' : '') + '；点上面任一项开始排座')
            : (roster.length ? ('当前名单 ' + roster.length + ' 人' + (syncBusy ? '，正在同步…' : '（还没找到该班的成绩分析记录，先跑一次成绩分析会自动同步）')) : '这个班还没有名单：先到「班级成绩分析」跑一次，这里会自动同步')),
          h('div', { style: { marginTop: '16px' } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' } },
              h('div', { style: { fontSize: '13.5px', fontWeight: 700, color: '#1F3B57' } }, '已保存的座位表'),
              h('span', { className: 'wb-note' }, '每班最多同时保留 5 张；新保存的超过 5 张时，会自动覆盖最早的那张'),
              h('span', { style: { flex: '1 1 auto' } }),
              h('span', { className: 'wb-note', style: { fontWeight: 600, color: seatList.length >= 5 ? '#C2410C' : '#6b7280' } }, seatList.length + ' / 5')),
            seatCards));
      }

      if (mode === 'auto' || mode === 'manual') {
        return h('div', null, head, chips,
          h('div', { className: 'wb-panel' },
            h('div', { className: 'wb-row', style: { gap: '12px', flexWrap: 'wrap' } },
              mode === 'auto' ? h(Field, { label: '按哪次成绩排' }, h('select', {
                className: 'wb-select', value: examId, onChange: (e) => setExamId(e.target.value),
              },
                h('option', { value: '' }, anExam ? ('最近一次分析：' + anExam + '（按成绩）') : '最近一次分析成绩'),
                h('option', { value: 'roster' }, '用班级名单（不按成绩）'),
                exams.map((e) => h('option', { key: e.id, value: e.id }, e.name + '（' + e.date + '）')))) : null,
              h(Field, { label: '讲台前坐人？' }, h('select', {
                className: 'wb-select', value: cfg.teacherDesk ? '1' : '0',
                onChange: (e) => setCfg({ ...cfg, teacherDesk: e.target.value === '1' }),
              }, h('option', { value: '0' }, '讲台前不坐'), h('option', { value: '1' }, '讲台前坐人'))),
            ),
            h('div', { className: 'wb-row', style: { gap: '12px', marginTop: '8px', flexWrap: 'wrap' } },
              h(Field, { label: '左边几列' }, h('input', { type: 'number', min: 0, max: 6, value: cfg.left, onChange: (e) => setCfg({ ...cfg, left: Number(e.target.value) }) })),
              h(Field, { label: '中间几列' }, h('input', { type: 'number', min: 0, max: 6, value: cfg.mid, onChange: (e) => setCfg({ ...cfg, mid: Number(e.target.value) }) })),
              h(Field, { label: '右边几列' }, h('input', { type: 'number', min: 0, max: 6, value: cfg.right, onChange: (e) => setCfg({ ...cfg, right: Number(e.target.value) }) })),
              h(Field, { label: '每列几人' }, h('input', { type: 'number', min: 1, max: 15, value: cfg.rows, onChange: (e) => setCfg({ ...cfg, rows: Number(e.target.value) }) })),
            ),
            msg ? h('div', { className: 'wb-banner', style: { marginTop: '8px' } }, msg) : null,
            h('div', { className: 'wb-actions' },
              h('button', { type: 'button', className: 'wb-btn', onClick: () => setMode('menu') }, '返回'),
              h('button', { type: 'button', className: 'wb-btn primary', onClick: () => { mode === 'auto' ? buildAuto() : buildBlank(); } },
                mode === 'auto' ? '生成座位' : '生成空座位'),
            ),
          ),
        );
      }

      /* 网格编辑 */
      const totalCols = grid[0] ? grid[0].length : 0;
      const seatInput = (r, c) => {
        const name = (grid[r] && grid[r][c]) || '';
        return h('input', {
          key: r + ':' + c,
          className: 'wb-seat' + (name ? ' has' : '')
            + (pending && pending.r === r && pending.c === c ? ' pick' : '')
            + (addSeat ? ' addmode' : ''),
          value: name,
          placeholder: '空',
          onChange: (e) => setCell(r, c, e.target.value),
          onClick: () => {
            if (pickName && !name && !pending) { setCell(r, c, pickName); setPickName(''); return; }
            onSeatClick(r, c);
          },
        });
      };
      return h('div', null, head, chips,
        h('div', { className: 'wb-panel' },
          h('div', { className: 'wb-row', style: { marginBottom: '8px', gap: '8px', flexWrap: 'wrap' } },
            h('button', { type: 'button', className: 'wb-mini', title: '返回上一个页面（座位表列表；未保存的修改会丢失）', onClick: () => { setMode('menu'); } }, '返回'),
            h('span', { className: 'wb-note' }, (seatId ? '正在编辑已保存的座位表　｜　' : '新座位表（未保存）　｜　') + grid.length + ' 行 × ' + totalCols + ' 列｜已填 ' + grid.flat().filter(Boolean).length + ' 人'),
            h('button', { type: 'button', className: 'wb-mini', onClick: addRow }, '＋行'),
            h('button', { type: 'button', className: 'wb-mini', onClick: addCol }, '＋列'),
            h('button', { type: 'button', className: 'wb-mini', onClick: delRow }, '−行'),
            h('button', { type: 'button', className: 'wb-mini', onClick: delCol }, '−列'),
            h('button', { type: 'button', className: 'wb-mini' + (moveMode ? ' on' : ''), onClick: () => setMoveMode(!moveMode) },
              moveMode ? '移动模式：开' : '移动模式：关'),
            h('button', { type: 'button', className: 'wb-mini' + (addSeat ? ' on' : ''), onClick: () => { setAddSeat(!addSeat); setMsg(!addSeat ? '加座模式：点任意座位，会在它右边插入一个空位' : ''); } },
              addSeat ? '加座模式：开' : '＋座位'),
            h('button', { type: 'button', className: 'wb-mini', onClick: copyNames }, '复制名单'),
            h('button', {
              type: 'button', className: 'wb-mini',
              onClick: async () => {
                if (!seatId) { setGrid([]); setMsg(''); setMode('menu'); return; }
                if (typeof window !== 'undefined' && !window.confirm('删除当前这张座位表？')) return;
                try {
                  await actions.mutate('seats/delete', { classId: cls.id, id: seatId }, '座位表已删除');
                  setSeatId(''); setGrid([]); setMode('menu');
                } catch (e) { /* 忽略 */ }
              },
            }, seatId ? '删除此表' : '放弃'),
            h('span', { style: { flex: '1 1 auto' } }),
            h('button', { type: 'button', className: 'wb-btn primary', onClick: save }, '保存'),
          ),
          (!cfg.teacherDesk ? h('div', { style: { textAlign: 'center', marginBottom: '10px' } }, h('div', { className: 'wb-teacherdesk' }, '讲台')) : null),
          h('div', { className: 'wb-seatgrid' },
            grid.map((row, r) => {
              if (cfg.teacherDesk && r === 0) {
                /* 讲台前面坐人：讲台左右两边各一个座位 */
                return h('div', { key: r, className: 'wb-seatrow', style: { alignItems: 'center', justifyContent: 'center', gap: '20px' } },
                  seatInput(0, 0),
                  h('div', { className: 'wb-teacherdesk', style: { margin: 0, minWidth: '150px' } }, '讲台'),
                  seatInput(0, Math.max(0, totalCols - 1)));
              }
              return h('div', { key: r, className: 'wb-seatrow' }, row.map((name, c) => seatInput(r, c)));
            }),
          ),
          h('div', { className: 'wb-row', style: { marginTop: '10px', gap: '6px', flexWrap: 'wrap' } },
            h('span', { className: 'wb-note' }, '未落座名单（点名字 → 再点空座位）：'),
            pool.filter((n) => !grid.flat().includes(n)).slice(0, 60).map((n) => h('button', {
              key: n, type: 'button', className: 'wb-chip' + (pickName === n ? ' on' : ''),
              onClick: () => setPickName(n),
            }, n)),
          ),
          msg ? h('div', { className: 'wb-note', style: { marginTop: '6px' } }, msg) : null,
        ),
      );
    }

    /* ================= 错题库 ================= */
    function BankView({ data, actions, onBack, autoRetest }) {
      const clsById = {};
      for (const c0 of data.classes || []) clsById[c0.id] = c0;
      const all = data.errorBank || [];
      const profB = (data.profile || (data.settings && data.settings.profile)) || {};
      const myNamesB = Array.isArray(profB.classes) ? profB.classes.filter(Boolean) : [];
      const myClasses = myNamesB.length ? (data.classes || []).filter((c0) => myNamesB.indexOf(c0.name) >= 0) : (data.classes || []);
      const [scope, setScope] = useState('');          /* '' 首页 | 'class' | 'grade' */
      const [classId, setClassId] = useState('');
      const [clsAsk, setClsAsk] = useState(false);     /* 班级错题库 → 先弹窗选班级 */
      const [expanded, setExpanded] = useState({});    /* examKey -> true */
      const [openCard, setOpenCard] = useState(null);  /* 当前查看的错题 */
      const [anim, setAnim] = useState(0);
      const goScope = (nextScope, cid) => { setExpanded({}); setOpenCard(null); setScope(nextScope); setClassId(cid || ''); setAnim((x) => x + 1); };
      const clsName = (x) => x.className || ((clsById[x.classId] || {}).name) || '';
      /* 同一场考试可能有多学科错题库：分组键必须带学科，避免数学/语文/英语混在一起。 */
      const bkKey = (b) => String(b.examName || '未命名考试') + '|' + String(b.subject || '数学');
      const examTime = (name) => {
        const dg = String(name || '').replace(/[^0-9]/g, '');
        if (dg.length >= 7) {
          const y = Number(dg.slice(0, 4)); const rest = dg.slice(4);
          let mo = 0; let dd = 0;
          if (rest.length >= 4) { mo = Number(rest.slice(0, 2)); dd = Number(rest.slice(2, 4)); }
          else if (rest.length === 3) { mo = Number(rest.slice(0, 2)); dd = Number(rest.slice(2, 3)); if (!(mo >= 1 && mo <= 12)) { mo = Number(rest.slice(0, 1)); dd = Number(rest.slice(1, 3)); } }
          if (mo >= 1 && mo <= 12 && dd >= 1 && dd <= 31) return Date.UTC(y, mo - 1, dd);
        }
        return 0;
      };
      const shortExam = (name) => {
        let s0 = String(name || '').trim();
        s0 = s0.replace(/^20\d{2}[.\-]?\d{1,2}[.\-]?\d{1,2}/, '').replace(/^20\d{6,8}/, '');
        s0 = s0.replace(/[七八九]年级/, '').replace(/原始分报告/g, '').trim();
        return s0 || '考试';
      };
      const CN_NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

      /* ---------- 错题重组：勾选考试 → A3 横向两栏标准试卷 ---------- */
      const [rt, setRt] = useState(null);
      const rtPapers = data.retestPapers || [];
      const rtClassList = myClasses.filter((c0) => all.some((b) => b.classId === c0.id || b.className === c0.name));
      const shortNM = (nm) => shortExam(nm) || String(nm || '考试');
      const rtOpen = (mode) => {
        const firstCls = (rtClassList[0] || {}).id || '';
        setRt({ mode, classId: mode === 'class' ? firstCls : '', picked: {}, busy: false, err: '' });
      };
      const rtClose = () => setRt((r) => (r && r.busy ? r : null));
      const rtExams = (function () {
        if (!rt) return [];
        const rows = rt.mode === 'class'
          ? all.filter((b) => b.classId === rt.classId || b.className === (clsById[rt.classId] || {}).name)
          : all;
        const mp = new Map();
        for (const b of rows) {
          const key = bkKey(b);
          if (!mp.has(key)) mp.set(key, { key, examName: String(b.examName || '未命名考试'), subject: String(b.subject || '数学'), n: 0, score: 0, classes: new Set(), t: examTime(key) });
          const g = mp.get(key);
          g.n += 1; g.score += Number(b.score) || 0;
          if (clsName(b)) g.classes.add(clsName(b));
        }
        const arr = Array.from(mp.values());
        arr.sort((a, b) => (a.t || 0) - (b.t || 0) || String(a.examName).localeCompare(String(b.examName), 'zh'));
        return arr;
      })();
      const rtPickedKeys = rt ? Object.keys(rt.picked || {}).filter((k) => rtExams.some((e0) => e0.key === k)) : [];
      const rtToggle = (key) => setRt((r) => {
        if (!r) return r;
        const pk = Object.assign({}, r.picked || {});
        if (pk[key]) delete pk[key]; else pk[key] = true;
        return Object.assign({}, r, { picked: pk, err: '' });
      });
      const rtPickAll = (on) => setRt((r) => {
        if (!r) return r;
        const pk = {};
        if (on) rtExams.forEach((e0) => { pk[e0.key] = true; });
        return Object.assign({}, r, { picked: pk, err: '' });
      });
      const rtPickClass = (cid) => setRt((r) => (r ? Object.assign({}, r, { classId: cid, picked: {}, err: '' }) : r));
      async function watchRetestJob(jobId) {
        for (let i = 0; i < 360; i += 1) {
          await new Promise((res) => setTimeout(res, 1500));
          let st = null;
          try { st = await actions.getRaw('analysis/retest/status?id=' + encodeURIComponent(jobId)); } catch (e) { continue; }
          if (!st || !st.ok) {
            if (st && st.ok === false && /不存在/.test(String(st.reason || ''))) { actions.toast('错题重组卷生成任务已丢失：' + st.reason, true, 4000); return; }
            continue;
          }
          if (st.status === 'done' || st.status === 'failed') {
            if (st.status === 'done' && st.paper) {
              try { await actions.reload(); } catch (e) { /* 忽略 */ }
              actions.toast('错题重组卷已生成：' + (st.paper.name || '已放入错题库'), false, 4000);
            } else {
              actions.toast('错题重组卷生成失败：' + (st.reason || '未知原因'), true, 4500);
            }
            return;
          }
        }
        actions.toast('错题重组卷仍在后台生成，完成后可在错题库查看', false, 4000);
      }
      const rtGenerate = async (ev) => {
        if (!rt || rt.busy) return;
        const names = rtPickedKeys;
        if (!names.length) { setRt((r) => Object.assign({}, r, { err: '请先勾选至少一场考试' })); return; }
        const btnRect = ev && ev.currentTarget && ev.currentTarget.getBoundingClientRect ? ev.currentTarget.getBoundingClientRect() : null;
        setRt((r) => Object.assign({}, r, { busy: true, err: '' }));
        try {
          const r = await actions.postRaw('analysis/retest', { scope: rt.mode, classId: rt.mode === 'class' ? rt.classId : '', examKeys: names });
          if (r && r.ok && r.jobId) {
            /* 新后台任务：接口立刻返回，关闭弹窗，不锁页面；轮询只负责完成后通知。 */
            setRt(null);
            actions.toast('错题重组卷已转入后台生成，期间可以继续使用其他功能；完成后会通知你', false, 3200);
            watchRetestJob(r.jobId);
            return;
          }
          if (r && r.ok) {
            actions.toast('已生成：' + ((r.paper && r.paper.name) || '错题重组卷'));
            if (btnRect && actions.burstAt) { try { actions.burstAt(btnRect.left + btnRect.width / 2, btnRect.top + btnRect.height / 2); } catch (eB) { /* 忽略 */ } }
            await actions.reload();
            setRt(null);
          } else {
            setRt((x) => Object.assign({}, x, { busy: false, err: (r && r.reason) || '生成失败' }));
          }
        } catch (e) {
          setRt((x) => Object.assign({}, x, { busy: false, err: String((e && e.message) || e) }));
        }
      };
      /* 首页「一键重测卷 / 生成重测卷」快捷入口：直接打开对应考试的重组弹窗（预选） */
      useEffect(() => {
        if (!autoRetest || !autoRetest.nonce) return;
        /* 回到错题库入口（弹窗只挂在入口页），并预选对应考试 */
        setScope(''); setClassId(''); setExpanded({}); setOpenCard(null); setClsAsk(false);
        if (autoRetest.mode === 'grade') {
          const pk = {};
          all.forEach((b) => { if (b.examName) pk[bkKey(b)] = true; });
          setRt({ mode: 'grade', classId: '', picked: pk, busy: false, err: '' });
        } else if (autoRetest.examName) {
          const cands = all.filter((b) => String(b.examName || '') === String(autoRetest.examName) && (!autoRetest.subject || String(b.subject || '数学') === String(autoRetest.subject)));
          const s0 = (cands[0] && (cands[0].subject || '数学')) || '数学'; const pk = {};
          cands.filter((b) => (b.subject || '数学') === s0).forEach((b) => { pk[bkKey(b)] = true; });
          setRt({ mode: 'class', classId: autoRetest.classId || '', picked: pk, busy: false, err: '' });
        }
      }, [autoRetest && autoRetest.nonce]);

      const rtModal = rt ? h(Modal, { title: rt.mode === 'class' ? '班级错题重组' : '年级错题重组', onClose: rtClose, width: '640px' },
        h('div', { style: { fontSize: '12.5px', color: '#5a6472', lineHeight: 1.7, marginBottom: '10px' } },
          (rt.mode === 'class' ? '先选班级，再勾选要重组的考试；' : '勾选要重组的考试；')
          + '数学：调用原卷裁图，按 A3 横向两栏标准试卷重排；语文/英语/物理/化学/道法/历史：用同类型变式题组生成学科重测卷。同一份卷请只勾选同一学科（不同学科会自动拒绝，避免混卷）。'),
        rt.mode === 'class' ? h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' } },
          rtClassList.length ? rtClassList.map((c0) => h('button', { key: c0.id, type: 'button', onClick: () => rtPickClass(c0.id), style: { padding: '6px 14px', borderRadius: '999px', border: '1px solid ' + (rt.classId === c0.id ? '#12808A' : '#dbe3ec'), background: rt.classId === c0.id ? '#12808A' : '#fff', color: rt.classId === c0.id ? '#fff' : '#333', fontSize: '12.5px', cursor: 'pointer' } }, c0.name + '（' + all.filter((b) => b.classId === c0.id || b.className === c0.name).length + ' 题）'))
            : h('span', { className: 'wb-note' }, '还没有带错题的班级')) : null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' } },
          h('b', { style: { fontSize: '12.5px', color: '#1F3B57' } }, '选择要重组的考试（可多选）'),
          h('span', { style: { fontSize: '12px', color: '#8f959e' } }, '共 ' + rtExams.length + ' 场'),
          h('span', { style: { flex: '1 1 auto' } }),
          h('button', { type: 'button', className: 'wb-mini', onClick: () => rtPickAll(true) }, '全选'),
          h('button', { type: 'button', className: 'wb-mini', onClick: () => rtPickAll(false) }, '清空')),
        rtExams.length ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '7px', maxHeight: '40vh', overflow: 'auto', padding: '2px' } },
          rtExams.map((e0) => h('div', { key: e0.key, className: 'wb-rt-exam' + (rt.picked[e0.key] ? ' on' : ''), onClick: () => rtToggle(e0.key) },
            h('input', { type: 'checkbox', checked: !!rt.picked[e0.key], readOnly: true }),
            h('span', { className: 't' }, e0.examName + (e0.subject && e0.subject !== '数学' ? ' · ' + e0.subject : '')),
            h('span', { className: 'm' }, e0.n + ' 题 · 满分 ' + (Math.round(e0.score * 10) / 10) + ' 分' + (rt.mode === 'grade' && e0.classes.size ? ' · ' + Array.from(e0.classes).join('、') : '')))))
          : h('div', { className: 'wb-todo-empty', style: { padding: '16px' } }, '这个范围里还没有错题，先完成一次成绩分析'),
        rt.err ? h('div', { style: { marginTop: '8px', fontSize: '12.5px', color: '#b4232c' } }, rt.err) : null,
        h('div', { className: 'wb-rt-foot' },
          h('span', { className: 'cnt' }, '已选 ' + rtPickedKeys.length + ' 场 / ' + rtExams.length + ' 场'),
          h('button', { type: 'button', className: 'wb-btn', onClick: rtClose }, '取消'),
          h('button', { type: 'button', className: 'wb-btn primary', disabled: rt.busy || !rtPickedKeys.length, onClick: (e) => rtGenerate(e) }, rt.busy ? '正在排版 A3 两栏试卷…' : '生成错题重组卷')),
        rt.busy ? h('div', { className: 'wb-note', style: { marginTop: '8px', fontSize: '11.5px' } }, '正在提交到后台，马上就好；提交后窗口会关闭，生成会在后台继续，你可以去做别的事。') : null,
      ) : null;

      /* ---------- 入口页：年级错题库 / 班级错题库 ---------- */
      if (!scope) {
        const classGroups = new Map();
        for (const b of all) { const cid = String(b.classId || ''); if (!classGroups.has(cid)) classGroups.set(cid, []); classGroups.get(cid).push(b); }
        const exAll = new Set(all.map((b) => String(b.examName || '未命名考试')));
        return h('div', null,
          h('div', { className: 'wb-head' },
            h('button', { type: 'button', className: 'wb-btn ghost', onClick: onBack }, '← 返回'),
            h('h1', null, '错题库')),
          h('div', { className: 'wb-opt', style: { marginBottom: '10px' } },
            h('button', { type: 'button', className: 'wb-optcard', onClick: () => goScope('grade', '') },
              h('span', { className: 'big' }, '级'), '年级错题库',
              h('div', { className: 'wb-note', style: { marginTop: '4px' } }, exAll.size ? (exAll.size + ' 场考试 · ' + all.length + ' 题 · 跨班汇总，点击进入') : '跨班汇总 · 点击进入')),
            h('button', { type: 'button', className: 'wb-optcard', onClick: () => setClsAsk(true) },
              h('span', { className: 'big' }, '班'), '班级错题库',
              h('div', { className: 'wb-note', style: { marginTop: '4px' } }, classGroups.size ? (classGroups.size + ' 个班有错题 · 共 ' + all.length + ' 题 · 点击选择班级') : '本班失分题 · 点击选择班级'))),
          h('div', { className: 'wb-note', style: { marginTop: '6px' } }, '按考试查看错题库：点考试后面的「展开」看错题卡片，点卡片看大图与详情；同一场考试多次分析只保留一份错题库。'),
          h('div', { style: { marginTop: '16px', paddingTop: '14px', borderTop: '1px dashed #e4eaf1' } },
            h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' } },
              h('b', { style: { fontSize: '13.5px', color: '#1F3B57' } }, '错题重组'),
              h('span', { style: { fontSize: '11.5px', color: '#8f959e' } }, '勾选考试 → 调用错题原卷裁图 → 自动排成 A3 横向两栏标准试卷（分题型、重新编号、留答题空白）')),
            h('div', { className: 'wb-rt-row' },
              h('button', { type: 'button', className: 'wb-rt-btn', onClick: () => rtOpen('class') },
                h('span', { className: 'ic' }, '🧩'),
                h('span', null, h('b', null, '班级错题重组'), h('span', null, '选班级 → 勾选该班考试 → 生成重组卷'))),
              h('button', { type: 'button', className: 'wb-rt-btn alt', onClick: () => rtOpen('grade') },
                h('span', { className: 'ic' }, '🧩'),
                h('span', null, h('b', null, '年级错题重组'), h('span', null, '勾选年级各场考试 → 跨班汇总生成重组卷')))),
            rtPapers.length ? h('div', { style: { marginTop: '12px' } },
              h('div', { style: { fontSize: '12.5px', fontWeight: 600, color: '#1F3B57', marginBottom: '6px' } }, '已生成的错题重组卷'),
              h('div', { className: 'wb-rt-list' }, rtPapers.slice(0, 8).map((pp) => h('div', { key: pp.id, className: 'wb-rt-item' },
                h('span', { style: { width: '8px', height: '8px', borderRadius: '50%', background: pp.scope === 'class' ? '#4C7DF0' : '#12808A', flex: '0 0 auto' } }),
                h('span', { className: 'nm' }, (pp.scope === 'class' ? (pp.className || '班级') : '年级') + '错题重组卷 · ' + (pp.subject && pp.subject !== '数学' ? pp.subject + ' · ' : '') + (pp.examNames || []).map(shortNM).join(' + ')),
                h('span', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginLeft: 'auto' } },
                  h('button', { type: 'button', className: 'wb-mini', onClick: async () => { try { const r = await actions.postRaw('open', { path: pp.path }); if (!r || !r.ok) actions.toast((r && r.reason) || '打开失败', true, 2400); } catch (e) { actions.toast(String((e && e.message) || e), true); } } }, '打开'),
                  h('button', { type: 'button', className: 'wb-mini', onClick: () => saveFile(pp.path, pp.name || '错题重组卷.docx') }, '下载 Word'),
                  pp.pdfPath ? h('button', { type: 'button', className: 'wb-mini', onClick: () => saveFile(pp.pdfPath, pp.pdfName || '错题重组卷.pdf') }, '下载 PDF') : null,
                  h('button', { type: 'button', className: 'wb-mini', onClick: async () => { if (!window.confirm('删除这份错题重组卷？')) return; try { const r = await actions.postRaw('retest/delete', { id: pp.id }); if (r && r.ok) { await actions.reload(); actions.toast('已删除', false, 1000); } else actions.toast((r && r.reason) || '删除失败', true); } catch (e) { actions.toast(String((e && e.message) || e), true); } } }, '删除')),
                h('span', { className: 'meta' }, '共 ' + (pp.count || 0) + ' 题 · 满分 ' + (pp.totalScore || 0) + ' 分 · ' + (pp.pages || 0) + ' 页 · ' + fmtTime(pp.at || '') + ' · ' + (pp.name || '')))))
            ) : null),
          clsAsk ? h(Modal, { title: '查看哪个班级的错题库？', onClose: () => setClsAsk(false), width: '480px' },
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
              myClasses.map((c0) => {
                const list0 = all.filter((b) => b.classId === c0.id || b.className === c0.name);
                const exN = new Set(list0.map((b) => b.examName)).size;
                return h('button', { key: c0.id, type: 'button', onClick: () => { setClsAsk(false); goScope('class', c0.id); },
                  style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 14px', borderRadius: '12px', border: '1px solid #dbe3ec', background: '#fff', cursor: 'pointer', textAlign: 'left' } },
                  h('span', { style: { width: '10px', height: '10px', borderRadius: '50%', background: c0.color || '#4C7DF0', flex: '0 0 auto' } }),
                  h('b', { style: { fontSize: '14px', color: '#1F3B57' } }, c0.name),
                  h('span', { className: 'wb-note', style: { fontSize: '12px' } }, exN ? (exN + ' 场考试 · ' + list0.length + ' 题') : '还没有错题库'),
                  h('span', { style: { marginLeft: 'auto', color: '#12808A', fontSize: '12.5px' } }, '进入 →'));
              }),
              myClasses.length ? null : h('div', { className: 'wb-note' }, '还没有任教班级。', h('button', { type: 'button', className: 'lnk', style: { border: 0, background: 'transparent', cursor: 'pointer', font: 'inherit' }, onClick: () => { setClsAsk(false); if (actions.openProfile) actions.openProfile(); } }, '打开个人资料创建/选择')),
              h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: '4px' } },
                h('button', { type: 'button', className: 'wb-btn', onClick: () => setClsAsk(false) }, '取消')))) : null,
          rtModal);
      }

      /* ---------- 某班 / 年级 的考试错题库列表 ---------- */
      const curCls = clsById[classId] || {};
      const rows0 = all.filter((b) => scope === 'grade' || b.classId === classId || b.className === curCls.name);
      const examMap = new Map();
      for (const b of rows0) {
        const key = bkKey(b);
        if (!examMap.has(key)) examMap.set(key, { key, examName: String(b.examName || '未命名考试'), subject: String(b.subject || '数学'), items: [], classes: new Set(), t: examTime(key) });
        const g = examMap.get(key);
        g.items.push(b);
        if (clsName(b)) g.classes.add(clsName(b));
      }
      const exams = Array.from(examMap.values());
      /* 同一场考试多次分析：同班同题号只保留最新一条（按 createdAt 新者），不重复建错题库 */
      for (const g of exams) {
        const byNo = new Map();
        for (const b of g.items) {
          const k1 = String(b.classId || clsName(b)) + '|' + String(b.no);
          const prev = byNo.get(k1);
          if (!prev || String(b.createdAt || '') >= String(prev.createdAt || '')) byNo.set(k1, b);
        }
        g.items = Array.from(byNo.values()).sort((a, b) => {
          const na = parseInt(String(a.no), 10); const nb = parseInt(String(b.no), 10);
          if (!isNaN(na) && !isNaN(nb) && na !== nb) return na - nb;
          return String(a.no).localeCompare(String(b.no), 'zh');
        });
        if (!g.t) g.t = Date.parse((g.items[0] && g.items[0].createdAt) || 0) || 0;
      }
      exams.sort((a, b) => (a.t || 0) - (b.t || 0) || String(a.examName).localeCompare(String(b.examName), 'zh'));
      const shownExams = exams.slice(-5);   /* 最近的 5 场 */
      const titleTxt = scope === 'grade' ? '年级错题库' : ('班级错题库' + (curCls.name ? ' · ' + curCls.name : ''));
      const backTo = () => { setExpanded({}); setOpenCard(null); setScope(''); setClassId(''); setAnim((x) => x + 1); };
      const toggle = (k) => setExpanded((m) => Object.assign({}, m, { [k]: !m[k] }));

      return h('div', null,
        h('div', { className: 'wb-head' },
          h('button', { type: 'button', className: 'wb-btn ghost', onClick: backTo }, '← 错题库'),
          h('h1', null, titleTxt),
          h('span', { className: 'grow' }),
          h('span', { className: 'wb-note' }, shownExams.reduce((s, g) => s + g.items.length, 0) + ' 题' + (exams.length > 5 ? '（最近 5 场）' : ''))),
        h('div', { key: 'bk' + anim, style: { animation: 'wbPageInA .24s ease both', display: 'flex', flexDirection: 'column', gap: '12px' } },
          shownExams.length ? shownExams.map((g, gi) => {
            const open = !!expanded[g.key];
            const no = CN_NUM[gi] || String(gi + 1);
            const meta = [scope === 'grade' && g.classes.size ? Array.from(g.classes).join('、') : (curCls.name || ''), g.items.length + ' 题', g.t ? new Date(g.t).toISOString().slice(0, 10) : ''].filter(Boolean).join(' · ');
            return h('div', { key: g.key, style: { background: '#fff', border: '1px solid #e7ebf0', borderRadius: '14px', padding: '14px 16px', boxShadow: '0 2px 10px rgba(15,23,42,.04)' } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
                h('b', { style: { fontSize: '19px', color: '#1F3B57', letterSpacing: '.5px' } }, no + '、' + shortExam(g.examName) + (g.subject && g.subject !== '数学' ? ' · ' + g.subject : '') + '错题库'),
                h('span', { className: 'wb-note', style: { fontSize: '12px' } }, meta),
                h('span', { style: { flex: '1 1 auto' } }),
                h('button', { type: 'button', onClick: () => toggle(g.key), style: { padding: '6px 14px', borderRadius: '9px', border: '1px solid ' + (open ? '#12808A' : '#d9dde3'), background: open ? '#12808A' : '#fff', color: open ? '#fff' : '#1f2329', cursor: 'pointer', fontSize: '13px', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '6px', transition: 'all .16s ease' } },
                  open ? '收起 ▴' : '展开 ▾')),
              open ? h('div', { key: 'ex' + g.key, style: { marginTop: '12px', animation: 'wbPageInA .22s ease both' } },
                h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '10px' } },
                  g.items.map((b) => {
                    const imgUrl = (b.id && b.image) ? (API + 'bank/image?id=' + encodeURIComponent(b.id)) : '';
                    return h('button', { key: b.id, type: 'button', onClick: () => setOpenCard(b), title: '点击查看错题详情',
                      style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px', borderRadius: '12px', border: '1px solid #e4eaf1', background: '#fbfcfe', cursor: 'pointer', textAlign: 'left', transition: 'all .16s ease' } },
                      h('div', { style: { height: '128px', borderRadius: '8px', background: '#fff', border: '1px solid #eef2f6', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' } },
                        imgUrl ? h('img', { src: imgUrl, alt: '第' + b.no + '题', loading: 'lazy', onError: (e) => { try { e.currentTarget.style.display = 'none'; const nx = e.currentTarget.nextSibling; if (nx && nx.style) nx.style.display = 'inline'; } catch (e2) { /* 忽略 */ } }, style: { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', display: 'block' } }) : null,
                        h('span', { className: 'wb-note', style: { fontSize: '11.5px', display: imgUrl ? 'none' : 'inline' } }, b.textKind === 'info' ? '学科错题 · 见详情' : '暂无裁图')),
                      h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 } },
                        h('span', { style: { flex: '0 0 auto', fontSize: '11.5px', padding: '1px 7px', borderRadius: '999px', background: '#E6F4F1', color: '#12808A', fontWeight: 600 } }, '第' + b.no + '题'),
                        h('span', { style: { fontSize: '12px', color: '#1f2329', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, b.topic || '未标注知识点')),
                      h('div', { style: { display: 'flex', gap: '8px', fontSize: '11.5px', color: '#6b7280', flexWrap: 'wrap' } },
                        h('span', null, '得分率 ' + (Math.round((Number(b.rate) || 0) * 1000) / 10) + '%'),
                        h('span', null, '均分 ' + String(b.avg)),
                        h('span', null, '零分 ' + String(b.zeroCount) + ' 人'),
                        scope === 'grade' && clsName(b) ? h('span', null, clsName(b)) : null));
                  }))) : null);
          }) : h('div', { className: 'wb-empty' }, scope === 'grade' ? '还没有任何考试的错题库：先到「班级成绩分析」跑一次，错题库会自动同步。' : '这个班还没有错题库：先跑一次成绩分析，错题库会自动同步到这里。'),
          shownExams.length < exams.length ? h('div', { className: 'wb-note' }, '只展示最近 5 场考试；更早的错题库可在「班级成绩分析」的历史分析里查看。') : null),
        /* 错题大图/详情弹窗 */
        openCard ? h('div', { onClick: () => setOpenCard(null), style: { position: 'fixed', inset: 0, background: 'rgba(15,23,42,.62)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '14px' } },
          h('div', { onClick: (e) => e.stopPropagation(), style: { background: '#fff', borderRadius: '14px', width: 'min(560px, 92vw)', maxHeight: '88vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 24px 70px rgba(0,0,0,.4)' } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '9px 12px', borderBottom: '1px solid #eef2f6', flexWrap: 'wrap' } },
              h('b', { style: { fontSize: '13.5px', color: '#1F3B57' } }, '第' + openCard.no + '题 · ' + (openCard.topic || '未标注知识点')),
              h('span', { className: 'wb-note', style: { fontSize: '12px' } }, (clsName(openCard) ? clsName(openCard) + ' · ' : '') + (openCard.examName || '') + ' · 得分率 ' + (Math.round((Number(openCard.rate) || 0) * 1000) / 10) + '% · 均分 ' + String(openCard.avg) + ' · 零分 ' + String(openCard.zeroCount) + ' 人'),
              h('span', { style: { flex: '1 1 auto' } }),
              openCard.image ? h('button', { type: 'button', className: 'wb-mini', onClick: () => { try { window.open(API + 'bank/image?id=' + encodeURIComponent(openCard.id), '_blank', 'noopener'); } catch (e) { /* 忽略 */ } } }, '看大图') : null,
                h('button', { type: 'button', className: 'wb-btn', style: { padding: '3px 10px', fontSize: '12px' }, onClick: () => setOpenCard(null) }, '关闭')),
            h('div', { style: { overflow: 'auto', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '8px' } },
              h('div', { style: { background: '#f7f9fc', borderRadius: '10px', padding: '6px', display: 'flex', justifyContent: 'center', alignItems: 'center' } },
                openCard.image ? h('img', { src: API + 'bank/image?id=' + encodeURIComponent(openCard.id), alt: '第' + openCard.no + '题错题裁图', title: '点击看大图（新窗口）', onClick: (e) => { e.stopPropagation(); try { window.open(API + 'bank/image?id=' + encodeURIComponent(openCard.id), '_blank', 'noopener'); } catch (e2) { /* 忽略 */ } }, onError: (e) => { try { e.currentTarget.style.display = 'none'; const nx = e.currentTarget.nextSibling; if (nx && nx.style) nx.style.display = 'inline'; } catch (e2) { /* 忽略 */ } }, style: { maxWidth: 'min(100%, 420px)', maxHeight: '140px', objectFit: 'contain', borderRadius: '6px', background: '#fff', display: 'block', margin: '0 auto', cursor: 'zoom-in' } }) : null,
                h('span', { className: 'wb-note', style: { display: openCard.image ? 'none' : 'inline' } }, openCard.textKind === 'info' ? '非数学学科错题：无原卷裁图；题干请对照原卷，下方为该题准确信息' : '这道题没有裁图文件')),
              openCard.ocr ? h('div', { style: { background: '#fbfcfe', border: '1px solid #eef2f6', borderRadius: '9px', padding: '7px 9px' } },
                h('div', { style: { fontSize: '11.5px', color: '#6b7280', marginBottom: '3px' } }, openCard.textKind === 'info' ? '题目信息（题号/板块/题型/得分率/失分学生；非原卷题干）' : '题干（原卷 OCR 文字，供参考；以裁图为准）'),
                h('div', { style: { fontSize: '12px', lineHeight: 1.65, color: '#2c3440', whiteSpace: 'pre-wrap', maxHeight: '108px', overflow: 'auto' } }, openCard.ocr)) : null,
              h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
                h('span', { className: 'wb-note', style: { fontSize: '11px', lineHeight: 1.5 } }, '来源：' + (openCard.dir || '最近一次分析') + '（同场考试多次分析只保留最新一份错题库）'),
                h('span', { style: { flex: '1 1 auto' } }),
                h('button', { type: 'button', className: 'wb-mini', onClick: async () => { if (typeof window !== 'undefined' && !window.confirm('从错题库删除第' + openCard.no + '题？\n会同时删除这道题的卡片记录、题库文件和索引，删除后自动同步不会再把它加回来。')) return; try { const r = await actions.postRaw('bank/delete', { id: openCard.id }); if (!r || !r.ok) { actions.toast((r && r.reason) || '删除失败，请刷新后重试', true, 3600); return; } await actions.reload(); actions.toast('已删除第' + openCard.no + '题：卡片记录与题库文件已清理', false, 2800); setOpenCard(null); } catch (e) { actions.toast('删除失败：' + String((e && e.message) || e), true, 3600); } } }, '从错题库删除'))))) : null);
    }

    /* 用户提供「教师头像最终版.zip」的 20 张学科×男/女头像（压缩为 320px WebP），由后端只读白名单接口提供。 */
    const TEACHER_AVATAR_GROUPS = [['chinese','语文'],['math','数学'],['english','英语'],['physics','物理'],['chemistry','化学'],['biology','生物'],['geography','地理'],['music','音乐'],['art','美术'],['pe','体育']];
    const TEACHER_AVATARS = TEACHER_AVATAR_GROUPS.flatMap(([code, subject]) => [
      { id: 'teacher-' + code + '-m', subject, gender: '男', label: subject + ' · 男老师' },
      { id: 'teacher-' + code + '-f', subject, gender: '女', label: subject + ' · 女老师' },
    ]);
    const TEACHER_AVATAR_BY_ID = Object.fromEntries(TEACHER_AVATARS.map((a) => [a.id, a]));
    function defaultTeacherAvatar(subject) {
      const s = String(subject || '');
      const hit = TEACHER_AVATAR_GROUPS.find(([, label]) => s.indexOf(label) >= 0);
      return hit ? ('teacher-' + hit[0] + '-m') : 'teacher-math-m';
    }
    function Avatar({ id, size }) {
      const s = Number(size) || 36;
      const avId = String(id || '');
      if (/^data:image\/(png|jpeg|webp);base64,/i.test(avId)) {
        return h('img', { className: 'wb-avatar wb-avatar-img', src: avId, width: s, height: s, alt: '自定义头像', draggable: false });
      }
      const ta = TEACHER_AVATAR_BY_ID[avId];
      if (ta) {
        return h('img', { className: 'wb-avatar wb-avatar-img', src: API + 'avatar/builtin?id=' + encodeURIComponent(avId) + '&v=png32-20261226', width: s, height: s, alt: ta.label, draggable: false });
      }
      const bg = { cat: '#FFE7C2', bear: '#E8D3B9', fox: '#FFD9C0', panda: '#EDEFF3', rabbit: '#F3E3F1', penguin: '#DDE8F5' };
      const ink = '#3A3F46';
      const bgc = bg[id] || bg.cat;
      if (id === 'bear') {
        return h('svg', { className: 'wb-avatar', width: s, height: s, viewBox: '0 0 64 64' },
          h('circle', { cx: 32, cy: 32, r: 30, fill: bgc }),
          h('circle', { cx: 18, cy: 18, r: 8, fill: '#B98A5E' }), h('circle', { cx: 46, cy: 18, r: 8, fill: '#B98A5E' }),
          h('circle', { cx: 32, cy: 34, r: 17, fill: '#C98F5E' }),
          h('ellipse', { cx: 32, cy: 42, rx: 10, ry: 8, fill: '#F3DCC2' }),
          h('circle', { cx: 25, cy: 31, r: 2.4, fill: ink }), h('circle', { cx: 39, cy: 31, r: 2.4, fill: ink }),
          h('ellipse', { cx: 32, cy: 38, rx: 3, ry: 2.2, fill: ink }),
          h('path', { d: 'M32 40 q3 3 6 1', stroke: ink, strokeWidth: 1.6, fill: 'none', strokeLinecap: 'round' }));
      }
      if (id === 'fox') {
        return h('svg', { className: 'wb-avatar', width: s, height: s, viewBox: '0 0 64 64' },
          h('circle', { cx: 32, cy: 32, r: 30, fill: bgc }),
          h('path', { d: 'M14 20 L20 6 L30 16 Z', fill: '#F08A3C' }), h('path', { d: 'M50 20 L44 6 L34 16 Z', fill: '#F08A3C' }),
          h('circle', { cx: 32, cy: 34, r: 16, fill: '#F79A4E' }),
          h('path', { d: 'M32 48 q-8 -6 -8 -12 q8 2 8 12 q0 -10 8 -12 q0 6 -8 12', fill: '#FFF3E6' }),
          h('circle', { cx: 26, cy: 30, r: 2.4, fill: ink }), h('circle', { cx: 38, cy: 30, r: 2.4, fill: ink }),
          h('circle', { cx: 32, cy: 41, r: 2.4, fill: ink }));
      }
      if (id === 'panda') {
        return h('svg', { className: 'wb-avatar', width: s, height: s, viewBox: '0 0 64 64' },
          h('circle', { cx: 32, cy: 32, r: 30, fill: bgc }),
          h('circle', { cx: 17, cy: 17, r: 9, fill: '#2E3238' }), h('circle', { cx: 47, cy: 17, r: 9, fill: '#2E3238' }),
          h('circle', { cx: 32, cy: 34, r: 18, fill: '#FFFFFF' }),
          h('ellipse', { cx: 24, cy: 31, rx: 6, ry: 7, fill: '#2E3238', transform: 'rotate(-15 24 31)' }),
          h('ellipse', { cx: 40, cy: 31, rx: 6, ry: 7, fill: '#2E3238', transform: 'rotate(15 40 31)' }),
          h('circle', { cx: 24, cy: 31, r: 2.2, fill: '#fff' }), h('circle', { cx: 40, cy: 31, r: 2.2, fill: '#fff' }),
          h('ellipse', { cx: 32, cy: 42, rx: 2.6, ry: 2, fill: ink }));
      }
      if (id === 'rabbit') {
        return h('svg', { className: 'wb-avatar', width: s, height: s, viewBox: '0 0 64 64' },
          h('circle', { cx: 32, cy: 32, r: 30, fill: bgc }),
          h('ellipse', { cx: 23, cy: 14, rx: 5, ry: 13, fill: '#F6D7EE' }), h('ellipse', { cx: 41, cy: 14, rx: 5, ry: 13, fill: '#F6D7EE' }),
          h('circle', { cx: 32, cy: 36, r: 16, fill: '#FFF8FD' }),
          h('circle', { cx: 26, cy: 34, r: 2.2, fill: ink }), h('circle', { cx: 38, cy: 34, r: 2.2, fill: ink }),
          h('ellipse', { cx: 32, cy: 41, rx: 2.4, ry: 1.8, fill: '#E57FA8' }));
      }
      if (id === 'penguin') {
        return h('svg', { className: 'wb-avatar', width: s, height: s, viewBox: '0 0 64 64' },
          h('circle', { cx: 32, cy: 32, r: 30, fill: bgc }),
          h('ellipse', { cx: 32, cy: 34, rx: 16, ry: 18, fill: '#2F3A4A' }),
          h('ellipse', { cx: 32, cy: 38, rx: 10, ry: 13, fill: '#FFFFFF' }),
          h('circle', { cx: 27, cy: 30, r: 2.2, fill: '#2F3A4A' }), h('circle', { cx: 37, cy: 30, r: 2.2, fill: '#2F3A4A' }),
          h('path', { d: 'M32 33 l5 3 -5 3 -5 -3 z', fill: '#F5A623' }));
      }
      /* cat 默认 */
      return h('svg', { className: 'wb-avatar', width: s, height: s, viewBox: '0 0 64 64' },
        h('circle', { cx: 32, cy: 32, r: 30, fill: bgc }),
        h('path', { d: 'M15 24 L18 8 L32 17 Z', fill: '#F0A85C' }), h('path', { d: 'M49 24 L46 8 L32 17 Z', fill: '#F0A85C' }),
        h('circle', { cx: 32, cy: 35, r: 16, fill: '#F7BE7A' }),
        h('circle', { cx: 26, cy: 32, r: 2.6, fill: ink }), h('circle', { cx: 38, cy: 32, r: 2.6, fill: ink }),
        h('path', { d: 'M32 38 l-3 2 h6 z', fill: '#E8798B' }),
        h('path', { d: 'M26 42 q6 5 12 0', stroke: ink, strokeWidth: 1.6, fill: 'none', strokeLinecap: 'round' }),
        h('path', { d: 'M15 36 h8 M15 40 h8 M41 36 h8 M41 40 h8', stroke: '#C98A4B', strokeWidth: 1.2 }));
    }
    function avatarFileToDataUrl(file) {
      return new Promise((resolve, reject) => {
        if (!file || !/^image\/(png|jpeg|webp)$/i.test(String(file.type || ''))) { reject(new Error('仅支持 JPG、PNG 或 WebP 图片')); return; }
        if (file.size > 15 * 1024 * 1024) { reject(new Error('图片超过 15MB，请先换小一点的照片')); return; }
        const fr = new FileReader();
        fr.onerror = () => reject(new Error('图片读取失败，请重试'));
        fr.onload = () => {
          const img = new Image();
          img.onerror = () => reject(new Error('这张图片打不开，请换 JPG/PNG/WebP 格式'));
          img.onload = () => {
            try {
              const iw = Number(img.naturalWidth || img.width) || 0;
              const ih = Number(img.naturalHeight || img.height) || 0;
              const side = Math.min(iw, ih);
              if (side < 32) { reject(new Error('图片分辨率太小，请换一张清晰些的照片')); return; }
              const canvas = document.createElement('canvas');
              canvas.width = 320; canvas.height = 320;
              const ctx = canvas.getContext('2d');
              if (!ctx) { reject(new Error('浏览器不支持图片处理')); return; }
              ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
              ctx.drawImage(img, (iw - side) / 2, (ih - side) / 2, side, side, 0, 0, 320, 320);
              let dataUrl = canvas.toDataURL('image/webp', 0.86);
              if (!/^data:image\/(png|jpeg|webp);base64,/i.test(dataUrl)) dataUrl = canvas.toDataURL('image/jpeg', 0.84);
              if (dataUrl.length > 900 * 1024) { reject(new Error('图片压缩后仍然太大，请换一张更小的照片')); return; }
              resolve(dataUrl);
            } catch (e2) { reject(new Error('头像处理失败：' + String((e2 && e2.message) || e2))); }
          };
          img.src = String(fr.result);
        };
        fr.readAsDataURL(file);
      });
    }
    function AvatarPicker({ value, onChange }) {
      const inputRef = useRef(null);
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const isCustom = /^data:image\/(png|jpeg|webp);base64,/i.test(String(value || ''));
      async function pickFile(e) {
        const f = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!f) return;
        setBusy(true); setErr('');
        try { const u = await avatarFileToDataUrl(f); onChange(u); }
        catch (e2) { setErr(String((e2 && e2.message) || e2)); }
        finally { setBusy(false); }
      }
      return h('div', { className: 'wb-avpick-wrap' },
        h('div', { className: 'wb-avpick-grid' }, TEACHER_AVATARS.map((a) => h('button', {
          type: 'button', key: a.id, title: a.label, 'aria-label': a.label, 'aria-pressed': value === a.id,
          className: 'wb-avpick' + (value === a.id ? ' on' : ''), onClick: () => onChange(a.id),
        }, h(Avatar, { id: a.id, size: 38 }), h('span', { className: 'wb-avpick-label' }, a.subject + '·' + a.gender)))),
        h('div', { className: 'wb-avpick-custom' },
          isCustom ? h(Avatar, { id: value, size: 40 }) : null,
          h('div', { className: 'wb-avpick-custom-note' },
            h('b', null, isCustom ? '自定义头像已选' : '也可以用自己的照片'),
            h('span', null, isCustom ? '保存后显示，可重新上传或点上方系统头像替换' : 'JPG / PNG / WebP，自动居中裁方并压缩，只保存在工作台')),
          h('button', { type: 'button', className: 'wb-avpick-upload', disabled: busy, onClick: () => { if (inputRef.current) inputRef.current.click(); } }, busy ? '处理中…' : '上传自定义头像'),
          h('input', { ref: inputRef, type: 'file', accept: 'image/png,image/jpeg,image/webp', style: { display: 'none' }, onChange: pickFile }),
        ),
        err ? h('div', { className: 'wb-avpick-err' }, err) : null,
      );
    }

    /* ================= 时间滚轮 ================= */
            
    
    /* ================= 首次登录：填资料 ================= */
    /* 学段：小学 1-6、初中 7-9、高中 1-3；科目按学段给 */
    const STAGES = {
      primary: ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级'],
      junior: ['七年级', '八年级', '九年级'],
      senior: ['高一', '高二', '高三'],
    };
    const SUBJECTS_PRIMARY = ['语文', '数学', '英语', '道德与法治', '科学', '体育与健康', '音乐', '美术', '书法', '劳动', '信息科技', '心理健康', '综合实践'];
    const SUBJECTS_JUNIOR = ['语文', '数学', '英语', '物理', '化学', '生物', '道德与法治', '历史', '地理', '体育与健康', '音乐', '美术', '信息科技', '综合实践'];
    const SUBJECTS_SENIOR = ['语文', '数学', '英语', '物理', '化学', '生物', '思想政治', '历史', '地理', '体育与健康', '音乐', '美术', '信息技术', '通用技术'];
        /* 统一配色：同一个班永远同一个颜色，不同班颜色不同（黄/红/蓝…按顺序） */
    const CLASS_PALETTE = ['#F3C74F', '#E8505B', '#4C7DF0', '#12A594', '#8B5CF6', '#E0733B', '#2E9E5B', '#0E8FB8'];
    const classKey = (name) => String(name || '').replace(/[（）()\s]/g, '');
    /* 班级名解析：小学一至六年级、初中七至九年级、高中高一~高三都能识别；支持「三(1)班」「三年级1班」「九（6）」等写法 */
    const WB_CN_NUM = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };
    function wbNumToken(tok) {
      const t = String(tok || '').trim();
      if (/^\d+$/.test(t)) return String(Number(t));
      if (t.length === 1 && WB_CN_NUM[t]) return String(WB_CN_NUM[t]);
      if (/^十[一二三四五六七八九]?$/.test(t)) return String(10 + (WB_CN_NUM[t[1]] || 0));
      return '';
    }
    function classToken(name) {
      const s = String(name || '').normalize('NFKC').replace(/\s+/g, '');
      let grade = '';
      let m = /^初([一二三])/.exec(s);
      if (m) grade = String(6 + WB_CN_NUM[m[1]]);
      if (!grade) { m = /^高([一二三])/.exec(s); if (m) grade = String(9 + WB_CN_NUM[m[1]]); }
      if (!grade) { m = /([一二三四五六七八九])年级/.exec(s) || /^([一二三四五六七八九])/.exec(s); if (m) grade = String(WB_CN_NUM[m[1]]); }
      if (!grade) { m = /(\d{1,2})年级/.exec(s); if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) grade = String(Number(m[1])); }
      let no = '';
      m = /[（(](\d{1,2}|[一二三四五六七八九十]{1,3})[)）]/.exec(s);
      if (m) no = wbNumToken(m[1]);
      if (!no) { m = /(\d{1,2}|[一二三四五六七八九十]{1,3})班/.exec(s); if (m) no = wbNumToken(m[1]); }
      if (!no) { m = /(\d{1,2})$/.exec(s); if (m) no = String(Number(m[1])); }
      return { grade, no };
    }
    function gradeFullName(g) {
      const n = Number(g);
      if (n >= 1 && n <= 9) return ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'][n] + '年级';
      if (n >= 10 && n <= 12) return ['', '', '', '', '', '', '', '', '', '', '高一', '高二', '高三'][n];
      return '';
    }
    function gradeShort(g) {
      const n = Number(g);
      if (n >= 1 && n <= 9) return ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'][n];
      if (n >= 10 && n <= 12) return ['', '', '', '', '', '', '', '', '', '', '高一', '高二', '高三'][n];
      return '';
    }
    function classDisplayName(name) {
      const t = classToken(name); const gn = gradeFullName(t.grade);
      return (gn && t.no) ? (gn + String(Number(t.no)) + '班') : String(name || '').trim();
    }
    function buildColorMap(data) {
      const map = {};
      const classes = (data.classes || []).slice();
      classes.forEach((c, i) => {
        map[classKey(c.name)] = c.color || CLASS_PALETTE[i % CLASS_PALETTE.length];
      });
      const extra = Array.from(new Set((data.timetable || []).map((t) => t.className).filter(Boolean)))
        .filter((n) => !map[classKey(n)]).sort();
      extra.forEach((n, i) => {
        map[classKey(n)] = CLASS_PALETTE[(classes.length + i) % CLASS_PALETTE.length];
      });
      return map;
    }
    function colorOfName(map, name) {
      const k = classKey(name);
      if (map[k]) return map[k];
      let s = 0;
      for (let i = 0; i < k.length; i++) s = (s * 31 + k.charCodeAt(i)) % 997;
      return CLASS_PALETTE[s % CLASS_PALETTE.length];
    }
    /** 亮底配深字、深底配白字 */
        /* 今天这节是「已完成 / 进行中 / 未开始」 */
    function courseState(t) {
      const d = new Date();
      const wd = d.getDay() === 0 ? 7 : d.getDay();
      if (Number(t.weekday) !== wd) return 'other';
      const mins = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : -1; };
      const now = d.getHours() * 60 + d.getMinutes();
      const st = mins(t.start);
      const en = mins(t.end);
      if (st < 0 || en < 0) return 'todo';
      if (now >= en) return 'done';
      if (now >= st) return 'now';
      return 'todo';
    }

    /* 班级名统一成 九(6) 形式 */
    function displayClass(n) {
      const s = String(n || '').trim();
      const t = classToken(s);
      const g = Number(t.grade);
      if (!t.no || !g) return s;
      const gs = g >= 10 ? ['', '', '', '', '', '', '', '', '', '', '高一', '高二', '高三'][g] : ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'][g];
      return gs ? (gs + '(' + String(Number(t.no)) + ')') : s;
    }

    /* 分数段：150 分制四层（按满分比例） */
            /** 只留「我带的班 + 我的学科」的课 */
        function subjectsFor(grade) {
      if (STAGES.primary.indexOf(grade) >= 0) return SUBJECTS_PRIMARY;
      if (STAGES.senior.indexOf(grade) >= 0) return SUBJECTS_SENIOR;
      return SUBJECTS_JUNIOR;
    }
    /** 当前科目不在该学段列表里时补进去，避免切学段把用户的选择弄丢 */
    function subjectOptions(grade, current) {
      const list = subjectsFor(grade).slice();
      if (current && list.indexOf(current) < 0) list.unshift(current);
      return list;
    }
    function gradeSelect(value, onChange) {
      const opts = (arr, label) => h('optgroup', { key: label, label },
        arr.map((g) => h('option', { key: g, value: g }, g)));
      return h('select', { value, onChange: (e) => onChange(e.target.value) },
        opts(STAGES.primary, '小学'),
        opts(STAGES.junior, '初中'),
        opts(STAGES.senior, '高中'),
      );
    }

    /* ================= 统一班级创建/修改弹窗（个人资料、首次资料、班级学情共用） ================= */
    function ClassFormModal({ actions, initial, onClose, onSaved }) {
      const old = initial || {};
      const editing = !!old.id;
      const [name, setName] = useState(old.name || '');
      const [roster, setRoster] = useState((old.students || []).join('\n'));
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      async function submit() {
        if (busy) return;
        const nm = name.replace(/\s+/g, ' ').trim();
        if (!nm) { setErr('请填写班级名称，例如：三（1）班 / 九（6）班'); return; }
        setBusy(true); setErr('');
        try {
          const r = await actions.postRaw('classes/save', { id: old.id || undefined, name: nm, students: roster });
          if (!r || !r.ok) { setErr((r && r.reason) || '保存失败，请刷新后重试'); return; }
          await actions.reload();
          const savedName = (r && r.class && r.class.name) || nm;
          if (onSaved) onSaved(r.class, old);
          actions.toast(editing ? ('已更新班级「' + savedName + '」，班级学情同步生效') : ('已创建班级「' + savedName + '」，并加入任教班级'));
          onClose();
        } catch (e) { setErr(String((e && e.message) || e)); }
        finally { setBusy(false); }
      }
      const txtStyle = { width: '100%', boxSizing: 'border-box', border: '1px solid #d9dde3', borderRadius: '8px', padding: '8px 10px', fontSize: '12.5px', lineHeight: 1.6, fontFamily: 'inherit', color: '#1f2329', background: '#fff' };
      return h(Modal, { title: editing ? '修改班级' : '创建班级', onClose },
        h('div', { className: 'wb-field' }, h('span', null, '班级名称'),
          h('input', { autoFocus: true, value: name, placeholder: '统一格式：九（7）班 / 三（1）班 / 高一（2）班', onChange: (e) => { setName(e.target.value); if (err) setErr(''); }, onKeyDown: (e) => { if (e.key === 'Enter' && !e.shiftKey) submit(); } })),
        h('div', { className: 'wb-note', style: { marginTop: '4px' } }, '统一班级名称：年级简称 +（班号）+班，如「九（7）班」。输入「九年级7班」「九(7)」「九7班」也会自动规范成同一格式。'),
        h('div', { className: 'wb-field' }, h('span', null, '学生名单（可留空；每行一个，也可用逗号、顿号分隔）'),
          h('textarea', { value: roster, rows: 7, placeholder: '张三\n李四\n王五', spellCheck: false, onChange: (e) => setRoster(e.target.value), style: Object.assign({}, txtStyle, { minHeight: '128px', resize: 'vertical' }) })),
        h('div', { className: 'wb-note' }, editing ? '班级名称统一显示为「九（7）班」格式；改名后，个人资料的任教班级、班级学情、课程表、成绩分析和学生信息会同步新名字。' : '创建后会自动加入「我的任教班级」，可在个人资料里勾选/取消，并继续修改班名或名单。'),
        err ? h('div', { className: 'wb-note', style: { color: '#b4232c', marginTop: '6px' } }, err) : null,
        h('div', { className: 'wb-actions' },
          h('button', { type: 'button', className: 'wb-btn', onClick: onClose }, '取消'),
          h('button', { type: 'button', className: 'wb-btn primary', disabled: busy, onClick: submit }, busy ? '保存中…' : (editing ? '保存修改' : '创建班级'))),
      );
    }

    function Onboarding({ data, actions, onExit, hardTextbook }) {
      const p = data.profile || {};
      const taughtNames = (p.classes || []).filter((nm) => (data.classes || []).some((cl) => cl.name === nm));
      const [avatar, setAvatar] = useState(p.avatar || defaultTeacherAvatar(p.subject || '数学'));
      const [name, setName] = useState(p.name || '');
      const [grade, setGrade] = useState(p.grade || '九年级');
      const [subject, setSubject] = useState(p.subject || '数学');
      const [textbook, setTextbook] = useState(p.textbook || '');
      const [versions, setVersions] = useState(BUILTIN_VERSIONS);
      const [note, setNote] = useState('常用教材版本（可下拉选择，也可手填版本名）。');
      const [busy, setBusy] = useState(false);
      const [school, setSchool] = useState(p.school || '');
      const [classDialog, setClassDialog] = useState(false);

      const loadVersions = useCallback(async (subj, gr) => {
        setNote('正在读取教材版本…');
        try {
          const r = await actions.getRaw('textbooks?subject=' + encodeURIComponent(subj) + '&grade=' + encodeURIComponent(gr));
          if (r && r.ok && r.versions && r.versions.length) {
            setVersions(r.versions);
            setNote((r.source === 'moe' ? '已从教育部官网读到目录。' : '') + (r.note || ''));
            if (!textbook && r.versions[0]) setTextbook(r.versions[0]);
          } else {
            setVersions(BUILTIN_VERSIONS);
            setNote('已列出常用版本（联网核对暂不可用，也可手填版本名）。');
          }
        } catch (e) {
          setVersions(BUILTIN_VERSIONS);
          setNote('已列出常用版本（联网核对失败，也可手填版本名）。');
        }
      }, []);
      useEffect(() => { loadVersions(subject, grade); }, [subject, grade]);

      async function submit() {
        if (busy) return;
        if (!name.trim()) { actions.toast('先填个名字吧', true); return; }
        if (!String(textbook || '').trim()) { actions.toast('教材版本为必填：请选择或手动填写你的教材版本', true); return; }
        const taught = (p.classes || []).filter((nm) => (data.classes || []).some((cl) => cl.name === nm));
        if (!taught.length) { actions.toast('请先创建至少一个任教班级，再点确定', true); return; }
        setBusy(true);
        const payload = { name, grade, subject, textbook: String(textbook).trim(), avatar, school, classes: taught, done: true, updatedAt: new Date().toISOString() };
        try {
          const saved = await actions.mutate('profile/save', payload);
          if (saved && saved.ok === false) { actions.toast(String(saved.reason || '资料保存失败'), true); return; }
          writeLocalProfile(payload);
          actions.toast('资料已保存，欢迎 ' + wbTeacherLabel(name));
        } catch (e) {
          writeLocalProfile(payload);
          actions.toast('后台还是旧版本（' + String((e && e.message) || e) + '），资料先存本机；彻底重启 DSH 后自动生效', true);
          onExit();
        }
        finally { setBusy(false); }
      }

      return h('div', { className: 'wb-onboard' },
        h('h2', null, '先认识一下'),
        h('div', { className: 'wb-note' }, '这些信息会用来给课程、学情和备课做默认值，随时可以在头像里改。'),
        h('div', { className: 'wb-hr' }),
        h('div', { className: 'wb-field' }, h('span', null, '头像'), h(AvatarPicker, { value: avatar, onChange: setAvatar })),
        h('div', { className: 'wb-field' }, h('span', null, '姓名'), h('input', { value: name, placeholder: '如 王老师', onChange: (e) => setName(e.target.value) })),
        h('div', { className: 'wb-row', style: { gap: '10px' } },
          h('div', { className: 'wb-field', style: { flex: '1 1 0' } }, h('span', null, '任教年级'),
            gradeSelect(grade, setGrade)),
          h('div', { className: 'wb-field', style: { flex: '1 1 0' } }, h('span', null, '任教学科'),
            h('select', { value: subject, onChange: (e) => setSubject(e.target.value) },
              subjectOptions(grade, subject).map((g) => h('option', { key: g, value: g }, g)))),
        ),
        h('div', { className: 'wb-field' },
          h('span', null, '任教班级（可创建多个；创建后会出现在「班级学情」）'),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px 10px', alignItems: 'center', minHeight: '26px' } },
            (data.classes || []).filter((cl) => taughtNames.indexOf(cl.name) >= 0).map((cl) => h('span', { key: cl.id, style: { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 9px', borderRadius: 999, background: '#EFF8F7', color: '#1c5f66', fontSize: '12.5px' } }, cl.name + ' · ' + ((cl.students || []).length) + ' 人')),
            !taughtNames.length ? h('span', { className: 'wb-note', style: { color: '#b4232c' } }, '还没有班级，点右侧「＋ 创建班级」开始') : null,
            h('button', { type: 'button', className: 'wb-btn', style: { marginLeft: 'auto' }, onClick: () => setClassDialog(true) }, '＋ 创建班级')),
          h('div', { className: 'wb-note', style: { marginTop: '5px' } }, '班级名称和学生名单创建后还可以到「个人资料」修改；班级学情会实时同步。')),
        h('div', { className: 'wb-field' }, h('span', null, '学校（可空）'), h('input', { value: school, placeholder: '如 华时', onChange: (e) => setSchool(e.target.value) })),
        h('div', { className: 'wb-field' }, h('span', null, '教材版本（必填，点按钮选）'),
          h('div', { className: 'wb-verbtns' },
            versions.map((v) => h('button', {
              key: v, type: 'button', className: 'wb-verbtn' + (textbook === v ? ' on' : ''),
              onClick: () => setTextbook(v),
            }, v)),
            h('button', { type: 'button', className: 'wb-verbtn', onClick: () => loadVersions(subject, grade) }, '重新搜索'),
          ),
          h('div', { className: 'wb-note', style: { marginTop: '6px' } }, note),
        ),
        h('div', { className: 'wb-field' }, h('span', null, '版本名（找不到就手填）'),
          h('input', { value: textbook, required: true, 'aria-required': 'true', placeholder: '如 北师大版', onChange: (e) => setTextbook(e.target.value) })),
        h('div', { className: 'wb-actions' },
          hardTextbook ? null : h('button', { type: 'button', className: 'wb-btn', onClick: onExit }, '退出'),
          h('button', { type: 'button', className: 'wb-btn primary', disabled: busy || !taughtNames.length || !String(textbook || '').trim(), onClick: submit, title: !taughtNames.length ? '请先创建至少一个任教班级' : (!String(textbook || '').trim() ? '请选择或填写教材版本（必填）' : '保存资料并进入工作台') }, busy ? '保存中…' : '确定'),
        ),
        !String(textbook || '').trim() ? h('div', { className: 'wb-note', style: { color: '#b4232c', marginTop: '8px', fontWeight: 600 } }, '必须选择或填写教材版本：一键备课的电子课本按这个版本匹配，填错会看到别的版本。') : null,
        !taughtNames.length ? h('div', { className: 'wb-note', style: { color: '#b4232c', marginTop: '8px', fontWeight: 600 } }, '必须至少创建 1 个任教班级：成绩分析、班级学情、错题和学生信息都需要按班级进行。') : null,
        classDialog ? h(ClassFormModal, { actions, initial: null, onClose: () => setClassDialog(false) }) : null,
      );
    }

    /* ================= 资料编辑 ================= */
    function ProfileEditor({ data, actions, onClose }) {
      const p = data.profile || {};
      const [avatar, setAvatar] = useState(p.avatar || defaultTeacherAvatar(p.subject || '数学'));
      const [name, setName] = useState(p.name || '');
      const [grade, setGrade] = useState(p.grade || '九年级');
      const [subject, setSubject] = useState(p.subject || '数学');
      const [textbook, setTextbook] = useState(p.textbook || '');
      const [school, setSchool] = useState(p.school || '');
      const [classes, setClasses] = useState(p.classes || []);
      const [classDialog, setClassDialog] = useState(null);
      const [busy, setBusy] = useState(false);
      const [showOther, setShowOther] = useState(false);
      const ownRows = (data.classes || []).filter((cl) => classes.indexOf(cl.name) >= 0);
      const otherRows = (data.classes || []).filter((cl) => classes.indexOf(cl.name) < 0);

      function classSaved(saved, oldInfo) {
        setClasses((prev) => {
          let next = prev.slice();
          if (oldInfo && oldInfo.name) next = next.map((x) => (x === oldInfo.name ? saved.name : x));
          if (!oldInfo || !oldInfo.id) { if (next.indexOf(saved.name) < 0) next.push(saved.name); }
          return next;
        });
      }

      async function submit() {
        if (busy) return;
        if (!name.trim()) { actions.toast('姓名不能为空', true); return; }
        if (!String(textbook || '').trim()) { actions.toast('教材版本为必填：请填写后再保存', true); return; }
        if (!classes.length) { actions.toast('至少保留一个任教班级，再保存', true); return; }
        setBusy(true);
        try {
          const savedP = await actions.mutate('profile/save', { name, grade, subject, textbook: String(textbook).trim(), avatar, school, classes });
          if (savedP && savedP.ok === false) { actions.toast(String(savedP.reason || '资料保存失败'), true); return; }
          await actions.reload();
          actions.toast('已更新，班级设置已同步');
          onClose();
        } catch (e) { actions.toast(String((e && e.message) || e), true); }
        finally { setBusy(false); }
      }

      return h(React.Fragment, null,
        h(Modal, { title: '个人资料', onClose },
          h('div', { className: 'wb-field' }, h('span', null, '头像'), h(AvatarPicker, { value: avatar, onChange: setAvatar })),
          h('div', { className: 'wb-field' }, h('span', null, '姓名'), h('input', { value: name, onChange: (e) => setName(e.target.value) })),
          h('div', { className: 'wb-row' },
            h('div', { className: 'wb-field', style: { flex: '1 1 0' } }, h('span', null, '任教年级'),
              gradeSelect(grade, setGrade)),
            h('div', { className: 'wb-field', style: { flex: '1 1 0' } }, h('span', null, '任教学科'),
              h('select', { value: subject, onChange: (e) => setSubject(e.target.value) },
                subjectOptions(grade, subject).map((g) => h('option', { key: g, value: g }, g))))),
          h('div', { className: 'wb-field' }, h('span', null, '教材版本（必填）'), h('input', { value: textbook, required: true, 'aria-required': 'true', placeholder: '如 人教版 / 北师大版', onChange: (e) => setTextbook(e.target.value) })),
          h('div', { className: 'wb-field' }, h('span', null, '学校（可空）'), h('input', { value: school, onChange: (e) => setSchool(e.target.value) })),
          h('div', { className: 'wb-field' },
            h('span', null, '任教班级（勾选任教班，可多选；可改班名/名单）'),
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: '7px' } },
              ownRows.map((cl) => h('div', { key: cl.id, style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '5px 8px', border: '1px solid #e7ebf0', borderRadius: '8px', background: '#fafcff' } },
                h('label', { style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', cursor: 'pointer', flex: '1 1 auto', minWidth: 0 } },
                  h('input', { type: 'checkbox', checked: classes.indexOf(cl.name) >= 0, onChange: (e) => setClasses((prev) => (e.target.checked ? (prev.indexOf(cl.name) >= 0 ? prev : prev.concat([cl.name])) : prev.filter((x) => x !== cl.name))) }),
                  h('b', { style: { fontWeight: 600 } }, cl.name),
                  h('span', { className: 'wb-note' }, (cl.students || []).length + ' 人')),
                h('button', { type: 'button', className: 'wb-mini', title: '修改班级名称和学生名单', onClick: () => setClassDialog(cl) }, '修改'))),
              !ownRows.length ? h('span', { className: 'wb-note' }, '还没有任教班级，点击下方「＋ 创建班级」') : null,
              otherRows.length ? h('div', { style: { marginTop: '3px' } },
                h('button', { type: 'button', className: 'wb-mini', onClick: () => setShowOther((v) => !v) },
                  (showOther ? '收起' : '显示') + '成绩导入的其他班级（' + otherRows.length + '）'),
                showOther ? h('div', { className: 'wb-note', style: { marginTop: '6px', lineHeight: 1.6 } }, '这些班级来自成绩分析/整年级导入，默认不属于你的任教班级。只有勾选并保存后才会加入任教班级。',
                  h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px 12px', marginTop: '6px' } },
                    otherRows.map((cl) => h('label', { key: cl.id, style: { display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer' } },
                      h('input', { type: 'checkbox', checked: false, onChange: (e) => { if (e.target.checked) setClasses((prev) => prev.indexOf(cl.name) >= 0 ? prev : prev.concat([cl.name])); } }),
                      cl.name + ' · ' + ((cl.students || []).length) + ' 人')))) : null,
            ) : null,
            ),
            h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginTop: '8px' } },
              h('button', { type: 'button', className: 'wb-btn primary', onClick: () => setClassDialog({}) }, '＋ 创建班级'),
              h('span', { className: 'wb-note' }, '创建或改名后立即同步到「班级学情」；勾选后点保存决定哪些班算任教班'))),
          h('div', { className: 'wb-actions' },
            h('button', { type: 'button', className: 'wb-btn', onClick: onClose }, '取消'),
            h('button', { type: 'button', className: 'wb-btn primary', disabled: busy, onClick: submit }, busy ? '保存中…' : '保存')),
        ),
        classDialog ? h(ClassFormModal, { actions, initial: classDialog, onClose: () => setClassDialog(null), onSaved: classSaved }) : null,
      );
    }

    /* ================= 课程表：周视图 ================= */
    
    /* ================= 课程表：导入 ================= */
    

    /* 答题卡查看（七天网络水印图） */
    

    /* 分钟选择：左右按钮 + 鼠标滚轮 + 点击，三种都能改 */
    function MinuteWheel({ value, onChange }) {
      const items = [];
      for (let m = 0; m <= 60; m += 5) items.push(m);
      const idx = Math.max(0, items.indexOf(Number(value)));
      const set = (i) => onChange(items[Math.max(0, Math.min(items.length - 1, i))]);
      return h('div', { className: 'wb-row', style: { gap: '6px', alignItems: 'center' } },
        h('button', { type: 'button', className: 'wb-mini', onClick: () => set(idx - 1) }, '−'),
        h('div', {
          className: 'wb-wheel', style: { width: '86px' },
          onWheel: (e) => { e.preventDefault(); set(idx + (e.deltaY > 0 ? 1 : -1)); },
        },
          h('div', { className: 'pad' }),
          items.slice(Math.max(0, idx - 1), idx + 2).map((m) => h('div', {
            key: m, className: 'it', style: { cursor: 'pointer', color: m === Number(value) ? '#1f2329' : '#b8bdc6', fontWeight: m === Number(value) ? 600 : 400 },
            onClick: () => set(items.indexOf(m)),
          }, m + ' 分')),
          h('div', { className: 'pad' }),
          h('div', { className: 'band' }),
        ),
        h('button', { type: 'button', className: 'wb-mini', onClick: () => set(idx + 1) }, '＋'),
        h('span', { className: 'wb-note', style: { marginLeft: '4px' } }, value + ' 分钟'),
      );
    }

    /* 课前提醒弹窗 */
    function ReminderDialog({ data, actions, onClose }) {
      const cur = (data.reminder || {});
      const [enabled, setEnabled] = useState(!!cur.enabled);
      const [morning, setMorning] = useState(cur.morningBrief !== false);
      const [advance, setAdvance] = useState(Number(cur.advance) || 10);
      const [channel, setChannel] = useState(cur.channel || 'system');
      /* 服务端只回“是否已保存”，不回显明文：输入框始终从空开始，留空代表保留原密钥 */
      const hasSavedToken = !!cur.hasToken;
      const hasSavedWebhook = !!cur.hasWebhook;
      const hasSavedEmailPass = !!(cur.email && cur.email.hasPass);
      const [webhook, setWebhook] = useState('');
      const [token, setToken] = useState('');
      const [email, setEmail] = useState(Object.assign({ host: 'smtp.qq.com', port: 465, user: '', pass: '', to: '' }, cur.email || {}, { pass: '' }));
      const [busy, setBusy] = useState(false);
      /* 教学备忘提醒：与首页备忘卡共用 data.reminder.memoEnabled / memoTime */
      const [memoEnabled, setMemoEnabled] = useState(!!cur.memoEnabled);
      const [memoTime, setMemoTime] = useState(/^([01]\d|2[0-3]):[0-5]\d$/.test(String(cur.memoTime || '')) ? String(cur.memoTime) : '20:00');
      const sameSavedChannel = channel === (cur.channel || 'system');
      /* 提醒到几号：取当前年月，只能在今天～本月最后一天里选；默认月末 */
      const now0 = new Date();
      const y0 = now0.getFullYear();
      const m0 = now0.getMonth() + 1;
      const todayD = now0.getDate();
      const dim0 = new Date(y0, m0, 0).getDate();
      const pad2d = (x) => String(x).padStart(2, '0');
      const curUntil0 = String(cur.remindUntil || '').slice(0, 10);
      const curY0 = Number(curUntil0.slice(0, 4));
      const curM0 = Number(curUntil0.slice(5, 7));
      const curD0 = Number(curUntil0.slice(8, 10));
      const [untilDay, setUntilDay] = useState((curY0 === y0 && curM0 === m0 && curD0 >= todayD && curD0 <= dim0) ? curD0 : dim0);
      const remindUntilVal = y0 + '-' + pad2d(m0) + '-' + pad2d(untilDay);
      const pendingMemoCount = (data.todos || []).filter((t) => t && !t.done && String(t.text || '').trim()).length;
      const daysLeft = untilDay - todayD + 1;
      const advanceOptions = Array.from(new Set([0, 5, 10, 15, 20, 25, 30, 45, 60, 90, 120, Number(advance) || 0])).sort((a, b) => a - b);
      /* 按课表统计提醒次数：只算任教班级的实际课程，有 N 节就提醒 N 次 */
      const ri = data.reminderInfo || null;
      const wdNames = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
      const sched = (function () {
        if (!ri || !ri.weekdayCounts) return null;
        const start = new Date(y0, m0 - 1, todayD);
        const end = new Date(y0, m0 - 1, untilDay);
        let total = 0;
        for (let d = new Date(start.getTime()); d <= end; d.setDate(d.getDate() + 1)) {
          const w = d.getDay() === 0 ? 7 : d.getDay();
          total += Number(ri.weekdayCounts[w] || 0);
        }
        return { total, todayCount: (ri.todayList || []).length, wd: ri.weekday, list: (ri.todayList || []).slice(0, 8), excluded: Number(ri.excluded) || 0 };
      })();

      async function save() {
        setBusy(true);
        try {
          await actions.postRaw('reminder/save', { enabled, morningBrief: morning, advance, channel, webhook, token, email, remindUntil: remindUntilVal, memoEnabled, memoTime });
          await actions.reload();
          const onParts = [];
          if (enabled) onParts.push('课前 ' + advance + ' 分钟');
          if (memoEnabled) onParts.push('教学备忘每天 ' + memoTime);
          actions.toast(onParts.length ? ('已开启提醒：' + onParts.join('；') + '（到 ' + m0 + ' 月 ' + untilDay + ' 日）') : '已关闭提醒');
          onClose();
        } catch (e) { actions.toast(String((e && e.message) || e), true); }
        finally { setBusy(false); }
      }

      const schedTip = sched && sched.list.length ? ('今天：' + sched.list.map((x) => (x.start + ' ' + x.className + (x.subject ? ' ' + x.subject : ''))).join('；') + (sched.excluded ? '；教研等非班级课程不计入' : '')) : '';
      const channelNote = channel === 'system' ? '到点弹本机 Windows 通知，不经过任何服务器。'
        : channel === 'serverchan' ? '微信服务号会收到提醒；SendKey 从 sct.ftqq.com 扫码登录后复制。'
          : channel === 'pushplus' ? '微信会收到提醒；token 从 pushplus.plus 扫码获取。'
            : channel === 'email' ? 'QQ / 163 邮箱均可：开启 SMTP 服务后填授权码；收件邮箱不填就发给发信邮箱。'
              : '支持企业微信 / 钉钉 / 飞书群机器人，webhook 只保存在本机。';
      return h(Modal, { title: '提醒设置', onClose },
        h('div', { className: 'wb-rset-sub' },
          '到点提醒、过时不补；课程与教学备忘共用设置，保存后首页备忘卡片立即同步。'),
        h('div', { className: 'wb-rset-cards' },
          h('section', { className: 'wb-rset-card' + (enabled ? ' on' : ''), 'aria-label': '课前提醒设置' },
            h('div', { className: 'wb-rset-cardhead' },
              h('span', { className: 'wb-rset-cardicon', 'aria-hidden': 'true' }, '📅'),
              h('b', { className: 'wb-rset-cardtitle' }, '课前提醒'),
              h('label', { className: 'wb-rset-switch', title: '开启或关闭课前提醒' },
                h('input', { type: 'checkbox', checked: enabled, 'aria-label': '开启课前提醒', onChange: (e) => setEnabled(e.target.checked) }),
                h('span', { className: 'wb-rset-track', 'aria-hidden': 'true' }),
                h('em', null, enabled ? '已开启' : '未开启'))),
            h('div', { className: 'wb-rset-line' },
              h('span', null, '提前'),
              h('select', { 'aria-label': '提前多久提醒', value: String(advance), onChange: (e) => setAdvance(Number(e.target.value)) },
                advanceOptions.map((v) => h('option', { key: v, value: String(v) }, v === 0 ? '上课时' : v + ' 分钟'))),
              h('span', null, '提醒')),
            h('div', { className: 'wb-rset-hint', title: schedTip },
              sched ? h(React.Fragment, null, '今天 ', h('b', null, wdNames[sched.wd]), ' ', h('b', null, sched.todayCount + ' 节'), ' · 到截止日约 ', h('b', null, sched.total + ' 次'))
                : '按课程表里的班级课程逐节提醒。'),
            h('label', { className: 'wb-rset-foot' },
              h('input', { type: 'checkbox', checked: morning, onChange: (e) => setMorning(e.target.checked) }),
              h('span', null, '每天 7:00 附送早报（天气 + 上午第一节）'))),
          h('section', { className: 'wb-rset-card memo' + (memoEnabled ? ' on' : ''), 'aria-label': '教学备忘提醒设置' },
            h('div', { className: 'wb-rset-cardhead' },
              h('span', { className: 'wb-rset-cardicon', 'aria-hidden': 'true' }, '📝'),
              h('b', { className: 'wb-rset-cardtitle' }, '教学备忘提醒'),
              h('label', { className: 'wb-rset-switch', title: '开启或关闭教学备忘提醒' },
                h('input', { type: 'checkbox', checked: memoEnabled, 'aria-label': '开启教学备忘提醒', onChange: (e) => setMemoEnabled(e.target.checked) }),
                h('span', { className: 'wb-rset-track', 'aria-hidden': 'true' }),
                h('em', null, memoEnabled ? '已开启' : '未开启'))),
            h('div', { className: 'wb-rset-line' },
              h('span', null, '每天'),
              h('input', { type: 'time', step: 60, value: memoTime, 'aria-label': '教学备忘每天提醒时间', onChange: (e) => setMemoTime(e.target.value || '20:00') }),
              h('span', null, '提醒')),
            h('div', { className: 'wb-rset-hint' },
              pendingMemoCount
                ? h(React.Fragment, null, '当前 ', h('b', null, pendingMemoCount + ' 条'), ' 未完成 · 到点合并成 ', h('b', null, '1 条'), ' 提醒')
                : '当前没有未完成备忘 · 新增后会按这个时间提醒'),
            h('div', { className: 'wb-rset-foot static' },
              h('span', null, '只提醒未完成项；到点提醒，过时不补')))),

        h('div', { className: 'wb-rset-shared' },
          h('div', { className: 'wb-rset-shared-top' },
            h('div', { className: 'wb-rset-field wb-rset-date' },
              h('span', null, '提醒截止到（' + y0 + ' 年 ' + m0 + ' 月）'),
              h('div', { className: 'wb-rset-dateline' },
                h('select', { className: 'wb-select', 'aria-label': '提醒截止日期', value: String(untilDay), onChange: (e) => setUntilDay(Number(e.target.value)) },
                  Array.from({ length: dim0 - todayD + 1 }, (_, k) => todayD + k).map((d) => h('option', { key: d, value: String(d) }, m0 + ' 月 ' + d + ' 日' + (d === dim0 ? '（月末）' : '')))),
                h('span', null, '止')),
              h('div', { className: 'wb-rset-note' }, '含今天共 ' + daysLeft + ' 天 · 到期自动停止')),
            h('label', { className: 'wb-rset-field grow' },
              h('span', null, '送达渠道'),
              h('select', { className: 'wb-select', 'aria-label': '提醒送达渠道', value: channel, onChange: (e) => setChannel(e.target.value) },
                h('option', { value: 'system' }, '系统通知（本机，零外发）'),
                h('option', { value: 'serverchan' }, 'Server酱（推送到微信）'),
                h('option', { value: 'pushplus' }, 'PushPlus（推送到微信）'),
                h('option', { value: 'email' }, '邮箱（QQ / 163）'),
                h('option', { value: 'webhook' }, '群机器人（企微 / 钉钉 / 飞书）')))),
          channel === 'system' ? h('div', { className: 'wb-rset-helper' }, '💻 到点弹本机 Windows 通知，不经过任何服务器。')
            : channel === 'serverchan' ? h('div', { className: 'wb-rset-cred' },
              h('label', { className: 'wb-rset-field' }, h('span', null, 'Server酱 SendKey'), h('input', {
                value: token, placeholder: hasSavedToken && sameSavedChannel ? '已保存，留空保持不变' : 'SCT…（sct.ftqq.com 扫码登录后复制）', onChange: (e) => setToken(e.target.value), autocomplete: 'off',
              })), h('div', { className: 'wb-rset-helper' }, '微信会收到提醒；扫码绑定一次，之后直接用即可。'))
            : channel === 'pushplus' ? h('div', { className: 'wb-rset-cred' },
              h('label', { className: 'wb-rset-field' }, h('span', null, 'PushPlus token'), h('input', {
                value: token, placeholder: hasSavedToken && sameSavedChannel ? '已保存，留空保持不变' : '32 位 token（pushplus.plus 微信扫码获取）', onChange: (e) => setToken(e.target.value), autocomplete: 'off',
              })), h('div', { className: 'wb-rset-helper' }, '微信会收到提醒；请确认 token 为接收提醒的同一个账号。'))
            : channel === 'email' ? h('div', { className: 'wb-rset-cred' },
              h('div', { className: 'wb-rset-credrow' },
                h('label', null, '发信邮箱', h('input', { value: email.user, placeholder: '123456@qq.com', onChange: (e) => setEmail({ ...email, user: e.target.value }) })),
                h('label', null, 'SMTP 授权码', h('input', { type: 'password', value: email.pass, placeholder: hasSavedEmailPass && sameSavedChannel ? '已保存，留空保持不变' : '不是登录密码', autocomplete: 'new-password', onChange: (e) => setEmail({ ...email, pass: e.target.value }) })),
                h('label', null, '收件邮箱', h('input', { value: email.to, placeholder: '同发信邮箱', onChange: (e) => setEmail({ ...email, to: e.target.value }) }))),
              h('div', { className: 'wb-rset-helper' }, channelNote))
            : h('div', { className: 'wb-rset-cred' },
              h('label', { className: 'wb-rset-field' }, h('span', null, '机器人 Webhook 地址'), h('input', {
                value: webhook, placeholder: hasSavedWebhook && sameSavedChannel ? '已保存，留空保持不变' : 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…', onChange: (e) => setWebhook(e.target.value), autocomplete: 'off',
              })), h('div', { className: 'wb-rset-helper' }, channelNote))),

        h('div', { className: 'wb-rset-actions' },
          h('button', { type: 'button', className: 'wb-btn', onClick: async () => {
            try {
              const r = await actions.postRaw('reminder/test', {});
              actions.toast(
                r && r.ok ? ('已发送测试提醒（' + (r.via || 'system') + '）') : ('发送失败：' + ((r && r.err) || '检查提醒方式')),
                !(r && r.ok),
              );
            } catch (e) { actions.toast(String((e && e.message) || e), true); }
          } }, '发送测试'),
          h('button', {
            type: 'button', className: 'wb-btn wb-rset-linkbtn',
            onClick: async () => {
              try { await actions.postRaw('reminder/save', { enabled: false, morningBrief: false, advance: 10, channel: 'system', webhook: '', token: '', email: { host: 'smtp.qq.com', port: 465, user: '', pass: '', to: '' }, remindUntil: remindUntilVal, memoEnabled: false, memoTime }); await actions.reload(); } catch (e) { /* 忽略 */ }
              onClose();
            },
          }, '关闭全部提醒'),
          h('span', { className: 'grow' }),
          h('button', { type: 'button', className: 'wb-btn', onClick: onClose }, '取消'),
          h('button', { type: 'button', className: 'wb-btn primary wb-rset-save', disabled: busy, onClick: save }, busy ? '保存中…' : '保存设置'),
        ),
      );
    }

    /* ================= 课程表：导入（表格直接解析 / 截图走 OCR） ================= */
    
    /* ================= 课程表：手动创建 ================= */
    
    
    /* ================= 课程首页 ================= */
    

    /* ================= 沙漏（识别中，可拖动） ================= */
    
    /* ================= 外壳 ================= */
    /* ================= 授权门禁（插件从市场安装后，验证密钥才进入工作台） ================= */
    function LicenseGate({ data, actions }) {
      const lic = (data && data.license) || {};
      const mc = String(lic.machineCode || '—');
      const [keyText, setKeyText] = useState('');
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const [okMsg, setOkMsg] = useState('');
      const [copied, setCopied] = useState(false);
      async function activate() {
        if (busy) return;
        const k = keyText.trim();
        if (!k) { setErr('请粘贴授权密钥'); return; }
        setBusy(true); setErr(''); setOkMsg('');
        try {
          const r = await actions.postRaw('license/activate', { key: k });
          if (r && r.ok) {
            setOkMsg('验证成功，正在解锁工作台…');
            await actions.reload();
            return;
          }
          setErr((r && r.reason) || '授权密钥验证失败，请确认复制完整');
        } catch (e) { setErr('验证失败：' + String((e && e.message) || e)); }
        finally { setBusy(false); }
      }
      async function copyMc() {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(mc);
          else { const ta = document.createElement('textarea'); ta.value = mc; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
          setCopied(true); setTimeout(() => setCopied(false), 2000);
        } catch (e) { setErr('复制失败，请手动选中机器码复制'); }
      }
      return h('div', { className: 'wb wb-license-screen' },
        h('div', { className: 'wb-license-card' },
          h('div', { className: 'wb-license-top' },
            h('div', { className: 'wb-license-eyebrow' }, 'HDS 教师工作台 · 正版授权'),
            h('h1', null, '激活工作台'),
            h('p', null, '插件已安装。输入授权密钥，验证成功后即可解锁全部功能。')),
          h('div', { className: 'wb-license-body' },
            h('div', { className: 'wb-license-status' }, h('i'), h('span', null, lic.reason || '尚未激活。请输入授权密钥。')),
            h('div', { className: 'wb-license-label' }, '本机机器码'),
            h('div', { className: 'wb-license-machine' }, h('code', null, mc),
              h('button', { type: 'button', className: 'wb-license-copy', onClick: copyMc }, copied ? '已复制' : '复制机器码')),
            h('label', { className: 'wb-license-label', htmlFor: 'wb-license-key', style: { marginTop: '2px' } }, '授权密钥'),
            h('textarea', { id: 'wb-license-key', className: 'wb-license-input', value: keyText, spellCheck: false, autoComplete: 'off',
              placeholder: '在这里粘贴授权密钥（以 MWB1. 开头）', 'aria-label': '授权密钥',
              onChange: (e) => { setKeyText(e.target.value); if (err) setErr(''); },
              onKeyDown: (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') activate(); } }),
            h('div', { className: 'wb-license-actions' },
              h('button', { type: 'button', className: 'wb-license-btn', disabled: busy || !keyText.trim(), onClick: activate }, busy ? '验证中…' : '验证并激活'),
              h('span', { className: 'wb-license-hint' }, '本地离线校验，不上传密钥')),
            err ? h('div', { className: 'wb-license-err' }, err) : null,
            okMsg ? h('div', { className: 'wb-license-ok' }, okMsg) : null,
            h('div', { className: 'wb-license-foot' },
              h('b', null, '如何获取密钥：'), '请复制上方机器码，发给平台创始人申请授权密钥。', h('br'),
              '密钥绑定本机硬件，不能在其他电脑上使用；验证通过后，以后打开无需再次输入。'))))
    }

    /* ================= 强制更新门槛：联网确认过旧才阻止；断网/限流允许继续使用 ================= */

    function UpdateBlockPage({ info, checking, onRetry }) {
      const cur = (info && info.currentVersion) || '';
      const latest = (info && info.latestVersion) || '';
      const url = (info && info.updateUrl) || 'https://github.com/H-LOVE-C/hds-teacher-workbench/releases/latest';
      const checkedAt = info && info.checkedAt ? new Date(info.checkedAt).toLocaleString() : '';
      const [job, setJob] = useState(null);
      const [busy, setBusy] = useState(false);
      const [later, setLater] = useState(false);
      const [actionError, setActionError] = useState('');
      /* 升级后台在用户确认重启后会短暂不可达：轮询失败继续等，不把下载完成或正在重启的状态清掉。 */
      useEffect(() => {
        let alive = true;
        const tick = async () => {
          try { const r = await getJSON('update/auto/status'); if (alive && r && r.ok) setJob(r); } catch (e) { /* 重启安装中继续等 */ }
        };
        tick();
        const t = setInterval(tick, 600);
        return () => { alive = false; clearInterval(t); };
      }, []);
      const shownJob = job && (!job.latestVersion || job.latestVersion === latest) ? job : null;
      const state = shownJob ? String(shownJob.state || 'idle') : 'idle';
      const isActive = state === 'checking' || state === 'downloading';
      const waitingRestart = state === 'restarting';
      const oldRestart = state === 'restart-required';
      const pct = shownJob && Number(shownJob.total) > 0 ? Math.max(0, Math.min(100, Math.round(Number(shownJob.downloaded || 0) / Number(shownJob.total) * 100))) : Math.max(0, Math.min(100, Number(shownJob && shownJob.percent) || 0));
      const mb = shownJob && shownJob.downloaded != null ? (Number(shownJob.downloaded) / 1048576).toFixed(2) : '0.00';
      const totalMb = shownJob && Number(shownJob.total) > 0 ? (Number(shownJob.total) / 1048576).toFixed(2) : '';
      const startDownload = async () => {
        if (busy || isActive) return;
        setBusy(true); setLater(false); setActionError('');
        try { const r = await postJSON('update/auto', {}); if (r && r.ok) setJob(r); else setActionError(String((r && (r.reason || r.error)) || '下载没有启动')); }
        catch (e) { setJob({ state: 'error', error: String((e && e.message) || e), message: '自动更新没有完成', latestVersion: latest }); }
        finally { setBusy(false); }
      };
      const startRestart = async () => {
        if (busy || waitingRestart) return;
        try { if (typeof WB_TIMETABLE_DIRTY !== 'undefined' && WB_TIMETABLE_DIRTY) { setActionError('课程表有未保存修改：请先回到课程表保存后再更新，避免丢数据。'); return; } } catch (e) { /* 忽略 */ }
        try { if (typeof window !== 'undefined' && window.confirm && !window.confirm('自动更新会退出并重新打开 DSH。请确认已保存当前数据，继续吗？')) return; } catch (e) { /* 忽略 */ }
        setBusy(true); setActionError('');
        try { const r = await postJSON('update/auto/restart', {}); if (r && r.ok) setJob(r); else setActionError(String((r && (r.reason || r.error)) || '重启安装没有启动')); }
        catch (e) { setActionError(String((e && e.message) || e)); }
        finally { setBusy(false); }
      };
      let progressTitle = '上次自动更新没有完成';
      if (state === 'checking') progressTitle = '正在确认最新版本…';
      else if (state === 'downloading') progressTitle = '正在下载 v' + latest + ' · ' + pct + '%' + (shownJob && shownJob.route ? ' · ' + shownJob.route : '');
      else if (state === 'downloaded') progressTitle = '下载已完成';
      else if (waitingRestart) progressTitle = '正在重启 DSH 并安装 v' + latest + '…';
      else if (oldRestart) progressTitle = '新版本已下载，等待重启';
      else if (state === 'done') progressTitle = '升级完成，正在刷新…';
      const primaryDisabled = busy || isActive || waitingRestart || oldRestart || state === 'done';
      let primaryLabel = '下载最新版';
      if (state === 'downloaded') primaryLabel = busy ? '正在启动重启…' : '自动重启 DSH 并安装';
      else if (waitingRestart) primaryLabel = '正在重启并安装…';
      else if (oldRestart) primaryLabel = '等待重启 DSH';
      else if (state === 'checking') primaryLabel = '正在检查更新…';
      else if (state === 'downloading') primaryLabel = '下载中 ' + pct + '%';
      else if (state === 'done') primaryLabel = '升级完成，正在刷新…';
      else if (busy) primaryLabel = '正在开始…';
      const primaryClick = state === 'downloaded' ? startRestart : startDownload;
      const prog = h('div', { className: 'wb-update-progress', style: { marginTop: '14px', padding: '12px 14px', borderRadius: '12px', background: '#F0F8F8', border: '1px solid #B9DEDF' } },
        h('div', { style: { fontSize: '13px', fontWeight: 600, color: '#0F5C65', marginBottom: '6px' } }, progressTitle),
        state === 'downloading' ? h('div', { style: { height: '12px', borderRadius: '999px', background: '#D8ECEC', overflow: 'hidden', marginBottom: '6px' } },
          h('div', { className: 'wb-update-progress-bar', style: { width: pct + '%', height: '100%', borderRadius: '999px', background: '#12808A', transition: 'width .2s ease' } })) : null,
        state === 'downloading' ? h('div', { className: 'wb-note', style: { marginTop: 0 } }, mb + (totalMb ? ' / ' + totalMb : '') + ' MB' + (totalMb ? '' : '（下载中）')) : null,
        state === 'downloaded' ? h('div', null,
          h('div', { className: 'wb-note', style: { marginTop: 0 } }, '安装包已下载并通过 SHA-256 校验（' + mb + ' MB）。旧版仍在正常运行，没有停用任何插件。'),
          !later ? h('div', { style: { fontSize: '14px', fontWeight: 600, color: '#0F5C65', marginTop: '8px' } }, '是否自动重启 DSH 进行安装？') : null,
          later ? h('div', { className: 'wb-note', style: { marginTop: '6px' } }, '已暂不安装。安装包保留在本机，需要时点「自动重启 DSH 并安装」即可。') : null) : null,
        waitingRestart ? h('div', { className: 'wb-note', style: { marginTop: 0 } }, 'DSH 会完全退出，安装新版本后再自动打开。正在运行的任务会被中断，请稍候，不要手动结束进程。') : null,
        oldRestart ? h('div', null, h('div', { className: 'wb-note', style: { marginTop: 0 } }, shownJob.message || '请重新打开 DSH 后使用新版。'), h('div', { style: { fontSize: 12.5, color: '#475569', marginTop: '6px', lineHeight: 1.8 } }, '请完全退出 DSH 后重新打开；只刷新页面不会生效。')) : null,
        state === 'error' ? h('div', { style: { fontSize: '12.5px', color: '#b4232c', lineHeight: 1.7 } },
          String(shownJob.error || shownJob.message || '自动更新没有完成'),
          h('div', { style: { marginTop: '6px' } }, h('a', { href: url, target: '_blank', rel: 'noreferrer', style: { color: '#12808A' } }, '手动打开更新页面下载安装包'))) : null,
        actionError ? h('div', { style: { fontSize: '12.5px', color: '#b4232c', lineHeight: 1.7, marginTop: '6px' } }, actionError) : null,
      );
      let footText = '如果下载失败，请确认网络可访问 GitHub；当前版本已明确过旧，重新检查成功前需要先更新。';
      if (state === 'done') footText = '升级完成，页面即将自动刷新。';
      else if (waitingRestart) footText = '正在重启 DSH：窗口会暂时关闭并自动重新打开。不要重复点击。';
      else if (oldRestart) footText = '新版本已经下载好，但还需要完全退出 DSH 后重新打开。';
      else if (state === 'downloaded') footText = later ? '下载已完成，尚未安装。' : '下载不会改动正在使用的旧版；只有点击「自动重启 DSH 并安装」后才会退出并安装。';
      return h('div', { className: 'wb', style: { display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', padding: '24px', boxSizing: 'border-box' } },
        h('div', { style: { maxWidth: '640px', width: '100%', background: '#fff', border: '1px solid #e7ebf0', borderRadius: '18px', padding: '28px 30px', boxShadow: '0 12px 38px rgba(15,23,42,.14)' } },
          h('div', { style: { fontSize: '34px', lineHeight: 1, marginBottom: '12px' } }, '🔄'),
          h('h1', { style: { margin: '0 0 8px', fontSize: '22px', color: '#1F3B57' } }, '需要更新教师工作台'),
          h('p', { style: { margin: '0 0 14px', fontSize: '14px', lineHeight: 1.8, color: '#475569' } }, '当前版本 v' + cur + ' 已过旧，最新版本是 v' + latest + '。请先更新，避免旧版的数据同步问题继续影响使用。'),
          h('div', { style: { background: '#F5F8FC', border: '1px solid #DDE7F0', borderRadius: '12px', padding: '12px 14px', fontSize: '12.5px', lineHeight: 1.9, color: '#334155' } },
            h('div', null, '1. 点「下载最新版」，本页会下载 hds-teacher-workbench-' + latest + '.tgz 安装包并显示下载进度。'),
            h('div', null, '2. 下载完成后只显示「下载已完成」，不会自动卸载或安装。'),
            h('div', null, '3. 你确认「是否自动重启 DSH 进行安装」后，DSH 才会自动重启、安装并打开新版。本机数据不会因更新丢失。')),
          h('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '18px' } },
            h('button', { type: 'button', className: 'wb-btn primary', disabled: primaryDisabled, onClick: primaryClick }, primaryLabel),
            h('button', { type: 'button', className: 'wb-btn', disabled: checking || busy || isActive || waitingRestart, onClick: onRetry }, checking ? '正在重新检查…' : '重新检查更新'),
            state === 'downloaded' && !later ? h('button', { type: 'button', className: 'wb-btn', disabled: busy || waitingRestart, onClick: () => setLater(true) }, '暂不安装') : null),
          state !== 'idle' && state !== 'done' ? prog : null,
          h('div', { className: 'wb-note', style: { marginTop: '14px' } }, footText),
          checkedAt ? h('div', { className: 'wb-note', style: { marginTop: '6px' } }, '检查时间：' + checkedAt + ' · 当前 v' + cur + ' → 最新 v' + latest) : null));
    }

    /* 本地被改动暂停时，仍可从官方 Release 一键更新/修复：只走 update/*，不恢复被篡改代码。 */
    function IntegrityBlockedPage({ data, updateInfo, checking, onRetry }) {
      const ig = (data && data.integrity) || {};
      const changed = Array.isArray(ig.changed) ? ig.changed : [];
      const missing = Array.isArray(ig.missing) ? ig.missing : [];
      const extra = Array.isArray(ig.extra) ? ig.extra : [];
      const [job, setJob] = useState(null);
      const [busy, setBusy] = useState(false);
      const [actionError, setActionError] = useState('');
      useEffect(() => {
        let alive = true;
        const tick = async () => { try { const r = await getJSON('update/auto/status'); if (alive && r && r.ok) setJob(r); } catch (e) { /* 重启安装时继续等 */ } };
        tick();
        const t = setInterval(tick, 800);
        return () => { alive = false; clearInterval(t); };
      }, []);
      const state = job ? String(job.state || 'idle') : 'idle';
      const isActive = state === 'checking' || state === 'downloading';
      const waitingRestart = state === 'restarting';
      const latest = (updateInfo && updateInfo.latestVersion) || (job && job.latestVersion) || '';
      const updateUrl = (updateInfo && updateInfo.updateUrl) || 'https://github.com/H-LOVE-C/hds-teacher-workbench/releases/latest';
      const pct = job && Number(job.total) > 0 ? Math.max(0, Math.min(100, Math.round(Number(job.downloaded || 0) / Number(job.total) * 100))) : Math.max(0, Math.min(100, Number(job && job.percent) || 0));
      const mb = job && job.downloaded != null ? (Number(job.downloaded) / 1048576).toFixed(2) : '0.00';
      const startDownload = async () => {
        if (busy || isActive) return;
        setBusy(true); setActionError('');
        try { const r = await postJSON('update/auto?force=1', { force: true }); if (r && r.ok) setJob(r); else setActionError(String((r && (r.reason || r.error)) || '更新没有启动')); }
        catch (e) { setActionError(String((e && e.message) || e)); }
        finally { setBusy(false); }
      };
      const startRestart = async () => {
        if (busy || waitingRestart) return;
        try { if (typeof window !== 'undefined' && window.confirm && !window.confirm('将退出 DSH，重新安装官方最新版并自动打开。教师数据不会丢失，继续吗？')) return; } catch (e) { /* 忽略 */ }
        setBusy(true); setActionError('');
        try { const r = await postJSON('update/auto/restart', {}); if (r && r.ok) setJob(r); else setActionError(String((r && (r.reason || r.error)) || '重启安装没有启动')); }
        catch (e) { setActionError(String((e && e.message) || e)); }
        finally { setBusy(false); }
      };
      /* 旧任务遗留的 done（例如上一版更新成功）不能把暂停页修复按钮永久禁用；只要还停在完整性暂停页，就允许重新下载官方包。 */
      const primaryDisabled = busy || isActive || waitingRestart;
      let primaryLabel = (updateInfo && updateInfo.latestVersion) ? '下载官方最新版并修复' : '检查并获取官方最新版';
      if (state === 'checking') primaryLabel = '正在检查官方版本…';
      else if (state === 'downloading') primaryLabel = '正在下载 ' + pct + '%';
      else if (state === 'downloaded') primaryLabel = '自动重启 DSH 并安装官方版';
      else if (waitingRestart) primaryLabel = '正在重启并安装…';
      else if (state === 'done') primaryLabel = '重新下载官方最新版并修复';
      else if (busy) primaryLabel = '正在开始…';
      const primaryClick = state === 'downloaded' ? startRestart : startDownload;
      const progress = state !== 'idle' ? h('div', { style: { marginTop: '12px', padding: '10px 12px', borderRadius: '11px', background: '#F0F8F8', border: '1px solid #B9DEDF', fontSize: '12.5px', lineHeight: 1.7, color: '#28565c' } },
        state === 'checking' ? '正在确认官方最新版本…' : null,
        state === 'downloading' ? ('正在下载官方安装包 · ' + pct + '% · ' + mb + ' MB' + (job && job.route ? ' · ' + job.route : '')) : null,
        state === 'downloaded' ? ('v' + (latest || '最新') + ' 官方安装包已下载并通过 SHA-256 校验，点上面的按钮自动重启安装。本机数据不会丢失。') : null,
        waitingRestart ? 'DSH 正在退出并重新安装官方最新版，窗口会自动重新打开，请稍候。' : null,
        state === 'error' ? h('span', { style: { color: '#b4232c' } }, String((job && (job.error || job.message)) || '更新没有完成')) : null,
        state === 'done' ? '上一次更新任务已结束，但当前安装仍未通过官方校验。请点上方按钮重新下载官方最新版并修复。' : null,
      ) : null;
      return h('div', { className: 'wb' },
        h('div', { className: 'wb-integrity-block' },
          h('div', { style: { fontSize: '46px', lineHeight: 1.1, marginBottom: '10px' } }, '🛡️'),
          h('h1', { style: { margin: '0 0 8px', fontSize: '24px', color: '#173d44' } }, '检测到非官方修改'),
          h('p', { style: { margin: '0 0 8px', fontSize: '14px', lineHeight: 1.8, color: '#536d73' } }, '当前安装的 HDS 教师工作台文件与官方签名包不一致，或存在未经授权的本地代码修改/新增功能。工作台业务功能已暂停，但不会阻止接收官方更新。禁止在本地改动代码架构或私自增加功能。'),
          h('p', { style: { margin: '0 0 12px', fontSize: '12.5px', color: '#7d9297' } }, '当前版本 v' + String(data.version || '?') + ' · 官方校验版本 v' + String(ig.version || '?') + (latest ? ' · 最新官方版本 v' + latest : '')),
          (changed.length || missing.length || extra.length) ? h('div', { className: 'wb-integrity-detail' }, (changed.length ? '被修改：' + changed.join('、') : '') + (missing.length ? (changed.length ? '；' : '') + '缺失：' + missing.join('、') : '') + (extra.length ? ((changed.length || missing.length) ? '；' : '') + '新增：' + extra.join('、') : '')) : null,
          h('div', { className: 'wb-integrity-actions' },
            h('button', { type: 'button', className: 'wb-btn primary', disabled: primaryDisabled, onClick: primaryClick }, primaryLabel),
            h('button', { type: 'button', className: 'wb-btn', disabled: checking || busy || isActive || waitingRestart, onClick: onRetry }, checking ? '正在检查更新…' : '重新检查更新'),
            h('button', { type: 'button', className: 'wb-btn', onClick: () => { try { window.open(updateUrl, '_blank', 'noopener,noreferrer'); } catch (e) { /* 忽略 */ } } }, '打开官方发布页 →'),
          ),
          actionError ? h('div', { style: { color: '#b4232c', fontSize: '12.5px', marginTop: '8px' } }, actionError) : null,
          progress,
          h('p', { style: { margin: '14px 0 0', fontSize: '12px', color: '#8fa2a6', lineHeight: 1.7 } }, '点击上方「下载官方最新版并修复」会从官方 Release 下载签名安装包；下载完成后可自动重启 DSH 重装官方版。你的班级、学生、成绩、错题等数据都在工作区，不会因重装丢失。'),
        ),
      );
    }

    /* 平台运营（仅所有者本机可见）：左侧栏小按钮打开，不在首页占用版面；普通用户无入口、不请求。 */
    function OwnerConsole({ actions }) {
      const [st, setSt] = useState(null);
      const [err, setErr] = useState('');
      const [busy, setBusy] = useState(false);
      const load = useCallback(async () => {
        setBusy(true);
        try { const r = await actions.getRaw('owner/stats'); if (r && r.ok) { setSt(r); setErr(''); } else setErr((r && r.reason) || '读取失败'); }
        catch (e) { setErr(String((e && e.message) || e)); }
        finally { setBusy(false); }
      }, []);
      useEffect(() => { load(); }, [load]);
      const tile = (label, value, sub) => h('div', { style: { background: '#fff', border: '1px solid #e4eef0', borderRadius: '10px', padding: '10px 12px' } },
        h('div', { style: { fontSize: '11.5px', color: '#6b7280' } }, label),
        h('div', { style: { fontSize: '26px', fontWeight: 800, color: '#0F5C65', lineHeight: 1.35 } }, value),
        h('div', { style: { fontSize: '10.5px', color: '#8f959e', lineHeight: 1.5 } }, sub));
      const dl = (st && st.downloads) || {};
      return h('div', { style: { fontSize: '13px', color: '#2c3440', lineHeight: 1.7 } },
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: '8px' } },
          tile('使用用户（匿名计数）', st && st.installs != null ? String(st.installs) : '—', '每个安装计 1 次；仅所有者可见'),
          tile('安装包下载', dl.totalVersioned != null ? String(dl.totalVersioned) : '—', 'GitHub 全部版本；下载≠用户'),
          tile('当前版本 v' + String(dl.currentVersion || '?') + ' 下载', dl.currentVersionDownloads != null ? String(dl.currentVersionDownloads) : '—', '版本包 + 固定别名')),
        err ? h('div', { style: { color: '#b4232c', fontSize: '12px', marginTop: '8px' } }, '读取失败：' + err) : null,
        st && st.updatedAt ? h('div', { style: { fontSize: '11px', color: '#8f959e', marginTop: '8px' } }, '更新时间：' + String(st.updatedAt).replace('T', ' ').slice(0, 19)) : null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '10px' } },
          h('button', { type: 'button', className: 'wb-mini', disabled: busy, onClick: load }, busy ? '刷新中…' : '刷新'),
          h('span', { style: { fontSize: '11px', color: '#8f959e' } }, '此入口仅所有者本机显示')),
      );
    }

    function PanelApp() {
      const [data, setData] = useState(null);
      const [view, setViewRaw] = useState({ name: 'home' });
      /* 课程表有未保存草稿时，切页/回首页前先确认，避免编辑悄悄丢失。 */
      const setView = (v) => {
        try {
          if (WB_TIMETABLE_DIRTY && view && view.name === 'course' && !(v && v.name === 'course')) {
            if (!window.confirm('课程表有未保存的修改，离开后会丢失。仍要离开吗？')) return;
          }
        } catch (e) { /* 忽略 */ }
        setViewRaw(v);
      };
      const [homeVisit, setHomeVisit] = useState(0);
      const [loading, setLoading] = useState(true);
      const [error, setError] = useState('');
      const [toast, setToast] = useState(null);
      const toastTimerRef = useRef(null);
      const [updateInfo, setUpdateInfo] = useState(null);
      const [updateChecking, setUpdateChecking] = useState(true);
      const [updateRetry, setUpdateRetry] = useState(0);
      const dataSigRef = useRef('');
      const lastSyncAtRef = useRef(0);
      const [profileOpen, setProfileOpen] = useState(false);
      const [feedbackOpen, setFeedbackOpen] = useState(false);
      const [backupOpen, setBackupOpen] = useState(false);
      const [chunkComps, setChunkComps] = useState({});
      const openLazy = (name, key, exportName, setOpen) => {
        if (chunkComps[key]) { setOpen(true); return; }
        wbLoadClientChunk(name).then((m) => { setChunkComps((prev) => Object.assign({}, prev, { [key]: m[exportName] })); setOpen(true); }).catch((e) => say('「' + (exportName === 'BackupPanel' ? '备份恢复' : '我有话说') + '」模块加载失败：' + String((e && e.message) || e) + '，请刷新页面重试', true));
      };
      const [remindOpen, setRemindOpen] = useState(false);
      const [aboutOpen, setAboutOpen] = useState(false);
      const [ownerOpen, setOwnerOpen] = useState(false);
      const [searchOpen, setSearchOpen] = useState(false);
      const [pageSeq, setPageSeq] = useState(0);
      const [alive, setAlive] = useState({});
      const viewKeyOf = (v) => (v && v.name === 'class' ? 'class' : ((v && v.name) || 'home'));
      const [gateClosed, setGateClosed] = useState(false);
      const [animOn, setAnimOn] = useState(() => {
        try { const s = localStorage.getItem('mywb.anim'); if (s === '0') return false; if (s === '1') return true; } catch (e) { /* 忽略 */ }
        try { if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false; } catch (e) { /* 忽略 */ }
        return true;
      });
      const [navCollapsed, setNavCollapsed] = useState(() => {
        try { const s = localStorage.getItem('mywb.nav'); if (s === '1') return true; if (s === '0') return false; } catch (e) { /* 忽略 */ }
        try { return typeof window !== 'undefined' && window.innerWidth < 980; } catch (e) { return false; }
      });
      const navRef = useRef(null);
      const [navInd, setNavInd] = useState({ top: 0, h: 0, ready: false });
      const [morph, setMorph] = useState(null);
      const reportOrigin = useRef(null);
      const morphPollRef = useRef(null);
      const [seatAnim, setSeatAnim] = useState(null);
      const [burst, setBurst] = useState(null);
      const [bankSeen, setBankSeen] = useState(() => { try { return Number(localStorage.getItem('mywb.bankSeen') || 0) || 0; } catch (e) { return 0; } });
      const wbRef = useRef(null);
      const scrollMem = useRef({});
      const doneAnalysesRef = useRef(null);
      const doneN = data ? (data.analyses || []).filter((a) => a.status === 'done').length : 0;
      function burstAt(x, y) {
        try { const last = Number(sessionStorage.getItem('mywb.burst') || 0); if (Date.now() - last < 15000) return; sessionStorage.setItem('mywb.burst', String(Date.now())); } catch (e) { /* 忽略 */ }
        const id = Date.now();
        const stars = Array.from({ length: 12 }, (_, i) => ({
          id: i, char: ['✦', '★', '✨', '·', '⭐'][i % 5],
          dx: (Math.random() * 2 - 1) * 100, dy: -30 - Math.random() * 80,
          rot: (Math.random() * 2 - 1) * 170, delay: Math.random() * 0.08, sc: 0.7 + Math.random() * 0.7,
        }));
        setBurst({ id, x, y, stars });
        setTimeout(() => setBurst((b) => (b && b.id === id ? null : b)), 1000);
      }
      WB_ANIM = animOn;
      useEffect(() => {
        WB_ANIM = animOn;
        try { document.documentElement.classList.toggle('wb-no-anim', !animOn); } catch (e) { /* 忽略 */ }
        try { localStorage.setItem('mywb.anim', animOn ? '1' : '0'); } catch (e) { /* 忽略 */ }
      }, [animOn]);
      useEffect(() => {
        try {
          const mq = window.matchMedia('(max-width: 980px)');
          const onMq = () => { if (mq.matches) setNavCollapsed(true); };
          onMq();
          if (mq.addEventListener) mq.addEventListener('change', onMq); else if (mq.addListener) mq.addListener(onMq);
          return () => { if (mq.removeEventListener) mq.removeEventListener('change', onMq); else if (mq.removeListener) mq.removeListener(onMq); };
        } catch (e) { return undefined; }
      }, []);
      useEffect(() => {
        const onDown = (e) => {
          WB_LAST_CLICK = { x: e.clientX, y: e.clientY };
          if (!WB_ANIM) return;
          try {
            const t = e.target && e.target.closest ? e.target.closest('.wb-btn.primary, .wb-hero-btn.primary, .wb-hero-btn.ghost, .wb-card-action, .wb-rt-btn, .wb-todo-addbtn, .wb-todo-addbtn') : null;
            if (!t) return;
            const r = t.getBoundingClientRect();
            const ink = document.createElement('span');
            ink.className = 'wb-ink';
            const size = Math.max(r.width, r.height) * 1.7;
            ink.style.width = size + 'px'; ink.style.height = size + 'px';
            ink.style.left = (e.clientX - r.left) + 'px'; ink.style.top = (e.clientY - r.top) + 'px';
            t.appendChild(ink);
            setTimeout(() => { try { ink.remove(); } catch (e2) { /* 忽略 */ } }, 640);
          } catch (e2) { /* 忽略 */ }
        };
        document.addEventListener('pointerdown', onDown, true);
        return () => document.removeEventListener('pointerdown', onDown, true);
      }, [animOn]);
      useEffect(() => {
        const measure = () => {
          try {
            const navEl = navRef.current;
            if (!navEl) return;
            const el = navEl.querySelector('.wb-navbtn.on');
            if (!el) { setNavInd((v) => (v.ready ? { top: 0, h: 0, ready: false } : v)); return; }
            const r = el.getBoundingClientRect(); const nr = navEl.getBoundingClientRect();
            setNavInd({ top: r.top - nr.top + navEl.scrollTop, h: r.height, ready: true });
          } catch (e) { /* 忽略 */ }
        };
        measure();
        const t1 = setTimeout(measure, 80); const t2 = setTimeout(measure, 340);
        window.addEventListener('resize', measure);
        return () => { clearTimeout(t1); clearTimeout(t2); window.removeEventListener('resize', measure); };
      }, [view && view.name, navCollapsed, data, gateClosed]);
      /* 错题库未读提醒：新错题 > 上次已读数量时，导航图标亮呼吸小圆点；进入错题库即视为已读 */
      useEffect(() => {
        if (view && view.name === 'bank' && data) {
          const n = (data.errorBank || []).length;
          setBankSeen(n);
          try { localStorage.setItem('mywb.bankSeen', String(n)); } catch (e) { /* 忽略 */ }
        }
      }, [view && view.name, data && data.errorBank ? data.errorBank.length : 0]);
      /* 切换页面必须从顶部开始：不要恢复旧滚动位置，避免教案工坊/中考说题等入口打开后停在页面中间。 */
      useEffect(() => {
        const t = setTimeout(() => {
          try { const el = wbRef.current; if (el) el.scrollTo({ top: 0, behavior: 'auto' }); } catch (e) { /* 忽略 */ }
          try { scrollMem.current = {}; } catch (e) { /* 忽略 */ }
        }, 40);
        return () => clearTimeout(t);
      }, [view && view.name, view && view.classId]);
      /* 一次成绩分析完成时，少量星星彩屑（15 秒冷却） */
      useEffect(() => {
        if (!data) return;
        if (doneAnalysesRef.current != null && doneN > doneAnalysesRef.current) {
          try { burstAt(typeof window !== 'undefined' ? window.innerWidth * 0.62 : 600, 170); } catch (e) { /* 忽略 */ }
        }
        doneAnalysesRef.current = doneN;
      }, [doneN]);
      const toggleAnim = () => {
        const nv = !animOn;
        setAnimOn(nv);
        try { localStorage.setItem('mywb.anim', nv ? '1' : '0'); } catch (e) { /* 忽略 */ }
        say(nv ? '已开启动效 ✨' : '已关闭动效，界面更清爽');
      };
      const toggleNav = () => setNavCollapsed((v) => { const nv = !v; try { localStorage.setItem('mywb.nav', nv ? '1' : '0'); } catch (e) { /* 忽略 */ } return nv; });

      const load = useCallback(async () => {
        ensureStyle();
        setLoading(true); setError('');
        try {
          const v = await getJSON('data');
          try { dataSigRef.current = JSON.stringify(v); } catch (e0) { /* 忽略 */ }
          setData(v);
        } catch (e) {
          setError(String((e && e.message) || e));
        } finally { setLoading(false); }
      }, []);
      useEffect(() => { load(); }, [load]);
      /* 启动时联网检查最新版本；任何网络/路由异常都按宽限放行，绝不因检查失败把工作台锁死。 */
      useEffect(() => {
        let alive = true; let settled = false;
        setUpdateChecking(true);
        /* 浏览器端兜底：后端/网络不响应时最多等 5.5 秒自动放行，不让“正在检查最新版本”卡死工作台。 */
        const gateTimer = setTimeout(() => { if (alive && !settled) { settled = true; setUpdateChecking(false); } }, 5500);
        (async () => {
          try { const r = await getJSON('update/status?force=1'); if (alive && r && r.ok) setUpdateInfo(r); }
          catch (e) { /* 更新服务暂不可达：允许继续使用当前版本 */ }
          finally { if (!settled) { settled = true; clearTimeout(gateTimer); if (alive) setUpdateChecking(false); } }
        })();
        return () => { alive = false; clearTimeout(gateTimer); };
      }, [updateRetry]);
      /* 长时间开着工作台时，每 6 小时/重新回到窗口时静默复查；发现过期会立刻切到阻断页面。 */
      useEffect(() => {
        let alive = true;
        const silentCheck = async () => {
          try {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
            const r = await getJSON('update/status');
            if (alive && r && r.ok) setUpdateInfo(r);
          } catch (e) { /* 断网/限流保持宽限，不清除已有状态 */ }
        };
        const t = setInterval(silentCheck, 6 * 60 * 60 * 1000);
        try { window.addEventListener('focus', silentCheck); document.addEventListener('visibilitychange', silentCheck); } catch (e) { /* 忽略 */ }
        return () => { alive = false; clearInterval(t); try { window.removeEventListener('focus', silentCheck); document.removeEventListener('visibilitychange', silentCheck); } catch (e) { /* 忽略 */ } };
      }, []);
      /* 实时同步：先比较数据签名，内容没变就不 setData，避免每 15 秒整页重渲染；focus/visibility 双事件用时间戳合流 */
      const syncData = useCallback(async () => {
        lastSyncAtRef.current = Date.now();
        try {
          const v = await getJSON('data');
          if (!v || typeof v !== 'object') return;
          let sig = '';
          try { sig = JSON.stringify(v); } catch (e0) { return; }
          if (sig === dataSigRef.current) return;
          dataSigRef.current = sig;
          setData(v);
        } catch (e) { /* 静默 */ }
      }, []);
      const lastViewNameRef = useRef('home');
      useEffect(() => {
        const nm = (view && view.name) || '';
        if (nm === 'home' && lastViewNameRef.current !== 'home') {
          setHomeVisit((n) => n + 1);
          try { syncData(); } catch (e0) { /* 忽略 */ }
        }
        lastViewNameRef.current = nm;
      }, [view, syncData]);
      useEffect(() => {
        const tick = () => {
          try {
            if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
            if (Date.now() - lastSyncAtRef.current < 1500) return;
            syncData();
          } catch (e0) { /* 忽略 */ }
        };
        const t = setInterval(tick, 15000);
        try { window.addEventListener('focus', tick); document.addEventListener('visibilitychange', tick); } catch (e0) { /* 忽略 */ }
        return () => { clearInterval(t); try { window.removeEventListener('focus', tick); document.removeEventListener('visibilitychange', tick); } catch (e0) { /* 忽略 */ } };
      }, [syncData]);

      function say(text, err, ms) {
        setToast({ text: String(text), err: !!err, id: Date.now() + Math.random() });
        try { if (toastTimerRef.current) clearTimeout(toastTimerRef.current); } catch (e0) { /* 忽略 */ }
        toastTimerRef.current = setTimeout(() => { toastTimerRef.current = null; setToast(null); }, Number(ms) || 3600);
      }
      /* 安装后后台环境准备进度：只在未就绪时轮询；完成/失败后刷新数据并提示一次，不弹窗也不新开会话。 */
      const rtStateNow = data && data.runtime ? String(data.runtime.state || '') : '';
      useEffect(() => {
        if (!rtStateNow || rtStateNow === 'ready' || rtStateNow === 'idle' || rtStateNow === 'error') return undefined;
        let alive = true;
        const tickRt = async () => {
          try {
            const r = await getRaw('runtime/status');
            if (!alive || !r || !r.ok || !r.runtime) return;
            const st = r.runtime;
            if (st.state === 'ready') {
              try { const v = await getJSON('data'); if (alive && v) { try { dataSigRef.current = JSON.stringify(v); } catch (e0) { /* 忽略 */ } setData(v); } } catch (e0) { /* 忽略 */ }
              say('运行环境已自动准备完成：成绩分析、OCR、教案等功能可直接使用', false, 4200);
            } else if (st.state === 'error') {
              try { const v = await getJSON('data'); if (alive && v) { try { dataSigRef.current = JSON.stringify(v); } catch (e0) { /* 忽略 */ } setData(v); } } catch (e0) { /* 忽略 */ }
              say('部分运行依赖自动安装未完成：' + String(st.message || '请检查网络后重启 DSH').slice(0, 150), true, 6500);
            }
          } catch (e0) { /* 静默重试 */ }
        };
        const tr = setInterval(tickRt, 2500);
        return () => { alive = false; clearInterval(tr); };
      }, [rtStateNow]);
      async function mutate(path, body, okMsg) {
        const r = await postJSON(path, body);
        await load();
        if (okMsg) say(okMsg);
        return r;
      }
      async function getRaw(path) {
        const r = await fetch(API + path, { headers: { Accept: 'application/json' }, cache: 'no-store' });
        return await r.json().catch(() => null);
      }
      async function postRaw(path, body) {
        const r = await fetch(API + path, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(body || {}),
        });
        return await r.json().catch(() => null);
      }
      const [leaving, setLeaving] = useState(false);
      const go = (v) => {
        setLeaving(true);
        setTimeout(() => { setView(v); setLeaving(false); }, 90);
      };
      const shortOf = (nm) => String(nm || '').replace(/^20\d{2}[.\-]?\d{1,2}[.\-]?\d{1,2}/, '').replace(/^20\d{6,8}/, '').replace(/[七八九]年级/, '').replace(/原始分报告/g, '').replace(/考试$/, '').trim() || '成绩分析';
      /* 共享元素转场：最近分析行 → 成绩分析报告 */
      const openReport = (a, el) => {
        const cid0 = a.classId || (data.classes[0] || {}).id || '';
        const aid0 = a.id ? String(a.id) : '';
        try {
          const mobile = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 720px)').matches;
          if (!WB_ANIM || mobile) { go({ name: 'class', classId: cid0, analysisId: aid0 }); return; }
          const row = (el && el.closest) ? (el.closest('.wb-recent-row') || el) : el;
          const origin = row && row.getBoundingClientRect ? row.getBoundingClientRect() : { left: 220, top: 260, width: 420, height: 56 };
          const wbEl = wbRef.current;
          const sideEl = wbEl ? wbEl.querySelector('.wb-side') : null;
          const wr = wbEl ? wbEl.getBoundingClientRect() : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
          const sr = sideEl ? sideEl.getBoundingClientRect() : null;
          const left = sr ? sr.right + 16 : wr.left + 196;
          const top = Math.max(8, wr.top + 10);
          const width = Math.max(340, (wr.right - 18) - left);
          const bottomLim = (wr && wr.bottom && wr.bottom > top + 200) ? Math.min(window.innerHeight, wr.bottom) : window.innerHeight;
          const height = Math.max(360, bottomLim - top - 14);
          const info = { className: a.className || '', short: shortOf(a.examName || a.name || '成绩分析'), meta: fmtTime(a.at || a.createdAt || '') + (a.className ? ' · ' + a.className : '') };
          const orig = { left: origin.left, top: origin.top, width: origin.width, height: origin.height };
          const full = { left, top, width, height };
          if (morphPollRef.current) { clearTimeout(morphPollRef.current); morphPollRef.current = null; }
          reportOrigin.current = { origin: orig, full, a: info, classId: cid0, analysisId: aid0, land: null };
          try { scrollMem.current['class'] = 0; } catch (e) { /* 忽略 */ }
          setMorph({ origin: orig, full, expanded: false, fade: false, a: info });
          requestAnimationFrame(() => requestAnimationFrame(() => setMorph((m) => (m ? Object.assign({}, m, { expanded: true }) : m))));
          /* 先把卡片展开为整页预览，同时去取指定那场考试的报告；等目标页的报告头出现，再收束到报告头位置 */
          setTimeout(() => { setView({ name: 'class', classId: cid0, fromReport: true, analysisId: aid0 }); }, 170);
          const t0 = Date.now();
          const poll = () => {
            const hEl = document.querySelector('[data-wb-report-head]');
            const hVis = !!(hEl && hEl.getBoundingClientRect && hEl.offsetParent !== null);
            const hRect = hVis ? hEl.getBoundingClientRect() : null;
            const hAid = hEl ? String(hEl.getAttribute('data-wb-report-aid') || '') : '';
            const aidOk = !aid0 || hAid === aid0;
            if (hVis && hRect && hRect.width > 80 && hRect.height > 20 && (aidOk || Date.now() - t0 > 1500)) {
              const rr = hRect;
              const land = { left: rr.left, top: rr.top, width: rr.width, height: rr.height };
              if (reportOrigin.current) reportOrigin.current.land = land;
              morphPollRef.current = null;
              setMorph((m) => (m ? Object.assign({}, m, { rect: land, expanded: false }) : m));
              setTimeout(() => setMorph((m) => (m ? Object.assign({}, m, { fade: true }) : m)), 330);
              setTimeout(() => setMorph(null), 620);
              return;
            }
            if (Date.now() - t0 < 6000) { morphPollRef.current = setTimeout(poll, 60); }
            else { morphPollRef.current = null; setMorph((m) => (m ? Object.assign({}, m, { fade: true }) : m)); setTimeout(() => setMorph(null), 320); }
          };
          morphPollRef.current = setTimeout(poll, 120);
        } catch (e) { go({ name: 'class', classId: cid0, analysisId: aid0 }); }
      };
      const returnReport = () => {
        if (morphPollRef.current) { clearTimeout(morphPollRef.current); morphPollRef.current = null; }
        const o = reportOrigin.current;
        try {
          if (o && o.land && WB_ANIM) {
            /* 从报告头位置出发，缩回原来的最近分析行 */
            setMorph({ origin: o.origin, full: o.full, a: o.a, expanded: false, fade: false, rect: o.land });
            requestAnimationFrame(() => requestAnimationFrame(() => setMorph((m) => (m ? Object.assign({}, m, { rect: null }) : m))));
            setTimeout(() => setView({ name: 'home' }), 90);
            setTimeout(() => setMorph((m) => (m ? Object.assign({}, m, { fade: true }) : m)), 250);
            setTimeout(() => setMorph(null), 340);
            return;
          }
        } catch (e) { /* 忽略 */ }
        setMorph(null);
        setView({ name: 'home' });
      };
      const seatTo = () => {
        if (seatAnim) return;
        const reduced = typeof window !== 'undefined' && window.matchMedia && (window.matchMedia('(max-width: 720px)').matches || window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        if (!WB_ANIM || reduced) { go({ name: 'seat' }); return; }
        setSeatAnim('enter');
        setTimeout(() => { setView({ name: 'seat' }); }, 560);
        setTimeout(() => { setSeatAnim(null); }, 800);
      };
      const actions = { get: getJSON, post: postJSON, getRaw, postRaw, toast: say, go, reload: load, syncNow: syncData, mutate, animOn, openReport, returnReport, seatTo, burstAt, openReminder: () => setRemindOpen(true), openProfile: () => setProfileOpen(true) };

      /* 后端发提醒时同时写入 alerts；同步数据后在这里弹一条较久的页内提醒，避免只依赖 Windows 弹窗。 */
      useEffect(() => {
        try {
          const alerts = (data && data.reminder && Array.isArray(data.reminder.alerts)) ? data.reminder.alerts : [];
          const last = alerts[alerts.length - 1]; if (!last || !last.id) return;
          if (localStorage.getItem('mywb.lastReminderAlertId') === last.id) return;
          localStorage.setItem('mywb.lastReminderAlertId', last.id);
          say('🔔 ' + (last.title || '提醒') + '：' + String(last.text || '').replace(/\n/g, ' ').slice(0, 300), false, 15000);
        } catch (e) { /* 忽略 */ }
      }, [data && data.reminder && data.reminder.alerts && data.reminder.alerts.length ? data.reminder.alerts[data.reminder.alerts.length - 1].id : '']);

      /* 30 天没导出加密备份，打开工作台时提醒一次/天（本机记录，不上传）。 */
      useEffect(() => {
        if (!data || data.licenseRequired || data.integrityBlocked) return;
        try { const last = Date.parse(localStorage.getItem('mywb.lastBackupAt') || ''); const now = Date.now(); if (!last || now - last > 30 * 86400000) { const day = new Date().toISOString().slice(0, 10); if (localStorage.getItem('mywb.backupRemindDay') !== day) { localStorage.setItem('mywb.backupRemindDay', day); const tm = setTimeout(() => { try { say('已经超过 30 天没有导出加密备份了，可在左侧「设置 → 备份恢复」导出一份。', false); } catch (e) { /* 忽略 */ } }, 3500); return () => clearTimeout(tm); } } } catch (e) { /* 忽略 */ }
        return undefined;
      }, [!!data && !data.licenseRequired && !data.integrityBlocked]);

      useEffect(() => {
        if (view && view.name === 'prep' && !chunkComps.prep) {
          wbLoadClientChunk('prep').then((m) => setChunkComps((prev) => Object.assign({}, prev, { prep: m.PrepView }))).catch((e) => say('「一键备课」模块加载失败：' + String((e && e.message) || e) + '，请刷新重试', true));
        }
      }, [view && view.name, !!chunkComps.prep]);
      /* 这两个 effect 必须放在 onboarding 早退之前：否则 data 从 null → 未完成资料时 hook 数量不一致，会报 Rendered fewer hooks */
      useEffect(() => { setPageSeq((n) => n + 1); }, [view && view.name, view && view.classId]);
      /* 每个打开过的页面保持挂载（切换页面不丢状态、不中断正在进行的操作），用 display 控制显隐 */
      useEffect(() => {
        if (!view || !view.name) return;
        const k = viewKeyOf(view);
        setAlive((prev) => (prev[k] && prev[k].name === view.name && prev[k].classId === view.classId ? prev : Object.assign({}, prev, { [k]: view })));
      }, [view && view.name, view && view.classId]);

      if (updateChecking && !updateInfo) {
        return h('div', { className: 'wb', style: { display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', padding: '24px' } },
          h('div', { className: 'wb-panel', style: { maxWidth: '440px', width: '100%', textAlign: 'center' } },
            h('div', { style: { fontSize: '28px', marginBottom: '8px' } }, '⏳'),
            h('h2', { style: { margin: '0 0 8px', fontSize: '18px', color: '#1F3B57' } }, '正在检查最新版本…'),
            h('div', { className: 'wb-note' }, '如果网络不可用，将自动放行，不会锁住你的工作台。')));
      }
      if (updateInfo && updateInfo.mustUpdate) {
        return h(UpdateBlockPage, { info: updateInfo, checking: updateChecking, onRetry: () => setUpdateRetry((n) => n + 1) });
      }

      if (data && data.licenseRequired && !(data.license && data.license.valid)) {
        return h(LicenseGate, { data, actions });
      }

      if (data && data.integrityBlocked) { return h(IntegrityBlockedPage, { data, updateInfo, checking: updateChecking, onRetry: () => setUpdateRetry((n) => n + 1) }); }

      const cachedProfile = readLocalProfile();
      const serverProf = (data && data.profile) || {};
      const prof = serverProf.done ? serverProf : (cachedProfile && cachedProfile.done ? cachedProfile : serverProf);
      const profMissingTextbook = !String(prof.textbook || '').trim();
      if (data && (profMissingTextbook || (!prof.done && !gateClosed))) {
        return h('div', { className: 'wb' },
        h(RunningBadge, { data, actions, onOpen: () => setView({ name: 'analysis' }) }),
          h(Onboarding, { data, actions, hardTextbook: profMissingTextbook, onExit: () => setGateClosed(true) }),
          toast ? h(Toast, { key: toast.id, text: toast.text, err: toast.err }) : null,
        );
      }

      const renderView = (v) => {
        if (v.name === 'course') return h(CourseTablePanel, { data, actions });
        if (v.name === 'analysis') return h(ScoreAnalysisView, { data, actions, classId: v.classId, onBack: () => setView({ name: 'home' }) });
        if (v.name === 'class') return h(ClassLearnView, { data, actions, classId: v.classId, analysisId: v.analysisId, onBack: v.fromReport ? returnReport : () => setView({ name: 'home' }) });
        if (v.name === 'student') return h(StudentInfoView, { data, actions, classId: v.classId, studentName: v.studentName });
        if (v.name === 'prep') return chunkComps.prep ? h(chunkComps.prep, { data, actions, onBack: () => setView({ name: 'home' }) }) : h(PencilSkeleton);
        if (v.name === 'shuoti') return h(ShuotiView, { data, actions, onBack: () => setView({ name: 'home' }) });
        if (v.name === 'lesson') return h(LessonView, { data, actions, onBack: () => setView({ name: 'home' }) });
        if (v.name === 'compare') return h(CompareView, { data, actions, onBack: () => setView({ name: 'home' }) });
        if (v.name === 'seat') return h(SeatView, { data, actions, onBack: () => setView({ name: 'home' }) });
        if (v.name === 'bank') return h(BankView, { data, actions, onBack: () => setView({ name: 'home' }), autoRetest: v.autoRetest });
        return h('div', null, h(HomeView, { data, actions, visitKey: homeVisit }));
      };
      const curKey = viewKeyOf(view);
      let body;
      if (!data) {
        body = error
          ? h('div', { className: 'wb-panel' },
              h('div', { className: 'wb-banner' }, '连不上工作台：' + error),
              h('div', { className: 'wb-note' }, '刚改过后厨代码的话，完全退出 DSH 再打开一次。'))
          : h(PencilSkeleton);
      } else {
        const keys = Object.keys(alive);
        if (keys.indexOf(curKey) < 0) keys.push(curKey);
        body = keys.map((k) => {
          const vv = k === curKey ? view : (alive[k] || view);
          return h('div', { key: k, style: { display: k === curKey ? 'block' : 'none' } }, renderView(vv));
        });
      }

      const rtNow = data && data.runtime;
      const rtNotReady = !!(rtNow && rtNow.state && rtNow.state !== 'ready' && rtNow.state !== 'idle');
      const runtimeBanner = rtNotReady ? h('div', { className: 'wb-panel', role: 'status', 'aria-live': 'polite', style: { marginBottom: '10px', border: '1px solid ' + (rtNow.state === 'error' ? '#F5C2C7' : '#B9DEDF'), background: rtNow.state === 'error' ? '#FFF5F5' : '#F0F8F8' } },
        h('div', { style: { fontSize: '13px', fontWeight: 600, color: rtNow.state === 'error' ? '#b4232c' : '#0F5C65' } }, rtNow.state === 'error' ? '部分运行环境未自动准备好' : '首次安装：后台正在自动准备运行环境'),
        h('div', { style: { fontSize: '12px', color: '#4a5058', marginTop: '4px', lineHeight: 1.65 } }, String(rtNow.message || '正在同步内置技能、模板与 Python/OCR/PDF 依赖，不需操作，不会弹窗或新建对话…')),
        rtNow.state === 'error' && rtNow.error ? h('div', { style: { fontSize: '11.5px', color: '#8a5a00', marginTop: '4px', lineHeight: 1.6, wordBreak: 'break-all' } }, String(rtNow.error).slice(0, 360)) : null,
      ) : null;

      const navDefs = [['home', '工作台', '🏠'], ['course', '课程表', '📅'], ['analysis', '班级成绩分析', '📊'], ['class', '班级学情', '🏫'], ['prep', '一键备课', '✨'], ['student', '学生信息', '🎓'], ['seat', '座位表', '🪑'], ['bank', '错题库', '📚'], ['compare', '多班对比', '⚖️'], ['lesson', '教案工坊', '📝'], ['shuoti', '中考说题', '🎤']];
      const NAV_COLORS = {
        search: ['#0F7A80', '#E7F4F3'], home: ['#0F7A80', '#E7F4F3'], course: ['#3F6FE0', '#EAF0FE'], class: ['#0E86AD', '#E7F4FA'],
        seat: ['#7C4DE0', '#F1EBFE'], bank: ['#D2632C', '#FBEEE6'], compare: ['#26874E', '#E8F6EE'],
        student: ['#0D7D74', '#E4F5F1'],
        analysis: ['#C2410C', '#FDEDE4'], lesson: ['#8B5CF6', '#F4EFFE'], shuoti: ['#0F7A80', '#E7F4F3'], prep: ['#0E8C86', '#DDF4F1'], files: ['#5B6472', '#EEF1F5'],
        remind: ['#B58900', '#FBF3DA'], profile: ['#5B6472', '#EEF1F5'], about: ['#8F959E', '#F2F4F7'], owner: ['#B45309', '#FEF3C7'],
      };
      const bankCountNow = data ? (data.errorBank || []).length : 0;
      const newBank = bankCountNow > bankSeen;
      const navItem = (key, label, icon, onClick, dot) => {
        const cc = NAV_COLORS[key] || ['#0F7A80', '#E7F4F3'];
        const handleClick = () => {
          /* 点左侧任意入口：主内容与侧栏都回到顶部，长页面不再从中间显示。 */
          try { const el = wbRef.current; if (el) el.scrollTo({ top: 0, behavior: 'auto' }); } catch (e) { /* 忽略 */ }
          try { if (navRef.current) navRef.current.scrollTop = 0; } catch (e) { /* 忽略 */ }
          try { scrollMem.current = {}; } catch (e) { /* 忽略 */ }
          onClick();
        };
        return h('button', {
          key, type: 'button', title: label, className: 'wb-navbtn' + (view.name === key ? ' on' : ''), onClick: handleClick,
          style: { '--nav-bg': cc[1], '--nav-fg': cc[0] },
        }, h('span', { className: 'ic' }, icon, dot ? h('i', { className: 'wb-nav-dot', title: '错题库有新错题' }) : null), h('span', { className: 'nav-label' }, label));
      };
      const nav = (data && data.classes) ? h('div', { ref: navRef, className: 'wb-side' + (navCollapsed ? ' collapsed' : '') },
        h('div', { className: 'nav-head', style: { marginBottom: '10px', flex: '0 0 auto', minHeight: '44px' } },
          h('button', { type: 'button', className: 'nav-profile', title: '个人资料 · 点击修改', onClick: () => setProfileOpen(true) },
            h(Avatar, { id: prof.avatar || defaultTeacherAvatar(prof.subject), size: 28 }),
            h('span', { className: 'nav-profile-txt' },
              h('b', null, prof.name ? wbTeacherLabel(prof.name) : 'HDS教师工作台'),
              h('small', null, [prof.grade, prof.subject].filter(Boolean).join(' · ') || '点击完善资料'))),
          h('button', { type: 'button', className: 'nav-toggle', title: navCollapsed ? '展开导航' : '收起导航', onClick: toggleNav }, navCollapsed ? '»' : '«')),
        h('div', { className: 'nav-group' },
          navItem('search', '搜索', '🔍', () => setSearchOpen(true)),
          navDefs.map(([key, label, icon]) => navItem(key, label, icon, () => setView((key === 'class' || key === 'analysis')
            ? { name: key, classId: (data.classes[0] || {}).id || '' }
            : { name: key }), key === 'bank' && newBank))),
        h('span', { className: 'wb-nav-ind', 'aria-hidden': 'true', style: { transform: 'translateY(' + (navInd.top || 0) + 'px)', height: (navInd.h || 0) + 'px', opacity: navInd.ready ? 1 : 0 } }),
        h('div', { className: 'nav-group' },
          h('div', { className: 'nav-group-title' }, '设置'),
          navItem('remind', '提醒设置', '⏰', () => setRemindOpen(true)),
          navItem('profile', '个人资料', '⚙️', () => setProfileOpen(true)),
          navItem('feedback', '我有话说', '💬', () => openLazy('feedback', 'feedback', 'FeedbackWidget', setFeedbackOpen)),
          navItem('backup', '备份恢复', '💾', () => openLazy('backup', 'backup', 'BackupPanel', setBackupOpen)),
          data && data.ownerMode ? navItem('owner', '运营', '📈', () => setOwnerOpen(true)) : null,
          navItem('about', '关于', '💡', () => setAboutOpen(true))),
        h('div', { className: 'nav-foot' },
          h('button', { type: 'button', className: 'wb-anim-toggle' + (animOn ? ' on' : ''), title: animOn ? '关闭界面动效' : '开启动效', onClick: toggleAnim },
            h('span', null, animOn ? '✨' : '🍃'), h('span', { className: 'nav-label' }, animOn ? '动效 · 开' : '动效 · 关')))
      ) : null;

      return h('div', { className: 'wb', ref: wbRef, onScroll: (e) => { try { scrollMem.current[viewKeyOf(view)] = e.currentTarget.scrollTop; } catch (e2) { /* 忽略 */ } } },
        h('div', { className: 'wb-layout' },
          nav,
          h('div', {
            style: {
              flex: '1 1 auto', minWidth: 0,
              animation: (pageSeq % 2 ? 'wbPageInB' : 'wbPageInA') + ' .28s cubic-bezier(.2,.9,.3,1) both',
              opacity: leaving ? 0 : 1,
              transition: 'opacity .08s ease',
            },
          },
            runtimeBanner,
            body,
          ),
        ),
        profileOpen ? h(ProfileEditor, { data, actions, onClose: () => setProfileOpen(false) }) : null,
        remindOpen ? h(ReminderDialog, { data, actions, onClose: () => setRemindOpen(false) }) : null,
        searchOpen ? h(SearchPanel, { data, actions, onClose: () => setSearchOpen(false) }) : null,
        ownerOpen ? h(Modal, { title: '平台运营（仅所有者）', onClose: () => setOwnerOpen(false), width: '470px' }, h(OwnerConsole, { actions })) : null,
        backupOpen && chunkComps.backup ? h(Modal, { title: '备份与恢复', onClose: () => setBackupOpen(false), width: '520px' }, h(chunkComps.backup, { actions })) : null,
        aboutOpen ? h(Modal, { title: '关于HDS教师工作台', onClose: () => setAboutOpen(false) },
          h('div', { className: 'wb-note', style: { lineHeight: 1.9, fontSize: '13px' } },
            '前台版本：v' + ((data && data.version) || '?') + '　后台版本：' + ((data && data.hostVersion) || '?') + ((data && data.build) ? '（' + data.build + '）' : '（旧版）'),
            h('br'),
            '（如两版本号不一致或偏旧，说明 DSH 未完全重启）',
            h('br'),
            '数据：' + ((data && data.dataPath) || 'teaching/my-workbench/data.json'),
            h('br'),
            '成绩、名单、座位表只存在本机，不上传任何服务器。',
            h('br'),
            data && data.license && data.license.valid ? ('授权状态：已激活 · ' + (data.license.holder || '已授权') + (data.license.expiresAt ? (' · 有效期至 ' + fmtTime(data.license.expiresAt)) : ' · 永久有效')) : '授权状态：未激活',
            h('br'), '旧版自定义版收不到更新？请到 GitHub Release 下载最新 tgz 覆盖安装一次。备份恢复在「设置 → 备份恢复」。',
          ),
        ) : null,
        data ? h(RunningBadge, { data, actions, onOpen: () => setView({ name: 'analysis' }) }) : null,
        toast ? h(Toast, { key: toast.id, text: toast.text, err: toast.err }) : null,
        data && chunkComps.feedback ? h(chunkComps.feedback, { data, actions, open: feedbackOpen, onClose: () => setFeedbackOpen(false) }) : null,
        morph ? h(SharedMorph, { m: morph }) : null,
        seatAnim ? h(SeatSweep) : null,
        burst ? h('div', { className: 'wb-burst', style: { left: burst.x + 'px', top: burst.y + 'px' }, 'aria-hidden': 'true' },
          burst.stars.map((s) => h('span', { key: s.id, className: 'wb-spark', style: { '--dx': s.dx + 'px', '--dy': s.dy + 'px', '--rot': s.rot + 'deg', '--delay': s.delay + 's', '--sc': s.sc } }, s.char))) : null,
      );
    }

    

    function wbSafeDocHtml(html) {
      try {
        if (typeof globalThis.DOMParser === 'undefined') return String(html || '').replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
        const doc = new globalThis.DOMParser().parseFromString(String(html || ''), 'text/html');
        const allow = new Set(['P', 'BR', 'DIV', 'SPAN', 'TABLE', 'TBODY', 'THEAD', 'TR', 'TD', 'TH', 'IMG', 'STRONG', 'EM', 'B', 'I', 'U', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4']);
        Array.from(doc.body.querySelectorAll('*')).forEach((el) => {
          if (!allow.has(el.tagName)) { if (/^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|LINK|META|BASE|FORM)$/.test(el.tagName)) el.remove(); else { try { el.replaceWith(...Array.from(el.childNodes)); } catch (e) { /* 忽略 */ } } return; }
          Array.from(el.attributes).forEach((a) => { const n = a.name.toLowerCase(); const keep = n === 'class' || (el.tagName === 'IMG' && n === 'src' && /^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(a.value)) || ((el.tagName === 'TD' || el.tagName === 'TH') && (n === 'colspan' || n === 'rowspan')); if (!keep) el.removeAttribute(a.name); });
        });
        return doc.body.innerHTML;
      } catch (e) { return String(html || '').replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch])); }
    }

    /* ================= 我有话说（留言给开发者 + 机器码识别 + GitHub 回复查看） ================= */
    

    const Icon = function (props) {
      const size = props && Number(props.size) > 0 ? Number(props.size) : 16;
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
        h('path', { d: 'M4 20l4-1 10-10-3-3L5 16l-1 4z' }),
        h('path', { d: 'M13 4l3 3' }));
    };

    return {
      inject: ['slots'],
      apply(ctx) {
        const svc = (n) => {
          try { const v = ctx[n]; if (v !== undefined && v !== null) return v; } catch (e) { /* 忽略 */ }
          try { return ctx.get ? ctx.get(n) : undefined; } catch (e) { return undefined; }
        };
        const slots = svc('slots');
        wbLoadClientChunk('styles').then((m) => { WB_STYLE_CSS = m.CSS; WB_STYLE_VER = m.CSS_VER; ensureStyle(); }).catch((e) => console.error('[my-workbench] 样式 chunk 加载失败', e));
        try {
          if (!slots || typeof slots.inject !== 'function') {
            console.error('[my-workbench] slots 服务不可用');
            return;
          }
          slots.inject('sidebar.panellist', function () {
            return slots.register(
              { name: 'sidebar.panellist', id: 'myworkbench', order: 40, label: function () { return 'HDS教师工作台'; } },
              Icon,
            );
          });
          slots.inject('main', function () {
            return slots.register({ name: 'main', key: 'myworkbench' }, function () { return h(PanelBoundary, null, h(PanelApp, null)); });
          });
        } catch (e) { console.error('[my-workbench] 注册失败', e); }
      },
    };
  },
});
