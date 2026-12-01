# Data Sources

TradingSim never bundles third-party historical market data. Historical
datasets are built **on the player's machine** from sources the player chooses,
cached locally under `data/` (git-ignored) and stored as a versioned SQLite
dataset. The repository only contains:

- code (provider adapters, the dataset builder and validators);
- the curated instrument universe definition (symbols and metadata we wrote);
- curated **educational summaries** of major historical events, written for this
  project and labelled as such;
- a deterministic generator for the **synthetic training market** (fictional
  companies; a game on it says so once, when it starts) used by the beginner
  academy, offline play and tests;
- small hand-made test fixtures.

## 1. Provenance labels

Every item shown in the app carries one of these labels:

| Label | Meaning |
|---|---|
| **Historical record** | Values as published by the source (prices, filings, economic releases) |
| **Data-derived notice** | Generated from historical records without adding facts, e.g. "Form 8-K filed: Item 2.02 Results of Operations", "Unemployment rate released: 6.1 % (previous 5.7 %)" |
| **Educational summary** | Written by the project from the public historical record for a specific date, reviewed against primary sources, containing nothing that was unknown on its availability date |
| **Model / synthetic** | Produced by a documented model (synthetic options and futures, model money-market fund, synthetic training market) |

## 2. Providers

| Provider | Data | Access | Licence notes |
|---|---|---|---|
| **Tiingo** (`--provider tiingo`) | Daily OHLCV (raw and adjusted), dividends, split factors; includes many delisted symbols | Free API key (`TIINGO_API_KEY`) | Personal use; no redistribution |
| **Yahoo Finance chart API** (`--provider yahoo`) | Daily OHLCV (split-adjusted), dividends, splits | No key | Unofficial endpoint; Yahoo's terms restrict use to personal, non-commercial purposes. Rate-limited by Yahoo. Delisted symbols are generally unavailable |
| **Stooq** (`--provider stooq`) | Daily OHLCV | No key | Free downloads for personal use; coverage and adjustment conventions vary |
| **CSV import** (`--provider csv`) | Any vendor (CRSP, Norgate, broker exports) in a documented CSV layout | Local files | Player's own licence |
| **FRED / ALFRED** (Federal Reserve Bank of St. Louis) | Rates, yields, inflation, employment, GDP, FX, oil, sentiment, volatility | Keyless CSV, or free API key (`FRED_API_KEY`) for vintages | Series from US government agencies (BLS, BEA, Federal Reserve Board, Treasury, EIA) are public domain. Some series (e.g. VIX, University of Michigan sentiment) are copyrighted by their owners and may be used locally but must not be redistributed |
| **SEC EDGAR** (`data.sec.gov`) | XBRL company facts (fundamentals with filing dates, 2009+), filing index (form types, 8-K items, dates) | Keyless; requires a descriptive `SEC_USER_AGENT` containing your own contact address, and ≤ 10 requests/second | US government work, public domain |

The fetcher is polite by default: requests are serialised per host, rate
limited (Yahoo 1/s, SEC ≈4.5/s, FRED ≈1.7/s), retried with exponential backoff
on 429/5xx, and every raw response is cached under `data/cache/` so a rebuild
does not re-download. Behind an HTTP proxy, set `NODE_USE_ENV_PROXY=1` so
Node's built-in `fetch` honours `HTTPS_PROXY`.

**Development status (verified 1 December 2026).**
- **Yahoo:** exercised live. A dataset of 13 stocks and ETFs (2019–2024) built cleanly. Checks passed:
  - 1,510 sessions, matching the NYSE calendar
  - correct un-adjusted prices and dividends
  - splits on the right dates
  - a 156-week game reconciled every week and replayed exactly
  - S&P 500 and Nasdaq-100 benchmark returns match published 2020–22 figures
- **FRED keyless CSV:** exercised live.
- **FRED API (vintages):** not exercised live, because no API key was available. Paging through long vintage histories is tested offline.
- **SEC EDGAR:** needs a `SEC_USER_AGENT` with the player's own contact address, so it was not exercised during this check.
- **Tiingo:** not exercised live, because no key was available.
- **Stooq:** its download URL now returns a JavaScript bot-verification page instead of data, so `--provider stooq` cannot work unattended. It is kept only for CSV files downloaded manually; TradingSim does not try to get around the check.

## 3. What each dataset contains

### 3.1 Prices and corporate actions

- Stored **as traded** (unadjusted). Providers that deliver split-adjusted
  prices (Yahoo) are un-adjusted using the provider's split events:
  `raw = adjusted × Π(split ratios with ex-date after the bar)`. Volumes and
  dividend amounts are un-adjusted the same way. Prices are rounded to 4
  decimals after un-adjustment.
- **Spin-offs reported as splits.** Yahoo encodes some spin-offs as split factors (for example GE HealthCare: 1281-for-1000 on 2023-01-04).
  - The builder recognises them (large, nearly-equal factors), stores them as *distribution adjustments* and lists them in the coverage notes.
  - The engine applies them with split mechanics, so the holder's value is preserved, but the distributed company's shares are not modelled. The player sees "share adjustment for a spin-off", never "split".
  - `data:validate` warns about any such record.
- Dividends: ex-date and amount. Pay dates are not provided by these sources
  and are estimated (SIMULATION_RULES.md §7).
- Delistings and mergers: recorded in the curated universe file with dates and
  terms from public records where known. When a provider has no data for a
  delisted company, the company is reported as a **coverage gap** in the
  dataset's coverage notes instead of being silently dropped.

### 3.2 Economic series (default set)

| Series | FRED id | Vintage handling |
|---|---|---|
| CPI (all items, SA) and core CPI | `CPIAUCSL`, `CPILFESL` | First release with API key; otherwise revised + lag |
| Unemployment rate | `UNRATE` | Same |
| Nonfarm payrolls | `PAYEMS` | Same |
| Real GDP growth (SAAR) | `A191RL1Q225SBEA` | Same |
| Industrial production | `INDPRO` | Same |
| Retail sales | `RSAFS` | Same |
| Housing starts | `HOUST` | Same |
| Initial jobless claims | `ICSA` | Same |
| Federal funds effective rate | `DFF` | Market series (not revised) |
| Fed funds target / target range | `DFEDTAR`, `DFEDTARL`, `DFEDTARU` | Market series |
| Treasury constant-maturity yields | `DGS1MO`, `DGS3MO`, `DGS6MO`, `DGS1`, `DGS2`, `DGS5`, `DGS10`, `DGS30` | Market series |
| 3-month T-bill (discount basis) | `DTB3` | Market series |
| Dollar exchange rates | `DEXUSEU`, `DEXJPUS`, `DEXUSUK`, `DEXCHUS`, `DTWEXBGS` | Market series |
| WTI crude oil | `DCOILWTICO` | Market series |
| VIX | `VIXCLS` | Market series (copyrighted, local use only) |
| Consumer sentiment | `UMCSENT` | Revised + lag (copyrighted, local use only) |
| Manufacturing survey | `GACDFSA066MSFRBPHI` (Philadelphia Fed) | Revised + lag |

**Reconstructed observations.** Each observation records whether it is a reconstruction (`estimated`). An observation is flagged when its release date is modelled rather than recorded:
- every revisable value fetched without vintages;
- with vintages, the first vintage of periods older than ALFRED's archive, whose value may already be revised.

Flagged values are labelled in the Economy page and in derived release notices. That page can hide them ("Only values with a recorded original release"). They never affect trading: the engine uses only market series (rates, yields, VIX), which are not revised.

**Modelled publication lags** (used only without FRED vintages): payrolls and
unemployment – first Friday after the month; CPI – 15th of the following month;
retail sales – 14th; industrial production – 16th; housing starts – 18th;
GDP – 28 days after quarter end; claims – the following Thursday. Values are
labelled "revised data, release timing estimated".

**Consensus forecasts** are not available from free sources. The app shows the
previous and actual values and says that consensus is unavailable rather than
inventing it.

The ISM PMI is not distributed by FRED (licensing); the Philadelphia Fed survey
is shown instead and labelled as what it is.

### 3.3 Fundamentals (SEC XBRL, 2009 onwards)

Concepts collected: revenue (several US-GAAP tags, first match wins), net
income, diluted EPS, operating cash flow, capital expenditures, total assets,
total liabilities, stockholders' equity, long-term debt, cash, shares
outstanding (DEI). Each value is stored with its filing date; derived metrics
(P/E, P/B, margins, free cash flow, debt/equity, TTM values) are computed at
the decision point from filings available by then. Shares outstanding are
adjusted for splits that occurred after the share count date. Forward P/E
requires analyst estimates, which are not freely available; it is shown as
unavailable.

Before 2009 there is no XBRL; the filing index (dates, form types) is still
available and drives "filing" notices.

### 3.4 Derived instruments

When the 3-month Treasury series is available, a **model money-market fund**
(`US:MODEL-MMF`) is added: $1.00 NAV with income at the genuine T-bill yield
minus 0.15 %. It is labelled *derived* and is not a real fund's history.

### 3.5 News and events

There is no free, licensable archive of historical financial news articles. The
information feed therefore combines:

1. **Data-derived notices** (genuine): economic releases on their release
   dates, Fed target-rate changes, SEC filings (10-K, 10-Q, 8-K items), large
   price moves, dividends and splits.
2. **Educational summaries** of about 60 major events from 1987 to 2023 (FOMC
   decisions, bank failures, crises, policy responses) written for this project
   (`packages/data/src/curated/events.ts`) and dated to when they became
   public. Each includes "perspectives to consider" (questions, not tips).
   Federal Reserve statements link to the press release URL taken from the
   Fed's own meeting calendars; other entries name the primary source. They
   were written to contain nothing unknown at the time; corrections are
   welcome.
3. A **limited coverage** banner for weeks with few or no items.

### 3.6 Economic calendar

Scheduled FOMC meetings come from the Federal Reserve Board's published meeting
calendars (`packages/data/src/curated/fomc-meetings.json`, retrieved from
federalreserve.gov; public domain). Each entry is marked *scheduled* or
*unscheduled*; unscheduled meetings and conference calls are never shown in
advance. Release dates of economic data come from the vintages (or the
modelled lags). Monthly option expirations are computed from the calendar.

### 3.7 Synthetic training market

`npm run data:synthetic` generates a deterministic market of fictional
companies and funds (seeded factor model with sector and market regimes,
dividends, a split, a reverse split, an acquisition and a bankruptcy), a
synthetic macro environment and synthetic news. A game on it opens with a
notice that the market is fictional (shown once per game rather than on every
figure), and its benchmarks are named for what they are ("Total market fund",
not "S&P 500"). It exists so the academy, offline play and tests have rich,
reproducible data. It is never mixed into a historical dataset.

## 4. Curated universe

`packages/data/src/universe.ts` lists the instruments a historical dataset
tries to include: large, mid and small caps across all eleven GICS-style
sectors, companies that later failed or were acquired, broad/sector/bond/
commodity/international ETFs and mutual funds. Inclusion is a teaching choice,
not a performance screen; companies are included regardless of how they
performed later.

## 5. Known limitations

- **Survivorship bias**: keyless providers rarely carry delisted companies.
  Use Tiingo or a CSV vendor for better coverage. Gaps are listed per dataset.
- **Index membership**: point-in-time S&P 500 membership is not freely
  available. The explorer only shows instruments that were trading on the
  simulated date, but the curated universe was chosen with present knowledge
  of which companies were important. This is documented in the app.
- **Bid/ask, borrow rates, option chains, futures contracts**: not available;
  modelled (SIMULATION_RULES.md).
- **Pay dates and declaration dates** of dividends: estimated / unavailable.
- **Total-return indexes**: S&P 500 and Nasdaq-100 total returns are proxied by
  SPY and QQQ with dividends reinvested (they include the ETFs' expense ratios).
- **Instrument names** are current names. SEC former names are fetched but not
  yet applied as point-in-time names.
- **Tickers that were reused** (for example General Motors before and after its
  2009 bankruptcy) map to the security the provider serves today; the
  pre-bankruptcy company is usually not available from free sources.
