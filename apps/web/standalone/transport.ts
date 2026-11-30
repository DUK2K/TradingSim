/**
 * Standalone transport: API requests go to the game server running in a Web
 * Worker in this page instead of over HTTP. Responses have the same shape.
 */
import type { WorkerRequest, WorkerResponse } from './worker';
import type { TransportResponse } from '../src/transport-http';

export const standalone = true;

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const pending = new Map<number, (r: WorkerResponse) => void>();
let seq = 0;
let storage: string | undefined;

/** Set when the in-page engine cannot save games in this browser. */
export function storageWarning(): string | undefined {
  return storage;
}

worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
  storage = ev.data.storage;
  pending.get(ev.data.id)?.(ev.data);
  pending.delete(ev.data.id);
};
worker.onerror = (ev) => {
  const failure = { status: 500, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: { code: 'worker_failed', message: `The in-browser game engine could not start: ${ev.message || 'unknown error'}. Try reloading the page.` } }) };
  for (const [id, resolve] of pending) resolve({ id, ...failure });
  pending.clear();
};

// Ask the browser not to evict saved games under storage pressure (it may decline).
void navigator.storage?.persist?.().catch(() => undefined);

export function transport(method: string, url: string, body?: unknown): Promise<TransportResponse> {
  const id = ++seq;
  return new Promise((resolve) => {
    pending.set(id, (r) => resolve({ status: r.status, headers: r.headers, text: r.body }));
    worker.postMessage({ id, method, url, body } satisfies WorkerRequest);
  });
}
