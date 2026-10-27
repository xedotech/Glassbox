'use strict';
// The data core: finds every run on this computer (Claude Code, the Claude app, Codex),
// keeps a cached list for the home screen, opens runs into the shared model, live-tails
// the ones being watched, and hands back the raw source record behind any step.
//
//   const core = new Core(); core.start();
//   core.list()                 → run summaries, newest first
//   core.open(id).snapshot()    → { run, agents, turns, steps, artifacts, links }
//   core.on('delta', (id, d))   → small live updates for open runs
//   core.raw(id, stepId)        → the original JSON lines / rows for a step
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { claudeDir, codexDir, claudeAppDirs, dataDir, base, oneLine, IS_WIN } = require('../util');
const { RunBuilder } = require('./model');
const { ClaudeReader } = require('./claude');
const { CodexReader, plainPath } = require('./codex');
const { CodexDb, loadSqlite } = require('./codexdb');

const MAX_LOAD_BYTES = 96 * 1024 * 1024;
const OPEN_LIMIT = 6;
const LIVE_WINDOW_MS = 10 * 60 * 1000;
const SUMMARY_VERSION = 3;

function safeReaddir(d) { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } }
function safeStat(f) { try { return fs.statSync(f); } catch { return null; } }
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
// Helper transcripts: subagents/agent-<id>.jsonl, or subagents/workflows/wf_<id>/agent-<id>.jsonl
// for helpers a workflow started. Returns [{ file, key, group }].
function helperFilesIn(dir, depth = 0, group = null, out = []) {
  for (const e of safeReaddir(dir)) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth < 3) helperFilesIn(p, depth + 1, /^wf_/.test(e.name) ? e.name : group, out);
    else if (e.isFile() && e.name.endsWith('.jsonl')) out.push({ file: p, key: e.name.slice(0, -6), group });
  }
  return out;
}

function pidAlive(pid) { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }

// Read part of a file and split it into complete JSON lines with their byte offsets.
function readSlice(file, start, end) {
  const len = end - start;
  if (len <= 0) return { lines: [], consumed: 0 };
  const buf = Buffer.alloc(len);
  let fd;
  try { fd = fs.openSync(file, 'r'); fs.readSync(fd, buf, 0, len, start); } catch { return { lines: [], consumed: 0 }; } finally { if (fd != null) try { fs.closeSync(fd); } catch { /* ignore */ } }
  const lines = [];
  let i = 0, from = 0;
  while ((i = buf.indexOf(10, from)) !== -1) {
    if (i > from) lines.push({ off: start + from, len: i - from, text: buf.toString('utf8', from, i) });
    from = i + 1;
  }
  return { lines, consumed: from };
}

// All Claude app data roots: the MSIX app keeps them in %LOCALAPPDATA%\Claude-Data\claude_<pkg>\.
function claudeAppRoots() {
  const roots = new Set(claudeAppDirs());
  if (IS_WIN) {
    const local = process.env.LOCALAPPDATA || path.join(require('os').homedir(), 'AppData', 'Local');
    for (const d of safeReaddir(path.join(local, 'Claude-Data'))) if (d.isDirectory() && /^claude_/.test(d.name)) roots.add(path.join(local, 'Claude-Data', d.name));
  }
  return [...roots].filter((r) => fs.existsSync(r));
}

class Core extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.claudeHome = opts.claudeHome || claudeDir();
    this.codexHome = opts.codexHome || codexDir();
    this.appRoots = opts.appRoots || claudeAppRoots();
    this.cacheFile = opts.cacheFile === undefined ? path.join(dataDir(), 'index.sqlite') : opts.cacheFile;
    // Snapshots, renders and page shots live here. null = none (tests).
    this.cacheDir = opts.cacheDir === undefined ? (this.cacheFile ? path.join(dataDir(), 'cache') : null) : opts.cacheDir;
    if (this.cacheDir) {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      const { Renderer } = require('./render');
      const { Watcher } = require('./watcher');
      this.renderer = new Renderer(this.cacheDir);
      this.watcher = new Watcher(this, this.cacheDir, this.renderer); // replays saved changes
      this.watching = opts.watch !== false; // and, unless turned off, watches live runs' folders
    }
    this.db = new CodexDb(this.codexHome);
    this.runs = new Map(); // id -> descriptor (where its records live) + summary
    this.open_ = new Map(); // id -> { b, reader, tails, usedAt }
    this.listSig = '';
  }

  start() {
    this.scan();
    this.scanTimer = setInterval(() => this.scan(), 4000);
    this.tailTimer = setInterval(() => this.tailAll(), 500);
  }
  scanSoon() { clearTimeout(this.soon); this.soon = setTimeout(() => this.scan(), 200); }

  stop() { clearInterval(this.scanTimer); clearInterval(this.tailTimer); this.db.close(); if (this.watcher) this.watcher.close(); if (this.cache) try { this.cache.close(); } catch { /* ignore */ } }

  // A model call measured by telemetry (src/otel.js): fill its timing into the run's step.
  addOtel(id, rec) { const o = this.open_.get(id); if (o) this.applyOtel(o.b, rec); }

  applyOtel(b, rec) {
    const start = rec.durationMs != null ? rec.t - rec.durationMs : rec.t;
    const meta = { durationMs: rec.durationMs, ttftMs: rec.ttftMs, costUsd: rec.costUsd, querySource: rec.querySource, timing: 'measured' };
    const s = rec.requestId ? b.steps.find((x) => x.kind === 'model-call' && x.meta.requestId === rec.requestId) : null;
    if (s) { b.update(s, { t: start, end: rec.t, meta }); return; }
    // Calls the transcript doesn't show as a reply (the web-search helper model, for example).
    const helper = rec.agent ? [...b.agents.values()].find((a) => a.role === rec.agent || a.name === rec.agent) : null;
    b.step({ key: `otel:${rec.requestId || rec.t}`, kind: 'model-call', agent: helper ? helper.id : (b.agentOrder[0] || 'main'), t: start, end: rec.t,
      title: `${rec.model || 'Model call'}${rec.querySource && rec.querySource !== 'sdk' && rec.querySource !== 'main' ? ` (${rec.querySource.replace(/_/g, ' ')})` : ''}`,
      meta: { ...meta, model: rec.model, requestId: rec.requestId, tokens: { input: rec.input || 0, output: rec.output || 0, cacheRead: rec.cacheRead || 0, cacheWrite: rec.cacheWrite || 0 } } });
  }

  // A change Glassbox's own watcher saw (a file, or a page snapshot): add it to the open run.
  addWatched(id, rec) {
    const o = this.open_.get(id);
    if (o) this.applyWatched(o.b, rec);
  }

  applyWatched(b, rec) {
    if (rec.kind === 'file') {
      // Credit the change to the command that was running (if the run wasn't open when it happened, find it now).
      let s = rec.step ? b.steps.find((x) => x.id === rec.step) : null;
      if (!s) for (let i = b.steps.length - 1; i >= 0; i--) { const x = b.steps[i]; if (x.sub === 'command' && x.t && x.t <= rec.t + 1000) { if (rec.t - (x.end || x.t) < 10 * 60 * 1000) s = x; break; } }
      if (s) rec = { ...rec, step: s.id };
      b.version(rec.path, { key: `disk:${rec.hash}:${rec.t}`, t: rec.t, step: rec.step || null, agent: s ? s.agent : null, op: 'changed', ref: { type: 'disk', file: rec.file } });
    } else if (rec.kind === 'page') {
      b.version(`page:${rec.url}`, { key: `page:${rec.file}`, t: rec.t, op: 'snapshot', kind: 'page-shot', name: rec.url.replace(/^https?:\/\//, '').replace(/\/$/, ''), ref: { type: 'disk', file: rec.file, mime: 'image/png' } });
      b.limit('page-shots', 'Page snapshots are taken by Glassbox from the running dev server after each change. They show the page as it looked a moment after the change, not the exact instant.');
    }
  }

  // ================= discovery =================
  scan() {
    const found = new Map();
    this.scanClaude(found);
    this.scanClaudeApp(found);
    this.scanCodex(found);
    this.runs = found;
    this.summarise();
    const l = this.list();
    if (this.watcher && this.watching) this.watcher.sync(l.filter((r) => r.live));
    const sig = l.map((r) => `${r.id}:${r.updatedAt}:${r.title || ''}:${r.live}`).join('|');
    if (sig !== this.listSig) { this.listSig = sig; this.emit('runs', l); }
    return l;
  }

  scanClaude(found) {
    const projects = path.join(this.claudeHome, 'projects');
    const live = this.claudeLive();
    for (const proj of safeReaddir(projects)) {
      if (!proj.isDirectory()) continue;
      const pdir = path.join(projects, proj.name);
      const ents = safeReaddir(pdir);
      const mains = new Set(ents.filter((e) => e.isFile() && e.name.endsWith('.jsonl')).map((e) => e.name.slice(0, -6)));
      // Helpers whose lead transcript Claude Code already cleaned up (it keeps 30 days by default).
      for (const ent of ents) {
        if (!ent.isDirectory() || mains.has(ent.name) || !/^[0-9a-f-]{36}$/.test(ent.name)) continue;
        const helpersDir = path.join(pdir, ent.name, 'subagents');
        const files = helperFilesIn(helpersDir).map((h) => safeStat(h.file)).filter(Boolean);
        if (!files.length) continue;
        found.set(ent.name, { id: ent.name, source: 'claude-code', main: null, helpersDir, orphan: true, size: files.reduce((n, s) => n + s.size, 0), mtimeMs: Math.max(...files.map((s) => s.mtimeMs)), live: false });
      }
      for (const ent of ents) {
        if (!ent.isFile() || !ent.name.endsWith('.jsonl')) continue;
        const main = path.join(pdir, ent.name);
        const st = safeStat(main);
        if (!st || !st.size) continue;
        const id = ent.name.slice(0, -6);
        const l = live.get(id);
        found.set(id, { id, source: 'claude-code', main, helpersDir: path.join(pdir, id, 'subagents'), size: st.size, mtimeMs: st.mtimeMs,
          live: l ? true : Date.now() - st.mtimeMs < 60 * 1000, liveState: l ? l.status : null });
      }
    }
  }

  // ~/.claude/sessions/<pid>.json: one per running Claude Code process, with busy/idle.
  claudeLive() {
    const m = new Map();
    for (const ent of safeReaddir(path.join(this.claudeHome, 'sessions'))) {
      if (!ent.isFile() || !ent.name.endsWith('.json')) continue;
      const o = readJson(path.join(this.claudeHome, 'sessions', ent.name));
      if (o && o.sessionId && pidAlive(o.pid)) m.set(o.sessionId, { status: o.status || null, name: o.name || null });
    }
    return m;
  }

  scanClaudeApp(found) {
    for (const root of this.appRoots) {
      // Code tab sessions: claude-code-sessions/<org>/<user>/local_<id>.json → an ordinary transcript.
      const walk = (d, depth, fn) => { for (const e of safeReaddir(d)) { const p = path.join(d, e.name); if (e.isDirectory() && depth < 4 && !/^local_/.test(e.name)) walk(p, depth + 1, fn); else if (e.isFile() && /^local_.+\.json$/.test(e.name)) fn(p); } };
      walk(path.join(root, 'claude-code-sessions'), 0, (manifest) => {
        const m = readJson(manifest);
        if (!m || !m.cliSessionId) return;
        const r = found.get(m.cliSessionId);
        if (!r) return;
        r.source = 'claude-app';
        r.app = { title: m.title || null, model: m.model || null, archived: !!m.isArchived, manifest };
      });
      // Cowork tasks: local-agent-mode-sessions/…/local_<id>.json with their own .claude/projects inside.
      walk(path.join(root, 'local-agent-mode-sessions'), 0, (manifest) => {
        const m = readJson(manifest);
        if (!m || m.isArchived) return;
        const dir = manifest.replace(/\.json$/, '');
        const cli = typeof m.cliSessionId === 'string' ? m.cliSessionId : null;
        let main = null, mainM = 0, helpersDir = null;
        for (const pd of safeReaddir(path.join(dir, '.claude', 'projects'))) {
          if (!pd.isDirectory()) continue;
          const pdir = path.join(dir, '.claude', 'projects', pd.name);
          for (const e of safeReaddir(pdir)) {
            const full = path.join(pdir, e.name);
            if (e.isFile() && e.name.endsWith('.jsonl') && (!cli || e.name === cli + '.jsonl')) {
              const st = safeStat(full);
              if (st && st.size && st.mtimeMs >= mainM) { main = full; mainM = st.mtimeMs; helpersDir = path.join(pdir, e.name.slice(0, -6), 'subagents'); }
            }
          }
        }
        if (!main) return;
        const st = safeStat(main);
        const id = typeof m.sessionId === 'string' ? m.sessionId : base(dir);
        found.set(id, { id, source: 'cowork', main, helpersDir, size: st.size, mtimeMs: st.mtimeMs, live: Date.now() - st.mtimeMs < 60 * 1000,
          app: { title: m.title || null, model: m.model || null, firstPrompt: m.initialMessage || null, folders: m.userSelectedFolders || [] } });
      });
    }
  }

  scanCodex(found) {
    const threads = this.db.threads();
    const byId = new Map(threads.map((t) => [t.id, t]));
    const rootOf = (t) => { let x = t, n = 0; while (x && x.parent && byId.has(x.parent) && n++ < 20) x = byId.get(x.parent); return x; };
    const helpers = new Map();
    const inDb = new Set();
    for (const t of threads) {
      inDb.add(t.id);
      if (t.parent) {
        const r = rootOf(t);
        if (r && r.id !== t.id) { if (!helpers.has(r.id)) helpers.set(r.id, []); helpers.get(r.id).push(t); continue; }
      }
      if (t.subagent && !t.parent) continue; // e.g. the approvals "guardian": not a run of its own
    }
    for (const t of threads) {
      if (t.parent || t.subagent) continue;
      const rollout = t.rollout_path ? String(t.rollout_path).replace(/^\\\\\?\\/, '') : null;
      const rst = rollout ? safeStat(rollout) : null;
      found.set(t.id, { id: t.id, source: 'codex', thread: t, helpers: (helpers.get(t.id) || []).sort((a, b) => (a.created_at_ms || 0) - (b.created_at_ms || 0)),
        rollout: rst ? rollout : null, mtimeMs: Math.max(t.updated_at_ms || 0, rst ? rst.mtimeMs : 0), size: rst ? rst.size : 0, live: null });
    }
    // Rollout files of threads the database doesn't know (older Codex versions). Their first
    // line says whether they are a helper and whose; helpers join their lead's run.
    const orphans = [];
    const walk = (d, depth) => {
      for (const e of safeReaddir(d)) {
        const full = path.join(d, e.name);
        if (e.isDirectory() && depth < 4) walk(full, depth + 1);
        else if (e.isFile() && /^rollout-.*\.jsonl$/.test(e.name)) {
          const m = e.name.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i);
          const id = m ? m[1] : e.name.slice(0, -6);
          if (inDb.has(id) || found.has(id)) continue;
          const st = safeStat(full);
          if (!st || !st.size) continue;
          const row = this.rolloutRow(id, full, st);
          const live = Date.now() - st.mtimeMs < 60 * 1000;
          if (row.parent) { orphans.push({ row, st, live }); continue; }
          found.set(id, { id, source: 'codex', pseudo: row, rollout: full, helpers: [], size: st.size, mtimeMs: st.mtimeMs, live });
        }
      }
    };
    walk(path.join(this.codexHome, 'sessions'), 0);
    walk(path.join(this.codexHome, 'archived_sessions'), 0);
    for (const { row, st, live } of orphans) {
      let lead = found.get(row.parent), n = 0;
      while (lead && lead.pseudo && lead.pseudo.parent && found.get(lead.pseudo.parent) && n++ < 20) lead = found.get(lead.pseudo.parent);
      if (lead && !lead.thread) {
        lead.helpers.push(row);
        lead.mtimeMs = Math.max(lead.mtimeMs, st.mtimeMs);
        lead.live = lead.live || live;
      } else found.set(row.id, { id: row.id, source: 'codex', pseudo: row, rollout: row.rollout_path, helpers: [], size: st.size, mtimeMs: st.mtimeMs, live });
    }
  }

  // A thread row (like the state database's) from a rollout file's first line.
  rolloutRow(id, file, st) {
    let p = {};
    const first = readSlice(file, 0, Math.min(st.size, 256 * 1024)).lines[0];
    try { p = JSON.parse(first.text).payload || {}; } catch { /* not a session_meta line */ }
    const spawn = p.source && typeof p.source === 'object' && p.source.subagent && p.source.subagent.thread_spawn;
    return { id, rollout_path: file, cwd: p.cwd || null, cli_version: p.cli_version || null, created_at_ms: Date.parse(p.timestamp) || st.mtimeMs,
      parent: spawn ? spawn.parent_thread_id || null : null, agent_nickname: spawn ? spawn.agent_nickname || null : null, agent_path: spawn ? spawn.agent_path || null : null, agent_role: spawn ? spawn.agent_role || null : null };
  }

  // ================= list summaries (cached) =================
  cacheDb() {
    if (this.cache !== undefined) return this.cache;
    this.cache = null;
    const S = this.cacheFile && loadSqlite();
    if (!S) return null;
    try {
      this.cache = new S.DatabaseSync(this.cacheFile);
      this.cache.exec('create table if not exists runs (id text primary key, sig text not null, json text not null)');
    } catch { this.cache = null; }
    return this.cache;
  }

  // Bump SUMMARY_VERSION whenever summaryOf changes, so cached summaries are rebuilt.
  sigOf(r) { return `${SUMMARY_VERSION}|${r.source}|${r.size || 0}|${Math.round(r.mtimeMs || 0)}|${r.app ? r.app.title : ''}|${r.helpers ? r.helpers.length : 0}`; }

  summarise() {
    const c = this.cacheDb();
    const get = c ? c.prepare('select sig, json from runs where id = ?') : null;
    const put = c ? c.prepare('insert or replace into runs (id, sig, json) values (?, ?, ?)') : null;
    const fresh = [];
    for (const r of this.runs.values()) {
      const sig = this.sigOf(r);
      if (r.summary && r.sig === sig) continue;
      const row = get ? get.get(r.id) : null;
      if (row && row.sig === sig) { r.summary = JSON.parse(row.json); r.sig = sig; continue; }
      try { r.summary = this.summaryOf(r); } catch (e) { r.summary = { error: e.message }; }
      r.sig = sig;
      fresh.push(r);
    }
    if (put && fresh.length) {
      try { c.exec('begin'); for (const r of fresh) put.run(r.id, r.sig, JSON.stringify(r.summary)); c.exec('commit'); } catch { try { c.exec('rollback'); } catch { /* ignore */ } }
    }
  }

  summaryOf(r) {
    if (r.source === 'codex' && r.thread) {
      const t = r.thread;
      const title = t.name || t.title || null;
      return { title: title ? oneLine(title, 120) : null, firstPrompt: oneLine(t.first_user_message || t.preview || '', 300) || null, cwd: plainPath(t.cwd) || null,
        model: t.model || null, startedAt: t.created_at_ms || null, helpers: r.helpers.length, version: t.cli_version || null, branch: t.git_branch || null };
    }
    if (r.orphan) {
      const files = helperFilesIn(r.helpersDir).map((h) => h.file);
      const b = new RunBuilder({ id: r.id, source: r.source });
      const rd = new ClaudeReader(b, { sessionId: r.id });
      const f = files.map((x) => [x, safeStat(x)]).sort((a, c) => a[1].mtimeMs - c[1].mtimeMs)[0][0];
      const key = base(f).slice(0, -6);
      for (const l of readSlice(f, 0, Math.min(safeStat(f).size, 128 * 1024)).lines.slice(0, 40)) { try { rd.line(JSON.parse(l.text), null, key); } catch { /* skip */ } }
      const task = (b.agents.get(key) || {}).task;
      return { title: null, firstPrompt: task ? `Helper's job: ${oneLine(task, 280)}` : null, cwd: b.run.cwd, model: b.run.models[0] || null, startedAt: b.run.startedAt, helpers: files.length, orphan: true };
    }
    // Claude (and rollout-only Codex): read the start of the file for the folder and first
    // request, and its end for the latest title, without parsing the whole session.
    const file = r.main || r.rollout;
    const size = r.size || 0;
    const head = readSlice(file, 0, Math.min(size, 256 * 1024)).lines;
    const tail = size > 256 * 1024 ? readSlice(file, Math.max(0, size - 128 * 1024), size).lines.slice(1) : [];
    const b = new RunBuilder({ id: r.id, source: r.source });
    if (r.source === 'codex') {
      const rd = new CodexReader(b); const state = {};
      for (const l of head) { let o; try { o = JSON.parse(l.text); } catch { continue; } rd.rolloutLine(o, null, state); if (b.run.firstPrompt && b.run.cwd) break; }
    } else {
      const rd = new ClaudeReader(b, { sessionId: r.id });
      for (const l of head) { let o; try { o = JSON.parse(l.text); } catch { continue; } rd.line(o, null, null); if (b.run.firstPrompt && b.run.cwd && b.run.models.length) break; }
      for (const l of tail) { let o; try { o = JSON.parse(l.text); } catch { continue; } if (o.type === 'custom-title' || o.type === 'ai-title') rd.line(o, null, null); }
    }
    const helpers = r.helpersDir ? helperFilesIn(r.helpersDir).length : (r.helpers || []).length;
    return { title: b.run.title || b.run.aiTitle || null, firstPrompt: b.run.firstPrompt, cwd: b.run.cwd, model: b.run.models[0] || null, startedAt: b.run.startedAt, helpers, branch: b.run.branch };
  }

  isLive(r) {
    if (r.source !== 'codex') return !!r.live;
    if (r.live != null) return r.live;
    // Codex: a turn still in progress, and recent activity.
    if (!r.thread || Date.now() - (r.mtimeMs || 0) > LIVE_WINDOW_MS) return false;
    const turns = this.db.turns(r.id);
    return turns.length ? turns[turns.length - 1].status === 'inProgress' : false;
  }

  list({ source = null, q = null, project = null } = {}) {
    const out = [];
    for (const r of this.runs.values()) {
      const s = r.summary || {};
      if (r.app && r.app.archived) continue;
      const item = {
        id: r.id, source: r.source, title: (r.app && r.app.title) || s.title || null, firstPrompt: (r.app && r.app.firstPrompt) || s.firstPrompt || null,
        cwd: s.cwd || (r.app && r.app.folders && r.app.folders[0]) || null, model: s.model || (r.app && r.app.model) || null,
        startedAt: s.startedAt || null, updatedAt: Math.round(r.mtimeMs || 0), helpers: s.helpers || 0, live: this.isLive(r), liveState: r.liveState || null, branch: s.branch || null,
      };
      item.project = item.cwd ? base(item.cwd) : null;
      if (source && item.source !== source) continue;
      if (project && item.project !== project) continue;
      if (q) { const hay = `${item.title || ''} ${item.firstPrompt || ''} ${item.cwd || ''}`.toLowerCase(); if (!hay.includes(String(q).toLowerCase())) continue; }
      out.push(item);
    }
    return out.sort((a, b) => (b.live ? 1 : 0) - (a.live ? 1 : 0) || b.updatedAt - a.updatedAt);
  }

  // ================= opening a run =================
  open(id) {
    let o = this.open_.get(id);
    if (o) { o.usedAt = Date.now(); return o.b; }
    let r = this.runs.get(id);
    if (!r) { this.scan(); r = this.runs.get(id); }
    if (!r) return null;
    const b = new RunBuilder({ id, source: r.source, app: r.source === 'claude-app' || r.source === 'cowork' ? r.source : null });
    o = { r, b, tails: [], usedAt: Date.now() };
    if (r.source === 'codex') this.loadCodex(o); else this.loadClaude(o);
    if (r.app && r.app.title && !b.run.title) b.set('title', r.app.title);
    if (this.watcher) for (const rec of this.watcher.records(id)) this.applyWatched(b, rec);
    if (this.otel) for (const rec of this.otel.records(id)) this.applyOtel(b, rec);
    b.set('live', this.isLive(r));
    o.reader.finish({ live: b.run.live });
    b.settle(b.run.live);
    b.takeDelta(); // the snapshot is the starting point; deltas are what comes after
    this.open_.set(id, o);
    this.evict();
    return b;
  }

  evict() {
    if (this.open_.size <= OPEN_LIMIT) return;
    const idle = [...this.open_.entries()].filter(([, o]) => !o.b.run.live).sort((a, b) => a[1].usedAt - b[1].usedAt);
    for (const [id] of idle.slice(0, this.open_.size - OPEN_LIMIT)) this.open_.delete(id);
  }

  close(id) { this.open_.delete(id); }

  // ---- Claude ----
  loadClaude(o) {
    const { r, b } = o;
    o.reader = new ClaudeReader(b, { sessionId: r.id });
    if (r.main) this.addFileTail(o, r.main, null, true);
    else b.limit('lead-cleaned', 'Claude Code already cleaned up the lead agent\'s record of this session (it keeps 30 days by default). Only its helpers\' records are left.');
    this.helperFiles(o);
  }

  helperFiles(o) {
    const { r } = o;
    if (!r.helpersDir) return;
    for (const h of helperFilesIn(r.helpersDir)) {
      if (o.tails.some((t) => t.file === h.file)) continue;
      o.reader.helperMeta(h.key, { ...(readJson(h.file.replace(/\.jsonl$/, '.meta.json')) || {}), workflow: h.group });
      this.addFileTail(o, h.file, h.key, true);
    }
  }

  addFileTail(o, file, agentKey, initial, state = {}) {
    const st = safeStat(file);
    if (!st) return;
    const s = o.b.addSource({ kind: 'file', path: file, agent: agentKey || null });
    const t = { kind: 'file', file, agentKey, s, offset: 0, state };
    if (initial && st.size > MAX_LOAD_BYTES) {
      t.offset = st.size - MAX_LOAD_BYTES;
      o.b.limit('too-big', `This session is very large, so only its last ${Math.round(MAX_LOAD_BYTES / 1048576)} MB were opened.`);
    }
    o.tails.push(t);
    this.readFileTail(o, t, true);
  }

  readFileTail(o, t, initial) {
    const st = safeStat(t.file);
    if (!st) return false;
    if (st.size < t.offset) { t.offset = 0; } // rewritten: start again
    if (st.size === t.offset) return false;
    const skipFirst = initial && t.offset > 0;
    const { lines, consumed } = readSlice(t.file, t.offset, st.size);
    t.offset += consumed;
    let first = true;
    for (const l of lines) {
      if (skipFirst && first) { first = false; continue; }
      first = false;
      let obj;
      try { obj = JSON.parse(l.text); } catch { continue; }
      const src = { s: t.s, off: l.off, len: l.len };
      if (o.r.source === 'codex') o.reader.rolloutLine(obj, src, t.state);
      else o.reader.line(obj, src, t.agentKey);
    }
    return lines.length > 0;
  }

  // ---- Codex ----
  loadCodex(o) {
    const { r, b } = o;
    const rd = o.reader = new CodexReader(b);
    const root = r.thread || r.pseudo;
    const threads = root ? [root, ...(r.helpers || [])] : [];
    if (r.thread) {
      b.set('cwd', plainPath(r.thread.cwd) || null);
      if (r.thread.git_branch) b.set('branch', r.thread.git_branch);
      if (r.thread.name || r.thread.title) b.set('aiTitle', oneLine(r.thread.name || r.thread.title, 120));
      if (r.thread.cli_version) b.addVersionSeen(r.thread.cli_version);
    }
    // Agents first, so items that mention a helper can link to it.
    threads.forEach((t, i) => rd.thread(t, { root: i === 0, parentAgent: t.parent && t.parent !== r.id ? t.parent : null }));
    for (let i = 0; i < threads.length; i++) {
      const t = threads[i];
      const agent = rd.agentFor(t.id);
      const rollout = t.rollout_path ? plainPath(t.rollout_path) : null;
      const hasRollout = !!(rollout && safeStat(rollout));
      if (this.db.hasItems(t.id)) {
        const s = b.addSource({ kind: 'codex-db', path: this.db.files && this.db.files.history, thread: t.id });
        const tail = { kind: 'db', thread: t.id, agent, s, since: -1, sinceUpd: -1 };
        for (const tr of this.db.turns(t.id)) rd.turnRow(tr, agent);
        o.tails.push(tail);
        this.readDbTail(o, tail);
        // The database has no per-call token records; the rollout does, while it still exists.
        if (hasRollout) this.addFileTail(o, rollout, agent, true, { agent, thread: t.id, callsOnly: true, mode: 'paginated' });
        else b.limit('codex-calls', 'Codex\'s history database doesn\'t record each model call, so per-call tokens are missing for older Codex runs.');
      } else {
        if (hasRollout) this.addFileTail(o, rollout, agent, true, { agent, thread: t.id });
        else b.limit('codex-missing', 'Codex no longer has the full history of some of this run\'s threads on disk.');
      }
    }
  }

  readDbTail(o, t) {
    const rows = this.db.items(t.thread, t.since, t.sinceUpd);
    for (const row of rows) {
      t.since = Math.max(t.since, row.ord);
      t.sinceUpd = Math.max(t.sinceUpd, row.upd || 0);
      o.reader.item(row.item, { agent: t.agent, turn: row.turn, t: row.started || row.created, end: row.completed || null, src: { s: t.s, item: row.id }, thread: t.thread });
    }
    return rows.length > 0;
  }

  // ================= live =================
  tailAll() {
    for (const [id, o] of this.open_) {
      let any = false;
      if (o.r.source !== 'codex') this.helperFiles(o);
      for (const t of o.tails) any = (t.kind === 'db' ? this.readDbTail(o, t) : this.readFileTail(o, t, false)) || any;
      if (o.r.source === 'codex' && any) for (const t of o.tails) if (t.kind === 'db') for (const tr of this.db.turns(t.thread)) o.reader.turnRow(tr, t.agent);
      const d = o.b.takeDelta();
      if (d) this.emit('delta', id, d);
    }
  }

  // ================= raw records =================
  raw(id, stepId) {
    const o = this.open_.get(id);
    if (!o) return null;
    const s = o.b.steps.find((x) => x.id === stepId);
    if (!s) return null;
    return s.src.map((ref) => {
      const src = o.b.sources[ref.s];
      if (!src) return null;
      if (src.kind === 'file') {
        const { lines } = readSlice(src.path, ref.off, ref.off + ref.len + 1);
        const text = lines.length ? lines[0].text : '';
        try { return { source: src.path, record: JSON.parse(text) }; } catch { return { source: src.path, text }; }
      }
      if (src.kind === 'codex-db') {
        const j = this.db.rawItem(src.thread, ref.item);
        try { return { source: `${src.path} (thread ${src.thread})`, record: JSON.parse(j) }; } catch { return { source: src.path, text: j }; }
      }
      return null;
    }).filter(Boolean);
  }
}

module.exports = { Core, readSlice };
