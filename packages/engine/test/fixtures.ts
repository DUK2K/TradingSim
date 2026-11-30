/**
 * Small, hand-checkable fixture datasets for engine tests. All values are
 * invented for testing and are not historical market data.
 */
import {
  InMemoryMarketData,
  TradingCalendar,
  makeConfig,
  type Bar,
  type CorporateAction,
  type ISODate,
  type Instrument,
  type SeriesInfo,
  type SeriesObservation,
  type SimulationConfig,
  type NewsEvent,
  type CalendarEvent,
} from '../src/index.js';

export const CAL = new TradingCalendar();

export function sessions(from: ISODate, to: ISODate): ISODate[] {
  return CAL.sessionsBetween(from, to);
}

/** Flat bars at `price` with given volume; overrides replace specific days. */
export function flatBars(from: ISODate, to: ISODate, price: number, overrides: Record<string, Partial<Bar>> = {}, volume = 1_000_000): Bar[] {
  return sessions(from, to).map((date) => {
    const o = overrides[date] ?? {};
    const open = o.open ?? price;
    const close = o.close ?? price;
    return {
      date,
      open,
      close,
      high: o.high ?? Math.max(open, close),
      low: o.low ?? Math.min(open, close),
      volume: o.volume ?? volume,
    };
  });
}

export function inst(id: string, kind: Instrument['kind'] = 'stock', extra: Partial<Instrument> = {}): Instrument {
  return {
    id,
    symbol: id.split(':')[1] ?? id,
    name: `Test ${id}`,
    kind,
    assetClass: kind === 'money_market' ? 'cash' : kind === 'index' ? 'equity' : 'equity',
    sector: 'Technology',
    currency: 'USD',
    firstDate: '2017-12-01',
    lastDate: '2018-06-29',
    provenance: 'synthetic',
    source: 'test fixture',
    tradable: kind !== 'index',
    shortable: kind === 'stock' || kind === 'etf',
    optionable: kind === 'stock' || kind === 'etf',
    multiplier: 1,
    ...extra,
  };
}

export const START = '2017-12-01';
export const END = '2018-06-29';

export interface FixtureOptions {
  bars?: Record<string, Bar[]>;
  instruments?: Instrument[];
  actions?: CorporateAction[];
  series?: SeriesInfo[];
  observations?: SeriesObservation[];
  events?: NewsEvent[];
  calendarEvents?: CalendarEvent[];
}

export function constantSeries(id: string, value: number, from = START, to = END, dayCount: 360 | 365 = 365): { info: SeriesInfo; obs: SeriesObservation[] } {
  return {
    info: { id, name: id, category: 'rates', units: 'percent', frequency: 'daily', source: 'fixture', provenance: 'synthetic', vintageMode: 'market_close', dayCount },
    obs: sessions(from, to).map((d) => ({ seriesId: id, period: d, availableDate: d, value })),
  };
}

export function makeMarket(opts: FixtureOptions = {}) {
  const rf = constantSeries('RF', 2.0);
  const ff = constantSeries('FF', 1.5, START, END, 360);
  const instruments = opts.instruments ?? [inst('T:AAA'), inst('T:BBB')];
  const bars = opts.bars ?? {
    'T:AAA': flatBars(START, END, 100),
    'T:BBB': flatBars(START, END, 50),
  };
  return new InMemoryMarketData({
    info: {
      id: 'fixture',
      version: '1',
      name: 'Fixture',
      description: 'Engine test fixture',
      synthetic: true,
      startDate: START,
      endDate: END,
      sources: ['test'],
      coverageNotes: [],
      rates: { riskFree: 'RF', fedFunds: 'FF' },
    },
    instruments,
    bars,
    actions: opts.actions ?? [],
    series: [rf.info, ff.info, ...(opts.series ?? [])],
    observations: [...rf.obs, ...ff.obs, ...(opts.observations ?? [])],
    events: opts.events ?? [],
    calendarEvents: opts.calendarEvents ?? [],
  });
}

/** Simplified realism, zero commission: fills at exact bar prices. */
export function cfg(extra: Partial<SimulationConfig> = {}): SimulationConfig {
  return makeConfig({
    id: 'g1',
    datasetId: 'fixture',
    datasetVersion: '1',
    startDate: '2018-01-08',
    durationWeeks: 12,
    realism: 'simplified',
    commission: 'zero',
    ...extra,
  });
}
