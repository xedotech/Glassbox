'use strict';
// A small client for `codex app-server` (JSON-RPC, one message per line over stdio): the way
// Glassbox starts Codex agents. It streams everything live, sends approval requests to
// Glassbox, and lets the person message (steer) or stop a turn that's running.
const { EventEmitter } = require('events');
const { spawnTool, IS_WIN } = require('./util');

class CodexApp extends EventEmitter {
  constructor(exe, cwd) {
    super();
    this.exe = exe; this.cwd = cwd;
    this.next = 1; this.waiting = new Map();
    this.threadId = null; this.turnId = null;
  }

  start() {
    const env = { ...process.env };
    const child = this.child = spawnTool(this.exe, ['app-server'], { cwd: this.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: !IS_WIN });
    child.__group = !IS_WIN;
    let buf = '';
    this.errTail = '';
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        let m; try { m = JSON.parse(line); } catch { continue; }
        this.onMessage(m);
      }
    });
    child.stderr.on('data', (d) => { this.errTail = (this.errTail + d).slice(-4000); });
    child.stdin.on('error', () => {});
    child.on('error', (e) => this.emit('exit', e.message));
    child.on('close', (code) => {
      for (const w of this.waiting.values()) w.reject(new Error('Codex stopped'));
      this.waiting.clear();
      this.emit('exit', code ? (this.errTail.trim().split('\n').slice(-4).join('\n') || `Exited with code ${code}`) : null);
    });
    return child;
  }

  send(msg) { if (this.child && this.child.stdin.writable) this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n'); }

  request(method, params, timeoutMs = 60000) {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.waiting.delete(id); reject(new Error(`Codex didn't answer ${method}`)); }, timeoutMs);
      this.waiting.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
      this.send({ id, method, params });
    });
  }

  onMessage(m) {
    if (m.id != null && (m.result !== undefined || m.error) && this.waiting.has(m.id)) {
      const w = this.waiting.get(m.id); this.waiting.delete(m.id);
      if (m.error) w.reject(new Error(m.error.message || JSON.stringify(m.error))); else w.resolve(m.result);
      return;
    }
    if (m.id != null && m.method) { this.emit('request', m.method, m.params || {}, (result) => this.send({ id: m.id, result })); return; }
    if (m.method === 'turn/started' && m.params && m.params.turn) this.turnId = m.params.turn.id || this.turnId;
    if (m.method === 'turn/completed') this.turnId = null;
    if (m.method) this.emit('notification', m.method, m.params || {});
  }

  async open({ sandbox, approvalPolicy }) {
    await this.request('initialize', { clientInfo: { name: 'glassbox', title: 'Glassbox', version: '0.2.0' } });
    this.send({ method: 'initialized', params: {} });
    const r = await this.request('thread/start', { cwd: this.cwd, sandbox, approvalPolicy });
    this.threadId = (r.thread && r.thread.id) || r.threadId;
    return this.threadId;
  }

  // A new turn when Codex is idle; while it's working, the message joins the running turn.
  async say(text) {
    const input = [{ type: 'text', text: String(text), text_elements: [] }];
    if (this.turnId) return this.request('turn/steer', { threadId: this.threadId, expectedTurnId: this.turnId, input });
    return this.request('turn/start', { threadId: this.threadId, input });
  }

  interrupt() { return this.turnId ? this.request('turn/interrupt', { threadId: this.threadId, turnId: this.turnId }) : Promise.resolve(null); }
}

module.exports = { CodexApp };
