# Roadmap

Status legend: **Done** — implemented, tested with independently checkable
numbers, and usable in the app. **Partial** — usable, with the listed gaps.
**Planned** — not implemented.

## Phase 1 — Data, clock, basic trading, accounting, persistence

| Item | Status | Notes |
|---|---|---|
| NYSE calendar, settlement calendar, weekly clock | Done | Holiday rules, special closures, T+3/T+2/T+1 by date; calendar checked against reference ETF bars when building a dataset |
| Point-in-time view (prices, actions, series vintages, news, filings, metadata) | Done | Engine and server; tested for leakage by altering future data |
| Dataset format, SQLite reader/writer, validator | Done | |
| Synthetic training market | Done | Deterministic, fictional, 38 instruments, 15 years |
| Provider adapters and builder | Partial | Yahoo and keyless FRED validated live (Dec 2026). FRED vintages (paged), Tiingo and CSV are tested on fixtures only. SEC needs the player's contact address. Stooq is blocked by the provider's bot check |
| Market, limit, stop, stop-limit, DAY/GTC/GTD | Done | |
| Costs: spread, slippage, liquidity cap, commissions, fees | Done | Modelled, not historical |
| Double-entry ledger, FIFO lots, reconciliation | Done | Reconciliation checked to the cent in tests |
| Dividends, splits (incl. reverse, cash in lieu), delistings, cash/stock mergers | Done | |
| Autosave, save slots (as branches), deterministic replay, state hashes | Done | |

## Phase 2 — Brokerage interface, charts, information, benchmarks

| Item | Status | Notes |
|---|---|---|
| Dashboard, explorer (filters, heatmap, watchlists), asset pages, order ticket, portfolio | Done | |
| Charts: candles/line, volume, D/W/M, ranges, zoom/pan, crosshair, comparisons, trade markers | Done | TradingView Lightweight Charts |
| Indicators: SMA, EMA, RSI, MACD, Bollinger, ATR, OBV | Done | Computed client-side from point-in-time bars |
| News feed with provenance, educational summaries, data-derived notices, coverage indicator | Done | No licensable archive of historical articles exists; see DATA_SOURCES.md |
| Economy dashboard, vintages, yield curve, economic calendar | Done | Consensus forecasts unavailable for historical data |
| Benchmarks through the engine | Done | S&P 500 / Nasdaq-100 TR proxies, broad market, 60/40, T-bills, cash, custom |
| Fundamentals and valuation metrics from filings | Done | SEC XBRL from 2009; forward P/E unavailable |

## Phase 3 — Education, journal, predictions, weekly feedback

| Item | Status | Notes |
|---|---|---|
| Glossary (≈90 terms), contextual hints, toggle | Done | |
| Immutable journal (hash-sealed, revisions as new entries) | Done | |
| Predictions with direction/magnitude/timing/calibration scoring | Done | |
| Weekly review with lessons | Done | Rule-based explanations, no hindsight |
| Beginner academy (5 progressive lessons) | Done | Synthetic market |

## Phase 4 — More asset classes, advanced orders, shorting, margin

| Item | Status | Notes |
|---|---|---|
| Trailing stops, brackets (take-profit/stop-loss, OCO) | Done | |
| Short selling, borrow fees, short dividends | Done | Borrow rates modelled; hard-to-borrow not modelled |
| Margin accounts, Reg T buying power, FINRA-style maintenance, margin calls, forced liquidation | Done | |
| Mutual funds (NAV forward pricing), money-market fund | Done | Historical datasets get a labelled *model* money-market fund |
| Cash interest, margin interest | Done | |
| Good-faith violation detection | Done | Flagged, not blocking |
| Individual Treasury bills/notes, corporate bonds | Planned | Bond exposure via ETFs today |
| Foreign-currency cash balances | Planned | FX rates are shown on the economy page |

## Phase 5 — Options and futures (synthetic)

| Item | Status | Notes |
|---|---|---|
| Option chains, CRR American pricing, Greeks, model volatility | Done | Synthetic, labelled everywhere |
| Buying/writing, levels 1–4, covered calls, protective and cash-secured puts, spreads | Partial | Spreads are entered leg by leg; no multi-leg order ticket |
| Exercise, assignment, expiry, early assignment before ex-dividend | Done | Early assignment needs dividend announcement dates (synthetic data has them; free historical sources do not) |
| Payoff diagrams, max profit/loss, break-evens | Done | |
| Index futures: carry pricing, daily settlement, margin, expiry, liquidation | Done | Cash-settled only |
| Physically settled futures, commodity curves (contango/backwardation from data) | Planned | Contract-level histories are not freely available |

## Phase 6 — Competitive scenarios, comparisons, reports

| Item | Status | Notes |
|---|---|---|
| Game modes: sandbox, replay, mystery, crisis survival, portfolio manager, academy, challenge | Done | |
| Versioned JSON session logs, CSV exports | Done | |
| Import with replay verification; comparison and fair ranking rules | Done | Ranking only for verified logs with identical rules, dataset and engine versions |
| End-of-game report with transparent educational score | Done | |
| Browser-only version (static site, GitHub Pages) | Done | Synthetic market only; games saved per browser; export/import session logs to move them |
| One-step local start (double-click files, `npm start` opens the browser) | Done | Windows, macOS and Linux start files; needs Node.js 22.13+ |
| Online accounts and leaderboards | Planned | Architecture keeps profiles and logs portable |

## Phase 7 — Validation, optimisation, refinement

| Item | Status | Notes |
|---|---|---|
| Unit and integration tests; UI smoke test | Done | See TESTING.md |
| Validation against a full real dataset (price providers live) | Planned | Requires running `data:fetch` on a machine with access to a price provider |
| Performance tuning for very long games (5 years, many instruments) | Partial | On the synthetic dataset a five-year game with six benchmarks advances in about 90 ms per week (median; 95th percentile about 190 ms), including autosave. State hashes use native SHA-256 on the server; the review list is a compact index with each week loaded on demand. Not yet measured on a full historical dataset |
| Accessibility review, mobile layout polish | Partial | Keyboard focus and roles on main controls; layout collapses on narrow screens |

## Known issues (recorded, not yet fixed)

- Switching from Full to Easy turns an unsent "Sell short" draft into "Buy", because Easy offers no short selling (pre-existing; CLAUDE.md says switching must not lose an unsent order). Fix: keep the action and show it read-only in Easy.
- Markets week high and low are taken from the bars in the page; the server could supply them with the other key metrics.
- The 10/25/50 % quick sizes are fractions of the engine's Max, rounded down in the browser (quantities, not money).

## High-risk components and how they are handled

1. **Point-in-time correctness** — one view type for every read; server
   answers as of the decision point; tests alter future data and require
   identical results.
2. **Execution policy on daily bars** — explicit rules with worst-case
   assumptions; each rule is unit-tested.
3. **Ledger reconciliation** — balanced entries enforced on every posting;
   tests check equity against income, expenses and unrealised P&L to the cent
   under trades, corporate actions, shorts, options and futures.
4. **Historical data quality** — un-adjustment of split-adjusted providers,
   coverage-gap reporting, dataset validator, calendar cross-check.
5. **Synthetic derivatives mistaken for real quotes** — "Synthetic
   (model-priced)" labels on every surface; separate rules sections.
6. **Determinism** — decimal arithmetic, ordered processing, seeded
   randomness, replay verification of every exported log.
