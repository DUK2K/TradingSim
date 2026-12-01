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

  it('a sale of the whole position leaves 0 % whatever the execution price; half leaves half', () => {
    const sim = Simulation.create(md, cfg());
    sim.placeOrder({ ...base, quantity: '40' });
    sim.advanceWeek();
    // Both figures are valued at the same latest close, so they do not depend on the limit or the fill price.
    const all = sim.previewOrder({ ...base, action: 'sell', type: 'limit', limitPrice: '110', quantity: '40' });
    expect(Number(all.positionWeightBefore)).toBeGreaterThan(0);
    expect(all.positionWeightAfter).toBe('0.0000');
    const half = sim.previewOrder({ ...base, action: 'sell', quantity: '20' });
    expect(Math.abs(Number(half.positionWeightAfter) * 2 - Number(half.positionWeightBefore))).toBeLessThanOrEqual(0.0001);
  });

  it('Max for a sale leaves out shares that cover a written call', () => {
    const sim = Simulation.create(makeMarket(), cfg({ accountType: 'margin', allowShort: true, maxLeverage: 2, optionsLevel: 2, instrumentKinds: ['stock', 'etf', 'option'] }));
    sim.placeOrder({ ...base, quantity: '150' });
    sim.advanceWeek();
    sim.placeOrder({ instrumentId: 'OPT|T:AAA|2018-03-16|C|105', action: 'short', type: 'market', quantity: '1', tif: 'day' });
    sim.advanceWeek();
    // One written call covers 100 shares, so 50 of the 150 can be sold.
    const max = sim.maxOrderQuantity({ ...base, action: 'sell' });
    expect(max).toEqual({ quantity: '50', limitedBy: 'rules' });
    expect(refusal(() => sim.previewOrder({ ...base, action: 'sell', quantity: '50' }))).toBe('accepted');
    expect(refusal(() => sim.previewOrder({ ...base, action: 'sell', quantity: '51' }))).not.toBe('accepted');
  });

  it('previews an option exercise: shares delivered, the strike amount, and shares a put would sell short', () => {
    const sim = Simulation.create(makeMarket(), cfg({ accountType: 'margin', allowShort: true, maxLeverage: 2, optionsLevel: 2, instrumentKinds: ['stock', 'etf', 'option'] }));
    sim.placeOrder({ instrumentId: 'OPT|T:AAA|2018-03-16|C|95', action: 'buy', type: 'market', quantity: '2', tif: 'day' });
    sim.placeOrder({ instrumentId: 'OPT|T:AAA|2018-03-16|P|105', action: 'buy', type: 'market', quantity: '1', tif: 'day' });
    sim.placeOrder({ ...base, quantity: '30' });
    sim.advanceWeek();
    // 2 calls × 100 shares at $95 = $19,000 to pay.
    expect(sim.exercisePreview('OPT|T:AAA|2018-03-16|C|95', '2')).toEqual({ shares: '200', strikeAmount: '19000.00', underlyingHeld: '30', sharesShort: '0' });
    // 1 put delivers 100 shares at $105; 30 are held, so 70 would be sold short.
    expect(sim.exercisePreview('OPT|T:AAA|2018-03-16|P|105', '1')).toEqual({ shares: '100', strikeAmount: '10500.00', underlyingHeld: '30', sharesShort: '70' });
  });

  it('Max for closing orders is what validation accepts: nothing to cover, nothing to sell', () => {
    const sim = Simulation.create(md, cfg());
    expect(sim.maxOrderQuantity({ ...base, action: 'sell' })).toEqual({ quantity: '0', limitedBy: 'position' });
    expect(sim.maxOrderQuantity({ ...base, action: 'cover' })).toEqual({ quantity: '0', limitedBy: 'position' });
  });
});
