/**
 * Curated US-listed universe for historical datasets. Inclusion is a teaching
 * choice across sectors and outcomes — it includes companies that later
 * failed, were acquired or lagged — not a performance screen.
 * Terms for delisted companies come from public merger agreements and
 * bankruptcy records; they are applied only if the provider has price data.
 */
import type { AssetClass, DelistingTerms, InstrumentKind } from '@tradingsim/engine';

export interface UniverseEntry {
  symbol: string;
  name: string;
  kind: InstrumentKind;
  assetClass: AssetClass;
  sector?: string;
  industry?: string;
  cap?: 'large' | 'mid' | 'small';
  region?: string;
  expenseRatio?: number;
  optionable?: boolean;
  indexProduct?: boolean;
  /** Provider symbol overrides. */
  yahoo?: string;
  tiingo?: string;
  stooq?: string;
  /** Delisted companies: reason and terms when the price history ends. */
  delisting?: { reason: 'acquired' | 'bankruptcy' | 'delisted' | 'merged'; terms?: DelistingTerms; note: string };
  description?: string;
}

const S = (symbol: string, name: string, sector: string, industry: string, cap: 'large' | 'mid' | 'small' = 'large', extra: Partial<UniverseEntry> = {}): UniverseEntry => ({
  symbol,
  name,
  kind: 'stock',
  assetClass: sector === 'Real Estate' ? 'real_estate' : 'equity',
  sector,
  industry,
  cap,
  optionable: cap !== 'small',
  ...extra,
});
const E = (symbol: string, name: string, assetClass: AssetClass, expenseRatio: number, extra: Partial<UniverseEntry> = {}): UniverseEntry => ({ symbol, name, kind: 'etf', assetClass, expenseRatio, optionable: true, ...extra });
const F = (symbol: string, name: string, assetClass: AssetClass, expenseRatio: number, extra: Partial<UniverseEntry> = {}): UniverseEntry => ({ symbol, name, kind: 'mutual_fund', assetClass, expenseRatio, ...extra });

export const UNIVERSE: UniverseEntry[] = [
  // Indexes (not tradable; used for futures, context and charts)
  { symbol: '^GSPC', name: 'S&P 500 index (price)', kind: 'index', assetClass: 'equity', stooq: '^spx' },
  { symbol: '^NDX', name: 'Nasdaq-100 index (price)', kind: 'index', assetClass: 'equity', stooq: '^ndx' },
  { symbol: '^DJI', name: 'Dow Jones Industrial Average (price)', kind: 'index', assetClass: 'equity', stooq: '^dji' },
  { symbol: '^RUT', name: 'Russell 2000 index (price)', kind: 'index', assetClass: 'equity' },

  // Broad, sector, international, bond and commodity ETFs
  E('SPY', 'SPDR S&P 500 ETF Trust', 'equity', 0.000945, { indexProduct: true, description: 'Tracks the S&P 500 index of large US companies.' }),
  E('QQQ', 'Invesco QQQ Trust (Nasdaq-100)', 'equity', 0.002, { indexProduct: true }),
  E('DIA', 'SPDR Dow Jones Industrial Average ETF', 'equity', 0.0016, { indexProduct: true }),
  E('IWM', 'iShares Russell 2000 ETF', 'equity', 0.0019, { indexProduct: true }),
  E('MDY', 'SPDR S&P MidCap 400 ETF', 'equity', 0.0023),
  E('VTI', 'Vanguard Total Stock Market ETF', 'equity', 0.0003, { indexProduct: true }),
  E('XLK', 'Technology Select Sector SPDR', 'equity', 0.0009, { sector: 'Technology' }),
  E('XLF', 'Financial Select Sector SPDR', 'equity', 0.0009, { sector: 'Financials' }),
  E('XLE', 'Energy Select Sector SPDR', 'equity', 0.0009, { sector: 'Energy' }),
  E('XLV', 'Health Care Select Sector SPDR', 'equity', 0.0009, { sector: 'Health Care' }),
  E('XLY', 'Consumer Discretionary Select Sector SPDR', 'equity', 0.0009, { sector: 'Consumer Discretionary' }),
  E('XLP', 'Consumer Staples Select Sector SPDR', 'equity', 0.0009, { sector: 'Consumer Staples' }),
  E('XLI', 'Industrial Select Sector SPDR', 'equity', 0.0009, { sector: 'Industrials' }),
  E('XLB', 'Materials Select Sector SPDR', 'equity', 0.0009, { sector: 'Materials' }),
  E('XLU', 'Utilities Select Sector SPDR', 'equity', 0.0009, { sector: 'Utilities' }),
  E('VNQ', 'Vanguard Real Estate ETF', 'real_estate', 0.0013, { sector: 'Real Estate' }),
  E('KRE', 'SPDR S&P Regional Banking ETF', 'equity', 0.0035, { sector: 'Financials' }),
  E('SMH', 'VanEck Semiconductor ETF', 'equity', 0.0035, { sector: 'Technology' }),
  E('EFA', 'iShares MSCI EAFE ETF', 'equity', 0.0033, { region: 'International developed' }),
  E('EEM', 'iShares MSCI Emerging Markets ETF', 'equity', 0.007, { region: 'Emerging markets' }),
  E('EWJ', 'iShares MSCI Japan ETF', 'equity', 0.005, { region: 'Japan' }),
  E('EWU', 'iShares MSCI United Kingdom ETF', 'equity', 0.005, { region: 'United Kingdom' }),
  E('FXI', 'iShares China Large-Cap ETF', 'equity', 0.0074, { region: 'China' }),
  E('AGG', 'iShares Core US Aggregate Bond ETF', 'fixed_income', 0.0003),
  E('TLT', 'iShares 20+ Year Treasury Bond ETF', 'fixed_income', 0.0015),
  E('IEF', 'iShares 7-10 Year Treasury Bond ETF', 'fixed_income', 0.0015),
  E('SHY', 'iShares 1-3 Year Treasury Bond ETF', 'fixed_income', 0.0015),
  E('BIL', 'SPDR Bloomberg 1-3 Month T-Bill ETF', 'cash', 0.00135),
  E('TIP', 'iShares TIPS Bond ETF', 'fixed_income', 0.0019),
  E('LQD', 'iShares iBoxx Investment Grade Corporate Bond ETF', 'fixed_income', 0.0014),
  E('HYG', 'iShares iBoxx High Yield Corporate Bond ETF', 'fixed_income', 0.0049),
  E('GLD', 'SPDR Gold Shares', 'commodity', 0.004),
  E('SLV', 'iShares Silver Trust', 'commodity', 0.005),
  E('USO', 'United States Oil Fund', 'commodity', 0.006, { description: 'Holds near-month oil futures; returns can differ greatly from spot oil because of rolling costs.' }),
  E('DBC', 'Invesco DB Commodity Index Tracking Fund', 'commodity', 0.0085),
  E('UUP', 'Invesco DB US Dollar Index Bullish Fund', 'currency', 0.0078),

  // Mutual funds (priced at NAV once a day)
  F('VFINX', 'Vanguard 500 Index Fund Investor Shares', 'equity', 0.0014, { indexProduct: true }),
  F('VTSMX', 'Vanguard Total Stock Market Index Fund Investor Shares', 'equity', 0.0014),
  F('VBMFX', 'Vanguard Total Bond Market Index Fund Investor Shares', 'fixed_income', 0.0015),
  F('VWELX', 'Vanguard Wellington Fund Investor Shares', 'multi_asset', 0.0026),
  F('VGTSX', 'Vanguard Total International Stock Index Fund Investor Shares', 'equity', 0.0017),
  F('FCNTX', 'Fidelity Contrafund', 'equity', 0.0039),

  // Technology
  S('AAPL', 'Apple Inc.', 'Technology', 'Consumer electronics'),
  S('MSFT', 'Microsoft Corporation', 'Technology', 'Software'),
  S('INTC', 'Intel Corporation', 'Technology', 'Semiconductors'),
  S('IBM', 'International Business Machines', 'Technology', 'IT services'),
  S('CSCO', 'Cisco Systems', 'Technology', 'Networking equipment'),
  S('ORCL', 'Oracle Corporation', 'Technology', 'Software'),
  S('NVDA', 'NVIDIA Corporation', 'Technology', 'Semiconductors'),
  S('AMD', 'Advanced Micro Devices', 'Technology', 'Semiconductors'),
  S('QCOM', 'Qualcomm', 'Technology', 'Semiconductors'),
  S('TXN', 'Texas Instruments', 'Technology', 'Semiconductors'),
  S('HPQ', 'HP Inc.', 'Technology', 'Computer hardware'),
  S('MU', 'Micron Technology', 'Technology', 'Semiconductors'),
  S('ADBE', 'Adobe Inc.', 'Technology', 'Software'),
  S('NOK', 'Nokia Oyj (ADR)', 'Technology', 'Telecom equipment', 'large', { region: 'Finland (ADR)' }),
  S('BB', 'BlackBerry Limited', 'Technology', 'Software', 'mid', { region: 'Canada' }),
  // Communication services
  S('GOOGL', 'Alphabet Inc. (Class A)', 'Communication Services', 'Internet services'),
  S('META', 'Meta Platforms', 'Communication Services', 'Internet services'),
  S('NFLX', 'Netflix', 'Communication Services', 'Streaming'),
  S('DIS', 'Walt Disney Company', 'Communication Services', 'Entertainment'),
  S('T', 'AT&T Inc.', 'Communication Services', 'Telecom services'),
  S('VZ', 'Verizon Communications', 'Communication Services', 'Telecom services'),
  S('SIRI', 'Sirius XM Holdings', 'Communication Services', 'Broadcasting', 'mid'),
  S('TWTR', 'Twitter, Inc.', 'Communication Services', 'Internet services', 'mid', { delisting: { reason: 'acquired', terms: { cashPerShare: 54.2 }, note: 'Acquired for $54.20 per share in cash (2022).' } }),
  S('ATVI', 'Activision Blizzard', 'Communication Services', 'Video games', 'large', { delisting: { reason: 'acquired', terms: { cashPerShare: 95 }, note: 'Acquired by Microsoft for $95.00 per share in cash (2023).' } }),
  // Consumer discretionary
  S('AMZN', 'Amazon.com', 'Consumer Discretionary', 'Internet retail'),
  S('TSLA', 'Tesla, Inc.', 'Consumer Discretionary', 'Automobiles'),
  S('HD', 'Home Depot', 'Consumer Discretionary', 'Home improvement retail'),
  S('LOW', "Lowe's Companies", 'Consumer Discretionary', 'Home improvement retail'),
  S('MCD', "McDonald's", 'Consumer Discretionary', 'Restaurants'),
  S('NKE', 'Nike, Inc.', 'Consumer Discretionary', 'Apparel'),
  S('SBUX', 'Starbucks', 'Consumer Discretionary', 'Restaurants'),
  S('TGT', 'Target Corporation', 'Consumer Discretionary', 'General merchandise'),
  S('F', 'Ford Motor Company', 'Consumer Discretionary', 'Automobiles'),
  S('GM', 'General Motors Company', 'Consumer Discretionary', 'Automobiles', 'large', { description: 'The current General Motors, listed in November 2010. The pre-2009 company is a different security whose shares were cancelled in bankruptcy; most free sources do not carry its history.' }),
  S('M', "Macy's", 'Consumer Discretionary', 'Department stores', 'mid'),
  S('GPS', 'Gap Inc.', 'Consumer Discretionary', 'Apparel retail', 'mid'),
  S('BBY', 'Best Buy', 'Consumer Discretionary', 'Electronics retail', 'mid'),
  S('CCL', 'Carnival Corporation', 'Consumer Discretionary', 'Cruise lines', 'mid'),
  S('JCP', 'J. C. Penney', 'Consumer Discretionary', 'Department stores', 'small', { delisting: { reason: 'bankruptcy', terms: { worthless: true }, note: 'Equity cancelled in bankruptcy (2020).' } }),
  S('BBBY', 'Bed Bath & Beyond', 'Consumer Discretionary', 'Home furnishings retail', 'small', { delisting: { reason: 'bankruptcy', terms: { worthless: true }, note: 'Equity cancelled in bankruptcy (2023).' } }),
  S('SHLD', 'Sears Holdings', 'Consumer Discretionary', 'Department stores', 'small', { delisting: { reason: 'bankruptcy', terms: { worthless: true }, note: 'Equity received no recovery in bankruptcy (2018–2019).' } }),
  // Consumer staples
  S('WMT', 'Walmart', 'Consumer Staples', 'Discount retail'),
  S('KO', 'Coca-Cola Company', 'Consumer Staples', 'Beverages'),
  S('PEP', 'PepsiCo', 'Consumer Staples', 'Beverages'),
  S('PG', 'Procter & Gamble', 'Consumer Staples', 'Household products'),
  S('COST', 'Costco Wholesale', 'Consumer Staples', 'Warehouse clubs'),
  S('WWY', 'Wm. Wrigley Jr. Company', 'Consumer Staples', 'Confectionery', 'large', { delisting: { reason: 'acquired', terms: { cashPerShare: 80 }, note: 'Acquired by Mars for $80.00 per share in cash (2008).' } }),
  S('HNZ', 'H. J. Heinz Company', 'Consumer Staples', 'Packaged foods', 'large', { delisting: { reason: 'acquired', terms: { cashPerShare: 72.5 }, note: 'Acquired for $72.50 per share in cash (2013).' } }),
  // Health care
  S('JNJ', 'Johnson & Johnson', 'Health Care', 'Pharmaceuticals'),
  S('PFE', 'Pfizer', 'Health Care', 'Pharmaceuticals'),
  S('MRK', 'Merck & Co.', 'Health Care', 'Pharmaceuticals'),
  S('ABT', 'Abbott Laboratories', 'Health Care', 'Medical devices'),
  S('UNH', 'UnitedHealth Group', 'Health Care', 'Health insurance'),
  S('AMGN', 'Amgen', 'Health Care', 'Biotechnology'),
  S('GILD', 'Gilead Sciences', 'Health Care', 'Biotechnology'),
  S('LLY', 'Eli Lilly and Company', 'Health Care', 'Pharmaceuticals'),
  S('DNA', 'Genentech', 'Health Care', 'Biotechnology', 'large', { delisting: { reason: 'acquired', terms: { cashPerShare: 95 }, note: 'Remaining shares acquired by Roche for $95.00 per share in cash (2009).' } }),
  // Financials
  S('JPM', 'JPMorgan Chase', 'Financials', 'Banks'),
  S('BAC', 'Bank of America', 'Financials', 'Banks'),
  S('C', 'Citigroup', 'Financials', 'Banks'),
  S('WFC', 'Wells Fargo', 'Financials', 'Banks'),
  S('GS', 'Goldman Sachs', 'Financials', 'Investment banking'),
  S('MS', 'Morgan Stanley', 'Financials', 'Investment banking'),
  S('AIG', 'American International Group', 'Financials', 'Insurance'),
  S('AXP', 'American Express', 'Financials', 'Consumer finance'),
  S('BRK-B', 'Berkshire Hathaway (Class B)', 'Financials', 'Conglomerate', 'large', { stooq: 'brk-b' }),
  S('SCHW', 'Charles Schwab', 'Financials', 'Brokerage'),
  S('LEH', 'Lehman Brothers Holdings', 'Financials', 'Investment banking', 'large', { delisting: { reason: 'bankruptcy', terms: { worthless: true }, note: 'Filed for bankruptcy in September 2008; common stock received no recovery.' } }),
  S('BSC', 'Bear Stearns Companies', 'Financials', 'Investment banking', 'large', { delisting: { reason: 'merged', terms: { targetInstrumentId: 'US:JPM', sharesPerShare: 0.21753 }, note: 'Merged into JPMorgan Chase at 0.21753 JPM shares per share (2008).' } }),
  S('WM', 'Washington Mutual', 'Financials', 'Savings and loans', 'large', { delisting: { reason: 'bankruptcy', terms: { worthless: true }, note: 'Bank seized and holding company bankrupt (2008); common equity received no recovery.' } }),
  S('MER', 'Merrill Lynch', 'Financials', 'Investment banking', 'large', { delisting: { reason: 'merged', terms: { targetInstrumentId: 'US:BAC', sharesPerShare: 0.8595 }, note: 'Merged into Bank of America at 0.8595 BAC shares per share (2009).' } }),
  S('WB', 'Wachovia Corporation', 'Financials', 'Banks', 'large', { delisting: { reason: 'merged', terms: { targetInstrumentId: 'US:WFC', sharesPerShare: 0.1991 }, note: 'Merged into Wells Fargo at 0.1991 WFC shares per share (2008).' } }),
  S('CFC', 'Countrywide Financial', 'Financials', 'Mortgage lending', 'large', { delisting: { reason: 'merged', terms: { targetInstrumentId: 'US:BAC', sharesPerShare: 0.1822 }, note: 'Merged into Bank of America at 0.1822 BAC shares per share (2008).' } }),
  S('SIVB', 'SVB Financial Group', 'Financials', 'Banks', 'mid', { delisting: { reason: 'bankruptcy', terms: { worthless: true }, note: 'Bank failed in March 2023; holding company in bankruptcy, no recovery assumed for common stock.' } }),
  S('FRC', 'First Republic Bank', 'Financials', 'Banks', 'mid', { delisting: { reason: 'bankruptcy', terms: { worthless: true }, note: 'Seized in May 2023; common shareholders received no recovery.' } }),
  // Energy
  S('XOM', 'Exxon Mobil', 'Energy', 'Integrated oil and gas'),
  S('CVX', 'Chevron', 'Energy', 'Integrated oil and gas'),
  S('COP', 'ConocoPhillips', 'Energy', 'Exploration and production'),
  S('SLB', 'Schlumberger', 'Energy', 'Oilfield services'),
  S('HAL', 'Halliburton', 'Energy', 'Oilfield services'),
  S('OXY', 'Occidental Petroleum', 'Energy', 'Exploration and production'),
  // Industrials
  S('GE', 'General Electric', 'Industrials', 'Conglomerate'),
  S('BA', 'Boeing', 'Industrials', 'Aerospace'),
  S('CAT', 'Caterpillar', 'Industrials', 'Machinery'),
  S('MMM', '3M Company', 'Industrials', 'Conglomerate'),
  S('HON', 'Honeywell', 'Industrials', 'Conglomerate'),
  S('UPS', 'United Parcel Service', 'Industrials', 'Logistics'),
  S('FDX', 'FedEx', 'Industrials', 'Logistics'),
  S('LMT', 'Lockheed Martin', 'Industrials', 'Defence'),
  S('DE', 'Deere & Company', 'Industrials', 'Machinery'),
  S('DAL', 'Delta Air Lines', 'Industrials', 'Airlines', 'mid'),
  // Materials
  S('FCX', 'Freeport-McMoRan', 'Materials', 'Copper mining'),
  S('NEM', 'Newmont', 'Materials', 'Gold mining'),
  S('DOW', 'Dow Inc.', 'Materials', 'Chemicals'),
  S('AA', 'Alcoa', 'Materials', 'Aluminium', 'mid'),
  // Utilities and real estate
  S('DUK', 'Duke Energy', 'Utilities', 'Electric utilities'),
  S('SO', 'Southern Company', 'Utilities', 'Electric utilities'),
  S('NEE', 'NextEra Energy', 'Utilities', 'Electric utilities'),
  S('SPG', 'Simon Property Group', 'Real Estate', 'Retail REIT'),
  S('O', 'Realty Income', 'Real Estate', 'Net-lease REIT'),
  S('PLD', 'Prologis', 'Real Estate', 'Industrial REIT'),
  S('AMT', 'American Tower', 'Real Estate', 'Tower REIT'),
];

export const HISTORICAL_BENCHMARKS = { sp500: 'US:SPY', nasdaq100: 'US:QQQ', broad: 'US:VTI', bonds: 'US:AGG' };
export const HISTORICAL_MARKET_IDS = ['US:SPY', 'US:QQQ', 'US:IWM', 'US:EFA', 'US:EEM', 'US:AGG', 'US:TLT', 'US:GLD', 'US:XLF', 'US:XLK', 'US:XLE'];

export const instrumentIdFor = (symbol: string) => `US:${symbol}`;
