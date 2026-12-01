/**
 * Point-in-time research metrics computed from filings and prices known at
 * the view's date. Everything here uses the PointInTimeView, so a metric can
 * never include a later filing, restatement or price.
 */
import { addDays, type Bar, type CorporateAction, type FundamentalFact, type ISODate, type PointInTimeView, weekStart } from '@tradingsim/engine';

export interface QuarterRow {
  periodEnd: ISODate;
  fiscalPeriod?: string;
  filed: ISODate;
  revenue?: number;
  netIncome?: number;
  eps?: number;
  derived?: boolean;
}

export interface KeyMetrics {
  price?: number;
  change1d?: number;
  /** Change over the calendar week that ended at the decision point (the last played week), split-adjusted. */
  change1w?: number;
  /** Last 40 sessions as a split-adjusted index (for sparklines). */
  spark?: number[];
  return1m?: number;
  return1y?: number;
  ytd?: number;
  high52?: number;
  low52?: number;
  avgDollarVolume20?: number;
  avgVolume20?: number;
  volatility30?: number;
  volatility1y?: number;
  beta1y?: number;
  dividendYieldTTM?: number;
  dividendsTTM?: number;
  sharesOutstanding?: number;
  marketCap?: number;
  revenueTTM?: number;
  netIncomeTTM?: number;
  epsTTM?: number;
  pe?: number;
  pb?: number;
  netMargin?: number;
  operatingCashFlowTTM?: number;
  capexTTM?: number;
  freeCashFlowTTM?: number;
  equity?: number;
  totalAssets?: number;
  totalLiabilities?: number;
  longTermDebt?: number;
  cash?: number;
  debtToEquity?: number;
  quarters: QuarterRow[];
  lastFiling?: { form: string; filed: ISODate; periodEnd: ISODate };
  notes: string[];
}

const DAY = 86_400_000;
const span = (f: FundamentalFact) => (f.periodStart ? (Date.parse(f.periodEnd) - Date.parse(f.periodStart)) / DAY : 0);

function splitFactorBetween(actions: CorporateAction[], after: ISODate, upTo: ISODate) {
  let f = 1;
  for (const a of actions) if (a.type === 'split' && a.exDate > after && a.exDate <= upTo) f *= a.ratioTo / a.ratioFrom;
  return f;
}

/** Daily returns adjusted for splits (economic, not mechanical, moves). */
export function adjustedReturns(bars: Bar[], actions: CorporateAction[]): Array<{ date: ISODate; r: number }> {
  const splits = new Map<string, number>();
  for (const a of actions) if (a.type === 'split') splits.set(a.exDate, a.ratioTo / a.ratioFrom);
  const out: Array<{ date: ISODate; r: number }> = [];
  for (let i = 1; i < bars.length; i++) {
    const f = splits.get(bars[i].date) ?? 1;
    out.push({ date: bars[i].date, r: (bars[i].close * f) / bars[i - 1].close - 1 });
  }
  return out;
}

function sd(xs: number[]) {
  if (xs.length < 2) return undefined;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

/** Latest-known value per (concept, periodStart, periodEnd): later filings (restatements) win. */
function latestFacts(facts: FundamentalFact[]): FundamentalFact[] {
  const m = new Map<string, FundamentalFact>();
  for (const f of facts) {
    const k = `${f.concept}|${f.periodStart ?? ''}|${f.periodEnd}`;
    const cur = m.get(k);
    if (!cur || f.filedDate > cur.filedDate) m.set(k, f);
  }
  return [...m.values()];
}

function quarterly(facts: FundamentalFact[], concept: string): Array<{ end: ISODate; value: number; filed: ISODate; derived: boolean; fp?: string }> {
  const fs = facts.filter((f) => f.concept === concept);
  const q = fs.filter((f) => span(f) >= 80 && span(f) <= 100).map((f) => ({ end: f.periodEnd, value: f.value, filed: f.filedDate, derived: false, fp: f.fiscalPeriod }));
  const have = new Set(q.map((x) => x.end));
  // Derive the fourth quarter: annual value minus the nine-month year-to-date value.
  for (const a of fs.filter((f) => span(f) >= 350 && span(f) <= 380)) {
    if (have.has(a.periodEnd)) continue;
    const nine = fs.find((f) => f.periodStart === a.periodStart && span(f) >= 260 && span(f) <= 285);
    if (nine) {
      q.push({ end: a.periodEnd, value: a.value - nine.value, filed: a.filedDate > nine.filedDate ? a.filedDate : nine.filedDate, derived: true, fp: 'Q4' });
      have.add(a.periodEnd);
    }
  }
  return q.sort((x, y) => (x.end < y.end ? -1 : 1));
}

function ttm(rows: Array<{ end: ISODate; value: number }>): number | undefined {
  if (rows.length < 4) return undefined;
  const last4 = rows.slice(-4);
  const spanDays = (Date.parse(last4[3].end) - Date.parse(last4[0].end)) / DAY;
  if (spanDays < 250 || spanDays > 300) return undefined;
  return last4.reduce((a, r) => a + r.value, 0);
}

export function computeMetrics(view: PointInTimeView, instrumentId: string, benchmarkId?: string): KeyMetrics {
  const notes: string[] = [];
  const asOf = view.asOf;
  const bars = view.bars(instrumentId, addDays(asOf, -400));
  const actions = view.actions(instrumentId, addDays(asOf, -800));
  const m: KeyMetrics = { quarters: [], notes };
  if (!bars.length) {
    notes.push('No price data yet.');
    return m;
  }
  const last = bars[bars.length - 1];
  m.price = last.close;
  const rets = adjustedReturns(bars, actions);
  if (rets.length) m.change1d = rets[rets.length - 1].r;
  const compound = (rs: Array<{ r: number }>) => rs.reduce((a, x) => a * (1 + x.r), 1) - 1;
  const lastWeek = rets.filter((r) => r.date >= weekStart(asOf));
  m.change1w = lastWeek.length ? compound(lastWeek) : undefined;
  let level = 100;
  m.spark = [level, ...rets.slice(-40).map((x) => (level *= 1 + x.r))].map((v) => Math.round(v * 100) / 100);
  m.return1m = rets.length >= 21 ? compound(rets.slice(-21)) : undefined;
  m.return1y = rets.length >= 250 ? compound(rets.slice(-252)) : undefined;
  const ytdStart = `${asOf.slice(0, 4)}-01-01`;
  const ytdRets = rets.filter((r) => r.date >= ytdStart);
  m.ytd = ytdRets.length ? compound(ytdRets) : 0;
  const yearBars = bars.filter((b) => b.date > addDays(asOf, -365));
  // 52-week range on the current share basis.
  const adj = (b: Bar, v: number) => v / splitFactorBetween(actions, b.date, asOf);
  m.high52 = Math.max(...yearBars.map((b) => adj(b, b.high)));
  m.low52 = Math.min(...yearBars.map((b) => adj(b, b.low)));
  const last20 = bars.slice(-20);
  m.avgVolume20 = last20.reduce((a, b) => a + b.volume, 0) / last20.length;
  m.avgDollarVolume20 = last20.reduce((a, b) => a + b.volume * b.close, 0) / last20.length;
  const v30 = sd(rets.slice(-30).map((r) => r.r));
  const v1y = sd(rets.slice(-252).map((r) => r.r));
  m.volatility30 = rets.length >= 30 && v30 !== undefined ? v30 * Math.sqrt(252) : undefined;
  m.volatility1y = rets.length >= 200 && v1y !== undefined ? v1y * Math.sqrt(252) : undefined;
  if (benchmarkId && benchmarkId !== instrumentId) {
    const bb = view.bars(benchmarkId, addDays(asOf, -400));
    const br = new Map(adjustedReturns(bb, view.actions(benchmarkId, addDays(asOf, -800))).map((x) => [x.date, x.r]));
    const pairs = rets.slice(-252).filter((r) => br.has(r.date)).map((r) => [r.r, br.get(r.date)!] as const);
    if (pairs.length >= 120) {
      const mx = pairs.reduce((a, p) => a + p[1], 0) / pairs.length;
      const my = pairs.reduce((a, p) => a + p[0], 0) / pairs.length;
      let cov = 0;
      let vx = 0;
      for (const [y, x] of pairs) {
        cov += (x - mx) * (y - my);
        vx += (x - mx) ** 2;
      }
      m.beta1y = vx > 0 ? cov / vx : undefined;
    } else notes.push('Beta needs at least 120 sessions of overlapping history.');
  }
  const divs = actions.filter((a) => a.type === 'cash_dividend' && a.exDate > addDays(asOf, -365));
  if (divs.length) {
    m.dividendsTTM = divs.reduce((a, d) => a + (d.type === 'cash_dividend' ? d.amount / splitFactorBetween(actions, d.exDate, asOf) : 0), 0);
    m.dividendYieldTTM = m.dividendsTTM / last.close;
  } else m.dividendYieldTTM = 0;

  // Fundamentals (only filings already filed by the view's information date).
  const facts = latestFacts(view.fundamentals(instrumentId));
  if (!facts.length) {
    notes.push('No structured financial statements available at this date (SEC XBRL data start in 2009; funds and indexes have none).');
    return m;
  }
  const rev = quarterly(facts, 'Revenue');
  const ni = quarterly(facts, 'NetIncome');
  const eps = quarterly(facts, 'EPSDiluted');
  const ocf = quarterly(facts, 'OperatingCashFlow');
  const capex = quarterly(facts, 'CapitalExpenditure');
  m.revenueTTM = ttm(rev);
  m.netIncomeTTM = ttm(ni);
  m.operatingCashFlowTTM = ttm(ocf);
  m.capexTTM = ttm(capex);
  if (m.operatingCashFlowTTM !== undefined && m.capexTTM !== undefined) m.freeCashFlowTTM = m.operatingCashFlowTTM - m.capexTTM;
  if (m.revenueTTM && m.netIncomeTTM !== undefined) m.netMargin = m.netIncomeTTM / m.revenueTTM;
  const instant = (concept: string) => facts.filter((f) => f.concept === concept && !f.periodStart).sort((a, b) => (a.periodEnd < b.periodEnd ? -1 : 1)).pop();
  const shares = instant('SharesOutstanding');
  if (shares) m.sharesOutstanding = shares.value * splitFactorBetween(actions, shares.periodEnd, asOf);
  const eq = instant('StockholdersEquity');
  m.equity = eq?.value;
  m.totalAssets = instant('TotalAssets')?.value;
  m.totalLiabilities = instant('TotalLiabilities')?.value;
  m.longTermDebt = instant('LongTermDebt')?.value;
  m.cash = instant('Cash')?.value;
  if (m.sharesOutstanding) m.marketCap = m.sharesOutstanding * last.close;
  if (m.netIncomeTTM !== undefined && m.sharesOutstanding) m.epsTTM = m.netIncomeTTM / m.sharesOutstanding;
  if (m.marketCap && m.netIncomeTTM && m.netIncomeTTM > 0) m.pe = m.marketCap / m.netIncomeTTM;
  else if (m.netIncomeTTM !== undefined && m.netIncomeTTM <= 0) notes.push('P/E is not meaningful when trailing earnings are zero or negative.');
  if (m.marketCap && m.equity && m.equity > 0) m.pb = m.marketCap / m.equity;
  if (m.longTermDebt !== undefined && m.equity && m.equity > 0) m.debtToEquity = m.longTermDebt / m.equity;
  notes.push('Forward P/E needs analyst estimates, which are not in this dataset.');
  const ends = [...new Set([...rev, ...ni, ...eps].map((r) => r.end))].sort().slice(-8);
  m.quarters = ends.map((end) => {
    const r = rev.find((x) => x.end === end);
    const n = ni.find((x) => x.end === end);
    const e = eps.find((x) => x.end === end);
    return { periodEnd: end, fiscalPeriod: (r ?? n ?? e)?.fp, filed: [r?.filed, n?.filed, e?.filed].filter(Boolean).sort().pop()!, revenue: r?.value, netIncome: n?.value, eps: e?.value, derived: !!(r?.derived || n?.derived) };
  });
  const lf = [...facts].sort((a, b) => (a.filedDate < b.filedDate ? -1 : 1)).pop();
  if (lf) m.lastFiling = { form: lf.form ?? '', filed: lf.filedDate, periodEnd: lf.periodEnd };
  if (m.quarters.some((q) => q.derived)) notes.push('Fourth-quarter figures are derived as the annual value minus the nine-month year-to-date value.');
  return m;
}
