'use strict';
// Makes scrubbed copies of a few real runs from this computer for tests/samples.test.js.
// The copies stay on this computer (tests/samples/ is gitignored).
//
// Scrubbing swaps every letter of free text for another letter, the same way everywhere,
// so the text is unreadable but structure is kept: an edit's old text still matches the
// file it came from, and paths still match between records. Record types, tool names,
// ids, times and numbers are kept, so the parsers see real shapes.
//
//   node tools/make-samples.js
process.removeAllListeners('warning');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { DatabaseSync } = require('node:sqlite');

const HOME = os.homedir();
const CLAUDE = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude');
const CODEX = process.env.CODEX_HOME || path.join(HOME, '.codex');
const OUT = path.join(__dirname, '..', 'tests', 'samples');

const PICK = {
  claude: ['ccdc18e1', '36c7784a'],
  codexRollouts: ['01a17b39', '01a17b3a', '01a1783f'],
  codexDb: ['01a17b3b', '019ff049'],
};

// ---------- scrubbing ----------
const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const SHUF = 'qwertyuiopasdfghjklzxcvbnm';
const map = new Map();
for (let i = 0; i < 26; i++) { map.set(LOWER[i], SHUF[i]); map.set(LOWER[i].toUpperCase(), SHUF[i].toUpperCase()); }
const swap = (s) => s.replace(/[A-Za-z]/g, (c) => map.get(c));

const KEEP_KEYS = new Set(['type', 'subtype', 'role', 'name', 'id', 'uuid', 'parentUuid', 'logicalParentUuid', 'sessionId', 'session_id', 'timestamp', 'version', 'model', 'tool_use_id',
  'toolUseID', 'requestId', 'promptId', 'agentId', 'status', 'kind', 'phase', 'item_type', 'turn_id', 'thread_id', 'call_id', 'history_mode', 'cli_version', 'originator', 'source',
  'subagent_type', 'agentType', 'stop_reason', 'effort', 'level', 'media_type', 'permissionMode', 'entrypoint', 'server', 'tool', 'mode', 'messageId', 'backupFileName',
  'backupTime', 'response_id', 'model_provider', 'agentThreadId', 'senderThreadId', 'receiverThreadIds', 'agent_thread_id', 'sender_thread_id', 'receiver_thread_ids',
  'parent_thread_id', 'client_id', 'clientId', 'process_id', 'processId', 'operation', 'workflowName', 'runId', 'agent_nickname', 'agentNickname', 'reasoning_effort', 'reasoningEffort',
  'querySource', 'shapeHash', 'requestDigest', 'hash', 'signature', 'encrypted_content', 'commandMode', 'hookEvent', 'hookName', 'trigger', 'action']);
const KEEP_VALUE = /^([0-9a-f]{8}-[0-9a-f-]{27,}|[\w-]{1,24}_[A-Za-z0-9]{6,}|\d{4}-\d\d-\d\dT[\d:.]+Z?|[0-9a-f]{12,})$/i;

function scrub(v, key = null) {
  if (typeof v === 'string') {
    if (KEEP_KEYS.has(key) || KEEP_VALUE.test(v)) return v;
    if (/^(data:|iVBOR|\/9j\/)/.test(v) || (v.length > 2000 && /^[A-Za-z0-9+/=]+$/.test(v))) return 'aW1hZ2U='; // inline images: drop
    return swap(v);
  }
  if (Array.isArray(v)) return v.map((x) => scrub(x, key === 'action' ? null : key));
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[/[\\/]/.test(k) ? swap(k) : k] = scrub(x, k);
    return o;
  }
  return v;
}

function scrubJsonl(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const out = [];
  for (const line of fs.readFileSync(src, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.stringify(scrub(JSON.parse(line)))); } catch { /* broken line: skip */ }
  }
  fs.writeFileSync(dst, out.join('\n') + '\n');
  const st = fs.statSync(src); // keep the original time: recently changed runs count as live
  fs.utimesSync(dst, st.atime, st.mtime);
}

function find(dir, test, depth = 0, out = []) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth < 6) find(p, test, depth + 1, out);
    else if (e.isFile() && test(p, e.name)) out.push(p);
  }
  return out;
}

fs.rmSync(OUT, { recursive: true, force: true });

// ---------- Claude: main transcript + helpers (+ meta), scrubbed ----------
const projects = path.join(CLAUDE, 'projects');
for (const id of PICK.claude) {
  const main = find(projects, (p, n) => n.startsWith(id) && n.endsWith('.jsonl') && !/subagents/.test(p))[0];
  if (!main) { console.log(`claude ${id}: not found, skipped`); continue; }
  const sid = path.basename(main, '.jsonl');
  const rel = path.relative(projects, main);
  const proj = swap(rel.split(path.sep)[0]);
  scrubJsonl(main, path.join(OUT, 'claude', 'projects', proj, `${sid}.jsonl`));
  const sub = path.join(path.dirname(main), sid, 'subagents');
  for (const f of find(sub, (p, n) => /\.(jsonl|meta\.json)$/.test(n))) {
    const to = path.join(OUT, 'claude', 'projects', proj, sid, 'subagents', path.relative(sub, f));
    if (f.endsWith('.jsonl')) scrubJsonl(f, to);
    else { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(f, to); }
  }
  console.log(`claude ${id}: copied`);
}

// ---------- Codex rollouts (no database: read as rollout files) ----------
for (const id of PICK.codexRollouts) {
  const f = find(path.join(CODEX, 'sessions'), (p, n) => n.includes(id) && n.endsWith('.jsonl'))[0];
  if (!f) { console.log(`codex rollout ${id}: not found, skipped`); continue; }
  scrubJsonl(f, path.join(OUT, 'codex', 'sessions', path.relative(path.join(CODEX, 'sessions'), f)));
  console.log(`codex rollout ${id}: copied`);
}

// ---------- Codex databases: chosen lead threads + their helpers, same schema ----------
{
  const newest = (re) => fs.readdirSync(CODEX).filter((f) => re.test(f)).sort().pop();
  const stateFile = newest(/^state_\d+\.sqlite$/), histFile = newest(/^thread_history_\d+\.sqlite$/);
  const src = new DatabaseSync(path.join(CODEX, stateFile), { readOnly: true });
  const hsrc = new DatabaseSync(path.join(CODEX, histFile), { readOnly: true });
  const dir = path.join(OUT, 'codexdb');
  fs.mkdirSync(dir, { recursive: true });
  const st = new DatabaseSync(path.join(dir, stateFile), { enableForeignKeyConstraints: false });
  const hi = new DatabaseSync(path.join(dir, histFile));
  for (const t of ['threads', 'thread_spawn_edges']) st.exec(src.prepare("select sql from sqlite_master where type='table' and name=?").get(t).sql);
  for (const t of ['thread_turns', 'thread_items']) hi.exec(hsrc.prepare("select sql from sqlite_master where type='table' and name=?").get(t).sql);
  const all = src.prepare('select * from threads').all();
  const ids = new Set();
  for (const p of PICK.codexDb) {
    const root = all.find((t) => t.id.startsWith(p));
    if (!root) continue;
    ids.add(root.id);
    let grew = true;
    while (grew) { grew = false; for (const t of all) { if (ids.has(t.id)) continue; try { const s = JSON.parse(t.source); const par = s.subagent && s.subagent.thread_spawn && s.subagent.thread_spawn.parent_thread_id; if (par && ids.has(par)) { ids.add(t.id); grew = true; } } catch { /* plain source */ } } }
  }
  const TEXT_COLS = new Set(['rollout_path', 'cwd', 'title', 'first_user_message', 'preview', 'name', 'git_origin_url', 'git_branch', 'git_sha', 'agent_path']);
  for (const t of all.filter((x) => ids.has(x.id))) {
    const row = { ...t };
    for (const c of Object.keys(row)) if (TEXT_COLS.has(c) && typeof row[c] === 'string') row[c] = swap(row[c]);
    if (typeof row.source === 'string' && row.source.startsWith('{')) row.source = JSON.stringify(scrub(JSON.parse(row.source)));
    const cols = Object.keys(row);
    st.prepare(`insert into threads (${cols.join(',')}) values (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => row[c]));
  }
  for (const e of src.prepare('select * from thread_spawn_edges').all()) if (ids.has(e.child_thread_id)) st.prepare('insert into thread_spawn_edges values (?, ?, ?)').run(e.parent_thread_id, e.child_thread_id, e.status);
  for (const id of ids) {
    for (const r of hsrc.prepare('select * from thread_turns where thread_id = ?').all(id)) {
      const cols = Object.keys(r);
      hi.prepare(`insert into thread_turns (${cols.join(',')}) values (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => (c === 'error_json' && r[c] ? swap(r[c]) : r[c])));
    }
    for (const r of hsrc.prepare('select * from thread_items where thread_id = ?').all(id)) {
      const row = { ...r, item_json: JSON.stringify(scrub(JSON.parse(r.item_json))) };
      const cols = Object.keys(row);
      hi.prepare(`insert into thread_items (${cols.join(',')}) values (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => row[c]));
    }
  }
  st.close(); hi.close(); src.close(); hsrc.close();
  console.log(`codex db: ${ids.size} threads copied`);
}
console.log(`samples written to ${OUT}`);
