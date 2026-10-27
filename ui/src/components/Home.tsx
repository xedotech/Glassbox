// Home: live runs first, then recent runs by day. Search, and filters by source and project.
import { useMemo, useState, useEffect } from 'preact/hooks';
import { runs, go, loadError, settingsOpen } from '../state';
import { Icon, Logo, SourceIcon } from '../icons';
import { newAgentOpen } from './NewAgent';
import { SOURCE_LABEL, ago, dayLabel, hm, modelLabel, oneLine, plural } from '../format';
import type { RunSummary, Source } from '../types';

const SOURCES: (Source | 'all')[] = ['all', 'claude-code', 'claude-app', 'codex'];
const PAGE = 200;

// The search box keeps what you typed if the window reloads.
const saved = (k: string, d: string) => { try { return sessionStorage.getItem(k) ?? d; } catch { return d; } };
const save = (k: string, v: string) => { try { sessionStorage.setItem(k, v); } catch { /* private mode */ } };

function titleOf(r: RunSummary) { return r.title || oneLine(r.firstPrompt, 120) || 'Untitled run'; }

function LiveCard({ r }: { r: RunSummary }) {
  const waiting = r.liveState === 'idle';
  return (
    <button class="live-card" onClick={() => go({ page: 'run', id: r.id })}>
      <span class="live-card-top">
        <SourceIcon source={r.source} />
        <span class="live-card-src">{SOURCE_LABEL[r.source]}{r.project ? ` · ${r.project}` : ''}</span>
        <span class={`pill ${waiting ? 'pill-wait' : 'pill-live'}`}>{waiting ? 'Waiting for you' : 'Working'}</span>
      </span>
      <b class="live-card-title">{titleOf(r)}</b>
      <span class="muted small">{[r.helpers ? plural(r.helpers, 'helper') : null, modelLabel(r.model), `started ${ago(r.startedAt)}`].filter(Boolean).join(' · ')}</span>
    </button>
  );
}

function Row({ r }: { r: RunSummary }) {
  return (
    <button class="run-row" onClick={() => go({ page: 'run', id: r.id })}>
      <SourceIcon source={r.source} />
      <span class="run-row-main">
        <span class="run-row-title">{titleOf(r)}</span>
        <span class="run-row-sub">{[SOURCE_LABEL[r.source], r.project, r.helpers ? plural(r.helpers, 'helper') : null, modelLabel(r.model)].filter(Boolean).join(' · ')}</span>
      </span>
      <span class="run-row-time mono">{hm(r.updatedAt)}</span>
    </button>
  );
}

export function Home() {
  const [q, setQ] = useState(() => saved('gb.q', ''));
  const [source, setSource] = useState<Source | 'all'>(() => saved('gb.src', 'all') as Source | 'all');
  const [project, setProject] = useState(() => saved('gb.proj', ''));
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => { document.title = 'Glassbox'; }, []);

  const all = runs.value;
  const projects = useMemo(() => [...new Set(all.map((r) => r.project).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b)), [all]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter((r) => (source === 'all' || r.source === source || (source === 'claude-app' && r.source === 'cowork'))
      && (!project || r.project === project)
      && (!needle || `${r.title || ''} ${r.firstPrompt || ''} ${r.cwd || ''}`.toLowerCase().includes(needle)));
  }, [all, q, source, project]);
  const live = shown.filter((r) => r.live);
  const recent = shown.filter((r) => !r.live);
  const days: [string, RunSummary[]][] = [];
  for (const r of recent.slice(0, limit)) {
    const d = dayLabel(r.updatedAt);
    if (!days.length || days[days.length - 1][0] !== d) days.push([d, []]);
    days[days.length - 1][1].push(r);
  }
  const counts = (s: Source | 'all') => s === 'all' ? all.length : all.filter((r) => r.source === s || (s === 'claude-app' && r.source === 'cowork')).length;

  return (
    <div class="home">
      <header class="home-bar">
        <span class="brand"><Logo /><b>GLASSBOX</b></span>
        <label class="search">
          <Icon name="lens" />
          <input data-search value={q} placeholder="Search runs" aria-label="Search runs" onInput={(e) => { const v = (e.target as HTMLInputElement).value; setQ(v); save('gb.q', v); setLimit(PAGE); }} />
          <kbd>/</kbd>
        </label>
        <span class="grow" />
        <button class="btn primary" onClick={() => { newAgentOpen.value = true; }}><Icon name="spawn-agent" size={14} />New agent</button>
        <button class="icon-btn" title="Appearance" aria-label="Appearance" onClick={() => { settingsOpen.value = !settingsOpen.value; }}><Icon name="gear" /></button>
      </header>
      <div class="home-filters">
        <span class="seg" role="group" aria-label="Which agents">
          {SOURCES.map((s) => (
            <button class={source === s ? 'on' : ''} aria-pressed={source === s} onClick={() => { setSource(s); save('gb.src', s); }}>
              {s === 'all' ? 'All' : SOURCE_LABEL[s]}<span class="count">{counts(s)}</span>
            </button>
          ))}
        </span>
        {projects.length > 1 ? (
          <select class="select" value={project} aria-label="Project" onChange={(e) => { const v = (e.target as HTMLSelectElement).value; setProject(v); save('gb.proj', v); }}>
            <option value="">All projects</option>
            {projects.map((p) => <option value={p}>{p}</option>)}
          </select>
        ) : null}
      </div>
      <main class="home-body">
        {loadError.value ? <p class="notice bad">{loadError.value}</p> : null}
        {live.length ? (
          <section>
            <h2 class="section-h"><span class="st-dot" />Live now</h2>
            <div class="live-grid">{live.map((r) => <LiveCard r={r} />)}</div>
          </section>
        ) : null}
        {days.map(([d, list]) => (
          <section>
            <h2 class="section-h">{d}</h2>
            <div class="run-list">{list.map((r) => <Row r={r} />)}</div>
          </section>
        ))}
        {recent.length > limit ? <button class="btn more" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, recent.length - limit)} more</button> : null}
        {!shown.length && !loadError.value ? (
          <div class="empty">
            {all.length ? <p>No runs match. Try a different word or filter.</p> : <><p><b>No agent runs on this computer yet.</b></p><p class="muted">When Claude Code, the Claude app or Codex works on something, it shows up here by itself.</p></>}
          </div>
        ) : null}
      </main>
    </div>
  );
}
