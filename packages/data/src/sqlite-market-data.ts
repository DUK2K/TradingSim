/** MarketData implementation backed by a dataset SQLite file. */
import {
  TradingCalendar,
  type Bar,
  type CalendarEvent,
  type CorporateAction,
  type DatasetInfo,
  type Filing,
  type FundamentalFact,
  type ISODate,
  type Instrument,
  type MarketData,
  type NewsEvent,
  type SeriesInfo,
  type SeriesObservation,
} from '@tradingsim/engine';
import { Db, type Row } from './sqlite.js';
import { DATASET_SCHEMA_VERSION } from './schema.js';
import { DISTRIBUTION_ADJUSTMENT } from './writer.js';

function lowerBound(arr: Bar[], target: string): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].date < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function upperBound(arr: Bar[], target: string): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].date <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function rowToInstrument(r: Row): Instrument {
  return {
    id: r.id as string,
    symbol: r.symbol as string,
    name: r.name as string,
    kind: r.kind as Instrument['kind'],
    assetClass: r.asset_class as Instrument['assetClass'],
    sector: (r.sector as string) ?? undefined,
    industry: (r.industry as string) ?? undefined,
    country: (r.country as string) ?? undefined,
    region: (r.region as string) ?? undefined,
    currency: r.currency as string,
    exchange: (r.exchange as string) ?? undefined,
    firstDate: r.first_date as string,
    lastDate: (r.last_date as string) ?? undefined,
    expenseRatio: (r.expense_ratio as number) ?? undefined,
    provenance: r.provenance as Instrument['provenance'],
    source: r.source as string,
    tradable: !!r.tradable,
    shortable: !!r.shortable,
    optionable: !!r.optionable,
    multiplier: (r.multiplier as number) ?? 1,
    description: (r.description as string) ?? undefined,
    attrs: r.attrs ? JSON.parse(r.attrs as string) : undefined,
  };
}

function rowToAction(r: Row): CorporateAction {
  const base = { id: r.id as string, instrumentId: r.instrument_id as string, exDate: r.ex_date as string, announceDate: (r.announce_date as string) ?? undefined, source: (r.source as string) ?? undefined };
  if (r.type === 'split') return { ...base, type: 'split', ratioFrom: r.ratio_from as number, ratioTo: r.ratio_to as number, ...(r.details === DISTRIBUTION_ADJUSTMENT ? { distribution: true } : {}) };
  if (r.type === 'cash_dividend') return { ...base, type: 'cash_dividend', amount: r.amount as number, payDate: (r.pay_date as string) ?? undefined };
  return { ...base, type: 'delisting', reason: r.reason as 'acquired', terms: r.terms ? JSON.parse(r.terms as string) : undefined, details: (r.details as string) ?? undefined };
}

function rowToEvent(r: Row): NewsEvent {
  return {
    id: r.id as string,
    availableDate: r.available_date as string,
    eventDate: r.event_date as string,
    category: r.category as string,
    title: r.title as string,
    body: r.body as string,
    provenance: r.provenance as NewsEvent['provenance'],
    sourceName: (r.source_name as string) ?? undefined,
    sourceUrl: (r.source_url as string) ?? undefined,
    importance: r.importance as 1 | 2 | 3,
    instruments: JSON.parse(r.instruments as string),
    tags: JSON.parse(r.tags as string),
    perspectives: r.perspectives ? JSON.parse(r.perspectives as string) : undefined,
  };
}

export class SqliteMarketData implements MarketData {
  private db: Db;
  private _info: DatasetInfo;
  private _calendar: TradingCalendar;
  private instrumentMap = new Map<string, Instrument>();
  private barCache = new Map<string, Bar[]>();
  private seriesMap = new Map<string, SeriesInfo>();
  private obsCache = new Map<string, SeriesObservation[]>();
  private actionsAll?: CorporateAction[];
  readonly meta: Record<string, unknown>;

  constructor(readonly path: string) {
    this.db = new Db(path, { readOnly: true });
    const meta: Record<string, unknown> = {};
    for (const r of this.db.all<{ key: string; value: string }>('SELECT key, value FROM meta')) meta[r.key] = JSON.parse(r.value);
    this.meta = meta;
    if (meta.schemaVersion !== DATASET_SCHEMA_VERSION) throw new Error(`Dataset ${path} has schema ${String(meta.schemaVersion)}; expected ${DATASET_SCHEMA_VERSION}`);
    this._info = {
      id: meta.id as string,
      version: meta.version as string,
      name: meta.name as string,
      description: meta.description as string,
      synthetic: !!meta.synthetic,
      startDate: meta.startDate as string,
      endDate: meta.endDate as string,
      sources: (meta.sources as string[]) ?? [],
      coverageNotes: (meta.coverageNotes as string[]) ?? [],
      rates: meta.rates as DatasetInfo['rates'],
    };
    const sessions = this.db.all<{ date: string }>('SELECT date FROM sessions ORDER BY date').map((r) => r.date);
    this._calendar = new TradingCalendar(sessions.length ? sessions : undefined);
    for (const r of this.db.all('SELECT * FROM instruments ORDER BY id')) {
      const i = rowToInstrument(r);
      this.instrumentMap.set(i.id, i);
    }
    for (const r of this.db.all('SELECT * FROM series')) {
      this.seriesMap.set(r.id as string, {
        id: r.id as string,
        name: r.name as string,
        category: r.category as string,
        units: r.units as string,
        frequency: r.frequency as SeriesInfo['frequency'],
        source: r.source as string,
        provenance: r.provenance as SeriesInfo['provenance'],
        vintageMode: r.vintage_mode as SeriesInfo['vintageMode'],
        description: (r.description as string) ?? undefined,
        dayCount: (r.day_count as 360 | 365) ?? undefined,
      });
    }
  }

  close() {
    this.db.close();
  }

  info() {
    return this._info;
  }
  calendar() {
    return this._calendar;
  }
  instruments() {
    return [...this.instrumentMap.values()];
  }
  instrument(id: string) {
    return this.instrumentMap.get(id);
  }

  private loadBars(id: string): Bar[] {
    let arr = this.barCache.get(id);
    if (!arr) {
      arr = this.db.all<Bar>('SELECT date, open, high, low, close, volume FROM bars WHERE instrument_id = ? ORDER BY date', id);
      this.barCache.set(id, arr);
    }
    return arr;
  }

  bar(id: string, date: ISODate) {
    const arr = this.loadBars(id);
    const i = lowerBound(arr, date);
    return i < arr.length && arr[i].date === date ? arr[i] : undefined;
  }
  bars(id: string, from: ISODate, to: ISODate) {
    const arr = this.loadBars(id);
    return arr.slice(lowerBound(arr, from), upperBound(arr, to));
  }
  lastBarOnOrBefore(id: string, date: ISODate) {
    const arr = this.loadBars(id);
    const i = upperBound(arr, date) - 1;
    return i >= 0 ? arr[i] : undefined;
  }
  barsBefore(id: string, date: ISODate, count: number) {
    const arr = this.loadBars(id);
    const end = upperBound(arr, date);
    return arr.slice(Math.max(0, end - count), end);
  }

  actions(id: string | undefined, from: ISODate, to: ISODate) {
    if (!this.actionsAll) this.actionsAll = this.db.all('SELECT * FROM corporate_actions ORDER BY ex_date, id').map(rowToAction);
    return this.actionsAll.filter((a) => a.exDate >= from && a.exDate <= to && (id === undefined || a.instrumentId === id));
  }

  seriesList() {
    return [...this.seriesMap.values()];
  }
  seriesInfo(id: string) {
    return this.seriesMap.get(id);
  }
  seriesVintages(id: string, availableBy: ISODate, periodFrom?: ISODate) {
    let arr = this.obsCache.get(id);
    if (!arr) {
      // Datasets built before the `estimated` column existed: a series with modelled
      // release dates is estimated throughout; otherwise the flag is unknown (absent).
      const hasFlag = this.db.all<{ name: string }>('PRAGMA table_info(series_observations)').some((c) => c.name === 'estimated');
      const modelled = this.seriesMap.get(id)?.vintageMode === 'revised_modeled_lag';
      arr = this.db
        .all<{ period: string; available_date: string; value: number; estimated?: number }>(`SELECT period, available_date, value${hasFlag ? ', estimated' : ''} FROM series_observations WHERE series_id = ? ORDER BY period, available_date`, id)
        .map((r) => ({ seriesId: id, period: r.period, availableDate: r.available_date, value: r.value, ...(r.estimated || (!hasFlag && modelled) ? { estimated: true } : {}) }));
      this.obsCache.set(id, arr);
    }
    return arr.filter((o) => o.availableDate <= availableBy && (!periodFrom || o.period >= periodFrom));
  }

  events(availableFrom: ISODate, availableTo: ISODate) {
    return this.db.all('SELECT * FROM events WHERE available_date >= ? AND available_date <= ? ORDER BY available_date, id', availableFrom, availableTo).map(rowToEvent);
  }

  calendarEvents(knownBy: ISODate, scheduledFrom: ISODate, scheduledTo: ISODate): CalendarEvent[] {
    return this.db
      .all('SELECT * FROM calendar_events WHERE known_since <= ? AND scheduled_date >= ? AND scheduled_date <= ? ORDER BY scheduled_date, id', knownBy, scheduledFrom, scheduledTo)
      .map((r) => ({
        id: r.id as string,
        scheduledDate: r.scheduled_date as string,
        knownSince: r.known_since as string,
        type: r.type as string,
        title: r.title as string,
        seriesId: (r.series_id as string) ?? undefined,
        instrumentId: (r.instrument_id as string) ?? undefined,
      }));
  }

  fundamentals(id: string, filedBy: ISODate): FundamentalFact[] {
    return this.db
      .all('SELECT * FROM fundamentals WHERE instrument_id = ? AND filed_date <= ? ORDER BY period_end, filed_date', id, filedBy)
      .map((r) => ({
        instrumentId: id,
        concept: r.concept as string,
        periodStart: (r.period_start as string) ?? undefined,
        periodEnd: r.period_end as string,
        fiscalYear: (r.fiscal_year as number) ?? undefined,
        fiscalPeriod: (r.fiscal_period as string) ?? undefined,
        form: (r.form as string) ?? undefined,
        value: r.value as number,
        unit: r.unit as string,
        filedDate: r.filed_date as string,
        accession: (r.accession as string) ?? undefined,
      }));
  }

  filings(id: string | undefined, filedFrom: ISODate, filedTo: ISODate): Filing[] {
    const rows = id
      ? this.db.all('SELECT * FROM filings WHERE instrument_id = ? AND filed_date >= ? AND filed_date <= ? ORDER BY filed_date', id, filedFrom, filedTo)
      : this.db.all('SELECT * FROM filings WHERE filed_date >= ? AND filed_date <= ? ORDER BY filed_date', filedFrom, filedTo);
    return rows.map((r) => ({
      instrumentId: r.instrument_id as string,
      filedDate: r.filed_date as string,
      form: r.form as string,
      items: (r.items as string) ?? undefined,
      description: (r.description as string) ?? undefined,
      accession: r.accession as string,
      reportDate: (r.report_date as string) ?? undefined,
    }));
  }
}
