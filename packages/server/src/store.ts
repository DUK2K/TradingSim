/** Local user data: profiles, games, command logs, snapshots and reviews (ARCHITECTURE.md §7.2). */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Db } from '@tradingsim/data';

const DDL = `
CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL, settings TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, title TEXT NOT NULL, mode TEXT NOT NULL,
  dataset_id TEXT NOT NULL, dataset_version TEXT NOT NULL, engine_version TEXT NOT NULL,
  config TEXT NOT NULL, status TEXT NOT NULL, decision_date TEXT NOT NULL, week_index INTEGER NOT NULL,
  state_hash TEXT NOT NULL, command_count INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  imported INTEGER NOT NULL DEFAULT 0, verified INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS game_commands (
  game_id TEXT NOT NULL, seq INTEGER NOT NULL, sim_date TEXT NOT NULL, week_index INTEGER NOT NULL,
  type TEXT NOT NULL, payload TEXT NOT NULL, issued_at TEXT NOT NULL, PRIMARY KEY (game_id, seq)
);
CREATE TABLE IF NOT EXISTS game_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, game_id TEXT NOT NULL, kind TEXT NOT NULL, slot_name TEXT,
  created_at TEXT NOT NULL, sim_date TEXT NOT NULL, week_index INTEGER NOT NULL,
  state TEXT NOT NULL, bench TEXT NOT NULL, state_hash TEXT NOT NULL, command_count INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS snap_game ON game_snapshots (game_id, kind);
CREATE TABLE IF NOT EXISTS game_reviews (game_id TEXT NOT NULL, week_index INTEGER NOT NULL, review TEXT NOT NULL, PRIMARY KEY (game_id, week_index));
`;

export interface GameRow {
  id: string;
  profile_id: string;
  title: string;
  mode: string;
  dataset_id: string;
  dataset_version: string;
  engine_version: string;
  config: string;
  status: string;
  decision_date: string;
  week_index: number;
  state_hash: string;
  command_count: number;
  created_at: string;
  updated_at: string;
  imported: number;
  verified: number;
}

export interface SnapshotRow {
  id: number;
  game_id: string;
  kind: string;
  slot_name: string | null;
  created_at: string;
  sim_date: string;
  week_index: number;
  state: string;
  bench: string;
  state_hash: string;
  command_count: number;
}

export class UserStore {
  readonly db: Db;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new Db(path);
    this.db.exec(DDL);
  }
  close() {
    this.db.close();
  }
}
