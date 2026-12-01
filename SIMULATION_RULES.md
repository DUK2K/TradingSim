# Simulation Rules

This document is the contract the engine implements. When code and this file
disagree, it is a bug. Each rule names the module that implements it and, where
it applies, the test that checks it (see TESTING.md).

## 1. Time model

- **Session**: one regular NYSE trading day. The calendar is generated from
  NYSE holiday rules plus a list of special closures (§1.1), and is checked
  against the trading days present in each dataset (`data:validate`).
- **Decision point**: after the close of the last session of a calendar week
  (normally Friday). The simulated date shown to the player is that session's
  date, "after close".
- **Round**: advancing processes every session of the next calendar week
  (Monday to Sunday). Weeks without sessions do not occur in practice; if one
  did, it would be skipped and reported.
- **Start**: the player chooses a start week. The first decision point is the
  last session before that week. **End**: after the configured number of weeks
  (3 m = 13, 6 m = 26, 1 y = 52, 3 y = 156, 5 y = 260) or when the dataset ends.
- Daily data only. Early closes are treated as normal sessions.

### 1.1 Exchange calendar (`calendar.ts`)

Holidays: New Year's Day, Martin Luther King Jr. Day (from 1998), Washington's
Birthday, Good Friday, Memorial Day, Juneteenth (from 2022), Independence Day,
Labor Day, Thanksgiving and Christmas. A Saturday holiday is observed on the
Friday before, except New Year's Day (NYSE Rule 7.2); a Sunday holiday is
observed on the Monday after. Special closures included: 1985-09-27 (Hurricane
Gloria), 1994-04-27 (Nixon funeral), 2001-09-11 to 2001-09-14, 2004-06-11
(Reagan), 2007-01-02 (Ford), 2012-10-29 and 2012-10-30 (Hurricane Sandy),
2018-12-05 (G. H. W. Bush), 2025-01-09 (Carter).

**Settlement days** additionally exclude Columbus Day and Veterans Day, when
US banks and the Fed settlement system are closed.

## 2. Information availability

A decision is taken over the weekend after the last session of a week. At a
decision point, **prices** are known through the last session's close and
**information** (news, filings, economic releases, announcements, scheduled
events) through the end of that calendar week (Sunday). While the engine
processes a session *d*, both cut-offs are *d*.

| Data | Visible at a decision point when… |
|---|---|
| Daily bars | the bar's date ≤ decision date |
| Splits, dividends | ex-date ≤ decision date (announcement dates are rarely available; if present, `announce_date` is used) |
| Delistings, mergers | effective date ≤ decision date |
| Daily market series (yields, FX, VIX, oil) | observation date ≤ decision date (observable at the close) |
| Revisable economic series (CPI, payrolls, GDP …) | the vintage's `available_date` ≤ decision date. With FRED API vintages this is the actual first-release date and the original value is shown; later revisions appear only when they were published. Without vintages, revised values are used with a **modelled publication lag** and the series is labelled accordingly. |
| Fundamentals | the filing's `filed` date ≤ decision date; a restatement replaces a value only from its own filing date |
| Filings, news, educational summaries | `available_date` ≤ decision date |
| Scheduled calendar events | `known_since` ≤ decision date. Unscheduled events (e.g. emergency FOMC meetings) are never shown in advance |
| Next week's trading days (as shown) | Weekdays minus regular exchange holidays. Unscheduled closures (11–14 Sep 2001, hurricanes, days of mourning) are not shown in advance; the week as played still skips them |
| Instrument metadata | appears after its first bar; last trading date and delisting terms are hidden until they occur |

## 3. Numbers and rounding (`decimal.ts`)

- All ledger amounts are `Decimal` values in USD, rounded to **cents with
  ROUND_HALF_UP** when posted.
- Fill prices are kept to 6 decimal places. Displayed prices use 2 decimals
  (4 below $1).
- Share quantities: whole shares by default; with fractional shares enabled, up
  to 6 decimal places, rounded **down** when computing an affordable quantity.
  Options and futures are whole contracts.
- Interest and borrow fees accrue daily (carried at 12 decimal places so sums
  stay exact) and post to cash at
  month end (rounded to cents, remainder carried), so small balances do not
  lose accruals to rounding. Accrued amounts are included in equity.
- Rates use actual/360 for money-market style accruals (cash interest, margin
  interest, borrow fees) and actual/365 for option time to expiry.

## 4. Orders and execution (`simulation.ts`, `execution.ts`)

### 4.1 Order types and time in force

| Type | Behaviour |
|---|---|
| Market | Fills at the next eligible session's open (plus costs) |
| Limit | Buy fills at or below the limit; sell at or above |
| Stop | Becomes a market order when the stop is touched |
| Stop-limit | Becomes a limit order when the stop is touched |
| Trailing stop | Stop that follows the best price by a fixed amount or percentage |
| Take-profit / stop-loss attachments | Child orders created when the parent fills; one-cancels-other |

Time in force: **DAY** (valid for the first session after submission only),
**GTC** (until filled or cancelled), **GTD** (through a chosen date). Orders
are submitted at a decision point, so the earliest execution is the open of the
next session. An order can never fill at a price from a session that had
already closed when it was placed.

Mutual-fund orders execute at the **closing NAV** of the next session (forward
pricing), with no spread or slippage.

### 4.2 Conservative policy for daily bars

A daily bar gives open (O), high (H), low (L) and close (C) but not the order
of intraday events. The rules below are deterministic and, where an assumption
is needed, choose the outcome that is worse for the player.

- The open is always the first price of the session. Gaps are filled at the
  open, not at the order price.
- **Buy limit** at P: if O ≤ P fill at O. Otherwise, if L ≤ P × (1 − h) (the
  ask reached P, *h* = modelled half-spread) fill at P. Otherwise no fill.
  Sell limits mirror this with H ≥ P × (1 + h).
- **Buy stop** at S: if O ≥ S, fill at O (gap). Otherwise if H ≥ S, fill at S.
  Sell stops mirror this: O ≤ S fills at O, otherwise L ≤ S fills at S. Stop
  fills then pay spread and slippage.
- **Stop-limit**: triggered as a stop. If triggered at the open and the open is
  already beyond the limit, it rests as a limit order for the rest of the day
  (the high/low occur after the open, so a later fill at the limit is valid).
  If triggered intraday the fill is at the stop price (after costs) but never
  worse than the limit; if the limit would be violated the order rests.
- **Trailing stop**: the stop level is first updated with the open, then checked
  against the bar, then updated with the session's best price (high for sell
  stops, low for buy stops) for the next session. Intraday highs therefore never
  tighten a stop that is evaluated on the same day.
- **Same-day ambiguity**: when both a take-profit and a stop-loss of the same
  bracket could have triggered, the stop-loss is assumed to have triggered
  first. Child orders become active the session after the parent fills, unless
  the parent filled at the open.
- A session without a bar for the instrument (halt, missing data) produces no
  fill; DAY orders expire.
- **Processing order within a session**: forced liquidations first, then
  closing orders (sell, cover), then opening orders (buy, short), each in the
  order they were placed. Cash from a same-session sale is therefore available
  to a later buy.

### 4.3 Costs (`costs.ts`)

**Half-spread** *h* depends on 20-session average dollar volume (ADV, computed
from sessions before the trade) and the minimum tick:

| ADV | Half-spread |
|---|---|
| ≥ $500 M | 1 bp |
| ≥ $50 M | 3 bp |
| ≥ $5 M | 8 bp |
| ≥ $0.5 M | 20 bp |
| lower | 50 bp |

The half-spread is never less than half a tick divided by price: $0.01 from
2001-04-09 (decimalisation), $1/16 from 1997-06-24, $1/8 before.

**Slippage** (market and stop fills only): 2 bp plus market impact of
10 bp × √(quantity / session volume).

**Liquidity**: at most 10 % of the session's volume can be filled per
instrument per session. The rest stays working (GTC/GTD) or expires (DAY).

Realism presets: *Simplified* (no spread, slippage or liquidity cap),
*Standard* (as above), *Strict* (2× spread, 2× slippage, 5 % participation).

**Commissions** (per order unless stated): Zero ($0), Flat ($4.95), Classic
($9.99), Per-share ($0.005/share, min $1.00, max 1 % of value). The default is
era-typical: Classic before 2010, Flat 2010 – 2019-10-06, Zero from 2019-10-07.
Mutual funds: $0. Options: $0.65 per contract plus the order's base commission
(the per-share preset uses a $1.00 base). Futures: $2.25 per contract per side
under every preset (exchange and clearing fees exist even at "zero-commission"
brokers). Commissions are charged once per order across partial fills.

**Regulatory fee** on sales (SEC Section 31): a flat approximation of $22.90 per
$1 M of sale proceeds in Standard and Strict realism. The real rate changes
over time; this is a documented approximation.

**Implicit costs** (spread and slippage) are recorded on each fill as
`implicitCost = |fill price − reference price| × quantity` for analytics; they
are already in the fill price and are not posted separately.

### 4.4 Buying power checks

- At submission, orders are checked against current buying power using the last
  close as the reference price plus a 2 % buffer for buys.
- At execution, if a buy would exceed available buying power (for example after
  a gap up), the quantity is reduced to the affordable amount; if nothing is
  affordable the order is rejected with reason `insufficient_buying_power`.
- Working buy orders reserve buying power.
- **Selling and buying in the same week.** In every session, sales and covers
  are processed before purchases, so a sale's proceeds can pay for a purchase
  placed in the same week. At submission, waiting **market** sales of long
  positions that execute at or before the purchase count towards buying power,
  valued against the player: the last close less 2 %, less commission and fees,
  with the margin requirement they free recomputed. Limit and stop sales are not
  counted because they may not execute. If a sale raises less than counted (a
  gap down at the open, or the sale is cancelled), the purchase is reduced or
  rejected at execution as above. Mutual-fund and money-market sales execute at
  the close, so they fund only purchases that also execute at the close.
  Settlement rules (§5) still apply to the shares bought.

## 5. Settlement

Regular-way settlement: T+3 before 2017-09-05, T+2 from 2017-09-05, T+1 from
2024-05-28, using settlement days (§1.1). Mutual funds and options settle T+1;
futures settle daily. Cash accounts track settled and unsettled cash. Buying
with unsettled proceeds is allowed; selling a position bought with unsettled
funds before those funds settle is flagged as a **good-faith violation**
(warning and counter, not a block). Margin accounts are not restricted by
settlement.

## 6. Ledger and accounting (`ledger.ts`, `simulation.ts`)

Every cash or position change is a balanced journal entry (sum of lines = 0).
Accounts:

| Account | Type |
|---|---|
| `asset:cash` | Cash (negative in a margin account = margin loan) |
| `asset:receivable:dividends` | Dividends after ex-date, before payment |
| `asset:securities:<id>` | Long positions at cost basis |
| `liability:short:<id>` | Short positions at proceeds received |
| `asset:accrued_interest`, `liability:accrued_charges` | Unposted accruals |
| `equity:contributions` | Starting capital |
| `income:realized`, `income:dividends`, `income:interest` | Income |
| `expense:commissions`, `expense:fees`, `expense:borrow`, `expense:margin_interest`, `expense:short_dividends` | Expenses |

- **Lots** are FIFO. Cost basis is the cash paid excluding commission;
  commissions are a separate expense so transaction costs are always visible.
  Realised P&L is reported gross and net of commissions.
- **Equity** = cash + receivables + accrued interest − accrued charges +
  Σ long market value − Σ short market value + option market value.
  Futures have no market value; their daily P&L is settled into cash.
- **Reconciliation invariant** (checked after every session in tests):
  equity − contributions = realised P&L + unrealised P&L + dividends +
  interest − commissions − fees − borrow fees − margin interest − short
  dividends − accrued charges + accrued interest.

## 7. Corporate actions (`simulation.ts`)

- **Splits** (including reverse splits) apply at the open on the ex-date: lot
  quantities × ratio, cost per share ÷ ratio, open order quantities and prices
  adjusted. Without fractional shares, a fractional remainder is paid as cash in
  lieu at the previous close ÷ ratio.
- **Distribution adjustments**: a provider "split" that is really a spin-off price adjustment is applied with the same split mechanics, so the holder's value is preserved. It is reported as a share adjustment for a spin-off or special distribution, because the distributed company's shares are not in the dataset (DATA_SOURCES.md §3.1).
- **Cash dividends**: holders at the previous close receive a receivable on the
  ex-date; cash is paid on the pay date. When the provider gives no pay date it
  is estimated as ex-date + 14 calendar days (next settlement day). Short
  positions are charged the same amount. Optional dividend reinvestment buys at
  the next open after payment.
- **Delistings and mergers**: on the effective date positions convert at the
  recorded terms (cash per share, shares of another instrument, or zero for a
  worthless bankruptcy). Without recorded terms, the position is settled at the
  last available close and the event is flagged as *terms unknown*. Open orders
  are cancelled.

## 8. Interest and financing (`simulation.ts`)

- **Cash interest** (optional, default off): the 3-month Treasury bill rate
  minus a configurable spread (default 0.5 %), floored at zero.
- **Margin interest**: effective federal funds rate + 2.5 % on negative cash.
- **Borrow fee**: 0.30 % per year on short market value (general collateral);
  hard-to-borrow rates are not modelled.
- **Model money-market fund**: NAV fixed at $1.00, daily yield equal to the
  3-month T-bill rate minus a 0.15 % expense ratio, distributed at the first
  session of each month. Labelled *derived* in historical datasets (its yield
  comes from the genuine T-bill series; it is not a real fund's history).
  Orders execute at $1.00 at the close.
- **Treasury exposure** is available through Treasury bill and bond ETFs (BIL,
  SHY, IEF, TLT) with their real histories. Individual synthetic bill and note
  instruments are planned (ROADMAP.md) but not implemented.

## 9. Short selling and margin (`margin.ts`)

- Shorting and leverage require a margin account.
- **Initial margin** (Reg T): 50 % of long market value; short sales require
  150 % of short market value in the account (proceeds + 50 %).
- **Maintenance** (FINRA 4210, house minimum): long 30 %; short stock at or above
  $5: greater of 30 % or $5/share; below $5: greater of 100 % or $2.50/share.
- **Buying power** = (equity − initial requirement) / 50 %, capped by the
  configured maximum gross leverage (default 2×).
- **Margin call**: checked at each close. If equity < maintenance requirement, a
  liquidation plan is built and executed at the next open: positions are closed
  in descending order of maintenance requirement (ties by instrument id) until
  the projected excess is at least 5 % of the requirement. The player sees the
  call and the liquidation in the weekly review. Positions are not frozen
  during the week because players cannot act mid-week; this is deliberately
  strict.
- Shorts cannot be opened below $1.00 per share or in mutual funds.
- A cash account whose cash turns negative (for example through option
  exercise) sells its largest long positions at the next open to restore it.
  If equity falls to zero or below, every position is closed at the next open.

## 10. Options (synthetic, `options.ts`)

Free historical option chains are not available, so options are **synthetic and
labelled as such**:

- Chains are generated each decision point for optionable underlyings:
  standard monthly expirations (third Friday; the Thursday before if Friday is a
  holiday) for the next three months plus the next two quarterly months, and
  strikes on standard increments around the spot price.
- **Pricing**: Cox–Ross–Rubinstein binomial tree (200 steps) for American
  equity options with a continuous dividend yield equal to the trailing
  12-month yield; risk-free rate from the 3-month T-bill. Greeks by finite
  differences on the same tree (Black–Scholes–Merton analytic Greeks are shown
  for European cases).
- **Implied volatility model**: at-the-money volatility = max(20-day,
  60-day realised volatility) × 1.10, blended with VIX for index ETFs when VIX
  is in the dataset; skew σ(K) = σ_ATM × (1 − 0.6 × ln(K/S)), clipped to
  [0.5, 2.5] × σ_ATM.
- **Execution**: market and limit orders only, at the session open's model
  price (underlying open), half spread = max($0.025, 3 % of premium). Limit
  orders are checked at the open only.
- **Spreads are entered leg by leg**: a short leg counts as part of a spread
  only when the covering long leg is already held. (Multi-leg orders are not
  yet supported.)
- **Exercise booking**: exercise and assignment close the option at its
  intrinsic value and trade the shares at the settlement price. Total P&L is
  identical to tax-basis booking (strike plus premium); only the split between
  option P&L and stock P&L differs.
- **Splits of the underlying** adjust the contract: strike ÷ ratio and
  multiplier × ratio, preserving value.
- **Expiry**: at the close of the expiration day, options in the money by
  $0.01 or more are exercised/assigned automatically; others expire worthless.
  Long calls/puts deliver or receive 100 shares at the strike. In a cash
  account, an ITM long option that cannot be paid for is closed at intrinsic
  value instead.
- **Early assignment**: a short call is assigned at the close before an
  ex-dividend date if the dividend exceeds its remaining extrinsic value. This
  requires the dividend's announcement date to be in the dataset (otherwise the
  engine would be using a date it could not yet know); free price sources do
  not provide declaration dates, so on most historical datasets this rule
  cannot trigger.
- **Requirements**: long options are paid in full; covered calls need the
  shares; cash-secured puts reserve strike × 100; defined-risk spreads reserve
  the maximum loss; uncovered writing (advanced level only) uses
  20 % × underlying − OTM amount + premium, minimum 10 % × underlying (calls) or
  10 % × strike (puts).

## 11. Futures (synthetic, `futures.ts`)

- Equity index futures on the S&P 500 and Nasdaq-100 indexes (multipliers $50
  and $20, tick 0.25), quarterly expirations (third Friday of Mar/Jun/Sep/Dec).
- **Price** = index × e^((r − q) × T) rounded to the tick, with r the 3-month
  T-bill rate and q the trailing dividend yield of the index proxy ETF. Labelled
  synthetic; continuous back-adjusted series are never used for execution.
- **Margin**: initial 6 % and maintenance 5 % of notional (documented
  approximation of exchange margins).
- **Daily settlement**: variation margin = (settle − previous settle) ×
  multiplier × contracts is posted to cash each session.
- **Expiry**: cash-settled at the final settlement price (the index close on
  expiration day; the real special opening quotation is not available).
- **Rolling**: closing the front contract and opening the next, as two orders.
- **Execution**: futures orders use the same daily-bar rules as stocks against a
  bar derived from the index bar (each price × the carry factor), with a
  half-tick spread and 0.5 bp slippage (none in Simplified realism) and no
  volume cap.
- Only cash-settled equity index futures are offered. Physically settled
  contracts (commodities, Treasuries) are not simulated because their
  contract-level histories are not available.

## 12. Benchmarks (`benchmarks.ts`)

Benchmarks invest 99.5 % of capital at the start (the rest covers costs) and
are passive strategies executed by the same engine with the same
starting capital, cost model, calendar and settlement rules:

- **Buy and hold** (S&P 500 TR proxy = SPY, Nasdaq-100 proxy = QQQ, broad
  market = total-market fund or ETF, custom = any instrument): a market order
  at the first session's open, dividends reinvested at the next open after
  payment, fractional shares allowed.
- **60/40**: 60 % equity proxy and 40 % aggregate bond proxy, rebalanced to
  target at the first session of each calendar quarter (sells and buys are
  placed together; buys are funded by the same-session sales, which are
  processed first).
- **Cash only**: starting capital, no interest.
- **T-bills**: starting capital accruing the 3-month T-bill rate daily.

When a proxy instrument has no data for part of the period, the benchmark is
marked unavailable for that period instead of being approximated.

## 13. Performance analytics (`analytics.ts`)

- Daily equity series (after close). Daily return
  r_t = equity_t / equity_{t−1} − 1 (no external cash flows occur mid-game, so
  time-weighted and simple returns coincide; TWR is computed by chaining).
- Annualised return = (1 + R)^(252/n) − 1, shown only when n ≥ 240 sessions (about one year);
  otherwise flagged "period too short to annualise".
- Volatility = sample standard deviation of daily returns × √252.
- Sharpe = mean(r − r_f) / sd(r − r_f) × √252 with daily r_f from the 3-month
  T-bill rate (actual/360). Sortino uses downside deviation of excess returns.
  Both are withheld (shown as "—", with a note) when the annualised volatility
  of excess returns is below 0.5 %: for cash-like series the ratio divides by
  almost nothing and says nothing about skill.
- Best and worst trades in the report list only closed trades with a gain and
  with a loss respectively, so a game without losing trades shows no worst trades.
  Calmar = annualised return / |max drawdown|, only when annualised return is shown.
- Beta and alpha against the selected benchmark by OLS on daily excess returns;
  alpha annualised. Requires at least 60 sessions.
- Trade statistics are based on **round trips** (FIFO matched closes): win rate,
  profit factor, average win/loss. Fewer than 10 closed trades is flagged as a
  small sample.
- Turnover = Σ |trade value| / 2 / average equity, annualised when meaningful.
- Concentration: Herfindahl index of position weights and largest weight.
- Attribution by sector and asset class from daily position P&L.

## 14. Journal and predictions (`journal.ts`)

- Entries are timestamped with the simulated date and sequence number and are
  immutable. A revision is a new entry referencing the original.
- A prediction records instrument, direction, optional target price or
  percentage move, horizon in weeks, confidence (50–100 %) and the reference
  price at the decision point.
- Evaluation at the horizon: **direction** (realised direction vs prediction,
  with a neutral band of ±1 % × √(horizon in weeks)), **magnitude** (absolute error of predicted vs realised
  move), **timing** (whether the target was reached within the horizon, and
  when), and **calibration** (Brier score across predictions). Decision quality
  is reported separately from outcome: did the player follow their stated exit
  plan and sizing rationale?

## 15. Mystery mode presentation

All dates sent to the browser are shifted by a whole number of weeks so the
start falls in "Year 1" (weekdays are preserved). Dates written inside text are
shifted the same way and written as "11 Jan Year 1"; other four-digit years in
text (including series units such as "index 2017=100") are replaced by
"[year]". On historical datasets stock names (full name, short name and a
distinctive first word) and tickers are replaced by neutral aliases such as
"Financials company OF2" (FIN-OF2). Fields whose values embed real dates and
cannot be shifted — SEC accession numbers, file numbers and source URLs — are
not sent at all. The shift happens on the server; the engine and saved games
use real dates.

Mystery mode prevents recognising the period from dates and names. It does not
remove the news itself: a well-known event in an educational summary (for
example a government rescue of a named institution) or the absence of a data
series that started later can still reveal the period to a reader who knows
market history. ETFs and funds keep their real names because they reveal
little on their own.

## 16. Known limitations

- Daily bars only; intraday ordering is unknown (handled by §4.2).
- Spreads, slippage and borrow fees are modelled, not historical.
- Options and futures are synthetic (§10, §11).
- Point-in-time index membership is not available from free sources; the
  universe is curated and documented in DATA_SOURCES.md.
- Taxes are not modelled.
- Multi-leg option orders, Treasury bill/note instruments, foreign-currency
  cash balances and physically settled futures are not implemented yet
  (ROADMAP.md).
