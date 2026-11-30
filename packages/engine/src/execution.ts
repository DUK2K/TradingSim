/**
 * Matching one order against one daily bar under the conservative policy in
 * SIMULATION_RULES.md §4.2. Pure functions: no state, no I/O.
 */
import { D, Decimal, ONE, dmax, dmin, price } from './decimal.js';
import type { Bar, Order, OrderAction } from './types.js';

export function isBuySide(action: OrderAction): boolean {
  return action === 'buy' || action === 'cover';
}

export interface MatchInput {
  order: Pick<Order, 'action' | 'type' | 'limitPrice' | 'stopPrice' | 'trail' | 'trailLevel' | 'triggered'> & {
    trailAnchor?: Decimal;
  };
  bar: Bar;
  /** Modelled half-spread (fraction of price). */
  halfSpread: Decimal;
  /** Modelled slippage for market-type fills (fraction of price). */
  slippage: Decimal;
}

export interface MatchResult {
  filled: boolean;
  /** Modelled mid price at the moment of the fill. */
  referencePrice?: Decimal;
  /** Execution price after spread/slippage. */
  price?: Decimal;
  /** Human-readable rule that produced the outcome (shown to players). */
  rule: string;
  /** The fill happened at the session's opening price (the rest of the bar came after it). */
  atOpen?: boolean;
  /** Stop-limit: the stop was (or had been) triggered. */
  triggered?: boolean;
  /** Trailing stops: state to carry into the next session if not filled. */
  trailLevel?: Decimal;
  trailAnchor?: Decimal;
}

function marketFill(ref: Decimal, buy: boolean, h: Decimal, s: Decimal, rule: string, atOpen = false): MatchResult {
  const adj = h.plus(s);
  const px = buy ? ref.times(ONE.plus(adj)) : ref.times(ONE.minus(adj));
  return { filled: true, referencePrice: price(ref), price: price(px), rule, atOpen };
}

/**
 * Limit order check for a bar. `fromOpen` = whether the open is part of the
 * eligible window (true unless the order became a limit intraday).
 */
function limitMatch(limit: Decimal, buy: boolean, bar: Bar, h: Decimal, label: string): MatchResult {
  const O = D(bar.open);
  const H = D(bar.high);
  const L = D(bar.low);
  if (buy) {
    const askAtOpen = O.times(ONE.plus(h));
    if (askAtOpen.lte(limit)) {
      return { filled: true, referencePrice: price(O), price: price(askAtOpen), rule: `${label}: open ask within limit`, atOpen: true };
    }
    if (L.times(ONE.plus(h)).lte(limit)) {
      return {
        filled: true,
        referencePrice: price(limit.div(ONE.plus(h))),
        price: price(limit),
        rule: `${label}: ask reached limit intraday`,
      };
    }
    return { filled: false, rule: `${label}: ask never reached limit` };
  }
  const bidAtOpen = O.times(ONE.minus(h));
  if (bidAtOpen.gte(limit)) {
    return { filled: true, referencePrice: price(O), price: price(bidAtOpen), rule: `${label}: open bid within limit`, atOpen: true };
  }
  if (H.times(ONE.minus(h)).gte(limit)) {
    return {
      filled: true,
      referencePrice: price(limit.div(ONE.minus(h))),
      price: price(limit),
      rule: `${label}: bid reached limit intraday`,
    };
  }
  return { filled: false, rule: `${label}: bid never reached limit` };
}

function trailLevelFrom(anchor: Decimal, trail: NonNullable<MatchInput['order']['trail']>, buy: boolean): Decimal {
  if (trail.kind === 'amount') return buy ? anchor.plus(trail.value) : anchor.minus(trail.value);
  const f = trail.value.div(100);
  return buy ? anchor.times(ONE.plus(f)) : anchor.times(ONE.minus(f));
}

export function matchOrder(input: MatchInput): MatchResult {
  const { order, bar, halfSpread: h, slippage: s } = input;
  const buy = isBuySide(order.action);
  const O = D(bar.open);
  const H = D(bar.high);
  const L = D(bar.low);

  switch (order.type) {
    case 'market':
      return marketFill(O, buy, h, s, 'Market order filled at the open', true);

    case 'limit':
      return limitMatch(order.limitPrice!, buy, bar, h, 'Limit');

    case 'stop': {
      const S = order.stopPrice!;
      if (buy) {
        if (O.gte(S)) return marketFill(O, true, h, s, 'Stop: opened at or above stop (gap), filled at open', true);
        if (H.gte(S)) return marketFill(S, true, h, s, 'Stop: traded up to stop, filled at stop');
        return { filled: false, rule: 'Stop not reached' };
      }
      if (O.lte(S)) return marketFill(O, false, h, s, 'Stop: opened at or below stop (gap), filled at open', true);
      if (L.lte(S)) return marketFill(S, false, h, s, 'Stop: traded down to stop, filled at stop');
      return { filled: false, rule: 'Stop not reached' };
    }

    case 'stop_limit': {
      const S = order.stopPrice!;
      const P = order.limitPrice!;
      if (order.triggered) {
        const r = limitMatch(P, buy, bar, h, 'Stop-limit (triggered earlier)');
        return { ...r, triggered: true };
      }
      const gapTrigger = buy ? O.gte(S) : O.lte(S);
      if (gapTrigger) {
        // Triggered at the open: the rest of the bar happened after the trigger.
        const r = limitMatch(P, buy, bar, h, 'Stop-limit (triggered at open)');
        return { ...r, triggered: true };
      }
      const intraday = buy ? H.gte(S) : L.lte(S);
      if (!intraday) return { filled: false, rule: 'Stop-limit: stop not reached' };
      // Triggered intraday at S. Marketable only if the touch price satisfies the limit.
      const adj = h.plus(s);
      if (buy) {
        const px = S.times(ONE.plus(adj));
        if (S.times(ONE.plus(h)).lte(P)) {
          return {
            filled: true,
            referencePrice: price(S),
            price: price(dmin(px, P)),
            rule: 'Stop-limit: triggered intraday, filled at stop within limit',
            triggered: true,
          };
        }
      } else {
        const px = S.times(ONE.minus(adj));
        if (S.times(ONE.minus(h)).gte(P)) {
          return {
            filled: true,
            referencePrice: price(S),
            price: price(dmax(px, P)),
            rule: 'Stop-limit: triggered intraday, filled at stop within limit',
            triggered: true,
          };
        }
      }
      return {
        filled: false,
        rule: 'Stop-limit: triggered intraday but limit not marketable; rests as limit (sequence unknown, no same-day fill assumed)',
        triggered: true,
      };
    }

    case 'trailing_stop': {
      const trail = order.trail!;
      let anchor = order.trailAnchor ?? O;
      // 1. Update with the open (the open is known to be first).
      anchor = buy ? Decimal.min(anchor, O) : Decimal.max(anchor, O);
      let level = trailLevelFrom(anchor, trail, buy);
      if (order.trailLevel) level = buy ? Decimal.min(level, order.trailLevel) : Decimal.max(level, order.trailLevel);
      // 2. Check against the bar.
      if (buy) {
        if (O.gte(level)) return { ...marketFill(O, true, h, s, 'Trailing stop: gap through level, filled at open', true), trailLevel: level, trailAnchor: anchor };
        if (H.gte(level)) return { ...marketFill(level, true, h, s, 'Trailing stop: level reached'), trailLevel: level, trailAnchor: anchor };
      } else {
        if (O.lte(level)) return { ...marketFill(O, false, h, s, 'Trailing stop: gap through level, filled at open', true), trailLevel: level, trailAnchor: anchor };
        if (L.lte(level)) return { ...marketFill(level, false, h, s, 'Trailing stop: level reached'), trailLevel: level, trailAnchor: anchor };
      }
      // 3. Not filled: update with the session's best price for the next session.
      anchor = buy ? Decimal.min(anchor, L) : Decimal.max(anchor, H);
      let next = trailLevelFrom(anchor, trail, buy);
      next = buy ? Decimal.min(next, level) : Decimal.max(next, level);
      return { filled: false, rule: 'Trailing stop not reached', trailLevel: price(next), trailAnchor: anchor };
    }
  }
}

/** Mutual funds: forward pricing at the closing NAV. */
export function navFill(bar: Bar): MatchResult {
  const c = D(bar.close);
  return { filled: true, referencePrice: price(c), price: price(c), rule: 'Mutual fund: next closing NAV (forward pricing)' };
}

/** Initial trailing level when an order is placed, from the reference close. */
export function initialTrail(order: Pick<Order, 'action' | 'trail'>, lastClose: Decimal): { level: Decimal; anchor: Decimal } {
  const buy = isBuySide(order.action);
  return { anchor: lastClose, level: price(trailLevelFrom(lastClose, order.trail!, buy)) };
}
