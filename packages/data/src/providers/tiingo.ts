/** Tiingo end-of-day prices (free API key; personal use, no redistribution). Raw prices with divCash and splitFactor. */
import { cachedFetch } from './http.js';
import { round4, splitRatio, type PriceHistory, type PriceProvider, type PriceRequest } from './types.js';

interface TiingoRow {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  divCash?: number;
  splitFactor?: number;
}

export function parseTiingo(rows: TiingoRow[], req: PriceRequest): PriceHistory | null {
  if (!rows.length) return null;
  const bars = rows
    .filter((r) => r.close > 0)
    .map((r) => ({ date: r.date.slice(0, 10), open: round4(r.open), high: round4(r.high), low: round4(r.low), close: round4(r.close), volume: Math.round(r.volume) }))
    .filter((b) => b.date >= req.from && b.date <= req.to);
  const dividends = rows.filter((r) => (r.divCash ?? 0) > 0).map((r) => ({ exDate: r.date.slice(0, 10), amount: round4(r.divCash!) }));
  const splits = rows.filter((r) => r.splitFactor && Math.abs(r.splitFactor - 1) > 1e-9).map((r) => ({ exDate: r.date.slice(0, 10), ...splitRatio(r.splitFactor!) }));
  return { bars, dividends, splits, source: 'Tiingo end-of-day prices', notes: ['As-traded prices from Tiingo.', 'Dividend pay dates not provided; estimated.'] };
}

export function tiingoProvider(cacheDir: string, apiKey: string, log?: (m: string) => void): PriceProvider {
  return {
    name: 'tiingo',
    async fetch(req) {
      const sym = req.symbol.toLowerCase().replace('.', '-');
      const url = `https://api.tiingo.com/tiingo/daily/${encodeURIComponent(sym)}/prices?startDate=${req.from}&endDate=${req.to}&format=json`;
      try {
        const text = await cachedFetch(url, { cacheDir, minIntervalMs: 800, headers: { Authorization: `Token ${apiKey}` }, cacheKey: `tiingo|${sym}|${req.from}|${req.to}`, log });
        return parseTiingo(JSON.parse(text) as TiingoRow[], req);
      } catch (e) {
        log?.(`  tiingo ${req.symbol}: ${(e as Error).message}`);
        return null;
      }
    },
  };
}
