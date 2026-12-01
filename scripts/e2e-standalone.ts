/**
 * Browser-only build test: serves apps/web/dist-standalone as static files
 * under a sub-path (as GitHub Pages does), plays a short game entirely in the
 * browser, reloads to check that games persist, exports the session log as a
 * download and imports it back with replay verification. Fails on any page or
 * console error. Run `npm run build:standalone` first.
 * Usage: npm run test:e2e:standalone [-- --screenshots DIR]
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { REPO_ROOT } from '@tradingsim/data';

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = require('playwright') as { chromium: any };

const ROOT = join(REPO_ROOT, 'apps', 'web', 'dist-standalone');
const PREFIX = '/TradingSim/';
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.txt': 'text/plain', '.svg': 'image/svg+xml', '.json': 'application/json' };

const shotsArg = process.argv.indexOf('--screenshots');
const shots = shotsArg > 0 ? process.argv[shotsArg + 1] : undefined;
if (shots) mkdirSync(shots, { recursive: true });

async function main() {
  if (!existsSync(join(ROOT, 'index.html'))) throw new Error('Build the standalone version first: npm run build:standalone');
  // A plain static file server: no API exists, everything must run in the page.
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]);
    if (!path.startsWith(PREFIX)) return res.writeHead(404).end();
    let file = normalize(join(ROOT, path.slice(PREFIX.length)));
    if (!file.startsWith(ROOT)) return res.writeHead(403).end();
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  const url = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}${PREFIX}`;
  const tmp = mkdtempSync(join(tmpdir(), 'tsim-sa-'));
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m: { type(): string; text(): string }) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  const shot = async (name: string) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
  };
  const step = async (name: string, fn: () => Promise<void>) => {
    process.stdout.write(`• ${name} … `);
    const t = Date.now();
    await fn();
    if (errors.length) throw new Error(`${name}: ${errors.join('\n')}`);
    console.log(`ok (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  };
  try {
    const go = (route: string) => page.evaluate((r: string) => { (globalThis as unknown as { location: { hash: string } }).location.hash = r; }, route);
    await step('first visit: profile and the generated training market', async () => {
      await page.goto(url);
      await page.getByText('Everything runs in this browser').waitFor();
      await page.getByPlaceholder('Your name or nickname').fill('Browser Player');
      await page.getByRole('button', { name: 'Create profile' }).click();
      await page.getByRole('button', { name: /Replay market history/ }).click({ timeout: 60000 });
      await page.getByText(/Real market history isn’t included/).waitFor({ timeout: 60000 });
      await page.getByLabel('Rules', { exact: true }).selectOption('standard');
      await page.getByRole('button', { name: 'Start game' }).click();
      await page.getByRole('heading', { name: 'Next step' }).waitFor({ timeout: 60000 });
      await shot('sa-01-dashboard');
    });
    await step('buy through the order panel and advance a week', async () => {
      await go('/markets');
      // Markets selects the instrument and docks the order panel beside it.
      await page.getByRole('cell', { name: 'Synthetic Total Market ETF' }).first().click();
      await page.getByRole('heading', { name: 'Synthetic Total Market ETF' }).waitFor();
      // Easy view, nothing held: buying is the only direction, so there is no Buy/Sell switch.
      await page.locator('#ticket-qty').fill('25');
      await page.locator('#est-msg').getByText('Estimated total cost').waitFor();
      await page.getByRole('button', { name: /^Review order/ }).click();
      await page.getByRole('heading', { name: 'Check your order' }).waitFor();
      await page.locator('.modal').getByRole('button', { name: /^Place buy order$/ }).click();
      await page.getByText(/is waiting to execute/).waitFor();
      await page.getByRole('button', { name: 'Done' }).click();
      await page.getByRole('button', { name: 'Go to next week' }).first().click();
      await page.getByRole('heading', { name: /Week 1 review/ }).waitFor({ timeout: 60000 });
      await page.getByRole('cell', { name: 'SMKT' }).first().waitFor();
      await shot('sa-02-review');
    });
    await step('games survive a reload (saved in the browser)', async () => {
      await page.reload();
      await go('/portfolio');
      await page.getByRole('heading', { name: 'My portfolio' }).waitFor({ timeout: 60000 });
      await page.locator('.hrow', { hasText: 'SMKT' }).first().waitFor();
      // The week pill names the next week to play; its ring counts the weeks already played.
      await page.getByRole('img', { name: '1 of 52 weeks played' }).waitFor();
      const pill = await page.locator('.weekpill').innerText();
      if (!/Week 2 of 52/.test(pill)) throw new Error(`Expected "Week 2 of 52" next after one played week and a reload, the week pill shows: ${pill}`);
    });
    await step('advance ten more weeks', async () => {
      for (let i = 2; i <= 11; i++) {
        await page.getByRole('button', { name: 'Go to next week' }).first().click();
        await page.getByRole('heading', { name: new RegExp(`Week ${i} review`) }).waitFor({ timeout: 60000 });
      }
    });
    let logFile = '';
    await step('export the session log as a download', async () => {
      await go('/settings');
      await page.getByText('Where your games are saved').waitFor();
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByText('Complete session log (JSON, versioned)').click()]);
      logFile = join(tmp, download.suggestedFilename());
      await download.saveAs(logFile);
      const log = JSON.parse(readFileSync(logFile, 'utf8'));
      if (log.format !== 'tradingsim.session-log' || !log.commands?.length) throw new Error('Downloaded file is not a session log');
    });
    await step('import the log back with replay verification', async () => {
      await go('/compare');
      await page.locator('input[type=file]').setInputFiles(logFile);
      await page.getByRole('button', { name: 'Import as game' }).click();
      await page.getByText(/Imported and verified/).waitFor({ timeout: 60000 });
    });
    await step('every page renders', async () => {
      for (const [route, text] of [
        ['/dashboard', 'Your holdings'],
        ['/news', 'Everything here was public by the simulated date'],
        ['/macro', 'Yield curve'],
        ['/analytics', 'Return vs. benchmarks'],
        ['/report', 'Summary'],
        ['/review', 'Your trades this week'],
        ['/journal', 'Journal'],
        ['/learn', 'Glossary'],
      ] as const) {
        await go(route);
        await page.getByText(text).first().waitFor({ timeout: 30000 });
      }
      await go('/analytics');
      await shot('sa-03-performance');
    });
    await step('another browser profile starts empty (games stay private to each browser)', async () => {
      const other = await browser.newContext();
      const p2 = await other.newPage();
      await p2.goto(url);
      await p2.getByPlaceholder('Your name or nickname').waitFor({ timeout: 60000 });
      await other.close();
    });
    console.log('\nStandalone build test passed.');
  } finally {
    await browser.close();
    server.close();
    rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error('\nStandalone build test FAILED:\n' + (e instanceof Error ? e.message : String(e)));
  process.exit(1);
});
