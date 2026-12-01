import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, gameCmd } from '../api';
import { useApp } from '../context';

/**
 * Plays the next week (every trading day of it), then opens that week's review.
 * The button is disabled while the week runs, and the request carries the week
 * on screen, so a double click cannot play two weeks.
 */
export function AdvanceButton({ label = 'Play week', className = 'primary', compact }: { label?: string; className?: string; compact?: boolean }) {
  const { game, refresh, canTrade } = useApp();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const nav = useNavigate();
  if (!game || !canTrade) return null;
  const advance = async () => {
    if (busy) return;
    setBusy(true);
    setErr(undefined);
    try {
      const r = await api.post(gameCmd(game, 'advance'));
      refresh();
      nav(`/review?week=${r.weekIndex}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button
        className={`${className}${compact ? ' small' : ''}`}
        onClick={advance}
        disabled={busy}
        aria-label={busy ? 'Playing the week…' : `${label}: go to next week`}
        title="Process every trading day of the next week; waiting orders are checked against each day"
      >
        {busy ? <span className="spinner" /> : <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden><path d="M3 1.5v9l7.5-4.5z" fill="currentColor" /></svg>}
        <span className="lbl">{busy ? 'Playing…' : label}</span>
      </button>
      {err && (
        <div className="toast" role="alert" onClick={() => setErr(undefined)}>
          <span className="neg">{err}</span>
        </div>
      )}
    </>
  );
}
