/**
 * DATA-DERIVED NOTICES: generated from historical records without adding
 * facts (economic releases, policy-rate changes, SEC filings, reported
 * results, large market moves). Each is dated to when its data was published.
 */
import { addDays, type Bar, type CorporateAction, type Filing, type FundamentalFact, type Instrument, type NewsEvent, type SeriesInfo, type SeriesObservation } from '@tradingsim/engine';
import { ITEM_8K } from './providers/sec.js';

const fmt = (x: number, dp = 1) => x.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
const monthName = (d: string) => new Date(d + 'T00:00:00Z').toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

const RELEASE_TEXT: Record<string, (v: number, prev: number | undefined, yoy: number | undefined, period: string) => { title: string; body: string }> = {
  UNRATE: (v, p, _y, per) => ({ title: `Unemployment rate ${p === undefined ? 'at' : v > p ? 'rises to' : v < p ? 'falls to' : 'unchanged at'} ${fmt(v)} % (${monthName(per)})`, body: `The Bureau of Labor Statistics reported an unemployment rate of ${fmt(v)} % for ${monthName(per)}${p !== undefined ? `, compared with ${fmt(p)} % in the previous report` : ''}. Values shown are as first published; they may be revised later.` }),
  PAYEMS: (v, p, _y, per) => ({ title: `Nonfarm payrolls ${p !== undefined ? `${v - p >= 0 ? '+' : '−'}${fmt(Math.abs(v - p), 0)} thousand` : `${fmt(v, 0)} thousand`} (${monthName(per)})`, body: `Total nonfarm employment was reported at ${fmt(v, 0)} thousand for ${monthName(per)}${p !== undefined ? `, a change of ${fmt(v - p, 0)} thousand from the previous month as published at the time` : ''}. Consensus forecasts are not included in this dataset.` }),
  CPIAUCSL: (v, _p, y, per) => ({ title: `Consumer prices ${y !== undefined ? `${y >= 0 ? 'up' : 'down'} ${fmt(Math.abs(y))} % from a year earlier` : 'released'} (${monthName(per)})`, body: `The consumer price index for all urban consumers (seasonally adjusted) was ${fmt(v, 3)} for ${monthName(per)}${y !== undefined ? `, ${fmt(y)} % above its level a year earlier (computed from values known at release)` : ''}.` }),
  CPILFESL: (v, _p, y, per) => ({ title: `Core CPI ${y !== undefined ? `${fmt(y)} % from a year earlier` : 'released'} (${monthName(per)})`, body: `Core consumer prices excluding food and energy: index ${fmt(v, 3)} for ${monthName(per)}${y !== undefined ? ` (${fmt(y)} % year over year)` : ''}.` }),
  A191RL1Q225SBEA: (v, _p, _y, per) => ({ title: `Real GDP ${v >= 0 ? 'grew' : 'contracted'} at a ${fmt(Math.abs(v))} % annual rate (quarter beginning ${per.slice(0, 7)})`, body: `The Bureau of Economic Analysis estimated real GDP ${v >= 0 ? 'growth' : 'contraction'} of ${fmt(Math.abs(v))} % (seasonally adjusted annual rate). Early estimates are revised as more data arrive.` }),
};

function yoyFor(obs: SeriesObservation[], o: SeriesObservation): number | undefined {
  const prevPeriod = `${+o.period.slice(0, 4) - 1}${o.period.slice(4)}`;
  const known = obs.filter((x) => x.period === prevPeriod && x.availableDate <= o.availableDate).sort((a, b) => (a.availableDate < b.availableDate ? 1 : -1))[0];
  return known ? (o.value / known.value - 1) * 100 : undefined;
}

export function economicReleaseNotices(series: SeriesInfo[], obs: Map<string, SeriesObservation[]>, from: string, to: string): NewsEvent[] {
  const out: NewsEvent[] = [];
  for (const s of series) {
    const text = RELEASE_TEXT[s.id];
    if (!text) continue;
    const all = obs.get(s.id) ?? [];
    const firsts = new Map<string, SeriesObservation>();
    for (const o of all) {
      const cur = firsts.get(o.period);
      if (!cur || o.availableDate < cur.availableDate) firsts.set(o.period, o);
    }
    const sorted = [...firsts.values()].sort((a, b) => (a.period < b.period ? -1 : 1));
    for (let i = 0; i < sorted.length; i++) {
      const o = sorted[i];
      if (o.availableDate < from || o.availableDate > to) continue;
      const prev = i > 0 ? all.filter((x) => x.period === sorted[i - 1].period && x.availableDate <= o.availableDate).sort((a, b) => (a.availableDate < b.availableDate ? 1 : -1))[0]?.value : undefined;
      const t = text(o.value, prev, yoyFor(all, o), o.period);
      out.push({
        id: `rel-${s.id}-${o.period}`,
        availableDate: o.availableDate,
        eventDate: o.availableDate,
        category: 'economy',
        title: t.title,
        body:
          t.body +
          (s.vintageMode === 'revised_modeled_lag'
            ? ' Note: this dataset uses revised values with an estimated release date because original vintages were not downloaded.'
            : o.estimated
              ? ' Note: the original release of this figure is not on record; the value may be a later revision and the release date is estimated.'
              : ''),
        provenance: 'data_derived',
        sourceName: `FRED series ${s.id} (${s.source})`,
        sourceUrl: `https://fred.stlouisfed.org/series/${s.id}`,
        importance: 2,
        instruments: [],
        tags: ['economic-release', s.category.toLowerCase()],
        perspectives: ['Was this number better or worse than what markets seemed to expect beforehand? (Consensus forecasts are not in this dataset.)'],
      });
    }
  }
  return out;
}

export function policyRateNotices(obs: Map<string, SeriesObservation[]>, from: string, to: string): NewsEvent[] {
  const out: NewsEvent[] = [];
  const emit = (id: string, label: (a: number, b: number, a2?: number, b2?: number) => string) => {
    const s = (obs.get(id) ?? []).sort((a, b) => (a.period < b.period ? -1 : 1));
    for (let i = 1; i < s.length; i++) {
      if (s[i].value === s[i - 1].value || s[i].period < from || s[i].period > to) continue;
      out.push({
        id: `fed-${id}-${s[i].period}`,
        availableDate: s[i].period,
        eventDate: s[i].period,
        category: 'central-bank',
        title: label(s[i - 1].value, s[i].value),
        body: `The Federal Reserve's federal funds target changed from ${fmt(s[i - 1].value, 2)} % to ${fmt(s[i].value, 2)} % effective ${s[i].period}, according to the published target series.`,
        provenance: 'data_derived',
        sourceName: `FRED series ${id} (Board of Governors of the Federal Reserve System)`,
        sourceUrl: `https://fred.stlouisfed.org/series/${id}`,
        importance: 3,
        instruments: [],
        tags: ['monetary-policy', 'interest-rates'],
        perspectives: ['How might this change in short-term rates affect bond prices of different maturities?'],
      });
    }
  };
  emit('DFEDTAR', (a, b) => `Fed ${b > a ? 'raises' : 'cuts'} federal funds target to ${fmt(b, 2)} %`);
  emit('DFEDTARU', (a, b) => `Fed ${b > a ? 'raises' : 'lowers'} the top of its target range to ${fmt(b, 2)} %`);
  return out;
}

export function filingNotices(filings: Filing[], instruments: Map<string, Instrument>, cikOf: Map<string, number>): NewsEvent[] {
  return filings.map((f, i) => {
    const inst = instruments.get(f.instrumentId);
    const items = (f.items ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter((x) => x && x !== '9.01')
      .map((x) => `${ITEM_8K[x] ?? `Item ${x}`} (Item ${x})`);
    const kind = f.form.startsWith('10-K') ? 'annual report' : f.form.startsWith('10-Q') ? 'quarterly report' : f.form.startsWith('8-K') ? 'current report' : 'filing';
    const cik = cikOf.get(f.instrumentId);
    const bankrupt = (f.items ?? '').includes('1.03');
    return {
      id: `fil-${f.accession}-${i}`,
      availableDate: f.filedDate,
      eventDate: f.filedDate,
      category: 'filing',
      title: `${inst?.name ?? f.instrumentId} files Form ${f.form} (${kind})${items.length ? ': ' + items.slice(0, 2).join('; ') : ''}`,
      body: `${inst?.name} filed Form ${f.form} with the SEC on ${f.filedDate}${f.reportDate ? ` (report date ${f.reportDate})` : ''}.${items.length ? ' Items: ' + items.join('; ') + '.' : ''} The filing itself contains the details; this notice only records that it was filed.`,
      provenance: 'data_derived' as const,
      sourceName: 'SEC EDGAR filing index',
      sourceUrl: cik ? `https://www.sec.gov/Archives/edgar/data/${cik}/${f.accession.replace(/-/g, '')}/${f.accession}-index.htm` : undefined,
      importance: (bankrupt ? 3 : f.form.startsWith('8-K') ? 1 : 2) as 1 | 2 | 3,
      instruments: [f.instrumentId],
      tags: ['filing', f.form.toLowerCase()],
    };
  });
}

/** Results notices from XBRL facts filed in 10-Q/10-K reports. */
export function resultsNotices(facts: FundamentalFact[], instruments: Map<string, Instrument>): NewsEvent[] {
  const out: NewsEvent[] = [];
  const byFiling = new Map<string, FundamentalFact[]>();
  for (const f of facts) {
    if (!f.accession) continue;
    const arr = byFiling.get(f.accession) ?? [];
    arr.push(f);
    byFiling.set(f.accession, arr);
  }
  const days = (f: FundamentalFact) => (f.periodStart ? (Date.parse(f.periodEnd) - Date.parse(f.periodStart)) / 86_400_000 : 0);
  for (const [acc, fs] of byFiling) {
    const id = fs[0].instrumentId;
    const filed = fs[0].filedDate;
    const latestEnd = fs.reduce((m, f) => (f.periodEnd > m ? f.periodEnd : m), '');
    const pick = (concept: string, annual: boolean) => fs.find((f) => f.concept === concept && f.periodEnd === latestEnd && (annual ? days(f) > 330 : days(f) > 80 && days(f) < 100));
    const annual = fs[0].form?.startsWith('10-K') ?? false;
    const rev = pick('Revenue', annual) ?? pick('Revenue', !annual);
    const eps = pick('EPSDiluted', annual) ?? pick('EPSDiluted', !annual);
    const ni = pick('NetIncome', annual) ?? pick('NetIncome', !annual);
    if (!rev && !eps && !ni) continue;
    // Comparison with the same period a year earlier, as reported in this filing.
    const prior = (c?: FundamentalFact) =>
      c ? fs.find((f) => f.concept === c.concept && f.periodEnd < c.periodEnd && Math.abs(Date.parse(c.periodEnd) - Date.parse(f.periodEnd) - 365 * 86_400_000) < 20 * 86_400_000 && Math.abs(days(f) - days(c)) < 15) : undefined;
    const name = instruments.get(id)?.name ?? id;
    const parts: string[] = [];
    const money = (v: number) => (Math.abs(v) >= 1e9 ? `$${fmt(v / 1e9, 2)} billion` : `$${fmt(v / 1e6, 1)} million`);
    if (rev) {
      const p = prior(rev);
      parts.push(`revenue of ${money(rev.value)}${p ? ` (${rev.value >= p.value ? '+' : ''}${fmt((rev.value / p.value - 1) * 100)} % from ${money(p.value)} a year earlier)` : ''}`);
    }
    if (ni) parts.push(`net income of ${money(ni.value)}`);
    if (eps) {
      const p = prior(eps);
      parts.push(`diluted EPS of $${fmt(eps.value, 2)}${p ? ` (vs $${fmt(p.value, 2)})` : ''}`);
    }
    out.push({
      id: `res-${acc}`,
      availableDate: filed,
      eventDate: filed,
      category: 'earnings',
      title: `${name} reports ${annual ? 'annual' : 'quarterly'} results for the period ending ${latestEnd}`,
      body: `${name} reported ${parts.join(', ')}, according to XBRL data in its ${fs[0].form} filed on ${filed}. Figures are as reported in that filing; analyst expectations are not included in this dataset.`,
      provenance: 'data_derived',
      sourceName: 'SEC EDGAR XBRL company facts',
      importance: 2,
      instruments: [id],
      tags: ['earnings'],
      perspectives: ['How does this compare with the company\'s own history and with competitors?', 'Is the share price reacting to the results or to what they imply for the future?'],
    });
  }
  return out;
}

export function marketMoveNotices(refId: string, refName: string, bars: Bar[], threshold = 0.03): NewsEvent[] {
  const out: NewsEvent[] = [];
  for (let i = 1; i < bars.length; i++) {
    const r = bars[i].close / bars[i - 1].close - 1;
    if (Math.abs(r) < threshold) continue;
    out.push({
      id: `mv-${refId}-${bars[i].date}`,
      availableDate: bars[i].date,
      eventDate: bars[i].date,
      category: 'markets',
      title: `${refName} ${r > 0 ? 'rises' : 'falls'} ${fmt(Math.abs(r) * 100)} % in one session`,
      body: `${refName} closed at ${fmt(bars[i].close, 2)}, ${r > 0 ? 'up' : 'down'} ${fmt(Math.abs(r) * 100)} % from the previous close. Large daily moves often cluster in time.`,
      provenance: 'data_derived',
      sourceName: 'Dataset prices',
      importance: Math.abs(r) >= 0.05 ? 3 : 2,
      instruments: [refId],
      tags: ['market-move', 'volatility'],
    });
  }
  return out;
}

export function corporateActionNotices(actions: CorporateAction[], instruments: Map<string, Instrument>): NewsEvent[] {
  return actions
    .filter((a) => a.type === 'split' || a.type === 'delisting')
    .map((a) => {
      const name = instruments.get(a.instrumentId)?.name ?? a.instrumentId;
      const title =
        a.type === 'split'
          ? `${name}: ${a.ratioTo}-for-${a.ratioFrom} ${a.ratioTo < a.ratioFrom ? 'reverse ' : ''}stock split takes effect`
          : `${name} shares delisted (${a.type === 'delisting' ? a.reason : ''})`;
      const body =
        a.type === 'split'
          ? 'Share counts and per-share prices adjust; the value of a holding is unchanged by the split itself.'
          : `${a.type === 'delisting' ? a.details ?? '' : ''} Positions are settled according to the recorded terms.`;
      return {
        id: `ca-${a.id}`,
        availableDate: a.type === 'split' ? a.exDate : addDays(a.exDate, -1),
        eventDate: a.exDate,
        category: 'corporate',
        title,
        body,
        provenance: 'data_derived' as const,
        sourceName: 'Dataset corporate actions',
        importance: (a.type === 'delisting' ? 3 : 1) as 1 | 3,
        instruments: [a.instrumentId],
        tags: [a.type],
      };
    });
}
