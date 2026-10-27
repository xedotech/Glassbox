'use strict';
// The hook command Claude Code and Codex run (`Glassbox.exe --glassbox-hook`). It forwards the
// hook's input to the running Glassbox and prints its answer. If Glassbox isn't running, it
// prints nothing and exits 0, so the agent carries on exactly as if no hook were installed —
// no error messages in the agent's session. Kept tiny: it starts on every tool call.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

function dataDir() {
  if (process.env.GLASSBOX_DATA_DIR) return path.resolve(process.env.GLASSBOX_DATA_DIR);
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Glassbox');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Glassbox');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'Glassbox');
}

function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }

function run() {
  const done = (out) => { if (out) process.stdout.write(out); process.exit(0); };
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { input += d; });
  process.stdin.on('end', () => {
    const dir = dataDir();
    const inst = readJson(path.join(dir, 'instance.json'));
    const cfg = readJson(path.join(dir, 'config.json'));
    if (!inst || !inst.port || !cfg || !cfg.hookKey) return done('');
    const req = http.request({
      host: '127.0.0.1', port: inst.port, method: 'POST', path: `/glassbox-hook?k=${cfg.hookKey}`,
      headers: { 'content-type': 'application/json', host: `127.0.0.1:${inst.port}` },
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { body += d; });
      res.on('end', () => done(res.statusCode === 200 ? body : ''));
      res.on('error', () => done(''));
    });
    req.on('error', () => done('')); // Glassbox not running: say nothing
    req.end(input || '{}');
  });
  process.stdin.on('error', () => done(''));
}

module.exports = { run };
