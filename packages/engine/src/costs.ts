/**
 * Transaction cost and liquidity models. See SIMULATION_RULES.md §4.3.
 */
import { D, Decimal, ZERO, dmax, dmin, money } from './decimal.js';
import type { ISODate } from './dates.js';
import type { Bar, InstrumentKind, OrderAction } from './types.js';

export type RealismLevel = 'simplified' | 'standard' | 'strict';
export type CommissionPreset = 'era' | 'zero' | 'flat' | 'classic' | 'per_share';
export type ResolvedCommission = Exclude<CommissionPreset, 'era'>;

export interface CostConfig {
  realism: RealismLevel;
  commission: CommissionPreset;
}

const REALISM = {
  simplified: { spreadMult: 0, slipMult: 0, participation: null as number | null, secFee: 0 },
  standard: { spreadMult: 1, slipMult: 1, participation: 0.1, secFee: 22.9e-6 },
  strict: { spreadMult: 2, slipMult: 2, participation: 0.05, secFee: 22.9e-6 },
} as const;

export function tickSize(date: ISODate): Decimal {
  if (date >= '2001-04-09') return D('0.01');
  if (date >= '1997-06-24') return D('0.0625');
  return D('0.125');
}

/** 20-session average daily dollar volume from bars strictly before the trade. */
export function averageDollarVolume(prior: Bar[]): number {
  if (!prior.length) return 0;
  let s = 0;
  for (const b of prior) s += b.close * b.volume;
  return s / prior.length;
}

export function baseHalfSpreadBps(adv: number): number {
  if (adv >= 500e6) return 1;
  if (adv >= 50e6) return 3;
  if (adv >= 5e6) return 8;
  if (adv >= 0.5e6) return 20;
  return 50;
}

/** Half-spread as a fraction of price. */
export function halfSpread(
  px: Decimal,
  adv: number,
  date: ISODate,
  realism: RealismLevel,
  kind: InstrumentKind,
): Decimal {
  const r = REALISM[realism];
  if (r.spreadMult === 0) return ZERO;
  if (kind === 'mutual_fund' || kind === 'money_market') return ZERO;
  const bps = D(baseHalfSpreadBps(adv)).div(10_000);
  const tickFloor = px.isZero() ? ZERO : tickSize(date).div(2).div(px);
  return dmax(bps, tickFloor).times(r.spreadMult);
}

/** Slippage fraction for market-type fills: 2 bp + 10 bp × sqrt(q / volume). */
export function slippage(qty: Decimal, volume: number, realism: RealismLevel, kind: InstrumentKind): Decimal {
  const r = REALISM[realism];
  if (r.slipMult === 0) return ZERO;
  if (kind === 'mutual_fund' || kind === 'money_market') return ZERO;
  const base = D('0.0002');
  const ratio = volume > 0 ? Math.min(1, qty.toNumber() / volume) : 1;
  const impact = D(Math.sqrt(ratio).toFixed(10)).times('0.001');
  return base.plus(impact).times(r.slipMult);
}

/** Maximum quantity fillable in one session for one instrument (null = no cap). */
export function participationCap(volume: number, realism: RealismLevel, kind: InstrumentKind): Decimal | null {
  const p = REALISM[realism].participation;
  if (p === null) return null;
  if (kind === 'mutual_fund' || kind === 'money_market' || kind === 'option' || kind === 'future') return null;
  return D(Math.floor(volume * p));
}

export function resolveCommission(preset: CommissionPreset, date: ISODate): ResolvedCommission {
  if (preset !== 'era') return preset;
  if (date >= '2019-10-07') return 'zero';
  if (date >= '2010-01-01') return 'flat';
  return 'classic';
}

export function commission(
  preset: CommissionPreset,
  date: ISODate,
  kind: InstrumentKind,
  qty: Decimal,
  notional: Decimal,
): Decimal {
  if (kind === 'mutual_fund' || kind === 'money_market') return ZERO;
  const p = resolveCommission(preset, date);
  if (kind === 'future') return money(qty.abs().times('2.25'));
  let base: Decimal;
  switch (p) {
    case 'zero':
      base = ZERO;
      break;
    case 'flat':
      base = D('4.95');
      break;
    case 'classic':
      base = D('9.99');
      break;
    case 'per_share': {
      if (kind === 'option') {
        base = D('1.00');
        break;
      }
      const raw = qty.abs().times('0.005');
      base = dmin(dmax(raw, D('1.00')), notional.abs().times('0.01'));
      break;
    }
  }
  if (kind === 'option') return money(base.plus(qty.abs().times('0.65')));
  return money(base);
}

/** SEC Section 31 style fee on sales (sell and short). */
export function regulatoryFee(action: OrderAction, notional: Decimal, realism: RealismLevel, kind: InstrumentKind): Decimal {
  if (action !== 'sell' && action !== 'short') return ZERO;
  if (kind === 'mutual_fund' || kind === 'money_market' || kind === 'future') return ZERO;
  const rate = REALISM[realism].secFee;
  if (!rate) return ZERO;
  return money(notional.abs().times(D(rate)));
}

/** Option half-spread: max($0.025, 3% of premium), scaled by realism. */
export function optionHalfSpread(premium: Decimal, realism: RealismLevel): Decimal {
  const m = REALISM[realism].spreadMult;
  if (m === 0) return ZERO;
  return dmax(D('0.025'), premium.times('0.03')).times(m);
}
