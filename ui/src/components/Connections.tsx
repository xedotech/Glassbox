import { useEffect, useState } from 'preact/hooks';
import { get, post } from '../api';
import { Icon } from '../icons';

interface Account { installed: boolean; signedIn: boolean; method?: string; error?: string; }
interface Accounts { codex: Account; claude: Account; checkedAt: number; }
export function Connections() {
  const [accounts, setAccounts] = useState<Accounts | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => { let alive = true; setBusy(true); setError(null); get<Accounts>('/api/accounts?force=1').then((a) => { if (alive) setAccounts(a); }).catch((e) => { if (alive) setError(e.message); }).finally(() => { if (alive) setBusy(false); }); return () => { alive = false; }; }, [refresh]);
  const signIn = async (agent: string) => { setBusy(true); setError(null); try { await post('/api/signin', { agent }); setNote('The official sign-in window is open. Finish there, then check the connection again.'); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  return <div class="connections-panel"><div class="settings-section-heading"><h3>Your agents</h3><p>Glassbox uses the official tools and your existing accounts. Watching local work needs no new subscription.</p></div>{(['codex', 'claude'] as const).map((id) => { const a = accounts?.[id]; return <div key={id} class="account-card"><span class={`provider-mark ${id === 'claude' ? 'claude-mark' : ''}`}>{id === 'codex' ? 'C' : '✳'}</span><div><b>{id === 'codex' ? 'Codex' : 'Claude Code'}</b><p>{!a ? busy ? 'Checking connection…' : 'Connection not checked' : a.signedIn ? `Signed in${a.method ? ` · ${a.method}` : ''}` : a.installed ? 'Installed · sign-in needed' : 'Official tool not found'}</p>{a?.error ? <p class="bad">{a.error}</p> : null}</div>{a?.installed && !a.signedIn ? <button class="btn" disabled={busy} onClick={() => signIn(id)}>Open sign-in</button> : a?.signedIn ? <Icon name="check" size={18} /> : null}</div>; })}{accounts && (!accounts.codex.installed || !accounts.claude.installed) ? <p class="honest">You can keep watching saved sessions. To start a new task, install that agent’s official command-line tool, then check again.</p> : null}{error ? <p class="notice bad" role="alert">{error}</p> : null}{note ? <p class="notice" role="status">{note}</p> : null}<button class="btn" disabled={busy} onClick={() => setRefresh(refresh + 1)}><Icon name="refresh" size={15} />{busy ? 'Checking…' : 'Check connections'}</button><div class="settings-section-heading"><h3>Watching and controlling</h3><p>Saved activity appears automatically. Pausing, approvals, and messages need a Glassbox-started agent or live control enabled in Controls. The agent’s own permissions still apply.</p></div></div>;
}
