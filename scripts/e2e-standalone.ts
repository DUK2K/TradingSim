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
    await step('first visit: profile and the generated training market', async () => {
      await page.goto(url);
      await page.getByText('Everything runs in this browser').waitFor();
      await page.getByPlaceholder('Your name or nickname').fill('Browser Player');
      await page.getByRole('button', { name: 'Create profile' }).click();
      await page.getByRole('button', { name: 'New game' }).click();
      await page.getByText('This online version includes the synthetic training market only').waitFor({ timeout: 60000 });
      await page.getByRole('button', { name: /Historical replay/ }).click();
      await page.getByRole('button', { name: /^standard/i }).click();
      await page.getByRole('button', { name: 'Start game' }).click();
      await page.getByText('Account equity').waitFor({ timeout: 60000 });
      await shot('sa-01-dashboard');
    });
    await step('buy through the order ticket and advance a week', async () => {
      await page.getByRole('link', { name: 'Markets' }).click();
      await page.getByRole('cell', { name: 'SMKT' }).first().click();
      await page.getByText('Price and risk').waitFor();
      await page.getByRole('button', { name: 'Buy', exact: true }).click();
      await page.getByLabel('Quantity').fill('25');
      await page.getByRole('button', { name: 'Preview' }).click();
      await page.getByText('Estimated fill price').waitFor();
      await page.getByRole('button', { name: /Place buy order/ }).click();
      await page.getByText(/Order O\d+ placed/).waitFor();
      await page.getByRole('button', { name: 'Done' }).click();
      await page.getByRole('button', { name: /Advance one week/ }).click();
      await page.getByRole('heading', { name: /Week 1 review/ }).waitFor({ timeout: 60000 });
      await page.getByRole('cell', { name: 'SMKT' }).first().waitFor();
      await shot('sa-02-review');
    });
    await step('games survive a reload (saved in the browser)', async () => {
      await page.reload();
      await page.getByRole('link', { name: 'Portfolio', exact: true }).click();
      await page.getByText('Net liquidation value').waitFor({ timeout: 60000 });
      await page.getByRole('cell', { name: /SMKT/ }).first().waitFor();
      const week = await page.locator('header').innerText();
      if (!/1\s*\/\s*52/.test(week)) throw new Error(`Expected week 1 / 52 after reload, top bar shows: ${week}`);
    });
    await step('advance ten more weeks', async () => {
      for (let i = 2; i <= 11; i++) {
        await page.getByRole('button', { name: /Advance one week/ }).click();
        await page.getByRole('heading', { name: new RegExp(`Week ${i} review`) }).waitFor({ timeout: 60000 });
      }
    });
    let logFile = '';
    await step('export the session log as a download', async () => {
      await page.getByRole('link', { name: 'Settings & saves' }).click();
      await page.getByText('Where your games are saved').waitFor();
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByText('Complete session log (JSON, versioned)').click()]);
      logFile = join(tmp, download.suggestedFilename());
      await download.saveAs(logFile);
      const log = JSON.parse(readFileSync(logFile, 'utf8'));
      if (log.format !== 'tradingsim.session-log' || !log.commands?.length) throw new Error('Downloaded file is not a session log');
    });
    await step('import the log back with replay verification', async () => {
      await page.getByRole('link', { name: 'Compare players' }).click();
      await page.locator('input[type=file]').setInputFiles(logFile);
      await page.getByRole('button', { name: 'Import as game' }).click();
      await page.getByText(/Imported and verified/).waitFor({ timeout: 60000 });
    });
    await step('every page renders', async () => {
      for (const [link, text] of [
        ['Dashboard', 'Positions'],
        ['News', 'How to read this feed'],
        ['Economy', 'Yield curve'],
        ['Performance', 'Return vs. benchmarks'],
        ['Report', 'Educational score'],
        ['Weekly review', 'Executed orders'],
        ['Journal', 'Journal'],
        ['Learn', 'Glossary'],
      ] as const) {
        await page.getByRole('link', { name: link, exact: true }).click();
        await page.getByText(text).first().waitFor({ timeout: 30000 });
      }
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
