# Roadmap

Status legend: **Done** (implemented and tested), **Partial** (usable, with the
listed gaps), **Planned**.

## Phase 1 — Data, clock, basic trading, accounting, persistence

- Exchange calendar, weekly clock, point-in-time view
- Dataset format, SQLite reader, synthetic training market
- Provider adapters and dataset builder
- Market, limit, stop, stop-limit orders; DAY/GTC/GTD
- Costs (spread, slippage, liquidity, commissions, fees)
- Double-entry ledger, FIFO lots, dividends, splits, delistings
- Saves, autosave, deterministic replay

## Phase 2 — Brokerage interface, charts, information, benchmarks

- Dashboard, explorer, asset detail, order ticket, portfolio
- Candlestick/line charts, volume, indicators, comparisons, trade markers
- News feed, economic calendar, macro dashboard, yield curve
- Benchmarks run through the engine

## Phase 3 — Education, journal, predictions, weekly feedback

- Glossary and contextual hints (toggleable)
- Immutable journal and predictions with evaluation
- Weekly review

## Phase 4 — More asset classes, advanced orders, shorting, margin

- Trailing stops, brackets (take-profit/stop-loss)
- Short selling, borrow fees, margin accounts, margin calls, liquidation
- Money-market fund, Treasury bills

## Phase 5 — Options and futures (synthetic)

## Phase 6 — Competitive scenarios, comparisons, reports

## Phase 7 — Validation, optimisation, refinement

## High-risk components

1. **Point-in-time correctness** across every data type (metadata leaks are as
   damaging as price leaks).
2. **Execution policy** on daily bars (gaps, stop-limit, brackets).
3. **Ledger reconciliation** under corporate actions, shorts and derivatives.
4. **Historical data quality**: un-adjusting provider prices, missing delisted
   companies, vintage availability.
5. **Synthetic derivatives** being mistaken for historical quotes (mitigated by
   labelling at every surface).
6. **Determinism** across platforms (no floats in the ledger, ordered
   iteration, seeded randomness).
