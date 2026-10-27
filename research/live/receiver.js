'use strict';
// Probe receiver: OTLP/HTTP-JSON on 127.0.0.1:4318 (logs, metrics, traces → otel.jsonl)
// and a file watcher on the probe folders (→ files.jsonl, with size and hash at each change).
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const dir = __dirname;
const out = (f, o) => fs.appendFileSync(path.join(dir, f), JSON.stringify(o) + '\n');
http.createServer((req, res) => {
  const t = Date.now(); let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    let json; try { json = JSON.parse(body); } catch { json = { _raw: body.slice(0, 2000), _len: body.length, _ctype: req.headers['content-type'] }; }
    out('otel.jsonl', { t, path: req.url, json });
    res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}');
  });
}).listen(4318, '127.0.0.1', () => console.log('otlp receiver on 127.0.0.1:4318'));
for (const sub of ['probe-claude', 'probe-codex']) {
  const root = path.join(dir, sub);
  fs.watch(root, { recursive: true }, (kind, name) => {
    const t = Date.now(); if (!name) return;
    const p = path.join(root, name); let size = null, hash = null;
    try { const b = fs.readFileSync(p); size = b.length; hash = crypto.createHash('sha1').update(b).digest('hex').slice(0, 12); } catch {}
    out('files.jsonl', { t, probe: sub, kind, name, size, hash });
  });
}
