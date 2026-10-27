'use strict';
// Sign-in uses the official Claude Code and Codex command-line tools with the person's own
// account. Glassbox never sees passwords or tokens: it opens the official login flow in a
// terminal, then asks each tool whether it is signed in.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { findExe, runTool, openTerminal, IS_WIN, IS_MAC, claudeDir, codexDir } = require('./util');

const INSTALL = {
  claude: IS_WIN
    ? { args: ['powershell', '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://claude.ai/install.ps1 | iex'], text: 'irm https://claude.ai/install.ps1 | iex' }
    : { args: ['bash', '-lc', 'curl -fsSL https://claude.ai/install.sh | bash'], text: 'curl -fsSL https://claude.ai/install.sh | bash' },
  codex: { args: IS_WIN ? ['cmd', '/k', 'npm install -g @openai/codex'] : ['bash', '-lc', 'npm install -g @openai/codex'], text: 'npm install -g @openai/codex', needsNpm: true },
};

class Accounts {
  constructor(app) { this.app = app; this.cache = null; this.cacheAt = 0; this.inflight = null; }

  // On PATH first; then the copies the desktop apps keep for themselves (on Windows neither
  // is on PATH when Claude Code comes with the Claude app and Codex with the Codex app).
  exe(agent) {
    const name = agent === 'codex' ? 'codex' : 'claude';
    const onPath = findExe(name);
    if (onPath || !IS_WIN) return onPath;
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const newest = (paths) => paths.map((p) => { try { return [p, fs.statSync(p).mtimeMs]; } catch { return null; } }).filter(Boolean).sort((a, b) => b[1] - a[1]).map((x) => x[0])[0] || null;
    const ls = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
    if (name === 'codex') return newest(ls(path.join(local, 'OpenAI', 'Codex', 'bin')).map((h) => path.join(local, 'OpenAI', 'Codex', 'bin', h, 'codex.exe')));
    const found = [];
    for (const pkg of ls(path.join(local, 'Claude-Data')).filter((d) => /^claude_/.test(d))) {
      const base = path.join(local, 'Claude-Data', pkg, 'claude-code');
      for (const ver of ls(base)) for (const h of ls(path.join(base, ver))) found.push(path.join(base, ver, h, 'claude.exe'));
    }
    return newest(found);
  }

  async claudeStatus() {
    const exe = this.exe('claude');
    if (!exe) return { agent: 'claude', installed: false, signedIn: false, install: INSTALL.claude.text };
    const r = await runTool(exe, ['auth', 'status'], { timeout: 20000 });
    let info = null;
    try { const m = r.stdout.match(/\{[\s\S]*\}/); if (m) info = JSON.parse(m[0]); } catch { /* not json */ }
    let signedIn = r.code === 0 && (!info || (info.authMethod && info.authMethod !== 'none') || info.loggedIn === true);
    if (info && info.loggedIn === false) signedIn = false;
    if (!info && r.code !== 0 && /unknown|did you mean/i.test(r.stderr + r.stdout)) {
      // Older Claude Code without `auth status`: fall back to the presence of a credentials file.
      signedIn = fs.existsSync(path.join(claudeDir(), '.credentials.json'));
    }
    const pick = (o, re) => { if (!o) return null; for (const [k, v] of Object.entries(o)) { if (re.test(k) && typeof v === 'string') return v; if (v && typeof v === 'object') { const x = pick(v, re); if (x) return x; } } return null; };
    const method = info && info.authMethod;
    return {
      agent: 'claude', installed: true, exe, signedIn,
      method: method === 'claude.ai' ? 'Claude account' : method === 'api_key' || method === 'api_key_helper' ? 'API key' : method === 'oauth_token' ? 'Claude token' : method === 'third_party' ? 'Cloud provider' : method || null,
      email: pick(info, /email/i), plan: pick(info, /subscription|plan/i), org: pick(info, /org.*name/i),
      configDirectory: info && info.configDirectory || null,
      error: !signedIn && r.code !== 0 && r.code !== 1 ? (r.stderr || r.stdout).trim().slice(0, 300) : null,
    };
  }

  async codexStatus() {
    const exe = this.exe('codex');
    if (!exe) return { agent: 'codex', installed: false, signedIn: false, install: INSTALL.codex.text, npm: !!findExe('npm') };
    const r = await runTool(exe, ['login', 'status'], { timeout: 20000 });
    const text = (r.stdout + '\n' + r.stderr).trim();
    let signedIn = r.code === 0 && /logged in|signed in/i.test(text) && !/not logged in/i.test(text);
    if (r.code !== 0 && /unrecognized|unknown|unexpected/i.test(text)) signedIn = fs.existsSync(path.join(codexDir(), 'auth.json'));
    return {
      agent: 'codex', installed: true, exe, signedIn,
      method: /chatgpt/i.test(text) ? 'ChatGPT account' : /api key/i.test(text) ? 'API key' : null,
      detail: text.split('\n').find((l) => /logged in/i.test(l)) || null,
    };
  }

  async status(force) {
    if (!force && this.cache && Date.now() - this.cacheAt < 15000) return this.cache;
    if (this.inflight) return this.inflight;
    this.inflight = Promise.all([this.claudeStatus(), this.codexStatus()]).then(([claude, codex]) => {
      this.cache = { claude, codex, checkedAt: Date.now() };
      this.cacheAt = Date.now();
      this.inflight = null;
      this.app.broadcast('accounts', this.cache);
      return this.cache;
    }, (e) => { this.inflight = null; throw e; });
    return this.inflight;
  }

  signIn(agent) {
    const exe = this.exe(agent);
    if (!exe) throw Object.assign(new Error(`${agent === 'codex' ? 'Codex' : 'Claude Code'} isn't installed yet.`), { userFacing: true });
    const ok = openTerminal(exe, agent === 'codex' ? ['login'] : ['auth', 'login'], agent === 'codex' ? 'Sign in to ChatGPT (Codex)' : 'Sign in to Claude');
    if (!ok) throw Object.assign(new Error('Could not open a terminal window. Run the sign-in command yourself.'), { userFacing: true });
    this.pollAfterSignIn();
    return { command: agent === 'codex' ? 'codex login' : 'claude auth login' };
  }

  async signOut(agent) {
    const exe = this.exe(agent);
    if (!exe) return;
    await runTool(exe, agent === 'codex' ? ['logout'] : ['auth', 'logout'], { timeout: 20000 });
    await this.status(true);
  }

  install(agent) {
    const spec = INSTALL[agent];
    if (!spec) throw new Error('Unknown agent');
    if (spec.needsNpm && !findExe('npm')) {
      throw Object.assign(new Error('Codex installs with npm, which needs Node.js. Install Node.js from nodejs.org first, then try again.'), { userFacing: true });
    }
    const ok = openTerminal(null, spec.args, agent === 'codex' ? 'Install Codex' : 'Install Claude Code');
    if (!ok) throw Object.assign(new Error(`Could not open a terminal. Run this yourself: ${spec.text}`), { userFacing: true });
    this.pollAfterSignIn(10 * 60 * 1000);
    return { command: spec.text };
  }

  pollAfterSignIn(ms = 4 * 60 * 1000) {
    clearInterval(this.poll);
    const until = Date.now() + ms;
    this.poll = setInterval(() => {
      if (Date.now() > until) { clearInterval(this.poll); return; }
      this.status(true).catch(() => {});
    }, 4000);
  }
}

module.exports = { Accounts, IS_MAC };
