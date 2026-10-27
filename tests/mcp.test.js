'use strict';
// Glassbox's MCP server and its tools: the stdio protocol, the image tool against a local fake
// of OpenAI's streamed answer (no real calls, nothing paid), the config.toml round trip, and how
// the tool calls show up in a run. Runs against temporary folders only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-mcp-'));
const DATA = path.join(tmp, 'data');
const CODEX = path.join(tmp, 'codex');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(CODEX, { recursive: true });
process.env.CODEX_HOME = CODEX;
const ENTRY = path.join(__dirname, '..', 'src', 'entry.js');
const PNG = (n) => Buffer.from(`fake-png-${n}`).toString('base64');

// Talks to `entry.js --mcp` over stdio, one JSON line per message.
function mcp(env) {
  const p = cp.spawn(process.execPath, [ENTRY, '--mcp'], { env: { ...process.env, GLASSBOX_DATA_DIR: DATA, ...env }, cwd: tmp, stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = ''; const waiting = new Map(); let id = 0;
  p.stdout.on('data', (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } }
  });
  return {
    call: (method, params) => new Promise((resolve) => { const n = ++id; waiting.set(n, resolve); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); }),
    notify: (method) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n'),
    close: () => p.stdin.end(),
  };
}

test('MCP: handshake, note tool, image tool hidden until turned on', async () => {
  fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({ imageTool: false }));
  const s = mcp({ OPENAI_API_KEY: 'sk-test' });
  const init = await s.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(init.result.serverInfo.name, 'glassbox');
  s.notify('notifications/initialized');
  const list = await s.call('tools/list', {});
  assert.deepEqual(list.result.tools.map((t) => t.name), ['glassbox_note']);
  const note = await s.call('tools/call', { name: 'glassbox_note', arguments: { text: 'Trying the smaller fix first.' } });
  assert.ok(!note.result.isError);
  const img = await s.call('tools/call', { name: 'glassbox_image', arguments: { prompt: 'a cat' } });
  assert.ok(img.result.isError, 'the image tool refuses while it is off');
  const bad = await s.call('no/such', {});
  assert.equal(bad.error.code, -32601);
  s.close();
});

test('MCP: image tool keeps the streamed previews and the final picture', async () => {
  let sent = null;
  const fake = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => { b += d; });
    req.on('end', () => {
      sent = { auth: req.headers.authorization, body: JSON.parse(b) };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (let i = 0; i < 3; i++) res.write(`event: image_generation.partial_image\ndata: ${JSON.stringify({ type: 'image_generation.partial_image', partial_image_index: i, b64_json: PNG(i) })}\n\n`);
      res.end(`event: image_generation.completed\ndata: ${JSON.stringify({ type: 'image_generation.completed', b64_json: PNG('final'), usage: { total_tokens: 1 } })}\n\n`);
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({ imageTool: true }));
  const s = mcp({ OPENAI_API_KEY: 'sk-test', GLASSBOX_OPENAI_URL: `http://127.0.0.1:${fake.address().port}/v1` });
  await s.call('initialize', {});
  assert.deepEqual((await s.call('tools/list', {})).result.tools.map((t) => t.name), ['glassbox_note', 'glassbox_image']);
  const r = await s.call('tools/call', { name: 'glassbox_image', arguments: { prompt: 'A red kite over hills', path: 'art/kite.png' } });
  s.close(); fake.close();
  assert.ok(!r.result.isError, r.result.content[0].text);
  assert.equal(sent.auth, 'Bearer sk-test');
  assert.equal(sent.body.stream, true);
  assert.equal(sent.body.partial_images, 3);
  const { imageResult } = require('../src/core/gbtools');
  const out = imageResult(r.result.content[0].text);
  assert.equal(out.final, path.join(tmp, 'art', 'kite.png'));
  assert.equal(fs.readFileSync(out.final, 'utf8'), 'fake-png-final');
  assert.equal(out.previews.length, 3);
  assert.deepEqual(out.previews.map((p) => fs.readFileSync(p, 'utf8')), ['fake-png-0', 'fake-png-1', 'fake-png-2']);
  assert.ok(out.previews.every((p) => p.startsWith(path.join(DATA, 'cache', 'image-previews'))), 'previews stay in Glassbox\'s folder, not the project');
});

test('Codex tools: config.toml gets one block and comes back byte for byte', () => {
  const { Control } = require('../src/control');
  const c = new Control({});
  const f = path.join(CODEX, 'config.toml');
  const original = "# my settings\nmodel = 'gpt-5'\n\n[mcp_servers.other]\ncommand = 'x.exe'\nargs = [] # keep me\n";
  fs.writeFileSync(f, original);
  c.installCodexTools();
  const withBlock = fs.readFileSync(f, 'utf8');
  assert.ok(withBlock.startsWith(original.trimEnd()), 'the person\'s lines are untouched');
  assert.match(withBlock, /\[mcp_servers\.glassbox\]\ncommand = '[^']+'\nargs = \[.*'--mcp'\]/);
  assert.ok(fs.existsSync(path.join(CODEX, 'skills', 'glassbox', 'SKILL.md')));
  assert.equal(fs.readFileSync(f + '.before-glassbox', 'utf8'), original);
  c.installCodexTools(); // again: still one block
  assert.equal(fs.readFileSync(f, 'utf8').match(/\[mcp_servers\.glassbox\]/g).length, 1);
  assert.ok(c.codexToolsInstalled());
  c.uninstallCodexTools();
  assert.equal(fs.readFileSync(f, 'utf8'), original);
  assert.ok(!fs.existsSync(path.join(CODEX, 'skills', 'glassbox')));
  assert.equal(c.codexToolsInstalled(), null);
});

test('Codex tools: a "glassbox" server the person added is left alone', () => {
  const { Control } = require('../src/control');
  const f = path.join(CODEX, 'config.toml');
  fs.writeFileSync(f, "[mcp_servers.glassbox]\ncommand = 'mine.exe'\n");
  assert.throws(() => new Control({}).installCodexTools(), /didn't add/);
  assert.equal(fs.readFileSync(f, 'utf8'), "[mcp_servers.glassbox]\ncommand = 'mine.exe'\n");
});

test('a run shows glassbox_note as a note and glassbox_image as versions with previews', () => {
  const { RunBuilder } = require('../src/core/model');
  const { CodexReader } = require('../src/core/codex');
  const b = new RunBuilder({ id: 'r', source: 'codex' });
  const r = new CodexReader(b);
  const t = Date.parse('2026-10-01T10:00:00Z');
  r.item({ type: 'mcpToolCall', id: 'n1', server: 'glassbox', tool: 'glassbox_note', status: 'completed', arguments: { text: 'Switching to SVG: the PNG was blurry.' }, result: { content: [{ type: 'text', text: 'Noted.' }] } }, { t, end: t, src: null });
  const res = { final: 'C:\\p\\art\\kite.png', previews: ['C:\\d\\1.png', 'C:\\d\\2.png'], prompt: 'kite', revisedPrompt: null, model: 'gpt-image-1' };
  r.item({ type: 'mcpToolCall', id: 'i1', server: 'glassbox', tool: 'glassbox_image', status: 'completed', arguments: { prompt: 'kite' }, result: { content: [{ type: 'text', text: `Saved.\n${JSON.stringify(res)}` }] } }, { t: t + 1000, end: t + 5000, src: null });
  const s = b.snapshot();
  const note = s.steps.find((x) => x.kind === 'note');
  assert.equal(note.title, 'Switching to SVG: the PNG was blurry.');
  const img = s.steps.find((x) => x.sub === 'image-gen');
  assert.equal(img.meta.previews, 2);
  const a = s.artifacts.find((x) => x.path === res.final);
  assert.deepEqual(a.versions.map((v) => v.op), ['preview', 'preview', 'generate']);
  assert.deepEqual(a.versions.map((v) => v.ref.path), [...res.previews, res.final]);
});
