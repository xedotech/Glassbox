import { signal } from '@preact/signals';

export const draftError = signal<string | null>(null);
const memory = new Map<string, string>();
export interface TaskDraft { agent: 'claude' | 'codex'; cwd: string; prompt: string; outcome: string; constraints: string; mode: 'ask' | 'edits' | 'full'; }
export function normalizeTaskDraft(raw: any): TaskDraft {
  return { agent: raw?.agent === 'claude' ? 'claude' : 'codex', cwd: typeof raw?.cwd === 'string' ? raw.cwd : '', prompt: typeof raw?.prompt === 'string' ? raw.prompt : '', outcome: typeof raw?.outcome === 'string' ? raw.outcome : '', constraints: typeof raw?.constraints === 'string' ? raw.constraints : '', mode: ['ask', 'edits', 'full'].includes(raw?.mode) ? raw.mode : 'ask' };
}
export function seededTaskDraft(prompt: string, cwd?: string): TaskDraft {
  return { agent: 'codex', cwd: cwd || '', prompt, outcome: '', constraints: '', mode: 'ask' };
}
export interface PendingNote { text: string; base: string; }
const notes = new Map<string, PendingNote>();
export function pendingNote(id: string) { return notes.get(id); }
export function keepPendingNote(id: string, note: PendingNote) { notes.set(id, note); }
export function clearPendingNote(id: string) { notes.delete(id); }
export function readDraft(key: string) {
  if (memory.has(key)) return memory.get(key)!;
  try { return localStorage.getItem(key) || sessionStorage.getItem(key) || ''; } catch { return ''; }
}
export function writeDraft(key: string, value: string) {
  memory.set(key, value);
  try {
    if (value) localStorage.setItem(key, value);
    else { localStorage.removeItem(key); sessionStorage.removeItem(key); }
    draftError.value = null; return true;
  } catch {
    draftError.value = 'This draft is only in this window. Storage is unavailable; copy it before closing or reloading.';
    return false;
  }
}
