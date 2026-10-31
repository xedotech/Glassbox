import { signal } from '@preact/signals';
export type WorkFilter = 'all' | 'live' | 'waiting' | 'pinned' | 'archived';
export const workFilter = signal<WorkFilter>('all');
export const sidebarOpen = signal(false);
