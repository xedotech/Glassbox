import { signal } from '@preact/signals';

export const draftError = signal<string | null>(null);
const memory = new Map<string, string>();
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
