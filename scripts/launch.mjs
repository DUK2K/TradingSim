/**
 * One-step launcher for players: checks Node.js, installs dependencies when
 * needed, builds the interface, starts the local server and opens the
 * browser. Used by `npm start` and the double-click start files.
 * Options: --no-open (or TRADINGSIM_NO_OPEN=1) to skip opening the browser;
 * PORT to change the port (default 5174).
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`\nTradingSim needs Node.js 22.13 or later; this computer has ${process.versions.node}.`);
  console.error('Download the LTS version from https://nodejs.org/ , install it, and start TradingSim again.\n');
  process.exit(1);
}

const win = process.platform === 'win32';
const port = Number(process.env.PORT ?? 5174);
const url = `http://127.0.0.1:${port}/`;
const open = !process.argv.includes('--no-open') && process.env.TRADINGSIM_NO_OPEN !== '1';

function step(label, args) {
  console.log(`\n> ${label}…`);
  // npm is a .cmd script on Windows, which must be started through the shell.
  const r = spawnSync(win ? 'npm.cmd' : 'npm', args, { stdio: 'inherit', shell: win });
  if (r.status !== 0) {
    console.error(`\n${label} failed (see the messages above).`);
    process.exit(r.status ?? 1);
  }
}

async function running() {
  try {
    const r = await fetch(`${url}api/health`, { signal: AbortSignal.timeout(1000) });
    return r.ok && (await r.json()).ok === true;
  } catch {
    return false;
  }
}

function openBrowser() {
  if (!open) return;
  const [cmd, args] = win ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    const p = spawn(cmd, args, { stdio: 'ignore', detached: true });
    p.on('error', () => console.log(`Open ${url} in your browser.`));
    p.unref();
  } catch {
    console.log(`Open ${url} in your browser.`);
  }
}

if (await running()) {
  console.log(`TradingSim is already running at ${url}`);
  openBrowser();
  process.exit(0);
}

const lock = join(root, 'package-lock.json');
const installed = join(root, 'node_modules', '.package-lock.json');
if (!existsSync(installed) || statSync(lock).mtimeMs > statSync(installed).mtimeMs) step('Installing dependencies (first run only, needs internet)', ['install', '--no-audit', '--no-fund']);
step('Building the interface', ['run', 'build', '--silent']);

console.log('\n> Starting TradingSim…');
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', 'packages/server/src/main.ts'], { stdio: 'inherit', env: { ...process.env, PORT: String(port) } });
const stop = () => server.kill();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.on('exit', (code) => process.exit(code ?? 0));

for (let i = 0; i < 120 && !(await running()); i++) await new Promise((r) => setTimeout(r, 500));
if (await running()) {
  console.log(`\nTradingSim is running at ${url}`);
  console.log('Keep this window open while you play; close it (or press Ctrl+C) to stop.\n');
  openBrowser();
} else {
  console.error('\nThe server did not start. See the messages above.');
  stop();
}
