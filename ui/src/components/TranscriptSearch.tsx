import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { get } from '../api';
import { go, runs } from '../state';
import { Dialog } from './Dialog';
import { Icon } from '../icons';
export const transcriptSearchOpen = signal(false);
export const searchQuerySeed = signal('');
export const searchTarget = signal<{ run: string; step: string } | null>(null);
interface Hit { run: string; task: string; step: string; title: string; snippet: string; project: string; }
interface Page { results: Hit[]; cursor: string | null; session: string; scanned: number; total: number; scope: string; limitations: string[]; }
function Excerpt({ text, query }: { text: string; query: string }) {
  const clean = text.replace(/\s+/g, ' ').trim();
  const at = clean.toLowerCase().indexOf(query.trim().toLowerCase());
  return <p class="transcript-excerpt">{at < 0 ? clean : <>{clean.slice(0, at)}<mark>{clean.slice(at, at + query.trim().length)}</mark>{clean.slice(at + query.trim().length)}</>}</p>;
}
export function TranscriptSearch() {
  const [query, setQuery] = useState(() => { const seed = searchQuerySeed.value; searchQuerySeed.value = ''; return seed; });
  const [project, setProject] = useState('');
  const [hits, setHits] = useState<Hit[]>([]); const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null); const request = useRef(0);
  const projects = [...new Set(runs.value.map((r) => r.cwd).filter(Boolean))] as string[];
  const cancel = () => { request.current++; controller.current?.abort(); controller.current = null; setBusy(false); };
  const close = () => { cancel(); transcriptSearchOpen.value = false; };
  useEffect(() => () => { request.current++; controller.current?.abort(); }, []);
  const search = async (more = false) => {
    if (controller.current || query.trim().length < 2) return;
    const current = ++request.current; const ctrl = new AbortController(); controller.current = ctrl; setBusy(true); setError('');
    if (!more) { setHits([]); setPage(null); }
    try {
      const cursor = more && page?.cursor ? `&cursor=${encodeURIComponent(page.cursor)}&session=${encodeURIComponent(page.session)}` : '';
      const result = await get<Page>(`/api/search?q=${encodeURIComponent(query)}&project=${encodeURIComponent(project)}${cursor}`, { signal: ctrl.signal, timeoutMs: 120000 });
      if (current === request.current) { setHits((old) => more ? [...old, ...result.results] : result.results); setPage(result); }
    } catch (e) { if (current === request.current && !ctrl.signal.aborted) setError((e as Error).message); }
    finally { if (current === request.current) { setBusy(false); controller.current = null; } }
  };
  return <Dialog label="Search recorded content" class="transcript-dialog" close={close}><div class="drawer-heading"><h2>Search recorded content</h2><button class="icon-btn" aria-label="Close transcript search" onClick={close}><Icon name="close" /></button></div><p>Search recorded requests, replies, actions, inputs, outputs, and file paths. Private notes are excluded.</p><form onSubmit={(e) => { e.preventDefault(); search(); }}><input autoFocus class="text-in" aria-label="Search transcripts" placeholder="A phrase, error, command, or file…" disabled={busy} value={query} onInput={(e) => { setQuery(e.currentTarget.value); setPage(null); setHits([]); }} /><select class="select" aria-label="Search project folder" disabled={busy} value={project} onChange={(e) => { setProject(e.currentTarget.value); setPage(null); setHits([]); }}><option value="">All project folders</option>{projects.map((p) => <option key={p} value={p}>{p}</option>)}</select><button class="btn primary" disabled={busy || query.trim().length < 2}>{busy ? 'Searching…' : 'Search records'}</button>{busy ? <button type="button" class="btn" onClick={cancel}>Cancel search</button> : null}</form>{error ? <p role="alert" class="notice bad">{error}</p> : null}{page ? <p role="status">{hits.length} matches · {page.scanned} of {page.total} tasks searched{page.cursor ? ' · More tasks or entries remain' : ' · Search complete'}</p> : null}<div class="transcript-hits">{hits.map((hit) => <button key={`${hit.run}/${hit.step}`} onClick={() => { searchTarget.value = { run: hit.run, step: hit.step }; close(); go({ page: 'run', id: hit.run }); }}><b>{hit.task}</b><span>{hit.title}</span><Excerpt text={hit.snippet} query={query} /></button>)}</div>{page?.cursor ? <button class="btn" disabled={busy} onClick={() => search(true)}>Search next page</button> : null}{page ? <p class="muted small">{page.scope}{page.limitations.length ? ` Source limitations: ${page.limitations.join(' ')}` : ''}</p> : null}</Dialog>;
}
