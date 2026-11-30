/** Minimal POSIX `node:path` for the standalone build. */
import { normalize } from '../vfs';

export const sep = '/';
export function join(...parts: string[]): string {
  return normalize(parts.filter(Boolean).join('/'));
}
export function resolve(...parts: string[]): string {
  return join(...parts);
}
export function dirname(p: string): string {
  const n = normalize(p);
  return n.slice(0, n.lastIndexOf('/')) || '/';
}
export function basename(p: string, ext?: string): string {
  const b = normalize(p).split('/').pop() ?? '';
  return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b;
}
export default { sep, join, resolve, dirname, basename };
