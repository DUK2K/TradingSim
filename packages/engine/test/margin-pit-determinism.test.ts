import { describe, expect, it } from 'vitest';
import {
  ACCT,
  D,
  InMemoryMarketData,
  LookAheadError,
  PointInTimeView,
  Simulation,
  balance,
  positionQty,
  type Bar,
  type CorporateAction,
  type MarketData,
} from '../src/index.js';
import { reconciliationGap } from './accounting.test.js';
import { cfg, flatBars, inst, makeMarket, START, END } from './fixtures.js';

const margin = (extra = {}) => cfg({ accountType: 'margin', allowShort: true, maxLeverage: 2, ...extra });

describe('short selling', () => {
  it('books short proceeds, borrow fees, short dividends and cover P&L', () => {
    const div: CorporateAction = { id: 'd', instrumentId: 'T:AAA', type: 'cash_dividend', exDate: '2018-01-17', payDate: '2018-02-01', amount: 1 };
    const bars = flatBars(START, END, 100).map((b) => (b.date >= '2018-02-05' ? { ...b, open: 90, high: 90, low: 90, close: 90 } : b));
    const md = makeMarket({ actions: [div], bars: { 'T:AAA': bars, 'T:BBB': flatBars(START, END, 50) } });
    const sim = Simulation.create(md, margin());
    expect(() => Simulation.create(md, cfg()).placeOrder({ instrumentId: 'T:AAA', action: 'short', type: 'market', quantity: '1', tif: 'day' })).toThrow(/margin account/);
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'short', type: 'market', quantity: '100', tif: 'day' });
    sim.advanceWeek();
    expect(balance(sim.state.ledger, ACCT.cash).toString()).toBe('20000');
    expect(balance(sim.state.ledger, ACCT.short('T:AAA')).toString()).toBe('-10000');
    expect(sim.account().equity.toFixed(2)).toBe('9999.67'); // 4 days of borrow accrued: 10000 × 0.3 % × 4/360
    sim.advanceWeek();
    expect(balance(sim.state.ledger, ACCT.shortDividends).toString()).toBe('100');
    sim.advanceWeek();
    sim.advanceWeek();
    // Borrow fee for 8–31 January (23 days) posted on the first session of February.
    expect(balance(sim.state.ledger, ACCT.borrow).toString()).toBe('1.92');
    expect(reconciliationGap(sim)).toBe('0');
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'cover', type: 'market', quantity: '100', tif: 'day' });
    sim.advanceWeek();
    const cover = sim.state.fills[sim.state.fills.length - 1];
    expect(cover.price.toString()).toBe('90');
    expect(cover.realizedPnl!.toString()).toBe('1000');
    expect(sim.state.positions['T:AAA']).toBeUndefined();
    expect(reconciliationGap(sim)).toBe('0');
  });

  it('accrues margin interest on a debit balance', () => {
    const sim = Simulation.create(makeMarket(), margin());
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '150', tif: 'day' });
    for (let i = 0; i < 4; i++) sim.advanceWeek();
    // (1.5 % + 2.5 %) × 5000 × 23/360 = 12.777… posted on 1 February.
    expect(balance(sim.state.ledger, ACCT.marginInterest).toString()).toBe('12.78');
    expect(sim.account().marginLoan.toString()).toBe('5012.78');
    expect(reconciliationGap(sim)).toBe('0');
  });

  it('issues a margin call and liquidates at the next open', () => {
    const bars = flatBars(START, END, 100).map((b) => (b.date >= '2018-01-16' ? { ...b, open: 60, high: 60, low: 60, close: 60 } : b));
    const md = makeMarket({ bars: { 'T:AAA': bars, 'T:BBB': flatBars(START, END, 50) } });
    const sim = Simulation.create(md, margin());
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '190', tif: 'day' });
    sim.advanceWeek();
    sim.advanceWeek();
    const call = sim.state.events.find((e) => e.type === 'margin_call');
    expect(call?.date).toBe('2018-01-16');
    const liq = sim.state.fills.find((f) => f.source === 'liquidation')!;
    expect(liq.date).toBe('2018-01-17');
    expect(Number(liq.quantity)).toBeGreaterThanOrEqual(60);
    expect(Number(liq.quantity)).toBeLessThanOrEqual(70);
    const acct = sim.account();
    expect(acct.equity.gte(acct.maintenanceRequirement)).toBe(true);
    expect(reconciliationGap(sim)).toBe('0');
  });

  it('enforces Reg T buying power in a margin account', () => {
    const sim = Simulation.create(makeMarket(), margin());
    expect(sim.account().buyingPower.toString()).toBe('20000');
    expect(() => sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '200', tif: 'day' })).toThrow(/buying power/);
  });
});

describe('point-in-time integrity', () => {
  const md = makeMarket({
    instruments: [inst('T:AAA'), inst('T:BBB'), inst('T:NEW', 'stock', { firstDate: '2018-02-01' })],
    bars: { 'T:AAA': flatBars(START, END, 100), 'T:BBB': flatBars(START, END, 50), 'T:NEW': flatBars('2018-02-01', END, 20) },
    series: [{ id: 'UNRATE', name: 'Unemployment', category: 'labor', units: '%', frequency: 'monthly', source: 'fixture', provenance: 'synthetic', vintageMode: 'first_release' }],
    observations: [
      { seriesId: 'UNRATE', period: '2018-01-01', availableDate: '2018-02-02', value: 4.1 },
      { seriesId: 'UNRATE', period: '2018-01-01', availableDate: '2018-03-09', value: 4.2 },
    ],
    events: [{ id: 'e1', availableDate: '2018-01-10', eventDate: '2018-01-10', category: 'macro', title: 'Item', body: '', provenance: 'synthetic', importance: 1, instruments: [], tags: [] }],
    calendarEvents: [{ id: 'c1', scheduledDate: '2018-01-31', knownSince: '2018-01-15', type: 'fomc', title: 'FOMC decision' }],
  });

  it('blocks reads after the view date', () => {
    const v = new PointInTimeView(md, '2018-01-12');
    expect(() => v.bar('T:AAA', '2018-01-16')).toThrow(LookAheadError);
    expect(() => v.bars('T:AAA', '2018-01-01', '2018-01-16')).toThrow(LookAheadError);
    expect(() => v.events('2018-01-01', '2018-01-16')).toThrow(LookAheadError);
    expect(() => v.actions(undefined, '2018-01-01', '2018-01-16')).toThrow(LookAheadError);
    expect(v.bars('T:AAA', '2018-01-01').at(-1)!.date).toBe('2018-01-12');
  });

  it('hides instruments before listing and strips last-date metadata', () => {
    const before = new PointInTimeView(md, '2018-01-31');
    expect(before.instruments().map((i) => i.id)).toEqual(['T:AAA', 'T:BBB']);
    expect(before.instrument('T:NEW')).toBeUndefined();
    expect(before.instrument('T:AAA')).not.toHaveProperty('lastDate');
    expect(new PointInTimeView(md, '2018-02-01').instrument('T:NEW')?.symbol).toBe('NEW');
  });

  it('serves economic data by vintage: first release first, revision only when published', () => {
    expect(new PointInTimeView(md, '2018-02-01').series('UNRATE')).toEqual([]);
    expect(new PointInTimeView(md, '2018-02-02').series('UNRATE')[0].value).toBe(4.1);
    const later = new PointInTimeView(md, '2018-03-09');
    expect(later.series('UNRATE')[0].value).toBe(4.2);
    expect(later.seriesFirstReleases('UNRATE')[0].value).toBe(4.1);
  });

  it('shows scheduled events only once they are known', () => {
    expect(new PointInTimeView(md, '2018-01-12').calendarEvents('2018-01-12', '2018-03-01')).toEqual([]);
    expect(new PointInTimeView(md, '2018-01-19').calendarEvents('2018-01-19', '2018-03-01')).toHaveLength(1);
  });

  it('produces identical state when only future data differs (no leakage into decisions or valuation)', () => {
    const changeAfter = (cutoff: string): MarketData =>
      makeMarket({
        bars: {
          'T:AAA': flatBars(START, END, 100).map((b) => (b.date > cutoff ? { ...b, open: 300, high: 400, low: 10, close: 350, volume: 5 } : b)),
          'T:BBB': flatBars(START, END, 50).map((b) => (b.date > cutoff ? { ...b, close: 1, low: 1 } : b)),
        },
        actions: [{ id: 'late', instrumentId: 'T:AAA', type: 'split', exDate: '2018-03-05', ratioFrom: 1, ratioTo: 10 }],
      });
    const a = Simulation.create(changeAfter('2018-02-02'), margin({ optionsLevel: 2, instrumentKinds: ['stock', 'etf', 'option'] }));
    const b = Simulation.create(makeMarket(), margin({ optionsLevel: 2, instrumentKinds: ['stock', 'etf', 'option'] }));
    for (const sim of [a, b]) {
      sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '10', tif: 'day' });
      sim.placeOrder({ instrumentId: 'OPT|T:AAA|2018-03-16|C|100', action: 'buy', type: 'market', quantity: '1', tif: 'day' });
      sim.placeOrder({ instrumentId: 'T:BBB', action: 'buy', type: 'limit', limitPrice: '10', quantity: '5', tif: 'gtc' });
      for (let i = 0; i < 4; i++) sim.advanceWeek();
    }
    expect(a.state.decisionDate).toBe('2018-02-02');
    expect(a.hash()).toBe(b.hash());
    expect(JSON.stringify(a.previewOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '1', tif: 'day' }))).toBe(
      JSON.stringify(b.previewOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '1', tif: 'day' })),
    );
  });
});

describe('determinism, save and replay', () => {
  const script = (sim: Simulation) => {
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '30', tif: 'day', stopLoss: '90' });
    sim.addJournal({ title: 'Thesis', instrumentId: 'T:AAA', hypothesis: 'Test', confidence: 70, exitPlan: 'Stop at 90' });
    sim.addPrediction({ instrumentId: 'T:AAA', direction: 'up', horizonWeeks: 2, confidence: 60, targetPrice: 104 });
    sim.advanceWeek();
    sim.placeOrder({ instrumentId: 'T:BBB', action: 'buy', type: 'limit', limitPrice: '49', quantity: '20', tif: 'gtc' });
    sim.advanceWeek();
    sim.advanceWeek();
  };
  const md = () =>
    makeMarket({
      bars: {
        'T:AAA': flatBars(START, END, 100, {
          '2018-01-17': { high: 105, low: 97, close: 103 },
          '2018-01-18': { open: 103, high: 103, low: 103, close: 103 },
          '2018-01-19': { open: 103, high: 103, low: 103, close: 103 },
          '2018-01-23': { open: 88, low: 85, close: 89, high: 90 },
        }),
        'T:BBB': flatBars(START, END, 50, { '2018-01-18': { low: 48 } }),
      },
    });

  it('produces the same hash for the same inputs', () => {
    const a = Simulation.create(md(), cfg({ realism: 'standard', commission: 'flat' }));
    const b = Simulation.create(md(), cfg({ realism: 'standard', commission: 'flat' }));
    script(a);
    script(b);
    expect(a.hash()).toBe(b.hash());
    expect(a.state.fills.length).toBeGreaterThan(2);
  });

  it('replays the command log to the same state', () => {
    const a = Simulation.create(md(), cfg({ realism: 'standard', commission: 'flat' }));
    script(a);
    const replayed = Simulation.replay(md(), a.state.config, a.state.commands);
    expect(replayed.hash()).toBe(a.hash());
  });

  it('round-trips a snapshot and continues identically', () => {
    const a = Simulation.create(md(), cfg({ realism: 'standard', commission: 'flat' }));
    const b = Simulation.create(md(), cfg({ realism: 'standard', commission: 'flat' }));
    script(a);
    script(b);
    const restored = Simulation.restore(md(), a.serialize());
    expect(restored.hash()).toBe(a.hash());
    restored.advanceWeek();
    b.advanceWeek();
    expect(restored.hash()).toBe(b.hash());
  });

  it('refuses to restore against a different dataset version', () => {
    const a = Simulation.create(md(), cfg());
    const other = new InMemoryMarketData({ ...({} as never), info: { ...md().info(), version: '2' }, instruments: [], bars: {} });
    expect(() => Simulation.restore(other, a.serialize())).toThrow(/dataset/);
  });

  it('keeps journal entries immutable and evaluates predictions', () => {
    const a = Simulation.create(md(), cfg());
    script(a);
    const p = a.state.predictions[0];
    expect(p.outcome).toBeDefined();
    // Reference 100 on 5 Jan; resolved after 2 weeks at the 19 Jan close (103): +3 % > band ±1.41 %.
    expect(p.outcome!.realizedMovePct).toBe(3);
    expect(p.outcome!.directionCorrect).toBe(true);
    expect(p.outcome!.targetReached).toBe(true);
    expect(p.outcome!.targetReachedDate).toBe('2018-01-17');
    expect(p.outcome!.brier).toBe(0.16);
    expect(a.state.journal[0].hash).toMatch(/^[0-9a-f]{64}$/);
    expect(() => a.addJournal({ title: 'Edit', revises: 'N99' })).toThrow();
    const rev = a.addJournal({ title: 'Revised thesis', revises: a.state.journal[0].id });
    expect(rev.date).toBe(a.state.decisionDate);
    expect(a.state.journal[0].title).toBe('Thesis');
  });
});

describe('stale and missing data', () => {
  it('does not fill on a session without a bar and marks positions at the last close', () => {
    const bars: Bar[] = flatBars(START, END, 100).filter((b) => b.date !== '2018-01-08');
    const md = makeMarket({ bars: { 'T:AAA': bars, 'T:BBB': flatBars(START, END, 50) } });
    const sim = Simulation.create(md, cfg());
    const o = sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '1', tif: 'day' }).order;
    sim.advanceWeek();
    expect(o.status).toBe('expired');
    expect(o.history.some((h) => h.event === 'no_data')).toBe(true);
    expect(positionQty(sim.state.positions['T:AAA']).toString()).toBe('0');
  });
});
