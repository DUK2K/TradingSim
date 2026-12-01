import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, gameCmd } from '../api';
import { useApp } from '../context';

/** Moves the game forward one week (every trading day of it), then opens that week's review. */
export function AdvanceButton({ label = 'Next week ›', className = 'primary' }: { label?: string; className?: string }) {
  const { game, refresh, canTrade } = useApp();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const nav = useNavigate();
  if (!game || !canTrade) return null;
  const advance = async () => {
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
      <button className={className} onClick={advance} disabled={busy} aria-label="Go to next week" title="Process every trading day of the next week; waiting orders execute">
        {busy ? <span className="spinner" /> : null} {busy ? 'Processing the week…' : label}
      </button>
      {err && <span className="neg small" role="alert">{err}</span>}
    </>
  );
}
