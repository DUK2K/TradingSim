# Design system

The approved visual direction is the **purple design**. The reference mockup is
`design/purple-prototype.html` (open it in a browser after `npm install`); the
implementation lives in `apps/web/src/styles.css` and `apps/web/src/components/`.
Do not replace it with another aesthetic. Layout or interaction changes need a
functional reason (see [CLAUDE.md](CLAUDE.md)).

## Tokens (`apps/web/src/styles.css`)

Components and charts use tokens only, never literal colours. Charts read them
with `getComputedStyle` (`components/charts.tsx`).

| Role | Token | Purple (default) |
| --- | --- | --- |
| Page background | `--bg` | `#1A1620` |
| Card | `--surface` | `#231E2B` |
| Raised element, input | `--surface-2`, `--surface-3` | `#2D2737`, `#352E40` |
| Divider | `--line` | `#3B3447` |
| Text, secondary text | `--text`, `--text-2` | `#F1EDF7`, `#ABA3BA` |
| Action and selection | `--accent` (text on it: `--accent-ink`) | `#C4B2F2` |
| Secondary accent | `--accent-2` | `#E3A6CF` |
| Gain, loss | `--pos`, `--neg` | `#5FD39C`, `#F27C82` |
| Warning | `--warn` | `#F2C46B` |
| Chart series | `--series-1` … `--series-5` | lilac, mauve, cyan, amber, grey |
| Chart future zone | `--chart-future` | translucent lilac |
| Chart panel, candles | `--chart-bg`, `--candle-up`, `--candle-down` | darker than a card; bright green and red |

- Green and red mean gain and loss only, and always come with a sign, arrow or
  word. Buy and sell buttons use them with dark ink (`--buy-ink`).
- A light theme is opt-in (Settings → "Light theme", class `light` on `<html>`)
  and redefines the same tokens. `apps/web/test/contrast.test.ts` checks every
  text/background pair against WCAG AA in both themes.
- Type: Onest (variable, bundled with `@fontsource-variable/onest`), tabular
  numerals for figures. Radii: cards `--radius` (20px), inner `--radius-md`,
  controls `--radius-sm`; pills and identifiers are fully rounded.

## Layout

- **Top bar**: brand, pill navigation (Full view: Overview, Markets, Portfolio,
  Options & futures when enabled, then Research, Review and More menus; Easy view:
  five plain-language pills and More), Easy/Full switch, account value, Trade,
  and the week pill (progress ring, next week's dates, Play week).
- **Bento grid** (`.bento` with `.c12/.c8/.c6/.c4`): 12 columns from 1200px,
  2 columns from 768px (dense packing so short cards pair up), 1 column on phones.
- **Phones (< 768px)**: the brand and pill bar give way to a bottom navigation;
  the order ticket is a bottom sheet; Markets shows a Buy/Sell bar.
- Breakpoints checked by `scripts/screenshots.ts`: 1920, 1440, 1280, 1024, 768,
  390 and 360 wide. The top bar must never clip (the script reports it).

## Components (`components/ui.tsx` unless noted)

- `.card` with `CardHead` (round icon + title + controls), `Seg` (segmented control
  with a sliding indicator), chips (`.chipbtn`), `Badge`, `Change` (arrow +
  signed value), `IdBadge` (circular instrument icon: a pictogram for the
  company's sector or the fund's asset class, options and futures; never a
  company logo), `DataTable`
  (sortable, keyboard-operable), `Modal`, toast.
- `OrderTicket` (`components/OrderTicket.tsx`): docked beside the chart on
  Markets from 768px, otherwise a sheet. Quick sizes (10/25/50 %, Max) come from
  the engine (`/orders/max`); "Review order" opens **Check your order** before
  anything is placed.
- Charts (`components/charts.tsx`): price chart with order, stop and average-cost
  lines, and a shaded zone for the next, unplayed week that contains no prices.

## Rules

- The UI formats numbers; it never computes financial results
  ([CLAUDE.md](CLAUDE.md)). Every estimate, value, weight and maximum shown comes
  from the API.
- Every data view has loading, empty, error and "not available" states.
- Motion is short and eased (`--ease`): controls and dialogs 0.12–0.45s,
  progress rings and gauges fill in 0.9s. All of it is disabled under
  `prefers-reduced-motion`.
- Text never gets cut off: long names wrap onto another line (no ellipsis).
- Easy and Full use the same words; Easy only hides less important panels.
- When the order panel opens beside a page on wide screens, the page slides
  left to make room; narrow pages (Report) are centred.
- The fictional practice market is stated once per game (a dismissible notice),
  not on every figure. Model-priced instruments keep their label in real-history
  games.
