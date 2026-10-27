'use strict';
// Merges every surface recorded during the Claude Code probe into one timeline, keyed by tool_use_id,
// and measures the delays between them. Writes claude-timeline.md next to this file.
const fs = require('fs'), path = require('path'), os = require('os');
const D = __dirname;
const R = (f) => { try { return fs.readFileSync(path.join(D, f), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const attr = (a) => Object.fromEntries((a || []).map((x) => [x.key, x.value.stringValue ?? x.value.intValue ?? x.value.doubleValue ?? x.value.boolValue]));
const nano = (n) => Number(BigInt(n) / 1000000n);

const ev = []; // {t, src, what, id, agent}
const add = (t, src, what, id = null, agent = null, extra = '') => t && ev.push({ t, src, what, id, agent, extra });

// 1. transcript (main + subagents)
const proj = path.join(os.homedir(), '.claude', 'projects', 'C--Users-THIS-PC-Desktop-Glassbox-research-live-probe-claude');
const files = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.jsonl')) files.push(p); } };
walk(proj);
const main = files.filter((f) => !/subagents/.test(f)).map((f) => [f, fs.statSync(f).mtimeMs]).sort((a, b) => b[1] - a[1])[0][0];
const sid = path.basename(main, '.jsonl');
const tfiles = files.filter((f) => f === main || f.includes(sid));
let entries = 0;
for (const f of tfiles) {
  const sub = /subagents/.test(f);
  for (const l of fs.readFileSync(f, 'utf8').trim().split('\n')) {
    const o = JSON.parse(l); entries++;
    const t = Date.parse(o.timestamp);
    if (!t) continue;
    const c = o.message && Array.isArray(o.message.content) ? o.message.content : [];
    for (const b of c) {
      if (b.type === 'tool_use') add(t, 'transcript', `tool_use ${b.name}`, b.id, sub ? 'helper' : 'main');
      if (b.type === 'tool_result') add(t, 'transcript', 'tool_result', b.tool_use_id, sub ? 'helper' : 'main');
      if (b.type === 'thinking') add(t, 'transcript', `thinking (${(b.thinking || '').length} chars)`, null, sub ? 'helper' : 'main');
      if (b.type === 'text' && o.type === 'assistant') add(t, 'transcript', 'text', null, sub ? 'helper' : 'main');
    }
    if (o.type === 'file-history-snapshot') add(Date.parse(o.snapshot && o.snapshot.timestamp) || t, 'transcript', `file-history-snapshot (${Object.keys(o.snapshot.trackedFileBackups || {}).length} files)`);
    if (o.type === 'file-history-delta') add(t, 'transcript', 'file-history-delta');
    if (o.type === 'api-request') add(t, 'transcript', `api-request ${o.querySource || ''}`);
  }
}

// 2. hooks
for (const h of R('claude-hooks.jsonl')) add(h.t, 'hook', h.event + (h.payload.tool_name ? ' ' + h.payload.tool_name : ''), h.payload.tool_use_id || null, h.payload.agent_id ? 'helper' : 'main');

// 3. OTel logs + spans
let calls = [];
for (const o of R('otel.jsonl')) {
  for (const rl of o.json.resourceLogs || []) for (const sl of rl.scopeLogs || []) for (const r of sl.logRecords || []) {
    const a = attr(r.attributes); const n = a['event.name'];
    if (!['api_request', 'tool_result', 'tool_decision', 'user_prompt', 'subagent_completed', 'assistant_response'].includes(n)) continue;
    const t = Date.parse(a['event.timestamp']) || nano(r.timeUnixNano);
    add(t, 'otel-log', n + (a.tool_name ? ' ' + a.tool_name : '') + (n === 'api_request' ? ` ${a.model} ${a.duration_ms}ms in=${a.input_tokens} out=${a.output_tokens} cacheR=${a.cache_read_tokens} src=${a.query_source}` : ''), a.tool_use_id || null, a['agent.name'] || a.agent_id || null, '', );
    if (n === 'api_request') calls.push({ t, a, export: o.t });
  }
  for (const rs of o.json.resourceSpans || []) for (const ss of rs.scopeSpans || []) for (const s of ss.spans || []) {
    const a = attr(s.attributes); const st = nano(s.startTimeUnixNano), en = nano(s.endTimeUnixNano);
    add(st, 'otel-span', `${s.name} start (${en - st} ms)`, a.tool_use_id || a['tool.use_id'] || null);
  }
}

// 4. files written
for (const f of R('files.jsonl')) if (f.probe === 'probe-claude') add(f.t, 'file', `${f.kind} ${f.name} ${f.size}B #${f.hash}`);

ev.sort((a, b) => a.t - b.t);
const t0 = ev[0].t;
const L = [];
L.push('# Claude Code probe: merged timeline', '', `Session ${sid}, ${tfiles.length} transcript files, ${entries} entries. Times in ms from the first event.`, '');
L.push('| +ms | surface | what | tool_use_id | agent |', '|---|---|---|---|---|');
for (const e of ev) L.push(`| ${e.t - t0} | ${e.src} | ${e.what} | ${e.id ? e.id.slice(-8) : ''} | ${e.agent || ''} |`);

// Per-tool delays
const byId = {};
for (const e of ev) if (e.id) (byId[e.id] = byId[e.id] || []).push(e);
const fileEvents = ev.filter((e) => e.src === 'file');
L.push('', '## Per tool call', '', '| tool | transcript tool_use → PreToolUse hook | PreToolUse → PostToolUse | PostToolUse → transcript tool_result | PreToolUse → first file change after it |', '|---|---|---|---|---|');
const lat = { useToPre: [], preToPost: [], postToResult: [], preToFile: [] };
for (const [id, es] of Object.entries(byId)) {
  const f = (p) => es.find(p);
  const use = f((e) => e.src === 'transcript' && e.what.startsWith('tool_use'));
  const pre = f((e) => e.src === 'hook' && e.what.startsWith('PreToolUse'));
  const post = f((e) => e.src === 'hook' && e.what.startsWith('PostToolUse'));
  const res = f((e) => e.src === 'transcript' && e.what === 'tool_result');
  if (!use) continue;
  const name = use.what.replace('tool_use ', '');
  const file = pre && /Write|Edit/.test(name) ? fileEvents.find((x) => x.t >= pre.t) : null;
  const d = (a, b) => (a && b ? b.t - a.t : '');
  if (use && pre) lat.useToPre.push(pre.t - use.t);
  if (pre && post) lat.preToPost.push(post.t - pre.t);
  if (post && res) lat.postToResult.push(res.t - post.t);
  if (pre && file) lat.preToFile.push(file.t - pre.t);
  L.push(`| ${name} (${use.agent}) | ${d(use, pre)} | ${d(pre, post)} | ${d(post, res)} | ${file ? file.t - pre.t : ''} |`);
}
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
L.push('', `Medians: tool_use→PreToolUse ${med(lat.useToPre)} ms; PreToolUse→PostToolUse ${med(lat.preToPost)} ms; PostToolUse→tool_result ${med(lat.postToResult)} ms; PreToolUse→file change ${med(lat.preToFile)} ms.`);
L.push('', '## Model calls (OTel api_request)', '', '| +ms | model | duration ms | input | output | cache read | cache write | cost | source | agent | exported after ms |', '|---|---|---|---|---|---|---|---|---|---|---|');
for (const c of calls) L.push(`| ${c.t - t0} | ${c.a.model} | ${c.a.duration_ms} | ${c.a.input_tokens} | ${c.a.output_tokens} | ${c.a.cache_read_tokens} | ${c.a.cache_creation_tokens} | ${c.a.cost_usd} | ${c.a.query_source} | ${c.a['agent.name'] || ''} | ${c.export - c.t} |`);
L.push('', 'api_request attribute keys: ' + (calls[0] ? Object.keys(calls[0].a).join(', ') : '(none)'));
fs.writeFileSync(path.join(D, 'claude-timeline.md'), L.join('\n'));
console.log(L.slice(-30).join('\n'));
