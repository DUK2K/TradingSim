import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BenchmarkRunner, PointInTimeView, Simulation, buildReport, buildWeeklyReview, makeConfig, defaultBenchmarks } from '@tradingsim/engine';
import { SqliteMarketData, computeMetrics, generateSynthetic, SYNTHETIC_BENCHMARKS, SYNTHETIC_MARKET_IDS } from '../src/index.js';
import { writeSynthetic } from '../src/synthetic-writer.js';
import { parseYahooChart } from '../src/providers/yahoo.js';
import { parseTiingo } from '../src/providers/tiingo.js';
import { parseLocalCSV } from '../src/providers/csv.js';
import { FRED_SERIES, fetchFredSeries, modeledRelease, parseFredGraphCSV, vintagesToObservations } from '../src/providers/fred.js';
import { createHash } from 'node:crypto';
import { isDistributionAdjustment } from '../src/writer.js';
import { parseCompanyFacts } from '../src/providers/sec.js';
import { splitRatio, unadjustForSplits } from '../src/providers/types.js';
import { curatedEvents } from '../src/curated/events.js';
import fomc from '../src/curated/fomc-meetings.json' with { type: 'json' };

let dir: string;
let md: SqliteMarketData;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'tsim-'));
  md = new SqliteMarketData(writeSynthetic(join(dir, 'syn.sqlite')));
});
afterAll(() => {
  md.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('synthetic dataset', () => {
  it('is deterministic', () => {
    const a = generateSynthetic();
    const b = generateSynthetic();
    expect(a.bars['SYN:AURL'].slice(-5)).toEqual(b.bars['SYN:AURL'].slice(-5));
    expect(a.events!.length).toBe(b.events!.length);
  });

  it('round-trips through SQLite with all record types', () => {
    const info = md.info();
    expect(info.synthetic).toBe(true);
    expect(md.instruments().length).toBe(38);
    expect(md.bar('SYN:MKT', '2008-10-10')).toBeDefined();
    expect(md.actions(undefined, '2001-01-01', '2015-12-31').some((a) => a.type === 'delisting')).toBe(true);
    expect(md.seriesVintages('SYN_CPI', '2015-12-31').length).toBeGreaterThan(300);
    expect(md.events('2008-01-01', '2008-12-31').length).toBeGreaterThan(50);
    expect(md.fundamentals('SYN:AURL', '2010-01-01').length).toBeGreaterThan(100);
  });

  it('keeps only scheduled policy meetings in the advance calendar', () => {
    const cal = md.calendarEvents('2008-12-31', '2008-10-01', '2008-10-31');
    expect(cal.some((c) => c.scheduledDate === '2008-10-08')).toBe(false); // emergency meeting
    expect(md.events('2008-10-08', '2008-10-08').some((e) => /unscheduled/i.test(e.title))).toBe(true);
  });

  it('computes point-in-time metrics without later filings', () => {
    const v = new PointInTimeView(md, '2009-03-06');
    const m = computeMetrics(v, 'SYN:GRAR', 'SYN:MKT');
    expect(m.price).toBeGreaterThan(0);
    expect(m.quarters.every((q) => q.filed <= '2009-03-06')).toBe(true);
    expect(m.beta1y).toBeGreaterThan(0.5);
    expect(m.volatility1y).toBeGreaterThan(0.2);
  });

  it('plays a full year with benchmarks, reviews and a report', () => {
    const config = makeConfig({ id: 'g', datasetId: md.info().id, datasetVersion: md.info().version, startDate: '2007-07-02', durationWeeks: 52, benchmarks: defaultBenchmarks(SYNTHETIC_BENCHMARKS) });
    const sim = Simulation.create(md, config);
    const bench = BenchmarkRunner.create(md, config);
    sim.placeOrder({ instrumentId: 'SYN:MKT', action: 'buy', type: 'market', quantity: '40', tif: 'day' });
    sim.placeOrder({ instrumentId: 'SYN:BOND', action: 'buy', type: 'market', quantity: '30', tif: 'day' });
    const t0 = Date.now();
    let lastReview;
    while (sim.state.status === 'active') {
      bench.advance();
      const w = sim.advanceWeek();
      lastReview = buildWeeklyReview(sim, w, bench.results(), SYNTHETIC_MARKET_IDS);
    }
    expect(Date.now() - t0).toBeLessThan(20000);
    expect(sim.state.weekIndex).toBe(52);
    expect(lastReview!.market.length).toBeGreaterThan(0);
    const report = buildReport(sim, bench.results(), 'sp500');
    expect(report.weeks).toBe(52);
    expect(report.benchmarks.filter((b) => b.available).length).toBeGreaterThanOrEqual(5);
    expect(report.performance.annualizedReturn).not.toBeNull();
    expect(report.score.components).toHaveLength(4);
    expect(sim.state.ledger.entries.some((e) => e.kind === 'dividend_payment')).toBe(true);
  });
});

describe('provider parsers (fixture formats, invented values)', () => {
  it('un-adjusts Yahoo split-adjusted prices and dividends', () => {
    // Two bars before a 2-for-1 split on 2020-01-03 and one after; Yahoo reports them split-adjusted.
    const ts = (d: string) => Date.parse(d + 'T14:30:00Z') / 1000;
    const json = {
      chart: {
        result: [
          {
            meta: { gmtoffset: -18000 },
            timestamp: [ts('2020-01-01'), ts('2020-01-02'), ts('2020-01-03')],
            indicators: { quote: [{ open: [50, 51, 52], high: [51, 52, 53], low: [49, 50, 51], close: [50.5, 51.5, 52.5], volume: [2000, 2000, 1000] }] },
            events: { splits: { a: { date: ts('2020-01-03'), numerator: 2, denominator: 1 } }, dividends: { b: { amount: 0.25, date: ts('2020-01-02') } } },
          },
        ],
        error: null,
      },
    };
    const h = parseYahooChart(json as never, { symbol: 'X', from: '2019-01-01', to: '2021-01-01', kind: 'stock' })!;
    expect(h.bars.map((b) => b.close)).toEqual([101, 103, 52.5]);
    expect(h.bars[0].volume).toBe(1000);
    expect(h.dividends[0]).toEqual({ exDate: '2020-01-02', amount: 0.5 });
    expect(h.splits[0]).toEqual({ exDate: '2020-01-03', ratioFrom: 1, ratioTo: 2 });
  });

  it('parses Tiingo rows with dividends and reverse splits', () => {
    const h = parseTiingo(
      [
        { date: '2020-01-02T00:00:00.000Z', open: 10, high: 11, low: 9, close: 10.5, volume: 100, divCash: 0, splitFactor: 1 },
        { date: '2020-01-03T00:00:00.000Z', open: 100, high: 110, low: 95, close: 105, volume: 10, divCash: 0.3, splitFactor: 0.1 },
      ],
      { symbol: 'X', from: '2020-01-01', to: '2020-12-31', kind: 'stock' },
    )!;
    expect(h.splits[0]).toEqual({ exDate: '2020-01-03', ratioFrom: 10, ratioTo: 1 });
    expect(h.dividends[0].amount).toBe(0.3);
  });

  it('parses local CSV and rejects invalid prices', () => {
    const ok = parseLocalCSV('date,open,high,low,close,volume,dividend,split\n2020-01-02,1,2,1,1.5,10,,\n2020-01-03,1.5,2,1,1.8,10,0.1,2\n', { symbol: 'X', from: '2020-01-01', to: '2020-12-31', kind: 'stock' })!;
    expect(ok.bars).toHaveLength(2);
    expect(ok.splits[0].ratioTo).toBe(2);
    expect(() => parseLocalCSV('date,open,high,low,close\n2020-01-02,1,2,-1,1\n', { symbol: 'X', from: '2020-01-01', to: '2020-12-31', kind: 'stock' })).toThrow(/Invalid/);
  });

  it('parses FRED CSV and turns ALFRED vintages into availability dates', () => {
    expect(parseFredGraphCSV('observation_date,UNRATE\n2008-08-01,6.1\n2008-09-01,.\n', 'UNRATE')).toEqual([{ period: '2008-08-01', value: 6.1 }]);
    const obs = vintagesToObservations('UNRATE', [
      { date: '2008-08-01', realtime_start: '2008-09-05', realtime_end: '2008-10-02', value: '6.1' },
      { date: '2008-08-01', realtime_start: '2008-10-03', realtime_end: '9999-12-31', value: '6.2' },
      { date: '1980-01-01', realtime_start: '1996-12-03', realtime_end: '9999-12-31', value: '6.3' },
    ]);
    expect(obs[0]).toEqual({ seriesId: 'UNRATE', period: '2008-08-01', availableDate: '2008-09-05', value: 6.1 });
    expect(obs[1].availableDate).toBe('2008-10-03');
    // Pre-ALFRED observation: modelled release (first Friday of February 1980), flagged as a reconstruction.
    expect(obs[2].availableDate).toBe('1980-02-01');
    expect(obs[2].estimated).toBe(true);
    expect(obs[1].estimated).toBeUndefined();
    expect(modeledRelease('CPIAUCSL', '2008-03-01')).toBe('2008-04-15');
  });

  it('recognises spin-off adjustments that providers report as splits', () => {
    expect(isDistributionAdjustment(1000, 1281)).toBe(true); // GE HealthCare spin-off (Yahoo)
    expect(isDistributionAdjustment(100, 104)).toBe(true);
    for (const [f, t] of [[1, 2], [2, 3], [8, 1], [1, 10], [1, 20], [4, 1]]) expect(isDistributionAdjustment(f, t)).toBe(false);
  });

  it('pages through long FRED vintage histories instead of truncating them', async () => {
    const cache = mkdtempSync(join(tmpdir(), 'tsim-fred-'));
    const page = (n: number, from: number) => Array.from({ length: n }, (_, k) => ({ date: `2000-01-${String((k % 28) + 1).padStart(2, '0')}`, realtime_start: `2000-02-${String((k % 28) + 1).padStart(2, '0')}`, realtime_end: '9999-12-31', value: String(from + k) }));
    const put = (key: string, body: unknown) => writeFileSync(join(cache, createHash('sha256').update(key).digest('hex').slice(0, 32) + '.cache'), JSON.stringify(body));
    put('fredapi|ICSA|0', { count: 100_003, observations: page(100_000, 0) });
    put('fredapi|ICSA|100000', { count: 100_003, observations: page(3, 100_000) });
    const def = FRED_SERIES.find((d) => d.id === 'ICSA')!;
    const r = await fetchFredSeries(def, cache, 'test-key');
    expect(r.vintageMode).toBe('first_release');
    expect(r.observations).toHaveLength(100_003);
    // A short final page that does not reach the reported count is an error, not a silent truncation.
    put('fredapi|PAYEMS|0', { count: 5, observations: page(3, 0) });
    await expect(fetchFredSeries(FRED_SERIES.find((d) => d.id === 'PAYEMS')!, cache, 'test-key')).rejects.toThrow(/received 3 of 5/);
    rmSync(cache, { recursive: true, force: true });
  });

  it('extracts SEC XBRL facts with filing dates', () => {
    const facts = parseCompanyFacts(
      { facts: { 'us-gaap': { Revenues: { units: { USD: [{ start: '2019-01-01', end: '2019-03-31', val: 100, accn: 'A1', fy: 2019, fp: 'Q1', form: '10-Q', filed: '2019-05-01' }, { start: '2019-01-01', end: '2019-03-31', val: 99, accn: 'A2', fy: 2019, fp: 'Q1', form: '8-K', filed: '2019-04-20' }] } } } } } as never,
      'US:X',
    );
    expect(facts).toHaveLength(1);
    expect(facts[0].filedDate).toBe('2019-05-01');
  });

  it('converts split factors to ratios and un-adjusts bars', () => {
    expect(splitRatio(1.5)).toEqual({ ratioFrom: 2, ratioTo: 3 });
    const raw = unadjustForSplits([{ date: '2020-01-01', open: 10, high: 10, low: 10, close: 10, volume: 100 }], [{ exDate: '2020-06-01', ratioFrom: 1, ratioTo: 4 }]);
    expect(raw[0].close).toBe(40);
    expect(raw[0].volume).toBe(25);
  });
});

describe('curated content', () => {
  it('has educational summaries labelled as such and dated sensibly', () => {
    const ev = curatedEvents();
    expect(ev.length).toBeGreaterThan(40);
    expect(ev.every((e) => e.provenance === 'educational_summary' && /^\d{4}-\d{2}-\d{2}$/.test(e.availableDate))).toBe(true);
    expect(new Set(ev.map((e) => e.id)).size).toBe(ev.length);
  });

  it('classifies FOMC meetings as scheduled or unscheduled', () => {
    const m = (fomc as { meetings: Array<{ decisionDate: string; kind: string }> }).meetings;
    expect(m.find((x) => x.decisionDate === '2008-12-16')?.kind).toBe('scheduled');
    expect(m.find((x) => x.decisionDate === '2020-03-15')?.kind).toBe('unscheduled');
    expect(m.find((x) => x.decisionDate === '2001-09-17')?.kind).toBe('unscheduled');
  });
});
