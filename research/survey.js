'use strict';
// Phase 0 format survey. Read-only: scans every Claude Code, Claude app and Codex record on this PC
// and writes research/FORMAT_REPORT.md (+ research/survey.json with the raw tallies).
// Nothing here writes outside research/. Examples in the report are scrubbed: free text, paths,
// ids and anything secret-looking are replaced by placeholders, so only the *shapes* remain.
//
//   node research/survey.js
//
// Needs Node 22.5+ (node:sqlite) for the Codex databases.

const fs = require('fs');
const path = require('path');
const os = require('os');

const HOME = os.homedir();
const CLAUDE = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude');
const CODEX = process.env.CODEX_HOME || path.join(HOME, '.codex');
const LOCAL = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
const ROAMING = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming');
const OUT = __dirname;
const t0 = Date.now();

// ---------- helpers ----------
const SECRET = /(sk-[A-Za-z0-9_-]{16,}|sk-ant-[A-Za-z0-9_-]+|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|xox[abpr]-[A-Za-z0-9-]+|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{30,})/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKENISH = /^[\w.\-:@+/]{0,64}$/;

function scrub(v, depth = 0) {
  if (v == null || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    if (SECRET.test(v)) return '<secret>';
    if (UUID.test(v)) return '<uuid>';
    if (/^(toolu_|call_|msg_|req_|fc_|rs_|ws_|ig_)[\w-]+$/.test(v)) return `<${v.split('_')[0]}_id>`;
    if (/^[0-9a-f]{12,}$/i.test(v) || /^[A-Za-z0-9+/=]{48,}$/.test(v)) return `<blob ${v.length}>`;
    if (/[A-Za-z]:[\\/]|^\/|\\\\/.test(v)) return '<path>';
    if (/@/.test(v) && /\.\w{2,}/.test(v)) return '<email>';
    if (v.length <= 64 && TOKENISH.test(v) && !/\//.test(v)) return v;
    return `<text ${v.length}>`;
  }
  if (Array.isArray(v)) {
    if (depth > 4) return [`<array ${v.length}>`];
    const head = v.slice(0, 2).map((x) => scrub(x, depth + 1));
    if (v.length > 2) head.push(`…+${v.length - 2}`);
    return head;
  }
  if (typeof v === 'object') {
    if (depth > 4) return `{${Object.keys(v).length} keys}`;
    const o = {};
    for (const [k, x] of Object.entries(v)) o[/^[A-Za-z]:|[\\/]/.test(k) ? '<path-key>' : k] = scrub(x, depth + 1);
    return o;
  }
  return `<${typeof v}>`;
}

function walk(dir, fn, depth = 0, maxDepth = 12) {
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth < maxDepth) walk(p, fn, depth + 1, maxDepth); } else fn(p, e.name);
  }
}

function statSafe(p) { try { return fs.statSync(p); } catch { return null; } }
function readLines(p) {
  let s;
  try { s = fs.readFileSync(p, 'utf8'); } catch { return []; }
  return s.split('\n');
}
function sig(o) {
  if (o == null) return String(o);
  if (typeof o !== 'object') return typeof o;
  if (Array.isArray(o)) return 'array';
  return Object.keys(o).sort().join(',');
}
function typeOf(v) { return v == null ? 'null' : Array.isArray(v) ? 'array' : typeof v; }
function cmpVer(a, b) {
  const pa = String(a).split(/[.-]/), pb = String(b).split(/[.-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '', y = pb[i] ?? '';
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny && +x !== +y) return +x - +y;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}
function normTool(name) {
  if (!name) return '(none)';
  return String(name).replace(/^mcp__[0-9a-f-]{36}__/, 'mcp__<connector>__');
}

// A "shape" tally: count, first/last version and time seen, key frequencies, one scrubbed example.
function bump(map, key, ver, ts, obj, keysOf = obj) {
  let r = map.get(key);
  if (!r) { r = { count: 0, firstVer: null, lastVer: null, firstTs: null, lastTs: null, keys: {}, example: null }; map.set(key, r); }
  r.count++;
  if (ver) {
    if (!r.firstVer || cmpVer(ver, r.firstVer) < 0) r.firstVer = ver;
    if (!r.lastVer || cmpVer(ver, r.lastVer) > 0) r.lastVer = ver;
  }
  if (ts) {
    if (!r.firstTs || ts < r.firstTs) r.firstTs = ts;
    if (!r.lastTs || ts > r.lastTs) r.lastTs = ts;
  }
  if (keysOf && typeof keysOf === 'object' && !Array.isArray(keysOf)) for (const k of Object.keys(keysOf)) r.keys[k] = (r.keys[k] || 0) + 1;
  if (!r.example && obj !== undefined) r.example = scrub(obj);
  return r;
}
function inc(o, k, n = 1) { o[k] = (o[k] || 0) + n; }
function isoDay(ts) { return ts ? String(ts).slice(0, 10) : '?'; }

// ======================================================================
// 1. Claude Code transcripts
// ======================================================================
const C = {
  files: { main: 0, subagent: 0, bytes: 0, other: {} },
  sessions: new Set(), projects: new Set(),
  entries: new Map(),          // type[:subtype]
  blocks: new Map(),           // role:blockType
  tools: {},                   // tool name -> calls
  toolResults: new Map(),      // tool -> keyset signature
  toolResultFields: {},        // tool -> field -> {types}
  attachments: new Map(),      // attachment.type
  systemSubtypes: {},
  images: { userAttached: 0, inToolResult: 0, mediaTypes: {}, toolResultFileExts: {} },
  versions: {}, unknownTop: {}, parseErrors: 0, lines: 0,
  snapshots: { entries: 0, updates: 0, tracked: 0, backupNamed: 0, backupFound: 0, backupMissing: 0, nullBackups: 0 },
  sidechainEntries: 0, agentIds: new Set(), subagentMeta: new Map(),
  minTs: null, maxTs: null,
};
const KNOWN_CLAUDE_TOP = new Set(['type', 'subtype', 'uuid', 'parentUuid', 'logicalParentUuid', 'isSidechain', 'agentId', 'sessionId', 'cwd', 'gitBranch',
  'version', 'timestamp', 'requestId', 'isMeta', 'isCompactSummary', 'message', 'toolUseResult', 'userType', 'content', 'level', 'summary', 'leafUuid',
  'customTitle', 'aiTitle', 'snapshot', 'messageId', 'isSnapshotUpdate', 'attachment', 'compactMetadata', 'error', 'isApiErrorMessage', 'toolUseID',
  'slug', 'entrypoint']);

const projectsDir = path.join(CLAUDE, 'projects');
walk(projectsDir, (p, name) => {
  const st = statSafe(p);
  const rel = path.relative(projectsDir, p);
  if (!name.endsWith('.jsonl')) {
    const ext = path.extname(name).toLowerCase() || '(none)';
    const where = /[\\/]tool-results[\\/]/.test(p) ? 'tool-results' : /[\\/]subagents[\\/]/.test(p) ? 'subagents' : 'other';
    inc(C.files.other, `${where} ${ext}`);
    if (where === 'tool-results') inc(C.images.toolResultFileExts, ext);
    if (where === 'subagents' && name.endsWith('.json')) {
      try { const m = JSON.parse(fs.readFileSync(p, 'utf8')); bump(C.subagentMeta, sig(m), null, null, m); } catch {}
    }
    return;
  }
  const isSub = /[\\/]subagents[\\/]/.test(p);
  C.files[isSub ? 'subagent' : 'main']++;
  C.files.bytes += st ? st.size : 0;
  C.projects.add(rel.split(/[\\/]/)[0]);
  const toolNames = new Map(); // tool_use id -> name (for this file)
  let sessionId = null;
  for (const line of readLines(p)) {
    if (!line.trim()) continue;
    C.lines++;
    let o;
    try { o = JSON.parse(line); } catch { C.parseErrors++; continue; }
    const ver = o.version || null;
    const ts = o.timestamp || null;
    if (ts) { if (!C.minTs || ts < C.minTs) C.minTs = ts; if (!C.maxTs || ts > C.maxTs) C.maxTs = ts; }
    if (ver) inc(C.versions, ver);
    if (o.sessionId) { sessionId = o.sessionId; C.sessions.add(o.sessionId); }
    if (o.isSidechain) C.sidechainEntries++;
    if (o.agentId) C.agentIds.add(o.agentId);
    for (const k of Object.keys(o)) if (!KNOWN_CLAUDE_TOP.has(k)) inc(C.unknownTop, `${o.type}.${k}`);
    const key = o.subtype ? `${o.type}:${o.subtype}` : String(o.type);
    bump(C.entries, key, ver, ts, o);
    if (o.type === 'system' && o.subtype) inc(C.systemSubtypes, o.subtype);
    if (o.type === 'attachment' && o.attachment) bump(C.attachments, String(o.attachment.type), ver, ts, o.attachment);

    if (o.type === 'file-history-snapshot' && o.snapshot) {
      C.snapshots.entries++;
      if (o.isSnapshotUpdate) C.snapshots.updates++;
      const sid = sessionId;
      for (const b of Object.values(o.snapshot.trackedFileBackups || {})) {
        C.snapshots.tracked++;
        if (b && b.backupFileName) {
          C.snapshots.backupNamed++;
          const fp = sid ? path.join(CLAUDE, 'file-history', sid, b.backupFileName) : null;
          if (fp && fs.existsSync(fp)) C.snapshots.backupFound++; else C.snapshots.backupMissing++;
        } else C.snapshots.nullBackups++;
      }
    }

    const msg = o.message;
    if (msg && Array.isArray(msg.content)) {
      for (const b of msg.content) {
        if (!b || typeof b !== 'object') continue;
        bump(C.blocks, `${msg.role || o.type}:${b.type}`, ver, ts, b);
        if (b.type === 'tool_use') { toolNames.set(b.id, b.name); inc(C.tools, normTool(b.name)); }
        if (b.type === 'image') { C.images.userAttached++; inc(C.images.mediaTypes, b.source && b.source.media_type || '?'); }
        if (b.type === 'tool_result' && Array.isArray(b.content)) {
          for (const c of b.content) {
            if (c && c.type === 'image') { C.images.inToolResult++; inc(C.images.mediaTypes, c.source && c.source.media_type || '?'); }
            if (c && c.type) bump(C.blocks, `tool_result>${c.type}`, ver, ts, c);
          }
        }
      }
    } else if (msg && typeof msg.content === 'string') {
      bump(C.blocks, `${msg.role || o.type}:(string)`, ver, ts, undefined, null);
    }

    if (o.toolUseResult !== undefined && msg && Array.isArray(msg.content)) {
      const tr = msg.content.find((b) => b && b.type === 'tool_result');
      const tool = normTool(tr ? toolNames.get(tr.tool_use_id) : null);
      const tur = o.toolUseResult;
      let m = C.toolResults.get(tool);
      if (!m) { m = new Map(); C.toolResults.set(tool, m); }
      bump(m, `${typeOf(tur)}:${sig(tur)}`, ver, ts, tur, null);
      if (tur && typeof tur === 'object' && !Array.isArray(tur)) {
        const f = C.toolResultFields[tool] || (C.toolResultFields[tool] = {});
        for (const [k, v] of Object.entries(tur)) { const r = f[k] || (f[k] = {}); inc(r, typeOf(v)); }
      }
    }
  }
});

// ---------- 1b. other Claude folders ----------
const CO = { fileHistory: { sessions: 0, files: 0, bytes: 0, namePatterns: {}, versionsPerFile: [] }, dirs: {} };
{
  const fh = path.join(CLAUDE, 'file-history');
  for (const d of (() => { try { return fs.readdirSync(fh, { withFileTypes: true }); } catch { return []; } })()) {
    if (!d.isDirectory()) continue;
    CO.fileHistory.sessions++;
    const byHash = {};
    walk(path.join(fh, d.name), (p, name) => {
      CO.fileHistory.files++;
      CO.fileHistory.bytes += statSafe(p)?.size || 0;
      const pat = name.replace(/^[0-9a-f]{16}/, '<hash16>').replace(/@v\d+$/, '@v<n>').replace(/^[0-9a-f]{8,}/, '<hex>');
      inc(CO.fileHistory.namePatterns, pat);
      const m = name.match(/^([0-9a-f]+)@v(\d+)$/);
      if (m) byHash[m[1]] = Math.max(byHash[m[1]] || 0, +m[2]);
    });
    CO.fileHistory.versionsPerFile.push(...Object.values(byHash));
  }
  for (const sub of ['plans', 'tasks', 'todos', 'sessions', 'session-env', 'shell-snapshots', 'uploads', 'backups', 'telemetry', 'debug', 'statsig', 'skills', 'plugins', 'downloads', 'cache']) {
    const dir = path.join(CLAUDE, sub);
    if (!fs.existsSync(dir)) { CO.dirs[sub] = null; continue; }
    const r = { files: 0, bytes: 0, exts: {}, newest: null, shapes: new Map() };
    walk(dir, (p, name) => {
      r.files++;
      const s = statSafe(p); r.bytes += s?.size || 0;
      if (s && (!r.newest || s.mtimeMs > r.newest)) r.newest = s.mtimeMs;
      inc(r.exts, path.extname(name).toLowerCase() || '(none)');
      if (['sessions', 'tasks', 'todos'].includes(sub) && name.endsWith('.json') && r.shapes.size < 6) {
        try { const o = JSON.parse(fs.readFileSync(p, 'utf8')); bump(r.shapes, sig(o), null, null, o); } catch {}
      }
    }, 0, 4);
    CO.dirs[sub] = r;
  }
  CO.historyJsonl = fs.existsSync(path.join(CLAUDE, 'history.jsonl'));
  CO.statsCache = fs.existsSync(path.join(CLAUDE, 'stats-cache.json'));
  // Hooks / OTel currently configured (names only, never values)
  try {
    const s = JSON.parse(fs.readFileSync(path.join(CLAUDE, 'settings.json'), 'utf8'));
    CO.settings = {
      topKeys: Object.keys(s),
      hookEvents: s.hooks ? Object.fromEntries(Object.entries(s.hooks).map(([ev, arr]) => [ev, (arr || []).flatMap((m) => (m.hooks || []).map((h) => `${h.type}${h.url ? ' → ' + String(h.url).replace(/^(https?:\/\/[^/]+).*/, '$1') : ''}`))])) : {},
      envKeys: s.env ? Object.keys(s.env) : [],
      cleanupPeriodDays: s.cleanupPeriodDays ?? '(default 30)',
    };
  } catch (e) { CO.settings = { error: e.message }; }
}

// ======================================================================
// 2. Claude desktop app (Code tab sessions + Cowork tasks)
// ======================================================================
const A = { roots: [], codeSessions: new Map(), codeSessionCount: 0, cliLinked: 0, cliMissing: 0, cowork: new Map(), coworkCount: 0, coworkTranscripts: 0, other: {} };
{
  const roots = [];
  for (const base of [path.join(LOCAL, 'Claude-Data'), path.join(ROAMING, 'Claude')]) {
    if (!fs.existsSync(base)) continue;
    if (fs.existsSync(path.join(base, 'local-agent-mode-sessions')) || fs.existsSync(path.join(base, 'claude-code-sessions'))) roots.push(base);
    for (const d of fs.readdirSync(base, { withFileTypes: true })) if (d.isDirectory() && /^claude_/.test(d.name)) roots.push(path.join(base, d.name));
  }
  const pk = path.join(LOCAL, 'Packages');
  if (fs.existsSync(pk)) for (const d of fs.readdirSync(pk)) if (/^Claude_/.test(d)) { const r = path.join(pk, d, 'LocalCache', 'Roaming', 'Claude'); if (fs.existsSync(r)) roots.push(r); }
  A.roots = roots.map((r) => r.replace(HOME, '%USERPROFILE%'));
  const transcriptIds = new Set();
  walk(projectsDir, (p, name) => { if (name.endsWith('.jsonl')) transcriptIds.add(name.slice(0, -6)); }, 0, 2);
  for (const root of roots) {
    walk(path.join(root, 'claude-code-sessions'), (p, name) => {
      if (!/^local_.*\.json$/.test(name)) { inc(A.other, `claude-code-sessions/${name.replace(/[0-9a-f-]{36}/g, '<uuid>')}`); return; }
      A.codeSessionCount++;
      try {
        const o = JSON.parse(fs.readFileSync(p, 'utf8'));
        bump(A.codeSessions, sig(o), null, null, o);
        const cli = o.cliSessionId || o.claudeSessionId || o.sessionId;
        if (cli) { if (transcriptIds.has(cli)) A.cliLinked++; else A.cliMissing++; }
      } catch {}
    }, 0, 4);
    walk(path.join(root, 'local-agent-mode-sessions'), (p, name) => {
      if (/^local_[^\\/]*\.json$/.test(name)) {
        A.coworkCount++;
        try { const o = JSON.parse(fs.readFileSync(p, 'utf8')); bump(A.cowork, sig(o), null, null, o); } catch {}
      } else if (name.endsWith('.jsonl') && /[\\/]\.claude[\\/]projects[\\/]/.test(p)) A.coworkTranscripts++;
      else inc(A.other, `local-agent-mode-sessions/${name.replace(/[0-9a-f-]{36}/g, '<uuid>')}`);
    }, 0, 10);
  }
}

// ======================================================================
// 3. Codex rollouts (JSONL)
// ======================================================================
const X = {
  files: 0, bytes: 0, modes: {}, versions: {}, originators: {}, sources: {},
  lines: new Map(), payloads: new Map(), events: new Map(), turnItems: new Map(), responseItems: new Map(),
  toolNames: {}, webActions: {}, unknownTop: {}, parseErrors: 0, minTs: null, maxTs: null, imageGen: { calls: 0, withResult: 0 },
};
{
  const dirs = [path.join(CODEX, 'sessions'), path.join(CODEX, 'archived_sessions')];
  for (const dir of dirs) walk(dir, (p, name) => {
    if (!name.endsWith('.jsonl')) return;
    X.files++;
    X.bytes += statSafe(p)?.size || 0;
    let ver = null, mode = '(none)';
    for (const line of readLines(p)) {
      if (!line.trim()) continue;
      let o;
      try { o = JSON.parse(line); } catch { X.parseErrors++; continue; }
      const pl = o.payload || {};
      const ts = o.timestamp || null;
      if (ts) { if (!X.minTs || ts < X.minTs) X.minTs = ts; if (!X.maxTs || ts > X.maxTs) X.maxTs = ts; }
      if (o.type === 'session_meta') {
        ver = pl.cli_version || ver; mode = pl.history_mode || '(not set → legacy)';
        inc(X.versions, ver || '?'); inc(X.originators, pl.originator || '?'); inc(X.sources, typeof pl.source === 'string' ? pl.source : sig(pl.source));
      }
      for (const k of Object.keys(o)) if (!['timestamp', 'type', 'payload'].includes(k)) inc(X.unknownTop, k);
      bump(X.lines, String(o.type), ver, ts, undefined, null);
      const pkey = `${o.type}:${pl.type || ''}`;
      bump(X.payloads, pkey, ver, ts, o.type === 'session_meta' ? { ...pl, base_instructions: undefined } : pl);
      if (o.type === 'event_msg') bump(X.events, String(pl.type), ver, ts, pl);
      if (o.type === 'response_item') {
        bump(X.responseItems, String(pl.type), ver, ts, pl);
        if (pl.type === 'function_call' || pl.type === 'custom_tool_call') inc(X.toolNames, `${pl.type}:${pl.name}`);
        if (pl.type === 'web_search_call' && pl.action) inc(X.webActions, pl.action.type || '?');
        if (pl.type === 'image_generation_call') { X.imageGen.calls++; if (pl.result) X.imageGen.withResult++; }
      }
      if (o.type === 'event_msg' && pl.type === 'item_completed' && pl.item) bump(X.turnItems, String(pl.item.type), ver, ts, pl.item);
    }
    inc(X.modes, mode);
  });
}

// ======================================================================
// 4. Codex databases (state + paginated thread history)
// ======================================================================
const D = { ok: false };
try {
  const { DatabaseSync } = require('node:sqlite');
  const open = (f) => new DatabaseSync(path.join(CODEX, f), { readOnly: true });
  const pick = (re) => { try { return fs.readdirSync(CODEX).filter((f) => re.test(f)).sort().pop(); } catch { return null; } };
  const stateFile = pick(/^state_\d+\.sqlite$/), histFile = pick(/^thread_history_\d+\.sqlite$/);
  D.stateFile = stateFile; D.histFile = histFile;
  if (stateFile) {
    const db = open(stateFile);
    const cols = db.prepare("select name from pragma_table_info('threads')").all().map((r) => r.name);
    D.threadColumns = cols;
    const th = db.prepare('select id, rollout_path, source, created_at, archived, cli_version from threads').all();
    D.threads = th.length;
    D.threadsWithRollout = th.filter((t) => fs.existsSync(String(t.rollout_path).replace(/^\\\\\?\\/, ''))).length;
    D.threadSources = {};
    for (const t of th) {
      let s = t.source;
      try { const j = JSON.parse(s); s = j.subagent ? `subagent:${Object.keys(j.subagent)[0]}${j.subagent.other ? '=' + j.subagent.other : ''}` : sig(j); } catch {}
      inc(D.threadSources, s);
    }
    D.threadVersions = {};
    for (const t of th) inc(D.threadVersions, t.cli_version);
    const times = th.map((t) => t.created_at).sort((a, b) => a - b);
    D.threadRange = times.length ? [new Date(times[0] * 1000).toISOString(), new Date(times.at(-1) * 1000).toISOString()] : null;
    D.spawnEdges = db.prepare('select status, count(*) c from thread_spawn_edges group by status').all().map((r) => ({ ...r }));
    D.stateTables = db.prepare("select name from sqlite_master where type='table'").all().map((r) => r.name);
    db.close();
  }
  if (histFile) {
    const db = open(histFile);
    D.histTables = db.prepare("select name, sql from sqlite_master where type='table'").all().map((r) => ({ name: r.name, sql: String(r.sql).replace(/\s+/g, ' ') }));
    D.turns = db.prepare('select status, count(*) c from thread_turns group by status').all().map((r) => ({ ...r }));
    D.histThreads = db.prepare('select count(distinct thread_id) c from thread_items').get().c;
    D.realtime = db.prepare('select item_type, count(*) c from thread_realtime_items group by item_type').all().map((r) => ({ ...r }));
    // Every item: key sets per type, nested shapes for the interesting ones, one scrubbed example each.
    D.items = new Map(); D.itemFields = {}; D.itemSub = new Map(); D.timed = { started: 0, completed: 0, total: 0 };
    const it = db.prepare('select item_type, item_json, started_at_ms, completed_at_ms from thread_items').iterate();
    for (const r of it) {
      D.timed.total++; if (r.started_at_ms) D.timed.started++; if (r.completed_at_ms) D.timed.completed++;
      let j; try { j = JSON.parse(r.item_json); } catch { continue; }
      bump(D.items, r.item_type, null, null, j);
      const f = D.itemFields[r.item_type] || (D.itemFields[r.item_type] = {});
      for (const [k, v] of Object.entries(j)) { const x = f[k] || (f[k] = {}); inc(x, typeOf(v)); }
      if (r.item_type === 'webSearch' && j.action) bump(D.itemSub, `webSearch.action:${j.action.type}`, null, null, j.action);
      if (r.item_type === 'mcpToolCall') inc(D.itemSub.get('mcp') || (D.itemSub.set('mcp', {}), D.itemSub.get('mcp')), `${String(j.server).replace(/[0-9a-f-]{36}/, '<connector>')}`);
      if (r.item_type === 'fileChange' && Array.isArray(j.changes)) for (const c of j.changes) bump(D.itemSub, `fileChange.change:${c.kind && (c.kind.type || c.kind)}`, null, null, c);
      if (r.item_type === 'subAgentActivity') bump(D.itemSub, `subAgentActivity.kind:${j.kind && (j.kind.type || j.kind)}`, null, null, j);
      if (r.item_type === 'collabAgentToolCall') bump(D.itemSub, `collabAgentToolCall.tool:${j.tool}`, null, null, j);
    }
    db.close();
  }
  D.ok = true;
} catch (e) { D.error = e.message; }

// ======================================================================
// 5. Codex images, index, config (names only)
// ======================================================================
const XI = { generated: { sessions: 0, files: 0, bytes: 0, exts: {}, namePatterns: {} }, config: {}, hooksJson: null, sessionIndex: 0 };
{
  const gi = path.join(CODEX, 'generated_images');
  try { XI.generated.sessions = fs.readdirSync(gi, { withFileTypes: true }).filter((d) => d.isDirectory()).length; } catch {}
  walk(gi, (p, name) => {
    XI.generated.files++; XI.generated.bytes += statSafe(p)?.size || 0;
    inc(XI.generated.exts, path.extname(name).toLowerCase());
    inc(XI.generated.namePatterns, name.replace(/^ig_[0-9a-f]+/, 'ig_<id>').replace(/^call_[\w-]+/, 'call_<id>').replace(/[0-9a-f-]{36}/, '<uuid>'));
  });
  try { XI.sessionIndex = readLines(path.join(CODEX, 'session_index.jsonl')).filter((l) => l.trim()).length; } catch {}
  try {
    const toml = fs.readFileSync(path.join(CODEX, 'config.toml'), 'utf8');
    XI.config.tables = [...toml.matchAll(/^\s*\[([^\]]+)\]/gm)].map((m) => m[1].replace(/"[^"]*"|'[^']*'/g, '"…"')).filter((v, i, a) => a.indexOf(v) === i);
    XI.config.hasOtel = /^\s*\[otel/m.test(toml);
    XI.config.hasHooks = /^\s*\[hooks/m.test(toml) || /^\s*hooks\s*=/m.test(toml);
  } catch (e) { XI.config.error = e.message; }
  for (const f of ['hooks.json', 'hooks.toml']) if (fs.existsSync(path.join(CODEX, f))) XI.hooksJson = f;
  XI.pluginHooks = [];
  walk(path.join(CODEX, 'plugins'), (p, name) => { if (name === 'hooks.json') XI.pluginHooks.push(path.relative(CODEX, p)); }, 0, 6);
  XI.topLevel = (() => { try { return fs.readdirSync(CODEX, { withFileTypes: true }).filter((d) => !/^\.\.?codex-global-state\.json\.tmp/.test(d.name)).map((d) => d.name + (d.isDirectory() ? '/' : '')); } catch { return []; } })();
}

// ======================================================================
// 6. Write the report
// ======================================================================
const L = [];
const w = (s = '') => L.push(s);
const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;
const code = (o) => '```json\n' + JSON.stringify(o, null, 1).slice(0, 1600) + '\n```';
function table(rows, cols) {
  w('| ' + cols.join(' | ') + ' |');
  w('|' + cols.map(() => '---').join('|') + '|');
  for (const r of rows) w('| ' + r.map((c) => String(c ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ') + ' |');
  w();
}
function shapeTable(map, label, opts = {}) {
  const rows = [...map.entries()].sort((a, b) => b[1].count - a[1].count);
  table(rows.map(([k, r]) => [`\`${k}\``, r.count, r.firstVer || '', r.lastVer || '', isoDay(r.firstTs), isoDay(r.lastTs),
    opts.keys === false ? '' : Object.entries(r.keys).sort((a, b) => b[1] - a[1]).map(([k2, n]) => n === r.count ? k2 : `${k2}(${n})`).join(', ').slice(0, 400)]),
  [label, 'count', 'first version', 'last version', 'first seen', 'last seen', opts.keys === false ? '' : 'fields (count if not always present)']);
}
function examples(map, max = 40, title = '') {
  const rows = [...map.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, max);
  for (const [k, r] of rows) if (r.example !== null && r.example !== undefined) { w(`<details><summary>${title}<code>${k}</code> (${r.count})</summary>\n`); w(code(r.example)); w('\n</details>\n'); }
}
function dict(o, n = 60) { return Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `\`${k}\` ${v}`).join(' · ') || '(none)'; }

w('# Format report');
w();
w(`Generated by \`research/survey.js\` on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC, in ${((Date.now() - t0) / 1000).toFixed(1)} s. Read-only. Examples are scrubbed: text, paths, ids and anything secret-looking are replaced by placeholders such as \`<text 412>\` or \`<path>\`.`);
w();
w('## Summary');
w();
table([
  ['Claude Code transcripts', `${C.files.main} main + ${C.files.subagent} helper (subagent) files, ${mb(C.files.bytes)}`, `${isoDay(C.minTs)} → ${isoDay(C.maxTs)}`, `${C.sessions.size} sessions in ${C.projects.size} project folders, ${C.lines} lines`],
  ['Claude file-history', `${CO.fileHistory.files} snapshots in ${CO.fileHistory.sessions} session folders, ${mb(CO.fileHistory.bytes)}`, '', ''],
  ['Claude app (Code tab)', `${A.codeSessionCount} session records`, '', `${A.cliLinked} link to a transcript still on disk, ${A.cliMissing} don't`],
  ['Claude app (Cowork tasks)', `${A.coworkCount} task records, ${A.coworkTranscripts} transcripts`, '', ''],
  ['Codex threads (state DB)', `${D.threads ?? '?'} threads`, D.threadRange ? `${isoDay(D.threadRange[0])} → ${isoDay(D.threadRange[1])}` : '', `${D.threadsWithRollout ?? '?'} still have a rollout file`],
  ['Codex paginated history (DB)', `${D.histThreads ?? '?'} threads, ${D.timed ? D.timed.total : '?'} items`, '', ''],
  ['Codex rollout files', `${X.files} files, ${mb(X.bytes)}`, `${isoDay(X.minTs)} → ${isoDay(X.maxTs)}`, `history modes: ${dict(X.modes)}`],
  ['Codex generated images', `${XI.generated.files} files in ${XI.generated.sessions} session folders, ${mb(XI.generated.bytes)}`, '', ''],
], ['Source', 'Size', 'Dates', 'Notes']);

// --- Claude ---
w('## 1. Claude Code transcripts');
w();
w(`Versions seen: ${Object.keys(C.versions).sort(cmpVer).join(', ') || '(none)'}. Parse errors: ${C.parseErrors}. Sidechain entries: ${C.sidechainEntries}. Distinct \`agentId\`s: ${C.agentIds.size}.`);
w();
w('### 1.1 Entry types');
w();
shapeTable(C.entries, 'type[:subtype]');
w('### 1.2 Content blocks (`message.content[]`, and blocks inside `tool_result.content[]`)');
w();
shapeTable(C.blocks, 'role:block');
w('### 1.3 Tools called');
w();
w(dict(C.tools, 120));
w();
w('### 1.4 `toolUseResult` shapes per tool');
w();
w('Each row is one distinct set of keys seen for that tool. The field list below each tool shows every key with its JSON types.');
w();
for (const [tool, m] of [...C.toolResults.entries()].sort((a, b) => [...b[1].values()].reduce((s, r) => s + r.count, 0) - [...a[1].values()].reduce((s, r) => s + r.count, 0))) {
  w(`**${tool}**`);
  w();
  table([...m.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 12).map(([k, r]) => [`\`${k.slice(0, 300)}\``, r.count, r.firstVer, r.lastVer]), ['type:keys', 'count', 'first version', 'last version']);
  const f = C.toolResultFields[tool];
  if (f) { w('Fields: ' + Object.entries(f).map(([k, t]) => `\`${k}\`(${Object.keys(t).join('/')})`).join(', ')); w(); }
}
w('### 1.5 Attachments (`type: "attachment"` entries)');
w();
if (C.attachments.size) shapeTable(C.attachments, 'attachment.type'); else w('None seen.\n');
w('### 1.6 Fields not in the harness map');
w();
w('Top-level keys outside the known list (`type.key` count). These are kept raw by the new store.');
w();
w(dict(C.unknownTop, 80));
w();
w('### 1.7 File-history: naming and mapping to transcript messages');
w();
w(`- ${CO.fileHistory.files} snapshot files in ${CO.fileHistory.sessions} session folders (\`file-history/<sessionId>/\`).`);
w(`- File name patterns: ${dict(CO.fileHistory.namePatterns)}.`);
const vpf = CO.fileHistory.versionsPerFile.sort((a, b) => a - b);
if (vpf.length) w(`- Versions per tracked file: median ${vpf[Math.floor(vpf.length / 2)]}, max ${vpf.at(-1)}, over ${vpf.length} files.`);
w(`- Transcript \`file-history-snapshot\` entries: ${C.snapshots.entries} (${C.snapshots.updates} are updates). They list ${C.snapshots.tracked} tracked-file backups; ${C.snapshots.backupNamed} name a backup file, of which ${C.snapshots.backupFound} exist on disk and ${C.snapshots.backupMissing} are gone; ${C.snapshots.nullBackups} have \`backupFileName: null\` (file did not exist before the edit).`);
w('- Mapping: each snapshot entry carries `messageId` (the `uuid` of the user message that started the turn) and `snapshot.trackedFileBackups[<path>] = { backupFileName: "<hash16>@v<n>", version, backupTime }`. The backup is the file **before** that turn\'s edits; the after-state is the next version or the live file.');
w();
w('### 1.8 Images');
w();
w(`- Images attached by the person (image blocks in user messages): ${C.images.userAttached}.`);
w(`- Images returned by tools (image blocks inside \`tool_result\`, e.g. screenshots, MCP): ${C.images.inToolResult}.`);
w(`- Media types: ${dict(C.images.mediaTypes)}.`);
w(`- Files in \`tool-results/\` by extension: ${dict(C.images.toolResultFileExts)}.`);
w(`- Other non-transcript files under \`projects/\`: ${dict(C.files.other)}.`);
w();
if (C.subagentMeta.size) { w('Helper (subagent) side files:'); w(); examples(C.subagentMeta, 5, 'subagent meta '); }
w('### 1.9 Other Claude folders');
w();
table(Object.entries(CO.dirs).map(([k, r]) => [k, r ? r.files : '(missing)', r ? mb(r.bytes) : '', r && r.newest ? new Date(r.newest).toISOString().slice(0, 10) : '', r ? dict(r.exts, 8) : '']), ['folder', 'files', 'size', 'newest', 'extensions']);
w(`\`history.jsonl\`: ${CO.historyJsonl ? 'present' : 'not present'}. \`stats-cache.json\`: ${CO.statsCache ? 'present' : 'not present'}.`);
w();
for (const [k, r] of Object.entries(CO.dirs)) if (r && r.shapes.size) { w(`Shapes in \`${k}/\`:`); w(); examples(r.shapes, 4, `${k} `); }
w('Current `settings.json` (names only, no values):');
w();
w(code(CO.settings));
w();

w('### 1.10 Scrubbed examples');
w();
examples(C.entries, 60, 'entry ');
examples(C.blocks, 40, 'block ');
for (const [tool, m] of C.toolResults) examples(m, 2, `toolUseResult ${tool} `);
examples(C.attachments, 40, 'attachment ');

// --- Claude app ---
w('## 2. Claude desktop app');
w();
w(`Data roots found: ${A.roots.map((r) => '`' + r + '`').join(', ') || '(none)'}.`);
w();
w(`- **Code tab sessions**: ${A.codeSessionCount} \`local_<id>.json\` records under \`claude-code-sessions/<org>/<user>/\`. They point at ordinary Claude Code transcripts in \`~/.claude/projects\` (${A.cliLinked} found, ${A.cliMissing} missing, usually cleaned up after 30 days).`);
w(`- **Cowork tasks**: ${A.coworkCount} records under \`local-agent-mode-sessions/\`, ${A.coworkTranscripts} transcripts.`);
w(`- Other files: ${dict(A.other, 20)}.`);
w();
examples(A.codeSessions, 3, 'Code tab session ');
examples(A.cowork, 3, 'Cowork task ');

// --- Codex rollouts ---
w('## 3. Codex rollout files (JSONL)');
w();
w(`${X.files} files. CLI versions: ${dict(X.versions)}. Originators: ${dict(X.originators)}. Sources: ${dict(X.sources)}. History modes: ${dict(X.modes)}. Parse errors: ${X.parseErrors}. Extra top-level keys: ${dict(X.unknownTop)}.`);
w();
w('### 3.1 Line types (`RolloutItem`)');
w();
shapeTable(X.lines, 'type', { keys: false });
w('### 3.2 Line type : payload type');
w();
shapeTable(X.payloads, 'type:payload.type');
w('### 3.3 `ResponseItem` types');
w();
shapeTable(X.responseItems, 'payload.type');
w('### 3.4 Persisted `event_msg` types');
w();
shapeTable(X.events, 'payload.type');
w('### 3.5 `TurnItem` types (inside `event_msg:item_completed`)');
w();
shapeTable(X.turnItems, 'item.type');
w(`Tool names: ${dict(X.toolNames, 60)}.`);
w();
w(`Web search actions: ${dict(X.webActions)}. Image generation calls in rollouts: ${X.imageGen.calls} (${X.imageGen.withResult} carry the base64 image inline).`);
w();
w('### 3.6 Scrubbed examples');
w();
examples(X.payloads, 60, '');
examples(X.turnItems, 40, 'TurnItem ');

// --- Codex DB ---
w('## 4. Codex databases');
w();
if (!D.ok) w(`Could not read: ${D.error}`);
else {
  w(`Files: \`${D.stateFile}\` (thread index) and \`${D.histFile}\` (paginated history).`);
  w();
  w(`- **${D.threads} threads**, created ${D.threadRange ? isoDay(D.threadRange[0]) + ' → ' + isoDay(D.threadRange[1]) : '?'}; **only ${D.threadsWithRollout} still have their rollout file** on disk. The rest are readable only from the history database.`);
  w(`- Thread sources: ${dict(D.threadSources)}.`);
  w(`- CLI versions: ${Object.keys(D.threadVersions).sort(cmpVer).join(', ')}.`);
  w(`- Spawn edges (parent → helper thread): ${D.spawnEdges.map((r) => `${r.status} ${r.c}`).join(', ') || 'none'}.`);
  w(`- \`threads\` columns: ${D.threadColumns.join(', ')}.`);
  w(`- History DB: ${D.histThreads} threads with items, turns by status: ${D.turns.map((r) => `${r.status} ${r.c}`).join(', ')}; realtime items: ${D.realtime.map((r) => `${r.item_type} ${r.c}`).join(', ') || 'none'}.`);
  w(`- Item timing columns: ${D.timed.started} of ${D.timed.total} items have \`started_at_ms\`, ${D.timed.completed} have \`completed_at_ms\`.`);
  w();
  w('Tables:');
  w();
  for (const t of D.histTables) w(`- \`${t.sql.slice(0, 600)}\``);
  w();
  w('### 4.1 `thread_items.item_type` (app-server `ThreadItem` JSON)');
  w();
  shapeTable(D.items, 'item_type');
  w('Fields and JSON types per item type:');
  w();
  for (const [t, f] of Object.entries(D.itemFields)) w(`- **${t}**: ` + Object.entries(f).map(([k, ty]) => `\`${k}\`(${Object.entries(ty).map(([a, n]) => a).join('/')})`).join(', '));
  w();
  const mcp = D.itemSub.get('mcp'); D.itemSub.delete('mcp');
  if (mcp) { w(`MCP servers called: ${dict(mcp)}.`); w(); }
  shapeTable(D.itemSub, 'sub-shape');
  w('### 4.2 Scrubbed examples');
  w();
  examples(D.items, 40, 'item ');
  examples(D.itemSub, 30, '');
}

// --- Codex misc ---
w('## 5. Codex images, index and config');
w();
w(`- \`generated_images/\`: ${XI.generated.files} files in ${XI.generated.sessions} session folders (${mb(XI.generated.bytes)}). Extensions: ${dict(XI.generated.exts)}. Name patterns: ${dict(XI.generated.namePatterns, 10)}.`);
w(`- \`session_index.jsonl\`: ${XI.sessionIndex} lines (id, thread_name, updated_at).`);
w(`- \`config.toml\` tables (names only): ${(XI.config.tables || []).map((t) => '`' + t + '`').join(', ') || '(none)'}. \`[otel]\`: ${XI.config.hasOtel ? 'yes' : 'no'}. Hooks in config: ${XI.config.hasHooks ? 'yes' : 'no'}.`);
w(`- \`hooks.json\`: ${XI.hooksJson || 'not present'}. Plugin hook files: ${XI.pluginHooks.length ? XI.pluginHooks.join(', ') : 'none'}.`);
w(`- Top level of \`${CODEX.replace(HOME, '%USERPROFILE%')}\`: ${XI.topLevel.join(', ')}.`);
w();

fs.writeFileSync(path.join(OUT, 'FORMAT_REPORT.md'), L.join('\n'));
const plain = (m) => m instanceof Map ? Object.fromEntries([...m].map(([k, v]) => [k, v instanceof Map ? plain(v) : { ...v, example: undefined }])) : m;
fs.writeFileSync(path.join(OUT, 'survey.json'), JSON.stringify({
  claude: { ...C, sessions: C.sessions.size, projects: C.projects.size, agentIds: C.agentIds.size, entries: plain(C.entries), blocks: plain(C.blocks), toolResults: plain(C.toolResults), attachments: plain(C.attachments), subagentMeta: plain(C.subagentMeta) },
  claudeOther: { ...CO, dirs: Object.fromEntries(Object.entries(CO.dirs).map(([k, r]) => [k, r && { ...r, shapes: plain(r.shapes) }])) },
  claudeApp: { ...A, codeSessions: plain(A.codeSessions), cowork: plain(A.cowork) },
  codexRollouts: { ...X, lines: plain(X.lines), payloads: plain(X.payloads), events: plain(X.events), turnItems: plain(X.turnItems), responseItems: plain(X.responseItems) },
  codexDb: D.ok ? { ...D, items: plain(D.items), itemSub: plain(D.itemSub) } : D,
  codexMisc: XI,
}, null, 1));
console.log(`Wrote ${path.join(OUT, 'FORMAT_REPORT.md')} (${L.length} lines) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
