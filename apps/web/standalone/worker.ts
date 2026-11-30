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
/** `storage` is set when games cannot be saved in this browser (the reason, for a warning). */
export type WorkerResponse = { id: number; storage?: string } & DispatchResult;

const DATA_DIR = '/data';
const USER_DB = `${DATA_DIR}/userdata/userdata.sqlite`;
const USER_KEY = 'userdata.sqlite';
const DATASET_PATH = `${DATA_DIR}/datasets/${SYNTHETIC_ID}.sqlite`;
// The generated market is cached per build, so a new version regenerates it once.
const DATASET_KEY = `dataset:${SYNTHETIC_ID}:${__BUILD_ID__}`;

/** Why games cannot be saved, if they cannot (private windows may block storage; storage can fill up). */
let storageProblem: string | undefined;

async function init() {
  useSqlJs(await initSqlJs({ locateFile: () => wasmUrl }));
  let dataset: Uint8Array | undefined;
  try {
    const [user, cached] = await Promise.all([idbGet(USER_KEY), idbGet(DATASET_KEY)]);
    dataset = cached;
    if (user) vfs.set(USER_DB, user);
    if (dataset) vfs.set(DATASET_PATH, dataset);
    // Drop market caches from earlier builds.
    for (const k of await idbKeys()) if (typeof k === 'string' && k.startsWith('dataset:') && k !== DATASET_KEY) await idbDelete(k);
  } catch (e) {
    storageProblem = `This browser does not allow TradingSim to save data here (${(e as Error).message || 'storage unavailable'}). You can play, but games are lost when the page closes; export a session log to keep one.`;
  }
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
  if (storageProblem && !storageProblem.startsWith('Saving failed')) return res;
  try {
    // Save after every change before answering, so a closed tab never loses an acknowledged action.
    if (req.method !== 'GET') {
      const db = openDatabase(USER_DB);
      if (db) await idbSet(USER_KEY, db.flush());
      storageProblem = undefined;
    }
    // Cache the generated market once, so later visits start quickly (best effort).
    const market = vfs.get(DATASET_PATH);
    if (!datasetCached && market) {
      datasetCached = true;
      await idbSet(DATASET_KEY, market).catch(() => undefined);
    }
  } catch (e) {
    // The action itself succeeded; report that it could not be saved instead of failing it.
    storageProblem = `Saving failed: ${(e as Error).message || 'browser storage error'}. Your latest changes may be lost when the page closes; free up browser storage or export a session log.`;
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
    scope.postMessage({ id: req.id, ...res, storage: storageProblem });
  });
};
