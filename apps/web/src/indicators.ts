/** Technical indicators computed from bars the client already has (all at or before the decision point). */
export interface Bar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}
export type Point = { time: string; value: number };

export function sma(bars: Bar[], n: number): Point[] {
  const out: Point[] = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].close;
    if (i >= n) sum -= bars[i - n].close;
    if (i >= n - 1) out.push({ time: bars[i].date, value: sum / n });
  }
  return out;
}

export function emaValues(values: number[], n: number): number[] {
  const k = 2 / (n + 1);
  const out: number[] = [];
  let e = values[0];
  values.forEach((v, i) => {
    e = i === 0 ? v : v * k + e * (1 - k);
    out.push(e);
  });
  return out;
}

export function ema(bars: Bar[], n: number): Point[] {
  const e = emaValues(bars.map((b) => b.close), n);
  return bars.map((b, i) => ({ time: b.date, value: e[i] })).slice(n - 1);
}

export function rsi(bars: Bar[], n = 14): Point[] {
  const out: Point[] = [];
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < bars.length; i++) {
    const ch = bars[i].close - bars[i - 1].close;
    const g = Math.max(0, ch);
    const l = Math.max(0, -ch);
    if (i <= n) {
      gain += g / n;
      loss += l / n;
      if (i === n) out.push({ time: bars[i].date, value: loss === 0 ? 100 : 100 - 100 / (1 + gain / loss) });
    } else {
      gain = (gain * (n - 1) + g) / n;
      loss = (loss * (n - 1) + l) / n;
      out.push({ time: bars[i].date, value: loss === 0 ? 100 : 100 - 100 / (1 + gain / loss) });
    }
  }
  return out;
}

export function macd(bars: Bar[]): { macd: Point[]; signal: Point[]; hist: Point[] } {
  const closes = bars.map((b) => b.close);
  const e12 = emaValues(closes, 12);
  const e26 = emaValues(closes, 26);
  const line = closes.map((_, i) => e12[i] - e26[i]);
  const sig = emaValues(line.slice(25), 9);
  const out = { macd: [] as Point[], signal: [] as Point[], hist: [] as Point[] };
  for (let i = 25; i < bars.length; i++) {
    const s = sig[i - 25];
    if (i < 33) continue;
    out.macd.push({ time: bars[i].date, value: line[i] });
    out.signal.push({ time: bars[i].date, value: s });
    out.hist.push({ time: bars[i].date, value: line[i] - s });
  }
  return out;
}

export function bollinger(bars: Bar[], n = 20, k = 2): { upper: Point[]; lower: Point[]; mid: Point[] } {
  const out = { upper: [] as Point[], lower: [] as Point[], mid: [] as Point[] };
  for (let i = n - 1; i < bars.length; i++) {
    const slice = bars.slice(i - n + 1, i + 1).map((b) => b.close);
    const m = slice.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(slice.reduce((a, b) => a + (b - m) ** 2, 0) / n);
    out.mid.push({ time: bars[i].date, value: m });
    out.upper.push({ time: bars[i].date, value: m + k * sd });
    out.lower.push({ time: bars[i].date, value: m - k * sd });
  }
  return out;
}

export function atr(bars: Bar[], n = 14): Point[] {
  const out: Point[] = [];
  let a = 0;
  for (let i = 1; i < bars.length; i++) {
    const tr = Math.max(bars[i].high - bars[i].low, Math.abs(bars[i].high - bars[i - 1].close), Math.abs(bars[i].low - bars[i - 1].close));
    a = i <= n ? a + tr / n : (a * (n - 1) + tr) / n;
    if (i >= n) out.push({ time: bars[i].date, value: a });
  }
  return out;
}

export function obv(bars: Bar[]): Point[] {
  let v = 0;
  return bars.map((b, i) => {
    if (i > 0) v += b.close > bars[i - 1].close ? b.volume : b.close < bars[i - 1].close ? -b.volume : 0;
    return { time: b.date, value: v };
  });
}

/** Aggregate daily bars to weekly or monthly candles. */
export function resample(bars: Bar[], period: 'D' | 'W' | 'M'): Bar[] {
  if (period === 'D') return bars;
  const key = (d: string) => {
    if (period === 'M') return d.slice(0, 7);
    const t = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
    const wd = new Date(t).getUTCDay();
    return new Date(t - ((wd + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
  };
  const out: Bar[] = [];
  for (const b of bars) {
    const k = key(b.date);
    const last = out[out.length - 1];
    if (last && key(last.date) === k) {
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
      last.volume += b.volume;
      last.date = b.date;
    } else out.push({ ...b });
  }
  return out;
}
