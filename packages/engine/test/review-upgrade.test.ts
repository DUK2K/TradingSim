import { describe, expect, it } from 'vitest';
import { D, upgradeReview, type WeeklyReview } from '../src/index.js';

describe('reviews saved by older versions', () => {
  it('gain the totals newer reviews carry, worked out from their parts', () => {
    const old = {
      costs: { commissions: 9.99, fees: 0.02, implicit: 1.57 },
      income: { dividends: 5, interest: 1.25, borrowFees: 0.5, marginInterest: 1, shortDividends: 0.25 },
      fills: [{ commission: D('9.99'), fees: D('0.02'), implicitCost: D('1.57') }],
    } as unknown as WeeklyReview;
    const r = upgradeReview(old);
    expect(r.costs.total).toBe(11.58); // 9.99 + 0.02 + 1.57
    expect(r.income.received).toBe(6.25); // 5 + 1.25
    expect(r.income.charges).toBe(1.75); // 0.50 + 1.00 + 0.25
    expect(r.fills[0].charges).toBe('10.01'); // 9.99 + 0.02
    expect(r.fills[0].totalCost).toBe('11.58');
  });

  it('leaves current reviews unchanged', () => {
    const cur = { costs: { commissions: 1, fees: 0, implicit: 0, total: 1 }, income: { dividends: 0, interest: 0, borrowFees: 0, marginInterest: 0, shortDividends: 0, received: 0, charges: 0 }, fills: [] } as unknown as WeeklyReview;
    expect(upgradeReview(cur)).toEqual(cur);
  });
});
