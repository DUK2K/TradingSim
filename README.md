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

### Option 1 — in a web browser (nothing to install)

Open **<https://duk2k.github.io/TradingSim/>** and share the link with anyone.
The whole simulator runs inside the page: profiles and games are saved in each
player's own browser, on that device only, and nothing is sent to a server.

- Includes the **synthetic training market** (fictional companies; each game
  says so once when it starts). Real market data cannot be published because of provider
  licences; for real market history use option 2.
- To back up a game or move it to another browser or computer, export its
  session log (Settings → *Complete session log*) and import it on the
  *Compare players* page.
- Clearing the browser's site data, or a private window, removes saved games.

The site is published by `.github/workflows/pages.yml` on every push, once
GitHub Pages is enabled for the repository (Settings → Pages → Source:
*GitHub Actions*). To host it elsewhere, run `npm run build:standalone` and
upload `apps/web/dist-standalone/` to any static web host.

### Option 2 — on your own computer (adds real market history)

1. Install **Node.js 22.13 or later** (the LTS version from
   <https://nodejs.org/>).
2. Download this repository (*Code → Download ZIP* on GitHub, then unzip it)
   or clone it.
3. Start TradingSim:
   - **Windows:** double-click `Start TradingSim.bat`.
   - **macOS:** double-click `Start TradingSim.command` (the first time,
     right-click → *Open* if macOS warns about an unidentified developer).
   - **Linux or a terminal:** run `./start.sh`, or `npm start`.

The first start installs dependencies (needs internet, about a minute); later
starts take a few seconds. TradingSim opens in your browser at
<http://127.0.0.1:5174>; keep the window that started it open while you play
and close it to stop. Games are saved in `data/userdata/` inside the folder.

Then create a profile, choose **New game**, and start with the *Beginner
academy*. To add real market history, build a dataset as described next.

## Historical data

Real market data cannot be bundled because of provider licences, so you build
a dataset on your own computer. It is stored under `data/` and never
committed.

```bash
SEC_USER_AGENT="Your Name your@email.example" npm run data:fetch -- --provider yahoo --from 1998-01-02
```

- `--provider`: `yahoo` (keyless, personal use only), `tiingo` (free API key in
  `TIINGO_API_KEY`; better coverage of delisted companies), `stooq` (currently blocked by Stooq's bot check; see DATA_SOURCES.md), or `csv`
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

```bash
npm run build:standalone && npm run test:e2e:standalone   # browser-only build
```

## What is implemented

- **Easy and Full views.** A switch at the top of every screen (and on
  phones) chooses how much is shown. Easy, the default for new players, hides
  less important panels and details behind "Show details" entries to reduce
  clutter; Full shows everything. Both use the same words and offer the same
  tools (candlesticks, every order type), and the switch never changes the
  game, its rules or your holdings. It is remembered on this device.
- **Sandbox.** One click starts a game with everything on: margin account,
  short selling, fractional shares, every options strategy and futures, your
  own starting money and no end date.
- **Sell and buy in the same week.** Proceeds of a market sale you place now
  can pay for purchases placed in the same week: sales execute first on the
  next trading day (SIMULATION_RULES §4.4).
- **Leverage at a glance.** In margin accounts and for short sales, the order
  panel shows the positions you would control against your own money,
  leverage against the limit, what a ±10 % or ±20 % move would do to the
  account, and the price at which a margin call would start.
- **Order panel with a live estimate.** As you type a number of shares or use
  the −1,000 / −100 / +100 / +1,000 buttons, the panel shows the reference
  price and its date, trade value, commission and fees, the estimated total
  (or proceeds for a sale) and the money left to spend, all from the
  simulation's own order preview. Quick sizes (10 %, 25 %, 50 %, Max) use the
  engine's own buying-power check. Nothing is ordered until you confirm it in
  "Check your order"; orders execute on the next trading day.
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
