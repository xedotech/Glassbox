'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Writable } = require('node:stream');
const { Agents } = require('../src/agents');

function harness() {
  const states = [], events = [];
  const agents = new Agents({ broadcast: (...v) => events.push(v), control: { setLive: (...v) => states.push(v) } });
  return { agents, states, events };
}

test('Codex follow-ups await acceptance and propagate a rejected message', async () => {
  const { agents, events } = harness();
  let accept;
  const launch = { agent: 'codex', state: 'idle', proc: {}, app: { say: () => new Promise((r) => { accept = r; }) } };
  agents.launched.set('fixture', launch);
  const sending = agents.followUp('fixture', 'A follow-up');
  assert.equal(launch.state, 'idle');
  assert.equal(events.length, 0);
  accept({ accepted: true });
  assert.equal(await sending, true);
  assert.equal(launch.state, 'working');
  launch.state = 'idle';
  launch.app.say = async () => { throw new Error('connection lost'); };
  await assert.rejects(agents.followUp('fixture', 'retry'), (e) => e.userFacing && /did not accept.*connection lost/.test(e.message));
  assert.equal(launch.state, 'idle');
});

test('Claude message writes report a closed pipe or failed write instead of success', async () => {
  const { agents } = harness();
  await assert.rejects(agents.sendUserMessage({ proc: null }, 'fixture', 'text'), /connection closed/);
  const failed = new Writable({ write(_chunk, _encoding, done) { done(new Error('pipe failed')); } });
  failed.on('error', () => {});
  await assert.rejects(agents.sendUserMessage({ proc: { stdin: failed } }, 'fixture', 'text'), /Couldn’t send/);
  let received = '';
  const good = new Writable({ write(chunk, _encoding, done) { received += chunk; done(); } });
  assert.equal(await agents.sendUserMessage({ proc: { stdin: good } }, 'fixture', 'hello'), true);
  const record = JSON.parse(received);
  assert.equal(record.message.content[0].text, 'hello');
  assert.equal(record.session_id, 'fixture');
});

test('A missing agent cannot accept a follow-up', async () => {
  const { agents } = harness();
  await assert.rejects(agents.followUp('missing', 'hello'), (e) => e.userFacing && /no longer connected/.test(e.message));
});
