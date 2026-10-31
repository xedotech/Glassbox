import { useState, useRef, useEffect } from 'preact/hooks';
import { taskMeta, updateTask, workspaceError } from '../workspace-tools';
import { Icon } from '../icons';

export function TaskNotebook({ id }: { id: string }) {
  const meta = taskMeta.value[id] || {};
  const [open, setOpen] = useState(!!meta.note);
  const [draft, setDraft] = useState(meta.note || '');
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flush = () => { if (pending.current !== null && updateTask(id, { note: pending.current })) pending.current = null; };
  useEffect(() => { window.addEventListener('pagehide', flush); return () => { clearTimeout(timer.current); flush(); window.removeEventListener('pagehide', flush); }; }, [id]);
  return <section class="notebook"><button class="notebook-toggle" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="edit" size={16} /><span>My notes</span><small>{meta.note ? 'Saved on this device' : 'Only for you'}</small><Icon name={open ? 'chevUp' : 'chevDown'} size={15} /></button>{open ? <div class="notebook-content"><label><span class="sr-only">Private task notes</span><textarea onBlur={flush} rows={4} maxLength={20000} value={draft} placeholder="Keep decisions, ideas, or next steps here…" onInput={(e) => { setDraft(e.currentTarget.value); pending.current = e.currentTarget.value; clearTimeout(timer.current); timer.current = setTimeout(flush, 350); }} /></label><p>Saved in this browser profile. Notes are not sent to an agent or included in exported reports.</p>{workspaceError.value ? <p role="alert" class="bad">{workspaceError.value}</p> : null}</div> : null}</section>;
}
