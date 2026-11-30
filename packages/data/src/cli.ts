/**
 * TradingSim data CLI.
 *   synthetic                       generate the synthetic training market
 *   fetch --provider yahoo|tiingo|stooq|csv [--from YYYY-MM-DD] [--to YYYY-MM-DD]
 *         [--symbols AAPL,MSFT] [--csv-dir DIR] [--id us-historical] [--no-fred] [--no-sec]
 *   validate [path]                 check a dataset
 *   info                            list installed datasets
 * Environment: TIINGO_API_KEY, FRED_API_KEY, SEC_USER_AGENT, TRADINGSIM_DATA_DIR.
 */
import { join } from 'node:path';
import { buildHistoricalDataset } from './builder.js';
import { dataDir, datasetPaths } from './paths.js';
import { SqliteMarketData } from './sqlite-market-data.js';
import { SYNTHETIC_ID, generateSynthetic } from './synthetic.js';
import { validateDataset } from './validate.js';
import { DatasetWriter } from './writer.js';

function args(argv: string[]) {
  const out: Record<string, string | boolean> = {};
  const pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        out[k] = next;
        i++;
      } else out[k] = true;
    } else pos.push(a);
  }
  return { opts: out, pos };
}

export function writeSynthetic(path = join(dataDir(), 'datasets', `${SYNTHETIC_ID}.sqlite`)): string {
  const ds = generateSynthetic();
  const w = new DatasetWriter(path);
  try {
    w.instruments(ds.instruments);
    for (const [id, bars] of Object.entries(ds.bars)) w.bars(id, bars);
    w.actions(ds.actions ?? []);
    w.series(ds.series ?? []);
    w.observations(ds.observations ?? []);
    w.events(ds.events ?? []);
    w.calendarEvents(ds.calendarEvents ?? []);
    w.fundamentals(ds.fundamentals ?? []);
    w.sessions([...new Set(Object.values(ds.bars).flatMap((b) => b.map((x) => x.date)))].sort());
    w.finish(ds.info, { builtAt: 'deterministic', generator: 'synthetic.ts' });
  } catch (e) {
    w.abort();
    throw e;
  }
  return path;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { opts, pos } = args(rest);
  const log = (m: string) => console.log(m);
  switch (cmd) {
    case 'synthetic': {
      const p = writeSynthetic(typeof opts.out === 'string' ? opts.out : undefined);
      console.log(`Synthetic training market written to ${p}`);
      break;
    }
    case 'fetch':
    case 'build': {
      const provider = (opts.provider as string) ?? 'yahoo';
      if (!['yahoo', 'tiingo', 'stooq', 'csv'].includes(provider)) throw new Error(`Unknown provider ${provider}`);
      if (provider === 'yahoo') console.log('Note: Yahoo Finance data may only be used for personal, non-commercial purposes. The dataset stays on this computer.');
      const today = new Date().toISOString().slice(0, 10);
      const r = await buildHistoricalDataset({
        id: (opts.id as string) ?? 'us-historical',
        version: opts.version as string | undefined,
        provider: provider as 'yahoo',
        csvDir: opts['csv-dir'] as string | undefined,
        from: (opts.from as string) ?? '1995-01-03',
        to: (opts.to as string) ?? today,
        dataDir: dataDir(),
        symbols: typeof opts.symbols === 'string' ? opts.symbols.split(',').map((s) => s.trim().toUpperCase()) : undefined,
        fred: !opts['no-fred'],
        fredApiKey: process.env.FRED_API_KEY,
        sec: !opts['no-sec'],
        secUserAgent: process.env.SEC_USER_AGENT,
        tiingoApiKey: process.env.TIINGO_API_KEY,
        log,
      });
      console.log(`\nDataset: ${r.path}`);
      if (r.notes.length) console.log(`Coverage notes (${r.notes.length}):\n  - ${r.notes.slice(0, 40).join('\n  - ')}${r.notes.length > 40 ? `\n  … ${r.notes.length - 40} more (see the app's Data page)` : ''}`);
      break;
    }
    case 'validate': {
      const paths = pos.length ? pos : datasetPaths();
      let failed = false;
      for (const p of paths) {
        const r = validateDataset(p);
        console.log(`${p}: ${r.stats.instruments} instruments, ${r.stats.bars} bars, ${r.stats.series} series — ${r.errors.length} errors, ${r.warnings.length} warnings`);
        for (const e of r.errors.slice(0, 20)) console.log(`  ERROR ${e}`);
        for (const w of r.warnings.slice(0, 20)) console.log(`  warn  ${w}`);
        if (r.errors.length) failed = true;
      }
      if (failed) process.exitCode = 1;
      break;
    }
    case 'info': {
      const paths = datasetPaths();
      if (!paths.length) console.log(`No datasets in ${join(dataDir(), 'datasets')}. Run "npm run data:synthetic" or "npm run data:fetch".`);
      for (const p of paths) {
        const md = new SqliteMarketData(p);
        const i = md.info();
        console.log(`${i.id}@${i.version} ${i.synthetic ? '(synthetic)' : ''} ${i.startDate} → ${i.endDate}, ${md.instruments().length} instruments\n  ${p}`);
        md.close();
      }
      break;
    }
    default:
      console.log('Usage: cli.ts synthetic | fetch --provider yahoo|tiingo|stooq|csv [...] | validate [path] | info');
      process.exitCode = cmd ? 1 : 0;
  }
}

const invoked = process.argv[1] && (process.argv[1].endsWith('cli.ts') || process.argv[1].endsWith('cli.js'));
if (invoked) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
