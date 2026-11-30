/**
 * Mystery-mode presentation: shifts every date by a whole number of weeks so
 * the start maps to the first week of "Year 1" (shown as 2000 internally),
 * masks explicit years in text and, for historical datasets, replaces stock
 * names and tickers with neutral aliases. Applied server-side so the browser
 * never receives the real dates. Normal games pass through unchanged.
 */
import { addDays, diffDays, hashString, weekStart, type MarketData, type Simulation } from '@tradingsim/engine';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const ISO_IN_TEXT = /\b(\d{4}-\d{2}-\d{2})\b/g;
const TEXT_KEYS = new Set(['title', 'body', 'units', 'message', 'rule', 'memo', 'detail', 'description', 'name', 'label', 'reason', 'note', 'notes', 'explanation', 'finishReason', 'objective']);
const ID_KEYS = new Set(['instrumentId', 'underlyingId', 'targetInstrumentId', 'indexInstrumentId', 'dividendProxyId', 'equityId', 'bondId', 'key']);
/** Fields whose values embed real dates (SEC accession numbers, press-release URLs): dropped in mystery mode. */
const DROP_KEYS = new Set(['accession', 'sourceUrl', 'fileNumber']);
const ANCHOR = '2000-01-03';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A shifted date written for reading inside text ("11 Jan Year 1"), matching the web app's format. */
function readableDate(d: string): string {
  return `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]} Year ${+d.slice(0, 4) - 1999}`;
}
/** First words too generic to alias on their own. */
const COMMON_WORDS = new Set(['general', 'american', 'united', 'international', 'first', 'national', 'bank', 'southern', 'texas', 'applied', 'advanced', 'walt', 'eli', 'home', 'best', 'charles', 'simon', 'realty', 'american', 'delta', 'dow', 'ford', 'target', 'gap', 'the', 'h.', 'wm.', 'j.']);

export class Presenter {
  readonly mystery: boolean;
  private offset = 0;
  private aliasId = new Map<string, string>();
  private realId = new Map<string, string>();
  private aliasSym = new Map<string, string>();
  private names: Array<[RegExp, string]> = [];

  constructor(sim: Simulation, md: MarketData) {
    this.mystery = sim.config.mystery;
    if (!this.mystery) return;
    this.offset = diffDays(weekStart(sim.state.startDecisionDate), ANCHOR);
    if (md.info().synthetic) return;
    for (const inst of md.instruments()) {
      if (inst.kind !== 'stock') continue;
      const code = (hashString(inst.id + sim.config.id) % 46656).toString(36).toUpperCase().padStart(3, 'X');
      const sym = `${(inst.sector ?? 'CO').slice(0, 3).toUpperCase()}-${code}`;
      const id = `M:${sym}`;
      this.aliasId.set(inst.id, id);
      this.realId.set(id, inst.id);
      this.aliasSym.set(inst.symbol, sym);
      const alias = `${inst.sector ?? 'Listed'} company ${code}`;
      const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // Full name first (so legal suffixes disappear with it), then the short form.
      const short = inst.name.replace(/,?\s+(Inc|Corp|Corporation|Company|Co|Ltd|plc|Holdings|Group)\.?$/i, '').replace(/\s+\(.*\)$/, '');
      this.names.push([new RegExp(`${esc(inst.name)}(?!\\w)`, 'g'), alias]);
      if (short !== inst.name && short.length >= 3) this.names.push([new RegExp(`\\b${esc(short.replace(/\s*&$/, ''))}\\b`, 'g'), alias]);
      // A distinctive first word ("JPMorgan", "Lehman") is often used on its own.
      const first = inst.name.split(/\s+/)[0].replace(/[^\w.&'-]/g, '');
      if (first.length >= 4 && !COMMON_WORDS.has(first.toLowerCase()) && first !== short) this.names.push([new RegExp(`\\b${esc(first)}\\b`, 'g'), alias]);
      this.names.push([new RegExp(`\\(${esc(inst.symbol)}\\)`, 'g'), `(${sym})`]);
    }
  }

  date(d: string): string {
    return this.offset ? addDays(d, -this.offset) : d;
  }
  undate(d: string): string {
    return this.offset ? addDays(d, this.offset) : d;
  }

  id(x: string): string {
    if (!this.mystery) return x;
    if (x.startsWith('OPT|')) {
      const [, u, e, r, k] = x.split('|');
      return `OPT|${this.id(u)}|${this.date(e)}|${r}|${k}`;
    }
    if (x.startsWith('FUT|')) {
      const [, root, e] = x.split('|');
      return `FUT|${root}|${this.date(e)}`;
    }
    return this.aliasId.get(x) ?? x;
  }

  unid(x: string): string {
    if (!this.mystery) return x;
    if (x.startsWith('OPT|')) {
      const [, u, e, r, k] = x.split('|');
      return `OPT|${this.unid(u)}|${this.undate(e)}|${r}|${k}`;
    }
    if (x.startsWith('FUT|')) {
      const [, root, e] = x.split('|');
      return `FUT|${root}|${this.undate(e)}`;
    }
    return this.realId.get(x) ?? x;
  }

  text(s: string): string {
    if (!this.mystery) return s;
    const kept: string[] = [];
    let out = s.replace(ISO_IN_TEXT, (m) => {
      kept.push(readableDate(this.date(m)));
      return `\u0000${kept.length - 1}\u0000`;
    });
    for (const [re, alias] of this.names) out = out.replace(re, alias);
    out = out.replace(/\b(1[89]\d{2}|20\d{2})s?\b/g, '[year]');
    for (const [real, sym] of this.aliasSym) out = out.replace(new RegExp(`\\b${real.replace(/[.^]/g, '\\$&')}\\b(?=[ ,.;:)])`, 'g'), sym);
    return out.replace(/\u0000(\d+)\u0000/g, (_m, i) => kept[+i]);
  }

  /** Deep-transform a JSON-able payload for output. */
  out<T>(payload: T): T {
    if (!this.mystery) return payload;
    const walk = (v: unknown, key?: string): unknown => {
      if (typeof v === 'string') {
        if (ISO.test(v)) return this.date(v);
        if (key && ID_KEYS.has(key)) return this.id(v);
        if (key === 'id' && (v.includes(':') || v.includes('|'))) return this.id(v);
        if (key === 'symbol') return this.aliasSym.get(v) ?? this.text(v);
        if (key && TEXT_KEYS.has(key)) return this.text(v);
        // Any other string (for example an id) with an embedded date gets the same shift.
        return v.replace(ISO_IN_TEXT, (m) => this.date(m));
      }
      if (Array.isArray(v)) return v.map((x) => (key === 'instruments' || key === 'ids' ? (typeof x === 'string' ? this.id(x) : walk(x)) : walk(x, key === 'notes' || key === 'warnings' || key === 'strengths' || key === 'weaknesses' || key === 'perspectives' || key === 'coverageNotes' ? 'note' : undefined)));
      if (v && typeof v === 'object') {
        if (typeof (v as { toJSON?: unknown }).toJSON === 'function' && !(v instanceof Date)) return walk((v as { toJSON: () => unknown }).toJSON(), key);
        const o: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(v)) {
          if (DROP_KEYS.has(k)) continue;
          o[k] = walk(x, k);
        }
        return o;
      }
      return v;
    };
    return walk(payload) as T;
  }

  /** Transform incoming identifiers and dates in a request body. */
  in<T>(payload: T): T {
    if (!this.mystery) return payload;
    const walk = (v: unknown, key?: string): unknown => {
      if (typeof v === 'string') {
        if (ISO.test(v)) return this.undate(v);
        if (key && (ID_KEYS.has(key) || key === 'instrumentId')) return this.unid(v);
        return v;
      }
      if (Array.isArray(v)) return v.map((x) => walk(x, key));
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
      return v;
    };
    return walk(payload) as T;
  }
}

export function displayYear(maskedDate: string): number {
  return +maskedDate.slice(0, 4) - 1999;
}
