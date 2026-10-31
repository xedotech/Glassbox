import { useEffect, useState } from 'preact/hooks';
import { get } from '../api';

export function AgentReadiness({ agent, onReady, onConnections }: { agent: 'codex' | 'claude'; onReady: (ready: boolean) => void; onConnections: () => void }) {
  const [status, setStatus] = useState('Checking agent readiness…');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true; onReady(false); setStatus('Checking agent readiness…');
    get<Record<string, { installed: boolean; signedIn: boolean; error?: string }>>('/api/accounts?force=1').then((data) => {
      if (!active) return; const a = data[agent]; const ready = !!a?.installed && !!a?.signedIn;
      onReady(ready); setStatus(ready ? 'Signed in · Ready to request a task. Plan limits may still apply.' : !a?.installed ? 'This agent’s official tool is missing. Open Connections for setup.' : 'Sign-in needed. Open Connections, finish sign-in, then check again.');
    }).catch((e) => { if (active) setStatus(`Readiness could not be checked. ${(e as Error).message}`); });
    return () => { active = false; };
  }, [agent, refresh]);
  return <section class="agent-readiness" aria-label="Agent readiness"><p role="status">{status}</p><button type="button" class="link-btn" onClick={() => setRefresh(refresh + 1)}>Check again</button><button type="button" class="link-btn" onClick={onConnections}>Open Connections</button></section>;
}
