import { useEffect } from 'preact/hooks';
import { effect } from '@preact/signals';
import { settings, route, runs, connected, loadRuns, openRun, applyDelta, prefs, loadPrefs, current, go, selected, binOpen, inspectorOpen, timelineFolded, playing, settingsOpen, backToLive, pick, readingBack, artifactOpen } from '../state';
import { stream } from '../api';
import { layout } from '../layout';
import { Home } from './WorkHome';
import { stepNeighbour } from './RunView';
import { Workspace } from './Workspace';
import { Shell } from './Shell';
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
  if (document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') {
    if (settingsOpen.value) { settingsOpen.value = false; return; }
    if (newAgentOpen.value) { newAgentOpen.value = false; return; }
    if (typing(e.target)) { (e.target as HTMLElement).blur(); return; }
    const L = layout.value;
    if (L.binFloats) { binOpen.value = false; return; }
    if (L.inspFloats && inspectorOpen.value) { inspectorOpen.value = false; return; }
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
  const L = layout.value;
  if (e.key === '[') { e.preventDefault(); binOpen.value = !L.binShown; }
  else if (e.key === ']') { e.preventDefault(); inspectorOpen.value = !L.inspShown; }
  else if (e.key === 't' || e.key === 'T') { e.preventDefault(); readingBack.value = false; timelineFolded.value = !L.folded; }
  else if (e.key === ' ') { e.preventDefault(); playing.value = !playing.value; }
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); const s = stepNeighbour(e.key === 'ArrowRight' ? 1 : -1); if (s) pick(s.id); }
}

export function App() {
  useEffect(() => {
    loadPrefs();
    loadRuns();
    window.addEventListener('keydown', onKey);
    const stop = stream({
      runs: (d) => { runs.value = d.runs; },
      delta: (d) => applyDelta(d.id, d.d),
      settings: (d) => { if (d && d.ui) prefs.value = { ...prefs.value, ...d.ui }; if (d) { settings.value = { ...(settings.value || {}), ...d } as any; onSettings(d); } },
      control: onControl,
      live: onLive,
      launch: onLaunch,
    }, (up) => {
      // After a reconnect, catch up on anything missed.
      if (up && !connected.value) { loadRuns(); if (route.value.page === 'run') openRun(route.value.id); }
      connected.value = up;
    });
    return () => { stop(); window.removeEventListener('keydown', onKey); };
  }, []);

  const r = route.value;
  useEffect(() => { if (r.page === 'run') { openRun(r.id); loadSteer(r.id); } else { current.value = null; steer.value = null; document.title = 'Glassbox'; } }, [r.page === 'run' ? r.id : '']);

  return (
    <div class="app">
      <Shell>{r.page === 'home' ? <Home /> : <Workspace />}</Shell>
      {settingsOpen.value ? <Settings /> : null}
      {newAgentOpen.value ? <NewAgent /> : null}
      {!connected.value ? <div class="offline" role="status">Lost touch with Glassbox. Trying again…</div> : null}
    </div>
  );
}

export { go };
