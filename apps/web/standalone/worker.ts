/**
 * Standalone build: the game server running inside a Web Worker. It uses the
 * same routes, game manager, presenter and engine as the Node server; SQLite
 * runs as WebAssembly (sql.js) and the user database is saved in IndexedDB
 * after every change. The synthetic training market is generated in the
 * browser on first use and cached.
 */
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import { SYNTHETIC_ID } from '@tradingsim/data';
import { DatasetRegistry } from '../../../packages/server/src/datasets';
import { GameManager } from '../../../packages/server/src/games';
import { createDispatcher, createRoutes, type DispatchResult } from '../../../packages/server/src/routes';
import { UserStore } from '../../../packages/server/src/store';
import { idbDelete, idbGet, idbKeys, idbSet } from './idb';
import { openDatabase, useSqlJs } from './shims/node-sqlite';
import { vfs } from './vfs';

// Typed with the DOM library: only the worker messaging surface is used.
const scope = self as unknown as { onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null; postMessage(message: WorkerResponse): void };

export interface WorkerRequest {
  id: number;
  method: string;
  url: string;
  body?: unknown;
}
export type WorkerResponse = { id: number } & DispatchResult;

const DATA_DIR = '/data';
const USER_DB = `${DATA_DIR}/userdata/userdata.sqlite`;
const USER_KEY = 'userdata.sqlite';
const DATASET_PATH = `${DATA_DIR}/datasets/${SYNTHETIC_ID}.sqlite`;
// The generated market is cached per build, so a new version regenerates it once.
const DATASET_KEY = `dataset:${SYNTHETIC_ID}:${__BUILD_ID__}`;

async function init() {
  useSqlJs(await initSqlJs({ locateFile: () => wasmUrl }));
  const [user, dataset] = await Promise.all([idbGet(USER_KEY), idbGet(DATASET_KEY)]);
  if (user) vfs.set(USER_DB, user);
  if (dataset) vfs.set(DATASET_PATH, dataset);
  // Drop market caches from earlier builds.
  for (const k of await idbKeys()) if (typeof k === 'string' && k.startsWith('dataset:') && k !== DATASET_KEY) await idbDelete(k);
  const store = new UserStore(USER_DB);
  const datasets = new DatasetRegistry(DATA_DIR);
  const games = new GameManager(store, datasets);
  return { dispatch: createDispatcher(createRoutes(games, datasets), (e) => console.error(e)), datasetCached: !!dataset };
}

const ready = init();
let datasetCached = false;

async function handle(req: WorkerRequest): Promise<DispatchResult> {
  const r = await ready;
  datasetCached ||= r.datasetCached;
  const res = await r.dispatch(req.method, req.url, req.body);
  // Save after every change before answering, so a closed tab never loses an acknowledged action.
  if (req.method !== 'GET') {
    const db = openDatabase(USER_DB);
    if (db) await idbSet(USER_KEY, db.flush());
  }
  // Cache the generated market once, so later visits start quickly.
  const market = vfs.get(DATASET_PATH);
  if (!datasetCached && market) {
    await idbSet(DATASET_KEY, market);
    datasetCached = true;
  }
  return res;
}

// Requests are handled one at a time, in order, like a single-threaded server.
let queue: Promise<unknown> = Promise.resolve();
scope.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  queue = queue.then(async () => {
    let res: DispatchResult;
    try {
      res = await handle(req);
    } catch (e) {
      res = { status: 500, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ error: { code: 'internal', message: `The in-browser game engine failed: ${(e as Error).message}` } }) };
    }
    scope.postMessage({ id: req.id, ...res });
  });
};
