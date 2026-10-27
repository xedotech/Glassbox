// The inspector: everything about the picked step (the thought just before it, what it did,
// what came back, timing, the model call behind it, the original record), or, with nothing
// picked, the run at a glance and what its records can't show.
import { useEffect, useState } from 'preact/hooks';
import { selectedStep, pick, backToLive, inspectorOpen, artifactOpen, fullStep } from '../state';
import type { RunData } from '../state';
import { get } from '../api';
import { layout } from '../layout';
import { Icon, Mark, StateBadge, stepIcon } from '../icons';
import { SOURCE_LABEL, STATE_LABEL, base, clock, dur, modelLabel, num, oneLine, plural, stepDuration } from '../format';
import { readable } from './RunView';
import { Clamp } from './Story';
import { Explain } from './Explain';
import type { Step } from '../types';

function Diff({ lines }: { lines: string[] }) {
  return (
    <pre class="code diff">
      {lines.slice(0, 400).map((l) => <span class={l.startsWith('+') && !l.startsWith('+++') ? 'add' : l.startsWith('-') && !l.startsWith('---') ? 'del' : l.startsWith('@@') ? 'hunk' : ''}>{l}{'\n'}</span>)}
      {lines.length > 400 ? <span class="muted">… {lines.length - 400} more lines</span> : null}
    </pre>
  );
}

function input(s: Step): Record<string, any> { return s.input && typeof s.input === 'object' ? s.input as Record<string, any> : {}; }

// The change an edit made, from whatever the record kept.
export function changeLines(s: Step, index = -1): string[] | null {
  const i = input(s);
  if (s.meta.changes && s.meta.changes.length) {
    const list = index >= 0 ? [s.meta.changes[index]].filter(Boolean) : s.meta.changes;
    return list.flatMap((ch) => {
      const body = ch.kind === 'add' && !/^@@/m.test(ch.diff) ? ch.diff.split('\n').map((l) => '+' + l) : ch.diff.split('\n');
      return list.length > 1 ? [`--- ${base(ch.path)} (${ch.kind})`, ...body] : body;
    });
  }
  if (s.meta.patch && s.meta.patch.length) return s.meta.patch;
  if (typeof i.old_string === 'string' || typeof i.new_string === 'string') return [...String(i.old_string || '').split('\n').map((l) => '-' + l), ...String(i.new_string || '').split('\n').map((l) => '+' + l)];
  if (Array.isArray(i.edits)) return i.edits.flatMap((e: any) => [...String(e.old_string || '').split('\n').map((l) => '-' + l), ...String(e.new_string || '').split('\n').map((l) => '+' + l)]);
  if (typeof i.content === 'string') return i.content.split('\n').map((l: string) => '+' + l);
  return null;
}

function Evidence({ c, s }: { c: RunData; s: Step }) {
  const i = input(s);
  const lines = s.sub === 'edit' ? changeLines(s) : null;
  const r = s.meta.research;
  return (
    <>
      {s.kind === 'think' || s.kind === 'say' || s.kind === 'you' ? (s.text ? <Clamp class={`block-text ${s.kind}`} text={s.text} lines={14} /> : null) : null}
      {s.meta.command || (s.sub === 'command' && i.command) ? <pre class="code cmd">{s.meta.command || i.command}</pre> : null}
      {lines ? <Diff lines={lines} /> : null}
      {s.sub === 'edit' && !lines ? <p class="muted small">The record of this edit doesn't include what changed.</p> : null}
      {r ? (
        <div class="research">
          {r.query ? <div><span class="label">Searched for</span> “{r.query}”</div> : null}
          {r.url ? <div><span class="label">Opened</span> <span class="mono small">{r.url}</span></div> : null}
          {r.pattern ? <div><span class="label">Looked for</span> “{r.pattern}”</div> : null}
          {r.pages && r.pages.length ? (
            <ul class="pages">{r.pages.slice(0, 12).map((p) => <li><b>{p.title || p.domain || 'Page'}</b><span class="mono small muted">{p.domain || (p.url ? base(p.url.replace(/^https?:\/\//, '').split('/')[0]) : '')}</span></li>)}</ul>
          ) : null}
          {r.kept ? <><span class="label">What it took from the page</span><Clamp class="block-text" text={r.kept} lines={8} /></> : null}
        </div>
      ) : null}
      {s.sub === 'image-gen' ? (
        <div class="research">
          {s.meta.revisedPrompt ? <><span class="label">Prompt, as the image model rewrote it</span><Clamp class="block-text" text={s.meta.revisedPrompt} lines={8} /></> : null}
          {s.meta.savedPath ? <div><span class="label">Saved as</span> <span class="mono small">{base(s.meta.savedPath)}</span></div> : null}
          <p class="honest">Image models only leave the prompt and the final picture. How the pixels were painted isn't recorded.</p>
        </div>
      ) : null}
      {s.sub === 'spawn-agent' && (s.meta.handoff || s.meta.helper) ? <Handoff c={c} s={s} /> : null}
      {Array.isArray(s.meta.plan) ? <ul class="plan">{s.meta.plan.map((p) => <li class={`plan-${p.status}`}><span class="plan-box" />{p.text}</li>)}</ul> : typeof s.meta.plan === 'string' ? <Clamp class="block-text" text={s.meta.plan} lines={14} /> : null}
      {s.output && s.kind !== 'say' && s.kind !== 'think' ? <><span class="label">What came back</span><Clamp class="code out" text={s.output} lines={12} /></> : null}
      {s.meta.noResult ? <p class="honest">No result was recorded for this step. The session may have ended or been interrupted before it finished.</p> : null}
      {s.meta.images ? <p class="muted small">{plural(s.meta.images, 'image')} came back with this step.</p> : null}
      {s.kind === 'tool' && s.sub !== 'edit' && s.sub !== 'command' && !r && s.input && Object.keys(i).length ? <><span class="label">Asked with</span><pre class="code small">{JSON.stringify(s.input, null, 1).slice(0, 3000)}</pre></> : null}
    </>
  );
}

function Handoff({ c, s }: { c: RunData; s: Step }) {
  const id = typeof s.meta.helper === 'string' ? s.meta.helper : s.meta.helper ? s.meta.helper.agent : [...c.agents.values()].find((a) => a.spawnedBy === s.id)?.id;
  const a = id ? c.agents.get(id) : null;
  const h = typeof s.meta.helper === 'object' ? s.meta.helper : null;
  return (
    <div class="handoff">
      {a ? <div class="handoff-h"><Mark agent={a} size={12} /><b>{a.name}</b><StateBadge state={a.state} label /></div> : null}
      {s.meta.handoff || a?.task ? <><span class="label">The job it was given</span><Clamp class="block-text" text={s.meta.handoff || a?.task || ''} lines={8} /></> : null}
      {h ? <p class="muted small">{[h.durationMs ? `worked ${dur(h.durationMs)}` : null, h.toolUses ? plural(h.toolUses, 'step') : null, h.tokens ? `${num(h.tokens)} tokens` : null].filter(Boolean).join(' · ')}</p> : null}
    </div>
  );
}

function Raw({ runId, stepId }: { runId: string; stepId: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => { setOpen(false); setText(null); }, [stepId]);
  const load = async () => {
    setOpen(!open);
    if (text) return;
    try { const r = await get<{ records: any[] }>(`/api/run/raw?id=${encodeURIComponent(runId)}&step=${encodeURIComponent(stepId)}`); setText(r.records.map((x) => `// ${x.source}\n${JSON.stringify(x.record ?? x.text, null, 2)}`).join('\n\n').slice(0, 200000)); }
    catch (e) { setText((e as Error).message); }
  };
  return (
    <div class="raw">
      <button class="link-btn" onClick={load}><Icon name="code" size={13} />{open ? 'Hide the original record' : 'Show the original record'}</button>
      {open ? <pre class="code small raw-pre">{text ?? 'Loading…'}</pre> : null}
    </div>
  );
}

function verb(s: Step, name: string) {
  if (s.kind === 'think') return `${name} thought`;
  if (s.kind === 'say') return `${name} said`;
  if (s.kind === 'you') return s.title;
  if (s.kind === 'model-call') return `${name} called ${s.title}`;
  return `${name}: ${s.title}`;
}

function StepView({ c, s }: { c: RunData; s: Step }) {
  const a = c.agents.get(s.agent);
  const name = a ? a.name || 'Agent' : 'Agent';
  const why = s.meta.why ? fullStep(c.byId.get(s.meta.why)) : null;
  const idx = c.steps.findIndex((x) => x.id === s.id);
  let call: Step | null = null, next: Step | null = null;
  for (let i = idx - 1; i >= 0 && i > idx - 400; i--) { const x = c.steps[i]; if (x.agent === s.agent && x.kind === 'model-call') { call = x; break; } }
  for (let i = idx + 1; i < c.steps.length && i < idx + 400; i++) { const x = c.steps[i]; if (x.agent === s.agent && readable(x) && x.kind !== 'think') { next = x; break; } }
  const d = stepDuration(s);
  const tok = call && call.meta.tokens;
  const made = [...c.artifacts.values()].filter((art) => art.versions.some((v) => v.step === s.id && !v.before));
  return (
    <div class="insp-step">
      <span class="eyebrow">At {clock(s.t)}</span>
      <div class="insp-title">
        {s.kind === 'you' ? <Icon name="you" size={16} /> : <Mark agent={a} size={16} />}
        <b>{s.kind === 'you' ? 'You' : verb(s, name)}</b>
      </div>
      <div class="insp-status">
        <Icon name={stepIcon(s)} size={14} /><StateBadge state={s.status} label />
        {d ? <span class="muted">took {dur(d)}</span> : null}
      </div>
      {why ? (
        <button class={`why why-${why.kind}`} onClick={() => pick(why.id)}>
          <span class="why-label">{why.kind === 'think' ? 'Thought just before' : 'Said just before'}</span>
          <span class="why-text">“{oneLine(why.text || why.title, 420)}”</span>
        </button>
      ) : null}
      <Evidence c={c} s={s} />
      {made.length ? (
        <div class="made">{made.map((art) => { const v = art.versions.find((x) => x.step === s.id)!; return <button class="chip" onClick={() => { artifactOpen.value = art.id; }}><Icon name="files" size={12} />{art.name} · v{v.n}</button>; })}</div>
      ) : null}
      <dl class="facts">
        {a && s.kind !== 'you' ? <><dt>Agent</dt><dd><Mark agent={a} size={10} /> {name}{a.role && a.role !== name ? ` (${a.role})` : ''}</dd></> : null}
        <dt>When</dt><dd class="mono">{clock(s.t)}{s.end && s.end !== s.t ? ` → ${clock(s.end)}` : ''}</dd>
        {call && s.kind !== 'model-call' ? <><dt>Model call</dt><dd><button class="link-btn" onClick={() => pick(call!.id)}>{modelLabel(call.meta.model) || call.title}{tok ? ` · ${num(tok.input + (tok.cacheRead || 0) + (tok.cacheWrite || 0))} in · ${num(tok.output)} out` : ''}</button></dd></> : null}
        {s.kind === 'model-call' && tok ? <><dt>Tokens</dt><dd class="mono">{num(tok.input)} new in · {num(tok.cacheRead)} from cache · {num(tok.output)} out</dd><dt>Timing</dt><dd class="muted">The record shows when the reply finished, not how long the call took.</dd></> : null}
        {s.files.length ? <><dt>Files</dt><dd class="mono small">{s.files.slice(0, 6).map(base).join(', ')}{s.files.length > 6 ? ` +${s.files.length - 6}` : ''}</dd></> : null}
        {next && next.t && s.t ? <><dt>Next</dt><dd><button class="link-btn" onClick={() => pick(next!.id)}>{oneLine(next.title, 60)}</button><span class="muted">{next.t - (s.end || s.t) >= 1000 ? `, ${dur(next.t - (s.end || s.t))} later` : ', right after'}</span></dd></> : null}
      </dl>
      <Raw runId={c.run.id} stepId={s.id} />
      {s.kind !== 'model-call' ? <Explain runId={c.run.id} stepId={s.id} /> : null}
    </div>
  );
}

function Overview({ c }: { c: RunData }) {
  const r = c.run;
  const st = r.stats;
  const [lo, hi] = c.range;
  return (
    <div class="insp-run">
      <span class="eyebrow">This run</span>
      <b class="insp-run-title">{r.title || r.aiTitle || oneLine(r.firstPrompt, 140) || 'Untitled run'}</b>
      <dl class="facts">
        <dt>From</dt><dd>{SOURCE_LABEL[r.source]}{r.versions.length ? <span class="muted"> {r.versions[r.versions.length - 1]}</span> : null}</dd>
        {r.cwd ? <><dt>Folder</dt><dd class="mono small" title={r.cwd}>{r.cwd}</dd></> : null}
        {r.branch ? <><dt>Branch</dt><dd class="mono small">{r.branch}</dd></> : null}
        <dt>Time</dt><dd class="mono">{clock(lo)} → {r.live ? 'now' : clock(hi)} <span class="muted">({dur(hi - lo)})</span></dd>
        {r.models.length ? <><dt>Models</dt><dd>{r.models.map(modelLabel).join(', ')}</dd></> : null}
        <dt>Steps</dt><dd>{[plural(st.tools, 'tool step'), st.edits ? plural(st.edits, 'edit') : null, st.commands ? plural(st.commands, 'command') : null, st.web ? `${st.web} web` : null].filter(Boolean).join(' · ')}</dd>
        {st.errors ? <><dt>Failed</dt><dd class="bad">{plural(st.errors, 'step')}</dd></> : null}
        {st.modelCalls ? <><dt>Model calls</dt><dd>{st.modelCalls} · {num(st.inputTokens + st.cacheReadTokens + st.cacheWriteTokens)} in · {num(st.outputTokens)} out</dd></> : null}
        {st.costUsd != null ? <><dt>Cost</dt><dd>${st.costUsd.toFixed(2)} <span class="muted">(as the agent counted it)</span></dd></> : null}
      </dl>
      <span class="eyebrow eyebrow-gap">Agents</span>
      <ul class="agent-list">
        {c.agentOrder.map((id) => c.agents.get(id)!).map((a) => (
          <li>
            <Mark agent={a} size={12} />
            <span class="agent-list-main">
              <b>{a.name}</b>
              <span class="muted small">{[a.kind === 'lead' ? 'lead' : a.role, modelLabel(a.model), a.effort].filter(Boolean).join(' · ')}</span>
              {a.doing && a.state === 'working' ? <span class="small">Now: {a.doing}</span> : null}
            </span>
            <span title={STATE_LABEL[a.state]}><StateBadge state={a.state} /></span>
          </li>
        ))}
      </ul>
      {r.limits.length ? (
        <>
          <span class="eyebrow eyebrow-gap">What these records can't show</span>
          <ul class="limits">{r.limits.map((l) => <li><Icon name="note" size={13} />{l.text}</li>)}</ul>
        </>
      ) : null}
      {Object.keys(r.unknown).length ? <p class="muted small">Some records were of a kind Glassbox doesn't know yet ({Object.values(r.unknown).reduce((a, b) => a + b, 0)}). They're kept, and the original record of each step is still available.</p> : null}
      <p class="muted small hint">Pick any step in the story or on the timeline to see why it happened and what it did.</p>
    </div>
  );
}

export function Inspector({ c }: { c: RunData }) {
  const s = selectedStep.value;
  const L = layout.value;
  return (
    <div class="insp-inner">
      {L.inspFloats || s ? (
        <div class="insp-tools">
          {s ? <button class="link-btn" onClick={backToLive}><Icon name="back" size={13} />Run overview</button> : <span />}
          {L.inspFloats ? <button class="icon-btn sm" aria-label="Close details" onClick={() => { inspectorOpen.value = false; }}><Icon name="close" size={13} /></button> : null}
        </div>
      ) : null}
      {s ? <StepView c={c} s={s} /> : <Overview c={c} />}
    </div>
  );
}
