import { useEffect, useRef } from 'react';
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type SeriesMarker,
  type Time,
} from 'lightweight-charts';
import { isMystery } from '../format';
import { atr, bollinger, ema, macd, obv, rsi, sma, type Bar, type Point } from '../indicators';

function css(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}
/** A token colour with transparency (the chart library needs concrete colours). */
function alpha(name: string, a: number) {
  const c = css(name);
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c);
  return m ? `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})` : c;
}
/** The chart library needs concrete colours: resolve "var(--x)" references. */
function color(c: string) {
  const m = /^var\((--[\w-]+)\)$/.exec(c.trim());
  return m ? css(m[1]) : c;
}

function timeToIso(t: Time): string {
  if (typeof t === 'string') return t;
  if (typeof t === 'number') return new Date(t * 1000).toISOString().slice(0, 10);
  return `${t.year}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')}`;
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function label(t: Time) {
  const d = timeToIso(t);
  const y = +d.slice(0, 4);
  const yl = isMystery() ? `Y${y - 1999}` : String(y);
  return `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]} ${yl}`;
}
/** Axis ticks: years, months or days depending on zoom (TickMarkType 0/1/2). */
function tick(t: Time, type: number) {
  const d = timeToIso(t);
  const y = +d.slice(0, 4);
  const yl = isMystery() ? `Y${y - 1999}` : String(y);
  if (type === 0) return yl;
  if (type === 1) return MONTHS[+d.slice(5, 7) - 1];
  return String(+d.slice(8, 10));
}

function baseChart(el: HTMLElement): IChartApi {
  return createChart(el, {
    autoSize: true,
    layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: css('--text-2'), fontSize: 11, fontFamily: css('--font'), panes: { separatorColor: css('--line') } },
    grid: { vertLines: { visible: false }, horzLines: { color: css('--chart-grid'), style: 2 } },
    crosshair: { mode: CrosshairMode.Normal, vertLine: { color: css('--line-strong'), labelBackgroundColor: css('--surface-3') }, horzLine: { color: css('--line-strong'), labelBackgroundColor: css('--surface-3') } },
    rightPriceScale: { borderVisible: false },
    timeScale: { borderVisible: false, tickMarkFormatter: (t: Time, type: number) => tick(t, type) },
    localization: { timeFormatter: (t: Time) => label(t) },
  });
}

export interface IndicatorSet {
  sma20?: boolean;
  sma50?: boolean;
  sma200?: boolean;
  ema20?: boolean;
  bollinger?: boolean;
  volume?: boolean;
  rsi?: boolean;
  macd?: boolean;
  atr?: boolean;
  obv?: boolean;
}

/** A horizontal annotation from game state: a working order's price or the position's average cost. */
export interface PriceLineSpec {
  price: number;
  title: string;
  kind: 'order' | 'stop' | 'cost';
}

/**
 * The next playable week, drawn as a shaded area after the last known close.
 * Only the session dates are used (they are public in advance); no prices are
 * plotted, so the area can never reveal what happened next.
 */
export interface FutureZone {
  dates: string[];
  title: string;
  sub: string;
}

export function PriceChart({ bars, trades = [], type = 'candle', indicators = {}, compare = [], height = 420, visibleFrom, lines = [], future }: { bars: Bar[]; trades?: Array<{ date: string; action: string; quantity: string; price: number }>; type?: 'candle' | 'line'; indicators?: IndicatorSet; compare?: Array<{ label: string; color: string; bars: Bar[] }>; height?: number; visibleFrom?: string; lines?: PriceLineSpec[]; future?: FutureZone }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current || !bars.length) return;
    const chart = baseChart(ref.current);
    const pad = future && future.dates.length && future.dates[0] > bars[bars.length - 1].date ? future.dates.map((d) => ({ time: d })) : [];
    const up = css('--pos');
    const down = css('--neg');
    const comparing = compare.length > 0;
    const norm = (bs: Bar[]): Point[] => bs.map((b) => ({ time: b.date, value: (b.close / bs[0].close - 1) * 100 }));
    let main;
    if (comparing) {
      main = chart.addSeries(LineSeries, { color: css('--series-1'), lineWidth: 2, priceFormat: { type: 'custom', formatter: (v: number) => `${v.toFixed(1)}%` } });
      main.setData(norm(bars) as never);
      for (const c of compare) {
        const s = chart.addSeries(LineSeries, { color: color(c.color), lineWidth: 1, priceFormat: { type: 'custom', formatter: (v: number) => `${v.toFixed(1)}%` } });
        const first = c.bars.find((b) => b.date >= bars[0].date);
        if (first) s.setData(c.bars.filter((b) => b.date >= bars[0].date).map((b) => ({ time: b.date, value: (b.close / first.close - 1) * 100 })) as never);
      }
    } else if (type === 'candle') {
      main = chart.addSeries(CandlestickSeries, { upColor: up, downColor: down, borderVisible: false, wickUpColor: up, wickDownColor: down });
      main.setData([...bars.map((b) => ({ time: b.date, open: b.open, high: b.high, low: b.low, close: b.close })), ...pad] as never);
    } else {
      main = chart.addSeries(AreaSeries, { lineColor: css('--series-1'), topColor: css('--chart-area'), bottomColor: alpha('--series-1', 0), lineWidth: 2 });
      main.setData([...bars.map((b) => ({ time: b.date, value: b.close })), ...pad] as never);
    }
    if (!comparing) {
      const line = (pts: Point[], color: string, width = 1, pane = 0) => {
        const s = chart.addSeries(LineSeries, { color, lineWidth: width as 1, priceLineVisible: false, lastValueVisible: false }, pane);
        s.setData(pts as never);
        return s;
      };
      if (indicators.sma20) line(sma(bars, 20), css('--series-4'));
      if (indicators.sma50) line(sma(bars, 50), css('--series-2'));
      if (indicators.sma200) line(sma(bars, 200), css('--series-3'));
      if (indicators.ema20) line(ema(bars, 20), css('--series-3'));
      if (indicators.bollinger) {
        const bb = bollinger(bars);
        line(bb.upper, css('--series-5'));
        line(bb.lower, css('--series-5'));
        line(bb.mid, css('--line-strong'));
      }
      if (indicators.volume !== false) {
        const vol = chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false });
        vol.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
        const upV = alpha('--pos', 0.3);
        const downV = alpha('--neg', 0.3);
        vol.setData(bars.map((b, i) => ({ time: b.date, value: b.volume, color: i > 0 && b.close < bars[i - 1].close ? downV : upV })) as never);
      }
      let pane = 1;
      if (indicators.rsi) {
        const s = line(rsi(bars), css('--series-4'), 1, pane++);
        s.createPriceLine({ price: 70, color: css('--line-strong'), lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
        s.createPriceLine({ price: 30, color: css('--line-strong'), lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
      }
      if (indicators.macd) {
        const m = macd(bars);
        const p = pane++;
        const h = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, p);
        const upH = alpha('--pos', 0.5);
        const downH = alpha('--neg', 0.5);
        h.setData(m.hist.map((x) => ({ ...x, color: x.value >= 0 ? upH : downH })) as never);
        line(m.macd, css('--series-3'), 1, p);
        line(m.signal, css('--series-4'), 1, p);
      }
      if (indicators.atr) line(atr(bars), css('--series-2'), 1, pane++);
      if (indicators.obv) line(obv(bars), css('--series-3'), 1, pane++);
      for (const l of lines) {
        main.createPriceLine({ price: l.price, title: l.title, color: l.kind === 'cost' ? css('--text-3') : l.kind === 'stop' ? css('--warn') : css('--accent'), lineWidth: 1, lineStyle: l.kind === 'cost' ? 3 : 2, axisLabelVisible: true });
      }
      const panes = chart.panes() as Array<{ setStretchFactor?: (f: number) => void; setHeight: (h: number) => void }>;
      if (panes.length > 1) {
        panes[0].setStretchFactor?.(3);
        for (let i = 1; i < panes.length; i++) {
          if (panes[i].setStretchFactor) panes[i].setStretchFactor!(1);
          else panes[i].setHeight(100);
        }
      }
      const markers: SeriesMarker<Time>[] = trades
        .filter((t) => t.date >= bars[0].date)
        .map((t) => {
          const buy = t.action === 'buy' || t.action === 'cover';
          return { time: t.date as Time, position: buy ? 'belowBar' : 'aboveBar', color: buy ? up : down, shape: buy ? 'arrowUp' : 'arrowDown', text: `${t.action} ${t.quantity}` };
        });
      if (markers.length) createSeriesMarkers(main, markers.sort((a, b) => (timeToIso(a.time) < timeToIso(b.time) ? -1 : 1)));
    }
    chart.timeScale().fitContent();
    const lastShown = pad.length ? pad[pad.length - 1].time : bars[bars.length - 1].date;
    if (visibleFrom && !comparing && visibleFrom > bars[0].date) {
      try {
        chart.timeScale().setVisibleRange({ from: visibleFrom as Time, to: lastShown as Time });
      } catch {
        /* range outside data: keep fitContent */
      }
    }
    // Shade the next playable week (positioned from the time scale, kept in step with zoom and resize).
    let zone: HTMLDivElement | undefined;
    let disposed = false;
    const placeZone = () => {
      if (disposed || !zone || !ref.current) return;
      const x0 = chart.timeScale().timeToCoordinate(pad[0].time as Time);
      const plotWidth = ref.current.clientWidth - chart.priceScale('right').width();
      if (x0 === null || x0 > plotWidth) {
        zone.style.display = 'none';
        return;
      }
      const spacing = chart.timeScale().options().barSpacing;
      const left = Math.max(0, x0 - spacing / 2);
      zone.style.display = '';
      zone.style.left = `${left}px`;
      zone.style.width = `${Math.max(0, plotWidth - left)}px`;
    };
    if (pad.length && future && !comparing) {
      zone = document.createElement('div');
      zone.className = 'chart-future';
      zone.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      const b = document.createElement('b');
      b.textContent = future.title;
      label.append(b, future.sub);
      zone.append(label);
      ref.current.append(zone);
      chart.timeScale().subscribeVisibleLogicalRangeChange(placeZone);
      requestAnimationFrame(placeZone);
    }
    const ro = new ResizeObserver(() => requestAnimationFrame(placeZone));
    ro.observe(ref.current);
    return () => {
      disposed = true;
      ro.disconnect();
      if (zone) chart.timeScale().unsubscribeVisibleLogicalRangeChange(placeZone);
      zone?.remove();
      chart.remove();
    };
  }, [bars, trades, type, JSON.stringify(indicators), compare, visibleFrom, JSON.stringify(lines), JSON.stringify(future)]);
  return <div ref={ref} className="chart" style={{ height }} />;
}

export function LineChart({ series, height = 260, percent = false, money = false, histogram }: { series: Array<{ label: string; color: string; data: Point[]; width?: number }>; height?: number; percent?: boolean; money?: boolean; histogram?: { data: Point[]; color?: string } }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const chart = baseChart(ref.current);
    const fmt = percent
      ? { type: 'custom' as const, formatter: (v: number) => `${v.toFixed(1)}%` }
      : money
        ? { type: 'custom' as const, formatter: moneyAxis }
        : undefined;
    if (histogram) {
      const h = chart.addSeries(HistogramSeries, { color: color(histogram.color ?? 'var(--accent)'), priceFormat: fmt });
      h.setData(histogram.data as never);
    }
    for (const s of series) {
      if (!s.data.length) continue;
      const ls = chart.addSeries(LineSeries, { color: color(s.color), lineWidth: (s.width ?? 2) as 1, priceFormat: fmt, priceLineVisible: false });
      ls.setData(s.data as never);
    }
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [series, percent, money, histogram]);
  return (
    <div>
      <div ref={ref} className="chart" style={{ height }} />
      {series.length > 1 && (
        <div className="legend">
          {series.map((s) => (
            <span key={s.label}>
              <i style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Account values on a price axis: $104.2k rather than 104200.00. */
function moneyAxis(v: number) {
  const abs = Math.abs(v);
  const s = abs >= 10_000 ? (abs / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 }) + 'k' : abs.toLocaleString('en-US', { maximumFractionDigits: 0 });
  return (v < 0 ? '-' : '') + '$' + s;
}

export function Sparkline({ values, width = 90, height = 26 }: { values: number[]; width?: number; height?: number }) {
  if (!values || values.length < 2) return <svg width={width} height={height} />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * width},${height - ((v - min) / (max - min || 1)) * (height - 2) - 1}`).join(' ');
  const up = values[values.length - 1] >= values[0];
  return (
    <svg width={width} height={height} aria-hidden>
      <polyline points={pts} fill="none" stroke={up ? 'var(--pos)' : 'var(--neg)'} strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

export function BarsH({ rows, format }: { rows: Array<{ label: string; value: number }>; format: (v: number) => string }) {
  const max = Math.max(1e-9, ...rows.map((r) => Math.abs(r.value)));
  return (
    <div className="bars-h">
      {rows.map((r) => (
        <div className="bar" key={r.label}>
          <span className="nowrap" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.label}>
            {r.label}
          </span>
          <span className="track">
            <span className="fill" style={{ left: r.value >= 0 ? '50%' : `${50 - (Math.abs(r.value) / max) * 50}%`, width: `${(Math.abs(r.value) / max) * 50}%`, background: r.value >= 0 ? 'var(--pos)' : 'var(--neg)' }} />
          </span>
          <span className={`num right ${r.value >= 0 ? 'pos' : 'neg'}`}>{format(r.value)}</span>
        </div>
      ))}
    </div>
  );
}

export function PayoffChart({ points, spot, breakevens }: { points: Array<{ price: number; pnl: number }>; spot: number; breakevens: number[] }) {
  if (!points.length) return null;
  const W = 600;
  const H = 220;
  const xs = points.map((p) => p.price);
  const ys = points.map((p) => p.pnl);
  const xmin = Math.min(...xs);
  const xmax = Math.max(...xs);
  const ymin = Math.min(0, ...ys);
  const ymax = Math.max(0, ...ys);
  const X = (x: number) => ((x - xmin) / (xmax - xmin || 1)) * (W - 40) + 30;
  const Y = (y: number) => H - 20 - ((y - ymin) / (ymax - ymin || 1)) * (H - 40);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${X(p.price).toFixed(1)},${Y(p.pnl).toFixed(1)}`).join(' ');
  return (
    <div className="payoff">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <line x1={30} x2={W - 10} y1={Y(0)} y2={Y(0)} stroke="var(--border)" />
        <line x1={X(spot)} x2={X(spot)} y1={10} y2={H - 20} stroke="var(--accent)" strokeDasharray="4 3" />
        {breakevens.map((b) => (
          <line key={b} x1={X(b)} x2={X(b)} y1={10} y2={H - 20} stroke="var(--warn)" strokeDasharray="2 3" />
        ))}
        <path d={path} fill="none" stroke="var(--pos)" strokeWidth={2} />
        <text x={32} y={14} fill="var(--muted)" fontSize="11">P&L at expiration</text>
        <text x={X(spot) + 4} y={H - 24} fill="var(--accent)" fontSize="11">spot {spot.toFixed(2)}</text>
        <text x={32} y={H - 4} fill="var(--muted)" fontSize="10">{xmin.toFixed(0)}</text>
        <text x={W - 40} y={H - 4} fill="var(--muted)" fontSize="10">{xmax.toFixed(0)}</text>
      </svg>
    </div>
  );
}

/** Market heatmap tiles coloured by return. */
export function Heatmap({ items, onClick }: { items: Array<{ id: string; label: string; value: number | null; group?: string }>; onClick?: (id: string) => void }) {
  const color = (v: number | null) => {
    if (v === null) return 'var(--surface-3)';
    const a = Math.min(1, Math.abs(v) / 0.08);
    return `color-mix(in srgb, ${v >= 0 ? 'var(--pos)' : 'var(--neg)'} ${Math.round(25 + 55 * a)}%, var(--surface))`;
  };
  return (
    <div className="heatmap">
      {items.map((i) => (
        <div key={i.id} className="tile" style={{ background: color(i.value) }} onClick={() => onClick?.(i.id)} title={i.group}>
          <b>{i.label}</b>
          <span>{i.value === null ? '—' : `${i.value >= 0 ? '+' : ''}${(i.value * 100).toFixed(1)}%`}</span>
        </div>
      ))}
    </div>
  );
}
