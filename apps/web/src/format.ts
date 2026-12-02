/** Display formatting. In mystery mode dates arrive shifted to the year 2000 and are shown relative ("Year 1"). */
let mystery = false;
export function setMystery(m: boolean) {
  mystery = m;
}
export function isMystery() {
  return mystery;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function fmtDate(d: string | null | undefined, opts: { weekday?: boolean } = {}): string {
  if (!d) return '—';
  const y = +d.slice(0, 4);
  const m = +d.slice(5, 7);
  const day = +d.slice(8, 10);
  const wd = DAYS[new Date(Date.UTC(y, m - 1, day)).getUTCDay()];
  const yearLabel = mystery ? `Year ${y - 1999}` : String(y);
  return `${opts.weekday ? wd + ' ' : ''}${day} ${MONTHS[m - 1]} ${yearLabel}`;
}

/** A short date range: "10–14 Jan 2008", "26 Feb – 2 Mar 2007", "29 Dec 2008 – 2 Jan 2009". */
export function fmtRange(from: string, to: string): string {
  if (from === to) return fmtDate(from);
  if (from.slice(0, 7) === to.slice(0, 7)) return `${+from.slice(8, 10)}–${fmtDate(to)}`;
  if (from.slice(0, 4) === to.slice(0, 4)) return `${+from.slice(8, 10)} ${MONTHS[+from.slice(5, 7) - 1]} – ${fmtDate(to)}`;
  return `${fmtDate(from)} – ${fmtDate(to)}`;
}

const KIND_LABELS: Record<string, string> = { stock: 'Stock', etf: 'ETF', mutual_fund: 'Mutual fund', index: 'Index', money_market: 'Money market fund', option: 'Option', future: 'Future' };
/** Display name of an instrument kind. */
export function kindLabel(kind: string | null | undefined): string {
  return kind ? KIND_LABELS[kind] ?? kind.replace(/_/g, ' ') : '';
}

export function fmtMonth(d: string): string {
  const y = +d.slice(0, 4);
  return `${MONTHS[+d.slice(5, 7) - 1]} ${mystery ? `Y${y - 1999}` : y}`;
}

/** Reference period of an economic observation ("Nov 2006", "Q3 2006", or a date for daily series). */
export function fmtPeriod(d: string, frequency: string): string {
  if (frequency === 'monthly') return fmtMonth(d);
  if (frequency === 'quarterly') {
    const y = +d.slice(0, 4);
    return `Q${Math.floor((+d.slice(5, 7) - 1) / 3) + 1} ${mystery ? `Y${y - 1999}` : y}`;
  }
  if (frequency === 'annual') return mystery ? `Year ${+d.slice(0, 4) - 1999}` : d.slice(0, 4);
  return fmtDate(d);
}

const num = (x: unknown) => (typeof x === 'string' ? Number(x) : (x as number));

export function money(x: unknown, dp = 2): string {
  const v = num(x);
  if (x === null || x === undefined || !Number.isFinite(v)) return '—';
  return (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

/** Money with an explicit sign for gains (+$12.00) as well as losses (−$12.00). */
export function signedMoney(x: unknown, dp = 2): string {
  const v = num(x);
  if (x === null || x === undefined || !Number.isFinite(v)) return '—';
  const s = money(v, dp);
  return v > 0 && Number(Math.abs(v).toFixed(dp)) > 0 ? `+${s}` : s;
}

export function compactMoney(x: unknown): string {
  const v = num(x);
  if (x === null || x === undefined || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  const s = a >= 1e12 ? `${(a / 1e12).toFixed(2)}T` : a >= 1e9 ? `${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${(a / 1e3).toFixed(1)}K` : a.toFixed(0);
  return (v < 0 ? '−$' : '$') + s;
}

export function price(x: unknown): string {
  const v = num(x);
  if (x === null || x === undefined || !Number.isFinite(v)) return '—';
  return v.toLocaleString('en-US', { minimumFractionDigits: Math.abs(v) < 1 ? 4 : 2, maximumFractionDigits: Math.abs(v) < 1 ? 4 : 2 });
}

export function pct(x: unknown, dp = 2, signed = true): string {
  const v = num(x);
  if (x === null || x === undefined || !Number.isFinite(v)) return '—';
  let s = (v * 100).toFixed(dp);
  if (Number(s) === 0) s = (0).toFixed(dp);
  // A no-break space keeps the number and its % on the same line.
  return `${signed && Number(s) > 0 ? '+' : ''}${s.replace('-', '−')}\u00a0%`;
}

export function n(x: unknown, dp = 2): string {
  const v = num(x);
  if (x === null || x === undefined || !Number.isFinite(v)) return '—';
  const out = v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return /^-0(\.0+)?$/.test(out) ? out.slice(1) : out.replace('-', '−');
}

export function qty(x: unknown): string {
  const v = num(x);
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('en-US', { maximumFractionDigits: 6 });
}

export function cls(v: unknown): string {
  const x = num(v);
  if (!Number.isFinite(x) || x === 0) return '';
  return x > 0 ? 'pos' : 'neg';
}

export function provenanceLabel(p: string): string {
  return (
    {
      historical: 'Historical record',
      historical_record: 'Historical record',
      data_derived: 'Data-derived notice',
      educational_summary: 'Educational summary',
      synthetic: 'Synthetic',
      model: 'Model-priced',
      derived: 'Derived',
    } as Record<string, string>
  )[p] ?? p;
}

/** What a buying-power figure includes: money held for waiting purchases and money from waiting sales. */
export function bpNote(a: { reserved?: string | number; pendingSaleCredit?: string | number }, otherwise: string): string {
  const parts: string[] = [];
  if (Number(a.reserved) > 0) parts.push(`${money(a.reserved)} held for waiting orders`);
  if (Number(a.pendingSaleCredit) > 0) parts.push(`includes ${money(a.pendingSaleCredit)} from waiting sales`);
  return parts.length ? parts.join('; ') : otherwise;
}

/** A per-share cash amount (dividends, cash in lieu): at least two decimals, more only when the amount has them. */
export function perShare(x: unknown): string {
  const v = num(x);
  if (x === null || x === undefined || !Number.isFinite(v)) return '—';
  const decimals = Math.min(6, Math.max(2, (String(x).split('.')[1] ?? '').replace(/0+$/, '').length));
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
