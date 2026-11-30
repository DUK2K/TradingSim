/** Fastify application: serves the REST routes (routes.ts) and the built UI on Node (ARCHITECTURE.md §8). */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { setSha256Implementation } from '@tradingsim/engine';
import { DatasetRegistry } from './datasets.js';
import { GameManager } from './games.js';
import { RawReply, createRoutes, errorResponse } from './routes.js';
import { UserStore } from './store.js';

export interface AppOptions {
  dataDir: string;
  userDbPath: string;
  webDist?: string;
  logger?: boolean;
}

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

  app.setErrorHandler((err, _req, reply) => {
    const r = errorResponse(err);
    if (r.internal) app.log.error(err);
    return reply.status(r.status).send(r.body);
  });

  for (const route of createRoutes(games, datasets)) {
    app.route({
      method: route.method,
      url: route.path,
      handler: async (req, reply) => {
        const result = await route.handler({ params: (req.params ?? {}) as Record<string, string>, query: (req.query ?? {}) as Record<string, string>, body: req.body });
        if (result instanceof RawReply) {
          reply.status(result.status);
          for (const [k, v] of Object.entries(result.headers)) reply.header(k, v);
          return reply.send(result.body);
        }
        return result;
      },
    });
  }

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
