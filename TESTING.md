# Testing

## Strategy

- The engine is tested in isolation against **small, hand-checkable fixture
  datasets** built in code (`packages/engine/test/fixtures.ts`). Expected
  values in tests are computed by hand in comments, not by calling the code
  under test.
- The data layer is tested against fixture files in each provider's format
  (not real provider data, which may not be redistributed) and against a
  generated synthetic dataset.
- The server is tested through Fastify's `inject` with an in-memory user
  database and a fixture dataset, including assertions that no endpoint
  returns data dated after the decision point.
- A Playwright smoke script drives the built UI through a short game.
- A financial mechanic is only marked *Done* in ROADMAP.md when it has tests
  with independently verifiable numbers.

## Running

```bash
npm test            # all unit and integration tests (Vitest)
npm run typecheck   # TypeScript, all packages
npm run test:e2e    # UI smoke test (requires a build and a synthetic dataset)
```
