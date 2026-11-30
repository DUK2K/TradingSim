/**
 * SEC EDGAR: XBRL company facts (fundamentals with filing dates) and the
 * filing index. Public domain. The SEC requires a User-Agent that identifies
 * you, e.g. "Jane Doe jane@example.com" (set SEC_USER_AGENT); ≤ 10 req/s.
 */
import type { Filing, FundamentalFact, ISODate } from '@tradingsim/engine';
import { cachedFetch } from './http.js';

export const CONCEPTS: Record<string, { tags: string[]; unit: string; ns?: 'us-gaap' | 'dei' }> = {
  Revenue: { tags: ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'SalesRevenueNet', 'RevenuesNetOfInterestExpense', 'SalesRevenueGoodsNet'], unit: 'USD' },
  NetIncome: { tags: ['NetIncomeLoss', 'ProfitLoss'], unit: 'USD' },
  EPSDiluted: { tags: ['EarningsPerShareDiluted', 'EarningsPerShareBasicAndDiluted'], unit: 'USD/shares' },
  OperatingCashFlow: { tags: ['NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'], unit: 'USD' },
  CapitalExpenditure: { tags: ['PaymentsToAcquirePropertyPlantAndEquipment'], unit: 'USD' },
  StockholdersEquity: { tags: ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'], unit: 'USD' },
  TotalAssets: { tags: ['Assets'], unit: 'USD' },
  TotalLiabilities: { tags: ['Liabilities'], unit: 'USD' },
  LongTermDebt: { tags: ['LongTermDebt', 'LongTermDebtNoncurrent'], unit: 'USD' },
  Cash: { tags: ['CashAndCashEquivalentsAtCarryingValue'], unit: 'USD' },
  SharesOutstanding: { tags: ['EntityCommonStockSharesOutstanding'], unit: 'shares', ns: 'dei' },
};

const FORMS = new Set(['10-K', '10-Q', '10-K/A', '10-Q/A', '20-F', '40-F']);

interface FactEntry {
  start?: string;
  end: string;
  val: number;
  accn: string;
  fy?: number;
  fp?: string;
  form: string;
  filed: string;
}

export function parseCompanyFacts(json: { facts?: Record<string, Record<string, { units: Record<string, FactEntry[]> }>> }, instrumentId: string): FundamentalFact[] {
  const out: FundamentalFact[] = [];
  for (const [concept, def] of Object.entries(CONCEPTS)) {
    const ns = json.facts?.[def.ns ?? 'us-gaap'] ?? {};
    // Merge tags: the first tag that has a value for a (period, filing) wins.
    const seen = new Set<string>();
    for (const tag of def.tags) {
      const units = ns[tag]?.units?.[def.unit];
      if (!units) continue;
      for (const f of units) {
        if (!FORMS.has(f.form)) continue;
        const key = `${f.start ?? ''}|${f.end}|${f.accn}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ instrumentId, concept, periodStart: f.start, periodEnd: f.end, fiscalYear: f.fy, fiscalPeriod: f.fp, form: f.form, value: f.val, unit: def.unit, filedDate: f.filed, accession: f.accn });
      }
    }
  }
  return out;
}

interface SubmissionBlock {
  accessionNumber: string[];
  filingDate: string[];
  reportDate: string[];
  form: string[];
  items?: string[];
  primaryDocDescription?: string[];
}

export function parseSubmissions(block: SubmissionBlock, instrumentId: string, from: ISODate, to: ISODate): Filing[] {
  const out: Filing[] = [];
  const keep = new Set(['10-K', '10-Q', '8-K', '10-K/A', '10-Q/A', '20-F', '6-K']);
  for (let i = 0; i < block.form.length; i++) {
    const form = block.form[i];
    const d = block.filingDate[i];
    if (!keep.has(form) || d < from || d > to) continue;
    out.push({ instrumentId, filedDate: d, form, items: block.items?.[i] || undefined, description: block.primaryDocDescription?.[i] || undefined, accession: block.accessionNumber[i], reportDate: block.reportDate[i] || undefined });
  }
  return out;
}

export function secClient(cacheDir: string, userAgent: string, log?: (m: string) => void) {
  const headers = { 'User-Agent': userAgent, Accept: 'application/json' };
  const get = (url: string) => cachedFetch(url, { cacheDir, minIntervalMs: 220, headers, log });
  return {
    async tickerMap(): Promise<Map<string, number>> {
      const text = await get('https://www.sec.gov/files/company_tickers.json');
      const json = JSON.parse(text) as Record<string, { cik_str: number; ticker: string }>;
      const m = new Map<string, number>();
      for (const v of Object.values(json)) m.set(v.ticker.toUpperCase(), v.cik_str);
      return m;
    },
    async companyFacts(cik: number, instrumentId: string) {
      const text = await get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, '0')}.json`);
      return parseCompanyFacts(JSON.parse(text), instrumentId);
    },
    async filings(cik: number, instrumentId: string, from: ISODate, to: ISODate) {
      const base = `https://data.sec.gov/submissions/CIK${String(cik).padStart(10, '0')}.json`;
      const json = JSON.parse(await get(base)) as { filings: { recent: SubmissionBlock; files: Array<{ name: string; filingFrom: string; filingTo: string }> }; formerNames?: Array<{ name: string; from: string; to: string }> };
      let out = parseSubmissions(json.filings.recent, instrumentId, from, to);
      for (const f of json.filings.files ?? []) {
        if (f.filingTo < from || f.filingFrom > to) continue;
        const more = JSON.parse(await get(`https://data.sec.gov/submissions/${f.name}`)) as SubmissionBlock;
        out = out.concat(parseSubmissions(more, instrumentId, from, to));
      }
      return { filings: out, formerNames: json.formerNames ?? [] };
    },
  };
}

export const ITEM_8K: Record<string, string> = {
  '1.01': 'Entry into a material definitive agreement',
  '1.02': 'Termination of a material definitive agreement',
  '1.03': 'Bankruptcy or receivership',
  '2.01': 'Completion of acquisition or disposition of assets',
  '2.02': 'Results of operations and financial condition',
  '2.03': 'Creation of a direct financial obligation',
  '2.04': 'Triggering events that accelerate a financial obligation',
  '2.05': 'Costs associated with exit or disposal activities',
  '2.06': 'Material impairments',
  '3.01': 'Notice of delisting or failure to satisfy a listing rule',
  '3.02': 'Unregistered sales of equity securities',
  '3.03': 'Material modification to rights of security holders',
  '4.01': 'Changes in certifying accountant',
  '4.02': 'Non-reliance on previously issued financial statements',
  '5.01': 'Changes in control of registrant',
  '5.02': 'Departure or appointment of directors or officers',
  '5.03': 'Amendments to articles of incorporation or bylaws',
  '5.07': 'Submission of matters to a vote of security holders',
  '7.01': 'Regulation FD disclosure',
  '8.01': 'Other events',
  '9.01': 'Financial statements and exhibits',
};
