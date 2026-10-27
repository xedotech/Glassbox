// The monitor: one thing being made, as its versions. Pick a version to see what changed,
// who made it and the thought just before. Follows the playhead: the version current at
// the picked moment is the one shown.
import { artifactOpen, selected, pick, playhead, fullStep } from '../state';
import type { RunData } from '../state';
import { Icon, Mark, StateBadge } from '../icons';
import { clock, oneLine, plural } from '../format';
import { changeLines } from './Inspector';
import type { Artifact, Version } from '../types';

export function Monitor({ c, a }: { c: RunData; a: Artifact }) {
  const versions = a.versions.filter((v) => !v.before);
  const real = versions.filter((v) => v.status !== 'failed' && v.status !== 'blocked');
  // The version made by the picked step, else the latest one at the playhead.
  const at = playhead.value;
  let cur: Version | undefined = versions.find((v) => v.step && v.step === selected.value);
  if (!cur && at != null) cur = [...versions].reverse().find((v) => (v.t || 0) <= at);
  if (!cur) cur = versions[versions.length - 1];
  const step = cur && cur.step ? fullStep(c.byId.get(cur.step)) : null;
  const maker = step ? c.agents.get(step.agent) : null;
  const why = step && step.meta.why ? c.byId.get(step.meta.why) : null;
  const index = cur && cur.ref && typeof cur.ref.index === 'number' ? cur.ref.index : -1;
  const lines = step ? changeLines(step, index) : null;
  const added = lines ? lines.filter((l) => l.startsWith('+') && !l.startsWith('+++')).length : 0;
  const removed = lines ? lines.filter((l) => l.startsWith('-') && !l.startsWith('---')).length : 0;

  return (
    <div class="monitor">
      <div class="monitor-bar">
        <button class="icon-btn sm" aria-label="Back to the story" title="Back to the story" onClick={() => { artifactOpen.value = null; }}><Icon name="back" size={14} /></button>
        <span class="tag mono">{a.name}{cur ? ` · v${cur.n} of ${real.length}` : ''}</span>
        {lines ? <span class="tag tag-add mono">+{added}{removed ? ` −${removed}` : ''} lines</span> : null}
        <span class="grow" />
        <span class="muted small mono" title={a.path}>{oneLine(a.path, 70)}</span>
      </div>
      <div class="monitor-body">
        {cur && step ? (
          <div class="version">
            <div class="version-h">
              <Mark agent={maker} size={14} /><b>{maker ? maker.name : 'Agent'}</b>
              <span class="muted">{cur.op === 'create' ? 'created it' : cur.op === 'write' ? 'wrote it' : cur.op === 'delete' ? 'deleted it' : cur.op === 'generate' ? 'made it with an image model' : 'changed it'} at <span class="mono">{clock(cur.t)}</span></span>
              <StateBadge state={cur.status} label />
            </div>
            {why ? <button class={`why why-${why.kind}`} onClick={() => pick(why.id)}><span class="why-label">{why.kind === 'think' ? 'Thought just before' : 'Said just before'}</span><span class="why-text">“{oneLine(why.text || why.title, 420)}”</span></button> : null}
            {lines ? (
              <pre class="code diff big">{lines.slice(0, 600).map((l) => <span class={l.startsWith('+') && !l.startsWith('+++') ? 'add' : l.startsWith('-') && !l.startsWith('---') ? 'del' : l.startsWith('@@') ? 'hunk' : ''}>{l}{'\n'}</span>)}</pre>
            ) : cur.op === 'generate' ? (
              <p class="honest">The image model's final picture is saved{step.meta.savedPath ? ` as ${step.meta.savedPath}` : ''}. Its prompt is in the details panel.</p>
            ) : <p class="muted">The record of this version doesn't include what changed.</p>}
          </div>
        ) : <p class="muted">No versions yet.</p>}
      </div>
      <div class="vstrip" role="group" aria-label="Versions">
        {versions.map((v) => {
          const on = v === cur;
          return (
            <button class={`vchip ${on ? 'on' : ''} st-${v.status}`} title={`${v.op} · ${clock(v.t)}`} onClick={() => v.step && pick(v.step)}>
              <span class="mono">{v.status === 'failed' || v.status === 'blocked' ? '×' : `v${v.n}`}</span>
            </button>
          );
        })}
        <span class="muted small">{plural(real.length, 'version')}{versions.length > real.length ? `, ${versions.length - real.length} refused or failed` : ''}</span>
      </div>
    </div>
  );
}
