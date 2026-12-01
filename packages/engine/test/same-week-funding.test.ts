import { describe, expect, it } from 'vitest';
import { D, Simulation, SimulationError } from '../src/index.js';
import { cfg, makeMarket, reconciliationGap } from './fixtures.js';

// Flat fixture prices: T:AAA $100, T:BBB $50; simplified realism (no spread, no fees) and no commission.
const refusal = (fn: () => unknown) => {
  try {
    fn();
    return 'accepted';
  } catch (e) {
    return e instanceof SimulationError ? e.code : 'other error';
  }
};
const aaa = { instrumentId: 'T:AAA', type: 'market' as const, tif: 'day' as const };
const bbb = { instrumentId: 'T:BBB', action: 'buy' as const, type: 'market' as const, tif: 'day' as const };

describe('selling and buying in the same week', () => {
  const setup = (extra = {}) => {
    const sim = Simulation.create(makeMarket(), cfg(extra));
    sim.placeOrder({ ...aaa, action: 'buy', quantity: '90' }); // $9,000; $1,000 left
    sim.advanceWeek();
    return sim;
  };

  it('a waiting market sale pays for a purchase placed in the same week (cash account)', () => {
    const sim = setup();
    expect(sim.account().buyingPower.toFixed(2)).toBe('1000.00');
    sim.placeOrder({ ...aaa, action: 'sell', quantity: '90' });
    // Proceeds valued against the player: 90 × $100 = $9,000, less 2 % = $8,820.
    const acct = sim.account();
    expect(acct.pendingSaleCredit.toFixed(2)).toBe('8820.00');
    expect(acct.buyingPower.toFixed(2)).toBe('9820.00');
    // Purchases reserve price × 1.02: 192 × $51 = $9,792 fits in $9,820; 193 × $51 = $9,843 does not.
    expect(sim.maxOrderQuantity(bbb).quantity).toBe('192');
    expect(refusal(() => sim.previewOrder({ ...bbb, quantity: '193' }))).toBe('insufficient_buying_power');
    sim.placeOrder({ ...bbb, quantity: '192' });
    sim.advanceWeek();
    // The sale executes first at $100 ($10,000 cash), then 192 × $50 = $9,600 is bought: $400 left.
    const after = sim.account();
    expect(after.cash.toFixed(2)).toBe('400.00');
    expect(sim.state.positions['T:AAA']).toBeUndefined();
    expect(D(sim.state.positions['T:BBB'].lots.reduce((a, l) => a.plus(l.quantity), D(0))).toString()).toBe('192');
    expect(reconciliationGap(sim)).toBe('0');
  });

  it('limit sales are not counted, because they may not execute', () => {
    const sim = setup();
    sim.placeOrder({ ...aaa, action: 'sell', type: 'limit', limitPrice: '100', quantity: '90' });
    expect(sim.account().pendingSaleCredit.toFixed(2)).toBe('0.00');
    // $1,000 / $51 = 19.6: 19 shares.
    expect(sim.maxOrderQuantity(bbb).quantity).toBe('19');
  });

  it('in a margin account the sale frees requirement as well as cash', () => {
    const sim = setup({ accountType: 'margin', allowShort: true, maxLeverage: 2 });
    // Before: equity $10,000, $9,000 long at 50 % initial: min((10,000 − 4,500) / 0.5, 2 × 10,000 − 9,000) = $11,000.
    expect(sim.account().buyingPower.toFixed(2)).toBe('11000.00');
    sim.placeOrder({ ...aaa, action: 'sell', quantity: '90' });
    // After the sale valued at $8,820: equity $9,820, nothing held: min(9,820 / 0.5, 2 × 9,820) = $19,640, so $8,640 more.
    expect(sim.account().pendingSaleCredit.toFixed(2)).toBe('8640.00');
    expect(sim.account().buyingPower.toFixed(2)).toBe('19640.00');
  });

  it('cancelling the sale takes the credit away again', () => {
    const sim = setup();
    const { order } = sim.placeOrder({ ...aaa, action: 'sell', quantity: '90' });
    sim.cancelOrder(order.id);
    expect(sim.account().pendingSaleCredit.toFixed(2)).toBe('0.00');
    expect(sim.account().buyingPower.toFixed(2)).toBe('1000.00');
  });
});
