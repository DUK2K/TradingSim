/**
 * Synthetic equity index futures. See SIMULATION_RULES.md §11.
 * Prices are cost-of-carry MODEL prices from the genuine index level, rate
 * and dividend yield; they are not historical contract quotes.
 */
import type { TradingCalendar } from './calendar.js';
import { diffDays, type ISODate, month as monthOf, year as yearOf } from './dates.js';

export interface FuturesRoot {
  root: string;
  name: string;
  /** Instrument whose bars give the index level. */
  indexInstrumentId: string;
  /** ETF used for the dividend yield. */
  dividendProxyId: string;
  multiplier: number;
  tick: number;
  settlement: 'cash' | 'physical';
}

export interface FuturesSpec {
  root: string;
  expiry: ISODate;
  multiplier: number;
  tick: number;
  indexInstrumentId: string;
  dividendProxyId: string;
  settlement: 'cash' | 'physical';
}

export function futuresId(root: string, expiry: ISODate): string {
  return `FUT|${root}|${expiry}`;
}

export function parseFuturesId(id: string): { root: string; expiry: ISODate } | null {
  const p = id.split('|');
  if (p.length !== 3 || p[0] !== 'FUT') return null;
  return { root: p[1], expiry: p[2] };
}

const MONTH_CODES = 'FGHJKMNQUVXZ';
export function contractCode(root: string, expiry: ISODate): string {
  return `${root}${MONTH_CODES[monthOf(expiry) - 1]}${String(yearOf(expiry)).slice(-2)}`;
}

/** Next `count` quarterly (Mar/Jun/Sep/Dec third-Friday) expirations at least 2 days ahead. */
export function quarterlyExpirations(cal: TradingCalendar, asOf: ISODate, count = 2): ISODate[] {
  const out: ISODate[] = [];
  let y = yearOf(asOf);
  let m = monthOf(asOf);
  while (out.length < count) {
    if (m % 3 === 0) {
      const e = cal.monthlyExpiration(y, m);
      if (diffDays(e, asOf) >= 2) out.push(e);
    }
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

export function roundToTick(x: number, tick: number): number {
  return Math.round(x / tick) * tick;
}

/** F = S × exp((r − q) × T), T in years (act/365), rounded to the tick. */
export function carryPrice(spot: number, r: number, q: number, expiry: ISODate, date: ISODate, tick: number): number {
  const T = Math.max(0, diffDays(expiry, date)) / 365;
  const raw = spot * Math.exp((r - q) * T);
  return Number(roundToTick(raw, tick).toFixed(6));
}
