'use strict';
// Probe client for `codex app-server` (JSON-RPC over stdio, one JSON message per line).
// Starts a thread in probe-codex/as, runs the probe task with approvals set to "untrusted"
// (so approval requests show up), accepts every request, and records every message with
// its receive time to codex-appserver.jsonl. Afterwards it reads the thread back with
// thread/read and thread/items/list to see the official history API.
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const D = __dirname;
const exe = process.argv[2];
const cwd = path.join(D, 'probe-codex', 'as');
fs.mkdirSync(cwd, { recursive: true });
const log = fs.createWriteStream(path.join(D, 'codex-appserver.jsonl'));
const rec = (dir, msg) => log.write(JSON.stringify({ t: Date.now(), dir, msg }) + '\n');

const env = { ...process.env };
for (const k of Object.keys(env)) if (/^(CLAUDE|ANTHROPIC_|OTEL_)/.test(k)) delete env[k];
const child = spawn(exe, ['app-server'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
child.stderr.on('data', (d) => fs.appendFileSync(path.join(D, 'codex-appserver-stderr.txt'), d));

let nextId = 1;
const pending = new Map();
const send = (method, params) => new Promise((resolve, reject) => {
  const id = nextId++; const msg = { jsonrpc: '2.0', id, method, params };
  pending.set(id, { resolve, reject }); rec('out', msg); child.stdin.write(JSON.stringify(msg) + '\n');
});
const notify = (method, params) => { const msg = { jsonrpc: '2.0', method, params }; rec('out', msg); child.stdin.write(JSON.stringify(msg) + '\n'); };
const reply = (id, result) => { const msg = { jsonrpc: '2.0', id, result }; rec('out', msg); child.stdin.write(JSON.stringify(msg) + '\n'); };

let turnDone;
const turnFinished = new Promise((r) => (turnDone = r));
let buf = '';
child.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    let m; try { m = JSON.parse(line); } catch { rec('in-raw', line.slice(0, 2000)); continue; }
    rec('in', m);
    if (m.id != null && (m.result !== undefined || m.error) && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
    } else if (m.id != null && m.method) {
      // Server → client request (approvals, user input). Accept everything for the probe.
      if (/requestApproval$|Approval$/.test(m.method)) reply(m.id, { decision: 'accept' });
      else reply(m.id, {});
    } else if (m.method === 'turn/completed') turnDone(m.params);
  }
});

(async () => {
  const task = fs.readFileSync(path.join(D, 'codex-task.txt'), 'utf8');
  await send('initialize', { clientInfo: { name: 'glassbox-probe', title: 'Glassbox probe', version: '0.0.1' } });
  notify('initialized', {});
  const th = await send('thread/start', { cwd, sandbox: 'workspace-write', approvalPolicy: 'untrusted', config: { web_search: 'live' } });
  const threadId = th.thread ? th.thread.id : th.threadId;
  await send('turn/start', { threadId, input: [{ type: 'text', text: task }] });
  const timer = setTimeout(() => turnDone({ timeout: true }), 600000);
  await turnFinished; clearTimeout(timer);
  try { await send('thread/read', { threadId, includeTurns: true }); } catch (e) { rec('err', String(e)); }
  try { await send('thread/items/list', { threadId, limit: 200 }); } catch (e) { rec('err', String(e)); }
  try { await send('hooks/list', {}); } catch (e) { rec('err', String(e)); }
  log.end(); child.kill();
  console.log('done', threadId);
})().catch((e) => { rec('fatal', String(e)); console.error(e); log.end(); child.kill(); process.exit(1); });
