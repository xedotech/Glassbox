'use strict';
// Live control setup: installing adds only Glassbox's hooks (replacing 0.1's HTTP hooks),
// keeps the person's own hooks, backs the file up once, and removing takes away only ours.
// Runs against temporary folders, never the real settings.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-control-'));
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');
fs.mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true });
fs.mkdirSync(process.env.CODEX_HOME, { recursive: true });
const { Control, ARG } = require('../src/control');

const app = { port: 4377, config: { hookKey: 'k' }, dataDir: tmp, noteHookSession() {} };
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const theirs = { type: 'command', command: 'echo mine' };

test('Claude: install replaces 0.1 HTTP hooks, keeps the person\'s own, and uninstall removes only Glassbox\'s', () => {
  const file = path.join(process.env.CLAUDE_CONFIG_DIR, 'settings.json');
  const before = { theme: 'dark', hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'http', url: 'http://127.0.0.1:4377/glassbox-hook?k=old', timeout: 3600 }] }, { matcher: 'Bash', hooks: [theirs] }] } };
  fs.writeFileSync(file, JSON.stringify(before));
  const c = new Control(app);
  assert.ok(c.isInstalled(), 'the old HTTP hooks count as installed');
  c.install();
  const after = read(file);
  assert.equal(after.theme, 'dark');
  const pre = after.hooks.PreToolUse.flatMap((g) => g.hooks);
  assert.ok(pre.some((h) => h.command === 'echo mine'), 'the person\'s hook is kept');
  assert.ok(!pre.some((h) => h.type === 'http'), '0.1\'s HTTP hook is gone');
  assert.ok(pre.some((h) => h.type === 'command' && h.command.includes(ARG)));
  assert.ok(after.hooks.Stop && after.hooks.PermissionRequest);
  assert.deepEqual(read(file + '.before-glassbox'), before, 'the backup is the file as it was before');
  c.uninstall();
  assert.deepEqual(read(file), { theme: 'dark', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [theirs] }] } });
});

test('Codex: hooks.json is created and removed again when it wasn\'t there; kept and backed up when it was', () => {
  const c = new Control(app);
  const file = c.codexHooksPath;
  c.installCodex();
  const h = read(file).hooks;
  assert.ok(h.PreToolUse[0].hooks[0].command.includes(ARG));
  assert.equal(h.PreToolUse[0].hooks[0].commandWindows, h.PreToolUse[0].hooks[0].command);
  c.uninstallCodex();
  assert.ok(!fs.existsSync(file), 'the file Glassbox created is removed');
  fs.writeFileSync(file, JSON.stringify({ hooks: { Stop: [{ hooks: [theirs] }] } }));
  c.installCodex();
  assert.equal(read(file).hooks.Stop.length, 2);
  c.uninstallCodex();
  assert.deepEqual(read(file), { hooks: { Stop: [{ hooks: [theirs] }] } });
  assert.ok(fs.existsSync(file + '.before-glassbox'));
});

test('the hook command forwards to Glassbox, and stays silent when Glassbox isn\'t running', async () => {
  const data = path.join(tmp, 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ hookKey: 'abc' }));
  let got = null;
  const server = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { got = { url: req.url, body: JSON.parse(b) }; res.end('{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny"}}'); }); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  fs.writeFileSync(path.join(data, 'instance.json'), JSON.stringify({ port: server.address().port }));
  const shim = (input) => cp.spawnSync(process.execPath, [path.join(__dirname, '..', 'src', 'entry.js'), ARG], { input, env: { ...process.env, GLASSBOX_DATA_DIR: data }, encoding: 'utf8', timeout: 15000 });
  const ok = await new Promise((r) => { const ch = cp.spawn(process.execPath, [path.join(__dirname, '..', 'src', 'entry.js'), ARG], { env: { ...process.env, GLASSBOX_DATA_DIR: data } }); let out = ''; ch.stdout.on('data', (d) => { out += d; }); ch.on('close', (code) => r({ code, out })); ch.stdin.end('{"hook_event_name":"PreToolUse","session_id":"s1"}'); });
  assert.equal(ok.code, 0);
  assert.match(ok.out, /permissionDecision/);
  assert.equal(got.url, '/glassbox-hook?k=abc');
  assert.equal(got.body.session_id, 's1');
  server.close();
  const off = shim('{"hook_event_name":"PreToolUse","session_id":"s1"}');
  assert.equal(off.status, 0, 'Glassbox closed: the agent carries on');
  assert.equal(off.stdout, '');
  assert.equal(off.stderr, '', 'and nothing is printed as an error');
});
