// Talking to the local Glassbox server (same origin, signed in by cookie).

export class ApiError extends Error {}

export async function download(path: string, filename: string) {
  const r = await request(path, {});
  if (!r.ok) { const body = await r.json().catch(() => ({})); throw new ApiError(body.error || 'Couldn’t prepare the download. Try again.'); }
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function request(path: string, init: RequestInit, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<Response> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  options.signal?.addEventListener('abort', cancel, { once: true });
  if (options.signal?.aborted) controller.abort();
  const timer = window.setTimeout(() => controller.abort(), options.timeoutMs ?? 20000);
  try { return await fetch(path, { ...init, signal: controller.signal }); }
  catch (e) { if (options.signal?.aborted) throw e; throw new ApiError((e as Error).name === 'AbortError' ? 'Glassbox took too long to respond. Check the task before retrying; the request may have reached the agent.' : 'Couldn’t reach Glassbox. Check the connection and try again.'); }
  finally { clearTimeout(timer); options.signal?.removeEventListener('abort', cancel); }
}

export async function get<T>(path: string, options?: { signal?: AbortSignal; timeoutMs?: number }): Promise<T> {
  const r = await request(path, { headers: { accept: 'application/json' } }, options);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(body.error || `Glassbox couldn't load that (${r.status}).`);
  return body as T;
}

export async function post<T>(path: string, data: unknown, options?: { signal?: AbortSignal; timeoutMs?: number }): Promise<T> {
  const r = await request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }, options ?? (path === '/api/pick-folder' ? { timeoutMs: 610000 } : {}));
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(body.error || `Glassbox couldn't do that (${r.status}).`);
  return body as T;
}

type Handler = (data: any) => void;

// One event stream for the whole window. If Glassbox goes away it reconnects, waiting a
// little longer each time (up to 30 s) instead of retrying every second forever.
export function stream(handlers: Record<string, Handler>, onState: (up: boolean) => void) {
  let es: EventSource | null = null;
  let wait = 1000, timer = 0, stopped = false;
  const open = () => {
    es = new EventSource('/api/stream');
    es.onopen = () => { wait = 1000; onState(true); };
    es.onerror = () => {
      onState(false);
      es?.close();
      if (stopped) return;
      clearTimeout(timer);
      timer = window.setTimeout(open, wait);
      wait = Math.min(30000, wait * 2);
    };
    for (const [name, fn] of Object.entries(handlers)) es.addEventListener(name, (e) => { try { fn(JSON.parse((e as MessageEvent).data)); } catch { /* ignore a bad message */ } });
  };
  open();
  return () => { stopped = true; clearTimeout(timer); es?.close(); };
}
