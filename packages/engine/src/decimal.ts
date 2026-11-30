/**
 * Decimal arithmetic configuration and rounding conventions.
 * See SIMULATION_RULES.md §3.
 */
import DecimalJs from 'decimal.js';

export const Decimal = DecimalJs.clone({
  precision: 40,
  rounding: DecimalJs.ROUND_HALF_UP,
  toExpNeg: -30,
  toExpPos: 40,
});
export type Decimal = InstanceType<typeof Decimal>;
export type DecimalLike = Decimal | string | number;

export const ZERO = new Decimal(0);
export const ONE = new Decimal(1);

export function D(x: DecimalLike): Decimal {
  if (x instanceof Decimal) return x;
  if (typeof x === 'number') {
    if (!Number.isFinite(x)) throw new Error(`Non-finite number cannot become a Decimal: ${x}`);
    // Use the shortest round-trip string so source values like 123.45 stay exact.
    return new Decimal(String(x));
  }
  return new Decimal(x);
}

export function isDecimal(x: unknown): x is Decimal {
  return Decimal.isDecimal(x);
}

/** Money posted to the ledger: cents, half-up. */
export function money(x: DecimalLike): Decimal {
  return D(x).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** Fill / reference prices: 6 decimal places, half-up. */
export function price(x: DecimalLike): Decimal {
  return D(x).toDecimalPlaces(6, Decimal.ROUND_HALF_UP);
}

export const FRACTIONAL_QTY_DP = 6;

/** Affordable quantity: rounded down to whole units or 6 dp. */
export function qtyDown(x: DecimalLike, fractional: boolean): Decimal {
  return D(x).toDecimalPlaces(fractional ? FRACTIONAL_QTY_DP : 0, Decimal.ROUND_DOWN);
}

export function isWhole(x: Decimal): boolean {
  return x.isInteger();
}

export function dmin(a: Decimal, b: Decimal): Decimal {
  return a.lessThan(b) ? a : b;
}
export function dmax(a: Decimal, b: Decimal): Decimal {
  return a.greaterThan(b) ? a : b;
}
export function dsum(xs: Iterable<Decimal>): Decimal {
  let s = ZERO;
  for (const x of xs) s = s.plus(x);
  return s;
}

/** Convert to a JS number for analytics/display only — never for ledger math. */
export function num(x: DecimalLike): number {
  return D(x).toNumber();
}
