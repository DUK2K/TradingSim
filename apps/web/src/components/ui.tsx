import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../context';
import { provenanceLabel } from '../format';
import { Icon, instrumentIconPath, type IconName } from './icons';

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | undefined; error: Error | undefined; loading: boolean; reload: () => void } {
  const [state, setState] = useState<{ data?: T; error?: Error; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: undefined }));
    fnRef.current().then(
      (data) => live && setState({ data, loading: false }),
      (error) => live && setState({ error, loading: false }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data: state.data, error: state.error, loading: state.loading, reload };
}

/** A rounded card; its heading carries an optional round icon and controls on the right. */
export function Card({ title, icon, actions, children, className = '', flush, id }: { title?: ReactNode; icon?: IconName; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean; id?: string }) {
  return (
    <section className={`card ${flush ? 'flush' : ''} ${className}`} id={id} aria-label={typeof title === 'string' ? title : undefined}>
      {(title || actions) && (
        <CardHead icon={icon ? <Icon name={icon} /> : undefined} title={title}>
          {actions}
        </CardHead>
      )}
      {children}
    </section>
  );
}

/** Page title with an optional line of context and actions on the right. */
export function PageHead({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}

/** An unboxed section: heading, optional aside/actions, content. */
export function Section({ title, aside, actions, children, className = '', id }: { title?: ReactNode; aside?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section className={`section ${className}`} id={id} aria-label={typeof title === 'string' ? title : undefined}>
      {(title || actions || aside) && (
        <div className="section-head">
          {title && <h2>{title}</h2>}
          {(aside || actions) && (
            <div className="row">
              {aside && <span className="aside">{aside}</span>}
              {actions}
            </div>
          )}
        </div>
      )}
      {children}
    </section>
  );
}

/** A strip of key figures separated by hairlines. */
export function Figures({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="figures" role="group" aria-label={label}>
      {children}
    </div>
  );
}

export function Figure({ label, value, sub, hero, className }: { label: ReactNode; value: ReactNode; sub?: ReactNode; hero?: boolean; className?: string }) {
  return (
    <div className={`figure ${hero ? 'hero' : ''}`}>
      <span className="label">{label}</span>
      <span className={`value ${className ?? ''}`}>{value}</span>
      {sub !== undefined && sub !== null && <span className="sub">{sub}</span>}
    </div>
  );
}

/** Secondary information behind a clearly labelled disclosure ("Show details"). */
export function More({ label = 'Show details', children, open }: { label?: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details className="more" open={open}>
      <summary>{label}</summary>
      <div className="more-body">{children}</div>
    </details>
  );
}

export function Stat({ label, value, sub, className }: { label: ReactNode; value: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className="stat">
      <span className="label">{label}</span>
      <span className={`value ${className ?? ''}`}>{value}</span>
      {sub !== undefined && <span className="sub muted">{sub}</span>}
    </div>
  );
}

export function Badge({ kind, children }: { kind: string; children?: ReactNode }) {
  const { game } = useApp();
  // In a game on the fictional practice market everything is synthetic: that is said once when the game
  // opens (FictionalNotice), so repeating it on every item adds nothing.
  if (game?.dataset?.synthetic && (kind === 'synthetic' || kind === 'model')) return null;
  return <span className={`badge ${kind}`}>{children ?? provenanceLabel(kind)}</span>;
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="empty">
      <span className="spinner" /> {label}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: Error | string; onRetry?: () => void }) {
  return (
    <div className="banner error">
      <b>Something went wrong.</b> {typeof error === 'string' ? error : error.message} {onRetry && <button className="small" onClick={onRetry}>Retry</button>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Tabs<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: Array<[T, ReactNode]> }) {
  return (
    <div className="tabs" role="tablist">
      {options.map(([k, label]) => (
        <button key={k} role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * Positions the sliding highlight (`.ind`) of a segmented control under its
 * selected button, and keeps it there when the layout changes.
 */
export function useSegIndicator<E extends HTMLElement>(dep: unknown) {
  const ref = useRef<E>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const ind = el.querySelector<HTMLElement>(':scope > .ind');
      const on = el.querySelector<HTMLElement>(':scope > button.on');
      if (!ind) return;
      ind.style.opacity = on ? '1' : '0';
      if (on) {
        ind.style.left = `${on.offsetLeft}px`;
        ind.style.width = `${on.offsetWidth}px`;
      }
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [dep]);
  return ref;
}

export function Seg<T extends string>({ value, onChange, options, className = '', label }: { value: T; onChange: (v: T) => void; options: Array<[T, ReactNode]>; className?: string; label?: string }) {
  const ref = useSegIndicator<HTMLDivElement>(value);
  return (
    <div className={`seg ${className}`} ref={ref} role="group" aria-label={label}>
      <span className="ind" aria-hidden />
      {options.map(([k, l]) => (
        <button key={k} type="button" className={value === k ? 'on' : ''} aria-pressed={value === k} onClick={() => onChange(k)}>
          {l}
        </button>
      ))}
    </div>
  );
}

export const CloseIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
    <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

/** Progress ring: the week to play next (or the last week, once finished) out of the game's length. */
export function WeekRing({ played, total, active }: { played: number; total: number | null | undefined; active: boolean }) {
  const R = 38;
  const C = 2 * Math.PI * R;
  return (
    <div className="bigring">
      <svg className="ring" width="88" height="88" viewBox="0 0 88 88" role="img" aria-label={total ? `${played} of ${total} weeks played` : `${played} weeks played`}>
        <circle className="track" cx="44" cy="44" r={R} style={{ strokeWidth: 7 }} />
        {total ? <circle className="fill" cx="44" cy="44" r={R} style={{ strokeWidth: 7 }} strokeDasharray={C} strokeDashoffset={C * (1 - Math.min(1, played / total))} transform="rotate(-90 44 44)" /> : null}
      </svg>
      <span className="c" aria-hidden><b>{active ? played + 1 : played}</b><small>{total ? `of ${total}` : active ? 'next' : 'played'}</small></span>
    </div>
  );
}

/** Card heading with a round icon, a title and optional controls on the right. */
export function CardHead({ icon, title, children }: { icon?: ReactNode; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="card-h">
      <h2>
        {icon && <span className="ico" aria-hidden>{icon}</span>}
        {title}
      </h2>
      {children && <div className="end">{children}</div>}
    </div>
  );
}

const ID_COLOURS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)'];
/** Round identifier for an instrument (letters, not a company logo). */
export function IdBadge({ symbol, small }: { symbol: string; small?: boolean }) {
  const { instrumentMeta } = useApp();
  let h = 0;
  for (const c of symbol) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (
    <span className={`idbadge ${small ? 'sm' : ''}`} style={{ background: ID_COLOURS[h % ID_COLOURS.length] }} aria-hidden>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d={instrumentIconPath(instrumentMeta.get(symbol), symbol)} />
      </svg>
    </span>
  );
}

/** A change shown as a coloured chip with an arrow (the sign is always written too). */
export function Change({ value, text }: { value: number | null | undefined; text: string }) {
  const dir = value === null || value === undefined || value === 0 ? '' : value > 0 ? 'up' : 'down';
  return (
    <span className={`chg ${dir}`}>
      {dir && (
        <svg viewBox="0 0 10 10" aria-hidden>
          <path d={dir === 'up' ? 'M2 7l3-4 3 4' : 'M2 3l3 4 3-4'} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      )}
      {text}
    </span>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keeps keyboard focus inside a dialog while it is open: focus moves in when it opens,
 * Tab and Shift+Tab cycle through its controls, and focus returns to where it was when it closes.
 */
function useFocusTrap<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const before = document.activeElement as HTMLElement | null;
    if (!el.contains(document.activeElement)) (el.querySelector<HTMLElement>('[autofocus]') ?? el.querySelector<HTMLElement>(FOCUSABLE) ?? el).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.getClientRects().length > 0);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !el.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !el.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (before && document.contains(before)) before.focus();
    };
  }, []);
  return ref;
}

let dialogSeq = 0;

export function Modal({ title, onClose, children, wide, narrow }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean; narrow?: boolean }) {
  const ref = useFocusTrap<HTMLDivElement>();
  const [titleId] = useState(() => `dialog-title-${++dialogSeq}`);
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div ref={ref} tabIndex={-1} className={`modal ${narrow ? 'narrow' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} style={wide ? { width: 'min(1000px, 96vw)' } : undefined}>
        <header>
          <h2 id={titleId} style={{ margin: 0 }}>{title}</h2>
          <button className="ghost icon-btn" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </header>
        <div className="body">{children}</div>
      </div>
    </>
  );
}

export function Drawer({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  const ref = useFocusTrap<HTMLElement>();
  const [titleId] = useState(() => `dialog-title-${++dialogSeq}`);
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <aside ref={ref} tabIndex={-1} className="drawer" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header>
          <h2 id={titleId} style={{ margin: 0 }}>{title}</h2>
          <button className="ghost icon-btn" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </header>
        <div className="body">{children}</div>
      </aside>
    </>
  );
}

export interface Column<T> {
  key: string;
  label: ReactNode;
  render: (row: T) => ReactNode;
  sort?: (row: T) => number | string | null | undefined;
  num?: boolean;
  className?: string;
}

export function DataTable<T>({ rows, columns, onRow, rowClass, empty = 'Nothing to show.', initialSort, maxRows }: { rows: T[]; columns: Column<T>[]; onRow?: (row: T) => void; rowClass?: (row: T) => string; empty?: ReactNode; initialSort?: { key: string; dir: 1 | -1 }; maxRows?: number }) {
  const [sort, setSort] = useState(initialSort);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sort) return rows;
    return [...rows].sort((a, b) => {
      const x = col.sort!(a);
      const y = col.sort!(b);
      if (x === y) return 0;
      if (x === null || x === undefined) return 1;
      if (y === null || y === undefined) return -1;
      return (x < y ? -1 : 1) * sort.dir;
    });
  }, [rows, sort, columns]);
  if (!rows.length) return <Empty>{empty}</Empty>;
  const shown = maxRows ? sorted.slice(0, maxRows) : sorted;
  const sortBy = (c: Column<T>) => c.sort && setSort((s) => ({ key: c.key, dir: s?.key === c.key ? ((-s.dir) as 1 | -1) : -1 }));
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                className={`${c.num ? 'num' : ''} ${c.sort ? 'sortable' : ''}`}
                aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}
                tabIndex={c.sort ? 0 : undefined}
                onClick={() => sortBy(c)}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), sortBy(c))}
              >
                {c.label}
                {sort?.key === c.key && (
                  <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden style={{ marginLeft: 5, verticalAlign: 1 }}>
                    <path d={sort.dir === 1 ? 'M1 5.5L4 2.5L7 5.5' : 'M1 2.5L4 5.5L7 2.5'} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((r, i) => (
            <tr
              key={i}
              className={`${onRow ? 'clickable' : ''} ${rowClass?.(r) ?? ''}`}
              onClick={() => onRow?.(r)}
              tabIndex={onRow ? 0 : undefined}
              onKeyDown={onRow ? (e) => e.key === 'Enter' && e.target === e.currentTarget && onRow(r) : undefined}
            >
              {columns.map((c) => (
                <td key={c.key} className={`${c.num ? 'num' : ''} ${c.className ?? ''}`}>
                  {c.render(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {maxRows && sorted.length > maxRows && <div className="muted small" style={{ padding: 8 }}>Showing {maxRows} of {sorted.length}.</div>}
    </div>
  );
}
