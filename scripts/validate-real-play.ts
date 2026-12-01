/**
 * Plays a scripted game on a locally built historical dataset and checks it:
 * books reconcile to the cent every week, positions match FIFO lots, splits and
 * dividends are booked, the game replays to the same hash, and benchmarks run.
 * Real data cannot be committed, so this is a manual check, not part of `npm test`.
 * Usage: node --import tsx scripts/validate-real-play.ts data/datasets/<id>.sqlite [startDate] [weeks]
 */
import { ACCT, BenchmarkRunner, D, Simulation, SimulationError, balance, defaultBenchmarks, makeConfig, positionBasis, positionQty, type OrderSpec } from '@tradingsim/engine';
import { SqliteMarketData } from '@tradingsim/data';

const [path, start = '2020-01-06', weeksArg = '156'] = process.argv.slice(2);
const md = new SqliteMarketData(path);
const info = md.info();
const config = makeConfig({
  id: 'validate', datasetId: info.id, datasetVersion: info.version, startDate: start, durationWeeks: Number(weeksArg),
  startingCapital: '100000', realism: 'standard', commission: 'era', dividendReinvest: false,
  benchmarks: defaultBenchmarks({ sp500: 'US:SPY', nasdaq100: 'US:QQQ', bonds: 'US:AGG' }),
});
const sim = Simulation.create(md, config);
const bench = BenchmarkRunner.create(md, config);

function gap(): string {
  const L = sim.state.ledger;
  const v = sim.valuation(sim.state.decisionDate);
  const income = ['income:realized', 'income:dividends', 'income:interest', 'income:futures'].reduce((s, a) => s.minus(balance(L, a)), D(0));
  const expenses = ['expense:commissions', 'expense:fees', 'expense:borrow', 'expense:margin_interest', 'expense:short_dividends'].reduce((s, a) => s.plus(balance(L, a)), D(0));
  let unrealized = D(0);
  for (const m of v.marks) {
    const pos = sim.state.positions[m.instrumentId];
    if (pos) unrealized = unrealized.plus(pos.side === 'long' ? m.marketValue.minus(positionBasis(pos)) : m.marketValue.plus(positionBasis(pos)));
  }
  return v.equity.minus(balance(L, ACCT.contributions).negated()).minus(income.minus(expenses).plus(unrealized).plus(v.accrued)).toString();
}

const plan: Record<number, OrderSpec[]> = {
  0: ['AAPL', 'NVDA', 'TSLA', 'GE', 'KO', 'XOM', 'JPM', 'MSFT'].map((s) => ({ instrumentId: `US:${s}`, action: 'buy', type: 'market', quantity: '20', tif: 'day' }) as OrderSpec)
    .concat([{ instrumentId: 'US:AGG', action: 'buy', type: 'limit', limitPrice: '110', quantity: '80', tif: 'gtc' }, { instrumentId: 'US:MODEL-MMF', action: 'buy', type: 'market', notional: '5000', tif: 'day' }]),
  10: [{ instrumentId: 'US:XOM', action: 'sell', type: 'stop', stopPrice: '35', quantity: '20', tif: 'gtc' }],
  30: [{ instrumentId: 'US:TSLA', action: 'sell', type: 'trailing_stop', trail: { kind: 'percent', value: '15' }, quantity: '30', tif: 'gtc' }],
  60: [{ instrumentId: 'US:SPY', action: 'buy', type: 'stop_limit', stopPrice: '400', limitPrice: '405', quantity: '10', tif: 'gtc' }],
};
let refused = 0;
while (sim.state.status === 'active') {
  for (const o of plan[sim.state.weekIndex] ?? []) {
    try { sim.placeOrder(o); } catch (e) { if (!(e instanceof SimulationError)) throw e; refused++; console.log(`  refused (${e.code}): ${e.message}`); }
  }
  bench.advance();
  sim.advanceWeek();
  const g = gap();
  if (g !== '0') throw new Error(`week ${sim.state.weekIndex}: reconciliation gap ${g}`);
  for (const [id, pos] of Object.entries(sim.state.positions)) {
    if (!pos.lots.reduce((s, l) => s.plus(l.quantity), D(0)).eq(positionQty(pos))) throw new Error(`week ${sim.state.weekIndex}: lots of ${id} do not add up`);
  }
}
const replay = Simulation.create(md, config);
for (const c of sim.state.commands) { try { replay.apply(c.type, c.payload); } catch (e) { if (!(e instanceof SimulationError)) throw e; } }
const counts: Record<string, number> = {};
for (const e of sim.state.events) counts[e.type] = (counts[e.type] ?? 0) + 1;
const a = sim.account();
console.log(JSON.stringify({
  dataset: `${info.id} ${info.version}`, weeks: sim.state.weekIndex, finish: sim.state.finishReason, fills: sim.state.fills.length, refused,
  equity: a.equity.toFixed(2), dividends: balance(sim.state.ledger, 'income:dividends').negated().toFixed(2),
  commissions: balance(sim.state.ledger, 'expense:commissions').toFixed(2), events: counts,
  positions: Object.fromEntries(Object.entries(sim.state.positions).map(([k, p]) => [k, positionQty(p).toString()])),
  benchmarks: bench.results().map((b) => `${b.spec.label}: ${b.available ? String(b.daily[b.daily.length - 1]?.equity) : `unavailable (${b.reason})`}`),
  replayHashMatches: replay.hash() === sim.hash(),
}, null, 1));
