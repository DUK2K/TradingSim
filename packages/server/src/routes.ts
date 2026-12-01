/**
 * REST routes (ARCHITECTURE.md §8), independent of any HTTP framework. On Node
 * they are served by Fastify (app.ts); in the standalone browser build the
 * same routes run inside a Web Worker through `createDispatcher`.
 */
import { z } from 'zod';
import {
  DURATION_PRESETS,
  ENGINE_VERSION,
  PRESETS,
  buildReport,
  ledgerCSV,
  portfolioHistoryCSV,
  statisticsCSV,
  summarize,
  transactionsCSV,
  type CommandType,
  type SessionLog,
} from '@tradingsim/engine';
import type { DatasetRegistry } from './datasets.js';
import { GameError, rulesHash, validateSessionLogShape, type GameManager } from './games.js';
import { Presenter } from './presenter.js';
import { accountView, analytics, barsFor, calendar, dashboard, explorer, fillView, futuresList, instrumentDetail, macro, newsFeed, optionChain, orderView, seriesDetail } from './research.js';
import { SCENARIOS } from './scenarios.js';

export type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export interface ApiRequest {
  params: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
}

export interface Route {
  method: Method;
  path: string;
  handler: (req: ApiRequest) => unknown;
}

/** A response with an explicit status or headers. Any other handler result is sent as JSON with status 200. */
export class RawReply {
  constructor(
    readonly status: number,
    readonly body: unknown,
    readonly headers: Record<string, string> = {},
  ) {}
}

export interface ErrorResponse {
  status: number;
  body: { error: { code: string; message: string; details?: unknown } };
  /** True for unexpected failures (worth logging). */
  internal: boolean;
}

export function errorResponse(err: unknown): ErrorResponse {
  if (err instanceof z.ZodError) return { status: 400, internal: false, body: { error: { code: 'invalid_request', message: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') } } };
  if (err instanceof GameError) return { status: err.statusCode, internal: false, body: { error: { code: err.code, message: err.message } } };
  const e = err as Error & { statusCode?: number; code?: string };
  const status = e.statusCode && e.statusCode >= 400 && e.statusCode < 600 ? e.statusCode : 500;
  return { status, internal: status === 500, body: { error: { code: e.code ?? 'internal', message: status === 500 ? `Internal error: ${e.message}` : e.message } } };
}

const orderSpec = z.object({
  instrumentId: z.string().min(1).max(200),
  action: z.enum(['buy', 'sell', 'short', 'cover']),
  type: z.enum(['market', 'limit', 'stop', 'stop_limit', 'trailing_stop']),
  quantity: z.string().max(30).optional(),
  notional: z.string().max(30).optional(),
  limitPrice: z.string().max(30).optional(),
  stopPrice: z.string().max(30).optional(),
  trail: z.object({ kind: z.enum(['amount', 'percent']), value: z.string().max(30) }).optional(),
  tif: z.enum(['day', 'gtc', 'gtd']),
  gtdDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  takeProfit: z.string().max(30).optional(),
  stopLoss: z.string().max(30).optional(),
  note: z.string().max(2000).optional(),
});

const createGame = z.object({
  profileId: z.string(),
  title: z.string().max(120).optional(),
  datasetId: z.string(),
  preset: z.enum(['beginner', 'standard', 'realistic', 'advanced', 'everything']),
  mode: z.enum(['sandbox', 'replay', 'mystery', 'crisis', 'portfolio_manager', 'academy', 'challenge']),
  startDate: z.string().optional(),
  duration: z.string(),
  startingCapital: z.string().optional(),
  mystery: z.boolean().optional(),
  scenarioId: z.string().optional(),
  customBenchmarkId: z.string().optional(),
  overrides: z
    .object({
      accountType: z.enum(['cash', 'margin']).optional(),
      allowShort: z.boolean().optional(),
      optionsLevel: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
      allowFutures: z.boolean().optional(),
      realism: z.enum(['simplified', 'standard', 'strict']).optional(),
      commission: z.enum(['era', 'zero', 'flat', 'classic', 'per_share']).optional(),
      maxLeverage: z.number().min(1).max(4).optional(),
      allowFractional: z.boolean().optional(),
      dividendReinvest: z.boolean().optional(),
      cashInterest: z.object({ enabled: z.boolean(), spreadBps: z.number().min(0).max(1000) }).optional(),
      instrumentKinds: z.array(z.enum(['stock', 'etf', 'mutual_fund', 'money_market', 'option', 'future'])).optional(),
    })
    .optional(),
});

const journalSchema = z.object({
  title: z.string().min(1).max(200),
  instrumentId: z.string().max(200).optional(),
  hypothesis: z.string().max(10_000).optional(),
  expectedDirection: z.enum(['up', 'down', 'flat']).optional(),
  priceTarget: z.number().positive().optional(),
  expectedMovePct: z.number().min(-100).max(1000).optional(),
  timeframeWeeks: z.number().int().min(1).max(520).optional(),
  confidence: z.number().min(50).max(100).optional(),
  supportingInfo: z.string().max(10_000).optional(),
  risks: z.string().max(10_000).optional(),
  exitPlan: z.string().max(10_000).optional(),
  sizingRationale: z.string().max(10_000).optional(),
  body: z.string().max(10_000).optional(),
  revises: z.string().max(40).optional(),
  linkedOrderIds: z.array(z.string().max(40)).max(50).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
});

const predictionSchema = z.object({
  instrumentId: z.string().max(200),
  direction: z.enum(['up', 'down', 'flat']),
  targetPrice: z.number().positive().optional(),
  movePct: z.number().min(-100).max(1000).optional(),
  horizonWeeks: z.number().int().min(1).max(260),
  confidence: z.number().min(50).max(100),
  rationale: z.string().max(5000).optional(),
  journalId: z.string().max(40).optional(),
});

const amendSchema = z.object({ quantity: z.string().optional(), limitPrice: z.string().optional(), stopPrice: z.string().optional(), tif: z.enum(['day', 'gtc', 'gtd']).optional(), gtdDate: z.string().optional() });

export function createRoutes(games: GameManager, datasets: DatasetRegistry): Route[] {
  const routes: Route[] = [];
  const add = (method: Method) => (path: string, handler: Route['handler']) => routes.push({ method, path, handler });
  const get = add('GET');
  const post = add('POST');
  const patch = add('PATCH');
  const del = add('DELETE');

  const ctx = (req: ApiRequest) => {
    const g = games.load(req.params.id);
    return { ...g, p: new Presenter(g.sim, g.md) };
  };
  /** Plain JSON (Decimals and dates as strings), then the mystery-mode presentation. */
  const out = (p: Presenter, payload: unknown) => p.out(JSON.parse(JSON.stringify(payload)));

  get('/api/health', () => ({ ok: true, engineVersion: ENGINE_VERSION }));
  get('/api/datasets', () => datasets.list());
  get('/api/presets', () => ({ presets: PRESETS, durations: DURATION_PRESETS, scenarios: SCENARIOS }));

  get('/api/profiles', () => games.listProfiles());
  post('/api/profiles', (req) => games.createProfile(z.object({ name: z.string().min(1).max(60) }).parse(req.body).name));
  patch('/api/profiles/:pid', (req) => games.updateProfileSettings(req.params.pid, z.record(z.string(), z.unknown()).parse(req.body)));

  get('/api/games', (req) => games.list(req.query.profileId));
  post('/api/games', (req) => games.create(createGame.parse(req.body)));
  get('/api/games/:id', (req) => {
    const { sim, md, p } = ctx(req);
    const s = games.summary(req.params.id);
    return out(p, { ...s, config: sim.config, dataset: md.info(), startDecisionDate: sim.state.startDecisionDate, plannedEndDate: sim.state.plannedEndDate, status: sim.state.status, finishReason: sim.state.finishReason ?? null, nextWeek: sim.state.status === 'active' ? sim.scheduledNextWeek() : [] });
  });
  del('/api/games/:id', (req) => {
    games.delete(req.params.id);
    return { ok: true };
  });

  get('/api/games/:id/state', (req) => {
    const { sim, bench, md, p } = ctx(req);
    return out(p, dashboard(sim, bench, md));
  });
  get('/api/games/:id/account', (req) => {
    const { sim, p } = ctx(req);
    return out(p, accountView(sim));
  });
  get('/api/games/:id/instruments', (req) => {
    const { sim, md, p } = ctx(req);
    return out(p, explorer(sim, md));
  });
  // What kind of thing each listed instrument is (for icons): no prices, so it is cheap.
  get('/api/games/:id/instrument-meta', (req) => {
    const { sim, p } = ctx(req);
    return out(p, sim.view().instruments().map((i) => ({ id: i.id, symbol: i.symbol, kind: i.kind, sector: i.sector ?? null, assetClass: i.assetClass })));
  });
  get('/api/games/:id/instruments/:iid', (req) => {
    const { sim, md, p } = ctx(req);
    const id = p.unid(decodeURIComponent(req.params.iid));
    const derived = sim.state.derived[id];
    if (derived) return out(p, { instrument: derived.instrument, derived: true, quote: sim.quoteDerived(id) });
    const detail = instrumentDetail(sim, md, id);
    if (!detail) throw new GameError(404, 'not_found', 'Instrument not available at this date');
    return out(p, detail);
  });
  get('/api/games/:id/instruments/:iid/bars', (req) => {
    const { sim, p } = ctx(req);
    const id = p.unid(decodeURIComponent(req.params.iid));
    return out(p, barsFor(sim, id, Number(req.query.days ?? 730), req.query.adjust !== 'false'));
  });
  get('/api/games/:id/options/:iid', (req) => {
    const { sim, p } = ctx(req);
    if (sim.config.optionsLevel === 0) throw new GameError(400, 'not_allowed', 'Options are disabled in this game');
    const chain = optionChain(sim, p.unid(decodeURIComponent(req.params.iid)), req.query.expiry ? p.undate(req.query.expiry) : undefined);
    if (!chain) throw new GameError(404, 'not_found', 'No options for this instrument');
    return out(p, chain);
  });
  get('/api/games/:id/futures', (req) => {
    const { sim, p } = ctx(req);
    return out(p, futuresList(sim));
  });
  get('/api/games/:id/news', (req) => {
    const { sim, p } = ctx(req);
    const q = req.query;
    return out(p, newsFeed(sim, { days: q.days ? Number(q.days) : undefined, category: q.category, search: q.q, instrumentId: q.instrumentId ? p.unid(q.instrumentId) : undefined, provenance: q.provenance }));
  });
  get('/api/games/:id/macro', (req) => {
    const { sim, p } = ctx(req);
    return out(p, macro(sim));
  });
  get('/api/games/:id/macro/:sid', (req) => {
    const { sim, p } = ctx(req);
    const d = seriesDetail(sim, req.params.sid, Number(req.query.years ?? 10));
    if (!d) throw new GameError(404, 'not_found', 'Series not found');
    return out(p, d);
  });
  get('/api/games/:id/calendar', (req) => {
    const { sim, p } = ctx(req);
    return out(p, calendar(sim, Number(req.query.days ?? 30)));
  });
  get('/api/games/:id/orders', (req) => {
    const { sim, p } = ctx(req);
    return out(p, [...sim.state.orders].reverse().map((o) => orderView(sim, o)));
  });
  get('/api/games/:id/fills', (req) => {
    const { sim, p } = ctx(req);
    return out(p, [...sim.state.fills].reverse().map((f) => fillView(sim, f)));
  });
  get('/api/games/:id/ledger', (req) => {
    const { sim, p } = ctx(req);
    const n = Math.min(Number(req.query.limit ?? 500), 5000);
    return out(p, { entries: sim.state.ledger.entries.slice(-n).reverse(), balances: sim.state.ledger.balances, events: sim.state.events.slice(-n).reverse() });
  });
  get('/api/games/:id/analytics', (req) => {
    const { sim, bench, md, p } = ctx(req);
    return out(p, analytics(sim, bench, md));
  });
  get('/api/games/:id/report', (req) => {
    const { sim, bench, p } = ctx(req);
    return out(p, buildReport(sim, bench.results(), 'sp500'));
  });
  get('/api/games/:id/reviews', (req) => {
    const { p } = ctx(req);
    return out(p, games.reviewIndex(req.params.id));
  });
  get('/api/games/:id/reviews/:week', (req) => {
    const { p } = ctx(req);
    return out(p, games.review(req.params.id, Number(req.params.week)));
  });
  get('/api/games/:id/journal', (req) => {
    const { sim, p } = ctx(req);
    return out(p, { entries: sim.state.journal, predictions: sim.state.predictions });
  });
  get('/api/games/:id/summary', (req) => {
    const { sim, p } = ctx(req);
    return out(p, summarize(sim));
  });

  // ---- commands ---------------------------------------------------------------
  post('/api/games/:id/orders/preview', (req) => {
    const { sim, p } = ctx(req);
    const spec = p.in(orderSpec.parse(req.body));
    try {
      return out(p, sim.previewOrder(spec));
    } catch (e) {
      const err = e as { code?: string; message: string; details?: unknown };
      return new RawReply(400, { error: { code: err.code ?? 'invalid_order', message: p.text(err.message), details: err.details } });
    }
  });
  /** Optional `?expectWeek=N`: refuse the command if the game is no longer at week N (stale screen, repeated click). */
  const expectWeek = (req: ApiRequest) => (req.query.expectWeek !== undefined && /^\d+$/.test(req.query.expectWeek) ? Number(req.query.expectWeek) : undefined);
  /** Largest quantity the engine would accept for this order now (drives the 10 % / 25 % / 50 % / Max buttons). */
  post('/api/games/:id/orders/max', (req) => {
    const { sim, p } = ctx(req);
    const { quantity: _q, notional: _n, ...spec } = p.in(orderSpec.parse(req.body));
    try {
      return out(p, sim.maxOrderQuantity(spec));
    } catch (e) {
      const err = e as { code?: string; message: string };
      return new RawReply(400, { error: { code: err.code ?? 'invalid_order', message: p.text(err.message) } });
    }
  });
  const cmd = (type: CommandType) => (req: ApiRequest) => {
    const { p } = ctx(req);
    const result = games.command(req.params.id, type, req.body, (sim) => {
      switch (type) {
        case 'placeOrder': {
          const r = sim.placeOrder(p.in(orderSpec.parse(req.body)));
          return { order: orderView(sim, r.order), warnings: r.warnings };
        }
        case 'cancelOrder':
          return orderView(sim, sim.cancelOrder(req.params.oid));
        case 'amendOrder':
          return orderView(sim, sim.amendOrder(req.params.oid, p.in(amendSchema.parse(req.body))));
        case 'journal':
          return sim.addJournal(p.in(journalSchema.parse(req.body)));
        case 'predict':
          return sim.addPrediction(p.in(predictionSchema.parse(req.body)));
        case 'exercise': {
          const b = p.in(z.object({ instrumentId: z.string(), quantity: z.string() }).parse(req.body));
          return sim.exercise(b.instrumentId, b.quantity);
        }
        default:
          throw new GameError(400, 'invalid', 'Unsupported command');
      }
    }, { expectWeek: expectWeek(req) });
    return out(p, result);
  };
  post('/api/games/:id/orders', cmd('placeOrder'));
  del('/api/games/:id/orders/:oid', cmd('cancelOrder'));
  patch('/api/games/:id/orders/:oid', cmd('amendOrder'));
  post('/api/games/:id/journal', cmd('journal'));
  post('/api/games/:id/predictions', cmd('predict'));
  post('/api/games/:id/exercise', cmd('exercise'));
  get('/api/games/:id/exercise/preview', (req) => {
    const { sim, p } = ctx(req);
    const q = p.in(z.object({ instrumentId: z.string(), quantity: z.string() }).parse(req.query));
    return out(p, sim.exercisePreview(q.instrumentId, q.quantity));
  });
  post('/api/games/:id/advance', (req) => {
    const review = games.advance(req.params.id, expectWeek(req));
    const { p } = ctx(req);
    return out(p, review);
  });

  // ---- saves, export, import, compare -------------------------------------------
  get('/api/games/:id/saves', (req) => {
    const { p } = ctx(req);
    return out(p, games.listSaves(req.params.id));
  });
  post('/api/games/:id/saves', (req) => {
    const { p } = ctx(req);
    return out(p, games.saveSlot(req.params.id, z.object({ name: z.string().max(80) }).parse(req.body).name));
  });
  post('/api/games/:id/saves/:sid/branch', (req) => games.branchFromSave(req.params.id, Number(req.params.sid)));
  get('/api/games/:id/export', (req) => {
    const g = games.load(req.params.id);
    const fmt = req.query.format ?? 'json';
    const safe = g.sim.config.title.replace(/[^a-z0-9]+/gi, '-').slice(0, 40) || 'session';
    if (fmt === 'json') {
      return new RawReply(200, JSON.stringify(games.exportLog(req.params.id), null, 1), { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="tradingsim-${safe}.json"` });
    }
    const table = req.query.table ?? 'transactions';
    const csv = table === 'portfolio' ? portfolioHistoryCSV(g.sim) : table === 'ledger' ? ledgerCSV(g.sim) : table === 'statistics' ? statisticsCSV(g.sim) : transactionsCSV(g.sim);
    return new RawReply(200, csv, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="tradingsim-${safe}-${table}.csv"` });
  });
  post('/api/import', (req) => {
    const body = z.object({ profileId: z.string(), log: z.unknown() }).parse(req.body);
    validateSessionLogShape(body.log);
    return games.importLog(body.log as SessionLog, body.profileId);
  });
  post('/api/compare', (req) => {
    const body = z.object({ logs: z.array(z.unknown()).max(20).optional(), gameIds: z.array(z.string()).max(20).optional() }).parse(req.body);
    const entries: Array<{ label: string; log: SessionLog; verified: boolean; reason?: string }> = [];
    for (const raw of body.logs ?? []) {
      try {
        validateSessionLogShape(raw);
        const v = games.verify(raw);
        entries.push({ label: `${raw.player?.name ?? 'Player'} — ${raw.config.title}`, log: raw, verified: v.verified, reason: v.reason });
      } catch (e) {
        entries.push({ label: 'Invalid file', log: undefined as never, verified: false, reason: (e as Error).message });
      }
    }
    for (const id of body.gameIds ?? []) {
      const log = games.exportLog(id);
      entries.push({ label: `${log.player.name ?? 'Player'} — ${log.config.title}`, log, verified: true });
    }
    const valid = entries.filter((e) => e.log);
    const hashes = new Set(valid.map((e) => rulesHash(e.log.config)));
    const rankable = valid.length > 1 && hashes.size === 1 && valid.every((e) => e.verified) && new Set(valid.map((e) => e.log.engineVersion)).size === 1;
    const rows = entries.map((e) =>
      e.log
        ? {
            label: e.label,
            verified: e.verified,
            reason: e.reason ?? null,
            rulesHash: rulesHash(e.log.config),
            dataset: e.log.dataset,
            mystery: e.log.config.mystery,
            summary: e.log.summary,
            tradingFrequency: e.log.summary.weeks > 0 ? e.log.summary.trades / e.log.summary.weeks : 0,
            equity: e.log.daily.map((d) => ({ date: d.date, equity: Number(d.equity) })),
            allocationEnd: e.log.daily.length ? { cash: Number(e.log.daily[e.log.daily.length - 1].cash), long: Number(e.log.daily[e.log.daily.length - 1].longValue), short: Number(e.log.daily[e.log.daily.length - 1].shortValue) } : null,
          }
        : { label: e.label, verified: false, reason: e.reason ?? null },
    );
    const ranking = rankable ? [...rows].filter((r) => 'summary' in r).sort((a, b) => ((b as { summary: { sharpe: number | null } }).summary.sharpe ?? -99) - ((a as { summary: { sharpe: number | null } }).summary.sharpe ?? -99)).map((r) => r.label) : null;
    return { rows, rankable, rankingNote: rankable ? 'All sessions are verified and share identical rules and dataset versions: ranked by Sharpe ratio.' : 'Sessions are compared side by side but not ranked: ranking needs two or more verified logs with identical rules, dataset and engine versions.', ranking };
  });

  return routes;
}

export interface DispatchResult {
  status: number;
  headers: Record<string, string>;
  /** Response body as sent over HTTP (JSON text for JSON responses). */
  body: string;
}

/**
 * In-process request dispatcher with the same behaviour as the HTTP server:
 * path parameters are URL-decoded, query strings parsed, results serialised
 * as JSON and errors mapped to the same `{ error: { code, message } }` shape.
 */
export function createDispatcher(routes: Route[], onInternalError?: (e: unknown) => void) {
  const compiled = routes.map((r) => {
    const keys: string[] = [];
    const re = new RegExp(`^${r.path.replace(/:([A-Za-z]+)/g, (_m, k: string) => (keys.push(k), '([^/]+)'))}$`);
    return { ...r, re, keys };
  });
  const json = (status: number, payload: unknown): DispatchResult => ({ status, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(payload) });
  return async (method: string, url: string, body?: unknown): Promise<DispatchResult> => {
    const u = new URL(url, 'http://local');
    const query = Object.fromEntries(u.searchParams);
    for (const r of compiled) {
      if (r.method !== method.toUpperCase()) continue;
      const m = r.re.exec(u.pathname);
      if (!m) continue;
      try {
        const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
        const result = await r.handler({ params, query, body });
        if (result instanceof RawReply) {
          return { status: result.status, headers: { 'content-type': 'application/json; charset=utf-8', ...result.headers }, body: typeof result.body === 'string' ? result.body : JSON.stringify(result.body) };
        }
        return json(200, result);
      } catch (e) {
        const er = errorResponse(e);
        if (er.internal) onInternalError?.(e);
        return json(er.status, er.body);
      }
    }
    return json(404, { error: { code: 'not_found', message: 'Unknown endpoint' } });
  };
}
