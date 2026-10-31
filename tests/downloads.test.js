'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Core } = require('../src/core');
const { RunsApi } = require('../src/runs-api');
const { tempCopy } = require('./helpers');
const { runReport } = require('../src/core/report');
const id = '11111111-1111-4111-8111-111111111111';

test('Downloads use the selected recorded version and reject missing content/indexes', () => {
  const dir = tempCopy('gb-download');
  const core = new Core({ claudeHome: path.join(dir, 'claude'), codexHome: path.join(dir, 'codex'), appRoots: [], cacheFile: null });
  try {
    core.scan(); const api = new RunsApi({}, { core });
    const snap = core.open(id).snapshot(); const a = snap.artifacts.find((x) => x.name === 'badge.svg');
    const list = api.artifact(id, a.id).list;
    const index = list.findIndex((v) => !v.before && v.text != null);
    const request = (i) => new URL(`http://localhost/api/artifact/download?id=${id}&a=${a.id}&i=${i}`);
    const file = api.download(request(index));
    assert.equal(file.body, list[index].text);
    assert.equal(file.filename, 'badge.svg');
    for (const i of ['-1', 'NaN', '', '0.5', '99999999999999999999', '9999']) assert.throws(() => api.download(request(i)), (e) => e.userFacing);
    const report = api.download(new URL(`http://localhost/api/run/report?id=${id}`));
    assert.match(report.body, /Badge test/); assert.match(report.body, /badge\.svg/); assert.match(report.type, /markdown/);
    assert.throws(() => api.download(new URL('http://localhost/api/run/report?id=missing')), (e) => e.userFacing);
  } finally { core.stop(); }
});

test('Reports mask credentials, label record limitations, and bound long transcripts', () => {
  const key = 'sk-proj-' + 'a'.repeat(35);
  const snap = { run: { title: 'Report', source: 'codex', limits: [{ text: 'Timing not recorded' }] }, agents: [], artifacts: [], steps: Array.from({ length: 2005 }, (_, i) => ({ kind: 'say', title: 'Reply', text: i === 0 ? key : 'Text', status: 'done', meta: {} })) };
  const report = runReport(snap);
  assert(!report.includes(key)); assert.match(report, /hidden/); assert.match(report, /5 additional entries/); assert.match(report, /Timing not recorded/); assert.match(report, /private notes are not included/);
});
