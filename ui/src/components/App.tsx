import { useEffect } from 'preact/hooks';
import { effect } from '@preact/signals';
import { settings, route, runs, connected, loadRuns, openRun, applyDelta, prefs, loadPrefs, current, go, selected, inspectorOpen, timelineFolded, playing, settingsOpen, backToLive, pick, readingBack, artifactOpen } from '../state';
import { notifyAttention } from '../notifications';
import { stream } from '../api';
import { Home } from './WorkHome';
import { stepNeighbour } from './RunView';
import { Workspace, activeTab } from './Workspace';
import { TranscriptSearch, transcriptSearchOpen, searchTarget } from './TranscriptSearch';
import { Shell } from './Shell';
import { paletteOpen, workspaceError } from '../workspace-tools';
import { CommandPalette } from './CommandPalette';
import { Settings } from './Settings';
import { NewAgent, newAgentOpen } from './TaskDialog';
import { onControl, onLive, onLaunch, onSettings, loadSteer, steer } from '../steer';
import type { Prefs } from '../types';

// Appearance: resolved onto <html> so every part of the page follows it.
const dark = window.matchMedia('(prefers-color-scheme: dark)');
function applyPrefs(p: Prefs) {
  const el = document.documentElement;
  el.dataset.theme = p.theme === 'system' ? (dark.matches ? 'dark' : 'light') : p.theme;
  el.dataset.accent = p.accent;
  el.dataset.text = p.textSize;
  el.dataset.density = p.density;
  el.dataset.motion = p.motion;
}
dark.addEventListener('change', () => applyPrefs(prefs.value));
effect(() => applyPrefs(prefs.value));

// Shortcuts never fire while you're typing.
function typing(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}

function onKey(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    if (!document.querySelector('dialog[open]') || paletteOpen.value) { e.preventDefault(); paletteOpen.value = !paletteOpen.value; }
    return;
  }
  if (document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') {
    if (settingsOpen.value) { settingsOpen.value = false; return; }
    if (newAgentOpen.value) { newAgentOpen.value = false; return; }
    if (typing(e.target)) { (e.target as HTMLElement).blur(); return; }
    if (inspectorOpen.value) { inspectorOpen.value = false; return; }
    if (artifactOpen.value) { artifactOpen.value = null; return; }
    if (selected.value) { backToLive(); return; }
    return;
  }
  if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
  if ((e.key === ' ' || e.key.startsWith('Arrow')) && (e.target as HTMLElement | null)?.closest('button, a, [role="button"], [role="tab"]')) return;
  if (e.key.toLowerCase() === 'n') { e.preventDefault(); newAgentOpen.value = true; return; }
  const inRun = route.value.page === 'run' && !!current.value;
  if (e.key === '/') { e.preventDefault(); const box = document.querySelector<HTMLInputElement>('[data-search]'); box?.focus(); box?.select(); return; }
  if (!inRun) return;
  if (e.key === '[') { e.preventDefault(); activeTab.value = 'results'; artifactOpen.value = null; }
  else if (e.key === ']') { e.preventDefault(); inspectorOpen.value = !inspectorOpen.value; }
  else if (e.key === 't' || e.key === 'T') { e.preventDefault(); readingBack.value = false; timelineFolded.value = timelineFolded.value === false; if (timelineFolded.value) playing.value = false; }
  else if (e.key === ' ') { e.preventDefault(); if (!playing.value) timelineFolded.value = false; playing.value = !playing.value; }
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); const s = stepNeighbour(e.key === 'ArrowRight' ? 1 : -1); if (s) pick(s.id); }
}

export function App() {
  useEffect(() => {
    loadPrefs();
    loadRuns();
    window.addEventListener('keydown', onKey);
    const stop = stream({
      runs: (d) => { notifyAttention(d.runs); runs.value = d.runs; },
      delta: (d) => applyDelta(d.id, d.d),
      settings: (d) => { if (d && d.ui) prefs.value = { ...prefs.value, ...d.ui }; if (d) { settings.value = { ...(settings.value || {}), ...d } as any; onSettings(d); } },
      control: onControl,
      live: onLive,
      launch: onLaunch,
    }, (up) => {
      // After a reconnect, catch up on anything missed.
      if (up && !connected.value) { loadRuns(); if (route.value.page === 'run') { openRun(route.value.id); loadSteer(route.value.id); } }
      connected.value = up;
    });
    return () => { stop(); window.removeEventListener('keydown', onKey); };
  }, []);

  useEffect(() => { const target = searchTarget.value; if (target && current.value?.run.id === target.run) { pick(target.step); searchTarget.value = null; } }, [current.value, searchTarget.value]);
  const r = route.value;
  useEffect(() => { if (r.page === 'run') { openRun(r.id); loadSteer(r.id); } else { current.value = null; steer.value = null; document.title = 'Glassbox'; } }, [r.page === 'run' ? r.id : '']);

  return (
    <div class="app"><a class="skip-link" href="#task-content" onClick={(e) => { e.preventDefault(); document.querySelector<HTMLElement>("main")?.focus(); }}>Skip to work</a>
      <Shell>{r.page === 'home' ? <Home /> : <Workspace />}</Shell>
      {settingsOpen.value ? <Settings /> : null}
      {newAgentOpen.value ? <NewAgent /> : null}
      {paletteOpen.value ? <CommandPalette /> : null}{transcriptSearchOpen.value ? <TranscriptSearch /> : null}
      {workspaceError.value ? <div class="workspace-save-error" role="alert"><span>{workspaceError.value}</span><button class="icon-btn" aria-label="Dismiss workspace error" onClick={() => { workspaceError.value = null; }}>×</button></div> : null}
      {!connected.value ? <div class="offline" role="status">Lost touch with Glassbox. Trying again…</div> : null}
    </div>
  );
}

export { go };
