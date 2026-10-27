const fs = require('fs');
const L = fs.readFileSync('codex-appserver.jsonl', 'utf8').trim().split('\n').map(JSON.parse);
const F = fs.readFileSync('files.jsonl', 'utf8').trim().split('\n').map(JSON.parse).filter((f) => f.name.startsWith('as') && f.name.endsWith('badge.svg'));
for (const d of L.filter((o) => o.msg.method === 'item/completed' && o.msg.params.item.type === 'fileChange')) {
  const before = F.filter((f) => f.t <= d.t + 100).at(-1);
  console.log(`disk write → item/completed received: ${before ? d.t - before.t : '?'} ms (size ${before && before.size})`);
}
