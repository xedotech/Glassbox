'use strict';
// Probe hook: append the hook's stdin (one JSON object) to <src>-hooks.jsonl with the receive time.
// Prints nothing and always exits 0, so it never changes what the agent does.
const fs = require('fs'), path = require('path');
const src = process.argv[2] || 'unknown', ev = process.argv[3] || null;
const t = Date.now();
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (buf += d));
process.stdin.on('end', () => {
  let payload; try { payload = JSON.parse(buf); } catch { payload = { _raw: buf }; }
  const line = JSON.stringify({ t, iso: new Date(t).toISOString(), src, argEvent: ev, event: payload.hook_event_name || ev, payload }) + '\n';
  fs.appendFileSync(path.join(__dirname, `${src}-hooks.jsonl`), line);
  process.exit(0);
});
setTimeout(() => process.exit(0), 4000);
