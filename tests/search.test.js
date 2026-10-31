'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { searchRecords } = require('../src/core/search');
function fake() {
  const list = Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, title: `Task ${i}`, cwd: i ? 'B' : 'A', updatedAt: 1 }));
  return { list: () => list, open: (id) => ({ snapshot: () => ({ run: { limits: [] }, steps: Array.from({ length: id === 'r0' ? 45 : 1 }, (_, i) => ({ id: `${id}s${i}`, title: 'Action', text: 'x'.repeat(2500) + ' deepneedle', output: 'outputneedle', files: ['example.txt'] })) }) }), close() {} };
}
test('Transcript search finds content beyond lite truncation and paginates without losing entries', async () => {
  const core = fake(); const params = new URLSearchParams({ q: 'deepneedle' });
  const first = await searchRecords(core, params); assert.equal(first.results.length, 40); assert.equal(first.scanned, 0); assert(first.cursor);
  params.set('cursor', first.cursor); const second = await searchRecords(core, params); assert.equal(second.results.length, 7);
  params.set('cursor', second.cursor); const third = await searchRecords(core, params); assert.equal(third.results.length, 2); assert.equal(third.cursor, null);
  const ids = [...first.results, ...second.results, ...third.results].map((x) => x.step); assert.equal(new Set(ids).size, 49);
});
test('Transcript search scopes folders, tolerates unrelated updates, and does not return credential matches', async () => {
  const core = fake(); const params = new URLSearchParams({ q: 'outputneedle', project: 'B' }); const result = await searchRecords(core, params); assert.equal(result.results.length, 3);
  params.set('cursor', result.cursor); core.list()[1].updatedAt = 2; const next = await searchRecords(core, params); assert.equal(next.results.length, 1);
  const secret = 'sk-proj-' + 'a'.repeat(40); const secretCore = { list: () => [{id:'secret'}], open: () => ({ snapshot: () => ({run:{limits:[]},steps:[{id:'s',text:secret}]}) }), close() {} };
  assert.equal((await searchRecords(secretCore, new URLSearchParams({q: secret}))).results.length, 0);
  await assert.rejects(searchRecords(core, new URLSearchParams({ q: 'a' })), /two characters/);
  await assert.rejects(searchRecords(core, new URLSearchParams({ q: 'ok', cursor: '-1:0' })), /Invalid search/);
});
test('Search runs in an isolated process and cancellation stops that process', async () => {
  const path = require('node:path'); const { EventEmitter } = require('node:events');
  const { Core } = require('../src/core'); const { RunsApi } = require('../src/runs-api'); const { tempCopy } = require('./helpers');
  const dir = tempCopy('gb-search-worker');
  const core = new Core({ claudeHome: path.join(dir, 'claude'), codexHome: path.join(dir, 'codex'), appRoots: [], cacheFile: null });
  try {
    core.scan(); const api = new RunsApi({}, { core }); const before = core.open_.size;
    const first = JSON.parse(await api.search(new URL('http://localhost/api/search?q=badge')));
    assert(first.results.length); assert(first.session); assert.equal(core.open_.size, before);
    if (first.cursor) {
      const next = JSON.parse(await api.search(new URL(`http://localhost/api/search?q=badge&cursor=${encodeURIComponent(first.cursor)}&session=${first.session}`)));
      assert(Array.isArray(next.results));
    }
    const response = new EventEmitter(); const pending = api.search(new URL('http://localhost/api/search?q=badge'), { res: response });
    response.emit('close'); await assert.rejects(pending, /cancelled/);
  } finally { core.stop(); }
});
