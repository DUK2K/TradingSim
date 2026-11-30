/** Default transport: the API is served over HTTP by the local Node server. */
export interface TransportResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
}

/** True in the browser-only build, where the game server runs inside the page. */
export const standalone = false;

/** Set when games cannot be saved (only possible in the browser-only build). */
export function storageWarning(): string | undefined {
  return undefined;
}

export async function transport(method: string, url: string, body?: unknown): Promise<TransportResponse> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => (headers[k] = v));
  return { status: res.status, headers, text: await res.text() };
}
