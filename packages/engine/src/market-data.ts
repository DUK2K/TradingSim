/**
 * Market data access: the provider-independent interface the engine uses, an
 * in-memory implementation for tests and generated datasets, and the
 * point-in-time guard that prevents look-ahead. See ARCHITECTURE.md §4.
 */
import { TradingCalendar } from './calendar.js';
import type { ISODate } from './dates.js';
import type {
  Bar,
  CalendarEvent,
  CorporateAction,
  DatasetInfo,
  Filing,
  FundamentalFact,
  Instrument,
  NewsEvent,
  SeriesInfo,
  SeriesObservation,
} from './types.js';

export class LookAheadError extends Error {
  constructor(what: string, requested: ISODate, asOf: ISODate) {
    super(`Look-ahead blocked: ${what} requested for ${requested} but the simulation is at ${asOf}`);
    this.name = 'LookAheadError';
  }
}

/**
 * Raw, unrestricted access to a dataset. Only the point-in-time view should be
 * handed to code that makes decisions or produces output for players.
 */
export interface MarketData {
  info(): DatasetInfo;
  calendar(): TradingCalendar;
  instruments(): Instrument[];
  instrument(id: string): Instrument | undefined;
  bar(id: string, date: ISODate): Bar | undefined;
  /** Bars with from ≤ date ≤ to, ascending. */
  bars(id: string, from: ISODate, to: ISODate): Bar[];
  lastBarOnOrBefore(id: string, date: ISODate): Bar | undefined;
  /** The `count` bars ending on or before `date`, ascending. */
  barsBefore(id: string, date: ISODate, count: number): Bar[];
  /** Actions with from ≤ exDate ≤ to. `id` undefined = all instruments. */
  actions(id: string | undefined, from: ISODate, to: ISODate): CorporateAction[];
  seriesList(): SeriesInfo[];
  seriesInfo(id: string): SeriesInfo | undefined;
  /** All vintages with availableDate ≤ availableBy (and period ≥ periodFrom). */
  seriesVintages(id: string, availableBy: ISODate, periodFrom?: ISODate): SeriesObservation[];
  events(availableFrom: ISODate, availableTo: ISODate): NewsEvent[];
  calendarEvents(knownBy: ISODate, scheduledFrom: ISODate, scheduledTo: ISODate): CalendarEvent[];
  fundamentals(id: string, filedBy: ISODate): FundamentalFact[];
  filings(id: string | undefined, filedFrom: ISODate, filedTo: ISODate): Filing[];
}

export interface InMemoryDatasetInput {
  info: DatasetInfo;
  instruments: Instrument[];
  bars: Record<string, Bar[]>;
  actions?: CorporateAction[];
  series?: SeriesInfo[];
  observations?: SeriesObservation[];
  events?: NewsEvent[];
  calendarEvents?: CalendarEvent[];
  fundamentals?: FundamentalFact[];
  filings?: Filing[];
  sessions?: ISODate[];
}

function lowerBound<T>(arr: T[], key: (t: T) => string, target: string): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (key(arr[mid]) < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function upperBound<T>(arr: T[], key: (t: T) => string, target: string): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (key(arr[mid]) <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const barDate = (b: Bar) => b.date;

export class InMemoryMarketData implements MarketData {
  private readonly _info: DatasetInfo;
  private readonly _calendar: TradingCalendar;
  private readonly instrumentMap = new Map<string, Instrument>();
  private readonly barMap = new Map<string, Bar[]>();
  private readonly actionList: CorporateAction[];
  private readonly seriesMap = new Map<string, SeriesInfo>();
  private readonly obsMap = new Map<string, SeriesObservation[]>();
  private readonly eventList: NewsEvent[];
  private readonly calEvents: CalendarEvent[];
  private readonly fundMap = new Map<string, FundamentalFact[]>();
  private readonly filingList: Filing[];

  constructor(input: InMemoryDatasetInput) {
    this._info = input.info;
    this._calendar = new TradingCalendar(input.sessions);
    for (const inst of input.instruments) this.instrumentMap.set(inst.id, inst);
    for (const [id, bars] of Object.entries(input.bars)) {
      this.barMap.set(id, [...bars].sort((a, b) => (a.date < b.date ? -1 : 1)));
    }
    this.actionList = [...(input.actions ?? [])].sort((a, b) =>
      a.exDate === b.exDate ? (a.id < b.id ? -1 : 1) : a.exDate < b.exDate ? -1 : 1,
    );
    for (const s of input.series ?? []) this.seriesMap.set(s.id, s);
    for (const o of input.observations ?? []) {
      let arr = this.obsMap.get(o.seriesId);
      if (!arr) this.obsMap.set(o.seriesId, (arr = []));
      arr.push(o);
    }
    for (const arr of this.obsMap.values()) {
      arr.sort((a, b) =>
        a.period === b.period ? (a.availableDate < b.availableDate ? -1 : 1) : a.period < b.period ? -1 : 1,
      );
    }
    this.eventList = [...(input.events ?? [])].sort((a, b) =>
      a.availableDate === b.availableDate ? (a.id < b.id ? -1 : 1) : a.availableDate < b.availableDate ? -1 : 1,
    );
    this.calEvents = [...(input.calendarEvents ?? [])].sort((a, b) => (a.scheduledDate < b.scheduledDate ? -1 : 1));
    for (const f of input.fundamentals ?? []) {
      let arr = this.fundMap.get(f.instrumentId);
      if (!arr) this.fundMap.set(f.instrumentId, (arr = []));
      arr.push(f);
    }
    this.filingList = [...(input.filings ?? [])].sort((a, b) => (a.filedDate < b.filedDate ? -1 : 1));
  }

  info() {
    return this._info;
  }
  calendar() {
    return this._calendar;
  }
  instruments() {
    return [...this.instrumentMap.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  }
  instrument(id: string) {
    return this.instrumentMap.get(id);
  }
  bar(id: string, date: ISODate) {
    const arr = this.barMap.get(id);
    if (!arr) return undefined;
    const i = lowerBound(arr, barDate, date);
    return i < arr.length && arr[i].date === date ? arr[i] : undefined;
  }
  bars(id: string, from: ISODate, to: ISODate) {
    const arr = this.barMap.get(id);
    if (!arr) return [];
    return arr.slice(lowerBound(arr, barDate, from), upperBound(arr, barDate, to));
  }
  lastBarOnOrBefore(id: string, date: ISODate) {
    const arr = this.barMap.get(id);
    if (!arr) return undefined;
    const i = upperBound(arr, barDate, date) - 1;
    return i >= 0 ? arr[i] : undefined;
  }
  barsBefore(id: string, date: ISODate, count: number) {
    const arr = this.barMap.get(id);
    if (!arr) return [];
    const end = upperBound(arr, barDate, date);
    return arr.slice(Math.max(0, end - count), end);
  }
  actions(id: string | undefined, from: ISODate, to: ISODate) {
    const lo = lowerBound(this.actionList, (a) => a.exDate, from);
    const hi = upperBound(this.actionList, (a) => a.exDate, to);
    const slice = this.actionList.slice(lo, hi);
    return id === undefined ? slice : slice.filter((a) => a.instrumentId === id);
  }
  seriesList() {
    return [...this.seriesMap.values()];
  }
  seriesInfo(id: string) {
    return this.seriesMap.get(id);
  }
  seriesVintages(id: string, availableBy: ISODate, periodFrom?: ISODate) {
    const arr = this.obsMap.get(id) ?? [];
    return arr.filter((o) => o.availableDate <= availableBy && (!periodFrom || o.period >= periodFrom));
  }
  events(availableFrom: ISODate, availableTo: ISODate) {
    const lo = lowerBound(this.eventList, (e) => e.availableDate, availableFrom);
    const hi = upperBound(this.eventList, (e) => e.availableDate, availableTo);
    return this.eventList.slice(lo, hi);
  }
  calendarEvents(knownBy: ISODate, scheduledFrom: ISODate, scheduledTo: ISODate) {
    return this.calEvents.filter(
      (e) => e.knownSince <= knownBy && e.scheduledDate >= scheduledFrom && e.scheduledDate <= scheduledTo,
    );
  }
  fundamentals(id: string, filedBy: ISODate) {
    return (this.fundMap.get(id) ?? []).filter((f) => f.filedDate <= filedBy);
  }
  filings(id: string | undefined, filedFrom: ISODate, filedTo: ISODate) {
    return this.filingList.filter(
      (f) => (id === undefined || f.instrumentId === id) && f.filedDate >= filedFrom && f.filedDate <= filedTo,
    );
  }
}

/** Instrument as visible at a point in time (no last date, delisting only once effective). */
export interface VisibleInstrument extends Omit<Instrument, 'lastDate'> {
  status: 'active' | 'delisted' | 'no_recent_data';
  delistedOn?: ISODate;
  delistReason?: string;
}

/**
 * A view of the market as it was known at `asOf`. Every accessor either
 * filters to information available by `asOf` or throws LookAheadError when
 * asked for something later. Construct a new view for each date.
 */
export class PointInTimeView {
  /**
   * @param asOf last session whose prices are known.
   * @param infoAsOf last calendar day whose news, releases and filings are known
   *   (defaults to asOf; a weekend decision point uses the Sunday of the week).
   */
  readonly infoAsOf: ISODate;
  constructor(
    readonly md: MarketData,
    readonly asOf: ISODate,
    infoAsOf?: ISODate,
  ) {
    this.infoAsOf = infoAsOf && infoAsOf > asOf ? infoAsOf : asOf;
  }

  private guard(what: string, date: ISODate) {
    if (date > this.asOf) throw new LookAheadError(what, date, this.asOf);
  }

  private guardInfo(what: string, date: ISODate) {
    if (date > this.infoAsOf) throw new LookAheadError(what, date, this.infoAsOf);
  }

  info(): DatasetInfo {
    // End date of the dataset is configuration, not market information.
    return this.md.info();
  }

  calendar(): TradingCalendar {
    return this.md.calendar();
  }

  bar(id: string, date: ISODate = this.asOf): Bar | undefined {
    this.guard(`bar ${id}`, date);
    return this.md.bar(id, date);
  }

  bars(id: string, from: ISODate, to: ISODate = this.asOf): Bar[] {
    this.guard(`bars ${id}`, to);
    return this.md.bars(id, from, to);
  }

  lastBar(id: string, onOrBefore: ISODate = this.asOf): Bar | undefined {
    this.guard(`last bar ${id}`, onOrBefore);
    return this.md.lastBarOnOrBefore(id, onOrBefore);
  }

  barsBefore(id: string, count: number, onOrBefore: ISODate = this.asOf): Bar[] {
    this.guard(`bars ${id}`, onOrBefore);
    return this.md.barsBefore(id, onOrBefore, count);
  }

  private visible(inst: Instrument): VisibleInstrument | undefined {
    if (inst.firstDate > this.asOf) return undefined;
    const { lastDate, ...rest } = inst;
    const delist = this.md
      .actions(inst.id, inst.firstDate, this.asOf)
      .find((a) => a.type === 'delisting');
    if (delist && delist.type === 'delisting') {
      return { ...rest, status: 'delisted', delistedOn: delist.exDate, delistReason: delist.reason, tradable: false };
    }
    const stale = lastDate !== undefined && lastDate < this.md.calendar().addSessions(this.asOf, -10);
    return { ...rest, status: stale ? 'no_recent_data' : 'active' };
  }

  instrument(id: string): VisibleInstrument | undefined {
    const inst = this.md.instrument(id);
    return inst ? this.visible(inst) : undefined;
  }

  /** Full (unsanitised) metadata — engine-internal use only; never send to players. */
  rawInstrument(id: string): Instrument | undefined {
    const inst = this.md.instrument(id);
    return inst && inst.firstDate <= this.asOf ? inst : undefined;
  }

  instruments(): VisibleInstrument[] {
    const out: VisibleInstrument[] = [];
    for (const inst of this.md.instruments()) {
      const v = this.visible(inst);
      if (v) out.push(v);
    }
    return out;
  }

  actions(id: string | undefined, from: ISODate, to: ISODate = this.asOf): CorporateAction[] {
    this.guard('corporate actions', to);
    return this.md.actions(id, from, to);
  }

  /** Actions announced by infoAsOf whose ex-date is still ahead. */
  announcedActions(id: string | undefined, horizonDays = 90): CorporateAction[] {
    const ahead = new Date(Date.parse(this.asOf + 'T00:00:00Z') + horizonDays * 86_400_000).toISOString().slice(0, 10);
    return this.md
      .actions(id, this.asOf, ahead)
      .filter((a) => a.exDate > this.asOf && a.announceDate !== undefined && a.announceDate <= this.infoAsOf);
  }

  seriesList(): SeriesInfo[] {
    return this.md.seriesList();
  }

  seriesInfo(id: string) {
    return this.md.seriesInfo(id);
  }

  /** Latest known value for each period, as of asOf. */
  series(id: string, periodFrom?: ISODate): SeriesObservation[] {
    const vintages = this.md.seriesVintages(id, this.infoAsOf, periodFrom);
    const latest = new Map<string, SeriesObservation>();
    for (const o of vintages) {
      const cur = latest.get(o.period);
      if (!cur || o.availableDate >= cur.availableDate) latest.set(o.period, o);
    }
    return [...latest.values()].sort((a, b) => (a.period < b.period ? -1 : 1));
  }

  /** First-release value per period (for "as originally reported" displays). */
  seriesFirstReleases(id: string, periodFrom?: ISODate): SeriesObservation[] {
    const vintages = this.md.seriesVintages(id, this.infoAsOf, periodFrom);
    const first = new Map<string, SeriesObservation>();
    for (const o of vintages) {
      const cur = first.get(o.period);
      if (!cur || o.availableDate < cur.availableDate) first.set(o.period, o);
    }
    return [...first.values()].sort((a, b) => (a.period < b.period ? -1 : 1));
  }

  /** Most recent value of a series known at asOf. */
  latestValue(id: string): SeriesObservation | undefined {
    const from = new Date(Date.parse(this.asOf + 'T00:00:00Z') - 400 * 86_400_000).toISOString().slice(0, 10);
    const s = this.series(id, from);
    return s.length ? s[s.length - 1] : undefined;
  }

  events(from: ISODate, to: ISODate = this.infoAsOf): NewsEvent[] {
    this.guardInfo('news', to);
    return this.md.events(from, to);
  }

  calendarEvents(scheduledFrom: ISODate, scheduledTo: ISODate): CalendarEvent[] {
    return this.md.calendarEvents(this.infoAsOf, scheduledFrom, scheduledTo);
  }

  fundamentals(id: string): FundamentalFact[] {
    return this.md.fundamentals(id, this.infoAsOf);
  }

  filings(id: string | undefined, from: ISODate, to: ISODate = this.infoAsOf): Filing[] {
    this.guardInfo('filings', to);
    return this.md.filings(id, from, to);
  }
}
