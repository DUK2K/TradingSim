/**
 * Weekly review: what happened during the round just processed, using only
 * information available at the new decision point.
 */
import { instrumentAttribution } from './analytics.js';
import type { BenchmarkResult } from './benchmarks.js';
import { addDays, weekStart, type ISODate } from './dates.js';
import type { Prediction } from './journal.js';
import { D, type Decimal, type DecimalLike } from './decimal.js';
import { ACCT } from './ledger.js';
import type { Simulation, WeekRecord } from './simulation.js';
import type { CalendarEvent, Fill, NewsEvent, Order, SimEvent } from './types.js';

export interface Lesson {
  concept: string;
  title: string;
  body: string;
}

export interface WeeklyReview {
  weekIndex: number;
  from: ISODate;
  to: ISODate;
  sessions: ISODate[];
  portfolio: { startEquity: number; endEquity: number; change: number; changePct: number };
  market: Array<{ instrumentId: string; symbol: string; name: string; changePct: number }>;
  contributors: Array<{ instrumentId: string; symbol: string; pnl: number }>;
  detractors: Array<{ instrumentId: string; symbol: string; pnl: number }>;
  /** charges = commission + fees; totalCost adds the implicit cost (spread and slippage). */
  fills: Array<Fill & { symbol: string; charges: string; totalCost: string }>;
  unexecuted: Array<{ orderId: string; symbol: string; status: string; reason: string }>;
  working: Array<{ orderId: string; symbol: string; detail: string }>;
  /** total = commissions + fees + implicit (spread and slippage). */
  costs: { commissions: number; fees: number; implicit: number; total: number };
  /** received = dividends + interest; charges = borrow fees + margin interest + dividends owed on shorts. */
  income: { dividends: number; interest: number; borrowFees: number; marginInterest: number; shortDividends: number; received: number; charges: number };
  risk: {
    grossLeverageStart: number;
    grossLeverageEnd: number;
    cashWeightStart: number;
    cashWeightEnd: number;
    maxPositionWeightEnd: number;
    marginCalls: number;
  };
  events: SimEvent[];
  upcoming: Array<{ date: ISODate; title: string; type: string }>;
  predictionsResolved: Array<Prediction & { symbol: string }>;
  benchmarks: Array<{ label: string; changePct: number | null; available: boolean }>;
  news: NewsEvent[];
  newsCoverage: 'normal' | 'limited' | 'none';
  lessons: Lesson[];
}

function ledgerSum(sim: Simulation, from: ISODate, to: ISODate, account: string): number {
  let s = D(0);
  for (const e of sim.state.ledger.entries) {
    if (e.date <= from || e.date > to) continue;
    for (const l of e.lines) if (l.account === account) s = s.plus(l.amount);
  }
  return s.toNumber();
}

export function buildWeeklyReview(
  sim: Simulation,
  week: WeekRecord,
  benchmarks: BenchmarkResult[],
  marketIds: string[],
): WeeklyReview {
  const st = sim.state;
  const view = sim.view();
  const startSnap = st.daily[week.dailyRange[0] - 1];
  const endSnap = st.daily[week.dailyRange[1] - 1];
  const startEquity = Number(week.startEquity);
  const endEquity = Number(week.endEquity);
  const events = st.events.slice(week.eventRange[0], week.eventRange[1]);
  const lookup = (id: string) => sim.instrument(id, view);
  const fills = st.fills.slice(week.fillRange[0], week.fillRange[1]).map((f) => ({
    ...f,
    symbol: lookup(f.instrumentId)?.symbol ?? f.instrumentId,
    charges: D(f.commission).plus(f.fees).toFixed(2),
    totalCost: D(f.commission).plus(f.fees).plus(f.implicitCost).toFixed(2),
  }));

  const market = marketIds
    .map((id) => {
      const inst = view.instrument(id);
      if (!inst) return undefined;
      const bars = view.bars(id, addDays(week.fromDecision, -7), week.toDecision);
      const start = bars.filter((b) => b.date <= week.fromDecision).pop();
      const end = bars[bars.length - 1];
      if (!start || !end || end.date <= week.fromDecision) return undefined;
      // Adjust for splits within the week so the change is economic, not mechanical.
      let f = 1;
      for (const a of view.actions(id, addDays(week.fromDecision, 1), week.toDecision)) if (a.type === 'split') f *= a.ratioTo / a.ratioFrom;
      return { instrumentId: id, symbol: inst.symbol, name: inst.name, changePct: ((end.close * f) / start.close - 1) * 100 };
    })
    .filter((x): x is NonNullable<typeof x> => !!x);

  const attr = endSnap ? instrumentAttribution(startSnap, endSnap) : new Map<string, number>();
  const rows = [...attr.entries()]
    .filter(([id]) => id !== '$cash')
    .map(([id, pnl]) => ({ instrumentId: id, symbol: lookup(id)?.symbol ?? id, pnl: Math.round(pnl * 100) / 100 }));
  const contributors = rows.filter((r) => r.pnl > 0).sort((a, b) => b.pnl - a.pnl).slice(0, 5);
  const detractors = rows.filter((r) => r.pnl < 0).sort((a, b) => a.pnl - b.pnl).slice(0, 5);

  const closedThisWeek = st.orders.filter((o) => o.history.some((h) => h.date > week.fromDecision && h.date <= week.toDecision && ['expired', 'cancelled', 'rejected'].includes(h.event)));
  const unexecuted = closedThisWeek
    .filter((o) => o.source === 'player')
    .map((o) => ({ orderId: o.id, symbol: lookup(o.instrumentId)?.symbol ?? o.instrumentId, status: o.status, reason: o.history[o.history.length - 1].detail ?? o.status }));
  const working = st.orders
    .filter((o) => (o.status === 'working' || o.status === 'partially_filled') && o.source === 'player')
    .map((o) => ({ orderId: o.id, symbol: lookup(o.instrumentId)?.symbol ?? o.instrumentId, detail: describeOrder(o) }));

  const sum = (pick: (f: Fill) => DecimalLike) => fills.reduce((a, f) => a.plus(pick(f)), D(0));
  const costs = {
    commissions: sum((f) => f.commission).toNumber(),
    fees: sum((f) => f.fees).toNumber(),
    implicit: sum((f) => f.implicitCost).toNumber(),
    total: sum((f) => D(f.commission).plus(f.fees).plus(f.implicitCost)).toNumber(),
  };
  const led = (acct: string) => ledgerSum(sim, week.fromDecision, week.toDecision, acct);
  const income = {
    dividends: -led(ACCT.dividends),
    interest: -led(ACCT.interest),
    borrowFees: led(ACCT.borrow),
    marginInterest: led(ACCT.marginInterest),
    shortDividends: led(ACCT.shortDividends),
    received: D(led(ACCT.dividends)).plus(led(ACCT.interest)).negated().toNumber(),
    charges: D(led(ACCT.borrow)).plus(led(ACCT.marginInterest)).plus(led(ACCT.shortDividends)).toNumber(),
  };
  const lev = (s?: { equity: string; grossExposure: string }) => (s && Number(s.equity) > 0 ? Number(s.grossExposure) / Number(s.equity) : 0);
  const cashW = (s?: { equity: string; cash: string }) => (s && Number(s.equity) > 0 ? Number(s.cash) / Number(s.equity) : 1);
  const maxW = endSnap && Number(endSnap.equity) > 0 ? Math.max(0, ...endSnap.marks.filter((m) => m.quantity !== '0').map((m) => Math.abs(Number(m.marketValue)) / Number(endSnap.equity))) : 0;

  // Upcoming, already-known events (two weeks ahead).
  const horizon = addDays(week.toDecision, 14);
  const cal: CalendarEvent[] = view.calendarEvents(addDays(week.toDecision, 1), horizon).filter((c) => c.scheduledDate > view.infoAsOf || c.scheduledDate > week.toDecision);
  const upcoming = cal.map((c) => ({ date: c.scheduledDate, title: c.title, type: c.type }));
  for (const [id, pos] of Object.entries(st.positions)) {
    const d = st.derived[id];
    const exp = d?.option?.expiry ?? d?.future?.expiry;
    if (exp && exp <= addDays(week.toDecision, 35)) upcoming.push({ date: exp, title: `${d!.instrument.symbol} expires (${pos.side})`, type: 'expiration' });
  }
  for (const p of st.pendingDividends) upcoming.push({ date: p.payDate, title: `Dividend ${p.side === 'long' ? 'payment' : 'charge'}: ${lookup(p.instrumentId)?.symbol} $${p.amount.toFixed(2)}`, type: 'dividend' });
  upcoming.sort((a, b) => (a.date < b.date ? -1 : 1));

  const predictionsResolved = st.predictions
    .filter((p) => p.outcome && p.outcome.resolvedAt === week.toDecision)
    .map((p) => ({ ...p, symbol: lookup(p.instrumentId)?.symbol ?? p.instrumentId }));

  const bench = benchmarks.map((b) => {
    if (!b.available) return { label: b.spec.label, changePct: null, available: false };
    const s = b.daily[week.dailyRange[0] - 1];
    const e = b.daily[week.dailyRange[1] - 1];
    return { label: b.spec.label, changePct: s && e ? (Number(e.equity) / Number(s.equity) - 1) * 100 : null, available: true };
  });

  const news = view.events(addDays(weekStart(week.fromDecision), 7), view.infoAsOf);
  const newsCoverage = news.length === 0 ? 'none' : news.length < 3 ? 'limited' : 'normal';

  const review: WeeklyReview = {
    weekIndex: week.weekIndex,
    from: week.fromDecision,
    to: week.toDecision,
    sessions: week.sessions,
    portfolio: { startEquity, endEquity, change: endEquity - startEquity, changePct: startEquity > 0 ? (endEquity / startEquity - 1) * 100 : 0 },
    market,
    contributors,
    detractors,
    fills,
    unexecuted,
    working,
    costs,
    income,
    risk: {
      grossLeverageStart: lev(startSnap),
      grossLeverageEnd: lev(endSnap),
      cashWeightStart: cashW(startSnap),
      cashWeightEnd: cashW(endSnap),
      maxPositionWeightEnd: maxW,
      marginCalls: events.filter((e) => e.type === 'margin_call').length,
    },
    events,
    upcoming: upcoming.slice(0, 20),
    predictionsResolved,
    benchmarks: bench,
    news: news.sort((a, b) => b.importance - a.importance).slice(0, 12),
    newsCoverage,
    lessons: [],
  };
  review.lessons = lessonsFor(review);
  return review;
}

export function describeOrder(o: Order): string {
  const remaining = o.quantity.minus(o.filledQuantity);
  const q = o.notional
    ? `$${o.notional.toFixed(2)} of`
    : o.filledQuantity.gt(0) && remaining.gt(0) && (o.status === 'working' || o.status === 'partially_filled')
      ? `${remaining.toString()} (of ${o.quantity.toString()})`
      : o.quantity.toString();
  const t = { market: 'market', limit: `limit ${o.limitPrice?.toFixed(2)}`, stop: `stop ${o.stopPrice?.toFixed(2)}`, stop_limit: `stop ${o.stopPrice?.toFixed(2)} limit ${o.limitPrice?.toFixed(2)}`, trailing_stop: `trailing stop (level ${o.trailLevel?.toFixed(2)})` }[o.type];
  return `${o.action} ${q} ${t} ${o.tif.toUpperCase()}${o.gtdDate ? ' ' + o.gtdDate : ''}`;
}

/** Rule-based educational notes. They explain mechanics and concepts; they never recommend trades. */
export function lessonsFor(r: WeeklyReview): Lesson[] {
  const out: Lesson[] = [];
  const add = (concept: string, title: string, body: string) => {
    if (!out.some((l) => l.concept === concept)) out.push({ concept, title, body });
  };
  if (r.fills.some((f) => /gap/i.test(f.rule))) {
    add('gap-risk', 'Gap risk', 'At least one order filled at the opening price after the market gapped past your order level. Stop orders protect against gradual moves, but when prices jump overnight the fill is at the first available price, which can be well beyond the stop.');
  }
  if (r.unexecuted.some((u) => u.status === 'expired')) {
    add('limit-orders', 'Price certainty vs. execution certainty', 'Some orders expired unfilled. A limit order guarantees the price but not the execution; a market order guarantees execution but not the price. Neither is "better" — they control different risks.');
  }
  if (r.fills.some((f) => /participation/i.test(f.rule))) {
    add('liquidity', 'Liquidity limits', 'An order was only partly filled because it was large relative to the day\'s trading volume. Real markets have finite depth; large orders move prices or take time to complete.');
  }
  if (r.income.dividends > 0) {
    add('dividends', 'How dividends are paid', 'You owned shares before an ex-dividend date, so you are entitled to the dividend even if you sold afterwards. On the ex-date the share price typically drops by roughly the dividend amount; total return counts both price and income.');
  }
  if (r.income.shortDividends > 0) {
    add('short-dividends', 'Short positions pay dividends', 'When you are short a stock over its ex-dividend date you owe the dividend to the lender of the shares. This is a cost of shorting in addition to borrow fees.');
  }
  if (r.risk.marginCalls > 0) {
    add('margin-call', 'Margin calls', 'Equity fell below the maintenance requirement, so positions were reduced at the next open. Leverage magnifies both gains and losses, and forced selling happens at whatever price is available — often near short-term lows.');
  }
  if (r.events.some((e) => e.type === 'good_faith_violation')) {
    add('settlement', 'Settlement and good-faith violations', 'In a cash account, money from a sale is not settled until the settlement date. Selling a security that was bought with unsettled funds before those funds settle is a good-faith violation; real brokers restrict accounts after repeated violations.');
  }
  if (r.risk.maxPositionWeightEnd > 0.4) {
    add('concentration', 'Concentration risk', `Your largest position is about ${(r.risk.maxPositionWeightEnd * 100).toFixed(0)} % of equity. Concentration increases the impact of company-specific news. Diversification reduces that risk but also caps the benefit from any single idea; the trade-off is a choice, not a rule.`);
  }
  const mkt = r.market[0];
  if (mkt && Math.abs(mkt.changePct) > 4) {
    add('volatility', 'Large market moves', `The broad market moved ${mkt.changePct.toFixed(1)} % this week. Large moves tend to cluster in time. Consider how your position sizes would behave if moves of this size continued in either direction.`);
  }
  if (r.newsCoverage === 'none' && mkt && Math.abs(mkt.changePct) >= 2) {
    add('information', 'Moves without headlines', `The market moved ${mkt.changePct.toFixed(1)} % this week with no news items in the dataset. Prices often move without a clear cause; explanations offered afterwards are frequently guesses.`);
  }
  return out.slice(0, 4);
}

/**
 * Fills in totals that reviews stored by older versions do not carry (costs.total,
 * income.received and income.charges, per-fill charges and totalCost), computed the
 * same way as buildWeeklyReview, so old games show every figure.
 */
export function upgradeReview(r: WeeklyReview): WeeklyReview {
  const sum = (xs: Array<number | undefined>) => xs.reduce((a: Decimal, x) => a.plus(D(x ?? 0)), D(0)).toNumber();
  const costs = r.costs.total !== undefined ? r.costs : { ...r.costs, total: sum([r.costs.commissions, r.costs.fees, r.costs.implicit]) };
  const income =
    r.income.received !== undefined && r.income.charges !== undefined
      ? r.income
      : { ...r.income, received: sum([r.income.dividends, r.income.interest]), charges: sum([r.income.borrowFees, r.income.marginInterest, r.income.shortDividends]) };
  const fills = r.fills.map((f) =>
    f.totalCost !== undefined && f.charges !== undefined
      ? f
      : { ...f, charges: D(f.commission).plus(f.fees).toFixed(2), totalCost: D(f.commission).plus(f.fees).plus(f.implicitCost).toFixed(2) },
  );
  return { ...r, costs, income, fills };
}
