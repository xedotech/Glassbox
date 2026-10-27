// Plays the part of Claude Code: sends the same HTTP hook requests it would, and checks Glassbox's answers.
const http = require('http'); const fs = require('fs');
const SP = process.argv[2]; const token = fs.readFileSync(SP + '/token', 'utf8').trim();
const cfg = JSON.parse(fs.readFileSync(SP + '/gbdata/config.json', 'utf8'));
function req(path, body, headers = {}, opts = {}) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body || {});
    const r = http.request({ host: '127.0.0.1', port: 4377, path, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), ...headers } }, (res) => {
      let out = ''; res.on('data', (d) => out += d); res.on('end', () => resolve({ code: res.statusCode, body: out ? JSON.parse(out) : null }));
    });
    r.on('error', reject); if (opts.onReq) opts.onReq(r); r.end(data);
  });
}
const T = { 'x-glassbox-token': token };
const api = (p, b) => req(p, b, T).then((r) => r.body);
const get = (p) => new Promise((res) => http.get({ host: '127.0.0.1', port: 4377, path: p, headers: T }, (r) => { let o = ''; r.on('data', (d) => o += d); r.on('end', () => res(JSON.parse(o))); }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SID = '7c5dcf5d-1111-4a4a-9b9b-222233334444';
const base = { session_id: SID, transcript_path: '/x.jsonl', cwd: '/home/ada/projects/shop-api', permission_mode: 'default' };
let fail = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
(async () => {
  let s = await api('/api/livecontrol', { on: true });
  ok(s.liveControl === true, 'live control turned on');
  const settings = JSON.parse(fs.readFileSync(SP + '/fx/home/.claude/settings.json', 'utf8'));
  ok(settings.model === 'opus' && settings.permissions.allow[0] === 'Bash(npm test *)', 'other settings kept');
  ok(settings.hooks.PostToolUse.some((g) => g.hooks.some((h) => h.command === 'prettier --write')), 'user hook kept');
  const pre = settings.hooks.PreToolUse.flatMap((g) => g.hooks).find((h) => h.command && h.command.includes('--glassbox-hook'));
  ok(!!pre && pre.type === 'command', 'command hook installed: ' + (pre && pre.command));
  const url = 'http://127.0.0.1:4377/glassbox-hook?k=' + cfg.hookKey; // where the hook command forwards to
  ok(fs.existsSync(SP + '/fx/home/.claude/settings.json.before-glassbox'), 'backup written');
  const hookPath = url.replace('http://127.0.0.1:4377', '');
  const hook = (b, opts) => req(hookPath, { ...base, ...b }, {}, opts);

  let r = await req('/glassbox-hook?k=wrong', { ...base, hook_event_name: 'PreToolUse' });
  ok(r.code === 403, 'wrong hook key rejected');
  r = await hook({ hook_event_name: 'SessionStart', source: 'startup' }); ok(r.code === 200 && r.body === null, 'SessionStart → empty');
  r = await hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_use_id: 'tu1' });
  ok(r.code === 200 && r.body === null, 'PreToolUse (not paused) → empty, normal permission flow');

  // pause → the next action is held until allowed
  await api('/api/control', { sid: SID, action: 'pause' });
  let t0 = Date.now();
  const held = hook({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: '/home/ada/projects/shop-api/src/cart.ts', old_string: 'a', new_string: 'b' }, tool_use_id: 'tu2' });
  await sleep(400);
  let sess = await get('/api/steer?id=' + SID);
  ok(sess.control.paused && sess.control.pending.length === 1 && sess.control.pending[0].title === 'Edit cart.ts', 'held action visible as pending: ' + JSON.stringify(sess.control.pending.map((p) => p.title)));
  ok(sess.live.state === 'held', 'live state is held');
  await api('/api/decide', { sid: SID, key: 'tu2', decision: 'allow' });
  r = await held; ok(r.body === null && Date.now() - t0 >= 400, 'allowed → hook returns empty after the wait');

  // still paused: block with a note
  const held2 = hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf build' }, tool_use_id: 'tu3' });
  await sleep(200);
  await api('/api/decide', { sid: SID, key: 'tu3', decision: 'block', note: 'keep the build folder' });
  r = await held2;
  ok(r.body && r.body.hookSpecificOutput.permissionDecision === 'deny' && /keep the build folder/.test(r.body.hookSpecificOutput.permissionDecisionReason), 'blocked → deny with your note: ' + (r.body && r.body.hookSpecificOutput.permissionDecisionReason));

  // step: one goes through, stays paused
  const held3 = hook({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: '/a' }, tool_use_id: 'tu4' });
  await sleep(200);
  await api('/api/control', { sid: SID, action: 'step' });
  r = await held3; sess = await get('/api/steer?id=' + SID);
  ok(r.body === null && sess.control.paused, 'step lets one action through and stays paused');

  // duplicate hook calls for the same tool (global + launch settings) share one decision
  const d1 = hook({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: '/b' }, tool_use_id: 'tu5' });
  const d2 = hook({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: '/b' }, tool_use_id: 'tu5' });
  await sleep(200); sess = await get('/api/steer?id=' + SID);
  ok(sess.control.pending.length === 1, 'duplicate calls → one pending item');
  await api('/api/control', { sid: SID, action: 'resume' });
  const [x1, x2] = await Promise.all([d1, d2]); ok(x1.body === null && x2.body === null, 'resume releases all held calls');

  // aborted request (agent killed) clears its pending item
  await api('/api/control', { sid: SID, action: 'pause' });
  let cr; const p = hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'sleep 1' }, tool_use_id: 'tu6' }, { onReq: (q) => { cr = q; } }).catch(() => 'aborted');
  await sleep(250); cr.destroy(); await p; await sleep(250);
  sess = await get('/api/steer?id=' + SID);
  ok(sess.control.pending.length === 0, 'aborted hook call removes the pending item');
  await api('/api/control', { sid: SID, action: 'resume' });

  // auto-pause triggers
  await api('/api/control', { sid: SID, action: 'autopause', cats: ['run', 'bogus'] });
  sess = await get('/api/steer?id=' + SID);
  ok(JSON.stringify(sess.control.autoPause) === '["run"]', 'auto-pause before commands set (unknown kinds dropped): ' + JSON.stringify(sess.control.autoPause));
  r = await hook({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: '/c' }, tool_use_id: 'tu20' });
  ok(r.body === null, 'auto-pause on commands: a read goes straight through');
  const ap = hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'make deploy' }, tool_use_id: 'tu21' });
  await sleep(200); sess = await get('/api/steer?id=' + SID);
  ok(sess.control.pending.length === 1 && sess.control.pending[0].reason === 'auto' && sess.control.pending[0].cat === 'run' && !sess.control.paused, 'a command is held automatically (reason auto, session not paused)');
  ok(sess.live.state === 'held' && /Auto-paused before/.test(sess.live.note || ''), 'live line says auto-paused: ' + (sess.live && sess.live.note));
  await api('/api/decide', { sid: SID, key: 'tu21', decision: 'allow' });
  r = await ap; ok(r.body === null, 'allowed → the command goes ahead');
  await api('/api/control', { sid: SID, action: 'autopause', cats: ['any'] });
  const ap2 = hook({ hook_event_name: 'PreToolUse', tool_name: 'Grep', tool_input: { pattern: 'TODO' }, tool_use_id: 'tu22' });
  await sleep(200); sess = await get('/api/steer?id=' + SID);
  ok(sess.control.pending.length === 1, 'auto-pause before every action holds even a search');
  await api('/api/decide', { sid: SID, key: 'tu22', decision: 'block', note: 'no need to search' });
  r = await ap2; ok(r.body && r.body.hookSpecificOutput.permissionDecision === 'deny' && /no need to search/.test(r.body.hookSpecificOutput.permissionDecisionReason), 'blocking an auto-paused action → deny with note');
  await api('/api/control', { sid: SID, action: 'autopause', cats: [] });
  r = await hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_use_id: 'tu23' });
  ok(r.body === null, 'auto-pause off → nothing held');

  // messages
  await api('/api/message', { sid: SID, text: 'also update the changelog', mode: 'next' });
  r = await hook({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: {}, tool_use_id: 'tu7', tool_response: {} });
  ok(r.body && /also update the changelog/.test(r.body.hookSpecificOutput.additionalContext) && r.body.hookSpecificOutput.hookEventName === 'PostToolUse', 'message delivered as additionalContext after the next action');
  r = await hook({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: {}, tool_use_id: 'tu8' });
  ok(r.body === null, 'delivered only once');
  await api('/api/message', { sid: SID, text: 'stop, use pnpm not npm', mode: 'redirect' });
  r = await hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm i' }, tool_use_id: 'tu9' });
  ok(r.body && r.body.hookSpecificOutput.permissionDecision === 'deny' && /pnpm/.test(r.body.hookSpecificOutput.permissionDecisionReason), 'redirect blocks the next action with your message');
  await api('/api/message', { sid: SID, text: 'before you finish, run the linter', mode: 'next' });
  r = await hook({ hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'Done.' });
  ok(r.body && r.body.decision === 'block' && /linter/.test(r.body.reason), 'queued message keeps it going at Stop');
  r = await hook({ hook_event_name: 'Stop', stop_hook_active: true });
  ok(r.body === null, 'next Stop is allowed');

  // permission prompts answered in Glassbox
  r = await hook({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'git push' }, tool_use_id: 'tu10' });
  ok(r.body === null, 'PermissionRequest left to the terminal by default');
  await api('/api/settings', { answerPromptsHere: true });
  const pr = hook({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'git push' }, tool_use_id: 'tu11' });
  await sleep(200); sess = await get('/api/steer?id=' + SID);
  ok(sess.control.pending.length === 1 && sess.control.pending[0].kind === 'permission', 'permission prompt shown in Glassbox');
  await api('/api/decide', { sid: SID, key: 'tu11', decision: 'allow' });
  r = await pr; ok(r.body && r.body.hookSpecificOutput.decision.behavior === 'allow', 'Allow → behavior allow');
  const pr2 = hook({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'git push --force' }, tool_use_id: 'tu12' });
  await sleep(150); await api('/api/decide', { sid: SID, key: 'tu12', decision: 'block', note: 'never force push' });
  r = await pr2; ok(r.body && r.body.hookSpecificOutput.decision.behavior === 'deny' && /never force push/.test(r.body.hookSpecificOutput.decision.message), 'Block → behavior deny with message');
  await api('/api/settings', { answerPromptsHere: false });

  // UI auth: no token → refused; foreign Host header → refused
  const noTok = await req('/api/control', { sid: SID, action: 'pause' }); ok(noTok.code === 401, 'API without token refused');
  const badHost = await req('/api/state', {}, { ...T, host: 'evil.example:4377' }); ok(badHost.code === 403, 'foreign Host header refused');

  s = await api('/api/livecontrol', { on: false });
  const after = JSON.parse(fs.readFileSync(SP + '/fx/home/.claude/settings.json', 'utf8'));
  ok(!s.liveControl && !JSON.stringify(after).includes('glassbox-hook') && after.hooks.PostToolUse[0].hooks[0].command === 'prettier --write' && after.model === 'opus', 'turning off removes only Glassbox entries');
  console.log(fail ? `${fail} FAILED` : 'ALL PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
