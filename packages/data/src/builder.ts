/**
 * Builds a historical dataset from providers into a SQLite file.
 * Run on the player's machine; the output is never committed (licensing).
 */
import { join } from 'node:path';
import {
  TradingCalendar,
  addDays,
  type CalendarEvent,
  type CorporateAction,
  type DatasetInfo,
  type Filing,
  type FundamentalFact,
  type Instrument,
  type NewsEvent,
  type SeriesInfo,
  type SeriesObservation,
} from '@tradingsim/engine';
import { curatedEvents } from './curated/events.js';
import fomc from './curated/fomc-meetings.json' with { type: 'json' };
import { corporateActionNotices, economicReleaseNotices, filingNotices, marketMoveNotices, policyRateNotices, resultsNotices } from './derived-news.js';
import { csvProvider } from './providers/csv.js';
import { FRED_SERIES, fetchFredSeries } from './providers/fred.js';
import { secClient } from './providers/sec.js';
import { stooqProvider } from './providers/stooq.js';
import { tiingoProvider } from './providers/tiingo.js';
import type { PriceProvider } from './providers/types.js';
import { yahooProvider } from './providers/yahoo.js';
import { UNIVERSE, instrumentIdFor, type UniverseEntry } from './universe.js';
import { DatasetWriter } from './writer.js';
import { isDistributionAdjustment } from './writer.js';

export interface BuildOptions {
  id: string;
  version?: string;
  provider: 'yahoo' | 'tiingo' | 'stooq' | 'csv';
  csvDir?: string;
  from: string;
  to: string;
  dataDir: string;
  symbols?: string[];
  fred: boolean;
  fredApiKey?: string;
  sec: boolean;
  secUserAgent?: string;
  tiingoApiKey?: string;
  log: (msg: string) => void;
}

export function makeProvider(opts: BuildOptions): PriceProvider {
  const cache = join(opts.dataDir, 'cache', opts.provider);
  switch (opts.provider) {
    case 'yahoo':
      return yahooProvider(cache, opts.log);
    case 'stooq':
      return stooqProvider(cache, opts.log);
    case 'tiingo':
      if (!opts.tiingoApiKey) throw new Error('Tiingo needs TIINGO_API_KEY');
      return tiingoProvider(cache, opts.tiingoApiKey, opts.log);
    case 'csv':
      if (!opts.csvDir) throw new Error('CSV import needs --csv-dir');
      return csvProvider(opts.csvDir);
  }
}

function providerSymbol(e: UniverseEntry, provider: BuildOptions['provider']): string | undefined {
  if (provider === 'tiingo' && e.kind === 'index') return undefined; // Tiingo does not serve indexes
  if (provider === 'stooq') return e.stooq ?? e.symbol;
  if (provider === 'tiingo') return e.tiingo ?? e.symbol;
  return e.yahoo ?? e.symbol;
}

export async function buildHistoricalDataset(opts: BuildOptions): Promise<{ path: string; notes: string[] }> {
  const log = opts.log;
  const cal = new TradingCalendar();
  const provider = makeProvider(opts);
  const entries = opts.symbols ? UNIVERSE.filter((e) => opts.symbols!.includes(e.symbol)) : UNIVERSE;
  const notes: string[] = [];
  for (const s of opts.symbols ?? []) {
    if (!UNIVERSE.some((e) => e.symbol === s)) {
      notes.push(`${s}: not in the curated universe (packages/data/src/universe.ts), so it was not fetched. Add it there with its type and sector to include it.`);
      log(`  ${s}: not in the curated universe; skipped`);
    }
  }
  const instruments: Instrument[] = [];
  const barsById = new Map<string, Awaited<ReturnType<PriceProvider['fetch']>>>();
  const actions: CorporateAction[] = [];
  log(`Fetching prices for ${entries.length} instruments from ${provider.name} (${opts.from} → ${opts.to})…`);
  let i = 0;
  for (const e of entries) {
    i++;
    const sym = providerSymbol(e, opts.provider);
    if (!sym) {
      notes.push(`${e.symbol}: not available from ${provider.name}.`);
      continue;
    }
    const hist = await provider.fetch({ symbol: sym, from: opts.from, to: opts.to, kind: e.kind });
    if (!hist || hist.bars.length < 5) {
      notes.push(`${e.symbol} (${e.name}): no price history from ${provider.name} — coverage gap${e.delisting ? ' (delisted company; consider Tiingo or a CSV vendor)' : ''}.`);
      log(`  [${i}/${entries.length}] ${e.symbol}: no data`);
      continue;
    }
    const id = instrumentIdFor(e.symbol);
    barsById.set(id, hist);
    const first = hist.bars[0].date;
    const last = hist.bars[hist.bars.length - 1].date;
    log(`  [${i}/${entries.length}] ${e.symbol}: ${hist.bars.length} bars ${first} → ${last}, ${hist.dividends.length} dividends, ${hist.splits.length} splits`);
    instruments.push({
      id,
      symbol: e.symbol,
      name: e.name,
      kind: e.kind,
      assetClass: e.assetClass,
      sector: e.sector,
      industry: e.industry,
      country: 'United States',
      region: e.region ?? 'United States',
      currency: 'USD',
      firstDate: first,
      lastDate: last,
      expenseRatio: e.expenseRatio,
      provenance: 'historical',
      source: hist.source,
      tradable: e.kind !== 'index',
      shortable: e.kind === 'stock' || e.kind === 'etf',
      optionable: !!e.optionable,
      description: e.description,
      attrs: { capBucket: e.cap, indexProduct: !!e.indexProduct, notes: hist.notes },
    });
    for (const s of hist.splits) {
      const distribution = isDistributionAdjustment(s.ratioFrom, s.ratioTo);
      if (distribution) notes.push(`${e.symbol} ${s.exDate}: ${provider.name} reports a ${s.ratioTo}-for-${s.ratioFrom} "split", which is a price adjustment for a spin-off or special distribution. It is applied as extra ${e.symbol} shares of equal value; the distributed company's shares are not modelled.`);
      actions.push({ id: `${id}-split-${s.exDate}`, instrumentId: id, type: 'split', exDate: s.exDate, ratioFrom: s.ratioFrom, ratioTo: s.ratioTo, ...(distribution ? { distribution: true } : {}), source: hist.source });
    }
    for (const d of hist.dividends) actions.push({ id: `${id}-div-${d.exDate}`, instrumentId: id, type: 'cash_dividend', exDate: d.exDate, amount: d.amount, payDate: d.payDate, source: hist.source });
  }
  const ids = new Set(instruments.map((x) => x.id));
  // Delistings where the price history ends before the dataset does.
  for (const e of entries) {
    const id = instrumentIdFor(e.symbol);
    const hist = barsById.get(id);
    if (!hist) continue;
    const last = hist.bars[hist.bars.length - 1].date;
    const ends = last < cal.addSessions(cal.sessionOnOrBefore(opts.to), -5);
    if (!ends) continue;
    if (!e.delisting) {
      notes.push(`${e.symbol}: price history ends on ${last} with no recorded delisting terms; shown as "no recent data".`);
      continue;
    }
    let terms = e.delisting.terms;
    if (terms?.targetInstrumentId && !ids.has(terms.targetInstrumentId)) {
      notes.push(`${e.symbol}: merger target ${terms.targetInstrumentId} not in dataset; positions settle at the last close instead.`);
      terms = undefined;
    }
    actions.push({ id: `${id}-delist`, instrumentId: id, type: 'delisting', exDate: cal.nextSession(last), reason: e.delisting.reason, terms, details: e.delisting.note, source: 'TradingSim universe file (public merger and bankruptcy records)' });
  }

  // Macro series.
  const series: SeriesInfo[] = [];
  const observations: SeriesObservation[] = [];
  if (opts.fred) {
    log(`Fetching ${FRED_SERIES.length} FRED series${opts.fredApiKey ? ' with vintages (API key)' : ' (latest values, modelled release dates)'}…`);
    for (const def of FRED_SERIES) {
      try {
        const r = await fetchFredSeries(def, join(opts.dataDir, 'cache', 'fred'), opts.fredApiKey, log);
        const obs = r.observations.filter((o) => o.period <= opts.to && o.availableDate <= opts.to && o.period >= addDays(opts.from, -800));
        observations.push(...obs);
        series.push({ id: def.id, name: def.name, category: def.category, units: def.units, frequency: def.frequency, source: `FRED, Federal Reserve Bank of St. Louis${def.restricted ? ' (copyrighted by its owner; local use only)' : ''}`, provenance: 'historical', vintageMode: r.vintageMode, dayCount: def.dayCount, description: def.description });
        log(`  ${def.id}: ${obs.length} observations (${r.vintageMode})`);
      } catch (e) {
        notes.push(`FRED ${def.id}: ${(e as Error).message}`);
      }
    }
    if (!opts.fredApiKey) notes.push('Economic data use latest revised values with modelled release dates (no FRED_API_KEY). Set FRED_API_KEY for first-release values and actual release dates.');
  }

  // SEC fundamentals and filings.
  const fundamentals: FundamentalFact[] = [];
  const filings: Filing[] = [];
  const cikOf = new Map<string, number>();
  if (opts.sec) {
    if (!opts.secUserAgent) {
      notes.push('SEC data skipped: set SEC_USER_AGENT to "Your Name your@email" as the SEC requires.');
    } else {
      const sec = secClient(join(opts.dataDir, 'cache', 'sec'), opts.secUserAgent, log);
      try {
        const tickers = await sec.tickerMap();
        const stocks = instruments.filter((x) => x.kind === 'stock');
        log(`Fetching SEC company facts and filings for ${stocks.length} stocks…`);
        for (const st of stocks) {
          const cik = tickers.get(st.symbol.replace('-', '.')) ?? tickers.get(st.symbol);
          if (!cik) {
            notes.push(`${st.symbol}: no current SEC ticker mapping; fundamentals unavailable.`);
            continue;
          }
          cikOf.set(st.id, cik);
          try {
            const facts = (await sec.companyFacts(cik, st.id)).filter((f) => f.filedDate >= addDays(opts.from, -800) && f.filedDate <= opts.to);
            fundamentals.push(...facts);
            const f = await sec.filings(cik, st.id, opts.from, opts.to);
            filings.push(...f.filings);
            log(`  ${st.symbol}: ${facts.length} facts, ${f.filings.length} filings`);
          } catch (e) {
            notes.push(`${st.symbol}: SEC data error ${(e as Error).message}`);
          }
        }
      } catch (e) {
        notes.push(`SEC ticker map unavailable: ${(e as Error).message}`);
      }
      notes.push('Fundamentals come from SEC XBRL (2009 onwards); earlier periods have filings but no structured financials.');
    }
  }

  // Model money-market fund: $1 NAV with the genuine 3-month T-bill yield (labelled derived).
  const bill = observations.filter((o) => o.seriesId === 'DGS3MO').sort((a, b) => (a.period < b.period ? -1 : 1));
  if (bill.length) {
    const first = bill.find((o) => o.period >= opts.from)?.period ?? opts.from;
    const mmfSessions = cal.sessionsBetween(cal.sessionOnOrAfter(first), cal.sessionOnOrBefore(opts.to));
    instruments.push({
      id: 'US:MODEL-MMF',
      symbol: 'MMF',
      name: 'Model money-market fund (3-month T-bill yield − 0.15 %)',
      kind: 'money_market',
      assetClass: 'cash',
      country: 'United States',
      region: 'United States',
      currency: 'USD',
      firstDate: mmfSessions[0],
      lastDate: mmfSessions[mmfSessions.length - 1],
      expenseRatio: 0.0015,
      provenance: 'derived',
      source: 'Derived from FRED DGS3MO (Board of Governors of the Federal Reserve System)',
      tradable: true,
      shortable: false,
      optionable: false,
      description: 'Not a real fund: a $1.00-NAV money-market model whose income accrues daily at the 3-month Treasury yield minus a 0.15 % expense ratio.',
    });
    barsById.set('US:MODEL-MMF', { bars: mmfSessions.map((d) => ({ date: d, open: 1, high: 1, low: 1, close: 1, volume: 0 })), dividends: [], splits: [], source: 'derived', notes: [] });
  }

  // News and calendar.
  const instMap = new Map(instruments.map((x) => [x.id, x]));
  const obsMap = new Map<string, SeriesObservation[]>();
  for (const o of observations) (obsMap.get(o.seriesId) ?? obsMap.set(o.seriesId, []).get(o.seriesId)!).push(o);
  const events: NewsEvent[] = [
    ...curatedEvents().filter((e) => e.availableDate >= opts.from && e.availableDate <= opts.to),
    ...economicReleaseNotices(series, obsMap, opts.from, opts.to),
    ...policyRateNotices(obsMap, opts.from, opts.to),
    ...filingNotices(filings.filter((f) => f.form !== '8-K' || (f.items ?? '').match(/1\.0[13]|2\.0[126]|3\.01|4\.02|5\.01|5\.02|8\.01/)), instMap, cikOf),
    ...resultsNotices(fundamentals.filter((f) => f.filedDate >= opts.from), instMap),
    ...corporateActionNotices(actions, instMap),
  ];
  const spy = barsById.get('US:SPY');
  if (spy) events.push(...marketMoveNotices('US:SPY', 'The S&P 500 ETF (SPY)', spy.bars));
  const calendarEvents: CalendarEvent[] = [];
  for (const m of (fomc as { meetings: Array<{ decisionDate: string; kind: string }> }).meetings) {
    if (m.kind !== 'scheduled' || m.decisionDate < opts.from || m.decisionDate > opts.to) continue;
    calendarEvents.push({ id: `fomc-${m.decisionDate}`, scheduledDate: m.decisionDate, knownSince: `${+m.decisionDate.slice(0, 4) - 1}-12-31`, type: 'central_bank', title: 'FOMC policy decision (scheduled meeting)' });
  }
  for (const s of series.filter((x) => x.vintageMode === 'first_release' || x.vintageMode === 'revised_modeled_lag')) {
    const firsts = new Map<string, string>();
    for (const o of obsMap.get(s.id) ?? []) if (!firsts.has(o.period) || o.availableDate < firsts.get(o.period)!) firsts.set(o.period, o.availableDate);
    for (const [period, d] of firsts) {
      if (d < opts.from || d > opts.to) continue;
      calendarEvents.push({ id: `rel-${s.id}-${period}`, scheduledDate: d, knownSince: `${+d.slice(0, 4) - 1}-12-31`, type: 'economic_release', title: `${s.name} release`, seriesId: s.id });
    }
  }
  for (let y = +opts.from.slice(0, 4); y <= +opts.to.slice(0, 4); y++) {
    for (let m = 1; m <= 12; m++) {
      const d = cal.monthlyExpiration(y, m);
      if (d >= opts.from && d <= opts.to) calendarEvents.push({ id: `opex-${d}`, scheduledDate: d, knownSince: `${y - 1}-12-31`, type: 'options_expiration', title: 'Monthly equity options expiration' });
    }
  }

  // Calendar validation against the reference ETF.
  const sessions = cal.sessionsBetween(opts.from, opts.to);
  if (spy) {
    const have = new Set(spy.bars.map((b) => b.date));
    const missing = sessions.filter((d) => d >= spy.bars[0].date && d <= spy.bars[spy.bars.length - 1].date && !have.has(d));
    const extra = spy.bars.filter((b) => !cal.isSession(b.date)).map((b) => b.date);
    if (missing.length || extra.length) notes.push(`Calendar check vs SPY: ${missing.length} expected sessions without a bar${missing.length ? ` (e.g. ${missing.slice(0, 3).join(', ')})` : ''}; ${extra.length} bars on non-session days${extra.length ? ` (e.g. ${extra.slice(0, 3).join(', ')})` : ''}.`);
  }

  const startDate = instruments.reduce((m, x) => (x.firstDate < m ? x.firstDate : m), opts.to);
  const endDate = instruments.reduce((m, x) => ((x.lastDate ?? '') > m ? x.lastDate! : m), opts.from);
  const info: DatasetInfo = {
    id: opts.id,
    version: opts.version ?? `${provider.name}-${new Date().toISOString().slice(0, 10)}`,
    name: `US historical markets (${provider.name})`,
    description: `Historical US stocks, ETFs, funds and indexes from ${provider.name}${opts.fred ? ', economic data from FRED' : ''}${opts.sec ? ', fundamentals and filings from SEC EDGAR' : ''}. Built locally; not for redistribution.`,
    synthetic: false,
    startDate,
    endDate,
    sources: [provider.name, ...(opts.fred ? ['FRED'] : []), ...(opts.sec && opts.secUserAgent ? ['SEC EDGAR'] : []), 'TradingSim curated educational summaries'],
    coverageNotes: notes,
    rates: {
      riskFree: series.some((s) => s.id === 'DGS3MO') ? 'DGS3MO' : undefined,
      fedFunds: series.some((s) => s.id === 'DFF') ? 'DFF' : undefined,
      vix: series.some((s) => s.id === 'VIXCLS') ? 'VIXCLS' : undefined,
    },
  };
  const path = join(opts.dataDir, 'datasets', `${opts.id}.sqlite`);
  const w = new DatasetWriter(path);
  try {
    w.instruments(instruments);
    for (const [id, h] of barsById) w.bars(id, h!.bars);
    w.actions(actions);
    w.series(series);
    w.observations(observations);
    w.events(events);
    w.calendarEvents(calendarEvents);
    w.fundamentals(fundamentals);
    w.filings(filings);
    w.sessions(sessions);
    w.finish(info, { builtAt: new Date().toISOString(), provider: provider.name, buildOptions: { from: opts.from, to: opts.to, fred: opts.fred, sec: opts.sec, vintages: !!opts.fredApiKey } });
  } catch (e) {
    w.abort();
    throw e;
  }
  log(`Wrote ${path}: ${instruments.length} instruments, ${actions.length} corporate actions, ${observations.length} observations, ${events.length} news items, ${fundamentals.length} facts.`);
  return { path, notes };
}
