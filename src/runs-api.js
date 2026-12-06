'use strict';
// The interface's view of the data core: the run list, one run in full, the raw records
// behind a step, and live updates over the app's event stream. Secrets are hidden here,
// on the way out, so nothing the window receives contains them.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Core } = require('./core');
const { maskedJson, maskText } = require('./core/mask');
const { Versions } = require('./core/versions');

// Views list thousands of steps but only show a line or two of each. Steps go out trimmed;
// the full step (whole output, whole text) is fetched when someone picks it.
const LITE = { text: 1500, output: 400, input: 800, diff: 1200 };
const cut = (s, n) => (typeof s === 'string' && s.length > n ? s.slice(0, n) : s);
function liteStep(s) {
  let trimmed = false;
  const o = { ...s };
  if (typeof s.text === 'string' && s.text.length > LITE.text) { o.text = cut(s.text, LITE.text); trimmed = true; }
  if (typeof s.output === 'string' && s.output.length > LITE.output) { o.output = cut(s.output, LITE.output); trimmed = true; }
  if (s.input != null) { const j = JSON.stringify(s.input); if (j.length > LITE.input) { o.input = null; trimmed = true; } }
  const m = s.meta || {};
  if (m.changes || m.patch || (m.research && m.research.kept) || (typeof m.plan === 'string' && m.plan.length > LITE.text) || (m.handoff && m.handoff.length > LITE.text)) {
    o.meta = { ...m };
    if (m.changes) { o.meta.changes = m.changes.map((c) => ({ ...c, diff: cut(c.diff, LITE.diff) })); trimmed = true; }
    if (m.patch) { o.meta.patch = m.patch.slice(0, 40); trimmed = true; }
    if (m.research && m.research.kept) { o.meta.research = { ...m.research, kept: cut(m.research.kept, 300) }; trimmed = true; }
    if (typeof m.plan === 'string' && m.plan.length > LITE.text) { o.meta.plan = cut(m.plan, LITE.text); trimmed = true; }
    if (m.handoff && m.handoff.length > LITE.text) { o.meta.handoff = cut(m.handoff, LITE.text); trimmed = true; }
  }
  delete o.src; delete o.key;
  if (trimmed) o.trimmed = true;
  return o;
}
function lite(snapOrDelta) { return { ...snapOrDelta, steps: snapOrDelta.steps.map(liteStep), sources: undefined }; }

const PREVIEW_TYPES = { html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', svg: 'image/svg+xml', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', md: 'text/plain; charset=utf-8', txt: 'text/plain; charset=utf-8', csv: 'text/plain; charset=utf-8' };
// Previews run the agent's page in a sandbox: its scripts run, but it can't reach Glassbox,
// the person's cookies or the network beyond its own files.
const PREVIEW_CSP = "sandbox allow-scripts; default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'none'";

function isInsideRoot(root, target) {
  const norm = (x) => {
    const r = path.resolve(x);
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  const rel = path.relative(norm(root), norm(target));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

class RunsApi {
  constructor(app, opts = {}) {
    this.app = app;
    this.core = opts.core || new Core();
    this.versions = new Versions(this.core, { cacheDir: this.core.cacheDir ? path.join(this.core.cacheDir, 'files') : null });
    // Previews are opened by sandboxed frames and by headless Edge, which carry no sign-in
    // cookie: this random key in their address is what lets them in.
    this.previewKey = crypto.randomBytes(16).toString('hex');
  }

  artifact(id, aid) {
    const b = id && this.core.open(id);
    if (!b) throw Object.assign(new Error('That run could not be found.'), { userFacing: true });
    const a = [...b.artifacts.values()].find((x) => x.id === aid);
    if (!a) throw Object.assign(new Error('That thing could not be found in this run.'), { userFacing: true });
    return { b, a, list: this.versions.build(id, aid) || [] };
  }

  previewUrl(id, aid, i, name, origin = '') { return `${origin}/p/${this.previewKey}/${encodeURIComponent(id)}/${aid}/${i}/${encodeURIComponent(name)}`; }

  // /p/<key>/<run>/<artifact>/<i>/<file…> → that version, or a file it links to, as it was then.
  preview(p) {
    const m = p.match(/^\/p\/([a-f0-9]+)\/([^/]+)\/(a\d+)\/(\d+)\/(.+)$/);
    if (!m || m[1].length !== this.previewKey.length || !crypto.timingSafeEqual(Buffer.from(m[1]), Buffer.from(this.previewKey))) return null;
    let id, rawRel;
    try {
      id = decodeURIComponent(m[2]);
      rawRel = decodeURIComponent(m[5]);
    } catch { return null; }
    if (!rawRel || rawRel.includes('\0') || path.isAbsolute(rawRel) || /^[a-zA-Z]:/.test(rawRel) || /^[\\/]/.test(rawRel)) return null;
    const aid = m[3], i = +m[4];
    const rel = rawRel.replace(/\//g, path.sep);
    let r;
    try { r = this.artifact(id, aid); } catch { return null; }
    const v = r.list[i];
    if (!v) return null;
    const typeOf = (f) => PREVIEW_TYPES[(f.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase()] || 'application/octet-stream';
    const out = (body, file) => {
      const type = typeOf(file);
      const text = /^(text|image\/svg|application\/json)/.test(type);
      return { type, body: text ? maskText(Buffer.isBuffer(body) ? body.toString('utf8') : body) : body, csp: PREVIEW_CSP };
    };
    if (rel === path.basename(r.a.path) || rel === r.a.name) {
      if (v.binary) return { type: v.mime || typeOf(r.a.path), body: v.buf, csp: PREVIEW_CSP };
      return v.text == null ? null : out(v.text, r.a.path);
    }
    // A file the page links to: the version of it from the same moment if this run made it, else the file on disk.
    const target = path.resolve(path.dirname(r.a.path), rel);
    const roots = [path.dirname(r.a.path), r.b.run.cwd].filter(Boolean);
    if (!roots.some((root) => isInsideRoot(root, target))) return null;
    const normPath = (x) => (process.platform === 'win32' ? path.resolve(x).toLowerCase() : path.resolve(x));
    const targetNorm = normPath(target);
    const other = [...r.b.artifacts.values()].find((x) => normPath(x.path) === targetNorm);
    if (other) {
      const ol = this.versions.build(id, other.id) || [];
      const at = [...ol].reverse().find((x) => (x.t || 0) <= (v.t || Infinity) && (x.text != null || x.binary));
      if (at) return at.binary ? { type: typeOf(target), body: at.buf, csp: PREVIEW_CSP } : out(at.text, target);
    }
    try { return out(fs.readFileSync(target), target); } catch { return null; }
  }

  async render(id, aid, i, port) {
    const { a, list } = this.artifact(id, aid);
    const v = list[i];
    if (!v || v.text == null || !this.core.renderer) return null;
    const url = this.previewUrl(id, aid, i, path.basename(a.path), `http://127.0.0.1:${port}`);
    return this.core.renderer.shot(url, `${v.hash}|${a.path}`);
  }

  start() {
    this.core.start();
    this.core.on('runs', (list) => this.app.broadcastRaw('runs', maskedJson({ runs: list })));
    this.core.on('delta', (id, d) => this.app.broadcastRaw('delta', maskedJson({ id, d: lite(d) })));
  }

  stop() { this.core.stop(); }

  download(url) {
    const id = url.searchParams.get('id');
    if (url.pathname === '/api/run/report') {
      const b = id && this.core.open(id);
      if (!b) throw Object.assign(new Error('That session could not be found.'), { userFacing: true });
      const { runReport } = require('./core/report');
      return { body: runReport(b.snapshot()), type: 'text/markdown; charset=utf-8', filename: 'glassbox-session.md' };
    }
    if (url.pathname === '/api/artifact/download') {
      const index = url.searchParams.get('i');
      if (!/^\d+$/.test(index || '') || !Number.isSafeInteger(Number(index))) throw Object.assign(new Error('Choose a recorded version to download.'), { userFacing: true });
      const { a, list } = this.artifact(id, url.searchParams.get('a'));
      const v = list[Number(index)];
      if (!v || v.deleted || (v.text == null && !v.buf)) throw Object.assign(new Error('The content of this version was not kept. Try another version.'), { userFacing: true });
      return { body: v.text != null ? maskText(v.text) : v.buf, type: 'application/octet-stream', filename: String(a.name || 'artifact').split(/[\\/]/).pop().replace(/[\x00-\x1f]/g, '_') };
    }
    return null;
  }

  // GET handlers. Each returns JSON text, or undefined when the path isn't ours.
  get(p, url, req) {
    if (p === '/api/search') return this.search(url, req);
    if (p === '/api/runs') {
      return maskedJson({ runs: this.core.list({ source: url.searchParams.get('source') || null, q: url.searchParams.get('q') || null }) });
    }
    if (p === '/api/run') {
      const id = url.searchParams.get('id');
      const b = id && this.core.open(id);
      if (!b) throw Object.assign(new Error('That run could not be found. It may have been cleaned up.'), { userFacing: true });
      return maskedJson(lite(b.snapshot()));
    }
    if (p === '/api/run/step') {
      const id = url.searchParams.get('id');
      const b = id && this.core.open(id);
      const s = b && b.steps.find((x) => x.id === url.searchParams.get('step'));
      if (!s) throw Object.assign(new Error('That step could not be found.'), { userFacing: true });
      const full = { ...s };
      delete full.src;
      return maskedJson(full);
    }
    if (p === '/api/artifact/versions') {
      const id = url.searchParams.get('id');
      const { a, list } = this.artifact(id, url.searchParams.get('a'));
      return maskedJson({
        artifact: { id: a.id, name: a.name, path: a.path, kind: a.kind },
        canRender: !!(this.core.renderer && this.core.renderer.available()),
        versions: list.map((v, i) => ({
          i, n: v.n, before: v.before, op: v.op, step: v.step, t: v.t, status: v.status, note: v.note || null, mime: v.mime, hash: v.hash,
          binary: !!v.binary, size: v.text != null ? v.text.length : v.buf ? v.buf.length : null, deleted: !!v.deleted,
          diff: v.text == null && v.diff ? String(v.diff).slice(0, 200000) : null,
          url: v.text != null || v.binary ? this.previewUrl(id, a.id, i, path.basename(a.path)) : null,
        })),
      });
    }
    if (p === '/api/artifact/text') {
      const { list } = this.artifact(url.searchParams.get('id'), url.searchParams.get('a'));
      const v = list[+url.searchParams.get('i')];
      if (!v) throw Object.assign(new Error('That version could not be found.'), { userFacing: true });
      return maskedJson({ text: v.text != null ? v.text.slice(0, 2 * 1024 * 1024) : null, truncated: v.text != null && v.text.length > 2 * 1024 * 1024 });
    }
    if (p === '/api/run/raw') {
      const id = url.searchParams.get('id');
      if (!this.core.open(id)) throw Object.assign(new Error('That run could not be found.'), { userFacing: true });
      const raw = this.core.raw(id, url.searchParams.get('step'));
      if (!raw) throw Object.assign(new Error('That step could not be found.'), { userFacing: true });
      return maskedJson({ records: raw });
    }
    return undefined;
  }

  async search(url, req) {
    if (!this.searchSessions) this.searchSessions = new Map();
    const now = Date.now();
    for (const [key, value] of this.searchSessions) if (now - value.created > 5 * 60 * 1000) this.searchSessions.delete(key);
    const id = url.searchParams.get('session');
    let session = id && this.searchSessions.get(id);
    const query = (url.searchParams.get('q') || '').trim().slice(0, 200);
    const project = url.searchParams.get('project') || '';
    if (id && (!session || session.query !== query || session.project !== project)) throw Object.assign(new Error('Search expired or changed. Start a new search.'), { userFacing: true });
    if (!session) {
      if (this.searchSessions.size >= 8) this.searchSessions.delete(this.searchSessions.keys().next().value);
      session = { id: crypto.randomBytes(12).toString('hex'), created: now, query, project, list: this.core.list(), descriptors: [...this.core.runs] };
      this.searchSessions.set(session.id, session);
    }
    const sea = require('node:sea').isSea();
    const cp = require('node:child_process');
    const args = sea ? ['--search-worker'] : [path.join(__dirname, 'entry.js'), '--search-worker'];
    const child = cp.spawn(process.execPath, args, { windowsHide: true, shell: false, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    return await new Promise((resolve, reject) => {
      let done = false;
      const finish = (err, value) => { if (done) return; done = true; if (req?.res) req.res.off('close', cancel); if (child.connected) child.disconnect(); if (err) reject(err); else resolve(value); };
      const cancel = () => { if (!done) { child.kill(); finish(Object.assign(new Error('Search cancelled.'), { userFacing: true })); } };
      if (req?.res) req.res.once('close', cancel);
      child.once('error', (e) => finish(e));
      child.once('exit', () => finish(Object.assign(new Error('Search worker stopped unexpectedly.'), { userFacing: true })));
      child.once('message', (message) => {
        if (message.error) return finish(Object.assign(new Error(message.error), { userFacing: true }));
        const page = { ...message.page, session: session.id };
        if (!page.cursor) this.searchSessions.delete(session.id);
        finish(null, maskedJson(page));
      });
      child.send({ roots: { claudeHome: this.core.claudeHome, codexHome: this.core.codexHome, appRoots: this.core.appRoots }, descriptors: session.descriptors, list: session.list, params: Object.fromEntries(url.searchParams) });
    });
  }
}

module.exports = { RunsApi, liteStep };
