import { useState, type ReactNode } from 'react';
import { GLOSSARY, GLOSSARY_BY_ID } from '../content/glossary';
import { useApp } from '../context';
import { Drawer } from './ui';

/** Financial term with an on-hover explanation when hints are enabled. */
export function Term({ id, children }: { id: string; children?: ReactNode }) {
  const { hints, openTerm } = useApp();
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const t = GLOSSARY_BY_ID.get(id);
  const label = children ?? t?.term ?? id;
  if (!hints || !t) return <>{label}</>;
  return (
    <span
      className="term"
      tabIndex={0}
      onMouseEnter={(e) => setPos({ x: e.clientX, y: e.clientY })}
      onMouseLeave={() => setPos(null)}
      onFocus={(e) => {
        const r = (e.target as HTMLElement).getBoundingClientRect();
        setPos({ x: r.left, y: r.bottom });
      }}
      onBlur={() => setPos(null)}
      onClick={(e) => {
        e.stopPropagation();
        openTerm(id);
      }}
    >
      {label}
      {pos && (
        <span className="tooltip" style={{ left: Math.min(pos.x + 10, window.innerWidth - 360), top: Math.min(pos.y + 14, window.innerHeight - 160) }}>
          <b>{t.term}</b>
          {t.short}
          <span className="muted small" style={{ display: 'block', marginTop: 4 }}>
            Click for more
          </span>
        </span>
      )}
    </span>
  );
}

export function TermDrawer() {
  const { termId, openTerm } = useApp();
  if (!termId) return null;
  const t = GLOSSARY_BY_ID.get(termId);
  if (!t) return null;
  const related = GLOSSARY.filter((x) => x.category === t.category && x.id !== t.id).slice(0, 8);
  return (
    <Drawer title={t.term} onClose={() => openTerm(undefined)}>
      <p className="muted small">{t.category}</p>
      <p>
        <b>{t.short}</b>
      </p>
      <p>{t.long}</p>
      {t.why && (
        <>
          <h4>Why it matters</h4>
          <p>{t.why}</p>
        </>
      )}
      {t.pitfalls && (
        <>
          <h4>Limitations and common misreadings</h4>
          <p>{t.pitfalls}</p>
        </>
      )}
      {t.example && (
        <>
          <h4>Example</h4>
          <p>{t.example}</p>
        </>
      )}
      <h4>Related</h4>
      <div className="row">
        {related.map((r) => (
          <button key={r.id} className="small" onClick={() => openTerm(r.id)}>
            {r.term}
          </button>
        ))}
      </div>
    </Drawer>
  );
}
