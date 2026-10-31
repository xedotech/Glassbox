// One run, Studio layout: top bar with transport, the bin (things being made) on the left,
// the story or the monitor in the middle, the inspector on the right, tracks along the bottom.
import { useEffect, useState } from 'preact/hooks';
import { batch } from '@preact/signals';
import { current, rev, runError, route, go, playhead, playing, speed, following, selected, pick, backToLive, binOpen, inspectorOpen, timelineFolded, readingBack, settingsOpen, artifactOpen } from '../state';
import type { RunData } from '../state';
import { layout } from '../layout';
import { Icon, Logo } from '../icons';
import { SOURCE_LABEL, clock, oneLine, plural } from '../format';
import { Bin } from './Bin';
import { Story } from './Story';
import { Monitor } from './Monitor';
import { Inspector } from './Inspector';
import { Timeline } from './Timeline';
import { Steer } from './Steer';
import { ViewTabs, view, Research, Calls, Direction } from './Views';
import { newAgentOpen } from './TaskDialog';
import type { Step } from '../types';

// Steps a person reads: not model-call bookkeeping, hooks, or thinking that wasn't kept.
export function readable(s: Step) {
  return s.kind !== 'model-call' && s.kind !== 'hook' && !(s.kind === 'think' && s.meta.hidden);
}

// The last readable step at or before time t.
export function stepAt(c: RunData, t: number): Step | null {
  let lo = 0, hi = c.steps.length - 1, i = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if ((c.steps[m].t || 0) <= t) { i = m; lo = m + 1; } else hi = m - 1; }
  for (; i >= 0; i--) if (readable(c.steps[i])) return c.steps[i];
  return null;
}

export function stepNeighbour(dir: 1 | -1): Step | null {
  const c = current.value;
  if (!c) return null;
  const steps = c.steps;
  let i = selected.value ? steps.findIndex((s) => s.id === selected.value) : (dir > 0 ? -1 : steps.length);
  for (i += dir; i >= 0 && i < steps.length; i += dir) if (readable(steps[i])) return steps[i];
  return null;
}

export function titleOf(c: RunData) { return c.run.title || c.run.aiTitle || oneLine(c.run.firstPrompt, 90) || 'Untitled run'; }

const SPEEDS = [4, 8, 16, 32];

// Replay: the playhead moves through the run at 4–32× and every view follows it.
export function usePlayback() {
  useEffect(() => {
    if (!playing.value) return;
    const c = current.value;
    if (!c) { playing.value = false; return; }
    const [lo, hi] = c.range;
    if (playhead.value == null || playhead.value >= hi) playhead.value = lo;
    following.value = false;
    // Advance in squeezed time: busy stretches play at the chosen speed, idle gaps pass quickly.
    const tm = c.timemap;
    let v = tm.v(playhead.value);
    let last = performance.now(), painted = last, raf = 0;
    const tick = (now: number) => {
      if (document.hidden) { last = now; raf = requestAnimationFrame(tick); return; }
      // The UI needs a readable replay, not a full application redraw at 120 Hz.
      if (now - painted < 80) { raf = requestAnimationFrame(tick); return; }
      painted = now;
      v = Math.min(tm.total, v + (now - last) * speed.value);
      last = now;
      const t = Math.min(hi, tm.t(v));
      const s = stepAt(c, t);
      batch(() => { playhead.value = t; if (s && s.id !== selected.value) selected.value = s.id; });
      if (v >= tm.total) { playing.value = false; if (c.run.live) backToLive(); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing.value]);
}

function TopBar({ c }: { c: RunData }) {
  const [lo, hi] = c.range;
  const L = layout.value;
  const at = playhead.value ?? hi;
  const agents = c.agentOrder.length;
  const atLive = following.value && playhead.value == null;
  return (
    <header class="topbar">
      <button class="brand brand-btn" onClick={() => go({ page: 'home' })} title="All runs"><Logo /><b>GLASSBOX</b></button>
      <span class="crumb-sep">/</span>
      <span class="run-title" title={titleOf(c)}>{titleOf(c)}</span>
      <span class="run-meta mono">{SOURCE_LABEL[c.run.source]} · {plural(agents, 'agent')}</span>
      <span class="grow" />
      <span class="transport" role="group" aria-label="Playback">
        <button class="tbtn" aria-label="Previous step" title="Previous step (←)" onClick={() => { const s = stepNeighbour(-1); if (s) pick(s.id); }}><Icon name="prev" size={14} /></button>
        <button class="tbtn tbtn-main" aria-label={playing.value ? 'Pause' : 'Play'} title={playing.value ? 'Pause (Space)' : 'Play the run back (Space)'} onClick={() => { playing.value = !playing.value; }}><Icon name={playing.value ? 'pause' : 'play'} size={14} /></button>
        <button class="tbtn" aria-label="Next step" title="Next step (→)" onClick={() => { const s = stepNeighbour(1); if (s) pick(s.id); }}><Icon name="next" size={14} /></button>
      </span>
      <span class="clock mono" title={`Started ${clock(lo)}`}>{clock(at)}<span class="clock-end"> / {clock(hi)}</span></span>
      <button class="tbtn tbtn-text mono" title="Playback speed" onClick={() => { speed.value = SPEEDS[(SPEEDS.indexOf(speed.value) + 1) % SPEEDS.length]; }}>{speed.value}×</button>
      {c.run.live && !atLive ? <button class="live-btn" onClick={backToLive}><span class="st-dot" />Jump to live</button> : null}
      {c.run.live && atLive ? <span class="live-tag"><span class="st-dot" />Live</span> : null}
      <span class="panel-toggles">
        <button class={`icon-btn ${L.binShown ? 'on' : ''}`} title="Things being made ( [ )" aria-label="Show or hide things being made" aria-pressed={L.binShown} onClick={() => { binOpen.value = !L.binShown; }}><Icon name="leftPanel" /></button>
        <button class={`icon-btn ${!L.folded ? 'on' : ''}`} title="Timeline ( T )" aria-label="Show or fold the timeline" aria-pressed={!L.folded} onClick={() => { readingBack.value = false; timelineFolded.value = !L.folded; }}><Icon name="bottomPanel" /></button>
        <button class={`icon-btn ${L.inspShown ? 'on' : ''}`} title="Details ( ] )" aria-label="Show or hide details" aria-pressed={L.inspShown} onClick={() => { inspectorOpen.value = !L.inspShown; }}><Icon name="rightPanel" /></button>
      </span>
      <button class="icon-btn" title="Start an agent" aria-label="Start an agent" onClick={() => { newAgentOpen.value = true; }}><Icon name="spawn-agent" /></button>
      <button class="icon-btn" title="Appearance and live control" aria-label="Appearance and live control" onClick={() => { settingsOpen.value = !settingsOpen.value; }}><Icon name="gear" /></button>
    </header>
  );
}

export function RunView() {
  rev.value; // redraw on every live change
  usePlayback();
  const c = current.value;
  const L = layout.value;
  const [, tick] = useState(0);
  // While a run is live, its end keeps moving: refresh the clock once a second.
  useEffect(() => { if (!c || !c.run.live) return; const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, [c && c.run.live]);
  useEffect(() => { if (c) document.title = `${titleOf(c)} · Glassbox`; }, [c && titleOf(c)]);

  if (runError.value) {
    return (
      <div class="center-msg">
        <p>{runError.value}</p>
        <button class="btn" onClick={() => go({ page: 'home' })}><Icon name="back" />All runs</button>
      </div>
    );
  }
  if (!c || (route.value.page === 'run' && c.run.id !== route.value.id)) return <div class="center-msg"><span class="spinner" aria-label="Opening the run" /></div>;

  return (
    <div class="run" style={{ gridTemplateColumns: L.cols, gridTemplateRows: `48px minmax(0, 1fr) ${L.tlH}px`, '--tl-h': `${L.tlH}px` } as any}>
      <TopBar c={c} />
      {L.binShown ? <aside class={`bin ${L.binFloats ? 'floating' : ''}`} style={L.binFloats ? { width: `${L.binW}px` } : undefined} aria-label="Things being made"><Bin c={c} /></aside> : null}
      <section class="middle" aria-label={artifactOpen.value ? 'Monitor' : 'Story'}>
        <div class="middle-main">{artifactOpen.value && c.artifacts.get(artifactOpen.value) ? <Monitor c={c} a={c.artifacts.get(artifactOpen.value)!} /> : (
          <div class="view-wrap"><ViewTabs c={c} />{view.value === 'research' ? <Research c={c} /> : view.value === 'calls' ? <Calls c={c} /> : view.value === 'direction' ? <Direction c={c} /> : <Story c={c} />}</div>
        )}</div>
        <Steer c={c} />
      </section>
      {L.inspShown ? <aside class={`inspector ${L.inspFloats ? 'floating' : ''}`} style={L.inspFloats ? { width: `${L.inspW}px` } : undefined} aria-label="Details"><Inspector c={c} /></aside> : null}
      <section class={`timeline ${L.folded ? 'folded' : ''}`} aria-label="Timeline"><Timeline c={c} folded={L.folded} /></section>
      {(L.binFloats || (L.inspFloats && inspectorOpen.value)) ? <div class="scrim" onClick={() => { if (L.binFloats) binOpen.value = false; if (L.inspFloats) inspectorOpen.value = false; }} /> : null}
    </div>
  );
}
