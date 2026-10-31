'use strict';
// Glassbox: see and steer what your AI coding agents are doing.
// A small local server (127.0.0.1 only) plus an app window. Nothing leaves this computer
// except what your own Claude Code / Codex already sends when you ask for an explanation.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { dataDir, readJson, writeJsonAtomic, IS_WIN, IS_MAC, claudeDir, codexDir, revealPath, openExternal } = require('./util');
const { Store } = require('./store');
const { Control, MARK, mcpCommand } = require('./control');
const { Accounts } = require('./accounts');
const { Agents } = require('./agents');
const { Demo, DEMO_ID } = require('./demo');
const { openWindow } = require('./window');
const { RunsApi } = require('./runs-api');
const { Otel } = require('./otel');

const VERSION = require('../package.json').version;
const BASE_PORT = Number(process.env.GLASSBOX_PORT) || 4377;

// The interface is built by Vite into dist/ui (npm run ui). The packaged exe carries those
// files inside it (build/build.js writes assets.generated.js); from source they're read from disk.
let ASSETS = null;
try { ASSETS = require('./assets.generated.js'); } catch { ASSETS = null; }
let IS_SEA = false;
try { IS_SEA = require('node:sea').isSea(); } catch { IS_SEA = false; }
const UI_DIR = path.join(__dirname, '..', 'dist', 'ui');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };
function asset(rel) {
  if (!/^[\w./-]+$/.test(rel) || rel.includes('..')) return null;
  const type = TYPES[path.extname(rel)];
  if (!type) return null;
  if (IS_SEA || (ASSETS && !fs.existsSync(UI_DIR))) {
    const a = ASSETS && ASSETS.files && ASSETS.files[rel];
    return a ? { type, body: Buffer.from(a, 'base64') } : null;
  }
  try { return { type, body: fs.readFileSync(path.join(UI_DIR, rel)) }; } catch { return null; }
}

// Appearance and layout choices the interface saves: only known keys, only allowed values.
const UI_PREFS = {
  theme: ['system', 'light', 'dark'], accent: ['signal', 'blue', 'green', 'violet', 'pink', 'amber'],
  density: ['comfortable', 'compact'], textSize: ['s', 'm', 'l', 'xl'], thoughtFont: ['serif', 'sans'],
  trace: ['auto', 'small', 'medium', 'large', 'hidden'], inline: ['auto', 'always', 'never'], motion: ['full', 'reduced'],
};
const UI_NUMS = { sideW: [200, 460], detailW: [300, 760] };
const UI_BOOLS = ['sideOpen', 'detailsOnClick', 'follow'];
function cleanUi(u) {
  const out = {};
  for (const [k, ok] of Object.entries(UI_PREFS)) if (ok.includes(u[k])) out[k] = u[k];
  // 0 means "size it to the window"; anything else is a width the person dragged to.
  for (const [k, [lo, hi]] of Object.entries(UI_NUMS)) if (typeof u[k] === 'number' && isFinite(u[k])) out[k] = u[k] === 0 ? 0 : Math.round(Math.min(hi, Math.max(lo, u[k])));
  for (const k of UI_BOOLS) if (typeof u[k] === 'boolean') out[k] = u[k];
  return out;
}

// ---------- logging (the Windows build has no console) ----------
const DATA = dataDir();
const LOG = path.join(DATA, 'glassbox.log');
try { if (fs.statSync(LOG).size > 2e6) fs.renameSync(LOG, LOG + '.old'); } catch { /* fine */ }
function log(...a) {
  const line = `[${new Date().toISOString()}] ${a.map((x) => (x instanceof Error ? x.stack : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`;
  try { fs.appendFileSync(LOG, line); } catch { /* ignore */ }
  if (process.stdout && process.stdout.isTTY) process.stdout.write(line);
}
process.on('uncaughtException', (e) => log('uncaught', e));
process.on('unhandledRejection', (e) => log('unhandled', e));

// `--open <run id>` on the command line.
function openRunArg() {
  const i = process.argv.indexOf('--open');
  const v = i >= 0 ? process.argv[i + 1] : null;
  return v && /^[\w.:-]{1,200}$/.test(v) ? v : null;
}

class App {
  constructor() {
    this.dataDir = DATA;
    this.configFile = path.join(DATA, 'config.json');
    this.config = { hookKey: crypto.randomBytes(18).toString('hex'), liveControl: false, answerPromptsHere: false, recentCwds: [], ...readJson(this.configFile, {}) };
    this.saveConfig();
    // A fixed token is only honoured when running from source, for local testing.
    this.token = (!IS_SEA && /^[a-f0-9]{32,}$/.test(process.env.GLASSBOX_DEV_TOKEN || '')) ? process.env.GLASSBOX_DEV_TOKEN : crypto.randomBytes(24).toString('hex');
    this.clients = new Set();
    this.runs = new RunsApi(this);
    this.otel = new Otel(this, path.join(DATA, 'cache'));
    this.runs.core.otel = this.otel;
    this.hookSessions = new Map();
    this.store = new Store();
    this.control = new Control(this);
    this.accounts = new Accounts(this);
    this.agents = new Agents(this);
    this.demo = new Demo(this);
    this.port = null;
  }

  saveConfig() { try { writeJsonAtomic(this.configFile, this.config); } catch (e) { log('config save failed', e); } }

  broadcast(type, data) { this.broadcastRaw(type, JSON.stringify(data)); }
  broadcastRaw(type, json) {
    const msg = `event: ${type}\ndata: ${json}\n\n`;
    for (const c of this.clients) { try { c.write(msg); } catch { /* dropped */ } }
  }

  noteHookSession(sid, transcriptPath, cwd) {
    if (!this.hookSessions.has(sid)) this.hookSessions.set(sid, { transcriptPath, cwd, firstAt: Date.now() });
    // A hook can arrive before the next folder scan has seen the session's log file.
    if (!this.store.sessions.has(sid) || (transcriptPath && !this.store.files.has(transcriptPath))) this.store.scanSoon();
    if (!this.runs.core.runs.has(sid)) this.runs.core.scanSoon();
  }

  registerLaunched(sid, agent, cwd, prompt) {
    const s = this.store.ensureSession(sid, agent);
    s.launched = true;
    s.meta = { ...s.meta, cwd, firstPrompt: prompt, startedAt: Date.now() };
    s.updatedAt = Date.now();
    this.store.emitListIfChanged();
  }

  overlay(summary) {
    const live = this.control.liveFor(summary.id);
    const launch = this.agents.publicLaunch(summary.id);
    const fresh = Date.now() - (summary.updatedAt || 0) < 90 * 1000;
    const hookLive = live && !['ended', 'stale'].includes(live.state) && Date.now() - live.at < 20 * 60 * 1000;
    const launchLive = launch && launch.state !== 'exited';
    const ended = live && live.state === 'ended' && !launchLive;
    return { ...summary, live: live || null, launch, isLive: !ended && !!(fresh || hookLive || launchLive || (summary.virtual && live && live.state !== 'idle')) };
  }

  sessionsPayload() { return this.store.list().map((s) => this.overlay(s)); }

  settingsPayload() {
    return {
      liveControl: this.control.isInstalled(), codexControl: !!this.control.codexInstalled(), otel: !!this.control.otelInstalled(), answerPromptsHere: !!this.config.answerPromptsHere,
      codexTools: !!this.control.codexToolsInstalled(), imageTool: !!this.config.imageTool, openaiKey: !!require('./mcp').openaiKey(),
      platform: process.platform, version: VERSION, port: this.port,
      paths: { claude: path.join(claudeDir(), 'projects'), codex: path.join(codexDir(), 'sessions'), data: DATA, settings: this.control.settingsPath },
      recentCwds: this.config.recentCwds || [],
      ui: this.config.ui || {},
      previewKey: this.runs.previewKey,
    };
  }

  // ---------- HTTP ----------
  authed(req, url) {
    const cookie = req.headers.cookie || '';
    const m = cookie.match(/(?:^|;\s*)gb=([a-f0-9]+)/);
    if (m && m[1] === this.token) return true;
    if (req.headers['x-glassbox-token'] === this.token) return true;
    return url.searchParams.get('t') === this.token;
  }

  hostOk(req) {
    const h = String(req.headers.host || '');
    return h === `127.0.0.1:${this.port}` || h === `localhost:${this.port}`;
  }

  readBody(req, limit = 4 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('Body too large')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        if (!raw.trim()) return resolve({});
        try { resolve(JSON.parse(raw)); } catch { reject(new Error('Bad JSON')); }
      });
      req.on('error', reject);
    });
  }

  send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
    if (res.headersSent) return;
    const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(data);
  }

  async handle(req, res) {
    const url = new URL(req.url, `http://127.0.0.1:${this.port}`);
    const p = url.pathname;
    if (!this.hostOk(req)) return this.send(res, 403, { error: 'Forbidden host' });

    if (p === MARK && req.method === 'POST') {
      if (url.searchParams.get('k') !== this.config.hookKey) return this.send(res, 403, { error: 'bad key' });
      let body;
      try { body = await this.readBody(req); } catch { return this.send(res, 200, ''); }
      let aborted = false; let abortFn = null;
      res.on('close', () => { if (!res.writableEnded) { aborted = true; if (abortFn) abortFn(); } });
      try {
        const out = await this.control.handle(body, (fn) => { abortFn = fn; if (aborted) fn(); });
        if (aborted) return;
        if (!out) { res.writeHead(200, { 'Content-Length': 0 }); return res.end(); }
        return this.send(res, 200, out);
      } catch (e) { log('hook error', e); res.writeHead(200, { 'Content-Length': 0 }); return res.end(); }
    }

    if (p === '/api/ping') return this.send(res, 200, { app: 'glassbox', version: VERSION });

    // OpenTelemetry from Claude Code (model-call timing), checked by the same key as the hooks.
    if (req.method === 'POST' && /^\/v1\/(logs|metrics|traces)$/.test(p)) {
      if (req.headers['x-glassbox-key'] !== this.config.hookKey) return this.send(res, 403, { error: 'bad key' });
      let body; try { body = await this.readBody(req, 32 * 1024 * 1024); } catch { return this.send(res, 400, {}); }
      if (p === '/v1/logs') { try { this.otel.logs(body); } catch (e) { log('otel', e); } }
      return this.send(res, 200, {});
    }

    // Version previews: opened by sandboxed frames and headless Edge (no cookie); the
    // random preview key in the address is the check.
    if (req.method === 'GET' && p.startsWith('/p/')) {
      const r = this.runs.preview(p);
      if (!r) return this.send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      return this.send(res, 200, r.body, r.type, { 'Content-Security-Policy': r.csp });
    }

    if (!this.authed(req, url)) {
      if (p === '/' || p === '/index.html') return this.send(res, 401, '<!doctype html><meta charset=utf-8><title>Glassbox</title><body style="font-family:system-ui;background:#0c0f14;color:#cfd6e4;display:grid;place-items:center;height:100vh;margin:0"><p>Open Glassbox from its app icon.</p></body>', 'text/html; charset=utf-8');
      return this.send(res, 401, { error: 'Not signed in to this Glassbox window' });
    }

    if (req.method === 'GET' && url.searchParams.get('t') === this.token && (p === '/' || p === '/index.html')) {
      res.writeHead(302, { Location: '/', 'Set-Cookie': `gb=${this.token}; Path=/; HttpOnly; SameSite=Strict`, 'Cache-Control': 'no-store' });
      return res.end();
    }

    if (req.method === 'GET' && !p.startsWith('/api/')) {
      const a = asset(p === '/' ? 'index.html' : p.slice(1));
      if (a) {
        const extra = a.type.startsWith('text/html') ? { 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; script-src 'self'; connect-src 'self'; frame-ancestors 'none'" } : {};
        // Built files have content hashes in their names, so they can be cached; the page itself can't.
        if (p.startsWith('/assets/')) extra['Cache-Control'] = 'public, max-age=31536000, immutable';
        return this.send(res, 200, a.body, a.type, extra);
      }
      if (p === '/' || p === '/index.html') return this.send(res, 500, '<!doctype html><meta charset=utf-8><title>Glassbox</title><p style="font-family:system-ui">The interface hasn\'t been built yet. Run <code>npm run ui</code>.</p>', 'text/html; charset=utf-8');
    }

    if (req.method === 'GET' && p === '/api/artifact/render') {
      try {
        const file = await this.runs.render(url.searchParams.get('id'), url.searchParams.get('a'), +url.searchParams.get('i'), this.port);
        if (!file) return this.send(res, 404, { error: 'This version can\'t be pictured.' });
        return this.send(res, 200, fs.readFileSync(file), 'image/png', { 'Cache-Control': 'private, max-age=86400' });
      } catch (e) { return this.send(res, 400, { error: e.message }); }
    }

    try {
      if (req.method === 'GET' && (p === '/api/run/report' || p === '/api/artifact/download')) {
        const file = this.runs.download(url);
        return this.send(res, 200, file.body, file.type, { 'Content-Disposition': `attachment; filename="glassbox-export"; filename*=UTF-8''${encodeURIComponent(file.filename).replace(/'/g, '%27')}`, 'Content-Security-Policy': "sandbox; default-src 'none'" });
      }
      const out = await this.api(req, url, p);
      if (out === undefined) return this.send(res, 404, { error: 'Not found' });
      return this.send(res, 200, out && out.__json !== undefined ? out.__json : out);
    } catch (e) {
      if (!e.userFacing) log('api error', p, e);
      return this.send(res, e.userFacing ? 400 : 500, { error: e.userFacing ? e.message : `Something went wrong: ${e.message}`, needsSignIn: !!e.needsSignIn });
    }
  }

  async api(req, url, p) {
    const get = req.method === 'GET';
    const body = get ? {} : await this.readBody(req);
    const sid = body.sid || url.searchParams.get('id');

    if (get && p === '/api/stream') return this.stream(req, url) || null;
    if (get) { const j = await this.runs.get(p, url); if (j !== undefined) return { __json: j }; }
    if (get && p === '/api/settings') return this.settingsPayload();
    if (get && p === '/api/steer') return { control: this.control.publicCtl(sid), live: this.control.liveFor(sid), launch: this.agents.publicLaunch(sid), liveControl: this.control.isInstalled(), codexControl: !!this.control.codexInstalled() };
    if (get && p === '/api/state') {
      this.accounts.status(false).catch((e) => log('accounts', e));
      return { sessions: this.sessionsPayload(), settings: this.settingsPayload(), accounts: this.accounts.cache };
    }
    if (get && p === '/api/session') {
      if (sid === DEMO_ID) this.demo.ensure();
      const snap = this.store.snapshot(sid);
      if (!snap) throw Object.assign(new Error('That session could not be found.'), { userFacing: true });
      return { ...snap, meta: this.overlay(snap.meta), control: this.control.publicCtl(sid), live: this.control.liveFor(sid), launch: this.agents.publicLaunch(sid) };
    }
    if (get && p === '/api/accounts') return this.accounts.status(url.searchParams.get('force') === '1');
    if (get && p === '/api/folders') return this.folders(url.searchParams.get('q') || '');

    if (req.method !== 'POST') return undefined;
    switch (p) {
      case '/api/control':
        if (body.action === 'pause') this.control.setPaused(sid, true);
        else if (body.action === 'resume') this.control.setPaused(sid, false);
        else if (body.action === 'step') this.control.stepOnce(sid);
        else if (body.action === 'autopause') this.control.setAutoPause(sid, body.cats);
        return { ok: true, control: this.control.publicCtl(sid) };
      case '/api/decide':
        return { ok: this.control.decide(sid, body.key, body.decision === 'allow' ? 'allow' : 'block', body.note) };
      case '/api/message': {
        const text = String(body.text || '').trim();
        if (!text) throw Object.assign(new Error('Write a message first.'), { userFacing: true });
        const launch = this.agents.publicLaunch(sid);
        // A Codex agent Glassbox started takes messages straight into its running turn.
        if (launch && launch.agent === 'codex' && launch.canFollowUp) {
          await this.agents.followUp(sid, text);
          const m = this.control.queueMessage(sid, text, 'next');
          this.control.markDelivered(sid, [m], 'sent to Codex');
          return { ok: true, delivered: true };
        }
        if (launch && launch.agent === 'claude' && (launch.state === 'idle' || launch.state === 'exited')) {
          await this.agents.followUp(sid, text);
          const m = this.control.queueMessage(sid, text, 'next');
          this.control.markDelivered(sid, [m], 'sent as a follow-up');
          return { ok: true, delivered: true };
        }
        this.control.queueMessage(sid, text, body.mode);
        if (sid === DEMO_ID) this.demo.onMessage().catch(() => {});
        return { ok: true, delivered: false };
      }
      case '/api/livecontrol':
        // One switch per agent: Claude Code (settings.json hooks) or Codex (hooks.json).
        if (body.agent === 'codex') { if (body.on) this.control.installCodex(); else this.control.uninstallCodex(); this.config.codexControl = !!body.on; }
        else { if (body.on) this.control.install(); else this.control.uninstall(); this.config.liveControl = !!body.on; }
        this.saveConfig();
        this.broadcast('settings', this.settingsPayload());
        return this.settingsPayload();
      case '/api/otel':
        if (body.on) this.control.installOtel(); else this.control.uninstallOtel();
        this.config.otel = !!body.on; this.saveConfig();
        this.broadcast('settings', this.settingsPayload());
        return this.settingsPayload();
      case '/api/codextools':
        // Glassbox's MCP server and skill for Codex (config.toml block + skills/glassbox).
        if (body.on) this.control.installCodexTools(); else this.control.uninstallCodexTools();
        this.config.codexTools = !!body.on; this.saveConfig();
        this.broadcast('settings', this.settingsPayload());
        return this.settingsPayload();
      case '/api/explain-step': return this.agents.explainStep(String(body.id || ''), String(body.step || ''), body.question ? String(body.question) : null);
      case '/api/settings':
        if ('answerPromptsHere' in body) this.config.answerPromptsHere = !!body.answerPromptsHere;
        if ('imageTool' in body) this.config.imageTool = !!body.imageTool;
        if (body.ui && typeof body.ui === 'object') this.config.ui = { ...(this.config.ui || {}), ...cleanUi(body.ui) };
        this.saveConfig();
        this.broadcast('settings', this.settingsPayload());
        return this.settingsPayload();
      case '/api/signin': return this.accounts.signIn(body.agent);
      case '/api/signout': await this.accounts.signOut(body.agent); return { ok: true };
      case '/api/install': return this.accounts.install(body.agent);
      case '/api/launch': {
        const r = await this.agents.launch(body);
        const cwd = String(body.cwd).trim();
        this.config.recentCwds = [cwd, ...(this.config.recentCwds || []).filter((c) => c !== cwd)].slice(0, 12);
        this.saveConfig();
        return r;
      }
      case '/api/stop': return { ok: this.agents.stop(sid) };
      case '/api/explain': return this.agents.explain(sid, body.eventId, body.question);
      case '/api/demo/replay': this.demo.started = true; this.demo.replay(); return { ok: true };
      case '/api/reveal': {
        const target = String(body.path || '');
        if (!target || !fs.existsSync(target)) throw Object.assign(new Error('That file is not on this computer (or was moved).'), { userFacing: true });
        revealPath(target); return { ok: true };
      }
      case '/api/pick-folder': return this.pickFolder();
      case '/api/link': if (/^https:\/\//.test(body.url || '')) openExternal(body.url); return { ok: true };
      case '/api/open-window': this.openUi(typeof body.run === 'string' ? body.run : null); return { ok: true };
      case '/api/quit': setTimeout(() => this.shutdown('quit from UI'), 150); return { ok: true };
      default: return undefined;
    }
  }

  folders(q) {
    const fromSessions = this.store.list().map((s) => s.cwd).filter(Boolean);
    const recent = [...new Set([...(this.config.recentCwds || []), ...fromSessions])].filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } }).slice(0, 12);
    let children = [];
    if (q) {
      const dir = /[\\/]$/.test(q) ? q : path.dirname(q);
      const prefix = /[\\/]$/.test(q) ? '' : path.basename(q).toLowerCase();
      try {
        children = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name.toLowerCase().startsWith(prefix)).slice(0, 30).map((d) => path.join(dir, d.name));
      } catch { /* not a folder */ }
    }
    return { recent, children, home: require('os').homedir() };
  }

  async pickFolder() {
    const { runTool, findExe } = require('./util');
    if (IS_WIN) {
      const ps = "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.FolderBrowserDialog; $f.Description = 'Choose the project folder for the agent'; $f.ShowNewFolderButton = $true; $owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }; if ($f.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($f.SelectedPath) }";
      const r = await runTool('powershell.exe', ['-NoProfile', '-STA', '-Command', ps], { timeout: 10 * 60 * 1000 });
      return { path: r.stdout.trim() || null };
    }
    if (IS_MAC) {
      const r = await runTool('osascript', ['-e', 'POSIX path of (choose folder with prompt "Choose the project folder for the agent")'], { timeout: 10 * 60 * 1000 });
      return { path: r.stdout.trim().replace(/\/$/, '') || null };
    }
    const z = findExe('zenity');
    if (z) { const r = await runTool(z, ['--file-selection', '--directory'], { timeout: 10 * 60 * 1000 }); return { path: r.stdout.trim() || null }; }
    return { path: null, unsupported: true };
  }

  stream(req) {
    return new Promise(() => {
      const res = req.res;
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(`retry: 1500\n\n`);
      this.clients.add(res);
      this.everConnected = true;
      clearTimeout(this.idleTimer);
      const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* closed */ } }, 20000);
      req.on('close', () => {
        clearInterval(ping);
        this.clients.delete(res);
        if (!this.clients.size) this.armIdleExit();
      });
    });
  }

  armIdleExit() {
    if (process.env.GLASSBOX_STAY || this.headless) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => { if (!this.clients.size) this.shutdown('window closed'); }, 25000);
  }

  wire() {
    this.store.on('list', () => this.broadcastList());
    this.store.on('events', (id, payload) => {
      this.broadcast('events', { id, add: payload.add, upd: payload.upd, stats: payload.stats, meta: this.overlay(payload.meta) });
    });
    this.store.on('reload', (id) => this.broadcast('reload', { id }));
    this.control.on('control', (id, ctl) => this.broadcast('control', { id, control: ctl }));
    this.control.on('live', (id, live) => { this.broadcast('live', { id, live }); this.broadcastListSoon(); });
  }
  broadcastList() { this.broadcast('sessions', this.sessionsPayload()); }
  broadcastListSoon() { clearTimeout(this.listTimer); this.listTimer = setTimeout(() => this.broadcastList(), 400); }

  listen(port) {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => { req.res = res; this.handle(req, res).catch((e) => { log('handler', e); try { this.send(res, 500, { error: 'Internal error' }); } catch { /* gone */ } }); });
      server.keepAliveTimeout = 65000;
      server.requestTimeout = 0;
      server.headersTimeout = 70000;
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => resolve(server));
    });
  }

  async start() {
    const instFile = path.join(DATA, 'instance.json');
    for (let port = BASE_PORT; port < BASE_PORT + 25; port++) {
      try { this.server = await this.listen(port); this.port = port; break; } catch (e) {
        if (e.code !== 'EADDRINUSE') throw e;
        if (await this.handOff(port, instFile)) { log('Glassbox is already running; opened its window.'); process.exit(0); }
      }
    }
    if (!this.server) throw new Error('No free port for Glassbox');
    writeJsonAtomic(instFile, { port: this.port, token: this.token, pid: process.pid });
    this.wire();
    this.demo.register();
    this.store.start();
    this.runs.start();
    if (this.config.liveControl) {
      try { if (this.control.isInstalled()) this.control.refreshInstall(); else this.control.install(); } catch (e) { log('live control', e); }
    }
    if (this.config.otel) {
      try { const e = this.control.otelInstalled(); if (e !== this.control.otelEnv().OTEL_EXPORTER_OTLP_LOGS_ENDPOINT) this.control.installOtel(); } catch (e) { log('otel install', e); }
    }
    if (this.config.codexControl) {
      try { if (this.control.codexInstalled()) this.control.refreshInstall(); else this.control.installCodex(); } catch (e) { log('codex control', e); }
    }
    if (this.config.codexTools) {
      // Reinstall if Glassbox moved since (the block names the exe it was added from).
      try { const blk = this.control.codexToolsInstalled(); if (!blk || !blk.includes(mcpCommand().command)) this.control.installCodexTools(); } catch (e) { log('codex tools', e); }
    }
    this.accounts.status(true).catch((e) => log('accounts', e));
    log(`Glassbox ${VERSION} listening on http://127.0.0.1:${this.port}`);
    this.headless = !!process.env.GLASSBOX_NO_WINDOW;
    if (!this.headless) this.openUi(openRunArg());
    else log(`Open: http://127.0.0.1:${this.port}/?t=${this.token}`);
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => this.shutdown(sig));
  }

  async handOff(port, instFile) {
    const inst = readJson(instFile, null);
    if (!inst || inst.port !== port) return false;
    return new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/api/open-window', method: 'POST', headers: { 'x-glassbox-token': inst.token, 'content-type': 'application/json', host: `127.0.0.1:${port}` }, timeout: 3000 }, (res) => { res.resume(); resolve(res.statusCode === 200); });
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
      req.end(JSON.stringify({ run: openRunArg() }));
    });
  }

  // runId: open straight to that run (`Glassbox.exe --open <session id>`, used by the panel inside Claude).
  openUi(runId = null) {
    const url = `http://127.0.0.1:${this.port}/?t=${this.token}${runId ? `#/run/${encodeURIComponent(runId)}` : ''}`;
    const w = openWindow(url, DATA);
    this.window = w;
    log(`Opened window via ${w.kind}${w.exe ? ' ' + w.exe : ''}`);
    clearTimeout(this.firstTimer);
    if (!process.env.GLASSBOX_STAY) this.firstTimer = setTimeout(() => { if (!this.everConnected) this.shutdown('window never connected'); }, 180000);
  }

  shutdown(why) {
    if (this.closing) return;
    this.closing = true;
    log('Shutting down:', why);
    try { this.agents.stopAll(); } catch { /* ignore */ }
    try { fs.unlinkSync(path.join(DATA, 'instance.json')); } catch { /* ignore */ }
    for (const c of this.clients) { try { c.end(); } catch { /* ignore */ } }
    setTimeout(() => process.exit(0), 200);
  }
}

function run() {
  new App().start().catch((e) => { log('fatal', e); process.exit(1); });
}

if (require.main === module) run();

module.exports = { App, run, IS_MAC };
