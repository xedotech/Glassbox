// The steering bar: only there when it applies (a live run you can steer, or something held
// waiting for you). Pause / resume, step once, ask me first, a message for the agent (at the
// next step, or stop and redirect), and cards for actions waiting on your OK. A held action
// is shown here instead of in the story, so it's never shown twice.
import { useEffect, useRef, useState } from 'preact/hooks';
import { steer, act, decide, message } from '../steer';
import type { Pending } from '../steer';
import { settingsOpen } from '../state';
import type { RunData } from '../state';
import { Icon } from '../icons';
import { dur, oneLine } from '../format';

const KINDS: [string, string][] = [['run', 'Commands'], ['edit', 'File edits'], ['web', 'Web'], ['any', 'Every step']];

// Drafts survive interruptions: kept per run until sent.
const draftKey = (id: string) => `gb.draft.${id}`;
const loadDraft = (id: string) => { try { return sessionStorage.getItem(draftKey(id)) || ''; } catch { return ''; } };
const saveDraft = (id: string, v: string) => { try { if (v) sessionStorage.setItem(draftKey(id), v); else sessionStorage.removeItem(draftKey(id)); } catch { /* private mode */ } };

function detail(p: Pending) {
  const i = (p.input && typeof p.input === 'object' ? p.input : {}) as Record<string, any>;
  return i.command || i.file_path || i.url || i.query || p.sub || '';
}

function Card({ sid, p }: { sid: string; p: Pending }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async (d: 'allow' | 'block') => { setBusy(true); try { await decide(sid, p.key, d, note.trim() || undefined); } finally { setBusy(false); } };
  return (
    <div class={`held-card ${p.kind}`} role="alert">
      <div class="held-h">
        <span class="st-wait" />
        <b>{p.kind === 'permission' ? 'Needs your OK' : p.reason === 'auto' ? 'Asked you first' : 'Paused before'}</b>
        <span class="muted small">{dur(Date.now() - p.since)} ago</span>
      </div>
      <div class="held-title">{p.title}</div>
      {detail(p) && detail(p) !== p.title ? <pre class="code small held-detail">{oneLine(String(detail(p)), 400)}</pre> : null}
      <div class="held-actions">
        <input class="note-in" value={note} placeholder="Note for the agent (optional)" aria-label="Note for the agent" onInput={(e) => setNote((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === 'Enter') go(note.trim() ? 'block' : 'allow'); }} />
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
        <button class="link-btn" onClick={() => { settingsOpen.value = true; }}>Live control settings</button>
      </div>
    );
  }

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    const r = await message(id, t, mode);
    setText(''); saveDraft(id, '');
    setSent(r.delivered ? 'Sent.' : mode === 'redirect' ? 'It will stop before its next step and read this.' : 'It will get this at its next step.');
    setTimeout(() => setSent(null), 5000);
  };
  const waitingMsgs = ctl.queue.filter((m) => !m.deliveredAt);
  const liveNote = s.live && s.live.note;

  return (
    <div class="steer">
      {ctl.pending.map((p) => <Card sid={id} p={p} key={p.key} />)}
      <div class="steer-row">
        {ctl.paused
          ? <button class="btn sm primary" onClick={() => act(id, 'resume')} title="Let it carry on"><Icon name="play" size={12} />Resume</button>
          : <button class="btn sm" onClick={() => act(id, 'pause')} title="Hold its next action until you let it go"><Icon name="pause" size={12} />Pause</button>}
        <button class="btn sm ghost" disabled={!ctl.pending.length && !ctl.paused} onClick={() => act(id, 'step')} title="Let exactly one action through, then hold again">Step once</button>
        <span class="ask-first">
          <button class={`btn sm ghost ${ctl.autoPause.length ? 'on' : ''}`} aria-expanded={askOpen} onClick={() => setAskOpen(!askOpen)}>Ask me first{ctl.autoPause.length ? `: ${ctl.autoPause.map((k) => (KINDS.find((x) => x[0] === k) || [k, k])[1].toLowerCase()).join(', ')}` : ''}<Icon name="chevDown" size={12} /></button>
          {askOpen ? (
            <span class="ask-menu" role="group" aria-label="Ask me before">
              {KINDS.map(([k, label]) => (
                <label><input type="checkbox" checked={ctl.autoPause.includes(k)} onChange={(e) => { const on = (e.target as HTMLInputElement).checked; act(id, 'autopause', { cats: on ? [...ctl.autoPause, k] : ctl.autoPause.filter((x) => x !== k) }); }} />{label}</label>
              ))}
            </span>
          ) : null}
        </span>
        <span class="grow" />
        {liveNote ? <span class="muted small steer-note" title={liveNote}>{s.live!.state === 'held' || s.live!.state === 'permission' ? <span class="st-wait" /> : <span class="st-dot" />}{oneLine(liveNote, 80)}</span> : null}
      </div>
      <div class="steer-msg">
        <textarea ref={box} rows={1} value={text} placeholder={launched && s.launch!.state === 'idle' ? 'Send a follow-up…' : 'Message the agent…'} aria-label="Message the agent"
          onInput={(e) => { const v = (e.target as HTMLTextAreaElement).value; setText(v); saveDraft(id, v); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <span class="seg" role="radiogroup" aria-label="When it reads it">
          <button role="radio" aria-checked={mode === 'next'} class={mode === 'next' ? 'on' : ''} onClick={() => setMode('next')} title="It reads this after its current step">Next step</button>
          <button role="radio" aria-checked={mode === 'redirect'} class={mode === 'redirect' ? 'on' : ''} onClick={() => setMode('redirect')} title="Stop its next action and read this first">Stop &amp; redirect</button>
        </span>
        <button class="btn sm primary" disabled={!text.trim()} onClick={send}>Send</button>
      </div>
      {sent || waitingMsgs.length ? <div class="muted small steer-sent">{sent || `${waitingMsgs.length} message${waitingMsgs.length === 1 ? '' : 's'} waiting for its next step.`}</div> : null}
    </div>
  );
}
