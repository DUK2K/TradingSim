# TradingSim: Project Specification

TradingSim is a historical financial market simulation and investment learning
platform. Players manage a virtual brokerage account while historical markets
are replayed one calendar week per round. It is a learning tool: wealth is the
scoreboard, not the goal. The aim is to teach players how to read financial
information, form and test investment hypotheses, size positions, manage risk
and judge their own decision process.

This file restates the product requirements, the scope decisions made while
planning, and what is deliberately left out. Engineering details are in
[ARCHITECTURE.md](ARCHITECTURE.md), financial rules in
[SIMULATION_RULES.md](SIMULATION_RULES.md), data provenance in
[DATA_SOURCES.md](DATA_SOURCES.md), phase status in [ROADMAP.md](ROADMAP.md)
and the test strategy in [TESTING.md](TESTING.md).

## 1. Guiding principles

1. **Financial accuracy and simulation integrity come before features.** A
   smaller set of mechanics that are implemented correctly beats a larger set of
   approximate ones. No control may look functional if it does nothing.
2. **No future information.** Prices, fundamentals, news, economic releases and
   instrument metadata are exposed only once they were actually available at the
   simulated date. This is enforced structurally (see ARCHITECTURE.md §4), not
   just by convention.
3. **Honest provenance.** Every price series, news item and economic value
   carries a provenance label: *historical record*, *data-derived notice*,
   *educational summary* or *synthetic/model*. Nothing synthetic is presented as
   genuine. Missing coverage is shown as missing.
4. **Deterministic.** Identical configuration, dataset version and command
   sequence always produce identical results, so sessions can be verified by
   replay and compared fairly.
5. **Teach, don't tip.** Hints explain concepts, risks and limitations. They
   never say what to buy or sell.
6. **Local-first.** The application runs on the player's machine with no
   account server and no paid API dependency at runtime.

## 2. Core loop

Each round is one calendar week:

1. The player sees the market as it stood after the close of the last trading
   session of the previous week (the *decision point*).
2. They read news, economic releases and the economic calendar, research
   instruments and review their portfolio. None of this advances time.
3. They place, amend or cancel orders and may record journal entries and
   predictions.
4. On confirmation the engine processes every trading session of the next
   calendar week, day by day: corporate actions, order matching, fees,
   dividends, interest, borrow costs, margin checks, derivative settlement and
   expirations.
5. A weekly review summarises what happened, without hindsight about later
   weeks, and the game autosaves.

## 3. Configuration

| Setting | Default | Notes |
|---|---|---|
| Starting capital | USD 10,000 | Any positive amount |
| Start date | Chosen or random | Restricted to dates the dataset can support |
| Duration | 1 year | 3 m, 6 m, 1 y, 3 y, 5 y, unlimited (sandbox) |
| Account type | Cash | Margin account enables shorting and leverage |
| Realism | Standard | Simplified / Standard / Strict cost and liquidity models |
| Commission | Era-typical | Zero, flat per order, classic, per-share presets |
| Instruments | Stocks + ETFs + funds | Options/futures opt-in (synthetic, labelled) |
| Benchmarks | S&P 500 TR proxy, 60/40, cash | Plus Nasdaq-100 proxy, T-bills, custom |
| Hints | On | Toggle at any time |
| Mystery mode | Off | Hides dates and scenario names where practical |

Presets (Beginner, Standard, Realistic, Advanced) fill these in for players who
do not want to configure everything.

## 4. Game modes

All modes are configurations of the same engine (`SimulationConfig.mode` plus
rule sets), so new modes do not require engine changes.

- **Sandbox**: flexible capital, instruments and unlimited duration.
- **Historical replay**: a chosen or random historical period.
- **Mystery timeline**: dates shown as "Year 1, Week 12"; scenario names and
  explicit years in text are masked.
- **Crisis survival**: curated difficult periods (dot-com bust, 2008 financial
  crisis, 2020 pandemic crash, 2022 rate shock) with survival objectives.
- **Portfolio manager**: objectives and hard limits (max position weight, max
  leverage, drawdown limit, restricted instruments) that are enforced at order
  entry and reported at the end.
- **Beginner academy**: guided lessons on the synthetic training market with
  products introduced progressively.
- **Competitive challenge**: identical scenario definitions with a fixed seed;
  exported logs can be compared and verified by replay.

## 5. Scope decisions

- **Universe**: a curated, diversified US-listed universe of stocks across
  sectors and market caps (including companies that later failed, were acquired
  or underperformed, where data exists), broad, sector, bond, commodity and
  international ETFs, mutual funds, a model money-market fund and Treasury bills
  derived from published yields. The instrument registry is data-driven so the
  universe can grow without code changes.
- **Historical data is fetched by the player**, not bundled, because the
  licences of free price sources do not permit redistribution. A one-command
  fetch builds a local dataset. A deterministic **synthetic training market**
  of fictional companies is generated locally so the app, the academy and the
  tests work offline. It is labelled synthetic everywhere.
- **Derivatives are synthetic.** Free historical option chains and individual
  futures contract histories are not available, so options and futures are
  priced from genuine underlying prices, rates and volatility using documented
  models, and are labelled *Synthetic (model-priced)*.
- **No taxes**, no deposits or withdrawals during a game, no intraday trading:
  the engine works from daily bars and documents a conservative policy for
  intraday ambiguity.

## 6. Non-goals (for now)

- Real-money trading, brokerage connectivity or investment advice.
- Online accounts and global leaderboards. The architecture keeps a clean
  boundary (profiles, signed session logs) so these can be added later.
- Intraday bars, order book simulation and high-frequency mechanics.
- Tax lot optimisation and tax reporting.

## 7. Success criteria

- A player can start a game in under a minute using a preset, play a year week
  by week, and receive a correct, reconciled end-of-game report.
- Every financial mechanic marked complete in ROADMAP.md has automated tests
  with independently checkable numbers.
- Replaying any exported session log reproduces the same final state hash.
- No API endpoint returns information dated after the session's decision point
  (tested).
