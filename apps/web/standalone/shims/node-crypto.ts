/** `node:crypto` subset for the standalone build. */
export function randomUUID(): string {
  return crypto.randomUUID();
}
export function createHash(): never {
  throw new Error('createHash is not available in the browser build');
}
export default { randomUUID, createHash };
