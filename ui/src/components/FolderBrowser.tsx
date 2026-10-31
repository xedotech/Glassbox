import { useEffect, useRef, useState } from 'preact/hooks';
import { get } from '../api';
import './folder-browser.css';

interface FolderListing { path: string; parent: string | null; children: { name: string; path: string }[]; truncated: boolean }
export function FolderBrowser({ initial, choose, close }: { initial: string; choose: (path: string) => void; close: () => void }) {
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [typed, setTyped] = useState(initial);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const request = useRef(0);
  const pathInput = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  const open = async (folder: string) => {
    const id = ++request.current; setLoading(true); setError('');
    try {
      const data = await get<FolderListing>(`/api/folders/browse?path=${encodeURIComponent(folder)}`);
      if (id === request.current) { setListing(data); setTyped(data.path); }
    } catch (e) { if (id === request.current) setError((e as Error).message); }
    finally { if (id === request.current) setLoading(false); }
  };
  useEffect(() => { pathInput.current?.focus(); open(initial); return () => { request.current++; }; }, []);
  useEffect(() => { if (listing) panel.current?.scrollIntoView({ block: 'nearest' }); }, [listing]);
  return <section ref={panel} class="folder-browser" aria-label="Browse project folders">
    <div class="folder-browser-heading"><b>Choose a folder</b><button type="button" class="link-btn" onClick={close}>Cancel</button></div>
    <div class="folder-browser-path"><input ref={pathInput} class="text-in" aria-label="Folder to browse" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); open(typed); } }} /><button type="button" class="btn" disabled={loading} onClick={() => open(typed)}>Open</button></div>
    {error ? <p class="notice bad" role="alert">{error}</p> : null}
    <div class="folder-browser-list" aria-label="Folders" aria-busy={loading}>
      {listing?.parent ? <button type="button" onClick={() => open(listing.parent!)}>↑ Parent folder</button> : null}
      {listing?.children.map((folder) => <button type="button" key={folder.path} onClick={() => open(folder.path)}>📁 {folder.name}</button>)}
      {!loading && listing && !listing.children.length ? <p>No subfolders here.</p> : null}
      {loading ? <p role="status">Opening folder…</p> : null}
    </div>
    {listing?.truncated ? <p>Showing the first 500 folders. Enter a folder path above to open another.</p> : null}
    <button type="button" class="btn primary" disabled={!listing || loading || !!error || typed !== listing.path} onClick={() => listing && choose(listing.path)}>Choose this folder</button>
  </section>;
}
