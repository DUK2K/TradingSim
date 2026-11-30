/**
 * Versioned, machine-readable session logs and CSV exports.
 */
import { drawdowns, riskMetrics, tradeStats } from './analytics.js';
import type { SimulationConfig } from './config.js';
import { ENGINE_VERSION, type CommandRecord, type Simulation } from './simulation.js';
import { toJSONValue } from './serialization.js';

export const SESSION_LOG_FORMAT = 'tradingsim.session-log';
export const SESSION_LOG_VERSION = 1;

export interface SessionLogSummary {
  weeks: number;
  status: string;
  startDate: string;
  endDate: string;
  startingCapital: number;
  endingEquity: number;
  totalReturn: number;
  maxDrawdown: number;
  volatility: number | null;
  sharpe: number | null;
  trades: number;
  winRate: number | null;
  commissions: number;
  fees: number;
  implicitCosts: number;
  maxGrossLeverage: number;
  predictions: number;
  predictionAccuracy: number | null;
}

export interface SessionLog {
  format: typeof SESSION_LOG_FORMAT;
  version: number;
  engineVersion: string;
  dataset: { id: string; version: string; synthetic: boolean };
  player: { profileId?: string; name?: string };
  exportedAt: string;
  config: SimulationConfig;
  commands: CommandRecord[];
  finalStateHash: string;
  summary: SessionLogSummary;
  daily: Array<{ date: string; equity: string; cash: string; grossExposure: string; longValue: string; shortValue: string }>;
  fills: unknown[];
  orders: unknown[];
  journal: unknown[];
  predictions: unknown[];
  events: unknown[];
}

export function summarize(sim: Simulation): SessionLogSummary {
  const st = sim.state;
  const m = riskMetrics(st.daily);
  const t = tradeStats(st.fills);
  const lev = st.daily.map((d) => (Number(d.equity) > 0 ? Number(d.grossExposure) / Number(d.equity) : 0));
  const resolved = st.predictions.filter((p) => p.outcome);
  return {
    weeks: st.weekIndex,
    status: st.status,
    startDate: st.startDecisionDate,
    endDate: st.decisionDate,
    startingCapital: Number(sim.config.startingCapital),
    endingEquity: Number(st.daily[st.daily.length - 1]?.equity ?? sim.config.startingCapital),
    totalReturn: m.totalReturn,
    maxDrawdown: drawdowns(st.daily).maxDrawdown,
    volatility: m.volatility,
    sharpe: m.sharpe,
    trades: st.fills.filter((f) => f.source === 'player').length,
    winRate: t.winRate,
    commissions: st.fills.reduce((a, f) => a + Number(f.commission), 0),
    fees: st.fills.reduce((a, f) => a + Number(f.fees), 0),
    implicitCosts: st.fills.reduce((a, f) => a + Number(f.implicitCost), 0),
    maxGrossLeverage: lev.length ? Math.max(...lev) : 0,
    predictions: st.predictions.length,
    predictionAccuracy: resolved.length ? resolved.filter((p) => p.outcome!.directionCorrect).length / resolved.length : null,
  };
}

export function exportSessionLog(sim: Simulation, player: { profileId?: string; name?: string } = {}, exportedAt = new Date().toISOString()): SessionLog {
  const st = sim.state;
  const info = sim.md.info();
  return {
    format: SESSION_LOG_FORMAT,
    version: SESSION_LOG_VERSION,
    engineVersion: ENGINE_VERSION,
    dataset: { id: info.id, version: info.version, synthetic: info.synthetic },
    player,
    exportedAt,
    config: st.config,
    commands: st.commands,
    finalStateHash: sim.hash(),
    summary: summarize(sim),
    daily: st.daily.map((d) => ({ date: d.date, equity: d.equity, cash: d.cash, grossExposure: d.grossExposure, longValue: d.longValue, shortValue: d.shortValue })),
    fills: toJSONValue(st.fills) as unknown[],
    orders: toJSONValue(st.orders) as unknown[],
    journal: toJSONValue(st.journal) as unknown[],
    predictions: toJSONValue(st.predictions) as unknown[],
    events: toJSONValue(st.events) as unknown[],
  };
}

function csvCell(v: unknown): string {
  if (v === undefined || v === null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCSV(headers: string[], rows: unknown[][]): string {
  return [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n') + '\n';
}

export function transactionsCSV(sim: Simulation): string {
  const st = sim.state;
  return toCSV(
    ['date', 'fill_id', 'order_id', 'instrument_id', 'symbol', 'action', 'quantity', 'price', 'reference_price', 'notional', 'commission', 'fees', 'implicit_cost', 'realized_pnl', 'settlement_date', 'source', 'rule'],
    st.fills.map((f) => [f.date, f.id, f.orderId, f.instrumentId, sim.instrument(f.instrumentId)?.symbol ?? '', f.action, f.quantity.toString(), f.price.toString(), f.referencePrice.toString(), f.notional.toFixed(2), f.commission.toFixed(2), f.fees.toFixed(2), f.implicitCost.toFixed(2), f.realizedPnl?.toFixed(2) ?? '', f.settlementDate, f.source, f.rule]),
  );
}

export function portfolioHistoryCSV(sim: Simulation): string {
  return toCSV(
    ['date', 'equity', 'cash', 'long_value', 'short_value', 'option_value', 'receivables', 'accruals', 'gross_exposure', 'net_exposure', 'maintenance_requirement', 'buying_power', 'risk_free_rate_pct'],
    sim.state.daily.map((d) => [d.date, d.equity, d.cash, d.longValue, d.shortValue, d.optionValue, d.receivables, d.accruals, d.grossExposure, d.netExposure, d.maintenanceRequirement, d.buyingPower, d.riskFreeRate ?? '']),
  );
}

export function ledgerCSV(sim: Simulation): string {
  const rows: unknown[][] = [];
  for (const e of sim.state.ledger.entries) for (const l of e.lines) rows.push([e.date, e.id, e.kind, e.memo, l.account, l.amount.toFixed(2), l.instrumentId ?? '', e.orderId ?? '', e.fillId ?? '']);
  return toCSV(['date', 'entry_id', 'kind', 'memo', 'account', 'amount', 'instrument_id', 'order_id', 'fill_id'], rows);
}

export function statisticsCSV(sim: Simulation): string {
  const s = summarize(sim);
  return toCSV(['metric', 'value'], Object.entries(s).map(([k, v]) => [k, v]));
}
