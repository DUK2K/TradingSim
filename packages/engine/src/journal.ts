/**
 * Investment journal and predictions. Entries are immutable once written;
 * revisions are new entries that reference the original. See
 * SIMULATION_RULES.md §14.
 */
import type { ISODate } from './dates.js';
import { canonicalJSON, sha256Hex } from './serialization.js';
import type { Bar, CorporateAction } from './types.js';

export type Direction = 'up' | 'down' | 'flat';

export interface JournalInput {
  title: string;
  instrumentId?: string;
  hypothesis?: string;
  expectedDirection?: Direction;
  priceTarget?: number;
  expectedMovePct?: number;
  timeframeWeeks?: number;
  /** 50–100 */
  confidence?: number;
  supportingInfo?: string;
  risks?: string;
  exitPlan?: string;
  sizingRationale?: string;
  body?: string;
  revises?: string;
  linkedOrderIds?: string[];
  tags?: string[];
}

export interface JournalEntry extends JournalInput {
  id: string;
  seq: number;
  date: ISODate;
  weekIndex: number;
  /** SHA-256 of the entry's content and date: proves it was not altered later. */
  hash: string;
}

export interface PredictionInput {
  instrumentId: string;
  direction: Direction;
  /** Optional price target. */
  targetPrice?: number;
  /** Optional expected move in percent (e.g. 8 for +8 %, -5 for −5 %). */
  movePct?: number;
  horizonWeeks: number;
  /** Probability (50–100) that the direction call is right. */
  confidence: number;
  rationale?: string;
  journalId?: string;
}

export interface PredictionOutcome {
  resolvedAt: ISODate;
  finalPrice: number;
  realizedMovePct: number;
  realizedDirection: Direction;
  directionCorrect: boolean;
  /** |predicted − realised| in percentage points, when a magnitude was given. */
  magnitudeErrorPct?: number;
  targetReached?: boolean;
  targetReachedDate?: ISODate;
  /** (p − outcome)² for the direction call. */
  brier: number;
  bandPct: number;
}

export interface Prediction extends PredictionInput {
  id: string;
  date: ISODate;
  weekIndex: number;
  referencePrice: number;
  hash: string;
  outcome?: PredictionOutcome;
}

export function sealEntry<T extends object>(content: T, date: ISODate): string {
  return sha256Hex(canonicalJSON({ content, date }));
}

export function validateJournal(input: JournalInput): string | null {
  if (!input.title || input.title.trim().length === 0) return 'A title is required';
  if (input.title.length > 200) return 'Title is too long (200 characters max)';
  if (input.confidence !== undefined && (input.confidence < 50 || input.confidence > 100)) return 'Confidence must be between 50 and 100';
  if (input.timeframeWeeks !== undefined && (input.timeframeWeeks < 1 || input.timeframeWeeks > 520)) return 'Timeframe must be 1–520 weeks';
  for (const k of ['hypothesis', 'supportingInfo', 'risks', 'exitPlan', 'sizingRationale', 'body'] as const) {
    const v = input[k];
    if (v !== undefined && v.length > 10_000) return `${k} is too long`;
  }
  return null;
}

export function validatePrediction(input: PredictionInput): string | null {
  if (!input.instrumentId) return 'Instrument is required';
  if (!['up', 'down', 'flat'].includes(input.direction)) return 'Direction must be up, down or flat';
  if (!Number.isInteger(input.horizonWeeks) || input.horizonWeeks < 1 || input.horizonWeeks > 260) return 'Horizon must be 1–260 weeks';
  if (!(input.confidence >= 50 && input.confidence <= 100)) return 'Confidence must be between 50 and 100';
  if (input.targetPrice !== undefined && !(input.targetPrice > 0)) return 'Target price must be positive';
  return null;
}

/** Realised-direction band: ±1 % × √(horizon in weeks). */
export function directionBand(horizonWeeks: number): number {
  return 1 * Math.sqrt(horizonWeeks);
}

/** Cumulative split factor for splits with ex-date in (from, to]. */
export function splitFactor(actions: CorporateAction[], from: ISODate, to: ISODate): number {
  let f = 1;
  for (const a of actions) if (a.type === 'split' && a.exDate > from && a.exDate <= to) f *= a.ratioTo / a.ratioFrom;
  return f;
}

/**
 * Evaluate a prediction using bars after its date up to and including `asOf`.
 * Prices after a split are converted back to the prediction's share basis.
 */
export function evaluatePrediction(p: Prediction, bars: Bar[], actions: CorporateAction[], asOf: ISODate): PredictionOutcome | undefined {
  const after = bars.filter((b) => b.date > p.date && b.date <= asOf);
  if (!after.length) return undefined;
  const adj = (b: Bar) => b.close * splitFactor(actions, p.date, b.date);
  const last = after[after.length - 1];
  const finalPrice = adj(last);
  const move = (finalPrice / p.referencePrice - 1) * 100;
  const band = directionBand(p.horizonWeeks);
  const realizedDirection: Direction = move > band ? 'up' : move < -band ? 'down' : 'flat';
  const directionCorrect = realizedDirection === p.direction;
  const prob = p.confidence / 100;
  const brier = (prob - (directionCorrect ? 1 : 0)) ** 2;
  const out: PredictionOutcome = {
    resolvedAt: asOf,
    finalPrice: Math.round(finalPrice * 10000) / 10000,
    realizedMovePct: Math.round(move * 100) / 100,
    realizedDirection,
    directionCorrect,
    brier: Math.round(brier * 10000) / 10000,
    bandPct: Math.round(band * 100) / 100,
  };
  const predictedMove =
    p.movePct !== undefined ? p.movePct : p.targetPrice !== undefined ? (p.targetPrice / p.referencePrice - 1) * 100 : undefined;
  if (predictedMove !== undefined) out.magnitudeErrorPct = Math.round(Math.abs(predictedMove - move) * 100) / 100;
  if (p.targetPrice !== undefined) {
    const up = p.targetPrice >= p.referencePrice;
    const hit = after.find((b) => {
      const f = splitFactor(actions, p.date, b.date);
      return up ? b.high * f >= p.targetPrice! : b.low * f <= p.targetPrice!;
    });
    out.targetReached = !!hit;
    if (hit) out.targetReachedDate = hit.date;
  }
  return out;
}

export interface PredictionStats {
  total: number;
  resolved: number;
  directionAccuracy: number | null;
  meanBrier: number | null;
  meanMagnitudeError: number | null;
  targetHitRate: number | null;
  /** Accuracy by confidence bucket, for calibration. */
  calibration: Array<{ bucket: string; count: number; accuracy: number; meanConfidence: number }>;
  smallSample: boolean;
}

export function predictionStats(preds: Prediction[]): PredictionStats {
  const r = preds.filter((p) => p.outcome);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const buckets = [
    [50, 60],
    [60, 70],
    [70, 80],
    [80, 90],
    [90, 101],
  ];
  const calibration = buckets
    .map(([lo, hi]) => {
      const inB = r.filter((p) => p.confidence >= lo && p.confidence < hi);
      return {
        bucket: `${lo}–${Math.min(hi, 100)}%`,
        count: inB.length,
        accuracy: inB.length ? inB.filter((p) => p.outcome!.directionCorrect).length / inB.length : 0,
        meanConfidence: inB.length ? inB.reduce((a, p) => a + p.confidence, 0) / inB.length / 100 : 0,
      };
    })
    .filter((b) => b.count > 0);
  const mags = r.map((p) => p.outcome!.magnitudeErrorPct).filter((x): x is number => x !== undefined);
  const targets = r.filter((p) => p.outcome!.targetReached !== undefined);
  return {
    total: preds.length,
    resolved: r.length,
    directionAccuracy: r.length ? r.filter((p) => p.outcome!.directionCorrect).length / r.length : null,
    meanBrier: mean(r.map((p) => p.outcome!.brier)),
    meanMagnitudeError: mean(mags),
    targetHitRate: targets.length ? targets.filter((p) => p.outcome!.targetReached).length / targets.length : null,
    calibration,
    smallSample: r.length < 10,
  };
}
