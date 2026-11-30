import { describe, expect, it } from 'vitest';
import { ACCT, Simulation, balance, positionQty, type CorporateAction } from '../src/index.js';
import { cfg, flatBars, inst, makeMarket, START, END, reconciliationGap } from './fixtures.js';

const margin = (extra = {}) => cfg({ accountType: 'margin', allowShort: true, maxLeverage: 2, instrumentKinds: ['stock', 'etf', 'option', 'future'], ...extra });
const C95 = 'OPT|T:AAA|2018-03-16|C|95';
const C105 = 'OPT|T:AAA|2018-03-16|C|105';

describe('option spreads and uncovered writing', () => {
  it('treats a short call covered by a lower-strike long call as a defined-risk spread', () => {
    const sim = Simulation.create(makeMarket(), margin({ optionsLevel: 3 }));
    // Legging in: the short leg is only covered once the long leg is held.
    expect(() => sim.placeOrder({ instrumentId: C105, action: 'short', type: 'market', quantity: '1', tif: 'day' })).toThrow(/level 4/);
    sim.placeOrder({ instrumentId: C95, action: 'buy', type: 'market', quantity: '1', tif: 'day' });
    sim.advanceWeek();
    sim.placeOrder({ instrumentId: C105, action: 'short', type: 'market', quantity: '1', tif: 'day' });
    sim.advanceWeek();
    const req = sim.optionRequirements(sim.state.decisionDate);
    expect(req.classification[C105]).toBe('spread');
    const shortItem = req.items.find((i) => i.instrumentId === C105)!;
    expect(shortItem.maintenance.toString()).toBe('0'); // long strike 95 < short strike 105: no extra risk
    expect(reconciliationGap(sim)).toBe('0');
  });

  it('computes the uncovered call requirement at level 4', () => {
    const sim = Simulation.create(makeMarket(), margin({ optionsLevel: 4 }));
    sim.placeOrder({ instrumentId: C105, action: 'short', type: 'market', quantity: '1', tif: 'day' });
    sim.advanceWeek();
    const req = sim.optionRequirements(sim.state.decisionDate);
    expect(req.classification[C105]).toBe('uncovered');
    const item = req.items.find((i) => i.instrumentId === C105)!;
    // (premium + max(20 % × 100 − 5 OTM, 10 % × 100)) × 100
    const premium = Number(item.price);
    expect(Number(item.maintenance)).toBeCloseTo((premium + 15) * 100, 6);
    expect(reconciliationGap(sim)).toBe('0');
  });

  it('assigns a deep in-the-money short call before an announced ex-dividend date', () => {
    const div: CorporateAction = { id: 'd', instrumentId: 'T:AAA', type: 'cash_dividend', exDate: '2018-01-24', payDate: '2018-02-07', amount: 2, announceDate: '2018-01-10' };
    const sim = Simulation.create(makeMarket({ actions: [div] }), margin({ optionsLevel: 1, startingCapital: '20000' }));
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '100', tif: 'day' });
    sim.advanceWeek();
    const deep = 'OPT|T:AAA|2018-03-16|C|90';
    sim.placeOrder({ instrumentId: deep, action: 'short', type: 'market', quantity: '1', tif: 'day' });
    sim.advanceWeek();
    sim.advanceWeek(); // 22–26 Jan: assignment at the close of 23 Jan
    const ev = sim.state.events.find((e) => e.type === 'option_assigned');
    expect(ev?.date).toBe('2018-01-23');
    expect(sim.state.positions[deep]).toBeUndefined();
    expect(sim.state.positions['T:AAA']).toBeUndefined();
    // No dividend received: the shares were delivered before the ex-date.
    expect(balance(sim.state.ledger, ACCT.dividends).toString()).toBe('0');
    expect(reconciliationGap(sim)).toBe('0');
  });
});

describe('futures margin', () => {
  it('liquidates a futures position after a large adverse move', () => {
    const md = makeMarket({
      instruments: [inst('T:AAA'), inst('SYN:IDX', 'index'), inst('SYN:MKT', 'etf')],
      bars: {
        'T:AAA': flatBars(START, END, 100),
        'SYN:IDX': flatBars(START, END, 2000).map((b) => (b.date >= '2018-01-16' ? { ...b, open: 1820, high: 1820, low: 1820, close: 1820 } : b)),
        'SYN:MKT': flatBars(START, END, 200),
      },
    });
    const sim = Simulation.create(md, margin({ allowFutures: true }));
    sim.placeOrder({ instrumentId: 'FUT|SYNX|2018-03-16', action: 'buy', type: 'market', quantity: '1', tif: 'day' });
    sim.advanceWeek();
    sim.advanceWeek();
    expect(sim.state.events.some((e) => e.type === 'margin_call' && e.date === '2018-01-16')).toBe(true);
    const liq = sim.state.fills.find((f) => f.source === 'liquidation');
    expect(liq?.date).toBe('2018-01-17');
    expect(positionQty(sim.state.positions['FUT|SYNX|2018-03-16'])).toEqual(expect.objectContaining({}));
    expect(sim.state.positions['FUT|SYNX|2018-03-16']).toBeUndefined();
    // Loss ≈ (1820 − 2007.25) × 50 = −9,362.50 before costs: equity barely positive.
    expect(Number(sim.account().equity)).toBeLessThan(1000);
    expect(reconciliationGap(sim)).toBe('0');
  });
});

describe('advanced orders through the engine', () => {
  it('fills a trailing stop at its ratcheted level', () => {
    const path: Record<string, Partial<{ open: number; high: number; low: number; close: number }>> = {
      '2018-01-16': { open: 100, high: 110, low: 100, close: 110 },
      '2018-01-17': { open: 110, high: 120, low: 110, close: 120 },
      '2018-01-18': { open: 119, high: 119, low: 100, close: 101 },
    };
    const md = makeMarket({ bars: { 'T:AAA': flatBars(START, END, 100).map((b) => (path[b.date] ? { ...b, ...path[b.date] } : b.date > '2018-01-18' ? { ...b, open: 101, high: 101, low: 101, close: 101 } : b)), 'T:BBB': flatBars(START, END, 50) } });
    const sim = Simulation.create(md, cfg());
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '10', tif: 'day' });
    sim.advanceWeek();
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'sell', type: 'trailing_stop', trail: { kind: 'percent', value: '5' }, quantity: '10', tif: 'gtc' });
    sim.advanceWeek();
    const exit = sim.state.fills.find((f) => f.action === 'sell')!;
    // High of 120 on 17 Jan lifts the stop to 114; 18 Jan opens 119 and trades down through 114.
    expect(exit.date).toBe('2018-01-18');
    expect(exit.price.toString()).toBe('114');
  });

  it('rests a stop-limit that gaps through its limit and fills when the price recovers', () => {
    const path: Record<string, Partial<{ open: number; high: number; low: number; close: number }>> = {
      '2018-01-16': { open: 88, high: 89, low: 87, close: 88 },
      '2018-01-17': { open: 88, high: 92, low: 88, close: 91 },
    };
    const md = makeMarket({ bars: { 'T:AAA': flatBars(START, END, 100).map((b) => (path[b.date] ? { ...b, ...path[b.date] } : b.date > '2018-01-17' ? { ...b, open: 91, high: 91, low: 91, close: 91 } : b)), 'T:BBB': flatBars(START, END, 50) } });
    const sim = Simulation.create(md, cfg());
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '10', tif: 'day' });
    sim.advanceWeek();
    const o = sim.placeOrder({ instrumentId: 'T:AAA', action: 'sell', type: 'stop_limit', stopPrice: '95', limitPrice: '90', quantity: '10', tif: 'gtc' }).order;
    sim.advanceWeek();
    // Triggered by the gap on 16 Jan (no fill: high 89 < 90), filled at the 90 limit on 17 Jan.
    expect(o.triggered).toBe(true);
    const exit = sim.state.fills.find((f) => f.action === 'sell')!;
    expect(exit.date).toBe('2018-01-17');
    expect(exit.price.toString()).toBe('90');
  });
});
