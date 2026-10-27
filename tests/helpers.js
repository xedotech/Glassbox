'use strict';
// Shared test helpers: temp copies of the fixtures, a small Codex database built in the
// real schema, and golden files (compact, readable summaries of a normalised run).
//   UPDATE_GOLDEN=1 node --test tests/   rewrites the golden files after a deliberate change.
process.removeAllListeners('warning');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');

const FIX = path.join(__dirname, 'fixtures');

// Copies get a fixed old modification time: runs whose files changed in the last minute
// count as live, and golden output must not depend on when the tests ran.
const OLD = new Date('2026-10-01T00:00:00Z');
function tempCopy(name = 'gb') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
  fs.cpSync(FIX, dir, { recursive: true });
  const age = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) age(p); fs.utimesSync(p, OLD, OLD); } };
  age(dir);
  return dir;
}

// A Codex home with a lead thread, one helper thread and their items, as Codex 0.164 stores them.
const ROOT = '55555555-5555-4555-8555-555555555555';
const HELPER = '66666666-6666-4666-8666-666666666666';
const T0 = Date.parse('2026-10-25T08:00:00.000Z');

function makeCodexDb(home) {
  fs.mkdirSync(home, { recursive: true });
  const st = new DatabaseSync(path.join(home, 'state_5.sqlite'));
  st.exec(`create table threads (id text primary key, rollout_path text not null, created_at integer not null, updated_at integer not null, source text not null,
    model_provider text not null, cwd text not null, title text not null, sandbox_policy text not null, approval_mode text not null, tokens_used integer not null default 0,
    has_user_event integer not null default 0, archived integer not null default 0, archived_at integer, git_sha text, git_branch text, git_origin_url text, cli_version text not null,
    first_user_message text, agent_nickname text, agent_role text, model text, reasoning_effort text, agent_path text, created_at_ms integer, updated_at_ms integer, history_mode text, name text, preview text);
    create table thread_spawn_edges (parent_thread_id text not null, child_thread_id text not null primary key, status text not null);`);
  const ins = st.prepare(`insert into threads (id, rollout_path, created_at, updated_at, source, model_provider, cwd, title, sandbox_policy, approval_mode, cli_version,
    first_user_message, agent_nickname, agent_role, model, reasoning_effort, agent_path, created_at_ms, updated_at_ms, history_mode, name, preview)
    values (?, ?, ?, ?, ?, 'openai', ?, ?, 'workspace-write', 'on-request', '0.164.0-alpha.11.1', ?, ?, ?, 'gpt-6.1-sol', 'high', ?, ?, ?, 'paginated', ?, ?)`);
  ins.run(ROOT, path.join(home, 'sessions', 'gone', `rollout-${ROOT}.jsonl`), T0 / 1000, (T0 + 60000) / 1000, 'vscode', '\\\\?\\C:\\work\\site', 'Build the landing page',
    'Build the landing page with a hero image', null, null, null, T0, T0 + 60000, 'Landing page', 'Build the landing page with a hero image');
  ins.run(HELPER, path.join(home, 'sessions', 'gone', `rollout-${HELPER}.jsonl`), (T0 + 20000) / 1000, (T0 + 40000) / 1000,
    JSON.stringify({ subagent: { thread_spawn: { parent_thread_id: ROOT, depth: 1, agent_path: '/root/check_page', agent_nickname: 'Darwin', agent_role: null } } }),
    'C:\\work\\site', 'Check the page', 'Check index.html', 'Darwin', null, '/root/check_page', T0 + 20000, T0 + 40000, null, null);
  st.prepare('insert into thread_spawn_edges values (?, ?, ?)').run(ROOT, HELPER, 'open');
  st.close();

  const hi = new DatabaseSync(path.join(home, 'thread_history_1.sqlite'));
  hi.exec(`create table thread_turns (thread_id text not null, turn_id text not null, rollout_ordinal integer not null, status text not null, error_json text, started_at integer,
    completed_at integer, duration_ms integer, first_user_item_id text, final_agent_item_id text, rollout_byte_offset integer, rollout_end_ordinal integer, rollout_end_byte_offset integer,
    root_turn_id text, primary key (thread_id, turn_id));
    create table thread_items (thread_id text not null, turn_id text not null, item_id text not null, rollout_ordinal integer not null, created_at_ms integer not null, item_json text not null,
    item_type text not null default '', updated_at_ordinal integer not null default 0, started_at_ms integer, completed_at_ms integer, primary key (thread_id, turn_id, item_id));`);
  hi.prepare('insert into thread_turns (thread_id, turn_id, rollout_ordinal, status, started_at, completed_at, duration_ms) values (?, ?, ?, ?, ?, ?, ?)')
    .run(ROOT, 'R1', 1, 'completed', T0 / 1000, (T0 + 60000) / 1000, 60000);
  hi.prepare('insert into thread_turns (thread_id, turn_id, rollout_ordinal, status, started_at, completed_at, duration_ms) values (?, ?, ?, ?, ?, ?, ?)')
    .run(HELPER, 'H1', 1, 'completed', (T0 + 20000) / 1000, (T0 + 40000) / 1000, 20000);
  const item = hi.prepare('insert into thread_items (thread_id, turn_id, item_id, rollout_ordinal, created_at_ms, item_json, item_type, updated_at_ordinal, started_at_ms, completed_at_ms) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const put = (thread, turn, ord, at, end, it) => item.run(thread, turn, it.id, ord, T0 + at, JSON.stringify(it), it.type, 0, T0 + at, end == null ? null : T0 + end);
  put(ROOT, 'R1', 1, 0, 10, { type: 'userMessage', id: 'u1', clientId: null, content: [{ type: 'text', text: 'Build the landing page with a hero image', text_elements: [] }, { type: 'localImage', path: 'C:\\ref.png' }] });
  put(ROOT, 'R1', 2, 2000, 2000, { type: 'reasoning', id: 'r1', summary: ['Start with the page, then the hero image.'], content: [] });
  put(ROOT, 'R1', 3, 3000, 9000, { type: 'fileChange', id: 'f1', changes: [{ path: 'C:\\work\\site\\index.html', kind: { type: 'add' }, diff: '<h1>Tidepool</h1>' }], status: 'completed' });
  put(ROOT, 'R1', 4, 10000, 14000, { type: 'imageGeneration', id: 'ig1', status: 'completed', revisedPrompt: 'A calm tidepool at dawn, soft peach sky', result: 'iVBORw0KGgo'.repeat(50), transparentBackground: false, failure: null, savedPath: 'C:\\Users\\me\\.codex\\generated_images\\x\\ig1.png' });
  put(ROOT, 'R1', 5, 15000, 15500, { type: 'webSearch', id: 'w1', query: 'calm landing page', action: { type: 'openPage', url: 'https://example.org/calm' }, results: null });
  put(ROOT, 'R1', 6, 20000, 20000, { type: 'subAgentActivity', id: 'sa1', kind: 'started', agentThreadId: HELPER, agentPath: '/root/check_page' });
  put(ROOT, 'R1', 7, 20500, 41000, { type: 'collabAgentToolCall', id: 'c1', tool: 'wait', status: 'completed', senderThreadId: ROOT, receiverThreadIds: [HELPER], prompt: null, model: null, reasoningEffort: null, agentsStates: {} });
  put(ROOT, 'R1', 8, 42000, 42000, { type: 'subAgentActivity', id: 'sa2', kind: 'completed', agentThreadId: HELPER, agentPath: '/root/check_page' });
  put(ROOT, 'R1', 9, 43000, 44000, { type: 'commandExecution', id: 'x1', command: '"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command \'npm run build\'', cwd: 'C:\\work\\site', processId: '1', source: 'unifiedExecStartup', status: 'failed', commandActions: [{ type: 'unknown', command: 'npm run build' }], aggregatedOutput: 'error: no package.json', exitCode: 1, durationMs: 900 });
  put(ROOT, 'R1', 10, 50000, 50500, { type: 'agentMessage', id: 'm1', text: 'The page and hero image are ready; the build script is missing.', phase: 'final_answer', memoryCitation: null });
  put(HELPER, 'H1', 1, 20100, 20110, { type: 'userMessage', id: 'hu1', clientId: null, content: [{ type: 'text', text: 'Check index.html for broken markup.', text_elements: [] }] });
  put(HELPER, 'H1', 2, 21000, 22000, { type: 'commandExecution', id: 'hx1', command: 'Get-Content index.html', cwd: 'C:\\work\\site', processId: '2', source: 'unifiedExecStartup', status: 'completed', commandActions: [{ type: 'read', command: 'Get-Content index.html', name: 'index.html', path: 'C:\\work\\site\\index.html' }], aggregatedOutput: '<h1>Tidepool</h1>', exitCode: 0, durationMs: 300 });
  put(HELPER, 'H1', 3, 30000, 30500, { type: 'agentMessage', id: 'hm1', text: 'index.html is well-formed.', phase: null, memoryCitation: null });
  hi.close();
  return { home, ROOT, HELPER, T0 };
}

// Add or change items later, the way a running Codex would.
function codexWrite(home, fn) {
  const hi = new DatabaseSync(path.join(home, 'thread_history_1.sqlite'));
  try { fn(hi); } finally { hi.close(); }
}

const hhmmss = (t) => (t ? new Date(t).toISOString().slice(11, 19) : '--:--:--');

function compact(snap) {
  const r = snap.run;
  return {
    run: { source: r.source, title: r.title, aiTitle: r.aiTitle, firstPrompt: r.firstPrompt, cwd: r.cwd, branch: r.branch, models: r.models, stats: r.stats,
      limits: r.limits.map((l) => l.code), unknown: r.unknown, costState: r.costState || undefined },
    agents: snap.agents.map((a) => `${a.id} ${a.kind} "${a.name}"${a.nickname ? ` (${a.nickname})` : ''} model=${a.model} effort=${a.effort} state=${a.state}${a.parent ? ` parent=${a.parent}` : ''}${a.spawnedBy ? ` spawnedBy=${a.spawnedBy}` : ''}${a.task ? ` task="${a.task.slice(0, 50)}"` : ''}`),
    turns: snap.turns.map((t) => `${t.id} ${t.agent} ${t.status}${t.durationMs ? ` ${t.durationMs}ms` : ''}`),
    steps: snap.steps.map((s) => `${s.id} ${hhmmss(s.t)}${s.end && s.end !== s.t ? '→' + hhmmss(s.end) : ''} ${s.kind}${s.sub ? '/' + s.sub : ''} ${s.agent} ${s.status} | ${s.title}${s.files.length ? ` [${s.files.map((f) => path.win32.basename(f)).join(', ')}]` : ''}${s.meta.hidden ? ' (hidden)' : ''}`),
    artifacts: snap.artifacts.map((a) => `${a.name} ${a.kind}: ${a.versions.map((v) => `${v.before ? 'before' : 'v' + v.n}:${v.op}(${v.status})${v.ref ? '<' + v.ref.type : ''}`).join(' ')}`),
    links: snap.links.map((l) => `${l.from} -${l.kind}-> ${l.to}`),
  };
}

function golden(dir, name, snap) {
  const file = path.join(dir, `${name}.json`);
  const got = JSON.parse(JSON.stringify(compact(snap))); // compare exactly what a golden file can hold
  if (process.env.UPDATE_GOLDEN || !fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(got, null, 2) + '\n');
    return got;
  }
  assert.deepEqual(got, JSON.parse(fs.readFileSync(file, 'utf8')), `${name} differs from its golden file (run with UPDATE_GOLDEN=1 if the change is intended)`);
  return got;
}

module.exports = { FIX, tempCopy, makeCodexDb, codexWrite, compact, golden, ROOT, HELPER, T0 };
