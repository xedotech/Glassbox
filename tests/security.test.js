'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { RunsApi } = require('../src/runs-api');
const { CodexDb } = require('../src/core/codexdb');
const { openExternal, revealPath, spawnTool, IS_WIN } = require('../src/util');

test('preview rejects sibling-prefix traversal, absolute paths, and malformed encoding', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-sec-'));
  const appDir = path.join(tmp, 'app');
  const siblingDir = path.join(tmp, 'app-secrets');
  fs.mkdirSync(appDir, { recursive: true });
  fs.mkdirSync(siblingDir, { recursive: true });
  const indexFile = path.join(appDir, 'index.html');
  const assetFile = path.join(appDir, 'style.css');
  const secretFile = path.join(siblingDir, 'secret.txt');
  fs.writeFileSync(indexFile, '<h1>Hi</h1>');
  fs.writeFileSync(assetFile, 'body { color: red; }');
  fs.writeFileSync(secretFile, 'TOP_SECRET');

  const fakeCore = {
    cacheDir: null,
    open: (id) => id !== 'r1' ? null : ({
      run: { id: 'r1', cwd: appDir },
      artifacts: new Map([
        ['a1', { id: 'a1', path: indexFile, name: 'index.html', kind: 'page', versions: [{ n: 1, key: 'k1', op: 'write', status: 'done', t: 1000, ref: { type: 'disk', file: 'index.html' } }] }],
      ]),
    }),
  };
  const api = new RunsApi({}, { core: fakeCore });
  api.versions = {
    build: () => [{ n: 1, before: false, op: 'write', step: 's1', t: 1000, text: '<h1>Hi</h1>', hash: 'h1' }],
  };

  const ok = api.preview(`/p/${api.previewKey}/r1/a1/0/style.css`);
  assert.ok(ok && String(ok.body).includes('color: red'));

  // Sibling prefix bypass attempt: app-secrets starts with appDir
  assert.equal(api.preview(`/p/${api.previewKey}/r1/a1/0/%2e%2e%2fapp-secrets%2fsecret.txt`), null);
  assert.equal(api.preview(`/p/${api.previewKey}/r1/a1/0/../app-secrets/secret.txt`), null);
  assert.equal(api.preview(`/p/${api.previewKey}/r1/a1/0/%ZZ`), null);
  assert.equal(api.preview(`/p/${api.previewKey}/r1/a1/0/${encodeURIComponent(secretFile)}`), null);
  assert.equal(api.preview(`/p/00000000000000000000000000000000/r1/a1/0/style.css`), null);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('CodexDb.cols uses bound table lookup and rejects invalid identifiers', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('create table threads (id text primary key, title text)');
  const cdb = new CodexDb(os.tmpdir());
  const cols = cdb.cols(db, 'threads');
  assert.ok(cols.has('id') && cols.has('title'));
  assert.equal(cdb.cols(db, "threads') or 1=1--").size, 0);
  db.close();
});

test('openExternal and revealPath validate URLs and reject control characters', () => {
  assert.equal(openExternal('file:///etc/passwd'), false);
  assert.equal(openExternal('javascript:alert(1)'), false);
  assert.equal(openExternal('not a url'), false);
  assert.equal(revealPath('bad\0path'), false);
  assert.equal(revealPath('bad\npath'), false);
  if (IS_WIN) {
    assert.throws(() => spawnTool('C:\\tool.cmd', ['ok" & calc']), /Invalid control or quote/);
    assert.throws(() => spawnTool('C:\\tool.cmd', ['ok\ncalc']), /Invalid control or quote/);
  }
});
