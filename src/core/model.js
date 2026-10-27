'use strict';
// One shape for every agent run, whichever tool recorded it (docs/HARNESS_MAP.md §4).
// Adapters (claude.js, codex.js) read their source records and call this builder; the
// builder keeps runs, agents, turns, steps, artifacts with versions, and the "why" links
// between them, and remembers what changed so live views get small updates.
//
// Every step keeps pointers to the raw source records it came from (`src`), so nothing
// a tool writes is ever lost, even fields Glassbox doesn't understand yet.

const { clip, base } = require('../util');

const KINDS = ['think', 'say', 'you', 'ask-you', 'tool', 'model-call', 'compaction', 'hook', 'note'];
const SUBS = ['command', 'edit', 'read', 'search', 'web', 'image-gen', 'image-view', 'mcp', 'spawn-agent', 'message-agent', 'plan', 'other'];
const STATES = ['working', 'waiting', 'done', 'failed', 'blocked'];

const TEXT_MAX = 20000;
const OUT_MAX = 12000;
const IN_MAX = 6000;

// What kind of thing a file is, from its name. Decides how versions get rendered later.
function artifactKind(p) {
  const ext = (String(p).match(/\.([a-z0-9]+)$/i) || [])[1];
  const e = ext ? ext.toLowerCase() : '';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif'].includes(e)) return 'image';
  if (e === 'svg') return 'svg';
  if (['html', 'htm'].includes(e)) return 'page';
  if (['css', 'scss', 'less'].includes(e)) return 'style';
  if (['md', 'markdown', 'txt', 'rst', 'docx', 'doc', 'pdf', 'pptx', 'odt'].includes(e)) return 'doc';
  if (['csv', 'tsv', 'json', 'xlsx', 'xls', 'yaml', 'yml', 'xml', 'parquet'].includes(e)) return 'data';
  if (e) return 'code';
  return 'other';
}

function clipInput(input) {
  if (input == null) return null;
  if (typeof input === 'string') return clip(input, IN_MAX);
  try {
    const s = JSON.stringify(input);
    return s.length <= IN_MAX ? input : { _truncated: clip(s, IN_MAX) };
  } catch { return null; }
}

class RunBuilder {
  constructor({ id, source, app = null }) {
    this.run = {
      id, source, app, title: null, aiTitle: null, firstPrompt: null, cwd: null, branch: null,
      startedAt: null, updatedAt: null, live: false, versions: [], models: [],
      stats: { steps: 0, tools: 0, commands: 0, edits: 0, web: 0, errors: 0, thoughts: 0, modelCalls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: null },
      // Plain-words notes about what this run's records can't show (rule 1 of the brief).
      limits: [],
      unknown: {},
    };
    this.sources = [];
    this.agents = new Map();
    this.agentOrder = [];
    this.turns = [];
    this.steps = [];
    this.byKey = new Map();
    this.artifacts = new Map();
    this.links = [];
    this.linkSet = new Set();
    this.lastThought = new Map(); // agent key -> think step still "open" (no step since)
    this.lastSay = new Map(); // agent key -> what it said since its last step
    this.changed = { run: false, agents: new Set(), turns: new Set(), steps: new Set(), artifacts: new Set(), links: [] };
  }

  // ---- sources ----
  addSource(desc) {
    const i = this.sources.findIndex((s) => s.kind === desc.kind && s.path === desc.path && s.thread === desc.thread);
    if (i >= 0) return i;
    this.sources.push(desc);
    return this.sources.length - 1;
  }

  // ---- run-level facts ----
  set(field, value) {
    if (value == null || this.run[field] === value) return;
    this.run[field] = value;
    this.changed.run = true;
  }
  stamp(t) {
    if (!t || Number.isNaN(t)) return;
    if (!this.run.startedAt || t < this.run.startedAt) { this.run.startedAt = t; this.changed.run = true; }
    if (!this.run.updatedAt || t > this.run.updatedAt) { this.run.updatedAt = t; this.changed.run = true; }
  }
  addVersionSeen(v) { if (v && !this.run.versions.includes(v)) { this.run.versions.push(v); this.changed.run = true; } }
  addModel(m) { if (m && m !== '<synthetic>' && !this.run.models.includes(m)) { this.run.models.push(m); this.changed.run = true; } }
  limit(code, text) {
    if (this.run.limits.some((l) => l.code === code)) return;
    this.run.limits.push({ code, text }); this.changed.run = true;
  }
  unknown(what) { this.run.unknown[what] = (this.run.unknown[what] || 0) + 1; }

  // ---- agents ----
  // The first agent seen is the lead (hexagon mark); helpers get the next marks in order.
  agent(key, props = {}) {
    let a = this.agents.get(key);
    if (!a) {
      const n = this.agentOrder.length;
      a = { id: key, name: null, role: null, nickname: null, kind: n === 0 && !props.parent ? 'lead' : 'helper', parent: null, model: null, effort: null, mark: n, state: 'working', startedAt: null, endedAt: null, spawnedBy: null, path: null, doing: null };
      this.agents.set(key, a);
      this.agentOrder.push(key);
    }
    for (const [k, v] of Object.entries(props)) if (v != null && a[k] !== v) a[k] = v;
    this.changed.agents.add(key);
    return a;
  }

  // ---- turns: one request from the person and everything it caused ----
  turn(key, props = {}) {
    let t = this.turns.find((x) => x.id === key);
    if (!t) { t = { id: key, agent: props.agent || this.agentOrder[0] || 'main', startedAt: null, endedAt: null, status: 'working', prompt: null, durationMs: null }; this.turns.push(t); }
    for (const [k, v] of Object.entries(props)) if (v != null) t[k] = v;
    this.changed.turns.add(key);
    return t;
  }
  currentTurn() { return this.turns.length ? this.turns[this.turns.length - 1].id : null; }

  // ---- steps ----
  step(props) {
    if (props.key && this.byKey.has(props.key)) return this.update(props.key, props);
    const agent = props.agent || this.agentOrder[0] || 'main';
    if (!this.agents.has(agent)) this.agent(agent);
    const s = {
      id: `s${this.steps.length + 1}`, key: props.key || null, kind: props.kind, sub: props.sub || null,
      agent, turn: props.turn !== undefined ? props.turn : this.currentTurn(),
      t: props.t || null, end: props.end || null, status: props.status || 'done',
      title: props.title || '', text: props.text != null ? clip(props.text, TEXT_MAX) : null, detail: props.detail || null,
      tool: props.tool || null, input: props.input !== undefined ? clipInput(props.input) : null,
      output: props.output != null ? clip(props.output, OUT_MAX) : null, files: props.files || [],
      meta: props.meta || {}, src: props.src ? [props.src] : [],
    };
    this.steps.push(s);
    if (s.key) this.byKey.set(s.key, s);
    this.changed.steps.add(s.id);
    this.count(s);
    this.stamp(s.t); this.stamp(s.end);
    const ag = this.agents.get(agent);
    if (ag && s.t && (!ag.startedAt || s.t < ag.startedAt)) ag.startedAt = s.t;

    // "Why" edges: what the agent thought (or, when its thinking wasn't kept, what it said)
    // just before a step leads to that step. `meta.why` points at it.
    if (s.kind === 'think' && !s.meta.hidden) this.lastThought.set(agent, s);
    else if (s.kind === 'say') {
      const th = this.lastThought.get(agent);
      if (th) { this.link(th.id, s.id, 'thought-before'); s.meta.why = th.id; }
      this.lastSay.set(agent, s);
    } else if (s.kind === 'tool' || s.kind === 'ask-you') {
      const th = this.lastThought.get(agent);
      const say = this.lastSay.get(agent);
      if (th) { this.link(th.id, s.id, 'thought-before'); s.meta.why = th.id; }
      else if (say) { this.link(say.id, s.id, 'said-before'); s.meta.why = say.id; }
      this.lastThought.delete(agent); this.lastSay.delete(agent);
    } else if (s.kind === 'you') { this.lastThought.clear(); this.lastSay.clear(); }
    return s;
  }

  get(key) { return this.byKey.get(key) || null; }

  update(keyOrStep, patch) {
    const s = typeof keyOrStep === 'string' ? this.byKey.get(keyOrStep) : keyOrStep;
    if (!s) return null;
    const wasError = s.status === 'failed';
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || k === 'key' || k === 'id') continue;
      if (k === 'meta') { Object.assign(s.meta, v); continue; }
      if (k === 'src') { if (v && !s.src.some((x) => x.s === v.s && x.off === v.off && x.item === v.item)) s.src.push(v); continue; }
      if (k === 'text') { s.text = v != null ? clip(v, TEXT_MAX) : s.text; continue; }
      if (k === 'output') { s.output = v != null ? clip(v, OUT_MAX) : s.output; continue; }
      if (k === 'input') { s.input = clipInput(v); continue; }
      if (k === 'files') { for (const f of v || []) if (!s.files.includes(f)) s.files.push(f); continue; }
      if (v !== null || k === 'end') s[k] = v;
    }
    if (!wasError && s.status === 'failed' && s.kind !== 'hook') this.run.stats.errors += 1;
    this.stamp(s.t); this.stamp(s.end);
    this.changed.steps.add(s.id);
    return s;
  }

  count(s) {
    const st = this.run.stats;
    st.steps += 1;
    if (s.kind === 'tool') {
      st.tools += 1;
      if (s.sub === 'command') st.commands += 1;
      if (s.sub === 'edit') st.edits += 1;
      if (s.sub === 'web') st.web += 1;
    }
    if (s.kind === 'think') st.thoughts += 1;
    if (s.kind === 'model-call') st.modelCalls += 1;
    if (s.status === 'failed' && s.kind !== 'hook') st.errors += 1;
    this.changed.run = true;
  }

  tokens({ input = 0, output = 0, cacheRead = 0, cacheWrite = 0 }) {
    const st = this.run.stats;
    st.inputTokens += input || 0; st.outputTokens += output || 0;
    st.cacheReadTokens += cacheRead || 0; st.cacheWriteTokens += cacheWrite || 0;
    this.changed.run = true;
  }

  // ---- links: why-edges between items ----
  link(from, to, kind) {
    const k = `${from}>${to}>${kind}`;
    if (!from || !to || this.linkSet.has(k)) return;
    this.linkSet.add(k);
    const l = { from, to, kind };
    this.links.push(l);
    this.changed.links.push(l);
  }

  // ---- artifacts: things being made, always kept as versions ----
  artifact(filePath, props = {}) {
    const key = String(filePath).replace(/\\/g, '/').replace(/\/+$/, '');
    const k = process.platform === 'win32' ? key.toLowerCase() : key;
    let a = this.artifacts.get(k);
    if (!a) {
      a = { id: `a${this.artifacts.size + 1}`, path: filePath, name: props.name || base(filePath), kind: props.kind || artifactKind(filePath), versions: [], madeBy: new Set() };
      this.artifacts.set(k, a);
    }
    if (props.kind) a.kind = props.kind;
    this.changed.artifacts.add(k);
    return a;
  }

  // One version of an artifact. `ref` says where its content can be rebuilt from
  // (an edit, a write, a patch, a backup snapshot, a saved image); `op` what happened.
  version(filePath, { t, step = null, agent = null, op, ref, before = false, status = 'done', key = null, kind = null, name = null }) {
    const a = this.artifact(filePath, { ...(kind ? { kind } : {}), ...(name ? { name } : {}) });
    if (key) {
      const existing = a.versions.find((v) => v.key === key);
      if (existing) { Object.assign(existing, { status, t: t || existing.t }); this.renumber(a); this.changed.artifacts.add(this.keyOf(a)); return existing; }
    }
    const v = { n: 0, key, t: t || null, bt: before ? t || null : undefined, step, agent, op, ref, before, status };
    a.versions.push(v);
    this.align(a);
    // Keep versions in time order; "before" snapshots sort ahead of the change made at the same moment.
    a.versions.sort((x, y) => (x.t || 0) - (y.t || 0) || (y.before ? 1 : 0) - (x.before ? 1 : 0));
    this.renumber(a);
    if (agent) a.madeBy.add(agent);
    if (step) this.link(step, a.id, 'made');
    return v;
  }

  // A backup is made the moment a file is first changed in a turn, a little after the agent's
  // message asked for the change. Place each backup just before the change it was made for.
  align(a) {
    const changes = a.versions.filter((x) => !x.before && x.t);
    for (const b of a.versions) {
      if (!b.before || !b.bt) continue;
      const x = changes.find((c) => c.t <= b.bt && c.t >= b.bt - 120000);
      b.t = x ? Math.min(b.bt, x.t - 1) : b.bt;
    }
  }

  // Only changes that happened (or are happening) get a version number. A refused or
  // failed edit keeps the number of the version it left in place.
  renumber(a) {
    let n = 0;
    for (const x of a.versions) x.n = x.before || x.status === 'failed' || x.status === 'blocked' ? n : ++n;
  }
  keyOf(a) { for (const [k, v] of this.artifacts) if (v === a) return k; return null; }

  // When nothing is running any more: agents still marked "working" are done, unless
  // their last step failed or was blocked.
  settle(live) {
    for (const a of this.agents.values()) if (!a.name) { a.name = a.kind === 'lead' ? (this.run.source === 'codex' ? 'Codex' : 'Claude') : (a.path ? base(a.path) : 'Helper'); this.changed.agents.add(a.id); }
    if (live) return;
    for (const t of this.turns) {
      if (t.status !== 'working') continue;
      let end = t.endedAt;
      for (const s of this.steps) if (s.turn === t.id) end = Math.max(end || 0, s.end || s.t || 0);
      t.status = 'done'; t.endedAt = end || null;
      this.changed.turns.add(t.id);
    }
    for (const a of this.agents.values()) {
      if (a.state !== 'working') continue;
      let last = null;
      for (let i = this.steps.length - 1; i >= 0; i--) if (this.steps[i].agent === a.id && this.steps[i].kind !== 'model-call' && this.steps[i].kind !== 'hook') { last = this.steps[i]; break; }
      a.state = last && (last.status === 'failed' || last.status === 'blocked') ? last.status : 'done';
      a.doing = null;
      this.changed.agents.add(a.id);
    }
  }

  // ---- output ----
  agentJson(a) { return { ...a }; }
  artifactJson(a) { return { ...a, madeBy: [...a.madeBy], versions: a.versions.map((v) => ({ ...v })) }; }

  snapshot() {
    return {
      run: { ...this.run, stats: { ...this.run.stats }, agents: this.agentOrder.length },
      sources: this.sources.map((s) => ({ ...s })),
      agents: this.agentOrder.map((k) => this.agentJson(this.agents.get(k))),
      turns: this.turns.map((t) => ({ ...t })),
      steps: this.ordered().map((s) => ({ ...s, meta: { ...s.meta }, src: s.src.map((x) => ({ ...x })) })),
      artifacts: [...this.artifacts.values()].map((a) => this.artifactJson(a)),
      links: this.links.map((l) => ({ ...l })),
    };
  }

  // Steps in time order. Sources are read one file or thread at a time, so helpers' steps
  // arrive after the lead's; steps without a time keep their place after the one before.
  ordered() {
    let last = 0;
    return this.steps.map((s, i) => { if (s.t) last = s.t; return { s, k: s.t || last, i }; })
      .sort((x, y) => x.k - y.k || x.i - y.i).map((x) => x.s);
  }

  // What changed since the last call: small updates for live views.
  takeDelta() {
    const c = this.changed;
    if (!c.run && !c.agents.size && !c.turns.size && !c.steps.size && !c.artifacts.size && !c.links.length) return null;
    const byId = new Map(this.steps.map((s) => [s.id, s]));
    const d = {
      run: c.run ? { ...this.run, stats: { ...this.run.stats } } : null,
      agents: [...c.agents].map((k) => this.agentJson(this.agents.get(k))),
      turns: this.turns.filter((t) => c.turns.has(t.id)),
      steps: [...c.steps].map((id) => byId.get(id)).filter(Boolean),
      artifacts: [...c.artifacts].map((k) => this.artifactJson(this.artifacts.get(k))),
      links: c.links,
    };
    this.changed = { run: false, agents: new Set(), turns: new Set(), steps: new Set(), artifacts: new Set(), links: [] };
    return d;
  }
}

module.exports = { RunBuilder, KINDS, SUBS, STATES, artifactKind };
