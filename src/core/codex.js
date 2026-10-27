'use strict';
// Codex → the shared run model. One handler for Codex "items" in their app-server shape
// (camelCase: the history database, app-server notifications), a converter for the same
// items as rollout files write them (PascalCase / snake_case), and a reader for legacy
// rollouts (response_item + event_msg, no items). See research/FORMAT_REPORT.md §3–4.
const { userTextKind, blocksText, codexOutput, tryJson } = require('../parsers');
const { parseApplyPatch } = require('../tools');
const { oneLine, clip, base } = require('../util');
const { describe, modelLabel } = require('./describe');
const { gbKind, noteFields, imageResult, addImageVersions } = require('./gbtools');

const MAIN = 'main';

// ---------- rollout TurnItem → app-server ThreadItem ----------
const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
function durMs(d) { return d && typeof d === 'object' && d.secs != null ? Math.round(d.secs * 1000 + (d.nanos || 0) / 1e6) : (typeof d === 'number' ? d : null); }

function fromTurnItem(ti) {
  if (!ti || typeof ti !== 'object') return null;
  const it = {};
  for (const [k, v] of Object.entries(ti)) it[camel(k)] = v;
  it.type = String(ti.type || '').replace(/^[A-Z]/, (c) => c.toLowerCase());
  if (it.duration !== undefined && it.durationMs == null) it.durationMs = durMs(it.duration);
  switch (it.type) {
    case 'reasoning': it.summary = it.summaryText || it.summary || []; it.content = it.rawContent || it.content || []; break;
    case 'agentMessage':
      if (it.text == null && Array.isArray(it.content)) it.text = it.content.map((c) => (c && (c.text || '')) || '').join('');
      break;
    case 'commandExecution':
      if (!it.commandActions && Array.isArray(it.parsedCmd)) it.commandActions = it.parsedCmd.map((c) => ({ ...c, command: c.cmd || c.command }));
      if (Array.isArray(it.command)) it.command = it.command.join(' ');
      break;
    case 'fileChange':
      if (it.changes && !Array.isArray(it.changes)) {
        it.changes = Object.entries(it.changes).map(([p, c]) => ({ path: p, kind: { type: c.type, movePath: c.move_path || null }, diff: c.unified_diff != null ? c.unified_diff : c.content != null ? c.content : '' }));
      }
      break;
    case 'extension':
      if (/web\.?search/i.test(ti.kind || '')) it.type = 'webSearch';
      else if (/image/i.test(ti.kind || '')) it.type = 'imageGeneration';
      else if (/sleep/i.test(ti.kind || '')) it.type = 'sleep';
      break;
    default: break;
  }
  return it;
}

// ---------- small helpers ----------
const STATUS = { completed: 'done', failed: 'failed', declined: 'blocked', inProgress: 'working', in_progress: 'working', interrupted: 'blocked', cancelled: 'blocked' };
function status(s, fallback = 'done') { return STATUS[s] || fallback; }

// "…\powershell.exe" -Command 'Get-ChildItem' → Get-ChildItem
function unwrapCommand(cmd) {
  let s = String(cmd || '').trim();
  const m = s.match(/^"?[^"\s]*?(powershell|pwsh|bash|sh|zsh|cmd)(\.exe)?"?\s+(-NoProfile\s+)?(-Command|-c|-lc|\/c)\s+([\s\S]*)$/i);
  if (m) s = m[5].trim().replace(/^'([\s\S]*)'$/, '$1').replace(/^"([\s\S]*)"$/, '$1');
  return s;
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((c) => (c && (c.text != null ? c.text : '')) || '').filter(Boolean).join('\n');
}

function summaryText(arr) {
  if (!Array.isArray(arr)) return '';
  return arr.map((x) => (typeof x === 'string' ? x : x && (x.text || ''))).filter(Boolean).join('\n\n').trim();
}

// Windows long-path prefix Codex sometimes records: \\?\C:\… → C:\…
function plainPath(p) { return p == null ? p : String(p).replace(/^\\\\\?\\/, ''); }

function injected(s) { return /^#\s*AGENTS\.md|<environment_context>|<user_instructions>|<permissions instructions>|<turn_aborted>/i.test(s); }

class CodexReader {
  constructor(b) {
    this.b = b;
    this.threadAgent = new Map(); // thread id -> agent key
    this.helperSeen = new Set();
    this.texts = new Set();
    this.legacy = new Map(); // call id -> {name, step} for legacy rollouts
    b.agent(MAIN, { kind: 'lead', name: 'Codex' });
    b.limit('codex-reasoning', 'Codex keeps its full reasoning encrypted. Only the short summaries it writes are readable.');
  }

  // ---------- threads and agents ----------
  // The root thread is the lead. Helper threads (spawned agents) become helper agents.
  thread(row, { root = false, parentAgent = null } = {}) {
    const key = root ? MAIN : row.id;
    this.threadAgent.set(row.id, key);
    const name = root ? 'Codex' : (row.agent_nickname || (row.agent_path ? base(row.agent_path) : null) || 'Helper');
    this.b.agent(key, {
      kind: root ? 'lead' : 'helper', parent: root ? null : (parentAgent || MAIN), name, nickname: row.agent_nickname || null,
      role: row.agent_role || null, path: row.agent_path || null, model: row.model || null, effort: row.reasoning_effort || null,
      thread: row.id, startedAt: row.created_at_ms || (row.created_at ? row.created_at * 1000 : null),
    });
    if (row.model) this.b.addModel(row.model);
    return key;
  }
  agentFor(threadId) { return (threadId && this.threadAgent.get(threadId)) || MAIN; }

  turnRow(row, agent) {
    this.b.turn(row.turn_id, {
      agent, startedAt: row.started_at ? row.started_at * 1000 : null, endedAt: row.completed_at ? row.completed_at * 1000 : null,
      status: status(row.status, row.status === 'inProgress' ? 'working' : 'done'), durationMs: row.duration_ms || null,
      error: row.error_json ? oneLine((tryJson(row.error_json) || {}).message || row.error_json, 300) : null,
    });
  }

  // ---------- one item (app-server ThreadItem shape) ----------
  // ctx: { agent, turn, t, end, src }
  item(it, ctx) {
    const b = this.b;
    if (!it || !it.type) return;
    const agent = ctx.agent || MAIN;
    const base0 = { key: `item:${agent}:${it.id}`, agent, turn: ctx.turn != null ? ctx.turn : undefined, t: ctx.t || null, end: ctx.end || null, src: ctx.src };
    switch (it.type) {
      case 'userMessage': {
        const text = textOf(it.content).trim();
        const images = Array.isArray(it.content) ? it.content.filter((c) => c && /image/i.test(c.type)).length : 0;
        if (!text && !images) return;
        if (agent !== MAIN) {
          if (!this.helperSeen.has(agent)) { this.helperSeen.add(agent); b.agent(agent, { task: clip(text, 4000) }); return; }
          b.step({ ...base0, kind: 'note', title: 'Message from the lead', text });
          return;
        }
        if (injected(text)) return;
        const k = userTextKind(text);
        if (!k) return;
        if (k.kind === 'system') { b.step({ ...base0, kind: 'note', title: k.text }); return; }
        if (ctx.turn) b.turn(ctx.turn, { agent: MAIN, startedAt: ctx.t, prompt: oneLine(k.text, 200) });
        b.step({ ...base0, kind: 'you', title: oneLine(k.text, 120), text: k.text, meta: images ? { images } : {} });
        if (!b.run.firstPrompt) b.set('firstPrompt', oneLine(k.text, 300));
        return;
      }
      case 'agentMessage': {
        const text = String(it.text || '').trim();
        if (!text) return;
        b.step({ ...base0, kind: 'say', title: oneLine(text, 120), text, meta: { final: it.phase === 'final_answer' } });
        return;
      }
      case 'reasoning': {
        const text = summaryText(it.summary) || summaryText(it.content);
        b.step({ ...base0, kind: 'think', title: text ? oneLine(text, 120) : 'Thought privately', text: text || null, meta: text ? {} : { hidden: true } });
        return;
      }
      case 'commandExecution': return this.command(it, base0);
      case 'fileChange': return this.fileChange(it, base0);
      case 'mcpToolCall': {
        const name = `mcp__${it.server || 'mcp'}__${it.tool || 'tool'}`;
        const d = describe(name, it.arguments);
        const content = it.result && Array.isArray(it.result.content) ? it.result.content : [];
        const images = content.filter((c) => c && c.type === 'image').length;
        const failed = it.status === 'failed' || (it.result && it.result.isError) || !!it.error;
        const gb = gbKind(name);
        if (gb === 'note') { b.step({ ...base0, ...noteFields(it.arguments), tool: name, input: it.arguments || null, status: failed ? 'failed' : 'done' }); return; }
        if (gb === 'image') {
          const res = !failed ? imageResult(blocksText(content)) : null;
          const s = b.step({ ...base0, kind: 'tool', sub: 'image-gen', title: 'Make an image (Glassbox image tool)', tool: name, input: it.arguments || null, files: res ? [res.final] : [],
            output: it.error ? (it.error.message || JSON.stringify(it.error)) : blocksText(content), status: failed ? 'failed' : status(it.status),
            meta: { prompt: (it.arguments && it.arguments.prompt) || null, revisedPrompt: res ? res.revisedPrompt : null, savedPath: res ? res.final : null, previews: res ? res.previews.length : undefined } });
          if (res) addImageVersions(b, s, res, { t: base0.end || base0.t, agent: base0.agent });
          return;
        }
        b.step({ ...base0, kind: 'tool', sub: d.sub, title: d.title, tool: name, input: it.arguments || null,
          output: it.error ? (it.error.message || JSON.stringify(it.error)) : blocksText(content), status: failed ? 'failed' : status(it.status),
          meta: { durationMs: it.durationMs != null ? it.durationMs : null, server: it.server, images: images || undefined } });
        return;
      }
      case 'webSearch': {
        const a = it.action || {};
        let host = a.url || '';
        try { host = new URL(a.url).hostname; } catch { /* keep raw */ }
        const q = it.query || a.query || (Array.isArray(a.queries) ? a.queries[0] : '') || '';
        const title = a.type === 'openPage' ? `Read ${host || 'a web page'}` : a.type === 'findInPage' ? `Look for “${oneLine(a.pattern || '', 50)}” on ${host || 'a page'}` : `Search the web for “${oneLine(q, 70)}”`;
        const pages = (Array.isArray(it.results) ? it.results : []).slice(0, 30).map((r) => ({ title: r.title || null, url: r.url || null, domain: r.domain || null, snippet: r.snippet ? clip(r.snippet, 300) : null }));
        b.step({ ...base0, kind: 'tool', sub: 'web', title, tool: 'web_search', input: a, status: 'done',
          meta: { research: { action: a.type || 'search', query: q || null, queries: a.queries || null, url: a.url || null, pattern: a.pattern || null, pages } } });
        return;
      }
      case 'imageView':
        b.step({ ...base0, kind: 'tool', sub: 'image-view', title: `Look at image ${base(it.path)}`, files: it.path ? [it.path] : [], tool: 'view_image', status: 'done' });
        return;
      case 'imageGeneration': {
        // The image model's own drawing process is not recorded anywhere: only the prompt it
        // was given after revision, and the final image.
        b.limit('image-model', 'Image models only leave the revised prompt and the final picture. How the pixels were painted is not recorded.');
        const s = b.step({ ...base0, kind: 'tool', sub: 'image-gen', title: 'Make an image', tool: 'image_generation', status: status(it.status),
          text: it.revisedPrompt || null, files: it.savedPath ? [it.savedPath] : [],
          meta: { revisedPrompt: it.revisedPrompt || null, savedPath: it.savedPath || null, transparent: it.transparentBackground || null, failure: it.failure || null, resultBytes: it.resultBytes || (typeof it.result === 'string' ? it.result.length : null) } });
        if (it.savedPath || it.resultBytes || it.result) {
          b.version(it.savedPath || `image-${it.id}.png`, { key: `img:${it.id}`, t: ctx.end || ctx.t, step: s.id, agent, op: 'generate', kind: 'image',
            ref: { type: 'image', path: it.savedPath || null, item: it.id, thread: ctx.thread || null } });
        }
        return;
      }
      case 'subAgentActivity': {
        const helper = it.agentThreadId ? this.threadAgent.get(it.agentThreadId) || it.agentThreadId : null;
        const label = it.agentPath ? base(it.agentPath) : 'a helper';
        if (it.kind === 'started') {
          const s = b.step({ ...base0, kind: 'tool', sub: 'spawn-agent', title: `Start helper ${label}`, status: 'done', meta: { helper } });
          if (helper) {
            const a = b.agent(helper, { parent: agent, path: it.agentPath || null });
            if (!a.name) a.name = it.agentPath ? base(it.agentPath) : 'Helper';
            a.spawnedBy = s.id; b.link(s.id, helper, 'spawned');
          }
        } else if (it.kind === 'interacted') {
          const s = b.step({ ...base0, kind: 'tool', sub: 'message-agent', title: `Talk to helper ${label}`, status: 'done', meta: { helper } });
          if (helper) b.link(s.id, helper, 'messaged');
        } else if (helper) {
          b.agent(helper, { state: it.kind === 'completed' ? 'done' : it.kind === 'interrupted' ? 'blocked' : undefined, endedAt: ctx.t || null });
        }
        return;
      }
      case 'collabAgentToolCall': {
        const n = Array.isArray(it.receiverThreadIds) ? it.receiverThreadIds.length : 0;
        const title = it.tool === 'wait' ? 'Wait for helpers' : it.tool === 'spawn_agent' ? 'Start a helper' : it.tool === 'send_input' ? 'Send a helper a message' : it.tool === 'close_agent' ? 'Close a helper' : `Helpers: ${it.tool}`;
        b.step({ ...base0, kind: 'tool', sub: it.tool === 'spawn_agent' ? 'spawn-agent' : 'message-agent', title: n > 1 ? `${title} (${n})` : title, status: status(it.status),
          text: it.prompt || null, meta: { receivers: (it.receiverThreadIds || []).map((x) => this.threadAgent.get(x) || x), states: it.agentsStates || null } });
        return;
      }
      case 'contextCompaction':
        b.step({ ...base0, kind: 'compaction', title: 'Memory squeezed: older steps were summarised' });
        return;
      case 'functionCallOutput':
        b.step({ ...base0, kind: 'tool', sub: 'other', title: oneLine(it.name || 'Tool', 80), tool: it.name || null, output: it.output || null, status: 'done' });
        return;
      case 'sleep':
        b.step({ ...base0, kind: 'tool', sub: 'other', title: `Wait ${Math.round((it.durationMs || 0) / 1000)} s`, status: 'done' });
        return;
      case 'plan':
        b.step({ ...base0, kind: 'tool', sub: 'plan', title: 'Update its plan', text: it.text || null, meta: { plan: it.text || it.steps || null } });
        return;
      case 'hookPrompt':
        b.step({ ...base0, kind: 'hook', title: 'A hook added a note for the agent', text: textOf(it.content) || it.text || null });
        return;
      case 'enteredReviewMode': case 'exitedReviewMode':
        b.step({ ...base0, kind: 'note', title: it.type === 'enteredReviewMode' ? 'Started a code review' : 'Finished the code review', text: it.review || null });
        return;
      case 'dynamicToolCall':
        b.step({ ...base0, kind: 'tool', sub: 'other', title: oneLine(it.tool || it.name || 'Tool', 80), input: it.arguments || null, status: status(it.status) });
        return;
      default:
        b.unknown(`codex:item:${it.type}`);
        b.step({ ...base0, kind: 'note', title: `Codex recorded a step Glassbox doesn't know yet (${it.type})` });
    }
  }

  command(it, base0) {
    const b = this.b;
    const cmd = unwrapCommand(it.command);
    const acts = Array.isArray(it.commandActions) ? it.commandActions : [];
    const reads = acts.filter((a) => a.type === 'read');
    const searches = acts.filter((a) => a.type === 'search' || a.type === 'listFiles');
    let sub = 'command', title = oneLine(cmd.split('\n')[0], 90) || 'Run a command';
    const files = [];
    if (acts.length && reads.length === acts.length) {
      sub = 'read'; for (const r of reads) if (r.path) files.push(r.path);
      title = reads.length === 1 ? `Read ${reads[0].name || base(reads[0].path)}` : `Read ${reads.length} files`;
    } else if (acts.length && searches.length === acts.length) {
      sub = 'search'; title = searches[0].query ? `Search the code for “${oneLine(searches[0].query, 60)}”` : 'List files';
    }
    let st = status(it.status);
    if (st === 'done' && it.exitCode != null && it.exitCode !== 0) st = 'failed';
    b.step({ ...base0, kind: 'tool', sub, title, tool: 'command', input: { command: cmd, cwd: it.cwd || null }, output: it.aggregatedOutput, files, status: st,
      meta: { command: cmd, exitCode: it.exitCode != null ? it.exitCode : null, durationMs: it.durationMs != null ? it.durationMs : null, cwd: it.cwd || null } });
  }

  fileChange(it, base0) {
    const b = this.b;
    const changes = Array.isArray(it.changes) ? it.changes : [];
    const kindOf = (c) => (c.kind && (c.kind.type || c.kind)) || 'update';
    const files = changes.map((c) => c.path).filter(Boolean);
    let title = 'Change files';
    if (changes.length === 1) { const k = kindOf(changes[0]); title = `${k === 'add' ? 'Create' : k === 'delete' ? 'Delete' : 'Edit'} ${base(changes[0].path)}`; }
    else if (changes.length > 1) title = `Edit ${changes.length} files`;
    const st = status(it.status);
    const s = b.step({ ...base0, kind: 'tool', sub: 'edit', title, tool: 'apply_patch', files, status: st,
      meta: { changes: changes.map((c) => ({ path: c.path, kind: kindOf(c), movePath: (c.kind && c.kind.movePath) || null, diff: clip(c.diff || '', 8000) })) } });
    changes.forEach((c, i) => {
      const k = kindOf(c);
      b.version(c.path, { key: `patch:${s.id}:${i}`, t: base0.end || base0.t, step: s.id, agent: base0.agent, status: st, op: k === 'add' ? 'create' : k === 'delete' ? 'delete' : 'edit', ref: { type: 'patch', step: s.id, index: i } });
    });
  }

  // ---------- rollout files ----------
  // state: per-file { mode, thread, agent }
  rolloutLine(o, src, state) {
    const b = this.b;
    if (!o || typeof o !== 'object') return;
    const p = o.payload || {};
    const t = o.timestamp ? Date.parse(o.timestamp) : null;
    // When the history database already gave every item, the rollout only adds per-call tokens.
    if (state.callsOnly && o.type !== 'token_usage_record' && o.type !== 'turn_context') return;
    switch (o.type) {
      case 'session_meta': {
        state.mode = p.history_mode === 'paginated' ? 'paginated' : 'legacy';
        state.thread = p.id || state.thread;
        if (!state.agent) state.agent = this.agentFor(state.thread);
        if (state.agent === MAIN) { if (p.cwd) b.set('cwd', plainPath(p.cwd)); if (p.git && p.git.branch) b.set('branch', p.git.branch); }
        b.addVersionSeen(p.cli_version);
        b.stamp(t || Date.parse(p.timestamp));
        return;
      }
      case 'turn_context':
        if (p.model) { b.addModel(p.model); b.agent(state.agent || MAIN, { model: p.model, effort: p.effort || null }); }
        if (p.cwd && (state.agent || MAIN) === MAIN && !state.callsOnly) b.set('cwd', plainPath(p.cwd));
        return;
      case 'compacted':
        b.step({ kind: 'compaction', agent: state.agent || MAIN, t, title: 'Memory squeezed: older steps were summarised', src });
        return;
      case 'token_usage_record': {
        const u = p.usage || {};
        this.callStep(state, t, src, { input: (u.input_tokens || 0) - (u.cached_input_tokens || 0), output: u.output_tokens || 0, cacheRead: u.cached_input_tokens || 0, reasoning: u.reasoning_output_tokens || 0 }, p.response_id);
        return;
      }
      case 'event_msg': return this.rolloutEvent(p, t, src, state);
      case 'response_item': if (state.mode !== 'paginated') this.legacyItem(p, t, src, state); return;
      case 'world_state': case 'inter_agent_communication_metadata': return;
      default: b.unknown(`codex:rollout:${o.type}`);
    }
  }

  callStep(state, t, src, usage, id) {
    const b = this.b;
    const agent = state.agent || MAIN;
    b.tokens({ input: usage.input, output: usage.output, cacheRead: usage.cacheRead });
    const model = (b.agents.get(agent) || {}).model;
    b.step({ key: id ? `call:${agent}:${id}` : undefined, kind: 'model-call', agent, t, end: t, title: modelLabel(model) || 'Model call', src,
      meta: { model: model || null, tokens: usage, timing: 'reply-recorded' } });
  }

  rolloutEvent(p, t, src, state) {
    const b = this.b;
    const agent = state.agent || MAIN;
    switch (p.type) {
      case 'task_started':
        if (p.turn_id) b.turn(p.turn_id, { agent, startedAt: (p.started_at ? p.started_at * 1000 : t) });
        return;
      case 'task_complete':
        if (p.turn_id) b.turn(p.turn_id, { agent, endedAt: p.completed_at ? p.completed_at * 1000 : t, durationMs: p.duration_ms || null, status: p.error ? 'failed' : 'done' });
        return;
      case 'item_completed': {
        const it = fromTurnItem(p.item);
        this.item(it, { agent, turn: p.turn_id || undefined, t: p.started_at_ms || t, end: p.completed_at_ms || t, src, thread: state.thread });
        return;
      }
      case 'token_count':
        if (state.mode !== 'paginated' && p.info && p.info.last_token_usage) {
          const u = p.info.last_token_usage;
          this.callStep(state, t, src, { input: (u.input_tokens || 0) - (u.cached_input_tokens || 0), output: u.output_tokens || 0, cacheRead: u.cached_input_tokens || 0, reasoning: u.reasoning_output_tokens || 0 });
        }
        return;
      case 'thread_settings_applied': return;
      default: break;
    }
    if (state.mode === 'paginated') return; // everything else is repeated by item_completed
    switch (p.type) {
      case 'user_message': return this.legacyText('you', p.message, t, src, state);
      case 'agent_message': return this.legacyText('say', p.message, t, src, state);
      case 'agent_reasoning': return this.legacyText('think', p.text, t, src, state);
      case 'exec_command_end': {
        const c = this.legacy.get(p.call_id);
        if (!c) return;
        const text = p.aggregated_output || [p.stdout, p.stderr].filter(Boolean).join('\n');
        b.update(c.step, { end: t, output: text || undefined, status: p.exit_code != null && p.exit_code !== 0 ? 'failed' : 'done', meta: { exitCode: p.exit_code != null ? p.exit_code : null, durationMs: durMs(p.duration) }, src });
        return;
      }
      case 'patch_apply_end': {
        const c = this.legacy.get(p.call_id);
        if (c) b.update(c.step, { end: t, status: p.success === false ? 'failed' : 'done', src });
        return;
      }
      case 'image_generation_end': {
        this.item({ type: 'imageGeneration', id: p.call_id || `img${t}`, status: p.failure ? 'failed' : 'completed', revisedPrompt: p.revised_prompt, savedPath: p.saved_path, transparentBackground: p.transparent_background, failure: p.failure || null }, { agent, t, end: t, src, thread: state.thread });
        return;
      }
      case 'context_compacted':
        b.step({ kind: 'compaction', agent, t, title: 'Memory squeezed: older steps were summarised', src });
        return;
      case 'turn_aborted':
        b.step({ kind: 'note', agent, t, status: 'blocked', title: 'The turn was stopped before it finished', src });
        return;
      case 'error': case 'stream_error':
        b.step({ kind: 'note', agent, t, status: 'failed', title: oneLine(p.message || 'Error', 160), src });
        return;
      default: return;
    }
  }

  legacyText(kind, text, t, src, state) {
    const b = this.b;
    const s = String(text || '').trim();
    if (!s) return;
    const k = `${kind}:${s.slice(0, 400)}`;
    if (this.texts.has(k)) return; // legacy rollouts repeat messages as response_item and event_msg
    this.texts.add(k);
    const agent = state.agent || MAIN;
    if (kind === 'you') {
      if (injected(s)) return;
      const u = userTextKind(s);
      if (!u) return;
      if (u.kind === 'system') { b.step({ kind: 'note', agent, t, title: u.text, src }); return; }
      if (agent === MAIN) {
        const turnId = `t${b.turns.length + 1}`;
        b.turn(turnId, { agent, startedAt: t, prompt: oneLine(u.text, 200) });
        b.step({ kind: 'you', agent, t, turn: turnId, title: oneLine(u.text, 120), text: u.text, src });
        if (!b.run.firstPrompt) b.set('firstPrompt', oneLine(u.text, 300));
      }
      return;
    }
    b.step({ kind, agent, t, title: oneLine(s, 120), text: s, src });
  }

  legacyItem(p, t, src, state) {
    const b = this.b;
    const agent = state.agent || MAIN;
    switch (p.type) {
      case 'message': {
        const text = blocksText(p.content);
        if (p.role === 'assistant') this.legacyText('say', text, t, src, state);
        else if (p.role === 'user') this.legacyText('you', text, t, src, state);
        return;
      }
      case 'reasoning': {
        const text = summaryText(p.summary) || summaryText(p.content);
        if (text) this.legacyText('think', text, t, src, state);
        else b.step({ kind: 'think', agent, t, title: 'Thought privately', src, meta: { hidden: true } });
        return;
      }
      case 'function_call': case 'custom_tool_call': case 'local_shell_call': {
        const name = p.type === 'local_shell_call' ? 'local_shell_call' : p.name;
        let input = p.type === 'local_shell_call' ? (p.action || {}) : p.type === 'function_call' ? tryJson(p.arguments) : (name === 'apply_patch' ? { input: p.input } : (tryJson(p.input) || p.input));
        if (input == null) input = p.arguments;
        const d = describe(name, input);
        const id = p.call_id || p.id;
        const meta = {};
        if (d.d.command) meta.command = d.d.command;
        if (d.d.plan) meta.plan = d.d.plan;
        const s = b.step({ key: id ? `legacy:${agent}:${id}` : undefined, kind: d.kind, sub: d.sub, agent, t, status: 'working', title: d.title, detail: d.detail, tool: name, input, files: d.files, src, meta });
        if (id) this.legacy.set(id, { name, step: s });
        if (name === 'apply_patch') {
          const patchFiles = parseApplyPatch(typeof input === 'string' ? input : (input && input.input) || '');
          s.meta.changes = patchFiles.map((f) => ({ path: f.file, kind: f.op, movePath: f.moveTo || null, diff: clip(f.lines.join('\n'), 8000) }));
          patchFiles.forEach((f, i) => b.version(f.file, { key: `patch:${s.id}:${i}`, t, step: s.id, agent, status: 'working', op: f.op === 'add' ? 'create' : f.op === 'delete' ? 'delete' : 'edit', ref: { type: 'apply_patch', step: s.id, index: i } }));
        }
        return;
      }
      case 'function_call_output': case 'custom_tool_call_output': case 'local_shell_call_output': {
        const c = this.legacy.get(p.call_id || p.id);
        if (!c) return;
        const r = codexOutput(p.output);
        b.update(c.step, { end: t, output: r.text, status: r.error ? 'failed' : 'done', meta: r.exit != null ? { exitCode: r.exit } : {}, src });
        if (c.name === 'apply_patch') {
          const a = [...b.artifacts.values()];
          for (const art of a) for (const v of art.versions) if (v.step === c.step.id) v.status = r.error ? 'failed' : 'done';
        }
        return;
      }
      case 'web_search_call': {
        const a = p.action || {};
        this.item({ type: 'webSearch', id: p.id || `ws${t}`, query: a.query || (a.queries || [])[0] || '', action: a, results: null }, { agent, t, end: t, src });
        return;
      }
      case 'image_generation_call':
        this.item({ type: 'imageGeneration', id: p.id || `ig${t}`, status: p.status, revisedPrompt: p.revised_prompt, resultBytes: typeof p.result === 'string' ? p.result.length : null }, { agent, t, end: t, src, thread: state.thread });
        return;
      case 'agent_message':
        b.step({ kind: 'tool', sub: 'message-agent', agent, t, title: `Message ${p.recipient ? 'to ' + p.recipient : 'between agents'}`, text: textOf(p.content) || null, src, meta: { author: p.author || null, recipient: p.recipient || null } });
        return;
      default: return;
    }
  }

  finish({ live = false } = {}) {
    const b = this.b;
    if (!live) {
      for (const s of b.steps) if (s.status === 'working' && s.kind === 'tool') b.update(s, { status: 'failed', meta: { noResult: true } });
      for (const a of b.agents.values()) if (a.kind === 'helper' && a.state === 'working') a.state = 'done';
    }
  }
}

module.exports = { CodexReader, fromTurnItem, unwrapCommand, plainPath, MAIN };
