// Plays a Claude Code session someone started in their own terminal (not from Glassbox).
// It writes the same transcript Claude Code writes and calls the hooks Live control installed,
// so Glassbox can pause it, block a step, message it and answer its permission prompt.
const fs = require('fs'); const path = require('path'); const http = require('http'); const crypto = require('crypto');
const cfg = process.env.CLAUDE_CONFIG_DIR_LINUX;
const cwd = 'C:\\Users\\ada\\projects\\budget-tracker';
const sid = crypto.randomUUID();
const dir = path.join(cfg, 'projects', 'C--Users-ada-projects-budget-tracker');
fs.mkdirSync(dir, { recursive: true });
const tfile = path.join(dir, sid + '.jsonl');
const settings = JSON.parse(fs.readFileSync(path.join(cfg, 'settings.json'), 'utf8'));
const url = new URL(settings.hooks.PreToolUse.find((g) => g.hooks.some((h) => h.url)).hooks.find((h) => h.url).url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const line = (o) => fs.appendFileSync(tfile, JSON.stringify({ ...o, sessionId: sid, cwd, uuid: crypto.randomUUID(), gitBranch: 'feat/monthly-totals', timestamp: new Date().toISOString() }) + '\n');
const hook = (ev, extra) => new Promise((resolve) => {
  const body = JSON.stringify({ session_id: sid, transcript_path: 'C:\\Users\\ada\\.claude\\projects\\C--Users-ada-projects-budget-tracker\\' + sid + '.jsonl', cwd, hook_event_name: ev, permission_mode: 'default', ...extra });
  const r = http.request({ host: url.hostname, port: url.port, path: url.pathname + url.search, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => {
    let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => { try { resolve(d ? JSON.parse(d) : null); } catch { resolve(null); } });
  });
  r.on('error', () => resolve(null)); r.end(body);
});
const think = (text) => line({ type: 'assistant', message: { id: 'm' + ++n, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'thinking', thinking: text }], usage: { input_tokens: 1200 + n * 90, cache_read_input_tokens: 30000 + n * 1500, output_tokens: 160 + n * 12 } } });
const say = (text) => line({ type: 'assistant', message: { id: 'm' + ++n, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }] } });
const notes = [];
async function tool(name, input, result, { ask = false, tur, took = 900 } = {}) {
  const id = 'toolu_term_' + ++n;
  line({ type: 'assistant', message: { id: 'm' + n, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id, name, input }] } });
  const pre = await hook('PreToolUse', { tool_name: name, tool_input: input, tool_use_id: id });
  const denied = pre && pre.hookSpecificOutput && pre.hookSpecificOutput.permissionDecision === 'deny' && pre.hookSpecificOutput.permissionDecisionReason;
  if (denied) {
    line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: denied }] } });
    await sleep(900);
    const said = (denied.match(/"([^"]+)"/) || [])[1];
    think(said ? `The user blocked that and said: “${said}”. I'll leave the existing chart code alone and add a separate summary table instead.` : 'The user blocked that step, so I will take a different approach.');
    return false;
  }
  if (ask) {
    const pr = await hook('PermissionRequest', { tool_name: name, tool_input: input, tool_use_id: id });
    const dec = pr && pr.hookSpecificOutput && pr.hookSpecificOutput.decision;
    if (!dec || dec.behavior !== 'allow') {
      line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: (dec && dec.message) || 'Permission denied' }] } });
      return false;
    }
  }
  await sleep(took);
  line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: result }] }, toolUseResult: tur });
  const post = await hook('PostToolUse', { tool_name: name, tool_input: input, tool_use_id: id, tool_response: {} });
  const note = post && post.hookSpecificOutput && post.hookSpecificOutput.additionalContext;
  if (note) {
    const said = (note.match(/"([^"]+)"/) || [])[1] || note;
    notes.push(said);
    await sleep(700);
    think(`New message from the user while I work: “${said}”. I'll include that.`);
  }
  return true;
}
const f = (p) => cwd + '\\' + p;
(async () => {
  await hook('SessionStart', { source: 'startup' });
  const prompt = 'Add monthly totals per category to the budget tracker and show them on the dashboard.';
  await hook('UserPromptSubmit', { prompt });
  line({ type: 'user', message: { role: 'user', content: prompt } });
  await sleep(1500);
  think('I need to see how transactions are stored and how the dashboard is rendered. Then I can add a monthly aggregation and display it.');
  await sleep(1400);
  await tool('Read', { file_path: f('budget\\db.py') }, '     1→import sqlite3\n     2→def transactions(conn):\n     3→    return conn.execute("SELECT date, category, amount FROM tx").fetchall()', { took: 500 });
  await sleep(900);
  await tool('Grep', { pattern: 'category', path: cwd }, 'budget\\db.py:3:    return conn.execute("SELECT date, category, amount FROM tx")\ntemplates\\dashboard.html:22:  {% for c in categories %}', { took: 400 });
  await sleep(1600);
  think('I’ll add monthly_totals() that groups by strftime("%Y-%m", date) and category, then render it on the dashboard as a small table and a stacked bar chart.');
  await sleep(1500);
  await tool('Edit', { file_path: f('budget\\db.py'), old_string: '    return conn.execute("SELECT date, category, amount FROM tx").fetchall()', new_string: '    return conn.execute("SELECT date, category, amount FROM tx").fetchall()\n\ndef monthly_totals(conn):\n    return conn.execute(\n        "SELECT strftime(\'%Y-%m\', date) AS month, category, ROUND(SUM(amount), 2) "\n        "FROM tx GROUP BY month, category ORDER BY month"\n    ).fetchall()' }, 'The file has been updated.', { took: 500 });
  await sleep(4500);
  const chartOk = await tool('Edit', { file_path: f('budget\\charts.py'), old_string: 'def spending_chart(rows):', new_string: 'def spending_chart(rows, stacked=True):' }, 'The file has been updated.', { took: 500 });
  await sleep(1300);
  if (!chartOk) {
    await tool('Write', { file_path: f('templates\\_monthly_table.html'), content: '<table class="monthly">\n  {% for month, category, total in monthly %}\n  <tr><td>{{ month }}</td><td>{{ category }}</td><td>{{ total }}</td></tr>\n  {% endfor %}\n</table>' }, 'File created successfully.', { took: 500 });
    await sleep(1200);
  }
  await tool('Bash', { command: 'python -m pytest -q', description: 'Run the tests' }, '........                                                    [100%]\n8 passed in 0.41s', { tur: { stdout: '........                                                    [100%]\n8 passed in 0.41s', stderr: '' }, took: 1800 });
  await sleep(1400);
  await tool('Bash', { command: 'git commit -am "Add monthly category totals to the dashboard"', description: 'Commit the change' }, '[feat/monthly-totals 4e1a2bd] Add monthly category totals to the dashboard\n 3 files changed, 21 insertions(+)', { ask: true, tur: { stdout: '[feat/monthly-totals 4e1a2bd] Add monthly category totals to the dashboard\n 3 files changed, 21 insertions(+)', stderr: '' }, took: 700 });
  await sleep(1200);
  let final = `Added **monthly totals per category**: \`monthly_totals()\` in budget/db.py and a monthly table on the dashboard. Tests pass (8/8) and the change is committed.${notes.length ? ` Also handled your note: “${notes.join(' / ')}”.` : ''}`;
  const stop = await hook('Stop', { stop_hook_active: false, last_assistant_message: final });
  if (stop && stop.decision === 'block') {
    const said = (stop.reason.match(/"([^"]+)"/) || [])[1] || 'your message';
    think(`Before finishing, the user asked: “${said}”. Doing that now.`);
    await sleep(1200);
    await tool('Edit', { file_path: f('templates\\dashboard.html'), old_string: '<h2>Spending</h2>', new_string: '<h2>Spending</h2>\n<a href="/export/monthly.csv">Download CSV</a>' }, 'The file has been updated.', { took: 500 });
    final += ' Also added a CSV download link above the chart, as you asked.';
    await hook('Stop', { stop_hook_active: true, last_assistant_message: final });
  }
  say(final);
  await sleep(500);
})();
