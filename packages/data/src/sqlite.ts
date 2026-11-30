/** Thin wrapper over node:sqlite so the rest of the code does not depend on its experimental API. */
import { DatabaseSync } from 'node:sqlite';

export type Row = Record<string, unknown>;

export class Db {
  readonly raw: DatabaseSync;
  constructor(path: string, opts: { readOnly?: boolean } = {}) {
    this.raw = new DatabaseSync(path, { readOnly: opts.readOnly ?? false });
    if (!opts.readOnly) {
      this.raw.exec('PRAGMA journal_mode = WAL;');
      this.raw.exec('PRAGMA synchronous = NORMAL;');
    }
    this.raw.exec('PRAGMA foreign_keys = ON;');
  }
  exec(sql: string) {
    this.raw.exec(sql);
  }
  all<T = Row>(sql: string, ...params: unknown[]): T[] {
    return this.raw.prepare(sql).all(...(params as never[])) as T[];
  }
  get<T = Row>(sql: string, ...params: unknown[]): T | undefined {
    return this.raw.prepare(sql).get(...(params as never[])) as T | undefined;
  }
  run(sql: string, ...params: unknown[]) {
    return this.raw.prepare(sql).run(...(params as never[]));
  }
  prepare(sql: string) {
    return this.raw.prepare(sql);
  }
  transaction<T>(fn: () => T): T {
    this.raw.exec('BEGIN');
    try {
      const r = fn();
      this.raw.exec('COMMIT');
      return r;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    }
  }
  close() {
    this.raw.close();
  }
}
