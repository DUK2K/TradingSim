/**
 * UI smoke test: builds nothing itself (run `npm run build` first). Starts the
 * API + built UI on a temporary data directory, drives a short game in
 * Chromium and fails on any page error or console error.
 * Usage: npm run test:e2e [-- --screenshots DIR]
 */
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT, writeSynthetic } from '@tradingsim/data';
import { buildApp } from '../packages/server/src/app.js';

const require = createRequire(import.meta.url);
// Playwright is pre-installed globally in the dev environment; typed loosely to avoid a hard dependency.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = require('playwright') as { chromium: any };

const shotsArg = process.argv.indexOf('--screenshots');
const shots = shotsArg > 0 ? process.argv[shotsArg + 1] : undefined;
if (shots) mkdirSync(shots, { recursive: true });

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'tsim-e2e-'));
  writeSynthetic(join(dir, 'datasets', 'synthetic-training.sqlite'));
  const app = buildApp({ dataDir: dir, userDbPath: join(dir, 'user.sqlite'), webDist: join(REPO_ROOT, 'apps', 'web', 'dist') });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m: { type(): string; text(): string }) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  const shot = async (name: string) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: false });
  };
  const step = async (name: string, fn: () => Promise<void>) => {
    process.stdout.write(`• ${name} … `);
    await fn();
    if (errors.length) throw new Error(`${name}: ${errors.join('\n')}`);
    console.log('ok');
  };
  try {
    await step('create profile', async () => {
      await page.goto(base + '/');
      await page.getByPlaceholder('Your name or nickname').fill('Smoke Tester');
      await page.getByRole('button', { name: 'Create profile' }).click();
      await page.getByRole('heading', { name: 'Games', exact: true }).waitFor();
    });
    await step('start a standard game on the synthetic market', async () => {
      await page.getByRole('button', { name: 'New game' }).click();
      await page.getByRole('button', { name: /Historical replay/ }).click();
      await page.getByRole('button', { name: /^standard/i }).click();
      await shot('01-new-game');
      await page.getByRole('button', { name: 'Start game' }).click();
      try {
        await page.getByText('Account equity').waitFor({ timeout: 15000 });
      } catch (e) {
        await page.screenshot({ path: '/tmp/claude-0/-home-user-TradingSim/796b8b2e-83d7-5c1d-b5c2-3b9ff1eaa665/scratchpad/fail.png' });
        console.log(await page.locator('.banner.error, .content').first().innerText());
        throw e;
      }
      await page.getByText('synthetic training market').first().waitFor();
      await shot('02-dashboard');
    });
    await step('markets explorer and asset page with indicators', async () => {
      await page.getByRole('link', { name: 'Markets' }).click();
      await page.getByRole('cell', { name: 'SMKT' }).first().waitFor({ timeout: 20000 });
      await shot('03-markets');
      await page.getByRole('cell', { name: 'SMKT' }).first().click();
      await page.getByText('Price and risk').waitFor();
      await page.getByLabel('RSI').check();
      await page.getByLabel('MACD').check();
      await page.waitForTimeout(500);
      await shot('04-asset');
    });
    await step('place a market order through the ticket', async () => {
      await page.getByRole('button', { name: 'Buy', exact: true }).click();
      await page.getByLabel('Quantity').fill('25');
      await page.getByRole('button', { name: 'Preview' }).click();
      await page.getByText('Estimated fill price').waitFor();
      await shot('05-ticket');
      await page.getByRole('button', { name: /Place buy order/ }).click();
      await page.getByText(/Order O\d+ placed/).waitFor();
      await page.getByRole('button', { name: 'Done' }).click();
    });
    await step('write a journal entry and a prediction', async () => {
      await page.getByRole('link', { name: 'Journal' }).click();
      await page.getByRole('tab', { name: 'New entry' }).click();
      await page.getByLabel('Title').fill('Broad market exposure');
      await page.getByLabel('Investment hypothesis').fill('Diversified exposure while learning the interface.');
      await page.getByRole('button', { name: 'Save sealed entry' }).click();
      await page.getByText('Broad market exposure').waitFor();
      await page.getByRole('tab', { name: 'New prediction' }).click();
      await page.getByLabel('Instrument').selectOption({ index: 1 });
      await page.getByRole('button', { name: 'Record prediction' }).click();
      await page.getByText(/open until week/).waitFor();
    });
    await step('advance two weeks and read the review', async () => {
      await page.getByRole('button', { name: /Advance one week/ }).click();
      await page.getByRole('heading', { name: /Week 1 review/ }).waitFor({ timeout: 30000 });
      await page.getByText('Executed orders').waitFor();
      await shot('06-review');
      await page.getByRole('button', { name: /Advance one week/ }).click();
      await page.getByRole('heading', { name: /Week 2 review/ }).waitFor({ timeout: 30000 });
    });
    await step('visit every page', async () => {
      for (const [link, text] of [
        ['Dashboard', 'Positions'],
        ['Portfolio', 'Net liquidation value'],
        ['News', 'How to read this feed'],
        ['Economy', 'Yield curve'],
        ['Performance', 'Return vs. benchmarks'],
        ['Report', 'Educational score'],
        ['Learn', 'Glossary'],
        ['Settings & saves', 'Save slots'],
        ['Compare players', 'Session log files'],
      ] as const) {
        await page.getByRole('link', { name: link, exact: true }).click();
        await page.getByText(text).first().waitFor({ timeout: 20000 });
        if (['Performance', 'Economy', 'Portfolio', 'Report'].includes(link)) await shot(`07-${link.toLowerCase().replace(/\W+/g, '-')}`);
      }
      await page.getByRole('link', { name: 'Portfolio', exact: true }).click();
      for (const t of ['Orders', 'Transactions', 'Allocation & exposure', 'Ledger']) {
        await page.getByRole('tab', { name: new RegExp(`^${t}`) }).click();
        await page.waitForTimeout(300);
      }
    });
    await step('hints and glossary drawer', async () => {
      await page.getByRole('link', { name: 'Performance' }).click();
      await page.locator('.term', { hasText: 'Sharpe' }).first().click();
      await page.getByText('Excess return over the risk-free rate').waitFor();
      await page.getByRole('button', { name: 'Close' }).click();
    });
    await step('options chain in an advanced game', async () => {
      await page.getByRole('link', { name: 'Games' }).click();
      await page.getByRole('button', { name: 'New game' }).click();
      await page.getByRole('button', { name: /Sandbox/ }).click();
      await page.getByRole('button', { name: /^advanced/i }).click();
      await page.getByRole('button', { name: 'Start game' }).click();
      await page.getByText('Account equity').waitFor();
      await page.getByRole('link', { name: 'Options & futures' }).click();
      await page.getByText(/Chain \(calls left/).waitFor({ timeout: 30000 });
      await page.locator('button[title="Add to payoff"]').first().click();
      await page.getByText('Max profit').waitFor();
      await shot('08-options');
      await page.getByRole('tab', { name: 'Futures' }).click();
      await page.getByText('SYNX').first().waitFor();
    });
    await step('light mode', async () => {
      await page.getByRole('link', { name: 'Settings & saves' }).click();
      await page.getByLabel('Light mode').check();
      await page.getByRole('link', { name: 'Dashboard' }).click();
      await page.getByText('Account equity').waitFor();
      await shot('09-light-dashboard');
    });
    console.log('\nUI smoke test passed.');
  } finally {
    await browser.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error('\nUI smoke test FAILED:\n' + (e instanceof Error ? e.message : String(e)));
  process.exit(1);
});
