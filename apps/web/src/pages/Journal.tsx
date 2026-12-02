import { useState } from 'react';
import { api, gameCmd } from '../api';
import { Term } from '../components/Term';
import { Badge, Card, DataTable, ErrorBox, Loading, Stat, Tabs, useAsync } from '../components/ui';
import { useApp } from '../context';
import { fmtDate, n, pct, price } from '../format';

export default function Journal() {
  const { game, refreshKey, refresh, canTrade } = useApp();
  const data = useAsync<any>(() => api.get(`/api/games/${game!.id}/journal`), [game!.id, refreshKey]);
  const insts = useAsync<any[]>(() => api.get(`/api/games/${game!.id}/instruments`), [game!.id]);
  const analytics = useAsync<any>(() => api.get(`/api/games/${game!.id}/analytics`), [game!.id, refreshKey]);
  const [tab, setTab] = useState<'entries' | 'new' | 'predict'>('entries');
  const [f, setF] = useState<any>({ confidence: 60 });
  const [p, setP] = useState<any>({ direction: 'up', horizonWeeks: 4, confidence: 60 });
  const [err, setErr] = useState<string>();
  const [revising, setRevising] = useState<any>();
  if (data.loading && !data.data) return <Loading />;
  if (data.error) return <ErrorBox error={data.error} />;
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setErr(undefined);
    try {
      const body: any = { ...f, revises: revising?.id };
      for (const k of ['priceTarget', 'expectedMovePct', 'timeframeWeeks', 'confidence']) if (body[k] === '' || body[k] === undefined) delete body[k];
      else body[k] = Number(body[k]);
      for (const k of Object.keys(body)) if (body[k] === '') delete body[k];
      await api.post(gameCmd(game!, 'journal'), body);
      setF({ confidence: 60 });
      setRevising(undefined);
      setTab('entries');
      refresh();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const predict = async () => {
    setErr(undefined);
    try {
      const body: any = { ...p, horizonWeeks: Number(p.horizonWeeks), confidence: Number(p.confidence) };
      if (p.targetPrice) body.targetPrice = Number(p.targetPrice);
      else delete body.targetPrice;
      if (p.movePct) body.movePct = Number(p.movePct);
      else delete body.movePct;
      await api.post(gameCmd(game!, 'predictions'), body);
      setP({ direction: 'up', horizonWeeks: 4, confidence: 60 });
      setTab('entries');
      refresh();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const stats = analytics.data?.predictions;
  const symbol = (id?: string) => (id ? insts.data?.find((i) => i.id === id)?.symbol ?? id : '');
  const finished = !canTrade;
  return (
    <div className="col">
      <div className="page-title">
        <h1>Investment journal</h1>
        <span className="small muted">Entries are sealed with the simulated date and a hash, so your original reasoning cannot be edited after outcomes are known (<Term id="hindsight">hindsight bias</Term>).</span>
      </div>
      <Tabs value={tab} onChange={setTab} options={[['entries', 'Entries & predictions'], ...(finished ? [] : ([['new', 'New entry'], ['predict', 'New prediction']] as Array<['new' | 'predict', string]>))]} />
      {err && <ErrorBox error={err} />}
      {tab === 'entries' && (
        <>
          {stats && (
            <div className="grid g4">
              <Card><Stat label="Predictions" value={`${stats.resolved} / ${stats.total}`} sub="resolved / made" /></Card>
              <Card><Stat label="Direction accuracy" value={pct(stats.directionAccuracy, 0, false)} sub={stats.smallSample ? 'Small sample (< 10)' : ''} /></Card>
              <Card><Stat label={<Term id="overconfidence">Mean Brier score</Term>} value={stats.meanBrier !== null ? n(stats.meanBrier, 3) : '—'} sub="0 = perfect, 0.25 = always 50 %" /></Card>
              <Card><Stat label="Target hit rate" value={pct(stats.targetHitRate, 0, false)} sub={stats.meanMagnitudeError !== null ? `Mean magnitude error ${n(stats.meanMagnitudeError, 1)} pts` : ''} /></Card>
            </div>
          )}
          {stats?.calibration?.length > 0 && (
            <Card title="Calibration" icon="target">
              <table><thead><tr><th>Stated confidence</th><th className="num">Predictions</th><th className="num">Mean confidence</th><th className="num">Actually right</th></tr></thead>
                <tbody>{stats.calibration.map((c: any) => <tr key={c.bucket}><td>{c.bucket}</td><td className="num">{c.count}</td><td className="num">{pct(c.meanConfidence, 0, false)}</td><td className="num">{pct(c.accuracy, 0, false)}</td></tr>)}</tbody></table>
              <p className="small muted">Well calibrated forecasts are right about as often as their stated confidence. Direction is judged with a neutral band of ±1 % × √(weeks).</p>
            </Card>
          )}
          <Card title="Predictions" icon="flag" flush>
            <DataTable rows={[...data.data.predictions].reverse()} empty="No predictions yet." columns={[
              { key: 'd', label: 'Made', render: (x: any) => fmtDate(x.date) },
              { key: 'i', label: 'Instrument', render: (x: any) => <b>{symbol(x.instrumentId)}</b> },
              { key: 'p', label: 'Prediction', render: (x: any) => <span className="small">{x.direction} over {x.horizonWeeks} wk{x.targetPrice ? `, target ${price(x.targetPrice)}` : ''}{x.movePct !== undefined ? `, ${x.movePct} %` : ''} · {x.confidence} % confident</span> },
              { key: 'r', label: 'Reference', render: (x: any) => price(x.referencePrice), num: true },
              { key: 'o', label: 'Outcome', render: (x: any) => x.outcome ? <span className="small"><b className={x.outcome.directionCorrect ? 'pos' : 'neg'}>{x.outcome.directionCorrect ? 'Right' : 'Wrong'}</b> · moved {n(x.outcome.realizedMovePct, 1)} %{x.outcome.targetReached !== undefined ? ` · target ${x.outcome.targetReached ? `hit ${fmtDate(x.outcome.targetReachedDate)}` : 'not reached'}` : ''} · Brier {x.outcome.brier}</span> : <span className="muted small">open until week {x.weekIndex + x.horizonWeeks}</span> },
            ]} />
          </Card>
          <Card title="Journal entries" icon="book">
            {data.data.entries.length === 0 ? <p className="muted">No entries yet. Writing down a hypothesis, the risks and an exit plan before trading makes it possible to learn from outcomes.</p> : [...data.data.entries].reverse().map((e: any) => (
              <div key={e.id} className="news-item">
                <div className="meta"><span>{fmtDate(e.date)}</span><span className="mono">{e.id}</span>{e.instrumentId && <span className="pill">{symbol(e.instrumentId)}</span>}{e.revises && <Badge kind="educational_summary">revision of {e.revises}</Badge>}<span className="mono small" title="Content hash">#{e.hash.slice(0, 10)}</span></div>
                <h4>{e.title}</h4>
                <dl className="kv-list small" style={{ gridTemplateColumns: 'auto 1fr' }}>
                  {e.hypothesis && <><dt>Hypothesis</dt><dd style={{ textAlign: 'left', fontFamily: 'inherit' }}>{e.hypothesis}</dd></>}
                  {e.expectedDirection && <><dt>Expectation</dt><dd style={{ textAlign: 'left', fontFamily: 'inherit' }}>{e.expectedDirection}{e.priceTarget ? `, target ${price(e.priceTarget)}` : ''}{e.expectedMovePct ? `, ${e.expectedMovePct} %` : ''}{e.timeframeWeeks ? ` within ${e.timeframeWeeks} weeks` : ''}{e.confidence ? ` (${e.confidence} % confident)` : ''}</dd></>}
                  {e.supportingInfo && <><dt>Evidence</dt><dd style={{ textAlign: 'left', fontFamily: 'inherit' }}>{e.supportingInfo}</dd></>}
                  {e.risks && <><dt>Risks</dt><dd style={{ textAlign: 'left', fontFamily: 'inherit' }}>{e.risks}</dd></>}
                  {e.exitPlan && <><dt>Exit plan</dt><dd style={{ textAlign: 'left', fontFamily: 'inherit' }}>{e.exitPlan}</dd></>}
                  {e.sizingRationale && <><dt>Position size</dt><dd style={{ textAlign: 'left', fontFamily: 'inherit' }}>{e.sizingRationale}</dd></>}
                  {e.body && <><dt>Notes</dt><dd style={{ textAlign: 'left', fontFamily: 'inherit' }}>{e.body}</dd></>}
                </dl>
                {!finished && <button className="small" onClick={() => { setRevising(e); setF({ title: `Revision: ${e.title}`, instrumentId: e.instrumentId, confidence: e.confidence ?? 60 }); setTab('new'); }}>Add a revision</button>}
              </div>
            ))}
          </Card>
        </>
      )}
      {tab === 'new' && (
        <Card title={revising ? `Revise ${revising.id} (the original stays unchanged)` : 'New journal entry'} icon="pen">
          <div className="grid g3">
            <label className="field span2">Title<input value={f.title ?? ''} onChange={set('title')} /></label>
            <label className="field">Instrument<select value={f.instrumentId ?? ''} onChange={set('instrumentId')}><option value="">(none)</option>{insts.data?.filter((i) => i.status === 'active').map((i) => <option key={i.id} value={i.id}>{i.symbol} — {i.name}</option>)}</select></label>
            <label className="field span3">Investment hypothesis<textarea value={f.hypothesis ?? ''} onChange={set('hypothesis')} placeholder="What do you believe, and why might the market be wrong?" /></label>
            <label className="field">Expected direction<select value={f.expectedDirection ?? ''} onChange={set('expectedDirection')}><option value="">—</option><option value="up">Up</option><option value="down">Down</option><option value="flat">Flat</option></select></label>
            <label className="field">Price target<input inputMode="decimal" value={f.priceTarget ?? ''} onChange={set('priceTarget')} /></label>
            <label className="field">Expected move %<input inputMode="decimal" value={f.expectedMovePct ?? ''} onChange={set('expectedMovePct')} /></label>
            <label className="field">Timeframe (weeks)<input inputMode="numeric" value={f.timeframeWeeks ?? ''} onChange={set('timeframeWeeks')} /></label>
            <label className="field">Confidence: {f.confidence} %<input type="range" min={50} max={100} value={f.confidence ?? 60} onChange={set('confidence')} /></label>
            <span />
            <label className="field span3">Relevant information<textarea value={f.supportingInfo ?? ''} onChange={set('supportingInfo')} placeholder="Data, filings, releases or news you relied on" /></label>
            <label className="field">Perceived risks<textarea value={f.risks ?? ''} onChange={set('risks')} /></label>
            <label className="field">Planned exit conditions<textarea value={f.exitPlan ?? ''} onChange={set('exitPlan')} placeholder="When would you sell, either way?" /></label>
            <label className="field">Position-sizing rationale<textarea value={f.sizingRationale ?? ''} onChange={set('sizingRationale')} /></label>
          </div>
          <div className="row" style={{ marginTop: 10 }}><button className="primary" onClick={save} disabled={!f.title}>Save sealed entry</button>{revising && <button onClick={() => { setRevising(undefined); setF({ confidence: 60 }); }}>Cancel revision</button>}</div>
        </Card>
      )}
      {tab === 'predict' && (
        <Card title="New prediction" icon="target">
          <div className="grid g4">
            <label className="field span2">Instrument<select value={p.instrumentId ?? ''} onChange={(e) => setP({ ...p, instrumentId: e.target.value })}><option value="">Choose…</option>{insts.data?.filter((i) => i.status === 'active').map((i) => <option key={i.id} value={i.id}>{i.symbol} — {i.name}</option>)}</select></label>
            <label className="field">Direction<select value={p.direction} onChange={(e) => setP({ ...p, direction: e.target.value })}><option value="up">Up</option><option value="down">Down</option><option value="flat">Flat</option></select></label>
            <label className="field">Horizon (weeks)<input inputMode="numeric" value={p.horizonWeeks} onChange={(e) => setP({ ...p, horizonWeeks: e.target.value })} /></label>
            <label className="field">Target price (optional)<input inputMode="decimal" value={p.targetPrice ?? ''} onChange={(e) => setP({ ...p, targetPrice: e.target.value })} /></label>
            <label className="field">Expected move % (optional)<input inputMode="decimal" value={p.movePct ?? ''} onChange={(e) => setP({ ...p, movePct: e.target.value })} /></label>
            <label className="field span2">Confidence the direction is right: {p.confidence} %<input type="range" min={50} max={100} value={p.confidence} onChange={(e) => setP({ ...p, confidence: e.target.value })} /></label>
            <label className="field" style={{ gridColumn: 'span 4' }}>Rationale<textarea value={p.rationale ?? ''} onChange={(e) => setP({ ...p, rationale: e.target.value })} /></label>
          </div>
          <p className="small muted">Resolved automatically at the horizon against split-adjusted closes. Direction, magnitude and timing are scored separately from profit.</p>
          <button className="primary" onClick={predict} disabled={!p.instrumentId}>Record prediction</button>
        </Card>
      )}
    </div>
  );
}
