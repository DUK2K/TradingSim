import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/index.js';
import { cfg, END, flatBars, inst, makeMarket, START } from './fixtures.js';

// Flat fixture: T:AAA at $100, no costs. Margin: 50 % initial, 30 % maintenance, up to 2× leverage.
const margin = () => cfg({ accountType: 'margin', allowShort: true, maxLeverage: 2 });
const aaa = { instrumentId: 'T:AAA', type: 'market' as const, tif: 'day' as const };

describe('leverage shown before an order', () => {
  it('a $15,000 purchase with $10,000 of equity', () => {
    const sim = Simulation.create(makeMarket(), margin());
    const lv = sim.previewOrder({ ...aaa, action: 'buy', quantity: '150' }).leverage!;
    expect(lv.positionValue).toBe('15000.00');
    expect(lv.grossExposure).toBe('15000.00');
    expect(lv.borrowed).toBe('5000.00'); // controlled beyond own money
    expect(lv.leverageBefore).toBe('0.00');
    expect(lv.leverageAfter).toBe('1.50');
    expect(lv.maxLeverage).toBe('2.00');
    // Margin call when 10,000 + 150 (P − 100) = 0.30 × 150 P  →  P = 5,000 / 105 = 47.619…
    expect(lv.marginCallPrice).toBe('47.62');
    expect(lv.marginCallMove).toBe('-0.5238');
    expect(lv.scenarios).toEqual([
      { move: -0.2, accountChange: '-3000.00', accountChangePct: '-0.3000' },
      { move: -0.1, accountChange: '-1500.00', accountChangePct: '-0.1500' },
      { move: 0.1, accountChange: '1500.00', accountChangePct: '0.1500' },
      { move: 0.2, accountChange: '3000.00', accountChangePct: '0.3000' },
    ]);
  });

  it('a $5,000 short sale: a call comes if the price rises', () => {
    const sim = Simulation.create(makeMarket(), margin());
    const lv = sim.previewOrder({ ...aaa, action: 'short', quantity: '50' }).leverage!;
    expect(lv.side).toBe('short');
    expect(lv.borrowed).toBe('0.00'); // $5,000 of exposure is less than $10,000 of equity
    expect(lv.leverageAfter).toBe('0.50');
    // 10,000 − 50 (P − 100) = 0.30 × 50 P  →  P = 15,000 / 65 = 230.769…
    expect(lv.marginCallPrice).toBe('230.77');
    expect(lv.scenarios[0]).toEqual({ move: -0.2, accountChange: '1000.00', accountChangePct: '0.1000' });
  });

  it('uses the $5-a-share minimum for low-priced shorts', () => {
    const md = makeMarket({ instruments: [inst('T:LOW'), inst('T:AAA')], bars: { 'T:LOW': flatBars(START, END, 10), 'T:AAA': flatBars(START, END, 100) } });
    const sim = Simulation.create(md, margin());
    const lv = sim.previewOrder({ instrumentId: 'T:LOW', action: 'short', type: 'market', quantity: '1000', tif: 'day' }).leverage!;
    // Equity 10,000 − 1,000 (P − 10); requirement max(30 % × 1,000 P, $5 × 1,000) = $5,000 below $16.67:
    // 20,000 − 1,000 P = 5,000 → P = $15.00 (a flat 30 % would wrongly give $15.38).
    expect(lv.marginCallPrice).toBe('15.00');
  });

  it('a fully paid mutual fund cannot cause a margin call', () => {
    const md = makeMarket({ instruments: [inst('T:FUND', 'mutual_fund'), inst('T:AAA')], bars: { 'T:FUND': flatBars(START, END, 20), 'T:AAA': flatBars(START, END, 100) } });
    const sim = Simulation.create(md, margin());
    const lv = sim.previewOrder({ instrumentId: 'T:FUND', action: 'buy', type: 'market', quantity: '400', tif: 'day' }).leverage!;
    expect(lv.marginCallPrice).toBeNull();
  });

  it('is not shown for a cash-account purchase', () => {
    const sim = Simulation.create(makeMarket(), cfg());
    expect(sim.previewOrder({ ...aaa, action: 'buy', quantity: '10' }).leverage).toBeNull();
  });
});
