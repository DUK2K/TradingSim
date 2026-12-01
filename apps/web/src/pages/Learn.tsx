import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { Badge, Card, Tabs, useAsync } from '../components/ui';
import { GLOSSARY } from '../content/glossary';
import { useApp } from '../context';

export default function Learn() {
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') ?? 'glossary') as 'glossary' | 'rules' | 'academy' | 'data';
  const { openTerm } = useApp();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const terms = useMemo(() => GLOSSARY.filter((t) => (!cat || t.category === cat) && (!q || `${t.term} ${t.short} ${t.long}`.toLowerCase().includes(q.toLowerCase()))), [q, cat]);
  const presets = useAsync<any>(() => api.get('/api/presets'), []);
  const datasets = useAsync<any[]>(() => api.get('/api/datasets'), []);
  return (
    <div className="col">
      <h1>Learn</h1>
      <Tabs value={tab} onChange={(t) => setSp({ tab: t })} options={[['glossary', 'Glossary'], ['rules', 'How the simulator works'], ['academy', 'Beginner academy'], ['data', 'Data and limitations']]} />
      {tab === 'glossary' && (
        <>
          <div className="row">
            <input placeholder="Search terms" value={q} onChange={(e) => setQ(e.target.value)} />
            <select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All topics</option>{[...new Set(GLOSSARY.map((t) => t.category))].map((c) => <option key={c}>{c}</option>)}</select>
            <span className="small muted">Hints can be switched on or off in Settings. They explain concepts; they never tell you what to buy.</span>
          </div>
          <div className="grid g3">
            {terms.map((t) => (
              <button key={t.id} className="choice" onClick={() => openTerm(t.id)}>
                <b>{t.term}</b> <span className="small muted">{t.category}</span>
                <div className="small">{t.short}</div>
              </button>
            ))}
          </div>
        </>
      )}
      {tab === 'rules' && (
        <div className="grid g2">
          <Card title="A round = one calendar week" icon="cal">
            <p>You decide after the close of the last session of a week. When you advance, every session of the next week is processed day by day: corporate actions at the open, order matching, fees, dividends, interest and borrow costs, margin checks and expirations at the close.</p>
            <p>Orders placed now can first execute at the <b>next session's open</b>. They never fill at a price from a session that had already closed.</p>
          </Card>
          <Card title="Execution with daily bars" icon="chart">
            <ul className="small">
              <li>Market orders fill at the open plus a modelled spread and slippage.</li>
              <li>Limit orders fill only if the modelled ask (buy) or bid (sell) reached the limit; gaps fill at the open.</li>
              <li>Stops trigger when the price trades through them; gaps fill at the open, which can be worse than the stop.</li>
              <li>When both legs of a bracket could have triggered in one day, the stop-loss is assumed first (conservative).</li>
              <li>Orders above 10 % of a day's volume fill partially; the rest keeps working.</li>
              <li>Mutual funds trade at the next closing NAV.</li>
            </ul>
          </Card>
          <Card title="Accounting" icon="wallet">
            <p className="small">Every cash movement is a balanced double-entry journal (see Portfolio → Ledger). Lots are first-in first-out. Dividends accrue on the ex-date and are paid on the pay date. Splits adjust share counts, cost per share and working orders. Delisted companies settle at their recorded terms — failures are not removed from history.</p>
          </Card>
          <Card title="No look-ahead" icon="clock">
            <p className="small">The server answers every request as of the decision point: prices up to the last close; news, filings and economic releases published by the end of the week; economic data as first released (with vintages) and revisions only once published. Delisting dates and future index membership are hidden.</p>
            <p className="small">The full rules are in <code>SIMULATION_RULES.md</code> in the project folder.</p>
          </Card>
        </div>
      )}
      {tab === 'academy' && (
        <Card title="Beginner academy" icon="bulb">
          <p className="muted">Lessons run on the synthetic training market with dates shown relative (Year 1, Year 2…). Each lesson introduces a little more. Start one from <a href="#/">Games → New game → Beginner academy</a>.</p>
          <ol>{(presets.data?.scenarios ?? []).filter((s: any) => s.mode === 'academy').map((s: any) => <li key={s.id} style={{ marginBottom: 8 }}><b>{s.name}</b> — {s.objective} <span className="small muted">({s.description})</span></li>)}</ol>
        </Card>
      )}
      {tab === 'data' && (
        <div className="col">
          {(datasets.data ?? []).map((d) => (
            <Card key={d.id} title={<>{d.name ?? d.id} <span className={`badge ${d.synthetic ? 'synthetic' : 'historical'}`}>{d.synthetic ? 'Practice market' : 'Historical'}</span></>}>
              <p className="small">{d.description}</p>
              <p className="small muted">Version {d.version} · {d.startDate} → {d.endDate} · {d.instruments} instruments · sources: {(d.sources ?? []).join(', ')}</p>
              {d.coverageNotes?.length > 0 && <details open={!d.synthetic}><summary className="small">Coverage notes ({d.coverageNotes.length})</summary><ul className="small">{d.coverageNotes.map((n: string) => <li key={n}>{n}</li>)}</ul></details>}
            </Card>
          ))}
          <Card title="Known limitations" icon="shield">
            <ul className="small">
              <li>Daily bars only: the order of intraday highs and lows is unknown, so a conservative policy is used.</li>
              <li>Bid–ask spreads, slippage and borrow fees are modelled, not historical.</li>
              <li>Options and futures are synthetic (model-priced).</li>
              <li>Point-in-time index membership is not available from free sources; the universe was curated with present-day knowledge and includes failed and acquired companies where data exist.</li>
              <li>Historical consensus forecasts and analyst estimates are not available (no forward P/E).</li>
              <li>Taxes are not modelled.</li>
            </ul>
          </Card>
        </div>
      )}
    </div>
  );
}
