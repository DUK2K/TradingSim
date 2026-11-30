# Architecture

## 1. Environment and technology choices

The repository started empty. The development environment provides Node.js 22
(with the built-in `node:sqlite` module), Python 3, Go and Rust. The stack:

| Concern | Choice | Reason |
|---|---|---|
| Language | TypeScript everywhere | One language for engine, server and UI; strong typing for financial types |
| Engine | Pure TypeScript package, no I/O | Testable in isolation, deterministic, reusable by benchmarks and replay |
| Financial arithmetic | `decimal.js` | Arbitrary-precision decimals with explicit rounding modes; no binary floating point in the ledger |
| Storage | SQLite through Node's built-in `node:sqlite` | Local-first, zero native build steps, one file per dataset and one for user data |
| Server | Fastify on `localhost` | Enforces point-in-time access on the server side so the browser never holds future data |
| Browser-only build | The same server code in a Web Worker, SQLite as WebAssembly (`sql.js`), IndexedDB | Lets anyone play from a static web page with no installation (§11) |
| UI | React + Vite | Fast local development, component model fits an information-dense terminal |
| Charts | TradingView Lightweight Charts (Apache-2.0) | Candlesticks, volume, crosshair, zoom/pan and markers out of the box |
| Validation | `zod` | Request validation and session-log import validation |
| Tests | Vitest; a Playwright smoke script for the UI | Fast unit/integration tests against small fixture datasets |

Node 22.13 or later is required (`node:sqlite` without a flag).

## 2. Repository layout

```
packages/
  engine/   Pure simulation core (no Node APIs, no I/O)
  data/     Dataset format, SQLite reader, provider adapters, ingestion CLI,
            synthetic training market generator, curated educational events
  server/   REST routes, game/session manager, persistence, research services;
            Fastify adapter for Node
apps/
  web/      React brokerage interface
    standalone/  Browser-only build: Web Worker server, Node module shims
scripts/    Launcher, dev runner, end-to-end tests
.github/    GitHub Pages deployment of the browser-only build
data/       Local datasets, caches and user data (git-ignored)
```

## 3. Module map

The engine is split along the lines requested in the specification:

| Module (`packages/engine/src/`) | Responsibility |
|---|---|
| `decimal.ts` | Decimal configuration, rounding conventions (money, price, quantity) |
| `dates.ts`, `calendar.ts` | ISO date arithmetic, NYSE holiday rules and special closures, trading weeks, settlement days, option expiry dates |
| `types.ts`, `config.ts` | Shared domain types; game configuration, presets and benchmark definitions |
| `market-data.ts` | `MarketData` provider interface, in-memory implementation, **point-in-time guard** |
| `costs.ts` | Spread, slippage, liquidity caps, commission schedules, regulatory fees |
| `execution.ts` | Matching an order against one daily bar under the conservative policy |
| `ledger.ts` | Double-entry journal, accounts, FIFO tax lots |
| `margin.ts` | Buying power, Reg T / FINRA 4210 style requirements, liquidation planning |
| `options.ts` | Black–Scholes–Merton, CRR binomial American pricing, Greeks, volatility model, chains, payoff analysis |
| `futures.ts` | Contract specifications and cost-of-carry pricing |
| `simulation.ts` | The `Simulation` aggregate: order entry and validation, the daily session pipeline (corporate actions, dividends, interest and borrow accruals, order matching, option exercise/assignment/expiry, futures settlement, margin checks), valuation, state hash |
| `analytics.ts` | Returns, risk, exposure, cost and trade statistics, attribution |
| `benchmarks.ts` | Passive strategies run through the same engine |
| `journal.ts` | Immutable journal entries and prediction evaluation |
| `review.ts`, `report.ts` | Weekly review and end-of-game report builders |
| `serialization.ts`, `session-log.ts` | Snapshot (de)serialisation, canonical JSON, SHA-256 hashing, versioned session logs, CSV exports |

Server modules (`packages/server/src/`): `app.ts` (routes and validation),
`games.ts` (game lifecycle, command log, saves, import/verify), `research.ts`
(point-in-time research payloads), `presenter.ts` (mystery-mode masking),
`scenarios.ts` (modes and lessons), `store.ts` (user database),
`datasets.ts` (dataset registry).

Data modules (`packages/data/src/`): `schema.ts`, `writer.ts`,
`sqlite-market-data.ts`, `synthetic.ts`, `builder.ts`, `providers/*`,
`derived-news.ts`, `fundamentals.ts` (point-in-time research metrics),
`curated/` (educational summaries and the FOMC calendar), `validate.ts`,
`cli.ts`.

The data package implements the engine's `MarketData` interface on top of a
SQLite dataset, so the engine never knows where data comes from.

## 4. Point-in-time enforcement

Look-ahead bias is prevented in three layers:

1. **Engine processing** reads market data only through
   `PointInTimeView(marketData, asOf)`. While the engine processes session *d*
   the view's `asOf` is *d*; any request for later bars, corporate actions,
   series observations, events or fundamentals throws `LookAheadError`. Tests
   assert this.
2. **Instrument metadata** is filtered through the same view: instruments appear
   only once their first bar exists; `lastDate`, delisting information and
   terminal corporate actions are removed until they occur.
3. **The server** builds every response from a view whose `asOf` is the game's
   current decision point. The browser therefore never receives future data,
   which also makes mystery mode meaningful (dates are masked server-side).

Availability rules per data type are specified in SIMULATION_RULES.md §2.

## 5. Determinism and event sourcing

A game is fully described by `(SimulationConfig, dataset id + version, engine
version, ordered command log)`. Commands are `placeOrder`, `cancelOrder`,
`amendOrder`, `journal`, `predict`, `exercise` and `advance`. The engine:

- never reads wall-clock time or `Math.random` (a seeded PRNG is used where
  randomness is needed, e.g. random start dates or synthetic data);
- iterates collections in a defined order (order sequence numbers, sorted
  instrument ids);
- uses decimal arithmetic for all cash, cost basis and P&L.

After every command and every session the engine can produce a **state hash**
(SHA-256 of canonical JSON of the state). Saves store both a snapshot (for fast
loading) and the command log (for verification). Importing a session log
replays it against the local dataset and compares hashes; competitive rankings
only use verified logs with identical rules and dataset versions.

## 6. Daily session pipeline

`Simulation.advanceWeek()` calls `processSession(d)` for each trading session in
the next calendar week. Each session runs the same fixed sequence:

1. Activate the point-in-time view for *d*.
2. **Pre-open**: corporate actions with ex/effective date *d* (splits adjust
   lots and open orders; dividends create receivables; delistings and mergers
   convert positions), dividend payments due, settlement of pending trades.
3. **Open**: forced liquidations queued at the prior close, then working orders
   in sequence-number order (market and mutual-fund orders are handled by their
   own price rules; see SIMULATION_RULES.md §4).
4. **Intraday**: stop/limit/trailing triggers evaluated against the bar under
   the conservative policy; liquidity caps applied.
5. **Close**: mark to market, futures variation margin, option expiry and
   assignment, interest and borrow accruals (month-end posting), margin check,
   order expiry, daily snapshot for analytics.

## 7. Storage schemas

### 7.1 Dataset (`data/datasets/<id>.sqlite`, read-only at runtime)

| Table | Key columns |
|---|---|
| `meta` | `key`, `value` (dataset id/version, schema version, provenance, coverage notes, build log) |
| `sessions` | `date` – the trading calendar used by this dataset |
| `instruments` | `id`, `symbol`, `name`, `kind`, `asset_class`, `sector`, `industry`, `country`, `currency`, `exchange`, `first_date`, `last_date`, `expense_ratio`, `provenance`, `source`, `tradable`, `shortable`, `optionable`, `attrs` (JSON) |
| `bars` | `(instrument_id, date)` → `open`, `high`, `low`, `close`, `volume` – **as-traded, unadjusted** prices |
| `corporate_actions` | `id`, `instrument_id`, `type` (`split`, `cash_dividend`, `delisting`, `merger_cash`, `merger_stock`), `ex_date`, `pay_date`, `announce_date`, `ratio_from`, `ratio_to`, `amount`, `target_instrument_id`, `details`, `source` |
| `series` | `id`, `name`, `category`, `units`, `frequency`, `source`, `provenance`, `vintage_mode`, `description` |
| `series_observations` | `(series_id, period, available_date)` → `value` – one row per vintage |
| `events` | `id`, `available_date`, `event_date`, `category`, `title`, `body`, `provenance`, `source_name`, `source_url`, `importance`, `instruments` (JSON), `tags` (JSON), `perspectives` (JSON) |
| `calendar_events` | `id`, `scheduled_date`, `known_since`, `type`, `title`, `series_id`, `instrument_id` |
| `fundamentals` | `instrument_id`, `concept`, `period_start`, `period_end`, `fiscal_year`, `fiscal_period`, `form`, `value`, `unit`, `filed_date`, `accession` |
| `filings` | `instrument_id`, `filed_date`, `form`, `items`, `description`, `accession`, `report_date` |

### 7.2 User data (`data/userdata/userdata.sqlite`)

| Table | Purpose |
|---|---|
| `profiles` | Local player profiles and preferences (theme, hints) |
| `games` | One row per game: config JSON, dataset and engine versions, current decision date, status, latest state hash |
| `game_commands` | Append-only command log `(game_id, seq)` with simulated date and payload |
| `game_snapshots` | Autosave and named save slots: serialised engine state, hash, command count |

Journal entries and predictions are engine state created by commands, so they
are append-only and hash-protected like everything else.

## 8. Server API (summary)

All game endpoints are scoped to a game and answer as of its decision point.

| Method and path | Purpose |
|---|---|
| `GET /api/datasets` | Installed datasets and coverage |
| `GET/POST /api/profiles` | Local profiles |
| `GET /api/health`, `GET /api/presets` | Server check; game presets, durations and scenarios |
| `GET/POST /api/games`, `GET/DELETE /api/games/:id` | List, create (from preset or config), load, delete |
| `GET /api/games/:id/state` | Account, positions, orders, date, market overview |
| `POST /api/games/:id/orders/preview`, `POST /api/games/:id/orders` | Order preview (costs, buying-power impact, warnings) and submission |
| `PATCH/DELETE /api/games/:id/orders/:orderId` | Amend or cancel |
| `POST /api/games/:id/advance` | Process the next week, autosave, return the weekly review |
| `GET /api/games/:id/reviews`, `GET /api/games/:id/reviews/:week` | Compact list of weekly reviews (week, dates, change, fills); one full review |
| `POST /api/games/:id/exercise` | Early exercise of a long American option, processed at the next open |
| `GET /api/games/:id/instruments[/:iid[/bars]]` | Explorer, detail metrics, bars (point-in-time) |
| `GET /api/games/:id/news`, `/macro`, `/calendar` | Information system |
| `GET /api/games/:id/analytics`, `/benchmarks`, `/report` | Performance |
| `GET/POST /api/games/:id/journal`, `/predictions` | Journal and predictions |
| `GET/POST /api/games/:id/saves`, `POST .../saves/:slot/load` | Save slots |
| `GET /api/games/:id/export?format=json|csv&table=` | Session log and CSV exports |
| `POST /api/import`, `POST /api/compare` | Import and verify logs; compare players |

## 9. Error handling

- Engine errors are typed (`ValidationError`, `LookAheadError`,
  `InsufficientFundsError`, `DataUnavailableError`) and surfaced to the UI with
  the reason and, where relevant, the rule that was applied.
- The server validates every request body and returns `{ error: { code,
  message, details } }`.
- The UI has explicit loading, empty and error states for every data view.
- Imports are validated against the session-log schema version; incompatible or
  corrupted files are rejected without touching existing games.

## 10. Extensibility

- **Instruments** are data-driven: a kind (stock, ETF, fund, money market,
  index, option, future) determines its pricing source, multiplier, margin
  treatment and settlement cycle. Synthetic options and futures are created on
  demand from their identifiers and share the ledger's position and lot logic.
- **Data providers** implement `PriceProvider`, `SeriesProvider` or
  `FundamentalsProvider`; the dataset builder is provider-agnostic.
- **Game modes** are configuration plus optional rule checks.
- **Online play** can be added by uploading verified session logs; profiles
  already have stable ids and the log format is versioned.

## 11. Ways to run

| | Local app (`npm start`, start files) | Browser-only build (`npm run build:standalone`) |
|---|---|---|
| Where the server code runs | Node.js process (Fastify) on `127.0.0.1` | Web Worker inside the page |
| SQLite | `node:sqlite` | `sql.js` (WebAssembly) through a `node:sqlite`-compatible shim |
| User data | `data/userdata/userdata.sqlite` | IndexedDB of the browser, saved after every change |
| Datasets | Synthetic, plus historical datasets built locally | Synthetic only, generated in the browser and cached per build |
| Hosting | The player's computer | Any static host; GitHub Pages via `.github/workflows/pages.yml` |

Both use the same route table (`packages/server/src/routes.ts`): Fastify
serves it over HTTP, and `createDispatcher` serves it in-process in the
worker with identical parameter decoding, JSON serialisation and error shapes.
The UI talks to either through one `transport` function chosen at build time
(`@transport` alias in `apps/web/vite.config.ts`). For the worker, Vite
aliases `node:sqlite`, `node:fs`, `node:path`, `node:url` and `node:crypto`
to small shims in `apps/web/standalone/shims/` backed by an in-memory file
map, so the dataset registry, dataset writer and user store run unchanged.
The worker handles requests one at a time and saves the user database to
IndexedDB before answering any change; if the browser refuses storage, play
continues with a warning that games will not be kept.

The point-in-time guarantee is unchanged in the browser-only build in terms
of what the interface shows: the engine still answers every request as of
the decision point. The synthetic dataset itself, however, is in the page's
memory, so a player using developer tools could read future synthetic prices;
this matters only for competitive play, which relies on replay-verified
session logs rather than on hiding data.

