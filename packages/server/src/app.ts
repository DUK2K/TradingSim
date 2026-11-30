/** Fastify application: REST API over the game manager (ARCHITECTURE.md §8). */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import {
  DURATION_PRESETS,
  ENGINE_VERSION,
  PRESETS,
  buildReport,
  ledgerCSV,
  setSha256Implementation,
  portfolioHistoryCSV,
  statisticsCSV,
  summarize,
  transactionsCSV,
  type CommandType,
  type SessionLog,
} from '@tradingsim/engine';
import { DatasetRegistry } from './datasets.js';
import { GameError, GameManager, rulesHash, validateSessionLogShape } from './games.js';
import { Presenter } from './presenter.js';
import { accountView, analytics, barsFor, calendar, dashboard, explorer, fillView, futuresList, instrumentDetail, macro, newsFeed, optionChain, orderView, seriesDetail } from './research.js';
import { SCENARIOS } from './scenarios.js';
import { UserStore } from './store.js';

export interface AppOptions {
  dataDir: string;
  userDbPath: string;
  webDist?: string;
  logger?: boolean;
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
  preset: z.enum(['beginner', 'standard', 'realistic', 'advanced']),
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

// Same digest as the engine's portable SHA-256, computed natively (much faster for large states).
setSha256Implementation((s) => createHash('sha256').update(s).digest('hex'));

export function buildApp(opts: AppOptions) {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 64 * 1024 * 1024 });
  const datasets = new DatasetRegistry(opts.dataDir);
  const store = new UserStore(opts.userDbPath);
  const games = new GameManager(store, datasets);

  app.addHook('onClose', async () => {
    datasets.closeAll();
    store.close();
  });

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string; issues?: unknown }, _req, reply) => {
    if (err instanceof z.ZodError) return reply.status(400).send({ error: { code: 'invalid_request', message: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') } });
    if (err instanceof GameError) return reply.status(err.statusCode).send({ error: { code: err.code, message: err.message } });
    const status = err.statusCode && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 500;
    if (status === 500) app.log.error(err);
    return reply.status(status).send({ error: { code: err.code ?? 'internal', message: status === 500 ? `Internal error: ${err.message}` : err.message } });
  });

  type GameReq = FastifyRequest<{ Params: { id: string } & Record<string, string>; Querystring: Record<string, string> }>;
  const ctx = (req: GameReq) => {
    const g = games.load(req.params.id);
    return { ...g, p: new Presenter(g.sim, g.md) };
  };
  const send = (reply: FastifyReply, p: Presenter, payload: unknown) => reply.send(p.out(JSON.parse(JSON.stringify(payload))));

  app.get('/api/health', async () => ({ ok: true, engineVersion: ENGINE_VERSION }));
  app.get('/api/datasets', async () => datasets.list());
  app.get('/api/presets', async () => ({ presets: PRESETS, durations: DURATION_PRESETS, scenarios: SCENARIOS }));

  app.get('/api/profiles', async () => games.listProfiles());
  app.post('/api/profiles', async (req) => games.createProfile(z.object({ name: z.string().min(1).max(60) }).parse(req.body).name));
  app.patch('/api/profiles/:pid', async (req: FastifyRequest<{ Params: { pid: string } }>) => games.updateProfileSettings(req.params.pid, z.record(z.string(), z.unknown()).parse(req.body)));

  app.get('/api/games', async (req: FastifyRequest<{ Querystring: { profileId?: string } }>) => games.list(req.query.profileId));
  app.post('/api/games', async (req) => games.create(createGame.parse(req.body)));
  app.get('/api/games/:id', async (req: GameReq, reply) => {
    const { sim, md, p } = ctx(req);
    const s = games.summary(req.params.id);
    return send(reply, p, { ...s, config: sim.config, dataset: md.info(), startDecisionDate: sim.state.startDecisionDate, plannedEndDate: sim.state.plannedEndDate, status: sim.state.status, finishReason: sim.state.finishReason ?? null });
  });
  app.delete('/api/games/:id', async (req: GameReq) => {
    games.delete(req.params.id);
    return { ok: true };
  });

  app.get('/api/games/:id/state', async (req: GameReq, reply) => {
    const { sim, bench, md, p } = ctx(req);
    return send(reply, p, dashboard(sim, bench, md));
  });
  app.get('/api/games/:id/account', async (req: GameReq, reply) => {
    const { sim, p } = ctx(req);
    return send(reply, p, accountView(sim));
  });
  app.get('/api/games/:id/instruments', async (req: GameReq, reply) => {
    const { sim, md, p } = ctx(req);
    return send(reply, p, explorer(sim, md));
  });
  app.get('/api/games/:id/instruments/:iid', async (req: GameReq, reply) => {
    const { sim, md, p } = ctx(req);
    const id = p.unid(decodeURIComponent(req.params.iid));
    const derived = sim.state.derived[id];
    if (derived) return send(reply, p, { instrument: derived.instrument, derived: true, quote: sim.quoteDerived(id) });
    const detail = instrumentDetail(sim, md, id);
    if (!detail) throw new GameError(404, 'not_found', 'Instrument not available at this date');
    return send(reply, p, detail);
  });
  app.get('/api/games/:id/instruments/:iid/bars', async (req: GameReq, reply) => {
    const { sim, p } = ctx(req);
    const id = p.unid(decodeURIComponent(req.params.iid));
    return send(reply, p, barsFor(sim, id, Number(req.query.days ?? 730), req.query.adjust !== 'false'));
  });
  app.get('/api/games/:id/options/:iid', async (req: GameReq, reply) => {
    const { sim, p } = ctx(req);
    if (sim.config.optionsLevel === 0) throw new GameError(400, 'not_allowed', 'Options are disabled in this game');
    const chain = optionChain(sim, p.unid(decodeURIComponent(req.params.iid)), req.query.expiry ? p.undate(req.query.expiry) : undefined);
    if (!chain) throw new GameError(404, 'not_found', 'No options for this instrument');
    return send(reply, p, chain);
  });
  app.get('/api/games/:id/futures', async (req: GameReq, reply) => {
    const { sim, p } = ctx(req);
    return send(reply, p, futuresList(sim));
  });
  app.get('/api/games/:id/news', async (req: GameReq, reply) => {
    const { sim, p } = ctx(req);
    const q = req.query;
    return send(reply, p, newsFeed(sim, { days: q.days ? Number(q.days) : undefined, category: q.category, search: q.q, instrumentId: q.instrumentId ? p.unid(q.instrumentId) : undefined, provenance: q.provenance }));
  });
  app.get('/api/games/:id/macro', async (req: GameReq, reply) => {
    const { sim, p } = ctx(req);
    return send(reply, p, macro(sim));
  });
  app.get('/api/games/:id/macro/:sid', async (req: GameReq, reply) => {
    const { sim, p } = ctx(req);
    const d = seriesDetail(sim, req.params.sid, Number(req.query.years ?? 10));
    if (!d) throw new GameError(404, 'not_found', 'Series not found');
    return send(reply, p, d);
  });
  app.get('/api/games/:id/calendar', async (req: GameReq, reply) => {
    const { sim, p } = ctx(req);
    return send(reply, p, calendar(sim, Number(req.query.days ?? 30)));
  });
  app.get('/api/games/:id/orders', async (req: GameReq, reply) => {
    const { sim, p } = ctx(req);
    return send(reply, p, [...sim.state.orders].reverse().map((o) => orderView(sim, o)));
  });
  app.get('/api/games/:id/fills', async (req: GameReq, reply) => {
    const { sim, p } = ctx(req);
    return send(reply, p, [...sim.state.fills].reverse().map((f) => fillView(sim, f)));
  });
  app.get('/api/games/:id/ledger', async (req: GameReq, reply) => {
    const { sim, p } = ctx(req);
    const n = Math.min(Number(req.query.limit ?? 500), 5000);
    return send(reply, p, { entries: sim.state.ledger.entries.slice(-n).reverse(), balances: sim.state.ledger.balances, events: sim.state.events.slice(-n).reverse() });
  });
  app.get('/api/games/:id/analytics', async (req: GameReq, reply) => {
    const { sim, bench, md, p } = ctx(req);
    return send(reply, p, analytics(sim, bench, md));
  });
  app.get('/api/games/:id/report', async (req: GameReq, reply) => {
    const { sim, bench, p } = ctx(req);
    return send(reply, p, buildReport(sim, bench.results(), 'sp500'));
  });
  app.get('/api/games/:id/reviews', async (req: GameReq, reply) => {
    const { p } = ctx(req);
    return send(reply, p, games.reviewIndex(req.params.id));
  });
  app.get('/api/games/:id/reviews/:week', async (req: GameReq, reply) => {
    const { p } = ctx(req);
    return send(reply, p, games.review(req.params.id, Number(req.params.week)));
  });
  app.get('/api/games/:id/journal', async (req: GameReq, reply) => {
    const { sim, p } = ctx(req);
    return send(reply, p, { entries: sim.state.journal, predictions: sim.state.predictions });
  });

  // ---- commands ---------------------------------------------------------------
  app.post('/api/games/:id/orders/preview', async (req: GameReq, reply) => {
    const { sim, p } = ctx(req);
    const spec = p.in(orderSpec.parse(req.body));
    try {
      return send(reply, p, sim.previewOrder(spec));
    } catch (e) {
      const err = e as { code?: string; message: string; details?: unknown };
      return reply.status(400).send({ error: { code: err.code ?? 'invalid_order', message: p.text(err.message), details: err.details } });
    }
  });
  const cmd = (type: CommandType) => async (req: GameReq, reply: FastifyReply) => {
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
          return orderView(sim, sim.amendOrder(req.params.oid, p.in(z.object({ quantity: z.string().optional(), limitPrice: z.string().optional(), stopPrice: z.string().optional(), tif: z.enum(['day', 'gtc', 'gtd']).optional(), gtdDate: z.string().optional() }).parse(req.body))));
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
    });
    return send(reply, p, result);
  };
  app.post('/api/games/:id/orders', cmd('placeOrder'));
  app.delete('/api/games/:id/orders/:oid', cmd('cancelOrder'));
  app.patch('/api/games/:id/orders/:oid', cmd('amendOrder'));
  app.post('/api/games/:id/journal', cmd('journal'));
  app.post('/api/games/:id/predictions', cmd('predict'));
  app.post('/api/games/:id/exercise', cmd('exercise'));
  app.post('/api/games/:id/advance', async (req: GameReq, reply) => {
    const review = games.advance(req.params.id);
    const { p } = ctx(req);
    return send(reply, p, review);
  });

  // ---- saves, export, import, compare -------------------------------------------
  app.get('/api/games/:id/saves', async (req: GameReq, reply) => {
    const { p } = ctx(req);
    return send(reply, p, games.listSaves(req.params.id));
  });
  app.post('/api/games/:id/saves', async (req: GameReq, reply) => {
    const { p } = ctx(req);
    return send(reply, p, games.saveSlot(req.params.id, z.object({ name: z.string().max(80) }).parse(req.body).name));
  });
  app.post('/api/games/:id/saves/:sid/branch', async (req: GameReq) => games.branchFromSave(req.params.id, Number(req.params.sid)));
  app.get('/api/games/:id/export', async (req: GameReq, reply) => {
    const g = games.load(req.params.id);
    const fmt = req.query.format ?? 'json';
    const safe = g.sim.config.title.replace(/[^a-z0-9]+/gi, '-').slice(0, 40) || 'session';
    if (fmt === 'json') {
      reply.header('Content-Disposition', `attachment; filename="tradingsim-${safe}.json"`);
      return reply.type('application/json').send(JSON.stringify(games.exportLog(req.params.id), null, 1));
    }
    const table = req.query.table ?? 'transactions';
    const csv = table === 'portfolio' ? portfolioHistoryCSV(g.sim) : table === 'ledger' ? ledgerCSV(g.sim) : table === 'statistics' ? statisticsCSV(g.sim) : transactionsCSV(g.sim);
    reply.header('Content-Disposition', `attachment; filename="tradingsim-${safe}-${table}.csv"`);
    return reply.type('text/csv').send(csv);
  });
  app.post('/api/import', async (req) => {
    const body = z.object({ profileId: z.string(), log: z.unknown() }).parse(req.body);
    validateSessionLogShape(body.log);
    return games.importLog(body.log as SessionLog, body.profileId);
  });
  app.post('/api/compare', async (req) => {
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
  app.get('/api/games/:id/summary', async (req: GameReq, reply) => {
    const { sim, p } = ctx(req);
    return send(reply, p, summarize(sim));
  });

  if (opts.webDist && existsSync(opts.webDist)) {
    app.register(fastifyStatic, { root: opts.webDist, prefix: '/' });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.status(404).send({ error: { code: 'not_found', message: 'Unknown endpoint' } });
      return reply.sendFile('index.html');
    });
  }
  return app;
}

export function defaultPaths(repoRoot: string, dataDir: string) {
  return { dataDir, userDbPath: join(dataDir, 'userdata', 'userdata.sqlite'), webDist: join(repoRoot, 'apps', 'web', 'dist') };
}
