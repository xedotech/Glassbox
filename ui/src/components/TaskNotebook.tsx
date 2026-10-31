import { useState, useRef, useEffect } from 'preact/hooks';
import { taskMeta, updateTask, workspaceError } from '../workspace-tools';
import { pendingNote, keepPendingNote, clearPendingNote } from '../drafts';
import { Icon } from '../icons';

export function TaskNotebook({ id }: { id: string }) {
  const saved = taskMeta.value[id]?.note || '';
  const recovered = pendingNote(id);
  const [open, setOpen] = useState(!!saved || !!recovered);
  const [draft, setDraft] = useState(recovered?.text ?? saved);
  const [dirty, setDirty] = useState(!!recovered);
  const pending = useRef(recovered?.text ?? null);
  const base = useRef(recovered?.base ?? saved);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const conflict = dirty && saved !== base.current;
  const flush = () => {
    if (pending.current === null) return;
    const current = taskMeta.value[id]?.note || '';
    if (current !== base.current) return;
    if (updateTask(id, { note: pending.current })) {
      base.current = pending.current; pending.current = null; clearPendingNote(id); setDirty(false);
    }
  };
  useEffect(() => { if (pending.current === null) { base.current = saved; setDraft(saved); } }, [saved]);
  useEffect(() => { window.addEventListener('pagehide', flush); return () => { clearTimeout(timer.current); flush(); window.removeEventListener('pagehide', flush); }; }, [id]);
  return <section class="notebook"><button class="notebook-toggle" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="edit" size={16} /><span>My notes</span><small>{dirty ? 'Unsaved changes' : saved ? 'Saved on this device' : 'Only for you'}</small><Icon name={open ? 'chevUp' : 'chevDown'} size={15} /></button>{open ? <div class="notebook-content"><label><span class="sr-only">Private task notes</span><textarea onBlur={flush} rows={4} maxLength={20000} value={draft} placeholder="Keep decisions, ideas, or next steps here…" onInput={(e) => { const value = e.currentTarget.value; setDraft(value); pending.current = value; keepPendingNote(id, { text: value, base: base.current }); setDirty(true); clearTimeout(timer.current); timer.current = setTimeout(flush, 350); }} /></label><p>{dirty ? 'Unsaved text stays in this window if you leave this task. Copy it before closing or reloading.' : 'Saved in this browser profile. Notes are not sent to an agent or included in exported reports.'}</p>{conflict ? <div role="alert"><p>A newer saved or imported note conflicts with your unsaved changes. Choose which version to keep.</p><button class="btn" onClick={() => { base.current = taskMeta.value[id]?.note || ''; keepPendingNote(id, { text: pending.current || '', base: base.current }); flush(); }}>Keep my edits</button><button class="btn" onClick={() => { clearTimeout(timer.current); pending.current = null; clearPendingNote(id); base.current = taskMeta.value[id]?.note || ''; setDraft(base.current); setDirty(false); }}>Use saved note</button></div> : null}{workspaceError.value ? <p role="alert" class="bad">{workspaceError.value}</p> : null}</div> : null}</section>;
}
