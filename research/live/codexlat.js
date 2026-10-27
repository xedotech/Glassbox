const { DatabaseSync } = require('node:sqlite'); const fs = require('fs');
const id = process.argv[2], sub = process.argv[3] || 'probe-codex';
const hi = new DatabaseSync(process.env.USERPROFILE + '/.codex/thread_history_1.sqlite', { readOnly: true });
const items = hi.prepare("select item_type, started_at_ms s, completed_at_ms c from thread_items where thread_id = ? and item_type = 'fileChange' order by rollout_ordinal").all(id);
const files = fs.readFileSync('files.jsonl', 'utf8').trim().split('\n').map(JSON.parse).filter((f) => f.probe === 'probe-codex' && /badge\.svg$/.test(f.name) && (sub === 'probe-codex' ? !/^as[\/]/.test(f.name) : /^as[\/]/.test(f.name)));
for (const it of items) {
  const w = files.filter((f) => f.t >= it.s - 2000 && f.t <= it.c + 5000);
  console.log(`fileChange start→end ${it.c - it.s} ms; disk writes at ${w.map((f) => (f.t - it.s) + 'ms #' + f.hash).join(', ') || 'none'} (relative to start); end − last write = ${w.length ? it.c - w.at(-1).t : '-'} ms`);
}
