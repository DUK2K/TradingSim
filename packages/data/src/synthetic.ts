/**
 * Deterministic synthetic training market: FICTIONAL companies, funds,
 * macro data and news, labelled synthetic everywhere (DATA_SOURCES.md §3.5).
 * Nothing here describes real companies or real history.
 */
import {
  Rng,
  TradingCalendar,
  addDays,
  fromParts,
  nthWeekday,
  type Bar,
  type CalendarEvent,
  type CorporateAction,
  type FundamentalFact,
  type ISODate,
  type InMemoryDatasetInput,
  type Instrument,
  type NewsEvent,
  type SeriesInfo,
  type SeriesObservation,
} from '@tradingsim/engine';

export const SYNTHETIC_ID = 'synthetic-training';
export const SYNTHETIC_VERSION = '1.0.0';
const START = '2001-01-02';
const END = '2015-12-31';
const SRC = 'TradingSim synthetic training market generator';

interface Regime {
  from: ISODate;
  label: string;
  mu: number; // annual market drift
  sigma: number; // annual market volatility
  sectors: Record<string, number>; // extra annual drift by sector
  inflation: number; // annual CPI trend
  unemploymentTrend: number; // points per year
  gdp: number; // annualised real growth
}

const REGIMES: Regime[] = [
  { from: '2001-01-02', label: 'Expansion', mu: 0.09, sigma: 0.15, sectors: { Technology: 0.18 }, inflation: 0.022, unemploymentTrend: -0.2, gdp: 3.0 },
  { from: '2003-01-02', label: 'Technology boom', mu: 0.12, sigma: 0.17, sectors: { Technology: 0.4 }, inflation: 0.025, unemploymentTrend: -0.3, gdp: 3.6 },
  { from: '2004-01-02', label: 'Technology bust and recession', mu: -0.2, sigma: 0.26, sectors: { Technology: -0.45, 'Consumer Staples': 0.1, Utilities: 0.12 }, inflation: 0.015, unemploymentTrend: 1.8, gdp: -1.2 },
  { from: '2005-01-03', label: 'Recovery', mu: 0.14, sigma: 0.15, sectors: { Industrials: 0.05 }, inflation: 0.02, unemploymentTrend: -0.8, gdp: 3.2 },
  { from: '2007-01-02', label: 'Credit boom', mu: 0.08, sigma: 0.13, sectors: { Financials: 0.18, 'Real Estate': 0.12 }, inflation: 0.028, unemploymentTrend: -0.3, gdp: 2.8 },
  { from: '2008-03-03', label: 'Credit crisis', mu: -0.42, sigma: 0.42, sectors: { Financials: -0.55, 'Real Estate': -0.35, Industrials: -0.1, 'Consumer Discretionary': -0.15, 'Consumer Staples': 0.15, 'Health Care': 0.1 }, inflation: 0.005, unemploymentTrend: 3.8, gdp: -4.5 },
  { from: '2009-04-01', label: 'Recovery', mu: 0.2, sigma: 0.2, sectors: { Financials: 0.15, 'Consumer Discretionary': 0.08 }, inflation: 0.016, unemploymentTrend: -0.9, gdp: 2.4 },
  { from: '2012-01-03', label: 'Inflation surge and rate hikes', mu: -0.04, sigma: 0.2, sectors: { Energy: 0.25, Materials: 0.15, Utilities: -0.12, 'Real Estate': -0.15, Technology: -0.08 }, inflation: 0.065, unemploymentTrend: 0.2, gdp: 1.4 },
  { from: '2014-01-02', label: 'Normalisation', mu: 0.08, sigma: 0.14, sectors: {}, inflation: 0.025, unemploymentTrend: -0.4, gdp: 2.5 },
];

function regimeAt(d: ISODate): Regime {
  let r = REGIMES[0];
  for (const x of REGIMES) if (x.from <= d) r = x;
  return r;
}

interface CompanySpec {
  sym: string;
  name: string;
  sector: string;
  industry: string;
  beta: number;
  sectorBeta: number;
  idioVol: number;
  alpha: number;
  price: number;
  divYield: number;
  pe: number;
  revenue: number; // quarterly revenue at start, $M
  margin: number;
  growth: number; // annual revenue growth
  shares: number; // millions
  listDate?: ISODate;
  cap: 'large' | 'mid' | 'small';
  assetClass?: Instrument['assetClass'];
  description: string;
}

const COMPANIES: CompanySpec[] = [
  { sym: 'AURL', name: 'Aurelia Robotics', sector: 'Technology', industry: 'Industrial automation', beta: 1.3, sectorBeta: 1.0, idioVol: 0.28, alpha: 0.04, price: 42, divYield: 0, pe: 34, revenue: 820, margin: 0.14, growth: 0.16, shares: 410, cap: 'large', description: 'Fictional maker of factory robots and machine-vision systems.' },
  { sym: 'DLWV', name: 'Deltawave Networks', sector: 'Technology', industry: 'Networking equipment', beta: 1.6, sectorBeta: 1.6, idioVol: 0.45, alpha: -0.02, price: 28, divYield: 0, pe: 55, revenue: 300, margin: 0.09, growth: 0.3, shares: 520, cap: 'mid', description: 'Fictional supplier of optical networking gear; heavily exposed to telecom spending.' },
  { sym: 'QLST', name: 'Quillstone Semiconductors', sector: 'Technology', industry: 'Semiconductors', beta: 1.5, sectorBeta: 1.2, idioVol: 0.34, alpha: 0.0, price: 31, divYield: 0.012, pe: 22, revenue: 1500, margin: 0.17, growth: 0.09, shares: 900, cap: 'large', description: 'Fictional chip designer with cyclical demand.' },
  { sym: 'JNVS', name: 'Juniper Vale Software', sector: 'Technology', industry: 'Enterprise software', beta: 1.2, sectorBeta: 0.9, idioVol: 0.32, alpha: 0.06, price: 18, divYield: 0, pe: 40, revenue: 120, margin: 0.12, growth: 0.35, shares: 210, listDate: '2006-03-15', cap: 'mid', description: 'Fictional subscription software company that lists on the exchange during the simulation.' },
  { sym: 'GRAR', name: 'Granite Arch Bank', sector: 'Financials', industry: 'Banks', beta: 1.2, sectorBeta: 1.4, idioVol: 0.22, alpha: 0.0, price: 36, divYield: 0.035, pe: 12, revenue: 2400, margin: 0.22, growth: 0.06, shares: 1100, cap: 'large', description: 'Fictional national bank with large mortgage and credit-card books.' },
  { sym: 'MRTB', name: 'Meridian Trust Bancorp', sector: 'Financials', industry: 'Regional banks', beta: 1.0, sectorBeta: 1.1, idioVol: 0.2, alpha: 0.0, price: 24, divYield: 0.04, pe: 11, revenue: 600, margin: 0.24, growth: 0.04, shares: 380, cap: 'mid', description: 'Fictional regional bank focused on commercial lending.' },
  { sym: 'HBLN', name: 'Harborline Insurance', sector: 'Financials', industry: 'Insurance', beta: 0.8, sectorBeta: 0.7, idioVol: 0.18, alpha: 0.01, price: 55, divYield: 0.022, pe: 14, revenue: 1900, margin: 0.09, growth: 0.05, shares: 300, cap: 'large', description: 'Fictional property and casualty insurer.' },
  { sym: 'CBRG', name: 'Cobalt Ridge Energy', sector: 'Energy', industry: 'Integrated oil and gas', beta: 0.9, sectorBeta: 1.0, idioVol: 0.22, alpha: 0.0, price: 48, divYield: 0.03, pe: 13, revenue: 9000, margin: 0.08, growth: 0.03, shares: 1500, cap: 'large', description: 'Fictional integrated oil producer and refiner.' },
  { sym: 'TMOG', name: 'Tamarack Oil & Gas', sector: 'Energy', industry: 'Exploration and production', beta: 1.1, sectorBeta: 1.5, idioVol: 0.36, alpha: -0.01, price: 21, divYield: 0, pe: 16, revenue: 700, margin: 0.12, growth: 0.05, shares: 260, cap: 'small', description: 'Fictional exploration company; earnings swing with energy prices.' },
  { sym: 'FNHP', name: 'Fernhollow Pharmaceuticals', sector: 'Health Care', industry: 'Pharmaceuticals', beta: 0.7, sectorBeta: 0.8, idioVol: 0.2, alpha: 0.02, price: 62, divYield: 0.028, pe: 19, revenue: 3800, margin: 0.21, growth: 0.06, shares: 800, cap: 'large', description: 'Fictional drug maker with a portfolio of patented medicines.' },
  { sym: 'LMCM', name: 'Lumen Crest Medical', sector: 'Health Care', industry: 'Medical devices', beta: 0.9, sectorBeta: 0.9, idioVol: 0.24, alpha: 0.03, price: 38, divYield: 0.008, pe: 26, revenue: 900, margin: 0.15, growth: 0.1, shares: 330, cap: 'mid', description: 'Fictional maker of imaging and surgical devices.' },
  { sym: 'NMBT', name: 'Nimbus Biotherapeutics', sector: 'Health Care', industry: 'Biotechnology', beta: 1.2, sectorBeta: 0.6, idioVol: 0.6, alpha: 0.0, price: 9, divYield: 0, pe: 0, revenue: 15, margin: -1.5, growth: 0.25, shares: 120, cap: 'small', description: 'Fictional clinical-stage biotech; results depend on trial outcomes.' },
  { sym: 'BRMB', name: 'Bramblecrest Foods', sector: 'Consumer Staples', industry: 'Packaged foods', beta: 0.55, sectorBeta: 0.8, idioVol: 0.15, alpha: 0.01, price: 44, divYield: 0.032, pe: 18, revenue: 2600, margin: 0.1, growth: 0.04, shares: 620, cap: 'large', description: 'Fictional maker of breakfast cereals and snacks.' },
  { sym: 'OKMH', name: 'Oakmere Household', sector: 'Consumer Staples', industry: 'Household products', beta: 0.6, sectorBeta: 0.8, idioVol: 0.16, alpha: 0.01, price: 51, divYield: 0.027, pe: 20, revenue: 3100, margin: 0.12, growth: 0.04, shares: 540, cap: 'large', description: 'Fictional cleaning and personal-care products company.' },
  { sym: 'EMBL', name: 'Emberline Retail', sector: 'Consumer Discretionary', industry: 'Department stores', beta: 1.1, sectorBeta: 1.1, idioVol: 0.3, alpha: -0.03, price: 33, divYield: 0.02, pe: 15, revenue: 2900, margin: 0.04, growth: 0.02, shares: 280, cap: 'mid', description: 'Fictional chain of mall-based department stores.' },
  { sym: 'VNTM', name: 'Vantor Motors', sector: 'Consumer Discretionary', industry: 'Automobiles', beta: 1.3, sectorBeta: 1.2, idioVol: 0.3, alpha: -0.01, price: 27, divYield: 0.025, pe: 9, revenue: 11000, margin: 0.03, growth: 0.02, shares: 1300, cap: 'large', description: 'Fictional carmaker with large pension obligations.' },
  { sym: 'SFLA', name: 'Saffron Lane Apparel', sector: 'Consumer Discretionary', industry: 'Apparel', beta: 1.0, sectorBeta: 1.0, idioVol: 0.27, alpha: 0.02, price: 22, divYield: 0.01, pe: 17, revenue: 450, margin: 0.08, growth: 0.07, shares: 160, cap: 'small', description: 'Fictional clothing brand sold through its own stores.' },
  { sym: 'KSTL', name: 'Kestrel Airlines', sector: 'Industrials', industry: 'Airlines', beta: 1.3, sectorBeta: 1.0, idioVol: 0.38, alpha: -0.03, price: 17, divYield: 0, pe: 11, revenue: 2100, margin: 0.03, growth: 0.03, shares: 240, cap: 'small', description: 'Fictional regional airline with high debt and fuel costs.' },
  { sym: 'IRLM', name: 'Ironleaf Machinery', sector: 'Industrials', industry: 'Construction machinery', beta: 1.15, sectorBeta: 1.1, idioVol: 0.24, alpha: 0.01, price: 46, divYield: 0.021, pe: 16, revenue: 4200, margin: 0.09, growth: 0.05, shares: 700, cap: 'large', description: 'Fictional maker of excavators and mining equipment.' },
  { sym: 'PLFR', name: 'Pelican Freight', sector: 'Industrials', industry: 'Logistics', beta: 1.0, sectorBeta: 1.0, idioVol: 0.22, alpha: 0.01, price: 35, divYield: 0.018, pe: 17, revenue: 2000, margin: 0.06, growth: 0.05, shares: 310, cap: 'mid', description: 'Fictional trucking and parcel delivery company.' },
  { sym: 'ASGC', name: 'Ashgrove Chemicals', sector: 'Materials', industry: 'Chemicals', beta: 1.05, sectorBeta: 1.0, idioVol: 0.22, alpha: 0.0, price: 39, divYield: 0.029, pe: 14, revenue: 2700, margin: 0.08, growth: 0.04, shares: 480, cap: 'mid', description: 'Fictional producer of industrial chemicals and plastics.' },
  { sym: 'CPLM', name: 'Copperline Mining', sector: 'Materials', industry: 'Metals and mining', beta: 1.3, sectorBeta: 1.4, idioVol: 0.35, alpha: 0.0, price: 19, divYield: 0.015, pe: 12, revenue: 1100, margin: 0.11, growth: 0.04, shares: 650, cap: 'mid', description: 'Fictional copper and zinc miner.' },
  { sym: 'HLCU', name: 'Halcyon Utilities', sector: 'Utilities', industry: 'Electric utilities', beta: 0.45, sectorBeta: 0.9, idioVol: 0.13, alpha: 0.0, price: 29, divYield: 0.048, pe: 15, revenue: 1800, margin: 0.11, growth: 0.02, shares: 720, cap: 'large', description: 'Fictional regulated electricity and gas utility.' },
  { sym: 'WBRT', name: 'Westbridge Property Trust', sector: 'Real Estate', industry: 'REIT – office and retail', beta: 0.9, sectorBeta: 1.0, idioVol: 0.2, alpha: 0.0, price: 26, divYield: 0.058, pe: 17, revenue: 380, margin: 0.3, growth: 0.03, shares: 410, cap: 'mid', assetClass: 'real_estate', description: 'Fictional real estate investment trust owning office and shopping-centre properties.' },
  { sym: 'STLM', name: 'Starling Media', sector: 'Communication Services', industry: 'Broadcasting and streaming', beta: 1.0, sectorBeta: 1.0, idioVol: 0.25, alpha: 0.01, price: 30, divYield: 0.012, pe: 21, revenue: 1400, margin: 0.12, growth: 0.06, shares: 560, cap: 'large', description: 'Fictional television network operator moving into streaming.' },
];

const SECTORS = [...new Set(COMPANIES.map((c) => c.sector))];

/** Scripted corporate events. */
const KESTREL_BANKRUPTCY_FILED = '2008-11-10';
const KESTREL_DELISTED = '2008-11-24';
const SAFFRON_OFFER_ANNOUNCED = '2010-06-14';
const SAFFRON_CLOSED = '2010-09-20';
const DELTAWAVE_REVERSE_SPLIT = '2005-05-16';
const NIMBUS_TRIAL_FAIL = '2011-02-07';
const MERIDIAN_DIVIDEND_CUT = '2008-10-15';

function r2(x: number) {
  return Math.round(x * 100) / 100;
}

export function generateSynthetic(seed = 20010102): InMemoryDatasetInput {
  const rng = new Rng(seed);
  const cal = new TradingCalendar();
  const dates = cal.sessionsBetween(START, END);
  const n = dates.length;
  const instruments: Instrument[] = [];
  const bars: Record<string, Bar[]> = {};
  const actions: CorporateAction[] = [];
  const events: NewsEvent[] = [];
  const calendarEvents: CalendarEvent[] = [];
  const fundamentals: FundamentalFact[] = [];
  const observations: SeriesObservation[] = [];
  let evId = 0;
  const news = (e: Omit<NewsEvent, 'id' | 'provenance' | 'sourceName'> & { sourceName?: string }) =>
    events.push({ ...e, id: `syn-${++evId}`, provenance: 'synthetic', sourceName: e.sourceName ?? 'Synthetic newswire' });

  // ---------------------------------------------------------------------------
  // Market factor with volatility clustering (GARCH-style)
  // ---------------------------------------------------------------------------
  const mkt: number[] = new Array(n).fill(0);
  const vol: number[] = new Array(n).fill(0);
  let h = 0.15 ** 2 / 252;
  let prevEps = 0;
  for (let t = 0; t < n; t++) {
    const reg = regimeAt(dates[t]);
    const target = reg.sigma ** 2 / 252;
    h = 0.02 * target + 0.08 * prevEps ** 2 + 0.9 * h;
    const eps = Math.sqrt(h) * rng.normal();
    prevEps = eps;
    vol[t] = Math.sqrt(h * 252);
    mkt[t] = reg.mu / 252 - 0.5 * h + eps;
  }
  const sectorRet: Record<string, number[]> = {};
  for (const s of SECTORS) {
    sectorRet[s] = dates.map((d, t) => {
      const reg = regimeAt(d);
      const crisis = vol[t] > 0.3 ? 1.6 : 1;
      return (reg.sectors[s] ?? 0) / 252 + (0.1 * crisis / Math.sqrt(252)) * rng.normal();
    });
  }

  // ---------------------------------------------------------------------------
  // Macro: inflation, unemployment, policy rate, yields
  // ---------------------------------------------------------------------------
  const monthStarts: ISODate[] = [];
  for (let y = 2000; y <= 2015; y++) for (let m = 1; m <= 12; m++) monthStarts.push(fromParts(y, m, 1));
  let cpi = 172.0;
  let unrate = 4.2;
  const cpiByMonth = new Map<ISODate, number>();
  const unByMonth = new Map<ISODate, number>();
  for (const ms of monthStarts) {
    const reg = regimeAt(ms < START ? START : ms);
    cpi *= 1 + reg.inflation / 12 + 0.0012 * rng.normal();
    unrate = Math.max(3.2, Math.min(11.5, unrate + reg.unemploymentTrend / 12 + 0.08 * rng.normal()));
    cpiByMonth.set(ms, Math.round(cpi * 1000) / 1000);
    unByMonth.set(ms, Math.round(unrate * 10) / 10);
  }
  const yoy = (ms: ISODate) => {
    const prev = fromParts(+ms.slice(0, 4) - 1, +ms.slice(5, 7), 1);
    const a = cpiByMonth.get(ms);
    const b = cpiByMonth.get(prev);
    return a && b ? (a / b - 1) * 100 : 2;
  };
  // Release dates: CPI on the 15th (next session), unemployment on the first Friday of the next month.
  const releaseCPI = (ms: ISODate) => cal.sessionOnOrAfter(fromParts(+ms.slice(0, 4) + (+ms.slice(5, 7) === 12 ? 1 : 0), (+ms.slice(5, 7) % 12) + 1, 15));
  const releaseJobs = (ms: ISODate) => cal.sessionOnOrAfter(nthWeekday(+ms.slice(0, 4) + (+ms.slice(5, 7) === 12 ? 1 : 0), (+ms.slice(5, 7) % 12) + 1, 5, 1));
  for (const ms of monthStarts) {
    if (ms < '2000-06-01' || ms > '2015-11-01') continue;
    const rc = releaseCPI(ms);
    const rj = releaseJobs(ms);
    const c = cpiByMonth.get(ms)!;
    const u = unByMonth.get(ms)!;
    // First release differs slightly from the "true" value; the revision a month later converges.
    const cFirst = Math.round((c * (1 + 0.0008 * rng.normal())) * 1000) / 1000;
    const uFirst = Math.round((u + 0.1 * Math.round(rng.normal())) * 10) / 10;
    observations.push({ seriesId: 'SYN_CPI', period: ms, availableDate: rc, value: cFirst });
    observations.push({ seriesId: 'SYN_CPI', period: ms, availableDate: cal.sessionOnOrAfter(addDays(rc, 30)), value: c });
    observations.push({ seriesId: 'SYN_UNRATE', period: ms, availableDate: rj, value: uFirst });
    if (uFirst !== u) observations.push({ seriesId: 'SYN_UNRATE', period: ms, availableDate: cal.sessionOnOrAfter(addDays(rj, 28)), value: u });
    if (rc >= START && rc <= END) {
      const prevMs = monthStarts[monthStarts.indexOf(ms) - 1];
      const prevYoY = yoy(prevMs);
      const nowYoY = (cFirst / (cpiByMonth.get(fromParts(+ms.slice(0, 4) - 1, +ms.slice(5, 7), 1)) ?? cFirst) - 1) * 100;
      const consensus = Math.round((prevYoY + (rng.next() - 0.5) * 0.3) * 10) / 10;
      calendarEvents.push({ id: `cal-cpi-${ms}`, scheduledDate: rc, knownSince: fromParts(+rc.slice(0, 4), 1, 1), type: 'economic_release', title: 'Consumer price index release (synthetic)', seriesId: 'SYN_CPI' });
      news({
        availableDate: rc,
        eventDate: rc,
        category: 'economy',
        title: `Consumer prices up ${nowYoY.toFixed(1)} % from a year earlier`,
        body: `The synthetic statistics office reported the consumer price index for ${ms.slice(0, 7)}. Year-over-year inflation was ${nowYoY.toFixed(1)} % (previous month ${prevYoY.toFixed(1)} %; synthetic consensus forecast ${consensus.toFixed(1)} %). The figure may be revised next month.`,
        importance: Math.abs(nowYoY - consensus) > 0.3 ? 3 : 2,
        instruments: [],
        tags: ['inflation', 'cpi', 'economic-release'],
        perspectives: ['How might inflation that differs from expectations affect interest-rate expectations?', 'Which sectors tend to be more sensitive to inflation and rates, and why?'],
      });
    }
    if (rj >= START && rj <= END) {
      const prevU = unByMonth.get(monthStarts[monthStarts.indexOf(ms) - 1]) ?? u;
      calendarEvents.push({ id: `cal-jobs-${ms}`, scheduledDate: rj, knownSince: fromParts(+rj.slice(0, 4), 1, 1), type: 'economic_release', title: 'Employment report (synthetic)', seriesId: 'SYN_UNRATE' });
      news({
        availableDate: rj,
        eventDate: rj,
        category: 'economy',
        title: `Unemployment rate ${uFirst > prevU ? 'rises' : uFirst < prevU ? 'falls' : 'holds'} at ${uFirst.toFixed(1)} %`,
        body: `The synthetic employment report for ${ms.slice(0, 7)} showed an unemployment rate of ${uFirst.toFixed(1)} % (previous ${prevU.toFixed(1)} %). Employment data are revised as more survey responses arrive.`,
        importance: Math.abs(uFirst - prevU) >= 0.3 ? 3 : 2,
        instruments: [],
        tags: ['employment', 'economic-release'],
        perspectives: ['Is the labour market a leading or lagging indicator of the business cycle?', 'How could a weaker labour market affect consumer-facing companies differently from utilities?'],
      });
    }
  }
  // Quarterly GDP growth (advance estimate ~28 days after quarter end, revised twice).
  for (let y = 2000; y <= 2015; y++) {
    for (let q = 1; q <= 4; q++) {
      const qs = fromParts(y, (q - 1) * 3 + 1, 1);
      const qEnd = addDays(fromParts(y + (q === 4 ? 1 : 0), (q % 4) * 3 + 1, 1), -1);
      const reg = regimeAt(qs < START ? START : qs);
      const truth = Math.round((reg.gdp + 1.0 * rng.normal()) * 10) / 10;
      const adv = cal.sessionOnOrAfter(addDays(qEnd, 28));
      const first = Math.round((truth + 0.5 * rng.normal()) * 10) / 10;
      const second = Math.round(((first + truth) / 2) * 10) / 10;
      observations.push({ seriesId: 'SYN_GDP', period: qs, availableDate: adv, value: first });
      observations.push({ seriesId: 'SYN_GDP', period: qs, availableDate: cal.sessionOnOrAfter(addDays(adv, 30)), value: second });
      observations.push({ seriesId: 'SYN_GDP', period: qs, availableDate: cal.sessionOnOrAfter(addDays(adv, 60)), value: truth });
      if (adv >= START && adv <= END) {
        calendarEvents.push({ id: `cal-gdp-${qs}`, scheduledDate: adv, knownSince: fromParts(+adv.slice(0, 4), 1, 1), type: 'economic_release', title: 'GDP advance estimate (synthetic)', seriesId: 'SYN_GDP' });
        news({
          availableDate: adv,
          eventDate: adv,
          category: 'economy',
          title: `Economy ${first >= 0 ? 'grew' : 'contracted'} at a ${Math.abs(first).toFixed(1)} % annual rate in Q${q}`,
          body: `The advance estimate of real GDP for Q${q} ${y} showed ${first >= 0 ? 'growth' : 'a contraction'} of ${Math.abs(first).toFixed(1)} % at an annualised rate. Advance estimates are based on incomplete data and are revised in the following two months.`,
          importance: first < 0 ? 3 : 2,
          instruments: [],
          tags: ['gdp', 'economic-release'],
          perspectives: ['Why might markets react more to the change in expectations than to the level of growth?'],
        });
      }
    }
  }

  // Policy meetings: 8 scheduled per year (second-to-last Wednesday of Jan, Mar, Apr, Jun, Jul, Sep, Oct, Dec).
  const meetingMonths = [1, 3, 4, 6, 7, 9, 10, 12];
  const meetings: ISODate[] = [];
  for (let y = 2001; y <= 2015; y++) for (const m of meetingMonths) meetings.push(cal.sessionOnOrAfter(nthWeekday(y, m, 3, 3)));
  const emergency = '2008-10-08';
  let policy = 6.0;
  const policyChanges = new Map<ISODate, number>();
  const cpiReleases = monthStarts.map((ms) => ({ at: releaseCPI(ms), v: yoy(ms) })).sort((a, b) => (a.at < b.at ? -1 : 1));
  const jobReleases = monthStarts.map((ms) => ({ at: releaseJobs(ms), v: unByMonth.get(ms)! })).sort((a, b) => (a.at < b.at ? -1 : 1));
  const latestBefore = (arr: Array<{ at: ISODate; v: number }>, d: ISODate, dflt: number) => {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (arr[mid].at <= d) lo = mid + 1;
      else hi = mid;
    }
    return lo > 0 ? arr[lo - 1].v : dflt;
  };
  const knownCPI = (d: ISODate) => latestBefore(cpiReleases, d, 2);
  const knownUn = (d: ISODate) => latestBefore(jobReleases, d, 5);
  for (const m of [...meetings, emergency].sort()) {
    if (m > END) continue;
    const pi = knownCPI(m);
    const u = knownUn(m);
    let target = 2.0 + pi + 0.5 * (pi - 2) - 0.8 * (u - 5);
    if (m >= '2008-09-01' && m <= '2010-12-31') target = Math.min(target, 0.25);
    target = Math.max(0.25, Math.min(8, target));
    let step = Math.max(-0.75, Math.min(0.5, target - policy));
    step = Math.round(step / 0.25) * 0.25;
    if (m === emergency) step = -0.5;
    const before = policy;
    policy = Math.max(0.25, policy + step);
    if (m >= START) {
      policyChanges.set(m, policy);
      const isEmergency = m === emergency;
      if (!isEmergency) calendarEvents.push({ id: `cal-policy-${m}`, scheduledDate: m, knownSince: fromParts(+m.slice(0, 4), 1, 1) < START ? START : fromParts(+m.slice(0, 4), 1, 1), type: 'central_bank', title: 'Central bank policy decision (synthetic)', seriesId: 'SYN_POLICY' });
      const verb = policy > before ? `raises its policy rate to ${policy.toFixed(2)} %` : policy < before ? `cuts its policy rate to ${policy.toFixed(2)} %` : `holds its policy rate at ${policy.toFixed(2)} %`;
      news({
        availableDate: m,
        eventDate: m,
        category: 'central-bank',
        title: `${isEmergency ? 'In an unscheduled meeting, the central bank ' : 'Central bank '}${verb}`,
        body: `The synthetic central bank ${verb.replace('its', 'the')}${isEmergency ? ' at an emergency meeting called outside its regular schedule' : ''}. Its statement cited inflation of about ${pi.toFixed(1)} % and an unemployment rate of ${u.toFixed(1)} %. ${policy > before ? 'Committee members noted upside risks to inflation; some argued the economy could slow as a result.' : policy < before ? 'The statement pointed to downside risks to growth; some participants questioned whether lower rates would be enough.' : 'Members were divided on the next move.'}`,
        importance: policy !== before ? 3 : 2,
        instruments: [],
        tags: ['monetary-policy', 'interest-rates'],
        perspectives: ['How do policy-rate changes affect bond prices of different maturities?', 'Why might a rate cut be read as either good or bad news for stocks?'],
      });
    }
  }
  // Daily rate series.
  let cur = 6.0;
  let term = 1.2;
  const y3m: number[] = [];
  const y2: number[] = [];
  const y10: number[] = [];
  for (let t = 0; t < n; t++) {
    const d = dates[t];
    if (policyChanges.has(d)) cur = policyChanges.get(d)!;
    term += 0.02 * (1.4 - term) + 0.04 * rng.normal();
    const pi = knownCPI(d);
    const bill = Math.max(0.01, cur - 0.08 + 0.03 * rng.normal());
    const two = Math.max(0.1, cur + 0.25 + 0.3 * (pi - 2.5) * 0.3 + 0.05 * rng.normal());
    const ten = Math.max(0.6, 0.5 * cur + 1.9 + 0.35 * pi + term * 0.5 + 0.05 * rng.normal());
    y3m.push(Math.round(bill * 100) / 100);
    y2.push(Math.round(two * 100) / 100);
    y10.push(Math.round(ten * 100) / 100);
    observations.push({ seriesId: 'SYN_POLICY', period: d, availableDate: d, value: cur });
    observations.push({ seriesId: 'SYN_TBILL3M', period: d, availableDate: d, value: y3m[t] });
    observations.push({ seriesId: 'SYN_Y2', period: d, availableDate: d, value: y2[t] });
    observations.push({ seriesId: 'SYN_Y10', period: d, availableDate: d, value: y10[t] });
    observations.push({ seriesId: 'SYN_VOL', period: d, availableDate: d, value: Math.round((vol[t] * 100 * 1.15 + 1.5 * rng.normal()) * 100) / 100 });
  }
  // Oil (energy-linked) and sentiment.
  let oil = 28;
  for (let t = 0; t < n; t++) {
    oil *= Math.exp(sectorRet['Energy'][t] * 1.8 + 0.5 * mkt[t] + (0.018 * rng.normal()) - 0.00015);
    observations.push({ seriesId: 'SYN_OIL', period: dates[t], availableDate: dates[t], value: r2(Math.max(8, oil)) });
  }
  let sent = 95;
  for (const ms of monthStarts) {
    if (ms < '2000-12-01') continue;
    const reg = regimeAt(ms < START ? START : ms);
    sent += 0.25 * (100 + reg.mu * 120 - reg.unemploymentTrend * 8 - sent) + 3 * rng.normal();
    const rel = cal.sessionOnOrAfter(addDays(fromParts(+ms.slice(0, 4), +ms.slice(5, 7), 1), 27));
    if (rel > END) continue;
    observations.push({ seriesId: 'SYN_SENT', period: ms, availableDate: rel, value: Math.round(sent * 10) / 10 });
  }

  // ---------------------------------------------------------------------------
  // Index and funds
  // ---------------------------------------------------------------------------
  const indexLevel: number[] = [];
  let lvl = 1000;
  for (let t = 0; t < n; t++) {
    lvl *= Math.exp(mkt[t]);
    indexLevel.push(lvl);
  }
  const ohlc = (prevClose: number, close: number, dailyVol: number, gapShare = 0.35): Omit<Bar, 'date' | 'volume'> => {
    const move = Math.log(close / prevClose);
    const open = prevClose * Math.exp(move * gapShare + dailyVol * 0.25 * rng.normal());
    const hi = Math.max(open, close) * Math.exp(Math.abs(rng.normal()) * dailyVol * 0.45);
    const lo = Math.min(open, close) * Math.exp(-Math.abs(rng.normal()) * dailyVol * 0.45);
    return { open: r2(open), high: r2(Math.max(hi, open, close)), low: r2(Math.min(lo, open, close)), close: r2(close) };
  };
  const pushSeriesBars = (id: string, closes: number[], baseVolume: number, startIdx = 0) => {
    const out: Bar[] = [];
    for (let t = startIdx; t < n; t++) {
      const prev = t > startIdx ? closes[t - 1] : closes[t];
      const dv = vol[t] / Math.sqrt(252);
      const b = ohlc(prev, closes[t], dv);
      const volume = Math.round(baseVolume * Math.exp(0.3 * rng.normal()) * (1 + 6 * Math.abs(Math.log(closes[t] / prev))));
      out.push({ date: dates[t], ...b, volume });
    }
    bars[id] = out;
  };
  bars['SYN:IDX'] = indexLevel.map((c, t) => {
    const prev = t ? indexLevel[t - 1] : c;
    return { date: dates[t], ...ohlc(prev, c, vol[t] / Math.sqrt(252), 0.3), volume: 0 };
  });
  instruments.push({ id: 'SYN:IDX', symbol: 'SYNX', name: 'Synthetic Market Index', kind: 'index', assetClass: 'equity', currency: 'USD', firstDate: START, provenance: 'synthetic', source: SRC, tradable: false, shortable: false, optionable: false, description: 'Fictional broad-market price index of the training market (not tradable; see the index ETF).', attrs: { benchmarkRole: 'index' } });

  // Market ETF: tracks index/10 with 0.09 % expense and quarterly dividends (~1.8 %).
  const etfFrom = (id: string, symbol: string, name: string, desc: string, rets: number[], opts: { start: number; expense: number; divYield: number; assetClass: Instrument['assetClass']; sector?: string; kind?: Instrument['kind']; region?: string; volume: number; optionable?: boolean; indexProduct?: boolean; totalReturnInput?: boolean }) => {
    const closes: number[] = [];
    let p = opts.start;
    const divDates = new Set<ISODate>();
    for (let y = 2001; y <= 2015; y++) for (const m of [3, 6, 9, 12]) divDates.add(cal.sessionOnOrAfter(nthWeekday(y, m, 5, 3)));
    for (let t = 0; t < n; t++) {
      // Inputs are price returns of the underlying basket unless flagged as total returns (bonds).
      p *= Math.exp(rets[t] + (opts.totalReturnInput ? 0 : opts.divYield / 252) - opts.expense / 252);
      if (opts.divYield > 0 && divDates.has(dates[t]) && t > 0) {
        const amt = r2((p * opts.divYield) / 4);
        if (amt > 0) {
          actions.push({ id: `${id}-div-${dates[t]}`, instrumentId: id, type: 'cash_dividend', exDate: dates[t], payDate: cal.sessionOnOrAfter(addDays(dates[t], 5)), amount: amt, announceDate: cal.addSessions(dates[t], -5), source: SRC });
          p -= amt;
        }
      }
      closes.push(p);
    }
    pushSeriesBars(id, closes, opts.volume);
    instruments.push({ id, symbol, name, kind: opts.kind ?? 'etf', assetClass: opts.assetClass, sector: opts.sector, region: opts.region ?? 'United States', country: 'Synthetic', currency: 'USD', firstDate: START, expenseRatio: opts.expense, provenance: 'synthetic', source: SRC, tradable: true, shortable: (opts.kind ?? 'etf') === 'etf', optionable: !!opts.optionable, description: desc, attrs: { indexProduct: !!opts.indexProduct } });
  };
  etfFrom('SYN:MKT', 'SMKT', 'Synthetic Total Market ETF', 'Fictional ETF tracking the synthetic market index.', mkt, { start: 100, expense: 0.0009, divYield: 0.018, assetClass: 'equity', volume: 9e6, optionable: true, indexProduct: true });
  etfFrom('SYN:XTEC', 'SXTC', 'Synthetic Technology Sector ETF', 'Fictional ETF holding the training market\'s technology companies.', mkt.map((m, t) => 1.2 * m + sectorRet['Technology'][t]), { start: 50, expense: 0.0015, divYield: 0.006, assetClass: 'equity', sector: 'Technology', volume: 3e6 });
  etfFrom('SYN:XFIN', 'SXFN', 'Synthetic Financials Sector ETF', 'Fictional ETF holding banks and insurers.', mkt.map((m, t) => 1.15 * m + sectorRet['Financials'][t]), { start: 40, expense: 0.0015, divYield: 0.025, assetClass: 'equity', sector: 'Financials', volume: 3e6 });
  etfFrom('SYN:XNRG', 'SXNG', 'Synthetic Energy Sector ETF', 'Fictional ETF holding energy producers.', mkt.map((m, t) => 0.9 * m + sectorRet['Energy'][t]), { start: 45, expense: 0.0015, divYield: 0.028, assetClass: 'equity', sector: 'Energy', volume: 2e6 });
  etfFrom('SYN:INTL', 'SINT', 'Synthetic International Developed ETF', 'Fictional ETF of companies in other developed markets (synthetic).', mkt.map((m) => 0.85 * m + (0.13 / Math.sqrt(252)) * rng.normal()), { start: 60, expense: 0.0035, divYield: 0.026, assetClass: 'equity', region: 'International developed', volume: 2.5e6 });
  etfFrom('SYN:EMKT', 'SEMK', 'Synthetic Emerging Markets ETF', 'Fictional emerging-markets equity ETF (synthetic).', mkt.map((m) => 1.2 * m + 0.02 / 252 + (0.1 / Math.sqrt(252)) * rng.normal()), { start: 30, expense: 0.0068, divYield: 0.02, assetClass: 'equity', region: 'Emerging markets', volume: 4e6 });
  // Bond returns: carry minus duration × change in yield (+ a little credit beta and noise).
  const bondRets = (duration: number, credit: number) =>
    dates.map((_, t) => {
      if (t === 0) return 0;
      const dy = (y10[t] - y10[t - 1]) / 100;
      return y10[t - 1] / 100 / 252 - duration * dy + credit * mkt[t] * 0.15 + 0.0015 * rng.normal();
    });
  const bond6 = bondRets(6, 0.2);
  const bond17 = bondRets(17, 0);
  etfFrom('SYN:BOND', 'SBND', 'Synthetic Aggregate Bond ETF', 'Fictional investment-grade bond ETF (duration ≈ 6 years). Interest income is distributed quarterly.', bond6, { start: 100, expense: 0.0005, divYield: 0.03, assetClass: 'fixed_income', volume: 2e6, totalReturnInput: true });
  etfFrom('SYN:TBND', 'STLT', 'Synthetic Long Treasury ETF', 'Fictional long-dated government bond ETF (duration ≈ 17 years).', bond17, { start: 90, expense: 0.0015, divYield: 0.035, assetClass: 'fixed_income', volume: 1.5e6, totalReturnInput: true });
  etfFrom('SYN:GOLD', 'SGLD', 'Synthetic Gold Trust', 'Fictional gold-backed fund. Gold has no income and its price can rise or fall in both crises and inflation.', dates.map((d, t) => {
    const reg = regimeAt(d);
    return (reg.inflation - 0.02) * 2 / 252 - 0.1 * mkt[t] + (0.15 / Math.sqrt(252)) * rng.normal();
  }), { start: 42, expense: 0.004, divYield: 0, assetClass: 'commodity', volume: 3e6 });
  etfFrom('SYN:IDXF', 'SIDXF', 'Synthetic 500 Index Fund (mutual fund)', 'Fictional index mutual fund priced once a day at NAV.', mkt, { start: 85, expense: 0.0015, divYield: 0.017, assetClass: 'equity', kind: 'mutual_fund', volume: 0 });
  etfFrom('SYN:BAL', 'SBALX', 'Synthetic Balanced Fund (mutual fund)', 'Fictional actively managed 60/40 stock/bond mutual fund.', mkt.map((m, t) => 0.6 * (m + 0.018 / 252) + 0.4 * bond6[t] - 0.022 / 252), { start: 20, expense: 0.006, divYield: 0.022, assetClass: 'multi_asset', kind: 'mutual_fund', volume: 0 });
  // Money market: $1 NAV, yield from the bill rate.
  bars['SYN:MMF'] = dates.map((d) => ({ date: d, open: 1, high: 1, low: 1, close: 1, volume: 0 }));
  instruments.push({ id: 'SYN:MMF', symbol: 'SMMXX', name: 'Synthetic Money Market Fund', kind: 'money_market', assetClass: 'cash', currency: 'USD', firstDate: START, expenseRatio: 0.0015, provenance: 'synthetic', source: SRC, tradable: true, shortable: false, optionable: false, description: 'Fictional money market fund with a stable $1.00 NAV; income accrues daily at the bill rate minus a 0.15 % expense ratio.' });

  // ---------------------------------------------------------------------------
  // Companies
  // ---------------------------------------------------------------------------
  for (const c of COMPANIES) {
    const id = `SYN:${c.sym}`;
    const startIdx = c.listDate ? dates.findIndex((d) => d >= c.listDate!) : 0;
    const out: Bar[] = [];
    let px = c.price;
    let shares = c.shares;
    let splitFactor = 1; // cumulative shares per original share
    let pendingSplit: { ex: ISODate; ratioFrom: number; ratioTo: number } | undefined;
    let revenueQ = c.revenue;
    let marginQ = c.margin;
    const epsHistory: number[] = [];
    let dividendQ = r2((c.price * c.divYield) / 4);
    let delisted = false;
    let lastQuarterReported = '';
    let saffronOffer = 0;
    // Fundamentals: quarterly with filing 35 days after quarter end (10-Q) / 60 days for Q4 (10-K).
    const quarterEnds: ISODate[] = [];
    for (let y = 2000; y <= 2015; y++) for (const m of [3, 6, 9, 12]) quarterEnds.push(addDays(fromParts(y + (m === 12 ? 1 : 0), (m % 12) + 1, 1), -1));
    const filingDate = (qe: ISODate) => cal.sessionOnOrAfter(addDays(qe, qe.slice(5, 7) === '12' ? 55 : 35));
    const filingMap = new Map<ISODate, ISODate>();
    for (const qe of quarterEnds) filingMap.set(filingDate(qe), qe);
    const divDates = new Set<ISODate>();
    for (let y = 2001; y <= 2015; y++) for (const m of [2, 5, 8, 11]) divDates.add(cal.sessionOnOrAfter(nthWeekday(y, m, 3, 2)));

    for (let t = startIdx; t < n && !delisted; t++) {
      const d = dates[t];
      const dv = vol[t] / Math.sqrt(252);
      const crisisScale = vol[t] > 0.3 ? 1.5 : 1;
      // Total-return market model; the dividend is then paid out of the price on ex-dates.
      let r = (c.alpha + c.divYield) / 252 + c.beta * (mkt[t] + 0.018 / 252) + c.sectorBeta * sectorRet[c.sector][t] + (c.idioVol / Math.sqrt(252)) * crisisScale * rng.normal();
      // Valuation anchor: P/E mean-reverts slowly toward the company's normal multiple.
      const ttm = epsHistory.slice(-4).reduce((a, b) => a + b, 0);
      if (ttm > 0 && c.pe > 0) r += (0.25 / 252) * Math.log((c.pe * ttm) / (px / splitFactor > 0 ? px : 1)) * 0.5;
      // Scripted stories.
      if (c.sym === 'KSTL' && d >= '2008-06-02' && d < KESTREL_BANKRUPTCY_FILED) r -= 0.006;
      if (c.sym === 'KSTL' && d === KESTREL_BANKRUPTCY_FILED) r = Math.log(0.18);
      if (c.sym === 'KSTL' && d > KESTREL_BANKRUPTCY_FILED) r = -0.03 + 0.06 * rng.normal();
      if (c.sym === 'DLWV' && d >= '2004-01-02' && d < '2005-01-03') r -= 0.004;
      if (c.sym === 'GRAR' && d >= '2008-05-01' && d < '2009-03-10') r -= 0.002;
      if (c.sym === 'GRAR' && d === '2008-09-15') r = Math.log(0.72);
      if (c.sym === 'NMBT' && d === NIMBUS_TRIAL_FAIL) r = Math.log(0.32);
      if (c.sym === 'SFLA' && d === SAFFRON_OFFER_ANNOUNCED) {
        saffronOffer = Math.round(px * 1.35);
        r = Math.log((saffronOffer * 0.975) / px);
      }
      if (c.sym === 'SFLA' && d > SAFFRON_OFFER_ANNOUNCED) r = Math.log((saffronOffer * (0.98 + 0.003 * rng.normal())) / px) * 0.5;
      // Earnings-day jump.
      const qe = filingMap.get(d);
      let surprise = 0;
      if (qe && t > startIdx + 30) {
        surprise = 0.04 * rng.normal();
        r += surprise * 1.2;
      }
      // Splits apply at the open of the ex-date.
      let prevClose = t > startIdx ? out[out.length - 1].close : px;
      if (pendingSplit && pendingSplit.ex === d) {
        const ratio = pendingSplit.ratioTo / pendingSplit.ratioFrom;
        px /= ratio;
        prevClose /= ratio;
        splitFactor *= ratio;
        shares *= ratio;
        dividendQ = r2(dividendQ / ratio);
        pendingSplit = undefined;
      }
      // Dividends: the price drops by the amount on the ex-date.
      let divToday = 0;
      if (c.divYield > 0 && divDates.has(d) && t > startIdx) {
        if (c.sym === 'MRTB' && d >= MERIDIAN_DIVIDEND_CUT) dividendQ = Math.min(dividendQ, 0.05);
        if (c.sym === 'KSTL') dividendQ = 0;
        if (dividendQ > 0) divToday = dividendQ;
      }
      const newPx = Math.max(0.05, px * Math.exp(r) - divToday);
      const b = ohlc(Math.max(0.05, prevClose - divToday), newPx, dv * (c.idioVol / 0.25), Math.abs(surprise) > 0 ? 0.9 : 0.35);
      const volume = Math.round(c.shares * 1e6 * 0.004 * Math.exp(0.35 * rng.normal()) * (1 + 8 * Math.abs(r)) * (c.cap === 'small' ? 0.6 : 1) / splitFactor ** -1);
      out.push({ date: d, ...b, volume: Math.max(1000, volume) });
      if (divToday > 0) {
        actions.push({ id: `${id}-div-${d}`, instrumentId: id, type: 'cash_dividend', exDate: d, payDate: cal.sessionOnOrAfter(addDays(d, 21)), amount: divToday, announceDate: cal.addSessions(d, -10), source: SRC });
      }
      px = newPx;

      // Forward split when the price gets high (announced 20 sessions ahead).
      if (!pendingSplit && px > 160 && t + 25 < n) {
        const ex = dates[t + 20];
        pendingSplit = { ex, ratioFrom: 1, ratioTo: 2 };
        actions.push({ id: `${id}-split-${ex}`, instrumentId: id, type: 'split', exDate: ex, ratioFrom: 1, ratioTo: 2, announceDate: dates[t + 1], source: SRC });
        news({ availableDate: dates[t + 1], eventDate: dates[t + 1], category: 'corporate', title: `${c.name} announces 2-for-1 stock split`, body: `${c.name} (${c.sym}) said it will split its shares 2-for-1, effective ${ex}. A split changes the number of shares and the price per share but not the value of the company.`, importance: 1, instruments: [id], tags: ['stock-split'], perspectives: ['Does a stock split change a shareholder\'s wealth? What might management be signalling?'] });
      }
      if (c.sym === 'DLWV' && d === cal.addSessions(cal.sessionOnOrAfter(DELTAWAVE_REVERSE_SPLIT), -15)) {
        const ex = cal.sessionOnOrAfter(DELTAWAVE_REVERSE_SPLIT);
        pendingSplit = { ex, ratioFrom: 5, ratioTo: 1 };
        actions.push({ id: `${id}-rsplit`, instrumentId: id, type: 'split', exDate: ex, ratioFrom: 5, ratioTo: 1, announceDate: d, source: SRC });
        news({ availableDate: d, eventDate: d, category: 'corporate', title: 'Deltawave Networks announces 1-for-5 reverse stock split', body: `Deltawave Networks (DLWV) will combine every five shares into one, effective ${ex}, to keep its share price above the exchange's minimum listing requirement. A reverse split does not change the company's value.`, importance: 2, instruments: [id], tags: ['reverse-split'], perspectives: ['Why do companies with very low share prices sometimes do reverse splits?'] });
      }
      if (c.sym === 'GRAR' && d === '2008-09-15') shares *= 1.6;

      // Quarterly results.
      if (qe && qe !== lastQuarterReported && t > startIdx + 5) {
        lastQuarterReported = qe;
        const reg = regimeAt(d);
        revenueQ *= 1 + c.growth / 4 + reg.gdp / 400 + 0.02 * rng.normal();
        if (c.sym === 'DLWV' && d >= '2004-01-02' && d < '2005-06-01') revenueQ *= 0.88;
        if (c.sym === 'KSTL' && d >= '2008-03-01') marginQ = -0.06;
        if (c.sym === 'GRAR' && d >= '2008-06-01' && d < '2009-06-01') marginQ = -0.15;
        if (c.sym === 'GRAR' && d >= '2009-06-01') marginQ = Math.min(c.margin, marginQ + 0.06);
        marginQ = marginQ * 0.8 + 0.2 * (c.margin * (1 + surprise * 3));
        const ni = revenueQ * marginQ;
        const eps = ni / shares;
        const prevYear = epsHistory.length >= 4 ? epsHistory[epsHistory.length - 4] : undefined;
        epsHistory.push(eps);
        const qs = addDays(qe, -90);
        const isFY = qe.slice(5, 7) === '12';
        const form = isFY ? '10-K' : '10-Q';
        const fy = +qe.slice(0, 4);
        const fp = isFY ? 'FY' : `Q${Math.ceil(+qe.slice(5, 7) / 3)}`;
        const acc = `SYN-${c.sym}-${qe}`;
        const push = (concept: string, value: number, unit = 'USD', start?: ISODate) => fundamentals.push({ instrumentId: id, concept, periodStart: start, periodEnd: qe, fiscalYear: fy, fiscalPeriod: fp, form, value, unit, filedDate: d, accession: acc });
        push('Revenue', Math.round(revenueQ * 1e6), 'USD', qs);
        push('NetIncome', Math.round(ni * 1e6), 'USD', qs);
        push('EPSDiluted', Math.round(eps * 100) / 100, 'USD/share', qs);
        push('OperatingCashFlow', Math.round(ni * 1.25 * 1e6 + revenueQ * 0.03 * 1e6), 'USD', qs);
        push('CapitalExpenditure', Math.round(revenueQ * 0.06 * 1e6), 'USD', qs);
        push('StockholdersEquity', Math.round(revenueQ * 4 * (c.sector === 'Financials' ? 0.9 : 0.55) * 1e6 * (1 + (marginQ < 0 ? -0.2 : 0))));
        push('TotalAssets', Math.round(revenueQ * 4 * (c.sector === 'Financials' ? 9 : 1.4) * 1e6));
        push('TotalLiabilities', Math.round(revenueQ * 4 * (c.sector === 'Financials' ? 8.1 : 0.85) * 1e6));
        push('LongTermDebt', Math.round(revenueQ * 4 * (c.sym === 'KSTL' ? 1.1 : c.sector === 'Utilities' ? 0.9 : 0.35) * 1e6));
        push('Cash', Math.round(revenueQ * 0.4 * 1e6));
        push('SharesOutstanding', Math.round(shares * 1e6), 'shares');
        if (d >= START) {
          const growth = prevYear !== undefined && prevYear !== 0 ? ((eps - prevYear) / Math.abs(prevYear)) * 100 : undefined;
          news({
            availableDate: d,
            eventDate: d,
            category: 'earnings',
            title: `${c.name} reports ${fp === 'FY' ? 'fourth-quarter' : fp} results: EPS $${eps.toFixed(2)}`,
            body: `${c.name} (${c.sym}) reported quarterly revenue of $${(revenueQ / 1000).toFixed(2)} billion and diluted earnings per share of $${eps.toFixed(2)}${growth !== undefined ? ` (${growth >= 0 ? '+' : ''}${growth.toFixed(0)} % from a year earlier)` : ''}. ${surprise > 0.03 ? 'Results were above the synthetic analyst consensus.' : surprise < -0.03 ? 'Results fell short of the synthetic analyst consensus.' : 'Results were broadly in line with the synthetic consensus.'} Management ${rng.next() > 0.5 ? 'kept its outlook unchanged' : 'said conditions remain uncertain'}.`,
            importance: Math.abs(surprise) > 0.05 ? 2 : 1,
            instruments: [id],
            tags: ['earnings', c.sector.toLowerCase()],
            perspectives: ['How does this compare with the company\'s history and its sector?', 'Is the share price reaction about the result itself or about expectations for the future?'],
          });
        }
      }

      // Scripted corporate news and delistings.
      if (c.sym === 'KSTL') {
        if (d === '2008-08-11') news({ availableDate: d, eventDate: d, category: 'corporate', title: 'Kestrel Airlines warns of liquidity strain as fuel costs and debt payments rise', body: 'Kestrel Airlines (KSTL) said in its quarterly filing that high fuel costs and upcoming debt maturities raise substantial doubt about its ability to continue as a going concern if new financing is not secured. The company said it is in talks with lenders.', importance: 3, instruments: [id], tags: ['going-concern', 'credit-risk'], perspectives: ['What does a going-concern warning mean for shareholders versus bondholders?', 'How does high leverage change the risk of an equity investment?'] });
        if (d === KESTREL_BANKRUPTCY_FILED) news({ availableDate: d, eventDate: d, category: 'corporate', title: 'Kestrel Airlines files for bankruptcy protection', body: 'Kestrel Airlines (KSTL) filed for bankruptcy protection before the market opened. The company said flights will continue while it reorganises. Equity holders are typically last in line in a bankruptcy and often receive nothing; the exchange said it will delist the shares.', importance: 3, instruments: [id], tags: ['bankruptcy'], perspectives: ['Why can a bankrupt company\'s shares still trade above zero for a while?'] });
        if (d === dates[dates.indexOf(KESTREL_DELISTED) - 1]) {
          delisted = true;
          actions.push({ id: `${id}-delist`, instrumentId: id, type: 'delisting', exDate: KESTREL_DELISTED, reason: 'bankruptcy', terms: { worthless: true }, details: 'Equity cancelled in reorganisation (synthetic).', source: SRC });
        }
      }
      if (c.sym === 'SFLA') {
        if (d === SAFFRON_OFFER_ANNOUNCED) news({ availableDate: d, eventDate: d, category: 'corporate', title: `Saffron Lane Apparel agrees to be acquired for $${saffronOffer} a share in cash`, body: `A fictional private-equity firm agreed to buy Saffron Lane Apparel (SFLA) for $${saffronOffer} per share in cash, a premium to the previous close. The deal requires shareholder and regulatory approval and is expected to close in about three months. Shares usually trade slightly below the offer price until closing, reflecting time value and the risk that the deal fails.`, importance: 3, instruments: [id], tags: ['merger', 'acquisition'], perspectives: ['What is merger arbitrage, and what risk does the remaining price gap represent?'] });
        if (d === dates[dates.indexOf(SAFFRON_CLOSED) - 1]) {
          delisted = true;
          actions.push({ id: `${id}-delist`, instrumentId: id, type: 'delisting', exDate: SAFFRON_CLOSED, announceDate: SAFFRON_OFFER_ANNOUNCED, reason: 'acquired', terms: { cashPerShare: saffronOffer }, details: 'Cash acquisition (synthetic).', source: SRC });
          news({ availableDate: d, eventDate: d, category: 'corporate', title: 'Saffron Lane Apparel acquisition completed; shares to be delisted', body: `Shareholders of record will receive $${saffronOffer} in cash per share. This is the final trading day.`, importance: 2, instruments: [id], tags: ['merger'] });
        }
      }
      if (c.sym === 'NMBT' && d === NIMBUS_TRIAL_FAIL) news({ availableDate: d, eventDate: d, category: 'corporate', title: 'Nimbus Biotherapeutics\' lead drug fails late-stage trial', body: 'Nimbus Biotherapeutics (NMBT) said its lead candidate did not meet the primary goal of a late-stage clinical trial. The company has limited revenue and will review its pipeline. Small biotech companies often depend on a single product, which concentrates risk.', importance: 3, instruments: [id], tags: ['biotech', 'clinical-trial'], perspectives: ['How should binary events like trial results affect position size?'] });
      if (c.sym === 'MRTB' && d === MERIDIAN_DIVIDEND_CUT) news({ availableDate: d, eventDate: d, category: 'corporate', title: 'Meridian Trust Bancorp cuts its quarterly dividend to $0.05', body: 'Meridian Trust Bancorp (MRTB) cut its dividend to preserve capital as loan losses rise. Dividend cuts often signal management\'s view of future earnings, but they also strengthen the balance sheet.', importance: 2, instruments: [id], tags: ['dividend', 'banks'] });
      if (c.sym === 'GRAR' && d === '2008-09-15') news({ availableDate: d, eventDate: d, category: 'corporate', title: 'Granite Arch Bank raises emergency capital at a steep discount', body: 'Granite Arch Bank (GRAR) sold new shares at a large discount to recent prices to rebuild capital after mortgage losses. Existing shareholders are diluted. Some analysts said the capital removes the risk of failure; others warned more losses may follow.', importance: 3, instruments: [id], tags: ['banks', 'dilution', 'credit-crisis'], perspectives: ['How does issuing new shares at a discount affect existing shareholders?'] });
      if (c.sym === 'JNVS' && t === startIdx) news({ availableDate: d, eventDate: d, category: 'corporate', title: 'Juniper Vale Software begins trading after its initial public offering', body: 'Juniper Vale Software (JNVS) listed its shares today. Newly listed companies have short trading histories, which makes historical volatility and valuation comparisons less reliable.', importance: 2, instruments: [id], tags: ['ipo'] });
      // Routine low-relevance items: noise that is part of every real news flow.
      if (rng.next() < 0.004) {
        const items = [
          `${c.name} names a new chief financial officer`,
          `${c.name} opens a new regional office`,
          `${c.name} presents at an industry conference`,
          `Synthetic Securities analyst raises ${c.sym} price target; another firm keeps a "sell" rating`,
          `${c.name} renews a credit facility on similar terms`,
        ];
        news({ availableDate: d, eventDate: d, category: 'corporate', title: rng.pick(items), body: 'Routine company news with no financial figures disclosed. Many headlines have little effect on value; part of analysis is deciding what matters.', importance: 1, instruments: [id], tags: ['routine'] });
      }
    }
    bars[id] = out;
    instruments.push({
      id,
      symbol: c.sym,
      name: c.name,
      kind: 'stock',
      assetClass: c.assetClass ?? 'equity',
      sector: c.sector,
      industry: c.industry,
      country: 'Synthetic',
      region: 'United States',
      currency: 'USD',
      exchange: 'Synthetic Exchange',
      firstDate: out[0].date,
      provenance: 'synthetic',
      source: SRC,
      tradable: true,
      shortable: true,
      optionable: c.cap !== 'small',
      description: c.description,
      attrs: { capBucket: c.cap },
    });
  }

  // Synthetic sector commentary with conflicting views (labelled synthetic).
  const commentary: Array<[ISODate, string, string, string[]]> = [
    ['2003-06-02', 'Technology valuations debated as sector extends its rally', 'Technology shares have outperformed the market by a wide margin. Some strategists argue that new products justify higher valuations; others say price-to-earnings ratios already assume years of rapid growth.', ['Technology']],
    ['2004-02-02', 'Technology orders slow; companies warn of excess inventory', 'Several technology suppliers said customers are delaying orders. It is unclear whether this is a short pause or the start of a longer downturn.', ['Technology']],
    ['2007-06-04', 'Lending standards loosen as credit growth accelerates', 'Banks are extending more credit with fewer restrictions. Supporters point to strong profits; critics warn that losses tend to appear only after conditions turn.', ['Financials']],
    ['2008-03-03', 'Funding markets tighten as losses on mortgage securities mount', 'Interbank borrowing costs rose sharply. Regulators said the system is sound; some investors are reducing exposure to banks.', ['Financials']],
    ['2009-03-16', 'Bank shares rebound sharply from multi-year lows', 'Bank stocks rallied after policymakers outlined support measures. Commentators disagreed on whether the worst had passed.', ['Financials']],
    ['2012-04-02', 'Energy prices climb as inflation broadens', 'Rising energy costs are feeding into consumer prices. Producers benefit while transport companies and consumers face higher costs.', ['Energy', 'Industrials']],
    ['2013-05-06', 'Rising yields weigh on utilities and property trusts', 'Higher bond yields make the dividends of utilities and REITs relatively less attractive and raise their borrowing costs.', ['Utilities', 'Real Estate']],
  ];
  for (const [d, title, body, sectors] of commentary) {
    news({ availableDate: d, eventDate: d, category: 'markets', title, body, importance: 2, instruments: instruments.filter((i) => i.sector && sectors.includes(i.sector)).map((i) => i.id), tags: ['market-commentary', ...sectors.map((s) => s.toLowerCase())], perspectives: ['Which parts of this are facts and which are opinions?', 'What evidence would change your view?'] });
  }

  const series: SeriesInfo[] = [
    { id: 'SYN_POLICY', name: 'Policy rate (synthetic)', category: 'Rates', units: 'percent', frequency: 'daily', source: SRC, provenance: 'synthetic', vintageMode: 'synthetic', dayCount: 360, description: 'Target interest rate of the fictional central bank.' },
    { id: 'SYN_TBILL3M', name: '3-month bill yield (synthetic)', category: 'Rates', units: 'percent', frequency: 'daily', source: SRC, provenance: 'synthetic', vintageMode: 'synthetic', dayCount: 365, description: 'Short-term government bill yield.' },
    { id: 'SYN_Y2', name: '2-year government yield (synthetic)', category: 'Rates', units: 'percent', frequency: 'daily', source: SRC, provenance: 'synthetic', vintageMode: 'synthetic' },
    { id: 'SYN_Y10', name: '10-year government yield (synthetic)', category: 'Rates', units: 'percent', frequency: 'daily', source: SRC, provenance: 'synthetic', vintageMode: 'synthetic' },
    { id: 'SYN_CPI', name: 'Consumer price index (synthetic)', category: 'Inflation', units: 'index', frequency: 'monthly', source: SRC, provenance: 'synthetic', vintageMode: 'synthetic', description: 'First release around the 15th of the following month; revised a month later.' },
    { id: 'SYN_UNRATE', name: 'Unemployment rate (synthetic)', category: 'Labour market', units: 'percent', frequency: 'monthly', source: SRC, provenance: 'synthetic', vintageMode: 'synthetic' },
    { id: 'SYN_GDP', name: 'Real GDP growth, annualised (synthetic)', category: 'Growth', units: 'percent', frequency: 'quarterly', source: SRC, provenance: 'synthetic', vintageMode: 'synthetic', description: 'Advance estimate ~4 weeks after the quarter, revised twice.' },
    { id: 'SYN_VOL', name: 'Market volatility index (synthetic)', category: 'Markets', units: 'index', frequency: 'daily', source: SRC, provenance: 'synthetic', vintageMode: 'synthetic' },
    { id: 'SYN_OIL', name: 'Crude oil price (synthetic)', category: 'Commodities', units: 'USD per barrel', frequency: 'daily', source: SRC, provenance: 'synthetic', vintageMode: 'synthetic' },
    { id: 'SYN_SENT', name: 'Consumer sentiment (synthetic)', category: 'Sentiment', units: 'index', frequency: 'monthly', source: SRC, provenance: 'synthetic', vintageMode: 'synthetic' },
  ];

  const lastDate = dates[dates.length - 1];
  for (const i of instruments) {
    const b = bars[i.id];
    if (b?.length) {
      i.firstDate = b[0].date;
      i.lastDate = b[b.length - 1].date;
    }
  }
  return {
    info: {
      id: SYNTHETIC_ID,
      version: SYNTHETIC_VERSION,
      name: 'Synthetic training market',
      description: 'A deterministic, fictional market with 25 companies, ETFs, mutual funds, a money-market fund, macro data and news. Nothing in it is real history; dates are displayed relative to the start of the dataset.',
      synthetic: true,
      startDate: START,
      endDate: lastDate,
      sources: [SRC],
      coverageNotes: ['All data are synthetic and fictional. Company names are invented.', 'Calendar follows NYSE trading-day rules for convenience only.'],
      rates: { riskFree: 'SYN_TBILL3M', fedFunds: 'SYN_POLICY', vix: 'SYN_VOL' },
    },
    instruments,
    bars,
    actions,
    series,
    observations,
    events,
    calendarEvents,
    fundamentals,
  };
}

/** Suggested benchmark instruments for the synthetic market. */
export const SYNTHETIC_BENCHMARKS = { sp500: 'SYN:MKT', nasdaq100: 'SYN:XTEC', broad: 'SYN:IDXF', bonds: 'SYN:BOND' };
export const SYNTHETIC_MARKET_IDS = ['SYN:MKT', 'SYN:XTEC', 'SYN:XFIN', 'SYN:XNRG', 'SYN:BOND', 'SYN:GOLD', 'SYN:INTL'];

