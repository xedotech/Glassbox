import { useState } from 'preact/hooks';
import { taskMeta, updateTask, workspaceError } from '../workspace-tools';
import { Icon } from '../icons';

export function TaskNotebook({ id }: { id: string }) {
  const meta = taskMeta.value[id] || {};
  const [open, setOpen] = useState(!!meta.note);
  const [draft, setDraft] = useState(meta.note || '');
  return <section class="notebook"><button class="notebook-toggle" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="edit" size={16} /><span>My notes</span><small>{meta.note ? 'Saved on this device' : 'Only for you'}</small><Icon name={open ? 'chevUp' : 'chevDown'} size={15} /></button>{open ? <div class="notebook-content"><label><span class="sr-only">Private task notes</span><textarea rows={4} maxLength={20000} value={draft} placeholder="Keep decisions, ideas, or next steps here…" onInput={(e) => { setDraft(e.currentTarget.value); updateTask(id, { note: e.currentTarget.value }); }} /></label><p>Saved in this browser profile. Notes are not sent to an agent or included in exported reports.</p>{workspaceError.value ? <p role="alert" class="bad">{workspaceError.value}</p> : null}</div> : null}</section>;
}
