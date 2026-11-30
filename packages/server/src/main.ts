import { REPO_ROOT, dataDir } from '@tradingsim/data';
import { buildApp, defaultPaths } from './app.js';

const port = Number(process.env.PORT ?? 5174);
const host = process.env.HOST ?? '127.0.0.1';
const app = buildApp({ ...defaultPaths(REPO_ROOT, dataDir()), logger: process.env.LOG === '1' });
app
  .listen({ port, host })
  .then(() => console.log(`TradingSim running at http://${host}:${port}`))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
