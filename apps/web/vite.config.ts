import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Collects the npm packages bundled into the build (main bundle and workers)
 * and writes their licence texts to third-party-licenses.txt next to the app,
 * so the copyright notices travel with every copy of the bundle.
 */
function thirdPartyLicenses(): { main: Plugin; worker: Plugin } {
  const pkgDirs = new Set<string>();
  const collect = (ids: Iterable<string>) => {
    for (const id of ids) {
      const m = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(id.replace(/^\0/, ''));
      if (m) pkgDirs.add(m[1]);
    }
  };
  const fromBundle = (bundle: Record<string, { type: string; modules?: Record<string, unknown> }>) => {
    for (const out of Object.values(bundle)) if (out.type === 'chunk' && out.modules) collect(Object.keys(out.modules));
  };
  const worker: Plugin = { name: 'third-party-licenses-worker', apply: 'build', generateBundle: (_o, bundle) => fromBundle(bundle as never) };
  const main: Plugin = {
    name: 'third-party-licenses',
    apply: 'build',
    generateBundle(_o, bundle) {
      fromBundle(bundle as never);
      const sections = [...pkgDirs]
        .map((dir) => {
          const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string; version: string; license?: string };
          const file = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'license', 'license.md'].map((f) => join(dir, f)).find((f) => existsSync(f));
          return { name: pkg.name, text: `${pkg.name} ${pkg.version} (${pkg.license ?? 'see licence'})\n\n${file ? readFileSync(file, 'utf8').trim() : 'Licence text not included in the package.'}` };
        })
        .filter((s, i, all) => all.findIndex((x) => x.name === s.name) === i)
        .sort((a, b) => a.name.localeCompare(b.name));
      const header = 'TradingSim bundles the following open-source packages. Their licence texts follow.\nSQLite (inside sql.js) is in the public domain.\n';
      this.emitFile({ type: 'asset', fileName: 'third-party-licenses.txt', source: [header, ...sections.map((s) => s.text)].join(`\n\n${'='.repeat(78)}\n\n`) + '\n' });
    },
  };
  return { main, worker };
}

/**
 * Two builds:
 * - default: the UI for the local Node server (`npm start`), API over HTTP;
 * - `--mode standalone`: a static site that runs the game server in a Web
 *   Worker (SQLite as WebAssembly, saves in IndexedDB) — no server needed,
 *   suitable for GitHub Pages or any static host.
 */
export default defineConfig(({ mode }) => {
  const standalone = mode === 'standalone';
  const licenses = thirdPartyLicenses();
  const shims = standalone
    ? ['sqlite', 'fs', 'path', 'url', 'crypto'].map((m) => ({ find: new RegExp(`^node:${m}$`), replacement: here(`./standalone/shims/node-${m}.ts`) }))
    : [];
  return {
    base: standalone ? './' : '/',
    plugins: [react(), licenses.main],
    resolve: {
      alias: [{ find: /^@transport$/, replacement: here(standalone ? './standalone/transport.ts' : './src/transport-http.ts') }, ...shims],
    },
    define: {
      // Identifies a build; the standalone worker regenerates its cached market when it changes.
      __BUILD_ID__: JSON.stringify(process.env.GITHUB_SHA?.slice(0, 12) ?? Date.now().toString(36)),
    },
    worker: { format: 'es', plugins: () => [licenses.worker] },
    server: {
      port: 5173,
      proxy: { '/api': 'http://127.0.0.1:5174' },
    },
    build: { outDir: standalone ? 'dist-standalone' : 'dist', chunkSizeWarningLimit: 2500 },
  };
});
