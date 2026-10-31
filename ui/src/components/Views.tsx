// The other ways to look at a run, beside the story: research (searches → pages → what was
// kept), calls & context (every model call, what it was sent, how long it took), and
// direction (the plan over time and what came before each change).
import { researchUrl } from '../research-url';
import { signal } from '@preact/signals';
import { pick, selected, rev, settings, settingsOpen } from '../state';
import type { RunData } from '../state';
import { Icon, Mark, StateBadge, stepIcon } from '../icons';
import { clock, dur, num, oneLine, plural, modelLabel, base } from '../format';
import type { Step } from '../types';

export type View = 'story' | 'research' | 'calls' | 'direction';
export const view = signal<View>('story');

export function ViewTabs({ c }: { c: RunData }) {
  rev.value;
  const counts = { research: c.steps.filter((s) => s.sub === 'web').length, calls: c.steps.filter((s) => s.kind === 'model-call').length, direction: c.steps.filter((s) => s.sub === 'plan').length };
  const tabs: [View, string, number | null][] = [['story', 'Story', null], ['research', 'Research', counts.research], ['calls', 'Calls & context', counts.calls], ['direction', 'Direction', counts.direction]];
  return (
    <div class="view-tabs" role="tablist" aria-label="Ways to look at this run">
      {tabs.map(([v, label, n]) => (
        <button role="tab" aria-selected={view.value === v} class={view.value === v ? 'on' : ''} onClick={() => { view.value = v; }}>
          {label}{n ? <span class="count">{n}</span> : null}
        </button>
      ))}
    </div>
  );
}

// ---------- research ----------
const host = (u: string | null | undefined) => { if (!u) return ''; try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return base(u); } };

export function Research({ c }: { c: RunData }) {
  rev.value;
  const web = c.steps.filter((s) => s.sub === 'web');
  const searches = web.filter((s) => s.meta.research && (s.meta.research.query || s.meta.research.queries) && !s.meta.research.url);
  const reads = web.filter((s) => s.meta.research && s.meta.research.url);
  const usedRead = new Set<string>();
  const readsByUrl = new Map(reads.filter((x) => researchUrl(x.meta.research!.url)).map((x) => [researchUrl(x.meta.research!.url), x]));
  if (!web.length) return <div class="view-empty"><p>No web research in this run.</p><p class="muted">When an agent searches the web or reads a page, it shows up here: what it searched for, which pages came back, and what it took from each.</p></div>;
  return (
    <div class="view-scroll"><div class="view-inner">
      <p class="muted small">{plural(searches.length, 'search', 'searches')} · {plural(reads.length, 'page')} read{c.run.source === 'codex' ? ' · Codex records which pages it searched and opened, not what it kept from them' : ''}</p>
      {searches.map((s) => {
        const r = s.meta.research!;
        const pages = r.pages || [];
        const a = c.agents.get(s.agent);
        return (
          <div class={`rs-search ${selected.value === s.id ? 'on' : ''}`}>
            <button class="rs-q" onClick={() => pick(s.id)}><Icon name="search" size={14} /><b>“{r.query || (r.queries || []).join(' · ')}”</b><span class="muted small"><Mark agent={a} size={9} /> {a?.name} · {clock(s.t)}</span></button>
            {pages.length ? (
              <ul class="rs-pages">
                {pages.slice(0, 12).map((p) => {
                  const opened = readsByUrl.get(researchUrl(p.url));
                  if (opened) usedRead.add(opened.id);
                  return (
                    <li class={opened ? 'opened' : ''}>
                      <span class="rs-title">{p.title || host(p.url)}</span><span class="mono small muted">{p.domain || host(p.url)}</span>
                      {opened ? <button class="rs-kept" onClick={() => pick(opened.id)}><span class="label">Opened · what it took</span>{opened.meta.research!.kept ? oneLine(opened.meta.research!.kept, 260) : <span class="muted">The record doesn't say.</span>}</button> : null}
                    </li>
                  );
                })}
              </ul>
            ) : <p class="muted small rs-none">The record doesn't list the pages this search returned.</p>}
          </div>
        );
      })}
      {reads.filter((x) => !usedRead.has(x.id)).length ? <h3 class="section-h">Pages it read</h3> : null}
      {reads.filter((x) => !usedRead.has(x.id)).map((x) => (
        <button class={`rs-read ${selected.value === x.id ? 'on' : ''}`} onClick={() => pick(x.id)}>
          <span class="rs-title"><Icon name="web" size={13} />{x.title}</span>
          <span class="mono small muted">{x.meta.research!.url}</span>
          {x.meta.research!.kept ? <span class="small">{oneLine(x.meta.research!.kept, 300)}</span> : null}
        </button>
      ))}
    </div></div>
  );
}

// ---------- calls & context ----------
const tok = (chars: number | null | undefined) => (chars == null ? null : Math.round(chars / 4));

function Composition({ s }: { s: Step }) {
  const x = s.meta.context as any;
  if (!x) return <p class="muted small">This call's record doesn't say what it was sent. Claude Code 2.1.308 and later record it in the session; older sessions and Codex don't.</p>;
  const parts: [string, number | null, string][] = [['System prompt', tok(x.systemChars), 'var(--a4)'], [`Tools (${x.tools ?? '?'})`, tok(x.toolChars), 'var(--a1)'], ['Your messages and tool results', tok(x.userChars), 'var(--a3)'], ['Its own replies', tok(x.assistantChars), 'var(--a0)'], ['Other', tok(x.otherChars), 'var(--faint)']];
  const total = parts.reduce((n, p) => n + (p[1] || 0), 0) || 1;
  return (
    <div class="composition">
      <div class="comp-bar">{parts.filter((p) => p[1]).map((p) => <span style={{ width: `${(100 * (p[1] || 0)) / total}%`, background: p[2] }} title={`${p[0]}: about ${num(p[1])} tokens`} />)}</div>
      <ul class="comp-legend">{parts.filter((p) => p[1]).map((p) => <li><span class="sw" style={{ background: p[2] }} />{p[0]}<span class="mono">≈{num(p[1])}</span></li>)}</ul>
      <p class="muted small">{plural(x.messages, 'message')} in the conversation{x.images ? `, ${plural(x.images, 'image')}` : ''}{x.unknown ? ` (${x.unknown} not recorded)` : ''}. Sizes are estimated from characters (about four per token), so they're approximate.{x.effort ? ` Effort: ${x.effort}.` : ''}</p>
    </div>
  );
}

export function Calls({ c }: { c: RunData }) {
  rev.value;
  const calls = c.steps.filter((s) => s.kind === 'model-call');
  if (!calls.length) return <div class="view-empty"><p>No model calls recorded in this run.</p></div>;
  const measured = calls.filter((s) => s.meta.timing === 'measured').length;
  const size = (s: Step) => { const t = s.meta.tokens; return t ? (t.input || 0) + (t.cacheRead || 0) + (t.cacheWrite || 0) : 0; };
  const max = calls.reduce((n, s) => Math.max(n, size(s)), 1);
  const sel = calls.find((s) => s.id === selected.value) || calls[calls.length - 1];
  const totalCost = calls.reduce((n, s) => n + ((s.meta as any).costUsd || 0), 0);
  return (
    <div class="view-scroll"><div class="view-inner wide">
      <p class="muted small">
        {plural(calls.length, 'model call')} · {num(c.run.stats.inputTokens + c.run.stats.cacheReadTokens + c.run.stats.cacheWriteTokens)} tokens in · {num(c.run.stats.outputTokens)} out
        {totalCost ? ` · $${totalCost.toFixed(2)} measured` : ''}
        {measured ? ` · ${measured} timed` : c.run.source === 'codex' ? ' · Codex records tokens per call but not how long each took' : <> · <button class="link-btn" onClick={() => { settingsOpen.value = true; }}>Turn on model-call timing</button> to see how long each call took{settings.value && (settings.value as any).otel ? ' (on for new sessions)' : ''}</>}
      </p>
      <div class="calls-chart" role="img" aria-label="Context size of each model call">
        {calls.slice(-400).map((s) => {
          const t = s.meta.tokens || { input: 0, cacheRead: 0, output: 0 } as any;
          const a = c.agents.get(s.agent);
          const h = (size(s) / max) * 100;
          return (
            <button class={`cbar ${s.id === sel.id ? 'on' : ''}`} title={`${clock(s.t)} · ${s.title} · ${num(size(s))} in, ${num(t.output)} out`} onClick={() => pick(s.id)} style={{ '--c': `var(--a${(a ? a.mark : 0) % 8})` } as any}>
              <span class="cbar-cache" style={{ height: `${(((t.cacheRead || 0)) / max) * 100}%` }} />
              <span class="cbar-new" style={{ height: `${Math.max(0, h - ((t.cacheRead || 0) / max) * 100)}%` }} />
            </button>
          );
        })}
      </div>
      <p class="muted small">Each bar is one call: how much it was sent (pale: read from cache), coloured by agent.</p>
      <div class="call-detail">
        <div class="insp-title"><Mark agent={c.agents.get(sel.agent)} size={14} /><b>{c.agents.get(sel.agent)?.name} · {modelLabel((sel.meta as any).model) || sel.title}</b><span class="muted mono small">{clock(sel.t)}</span></div>
        <dl class="facts">
          <dt>Took</dt><dd>{sel.meta.timing === 'measured' ? <>{dur((sel.meta as any).durationMs)}{(sel.meta as any).ttftMs ? <span class="muted"> · first token after {dur((sel.meta as any).ttftMs)}</span> : null}</> : <span class="muted">Not measured: the record shows when the reply finished.</span>}</dd>
          {sel.meta.tokens ? <><dt>Tokens</dt><dd class="mono">{num(sel.meta.tokens.input)} new · {num(sel.meta.tokens.cacheRead)} cached · {num(sel.meta.tokens.cacheWrite || 0)} written to cache · {num(sel.meta.tokens.output)} out</dd></> : null}
          {(sel.meta as any).costUsd != null ? <><dt>Cost</dt><dd>${(sel.meta as any).costUsd.toFixed(4)}</dd></> : null}
        </dl>
        <span class="label">What it was sent</span>
        <Composition s={sel} />
      </div>
    </div></div>
  );
}

// ---------- direction ----------
type PlanItem = { text: string; status: string };
function planOf(s: Step): PlanItem[] | null { return Array.isArray(s.meta.plan) ? s.meta.plan : null; }

export function Direction({ c }: { c: RunData }) {
  rev.value;
  const plans = c.steps.filter((s) => s.sub === 'plan');
  const turns = c.steps.filter((s) => s.kind === 'you' && !s.meta.whileWorking);
  if (!plans.length) return <div class="view-empty"><p>No written plan in this run.</p><p class="muted">When an agent keeps a to-do list or proposes a plan, every change to it shows up here with what came before it: your messages, failed or blocked steps, research.</p></div>;
  const previousPlans = new Map<string, PlanItem[]>();
  const previousTimes = new Map<string, number>();
  const relevant = new Map<string, Step[]>();
  for (const s of c.steps) { if (s.kind === 'you' || s.status === 'failed' || s.status === 'blocked' || s.sub === 'web' || s.kind === 'compaction') { const list = relevant.get(s.agent) || []; list.push(s); relevant.set(s.agent, list); } }
  return (
    <div class="view-scroll"><div class="view-inner">
      <p class="muted small">{plural(plans.length, 'plan change')} across {plural(turns.length, 'request')}.</p>
      {plans.map((p) => {
        const items = planOf(p);
        const before = (relevant.get(p.agent) || []).filter((s) => s.t && p.t && s.t > (previousTimes.get(p.agent) || 0) && s.t < p.t && s.agent === p.agent
          && s.kind !== 'hook' && ((s.kind === 'you') || s.status === 'failed' || s.status === 'blocked' || s.sub === 'web' || s.kind === 'compaction'));
        const old = previousPlans.get(p.agent) || null;
        const added = items && old ? items.filter((i) => !old.some((o) => o.text === i.text)) : [];
        const dropped = items && old ? old.filter((o) => !items.some((i) => i.text === o.text)) : [];
        const done = items && old ? items.filter((i) => (i.status === 'completed' || i.status === 'done') && old.some((o) => o.text === i.text && o.status !== i.status)) : [];
        if (items) previousPlans.set(p.agent, items); previousTimes.set(p.agent, p.t || previousTimes.get(p.agent) || 0);
        const a = c.agents.get(p.agent);
        return (
          <div class={`dir-entry ${selected.value === p.id ? 'on' : ''}`}>
            <button class="dir-h" onClick={() => pick(p.id)}><Icon name="plan" size={14} /><b>{p.title}</b><span class="muted small"><Mark agent={a} size={9} /> {a?.name} · {clock(p.t)}</span></button>
            {before.length ? (
              <div class="dir-cause"><span class="label">Came after</span>
                {before.slice(-3).map((s) => <button class="dir-cause-i" onClick={() => pick(s.id)}><Icon name={stepIcon(s)} size={12} />{s.kind === 'you' ? `You: “${oneLine(s.text || s.title, 90)}”` : `${oneLine(s.title, 80)}`}{s.status === 'failed' || s.status === 'blocked' ? <StateBadge state={s.status} /> : null}</button>)}
              </div>
            ) : null}
            {old && items ? (
              <p class="small dir-change">{[added.length ? `${plural(added.length, 'step')} added` : null, dropped.length ? `${dropped.length} dropped` : null, done.length ? `${done.length} done` : null].filter(Boolean).join(' · ') || 'Same steps, reworded or reordered'}</p>
            ) : null}
            {items ? (
              <ul class="plan">{items.map((i) => <li class={`plan-${i.status}${added.includes(i) ? ' plan-new' : ''}`}><span class="plan-box" />{i.text}</li>)}{dropped.map((o) => <li class="plan-dropped"><span class="plan-box" />{o.text}</li>)}</ul>
            ) : typeof p.meta.plan === 'string' ? <p class="small">{oneLine(p.meta.plan, 400)}</p> : null}
          </div>
        );
      })}
    </div></div>
  );
}
