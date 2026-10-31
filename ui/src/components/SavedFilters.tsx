import { useState, useEffect } from 'preact/hooks';
export interface Filter { name: string; q: string; project: string; source: string; sort: string; age: string; }
const KEY = 'gb.filters.v1';
function read(): Filter[] {
  try { const data = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(data) ? data.filter((x) => x && ['name', 'q', 'project', 'source', 'sort', 'age'].every((k) => typeof x[k] === 'string')).slice(0, 20) : []; } catch { return []; }
}
export function SavedFilters({ current, apply }: { current: Omit<Filter, 'name'>; apply: (filter: Filter) => void }) {
  const [filters, setFilters] = useState(read); const [name, setName] = useState(''); const [open, setOpen] = useState(false); const [error, setError] = useState('');
  useEffect(() => { const refresh = () => setFilters(read()); window.addEventListener('glassbox-filters-changed', refresh); window.addEventListener('storage', refresh); return () => { window.removeEventListener('glassbox-filters-changed', refresh); window.removeEventListener('storage', refresh); }; }, []);
  const commit = (next: Filter[]) => { try { localStorage.setItem(KEY, JSON.stringify(next)); setFilters(next); setError(''); return true; } catch { setError('Could not save filters. Storage may be full.'); return false; } };
  return <div class="saved-filters"><button class="link-btn" aria-expanded={open} onClick={() => setOpen(!open)}>Saved filters{filters.length ? ` (${filters.length})` : ''}</button>{open ? <div><form onSubmit={(e) => { e.preventDefault(); if (name.trim() && commit([...filters.filter((f) => f.name !== name.trim()), { ...current, name: name.trim().slice(0, 60) }].slice(-20))) setName(''); }}><input class="text-in" maxLength={60} aria-label="Filter name" placeholder="Name these filters…" value={name} onInput={(e) => setName(e.currentTarget.value)} /><button class="btn" disabled={!name.trim()}>Save current filters</button></form>{filters.map((filter) => <span class="saved-filter" key={filter.name}><button class="btn subtle" onClick={() => apply(filter)}>{filter.name}</button><button class="icon-btn" aria-label={`Remove filter ${filter.name}`} onClick={() => commit(filters.filter((f) => f.name !== filter.name))}>×</button></span>)}{error ? <p class="notice bad" role="alert">{error}</p> : null}</div> : null}</div>;
}
