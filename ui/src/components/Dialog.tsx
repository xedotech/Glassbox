import { useEffect, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';

// Native dialogs contain focus and return it to the opener. Drafts are managed
// by the form, not by the lifetime of the dialog.
export function Dialog({ label, class: cls = '', close, children }: { label: string; class?: string; close: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const previous = document.activeElement as HTMLElement | null;
    el.showModal();
    return () => { el.close(); if (previous?.isConnected) previous.focus(); };
  }, []);
  return <dialog ref={ref} class={`gb-dialog ${cls}`} aria-label={label} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } }} onCancel={(e) => { e.preventDefault(); close(); }} onClick={(e) => { if (e.target === e.currentTarget) { const r = e.currentTarget.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close(); } }}>{children}</dialog>;
}
