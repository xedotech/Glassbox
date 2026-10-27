'use strict';
// Version reconstruction: every version's content is rebuilt from the original records,
// and a rebuilt edit must match what the next snapshot shows the file became.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { tempCopy, makeCodexDb, ROOT } = require('./helpers');
const { Core } = require('../src/core');
const { Versions, applyHunks } = require('../src/core/versions');

const CLAUDE_ID = '11111111-1111-4111-8111-111111111111';
const LEGACY_ID = '22222222-2222-4222-8222-222222222222';
const PAGED_ID = '33333333-3333-4333-8333-333333333333';
const coreFor = (dir, extra = {}) => new Core({ claudeHome: path.join(dir, 'claude'), codexHome: path.join(dir, 'codex'), appRoots: [], cacheFile: null, ...extra });

test('applyHunks applies unified and Codex-style hunks, and refuses ones that do not fit', () => {
  const text = 'a\nb\nc\nd\ne';
  assert.equal(applyHunks(text, ['@@ -2,2 +2,2 @@', ' b', '-c', '+C']), 'a\nb\nC\nd\ne');
  assert.equal(applyHunks(text, ['--- a/x', '+++ b/x', '@@ -1,1 +1,2 @@', ' a', '+a2']), 'a\na2\nb\nc\nd\ne');
  assert.equal(applyHunks(text, ['@@', ' d', '-e', '+E', '+F']), 'a\nb\nc\nd\nE\nF', 'Codex patches carry no line numbers');
  assert.equal(applyHunks(text, ['@@ -1 +1 @@', '-zzz', '+y']), null);
});

test('Claude: backup, write, edit and a refused edit, all exact', () => {
  const core = coreFor(tempCopy());
  core.scan();
  const s = core.open(CLAUDE_ID).snapshot();
  const a = s.artifacts.find((x) => x.name === 'badge.svg');
  const v = new Versions(core).build(CLAUDE_ID, a.id);
  const written = '<svg viewBox="0 0 200 200"><rect width="200" height="200" rx="24" fill="#eee"/></svg>';
  assert.deepEqual(v.map((x) => [x.before ? 'before' : x.op, x.status]), [['before', 'exact'], ['write', 'exact'], ['edit', 'exact'], ['edit', 'unchanged']]);
  assert.equal(v[0].text, '<svg/>', 'the file-history backup is the file before the turn');
  assert.equal(v[1].text, written);
  assert.equal(v[2].text, written.replace('</svg>', '<circle cx="100" cy="100" r="40"/></svg>'));
  assert.equal(v[3].text, v[2].text, 'a refused edit leaves the file as it was');
  assert.equal(v[1].mime, 'image/svg+xml');
  core.stop();
});

test('Codex rollouts: legacy patch needs the version before; paginated add then update is rebuilt', () => {
  const core = coreFor(tempCopy());
  core.scan();
  const leg = core.open(LEGACY_ID).snapshot();
  const readme = leg.artifacts.find((x) => x.name === 'README.md');
  const lv = new Versions(core).build(LEGACY_ID, readme.id);
  assert.equal(lv[0].status, 'missing', 'only the change is recorded: say so instead of guessing');
  assert.match(lv[0].note, /version before/);
  const paged = core.open(PAGED_ID).snapshot();
  const plot = paged.artifacts.find((x) => x.name === 'plot.py');
  const pv = new Versions(core).build(PAGED_ID, plot.id);
  assert.deepEqual(pv.map((x) => [x.op, x.status]), [['create', 'exact'], ['edit', 'rebuilt']]);
  assert.equal(pv[0].text, 'import matplotlib\nprint(1)\n');
  assert.equal(pv[1].text, 'import matplotlib\nprint(2)\n');
  core.stop();
});

test('Codex database: a created page is exact; a generated image comes from the database when its file is gone', () => {
  const dir = tempCopy();
  const home = path.join(dir, 'codexdb');
  makeCodexDb(home);
  const core = coreFor(dir, { codexHome: home });
  core.scan();
  const s = core.open(ROOT).snapshot();
  const vs = new Versions(core);
  const page = vs.build(ROOT, s.artifacts.find((x) => x.name === 'index.html').id);
  assert.equal(page[0].text, '<h1>Tidepool</h1>');
  const img = vs.build(ROOT, s.artifacts.find((x) => x.kind === 'image').id);
  assert.equal(img[0].status, 'exact');
  assert.ok(img[0].binary && img[0].buf.length > 0);
  assert.match(img[0].note, /copy Codex kept/);
  core.stop();
});

test('changes Glassbox saw on disk become versions, credited to the command running then', () => {
  const fs = require('fs');
  const dir = tempCopy();
  const cache = path.join(dir, 'cache');
  fs.mkdirSync(path.join(cache, 'watch'), { recursive: true });
  fs.mkdirSync(path.join(cache, 'files'), { recursive: true });
  // The legacy Codex run ran `cat README.md` at 09:00:03.5; a script wrote chart.png just after.
  fs.writeFileSync(path.join(cache, 'files', 'abc.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const t = Date.parse('2026-09-01T09:00:04.200Z');
  fs.writeFileSync(path.join(cache, 'watch', `${LEGACY_ID}.jsonl`), JSON.stringify({ kind: 'file', t, path: 'C:/work/legacy/chart.png', file: 'abc.png', hash: 'abc', size: 4, step: null }) + '\n');
  const core = coreFor(dir, { cacheDir: cache, watch: false });
  core.scan();
  const s = core.open(LEGACY_ID).snapshot();
  const chart = s.artifacts.find((a) => a.name === 'chart.png');
  assert.equal(chart.versions[0].op, 'changed');
  assert.equal(s.steps.find((x) => x.id === chart.versions[0].step).title, 'cat README.md');
  const v = new Versions(core, { cacheDir: path.join(cache, 'files') }).build(LEGACY_ID, chart.id);
  assert.equal(v[0].status, 'exact');
  assert.equal(v[0].buf.length, 4);
  core.stop();
});
