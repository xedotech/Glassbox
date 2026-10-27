// Start an agent from Glassbox: Claude Code (stream-json) or Codex (app-server), in a folder,
// with a task and how much it may do without asking. It runs with your own sign-in.
import { useEffect, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import { get, post } from '../api';
import { go } from '../state';
import { Icon } from '../icons';

export const newAgentOpen = signal(false);

const LEVELS: [string, string, string][] = [
  ['ask', 'Ask me first', 'Read-only. It asks you before running commands or changing files.'],
  ['edits', 'Edit this folder', 'It can change files in the folder; asks for anything more.'],
  ['full', 'Full access', 'No sandbox and no questions. Use with care.'],
];

const DRAFT = 'gb.newagent';
function loadDraft() { try { return JSON.parse(sessionStorage.getItem(DRAFT) || '{}'); } catch { return {}; } }

export function NewAgent() {
  const d = loadDraft();
  const [agent, setAgent] = useState<'claude' | 'codex'>(d.agent || 'claude');
  const [cwd, setCwd] = useState<string>(d.cwd || '');
  const [prompt, setPrompt] = useState<string>(d.prompt || '');
  const [mode, setMode] = useState<string>(d.mode || 'ask');
  const [recent, setRecent] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { get<{ recent: string[] }>('/api/folders').then((r) => { setRecent(r.recent || []); if (!cwd && r.recent && r.recent[0]) setCwd(r.recent[0]); }).catch(() => {}); }, []);
  useEffect(() => { try { sessionStorage.setItem(DRAFT, JSON.stringify({ agent, cwd, prompt, mode })); } catch { /* private mode */ } }, [agent, cwd, prompt, mode]);
  const close = () => { newAgentOpen.value = false; };
  const start = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await post<{ sessionId: string }>('/api/launch', { agent, cwd, prompt, mode });
      try { sessionStorage.removeItem(DRAFT); } catch { /* fine */ }
      close();
      go({ page: 'run', id: r.sessionId });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const browse = async () => { const r = await post<{ path: string | null }>('/api/pick-folder', {}).catch(() => null); if (r && r.path) setCwd(r.path); };
  return (
    <>
      <div class="scrim clear" onClick={close} />
      <div class="popover new-agent" role="dialog" aria-label="Start an agent">
        <div class="pop-h"><b>Start an agent</b><button class="icon-btn sm" aria-label="Close" onClick={close}><Icon name="close" size={13} /></button></div>
        <div class="set-row"><span class="set-label">Agent</span>
          <span class="seg" role="radiogroup" aria-label="Agent">
            <button role="radio" aria-checked={agent === 'claude'} class={agent === 'claude' ? 'on' : ''} onClick={() => setAgent('claude')}>Claude Code</button>
            <button role="radio" aria-checked={agent === 'codex'} class={agent === 'codex' ? 'on' : ''} onClick={() => setAgent('codex')}>Codex</button>
          </span>
        </div>
        <div class="set-row"><span class="set-label">Folder</span>
          <span class="folder-pick">
            <input class="text-in mono" list="gb-recent" value={cwd} placeholder="C:\path\to\project" aria-label="Project folder" onInput={(e) => setCwd((e.target as HTMLInputElement).value)} />
            <datalist id="gb-recent">{recent.map((r) => <option value={r} />)}</datalist>
            <button class="btn sm" onClick={browse}><Icon name="folder" size={13} />Browse</button>
          </span>
        </div>
        <label class="field"><span class="set-label">What should it do?</span>
          <textarea class="text-in" rows={5} value={prompt} placeholder="Make a landing page with a hero illustration in SVG…" onInput={(e) => setPrompt((e.target as HTMLTextAreaElement).value)} />
        </label>
        <div class="levels" role="radiogroup" aria-label="How much it may do">
          {LEVELS.map(([v, title, sub]) => (
            <button role="radio" aria-checked={mode === v} class={`level ${mode === v ? 'on' : ''}`} onClick={() => setMode(v)}><b>{title}</b><span class="muted small">{sub}</span></button>
          ))}
        </div>
        {err ? <p class="notice bad">{err}</p> : null}
        <p class="muted small">It runs with your own {agent === 'codex' ? 'Codex' : 'Claude'} sign-in and uses your plan, like starting it yourself.</p>
        <div class="pop-actions"><button class="btn ghost" onClick={close}>Cancel</button><button class="btn primary" disabled={busy || !prompt.trim() || !cwd.trim()} onClick={start}>{busy ? 'Starting…' : 'Start'}</button></div>
      </div>
    </>
  );
}
