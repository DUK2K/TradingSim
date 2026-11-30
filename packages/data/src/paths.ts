import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repository root (two levels above packages/data/src). */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export function dataDir(): string {
  return process.env.TRADINGSIM_DATA_DIR ? resolve(process.env.TRADINGSIM_DATA_DIR) : join(REPO_ROOT, 'data');
}

export function datasetPaths(dir = dataDir()): string[] {
  const d = join(dir, 'datasets');
  if (!existsSync(d)) return [];
  return readdirSync(d)
    .filter((f) => f.endsWith('.sqlite'))
    .map((f) => join(d, f));
}
