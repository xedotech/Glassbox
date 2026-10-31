'use strict';
// Starts agents from inside Glassbox (with the person's own Claude Code / Codex login),
// and asks the person's own Claude or Codex to explain and fact-check a moment of a session.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnTool, runTool, killTree, clip, oneLine, IS_WIN } = require('./util');
const { CodexApp } = require('./codex-app');

const SCENE_SHAPE = `{
  "kind": "experiment | investigation | edit | debugging | planning | research | setup | other",
  "headline": "at most 10 words",
  "plain": "2-3 sentences in plain words a smart non-expert can follow",
  "goal": "what it is trying to find out or achieve",
  "parts": [{ "name": "...", "role": "e.g. arm A, baseline, hypothesis, file, dataset", "detail": "one line" }],
  "held_constant": ["things kept the same across the comparison"],
  "measuring": ["what it measures or checks"],
  "status": "planned | running | finished | failed",
  "result": "what happened so far, in one or two sentences, or empty",
  "claims": [{ "claim": "a specific thing the agent said it is doing", "verdict": "supported | contradicted | unverified", "evidence": "the command, code line or output that shows it" }],
  "watch_for": "one thing the person should keep an eye on next"
}`;

function extractJson(text) {
  if (!text) return null;
  const s = String(text);
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(s.slice(start, end + 1)); } catch { return null; }
}

class Agents {
  constructor(app) {
    this.app = app;
    this.launched = new Map();
    this.cache = new Map();
  }

  publicLaunch(sid) {
    const l = this.launched.get(sid);
    if (!l) return null;
    return { sessionId: sid, agent: l.agent, state: l.state, mode: l.mode, cwd: l.cwd, startedAt: l.startedAt, error: l.error || null, lastResult: l.lastResult || null, canFollowUp: l.agent === 'claude' || !!(l.app && l.proc) };
  }
  setState(sid, patch) {
    const l = this.launched.get(sid);
    if (!l) return;
    Object.assign(l, patch);
    this.app.broadcast('launch', this.publicLaunch(sid));
  }

  // ---------- starting agents ----------
  async launch({ agent, cwd, prompt, mode }) {
    if (!prompt || !String(prompt).trim()) throw Object.assign(new Error('Write what you want the agent to do.'), { userFacing: true });
    cwd = String(cwd || '').trim().replace(/^"(.*)"$/, '$1');
    let st = null;
    try { st = fs.statSync(cwd); } catch { /* checked below */ }
    if (!st || !st.isDirectory()) throw Object.assign(new Error(`That folder doesn't exist: ${cwd || '(empty)'}`), { userFacing: true });
    const exe = this.app.accounts.exe(agent);
    if (!exe) throw Object.assign(new Error(`${agent === 'codex' ? 'Codex' : 'Claude Code'} isn't installed. Open Accounts to install it.`), { userFacing: true });
    return agent === 'codex' ? this.launchCodex(exe, cwd, prompt, mode) : this.launchClaude(exe, cwd, prompt, mode);
  }

  claudeArgs(mode, extra) {
    const args = ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose', ...extra];
    args.push('--permission-mode', mode === 'full' ? 'bypassPermissions' : mode === 'edits' ? 'acceptEdits' : 'default');
    if (!this.app.control.isInstalled()) args.push('--settings', this.app.control.launchSettingsFile());
    return args;
  }

  startClaudeProcess(sid, exe, cwd, args, l) {
    // Agents Glassbox starts always report model-call timing to it.
    const env = { ...process.env, ...this.app.control.otelEnv() };
    const child = spawnTool(exe, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: !IS_WIN });
    child.__group = !IS_WIN;
    l.proc = child; l.error = null;
    let buf = '';
    let errTail = '';
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        let o; try { o = JSON.parse(line); } catch { continue; }
        if (o.type === 'system' && o.subtype === 'init') { this.setState(sid, { state: 'working' }); this.app.store.scanSoon(); }
        else if (o.type === 'assistant') { if (l.state !== 'working') this.setState(sid, { state: 'working' }); }
        else if (o.type === 'result') {
          this.setState(sid, { state: 'idle', lastResult: { ok: !o.is_error, text: clip(o.result || '', 2000), costUsd: o.total_cost_usd || null, turns: o.num_turns || null } });
          this.app.control.setLive(sid, { state: 'idle', tool: null, note: o.is_error ? 'Finished with an error' : 'Finished — send a follow-up any time' });
        }
      }
    });
    child.stderr.on('data', (d) => { errTail = (errTail + d).slice(-4000); });
    child.stdin.on('error', () => {});
    child.on('error', (e) => this.setState(sid, { state: 'exited', error: e.message }));
    child.on('close', (code) => {
      if (l.proc !== child) return;
      l.proc = null;
      const error = code && code !== 0 && code !== 143 ? (errTail.trim().split('\n').slice(-4).join('\n') || `Exited with code ${code}`) : null;
      this.setState(sid, { state: 'exited', error });
      this.app.control.setLive(sid, { state: 'ended', tool: null, note: error ? 'Stopped with an error' : 'Session ended' });
    });
    return child;
  }

  sendUserMessage(l, sid, text) {
    const msg = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: String(text) }] }, parent_tool_use_id: null, session_id: sid };
    return new Promise((resolve, reject) => {
      if (!l.proc || !l.proc.stdin || !l.proc.stdin.writable) return reject(Object.assign(new Error('The agent connection closed. Your message was not sent.'), { userFacing: true }));
      l.proc.stdin.write(JSON.stringify(msg) + '\n', (err) => err ? reject(Object.assign(new Error('Couldn’t send to the agent. Try again after checking its connection.'), { userFacing: true })) : resolve(true));
    });
  }

  async launchClaude(exe, cwd, prompt, mode) {
    const sid = crypto.randomUUID();
    const l = { agent: 'claude', exe, cwd, mode: mode || 'ask', state: 'starting', startedAt: Date.now(), prompt };
    this.launched.set(sid, l);
    const ctl = this.app.control.ctl(sid);
    ctl.approveHere = mode !== 'full';
    this.app.registerLaunched(sid, 'claude', cwd, prompt);
    this.startClaudeProcess(sid, exe, cwd, this.claudeArgs(mode, ['--session-id', sid]), l);
    await this.sendUserMessage(l, sid, prompt);
    this.app.control.setLive(sid, { state: 'thinking', note: 'Starting…', tool: null });
    this.setState(sid, { state: 'starting' });
    return { sessionId: sid };
  }

  // Codex through its app-server: live items, approvals answered in Glassbox, and messages
  // that join the running turn. Approvals: "ask" asks before anything not known to be safe,
  // "edits" lets it change the folder and asks for more, "full" never asks.
  async launchCodex(exe, cwd, prompt, mode) {
    const sandbox = mode === 'full' ? 'danger-full-access' : mode === 'edits' ? 'workspace-write' : 'read-only';
    const approvalPolicy = mode === 'full' ? 'never' : mode === 'edits' ? 'on-request' : 'untrusted';
    const l = { agent: 'codex', exe, cwd, mode: mode || 'ask', state: 'starting', startedAt: Date.now(), prompt };
    const app = l.app = new CodexApp(exe, cwd);
    l.proc = app.start();
    let sid = null;
    app.on('exit', (error) => {
      l.proc = null;
      if (sid) { this.setState(sid, { state: 'exited', error: error || null }); this.app.control.setLive(sid, { state: 'ended', tool: null, note: error ? 'Stopped with an error' : 'Session ended' }); }
    });
    try { sid = await app.open({ sandbox, approvalPolicy }); } catch (e) {
      try { killTree(l.proc); } catch { /* gone */ }
      throw Object.assign(new Error(`Codex didn't start: ${e.message}${app.errTail ? ' — ' + oneLine(app.errTail, 200) : ''}`), { userFacing: true });
    }
    this.launched.set(sid, l);
    this.app.control.ctl(sid).approveHere = true;
    this.app.registerLaunched(sid, 'codex', cwd, prompt);
    app.on('notification', (method, p) => {
      if (method === 'turn/started') { this.setState(sid, { state: 'working' }); this.app.control.setLive(sid, { state: 'thinking', note: null }); }
      else if (method === 'turn/completed') {
        const failed = p.turn && p.turn.status === 'failed';
        this.setState(sid, { state: 'idle', error: failed ? oneLine((p.turn.error && p.turn.error.message) || 'The turn failed', 300) : null });
        this.app.control.setLive(sid, { state: 'idle', tool: null, note: failed ? 'Finished with an error' : 'Finished — send a follow-up any time' });
      } else if (method === 'item/started' && p.item && /commandExecution|fileChange|mcpToolCall|webSearch/.test(p.item.type)) {
        this.app.control.setLive(sid, { state: 'tool', tool: { name: p.item.type, title: p.item.command || p.item.type, cat: p.item.type === 'fileChange' ? 'edit' : p.item.type === 'webSearch' ? 'web' : 'run', since: Date.now() }, note: null });
      }
      if (method === 'item/completed' || method === 'turn/completed') this.app.runs.core.scanSoon();
    });
    // Approval requests become permission cards in Glassbox, answered by the person.
    app.on('request', async (method, p, reply) => {
      if (!/requestApproval$|Approval$/.test(method)) return reply({});
      const file = /fileChange|applyPatch/i.test(method);
      const body = { tool_name: file ? 'apply_patch' : 'shell', tool_input: file ? { input: p.reason || 'Change files' } : { command: p.command || '' }, tool_use_id: p.itemId || `${method}:${Date.now()}` };
      this.app.control.setLive(sid, { state: 'permission', note: `Needs your OK: ${file ? 'change files' : oneLine(p.command || 'run a command', 80)}` });
      const r = await this.app.control.hold(sid, 'permission', body, null, 'approval');
      this.app.control.setLive(sid, { state: 'tool', note: null });
      if (r && r.decision === 'allow') return reply({ decision: 'accept' });
      reply({ decision: 'decline' });
      if (r && r.note) app.say(`The user declined that in Glassbox and said: "${r.note}"`).catch(() => {});
    });
    await app.say(prompt);
    this.setState(sid, { state: 'working' });
    this.app.control.setLive(sid, { state: 'thinking', note: 'Starting…', tool: null });
    return { sessionId: sid };
  }

  async followUp(sid, text) {
    const l = this.launched.get(sid);
    if (l && l.agent === 'codex' && l.app && l.proc) {
      try { await l.app.say(text); } catch (e) { throw Object.assign(new Error(`Codex did not accept the message: ${e.message}`), { userFacing: true }); }
      this.setState(sid, { state: 'working' });
      return true;
    }
    if (!l || l.agent !== 'claude') throw Object.assign(new Error('That agent is no longer connected. Your message was not sent.'), { userFacing: true });
    if (!l.proc) {
      // The process ended: pick the same conversation back up.
      this.startClaudeProcess(sid, l.exe, l.cwd, this.claudeArgs(l.mode, ['--resume', sid]), l);
    }
    await this.sendUserMessage(l, sid, text);
    this.setState(sid, { state: 'working' });
    this.app.control.setLive(sid, { state: 'thinking', note: 'Working on your follow-up', tool: null });
    return true;
  }

  stop(sid) {
    const l = this.launched.get(sid);
    if (!l || !l.proc) return false;
    killTree(l.proc);
    return true;
  }

  stopAll() { for (const l of this.launched.values()) if (l.proc) killTree(l.proc); }

  // ---------- explain / fact-check / ask ----------
  contextFor(s, ev) {
    const list = s.events.filter((e) => e.agent === ev.agent);
    const i = list.indexOf(ev);
    let thought = null; let actions = [];
    if (ev.kind === 'thought' || ev.kind === 'say' || ev.kind === 'user') {
      thought = ev;
      for (let j = i + 1; j < list.length && actions.length < 10; j++) {
        if (list[j].kind === 'thought' || list[j].kind === 'user') break;
        if (list[j].kind === 'tool') actions.push(list[j]);
        if (list[j].kind === 'say' && actions.length) break;
      }
    } else {
      for (let j = i - 1; j >= 0 && j >= i - 8; j--) if (list[j].kind === 'thought' || list[j].kind === 'say') { thought = list[j]; break; }
      actions = list.slice(i, i + 5).filter((e) => e.kind === 'tool');
    }
    const prompt = [...s.events].reverse().find((e) => e.kind === 'user' && e.agent === 'main' && (!ev.t || !e.t || e.t <= ev.t));
    const lines = [];
    if (prompt) lines.push('--- WHAT THE PERSON ASKED THE AGENT ---', clip(prompt.text, 1500), '');
    lines.push('--- WHAT THE AGENT SAID IT WAS THINKING ---', thought ? clip(thought.text, 5000) : '(no thought recorded right before this)', '');
    lines.push('--- WHAT IT DID NEXT (exact actions and results) ---');
    if (!actions.length) lines.push('(no actions yet)');
    actions.forEach((a, k) => {
      lines.push(`[${k + 1}] ${a.name}: ${a.title}`);
      if (a.command) lines.push('    command: ' + clip(a.command, 1500));
      else if (a.input) lines.push('    input: ' + clip(typeof a.input === 'string' ? a.input : JSON.stringify(a.input), 2500));
      lines.push(`    status: ${a.status}`);
      if (a.output) lines.push('    result: ' + clip(a.output, 2500).split('\n').join('\n    '));
    });
    return { text: lines.join('\n'), running: actions.some((a) => a.status === 'running'), thought, actions };
  }

  async runModel(promptText) {
    const acc = await this.app.accounts.status(false).catch(() => null);
    const useClaude = acc && acc.claude && acc.claude.signedIn;
    const useCodex = acc && acc.codex && acc.codex.signedIn;
    const scratch = path.join(this.app.dataDir, 'scratch');
    fs.mkdirSync(scratch, { recursive: true });
    if (useClaude) {
      const exe = this.app.accounts.exe('claude');
      const base = ['-p', '--output-format', 'json', '--tools', '', '--no-session-persistence', '--setting-sources', 'project,local'];
      let r = await runTool(exe, [...base, '--model', 'haiku'], { input: promptText, timeout: 120000, cwd: scratch });
      if (r.code !== 0 && !/"result"/.test(r.stdout)) r = await runTool(exe, base, { input: promptText, timeout: 120000, cwd: scratch });
      const out = extractJson(r.stdout);
      if (out && typeof out.result === 'string' && !out.is_error) return { text: out.result, via: 'Claude' };
      throw Object.assign(new Error(oneLine((out && out.result) || r.stderr || 'Claude could not answer right now.', 300)), { userFacing: true });
    }
    if (useCodex) {
      const exe = this.app.accounts.exe('codex');
      const r = await runTool(exe, ['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '-'], { input: promptText, timeout: 180000, cwd: scratch });
      if (r.code === 0 && r.stdout.trim()) return { text: r.stdout.trim(), via: 'Codex' };
      throw Object.assign(new Error(oneLine(r.stderr || 'Codex could not answer right now.', 300)), { userFacing: true });
    }
    throw Object.assign(new Error('Sign in to Claude or ChatGPT (Codex) in Accounts to get explanations.'), { userFacing: true, needsSignIn: true });
  }

  // Explain & fact-check / ask about one step of a run, using the person's own Claude or Codex.
  // The record given to the model: the thought just before, the step, and what that agent did next.
  async explainStep(runId, stepId, question) {
    const b = this.app.runs.core.open(runId);
    const s = b && b.steps.find((x) => x.id === stepId);
    if (!s) throw Object.assign(new Error('That step is no longer available.'), { userFacing: true });
    const why = s.meta.why ? b.steps.find((x) => x.id === s.meta.why) : null;
    const idx = b.steps.indexOf(s);
    const acts = [s, ...b.steps.slice(idx + 1).filter((x) => x.agent === s.agent && (x.kind === 'tool' || x.kind === 'say')).slice(0, 7)];
    const a = b.agents.get(s.agent);
    const lines = [`--- SESSION ---`, `Agent: ${a ? a.name : 'agent'} in ${b.run.cwd || 'an unknown folder'}`, `First request: ${clip(b.run.firstPrompt || '', 800)}`, '',
      '--- WHAT THE AGENT SAID IT WAS THINKING ---', why ? clip(why.text || why.title, 5000) : '(no thought recorded right before this)', '',
      '--- WHAT IT DID NEXT (exact actions and results) ---'];
    acts.forEach((x, k) => {
      lines.push(`[${k + 1}] ${x.kind === 'say' ? 'said' : x.tool || x.sub}: ${x.title}`);
      if (x.kind === 'say' && x.text) lines.push('    ' + clip(x.text, 1500));
      if (x.meta.command) lines.push('    command: ' + clip(x.meta.command, 1500));
      else if (x.input) lines.push('    input: ' + clip(typeof x.input === 'string' ? x.input : JSON.stringify(x.input), 2500));
      if (x.kind === 'tool') lines.push(`    status: ${x.status}`);
      if (x.output) lines.push('    result: ' + clip(x.output, 2500).split('\n').join('\n    '));
    });
    const text = lines.join('\n');
    const running = acts.some((x) => x.status === 'working');
    const key = `${runId}|${stepId}|${question || ''}|${acts.map((x) => x.status).join(',')}`;
    if (this.cache.has(key)) return this.cache.get(key);
    let res;
    if (question) {
      const r = await this.runModel(['A person is watching an AI coding agent work, using a viewer called Glassbox. They have a question about one moment of the session.',
        'Answer in 2-6 short sentences, plainly and concretely. Base the answer only on the record below; say so if the record does not show it.', '', text, '', "--- THE PERSON'S QUESTION ---", question.slice(0, 2000)].join('\n'));
      res = { answer: r.text.trim(), via: r.via };
    } else {
      const r = await this.runModel(['You are the narrator inside Glassbox, an app that lets a person SEE what an AI coding agent is actually doing.',
        'Below is one moment of a session: what the agent said it was thinking, then the exact actions it took next and what came back.',
        'Turn it into a structured scene in plain words. Be concrete and use only what is in the record; never invent numbers.',
        'Then fact-check it: list the specific claims the agent made about what it is doing. For each say whether the actions and outputs support it, contradict it, or do not show either way, quoting the evidence briefly.',
        'Reply with ONLY one JSON object, no other text, in this shape:', SCENE_SHAPE, '', text].join('\n'));
      const scene = extractJson(r.text);
      if (!scene) throw Object.assign(new Error('The explanation came back in an unexpected format. Try again.'), { userFacing: true });
      res = { scene, via: r.via };
    }
    if (!running) this.cache.set(key, res);
    return res;
  }

  async explain(sid, eventId, question) {
    const s = this.app.store.load(sid);
    if (!s) throw Object.assign(new Error('Session not found'), { userFacing: true });
    const ev = s.byId.get(eventId);
    if (!ev) throw Object.assign(new Error('That step is no longer available'), { userFacing: true });
    if (s.virtual && this.app.demo) {
      const baked = this.app.demo.explain(eventId, question);
      if (baked) return baked;
    }
    const ctx = this.contextFor(s, ev);
    const key = `${sid}|${eventId}|${question || ''}|${ctx.actions.map((a) => a.status + (a.output || '').length).join(',')}`;
    if (this.cache.has(key)) return this.cache.get(key);

    let prompt;
    if (question) {
      prompt = [
        'A person is watching an AI coding agent work, using a viewer called Glassbox. They have a question about one moment of the session.',
        'Answer in 2-6 short sentences, plainly and concretely. Base the answer only on the record below; say so if the record does not show it.',
        '', ctx.text, '', `--- THE PERSON'S QUESTION ---`, String(question).slice(0, 2000),
      ].join('\n');
      const r = await this.runModel(prompt);
      const res = { answer: r.text.trim(), via: r.via };
      if (!ctx.running) this.cache.set(key, res);
      return res;
    }
    prompt = [
      'You are the narrator inside Glassbox, an app that lets a person SEE what an AI coding agent is actually doing.',
      'Below is one moment of a session: what the agent said it was thinking, then the exact actions it took next and what came back.',
      'Turn it into a structured scene in plain words. Be concrete and use only what is in the record; never invent numbers.',
      'Then fact-check it: list the specific claims the agent made about what it is doing (for example "same update schedule", "small experiment", "all tests pass").',
      'For each claim say whether the actions and outputs support it, contradict it, or do not show either way, quoting the evidence briefly.',
      'Reply with ONLY one JSON object, no other text, in this shape:', SCENE_SHAPE, '', ctx.text,
    ].join('\n');
    const r = await this.runModel(prompt);
    const scene = extractJson(r.text);
    if (!scene) throw Object.assign(new Error('The explanation came back in an unexpected format. Try again.'), { userFacing: true });
    const res = { scene, via: r.via };
    if (!ctx.running) this.cache.set(key, res);
    return res;
  }
}

module.exports = { Agents };
