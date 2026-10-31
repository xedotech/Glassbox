import { useMemo, useState, useEffect } from 'preact/hooks';
import { runs, go, loadError, runsLoading, loadRuns } from '../state';
import { workFilter } from '../navigation';
import { Icon, SourceIcon } from '../icons';
import { newAgentOpen, seedTask } from './TaskDialog';
import { SOURCE_LABEL, ago, dayLabel, modelLabel, oneLine } from '../format';
import { MenuButton } from './Shell';
import type { RunSummary, Source } from '../types';

const saved = (k: string) => { try { return sessionStorage.getItem(k) || ''; } catch { return ''; } };
function title(r: RunSummary) { return r.title || oneLine(r.firstPrompt, 120) || 'Untitled task'; }
function waiting(r: RunSummary) { return r.live && ['idle', 'waiting', 'held', 'permission'].includes(r.liveState || ''); }

function TaskCard({ r }: { r: RunSummary }) {
  return <button class={`task-card ${r.live ? 'task-live' : ''}`} onClick={() => go({ page: 'run', id: r.id })}>
    <span class="task-card-top"><SourceIcon source={r.source} /><span>{SOURCE_LABEL[r.source]}</span><span class="grow" />{r.live ? <span class={`status-pill ${waiting(r) ? 'needs-you' : 'is-live'}`}><i />{waiting(r) ? 'Needs you' : 'Active'}</span> : <span class="task-age">{ago(r.updatedAt)}</span>}</span>
    <h3>{title(r)}</h3>
    <p>{r.title && r.firstPrompt && r.firstPrompt !== r.title ? oneLine(r.firstPrompt, 145) : r.cwd || 'Open the activity, files, and recorded results.'}</p>
    <span class="task-card-bottom"><Icon name="folder" size={14} /><span>{r.project || 'No project folder'}</span><span class="grow" /><span>{r.helpers ? `${r.helpers + 1} agents` : modelLabel(r.model) || '1 agent'}</span><Icon name="arrow-up-right" size={15} /></span>
  </button>;
}

export function Home() {
  const [q, setQ] = useState(() => saved('gb.q'));
  const [source, setSource] = useState<Source | 'all'>(() => (saved('gb.src') || 'all') as Source | 'all');
  const [project, setProject] = useState(() => saved('gb.proj'));
  const [limit, setLimit] = useState(36);
  useEffect(() => { document.title = 'Glassbox'; }, []);
  const all = runs.value;
  const projects = useMemo(() => [...new Set(all.map((r) => r.project).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b)), [all]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter((r) => (source === 'all' || r.source === source || (source === 'claude-app' && r.source === 'cowork')) && (!project || r.project === project) && (workFilter.value === 'all' || (workFilter.value === 'live' ? r.live : waiting(r))) && (!needle || `${r.title || ''} ${r.firstPrompt || ''} ${r.cwd || ''}`.toLowerCase().includes(needle)));
  }, [all, q, source, project, workFilter.value]);
  const save = (k: string, v: string) => { try { sessionStorage.setItem(k, v); } catch {} setLimit(36); };
  const days: [string, RunSummary[]][] = [];
  for (const r of shown.slice(0, limit)) {
    const d = r.live ? 'Happening now' : dayLabel(r.updatedAt);
    let group = days.find(([key]) => key === d);
    if (!group) { group = [d, []]; days.push(group); }
    group[1].push(r);
  }
  return <div class="work-home">
    <header class="page-top"><MenuButton /><span class="page-breadcrumb">Workspace <Icon name="chev" size={13} /> <b>{workFilter.value === 'all' ? 'All work' : workFilter.value === 'live' ? 'Live activity' : 'Needs you'}</b></span><span class="grow" /><button class="btn subtle" disabled={runsLoading.value} onClick={loadRuns}><Icon name="refresh" size={15} />Refresh</button></header>
    <main class="home-scroll"><div class="home-content">
      <section class="workspace-intro"><div><span class="section-kicker">YOUR AI WORKSPACE</span><h1>A clear view.<br /><span>From idea to outcome.</span></h1><p>Start a task, follow your agents, and see what they make.<br class="desktop-break" /> Everything you need, with room to think.</p><button class="btn primary start-task" onClick={() => { newAgentOpen.value = true; }}><Icon name="plus" size={18} />Start a task<Icon name="arrow-right" size={17} /></button></div><div class="intro-graphic" aria-hidden="true"><div class="graphic-frame"><div class="graphic-window"><i /><i /><i /><span>one task, a clear picture</span></div><div class="graphic-flow"><span class="graphic-node"><Icon name="you" size={20} /></span><span class="graphic-line" /><span class="graphic-node graphic-agent"><Icon name="spark" size={25} /></span><span class="graphic-line" /><span class="graphic-node"><Icon name="check" size={22} /></span></div><div class="graphic-caption"><span>Ask</span><span>Follow</span><span>Review</span></div><div class="graphic-result"><Icon name="files" size={18} /><div><b>The work, in view</b><span>Activity · Results · Evidence</span></div><Icon name="check" size={15} /></div></div></div></section>
      <div class="work-heading"><div><h2>{workFilter.value === 'all' ? 'Your work' : workFilter.value === 'live' ? 'Live activity' : 'Needs your attention'}</h2><p>{workFilter.value === 'waiting' ? 'Sessions whose recorded state is waiting or paused.' : 'Local sessions from Codex and Claude, in one place.'}</p></div><span class="result-count">{shown.length} {shown.length === 1 ? 'task' : 'tasks'}</span></div>
      <div class="work-toolbar"><label class="work-search"><Icon name="lens" size={17} /><input data-search aria-label="Search work" placeholder="Search tasks, projects, or folders…" value={q} onInput={(e) => { const v = e.currentTarget.value; setQ(v); save('gb.q', v); }} />{q ? <button class="icon-btn" aria-label="Clear search" onClick={() => { setQ(''); save('gb.q', ''); }}><Icon name="close" size={14} /></button> : <kbd>/</kbd>}</label><select class="select" aria-label="Agent source" value={source} onChange={(e) => { setSource(e.currentTarget.value as Source | 'all'); save('gb.src', e.currentTarget.value); }}><option value="all">All agents</option><option value="codex">Codex</option><option value="claude-code">Claude Code</option><option value="claude-app">Claude app</option></select>{projects.length > 1 ? <select class="select" aria-label="Project" value={project} onChange={(e) => { setProject(e.currentTarget.value); save('gb.proj', e.currentTarget.value); }}><option value="">All projects</option>{projects.map((p) => <option key={p} value={p}>{p}</option>)}</select> : null}</div>
      {loadError.value ? <div class="error-state" role="alert"><Icon name="warn" size={22} /><div><b>Couldn’t load your work</b><p>{loadError.value}</p></div><button class="btn" onClick={loadRuns}>Try again</button></div> : null}
      {runsLoading.value && !all.length ? <div class="task-grid" aria-label="Loading tasks" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} class="task-skeleton"><span /><span /><span /></div>)}</div> : days.map(([day, list]) => <section key={day} class="task-group"><h3 class="group-label">{day}</h3><div class="task-grid">{list.map((r) => <TaskCard key={r.id} r={r} />)}</div></section>)}
      {!shown.length && !loadError.value && !runsLoading.value ? <div class="work-empty"><span class="empty-icon"><Icon name={all.length ? 'search' : 'spark'} size={28} /></span><h3>{all.length ? 'Nothing here yet' : 'Make room for your next idea.'}</h3><p>{all.length ? 'Try another filter or search. Waiting sessions appear here when their state is recorded.' : 'Start a task here, or use Codex or Claude as usual. Local sessions appear automatically.'}</p><button class="btn" onClick={() => { if (all.length) { setQ(''); setSource('all'); setProject(''); workFilter.value = 'all'; for (const k of ['gb.q', 'gb.src', 'gb.proj']) save(k, ''); } else { newAgentOpen.value = true; } }}>{all.length ? 'Show all work' : 'Start your first task'}</button></div> : null}
      {shown.length > limit ? <button class="btn load-more" onClick={() => setLimit(limit + 36)}>Show more tasks</button> : null}
      {!all.length && !runsLoading.value && !loadError.value ? <div class="task-starters"><span class="nav-caption">A place to start</span>{['Review a project and suggest improvements', 'Build a small website', 'Explore and explain a codebase'].map((p) => <button key={p} onClick={() => seedTask(p)}>{p}<Icon name="arrow-up-right" size={14} /></button>)}</div> : null}
    </div></main>
  </div>;
}
