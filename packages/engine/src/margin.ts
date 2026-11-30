/**
 * Margin requirements, buying power and liquidation planning.
 * See SIMULATION_RULES.md §9 (stocks/ETFs), §10 (options), §11 (futures).
 */
import { D, Decimal, ZERO, dmax, dmin } from './decimal.js';
import type { InstrumentKind } from './types.js';

export type AccountType = 'cash' | 'margin';

export interface MarginParams {
  accountType: AccountType;
  initialRate: Decimal; // Reg T 50 %
  longMaintenance: Decimal; // house 30 %
  shortMaintenance: Decimal; // 30 %
  maxLeverage: Decimal; // gross exposure / equity
  futuresInitial: Decimal; // 6 % of notional
  futuresMaintenance: Decimal; // 5 % of notional
}

export function defaultMarginParams(accountType: AccountType, maxLeverage = 2): MarginParams {
  return {
    accountType,
    initialRate: D('0.5'),
    longMaintenance: D('0.30'),
    shortMaintenance: D('0.30'),
    maxLeverage: D(accountType === 'cash' ? 1 : maxLeverage),
    futuresInitial: D('0.06'),
    futuresMaintenance: D('0.05'),
  };
}

export interface ExposureItem {
  instrumentId: string;
  kind: InstrumentKind;
  side: 'long' | 'short';
  quantity: Decimal; // absolute
  price: Decimal;
  multiplier: Decimal;
  /** Absolute market value (for futures: notional). */
  exposure: Decimal;
  initial: Decimal;
  maintenance: Decimal;
}

/** FINRA 4210 style short stock maintenance. */
export function shortStockMaintenance(qty: Decimal, px: Decimal, rate: Decimal): Decimal {
  const mv = qty.times(px);
  if (px.gte(5)) return dmax(mv.times(rate), qty.times(5));
  return dmax(mv, qty.times('2.5'));
}

/** Requirements for a plain (non-option) position. */
export function cashInstrumentRequirement(
  params: MarginParams,
  kind: InstrumentKind,
  side: 'long' | 'short',
  qty: Decimal,
  px: Decimal,
  multiplier: Decimal,
): { initial: Decimal; maintenance: Decimal; exposure: Decimal } {
  const mv = qty.times(px).times(multiplier);
  if (kind === 'future') {
    return { initial: mv.times(params.futuresInitial), maintenance: mv.times(params.futuresMaintenance), exposure: mv };
  }
  if (kind === 'money_market') return { initial: ZERO, maintenance: ZERO, exposure: ZERO };
  if (params.accountType === 'cash' || kind === 'mutual_fund') {
    // Paid in full: the whole value is "requirement" but it is funded by the position itself.
    return { initial: side === 'long' ? mv : mv.times(1.5), maintenance: side === 'long' ? mv : mv, exposure: mv };
  }
  if (side === 'long') {
    return { initial: mv.times(params.initialRate), maintenance: mv.times(params.longMaintenance), exposure: mv };
  }
  return {
    initial: mv.times(params.initialRate),
    maintenance: shortStockMaintenance(qty, px, params.shortMaintenance),
    exposure: mv,
  };
}

export interface AccountRisk {
  equity: Decimal;
  initialRequirement: Decimal;
  maintenanceRequirement: Decimal;
  grossExposure: Decimal;
  netExposure: Decimal;
  excessEquity: Decimal;
  buyingPower: Decimal;
  leverage: Decimal;
  marginCall: boolean;
  deficiency: Decimal;
}

export function assessAccount(
  params: MarginParams,
  equity: Decimal,
  cashAvailable: Decimal,
  items: ExposureItem[],
): AccountRisk {
  let init = ZERO;
  let maint = ZERO;
  let gross = ZERO;
  let net = ZERO;
  for (const it of items) {
    if (params.accountType === 'margin' || it.kind === 'future' || it.side === 'short') {
      init = init.plus(it.initial);
      maint = maint.plus(it.maintenance);
    }
    gross = gross.plus(it.exposure);
    net = it.side === 'long' ? net.plus(it.exposure) : net.minus(it.exposure);
  }
  const leverage = equity.gt(0) ? gross.div(equity) : ZERO;
  let buyingPower: Decimal;
  let excess: Decimal;
  if (params.accountType === 'cash') {
    excess = cashAvailable;
    buyingPower = dmax(ZERO, cashAvailable);
  } else {
    excess = equity.minus(init);
    const regT = dmax(ZERO, excess.div(params.initialRate));
    const levCap = dmax(ZERO, params.maxLeverage.times(equity).minus(gross));
    buyingPower = dmin(regT, levCap);
  }
  const deficiency = params.accountType === 'margin' || maint.gt(0) ? dmax(ZERO, maint.minus(equity)) : ZERO;
  return {
    equity,
    initialRequirement: init,
    maintenanceRequirement: maint,
    grossExposure: gross,
    netExposure: net,
    excessEquity: excess,
    buyingPower,
    leverage,
    marginCall: params.accountType === 'margin' && deficiency.gt(0),
    deficiency,
  };
}

export interface LiquidationStep {
  instrumentId: string;
  side: 'long' | 'short';
  quantity: Decimal;
}

/**
 * Deterministic liquidation plan: close positions in descending order of
 * maintenance requirement (ties by instrument id) until projected
 * equity ≥ 1.05 × remaining requirement. Equity is assumed unchanged by
 * closing (costs are ignored in the projection; the check repeats at the next close).
 */
export function planLiquidation(
  equity: Decimal,
  items: ExposureItem[],
  wholeUnits: (id: string) => boolean,
): LiquidationStep[] {
  const sorted = [...items]
    .filter((i) => i.maintenance.gt(0) && i.quantity.gt(0))
    .sort((a, b) => {
      const c = b.maintenance.comparedTo(a.maintenance);
      return c !== 0 ? c : a.instrumentId < b.instrumentId ? -1 : 1;
    });
  let req = sorted.reduce((s, i) => s.plus(i.maintenance), ZERO);
  const target = D('1.05');
  const steps: LiquidationStep[] = [];
  for (const it of sorted) {
    if (equity.gte(req.times(target))) break;
    if (equity.lte(0)) {
      steps.push({ instrumentId: it.instrumentId, side: it.side, quantity: it.quantity });
      req = req.minus(it.maintenance);
      continue;
    }
    // Fraction f so that equity ≥ 1.05 × (req − f × m)
    const needed = req.minus(equity.div(target));
    let f = needed.div(it.maintenance);
    if (f.gte(1)) f = D(1);
    let qty = it.quantity.times(f);
    qty = wholeUnits(it.instrumentId) ? qty.toDecimalPlaces(0, Decimal.ROUND_UP) : qty.toDecimalPlaces(6, Decimal.ROUND_UP);
    if (qty.gt(it.quantity)) qty = it.quantity;
    steps.push({ instrumentId: it.instrumentId, side: it.side, quantity: qty });
    req = req.minus(it.maintenance.times(qty.div(it.quantity)));
  }
  return steps;
}
