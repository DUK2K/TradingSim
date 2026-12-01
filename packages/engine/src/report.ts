/**
 * End-of-game report. Returns, risk management and decision process are
 * evaluated separately; the optional composite score documents its method.
 */
import {
  costStats,
  drawdowns,
  exposureStats,
  groupAttribution,
  instrumentAttribution,
  riskMetrics,
  tradeStats,
  type AttributionRow,
  type CostStats,
  type ExposureStats,
  type RiskMetrics,
  type TradeStats,
} from './analytics.js';
import type { BenchmarkResult } from './benchmarks.js';
import type { ISODate } from './dates.js';
import { predictionStats, type PredictionStats } from './journal.js';
import { D } from './decimal.js';
import { ACCT, balance } from './ledger.js';
import type { Simulation } from './simulation.js';
import type { Fill, NewsEvent } from './types.js';

export interface ScoreComponent {
  name: string;
  score: number;
  weight: number;
  explanation: string;
}

export interface GameReport {
  title: string;
  from: ISODate;
  to: ISODate;
  sessions: number;
  weeks: number;
  finishReason?: string;
  startingCapital: number;
  endingEquity: number;
  /** endingEquity − startingCapital. */
  gain: number;
  performance: RiskMetrics;
  /** The benchmark the report compares against; excessReturn = your total return − its total return. */
  primaryBenchmark: { label: string; totalReturn: number; excessReturn: number } | null;
  /** excessReturn = your total return − the benchmark's. */
  benchmarks: Array<{ label: string; available: boolean; reason?: string; totalReturn: number | null; excessReturn: number | null; maxDrawdown: number | null; sharpe: number | null; volatility: number | null }>;
  trades: TradeStats;
  bestTrades: Array<{ symbol: string; date: ISODate; pnl: number }>;
  worstTrades: Array<{ symbol: string; date: ISODate; pnl: number }>;
  attribution: { instrument: AttributionRow[]; sector: AttributionRow[]; assetClass: AttributionRow[] };
  costs: CostStats;
  /** received = dividends + interest; charges = borrow fees + margin interest + dividends owed on shorts. */
  income: { dividends: number; interest: number; borrowFees: number; marginInterest: number; shortDividends: number; received: number; charges: number };
  exposure: ExposureStats;
  allocationHistory: Array<{ date: ISODate; cash: number; long: number; short: number; options: number }>;
  predictions: PredictionStats;
  journal: { entries: number; withExitPlan: number; withRisks: number; linkedTrades: number; tradesWithRationale: number; openingTrades: number };
  majorEvents: Array<{ date: ISODate; title: string; portfolioWeekChangePct: number | null; benchmarkWeekChangePct: number | null }>;
  strengths: string[];
  weaknesses: string[];
  studyTopics: string[];
  score: { components: ScoreComponent[]; total: number; disclaimer: string };
  warnings: string[];
}

export function buildReport(sim: Simulation, benchmarks: BenchmarkResult[], primaryBenchmarkId?: string): GameReport {
  const st = sim.state;
  const view = sim.view();
  const daily = st.daily;
  const primary = benchmarks.find((b) => b.spec.id === primaryBenchmarkId && b.available) ?? benchmarks.find((b) => b.available && b.spec.kind === 'buy_and_hold');
  const perf = riskMetrics(daily, primary && primary.daily.length === daily.length ? primary.daily : undefined);
  const lookup = (id: string) => sim.instrument(id, view);
  const playerFills = st.fills.filter((f) => f.source === 'player' || f.source === 'system' || f.source === 'liquidation' || f.source === 'drip');
  const trades = tradeStats(playerFills);
  const closes = playerFills.filter((f) => (f.action === 'sell' || f.action === 'cover') && f.realizedPnl !== undefined);
  const tradeRow = (f: Fill) => ({ symbol: lookup(f.instrumentId)?.symbol ?? f.instrumentId, date: f.date, pnl: Math.round((Number(f.realizedPnl) - Number(f.commission) - Number(f.fees)) * 100) / 100 });
  const sortedTrades = closes.map(tradeRow).sort((a, b) => b.pnl - a.pnl);
  const end = daily[daily.length - 1];
  const start = daily[0];
  const byInst = instrumentAttribution(start, end);
  const L = st.ledger;
  const income = {
    dividends: -Number(balance(L, ACCT.dividends)),
    interest: -Number(balance(L, ACCT.interest)),
    borrowFees: Number(balance(L, ACCT.borrow)),
    marginInterest: Number(balance(L, ACCT.marginInterest)),
    shortDividends: Number(balance(L, ACCT.shortDividends)),
    received: balance(L, ACCT.dividends).plus(balance(L, ACCT.interest)).negated().toNumber(),
    charges: balance(L, ACCT.borrow).plus(balance(L, ACCT.marginInterest)).plus(balance(L, ACCT.shortDividends)).toNumber(),
  };
  const costs = costStats(st.fills.filter((f) => f.source !== 'system'), daily);
  const exposure = exposureStats(daily);
  const step = Math.max(1, Math.floor(daily.length / 120));
  const allocationHistory = daily
    .filter((_, i) => i % step === 0 || i === daily.length - 1)
    .map((d) => ({ date: d.date, cash: Number(d.cash), long: Number(d.longValue), short: Number(d.shortValue), options: Number(d.optionValue) }));
  const preds = predictionStats(st.predictions);
  const opening = st.fills.filter((f) => f.source === 'player' && (f.action === 'buy' || f.action === 'short'));
  const linked = new Set(st.journal.flatMap((j) => j.linkedOrderIds ?? []));
  const instrumentsWithNotes = new Set(st.journal.map((j) => j.instrumentId).filter(Boolean));
  const tradesWithRationale = opening.filter((f) => linked.has(f.orderId) || instrumentsWithNotes.has(f.instrumentId)).length;
  const journal = {
    entries: st.journal.length,
    withExitPlan: st.journal.filter((j) => j.exitPlan && j.exitPlan.trim()).length,
    withRisks: st.journal.filter((j) => j.risks && j.risks.trim()).length,
    linkedTrades: linked.size,
    tradesWithRationale,
    openingTrades: opening.length,
  };

  // Exposure to major events (importance 3) during the game.
  const major: NewsEvent[] = view.events(st.startDecisionDate).filter((e) => e.importance === 3);
  const weekOf = (date: ISODate) => st.weeks.find((w) => date > w.fromDecision && date <= w.toDecision);
  // When there are many, keep the 25 that coincided with the largest benchmark moves, in date order.
  const majorEventsAll = major.map((e) => {
    const w = weekOf(e.availableDate);
    const pct = (arr: typeof daily | undefined) => {
      if (!w || !arr || !arr.length) return null;
      const s = arr[w.dailyRange[0] - 1];
      const t = arr[w.dailyRange[1] - 1];
      return s && t ? (Number(t.equity) / Number(s.equity) - 1) * 100 : null;
    };
    return { date: e.availableDate, title: e.title, portfolioWeekChangePct: pct(daily), benchmarkWeekChangePct: pct(primary?.daily) };
  });
  const majorEvents = (majorEventsAll.length > 25
    ? [...majorEventsAll].sort((a, b) => Math.abs(b.benchmarkWeekChangePct ?? b.portfolioWeekChangePct ?? 0) - Math.abs(a.benchmarkWeekChangePct ?? a.portfolioWeekChangePct ?? 0)).slice(0, 25)
    : majorEventsAll
  ).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const benchRows = benchmarks.map((b) => {
    if (!b.available || b.daily.length < 2) return { label: b.spec.label, available: false, reason: b.reason, totalReturn: null, excessReturn: null, maxDrawdown: null, sharpe: null, volatility: null };
    const m = riskMetrics(b.daily);
    return { label: b.spec.label, available: true, totalReturn: m.totalReturn, excessReturn: perf.totalReturn - m.totalReturn, maxDrawdown: m.maxDrawdown, sharpe: m.sharpe, volatility: m.volatility };
  });

  // Strengths and weaknesses: observations about process and risk, not about luck.
  const strengths: string[] = [];
  const weaknesses: string[] = [];
  const studyTopics = new Set<string>();
  const benchDD = primary ? drawdowns(primary.daily).maxDrawdown : null;
  if (benchDD !== null && perf.maxDrawdown > benchDD * 0.75) strengths.push(`Kept the maximum drawdown (${(perf.maxDrawdown * 100).toFixed(1)} %) well inside the benchmark's (${(benchDD * 100).toFixed(1)} %).`);
  if (benchDD !== null && perf.maxDrawdown < benchDD * 1.25 && perf.maxDrawdown < -0.1) {
    weaknesses.push(`Drawdowns were deeper than the benchmark's (${(perf.maxDrawdown * 100).toFixed(1)} % vs ${(benchDD * 100).toFixed(1)} %).`);
    studyTopics.add('Position sizing and drawdown control');
  }
  if (exposure.averageHHI > 0.3) {
    weaknesses.push('The portfolio was often concentrated in very few positions.');
    studyTopics.add('Diversification and correlation');
  } else if (exposure.averageHHI > 0 && exposure.averageHHI < 0.15) strengths.push('Positions were generally diversified.');
  if (exposure.maxGrossLeverage > 1.5) {
    weaknesses.push(`Gross leverage reached ${exposure.maxGrossLeverage.toFixed(2)}×.`);
    studyTopics.add('Leverage and margin');
  }
  if (st.events.some((e) => e.type === 'margin_call')) {
    weaknesses.push('The account received at least one margin call.');
    studyTopics.add('Maintenance margin and forced liquidation');
  }
  if (costs.total > 0 && end && Number(end.equity) > 0 && costs.total / Number(start.equity) > 0.02) {
    weaknesses.push(`Trading costs were ${((costs.total / Number(start.equity)) * 100).toFixed(1)} % of starting capital.`);
    studyTopics.add('Transaction costs and turnover');
  }
  if (journal.openingTrades > 0 && journal.tradesWithRationale / journal.openingTrades >= 0.6) strengths.push('Most opening trades were documented in the journal.');
  else if (journal.openingTrades >= 3) {
    weaknesses.push('Few trades had a written rationale, which makes it hard to learn from outcomes.');
    studyTopics.add('Building an investment thesis');
  }
  if (preds.resolved >= 5 && preds.meanBrier !== null) {
    if (preds.meanBrier < 0.2) strengths.push(`Predictions were reasonably calibrated (mean Brier score ${preds.meanBrier.toFixed(3)}; 0.25 is a coin flip at 50 %).`);
    else {
      weaknesses.push(`Prediction confidence was poorly calibrated (mean Brier score ${preds.meanBrier.toFixed(3)}).`);
      studyTopics.add('Forecast calibration and overconfidence');
    }
  }
  if (st.goodFaithViolations > 0) {
    weaknesses.push(`${st.goodFaithViolations} good-faith violation(s) in the cash account.`);
    studyTopics.add('Trade settlement');
  }
  if (trades.closedTrades >= 10 && trades.winRate !== null && trades.averageLoss !== null && trades.averageWin !== null && Math.abs(trades.averageLoss) > trades.averageWin * 1.5) {
    weaknesses.push('Average losing trades were much larger than average winners.');
    studyTopics.add('Exit discipline and the disposition effect');
  }
  if (studyTopics.size === 0) studyTopics.add('Risk-adjusted performance measurement');

  // Transparent composite (educational only).
  const clamp = (x: number) => Math.max(0, Math.min(100, x));
  const relRet = primary ? perf.totalReturn - riskMetrics(primary.daily).totalReturn : 0;
  const components: ScoreComponent[] = [
    {
      name: 'Risk management',
      weight: 0.35,
      score: clamp(100 + perf.maxDrawdown * 200 - Math.max(0, exposure.maxGrossLeverage - 1) * 40 - (st.events.some((e) => e.type === 'margin_call') ? 25 : 0)),
      explanation: '100, minus 2 points per 1 % of maximum drawdown, minus 40 points per 1× gross leverage above 1×, minus 25 for any margin call.',
    },
    {
      name: 'Decision process',
      weight: 0.3,
      score: clamp((journal.openingTrades ? (journal.tradesWithRationale / journal.openingTrades) * 60 : 30) + (preds.meanBrier !== null ? (0.25 - preds.meanBrier) * 160 + 20 : 0)),
      explanation: 'Up to 60 points for the share of opening trades with a journal rationale, plus calibration credit from predictions (Brier score below 0.25 earns points).',
    },
    {
      name: 'Cost efficiency',
      weight: 0.15,
      score: clamp(100 - (start ? (costs.total / Number(start.equity)) * 100 * 20 : 0)),
      explanation: '100, minus 20 points per 1 % of starting capital spent on commissions, fees, spreads and slippage.',
    },
    {
      name: 'Return vs. benchmark',
      weight: 0.2,
      score: clamp(50 + relRet * 250),
      explanation: '50 for matching the primary benchmark, ±2.5 points per percentage point of out- or under-performance.',
    },
  ];
  const total = Math.round(components.reduce((a, c) => a + c.score * c.weight, 0));
  return {
    title: sim.config.title,
    from: st.startDecisionDate,
    to: st.decisionDate,
    sessions: Math.max(0, daily.length - 1),
    weeks: st.weekIndex,
    finishReason: st.finishReason,
    startingCapital: Number(sim.config.startingCapital),
    endingEquity: end ? Number(end.equity) : Number(sim.config.startingCapital),
    gain: end ? D(end.equity).minus(sim.config.startingCapital).toNumber() : 0,
    performance: perf,
    primaryBenchmark: primary ? { label: primary.spec.label, totalReturn: riskMetrics(primary.daily).totalReturn, excessReturn: relRet } : null,
    benchmarks: benchRows,
    trades,
    bestTrades: sortedTrades.filter((t) => t.pnl > 0).slice(0, 5),
    worstTrades: sortedTrades.filter((t) => t.pnl < 0).reverse().slice(0, 5),
    attribution: {
      instrument: groupAttribution(byInst, lookup, 'instrument'),
      sector: groupAttribution(byInst, lookup, 'sector'),
      assetClass: groupAttribution(byInst, lookup, 'assetClass'),
    },
    costs,
    income,
    exposure,
    allocationHistory,
    predictions: preds,
    journal,
    majorEvents,
    strengths,
    weaknesses,
    studyTopics: [...studyTopics],
    score: {
      components: components.map((c) => ({ ...c, score: Math.round(c.score) })),
      total,
      disclaimer: 'This educational score summarises behaviour in one simulated period using the formula shown. It is not a measure of real-world investment skill: a single historical path contains a large element of luck.',
    },
    warnings: [...perf.warnings, ...(trades.closedTrades === 0 ? ['No positions were closed, so trade statistics (win rate, best and worst trades) are not available.'] : trades.smallSample ? ['Fewer than 10 closed trades: trade statistics are a small sample.'] : [])],
  };
}
