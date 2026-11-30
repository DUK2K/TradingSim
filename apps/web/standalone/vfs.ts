/**
 * In-memory file system for the standalone build. SQLite databases live in
 * memory (sql.js); this map holds their bytes by path so the Node-oriented
 * code (dataset registry, writer, user store) works unchanged. Persistence to
 * IndexedDB is handled by the worker.
 */
export const vfs = new Map<string, Uint8Array>();

export function normalize(p: string): string {
  const parts: string[] = [];
  for (const s of p.replace(/\\/g, '/').split('/')) {
    if (!s || s === '.') continue;
    if (s === '..') parts.pop();
    else parts.push(s);
  }
  return '/' + parts.join('/');
}
