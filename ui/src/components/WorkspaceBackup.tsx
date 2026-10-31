import { useState } from 'preact/hooks';
import { prefs } from '../state';
import { post } from '../api';
import { taskMeta, importWorkspace, type TaskMeta } from '../workspace-tools';

export function WorkspaceBackup() {
  const [message, setMessage] = useState('');
  const exportData = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ format: 'glassbox-workspace', version: 2, tasks: taskMeta.value, filters: JSON.parse(localStorage.getItem('gb.filters.v1') || '[]'), appearance: prefs.value }, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'glassbox-workspace-backup.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
    setMessage('Backup prepared. It includes private notes; keep it somewhere you trust.');
  };
  return <section class="workspace-backup"><h3>Workspace backup</h3><p>Move your task names, pins, hidden tasks, private notes, saved filters, and appearance between Glassbox profiles. Imports merge with this workspace; matching task entries are replaced.</p><button class="btn" onClick={exportData}>Export workspace</button><label class="btn">Import workspace<input type="file" accept="application/json,.json" onChange={async (e) => {
    const input = e.currentTarget; const file = input.files?.[0]; if (!file) return;
    try {
      if (file.size > 5_000_000) throw new Error('Choose a backup smaller than 5 MB.');
      const data = JSON.parse(await file.text());
      if (data.format !== 'glassbox-workspace' || ![1, 2].includes(data.version) || !data.tasks || Array.isArray(data.tasks) || typeof data.tasks !== 'object') throw new Error('This is not a supported Glassbox workspace backup.');
      const entries = Object.entries(data.tasks);
      if (entries.length > 10000) throw new Error('The backup contains too many tasks.');
      const validated: Record<string, TaskMeta> = Object.create(null);
      for (const [id, raw] of entries) {
        if (!id || id.length > 200 || !raw || typeof raw !== 'object') throw new Error('The backup contains an invalid task.');
        const v = raw as Record<string, unknown>;
        validated[id] = { name: typeof v.name === 'string' ? v.name.slice(0, 120) : '', note: typeof v.note === 'string' ? v.note.slice(0, 20000) : '', deliverables: Array.isArray(v.deliverables) ? v.deliverables.filter((x): x is string => typeof x === 'string').slice(0, 500) : [], pinned: v.pinned === true, archived: v.archived === true };
      }
      const oldFilters = localStorage.getItem('gb.filters.v1');
      if (data.version === 2 && data.filters !== undefined) {
        if (!Array.isArray(data.filters) || data.filters.length > 20 || data.filters.some((f: any) => !f || ['name', 'q', 'project', 'source', 'sort', 'age'].some((k) => typeof f[k] !== 'string' || f[k].length > 2000))) throw new Error('The backup contains invalid saved filters.');
        localStorage.setItem('gb.filters.v1', JSON.stringify(data.filters));
      }
      if (!importWorkspace(validated)) {
        try { if (oldFilters === null) localStorage.removeItem('gb.filters.v1'); else localStorage.setItem('gb.filters.v1', oldFilters); } catch {}
        throw new Error('Storage is full. The tasks could not be imported; check saved filters before retrying.');
      }
      window.dispatchEvent(new Event('glassbox-filters-changed'));
      let appearanceNote = '';
      if (data.version === 2 && data.appearance) {
        const a = data.appearance;
        const allowed: Record<string, string[]> = {theme:['system','dark','light'], accent:['signal','blue','green','violet','pink','amber'], textSize:['s','m','l','xl'], density:['comfortable','compact'], motion:['full','reduced']};
        if (Object.keys(allowed).every((k) => allowed[k].includes(a[k]))) {
          try { const safeAppearance = Object.fromEntries(Object.keys(allowed).map((k) => [k, a[k]])) as unknown as typeof prefs.value; await post('/api/settings', {ui:safeAppearance}); prefs.value = safeAppearance; } catch { appearanceNote = ' Appearance could not be restored; try changing it in Settings.'; }
        } else appearanceNote = ' Appearance settings were invalid and skipped.';
      }
      setMessage(`Imported ${entries.length} task entries.${appearanceNote}`);
    } catch (err) { setMessage((err as Error).message); } finally { input.value = ''; }
  }} /></label>{message ? <p role="status">{message}</p> : null}</section>;
}
