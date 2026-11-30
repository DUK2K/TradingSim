/**
 * Local CSV import for any vendor. One file per symbol: <SYMBOL>.csv with header
 *   date,open,high,low,close,volume[,dividend][,split]
 * Prices must be AS TRADED (unadjusted). `dividend` is the cash amount on its
 * ex-date; `split` is the new/old share ratio on its ex-date (2 for 2-for-1,
 * 0.1 for 1-for-10).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { round4, splitRatio, type PriceHistory, type PriceProvider, type PriceRequest } from './types.js';

export function parseLocalCSV(text: string, req: PriceRequest): PriceHistory | null {
  const lines = text.trim().split(/\r?\n/);
  const header = lines[0].toLowerCase().split(',').map((h) => h.trim());
  const col = (n: string) => header.indexOf(n);
  for (const need of ['date', 'open', 'high', 'low', 'close']) if (col(need) < 0) throw new Error(`CSV is missing column "${need}"`);
  const bars = [];
  const dividends = [];
  const splits = [];
  for (const line of lines.slice(1)) {
    const p = line.split(',').map((x) => x.trim());
    const date = p[col('date')];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < req.from || date > req.to) continue;
    const b = { date, open: round4(+p[col('open')]), high: round4(+p[col('high')]), low: round4(+p[col('low')]), close: round4(+p[col('close')]), volume: col('volume') >= 0 ? Math.round(+p[col('volume')] || 0) : 0 };
    if (![b.open, b.high, b.low, b.close].every((x) => Number.isFinite(x) && x > 0)) throw new Error(`Invalid prices on ${date}`);
    bars.push(b);
    if (col('dividend') >= 0 && +p[col('dividend')] > 0) dividends.push({ exDate: date, amount: round4(+p[col('dividend')]) });
    if (col('split') >= 0 && p[col('split')] && +p[col('split')] !== 1 && +p[col('split')] > 0) splits.push({ exDate: date, ...splitRatio(+p[col('split')]) });
  }
  return bars.length ? { bars, dividends, splits, source: 'Local CSV import', notes: ['Imported from a local CSV file supplied by the player.'] } : null;
}

export function csvProvider(dir: string): PriceProvider {
  return {
    name: 'csv',
    async fetch(req) {
      const file = join(dir, `${req.symbol.replace('^', '_')}.csv`);
      if (!existsSync(file)) return null;
      return parseLocalCSV(readFileSync(file, 'utf8'), req);
    },
  };
}
