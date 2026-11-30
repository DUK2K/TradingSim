/** `fileURLToPath` for the standalone build (module URLs have no meaning there). */
export function fileURLToPath(url: string | URL): string {
  return new URL(String(url)).pathname;
}
export default { fileURLToPath };
