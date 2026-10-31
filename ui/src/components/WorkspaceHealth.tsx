import { useState } from 'preact/hooks';
import { connected, runs } from '../state';
import { get } from '../api';

export function WorkspaceHealth() {
  const [message, setMessage] = useState('');
  const [enabled, setEnabled] = useState(() => { try { return localStorage.getItem('gb.notifications') === 'on'; } catch { return false; } });
  return <section class="workspace-backup"><h3>Workspace health and alerts</h3><p>{connected.value ? 'Glassbox server connected' : 'Glassbox server disconnected'} · {runs.value.length} recorded tasks. Agent account readiness is checked separately in Connections.</p><button class="btn" onClick={async () => {
    try {
      const ping = await get<{ version: string }>('/api/ping');
      const report = { app: 'Glassbox', version: ping.version, capturedAt: new Date().toISOString(), connected: connected.value, taskCount: runs.value.length, viewport: { width: innerWidth, height: innerHeight }, note: 'No conversations, file paths, tokens, or private notes are included.' };
      const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })); const a = document.createElement('a'); a.href = url; a.download = 'glassbox-diagnostics.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000); setMessage('Diagnostics prepared.');
    } catch (e) { setMessage((e as Error).message); }
  }}>Export diagnostics</button><button class="btn" onClick={async () => {
    try {
      if (!('Notification' in window)) throw new Error('Desktop notifications are unavailable in this window.');
      if (enabled) { localStorage.setItem('gb.notifications', 'off'); setEnabled(false); setMessage('Attention notifications are off.'); return; }
      if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications were not enabled. You can still use Needs you.');
      localStorage.setItem('gb.notifications', 'on'); setEnabled(true); setMessage('Alerts are enabled for tasks that newly need input while Glassbox is in the background.');
    } catch (e) { setMessage((e as Error).message); }
  }}>{enabled ? 'Turn off attention alerts' : 'Enable attention alerts'}</button>{message ? <p role="status">{message}</p> : null}</section>;
}
