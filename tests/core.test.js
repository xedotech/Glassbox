'use strict';
// Data core tests on hand-made fixtures in each real record format (see tests/fixtures).
//   node --test tests/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempCopy, makeCodexDb, codexWrite, golden, ROOT, HELPER, T0 } = require('./helpers');
const { Core } = require('../src/core');

const GOLD = path.join(__dirname, 'golden');
const CLAUDE_ID = '11111111-1111-4111-8111-111111111111';
const LEGACY_ID = '22222222-2222-4222-8222-222222222222';
const PAGED_ID = '33333333-3333-4333-8333-333333333333';

function coreFor(dir, extra = {}) {
  return new Core({ claudeHome: path.join(dir, 'claude'), codexHome: path.join(dir, 'codex'), appRoots: [], cacheFile: null, ...extra });
}

test('finds every run with a useful summary', () => {
  const dir = tempCopy();
  const core = coreFor(dir);
  const list = core.scan();
  const byId = Object.fromEntries(list.map((r) => [r.id, r]));
  assert.equal(list.length, 3);
  assert.equal(byId[CLAUDE_ID].title, 'Badge test', 'the title the person set wins over the generated one');
  assert.equal(byId[CLAUDE_ID].helpers, 1);
  assert.equal(byId[CLAUDE_ID].cwd, 'C:\\work\\badge');
  assert.equal(byId[LEGACY_ID].firstPrompt, 'Fix the typo in README.md', 'injected environment context is not the first prompt');
  assert.equal(byId[PAGED_ID].firstPrompt, 'Draw a bar chart of the sales file');
  assert.equal(byId[PAGED_ID].cwd, 'C:\\work\\chart', 'the \\\\?\\ prefix is removed');
  core.stop();
});

test('Claude Code transcript with a helper', () => {
  const core = coreFor(tempCopy());
  core.scan();
  const s = core.open(CLAUDE_ID).snapshot();
  golden(GOLD, 'claude-basic', s);

  const lead = s.agents.find((a) => a.id === 'main');
  const helper = s.agents.find((a) => a.id === 'agent-a1');
  const spawn = s.steps.find((x) => x.tool === 'Agent');
  assert.equal(lead.kind, 'lead');
  assert.equal(helper.spawnedBy, spawn.id, 'the helper is linked to the step that started it');
  assert.equal(helper.name, 'Check the badge', 'a helper is named by the description its lead gave the hand-off');
  assert.equal(helper.role, 'general-purpose');
  assert.ok(s.links.some((l) => l.from === spawn.id && l.to === 'agent-a1' && l.kind === 'spawned'));

  const badge = s.artifacts.find((a) => a.name === 'badge.svg');
  assert.deepEqual(badge.versions.map((v) => [v.before ? 'before' : v.op, v.status]), [['before', 'done'], ['write', 'done'], ['edit', 'done'], ['edit', 'blocked']]);
  assert.equal(badge.kind, 'svg');

  const denied = s.steps.find((x) => x.key === 'tool:toolu_6');
  assert.equal(denied.status, 'blocked', 'a refused edit shows as blocked by you, not as a failure');
  assert.ok(s.steps.some((x) => x.kind === 'you' && x.title === 'Make it blue too' && x.meta.whileWorking), 'a message sent while it worked appears');
  const search = s.steps.find((x) => x.tool === 'WebSearch');
  assert.equal(search.meta.research.pages.length, 2);
  assert.equal(s.run.unknown['claude:future-thing'], 1, 'unknown record types are counted, not dropped');
  assert.equal(s.steps.filter((x) => x.kind === 'model-call').length, 9);
  assert.equal(s.run.stats.outputTokens, 90 + 60 + 30 + 20 + 40 + 30 + 25 + 15 + 10, 'tokens are counted once per reply, using its last usage');
  const write = s.steps.find((x) => x.tool === 'Write');
  assert.ok(write.meta.why, 'the thought just before the write is linked');
  assert.equal(s.steps.find((x) => x.id === write.meta.why).kind, 'think');
  const firstEdit = s.steps.find((x) => x.tool === 'Edit');
  assert.equal(s.steps.find((x) => x.id === firstEdit.meta.why).kind, 'say', 'with no thought kept, what it said just before is the why');

  const raw = core.raw(CLAUDE_ID, write.id);
  assert.equal(raw[0].record.message.content[0].name, 'Write', 'the raw source line behind a step can be read back');
  core.stop();
});

test('Claude Code: live lines and new helper files arrive as small updates', () => {
  const dir = tempCopy();
  const core = coreFor(dir);
  core.scan();
  core.open(CLAUDE_ID);
  const deltas = [];
  core.on('delta', (id, d) => deltas.push(d));
  const main = path.join(dir, 'claude', 'projects', 'C--work-badge', `${CLAUDE_ID}.jsonl`);
  fs.appendFileSync(main, JSON.stringify({ type: 'assistant', uuid: 'a9', sessionId: CLAUDE_ID, version: '2.1.308', timestamp: '2026-10-27T10:01:00.000Z',
    message: { id: 'msg_9', role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'tool_use', id: 'toolu_9', name: 'Bash', input: { command: 'npm test' } }], usage: { input_tokens: 1, output_tokens: 5 } } }) + '\n');
  // Half a line: must wait until the rest is written.
  fs.appendFileSync(main, '{"type":"user","uuid":"u9","sessionId":"' + CLAUDE_ID + '","timestamp":"2026-10-27T10:01:02.000Z","message":{"role":"user","content":[{"tool_use_id":"toolu_9",');
  core.tailAll();
  assert.equal(deltas.length, 1);
  const added = deltas[0].steps.find((x) => x.key === 'tool:toolu_9');
  assert.equal(added.status, 'working');
  fs.appendFileSync(main, '"type":"tool_result","content":"ok"}]},"toolUseResult":{"stdout":"ok","stderr":"","interrupted":false}}\n');
  const sub = path.join(dir, 'claude', 'projects', 'C--work-badge', CLAUDE_ID, 'subagents', 'agent-b2.jsonl');
  fs.writeFileSync(sub, JSON.stringify({ type: 'user', uuid: 'x1', isSidechain: true, agentId: 'b2', sessionId: CLAUDE_ID, timestamp: '2026-10-27T10:01:03.000Z', message: { role: 'user', content: 'Second helper job' } }) + '\n');
  core.tailAll();
  assert.equal(deltas.length, 2);
  assert.equal(deltas[1].steps.find((x) => x.key === 'tool:toolu_9').status, 'done');
  assert.ok(deltas[1].agents.some((a) => a.id === 'agent-b2'), 'a helper file that appears later is picked up');
  core.tailAll();
  assert.equal(deltas.length, 2, 'nothing new, no update');
  core.stop();
});

test('Codex legacy rollout', () => {
  const core = coreFor(tempCopy());
  core.scan();
  const s = core.open(LEGACY_ID).snapshot();
  golden(GOLD, 'codex-legacy', s);
  assert.equal(s.steps.filter((x) => x.kind === 'you').length, 1, 'the environment block is skipped and the repeated prompt counted once');
  assert.equal(s.steps.filter((x) => x.kind === 'think').length, 1);
  assert.equal(s.steps.filter((x) => x.kind === 'say').length, 1);
  const readme = s.artifacts.find((a) => a.name === 'README.md');
  assert.deepEqual(readme.versions.map((v) => [v.op, v.status]), [['edit', 'done']]);
  const img = s.steps.find((x) => x.sub === 'image-gen');
  assert.equal(img.meta.revisedPrompt, 'A small flat logo of an open book');
  assert.ok(!JSON.stringify(s).includes('iVBORw0KGgo'), 'the base64 image is not kept in memory');
  assert.equal(s.run.stats.modelCalls, 1);
  core.stop();
});

test('Codex paginated rollout', () => {
  const core = coreFor(tempCopy());
  core.scan();
  const s = core.open(PAGED_ID).snapshot();
  golden(GOLD, 'codex-paginated', s);
  assert.equal(s.steps.filter((x) => x.kind === 'you').length, 1, 'response_item and user_message copies are ignored in paginated mode');
  assert.equal(s.steps.filter((x) => x.kind === 'say' && x.agent === 'main').length, 1);
  assert.equal(s.run.cwd, 'C:\\work\\chart');
  const read = s.steps.find((x) => x.title === 'Read sales.csv');
  assert.equal(read.sub, 'read');
  assert.equal(read.meta.durationMs, 800);
  assert.equal(s.steps.find((x) => x.tool === 'mcp__krea__generate_image').sub, 'image-gen');
  assert.equal(s.steps.filter((x) => x.kind === 'model-call').length, 2);
  const plot = s.artifacts.find((a) => a.name === 'plot.py');
  assert.deepEqual(plot.versions.map((v) => v.op), ['create', 'edit']);
  const web = s.steps.find((x) => x.sub === 'web');
  assert.equal(web.meta.research.pages[0].domain, 'matplotlib.org');
  assert.equal(s.turns[0].durationMs, 32000);
  const helper = s.agents.find((a) => a.id === '44444444-4444-4444-8444-444444444444');
  assert.equal(helper.name, 'Noether', 'a helper\'s own rollout joins its lead\'s run, with its nickname');
  assert.equal(helper.task, 'Review plot.py for mistakes.');
  assert.ok(s.steps.some((x) => x.agent === helper.id && x.kind === 'say'));
  core.stop();
});

test('Codex history database: lead, helper and live updates', () => {
  const dir = tempCopy();
  const home = path.join(dir, 'codexdb');
  makeCodexDb(home);
  const core = coreFor(dir, { codexHome: home });
  const list = core.scan();
  assert.equal(list.length, 2, 'the helper thread is part of its lead\'s run, not a run of its own');
  const item = list.find((r) => r.id === ROOT);
  assert.equal(item.helpers, 1);
  assert.equal(item.title, 'Landing page');
  assert.equal(item.cwd, 'C:\\work\\site');

  const s = core.open(ROOT).snapshot();
  golden(GOLD, 'codex-db', s);
  const helper = s.agents.find((a) => a.id === HELPER);
  assert.equal(helper.name, 'Darwin');
  assert.equal(helper.task, 'Check index.html for broken markup.');
  assert.equal(helper.state, 'done');
  assert.ok(helper.spawnedBy);
  const img = s.steps.find((x) => x.sub === 'image-gen');
  assert.equal(img.meta.resultBytes, 'iVBORw0KGgo'.length * 50, 'only the size of the stored image is read');
  assert.ok(!JSON.stringify(s).includes('iVBORw0KGgo'));
  assert.equal(s.artifacts.find((a) => a.kind === 'image').versions[0].ref.type, 'image');
  assert.equal(s.steps.find((x) => x.title === 'npm run build').status, 'failed');
  assert.ok(s.run.limits.some((l) => l.code === 'codex-calls'), 'missing per-call tokens are explained, not hidden');
  assert.equal(s.steps.find((x) => x.kind === 'you').meta.images, 1);

  const deltas = [];
  core.on('delta', (id, d) => deltas.push(d));
  codexWrite(home, (hi) => {
    hi.prepare('insert into thread_items (thread_id, turn_id, item_id, rollout_ordinal, created_at_ms, item_json, item_type, updated_at_ordinal, started_at_ms) values (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(ROOT, 'R1', 'x2', 11, T0 + 55000, JSON.stringify({ type: 'commandExecution', id: 'x2', command: 'npm init -y', cwd: 'C:\\work\\site', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null }), 'commandExecution', 11, T0 + 55000);
  });
  core.tailAll();
  assert.equal(deltas.length, 1);
  assert.equal(deltas[0].steps[0].status, 'working');
  codexWrite(home, (hi) => {
    hi.prepare('update thread_items set item_json = ?, updated_at_ordinal = 12, completed_at_ms = ? where item_id = ?')
      .run(JSON.stringify({ type: 'commandExecution', id: 'x2', command: 'npm init -y', cwd: 'C:\\work\\site', status: 'completed', commandActions: [], aggregatedOutput: 'Wrote package.json', exitCode: 0, durationMs: 700 }), T0 + 56000, 'x2');
  });
  core.tailAll();
  assert.equal(deltas.length, 2);
  assert.equal(deltas[1].steps[0].status, 'done', 'an item changed in place updates its step');
  assert.equal(deltas[1].steps[0].output, 'Wrote package.json');

  const raw = core.raw(ROOT, s.steps.find((x) => x.sub === 'image-gen').id);
  assert.equal(raw[0].record.revisedPrompt, 'A calm tidepool at dawn, soft peach sky');
  assert.equal(raw[0].record.result, undefined, 'raw view leaves out the inline image');
  core.stop();
});

test('OTel timing lands on the matching model call; unmatched calls become their own step', () => {
  const core = coreFor(tempCopy());
  core.scan();
  const first = core.open(CLAUDE_ID).snapshot().steps.find((s) => s.kind === 'model-call' && s.meta.requestId);
  assert.ok(first, 'the fixture has a model call with a request id');
  core.close(CLAUDE_ID);
  const end = first.t;
  core.otel = { records: () => [
    { requestId: first.meta.requestId, t: end, durationMs: 4000, ttftMs: 900, costUsd: 0.012, querySource: 'main' },
    { requestId: 'req_extra', t: end, durationMs: 1500, model: 'claude-haiku', querySource: 'web_search_tool', input: 10, output: 5 },
  ] };
  const s = core.open(CLAUDE_ID).snapshot();
  const call = s.steps.find((x) => x.meta.requestId === first.meta.requestId);
  assert.equal(call.t, end - 4000, 'the call now starts when it was sent');
  assert.equal(call.meta.timing, 'measured');
  assert.equal(call.meta.ttftMs, 900);
  const extra = s.steps.find((x) => x.meta.requestId === 'req_extra');
  assert.ok(extra && extra.title.includes('web search tool'));
  core.stop();
});

test('plans kept a piece at a time come out as whole lists', () => {
  const { ClaudeReader } = require('../src/core/claude');
  const r = Object.create(ClaudeReader.prototype);
  const up = (input) => r.planStep('mcp__ccd_turn__update_plan', input, 'main');
  up({ items: [{ content: 'A', status: 'in_progress' }, { content: 'B', status: 'pending' }, { content: 'C', status: 'pending' }] });
  assert.deepEqual(up({ advance: true }).map((x) => x.status), ['completed', 'in_progress', 'pending']);
  assert.deepEqual(up({ done: [2], start: 3 }).map((x) => x.status), ['completed', 'completed', 'in_progress']);
  r.planStep('TaskCreate', { subject: 'Write tests' }, 'h1');
  r.planStep('TaskCreate', { subject: 'Ship' }, 'h1');
  assert.deepEqual(r.planStep('TaskUpdate', { taskId: '1', status: 'completed' }, 'h1'), [{ text: 'Write tests', status: 'completed' }, { text: 'Ship', status: 'pending' }]);
  assert.equal(r.planStep('Read', {}, 'main'), null);
});
