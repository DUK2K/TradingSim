/**
 * Visual check of the running app (not a test): starts the API and the built
 * UI on a temporary data directory with the synthetic market, sets up a game
 * with holdings, open orders and a few played weeks through the API, then
 * captures key screens at representative viewport sizes.
 * Usage: npm run build && node --import tsx scripts/screenshots.ts OUT_DIR [--only markets,portfolio] [--view easy|full] [--sizes 1440,390] [--scale 2] [--light]
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT, writeSynthetic } from '@tradingsim/data';
import { buildApp } from '../packages/server/src/app.js';

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = require('playwright') as { chromium: any };

const out = process.argv[2];
if (!out) throw new Error('Usage: screenshots.ts OUT_DIR [--only a,b]');
const onlyArg = process.argv.indexOf('--only');
const only = onlyArg > 0 ? process.argv[onlyArg + 1].split(',') : undefined;
const viewArg = process.argv.indexOf('--view');
const view = viewArg > 0 ? process.argv[viewArg + 1] : 'full';
const arg = (name: string) => (process.argv.indexOf(name) > 0 ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const sizes = arg('--sizes')?.split(',');
const scale = Number(arg('--scale') ?? 1);
mkdirSync(out, { recursive: true });

const VIEWPORTS: Array<[string, number, number]> = [
  ['1920', 1920, 1080],
  ['1440', 1440, 900],
  ['1280', 1280, 800],
  ['1024', 1024, 768],
  ['768', 768, 1024],
  ['390', 390, 844],
  ['360', 360, 800],
];

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'tsim-shots-'));
  writeSynthetic(join(dir, 'datasets', 'synthetic-training.sqlite'));
  const app = buildApp({ dataDir: dir, userDbPath: join(dir, 'user.sqlite'), webDist: join(REPO_ROOT, 'apps', 'web', 'dist') });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  const call = async (method: string, url: string, body?: unknown) => {
    const r = await fetch(base + url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const t = await r.text();
    if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${t}`);
    return t ? JSON.parse(t) : null;
  };
  const profile = await call('POST', '/api/profiles', { name: 'Screens' });
  if (process.argv.includes('--light')) await call('PATCH', `/api/profiles/${profile.id}`, { lightTheme: true });
  // --sandbox: an "Everything on" game (margin, short positions, an option) to see those screens too.
  const sandbox = process.argv.includes('--sandbox');
  const game = await call('POST', '/api/games', sandbox
    ? { profileId: profile.id, datasetId: 'synthetic-training', preset: 'everything', mode: 'sandbox', startDate: '2007-01-08', duration: 'unlimited', mystery: false, startingCapital: '100000' }
    : { profileId: profile.id, datasetId: 'synthetic-training', preset: 'standard', mode: 'replay', startDate: '2007-01-08', duration: '1y', mystery: false, startingCapital: '100000' });
  const order = (o: Record<string, unknown>) => call('POST', `/api/games/${game.id}/orders`, { tif: 'gtc', ...o });
  for (const [id, q] of [['SYN:MKT', '120'], ['SYN:XTEC', '150'], ['SYN:BOND', '200']]) await order({ instrumentId: id, action: 'buy', type: 'market', quantity: q, tif: 'day' });
  for (let i = 0; i < 6; i++) await call('POST', `/api/games/${game.id}/advance`);
  const list = await call('GET', `/api/games/${game.id}/instruments`);
  const stock = list.filter((x: { kind: string; status: string }) => x.kind === 'stock' && x.status === 'active').sort((a: { marketCap: number }, b: { marketCap: number }) => (b.marketCap ?? 0) - (a.marketCap ?? 0))[0];
  await order({ instrumentId: stock.id, action: 'buy', type: 'market', quantity: '60', tif: 'day' });
  await call('POST', `/api/games/${game.id}/advance`);
  await order({ instrumentId: stock.id, action: 'buy', type: 'limit', limitPrice: (stock.price * 0.95).toFixed(2), quantity: '40' });
  await order({ instrumentId: 'SYN:MKT', action: 'sell', type: 'stop', stopPrice: '1', quantity: '20' }).catch(() => undefined);
  if (sandbox) {
    await order({ instrumentId: 'SYN:XFIN', action: 'short', type: 'market', quantity: '300', tif: 'day' });
    const chain = await call('GET', `/api/games/${game.id}/options/SYN:MKT?expiry=`);
    const row = chain.chains[0].rows.find((r: { call?: { id: string }; strike: number }) => r.call && r.strike >= chain.underlying.price);
    await order({ instrumentId: row.call.id, action: 'buy', type: 'market', quantity: '2', tif: 'day' });
    await call('POST', `/api/games/${game.id}/advance`);
  }

  const browser = await chromium.launch();
  const pages = [
    ['markets', '/#/markets'],
    ['portfolio', '/#/portfolio'],
    ['overview', '/#/dashboard'],
    ['review', '/#/review'],
    ['asset', '/#/asset/SYN%3AMKT'],
    ['news', '/#/news'],
    ['economy', '/#/macro'],
    ['journal', '/#/journal'],
    ['performance', '/#/analytics'],
    ['report', '/#/report'],
    ['learn', '/#/learn'],
    ['settings', '/#/settings'],
    ['compare', '/#/compare'],
    ['games', '/#/'],
    ['derivatives', '/#/derivatives'],
  ].filter(([n]) => (!only || only.includes(n)) && (sandbox || n !== 'derivatives'));
  for (const [vname, w, h] of VIEWPORTS.filter(([n]) => !sizes || sizes.includes(n))) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e: Error) => errors.push(e.message));
    page.on('console', (m: { type(): string; text(): string }) => m.type() === 'error' && errors.push(m.text()));
    await page.goto(base + '/');
    await page.evaluate(([pid, gid, v]: string[]) => {
      localStorage.setItem('tsim.profile', pid);
      localStorage.setItem('tsim.game', gid);
      localStorage.setItem('tsim.view', v);
      localStorage.setItem(`tsim.sel.${gid}`, 'SYN:MKT');
      localStorage.setItem(`tsim.notice.${gid}`, '1');
    }, [profile.id, game.id, view]);
    await page.reload();
    for (const [name, path] of pages) {
      await page.goto(base + path);
      await page.waitForTimeout(1500);
      await page.screenshot({ path: join(out, `${name}-${view}${process.argv.includes('--light') ? '-light' : ''}${sandbox ? '-sandbox' : ''}-${vname}.png`), fullPage: true });
      const overflow = await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
      if (overflow > 0) console.log(`  ${name} at ${vname}: horizontal overflow of ${overflow}px`);
      // Anything in the top bar cut off at the right edge (the bar itself does not scroll).
      const clipped = await page.evaluate(`[...document.querySelectorAll('header.topbar button, header.topbar a, header.topbar .weekpill')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.textContent.trim().slice(0, 30))`);
      if (clipped.length) console.log(`  ${name} at ${vname}: top bar cut off: ${clipped.join(', ')}`);
    }
    if (errors.length) console.log(`  errors at ${vname}: ${errors.join(' | ')}`);
    await ctx.close();
  }
  await browser.close();
  await app.close();
  rmSync(dir, { recursive: true, force: true });
  console.log(`Screenshots written to ${out}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
