// Appearance: theme, accent, text size, density, motion. Saved, so they stay next time.
import { useState } from 'preact/hooks';
import { prefs, setPref, settingsOpen, settings, prefError, settingsSection } from '../state';
import { post } from '../api';
import { Icon } from '../icons';
import type { Prefs } from '../types';
import { Dialog } from './Dialog';
import { WorkspaceHealth } from './WorkspaceHealth';
import { WorkspaceBackup } from './WorkspaceBackup';
import { Connections } from './Connections';

function Seg<K extends keyof Prefs>({ k, label, options }: { k: K; label: string; options: [Prefs[K], string][] }) {
  return (
    <div class="set-row">
      <span class="set-label">{label}</span>
      <span class="seg" role="radiogroup" aria-label={label}>
        {options.map(([v, text]) => <button role="radio" aria-checked={prefs.value[k] === v} class={prefs.value[k] === v ? 'on' : ''} onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); const i = options.findIndex(([x]) => x === v); setPref(k, options[(i + (e.key === "ArrowRight" ? 1 : -1) + options.length) % options.length][0]); (e.currentTarget.parentElement?.children[(i + (e.key === "ArrowRight" ? 1 : -1) + options.length) % options.length] as HTMLElement)?.focus(); } }} onClick={() => setPref(k, v)}>{text}</button>)}
      </span>
    </div>
  );
}

// Live control: Glassbox adds its hooks to Claude Code's settings.json and/or Codex's
// hooks.json (backing each up first) and takes only its own entries out again when turned off.
function LiveControl() {
  const s = settings.value;
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const change = async (key: string, endpoint: string, body: unknown) => {
    setBusy(key); setErr(null);
    try { settings.value = { ...(await post<any>(endpoint, body)), previewKey: s?.previewKey } as any; } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  };
  const flip = async (agent: 'claude' | 'codex', on: boolean) => {
    setBusy(agent); setErr(null);
    try { settings.value = { ...(await post<any>('/api/livecontrol', { agent, on })), previewKey: s?.previewKey } as any; } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  };
  const row = (agent: 'claude' | 'codex', label: string, on: boolean) => (
    <label class="switch-row">
      <input type="checkbox" role="switch" checked={on} disabled={busy !== null} onChange={(e) => flip(agent, (e.target as HTMLInputElement).checked)} />
      <span>{label}</span>
    </label>
  );
  return (
    <div class="live-control">
      <b>Live control</b>
      <p class="muted small">Lets you pause, step, approve and message sessions you start anywhere, not only from Glassbox. Glassbox adds its own hooks (backing up the file first) and removes only those when you turn this off. When Glassbox is closed, the hooks do nothing.</p>
      {row('claude', 'Claude Code', !!(s && s.liveControl))}
      {row('codex', 'Codex', !!(s && (s as any).codexControl))}
      {s && (s as any).codexControl ? <p class="honest small">Codex asks you to trust new hooks once: run <span class="mono">codex</span>, type <span class="mono">/hooks</span>, and trust the Glassbox entries. Until then Codex skips them.</p> : null}
      <label class="switch-row">
        <input type="checkbox" role="switch" checked={!!(s && (s as any).otel)} disabled={busy !== null} onChange={async (e) => { const v = (e.target as HTMLInputElement).checked; setBusy('otel'); try { settings.value = { ...(await post<any>('/api/otel', { on: v })), previewKey: s?.previewKey } as any; } catch (er) { setErr((er as Error).message); } finally { setBusy(null); } }} />
        <span>Model-call timing for Claude Code <span class="muted small">(how long each call took, its cost, what it was sent; new sessions)</span></span>
      </label>
      <label class="switch-row">
        <input type="checkbox" role="switch" checked={!!(s && (s as any).codexTools)} disabled={busy !== null} onChange={async (e) => { const v = (e.target as HTMLInputElement).checked; setBusy('tools'); try { settings.value = { ...(await post<any>('/api/codextools', { on: v })), previewKey: s?.previewKey } as any; } catch (er) { setErr((er as Error).message); } finally { setBusy(null); } }} />
        <span>Glassbox tools for Codex <span class="muted small">(lets Codex post a short “why” to the run; adds one block to config.toml and a skill, backed up first)</span></span>
      </label>
      <label class="switch-row">
        <input type="checkbox" role="switch" checked={!!(s && (s as any).imageTool)} disabled={busy !== null || !(s && (s as any).openaiKey)} onChange={(e) => change('image', '/api/settings', { imageTool: e.currentTarget.checked })} />
        <span>Image tool with previews <span class="muted small">{s && (s as any).openaiKey ? '(agents can make pictures with your OpenAI key, which costs you a little; Glassbox keeps up to 3 previews from while each one is drawn)' : '(needs an OpenAI key: set OPENAI_API_KEY, or sign Codex in with a key)'}</span></span>
      </label>
      <label class="switch-row">
        <input type="checkbox" role="switch" checked={!!(s && s.answerPromptsHere)} disabled={busy !== null} onChange={(e) => change('prompts', '/api/settings', { answerPromptsHere: e.currentTarget.checked })} />
        <span>Answer Claude Code's permission prompts here</span>
      </label>
      {err ? <p class="notice bad">{err}</p> : null}
    </div>
  );
}

const ACCENTS: [Prefs['accent'], string][] = [['signal', 'Signal orange'], ['blue', 'Blue'], ['green', 'Green'], ['violet', 'Violet'], ['pink', 'Pink'], ['amber', 'Amber']];

export function Settings() {
  const [tab, setTab] = useState<'appearance' | 'connections' | 'controls'>(settingsSection.value);
  return (
    <Dialog label="Settings" class="settings-dialog" close={() => { settingsOpen.value = false; }}>
        <div class="dialog-heading"><div><h2>Make yourself at home.</h2><p class="dialog-intro">Glassbox 0.3.0 · Workspace refinement</p></div><button class="icon-btn" aria-label="Close settings" onClick={() => { settingsOpen.value = false; }}><Icon name="close" /></button></div>
        <nav class="settings-tabs" aria-label="Settings sections">{(['appearance', 'connections', 'controls'] as const).map((t) => <button key={t} class={t === tab ? 'active' : ''} aria-current={t === tab ? 'page' : undefined} onClick={() => setTab(t)}>{t === 'appearance' ? 'Appearance' : t === 'connections' ? 'Connections' : 'Controls'}</button>)}</nav>
        <div class="settings-content">
        {tab === 'connections' ? <Connections /> : tab === 'controls' ? <LiveControl /> : <>
        <WorkspaceHealth /><WorkspaceBackup /><div class="settings-section-heading"><h3>A little more you</h3><p>Change the look without changing how your agents work.</p></div>
        <Seg k="theme" label="Theme" options={[['system', 'Match Windows'], ['dark', 'Dark'], ['light', 'Light']]} />
        <div class="set-row">
          <span class="set-label">Accent</span>
          <span class="swatches" role="radiogroup" aria-label="Accent">
            {ACCENTS.map(([v, name]) => <button role="radio" aria-checked={prefs.value.accent === v} aria-label={name} title={name} class={`swatch sw-${v} ${prefs.value.accent === v ? 'on' : ''}`} onClick={() => setPref('accent', v)} />)}
          </span>
        </div>
        <Seg k="textSize" label="Text size" options={[['s', 'S'], ['m', 'M'], ['l', 'L'], ['xl', 'XL']]} />
        <Seg k="density" label="Density" options={[['comfortable', 'Roomy'], ['compact', 'Compact']]} />
        <Seg k="motion" label="Motion" options={[['full', 'Full'], ['reduced', 'Reduced']]} />
        {prefError.value ? <p class="notice bad" role="alert">Couldn’t save that preference. {prefError.value}</p> : null}
        <div class="keyboard-guide"><h3>A few useful shortcuts</h3><span><kbd>Ctrl K</kbd> Find tasks</span><span><kbd>Ctrl Enter</kbd> Start task</span><span><kbd>N</kbd> New task</span><span><kbd>/</kbd> Search this view</span><span><kbd>T</kbd> Timeline</span><span><kbd>]</kbd> Details</span><span><kbd>Esc</kbd> Close</span></div>
        </>}
        </div>
    </Dialog>
  );
}
