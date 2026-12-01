# TradingSim: development instructions

Persistent rules for anyone (human or AI) changing this repository. Details live in the linked documents; do not duplicate them here.

## Product
- A weekly, point-in-time historical market simulator for learning to invest. Money is the scoreboard; decision quality is the goal.
- Educational, not advice: hints explain concepts and risks, never what to buy or sell. No LLM-generated commentary; explanations come from simulation data and deterministic rules.
- Focus beats breadth. Finish and verify existing features before adding new ones. No leaderboards, multiplayer, extra derivatives or gamification unless the owner asks.

## Priorities (in order)
1. Financial and simulation correctness. 2. Data integrity and historical accuracy. 3. Reliability and save integrity. 4. Completeness of existing features. 5. The approved purple UI. 6. Usability and accessibility. 7. Maintainability and performance. 8. New features when justified. 9. Aesthetic refinement.

## Architecture boundaries ([ARCHITECTURE.md](ARCHITECTURE.md))
- `packages/engine`: pure TypeScript, no I/O, no wall clock, no `Math.random`. All money in `decimal.js`. Every change to cash or positions is a balanced ledger entry.
- `packages/data`: dataset format, providers, synthetic market. The engine never knows where data came from.
- `packages/server`: one route table (`routes.ts`) served by Fastify locally and by a Web Worker in the browser-only build. Every response is built as of the game's decision point.
- `apps/web`: React UI. **It never computes financial results itself**: estimates, values and allocations come from the engine via the API (`/orders/preview`, `/state`, `/account`, analytics). Formatting only.

## Financial and data rules
- [SIMULATION_RULES.md](SIMULATION_RULES.md) is the contract. Code that disagrees with it is a bug; changing a rule requires updating the document and explaining why to the owner first.
- Daily bars only: never claim to know the intraday sequence. Ambiguity is resolved against the player and documented.
- No look-ahead: read market data only through `PointInTimeView`. A value can be "in the past" and still be leaked if it was revised later; economic observations carry their availability date and whether that date or value is estimated ([DATA_SOURCES.md](DATA_SOURCES.md)).
- Label provenance honestly: historical record, data-derived notice, educational summary, synthetic/model. Revised or reconstructed data must never be described as first-release.
- Never fabricate missing values to fill a screen. Show "not available", "not applicable" or zero, and keep them distinct.
- Real market data is never committed or redistributed (`data/` is git-ignored).

## Determinism and saves
- A game = config + dataset id/version + engine version + ordered command log. Replays must reproduce the state hash exactly.
- Server commands are atomic: if anything fails, nothing is persisted and the cached game is rebuilt from the log. Commands accept `?expectWeek=N` so stale screens and repeated clicks cannot act on a week the player has not seen.
- Replay verification proves reproducibility, not fair play (a local dataset can be inspected).

## UI
- The approved visual direction is the purple design: see [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) and `design/purple-prototype.html`. Do not replace it with another aesthetic; minor layout or interaction changes need a functional reason.
- Use the design tokens in `apps/web/src/styles.css`; no scattered hex values (chart colours included).
- Easy and Full views share the same rules and data; switching must not lose an unsent order or the selected instrument.
- Every data view needs loading, empty, error and unavailable states. Respect `prefers-reduced-motion`.

## Testing (all must pass before a commit)
```bash
npm run typecheck
npm test
npm run build && npm run test:e2e
npm run build:standalone && npm run test:e2e:standalone
```
- Accounting tests end with a zero reconciliation gap. Expected numbers are worked out by hand, never copied from the code under test, and never changed to make a failing test pass.
- `scripts/validate-real-play.ts` plays a scripted game on a locally built historical dataset (manual: real data cannot be committed).
- Report only checks that actually ran.

## Repository conventions
- Branch `claude/elegant-knuth-mb7v4z`. Commit as `Nattapat Wantanasak <92514352+DUK2K@users.noreply.github.com>` (use `git -c user.name=... -c user.email=...`). No AI attribution or co-author trailers. Do not push, open pull requests or change GitHub settings without the owner's instruction.
- Record unrelated problems in [ROADMAP.md](ROADMAP.md) instead of fixing them in passing. Keep documents short and factual; do not mark untested work as done.
