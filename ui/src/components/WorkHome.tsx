import { useMemo, useState, useEffect, useRef } from 'preact/hooks';
import { runs, go, loadError, runsLoading, loadRuns } from '../state';
import { workFilter, navigationReset } from '../navigation';
import { Icon, SourceIcon } from '../icons';
import { newAgentOpen, seedTask } from './TaskDialog';
import { SOURCE_LABEL, ago, modelLabel, oneLine } from '../format';
import { ProjectDashboard } from './ProjectDashboard';
import { SavedFilters } from './SavedFilters';
import { MenuButton } from './Shell';
import type { RunSummary, Source } from '../types';
import { taskMeta, togglePin, taskTitle, templates } from '../workspace-tools';

const saved = (k: string) => { try { return sessionStorage.getItem(k) || ''; } catch { return ''; } };
function title(r: RunSummary) { return taskTitle(r); }
function waiting(r: RunSummary) { return r.live && ['waiting', 'held', 'permission'].includes(r.liveState || ''); }

function TaskCard({ r }: { r: RunSummary }) {
  return <article class={`task-card ${r.live ? 'task-live' : ''}`}><button class={`task-pin ${taskMeta.value[r.id]?.pinned ? 'pinned' : ''}`} aria-label={taskMeta.value[r.id]?.pinned ? 'Unpin task' : 'Pin task'} aria-pressed={!!taskMeta.value[r.id]?.pinned} onClick={() => togglePin(r.id)}><Icon name="pin" size={15} /></button><button class="task-card-open" onClick={() => go({ page: 'run', id: r.id })}>
    <span class="task-card-top"><SourceIcon source={r.source} /><span>{SOURCE_LABEL[r.source]}</span><span class="grow" />{r.live ? <span class={`status-pill ${waiting(r) ? 'needs-you' : 'is-live'}`}><i />{waiting(r) ? 'Needs you' : 'Active'}</span> : <span class="task-age">{ago(r.updatedAt)}</span>}</span>
    <h3>{title(r)}</h3><span class="task-capability">{r.live ? "Live record · open to check controls" : "History · review or start related work"}</span>
    <p>{r.title && r.firstPrompt && r.firstPrompt !== r.title ? oneLine(r.firstPrompt, 145) : r.cwd || 'Open the activity, files, and recorded results.'}</p>
    <span class="task-card-bottom"><Icon name="folder" size={14} /><span>{r.project || 'No project folder'}</span><span class="grow" /><span>{r.helpers ? `${r.helpers + 1} agents` : modelLabel(r.model) || '1 agent'}</span><Icon name="arrow-up-right" size={15} /></span>
  </button></article>;
}

export function Home() {
  const [q, setQ] = useState(() => saved('gb.q'));
  const [source, setSource] = useState<Source | 'all'>(() => (saved('gb.src') || 'all') as Source | 'all');
  const [project, setProject] = useState(() => saved('gb.proj'));
  const [age, setAge] = useState(() => saved('gb.age') || 'all');
  const [limit, setLimit] = useState(36);
  const [sort, setSort] = useState(() => saved('gb.sort') || 'recent');
  const [display, setDisplay] = useState(() => saved('gb.display') || 'grid');
  const resetSeen = useRef(navigationReset.value);
  const resetFilters = () => { setQ(''); setSource('all'); setProject(''); setAge('all'); setLimit(36); try { for (const k of ['gb.q', 'gb.src', 'gb.proj', 'gb.age']) sessionStorage.removeItem(k); } catch {} };
  useEffect(() => { if (navigationReset.value !== resetSeen.current) { resetSeen.current = navigationReset.value; resetFilters(); } }, [navigationReset.value]);
  useEffect(() => { document.title = 'Glassbox'; }, []);
  const all = runs.value;
  const visible = all.filter((r) => !taskMeta.value[r.id]?.archived);
  const projects = useMemo(() => [...new Set(all.map((r) => r.cwd).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b)), [all]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter((r) => (workFilter.value === 'archived' ? taskMeta.value[r.id]?.archived : !taskMeta.value[r.id]?.archived) && (source === 'all' || r.source === source || (source === 'claude-app' && r.source === 'cowork')) && (!project || r.cwd === project || r.project === project) && (age === 'all' || r.updatedAt >= Date.now() - Number(age) * 86400000) && (workFilter.value === 'all' || workFilter.value === 'archived' || (workFilter.value === 'pinned' ? taskMeta.value[r.id]?.pinned : workFilter.value === 'live' ? r.live : waiting(r))) && (!needle || `${title(r)} ${r.firstPrompt || ''} ${r.cwd || ''}`.toLowerCase().includes(needle))).sort((a, b) => sort === 'name' ? title(a).localeCompare(title(b)) : sort === 'oldest' ? a.updatedAt - b.updatedAt : Number(b.live) - Number(a.live) || b.updatedAt - a.updatedAt);
  }, [all, q, source, project, age, workFilter.value, sort, taskMeta.value]);
  const save = (k: string, v: string) => { try { sessionStorage.setItem(k, v); } catch {} setLimit(36); };
  const days: [string, RunSummary[]][] = [];
  for (const r of shown.slice(0, limit)) {
    const d = sort === 'name' ? 'By name' : r.live ? 'Happening now' : sort === 'oldest' ? 'Oldest first' : 'Recent tasks';
    let group = days.find(([key]) => key === d);
    if (!group) { group = [d, []]; days.push(group); }
    group[1].push(r);
  }
  return <div class="work-home">
    <header class="page-top"><MenuButton /><span class="page-breadcrumb">Workspace <Icon name="chev" size={13} /> <b>{workFilter.value === 'archived' ? 'Hidden tasks' : workFilter.value === 'all' ? 'All work' : workFilter.value === 'live' ? 'Live activity' : workFilter.value === 'pinned' ? 'Pinned work' : 'Needs you'}</b></span><span class="grow" /><button class="btn subtle" disabled={runsLoading.value} onClick={loadRuns}><Icon name="refresh" size={15} />Refresh</button></header>
    <main class="home-scroll" tabIndex={-1}><div class="home-content">
      <section class="dashboard-welcome"><div><h1>Your work, in focus.</h1></div><button class="btn primary start-task" onClick={() => { newAgentOpen.value = true; }}><Icon name="plus" size={18} />Start a task<Icon name="arrow-right" size={16} /></button></section>
      <div class="workspace-pulse"><button onClick={() => { resetFilters(); workFilter.value = 'live'; }}><span class="pulse-icon"><Icon name="activity" size={19} /></span><span><b>{visible.filter((r) => r.live).length}</b><small>Active sessions</small></span><Icon name="chev" size={15} /></button><button onClick={() => { resetFilters(); workFilter.value = 'waiting'; }}><span class="pulse-icon attention"><Icon name="ask-you" size={19} /></span><span><b>{visible.filter(waiting).length}</b><small>Waiting for you</small></span><Icon name="chev" size={15} /></button><button onClick={() => { resetFilters(); workFilter.value = 'pinned'; }}><span class="pulse-icon"><Icon name="pin" size={19} /></span><span><b>{visible.filter((r) => taskMeta.value[r.id]?.pinned).length}</b><small>Pinned tasks</small></span><Icon name="chev" size={15} /></button></div>
      {!all.length ? <div class="quick-starts"><span>Start with an idea</span>{templates.map((t) => <button key={t.name} onClick={() => seedTask(t.prompt)}><Icon name={t.icon} size={16} />{t.name}<Icon name="arrow-up-right" size={13} /></button>)}</div> : null}
      <ProjectDashboard selected={project} choose={(folder) => { setProject(folder); save("gb.proj", folder); }} />
      <div class="work-heading"><div><h2>{workFilter.value === 'archived' ? 'Hidden tasks' : workFilter.value === 'all' ? 'Your work' : workFilter.value === 'live' ? 'Live activity' : workFilter.value === 'pinned' ? 'Pinned work' : 'Needs your attention'}</h2><p>{workFilter.value === 'pinned' ? 'Keep the tasks you want to come back to within reach.' : workFilter.value === 'waiting' ? 'Tasks with a recorded request for input. Idle sessions are not included.' : 'Pick up where you left off.'}</p></div><div class="work-view-options"><select class="select" aria-label="Sort tasks" value={sort} onChange={(e) => { setSort(e.currentTarget.value); save('gb.sort', e.currentTarget.value); }}><option value="recent">Latest first</option><option value="oldest">Oldest first</option><option value="name">By name</option></select><span class="display-toggle" role="group" aria-label="Task layout"><button aria-label="Grid layout" aria-pressed={display === 'grid'} onClick={() => { setDisplay('grid'); save('gb.display', 'grid'); }}><Icon name="grid" size={16} /></button><button aria-label="List layout" aria-pressed={display === 'list'} onClick={() => { setDisplay('list'); save('gb.display', 'list'); }}><Icon name="list" size={17} /></button></span></div></div>
      <div class="work-toolbar"><label class="work-search"><Icon name="lens" size={17} /><input data-search aria-label="Search work" placeholder="Search tasks, projects, or folders…" value={q} onInput={(e) => { const v = e.currentTarget.value; setQ(v); save('gb.q', v); }} />{q ? <button class="icon-btn" aria-label="Clear search" onClick={() => { setQ(''); save('gb.q', ''); }}><Icon name="close" size={14} /></button> : <kbd>/</kbd>}</label><select class="select" aria-label="Agent source" value={source} onChange={(e) => { setSource(e.currentTarget.value as Source | 'all'); save('gb.src', e.currentTarget.value); }}><option value="all">All agents</option><option value="codex">Codex</option><option value="claude-code">Claude Code</option><option value="claude-app">Claude app</option></select>{projects.length > 1 ? <select class="select" aria-label="Project" value={project} onChange={(e) => { setProject(e.currentTarget.value); save('gb.proj', e.currentTarget.value); }}><option value="">All projects</option>{projects.map((p) => <option key={p} value={p}>{p}</option>)}</select> : null}</div>
      <div class="filter-extras"><select class="select" aria-label="Task date range" value={age} onChange={(e) => { setAge(e.currentTarget.value); save("gb.age", e.currentTarget.value); }}><option value="all">Any date</option><option value="1">Last 24 hours</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select><SavedFilters current={{ q, project, source, sort, age }} apply={(f) => { setQ(f.q); setProject(f.project); setSource(f.source as Source | "all"); setSort(f.sort); setAge(f.age); workFilter.value = "all"; for (const [k, v] of Object.entries({ q:f.q, proj:f.project, src:f.source, sort:f.sort, age:f.age })) save(`gb.${k}`,v); }} /></div>
      {loadError.value ? <div class="error-state" role="alert"><Icon name="warn" size={22} /><div><b>Couldn’t load your work</b><p>{loadError.value}</p></div><button class="btn" onClick={loadRuns}>Try again</button></div> : null}
      {runsLoading.value && !all.length ? <div class="task-grid" aria-label="Loading tasks" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} class="task-skeleton"><span /><span /><span /></div>)}</div> : days.map(([day, list]) => <section key={day} class="task-group"><h3 class="group-label">{day}</h3><div class={`task-grid ${display === 'list' ? 'task-list-view' : ''}`}>{list.map((r) => <TaskCard key={r.id} r={r} />)}</div></section>)}
      {!shown.length && !loadError.value && !runsLoading.value ? <div class="work-empty"><span class="empty-icon"><Icon name={all.length ? 'search' : 'spark'} size={28} /></span><h3>{all.length ? 'Nothing here yet' : 'Make room for your next idea.'}</h3><p>{all.length ? 'Try another filter or search. Waiting sessions appear here when their state is recorded.' : 'Start a task here, or use Codex or Claude as usual. Local sessions appear automatically.'}</p><button class="btn" onClick={() => { if (all.length) { setQ(''); setSource('all'); setProject(''); setAge('all'); save('gb.age','all'); workFilter.value = 'all'; for (const k of ['gb.q', 'gb.src', 'gb.proj']) save(k, ''); } else { newAgentOpen.value = true; } }}>{all.length ? 'Show all work' : 'Start your first task'}</button></div> : null}
      {shown.length > limit ? <button class="btn load-more" onClick={() => setLimit(limit + 36)}>Show more tasks</button> : null}

    </div></main>
  </div>;
}
