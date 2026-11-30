/**
 * A tiny, hand-checkable test market: one fund priced at exactly $25.00 on
 * every trading day, no dividends or other events. Used by the UI tests to
 * check order estimates against known numbers. Invented data, not history.
 */
import { join } from 'node:path';
import { TradingCalendar, type Bar, type Instrument } from '@tradingsim/engine';
import { DatasetWriter } from '@tradingsim/data';

export const FLAT_ID = 'flat-test-market';
export const FLAT_SYMBOL = 'TWFV';

export function writeFlatMarket(dataDir: string): string {
  const path = join(dataDir, 'datasets', `${FLAT_ID}.sqlite`);
  const sessions = new TradingCalendar().sessionsBetween('2015-01-02', '2018-12-31');
  const bars: Bar[] = sessions.map((date) => ({ date, open: 25, high: 25, low: 25, close: 25, volume: 5_000_000 }));
  const inst: Instrument = {
    id: 'FIX:TWFV',
    symbol: FLAT_SYMBOL,
    name: 'Twenty-Five Value Fund (test)',
    kind: 'etf',
    assetClass: 'equity',
    currency: 'USD',
    firstDate: sessions[0],
    provenance: 'synthetic',
    source: 'test fixture',
    tradable: true,
    shortable: true,
    optionable: false,
    multiplier: 1,
    description: 'Fictional fund with a constant $25.00 price, for checking order estimates.',
  };
  const w = new DatasetWriter(path);
  w.instruments([inst]);
  w.bars(inst.id, bars);
  w.sessions(sessions);
  w.finish({ id: FLAT_ID, version: '1', name: 'Flat $25 test market', description: 'Test fixture', synthetic: true, startDate: sessions[0], endDate: sessions[sessions.length - 1], sources: ['test fixture'], coverageNotes: [] });
  return path;
}
