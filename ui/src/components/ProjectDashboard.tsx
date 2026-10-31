import { useState } from 'preact/hooks';
import { runs } from '../state';
import { taskMeta } from '../workspace-tools';
import { Icon } from '../icons';

export function ProjectDashboard({ selected, choose }: { selected: string; choose: (path: string) => void }) {
  const [open, setOpen] = useState(false);
  const projects = new Map<string, { name: string; count: number; active: number; waiting: number; latest: number }>();
  for (const run of runs.value) {
    if (!run.cwd || taskMeta.value[run.id]?.archived) continue;
    const old = projects.get(run.cwd) || { name: run.project || run.cwd, count: 0, active: 0, waiting: 0, latest: 0 };
    old.count++; old.active += Number(run.live); old.waiting += Number(run.live && ['waiting', 'held', 'permission'].includes(run.liveState || '')); old.latest = Math.max(old.latest, run.updatedAt); projects.set(run.cwd, old);
  }
  return <section class="project-dashboard"><button class="link-btn" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="folder" size={17} />Projects <span class="count">{projects.size}</span><Icon name={open ? 'chevUp' : 'chevDown'} size={14} /></button>{selected ? <button class="link-btn" onClick={() => choose('')}>Clear project filter</button> : null}{open ? <div class="project-grid">{[...projects].sort((a, b) => b[1].latest - a[1].latest).map(([folder, p]) => <button class={selected === folder ? 'selected' : ''} key={folder} onClick={() => choose(folder)}><b>{p.name}</b><span title={folder}>{folder}</span><small>{p.count} tasks · {p.active} active · {p.waiting} need input</small></button>)}{!projects.size ? <p class="muted">Projects appear when tasks have a recorded working folder.</p> : null}</div> : null}</section>;
}
