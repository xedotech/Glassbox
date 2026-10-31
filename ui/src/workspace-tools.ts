import { signal } from '@preact/signals';
import type { RunSummary } from './types';

export interface TaskMeta { pinned?: boolean; name?: string; note?: string; archived?: boolean; deliverables?: string[]; }
const KEY = 'gb.workspace.tasks.v1';
function read(): Record<string, TaskMeta> {
  try { const raw = JSON.parse(localStorage.getItem(KEY) || '{}'); if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}; return Object.fromEntries(Object.entries(raw).filter(([id, v]) => id.length <= 200 && v && typeof v === 'object').map(([id, value]) => { const v = value as TaskMeta; return [id, { deliverables: Array.isArray(v.deliverables) ? v.deliverables.filter((x) => typeof x === 'string').slice(0, 500) : [], pinned: v.pinned === true, archived: v.archived === true, name: typeof v.name === 'string' ? v.name.slice(0, 120) : '', note: typeof v.note === 'string' ? v.note.slice(0, 20000) : '' }]; })); } catch { return {}; }
}
export const taskMeta = signal<Record<string, TaskMeta>>(read());
export const workspaceError = signal<string | null>(null);
export function updateTask(id: string, patch: Partial<TaskMeta>) {
  const next = { ...taskMeta.value, [id]: { ...taskMeta.value[id], ...patch } };
  try { localStorage.setItem(KEY, JSON.stringify(next)); taskMeta.value = next; workspaceError.value = null; return true; }
  catch { workspaceError.value = 'Couldn’t save workspace changes. Browser storage may be full. Keep a copy of your notes and try again.'; return false; }
}
window.addEventListener('storage', (e) => { if (e.key === KEY) taskMeta.value = read(); });
export const togglePin = (id: string) => updateTask(id, { pinned: !taskMeta.value[id]?.pinned });
export function importWorkspace(entries: Record<string, TaskMeta>) {
  const next = { ...taskMeta.value, ...entries };
  try { localStorage.setItem(KEY, JSON.stringify(next)); taskMeta.value = next; workspaceError.value = null; return true; }
  catch { workspaceError.value = 'Couldn’t import the workspace. Storage may be full; your existing workspace is unchanged.'; return false; }
}
export function taskTitle(r: Pick<RunSummary, 'id' | 'title' | 'firstPrompt'>) { return taskMeta.value[r.id]?.name?.trim() || r.title || r.firstPrompt?.replace(/\s+/g, ' ').slice(0, 120) || 'Untitled task'; }
export const paletteOpen = signal(false);
export const templates = [
  { icon: 'code', name: 'Build something', prompt: 'Build a useful, polished ' },
  { icon: 'search', name: 'Review a project', prompt: 'Review this project. Find the most important problems, explain them, and suggest practical improvements.' },
  { icon: 'read', name: 'Understand a codebase', prompt: 'Explain how this project works, its main components, and how to run it. Start with the README and project configuration.' },
];
