// Tracks along the bottom: you, thoughts, each agent, model calls, and the things being made
// as version tiles. A playhead you can drag; Ctrl+wheel zooms, Shift+wheel pans, double-click
// the ruler to see the whole run. Blocks closer than a pixel merge, so long runs stay light.
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import { playhead, selected, pick, rev, artifactOpen, following, timelineFolded, readingBack, playing, previewUrl } from '../state';
import type { RunData } from '../state';
import { Icon, Mark, StateBadge, agentColor } from '../icons';
import { clock, hm, oneLine, plural } from '../format';
import { gapLabel } from '../timemap';
import { stepAt, readable } from './RunView';
import type { Agent, Artifact, Step } from '../types';

const LABEL = 156;
const RIGHT = 14;
const MAX_HELPER_TRACKS = 6;
const TICKS = [1e3, 2e3, 5e3, 1e4, 15e3, 3e4, 6e4, 12e4, 3e5, 6e5, 9e5, 18e5, 36e5, 72e5, 108e5, 216e5, 432e5, 864e5];

interface Block { x: number; w: number; cls: string; color?: string; title: string; step: string | null; text?: string; n: number }

function merge(list: Block[]): Block[] {
  list.sort((a, b) => a.x - b.x);
  const out: Block[] = [];
  for (const b of list) {
    const l = out[out.length - 1];
    if (l && b.x <= l.x + l.w + 1 && l.cls === b.cls && l.color === b.color) {
      l.w = Math.max(l.w, b.x + b.w - l.x); l.n += b.n; l.title = `${l.n} steps`; l.text = undefined;
      if (b.step === selected.value) l.step = b.step;
    } else out.push({ ...b });
  }
  return out;
}

function blockCls(s: Step) { return `blk st-${s.status}${s.id === selected.value ? ' on' : ''}`; }

export function Timeline({ c, folded }: { c: RunData; folded: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(900);
  const [view, setView] = useState<[number, number] | null>(null);
  const [allHelpers, setAllHelpers] = useState(false);
  const drag = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el); setW(el.clientWidth);
    return () => ro.disconnect();
  }, [folded]);

  const r = rev.value;
  const [lo, hi] = c.range;
  // Positions are in squeezed time (timemap.ts): idle stretches take a fixed short width.
  const tm = c.timemap;
  const total = tm.total;
  const v0 = view ? view[0] : 0, v1 = view ? view[1] : total;
  const span = Math.max(1000, v1 - v0);
  const plotW = Math.max(60, w - LABEL - RIGHT);
  const xv = (v: number) => LABEL + ((v - v0) / span) * plotW;
  const x = (t: number) => xv(tm.v(t));
  const tAt = (px: number) => tm.t(v0 + ((px - LABEL) / plotW) * span);
  const at = playhead.value ?? hi;
  const sel = selected.value;

  const data = useMemo(() => {
    const lead = c.agentOrder[0];
    const byAgent = new Map<string, Step[]>();
    for (const s of c.steps) { if (!byAgent.has(s.agent)) byAgent.set(s.agent, []); byAgent.get(s.agent)!.push(s); }
    const helpers = c.agentOrder.slice(1).map((id) => c.agents.get(id)!).filter(Boolean)
      .sort((a, b) => (byAgent.get(b.id)?.length || 0) - (byAgent.get(a.id)?.length || 0));
    const arts = [...c.artifacts.values()].filter((a) => a.versions.some((v) => !v.before)).sort((a, b) => b.versions.length - a.versions.length);
    return { lead, byAgent, helpers, arts };
  }, [c, r]);

  const tLo = tm.t(v0), tHi = tm.t(v1);
  const inView = (s: Step) => s.t != null && (s.end || s.t) >= tLo && s.t <= tHi;

  function agentBlocks(steps: Step[] | undefined, color: string): Block[] {
    const out: Block[] = [];
    for (const s of steps || []) {
      if (!inView(s) || !(s.kind === 'tool' || s.kind === 'ask-you' || s.kind === 'say' || s.kind === 'note')) continue;
      const x0 = x(s.t!), x1 = x(s.end && s.end > s.t! ? s.end : s.t!);
      const thin = s.kind === 'say' || s.kind === 'note';
      out.push({ x: x0, w: Math.max(thin ? 2 : 3, x1 - x0), cls: `${blockCls(s)}${thin ? ' thin' : ''}`, color, title: `${clock(s.t)} · ${s.title}`, step: s.id, n: 1 });
    }
    return merge(out);
  }

  // ---------- rows ----------
  const rows: { key: string; label: JSX.Element; cls: string; blocks?: Block[]; tiles?: { a: Artifact }; diamonds?: Step[]; ticks?: Block[] }[] = [];
  const you = c.steps.filter((s) => s.kind === 'you' && inView(s));
  rows.push({ key: 'you', cls: 'row-you', label: <span class="trk-name muted">You</span>, diamonds: you });

  const thoughts: Block[] = [];
  for (const [agent, steps] of data.byAgent) {
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (s.kind !== 'think' || !inView(s)) continue;
      let end = s.t!;
      for (let j = i + 1; j < steps.length; j++) if (steps[j].kind !== 'model-call' && steps[j].t) { end = steps[j].t!; break; }
      const x0 = x(s.t!);
      thoughts.push({ x: x0, w: Math.max(4, Math.min(x(end) - x0, 240)), cls: `blk thought${s.meta.hidden ? ' hidden' : ''}${s.id === sel ? ' on' : ''}${agent !== data.lead ? ' helper' : ''}`, title: s.meta.hidden ? 'Thought privately: the text was not kept' : oneLine(s.text || s.title, 200), text: s.meta.hidden ? undefined : oneLine(s.text || s.title, 80), step: s.id, n: 1 });
    }
  }
  rows.push({ key: 'thoughts', cls: 'row-thoughts', label: <span class="trk-name thought-name">Thoughts</span>, blocks: merge(thoughts) });

  const agentRow = (a: Agent) => {
    const color = agentColor(a.mark);
    rows.push({
      key: a.id, cls: 'row-agent',
      label: (
        <span class="trk-agent" title={a.doing && a.state === 'working' ? `Now: ${a.doing}` : a.task || ''}>
          <Mark agent={a} size={11} /><span class="trk-name">{a.name}</span><StateBadge state={a.state} />
          {a.doing && a.state === 'working' ? <span class="trk-doing">{a.doing}</span> : null}
        </span>
      ),
      blocks: agentBlocks(data.byAgent.get(a.id), color),
    });
  };
  if (c.agents.get(data.lead)) agentRow(c.agents.get(data.lead)!);
  const showAll = allHelpers || data.helpers.length <= MAX_HELPER_TRACKS;
  const shownHelpers = showAll ? data.helpers : data.helpers.slice(0, MAX_HELPER_TRACKS - 1);
  shownHelpers.sort((a, b) => a.mark - b.mark).forEach(agentRow);
  if (!showAll) {
    const rest = data.helpers.slice(MAX_HELPER_TRACKS - 1);
    const steps = rest.flatMap((a) => data.byAgent.get(a.id) || []);
    rows.push({ key: 'more', cls: 'row-agent row-more', label: <button class="trk-more" onClick={() => setAllHelpers(true)}><Icon name="chevDown" size={12} />{plural(rest.length, 'more helper')}</button>, blocks: agentBlocks(steps, 'var(--faint)') });
  } else if (allHelpers && data.helpers.length > MAX_HELPER_TRACKS) {
    rows.push({ key: 'fewer', cls: 'row-agent row-more', label: <button class="trk-more" onClick={() => setAllHelpers(false)}><Icon name="chevUp" size={12} />Fewer helpers</button> });
  }

  const ticks: Block[] = [];
  for (const s of c.steps) if (s.kind === 'model-call' && inView(s)) { const a = c.agents.get(s.agent); ticks.push({ x: x(s.t!), w: 2, cls: `tick${s.id === sel ? ' on' : ''}`, color: agentColor(a ? a.mark : 0), title: `${clock(s.t)} · ${s.title}`, step: s.id, n: 1 }); }
  rows.push({ key: 'calls', cls: 'row-calls', label: <span class="trk-name muted">Model calls</span>, ticks: merge(ticks) });

  for (const a of data.arts.slice(0, 3)) rows.push({ key: a.id, cls: `row-art${artifactOpen.value === a.id ? ' on' : ''}`, label: <button class="trk-art mono" title={a.path} onClick={() => { artifactOpen.value = artifactOpen.value === a.id ? null : a.id; }}>{a.name}</button>, tiles: { a } });

  // ---------- ruler: ticks inside busy stretches, a marked break for each squeezed gap ----------
  const pxPerMs = plotW / span;
  const step = TICKS.find((s) => s * pxPerMs >= 90) || TICKS[TICKS.length - 1];
  const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const marks: { x: number; label: string }[] = [];
  let lastX = -1e9, lastDay = '';
  for (const s of tm.stretches()) {
    if (s.b < tLo || s.a > tHi) continue;
    for (let t = Math.ceil(Math.max(s.a, tLo) / step) * step; t <= Math.min(s.b, tHi); t += step) {
      const px = x(t);
      if (px < LABEL || px > LABEL + plotW || px - lastX < 70) continue;
      const d = day(t);
      const label = step >= 864e5 ? d : `${d !== lastDay && lastDay ? d + ' ' : ''}${step < 6e4 ? clock(t) : hm(t)}`;
      marks.push({ x: px, label }); lastX = px; lastDay = d;
    }
  }
  const gaps = tm.gaps().filter((g) => g.v1 >= v0 && g.v0 <= v1).map((g) => ({ x0: xv(g.v0), x1: xv(g.v1), ms: g.b - g.a }));

  // ---------- interaction ----------
  const seek = (clientX: number) => {
    const rect = ref.current!.getBoundingClientRect();
    const px = clientX - rect.left;
    if (px < LABEL) return;
    const t = Math.max(lo, Math.min(hi, tAt(px)));
    const s = stepAt(c, t);
    playing.value = false;
    following.value = false;
    playhead.value = t;
    selected.value = s ? s.id : null;
  };
  const onDown = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    drag.current = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    seek(e.clientX);
  };
  const onMove = (e: PointerEvent) => { if (drag.current) seek(e.clientX); };
  const onUp = () => { drag.current = false; };
  const onWheel = (e: WheelEvent) => {
    const rect = ref.current!.getBoundingClientRect();
    const px = e.clientX - rect.left;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const vc = v0 + ((Math.max(LABEL, px) - LABEL) / plotW) * span;
      const ns = Math.min(total * 1.02, Math.max(2000, span * Math.exp(e.deltaY * 0.0025)));
      const f = (vc - v0) / span;
      let a = vc - f * ns, b = a + ns;
      if (a < 0) { b -= a; a = 0; }
      if (b > total) { a -= b - total; b = total; }
      setView(ns >= total ? null : [Math.max(0, a), Math.min(total, b)]);
    } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      if (!view) return;
      e.preventDefault();
      const d = ((e.shiftKey ? e.deltaY : e.deltaX) / plotW) * span;
      let a = v0 + d, b = v1 + d;
      if (a < 0) { b -= a; a = 0; }
      if (b > total) { a -= b - total; b = total; }
      setView([a, b]);
    }
  };

  if (folded) {
    // The folded strip: where the playhead is in the whole run, and how busy each part was.
    const buckets = new Array(Math.max(1, Math.floor(plotW / 4))).fill(0);
    for (const s of c.steps) if (s.t && readable(s)) { const i = Math.floor((tm.v(s.t) / total) * (buckets.length - 1)); if (i >= 0 && i < buckets.length) buckets[i]++; }
    const max = Math.max(1, ...buckets);
    return (
      <div class="tl tl-folded" ref={ref} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}>
        <button class="trk-more fold-open" onClick={() => { readingBack.value = false; timelineFolded.value = false; }} title="Open the timeline (T)"><Icon name="chevUp" size={12} />Timeline</button>
        <div class="density" style={{ left: `${LABEL}px`, width: `${plotW}px` }}>
          {buckets.map((n) => <span style={{ height: `${n ? 3 + (n / max) * 17 : 0}px` }} />)}
        </div>
        <div class="playhead" style={{ left: `${LABEL + (tm.v(at) / total) * plotW}px` }} />
      </div>
    );
  }

  return (
    <div class="tl" ref={ref} onWheel={onWheel}>
      <div class="ruler" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onDblClick={() => setView(null)} title="Drag to move the playhead. Double-click to see the whole run.">
        <span class="ruler-label">{view ? <button class="link-btn" onClick={() => setView(null)}>Whole run</button> : 'tracks'}</span>
        {marks.map((m) => <span class="ruler-tick mono" style={{ left: `${m.x}px` }}>{m.label}</span>)}
        {gaps.map((g) => (g.x1 - g.x0 > 56 ? <span class="gap-label" style={{ left: `${(g.x0 + g.x1) / 2}px` }}>{gapLabel(g.ms)}</span> : null))}
      </div>
      {gaps.map((g) => <div class="gap-band" style={{ left: `${Math.max(LABEL, g.x0)}px`, width: `${Math.max(3, g.x1 - Math.max(LABEL, g.x0))}px` }} title={gapLabel(g.ms)} />)}
      <div class="tracks" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}>
        {rows.map((row) => (
          <div class={`trk ${row.cls}`}>
            <div class="trk-label">{row.label}</div>
            <div class="trk-plot">
              {row.blocks ? row.blocks.map((b) => (
                <button tabIndex={-1} class={b.cls} title={b.title} style={{ left: `${b.x - LABEL}px`, width: `${b.w}px`, background: b.color }} onClick={(e) => { e.stopPropagation(); if (b.step) pick(b.step); }} onPointerDown={(e) => e.stopPropagation()}>
                  {b.text && b.w > 46 ? <span>{b.text}</span> : null}
                </button>
              )) : null}
              {row.ticks ? row.ticks.map((b) => <button tabIndex={-1} class={b.cls} title={b.title} style={{ left: `${b.x - LABEL}px`, width: `${b.w}px`, background: b.color }} onClick={(e) => { e.stopPropagation(); if (b.step) pick(b.step); }} onPointerDown={(e) => e.stopPropagation()} />) : null}
              {row.diamonds ? row.diamonds.map((s, i) => {
                const px = x(s.t!) - LABEL;
                const next = row.diamonds![i + 1];
                const room = (next ? x(next.t!) - LABEL : plotW) - px;
                return (
                  <button tabIndex={-1} class={`you-mark${s.id === sel ? ' on' : ''}`} style={{ left: `${px}px` }} title={`${clock(s.t)} · ${oneLine(s.text || s.title, 200)}`} onClick={(e) => { e.stopPropagation(); pick(s.id); }} onPointerDown={(e) => e.stopPropagation()}>
                    <span class="diamond" />{room > 120 ? <span class="you-text">“{oneLine(s.text || s.title, Math.floor(room / 7))}”</span> : null}
                  </button>
                );
              }) : null}
              {row.tiles ? (() => {
                const art = row.tiles!.a;
                const pic = art.kind === 'svg' || art.kind === 'image' || art.kind === 'page-shot';
                return art.versions.map((v, idx) => ({ v, idx })).filter(({ v }) => !v.before && v.t && v.t >= tLo && v.t <= tHi).map(({ v, idx }) => {
                  const url = pic && v.status === 'done' ? previewUrl(c.run.id, art, idx) : null;
                  return (
                    <button tabIndex={-1} class={`vtile st-${v.status}${v.step && v.step === sel ? ' on' : ''}${url ? ' pic-tile' : ''}`} style={{ left: `${x(v.t!) - LABEL - (url ? 20 : 13)}px` }} title={`${art.name} v${v.n} · ${clock(v.t)}`} onClick={(e) => { e.stopPropagation(); artifactOpen.value = art.id; if (v.step) pick(v.step, false); }} onPointerDown={(e) => e.stopPropagation()}>
                      {url ? <img src={url} alt="" loading="lazy" draggable={false} /> : <span class="mono">{v.status === 'failed' || v.status === 'blocked' ? '×' : `v${v.n}`}</span>}
                    </button>
                  );
                });
              })() : null}
            </div>
          </div>
        ))}
      </div>
      {at >= tLo && at <= tHi ? (
        <>
          <div class="playhead" style={{ left: `${x(at)}px` }} />
          <div class="playhead-cap" style={{ left: `${x(at) - 6}px` }} />
        </>
      ) : null}
    </div>
  );
}
