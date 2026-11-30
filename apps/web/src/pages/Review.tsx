import { useSearchParams } from 'react-router-dom';
import { api, enc } from '../api';
import { Term } from '../components/Term';
import { Badge, Card, DataTable, ErrorBox, Figure, Figures, Loading, More, PageHead, Section, useAsync } from '../components/ui';
import { useApp } from '../context';
import { cls, fmtDate, money, pct, price, qty, signedMoney } from '../format';

export default function Review() {
  const { game, refreshKey, easy } = useApp();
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
  if (!list.length || !one.data) return <div><PageHead title="Weekly review" /><p className="muted">Your first review appears after you move to the next week.</p></div>;
  const r = one.data;
  const costs = r.costs.commissions + r.costs.fees + r.costs.implicit;
  const charges = r.income.borrowFees + r.income.marginInterest + r.income.shortDividends;
  const fills = (
    <div className="card flush">
      <DataTable rows={r.fills} empty="No trades executed this week." columns={[
        { key: 'd', label: 'Date', render: (f: any) => fmtDate(f.date) },
        { key: 'i', label: 'Instrument', render: (f: any) => <b>{f.symbol ?? f.instrumentId}</b> },
        { key: 'a', label: 'Action', render: (f: any) => f.action },
        { key: 'q', label: easy ? 'Shares' : 'Qty', render: (f: any) => qty(f.quantity), num: true },
        { key: 'p', label: 'Price', render: (f: any) => price(f.price), num: true },
        { key: 'c', label: 'Costs', render: (f: any) => money(Number(f.commission) + Number(f.fees) + Number(f.implicitCost)), num: true },
        { key: 'r', label: 'How it filled', render: (f: any) => <span className="muted">{f.rule}</span> },
      ]} />
    </div>
  );
  const notExecuted = (
    <div className="plain">
      <h3>Orders that did not execute</h3>
      {r.unexecuted.length === 0 ? <p className="muted">None.</p> : <table><tbody>{r.unexecuted.map((u: any) => <tr key={u.orderId}><td>{u.symbol}</td><td><span className={`badge status-${u.status}`}>{u.status}</span></td><td className="muted">{u.reason}</td></tr>)}</tbody></table>}
      {r.working.length > 0 && <><h4 style={{ marginTop: 12 }}>Still waiting</h4><table><tbody>{r.working.map((w: any) => <tr key={w.orderId}><td>{w.symbol}</td><td>{w.detail}</td></tr>)}</tbody></table></>}
    </div>
  );
  const lessons = (
    <div className="plain">
      <h3>What to learn from this week</h3>
      {r.lessons.length === 0 ? <p className="muted">No specific lesson this week.</p> : r.lessons.map((l: any) => <div key={l.concept} style={{ marginBottom: 12 }}><b>{l.title}</b><p className="small" style={{ marginTop: 2 }}>{l.body}</p></div>)}
    </div>
  );
  const market = (
    <div className="plain">
      <h3>Market this week</h3>
      <table><tbody>{r.market.map((m: any) => <tr key={m.instrumentId}><td><a href={`#/asset/${enc(m.instrumentId)}`}><b>{m.symbol}</b></a> <span className="muted">{m.name}</span></td><td className={`num ${cls(m.changePct)}`}>{pct(m.changePct / 100, 1)}</td></tr>)}</tbody></table>
      <h4 style={{ marginTop: 14 }}><Term id="benchmark">Benchmarks</Term></h4>
      <table><tbody>{r.benchmarks.map((b: any) => <tr key={b.label}><td>{b.label}</td><td className={`num ${cls(b.changePct)}`}>{b.available ? pct((b.changePct ?? 0) / 100, 2) : <span className="muted">not available</span>}</td></tr>)}</tbody></table>
    </div>
  );
  const contributions = (
    <div className="plain">
      <h3>What moved your portfolio</h3>
      {r.contributors.length + r.detractors.length === 0 ? <p className="muted">No holdings changed in value this week.</p> : (
        <table><tbody>
          {r.contributors.map((c: any) => <tr key={c.instrumentId}><td>{c.symbol}</td><td className="num pos">{signedMoney(c.pnl)}</td></tr>)}
          {r.detractors.map((c: any) => <tr key={c.instrumentId}><td>{c.symbol}</td><td className="num neg">{signedMoney(c.pnl)}</td></tr>)}
        </tbody></table>
      )}
      <h4 style={{ marginTop: 14 }}>Risk</h4>
      <dl className="kv-list">
        <dt><Term id="leverage">Gross leverage</Term></dt><dd>{r.risk.grossLeverageStart.toFixed(2)}× → {r.risk.grossLeverageEnd.toFixed(2)}×</dd>
        <dt>Share held in cash</dt><dd>{pct(r.risk.cashWeightStart, 0, false)} → {pct(r.risk.cashWeightEnd, 0, false)}</dd>
        <dt><Term id="concentration">Largest holding</Term></dt><dd>{pct(r.risk.maxPositionWeightEnd, 0, false)}</dd>
        <dt><Term id="margin-call">Margin calls</Term></dt><dd>{r.risk.marginCalls}</dd>
      </dl>
    </div>
  );
  const rest = (
    <>
      {r.predictionsResolved.length > 0 && (
        <div className="plain">
          <h3>Predictions resolved this week</h3>
          {r.predictionsResolved.map((p: any) => <div key={p.id}><b className={p.outcome.directionCorrect ? 'pos' : 'neg'}>{p.outcome.directionCorrect ? 'Right' : 'Wrong'}</b> — {p.direction} on {p.symbol ?? p.instrumentId} ({p.confidence}% confident): moved {p.outcome.realizedMovePct}% · Brier {p.outcome.brier}</div>)}
        </div>
      )}
      <div className="grid g2" style={{ gap: 28 }}>
        <div className="plain">
          <h3>Account events</h3>
          {r.events.length === 0 ? <p className="muted">No events.</p> : <table><tbody>{r.events.map((e: any, i: number) => <tr key={i}><td className="nowrap muted">{fmtDate(e.date)}</td><td>{e.message}</td></tr>)}</tbody></table>}
        </div>
        <div className="plain">
          <h3>Scheduled next</h3>
          {r.upcoming.length === 0 ? <p className="muted">Nothing scheduled.</p> : <table><tbody>{r.upcoming.map((u: any, i: number) => <tr key={i}><td className="nowrap muted">{fmtDate(u.date)}</td><td>{u.title}</td></tr>)}</tbody></table>}
        </div>
      </div>
      <div className="plain">
        <h3>News this week</h3>
        {r.newsCoverage !== 'normal' && <p className="note">Few news items exist in the dataset for this week; prices can move without a clear headline.</p>}
        {r.news.map((n: any) => <div key={n.id} className="news-item"><div className="meta"><span>{fmtDate(n.availableDate)}</span><Badge kind={n.provenance} /></div><h4>{n.title}</h4><p className="small">{n.body}</p></div>)}
      </div>
    </>
  );
  return (
    <div>
      <PageHead
        title={`Week ${r.weekIndex} review`}
        sub={`${fmtDate(r.sessions[0])} – ${fmtDate(r.to)}`}
        actions={
          <>
            <button className="small" disabled={r.weekIndex <= 1} onClick={() => setSp({ week: String(r.weekIndex - 1) })} aria-label="Previous week">‹ Previous</button>
            <select value={r.weekIndex} onChange={(e) => setSp({ week: e.target.value })} aria-label="Choose a week">{list.map((x) => <option key={x.weekIndex} value={x.weekIndex}>Week {x.weekIndex} ({x.changePct >= 0 ? '+' : '−'}{Math.abs(x.changePct).toFixed(2)} %)</option>)}</select>
            <button className="small" disabled={r.weekIndex >= latest} onClick={() => setSp({ week: String(r.weekIndex + 1) })} aria-label="Next week">Next ›</button>
          </>
        }
      />
      <Figures label="This week">
        <Figure hero label="Change in portfolio value" value={<span className={cls(r.portfolio.change)}>{signedMoney(r.portfolio.change)}</span>} sub={<span className={cls(r.portfolio.changePct)}>{pct(r.portfolio.changePct / 100)} this week</span>} />
        <Figure label="Portfolio value" value={money(r.portfolio.endEquity)} sub={`from ${money(r.portfolio.startEquity)}`} />
        <Figure label="Trading costs" value={money(costs)} sub={easy ? 'commissions, fees and spreads' : `commissions ${money(r.costs.commissions)} · spread/slippage ${money(r.costs.implicit)}`} />
        <Figure label="Income" value={money(r.income.dividends + r.income.interest)} sub={charges > 0 ? `charges ${money(charges)}` : 'dividends and interest'} />
      </Figures>
      <p className="note" style={{ marginTop: 10 }}>Uses only what was known by the end of this week. Links between news and prices are possible explanations, not certainties.</p>
      <Section title="Your trades this week">{fills}</Section>
      <div className="grid g2 section" style={{ gap: 28 }}>
        {lessons}
        {notExecuted}
      </div>
      {easy ? (
        <Section>
          <More label="Show details: market, what moved your portfolio, risk, events and news">
            <div className="col" style={{ gap: 28 }}>
              <div className="grid g2" style={{ gap: 28 }}>{contributions}{market}</div>
              {rest}
            </div>
          </More>
        </Section>
      ) : (
        <div className="col section" style={{ gap: 28 }}>
          <div className="grid g2" style={{ gap: 28 }}>{contributions}{market}</div>
          {rest}
        </div>
      )}
    </div>
  );
}
