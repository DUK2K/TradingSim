/**
 * Performance analytics. Definitions follow SIMULATION_RULES.md §13.
 * Analytics use JS numbers (they are statistics, not accounting).
 */
import { diffDays, type ISODate } from './dates.js';
import type { DailySnapshot, Fill, Instrument } from './types.js';

export interface ReturnPoint {
  date: ISODate;
  equity: number;
  ret: number;
  rf: number;
}

export function returnSeries(daily: DailySnapshot[]): ReturnPoint[] {
  const out: ReturnPoint[] = [];
  for (let i = 1; i < daily.length; i++) {
    const prev = Number(daily[i - 1].equity);
    const cur = Number(daily[i].equity);
    const days = diffDays(daily[i].date, daily[i - 1].date);
    const rfAnnual = (daily[i - 1].riskFreeRate ?? 0) / 100;
    out.push({ date: daily[i].date, equity: cur, ret: prev > 0 ? cur / prev - 1 : 0, rf: (rfAnnual * days) / 365 });
  }
  return out;
}

/** Minimum sessions (about one year) before returns are annualised. */
export const MIN_ANNUAL = 240;
/** Annualised volatility of excess returns below which risk-adjusted ratios are withheld (0.5 %). */
export const MIN_RATIO_VOL = 0.005;

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
function sd(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

export interface DrawdownInfo {
  maxDrawdown: number;
  peakDate?: ISODate;
  troughDate?: ISODate;
  recoveryDate?: ISODate;
  series: Array<{ date: ISODate; drawdown: number }>;
}

export function drawdowns(daily: DailySnapshot[]): DrawdownInfo {
  let peak = -Infinity;
  let peakDate: ISODate | undefined;
  let max = 0;
  let info: DrawdownInfo = { maxDrawdown: 0, series: [] };
  let curPeakDate: ISODate | undefined;
  for (const d of daily) {
    const e = Number(d.equity);
    if (e > peak) {
      peak = e;
      curPeakDate = d.date;
    }
    const dd = peak > 0 ? e / peak - 1 : 0;
    info.series.push({ date: d.date, drawdown: dd });
    if (dd < max) {
      max = dd;
      peakDate = curPeakDate;
      info = { ...info, maxDrawdown: dd, peakDate, troughDate: d.date, recoveryDate: undefined };
    }
  }
  if (info.troughDate && info.peakDate) {
    const peakEq = Number(daily.find((d) => d.date === info.peakDate)!.equity);
    const rec = daily.find((d) => d.date > info.troughDate! && Number(d.equity) >= peakEq);
    if (rec) info.recoveryDate = rec.date;
  }
  return info;
}

export interface TradeStats {
  closedTrades: number;
  wins: number;
  losses: number;
  winRate: number | null;
  profitFactor: number | null;
  averageWin: number | null;
  averageLoss: number | null;
  largestWin: number | null;
  largestLoss: number | null;
  smallSample: boolean;
}

export function tradeStats(fills: Fill[]): TradeStats {
  const closes = fills.filter((f) => (f.action === 'sell' || f.action === 'cover') && f.realizedPnl !== undefined && f.source !== 'benchmark');
  const pnls = closes.map((f) => Number(f.realizedPnl) - Number(f.commission) - Number(f.fees));
  const wins = pnls.filter((p) => p > 0);
  const losses = pnls.filter((p) => p < 0);
  const grossWin = wins.reduce((a, b) => a + b, 0);
  const grossLoss = -losses.reduce((a, b) => a + b, 0);
  return {
    closedTrades: pnls.length,
    wins: wins.length,
    losses: losses.length,
    winRate: pnls.length ? wins.length / pnls.length : null,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : wins.length ? null : null,
    averageWin: wins.length ? grossWin / wins.length : null,
    averageLoss: losses.length ? -grossLoss / losses.length : null,
    largestWin: wins.length ? Math.max(...wins) : null,
    largestLoss: losses.length ? Math.min(...losses) : null,
    smallSample: pnls.length < 10,
  };
}

export interface RiskMetrics {
  sessions: number;
  totalReturn: number;
  annualizedReturn: number | null;
  volatility: number | null;
  sharpe: number | null;
  sortino: number | null;
  calmar: number | null;
  maxDrawdown: number;
  beta: number | null;
  alpha: number | null;
  correlation: number | null;
  trackingError: number | null;
  warnings: string[];
}

export function riskMetrics(daily: DailySnapshot[], benchmark?: DailySnapshot[]): RiskMetrics {
  const rs = returnSeries(daily);
  const n = rs.length;
  const start = daily.length ? Number(daily[0].equity) : 0;
  const end = daily.length ? Number(daily[daily.length - 1].equity) : 0;
  const totalReturn = start > 0 ? end / start - 1 : 0;
  const warnings: string[] = [];
  const annualizedReturn = n >= MIN_ANNUAL ? Math.pow(1 + totalReturn, 252 / n) - 1 : null;
  if (n < MIN_ANNUAL) warnings.push(`Only ${n} sessions: returns are not annualised (needs about a year, ${MIN_ANNUAL}+ sessions).`);
  const rets = rs.map((r) => r.ret);
  const excess = rs.map((r) => r.ret - r.rf);
  const volatility = n >= 20 ? sd(rets) * Math.sqrt(252) : null;
  if (n < 20) warnings.push('Fewer than 20 sessions: volatility and risk-adjusted ratios are not shown.');
  const sdEx = sd(excess);
  // Near-riskless series (cash, T-bills) have almost no volatility: the ratio is noise, not information.
  const meaningful = n >= 20 && sdEx * Math.sqrt(252) >= MIN_RATIO_VOL;
  if (n >= 20 && !meaningful) warnings.push('Volatility is close to zero, so Sharpe and Sortino ratios are not meaningful and are not shown.');
  const sharpe = meaningful && sdEx > 0 ? (mean(excess) / sdEx) * Math.sqrt(252) : null;
  const downside = Math.sqrt(mean(excess.map((x) => Math.min(0, x) ** 2)));
  const sortino = meaningful && downside > 0 ? (mean(excess) / downside) * Math.sqrt(252) : null;
  const dd = drawdowns(daily);
  const calmar = annualizedReturn !== null && dd.maxDrawdown < 0 ? annualizedReturn / Math.abs(dd.maxDrawdown) : null;
  if (n >= 20 && n < 60) warnings.push('Fewer than 60 sessions: Sharpe and Sortino ratios are very noisy.');
  let beta: number | null = null;
  let alpha: number | null = null;
  let correlation: number | null = null;
  let trackingError: number | null = null;
  if (benchmark && benchmark.length === daily.length && n >= 60) {
    const bs = returnSeries(benchmark);
    const x = bs.map((b, i) => b.ret - rs[i].rf);
    const y = excess;
    const mx = mean(x);
    const my = mean(y);
    let cov = 0;
    let vx = 0;
    let vy = 0;
    for (let i = 0; i < n; i++) {
      cov += (x[i] - mx) * (y[i] - my);
      vx += (x[i] - mx) ** 2;
      vy += (y[i] - my) ** 2;
    }
    if (vx > 0) {
      beta = cov / vx;
      alpha = (my - beta * mx) * 252;
      correlation = vy > 0 ? cov / Math.sqrt(vx * vy) : null;
      trackingError = sd(rets.map((r, i) => r - bs[i].ret)) * Math.sqrt(252);
    }
  } else if (benchmark && n < 60) {
    warnings.push('Beta and alpha need at least 60 sessions.');
  }
  return { sessions: n, totalReturn, annualizedReturn, volatility, sharpe, sortino, calmar, maxDrawdown: dd.maxDrawdown, beta, alpha, correlation, trackingError, warnings };
}

export interface ExposureStats {
  averageCashWeight: number;
  averageGrossLeverage: number;
  maxGrossLeverage: number;
  latestHHI: number;
  latestMaxWeight: number;
  averageHHI: number;
}

export function exposureStats(daily: DailySnapshot[]): ExposureStats {
  if (!daily.length) return { averageCashWeight: 1, averageGrossLeverage: 0, maxGrossLeverage: 0, latestHHI: 0, latestMaxWeight: 0, averageHHI: 0 };
  const cashW: number[] = [];
  const lev: number[] = [];
  const hhis: number[] = [];
  let lastHHI = 0;
  let lastMax = 0;
  for (const d of daily) {
    const eq = Number(d.equity);
    if (eq <= 0) continue;
    cashW.push(Number(d.cash) / eq);
    lev.push(Number(d.grossExposure) / eq);
    const weights = d.marks.filter((m) => m.quantity !== '0').map((m) => Math.abs(Number(m.marketValue)) / eq);
    const hhi = weights.reduce((a, w) => a + w * w, 0);
    hhis.push(hhi);
    lastHHI = hhi;
    lastMax = weights.length ? Math.max(...weights) : 0;
  }
  return {
    averageCashWeight: mean(cashW),
    averageGrossLeverage: mean(lev),
    maxGrossLeverage: lev.length ? Math.max(...lev) : 0,
    latestHHI: lastHHI,
    latestMaxWeight: lastMax,
    averageHHI: mean(hhis),
  };
}

export interface CostStats {
  commissions: number;
  fees: number;
  implicit: number;
  total: number;
  /** total as a share of the equity on the first day (null when that is not positive). */
  totalPctOfStart: number | null;
  turnover: number | null;
  tradeCount: number;
}

export function costStats(fills: Fill[], daily: DailySnapshot[]): CostStats {
  const player = fills.filter((f) => f.source !== 'system');
  const commissions = player.reduce((a, f) => a + Number(f.commission), 0);
  const fees = player.reduce((a, f) => a + Number(f.fees), 0);
  const implicit = player.reduce((a, f) => a + Number(f.implicitCost), 0);
  const traded = player.reduce((a, f) => a + Math.abs(Number(f.notional)), 0);
  const avgEq = daily.length ? mean(daily.map((d) => Number(d.equity))) : 0;
  const years = daily.length > 1 ? (daily.length - 1) / 252 : 0;
  const turnover = avgEq > 0 && years > 0 ? traded / 2 / avgEq / Math.max(years, 1 / 52) : null;
  const total = commissions + fees + implicit;
  const startEq = daily.length ? Number(daily[0].equity) : 0;
  return { commissions, fees, implicit, total, totalPctOfStart: startEq > 0 ? total / startEq : null, turnover, tradeCount: player.length };
}

export interface AttributionRow {
  key: string;
  label: string;
  pnl: number;
}

/** P&L by instrument over [from, to] using marks: ΔMV + Δ(cumulative cash flow). */
export function instrumentAttribution(start: DailySnapshot | undefined, end: DailySnapshot): Map<string, number> {
  const out = new Map<string, number>();
  const get = (s: DailySnapshot | undefined, id: string) => {
    const m = s?.marks.find((x) => x.instrumentId === id);
    return m ? Number(m.marketValue) + Number(m.cumulativeCashFlow) : 0;
  };
  const ids = new Set<string>([...(start?.marks.map((m) => m.instrumentId) ?? []), ...end.marks.map((m) => m.instrumentId)]);
  for (const id of ids) {
    const v = get(end, id) - get(start, id);
    if (Math.abs(v) >= 0.005) out.set(id, v);
  }
  return out;
}

export function groupAttribution(
  byInstrument: Map<string, number>,
  lookup: (id: string) => Pick<Instrument, 'symbol' | 'sector' | 'assetClass' | 'kind'> | undefined,
  by: 'instrument' | 'sector' | 'assetClass',
): AttributionRow[] {
  const groups = new Map<string, number>();
  for (const [id, pnl] of byInstrument) {
    const inst = lookup(id);
    let key: string;
    if (id === '$cash') key = by === 'instrument' ? 'Cash interest' : 'Cash';
    else if (by === 'instrument') key = inst?.symbol ?? id;
    else if (by === 'sector') key = inst?.sector ?? (inst?.kind === 'option' || inst?.kind === 'future' ? 'Derivatives' : inst?.assetClass === 'equity' ? 'Diversified equity' : labelAssetClass(inst?.assetClass));
    else key = labelAssetClass(inst?.assetClass);
    groups.set(key, (groups.get(key) ?? 0) + pnl);
  }
  return [...groups.entries()].map(([key, pnl]) => ({ key, label: key, pnl })).sort((a, b) => b.pnl - a.pnl);
}

export function labelAssetClass(a: string | undefined): string {
  switch (a) {
    case 'equity':
      return 'Equities';
    case 'fixed_income':
      return 'Fixed income';
    case 'commodity':
      return 'Commodities';
    case 'real_estate':
      return 'Real estate';
    case 'cash':
      return 'Cash & money market';
    case 'currency':
      return 'Currencies';
    case 'multi_asset':
      return 'Multi-asset';
    case 'derivative':
      return 'Derivatives';
    default:
      return 'Other';
  }
}
