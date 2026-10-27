// Talking to the local Glassbox server (same origin, signed in by cookie).

export class ApiError extends Error {}

export async function get<T>(path: string): Promise<T> {
  const r = await fetch(path, { headers: { accept: 'application/json' } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(body.error || `Glassbox couldn't load that (${r.status}).`);
  return body as T;
}

export async function post<T>(path: string, data: unknown): Promise<T> {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(body.error || `Glassbox couldn't do that (${r.status}).`);
  return body as T;
}

type Handler = (data: any) => void;

// One event stream for the whole window; it reconnects by itself if the server restarts.
export function stream(handlers: Record<string, Handler>, onState: (up: boolean) => void) {
  let es: EventSource | null = null;
  const open = () => {
    es = new EventSource('/api/stream');
    es.onopen = () => onState(true);
    es.onerror = () => onState(false);
    for (const [name, fn] of Object.entries(handlers)) es.addEventListener(name, (e) => { try { fn(JSON.parse((e as MessageEvent).data)); } catch { /* ignore a bad message */ } });
  };
  open();
  return () => es && es.close();
}
