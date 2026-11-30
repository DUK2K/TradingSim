/** Dataset validation: bar sanity, calendar agreement, unexplained jumps, metadata. */
import { TradingCalendar } from '@tradingsim/engine';
import { SqliteMarketData } from './sqlite-market-data.js';

export interface ValidationReport {
  errors: string[];
  warnings: string[];
  stats: Record<string, number>;
}

export function validateDataset(path: string): ValidationReport {
  const md = new SqliteMarketData(path);
  const errors: string[] = [];
  const warnings: string[] = [];
  const cal = new TradingCalendar();
  let bars = 0;
  const info = md.info();
  for (const inst of md.instruments()) {
    const bs = md.bars(inst.id, info.startDate, info.endDate);
    bars += bs.length;
    const actions = md.actions(inst.id, info.startDate, info.endDate);
    const splitDates = new Set(actions.filter((a) => a.type === 'split').map((a) => a.exDate));
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (!(b.low > 0) || b.high < Math.max(b.open, b.close) - 1e-9 || b.low > Math.min(b.open, b.close) + 1e-9) errors.push(`${inst.id} ${b.date}: inconsistent OHLC ${b.open}/${b.high}/${b.low}/${b.close}`);
      if (!cal.isSession(b.date) && inst.provenance !== 'synthetic') warnings.push(`${inst.id} ${b.date}: bar on a non-session day`);
      if (i > 0) {
        const r = b.close / bs[i - 1].close - 1;
        if (Math.abs(r) > 0.45 && !splitDates.has(b.date) && inst.kind !== 'index') warnings.push(`${inst.id} ${b.date}: ${(r * 100).toFixed(0)} % move without a split record (check for a missing corporate action)`);
      }
    }
    for (const a of actions) {
      if (a.type === 'cash_dividend') {
        const px = md.lastBarOnOrBefore(inst.id, a.exDate)?.close ?? 0;
        if (px > 0 && a.amount / px > 0.25) warnings.push(`${inst.id} ${a.exDate}: dividend ${a.amount} is ${((a.amount / px) * 100).toFixed(0)} % of the price`);
      }
    }
    if (errors.length > 200) break;
  }
  if (errors.length + warnings.length === 0 && bars === 0) errors.push('Dataset has no bars');
  const stats = { instruments: md.instruments().length, bars, series: md.seriesList().length };
  md.close();
  return { errors, warnings: warnings.slice(0, 500), stats };
}
