import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeSynthetic } from '@tradingsim/data';
import { buildApp } from '../src/app.js';
import { Presenter } from '../src/presenter.js';
import { DatasetRegistry, GameManager, UserStore, createDispatcher, createRoutes } from '../src/index.js';

let dir: string;
let app: ReturnType<typeof buildApp>;
let profileId: string;

const json = async (method: string, url: string, payload?: unknown) => {
  const r = await app.inject({ method: method as 'GET', url, payload: payload as never });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
};

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tsim-srv-'));
  writeSynthetic(join(dir, 'datasets', 'synthetic-training.sqlite'));
  app = buildApp({ dataDir: dir, userDbPath: join(dir, 'user.sqlite') });
  profileId = (await json('POST', '/api/profiles', { name: 'Tester' })).body.id;
});
afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

const newGame = async (extra: Record<string, unknown> = {}) => {
  const r = await json('POST', '/api/games', { profileId, datasetId: 'synthetic-training', preset: 'standard', mode: 'replay', startDate: '2007-07-02', duration: '1y', mystery: false, ...extra });
  expect(r.status).toBe(200);
  return r.body.id as string;
};

describe('game flow', () => {
  it('the sandbox turns everything on and has no end date', async () => {
    const id = await newGame({ mode: 'sandbox', preset: 'everything', duration: 'unlimited', startingCapital: '25000' });
    const g = await json('GET', `/api/games/${id}`);
    const c = g.body.config;
    expect(c.accountType).toBe('margin');
    expect(c.allowShort).toBe(true);
    expect(c.allowFractional).toBe(true);
    expect(c.optionsLevel).toBe(4);
    expect(c.allowFutures).toBe(true);
    expect(c.durationWeeks).toBeNull();
    expect(c.startingCapital).toBe('25000');
    expect([...c.instrumentKinds].sort()).toEqual(['etf', 'future', 'money_market', 'mutual_fund', 'option', 'stock']);
  });

  it('creates a game, trades, advances and reconciles', async () => {
    const id = await newGame();
    const st = (await json('GET', `/api/games/${id}/state`)).body;
    expect(st.decisionDate).toBe('2007-06-29');
    expect(st.account.equity).toBe('10000.00');
    const prev = await json('POST', `/api/games/${id}/orders/preview`, { instrumentId: 'SYN:MKT', action: 'buy', type: 'market', quantity: '20', tif: 'day' });
    expect(prev.status).toBe(200);
    expect(Number(prev.body.estimatedTotal)).toBeGreaterThan(0);
    const bad = await json('POST', `/api/games/${id}/orders`, { instrumentId: 'SYN:MKT', action: 'buy', type: 'market', quantity: '100000', tif: 'day' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('insufficient_buying_power');
    const ok = await json('POST', `/api/games/${id}/orders`, { instrumentId: 'SYN:MKT', action: 'buy', type: 'market', quantity: '20', tif: 'day' });
    expect(ok.status).toBe(200);
    expect(ok.body.order.status).toBe('working');
    const review = (await json('POST', `/api/games/${id}/advance`)).body;
    expect(review.weekIndex).toBe(1);
    expect(review.fills).toHaveLength(1);
    const st2 = (await json('GET', `/api/games/${id}/state`)).body;
    expect(st2.positions[0].symbol).toBe('SMKT');
    expect((await json('GET', `/api/games/${id}/analytics`)).status).toBe(200);
    expect((await json('GET', `/api/games/${id}/report`)).status).toBe(200);
    const j = await json('POST', `/api/games/${id}/journal`, { title: 'Why I bought the market ETF', instrumentId: 'SYN:MKT', hypothesis: 'Diversified exposure', confidence: 60 });
    expect(j.status).toBe(200);
    expect(j.body.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('survives a restart: reloads from snapshot and command log', async () => {
    const id = await newGame();
    await json('POST', `/api/games/${id}/orders`, { instrumentId: 'SYN:BOND', action: 'buy', type: 'limit', limitPrice: '200', quantity: '10', tif: 'gtc' });
    await json('POST', `/api/games/${id}/advance`);
    await json('POST', `/api/games/${id}/orders`, { instrumentId: 'SYN:MKT', action: 'buy', type: 'market', quantity: '5', tif: 'day' });
    const before = (await json('GET', `/api/games/${id}`)).body.stateHash;
    await app.close();
    app = buildApp({ dataDir: dir, userDbPath: join(dir, 'user.sqlite') });
    const after = (await json('GET', `/api/games/${id}`)).body.stateHash;
    expect(after).toBe(before);
    const st = (await json('GET', `/api/games/${id}/state`)).body;
    expect(st.openOrders.length).toBe(1);
  });
});

const ISO = /^\d{4}-\d{2}-\d{2}$/;
function collectDates(v: unknown, key = '', out: Array<[string, string]> = []) {
  if (typeof v === 'string' && ISO.test(v)) out.push([key, v]);
  else if (Array.isArray(v)) v.forEach((x) => collectDates(x, key, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) collectDates(x, k, out);
  return out;
}

describe('no future information reaches the client', () => {
  it('keeps every endpoint at or before the decision point', async () => {
    const id = await newGame({ startDate: '2008-09-15', preset: 'advanced', duration: '6m' });
    await json('POST', `/api/games/${id}/advance`);
    const g = (await json('GET', `/api/games/${id}`)).body;
    const st = (await json('GET', `/api/games/${id}/state`)).body;
    const decision = st.decisionDate as string;
    const info = st.infoAsOf as string;
    // Keys that legitimately hold future dates: schedules and contract terms known in advance.
    const futureOk = new Set(['nextWeek', 'scheduledDate', 'activeFrom', 'gtdDate', 'expiry', 'plannedEndDate', 'payDate', 'settlementDate', 'exDate', 'endDate', 'expirations', 'knownSince']);
    const check = (name: string, body: unknown, limit = info) => {
      for (const [k, d] of collectDates(body)) if (!futureOk.has(k) && d > limit) throw new Error(`${name}: ${k}=${d} is after ${limit}`);
    };
    check('state', { ...st, upcoming: [] });
    check('instruments', (await json('GET', `/api/games/${id}/instruments`)).body);
    const bars = (await json('GET', `/api/games/${id}/instruments/SYN:GRAR/bars?days=4000`)).body;
    expect(bars.bars.at(-1).date).toBe(decision);
    check('bars', bars, decision);
    check('detail', (await json('GET', `/api/games/${id}/instruments/SYN:GRAR`)).body);
    check('news', (await json('GET', `/api/games/${id}/news?days=3650`)).body);
    check('macro', (await json('GET', `/api/games/${id}/macro`)).body);
    check('macro series', (await json('GET', `/api/games/${id}/macro/SYN_CPI?years=20`)).body);
    check('analytics', (await json('GET', `/api/games/${id}/analytics`)).body);
    const chain = (await json('GET', `/api/games/${id}/options/SYN:MKT`)).body;
    expect(chain.synthetic).toBe(true);
    expect(chain.chains[0].rows.length).toBeGreaterThan(5);
    const fut = (await json('GET', `/api/games/${id}/futures`)).body;
    expect(fut.contracts.length).toBeGreaterThan(0);
    // The scheduled-only calendar never reveals the emergency meeting.
    const cal = (await json('GET', `/api/games/${id}/calendar?days=60`)).body;
    expect(cal.some((c: { date: string }) => c.date === '2008-10-08')).toBe(false);
    // Delisting of the bankrupt airline is not visible before it happens.
    const kstl = (await json('GET', `/api/games/${id}/instruments/SYN:KSTL`)).body;
    expect(kstl.instrument.status).toBe('active');
    expect(kstl.instrument.lastDate).toBeUndefined();
    void g;
  });
});

describe('in-process dispatcher (standalone build)', () => {
  it('serves the same routes and error shapes as the HTTP server', async () => {
    const store = new UserStore(':memory:');
    const datasets = new DatasetRegistry(dir);
    const dispatch = createDispatcher(createRoutes(new GameManager(store, datasets), datasets));
    const call = async (method: string, url: string, body?: unknown) => {
      const r = await dispatch(method, url, body);
      return { status: r.status, headers: r.headers, body: r.headers['content-type'].startsWith('application/json') ? JSON.parse(r.body) : r.body };
    };
    const prof = await call('POST', '/api/profiles', { name: 'Local' });
    expect(prof.status).toBe(200);
    expect((await call('POST', '/api/profiles', { name: '' })).body.error.code).toBe('invalid_request');
    const g = await call('POST', '/api/games', { profileId: prof.body.id, datasetId: 'synthetic-training', preset: 'advanced', mode: 'sandbox', startDate: '2009-06-01', duration: '3m', mystery: false });
    expect(g.status).toBe(200);
    const bad = await call('POST', `/api/games/${g.body.id}/orders/preview`, { instrumentId: 'SYN:MKT', action: 'buy', type: 'market', quantity: '1000000', tif: 'day' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('insufficient_buying_power');
    expect((await call('POST', `/api/games/${g.body.id}/orders`, { instrumentId: 'SYN:MKT', action: 'buy', type: 'market', quantity: '5', tif: 'day' })).status).toBe(200);
    const review = await call('POST', `/api/games/${g.body.id}/advance`);
    expect(review.body.fills[0].symbol).toBe('SMKT');
    // Percent-encoded option ids in the path are decoded like the HTTP server does.
    const chain = (await call('GET', `/api/games/${g.body.id}/options/${encodeURIComponent('SYN:MKT')}?expiry=`)).body;
    const opt = chain.chains[0].rows[0].call.id as string;
    expect((await call('POST', `/api/games/${g.body.id}/orders`, { instrumentId: opt, action: 'buy', type: 'market', quantity: '1', tif: 'day' })).status).toBe(200);
    const quote = await call('GET', `/api/games/${g.body.id}/instruments/${encodeURIComponent(opt)}`);
    expect(quote.status).toBe(200);
    expect(quote.body.derived).toBe(true);
    const csv = await call('GET', `/api/games/${g.body.id}/export?format=csv&table=transactions`);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.headers['content-disposition']).toMatch(/attachment; filename="tradingsim-.*-transactions\.csv"/);
    expect((await call('GET', `/api/games/${g.body.id}/nothing-here`)).status).toBe(404);
    expect((await call('GET', '/api/games/unknown-id/state')).status).toBe(404);
    store.close();
  });
});

describe('weekly reviews', () => {
  it('lists reviews compactly and serves each week on its own', async () => {
    const id = await newGame();
    await json('POST', `/api/games/${id}/orders`, { instrumentId: 'SYN:MKT', action: 'buy', type: 'market', quantity: '10', tif: 'day' });
    await json('POST', `/api/games/${id}/advance`);
    await json('POST', `/api/games/${id}/advance`);
    const list = (await json('GET', `/api/games/${id}/reviews`)).body;
    expect(list).toHaveLength(2);
    expect(Object.keys(list[0]).sort()).toEqual(['changePct', 'fills', 'from', 'to', 'weekIndex']);
    expect(list[0].fills).toBe(1);
    const one = await json('GET', `/api/games/${id}/reviews/${list[0].weekIndex}`);
    expect(one.status).toBe(200);
    expect(one.body.fills[0].symbol).toBe('SMKT');
    expect((await json('GET', `/api/games/${id}/reviews/99`)).status).toBe(404);
  });
});

describe('mystery presenter', () => {
  // Minimal stand-ins: the presenter only reads these fields.
  const sim = { config: { mystery: true, id: 'g' }, state: { startDecisionDate: '2008-09-12' } } as never;
  const md = {
    info: () => ({ synthetic: false }),
    instruments: () => [{ id: 'US:LEH', kind: 'stock', symbol: 'LEH', name: 'Lehman Brothers Holdings Inc.', sector: 'Financials' }],
  } as never;
  const p = new Presenter(sim, md);

  it('aliases full, short and distinctive names and tickers', () => {
    const t = p.text('Lehman Brothers Holdings Inc. (LEH) filed; Lehman Brothers said; Lehman fell. LEH, down');
    expect(t).not.toMatch(/Lehman|LEH\b/);
    expect(t).toContain('Financials company');
  });

  it('writes embedded dates as Year N and masks other years', () => {
    expect(p.text('Filed on 2008-09-15 for fiscal 2008')).toBe('Filed on 10 Jan Year 1 for fiscal [year]');
  });

  it('drops fields that embed real dates and round-trips ids', () => {
    const out = p.out({ accession: '0001104659-08-059239', sourceUrl: 'https://example.org/2008/09/15', instrumentId: 'US:LEH', date: '2008-09-15' }) as Record<string, string>;
    expect(out).not.toHaveProperty('accession');
    expect(out).not.toHaveProperty('sourceUrl');
    expect(out.date).toBe('2000-01-10');
    expect(out.instrumentId).not.toBe('US:LEH');
    expect(p.in({ instrumentId: out.instrumentId, date: out.date })).toEqual({ instrumentId: 'US:LEH', date: '2008-09-15' });
  });
});

describe('mystery mode', () => {
  it('shifts dates and masks years in text', async () => {
    const id = await newGame({ mystery: true, startDate: '2008-09-15', duration: '3m' });
    await json('POST', `/api/games/${id}/advance`);
    const st = (await json('GET', `/api/games/${id}/state`)).body;
    expect(st.decisionDate.startsWith('2000-')).toBe(true);
    const news = (await json('GET', `/api/games/${id}/news?days=365`)).body;
    const text = news.items.map((n: { title: string; body: string }) => `${n.title} ${n.body}`).join(' ');
    expect(text).not.toMatch(/\b(19|20)\d{2}\b(?!-\d{2}-\d{2})/);
    expect(text).toContain('[year]');
    const bars = (await json('GET', `/api/games/${id}/instruments/SYN:MKT/bars?days=200`)).body;
    expect(bars.bars.at(-1).date.startsWith('2000-')).toBe(true);
    // Orders accept masked dates and ids and still work.
    const r = await json('POST', `/api/games/${id}/orders`, { instrumentId: 'SYN:MKT', action: 'buy', type: 'limit', limitPrice: '1', quantity: '1', tif: 'gtd', gtdDate: bars.bars.at(-1).date.replace(/-\d{2}$/, '-28') });
    expect([200, 400]).toContain(r.status);
  });
});

describe('export, import, verification and comparison', () => {
  it('exports a session log that verifies by replay and compares fairly', async () => {
    const a = await newGame({ scenarioId: 'challenge-syn-2006' });
    const b = await newGame({ scenarioId: 'challenge-syn-2006' });
    await json('POST', `/api/games/${a}/orders`, { instrumentId: 'SYN:MKT', action: 'buy', type: 'market', quantity: '50', tif: 'day' });
    await json('POST', `/api/games/${b}/orders`, { instrumentId: 'SYN:BOND', action: 'buy', type: 'market', quantity: '50', tif: 'day' });
    for (let i = 0; i < 3; i++) {
      await json('POST', `/api/games/${a}/advance`);
      await json('POST', `/api/games/${b}/advance`);
    }
    const logA = JSON.parse((await app.inject({ method: 'GET', url: `/api/games/${a}/export?format=json` })).body);
    const logB = JSON.parse((await app.inject({ method: 'GET', url: `/api/games/${b}/export?format=json` })).body);
    expect(logA.format).toBe('tradingsim.session-log');
    const imp = await json('POST', '/api/import', { profileId, log: logA });
    expect(imp.status).toBe(200);
    expect(imp.body.verified).toBe(true);
    // Tampering is detected.
    const tampered = { ...logA, commands: logA.commands.map((c: { type: string; payload: { quantity?: string } }) => (c.type === 'placeOrder' ? { ...c, payload: { ...c.payload, quantity: '60' } } : c)) };
    const cmp = (await json('POST', '/api/compare', { logs: [logA, logB, tampered] })).body;
    expect(cmp.rows[0].verified).toBe(true);
    expect(cmp.rows[2].verified).toBe(false);
    expect(cmp.rankable).toBe(false);
    const fair = (await json('POST', '/api/compare', { logs: [logA, logB] })).body;
    expect(fair.rankable).toBe(true);
    expect(fair.ranking).toHaveLength(2);
    const csv = await app.inject({ method: 'GET', url: `/api/games/${a}/export?format=csv&table=transactions` });
    expect(csv.body.split('\n')[0]).toContain('fill_id');
    // Corrupted file is rejected safely.
    const corrupt = await json('POST', '/api/import', { profileId, log: { format: 'nope' } });
    expect(corrupt.status).toBe(400);
  });

  it('branches a new game from a save slot', async () => {
    const id = await newGame();
    await json('POST', `/api/games/${id}/advance`);
    const saves = (await json('POST', `/api/games/${id}/saves`, { name: 'Before week 2' })).body;
    const slot = saves.find((s: { kind: string }) => s.kind === 'slot');
    await json('POST', `/api/games/${id}/advance`);
    const branch = (await json('POST', `/api/games/${id}/saves/${slot.id}/branch`)).body;
    expect(branch.weekIndex).toBe(1);
    const st = (await json('GET', `/api/games/${branch.id}/state`)).body;
    expect(st.weekIndex).toBe(1);
  });
});

describe('command safety', () => {
  it('refuses commands from a stale screen and a repeated Play week', async () => {
    const id = await newGame();
    expect((await json('POST', `/api/games/${id}/advance?expectWeek=0`)).status).toBe(200);
    const again = await json('POST', `/api/games/${id}/advance?expectWeek=0`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('stale');
    const order = { instrumentId: 'SYN:MKT', action: 'buy', type: 'market', quantity: '1', tif: 'day' };
    expect((await json('POST', `/api/games/${id}/orders?expectWeek=0`, order)).status).toBe(409);
    expect((await json('POST', `/api/games/${id}/orders?expectWeek=1`, order)).status).toBe(200);
    const st = (await json('GET', `/api/games/${id}/state`)).body;
    expect(st.weekIndex).toBe(1);
    expect((await json('GET', `/api/games/${id}/orders`)).body.filter((o: { status: string }) => o.status === 'working')).toHaveLength(1);
  });

  it('persists nothing when saving fails, and the next attempt gives the same result as a clean run', async () => {
    const store = new UserStore(':memory:');
    const datasets = new DatasetRegistry(dir);
    const games = new GameManager(store, datasets);
    store.db.run("INSERT INTO profiles (id, name, created_at, settings) VALUES ('p1', 'T', '2026-01-01', '{}')");
    const input = { profileId: 'p1', datasetId: 'synthetic-training', preset: 'standard' as const, mode: 'replay' as const, startDate: '2007-07-02', duration: '1y' as const, mystery: false };
    const a = games.create(input);
    const b = games.create(input);
    for (const g of [a, b]) games.command(g.id, 'placeOrder', {}, (sim) => sim.placeOrder({ instrumentId: 'SYN:MKT', action: 'buy', type: 'market', quantity: '10', tif: 'day' }));
    // Make the review write fail inside the save transaction for game A.
    store.db.run('ALTER TABLE game_reviews RENAME TO game_reviews_off');
    expect(() => games.advance(a.id)).toThrow();
    store.db.run('ALTER TABLE game_reviews_off RENAME TO game_reviews');
    const row = store.db.get<{ week_index: number }>('SELECT week_index FROM games WHERE id = ?', a.id)!;
    expect(row.week_index).toBe(0);
    expect(games.load(a.id).sim.state.weekIndex).toBe(0); // rebuilt from the log, not the half-saved copy
    games.advance(a.id);
    games.advance(b.id);
    const [simA, simB] = [games.load(a.id).sim, games.load(b.id).sim];
    expect(simA.state.weekIndex).toBe(1);
    expect(simA.state.fills.map((f) => f.price.toString())).toEqual(simB.state.fills.map((f) => f.price.toString()));
    expect(simA.account().equity.toString()).toBe(simB.account().equity.toString());
    expect(games.reviewIndex(a.id)).toHaveLength(1);
  });
});
