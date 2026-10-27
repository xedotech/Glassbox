'use strict';
// Live control for Claude Code and Codex through their official hooks: knows what a session
// is doing right now, can hold the next action (pause / step), deliver your messages into
// the agent's context, block an action with a note, and answer permission prompts.
//
// The hooks are command hooks running Glassbox's own small hook command (hook-shim.js), which
// forwards to this server and stays silent when Glassbox isn't running. (0.1 used HTTP hooks,
// which logged an error on every tool call while Glassbox was closed; installing replaces them.)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { claudeDir, codexDir, writeJsonAtomic, oneLine } = require('./util');
const { describeTool } = require('./tools');

const MARK = '/glassbox-hook';
const ARG = '--glassbox-hook';

// The command that runs the hook shim: the installed exe, or node + entry.js from source.
function hookCommand() {
  let isSea = false;
  try { isSea = require('node:sea').isSea(); } catch { /* not packaged */ }
  const q = (s) => `"${s}"`;
  return isSea ? `${q(process.execPath)} ${ARG}` : `${q(process.execPath)} ${q(path.join(__dirname, 'entry.js'))} ${ARG}`;
}

// The MCP server: the installed exe with --mcp, or node + entry.js from source.
function mcpCommand() {
  let isSea = false;
  try { isSea = require('node:sea').isSea(); } catch { /* not packaged */ }
  return isSea ? { command: process.execPath, args: ['--mcp'] } : { command: process.execPath, args: [path.join(__dirname, 'entry.js'), '--mcp'] };
}
const TOML_START = '# >>> glassbox: added by Glassbox ("Glassbox tools for Codex"); it removes only this block';
const TOML_END = '# <<< glassbox';
const TOML_BLOCK = /\n*# >>> glassbox[^\n]*\n[\s\S]*?# <<< glassbox[^\n]*\n?/;

const ours = (h) => !!h && ((typeof h.url === 'string' && h.url.includes(MARK)) || (typeof h.command === 'string' && h.command.includes(ARG)));

class Control extends EventEmitter {
  constructor(app) {
    super();
    this.app = app;
    this.ctls = new Map();
    this.live = new Map();
  }

  get settingsPath() { return path.join(claudeDir(), 'settings.json'); }
  get codexHooksPath() { return path.join(codexDir(), 'hooks.json'); }

  hooksObject() {
    const command = hookCommand();
    const hold = { type: 'command', command, timeout: 3600 };
    const quick = { type: 'command', command, timeout: 15 };
    return {
      PreToolUse: [{ matcher: '*', hooks: [hold] }],
      PermissionRequest: [{ matcher: '*', hooks: [hold] }],
      PostToolUse: [{ matcher: '*', hooks: [quick] }],
      PostToolUseFailure: [{ matcher: '*', hooks: [quick] }],
      UserPromptSubmit: [{ hooks: [quick] }],
      Stop: [{ hooks: [quick] }],
      SubagentStart: [{ hooks: [quick] }],
      SubagentStop: [{ hooks: [quick] }],
      Notification: [{ hooks: [quick] }],
      SessionStart: [{ hooks: [quick] }],
      SessionEnd: [{ hooks: [{ ...quick, timeout: 1 }] }],
    };
  }

  readSettings() {
    const file = this.settingsPath;
    if (!fs.existsSync(file)) return { data: {}, raw: null };
    const raw = fs.readFileSync(file, 'utf8');
    if (!raw.trim()) return { data: {}, raw };
    try { return { data: JSON.parse(raw), raw }; } catch {
      const e = new Error('Your Claude Code settings.json has a formatting error, so Glassbox left it untouched. Fix the file, then turn Live control on again.');
      e.userFacing = true; throw e;
    }
  }

  // Remove Glassbox's own entries (0.1's HTTP hooks or the current command hooks), nothing else.
  static strip(hooks) {
    const out = {};
    for (const [ev, groups] of Object.entries(hooks || {})) {
      if (!Array.isArray(groups)) { out[ev] = groups; continue; }
      const kept = groups.map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !ours(h)) })).filter((g) => g.hooks.length);
      if (kept.length) out[ev] = kept;
    }
    return out;
  }

  static installedIn(hooks) {
    for (const groups of Object.values(hooks || {})) for (const g of Array.isArray(groups) ? groups : []) for (const h of g.hooks || []) if (ours(h)) return h.command || h.url;
    return null;
  }

  installedUrl() { try { return Control.installedIn(this.readSettings().data.hooks); } catch { return null; } }
  isInstalled() { return !!this.installedUrl(); }

  install() {
    const { data, raw } = this.readSettings();
    const backup = this.settingsPath + '.before-glassbox';
    if (raw != null && !fs.existsSync(backup)) fs.writeFileSync(backup, raw);
    const hooks = Control.strip(data.hooks);
    for (const [ev, groups] of Object.entries(this.hooksObject())) hooks[ev] = [...(hooks[ev] || []), ...groups];
    writeJsonAtomic(this.settingsPath, { ...data, hooks });
  }

  uninstall() {
    if (!fs.existsSync(this.settingsPath)) return;
    const { data } = this.readSettings();
    const hooks = Control.strip(data.hooks);
    const next = { ...data };
    if (Object.keys(hooks).length) next.hooks = hooks; else delete next.hooks;
    writeJsonAtomic(this.settingsPath, next);
  }

  // Keep the installed hooks pointing at this copy of Glassbox (and replace 0.1's HTTP hooks).
  refreshInstall() {
    const u = this.installedUrl();
    if (u && u !== hookCommand()) { try { this.install(); } catch { /* leave as is */ } }
    const c = this.codexInstalled();
    if (c && c !== hookCommand()) { try { this.installCodex(); } catch { /* leave as is */ } }
  }

  // ---------- model-call timing: OpenTelemetry settings in Claude Code's settings.json "env" ----------
  otelEnv() {
    return {
      CLAUDE_CODE_ENABLE_TELEMETRY: '1', OTEL_LOGS_EXPORTER: 'otlp', OTEL_METRICS_EXPORTER: 'none',
      OTEL_EXPORTER_OTLP_LOGS_PROTOCOL: 'http/json', OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `http://127.0.0.1:${this.app.port}/v1/logs`,
      OTEL_EXPORTER_OTLP_LOGS_HEADERS: `x-glassbox-key=${this.app.config.hookKey}`, OTEL_LOGS_EXPORT_INTERVAL: '2000',
    };
  }
  otelInstalled() {
    try { const env = this.readSettings().data.env || {}; return /x-glassbox-key=/.test(env.OTEL_EXPORTER_OTLP_LOGS_HEADERS || '') ? env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT || true : null; } catch { return null; }
  }
  installOtel() {
    const { data, raw } = this.readSettings();
    const backup = this.settingsPath + '.before-glassbox';
    if (raw != null && !fs.existsSync(backup)) fs.writeFileSync(backup, raw);
    writeJsonAtomic(this.settingsPath, { ...data, env: { ...(data.env || {}), ...this.otelEnv() } });
  }
  // Remove only the values Glassbox set; a value the person changed since stays.
  uninstallOtel() {
    if (!fs.existsSync(this.settingsPath)) return;
    const { data } = this.readSettings();
    const env = { ...(data.env || {}) };
    const mine = this.otelEnv();
    for (const k of Object.keys(mine)) {
      if (k === 'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT' ? /^http:\/\/127\.0\.0\.1:\d+\/v1\/logs$/.test(env[k] || '') : k === 'OTEL_EXPORTER_OTLP_LOGS_HEADERS' ? /x-glassbox-key=/.test(env[k] || '') : env[k] === mine[k]) delete env[k];
    }
    const next = { ...data };
    if (Object.keys(env).length) next.env = env; else delete next.env;
    writeJsonAtomic(this.settingsPath, next);
  }

  // ---------- Codex: $CODEX_HOME/hooks.json, same shape as Claude's ----------
  readCodexHooks() {
    const f = this.codexHooksPath;
    if (!fs.existsSync(f)) return { data: {}, raw: null };
    const raw = fs.readFileSync(f, 'utf8');
    try { return { data: raw.trim() ? JSON.parse(raw) : {}, raw }; } catch {
      const e = new Error('Your Codex hooks.json has a formatting error, so Glassbox left it untouched.'); e.userFacing = true; throw e;
    }
  }
  codexHooksObject() {
    const command = hookCommand();
    const h = (timeout) => ({ type: 'command', command, commandWindows: command, timeout });
    const evs = { PreToolUse: 3600, PermissionRequest: 3600, PostToolUse: 15, UserPromptSubmit: 15, Stop: 15, SubagentStart: 15, SubagentStop: 15, SessionStart: 15, SessionEnd: 3 };
    return Object.fromEntries(Object.entries(evs).map(([ev, t]) => [ev, [{ hooks: [h(t)] }]]));
  }
  codexInstalled() { try { return Control.installedIn(this.readCodexHooks().data.hooks); } catch { return null; } }
  installCodex() {
    const { data, raw } = this.readCodexHooks();
    const backup = this.codexHooksPath + '.before-glassbox';
    if (raw != null && !fs.existsSync(backup)) fs.writeFileSync(backup, raw);
    const hooks = Control.strip(data.hooks);
    for (const [ev, groups] of Object.entries(this.codexHooksObject())) hooks[ev] = [...(hooks[ev] || []), ...groups];
    writeJsonAtomic(this.codexHooksPath, { ...data, hooks });
  }
  uninstallCodex() {
    if (!fs.existsSync(this.codexHooksPath)) return;
    const { data } = this.readCodexHooks();
    const hooks = Control.strip(data.hooks);
    // Glassbox made the file and nothing else is in it: remove it, as it was before.
    if (!Object.keys(hooks).length && Object.keys(data).every((k) => k === 'hooks' || k === 'description')) { fs.unlinkSync(this.codexHooksPath); return; }
    const next = { ...data };
    if (Object.keys(hooks).length) next.hooks = hooks; else delete next.hooks;
    writeJsonAtomic(this.codexHooksPath, next);
  }

  // ---------- Codex: Glassbox's MCP server in config.toml, plus a skill ----------
  // config.toml is edited as text so the person's formatting and comments stay exactly as they
  // were: Glassbox appends one marked block and removes only that block.
  get codexConfigPath() { return path.join(codexDir(), 'config.toml'); }
  get codexSkillDir() { return path.join(codexDir(), 'skills', 'glassbox'); }
  codexToolsInstalled() {
    try { const m = TOML_BLOCK.exec(fs.readFileSync(this.codexConfigPath, 'utf8')); return m ? m[0] : null; } catch { return null; }
  }
  installCodexTools() {
    const f = this.codexConfigPath;
    const raw = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
    if (/^\s*\[mcp_servers\.glassbox\]/m.test(raw.replace(TOML_BLOCK, ''))) {
      const e = new Error('Your Codex config.toml already has a "glassbox" MCP server that Glassbox didn\'t add, so it left the file untouched.'); e.userFacing = true; throw e;
    }
    const backup = f + '.before-glassbox';
    if (raw && !fs.existsSync(backup)) fs.writeFileSync(backup, raw);
    const { command, args } = mcpCommand();
    const lit = (s) => (s.includes("'") ? JSON.stringify(s) : `'${s}'`);
    const block = `${TOML_START}\n[mcp_servers.glassbox]\ncommand = ${lit(command)}\nargs = [${args.map(lit).join(', ')}]\nstartup_timeout_sec = 20\n${TOML_END}\n`;
    const rest = raw.replace(TOML_BLOCK, '').replace(/\s*$/, '');
    fs.writeFileSync(f, (rest ? rest + '\n\n' : '') + block);
    fs.mkdirSync(this.codexSkillDir, { recursive: true });
    fs.writeFileSync(path.join(this.codexSkillDir, 'SKILL.md'), require('./codex-skill'));
    fs.writeFileSync(path.join(this.codexSkillDir, '.added-by-glassbox'), 'Glassbox removes this folder when you turn off "Glassbox tools for Codex".\n');
  }
  uninstallCodexTools() {
    const f = this.codexConfigPath;
    if (fs.existsSync(f)) {
      const raw = fs.readFileSync(f, 'utf8');
      if (TOML_BLOCK.test(raw)) fs.writeFileSync(f, raw.replace(TOML_BLOCK, '').replace(/\s*$/, '\n'));
    }
    if (fs.existsSync(path.join(this.codexSkillDir, '.added-by-glassbox'))) fs.rmSync(this.codexSkillDir, { recursive: true, force: true });
  }

  // Settings file passed to sessions Glassbox starts itself, so they are controllable even
  // when Live control is off for the rest of the computer.
  launchSettingsFile() {
    const f = path.join(this.app.dataDir, 'launch-settings.json');
    writeJsonAtomic(f, { hooks: this.hooksObject() });
    return f;
  }

  // ---------- per-session control state ----------
  ctl(sid) {
    let c = this.ctls.get(sid);
    if (!c) { c = { paused: false, approveHere: false, autoPause: [], queue: [], pending: new Map() }; this.ctls.set(sid, c); }
    return c;
  }

  publicCtl(sid) {
    const c = this.ctls.get(sid);
    if (!c) return { paused: false, approveHere: false, autoPause: [], queue: [], pending: [] };
    return {
      paused: c.paused, approveHere: c.approveHere, autoPause: c.autoPause,
      queue: c.queue.slice(-30).map(({ id, text, mode, createdAt, deliveredAt, via }) => ({ id, text, mode, createdAt, deliveredAt, via })),
      pending: [...c.pending.values()].map(({ key, kind, toolName, title, sub, cat, input, agentId, since, reason }) => ({ key, kind, toolName, title, sub, cat, input, agentId, since, reason })),
    };
  }
  changed(sid) { this.emit('control', sid, this.publicCtl(sid)); }

  setPaused(sid, on) {
    const c = this.ctl(sid);
    c.paused = !!on;
    if (!on) for (const p of c.pending.values()) if (p.kind === 'pretool') p.resolve({ decision: 'allow' });
    this.changed(sid);
  }

  // Pause automatically before certain kinds of action: 'run', 'edit', 'web', or 'any'.
  setAutoPause(sid, cats) {
    const c = this.ctl(sid);
    const ok = ['run', 'edit', 'web', 'delegate', 'any'];
    c.autoPause = [...new Set((cats || []).filter((x) => ok.includes(x)))];
    this.changed(sid);
  }

  shouldHold(sid, cat) {
    const c = this.ctl(sid);
    if (c.paused) return 'paused';
    if (c.autoPause.includes('any') || c.autoPause.includes(cat)) return 'auto';
    return null;
  }

  // Let exactly one held action through and stay paused.
  stepOnce(sid) {
    const c = this.ctl(sid);
    const first = [...c.pending.values()].sort((a, b) => a.since - b.since)[0];
    if (first) first.resolve({ decision: 'allow' });
    c.paused = true;
    this.changed(sid);
  }

  decide(sid, key, decision, note) {
    const c = this.ctl(sid);
    const p = c.pending.get(key);
    if (!p) return false;
    p.resolve({ decision, note: note ? String(note).slice(0, 4000) : '' });
    return true;
  }

  queueMessage(sid, text, mode) {
    const c = this.ctl(sid);
    const m = { id: crypto.randomUUID(), text: String(text).slice(0, 8000), mode: mode === 'redirect' ? 'redirect' : 'next', createdAt: Date.now(), deliveredAt: null };
    c.queue.push(m);
    // If an action is being held right now, a redirect answers it immediately.
    if (m.mode === 'redirect') {
      const held = [...c.pending.values()].find((p) => p.kind === 'pretool');
      if (held) { this.markDelivered(sid, [m], 'blocked the held action'); held.resolve({ decision: 'block', note: m.text, viaQueue: true }); }
    }
    this.changed(sid);
    return m;
  }

  undelivered(sid, modes) {
    const c = this.ctls.get(sid);
    if (!c) return [];
    return c.queue.filter((m) => !m.deliveredAt && (!modes || modes.includes(m.mode)));
  }
  markDelivered(sid, msgs, via) {
    const now = Date.now();
    for (const m of msgs) { m.deliveredAt = now; m.via = via; }
    this.changed(sid);
  }

  static note(msgs) {
    if (msgs.length === 1) return `Message from the user, who is watching this session live in Glassbox: "${msgs[0].text}"`;
    return 'Messages from the user, who is watching this session live in Glassbox:\n' + msgs.map((m, i) => `${i + 1}. "${m.text}"`).join('\n');
  }

  setLive(sid, patch) {
    const prev = this.live.get(sid) || {};
    const next = { ...prev, ...patch, at: Date.now() };
    this.live.set(sid, next);
    this.emit('live', sid, next);
  }
  liveFor(sid) {
    const l = this.live.get(sid);
    if (!l) return null;
    if (Date.now() - l.at > 30 * 60 * 1000 && l.state !== 'ended') return { ...l, state: 'stale' };
    return l;
  }

  hold(sid, kind, body, onAbort, reason) {
    const c = this.ctl(sid);
    const key = body.tool_use_id || `${kind}:${body.tool_name}:${JSON.stringify(body.tool_input || {}).slice(0, 200)}`;
    const existing = c.pending.get(key);
    if (existing) return existing.promise;
    const d = describeTool(body.tool_name || 'tool', body.tool_input);
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    const p = {
      key, kind, toolName: body.tool_name, title: d.title, sub: d.sub, cat: d.cat,
      input: body.tool_input, agentId: body.agent_id || null, since: Date.now(), promise, reason: reason || null,
      resolve: (v) => { if (c.pending.get(key) === p) c.pending.delete(key); resolve(v); this.changed(sid); },
    };
    c.pending.set(key, p);
    if (onAbort) onAbort(() => { if (c.pending.get(key) === p) { c.pending.delete(key); this.changed(sid); } });
    this.changed(sid);
    return promise;
  }

  // ---------- the hook endpoint ----------
  async handle(body, onAbort) {
    const ev = body.hook_event_name;
    const sid = body.session_id;
    if (!ev || !sid) return '';
    this.app.noteHookSession(sid, body.transcript_path, body.cwd);
    const c = this.ctl(sid);
    const tool = body.tool_name ? describeTool(body.tool_name, body.tool_input) : null;

    switch (ev) {
      case 'SessionStart': this.setLive(sid, { state: 'idle', note: 'Session started', tool: null }); return '';
      case 'SessionEnd': this.setLive(sid, { state: 'ended', note: 'Session closed', tool: null }); return '';
      case 'UserPromptSubmit': {
        this.setLive(sid, { state: 'thinking', note: 'Working on your prompt', tool: null });
        const q = this.undelivered(sid, ['next', 'redirect']);
        if (q.length) { this.markDelivered(sid, q, 'with your next prompt'); return { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: Control.note(q) } }; }
        return '';
      }
      case 'PreToolUse': {
        const redirect = this.undelivered(sid, ['redirect']);
        if (redirect.length) {
          this.markDelivered(sid, redirect, 'blocked the next action');
          this.setLive(sid, { state: 'thinking', note: 'Redirected by you', tool: null });
          return deny(`The user, watching this session live in Glassbox, stopped this action before it ran and sent: ${redirect.map((m) => `"${m.text}"`).join(' / ')}. Follow their message before continuing.`);
        }
        this.setLive(sid, { state: 'tool', tool: { name: body.tool_name, title: tool.title, cat: tool.cat, since: Date.now(), agentId: body.agent_id || null }, note: null });
        const why = this.shouldHold(sid, tool.cat);
        if (why) {
          this.setLive(sid, { state: 'held', note: `${why === 'auto' ? 'Auto-paused' : 'Paused'} before: ${tool.title}` });
          const r = await this.hold(sid, 'pretool', body, onAbort, why);
          if (r && r.decision === 'block') {
            this.setLive(sid, { state: 'thinking', note: 'You blocked an action', tool: null });
            const said = r.note ? ` and said: "${r.note}"` : '';
            return deny(`The user, watching this session live in Glassbox, blocked this action${said}. Do not retry it unchanged; adjust your approach.`);
          }
          this.setLive(sid, { state: 'tool', note: null });
        }
        return '';
      }
      case 'PermissionRequest': {
        if (c.approveHere || this.app.config.answerPromptsHere) {
          this.setLive(sid, { state: 'permission', note: `Needs your OK: ${tool.title}` });
          const r = await this.hold(sid, 'permission', body, onAbort);
          if (!r) return '';
          this.setLive(sid, { state: 'tool', note: null });
          if (r.decision === 'allow') return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } };
          const said = r.note ? ` They said: "${r.note}"` : '';
          return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: `The user declined this in Glassbox.${said}` } } };
        }
        this.setLive(sid, { state: 'permission', note: `Waiting for permission in the terminal: ${tool.title}` });
        return '';
      }
      case 'PostToolUse': case 'PostToolUseFailure': {
        this.setLive(sid, { state: 'thinking', tool: null, note: ev === 'PostToolUseFailure' ? `${tool ? tool.title : 'Action'} failed` : null });
        const q = this.undelivered(sid, ['next']);
        if (q.length) { this.markDelivered(sid, q, 'after its last action'); return { hookSpecificOutput: { hookEventName: ev, additionalContext: Control.note(q) } }; }
        return '';
      }
      case 'Stop': {
        const q = this.undelivered(sid, ['next', 'redirect']);
        if (q.length) {
          this.markDelivered(sid, q, 'kept it going before it stopped');
          this.setLive(sid, { state: 'thinking', note: 'Continuing with your message' });
          return { decision: 'block', reason: Control.note(q) + '\nRespond to this before ending your turn.' };
        }
        this.setLive(sid, { state: 'idle', tool: null, note: 'Finished its turn' });
        return '';
      }
      case 'SubagentStart': {
        const l = this.live.get(sid) || {};
        this.setLive(sid, { helpers: (l.helpers || 0) + 1, note: `Started a helper (${body.agent_type || 'agent'})` });
        return '';
      }
      case 'SubagentStop': {
        const l = this.live.get(sid) || {};
        this.setLive(sid, { helpers: Math.max(0, (l.helpers || 1) - 1) });
        return '';
      }
      case 'Notification': {
        const msg = oneLine(body.message || '', 140);
        const waiting = /permission|approve|waiting|input/i.test(msg) || /permission_prompt|idle_prompt|elicitation/.test(body.notification_type || '');
        this.setLive(sid, { state: waiting ? (/permission/i.test(msg) ? 'permission' : 'idle') : (this.live.get(sid) || {}).state || 'idle', note: msg || null });
        return '';
      }
      default: return '';
    }
  }
}

function deny(reason) {
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } };
}

module.exports = { Control, MARK, ARG, hookCommand, mcpCommand };
