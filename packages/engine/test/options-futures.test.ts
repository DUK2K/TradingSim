import { describe, expect, it } from 'vitest';
import {
  ACCT,
  BenchmarkRunner,
  Simulation,
  americanGreeks,
  analyzePayoff,
  balance,
  bsm,
  carryPrice,
  crrAmerican,
  drawdowns,
  positionQty,
  returnSeries,
  riskMetrics,
  tradeStats,
  type DailySnapshot,
} from '../src/index.js';
import { cfg, flatBars, inst, makeMarket, START, END, reconciliationGap } from './fixtures.js';

describe('option pricing models', () => {
  const base = { S: 100, K: 100, T: 0.5, r: 0.03, q: 0.01, sigma: 0.25 };
  it('satisfies put–call parity for Black–Scholes–Merton', () => {
    const c = bsm({ ...base, right: 'C' }).price;
    const p = bsm({ ...base, right: 'P' }).price;
    expect(c - p).toBeCloseTo(100 * Math.exp(-0.01 * 0.5) - 100 * Math.exp(-0.03 * 0.5), 6);
  });

  it('matches a known Black–Scholes value', () => {
    // S=100, K=100, T=1, r=5 %, q=0, σ=20 %: call ≈ 10.4506
    expect(bsm({ S: 100, K: 100, T: 1, r: 0.05, q: 0, sigma: 0.2, right: 'C' }).price).toBeCloseTo(10.4506, 3);
  });

  it('prices an American call without dividends like a European call', () => {
    const e = bsm({ ...base, q: 0, right: 'C' }).price;
    expect(crrAmerican({ ...base, q: 0, right: 'C' }, 400)).toBeCloseTo(e, 1);
  });

  it('gives an American put an early-exercise premium', () => {
    const e = bsm({ ...base, q: 0, r: 0.08, right: 'P' }).price;
    const a = crrAmerican({ ...base, q: 0, r: 0.08, right: 'P' }, 300);
    expect(a).toBeGreaterThan(e);
  });

  it('produces sensible Greeks', () => {
    const g = americanGreeks({ ...base, right: 'C' }, 150);
    expect(g.delta).toBeGreaterThan(0.45);
    expect(g.delta).toBeLessThan(0.65);
    expect(g.gamma).toBeGreaterThan(0);
    expect(g.theta).toBeLessThan(0);
    expect(g.vega).toBeGreaterThan(0);
  });

  it('analyses a bull call spread payoff', () => {
    const a = analyzePayoff(
      [
        { kind: 'option', right: 'C', strike: 100, quantity: 1, entryPrice: 5, multiplier: 100 },
        { kind: 'option', right: 'C', strike: 110, quantity: -1, entryPrice: 2, multiplier: 100 },
      ],
      100,
    );
    expect(a.maxLoss).toBe(-300);
    expect(a.maxProfit).toBe(700);
    expect(a.breakevens[0]).toBeCloseTo(103, 1);
  });

  it('flags unlimited loss for an uncovered call', () => {
    const a = analyzePayoff([{ kind: 'option', right: 'C', strike: 100, quantity: -1, entryPrice: 3, multiplier: 100 }], 100);
    expect(a.maxLoss).toBe('unlimited');
    expect(a.maxProfit).toBe(300);
  });
});

const optCfg = (extra = {}) => cfg({ optionsLevel: 2, instrumentKinds: ['stock', 'etf', 'option'], ...extra });
const CALL95 = 'OPT|T:AAA|2018-02-16|C|95';

describe('synthetic options in the simulation', () => {
  it('rejects non-standard expirations and enforces option levels', () => {
    const sim = Simulation.create(makeMarket(), optCfg({ optionsLevel: 1 }));
    expect(() => sim.placeOrder({ instrumentId: 'OPT|T:AAA|2018-02-15|C|95', action: 'buy', type: 'market', quantity: '1', tif: 'day' })).toThrow(/not available/);
    expect(() => sim.placeOrder({ instrumentId: CALL95, action: 'buy', type: 'market', quantity: '1', tif: 'day' })).toThrow(/level 2/);
    // A rejected order leaves no synthetic instrument behind.
    expect(Object.keys(sim.state.derived)).toEqual([]);
    sim.previewOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '1', tif: 'day' });
    expect(Object.keys(sim.state.derived)).toEqual([]);
  });

  it('exercises an in-the-money call at expiry in a margin account', () => {
    const sim = Simulation.create(makeMarket(), optCfg({ accountType: 'margin', maxLeverage: 2 }));
    sim.placeOrder({ instrumentId: CALL95, action: 'buy', type: 'market', quantity: '1', tif: 'day' });
    sim.advanceWeek();
    const premium = sim.state.fills[0].notional;
    expect(Number(premium)).toBeGreaterThan(500);
    expect(Number(premium)).toBeLessThan(900);
    for (let i = 0; i < 5; i++) sim.advanceWeek(); // through 16 Feb
    expect(sim.state.positions[CALL95]).toBeUndefined();
    expect(positionQty(sim.state.positions['T:AAA']).toString()).toBe('100');
    // Net cash: − premium + intrinsic 500 − 100 × 100 = − premium − 9500
    const commission = sim.state.fills[0].commission;
    const posted = balance(sim.state.ledger, ACCT.marginInterest);
    expect(balance(sim.state.ledger, ACCT.cash).toFixed(2)).toBe(premium.negated().minus(commission).minus(posted).plus(500).toFixed(2));
    expect(sim.state.events.some((e) => e.type === 'option_exercised')).toBe(true);
    expect(reconciliationGap(sim)).toBe('0');
  });

  it('closes an ITM long call at intrinsic value when a cash account cannot pay the strike', () => {
    const sim = Simulation.create(makeMarket(), optCfg());
    sim.placeOrder({ instrumentId: CALL95, action: 'buy', type: 'market', quantity: '1', tif: 'day' });
    for (let i = 0; i < 6; i++) sim.advanceWeek();
    expect(sim.state.positions['T:AAA']).toBeUndefined();
    const premium = Number(sim.state.fills[0].notional) + Number(sim.state.fills[0].commission);
    expect(Number(balance(sim.state.ledger, ACCT.cash))).toBeCloseTo(10000 - premium + 500, 2);
    expect(reconciliationGap(sim)).toBe('0');
  });

  it('lets a cash-secured put expire worthless and keeps the premium', () => {
    const sim = Simulation.create(makeMarket(), optCfg({ optionsLevel: 1 }));
    const put = 'OPT|T:AAA|2018-02-16|P|90';
    const before = sim.account().buyingPower;
    sim.placeOrder({ instrumentId: put, action: 'short', type: 'market', quantity: '1', tif: 'day' });
    expect(before.minus(sim.account().buyingPower).toString()).toBe('9000');
    sim.advanceWeek();
    const premium = Number(sim.state.fills[0].notional) - Number(sim.state.fills[0].commission);
    expect(premium).toBeGreaterThan(0);
    for (let i = 0; i < 5; i++) sim.advanceWeek();
    expect(sim.state.positions[put]).toBeUndefined();
    expect(Number(balance(sim.state.ledger, ACCT.cash))).toBeCloseTo(10000 + premium, 2);
    expect(sim.state.events.some((e) => e.type === 'option_expired')).toBe(true);
  });

  it('allows covered calls and blocks selling the covering shares', () => {
    const sim = Simulation.create(makeMarket(), optCfg({ optionsLevel: 1, startingCapital: '20000' }));
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '100', tif: 'day' });
    sim.advanceWeek();
    expect(() => sim.placeOrder({ instrumentId: 'OPT|T:AAA|2018-02-16|C|105', action: 'short', type: 'market', quantity: '2', tif: 'day' })).toThrow(/uncovered|naked/);
    sim.placeOrder({ instrumentId: 'OPT|T:AAA|2018-02-16|C|105', action: 'short', type: 'market', quantity: '1', tif: 'day' });
    sim.advanceWeek();
    expect(() => sim.placeOrder({ instrumentId: 'T:AAA', action: 'sell', type: 'market', quantity: '50', tif: 'day' })).toThrow(/cover written calls/);
  });
});

describe('synthetic futures', () => {
  const futMarket = () =>
    makeMarket({
      instruments: [inst('T:AAA'), inst('SYN:IDX', 'index'), inst('SYN:MKT', 'etf')],
      bars: {
        'T:AAA': flatBars(START, END, 100),
        'SYN:IDX': flatBars(START, END, 2000, { '2018-03-16': { open: 2000, high: 2100, low: 2000, close: 2100 } }),
        'SYN:MKT': flatBars(START, END, 200),
      },
    });
  const fCfg = () => cfg({ accountType: 'margin', maxLeverage: 2, allowFutures: true, instrumentKinds: ['stock', 'etf', 'future'], durationWeeks: 14 });
  const FUT = 'FUT|SYNX|2018-03-16';

  it('settles variation margin daily and cash-settles at expiry', () => {
    const sim = Simulation.create(futMarket(), fCfg());
    expect(() => Simulation.create(futMarket(), cfg()).placeOrder({ instrumentId: FUT, action: 'buy', type: 'market', quantity: '1', tif: 'day' })).toThrow();
    sim.placeOrder({ instrumentId: FUT, action: 'buy', type: 'market', quantity: '1', tif: 'day' });
    sim.advanceWeek();
    const entry = Number(sim.state.fills[0].price);
    expect(entry).toBe(carryPrice(2000, Math.log(1.02), 0, '2018-03-16', '2018-01-08', 0.25));
    expect(entry).toBe(2007.25);
    // Cash moves only by daily settlements: Σ variation = (last settle − entry) × 50.
    const lastSettle = carryPrice(2000, Math.log(1.02), 0, '2018-03-16', '2018-01-12', 0.25);
    expect(Number(balance(sim.state.ledger, ACCT.cash))).toBeCloseTo(10000 + (lastSettle - entry) * 50 - 2.25, 2);
    while (sim.state.decisionDate < '2018-03-16') sim.advanceWeek();
    expect(sim.state.positions[FUT]).toBeUndefined();
    expect(Number(balance(sim.state.ledger, ACCT.futuresPnl))).toBeCloseTo(-(2100 - 2007.25) * 50, 2);
    expect(reconciliationGap(sim)).toBe('0');
  });
});

describe('analytics', () => {
  const snap = (date: string, equity: number): DailySnapshot => ({
    date,
    equity: String(equity),
    cash: String(equity),
    longValue: '0',
    shortValue: '0',
    optionValue: '0',
    receivables: '0',
    accruals: '0',
    maintenanceRequirement: '0',
    buyingPower: '0',
    grossExposure: '0',
    netExposure: '0',
    riskFreeRate: 0,
    marks: [],
  });
  const daily = [snap('2018-01-05', 100), snap('2018-01-08', 110), snap('2018-01-09', 99), snap('2018-01-10', 120)];

  it('computes returns and drawdowns', () => {
    const r = returnSeries(daily).map((x) => x.ret);
    expect(r[0]).toBeCloseTo(0.1, 12);
    expect(r[1]).toBeCloseTo(-0.1, 12);
    expect(r[2]).toBeCloseTo(120 / 99 - 1, 12);
    const dd = drawdowns(daily);
    expect(dd.maxDrawdown).toBeCloseTo(-0.1, 12);
    expect(dd.peakDate).toBe('2018-01-08');
    expect(dd.troughDate).toBe('2018-01-09');
    expect(dd.recoveryDate).toBe('2018-01-10');
  });

  it('withholds annualised and risk-adjusted figures for short samples', () => {
    const m = riskMetrics(daily);
    expect(m.totalReturn).toBeCloseTo(0.2, 12);
    expect(m.annualizedReturn).toBeNull();
    expect(m.sharpe).toBeNull();
    expect(m.warnings.join(' ')).toMatch(/not annualised/);
  });

  it('computes Sharpe on a known series', () => {
    const days: DailySnapshot[] = [snap('2018-01-01', 100)];
    let e = 100;
    for (let i = 0; i < 40; i++) {
      e *= i % 2 === 0 ? 1.01 : 0.995;
      days.push(snap(`2018-02-${String((i % 28) + 1).padStart(2, '0')}`, e));
    }
    const m = riskMetrics(days);
    const rets = returnSeries(days).map((x) => x.ret);
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1));
    expect(m.sharpe!).toBeCloseTo((mean / sd) * Math.sqrt(252), 10);
  });

  it('withholds Sharpe and Sortino for a near-riskless series', () => {
    // A cash-like series: steady growth with negligible noise (annualised volatility far below 0.5 %).
    const days: DailySnapshot[] = [snap('2018-01-01', 100)];
    let e = 100;
    for (let i = 0; i < 60; i++) {
      e *= 1 + 0.0001 + (i % 2 === 0 ? 1e-6 : -1e-6);
      days.push(snap(`2018-03-${String((i % 28) + 1).padStart(2, '0')}`, e));
    }
    const m = riskMetrics(days);
    expect(m.volatility!).toBeLessThan(0.005);
    expect(m.sharpe).toBeNull();
    expect(m.sortino).toBeNull();
    expect(m.warnings.join(' ')).toMatch(/not meaningful/);
  });

  it('counts closed trades for win rate and profit factor', () => {
    const f = (pnl: number) => ({ action: 'sell', realizedPnl: { toString: () => String(pnl) } as never, commission: '0' as never, fees: '0' as never, source: 'player' }) as never;
    const t = tradeStats([f(100), f(-50), f(30)]);
    expect(t.closedTrades).toBe(3);
    expect(t.winRate).toBeCloseTo(2 / 3, 12);
    expect(t.profitFactor).toBeCloseTo(130 / 50, 12);
    expect(t.smallSample).toBe(true);
  });
});

describe('benchmarks', () => {
  it('runs buy-and-hold with dividends reinvested through the engine', () => {
    const md = makeMarket({ actions: [{ id: 'd', instrumentId: 'T:BBB', type: 'cash_dividend', exDate: '2018-01-17', payDate: '2018-02-01', amount: 0.5 }] });
    const config = cfg({ benchmarks: [{ id: 'bh', kind: 'buy_and_hold', label: 'BBB', instrumentId: 'T:BBB' }, { id: 'cash', kind: 'cash', label: 'Cash' }, { id: 'tb', kind: 'tbills', label: 'T-bills' }] });
    const runner = BenchmarkRunner.create(md, config);
    for (let i = 0; i < 5; i++) runner.advance();
    const [bh, cash, tb] = runner.results();
    expect(bh.daily.at(-1)!.equity).toBe('10099.5');
    expect(cash.daily.at(-1)!.equity).toBe('10000');
    // 2 % on $10,000 from 5 Jan to 9 Feb (35 days, act/365) ≈ 19.18
    expect(Number(tb.daily.at(-1)!.equity)).toBeCloseTo(10000 * (1 + (0.02 * 35) / 365), 1);
  });

  it('rebalances a 60/40 portfolio at the start of each quarter', () => {
    const bars = flatBars(START, END, 100).map((b) => (b.date >= '2018-02-01' ? { ...b, open: 150, high: 150, low: 150, close: 150 } : b));
    const md = makeMarket({ bars: { 'T:AAA': bars, 'T:BBB': flatBars(START, END, 50) } });
    const config = cfg({ durationWeeks: 16, benchmarks: [{ id: '6040', kind: 'sixty_forty', label: '60/40', equityId: 'T:AAA', bondId: 'T:BBB' }] });
    const runner = BenchmarkRunner.create(md, config);
    const sim = runner.simulation('6040')!;
    while (sim.state.decisionDate < '2018-03-29') runner.advance();
    const w = () => {
      const a = sim.account();
      const aaa = a.valuation.marks.find((m) => m.instrumentId === 'T:AAA')!.marketValue;
      return Number(aaa.div(a.equity));
    };
    expect(w()).toBeGreaterThan(0.65);
    runner.advance(); // first week of Q2: rebalance at the 2 April open
    expect(w()).toBeCloseTo(0.6, 2);
    expect(reconciliationGap(sim)).toBe('0');
  });
});
