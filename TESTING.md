# Testing

## Strategy

- The engine is tested in isolation against **small, hand-checkable fixture
  datasets** built in code (`packages/engine/test/fixtures.ts`). Expected values
  are worked out by hand in the test comments, not produced by the code under
  test. Fixture prices are invented and are not historical data.
- Every accounting test ends with `reconciliationGap(sim) === '0'`: account
  equity minus contributions must equal income minus expenses plus unrealised
  P&L plus accruals **exactly** (decimal arithmetic, to the cent).
- The data layer is tested with provider-format fixtures (invented values; real
  provider data may not be redistributed) and with the generated synthetic
  dataset round-tripped through SQLite.
- The server is tested through Fastify's `inject` on a temporary user database,
  including a sweep that collects every date in every read endpoint's response
  and fails if any is later than the decision point (except fields that are
  schedules known in advance, such as expirations).
- A Playwright smoke script drives the built UI through a full short game and
  the main trading workflows, and fails on any page or console error.
- A mechanic is only marked *Done* in ROADMAP.md when it has such tests.

## Running

```bash
npm test
```

```bash
npm run typecheck
```

```bash
npm run build && npm run test:e2e
```

```bash
npm run build:standalone && npm run test:e2e:standalone
```

`npm run test:e2e -- --screenshots DIR` also saves screenshots of each page.

## Coverage map

| Requirement | Tests |
|---|---|
| Buy and sell execution, costs, commissions, fees | `engine/test/accounting.test.ts` — order timing and basic accounting; `calendar-execution.test.ts` — cost model |
| Order timing and market calendars | `calendar-execution.test.ts` — NYSE calendar (holidays, observance, special closures, Easter, settlement with bank holidays, expirations); `accounting.test.ts` — next-open execution, DAY/GTD expiry |
| Market gaps and ambiguous intraday execution | `calendar-execution.test.ts` — execution policy (gap fills, limit vs spread, stop-limit resting, trailing-stop sequencing); `accounting.test.ts` — bracket stop-loss assumed first; `advanced.test.ts` — trailing stop and stop-limit through the engine |
| Liquidity limits and partial fills | `accounting.test.ts` — participation limit |
| Cash and portfolio reconciliation | `reconciliationGap` assertions across all engine suites; trial balance checks |
| Dividends, DRIP | `accounting.test.ts` — dividends; `options-futures.test.ts` — benchmark DRIP |
| Splits (forward, reverse, cash in lieu) and delistings | `accounting.test.ts`; `data.test.ts` (synthetic dataset includes all of them) |
| Short-selling P&L, borrow fees, short dividends | `margin-pit-determinism.test.ts` — short selling |
| Margin requirements, margin interest, margin calls, forced liquidation | `margin-pit-determinism.test.ts`; `advanced.test.ts` — futures margin liquidation |
| Settlement and good-faith violations | `accounting.test.ts` |
| Options pricing, expiry, exercise, assignment, levels, spreads | `options-futures.test.ts`, `advanced.test.ts` |
| Futures daily settlement and expiry | `options-futures.test.ts` |
| Benchmark calculations | `options-futures.test.ts` — buy-and-hold with DRIP, cash, T-bills, 60/40 quarterly rebalance |
| Performance metrics | `options-futures.test.ts` — returns, drawdowns, Sharpe on a known series, Sharpe withheld for near-riskless series, short-sample warnings, trade stats; `accounting.test.ts` — best/worst trades only list winners/losers; `data.test.ts` — full-year report |
| Historical information availability | `margin-pit-determinism.test.ts` — vintages, listing dates, hidden delistings, scheduled vs unscheduled events; `server.test.ts` — endpoint date sweep |
| Prevention of future data leakage | `margin-pit-determinism.test.ts` — identical state hash and previews when only future data differ; `server.test.ts` |
| Deterministic replay | `margin-pit-determinism.test.ts` — same inputs → same hash, replay from command log, snapshot round-trip and continuation; `data.test.ts` — deterministic synthetic generation |
| Saving, loading, importing, exporting | `server.test.ts` — restart reload, save-slot branching, JSON export → import verified by replay, tampered logs detected, corrupted files rejected, CSV export, fair comparison and ranking rules |
| Provider parsing | `data.test.ts` — Yahoo un-adjustment, Tiingo split factors, CSV validation, FRED CSV and ALFRED vintages (reconstructed first vintages flagged), FRED paging through 100,000+ rows and refusing truncated pages, spin-off adjustments told apart from splits, SEC XBRL facts |
| Randomised play | `random-play.test.ts` — seeded random orders (all types, cancels, amendments) on the synthetic market in cash and margin accounts, including holding through a bankruptcy, a cash takeover and a reverse split: the books reconcile to the cent every week, lots match positions, cash accounts never borrow, and the command log replays to the same hash |
| Command safety | `server.test.ts` — a repeated Play week or an order from a stale screen (`?expectWeek`) is refused with 409 and changes nothing; a failed save rolls back completely and the game is rebuilt from the log, giving the same result as a clean run |
| Real historical data (manual) | `scripts/validate-real-play.ts` on a locally built dataset: weekly reconciliation, FIFO lots, splits and dividends booked, exact replay, benchmarks. Last run: Yahoo 2019–2024 dataset, 156 weeks (DATA_SOURCES.md §2) |
| Journal immutability and predictions | `margin-pit-determinism.test.ts` |
| Mystery mode | `server.test.ts` — dates shifted, years masked, masked ids and dates accepted in requests; presenter aliases full, short and first-word names and tickers, writes embedded dates as "Year N", drops accession numbers and source URLs |
| Weekly reviews | `server.test.ts` — compact review list, single review by week (with symbols), 404 for missing weeks; `accounting.test.ts` — order descriptions, delisting events only for exposed players |
| Browser-only build | `server.test.ts` — the in-process dispatcher serves the same routes, status codes, error shapes, decoded ids and download headers as the HTTP server; `scripts/e2e-standalone.ts` — static build served under a sub-path: first visit generates the market, a game is played, survives a reload, is exported as a download and re-imported with replay verification, every page renders, and a second browser profile starts empty |
| Launcher | Checked manually: first start (install, build, start, open browser), second start while running (opens the running instance), stopping the launcher stops the server |
| UI | `scripts/e2e-smoke.ts` — new players start in Easy view; guided setup (lessons only shown for the academy); Easy/Full remembered across navigation and reloads; a full short game through every page, then workflows: amending (including a validation error) and cancelling orders, exercising a long put through the confirmation dialog and seeing it in the next review, save slot and continuing from it, export → import with verification → compare, a portfolio-manager mandate limit blocking the order, the hints toggle and the light theme option. Orders go through "Check your order"; Max and 25 % sizes are checked against hand-worked buying-power limits (391 shares at $25 with a $9.99 commission) |
| Order estimates | `accounting.test.ts` — a $25 instrument with no costs: 40 shares = $1,000.00, 140 shares = $3,500.00; with a $9.99 commission a buy of 40 = $1,009.99 and a sale of 40 = $990.01 proceeds, matching the cash actually booked; selling more than held is refused rather than turned into a short. `scripts/e2e-smoke.ts` checks the same numbers in the order panel on a flat $25 test market (`scripts/fixtures/flat-market.ts`), every share button, the zero floor, insufficient funds, empty/non-numeric/negative input, fractional-share rules, excessive sells, and that switching Easy/Full keeps the unsent order |
| Order sizing (Max, percentages), position weights, exercise preview | `order-sizing.test.ts` — Max is the largest quantity the engine accepts and one more is refused for insufficient buying power (whole and fractional shares), working orders reduce it, Max for a sale is the position less shares covering a written call (150 held, 1 call: 50), preview weights before and after (0 % → 25 %; a full sale leaves 0 % at any limit price), exercise preview (2 calls at $95 = $19,000; a put on 100 shares with 30 held sells 70 short); `review-upgrade.test.ts` — reviews saved by older versions gain their totals; `calendar-execution.test.ts` — unscheduled closures are not shown in advance |
| Selling and buying in the same week; leverage view | `same-week-funding.test.ts` — a waiting market sale of 90 × $100 adds $8,820 (less 2 %) of buying power, so 192 shares at $50 can be bought instead of 19, the sale executes first and $400 is left; limit sales are not counted; in a margin account the freed requirement is counted ($19,640); cancelling the sale removes the credit. `leverage-view.test.ts` — $15,000 bought with $10,000: $5,000 borrowed, 1.50×, margin call at $47.62, ±10 % = ±$1,500; a $5,000 short: margin call at $230.77; a $10 short uses the $5-a-share minimum (call at $15.00); a fully paid fund has no margin-call price; nothing shown for cash purchases |
| Readability | `apps/web/test/contrast.test.ts` — WCAG AA contrast of every text/background token pair in both themes (secondary text and chart labels included), plus 3:1 for form borders and the focus ring. Desktop, 720 px (200 % zoom) and phone layouts, and keyboard-only ordering, were also inspected by hand with Playwright screenshots |

## Known gaps

- Price-provider adapters other than Yahoo (Tiingo, Stooq) are tested on fixture files
  in their documented formats; they were not run against the live services in
  the development environment.
- No load tests for very large datasets.
