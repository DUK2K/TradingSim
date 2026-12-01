/**
 * FRED / ALFRED economic data. With FRED_API_KEY, all vintages are fetched and
 * each value becomes available on its real-time start date (first release
 * first, revisions later). Without a key, the latest revised values are used
 * with a modelled publication lag (DATA_SOURCES.md §3.2).
 */
import { addDays, fromParts, nthWeekday, type ISODate, type SeriesInfo, type SeriesObservation } from '@tradingsim/engine';
import { cachedFetch } from './http.js';

export interface FredSeriesDef {
  id: string;
  name: string;
  category: string;
  units: string;
  frequency: SeriesInfo['frequency'];
  revisable: boolean;
  dayCount?: 360 | 365;
  description?: string;
  /** Copyrighted by its owner: local use only. */
  restricted?: boolean;
}

export const FRED_SERIES: FredSeriesDef[] = [
  { id: 'CPIAUCSL', name: 'Consumer price index (all items, SA)', category: 'Inflation', units: 'index 1982-84=100', frequency: 'monthly', revisable: true },
  { id: 'CPILFESL', name: 'Core CPI (ex food and energy, SA)', category: 'Inflation', units: 'index 1982-84=100', frequency: 'monthly', revisable: true },
  { id: 'UNRATE', name: 'Unemployment rate', category: 'Labour market', units: 'percent', frequency: 'monthly', revisable: true },
  { id: 'PAYEMS', name: 'Nonfarm payrolls', category: 'Labour market', units: 'thousands of persons', frequency: 'monthly', revisable: true },
  { id: 'A191RL1Q225SBEA', name: 'Real GDP growth (annualised)', category: 'Growth', units: 'percent', frequency: 'quarterly', revisable: true },
  { id: 'INDPRO', name: 'Industrial production index', category: 'Growth', units: 'index 2017=100', frequency: 'monthly', revisable: true },
  { id: 'RSAFS', name: 'Retail sales', category: 'Consumer', units: 'USD millions', frequency: 'monthly', revisable: true },
  { id: 'HOUST', name: 'Housing starts', category: 'Housing', units: 'thousands of units (SAAR)', frequency: 'monthly', revisable: true },
  { id: 'ICSA', name: 'Initial jobless claims', category: 'Labour market', units: 'claims', frequency: 'weekly', revisable: true },
  { id: 'UMCSENT', name: 'University of Michigan consumer sentiment', category: 'Sentiment', units: 'index 1966=100', frequency: 'monthly', revisable: true, restricted: true },
  { id: 'GACDFSA066MSFRBPHI', name: 'Philadelphia Fed manufacturing activity (diffusion index)', category: 'Surveys', units: 'diffusion index', frequency: 'monthly', revisable: true },
  { id: 'DFF', name: 'Effective federal funds rate', category: 'Rates', units: 'percent', frequency: 'daily', revisable: false, dayCount: 360 },
  { id: 'DFEDTAR', name: 'Federal funds target rate (to Dec 2008)', category: 'Rates', units: 'percent', frequency: 'daily', revisable: false },
  { id: 'DFEDTARU', name: 'Federal funds target range – upper limit', category: 'Rates', units: 'percent', frequency: 'daily', revisable: false },
  { id: 'DFEDTARL', name: 'Federal funds target range – lower limit', category: 'Rates', units: 'percent', frequency: 'daily', revisable: false },
  { id: 'DTB3', name: '3-month Treasury bill (secondary market, discount basis)', category: 'Rates', units: 'percent', frequency: 'daily', revisable: false, dayCount: 360 },
  { id: 'DGS1MO', name: '1-month Treasury constant maturity', category: 'Yield curve', units: 'percent', frequency: 'daily', revisable: false },
  { id: 'DGS3MO', name: '3-month Treasury constant maturity', category: 'Yield curve', units: 'percent', frequency: 'daily', revisable: false, dayCount: 365 },
  { id: 'DGS6MO', name: '6-month Treasury constant maturity', category: 'Yield curve', units: 'percent', frequency: 'daily', revisable: false },
  { id: 'DGS1', name: '1-year Treasury constant maturity', category: 'Yield curve', units: 'percent', frequency: 'daily', revisable: false },
  { id: 'DGS2', name: '2-year Treasury constant maturity', category: 'Yield curve', units: 'percent', frequency: 'daily', revisable: false },
  { id: 'DGS5', name: '5-year Treasury constant maturity', category: 'Yield curve', units: 'percent', frequency: 'daily', revisable: false },
  { id: 'DGS10', name: '10-year Treasury constant maturity', category: 'Yield curve', units: 'percent', frequency: 'daily', revisable: false },
  { id: 'DGS30', name: '30-year Treasury constant maturity', category: 'Yield curve', units: 'percent', frequency: 'daily', revisable: false },
  { id: 'DEXUSEU', name: 'US dollars per euro', category: 'Currencies', units: 'USD per EUR', frequency: 'daily', revisable: false },
  { id: 'DEXJPUS', name: 'Japanese yen per US dollar', category: 'Currencies', units: 'JPY per USD', frequency: 'daily', revisable: false },
  { id: 'DEXUSUK', name: 'US dollars per British pound', category: 'Currencies', units: 'USD per GBP', frequency: 'daily', revisable: false },
  { id: 'DEXCHUS', name: 'Chinese yuan per US dollar', category: 'Currencies', units: 'CNY per USD', frequency: 'daily', revisable: false },
  { id: 'DTWEXBGS', name: 'Broad US dollar index', category: 'Currencies', units: 'index Jan 2006=100', frequency: 'daily', revisable: false },
  { id: 'DCOILWTICO', name: 'WTI crude oil spot price', category: 'Commodities', units: 'USD per barrel', frequency: 'daily', revisable: false },
  { id: 'VIXCLS', name: 'Cboe VIX volatility index', category: 'Markets', units: 'index', frequency: 'daily', revisable: false, restricted: true },
];

/** Modelled first-release date for revisable series when vintages are unavailable. */
export function modeledRelease(id: string, period: ISODate): ISODate {
  const y = +period.slice(0, 4);
  const m = +period.slice(5, 7);
  const nextY = m === 12 ? y + 1 : y;
  const nextM = (m % 12) + 1;
  switch (id) {
    case 'UNRATE':
    case 'PAYEMS':
      return nthWeekday(nextY, nextM, 5, 1);
    case 'CPIAUCSL':
    case 'CPILFESL':
      return fromParts(nextY, nextM, 15);
    case 'RSAFS':
      return fromParts(nextY, nextM, 14);
    case 'INDPRO':
      return fromParts(nextY, nextM, 16);
    case 'HOUST':
      return fromParts(nextY, nextM, 18);
    case 'GACDFSA066MSFRBPHI':
      return fromParts(y, m, 20);
    case 'UMCSENT':
      return fromParts(y, m, 28);
    case 'A191RL1Q225SBEA': {
      const qEnd = addDays(fromParts(m >= 10 ? y + 1 : y, ((Math.floor((m - 1) / 3) + 1) % 4) * 3 + 1, 1), -1);
      return addDays(qEnd, 28);
    }
    case 'ICSA':
      return addDays(period, 5); // week ending Saturday → Thursday release
    default:
      return period;
  }
}

export function parseFredGraphCSV(text: string, id: string): Array<{ period: ISODate; value: number }> {
  const lines = text.trim().split(/\r?\n/);
  if (!lines.length || !/^(observation_date|DATE),/i.test(lines[0])) throw new Error(`Unexpected FRED CSV header for ${id}: ${lines[0]?.slice(0, 60)}`);
  return lines
    .slice(1)
    .map((l) => l.split(','))
    .filter((p) => p[1] !== '.' && p[1] !== '' && Number.isFinite(+p[1]))
    .map((p) => ({ period: p[0], value: +p[1] }));
}

interface FredApiObs {
  realtime_start: string;
  realtime_end: string;
  date: string;
  value: string;
}

/**
 * Convert ALFRED vintages into availability-dated observations.
 *
 * ALFRED only tracks vintages from the date FRED started archiving a series, so
 * older periods first appear with a real-time start long after their release
 * and with a value that may already be revised. For those, the first vintage
 * keeps its (possibly revised) value but gets a modelled release date, and is
 * flagged `estimated` so it is never presented as an original release.
 */
export function vintagesToObservations(id: string, obs: FredApiObs[]): SeriesObservation[] {
  const out: SeriesObservation[] = [];
  const firstSeen = new Map<string, string>();
  for (const o of obs) {
    if (o.value === '.' || !Number.isFinite(+o.value)) continue;
    const avail = o.realtime_start;
    const prev = firstSeen.get(o.date);
    if (!prev || avail < prev) firstSeen.set(o.date, avail);
    out.push({ seriesId: id, period: o.date, availableDate: avail, value: +o.value });
  }
  for (const o of out) {
    const first = firstSeen.get(o.period)!;
    if (o.availableDate === first) {
      const modeled = modeledRelease(id, o.period);
      if (o.availableDate > addDays(modeled, 120)) {
        o.availableDate = modeled;
        o.estimated = true;
      }
    }
  }
  return out;
}

/** FRED returns at most `limit` rows per request; long vintage histories need several pages. */
const FRED_PAGE = 100_000;

export async function fetchFredSeries(def: FredSeriesDef, cacheDir: string, apiKey?: string, log?: (m: string) => void): Promise<{ observations: SeriesObservation[]; vintageMode: SeriesInfo['vintageMode'] }> {
  if (def.revisable && apiKey) {
    const all: FredApiObs[] = [];
    for (let offset = 0; ; offset += FRED_PAGE) {
      const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${def.id}&realtime_start=1776-07-04&realtime_end=9999-12-31&file_type=json&limit=${FRED_PAGE}&offset=${offset}&api_key=${apiKey}`;
      const text = await cachedFetch(url, { cacheDir, minIntervalMs: 600, cacheKey: `fredapi|${def.id}|${offset}`, log });
      const json = JSON.parse(text) as { count?: number; observations: FredApiObs[] };
      all.push(...json.observations);
      if (json.observations.length < FRED_PAGE || (json.count !== undefined && all.length >= json.count)) {
        if (json.count !== undefined && all.length < json.count) throw new Error(`FRED ${def.id}: received ${all.length} of ${json.count} observations`);
        break;
      }
    }
    return { observations: vintagesToObservations(def.id, all), vintageMode: 'first_release' };
  }
  const text = await cachedFetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${def.id}`, { cacheDir, minIntervalMs: 600, log });
  const rows = parseFredGraphCSV(text, def.id);
  return {
    observations: rows.map((r) => ({ seriesId: def.id, period: r.period, availableDate: def.revisable ? modeledRelease(def.id, r.period) : r.period, value: r.value, ...(def.revisable ? { estimated: true } : {}) })),
    vintageMode: def.revisable ? 'revised_modeled_lag' : 'market_close',
  };
}
