/**
 * Randomised play on the synthetic training market (which has splits, a
 * reverse split, dividends, a takeover and a bankruptcy). Random but seeded
 * order flow is pushed through the engine week by week; after every week the
 * books must reconcile to the cent, positions must match their FIFO lots, a
 * cash account must never borrow, and replaying the recorded commands must
 * reproduce the same state hash.
 */
import { describe, expect, it } from 'vitest';
import {
  ACCT,
  D,
  InMemoryMarketData,
  SimulationError,
  Simulation,
  balance,
  makeConfig,
  positionBasis,
  positionQty,
  type OrderSpec,
  type SimulationConfig,
} from '@tradingsim/engine';
import { generateSynthetic } from '../src/index.js';

const md = new InMemoryMarketData(generateSynthetic());

/** Small deterministic PRNG (mulberry32) so failures are reproducible from the seed. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function reconciliationGap(sim: Simulation): string {
  const L = sim.state.ledger;
  const v = sim.valuation(sim.state.decisionDate);
  const income = ['income:realized', 'income:dividends', 'income:interest', 'income:futures'].reduce((s, a) => s.minus(balance(L, a)), D(0));
  const expenses = ['expense:commissions', 'expense:fees', 'expense:borrow', 'expense:margin_interest', 'expense:short_dividends'].reduce((s, a) => s.plus(balance(L, a)), D(0));
  let unrealized = D(0);
  for (const m of v.marks) {
    const pos = sim.state.positions[m.instrumentId];
    if (!pos) continue;
    const basis = positionBasis(pos);
    unrealized = unrealized.plus(pos.side === 'long' ? m.marketValue.minus(basis) : m.marketValue.plus(basis));
  }
  const contributions = balance(L, ACCT.contributions).negated();
  return v.equity.minus(contributions).minus(income.minus(expenses).plus(unrealized).plus(v.accrued)).toString();
}

function config(extra: Partial<SimulationConfig>): SimulationConfig {
  return makeConfig({ id: 'random', datasetId: 'synthetic-training', datasetVersion: '1.0.0', startDate: '2007-06-04', durationWeeks: 40, startingCapital: '50000', ...extra });
}

function randomOrder(sim: Simulation, rnd: () => number, ids: string[], margin: boolean): OrderSpec {
  const id = ids[Math.floor(rnd() * ids.length)];
  const pos = sim.state.positions[id];
  const held = positionQty(pos);
  const actions: OrderSpec['action'][] = ['buy'];
  if (pos?.side === 'long' && held.gt(0)) actions.push('sell', 'sell');
  if (margin && (!pos || pos.side !== 'long')) actions.push('short');
  if (pos?.side === 'short' && held.gt(0)) actions.push('cover', 'cover');
  const action = actions[Math.floor(rnd() * actions.length)];
  const ref = sim.referencePrice(id) ?? D(10);
  const types: OrderSpec['type'][] = ['market', 'market', 'limit', 'limit', 'stop', 'stop_limit', 'trailing_stop'];
  const type = types[Math.floor(rnd() * types.length)];
  const buy = action === 'buy' || action === 'cover';
  const off = (pct: number) => ref.times(1 + pct).toDecimalPlaces(2).toString();
  const quantity = action === 'sell' || action === 'cover' ? String(Math.max(1, Math.ceil(held.toNumber() * (0.3 + rnd() * 0.9)))) : String(1 + Math.floor(rnd() * 60));
  const spec: OrderSpec = { instrumentId: id, action, type, quantity, tif: rnd() < 0.5 ? 'day' : 'gtc' };
  const swing = 0.01 + rnd() * 0.06;
  if (type === 'limit') spec.limitPrice = off(buy ? -swing : swing);
  if (type === 'stop') spec.stopPrice = off(buy ? swing : -swing);
  if (type === 'stop_limit') {
    spec.stopPrice = off(buy ? swing : -swing);
    spec.limitPrice = off(buy ? swing + 0.02 : -swing - 0.02);
  }
  if (type === 'trailing_stop') spec.trail = { kind: 'percent', value: String(2 + Math.floor(rnd() * 8)) };
  if (action === 'buy' && type === 'market' && rnd() < 0.3) {
    spec.takeProfit = off(0.08);
    spec.stopLoss = off(-0.08);
  }
  return spec;
}

function play(seed: number, extra: Partial<SimulationConfig>, opening: OrderSpec[] = []) {
  const rnd = prng(seed);
  const margin = extra.accountType === 'margin';
  const sim = Simulation.create(md, config(extra));
  for (const o of opening) sim.placeOrder(o);
  const refusals: string[] = [];
  let weeks = 0;
  while (sim.state.status === 'active') {
    const ids = sim
      .view()
      .instruments()
      .filter((i) => i.tradable && ['stock', 'etf', 'mutual_fund'].includes(i.kind) && sim.referencePrice(i.id))
      .map((i) => i.id);
    const n = Math.floor(rnd() * 4);
    for (let k = 0; k < n; k++) {
      try {
        sim.placeOrder(randomOrder(sim, rnd, ids, margin));
      } catch (e) {
        if (!(e instanceof SimulationError)) throw e;
        refusals.push(e.code);
      }
    }
    const open = sim.state.orders.filter((o) => o.status === 'working' || o.status === 'partially_filled');
    if (open.length && rnd() < 0.25) {
      const o = open[Math.floor(rnd() * open.length)];
      try {
        if (rnd() < 0.5) sim.cancelOrder(o.id);
        else sim.amendOrder(o.id, { quantity: String(Math.max(1, Math.floor(o.quantity.toNumber() / 2))) });
      } catch (e) {
        if (!(e instanceof SimulationError)) throw e;
        refusals.push(e.code);
      }
    }
    sim.advanceWeek();
    weeks++;
    const label = `seed ${seed}, week ${weeks}`;
    expect(reconciliationGap(sim), label).toBe('0');
    for (const [id, pos] of Object.entries(sim.state.positions)) {
      const lotSum = pos.lots.reduce((s, l) => s.plus(l.quantity), D(0));
      expect(lotSum.eq(positionQty(pos)), `${label}: lots of ${id}`).toBe(true);
      expect(positionQty(pos).gte(0), `${label}: quantity of ${id}`).toBe(true);
    }
    if (!margin) expect(balance(sim.state.ledger, ACCT.cash).gte(0), `${label}: cash account borrowed`).toBe(true);
  }
  // Deterministic replay of the recorded commands.
  const replay = Simulation.create(md, config(extra));
  for (const c of sim.state.commands) {
    try {
      replay.apply(c.type, c.payload);
    } catch (e) {
      if (!(e instanceof SimulationError)) throw e;
    }
  }
  expect(replay.hash()).toBe(sim.hash());
  return { sim, refusals, weeks };
}

describe('randomised play on the synthetic market', () => {
  it('cash account, standard costs: books reconcile every week and the game replays exactly', () => {
    for (const seed of [1, 2, 3]) {
      const { sim, weeks } = play(seed, { accountType: 'cash', realism: 'standard', commission: 'classic' });
      expect(weeks).toBe(40);
      expect(sim.state.fills.length).toBeGreaterThan(10);
    }
  });

  it('margin account with shorting, strict costs and fractional shares', () => {
    for (const seed of [11, 12]) {
      const { sim } = play(seed, { accountType: 'margin', allowShort: true, maxLeverage: 2, realism: 'strict', commission: 'per_share', allowFractional: true });
      expect(sim.state.fills.some((f) => f.action === 'short')).toBe(true);
    }
  });

  it('holding through a bankruptcy, a cash takeover and stock splits', () => {
    const hold = (id: string): OrderSpec => ({ instrumentId: id, action: 'buy', type: 'market', quantity: '100', tif: 'day' });
    const { sim } = play(21, { accountType: 'cash', realism: 'standard', commission: 'flat', startDate: '2008-06-02', durationWeeks: 130 }, [hold('SYN:KSTL'), hold('SYN:SFLA')]);
    const delisted = sim.state.events.filter((e) => e.type === 'delisting').map((e) => e.instrumentId);
    expect(delisted).toEqual(expect.arrayContaining(['SYN:KSTL', 'SYN:SFLA']));
    const early = play(22, { accountType: 'margin', allowShort: true, maxLeverage: 2, realism: 'standard', commission: 'classic', startDate: '2005-01-03', durationWeeks: 30 }, [hold('SYN:DLWV')]);
    expect(early.sim.state.events.some((e) => e.type === 'split' && e.instrumentId === 'SYN:DLWV')).toBe(true);
  });
});
