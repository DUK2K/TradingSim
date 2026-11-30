/**
 * Yahoo Finance chart endpoint (unofficial, keyless). Yahoo's terms limit use
 * to personal, non-commercial purposes; data fetched here stays on your machine.
 * OHLC and dividends are split-adjusted by Yahoo and are un-adjusted here.
 */
import type { ISODate } from '@tradingsim/engine';
import { cachedFetch } from './http.js';
import { round4, unadjustForSplits, type PriceHistory, type PriceProvider, type PriceRequest, type RawSplit } from './types.js';

interface YahooChart {
  chart: {
    result?: Array<{
      meta: { gmtoffset?: number; instrumentType?: string };
      timestamp?: number[];
      indicators: { quote: Array<{ open: (number | null)[]; high: (number | null)[]; low: (number | null)[]; close: (number | null)[]; volume: (number | null)[] }> };
      events?: { dividends?: Record<string, { amount: number; date: number }>; splits?: Record<string, { date: number; numerator: number; denominator: number }> };
    }>;
    error?: { code: string; description: string } | null;
  };
}

const toDate = (ts: number, offset: number): ISODate => new Date((ts + offset) * 1000).toISOString().slice(0, 10);

export function parseYahooChart(json: YahooChart, req: PriceRequest): PriceHistory | null {
  const r = json.chart.result?.[0];
  if (!r || !r.timestamp?.length) return null;
  const off = r.meta.gmtoffset ?? -18000;
  const q = r.indicators.quote[0];
  const adj: Array<{ date: ISODate; open: number; high: number; low: number; close: number; volume: number }> = [];
  for (let i = 0; i < r.timestamp.length; i++) {
    const [o, h, l, c, v] = [q.open[i], q.high[i], q.low[i], q.close[i], q.volume[i]];
    if (o == null || h == null || l == null || c == null || !(c > 0)) continue;
    adj.push({ date: toDate(r.timestamp[i], off), open: o, high: h, low: l, close: c, volume: v ?? 0 });
  }
  const splits: RawSplit[] = Object.values(r.events?.splits ?? {}).map((s) => ({ exDate: toDate(s.date, off), ratioFrom: s.denominator, ratioTo: s.numerator }));
  const bars = unadjustForSplits(adj, splits).filter((b) => b.date >= req.from && b.date <= req.to);
  const factorAt = (d: ISODate) => splits.filter((s) => s.exDate > d).reduce((f, s) => f * (s.ratioTo / s.ratioFrom), 1);
  const dividends = Object.values(r.events?.dividends ?? {})
    .map((d) => ({ exDate: toDate(d.date, off), amount: round4(d.amount * factorAt(toDate(d.date, off))) }))
    .filter((d) => d.exDate >= req.from && d.exDate <= req.to);
  return {
    bars,
    dividends,
    splits: splits.filter((s) => s.exDate >= req.from && s.exDate <= req.to),
    source: 'Yahoo Finance chart API (personal use)',
    notes: ['Prices un-adjusted from Yahoo split-adjusted data; rounded to 4 decimals.', 'Dividend pay dates not provided; estimated.'],
  };
}

export function yahooProvider(cacheDir: string, log?: (m: string) => void): PriceProvider {
  return {
    name: 'yahoo',
    async fetch(req) {
      const p1 = Math.floor(Date.parse(req.from + 'T00:00:00Z') / 1000) - 86400 * 400;
      const p2 = Math.floor(Date.parse(req.to + 'T23:59:59Z') / 1000);
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(req.symbol)}?period1=${Math.max(0, p1)}&period2=${p2}&interval=1d&events=div%2Csplit&includeAdjustedClose=true`;
      let text: string;
      try {
        text = await cachedFetch(url, { cacheDir, minIntervalMs: 1000, log });
      } catch (e) {
        log?.(`  yahoo ${req.symbol}: ${(e as Error).message}`);
        return null;
      }
      return parseYahooChart(JSON.parse(text) as YahooChart, req);
    },
  };
}
