# TradingSim

A historical financial market simulator and investment learning platform.
Play week by week through real market history (or a fictional training
market) with a professional brokerage-style interface: research instruments,
read the news and economic releases that were public at the time, place
realistic orders, and review how your decisions — not just your returns —
held up.

> Educational software. Nothing here is investment advice, and no real money
> is involved.

## How to play

**In your browser (no installation).** Once GitHub Pages is enabled for this
repository (Settings → Pages → Source: *GitHub Actions*), the workflow in
`.github/workflows/pages.yml` publishes the browser version at
<https://duk2k.github.io/TradingSim/> on every push. Share that link: each
player's profiles and games are saved in their own browser, nothing is sent to
a server. The browser version includes the synthetic training market only
(real market data cannot be published because of provider licences); export a
session log from Settings to back up or move a game.

**On your computer (adds real market history).** Install Node.js 22.13 or
later, then follow *Quick start* below. To build the browser version yourself:
`npm run build:standalone`, then serve `apps/web/dist-standalone/` from any
static web host.

## Quick start

Requirements: **Node.js 22.13 or later** (uses the built-in `node:sqlite`).

```bash
npm install
```

```bash
npm start
```

Open <http://127.0.0.1:5174>. A deterministic **synthetic training market**
(fictional companies, labelled synthetic everywhere) is generated on first run,
so the app works offline immediately. Create a profile, choose **New game**,
and start with the *Beginner academy*.

## Historical data

Real market data cannot be bundled because of provider licences, so you build
a dataset on your own computer. It is stored under `data/` and never
committed.

```bash
SEC_USER_AGENT="Your Name your@email.example" npm run data:fetch -- --provider yahoo --from 1998-01-02
```

- `--provider`: `yahoo` (keyless, personal use only), `tiingo` (free API key in
  `TIINGO_API_KEY`; better coverage of delisted companies), `stooq`, or `csv`
  with `--csv-dir DIR` for files from any vendor.
- `FRED_API_KEY` (free) enables economic data **as first released** with their
  real release dates; without it, revised values with estimated release dates
  are used and labelled as such.
- `SEC_USER_AGENT` is required by the SEC for fundamentals and filings.
- `--symbols AAPL,MSFT,SPY` limits the universe; `--no-fred` / `--no-sec` skip
  sources.
- Behind an HTTP proxy, run with `NODE_USE_ENV_PROXY=1` so Node's `fetch` uses
  `HTTPS_PROXY`.

Then `npm run data:validate` checks the dataset and `npm run data:info` lists
installed datasets. Coverage gaps (for example delisted companies the provider
does not carry) are recorded in the dataset and shown in the app. See
[DATA_SOURCES.md](DATA_SOURCES.md).

## Development

```bash
npm run dev        # API on :5174 and Vite UI on http://localhost:5173
```

```bash
npm test           # engine, data and server tests
```

```bash
npm run typecheck
```

```bash
npm run build && npm run test:e2e   # Playwright smoke test of the UI
```

## What is implemented

- Weekly rounds over daily data with the NYSE calendar, a strict
  point-in-time view (no look-ahead in prices, news, releases, filings or
  metadata) and deterministic, replayable simulations.
- Market, limit, stop, stop-limit and trailing-stop orders, brackets, DAY / GTC
  / GTD, partial fills, modelled spreads, slippage, commissions and fees, with a
  documented conservative policy for intraday ambiguity.
- Double-entry ledger with FIFO lots, dividends, splits, delistings and
  mergers, settlement and good-faith violations, cash interest, margin
  accounts, short selling, borrow fees, margin calls and forced liquidation.
- Synthetic (model-priced, clearly labelled) options with Greeks, exercise,
  assignment and expiry, and index futures with daily settlement.
- Benchmarks run through the same engine (S&P 500 and Nasdaq-100 total-return
  proxies, broad market, 60/40, T-bills, cash, custom).
- News feed with provenance labels, economic dashboard with vintages and yield
  curve, economic calendar, research metrics from filings available at the
  time, charts with indicators.
- Immutable journal and predictions with calibration, weekly reviews,
  performance analytics, end-of-game report with a transparent educational
  score.
- Autosave, save slots, versioned JSON session logs, CSV exports, import with
  replay verification and fair player comparison.
- Game modes: sandbox, historical replay, mystery timeline, crisis survival,
  portfolio manager, beginner academy, competitive challenge.

See [ROADMAP.md](ROADMAP.md) for status and known limitations.

## Documentation

- [PROJECT_SPEC.md](PROJECT_SPEC.md) — goals, scope and non-goals
- [ARCHITECTURE.md](ARCHITECTURE.md) — modules, point-in-time design, storage schemas, API
- [SIMULATION_RULES.md](SIMULATION_RULES.md) — the financial rules the engine implements
- [DATA_SOURCES.md](DATA_SOURCES.md) — providers, licensing, provenance and limitations
- [ROADMAP.md](ROADMAP.md) — phases, status and risks
- [TESTING.md](TESTING.md) — test strategy and coverage
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
