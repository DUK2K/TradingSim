import { describe, expect, it } from 'vitest';
import {
  D,
  TradingCalendar,
  easterSunday,
  matchOrder,
  nyseHolidays,
  settlementDaysFor,
  halfSpread,
  slippage,
  commission,
  regulatoryFee,
  type Bar,
} from '../src/index.js';

const cal = new TradingCalendar();

describe('NYSE calendar', () => {
  it('lists the 2018 holidays including the Bush day of mourning', () => {
    const h = [...nyseHolidays(2018).keys()].sort();
    expect(h).toEqual([
      '2018-01-01',
      '2018-01-15',
      '2018-02-19',
      '2018-03-30',
      '2018-05-28',
      '2018-07-04',
      '2018-09-03',
      '2018-11-22',
      '2018-12-05',
      '2018-12-25',
    ]);
  });

  it('applies observance rules', () => {
    // New Year's Day 2022 fell on a Saturday: no Friday closure (NYSE Rule 7.2).
    expect(cal.isSession('2021-12-31')).toBe(true);
    // Juneteenth 2022 fell on a Sunday: observed Monday 20 June.
    expect(cal.isSession('2022-06-20')).toBe(false);
    // Juneteenth was not a market holiday in 2021.
    expect(cal.isSession('2021-06-18')).toBe(true);
    // Independence Day 2020 was a Saturday: observed Friday 3 July.
    expect(cal.isSession('2020-07-03')).toBe(false);
    // Christmas 2021 was a Saturday: observed Friday 24 December.
    expect(cal.isSession('2021-12-24')).toBe(false);
    // MLK day only from 1998.
    expect(cal.isSession('1997-01-20')).toBe(true);
    expect(cal.isSession('1998-01-19')).toBe(false);
  });

  it('includes special closures', () => {
    for (const d of ['2001-09-11', '2001-09-14', '2012-10-29', '2012-10-30', '2007-01-02', '2025-01-09']) expect(cal.isSession(d)).toBe(false);
    expect(cal.nextSession('2001-09-10')).toBe('2001-09-17');
  });

  it('computes Easter correctly', () => {
    expect(easterSunday(2019)).toBe('2019-04-21');
    expect(easterSunday(2024)).toBe('2024-03-31');
    expect(easterSunday(2008)).toBe('2008-03-23');
  });

  it('uses the historical settlement cycle and skips bank holidays', () => {
    expect(settlementDaysFor('2017-09-01')).toBe(3);
    expect(settlementDaysFor('2017-09-05')).toBe(2);
    expect(settlementDaysFor('2024-05-28')).toBe(1);
    // Friday 2018-10-05, T+2: Monday 8 Oct is Columbus Day (stock market open, banks closed).
    expect(cal.isSession('2018-10-08')).toBe(true);
    expect(cal.addSettlementDays('2018-10-05', 2)).toBe('2018-10-10');
  });

  it('finds monthly option expirations', () => {
    expect(cal.monthlyExpiration(2018, 2)).toBe('2018-02-16');
    // Good Friday 2019-04-19 was the third Friday: expiration moves to Thursday.
    expect(cal.monthlyExpiration(2019, 4)).toBe('2019-04-18');
  });

  it('returns sessions of a week', () => {
    expect(cal.sessionsInWeekOf('2018-01-17')).toEqual(['2018-01-16', '2018-01-17', '2018-01-18', '2018-01-19']);
  });
});

const bar = (open: number, high: number, low: number, close: number): Bar => ({ date: '2018-01-08', open, high, low, close, volume: 1e6 });
const zero = D(0);

describe('execution policy on daily bars', () => {
  it('fills market orders at the open plus costs', () => {
    const r = matchOrder({ order: { action: 'buy', type: 'market' }, bar: bar(100, 105, 95, 102), halfSpread: D('0.0003'), slippage: D('0.0002') });
    expect(r.filled).toBe(true);
    expect(r.price!.toString()).toBe('100.05');
    expect(r.atOpen).toBe(true);
  });

  it('fills a buy limit at the open when the market gaps below the limit', () => {
    const r = matchOrder({ order: { action: 'buy', type: 'limit', limitPrice: D(98) }, bar: bar(95, 99, 94, 97), halfSpread: zero, slippage: zero });
    expect(r.price!.toString()).toBe('95');
  });

  it('fills a buy limit at the limit when the ask reaches it intraday', () => {
    const r = matchOrder({ order: { action: 'buy', type: 'limit', limitPrice: D(98) }, bar: bar(100, 101, 97, 100), halfSpread: D('0.001'), slippage: zero });
    // Low 97 × 1.001 = 97.097 ≤ 98 → fill at the limit.
    expect(r.filled).toBe(true);
    expect(r.price!.toString()).toBe('98');
  });

  it('does not fill a buy limit when only the bid touched it', () => {
    // Low exactly at the limit: the modelled ask (low × 1.01) never reached 98.
    const r = matchOrder({ order: { action: 'buy', type: 'limit', limitPrice: D(98) }, bar: bar(100, 101, 98, 100), halfSpread: D('0.01'), slippage: zero });
    expect(r.filled).toBe(false);
  });

  it('fills a sell stop at the open after a gap down (worse than the stop)', () => {
    const r = matchOrder({ order: { action: 'sell', type: 'stop', stopPrice: D(90) }, bar: bar(80, 85, 78, 84), halfSpread: zero, slippage: zero });
    expect(r.price!.toString()).toBe('80');
    expect(r.rule).toMatch(/gap/);
  });

  it('fills a sell stop at the stop when touched intraday', () => {
    const r = matchOrder({ order: { action: 'sell', type: 'stop', stopPrice: D(90) }, bar: bar(95, 96, 88, 89), halfSpread: zero, slippage: zero });
    expect(r.price!.toString()).toBe('90');
  });

  it('rests a stop-limit triggered intraday when the limit is not marketable at the trigger', () => {
    // Sell stop 90, limit 91 (limit above stop): at the touch price 90 the bid is below the limit.
    const r = matchOrder({ order: { action: 'sell', type: 'stop_limit', stopPrice: D(90), limitPrice: D(91) }, bar: bar(95, 96, 88, 89), halfSpread: zero, slippage: zero });
    expect(r.filled).toBe(false);
    expect(r.triggered).toBe(true);
  });

  it('fills a stop-limit triggered at the open later in the day if the limit trades', () => {
    // Gap down to 85 triggers the stop at the open; the high of 92 occurs after the open, so the 91 limit fills.
    const r = matchOrder({ order: { action: 'sell', type: 'stop_limit', stopPrice: D(90), limitPrice: D(91) }, bar: bar(85, 92, 84, 88), halfSpread: zero, slippage: zero });
    expect(r.filled).toBe(true);
    expect(r.price!.toString()).toBe('91');
  });

  it('updates trailing stops with the open first and the high only for the next session', () => {
    // Sell trailing stop $5 from anchor 100 (level 95). Open 102 raises the level to 97; low 96.5 hits it.
    const r = matchOrder({
      order: { action: 'sell', type: 'trailing_stop', trail: { kind: 'amount', value: D(5) }, trailLevel: D(95), trailAnchor: D(100) },
      bar: bar(102, 110, 96.5, 108),
      halfSpread: zero,
      slippage: zero,
    });
    expect(r.filled).toBe(true);
    expect(r.price!.toString()).toBe('97');
    // Not touched: the session high 110 lifts the level to 105 for the next session.
    const r2 = matchOrder({
      order: { action: 'sell', type: 'trailing_stop', trail: { kind: 'amount', value: D(5) }, trailLevel: D(95), trailAnchor: D(100) },
      bar: bar(102, 110, 98, 108),
      halfSpread: zero,
      slippage: zero,
    });
    expect(r2.filled).toBe(false);
    expect(r2.trailLevel!.toString()).toBe('105');
  });
});

describe('cost model', () => {
  it('chooses the half-spread tier from average dollar volume', () => {
    expect(halfSpread(D(100), 100e6, '2018-01-08', 'standard', 'stock').toString()).toBe('0.0003');
    expect(halfSpread(D(100), 100e6, '2018-01-08', 'strict', 'stock').toString()).toBe('0.0006');
    expect(halfSpread(D(100), 100e6, '2018-01-08', 'simplified', 'stock').toString()).toBe('0');
    // Pre-decimalisation tick of 1/16: half tick 0.03125 on a $10 stock = 31.25 bp > 3 bp tier.
    expect(halfSpread(D(10), 100e6, '1999-06-01', 'standard', 'stock').toString()).toBe('0.003125');
  });

  it('adds square-root market impact to slippage', () => {
    // 2 bp + 10 bp × sqrt(100 / 1,000,000) = 2 bp + 0.1 bp
    expect(slippage(D(100), 1_000_000, 'standard', 'stock').toString()).toBe('0.00021');
  });

  it('applies commission presets', () => {
    expect(commission('flat', '2018-01-08', 'stock', D(10), D(1000)).toString()).toBe('4.95');
    expect(commission('era', '2008-01-08', 'stock', D(10), D(1000)).toString()).toBe('9.99');
    expect(commission('era', '2020-01-08', 'stock', D(10), D(1000)).toString()).toBe('0');
    expect(commission('per_share', '2018-01-08', 'stock', D(100), D(1000)).toString()).toBe('1');
    expect(commission('per_share', '2018-01-08', 'stock', D(1000), D(10000)).toString()).toBe('5');
    // Capped at 1 % of value: 1000 shares of a $0.10 stock.
    expect(commission('per_share', '2018-01-08', 'stock', D(1000), D(100)).toString()).toBe('1');
    expect(commission('zero', '2018-01-08', 'option', D(2), D(500)).toString()).toBe('1.3');
    expect(commission('flat', '2018-01-08', 'mutual_fund', D(2), D(500)).toString()).toBe('0');
  });

  it('charges the regulatory fee on sales only', () => {
    expect(regulatoryFee('sell', D(100000), 'standard', 'stock').toString()).toBe('2.29');
    expect(regulatoryFee('buy', D(100000), 'standard', 'stock').toString()).toBe('0');
  });
});

describe('what the player can know about next week', () => {
  const cal = new TradingCalendar();
  it('unscheduled closures are not revealed in advance; scheduled holidays are', () => {
    // 11–14 September 2001: the exchange closed without notice. Before it happened, the week looked normal.
    for (const d of ['2001-09-11', '2001-09-12', '2001-09-13', '2001-09-14', '2012-10-29', '1985-09-27']) {
      expect(cal.isScheduledSession(d), d).toBe(true);
      expect(cal.isRuleSession(d), d).toBe(false);
    }
    // Regular holidays are published years ahead.
    for (const d of ['2001-12-25', '2001-11-22', '2012-07-04']) expect(cal.isScheduledSession(d), d).toBe(false);
    expect(cal.isScheduledSession('2001-09-15')).toBe(false); // Saturday
  });
});
