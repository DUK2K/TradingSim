/**
 * Double-entry ledger with FIFO lots. See SIMULATION_RULES.md §6.
 *
 * Sign convention: asset and expense accounts carry positive (debit) balances;
 * liability, equity and income accounts carry negative (credit) balances. Every
 * entry's lines sum to exactly zero.
 */
import { Decimal, ZERO, money } from './decimal.js';
import type { ISODate } from './dates.js';
import type { LedgerEntry, LedgerKind, LedgerLine, Lot, Position } from './types.js';

export const ACCT = {
  cash: 'asset:cash',
  dividendsReceivable: 'asset:receivable:dividends',
  accruedInterest: 'asset:accrued_interest',
  accruedCharges: 'liability:accrued_charges',
  contributions: 'equity:contributions',
  realized: 'income:realized',
  dividends: 'income:dividends',
  interest: 'income:interest',
  commissions: 'expense:commissions',
  fees: 'expense:fees',
  borrow: 'expense:borrow',
  marginInterest: 'expense:margin_interest',
  shortDividends: 'expense:short_dividends',
  futuresPnl: 'income:futures',
  securities: (id: string) => `asset:securities:${id}`,
  short: (id: string) => `liability:short:${id}`,
} as const;

export class LedgerImbalanceError extends Error {}

export interface LedgerState {
  entries: LedgerEntry[];
  balances: Record<string, Decimal>;
  nextId: number;
}

export function newLedger(): LedgerState {
  return { entries: [], balances: {}, nextId: 1 };
}

export function balance(l: LedgerState, account: string): Decimal {
  return l.balances[account] ?? ZERO;
}

export function post(
  l: LedgerState,
  date: ISODate,
  kind: LedgerKind,
  memo: string,
  lines: LedgerLine[],
  refs: { orderId?: string; fillId?: string } = {},
): LedgerEntry {
  const clean = lines
    .map((x) => ({ ...x, amount: money(x.amount) }))
    .filter((x) => !x.amount.isZero());
  let sum = ZERO;
  for (const x of clean) sum = sum.plus(x.amount);
  if (!sum.isZero()) {
    throw new LedgerImbalanceError(`Unbalanced entry (${kind}: ${memo}): sum ${sum.toString()}`);
  }
  const entry: LedgerEntry = { id: `J${l.nextId++}`, date, kind, memo, lines: clean, ...refs };
  if (clean.length === 0) return entry;
  for (const x of clean) l.balances[x.account] = balance(l, x.account).plus(x.amount);
  l.entries.push(entry);
  return entry;
}

/** Sum of all balances must be zero (trial balance). */
export function trialBalance(l: LedgerState): Decimal {
  let s = ZERO;
  for (const v of Object.values(l.balances)) s = s.plus(v);
  return s;
}

/** Sum of balances whose account starts with prefix. */
export function balancePrefix(l: LedgerState, prefix: string): Decimal {
  let s = ZERO;
  for (const [k, v] of Object.entries(l.balances)) if (k.startsWith(prefix)) s = s.plus(v);
  return s;
}

// ---------------------------------------------------------------------------
// Lots
// ---------------------------------------------------------------------------

export function positionQty(p: Position | undefined): Decimal {
  if (!p) return ZERO;
  let q = ZERO;
  for (const lot of p.lots) q = q.plus(lot.quantity);
  return q;
}

/** Signed quantity: positive long, negative short. */
export function signedQty(p: Position | undefined): Decimal {
  const q = positionQty(p);
  return p?.side === 'short' ? q.negated() : q;
}

export function positionBasis(p: Position | undefined): Decimal {
  if (!p) return ZERO;
  let b = ZERO;
  for (const lot of p.lots) b = b.plus(lot.basis);
  return b;
}

export interface LotConsumption {
  quantity: Decimal;
  basis: Decimal;
  lots: Array<{ lotId: string; quantity: Decimal; basis: Decimal; openDate: ISODate; fundsSettleDate?: ISODate }>;
}

/**
 * Remove `qty` units FIFO. The basis removed from a partially consumed lot is
 * pro-rated and rounded to cents; the remaining lot keeps the exact remainder,
 * so total basis is conserved to the cent.
 */
export function consumeFifo(p: Position, qty: Decimal): LotConsumption {
  let remaining = qty;
  const out: LotConsumption = { quantity: ZERO, basis: ZERO, lots: [] };
  while (remaining.gt(0) && p.lots.length) {
    const lot = p.lots[0];
    if (lot.quantity.lte(remaining)) {
      out.lots.push({ lotId: lot.id, quantity: lot.quantity, basis: lot.basis, openDate: lot.openDate, fundsSettleDate: lot.fundsSettleDate });
      out.quantity = out.quantity.plus(lot.quantity);
      out.basis = out.basis.plus(lot.basis);
      remaining = remaining.minus(lot.quantity);
      p.lots.shift();
    } else {
      const part = money(lot.basis.times(remaining).div(lot.quantity));
      out.lots.push({ lotId: lot.id, quantity: remaining, basis: part, openDate: lot.openDate, fundsSettleDate: lot.fundsSettleDate });
      out.quantity = out.quantity.plus(remaining);
      out.basis = out.basis.plus(part);
      lot.quantity = lot.quantity.minus(remaining);
      lot.basis = lot.basis.minus(part);
      lot.unitBasis = lot.basis.div(lot.quantity);
      remaining = ZERO;
    }
  }
  if (remaining.gt(0)) throw new Error(`Cannot consume ${qty.toString()} units: position too small`);
  return out;
}

export function addLot(p: Position, lot: Lot) {
  p.lots.push(lot);
}

/** Apply a split ratio (new/old) to every lot. Basis is unchanged. */
export function splitLots(p: Position, ratio: Decimal) {
  for (const lot of p.lots) {
    lot.quantity = lot.quantity.times(ratio);
    lot.unitBasis = lot.basis.div(lot.quantity);
  }
}
