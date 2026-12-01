/**
 * UI smoke test: builds nothing itself (run `npm run build` first). Starts the
 * API + built UI on a temporary data directory, drives a short game in
 * Chromium, then exercises trading workflows (amend, cancel, option exercise,
 * save slots, export/import/compare, mandates, hints) and fails on any page
 * error or console error.
 * Usage: npm run test:e2e [-- --screenshots DIR]
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT, writeSynthetic } from '@tradingsim/data';
import { buildApp } from '../packages/server/src/app.js';
import { writeFlatMarket } from './fixtures/flat-market.js';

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
  writeFlatMarket(dir);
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
  /** Follows a link in the top navigation, opening its group menu (Research, Review, More) when needed. */
  const go = async (name: string): Promise<void> => {
    const bar = page.locator('nav.pillnav');
    // A menu left open by the previous step would offer its links as if they were in the bar itself.
    await bar.locator('.menu.open').waitFor({ state: 'detached' });
    const direct = bar.getByRole('link', { name, exact: true });
    if (await direct.count()) return direct.click();
    for (const menu of await bar.locator('.menu > button').all()) {
      await menu.click();
      const link = bar.getByRole('link', { name, exact: true });
      if (await link.count()) return link.click();
      await menu.click();
    }
    throw new Error(`No navigation link "${name}"`);
  };
  /** `allow` matches console errors the step provokes on purpose (for example a rejected request). */
  const step = async (name: string, fn: () => Promise<void>, allow?: RegExp) => {
    process.stdout.write(`• ${name} … `);
    await fn();
    if (allow) errors.splice(0, errors.length, ...errors.filter((e) => !allow.test(e)));
    if (errors.length) throw new Error(`${name}: ${errors.join('\n')}`);
    console.log('ok');
  };
  try {
    await step('create profile; new players start in Easy view', async () => {
      await page.goto(base + '/');
      await page.getByPlaceholder('Your name or nickname').fill('Smoke Tester');
      await page.getByRole('button', { name: 'Create profile' }).click();
      await page.getByRole('heading', { name: 'Start your first game' }).waitFor();
      if ((await page.getByRole('radio', { name: 'Easy' }).first().getAttribute('aria-checked')) !== 'true') throw new Error('Easy view is not the default');
    });
    await step('guided setup: replay history with standard rules', async () => {
      // Academy lessons appear only after choosing the academy, not alongside every mode.
      await page.getByText('Choose a lesson').waitFor();
      await page.getByRole('button', { name: /Replay market history/ }).click();
      if (await page.getByText('Choose a lesson').count()) throw new Error('Lesson list still shown for replay');
      await page.getByLabel('Rules', { exact: true }).selectOption('standard');
      await shot('01-new-game');
      await page.getByRole('button', { name: 'Start game' }).click();
      try {
        await page.locator('#main').getByText('Portfolio value').first().waitFor({ timeout: 15000 });
      } catch (e) {
        await page.screenshot({ path: join(shots ?? tmpdir(), 'failure.png') });
        throw e;
      }
      await page.getByRole('heading', { name: 'Next step' }).waitFor();
      await shot('02-dashboard-easy');
    });
    await step('Easy/Full switch is remembered across navigation and reloads', async () => {
      // Both views use the same words: only less important panels are hidden in Easy.
      const labels = async () => (await page.locator('nav.pillnav > a').allInnerTexts()).join('|');
      const easyNav = await labels();
      if (!/Markets/.test(easyNav) || !/Portfolio/.test(easyNav)) throw new Error(`Easy navigation uses different words: ${easyNav}`);
      await page.getByRole('radio', { name: 'Full' }).first().click();
      await go('Markets');
      await page.reload();
      await page.getByRole('radio', { name: 'Full', checked: true }).first().waitFor();
      await go('Overview');
      await page.getByRole('heading', { name: 'Holdings' }).waitFor();
      await shot('02-dashboard-full');
    });
    await step('markets explorer and asset page with indicators', async () => {
      await go('Markets');
      await page.getByRole('cell', { name: 'SMKT' }).first().waitFor({ timeout: 20000 });
      await shot('03-markets');
      await page.locator('#screener td', { hasText: 'Total Market ETF' }).first().click();
      await page.getByRole('heading', { name: 'Total Market ETF' }).waitFor();
      await page.getByRole('link', { name: /^Research SMKT/ }).click();
      await page.getByText('Price and risk').waitFor();
      await page.getByLabel('RSI').check();
      await page.getByLabel('MACD').check();
      await page.waitForTimeout(500);
      await shot('04-asset');
    });
    await step('order panel: live estimate, place the order', async () => {
      await page.getByRole('button', { name: 'Buy', exact: true }).click();
      await page.locator('#ticket-qty').fill('25');
      await page.locator('#est-msg').getByText('Estimated total cost').waitFor();
      await shot('05-ticket');
      await page.getByRole('button', { name: /^Review order/ }).click();
      await page.getByRole('heading', { name: 'Check your order' }).waitFor();
      await page.getByText('Nothing is bought or sold until you play the next week').waitFor();
      await shot('05-check-order');
      await page.locator('.modal').getByRole('button', { name: /^Place buy order$/ }).click();
      await page.getByText(/is waiting to execute/).waitFor();
      await page.getByRole('button', { name: 'Done' }).click();
    });
    await step('write a journal entry and a prediction', async () => {
      await go('Journal');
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
      await page.getByRole('button', { name: 'Go to next week' }).first().click();
      await page.getByRole('heading', { name: /Week 1 review/ }).waitFor({ timeout: 30000 });
      await page.getByText('Your trades this week').waitFor();
      await shot('06-review');
      await page.getByRole('button', { name: 'Go to next week' }).first().click();
      await page.getByRole('heading', { name: /Week 2 review/ }).waitFor({ timeout: 30000 });
    });
    await step('visit every page', async () => {
      for (const [link, text] of [
        ['Overview', 'Holdings'],
        ['Portfolio', 'Portfolio value'],
        ['News', 'Everything here was public by the simulated date'],
        ['Economy', 'Yield curve'],
        ['Performance', 'Return vs. benchmarks'],
        ['Report', 'Educational score'],
        ['Learn', 'Glossary'],
        ['Settings & saves', 'Save slots'],
        ['Compare players', 'Session log files'],
      ] as const) {
        await go(link);
        await page.locator('#main').getByText(text).first().waitFor({ timeout: 20000 });
        if (['Performance', 'Economy', 'Portfolio', 'Report'].includes(link)) await shot(`07-${link.toLowerCase().replace(/\W+/g, '-')}`);
      }
      await go('Portfolio');
      for (const t of ['Orders', 'Transactions', 'Allocation & exposure', 'Ledger']) {
        await page.getByRole('tab', { name: new RegExp(`^${t}`) }).click();
        await page.waitForTimeout(300);
      }
    });
    await step('hints and glossary drawer', async () => {
      await go('Performance');
      await page.locator('.term', { hasText: 'Sharpe' }).first().click();
      await page.getByText('Excess return over the risk-free rate').waitFor();
      await page.getByRole('button', { name: 'Close' }).click();
    });
    await step('one-click sandbox: everything on, options chain', async () => {
      await go('Games');
      await page.getByRole('button', { name: 'New game' }).click();
      await page.getByRole('button', { name: /^Sandbox/ }).click();
      let rules = '';
      for (let i = 0; i < 25 && rules !== 'everything'; i++) {
        rules = await page.getByLabel('Rules', { exact: true }).inputValue();
        if (rules !== 'everything') await page.waitForTimeout(200);
      }
      if (rules !== 'everything') throw new Error(`Sandbox should turn everything on; rules are "${rules}"`);
      await page.getByRole('button', { name: 'Start game' }).click();
      await page.locator('#main').getByText('Portfolio value').first().waitFor();
      await go('Options & futures');
      await page.getByText(/Chain ·/).waitFor({ timeout: 30000 });
      await page.locator('button[title="Add to payoff"]').first().click();
      await page.getByText('Max profit').waitFor();
      await shot('08-options');
      await page.getByRole('tab', { name: 'Futures' }).click();
      await page.getByText('SYNX').first().waitFor();
    });
    // Workflows on a prepared game: a long position, a long put and a working limit order.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api = async (method: string, url: string, body?: unknown): Promise<any> => {
      const r = await fetch(base + url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
      if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${await r.text()}`);
      return r.json();
    };
    const profileId = (await api('GET', '/api/profiles'))[0].id as string;
    // Runs in the browser; this script is compiled without DOM types.
    type BrowserGlobals = { localStorage: { setItem(k: string, v: string): void }; location: { hash: string } };
    const openGame = async (id: string, route: string) => {
      await page.evaluate((g: string) => (globalThis as unknown as BrowserGlobals).localStorage.setItem('tsim.game', g), id);
      // A fresh page load (not just a route change), so the previous game never requests the new route.
      await page.goto(`${base}/?load=${Date.now()}#${route}`);
    };
    const g = await api('POST', '/api/games', { profileId, datasetId: 'synthetic-training', preset: 'advanced', mode: 'sandbox', startDate: '2009-06-01', duration: '1y', mystery: false });
    const chain = await api('GET', `/api/games/${g.id}/options/SYN:MKT?expiry=`);
    const putRow = chain.chains[0].rows.find((r: { put?: unknown; strike: number }) => r.put && r.strike >= chain.underlying.price);
    await api('POST', `/api/games/${g.id}/orders`, { instrumentId: 'SYN:MKT', action: 'buy', type: 'market', quantity: '20', tif: 'day' });
    await api('POST', `/api/games/${g.id}/orders`, { instrumentId: putRow.put.id, action: 'buy', type: 'market', quantity: '1', tif: 'day' });
    await api('POST', `/api/games/${g.id}/advance`);
    await api('POST', `/api/games/${g.id}/orders`, { instrumentId: 'SYN:FNHP', action: 'buy', type: 'limit', limitPrice: '1', quantity: '3', tif: 'gtc' });
    await step('amend a working order, with validation', async () => {
      await openGame(g.id, '/portfolio?tab=orders');
      await page.getByRole('button', { name: 'Amend' }).click();
      await page.getByLabel('Limit price').fill('2');
      await page.getByRole('button', { name: 'Save changes' }).click();
      await page.getByText('limit 2.00').first().waitFor();
      await page.getByRole('button', { name: 'Amend' }).click();
      await page.getByLabel('Total quantity').fill('-5');
      await page.getByRole('button', { name: 'Save changes' }).click();
      await page.getByText('Quantity must be positive').waitFor();
      await page.locator('.modal').getByRole('button', { name: 'Cancel', exact: true }).click();
    }, /status of 400/);
    await step('cancel an order', async () => {
      await page.getByRole('button', { name: 'Cancel' }).first().click();
      await page.locator('.badge.status-cancelled').first().waitFor();
    });
    await step('exercise a long put through the confirmation dialog', async () => {
      await page.getByRole('tab', { name: 'Overview' }).click();
      await page.locator('.hrow', { hasText: 'Put' }).click();
      await page.getByRole('button', { name: 'Exercise' }).click();
      await page.locator('.modal').getByText(/would be sold short/).waitFor();
      await shot('10-exercise');
      await page.locator('.modal').getByRole('button', { name: 'Exercise' }).click();
      await page.getByText(/Exercise of .* queued/).waitFor();
      await page.getByRole('button', { name: 'Go to next week' }).first().click();
      await page.getByRole('heading', { name: /Week 2 review/ }).waitFor({ timeout: 30000 });
      await page.getByText(/exercised 1 contract/).first().waitFor();
    });
    await step('save slot and continue from it', async () => {
      await go('Settings & saves');
      await page.getByPlaceholder('Slot name').fill('Checkpoint A');
      await page.getByRole('button', { name: 'Save now' }).click();
      await page.getByRole('cell', { name: 'Checkpoint A' }).waitFor();
      await page.getByRole('button', { name: 'Continue from here' }).click();
      await page.locator('#main').getByText('Portfolio value').first().waitFor();
      await page.getByText(/from save "Checkpoint A"/).first().waitFor();
    });
    await step('export, import with verification, compare', async () => {
      const file = join(dir, 'log.json');
      writeFileSync(file, await (await fetch(`${base}/api/games/${g.id}/export?format=json`)).text());
      await go('Compare players');
      await page.locator('input[type=file]').setInputFiles(file);
      await page.getByRole('button', { name: 'Import as game' }).click();
      await page.getByText(/Imported and verified/).waitFor({ timeout: 30000 });
      await page.getByRole('button', { name: 'Compare' }).click();
      await page.getByText('verified by replay').first().waitFor({ timeout: 30000 });
    });
    await step('portfolio-manager mandate limit in the ticket', async () => {
      const pm = await api('POST', '/api/games', { profileId, datasetId: 'synthetic-training', preset: 'standard', mode: 'portfolio_manager', scenarioId: 'syn-inflation', duration: '3y' });
      await openGame(pm.id, '/dashboard');
      await page.locator('#main').getByText('Portfolio value').first().waitFor();
      await page.getByRole('button', { name: 'Trade', exact: true }).click();
      await page.getByPlaceholder('Search by symbol or name').fill('AURL');
      await page.getByText('Aurelia Robotics').click();
      await page.locator('#ticket-qty').fill('100');
      await page.locator('#est-msg').getByText(/Mandate limit/).waitFor();
      if (await page.getByRole('button', { name: /^Review order/ }).isEnabled()) throw new Error('Review order enabled despite the mandate limit');
      await page.getByRole('button', { name: 'Close order panel' }).click();
    }, /status of 400/);
    await step('hints toggle removes and restores tooltips', async () => {
      await go('Settings & saves');
      await page.getByLabel('Educational hints on financial terms').uncheck();
      await go('Overview');
      await page.locator('#main').getByText('Portfolio value').first().waitFor();
      const n = await page.locator('.term').count();
      if (n !== 0) throw new Error(`${n} hint terms still shown with hints off`);
      await go('Settings & saves');
      await page.getByLabel('Educational hints on financial terms').check();
    });
    await step('light theme option', async () => {
      await go('Settings & saves');
      await page.getByLabel('Light theme').check();
      await go('Overview');
      await page.locator('#main').getByText('Portfolio value').first().waitFor();
      await shot('09-light-dashboard');
      await go('Settings & saves');
      await page.getByLabel('Light theme').uncheck();
    });
    await orderPanelChecks(page, api, profileId, openGame, step, shot);
    console.log('\nUI smoke test passed.');
  } finally {
    await browser.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Order panel checks on a market with a constant $25.00 price, where every
 * estimate can be verified by hand.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function orderPanelChecks(page: any, api: (m: string, u: string, b?: unknown) => Promise<any>, profileId: string, openGame: (id: string, route: string) => Promise<void>, step: (name: string, fn: () => Promise<void>, allow?: RegExp) => Promise<void>, shot: (name: string) => Promise<void>) {
  const qty = page.locator('#ticket-qty');
  const est = page.locator('#est-msg');
  const place = page.getByRole('button', { name: /^Review order/ });
  const total = (want: string) => est.locator('.total b', { hasText: want }).waitFor({ timeout: 5000 });
  const message = (re: RegExp) => est.locator('.field-msg', { hasText: re }).waitFor({ timeout: 5000 });
  const qtyIs = async (want: string, what: string) => {
    const v = await qty.inputValue();
    if (v !== want) throw new Error(`${what}: expected ${want} shares, got ${v}`);
  };
  const blocked = async (what: string) => {
    if (await est.locator('.total').count()) throw new Error(`${what}: an estimate is still shown`);
    if (await place.isEnabled()) throw new Error(`${what}: Review order is enabled`);
  };
  const noFees = await api('POST', '/api/games', { profileId, datasetId: 'flat-test-market', preset: 'beginner', mode: 'sandbox', startDate: '2016-03-07', duration: '1y', mystery: false });
  await step('estimate at $25, no fees: 40 shares = $1,000; +100 shares = 140 and $3,500', async () => {
    await page.evaluate(() => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem('tsim.view', 'easy'));
    await openGame(noFees.id, '/asset/FIX%3ATWFV');
    await page.getByRole('button', { name: 'Buy', exact: true }).click();
    await qty.fill('40');
    await total('$1,000.00');
    await est.getByText('Buy 40 shares of TWFV').waitFor();
    await est.locator('dd', { hasText: /^25\.00\s*last close/ }).waitFor();
    await est.getByText(/Executes on the next trading day/).waitFor();
    await page.getByRole('button', { name: 'Add 100 shares' }).click();
    await qtyIs('140', '+100');
    await total('$3,500.00');
    await shot('10-estimate');
  });
  await step('every share button; zero floor; insufficient funds; invalid input', async () => {
    await page.getByRole('button', { name: 'Add 1,000 shares' }).click();
    await qtyIs('1140', '+1,000');
    await message(/Not enough funds/);
    await blocked('1,140 shares costing $28,500 with $10,000');
    await page.getByRole('button', { name: 'Subtract 1,000 shares' }).click();
    await qtyIs('140', '−1,000');
    await total('$3,500.00');
    await page.getByRole('button', { name: 'Subtract 100 shares' }).click();
    await qtyIs('40', '−100');
    await page.getByRole('button', { name: 'Subtract 100 shares' }).click();
    await qtyIs('0', '−100 below zero');
    await message(/Enter more than 0 shares/);
    await blocked('zero shares');
    await page.getByRole('button', { name: 'Subtract 1,000 shares' }).click();
    await qtyIs('0', '−1,000 at zero');
    for (const [input, re] of [['', /Enter the number of shares/], ['abc', /Enter a number of shares/], ['-5', /Enter a number of shares/]] as const) {
      await qty.fill(input);
      await message(re);
      await blocked(`input "${input}"`);
    }
    await qty.fill('2.5'); // fractional shares are allowed by the beginner rules
    await total('$62.50');
  }, /status of 400/);
  await step('switching Easy/Full keeps the unsent order', async () => {
    await qty.fill('40');
    await total('$1,000.00');
    await page.getByRole('radio', { name: 'Full' }).first().click();
    await qtyIs('40', 'after switching to Full');
    await total('$1,000.00');
    await page.getByRole('radio', { name: 'Easy' }).first().click();
    await qtyIs('40', 'after switching back to Easy');
    await page.getByRole('button', { name: 'Close order panel' }).click();
  });
  const fees = await api('POST', '/api/games', { profileId, datasetId: 'flat-test-market', preset: 'standard', mode: 'sandbox', startDate: '2016-03-07', duration: '1y', mystery: false, overrides: { realism: 'simplified', commission: 'classic' } });
  await step('with a $9.99 commission: buy 40 = $1,009.99; whole shares only', async () => {
    await openGame(fees.id, '/asset/FIX%3ATWFV');
    await page.getByRole('button', { name: 'Buy', exact: true }).click();
    await qty.fill('40');
    await total('$1,009.99');
    await est.getByText('+$9.99').waitFor();
    await qty.fill('2.5');
    await message(/whole shares only/);
    await blocked('fractional shares in a whole-share game');
    // Max is the largest quantity the engine accepts: 391 × $25 × 1.02 entry reserve + $9.99 = $9,980.49 ≤ $10,000; 392 would need $10,005.99.
    await page.getByRole('group', { name: /^Size as a share/ }).getByRole('button', { name: 'Max', exact: true }).click();
    await qtyIs('391', 'Max with a $9.99 commission');
    await page.getByRole('button', { name: '25%', exact: true }).click();
    await qtyIs('97', '25% of 391, rounded down to whole shares');
    await qty.fill('40');
    await total('$1,009.99');
    await place.click();
    await page.getByRole('heading', { name: 'Check your order' }).waitFor();
    await page.locator('.modal').getByText(/You can cancel or change it on Portfolio/).waitFor();
    await page.locator('.modal').getByRole('button', { name: /^Place buy order$/ }).click();
    await page.getByText(/is waiting to execute/).waitFor();
    await page.getByRole('button', { name: 'Done' }).click();
  });
  await step('selling: proceeds $990.01 after commission; cannot sell more than held', async () => {
    await api('POST', `/api/games/${fees.id}/advance`);
    await openGame(fees.id, '/asset/FIX%3ATWFV');
    await page.getByRole('button', { name: 'Sell', exact: true }).click();
    await qty.fill('40');
    await est.getByText('Estimated proceeds after costs').waitFor();
    await total('$990.01');
    await page.getByRole('button', { name: 'Add 100 shares' }).click();
    await qtyIs('140', '+100 on a sell');
    await message(/you can sell at most 40/);
    await blocked('selling 140 of 40 shares');
    await page.getByRole('button', { name: /Use all 40/ }).click();
    await total('$990.01');
    await shot('11-sell');
    await page.getByRole('button', { name: 'Close order panel' }).click();
  });
}

main().catch((e) => {
  console.error('\nUI smoke test FAILED:\n' + (e instanceof Error ? e.message : String(e)));
  process.exit(1);
});
