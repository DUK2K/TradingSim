/**
 * NYSE trading calendar and settlement calendar. See SIMULATION_RULES.md §1.1.
 * Rules are valid from 1980 onward; datasets can additionally supply an
 * explicit session list, which is cross-checked by the dataset validator.
 */
import {
  type ISODate,
  addDays,
  easterSunday,
  fromParts,
  nthWeekday,
  weekday,
  weekStart,
  year as yearOf,
  month as monthOf,
} from './dates.js';

export const SPECIAL_CLOSURES: ReadonlyArray<{ date: ISODate; reason: string }> = [
  { date: '1985-09-27', reason: 'Hurricane Gloria' },
  { date: '1994-04-27', reason: 'National day of mourning (President Nixon)' },
  { date: '2001-09-11', reason: 'September 11 attacks' },
  { date: '2001-09-12', reason: 'September 11 attacks' },
  { date: '2001-09-13', reason: 'September 11 attacks' },
  { date: '2001-09-14', reason: 'September 11 attacks' },
  { date: '2004-06-11', reason: 'National day of mourning (President Reagan)' },
  { date: '2007-01-02', reason: 'National day of mourning (President Ford)' },
  { date: '2012-10-29', reason: 'Hurricane Sandy' },
  { date: '2012-10-30', reason: 'Hurricane Sandy' },
  { date: '2018-12-05', reason: 'National day of mourning (President G. H. W. Bush)' },
  { date: '2025-01-09', reason: 'National day of mourning (President Carter)' },
];

const SPECIAL_CLOSURE_DATES: ReadonlySet<ISODate> = new Set(SPECIAL_CLOSURES.map((c) => c.date));

function observedSatFriSunMon(d: ISODate): ISODate {
  const wd = weekday(d);
  if (wd === 6) return addDays(d, -1);
  if (wd === 0) return addDays(d, 1);
  return d;
}

/** NYSE full-day holidays for a year, with names. */
export function nyseHolidays(y: number): Map<ISODate, string> {
  const h = new Map<ISODate, string>();
  // New Year's Day: Sunday -> Monday; Saturday -> not observed (NYSE Rule 7.2).
  const ny = fromParts(y, 1, 1);
  if (weekday(ny) === 0) h.set(addDays(ny, 1), "New Year's Day (observed)");
  else if (weekday(ny) !== 6) h.set(ny, "New Year's Day");
  if (y >= 1998) h.set(nthWeekday(y, 1, 1, 3), 'Martin Luther King Jr. Day');
  h.set(nthWeekday(y, 2, 1, 3), "Washington's Birthday");
  h.set(addDays(easterSunday(y), -2), 'Good Friday');
  h.set(nthWeekday(y, 5, 1, -1), 'Memorial Day');
  if (y >= 2022) h.set(observedSatFriSunMon(fromParts(y, 6, 19)), 'Juneteenth');
  h.set(observedSatFriSunMon(fromParts(y, 7, 4)), 'Independence Day');
  h.set(nthWeekday(y, 9, 1, 1), 'Labor Day');
  h.set(nthWeekday(y, 11, 4, 4), 'Thanksgiving Day');
  h.set(observedSatFriSunMon(fromParts(y, 12, 25)), 'Christmas Day');
  for (const c of SPECIAL_CLOSURES) if (yearOf(c.date) === y) h.set(c.date, c.reason);
  return h;
}

/** Days when US settlement does not occur in addition to NYSE holidays. */
function bankOnlyHolidays(y: number): Set<ISODate> {
  const s = new Set<ISODate>();
  s.add(nthWeekday(y, 10, 1, 2)); // Columbus Day
  const vet = fromParts(y, 11, 11);
  // Federal Reserve: Sunday holidays observed Monday; Saturday holidays not observed.
  if (weekday(vet) === 0) s.add(addDays(vet, 1));
  else if (weekday(vet) !== 6) s.add(vet);
  return s;
}

export class TradingCalendar {
  private holidayCache = new Map<number, Map<ISODate, string>>();
  private bankCache = new Map<number, Set<ISODate>>();
  private explicit?: Set<ISODate>;
  private explicitSorted?: ISODate[];

  /**
   * @param explicitSessions optional authoritative session list (e.g. from a
   *   dataset). When given, `isSession` uses it inside its date range and the
   *   rules outside it.
   */
  constructor(explicitSessions?: ISODate[]) {
    if (explicitSessions && explicitSessions.length) {
      this.explicitSorted = [...explicitSessions].sort();
      this.explicit = new Set(this.explicitSorted);
    }
  }

  holidays(y: number): Map<ISODate, string> {
    let h = this.holidayCache.get(y);
    if (!h) {
      h = nyseHolidays(y);
      this.holidayCache.set(y, h);
    }
    return h;
  }

  holidayName(d: ISODate): string | undefined {
    return this.holidays(yearOf(d)).get(d);
  }

  /**
   * A weekday that is not a regular, scheduled exchange holiday. Unscheduled closures
   * (SPECIAL_CLOSURES: storms, attacks, days of mourning) are not excluded, because they
   * could not be known in advance; this is what a player can be shown about future days.
   */
  isScheduledSession(d: ISODate): boolean {
    const wd = weekday(d);
    if (wd === 0 || wd === 6) return false;
    return !this.holidays(yearOf(d)).has(d) || SPECIAL_CLOSURE_DATES.has(d);
  }

  isRuleSession(d: ISODate): boolean {
    const wd = weekday(d);
    if (wd === 0 || wd === 6) return false;
    return !this.holidays(yearOf(d)).has(d);
  }

  isSession(d: ISODate): boolean {
    if (this.explicit && this.explicitSorted) {
      const first = this.explicitSorted[0];
      const last = this.explicitSorted[this.explicitSorted.length - 1];
      if (d >= first && d <= last) return this.explicit.has(d);
    }
    return this.isRuleSession(d);
  }

  nextSession(d: ISODate): ISODate {
    let x = addDays(d, 1);
    for (let i = 0; i < 30; i++, x = addDays(x, 1)) if (this.isSession(x)) return x;
    throw new Error(`No session within 30 days after ${d}`);
  }

  prevSession(d: ISODate): ISODate {
    let x = addDays(d, -1);
    for (let i = 0; i < 30; i++, x = addDays(x, -1)) if (this.isSession(x)) return x;
    throw new Error(`No session within 30 days before ${d}`);
  }

  /** Session on or after d. */
  sessionOnOrAfter(d: ISODate): ISODate {
    return this.isSession(d) ? d : this.nextSession(d);
  }

  /** Session on or before d. */
  sessionOnOrBefore(d: ISODate): ISODate {
    return this.isSession(d) ? d : this.prevSession(d);
  }

  /** Sessions in [from, to], inclusive. */
  sessionsBetween(from: ISODate, to: ISODate): ISODate[] {
    const out: ISODate[] = [];
    for (let x = from; x <= to; x = addDays(x, 1)) if (this.isSession(x)) out.push(x);
    return out;
  }

  /** Sessions in the calendar week (Mon–Sun) containing d. */
  sessionsInWeekOf(d: ISODate): ISODate[] {
    const mon = weekStart(d);
    return this.sessionsBetween(mon, addDays(mon, 6));
  }

  addSessions(d: ISODate, n: number): ISODate {
    let x = d;
    for (let i = 0; i < n; i++) x = this.nextSession(x);
    for (let i = 0; i > n; i--) x = this.prevSession(x);
    return x;
  }

  isSettlementDay(d: ISODate): boolean {
    if (!this.isSession(d)) return false;
    const y = yearOf(d);
    let b = this.bankCache.get(y);
    if (!b) {
      b = bankOnlyHolidays(y);
      this.bankCache.set(y, b);
    }
    return !b.has(d);
  }

  addSettlementDays(d: ISODate, n: number): ISODate {
    let x = d;
    let count = 0;
    for (let i = 0; i < 60 && count < n; i++) {
      x = addDays(x, 1);
      if (this.isSettlementDay(x)) count++;
    }
    return x;
  }

  /** First settlement day on or after d. */
  settlementOnOrAfter(d: ISODate): ISODate {
    let x = d;
    for (let i = 0; i < 30; i++, x = addDays(x, 1)) if (this.isSettlementDay(x)) return x;
    return x;
  }

  /** Standard monthly equity option expiration: third Friday, or the prior session if that is a holiday. */
  monthlyExpiration(y: number, m: number): ISODate {
    const f = nthWeekday(y, m, 5, 3);
    return this.isSession(f) ? f : this.prevSession(f);
  }

  /** Is d the first session of its calendar month? */
  isFirstSessionOfMonth(d: ISODate): boolean {
    return monthOf(this.prevSession(d)) !== monthOf(d);
  }
}

/** Regular-way settlement cycle for stock and ETF trades. SIMULATION_RULES.md §5. */
export function settlementDaysFor(tradeDate: ISODate): number {
  if (tradeDate >= '2024-05-28') return 1;
  if (tradeDate >= '2017-09-05') return 2;
  return 3;
}
