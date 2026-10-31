import { signal } from '@preact/signals';
export type WorkFilter = 'all' | 'live' | 'waiting' | 'pinned' | 'archived';
export const workFilter = signal<WorkFilter>('all');
export const sidebarOpen = signal(false);
// Explicit navigation to a workspace view clears stale list filters.
export const navigationReset = signal(0);
export function resetNavigationFilters() {
  try { for (const key of ['gb.q', 'gb.src', 'gb.proj', 'gb.age']) sessionStorage.removeItem(key); } catch { /* storage unavailable */ }
  navigationReset.value++;
}
