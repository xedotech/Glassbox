'use strict';
/* Glassbox: see what your AI agent is doing, when, and how.
   Sessions on the left, the story in the middle (the timeline on top shows when each step ran and for
   how long), details on the right only when you ask for them. Plain DOM + canvas, no framework. */
(function () {
  // ---------- helpers ----------
  const $ = (s, el = document) => el.querySelector(s);
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'style') el.setAttribute('style', v);
        else if (k === 'html') el.innerHTML = v;
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const P = {
    pause: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
    play: '<path d="M7 5v14l12-7Z"/>',
    step: '<path d="M6 5v14l9-7Z"/><path d="M18 5v14"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    send: '<path d="M4 12 20 4l-6 16-3-7Z"/><path d="m11 13 9-9"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z"/>',
    down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    replay: '<path d="M4 12a8 8 0 1 0 2.3-5.7L4 8.5"/><path d="M4 4v4.5h4.5"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 9.2-9.2M17 6l3 3M15 8l2 2"/>',
    hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7h-.6a6 6 0 0 1-4.6-2.2L2.6 15a1.6 1.6 0 0 1 2.4-2l3 2.6"/>',
    wave: '<path d="M2 12h3l2-6 4 12 3-9 2 3h6"/>',
    chev: '<path d="m9 6 6 6-6 6"/>',
    chevd: '<path d="m6 9 6 6 6-6"/>',
    chevu: '<path d="m6 15 6-6 6 6"/>',
    fold: '<path d="m7 20 5-5 5 5M7 4l5 5 5-5"/>',
    unfold: '<path d="m7 15 5 5 5-5M7 9l5-5 5 5"/>',
    panel: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M15 4v16"/>',
    palette: '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5c0-4.1-4-7.4-9-7.4Z"/><circle cx="7.5" cy="11" r="1.2"/><circle cx="10" cy="7.5" r="1.2"/><circle cx="14.5" cy="7.5" r="1.2"/>',
    size: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  };
  function icon(name, size) { return `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"${size ? ` style="width:${size}px;height:${size}px"` : ''}>${P[name] || ''}</svg>`; }
  function I(name, size) { const t = document.createElement('template'); t.innerHTML = icon(name, size); return t.content.firstChild; }

  // Kinds of action. `hex` is the trace colour on the dark timeline; `v` the token on light/dark surfaces.
  const CAT = {
    run: { code: 'Command', label: 'Command', hex: '#f2d13a', v: '--run', h: 1.0 },
    edit: { code: 'Edit', label: 'Edit', hex: '#5be37a', v: '--edit', h: 0.78 },
    read: { code: 'Read', label: 'Read', hex: '#3fd3e8', v: '--read', h: 0.42 },
    web: { code: 'Web', label: 'Web', hex: '#b58cff', v: '--web', h: 0.62 },
    delegate: { code: 'Helper', label: 'Helper', hex: '#f054b8', v: '--delegate', h: 0.88 },
    plan: { code: 'Plan', label: 'Plan', hex: '#e4ecee', v: '--plan', h: 0.3 },
    ask: { code: 'Asks you', label: 'Asks you', hex: '#ff9f43', v: '--ask', h: 0.5 },
    mcp: { code: 'App', label: 'Connected app', hex: '#9fb0b4', v: '--other', h: 0.5 },
    other: { code: 'Tool', label: 'Tool', hex: '#9fb0b4', v: '--other', h: 0.5 },
  };
  const C = (cat) => CAT[cat] || CAT.other;
  const PALETTE = ['#3fd3e8', '#f2d13a', '#f054b8', '#5be37a', '#b58cff', '#ff9f43'];
  const GLASS = { grid: '#15262a', gridHi: '#22393d', ink: '#d3e6e2', ink2: '#7f9c99', base: '#2f4b4c', voice: '#f4f0e6', cursor: '#ffad0a' };
  const SOURCE = (m) => (m.virtual ? 'Demo' : m.app === 'claude-app' ? 'Claude app' : m.source === 'codex' ? 'Codex' : 'Claude Code');

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function inline(s) { return esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/^#{1,6}\s+(.*)$/, '<strong>$1</strong>'); }
  function md(text) {
    let out = '';
    String(text || '').split('```').forEach((part, i) => {
      if (i % 2 === 1) { out += `<pre>${esc(part.replace(/^[\w+-]*\n/, '').replace(/\n$/, ''))}</pre>`; return; }
      for (const b of part.split(/\n{2,}/)) {
        if (!b.trim()) continue;
        const lines = b.split('\n').filter((l) => l.trim());
        if (lines.length && lines.every((l) => /^\s*([-*•]|\d+[.)])\s+/.test(l))) out += '<ul>' + lines.map((l) => `<li>${inline(l.replace(/^\s*([-*•]|\d+[.)])\s+/, ''))}</li>`).join('') + '</ul>';
        else out += `<p>${lines.map(inline).join('<br>')}</p>`;
      }
    });
    return out;
  }
  function oneLine(s, n = 120) { s = String(s || '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  // Titles sometimes start with context a tool injected (<external_codex_apps_open_page>…): never show that.
  function cleanTitle(s) {
    let t = String(s || '').trim();
    for (let i = 0; i < 8; i++) {
      const m = t.match(/^<([a-z][a-z0-9_.:-]*)(\s[^>]*)?>[\s\S]*?<\/\1>\s*/) || t.match(/^<[a-z][a-z0-9_.:-]*(\s[^>]*)?>[^\n]*(\n|$)/);
      if (!m) break;
      t = t.slice(m[0].length).trim();
    }
    return /^[{[]/.test(t) && t.length < 200 ? '' : t;
  }
  function base(p) { return p ? String(p).split(/[\\/]/).filter(Boolean).pop() || String(p) : ''; }
  function rel(p) {
    // Claude app tasks see your folders inside their sandbox as /sessions/<name>/mnt/<folder>/…
    if (p && S.cur && S.cur.meta.app === 'claude-app') { const i = String(p).indexOf('/mnt/'); if (i >= 0) return String(p).slice(i + 5); }
    const cwd = S.cur && S.cur.meta.cwd;
    if (p && cwd && p.toLowerCase().startsWith(cwd.toLowerCase())) return p.slice(cwd.length).replace(/^[\\/]+/, '') || base(p);
    return p || '';
  }
  function dirOf(r) { const parts = String(r).split(/[\\/]/); parts.pop(); return parts.join(S.settings.platform === 'win32' ? '\\' : '/') || 'Project folder'; }
  function ago(t) {
    if (!t) return '';
    const s = (Date.now() - t) / 1000;
    if (s < 45) return 'now';
    if (s < 3600) return `${Math.round(s / 60)}m`;
    if (s < 86400) return `${Math.round(s / 3600)}h`;
    return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  function clock(t) { return t ? new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : ''; }
  function dur(ms) {
    if (ms == null || ms < 0 || !isFinite(ms)) return '';
    if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
    const s = ms / 1000;
    if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ${String(Math.round(s % 60)).padStart(2, '0')}s`;
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  }
  function num(n) { n = n || 0; if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M'; if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'k'; return String(n); }
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  async function api(path, body) {
    const opt = body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
    const r = await fetch(path, opt);
    let data = null;
    try { data = await r.json(); } catch { /* empty */ }
    if (!r.ok) { const e = new Error((data && data.error) || `Request failed (${r.status})`); e.data = data; throw e; }
    return data;
  }
  function toast(msg, err) { const t = h('div', { class: 'toast' + (err ? ' err' : '') }, msg); $('#toasts').append(t); setTimeout(() => t.remove(), err ? 7000 : 3200); }
  async function act(fn, okMsg) { try { const r = await fn(); if (okMsg) toast(okMsg); return r; } catch (e) { toast(e.message, true); return null; } }

  // ---------- state ----------
  // sideW / detailW 0 = sized to the window; a number = the width the person dragged it to.
  const DEFAULT_UI = { theme: 'system', accent: 'signal', density: 'comfortable', textSize: 'm', thoughtFont: 'serif', trace: 'auto', inline: 'auto', motion: 'full', sideW: 0, detailW: 0, sideOpen: true, detailsOnClick: false };
  const S = {
    sessions: [], settings: {}, accounts: null, cur: null, sel: null, filter: 'all', fileFilter: null, view: 'story', follow: true, search: '',
    explains: new Map(), answers: new Map(), cursorT: null, hoverT: null, replay: null, speed: 8, sendMode: 'next',
    ui: { ...DEFAULT_UI }, detailsOpen: false, sideFloatOpen: false, openActs: new Set(), closedActs: new Set(), unseen: 0,
    readingBack: false, turnOpen: new Map(), openVoices: new Set(), geo: null, drafts: new Map(), scrollIntent: 0,
  };

  // ---------- appearance + layout ----------
  function applyPrefs() {
    const r = document.documentElement;
    const u = S.ui;
    if (u.theme === 'system') delete r.dataset.theme; else r.dataset.theme = u.theme;
    r.dataset.accent = u.accent; r.dataset.text = u.textSize; r.dataset.density = u.density; r.dataset.thought = u.thoughtFont; r.dataset.motion = u.motion;
    layout();
  }
  let saveTimer = 0; let pendingUi = {};
  function savePref(patch) {
    S.ui = { ...S.ui, ...patch };
    pendingUi = { ...pendingUi, ...patch };
    applyPrefs();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { const p = pendingUi; pendingUi = {}; api('/api/settings', { ui: p }).catch(() => {}); }, 400);
  }
  // Column sizes follow the window unless the person dragged them. The story keeps at least
  // STORY_MIN pixels: when the details panel needs the room, the sessions list steps aside
  // (and comes back when the panel closes); when even that is not enough, the panel floats.
  const STORY_MIN = 640;
  const clampN = (v, lo, hi) => Math.round(Math.min(hi, Math.max(lo, v)));
  function geometry(detailsOpen = S.detailsOpen) {
    const W = innerWidth;
    const sw = S.ui.sideW || clampN(W * 0.17, 228, 300);
    const dw = S.ui.detailW || clampN(W * 0.27, 340, 480);
    const narrow = W < 1100;
    let sideDocked = !narrow && S.ui.sideOpen;
    let sideStepsAside = false; let detFloat = false;
    if (detailsOpen) {
      if (W - (sideDocked ? sw : 0) - dw >= STORY_MIN) { /* both fit */ } else if (sideDocked && W - dw >= STORY_MIN) { sideDocked = false; sideStepsAside = true; } else detFloat = true;
    }
    return { W, sw, dw, narrow, sideDocked, sideStepsAside, sideFloat: narrow || sideStepsAside, detFloat };
  }
  function isSideFloat() { return (S.geo || geometry()).sideFloat; }
  function isDetFloat() { return (S.geo || geometry()).detFloat; }
  function layout() {
    const b = document.body; const r = document.documentElement;
    const g = S.geo = geometry();
    if (!g.sideFloat) S.sideFloatOpen = false;
    r.style.setProperty('--side-w', g.sw + 'px');
    r.style.setProperty('--detail-w', g.dw + 'px');
    b.classList.toggle('side-float', g.sideFloat);
    b.classList.toggle('side-open', g.sideFloat ? S.sideFloatOpen : g.sideDocked);
    b.classList.toggle('det-float', g.detFloat);
    b.classList.toggle('det-open', !!S.detailsOpen);
    $('#scrim').hidden = !((g.sideFloat && S.sideFloatOpen) || (g.detFloat && S.detailsOpen));
    $('#sideToggle').classList.toggle('on', g.sideFloat ? S.sideFloatOpen : g.sideDocked);
    $('#sideToggle').title = g.sideStepsAside ? 'Sessions (moved aside to make room for details)  [' : 'Show or hide sessions  [';
    const dt = $('#detToggle'); if (dt) dt.classList.toggle('on', !!S.detailsOpen);
  }
  function toggleSide(force) {
    const g = geometry();
    if (g.sideFloat) { S.sideFloatOpen = force == null ? !S.sideFloatOpen : force; layout(); }
    else savePref({ sideOpen: force == null ? !S.ui.sideOpen : force });
  }
  function openDetails() { S.detailsOpen = true; renderInspector(); layout(); }
  function closeDetails() { S.detailsOpen = false; layout(); }
  function setupResizers() {
    for (const r of document.querySelectorAll('.resizer')) {
      r.title = 'Drag to resize · double-click to fit the window again';
      r.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        const which = r.dataset.for;
        const g = S.geo || geometry();
        let w = which === 'side' ? g.sw : g.dw;
        r.classList.add('drag'); r.setPointerCapture(ev.pointerId);
        const move = (e) => {
          w = which === 'side' ? clampN(e.clientX, 200, 460) : clampN(innerWidth - e.clientX, 300, 760);
          document.documentElement.style.setProperty(which === 'side' ? '--side-w' : '--detail-w', w + 'px');
        };
        const up = () => { r.classList.remove('drag'); r.removeEventListener('pointermove', move); r.removeEventListener('pointerup', up); savePref(which === 'side' ? { sideW: w } : { detailW: w }); drawScope(); };
        r.addEventListener('pointermove', move); r.addEventListener('pointerup', up);
      });
      r.addEventListener('dblclick', () => { savePref(r.dataset.for === 'side' ? { sideW: 0 } : { detailW: 0 }); drawScope(); });
    }
  }

  // ---------- spotting experiments in what the agent says ----------
  const EXP_RE = /\b(experiment|ablation|benchmark\w*|a\/b test|comparing|compare|comparison|versus|head[- ]to[- ]head|baseline)\b/i;
  const DET = /^(?:the|that|this|these|those|our|my|its|a|an)\s+/i;
  function tidy(s) { s = String(s || '').replace(/^[\s"'“‘(]+|[\s"'”’),.;:]+$/g, '').replace(DET, '').trim(); return s ? s[0].toUpperCase() + s.slice(1) : s; }
  function detectScene(text) {
    const t = String(text || '').replace(/\*\*/g, '');
    if (!EXP_RE.test(t)) return null;
    const sentence = (t.split(/(?<=[.!?])\s+/).find((x) => EXP_RE.test(x)) || t).trim();
    let a = null; let b = null;
    const m = sentence.match(/\bcompar\w*\s+(.+?)\s+(?:with|against|to|versus|vs\.?)\s+(.+?)(?=\s+(?:under|using|on|for|while|across|in|over|by|so|to see|and)\b|[.,;:]|$)/i)
      || sentence.match(/\b(.{3,40}?)\s+(?:versus|vs\.?)\s+(.{3,40}?)(?=[.,;:]|\s+(?:under|using|on|with|for)\b|$)/i);
    if (m) { a = m[1]; b = m[2]; }
    if (a && /^(it|this|that|them|these|those)$/i.test(a.trim())) {
      const subj = sentence.match(/\b(?:testing|evaluating|checking|benchmarking|measuring|trying|validating|verifying)\s+(.+?)\s+(?:in|on|with|against|using|by|under|inside|through|via)\b/i);
      a = subj ? subj[1] : 'Current approach';
    }
    const held = [];
    for (const mm of t.matchAll(/\b(?:the\s+)?(?:same|identical|fixed|matching|shared)\s+([a-z0-9][\w\- ]{2,40}?)(?=[.,;:]|\s+(?:and|so|to|for|while|with|in|on|every|each|as|before)\b|$)/gi)) {
      const v = tidy(mm[1]);
      if (v && !held.some((x) => x.toLowerCase() === v.toLowerCase())) held.push(v);
    }
    if (!(a && b) && !held.length) return null;
    return { sentence, arms: a && b ? [tidy(a), tidy(b)] : [], held: held.slice(0, 4), toolIds: [] };
  }

  // ---------- numbers in command output ----------
  function parseMetrics(text) {
    const series = {};
    let idx = 0;
    for (const line of String(text || '').split('\n')) {
      const pairs = [...line.matchAll(/([A-Za-z_][\w./-]{0,30})\s*[=:]\s*(-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)(?![\w.])/g)];
      if (!pairs.length) continue;
      const lm = line.match(/\b(?:arm|method|variant|mode|run|config|setting|baseline|model)\s*[=:]\s*["']?([A-Za-z][\w.-]*)/i) || line.match(/^\s*\[([^\]\d][^\]]{0,22})\]/);
      const label = lm ? lm[1] : 'value';
      const sm = line.match(/\b(?:step|iter|iteration|epoch|it|round|batch|trial)\s*[=:#]?\s*(\d+)/i);
      idx += 1;
      const x = sm ? Number(sm[1]) : idx;
      for (const [, k, v] of pairs) {
        if (/^(step|iter|iteration|epoch|it|round|batch|trial|seed|pid|line|port|id|lr_step)$/i.test(k)) continue;
        const y = Number(v);
        if (!isFinite(y)) continue;
        ((series[k] = series[k] || {})[label] = series[k][label] || []).push({ x, y });
      }
    }
    const rank = (k) => (/loss|acc|err|gap|score|reward|f1|ppl|perplex|latency|time|seconds|ms\b/i.test(k) ? 0 : 1);
    return Object.entries(series).filter(([, by]) => Object.values(by).reduce((n, p) => n + p.length, 0) >= 3).sort((a, b) => rank(a[0]) - rank(b[0])).slice(0, 2).map(([metric, by]) => ({ metric, by }));
  }
  function fmtNum(v) { return Math.abs(v) < 1e-2 && v !== 0 ? v.toExponential(1) : Math.abs(v) >= 1000 ? num(Math.round(v)) : String(+v.toFixed(Math.abs(v) < 1 ? 4 : 2)); }
  function drawChart(cv, by, colorFor) {
    const W = cv.clientWidth || 300; const H = cv.clientHeight || 150;
    const dpr = window.devicePixelRatio || 1;
    cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext('2d');
    g.scale(dpr, dpr);
    const pts = Object.values(by).flat();
    if (!pts.length) return;
    const ymin = Math.min(...pts.map((p) => p.y)); const ymax = Math.max(...pts.map((p) => p.y));
    const xmin = Math.min(...pts.map((p) => p.x)); const xmax = Math.max(...pts.map((p) => p.x));
    const log = ymin > 0 && ymax / ymin > 60;
    const f = (y) => (log ? Math.log10(y) : y);
    let lo = f(ymin); let hi = f(ymax);
    if (hi - lo < 1e-12) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.08; const floor = !log && ymin >= 0 ? 0 : -Infinity; lo = Math.max(floor, lo - pad); hi += pad;
    const L = 44; const R = 6; const T = 6; const B = 16;
    const X = (x) => L + (xmax === xmin ? 0.5 : (x - xmin) / (xmax - xmin)) * (W - L - R);
    const Y = (y) => T + (1 - (f(y) - lo) / (hi - lo)) * (H - T - B);
    g.font = '10px "Fragment Mono", Consolas, monospace';
    g.strokeStyle = GLASS.grid; g.lineWidth = 1; g.fillStyle = GLASS.ink2;
    for (let i = 0; i <= 4; i++) { const yy = Math.round(T + (i / 4) * (H - T - B)) + 0.5; g.beginPath(); g.moveTo(L, yy); g.lineTo(W - R, yy); g.stroke(); }
    for (let i = 0; i <= 6; i++) { const xx = Math.round(L + (i / 6) * (W - L - R)) + 0.5; g.beginPath(); g.moveTo(xx, T); g.lineTo(xx, H - B); g.stroke(); }
    for (let i = 0; i <= 2; i++) {
      const v = lo + (hi - lo) * (1 - i / 2); const yy = T + (i / 2) * (H - T - B);
      const real = log ? Math.pow(10, v) : v;
      g.textAlign = 'right'; g.fillText(fmtNum(real), L - 5, yy + 3.5);
    }
    g.textAlign = 'left'; g.fillText(String(xmin), L, H - 3);
    g.textAlign = 'right'; g.fillText(String(xmax), W - R, H - 3);
    Object.entries(by).forEach(([label, arr], i) => {
      const c = colorFor(label, i);
      g.save(); g.shadowColor = c; g.shadowBlur = 7;
      g.strokeStyle = c; g.lineWidth = 1.8; g.lineJoin = 'round';
      g.beginPath();
      arr.forEach((p, j) => { const x = X(p.x); const y = Y(p.y); if (j) g.lineTo(x, y); else g.moveTo(x, y); });
      g.stroke();
      const last = arr[arr.length - 1];
      g.fillStyle = c; g.beginPath(); g.arc(X(last.x), Y(last.y), 2.8, 0, Math.PI * 2); g.fill();
      g.restore();
    });
  }
  function chartBoxes(metrics, colorFor) {
    const wrap = h('div', { class: 'charts' });
    for (const { metric, by } of metrics) {
      const labels = Object.keys(by);
      const cv = h('canvas');
      wrap.append(h('div', { class: 'chartbox' },
        h('div', { class: 'ct' }, h('span', null, h('b', null, metric), '  last ', labels.map((l) => fmtNum(by[l][by[l].length - 1].y)).join(' / ')),
          labels.length > 1 || labels[0] !== 'value' ? h('span', null, labels.map((l, i) => h('span', { style: `color:${colorFor(l, i)};margin-left:8px` }, '— ' + l))) : null),
        cv));
      requestAnimationFrame(() => drawChart(cv, by, colorFor));
    }
    return wrap;
  }
  function armColorFor(scene) {
    const map = {}; const used = new Set(); let extra = scene && scene.arms ? scene.arms.length : 0;
    const arms = scene && scene.arms ? scene.arms.map((a) => a.toLowerCase().replace(/[_-]+/g, ' ')) : [];
    return (label) => {
      if (map[label]) return map[label];
      const L = String(label).toLowerCase().replace(/[_-]+/g, ' ');
      let idx = arms.findIndex((A, k) => !used.has(k) && (A.includes(L) || L.includes(A) || A.split(/\W+/).some((w) => w.length > 3 && L.includes(w.slice(0, 4)))));
      if (idx < 0) idx = arms.findIndex((A, k) => !used.has(k));
      if (idx >= 0) used.add(idx); else idx = extra++;
      map[label] = PALETTE[idx % PALETTE.length];
      return map[label];
    };
  }

  // ---------- boot + live updates ----------
  async function boot() {
    let st;
    try { st = await api('/api/state'); } catch {
      $('#main').append(h('div', { class: 'welcome' }, h('div', { class: 'wbox' }, h('div', null, h('h1', { style: 'font:400 40px var(--serif)' }, 'Lost the connection.'), h('p', null, 'Close this window and open Glassbox again from its icon.')))));
      return;
    }
    S.sessions = st.sessions; S.settings = st.settings; S.accounts = st.accounts;
    S.ui = { ...DEFAULT_UI, ...(st.settings.ui || {}) };
    applyPrefs(); setupResizers();
    renderTop(); renderSide();
    connect();
    const hash = decodeURIComponent(location.hash.slice(1));
    const live = S.sessions.find((s) => s.isLive && !s.virtual);
    if (hash && S.sessions.some((s) => s.id === hash)) openSession(hash);
    else if (live) openSession(live.id);
    else renderWelcome();
    $('#search').addEventListener('input', (e) => { S.search = e.target.value; renderSide(); });
    $('#sideToggle').addEventListener('click', () => toggleSide());
    $('#scrim').addEventListener('click', () => { S.sideFloatOpen = false; if (isDetFloat()) S.detailsOpen = false; layout(); });
    setInterval(tick, 1000);
    let rz = 0;
    window.addEventListener('resize', () => { layout(); clearTimeout(rz); rz = setTimeout(() => { drawScope(); redrawCharts(); }, 120); });
    new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(() => { drawScope(); }, 60); }).observe($('#main'));
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', (e) => { const m = $('#menu'); if (!m.hidden && !m.contains(e.target) && !e.target.closest('[data-menu]')) m.hidden = true; });
  }
  function onKey(e) {
    if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(e.key)) S.scrollIntent = Date.now();
    if (e.key === 'Escape') {
      const m = $('#menu'); if (!m.hidden) { m.hidden = true; return; }
      if (e.target.closest('input, textarea')) { e.target.blur(); return; }
      if (S.replay || S.cursorT != null) { stopReplay(); clearCursor(); return; }
      if (S.detailsOpen) { closeDetails(); return; }
      if (S.sideFloatOpen) { S.sideFloatOpen = false; layout(); }
      return;
    }
    if (e.target.closest('input, textarea, select, dialog')) { S.lastTypeAt = Date.now(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // If the box you were typing in just went away (say an approval card took its place), the next
    // few keys must not turn into shortcuts: a space would start a replay, a T would fold the timeline.
    if (Date.now() - (S.lastTypeAt || 0) < 2000) return;
    if (e.key === '[') { e.preventDefault(); toggleSide(); }
    else if (e.key === ']') { e.preventDefault(); if (S.detailsOpen) closeDetails(); else if (S.cur) openDetails(); }
    else if (e.key === '/') { e.preventDefault(); toggleSide(true); setTimeout(() => $('#search').focus(), 0); }
    else if (e.key === 't' && S.cur) { e.preventDefault(); const f = traceFolded(); S.readingBack = false; savePref({ trace: f ? (S.ui.trace === 'hidden' ? 'auto' : S.ui.trace) : 'hidden' }); renderTrace(); }
    else if (e.key === ' ' && S.cur) { e.preventDefault(); if (S.replay) stopReplay(); else startReplay(); }
  }

  function connect() {
    const es = new EventSource('/api/stream');
    const on = (t, fn) => es.addEventListener(t, (m) => { try { fn(JSON.parse(m.data)); } catch (err) { console.error(t, err); } });
    on('sessions', (list) => { S.sessions = list; renderSide(); });
    on('events', (d) => {
      const s = S.sessions.find((x) => x.id === d.id);
      if (s) Object.assign(s, d.meta);
      if (S.cur && S.cur.id === d.id) applyEvents(d.add || [], d.upd || [], d.stats, d.meta);
    });
    on('reload', (d) => { if (S.cur && S.cur.id === d.id) openSession(d.id, !S.cur.meta.virtual); });
    on('control', (d) => {
      if (!S.cur || S.cur.id !== d.id) return;
      const before = heldKeys();
      S.cur.control = d.control;
      renderDock(); drawScope();
      const after = heldKeys();
      const byTool = new Map(S.cur.events.filter((e) => e.toolId).map((e) => [e.toolId, e.id]));
      for (const k of new Set([...before, ...after])) if (before.has(k) !== after.has(k) && byTool.has(k)) rerenderEvent(byTool.get(k));
      refreshMoment();
    });
    on('live', (d) => {
      const s = S.sessions.find((x) => x.id === d.id);
      if (s) s.live = d.live;
      if (S.cur && S.cur.id === d.id) { S.cur.live = d.live; renderDock(); refreshMoment(); }
    });
    on('launch', (d) => {
      if (!d) return;
      const s = S.sessions.find((x) => x.id === d.sessionId);
      if (s) s.launch = d;
      if (S.cur && S.cur.id === d.sessionId) { S.cur.launch = d; renderDock(); }
      if (d.error && d.state === 'exited') toast(`Agent stopped: ${oneLine(d.error, 220)}`, true);
    });
    on('accounts', (a) => { S.accounts = a; renderTop(); if (S.dialogKind === 'accounts') renderAccountsDialog(); if (S.dialogKind === 'new') renderNewAgentDialog(); if (!S.cur) renderWelcomeIfShown(); });
    on('settings', (st) => { S.settings = st; renderTop(); if (S.cur) renderDock(); if (S.dialogKind === 'settings') renderSettingsDialog(); });
  }

  let tickN = 0;
  function tick() {
    tickN += 1;
    const el = $('#dockElapsed');
    if (el && el.dataset.since) el.textContent = dur(Date.now() - Number(el.dataset.since));
    if (S.cur && !S.replay && (S.cur.meta.isLive || S.cur.events.some((e) => e.status === 'running'))) {
      drawScope();
      for (const n of document.querySelectorAll('[data-run-since]')) n.textContent = dur(Date.now() - Number(n.dataset.runSince));
    }
    if (tickN % 30 === 0) renderSide();
  }

  // ---------- top bar ----------
  function renderTop() {
    const el = $('#topRight');
    el.innerHTML = '';
    const a = S.accounts || {};
    const pill = (key, name) => {
      const x = a[key];
      const cls = !x ? '' : x.signedIn ? 'go' : x.installed ? 'wait' : '';
      const tip = !x ? 'Checking…' : x.signedIn ? `Signed in${x.method ? ' · ' + x.method : ''}` : x.installed ? 'Installed, not signed in' : 'Not installed';
      return h('button', { class: 'acct', title: `${name}: ${tip}`, onclick: openAccounts }, h('span', { class: 'dot ' + cls }), h('span', { class: 'n' }, name));
    };
    el.append(
      pill('claude', 'Claude'), pill('codex', 'ChatGPT'),
      h('span', { class: 'vsep' }),
      h('button', { class: 'switch' + (S.settings.liveControl ? ' on' : ''), title: 'Lets you pause, step and message Claude Code sessions', onclick: openSettings }, h('i'), 'Live control'),
      h('span', { class: 'vsep' }),
      h('button', { class: 'btn primary sm', onclick: openNewAgent }, I('plus'), 'New agent'),
      h('button', { class: 'iconbtn', title: 'Appearance', 'aria-label': 'Appearance', onclick: openAppearance }, I('palette')),
      h('button', { class: 'iconbtn', title: 'Settings', 'aria-label': 'Settings', onclick: openSettings }, I('gear')),
    );
  }

  // ---------- sessions list ----------
  function liveText(live, launch) {
    if (live) {
      switch (live.state) {
        case 'tool': return live.tool ? `Running: ${live.tool.title}` : 'Working';
        case 'held': return live.note || 'Waiting for you';
        case 'permission': return live.note || 'Waiting for your OK';
        case 'thinking': return live.note || 'Thinking';
        case 'idle': return live.note || 'Waiting for you';
        case 'ended': return 'Ended';
        default: break;
      }
    }
    if (launch) return { starting: 'Starting…', working: 'Working', idle: 'Finished its turn', exited: 'Stopped' }[launch.state] || '';
    return 'Active now';
  }
  function titleOf(s) { return cleanTitle(s.title) || cleanTitle(s.firstPrompt) || (s.virtual ? 'Demo: an agent runs an experiment' : 'Untitled session'); }
  function sideItem(s) {
    const meta = [s.virtual ? null : s.project, SOURCE(s)].filter(Boolean).join(' · ');
    return h('div', { class: 'sitem' + (S.cur && S.cur.id === s.id ? ' cur' : ''), title: s.cwd || '', onclick: () => { openSession(s.id); if (isSideFloat()) { S.sideFloatOpen = false; layout(); } } },
      h('span', { class: 'dot ' + (s.isLive ? 'live' : '') }),
      h('div', { class: 'stitle-s' }, titleOf(s)),
      h('div', { class: 'stime' }, s.isLive ? 'live' : ago(s.updatedAt)),
      h('div', { class: 'smeta' }, meta),
      s.isLive ? h('div', { class: 'slive' }, oneLine(liveText(s.live, s.launch), 70)) : null);
  }
  function renderSide() {
    const list = $('#sideList');
    const keep = list.scrollTop;
    list.innerHTML = '';
    const q = S.search.trim().toLowerCase();
    const all = S.sessions.filter((s) => !q || [s.project, s.cwd, s.title, s.firstPrompt].some((x) => x && x.toLowerCase().includes(q)));
    const real = all.filter((s) => !s.virtual);
    const live = real.filter((s) => s.isLive);
    const rest = real.filter((s) => !s.isLive);
    const group = (label, items, right) => { if (!items.length) return; list.append(h('div', { class: 'side-group' }, h('span', null, label), right ? h('span', null, right) : null)); items.forEach((s) => list.append(sideItem(s))); };
    group('Live now', live);
    const day = 86400000; const t0 = new Date(); t0.setHours(0, 0, 0, 0);
    const used = new Set();
    for (const [label, test] of [['Today', (t) => t >= +t0], ['Yesterday', (t) => t >= +t0 - day], ['This week', (t) => t >= +t0 - 6 * day], ['Earlier', () => true]]) {
      const items = rest.filter((s) => !used.has(s.id) && test(s.updatedAt || 0));
      items.forEach((s) => used.add(s.id));
      group(label, items.slice(0, 150));
    }
    if (!real.length) list.append(h('div', { class: 'side-empty' }, q ? 'No sessions match.' : 'No agent sessions on this computer yet. Run Claude Code, Codex or a Claude app task and it appears here by itself, or start one with New agent.'));
    group('Try it', all.filter((s) => s.virtual));
    list.scrollTop = keep;
  }

  // ---------- the timeline ----------
  // Time is squeezed: idle gaps longer than 20 s are drawn as 20 s so bursts of work stay readable.
  function timeMap(events, liveNow) {
    const now = Date.now();
    const times = [];
    for (const e of events) { if (!e.t) continue; times.push(e.t); if (e.kind === 'tool') times.push(e.endT || (e.status === 'running' ? now : e.t)); }
    if (liveNow) times.push(now);
    if (!times.length) return null;
    times.sort((a, b) => a - b);
    const T = [times[0]]; const V = [0];
    for (let i = 1; i < times.length; i++) { const gap = times[i] - T[T.length - 1]; if (gap <= 0) continue; T.push(times[i]); V.push(V[V.length - 1] + Math.min(gap, 20000)); }
    const vmax = Math.max(V[V.length - 1], 1);
    const vOf = (t) => {
      if (t <= T[0]) return 0;
      if (t >= T[T.length - 1]) return V[V.length - 1];
      let lo = 0; let hi = T.length - 1;
      while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (T[mid] <= t) lo = mid; else hi = mid; }
      const seg = T[hi] - T[lo];
      return V[lo] + (seg ? ((t - T[lo]) / seg) * (V[hi] - V[lo]) : 0);
    };
    const tOf = (v) => {
      if (v <= 0) return T[0];
      if (v >= vmax) return T[T.length - 1];
      let lo = 0; let hi = V.length - 1;
      while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (V[mid] <= v) lo = mid; else hi = mid; }
      const seg = V[hi] - V[lo];
      return T[lo] + (seg ? ((v - V[lo]) / seg) * (T[hi] - T[lo]) : 0);
    };
    return { t0: T[0], t1: T[T.length - 1], vmax, vOf, tOf, real: T[T.length - 1] - T[0] };
  }

  function paintScope(cv, events, lanes, names, opts) {
    const W = cv.clientWidth || cv.parentElement.clientWidth;
    const mini = !!opts.mini;
    const BAND = opts.band || 58; const TOP = mini ? 4 : 22; const BOT = mini ? 4 : 20;
    const H = opts.height || TOP + lanes.length * BAND + BOT;
    const dpr = window.devicePixelRatio || 1;
    cv.style.height = H + 'px';
    cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext('2d');
    g.scale(dpr, dpr);
    const L = opts.left == null ? (mini ? 8 : lanes.length > 1 ? 84 : 12) : opts.left;
    const R = opts.pending && opts.pending.length ? 50 : 16;
    const hits = [];
    g.strokeStyle = GLASS.grid; g.lineWidth = 1;
    for (let i = 0; i <= 10; i++) { const x = Math.round(L + (i / 10) * (W - L - R)) + 0.5; g.beginPath(); g.moveTo(x, TOP - 8); g.lineTo(x, H - BOT + 3); g.stroke(); }
    g.font = '10.5px "Fragment Mono", Consolas, monospace';
    if (lanes.length > 1 && !mini) {
      lanes.forEach((a, k) => {
        const y = TOP + k * BAND;
        g.fillStyle = k === 0 ? GLASS.ink : '#f39bd0'; g.textAlign = 'left';
        g.fillText(oneLine(names(a), 11), 10, y + Math.min(BAND - 8, 18));
      });
    }
    // a small key of colours, top right
    if (W > 520 && !opts.noKey && !mini) {
      g.font = '10px "Instrument Sans", "Segoe UI", sans-serif';
      let x = W - R;
      const keys = ['run', 'edit', 'read', 'web', 'delegate'];
      for (let i = keys.length - 1; i >= 0; i--) {
        const c = CAT[keys[i]]; const w = g.measureText(c.label).width;
        x -= w; g.fillStyle = GLASS.ink2; g.textAlign = 'left'; g.fillText(c.label, x, 13);
        x -= 11; g.fillStyle = c.hex; g.fillRect(x, 6, 7, 7); x -= 12;
      }
    }
    const tm = timeMap(events, opts.live);
    if (!tm) { g.fillStyle = GLASS.ink2; g.textAlign = 'left'; g.font = '11px "Instrument Sans", sans-serif'; g.fillText('Nothing yet. Each step appears here as a pulse when it runs.', L + 6, TOP + Math.min(BAND, 40) / 2 + 4); return { hits, tm: null, L, R, W, H, TOP, BAND }; }
    const X = (t) => L + (tm.vOf(t) / tm.vmax) * (W - L - R);
    const now = Date.now();
    lanes.forEach((a, k) => {
      const y0 = TOP + (k + 1) * BAND - 8; const amp = BAND - 16;
      const evs = events.filter((e) => e.agent === a && e.t);
      const tools = evs.filter((e) => e.kind === 'tool').sort((p, q) => p.t - q.t);
      g.save(); g.strokeStyle = GLASS.base; g.lineWidth = 1.4;
      g.beginPath(); g.moveTo(evs.length ? X(evs[0].t) : L, y0 + 0.5); g.lineTo(opts.live ? W - R : X(tm.t1), y0 + 0.5); g.stroke(); g.restore();
      for (const e of tools) {
        const c = C(e.cat);
        const x0 = X(e.t);
        const end = e.endT || (e.status === 'running' ? now : e.t);
        const x1 = Math.max(x0 + 3, X(end));
        const top = y0 - amp * c.h;
        const sel = opts.sel && e.id === opts.sel;
        if (opts.heldKeys && e.toolId && opts.heldKeys.has(e.toolId) && e.status === 'running') {
          g.save(); g.setLineDash([3, 3]); g.strokeStyle = GLASS.cursor; g.fillStyle = '#ffad0a22'; g.lineWidth = 1.6; g.shadowColor = GLASS.cursor; g.shadowBlur = 8;
          const hx1 = Math.max(x0 + 16, x1);
          g.fillRect(x0, top, hx1 - x0, y0 - top); g.strokeRect(x0 + 0.5, top + 0.5, hx1 - x0, y0 - top);
          g.setLineDash([]); g.shadowBlur = 0; g.fillStyle = GLASS.cursor; g.font = '600 9px "Instrument Sans", sans-serif'; g.textAlign = 'center';
          if (!mini) g.fillText('WAITING', (x0 + hx1) / 2, Math.max(TOP - 6, top - 4)); g.restore();
          hits.push({ x0: x0 - 2, x1: hx1 + 2, y0: TOP + k * BAND, y1: TOP + (k + 1) * BAND, e });
          continue;
        }
        g.save();
        g.fillStyle = c.hex + (sel ? '55' : '2b');
        g.fillRect(x0, top, x1 - x0, y0 - top);
        g.shadowColor = c.hex; g.shadowBlur = sel ? 14 : (e.status === 'running' ? 12 : 5);
        g.strokeStyle = e.status === 'error' ? '#ff5a4f' : c.hex; g.lineWidth = sel ? 2.4 : 1.6; g.lineJoin = 'miter';
        g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0, top); g.lineTo(x1, top); g.lineTo(x1, y0); g.stroke();
        if (e.status === 'running') { g.fillStyle = '#fff'; g.beginPath(); g.arc(x1, top, 3, 0, Math.PI * 2); g.fill(); }
        g.restore();
        hits.push({ x0: x0 - 2, x1: x1 + 2, y0: TOP + k * BAND, y1: TOP + (k + 1) * BAND, e });
      }
      for (const e of evs) {
        if (e.kind === 'tool') continue;
        const x = X(e.t);
        if (e.kind === 'thought' || e.kind === 'say') {
          g.save(); g.fillStyle = e.kind === 'thought' ? GLASS.voice : GLASS.ink2;
          g.beginPath(); g.moveTo(x, y0 - 4); g.lineTo(x + 3.5, y0); g.lineTo(x, y0 + 4); g.lineTo(x - 3.5, y0); g.closePath(); g.fill(); g.restore();
          hits.push({ x0: x - 5, x1: x + 5, y0: y0 - 9, y1: y0 + 9, e, point: true });
        } else if (e.kind === 'user' && !mini) {
          const yt = TOP + k * BAND;
          g.save(); g.fillStyle = '#ffffff'; g.strokeStyle = '#ffffff44';
          g.beginPath(); g.moveTo(x, yt + 2); g.lineTo(x + 4.5, yt - 5); g.lineTo(x - 4.5, yt - 5); g.closePath(); g.fill();
          g.setLineDash([2, 3]); g.beginPath(); g.moveTo(x + 0.5, yt + 2); g.lineTo(x + 0.5, y0); g.stroke(); g.restore();
          hits.push({ x0: x - 6, x1: x + 6, y0: yt - 8, y1: yt + 10, e, point: true });
        }
      }
    });
    for (const p of opts.pending || []) {
      let k = lanes.indexOf(p.agentId || 'main'); if (k < 0) k = 0;
      const y0 = TOP + (k + 1) * BAND - 8; const amp = BAND - 16;
      const top = y0 - amp * C(p.cat).h; const x0 = W - R + 9; const x1 = W - 10;
      g.save(); g.setLineDash([3, 3]); g.strokeStyle = GLASS.cursor; g.fillStyle = '#ffad0a22'; g.lineWidth = 1.6; g.shadowColor = GLASS.cursor; g.shadowBlur = 8;
      g.fillRect(x0, top, x1 - x0, y0 - top); g.strokeRect(x0 + 0.5, top + 0.5, x1 - x0, y0 - top);
      g.setLineDash([]); g.shadowBlur = 0; g.fillStyle = GLASS.cursor; g.font = '600 9px "Instrument Sans", sans-serif'; g.textAlign = 'center';
      if (!mini) g.fillText('NEXT', (x0 + x1) / 2, Math.max(TOP - 6, top - 4)); g.restore();
    }
    if (!mini) {
      g.font = '10.5px "Fragment Mono", Consolas, monospace';
      g.fillStyle = GLASS.ink2; g.textAlign = 'left';
      g.fillText(clock(tm.t0), L, H - 5);
      g.textAlign = 'right';
      g.fillText(opts.live ? 'now' : clock(tm.t1), W - R, H - 5);
    }
    if (opts.live) { g.save(); g.strokeStyle = '#ff5b1f'; g.shadowColor = '#ff5b1f'; g.shadowBlur = 8; g.beginPath(); g.moveTo(W - R + 0.5, TOP - 6); g.lineTo(W - R + 0.5, H - BOT); g.stroke(); g.restore(); }
    const ct = opts.cursorT != null ? opts.cursorT : opts.hoverT;
    if (ct != null) {
      const x = Math.round(X(ct)) + 0.5;
      g.save(); g.strokeStyle = GLASS.cursor; g.shadowColor = GLASS.cursor; g.shadowBlur = 6; g.setLineDash(opts.cursorT != null ? [] : [3, 3]);
      g.beginPath(); g.moveTo(x, TOP - 6); g.lineTo(x, H - BOT); g.stroke(); g.restore();
      if (!opts.noClock && !mini) {
        const label = clock(ct);
        g.font = '11px "Fragment Mono", Consolas, monospace';
        const w = g.measureText(label).width + 10;
        const bx = Math.min(Math.max(x - w / 2, L), W - R - w);
        g.fillStyle = GLASS.cursor; g.fillRect(bx, H - BOT + 2, w, 15);
        g.fillStyle = '#121618'; g.textAlign = 'left'; g.fillText(label, bx + 5, H - BOT + 13);
      }
    }
    return { hits, tm, L, R, W, H, TOP, BAND };
  }

  // Auto height follows the room the story area has, not the whole window.
  function mainHeight() { const m = $('#main'); return (m && m.clientHeight) || innerHeight - 48; }
  function traceSize() {
    const t = S.ui.trace;
    if (t !== 'auto' && t !== 'hidden') return t;
    const hgt = mainHeight();
    return hgt < 640 ? 'small' : hgt < 900 ? 'medium' : 'large';
  }
  // Folded to a thin strip: when you fold it (T), while you scroll back through the story,
  // and when the window is too short to give both the timeline and the story room.
  function traceFolded() {
    if (S.replay) return false;
    if (S.ui.trace === 'hidden') return true;
    if (S.readingBack && S.cursorT == null) return true;
    return S.ui.trace === 'auto' && mainHeight() < 520;
  }
  let SCOPE = null;
  function drawScope() {
    const cv = $('#scope');
    if (!cv || !S.cur || !cv.isConnected || cv.offsetParent === null) return;
    const c = S.cur;
    const lanes = c.agents.slice(0, 6);
    if (!lanes.length) lanes.push('main');
    const mini = traceFolded();
    const size = traceSize();
    const band = mini ? 24 : ({ small: 38, medium: 54, large: 74 }[size] || 54) * (lanes.length > 2 ? 0.72 : lanes.length === 2 ? 0.85 : 1);
    const pending = !S.replay && c.control ? (c.control.pending || []).filter((p) => !c.events.some((e) => e.toolId === p.key)) : [];
    SCOPE = paintScope(cv, mini ? c.events.map((e) => (e.agent === 'main' ? e : { ...e, agent: 'main' })) : c.events, mini ? ['main'] : lanes, agentName, {
      live: c.meta.isLive && !S.replay && S.cursorT == null,
      pending: mini ? pending.map((p) => ({ ...p, agentId: 'main' })) : pending,
      heldKeys: S.replay ? null : heldKeys(), sel: S.sel, cursorT: S.cursorT, hoverT: S.hoverT, band: Math.round(band), mini,
    });
  }
  function scopeEventAt(ev) {
    if (!SCOPE) return null;
    const r = ev.target.getBoundingClientRect();
    const x = ev.clientX - r.left; const y = ev.clientY - r.top;
    const cand = SCOPE.hits.filter((hh) => x >= hh.x0 && x <= hh.x1 && y >= hh.y0 && y <= hh.y1);
    const t = SCOPE.tm && x >= SCOPE.L ? SCOPE.tm.tOf(Math.min(1, (x - SCOPE.L) / (SCOPE.W - SCOPE.L - SCOPE.R)) * SCOPE.tm.vmax) : null;
    return { hit: cand.find((hh) => hh.point) || cand[cand.length - 1] || null, t };
  }
  function scopeHover(ev) {
    const r = scopeEventAt(ev);
    if (!r) return;
    S.hoverT = r.t;
    if (!S.replay) drawScope();
    const tip = $('#tip');
    if (!r.hit) { tip.hidden = true; return; }
    const e = r.hit.e;
    tip.innerHTML = '';
    tip.append(h('b', null, e.kind === 'tool' ? e.title : e.kind === 'thought' ? 'Thinking' : e.kind === 'user' ? 'You asked' : 'Says'),
      e.kind === 'tool' ? `${C(e.cat).label} · ${clock(e.t)} · ${e.status === 'running' ? 'running' : dur((e.endT || e.t) - e.t)}${e.status === 'error' ? ' · failed' : ''}` : `${clock(e.t)} · ${oneLine(e.text, 120)}`);
    tip.hidden = false;
    tip.style.left = Math.min(ev.clientX + 14, window.innerWidth - 370) + 'px';
    tip.style.top = (ev.clientY + 16) + 'px';
  }
  function scopeLeave() { S.hoverT = null; $('#tip').hidden = true; if (!S.replay) drawScope(); }
  function scopeClick(ev) {
    const r = scopeEventAt(ev);
    if (!r) return;
    stopReplay();
    const wasFolded = traceFolded(); S.readingBack = false;
    if (r.hit) { const real = S.cur.byId.get(r.hit.e.id) || r.hit.e; if (S.filter !== 'all' && real.agent !== S.filter) setFilter('all'); S.cursorT = real.t; select(real.id, { scroll: true, expand: true }); }
    else if (r.t != null) { S.cursorT = r.t; const e = momentAt(r.t); if (e) select(e.id, { scroll: true }); else { drawScope(); refreshMoment(); } }
    applyFuture(); if (wasFolded !== traceFolded()) renderTrace(); else renderScopeCtl();
  }

  // ---------- replay ----------
  function startReplay() {
    const c = S.cur;
    if (!c) return;
    const tm = timeMap(c.events, false);
    if (!tm) return;
    stopReplay();
    if (S.view !== 'story') setView('story');
    S.follow = false; S.readingBack = false;
    let v = S.cursorT != null && S.cursorT < tm.t1 - 500 ? tm.vOf(S.cursorT) : 0;
    let last = performance.now(); let lastScroll = 0; let lastUnit = null;
    S.replay = { raf: 0 };
    const frame = (now) => {
      if (!S.replay || !S.cur || S.cur.id !== c.id) return;
      v += (now - last) * S.speed; last = now;
      if (v >= tm.vmax) { S.cursorT = tm.t1; stopReplay(); drawScope(); refreshMoment(); applyFuture(); return; }
      S.cursorT = tm.tOf(v);
      const at = momentAt(S.cursorT);
      const atU = at && c.unitByEv.get(at.id);
      if (atU && atU.turn && !turnOpen(atU.turn)) { S.turnOpen.set(atU.turn, true); paintFeed(); }
      if (at && at.id !== S.sel) { const prevU = S.sel && c.unitByEv.get(S.sel); S.sel = at.id; if (prevU) rerenderUnit(prevU); const u = c.unitByEv.get(at.id); if (u && u !== prevU) rerenderUnit(u); if (S.detailsOpen) renderInspector(); }
      drawScope(); refreshMoment(); applyFuture();
      const u = at && c.unitByEv.get(at.id);
      if (u && u !== lastUnit && now - lastScroll > 250) { lastUnit = u; lastScroll = now; scrollToMoment(); }
      S.replay.raf = requestAnimationFrame(frame);
    };
    S.replay.raf = requestAnimationFrame(frame);
    renderTrace();
  }
  function stopReplay() { if (S.replay) { cancelAnimationFrame(S.replay.raf); S.replay = null; renderTrace(); } }
  function renderScopeCtl() {
    const el = $('#scopeCtl');
    if (!el) return;
    el.innerHTML = '';
    const speeds = [4, 8, 16, 32];
    const folded = traceFolded();
    const speed = h('button', { class: 'btn ghost sm mono', title: 'Replay speed', onclick: () => { S.speed = speeds[(speeds.indexOf(S.speed) + 1) % speeds.length]; renderScopeCtl(); } }, `${S.speed}×`);
    el.append(...[
      S.cursorT != null && !S.replay && !folded ? h('button', { class: 'btn ghost sm', onclick: clearCursor }, I('x'), S.cur && S.cur.meta.isLive ? 'Back to live' : 'Clear') : null,
      S.replay ? h('button', { class: 'btn sm', onclick: () => stopReplay() }, I('pause'), 'Stop') : folded ? null : h('button', { class: 'btn ghost sm', title: 'Play the whole session back (Space)', onclick: startReplay }, I('replay'), 'Replay'),
      S.replay ? speed : null,
      h('button', { class: 'iconbtn', title: folded ? 'Open the timeline (T)' : 'Fold the timeline into a strip (T)', onclick: () => { if (folded) { S.readingBack = false; savePref({ trace: S.ui.trace === 'hidden' ? 'auto' : S.ui.trace }); } else savePref({ trace: 'hidden' }); renderTrace(); } }, I(folded ? 'chevd' : 'chevu')),
    ].filter(Boolean));
  }
  function applyFuture() {
    const c = S.cur; if (!c) return;
    const t = S.cursorT;
    for (const u of c.units) {
      if (!u.el) continue;
      const first = u.evs.find((e) => e.t);
      u.el.classList.toggle('future', t != null && !!first && first.t > t + 1);
    }
  }
  function scrollToMoment() {
    const e = momentAt(S.cursorT);
    if (!e) return;
    const u = S.cur.unitByEv.get(e.id);
    if (u && u.el) {
      const feed = $('#feed'); const r = u.el.getBoundingClientRect(); const fr = feed.getBoundingClientRect();
      if (r.top < fr.top + 20 || r.top > fr.bottom - 140) feed.scrollTo({ top: feed.scrollTop + (r.top - fr.top) - 30, behavior: S.ui.motion === 'reduced' ? 'auto' : 'smooth' });
    }
  }

  // ---------- "now": what it is doing at the cursor, or right now ----------
  function momentAt(t) {
    const c = S.cur; if (!c || t == null) return null;
    let best = null;
    for (const e of c.events) {
      if (!e.t || e.t > t + 1) continue;
      if (e.kind === 'tool' && e.t <= t && (e.endT || (e.status === 'running' ? Infinity : e.t)) >= t) return e;
      if (!best || e.t >= best.t) best = e;
    }
    return best;
  }
  function currentMoment() {
    const c = S.cur;
    if (S.cursorT != null) return { e: momentAt(S.cursorT), mode: 'at' };
    const held = c.control && c.control.pending && c.control.pending[0];
    if (held) {
      const e = c.events.find((x) => x.toolId === held.key);
      return { e: e || { id: null, kind: 'tool', cat: held.cat, title: held.title, sub: held.sub, t: held.since || Date.now(), status: 'running', agent: held.agentId || 'main' }, mode: 'held', pending: held };
    }
    const running = [...c.events].reverse().find((e) => e.kind === 'tool' && e.status === 'running');
    if (running && (c.meta.isLive || !S.sel)) return { e: running, mode: 'now' };
    if (S.sel && c.byId.get(S.sel) && !c.meta.isLive) return { e: c.byId.get(S.sel), mode: 'sel' };
    const last = [...c.events].reverse().find((e) => e.kind !== 'system');
    return { e: last || null, mode: c.meta.isLive ? 'now' : 'last' };
  }
  function whyFor(e) {
    const list = S.cur.events.filter((x) => x.agent === e.agent);
    const i = list.indexOf(e);
    for (let j = i - 1; j >= 0 && j >= i - 14; j--) { if (list[j].kind === 'thought' || list[j].kind === 'say') return list[j]; if (list[j].kind === 'user') break; }
    return null;
  }
  let momentKey = '';
  function refreshMoment() {
    const el = $('#now');
    if (!el || !S.cur) return;
    const { e, mode, pending } = currentMoment();
    // Only for a moment you picked on the timeline (or a replay). Otherwise the story right below
    // already shows the latest step, and the card at the bottom shows anything waiting for you.
    const show = !traceFolded() && mode === 'at';
    el.hidden = !show;
    if (!show) return;
    const key = [e && (e.id || e.title), mode, e && e.status, e && e.endT, S.cursorT != null ? Math.round(S.cursorT / 1000) : ''].join('|');
    if (key === momentKey && el.childNodes.length) return;
    momentKey = key;
    el.innerHTML = '';
    el.className = 'now' + (mode === 'held' ? ' held' : mode === 'now' && S.cur.meta.isLive ? ' live' : '');
    if (!e) { el.append(h('div', { class: 'when' }, h('span', { class: 'label' }, 'Now'), h('b', null, '—')), h('div', { class: 'what' }, h('div', { class: 't' }, h('span', null, 'Waiting for the first step'))), h('div')); return; }
    const isTool = e.kind === 'tool';
    const c = isTool ? C(e.cat) : null;
    const lab = { at: 'At cursor', sel: 'Selected', held: 'Waiting for you', now: S.cur.meta.isLive ? 'Now' : 'Last step', last: 'Last step' }[mode];
    const why = isTool ? (e.id ? whyFor(e) : [...S.cur.events].reverse().find((x) => x.agent === e.agent && (x.kind === 'thought' || x.kind === 'say'))) : null;
    const title = isTool ? e.title : e.kind === 'user' ? `You asked: ${oneLine(e.text, 120)}` : oneLine(e.text, 160);
    const running = isTool && e.status === 'running' && mode !== 'at' && !pending;
    el.append(
      h('div', { class: 'when' }, h('span', { class: 'label' }, lab), h('b', null, clock(S.cursorT != null ? S.cursorT : e.t))),
      h('div', { class: 'what' },
        h('div', { class: 't' }, isTool ? h('span', { class: 'kd', style: `background:var(${c.v})` }) : null, isTool ? h('span', { class: 'faint', style: 'font-weight:600;flex:none' }, c.label) : null, h('span', { style: isTool || e.kind === 'user' ? '' : 'font-family:var(--thought-face);font-style:var(--thought-style);font-weight:400' }, title)),
        why ? h('div', { class: 'why' }, '“', oneLine(why.text, 200), '”') : (isTool && e.sub ? h('div', { class: 'why', style: 'font-family:var(--mono);font-style:normal;font-size:.86em' }, oneLine(e.sub, 160)) : null)),
      pending ? h('div', { class: 'dur' }, h('div', { style: 'color:var(--wait);font-weight:600' }, 'not run yet'), h('div', null, 'Allow or block below'))
        : h('div', { class: 'dur' }, isTool ? h('div', { class: 'faint' }, e.status === 'error' ? 'failed after' : running ? 'running for' : e.status === 'running' ? 'in progress' : 'took') : null,
          isTool ? (running ? h('div', { 'data-run-since': e.t }, dur(Date.now() - e.t)) : h('div', null, e.endT ? dur(e.endT - e.t) : '')) : null));
    el.onclick = () => { if (e.id) select(e.id, { scroll: true, expand: true, details: true }); };
  }

  // ---------- welcome ----------
  function renderWelcomeIfShown() { if ($('.welcome')) renderWelcome(); }
  let welcomeAnim = 0;
  function renderWelcome() {
    S.cur = null; S.sel = null; stopReplay(); S.detailsOpen = false; layout();
    try { history.replaceState(null, '', location.pathname); } catch { /* ignore */ }
    renderSide();
    const main = $('#main'); main.innerHTML = '';
    const a = S.accounts || {};
    const signed = (a.claude && a.claude.signedIn) || (a.codex && a.codex.signedIn);
    const live = S.sessions.find((s) => s.isLive && !s.virtual);
    const recent = S.sessions.find((s) => !s.virtual);
    const check = (on, text, btn) => h('div', { class: 'check' }, h('span', { class: 'dot ' + (on ? 'go' : '') }), h('span', null, text), btn);
    const cv = h('canvas');
    main.append(h('div', { class: 'welcome' }, h('div', { class: 'wbox' },
      h('div', { class: 'whero' },
        h('div', null,
          h('h1', null, 'See inside ', h('em', null, 'your agents.')),
          h('p', null, 'Glassbox shows what Claude Code, Codex and Claude app tasks are doing as they work: every thought, command and edit, when it happened, how long it took and why. Pause it, step it, or tell it something.')),
        h('div', { class: 'wglass glass' }, cv)),
      h('div', { class: 'wkeys' },
        h('button', { class: 'wkey', onclick: () => openSession('demo') }, h('b', null, I('wave'), 'Watch the demo'), h('span', null, 'An agent runs a small experiment. Try pausing it, blocking a step, and fact-checking what it says.')),
        h('button', { class: 'wkey', onclick: () => (live || recent ? openSession((live || recent).id) : openNewAgent()) }, h('b', null, I('eye'), live ? 'Open the live session' : recent ? 'Open your latest session' : 'No sessions yet'), h('span', null, live ? `${titleOf(live)}` : recent ? `${titleOf(recent)} · ${ago(recent.updatedAt)} ago` : 'Sessions on this computer appear here by themselves.')),
        h('button', { class: 'wkey', onclick: openNewAgent }, h('b', null, I('plus'), 'Start an agent'), h('span', null, 'Give Claude or Codex a task in a folder and approve its steps as it goes.'))),
      h('div', { class: 'checklist' },
        check(signed, 'Sign in with your Claude or ChatGPT account, through the official Claude Code or Codex sign-in.', h('button', { class: 'btn sm', onclick: openAccounts }, signed ? 'Accounts' : 'Sign in')),
        check(!!S.settings.liveControl, 'Turn on Live control to pause, step and message Claude Code sessions, even ones started in a terminal.', h('button', { class: 'btn sm', onclick: openSettings }, S.settings.liveControl ? 'On' : 'Turn on')),
        check(!!recent, 'Use your agents as usual. Glassbox reads the session logs they already keep on this computer.')))));
    const start = Date.now() - 60000;
    const fake = []; let t = start;
    const seq = ['user', 'thought', 'read', 'read', 'thought', 'edit', 'run', 'thought', 'web', 'edit', 'run', 'run', 'thought', 'edit', 'run'];
    seq.forEach((k, i) => {
      t += 1500 + (i % 3) * 900;
      if (k === 'thought' || k === 'user') fake.push({ id: 'f' + i, kind: k, t, agent: 'main', text: '' });
      else fake.push({ id: 'f' + i, kind: 'tool', cat: k, t, endT: t + (k === 'run' ? 5200 : 1400), status: 'ok', agent: k === 'web' || (k === 'read' && i === 3) ? 'helper' : 'main', title: '' });
    });
    cancelAnimationFrame(welcomeAnim);
    const span = fake[fake.length - 1].endT - start;
    const loop = () => {
      if (!cv.isConnected) return;
      const phase = ((Date.now() / 1000) % 13) / 11;
      const cut = start + Math.min(1, phase) * span;
      const shown = fake.filter((e) => e.t <= cut).map((e) => (e.kind === 'tool' && e.endT > cut ? { ...e, endT: null, status: 'running' } : e));
      const nowShim = Date.now; Date.now = () => cut;
      try { paintScope(cv, shown.length ? shown : fake.slice(0, 1), ['main', 'helper'], (x) => (x === 'main' ? 'main agent' : 'helper'), { live: false, height: 240, band: 100, cursorT: cut, noClock: true, noKey: true }); } finally { Date.now = nowShim; }
      welcomeAnim = requestAnimationFrame(loop);
    };
    welcomeAnim = requestAnimationFrame(loop);
  }

  // ---------- session view ----------
  async function openSession(id, keepSel) {
    let data;
    try { data = await api('/api/session?id=' + encodeURIComponent(id)); } catch (e) { toast(e.message, true); return; }
    cancelAnimationFrame(welcomeAnim);
    stopReplay();
    const same = S.cur && S.cur.id === id;
    const prevSel = keepSel && same ? S.sel : null;
    S.cur = { id, meta: data.meta, events: [], byId: new Map(), stats: data.stats || {}, control: data.control, live: data.live, launch: data.launch, units: [], unitByEv: new Map(), scenes: new Map(), sceneOfTool: new Map(), openScene: new Map(), agents: [], childOf: new Map(), from: 0, turnIds: [], curTurn: null };
    S.sel = prevSel; S.filter = 'all'; S.fileFilter = null; S.follow = true; S.cursorT = null; S.hoverT = null; momentKey = ''; S.unseen = 0; S.readingBack = false;
    if (!same) { S.openActs = new Set(); S.closedActs = new Set(); S.turnOpen = new Map(); S.openVoices = new Set(); }
    if (!keepSel) S.view = 'story';
    for (const e of data.events) ingest(e);
    try { history.replaceState(null, '', '#' + encodeURIComponent(id)); } catch { /* ignore */ }
    renderSide(); renderShell(); buildFeed(); renderDock(); renderTrace(); refreshMoment(); scrollToEnd(true);
    if (S.view === 'files') renderFiles();
    if (S.detailsOpen) renderInspector();
  }

  function ingest(e) {
    const c = S.cur;
    c.events.push(e); c.byId.set(e.id, e);
    if (!c.agents.includes(e.agent)) c.agents.push(e.agent);
    if (e.kind === 'tool' && e.childAgent) c.childOf.set(e.childAgent, e);
    if (e.kind === 'thought' || e.kind === 'say') {
      const sc = e.kind === 'thought' ? detectScene(e.text) : null;
      if (sc) { c.scenes.set(e.id, sc); c.openScene.set(e.agent, e.id); } else if (e.kind === 'thought') c.openScene.delete(e.agent);
    } else if (e.kind === 'user') c.openScene.delete(e.agent);
    else if (e.kind === 'tool' && e.cat === 'run') {
      const sid = c.openScene.get(e.agent); const sc = sid && c.scenes.get(sid);
      if (sc && sc.toolIds.length < 4) { sc.toolIds.push(e.id); c.sceneOfTool.set(e.id, sid); }
    } else if (e.kind === 'tool' && e.cat !== 'read') {
      const sid = c.openScene.get(e.agent); const sc = sid && c.scenes.get(sid);
      if (sc && sc.toolIds.length) c.openScene.delete(e.agent);
    }
  }
  function agentName(a) {
    if (a === 'main') return 'main agent';
    const parent = S.cur && S.cur.childOf.get(a);
    if (parent && parent.delegate) return oneLine(parent.delegate.description || parent.delegate.type || 'helper', 28);
    const i = S.cur ? S.cur.agents.filter((x) => x !== 'main').indexOf(a) : 0;
    return `helper ${i + 1}`;
  }

  function applyEvents(add, upd, stats, meta) {
    const c = S.cur;
    if (meta) c.meta = { ...c.meta, ...meta };
    if (stats) c.stats = stats;
    const touched = new Set();
    let structural = false;
    const agentsBefore = c.agents.length;
    const lastToolBefore = lastToolId();
    for (const e of add) {
      if (c.byId.has(e.id)) { Object.assign(c.byId.get(e.id), e); touched.add(e.id); continue; }
      ingest(e);
      if (S.fileFilter) structural = true; else feedAdd(e);
    }
    for (const u of upd) {
      const ex = c.byId.get(u.id);
      if (ex) { Object.assign(ex, u); touched.add(u.id); if (ex.childAgent) c.childOf.set(ex.childAgent, ex); } else { ingest(u); feedAdd(u); }
    }
    if (structural) buildFeed();
    // the step that used to be the latest may fold away now that a newer one leads
    if (lastToolBefore && lastToolBefore !== lastToolId()) touched.add(lastToolBefore);
    for (const id of touched) { rerenderEvent(id); const sid = c.sceneOfTool.get(id); if (sid) rerenderEvent(sid); }
    if (S.detailsOpen && (touched.has(S.sel) || !S.sel)) renderInspectorSoon();
    renderHeaderMeta();
    if (c.agents.length !== agentsBefore || add.length) renderViewbar();
    if (S.view === 'files') renderFilesSoon();
    if (!S.replay) { drawScope(); refreshMoment(); }
    if (add.length) { if (S.follow && S.view === 'story' && !S.replay && S.cursorT == null) scrollToEnd(); else { S.unseen += add.length; updateJump(); } }
  }

  function renderShell() {
    const main = $('#main');
    main.innerHTML = '';
    main.append(
      h('div', { class: 'shead', id: 'shead' }),
      h('section', { class: 'trace', id: 'trace' },
        h('div', { class: 'trace-h' }, h('span', { class: 'label', id: 'traceLabel' }, 'Timeline'), h('div', { id: 'scopeCtl', style: 'display:flex;align-items:center;gap:4px' })),
        h('div', { class: 'glass', id: 'glass' }, h('canvas', { id: 'scope', height: 100 })),
        h('div', { class: 'now', id: 'now', title: 'Show this step', hidden: true })),
      h('div', { class: 'feed', id: 'feed' }, h('div', { class: 'feed-inner', id: 'feedInner' })),
      h('button', { class: 'btn jump', id: 'jump', hidden: true, onclick: () => { S.follow = true; S.unseen = 0; scrollToEnd(); updateJump(); } }, I('down'), h('span', { id: 'jumpText' }, 'Jump to latest')),
      h('div', { class: 'deck', id: 'dock' }),
    );
    renderHeader(); renderScopeCtl(); renderViewbar();
    const feed = $('#feed');
    let lastTop = 0;
    const intent = () => { S.scrollIntent = Date.now(); };
    feed.addEventListener('wheel', intent, { passive: true });
    feed.addEventListener('touchmove', intent, { passive: true });
    feed.addEventListener('pointerdown', (ev) => { if (ev.target === feed) intent(); }); // the scrollbar, not a click on a step
    feed.addEventListener('keydown', intent);
    feed.addEventListener('scroll', () => {
      const near = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
      // Only scrolling up by hand stops the follow; content growing, the panel shrinking or the
      // story jumping to a step you picked never does.
      const byHand = Date.now() - S.scrollIntent < 900;
      if (!S.replay && !programmaticScroll && (byHand || near)) {
        const fromEnd = feed.scrollHeight - feed.scrollTop - feed.clientHeight;
        const wasReading = S.readingBack;
        if (near) { S.follow = true; S.unseen = 0; S.readingBack = false; } else if (feed.scrollTop < lastTop - 4) { S.follow = false; if (fromEnd > 320) S.readingBack = true; }
        if (wasReading !== S.readingBack) renderTrace();
      }
      lastTop = feed.scrollTop;
      updateJump();
    });
    // When the bar at the bottom grows (an approval card, a longer message) the story gets shorter:
    // stay pinned to the latest step instead of leaving it hidden behind the card.
    const keepPinned = () => { if (S.follow && S.view === 'story' && !S.replay && S.cursorT == null) { programmaticScroll = true; feed.scrollTop = feed.scrollHeight; lastTop = feed.scrollTop; setTimeout(() => { programmaticScroll = false; updateJump(); }, 30); } };
    new ResizeObserver(keepPinned).observe(feed);
    new ResizeObserver(keepPinned).observe($('#feedInner'));
    const cv = $('#scope');
    cv.addEventListener('mousemove', scopeHover);
    cv.addEventListener('mouseleave', scopeLeave);
    cv.addEventListener('click', scopeClick);
  }
  function clearCursor() { S.cursorT = null; applyFuture(); renderTrace(); }
  // Switch between the full timeline and the folded strip, keeping what you were reading in place.
  function renderTrace() {
    const tr = $('#trace'); if (!tr) return;
    const mini = traceFolded();
    if (tr.classList.contains('mini') !== mini) {
      const feed = $('#feed'); const before = feed ? feed.getBoundingClientRect().top : 0;
      tr.classList.toggle('mini', mini);
      if (feed && !S.follow) {
        const d = before - feed.getBoundingClientRect().top;
        if (d) { programmaticScroll = true; feed.scrollTop -= d; setTimeout(() => { programmaticScroll = false; }, 40); }
      }
    }
    renderScopeCtl(); drawScope(); momentKey = ''; refreshMoment();
  }
  function updateJump() {
    const j = $('#jump'); if (!j) return;
    const feed = $('#feed');
    const away = feed && feed.scrollHeight - feed.scrollTop - feed.clientHeight > 80;
    j.hidden = !away || S.view !== 'story' || !!S.replay;
    const t = $('#jumpText'); if (t) t.textContent = S.unseen && S.cur && S.cur.meta.isLive ? `${plural(S.unseen, 'new step')} · jump to live` : (S.cur && S.cur.meta.isLive ? 'Jump to live' : 'Jump to the end');
    const dock = $('#dock'); if (dock) $('#main').style.setProperty('--jump-b', (dock.offsetHeight + 14) + 'px');
  }

  function renderHeader() {
    const el = $('#shead'); if (!el) return;
    const m = S.cur.meta;
    el.innerHTML = '';
    const title = titleOf(m);
    el.append(
      h('div', { class: 'shead-row' },
        h('div', { class: 'stitle', title }, title),
        m.virtual ? h('button', { class: 'btn sm', onclick: () => act(() => api('/api/demo/replay', {})) }, I('replay'), 'Restart demo') : null,
        m.cwd && !m.virtual ? h('button', { class: 'iconbtn', title: 'Show the project folder', onclick: () => act(() => api('/api/reveal', { path: m.cwd })) }, I('folder')) : null,
        h('button', { class: 'iconbtn' + (S.detailsOpen ? ' on' : ''), id: 'detToggle', title: 'Details panel  ]', onclick: () => (S.detailsOpen ? closeDetails() : openDetails()) }, I('panel'))),
      h('div', { class: 'shead-sub' }, h('div', { class: 'smetaline', id: 'smeta' }), h('div', { class: 'viewbar', id: 'viewbar' })));
    renderHeaderMeta(); renderViewbar();
  }
  function renderHeaderMeta() {
    const el = $('#smeta'); if (!el || !S.cur) return;
    const m = S.cur.meta; const st = S.cur.stats || {};
    const span = st.startedAt && st.endedAt ? st.endedAt - st.startedAt : null;
    el.innerHTML = '';
    const item = (k, v, cls) => h('span', { class: cls || null }, v != null ? h('b', null, v) : null, v != null ? ' ' : null, k);
    // Just what tells sessions apart; the rest (branch, tokens, commands) is in the details panel's overview.
    el.append(...[
      h('span', null, SOURCE(m)),
      m.virtual ? h('span', null, 'nothing runs on your computer') : (m.cwd ? h('span', { class: 'mono', title: m.cwd + (m.branch ? '  ·  ' + m.branch : ''), style: 'font-size:.95em' }, base(m.cwd)) : null),
      item(st.steps === 1 ? 'step' : 'steps', st.steps || 0),
      st.errors ? item('failed', st.errors, 'fail') : null,
    ].filter(Boolean));
    const lbl = $('#traceLabel'); if (lbl) lbl.textContent = span ? `Timeline · ${dur(span)}` : 'Timeline';
  }

  function renderViewbar() {
    const el = $('#viewbar'); if (!el) return;
    const c = S.cur;
    el.innerHTML = '';
    const nf = countFiles();
    if (c.agents.length > 1) {
      el.append(h('select', { class: 'sel', 'aria-label': 'Which agent', onchange: (e) => setFilter(e.target.value) },
        h('option', { value: 'all', selected: S.filter === 'all' ? true : null }, 'All agents'),
        ...c.agents.map((a) => h('option', { value: a, selected: S.filter === a ? true : null }, agentName(a)))));
    }
    if (S.fileFilter) el.append(h('button', { class: 'fchip on', title: 'Show every step again', onclick: () => { S.fileFilter = null; buildFeed(); renderViewbar(); } }, h('span', null, `Only ${rel(S.fileFilter)}`), I('x')));
    el.append(h('div', { class: 'seg' },
      h('button', { class: S.view === 'story' ? 'on' : '', onclick: () => setView('story') }, 'Story'),
      h('button', { class: S.view === 'files' ? 'on' : '', onclick: () => setView('files') }, nf ? `Files · ${nf}` : 'Files')));
    if (S.view === 'story' && S.cur.units.some((u) => u.acts && u.acts.length)) {
      const anyOpen = S.openActs.size > 0 || (S.cur.turnIds || []).some((id) => S.turnOpen.get(id) === true);
      el.append(h('button', { class: 'iconbtn', title: anyOpen ? 'Fold every step' : 'Open every step', 'aria-label': anyOpen ? 'Fold every step' : 'Open every step', onclick: () => {
        if (anyOpen) { S.openActs.clear(); S.cur.events.forEach((e) => e.kind === 'tool' && S.closedActs.add(e.id)); S.turnOpen = new Map(); } else { S.closedActs.clear(); S.cur.events.forEach((e) => e.kind === 'tool' && S.openActs.add(e.id)); (S.cur.turnIds || []).forEach((id) => S.turnOpen.set(id, true)); }
        buildFeed(); renderViewbar();
      } }, I(anyOpen ? 'fold' : 'unfold')));
    }
  }
  function setView(v) { S.view = v; renderViewbar(); if (v === 'files') { renderFiles(); const f = $('#feed'); if (f) f.scrollTop = 0; } else { buildFeed(); scrollToEnd(true); } updateJump(); }
  function setFilter(key) { S.filter = key; buildFeed(); renderViewbar(); scrollToEnd(true); }

  // ---------- story ----------
  function visible(e) { return S.filter === 'all' || e.agent === S.filter; }
  function fileEvents() {
    const c = S.cur; const keep = new Set();
    const f = S.fileFilter.toLowerCase();
    const list = c.events;
    list.forEach((e, i) => {
      if (e.kind !== 'tool' || !(e.files || []).some((x) => x.toLowerCase() === f)) return;
      keep.add(e.id);
      for (let j = i - 1; j >= 0; j--) { const p = list[j]; if (p.agent !== e.agent) continue; if (p.kind === 'thought' || p.kind === 'say') { keep.add(p.id); break; } if (p.kind === 'user') break; }
    });
    return keep;
  }
  function unitFor(e) {
    const c = S.cur;
    if (!visible(e)) return { unit: null, isNew: false };
    const last = c.units[c.units.length - 1];
    if (e.kind === 'tool' && last && last.type === 'beat' && last.agent === e.agent && last.acts.length < 60) {
      last.acts.push(e); last.evs.push(e); c.unitByEv.set(e.id, last);
      return { unit: last, isNew: false };
    }
    const u = e.kind === 'user' ? { type: 'task', agent: e.agent, evs: [e] }
      : e.kind === 'system' ? { type: 'note', agent: e.agent, evs: [e] }
        : e.kind === 'tool' ? { type: 'beat', agent: e.agent, head: null, acts: [e], evs: [e] }
          : { type: 'beat', agent: e.agent, head: e, acts: [], evs: [e] };
    // Each thing you asked starts a "turn"; older turns fold into one line when there are several.
    if (u.type === 'task' && e.agent === 'main') { c.curTurn = e.id; c.turnIds.push(e.id); u.isTurnHead = true; }
    u.turn = c.curTurn || null;
    u.n = c.units.length + 1;
    c.units.push(u); c.unitByEv.set(e.id, u);
    return { unit: u, isNew: true };
  }
  const WINDOW = 240;
  function buildFeed() {
    const c = S.cur;
    c.units = []; c.unitByEv = new Map(); c.curTurn = null; c.turnIds = [];
    const keep = S.fileFilter ? fileEvents() : null;
    for (const e of c.events) if (!keep || keep.has(e.id)) unitFor(e);
    c.from = Math.max(0, c.units.length - WINDOW);
    if (S.view === 'story') paintFeed();
  }
  function paintFeed() {
    const c = S.cur; const inner = $('#feedInner'); if (!inner) return;
    inner.innerHTML = '';
    if (c.from > 0) inner.append(h('button', { class: 'btn sm more', onclick: () => { c.from = Math.max(0, c.from - WINDOW); paintFeed(); } }, `Show ${Math.min(WINDOW, c.from)} earlier`));
    for (let i = c.from; i < c.units.length; i++) {
      const u = c.units[i];
      if (u.turn && !u.isTurnHead && !turnOpen(u.turn)) { u.el = null; continue; }
      u.el = renderUnit(u); inner.append(u.el);
    }
    if (!c.units.length) inner.append(h('div', { class: 'note-line', style: 'padding:30px 0;text-align:center' }, c.launch ? 'Starting the agent…' : 'Nothing has happened in this session yet.'));
    applyFuture();
  }
  function feedAdd(e) {
    const { unit, isNew } = unitFor(e);
    if (!unit || S.view !== 'story') return;
    const inner = $('#feedInner'); if (!inner) return;
    // A new request folds the previous one (unless you opened it yourself).
    if (isNew && unit.isTurnHead && S.cur.turnIds.length >= 2) { paintFeed(); return; }
    if (isNew) { if (unit.turn && !unit.isTurnHead && !turnOpen(unit.turn)) { unit.el = null; return; } const empty = inner.querySelector('.note-line:only-child'); if (empty) empty.remove(); unit.el = renderUnit(unit); inner.append(unit.el); if (S.cursorT != null) applyFuture(); } else rerenderUnit(unit);
  }
  function turnOpen(id) {
    if (S.turnOpen.has(id)) return S.turnOpen.get(id);
    const ids = S.cur.turnIds || [];
    return ids.length < 2 || id === ids[ids.length - 1];
  }
  function setTurn(id, open) { S.turnOpen.set(id, open); paintFeed(); renderViewbar(); }
  function turnSummary(u) {
    const c = S.cur; const e = u.evs[0];
    const units = c.units.filter((x) => x.turn === u.turn);
    const tools = units.flatMap((x) => x.acts || []);
    const fails = tools.filter((t) => t.status === 'error').length;
    const times = units.flatMap((x) => x.evs).flatMap((x) => [x.t, x.endT]).filter(Boolean);
    const span = times.length ? Math.max(...times) - Math.min(...times) : 0;
    const answer = [...units].reverse().map((x) => x.head).find((hd) => hd && hd.kind === 'say');
    return h('article', { class: 'beat turn-fold' },
      h('div', { class: 'rail' }, h('span', { class: 'node' }), h('small', null, clock(e.t).slice(0, 5))),
      h('div', { class: 'beat-body' },
        h('button', { class: 'fold', title: 'Show everything it did for this', onclick: () => setTurn(u.turn, true) },
          h('div', { class: 'fold-h' }, h('span', { class: 'label' }, 'You asked'), h('span', { class: 'fold-meta' }, [plural(tools.length, 'step'), span ? dur(span) : null].filter(Boolean).join(' · '), fails ? h('span', { class: 'st-err' }, ` · ${fails} failed`) : null), I('chev')),
          h('div', { class: 'fold-q' }, oneLine(e.text, 220)),
          answer ? h('div', { class: 'fold-a' }, oneLine(answer.text.replace(/[*`#]/g, ''), 200)) : null)));
  }
  function rerenderUnit(u) { if (!u.el || !u.el.isConnected) return; const n = renderUnit(u); if (u.el.classList.contains('future')) n.classList.add('future'); u.el.replaceWith(n); u.el = n; }
  function rerenderEvent(id) { const u = S.cur.unitByEv.get(id); if (u) rerenderUnit(u); }
  let programmaticScroll = false;
  function scrollToEnd(instant) {
    const f = $('#feed'); if (!f || S.view !== 'story') return;
    requestAnimationFrame(() => {
      programmaticScroll = true;
      f.scrollTo({ top: f.scrollHeight, behavior: instant || S.ui.motion === 'reduced' ? 'auto' : 'smooth' });
      setTimeout(() => { programmaticScroll = false; updateJump(); }, instant ? 30 : 450);
    });
  }
  function redrawCharts() { if (!S.cur) return; for (const u of S.cur.units) if (u.el && u.el.querySelector('canvas')) rerenderUnit(u); }

  // opts: { scroll, expand, details }
  function select(id, opts = {}) {
    const c = S.cur;
    const prevU = S.sel && c.unitByEv.get(S.sel);
    S.sel = id;
    const e = c.byId.get(id);
    if (opts.expand && e && e.kind === 'tool') { S.openActs.add(id); S.closedActs.delete(id); }
    if (prevU) rerenderUnit(prevU);
    if (S.view !== 'story' && opts.scroll) setView('story');
    let u = c.unitByEv.get(id);
    if (u && u.turn && !turnOpen(u.turn)) { S.turnOpen.set(u.turn, true); paintFeed(); u = c.unitByEv.get(id); }
    if (u && !u.el && opts.scroll) { const idx = c.units.indexOf(u); if (idx >= 0 && idx < c.from) { c.from = Math.max(0, idx - 10); paintFeed(); u = c.unitByEv.get(id); } }
    if (u) {
      rerenderUnit(u);
      if (opts.scroll && u.el) { const target = u.el.querySelector('.sel') || u.el; target.scrollIntoView({ block: 'nearest', behavior: S.ui.motion === 'reduced' ? 'auto' : 'smooth' }); S.follow = false; }
    }
    momentKey = '';
    drawScope(); refreshMoment();
    const wantDetails = opts.details || (S.ui.detailsOnClick && !geometry(true).detFloat);
    if (wantDetails) openDetails(); else if (S.detailsOpen) renderInspector();
  }

  function heldKeys() { const c = S.cur && S.cur.control; return new Set(c && c.pending ? c.pending.map((p) => p.key) : []); }
  function lastToolId() { const c = S.cur; if (!c) return null; for (let i = c.events.length - 1; i >= 0; i--) if (c.events[i].kind === 'tool') return c.events[i].id; return null; }

  function renderUnit(u) {
    const e = u.evs[0];
    const helper = u.agent !== 'main';
    const first = u.evs.find((x) => x.t) || e;
    const beat = h('article', { class: 'beat' + (helper ? ' helper' : '') + (u.evs.some((x) => x.id === S.sel) ? ' sel-beat' : '') },
      h('div', { class: 'rail' }, h('span', { class: 'node' }), h('small', null, clock(first.t).slice(0, 5))));
    const body = h('div', { class: 'beat-body' });
    beat.append(body);
    if (helper && u.type !== 'task') body.append(h('div', { class: 'whohead' }, h('span', { class: 'helper-tag' }, `Helper · ${agentName(u.agent)}`)));
    if (u.type === 'task') {
      if (u.isTurnHead && !turnOpen(u.turn)) return turnSummary(u);
      const foldable = u.isTurnHead && (S.cur.turnIds || []).length >= 2;
      body.append(h('div', { class: 'task' + (helper ? ' helper-ask' : '') + (e.id === S.sel ? ' sel' : ''), onclick: () => select(e.id) },
        h('div', { class: 'task-h' }, h('span', { class: 'label' }, helper ? `${agentName(u.agent)} was asked to` : 'You asked'),
          foldable ? h('button', { class: 'btn ghost sm', title: 'Fold this request into one line', onclick: (ev) => { ev.stopPropagation(); setTurn(u.turn, false); } }, I('chevu'), 'Fold') : null),
        h('div', { class: 'tt' }, e.text)));
      return beat;
    }
    if (u.type === 'note') { body.append(h('div', { class: 'note-line' + (e.level === 'error' ? ' err' : '') }, e.text)); return beat; }
    if (u.head) body.append(voiceBlock(u.head));
    const sc = u.head && S.cur.scenes.get(u.head.id);
    if (sc) body.append(measurePanel(u.head, sc));
    if (u.acts.length) body.append(actsList(u.acts));
    return beat;
  }

  // Long thinking is cut to a few lines; "Show all" opens it. Answers are cut only when very long.
  function voiceBlock(e) {
    const text = e.text || '';
    const long = e.kind === 'thought' ? text.length > 380 || text.split('\n').length > 6 : text.length > 1400;
    const open = S.openVoices.has(e.id);
    const ex = S.explains.get(S.cur.id + '|' + e.id);
    return h('div', null,
      h('div', { class: 'whohead', style: 'margin-bottom:2px' }, h('span', { class: 'tag' }, e.kind === 'thought' ? 'Thinking' : 'Says to you'),
        e.kind === 'thought' ? h('button', { class: 'btn ghost sm', style: 'height:1.7em', onclick: (ev) => { ev.stopPropagation(); select(e.id, { details: true }); explain(e.id); } }, I('spark'), ex && ex.scene ? 'Explained' : 'Explain') : null),
      h('div', { class: `voice ${e.kind}` + (long && !open ? ' clamp' : '') + (e.id === S.sel ? ' sel' : ''), onclick: () => select(e.id), html: md(text) }),
      long ? h('button', { class: 'more-t', onclick: (ev) => { ev.stopPropagation(); if (open) S.openVoices.delete(e.id); else S.openVoices.add(e.id); rerenderEvent(e.id); } }, open ? 'Show less' : 'Show all') : null);
  }

  function measurePanel(e, sc) {
    const c = S.cur;
    const tools = sc.toolIds.map((id) => c.byId.get(id)).filter(Boolean);
    const running = tools.some((t) => t.status === 'running');
    const failed = tools.length && !running && tools.every((t) => t.status === 'error');
    const state = !tools.length ? 'setting up' : running ? 'measuring' : failed ? 'failed' : 'finished';
    const colorFor = armColorFor(sc);
    const metrics = parseMetrics(tools.map((t) => t.output).join('\n'));
    const ex = S.explains.get(c.id + '|' + e.id);
    const claims = ex && ex.scene && Array.isArray(ex.scene.claims) ? ex.scene.claims : null;
    const counts = claims ? ['supported', 'contradicted', 'unverified'].map((v) => [v, claims.filter((x) => x.verdict === v).length]).filter(([, n]) => n) : null;
    return h('div', { class: 'measure' },
      h('div', { class: 'measure-h' }, h('span', { class: 'label', style: 'color:var(--ink)' }, 'Experiment, as it described it'), h('span', { class: 'label', style: 'display:inline-flex;align-items:center;gap:6px' }, h('span', { class: 'dot ' + (running ? 'live' : failed ? 'stop' : tools.length ? 'go' : 'wait') }), state)),
      sc.arms.length === 2 ? h('div', { class: 'arms' },
        h('div', { class: 'arm' }, h('span', { class: 'label' }, 'Being tested'), h('div', { class: 'an' }, h('i', { style: `background:${PALETTE[0]}` }), sc.arms[0])),
        h('div', { class: 'vs' }, 'vs'),
        h('div', { class: 'arm' }, h('span', { class: 'label' }, 'Compared with'), h('div', { class: 'an' }, h('i', { style: `background:${PALETTE[1]}` }), sc.arms[1]))) : null,
      sc.held.length ? h('div', { class: 'kept' }, h('span', { class: 'label' }, 'Says it keeps the same:'), sc.held.map((x) => h('span', { class: 'pin' }, x))) : null,
      metrics.length ? chartBoxes(metrics, colorFor) : (tools.length ? h('div', { class: 'label' }, running ? 'Waiting for numbers from the run…' : 'No numbers found in the output') : null),
      h('div', { class: 'measure-f' },
        h('button', { class: 'btn sm', onclick: (ev) => { ev.stopPropagation(); select(e.id, { details: true }); explain(e.id); } }, I('spark'), claims ? 'Open the fact-check' : 'Explain & fact-check'),
        tools.map((t, i) => h('button', { class: 'btn ghost sm', onclick: (ev) => { ev.stopPropagation(); select(t.id, { scroll: true, expand: true }); } }, tools.length > 1 ? `Run ${i + 1}` : 'The run')),
        counts ? h('span', { class: 'verdicts' }, counts.map(([v, n], i) => h('span', { style: `color:${v === 'supported' ? 'var(--go)' : v === 'contradicted' ? 'var(--stop)' : 'var(--ink-3)'}` }, `${i ? ' · ' : ''}${n} ${v}`))) : null));
  }

  function tailLines(text, n) { const lines = String(text || '').replace(/\s+$/, '').split('\n'); return (lines.length > n ? [`… ${lines.length - n} earlier lines`] : []).concat(lines.slice(-n)).join('\n'); }
  function diffView(lines, file, max = 12) {
    const box = h('div', { class: 'diff' });
    if (file) box.append(h('div', { class: 'fh' }, h('span', null, rel(file)), h('span', null, `+${lines.filter((l) => l[0] === '+').length} −${lines.filter((l) => l[0] === '-').length}`)));
    lines.slice(0, max).forEach((l) => box.append(h('div', { class: 'ln ' + (l.startsWith('@@') ? 'hunk' : l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : '') }, l || ' ')));
    if (lines.length > max) box.append(h('div', { class: 'more-l' }, `${lines.length - max} more lines in the details panel`));
    return box;
  }
  function statusMeta(e) {
    if (e.status === 'running' && e.toolId && heldKeys().has(e.toolId)) return h('span', { class: 'st-wait' }, 'waiting for you');
    if (e.status === 'running') return h('span', { class: 'st-run' }, h('span', { class: 'spin' }), e.t ? h('span', { 'data-run-since': e.t }, dur(Date.now() - e.t)) : 'running');
    const d = e.endT && e.t ? dur(e.endT - e.t) : '';
    if (e.status === 'error') return h('span', { class: 'st-err' }, d ? d + ' · ' : '', e.interrupted ? 'stopped' : e.exitCode != null ? `exit ${e.exitCode}` : 'failed');
    return h('span', { class: 'st-ok' }, d ? d + ' ✓' : '✓');
  }
  function isOpen(e) {
    if (S.openActs.has(e.id)) return true;
    if (S.closedActs.has(e.id)) return false;
    const mode = S.ui.inline;
    if (mode === 'always') return true;
    if (mode === 'never') return false;
    // A step waiting for your OK stays a single row here: the card at the bottom already shows it in full.
    if (e.toolId && heldKeys().has(e.toolId)) return false;
    return e.status === 'running' || e.status === 'error' || (S.cur.meta.isLive && e.id === lastToolId());
  }
  function toggleAct(ids, open) {
    for (const id of ids) { if (open) { S.openActs.add(id); S.closedActs.delete(id); } else { S.openActs.delete(id); S.closedActs.add(id); } }
  }
  function actsList(acts) {
    const ol = h('ol', { class: 'acts' });
    for (let i = 0; i < acts.length; i++) {
      const e = acts[i];
      if (e.cat === 'read') {
        const group = [e];
        while (i + 1 < acts.length && acts[i + 1].cat === 'read') group.push(acts[++i]);
        ol.append(readsRow(group));
      } else ol.append(actRow(e));
    }
    return ol;
  }
  function actHead(e, title, sub, onclick) {
    const c = C(e.cat);
    return h('div', { class: 'act-h', onclick },
      h('span', { class: 'k' }, h('span', { class: 'kd', style: `background:var(${c.v})` }), c.code),
      h('span', { class: 'ttl', title: title + (sub ? ' — ' + sub : '') }, title, sub ? h('small', null, sub) : null),
      h('span', { class: 'meta' }, statusMeta(e), I('chev')));
  }
  function readsRow(group) {
    const running = group.some((e) => e.status === 'running');
    const sel = group.some((e) => e.id === S.sel);
    const last = group[group.length - 1];
    const fake = { ...last, toolId: null, status: running ? 'running' : group.some((e) => e.status === 'error') ? 'error' : 'ok', t: group[0].t, endT: last.endT };
    const open = group.some((e) => S.openActs.has(e.id)) || (S.ui.inline === 'always' && !group.every((e) => S.closedActs.has(e.id)));
    const ids = group.map((e) => e.id);
    const li = h('li', { class: 'act' + (sel ? ' sel' : '') + (running ? ' running' : '') + (open ? ' open' : '') },
      actHead(fake, group.length === 1 ? group[0].title : `Looked at ${group.length} things`, group.length === 1 ? null : group.map((e) => (e.files && e.files[0] ? base(e.files[0]) : '')).filter(Boolean).slice(0, 3).join(', '),
        () => { toggleAct(ids, !open); select(last.id); }));
    if (open) li.append(h('div', { class: 'act-b' }, h('div', { class: 'files' }, group.map((e) => h('span', {
      class: 'file' + (e.status === 'error' ? ' err' : ''), title: e.sub || e.title, style: 'cursor:pointer', onclick: (ev) => { ev.stopPropagation(); select(e.id, { details: true }); },
    }, e.files && e.files[0] ? rel(e.files[0]) : oneLine(e.title.replace(/^(Search the code for|Find files matching|List)\s*/, ''), 48))))));
    return li;
  }
  function actRow(e) {
    const held = e.toolId && heldKeys().has(e.toolId);
    const open = isOpen(e);
    const sub = e.cat === 'run' ? null : (e.files && e.files[0] ? null : (e.sub ? oneLine(e.sub, 60) : null));
    const li = h('li', { class: 'act' + (e.id === S.sel ? ' sel' : '') + (held ? ' held' : e.status === 'running' ? ' running' : '') + (open ? ' open' : '') },
      actHead(e, e.title, sub, () => { toggleAct([e.id], !open); select(e.id); }));
    if (!open) return li;
    const b = h('div', { class: 'act-b' });
    const inScene = S.cur.sceneOfTool.has(e.id);
    if (e.cat === 'run') {
      const term = h('div', { class: 'term' }, h('div', { class: 'cmd' }, e.command || e.sub || e.title));
      if (e.output) { const out = h('div', { class: 'out' + (e.status === 'error' ? ' err' : '') }, tailLines(e.output, inScene ? 4 : 12)); term.append(out); if (e.status === 'running') requestAnimationFrame(() => { out.scrollTop = out.scrollHeight; }); }
      b.append(term);
      if (!inScene) { const m = parseMetrics(e.output); if (m.length) b.append(chartBoxes(m, armColorFor(null))); }
    } else if (e.cat === 'edit') {
      if (e.patchFiles && e.patchFiles.length > 1) e.patchFiles.slice(0, 3).forEach((f) => b.append(diffView(f.lines, f.file, 10)));
      else if (e.patch && e.patch.length) b.append(diffView(e.patch, e.files && e.files[0]));
      else if (e.files && e.files[0]) b.append(h('div', { class: 'files' }, h('span', { class: 'file' }, rel(e.files[0]))));
      if (e.status === 'error' && e.output) b.append(h('div', { class: 'term' }, h('div', { class: 'out err' }, tailLines(e.output, 4))));
    } else if (e.cat === 'web') {
      const hosts = [...new Set((String(e.output || '').match(/https?:\/\/[^\s)"'\]]+/g) || []).map((u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; } }).filter(Boolean))].slice(0, 8);
      if (e.sub) b.append(h('div', { class: 'mono muted', style: 'font-size:.86em' }, oneLine(e.sub, 200)));
      if (hosts.length) b.append(h('div', { class: 'files' }, hosts.map((x) => h('span', { class: 'file' }, x))));
    } else if (e.cat === 'delegate') {
      const kid = e.childAgent && S.cur.agents.includes(e.childAgent) ? e.childAgent : null;
      const kidSteps = kid ? S.cur.events.filter((x) => x.agent === kid && x.kind === 'tool').length : 0;
      if (e.delegate && e.delegate.prompt) b.append(h('div', { class: 'muted', style: 'font-size:.92em' }, oneLine(e.delegate.prompt, 260)));
      b.append(h('div', { class: 'actions' },
        kid ? h('button', { class: 'btn sm', onclick: (ev) => { ev.stopPropagation(); setFilter(S.filter === kid ? 'all' : kid); } }, I('eye'), S.filter === kid ? 'Show every agent' : `Show only this helper · ${plural(kidSteps, 'step')}`) : null,
        e.delegateResult ? h('span', { class: 'verdicts' }, [e.delegateResult.toolUses ? plural(e.delegateResult.toolUses, 'step') : null, e.delegateResult.durationMs ? dur(e.delegateResult.durationMs) : null, e.delegateResult.tokens ? `${num(e.delegateResult.tokens)} tokens` : null].filter(Boolean).join(' · ')) : null));
    } else if (e.cat === 'plan' && e.plan && e.plan.length) {
      b.append(h('ul', { class: 'plan' }, e.plan.slice(0, 14).map((p) => h('li', { class: 'ps-' + p.status }, h('span', { class: 'pi' }, p.status === 'completed' ? '✓' : ''), p.text))));
    } else if (e.sub) {
      b.append(h('div', { class: 'mono muted', style: 'font-size:.86em;white-space:pre-wrap' }, oneLine(e.sub, 240)));
      if (e.status === 'error' && e.output) b.append(h('div', { class: 'term' }, h('div', { class: 'out err' }, tailLines(e.output, 4))));
    }
    // Opening the panel folds the row back: the panel shows the same thing in full.
    b.append(h('div', { class: 'actions' }, h('button', { class: 'btn ghost sm', onclick: (ev) => { ev.stopPropagation(); toggleAct([e.id], false); select(e.id, { details: true }); } }, I('panel'), 'All details')));
    li.append(b);
    return li;
  }

  // ---------- files map ----------
  function fileStats() {
    const c = S.cur; const map = new Map();
    for (const e of c.events) {
      if (e.kind !== 'tool' || !e.files || !e.files.length) continue;
      for (const f of e.files) {
        const key = f.toLowerCase();
        let x = map.get(key);
        if (!x) { x = { path: f, reads: 0, edits: 0, evs: [], last: 0 }; map.set(key, x); }
        if (e.cat === 'edit') x.edits += 1; else x.reads += 1;
        x.evs.push(e); x.last = Math.max(x.last, e.t || 0);
      }
    }
    return [...map.values()];
  }
  function countFiles() { return S.cur ? fileStats().length : 0; }
  let filesTimer = null;
  function renderFilesSoon() { clearTimeout(filesTimer); filesTimer = setTimeout(renderFiles, 300); }
  function renderFiles() {
    const inner = $('#feedInner'); if (!inner || S.view !== 'files') return;
    const files = fileStats();
    inner.innerHTML = '';
    if (!files.length) { inner.append(h('div', { class: 'note-line', style: 'padding:30px 0;text-align:center' }, 'It hasn’t opened or changed any files yet.')); return; }
    const hot = files.reduce((a, b) => (b.last > a.last ? b : a));
    const changed = files.filter((f) => f.edits).length;
    const folders = new Map();
    for (const f of files) { const d = dirOf(rel(f.path)); if (!folders.has(d)) folders.set(d, []); folders.get(d).push(f); }
    const map = h('div', { class: 'map' },
      h('div', { class: 'map-sum' },
        h('div', null, h('span', { class: 'label' }, 'Changed'), h('b', { style: 'color:var(--edit)' }, String(changed))),
        h('div', null, h('span', { class: 'label' }, 'Only read'), h('b', { style: 'color:var(--read)' }, String(files.length - changed))),
        h('span', { class: 'small', style: 'flex:1;min-width:220px' }, 'Each bar is one visit: blue when it read the file, green when it changed it. Click a file to see only the steps that touched it.')));
    for (const [dir, list] of [...folders.entries()].sort((a, b) => Math.max(...b[1].map((f) => f.last)) - Math.max(...a[1].map((f) => f.last)))) {
      map.append(h('div', { class: 'folder' }, h('div', { class: 'folder-h' }, dir),
        h('div', { class: 'tiles' }, list.sort((a, b) => b.last - a.last).map((f) => h('button', {
          class: 'tile' + (f === hot ? ' hot' : ''), title: f.path,
          onclick: () => { S.fileFilter = f.path; S.view = 'story'; buildFeed(); renderViewbar(); scrollToEnd(true); },
        }, h('span', { class: 'fn' }, base(f.path)),
          h('span', { class: 'bars' }, f.evs.slice(-16).map((e) => h('i', { style: `background:var(${e.cat === 'edit' ? '--edit' : '--read'});opacity:${e.status === 'error' ? 0.35 : 1}` }))),
          h('span', { class: 'tm' }, h('span', null, [f.edits ? plural(f.edits, 'edit') : '', f.reads ? plural(f.reads, 'read') : ''].filter(Boolean).join(' · ')), h('span', null, clock(f.last).slice(0, 5))))))));
    }
    inner.append(map);
  }

  // ---------- details panel ----------
  let inspTimer = null;
  function renderInspectorSoon() { clearTimeout(inspTimer); inspTimer = setTimeout(renderInspector, 120); }
  function blk(title, ...kids) { return h('div', { class: 'blk' }, h('span', { class: 'label' }, title), ...kids); }
  function closeBtn() { return h('button', { class: 'iconbtn', title: 'Close  Esc', 'aria-label': 'Close details', onclick: closeDetails }, I('x')); }
  function renderInspector() {
    const el = $('#inspBody');
    el.innerHTML = '';
    if (!S.cur) return;
    const e = S.sel && S.cur.byId.get(S.sel);
    el.append(e ? eventInspector(e) : sessionSummary());
  }
  function sessionSummary() {
    const c = S.cur; const st = c.stats || {};
    const box = h('div', { class: 'ins' });
    box.append(h('div', { class: 'ins-top' }, h('div', { class: 'ins-h' }, h('span', { class: 'label' }, 'Overview'), h('div', { class: 'it' }, titleOf(c.meta))), closeBtn()));
    const gauge = (l, v) => h('div', { class: 'gauge' }, h('span', { class: 'label' }, l), h('b', null, v));
    const span = st.startedAt && st.endedAt ? st.endedAt - st.startedAt : null;
    box.append(h('div', { class: 'gauges' }, gauge('First to last step', span ? dur(span) : '—'), gauge('Steps', String(st.steps || 0)), gauge('Commands', String(st.commands || 0)), gauge('Files changed', String((st.filesEdited || []).length)), gauge('Tokens read', num((st.inputTokens || 0) + (st.cacheTokens || 0))), gauge('Tokens written', num(st.outputTokens || 0))));
    const t = {};
    for (const e of c.events) if (e.kind === 'tool' && e.t) t[e.cat] = (t[e.cat] || 0) + Math.max(200, (e.endT || (e.status === 'running' ? Date.now() : e.t)) - e.t);
    const total = Object.values(t).reduce((a, b) => a + b, 0);
    if (total) {
      const kinds = Object.entries(t).sort((a, b) => b[1] - a[1]);
      box.append(blk('Where the time went', h('div', { class: 'mix' }, kinds.map(([k, v]) => h('i', { style: `width:${(v / total) * 100}%;background:var(${C(k).v})`, title: `${C(k).label} ${Math.round((v / total) * 100)}%` }))),
        h('div', { class: 'mixkey' }, kinds.map(([k, v]) => h('span', null, h('span', { class: 'kd', style: `background:var(${C(k).v})` }), `${C(k).label} ${Math.round((v / total) * 100)}% · ${dur(v)}`)))));
    }
    if ((st.filesEdited || []).length) box.append(blk('Files it changed', ...st.filesEdited.slice(-30).reverse().map((f) => fileRow(f))));
    if ((st.filesRead || []).length) box.append(blk('Files it read', ...st.filesRead.slice(-12).reverse().map((f) => fileRow(f))));
    box.append(h('div', { class: 'small' }, 'Click any step in the story or on the timeline to see everything about it here.'));
    return box;
  }
  function fileRow(f) { return h('div', { class: 'linkrow', title: f, onclick: () => act(() => api('/api/reveal', { path: f })) }, I('folder'), h('span', null, rel(f))); }
  function jumpRow(e, label) {
    const voiced = e.kind === 'thought' || e.kind === 'say';
    return h('div', { class: 'linkrow' + (voiced ? ' voiced' : ''), onclick: () => { S.cursorT = null; select(e.id, { scroll: true, expand: true, details: true }); } },
      e.kind === 'tool' ? h('span', { class: 'kd', style: `background:var(${C(e.cat).v})` }) : null,
      h('span', null, label || (e.kind === 'tool' ? e.title : oneLine(e.text, 120))));
  }
  function eventInspector(e) {
    const c = S.cur;
    const isTool = e.kind === 'tool';
    const box = h('div', { class: 'ins' });
    const meta = [clock(e.t), e.agent !== 'main' ? agentName(e.agent) : null, isTool ? (e.status === 'running' ? 'running now' : e.endT ? `took ${dur(e.endT - e.t)}` : null) : null, isTool && e.status === 'error' ? 'failed' : null].filter(Boolean);
    box.append(h('div', { class: 'ins-top' },
      h('div', { class: 'ins-h' },
        isTool ? h('span', { class: 'label', style: 'display:inline-flex;align-items:center;gap:6px' }, h('span', { class: 'kd', style: `background:var(${C(e.cat).v})` }), C(e.cat).label) : h('span', { class: 'label' }, { thought: 'Thinking', say: 'Said to you', user: 'You asked', system: 'Note' }[e.kind] || ''),
        h('div', { class: 'it' }, isTool ? e.title : e.kind === 'thought' && c.scenes.has(e.id) ? 'An experiment, in its own words' : e.kind === 'user' ? 'The task' : e.kind === 'thought' ? 'What it was thinking' : 'What it said'),
        h('div', { class: 'ins-meta' }, meta.map((m) => h('span', null, m)))),
      h('button', { class: 'btn ghost sm', onclick: () => { S.sel = null; renderInspector(); drawScope(); refreshMoment(); } }, 'Overview'),
      closeBtn()));
    const list = c.events.filter((x) => x.agent === e.agent);
    const idx = list.indexOf(e);
    if (!isTool) {
      box.append(h('div', { class: 'textbox md' + (e.kind === 'thought' ? ' thought' : ''), html: e.kind === 'user' ? esc(e.text) : md(e.text) }));
      if (e.kind === 'thought' || e.kind === 'say') {
        const next = [];
        for (let j = idx + 1; j < list.length && next.length < 8; j++) { if (list[j].kind === 'thought' || list[j].kind === 'user') break; if (list[j].kind === 'tool') next.push(list[j]); }
        if (next.length) box.append(blk('What it did next', ...next.map((x) => jumpRow(x))));
      }
    } else {
      const why = whyFor(e);
      if (why) box.append(blk('Why it did this', jumpRow(why, oneLine(why.text, 170))));
      const did = [];
      if (e.command) did.push(h('pre', { class: 'code cmdc' }, e.command));
      else if (e.cat === 'edit' && (e.patch || e.patchFiles)) {
        if (e.patchFiles && e.patchFiles.length) e.patchFiles.forEach((f) => did.push(diffView(f.lines, f.file, 400)));
        else did.push(diffView(e.patch, e.files && e.files[0], 400));
      } else if (e.delegate) did.push(h('div', { class: 'textbox' }, e.delegate.prompt));
      else if (e.plan) did.push(h('ul', { class: 'plan' }, e.plan.map((p) => h('li', { class: 'ps-' + p.status }, h('span', { class: 'pi' }, p.status === 'completed' ? '✓' : ''), p.text))));
      else if (e.input != null) did.push(h('pre', { class: 'code' }, typeof e.input === 'string' ? e.input : JSON.stringify(e.input, null, 2)));
      if (did.length) box.append(blk('Exactly what it did', ...did));
      if (e.files && e.files.length) box.append(blk('Files', ...e.files.map((f) => fileRow(f))));
      box.append(blk(e.status === 'running' ? 'What’s coming back (live)' : 'What came back',
        e.output ? h('pre', { class: 'code' + (e.status === 'error' ? ' err' : '') }, e.output) : h('div', { class: 'textbox' }, e.status === 'running' ? 'Waiting for output…' : 'No output.')));
      if (e.cat === 'run' && e.output) { const m = parseMetrics(e.output); if (m.length) box.append(blk('Numbers in the output', chartBoxes(m, armColorFor(c.sceneOfTool.has(e.id) ? c.scenes.get(c.sceneOfTool.get(e.id)) : null)))); }
    }
    if (e.kind !== 'system' && e.kind !== 'user') box.append(explainBlock(e));
    box.append(askBlock(e));
    return box;
  }
  function explainBlock(e) {
    const ex = S.explains.get(S.cur.id + '|' + e.id);
    const title = 'In plain words · fact-check';
    if (!ex) return blk(title, h('div', { class: 'textbox' }, e.kind === 'tool' ? 'Have your own AI explain this step in plain words and check the reasoning behind it against what actually ran.' : 'Have your own AI turn this into plain words and check each claim against the commands it actually ran.'), h('div', null, h('button', { class: 'btn primary sm', onclick: () => explain(e.id) }, I('spark'), 'Explain & fact-check')));
    if (ex.loading) return blk(title, h('div', { class: 'loading' }, h('span', { class: 'spin' }), 'Your AI is reading this moment…'));
    if (ex.error) return blk(title, h('div', { class: 'notice' }, h('span', null, ex.error), ex.needsSignIn ? h('button', { class: 'btn sm', onclick: openAccounts }, 'Sign in') : h('button', { class: 'btn sm', onclick: () => explain(e.id) }, 'Try again')));
    return blk(title, sceneView(ex.scene, ex.via));
  }
  function sceneView(sc, via) {
    const v = (x) => (x === 'supported' ? '✓' : x === 'contradicted' ? '✕' : '?');
    const arr = (x) => (Array.isArray(x) ? x.filter(Boolean) : []);
    const lbl = (t) => h('span', { class: 'label', style: 'display:block;margin-bottom:4px' }, t);
    return h('div', { class: 'report' },
      h('div', { class: 'report-h' }, h('span', { class: 'label' }, `${sc.kind || 'report'}${sc.status ? ' · ' + sc.status : ''}`), h('b', null, sc.headline || '')),
      h('div', { class: 'report-b' },
        sc.plain ? h('div', null, sc.plain) : null,
        sc.goal ? h('div', null, lbl('Trying to find out'), h('div', null, sc.goal)) : null,
        arr(sc.parts).length ? h('div', null, lbl('The pieces'), h('div', { class: 'parts' }, arr(sc.parts).map((p) => h('div', { class: 'part' }, h('span', { class: 'label' }, p.role || ''), h('div', { class: 'pn' }, p.name || ''), p.detail ? h('div', { class: 'pd' }, p.detail) : null)))) : null,
        arr(sc.held_constant).length ? h('div', null, lbl('Kept the same'), h('div', { class: 'kept' }, arr(sc.held_constant).map((x) => h('span', { class: 'pin' }, x)))) : null,
        arr(sc.measuring).length ? h('div', null, lbl('Measuring'), h('div', { class: 'kept' }, arr(sc.measuring).map((x) => h('span', { class: 'pin' }, x)))) : null,
        sc.result ? h('div', null, lbl('So far'), h('div', null, sc.result)) : null,
        arr(sc.claims).length ? h('div', null, lbl('What it said vs what it did'), h('div', { class: 'claims' }, arr(sc.claims).map((cl) => h('div', { class: 'claim ' + (cl.verdict || 'unverified') }, h('span', { class: 'v' }, v(cl.verdict)), h('span', { class: 'cl' }, cl.claim), h('span', { class: 'ce' }, cl.evidence || ''))))) : null,
        sc.watch_for ? h('div', { class: 'watch' }, h('b', null, 'Keep an eye on: '), sc.watch_for) : null,
        h('div', { class: 'via' }, `Written by ${via || 'your AI'} from this session’s record.`)));
  }
  async function explain(id) {
    const sid = S.cur.id; const key = sid + '|' + id;
    const cur = S.explains.get(key);
    if (cur && cur.loading) return;
    S.explains.set(key, { loading: true });
    if (S.sel === id && S.detailsOpen) renderInspector();
    try { const r = await api('/api/explain', { sid, eventId: id }); S.explains.set(key, { scene: r.scene, via: r.via }); } catch (err) { S.explains.set(key, { error: err.message, needsSignIn: !!(err.data && err.data.needsSignIn) }); }
    if (S.cur && S.cur.id === sid) { if (S.sel === id && S.detailsOpen) renderInspector(); rerenderEvent(id); }
  }
  function askBlock(e) {
    const key = S.cur.id + '|' + e.id;
    const list = S.answers.get(key) || [];
    const input = h('input', { placeholder: 'Ask about this step, e.g. why this approach?', onkeydown: (ev) => { if (ev.key === 'Enter') go(); } });
    const go = async () => {
      const q = input.value.trim(); if (!q) { input.focus(); return; }
      const sid = S.cur.id; const item = { q, loading: true };
      list.push(item); S.answers.set(key, list); renderInspector();
      try { const r = await api('/api/explain', { sid, eventId: e.id, question: q }); item.a = r.answer; item.via = r.via; } catch (err) { item.err = err.message; }
      item.loading = false;
      if (S.cur && S.cur.id === sid && S.sel === e.id) renderInspector();
    };
    return blk('Ask about this step', ...list.map((it) => h('div', { class: 'answer' }, h('div', { class: 'q' }, it.q), it.loading ? h('span', { class: 'loading' }, h('span', { class: 'spin' }), 'Thinking…') : it.err ? h('span', { style: 'color:var(--stop)' }, it.err) : it.a)), h('div', { class: 'ask' }, input, h('button', { class: 'btn', onclick: go }, 'Ask')));
  }

  // ---------- control bar: only what applies right now ----------
  function showMenu(anchor, build) {
    const m = $('#menu');
    m.innerHTML = ''; m.append(...build());
    m.hidden = false;
    const r = anchor.getBoundingClientRect();
    const mw = m.offsetWidth; const mh = m.offsetHeight;
    m.style.left = Math.max(8, Math.min(innerWidth - mw - 8, r.left)) + 'px';
    m.style.top = (r.top - mh - 6 > 56 ? r.top - mh - 6 : r.bottom + 6) + 'px';
  }
  function autoPauseMenu(anchor, c) {
    const draw = () => {
      const on = new Set((S.cur.control && S.cur.control.autoPause) || []);
      const item = (k, l, d) => h('button', { class: 'mi' + (on.has(k) ? ' on' : ''), onclick: async () => {
        const n = new Set(on);
        if (n.has(k)) n.delete(k); else n.add(k);
        if (k === 'any' && n.has('any')) ['run', 'edit', 'web'].forEach((x) => n.delete(x));
        if (k !== 'any') n.delete('any');
        await act(() => api('/api/control', { sid: c.id, action: 'autopause', cats: [...n] }));
        setTimeout(() => { if (!$('#menu').hidden) showMenu(anchor, draw); }, 120);
      } }, h('span', { class: 'box' }, on.has(k) ? '✓' : ''), h('span', null, l, h('small', null, d)));
      return [h('div', { class: 'mh label' }, 'Stop and ask me before…'),
        item('run', 'Commands', 'Anything it runs in a terminal'), item('edit', 'File edits', 'Creating or changing files'),
        item('web', 'Web access', 'Searching or opening web pages'), item('any', 'Every step', 'Including reading files')];
    };
    showMenu(anchor, draw);
  }
  function renderDock() {
    const dock = $('#dock'); if (!dock || !S.cur) return;
    const draft = dock.querySelector('textarea'); const hadFocus = draft && document.activeElement === draft;
    if (draft && S.cur) S.drafts.set(S.cur.id, draft.value);
    const draftText = (S.cur && S.drafts.get(S.cur.id)) || '';
    const noteIn = dock.querySelector('.standby input'); const noteText = noteIn ? noteIn.value : ''; const noteFocus = noteIn && document.activeElement === noteIn;
    const c = S.cur; const m = c.meta; const live = c.live; const launch = c.launch; const ctl = c.control || { queue: [], pending: [], autoPause: [] };
    const launchedClaude = launch && launch.agent === 'claude';
    const appTask = m.app === 'claude-app';
    const controllable = !appTask && (m.virtual || (m.source === 'claude' && (S.settings.liveControl || launchedClaude)));
    const running = launch && launch.state !== 'exited';
    const isLive = m.isLive || running;
    const held = !!(ctl.pending && ctl.pending.length);
    const resting = (live && live.state === 'idle') || (launch && launch.state === 'idle');
    const active = isLive || ctl.paused || held || (ctl.queue || []).some((q) => !q.deliveredAt) || (live && ['held', 'permission'].includes(live.state));
    const canMessage = controllable && (active || launchedClaude) && !held; // while it waits on you, the note on the card is the message

    // Redraw only when something on the bar actually changed, so a button never gets swapped
    // out from under the mouse in the middle of a click while the agent is busy.
    const key = JSON.stringify([c.id, controllable, isLive, held, resting, active, canMessage, running && launch.state, ctl.paused, ctl.autoPause, (ctl.pending || []).map((p) => p.key), live && [live.state, live.note, live.tool && live.tool.title, live.tool && live.tool.since], m.isLive, (ctl.queue || []).slice(-3).map((q) => [q.text, q.deliveredAt, q.mode]), S.settings.liveControl, launch && launch.state]);
    if (key === dock.dataset.key && dock.childNodes.length) { updateJump(); return; }
    dock.dataset.key = key;

    // Nothing applies to a finished session you can't steer: no bar at all.
    dock.innerHTML = '';
    if (!active && !canMessage && !held) { dock.hidden = true; updateJump(); return; }
    dock.hidden = false;

    (ctl.pending || []).forEach((p, i) => dock.append(standby(c, p, i === 0 ? noteText : '')));

    let text = 'Not running'; let dot = '';
    if (live && !['ended', 'stale'].includes(live.state) && (isLive || live.state === 'held' || live.state === 'permission')) {
      text = liveText(live, launch); dot = live.state === 'held' || live.state === 'permission' ? 'wait' : live.state === 'idle' ? 'go' : 'live';
    } else if (running) { text = liveText(null, launch); dot = launch.state === 'idle' ? 'go' : 'live'; } else if (m.isLive) { text = 'Working'; dot = 'live'; }
    if (ctl.paused && controllable) { text = held ? 'Paused, waiting for you' : 'Paused: it will stop before its next step'; dot = 'wait'; }
    const since = !ctl.paused && live && live.state === 'tool' && live.tool && live.tool.since;
    const statusBox = h('div', { class: 'deck-status' }, h('span', { class: 'dot ' + dot }), h('span', { class: 'st' }, text), since ? h('span', { class: 'tm', id: 'dockElapsed', 'data-since': since }, dur(Date.now() - since)) : null);
    const row = h('div', { class: 'deck-row' });
    if (!held) row.append(statusBox);
    if (controllable && active && (!resting || ctl.paused || held)) {
      row.append(ctl.paused
        ? h('button', { class: 'btn go sm', onclick: () => act(() => api('/api/control', { sid: c.id, action: 'resume' })) }, I('play'), 'Resume')
        : h('button', { class: 'btn sm', title: 'Hold the agent before its next step', onclick: () => act(() => api('/api/control', { sid: c.id, action: 'pause' })) }, I('pause'), 'Pause'));
      row.append(h('button', { class: 'btn sm', title: 'Let exactly one step run, then hold again', onclick: () => act(() => api('/api/control', { sid: c.id, action: 'step' })) }, I('step'), 'Step once'));
      const n = (ctl.autoPause || []).length;
      row.append(h('button', { class: 'btn sm' + (n ? ' primary' : ''), 'data-menu': '1', title: 'Choose kinds of step to stop and ask you about', onclick: (ev) => autoPauseMenu(ev.currentTarget, c) }, I('hand'), n ? `Ask me first · ${n}` : 'Ask me first', I('chevd')));
    }
    if (running && launch.state !== 'idle') row.append(h('button', { class: 'btn danger sm', onclick: () => act(() => api('/api/stop', { sid: c.id }), 'Stopping the agent') }, I('stop'), 'Stop'));
    if (!controllable && isLive) {
      const why = appTask ? 'Claude app tasks run in their own sandbox, so Glassbox can watch but not pause them.'
        : m.source === 'claude' ? 'Watching only. Turn on Live control to pause or message it.' : 'Watching only: Codex has no live hooks.';
      statusBox.append(h('span', { class: 'hint' }, '· ' + why));
      if (m.source === 'claude' && !appTask) row.append(h('button', { class: 'btn sm', onclick: openSettings }, 'Live control'));
    }
    if (row.childNodes.length) dock.append(row);

    if (canMessage) {
      const idleLaunch = launchedClaude && (launch.state === 'idle' || launch.state === 'exited');
      const ta = h('textarea', { rows: 1, placeholder: idleLaunch ? 'Send a follow-up…' : 'Tell the agent something. It reads it at its next step.', oninput: (ev) => { S.drafts.set(c.id, ev.target.value); ev.target.style.height = 'auto'; ev.target.style.height = Math.min(140, ev.target.scrollHeight) + 'px'; }, onkeydown: (ev) => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); send(); } } });
      ta.value = draftText;
      const send = async () => {
        const text2 = ta.value.trim(); if (!text2) { ta.focus(); return; }
        const modeNow = S.sendMode; ta.value = ''; S.drafts.delete(c.id);
        const r = await act(() => api('/api/message', { sid: c.id, text: text2, mode: modeNow }));
        const live2 = $('#dock textarea');
        if (!r) { if (live2) live2.value = text2; return; }
        toast(r.delivered ? 'Sent' : modeNow === 'redirect' ? 'It will stop and read this at its next step' : 'Queued: it reads this at its next step');
      };
      const mode = idleLaunch ? null : h('select', { class: 'sel', title: 'When the agent gets this', 'aria-label': 'When the agent gets this', onchange: (ev) => { S.sendMode = ev.target.value; } },
        h('option', { value: 'next', selected: S.sendMode === 'next' ? true : null }, 'At its next step'), h('option', { value: 'redirect', selected: S.sendMode === 'redirect' ? true : null }, 'Stop it and redirect'));
      dock.append(h('div', { class: 'compose' }, ta, mode, h('button', { class: 'btn primary', onclick: send }, I('send'), 'Send')));
      if (hadFocus) { ta.focus(); ta.selectionStart = ta.selectionEnd = ta.value.length; }
    }
    const recent = (ctl.queue || []).slice(-3);
    if (recent.length) dock.append(h('div', { class: 'queue' }, recent.map((q) => h('span', { class: 'qm' + (q.deliveredAt ? ' done' : ''), title: q.text }, q.deliveredAt ? '✓ Delivered: ' : (q.mode === 'redirect' ? 'Will redirect: ' : 'Waiting: '), oneLine(q.text, 60)))));
    if (noteFocus) { const n = dock.querySelector('.standby input'); if (n) n.focus(); }
    updateJump();
  }
  function standby(c, p, noteText) {
    const note = h('input', { placeholder: 'Optional note: why, or what to do instead' });
    note.value = noteText || '';
    const isPerm = p.kind === 'permission';
    const inp = p.input || {};
    const preview = inp.command ? inp.command
      : inp.content != null ? `${p.sub || ''}\n${String(inp.content).split('\n').slice(0, 12).join('\n')}`
        : inp.old_string != null ? `${p.sub || ''}\n${String(inp.old_string).split('\n').slice(0, 6).map((l) => '- ' + l).join('\n')}\n${String(inp.new_string || '').split('\n').slice(0, 6).map((l) => '+ ' + l).join('\n')}`
          : p.sub || (p.input ? JSON.stringify(p.input, null, 2) : '');
    const k = C(p.cat);
    return h('div', { class: 'standby' },
      h('div', { class: 'sb' },
        h('div', { class: 'sh' }, h('span', { class: 'label' }, isPerm ? 'Needs your OK' : p.reason === 'auto' ? 'Stopped to ask you' : 'Paused before this step'), h('span', { class: 'kd', style: `background:var(${k.v})` }), h('b', null, p.title), p.agentId ? h('span', { class: 'helper-tag' }, 'helper') : null),
        preview ? h('pre', null, String(preview).slice(0, 3000)) : null,
        h('div', { class: 'sa' }, note,
          h('button', { class: 'btn danger', onclick: () => act(() => api('/api/decide', { sid: c.id, key: p.key, decision: 'block', note: note.value })) }, I('x'), 'Block'),
          h('button', { class: 'btn go', onclick: () => act(() => api('/api/decide', { sid: c.id, key: p.key, decision: 'allow' })) }, I('check'), 'Allow'))));
  }

  // ---------- dialogs ----------
  function showDialog(kind, build) { const d = $('#dlg'); S.dialogKind = kind; d.innerHTML = ''; d.append(build()); if (!d.open) d.showModal(); d.onclose = () => { S.dialogKind = null; }; }
  function closeDialog() { const d = $('#dlg'); if (d.open) d.close(); }
  function dlgFrame(title, body, foot) {
    return h('div', { class: 'dlg' }, h('div', { class: 'dlg-h' }, h('h2', null, title), h('button', { class: 'iconbtn', onclick: closeDialog, title: 'Close', 'aria-label': 'Close' }, I('x'))), h('div', { class: 'dlg-b' }, body), foot ? h('div', { class: 'dlg-f' }, foot) : null);
  }

  function openAppearance() { showDialog('appearance', appearanceBody); }
  function renderAppearanceDialog() { const d = $('#dlg'); d.innerHTML = ''; d.append(appearanceBody()); }
  function appearanceBody() {
    const u = S.ui;
    const seg = (key, opts) => h('div', { class: 'seg' }, opts.map(([v, l]) => h('button', { class: u[key] === v ? 'on' : '', onclick: () => { savePref({ [key]: v }); renderAppearanceDialog(); if (S.cur) { renderTrace(); buildFeed(); refreshMoment(); } } }, l)));
    const accents = [['signal', '#ff5b1f', 'Signal orange'], ['blue', '#2f7cf6', 'Blue'], ['green', '#1c9e57', 'Green'], ['violet', '#7c5cff', 'Violet'], ['pink', '#e0458f', 'Pink'], ['amber', '#d98a00', 'Amber']];
    const row = (label, ctl, hint) => [h('span', { class: 'label' }, label), h('div', null, ctl, hint ? h('div', { class: 'small', style: 'margin-top:4px' }, hint) : null)];
    return dlgFrame('Appearance', [
      h('div', { class: 'prefrow' },
        ...row('Theme', seg('theme', [['system', 'Match Windows'], ['light', 'Light'], ['dark', 'Dark']])),
        ...row('Accent', h('div', { class: 'swatches' }, accents.map(([v, hex, name]) => h('button', { class: 'swatch' + (u.accent === v ? ' on' : ''), title: name, 'aria-label': name, style: `background:${hex}`, onclick: () => { savePref({ accent: v }); renderAppearanceDialog(); } })))),
        ...row('Text size', seg('textSize', [['s', 'Small'], ['m', 'Medium'], ['l', 'Large'], ['xl', 'Extra large']])),
        ...row('Spacing', seg('density', [['comfortable', 'Comfortable'], ['compact', 'Compact']])),
        ...row('Agent’s thinking', seg('thoughtFont', [['serif', 'Serif italic'], ['sans', 'Plain']]), 'How the agent’s own words are set in the story.'),
        ...row('Timeline', seg('trace', [['auto', 'Auto'], ['small', 'Small'], ['medium', 'Medium'], ['large', 'Large'], ['hidden', 'Folded']]), 'Auto sizes it to the window and folds it into a thin strip while you scroll back through the story.'),
        ...row('Step details', seg('inline', [['auto', 'Auto'], ['always', 'Always open'], ['never', 'Closed']]), 'Auto opens only the step running now, any failed step and anything waiting for you.'),
        ...row('Details panel', h('button', { class: 'switch' + (u.detailsOnClick ? ' on' : ''), onclick: () => { savePref({ detailsOnClick: !u.detailsOnClick }); renderAppearanceDialog(); } }, h('i'), 'Open it whenever I click a step'), 'Off: clicking a step opens it right in the story; use All details (or ]) for the panel.'),
        ...row('Motion', seg('motion', [['full', 'On'], ['reduced', 'Reduced']]))),
      h('div', { class: 'blk' }, h('span', { class: 'label' }, 'Keyboard'),
        h('div', { class: 'keys' },
          h('span', { class: 'kbd' }, '['), 'Show or hide sessions', h('span', { class: 'kbd' }, ']'), 'Show or hide details',
          h('span', { class: 'kbd' }, 'T'), 'Fold or open the timeline', h('span', { class: 'kbd' }, 'Space'), 'Replay the session',
          h('span', { class: 'kbd' }, '/'), 'Search sessions', h('span', { class: 'kbd' }, 'Esc'), 'Close or go back to live')),
      h('div', { class: 'small' }, 'The sessions list and the details panel size themselves to the window. Drag an edge to set your own width; double-click it to go back to automatic.'),
    ], [h('button', { class: 'btn ghost', onclick: () => { savePref({ ...DEFAULT_UI }); renderAppearanceDialog(); if (S.cur) { renderTrace(); buildFeed(); } } }, 'Reset'), h('button', { class: 'btn primary', onclick: closeDialog }, 'Done')]);
  }

  function openAccounts() { showDialog('accounts', accountsBody); api('/api/accounts?force=1').then((a) => { S.accounts = a; renderTop(); if (S.dialogKind === 'accounts') renderAccountsDialog(); }).catch(() => {}); }
  function renderAccountsDialog() { const d = $('#dlg'); d.innerHTML = ''; d.append(accountsBody()); }
  function accountsBody() {
    const a = S.accounts;
    const card = (key, name, sub) => {
      const x = a && a[key];
      let status; const actions = [];
      if (!x) status = 'Checking…';
      else if (x.signedIn) { status = ['Signed in', x.method, x.email, x.plan].filter(Boolean).join(' · '); actions.push(h('button', { class: 'btn ghost sm', onclick: () => act(() => api('/api/signout', { agent: key }), 'Signed out') }, 'Sign out')); }
      else if (x.installed) { status = 'Installed, not signed in'; actions.push(h('button', { class: 'btn primary sm', onclick: () => act(() => api('/api/signin', { agent: key }), 'Finish signing in in the window that opened. This updates by itself.') }, I('key'), `Sign in with ${key === 'codex' ? 'ChatGPT' : 'Claude'}`)); }
      else { status = `${key === 'codex' ? 'Codex' : 'Claude Code'} isn’t installed on this computer`; actions.push(h('button', { class: 'btn primary sm', onclick: () => act(() => api('/api/install', { agent: key }), 'Installing in a terminal window. When it finishes, come back and sign in.') }, I('plus'), 'Install'), h('span', { class: 'kbd' }, x.install)); }
      return h('div', { class: 'acctcard' },
        h('div', { class: 'acctcard-h' }, h('div', { class: 'glyph' }, key === 'codex' ? 'CX' : 'CC'), h('div', { style: 'flex:1' }, h('div', { class: 'an' }, name), h('div', { class: 'as' }, sub)), h('span', { class: 'dot ' + (x && x.signedIn ? 'go' : x && x.installed ? 'wait' : '') })),
        h('div', { class: 'small', style: 'color:var(--ink-2)' }, status), x && x.error ? h('div', { class: 'small', style: 'color:var(--stop)' }, x.error) : null, h('div', { class: 'acctcard-a' }, actions));
    };
    return dlgFrame('Accounts', [
      card('claude', 'Claude', 'Through Claude Code · your Claude Pro, Max, Team or Enterprise plan'),
      card('codex', 'ChatGPT', 'Through Codex · your ChatGPT plan'),
      h('div', { class: 'small' }, 'Glassbox never sees your password or tokens. Signing in happens in the official Claude Code and Codex tools, in a terminal window, exactly as if you ran it yourself.'),
      h('div', { class: 'small' }, 'What shows up here: Claude Code sessions (terminal, VS Code, the desktop app’s Code tab), Codex sessions, and Claude app tasks (Cowork) that run on this computer. Regular chats on claude.ai, and tasks that run in Anthropic’s cloud, are stored online rather than on this computer, so they can’t be shown here.'),
    ], [h('button', { class: 'btn', onclick: () => act(async () => { S.accounts = await api('/api/accounts?force=1'); renderTop(); renderAccountsDialog(); }) }, I('replay'), 'Check again'), h('button', { class: 'btn primary', onclick: closeDialog }, 'Done')]);
  }
  function openSettings() { showDialog('settings', settingsBody); }
  function renderSettingsDialog() { const d = $('#dlg'); d.innerHTML = ''; d.append(settingsBody()); }
  function settingsBody() {
    const st = S.settings;
    const row = (on, title, desc, onclick) => h('button', { class: 'setrow', onclick }, h('span', { class: 'switch' + (on ? ' on' : ''), style: 'margin-top:2px' }, h('i')), h('div', null, h('div', { class: 'st' }, title), h('div', { class: 'sd' }, desc)));
    return dlgFrame('Settings', [
      row(st.liveControl, 'Live control for Claude Code', `Lets you pause, step, block and message any Claude Code session: terminal, VS Code or the desktop app. It adds Glassbox’s hooks to ${st.paths ? st.paths.settings : 'Claude Code’s settings.json'} (a backup is saved first; turning this off removes only Glassbox’s entries). Sessions started after you turn it on pick it up. When Glassbox is closed the hooks do nothing.`,
        () => act(async () => { S.settings = await api('/api/livecontrol', { on: !st.liveControl }); renderTop(); renderSettingsDialog(); if (S.cur) renderDock(); }, st.liveControl ? 'Live control is off' : 'Live control is on. Start or restart a Claude Code session to use it.')),
      row(st.answerPromptsHere, 'Answer Claude Code’s permission prompts here', 'When a session asks for permission, show Allow / Block in Glassbox instead of waiting in the terminal. Needs Live control. Agents you start from Glassbox always ask here.',
        () => act(async () => { S.settings = await api('/api/settings', { answerPromptsHere: !st.answerPromptsHere }); renderSettingsDialog(); })),
      h('button', { class: 'setrow', onclick: () => { closeDialog(); openAppearance(); } }, I('palette'), h('div', null, h('div', { class: 'st' }, 'Appearance'), h('div', { class: 'sd' }, 'Theme, accent colour, text size, spacing, timeline height and how much detail each step shows.'))),
      h('div', { class: 'blk' }, h('span', { class: 'label' }, 'Where Glassbox looks'),
        st.paths ? [['Claude Code sessions', st.paths.claude], ['Codex sessions', st.paths.codex], ['Glassbox data and log', st.paths.data]].map(([l, p]) => h('div', { class: 'small' }, l, '  ', h('span', { class: 'kbd' }, p))) : null),
      h('div', { class: 'small mono' }, `Glassbox ${st.version || ''} · 127.0.0.1:${st.port || ''} · nothing is uploaded by Glassbox itself`),
    ], [h('button', { class: 'btn danger', onclick: () => { api('/api/quit', {}).catch(() => {}); document.body.innerHTML = '<div style="display:grid;place-items:center;height:100vh;font:400 28px Georgia,serif">Glassbox has quit. You can close this window.</div>'; } }, 'Quit Glassbox'), h('button', { class: 'btn primary', onclick: closeDialog }, 'Done')]);
  }

  const NA = { agent: null, cwd: '', mode: 'ask', prompt: '', sugs: { recent: [], children: [] } };
  function openNewAgent() {
    const a = S.accounts || {};
    if (!NA.agent) NA.agent = a.claude && a.claude.signedIn ? 'claude' : a.codex && a.codex.signedIn ? 'codex' : 'claude';
    if (!NA.cwd) NA.cwd = (S.settings.recentCwds || [])[0] || (S.cur && !S.cur.meta.virtual && S.cur.meta.cwd) || '';
    showDialog('new', newAgentBody); loadFolderSugs('');
    setTimeout(() => { const t = $('#naPrompt'); if (t) t.focus(); }, 30);
  }
  function renderNewAgentDialog() { const d = $('#dlg'); const p = $('#naPrompt'); if (p) NA.prompt = p.value; const c = $('#naCwd'); if (c) NA.cwd = c.value; d.innerHTML = ''; d.append(newAgentBody()); }
  async function loadFolderSugs(q) {
    try { NA.sugs = await api('/api/folders?q=' + encodeURIComponent(q)); } catch { return; }
    const box = $('#naSugs'); if (!box) return;
    box.innerHTML = '';
    const items = q ? NA.sugs.children : NA.sugs.recent;
    for (const f of items) box.append(h('div', { class: 'sug', title: f, onclick: () => { NA.cwd = f; $('#naCwd').value = f; loadFolderSugs(/[\\/]$/.test(f) ? f : f + (S.settings.platform === 'win32' ? '\\' : '/')); } }, f));
    if (!items.length && !q) box.append(h('div', { class: 'small' }, 'Type a folder path, or use Browse.'));
  }
  function newAgentBody() {
    const a = S.accounts || {}; const acc = a[NA.agent] || {};
    const agentBtn = (key, name, sub) => { const x = a[key] || {}; return h('button', { class: NA.agent === key ? 'on' : '', onclick: () => { NA.agent = key; NA.mode = 'ask'; renderNewAgentDialog(); } }, h('b', null, h('span', { class: 'dot ' + (x.signedIn ? 'go' : x.installed ? 'wait' : '') }), name), h('small', null, `${sub} · ${x.signedIn ? 'signed in' : x.installed ? 'not signed in' : 'not installed'}`)); };
    const modes = NA.agent === 'codex'
      ? [['ask', 'Read-only', 'Can look and run safe commands, can’t change files'], ['edits', 'Edit this folder', 'Can change files inside the folder'], ['full', 'Full access', 'No sandbox. Use with care.']]
      : [['ask', 'Ask me first', 'You approve each change and command'], ['edits', 'Auto-accept edits', 'File edits go ahead, commands still ask'], ['full', 'Don’t ask', 'Everything runs without approval']];
    const cwdIn = h('input', { id: 'naCwd', value: NA.cwd, placeholder: S.settings.platform === 'win32' ? 'C:\\Users\\you\\projects\\my-app' : '~/projects/my-app', spellcheck: 'false', oninput: (ev) => { NA.cwd = ev.target.value; clearTimeout(NA.t); NA.t = setTimeout(() => loadFolderSugs(ev.target.value), 200); } });
    const prompt = h('textarea', { id: 'naPrompt', placeholder: 'What should the agent do? For example: find out why the login test is flaky and fix it.', oninput: (ev) => { NA.prompt = ev.target.value; } });
    prompt.value = NA.prompt;
    const start = async (btn) => {
      NA.prompt = prompt.value; NA.cwd = cwdIn.value;
      btn.disabled = true; btn.textContent = 'Starting…';
      const r = await act(() => api('/api/launch', { agent: NA.agent, cwd: NA.cwd, prompt: NA.prompt, mode: NA.mode }));
      btn.disabled = false; btn.textContent = 'Start agent';
      if (r) { NA.prompt = ''; closeDialog(); openSession(r.sessionId); }
    };
    const startBtn = h('button', { class: 'btn primary', onclick: (ev) => start(ev.currentTarget) }, 'Start agent');
    if (!acc.signedIn) startBtn.disabled = true;
    return dlgFrame('New agent', [
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Agent'), h('div', { class: 'choice' }, agentBtn('claude', 'Claude', 'Claude Code'), agentBtn('codex', 'ChatGPT', 'Codex'))),
      !acc.signedIn ? h('div', { class: 'notice' }, h('span', null, acc.installed === false ? `${NA.agent === 'codex' ? 'Codex' : 'Claude Code'} isn’t installed yet.` : 'Sign in first. It takes a minute in the official sign-in window.'), h('button', { class: 'btn sm', onclick: openAccounts }, 'Accounts')) : null,
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Project folder'), h('div', { style: 'display:flex;gap:8px' }, h('div', { style: 'flex:1;display:flex;min-width:0' }, cwdIn), h('button', { class: 'btn', onclick: async () => { const r = await act(() => api('/api/pick-folder', {})); if (r && r.path) { NA.cwd = r.path; cwdIn.value = r.path; } else if (r && r.unsupported) toast('Type the folder path instead.'); } }, I('folder'), 'Browse')), h('div', { class: 'sugs', id: 'naSugs' })),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Task'), prompt),
      h('div', { class: 'field' }, h('span', { class: 'label' }, NA.agent === 'codex' ? 'What it’s allowed to do' : 'Approvals'), h('div', { class: 'choice' }, modes.map(([k, t, d]) => h('button', { class: NA.mode === k ? 'on' : '', onclick: () => { NA.mode = k; NA.prompt = prompt.value; NA.cwd = cwdIn.value; renderNewAgentDialog(); } }, h('b', null, t), h('small', null, d)))),
        h('div', { class: 'hint' }, NA.agent === 'codex' ? 'Codex runs on its own once started; you can watch every step and stop it.' : 'You can pause, step, stop it before commands, block or message the agent while it works.')),
    ], [h('button', { class: 'btn ghost', onclick: closeDialog }, 'Cancel'), startBtn]);
  }

  boot();
})();
