import { useState } from 'preact/hooks';
import { taskMeta, importWorkspace, type TaskMeta } from '../workspace-tools';

export function WorkspaceBackup() {
  const [message, setMessage] = useState('');
  const exportData = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ format: 'glassbox-workspace', version: 1, tasks: taskMeta.value }, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'glassbox-workspace-backup.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
    setMessage('Backup prepared. It includes private notes; keep it somewhere you trust.');
  };
  return <section class="workspace-backup"><h3>Workspace backup</h3><p>Move your task names, pins, hidden tasks, and private notes between Glassbox profiles. Imports merge with this workspace; matching task entries are replaced.</p><button class="btn" onClick={exportData}>Export workspace</button><label class="btn">Import workspace<input type="file" accept="application/json,.json" onChange={async (e) => {
    const input = e.currentTarget; const file = input.files?.[0]; if (!file) return;
    try {
      if (file.size > 5_000_000) throw new Error('Choose a backup smaller than 5 MB.');
      const data = JSON.parse(await file.text());
      if (data.format !== 'glassbox-workspace' || data.version !== 1 || !data.tasks || Array.isArray(data.tasks) || typeof data.tasks !== 'object') throw new Error('This is not a supported Glassbox workspace backup.');
      const entries = Object.entries(data.tasks);
      if (entries.length > 10000) throw new Error('The backup contains too many tasks.');
      const validated: Record<string, TaskMeta> = Object.create(null);
      for (const [id, raw] of entries) {
        if (!id || id.length > 200 || !raw || typeof raw !== 'object') throw new Error('The backup contains an invalid task.');
        const v = raw as Record<string, unknown>;
        validated[id] = { name: typeof v.name === 'string' ? v.name.slice(0, 120) : '', note: typeof v.note === 'string' ? v.note.slice(0, 20000) : '', deliverables: Array.isArray(v.deliverables) ? v.deliverables.filter((x): x is string => typeof x === 'string').slice(0, 500) : [], pinned: v.pinned === true, archived: v.archived === true };
      }
      if (!importWorkspace(validated)) throw new Error('Storage is full. Your workspace is unchanged; free space and retry.');
      setMessage(`Imported ${entries.length} task entries.`);
    } catch (err) { setMessage((err as Error).message); } finally { input.value = ''; }
  }} /></label>{message ? <p role="status">{message}</p> : null}</section>;
}
