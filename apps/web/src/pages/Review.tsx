import { useSearchParams } from 'react-router-dom';
import { api, enc } from '../api';
import { Term } from '../components/Term';
import { Badge, Card, DataTable, ErrorBox, Loading, Stat, useAsync } from '../components/ui';
import { useApp } from '../context';
import { cls, fmtDate, money, pct, price, qty } from '../format';

export default function Review() {
  const { game, refreshKey } = useApp();
  const [sp, setSp] = useSearchParams();
  const index = useAsync<any[]>(() => api.get(`/api/games/${game!.id}/reviews`), [game!.id, refreshKey]);
  const list = index.data ?? [];
  const latest = list.length ? list[list.length - 1].weekIndex : 0;
  const wanted = Number(sp.get('week') ?? latest);
  const week = list.some((x) => x.weekIndex === wanted) ? wanted : latest;
  const one = useAsync<any>(() => (week ? api.get(`/api/games/${game!.id}/reviews/${week}`) : Promise.resolve(null)), [game!.id, week, refreshKey]);
  if ((index.loading && !index.data) || (one.loading && !one.data)) return <Loading />;
  if (index.error) return <ErrorBox error={index.error} />;
  if (one.error) return <ErrorBox error={one.error} />;
  if (!list.length || !one.data) return <Card title="Weekly review"><p className="muted">Reviews appear after you advance the first week.</p></Card>;
  const r = one.data;
  return (
    <div className="col">
      <div className="page-title">
        <h1>Week {r.weekIndex} review <span className="muted small">{fmtDate(r.sessions[0])} – {fmtDate(r.to)}</span></h1>
        <div className="row">
          <button className="small" disabled={r.weekIndex <= 1} onClick={() => setSp({ week: String(r.weekIndex - 1) })}>◂ Previous</button>
          <select value={r.weekIndex} onChange={(e) => setSp({ week: e.target.value })}>{list.map((x) => <option key={x.weekIndex} value={x.weekIndex}>Week {x.weekIndex} ({x.changePct >= 0 ? '+' : ''}{x.changePct.toFixed(2)} %)</option>)}</select>
          <button className="small" disabled={r.weekIndex >= latest} onClick={() => setSp({ week: String(r.weekIndex + 1) })}>Next ▸</button>
        </div>
      </div>
      <p className="small muted">Only information available by the end of this week is used here — nothing about later weeks. Relationships between news and prices are possible explanations, not certainties.</p>
      <div className="grid g4">
        <Card><Stat label="Portfolio this week" value={<span className={cls(r.portfolio.change)}>{money(r.portfolio.change)}</span>} sub={<span className={cls(r.portfolio.changePct)}>{pct(r.portfolio.changePct / 100)}</span>} /></Card>
        <Card><Stat label="Equity" value={money(r.portfolio.endEquity)} sub={`from ${money(r.portfolio.startEquity)}`} /></Card>
        <Card><Stat label="Trading costs" value={money(r.costs.commissions + r.costs.fees + r.costs.implicit)} sub={`commissions ${money(r.costs.commissions)} · spread/slippage ${money(r.costs.implicit)}`} /></Card>
        <Card><Stat label="Income" value={money(r.income.dividends + r.income.interest)} sub={r.income.borrowFees + r.income.marginInterest + r.income.shortDividends > 0 ? `charges ${money(r.income.borrowFees + r.income.marginInterest + r.income.shortDividends)}` : 'dividends and interest'} /></Card>
      </div>
      <div className="grid g3">
        <Card title="Market this week">
          <table><tbody>{r.market.map((m: any) => <tr key={m.instrumentId}><td><a href={`#/asset/${enc(m.instrumentId)}`}><b>{m.symbol}</b></a> <span className="small muted">{m.name}</span></td><td className={`num ${cls(m.changePct)}`}>{pct(m.changePct / 100, 1)}</td></tr>)}</tbody></table>
          <h4 style={{ marginTop: 10 }}><Term id="benchmark">Benchmarks</Term></h4>
          <table><tbody>{r.benchmarks.map((b: any) => <tr key={b.label}><td className="small">{b.label}</td><td className={`num ${cls(b.changePct)}`}>{b.available ? pct((b.changePct ?? 0) / 100, 2) : <span className="muted">n/a</span>}</td></tr>)}</tbody></table>
        </Card>
        <Card title="Contributors and detractors">
          {r.contributors.length + r.detractors.length === 0 ? <p className="muted">No position P&L this week.</p> : (
            <table><tbody>
              {r.contributors.map((c: any) => <tr key={c.instrumentId}><td>{c.symbol}</td><td className="num pos">{money(c.pnl)}</td></tr>)}
              {r.detractors.map((c: any) => <tr key={c.instrumentId}><td>{c.symbol}</td><td className="num neg">{money(c.pnl)}</td></tr>)}
            </tbody></table>
          )}
          <h4 style={{ marginTop: 10 }}>Risk</h4>
          <dl className="kv-list small">
            <dt><Term id="leverage">Gross leverage</Term></dt><dd>{r.risk.grossLeverageStart.toFixed(2)}× → {r.risk.grossLeverageEnd.toFixed(2)}×</dd>
            <dt>Cash weight</dt><dd>{pct(r.risk.cashWeightStart, 0, false)} → {pct(r.risk.cashWeightEnd, 0, false)}</dd>
            <dt><Term id="concentration">Largest position</Term></dt><dd>{pct(r.risk.maxPositionWeightEnd, 0, false)}</dd>
            <dt><Term id="margin-call">Margin calls</Term></dt><dd>{r.risk.marginCalls}</dd>
          </dl>
        </Card>
        <Card title="What to learn from this week">
          {r.lessons.length === 0 ? <p className="muted">No specific lesson triggered this week.</p> : r.lessons.map((l: any) => <div key={l.concept} style={{ marginBottom: 10 }}><b>{l.title}</b><p className="small">{l.body}</p></div>)}
        </Card>
      </div>
      <Card title="Executed orders" flush>
        <DataTable rows={r.fills} empty="No executions this week." columns={[
          { key: 'd', label: 'Date', render: (f: any) => fmtDate(f.date) },
          { key: 'i', label: 'Instrument', render: (f: any) => <span className="mono">{f.symbol ?? f.instrumentId}</span> },
          { key: 'a', label: 'Action', render: (f: any) => f.action },
          { key: 'q', label: 'Qty', render: (f: any) => qty(f.quantity), num: true },
          { key: 'p', label: 'Price', render: (f: any) => price(f.price), num: true },
          { key: 'c', label: 'Costs', render: (f: any) => money(Number(f.commission) + Number(f.fees) + Number(f.implicitCost)), num: true },
          { key: 'r', label: 'How it filled', render: (f: any) => <span className="small muted">{f.rule}</span> },
        ]} />
      </Card>
      <div className="grid g2">
        <Card title="Orders that did not execute">
          {r.unexecuted.length === 0 ? <p className="muted">None.</p> : <table><tbody>{r.unexecuted.map((u: any) => <tr key={u.orderId}><td>{u.symbol}</td><td><span className={`badge status-${u.status}`}>{u.status}</span></td><td className="small muted">{u.reason}</td></tr>)}</tbody></table>}
          {r.working.length > 0 && <><h4 style={{ marginTop: 10 }}>Still working</h4><table><tbody>{r.working.map((w: any) => <tr key={w.orderId}><td>{w.symbol}</td><td className="small">{w.detail}</td></tr>)}</tbody></table></>}
        </Card>
        <Card title="Upcoming (known in advance)">
          {r.upcoming.length === 0 ? <p className="muted">Nothing scheduled.</p> : <table><tbody>{r.upcoming.map((u: any, i: number) => <tr key={i}><td className="small nowrap">{fmtDate(u.date)}</td><td className="small">{u.title}</td></tr>)}</tbody></table>}
        </Card>
      </div>
      {r.predictionsResolved.length > 0 && (
        <Card title="Predictions resolved this week">
          {r.predictionsResolved.map((p: any) => <div key={p.id} className="small"><b className={p.outcome.directionCorrect ? 'pos' : 'neg'}>{p.outcome.directionCorrect ? 'Right' : 'Wrong'}</b> — {p.direction} on {p.symbol ?? p.instrumentId} ({p.confidence}% confident): moved {p.outcome.realizedMovePct}% · Brier {p.outcome.brier}</div>)}
        </Card>
      )}
      <Card title="Account events">
        {r.events.length === 0 ? <p className="muted">No events.</p> : <table><tbody>{r.events.map((e: any, i: number) => <tr key={i}><td className="small nowrap">{fmtDate(e.date)}</td><td className="small">{e.message}</td></tr>)}</tbody></table>}
      </Card>
      <Card title="Significant developments">
        {r.newsCoverage !== 'normal' && <div className="banner warn small">Limited news coverage this week.</div>}
        {r.news.map((n: any) => <div key={n.id} className="news-item"><div className="meta"><span>{fmtDate(n.availableDate)}</span><Badge kind={n.provenance} /></div><h4>{n.title}</h4><p className="small">{n.body}</p></div>)}
      </Card>
    </div>
  );
}
