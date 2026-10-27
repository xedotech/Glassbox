// The bin: things being made (newest change first), plus the run's research and plan.
import { artifactOpen, pick, selected, previewUrl } from '../state';
import type { RunData } from '../state';
import { Icon, Mark } from '../icons';
import { plural } from '../format';
import type { Artifact, Step } from '../types';

const KIND_ICON: Record<string, string> = { image: 'image-gen', svg: 'image-gen', page: 'web', 'page-shot': 'web', style: 'code', doc: 'read', data: 'plan', code: 'code', other: 'files' };

function lastChange(a: Artifact) { return a.versions.reduce((m, v) => Math.max(m, v.t || 0), 0); }

function ArtifactRow({ c, a }: { c: RunData; a: Artifact }) {
  const made = a.versions.filter((v) => !v.before && v.status !== 'failed' && v.status !== 'blocked');
  const maker = c.agents.get(a.madeBy[a.madeBy.length - 1] || '');
  const generated = a.versions.some((v) => v.op === 'generate');
  const on = artifactOpen.value === a.id;
  // Pictures show their latest version as the tile.
  let thumb: string | null = null;
  if (a.kind === 'svg' || a.kind === 'image' || a.kind === 'page-shot') {
    for (let i = a.versions.length - 1; i >= 0; i--) if (a.versions[i].status === 'done') { thumb = previewUrl(c.run.id, a, i); break; }
  }
  return (
    <button class={`bin-row ${on ? 'on' : ''}`} title={a.path} onClick={() => { artifactOpen.value = on ? null : a.id; }}>
      <span class={`bin-tile kind-${a.kind}`}>{thumb ? <img src={thumb} alt="" loading="lazy" draggable={false} /> : <Icon name={KIND_ICON[a.kind] || 'files'} size={18} />}</span>
      <span class="bin-text">
        <b class="mono">{a.name}</b>
        <span class="muted small">{generated ? 'image model' : plural(made.length, 'version')}{maker ? <> · <Mark agent={maker} size={9} /> {maker.name}</> : null}</span>
      </span>
    </button>
  );
}

function SummaryRow({ icon, tone, title, sub, step }: { icon: string; tone: string; title: string; sub: string; step: Step | null }) {
  return (
    <button class={`bin-row ${step && selected.value === step.id ? 'on' : ''}`} disabled={!step} onClick={() => step && pick(step.id)}>
      <span class={`bin-tile tone-${tone}`}><Icon name={icon} size={18} /></span>
      <span class="bin-text"><b>{title}</b><span class="muted small">{sub}</span></span>
    </button>
  );
}

export function Bin({ c }: { c: RunData }) {
  const arts = [...c.artifacts.values()].filter((a) => a.versions.some((v) => !v.before)).sort((x, y) => lastChange(y) - lastChange(x));
  const web = c.steps.filter((s) => s.sub === 'web');
  const searches = web.filter((s) => s.meta.research && (s.meta.research.action === 'search' || (!s.meta.research.action && s.tool === 'WebSearch') || s.tool === 'WebSearch'));
  const pages = web.length - searches.length + searches.reduce((n, s) => n + ((s.meta.research && s.meta.research.pages) || []).length, 0);
  const plans = c.steps.filter((s) => s.sub === 'plan' && s.meta.plan);
  const lastPlan = plans[plans.length - 1] || null;
  let planSub = '';
  if (lastPlan && Array.isArray(lastPlan.meta.plan)) {
    const items = lastPlan.meta.plan;
    planSub = `${items.filter((x) => x.status === 'completed' || x.status === 'done').length} of ${items.length} done`;
  } else if (lastPlan) planSub = 'a written plan';
  if (plans.length > 1) planSub += ` · changed ${plural(plans.length - 1, 'time')}`;

  return (
    <div class="bin-inner">
      <span class="eyebrow">Things being made</span>
      {arts.length ? arts.map((a) => <ArtifactRow c={c} a={a} />) : <p class="muted small bin-empty">Nothing made or changed yet. Files the agents write or edit appear here, with every version.</p>}
      {web.length || lastPlan ? <span class="eyebrow eyebrow-gap">Along the way</span> : null}
      {web.length ? <SummaryRow icon="web" tone="web" title="Research" sub={`${plural(searches.length, 'search', 'searches')} · ${plural(pages, 'page')}`} step={web[web.length - 1]} /> : null}
      {lastPlan ? <SummaryRow icon="plan" tone="plan" title="Plan" sub={planSub} step={lastPlan} /> : null}
    </div>
  );
}
