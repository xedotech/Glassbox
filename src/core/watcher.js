'use strict';
// Glassbox's own eyes on the project folder of each live run. Harness records only show
// files the agent wrote with its edit tools; files made or changed by commands (scripts,
// builds, converters, image generators) appear only here. Each change is saved as a snapshot
// and becomes a version, credited to the command that was running when it happened.
//
// Also takes page snapshots: when a run's commands print a local dev-server address
// (http://localhost:5173), the page is screenshotted after each change to a web file.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const IGNORE = /(^|[\\/])(\.git|node_modules|\.next|\.nuxt|\.svelte-kit|dist|build|out|target|__pycache__|\.venv|venv|\.cache|\.turbo|\.parcel-cache|coverage|\.idea|\.vscode|\.pytest_cache|\.mypy_cache|bin|obj)([\\/]|$)/i;
const MAX_FILE = 8 * 1024 * 1024;
const SETTLE_MS = 1500; // wait for the agent's own record of an edit before deciding a change is "outside" one
const WEB = /\.(html?|css|scss|js|jsx|ts|tsx|vue|svelte|mdx?|json)$/i;
const URL_RE = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d{2,5})(\/[^\s'"<>)\]]*)?/g;

class Watcher {
  constructor(core, cacheDir, renderer) {
    this.core = core;
    this.dir = path.join(cacheDir, 'watch');
    this.files = path.join(cacheDir, 'files');
    fs.mkdirSync(this.dir, { recursive: true });
    fs.mkdirSync(this.files, { recursive: true });
    this.renderer = renderer;
    this.watches = new Map(); // run id -> { w, cwd, last: Map(path -> hash), timers: Map, pageTimer }
  }

  logFile(id) { return path.join(this.dir, `${id.replace(/[^\w-]/g, '_')}.jsonl`); }

  // Records saved for a run: [{ kind: 'file'|'page', t, path|url, file, hash, size, step }]
  records(id) {
    try { return fs.readFileSync(this.logFile(id), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; }
  }

  // Keep watching exactly the runs that are live and have a real project folder.
  sync(liveRuns) {
    const want = new Map();
    for (const r of liveRuns) {
      const cwd = r.cwd;
      if (!cwd || !fs.existsSync(cwd)) continue;
      const p = path.resolve(cwd);
      if (p === path.resolve(os.homedir()) || p === path.parse(p).root) continue; // never the whole home folder or drive
      want.set(r.id, p);
    }
    for (const [id, w] of this.watches) if (want.get(id) !== w.cwd) { try { w.w.close(); } catch { /* gone */ } this.watches.delete(id); }
    for (const [id, cwd] of want) {
      if (this.watches.has(id)) continue;
      try {
        const st = { cwd, last: new Map(), timers: new Map(), pageTimer: null };
        for (const r of this.records(id)) if (r.kind === 'file') st.last.set(r.path, r.hash);
        st.w = fs.watch(cwd, { recursive: true }, (ev, name) => { if (name) this.changed(id, st, String(name)); });
        st.w.on('error', () => { try { st.w.close(); } catch { /* gone */ } this.watches.delete(id); });
        this.watches.set(id, st);
      } catch { /* folder can't be watched */ }
    }
  }

  changed(id, st, rel) {
    if (IGNORE.test(rel)) return;
    const full = path.join(st.cwd, rel);
    clearTimeout(st.timers.get(full));
    st.timers.set(full, setTimeout(() => { st.timers.delete(full); this.capture(id, st, full, Date.now() - SETTLE_MS); }, SETTLE_MS));
  }

  capture(id, st, full, t) {
    let buf;
    try { const s = fs.statSync(full); if (!s.isFile() || s.size > MAX_FILE) return; buf = fs.readFileSync(full); } catch { return; }
    if (!buf.length) return; // a file being rewritten shows up empty for a moment: skip it
    const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20);
    if (st.last.get(full) === hash) return;
    st.last.set(full, hash);
    const b = this.core.open_ && this.core.open_.get(id) && this.core.open_.get(id).b;
    // Changed by the agent's own edit tool? That version is already recorded.
    if (b) {
      const key = full.toLowerCase();
      const own = b.steps.some((s) => s.sub === 'edit' && s.t && s.t > t - 10000 && s.t < t + 3000 && s.files.some((f) => String(f).toLowerCase() === key));
      if (own) { this.pageSoon(id, st, full); return; }
    }
    const file = `${hash}${path.extname(full).slice(0, 12)}`;
    try { if (!fs.existsSync(path.join(this.files, file))) fs.writeFileSync(path.join(this.files, file), buf); } catch { return; }
    let step = null;
    if (b) { for (let i = b.steps.length - 1; i >= 0 && i > b.steps.length - 200; i--) { const s = b.steps[i]; if (s.sub === 'command' && s.t && s.t <= t + 1000) { step = s.id; break; } } }
    const rec = { kind: 'file', t, path: full, file, hash, size: buf.length, step };
    fs.appendFileSync(this.logFile(id), JSON.stringify(rec) + '\n');
    this.core.addWatched(id, rec);
    this.pageSoon(id, st, full);
  }

  // A web file changed: screenshot the run's dev server a moment later.
  pageSoon(id, st, full) {
    if (!WEB.test(full) || !this.renderer || !this.renderer.available()) return;
    clearTimeout(st.pageTimer);
    st.pageTimer = setTimeout(() => this.page(id), 2000);
  }

  async page(id) {
    const o = this.core.open_ && this.core.open_.get(id);
    if (!o) return;
    const url = devServer(o.b);
    if (!url) return;
    const t = Date.now();
    const out = await this.renderer.shot(url, `${url}|${t}`);
    if (!out) return;
    const file = path.basename(out);
    try { fs.copyFileSync(out, path.join(this.files, file)); } catch { return; }
    const rec = { kind: 'page', t, url, file, size: fs.statSync(out).size };
    fs.appendFileSync(this.logFile(id), JSON.stringify(rec) + '\n');
    this.core.addWatched(id, rec);
  }

  close() { for (const w of this.watches.values()) { try { w.w.close(); } catch { /* gone */ } } this.watches.clear(); }
}

// The most recent local dev-server address the run's commands printed.
function devServer(b) {
  for (let i = b.steps.length - 1; i >= 0; i--) {
    const s = b.steps[i];
    if (s.sub !== 'command' || !s.output) continue;
    const m = [...String(s.output).matchAll(URL_RE)];
    if (m.length) { const u = m[m.length - 1]; return `http://localhost:${u[1]}${u[2] && u[2].length < 200 ? u[2] : '/'}`; }
  }
  return null;
}

module.exports = { Watcher, devServer, IGNORE };
