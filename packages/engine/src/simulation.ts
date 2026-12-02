/**
 * The Simulation aggregate: commands at decision points and the daily session
 * pipeline that processes one calendar week per round.
 * See ARCHITECTURE.md §5–6 and SIMULATION_RULES.md.
 */
import { settlementDaysFor, type TradingCalendar } from './calendar.js';
import type { SimulationConfig } from './config.js';
import {
  averageDollarVolume,
  commission as commissionFor,
  halfSpread as halfSpreadFor,
  optionHalfSpread,
  participationCap,
  regulatoryFee,
  slippage as slippageFor,
} from './costs.js';
import { D, Decimal, ONE, ZERO, dmax, dmin, money, price as px6, qtyDown } from './decimal.js';
import { addDays, diffDays, isISODate, type ISODate, month as monthOf, weekStart } from './dates.js';
import { SimulationError } from './errors.js';
import { initialTrail, isBuySide, matchOrder, navFill, type MatchResult } from './execution.js';
import { carryPrice, parseFuturesId, type FuturesSpec } from './futures.js';
import {
  evaluatePrediction,
  sealEntry,
  validateJournal,
  validatePrediction,
  type JournalEntry,
  type JournalInput,
  type Prediction,
  type PredictionInput,
} from './journal.js';
import {
  ACCT,
  addLot,
  balance,
  consumeFifo,
  newLedger,
  positionQty,
  post,
  splitLots,
  type LedgerState,
} from './ledger.js';
import {
  assessAccount,
  cashInstrumentRequirement,
  defaultMarginParams,
  planLiquidation,
  type AccountRisk,
  type ExposureItem,
  type LiquidationStep,
  type MarginParams,
} from './margin.js';
import { PointInTimeView, type MarketData } from './market-data.js';
import {
  atmVol,
  crrAmerican,
  intrinsic,
  optionSymbol,
  parseOptionId,
  skewedVol,
  trailingDividendYield,
  yearsToExpiry,
  type OptionSpec,
} from './options.js';
import { hashState, parseState, stringifyState } from './serialization.js';
import type {
  Bar,
  CorporateAction,
  DailySnapshot,
  Fill,
  Instrument,
  LedgerLine,
  Order,
  OrderAction,
  OrderSource,
  OrderType,
  Position,
  PositionMark,
  SimEvent,
  SimEventType,
  TimeInForce,
} from './types.js';

// 0.2.0: split events name the cash paid in lieu of fractional shares, so logs from 0.1.0 with such splits replay to a different hash.
// 0.3.0: option and future names no longer end in "(synthetic)" (their model-priced status is shown separately).
export const ENGINE_VERSION = '0.3.0';
export const STATE_SCHEMA = 1;

const DIVIDENDS_PAYABLE = 'liability:payable:dividends';
/** Accruals are carried at 12 decimal places so sums stay exact within the decimal context. */
const ACCRUAL_DP = 12;

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface OrderSpec {
  instrumentId: string;
  action: OrderAction;
  type: OrderType;
  quantity?: string;
  /** Dollar amount for market buy orders (fractional shares or funds). */
  notional?: string;
  limitPrice?: string;
  stopPrice?: string;
  trail?: { kind: 'amount' | 'percent'; value: string };
  tif: TimeInForce;
  gtdDate?: ISODate;
  takeProfit?: string;
  stopLoss?: string;
  note?: string;
  /** Internal: who placed the order (recorded so replays reproduce it). */
  source?: OrderSource;
}

export interface AmendSpec {
  quantity?: string;
  limitPrice?: string;
  stopPrice?: string;
  tif?: TimeInForce;
  gtdDate?: ISODate;
}

export interface PendingDividend {
  id: string;
  instrumentId: string;
  exDate: ISODate;
  payDate: ISODate;
  side: 'long' | 'short';
  quantity: Decimal;
  perShare: Decimal;
  amount: Decimal;
}

export interface UnsettledCash {
  settleDate: ISODate;
  amount: Decimal;
  fillId: string;
}

export interface DerivedEntry {
  instrument: Instrument;
  option?: OptionSpec;
  future?: FuturesSpec;
}

export type CommandType = 'placeOrder' | 'cancelOrder' | 'amendOrder' | 'journal' | 'predict' | 'exercise' | 'advance';

export interface CommandRecord {
  seq: number;
  date: ISODate;
  weekIndex: number;
  type: CommandType;
  payload: unknown;
}

export interface WeekRecord {
  weekIndex: number;
  fromDecision: ISODate;
  toDecision: ISODate;
  sessions: ISODate[];
  eventRange: [number, number];
  fillRange: [number, number];
  dailyRange: [number, number];
  startEquity: string;
  endEquity: string;
}

export interface ExerciseRequest {
  instrumentId: string;
  quantity: Decimal;
  date: ISODate;
}

export interface SimState {
  schema: number;
  engineVersion: string;
  config: SimulationConfig;
  status: 'active' | 'finished';
  finishReason?: string;
  startDecisionDate: ISODate;
  plannedEndDate: ISODate | null;
  decisionDate: ISODate;
  weekIndex: number;
  counters: Record<string, number>;
  ledger: LedgerState;
  positions: Record<string, Position>;
  orders: Order[];
  fills: Fill[];
  pendingDividends: PendingDividend[];
  unsettled: UnsettledCash[];
  accrual: { interest: Decimal; marginInterest: Decimal; borrow: Decimal; mmf: Record<string, Decimal> };
  liquidationQueue: LiquidationStep[];
  exerciseQueue: ExerciseRequest[];
  events: SimEvent[];
  daily: DailySnapshot[];
  cashFlows: Record<string, Decimal>;
  derived: Record<string, DerivedEntry>;
  journal: JournalEntry[];
  predictions: Prediction[];
  commands: CommandRecord[];
  goodFaithViolations: number;
  peakEquity: Decimal;
  weeks: WeekRecord[];
}

export interface OrderPreview {
  instrumentId: string;
  symbol: string;
  action: OrderAction;
  type: OrderType;
  quantity: string;
  /** Units of the underlying per contract (1 for shares). */
  multiplier: number;
  referencePrice: string;
  estimatedPrice: string;
  estimatedNotional: string;
  estimatedCommission: string;
  estimatedFees: string;
  /** Commission plus fees: the explicit charges. */
  estimatedCharges: string;
  estimatedImplicitCost: string;
  estimatedTotal: string;
  buyingPowerBefore: string;
  buyingPowerAfter: string;
  /** buyingPowerBefore − buyingPowerAfter: what the order sets aside until it executes. */
  buyingPowerUsed: string;
  /** Part of buyingPowerBefore that comes from waiting market sales (SIMULATION_RULES §4.4). */
  buyingPowerFromSales: string;
  /** Borrowing and exposure once this order has filled (margin accounts and short sales; null otherwise). */
  leverage: LeverageView | null;
  marginRequirement: string;
  warnings: string[];
  provenance: string;
  executionNote: string;
  /** Share of account equity in this instrument before and after the order (null for derivatives or zero equity). */
  positionWeightBefore: string | null;
  positionWeightAfter: string | null;
}

export interface LeverageView {
  equity: string;
  /** Absolute value of this position after the order, at the latest close. */
  positionValue: string;
  side: 'long' | 'short';
  /** Long plus short positions after the order. */
  grossExposure: string;
  /** grossExposure − equity, when positive: what is controlled beyond the player's own money. */
  borrowed: string;
  leverageBefore: string;
  leverageAfter: string;
  maxLeverage: string;
  /** Price of this instrument at which equity would reach the maintenance requirement, or null if none. */
  marginCallPrice: string | null;
  /** marginCallPrice relative to the latest close (−0.35 = 35 % lower). */
  marginCallMove: string | null;
  price: string;
  scenarios: Array<{ move: number; accountChange: string; accountChangePct: string }>;
}

export interface Valuation {
  date: ISODate;
  cash: Decimal;
  receivables: Decimal;
  payables: Decimal;
  accrued: Decimal;
  longValue: Decimal;
  shortValue: Decimal;
  optionValue: Decimal;
  equity: Decimal;
  marks: Array<{ instrumentId: string; quantity: Decimal; price: Decimal; marketValue: Decimal; stale: boolean }>;
  items: ExposureItem[];
  optionCashRequirement: Decimal;
  risk: AccountRisk;
}

// ---------------------------------------------------------------------------
// Simulation
// ---------------------------------------------------------------------------

export class Simulation {
  state: SimState;
  readonly md: MarketData;
  private margin: MarginParams;
  private cache = new Map<string, unknown>();

  private constructor(md: MarketData, state: SimState) {
    this.md = md;
    this.state = state;
    this.margin = defaultMarginParams(state.config.accountType, state.config.maxLeverage);
  }

  get calendar(): TradingCalendar {
    return this.md.calendar();
  }

  get config(): SimulationConfig {
    return this.state.config;
  }

  /**
   * View of the market at the current decision point: prices through the last
   * session, news and releases through the end of that calendar week (the
   * decision is taken over the weekend, before the next session opens).
   */
  view(date: ISODate = this.state.decisionDate): PointInTimeView {
    return new PointInTimeView(this.md, date, date === this.state.decisionDate ? addDays(weekStart(date), 6) : date);
  }

  // -------------------------------------------------------------------------
  // Construction
  // -------------------------------------------------------------------------

  static create(md: MarketData, configIn: SimulationConfig): Simulation {
    const info = md.info();
    const config: SimulationConfig = {
      ...configIn,
      rates: {
        riskFree: configIn.rates.riskFree ?? info.rates?.riskFree,
        fedFunds: configIn.rates.fedFunds ?? info.rates?.fedFunds,
        vix: configIn.rates.vix ?? info.rates?.vix,
      },
    };
    if (config.datasetId !== info.id) {
      throw new SimulationError('invalid_state', `Config is for dataset ${config.datasetId} but ${info.id} is loaded`);
    }
    if (!isISODate(config.startDate)) throw new SimulationError('invalid_state', 'Invalid start date');
    const capital = D(config.startingCapital);
    if (!capital.isFinite() || capital.lte(0)) throw new SimulationError('invalid_state', 'Starting capital must be positive');
    const cal = md.calendar();
    const firstSession = cal.sessionOnOrAfter(weekStart(config.startDate));
    const decision = cal.prevSession(firstSession);
    if (decision < info.startDate) {
      throw new SimulationError('data_unavailable', `The dataset starts on ${info.startDate}; choose a later start week`);
    }
    if (firstSession > info.endDate) {
      throw new SimulationError('data_unavailable', `The dataset ends on ${info.endDate}; choose an earlier start week`);
    }
    let plannedEnd: ISODate | null = null;
    if (config.durationWeeks !== null) {
      if (!Number.isInteger(config.durationWeeks) || config.durationWeeks < 1) {
        throw new SimulationError('invalid_state', 'Duration must be a positive number of weeks');
      }
      const lastMonday = addDays(weekStart(firstSession), 7 * (config.durationWeeks - 1));
      plannedEnd = addDays(lastMonday, 6);
    }
    const state: SimState = {
      schema: STATE_SCHEMA,
      engineVersion: ENGINE_VERSION,
      config,
      status: 'active',
      startDecisionDate: decision,
      plannedEndDate: plannedEnd,
      decisionDate: decision,
      weekIndex: 0,
      counters: { order: 0, fill: 0, lot: 0, div: 0, note: 0, pred: 0, cmd: 0 },
      ledger: newLedger(),
      positions: {},
      orders: [],
      fills: [],
      pendingDividends: [],
      unsettled: [],
      accrual: { interest: ZERO, marginInterest: ZERO, borrow: ZERO, mmf: {} },
      liquidationQueue: [],
      exerciseQueue: [],
      events: [],
      daily: [],
      cashFlows: {},
      derived: {},
      journal: [],
      predictions: [],
      commands: [],
      goodFaithViolations: 0,
      peakEquity: money(capital),
      weeks: [],
    };
    const sim = new Simulation(md, state);
    post(state.ledger, decision, 'contribution', 'Starting capital', [
      { account: ACCT.cash, amount: capital },
      { account: ACCT.contributions, amount: capital.negated() },
    ]);
    sim.snapshot(sim.view(decision), decision);
    return sim;
  }

  static restore(md: MarketData, serialized: string): Simulation {
    const state = parseState<SimState>(serialized);
    if (state.schema !== STATE_SCHEMA) throw new SimulationError('invalid_state', `Unsupported state schema ${state.schema}`);
    if (state.config.datasetId !== md.info().id || state.config.datasetVersion !== md.info().version) {
      throw new SimulationError(
        'invalid_state',
        `Save requires dataset ${state.config.datasetId}@${state.config.datasetVersion}; loaded ${md.info().id}@${md.info().version}`,
      );
    }
    return new Simulation(md, state);
  }

  /** Rebuild a simulation from its configuration and command log. */
  static replay(md: MarketData, config: SimulationConfig, commands: Array<Pick<CommandRecord, 'type' | 'payload'>>): Simulation {
    const sim = Simulation.create(md, config);
    for (const c of commands) sim.apply(c.type, c.payload);
    return sim;
  }

  serialize(): string {
    return stringifyState(this.state);
  }

  hash(): string {
    return hashState(this.state);
  }

  /** Apply a command by type (used by replay and by the server). */
  apply(type: CommandType, payload: unknown): unknown {
    switch (type) {
      case 'placeOrder':
        return this.placeOrder(payload as OrderSpec);
      case 'cancelOrder':
        return this.cancelOrder((payload as { orderId: string }).orderId);
      case 'amendOrder': {
        const p = payload as { orderId: string; changes: AmendSpec };
        return this.amendOrder(p.orderId, p.changes);
      }
      case 'journal':
        return this.addJournal(payload as JournalInput);
      case 'predict':
        return this.addPrediction(payload as PredictionInput);
      case 'exercise': {
        const p = payload as { instrumentId: string; quantity: string };
        return this.exercise(p.instrumentId, p.quantity);
      }
      case 'advance':
        return this.advanceWeek();
    }
  }

  private record(type: CommandType, payload: unknown) {
    this.state.commands.push({
      seq: ++this.state.counters.cmd,
      date: this.state.decisionDate,
      weekIndex: this.state.weekIndex,
      type,
      payload,
    });
  }

  private nextId(kind: string, prefix: string): string {
    this.state.counters[kind] = (this.state.counters[kind] ?? 0) + 1;
    return `${prefix}${this.state.counters[kind]}`;
  }

  private event(date: ISODate, type: SimEventType, message: string, extra: Partial<SimEvent> = {}) {
    this.state.events.push({ date, type, message, ...extra });
  }

  private assertActive() {
    if (this.state.status !== 'active') throw new SimulationError('game_finished', 'This game has finished');
  }

  // -------------------------------------------------------------------------
  // Instruments, prices and rates
  // -------------------------------------------------------------------------

  instrument(id: string, view?: PointInTimeView): Instrument | undefined {
    const d = this.state.derived[id];
    if (d) return d.instrument;
    return (view ?? this.view()).rawInstrument(id);
  }

  multiplier(id: string): Decimal {
    return D(this.instrument(id)?.multiplier ?? 1);
  }

  private kindAllowed(inst: Instrument): boolean {
    return this.config.instrumentKinds.includes(inst.kind);
  }

  /** Ensure a synthetic option/futures instrument exists in state, creating it from its id. */
  ensureDerived(id: string, view: PointInTimeView): DerivedEntry | undefined {
    const existing = this.state.derived[id];
    if (existing) return existing;
    const o = parseOptionId(id);
    if (o) {
      const u = view.rawInstrument(o.underlyingId);
      if (!u || !u.optionable) return undefined;
      // Only standard monthly expirations and positive strikes on a cent grid are listed.
      const [y, m] = [Number(o.expiry.slice(0, 4)), Number(o.expiry.slice(5, 7))];
      if (!isISODate(o.expiry) || this.calendar.monthlyExpiration(y, m) !== o.expiry || o.expiry <= view.asOf) return undefined;
      if (!(o.strike > 0) || Math.round(o.strike * 100) !== o.strike * 100) return undefined;
      const spec: OptionSpec = { ...o, multiplier: 100 };
      const inst: Instrument = {
        id,
        symbol: optionSymbol(spec, u.symbol),
        name: `${u.symbol} ${o.expiry} ${o.strike} ${o.right === 'C' ? 'call' : 'put'}`,
        kind: 'option',
        assetClass: 'derivative',
        currency: 'USD',
        firstDate: view.asOf,
        provenance: 'model',
        source: 'TradingSim option model (CRR binomial, modelled volatility)',
        tradable: true,
        shortable: true,
        optionable: false,
        multiplier: 100,
        attrs: { underlyingId: o.underlyingId, expiry: o.expiry, right: o.right, strike: o.strike },
      };
      const entry = { instrument: inst, option: spec };
      this.state.derived[id] = entry;
      return entry;
    }
    const f = parseFuturesId(id);
    if (f) {
      const root = FUTURES_ROOTS.find((r) => r.root === f.root);
      if (!root || !isISODate(f.expiry) || f.expiry <= view.asOf) return undefined;
      const [fy, fm] = [Number(f.expiry.slice(0, 4)), Number(f.expiry.slice(5, 7))];
      if (fm % 3 !== 0 || this.calendar.monthlyExpiration(fy, fm) !== f.expiry) return undefined;
      const idx = view.rawInstrument(root.indexInstrumentId);
      if (!idx) return undefined;
      const spec: FuturesSpec = { ...root, expiry: f.expiry };
      const inst: Instrument = {
        id,
        symbol: `${root.root} ${f.expiry}`,
        name: `${root.name} future, expires ${f.expiry}`,
        kind: 'future',
        assetClass: 'derivative',
        currency: 'USD',
        firstDate: view.asOf,
        provenance: 'model',
        source: 'TradingSim cost-of-carry model',
        tradable: true,
        shortable: true,
        optionable: false,
        multiplier: root.multiplier,
        attrs: { root: root.root, expiry: f.expiry, tick: root.tick, indexInstrumentId: root.indexInstrumentId },
      };
      const entry = { instrument: inst, future: spec };
      this.state.derived[id] = entry;
      return entry;
    }
    return undefined;
  }

  /** Annual rate (decimal) of a series as known at the view's date; 0 if unavailable. */
  rate(view: PointInTimeView, seriesId: string | undefined): number {
    if (!seriesId) return 0;
    const key = `rate|${seriesId}|${view.asOf}`;
    if (this.cache.has(key)) return this.cache.get(key) as number;
    const v = view.latestValue(seriesId);
    const r = v ? v.value / 100 : 0;
    this.cache.set(key, r);
    return r;
  }

  private dividendsFor(view: PointInTimeView, id: string, asOf: ISODate) {
    return view
      .actions(id, addDays(asOf, -400), asOf)
      .filter((a): a is Extract<CorporateAction, { type: 'cash_dividend' }> => a.type === 'cash_dividend')
      .map((a) => ({ exDate: a.exDate, amount: a.amount }));
  }

  /** Model inputs and price for a synthetic option at a session point. */
  optionModel(spec: OptionSpec, date: ISODate, point: 'open' | 'close'): { mid: number; S: number; sigma: number; T: number; r: number; q: number } | undefined {
    const key = `opt|${spec.underlyingId}|${spec.expiry}|${spec.right}|${spec.strike}|${spec.multiplier}|${date}|${point}`;
    if (this.cache.has(key)) return this.cache.get(key) as ReturnType<Simulation['optionModel']>;
    const view = new PointInTimeView(this.md, date);
    const cal = this.calendar;
    const infoDate = point === 'open' ? cal.prevSession(date) : date;
    const infoView = new PointInTimeView(this.md, infoDate);
    const todays = view.bar(spec.underlyingId, date);
    const S = todays ? (point === 'open' ? todays.open : todays.close) : view.lastBar(spec.underlyingId, date)?.close;
    if (S === undefined) return undefined;
    const hist = infoView.barsBefore(spec.underlyingId, 61, infoDate);
    const u = view.rawInstrument(spec.underlyingId);
    const isIndex = !!u?.attrs?.indexProduct;
    const vixObs = isIndex && this.config.rates.vix ? infoView.latestValue(this.config.rates.vix) : undefined;
    const sigmaAtm = atmVol({ bars: hist, vix: vixObs?.value, isIndexProduct: isIndex });
    const sigma = skewedVol(sigmaAtm, S, spec.strike);
    const T = yearsToExpiry(spec.expiry, date, point);
    const r = Math.log(1 + this.rate(infoView, this.config.rates.riskFree));
    const q = trailingDividendYield(this.dividendsFor(infoView, spec.underlyingId, infoDate), infoDate, S);
    // Contracts adjusted for splits keep the same total deliverable: strike/multiplier are in the spec.
    // Quoted per share of the deliverable; contract value = price × multiplier.
    const mid = crrAmerican({ S, K: spec.strike, T, r, q, sigma, right: spec.right }, 150);
    const out = { mid: Math.round(mid * 100) / 100, S, sigma, T, r, q };
    this.cache.set(key, out);
    return out;
  }

  /** Synthetic futures bar for a session, derived from the index bar. */
  futuresBar(spec: FuturesSpec, date: ISODate): Bar | undefined {
    const view = new PointInTimeView(this.md, date);
    const b = view.bar(spec.indexInstrumentId, date);
    if (!b) return undefined;
    const infoView = new PointInTimeView(this.md, this.calendar.prevSession(date));
    const r = Math.log(1 + this.rate(infoView, this.config.rates.riskFree));
    const q = trailingDividendYield(this.dividendsFor(infoView, spec.dividendProxyId, infoView.asOf), infoView.asOf, view.lastBar(spec.dividendProxyId, infoView.asOf)?.close ?? 1);
    const f = (x: number) => carryPrice(x, r, q, spec.expiry, date, spec.tick);
    return { date, open: f(b.open), high: f(b.high), low: f(b.low), close: f(b.close), volume: Number.MAX_SAFE_INTEGER };
  }

  /** Price of an instrument at a session point; falls back to the last close (stale). */
  priceAt(id: string, date: ISODate, point: 'open' | 'close'): { price: Decimal; stale: boolean } | undefined {
    const inst = this.instrument(id, new PointInTimeView(this.md, date));
    if (!inst) return undefined;
    if (inst.kind === 'money_market') return { price: ONE, stale: false };
    const derived = this.state.derived[id];
    if (derived?.option) {
      const spec = derived.option;
      if (date >= spec.expiry && point === 'close') {
        const S = new PointInTimeView(this.md, date).lastBar(spec.underlyingId, date)?.close;
        if (S === undefined) return undefined;
        return { price: D(intrinsic(S, spec.strike, spec.right)).toDecimalPlaces(4), stale: false };
      }
      const m = this.optionModel(spec, date, point);
      return m ? { price: D(m.mid), stale: false } : undefined;
    }
    if (derived?.future) {
      const b = this.futuresBar(derived.future, date);
      if (b) return { price: D(point === 'open' ? b.open : b.close), stale: false };
      return undefined;
    }
    const view = new PointInTimeView(this.md, date);
    const b = view.bar(id, date);
    if (b) return { price: D(point === 'open' ? b.open : b.close), stale: false };
    const last = view.lastBar(id, date);
    return last ? { price: D(last.close), stale: true } : undefined;
  }

  // -------------------------------------------------------------------------
  // Valuation and risk
  // -------------------------------------------------------------------------

  private sortedPositionIds(): string[] {
    return Object.keys(this.state.positions).sort();
  }

  valuation(date: ISODate = this.state.decisionDate, point: 'open' | 'close' = 'close'): Valuation {
    const L = this.state.ledger;
    const cash = balance(L, ACCT.cash);
    const receivables = balance(L, ACCT.dividendsReceivable);
    const payables = balance(L, DIVIDENDS_PAYABLE).negated();
    let mmf = ZERO;
    for (const v of Object.values(this.state.accrual.mmf)) mmf = mmf.plus(v);
    const accrued = this.state.accrual.interest.plus(mmf).minus(this.state.accrual.marginInterest).minus(this.state.accrual.borrow);
    let longValue = ZERO;
    let shortValue = ZERO;
    let optionValue = ZERO;
    const marks: Valuation['marks'] = [];
    const items: ExposureItem[] = [];
    const view = new PointInTimeView(this.md, date);
    for (const id of this.sortedPositionIds()) {
      const pos = this.state.positions[id];
      const qty = positionQty(pos);
      if (qty.isZero()) continue;
      const inst = this.instrument(id, view);
      const p = this.priceAt(id, date, point);
      const priceNow = p?.price ?? ZERO;
      const mult = D(inst?.multiplier ?? 1);
      const exposureValue = qty.times(priceNow).times(mult);
      let mv = exposureValue;
      if (inst?.kind === 'future') {
        // Futures are settled to cash daily; open P&L since the last mark is unsettled.
        mv = ZERO;
        for (const lot of pos.lots) {
          const m = lot.mark ?? lot.unitBasis;
          const diff = priceNow.minus(m).times(lot.quantity).times(mult);
          mv = mv.plus(pos.side === 'long' ? diff : diff.negated());
        }
        if (pos.side === 'short') mv = mv.negated();
      }
      const signedMv = pos.side === 'long' ? mv : mv.negated();
      if (inst?.kind === 'option') optionValue = optionValue.plus(signedMv);
      else if (pos.side === 'long') longValue = longValue.plus(mv);
      else shortValue = shortValue.plus(mv);
      marks.push({ instrumentId: id, quantity: pos.side === 'long' ? qty : qty.negated(), price: priceNow, marketValue: signedMv, stale: p?.stale ?? true });
      if (inst && inst.kind !== 'option') {
        const req = cashInstrumentRequirement(this.margin, inst.kind, pos.side, qty, priceNow, mult);
        items.push({ instrumentId: id, kind: inst.kind, side: pos.side, quantity: qty, price: priceNow, multiplier: mult, exposure: inst.kind === 'future' ? exposureValue : req.exposure, initial: req.initial, maintenance: req.maintenance });
      }
    }
    const opt = this.optionRequirements(date, point);
    items.push(...opt.items);
    const equity = cash.plus(receivables).minus(payables).plus(accrued).plus(longValue).minus(shortValue).plus(optionValue);
    const reservedCash = opt.cashRequirement;
    const risk = assessAccount(this.margin, equity, cash.minus(reservedCash), items);
    return { date, cash, receivables, payables, accrued, longValue, shortValue, optionValue, equity, marks, items, optionCashRequirement: reservedCash, risk };
  }

  /**
   * Requirements for option positions (SIMULATION_RULES.md §10). Short legs
   * are covered by stock first (calls), then paired with long options (spreads),
   * then cash-secured (puts) or uncovered.
   */
  optionRequirements(date: ISODate, point: 'open' | 'close' = 'close', positions = this.state.positions) {
    const items: ExposureItem[] = [];
    let cashRequirement = ZERO;
    const legs: Record<string, Array<{ id: string; spec: OptionSpec; side: 'long' | 'short'; qty: Decimal; price: Decimal }>> = {};
    for (const id of Object.keys(positions).sort()) {
      const d = this.state.derived[id];
      if (!d?.option) continue;
      const pos = positions[id];
      const qty = positionQty(pos);
      if (qty.isZero()) continue;
      const p = this.priceAt(id, date, point);
      (legs[d.option.underlyingId] ??= []).push({ id, spec: d.option, side: pos.side, qty, price: p?.price ?? ZERO });
    }
    const classification: Record<string, string> = {};
    for (const underlyingId of Object.keys(legs).sort()) {
      const ls = legs[underlyingId];
      const upos = positions[underlyingId];
      let freeShares = upos && upos.side === 'long' ? positionQty(upos) : ZERO;
      const S = D(this.priceAt(underlyingId, date, point)?.price ?? 0);
      const longs = ls.filter((l) => l.side === 'long').map((l) => ({ ...l, free: l.qty }));
      for (const l of longs) {
        const mult = D(l.spec.multiplier);
        const mv = l.qty.times(l.price).times(mult);
        items.push({ instrumentId: l.id, kind: 'option', side: 'long', quantity: l.qty, price: l.price, multiplier: mult, exposure: mv, initial: mv, maintenance: mv });
      }
      const shorts = ls.filter((l) => l.side === 'short').sort((a, b) => a.spec.strike - b.spec.strike || (a.id < b.id ? -1 : 1));
      for (const s of shorts) {
        const mult = D(s.spec.multiplier);
        let remaining = s.qty;
        let req = ZERO;
        const parts: string[] = [];
        const K = D(s.spec.strike);
        if (s.spec.right === 'C') {
          const coverable = dmin(remaining, freeShares.div(mult).floor());
          if (coverable.gt(0)) {
            freeShares = freeShares.minus(coverable.times(mult));
            remaining = remaining.minus(coverable);
            parts.push('stock_covered');
          }
        }
        if (remaining.gt(0)) {
          const candidates = longs
            .filter((l) => l.spec.right === s.spec.right && l.spec.expiry >= s.spec.expiry && l.free.gt(0))
            .sort((a, b) => (s.spec.right === 'C' ? a.spec.strike - b.spec.strike : b.spec.strike - a.spec.strike));
          for (const l of candidates) {
            if (remaining.isZero()) break;
            const n = dmin(remaining, l.free);
            l.free = l.free.minus(n);
            remaining = remaining.minus(n);
            const diff = s.spec.right === 'C' ? D(l.spec.strike).minus(K) : K.minus(D(l.spec.strike));
            req = req.plus(dmax(ZERO, diff).times(mult).times(n));
            parts.push('spread');
          }
        }
        if (remaining.gt(0)) {
          if (s.spec.right === 'P' && (this.config.accountType === 'cash' || this.config.optionsLevel < 4)) {
            const r = K.times(mult).times(remaining);
            req = req.plus(r);
            cashRequirement = cashRequirement.plus(r);
            parts.push('cash_secured');
          } else {
            const otm = s.spec.right === 'C' ? dmax(ZERO, K.minus(S)) : dmax(ZERO, S.minus(K));
            const base = s.spec.right === 'C' ? S.times('0.10') : K.times('0.10');
            const perUnit = dmax(S.times('0.20').minus(otm), base).plus(s.price);
            req = req.plus(perUnit.times(mult).times(remaining));
            parts.push('uncovered');
          }
        }
        classification[s.id] = [...new Set(parts)].join('+');
        const mv = s.qty.times(s.price).times(mult);
        // Short option: market value is a liability already in equity; requirement is the risk reserve.
        items.push({ instrumentId: s.id, kind: 'option', side: 'short', quantity: s.qty, price: s.price, multiplier: mult, exposure: mv, initial: req, maintenance: req });
      }
    }
    return { items, cashRequirement, classification };
  }

  private reservedBuyingPower(excludeOrderId?: string): Decimal {
    let r = ZERO;
    for (const o of this.state.orders) {
      if (o.id === excludeOrderId) continue;
      if (o.status === 'working' || o.status === 'partially_filled' || o.status === 'pending_activation') r = r.plus(o.reserved);
    }
    return r;
  }

  /**
   * Buying power that waiting market sales of long positions will release before an order
   * executing in `phase` (SIMULATION_RULES §4: sales are processed before purchases in every
   * session, so their proceeds can pay for purchases placed in the same week). Valued against
   * the player: proceeds at the estimated execution price less 2 % (the same buffer purchases
   * reserve), less commission and fees; the requirement freed is recomputed with the margin model.
   * Limit and stop sales are not counted (they may not execute). If a sale raises less than this
   * at execution, the purchase is reduced or rejected there for lack of buying power.
   */
  pendingSaleCredit(phase: 'open' | 'close' = 'open', excludeOrderId?: string): Decimal {
    const sells = this.state.orders.filter(
      (o) => this.isOpenOrder(o) && o.id !== excludeOrderId && o.action === 'sell' && o.type === 'market' && o.source === 'player' && (phase === 'close' || this.orderPhase(o) === 'open'),
    );
    if (!sells.length) return ZERO;
    const v = this.valuation();
    const items = v.items.map((it) => ({ ...it }));
    let cashIn = ZERO;
    let equityChange = ZERO;
    for (const o of sells) {
      const inst = this.instrument(o.instrumentId);
      const pos = this.state.positions[o.instrumentId];
      const ref = this.referencePrice(o.instrumentId);
      if (!inst || !pos || pos.side !== 'long' || !ref) continue;
      const item = items.find((it) => it.instrumentId === o.instrumentId && it.side === 'long' && it.kind === inst.kind);
      const qty = dmin(o.quantity.minus(o.filledQuantity), item ? item.quantity : positionQty(pos));
      if (qty.lte(0)) continue;
      const spec: OrderSpec = { instrumentId: o.instrumentId, action: 'sell', type: 'market', quantity: qty.toString(), tif: 'day' };
      const est = this.estimate(spec, this.parseSpec(spec), ref);
      const proceeds = dmax(ZERO, est.total.minus(est.notional.times('0.02')));
      const mult = D(inst.multiplier ?? 1);
      cashIn = cashIn.plus(proceeds);
      equityChange = equityChange.plus(proceeds.minus(qty.times(ref).times(mult)));
      if (item) {
        item.quantity = item.quantity.minus(qty);
        const req = cashInstrumentRequirement(this.margin, inst.kind, 'long', item.quantity, item.price, item.multiplier);
        item.initial = req.initial;
        item.maintenance = req.maintenance;
        item.exposure = req.exposure;
      }
    }
    if (cashIn.isZero()) return ZERO;
    const after = assessAccount(this.margin, v.equity.plus(equityChange), v.cash.minus(v.optionCashRequirement).plus(cashIn), items);
    return money(dmax(ZERO, after.buyingPower.minus(v.risk.buyingPower)));
  }

  /** Account summary at the decision point. */
  account() {
    const v = this.valuation();
    const reserved = this.reservedBuyingPower();
    const saleCredit = this.pendingSaleCredit('open');
    const settledCash = v.cash.minus(this.state.unsettled.reduce((s, u) => s.plus(u.amount), ZERO));
    return {
      date: this.state.decisionDate,
      equity: v.equity,
      cash: v.cash,
      settledCash,
      marginLoan: dmax(ZERO, v.cash.negated()),
      receivables: v.receivables,
      payables: v.payables,
      accrued: v.accrued,
      longValue: v.longValue,
      shortValue: v.shortValue,
      optionValue: v.optionValue,
      buyingPower: dmax(ZERO, v.risk.buyingPower.plus(saleCredit).minus(reserved)),
      /** Part of buyingPower that comes from waiting market sales (paid when they execute, before purchases). */
      pendingSaleCredit: saleCredit,
      reserved,
      maintenanceRequirement: v.risk.maintenanceRequirement,
      initialRequirement: v.risk.initialRequirement,
      excessEquity: v.risk.excessEquity,
      leverage: v.risk.leverage,
      grossExposure: v.risk.grossExposure,
      netExposure: v.risk.netExposure,
      marginCall: v.risk.marginCall,
      optionCashRequirement: v.optionCashRequirement,
      goodFaithViolations: this.state.goodFaithViolations,
      valuation: v,
    };
  }

  // -------------------------------------------------------------------------
  // Order entry
  // -------------------------------------------------------------------------

  private parseSpec(spec: OrderSpec) {
    const view = this.view();
    const inst = this.state.derived[spec.instrumentId]?.instrument ?? view.instrument(spec.instrumentId) ?? undefined;
    let instrument: Instrument | undefined = inst as Instrument | undefined;
    let createdDerived = false;
    if (!instrument) {
      instrument = this.ensureDerived(spec.instrumentId, view)?.instrument;
      createdDerived = !!instrument;
    }
    try {
      return this.parseSpecInner(spec, view, instrument);
    } catch (e) {
      if (createdDerived) delete this.state.derived[spec.instrumentId];
      throw e;
    }
  }

  private parseSpecInner(spec: OrderSpec, view: PointInTimeView, instrument: Instrument | undefined) {
    if (!instrument) throw new SimulationError('instrument_unavailable', `Instrument ${spec.instrumentId} is not available on ${this.state.decisionDate}`);
    const vis = view.instrument(spec.instrumentId);
    if (vis && vis.status === 'delisted') throw new SimulationError('instrument_unavailable', `${instrument.symbol} has been delisted`);
    if (!instrument.tradable) throw new SimulationError('not_allowed', `${instrument.symbol} is not tradable`);
    if (!this.kindAllowed(instrument)) throw new SimulationError('not_allowed', `${instrument.kind.replace('_', ' ')} trading is disabled in this game`);
    if (this.config.instrumentIds && !this.config.instrumentIds.includes(instrument.id) && !this.state.derived[instrument.id]) {
      throw new SimulationError('not_allowed', `${instrument.symbol} is outside this game's investment universe`);
    }
    if (this.config.limits?.restricted?.includes(instrument.id)) throw new SimulationError('limit_violation', `${instrument.symbol} is a restricted instrument in this mandate`);
    const parseDec = (s: string | undefined, label: string) => {
      if (s === undefined || s === '') return undefined;
      let d: Decimal;
      try {
        d = D(s);
      } catch {
        throw new SimulationError('invalid_order', `${label} is not a number`);
      }
      if (!d.isFinite() || d.lte(0)) throw new SimulationError('invalid_order', `${label} must be positive`);
      return d;
    };
    const quantity = parseDec(spec.quantity, 'Quantity');
    const notional = parseDec(spec.notional, 'Amount');
    const limitPrice = parseDec(spec.limitPrice, 'Limit price');
    const stopPrice = parseDec(spec.stopPrice, 'Stop price');
    const takeProfit = parseDec(spec.takeProfit, 'Take-profit price');
    const stopLoss = parseDec(spec.stopLoss, 'Stop-loss price');
    const trailValue = spec.trail ? parseDec(spec.trail.value, 'Trail') : undefined;
    return { instrument, quantity, notional, limitPrice, stopPrice, takeProfit, stopLoss, trailValue };
  }

  /** Run fn; synthetic instruments it creates are removed afterwards unless keep() is called. */
  private transientDerived<T>(fn: (keep: () => void) => T): T {
    const before = new Set(Object.keys(this.state.derived));
    let kept = false;
    try {
      return fn(() => {
        kept = true;
      });
    } finally {
      if (!kept) for (const k of Object.keys(this.state.derived)) if (!before.has(k)) delete this.state.derived[k];
    }
  }

  private validateSpec(spec: OrderSpec, p: ReturnType<Simulation['parseSpec']>, excludeOrderId?: string, opts: { skipBuyingPower?: boolean } = {}) {
    const inst = p.instrument;
    const warnings: string[] = [];
    if (!['buy', 'sell', 'short', 'cover'].includes(spec.action)) throw new SimulationError('invalid_order', 'Unknown order action');
    if (!['market', 'limit', 'stop', 'stop_limit', 'trailing_stop'].includes(spec.type)) throw new SimulationError('invalid_order', 'Unknown order type');
    if (!['day', 'gtc', 'gtd'].includes(spec.tif)) throw new SimulationError('invalid_order', 'Unknown time in force');
    if (spec.tif === 'gtd') {
      if (!spec.gtdDate || !isISODate(spec.gtdDate)) throw new SimulationError('invalid_order', 'Good-till-date orders need a valid date');
      if (spec.gtdDate <= this.state.decisionDate) throw new SimulationError('invalid_order', 'The good-till date must be after the current date');
    }
    if (p.notional && p.quantity) throw new SimulationError('invalid_order', 'Give either a quantity or a dollar amount, not both');
    if (p.notional) {
      if (spec.action !== 'buy' || spec.type !== 'market') throw new SimulationError('invalid_order', 'Dollar-amount orders must be market buy orders');
      if (!this.config.allowFractional && inst.kind !== 'mutual_fund' && inst.kind !== 'money_market') {
        throw new SimulationError('invalid_order', 'Dollar-amount orders require fractional shares (enable them in game settings)');
      }
    } else if (!p.quantity) throw new SimulationError('invalid_order', 'Quantity is required');
    const q = p.quantity;
    const wholeOnly = !this.config.allowFractional || inst.kind === 'option' || inst.kind === 'future';
    if (q && wholeOnly && !q.isInteger()) throw new SimulationError('invalid_order', inst.kind === 'option' || inst.kind === 'future' ? 'Contracts must be whole numbers' : 'Fractional shares are disabled in this game');
    if (q && q.decimalPlaces() > 6) throw new SimulationError('invalid_order', 'Quantity supports at most 6 decimal places');
    const needsLimit = spec.type === 'limit' || spec.type === 'stop_limit';
    const needsStop = spec.type === 'stop' || spec.type === 'stop_limit';
    if (needsLimit && !p.limitPrice) throw new SimulationError('invalid_order', 'A limit price is required');
    if (needsStop && !p.stopPrice) throw new SimulationError('invalid_order', 'A stop price is required');
    if (spec.type === 'trailing_stop') {
      if (!spec.trail || !p.trailValue) throw new SimulationError('invalid_order', 'A trailing amount or percentage is required');
      if (spec.trail.kind === 'percent' && p.trailValue.gte(100)) throw new SimulationError('invalid_order', 'Trailing percentage must be below 100');
    }
    if (inst.kind === 'mutual_fund' || inst.kind === 'money_market') {
      if (spec.type !== 'market') throw new SimulationError('invalid_order', 'Funds trade once a day at NAV: only market orders are accepted');
      if (spec.action === 'short' || spec.action === 'cover') throw new SimulationError('not_allowed', 'Funds cannot be sold short');
    }
    if (inst.kind === 'option' && spec.type !== 'market' && spec.type !== 'limit') {
      throw new SimulationError('invalid_order', 'Synthetic options accept market and limit orders only');
    }
    if ((p.takeProfit || p.stopLoss) && !(spec.action === 'buy' || spec.action === 'short')) {
      throw new SimulationError('invalid_order', 'Take-profit and stop-loss attachments are for opening orders');
    }
    if ((p.takeProfit || p.stopLoss) && (inst.kind === 'option' || inst.kind === 'mutual_fund' || inst.kind === 'money_market')) {
      throw new SimulationError('invalid_order', 'Bracket attachments are available for stocks, ETFs and futures');
    }

    const pos = this.state.positions[inst.id];
    const held = positionQty(pos);
    if (spec.action === 'buy' && pos?.side === 'short' && held.gt(0)) throw new SimulationError('invalid_order', 'You are short this instrument: use Cover to buy it back');
    if (spec.action === 'short' && pos?.side === 'long' && held.gt(0)) throw new SimulationError('invalid_order', 'You hold this instrument long: sell it before opening a short position');
    if (spec.action === 'sell') {
      if (!pos || pos.side !== 'long' || held.isZero()) throw new SimulationError('insufficient_position', 'You have no long position to sell');
      if (q && q.gt(held)) throw new SimulationError('insufficient_position', `You hold ${held.toString()} units; you cannot sell ${q.toString()}`);
    }
    if (spec.action === 'cover') {
      if (!pos || pos.side !== 'short' || held.isZero()) throw new SimulationError('insufficient_position', 'You have no short position to cover');
      if (q && q.gt(held)) throw new SimulationError('insufficient_position', `You are short ${held.toString()} units; you cannot cover ${q.toString()}`);
    }
    if (spec.action === 'short') {
      if (inst.kind === 'option') {
        if (this.config.optionsLevel < 1) throw new SimulationError('not_allowed', 'Options writing is disabled in this game');
      } else {
        if (this.config.accountType !== 'margin' || !this.config.allowShort) throw new SimulationError('not_allowed', 'Short selling requires a margin account with shorting enabled');
        if (!inst.shortable) throw new SimulationError('not_allowed', `${inst.symbol} is not available to borrow`);
      }
    }
    if (inst.kind === 'future' && (this.config.accountType !== 'margin' || !this.config.allowFutures)) {
      throw new SimulationError('not_allowed', 'Futures require a margin account with futures enabled');
    }
    if (inst.kind === 'option') {
      if (this.config.optionsLevel < 1) throw new SimulationError('not_allowed', 'Options are disabled in this game');
      const spec2 = this.state.derived[inst.id]!.option!;
      if (spec2.expiry <= this.state.decisionDate) throw new SimulationError('invalid_order', 'This option has expired');
    }

    // Reference price for estimates.
    const ref = this.referencePrice(inst.id);
    if (!ref) throw new SimulationError('data_unavailable', `No price is available for ${inst.symbol} yet`);
    if (spec.action === 'short' && inst.kind !== 'option' && inst.kind !== 'future' && ref.lt(1)) {
      throw new SimulationError('not_allowed', 'Stocks below $1.00 cannot be sold short');
    }

    // Option level checks on the hypothetical position.
    if (inst.kind === 'option') this.checkOptionLevel(spec, inst, q ?? ZERO);
    // Selling shares that cover written calls would leave them uncovered.
    if (spec.action === 'sell' && q && this.config.optionsLevel < 4) {
      const hypothetical = this.clonePositions();
      const hp = hypothetical[inst.id];
      if (hp) consumeFifo(hp, q);
      const req = this.optionRequirements(this.state.decisionDate, 'close', hypothetical);
      if (Object.values(req.classification).some((c) => c.includes('uncovered'))) {
        throw new SimulationError('not_allowed', 'These shares cover written calls; buy the calls back first (uncovered calls need options level 4)');
      }
    }

    const est = this.estimate(spec, p, ref);
    // Buying-power check for opening orders.
    const acct = this.account();
    const reservedOther = this.reservedBuyingPower(excludeOrderId);
    // Waiting market sales that execute first count towards what this order can use.
    const saleCredit = spec.action === 'buy' || spec.action === 'short' ? this.pendingSaleCredit(this.orderPhaseFor(inst), excludeOrderId) : ZERO;
    const bpBefore = dmax(ZERO, acct.valuation.risk.buyingPower.plus(saleCredit).minus(reservedOther));
    let bpAfter = bpBefore;
    const opening = spec.action === 'buy' || spec.action === 'short';
    if (opening) {
      bpAfter = bpBefore.minus(est.reserve);
      if (bpAfter.lt(0) && !opts.skipBuyingPower) {
        throw new SimulationError(
          'insufficient_buying_power',
          `Estimated cost ${est.reserve.toFixed(2)} exceeds available buying power ${bpBefore.toFixed(2)}`,
          { required: est.reserve.toFixed(2), available: bpBefore.toFixed(2) },
        );
      }
    }

    // Mandate limits (portfolio manager mode).
    const lim = this.config.limits;
    if (lim && opening) {
      const eq = acct.equity;
      const cur = acct.valuation.marks.find((m) => m.instrumentId === inst.id)?.marketValue.abs() ?? ZERO;
      const newWeight = eq.gt(0) ? cur.plus(est.notional).div(eq) : ZERO;
      if (lim.maxPositionWeight !== undefined && newWeight.gt(lim.maxPositionWeight)) {
        throw new SimulationError('limit_violation', `Mandate limit: a position may not exceed ${(lim.maxPositionWeight * 100).toFixed(0)} % of equity (this order would make it ${newWeight.times(100).toFixed(1)} %)`);
      }
      const gross = acct.grossExposure.plus(est.notional);
      if (lim.maxGrossLeverage !== undefined && eq.gt(0) && gross.div(eq).gt(lim.maxGrossLeverage)) {
        throw new SimulationError('limit_violation', `Mandate limit: gross exposure may not exceed ${lim.maxGrossLeverage}× equity`);
      }
      if (lim.minCashWeight !== undefined && spec.action === 'buy' && eq.gt(0) && acct.cash.minus(est.total).div(eq).lt(lim.minCashWeight)) {
        throw new SimulationError('limit_violation', `Mandate limit: keep at least ${(lim.minCashWeight * 100).toFixed(0)} % in cash`);
      }
    }

    // Educational warnings (never advice).
    if (spec.type === 'market' && inst.kind !== 'mutual_fund' && inst.kind !== 'money_market') {
      warnings.push('Market orders fill at the next session\'s opening price, which can differ from the last close, especially after news.');
    }
    if (spec.type === 'stop' || spec.type === 'trailing_stop') {
      warnings.push('If the price gaps through your stop at the open, the fill is at the open price, which can be worse than the stop.');
    }
    if (spec.type === 'stop' && p.stopPrice) {
      const buy = isBuySide(spec.action);
      if ((buy && p.stopPrice.lte(ref)) || (!buy && p.stopPrice.gte(ref))) warnings.push('The stop price is already on the other side of the last close: it will trigger at the next open.');
    }
    if (spec.action === 'short' && inst.kind !== 'option') {
      warnings.push('A short position has theoretically unlimited loss, pays borrow fees and any dividends, and can be liquidated in a margin call.');
    }
    if (inst.kind === 'option') {
      warnings.push('Model-priced option: prices come from a pricing model (see Simulation rules §10), not historical quotes.');
      if (spec.action === 'short') warnings.push('Writing options can lead to assignment at expiration or, for calls, before an ex-dividend date.');
    }
    if (inst.kind === 'future') warnings.push('Model-priced future: daily settlement moves cash every session; losses can exceed the initial margin.');
    if (acct.equity.gt(0) && opening && est.notional.div(acct.equity).gt('0.25')) {
      warnings.push(`This order is about ${est.notional.div(acct.equity).times(100).toFixed(0)} % of your equity: consider concentration risk.`);
    }
    if (this.config.accountType === 'margin' && opening && bpAfter.lt(est.reserve)) {
      warnings.push('This order uses a large share of your remaining buying power; a moderate adverse move could trigger a margin call.');
    }
    return { ref, est, bpBefore, bpAfter, saleCredit, warnings };
  }

  private clonePositions(): Record<string, Position> {
    const out: Record<string, Position> = {};
    for (const [k, v] of Object.entries(this.state.positions)) out[k] = { ...v, lots: v.lots.map((l) => ({ ...l })) };
    return out;
  }

  private checkOptionLevel(spec: OrderSpec, inst: Instrument, q: Decimal) {
    const level = this.config.optionsLevel;
    const o = this.state.derived[inst.id]!.option!;
    if (spec.action === 'buy') {
      if (level >= 2) return;
      // Level 1: protective puts only.
      const upos = this.state.positions[o.underlyingId];
      const shares = upos?.side === 'long' ? positionQty(upos) : ZERO;
      const longPuts = Object.entries(this.state.positions)
        .filter(([id, p]) => this.state.derived[id]?.option?.underlyingId === o.underlyingId && this.state.derived[id]?.option?.right === 'P' && p.side === 'long')
        .reduce((s, [, p]) => s.plus(positionQty(p)), ZERO);
      if (o.right === 'P' && shares.gte(longPuts.plus(q).times(o.multiplier))) return;
      throw new SimulationError('not_allowed', 'Options level 1 allows only protective puts, covered calls and cash-secured puts. Buying calls or puts needs level 2.');
    }
    if (spec.action !== 'short') return;
    const hypothetical = this.clonePositions();
    const hp = (hypothetical[inst.id] ??= { instrumentId: inst.id, side: 'short', lots: [] });
    if (hp.side === 'long' && positionQty(hp).gt(0)) throw new SimulationError('invalid_order', 'You are long this option: sell it to close instead');
    hp.lots.push({ id: 'tmp', openDate: this.state.decisionDate, quantity: q, unitBasis: ZERO, basis: ZERO });
    const req = this.optionRequirements(this.state.decisionDate, 'close', hypothetical);
    const cls = req.classification[inst.id] ?? '';
    if (cls.includes('uncovered')) {
      if (level < 4 || this.config.accountType !== 'margin') throw new SimulationError('not_allowed', 'This would be an uncovered (naked) option: it requires options level 4 and a margin account');
      return;
    }
    if (cls.includes('spread') && level < 3) throw new SimulationError('not_allowed', 'Spreads require options level 3');
  }

  referencePrice(id: string): Decimal | undefined {
    const inst = this.instrument(id);
    if (!inst) return undefined;
    return this.priceAt(id, this.state.decisionDate, 'close')?.price;
  }

  private estimate(spec: OrderSpec, p: ReturnType<Simulation['parseSpec']>, ref: Decimal) {
    const inst = p.instrument;
    const mult = D(inst.multiplier ?? 1);
    const buy = isBuySide(spec.action);
    const view = this.view();
    const prior = view.barsBefore(inst.id, 20);
    const adv = averageDollarVolume(prior);
    const isOption = inst.kind === 'option';
    let base = ref;
    if (spec.type === 'limit' && p.limitPrice) base = buy ? dmin(ref, p.limitPrice) : dmax(ref, p.limitPrice);
    if ((spec.type === 'stop' || spec.type === 'stop_limit') && p.stopPrice) base = buy ? dmax(ref, p.stopPrice) : dmin(ref, p.stopPrice);
    let estPrice: Decimal;
    if (isOption) {
      const hs = optionHalfSpread(base, this.config.realism);
      estPrice = buy ? base.plus(hs) : dmax(ZERO, base.minus(hs));
    } else {
      const h = inst.kind === 'future' ? D('0.0001') : halfSpreadFor(base, adv, this.state.decisionDate, this.config.realism, inst.kind);
      const lastVol = prior.length ? prior[prior.length - 1].volume : 0;
      const qtyGuess = p.quantity ?? (p.notional ? p.notional.div(base) : ZERO);
      const s = spec.type === 'limit' ? ZERO : slippageFor(qtyGuess, lastVol, this.config.realism, inst.kind);
      estPrice = buy ? base.times(ONE.plus(h).plus(s)) : base.times(ONE.minus(h).minus(s));
    }
    let qty = p.quantity ?? ZERO;
    if (p.notional) qty = qtyDown(p.notional.div(estPrice.times(mult)), true);
    const notional = money(qty.times(estPrice).times(mult));
    const comm = commissionFor(this.config.commission, this.state.decisionDate, inst.kind, qty, notional);
    const fees = regulatoryFee(spec.action, notional, this.config.realism, inst.kind);
    const implicit = money(estPrice.minus(base).abs().times(qty).times(mult));
    const total = buy ? notional.plus(comm).plus(fees) : notional.minus(comm).minus(fees);
    // Buying power consumed by an opening order.
    let reserve = ZERO;
    if (spec.action === 'buy' || spec.action === 'short') {
      const buffered = spec.type === 'market' || spec.type === 'stop' || spec.type === 'trailing_stop' ? notional.times('1.02') : notional;
      if (this.config.accountType === 'cash') {
        reserve = spec.action === 'buy' ? money(buffered.plus(comm).plus(fees)) : ZERO;
        if (isOption && spec.action === 'short') {
          const o = this.state.derived[inst.id]!.option!;
          if (o.right === 'P') reserve = money(D(o.strike).times(mult).times(qty));
        }
      } else if (inst.kind === 'future') {
        reserve = money(D(qty).times(estPrice).times(mult).times(this.margin.futuresInitial).div(this.margin.initialRate));
      } else if (isOption) {
        // Option premium cannot be margined: consumes 2× buying power (BP is 2× excess equity).
        reserve = spec.action === 'buy' ? money(notional.plus(comm).div(this.margin.initialRate)) : ZERO;
        if (spec.action === 'short') {
          const hypothetical = this.clonePositions();
          const hp = (hypothetical[inst.id] ??= { instrumentId: inst.id, side: 'short', lots: [] });
          const before = this.optionRequirements(this.state.decisionDate, 'close').items.reduce((s, i) => s.plus(i.initial), ZERO);
          hp.lots.push({ id: 'tmp', openDate: this.state.decisionDate, quantity: qty, unitBasis: ref, basis: ZERO });
          const after = this.optionRequirements(this.state.decisionDate, 'close', hypothetical).items.reduce((s, i) => s.plus(i.initial), ZERO);
          reserve = money(dmax(ZERO, after.minus(before)).div(this.margin.initialRate));
        }
      } else {
        reserve = money(buffered.plus(comm).plus(fees));
      }
    }
    return { qty, price: px6(estPrice), notional, commission: comm, fees, implicit, total, reserve, base };
  }

  previewOrder(spec: OrderSpec): OrderPreview {
    this.assertActive();
    return this.transientDerived(() => this.previewInner(spec));
  }

  private previewInner(spec: OrderSpec): OrderPreview {
    const p = this.parseSpec(spec);
    const v = this.validateSpec(spec, p);
    const inst = p.instrument;
    const marginReq =
      this.config.accountType === 'margin' && (spec.action === 'buy' || spec.action === 'short') ? money(v.est.reserve.times(this.margin.initialRate)) : ZERO;
    const executionNote =
      inst.kind === 'mutual_fund' || inst.kind === 'money_market'
        ? 'Executes at the closing NAV of the next session.'
        : inst.kind === 'option'
          ? 'Executes at the next session\'s opening model price plus the modelled half-spread.'
          : spec.type === 'market'
            ? 'Executes at the next session\'s open plus modelled spread and slippage.'
            : 'Evaluated against each session\'s open, high and low under the conservative policy (Simulation rules §4.2).';
    return {
      instrumentId: inst.id,
      symbol: inst.symbol,
      action: spec.action,
      type: spec.type,
      quantity: v.est.qty.toString(),
      multiplier: inst.multiplier ?? 1,
      referencePrice: v.ref.toFixed(4),
      estimatedPrice: v.est.price.toFixed(4),
      estimatedNotional: v.est.notional.toFixed(2),
      estimatedCommission: v.est.commission.toFixed(2),
      estimatedFees: v.est.fees.toFixed(2),
      estimatedCharges: v.est.commission.plus(v.est.fees).toFixed(2),
      estimatedImplicitCost: v.est.implicit.toFixed(2),
      estimatedTotal: v.est.total.toFixed(2),
      buyingPowerBefore: v.bpBefore.toFixed(2),
      buyingPowerAfter: v.bpAfter.toFixed(2),
      buyingPowerUsed: v.bpBefore.minus(v.bpAfter).toFixed(2),
      buyingPowerFromSales: v.saleCredit.toFixed(2),
      marginRequirement: marginReq.toFixed(2),
      warnings: v.warnings,
      provenance: inst.provenance,
      executionNote,
      ...this.weightsAround(inst, spec.action, v.est.qty, v.ref),
      leverage: this.leverageView(inst, spec.action, v.est.qty, v.ref),
    };
  }

  /**
   * What borrowing this order implies, valued at the latest close with other positions unchanged:
   * positions controlled against the player's own money (equity), leverage before and after,
   * the price of this instrument at which equity would fall to the maintenance requirement
   * (a margin call), and the change in account value if its price moved by ±10 % or ±20 %.
   * Only for margin accounts and short sales of shares; options and futures have their own pages.
   */
  private leverageView(inst: Instrument, action: OrderAction, qty: Decimal, refPrice: Decimal): LeverageView | null {
    if (inst.kind === 'option' || inst.kind === 'future' || inst.kind === 'money_market') return null;
    if (this.config.accountType !== 'margin' && action !== 'short') return null;
    const v = this.valuation();
    const equity = v.equity;
    if (equity.lte(0)) return null;
    const mark = v.marks.find((m) => m.instrumentId === inst.id);
    const price = mark ? mark.price : refPrice;
    const mult = D(inst.multiplier ?? 1);
    const pos = this.state.positions[inst.id];
    const held = pos ? positionQty(pos).abs() : ZERO;
    const signedHeld = pos?.side === 'short' ? held.negated() : held;
    const delta = action === 'buy' || action === 'cover' ? qty : qty.negated();
    const signedAfter = signedHeld.plus(delta);
    const valueBefore = signedHeld.times(price).times(mult);
    const valueAfter = signedAfter.times(price).times(mult);
    const grossAfter = v.risk.grossExposure.minus(valueBefore.abs()).plus(valueAfter.abs());
    const others = v.items.filter((it) => it.instrumentId !== inst.id);
    const maintOthers = others.reduce((a, it) => a.plus(it.maintenance), ZERO);
    // Margin-call price for this instrument, other positions held constant: where equity meets the
    // maintenance requirement, found with the margin model itself (so the $5-a-share minimum for
    // low-priced shorts and fully paid funds are handled too).
    let callPrice: Decimal | null = null;
    const absQty = signedAfter.abs();
    if (absQty.gt(0)) {
      const side = signedAfter.gt(0) ? 'long' : 'short';
      const surplus = (p: Decimal) =>
        equity.plus(signedAfter.times(p.minus(price)).times(mult)).minus(maintOthers).minus(cashInstrumentRequirement(this.margin, inst.kind, side, absQty, p, mult).maintenance);
      if (side === 'long') {
        // Surplus rises with the price: a call below the latest close if it is negative near zero.
        const floor = D('0.0001');
        if (surplus(floor).lt(0)) {
          let lo = floor;
          let hi = price;
          if (surplus(hi).lte(0)) callPrice = price;
          else {
            for (let i = 0; i < 80; i++) {
              const mid = lo.plus(hi).div(2);
              if (surplus(mid).lt(0)) lo = mid;
              else hi = mid;
            }
            callPrice = hi;
          }
        }
      } else {
        // Surplus falls as the price rises: search upwards from the latest close.
        if (surplus(price).lte(0)) callPrice = price;
        else {
          let lo = price;
          let hi = price.times(2);
          let n = 0;
          while (surplus(hi).gt(0) && n++ < 60) {
            lo = hi;
            hi = hi.times(2);
          }
          if (surplus(hi).lte(0)) {
            for (let i = 0; i < 80; i++) {
              const mid = lo.plus(hi).div(2);
              if (surplus(mid).gt(0)) lo = mid;
              else hi = mid;
            }
            callPrice = lo;
          }
        }
      }
    }
    const scenarios = [-0.2, -0.1, 0.1, 0.2].map((move) => {
      const change = valueAfter.times(move);
      return { move, accountChange: change.toFixed(2), accountChangePct: change.div(equity).toFixed(4) };
    });
    return {
      equity: equity.toFixed(2),
      positionValue: valueAfter.abs().toFixed(2),
      side: signedAfter.lt(0) ? 'short' : 'long',
      grossExposure: grossAfter.toFixed(2),
      borrowed: dmax(ZERO, grossAfter.minus(equity)).toFixed(2),
      leverageBefore: v.risk.grossExposure.div(equity).toFixed(2),
      leverageAfter: grossAfter.div(equity).toFixed(2),
      maxLeverage: this.margin.maxLeverage.toFixed(2),
      marginCallPrice: callPrice ? callPrice.toFixed(2) : null,
      marginCallMove: callPrice && price.gt(0) ? callPrice.div(price).minus(1).toFixed(4) : null,
      price: price.toFixed(4),
      scenarios,
    };
  }

  /**
   * The position's share of account value now and once this order has filled, both valued at
   * the latest close (so a sale of the whole position is 0 % after, whatever its execution price).
   */
  private weightsAround(inst: Instrument, action: OrderAction, qty: Decimal, refPrice: Decimal): { positionWeightBefore: string | null; positionWeightAfter: string | null } {
    const none = { positionWeightBefore: null, positionWeightAfter: null };
    if (inst.kind === 'option' || inst.kind === 'future') return none;
    const val = this.valuation();
    if (val.equity.lte(0)) return none;
    const mark = val.marks.find((m) => m.instrumentId === inst.id);
    const price = mark ? mark.price : refPrice;
    const mult = D(inst.multiplier ?? 1);
    const pos = this.state.positions[inst.id];
    const held = pos ? positionQty(pos).abs() : ZERO;
    const signedHeld = pos?.side === 'short' ? held.negated() : held;
    const delta = action === 'buy' || action === 'cover' ? qty : qty.negated();
    const before = signedHeld.times(price).times(mult);
    const after = signedHeld.plus(delta).times(price).times(mult);
    return { positionWeightBefore: before.abs().div(val.equity).toFixed(4), positionWeightAfter: after.abs().div(val.equity).toFixed(4) };
  }

  /**
   * The largest quantity this order could have and still be accepted now, found
   * with the same validation as order entry (buying power and its reserve,
   * commissions, holdings, mandate limits), so a "Max" button can never
   * disagree with the engine. Closing orders are limited by the position held, and by
   * anything that stops part of it being sold (shares covering written calls, for example).
   */
  maxOrderQuantity(spec: Omit<OrderSpec, 'quantity' | 'notional'>): { quantity: string; limitedBy: 'position' | 'buying_power' | 'rules' } {
    this.assertActive();
    const held = positionQty(this.state.positions[spec.instrumentId]).abs();
    const closing = spec.action === 'sell' || spec.action === 'cover';
    return this.transientDerived(() => {
      const inst = this.instrument(spec.instrumentId, this.view()) ?? this.ensureDerived(spec.instrumentId, this.view())?.instrument;
      const fractional = !!this.config.allowFractional && inst?.kind !== 'option' && inst?.kind !== 'future';
      const step = fractional ? D('0.000001') : ONE;
      let limitedBy: 'buying_power' | 'rules' = 'buying_power';
      const ok = (q: Decimal) => {
        try {
          this.validateSpec({ ...spec, quantity: q.toString() } as OrderSpec, this.parseSpec({ ...spec, quantity: q.toString() } as OrderSpec));
          return true;
        } catch (e) {
          if (e instanceof SimulationError && e.code !== 'insufficient_buying_power') limitedBy = 'rules';
          return false;
        }
      };
      if (closing) {
        if (held.lte(0)) return { quantity: '0', limitedBy: 'position' };
        if (ok(held)) return { quantity: held.toString(), limitedBy: 'position' };
        limitedBy = 'rules';
      }
      if (!ok(step)) return { quantity: '0', limitedBy };
      let lo = step;
      let hi = closing ? held : step.times(2);
      while (ok(hi)) {
        lo = hi;
        hi = hi.times(2);
        if (hi.gt(1e12)) return { quantity: lo.toString(), limitedBy };
      }
      // lo is accepted, hi is not: bisect on the step grid.
      while (hi.minus(lo).gt(step)) {
        const mid = lo.plus(hi).div(2).div(step).floor().times(step);
        if (mid.lte(lo)) break;
        if (ok(mid)) lo = mid;
        else hi = mid;
      }
      return { quantity: lo.toString(), limitedBy };
    });
  }

  placeOrder(spec: OrderSpec, sourceIn?: OrderSource): { order: Order; warnings: string[] } {
    this.assertActive();
    const source = sourceIn ?? spec.source ?? 'player';
    return this.transientDerived((keep) => {
      const p = this.parseSpec(spec);
      // Benchmark rebalances are funded by same-session sells (processed first); execution clamps buys.
      const v = this.validateSpec(spec, p, undefined, { skipBuyingPower: source === 'benchmark' });
      const { source: _s, ...clean } = spec;
      const order = this.createOrder(clean, p, v.est.reserve, source, this.calendar.nextSession(this.state.decisionDate));
      keep();
      this.record('placeOrder', source === 'player' ? clean : { ...clean, source });
      return { order, warnings: v.warnings };
    });
  }

  /** Model quote for a synthetic option or future without creating it in state. */
  quoteDerived(id: string): { instrument: Instrument; price: Decimal; model?: ReturnType<Simulation['optionModel']> } | undefined {
    return this.transientDerived(() => {
      const entry = this.state.derived[id] ?? this.ensureDerived(id, this.view());
      if (!entry) return undefined;
      const date = this.state.decisionDate;
      const p = this.priceAt(id, date, 'close');
      if (!p) return undefined;
      return { instrument: { ...entry.instrument, attrs: { ...entry.instrument.attrs } }, price: p.price, model: entry.option ? this.optionModel(entry.option, date, 'close') : undefined };
    });
  }

  private createOrder(
    spec: OrderSpec,
    p: ReturnType<Simulation['parseSpec']>,
    reserve: Decimal,
    source: OrderSource,
    activeFrom: ISODate,
    extra: Partial<Order> = {},
  ): Order {
    const id = this.nextId('order', 'O');
    const order: Order = {
      id,
      seq: this.state.counters.order,
      instrumentId: p.instrument.id,
      action: spec.action,
      type: spec.type,
      quantity: p.quantity ?? ZERO,
      filledQuantity: ZERO,
      limitPrice: p.limitPrice,
      stopPrice: p.stopPrice,
      trail: spec.trail && p.trailValue ? { kind: spec.trail.kind, value: p.trailValue } : undefined,
      tif: spec.tif,
      gtdDate: spec.tif === 'gtd' ? spec.gtdDate : undefined,
      status: 'working',
      placedAt: this.state.decisionDate,
      activeFrom,
      attach: p.takeProfit || p.stopLoss ? { takeProfit: p.takeProfit, stopLoss: p.stopLoss } : undefined,
      source,
      reserved: reserve,
      history: [{ date: this.state.decisionDate, event: 'placed' }],
      fillIds: [],
      note: spec.note,
      notional: p.notional,
      commissionCharged: ZERO,
      ...extra,
    };
    if (order.type === 'trailing_stop' && order.trail) {
      const ref = this.referencePrice(order.instrumentId) ?? ONE;
      const t = initialTrail(order, ref);
      order.trailLevel = t.level;
      order.trailAnchor = t.anchor;
    }
    this.state.orders.push(order);
    return order;
  }

  private findOrder(id: string): Order {
    const o = this.state.orders.find((x) => x.id === id);
    if (!o) throw new SimulationError('not_found', `Order ${id} not found`);
    return o;
  }

  private isOpenOrder(o: Order) {
    return o.status === 'working' || o.status === 'partially_filled' || o.status === 'pending_activation';
  }

  cancelOrder(orderId: string): Order {
    this.assertActive();
    const o = this.findOrder(orderId);
    if (!this.isOpenOrder(o)) throw new SimulationError('invalid_order', `Order ${orderId} is ${o.status} and cannot be cancelled`);
    if (o.source === 'liquidation') throw new SimulationError('not_allowed', 'Margin liquidation orders cannot be cancelled');
    this.closeOrder(o, 'cancelled', this.state.decisionDate, 'Cancelled by player');
    this.record('cancelOrder', { orderId });
    return o;
  }

  amendOrder(orderId: string, changes: AmendSpec): Order {
    this.assertActive();
    const o = this.findOrder(orderId);
    if (!this.isOpenOrder(o)) throw new SimulationError('invalid_order', `Order ${orderId} is ${o.status} and cannot be amended`);
    if (o.source !== 'player') throw new SimulationError('not_allowed', 'Only your own orders can be amended');
    if (o.notional) throw new SimulationError('invalid_order', 'Dollar-amount orders cannot be amended; cancel and re-enter');
    const spec: OrderSpec = {
      instrumentId: o.instrumentId,
      action: o.action,
      type: o.type,
      quantity: changes.quantity ?? o.quantity.toString(),
      limitPrice: changes.limitPrice ?? o.limitPrice?.toString(),
      stopPrice: changes.stopPrice ?? o.stopPrice?.toString(),
      trail: o.trail ? { kind: o.trail.kind, value: o.trail.value.toString() } : undefined,
      tif: changes.tif ?? o.tif,
      gtdDate: changes.gtdDate ?? o.gtdDate,
    };
    const p = this.parseSpec(spec);
    if (p.quantity && p.quantity.lt(o.filledQuantity)) throw new SimulationError('invalid_order', 'New quantity is below the already filled quantity');
    // Validate the remaining quantity as a fresh order.
    const remainingSpec = { ...spec, quantity: p.quantity!.minus(o.filledQuantity).toString() };
    const v = this.validateSpec(remainingSpec, { ...p, quantity: p.quantity!.minus(o.filledQuantity) }, o.id);
    o.quantity = p.quantity!;
    o.limitPrice = p.limitPrice;
    o.stopPrice = p.stopPrice;
    o.tif = spec.tif;
    o.gtdDate = spec.tif === 'gtd' ? spec.gtdDate : undefined;
    o.reserved = v.est.reserve;
    o.triggered = false;
    o.history.push({ date: this.state.decisionDate, event: 'amended', detail: JSON.stringify(changes) });
    this.record('amendOrder', { orderId, changes });
    return o;
  }

  /**
   * What exercising `contracts` long option contracts would do: the shares delivered, the cash
   * paid (calls) or received (puts) at the strike, and for puts how many shares would have to
   * be sold short because fewer are held. A read-only estimate; exercise() does the checks.
   */
  exercisePreview(instrumentId: string, contracts: string): { shares: string; strikeAmount: string; underlyingHeld: string; sharesShort: string } {
    const d = this.state.derived[instrumentId];
    if (!d?.option) throw new SimulationError('invalid_order', 'Only options can be exercised');
    const q = D(contracts);
    if (!q.isInteger() || q.lte(0)) throw new SimulationError('invalid_order', 'Enter a whole number of contracts');
    const shares = q.times(d.option.multiplier);
    const under = this.state.positions[d.option.underlyingId];
    const held = under && under.side === 'long' ? positionQty(under).abs() : ZERO;
    const short = d.option.right === 'P' ? Decimal.max(0, shares.minus(held)) : ZERO;
    return { shares: shares.toString(), strikeAmount: shares.times(d.option.strike).toFixed(2), underlyingHeld: held.toString(), sharesShort: short.toString() };
  }

  exercise(instrumentId: string, quantity: string) {
    this.assertActive();
    const d = this.state.derived[instrumentId];
    if (!d?.option) throw new SimulationError('invalid_order', 'Only options can be exercised');
    const pos = this.state.positions[instrumentId];
    const q = D(quantity);
    if (!pos || pos.side !== 'long' || positionQty(pos).lt(q) || !q.isInteger() || q.lte(0)) {
      throw new SimulationError('insufficient_position', 'You can only exercise long option contracts you hold');
    }
    if (this.config.accountType === 'cash' && d.option.right === 'C') {
      const cost = D(d.option.strike).times(d.option.multiplier).times(q);
      if (this.account().cash.lt(cost)) throw new SimulationError('insufficient_buying_power', 'Not enough cash to pay the strike price');
    }
    this.state.exerciseQueue.push({ instrumentId, quantity: q, date: this.state.decisionDate });
    this.record('exercise', { instrumentId, quantity });
    return { queued: true };
  }

  addJournal(input: JournalInput): JournalEntry {
    this.assertActive();
    const err = validateJournal(input);
    if (err) throw new SimulationError('invalid_order', err);
    if (input.revises && !this.state.journal.some((j) => j.id === input.revises)) throw new SimulationError('not_found', 'The entry being revised does not exist');
    const id = this.nextId('note', 'N');
    const entry: JournalEntry = { ...input, id, seq: this.state.counters.note, date: this.state.decisionDate, weekIndex: this.state.weekIndex, hash: sealEntry(input, this.state.decisionDate) };
    this.state.journal.push(entry);
    this.record('journal', input);
    return entry;
  }

  addPrediction(input: PredictionInput): Prediction {
    this.assertActive();
    const err = validatePrediction(input);
    if (err) throw new SimulationError('invalid_order', err);
    const inst = this.view().instrument(input.instrumentId);
    if (!inst) throw new SimulationError('instrument_unavailable', 'Instrument not available');
    const ref = this.referencePrice(input.instrumentId);
    if (!ref) throw new SimulationError('data_unavailable', 'No reference price');
    const id = this.nextId('pred', 'P');
    const pred: Prediction = { ...input, id, date: this.state.decisionDate, weekIndex: this.state.weekIndex, referencePrice: ref.toNumber(), hash: sealEntry(input, this.state.decisionDate) };
    this.state.predictions.push(pred);
    this.record('predict', input);
    return pred;
  }

  // -------------------------------------------------------------------------
  // Weekly advance
  // -------------------------------------------------------------------------

  /** Last date the game can reach (dataset end or planned end). */
  endLimit(): ISODate {
    const end = this.md.info().endDate;
    return this.state.plannedEndDate && this.state.plannedEndDate < end ? this.state.plannedEndDate : end;
  }

  /** Sessions the next advance would process (skipping weeks without sessions). */
  nextWeekSessions(): ISODate[] {
    const end = this.endLimit();
    let mon = addDays(weekStart(this.state.decisionDate), 7);
    for (let i = 0; i < 4; i++, mon = addDays(mon, 7)) {
      if (mon > end) break;
      const s = this.calendar.sessionsBetween(mon, addDays(mon, 6)).filter((d) => d <= end);
      if (s.length) return s;
    }
    return [];
  }

  /**
   * The next week's trading days as they can be known in advance: weekdays minus scheduled
   * exchange holidays, up to the end of the game. Unscheduled closures are not anticipated
   * (SIMULATION_RULES §2), so this can list a day the market turns out to be closed;
   * the week actually played is nextWeekSessions(). Use this for anything shown to the player.
   */
  scheduledNextWeek(): ISODate[] {
    const end = this.endLimit();
    let mon = addDays(weekStart(this.state.decisionDate), 7);
    for (let i = 0; i < 4; i++, mon = addDays(mon, 7)) {
      if (mon > end) break;
      const s: ISODate[] = [];
      for (let k = 0; k < 5; k++) {
        const d = addDays(mon, k);
        if (d <= end && this.calendar.isScheduledSession(d)) s.push(d);
      }
      if (s.length) return s;
    }
    return [];
  }

  advanceWeek(): WeekRecord {
    this.assertActive();
    const sessions = this.nextWeekSessions();
    this.record('advance', {});
    const startEquity = this.state.daily.length ? this.state.daily[this.state.daily.length - 1].equity : this.state.config.startingCapital;
    const rec: WeekRecord = {
      weekIndex: this.state.weekIndex + 1,
      fromDecision: this.state.decisionDate,
      toDecision: this.state.decisionDate,
      sessions,
      eventRange: [this.state.events.length, this.state.events.length],
      fillRange: [this.state.fills.length, this.state.fills.length],
      dailyRange: [this.state.daily.length, this.state.daily.length],
      startEquity,
      endEquity: startEquity,
    };
    if (sessions.length === 0) {
      this.finish('The dataset or the planned duration has ended');
      this.state.weeks.push(rec);
      return rec;
    }
    for (const d of sessions) this.processSession(d);
    this.state.weekIndex += 1;
    this.state.decisionDate = sessions[sessions.length - 1];
    this.resolvePredictions();
    rec.toDecision = this.state.decisionDate;
    rec.eventRange[1] = this.state.events.length;
    rec.fillRange[1] = this.state.fills.length;
    rec.dailyRange[1] = this.state.daily.length;
    rec.endEquity = this.state.daily[this.state.daily.length - 1].equity;
    this.state.weeks.push(rec);
    if (this.state.status === 'active') {
      if (this.config.durationWeeks !== null && this.state.weekIndex >= this.config.durationWeeks) this.finish('The planned duration is complete');
      else if (this.nextWeekSessions().length === 0) this.finish('The end of the dataset has been reached');
    }
    this.cache.clear();
    return rec;
  }

  private finish(reason: string) {
    this.state.status = 'finished';
    this.state.finishReason = reason;
  }

  private resolvePredictions() {
    const view = this.view();
    for (const p of this.state.predictions) {
      if (p.outcome) continue;
      if (this.state.weekIndex < p.weekIndex + p.horizonWeeks) continue;
      const bars = view.bars(p.instrumentId, p.date, this.state.decisionDate);
      const actions = view.actions(p.instrumentId, p.date, this.state.decisionDate);
      const out = evaluatePrediction(p, bars, actions, this.state.decisionDate);
      if (out) p.outcome = out;
    }
  }

  // -------------------------------------------------------------------------
  // Session pipeline
  // -------------------------------------------------------------------------

  private lastProcessed(): ISODate {
    return this.state.daily.length ? this.state.daily[this.state.daily.length - 1].date : this.state.decisionDate;
  }

  processSession(d: ISODate) {
    const prev = this.lastProcessed();
    const view = new PointInTimeView(this.md, d);
    const prevView = new PointInTimeView(this.md, prev);
    this.settleCash(d);
    if (monthOf(d) !== monthOf(prev)) this.postAccruals(d);
    this.accrue(prev, d, prevView);
    this.applyCorporateActions(view, prev, d);
    this.payDividends(prev, d);
    this.processExercises(d);
    this.queueLiquidations(d);
    const filledToday = new Map<string, Decimal>();
    this.runOrders(view, d, 'open', filledToday);
    this.runOrders(view, d, 'close', filledToday);
    this.processOptionEvents(view, d);
    this.settleFutures(d);
    const val = this.snapshot(view, d);
    this.checkMargin(val, d);
    this.expireOrders(d);
    this.checkLimits(val, d);
  }

  private settleCash(d: ISODate) {
    this.state.unsettled = this.state.unsettled.filter((u) => u.settleDate > d);
  }

  private accrue(prev: ISODate, d: ISODate, prevView: PointInTimeView) {
    const days = diffDays(d, prev);
    if (days <= 0) return;
    const cash = balance(this.state.ledger, ACCT.cash);
    const rf = this.rate(prevView, this.config.rates.riskFree);
    const rfBasis = this.md.seriesInfo(this.config.rates.riskFree ?? '')?.dayCount ?? 365;
    if (this.config.cashInterest.enabled && cash.gt(0)) {
      const r = Math.max(0, rf - this.config.cashInterest.spreadBps / 10_000);
      this.state.accrual.interest = this.state.accrual.interest.plus(cash.times(D(r)).times(days).div(rfBasis)).toDecimalPlaces(ACCRUAL_DP);
    }
    if (cash.lt(0)) {
      const ff = this.rate(prevView, this.config.rates.fedFunds ?? this.config.rates.riskFree);
      const r = Math.max(0, ff) + this.config.marginSpreadBps / 10_000;
      this.state.accrual.marginInterest = this.state.accrual.marginInterest.plus(cash.abs().times(D(r)).times(days).div(360)).toDecimalPlaces(ACCRUAL_DP);
    }
    const prevSnap = this.state.daily[this.state.daily.length - 1];
    if (prevSnap) {
      for (const m of prevSnap.marks) {
        const inst = this.instrument(m.instrumentId, prevView);
        if (!inst) continue;
        const mv = D(m.marketValue);
        if (inst.kind === 'money_market' && mv.gt(0)) {
          const r = Math.max(0, rf - (inst.expenseRatio ?? 0.0015));
          const acc = mv.times(D(r)).times(days).div(365);
          this.state.accrual.mmf[inst.id] = (this.state.accrual.mmf[inst.id] ?? ZERO).plus(acc).toDecimalPlaces(ACCRUAL_DP);
        }
        if (mv.lt(0) && inst.kind !== 'option' && inst.kind !== 'future') {
          const fee = mv.abs().times(this.config.borrowRateBps).div(10_000).times(days).div(360).toDecimalPlaces(ACCRUAL_DP);
          this.state.accrual.borrow = this.state.accrual.borrow.plus(fee);
          this.addCashFlow(inst.id, fee.negated());
        }
      }
    }
  }

  private addCashFlow(id: string, amount: Decimal) {
    this.state.cashFlows[id] = (this.state.cashFlows[id] ?? ZERO).plus(amount);
  }

  private postAccruals(d: ISODate) {
    const a = this.state.accrual;
    const interest = money(a.interest);
    if (!interest.isZero()) {
      post(this.state.ledger, d, 'interest', 'Cash interest (monthly posting)', [
        { account: ACCT.cash, amount: interest },
        { account: ACCT.interest, amount: interest.negated() },
      ]);
      a.interest = a.interest.minus(interest);
      this.event(d, 'interest_posted', `Cash interest posted: $${interest.toFixed(2)}`, { amount: interest.toFixed(2) });
      this.addCashFlow('$cash', interest);
    }
    const mi = money(a.marginInterest);
    if (!mi.isZero()) {
      post(this.state.ledger, d, 'margin_interest', 'Margin interest (monthly posting)', [
        { account: ACCT.marginInterest, amount: mi },
        { account: ACCT.cash, amount: mi.negated() },
      ]);
      a.marginInterest = a.marginInterest.minus(mi);
      this.event(d, 'interest_posted', `Margin interest charged: $${mi.toFixed(2)}`, { amount: mi.negated().toFixed(2) });
      this.addCashFlow('$cash', mi.negated());
    }
    const bf = money(a.borrow);
    if (!bf.isZero()) {
      post(this.state.ledger, d, 'borrow_fee', 'Stock borrow fees (monthly posting)', [
        { account: ACCT.borrow, amount: bf },
        { account: ACCT.cash, amount: bf.negated() },
      ]);
      a.borrow = a.borrow.minus(bf);
      this.event(d, 'interest_posted', `Short borrow fees charged: $${bf.toFixed(2)}`, { amount: bf.negated().toFixed(2) });
    }
    for (const id of Object.keys(a.mmf).sort()) {
      const amt = money(a.mmf[id]);
      if (amt.isZero()) continue;
      post(this.state.ledger, d, 'dividend_payment', `Money-market fund distribution ${id}`, [
        { account: ACCT.cash, amount: amt, instrumentId: id },
        { account: ACCT.dividends, amount: amt.negated(), instrumentId: id },
      ]);
      a.mmf[id] = a.mmf[id].minus(amt);
      this.addCashFlow(id, amt);
      this.event(d, 'dividend_paid', `Money-market distribution: $${amt.toFixed(2)}`, { instrumentId: id, amount: amt.toFixed(2) });
    }
  }

  // ---- corporate actions ---------------------------------------------------

  private applyCorporateActions(view: PointInTimeView, prev: ISODate, d: ISODate) {
    const actions = view.actions(undefined, addDays(prev, 1), d);
    for (const a of actions) {
      if (a.type === 'split') this.applySplit(a, view, d);
      else if (a.type === 'cash_dividend') this.recordDividend(a, d);
      else if (a.type === 'delisting') this.applyDelisting(a, view, d);
    }
  }

  private applySplit(a: Extract<CorporateAction, { type: 'split' }>, view: PointInTimeView, d: ISODate) {
    const ratio = D(a.ratioTo).div(a.ratioFrom);
    const inst = this.instrument(a.instrumentId, view);
    const pos = this.state.positions[a.instrumentId];
    if (pos && positionQty(pos).gt(0)) {
      splitLots(pos, ratio);
      const total = positionQty(pos);
      const frac = total.minus(total.floor());
      const what = a.distribution
        ? `share adjustment of ${a.ratioTo} per ${a.ratioFrom} applied for a spin-off or special distribution (the distributed shares are not in the dataset, so their value is kept as extra ${inst?.symbol ?? 'shares'})`
        : `${a.ratioTo}-for-${a.ratioFrom} split applied`;
      let inLieu = '';
      if (!this.config.allowFractional && frac.gt(0) && pos.side === 'long') {
        const prevClose = view.lastBar(a.instrumentId, this.calendar.prevSession(d))?.close ?? 0;
        const cashPrice = D(prevClose).div(ratio);
        const consumed = this.consumeFractionFromLast(pos, frac);
        const cashAmt = money(frac.times(cashPrice));
        const realized = cashAmt.minus(consumed);
        post(this.state.ledger, d, 'split_cash_in_lieu', `Cash in lieu of ${frac.toString()} fractional shares`, [
          { account: ACCT.cash, amount: cashAmt, instrumentId: a.instrumentId },
          { account: ACCT.securities(a.instrumentId), amount: consumed.negated(), instrumentId: a.instrumentId },
          { account: ACCT.realized, amount: realized.negated(), instrumentId: a.instrumentId },
        ]);
        this.addCashFlow(a.instrumentId, cashAmt);
        inLieu = ` and $${money(cashAmt).toFixed(2)} cash in lieu of ${frac.toString()} fractional shares`;
      }
      this.event(d, 'split', `${inst?.symbol ?? a.instrumentId}: ${what}; position now ${positionQty(pos).toString()} shares${inLieu}`, { instrumentId: a.instrumentId });
      if (positionQty(pos).isZero()) delete this.state.positions[a.instrumentId];
    }
    for (const o of this.state.orders) {
      if (o.instrumentId !== a.instrumentId || !this.isOpenOrder(o)) continue;
      const remaining = o.quantity.minus(o.filledQuantity).times(ratio);
      const newRemaining = this.config.allowFractional ? remaining.toDecimalPlaces(6, Decimal.ROUND_DOWN) : remaining.floor();
      o.filledQuantity = o.filledQuantity.times(ratio);
      o.quantity = o.filledQuantity.plus(newRemaining);
      if (o.limitPrice) o.limitPrice = px6(o.limitPrice.div(ratio));
      if (o.stopPrice) o.stopPrice = px6(o.stopPrice.div(ratio));
      if (o.trailLevel) o.trailLevel = px6(o.trailLevel.div(ratio));
      if (o.trailAnchor) o.trailAnchor = px6(o.trailAnchor.div(ratio));
      if (o.trail?.kind === 'amount') o.trail = { kind: 'amount', value: px6(o.trail.value.div(ratio)) };
      if (o.attach?.takeProfit) o.attach.takeProfit = px6(o.attach.takeProfit.div(ratio));
      if (o.attach?.stopLoss) o.attach.stopLoss = px6(o.attach.stopLoss.div(ratio));
      o.history.push({ date: d, event: 'adjusted_for_split', detail: `${a.ratioTo}:${a.ratioFrom}` });
      if (newRemaining.isZero()) this.closeOrder(o, 'cancelled', d, 'Remaining quantity rounded to zero by the split');
    }
    // Synthetic options on the underlying: adjust deliverable (strike ÷ ratio, multiplier × ratio).
    for (const entry of Object.values(this.state.derived)) {
      if (entry.option?.underlyingId === a.instrumentId) {
        entry.option.strike = Number(D(entry.option.strike).div(ratio).toDecimalPlaces(4));
        entry.option.multiplier = Number(D(entry.option.multiplier).times(ratio).toDecimalPlaces(6));
        entry.instrument.attrs = { ...entry.instrument.attrs, strike: entry.option.strike, adjustedForSplit: true };
        entry.instrument.multiplier = entry.option.multiplier;
      }
    }
  }

  /** Remove a fractional quantity from the most recent lot; returns basis removed. */
  private consumeFractionFromLast(pos: Position, frac: Decimal): Decimal {
    const lot = pos.lots[pos.lots.length - 1];
    const part = money(lot.basis.times(frac).div(lot.quantity));
    lot.quantity = lot.quantity.minus(frac);
    lot.basis = lot.basis.minus(part);
    if (lot.quantity.isZero()) pos.lots.pop();
    else lot.unitBasis = lot.basis.div(lot.quantity);
    return part;
  }

  private recordDividend(a: Extract<CorporateAction, { type: 'cash_dividend' }>, d: ISODate) {
    const pos = this.state.positions[a.instrumentId];
    const qty = positionQty(pos);
    if (!pos || qty.isZero()) return;
    const inst = this.instrument(a.instrumentId);
    if (inst?.kind === 'option' || inst?.kind === 'future') return;
    const amount = money(qty.times(D(a.amount)));
    if (amount.isZero()) return;
    const payDate = a.payDate && a.payDate >= d ? a.payDate : this.calendar.settlementOnOrAfter(addDays(d, 14));
    const id = this.nextId('div', 'D');
    if (pos.side === 'long') {
      post(this.state.ledger, d, 'dividend_accrual', `Dividend receivable ${inst?.symbol}: ${qty} × $${a.amount}`, [
        { account: ACCT.dividendsReceivable, amount, instrumentId: a.instrumentId },
        { account: ACCT.dividends, amount: amount.negated(), instrumentId: a.instrumentId },
      ]);
      this.addCashFlow(a.instrumentId, amount);
      this.event(d, 'dividend_ex', `${inst?.symbol} went ex-dividend ($${a.amount}/share); $${amount.toFixed(2)} will be paid on ${payDate}`, { instrumentId: a.instrumentId, amount: amount.toFixed(2) });
    } else {
      post(this.state.ledger, d, 'dividend_accrual', `Dividend owed on short ${inst?.symbol}: ${qty} × $${a.amount}`, [
        { account: ACCT.shortDividends, amount, instrumentId: a.instrumentId },
        { account: DIVIDENDS_PAYABLE, amount: amount.negated(), instrumentId: a.instrumentId },
      ]);
      this.addCashFlow(a.instrumentId, amount.negated());
      this.event(d, 'dividend_ex', `${inst?.symbol} went ex-dividend: your short position owes $${amount.toFixed(2)} (payable ${payDate})`, { instrumentId: a.instrumentId, amount: amount.negated().toFixed(2) });
    }
    this.state.pendingDividends.push({ id, instrumentId: a.instrumentId, exDate: d, payDate, side: pos.side, quantity: qty, perShare: D(a.amount), amount });
  }

  private payDividends(prev: ISODate, d: ISODate) {
    const due = this.state.pendingDividends.filter((p) => p.payDate <= d);
    this.state.pendingDividends = this.state.pendingDividends.filter((p) => p.payDate > d);
    for (const p of due) {
      const inst = this.instrument(p.instrumentId);
      if (p.side === 'long') {
        post(this.state.ledger, d, 'dividend_payment', `Dividend paid ${inst?.symbol}`, [
          { account: ACCT.cash, amount: p.amount, instrumentId: p.instrumentId },
          { account: ACCT.dividendsReceivable, amount: p.amount.negated(), instrumentId: p.instrumentId },
        ]);
        this.event(d, 'dividend_paid', `Dividend received from ${inst?.symbol}: $${p.amount.toFixed(2)}`, { instrumentId: p.instrumentId, amount: p.amount.toFixed(2) });
        if (this.config.dividendReinvest && inst && inst.tradable && (inst.kind === 'stock' || inst.kind === 'etf' || inst.kind === 'mutual_fund')) {
          const vis = new PointInTimeView(this.md, d).instrument(inst.id);
          if (vis && vis.status !== 'delisted' && (this.config.allowFractional || inst.kind === 'mutual_fund')) {
            this.createOrder(
              { instrumentId: inst.id, action: 'buy', type: 'market', tif: 'day', notional: p.amount.toString() },
              { instrument: inst, quantity: undefined, notional: p.amount, limitPrice: undefined, stopPrice: undefined, takeProfit: undefined, stopLoss: undefined, trailValue: undefined },
              ZERO,
              'drip',
              inst.kind === 'mutual_fund' ? d : this.calendar.nextSession(d),
            );
          }
        }
      } else {
        post(this.state.ledger, d, 'dividend_payment', `Dividend paid to lender (short ${inst?.symbol})`, [
          { account: DIVIDENDS_PAYABLE, amount: p.amount, instrumentId: p.instrumentId },
          { account: ACCT.cash, amount: p.amount.negated(), instrumentId: p.instrumentId },
        ]);
        this.event(d, 'dividend_paid', `Dividend paid on short ${inst?.symbol}: $${p.amount.toFixed(2)}`, { instrumentId: p.instrumentId, amount: p.amount.negated().toFixed(2) });
      }
    }
    void prev;
  }

  private applyDelisting(a: Extract<CorporateAction, { type: 'delisting' }>, view: PointInTimeView, d: ISODate) {
    const inst = this.instrument(a.instrumentId, view);
    for (const o of this.state.orders) {
      if (o.instrumentId === a.instrumentId && this.isOpenOrder(o)) this.closeOrder(o, 'cancelled', d, 'Instrument delisted');
    }
    const pos = this.state.positions[a.instrumentId];
    const qty = positionQty(pos);
    const lastClose = view.lastBar(a.instrumentId, this.calendar.prevSession(d))?.close ?? 0;
    let cashPer = D(lastClose);
    let note = 'terms unknown: settled at the last available close';
    if (a.terms?.worthless) {
      cashPer = ZERO;
      note = 'equity cancelled as worthless';
    } else if (a.terms?.cashPerShare !== undefined) {
      cashPer = D(a.terms.cashPerShare);
      note = `cash consideration $${a.terms.cashPerShare}/share`;
    } else if (a.terms?.targetInstrumentId) {
      cashPer = ZERO;
      note = `converted into ${a.terms.sharesPerShare} ${a.terms.targetInstrumentId} per share`;
    }
    const hadOrders = this.state.orders.some((o) => o.instrumentId === a.instrumentId && o.history.some((h) => h.date === d && h.detail === 'Instrument delisted'));
    const hasOptions = Object.values(this.state.derived).some((e) => e.option?.underlyingId === a.instrumentId && this.state.positions[e.instrument.id]);
    if ((pos && qty.gt(0)) || hadOrders || hasOptions) {
      this.event(d, 'delisting', `${inst?.symbol ?? a.instrumentId} delisted (${a.reason}); ${note}`, { instrumentId: a.instrumentId });
    }
    if (pos && qty.gt(0)) {
      const consumed = consumeFifo(pos, qty);
      const cashAmt = money(qty.times(cashPer));
      if (pos.side === 'long') {
        const lines: LedgerLine[] = [
          { account: ACCT.securities(a.instrumentId), amount: consumed.basis.negated(), instrumentId: a.instrumentId },
        ];
        let proceedsValue = cashAmt;
        if (cashAmt.gt(0)) lines.push({ account: ACCT.cash, amount: cashAmt, instrumentId: a.instrumentId });
        if (a.terms?.targetInstrumentId && a.terms.sharesPerShare) {
          const tid = a.terms.targetInstrumentId;
          const tq = qty.times(a.terms.sharesPerShare);
          const tq2 = this.config.allowFractional ? tq.toDecimalPlaces(6, Decimal.ROUND_DOWN) : tq.floor();
          const tPrice = D(view.bar(tid, d)?.open ?? view.lastBar(tid, d)?.close ?? 0);
          const tBasis = money(tq2.times(tPrice));
          const tpos = (this.state.positions[tid] ??= { instrumentId: tid, side: 'long', lots: [] });
          addLot(tpos, { id: this.nextId('lot', 'L'), openDate: d, quantity: tq2, unitBasis: tq2.gt(0) ? tBasis.div(tq2) : ZERO, basis: tBasis });
          lines.push({ account: ACCT.securities(tid), amount: tBasis, instrumentId: tid });
          proceedsValue = proceedsValue.plus(tBasis);
          this.addCashFlow(tid, tBasis.negated());
        }
        lines.push({ account: ACCT.realized, amount: proceedsValue.minus(consumed.basis).negated(), instrumentId: a.instrumentId });
        post(this.state.ledger, d, 'corporate_action', `Delisting of ${inst?.symbol}: ${note}`, lines);
        this.addCashFlow(a.instrumentId, proceedsValue);
        this.recordClosingFill(a.instrumentId, 'sell', qty, cashPer, d, `Delisting: ${note}`, proceedsValue.minus(consumed.basis));
      } else {
        post(this.state.ledger, d, 'corporate_action', `Delisting of ${inst?.symbol} (short): ${note}`, [
          { account: ACCT.short(a.instrumentId), amount: consumed.basis, instrumentId: a.instrumentId },
          { account: ACCT.cash, amount: cashAmt.negated(), instrumentId: a.instrumentId },
          { account: ACCT.realized, amount: consumed.basis.minus(cashAmt).negated(), instrumentId: a.instrumentId },
        ]);
        this.addCashFlow(a.instrumentId, cashAmt.negated());
        this.recordClosingFill(a.instrumentId, 'cover', qty, cashPer, d, `Delisting: ${note}`, consumed.basis.minus(cashAmt));
      }
      delete this.state.positions[a.instrumentId];
    }
    // Options on a delisted underlying settle at intrinsic value of the final consideration.
    for (const [oid, entry] of Object.entries(this.state.derived)) {
      if (entry.option?.underlyingId !== a.instrumentId) continue;
      const opos = this.state.positions[oid];
      if (!opos) continue;
      const iv = D(intrinsic(cashPer.toNumber(), entry.option.strike, entry.option.right)).toDecimalPlaces(4);
      this.closeOptionAt(oid, iv, d, 'Underlying delisted: option settled at intrinsic value');
    }
  }

  /** Record a synthetic fill for non-order position changes (delisting, expiry, exercise). */
  private recordClosingFill(id: string, action: OrderAction, qty: Decimal, p: Decimal, d: ISODate, rule: string, realized?: Decimal) {
    const mult = this.multiplier(id);
    const fill: Fill = {
      id: this.nextId('fill', 'F'),
      orderId: '',
      date: d,
      instrumentId: id,
      action,
      quantity: qty,
      price: px6(p),
      referencePrice: px6(p),
      notional: money(qty.times(p).times(mult)),
      commission: ZERO,
      fees: ZERO,
      implicitCost: ZERO,
      realizedPnl: realized,
      settlementDate: d,
      rule,
      source: 'system',
    };
    this.state.fills.push(fill);
    return fill;
  }

  // ---- exercise, liquidation ---------------------------------------------

  private processExercises(d: ISODate) {
    const queue = this.state.exerciseQueue;
    this.state.exerciseQueue = [];
    for (const req of queue) {
      const entry = this.state.derived[req.instrumentId];
      const pos = this.state.positions[req.instrumentId];
      if (!entry?.option || !pos || pos.side !== 'long') continue;
      const q = dmin(req.quantity, positionQty(pos));
      const S = this.priceAt(entry.option.underlyingId, d, 'open')?.price;
      if (!S) continue;
      this.exerciseOrAssign(req.instrumentId, q, S, d, 'Early exercise by holder (settled at the open)');
    }
  }

  private queueLiquidations(d: ISODate) {
    const steps = this.state.liquidationQueue;
    this.state.liquidationQueue = [];
    for (const s of steps) {
      const pos = this.state.positions[s.instrumentId];
      if (!pos || pos.side !== s.side) continue;
      const qty = dmin(s.quantity, positionQty(pos));
      if (qty.lte(0)) continue;
      const inst = this.instrument(s.instrumentId)!;
      this.createOrder(
        { instrumentId: s.instrumentId, action: s.side === 'long' ? 'sell' : 'cover', type: 'market', tif: 'day', quantity: qty.toString() },
        { instrument: inst, quantity: qty, notional: undefined, limitPrice: undefined, stopPrice: undefined, takeProfit: undefined, stopLoss: undefined, trailValue: undefined },
        ZERO,
        'liquidation',
        d,
      );
      this.event(d, 'liquidation', `Forced liquidation order: ${s.side === 'long' ? 'sell' : 'cover'} ${qty.toString()} ${inst.symbol} at the open`, { instrumentId: s.instrumentId });
    }
  }

  // ---- orders ----------------------------------------------------------------

  private orderPhase(o: Order): 'open' | 'close' {
    return this.orderPhaseFor(this.instrument(o.instrumentId));
  }

  /** Mutual funds and money-market funds trade at the session's close; everything else at the open. */
  private orderPhaseFor(inst: Instrument | undefined): 'open' | 'close' {
    return inst?.kind === 'mutual_fund' || inst?.kind === 'money_market' ? 'close' : 'open';
  }

  private runOrders(view: PointInTimeView, d: ISODate, phase: 'open' | 'close', filledToday: Map<string, Decimal>) {
    // Liquidations first; then closing actions; then opening actions; each by sequence.
    const rank = (o: Order) => (o.source === 'liquidation' ? 0 : o.action === 'sell' || o.action === 'cover' ? 1 : 2);
    const processed = new Set<string>();
    for (let pass = 0; pass < 3; pass++) {
      const candidates = this.state.orders
        .filter((o) => this.isOpenOrder(o) && o.status !== 'pending_activation' && o.activeFrom <= d && !processed.has(o.id) && this.orderPhase(o) === phase)
        .sort((a, b) => rank(a) - rank(b) || a.seq - b.seq);
      if (!candidates.length) break;
      for (const o of candidates) {
        processed.add(o.id);
        if (!this.isOpenOrder(o)) continue; // cancelled by an OCO sibling earlier in this loop
        this.processOrder(o, view, d, filledToday);
      }
    }
  }

  private processOrder(o: Order, view: PointInTimeView, d: ISODate, filledToday: Map<string, Decimal>) {
    const inst = this.instrument(o.instrumentId, view);
    if (!inst) return;
    if (o.tif === 'gtd' && o.gtdDate && d > o.gtdDate) {
      this.closeOrder(o, 'expired', d, 'Good-till date passed');
      return;
    }
    const pos = this.state.positions[o.instrumentId];
    const held = positionQty(pos);
    if ((o.action === 'sell' && (!pos || pos.side !== 'long' || held.isZero())) || (o.action === 'cover' && (!pos || pos.side !== 'short' || held.isZero()))) {
      this.closeOrder(o, 'cancelled', d, 'No position left to close');
      return;
    }
    let match: MatchResult;
    let volume = Number.MAX_SAFE_INTEGER;
    const derived = this.state.derived[o.instrumentId];
    if (inst.kind === 'mutual_fund' || inst.kind === 'money_market') {
      if (inst.kind === 'money_market') match = { filled: true, referencePrice: ONE, price: ONE, rule: 'Money-market fund: $1.00 NAV at the close' };
      else {
        const bar = view.bar(o.instrumentId, d);
        if (!bar) {
          this.noteGap(o, d);
          return;
        }
        match = navFill(bar);
      }
    } else if (derived?.option) {
      if (d >= derived.option.expiry && o.action !== 'sell' && o.action !== 'cover') {
        this.closeOrder(o, 'expired', d, 'Option expired');
        return;
      }
      const m = this.optionModel(derived.option, d, 'open');
      if (!m) {
        this.noteGap(o, d);
        return;
      }
      const mid = D(m.mid);
      const hs = optionHalfSpread(mid, this.config.realism);
      const buy = isBuySide(o.action);
      const quote = buy ? mid.plus(hs) : dmax(ZERO, mid.minus(hs));
      if (o.type === 'market' || (o.type === 'limit' && (buy ? quote.lte(o.limitPrice!) : quote.gte(o.limitPrice!)))) {
        match = { filled: true, atOpen: true, referencePrice: mid, price: quote, rule: `Option model price at the open ${mid.toFixed(2)} ${buy ? '+' : '−'} half-spread ${hs.toFixed(2)}` };
      } else {
        o.history.push({ date: d, event: 'not_filled', detail: `Model ${buy ? 'ask' : 'bid'} ${quote.toFixed(2)} vs limit ${o.limitPrice?.toFixed(2)}` });
        return;
      }
    } else {
      const bar = derived?.future ? this.futuresBar(derived.future, d) : view.bar(o.instrumentId, d);
      if (!bar) {
        this.noteGap(o, d);
        return;
      }
      volume = bar.volume;
      const remaining = o.notional ? o.notional.div(D(bar.open)) : o.quantity.minus(o.filledQuantity);
      let h: Decimal;
      let s: Decimal;
      if (derived?.future) {
        const simple = this.config.realism === 'simplified';
        h = simple ? ZERO : D(derived.future.tick).div(2).div(D(bar.open));
        s = simple ? ZERO : D('0.00005');
      } else {
        const adv = averageDollarVolume(view.barsBefore(o.instrumentId, 20, this.calendar.prevSession(d)));
        h = halfSpreadFor(D(bar.open), adv, d, this.config.realism, inst.kind);
        s = slippageFor(remaining, bar.volume, this.config.realism, inst.kind);
      }
      match = matchOrder({ order: o, bar, halfSpread: h, slippage: s });
      if (match.triggered !== undefined && match.triggered && !o.triggered) {
        o.triggered = true;
        o.history.push({ date: d, event: 'triggered', detail: match.rule });
        this.event(d, 'order_triggered', `${inst.symbol} stop-limit order ${o.id} triggered`, { orderId: o.id, instrumentId: o.instrumentId });
      }
      if (o.type === 'trailing_stop') {
        if (match.trailLevel) o.trailLevel = px6(match.trailLevel);
        if (match.trailAnchor) o.trailAnchor = match.trailAnchor;
      }
    }
    if (!match.filled) return;

    const mult = D(inst.multiplier ?? 1);
    const fillPrice = match.price!;
    let qty = o.notional ? ZERO : o.quantity.minus(o.filledQuantity);
    const fractional = this.config.allowFractional && inst.kind !== 'option' && inst.kind !== 'future';
    if (o.notional) {
      const commEst = commissionFor(this.config.commission, d, inst.kind, ONE, o.notional);
      qty = qtyDown(o.notional.minus(commEst).div(fillPrice.times(mult)), fractional || inst.kind === 'mutual_fund' || inst.kind === 'money_market');
    }
    // Position constraints.
    if (o.action === 'sell' || o.action === 'cover') qty = dmin(qty, held);
    // Liquidity cap.
    const cap = derived?.option || derived?.future ? null : participationCap(volume, this.config.realism, inst.kind);
    let capped = false;
    if (cap !== null) {
      const used = filledToday.get(o.instrumentId) ?? ZERO;
      const room = dmax(ZERO, cap.minus(used));
      if (qty.gt(room)) {
        qty = fractional ? room : room.floor();
        capped = true;
      }
    }
    // Buying power at execution for opening orders.
    if (o.action === 'buy' || o.action === 'short') {
      const affordable = this.affordableQuantity(o, inst, fillPrice, d, fractional);
      if (qty.gt(affordable)) {
        qty = affordable;
        if (qty.lte(0)) {
          if (o.filledQuantity.isZero()) this.closeOrder(o, 'rejected', d, 'Insufficient buying power at execution', 'insufficient_buying_power');
          else this.closeOrder(o, 'cancelled', d, 'Insufficient buying power for the remainder');
          return;
        }
        o.history.push({ date: d, event: 'reduced', detail: `Quantity reduced to ${qty.toString()} (buying power at execution)` });
      }
    }
    if (qty.lte(0)) {
      if (capped) o.history.push({ date: d, event: 'liquidity_capped', detail: 'No volume available within the participation limit' });
      return;
    }
    this.executeFill(o, inst, qty, fillPrice, match.referencePrice ?? fillPrice, match.rule + (capped ? ' (partial: volume participation limit)' : ''), d, match.atOpen ?? false);
    filledToday.set(o.instrumentId, (filledToday.get(o.instrumentId) ?? ZERO).plus(qty));
  }

  private noteGap(o: Order, d: ISODate) {
    o.history.push({ date: d, event: 'no_data', detail: 'No price data for this session; order not evaluated' });
  }

  private affordableQuantity(o: Order, inst: Instrument, p: Decimal, d: ISODate, fractional: boolean): Decimal {
    const v = this.valuation(d, 'open');
    const mult = D(inst.multiplier ?? 1);
    const unit = p.times(mult);
    if (unit.lte(0)) return ZERO;
    let budget: Decimal;
    if (this.config.accountType === 'cash') {
      if (o.action === 'short') {
        // Cash account: covered calls (coverage checked at entry) and cash-secured puts only.
        const spec = this.state.derived[inst.id]?.option;
        if (!spec) return ZERO;
        if (spec.right === 'C') return o.quantity.minus(o.filledQuantity);
        const per = D(spec.strike).times(spec.multiplier);
        return dmax(ZERO, v.cash.minus(v.optionCashRequirement)).div(per).floor();
      }
      budget = v.cash.minus(v.optionCashRequirement);
    } else if (inst.kind === 'future') {
      budget = v.risk.excessEquity.div(this.margin.futuresInitial);
    } else if (inst.kind === 'option') {
      if (o.action === 'short') return o.quantity.minus(o.filledQuantity); // requirement checked at entry and at the close
      budget = dmax(ZERO, v.risk.excessEquity);
    } else {
      budget = v.risk.buyingPower;
    }
    if (budget.lte(0)) return ZERO;
    // Leave room for commission and fees.
    const comm = commissionFor(this.config.commission, d, inst.kind, ONE, unit);
    let q = qtyDown(budget.minus(comm).div(unit.times('1.00003')), fractional);
    if (q.lt(0)) q = ZERO;
    return q;
  }

  private executeFill(o: Order, inst: Instrument, qty: Decimal, fillPrice: Decimal, ref: Decimal, rule: string, d: ISODate, atOpen = false) {
    const mult = D(inst.multiplier ?? 1);
    const notional = money(qty.times(fillPrice).times(mult));
    const cumQty = o.filledQuantity.plus(qty);
    const commTotal = commissionFor(this.config.commission, d, inst.kind, cumQty, money(cumQty.times(fillPrice).times(mult)));
    const comm = dmax(ZERO, commTotal.minus(o.commissionCharged));
    o.commissionCharged = o.commissionCharged.plus(comm);
    const fees = regulatoryFee(o.action, notional, this.config.realism, inst.kind);
    const implicit = money(fillPrice.minus(ref).abs().times(qty).times(mult));
    const settleDays = inst.kind === 'mutual_fund' || inst.kind === 'option' ? 1 : inst.kind === 'money_market' ? 0 : settlementDaysFor(d);
    const settlementDate = settleDays === 0 ? d : this.calendar.addSettlementDays(d, settleDays);
    const fillId = this.nextId('fill', 'F');
    const L = this.state.ledger;
    let realized: Decimal | undefined;
    const id = inst.id;

    if (inst.kind === 'future') {
      realized = this.futuresTrade(o, inst, qty, fillPrice, d, fillId);
    } else if (o.action === 'buy') {
      post(L, d, 'trade', `Buy ${qty} ${inst.symbol} @ ${fillPrice.toFixed(4)}`, [
        { account: ACCT.securities(id), amount: notional, instrumentId: id },
        { account: ACCT.cash, amount: notional.negated(), instrumentId: id },
      ], { orderId: o.id, fillId });
      const pos = (this.state.positions[id] ??= { instrumentId: id, side: 'long', lots: [] });
      let fundsSettleDate: ISODate | undefined;
      if (this.config.accountType === 'cash') {
        const incoming = this.state.unsettled.filter((u) => u.amount.gt(0));
        const pending = incoming.reduce((s, u) => s.plus(u.amount), ZERO);
        const cashBefore = balance(L, ACCT.cash).plus(notional);
        if (cashBefore.minus(pending).lt(notional) && incoming.length) {
          fundsSettleDate = incoming.map((u) => u.settleDate).sort().pop();
        }
        this.state.unsettled.push({ settleDate: settlementDate, amount: notional.negated(), fillId });
      }
      addLot(pos, { id: this.nextId('lot', 'L'), openDate: d, quantity: qty, unitBasis: notional.div(qty), basis: notional, fundsSettleDate });
      this.addCashFlow(id, notional.negated());
    } else if (o.action === 'sell') {
      const pos = this.state.positions[id];
      const consumed = consumeFifo(pos, qty);
      realized = notional.minus(consumed.basis);
      post(L, d, 'trade', `Sell ${qty} ${inst.symbol} @ ${fillPrice.toFixed(4)}`, [
        { account: ACCT.cash, amount: notional, instrumentId: id },
        { account: ACCT.securities(id), amount: consumed.basis.negated(), instrumentId: id },
        { account: ACCT.realized, amount: realized.negated(), instrumentId: id },
      ], { orderId: o.id, fillId });
      if (this.config.accountType === 'cash') {
        this.state.unsettled.push({ settleDate: settlementDate, amount: notional, fillId });
        if (consumed.lots.some((l) => l.fundsSettleDate && l.fundsSettleDate > d)) {
          this.state.goodFaithViolations++;
          this.event(d, 'good_faith_violation', `Good-faith violation: ${inst.symbol} was bought with unsettled funds and sold before those funds settled`, { instrumentId: id, orderId: o.id });
        }
      }
      if (positionQty(pos).isZero()) delete this.state.positions[id];
      this.addCashFlow(id, notional);
    } else if (o.action === 'short') {
      post(L, d, 'trade', `Sell short ${qty} ${inst.symbol} @ ${fillPrice.toFixed(4)}`, [
        { account: ACCT.cash, amount: notional, instrumentId: id },
        { account: ACCT.short(id), amount: notional.negated(), instrumentId: id },
      ], { orderId: o.id, fillId });
      const pos = (this.state.positions[id] ??= { instrumentId: id, side: 'short', lots: [] });
      addLot(pos, { id: this.nextId('lot', 'L'), openDate: d, quantity: qty, unitBasis: notional.div(qty), basis: notional });
      this.addCashFlow(id, notional);
    } else {
      const pos = this.state.positions[id];
      const consumed = consumeFifo(pos, qty);
      realized = consumed.basis.minus(notional);
      post(L, d, 'trade', `Buy to cover ${qty} ${inst.symbol} @ ${fillPrice.toFixed(4)}`, [
        { account: ACCT.short(id), amount: consumed.basis, instrumentId: id },
        { account: ACCT.cash, amount: notional.negated(), instrumentId: id },
        { account: ACCT.realized, amount: realized.negated(), instrumentId: id },
      ], { orderId: o.id, fillId });
      if (positionQty(pos).isZero()) delete this.state.positions[id];
      this.addCashFlow(id, notional.negated());
    }
    if (comm.gt(0)) {
      post(L, d, 'commission', `Commission ${inst.symbol}`, [
        { account: ACCT.commissions, amount: comm, instrumentId: id },
        { account: ACCT.cash, amount: comm.negated(), instrumentId: id },
      ], { orderId: o.id, fillId });
      this.addCashFlow(id, comm.negated());
    }
    if (fees.gt(0)) {
      post(L, d, 'fee', `Regulatory fee ${inst.symbol}`, [
        { account: ACCT.fees, amount: fees, instrumentId: id },
        { account: ACCT.cash, amount: fees.negated(), instrumentId: id },
      ], { orderId: o.id, fillId });
      this.addCashFlow(id, fees.negated());
    }
    const fill: Fill = {
      id: fillId,
      orderId: o.id,
      date: d,
      instrumentId: id,
      action: o.action,
      quantity: qty,
      price: fillPrice,
      referencePrice: px6(ref),
      notional,
      commission: comm,
      fees,
      implicitCost: implicit,
      realizedPnl: realized,
      settlementDate,
      rule,
      source: o.source,
    };
    this.state.fills.push(fill);
    o.fillIds.push(fillId);
    o.filledQuantity = cumQty;
    if (o.notional) {
      o.quantity = cumQty;
      o.notional = undefined;
    }
    const complete = o.filledQuantity.gte(o.quantity);
    o.status = complete ? 'filled' : 'partially_filled';
    o.reserved = complete ? ZERO : o.reserved.times(o.quantity.minus(o.filledQuantity)).div(o.quantity);
    o.history.push({ date: d, event: complete ? 'filled' : 'partially_filled', detail: `${qty} @ ${fillPrice.toFixed(4)} — ${rule}` });
    const verb = { buy: 'Bought', sell: 'Sold', short: 'Sold short', cover: 'Covered' }[o.action];
    this.event(d, complete ? 'order_filled' : 'order_partially_filled', `${verb} ${qty} ${inst.symbol} at ${fillPrice.toFixed(2)} (${rule})`, { orderId: o.id, instrumentId: id, amount: notional.toFixed(2) });
    this.afterFill(o, qty, d, atOpen);
  }

  private afterFill(o: Order, qty: Decimal, d: ISODate, atOpen: boolean) {
    // One-cancels-other: reduce or cancel siblings.
    if (o.ocoGroup) {
      for (const s of this.state.orders) {
        if (s.id === o.id || s.ocoGroup !== o.ocoGroup || !this.isOpenOrder(s)) continue;
        if (o.status === 'filled') this.closeOrder(s, 'cancelled', d, `One-cancels-other: ${o.id} filled`);
        else {
          s.quantity = dmax(s.filledQuantity, s.quantity.minus(qty));
          s.history.push({ date: d, event: 'reduced', detail: `OCO sibling ${o.id} partially filled` });
        }
      }
    }
    // Bracket children: create or resize to the parent's filled quantity.
    if (o.attach && (o.attach.takeProfit || o.attach.stopLoss)) {
      const inst = this.instrument(o.instrumentId)!;
      const closeAction: OrderAction = o.action === 'buy' ? 'sell' : 'cover';
      const group = `B${o.id}`;
      const children = this.state.orders.filter((c) => c.parentId === o.id && this.isOpenOrder(c));
      const filledAtOpen = atOpen;
      const activeFrom = filledAtOpen ? d : this.calendar.nextSession(d);
      if (children.length) {
        for (const c of children) c.quantity = c.filledQuantity.plus(o.filledQuantity.minus(c.filledQuantity));
      } else {
        const base = { instrument: inst, quantity: o.filledQuantity, notional: undefined, limitPrice: undefined, stopPrice: undefined, takeProfit: undefined, stopLoss: undefined, trailValue: undefined };
        // Stop-loss first so it is evaluated before the take-profit on ambiguous days.
        if (o.attach.stopLoss) {
          this.createOrder(
            { instrumentId: inst.id, action: closeAction, type: 'stop', tif: 'gtc', quantity: o.filledQuantity.toString() },
            { ...base, stopPrice: o.attach.stopLoss },
            ZERO,
            o.source,
            activeFrom,
            { parentId: o.id, ocoGroup: group, note: 'Stop-loss (bracket)' },
          );
        }
        if (o.attach.takeProfit) {
          this.createOrder(
            { instrumentId: inst.id, action: closeAction, type: 'limit', tif: 'gtc', quantity: o.filledQuantity.toString() },
            { ...base, limitPrice: o.attach.takeProfit },
            ZERO,
            o.source,
            activeFrom,
            { parentId: o.id, ocoGroup: group, note: 'Take-profit (bracket)' },
          );
        }
      }
    }
  }

  private closeOrder(o: Order, status: 'cancelled' | 'expired' | 'rejected', d: ISODate, reason: string, code?: string) {
    o.status = status;
    o.reserved = ZERO;
    if (code) o.rejectReason = code;
    o.history.push({ date: d, event: status, detail: reason });
    const inst = this.instrument(o.instrumentId);
    const type: SimEventType = status === 'cancelled' ? 'order_cancelled' : status === 'expired' ? 'order_expired' : 'order_rejected';
    this.event(d, type, `Order ${o.id} (${o.action} ${inst?.symbol ?? o.instrumentId}) ${status}: ${reason}`, { orderId: o.id, instrumentId: o.instrumentId });
  }

  private expireOrders(d: ISODate) {
    for (const o of this.state.orders) {
      if (!this.isOpenOrder(o)) continue;
      if (o.tif === 'day' && o.activeFrom <= d) this.closeOrder(o, 'expired', d, o.filledQuantity.gt(0) ? 'Day order: unfilled remainder expired at the close' : 'Day order expired unfilled at the close');
      else if (o.tif === 'gtd' && o.gtdDate && o.gtdDate <= d) this.closeOrder(o, 'expired', d, 'Good-till date reached');
    }
  }

  // ---- options --------------------------------------------------------------

  /** Close (part of) an option position at a price without commission. */
  private closeOptionAt(id: string, p: Decimal, d: ISODate, rule: string, qtyIn?: Decimal) {
    const pos = this.state.positions[id];
    if (!pos) return;
    const qty = qtyIn ?? positionQty(pos);
    const mult = this.multiplier(id);
    const value = money(qty.times(p).times(mult));
    const consumed = consumeFifo(pos, qty);
    if (pos.side === 'long') {
      const realized = value.minus(consumed.basis);
      post(this.state.ledger, d, 'option_expiry', `${rule}: ${this.instrument(id)?.symbol}`, [
        { account: ACCT.cash, amount: value, instrumentId: id },
        { account: ACCT.securities(id), amount: consumed.basis.negated(), instrumentId: id },
        { account: ACCT.realized, amount: realized.negated(), instrumentId: id },
      ]);
      this.addCashFlow(id, value);
      this.recordClosingFill(id, 'sell', qty, p, d, rule, realized);
    } else {
      const realized = consumed.basis.minus(value);
      post(this.state.ledger, d, 'option_expiry', `${rule}: ${this.instrument(id)?.symbol}`, [
        { account: ACCT.short(id), amount: consumed.basis, instrumentId: id },
        { account: ACCT.cash, amount: value.negated(), instrumentId: id },
        { account: ACCT.realized, amount: realized.negated(), instrumentId: id },
      ]);
      this.addCashFlow(id, value.negated());
      this.recordClosingFill(id, 'cover', qty, p, d, rule, realized);
    }
    if (positionQty(pos).isZero()) delete this.state.positions[id];
  }

  /** Trade shares of the underlying at a settlement price (exercise/assignment), no commission. */
  private deliverShares(underlyingId: string, signedShares: Decimal, S: Decimal, d: ISODate, rule: string) {
    if (signedShares.isZero()) return;
    const inst = this.instrument(underlyingId)!;
    const fakeOrder: Order = {
      id: `X${this.state.fills.length + 1}`,
      seq: 0,
      instrumentId: underlyingId,
      action: 'buy',
      type: 'market',
      quantity: ZERO,
      filledQuantity: ZERO,
      tif: 'day',
      status: 'working',
      placedAt: d,
      activeFrom: d,
      source: 'system',
      reserved: ZERO,
      history: [],
      fillIds: [],
      commissionCharged: D('1e9'), // suppress commission
    };
    const pos = this.state.positions[underlyingId];
    let remaining = signedShares;
    const savedRealism = this.config.realism;
    (this.state.config as SimulationConfig).realism = 'simplified'; // no regulatory fee on exercise
    try {
      if (remaining.gt(0)) {
        // Buying shares: cover a short first, then go long.
        if (pos?.side === 'short') {
          const n = dmin(remaining, positionQty(pos));
          this.executeFill({ ...fakeOrder, action: 'cover', quantity: n }, inst, n, S, S, rule, d);
          remaining = remaining.minus(n);
        }
        if (remaining.gt(0)) this.executeFill({ ...fakeOrder, action: 'buy', quantity: remaining }, inst, remaining, S, S, rule, d);
      } else {
        let need = remaining.abs();
        if (pos?.side === 'long') {
          const n = dmin(need, positionQty(pos));
          this.executeFill({ ...fakeOrder, action: 'sell', quantity: n }, inst, n, S, S, rule, d);
          need = need.minus(n);
        }
        if (need.gt(0)) this.executeFill({ ...fakeOrder, action: 'short', quantity: need }, inst, need, S, S, rule, d);
      }
    } finally {
      (this.state.config as SimulationConfig).realism = savedRealism;
    }
    // Remove the synthetic order traces from the fills' orderId.
    for (const f of this.state.fills) if (f.orderId.startsWith('X')) f.orderId = '';
  }

  private exerciseOrAssign(id: string, qty: Decimal, S: Decimal, d: ISODate, rule: string) {
    const entry = this.state.derived[id];
    const pos = this.state.positions[id];
    if (!entry?.option || !pos) return;
    const spec = entry.option;
    const intr = D(intrinsic(S.toNumber(), spec.strike, spec.right)).toDecimalPlaces(4);
    const shares = qty.times(spec.multiplier);
    const long = pos.side === 'long';
    const symbol = entry.instrument.symbol;
    // Cash account: a long call that cannot be paid for, or a long put without shares, is closed at intrinsic instead.
    if (this.config.accountType === 'cash' && long) {
      const cash = balance(this.state.ledger, ACCT.cash);
      const upos = this.state.positions[spec.underlyingId];
      const sharesHeld = upos?.side === 'long' ? positionQty(upos) : ZERO;
      const cannot = spec.right === 'C' ? cash.plus(intr.times(shares)).lt(S.times(shares)) : sharesHeld.lt(shares);
      if (cannot) {
        this.closeOptionAt(id, intr, d, `${rule}: closed at intrinsic value (cash account cannot take delivery)`, qty);
        this.event(d, 'option_exercised', `${symbol}: closed at intrinsic value $${intr.toFixed(2)} (cash account could not take delivery)`, { instrumentId: id });
        return;
      }
    }
    this.closeOptionAt(id, intr, d, `${rule}: option closed at intrinsic value`, qty);
    // Call holder buys, put holder sells; writers take the other side.
    const direction = spec.right === 'C' ? (long ? 1 : -1) : long ? -1 : 1;
    this.deliverShares(spec.underlyingId, shares.times(direction), S, d, `${long ? 'Exercise' : 'Assignment'} of ${symbol} at strike ${spec.strike} (booked at settlement price ${S.toFixed(2)})`);
    this.event(d, long ? 'option_exercised' : 'option_assigned', `${symbol}: ${long ? 'exercised' : 'assigned'} ${qty} contract(s); ${shares} shares ${direction > 0 ? 'bought' : 'sold'} at the $${spec.strike} strike`, { instrumentId: id });
  }

  private processOptionEvents(view: PointInTimeView, d: ISODate) {
    for (const id of this.sortedPositionIds()) {
      const entry = this.state.derived[id];
      if (!entry?.option) continue;
      const spec = entry.option;
      const pos = this.state.positions[id];
      if (!pos) continue;
      if (spec.expiry <= d) {
        const ub = view.lastBar(spec.underlyingId, d);
        if (!ub) continue;
        const S = D(ub.close);
        const intr = intrinsic(ub.close, spec.strike, spec.right);
        if (intr >= 0.01) this.exerciseOrAssign(id, positionQty(pos), S, d, 'Expiration: automatic exercise (in the money by $0.01 or more)');
        else {
          this.closeOptionAt(id, ZERO, d, 'Expired worthless (out of the money)');
          this.event(d, 'option_expired', `${entry.instrument.symbol} expired worthless`, { instrumentId: id });
        }
        continue;
      }
      // Early assignment of short calls before an announced ex-dividend date.
      if (pos.side === 'short' && spec.right === 'C') {
        const next = this.calendar.nextSession(d);
        const div = view.announcedActions(spec.underlyingId, 10).find((a) => a.type === 'cash_dividend' && a.exDate === next);
        if (div && div.type === 'cash_dividend') {
          const m = this.optionModel(spec, d, 'close');
          const ub = view.bar(spec.underlyingId, d);
          if (m && ub) {
            const intr = intrinsic(ub.close, spec.strike, 'C');
            const extrinsic = m.mid - intr;
            if (intr > 0 && div.amount > extrinsic) {
              this.exerciseOrAssign(id, positionQty(pos), D(ub.close), d, 'Early assignment before ex-dividend (dividend exceeds remaining time value)');
            }
          }
        }
      }
    }
  }

  // ---- futures --------------------------------------------------------------

  private futuresTrade(o: Order, inst: Instrument, qty: Decimal, p: Decimal, d: ISODate, fillId: string): Decimal | undefined {
    const mult = D(inst.multiplier ?? 1);
    const id = inst.id;
    if (o.action === 'buy' || o.action === 'short') {
      const side = o.action === 'buy' ? 'long' : 'short';
      const pos = (this.state.positions[id] ??= { instrumentId: id, side, lots: [] });
      addLot(pos, { id: this.nextId('lot', 'L'), openDate: d, quantity: qty, unitBasis: p, basis: ZERO, mark: p });
      return undefined;
    }
    const pos = this.state.positions[id];
    let remaining = qty;
    let realizedTotal = ZERO;
    let variation = ZERO;
    while (remaining.gt(0) && pos.lots.length) {
      const lot = pos.lots[0];
      const n = dmin(remaining, lot.quantity);
      const sign = pos.side === 'long' ? 1 : -1;
      variation = variation.plus(p.minus(lot.mark ?? lot.unitBasis).times(n).times(mult).times(sign));
      realizedTotal = realizedTotal.plus(p.minus(lot.unitBasis).times(n).times(mult).times(sign));
      lot.quantity = lot.quantity.minus(n);
      remaining = remaining.minus(n);
      if (lot.quantity.isZero()) pos.lots.shift();
    }
    const v = money(variation);
    post(this.state.ledger, d, 'futures_settlement', `Close ${qty} ${inst.symbol} @ ${p.toFixed(2)}: variation since last settlement`, [
      { account: ACCT.cash, amount: v, instrumentId: id },
      { account: ACCT.futuresPnl, amount: v.negated(), instrumentId: id },
    ], { orderId: o.id, fillId });
    this.addCashFlow(id, v);
    if (positionQty(pos).isZero()) delete this.state.positions[id];
    return money(realizedTotal);
  }

  private settleFutures(d: ISODate) {
    for (const id of this.sortedPositionIds()) {
      const entry = this.state.derived[id];
      if (!entry?.future) continue;
      const pos = this.state.positions[id];
      const spec = entry.future;
      const bar = this.futuresBar(spec, d);
      if (!bar) continue;
      const expiring = spec.expiry <= d;
      const settle = expiring ? D(bar.close).div(1) : D(bar.close);
      const finalPrice = expiring ? D(new PointInTimeView(this.md, d).bar(spec.indexInstrumentId, d)?.close ?? bar.close) : settle;
      const mult = D(spec.multiplier);
      const sign = pos.side === 'long' ? 1 : -1;
      let variation = ZERO;
      for (const lot of pos.lots) {
        variation = variation.plus(finalPrice.minus(lot.mark ?? lot.unitBasis).times(lot.quantity).times(mult).times(sign));
        lot.mark = finalPrice;
      }
      const v = money(variation);
      if (!v.isZero()) {
        post(this.state.ledger, d, 'futures_settlement', `Daily settlement ${entry.instrument.symbol} @ ${finalPrice.toFixed(2)}`, [
          { account: ACCT.cash, amount: v, instrumentId: id },
          { account: ACCT.futuresPnl, amount: v.negated(), instrumentId: id },
        ]);
        this.addCashFlow(id, v);
      }
      if (expiring) {
        const qty = positionQty(pos);
        let realized = ZERO;
        for (const lot of pos.lots) realized = realized.plus(finalPrice.minus(lot.unitBasis).times(lot.quantity).times(mult).times(sign));
        this.recordClosingFill(id, pos.side === 'long' ? 'sell' : 'cover', qty, finalPrice, d, 'Futures expiry: cash settled at the final index close', money(realized));
        delete this.state.positions[id];
        this.event(d, 'futures_expired', `${entry.instrument.symbol} expired and was cash-settled at ${finalPrice.toFixed(2)}`, { instrumentId: id });
      }
    }
  }

  // ---- close: snapshot, margin, limits ---------------------------------------

  private snapshot(view: PointInTimeView, d: ISODate): Valuation {
    const v = this.valuation(d, 'close');
    const marks: PositionMark[] = v.marks.map((m) => ({
      instrumentId: m.instrumentId,
      quantity: m.quantity.toString(),
      price: m.price.toString(),
      marketValue: money(m.marketValue).toString(),
      cumulativeCashFlow: money(this.state.cashFlows[m.instrumentId] ?? ZERO).toString(),
      stale: m.stale,
    }));
    // Keep cash-flow totals for instruments no longer held so attribution stays complete.
    for (const [id, cf] of Object.entries(this.state.cashFlows)) {
      if (!marks.some((m) => m.instrumentId === id)) {
        marks.push({ instrumentId: id, quantity: '0', price: '0', marketValue: '0', cumulativeCashFlow: money(cf).toString(), stale: false });
      }
    }
    marks.sort((a, b) => (a.instrumentId < b.instrumentId ? -1 : 1));
    const rf = this.config.rates.riskFree ? view.latestValue(this.config.rates.riskFree)?.value : undefined;
    this.state.daily.push({
      date: d,
      equity: money(v.equity).toString(),
      cash: v.cash.toString(),
      longValue: money(v.longValue).toString(),
      shortValue: money(v.shortValue).toString(),
      optionValue: money(v.optionValue).toString(),
      receivables: v.receivables.minus(v.payables).toString(),
      accruals: money(v.accrued).toString(),
      maintenanceRequirement: money(v.risk.maintenanceRequirement).toString(),
      buyingPower: money(v.risk.buyingPower).toString(),
      grossExposure: money(v.risk.grossExposure).toString(),
      netExposure: money(v.risk.netExposure).toString(),
      riskFreeRate: rf,
      marks,
    });
    if (v.equity.gt(this.state.peakEquity)) this.state.peakEquity = money(v.equity);
    return v;
  }

  private checkMargin(v: Valuation, d: ISODate) {
    const items = v.items;
    const whole = (id: string) => {
      const inst = this.instrument(id);
      return !this.config.allowFractional || inst?.kind === 'option' || inst?.kind === 'future';
    };
    if (v.equity.lte(0) && Object.keys(this.state.positions).length) {
      this.event(d, 'margin_call', `Account equity is $${v.equity.toFixed(2)}: all positions will be liquidated at the next open`);
      this.state.liquidationQueue = Object.values(this.state.positions).map((p) => ({ instrumentId: p.instrumentId, side: p.side, quantity: positionQty(p) }));
      return;
    }
    if (this.config.accountType === 'margin' && v.risk.marginCall) {
      const plan = planLiquidation(v.equity, items, whole);
      this.event(d, 'margin_call', `Margin call: equity $${v.equity.toFixed(2)} is below the maintenance requirement $${v.risk.maintenanceRequirement.toFixed(2)}. ${plan.length} position(s) will be reduced at the next open.`, { amount: v.risk.deficiency.toFixed(2) });
      this.state.liquidationQueue = plan;
      return;
    }
    if (this.config.accountType === 'cash' && v.cash.lt(0)) {
      // A cash account cannot borrow: raise cash from the largest long positions.
      const deficit = v.cash.abs().times('1.05');
      const longs = v.marks.filter((m) => m.marketValue.gt(0) && this.instrument(m.instrumentId)?.kind !== 'money_market').sort((a, b) => b.marketValue.comparedTo(a.marketValue));
      let raised = ZERO;
      const plan: LiquidationStep[] = [];
      for (const m of longs) {
        if (raised.gte(deficit)) break;
        const need = deficit.minus(raised);
        let q = m.quantity.times(dmin(ONE, need.div(m.marketValue)));
        q = whole(m.instrumentId) ? q.toDecimalPlaces(0, Decimal.ROUND_UP) : q.toDecimalPlaces(6, Decimal.ROUND_UP);
        q = dmin(q, m.quantity);
        plan.push({ instrumentId: m.instrumentId, side: 'long', quantity: q });
        raised = raised.plus(m.marketValue.times(q.div(m.quantity)));
      }
      // Money-market holdings are redeemed at $1 without a trade order.
      this.event(d, 'margin_call', `Cash balance is negative ($${v.cash.toFixed(2)}); positions will be sold at the next open to cover it.`);
      this.state.liquidationQueue = plan;
    }
  }

  private checkLimits(v: Valuation, d: ISODate) {
    const lim = this.config.limits;
    if (!lim?.maxDrawdown) return;
    const dd = ONE.minus(v.equity.div(this.state.peakEquity));
    if (dd.gte(lim.maxDrawdown) && this.state.status === 'active') {
      this.event(d, 'limit_breach', `Drawdown of ${dd.times(100).toFixed(1)} % breached the ${(lim.maxDrawdown * 100).toFixed(0)} % limit: the scenario ends this week.`);
      this.finish(`Maximum drawdown limit (${(lim.maxDrawdown * 100).toFixed(0)} %) breached`);
    }
  }
}

/** Synthetic futures roots offered when the dataset contains the index instruments. */
export const FUTURES_ROOTS = [
  { root: 'ES', name: 'S&P 500 index', indexInstrumentId: 'US:^GSPC', dividendProxyId: 'US:SPY', multiplier: 50, tick: 0.25, settlement: 'cash' as const },
  { root: 'NQ', name: 'Nasdaq-100 index', indexInstrumentId: 'US:^NDX', dividendProxyId: 'US:QQQ', multiplier: 20, tick: 0.25, settlement: 'cash' as const },
  { root: 'SYNX', name: 'Synthetic market index', indexInstrumentId: 'SYN:IDX', dividendProxyId: 'SYN:MKT', multiplier: 50, tick: 0.25, settlement: 'cash' as const },
];
