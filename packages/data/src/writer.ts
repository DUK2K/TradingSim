/** Writes a dataset SQLite file. */
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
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
} from '@tradingsim/engine';
import { Db } from './sqlite.js';
import { DATASET_DDL, DATASET_SCHEMA_VERSION } from './schema.js';

/** Marker stored in `corporate_actions.details` for split records that are really spin-off adjustments. */
export const DISTRIBUTION_ADJUSTMENT = 'distribution-adjustment';

/**
 * Real splits use small whole-number ratios (2-for-1, 3-for-2, 1-for-8). Providers
 * encode spin-offs as "splits" with large, nearly-equal factors such as 1000:1281.
 */
export function isDistributionAdjustment(ratioFrom: number, ratioTo: number): boolean {
  const r = ratioTo / ratioFrom;
  return Math.max(ratioFrom, ratioTo) >= 100 && r > 0.5 && r < 2;
}

export class DatasetWriter {
  private db: Db;
  private tmpPath: string;

  constructor(private finalPath: string) {
    mkdirSync(dirname(finalPath), { recursive: true });
    this.tmpPath = finalPath + '.building';
    for (const p of [this.tmpPath, this.tmpPath + '-wal', this.tmpPath + '-shm']) if (existsSync(p)) rmSync(p);
    this.db = new Db(this.tmpPath);
    this.db.exec(DATASET_DDL);
  }

  instruments(list: Instrument[]) {
    const st = this.db.prepare(
      `INSERT OR REPLACE INTO instruments (id, symbol, name, kind, asset_class, sector, industry, country, region, currency, exchange, first_date, last_date, expense_ratio, provenance, source, tradable, shortable, optionable, multiplier, description, attrs)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    this.db.transaction(() => {
      for (const i of list) {
        st.run(i.id, i.symbol, i.name, i.kind, i.assetClass, i.sector ?? null, i.industry ?? null, i.country ?? null, i.region ?? null, i.currency, i.exchange ?? null, i.firstDate, i.lastDate ?? null, i.expenseRatio ?? null, i.provenance, i.source, i.tradable ? 1 : 0, i.shortable ? 1 : 0, i.optionable ? 1 : 0, i.multiplier ?? 1, i.description ?? null, i.attrs ? JSON.stringify(i.attrs) : null);
      }
    });
  }

  bars(id: string, bars: Bar[]) {
    const st = this.db.prepare('INSERT OR REPLACE INTO bars (instrument_id, date, open, high, low, close, volume) VALUES (?,?,?,?,?,?,?)');
    this.db.transaction(() => {
      for (const b of bars) st.run(id, b.date, b.open, b.high, b.low, b.close, b.volume);
    });
  }

  actions(list: CorporateAction[]) {
    const st = this.db.prepare(
      'INSERT OR REPLACE INTO corporate_actions (id, instrument_id, type, ex_date, pay_date, announce_date, ratio_from, ratio_to, amount, reason, terms, details, source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    );
    this.db.transaction(() => {
      for (const a of list) {
        st.run(
          a.id,
          a.instrumentId,
          a.type,
          a.exDate,
          a.type === 'cash_dividend' ? (a.payDate ?? null) : null,
          a.announceDate ?? null,
          a.type === 'split' ? a.ratioFrom : null,
          a.type === 'split' ? a.ratioTo : null,
          a.type === 'cash_dividend' ? a.amount : null,
          a.type === 'delisting' ? a.reason : null,
          a.type === 'delisting' && a.terms ? JSON.stringify(a.terms) : null,
          a.type === 'delisting' ? (a.details ?? null) : a.type === 'split' && a.distribution ? DISTRIBUTION_ADJUSTMENT : null,
          a.source ?? null,
        );
      }
    });
  }

  series(list: SeriesInfo[]) {
    const st = this.db.prepare('INSERT OR REPLACE INTO series (id, name, category, units, frequency, source, provenance, vintage_mode, description, day_count) VALUES (?,?,?,?,?,?,?,?,?,?)');
    this.db.transaction(() => {
      for (const s of list) st.run(s.id, s.name, s.category, s.units, s.frequency, s.source, s.provenance, s.vintageMode, s.description ?? null, s.dayCount ?? null);
    });
  }

  observations(list: SeriesObservation[]) {
    const st = this.db.prepare('INSERT OR REPLACE INTO series_observations (series_id, period, available_date, value, estimated) VALUES (?,?,?,?,?)');
    this.db.transaction(() => {
      for (const o of list) st.run(o.seriesId, o.period, o.availableDate, o.value, o.estimated ? 1 : 0);
    });
  }

  events(list: NewsEvent[]) {
    const st = this.db.prepare(
      'INSERT OR REPLACE INTO events (id, available_date, event_date, category, title, body, provenance, source_name, source_url, importance, instruments, tags, perspectives) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    );
    this.db.transaction(() => {
      for (const e of list) st.run(e.id, e.availableDate, e.eventDate, e.category, e.title, e.body, e.provenance, e.sourceName ?? null, e.sourceUrl ?? null, e.importance, JSON.stringify(e.instruments), JSON.stringify(e.tags), e.perspectives ? JSON.stringify(e.perspectives) : null);
    });
  }

  calendarEvents(list: CalendarEvent[]) {
    const st = this.db.prepare('INSERT OR REPLACE INTO calendar_events (id, scheduled_date, known_since, type, title, series_id, instrument_id) VALUES (?,?,?,?,?,?,?)');
    this.db.transaction(() => {
      for (const e of list) st.run(e.id, e.scheduledDate, e.knownSince, e.type, e.title, e.seriesId ?? null, e.instrumentId ?? null);
    });
  }

  fundamentals(list: FundamentalFact[]) {
    const st = this.db.prepare('INSERT INTO fundamentals (instrument_id, concept, period_start, period_end, fiscal_year, fiscal_period, form, value, unit, filed_date, accession) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
    this.db.transaction(() => {
      for (const f of list) st.run(f.instrumentId, f.concept, f.periodStart ?? null, f.periodEnd, f.fiscalYear ?? null, f.fiscalPeriod ?? null, f.form ?? null, f.value, f.unit, f.filedDate, f.accession ?? null);
    });
  }

  filings(list: Filing[]) {
    const st = this.db.prepare('INSERT INTO filings (instrument_id, filed_date, form, items, description, accession, report_date) VALUES (?,?,?,?,?,?,?)');
    this.db.transaction(() => {
      for (const f of list) st.run(f.instrumentId, f.filedDate, f.form, f.items ?? null, f.description ?? null, f.accession, f.reportDate ?? null);
    });
  }

  sessions(dates: string[]) {
    const st = this.db.prepare('INSERT OR IGNORE INTO sessions (date) VALUES (?)');
    this.db.transaction(() => {
      for (const d of dates) st.run(d);
    });
  }

  /** Recompute instrument first/last dates from bars, write metadata and move the file into place. */
  finish(info: DatasetInfo, extraMeta: Record<string, unknown> = {}) {
    this.db.exec(`UPDATE instruments SET
      first_date = COALESCE((SELECT MIN(date) FROM bars WHERE bars.instrument_id = instruments.id), first_date),
      last_date = COALESCE((SELECT MAX(date) FROM bars WHERE bars.instrument_id = instruments.id), last_date)`);
    const meta: Record<string, unknown> = { ...info, schemaVersion: DATASET_SCHEMA_VERSION, ...extraMeta };
    const st = this.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
    this.db.transaction(() => {
      for (const [k, v] of Object.entries(meta)) st.run(k, JSON.stringify(v));
    });
    this.db.exec('ANALYZE;');
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    this.db.close();
    for (const p of [this.finalPath, this.finalPath + '-wal', this.finalPath + '-shm']) if (existsSync(p)) rmSync(p);
    renameSync(this.tmpPath, this.finalPath);
    for (const p of [this.tmpPath + '-wal', this.tmpPath + '-shm']) if (existsSync(p)) rmSync(p);
  }

  abort() {
    try {
      this.db.close();
    } catch {
      /* already closed */
    }
    for (const p of [this.tmpPath, this.tmpPath + '-wal', this.tmpPath + '-shm']) if (existsSync(p)) rmSync(p);
  }
}
