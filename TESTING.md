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
  fails on any page or console error.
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
| Performance metrics | `options-futures.test.ts` — returns, drawdowns, Sharpe on a known series, short-sample warnings, trade stats; `data.test.ts` — full-year report |
| Historical information availability | `margin-pit-determinism.test.ts` — vintages, listing dates, hidden delistings, scheduled vs unscheduled events; `server.test.ts` — endpoint date sweep |
| Prevention of future data leakage | `margin-pit-determinism.test.ts` — identical state hash and previews when only future data differ; `server.test.ts` |
| Deterministic replay | `margin-pit-determinism.test.ts` — same inputs → same hash, replay from command log, snapshot round-trip and continuation; `data.test.ts` — deterministic synthetic generation |
| Saving, loading, importing, exporting | `server.test.ts` — restart reload, save-slot branching, JSON export → import verified by replay, tampered logs detected, corrupted files rejected, CSV export, fair comparison and ranking rules |
| Provider parsing | `data.test.ts` — Yahoo un-adjustment, Tiingo split factors, CSV validation, FRED CSV and ALFRED vintages, SEC XBRL facts |
| Journal immutability and predictions | `margin-pit-determinism.test.ts` |
| Mystery mode | `server.test.ts` — dates shifted, years masked, masked ids and dates accepted in requests |
| UI | `scripts/e2e-smoke.ts` |

## Known gaps

- Price-provider adapters (Yahoo, Tiingo, Stooq) are tested on fixture files
  in their documented formats; they were not run against the live services in
  the development environment.
- No load tests for very large datasets.
