'use strict';
// Look at the data core from a terminal, without the app:
//   node src/core/cli.js list [source]          runs on this computer, newest first
//   node src/core/cli.js show <id> [n]          a run's agents, artifacts and first n steps
//   node src/core/cli.js raw <id> <stepId>      the original records behind one step
//   node src/core/cli.js check                  open every run and report problems
process.removeAllListeners('warning');
const { Core } = require('./index');
const { oneLine } = require('../util');

const [cmd = 'list', a1, a2] = process.argv.slice(2);
const core = new Core();
const t0 = Date.now();
const runs = core.scan();
const time = (t) => (t ? new Date(t).toISOString().replace('T', ' ').slice(0, 19) : '—');

if (cmd === 'list') {
  for (const r of runs.filter((x) => !a1 || x.source === a1)) {
    console.log(`${r.live ? '●' : ' '} ${time(r.updatedAt)}  ${r.source.padEnd(11)} ${r.id.slice(0, 8)}  ${oneLine(r.title || r.firstPrompt || '(no title)', 70).padEnd(70)}  ${r.helpers ? r.helpers + ' helpers' : ''}`);
  }
  console.log(`\n${runs.length} runs, listed in ${Date.now() - t0} ms`);
} else if (cmd === 'show') {
  const id = (runs.find((r) => r.id.startsWith(a1)) || {}).id;
  const t1 = Date.now();
  const b = id && core.open(id);
  if (!b) { console.log('No run with that id.'); process.exit(1); }
  const s = b.snapshot();
  console.log(`${s.run.source} ${s.run.id}  opened in ${Date.now() - t1} ms`);
  console.log(`title: ${s.run.title || s.run.aiTitle || '—'}\nfolder: ${s.run.cwd || '—'}\nmodels: ${s.run.models.join(', ')}\nstats: ${JSON.stringify(s.run.stats)}`);
  if (s.run.limits.length) console.log('cannot show:', s.run.limits.map((l) => l.text).join(' / '));
  if (Object.keys(s.run.unknown).length) console.log('unknown records:', JSON.stringify(s.run.unknown));
  console.log('\nagents:');
  for (const a of s.agents) console.log(`  [${a.mark}] ${a.kind.padEnd(6)} ${String(a.name).padEnd(22)} ${a.model || ''} ${a.effort || ''} ${a.state}${a.spawnedBy ? ' ← ' + a.spawnedBy : ''}`);
  console.log(`\nartifacts (${s.artifacts.length}):`);
  for (const a of s.artifacts.slice(0, 30)) console.log(`  ${a.id} ${a.kind.padEnd(6)} ${a.name.padEnd(30)} ${a.versions.map((v) => (v.before ? 'b' : 'v' + v.n) + ':' + v.op).join(' ')}`);
  const n = +a2 || 60;
  console.log(`\nsteps (${s.steps.length}, first ${n}):`);
  for (const st of s.steps.slice(0, n)) console.log(`  ${st.id.padEnd(6)} ${time(st.t).slice(11)} ${(st.kind + (st.sub ? '/' + st.sub : '')).padEnd(20)} ${st.agent.slice(0, 10).padEnd(10)} ${st.status.padEnd(8)} ${oneLine(st.title, 90)}`);
  console.log(`\nlinks: ${s.links.length}  turns: ${s.turns.length}`);
} else if (cmd === 'raw') {
  const id = (runs.find((r) => r.id.startsWith(a1)) || {}).id;
  core.open(id);
  console.log(JSON.stringify(core.raw(id, a2), null, 2).slice(0, 8000));
} else if (cmd === 'check') {
  let total = 0, steps = 0, worst = 0;
  const unknown = {}, problems = [];
  for (const r of runs) {
    const t1 = Date.now();
    try {
      const b = core.open(r.id);
      const s = b.snapshot();
      const ms = Date.now() - t1; worst = Math.max(worst, ms);
      total++; steps += s.steps.length;
      for (const [k, v] of Object.entries(s.run.unknown)) unknown[k] = (unknown[k] || 0) + v;
      if (!s.steps.length && !s.run.limits.some((l) => /missing|cleaned/.test(l.code))) problems.push(`${r.id.slice(0, 8)} ${r.source}: no steps`);
      const orphan = s.steps.filter((x) => x.kind === 'tool' && x.meta.noResult).length;
      if (orphan > 5) problems.push(`${r.id.slice(0, 8)} ${r.source}: ${orphan} tool steps without a recorded result`);
      console.log(`${r.source.padEnd(11)} ${r.id.slice(0, 8)} ${String(s.steps.length).padStart(6)} steps ${String(s.agents.length).padStart(3)} agents ${String(s.artifacts.length).padStart(4)} artifacts ${String(ms).padStart(5)} ms`);
      core.close(r.id);
    } catch (e) { problems.push(`${r.id.slice(0, 8)} ${r.source}: ${e.stack.split('\n').slice(0, 3).join(' | ')}`); }
  }
  console.log(`\n${total} runs, ${steps} steps, slowest open ${worst} ms, total ${Date.now() - t0} ms`);
  console.log('unknown record types:', JSON.stringify(unknown));
  console.log(problems.length ? 'problems:\n  ' + problems.join('\n  ') : 'no problems');
}
core.stop();
