// The shared icon and agent language (docs/design/Language.dc.html): one icon per kind of
// step, everywhere; one mark and colour per agent for the whole run; five states.
import type { JSX } from 'preact';
import type { Agent, State, Step } from './types';
import { STATE_LABEL } from './format';

const P: Record<string, JSX.Element> = {
  pin: <><path d="M8 3h8l-1 6 4 4H5l4-4zM12 13v8" /></>,
  download: <><path d="M12 3v12M7 10l5 5 5-5M4 16v5h16v-5" /></>,
  list: <><path d="M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1" /></>,
  copy: <><rect x="8" y="8" width="13" height="13" rx="2" /><path d="M16 8V3H3v13h5" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  grid: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
  activity: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  refresh: <><path d="M20 10a8 8 0 1 0-1 7M20 4v6h-6" /></>,
  shield: <><path d="M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6zM8 12l3 3 5-6" /></>,
  check: <path d="M5 12l4 4L19 6" />,
  'arrow-right': <path d="M4 12h16M14 6l6 6-6 6" />,
  'arrow-up-right': <path d="M6 18L18 6M6 6h12v12" />,
  spark: <><path d="M12 3l2.7 6.3L21 12l-6.3 2.7L12 21l-2.7-6.3L3 12l6.3-2.7zM20 2v4M18 4h4" /></>,
  think: <path d="M12 3a6 6 0 0 0-3.5 10.9V17h7v-3.1A6 6 0 0 0 12 3zM9.5 20h5" />,
  say: <path d="M4 5h16v11H9l-5 4z" />,
  you: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></>,
  'ask-you': <path d="M7 11V6a1.5 1.5 0 0 1 3 0v4M10 10V4.5a1.5 1.5 0 0 1 3 0V10M13 10V5.5a1.5 1.5 0 0 1 3 0V12M16 9.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-12.6 4.2L4 15a1.6 1.6 0 0 1 2.4-2l1.6 1.6" />,
  plan: <path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18h2" />,
  'model-call': <path d="M3 12h4l2.5-6 5 12 2.5-6h4" />,
  command: <><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M7 10l3 2.5L7 15M12.5 15h4" /></>,
  edit: <><path d="M4 20l4-1 11-11-3-3L5 16z" /><path d="M14 7l3 3" /></>,
  read: <><path d="M6 3h8l4 4v14H6z" /><path d="M9 11h6M9 15h6" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.3-4.3" /></>,
  web: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18" /></>,
  'image-gen': <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 15l3.5-3.5 3 3 2-2 3.5 3.5" /><path d="M16.5 3v3M15 4.5h3" /></>,
  'image-view': <><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="12" cy="12" r="3" /></>,
  'spawn-agent': <><circle cx="6" cy="6" r="2.5" /><circle cx="18" cy="6" r="2.5" /><circle cx="18" cy="18" r="2.5" /><path d="M8.5 6h7M6 8.5v4a5.5 5.5 0 0 0 5.5 5.5h4" /></>,
  'message-agent': <><circle cx="4.5" cy="12" r="2" /><circle cx="19.5" cy="12" r="2" /><path d="M7 12h9M13.5 9l3 3-3 3" /></>,
  compaction: <path d="M4 8l8-4 8 4-8 4zM4 12l8 4 8-4M4 16l8 4 8-4" />,
  files: <path d="M3 7h6l2 2h10v10H3z" />,
  hook: <><path d="M6 4v8a6 6 0 0 0 12 0v-1" /><path d="M15 13.5L18 11l3 2.5" /></>,
  mcp: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M9 9h6v6H9z" /></>,
  note: <><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16v.5" /></>,
  other: <><circle cx="6" cy="12" r="1.3" /><circle cx="12" cy="12" r="1.3" /><circle cx="18" cy="12" r="1.3" /></>,
  // interface icons
  play: <path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none" />,
  pause: <path d="M7 4h3.5v16H7zM13.5 4H17v16h-3.5z" fill="currentColor" stroke="none" />,
  prev: <path d="M6 5v14M18 5l-9 7 9 7z" fill="currentColor" />,
  next: <path d="M18 5v14M6 5l9 7-9 7z" fill="currentColor" />,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" /></>,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  chev: <path d="M9 6l6 6-6 6" />,
  chevDown: <path d="M6 9l6 6 6-6" />,
  chevUp: <path d="M6 15l6-6 6 6" />,
  back: <path d="M15 6l-6 6 6 6" />,
  leftPanel: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></>,
  rightPanel: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></>,
  bottomPanel: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 14h18" /></>,
  folder: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />,
  code: <path d="M8 7l-5 5 5 5M16 7l5 5-5 5" />,
  warn: <><path d="M12 3l9.5 17h-19z" /><path d="M12 10v4M12 17v.5" /></>,
  lens: <><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.3-4.3" /></>,
};

export function Icon({ name, size = 16, class: cls }: { name: string; size?: number; class?: string }) {
  return (
    <svg class={`ico ${cls || ''}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {P[name] || P.other}
    </svg>
  );
}

// The icon for a step: tool steps by what the tool did, the rest by their kind.
export function stepIcon(s: Step) {
  if (s.kind === 'tool') return s.sub || 'other';
  return s.kind;
}

// ---------- agent marks: hexagon for the lead, then triangle, circle, square, diamond… ----------
const SHAPES = [
  'M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5z', // hexagon (lead)
  'M12 3l9.5 17h-19z', // triangle
  'circle',
  'M3.5 6.5a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3z', // square
  'M12 2.5L21.5 12 12 21.5 2.5 12z', // diamond
  'M12 2.8l2.7 6 6.5.6-4.9 4.3 1.5 6.4L12 16.8l-5.8 3.3 1.5-6.4-4.9-4.3 6.5-.6z', // star
  'M12 3l8.6 6.3-3.3 10.2H6.7L3.4 9.3z', // pentagon
];
export function markShape(mark: number) { return mark === 0 ? 0 : 1 + ((mark - 1) % (SHAPES.length - 1)); }
export function agentColor(mark: number) { return `var(--a${mark % 8})`; }

export function Mark({ agent, size = 12 }: { agent: Pick<Agent, 'mark'> | null | undefined; size?: number }) {
  const m = agent ? agent.mark : 0;
  const shape = SHAPES[markShape(m)];
  const fill = agentColor(m);
  return (
    <svg class="mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {shape === 'circle' ? <circle cx="12" cy="12" r="9" fill={fill} /> : <path d={shape} fill={fill} />}
    </svg>
  );
}

// ---------- the five states ----------
export function StateBadge({ state, label = false }: { state: State; label?: boolean }) {
  const icon = state === 'working' ? <span class="st-dot" />
    : state === 'waiting' ? <span class="st-wait" />
    : state === 'done' ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--ok)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12l5 5L20 6" /></svg>
    : state === 'failed' ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--bad)" stroke-width="3" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
    : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="12" r="8" /><path d="M6.5 17.5l11-11" /></svg>;
  return <span class={`state state-${state}`} title={STATE_LABEL[state]}>{icon}{label ? <span>{STATE_LABEL[state]}</span> : null}</span>;
}

export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect width="24" height="24" rx="6" fill="var(--accent)" />
      <circle cx="12" cy="12" r="5.5" fill="none" stroke="var(--on-accent)" stroke-width="2" />
      <circle cx="12" cy="12" r="1.8" fill="var(--on-accent)" />
    </svg>
  );
}

export function SourceIcon({ source }: { source: string }) {
  // Not the products' logos: a plain letter tile, so the runs are easy to tell apart.
  const letter = source === 'codex' ? 'X' : 'C';
  return <span class={`src src-${source}`} aria-hidden="true">{letter}</span>;
}
