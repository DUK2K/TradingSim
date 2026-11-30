import { describe, expect, it } from 'vitest';
import { ACCT, Simulation, balance, buildReport, describeOrder, positionBasis, positionQty, trialBalance, type CorporateAction } from '../src/index.js';
import { cfg, flatBars, inst, makeMarket, reconciliationGap, START, END } from './fixtures.js';

describe('order timing and basic accounting', () => {
  it('executes a market order at the next session open, never at the decision-day close', () => {
    const md = makeMarket({ bars: { 'T:AAA': flatBars(START, END, 100, { '2018-01-05': { close: 99 }, '2018-01-08': { open: 101, high: 102, low: 100, close: 100 } }), 'T:BBB': flatBars(START, END, 50) } });
    const sim = Simulation.create(md, cfg());
    expect(sim.state.decisionDate).toBe('2018-01-05');
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '10', tif: 'day' });
    sim.advanceWeek();
    const f = sim.state.fills[0];
    expect(f.date).toBe('2018-01-08');
    expect(f.price.toString()).toBe('101');
    expect(balance(sim.state.ledger, ACCT.cash).toString()).toBe('8990');
    expect(sim.state.decisionDate).toBe('2018-01-12');
    expect(sim.account().equity.toString()).toBe('9990');
    expect(trialBalance(sim.state.ledger).toString()).toBe('0');
    expect(reconciliationGap(sim)).toBe('0');
  });

  it('computes FIFO realised P&L, commissions and fees with standard costs', () => {
    const md = makeMarket({ bars: { 'T:AAA': flatBars(START, END, 100, { '2018-01-16': { open: 110, high: 111, low: 109, close: 110 } }), 'T:BBB': flatBars(START, END, 50) } });
    const sim = Simulation.create(md, cfg({ realism: 'standard', commission: 'flat' }));
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '20', tif: 'day' });
    sim.advanceWeek();
    // h = 3 bp (ADV $100M), s = 2 bp + 10 bp × sqrt(20/1e6) = 0.000204472…
    const buy = sim.state.fills[0];
    expect(buy.price.toFixed(4)).toBe('100.0504');
    expect(buy.commission.toString()).toBe('4.95');
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'sell', type: 'market', quantity: '20', tif: 'day' });
    sim.advanceWeek();
    const sell = sim.state.fills[1];
    expect(sell.date).toBe('2018-01-16');
    // Sell at 110 × (1 − 0.0003 − 0.000204472) = 109.944508…
    expect(sell.price.toFixed(4)).toBe('109.9445');
    const expectedRealized = sell.notional.minus(buy.notional);
    expect(sell.realizedPnl!.toString()).toBe(expectedRealized.toString());
    expect(sell.fees.toString()).toBe('0.05'); // 2198.89 × 22.9e-6 = 0.0503 → 0.05
    expect(balance(sim.state.ledger, ACCT.commissions).toString()).toBe('9.9');
    expect(reconciliationGap(sim)).toBe('0');
    expect(sim.state.positions['T:AAA']).toBeUndefined();
  });

  it('rejects unaffordable orders at entry and reduces them at execution after a gap', () => {
    const md = makeMarket({ bars: { 'T:AAA': flatBars(START, END, 100, { '2018-01-08': { open: 110, high: 110, low: 110, close: 110 } }), 'T:BBB': flatBars(START, END, 50) } });
    const sim = Simulation.create(md, cfg());
    expect(() => sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '200', tif: 'day' })).toThrow(/buying power/);
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '98', tif: 'day' });
    sim.advanceWeek();
    expect(sim.state.fills[0].quantity.toString()).toBe('90');
    expect(balance(sim.state.ledger, ACCT.cash).toString()).toBe('100');
  });

  it('expires day orders and good-till-date orders', () => {
    const sim = Simulation.create(makeMarket(), cfg());
    const a = sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'limit', limitPrice: '90', quantity: '1', tif: 'day' }).order;
    const b = sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'limit', limitPrice: '90', quantity: '1', tif: 'gtd', gtdDate: '2018-01-10' }).order;
    const c = sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'limit', limitPrice: '90', quantity: '1', tif: 'gtc' }).order;
    sim.advanceWeek();
    expect(a.status).toBe('expired');
    expect(a.history.find((h) => h.event === 'expired')!.date).toBe('2018-01-08');
    expect(b.status).toBe('expired');
    expect(b.history.find((h) => h.event === 'expired')!.date).toBe('2018-01-10');
    expect(c.status).toBe('working');
    sim.cancelOrder(c.id);
    expect(c.status).toBe('cancelled');
  });

  it('fills mutual funds at the next closing NAV', () => {
    const md = makeMarket({
      instruments: [inst('T:AAA'), inst('T:FUND', 'mutual_fund')],
      bars: { 'T:AAA': flatBars(START, END, 100), 'T:FUND': flatBars(START, END, 10, { '2018-01-08': { open: 10, close: 10.5, high: 10.5, low: 10 } }) },
    });
    const sim = Simulation.create(md, cfg({ realism: 'standard', commission: 'flat' }));
    expect(() => sim.placeOrder({ instrumentId: 'T:FUND', action: 'buy', type: 'limit', limitPrice: '10', quantity: '1', tif: 'day' })).toThrow(/NAV/);
    sim.placeOrder({ instrumentId: 'T:FUND', action: 'buy', type: 'market', quantity: '100', tif: 'day' });
    sim.advanceWeek();
    const f = sim.state.fills[0];
    expect(f.price.toString()).toBe('10.5');
    expect(f.commission.toString()).toBe('0');
    expect(f.settlementDate).toBe('2018-01-09');
  });

});

describe('participation limit', () => {
  it('splits a large order across sessions', () => {
    const md = makeMarket({ bars: { 'T:AAA': flatBars(START, END, 10, { '2018-01-08': { volume: 1000 } }), 'T:BBB': flatBars(START, END, 50) } });
    const sim = Simulation.create(md, cfg({ realism: 'standard' }));
    const o = sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '150', tif: 'gtc' }).order;
    sim.advanceWeek();
    expect(sim.state.fills.map((f) => [f.date, f.quantity.toString()])).toEqual([
      ['2018-01-08', '100'],
      ['2018-01-09', '50'],
    ]);
    expect(o.status).toBe('filled');
    expect(sim.state.fills[0].rule).toMatch(/participation/);
  });
});

describe('dividends, splits and delistings', () => {
  const divAction: CorporateAction = { id: 'd1', instrumentId: 'T:BBB', type: 'cash_dividend', exDate: '2018-01-17', payDate: '2018-02-01', amount: 0.5 };

  it('accrues a dividend on the ex-date and pays it on the pay date', () => {
    const md = makeMarket({ actions: [divAction] });
    const sim = Simulation.create(md, cfg());
    sim.placeOrder({ instrumentId: 'T:BBB', action: 'buy', type: 'market', quantity: '100', tif: 'day' });
    sim.advanceWeek(); // 8–12 Jan
    sim.advanceWeek(); // 16–19 Jan: ex-date
    expect(balance(sim.state.ledger, ACCT.dividendsReceivable).toString()).toBe('50');
    expect(balance(sim.state.ledger, ACCT.cash).toString()).toBe('5000');
    expect(sim.account().equity.toString()).toBe('10050');
    sim.advanceWeek(); // 22–26 Jan
    sim.advanceWeek(); // 29 Jan – 2 Feb: pay date
    expect(balance(sim.state.ledger, ACCT.dividendsReceivable).toString()).toBe('0');
    expect(balance(sim.state.ledger, ACCT.cash).toString()).toBe('5050');
    expect(reconciliationGap(sim)).toBe('0');
  });

  it('applies a 2-for-1 split to lots and working orders', () => {
    const split: CorporateAction = { id: 's1', instrumentId: 'T:AAA', type: 'split', exDate: '2018-01-22', ratioFrom: 1, ratioTo: 2 };
    const bars = flatBars(START, END, 100).map((b) => (b.date >= '2018-01-22' ? { ...b, open: 50, high: 50, low: 50, close: 50 } : b));
    const md = makeMarket({ actions: [split], bars: { 'T:AAA': bars, 'T:BBB': flatBars(START, END, 50) } });
    const sim = Simulation.create(md, cfg());
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '10', tif: 'day' });
    sim.advanceWeek();
    const o = sim.placeOrder({ instrumentId: 'T:AAA', action: 'sell', type: 'limit', limitPrice: '120', quantity: '10', tif: 'gtc' }).order;
    sim.advanceWeek();
    sim.advanceWeek(); // split week
    const pos = sim.state.positions['T:AAA'];
    expect(positionQty(pos).toString()).toBe('20');
    expect(positionBasis(pos).toString()).toBe('1000');
    expect(o.quantity.toString()).toBe('20');
    expect(o.limitPrice!.toString()).toBe('60');
    expect(sim.account().equity.toString()).toBe('10000');
    expect(reconciliationGap(sim)).toBe('0');
  });

  it('pays cash in lieu of fractional shares from a 3-for-2 split', () => {
    const split: CorporateAction = { id: 's2', instrumentId: 'T:AAA', type: 'split', exDate: '2018-01-22', ratioFrom: 2, ratioTo: 3 };
    const bars = flatBars(START, END, 90).map((b) => (b.date >= '2018-01-22' ? { ...b, open: 60, high: 60, low: 60, close: 60 } : b));
    const md = makeMarket({ actions: [split], bars: { 'T:AAA': bars, 'T:BBB': flatBars(START, END, 50) } });
    const sim = Simulation.create(md, cfg());
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '15', tif: 'day' });
    sim.advanceWeek();
    sim.advanceWeek();
    sim.advanceWeek();
    // 15 × 1.5 = 22.5 → 22 shares + 0.5 × (90 / 1.5) = $30 cash in lieu.
    expect(positionQty(sim.state.positions['T:AAA']).toString()).toBe('22');
    expect(balance(sim.state.ledger, ACCT.cash).toString()).toBe(String(10000 - 1350 + 30));
    expect(reconciliationGap(sim)).toBe('0');
  });

  it('settles a cash acquisition on the delisting date', () => {
    const del: CorporateAction = { id: 'x1', instrumentId: 'T:BBB', type: 'delisting', exDate: '2018-02-05', reason: 'acquired', terms: { cashPerShare: 55 } };
    const md = makeMarket({ actions: [del], bars: { 'T:AAA': flatBars(START, END, 100), 'T:BBB': flatBars(START, '2018-02-02', 50) } });
    const sim = Simulation.create(md, cfg());
    sim.placeOrder({ instrumentId: 'T:BBB', action: 'buy', type: 'market', quantity: '100', tif: 'day' });
    for (let i = 0; i < 4; i++) sim.advanceWeek();
    // The delisting is not visible before it happens.
    expect(sim.view().instrument('T:BBB')!.status).toBe('active');
    expect(sim.view().instrument('T:BBB') as unknown as Record<string, unknown>).not.toHaveProperty('lastDate');
    sim.advanceWeek();
    expect(sim.state.positions['T:BBB']).toBeUndefined();
    expect(balance(sim.state.ledger, ACCT.cash).toString()).toBe('10500');
    expect(balance(sim.state.ledger, ACCT.realized).toString()).toBe('-500');
    expect(sim.view().instrument('T:BBB')!.status).toBe('delisted');
    expect(() => sim.placeOrder({ instrumentId: 'T:BBB', action: 'buy', type: 'market', quantity: '1', tif: 'day' })).toThrow(/delisted/);
    expect(reconciliationGap(sim)).toBe('0');
  });

  it('cancels worthless equity in a bankruptcy delisting', () => {
    const del: CorporateAction = { id: 'x2', instrumentId: 'T:BBB', type: 'delisting', exDate: '2018-01-22', reason: 'bankruptcy', terms: { worthless: true } };
    const md = makeMarket({ actions: [del], bars: { 'T:AAA': flatBars(START, END, 100), 'T:BBB': flatBars(START, '2018-01-19', 50) } });
    const sim = Simulation.create(md, cfg());
    sim.placeOrder({ instrumentId: 'T:BBB', action: 'buy', type: 'market', quantity: '10', tif: 'day' });
    for (let i = 0; i < 3; i++) sim.advanceWeek();
    expect(sim.account().equity.toString()).toBe('9500');
    expect(sim.state.events.some((e) => e.type === 'delisting')).toBe(true);
  });

  it('reports a delisting only to players exposed to the instrument', () => {
    const del: CorporateAction = { id: 'x3', instrumentId: 'T:BBB', type: 'delisting', exDate: '2018-01-22', reason: 'bankruptcy', terms: { worthless: true } };
    const md = makeMarket({ actions: [del], bars: { 'T:AAA': flatBars(START, END, 100), 'T:BBB': flatBars(START, '2018-01-19', 50) } });
    const sim = Simulation.create(md, cfg());
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '10', tif: 'day' });
    for (let i = 0; i < 3; i++) sim.advanceWeek();
    expect(sim.view().instrument('T:BBB')!.status).toBe('delisted');
    expect(sim.state.events.some((e) => e.type === 'delisting')).toBe(false);
  });

  it('reinvests dividends when DRIP is enabled', () => {
    const md = makeMarket({ actions: [divAction] });
    const sim = Simulation.create(md, cfg({ dividendReinvest: true, allowFractional: true }));
    sim.placeOrder({ instrumentId: 'T:BBB', action: 'buy', type: 'market', quantity: '100', tif: 'day' });
    for (let i = 0; i < 5; i++) sim.advanceWeek();
    // $50 reinvested at $50 the session after payment.
    expect(positionQty(sim.state.positions['T:BBB']).toString()).toBe('101');
    expect(reconciliationGap(sim)).toBe('0');
  });
});

describe('brackets and good-faith violations', () => {
  it('assumes the stop-loss fired first when both bracket legs could have triggered', () => {
    const md = makeMarket({ bars: { 'T:AAA': flatBars(START, END, 100, { '2018-01-09': { open: 100, high: 106, low: 94, close: 100 } }), 'T:BBB': flatBars(START, END, 50) } });
    const sim = Simulation.create(md, cfg());
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '10', tif: 'day', stopLoss: '95', takeProfit: '105' });
    sim.advanceWeek();
    const exits = sim.state.fills.filter((f) => f.action === 'sell');
    expect(exits).toHaveLength(1);
    expect(exits[0].price.toString()).toBe('95');
    expect(exits[0].date).toBe('2018-01-09');
    const tp = sim.state.orders.find((o) => o.note?.startsWith('Take-profit'))!;
    expect(tp.status).toBe('cancelled');
  });

  it('flags a good-faith violation in a cash account', () => {
    // The BBB purchase is entered via the benchmark route (buying power deferred to execution) so it
    // can be funded by the same-session AAA sale; the engine's detection logic is what is under test.
    const md2 = makeMarket({ bars: { 'T:AAA': flatBars(START, END, 100), 'T:BBB': flatBars(START, END, 50, { '2018-01-17': { high: 52 } }) } });
    const sim2 = Simulation.create(md2, cfg());
    sim2.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '95', tif: 'day' });
    sim2.advanceWeek();
    sim2.placeOrder({ instrumentId: 'T:AAA', action: 'sell', type: 'market', quantity: '95', tif: 'day' });
    sim2.placeOrder({ instrumentId: 'T:BBB', action: 'buy', type: 'market', quantity: '150', tif: 'day', takeProfit: '51' }, 'benchmark');
    sim2.advanceWeek();
    expect(sim2.state.goodFaithViolations).toBe(1);
    expect(sim2.state.events.some((e) => e.type === 'good_faith_violation')).toBe(true);
  });
});

describe('report and order descriptions', () => {
  it('lists only winning trades as best and only losing trades as worst', () => {
    const bars = [...flatBars(START, '2018-01-19', 100), ...flatBars('2018-01-22', END, 90)];
    const md = makeMarket({ bars: { 'T:AAA': bars, 'T:BBB': flatBars(START, END, 50) } });
    const sim = Simulation.create(md, cfg());
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '10', tif: 'day' });
    for (let i = 0; i < 3; i++) sim.advanceWeek();
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'sell', type: 'market', quantity: '10', tif: 'day' });
    sim.advanceWeek();
    const r = buildReport(sim, []);
    expect(r.trades.closedTrades).toBe(1);
    expect(r.bestTrades).toHaveLength(0);
    expect(r.worstTrades).toHaveLength(1);
    expect(r.worstTrades[0].pnl).toBe(-100);
  });

  it('describes an order by its full size', () => {
    const sim = Simulation.create(makeMarket(), cfg());
    const { order: o } = sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'limit', limitPrice: '1', quantity: '5', tif: 'gtc' });
    expect(describeOrder(o)).toBe('buy 5 limit 1.00 GTC');
  });
});

describe('order estimates (what the order panel shows)', () => {
  const flat = () => makeMarket({ bars: { 'T:AAA': flatBars(START, END, 25), 'T:BBB': flatBars(START, END, 50) } });
  it('prices a $25 instrument with no costs exactly: 40 shares $1,000, 140 shares $3,500', () => {
    const sim = Simulation.create(flat(), cfg());
    const p40 = sim.previewOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '40', tif: 'day' });
    expect([p40.referencePrice, p40.estimatedPrice, p40.estimatedNotional, p40.estimatedCommission, p40.estimatedFees, p40.estimatedTotal]).toEqual(['25.0000', '25.0000', '1000.00', '0.00', '0.00', '1000.00']);
    const p140 = sim.previewOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '140', tif: 'day' });
    expect(p140.estimatedTotal).toBe('3500.00');
    // Funds after the order: cost plus the 2 % reserve held for market orders until they execute.
    expect(p40.buyingPowerAfter).toBe('8980.00');
    expect(p40.multiplier).toBe(1);
  });

  it('adds a commission to a buy and subtracts it from sale proceeds', () => {
    const sim = Simulation.create(flat(), cfg({ commission: 'classic' }));
    expect(sim.previewOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '40', tif: 'day' }).estimatedTotal).toBe('1009.99');
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '40', tif: 'day' });
    sim.advanceWeek();
    const sell = sim.previewOrder({ instrumentId: 'T:AAA', action: 'sell', type: 'market', quantity: '40', tif: 'day' });
    expect([sell.estimatedNotional, sell.estimatedCommission, sell.estimatedTotal]).toEqual(['1000.00', '9.99', '990.01']);
    // The estimate matches what execution then books.
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'sell', type: 'market', quantity: '40', tif: 'day' });
    sim.advanceWeek();
    expect(balance(sim.state.ledger, ACCT.cash).toString()).toBe(String(10000 - 1009.99 + 990.01));
  });

  it('refuses to sell more than is held instead of opening a short position', () => {
    const sim = Simulation.create(flat(), cfg({ accountType: 'margin', allowShort: true }));
    sim.placeOrder({ instrumentId: 'T:AAA', action: 'buy', type: 'market', quantity: '40', tif: 'day' });
    sim.advanceWeek();
    expect(() => sim.previewOrder({ instrumentId: 'T:AAA', action: 'sell', type: 'market', quantity: '140', tif: 'day' })).toThrow(/hold 40/);
  });
});
