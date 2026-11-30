/** The few `node:fs` calls the shared code makes, backed by the in-memory file system. */
import { normalize, vfs } from '../vfs';

export function existsSync(p: string): boolean {
  const n = normalize(p);
  if (vfs.has(n)) return true;
  const prefix = n.endsWith('/') ? n : n + '/';
  for (const k of vfs.keys()) if (k.startsWith(prefix)) return true;
  return false;
}
export function mkdirSync(): void {
  /* directories are implicit */
}
export function readdirSync(dir: string): string[] {
  const prefix = normalize(dir) + '/';
  const names = new Set<string>();
  for (const k of vfs.keys()) if (k.startsWith(prefix)) names.add(k.slice(prefix.length).split('/')[0]);
  return [...names].sort();
}
export function renameSync(from: string, to: string): void {
  const a = normalize(from);
  const bytes = vfs.get(a);
  if (!bytes) throw Object.assign(new Error(`ENOENT: ${from}`), { code: 'ENOENT' });
  vfs.delete(a);
  vfs.set(normalize(to), bytes);
}
export function rmSync(p: string): void {
  vfs.delete(normalize(p));
}
export default { existsSync, mkdirSync, readdirSync, renameSync, rmSync };
