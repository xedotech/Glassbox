'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { maskText, maskedJson } = require('../src/core/mask');

test('obvious secrets are hidden, ordinary text is not', () => {
  const key = 'sk-ant-api03-' + 'a'.repeat(40);
  assert.equal(maskText(`export ANTHROPIC_API_KEY=${key}`), 'export ANTHROPIC_API_KEY=sk-ant…[hidden]');
  assert.match(maskText('token ghp_' + 'b'.repeat(36)), /ghp_bb…\[hidden\]/);
  assert.match(maskText('AKIAABCDEFGHIJKLMNOP'), /AKIAAB…\[hidden\]/);
  for (const plain of ['task-runner', 'sk-learn is a library', 'eyJhbGciOi', 'Read badge.svg', 'C:\\Users\\me\\.codex']) assert.equal(maskText(plain), plain);
});

test('masking never breaks the JSON around a secret', () => {
  const obj = { cmd: `curl -H "Authorization: Bearer sk-proj-${'c'.repeat(48)}" https://x`, nested: ['xoxb-1234567890-abcdefghij'] };
  const back = JSON.parse(maskedJson(obj));
  assert.ok(!back.cmd.includes('c'.repeat(48)));
  assert.ok(back.cmd.startsWith('curl -H "Authorization: Bearer sk-pro…[hidden]"'));
  assert.equal(back.nested[0], 'xoxb-1…[hidden]');
});
