# Third-party notices

TradingSim uses the following open-source software. Each package's full
licence text ships with the package in `node_modules/<package>/LICENSE`. Every
web build also writes `third-party-licenses.txt` (the licence texts of all
packages bundled into it) next to the app, and the Settings page links to it.

| Package | Licence | Notes |
|---|---|---|
| TradingView Lightweight Charts™ (`lightweight-charts`) | Apache-2.0 | Copyright © TradingView, Inc. — <https://www.tradingview.com/>. The licence requires an attribution notice and a link to TradingView; the charts keep the `attributionLogo` link enabled and the app's Settings page shows the notice. Incorporates parts of tslib (© Microsoft Corporation, 0BSD). |
| `fancy-canvas` (dependency of Lightweight Charts) | MIT | |
| React, React DOM | MIT | © Meta Platforms, Inc. and affiliates |
| React Router | MIT | © Remix Software Inc. |
| Fastify, @fastify/static | MIT | © The Fastify Team |
| decimal.js | MIT | © Michael Mclaughlin |
| sql.js | MIT | © sql.js authors. SQLite compiled to WebAssembly; used by the browser-only build. SQLite itself is in the public domain. |
| Zod | MIT | © Colin McDonnell |
| Vite, @vitejs/plugin-react | MIT | © VoidZero Inc. and Vite contributors |
| Vitest | MIT | © Vitest contributors |
| tsx | MIT | © Hiroki Osame |
| TypeScript | Apache-2.0 | © Microsoft Corporation |

## Data

No third-party market data is distributed with TradingSim. Datasets are built
locally by each user from providers they choose, under those providers' terms
(see DATA_SOURCES.md). The FOMC meeting calendar in
`packages/data/src/curated/fomc-meetings.json` was compiled from the Federal
Reserve Board's public meeting calendars (US government work, public domain).
