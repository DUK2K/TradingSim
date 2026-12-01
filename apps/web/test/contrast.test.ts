/**
 * Measures the colour contrast of the design tokens in styles.css against
 * WCAG 2.1 AA, for the default purple theme and the optional light theme: 4.5:1 for text (including secondary labels and chart text,
 * which use --text-2), 3:1 for form-control borders and the focus ring.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '..', 'src', 'styles.css'), 'utf8');

function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]));
}

function luminance(hex: string) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const purple = tokens(':root');
const light = { ...purple, ...tokens(':root.light') };
const TEXT = ['text', 'text-2', 'text-3', 'accent', 'pos', 'neg', 'warn', 'synthetic'];
const BACKGROUNDS = ['bg', 'surface', 'surface-2'];

describe.each([
  ['purple (default)', purple],
  ['light', light],
])('%s theme', (_name, t) => {
  it('has every token the checks need', () => {
    for (const k of [...TEXT, ...BACKGROUNDS, 'accent-ink', 'accent-soft', 'accent-2', 'pos-soft', 'neg-soft', 'warn-soft', 'synthetic-soft', 'line-strong', 'buy-ink', 'surface-3']) expect(t[k], k).toMatch(/^#/);
  });
  it.each(TEXT.flatMap((fg) => BACKGROUNDS.map((bg) => [fg, bg])))('text %s on %s meets 4.5:1', (fg, bg) => {
    expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(4.5);
  });
  it.each([
    ['accent-ink', 'accent'],
    ['text', 'accent-soft'],
    ['text-2', 'accent-soft'],
    ['accent', 'accent-soft'],
    ['pos', 'pos-soft'],
    ['neg', 'neg-soft'],
    ['warn', 'warn-soft'],
    ['synthetic', 'synthetic-soft'],
    ['text', 'warn-soft'],
    ['text', 'neg-soft'],
  ])('labels and banners: %s on %s meets 4.5:1', (fg, bg) => {
    expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(4.5);
  });
  it('buy and sell buttons have readable labels', () => {
    expect(contrast(t['buy-ink'], t.pos)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t['buy-ink'], t.neg)).toBeGreaterThanOrEqual(4.5);
  });
  it('the secondary accent and text stay readable on hover and raised surfaces', () => {
    for (const fg of ['text', 'text-2', 'accent', 'accent-2']) expect(contrast(t[fg], t['surface-3']), fg).toBeGreaterThanOrEqual(4.5);
  });
  it('light ink on the highlighted tile and the order slip is readable at every gradient stop', () => {
    for (const bg of ['feature-1', 'feature-2', 'feature-hover-1']) {
      for (const fg of ['feature-ink', 'feature-ink-2']) expect(contrast(t[fg], t[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('charts: candles stand out from the chart panel and axis labels are readable on it', () => {
    for (const fg of ['candle-up', 'candle-down', 'series-1', 'series-2']) expect(contrast(t[fg], t['chart-bg']), fg).toBeGreaterThanOrEqual(3);
    expect(contrast(t['text-2'], t['chart-bg'])).toBeGreaterThanOrEqual(4.5);
  });
  it('form borders and the focus ring meet 3:1 against surfaces', () => {
    expect(contrast(t['line-strong'], t.surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(t.accent, t.surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(t.accent, t.bg)).toBeGreaterThanOrEqual(3);
  });
});
