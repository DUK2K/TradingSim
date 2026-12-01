/**
 * Shared domain types for the simulation engine.
 */
import type { Decimal } from './decimal.js';
import type { ISODate } from './dates.js';

// ---------------------------------------------------------------------------
// Instruments and market data
// ---------------------------------------------------------------------------

export type InstrumentKind =
  | 'stock'
  | 'etf'
  | 'mutual_fund'
  | 'index'
  | 'money_market'
  | 'option'
  | 'future';

export type AssetClass =
  | 'equity'
  | 'fixed_income'
  | 'commodity'
  | 'real_estate'
  | 'cash'
  | 'currency'
  | 'multi_asset'
  | 'derivative';

/** Where a price series comes from. */
export type Provenance = 'historical' | 'synthetic' | 'derived' | 'model';

export interface Instrument {
  id: string;
  symbol: string;
  name: string;
  kind: InstrumentKind;
  assetClass: AssetClass;
  sector?: string;
  industry?: string;
  country?: string;
  region?: string;
  currency: string;
  exchange?: string;
  /** First date with a bar. */
  firstDate: ISODate;
  /** Last date with a bar. Hidden by the point-in-time view until reached. */
  lastDate?: ISODate;
  expenseRatio?: number;
  provenance: Provenance;
  source: string;
  tradable: boolean;
  shortable: boolean;
  optionable: boolean;
  /** Contract multiplier (1 for cash instruments). */
  multiplier?: number;
  description?: string;
  attrs?: Record<string, unknown>;
}

export interface Bar {
  date: ISODate;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type CorporateAction =
  | SplitAction
  | CashDividendAction
  | DelistingAction;

interface ActionBase {
  id: string;
  instrumentId: string;
  /** Ex-date / effective date: the first session on which the action applies. */
  exDate: ISODate;
  announceDate?: ISODate;
  source?: string;
}

export interface SplitAction extends ActionBase {
  type: 'split';
  /** `ratioTo` new shares for every `ratioFrom` old shares (2-for-1: from 1, to 2). */
  ratioFrom: number;
  ratioTo: number;
  /**
   * Not a true split: a price-adjustment factor that a provider uses for a spin-off
   * or special distribution (Yahoo reports GE HealthCare's spin-off as 1281-for-1000).
   * It is applied with split mechanics, so the holder's value is preserved but the
   * distributed company's shares are not modelled. Shown to players as such.
   */
  distribution?: boolean;
}

export interface CashDividendAction extends ActionBase {
  type: 'cash_dividend';
  /** Per share, USD, as declared on the ex-date's share basis. */
  amount: number;
  payDate?: ISODate;
}

export interface DelistingTerms {
  /** Cash paid per share. */
  cashPerShare?: number;
  /** Shares of another instrument received per share. */
  targetInstrumentId?: string;
  sharesPerShare?: number;
  /** Equity deemed worthless (e.g. bankruptcy). */
  worthless?: boolean;
}

export interface DelistingAction extends ActionBase {
  type: 'delisting';
  reason: 'acquired' | 'bankruptcy' | 'delisted' | 'merged';
  /** Missing terms: positions are settled at the last available close and flagged. */
  terms?: DelistingTerms;
  details?: string;
}

export interface SeriesInfo {
  id: string;
  name: string;
  category: string;
  units: string;
  frequency: 'daily' | 'weekly' | 'monthly' | 'quarterly';
  source: string;
  provenance: Provenance;
  /** How availability dates were obtained. */
  vintageMode: 'first_release' | 'revised_modeled_lag' | 'market_close' | 'synthetic';
  description?: string;
  /** Day-count basis when used as an interest rate. */
  dayCount?: 360 | 365;
}

export interface SeriesObservation {
  seriesId: string;
  /** The period the value describes (first day of the month/quarter for monthly/quarterly data). */
  period: ISODate;
  /** When this value became public. */
  availableDate: ISODate;
  value: number;
  /**
   * The first-release record is missing: `availableDate` is a modelled release
   * date and `value` may be a later revision. Such values are reconstructions,
   * not point-in-time history (DATA_SOURCES.md §3.2).
   */
  estimated?: boolean;
}

export type NewsProvenance = 'historical_record' | 'data_derived' | 'educational_summary' | 'synthetic';

export interface NewsEvent {
  id: string;
  availableDate: ISODate;
  eventDate: ISODate;
  category: string;
  title: string;
  body: string;
  provenance: NewsProvenance;
  sourceName?: string;
  sourceUrl?: string;
  /** 1 = minor, 2 = notable, 3 = major */
  importance: 1 | 2 | 3;
  instruments: string[];
  tags: string[];
  /** Questions to consider (never trading tips). */
  perspectives?: string[];
}

export interface CalendarEvent {
  id: string;
  scheduledDate: ISODate;
  /** The event is only shown once this date has been reached. */
  knownSince: ISODate;
  type: string;
  title: string;
  seriesId?: string;
  instrumentId?: string;
}

export interface FundamentalFact {
  instrumentId: string;
  concept: string;
  periodStart?: ISODate;
  periodEnd: ISODate;
  fiscalYear?: number;
  fiscalPeriod?: string;
  form?: string;
  value: number;
  unit: string;
  filedDate: ISODate;
  accession?: string;
}

export interface Filing {
  instrumentId: string;
  filedDate: ISODate;
  form: string;
  items?: string;
  description?: string;
  accession: string;
  reportDate?: ISODate;
}

export interface DatasetInfo {
  id: string;
  version: string;
  name: string;
  description: string;
  synthetic: boolean;
  startDate: ISODate;
  endDate: ISODate;
  sources: string[];
  coverageNotes: string[];
  /** Series used for rates; may be absent in small datasets. */
  rates?: {
    riskFree?: string;
    fedFunds?: string;
    vix?: string;
  };
}

// ---------------------------------------------------------------------------
// Orders, fills, positions
// ---------------------------------------------------------------------------

/** buy/sell act on long positions; short/cover act on short positions (also: write/buy-to-close options). */
export type OrderAction = 'buy' | 'sell' | 'short' | 'cover';
export type OrderType = 'market' | 'limit' | 'stop' | 'stop_limit' | 'trailing_stop';
export type TimeInForce = 'day' | 'gtc' | 'gtd';
export type OrderStatus =
  | 'pending_activation'
  | 'working'
  | 'partially_filled'
  | 'filled'
  | 'cancelled'
  | 'expired'
  | 'rejected';

export type OrderSource = 'player' | 'benchmark' | 'liquidation' | 'drip' | 'system';

export interface TrailSpec {
  kind: 'amount' | 'percent';
  value: Decimal;
}

export interface OrderEventRecord {
  date: ISODate;
  event: string;
  detail?: string;
}

export interface Order {
  id: string;
  seq: number;
  instrumentId: string;
  action: OrderAction;
  type: OrderType;
  quantity: Decimal;
  filledQuantity: Decimal;
  limitPrice?: Decimal;
  stopPrice?: Decimal;
  trail?: TrailSpec;
  /** Current trailing stop level. */
  trailLevel?: Decimal;
  tif: TimeInForce;
  gtdDate?: ISODate;
  status: OrderStatus;
  /** Decision date the order was placed at. */
  placedAt: ISODate;
  /** First session on which the order may execute. */
  activeFrom: ISODate;
  /** Stop-limit: whether the stop has been triggered. */
  triggered?: boolean;
  parentId?: string;
  ocoGroup?: string;
  attach?: { takeProfit?: Decimal; stopLoss?: Decimal };
  source: OrderSource;
  /** Reserved buying power while working (cash accounts: estimated cost). */
  reserved: Decimal;
  rejectReason?: string;
  history: OrderEventRecord[];
  fillIds: string[];
  note?: string;
  /** Dollar-amount market orders: quantity is determined at execution. */
  notional?: Decimal;
  trailAnchor?: Decimal;
  /** Commission already charged across partial fills. */
  commissionCharged: Decimal;
}

export interface Fill {
  id: string;
  orderId: string;
  date: ISODate;
  instrumentId: string;
  action: OrderAction;
  quantity: Decimal;
  /** Execution price after spread and slippage. */
  price: Decimal;
  /** Reference (pre-cost) price, e.g. the open or the limit. */
  referencePrice: Decimal;
  /** Gross notional = quantity × price × multiplier, rounded to cents. */
  notional: Decimal;
  commission: Decimal;
  fees: Decimal;
  implicitCost: Decimal;
  realizedPnl?: Decimal;
  settlementDate: ISODate;
  rule: string;
  source: OrderSource;
}

export interface Lot {
  id: string;
  openDate: ISODate;
  quantity: Decimal;
  /** Long: cost per unit paid. Short: proceeds per unit received. Excludes commission. */
  unitBasis: Decimal;
  /** Total basis in cents (kept exactly so book values reconcile). */
  basis: Decimal;
  /** Cash-account settlement date of the purchase (good-faith checks). */
  fundsSettleDate?: ISODate;
  /** Futures: last settlement price used for variation margin. */
  mark?: Decimal;
}

export interface Position {
  instrumentId: string;
  side: 'long' | 'short';
  lots: Lot[];
}

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

export interface LedgerLine {
  account: string;
  amount: Decimal;
  instrumentId?: string;
}

export type LedgerKind =
  | 'contribution'
  | 'trade'
  | 'commission'
  | 'fee'
  | 'dividend_accrual'
  | 'dividend_payment'
  | 'interest'
  | 'margin_interest'
  | 'borrow_fee'
  | 'split_cash_in_lieu'
  | 'corporate_action'
  | 'option_exercise'
  | 'option_expiry'
  | 'futures_settlement'
  | 'adjustment';

export interface LedgerEntry {
  id: string;
  date: ISODate;
  kind: LedgerKind;
  memo: string;
  lines: LedgerLine[];
  orderId?: string;
  fillId?: string;
}

// ---------------------------------------------------------------------------
// Engine events (for reviews and the activity log)
// ---------------------------------------------------------------------------

export type SimEventType =
  | 'order_filled'
  | 'order_partially_filled'
  | 'order_expired'
  | 'order_cancelled'
  | 'order_rejected'
  | 'order_triggered'
  | 'split'
  | 'dividend_ex'
  | 'dividend_paid'
  | 'delisting'
  | 'interest_posted'
  | 'margin_call'
  | 'liquidation'
  | 'option_exercised'
  | 'option_assigned'
  | 'option_expired'
  | 'futures_expired'
  | 'good_faith_violation'
  | 'data_gap'
  | 'limit_breach';

export interface SimEvent {
  date: ISODate;
  type: SimEventType;
  instrumentId?: string;
  orderId?: string;
  message: string;
  amount?: string;
}

// ---------------------------------------------------------------------------
// Daily snapshot
// ---------------------------------------------------------------------------

export interface PositionMark {
  instrumentId: string;
  quantity: string; // signed
  price: string;
  marketValue: string; // signed (short negative)
  /** Cumulative cash flows tagged to this instrument (trades, dividends, fees). */
  cumulativeCashFlow: string;
  stale: boolean;
}

export interface DailySnapshot {
  date: ISODate;
  equity: string;
  cash: string;
  longValue: string;
  shortValue: string;
  optionValue: string;
  receivables: string;
  accruals: string;
  maintenanceRequirement: string;
  buyingPower: string;
  grossExposure: string;
  netExposure: string;
  riskFreeRate?: number;
  marks: PositionMark[];
}
