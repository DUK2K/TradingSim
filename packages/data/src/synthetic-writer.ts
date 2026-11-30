import { join } from 'node:path';
import { dataDir } from './paths.js';
import { SYNTHETIC_ID, generateSynthetic } from './synthetic.js';
import { DatasetWriter } from './writer.js';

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

