import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { provenanceLabel } from '../format';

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

export function Card({ title, actions, children, className = '', flush }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={`card ${flush ? 'flush' : ''} ${className}`}>
      {(title || actions) && (
        <h3>
          <span>{title}</span>
          {actions && <span className="row">{actions}</span>}
        </h3>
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

export function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: Array<[T, ReactNode]> }) {
  return (
    <div className="seg">
      {options.map(([k, label]) => (
        <button key={k} type="button" className={value === k ? 'on' : ''} onClick={() => onChange(k)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className="modal" role="dialog" aria-modal="true" style={wide ? { width: 'min(1000px, 96vw)' } : undefined}>
        <header>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>
        <div className="body">{children}</div>
      </div>
    </>
  );
}

export function Drawer({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <aside className="drawer" role="dialog">
        <header>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="ghost" onClick={onClose} aria-label="Close">
            ✕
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

export function DataTable<T>({ rows, columns, onRow, empty = 'Nothing to show.', initialSort, maxRows }: { rows: T[]; columns: Column<T>[]; onRow?: (row: T) => void; empty?: ReactNode; initialSort?: { key: string; dir: 1 | -1 }; maxRows?: number }) {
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
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={`${c.num ? 'num' : ''} ${c.sort ? 'sortable' : ''}`} onClick={() => c.sort && setSort((s) => ({ key: c.key, dir: s?.key === c.key ? ((-s.dir) as 1 | -1) : -1 }))}>
                {c.label}
                {sort?.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((r, i) => (
            <tr key={i} className={onRow ? 'clickable' : ''} onClick={() => onRow?.(r)}>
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
