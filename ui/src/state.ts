// Everything the window knows, as signals: the run list, the open run (kept up to date
// by live deltas), what's selected, where the playhead is, and appearance preferences.
import { signal, computed, batch } from '@preact/signals';
import type { Agent, Artifact, Delta, Prefs, RunSummary, Snapshot, Step, Turn, Run, Link } from './types';
import { get, post } from './api';
import { TimeMap } from './timemap';

// ---------- routing: #/ and #/run/<id> ----------
export type Route = { page: 'home' } | { page: 'run'; id: string };
function parseHash(): Route {
  const m = location.hash.match(/^#\/run\/([^/?]+)/);
  return m ? { page: 'run', id: decodeURIComponent(m[1]) } : { page: 'home' };
}
export const route = signal<Route>(parseHash());
window.addEventListener('hashchange', () => { route.value = parseHash(); });
export function go(r: Route) { location.hash = r.page === 'run' ? `#/run/${encodeURIComponent(r.id)}` : '#/'; }

// ---------- run list ----------
export const runs = signal<RunSummary[]>([]);
export const connected = signal(true);
export const loadError = signal<string | null>(null);
export const runsLoading = signal(true);
export async function loadRuns() {
  runsLoading.value = true;
  try { runs.value = (await get<{ runs: RunSummary[] }>('/api/runs')).runs; loadError.value = null; } catch (e) { loadError.value = (e as Error).message; } finally { runsLoading.value = false; }
}

// ---------- the open run ----------
// Kept as plain arrays and maps that live updates change in place; `rev` tells views to redraw.
export class RunData {
  private fixedRange: [number, number] | null = null;
  private summaryCache: { artifacts: Artifact[]; tools: Step[]; failures: Step[]; recent: Step[]; prompt: Step | null; lastSay: Step | null } | null = null;
  run: Run;
  steps: Step[] = [];
  byId = new Map<string, Step>();
  agents = new Map<string, Agent>();
  agentOrder: string[] = [];
  turns: Turn[] = [];
  artifacts = new Map<string, Artifact>();
  links: Link[] = [];
  constructor(s: Snapshot) {
    this.run = s.run;
    for (const a of s.agents) this.putAgent(a);
    this.turns = s.turns;
    this.steps = s.steps;
    for (const st of s.steps) this.byId.set(st.id, st);
    for (const a of s.artifacts) this.artifacts.set(a.id, a);
    this.links = s.links;
  }
  putAgent(a: Agent) { if (!this.agents.has(a.id)) this.agentOrder.push(a.id); this.agents.set(a.id, a); }
  apply(d: Delta) {
    this.fixedRange = null;
    this.summaryCache = null;
    if (d.run) this.run = d.run;
    for (const a of d.agents) this.putAgent(a);
    for (const t of d.turns) { const i = this.turns.findIndex((x) => x.id === t.id); if (i >= 0) this.turns[i] = t; else this.turns.push(t); }
    for (const a of d.artifacts) this.artifacts.set(a.id, a);
    this.links.push(...d.links);
    for (const s of d.steps) {
      const old = this.byId.get(s.id);
      this.byId.set(s.id, s);
      if (old) { const i = this.steps.indexOf(old); if (i >= 0) { this.steps[i] = s; if ((old.t || 0) === (s.t || 0)) continue; this.steps.splice(i, 1); } }
      // Insert in time order; live steps almost always go at the end.
      let i = this.steps.length;
      while (i > 0 && (this.steps[i - 1].t || 0) > (s.t || 0)) i--;
      this.steps.splice(i, 0, s);
    }
  }
  get overview() {
    if (this.summaryCache) return this.summaryCache;
    const tools: Step[] = [], failures: Step[] = [];
    let prompt: Step | null = null, lastSay: Step | null = null;
    for (const s of this.steps) {
      if (s.kind === 'you' && s.agent === this.agentOrder[0] && !s.meta.whileWorking) { prompt = s; lastSay = null; }
      if (s.kind === 'say' && s.agent === this.agentOrder[0]) lastSay = s;
      if (s.kind === 'tool') { tools.push(s); if (s.status === 'failed') failures.push(s); }
    }
    const artifacts = [...this.artifacts.values()].filter((a) => a.versions.some((v) => !v.before)).map((a) => ({ a, t: a.versions.reduce((n, v) => Math.max(n, v.t || 0), 0) })).sort((a, b) => b.t - a.t).map((x) => x.a);
    return this.summaryCache = { artifacts, tools, failures, recent: tools.slice(-5).reverse(), prompt, lastSay };
  }
  // The run's time with idle stretches squeezed out (see timemap.ts), rebuilt when it changes.
  private tm: TimeMap | null = null;
  private tmKey = '';
  get timemap(): TimeMap {
    const [lo, hi] = this.range;
    const key = `${this.steps.length}:${lo}:${Math.round(hi / 1000)}`;
    if (!this.tm || key !== this.tmKey) {
      const iv: [number, number][] = [];
      for (const s of this.steps) if (s.t) iv.push([s.t, s.end && s.end > s.t ? s.end : s.t]);
      this.tm = new TimeMap(iv, lo, hi);
      this.tmKey = key;
    }
    return this.tm;
  }

  // When the run started and when its last thing happened (or now, while it's live).
  get range(): [number, number] {
    if (!this.fixedRange) {
      let lo = Infinity, hi = 0;
      for (const s of this.steps) if (s.t) { lo = Math.min(lo, s.t); hi = Math.max(hi, s.end || s.t); }
      if (!isFinite(lo)) lo = this.run.startedAt || Date.now();
      this.fixedRange = [lo, hi];
    }
    let [lo, hi] = this.fixedRange;
    if (this.run.live) hi = Math.max(hi, Date.now());
    if (hi <= lo) hi = lo + 1000;
    return [lo, hi];
  }
}

export const current = signal<RunData | null>(null);
export const rev = signal(0); // bumps whenever the open run changes
export const runError = signal<string | null>(null);
export const selected = signal<string | null>(null); // step id
export const playhead = signal<number | null>(null); // a picked moment; null = following live / the end
export const playing = signal(false);
export const speed = signal(8);
export const following = signal(true);
export const artifactOpen = signal<string | null>(null); // artifact id shown in the monitor

let openRequest = 0;
export async function openRun(id: string) {
  const request = ++openRequest;
  batch(() => { current.value = null; runError.value = null; selected.value = null; playhead.value = null; playing.value = false; following.value = true; artifactOpen.value = null; inspectorOpen.value = false; timelineFolded.value = true; });
  full.clear();
  try {
    const snap = await get<Snapshot>(`/api/run?id=${encodeURIComponent(id)}`);
    if (request === openRequest && route.value.page === 'run' && route.value.id === id) { current.value = new RunData(snap); rev.value++; }
  } catch (e) { if (request === openRequest && route.value.page === 'run' && route.value.id === id) runError.value = (e as Error).message; }
}

export function applyDelta(id: string, d: Delta) {
  const c = current.value;
  if (!c || c.run.id !== id) return;
  c.apply(d);
  rev.value++;
}

// Full detail of steps that came trimmed, fetched when a step is shown in full.
const full = new Map<string, Step>();
const fullRev = signal(0);
export function fullStep(s: Step | null | undefined): Step | null {
  fullRev.value;
  if (!s) return null;
  if (!s.trimmed) return s;
  const c = current.value;
  const k = `${c ? c.run.id : ''}/${s.id}`;
  const f = full.get(k);
  if (f && f.status === s.status && f.end === s.end) return f;
  if (!full.has(k + '?') && c) {
    full.set(k + '?', s);
    get<Step>(`/api/run/step?id=${encodeURIComponent(c.run.id)}&step=${encodeURIComponent(s.id)}`)
      .then((x) => { full.set(k, x); if (full.size > 256) { const oldest = [...full.keys()].find((key) => !key.endsWith('?') && key !== k); if (oldest) full.delete(oldest); } fullRev.value++; })
      .catch(() => { /* keep showing the trimmed step */ })
      .finally(() => full.delete(k + '?'));
  }
  return s;
}

export const selectedStep = computed(() => { rev.value; const c = current.value; return c && selected.value ? fullStep(c.byId.get(selected.value)) : null; });

// Pick a step: the playhead moves to it and every view shows it.
export function pick(stepId: string | null, showDetails = true) {
  const c = current.value;
  batch(() => {
    selected.value = stepId;
    if (stepId && showDetails) inspectorOpen.value = true;
    const s = stepId && c ? c.byId.get(stepId) : null;
    if (s && s.t) { playhead.value = s.t; following.value = false; }
  });
}
export function backToLive() { batch(() => { selected.value = null; playhead.value = null; following.value = true; playing.value = false; }); }

// ---------- appearance ----------
export const DEFAULT_PREFS: Prefs = { theme: 'system', accent: 'blue', textSize: 'm', density: 'comfortable', motion: 'full' };
export const prefs = signal<Prefs>(DEFAULT_PREFS);
export const prefError = signal<string | null>(null);
export const settings = signal<{ previewKey: string; liveControl?: boolean; answerPromptsHere?: boolean; [k: string]: unknown } | null>(null);
export async function loadPrefs() {
  try { const s = await get<{ ui: Partial<Prefs>; previewKey: string }>('/api/settings'); settings.value = s; prefs.value = { ...DEFAULT_PREFS, ...(s.ui || {}) }; } catch { /* keep defaults */ }
}

// Address of one version's preview (pictures, pages). Versions are numbered by their place
// in the artifact's version list, which the server builds in the same order.
export function previewUrl(runId: string, a: { id: string; path: string; name: string; kind: string }, index: number) {
  const key = settings.value && settings.value.previewKey;
  if (!key) return null;
  const name = a.kind === 'page-shot' ? a.name : (a.path.split(/[\\/]/).pop() || a.name);
  return `/p/${key}/${encodeURIComponent(runId)}/${a.id}/${index}/${encodeURIComponent(name)}`;
}
export function setPref<K extends keyof Prefs>(k: K, v: Prefs[K]) {
  const old = prefs.value[k];
  prefError.value = null;
  prefs.value = { ...prefs.value, [k]: v };
  return post('/api/settings', { ui: { [k]: v } }).catch((e) => { if (prefs.value[k] === v) prefs.value = { ...prefs.value, [k]: old }; prefError.value = (e as Error).message; });
}

// Panels the person opened or closed by hand. null = let the layout decide.
export const binOpen = signal<boolean | null>(null);
export const inspectorOpen = signal<boolean | null>(null);
export const timelineFolded = signal<boolean | null>(null);
export const readingBack = signal(false);
export const settingsOpen = signal(false);
export const settingsSection = signal<'appearance' | 'connections' | 'controls'>('appearance');
