'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const esbuild = require('esbuild');
function load(file, extras = {}) {
  const code = esbuild.buildSync({ entryPoints: [require('node:path').resolve(__dirname, '../ui/src', file)], bundle: true, platform: 'node', format: 'cjs', write: false }).outputFiles[0].text;
  const module = { exports: {} };
  const ctx = { module, exports: module.exports, location: { hash: '' }, window: { addEventListener() {} }, setTimeout, clearTimeout, queueMicrotask, ...extras };
  vm.runInNewContext(code, ctx);
  return module.exports;
}
test('Failed draft storage keeps the current text in memory and reports the limitation', () => {
  const store = load('drafts.ts', { localStorage: { getItem() { return ''; }, setItem() { throw new Error('full'); } }, sessionStorage: { getItem() { return ''; } } });
  assert.equal(store.writeDraft('draft', 'Do not lose this'), false);
  assert.equal(store.readDraft('draft'), 'Do not lose this');
  assert.match(store.draftError.value, /only in this window/);
});
test('A new seeded task starts with safe independent settings while a complete old draft can be restored', () => {
  const store = load('drafts.ts', { localStorage: { getItem() { return ''; } }, sessionStorage: { getItem() { return ''; } } });
  const old = store.normalizeTaskDraft({ agent: 'claude', cwd: 'C:/old', prompt: 'Old task', outcome: 'Old result', constraints: 'Old restrictions', mode: 'full' });
  const fresh = store.seededTaskDraft('New task', 'C:/new');
  assert.equal(fresh.mode, 'ask'); assert.equal(fresh.agent, 'codex'); assert.equal(fresh.outcome, ''); assert.equal(fresh.constraints, '');
  assert.equal(old.prompt, 'Old task'); assert.equal(old.mode, 'full'); assert.equal(old.outcome, 'Old result'); assert.equal(old.constraints, 'Old restrictions');
});
test('Unsaved note recovery survives leaving a task and distinguishes the saved base', () => {
  const store = load('drafts.ts', { localStorage: { getItem() { return ''; } }, sessionStorage: { getItem() { return ''; } } });
  store.keepPendingNote('task', { text: 'Unsaved local edit', base: 'Original saved note' });
  const recovered = store.pendingNote('task');
  assert.equal(recovered.text, 'Unsaved local edit'); assert.equal(recovered.base, 'Original saved note');
  assert.notEqual(recovered.base, 'New imported note');
  store.clearPendingNote('task'); assert.equal(store.pendingNote('task'), undefined);
});
test('Research attribution distinguishes pages on the same website', () => {
  const { researchUrl } = load('research-url.ts', { URL });
  assert.notEqual(researchUrl('https://example.com/a'), researchUrl('https://example.com/b'));
  assert.equal(researchUrl('https://example.com/a#part'), researchUrl('https://example.com/a'));
  assert.equal(researchUrl('broken'), null);
});
test('Workspace imports are atomic when persistence fails', () => {
  const storage = new Map(); let full = false;
  const store = load('workspace-tools.ts', { localStorage: { getItem: (k) => storage.get(k), setItem: (k, v) => { if (full) throw new Error('full'); storage.set(k, v); } } });
  store.updateTask('original', { name: 'Keep me' }); full = true;
  assert.equal(store.importWorkspace({ extra: { note: 'Imported' } }), false);
  assert.equal(store.taskMeta.value.original.name, 'Keep me');
  assert.equal(store.taskMeta.value.extra, undefined);
  full = false; assert.equal(store.importWorkspace({ extra: { archived: true, note: 'Imported' } }), true);
  assert.equal(store.taskMeta.value.extra.archived, true);
});
test('Derived task summaries and ranges reuse work, then invalidate on live changes', () => {
  const { RunData } = load('state.ts');
  const make = (id, t, kind, extra = {}) => ({ id, t, kind, agent: 'main', status: 'done', meta: {}, files: [], ...extra });
  const c = new RunData({ run: { id: 'fixture', startedAt: 100, live: false }, steps: [make('u1', 100, 'you'), make('s1', 200, 'say'), make('t1', 300, 'tool')], agents: [{ id: 'main' }], artifacts: [], turns: [], links: [] });
  const cached = c.overview;
  assert.equal(c.overview, cached); assert.equal(c.range[1], 300); assert.equal(c.overview.lastSay.id, 's1');
  c.apply({ run: null, steps: [make('t1', 500, 'tool', { status: 'failed' }), make('u2', 600, 'you')], artifacts: [], agents: [], turns: [], links: [] });
  assert.notEqual(c.overview, cached); assert.equal(c.overview.tools.length, 1); assert.equal(c.overview.failures.length, 1); assert.equal(c.overview.lastSay, null); assert.equal(c.range[1], 600);
});
test('Pins, names, and notes persist locally; storage failures do not claim a save', () => {
  const storage = new Map(); let full = false;
  const localStorage = { getItem: (k) => storage.get(k) || null, setItem: (k, v) => { if (full) throw new Error('full'); storage.set(k, v); } };
  const store = load('workspace-tools.ts', { localStorage });
  assert.equal(store.updateTask('fixture', { pinned: true, name: 'My name', note: 'private' }), true);
  const reopened = load('workspace-tools.ts', { localStorage });
  assert.equal(reopened.taskMeta.value.fixture.note, 'private');
  assert.equal(reopened.taskTitle({ id: 'fixture', title: 'Original' }), 'My name');
  full = true; assert.equal(reopened.updateTask('fixture', { name: 'Not saved' }), false); assert.equal(reopened.taskMeta.value.fixture.name, 'My name'); assert.match(reopened.workspaceError.value, /Couldn’t save/);
});
