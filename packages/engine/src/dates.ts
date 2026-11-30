/**
 * ISO calendar-date helpers. Dates are 'YYYY-MM-DD' strings and all arithmetic
 * is done in UTC so results never depend on the host time zone.
 */
export type ISODate = string;

const DAY_MS = 86_400_000;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isISODate(s: unknown): s is ISODate {
  if (typeof s !== 'string' || !ISO_RE.test(s)) return false;
  const t = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(t) && toISO(t) === s;
}

export function assertISODate(s: unknown, label = 'date'): asserts s is ISODate {
  if (!isISODate(s)) throw new Error(`Invalid ${label}: ${String(s)}`);
}

function toISO(ms: number): ISODate {
  return new Date(ms).toISOString().slice(0, 10);
}

export function toMs(d: ISODate): number {
  return Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
}

export function fromParts(y: number, m: number, day: number): ISODate {
  return toISO(Date.UTC(y, m - 1, day));
}

export function addDays(d: ISODate, n: number): ISODate {
  return toISO(toMs(d) + n * DAY_MS);
}

export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((toMs(a) - toMs(b)) / DAY_MS);
}

/** 0 = Sunday … 6 = Saturday */
export function weekday(d: ISODate): number {
  return new Date(toMs(d)).getUTCDay();
}

export function year(d: ISODate): number {
  return +d.slice(0, 4);
}
export function month(d: ISODate): number {
  return +d.slice(5, 7);
}
export function dayOfMonth(d: ISODate): number {
  return +d.slice(8, 10);
}

/** Monday of the ISO week containing d. */
export function weekStart(d: ISODate): ISODate {
  const wd = weekday(d);
  return addDays(d, wd === 0 ? -6 : 1 - wd);
}

export function lastDayOfMonth(y: number, m: number): ISODate {
  return toISO(Date.UTC(y, m, 0));
}

/** n-th (1-based) given weekday of a month; n = -1 for the last one. */
export function nthWeekday(y: number, m: number, wd: number, n: number): ISODate {
  if (n > 0) {
    const first = fromParts(y, m, 1);
    const offset = (wd - weekday(first) + 7) % 7;
    return addDays(first, offset + (n - 1) * 7);
  }
  const last = lastDayOfMonth(y, m);
  const offset = (weekday(last) - wd + 7) % 7;
  return addDays(last, -offset);
}

export function compareDates(a: ISODate, b: ISODate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function maxDate(a: ISODate, b: ISODate): ISODate {
  return a > b ? a : b;
}
export function minDate(a: ISODate, b: ISODate): ISODate {
  return a < b ? a : b;
}

/** Western (Gregorian) Easter Sunday — anonymous Gregorian algorithm. */
export function easterSunday(y: number): ISODate {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return fromParts(y, month, day);
}

export function quarterOf(d: ISODate): number {
  return Math.floor((month(d) - 1) / 3) + 1;
}
