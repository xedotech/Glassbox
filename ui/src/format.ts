// Plain-words formatting: times, durations, counts, names.
import type { Source, Step } from './types';

export const SOURCE_LABEL: Record<Source, string> = { 'claude-code': 'Claude Code', 'claude-app': 'Claude app', cowork: 'Claude app task', codex: 'Codex' };

const two = (n: number) => String(n).padStart(2, '0');
export function clock(t: number | null | undefined) {
  if (!t) return '--:--:--';
  const d = new Date(t);
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}
export function hm(t: number) { const d = new Date(t); return `${two(d.getHours())}:${two(d.getMinutes())}`; }

export function dur(ms: number | null | undefined) {
  if (ms == null || !isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 10) return `${s.toFixed(1)} s`;
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${Math.round(s - m * 60)} s`;
  const h = Math.floor(m / 60);
  return `${h} h ${m - h * 60} min`;
}

export function ago(t: number | null | undefined, now = Date.now()) {
  if (!t) return '';
  const s = (now - t) / 1000;
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function dayLabel(t: number, now = new Date()) {
  const d = new Date(t);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

export function num(n: number | null | undefined) {
  if (n == null) return '';
  if (n < 1000) return String(n);
  if (n < 1e6) return `${(n / 1000).toFixed(n < 10000 ? 1 : 0)}k`;
  return `${(n / 1e6).toFixed(1)}M`;
}

export function plural(n: number, one: string, many = one + 's') { return `${n} ${n === 1 ? one : many}`; }

export function modelLabel(m: string | null | undefined) {
  if (!m) return '';
  const c = m.match(/^claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?/i);
  if (c) return `${c[1][0].toUpperCase()}${c[1].slice(1)} ${c[2]}${c[3] ? '.' + c[3] : ''}`;
  return m;
}

export function base(p: string | null | undefined) { return p ? String(p).split(/[\\/]/).filter(Boolean).pop() || String(p) : ''; }

export function stepDuration(s: Step) { return s.end && s.t && s.end > s.t ? s.end - s.t : s.meta.durationMs ?? null; }

export function oneLine(s: string | null | undefined, n = 140) {
  const t = (s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

export const STATE_LABEL = { working: 'Working', waiting: 'Waiting for you', done: 'Done', failed: 'Failed', blocked: 'Blocked by you' } as const;
