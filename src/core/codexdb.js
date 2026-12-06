'use strict';
// Read-only access to Codex's own databases in CODEX_HOME:
//   state_<n>.sqlite           thread index: every thread, helper identity, spawn edges
//   thread_history_<n>.sqlite  paginated history: every item of every thread, with timings
// Since Codex 0.14x most history lives only here (old rollout files get removed), so this
// is the main Codex source. Both are WAL databases: reading while Codex writes is safe.
const fs = require('fs');
const path = require('path');

let sqlite = null;
function loadSqlite() {
  if (sqlite !== null) return sqlite;
  try {
    // node:sqlite prints an "experimental" warning once; that is expected.
    sqlite = require('node:sqlite');
  } catch { sqlite = false; }
  return sqlite;
}

function newest(dir, re) {
  let best = null, bestN = -1;
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return null; }
  for (const f of names) {
    const m = f.match(re);
    if (m && +m[1] > bestN) { bestN = +m[1]; best = path.join(dir, f); }
  }
  return best;
}

class CodexDb {
  constructor(home) {
    this.home = home;
    this.state = null;
    this.hist = null;
    this.stmts = new Map();
    this.error = null;
  }

  available() { return !!this.open(); }

  open() {
    if (this.state || this.hist) return true;
    const S = loadSqlite();
    if (!S) { this.error = 'This version of Node has no built-in SQLite.'; return false; }
    const stateFile = newest(this.home, /^state_(\d+)\.sqlite$/);
    const histFile = newest(this.home, /^thread_history_(\d+)\.sqlite$/);
    try {
      if (stateFile) this.state = new S.DatabaseSync(stateFile, { readOnly: true, timeout: 2000 });
      if (histFile) this.hist = new S.DatabaseSync(histFile, { readOnly: true, timeout: 2000 });
      this.files = { state: stateFile, history: histFile };
    } catch (e) { this.error = e.message; this.close(); return false; }
    return !!(this.state || this.hist);
  }

  close() {
    for (const db of [this.state, this.hist]) { try { if (db) db.close(); } catch { /* already closed */ } }
    this.state = null; this.hist = null; this.stmts.clear();
  }

  prep(db, sql) {
    const k = (db === this.state ? 's:' : 'h:') + sql;
    let st = this.stmts.get(k);
    if (!st) { st = db.prepare(sql); this.stmts.set(k, st); }
    return st;
  }

  cols(db, table) {
    if (!/^[a-z_]+$/i.test(String(table || ''))) return new Set();
    try { return new Set(db.prepare('select name from pragma_table_info(?)').all(table).map((r) => r.name)); } catch { return new Set(); }
  }

  // Every thread, newest first. Columns differ across Codex versions, so only ask for those present.
  threads() {
    if (!this.open() || !this.state) return [];
    if (!this.threadCols) this.threadCols = this.cols(this.state, 'threads');
    const want = ['id', 'rollout_path', 'created_at', 'updated_at', 'created_at_ms', 'updated_at_ms', 'source', 'cwd', 'title', 'name', 'first_user_message', 'preview',
      'model', 'reasoning_effort', 'agent_nickname', 'agent_role', 'agent_path', 'history_mode', 'cli_version', 'archived', 'git_branch', 'tokens_used', 'model_provider', 'originator'];
    const cols = want.filter((c) => this.threadCols.has(c));
    if (!cols.length) return [];
    const rows = this.prep(this.state, `select ${cols.join(', ')} from threads`).all();
    return rows.map((r) => {
      const o = { ...r };
      o.created_at_ms = o.created_at_ms || (o.created_at ? o.created_at * 1000 : null);
      o.updated_at_ms = o.updated_at_ms || (o.updated_at ? o.updated_at * 1000 : null);
      o.parent = null; o.subagent = null;
      try {
        const s = JSON.parse(o.source);
        if (s && s.subagent) {
          o.subagent = s.subagent.thread_spawn ? 'thread_spawn' : Object.keys(s.subagent)[0];
          const ts = s.subagent.thread_spawn;
          if (ts) { o.parent = ts.parent_thread_id || null; o.agent_path = o.agent_path || ts.agent_path || null; o.agent_nickname = o.agent_nickname || ts.agent_nickname || null; o.agent_role = o.agent_role || ts.agent_role || null; o.depth = ts.depth || null; }
        }
      } catch { /* plain string source such as "vscode" or "exec" */ }
      return o;
    }).sort((a, b) => (b.updated_at_ms || 0) - (a.updated_at_ms || 0));
  }

  edges() {
    if (!this.open() || !this.state) return [];
    try { return this.prep(this.state, 'select parent_thread_id, child_thread_id, status from thread_spawn_edges').all().map((r) => ({ ...r })); } catch { return []; }
  }

  turns(threadId) {
    if (!this.open() || !this.hist) return [];
    return this.prep(this.hist, 'select turn_id, rollout_ordinal, status, error_json, started_at, completed_at, duration_ms from thread_turns where thread_id = ? order by rollout_ordinal').all(threadId).map((r) => ({ ...r }));
  }

  hasItems(threadId) {
    if (!this.open() || !this.hist) return false;
    return !!this.prep(this.hist, 'select 1 from thread_items where thread_id = ? limit 1').get(threadId);
  }

  // Items with an ordinal past `since` (new) or updated past `sinceUpd` (changed in place).
  // Generated images are stored inline as base64: leave that out and keep only its size.
  items(threadId, since = -1, sinceUpd = -1) {
    if (!this.open() || !this.hist) return [];
    const rows = this.prep(this.hist, `select item_id, turn_id, rollout_ordinal, updated_at_ordinal, created_at_ms, started_at_ms, completed_at_ms, item_type,
        case when item_type = 'imageGeneration' then json_remove(item_json, '$.result') else item_json end as item_json,
        case when item_type = 'imageGeneration' then length(json_extract(item_json, '$.result')) end as result_len
      from thread_items where thread_id = ? and (rollout_ordinal > ? or updated_at_ordinal > ?) order by rollout_ordinal`).all(threadId, since, sinceUpd);
    return rows.map((r) => {
      let item = null;
      try { item = JSON.parse(r.item_json); } catch { item = { type: r.item_type, id: r.item_id, _unreadable: true }; }
      if (r.result_len) item.resultBytes = r.result_len;
      return { id: r.item_id, turn: r.turn_id, ord: r.rollout_ordinal, upd: r.updated_at_ordinal, created: r.created_at_ms, started: r.started_at_ms, completed: r.completed_at_ms, type: r.item_type, item };
    });
  }

  // The base64 image of one generated image, for when its saved file is gone.
  imageResult(threadId, itemId) {
    if (!this.open() || !this.hist) return null;
    const r = this.prep(this.hist, "select json_extract(item_json, '$.result') as b64 from thread_items where thread_id = ? and item_id = ?").get(threadId, itemId);
    return r && r.b64 ? r.b64 : null;
  }

  // The raw stored JSON of one item (for the details panel).
  rawItem(threadId, itemId) {
    if (!this.open() || !this.hist) return null;
    const r = this.prep(this.hist, "select case when item_type = 'imageGeneration' then json_remove(item_json, '$.result') else item_json end as j from thread_items where thread_id = ? and item_id = ?").get(threadId, itemId);
    return r ? r.j : null;
  }
}

module.exports = { CodexDb, loadSqlite };
