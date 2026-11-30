/** Installed datasets, opened lazily. The synthetic training market is generated on first use. */
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { SqliteMarketData, SYNTHETIC_ID, datasetPaths, writeSynthetic } from '@tradingsim/data';

export class DatasetRegistry {
  private open = new Map<string, SqliteMarketData>();
  constructor(readonly dir: string) {}

  ensureSynthetic() {
    const p = join(this.dir, 'datasets', `${SYNTHETIC_ID}.sqlite`);
    if (!existsSync(p)) writeSynthetic(p);
  }

  list() {
    this.ensureSynthetic();
    const out = [];
    for (const p of datasetPaths(this.dir)) {
      try {
        const md = this.byPath(p);
        const i = md.info();
        out.push({ ...i, path: basename(p), instruments: md.instruments().length });
      } catch (e) {
        out.push({ id: basename(p, '.sqlite'), error: (e as Error).message, path: basename(p) });
      }
    }
    return out;
  }

  private byPath(p: string): SqliteMarketData {
    let md = this.open.get(p);
    if (!md) {
      md = new SqliteMarketData(p);
      this.open.set(p, md);
    }
    return md;
  }

  get(id: string): SqliteMarketData {
    if (id === SYNTHETIC_ID) this.ensureSynthetic();
    for (const p of datasetPaths(this.dir)) {
      const md = this.byPath(p);
      if (md.info().id === id) return md;
    }
    throw Object.assign(new Error(`Dataset ${id} is not installed`), { statusCode: 404, code: 'dataset_missing' });
  }

  closeAll() {
    for (const md of this.open.values()) md.close();
    this.open.clear();
  }
}
