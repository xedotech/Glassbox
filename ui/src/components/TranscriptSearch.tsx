import { signal } from '@preact/signals';
import { useRef, useState } from 'preact/hooks';
import { get } from '../api';
import { go, runs } from '../state';
import { Dialog } from './Dialog';
import { Icon } from '../icons';
export const transcriptSearchOpen = signal(false);
export const searchTarget = signal<{ run: string; step: string } | null>(null);
interface Hit { run: string; task: string; step: string; title: string; snippet: string; project: string; }
interface Page { results: Hit[]; cursor: string | null; scanned: number; total: number; scope: string; limitations: string[]; }
export function TranscriptSearch() {
  const [query, setQuery] = useState(''); const [project, setProject] = useState('');
  const [hits, setHits] = useState<Hit[]>([]); const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const lock = useRef(false);
  const projects = [...new Set(runs.value.map((r) => r.cwd).filter(Boolean))] as string[];
  const search = async (more = false) => {
    if (lock.current || query.trim().length < 2) return; lock.current = true; setBusy(true); setError('');
    if (!more) { setHits([]); setPage(null); }
    try { const result = await get<Page>(`/api/search?q=${encodeURIComponent(query)}&project=${encodeURIComponent(project)}${more && page?.cursor ? `&cursor=${page.cursor}` : ''}`); setHits((old) => more ? [...old, ...result.results] : result.results); setPage(result); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); lock.current = false; }
  };
  return <Dialog label="Search recorded content" class="transcript-dialog" close={() => { if (!busy) transcriptSearchOpen.value = false; }}><div class="drawer-heading"><h2>Search recorded content</h2><button class="icon-btn" aria-label="Close transcript search" disabled={busy} onClick={() => { transcriptSearchOpen.value = false; }}><Icon name="close" /></button></div><p>Search full parsed requests, replies, actions, inputs, outputs, and file paths. Private workspace notes are excluded.</p><form onSubmit={(e) => { e.preventDefault(); search(); }}><input autoFocus class="text-in" aria-label="Search transcripts" placeholder="A phrase, error, command, or file…" disabled={busy} value={query} onInput={(e) => { setQuery(e.currentTarget.value); setPage(null); setHits([]); }} /><select class="select" aria-label="Search project folder" disabled={busy} value={project} onChange={(e) => { setProject(e.currentTarget.value); setPage(null); setHits([]); }}><option value="">All project folders</option>{projects.map((p) => <option key={p} value={p}>{p}</option>)}</select><button class="btn primary" disabled={busy || query.trim().length < 2}>{busy ? 'Searching…' : 'Search records'}</button></form>{error ? <p role="alert" class="notice bad">{error}</p> : null}{page ? <p role="status">{hits.length} matches · {page.scanned} of {page.total} tasks searched{page.cursor ? ' · More tasks or entries remain' : ' · Search complete'}</p> : null}<div class="transcript-hits">{hits.map((hit) => <button key={`${hit.run}/${hit.step}`} onClick={() => { searchTarget.value = { run: hit.run, step: hit.step }; transcriptSearchOpen.value = false; go({ page: 'run', id: hit.run }); }}><b>{hit.task}</b><span>{hit.title}</span><pre>{hit.snippet}</pre></button>)}</div>{page?.cursor ? <button class="btn" disabled={busy} onClick={() => search(true)}>Search next page</button> : null}{page ? <p class="muted small">{page.scope}{page.limitations.length ? ` Source limitations: ${page.limitations.join(' ')}` : ''}</p> : null}</Dialog>;
}
