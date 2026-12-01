import { describe, expect, it } from 'vitest';
import { D, Simulation, SimulationError, type OrderSpec } from '../src/index.js';
import { cfg, makeMarket } from './fixtures.js';

const refusal = (fn: () => unknown) => {
  try {
    fn();
    return 'accepted';
  } catch (e) {
    return e instanceof SimulationError ? e.code : 'other error';
  }
};

describe('largest acceptable order (Max button)', () => {
  const md = makeMarket();
  const base: Omit<OrderSpec, 'quantity'> = { instrumentId: 'T:AAA', action: 'buy', type: 'market', tif: 'day' };

  it.each([
    ['no costs, whole shares', cfg()],
    ['$9.99 commission and standard costs', cfg({ commission: 'classic', realism: 'standard' })],
    ['a limit order', cfg({ commission: 'classic' })],
  ])('with %s, Max is accepted and one more share is refused', (_label, config) => {
    const sim = Simulation.create(md, config);
    const spec = _label === 'a limit order' ? { ...base, type: 'limit' as const, limitPrice: '95' } : base;
    const { quantity, limitedBy } = sim.maxOrderQuantity(spec);
    const q = D(quantity);
    expect(q.gt(0)).toBe(true);
    expect(limitedBy).toBe('buying_power');
    expect(refusal(() => sim.previewOrder({ ...spec, quantity: q.toString() }))).toBe('accepted');
    expect(refusal(() => sim.previewOrder({ ...spec, quantity: q.plus(1).toString() }))).toBe('insufficient_buying_power');
  });

  it('works on the fractional-share grid when fractional shares are allowed', () => {
    const sim = Simulation.create(md, cfg({ allowFractional: true }));
    const q = D(sim.maxOrderQuantity(base).quantity);
    // $10,000 at $100 with the 2 % entry buffer: about 98.04 shares.
    expect(q.toNumber()).toBeGreaterThan(98);
    expect(q.toNumber()).toBeLessThan(98.1);
    expect(refusal(() => sim.previewOrder({ ...base, quantity: q.toString() }))).toBe('accepted');
    expect(refusal(() => sim.previewOrder({ ...base, quantity: q.plus('0.000001').toString() }))).toBe('insufficient_buying_power');
  });

  it('accounts for buying power already reserved by working orders, and limits sales to the position held', () => {
    const sim = Simulation.create(md, cfg());
    const before = D(sim.maxOrderQuantity(base).quantity);
    sim.placeOrder({ ...base, quantity: '40' });
    const after = D(sim.maxOrderQuantity(base).quantity);
    expect(after.lt(before)).toBe(true);
    expect(refusal(() => sim.previewOrder({ ...base, quantity: after.plus(1).toString() }))).toBe('insufficient_buying_power');
    sim.advanceWeek();
    expect(sim.maxOrderQuantity({ ...base, action: 'sell' })).toEqual({ quantity: '40', limitedBy: 'position' });
  });

  it('reports the position weight before and after the order', () => {
    const sim = Simulation.create(md, cfg());
    const p = sim.previewOrder({ ...base, quantity: '25' });
    expect(p.positionWeightBefore).toBe('0.0000');
    expect(p.positionWeightAfter).toBe('0.2500'); // 25 × $100 of $10,000
  });
});
