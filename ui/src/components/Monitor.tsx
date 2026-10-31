// The monitor: one thing being made, played version by version. Pictures, pages, documents,
// data and code each get a fitting view; every version shows who made it, when, and the
// thought just before. Modes: after, before, overlay (pictures), side by side, changes.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import { artifactOpen, selected, pick, playhead, fullStep, rev, prefs } from '../state';
import type { RunData } from '../state';
import { get, post, download } from '../api';
import { Icon, Mark } from '../icons';
import { clock, dur, oneLine, plural, base } from '../format';
import { diffLines } from '../diff';
import type { Op } from '../diff';
import { Markdown } from '../markdown';
import type { Artifact } from '../types';

interface V { i: number; n: number; before: boolean; op: string; step: string | null; t: number | null; status: string; note: string | null; mime: string; hash: string | null; binary: boolean; size: number | null; deleted: boolean; diff: string | null; url: string | null }
interface VersionsResp { artifact: { id: string; name: string; path: string; kind: string }; canRender: boolean; versions: V[] }

type Mode = 'after' | 'before' | 'overlay' | 'side' | 'changes';

const texts = new Map<string, Promise<string | null>>();
function textOf(run: string, a: string, i: number, hash: string | null) {
  const k = `${run}/${a}/${i}/${hash}`;
  if (texts.size >= 64 && !texts.has(k)) texts.delete(texts.keys().next().value!);
  if (!texts.has(k)) texts.set(k, get<{ text: string | null }>(`/api/artifact/text?id=${encodeURIComponent(run)}&a=${a}&i=${i}`).then((r) => r.text).catch(() => { texts.delete(k); return null; }));
  return texts.get(k)!;
}

function useText(run: string, a: string, v: V | null | undefined) {
  const [t, setT] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setT(null);
    if (v && !v.binary && v.url) textOf(run, a, v.i, v.hash).then((x) => { if (live) setT(x); });
    return () => { live = false; };
  }, [run, a, v && v.i, v && v.hash]);
  return t;
}

function viewKind(a: { kind: string; path: string }, v: V | null) {
  if (a.kind === 'page-shot' || (v && v.binary)) return 'picture';
  const e = (a.path.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
  if (e === 'svg') return 'svg';
  if (e === 'html' || e === 'htm') return 'page';
  if (e === 'md' || e === 'markdown') return 'doc';
  if (e === 'csv' || e === 'tsv') return 'table';
  return 'code';
}

// ---------- views ----------
function Picture({ url, alt }: { url: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  return failed ? <div class="preview-failure" role="status"><Icon name="image-view" size={32} /><b>Preview unavailable</b><p>This file could not be displayed. Open Changes to inspect the recorded content, or try another version.</p><button class="btn" onClick={() => setFailed(false)}>Try preview again</button></div> : <img class="pic" src={url} alt={alt} draggable={false} onError={() => setFailed(true)} />;
}

// A live page in a sandbox, drawn at desktop width and scaled to fit.
function Page({ url, title }: { url: string; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setScale(Math.min(1, el.clientWidth / 1280, el.clientHeight / 800)));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  return (
    <div class="page-box" ref={box}>
      <iframe class="page-frame" title={title} src={url} sandbox="allow-scripts" style={{ transform: `scale(${scale})`, width: '1280px', height: '800px' }} />
    </div>
  );
}

function Table({ text }: { text: string }) {
  const sep = text.includes('\t') && !text.includes(',') ? '\t' : ',';
  const rows = text.split(/\r?\n/).filter(Boolean).slice(0, 300).map((l) => {
    const out: string[] = []; let cur = '', q = false;
    for (let i = 0; i < l.length; i++) { const ch = l[i]; if (ch === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (ch === sep && !q) { out.push(cur); cur = ''; } else cur += ch; }
    out.push(cur); return out;
  });
  const head = rows[0] || [];
  const numCol = head.findIndex((_, ci) => ci > 0 && rows.slice(1).every((r) => r[ci] === undefined || r[ci] === '' || isFinite(Number(r[ci]))));
  const vals = numCol > 0 ? rows.slice(1, 41).map((r) => ({ label: r[0], v: Number(r[numCol]) || 0 })) : [];
  const max = Math.max(1e-9, ...vals.map((x) => Math.abs(x.v)));
  return (
    <div class="table-view">
      {vals.length > 1 ? (
        <svg class="mini-chart" viewBox={`0 0 ${vals.length * 22} 120`} preserveAspectRatio="none" role="img" aria-label={`${head[numCol]} by ${head[0]}`}>
          {vals.map((x, i) => { const h = (Math.abs(x.v) / max) * 110; return <rect x={i * 22 + 3} y={118 - h} width="16" height={h} rx="2"><title>{`${x.label}: ${x.v}`}</title></rect>; })}
        </svg>
      ) : null}
      {vals.length > 1 ? <p class="muted small">Bars: {head[numCol]} for the first {vals.length} rows.</p> : null}
      <div class="table-scroll"><table class="md-table"><tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => (ri === 0 ? <th key={ci}>{c}</th> : <td key={ci}>{c}</td>))}</tr>)}</tbody></table></div>
    </div>
  );
}

// Code or any text: changed lines (against the version before) are highlighted.
function CodeView({ text, prev }: { text: string; prev: string | null }) {
  const ops: Op[] | null = useMemo(() => (prev != null ? diffLines(prev, text) : null), [text, prev]);
  const lines = ops ? ops.filter((o) => o.t !== '-') : text.split('\n').map((line) => ({ t: '=' as const, line }));
  const first = lines.findIndex((l) => l.t === '+');
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => { const el = ref.current?.querySelector('.hl-add'); if (el) (el as HTMLElement).scrollIntoView({ block: 'center' }); }, [text]);
  return (
    <pre class="code big code-view" ref={ref}>
      {lines.slice(0, 5000).map((l, i) => <span class={l.t === '+' ? 'hl-add' : ''} key={i}><span class="ln">{i + 1}</span>{l.line}{'\n'}</span>)}
      {first < 0 && ops ? <span class="muted">{'\n'}No lines changed in this version.</span> : null}
    </pre>
  );
}

function Changes({ ops }: { ops: Op[] }) {
  // Only the changed parts, with three lines around each.
  const keep = new Set<number>();
  ops.forEach((o, i) => { if (o.t !== '=') for (let k = i - 3; k <= i + 3; k++) keep.add(k); });
  const out: JSX.Element[] = [];
  let gap = false;
  ops.forEach((o, i) => {
    if (!keep.has(i)) { if (!gap) out.push(<span class="hunk" key={`g${i}`}>{'⋯\n'}</span>); gap = true; return; }
    gap = false;
    out.push(<span key={i} class={o.t === '+' ? 'add' : o.t === '-' ? 'del' : ''}>{o.t === '=' ? ' ' : o.t} {o.line}{'\n'}</span>);
  });
  return <pre class="code diff big">{out.length ? out : <span class="muted">No changes.</span>}</pre>;
}

function Stage({ kind, run, a, v, prevV, mode, mix, livePage, canRender }: { kind: string; run: string; a: VersionsResp['artifact']; v: V; prevV: V | null; mode: Mode; mix: number; livePage: boolean; canRender: boolean }) {
  const text = useText(run, a.id, v);
  const prevText = useText(run, a.id, prevV);
  const visual = kind === 'picture' || kind === 'svg' || kind === 'page';
  const show = (x: V | null, t: string | null, label: string) => {
    if (!x) return <p class="muted stage-empty">There's no earlier version to compare with.</p>;
    if (!x.url) return <p class="honest">{x.note || 'This version can\'t be shown.'}</p>;
    if (kind === 'picture' || kind === 'svg') return <Picture url={x.url} alt={`${a.name} ${label}`} />;
    // Pages show Edge's picture of that version (exact, and comparable); "Live page" runs the real thing.
    if (kind === 'page') return canRender && !livePage ? <Picture url={`/api/artifact/render?id=${encodeURIComponent(run)}&a=${a.id}&i=${x.i}`} alt={`${a.name} ${label}`} /> : <Page url={x.url} title={`${a.name} ${label}`} />;
    if (t == null) return <span class="spinner" aria-label="Loading" />;
    if (kind === 'doc') return <div class="doc-view"><Markdown text={t} /></div>;
    if (kind === 'table') return <Table text={t} />;
    return <CodeView text={t} prev={x === v ? prevText : null} />;
  };
  if (mode === 'changes') {
    if (!v.url && v.diff) return <pre class="code diff big">{v.diff.split('\n').map((l, i) => <span key={i} class={l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('@@') ? 'hunk' : ''}>{l}{'\n'}</span>)}</pre>;
    if (text == null) return v.binary ? <p class="muted">Pictures are compared with Overlay or Side by side.</p> : <span class="spinner" aria-label="Loading" />;
    return <Changes ops={diffLines(prevText ?? '', text)} />;
  }
  if (mode === 'before') return show(prevV, prevText, 'before');
  if (mode === 'side') return <div class="side"><div class="side-cell"><span class="side-label">Before</span>{show(prevV, prevText, 'before')}</div><div class="side-cell"><span class="side-label">After</span>{show(v, text, 'after')}</div></div>;
  if (mode === 'overlay' && visual && prevV && prevV.url) {
    return (
      <div class="overlay">
        <div class="overlay-layer">{show(prevV, prevText, 'before')}</div>
        <div class="overlay-layer" style={{ opacity: mix }}>{show(v, text, 'after')}</div>
      </div>
    );
  }
  if (!v.url) return (
    <div class="missing-view">
      <p class="honest">{v.note || 'This version can\'t be shown.'}</p>
      {v.diff ? <><span class="label">What the record shows changed</span><pre class="code diff big">{v.diff.split('\n').slice(0, 800).map((l, i) => <span key={i} class={l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('@@') ? 'hunk' : ''}>{l}{'\n'}</span>)}</pre></> : null}
    </div>
  );
  return show(v, text, 'after');
}

// ---------- image-model card: prompt → revised prompt → inputs → final ----------
function ImageCard({ c, v }: { c: RunData; v: V }) {
  const s = v.step ? fullStep(c.byId.get(v.step)) : null;
  const gb = !!(s && /glassbox_image$/.test(s.tool || ''));
  return (
    <div class="image-card">
      <div class="ic-step"><span class="label">Prompt the agent wrote</span>{s && s.meta.prompt ? <p class="ic-prompt">{oneLine(String(s.meta.prompt), 600)}</p> : <p class="muted">Not recorded. Codex keeps only the prompt after the image model rewrote it.</p>}</div>
      <Icon name="chev" size={16} />
      <div class="ic-step"><span class="label">Prompt as the model rewrote it</span>{s && s.meta.revisedPrompt ? <p class="ic-prompt">{oneLine(s.meta.revisedPrompt, 600)}</p> : <p class="muted">{gb ? 'None: this model uses the prompt as given.' : '—'}</p>}</div>
      <Icon name="chev" size={16} />
      <div class="ic-step"><span class="label">Reference images</span><p class="muted">{s && s.meta.images ? plural(s.meta.images, 'image') : 'None recorded.'}</p></div>
      {gb ? <p class="honest">{s && s.meta.previews ? `Made through Glassbox's image tool, which kept ${plural(s.meta.previews as number, 'real preview')} the model sent while drawing. Step back through the versions to see them.` : "Made through Glassbox's image tool. The model sent no previews this time."}</p>
        : <p class="honest">The image model's drawing process isn't recorded anywhere: there are no in-between pictures, only the final one.</p>}
    </div>
  );
}

export function Monitor({ c, a }: { c: RunData; a: Artifact }) {
  const [data, setData] = useState<VersionsResp | null>(null);
  const [retry, setRetry] = useState(0);
  const [fileError, setFileError] = useState<string | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('after');
  const [mix, setMix] = useState(0.5);
  const [auto, setAuto] = useState(false);
  const [livePage, setLivePage] = useState(false);
  const r = rev.value;
  const sig = a.versions.map((v) => `${v.key}:${v.status}`).join('|');
  useEffect(() => {
    let live = true; setErr(null);
    get<VersionsResp>(`/api/artifact/versions?id=${encodeURIComponent(c.run.id)}&a=${a.id}`).then((d) => { if (live) setData(d); }).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, [c.run.id, a.id, sig, retry]);

  const list = data ? data.versions.filter((v) => !v.before) : [];
  const at = playhead.value;
  let cur = list.find((v) => v.step && v.step === selected.value) || null;
  if (!cur && at != null) cur = [...list].reverse().find((v) => (v.t || 0) <= at) || null;
  if (!cur) cur = list[list.length - 1] || null;
  // "Before" = the nearest earlier version that has content (a backup counts).
  const prev = cur && data ? [...data.versions.slice(0, cur.i)].reverse().find((v) => v.url || v.binary) || null : null;
  const kind = data ? viewKind(data.artifact, cur) : 'code';
  const visual = kind === 'picture' || kind === 'svg' || kind === 'page';

  // Play through the versions: each one becomes the picked step, so every view follows.
  useEffect(() => {
    if (!auto || !list.length) return;
    let i = cur ? list.indexOf(cur) : -1;
    if (i >= list.length - 1) i = -1;
    const tick = () => { if (document.hidden) return; i++; if (i >= list.length) { setAuto(false); return; } const s = list[i].step; if (s) pick(s, false); };
    tick();
    const t = setInterval(tick, prefs.value.motion === 'reduced' ? 1600 : 1100);
    return () => clearInterval(t);
  }, [auto, data]);

  const step = cur && cur.step ? fullStep(c.byId.get(cur.step)) : null;
  const maker = step ? c.agents.get(step.agent) : null;
  const why = step && step.meta.why ? fullStep(c.byId.get(step.meta.why)) : null;
  const cmd = step && step.sub === 'command';
  void r;

  if (err) return <div class="center-msg"><Icon name="warn" size={26} /><p role="alert">{err}</p><div class="button-row"><button class="btn" onClick={() => { artifactOpen.value = null; }}>Back to results</button><button class="btn primary" onClick={() => { setErr(null); setRetry(retry + 1); }}>Try again</button></div></div>;
  const modes: [Mode, string][] = visual ? [['after', 'After'], ['before', 'Before'], ['overlay', 'Overlay'], ['side', 'Side by side'], ['changes', 'Changes']] : [['after', 'After'], ['before', 'Before'], ['side', 'Side by side'], ['changes', 'Changes']];
  const real = list.filter((v) => v.status !== 'unchanged');

  return (
    <div class="monitor">
      <div class="monitor-bar">
        <button class="btn subtle" aria-label="Back to results" onClick={() => { artifactOpen.value = null; }}><Icon name="back" size={14} />Results</button>
        <span class="tag mono">{a.name}{cur ? ` · v${cur.n} of ${real.length}` : ''}</span>
        <button class="btn subtle" disabled={revealing || !cur?.url} onClick={async () => { if (!cur) return; setRevealing(true); setFileError(null); try { await download(`/api/artifact/download?id=${encodeURIComponent(c.run.id)}&a=${a.id}&i=${cur.i}`, a.name); } catch (e) { setFileError((e as Error).message); } finally { setRevealing(false); } }}><Icon name="download" size={14} />Download version</button>
        <button class="btn subtle" disabled={revealing} title={a.path} onClick={async () => { setRevealing(true); setFileError(null); try { await post('/api/reveal', { path: a.path }); } catch (e) { setFileError((e as Error).message); } finally { setRevealing(false); } }}><Icon name="folder" size={14} />{revealing ? 'Opening…' : 'File location'}</button>
        {cur && cur.status === 'rebuilt' ? <span class="tag" title={cur.note || 'Rebuilt from the recorded changes'}>rebuilt</span> : null}
        {cur && cur.status === 'missing' ? <span class="tag tag-warn">can't rebuild</span> : null}
        <span class="grow" />
        <span class="seg" role="radiogroup" aria-label="Compare">
          {modes.map(([m, label]) => <button role="radio" aria-checked={mode === m} class={mode === m ? 'on' : ''} onClick={() => setMode(m)}>{label}</button>)}
        </span>
        {mode === 'overlay' && visual ? <input class="mix" type="range" min="0" max="1" step="0.01" value={mix} aria-label="Before and after mix" onInput={(e) => setMix(+(e.target as HTMLInputElement).value)} /> : null}
        {kind === 'page' && data && data.canRender ? <button class={`btn sm ${livePage ? '' : 'ghost'}`} aria-pressed={livePage} title="Run the page itself, in a sandbox, instead of a picture of it" onClick={() => setLivePage(!livePage)}><Icon name="web" size={12} />Live page</button> : null}
        <button class={`btn sm ${auto ? '' : 'ghost'}`} onClick={() => setAuto(!auto)} title="Play every version in order">{auto ? <><Icon name="pause" size={12} />Stop</> : <><Icon name="play" size={12} />Play the build</>}</button>
      </div>
      {fileError ? <p class="notice bad" role="alert">{fileError}</p> : null}
      <div class={`stage stage-${kind}`}>
        {!data ? <span class="spinner" aria-label="Loading versions" /> : !cur ? <p class="muted">No versions yet.</p> : <Stage kind={kind} run={c.run.id} a={data.artifact} v={cur} prevV={prev} mode={mode} mix={mix} livePage={livePage} canRender={data.canRender} />}
      </div>
      {cur ? (
        <div class="version-info">
          <div class="version-h">
            <Mark agent={maker} size={13} /><b>{maker ? maker.name : 'Agent'}</b>
            <span class="muted">{cur.op === 'create' ? 'created it' : cur.op === 'write' ? 'wrote it' : cur.op === 'delete' ? 'deleted it' : cur.op === 'generate' ? 'made it with an image model' : cur.op === 'preview' ? 'the image model showed this while drawing (a real preview it streamed back)' : cur.op === 'changed' ? (cmd ? 'changed it with a command' : 'it changed on disk') : cur.op === 'snapshot' ? 'Glassbox took this picture of the running page' : 'changed it'} at <span class="mono">{clock(cur.t)}</span>{step && step.end && step.t ? ` · took ${dur(step.end - step.t)}` : ''}</span>
            {cur.status !== 'exact' && cur.note ? <span class="muted small" title={cur.note}>· {oneLine(cur.note, 90)}</span> : null}
            <span class="grow" />
            {step ? <button class="link-btn" onClick={() => pick(step.id)}>The step</button> : null}
          </div>
          {why ? <button class={`why why-${why.kind}`} onClick={() => pick(why.id)}><span class="why-label">{why.kind === 'think' ? 'Thought just before' : 'Said just before'}</span><span class="why-text">“{oneLine(why.text || why.title, 300)}”</span></button> : null}
          {cmd ? <p class="muted small">Made by: <span class="mono">{oneLine(step!.meta.command || step!.title, 140)}</span></p> : null}
          {cur.op === 'generate' || cur.op === 'preview' ? <ImageCard c={c} v={cur} /> : null}
        </div>
      ) : null}
      <div class="vstrip" role="group" aria-label="Versions">
        {list.map((v) => (
          <button class={`vthumb ${v === cur ? 'on' : ''} st-${v.status}`} title={`v${v.n} · ${v.op} · ${clock(v.t)}${v.note ? ' · ' + v.note : ''}`} onClick={() => v.step && pick(v.step, false)}>
            {(kind === 'picture' || kind === 'svg') && v.url ? <img src={v.url} alt="" loading="lazy" draggable={false} /> : kind === 'page' && v.url && data && data.canRender ? <img src={`/api/artifact/render?id=${encodeURIComponent(c.run.id)}&a=${a.id}&i=${v.i}`} alt="" loading="lazy" draggable={false} /> : <span class="vthumb-n mono">{v.status === 'unchanged' ? '×' : `v${v.n}`}</span>}
            <span class="vthumb-label mono">{v.status === 'unchanged' ? '×' : `v${v.n}`}</span>
          </button>
        ))}
        <span class="muted small vstrip-count">{plural(real.length, 'version')}{list.length > real.length ? ` · ${list.length - real.length} refused or failed` : ''}</span>
      </div>
      <span class="sr-only">{base(a.path)}</span>
    </div>
  );
}
