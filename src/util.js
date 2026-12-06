'use strict';
// Shared helpers: paths, executables, process spawning, small text utilities.
const os = require('os');
const path = require('path');
const fs = require('fs');
const cp = require('child_process');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const HOME = os.homedir();

function dataDir() {
  let base;
  if (IS_WIN) base = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
  else if (IS_MAC) base = path.join(HOME, 'Library', 'Application Support');
  else base = process.env.XDG_CONFIG_HOME || path.join(HOME, '.config');
  const d = path.resolve(process.env.GLASSBOX_DATA_DIR || path.join(base, 'Glassbox'));
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function claudeDir() { return process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude'); }
function codexDir() { return process.env.CODEX_HOME || path.join(HOME, '.codex'); }
// The Claude desktop app keeps Cowork tasks (and, on some setups, chats) on this computer.
function claudeAppDirs() {
  if (process.env.GLASSBOX_CLAUDE_APP_DIRS) return process.env.GLASSBOX_CLAUDE_APP_DIRS.split(path.delimiter).filter(Boolean);
  const names = ['Claude', 'Claude-3p'];
  if (IS_WIN) {
    const roam = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming');
    const local = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
    return names.flatMap((n) => [path.join(roam, n), path.join(local, n)]);
  }
  if (IS_MAC) return names.map((n) => path.join(HOME, 'Library', 'Application Support', n));
  return names.map((n) => path.join(process.env.XDG_CONFIG_HOME || path.join(HOME, '.config'), n));
}

function clip(s, n) {
  s = s == null ? '' : String(s);
  return s.length > n ? s.slice(0, n) + `\n… [${s.length - n} more characters]` : s;
}
function oneLine(s, n = 120) {
  s = (s == null ? '' : String(s)).replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
function base(p) { return p ? String(p).split(/[\\/]/).filter(Boolean).pop() || String(p) : ''; }

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJsonAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}

// Find a command-line tool. Checks PATH plus the usual install folders, because a
// double-clicked desktop app does not always inherit the PATH a terminal has.
function findExe(name) {
  const exts = IS_WIN ? ['.exe', '.cmd', '.bat'] : [''];
  const fromPath = (process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
  const extra = IS_WIN
    ? [
        path.join(HOME, '.local', 'bin'),
        path.join(process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming'), 'npm'),
        path.join(process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local'), 'Programs', name),
        path.join(HOME, '.bun', 'bin'),
        path.join(HOME, 'scoop', 'shims'),
      ]
    : [
        path.join(HOME, '.local', 'bin'), path.join(HOME, '.npm-global', 'bin'), path.join(HOME, '.bun', 'bin'),
        path.join(HOME, '.claude', 'local'), '/usr/local/bin', '/opt/homebrew/bin', '/usr/bin',
      ];
  for (const d of [...fromPath, ...extra]) {
    for (const e of exts) {
      const p = path.join(d, name + e);
      try { if (fs.statSync(p).isFile()) return p; } catch { /* keep looking */ }
    }
  }
  return null;
}

// Quote one argument for cmd.exe + the MSVCRT argument parser.
function winQuote(a) {
  a = String(a);
  if (a === '') return '""';
  if (!/[\s"&|<>^%(),;!]/.test(a)) return a;
  return '"' + a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
}

// Spawn a CLI tool. .cmd/.bat shims (npm installs) need cmd.exe on Windows.
function spawnTool(exe, args, opts = {}) {
  const base = { windowsHide: true, ...opts, shell: false };
  if (IS_WIN && /\.(cmd|bat)$/i.test(exe)) {
    for (const part of [exe, ...args]) {
      if (/[\r\n\0"]/.test(String(part))) throw new Error('Invalid control or quote character in batch command argument.');
    }
    const line = [exe, ...args].map(winQuote).join(' ');
    return cp.spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { ...base, windowsVerbatimArguments: true });
  }
  return cp.spawn(exe, args, base);
}

function runTool(exe, args, { input, timeout = 20000, cwd, env } = {}) {
  return new Promise((resolve) => {
    let out = '', err = '', done = false;
    let child;
    try {
      child = spawnTool(exe, args, { cwd, env: env || process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) { resolve({ code: -1, stdout: '', stderr: String(e && e.message || e) }); return; }
    const timer = setTimeout(() => { if (!done) { killTree(child); finish(-2, 'Timed out'); } }, timeout);
    function finish(code, extra) {
      if (done) return; done = true; clearTimeout(timer);
      resolve({ code, stdout: out, stderr: err + (extra ? `\n${extra}` : '') });
    }
    child.stdout.on('data', (d) => { out += d; if (out.length > 4e6) out = out.slice(-4e6); });
    child.stderr.on('data', (d) => { err += d; if (err.length > 1e6) err = err.slice(-1e6); });
    child.on('error', (e) => finish(-1, e.message));
    child.on('close', (code) => finish(code));
    if (input != null) { child.stdin.on('error', () => {}); child.stdin.end(input); } else child.stdin.end();
  });
}

function killTree(child) {
  if (!child || child.exitCode != null) return;
  try {
    if (IS_WIN) cp.spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, shell: false, stdio: 'ignore' });
    else if (child.__group) process.kill(-child.pid, 'SIGTERM');
    else child.kill('SIGTERM');
  } catch { try { child.kill(); } catch { /* already gone */ } }
}

// Open a visible terminal window that runs a command (used for sign-in and installs,
// so the person sees and completes the official flow themselves).
function openTerminal(exeOrNull, args, title = 'Glassbox') {
  const parts = exeOrNull ? [exeOrNull, ...args] : args;
  if (IS_WIN) {
    const safeTitle = String(title || 'Glassbox').replace(/["\r\n\0]/g, '');
    for (const part of parts) {
      if (/[\r\n\0]/.test(String(part))) return false;
    }
    const inner = parts.map(winQuote).join(' ');
    // cmd /k strips the outer pair of quotes, so wrap the whole line once more.
    const line = `start "${safeTitle}" cmd /k "${inner}"`;
    cp.spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], {
      detached: true, windowsVerbatimArguments: true, windowsHide: true, shell: false, stdio: 'ignore',
    }).unref();
    return true;
  }
  const sh = parts.map((p) => `'${String(p).replace(/'/g, `'\\''`)}'`).join(' ');
  if (IS_MAC) {
    const script = sh.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    cp.spawn('osascript', ['-e', `tell application "Terminal" to do script "${script}"`, '-e', 'tell application "Terminal" to activate'], { detached: true, shell: false, stdio: 'ignore' }).unref();
    return true;
  }
  const cmd = `${sh}; echo; read -p "Press Enter to close" _`;
  for (const [t, a] of [
    ['x-terminal-emulator', ['-e', 'bash', '-lc', cmd]], ['gnome-terminal', ['--', 'bash', '-lc', cmd]],
    ['konsole', ['-e', 'bash', '-lc', cmd]], ['xterm', ['-e', 'bash', '-lc', cmd]],
  ]) {
    const exe = findExe(t);
    if (exe) { cp.spawn(exe, a, { detached: true, shell: false, stdio: 'ignore' }).unref(); return true; }
  }
  return false;
}

function openExternal(target) {
  try {
    const u = new URL(String(target || ''));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (IS_WIN) cp.spawn('rundll32', ['url.dll,FileProtocolHandler', u.href], { detached: true, stdio: 'ignore', windowsHide: true, shell: false }).unref();
    else if (IS_MAC) cp.spawn('open', [u.href], { detached: true, stdio: 'ignore', shell: false }).unref();
    else cp.spawn('xdg-open', [u.href], { detached: true, stdio: 'ignore', shell: false }).unref();
    return true;
  } catch { return false; }
}

function revealPath(p) {
  try {
    const raw = String(p || '');
    if (!raw || /[\r\n\0]/.test(raw)) return false;
    const target = path.resolve(raw);
    if (IS_WIN) cp.spawn('explorer.exe', [`/select,${target}`], { detached: true, stdio: 'ignore', shell: false }).unref();
    else if (IS_MAC) cp.spawn('open', ['-R', target], { detached: true, stdio: 'ignore', shell: false }).unref();
    else cp.spawn('xdg-open', [path.dirname(target)], { detached: true, stdio: 'ignore', shell: false }).unref();
    return true;
  } catch { return false; }
}

module.exports = {
  IS_WIN, IS_MAC, HOME, dataDir, claudeDir, codexDir, claudeAppDirs, clip, oneLine, base, readJson, writeJsonAtomic,
  findExe, winQuote, spawnTool, runTool, killTree, openTerminal, openExternal, revealPath,
};
