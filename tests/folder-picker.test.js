'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pickFolder, listFolders, WINDOWS_SCRIPT } = require('../src/folder-picker');
const path = require('node:path');

test('Windows folder picker returns a selected Unicode path and treats Cancel separately', async () => {
  let invocation;
  const runTool = async (...args) => { invocation = args; return { code: 0, stdout: 'C:\\work\\日本語', stderr: '' }; };
  assert.deepEqual(await pickFolder({ platform: 'win32', runTool }), { path: 'C:\\work\\日本語' });
  assert.equal(invocation[0], 'powershell.exe'); assert(invocation[1].includes('-STA'));
  assert.match(WINDOWS_SCRIPT, /\$owner\.Show\(\)/); assert.match(WINDOWS_SCRIPT, /\$dialog\.ShowDialog\(\$owner\)/);
  assert.deepEqual(await pickFolder({ platform: 'win32', runTool: async () => ({ code: 0, stdout: '' }) }), { path: null });
});
test('In-app folder browser lists directories, returns a parent, and explains invalid paths', () => {
  const fixture = path.resolve(__dirname, 'fixtures');
  const result = listFolders(fixture);
  assert.equal(result.path, fixture);
  assert.equal(result.parent, path.dirname(fixture));
  assert(result.children.some((item) => item.name === 'claude' && item.path === path.join(fixture, 'claude')));
  assert.throws(() => listFolders(path.join(fixture, 'missing-folder')), (e) => e.userFacing && /could not be opened/.test(e.message));
});

test('Picker failures and timeouts do not masquerade as a cancelled dialog', async () => {
  await assert.rejects(pickFolder({ platform: 'win32', runTool: async () => ({ code: -2, stdout: '' }) }), /timed out/);
  await assert.rejects(pickFolder({ platform: 'win32', runTool: async () => ({ code: 1, stdout: '', stderr: 'private details' }) }), (e) => e.userFacing && !e.message.includes('private details'));
  assert.deepEqual(await pickFolder({ platform: 'linux', findExe: () => null }), { path: null, unsupported: true });
});
