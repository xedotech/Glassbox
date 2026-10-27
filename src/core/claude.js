'use strict';
// Claude Code transcripts → the shared run model. Handles the main transcript, helper
// (subagent) transcripts, Claude app sessions (same format) and every entry type seen
// on Claude Code 2.1.216–2.1.308 (research/FORMAT_REPORT.md). Unknown types are counted,
// never dropped silently: their raw lines stay reachable through each run's sources.
const path = require('path');
const { userTextKind, blocksText } = require('../parsers');
const { oneLine, clip } = require('../util');
const { gbKind, noteFields, imageResult, addImageVersions } = require('./gbtools');
const { describe, modelLabel } = require('./describe');

const MAIN = 'main';
const DENIED = /doesn't want to proceed|was rejected by the user|user (rejected|denied)|Permission to use .* (has been|was) denied|blocked by (a )?hook|tool use was rejected/i;
const INTERRUPTED = /^\[Request interrupted by user/;

// A helper is best named by the short description its lead gave the hand-off; failing that,
// by its type. Generic types like "general-purpose" say less than the job itself.
function helperName(spawn, a) {
  return spawn.meta.helperDesc || (a.name && a.name !== a.role ? a.name : null) || spawn.meta.helperType || a.role || 'Helper';
}

// A short name from a helper's job, for helpers started without a description:
// "You are a hostile reviewer for a top security venue. …" → "Hostile reviewer for a top security venue".
function taskName(text) {
  let s = String(text || '').replace(/\s+/g, ' ').trim();
  s = s.replace(/^(you are|you're|act as|your (job|task|role) is( to)?)\s+(a |an |the )?/i, '');
  s = s.split(/[.;:!?](?=\s|$)|\n|—|\s[-–]\s/)[0].trim();
  if (!s) return 'Helper';
  s = s[0].toUpperCase() + s.slice(1);
  return s.length > 44 ? s.slice(0, 43).replace(/\s+\S*$/, '').replace(/[,;:\s]+$/, '') + '…' : s;
}

function msgSize(m) {
  if (!m || typeof m !== 'object') return { role: '?', chars: 0 };
  const c = m.content;
  let images = 0;
  if (Array.isArray(c)) for (const x of c) if (x && (x.type === 'image' || (x.type === 'tool_result' && Array.isArray(x.content) && x.content.some((y) => y && y.type === 'image')))) images++;
  return { role: m.role || '?', chars: JSON.stringify(c == null ? '' : c).length, images };
}

function ts(o) { const t = o && o.timestamp ? Date.parse(o.timestamp) : NaN; return Number.isNaN(t) ? null : t; }

// Pull {title, url} pairs out of a WebSearch result, whatever nesting this version used.
function searchPages(results) {
  const out = [];
  const walk = (x, d) => {
    if (!x || d > 4 || out.length >= 30) return;
    if (Array.isArray(x)) { for (const y of x) walk(y, d + 1); return; }
    if (typeof x === 'object') {
      if (typeof x.url === 'string') { out.push({ title: x.title || null, url: x.url }); return; }
      for (const v of Object.values(x)) walk(v, d + 1);
    }
  };
  walk(results, 0);
  return out;
}

class ClaudeReader {
  constructor(b, { sessionId = null } = {}) {
    this.b = b;
    this.sessionId = sessionId;
    this.calls = new Map(); // model-call step key -> last usage seen (to add token deltas once)
    this.spawnByPrompt = new Map(); // helper prompt text -> spawn step
    this.helperSeen = new Set();
    this.youTexts = new Set();
    this.ctxShapes = new Map(); this.ctxBlobs = new Map(); this.ctxReqs = new Map(); this.pendingCtx = new Map();
    b.agent(MAIN, { kind: 'lead', name: 'Claude' });
  }

  // `agentKey` is null for the main transcript, or "agent-<id>" for a helper's file.
  line(o, src, agentKey = null) {
    const b = this.b;
    if (!o || typeof o !== 'object') return;
    const agent = agentKey || (o.isSidechain && o.agentId ? `agent-${o.agentId}` : MAIN);
    const t = ts(o);
    if (agent === MAIN) {
      if (o.cwd && !this.firstCwd) this.firstCwd = o.cwd;
      if (o.cwd) b.set('cwd', o.cwd);
      if (o.gitBranch && o.gitBranch !== 'HEAD') b.set('branch', o.gitBranch);
      if (o.entrypoint === 'claude-desktop' && !b.run.app) b.set('app', 'claude-app');
    }
    if (o.sessionId && !this.sessionId) this.sessionId = o.sessionId;
    b.addVersionSeen(o.version);

    switch (o.type) {
      case 'user': return this.user(o, src, agent, t);
      case 'assistant': return this.assistant(o, src, agent, t);
      case 'system': return this.system(o, src, agent, t);
      case 'attachment': return this.attachment(o, src, agent, t);
      case 'custom-title': b.set('title', o.customTitle || o.title || null); return;
      case 'ai-title': b.set('aiTitle', o.aiTitle || null); return;
      case 'summary': if (!b.run.aiTitle && o.summary) b.set('aiTitle', String(o.summary)); return;
      case 'agent-name': if (o.agentName) b.agent(MAIN, { nickname: o.agentName }); return;
      case 'cost-state':
        b.run.stats.costUsd = o.totalCostUSD != null ? o.totalCostUSD : b.run.stats.costUsd;
        b.set('costState', { apiMs: o.totalAPIDuration || null, toolMs: o.totalToolDuration || null, linesAdded: o.totalLinesAdded || 0, linesRemoved: o.totalLinesRemoved || 0, durationMs: o.totalDuration || null, models: o.modelUsage || null });
        return;
      case 'pr-link': b.set('pr', { number: o.prNumber, url: o.prUrl, repo: o.prRepository }); return;
      case 'file-history-snapshot': return this.snapshot(o, src);
      case 'file-history-delta': return this.delta(o, src);
      case 'api-request-shape': this.ctxShapes.set(o.shapeHash, { system: JSON.stringify((o.shape || {}).system || '').length, tools: ((o.shape || {}).tools || []).length, toolChars: JSON.stringify((o.shape || {}).tools || []).length }); return;
      case 'api-request-blob': this.ctxBlobs.set(o.hash, msgSize(o.message)); return;
      case 'api-request': return this.apiRequest(o, agent, t);
      case 'queue-operation': case 'last-prompt': case 'mode': case 'relocated': case 'bridge-session': case 'atis-latch':
      case 'frame-link': case 'artifact-autoreact-ledger': case 'artifact-comment-monitor': case 'started': case 'result':
        return; // harness bookkeeping, nothing a person needs to see as a step
      default: b.unknown(`claude:${o.type}`);
    }
  }

  // ---------- the person, tool results, helper prompts ----------
  user(o, src, agent, t) {
    const b = this.b;
    const msg = o.message || {};
    if (o.isMeta) return;
    if (o.isCompactSummary) {
      b.step({ kind: 'compaction', agent, t, title: 'Memory squeezed: older steps were summarised', text: blocksText(msg.content), src });
      return;
    }
    const content = typeof msg.content === 'string' ? [{ type: 'text', text: msg.content }] : Array.isArray(msg.content) ? msg.content : [];
    const tur = o.toolUseResult;
    let images = 0;
    for (const c of content) {
      if (!c) continue;
      if (c.type === 'tool_result') this.toolResult(c, tur, src, agent, t);
      else if (c.type === 'image') images += 1;
      else if (c.type === 'text' && c.text) this.userText(c.text, o, src, agent, t, images);
      else if (c.type === 'document') images += 0;
    }
    if (images && agent === MAIN) {
      const last = b.steps[b.steps.length - 1];
      if (last && last.kind === 'you') b.update(last, { meta: { images: (last.meta.images || 0) + images } });
    }
  }

  userText(text, o, src, agent, t) {
    const b = this.b;
    if (INTERRUPTED.test(text.trim())) {
      b.step({ kind: 'note', agent, t, status: 'blocked', title: 'You stopped the agent', src });
      return;
    }
    const k = userTextKind(text);
    if (!k) return;
    if (agent !== MAIN) {
      // A helper's first message is the job its lead handed it.
      if (!this.helperSeen.has(agent)) {
        this.helperSeen.add(agent);
        const spawn = this.spawnByPrompt.get(k.text.trim());
        const a = b.agent(agent, { parent: MAIN, task: clip(k.text, 4000), startedAt: t });
        if (spawn) { b.link(spawn.id, agent, 'spawned'); a.spawnedBy = spawn.id; a.name = helperName(spawn, a); }
        else if (!a.name || a.name === a.role) a.name = taskName(k.text);
        return;
      }
      b.step({ kind: 'note', agent, t, title: 'Message from the lead', text: k.text, src });
      return;
    }
    if (k.kind === 'system') { b.step({ kind: 'note', agent, t, title: k.text, src }); return; }
    const key = `you:${o.promptId || o.uuid || t}`;
    const txt = k.text.trim();
    if (this.youTexts.has(txt) && b.steps.length && b.steps[b.steps.length - 1].kind === 'you') return;
    this.youTexts.add(txt);
    const turnId = o.promptId || o.uuid || `t${b.turns.length + 1}`;
    b.turn(turnId, { agent: MAIN, startedAt: t, prompt: oneLine(txt, 200) });
    b.step({ key, kind: 'you', agent, t, turn: turnId, title: oneLine(txt, 120), text: txt, src, meta: { permissionMode: o.permissionMode || null } });
    if (!b.run.firstPrompt) b.set('firstPrompt', oneLine(txt, 300));
  }

  toolResult(c, tur, src, agent, t) {
    const b = this.b;
    const s = b.get(`tool:${c.tool_use_id}`);
    if (!s) return;
    const text = blocksText(c.content);
    const r = tur && typeof tur === 'object' && !Array.isArray(tur) ? tur : null;
    let status = c.is_error ? 'failed' : 'done';
    if (c.is_error && (DENIED.test(text) || INTERRUPTED.test(text))) status = 'blocked';
    const patch = { status, end: t, src, output: text };
    const meta = {};
    if (Array.isArray(c.content)) {
      const imgs = c.content.filter((x) => x && x.type === 'image').length;
      if (imgs) meta.images = imgs;
    }
    if (r) {
      if (r.stdout != null || r.stderr != null) patch.output = [r.stdout, r.stderr].filter((x) => x && String(x).trim()).join('\n');
      if (r.interrupted) { patch.status = 'blocked'; meta.interrupted = true; }
      if (r.backgroundTaskId) meta.background = r.backgroundTaskId;
      if (r.persistedOutputPath) meta.fullOutputFile = r.persistedOutputPath;
      if (Array.isArray(r.structuredPatch) && r.structuredPatch.length) meta.patch = r.structuredPatch.flatMap((h) => [`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`, ...(h.lines || [])]).slice(0, 500);
      if (r.type === 'create') meta.created = true;
      if (r.file && r.file.numLines) meta.lines = r.file.numLines;
      if (s.tool === 'WebSearch') meta.research = { query: r.query || null, pages: searchPages(r.results), seconds: r.durationSeconds || null };
      if (s.tool === 'WebFetch') meta.research = { url: r.url || null, code: r.code || null, bytes: r.bytes || null, ms: r.durationMs || null, kept: clip(r.result || '', 3000) };
      if (s.tool === 'TodoWrite' && Array.isArray(r.newTodos)) meta.plan = r.newTodos.map((x) => ({ text: x.content || x.activeForm || '', status: x.status || 'pending' }));
      if (s.tool === 'AskUserQuestion' && r.answers) { meta.answers = r.answers; patch.output = Object.entries(r.answers).map(([q, a]) => `${q} → ${a}`).join('\n'); }
      if (typeof r.runId === 'string' && /^wf_/.test(r.runId)) {
        meta.workflowRun = r.runId; meta.workflowName = r.workflowName || null;
        for (const a of b.agents.values()) if (a.workflow === r.runId) this.linkHelper(s, a);
      }
      if (r.agentId) {
        const key = `agent-${r.agentId}`;
        const a = b.agent(key, { parent: agent });
        a.spawnedBy = s.id;
        a.name = helperName(s, a);
        a.state = status === 'done' ? 'done' : status === 'blocked' ? 'blocked' : 'failed';
        a.endedAt = t;
        b.link(s.id, key, 'spawned');
        meta.helper = { agent: key, durationMs: r.totalDurationMs || null, tokens: r.totalTokens || null, toolUses: r.totalToolUseCount || null };
      }
    }
    if (gbKind(s.tool) === 'image' && status === 'done') {
      const res = imageResult(text);
      if (res) { meta.revisedPrompt = res.revisedPrompt; meta.savedPath = res.final; meta.previews = res.previews.length; patch.files = [res.final]; addImageVersions(b, s, res, { t, agent }); }
    }
    patch.meta = meta;
    b.update(s, patch);
    // The thing being made: mark its version as done (or not) now that the edit's outcome is known.
    for (const f of s.files) if (s.sub === 'edit') b.version(f, { key: `edit:${s.id}`, t: s.t, status: patch.status === 'done' ? 'done' : patch.status, step: s.id, agent, op: s.tool === 'Write' ? (meta.created ? 'create' : 'write') : 'edit', ref: { type: s.tool === 'Write' ? 'write' : 'edit', step: s.id } });
  }

  // ---------- the agent ----------
  assistant(o, src, agent, t) {
    const b = this.b;
    const msg = o.message || {};
    if (msg.model && msg.model !== '<synthetic>') {
      b.addModel(msg.model);
      if (!b.agents.get(agent) || !b.agents.get(agent).model) b.agent(agent, { model: msg.model });
    }
    if (o.effort && (!b.agents.get(agent) || !b.agents.get(agent).effort)) b.agent(agent, { effort: typeof o.effort === 'string' ? o.effort : o.effort.level || null });
    if (msg.id && msg.model !== '<synthetic>') this.modelCall(o, msg, src, agent, t);
    const content = Array.isArray(msg.content) ? msg.content : typeof msg.content === 'string' ? [{ type: 'text', text: msg.content }] : [];
    content.forEach((c, i) => {
      if (!c) return;
      const k = `${msg.id || o.uuid}:${i}`;
      if (c.type === 'thinking' || c.type === 'redacted_thinking') {
        const text = (c.thinking || '').trim();
        if (!text) b.limit('thinking-hidden', 'Some of Claude\'s thinking was not kept as readable text, so it is shown as "thought privately".');
        b.step({ key: `think:${k}`, kind: 'think', agent, t, title: text ? oneLine(text, 120) : 'Thought privately', text: text || null, src, meta: text ? {} : { hidden: true } });
      } else if (c.type === 'text') {
        const text = (c.text || '').trim();
        if (!text || text === '(no content)') return;
        b.step({ key: `say:${k}`, kind: 'say', agent, t, title: oneLine(text, 120), text, src });
      } else if (c.type === 'tool_use') {
        this.toolUse(c, src, agent, t);
      } else b.unknown(`claude:block:${c.type}`);
    });
  }

  // What a model call was sent (Claude Code 2.1.308+): each request names an earlier one as
  // its base, keeps that one's first `keep` messages and adds `tail` (stored messages by hash,
  // or inline). Sizes are characters; the view shows them as approximate tokens.
  apiRequest(o, agent, t) {
    const base = o.base && this.ctxReqs.get(o.base);
    const msgs = (base ? base.msgs.slice(0, o.keep || 0) : []).concat((o.tail || []).map((h) => (typeof h === 'string' ? this.ctxBlobs.get(h) || { role: '?', chars: 0, missing: true } : msgSize(h))));
    this.ctxReqs.set(o.id, { msgs });
    if (this.ctxReqs.size > 400) this.ctxReqs.delete(this.ctxReqs.keys().next().value);
    const shape = this.ctxShapes.get(o.shapeHash) || null;
    const by = { user: 0, assistant: 0, other: 0 };
    let images = 0;
    for (const m of msgs) { by[m.role === 'user' || m.role === 'assistant' ? m.role : 'other'] += m.chars; images += m.images || 0; }
    const p = o.params || {};
    this.pendingCtx.set(agent, {
      t, querySource: o.querySource || null, model: p.model || null, effort: p.output_config && p.output_config.effort || null, thinking: p.thinking && p.thinking.type || null,
      systemChars: shape ? shape.system : null, tools: shape ? shape.tools : null, toolChars: shape ? shape.toolChars : null,
      messages: msgs.length, userChars: by.user, assistantChars: by.assistant, otherChars: by.other, images, unknown: msgs.filter((m) => m.missing).length,
    });
    this.b.run.contextRecords = (this.b.run.contextRecords || 0) + 1;
  }

  modelCall(o, msg, src, agent, t) {
    const b = this.b;
    const key = `call:${agent}:${msg.id}`;
    const u = msg.usage || {};
    const usage = { input: u.input_tokens || 0, output: u.output_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0 };
    const prev = this.calls.get(key) || { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    b.tokens({ input: usage.input - prev.input, output: usage.output - prev.output, cacheRead: usage.cacheRead - prev.cacheRead, cacheWrite: usage.cacheWrite - prev.cacheWrite });
    this.calls.set(key, usage);
    if (b.get(key)) { b.update(key, { end: t, meta: { tokens: usage, stop: msg.stop_reason || null } }); return; }
    // Transcripts record when a reply was complete, not when the call began: duration needs OTel.
    const ctx = this.pendingCtx.get(agent);
    if (ctx) this.pendingCtx.delete(agent);
    b.step({ key, kind: 'model-call', agent, t, end: t, title: modelLabel(msg.model) || 'Model call', src,
      meta: { model: msg.model || null, requestId: o.requestId || null, tokens: usage, stop: msg.stop_reason || null, timing: 'reply-recorded', context: ctx || undefined } });
  }

  // Plans kept a piece at a time: the desktop app's update_plan (whole list, or advance/done/start)
  // and Claude Code's TaskCreate/TaskUpdate. Each call gets the whole list as it stands after it.
  planStep(name, input, agent) {
    if (!this.plans) this.plans = new Map();
    let list = this.plans.get(agent) || [];
    if (/(^|__)update_plan$/.test(name)) {
      if (Array.isArray(input.items)) list = input.items.map((x) => ({ text: String(x.content || ''), status: x.status || 'pending' }));
      else {
        list = list.map((x) => ({ ...x }));
        const start = (i) => { if (list[i]) list[i].status = 'in_progress'; };
        if (input.advance) {
          const cur = list.findIndex((x) => x.status === 'in_progress');
          if (cur >= 0) list[cur].status = 'completed';
          const next = list.findIndex((x, i) => i > cur && x.status === 'pending');
          if (next >= 0) start(next);
        }
        for (const n of input.done || []) if (list[n - 1]) list[n - 1].status = 'completed';
        if (input.start) { for (const x of list) if (x.status === 'in_progress') x.status = 'pending'; start(input.start - 1); }
      }
    } else if (name === 'TaskCreate' && input.subject) {
      list = [...list, { text: String(input.subject), status: 'pending', id: String(list.length + 1) }];
    } else if (name === 'TaskUpdate' && input.taskId) {
      list = list.map((x) => x.id === String(input.taskId) ? { ...x, status: input.status === 'deleted' ? 'dropped' : (input.status || x.status), text: input.subject || x.text } : x).filter((x) => x.status !== 'dropped');
    } else return null;
    this.plans.set(agent, list);
    return list.map(({ text, status }) => ({ text, status }));
  }

  toolUse(c, src, agent, t) {
    const b = this.b;
    const name = c.name || 'tool';
    const input = c.input || {};
    const d = describe(name, input);
    const fp = input.file_path || input.notebook_path || null;
    const files = fp ? [this.abs(fp)] : d.files.map((f) => this.abs(f));
    const meta = {};
    if (d.kind === 'tool' && d.sub === 'spawn-agent') {
      meta.helperType = input.subagent_type || input.agent_type || 'helper';
      if (input.description) meta.helperDesc = oneLine(input.description, 40);
      meta.handoff = clip(input.prompt || '', 4000);
      if (input.prompt) this.spawnByPrompt.set(String(input.prompt).trim(), null);
    }
    if (name === 'TodoWrite' && Array.isArray(input.todos)) meta.plan = input.todos.map((x) => ({ text: x.content || x.activeForm || '', status: x.status || 'pending' }));
    if (name === 'ExitPlanMode' && input.plan) meta.plan = String(input.plan);
    const plan = this.planStep(name, input, agent);
    if (plan) {
      meta.plan = plan;
      const cur = plan.find((x) => x.status === 'in_progress');
      Object.assign(d, { kind: 'tool', sub: 'plan', title: name === 'TaskCreate' ? 'Add to its plan' : 'Update its plan', detail: cur ? `Now: ${oneLine(cur.text, 80)}` : d.detail });
    }
    if (name === 'WebSearch') meta.research = { query: input.query || null, pages: [] };
    const gb = gbKind(name);
    if (gb === 'note') Object.assign(d, noteFields(input));
    if (gb === 'image') { Object.assign(d, { kind: 'tool', sub: 'image-gen', title: 'Make an image (Glassbox image tool)' }); meta.prompt = input.prompt || null; }
    if (d.d.command) meta.command = d.d.command;
    const s = b.step({
      key: `tool:${c.id}`, kind: d.kind, sub: d.sub, agent, t, status: d.kind === 'ask-you' ? 'waiting' : 'working',
      title: d.title, detail: d.detail, tool: name, input, files, src, meta,
    });
    if (meta.helperType && input.prompt) this.spawnByPrompt.set(String(input.prompt).trim(), s);
    if (d.sub === 'edit') for (const f of files) b.version(f, { key: `edit:${s.id}`, t, status: 'working', step: s.id, agent, op: name === 'Write' ? 'write' : 'edit', ref: { type: name === 'Write' ? 'write' : 'edit', step: s.id } });
    const a = b.agents.get(agent);
    if (a) { a.doing = s.title; b.changed.agents.add(agent); }
  }

  // ---------- harness notices ----------
  system(o, src, agent, t) {
    const b = this.b;
    switch (o.subtype) {
      case 'compact_boundary':
        b.step({ kind: 'compaction', agent, t, title: 'Memory squeezed: older steps were summarised', src, meta: { trigger: o.compactMetadata && o.compactMetadata.trigger, tokensBefore: o.compactMetadata && o.compactMetadata.preTokens } });
        return;
      case 'api_error':
        b.step({ kind: 'note', agent, t, status: 'failed', title: `The model service returned an error${o.retryAttempt ? ` (try ${o.retryAttempt} of ${o.maxRetries || '?'})` : ''}`, detail: oneLine(typeof o.error === 'string' ? o.error : JSON.stringify(o.error || ''), 200), src });
        return;
      case 'stop_hook_summary':
        if (o.preventedContinuation || (o.hookErrors && o.hookErrors.length)) {
          b.step({ kind: 'hook', agent, t, status: o.hookErrors && o.hookErrors.length ? 'failed' : 'done', title: o.preventedContinuation ? 'A hook kept the agent from stopping' : 'A stop hook reported an error', detail: oneLine(o.stopReason || (o.hookErrors || []).join('; '), 200), src });
        }
        return;
      case 'local_command':
        b.step({ kind: 'note', agent, t, title: oneLine(String(o.content || '').replace(/<[^>]+>/g, ' '), 120) || 'Ran a command', src });
        return;
      default:
        if (o.level === 'error') b.step({ kind: 'note', agent, t, status: 'failed', title: oneLine(o.content || o.error || 'Error', 160), src });
        else b.unknown(`claude:system:${o.subtype}`);
    }
  }

  attachment(o, src, agent, t) {
    const b = this.b;
    const a = o.attachment || {};
    switch (a.type) {
      case 'queued_command': {
        const text = String(a.prompt || '').trim();
        if (!text || this.youTexts.has(text)) return;
        this.youTexts.add(text);
        b.step({ key: `you:q:${o.uuid}`, kind: 'you', sub: 'message', agent: MAIN, t, title: oneLine(text, 120), text, src, meta: { whileWorking: true } });
        return;
      }
      case 'edited_text_file':
        // Claude Code noticed a file change it didn't make: the person, another program or
        // another agent changed it. The record doesn't say which.
        b.step({ kind: 'note', sub: 'edit', agent: MAIN, t, title: `${path.basename(a.filename || 'A file')} changed outside Claude`, files: a.filename ? [this.abs(a.filename)] : [], src });
        return;
      case 'hook_additional_context':
        b.step({ kind: 'hook', agent, t, title: `${a.hookName || a.hookEvent || 'A hook'} added a note for the agent`, text: Array.isArray(a.content) ? a.content.join('\n') : a.content, src });
        return;
      case 'hook_non_blocking_error': case 'hook_blocking_error':
        b.step({ kind: 'hook', agent, t, status: 'failed', title: `${a.hookName || a.hookEvent || 'A hook'} failed`, detail: oneLine(a.stderr || a.blockingError || '', 200), src, meta: { toolUseId: a.toolUseID || null } });
        return;
      default:
        return; // context the harness gave the model (skills list, dates, tool lists…), not a step
    }
  }

  // ---------- file history: the file as it was before each turn changed it ----------
  snapshot(o, src) {
    const snap = o.snapshot || {};
    for (const [p, v] of Object.entries(snap.trackedFileBackups || {})) this.backup(p, v, src, o.messageId || snap.messageId);
  }
  delta(o, src) {
    if (o.trackingPath && o.backup) this.backup(o.trackingPath, o.backup, src, o.messageId);
  }
  backup(p, v, src, messageId) {
    if (!v || !v.backupFileName || !this.sessionId) return;
    const t = v.backupTime ? Date.parse(v.backupTime) : null;
    this.b.version(this.backupPath(p), {
      key: `fh:${v.backupFileName}`, t, before: true, op: 'snapshot',
      ref: { type: 'backup', session: this.sessionId, file: v.backupFileName, version: v.version || null, messageId: messageId || null },
    });
  }

  // Backup paths are relative to the folder the session started in, which can differ from
  // where it works later (sessions move into subfolders). A file already being tracked with
  // the same path ending is the same file.
  backupPath(p) {
    const s = String(p);
    if (path.isAbsolute(s) || /^[a-z]:[\\/]/i.test(s)) return s;
    const tail = s.replace(/\//g, '\\').toLowerCase();
    const same = [...this.b.artifacts.values()].filter((a) => String(a.path).replace(/\//g, '\\').toLowerCase().endsWith('\\' + tail));
    if (same.length === 1) return same[0].path;
    return path.join(this.firstCwd || this.b.run.cwd || '', s);
  }

  abs(p) {
    if (!p) return p;
    const s = String(p);
    if (path.isAbsolute(s) || /^[a-z]:[\\/]/i.test(s)) return s;
    return this.b.run.cwd ? path.join(this.b.run.cwd, s) : s;
  }

  // Helper side file: subagents/agent-<id>.meta.json → its type.
  helperMeta(agentKey, meta) {
    if (!meta) return;
    const a = this.b.agent(agentKey, { parent: MAIN, role: meta.agentType || null, depth: meta.spawnDepth || null, workflow: meta.workflow || null });
    if (!a.name) a.name = meta.agentType || null;
    if (meta.workflow) {
      const s = this.b.steps.find((x) => x.meta.workflowRun === meta.workflow);
      if (s) this.linkHelper(s, a);
    }
  }

  linkHelper(step, a) {
    if (a.spawnedBy) return;
    a.spawnedBy = step.id;
    this.b.link(step.id, a.id, 'spawned');
    this.b.changed.agents.add(a.id);
  }

  // Called once everything available has been read.
  finish({ live = false } = {}) {
    const b = this.b;
    for (const a of b.agents.values()) {
      if (a.kind === 'helper' && a.state === 'working' && !live) a.state = 'done';
      if (!a.name) a.name = a.kind === 'lead' ? 'Claude' : 'Helper';
    }
    if (!live) for (const s of b.steps) if (s.status === 'working' && s.kind === 'tool') b.update(s, { status: 'failed', meta: { noResult: true } });
  }
}

module.exports = { ClaudeReader, MAIN };
