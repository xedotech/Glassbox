import { useEffect, useRef, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import { get, post } from '../api';
import { go, settingsOpen, settingsSection } from '../state';
import { Icon } from '../icons';
import { AgentReadiness } from './AgentReadiness';
import { FolderBrowser } from './FolderBrowser';
import { Dialog } from './Dialog';
import { draftError, readDraft, writeDraft, normalizeTaskDraft, seededTaskDraft, type TaskDraft } from '../drafts';
import { templates } from '../workspace-tools';

export const newAgentOpen = signal(false);
const DRAFT = 'gb.newagent';
function loadDraft() { try { return JSON.parse(readDraft(DRAFT) || '{}'); } catch { return {}; } }
function saveDraft(draft: unknown) { writeDraft(DRAFT, JSON.stringify(draft)); }
export function seedTask(prompt: string, cwd?: string) { const old = loadDraft(); const previousDraft = old.prompt || old.outcome || old.constraints ? normalizeTaskDraft(old) : old.previousDraft; saveDraft({ ...seededTaskDraft(prompt, cwd), previousDraft }); newAgentOpen.value = true; }

export function NewAgent() {
  const d = loadDraft();
  const [agent, setAgent] = useState<'claude' | 'codex'>(d.agent === 'claude' ? 'claude' : 'codex');
  const [cwd, setCwd] = useState<string>(d.cwd || '');
  const [prompt, setPrompt] = useState<string>(d.prompt || '');
  const [outcome, setOutcome] = useState<string>(d.outcome || '');
  const [constraints, setConstraints] = useState<string>(d.constraints || '');
  const [previousDraft, setPreviousDraft] = useState<TaskDraft | null>(d.previousDraft ? normalizeTaskDraft(d.previousDraft) : d.previousPrompt ? normalizeTaskDraft({ ...d, prompt: d.previousPrompt }) : null);
  const [mode, setMode] = useState<string>(['ask', 'edits', 'full'].includes(d.mode) ? d.mode : 'ask');
  const [ready, setReady] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const inFlight = useRef(false);
  const folderRevision = useRef(0);
  useEffect(() => { let alive = true; get<{ recent: string[] }>('/api/folders').then((r) => { if (alive) setRecent(r.recent || []); }).catch(() => {}); return () => { alive = false; }; }, []);
  useEffect(() => { saveDraft({ agent, cwd, prompt, mode, previousDraft, outcome, constraints }); }, [agent, cwd, prompt, mode, previousDraft, outcome, constraints]);
  const close = () => { if (!inFlight.current) newAgentOpen.value = false; };
  const start = async () => {
    if (!ready || browsing || inFlight.current || !cwd.trim() || !prompt.trim()) return;
    inFlight.current = true; setBusy(true); setErr(null);
    try {
      const r = await post<{ sessionId: string }>('/api/launch', { agent, cwd: cwd.trim(), prompt: [prompt.trim(), outcome.trim() ? `Desired result and acceptance criteria:\n${outcome.trim()}` : '', constraints.trim() ? `Constraints:\n${constraints.trim()}` : ''].filter(Boolean).join('\n\n'), mode });
      writeDraft(DRAFT, '');
      newAgentOpen.value = false;
      go({ page: 'run', id: r.sessionId });
    } catch (e) { setErr((e as Error).message); } finally { inFlight.current = false; setBusy(false); }
  };
  const browse = () => { setErr(null); setBrowsing(true); };
  return <Dialog label="Start a task" class="task-dialog" close={close}>
    <div class="dialog-heading"><span class="dialog-symbol"><Icon name="spark" size={22} /></span><button class="icon-btn" aria-label="Close new task" disabled={busy} onClick={close}><Icon name="close" /></button></div>
    <h2>What would you like to do?</h2><p class="dialog-intro">Give your agent a task. Follow the work here.</p>
    <form onSubmit={(e) => { e.preventDefault(); start(); }}>
      {!prompt.trim() ? <div class="dialog-templates" aria-label="Task templates">{templates.map((t) => <button key={t.name} type="button" onClick={() => { if (prompt || outcome || constraints) setPreviousDraft(normalizeTaskDraft({ agent, cwd, prompt, mode, outcome, constraints })); const fresh = seededTaskDraft(t.prompt); setAgent(fresh.agent); folderRevision.current++; setCwd(fresh.cwd); setMode(fresh.mode); setOutcome(''); setConstraints(''); setPrompt(fresh.prompt); }}><Icon name={t.icon} size={14} />{t.name}</button>)}</div> : null}
      {previousDraft ? <button type="button" class="restore-draft" onClick={() => { const current = normalizeTaskDraft({ agent, cwd, prompt, mode, outcome, constraints }); setAgent(previousDraft.agent); folderRevision.current++; setCwd(previousDraft.cwd); setPrompt(previousDraft.prompt); setMode(previousDraft.mode); setOutcome(previousDraft.outcome); setConstraints(previousDraft.constraints); setPreviousDraft(current); }}>Swap with previous draft (including permissions)<Icon name="back" size={14} /></button> : null}
      <label class="task-field"><span>Your task</span><textarea autoFocus required disabled={busy} rows={4} value={prompt} placeholder="Describe what you want to make, fix, or understand…" onInput={(e) => setPrompt(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); if (cwd.trim()) start(); else e.currentTarget.form?.reportValidity(); } }} /><small>Ctrl + Enter to start · Enter for a new line</small></label>
      <details class="task-requirements"><summary>Define the result{outcome || constraints ? " · details included" : ""} <span class="muted">(optional)</span></summary><label class="task-field"><span>What should be delivered?</span><textarea disabled={busy} rows={2} value={outcome} placeholder="For example: a working page and instructions to run it" onInput={(e) => setOutcome(e.currentTarget.value)} /></label><label class="task-field"><span>Constraints</span><textarea disabled={busy} rows={2} value={constraints} placeholder="Budget, files to protect, style, or things to avoid" onInput={(e) => setConstraints(e.currentTarget.value)} /></label><p class="muted small">These details are included in the request sent to your agent.</p></details>
      <div class="task-provider" role="group" aria-label="Choose an agent"><button type="button" disabled={busy} aria-pressed={agent === 'codex'} class={agent === 'codex' ? 'on' : ''} onClick={() => setAgent('codex')}><span class="provider-mark">C</span><span><b>Codex</b><small>Your ChatGPT account</small></span><span class="provider-radio" /></button><button type="button" disabled={busy} aria-pressed={agent === 'claude'} class={agent === 'claude' ? 'on' : ''} onClick={() => setAgent('claude')}><span class="provider-mark claude-mark">✳</span><span><b>Claude Code</b><small>Your Claude account</small></span><span class="provider-radio" /></button></div>
      <AgentReadiness agent={agent} onReady={setReady} onConnections={() => { close(); settingsSection.value = "connections"; settingsOpen.value = true; }} /><label class="task-field"><span>Project folder</span><span class="folder-pick"><input required disabled={busy} class="text-in" list="gb-recent" value={cwd} placeholder="Choose a folder for this task" onInput={(e) => { folderRevision.current++; setCwd(e.currentTarget.value); }} /><datalist id="gb-recent">{recent.map((x) => <option key={x} value={x} />)}</datalist><button type="button" class="btn" disabled={busy || browsing} onClick={browse}><Icon name="folder" size={16} />{browsing ? 'Browsing…' : 'Browse'}</button></span></label>
      {browsing ? <FolderBrowser initial={cwd} choose={(folder) => { folderRevision.current++; setCwd(folder); setBrowsing(false); }} close={() => setBrowsing(false)} /> : null}
      <button type="button" class="advanced-toggle" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}><Icon name={advanced ? 'chevDown' : 'chev'} size={14} />Permissions<span>{mode === 'ask' ? 'Ask before changes' : mode === 'edits' ? 'Edit project folder' : 'Full access'}</span></button>
      {advanced ? <label class="task-field permission-field"><span>What may this agent do?</span><select disabled={busy} class="select" value={mode} onChange={(e) => setMode(e.currentTarget.value)}><option value="ask">Read only · ask before commands or edits</option><option value="edits">Edit this project folder · ask for anything more</option><option value="full">Full access · no sandbox or approval prompts</option></select><small>{mode === 'full' ? 'Full access lets the agent run commands and change files without asking.' : 'You can review and approve actions from the task page.'}</small></label> : null}
      {err ? <div class="form-error" role="alert"><Icon name="warn" size={17} /><span>{err} Your task text is still available here.</span></div> : null}
      {draftError.value ? <p class="notice bad" role="alert">{draftError.value}</p> : null}<div class="task-dialog-footer"><span>Uses your {agent === 'codex' ? 'ChatGPT' : 'Claude'} plan.</span><button type="submit" class="btn primary" disabled={!ready || busy || browsing || !cwd.trim() || !prompt.trim()}>{busy ? 'Starting…' : 'Start task'}<Icon name="arrow-right" size={16} /></button></div>
    </form>
    <button class="connection-help" disabled={busy} onClick={() => { close(); settingsSection.value = 'connections'; settingsOpen.value = true; }}>Manage accounts and connections<Icon name="chev" size={13} /></button>
  </Dialog>;
}
