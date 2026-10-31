import type { RunSummary } from './types';
import { taskTitle } from './workspace-tools';
const states = new Map<string, boolean>();
export function notifyAttention(tasks: RunSummary[]) {
  for (const task of tasks) {
    const waiting = task.live && ['waiting', 'held', 'permission'].includes(task.liveState || '');
    if (states.has(task.id) && waiting && !states.get(task.id) && document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      try { if (localStorage.getItem('gb.notifications') === 'on') new Notification('Glassbox needs you', { body: taskTitle(task), tag: task.id }); } catch { /* optional OS feature */ }
    }
    states.set(task.id, waiting);
  }
}
