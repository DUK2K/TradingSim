/**
 * Synthetic equity options: pricing models, volatility model, chain
 * generation and payoff analysis. See SIMULATION_RULES.md §10.
 * All option prices produced here are MODEL prices, never historical quotes.
 */
import type { TradingCalendar } from './calendar.js';
import { addDays, diffDays, type ISODate, month as monthOf, year as yearOf } from './dates.js';
import type { Bar } from './types.js';

export type OptionRight = 'C' | 'P';

export interface OptionSpec {
  underlyingId: string;
  expiry: ISODate;
  right: OptionRight;
  strike: number;
  multiplier: number;
}

export function optionId(s: Pick<OptionSpec, 'underlyingId' | 'expiry' | 'right' | 'strike'>): string {
  return `OPT|${s.underlyingId}|${s.expiry}|${s.right}|${s.strike}`;
}

export function parseOptionId(id: string): Omit<OptionSpec, 'multiplier'> | null {
  const p = id.split('|');
  if (p.length !== 5 || p[0] !== 'OPT') return null;
  const strike = Number(p[4]);
  if (!Number.isFinite(strike) || (p[3] !== 'C' && p[3] !== 'P')) return null;
  return { underlyingId: p[1], expiry: p[2], right: p[3] as OptionRight, strike };
}

export function optionSymbol(s: OptionSpec, underlyingSymbol: string): string {
  return `${underlyingSymbol} ${s.expiry} ${s.strike} ${s.right === 'C' ? 'Call' : 'Put'}`;
}

// ---------------------------------------------------------------------------
// Normal distribution
// ---------------------------------------------------------------------------

export function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

/** Cumulative normal via the complementary error function (Numerical Recipes erfc). */
export function normCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * z);
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  const erfc = r;
  return x >= 0 ? 1 - 0.5 * erfc : 0.5 * erfc;
}

export interface Greeks {
  price: number;
  delta: number;
  gamma: number;
  /** Per calendar day. */
  theta: number;
  /** Per 1 vol point (0.01). */
  vega: number;
  /** Per 1 % rate change. */
  rho: number;
}

export interface PricingInputs {
  S: number;
  K: number;
  /** Years to expiry. */
  T: number;
  /** Continuously compounded risk-free rate. */
  r: number;
  /** Continuous dividend yield. */
  q: number;
  sigma: number;
  right: OptionRight;
}

export function intrinsic(S: number, K: number, right: OptionRight): number {
  return right === 'C' ? Math.max(0, S - K) : Math.max(0, K - S);
}

/** Black–Scholes–Merton European price and Greeks. */
export function bsm(p: PricingInputs): Greeks {
  const { S, K, T, r, q, sigma, right } = p;
  if (T <= 0 || sigma <= 0) {
    const v = intrinsic(S, K, right);
    const itm = v > 0;
    return { price: v, delta: itm ? (right === 'C' ? 1 : -1) : 0, gamma: 0, theta: 0, vega: 0, rho: 0 };
  }
  const sq = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r - q + 0.5 * sigma * sigma) * T) / (sigma * sq);
  const d2 = d1 - sigma * sq;
  const dq = Math.exp(-q * T);
  const dr = Math.exp(-r * T);
  const gamma = (dq * normPdf(d1)) / (S * sigma * sq);
  const vega = (S * dq * normPdf(d1) * sq) / 100;
  if (right === 'C') {
    const price = S * dq * normCdf(d1) - K * dr * normCdf(d2);
    const theta = (-(S * dq * normPdf(d1) * sigma) / (2 * sq) - r * K * dr * normCdf(d2) + q * S * dq * normCdf(d1)) / 365;
    return { price, delta: dq * normCdf(d1), gamma, theta, vega, rho: (K * T * dr * normCdf(d2)) / 100 };
  }
  const price = K * dr * normCdf(-d2) - S * dq * normCdf(-d1);
  const theta = (-(S * dq * normPdf(d1) * sigma) / (2 * sq) + r * K * dr * normCdf(-d2) - q * S * dq * normCdf(-d1)) / 365;
  return { price, delta: -dq * normCdf(-d1), gamma, theta, vega, rho: (-K * T * dr * normCdf(-d2)) / 100 };
}

/** Cox–Ross–Rubinstein binomial tree for American options. */
export function crrAmerican(p: PricingInputs, steps = 200): number {
  const { S, K, T, r, q, sigma, right } = p;
  if (T <= 0 || sigma <= 0) return intrinsic(S, K, right);
  const n = Math.max(10, steps);
  const dt = T / n;
  const u = Math.exp(sigma * Math.sqrt(dt));
  const d = 1 / u;
  const a = Math.exp((r - q) * dt);
  let pu = (a - d) / (u - d);
  pu = Math.min(1, Math.max(0, pu));
  const disc = Math.exp(-r * dt);
  const values = new Float64Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const st = S * Math.pow(u, n - 2 * i);
    values[i] = intrinsic(st, K, right);
  }
  for (let step = n - 1; step >= 0; step--) {
    for (let i = 0; i <= step; i++) {
      const cont = disc * (pu * values[i] + (1 - pu) * values[i + 1]);
      const st = S * Math.pow(u, step - 2 * i);
      values[i] = Math.max(cont, intrinsic(st, K, right));
    }
  }
  return values[0];
}

/** American price with Greeks by finite differences on the CRR tree. */
export function americanGreeks(p: PricingInputs, steps = 200): Greeks {
  const price = crrAmerican(p, steps);
  if (p.T <= 0) {
    const g = bsm(p);
    return { ...g, price };
  }
  const hS = p.S * 0.01;
  const up = crrAmerican({ ...p, S: p.S + hS }, steps);
  const dn = crrAmerican({ ...p, S: p.S - hS }, steps);
  const delta = (up - dn) / (2 * hS);
  const gamma = (up - 2 * price + dn) / (hS * hS);
  const dayT = 1 / 365;
  const later = crrAmerican({ ...p, T: Math.max(0, p.T - dayT) }, steps);
  const theta = later - price;
  const vega = (crrAmerican({ ...p, sigma: p.sigma + 0.01 }, steps) - crrAmerican({ ...p, sigma: Math.max(0.0001, p.sigma - 0.01) }, steps)) / 2;
  const rho = (crrAmerican({ ...p, r: p.r + 0.01 }, steps) - crrAmerican({ ...p, r: p.r - 0.01 }, steps)) / 2;
  return { price, delta, gamma, theta, vega, rho };
}

// ---------------------------------------------------------------------------
// Volatility model (documented in SIMULATION_RULES.md §10)
// ---------------------------------------------------------------------------

export function realizedVol(bars: Bar[], window: number): number | undefined {
  if (bars.length < window + 1) return undefined;
  const slice = bars.slice(-window - 1);
  const rets: number[] = [];
  for (let i = 1; i < slice.length; i++) rets.push(Math.log(slice[i].close / slice[i - 1].close));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const v = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(v * 252);
}

export interface VolModelInput {
  bars: Bar[]; // closes up to the pricing date (no later)
  vix?: number; // VIX level in vol points, if available and relevant
  isIndexProduct: boolean;
}

export function atmVol(input: VolModelInput): number {
  const rv20 = realizedVol(input.bars, 20);
  const rv60 = realizedVol(input.bars, 60);
  const rv = Math.max(rv20 ?? 0, rv60 ?? 0) || 0.3;
  let sigma = rv * 1.1;
  if (input.isIndexProduct && input.vix && input.vix > 0) sigma = 0.5 * sigma + 0.5 * (input.vix / 100);
  return Math.min(3, Math.max(0.05, sigma));
}

export function skewedVol(sigmaAtm: number, S: number, K: number): number {
  const v = sigmaAtm * (1 - 0.6 * Math.log(K / S));
  return Math.min(2.5 * sigmaAtm, Math.max(0.5 * sigmaAtm, v));
}

/** Trailing 12-month dividend yield (continuous approximation). */
export function trailingDividendYield(dividends: Array<{ exDate: ISODate; amount: number }>, asOf: ISODate, spot: number): number {
  if (spot <= 0) return 0;
  const from = addDays(asOf, -365);
  const sum = dividends.filter((d) => d.exDate > from && d.exDate <= asOf).reduce((a, d) => a + d.amount, 0);
  return Math.min(0.2, sum / spot);
}

// ---------------------------------------------------------------------------
// Chains
// ---------------------------------------------------------------------------

export function strikeIncrement(S: number): number {
  if (S < 5) return 0.5;
  if (S < 25) return 1;
  if (S < 100) return 2.5;
  if (S < 250) return 5;
  if (S < 1000) return 10;
  return 25;
}

export function strikeGrid(S: number, width = 0.3): number[] {
  const inc = strikeIncrement(S);
  const lo = Math.max(inc, Math.floor((S * (1 - width)) / inc) * inc);
  const hi = Math.ceil((S * (1 + width)) / inc) * inc;
  const out: number[] = [];
  for (let k = lo; k <= hi + 1e-9; k += inc) out.push(Math.round(k * 100) / 100);
  return out;
}

/** Next three monthly expirations plus the next two quarterly (Mar/Jun/Sep/Dec) beyond them. */
export function listExpirations(cal: TradingCalendar, asOf: ISODate): ISODate[] {
  const out: ISODate[] = [];
  let y = yearOf(asOf);
  let m = monthOf(asOf);
  // Need at least 2 sessions to expiry to be listed for trading.
  while (out.length < 3) {
    const e = cal.monthlyExpiration(y, m);
    if (diffDays(e, asOf) >= 3) out.push(e);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  let quarterly = 0;
  while (quarterly < 2) {
    if (m % 3 === 0) {
      out.push(cal.monthlyExpiration(y, m));
      quarterly++;
    }
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

export function yearsToExpiry(expiry: ISODate, date: ISODate, point: 'open' | 'close'): number {
  const days = diffDays(expiry, date) + (point === 'open' ? 0.25 : 0);
  return Math.max(0, days) / 365;
}

// ---------------------------------------------------------------------------
// Payoff analysis
// ---------------------------------------------------------------------------

export interface PayoffLeg {
  kind: 'option' | 'stock';
  right?: OptionRight;
  strike?: number;
  /** Signed quantity in contracts (options) or shares (stock). */
  quantity: number;
  /** Price paid (positive) or received (negative) per unit, before multiplier. */
  entryPrice: number;
  multiplier: number;
}

export interface PayoffAnalysis {
  points: Array<{ price: number; pnl: number }>;
  maxProfit: number | 'unlimited';
  maxLoss: number | 'unlimited';
  breakevens: number[];
}

export function payoffAt(legs: PayoffLeg[], S: number): number {
  let pnl = 0;
  for (const l of legs) {
    const value = l.kind === 'stock' ? S : intrinsic(S, l.strike!, l.right!);
    pnl += (value - l.entryPrice) * l.quantity * l.multiplier;
  }
  return pnl;
}

export function analyzePayoff(legs: PayoffLeg[], spot: number): PayoffAnalysis {
  const strikes = legs.filter((l) => l.kind === 'option').map((l) => l.strike!);
  const hi = Math.max(spot, ...strikes, 1) * 2;
  const n = 200;
  const points: Array<{ price: number; pnl: number }> = [];
  for (let i = 0; i <= n; i++) {
    const S = (hi * i) / n;
    points.push({ price: Math.round(S * 100) / 100, pnl: Math.round(payoffAt(legs, S) * 100) / 100 });
  }
  // Slope beyond the highest strike decides unlimited upside/downside.
  const slopeHigh = legs.reduce((s, l) => {
    if (l.kind === 'stock') return s + l.quantity * l.multiplier;
    return l.right === 'C' ? s + l.quantity * l.multiplier : s;
  }, 0);
  const candidates = [0, ...strikes, hi].map((S) => payoffAt(legs, S));
  let maxProfit: number | 'unlimited' = Math.max(...candidates);
  let maxLoss: number | 'unlimited' = Math.min(...candidates);
  if (slopeHigh > 1e-9) maxProfit = 'unlimited';
  if (slopeHigh < -1e-9) maxLoss = 'unlimited';
  const breakevens: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if ((a.pnl <= 0 && b.pnl > 0) || (a.pnl >= 0 && b.pnl < 0)) {
      const x = a.price + ((0 - a.pnl) * (b.price - a.price)) / (b.pnl - a.pnl || 1);
      breakevens.push(Math.round(x * 100) / 100);
    }
  }
  return {
    points,
    maxProfit: typeof maxProfit === 'number' ? Math.round(maxProfit * 100) / 100 : maxProfit,
    maxLoss: typeof maxLoss === 'number' ? Math.round(maxLoss * 100) / 100 : maxLoss,
    breakevens,
  };
}

export function moneyness(S: number, K: number, right: OptionRight): 'ITM' | 'ATM' | 'OTM' {
  if (Math.abs(S - K) / S < 0.01) return 'ATM';
  if (right === 'C') return S > K ? 'ITM' : 'OTM';
  return S < K ? 'ITM' : 'OTM';
}
