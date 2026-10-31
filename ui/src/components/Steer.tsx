// The steering bar: only there when it applies (a live run you can steer, or something held
// waiting for you). Pause / resume, step once, ask me first, a message for the agent (at the
// next step, or stop and redirect), and cards for actions waiting on your OK. A held action
// is shown here instead of in the story, so it's never shown twice.
import { useEffect, useRef, useState } from 'preact/hooks';
import { steer, act, decide, message } from '../steer';
import type { Pending } from '../steer';
import { settingsOpen, settingsSection } from '../state';
import type { RunData } from '../state';
import { Icon } from '../icons';
import { post } from '../api';
import { draftError, readDraft, writeDraft } from '../drafts';
import { dur, oneLine } from '../format';

const KINDS: [string, string][] = [['run', 'Commands'], ['edit', 'File edits'], ['web', 'Web'], ['any', 'Every step']];

// Drafts survive interruptions: kept per run until sent.
const draftKey = (id: string) => `gb.draft.${id}`;
const loadDraft = (id: string) => readDraft(draftKey(id));
const saveDraft = (id: string, v: string) => writeDraft(draftKey(id), v);

function detail(p: Pending) {
  const i = (p.input && typeof p.input === 'object' ? p.input : {}) as Record<string, any>;
  return i.command || i.file_path || i.url || i.query || p.sub || '';
}

function Card({ sid, p }: { sid: string; p: Pending }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const go = async (d: 'allow' | 'block') => { if (lock.current) return; lock.current = true; setBusy(true); setError(null); try { await decide(sid, p.key, d, note.trim() || undefined); } catch (e) { setError((e as Error).message); } finally { lock.current = false; setBusy(false); } };
  return (
    <div class={`held-card ${p.kind}`} role="alert">
      <div class="held-h">
        <span class="st-wait" />
        <b>{p.kind === 'permission' ? 'Needs your OK' : p.reason === 'auto' ? 'Asked you first' : 'Paused before'}</b>
        <span class="muted small">{dur(Date.now() - p.since)} ago</span>
      </div>
      <div class="held-title">{p.title}</div>
      {error ? <p class="notice bad" role="alert">{error}</p> : null}
      <details class="approval-detail"><summary>Review full action</summary><pre class="code small held-detail">{JSON.stringify(p.input, null, 2) || String(detail(p))}</pre></details>
      <div class="held-actions">
        <input class="note-in" disabled={busy} value={note} placeholder="Note for the agent (optional)" aria-label="Note for the agent" onInput={(e) => setNote((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
        <button class="btn sm" disabled={busy} onClick={() => go('block')}>{note.trim() ? 'Block with note' : 'Block'}</button>
        <button class="btn sm primary" disabled={busy} onClick={() => go('allow')}>Allow</button>
      </div>
    </div>
  );
}

export function pendingKeys(): Set<string> {
  const s = steer.value;
  return new Set(s ? s.control.pending.map((p) => p.key) : []);
}

export function Steer({ c }: { c: RunData }) {
  const s = steer.value;
  const id = c.run.id;
  const [text, setText] = useState(() => loadDraft(id));
  const [mode, setMode] = useState<'next' | 'redirect'>('next');
  const [askOpen, setAskOpen] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [controlBusy, setControlBusy] = useState(false);
  const sendLock = useRef(false);
  const controlLock = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { setText(loadDraft(id)); }, [id]);
  if (!s || s.id !== id) return null;
  const ctl = s.control;
  const isCodex = c.run.source === 'codex';
  const hooked = isCodex ? s.codexControl : s.liveControl;
  const launched = !!s.launch && s.launch.state !== 'exited';
  const controllable = hooked || launched;
  const live = c.run.live || launched || ctl.pending.length > 0;
  if (!live) return null;

  if (!controllable) {
    return (
      <div class="steer steer-off">
        <Icon name="hook" size={14} />
        <span>To pause, approve or message this {isCodex ? 'Codex' : 'Claude Code'} session from here, turn on live control for {isCodex ? 'Codex' : 'Claude Code'}.</span>
        <button class="link-btn" onClick={() => { settingsSection.value = 'controls'; settingsOpen.value = true; }}>Live control settings</button>
      </div>
    );
  }

  const send = async () => {
    const t = text.trim();
    if (!t || sendLock.current) return;
    sendLock.current = true; setSending(true); setError(null);
    try {
      const r = await message(id, t, mode);
      setText(''); saveDraft(id, '');
      setSent(r.delivered ? 'Sent.' : mode === 'redirect' ? 'It will stop before its next step and read this.' : 'It will get this at its next step.');
    } catch (e) { setError((e as Error).message); }
    finally { sendLock.current = false; setSending(false); }
  };
  const control = async (action: string, extra: Record<string, unknown> = {}) => {
    if (controlLock.current) return;
    controlLock.current = true; setControlBusy(true); setError(null);
    try { if (action === 'stop') { const r = await post<{ ok: boolean }>('/api/stop', { sid: id }); if (!r.ok) throw new Error('There is no running Glassbox agent to stop.'); } else await act(id, action, extra); } catch (e) { setError((e as Error).message); }
    finally { controlLock.current = false; setControlBusy(false); }
  };
  const waitingMsgs = ctl.queue.filter((m) => !m.deliveredAt);
  const liveNote = s.live && s.live.note;

  return (
    <div class="steer">
      {error ? <p class="notice bad" role="alert">{error}</p> : null}
      {ctl.pending.map((p) => <Card sid={id} p={p} key={p.key} />)}
      <div class="steer-row">
        {ctl.paused
          ? <button class="btn sm primary" disabled={controlBusy} onClick={() => control('resume')} title="Let it carry on"><Icon name="play" size={12} />Resume</button>
          : <button class="btn sm" disabled={controlBusy} onClick={() => control('pause')} title="Hold its next action until you let it go"><Icon name="pause" size={12} />Pause</button>}
        <button class="btn sm ghost" disabled={controlBusy || (!ctl.pending.length && !ctl.paused)} onClick={() => control('step')} title="Let exactly one action through, then hold again">Step once</button>
        <span class="ask-first">
          <button class={`btn sm ghost ${ctl.autoPause.length ? 'on' : ''}`} aria-expanded={askOpen} onClick={() => setAskOpen(!askOpen)}>Ask me first{ctl.autoPause.length ? `: ${ctl.autoPause.map((k) => (KINDS.find((x) => x[0] === k) || [k, k])[1].toLowerCase()).join(', ')}` : ''}<Icon name="chevDown" size={12} /></button>
          {askOpen ? (
            <span class="ask-menu" role="group" aria-label="Ask me before">
              {KINDS.map(([k, label]) => (
                <label><input type="checkbox" disabled={controlBusy} checked={ctl.autoPause.includes(k)} onChange={(e) => { const on = (e.target as HTMLInputElement).checked; control('autopause', { cats: on ? [...ctl.autoPause, k] : ctl.autoPause.filter((x) => x !== k) }); }} />{label}</label>
              ))}
            </span>
          ) : null}
        </span>
        <span class="grow" />
        {launched && s.launch!.state !== 'idle' ? <button class="btn sm ghost" disabled={controlBusy} onClick={() => control('stop')} title="Stop the agent process started for this task">Stop task</button> : null}
        {liveNote ? <span class="muted small steer-note" title={liveNote}>{s.live!.state === 'held' || s.live!.state === 'permission' ? <span class="st-wait" /> : <span class="st-dot" />}{oneLine(liveNote, 80)}</span> : null}
      </div>
      <div class="steer-msg">
        <textarea ref={box} disabled={sending} rows={1} value={text} placeholder={launched && s.launch!.state === 'idle' ? 'Send a follow-up…' : 'Message the agent…'} aria-label="Message the agent"
          onInput={(e) => { const v = (e.target as HTMLTextAreaElement).value; setText(v); saveDraft(id, v); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } }} />
        <span class="seg" role="radiogroup" aria-label="When it reads it">
          <button role="radio" aria-checked={mode === 'next'} class={mode === 'next' ? 'on' : ''} onKeyDown={(e) => { if (e.key.startsWith("Arrow")) { e.preventDefault(); setMode("redirect"); (e.currentTarget.nextElementSibling as HTMLElement)?.focus(); } }} onClick={() => setMode('next')} title="It reads this after its current step">Next step</button>
          <button role="radio" aria-checked={mode === 'redirect'} class={mode === 'redirect' ? 'on' : ''} onKeyDown={(e) => { if (e.key.startsWith("Arrow")) { e.preventDefault(); setMode("next"); (e.currentTarget.previousElementSibling as HTMLElement)?.focus(); } }} onClick={() => setMode('redirect')} title="Stop its next action and read this first">Stop &amp; redirect</button>
        </span>
        <button class="btn sm primary" disabled={sending || !text.trim()} onClick={send}>{sending ? 'Sending…' : 'Send'}</button>
      </div>
      {draftError.value ? <p class="notice bad" role="alert">{draftError.value}</p> : null}{waitingMsgs.length ? <details class="queued-messages"><summary>{waitingMsgs.length} queued message(s)</summary>{waitingMsgs.map((m) => <p key={m.id}>{m.text}<small> · Waiting for agent acceptance</small></p>)}</details> : null}{sent || waitingMsgs.length ? <div class="muted small steer-sent">{sent || `${waitingMsgs.length} message${waitingMsgs.length === 1 ? '' : 's'} waiting for its next step.`}</div> : null}
    </div>
  );
}
