'use strict';
// Finds every Claude Code and Codex session on this computer, keeps a light index for
// the sidebar, and fully loads + live-tails the sessions someone is looking at.
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { StringDecoder } = require('string_decoder');
const { claudeDir, codexDir, claudeAppDirs, base } = require('./util');
const P = require('./parsers');

const LIST_LIMIT = 400;
const MAX_LOAD_BYTES = 48 * 1024 * 1024;

function safeReaddir(d) { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } }
function safeStat(f) { try { return fs.statSync(f); } catch { return null; } }

function readHead(file, bytes = 160 * 1024) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(bytes);
    const n = fs.readSync(fd, buf, 0, bytes, 0);
    return buf.slice(0, n).toString('utf8');
  } catch { return ''; } finally { if (fd != null) try { fs.closeSync(fd); } catch { /* ignore */ } }
}

class Store extends EventEmitter {
  constructor() {
    super();
    this.sessions = new Map();
    this.files = new Map(); // file -> { sessionId }
    this.listSig = '';
    this.scanTimer = null;
    this.paths = { claudeProjects: path.join(claudeDir(), 'projects'), codexSessions: path.join(codexDir(), 'sessions'), claudeApp: claudeAppDirs() };
    this.appCache = new Map(); // manifest path -> { mtimeMs, m, main, subs }
  }

  start() {
    this.scan();
    this.scanTimer = setInterval(() => this.scan(), 4000);
    this.tailTimer = setInterval(() => this.tailAll(), 700);
  }

  scanSoon() { clearTimeout(this.soon); this.soon = setTimeout(() => this.scan(), 150); }

  ensureSession(id, source) {
    let s = this.sessions.get(id);
    if (!s) {
      s = { id, source, files: new Map(), mainFile: null, meta: {}, metaRead: false, updatedAt: 0, size: 0, loaded: false, st: null, events: [], byId: new Map(), virtual: false };
      this.sessions.set(id, s);
    }
    return s;
  }

  addFile(s, file, agent, st) {
    let f = s.files.get(file);
    if (!f) { f = { file, agent, offset: 0, partial: '', decoder: new StringDecoder('utf8') }; s.files.set(file, f); this.files.set(file, s.id); }
    f.size = st.size; f.mtimeMs = st.mtimeMs;
    if (!agent) { s.mainFile = file; s.size = st.size; }
    s.updatedAt = Math.max(s.updatedAt || 0, st.mtimeMs);
  }

  scan() {
    const seen = [];
    // Claude Code: projects/<project>/<session>.jsonl and projects/<project>/<session>/subagents/agent-*.jsonl
    for (const proj of safeReaddir(this.paths.claudeProjects)) {
      if (!proj.isDirectory()) continue;
      const pdir = path.join(this.paths.claudeProjects, proj.name);
      for (const ent of safeReaddir(pdir)) {
        const full = path.join(pdir, ent.name);
        if (ent.isFile() && ent.name.endsWith('.jsonl')) {
          const st = safeStat(full); if (!st || st.size === 0) continue;
          const s = this.ensureSession(ent.name.replace(/\.jsonl$/, ''), 'claude');
          this.addFile(s, full, null, st); seen.push(s);
        } else if (ent.isDirectory()) {
          const sub = path.join(full, 'subagents');
          for (const a of safeReaddir(sub)) {
            if (!a.isFile() || !a.name.endsWith('.jsonl')) continue;
            const af = path.join(sub, a.name);
            const st = safeStat(af); if (!st || st.size === 0) continue;
            const s = this.ensureSession(ent.name, 'claude');
            this.addFile(s, af, P.agentFromFile(af) || a.name.replace(/\.jsonl$/, ''), st);
          }
        }
      }
    }
    // Codex: sessions/YYYY/MM/DD/rollout-*.jsonl
    const walk = (d, depth) => {
      for (const ent of safeReaddir(d)) {
        const full = path.join(d, ent.name);
        if (ent.isDirectory() && depth < 4) walk(full, depth + 1);
        else if (ent.isFile() && ent.name.endsWith('.jsonl')) {
          const st = safeStat(full); if (!st || st.size === 0) continue;
          const m = ent.name.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i);
          const s = this.ensureSession(m ? m[1] : ent.name.replace(/\.jsonl$/, ''), 'codex');
          this.addFile(s, full, null, st); seen.push(s);
        }
      }
    };
    walk(this.paths.codexSessions, 0);

    // The Claude desktop app's local tasks (Cowork): <root>/local-agent-mode-sessions/<org>/<user>/local_<id>.json,
    // with the transcript, in Claude Code's own format, under local_<id>/.claude/projects/<folder>/<cliSessionId>.jsonl
    const appWalk = (d, depth) => {
      for (const ent of safeReaddir(d)) {
        const full = path.join(d, ent.name);
        if (ent.isFile() && /^local_.+\.json$/.test(ent.name)) { const s = this.addAppSession(full); if (s) seen.push(s); }
        else if (ent.isDirectory() && depth < 3 && !/^(local_|memory$|spaces$|\.)/.test(ent.name)) appWalk(full, depth + 1);
      }
    };
    for (const root of this.paths.claudeApp) appWalk(path.join(root, 'local-agent-mode-sessions'), 0);

    // Read list metadata for the most recent sessions only (cheap even with thousands of files).
    const recent = [...this.sessions.values()].filter((s) => s.mainFile || s.virtual || s.launched).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, LIST_LIMIT);
    for (const s of recent) this.ensureMeta(s);
    this.emitListIfChanged();
  }

  addAppSession(manifest) {
    const mst = safeStat(manifest);
    if (!mst) return null;
    let c = this.appCache.get(manifest);
    if (!c || c.mtimeMs !== mst.mtimeMs || !c.main || !safeStat(c.main)) {
      let m;
      try { m = JSON.parse(fs.readFileSync(manifest, 'utf8')); } catch { return null; }
      if (!m || typeof m !== 'object' || m.isArchived) { this.appCache.set(manifest, { mtimeMs: mst.mtimeMs, skip: true }); return null; }
      const dir = manifest.replace(/\.json$/, '');
      const cli = typeof m.cliSessionId === 'string' ? m.cliSessionId : null;
      const projects = path.join(dir, '.claude', 'projects');
      let main = null; let mainM = 0; const subs = [];
      for (const pd of safeReaddir(projects)) {
        if (!pd.isDirectory()) continue;
        const pdir = path.join(projects, pd.name);
        for (const ent of safeReaddir(pdir)) {
          const full = path.join(pdir, ent.name);
          if (ent.isFile() && ent.name.endsWith('.jsonl') && (!cli || ent.name === cli + '.jsonl')) {
            const fst = safeStat(full);
            if (fst && fst.size && fst.mtimeMs >= mainM) { main = full; mainM = fst.mtimeMs; }
          } else if (ent.isDirectory() && (!cli || ent.name === cli)) {
            for (const a of safeReaddir(path.join(full, 'subagents'))) if (a.isFile() && a.name.endsWith('.jsonl')) subs.push(path.join(full, 'subagents', a.name));
          }
        }
      }
      const folders = Array.isArray(m.userSelectedFolders) ? m.userSelectedFolders.filter((x) => typeof x === 'string') : [];
      c = { mtimeMs: mst.mtimeMs, main, subs, m: {
        id: typeof m.sessionId === 'string' ? m.sessionId : base(dir),
        title: typeof m.title === 'string' ? m.title : null,
        firstPrompt: typeof m.initialMessage === 'string' ? m.initialMessage : null,
        model: typeof m.model === 'string' ? m.model : null,
        startedAt: Number(m.createdAt) || null, folders,
      } };
      this.appCache.set(manifest, c);
    }
    if (c.skip || !c.main) return null;
    const st = safeStat(c.main);
    if (!st || !st.size) return null;
    const s = this.ensureSession(c.m.id, 'claude');
    s.app = 'claude-app'; s.appMeta = c.m;
    this.addFile(s, c.main, null, st);
    for (const f of c.subs) { const fst = safeStat(f); if (fst && fst.size) this.addFile(s, f, P.agentFromFile(f) || base(f).replace(/\.jsonl$/, ''), fst); }
    return s;
  }

  ensureMeta(s) {
    if (s.virtual) return;
    if (s.metaRead && (s.meta.firstPrompt || s.size === s.metaSize)) return;
    if (!s.mainFile) return;
    const m = P.headMeta(s.source, readHead(s.mainFile));
    s.meta = { ...s.meta, ...Object.fromEntries(Object.entries(m).filter(([, v]) => v != null)) };
    s.metaRead = true; s.metaSize = s.size;
  }

  summary(s) {
    const st = s.st;
    const am = s.appMeta || null;
    const cwd = am ? (am.folders[0] || null) : ((st && st.cwd) || s.meta.cwd || null);
    return {
      id: s.id, source: s.source, app: s.app || null, cwd,
      project: cwd ? base(cwd) : am ? 'Claude app' : (s.source === 'codex' ? 'Codex session' : 'Claude session'),
      title: (am && am.title) || (st && st.title) || s.meta.title || null,
      firstPrompt: (am && am.firstPrompt) || s.meta.firstPrompt || (s.events.find((e) => e.kind === 'user') || {}).text || null,
      model: (st && st.stats.model) || s.meta.model || null,
      startedAt: (st && st.stats.startedAt) || s.meta.startedAt || null,
      updatedAt: s.updatedAt, subagents: [...s.files.values()].filter((f) => f.agent).length,
      virtual: !!s.virtual, launched: !!s.launched, branch: (st && st.branch) || null,
    };
  }

  list() {
    return [...this.sessions.values()].filter((s) => s.mainFile || s.virtual || s.launched)
      .sort((a, b) => (b.pinTop ? 1 : 0) - (a.pinTop ? 1 : 0) || b.updatedAt - a.updatedAt)
      .slice(0, LIST_LIMIT).map((s) => this.summary(s));
  }

  emitListIfChanged() {
    const l = this.list();
    const sig = l.map((x) => `${x.id}:${x.updatedAt}:${x.title || ''}:${x.firstPrompt ? 1 : 0}`).join('|');
    if (sig !== this.listSig) { this.listSig = sig; this.emit('list', l); }
  }

  findByToolSession(sessionId, transcriptPath) {
    if (this.sessions.has(sessionId)) return this.sessions.get(sessionId);
    if (transcriptPath && this.files.has(transcriptPath)) return this.sessions.get(this.files.get(transcriptPath));
    return null;
  }

  // ---- loading + tailing ----
  load(id) {
    const s = this.sessions.get(id);
    if (!s) return null;
    if (s.virtual || s.loaded) return s;
    s.st = P.newState(s.source);
    s.events = []; s.byId = new Map();
    const files = [...s.files.values()].sort((a, b) => (a.agent ? 1 : 0) - (b.agent ? 1 : 0));
    for (const f of files) { f.offset = 0; f.partial = ''; f.decoder = new StringDecoder('utf8'); this.readFile(s, f, true); }
    s.events.sort((a, b) => (a.t || 0) - (b.t || 0) || a.seq - b.seq);
    s.loaded = true;
    return s;
  }

  readFile(s, f, initial) {
    const st = safeStat(f.file);
    if (!st) return null;
    if (st.size < f.offset) { s.loaded = false; return 'reload'; }
    if (st.size === f.offset) return null;
    let start = f.offset;
    if (initial && st.size - start > MAX_LOAD_BYTES) start = st.size - MAX_LOAD_BYTES;
    const len = st.size - start;
    const buf = Buffer.alloc(len);
    let fd;
    try { fd = fs.openSync(f.file, 'r'); fs.readSync(fd, buf, 0, len, start); } catch { return null; } finally { if (fd != null) try { fs.closeSync(fd); } catch { /* ignore */ } }
    f.offset = st.size; f.size = st.size; f.mtimeMs = st.mtimeMs;
    let text = f.partial + f.decoder.write(buf);
    if (initial && start > 0) text = text.slice(text.indexOf('\n') + 1);
    const lines = text.split('\n');
    f.partial = lines.pop();
    const add = [], upd = new Set();
    for (const line of lines) {
      if (!line.trim()) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      const r = s.source === 'claude' ? P.claudeLine(s.st, o, f.agent) : P.codexLine(s.st, o);
      for (const e of r.add) { s.events.push(e); s.byId.set(e.id, e); add.push(e); }
      for (const e of r.upd) upd.add(e);
    }
    if (initial) return { add, upd: [] };
    const added = new Set(add);
    return { add, upd: [...upd].filter((e) => !added.has(e)) };
  }

  tailAll() {
    for (const s of this.sessions.values()) {
      if (!s.loaded || s.virtual) continue;
      const add = [], upd = new Set();
      for (const f of s.files.values()) {
        const r = this.readFile(s, f, false);
        if (r === 'reload') { this.load(s.id); this.emit('reload', s.id); return; }
        if (r) { add.push(...r.add); r.upd.forEach((e) => upd.add(e)); }
      }
      // Files for helper agents can appear after the session was opened.
      if (add.length || upd.size) {
        s.updatedAt = Date.now();
        this.emit('events', s.id, { add, upd: [...upd], stats: P.statsJson(s.st), meta: this.summary(s) });
      }
    }
  }

  snapshot(id) {
    const s = this.load(id);
    if (!s) return null;
    return { meta: this.summary(s), events: s.events, stats: s.st ? P.statsJson(s.st) : null };
  }

  // ---- virtual sessions (the built-in demo) ----
  addVirtual(id, source, meta) {
    const s = this.ensureSession(id, source);
    Object.assign(s, { virtual: true, loaded: true, meta, updatedAt: Date.now(), st: P.newState(source), events: [], byId: new Map() });
    s.st.cwd = meta.cwd;
    return s;
  }
  pushVirtual(id, add, upd) {
    const s = this.sessions.get(id);
    if (!s) return;
    for (const e of add) { s.events.push(e); s.byId.set(e.id, e); }
    s.updatedAt = Date.now();
    this.emit('events', id, { add, upd: upd || [], stats: P.statsJson(s.st), meta: this.summary(s) });
  }
}

module.exports = { Store };
