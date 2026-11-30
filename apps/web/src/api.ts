/** Thin client for the TradingSim API (local Node server, or the in-page engine in the standalone build). */
import { transport } from '@transport';

export { standalone, storageWarning } from '@transport';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await transport(method, url, body);
  const data = res.text ? JSON.parse(res.text) : null;
  if (res.status >= 400) throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? `Request failed (${res.status})`, data?.error?.details);
  return data as T;
}

export const api = {
  get: <T = any>(url: string) => request<T>('GET', url),
  post: <T = any>(url: string, body?: unknown) => request<T>('POST', url, body ?? {}),
  patch: <T = any>(url: string, body?: unknown) => request<T>('PATCH', url, body ?? {}),
  del: <T = any>(url: string) => request<T>('DELETE', url),
};

/** Fetch a file from the API and hand it to the browser as a download. */
export async function download(url: string): Promise<void> {
  const res = await transport('GET', url);
  if (res.status >= 400) {
    const data = res.text ? JSON.parse(res.text) : null;
    throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? `Download failed (${res.status})`);
  }
  const name = /filename="([^"]+)"/.exec(res.headers['content-disposition'] ?? '')?.[1] ?? 'tradingsim-export';
  const blob = new Blob([res.text], { type: res.headers['content-type'] ?? 'application/octet-stream' });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

export const enc = (id: string) => encodeURIComponent(id);
