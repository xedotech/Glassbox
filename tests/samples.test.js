'use strict';
// Golden tests on scrubbed copies of real runs from this computer (made by
// tools/make-samples.js, kept out of git). Skipped where there are no samples.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { golden } = require('./helpers');
const { Core } = require('../src/core');

const SAMPLES = path.join(__dirname, 'samples');
const GOLD = path.join(SAMPLES, 'golden');
const have = fs.existsSync(SAMPLES);

for (const [name, opts] of [
  ['files', { claudeHome: path.join(SAMPLES, 'claude'), codexHome: path.join(SAMPLES, 'codex') }],
  ['codexdb', { claudeHome: path.join(SAMPLES, 'none'), codexHome: path.join(SAMPLES, 'codexdb') }],
]) {
  test(`real samples (${name})`, { skip: !have && 'no tests/samples here: run node tools/make-samples.js' }, () => {
    const core = new Core({ ...opts, appRoots: [], cacheFile: null });
    const list = core.scan();
    assert.ok(list.length > 0);
    for (const r of list) {
      const s = core.open(r.id).snapshot();
      assert.ok(s.steps.length > 0, `${r.id} has steps`);
      assert.deepEqual(s.run.unknown, {}, `${r.id} has no unknown record types`);
      for (const st of s.steps) assert.ok(st.kind && st.status && typeof st.title === 'string', `${r.id} ${st.id} is complete`);
      golden(GOLD, `${r.source}-${r.id.slice(0, 8)}`, s);
    }
    core.stop();
  });
}
