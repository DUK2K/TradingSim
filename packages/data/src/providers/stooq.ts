/** Stooq daily CSV (keyless, personal use). Adjustment conventions vary; no corporate actions are provided. */
import { cachedFetch } from './http.js';
import { round4, type PriceHistory, type PriceProvider, type PriceRequest } from './types.js';

export function parseStooqCSV(text: string, req: PriceRequest): PriceHistory | null {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2 || !/^Date,Open,High,Low,Close/i.test(lines[0])) return null;
  const bars = lines
    .slice(1)
    .map((l) => l.split(','))
    .filter((p) => p.length >= 5 && /^\d{4}-\d{2}-\d{2}$/.test(p[0]))
    .map((p) => ({ date: p[0], open: round4(+p[1]), high: round4(+p[2]), low: round4(+p[3]), close: round4(+p[4]), volume: Math.round(+(p[5] ?? 0)) }))
    .filter((b) => b.close > 0 && b.date >= req.from && b.date <= req.to);
  if (!bars.length) return null;
  return { bars, dividends: [], splits: [], source: 'Stooq daily data (personal use)', notes: ['Stooq prices may already be adjusted for splits and dividends; dividends are not included, so total returns may be misstated.'] };
}

export function stooqProvider(cacheDir: string, log?: (m: string) => void): PriceProvider {
  return {
    name: 'stooq',
    async fetch(req) {
      const sym = req.symbol.startsWith('^') ? req.symbol.toLowerCase() : `${req.symbol.toLowerCase().replace('-', '.')}.us`;
      try {
        const text = await cachedFetch(`https://stooq.com/q/d/l/?s=${encodeURIComponent(sym)}&i=d`, { cacheDir, minIntervalMs: 1500, log });
        return parseStooqCSV(text, req);
      } catch (e) {
        log?.(`  stooq ${req.symbol}: ${(e as Error).message}`);
        return null;
      }
    },
  };
}
