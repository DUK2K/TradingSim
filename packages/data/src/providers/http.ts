/** Polite HTTP client: serialised per host, rate-limited, retried with backoff, cached on disk. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface FetchOptions {
  cacheDir: string;
  /** Minimum milliseconds between requests to the same host. */
  minIntervalMs: number;
  headers?: Record<string, string>;
  /** Cache key override (to avoid caching secrets such as API keys in the key). */
  cacheKey?: string;
  maxRetries?: number;
  log?: (msg: string) => void;
}

const lastRequest = new Map<string, number>();
const queues = new Map<string, Promise<unknown>>();

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    message: string,
  ) {
    super(message);
  }
}

export async function cachedFetch(url: string, opts: FetchOptions): Promise<string> {
  mkdirSync(opts.cacheDir, { recursive: true });
  const key = createHash('sha256').update(opts.cacheKey ?? url).digest('hex').slice(0, 32);
  const file = join(opts.cacheDir, key + '.cache');
  if (existsSync(file)) return readFileSync(file, 'utf8');
  const host = new URL(url).host;
  const run = async () => {
    const max = opts.maxRetries ?? 4;
    for (let attempt = 0; ; attempt++) {
      const wait = (lastRequest.get(host) ?? 0) + opts.minIntervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      lastRequest.set(host, Date.now());
      let res: Response;
      try {
        res = await fetch(url, { headers: { 'User-Agent': 'TradingSim local data builder', ...opts.headers } });
      } catch (e) {
        if (attempt >= max) throw e;
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        if (attempt >= max) throw new HttpError(res.status, url, `HTTP ${res.status} after ${max} retries`);
        const ra = Number(res.headers.get('retry-after'));
        opts.log?.(`  ${host}: HTTP ${res.status}, retrying`);
        await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 1500 * 2 ** attempt);
        continue;
      }
      const text = await res.text();
      if (!res.ok) throw new HttpError(res.status, url, `HTTP ${res.status}: ${text.slice(0, 200)}`);
      writeFileSync(file, text);
      return text;
    }
  };
  const prev = queues.get(host) ?? Promise.resolve();
  const p = prev.then(run, run);
  queues.set(host, p.catch(() => undefined));
  return p;
}
