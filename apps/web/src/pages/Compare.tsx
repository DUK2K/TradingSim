import { useState } from 'react';
import { api } from '../api';
import { LineChart } from '../components/charts';
import { Badge, Card, CloseIcon, DataTable, ErrorBox, useAsync } from '../components/ui';
import { useApp } from '../context';
import { money, n, pct } from '../format';

const COLORS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--pos)', 'var(--warn)'];

export default function Compare() {
  const { profile } = useApp();
  const games = useAsync<any[]>(() => (profile ? api.get(`/api/games?profileId=${profile.id}`) : Promise.resolve([])), [profile?.id]);
  const [logs, setLogs] = useState<any[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [result, setResult] = useState<any>();
  const [err, setErr] = useState<string>();
  const [importMsg, setImportMsg] = useState<string>();
  const readFiles = async (files: FileList | null) => {
    if (!files) return;
    const out: any[] = [];
    for (const f of Array.from(files)) {
      try {
        out.push(JSON.parse(await f.text()));
      } catch {
        setErr(`${f.name} is not valid JSON.`);
      }
    }
    setLogs((l) => [...l, ...out]);
  };
  const run = async () => {
    setErr(undefined);
    try {
      setResult(await api.post('/api/compare', { logs, gameIds: picked }));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const importOne = async (log: any) => {
    try {
      const r = await api.post('/api/import', { profileId: profile!.id, log });
      setImportMsg(r.verified ? `Imported and verified: ${r.game.title}` : `Imported, but not verified: ${r.reason}`);
      games.reload();
    } catch (e) {
      setImportMsg((e as Error).message);
    }
  };
  return (
    <div className="col">
      <div className="page-title"><h1>Compare players</h1><span className="small muted">Load exported session logs (JSON) from other players or pick your own games.</span></div>
      <div className="grid g2">
        <Card title="Session log files" icon="download">
          <input type="file" accept="application/json,.json" multiple onChange={(e) => readFiles(e.target.files)} />
          <ul className="small">{logs.map((l, i) => <li key={i}>{l.player?.name ?? 'Player'} — {l.config?.title ?? 'unknown'} <button className="small" onClick={() => importOne(l)}>Import as game</button> <button className="small ghost icon-btn" aria-label={`Remove ${l.player?.name ?? 'player'}’s log`} title="Remove" onClick={() => setLogs((x) => x.filter((_, j) => j !== i))}><CloseIcon /></button></li>)}</ul>
          {importMsg && <div className="banner small">{importMsg}</div>}
        </Card>
        <Card title="Your games" icon="list">
          {(games.data ?? []).map((g) => (
            <label key={g.id} className="check" style={{ display: 'flex' }}>
              <input type="checkbox" checked={picked.includes(g.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, g.id] : p.filter((x) => x !== g.id)))} /> {g.title} <span className="muted small">week {g.weekIndex} · rules {g.rulesHash}</span>
            </label>
          ))}
        </Card>
      </div>
      <div className="row"><button className="primary" onClick={run} disabled={logs.length + picked.length < 1}>Compare</button></div>
      {err && <ErrorBox error={err} />}
      {result && (
        <>
          <div className={`banner ${result.rankable ? '' : 'warn'}`}>{result.rankingNote}</div>
          <Card title="Equity curves" icon="chart">
            <LineChart money height={280} series={result.rows.filter((r: any) => r.equity).map((r: any, i: number) => ({ label: r.label, color: COLORS[i % COLORS.length], data: r.equity.map((x: any) => ({ time: x.date, value: x.equity })) }))} />
          </Card>
          <Card flush title="Side by side" icon="users">
            <DataTable rows={result.rows} columns={[
              { key: 'l', label: 'Session', render: (r: any) => <><b>{r.label}</b> {r.verified ? <Badge kind="data_derived">verified by replay</Badge> : <Badge kind="educational_summary">not verified</Badge>}{r.reason && <div className="small muted">{r.reason}</div>}</> },
              { key: 'rh', label: 'Rules', render: (r: any) => <span className="mono small">{r.rulesHash ?? '—'}</span> },
              { key: 'ret', label: 'Return', render: (r: any) => pct(r.summary?.totalReturn), num: true, sort: (r: any) => r.summary?.totalReturn },
              { key: 'sh', label: 'Sharpe', render: (r: any) => n(r.summary?.sharpe, 2), num: true, sort: (r: any) => r.summary?.sharpe },
              { key: 'dd', label: 'Max DD', render: (r: any) => pct(r.summary?.maxDrawdown, 1), num: true },
              { key: 'v', label: 'Volatility', render: (r: any) => pct(r.summary?.volatility, 1, false), num: true },
              { key: 'lev', label: 'Max leverage', render: (r: any) => (r.summary ? `${n(r.summary.maxGrossLeverage, 2)}×` : '—'), num: true },
              { key: 'tr', label: 'Trades / week', render: (r: any) => n(r.tradingFrequency, 1), num: true },
              { key: 'c', label: 'Costs', render: (r: any) => (r.summary ? money(r.summary.commissions + r.summary.fees + r.summary.implicitCosts) : '—'), num: true },
              { key: 'wr', label: 'Win rate', render: (r: any) => pct(r.summary?.winRate, 0, false), num: true },
              { key: 'pa', label: 'Prediction acc.', render: (r: any) => pct(r.summary?.predictionAccuracy, 0, false), num: true },
              { key: 'al', label: 'End allocation', render: (r: any) => (r.allocationEnd ? <span className="small">cash {money(r.allocationEnd.cash, 0)} · long {money(r.allocationEnd.long, 0)}{r.allocationEnd.short ? ` · short ${money(r.allocationEnd.short, 0)}` : ''}</span> : '—') },
            ]} />
          </Card>
          {result.ranking && <Card title="Ranking (Sharpe ratio)"><ol>{result.ranking.map((l: string) => <li key={l}>{l}</li>)}</ol></Card>}
        </>
      )}
    </div>
  );
}
