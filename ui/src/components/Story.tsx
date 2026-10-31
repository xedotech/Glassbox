// The story: each request, then what each agent thought and did, in order, with the
// evidence a click away in the inspector. Older requests fold into one line; long text is
// clamped with "Show all"; it follows live work and offers a way back when you scroll up.
import { useLayoutEffect, useRef, useState, useEffect, useMemo } from 'preact/hooks';
import { selected, pick, readingBack, rev, following } from '../state';
import type { RunData } from '../state';
import { Icon, Mark, StateBadge, stepIcon } from '../icons';
import { base, clock, dur, oneLine, plural, stepDuration } from '../format';
import { readable } from './RunView';
import { pendingKeys } from './Steer';
import { steer } from '../steer';
import type { Step } from '../types';
import { signal } from '@preact/signals';

type ActivityFilter = 'all' | 'actions' | 'replies' | 'reasoning' | 'issues';
export const activityFilter = signal<ActivityFilter>('all');
function matchesActivity(s: Step) { const f = activityFilter.value; return f === 'all' || (f === 'actions' ? s.kind === 'tool' : f === 'replies' ? s.kind === 'say' : f === 'reasoning' ? s.kind === 'think' : s.status === 'failed' || s.status === 'blocked'); }

const WINDOW = 200;

// Long text, cut to a few lines with "Show all". When only the start of the text came with
// the run (`more`), "Show all" opens the step in the details panel, which fetches the rest.
export function Clamp({ text, lines, class: cls, more }: { text: string; lines: number; class?: string; more?: () => void }) {
  const [open, setOpen] = useState(false);
  const long = !!more || text.length > lines * 90 || text.split('\n').length > lines;
  return (
    <div class={cls}>
      <div class={`clamp ${open || !long ? '' : 'clamped'}`} style={{ '--lines': lines } as any}>{text}</div>
      {long ? <button class="link-btn" onClick={(e) => { e.stopPropagation(); if (more && !open) more(); else setOpen(!open); }}>{open ? 'Show less' : 'Show all'}</button> : null}
    </div>
  );
}

interface Chapter { key: string; you: Step | null; items: Step[] }

function chapters(c: RunData): Chapter[] {
  const lead = c.agentOrder[0];
  const out: Chapter[] = [];
  let cur: Chapter = { key: 'start', you: null, items: [] };
  const held = pendingKeys(); // shown as a card in the steering bar instead
  for (const s of c.steps) {
    if (!readable(s) || (s.key && held.has(s.key.replace(/^tool:/, '')))) continue;
    if (s.kind === 'you' && s.agent === lead && !s.meta.whileWorking) {
      if (cur.you || cur.items.length) out.push(cur);
      cur = { key: s.id, you: s, items: [] };
    } else if (matchesActivity(s)) cur.items.push(s);
  }
  if (cur.you || cur.items.length) out.push(cur);
  return out;
}

function ItemBody({ s }: { s: Step }) {
  switch (s.kind) {
    case 'think':
      return <div class="think"><span class="think-label">Thought</span><Clamp text={s.text || ''} lines={4} more={s.trimmed ? () => pick(s.id) : undefined} /></div>;
    case 'say':
      return <Clamp class="say" text={s.text || s.title} lines={8} more={s.trimmed ? () => pick(s.id) : undefined} />;
    case 'you':
      return (
        <div class="you-inline">
          <span class="you-label">{s.meta.whileWorking ? 'You, while it worked' : 'You'}</span>
          <Clamp text={s.text || s.title} lines={4} />
        </div>
      );
    case 'compaction': case 'note':
      return <div class={`note-line ${s.status === 'failed' ? 'bad' : ''}`}><Icon name={s.kind} size={14} /><span>{s.title}</span></div>;
    case 'ask-you':
      return (
        <div class="ask">
          <span class="ask-label"><Icon name="ask-you" size={14} />Asked you</span>
          <span>{s.detail || s.title}</span>
          {s.output ? <span class="muted">{oneLine(s.output, 200)}</span> : null}
        </div>
      );
    default: {
      const d = stepDuration(s);
      return (
        <div class="tool-line">
          <Icon name={stepIcon(s)} size={15} class="tool-icon" />
          <span class="tool-title">{s.title}</span>
          {s.detail && s.detail !== s.title && !(s.files.length && s.title.endsWith(base(s.detail))) ? <span class="tool-detail">{oneLine(s.detail, 120)}</span> : null}
          <span class="grow" />
          {d ? <span class="tool-dur mono">{dur(d)}</span> : null}
          <StateBadge state={s.status} />
        </div>
      );
    }
  }
}

function Item({ s }: { s: Step }) {
  const on = selected.value === s.id;
  const clickable = s.kind !== 'compaction';
  return (
    <div data-step={s.id} data-kind={s.kind} data-state={s.status} class={`item item-${s.kind} ${on ? 'on' : ''}`} role="group"
      onClick={() => clickable && pick(s.id)} onKeyDown={(e) => { if (clickable && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(s.id); } }}>
      <ItemBody s={s} />{clickable ? <button class="link-btn evidence-action" onClick={(e) => { e.stopPropagation(); pick(s.id); }}>View evidence</button> : null}
    </div>
  );
}

// Consecutive steps by one agent read as one post under its mark.
function Posts({ c, items }: { c: RunData; items: Step[] }) {
  const posts: Step[][] = [];
  for (const s of items) {
    const last = posts[posts.length - 1];
    if (last && last[0].agent === s.agent && s.kind !== 'you') last.push(s); else posts.push([s]);
  }
  return (
    <>
      {posts.map((p) => {
        const a = c.agents.get(p[0].agent);
        if (p[0].kind === 'you') return p.map((s) => <Item s={s} />);
        return (
          <div class="post" style={{ '--agent': `var(--a${(a ? a.mark : 0) % 8})` } as any}>
            <div class="post-h"><Mark agent={a} size={11} /><b>{a ? a.name : 'Agent'}</b>{a && a.kind === 'helper' && a.role && a.role !== a.name ? <span class="muted">{a.role}</span> : null}<span class="post-t mono">{clock(p[0].t)}</span></div>
            {p.map((s) => <Item s={s} />)}
          </div>
        );
      })}
    </>
  );
}

export function Story({ c }: { c: RunData }) {
  const box = useRef<HTMLDivElement>(null);
  const [stick, setStick] = useState(true);
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [filter, setFilter] = useState('');
  const [searchLimit, setSearchLimit] = useState(100);
  useEffect(() => setSearchLimit(100), [filter, activityFilter.value]);
  const r = rev.value;
  const chs = useMemo(() => chapters(c), [c, r, activityFilter.value, steer.value && steer.value.control.pending.length]);
  const sel = selected.value;
  const selChapter = sel ? chs.find((ch) => ch.you?.id === sel || ch.items.some((s) => s.id === sel)) : null;

  // Keep up with live work while you're at the bottom.
  useLayoutEffect(() => { if (stick && box.current && !filter) box.current.scrollTop = box.current.scrollHeight; }, [r, stick, chs.length, filter]);

  // Bring the picked step into view when it was picked elsewhere (timeline, playback, keys).
  useEffect(() => {
    if (!sel || !box.current) return;
    const el = box.current.querySelector<HTMLElement>(`[data-step="${sel}"]`);
    if (!el) return;
    const b = box.current.getBoundingClientRect(), e = el.getBoundingClientRect();
    if (e.top < b.top + 40 || e.bottom > b.bottom - 20) el.scrollIntoView({ block: 'center', behavior: document.documentElement.dataset.motion === 'reduced' ? 'auto' : 'smooth' });
  }, [sel]);

  const onScroll = () => {
    const el = box.current!;
    const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = fromBottom < 40;
    if (atBottom !== stick) setStick(atBottom);
    const back = fromBottom > 320;
    if (back !== readingBack.value) readingBack.value = back;
  };
  const toLatest = () => { setStick(true); readingBack.value = false; following.value = true; if (box.current) box.current.scrollTop = box.current.scrollHeight; };

  const needle = filter.trim().toLowerCase();
  const matches = needle ? c.steps.filter((s) => readable(s) && matchesActivity(s) && `${s.title} ${s.text || ''} ${s.detail || ''}`.toLowerCase().includes(needle)) : null;

  return (
    <div class="story">
      <div class="activity-filters" role="group" aria-label="Filter activity">{([['all', 'Everything'], ['actions', 'Actions'], ['replies', 'Replies'], ['reasoning', 'Reasoning'], ['issues', 'Issues']] as [ActivityFilter, string][]).map(([key, label]) => <button key={key} class={activityFilter.value === key ? 'on' : ''} aria-pressed={activityFilter.value === key} onClick={() => { activityFilter.value = key; setStick(true); }}>{label}{key === 'issues' ? <small>{c.steps.filter((s) => s.status === 'failed' || s.status === 'blocked').length}</small> : null}</button>)}</div>
      <div class="story-bar">
        <span class="muted small">{plural(chs.filter((ch) => ch.you).length, 'request')} · {plural(c.steps.filter((s) => s.kind === 'tool').length, 'step')}</span>
        <span class="grow" />
        <label class="find">
          <Icon name="lens" size={14} />
          <input data-search value={filter} placeholder="Find in this run" aria-label="Find in this run" onInput={(e) => setFilter((e.target as HTMLInputElement).value)} />
          {filter ? <button class="icon-btn sm" aria-label="Clear" onClick={() => setFilter('')}><Icon name="close" size={12} /></button> : null}
        </label>
      </div>
      <div class="story-scroll" ref={box} onScroll={onScroll}>
        {matches ? (
          <div class="story-inner">
            <p class="muted small">{matches.length ? `Showing ${Math.min(searchLimit, matches.length)} of ${matches.length} matching steps` : 'Nothing in this task matches.'}</p>
            {matches.slice(0, searchLimit).map((s) => <Item key={s.id} s={s} />)}{matches.length > searchLimit ? <button class="btn" onClick={() => setSearchLimit(searchLimit + 100)}>Show more matches</button> : null}
          </div>
        ) : (
          <div class="story-inner">
            {activityFilter.value !== 'all' && !chs.some((ch) => ch.items.length) ? <p class="activity-empty">No {activityFilter.value === 'issues' ? 'failed or blocked actions' : activityFilter.value} recorded in this session.</p> : null}
            {chs.map((ch, i) => {
              const last = i === chs.length - 1;
              const open = last || opened.has(ch.key) || ch === selChapter;
              const tools = ch.items.filter((s) => s.kind === 'tool');
              if (!open) {
                const answer = [...ch.items].reverse().find((s) => s.kind === 'say');
                const fails = tools.filter((s) => s.status === 'failed').length;
                return (
                  <button class="chapter-fold" onClick={() => setOpened(new Set([...opened, ch.key]))}>
                    <span class="fold-h"><span class="eyebrow">You asked</span><span class="muted small">{plural(tools.length, 'step')}{fails ? <span class="bad"> · {fails} failed</span> : null} · {clock(ch.you ? ch.you.t : ch.items[0]?.t)}</span><Icon name="chev" size={14} /></span>
                    <span class="fold-q">{oneLine(ch.you ? ch.you.text || ch.you.title : 'Before your first request', 200)}</span>
                    {answer ? <span class="fold-a">{oneLine(answer.text || answer.title, 180)}</span> : null}
                  </button>
                );
              }
              let limit = limits[ch.key] || WINDOW;
              if (ch === selChapter && sel) { const idx = ch.items.findIndex((s) => s.id === sel); if (idx >= 0 && ch.items.length - idx > limit) limit = ch.items.length - idx + 20; }
              const hidden = Math.max(0, ch.items.length - limit);
              return (
                <div class="chapter">
                  {ch.you ? (
                    <div class="you-head">
                      <Item s={ch.you} />
                      {!last && opened.has(ch.key) ? <button class="link-btn" onClick={() => { const n = new Set(opened); n.delete(ch.key); setOpened(n); }}>Fold</button> : null}
                    </div>
                  ) : null}
                  {hidden ? <button class="btn ghost sm earlier" onClick={() => setLimits({ ...limits, [ch.key]: limit + 300 })}>Show {Math.min(300, hidden)} earlier steps</button> : null}
                  <Posts c={c} items={ch.items.slice(hidden)} />
                </div>
              );
            })}
            {!chs.length ? <p class="muted">Nothing has happened in this run yet.</p> : null}
          </div>
        )}
      </div>
      {!stick && !matches ? <button class="to-latest" onClick={toLatest}>{c.run.live ? <><span class="st-dot" />Jump to live</> : <><Icon name="chevDown" size={14} />Latest</>}</button> : null}
    </div>
  );
}
