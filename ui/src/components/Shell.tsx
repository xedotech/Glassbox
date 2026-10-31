import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { runs, route, go, settingsOpen, settingsSection, connected, loadError } from '../state';
import { workFilter, sidebarOpen } from '../navigation';
import { Icon, Logo, SourceIcon } from '../icons';
import { newAgentOpen } from './TaskDialog';
import { oneLine } from '../format';
import { paletteOpen, taskMeta, taskTitle } from '../workspace-tools';
import { transcriptSearchOpen } from './TranscriptSearch';
import { Dialog } from './Dialog';

export function Shell({ children }: { children: ComponentChildren }) {
  const list = runs.value;
  const r = route.value;
  useEffect(() => { sidebarOpen.value = false; }, [r.page === 'run' ? r.id : 'home']);
  const live = list.filter((x) => x.live).length;
  const waiting = list.filter((x) => x.live && ['waiting', 'held', 'permission'].includes(x.liveState || '')).length;
  const navigate = (f: 'all' | 'live' | 'waiting' | 'pinned' | 'archived') => { workFilter.value = f; go({ page: 'home' }); sidebarOpen.value = false; };
  const contents = <>
    <button class="workspace-brand" onClick={() => navigate('all')} aria-label="Glassbox home"><Logo /><span>glassbox<span class="brand-dot">.</span></span></button>
    <button class="create-work" onClick={() => { sidebarOpen.value = false; newAgentOpen.value = true; }}><Icon name="plus" size={17} /><span>New task</span><kbd>N</kbd></button>
    <button class="sidebar-search" aria-label="Open command palette" title="Find work (Ctrl+K)" onClick={() => { sidebarOpen.value = false; paletteOpen.value = true; }}><Icon name="lens" size={16} /><span>Find tasks</span><kbd>Ctrl K</kbd></button>
    <button class="sidebar-search" onClick={() => { sidebarOpen.value = false; transcriptSearchOpen.value = true; }}><Icon name="search" size={16} /><span>Search content</span></button>
    <nav class="primary-nav" aria-label="Workspace">
      <button class={r.page === 'home' && workFilter.value === 'all' ? 'active' : ''} onClick={() => navigate('all')} title="All work"><Icon name="grid" /><span>All work</span><small>{list.length}</small></button>
      <button class={r.page === 'home' && workFilter.value === 'live' ? 'active' : ''} onClick={() => navigate('live')} title="Live activity"><Icon name="activity" /><span>Live activity</span>{live ? <small>{live}</small> : null}</button>
      <button class={r.page === 'home' && workFilter.value === 'waiting' ? 'active' : ''} onClick={() => navigate('waiting')} title="Needs you"><Icon name="ask-you" /><span>Needs you</span>{waiting ? <small class="attention-count">{waiting}</small> : null}</button>
      <button class={r.page === 'home' && workFilter.value === 'pinned' ? 'active' : ''} onClick={() => navigate('pinned')} title="Pinned work"><Icon name="pin" /><span>Pinned work</span><small>{list.filter((x) => taskMeta.value[x.id]?.pinned).length}</small></button>
      <button class={r.page === "home" && workFilter.value === "archived" ? "active" : ""} onClick={() => navigate("archived")}><Icon name="folder" /><span>Hidden tasks</span></button>
    </nav>
    <div class="sidebar-history"><span class="nav-caption">Recent work</span>
      {list.filter((x) => !taskMeta.value[x.id]?.archived).slice(0, 12).map((x) => <button key={x.id} class={`history-link ${r.page === 'run' && r.id === x.id ? 'active' : ''}`} onClick={() => go({ page: 'run', id: x.id })} title={taskTitle(x)}><SourceIcon source={x.source} /><span>{oneLine(taskTitle(x), 70)}</span>{taskMeta.value[x.id]?.pinned ? <Icon name="pin" size={12} /> : x.live ? <i class="live-indicator" /> : null}</button>)}
      {!list.length ? <p class="sidebar-empty">Your work will appear here.</p> : null}
    </div>
    <footer class="sidebar-footer"><button onClick={() => { sidebarOpen.value = false; settingsSection.value = 'appearance'; settingsOpen.value = true; }} title="Settings"><Icon name="gear" /><span>Settings & connections</span></button><div class="connection-status" role="status"><i class={connected.value && !loadError.value ? 'connected' : ''} /><span>{!connected.value ? 'Reconnecting…' : loadError.value ? 'Could not load work' : 'Glassbox connected'}</span><Icon name="shield" size={13} /></div></footer>
  </>;
  return <div class="workspace-shell"><aside class="workspace-sidebar" aria-label="Glassbox navigation">{contents}</aside>{sidebarOpen.value ? <Dialog label="Navigation" class="navigation-dialog" close={() => { sidebarOpen.value = false; }}><button class="icon-btn nav-close" aria-label="Close navigation" onClick={() => { sidebarOpen.value = false; }}><Icon name="close" /></button>{contents}</Dialog> : null}<div class="workspace-stage">{children}</div></div>;
}

export function MenuButton() { return <button class="icon-btn mobile-menu" aria-label="Open navigation" onClick={() => { sidebarOpen.value = true; }}><Icon name="menu" /></button>; }
