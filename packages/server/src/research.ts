/**
 * Point-in-time research payloads. Every function reads through the
 * simulation's decision-point view, so nothing dated after the decision point
 * can reach the browser.
 */
import {
  ACCT,
  D,
  FUTURES_ROOTS,
  PointInTimeView,
  ZERO,
  addDays,
  balance,
  bsm,
  carryPrice,
  contractCode,
  costStats,
  describeOrder,
  drawdowns,
  exposureStats,
  futuresId,
  groupAttribution,
  instrumentAttribution,
  intrinsic,
  listExpirations,
  moneyness,
  optionHalfSpread,
  optionId,
  positionBasis,
  positionQty,
  predictionStats,
  quarterlyExpirations,
  riskMetrics,
  strikeGrid,
  tradeStats,
  trailingDividendYield,
  weekStart,
  type BenchmarkRunner,
  type ISODate,
  type MarketData,
  type Simulation,
} from '@tradingsim/engine';
import { adjustedReturns, computeMetrics } from '@tradingsim/data';
import { benchmarkIdsFor, marketIdsFor } from './games.js';

const r4 = (x: number | undefined | null) => (x === undefined || x === null || !Number.isFinite(x) ? null : Math.round(x * 10_000) / 10_000);

export function instrumentLabel(sim: Simulation, id: string) {
  const i = sim.instrument(id);
  return i ? { id, symbol: i.symbol, name: i.name, kind: i.kind, assetClass: i.assetClass, sector: i.sector ?? null, provenance: i.provenance } : { id, symbol: id, name: id, kind: 'unknown', assetClass: 'other', sector: null, provenance: 'historical' };
}

export function positions(sim: Simulation) {
  const v = sim.valuation();
  const prev = sim.state.daily.length > 1 ? sim.state.daily[sim.state.daily.length - 2] : undefined;
  const equity = v.equity;
  return v.marks.map((m) => {
    const pos = sim.state.positions[m.instrumentId];
    const basis = positionBasis(pos);
    const qty = positionQty(pos);
    const inst = sim.instrument(m.instrumentId);
    const mult = D(inst?.multiplier ?? 1);
    const long = pos?.side === 'long';
    const isFuture = inst?.kind === 'future';
    const avgCost = isFuture ? (pos.lots.reduce((s, l) => s.plus(l.unitBasis.times(l.quantity)), ZERO).div(qty)) : qty.gt(0) ? basis.div(qty).div(mult) : ZERO;
    const notional = qty.times(m.price).times(mult);
    const unrealized = isFuture ? (long ? m.price.minus(avgCost) : avgCost.minus(m.price)).times(qty).times(mult) : long ? m.marketValue.minus(basis) : basis.minus(m.marketValue.abs());
    const prevMark = prev?.marks.find((x) => x.instrumentId === m.instrumentId);
    const dayChange = prevMark && Number(prevMark.price) > 0 ? Number(m.price) / Number(prevMark.price) - 1 : null;
    const derived = sim.state.derived[m.instrumentId];
    return {
      ...instrumentLabel(sim, m.instrumentId),
      side: pos?.side ?? 'long',
      quantity: m.quantity.toString(),
      averageCost: avgCost.toFixed(4),
      price: m.price.toFixed(4),
      marketValue: m.marketValue.toFixed(2),
      notional: notional.toFixed(2),
      costBasis: basis.toFixed(2),
      unrealizedPnl: unrealized.toFixed(2),
      unrealizedPct: !isFuture && basis.gt(0) ? r4(unrealized.div(basis).toNumber()) : null,
      weight: equity.gt(0) ? r4(notional.div(equity).toNumber()) : null,
      dayChange: r4(dayChange),
      stale: m.stale,
      multiplier: mult.toNumber(),
      option: derived?.option ?? null,
      future: derived?.future ? { root: derived.future.root, expiry: derived.future.expiry, multiplier: derived.future.multiplier } : null,
      openedOn: pos?.lots[0]?.openDate ?? null,
      // FIFO order: the first lot is the one a sale (or cover) consumes first.
      lots: isFuture
        ? []
        : (pos?.lots ?? []).map((l) => {
            const value = l.quantity.times(m.price).times(mult);
            const cost = l.basis;
            return { openDate: l.openDate, quantity: l.quantity.toString(), unitCost: l.unitBasis.div(mult).toFixed(4), cost: cost.toFixed(2), value: value.toFixed(2), unrealizedPnl: (long ? value.minus(cost) : cost.minus(value)).toFixed(2) };
          }),
    };
  });
}

export function orderView(sim: Simulation, o: Simulation['state']['orders'][number]) {
  const { id: _instrumentId, ...label } = instrumentLabel(sim, o.instrumentId);
  return {
    ...label,
    id: o.id,
    seq: o.seq,
    instrumentId: o.instrumentId,
    action: o.action,
    type: o.type,
    quantity: o.quantity.toString(),
    filledQuantity: o.filledQuantity.toString(),
    notional: o.notional?.toFixed(2) ?? null,
    limitPrice: o.limitPrice?.toString() ?? null,
    stopPrice: o.stopPrice?.toString() ?? null,
    trail: o.trail ? { kind: o.trail.kind, value: o.trail.value.toString() } : null,
    trailLevel: o.trailLevel?.toString() ?? null,
    tif: o.tif,
    gtdDate: o.gtdDate ?? null,
    status: o.status,
    placedAt: o.placedAt,
    activeFrom: o.activeFrom,
    source: o.source,
    parentId: o.parentId ?? null,
    note: o.note ?? null,
    reserved: o.reserved.toFixed(2),
    description: describeOrder(o),
    history: o.history,
    rejectReason: o.rejectReason ?? null,
  };
}

export function fillView(sim: Simulation, f: Simulation['state']['fills'][number]) {
  return {
    ...f,
    symbol: sim.instrument(f.instrumentId)?.symbol ?? f.instrumentId,
    name: sim.instrument(f.instrumentId)?.name ?? '',
    charges: D(f.commission).plus(f.fees).toFixed(2),
    totalCost: D(f.commission).plus(f.fees).plus(f.implicitCost).toFixed(2),
  };
}

/** Unrealised gain or loss over all open positions (futures settle daily into cash, so they add nothing here). */
function unrealizedTotal(sim: Simulation) {
  let total = ZERO;
  for (const m of sim.valuation().marks) {
    const pos = sim.state.positions[m.instrumentId];
    if (!pos || sim.instrument(m.instrumentId)?.kind === 'future') continue;
    const basis = positionBasis(pos);
    total = total.plus(pos.side === 'long' ? m.marketValue.minus(basis) : basis.minus(m.marketValue.abs()));
  }
  return total;
}

export function accountView(sim: Simulation) {
  const a = sim.account();
  const L = sim.state.ledger;
  const contributions = balance(L, ACCT.contributions).negated();
  return {
    date: a.date,
    equity: a.equity.toFixed(2),
    cash: a.cash.toFixed(2),
    settledCash: a.settledCash.toFixed(2),
    marginLoan: a.marginLoan.toFixed(2),
    buyingPower: a.buyingPower.toFixed(2),
    // Part of buyingPower that waiting market sales will pay in before purchases execute.
    pendingSaleCredit: a.pendingSaleCredit.toFixed(2),
    reserved: a.reserved.toFixed(2),
    longValue: a.longValue.toFixed(2),
    shortValue: a.shortValue.toFixed(2),
    optionValue: a.optionValue.toFixed(2),
    receivables: a.receivables.minus(a.payables).toFixed(2),
    accrued: a.accrued.toFixed(2),
    maintenanceRequirement: a.maintenanceRequirement.toFixed(2),
    initialRequirement: a.initialRequirement.toFixed(2),
    excessEquity: a.excessEquity.toFixed(2),
    marginUtilization: a.equity.gt(0) ? r4(a.maintenanceRequirement.div(a.equity).toNumber()) : null,
    leverage: r4(a.leverage.toNumber()),
    grossExposure: a.grossExposure.toFixed(2),
    netExposure: a.netExposure.toFixed(2),
    marginCall: a.marginCall,
    goodFaithViolations: a.goodFaithViolations,
    contributions: contributions.toFixed(2),
    totalReturn: contributions.gt(0) ? r4(a.equity.div(contributions).minus(1).toNumber()) : null,
    realizedPnl: balance(L, ACCT.realized).negated().toFixed(2),
    dividends: balance(L, ACCT.dividends).negated().toFixed(2),
    interest: balance(L, ACCT.interest).negated().toFixed(2),
    commissions: balance(L, ACCT.commissions).toFixed(2),
    fees: balance(L, ACCT.fees).toFixed(2),
    borrowFees: balance(L, ACCT.borrow).toFixed(2),
    marginInterest: balance(L, ACCT.marginInterest).toFixed(2),
    futuresPnl: balance(L, ACCT.futuresPnl).negated().toFixed(2),
    // Totals the Portfolio page shows, computed here so the interface never derives financial figures itself.
    income: balance(L, ACCT.dividends).plus(balance(L, ACCT.interest)).negated().toFixed(2),
    gain: a.equity.minus(contributions).toFixed(2),
    // Commissions, fees, borrow fees, margin interest and dividends owed on short positions.
    costsPaid: balance(L, ACCT.commissions).plus(balance(L, ACCT.fees)).plus(balance(L, ACCT.borrow)).plus(balance(L, ACCT.marginInterest)).plus(balance(L, ACCT.shortDividends)).toFixed(2),
    unrealizedPnl: unrealizedTotal(sim).toFixed(2),
    grossExposurePct: a.equity.gt(0) ? r4(a.grossExposure.div(a.equity).toNumber()) : null,
    netExposurePct: a.equity.gt(0) ? r4(a.netExposure.div(a.equity).toNumber()) : null,
    // Long holdings (options at their value when positive) and short positions, also as shares of equity.
    longHoldings: a.longValue.plus(a.optionValue.gt(0) ? a.optionValue : ZERO).toFixed(2),
    longPct: a.equity.gt(0) ? r4(a.longValue.plus(a.optionValue.gt(0) ? a.optionValue : ZERO).div(a.equity).toNumber()) : null,
    shortPct: a.equity.gt(0) ? r4(a.shortValue.div(a.equity).toNumber()) : null,
    accountType: sim.config.accountType,
  };
}

export function marketOverview(sim: Simulation, md: MarketData) {
  const view = sim.view();
  return marketIdsFor(md)
    .map((id) => {
      const inst = view.instrument(id);
      if (!inst) return undefined;
      const bars = view.bars(id, addDays(sim.state.decisionDate, -400));
      if (bars.length < 2) return undefined;
      const rets = adjustedReturns(bars, view.actions(id, addDays(sim.state.decisionDate, -800)));
      const compound = (rs: Array<{ r: number }>) => rs.reduce((a, x) => a * (1 + x.r), 1) - 1;
      const comp = (n: number) => (rets.length >= n ? compound(rets.slice(-n)) : null);
      // Same definitions as Markets (fundamentals.ts): the played calendar week, and a split-adjusted index for the sparkline.
      const week = rets.filter((x) => x.date >= weekStart(sim.state.decisionDate));
      let level = 100;
      const spark = [level, ...rets.slice(-40).map((x) => (level *= 1 + x.r))].map((v) => Math.round(v * 100) / 100);
      return { id, symbol: inst.symbol, name: inst.name, kind: inst.kind, price: bars[bars.length - 1].close, change1d: r4(comp(1)), change1w: week.length ? r4(compound(week)) : null, change1m: r4(comp(21)), change1y: r4(comp(252)), spark };
    })
    .filter(Boolean);
}

export function dashboard(sim: Simulation, bench: BenchmarkRunner, md: MarketData) {
  const view = sim.view();
  const d = sim.state.decisionDate;
  const daily = sim.state.daily;
  const equitySeries = daily.map((x) => ({ date: x.date, equity: Number(x.equity) }));
  const benchLatest = bench.results().map((b) => ({
    id: b.spec.id,
    label: b.spec.label,
    available: b.available,
    reason: b.reason ?? null,
    equity: b.daily.length ? Number(b.daily[b.daily.length - 1].equity) : null,
    totalReturn: b.daily.length > 1 && Number(b.daily[0].equity) > 0 ? r4(Number(b.daily[b.daily.length - 1].equity) / Number(b.daily[0].equity) - 1) : null,
  }));
  // Market movers among visible stocks over the last week.
  const movers = view
    .instruments()
    .filter((i) => i.kind === 'stock' && i.status === 'active')
    .map((i) => {
      const bs = view.barsBefore(i.id, 6);
      if (bs.length < 6) return undefined;
      const rets = adjustedReturns(bs, view.actions(i.id, bs[0].date));
      const w = rets.reduce((a, x) => a * (1 + x.r), 1) - 1;
      return { id: i.id, symbol: i.symbol, name: i.name, sector: i.sector ?? null, change1w: r4(w), price: bs[bs.length - 1].close };
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((a, b) => (b.change1w ?? 0) - (a.change1w ?? 0));
  const upcoming = calendar(sim, 21).slice(0, 12);
  const news = view.events(addDays(d, -10)).sort((a, b) => (a.availableDate === b.availableDate ? b.importance - a.importance : a.availableDate < b.availableDate ? 1 : -1)).slice(0, 8);
  return {
    account: accountView(sim),
    positions: positions(sim),
    openOrders: sim.state.orders.filter((o) => ['working', 'partially_filled', 'pending_activation'].includes(o.status)).map((o) => orderView(sim, o)),
    recentFills: sim.state.fills.slice(-10).reverse().map((f) => fillView(sim, f)),
    market: marketOverview(sim, md),
    movers: { gainers: movers.slice(0, 5), losers: movers.slice(-5).reverse() },
    upcoming,
    news,
    equitySeries,
    benchmarks: benchLatest,
    // Only what could be known in advance: unscheduled closures are not revealed.
    nextWeek: sim.state.status === 'active' ? sim.scheduledNextWeek() : [],
    status: sim.state.status,
    finishReason: sim.state.finishReason ?? null,
    weekIndex: sim.state.weekIndex,
    durationWeeks: sim.config.durationWeeks,
    decisionDate: d,
    infoAsOf: view.infoAsOf,
    lastEvents: sim.state.events.slice(-15).reverse(),
  };
}

const explorerCache = new Map<string, unknown[]>();

export function explorer(sim: Simulation, md: MarketData) {
  const key = `${sim.config.id}|${sim.state.decisionDate}`;
  const hit = explorerCache.get(key);
  if (hit) return hit;
  const view = sim.view();
  const bench = benchmarkIdsFor(md).sp500;
  const rows = view
    .instruments()
    .filter((i) => i.kind !== 'index' || true)
    .map((i) => {
      const m = computeMetrics(view, i.id, bench);
      return {
        id: i.id,
        symbol: i.symbol,
        name: i.name,
        kind: i.kind,
        assetClass: i.assetClass,
        sector: i.sector ?? null,
        industry: i.industry ?? null,
        region: i.region ?? null,
        status: i.status,
        tradable: i.tradable && sim.config.instrumentKinds.includes(i.kind),
        provenance: i.provenance,
        capBucket: (i.attrs?.capBucket as string) ?? null,
        price: r4(m.price),
        change1d: r4(m.change1d),
        change1w: r4(m.change1w),
        spark: m.spark ?? [],
        return1m: r4(m.return1m),
        return1y: r4(m.return1y),
        ytd: r4(m.ytd),
        volatility1y: r4(m.volatility1y),
        beta1y: r4(m.beta1y),
        dividendYield: r4(m.dividendYieldTTM),
        marketCap: m.marketCap ? Math.round(m.marketCap) : null,
        pe: r4(m.pe),
        pb: r4(m.pb),
        avgDollarVolume: m.avgDollarVolume20 ? Math.round(m.avgDollarVolume20) : null,
        expenseRatio: i.expenseRatio ?? null,
        optionable: i.optionable,
      };
    });
  explorerCache.set(key, rows);
  if (explorerCache.size > 50) explorerCache.delete(explorerCache.keys().next().value!);
  return rows;
}

export function instrumentDetail(sim: Simulation, md: MarketData, id: string) {
  const view = sim.view();
  const inst = view.instrument(id);
  if (!inst) return null;
  const d = sim.state.decisionDate;
  const metrics = computeMetrics(view, id, benchmarkIdsFor(md).sp500);
  const news = view.events(addDays(d, -180)).filter((e) => e.instruments.includes(id)).reverse().slice(0, 30);
  const filings = view.filings(id, addDays(d, -730)).reverse().slice(0, 30);
  const actions = view.actions(id, addDays(d, -1100)).reverse();
  const announced = view.announcedActions(id, 120);
  const pos = positions(sim).find((p) => p.id === id) ?? null;
  const fills = sim.state.fills.filter((f) => f.instrumentId === id).map((f) => fillView(sim, f));
  return { instrument: inst, metrics, news, filings, actions, announced, position: pos, fills, optionsAvailable: inst.optionable && sim.config.optionsLevel > 0 };
}

/** Daily bars up to the decision point; optionally adjusted for splits already known. */
export function barsFor(sim: Simulation, id: string, days: number, adjust: boolean) {
  const view = sim.view();
  const from = addDays(sim.state.decisionDate, -Math.min(Math.max(days, 30), 365 * 30));
  const bars = view.bars(id, from);
  const splits = view.actions(id, from).filter((a) => a.type === 'split');
  const out = adjust
    ? bars.map((b) => {
        let f = 1;
        for (const s of splits) if (s.type === 'split' && s.exDate > b.date) f *= s.ratioTo / s.ratioFrom;
        return f === 1 ? b : { date: b.date, open: b.open / f, high: b.high / f, low: b.low / f, close: b.close / f, volume: b.volume * f };
      })
    : bars;
  const trades = sim.state.fills.filter((f) => f.instrumentId === id).map((f) => ({ date: f.date, action: f.action, quantity: f.quantity.toString(), price: Number(f.price) }));
  return { bars: out, splits, adjusted: adjust, trades };
}

export function optionChain(sim: Simulation, underlyingId: string, expiryFilter?: ISODate) {
  const view = sim.view();
  const u = view.instrument(underlyingId);
  if (!u || !u.optionable) return null;
  const d = sim.state.decisionDate;
  const last = view.lastBar(underlyingId);
  if (!last) return null;
  const S = last.close;
  const expirations = listExpirations(sim.calendar, d);
  const chosen = expiryFilter && expirations.includes(expiryFilter) ? [expiryFilter] : [expirations[0]];
  const strikes = strikeGrid(S, 0.25);
  const realism = sim.config.realism;
  const chains = chosen.map((expiry) => {
    const rows = strikes.map((K) => {
      const leg = (right: 'C' | 'P') => {
        const spec = { underlyingId, expiry, right, strike: K, multiplier: 100 };
        const m = sim.optionModel(spec, d, 'close');
        if (!m) return null;
        const mid = D(m.mid);
        const hs = optionHalfSpread(mid, realism);
        const g = bsm({ S: m.S, K, T: m.T, r: m.r, q: m.q, sigma: m.sigma, right });
        const iv = intrinsic(m.S, K, right);
        return {
          id: optionId(spec),
          mid: m.mid,
          bid: Math.max(0, Number(mid.minus(hs).toFixed(2))),
          ask: Number(mid.plus(hs).toFixed(2)),
          iv: r4(m.sigma),
          delta: r4(g.delta),
          gamma: r4(g.gamma),
          theta: r4(g.theta),
          vega: r4(g.vega),
          rho: r4(g.rho),
          intrinsic: r4(iv),
          extrinsic: r4(Math.max(0, m.mid - iv)),
          moneyness: moneyness(m.S, K, right),
          breakeven: right === 'C' ? r4(K + m.mid) : r4(K - m.mid),
        };
      };
      return { strike: K, call: leg('C'), put: leg('P') };
    });
    const first = rows.find((r) => r.call)?.call;
    return { expiry, daysToExpiry: Math.round((Date.parse(expiry) - Date.parse(d)) / 86_400_000), rows, model: first ? 'CRR binomial (American), modelled volatility' : null };
  });
  return { underlying: { id: underlyingId, symbol: u.symbol, name: u.name, price: S }, expirations, chains, synthetic: true, notes: ['Model-priced options: prices come from a pricing model using the underlying\'s real history, the T-bill rate and a modelled volatility. They are not historical option quotes.', 'Greeks shown are Black–Scholes–Merton approximations at the model volatility.'] };
}

export function futuresList(sim: Simulation) {
  const view = sim.view();
  const d = sim.state.decisionDate;
  const out = [];
  for (const root of FUTURES_ROOTS) {
    const idx = view.lastBar(root.indexInstrumentId);
    if (!idx) continue;
    const r = Math.log(1 + sim.rate(view, sim.config.rates.riskFree));
    const proxyPx = view.lastBar(root.dividendProxyId)?.close ?? 1;
    const divs = view.actions(root.dividendProxyId, addDays(d, -400)).filter((a) => a.type === 'cash_dividend').map((a) => ({ exDate: a.exDate, amount: a.type === 'cash_dividend' ? a.amount : 0 }));
    const q = trailingDividendYield(divs, d, proxyPx);
    for (const expiry of quarterlyExpirations(sim.calendar, d, 3)) {
      const price = carryPrice(idx.close, r, q, expiry, d, root.tick);
      const notional = price * root.multiplier;
      out.push({ id: futuresId(root.root, expiry), code: contractCode(root.root, expiry), root: root.root, name: root.name, expiry, price, spot: idx.close, basis: r4(price - idx.close), multiplier: root.multiplier, tick: root.tick, tickValue: root.tick * root.multiplier, notional: Math.round(notional), initialMargin: Math.round(notional * 0.06), maintenanceMargin: Math.round(notional * 0.05), settlement: root.settlement, structure: price >= idx.close ? 'contango' : 'backwardation', carry: { rate: r4(r), dividendYield: r4(q) } });
    }
  }
  return { contracts: out, synthetic: true, notes: ['Model-priced futures: priced by cost of carry from the real index level, the T-bill rate and the index ETF\'s trailing dividend yield. Not historical contract quotes.'] };
}

export function macro(sim: Simulation) {
  const view = sim.view();
  const d = view.infoAsOf;
  const list = view.seriesList().map((s) => {
    const obs = view.series(s.id, addDays(d, s.frequency === 'daily' ? -800 : -3700));
    const firsts = view.seriesFirstReleases(s.id, addDays(d, -800));
    const last = obs[obs.length - 1];
    const prev = obs[obs.length - 2];
    const lastFirst = last ? firsts.find((f) => f.period === last.period) : undefined;
    const yearAgo = last ? obs.filter((o) => o.period <= addDays(last.period, -360)).pop() : undefined;
    return {
      ...s,
      latest: last ? { period: last.period, value: last.value, availableDate: last.availableDate } : null,
      previous: prev ? { period: prev.period, value: prev.value } : null,
      firstRelease: lastFirst && lastFirst.value !== last?.value ? lastFirst.value : null,
      yoyChangePct: last && yearAgo && s.units.startsWith('index') && (s.frequency === 'monthly' || s.frequency === 'quarterly') ? r4((last.value / yearAgo.value - 1) * 100) : null,
      spark: obs.slice(-(s.frequency === 'daily' ? 260 : 36)).map((o) => o.value),
    };
  });
  const curveIds: Array<[string, number]> = [['DGS1MO', 1 / 12], ['DGS3MO', 0.25], ['DGS6MO', 0.5], ['DGS1', 1], ['DGS2', 2], ['DGS5', 5], ['DGS10', 10], ['DGS30', 30], ['SYN_TBILL3M', 0.25], ['SYN_Y2', 2], ['SYN_Y10', 10]];
  const curve = (at: ISODate) =>
    curveIds
      .map(([id, t]) => {
        const v = new PointInTimeView(view.md, at).latestValue(id);
        return v ? { tenor: t, id, value: v.value } : null;
      })
      .filter(Boolean);
  return { series: list, yieldCurve: { now: curve(view.asOf), yearAgo: curve(sim.calendar.sessionOnOrBefore(addDays(view.asOf, -365))) } };
}

export function seriesDetail(sim: Simulation, id: string, years: number) {
  const view = sim.view();
  const info = view.seriesInfo(id);
  if (!info) return null;
  const from = addDays(view.infoAsOf, -Math.round(365.25 * Math.min(Math.max(years, 1), 40)));
  return { info, latest: view.series(id, from), firstReleases: info.vintageMode === 'first_release' || info.vintageMode === 'synthetic' ? view.seriesFirstReleases(id, from) : [] };
}

export function calendar(sim: Simulation, days: number) {
  const view = sim.view();
  const start = addDays(sim.state.decisionDate, 1);
  const end = addDays(sim.state.decisionDate, Math.min(days, 120));
  const items: Array<{ date: ISODate; type: string; title: string; instrumentId?: string; seriesId?: string }> = view.calendarEvents(start, end).map((c) => ({ date: c.scheduledDate, type: c.type, title: c.title, instrumentId: c.instrumentId, seriesId: c.seriesId }));
  // Corporate announcements only for instruments the player holds or has orders in.
  const exposed = new Set<string>([...Object.keys(sim.state.positions), ...sim.state.orders.filter((o) => o.status === 'working' || o.status === 'partially_filled').map((o) => o.instrumentId)]);
  for (const a of view.announcedActions(undefined, days)) {
    if (!exposed.has(a.instrumentId)) continue;
    const inst = view.instrument(a.instrumentId);
    if (!inst) continue;
    const title = a.type === 'split' ? `${inst.symbol}: ${a.ratioTo}-for-${a.ratioFrom} split (announced)` : a.type === 'cash_dividend' ? `${inst.symbol}: ex-dividend $${a.amount} (announced)` : `${inst.symbol}: delisting (${a.type === 'delisting' ? a.reason : ''})`;
    items.push({ date: a.exDate, type: a.type, title, instrumentId: a.instrumentId });
  }
  for (const [id] of Object.entries(sim.state.positions)) {
    const dv = sim.state.derived[id];
    const exp = dv?.option?.expiry ?? dv?.future?.expiry;
    if (exp && exp >= start && exp <= end) items.push({ date: exp, type: 'expiration', title: `${dv!.instrument.symbol} expires`, instrumentId: id });
  }
  for (const p of sim.state.pendingDividends) if (p.payDate >= start && p.payDate <= end) items.push({ date: p.payDate, type: 'dividend_payment', title: `Dividend ${p.side === 'long' ? 'payment' : 'charge'}: ${sim.instrument(p.instrumentId)?.symbol} $${p.amount.toFixed(2)}`, instrumentId: p.instrumentId });
  return items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export function newsFeed(sim: Simulation, q: { days?: number; category?: string; search?: string; instrumentId?: string; provenance?: string }) {
  const view = sim.view();
  const from = addDays(view.infoAsOf, -Math.min(q.days ?? 28, 3650));
  let items = view.events(from);
  if (q.category) items = items.filter((e) => e.category === q.category);
  if (q.provenance) items = items.filter((e) => e.provenance === q.provenance);
  if (q.instrumentId) items = items.filter((e) => e.instruments.includes(q.instrumentId!));
  if (q.search) {
    const s = q.search.toLowerCase();
    items = items.filter((e) => e.title.toLowerCase().includes(s) || e.body.toLowerCase().includes(s));
  }
  items = items.sort((a, b) => (a.availableDate === b.availableDate ? b.importance - a.importance : a.availableDate < b.availableDate ? 1 : -1)).slice(0, 300);
  const thisWeek = view.events(addDays(view.infoAsOf, -6));
  return { items, coverage: thisWeek.length === 0 ? 'none' : thisWeek.length < 3 ? 'limited' : 'normal', categories: [...new Set(view.events(addDays(view.infoAsOf, -365)).map((e) => e.category))].sort() };
}

export function analytics(sim: Simulation, bench: BenchmarkRunner, md: MarketData) {
  const daily = sim.state.daily;
  const results = bench.results();
  const primary = results.find((b) => b.spec.id === 'sp500' && b.available && b.daily.length === daily.length);
  const view = sim.view();
  const lookup = (id: string) => sim.instrument(id, view);
  const start = daily[0];
  const end = daily[daily.length - 1];
  const byInst = instrumentAttribution(start, end);
  const step = Math.max(1, Math.floor(daily.length / 600));
  const sample = <T,>(arr: T[]) => arr.filter((_, i) => i % step === 0 || i === arr.length - 1);
  return {
    metrics: riskMetrics(daily, primary?.daily),
    trades: tradeStats(sim.state.fills),
    costs: costStats(sim.state.fills.filter((f) => f.source !== 'system'), daily),
    exposure: exposureStats(daily),
    predictions: predictionStats(sim.state.predictions),
    drawdown: sample(drawdowns(daily).series),
    // ret: return since the first day, for charts that compare paths from the same start.
    equity: sample(daily.map((d) => ({ date: d.date, equity: Number(d.equity), ret: sinceStart(daily, d.equity), cash: Number(d.cash), long: Number(d.longValue), short: Number(d.shortValue), options: Number(d.optionValue), gross: Number(d.grossExposure) }))),
    benchmarks: results.map((b) => ({
      id: b.spec.id,
      label: b.spec.label,
      kind: b.spec.kind,
      available: b.available,
      reason: b.reason ?? null,
      metrics: b.available && b.daily.length > 1 ? riskMetrics(b.daily) : null,
      // Your total return minus this benchmark's, over the same days.
      excessReturn: b.available && b.daily.length > 1 && daily.length > 1 ? r4(riskMetrics(daily).totalReturn - riskMetrics(b.daily).totalReturn) : null,
      series: b.available ? sample(b.daily.map((d) => ({ date: d.date, equity: Number(d.equity), ret: sinceStart(b.daily, d.equity) }))) : [],
    })),
    attribution: { instrument: groupAttribution(byInst, lookup, 'instrument'), sector: groupAttribution(byInst, lookup, 'sector'), assetClass: groupAttribution(byInst, lookup, 'assetClass') },
    allocation: allocationNow(sim),
    dataset: { synthetic: md.info().synthetic },
  };
}

/** Return from the first point of a daily series to a value (0 when the start is not positive). */
function sinceStart(daily: Array<{ equity: unknown }>, equity: unknown): number {
  const start = D(String(daily[0]?.equity ?? 0));
  return start.gt(0) ? (r4(D(String(equity)).div(start).minus(1).toNumber()) ?? 0) : 0;
}

function allocationNow(sim: Simulation) {
  const ps = positions(sim);
  const a = sim.account();
  const eq = Number(a.equity);
  const group = (key: (p: (typeof ps)[number]) => string) => {
    const m = new Map<string, number>();
    for (const p of ps) m.set(key(p), (m.get(key(p)) ?? 0) + Number(p.marketValue));
    m.set('Cash', (m.get('Cash') ?? 0) + Number(a.cash));
    return [...m.entries()].map(([k, v]) => ({ key: k, value: Math.round(v * 100) / 100, weight: eq > 0 ? v / eq : 0 })).sort((x, y) => y.value - x.value);
  };
  return {
    byAssetClass: group((p) => p.assetClass),
    bySector: group((p) => p.sector ?? (p.kind === 'option' || p.kind === 'future' ? 'Derivatives' : 'Diversified')),
    byRegion: group((p) => (sim.instrument(p.id)?.region as string) ?? 'United States'),
    long: Number(a.longValue),
    short: Number(a.shortValue),
  };
}
