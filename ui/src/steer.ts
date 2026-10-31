// Steering state for the open run: is it paused, what's held waiting for you, which kinds of
// step ask first, messages you've sent, and what the agent is doing right now (from hooks).
import { signal } from '@preact/signals';
import { get, post } from './api';
import { route } from './state';

export interface Pending { key: string; kind: 'pretool' | 'permission'; toolName: string; title: string; sub: string; cat: string; input: unknown; agentId: string | null; since: number; reason: string | null }
export interface Ctl { paused: boolean; approveHere: boolean; autoPause: string[]; queue: { id: string; text: string; mode: string; createdAt: number; deliveredAt: number | null; via?: string }[]; pending: Pending[] }
export interface Live { state: string; note: string | null; tool: { name: string; title: string; cat: string; since: number } | null; at: number; helpers?: number }
export interface Launch { sessionId: string; agent: 'claude' | 'codex'; state: string; mode: string; cwd: string; startedAt: number; error: string | null; lastResult: { ok: boolean; text: string } | null; canFollowUp: boolean }
export interface Steer { id: string; control: Ctl; live: Live | null; launch: Launch | null; liveControl: boolean; codexControl: boolean }

export const steer = signal<Steer | null>(null);

let steerRequest = 0;
export async function loadSteer(id: string) {
  const request = ++steerRequest;
  steer.value = null;
  const stillHere = () => request === steerRequest && route.value.page === 'run' && route.value.id === id;
  try { const s = await get<Omit<Steer, 'id'>>(`/api/steer?id=${encodeURIComponent(id)}`); if (stillHere()) steer.value = { id, ...s }; } catch { if (stillHere()) steer.value = null; }
}

export function onControl(d: { id: string; control: Ctl }) { const s = steer.value; if (s && s.id === d.id) steer.value = { ...s, control: d.control }; }
export function onLive(d: { id: string; live: Live }) { const s = steer.value; if (s && s.id === d.id) steer.value = { ...s, live: d.live }; }
export function onLaunch(l: Launch) { const s = steer.value; if (s && s.id === l.sessionId) steer.value = { ...s, launch: l }; }
export function onSettings(d: { liveControl?: boolean; codexControl?: boolean }) { const s = steer.value; if (s) steer.value = { ...s, liveControl: !!d.liveControl, codexControl: !!d.codexControl }; }

export const act = (sid: string, action: string, extra: Record<string, unknown> = {}) => post('/api/control', { sid, action, ...extra });
export const decide = async (sid: string, key: string, decision: 'allow' | 'block', note?: string) => {
  const r = await post<{ ok: boolean }>('/api/decide', { sid, key, decision, note });
  if (!r.ok) throw new Error('That approval is no longer waiting. Check the latest activity.');
  return r;
};
export const message = (sid: string, text: string, mode: 'next' | 'redirect') => post<{ ok: boolean; delivered: boolean }>('/api/message', { sid, text, mode });
