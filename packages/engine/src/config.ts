/**
 * Simulation configuration, defaults and presets.
 */
import type { CommissionPreset, RealismLevel } from './costs.js';
import type { ISODate } from './dates.js';
import type { AccountType } from './margin.js';
import type { InstrumentKind } from './types.js';

export type GameMode = 'sandbox' | 'replay' | 'mystery' | 'crisis' | 'portfolio_manager' | 'academy' | 'challenge';

export type BenchmarkSpec =
  | { id: string; kind: 'buy_and_hold'; label: string; instrumentId: string }
  | { id: string; kind: 'sixty_forty'; label: string; equityId: string; bondId: string }
  | { id: string; kind: 'cash'; label: string }
  | { id: string; kind: 'tbills'; label: string };

export interface PortfolioLimits {
  /** Max weight of any single position (0–1) at order entry. */
  maxPositionWeight?: number;
  /** Max gross exposure / equity at order entry. */
  maxGrossLeverage?: number;
  /** Drawdown from peak (0–1) that ends a crisis-survival game. */
  maxDrawdown?: number;
  /** Instrument ids that may not be traded. */
  restricted?: string[];
  /** Minimum cash weight (0–1) at order entry. */
  minCashWeight?: number;
}

export interface SimulationConfig {
  id: string;
  title: string;
  mode: GameMode;
  datasetId: string;
  datasetVersion: string;
  /** Any date in the first week to be simulated. */
  startDate: ISODate;
  /** null = run until the dataset ends (sandbox / unlimited). */
  durationWeeks: number | null;
  startingCapital: string;
  accountType: AccountType;
  allowFractional: boolean;
  allowShort: boolean;
  /** 0 = no options; 1 covered calls/protective puts/cash-secured puts; 2 + long options; 3 + spreads; 4 + uncovered. */
  optionsLevel: 0 | 1 | 2 | 3 | 4;
  allowFutures: boolean;
  maxLeverage: number;
  realism: RealismLevel;
  commission: CommissionPreset;
  cashInterest: { enabled: boolean; spreadBps: number };
  marginSpreadBps: number;
  borrowRateBps: number;
  dividendReinvest: boolean;
  instrumentKinds: InstrumentKind[];
  /** Optional allow-list of instrument ids. */
  instrumentIds?: string[];
  benchmarks: BenchmarkSpec[];
  limits?: PortfolioLimits;
  mystery: boolean;
  seed: number;
  rates: { riskFree?: string; fedFunds?: string; vix?: string };
  /** Free-form scenario metadata (name, objectives) for modes. */
  scenario?: { id: string; name: string; objective?: string };
}

export const DURATION_PRESETS: Record<string, number | null> = {
  '3m': 13,
  '6m': 26,
  '1y': 52,
  '3y': 156,
  '5y': 260,
  unlimited: null,
};

export type PresetName = 'beginner' | 'standard' | 'realistic' | 'advanced' | 'everything';

export const PRESETS: Record<PresetName, Partial<SimulationConfig> & { description: string }> = {
  beginner: {
    description: 'Cash account, stocks/ETFs/funds, fractional shares, simplified costs.',
    accountType: 'cash',
    allowFractional: true,
    allowShort: false,
    optionsLevel: 0,
    allowFutures: false,
    realism: 'simplified',
    commission: 'zero',
    dividendReinvest: false,
    instrumentKinds: ['stock', 'etf', 'mutual_fund', 'money_market'],
  },
  standard: {
    description: 'Cash account with modelled spreads, slippage and era-typical commissions.',
    accountType: 'cash',
    allowFractional: false,
    allowShort: false,
    optionsLevel: 0,
    allowFutures: false,
    realism: 'standard',
    commission: 'era',
    instrumentKinds: ['stock', 'etf', 'mutual_fund', 'money_market'],
  },
  realistic: {
    description: 'Margin account (2× max), short selling, strict liquidity and costs.',
    accountType: 'margin',
    allowFractional: false,
    allowShort: true,
    optionsLevel: 0,
    allowFutures: false,
    realism: 'strict',
    commission: 'era',
    maxLeverage: 2,
    instrumentKinds: ['stock', 'etf', 'mutual_fund', 'money_market'],
  },
  advanced: {
    description: 'Margin account with shorting, synthetic options (spreads) and futures.',
    accountType: 'margin',
    allowFractional: false,
    allowShort: true,
    optionsLevel: 3,
    allowFutures: true,
    realism: 'standard',
    commission: 'era',
    maxLeverage: 2,
    instrumentKinds: ['stock', 'etf', 'mutual_fund', 'money_market', 'option', 'future'],
  },
  everything: {
    description: 'Everything on: margin account (up to 2× leverage), short selling, fractional shares, every options strategy and futures.',
    accountType: 'margin',
    allowFractional: true,
    allowShort: true,
    optionsLevel: 4,
    allowFutures: true,
    realism: 'standard',
    commission: 'era',
    maxLeverage: 2,
    instrumentKinds: ['stock', 'etf', 'mutual_fund', 'money_market', 'option', 'future'],
  },
};

export function defaultBenchmarks(opts: {
  sp500?: string;
  nasdaq100?: string;
  broad?: string;
  bonds?: string;
  /** The practice market has no S&P 500 or Nasdaq-100: label its stand-in funds for what they are. */
  fictional?: boolean;
}): BenchmarkSpec[] {
  const out: BenchmarkSpec[] = [];
  const f = !!opts.fictional;
  if (opts.sp500) out.push({ id: 'sp500', kind: 'buy_and_hold', label: f ? 'Total market fund (dividends reinvested)' : 'S&P 500 total return (proxy)', instrumentId: opts.sp500 });
  if (opts.nasdaq100) out.push({ id: 'ndx', kind: 'buy_and_hold', label: f ? 'Technology sector fund (dividends reinvested)' : 'Nasdaq-100 total return (proxy)', instrumentId: opts.nasdaq100 });
  if (opts.broad) out.push({ id: 'broad', kind: 'buy_and_hold', label: f ? 'Index fund (dividends reinvested)' : 'Broad US market (proxy)', instrumentId: opts.broad });
  if (opts.sp500 && opts.bonds) out.push({ id: '6040', kind: 'sixty_forty', label: '60% equity / 40% bonds', equityId: opts.sp500, bondId: opts.bonds });
  out.push({ id: 'tbills', kind: 'tbills', label: '3-month Treasury bills' });
  out.push({ id: 'cash', kind: 'cash', label: 'Cash only' });
  return out;
}

export function makeConfig(base: Partial<SimulationConfig> & Pick<SimulationConfig, 'id' | 'datasetId' | 'datasetVersion' | 'startDate'>): SimulationConfig {
  return {
    title: 'New game',
    mode: 'replay',
    durationWeeks: 52,
    startingCapital: '10000',
    accountType: 'cash',
    allowFractional: false,
    allowShort: false,
    optionsLevel: 0,
    allowFutures: false,
    maxLeverage: 1,
    realism: 'standard',
    commission: 'era',
    cashInterest: { enabled: false, spreadBps: 50 },
    marginSpreadBps: 250,
    borrowRateBps: 30,
    dividendReinvest: false,
    instrumentKinds: ['stock', 'etf', 'mutual_fund', 'money_market'],
    benchmarks: [],
    mystery: false,
    seed: 1,
    rates: {},
    ...base,
  };
}
