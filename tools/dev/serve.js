'use strict';
// Tiny static file server for looking at docs/design boards and UI builds during development.
// Usage: node tools/dev/serve.js [port] [root]   (listens on 127.0.0.1 only)
const http = require('http'), fs = require('fs'), path = require('path');
const port = +process.argv[2] || 5199;
const root = path.resolve(process.argv[3] || path.join(__dirname, '..', '..'));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const p = path.join(root, rel.endsWith('/') ? rel + 'index.html' : rel);
  if (!p.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(p, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': types[path.extname(p).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(buf);
  });
}).listen(port, '127.0.0.1', () => console.log(`serving ${root} on http://127.0.0.1:${port}`));
