'use strict';
// Reads Claude Code and Codex session transcripts (JSONL) and turns each line into
// Glassbox events: user / thought / say / tool / system. Tool results update the
// tool event they belong to, so a tool card goes from "running" to "done" in place.
const { describeTool } = require('./tools');
const { clip, base } = require('./util');

function newState(source) {
  return {
    source, seq: 0, tools: new Map(), usageSeen: new Set(), texts: new Set(),
    cwd: null, title: null, branch: null, codexId: null,
    stats: {
      model: null, startedAt: null, endedAt: null, inputTokens: 0, outputTokens: 0, cacheTokens: 0,
      steps: 0, commands: 0, edits: 0, reads: 0, web: 0, delegates: 0, errors: 0, thoughts: 0,
      filesEdited: new Set(), filesRead: new Set(),
    },
  };
}

function statsJson(st) {
  const s = st.stats;
  return { ...s, filesEdited: [...s.filesEdited].slice(-200), filesRead: [...s.filesRead].slice(-200) };
}

function stamp(st, t) {
  if (!t || Number.isNaN(t)) return;
  if (!st.stats.startedAt || t < st.stats.startedAt) st.stats.startedAt = t;
  if (!st.stats.endedAt || t > st.stats.endedAt) st.stats.endedAt = t;
}

function mk(st, kind, t, agent, fields) {
  st.seq += 1;
  return { id: `${st.source[0]}${st.seq}`, seq: st.seq, kind, t: t || null, agent: agent || 'main', ...fields };
}

function clipInput(input) {
  if (input == null) return null;
  if (typeof input === 'string') return clip(input, 6000);
  try {
    const s = JSON.stringify(input);
    if (s.length <= 6000) return input;
    return { _truncated: clip(s, 6000) };
  } catch { return null; }
}

function addTool(st, out, t, agent, toolId, name, input) {
  const d = describeTool(name, input);
  const ev = mk(st, 'tool', t, agent, {
    toolId, name, cat: d.cat, title: d.title, sub: d.sub || '', files: d.files || [],
    command: d.command, patch: d.patch, patchFiles: d.patchFiles, plan: d.plan, delegate: d.delegate,
    input: clipInput(input), status: 'running', output: '', endT: null,
  });
  const s = st.stats;
  s.steps += 1;
  if (d.cat === 'run') s.commands += 1;
  if (d.cat === 'edit') { s.edits += 1; for (const f of ev.files) s.filesEdited.add(f); }
  if (d.cat === 'read') { s.reads += 1; for (const f of ev.files) s.filesRead.add(f); }
  if (d.cat === 'web') s.web += 1;
  if (d.cat === 'delegate') s.delegates += 1;
  if (toolId) st.tools.set(toolId, ev);
  out.add.push(ev);
  return ev;
}

function finishTool(st, out, toolId, t, { text, error, extra }) {
  const ev = st.tools.get(toolId);
  if (!ev) return null;
  ev.status = error ? 'error' : 'ok';
  if (error) st.stats.errors += 1;
  if (text != null) ev.output = clip(text, 12000);
  ev.endT = t || ev.endT;
  if (extra) Object.assign(ev, extra);
  if (!out.upd.includes(ev)) out.upd.push(ev);
  return ev;
}

function blocksText(content) {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return typeof content === 'object' ? (content.text || JSON.stringify(content)) : String(content);
  return content.map((b) => {
    if (!b) return '';
    if (typeof b === 'string') return b;
    if (b.type === 'text' || b.type === 'output_text' || b.type === 'input_text') return b.text || '';
    if (b.type === 'image' || b.type === 'input_image') return '[image]';
    if (b.type === 'tool_reference') return `[tool: ${b.tool_name || ''}]`;
    return b.text || '';
  }).filter(Boolean).join('\n');
}

function stripInjected(text) {
  let s = text.trim();
  for (let i = 0; i < 12; i++) {
    const m = s.match(/^<([a-z][a-z0-9_.:-]*)(\s[^>]*)?>[\s\S]*?<\/\1>\s*/);
    if (m) { s = s.slice(m[0].length).trim(); continue; }
    const open = s.match(/^<([a-z][a-z0-9_.:-]*_[a-z0-9_.:-]*)(\s[^>]*)?>[^\n]*(\n|$)/);
    if (open) { s = s.slice(open[0].length).trim(); continue; }
    break;
  }
  if (s !== text.trim() && /^[\[{]/.test(s)) { try { JSON.parse(s); return ''; } catch { /* keep it */ } }
  return s;
}

function userTextKind(text) {
  const s = text.trim();
  if (!s) return null;
  if (/^\[Request interrupted by user/.test(s)) return { kind: 'system', text: 'You interrupted the agent.' };
  const cmd = s.match(/<command-name>\s*([^<]+)<\/command-name>/);
  if (cmd) {
    const args = (s.match(/<command-args>([^<]*)<\/command-args>/) || [])[1] || '';
    return { kind: 'system', text: `Ran ${cmd[1].trim()}${args.trim() ? ' ' + args.trim() : ''}` };
  }
  if (/^<(local-command-stdout|local-command-stderr|system-reminder|bash-input|bash-stdout|bash-stderr|user-memory-input|environment_context|user_instructions|turn_aborted)/.test(s)) return null;
  if (/^Caveat: The messages below were generated/.test(s)) return null;
  // Context a tool injected ahead of the person's words (<external_codex_apps_open_page>…, <ide_selection>…): drop it.
  const rest = stripInjected(s);
  if (rest !== s) return rest ? { kind: 'user', text: rest } : null;
  if (/^This session is being continued from a previous conversation/.test(s)) return { kind: 'system', text: 'Continued from an earlier conversation (summary loaded).' };
  return { kind: 'user', text: s };
}

// ---------- Claude Code ----------
function claudeLine(st, o, fileAgent) {
  const out = { add: [], upd: [] };
  if (!o || typeof o !== 'object') return out;
  const t = o.timestamp ? Date.parse(o.timestamp) : null;
  const agent = fileAgent || (o.isSidechain ? 'sidechain' : 'main');
  if (o.cwd && agent === 'main') st.cwd = o.cwd;
  if (o.gitBranch && agent === 'main') st.branch = o.gitBranch;

  if (o.type === 'summary' && o.summary) { st.title = st.title || String(o.summary); return out; }
  if ((o.type === 'custom-title' || o.type === 'ai-title') && (o.customTitle || o.aiTitle || o.title)) {
    st.title = String(o.customTitle || o.aiTitle || o.title); return out;
  }
  if (o.type === 'system') {
    stamp(st, t);
    if (o.subtype === 'compact_boundary') out.add.push(mk(st, 'system', t, agent, { text: 'Memory compacted: older steps were summarised to make room.' }));
    else if (o.level === 'error' || o.subtype === 'api_error') out.add.push(mk(st, 'system', t, agent, { text: clip(o.content || o.error || 'API error', 400), level: 'error' }));
    return out;
  }
  if (o.type !== 'assistant' && o.type !== 'user') return out;
  if (o.isMeta) return out;
  const msg = o.message || {};
  stamp(st, t);

  if (o.type === 'assistant') {
    if (msg.model && msg.model !== '<synthetic>' && agent === 'main') st.stats.model = msg.model;
    const u = msg.usage;
    if (u && msg.id && !st.usageSeen.has(msg.id)) {
      st.usageSeen.add(msg.id);
      st.stats.inputTokens += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0);
      st.stats.cacheTokens += u.cache_read_input_tokens || 0;
      st.stats.outputTokens += u.output_tokens || 0;
    }
    const content = Array.isArray(msg.content) ? msg.content : (typeof msg.content === 'string' ? [{ type: 'text', text: msg.content }] : []);
    for (const b of content) {
      if (!b) continue;
      if (b.type === 'thinking' && b.thinking && b.thinking.trim()) {
        st.stats.thoughts += 1;
        out.add.push(mk(st, 'thought', t, agent, { text: clip(b.thinking.trim(), 20000) }));
      } else if (b.type === 'text' && b.text && b.text.trim() && b.text.trim() !== '(no content)') {
        out.add.push(mk(st, 'say', t, agent, { text: clip(b.text.trim(), 30000) }));
      } else if (b.type === 'tool_use') {
        addTool(st, out, t, agent, b.id, b.name, b.input);
      }
    }
    return out;
  }

  // user line: a prompt, or tool results coming back
  if (typeof msg.content === 'string') {
    const k = userTextKind(msg.content);
    if (k) out.add.push(mk(st, k.kind, t, agent, { text: clip(k.text, 20000) }));
    return out;
  }
  const tur = o.toolUseResult && typeof o.toolUseResult === 'object' ? o.toolUseResult : null;
  for (const b of Array.isArray(msg.content) ? msg.content : []) {
    if (!b) continue;
    if (b.type === 'tool_result') {
      let text = blocksText(b.content);
      const extra = {};
      if (tur) {
        if (tur.stdout != null || tur.stderr != null) text = [tur.stdout, tur.stderr].filter((x) => x && String(x).trim()).join('\n');
        if (tur.interrupted) extra.interrupted = true;
        if (Array.isArray(tur.structuredPatch) && tur.structuredPatch.length) {
          extra.patch = tur.structuredPatch.flatMap((h) => [`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`, ...(h.lines || [])]).slice(0, 500);
        }
        if (tur.agentId) extra.childAgent = `agent-${tur.agentId}`;
        if (tur.totalDurationMs || tur.totalTokens || tur.totalToolUseCount) {
          extra.delegateResult = { durationMs: tur.totalDurationMs || null, tokens: tur.totalTokens || null, toolUses: tur.totalToolUseCount || null, status: tur.status || null };
        }
        if (tur.file && tur.file.numLines) extra.readLines = tur.file.numLines;
      }
      if (agent !== 'main' && !st.tools.has(b.tool_use_id)) continue;
      finishTool(st, out, b.tool_use_id, t, { text, error: !!b.is_error || !!extra.interrupted, extra });
    } else if (b.type === 'text' && b.text) {
      const k = userTextKind(b.text);
      if (k) out.add.push(mk(st, k.kind, t, agent, { text: clip(k.text, 20000) }));
    }
  }
  return out;
}

// ---------- Codex ----------
function tryJson(s) {
  if (typeof s !== 'string') return s;
  try { return JSON.parse(s); } catch { return null; }
}

function codexOutput(raw) {
  let text = '', exit = null, failed = false;
  if (raw && typeof raw === 'object') {
    text = raw.output != null ? String(raw.output) : blocksText(raw.content);
    if (raw.success === false) failed = true;
    if (raw.metadata && raw.metadata.exit_code != null) exit = raw.metadata.exit_code;
  } else {
    const j = tryJson(raw);
    if (j && typeof j === 'object' && (j.output != null || j.metadata)) {
      text = String(j.output == null ? '' : j.output);
      if (j.metadata && j.metadata.exit_code != null) exit = j.metadata.exit_code;
    } else text = raw == null ? '' : String(raw);
  }
  const m = text.match(/(?:Process exited with code|Exit code:?)\s*(-?\d+)/i);
  if (exit == null && m) exit = Number(m[1]);
  return { text, error: failed || (exit != null && exit !== 0), exit };
}

function addText(st, out, kind, t, text) {
  const s = String(text || '').trim();
  if (!s) return;
  const key = kind + ':' + s.slice(0, 400);
  if (st.texts.has(key)) return;
  st.texts.add(key);
  if (kind === 'user') {
    const k = userTextKind(s);
    if (!k) return;
    if (/^#\s*AGENTS\.md|<environment_context>|<user_instructions>|<permissions instructions>/i.test(s)) return;
    out.add.push(mk(st, k.kind, t, 'main', { text: clip(k.text, 20000) }));
    return;
  }
  if (kind === 'thought') st.stats.thoughts += 1;
  out.add.push(mk(st, kind, t, 'main', { text: clip(s, 30000) }));
}

function codexLine(st, o) {
  const out = { add: [], upd: [] };
  if (!o || typeof o !== 'object') return out;
  const t = o.timestamp ? Date.parse(o.timestamp) : null;
  const p = o.payload || {};
  if (o.type === 'session_meta') {
    if (p.cwd) st.cwd = p.cwd;
    if (p.id) st.codexId = p.id;
    if (p.git && p.git.branch) st.branch = p.git.branch;
    stamp(st, t || Date.parse(p.timestamp));
    return out;
  }
  if (o.type === 'turn_context') { if (p.model) st.stats.model = p.model; if (p.cwd) st.cwd = p.cwd; return out; }
  if (o.type === 'compacted') { out.add.push(mk(st, 'system', t, 'main', { text: 'Memory compacted: older steps were summarised to make room.' })); return out; }
  stamp(st, t);
  if (o.type === 'response_item') {
    switch (p.type) {
      case 'message': {
        const text = blocksText(p.content);
        if (p.role === 'assistant') addText(st, out, 'say', t, text);
        else if (p.role === 'user') addText(st, out, 'user', t, text);
        break;
      }
      case 'reasoning': {
        let text = Array.isArray(p.summary) ? p.summary.map((x) => x && (x.text || '')).filter(Boolean).join('\n\n') : '';
        if (!text && Array.isArray(p.content)) text = p.content.map((x) => x && (x.text || '')).filter(Boolean).join('\n\n');
        addText(st, out, 'thought', t, text);
        break;
      }
      case 'function_call': {
        const args = tryJson(p.arguments);
        addTool(st, out, t, 'main', p.call_id || p.id, p.name, args == null ? p.arguments : args);
        break;
      }
      case 'custom_tool_call':
        addTool(st, out, t, 'main', p.call_id || p.id, p.name, p.name === 'apply_patch' ? { input: p.input } : (tryJson(p.input) || p.input));
        break;
      case 'local_shell_call':
        addTool(st, out, t, 'main', p.call_id || p.id, 'local_shell_call', p.action || {});
        break;
      case 'web_search_call': {
        const ev = addTool(st, out, t, 'main', p.id || null, 'web_search_call', p.action || {});
        ev.status = p.status === 'failed' ? 'error' : 'ok'; ev.endT = t;
        break;
      }
      case 'function_call_output': case 'custom_tool_call_output': case 'local_shell_call_output': {
        const r = codexOutput(p.output);
        finishTool(st, out, p.call_id || p.id, t, { text: r.text, error: r.error, extra: r.exit != null ? { exitCode: r.exit } : null });
        break;
      }
      default: break;
    }
    return out;
  }
  if (o.type === 'event_msg') {
    switch (p.type) {
      case 'user_message': addText(st, out, 'user', t, p.message); break;
      case 'agent_message': addText(st, out, 'say', t, p.message); break;
      case 'agent_reasoning': addText(st, out, 'thought', t, p.text); break;
      case 'token_count': {
        const u = p.info && (p.info.total_token_usage || p.info.last_token_usage);
        if (u && p.info.total_token_usage) {
          st.stats.inputTokens = Math.max(st.stats.inputTokens, (u.input_tokens || 0) - (u.cached_input_tokens || 0));
          st.stats.cacheTokens = Math.max(st.stats.cacheTokens, u.cached_input_tokens || 0);
          st.stats.outputTokens = Math.max(st.stats.outputTokens, u.output_tokens || 0);
        }
        break;
      }
      case 'exec_command_end': {
        if (p.call_id && st.tools.has(p.call_id)) {
          const ev = st.tools.get(p.call_id);
          const text = p.aggregated_output || [p.stdout, p.stderr].filter(Boolean).join('\n');
          if (!ev.output && text) ev.output = clip(text, 12000);
          if (p.exit_code != null) { ev.exitCode = p.exit_code; if (p.exit_code !== 0 && ev.status !== 'error') { ev.status = 'error'; st.stats.errors += 1; } else if (ev.status === 'running') ev.status = 'ok'; }
          ev.endT = ev.endT || t;
          out.upd.push(ev);
        }
        break;
      }
      case 'turn_aborted': out.add.push(mk(st, 'system', t, 'main', { text: 'The turn was stopped before it finished.' })); break;
      case 'error': case 'stream_error': out.add.push(mk(st, 'system', t, 'main', { text: clip(p.message || 'Error', 400), level: 'error' })); break;
      default: break;
    }
  }
  return out;
}

// Pull lightweight list metadata (folder, first prompt, model) out of the top of a file.
function headMeta(source, text) {
  const meta = { cwd: null, firstPrompt: null, title: null, model: null, startedAt: null, codexId: null };
  const lines = text.split('\n');
  const st = newState(source);
  for (const line of lines) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const r = source === 'claude' ? claudeLine(st, o, null) : codexLine(st, o);
    if (!meta.firstPrompt) {
      const u = r.add.find((e) => e.kind === 'user' && e.agent === 'main');
      if (u) meta.firstPrompt = u.text;
    }
    if (meta.firstPrompt && st.cwd && (source === 'claude' || st.codexId)) break;
  }
  meta.cwd = st.cwd; meta.title = st.title; meta.model = st.stats.model; meta.startedAt = st.stats.startedAt; meta.codexId = st.codexId;
  return meta;
}

function agentFromFile(file) {
  const b = base(file).replace(/\.jsonl$/, '');
  return /^agent-/.test(b) ? b : null;
}

module.exports = { newState, statsJson, claudeLine, codexLine, headMeta, agentFromFile, stripInjected, userTextKind, blocksText, codexOutput, tryJson };
