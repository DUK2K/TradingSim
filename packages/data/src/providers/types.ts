import type { Bar, ISODate } from '@tradingsim/engine';

export interface RawSplit {
  exDate: ISODate;
  ratioFrom: number;
  ratioTo: number;
}
export interface RawDividend {
  exDate: ISODate;
  amount: number;
  payDate?: ISODate;
}

/** Normalised price history: bars are AS TRADED (unadjusted). */
export interface PriceHistory {
  bars: Bar[];
  dividends: RawDividend[];
  splits: RawSplit[];
  source: string;
  notes: string[];
}

export interface PriceRequest {
  symbol: string;
  from: ISODate;
  to: ISODate;
  kind: string;
}

export interface PriceProvider {
  name: string;
  fetch(req: PriceRequest): Promise<PriceHistory | null>;
}

export function round4(x: number): number {
  return Math.round(x * 10_000) / 10_000;
}

/** Rational approximation of a split factor, e.g. 1.5 → 3:2, 0.1 → 1:10. */
export function splitRatio(factor: number): { ratioFrom: number; ratioTo: number } {
  for (let den = 1; den <= 100; den++) {
    const num = factor * den;
    if (Math.abs(num - Math.round(num)) < 1e-6) return { ratioFrom: den, ratioTo: Math.round(num) };
  }
  return { ratioFrom: 1, ratioTo: factor };
}

/**
 * Convert split-adjusted bars (as served by some providers) back to as-traded
 * prices: raw = adjusted × Π(ratio of splits with ex-date after the bar).
 */
export function unadjustForSplits(bars: Array<{ date: ISODate; open: number; high: number; low: number; close: number; volume: number }>, splits: RawSplit[]) {
  const sorted = [...splits].sort((a, b) => (a.exDate < b.exDate ? -1 : 1));
  const factorAt = (d: ISODate) => sorted.filter((s) => s.exDate > d).reduce((f, s) => f * (s.ratioTo / s.ratioFrom), 1);
  return bars.map((b) => {
    const f = factorAt(b.date);
    return { date: b.date, open: round4(b.open * f), high: round4(b.high * f), low: round4(b.low * f), close: round4(b.close * f), volume: Math.round(b.volume / f) };
  });
}
