import { useMemo, useState } from 'react';
import { api } from '../api';
import { LineChart, Sparkline } from '../components/charts';
import { Term } from '../components/Term';
import { Badge, Card, ErrorBox, Loading, useAsync } from '../components/ui';
import { useApp } from '../context';
import { fmtDate, fmtPeriod, n } from '../format';

const TERM_FOR: Record<string, string> = { Inflation: 'cpi', 'Labour market': 'unemployment', Growth: 'gdp', Rates: 'fed-funds', 'Yield curve': 'yield-curve' };

export default function Macro() {
  const { game, refreshKey } = useApp();
  const data = useAsync<any>(() => api.get(`/api/games/${game!.id}/macro`), [game!.id, refreshKey]);
  const cal = useAsync<any[]>(() => api.get(`/api/games/${game!.id}/calendar?days=45`), [game!.id, refreshKey]);
  const [sel, setSel] = useState<string>();
  const [years, setYears] = useState(5);
  // Strict view: drop values whose original release is not on record (modelled date, possibly revised value).
  const [strict, setStrict] = useState(false);
  const detail = useAsync<any>(() => (sel ? api.get(`/api/games/${game!.id}/macro/${sel}?years=${years}`) : Promise.resolve(null)), [sel, years, game!.id, refreshKey]);
  const groups = useMemo(() => {
    const g = new Map<string, any[]>();
    for (const s of data.data?.series ?? []) g.set(s.category, [...(g.get(s.category) ?? []), s]);
    return [...g.entries()];
  }, [data.data]);
  if (data.loading && !data.data) return <Loading />;
  if (data.error) return <ErrorBox error={data.error} onRetry={data.reload} />;
  const yc = data.data.yieldCurve;
  return (
    <div className="col">
      <div className="page-title">
        <h1>Economy</h1>
        <span className="small muted">Values as known at the simulated date. Revisions appear only after they were published.</span>
      </div>
      <div className="grid g3" style={{ alignItems: 'start' }}>
        <Card title={<Term id="yield-curve">Yield curve</Term>} className="span2">
          {yc.now.length > 1 ? (
            <YieldCurve now={yc.now} prev={yc.yearAgo} />
          ) : <p className="muted">Not enough Treasury yield series in this dataset.</p>}
        </Card>
        <Card title="Economic calendar (next 6 weeks)">
          {cal.loading ? <Loading /> : (cal.data ?? []).length === 0 ? <p className="muted">No scheduled releases known.</p> : (
            <div style={{ maxHeight: 260, overflowY: 'auto' }}><table><tbody>{cal.data!.map((c, i) => <tr key={i}><td className="small nowrap">{fmtDate(c.date)}</td><td className="small">{c.title}</td></tr>)}</tbody></table></div>
          )}
          <p className="small muted" style={{ marginTop: 6 }}>Only events scheduled in advance are listed; emergency decisions are not known before they happen. <Term id="consensus">Consensus forecasts</Term> are not available for historical data.</p>
        </Card>
      </div>
      {groups.map(([cat, list]) => (
        <Card key={cat} title={TERM_FOR[cat] ? <Term id={TERM_FOR[cat]}>{cat}</Term> : cat}>
          <div className="grid g4">
            {list.map((s: any) => (
              <button key={s.id} className={`choice ${sel === s.id ? 'on' : ''}`} onClick={() => setSel(s.id)}>
                <div className="row between"><b className="small">{s.name}</b>{s.provenance === 'synthetic' && <Badge kind="synthetic" />}</div>
                <div className="row between">
                  <span className="mono" style={{ fontSize: 16 }}>{s.latest ? n(s.latest.value, s.units === 'percent' ? 2 : 1) : '—'}</span>
                  <Sparkline values={s.spark} />
                </div>
                <div className="small muted">
                  {s.latest ? `${s.frequency === 'daily' ? fmtDate(s.latest.period) : `period ${fmtPeriod(s.latest.period, s.frequency)}`} · released ${fmtDate(s.latest.availableDate)}` : 'no data yet'}
                  {s.previous && ` · prev ${n(s.previous.value, 2)}`}
                  {s.yoyChangePct !== null && ` · ${n(s.yoyChangePct, 1)} % y/y`}
                </div>
                {s.firstRelease !== null && <div className="small warn">First reported as {n(s.firstRelease, 2)}; since revised.</div>}
                {s.vintageMode === 'revised_modeled_lag' ? <div className="small muted">Revised data; release date estimated</div> : s.latest?.estimated ? <div className="small muted">Reconstructed: the original release is not on record</div> : null}
              </button>
            ))}
          </div>
        </Card>
      ))}
      {sel && (
        <Card title={detail.data?.info?.name ?? sel} actions={<>
          <label className="check small"><input type="checkbox" checked={strict} onChange={(e) => setStrict(e.target.checked)} /> Only values with a recorded original release</label>
          <select value={years} onChange={(e) => setYears(Number(e.target.value))} aria-label="Period"><option value={2}>2y</option><option value={5}>5y</option><option value={10}>10y</option><option value={30}>30y</option></select>
        </>}>
          {detail.loading ? <Loading /> : detail.data && (
            <>
              {(() => {
                const est = detail.data.latest.filter((o: any) => o.estimated).length;
                return est > 0 ? <p className="small muted">{est} of {detail.data.latest.length} values shown are reconstructions (release date estimated, value possibly revised){strict ? ' and are hidden' : ''}.</p> : null;
              })()}
              <LineChart height={260} series={[
                { label: 'Latest known value', color: 'var(--accent)', data: detail.data.latest.filter((o: any) => !strict || !o.estimated).map((o: any) => ({ time: o.period, value: o.value })) },
                ...(detail.data.firstReleases.length ? [{ label: 'As first released', color: '#f59e0b', width: 1, data: detail.data.firstReleases.map((o: any) => ({ time: o.period, value: o.value })) }] : []),
              ]} />
              <p className="small muted">{detail.data.info.description ?? ''} Source: {detail.data.info.source}. Units: {detail.data.info.units}. Vintage handling: {detail.data.info.vintageMode.replace(/_/g, ' ')}.</p>
            </>
          )}
        </Card>
      )}
    </div>
  );
}

function YieldCurve({ now, prev }: { now: any[]; prev: any[] }) {
  const W = 640;
  const H = 200;
  const all = [...now, ...prev];
  const tmax = Math.max(...all.map((p) => p.tenor));
  const vmin = Math.min(0, ...all.map((p) => p.value));
  const vmax = Math.max(...all.map((p) => p.value)) * 1.1 || 1;
  const X = (t: number) => 40 + (Math.log(1 + t * 12) / Math.log(1 + tmax * 12)) * (W - 60);
  const Y = (v: number) => H - 24 - ((v - vmin) / (vmax - vmin)) * (H - 40);
  const path = (pts: any[]) => [...pts].sort((a, b) => a.tenor - b.tenor).map((p, i) => `${i ? 'L' : 'M'}${X(p.tenor)},${Y(p.value)}`).join(' ');
  const label = (t: number) => (t < 1 ? `${Math.round(t * 12)}M` : `${t}Y`);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 220 }}>
      {prev.length > 1 && <path d={path(prev)} fill="none" stroke="var(--muted)" strokeDasharray="4 3" strokeWidth={1.5} />}
      <path d={path(now)} fill="none" stroke="var(--accent)" strokeWidth={2.5} />
      {now.map((p) => <g key={p.id}><circle cx={X(p.tenor)} cy={Y(p.value)} r={3} fill="var(--accent)" /><text x={X(p.tenor)} y={Y(p.value) - 8} fontSize="10" textAnchor="middle" fill="var(--text)">{p.value.toFixed(2)}</text><text x={X(p.tenor)} y={H - 6} fontSize="10" textAnchor="middle" fill="var(--muted)">{label(p.tenor)}</text></g>)}
      <text x={44} y={14} fontSize="11" fill="var(--muted)">— now   - - one year earlier (%)</text>
    </svg>
  );
}
