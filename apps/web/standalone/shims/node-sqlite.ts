/**
 * `node:sqlite` (DatabaseSync / StatementSync subset) implemented on sql.js,
 * SQLite compiled to WebAssembly. Databases are opened from and written back
 * to the in-memory file system (vfs.ts).
 */
import type { Database, SqlJsStatic, SqlValue, Statement } from 'sql.js';
import { normalize, vfs } from '../vfs';

let SQL: SqlJsStatic | undefined;

/** Must be called (with the initialised sql.js module) before any database is opened. */
export function useSqlJs(s: SqlJsStatic) {
  SQL = s;
}

const openDatabases = new Map<string, DatabaseSync>();

/** The open, writable database at `path`, if any. */
export function openDatabase(path: string): DatabaseSync | undefined {
  return openDatabases.get(normalize(path));
}

type Param = SqlValue | boolean | bigint | undefined;
const toSql = (v: Param): SqlValue => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'bigint' ? Number(v) : v);

export class DatabaseSync {
  readonly path: string;
  readonly readOnly: boolean;
  private db: Database;
  private statements = new Map<string, Statement>();

  constructor(path: string, opts: { readOnly?: boolean } = {}) {
    if (!SQL) throw new Error('SQLite (WebAssembly) has not been initialised');
    this.path = path === ':memory:' ? path : normalize(path);
    this.readOnly = opts.readOnly ?? false;
    this.db = new SQL.Database(this.path === ':memory:' ? undefined : vfs.get(this.path));
    if (this.path !== ':memory:' && !this.readOnly) openDatabases.set(this.path, this);
  }

  exec(sql: string) {
    this.db.exec(sql);
  }

  prepare(sql: string) {
    return new StatementSync(this, sql);
  }

  /** Cached sql.js statement (sql.js statements hold WebAssembly memory until freed). */
  statement(sql: string): Statement {
    let s = this.statements.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      this.statements.set(sql, s);
    }
    return s;
  }

  changes(): number {
    return this.db.getRowsModified();
  }

  lastInsertRowid(): number {
    return Number(this.db.exec('SELECT last_insert_rowid()')[0]?.values[0]?.[0] ?? 0);
  }

  private freeStatements() {
    for (const s of this.statements.values()) s.free();
    this.statements.clear();
  }

  /** Serialise the database and store the bytes in the virtual file system. */
  flush(): Uint8Array {
    this.freeStatements(); // sql.js invalidates prepared statements on export
    const bytes = this.db.export();
    if (this.path !== ':memory:') vfs.set(this.path, bytes);
    return bytes;
  }

  close() {
    if (!this.readOnly && this.path !== ':memory:') this.flush();
    this.freeStatements();
    this.db.close();
    if (openDatabases.get(this.path) === this) openDatabases.delete(this.path);
  }
}

export class StatementSync {
  constructor(
    private readonly owner: DatabaseSync,
    private readonly sql: string,
  ) {}

  private bound(params: Param[]): Statement {
    const s = this.owner.statement(this.sql);
    s.reset();
    if (params.length) s.bind(params.map(toSql));
    return s;
  }

  all(...params: Param[]): Record<string, SqlValue>[] {
    const s = this.bound(params);
    const rows: Record<string, SqlValue>[] = [];
    try {
      while (s.step()) rows.push(s.getAsObject());
    } finally {
      s.reset();
    }
    return rows;
  }

  get(...params: Param[]): Record<string, SqlValue> | undefined {
    const s = this.bound(params);
    try {
      return s.step() ? s.getAsObject() : undefined;
    } finally {
      s.reset();
    }
  }

  run(...params: Param[]) {
    const s = this.bound(params);
    try {
      s.step();
    } finally {
      s.reset();
    }
    const owner = this.owner;
    const changes = owner.changes();
    return {
      changes,
      get lastInsertRowid() {
        return owner.lastInsertRowid();
      },
    };
  }
}

export default { DatabaseSync, StatementSync };
