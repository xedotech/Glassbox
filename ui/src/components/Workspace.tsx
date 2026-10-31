import { useEffect, useState, useMemo } from 'preact/hooks';
import { signal } from '@preact/signals';
import { current, rev, route, runError, go, openRun, pick, selected, inspectorOpen, timelineFolded, readingBack, artifactOpen, playhead, playing, speed, backToLive, fullStep, previewUrl } from '../state';
import type { RunData } from '../state';
import type { Artifact } from '../types';
import { Icon, Mark, SourceIcon, StateBadge, stepIcon } from '../icons';
import { SOURCE_LABEL, oneLine, plural, clock, base, modelLabel } from '../format';
import { Story, activityFilter } from './Story';
import { Monitor } from './Monitor';
import { Inspector } from './Inspector';
import { Timeline } from './Timeline';
import { Research, Calls, Direction } from './Views';
import { Steer } from './Steer';
import { steer } from '../steer';
import { Markdown } from '../markdown';
import { MenuButton } from './Shell';
import { taskTitle, taskMeta, togglePin, updateTask, workspaceError } from '../workspace-tools';
import { TaskNotebook } from './TaskNotebook';
import { download } from '../api';
import { seedTask } from './TaskDialog';
import { Dialog } from './Dialog';
import { stepNeighbour, titleOf, usePlayback } from './RunView';

type Tab = 'overview' | 'activity' | 'results' | 'research' | 'direction' | 'calls';
export const activeTab = signal<Tab>('overview');
const TABS: [Tab, string, string][] = [['overview', 'Overview', 'grid'], ['activity', 'Activity', 'activity'], ['results', 'Results', 'files'], ['research', 'Research', 'web'], ['direction', 'Plan', 'plan'], ['calls', 'Model calls', 'model-call']];

function Preview({ c, a }: { c: RunData; a: Artifact }) {
  const [failed, setFailed] = useState(false);
  const versions = a.versions;
  let i = versions.length - 1;
  while (i >= 0 && (versions[i].before || versions[i].status !== 'done')) i--;
  const url = i >= 0 && ['svg', 'image', 'page-shot'].includes(a.kind) ? previewUrl(c.run.id, a, i) : null;
  useEffect(() => setFailed(false), [url]);
  return <span class={`result-preview preview-${a.kind}`}>{url && !failed ? <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} /> : <><Icon name={a.kind === 'page' ? 'web' : ['image', 'svg'].includes(a.kind) ? 'image-gen' : a.kind === 'code' ? 'code' : 'read'} size={30} /><span>{failed ? 'Preview unavailable' : a.kind === 'page' ? 'Web page' : a.kind === 'svg' ? 'Illustration' : a.kind === 'image' ? 'Image' : a.kind === 'code' ? 'Code' : 'File'}</span></>}</span>;
}

function artifacts(c: RunData) { return c.overview.artifacts; }
function ResultCard({ c, a }: { c: RunData; a: Artifact }) {
  const made = a.versions.filter((v) => !v.before);
  const featured = taskMeta.value[c.run.id]?.deliverables || [];
  return <article class="result-item"><button class="result-card" onClick={() => { artifactOpen.value = a.id; activeTab.value = 'results'; }} title={a.path}><Preview c={c} a={a} /><span class="result-info"><b>{a.name}</b><small>{featured.includes(a.id) ? "Selected deliverable · testing not established" : "Recorded version · testing not established"}</small><span>{plural(made.length, 'version')}{made.some((v) => v.status === 'blocked' || v.status === 'failed') ? ' · includes an unsuccessful change' : ''}</span></span><Icon name="arrow-up-right" size={16} /></button><button class="link-btn deliverable-toggle" aria-pressed={featured.includes(a.id)} onClick={() => updateTask(c.run.id, { deliverables: featured.includes(a.id) ? featured.filter((id) => id !== a.id) : [...featured, a.id] })}>{featured.includes(a.id) ? "Remove from deliverables" : "Mark as deliverable"}</button></article>;
}

function Results({ c }: { c: RunData }) {
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState('all');
  const all = useMemo(() => artifacts(c), [c, rev.value]);
  const shown = all.filter((a) => (kind === 'all' || (kind === 'deliverables' ? (taskMeta.value[c.run.id]?.deliverables || []).includes(a.id) : kind === 'visual' ? ['image', 'svg', 'page-shot'].includes(a.kind) : kind === a.kind)) && `${a.name} ${a.path}`.toLowerCase().includes(filter.toLowerCase()));
  return <div class="workspace-scroll"><div class="results-page"><div class="section-heading"><div><h2>Files and recorded versions</h2><p>Open a file to review its versions, changes, and the step behind it.</p></div></div><div class="result-type-filters" role="group" aria-label="Filter results">{[['all', 'All files'], ['deliverables', 'Deliverables'], ['visual', 'Images'], ['page', 'Pages'], ['doc', 'Documents'], ['code', 'Code'], ['data', 'Data']].map(([key, label]) => <button key={key} class={kind === key ? 'on' : ''} aria-pressed={kind === key} onClick={() => setKind(key)}>{label}</button>)}</div><label class="work-search result-search"><Icon name="lens" /><input data-search aria-label="Find a result" placeholder="Find a file…" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} /></label>{shown.length ? <div class="results-grid">{shown.map((a) => <ResultCard key={a.id} c={c} a={a} />)}</div> : <div class="work-empty"><Icon name="files" size={30} /><h3>{all.length ? 'No matching files' : 'The work will appear here'}</h3><p>{all.length ? 'Try another file name or folder.' : 'Files written or changed by the agents appear with their recorded versions. A file appearing here does not mean it has been tested or delivered.'}</p></div>}</div></div>;
}

function Overview({ c }: { c: RunData }) {
  const r = rev.value;
  const arts = useMemo(() => artifacts(c), [c, r]);
  const { prompt, lastSay, tools, failures, recent } = c.overview;
  const response = fullStep(lastSay);
  const s = steer.value;
  const pending = s?.id === c.run.id ? s.control.pending.length : 0;
  const selectedStatus = pending ? 'Your input is needed' : c.run.live ? 'Work is in progress' : 'Review this task';
  return <div class="workspace-scroll"><div class="overview-content">
    <div class="overview-lead"><div><span class="section-kicker">THE BIG PICTURE</span><h2>{selectedStatus}</h2><p>{pending ? 'Review the pending action in the controls below.' : c.run.live ? 'Follow the latest activity and review results as they arrive.' : 'Review what happened, what was produced, and the evidence behind each step.'}</p></div><span class={`status-pill ${pending ? 'needs-you' : c.run.live ? 'is-live' : ''}`}><i />{pending ? 'Needs you' : c.run.live ? 'Active' : 'Recorded session'}</span></div>
    <div class="overview-columns"><div class="overview-main">

      <section class="brief-card"><span class="card-label"><Icon name="you" size={16} />You asked</span><p>{prompt?.text || prompt?.title || c.run.firstPrompt || 'No task description was kept in this record.'}</p></section>
      <section class="answer-card"><div class="card-heading"><span class="card-label"><Icon name="spark" size={16} />Latest agent update</span>{lastSay ? <button class="link-btn" onClick={() => pick(lastSay.id)}>View evidence<Icon name="chev" size={13} /></button> : null}</div>{response ? <div class="answer-text"><Markdown text={response.text || response.title} /></div> : <div class="waiting-update"><Icon name="activity" size={24} /><p>{c.run.live ? 'Waiting for the agent’s first update. Its actions appear in Activity.' : 'No agent reply was recorded after this request. You can still review its actions.'}</p><button class="btn" onClick={() => { activeTab.value = 'activity'; }}>View activity</button></div>}</section>
      <div class="task-next-actions"><span>{c.run.live ? "Next step" : "Continue this work"}</span>{arts.length ? <button class="btn" onClick={() => { activeTab.value = "results"; }}>Review files</button> : null}<button class="btn primary" onClick={() => seedTask(`Continue this project.\n\nOriginal request: ${c.run.firstPrompt || 'Not recorded'}\n\nLatest update (agent statement): ${(lastSay?.text || lastSay?.title || 'Not recorded').slice(0, 3000)}\n\nRecorded files: ${arts.slice(0, 12).map((a) => a.path).join(', ') || 'None'}\n\nCheck the current project state and ask about missing context before proceeding.`, c.run.cwd || undefined)}><Icon name="plus" size={14} />Start a related task</button></div>
      {arts.length ? <section><div class="section-heading"><h3>Results <span class="count">{arts.length}</span></h3><button class="link-btn" onClick={() => { activeTab.value = 'results'; }}>View all<Icon name="chev" size={13} /></button></div><div class="results-grid overview-results">{[...arts].sort((a, b) => Number((taskMeta.value[c.run.id]?.deliverables || []).includes(b.id)) - Number((taskMeta.value[c.run.id]?.deliverables || []).includes(a.id))).slice(0, 3).map((a) => <ResultCard key={a.id} c={c} a={a} />)}</div></section> : null}
      {failures.length ? <section class="issue-card"><div class="card-heading"><span><Icon name="warn" size={16} />{plural(failures.length, 'recorded issue')}</span><button class="link-btn" onClick={() => { activityFilter.value = 'issues'; activeTab.value = 'activity'; }}>Review activity</button></div><p class="muted small">Historical failed or blocked actions. Resolution has not been verified; inspect later activity before treating these as outstanding work.</p>{failures.slice(-3).map((x) => <button key={x.id} class="issue-link" onClick={() => pick(x.id)}><span>{oneLine(x.title, 100)}</span><Icon name="chev" size={14} /></button>)}</section> : null}
      <TaskNotebook key={c.run.id} id={c.run.id} />
    </div><aside class="overview-side" aria-label="Task summary"><section class="context-card"><h3>Working on this</h3>{c.agentOrder.map((id) => { const a = c.agents.get(id)!; return <div key={id} class="agent-summary"><span class="agent-avatar"><Mark agent={a} size={20} /></span><div><b>{a.name || 'Agent'}</b><span>{modelLabel(a.model) || a.role || 'Model not recorded'}</span>{a.doing ? <p>{oneLine(a.doing, 100)}</p> : null}</div><StateBadge state={a.state} /></div>; })}</section><section class="context-card"><h3>In this session</h3><dl class="session-facts"><div><dt>Actions</dt><dd>{tools.length}</dd></div><div><dt>Files made or changed</dt><dd>{arts.length}</dd></div><div><dt>Model calls</dt><dd>{c.run.stats.modelCalls}</dd></div><div><dt>Source</dt><dd>{SOURCE_LABEL[c.run.source]}</dd></div></dl>{c.run.cwd ? <div class="context-folder"><Icon name="folder" size={15} /><span title={c.run.cwd}>{c.run.cwd}</span></div> : null}</section><section class="context-card"><div class="section-heading"><h3>Recent activity</h3><button class="link-btn" onClick={() => { activeTab.value = 'activity'; }}>All</button></div>{recent.length ? recent.map((x) => <button key={x.id} class="recent-action" onClick={() => pick(x.id)}><Icon name={stepIcon(x)} size={15} /><span><b>{oneLine(x.title, 72)}</b><small>{clock(x.t)}</small></span><i class={`action-dot action-${x.status}`} /></button>) : <p class="muted small">No actions recorded yet.</p>}</section></aside></div>
  </div></div>;
}

export function Workspace() {
  rev.value;
  usePlayback();
  const c = current.value;
  const [details, setDetails] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [exportError, setExportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const id = route.value.page === 'run' ? route.value.id : '';
  useEffect(() => { try { activeTab.value = (['overview', 'activity', 'results', 'research', 'direction', 'calls'].includes(sessionStorage.getItem(`gb.tab.${id}`) || '') ? sessionStorage.getItem(`gb.tab.${id}`) as Tab : 'overview'); } catch { activeTab.value = 'overview'; } activityFilter.value = 'all'; setEditing(false); setExportError(null); }, [id]);
  useEffect(() => { try { sessionStorage.setItem(`gb.tab.${id}`, activeTab.value); } catch {} }, [id, activeTab.value]);
  useEffect(() => { if (c) document.title = `${titleOf(c)} · Glassbox`; }, [c && titleOf(c)]);
  if (runError.value) return <div class="center-msg"><Icon name="warn" size={30} /><h2>Couldn’t open this task</h2><p role="alert">{runError.value}</p><div class="button-row"><button class="btn" onClick={() => go({ page: 'home' })}>All work</button><button class="btn primary" onClick={() => openRun(id)}>Try again</button></div></div>;
  if (!c || c.run.id !== id) return <div class="workspace-loading" role="status"><span class="spinner" /><h2>Opening your task</h2><p>Loading its activity and results…</p></div>;
  const arts = artifacts(c);
  const timelineOpen = timelineFolded.value === false;
  const preview = artifactOpen.value ? c.artifacts.get(artifactOpen.value) : null;
  const tab = activeTab.value;
  const [lo, hi] = c.range;
  const tabContent = tab === 'overview' ? <Overview c={c} /> : tab === 'activity' ? <Story key={id} c={c} /> : tab === 'results' ? <Results c={c} /> : tab === 'research' ? <Research c={c} /> : tab === 'direction' ? <Direction c={c} /> : <Calls c={c} />;
  return <div class="task-workspace">
    <header class="page-top task-top"><MenuButton /><button class="back-home" onClick={() => go({ page: 'home' })}><Icon name="back" size={15} />All work</button><Icon name="chev" size={12} /><SourceIcon source={c.run.source} /><span class="task-top-project">{base(c.run.cwd || '') || SOURCE_LABEL[c.run.source]}</span><span class="grow" /><button class="btn subtle" onClick={() => { inspectorOpen.value = true; }}><Icon name="note" size={15} />Session details</button></header>
    <div class="task-heading"><div><h1 title={taskTitle(c.run)}>{taskTitle(c.run)}</h1><p>{SOURCE_LABEL[c.run.source]}<span>·</span>{plural(c.agentOrder.length, 'agent')}{c.run.branch ? <><span>·</span>{c.run.branch}</> : null}</p></div><div class="task-heading-actions"><button class="btn subtle" onClick={() => updateTask(id, { archived: !taskMeta.value[id]?.archived })}>{taskMeta.value[id]?.archived ? 'Restore task' : 'Hide task'}</button><button class={`icon-btn ${taskMeta.value[id]?.pinned ? 'pinned' : ''}`} aria-label={taskMeta.value[id]?.pinned ? 'Unpin task' : 'Pin task'} title="Pin this task" onClick={() => togglePin(id)}><Icon name="pin" size={17} /></button><button class="icon-btn" aria-label="Rename task" title="Rename in this workspace" onClick={() => { setName(taskTitle(c.run)); setEditing(true); }}><Icon name="edit" size={17} /></button><button class="btn subtle" disabled={exporting} onClick={async () => { setExporting(true); setExportError(null); try { await download(`/api/run/report?id=${encodeURIComponent(id)}`, 'glassbox-session.md'); } catch (e) { setExportError((e as Error).message); } finally { setExporting(false); } }}><Icon name="download" size={16} />{exporting ? 'Preparing…' : 'Export report'}</button>{c.run.live ? <span class="status-pill is-live"><i />Active</span> : null}</div></div>
    {exportError ? <div class="notice bad export-error" role="alert">{exportError}</div> : null}
    {editing ? <Dialog label="Rename task" class="rename-dialog" close={() => setEditing(false)}><h2>Give this task a name</h2><p class="dialog-intro">A name for your workspace. The original agent record stays intact.</p><form onSubmit={(e) => { e.preventDefault(); if (name.trim() && updateTask(id, { name: name.trim() })) setEditing(false); }}><label class="task-field"><span>Task name</span><input autoFocus required maxLength={120} value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>{workspaceError.value ? <p class="notice bad" role="alert">{workspaceError.value}</p> : null}<div class="pop-actions"><button type="button" class="btn subtle" onClick={() => setEditing(false)}>Cancel</button><button type="submit" class="btn primary" disabled={!name.trim()}>Save name</button></div></form></Dialog> : null}
    <nav class="workspace-tabs" aria-label="Task views">{TABS.filter(([key]) => details || ['overview', 'activity', 'results'].includes(key) || key === tab).map(([key, label, icon]) => <button key={key} aria-current={tab === key && !preview ? 'page' : undefined} class={tab === key && !preview ? 'active' : ''} onClick={() => { activeTab.value = key; artifactOpen.value = null; }}><Icon name={icon} size={16} /><span>{label}</span>{key === 'results' && arts.length ? <small>{arts.length}</small> : null}</button>)}<button aria-expanded={details} onClick={() => setDetails(!details)}>Details<Icon name={details ? 'chevUp' : 'chevDown'} size={14} /></button></nav>
    <main class="workspace-body" id="task-content" tabIndex={-1}>{preview ? <Monitor key={preview.id} c={c} a={preview} /> : tabContent}</main>
    <Steer key={id} c={c} />
    <footer class="review-toolbar"><button class={`btn subtle ${timelineOpen ? 'on' : ''}`} aria-expanded={timelineOpen} onClick={() => { if (timelineFolded.value === false) playing.value = false; timelineFolded.value = !timelineFolded.value; readingBack.value = false; }}><Icon name="bottomPanel" size={16} />Timeline<Icon name={timelineOpen ? 'chevDown' : 'chevUp'} size={13} /></button><span class="review-hint">{selected.value ? 'Reviewing a recorded moment' : 'Evidence is one click away'}</span><span class="grow" />{playhead.value != null ? <button class="btn subtle" onClick={backToLive}>{c.run.live ? 'Jump to live' : 'Back to latest'}</button> : null}{timelineOpen ? <><span class="transport" role="group" aria-label="Playback"><button class="tbtn" aria-label="Previous step" onClick={() => { const s = stepNeighbour(-1); if (s) pick(s.id); }}><Icon name="prev" size={13} /></button><button class="tbtn" aria-label={playing.value ? 'Pause replay' : 'Play replay'} onClick={() => { playing.value = !playing.value; }}><Icon name={playing.value ? 'pause' : 'play'} size={14} /></button><button class="tbtn" aria-label="Next step" onClick={() => { const s = stepNeighbour(1); if (s) pick(s.id); }}><Icon name="next" size={13} /></button></span><button class="tbtn tbtn-text" aria-label="Playback speed" onClick={() => { speed.value = speed.value === 32 ? 4 : speed.value * 2; }}>{speed.value}×</button><span class="replay-clock mono">{clock(playhead.value ?? hi)}</span></> : <span class="record-time">Started {clock(lo)}</span>}</footer>
    {timelineOpen ? <section class="timeline workspace-timeline" aria-label="Timeline"><Timeline c={c} folded={false} /></section> : null}
    {inspectorOpen.value ? <Dialog label="Evidence and session details" class="evidence-dialog" close={() => { inspectorOpen.value = false; }}><div class="drawer-heading"><span><Icon name="read" size={17} />Evidence & details</span><button class="icon-btn" aria-label="Close details" onClick={() => { inspectorOpen.value = false; }}><Icon name="close" /></button></div><div class="inspector"><Inspector c={c} /></div></Dialog> : null}
  </div>;
}
