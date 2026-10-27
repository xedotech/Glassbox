// Stand-in for the `claude` CLI, for testing Glassbox without a real account.
// Speaks the same surfaces Glassbox uses: `auth status`, `-p --output-format json`,
// and `-p --input-format stream-json --output-format stream-json` with HTTP hooks.
const fs = require('fs'); const path = require('path'); const http = require('http'); const readline = require('readline');
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const cfgDir = process.env.CLAUDE_CONFIG_DIR;
fs.appendFileSync(path.join(__dirname, 'calls.log'), JSON.stringify(args) + '\n');

if (args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'ada@example.com', subscriptionType: 'max', configDirectory: cfgDir }));
  process.exit(0);
}

if (args.includes('-p') && flag('--output-format') === 'json') {
  let input = ''; process.stdin.on('data', (d) => (input += d)); process.stdin.on('end', () => {
    let result;
    if (/Reply with ONLY one JSON object/.test(input)) {
      result = 'Here you go:\n' + JSON.stringify({"kind": "debugging", "headline": "The rounding change hasn’t fixed the test yet", "plain": "It changed the cart total to add up whole cents instead of adding rounded decimal amounts, then re-ran the cart tests. The test still fails with 10.299999999999999, so a floating-point error is still getting in somewhere.", "goal": "Make the cart total come out exactly right every time, so the test stops failing at random.", "parts": [{"name": "total() in src/cart.ts", "role": "Code being fixed", "detail": "now sums Math.round(price × qty × 100) as whole cents"}, {"name": "tests/cart.test.ts", "role": "Check", "detail": "expects the total to be exactly 10.3"}], "held_constant": [], "measuring": ["Whether the cart test passes"], "status": "finished", "result": "The test still fails: expected 10.3, received 10.299999999999999.", "claims": [{"claim": "Rounding each line as a float caused the flakiness", "verdict": "unverified", "evidence": "plausible, but the test still fails after the change, so the cause isn’t confirmed"}, {"claim": "Summing whole cents fixes the total", "verdict": "contradicted", "evidence": "npm test -- cart → expected 10.3, received 10.299999999999999"}, {"claim": "One assertion still fails", "verdict": "supported", "evidence": "FAIL tests/cart.test.ts ● total › rounds"}], "watch_for": "Where price comes from — if it arrives as a string or an already-rounded float, the error appears before cents are summed."});
    } else result = 'It changed the rounding to sum whole cents, then ran `npm test -- cart`. The run still failed: the test expects 10.3 but got 10.299999999999999, which means one line item is still being turned into a float before it is summed. The next step would be to check where `price` comes from — it is probably a string or already-rounded float.';
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result, session_id: 'x', total_cost_usd: 0.001 }));
  });
  return;
}

// ----- agent mode -----
const sid = flag('--session-id') || flag('--resume');
const cwd = process.cwd();
const proj = path.join(cfgDir, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
fs.mkdirSync(proj, { recursive: true });
const tfile = path.join(proj, sid + '.jsonl');
const settingsFile = flag('--settings') || path.join(cfgDir, 'settings.json');
const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
const hookUrl = settings.hooks && settings.hooks.PreToolUse && settings.hooks.PreToolUse[0].hooks[0].url;
const mode = flag('--permission-mode');
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const line = (o) => fs.appendFileSync(tfile, JSON.stringify({ ...o, sessionId: sid, cwd, timestamp: new Date().toISOString() }) + '\n');
let n = 0;
function hook(ev, extra) {
  return new Promise((resolve) => {
    if (!hookUrl) return resolve(null);
    const u = new URL(hookUrl);
    const body = JSON.stringify({ session_id: sid, transcript_path: tfile, cwd, hook_event_name: ev, permission_mode: mode, ...extra });
    const r = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => {
      let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => { try { resolve(d ? JSON.parse(d) : null); } catch { resolve(null); } });
    });
    r.on('error', () => resolve(null)); r.end(body);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function useTool(name, input, run) {
  const id = `toolu_fake_${++n}`;
  line({ type: 'assistant', message: { id: 'm' + n, role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'tool_use', id, name, input }] } });
  const pre = await hook('PreToolUse', { tool_name: name, tool_input: input, tool_use_id: id });
  if (pre && pre.hookSpecificOutput && pre.hookSpecificOutput.permissionDecision === 'deny') {
    line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: pre.hookSpecificOutput.permissionDecisionReason }] } });
    return { denied: pre.hookSpecificOutput.permissionDecisionReason };
  }
  if (name !== 'Read' && mode === 'default') {
    const pr = await hook('PermissionRequest', { tool_name: name, tool_input: input, tool_use_id: id });
    const ok = pr && pr.hookSpecificOutput && pr.hookSpecificOutput.decision && pr.hookSpecificOutput.decision.behavior === 'allow';
    if (!ok) {
      const msg = (pr && pr.hookSpecificOutput && pr.hookSpecificOutput.decision && pr.hookSpecificOutput.decision.message) || 'Permission denied (no one to ask)';
      line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: msg }] } });
      return { denied: msg };
    }
  }
  await sleep(300);
  const text = run();
  line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] }, toolUseResult: name === 'Bash' ? { stdout: text, stderr: '' } : undefined });
  const post = await hook('PostToolUse', { tool_name: name, tool_input: input, tool_use_id: id, tool_response: {} });
  return { note: post && post.hookSpecificOutput && post.hookSpecificOutput.additionalContext };
}
let turns = 0;
async function turn(prompt) {
  turns += 1;
  out({ type: 'system', subtype: 'init', session_id: sid });
  await hook('UserPromptSubmit', { prompt });
  line({ type: 'user', message: { role: 'user', content: prompt } });
  await sleep(1200);
  const notes = [];
  const note = (r) => { if (r && r.note) { const m = (r.note.match(/"([^"]+)"/) || [])[1] || r.note; notes.push(m); line({ type: 'assistant', message: { id: 'm' + ++n, role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'thinking', thinking: `New message from the user while I work: “${m}”. I'll include that.` }] } }); } };
  const greet = path.join(cwd, 'src', 'greet.js');
  let final;
  if (turns === 1) {
    line({ type: 'assistant', message: { id: 'm' + ++n, role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'thinking', thinking: 'This is a small Node project. I’ll check the README for the expected command, then add src/greet.js and run it to make sure it prints the greeting.' }], usage: { input_tokens: 2100, output_tokens: 180, cache_read_input_tokens: 18000 } } });
    out({ type: 'assistant', message: { content: [] } });
    await sleep(1300);
    note(await useTool('Read', { file_path: path.join(cwd, 'README.md') }, () => fs.readFileSync(path.join(cwd, 'README.md'), 'utf8')));
    await sleep(1100);
    const code = 'const name = process.argv[2] || "Ada"\nconsole.log(`Hello, ${name}! Your recipes are ready.`)\n';
    const a = await useTool('Write', { file_path: greet, content: code }, () => { fs.mkdirSync(path.dirname(greet), { recursive: true }); fs.writeFileSync(greet, code); return 'File created successfully at: ' + greet; });
    note(a);
    await sleep(900);
    const b = await useTool('Bash', { command: 'node src/greet.js Ada', description: 'Run the greeting script' }, () => 'Hello, Ada! Your recipes are ready.');
    note(b);
    final = a.denied ? `I couldn't create the file: ${a.denied}` : 'Added `src/greet.js` and ran it: it prints **“Hello, Ada! Your recipes are ready.”**';
  } else {
    line({ type: 'assistant', message: { id: 'm' + ++n, role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'thinking', thinking: `Follow-up: “${prompt}”. I'll make the greeting depend on the time of day and run it again.` }], usage: { input_tokens: 2600, output_tokens: 150, cache_read_input_tokens: 22000 } } });
    await sleep(1300);
    const old = 'console.log(`Hello, ${name}! Your recipes are ready.`)';
    const nu = 'const h = new Date().getHours()\nconst part = h < 12 ? "morning" : h < 18 ? "afternoon" : "evening"\nconsole.log(`Good ${part}, ${name}! Your recipes are ready.`)';
    const a = await useTool('Edit', { file_path: greet, old_string: old, new_string: nu }, () => { fs.writeFileSync(greet, fs.readFileSync(greet, 'utf8').replace(old, nu)); return 'The file has been updated.'; });
    note(a);
    await sleep(900);
    const b = await useTool('Bash', { command: 'node src/greet.js Ada', description: 'Run it again' }, () => 'Good evening, Ada! Your recipes are ready.');
    note(b);
    final = 'Done — it now says **good morning / afternoon / evening** depending on the time.';
  }
  if (notes.length) final += ` Noted your message: “${notes.join(' / ')}”.`;
  const stop = await hook('Stop', { stop_hook_active: false, last_assistant_message: final });
  if (stop && stop.decision === 'block') final += ' (I picked up your last message too.)';
  line({ type: 'assistant', message: { id: 'm' + ++n, role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: final }] } });
  out({ type: 'result', subtype: 'success', is_error: false, result: final, session_id: sid, total_cost_usd: 0.01, num_turns: 3 });
}
hook('SessionStart', { source: flag('--resume') ? 'resume' : 'startup' });
const rl = readline.createInterface({ input: process.stdin });
let chain = Promise.resolve();
rl.on('line', (l) => {
  let m; try { m = JSON.parse(l); } catch { return; }
  if (m.type !== 'user') return;
  const c = m.message && m.message.content;
  const text = Array.isArray(c) ? c.map((x) => x.text).join('') : c;
  chain = chain.then(() => turn(text));
});
rl.on('close', () => chain.then(() => hook('SessionEnd', { reason: 'other' })).then(() => process.exit(0)));
