import { useEffect, useRef, useState } from 'preact/hooks';
import { runs, go, settingsOpen, settingsSection } from '../state';
import { paletteOpen, taskTitle, taskMeta } from '../workspace-tools';
import { newAgentOpen } from './TaskDialog';
import { Dialog } from './Dialog';
import { Icon, SourceIcon } from '../icons';
import { transcriptSearchOpen, searchQuerySeed } from './TranscriptSearch';
import { workFilter, resetNavigationFilters } from '../navigation';
import type { Source } from '../types';

export function CommandPalette() {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(24);
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const needle = query.trim().toLowerCase();
  const close = () => { paletteOpen.value = false; };
  const commands = [
    { id: 'transcripts', title: 'Search recorded content', sub: 'Full transcripts', icon: 'search', act: () => { searchQuerySeed.value = query; transcriptSearchOpen.value = true; } },
    { id: 'new', title: 'Start a new task', sub: 'Create', icon: 'plus', act: () => { newAgentOpen.value = true; } },
    { id: 'all', title: 'Go to all work', sub: 'Navigate', icon: 'grid', act: () => { resetNavigationFilters(); workFilter.value = 'all'; go({ page: 'home' }); } },
    { id: 'pinned', title: 'Go to pinned work', sub: 'Navigate', icon: 'pin', act: () => { resetNavigationFilters(); workFilter.value = 'pinned'; go({ page: 'home' }); } },
    { id: 'settings', title: 'Settings and connections', sub: 'Workspace', icon: 'gear', act: () => { settingsSection.value = 'appearance'; settingsOpen.value = true; } },
  ].filter((x) => !needle || x.title.toLowerCase().includes(needle));
  const matches = runs.value.filter((r) => !taskMeta.value[r.id]?.archived && (!needle || `${taskTitle(r)} ${r.cwd || ''} ${r.project || ''}`.toLowerCase().includes(needle))).sort((a, b) => Number(!!taskMeta.value[b.id]?.pinned) - Number(!!taskMeta.value[a.id]?.pinned)).slice(0, limit);
  const options: { id: string; title: string; sub: string; icon: string; source?: Source; act: () => void }[] = [...commands, ...matches.map((r) => ({ id: r.id, title: taskTitle(r), sub: r.project || 'Local session', source: r.source, icon: 'activity', act: () => go({ page: 'run', id: r.id }) }))];
  const selected = Math.min(index, Math.max(0, options.length - 1));
  const choose = (i: number) => { const option = options[i]; if (option) { close(); option.act(); } };
  useEffect(() => { document.getElementById(`command-${selected}`)?.scrollIntoView({ block: 'nearest' }); }, [selected]);
  return <Dialog label="Find work or take an action" class="command-dialog" close={close}><div class="command-input"><Icon name="lens" size={21} /><input ref={input} autoFocus placeholder="Search tasks, folders, and content…" aria-label="Search commands and tasks" role="combobox" aria-expanded="true" aria-controls="command-options" aria-autocomplete="list" aria-activedescendant={options.length ? `command-${selected}` : undefined} value={query} onInput={(e) => { setQuery(e.currentTarget.value); setIndex(0); setLimit(24); }} onKeyDown={(e) => { if (e.isComposing) return; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setIndex((selected + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % (options.length || 1)); } else if (e.key === 'Enter') { e.preventDefault(); choose(selected); } }} /><button class="icon-btn" aria-label="Close command palette" onClick={close}><Icon name="close" /></button></div><div id="command-options" role="listbox" aria-label="Commands and tasks" class="command-options">{options.length ? options.map((o, i) => <button key={o.id} id={`command-${i}`} role="option" aria-selected={selected === i} tabIndex={-1} class={selected === i ? 'active' : ''} onMouseMove={() => setIndex(i)} onClick={() => choose(i)}>{o.source ? <SourceIcon source={o.source} /> : <Icon name={o.icon} size={18} />}<span><b>{o.title}</b><small>{o.sub}</small></span>{i === selected ? <kbd>↵</kbd> : null}</button>) : <div class="command-empty">No matching work. Try a project name or a shorter phrase.</div>}</div><button class="btn subtle" onClick={() => { close(); searchQuerySeed.value = query; transcriptSearchOpen.value = true; }}>Search inside recorded content</button>{matches.length === limit ? <button class="btn subtle" onClick={() => setLimit(limit + 24)}>Show more tasks</button> : null}<footer class="command-footer"><span><kbd>↑</kbd><kbd>↓</kbd> navigate</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></footer></Dialog>;
}
